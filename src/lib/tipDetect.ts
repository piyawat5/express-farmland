import { assess, type ParamLite, type WaterStatus } from './water';

// ════════════════════════════════════════════════════════════════════
//  ตัวตรวจย้อนหลังของการ์ดแนะนำ (L5 · docs/beginner-plan.md ข้อ 6) — pure function ไม่แตะ DB
//  ⚠️ สำเนาอยู่ที่หน้าเว็บ src/lib/tipDetect.ts (เดโมใช้ตัวเดียวกัน) แก้ที่หนึ่งต้องแก้อีกที่
//  ตัวเลขเกณฑ์ส่งเข้ามาทาง `R` (backend = services/learn/rules.ts · เดโม = api/mock/tips.ts)
//
//  id ของการ์ด = "<เรื่อง>:<ระบบหรือปู>:<จุดเริ่มของเหตุการณ์>"
//  → เงื่อนไขยังเป็นจริงต่อเนื่อง = id เดิม (ซ่อนแล้วไม่ขึ้นซ้ำ) · หายแล้วกลับมาใหม่ = id ใหม่
// ════════════════════════════════════════════════════════════════════

export type HistoryTipKey =
  | 'alk-low'
  | 'ph-swing'
  | 'salinity-swing'
  | 'temp-swing'
  | 'cycling'
  | 'mineral-low'
  | 'water-stale'
  | 'group-refuse'
  | 'crab-refuse'
  | 'egg-stall';

export type DetectedTip = {
  id: string;
  key: HistoryTipKey;
  systemIds: number[];
  /** การ์ดของปูรายตัว (ไม่กินหลายรอบ · % ไข่ไม่ขึ้น) */
  crabIds?: number[];
  facts: Record<string, number | string | null>;
};

export type HistoryRules = {
  newSystemDays: number;
  alkLowTests: number;
  swing: { PH: number; SAL: number; TEMP: number };
  swingWithinDays: number;
  waterFreshDays: number;
  waterStaleCardDays: number;
  groupRefuse: { pct: number; minCrabs: number };
  crabRefuseRounds: number;
  intakeGraceDays: number;
  feedFreshDays: number;
  eggStall: { checks: number; minSpanDays: number; belowPct: number };
};

type When = Date | string;

/** เที่ยงคืนของวันนั้น (เวลาเครื่อง) · "YYYY-MM-DD" = วันนั้นตามปฏิทิน ไม่ใช่ UTC */
function day0(d: When): number {
  const m = typeof d === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(d) : null;
  const x = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

/** a ห่างจาก b กี่วัน (นับตามวันในปฏิทิน) */
export const daysBetween = (a: When, b: When) => Math.round((day0(a) - day0(b)) / 86_400_000);

/** จำนวนตัวติดกันตั้งแต่ตัวแรก (ล่าสุด) ที่ตรงเงื่อนไข */
function run<T>(xs: T[], ok: (x: T) => boolean): number {
  let n = 0;
  while (n < xs.length && ok(xs[n])) n++;
  return n;
}

// ── น้ำ ──────────────────────────────────────────────────────────────

export type WaterInput = {
  systemId: number;
  systemAgeDays: number;
  aliveCrabs: number;
  /** สวิตช์ค่าน้ำแบบใหม่ของเจ้าของ (แอมโมเนียคิดตาม pH) */
  v2: boolean;
  /** เฉพาะค่าที่ยังวัดอยู่ */
  params: (ParamLite & { name: string })[];
  /** ใหม่ → เก่า */
  tests: { id: number; testedAt: When; readings: { paramId: number; value: number }[] }[];
};

type Point = { testId: number; testedAt: When; value: number; status: WaterStatus };

/** ความเค็ม/อุณหภูมิ ดูการแกว่งเฉพาะหน่วยที่รู้จัก (ตั้งหน่วยอื่นเอง = ตัวเลขเทียบเกณฑ์ไม่ได้) */
const SWING_UNITS: Record<'PH' | 'SAL' | 'TEMP', string[] | null> = {
  PH: null,
  SAL: ['ppt', 'psu', '‰'],
  TEMP: ['°c', 'c', 'องศา'],
};

function seriesOf(w: WaterInput, key: string) {
  const p = w.params.find((x) => x.key === key);
  if (!p) return null;
  const pts: Point[] = [];
  for (const t of w.tests) {
    const r = t.readings.find((x) => x.paramId === p.id);
    if (r) pts.push({ testId: t.id, testedAt: t.testedAt, value: r.value, status: assess(p, r.value, t.readings, w.params, w.v2).status });
  }
  return { p, pts };
}

/**
 * ผลวัดหลายค่ารวมกัน (เช่น แอมโมเนีย + ไนไตรท์) → ผลวัดที่วัดตัวใดตัวหนึ่ง ใหม่ → เก่า
 * พร้อมชื่อค่าที่ตรง `want` ในผลวัดนั้น
 */
function combined(w: WaterInput, keys: string[], want: WaterStatus) {
  const ss = keys.map((k) => seriesOf(w, k)).filter((s): s is NonNullable<typeof s> => !!s);
  return w.tests
    .filter((t) => ss.some((s) => s.pts.some((x) => x.testId === t.id)))
    .map((t) => ({ id: t.id, testedAt: t.testedAt, hit: ss.filter((s) => s.pts.find((x) => x.testId === t.id)?.status === want).map((s) => s.p.name) }));
}

export function detectWater(w: WaterInput, now: Date, R: HistoryRules): DetectedTip[] {
  const out: DetectedTip[] = [];
  const fresh = (at: When) => daysBetween(now, at) <= R.waterFreshDays;
  const push = (key: HistoryTipKey, anchor: number, facts: DetectedTip['facts']) =>
    out.push({ id: `${key}:${w.systemId}:${anchor}`, key, systemIds: [w.systemId], facts });

  // ระบบที่มีปู ไม่ได้วัดน้ำนาน (ยังไม่เคยวัดเลย = ⚠ วัดครั้งแรกดูแลอยู่แล้ว)
  if (w.aliveCrabs > 0 && w.tests.length) {
    const d = daysBetween(now, w.tests[0].testedAt);
    if (d > R.waterStaleCardDays) push('water-stale', w.tests[0].id, { days: d });
  }

  // อัลคาไลน์ต่ำติดกันหลายครั้ง
  const alk = seriesOf(w, 'ALK');
  if (alk?.pts.length && fresh(alk.pts[0].testedAt)) {
    const n = run(alk.pts, (x) => x.status === 'LOW');
    if (n >= R.alkLowTests) push('alk-low', alk.pts[n - 1].testId, { times: n, value: alk.pts[0].value, min: alk.p.min, unit: alk.p.unit });
  }

  // pH / ความเค็ม / อุณหภูมิ เปลี่ยนแรงจากครั้งก่อน
  const swings: [keyof typeof SWING_UNITS, HistoryTipKey][] = [
    ['PH', 'ph-swing'],
    ['SAL', 'salinity-swing'],
    ['TEMP', 'temp-swing'],
  ];
  for (const [k, key] of swings) {
    const s = seriesOf(w, k);
    if (!s || s.pts.length < 2 || !fresh(s.pts[0].testedAt)) continue;
    const units = SWING_UNITS[k];
    if (units && !units.includes(s.p.unit.trim().toLowerCase())) continue;
    const [a, b] = s.pts;
    const gap = daysBetween(a.testedAt, b.testedAt);
    const delta = Math.round((a.value - b.value) * 100) / 100;
    if (gap <= R.swingWithinDays && Math.abs(delta) >= R.swing[k]) push(key, a.testId, { from: b.value, to: a.value, delta, days: gap, unit: s.p.unit });
  }

  // ระบบใหม่ แอมโมเนีย/ไนไตรท์เกินเกณฑ์ = ระบบกรองยังไม่พร้อม
  if (w.systemAgeDays < R.newSystemDays) {
    const ts = combined(w, ['NH3', 'NO2'], 'HIGH');
    if (ts.length && fresh(ts[0].testedAt)) {
      const n = run(ts, (t) => t.hit.length > 0);
      if (n) push('cycling', ts[n - 1].id, { ageDays: w.systemAgeDays, names: ts[0].hit.join(' ') });
    }
  }

  // Mg / Ca ต่ำ = ลอกคราบยาก
  const ms = combined(w, ['MG', 'CA'], 'LOW');
  if (ms.length && fresh(ms[0].testedAt)) {
    const n = run(ms, (t) => t.hit.length > 0);
    if (n) push('mineral-low', ms[n - 1].id, { names: ms[0].hit.join(' ') });
  }
  return out;
}

// ── การกิน ───────────────────────────────────────────────────────────

export type EatResultT = 'ATE' | 'LITTLE' | 'NONE';

export type FeedInput = {
  systemId: number;
  /** รอบที่ปิดแล้ว (DONE) ใหม่ → เก่า */
  rounds: { id: number; feedDate: string; entries: { crabId: number; result: EatResultT }[] }[];
  /** ปูที่อยู่ในรอบเหล่านั้น (ที่ลบไปแล้วไม่ต้องส่ง) */
  crabs: { id: number; name: string; box: string | null; systemId: number; alive: boolean; receivedAt: When }[];
};

export function detectFeeding(f: FeedInput, now: Date, R: HistoryRules): DetectedTip[] {
  const out: DetectedTip[] = [];
  if (!f.rounds.length || daysBetween(now, f.rounds[0].feedDate) > R.feedFreshDays) return out;
  const crabs = new Map(f.crabs.map((c) => [c.id, c]));
  /** ปูที่รับเข้ามาไม่ถึง 3 วัน ไม่นับ (ไม่กินเป็นเรื่องปกติ) */
  const counted = (crabId: number, feedDate: string) => {
    const c = crabs.get(crabId);
    return !!c && daysBetween(feedDate, c.receivedAt) >= R.intakeGraceDays;
  };

  // หลายตัวไม่กินในรอบเดียวกัน = มักเป็นเรื่องน้ำ
  const stat = (r: FeedInput['rounds'][number]) => {
    const es = r.entries.filter((e) => counted(e.crabId, r.feedDate));
    return { none: es.filter((e) => e.result === 'NONE').length, total: es.length };
  };
  const n = run(f.rounds, (r) => {
    const s = stat(r);
    return s.total > 0 && s.none >= R.groupRefuse.minCrabs && s.none * 100 >= R.groupRefuse.pct * s.total;
  });
  if (n) {
    const s = stat(f.rounds[0]);
    out.push({
      id: `group-refuse:${f.systemId}:${f.rounds[n - 1].id}`,
      key: 'group-refuse',
      systemIds: [f.systemId],
      facts: { none: s.none, total: s.total, pct: Math.round((s.none * 100) / s.total), rounds: n },
    });
  }

  // ตัวเดียวไม่กินหลายรอบติด = ใกล้ลอกคราบหรือป่วย
  for (const c of f.crabs) {
    if (!c.alive || c.systemId !== f.systemId) continue;
    const mine = f.rounds.flatMap((r) => {
      const e = r.entries.find((x) => x.crabId === c.id);
      return e && counted(c.id, r.feedDate) ? [{ roundId: r.id, feedDate: r.feedDate, result: e.result }] : [];
    });
    if (!mine.length || daysBetween(now, mine[0].feedDate) > R.feedFreshDays) continue;
    const k = run(mine, (x) => x.result === 'NONE');
    if (k >= R.crabRefuseRounds) {
      out.push({ id: `crab-refuse:${c.id}:${mine[k - 1].roundId}`, key: 'crab-refuse', systemIds: [f.systemId], crabIds: [c.id], facts: { rounds: k, name: c.name, box: c.box } });
    }
  }
  return out;
}

// ── % ไข่ ─────────────────────────────────────────────────────────────

export type EggInput = {
  crabId: number;
  systemId: number;
  name: string;
  box: string | null;
  /** รอบเช็คที่มี % ไข่ ใหม่ → เก่า */
  checks: { id: number; checkedAt: When; pct: number }[];
};

/** ปูไข่ที่ % ไม่ขึ้นหลายรอบเช็คติด (แต่ละรอบไม่มากกว่ารอบก่อน) */
export function detectEggStall(e: EggInput, R: HistoryRules): DetectedTip | null {
  const cs = e.checks;
  if (!cs.length || cs[0].pct >= R.eggStall.belowPct) return null;
  let k = 0;
  while (k + 1 < cs.length && cs[k].pct <= cs[k + 1].pct) k++;
  if (k + 1 < R.eggStall.checks) return null;
  const days = daysBetween(cs[0].checkedAt, cs[k].checkedAt);
  if (days < R.eggStall.minSpanDays) return null;
  return {
    id: `egg-stall:${e.crabId}:${cs[k].id}`,
    key: 'egg-stall',
    systemIds: [e.systemId],
    crabIds: [e.crabId],
    facts: { checks: k + 1, pct: cs[0].pct, days, name: e.name, box: e.box },
  };
}
