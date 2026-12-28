import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { publishToUser } from '../../lib/realtime';
import { isOff, repeatDue, SENSOR, streakOf, unitMatches, type SensorKey } from '../../lib/sensor';
import { assess } from '../../lib/water';
import { featureOn } from '../features.service';
import { getAccess } from '../subscription.service';

// ════════════════════════════════════════════════════════════════════
//  เปิด / เตือนซ้ำ / ปิดการเตือนของเซนเซอร์
//  - สถานะอยู่ใน DB ทั้งหมด (Passenger พัก process ได้) · openKey unique = เรื่องเดียวกันเปิดได้ทีละแถว
//  - WebSocket แค่ "เคาะ" sensor.alert → หน้าเว็บไป GET /devices ใหม่
// ════════════════════════════════════════════════════════════════════

const paramKeyOf = (deviceId: number, key: string) => `dev:${deviceId}:${key}`;
const offlineKeyOf = (deviceId: number) => `dev:${deviceId}:OFFLINE`;

const CLOSED = (now: Date) => ({ closedAt: now, openKey: null });

type NewAlert = Omit<Prisma.SensorAlertCreateManyInput, 'openedAt' | 'lastNotifiedAt'> & { openKey: string };

/** เปิดการเตือน + เคาะ · มีเรื่องเดียวกันเปิดอยู่แล้ว (คำขอมาพร้อมกัน) = ไม่ทำอะไร */
async function openAlert(data: NewAlert, now: Date): Promise<boolean> {
  const r = await prisma.sensorAlert.createMany({ data: [{ ...data, openedAt: now, lastNotifiedAt: now }], skipDuplicates: true });
  if (!r.count) return false;
  const row = await prisma.sensorAlert.findUnique({ where: { openKey: data.openKey }, select: { id: true } });
  if (row) publishToUser(data.ownerId, { t: 'sensor.alert', systemId: data.systemId, alertId: row.id });
  return true;
}

/** เครื่องส่งค่ามาแล้ว = กลับมาติดต่อได้ */
export async function closeOffline(deviceId: number, now: Date) {
  await prisma.sensorAlert.updateMany({ where: { openKey: offlineKeyOf(deviceId) }, data: CLOSED(now) });
}

/** ปิดทุกเรื่องของเครื่องนี้ (ย้ายระบบ / ปิดใช้งาน) */
export async function closeAllAlerts(deviceId: number, now = new Date()) {
  await prisma.sensorAlert.updateMany({ where: { deviceId, closedAt: null }, data: CLOSED(now) });
}

type DeviceLite = { id: number; ownerId: number; systemId: number };

/** ประเมินค่าที่เพิ่งบันทึก 1 ค่า (เรียกหลังบันทึก SensorReading แล้ว) */
export async function evaluateReading(device: DeviceLite, reading: { key: SensorKey; value: number; calibrated: boolean }, v2: boolean, now: Date) {
  const openKey = paramKeyOf(device.id, reading.key);
  const [param, open] = await Promise.all([
    prisma.waterParam.findUnique({ where: { systemId_key: { systemId: device.systemId, key: reading.key } } }),
    prisma.sensorAlert.findUnique({ where: { openKey } }),
  ]);
  const range = { min: param?.min?.toNumber() ?? null, max: param?.max?.toNumber() ?? null };
  // ไม่ได้วัดค่านี้ / ไม่มีเกณฑ์ / คนละหน่วย = ไม่เตือน (เรื่องที่ค้างอยู่ปิดให้)
  if (!param?.active || (range.min == null && range.max == null) || !unitMatches(reading.key, param.unit)) {
    if (open) await prisma.sensorAlert.updateMany({ where: { id: open.id, closedAt: null }, data: CLOSED(now) });
    return;
  }

  const { status, zone } = assess({ id: param.id, key: param.key, unit: param.unit, ...range }, reading.value, [], [], v2);
  const recent = await prisma.sensorReading.findMany({
    where: { deviceId: device.id, systemId: device.systemId, paramKey: reading.key, at: { gte: new Date(+now - SENSOR.STREAK_WINDOW_MS) } },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: SENSOR.STREAK,
    select: { value: true },
  });
  const streak = streakOf(
    recent.map((r) => r.value.toNumber()),
    range,
  );
  const danger = zone === 'danger';

  if (!open) {
    if (streak !== 'OFF' || !isOff(status)) return;
    await openAlert(
      { openKey, deviceId: device.id, ownerId: device.ownerId, systemId: device.systemId, paramKey: reading.key, status, danger, value: reading.value, calibrated: reading.calibrated },
      now,
    );
    return;
  }

  if (streak === 'RECOVERED') {
    await prisma.sensorAlert.updateMany({ where: { id: open.id, closedAt: null }, data: CLOSED(now) });
    return;
  }
  if (!isOff(status)) return; // เข้าเกณฑ์แล้วแต่ยังไม่นิ่งพอ — รอครบ 3 ครั้ง

  const notify = (danger && !open.danger) || repeatDue(open, now);
  await prisma.sensorAlert.updateMany({
    where: { id: open.id, closedAt: null },
    data: { status, value: reading.value, calibrated: reading.calibrated, danger: open.danger || danger, ...(notify ? { lastNotifiedAt: now } : {}) },
  });
  if (notify) publishToUser(device.ownerId, { t: 'sensor.alert', systemId: device.systemId, alertId: open.id });
}

/** เครื่องที่เงียบเกิน 10 นาที → เปิดเตือน OFFLINE (หรือเตือนซ้ำ) */
async function checkOffline(now: Date): Promise<number> {
  const silent = await prisma.device.findMany({
    where: { active: true, lastSeenAt: { lte: new Date(+now - SENSOR.OFFLINE_MS) } },
    select: { id: true, ownerId: true, systemId: true, owner: { select: { role: true } } },
  });
  let notified = 0;
  for (const d of silent) {
    if (!(await featureOn('iot', d.owner.role))) continue;
    if (!(await getAccess(d.ownerId)).active) continue;
    const openKey = offlineKeyOf(d.id);
    if (await openAlert({ openKey, deviceId: d.id, ownerId: d.ownerId, systemId: d.systemId, status: 'OFFLINE' }, now)) {
      notified++;
      continue;
    }
    const open = await prisma.sensorAlert.findUnique({ where: { openKey } });
    if (!open || !repeatDue(open, now)) continue;
    // จองก่อนเคาะ — tick 2 ตัวซ้อนกันเตือนครั้งเดียว
    const claim = await prisma.sensorAlert.updateMany({ where: { id: open.id, closedAt: null, lastNotifiedAt: open.lastNotifiedAt }, data: { lastNotifiedAt: now } });
    if (!claim.count) continue;
    publishToUser(d.ownerId, { t: 'sensor.alert', systemId: d.systemId, alertId: open.id });
    notified++;
  }
  return notified;
}

/** ลบค่าที่เก่ากว่า 90 วัน ทีละไม่เกิน 5,000 แถว · id เรียงตามเวลา → ไล่จาก id น้อยสุด (ไม่ต้องสแกนทั้งตาราง) */
async function purgeOld(now: Date): Promise<number> {
  const cutoff = new Date(+now - SENSOR.KEEP_DAYS * 86_400_000);
  const oldest = await prisma.sensorReading.findFirst({ orderBy: { id: 'asc' }, select: { at: true } });
  if (!oldest || oldest.at >= cutoff) return 0;
  const rows = await prisma.sensorReading.findMany({ orderBy: { id: 'asc' }, take: SENSOR.PURGE_BATCH, select: { id: true, at: true } });
  const last = rows.filter((r) => r.at < cutoff).at(-1)!;
  return (await prisma.sensorReading.deleteMany({ where: { id: { lte: last.id }, at: { lt: cutoff } } })).count;
}

/** งานของเซนเซอร์ในแต่ละ tick (ทุก 15 นาที) */
export async function sensorTick(now = new Date()) {
  const offline = await checkOffline(now);
  return { offline, purged: await purgeOld(now) };
}
