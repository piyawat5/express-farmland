// ════════════════════════════════════════════════════════════════════
//  น้ำ (P5) — กติกาล้วนๆ ไม่แตะ DB
//  ⚠️ สำเนาอยู่ที่หน้าเว็บ src/lib/water.ts (demo ใช้คำนวณเหมือนกัน) — แก้ที่หนึ่งต้องแก้อีกที่
// ════════════════════════════════════════════════════════════════════

export type WaterStatus = 'LOW' | 'HIGH' | 'OK' | 'NA';
export type WaterWhenT = 'LOW' | 'HIGH';
export type WaterDoT = 'DOSE' | 'WARN' | 'RETEST';

export type RuleLike = {
  when: WaterWhenT;
  action: WaterDoT;
  substanceId: number | null;
  amount: number | null;
  doseUnit: string | null;
  effect: number | null;
  note: string | null;
};

/** เทียบค่ากับเกณฑ์ — ไม่มีเกณฑ์ทั้งคู่ = NA (แสดงค่าเฉยๆ) */
export function statusOf(value: number, min: number | null, max: number | null): WaterStatus {
  if (min == null && max == null) return 'NA';
  if (min != null && value < min) return 'LOW';
  if (max != null && value > max) return 'HIGH';
  return 'OK';
}

/** ปัดจำนวนที่ต้องใส่ให้ตวงได้จริง: ≥ 10 = จำนวนเต็ม · น้อยกว่านั้น = ทีละครึ่ง (อย่างน้อยครึ่ง) */
export function roundDose(x: number): number {
  if (!(x > 0)) return 0;
  if (x >= 10) return Math.round(x);
  return Math.max(0.5, Math.round(x * 2) / 2);
}

/**
 * จำนวนสารที่ต้องใส่ (calibration ต่อระบบ — ตัวเลขที่ผู้ใช้กรอกเอง):
 *   "ใส่ [amount] [หน่วย] ค่าจะขึ้น [effect]" → 1 หน่วยเปลี่ยน effect/amount
 *   ต่ำ → ดันขึ้นถึง "สูงสุด" (ไม่มีสูงสุด = ต่ำสุด) · สูง → ลดลงถึง "ต่ำสุด" (ไม่มี = สูงสุด)
 *   ไม่ได้ใส่ effect = ใส่เท่า amount ทุกครั้ง (เช่น จุลินทรีย์ 1 ขวด)
 */
export function doseFor(value: number, min: number | null, max: number | null, rule: Pick<RuleLike, 'when' | 'amount' | 'effect'>): number | null {
  if (!rule.amount || rule.amount <= 0) return null;
  if (!rule.effect || rule.effect <= 0) return rule.amount;
  const target = rule.when === 'LOW' ? (max ?? min) : (min ?? max);
  if (target == null) return rule.amount;
  const gap = Math.abs(target - value);
  return roundDose(gap / (rule.effect / rule.amount));
}

/**
 * "ค่าจะขึ้น" ของกฎมาตรฐาน = ความแรงของสาร ÷ ปริมาณน้ำ (ลิตร) · ไม่รู้ลิตร = null (ใส่เท่า amount ทุกครั้ง)
 * ปัดให้อ่านง่าย: ≥ 1 ทศนิยม 1 ตำแหน่ง · < 1 สองตำแหน่ง · < 0.1 สามตำแหน่ง (ระบบใหญ่มาก)
 */
export function effectFor(strength: number, liters: number | null | undefined): number | null {
  if (!liters || liters <= 0) return null;
  const x = strength / liters;
  const d = x >= 1 ? 10 : x >= 0.1 ? 100 : 1000;
  return Math.max(0.001, Math.round(x * d) / d);
}

/** กฎ "วัดซ้ำพรุ่งนี้" ที่มีข้อความ = ต้องทำตามข้อความก่อน (เช่น แอมโมเนียสูง: งดอาหาร · เปลี่ยนน้ำ) → นับเป็นงานค้าง */
export const retestWithTodo = (a: { action: WaterDoT | null; note: string | null }) => a.action === 'RETEST' && !!a.note?.trim();

/** 1250 → "1,250" · 0.250 → "0.25" */
export function fmtNum(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

/** จำนวนที่ใส่: 0.5 → "ครึ่ง" */
export const fmtAmount = (n: number) => (n === 0.5 ? 'ครึ่ง' : fmtNum(n));

/** ข้อความคำแนะนำ (เก็บเป็น label ตอนกด "ทำแล้ว" ด้วย) */
export function adviceLabel(a: {
  action: WaterDoT | null;
  substanceName: string | null;
  amount: number | null;
  unit: string | null;
  note: string | null;
}): string {
  if (a.action === 'DOSE') {
    const what = `ใส่${a.substanceName ?? 'สาร'}`;
    const qty = a.amount != null ? ` ${fmtAmount(a.amount)} ${a.unit ?? ''}`.trimEnd() : '';
    return `${what}${qty}${a.note ? ` · ${a.note}` : ''}`;
  }
  if (a.action === 'RETEST') return a.note ? `${a.note} · วัดซ้ำพรุ่งนี้` : 'วัดซ้ำพรุ่งนี้';
  if (a.action === 'WARN') return a.note || 'จัดการให้ค่ากลับเข้าเกณฑ์';
  return '';
}

/** ค่าเริ่มต้นของหน่วยใส่สาร */
export const DOSE_UNITS = ['ช้อนชา', 'ช้อนแกง', 'แก้ว', 'กรัม', 'มล.', 'ขวด', 'ซอง'];

// ════════════════════════════════════════════════════════════════════
//  ค่าน้ำแบบใหม่ (L2 · docs/beginner-plan.md ข้อ 3) — ใช้เมื่อสวิตช์ water_v2 เปิดให้คนนั้น
//  v2 = false → เหมือนเดิมทุกอย่าง (statusOf ค่าที่อ่าน)
// ════════════════════════════════════════════════════════════════════

export type WaterZone = 'good' | 'watch' | 'act' | 'danger';

/** ขอบโซน (ข้อ 3.2) · ขอบบนของ "เฝ้าดู" = สูงสุดของแถวนั้น (ผู้ใช้แก้ได้) */
export const ZONE = {
  /** แอมโมเนีย: เทียบ "ค่าที่ปรับตาม pH แล้ว" */
  NH3: { good: 0.1, danger: 3 },
  /** ไนไตรท์: การ์ด MONITOR สูงสุด 3 → 3 = ต้องแก้ · น้ำเค็มน้อยกว่า 15 ppt ไนไตรท์เป็นพิษกว่า → 3 = อันตราย */
  NO2: { good: 0.25, danger: 3, lowSalinity: 15 },
  /** pH ตามการ์ด: 7.1 กับ 8.9 = อันตราย */
  PH: { dangerLow: 7.1, dangerHigh: 8.9 },
} as const;

/** ไม่ได้วัด pH / อุณหภูมิ ในครั้งเดียวกัน = คิดที่ค่านี้ (บอกบนจอ) */
export const AMMONIA_BASE = { ph: 8, tempC: 28 } as const;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * แอมโมเนียเป็นพิษขึ้นกี่เท่า เทียบกับอ่านค่าเดียวกันที่ pH 8.0 น้ำ 28 °C (ข้อ 3.1)
 * ชุดตรวจวัดแอมโมเนียรวม · ส่วนที่เป็นพิษ (NH3) = 1 / (1 + 10^(pKa - pH))
 * pKa = 0.09018 + 2729.92 / (°C + 273.15) + 0.027 (ปรับน้ำกร่อย 20-25 ppt)
 * ⚠️ สำเนาอยู่ที่หน้าเว็บ src/lib/water.ts
 */
export function ammoniaFactor(ph: number, tempC: number = AMMONIA_BASE.tempC): number {
  const frac = (p: number, t: number) => 1 / (1 + 10 ** (0.09018 + 2729.92 / (t + 273.15) + 0.027 - p));
  // กันพิมพ์ผิด (เช่น 280 แทน 28) ทำให้ตัวคูณเพี้ยนไปไกล
  return frac(clamp(ph, 6, 10), clamp(tempC, 5, 40)) / frac(AMMONIA_BASE.ph, AMMONIA_BASE.tempC);
}

/** หน่วย mg/L หรือ ppm (เท่ากัน) — ฟาร์มที่ตั้งเป็นหยดหรือหน่วยอื่นเอง = ไม่ใช้สูตร/โซน */
export const isMgL = (unit: string) => ['mg/l', 'ppm'].includes(unit.trim().toLowerCase());

export type ParamLite = { id: number; key: string | null; unit: string; min: number | null; max: number | null };
export type ReadingLite = { paramId: number; value: number };
export type AmmoniaAdj = {
  /** ค่าที่อ่านจากชุดตรวจ */
  read: number;
  /** เท่ากับอ่านได้เท่าไรถ้า pH 8.0 น้ำ 28 °C (ใช้เทียบเกณฑ์) */
  adjusted: number;
  factor: number;
  ph: number;
  tempC: number;
  phAssumed: boolean;
  tempAssumed: boolean;
};
export type Assessment = { status: WaterStatus; zone: WaterZone | null; ammonia: AmmoniaAdj | null };

/** ค่าของ key นั้นในการวัดครั้งเดียวกัน (ไม่ได้วัด = null) */
function sameTest(key: string, readings: ReadingLite[], params: ParamLite[]): number | null {
  const p = params.find((x) => x.key === key && (key !== 'SAL' || x.unit.trim().toLowerCase() === 'ppt'));
  if (!p) return null;
  return readings.find((r) => r.paramId === p.id)?.value ?? null;
}

const isOff = (s: WaterStatus) => s === 'LOW' || s === 'HIGH';

/**
 * ประเมินค่า 1 ค่าของผลวัด 1 ครั้ง · readings = ทุกค่าของการวัดครั้งนั้น (ใช้ pH/อุณหภูมิ/ความเค็มเป็นบริบท)
 * status = ใช้กับกฎต่ำ/สูง (แอมโมเนีย: เทียบค่าที่ปรับตาม pH แล้ว) · zone = แถบสี/ป๊อปอัป (เฉพาะ pH แอมโมเนีย ไนไตรท์)
 */
export function assess(p: ParamLite, value: number, readings: ReadingLite[], params: ParamLite[], v2: boolean): Assessment {
  if (!v2) return { status: statusOf(value, p.min, p.max), zone: null, ammonia: null };
  if (p.key === 'NH3' && isMgL(p.unit)) {
    const ph = sameTest('PH', readings, params);
    const t = sameTest('TEMP', readings, params);
    const factor = ammoniaFactor(ph ?? AMMONIA_BASE.ph, t ?? AMMONIA_BASE.tempC);
    const adjusted = Math.round(value * factor * 1000) / 1000;
    const status = statusOf(adjusted, p.min, p.max);
    const zone: WaterZone = adjusted >= ZONE.NH3.danger ? 'danger' : isOff(status) ? 'act' : adjusted <= ZONE.NH3.good ? 'good' : 'watch';
    return {
      status,
      zone,
      ammonia: {
        read: value,
        adjusted,
        factor: Math.round(factor * 100) / 100,
        ph: ph ?? AMMONIA_BASE.ph,
        tempC: t ?? AMMONIA_BASE.tempC,
        phAssumed: ph == null,
        tempAssumed: t == null,
      },
    };
  }
  const status = statusOf(value, p.min, p.max);
  if (p.key === 'NO2' && isMgL(p.unit)) {
    const sal = sameTest('SAL', readings, params);
    const danger = value >= ZONE.NO2.danger && sal != null && sal < ZONE.NO2.lowSalinity;
    const zone: WaterZone = danger ? 'danger' : isOff(status) ? 'act' : value <= ZONE.NO2.good ? 'good' : 'watch';
    return { status, zone, ammonia: null };
  }
  if (p.key === 'PH') {
    const zone: WaterZone = value <= ZONE.PH.dangerLow || value >= ZONE.PH.dangerHigh ? 'danger' : isOff(status) ? 'act' : 'good';
    return { status, zone, ammonia: null };
  }
  return { status, zone: null, ammonia: null };
}
