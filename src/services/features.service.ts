import { Prisma, type Role } from '@prisma/client';
import { prisma } from '../lib/prisma';

// ════════════════════════════════════════════════════════════════════
//  สวิตช์ของใหม่ (docs/beginner-plan.md ข้อ 9) — มีเว็บจริงตัวเดียว ไม่มี dev/uat
//  ของใหม่ทุกชิ้นเปิด "แอดมิน" ก่อน → ผู้ใช้ลองบนเว็บจริงด้วยบัญชีตัวเอง → พอใจแล้วเปลี่ยนเป็น "ทุกคน" ที่หลังบ้าน
//  เก็บใน AppSetting key "features" { [ชื่อ]: 'off' | 'admin' | 'all' } · ยังไม่เคยตั้ง = 'admin'
// ════════════════════════════════════════════════════════════════════

/** ชื่อ → คำอธิบายที่โชว์ในหลังบ้าน (เพิ่มของใหม่ = เพิ่มตรงนี้) */
export const FEATURES = {
  water_v2: 'ค่าน้ำแบบใหม่: pH 7.7-8.3 · แอมโมเนียคิดคู่กับ pH · วัดอุณหภูมิ · แถบสีตามการ์ด MONITOR · เตือนเมื่ออันตราย',
  egg_compare: 'เทียบรูปส่องไข่ข้างช่อง % ไข่',
  tips: 'ป๊อปอัปตอนบันทึกปูตาย (ต้องทำอะไร · สาเหตุที่น่าจะเป็น) + การ์ดแนะนำระบบแรก/ล็อตแรก',
  starter: 'สร้างระบบใหม่ได้แผนให้อาหารเริ่มต้น (วันเว้นวัน ปลาอย่างเดียว) + ขั้นตรวจแผนอาหาร/เกณฑ์น้ำครั้งแรก + สรุปแผนบนแถบให้อาหาร',
  tips_history:
    'การ์ดแนะนำจากข้อมูลย้อนหลัง: อัลคาไลน์ต่ำติดกัน · pH/ความเค็ม/อุณหภูมิแกว่ง · ระบบใหม่แอมโมเนียสูง · Mg/Ca ต่ำ · ไม่ได้วัดน้ำนาน · ปูไม่กินหลายตัว/หลายรอบ · % ไข่ไม่ขึ้น',
  iot: 'อุปกรณ์วัดค่าน้ำอัตโนมัติ (ESP32) + เด้งเตือนทันที',
} as const;

export type FeatureKey = keyof typeof FEATURES;
export type FeatureMode = 'off' | 'admin' | 'all';
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];
const MODES: FeatureMode[] = ['off', 'admin', 'all'];
const DEFAULT_MODE: FeatureMode = 'admin';
const KEY = 'features';

let cache: { at: number; value: Record<FeatureKey, FeatureMode> } | null = null;
const CACHE_MS = 30_000;

export async function getFeatureModes(): Promise<Record<FeatureKey, FeatureMode>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const saved = (row?.value ?? {}) as Record<string, unknown>;
  const value = Object.fromEntries(
    FEATURE_KEYS.map((k) => [k, MODES.includes(saved[k] as FeatureMode) ? (saved[k] as FeatureMode) : DEFAULT_MODE]),
  ) as Record<FeatureKey, FeatureMode>;
  cache = { at: Date.now(), value };
  return value;
}

const allowed = (mode: FeatureMode, role: Role) => mode === 'all' || (mode === 'admin' && role === 'ADMIN');

export async function featureOn(key: FeatureKey, role: Role): Promise<boolean> {
  return allowed((await getFeatureModes())[key], role);
}

/** ของใหม่ที่คนนี้ใช้ได้ (ส่งไปกับ /auth/me ให้หน้าเว็บ) */
export async function enabledFeatures(role: Role): Promise<FeatureKey[]> {
  const modes = await getFeatureModes();
  return FEATURE_KEYS.filter((k) => allowed(modes[k], role));
}

/** หลังบ้าน: รายการพร้อมคำอธิบาย */
export async function listFeatures() {
  const modes = await getFeatureModes();
  return FEATURE_KEYS.map((key) => ({ key, label: FEATURES[key], mode: modes[key] }));
}

export async function updateFeatureModes(patch: Partial<Record<FeatureKey, FeatureMode>>) {
  const next = { ...(await getFeatureModes()) };
  for (const k of FEATURE_KEYS) if (patch[k] && MODES.includes(patch[k]!)) next[k] = patch[k]!;
  await prisma.appSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: next as unknown as Prisma.InputJsonValue },
    update: { value: next as unknown as Prisma.InputJsonValue },
  });
  cache = { at: Date.now(), value: next };
  return listFeatures();
}
