import crypto from 'crypto';
import { Prisma, type Device } from '@prisma/client';
import { env } from '../../config/env';
import { AppError, badRequest } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { publishToUser } from '../../lib/realtime';
import { assertOwned } from '../../lib/scope';
import { isOnline, needsAck, SENSOR, SENSOR_KEYS, unitMatches, type SensorKey } from '../../lib/sensor';
import { assess } from '../../lib/water';
import type { AuthUser } from '../auth.service';
import { featureOn } from '../features.service';
import { getAccess } from '../subscription.service';
import { closeAllAlerts, closeOffline, evaluateReading } from './alert.service';

// ════════════════════════════════════════════════════════════════════
//  อุปกรณ์วัดค่าน้ำอัตโนมัติ (ESP32)
//  กุญแจในเครื่อง → Device → ownerId + systemId (ไม่รับ id ใดๆ จากเครื่อง)
//  ⚠️ ห้าม log กุญแจ · เก็บแค่ sha256 · ห้ามเขียนลง WaterTest (ดูคอมเมนต์ใน schema)
// ════════════════════════════════════════════════════════════════════

const MAX_DEVICES = 10;
const DAY_MS = 86_400_000;
const SLOT_SEC = 600;

const sha256 = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

function newKey() {
  const key = crypto.randomBytes(24).toString('hex');
  return { key, keyHash: sha256(key), keyHint: key.slice(-4) };
}

// ── ฝั่งเครื่อง ──────────────────────────────────────────────────────

export type DeviceAuth = { id: number; ownerId: number; systemId: number; v2: boolean };

/** กุญแจ → เครื่อง + เจ้าของยังใช้ได้ไหม */
export async function authDevice(key: string | undefined): Promise<DeviceAuth> {
  const row = key
    ? await prisma.device.findUnique({
        where: { keyHash: sha256(key) },
        select: { id: true, ownerId: true, systemId: true, active: true, owner: { select: { role: true } } },
      })
    : null;
  if (!row?.active) throw new AppError(401, 'กุญแจเครื่องไม่ถูกต้อง หรือเครื่องถูกปิดใช้งาน');
  const access = await getAccess(row.ownerId);
  if (access.reason === 'SUSPENDED') throw new AppError(403, 'บัญชีเจ้าของเครื่องถูกระงับ');
  if (!access.active) throw new AppError(402, 'บัญชีเจ้าของเครื่องหมดสิทธิ์ใช้งาน', { code: 'SUBSCRIPTION_REQUIRED', reason: access.reason });
  if (!(await featureOn('iot', row.owner.role))) throw new AppError(403, 'บัญชีนี้ยังไม่ได้เปิดใช้อุปกรณ์วัดอัตโนมัติ');
  return { id: row.id, ownerId: row.ownerId, systemId: row.systemId, v2: await featureOn('water_v2', row.owner.role) };
}

export type ReadingsInput = { fw?: string; calibrated: boolean; values: { key: SensorKey; value: number }[] };

export async function receiveReadings(device: DeviceAuth, input: ReadingsInput) {
  const now = new Date();
  // จำกัดความถี่ใน DB ด้วยคำสั่งเดียว → คำขอพร้อมกัน/หลาย process ผ่านได้ทีละอัน
  const claim = await prisma.device.updateMany({
    where: { id: device.id, active: true, OR: [{ lastSeenAt: null }, { lastSeenAt: { lte: new Date(+now - SENSOR.MIN_INTERVAL_MS) } }] },
    data: { lastSeenAt: now, ...(input.fw ? { firmwareVersion: input.fw } : {}) },
  });
  if (!claim.count) throw new AppError(429, 'ส่งค่าถี่เกินไป', { nextSec: SENSOR.MIN_INTERVAL_MS / 1000 });

  await prisma.sensorReading.createMany({
    data: input.values.map((v) => ({ deviceId: device.id, systemId: device.systemId, paramKey: v.key, value: v.value, calibrated: input.calibrated, at: now })),
  });
  try {
    await closeOffline(device.id, now);
    for (const v of input.values) await evaluateReading(device, { ...v, calibrated: input.calibrated }, device.v2, now);
  } catch (err) {
    // ค่าบันทึกแล้ว — ตอบ error เครื่องจะส่งซ้ำ · รอบหน้าประเมินใหม่จาก DB เอง
    // eslint-disable-next-line no-console
    console.error(`sensor alert (device ${device.id}) failed:`, err instanceof Error ? err.message : err);
  }
  publishToUser(device.ownerId, { t: 'sensor.changed', systemId: device.systemId, deviceId: device.id });
  return { ok: true, nextSec: env.DEVICE_INTERVAL_SEC };
}

// ── ฝั่งผู้ใช้ ────────────────────────────────────────────────────────

const shapeDevice = (d: Device, now: Date) => ({
  id: d.id,
  systemId: d.systemId,
  name: d.name,
  keyHint: d.keyHint,
  active: d.active,
  firmwareVersion: d.firmwareVersion,
  lastSeenAt: d.lastSeenAt,
  online: d.active && isOnline(d.lastSeenAt, now),
  createdAt: d.createdAt,
});

/** เครื่อง + ค่าล่าสุดของแต่ละค่า (เฉพาะที่วัดในระบบปัจจุบันของเครื่อง) พร้อมเกณฑ์/สถานะ */
async function withLatest(user: AuthUser, devices: Device[], now: Date) {
  if (!devices.length) return [];
  const [v2, params] = await Promise.all([
    featureOn('water_v2', user.role),
    prisma.waterParam.findMany({ where: { systemId: { in: [...new Set(devices.map((d) => d.systemId))] }, key: { in: [...SENSOR_KEYS] } } }),
  ]);
  return Promise.all(
    devices.map(async (d) => {
      const rows = await Promise.all(
        SENSOR_KEYS.map((paramKey) => prisma.sensorReading.findFirst({ where: { deviceId: d.id, paramKey, systemId: d.systemId }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })),
      );
      const latest = rows.flatMap((r) => {
        if (!r) return [];
        const key = r.paramKey as SensorKey;
        const value = r.value.toNumber();
        const p = params.find((x) => x.systemId === d.systemId && x.key === key && x.active && unitMatches(key, x.unit));
        const min = p?.min?.toNumber() ?? null;
        const max = p?.max?.toNumber() ?? null;
        const a = p ? assess({ id: p.id, key, unit: p.unit, min, max }, value, [], [], v2) : null;
        return [{ key, value, calibrated: r.calibrated, at: r.at, paramId: p?.id ?? null, min, max, status: a?.status ?? 'NA', zone: a?.zone ?? null }];
      });
      return { ...shapeDevice(d, now), latest };
    }),
  );
}

/** การเตือนที่ยังไม่จบ */
async function openAlerts(user: AuthUser, systemId?: number) {
  const rows = await prisma.sensorAlert.findMany({
    where: { ownerId: user.id, closedAt: null, ...(systemId ? { systemId } : {}) },
    include: { device: { select: { name: true, system: { select: { name: true } } } } },
    orderBy: [{ danger: 'desc' }, { openedAt: 'desc' }],
  });
  if (!rows.length) return [];
  const params = await prisma.waterParam.findMany({
    where: { systemId: { in: [...new Set(rows.map((r) => r.systemId))] }, key: { in: [...SENSOR_KEYS] } },
    select: { systemId: true, key: true, min: true, max: true },
  });
  return rows.map((a) => {
    const p = params.find((x) => x.systemId === a.systemId && x.key === a.paramKey);
    return {
      id: a.id,
      deviceId: a.deviceId,
      deviceName: a.device.name,
      systemId: a.systemId,
      systemName: a.device.system.name,
      key: a.paramKey,
      status: a.status,
      danger: a.danger,
      value: a.value?.toNumber() ?? null,
      calibrated: a.calibrated,
      min: p?.min?.toNumber() ?? null,
      max: p?.max?.toNumber() ?? null,
      openedAt: a.openedAt,
      lastNotifiedAt: a.lastNotifiedAt,
      ackAt: a.ackAt,
      /** ต้องเด้งป๊อปอัปไหม (ยังไม่รับทราบ หรือเตือนซ้ำหลังรับทราบ) */
      needsAck: needsAck(a),
    };
  });
}

export async function listDevices(user: AuthUser) {
  const now = new Date();
  const [devices, alerts] = await Promise.all([prisma.device.findMany({ where: { ownerId: user.id }, orderBy: { id: 'asc' } }), openAlerts(user)]);
  return { devices: await withLatest(user, devices, now), alerts };
}

async function assertSystem(user: AuthUser, systemId: number) {
  assertOwned(await prisma.crabSystem.findUnique({ where: { id: systemId }, select: { ownerId: true } }), user, 'ระบบปูนี้');
}

async function ownedDevice(user: AuthUser, id: number) {
  return assertOwned(await prisma.device.findUnique({ where: { id } }), user, 'อุปกรณ์นี้');
}

/** กราฟ 24 ชม. เป็นช่วงละ 10 นาที · เทียบกับ epoch ตรงๆ (UNIX_TIMESTAMP ขึ้นกับ timezone ของ DB) */
async function series24h(systemId: number, deviceIds: number[], now: Date) {
  if (!deviceIds.length) return [];
  const rows = await prisma.$queryRaw<{ deviceId: number; paramKey: string; slot: unknown; avg: unknown; min: unknown; max: unknown }[]>`
    SELECT \`deviceId\`, \`paramKey\`,
           FLOOR(TIMESTAMPDIFF(SECOND, '1970-01-01 00:00:00', \`at\`) / ${SLOT_SEC}) AS slot,
           AVG(\`value\`) AS avg, MIN(\`value\`) AS min, MAX(\`value\`) AS max
    FROM \`SensorReading\`
    WHERE \`deviceId\` IN (${Prisma.join(deviceIds)}) AND \`systemId\` = ${systemId} AND \`at\` >= ${new Date(+now - DAY_MS)}
    GROUP BY \`deviceId\`, \`paramKey\`, slot
    ORDER BY slot`;
  return rows.map((r) => ({
    deviceId: Number(r.deviceId),
    key: r.paramKey as SensorKey,
    at: new Date(Number(r.slot) * SLOT_SEC * 1000),
    avg: Math.round(Number(r.avg) * 1000) / 1000,
    min: Number(r.min),
    max: Number(r.max),
  }));
}

/** การ์ด "ค่าจากเครื่อง" ของระบบเดียว */
export async function getLive(user: AuthUser, systemId: number) {
  await assertSystem(user, systemId);
  const now = new Date();
  const devices = await prisma.device.findMany({ where: { ownerId: user.id, systemId, active: true }, orderBy: { id: 'asc' } });
  const [shaped, alerts, points] = await Promise.all([
    withLatest(user, devices, now),
    openAlerts(user, systemId),
    series24h(
      systemId,
      devices.map((d) => d.id),
      now,
    ),
  ]);
  return {
    now,
    devices: shaped.map((d) => ({
      ...d,
      series: SENSOR_KEYS.map((key) => ({
        key,
        points: points.filter((p) => p.deviceId === d.id && p.key === key).map(({ at, avg, min, max }) => ({ at, avg, min, max })),
      })).filter((s) => s.points.length),
    })),
    alerts,
  };
}

/** ชื่อซ้ำในบัญชีเดียวกัน = 400 (กันกดสร้างซ้ำ + แยกเครื่องในข้อความเตือนได้) */
async function assertNameFree(tx: Prisma.TransactionClient, ownerId: number, name: string, exceptId?: number) {
  const rows = await tx.device.findMany({ where: { ownerId }, select: { id: true, name: true } });
  if (rows.some((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase())) throw badRequest('มีอุปกรณ์ชื่อนี้อยู่แล้ว');
  return rows.length;
}

/** ล็อกแถวผู้ใช้ → คำขอพร้อมกันของคนเดียวกันเข้าคิว */
const lockOwner = (tx: Prisma.TransactionClient, ownerId: number) => tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${ownerId} FOR UPDATE`;

export async function createDevice(user: AuthUser, input: { name: string; systemId: number }) {
  await assertSystem(user, input.systemId);
  const { key, keyHash, keyHint } = newKey();
  const row = await prisma.$transaction(async (tx) => {
    await lockOwner(tx, user.id);
    if ((await assertNameFree(tx, user.id, input.name)) >= MAX_DEVICES) throw badRequest(`มีอุปกรณ์ได้ไม่เกิน ${MAX_DEVICES} เครื่อง`);
    return tx.device.create({ data: { ownerId: user.id, systemId: input.systemId, name: input.name, keyHash, keyHint } });
  });
  return { device: shapeDevice(row, new Date()), key };
}

export async function updateDevice(user: AuthUser, id: number, input: { name?: string; systemId?: number; active?: boolean }) {
  const old = await ownedDevice(user, id);
  if (input.systemId != null) await assertSystem(user, input.systemId);
  const row = await prisma.$transaction(async (tx) => {
    if (input.name != null) {
      await lockOwner(tx, user.id);
      await assertNameFree(tx, user.id, input.name, id);
    }
    return tx.device.update({ where: { id }, data: { name: input.name, systemId: input.systemId, active: input.active } });
  });
  // ย้ายระบบ/ปิดเครื่อง = เรื่องที่เตือนค้างอยู่ไม่เกี่ยวกับระบบใหม่แล้ว
  if (row.systemId !== old.systemId || !row.active) await closeAllAlerts(id);
  return shapeDevice(row, new Date());
}

export async function rotateKey(user: AuthUser, id: number) {
  await ownedDevice(user, id);
  const { key, keyHash, keyHint } = newKey();
  const row = await prisma.device.update({ where: { id }, data: { keyHash, keyHint } });
  return { device: shapeDevice(row, new Date()), key };
}

export async function deleteDevice(user: AuthUser, id: number) {
  await ownedDevice(user, id);
  await prisma.device.delete({ where: { id } });
}

export async function ackAlert(user: AuthUser, id: number) {
  const a = assertOwned(await prisma.sensorAlert.findUnique({ where: { id } }), user, 'การเตือนนี้');
  const r = await prisma.sensorAlert.updateMany({ where: { id, closedAt: null }, data: { ackAt: new Date() } });
  // แท็บ/เครื่องอื่นของคนเดียวกันปิดป๊อปอัปตาม
  if (r.count) publishToUser(user.id, { t: 'sensor.changed', systemId: a.systemId, deviceId: a.deviceId });
}
