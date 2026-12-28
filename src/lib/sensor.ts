import { statusOf, type WaterStatus } from './water';

// ════════════════════════════════════════════════════════════════════
//  กติกาการเตือนของเซนเซอร์ (docs/farmland-iot-ph-realtime.md) — pure ไม่แตะ DB
//  เกณฑ์มาจาก WaterParam ของระบบนั้น + assess() ใน lib/water (ไม่มีเกณฑ์ชุดใหม่ที่นี่)
// ════════════════════════════════════════════════════════════════════

export const SENSOR_KEYS = ['PH', 'TEMP', 'SAL'] as const;
export type SensorKey = (typeof SENSOR_KEYS)[number];

const MIN = 60_000;
export const SENSOR = {
  /** หลุด/กลับเข้าเกณฑ์ติดกันกี่ครั้งถึงเปิด/ปิดการเตือน */
  STREAK: 3,
  /** "ติดกัน" = ภายในช่วงนี้ (เครื่องหน่วงส่งใหม่ได้สูงสุด 5 นาที) — เครื่องหายไปนานแล้วกลับมา ไม่เอาค่าเก่ามานับ */
  STREAK_WINDOW_MS: 20 * MIN,
  /** ต้องกลับเข้าเกณฑ์ลึกเกินขอบเท่านี้ถึงปิด (กันเด้งไปมาที่ขอบ) */
  RECOVER_MARGIN: 0.05,
  REPEAT_MS: 60 * MIN,
  REPEAT_ACKED_MS: 6 * 60 * MIN,
  OFFLINE_MS: 10 * MIN,
  /** รับค่าถี่สุดต่อเครื่อง */
  MIN_INTERVAL_MS: 5_000,
  KEEP_DAYS: 90,
  PURGE_BATCH: 5_000,
} as const;

/** หน่วยที่เครื่องส่งมา — เกณฑ์ที่ผู้ใช้ตั้งเป็นหน่วยอื่น (เช่น ความถ่วงจำเพาะ) เทียบกันไม่ได้ */
const UNIT: Record<SensorKey, string | null> = { PH: null, TEMP: '°c', SAL: 'ppt' };
export const unitMatches = (key: SensorKey, unit: string) => UNIT[key] == null || UNIT[key] === unit.trim().toLowerCase();

export type Range = { min: number | null; max: number | null };
export const isOff = (s: WaterStatus): s is 'LOW' | 'HIGH' => s === 'LOW' || s === 'HIGH';

/** กลับเข้าเกณฑ์ลึกพอไหม · ช่วงที่แคบมากใช้ระยะเผื่อเล็กลง (ไม่งั้นปิดไม่ได้เลย) */
export function isRecovered(value: number, { min, max }: Range): boolean {
  const m = min != null && max != null ? Math.min(SENSOR.RECOVER_MARGIN, (max - min) / 4) : SENSOR.RECOVER_MARGIN;
  const e = 1e-9; // 7.7 + 0.05 เป็นเลขฐานสองไม่ลงตัว
  return (min == null || value >= min + m - e) && (max == null || value <= max - m + e);
}

/** values = ค่าล่าสุดก่อน (รวมค่าที่เพิ่งมา) */
export function streakOf(values: number[], range: Range): 'OFF' | 'RECOVERED' | null {
  if (values.length < SENSOR.STREAK) return null;
  const last = values.slice(0, SENSOR.STREAK);
  if (last.every((v) => isOff(statusOf(v, range.min, range.max)))) return 'OFF';
  return last.every((v) => isRecovered(v, range)) ? 'RECOVERED' : null;
}

/** ยังรอให้กดรับทราบไหม (ไม่เคยกด หรือเตือนซ้ำหลังกดไปแล้ว) */
export const needsAck = (a: { ackAt: Date | null; lastNotifiedAt: Date }) => !a.ackAt || a.lastNotifiedAt > a.ackAt;

/** ถึงเวลาเตือนซ้ำ: ยังไม่รับทราบ = ทุก 60 นาที · รับทราบแล้ว = 6 ชม. */
export const repeatDue = (a: { ackAt: Date | null; lastNotifiedAt: Date }, now: Date) =>
  +now - +a.lastNotifiedAt >= (needsAck(a) ? SENSOR.REPEAT_MS : SENSOR.REPEAT_ACKED_MS);

export const isOnline = (lastSeenAt: Date | null, now: Date) => !!lastSeenAt && +now - +lastSeenAt < SENSOR.OFFLINE_MS;
