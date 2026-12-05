import type { Prisma, PrismaClient, WaterDo, WaterWhen } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { effectFor } from '../../lib/water';

// ════════════════════════════════════════════════════════════════════
//  ค่าน้ำมาตรฐานของทุกระบบ (ข้อ 5.7 + ลูกค้าขอ 2026-11-28: "ใส่ค่ามาตรฐานไว้เลย มือใหม่จะได้ไม่ต้องกรอกเอง")
//  ⚠️ ต้องตรงกับหน้าเว็บ src/api/mock/water.ts
//  - หน่วย mg/L (ผู้ใช้เลือก 2026-11-28: ไม่ให้ลูกค้าเลือกชุดตรวจตอนสร้างระบบ กันงง) · ปูทุกชนิดใช้ชุดเดียวกัน (ผู้ใช้ยืนยัน)
//  - ที่มา: เกณฑ์ที่ 5 ฟาร์มจริงตั้งไว้ (ส่วนใหญ่นับหยด) + FAO Mud crab aquaculture (ตาราง 9.1)
//    + Boyd: แร่ธาตุตามความเค็ม Mg ≈ 39 · Ca ≈ 11.6 · K ≈ 11 mg/L ต่อ 1 ppt (ความเค็ม 20-25 ppt)
//    pH สูงสุด 8.2 · ไนไตรท์ ≤ 1 (ผู้ใช้เลือก)
//  - 2026-11-30 อัลคาไลน์/Ca/Mg ปรับตามฟาร์มผู้ใช้ (ผู้ใช้เลือก) แปลงหยดด้วยสูตรชุดตรวจ MONITOR:
//    อัลคาไลน์ = หยด × 17 (10-14 หยด = 170-238) · Ca = A × 40 (8-10 หยด = 320-400) · Mg = (B - A/2) × 50 (B 25-30 ≈ 1,025-1,275)
//    ช่วงแคบ → ค่าต่ำแล้วดันถึงสูงสุด (เหมือนที่ผู้ใช้ทำ) จำนวนที่ใส่ไม่เยอะเกิน
//  - สีขวดตามน้ำยาทดสอบจริง (ผู้ใช้กำหนดตอน v1): pH น้ำเงิน · อัลคาไลน์ เทา · Mg/Ca ม่วง · K ขาว · แอมโมเนีย เขียว · ไนไตรท์ แดง
// ════════════════════════════════════════════════════════════════════

type DefaultParam = { key: string; name: string; unit: string; color: string; min: number | null; max: number | null; sortOrder: number };

/** ค่ามาตรฐานเดิม (สวิตช์ water_v2 ยังไม่เปิดให้คนนั้น) */
const PARAMS_V1: DefaultParam[] = [
  { key: 'PH', name: 'pH', unit: '', color: '#1976d2', min: 7.8, max: 8.2, sortOrder: 1 },
  { key: 'ALK', name: 'อัลคาไลน์', unit: 'mg/L', color: '#6b7280', min: 170, max: 240, sortOrder: 2 },
  { key: 'MG', name: 'แมกนีเซียม', unit: 'mg/L', color: '#8b5cf6', min: 1000, max: 1250, sortOrder: 3 },
  { key: 'CA', name: 'แคลเซียม', unit: 'mg/L', color: '#6d28d9', min: 320, max: 440, sortOrder: 4 },
  { key: 'SAL', name: 'ความเค็ม', unit: 'ppt', color: '#0891b2', min: 20, max: 25, sortOrder: 5 },
  { key: 'NH3', name: 'แอมโมเนีย', unit: 'mg/L', color: '#16a34a', min: null, max: 0.25, sortOrder: 6 },
  { key: 'NO2', name: 'ไนไตรท์', unit: 'mg/L', color: '#dc2626', min: null, max: 1, sortOrder: 7 },
  { key: 'K', name: 'โพแทสเซียม', unit: 'mg/L', color: '#fafafa', min: 220, max: 300, sortOrder: 8 },
];

/**
 * ค่าน้ำแบบใหม่ (L2 · ผู้ใช้เลือก 2026-12-05 · docs/beginner-plan.md ข้อ 3)
 *   pH 7.7-8.3 (ตรงช่องสีการ์ด MONITOR 7.7 · 8.0 · 8.3) · แอมโมเนียสูงสุด 0.5 เทียบ "ค่าที่ปรับตาม pH แล้ว" (lib/water assess)
 *   + อุณหภูมิ 26-32 °C (โตดีสุดราว 28-30 · FAO 25-35) ขึ้นเป็นค่าแรก (sortOrder 0 ระบบเก่าที่อัปเกรดก็อยู่บนสุดเหมือนกัน)
 */
export const TEMP_PARAM: DefaultParam = { key: 'TEMP', name: 'อุณหภูมิ', unit: '°C', color: '#ea580c', min: 26, max: 32, sortOrder: 0 };
const PARAMS_V2: DefaultParam[] = [
  TEMP_PARAM,
  ...PARAMS_V1.map((p) => (p.key === 'PH' ? { ...p, min: 7.7, max: 8.3 } : p.key === 'NH3' ? { ...p, max: 0.5 } : p)),
];

export const defaultWaterParams = (v2: boolean) => (v2 ? PARAMS_V2 : PARAMS_V1);

/** สารปรุงน้ำเริ่มต้น (แค่ชื่อ — เพิ่มเองได้ตรงช่องเลือก) */
export const DEFAULT_SUBSTANCES = ['เบกกิ้งโซดา', 'แมกนีเซียม', 'แคลเซียม', 'โพแทสเซียม', 'เกลือ'];

type DefaultRule = {
  key: string;
  when: WaterWhen;
  action: WaterDo;
  substance?: string;
  amount?: number;
  doseUnit?: string;
  /**
   * ใส่ [amount] ในน้ำ 1 ลิตร ค่าจะเปลี่ยนเท่าไร → "ค่าจะขึ้น" = strength ÷ ลิตรของระบบ
   * ใช้ตัวเลขที่ผู้ใช้วัดได้จริงในระบบ ~400 ลิตร (ผู้ใช้เลือก 2026-11-30 · แรงกว่าสูตรเคมีช้อนแกงปาด ~1.5 เท่า
   * = ช้อนที่ใช้จริงใหญ่กว่า → ระบบแนะนำให้ใส่น้อยลง ถ้าลูกค้าใช้ช้อนเล็กกว่า แค่วัดแล้วเติมเพิ่ม ปลอดภัยกว่าใส่เกิน):
   *   เบกกิ้งโซดา 1 ช้อน +2 หยด × 17 = +34 mg/L → 34 × 400 = 13,600   (เคมี: 14 ก. × 50/84 = 8,333)
   *   แมกนีเซียม 9 ช้อน +1 หยด × 50 = +5.6 mg/L ต่อช้อน → 2,222   (เคมี MgCl2·6H2O 13 ก. × 12% = 1,555)
   *   แคลเซียม: วัดจริง 1 ช้อน +1 หยด (+40) แต่ชุดตรวจละเอียดแค่ทีละ 40 → ใช้เคมี × 1.5 (ขนาดช้อนเดียวกับข้างบน) ≈ +13 → 5,200
   *     (เคมี CaCl2·2H2O 13 ก. × 27% = 3,540)
   *   โพแทสเซียมคลอไรด์ KCl ~16 ก. × K 52% = 8,390 (ชุดตรวจ K ของผู้ใช้นับกลับด้าน ยังไม่มีสูตรแปลง → ใช้เคมี)
   *   เกลือ 100 ก. → 1 ก./ลิตร ≈ 1 ppt (ผู้ใช้: 1 อุ้งมือ ≈ 200 ก. +0.5 ppt ตรงกัน)
   */
  strength?: number;
  note: string | null;
};

const RULES_V1: DefaultRule[] = [
  { key: 'PH', when: 'LOW', action: 'WARN', note: 'วัดอัลคาไลน์ต่อ ถ้าอัลคาไลน์ต่ำให้ใส่เบกกิ้งโซดา' },
  { key: 'PH', when: 'HIGH', action: 'WARN', note: 'งดเบกกิ้งโซดา · เปลี่ยนน้ำ 10-20%' },
  { key: 'ALK', when: 'LOW', action: 'DOSE', substance: 'เบกกิ้งโซดา', amount: 1, doseUnit: 'ช้อนแกง', strength: 13600, note: 'ละลายน้ำก่อนแล้วค่อยๆ เติม' },
  { key: 'ALK', when: 'HIGH', action: 'WARN', note: 'งดเบกกิ้งโซดา รอให้ค่าลดลงเอง' },
  { key: 'MG', when: 'LOW', action: 'DOSE', substance: 'แมกนีเซียม', amount: 1, doseUnit: 'ช้อนแกง', strength: 2222, note: null },
  { key: 'MG', when: 'HIGH', action: 'WARN', note: 'งดเติมแมกนีเซียม' },
  { key: 'CA', when: 'LOW', action: 'DOSE', substance: 'แคลเซียม', amount: 1, doseUnit: 'ช้อนแกง', strength: 5200, note: null },
  { key: 'CA', when: 'HIGH', action: 'WARN', note: 'งดเติมแคลเซียม' },
  { key: 'SAL', when: 'LOW', action: 'DOSE', substance: 'เกลือ', amount: 100, doseUnit: 'กรัม', strength: 100, note: 'ละลายในถังแยกก่อนแล้วค่อยๆ เติม' },
  { key: 'SAL', when: 'HIGH', action: 'WARN', note: 'เติมน้ำจืด (น้ำระเหยทำให้เค็มขึ้น)' },
  { key: 'NH3', when: 'HIGH', action: 'RETEST', note: 'งดอาหาร 1 มื้อ · เก็บเศษอาหารและปูตายออก · เปลี่ยนน้ำ 20-30% · เติมจุลินทรีย์' },
  { key: 'NO2', when: 'HIGH', action: 'RETEST', note: 'ลดอาหาร · เปลี่ยนน้ำ 20-30% · เติมจุลินทรีย์' },
  { key: 'K', when: 'LOW', action: 'DOSE', substance: 'โพแทสเซียม', amount: 1, doseUnit: 'ช้อนแกง', strength: 8390, note: null },
  { key: 'K', when: 'HIGH', action: 'WARN', note: 'งดเติมโพแทสเซียม' },
];

/** อุณหภูมิ (L2): ไม่ต้องใช้น้ำยา แค่เทอร์โมมิเตอร์ · ต่ำ/สูง = เตือนว่าต้องทำอะไร (ข้อ 3.3) */
export const TEMP_RULES: DefaultRule[] = [
  { key: 'TEMP', when: 'LOW', action: 'WARN', note: 'ปูกินน้อยลง ลดอาหาร · กันลมเย็น/ห่อถัง · ใช้ฮีตเตอร์ตู้ปลาถ้าหนาวนาน' },
  {
    key: 'TEMP',
    when: 'HIGH',
    action: 'WARN',
    note: 'เปิดปั๊มลมเพิ่ม (น้ำร้อนออกซิเจนน้อย แอมโมเนียเป็นพิษขึ้น) · บังแดด/ระบายห้อง · เติมน้ำเย็นทีละน้อย ไม่ให้เปลี่ยนเกิน 2 °C ในครั้งเดียว',
  },
];

export const defaultWaterRules = (v2: boolean) => (v2 ? [...TEMP_RULES, ...RULES_V1] : RULES_V1);

/** "ค่าจะขึ้น" ของกฎมาตรฐาน (ค่า key + ต่ำ/สูง) ตามปริมาณน้ำ — ไม่ใช่กฎใส่สาร = null (กฎใส่สารเหมือนกันทั้ง 2 แบบ) */
export function defaultEffect(key: string | null, when: WaterWhen, liters: number | null | undefined): number | null {
  const d = RULES_V1.find((r) => r.key === key && r.when === when);
  return d?.strength ? effectFor(d.strength, liters) : null;
}

type Db = PrismaClient | Prisma.TransactionClient;

/** สารเริ่มต้นครบ 5 ชื่อ (ไม่ทับที่ผู้ใช้เพิ่มเอง · ที่เคยซ่อนไว้เปิดกลับ เพราะกฎมาตรฐานใช้) → { ชื่อ: id } */
async function defaultSubstanceIds(db: Db, ownerId: number) {
  await db.waterSubstance.createMany({ data: DEFAULT_SUBSTANCES.map((name) => ({ ownerId, name })), skipDuplicates: true });
  await db.waterSubstance.updateMany({ where: { ownerId, name: { in: DEFAULT_SUBSTANCES }, active: false }, data: { active: true } });
  const rows = await db.waterSubstance.findMany({ where: { ownerId, name: { in: DEFAULT_SUBSTANCES } }, select: { id: true, name: true } });
  return new Map(rows.map((s) => [s.name, s.id]));
}

/**
 * ใส่ค่ามาตรฐาน: เกณฑ์ + หน่วย ของ 8 ค่าเริ่มต้น (ค่าน้ำแบบใหม่ = 9 ค่า รวมอุณหภูมิ) และกฎต่ำ/สูง (แทนของเดิม)
 * ค่าที่ผู้ใช้เพิ่มเองไม่แตะ · ประวัติผลวัดไม่แตะ
 * ใช้ตอนสร้างระบบ / ระบบเก่าที่ยังไม่ได้ตั้งอะไร / ผู้ใช้กด "ใช้ค่ามาตรฐาน" · ทำซ้ำได้ผลเท่าเดิม
 */
export async function applyWaterDefaults(db: Db, ownerId: number, systemId: number, liters: number | null, v2: boolean) {
  const DEFAULTS = defaultWaterParams(v2);
  const keys = DEFAULTS.map((p) => p.key);
  const subs = await defaultSubstanceIds(db, ownerId);
  await db.waterParam.createMany({ data: DEFAULTS.map((p) => ({ ...p, ownerId, systemId })), skipDuplicates: true });
  const params = await db.waterParam.findMany({ where: { systemId, key: { in: keys } }, select: { id: true, key: true, unit: true, min: true, max: true, active: true } });
  const byKey = new Map(params.map((p) => [p.key, p]));
  for (const d of DEFAULTS) {
    const p = byKey.get(d.key);
    if (!p) continue;
    const same = p.unit === d.unit && p.active && (p.min?.toNumber() ?? null) === d.min && (p.max?.toNumber() ?? null) === d.max;
    if (!same) await db.waterParam.update({ where: { id: p.id }, data: { unit: d.unit, min: d.min, max: d.max, active: true } });
  }
  await db.waterRule.deleteMany({ where: { paramId: { in: params.map((p) => p.id) } } });
  await db.waterRule.createMany({
    data: defaultWaterRules(v2).filter((r) => byKey.has(r.key)).map((r) => ({
      paramId: byKey.get(r.key)!.id,
      when: r.when,
      action: r.action,
      substanceId: r.substance ? (subs.get(r.substance) ?? null) : null,
      amount: r.amount ?? null,
      doseUnit: r.doseUnit ?? null,
      effect: r.strength ? effectFor(r.strength, liters) : null,
      note: r.note,
      auto: true,
    })),
    skipDuplicates: true,
  });
  await db.crabSystem.update({ where: { id: systemId }, data: { waterDefaultsAt: new Date() } });
}

/** เปลี่ยนปริมาณน้ำ → คิด "ค่าจะขึ้น" ของกฎใส่สารมาตรฐานใหม่ (กฎที่ผู้ใช้แก้เองแล้วไม่แตะ) */
export async function recalcAutoDoses(db: Db, systemId: number, liters: number | null) {
  const rules = await db.waterRule.findMany({ where: { auto: true, action: 'DOSE', param: { systemId } }, select: { id: true, when: true, param: { select: { key: true } } } });
  for (const r of rules) await db.waterRule.update({ where: { id: r.id }, data: { effect: defaultEffect(r.param.key, r.when, liters) } });
}

/**
 * ระบบที่ยังไม่เคยตรวจค่ามาตรฐาน (waterDefaultsAt = null · สร้างก่อน 2026-11-28 หรือยังไม่มีค่าน้ำ)
 *   ยังไม่ได้ตั้งอะไรเลย (เกณฑ์ว่างทุกค่า + ไม่มีกฎ) → ใส่ค่ามาตรฐานให้ · ตั้งเองไว้แล้ว → ไม่แตะ แค่จดว่าตรวจแล้ว
 * คำขอที่มาพร้อมกัน (หน้าน้ำ + ⚠ + แถบสถานะ) รอ promise เดียวกัน (บทเรียน P3: ข้ามไปอ่านก่อนอีกตัวทำเสร็จ = เห็นสถานะครึ่งๆ)
 */
const inflight = new Map<number, Promise<void>>();

type SysLite = { id: number; ownerId: number; waterLiters: number | null; waterDefaultsAt: Date | null };

export async function ensureWaterSetup(sys: SysLite, v2: boolean): Promise<void> {
  if (!sys.waterDefaultsAt) {
    let p = inflight.get(sys.id);
    if (!p) {
      p = setupOnce(sys, v2).finally(() => inflight.delete(sys.id));
      inflight.set(sys.id, p);
    }
    await p;
  }
  if (v2) await ensureWaterV2(sys);
}

async function setupOnce(sys: { id: number; ownerId: number; waterLiters: number | null }, v2: boolean) {
  const [params, rules] = await Promise.all([
    prisma.waterParam.findMany({ where: { systemId: sys.id, key: { not: null } }, select: { min: true, max: true } }),
    prisma.waterRule.count({ where: { param: { systemId: sys.id } } }),
  ]);
  const untouched = rules === 0 && params.every((p) => p.min == null && p.max == null);
  if (untouched) {
    await prisma.$transaction((tx) => applyWaterDefaults(tx, sys.ownerId, sys.id, sys.waterLiters, v2), { timeout: 20_000 });
  } else {
    await prisma.crabSystem.update({ where: { id: sys.id }, data: { waterDefaultsAt: new Date() } });
  }
}

/**
 * ระบบเดิมเปลี่ยนเป็นค่าน้ำแบบใหม่ (แทนสคริปต์ครั้งเดียวในแผนข้อ 3.4 · ทำตอนเปิดหน้าน้ำ/⚠ เมื่อสวิตช์เปิดให้เจ้าของแล้ว
 * → แอดมินได้ก่อน ลูกค้าได้ตอนเปลี่ยนสวิตช์เป็น "ทุกคน" ไม่ต้องรันอะไรบน server)
 *   ยังไม่มีแถวอุณหภูมิ = ยังไม่เคยอัปเกรด (ซ่อนอุณหภูมิไว้ก็ยังมีแถว → ไม่ทำซ้ำ)
 *   pH ที่ยังเป็น 7.8-8.2 พอดี → 7.7-8.3 · แอมโมเนีย mg/L ที่ยังเป็น ≤ 0.25 พอดี → ≤ 0.5 · ตั้งเองแล้ว = ไม่แตะ · กฎเดิมไม่แตะ
 *   + แถวอุณหภูมิ 26-32 °C พร้อมกฎ (ฟาร์มที่ตั้งเองทั้งหมดก็ได้ เพราะเป็นค่าใหม่ ไม่ทับของเดิม)
 */
const v2Done = new Set<number>();
const v2Inflight = new Map<number, Promise<void>>();

function ensureWaterV2(sys: { id: number; ownerId: number }): Promise<void> {
  if (v2Done.has(sys.id)) return Promise.resolve();
  let p = v2Inflight.get(sys.id);
  if (!p) {
    p = upgradeOnce(sys).finally(() => v2Inflight.delete(sys.id));
    v2Inflight.set(sys.id, p);
  }
  return p;
}

async function upgradeOnce(sys: { id: number; ownerId: number }) {
  const has = await prisma.waterParam.findFirst({ where: { systemId: sys.id, key: 'TEMP' }, select: { id: true } });
  if (!has) {
    await prisma.$transaction(
      async (tx) => {
        // ⚠️ เทียบ Decimal ด้วยข้อความ: ตัวเลข 7.8 เป็น float ไม่เท่ากับ DECIMAL 7.800 ใน MySQL (0.25 บังเอิญลงตัว) → where ไม่เจอเงียบๆ
        await tx.waterParam.updateMany({ where: { systemId: sys.id, key: 'PH', min: '7.8', max: '8.2' }, data: { min: '7.7', max: '8.3' } });
        await tx.waterParam.updateMany({ where: { systemId: sys.id, key: 'NH3', unit: 'mg/L', min: null, max: '0.25' }, data: { max: '0.5' } });
        await tx.waterParam.createMany({ data: [{ ...TEMP_PARAM, ownerId: sys.ownerId, systemId: sys.id }], skipDuplicates: true });
        const t = await tx.waterParam.findFirst({ where: { systemId: sys.id, key: 'TEMP' }, select: { id: true } });
        if (t) {
          await tx.waterRule.createMany({
            data: TEMP_RULES.map((r) => ({ paramId: t.id, when: r.when, action: r.action, note: r.note, auto: true })),
            skipDuplicates: true,
          });
        }
      },
      { timeout: 20_000 },
    );
  }
  v2Done.add(sys.id);
}

/** สารเริ่มต้นของเจ้าของที่ยังไม่มีสารเลย (เปิดหน้าน้ำครั้งแรก) */
export async function ensureSubstances(ownerId: number) {
  const n = await prisma.waterSubstance.count({ where: { ownerId } });
  if (n) return;
  await prisma.waterSubstance.createMany({ data: DEFAULT_SUBSTANCES.map((name) => ({ ownerId, name })), skipDuplicates: true });
}
