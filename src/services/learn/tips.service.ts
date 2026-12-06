import { prisma } from '../../lib/prisma';
import { assertOwned } from '../../lib/scope';
import { addDays, dayDiff, startOfLocalDay, ymdLocal } from '../../lib/feedingCycle';
import { daysBetween, detectEggStall, detectFeeding, detectWater, type HistoryTipKey } from '../../lib/tipDetect';
import type { AuthUser } from '../auth.service';
import { featureOn } from '../features.service';
import { getSummary } from '../water/water.service';
import { TIP_RULES } from './rules';

// ════════════════════════════════════════════════════════════════════
//  การ์ดแนะนำ + ข้อมูลประกอบป๊อปอัปปูตาย (L3 · docs/beginner-plan.md ข้อ 6)
//  backend บอกแค่ "เงื่อนไขไหนเป็นจริง + ตัวเลขประกอบ" · ข้อความทั้งหมดอยู่หน้าเว็บ src/content/tips.ts
//  ปิดการ์ดแล้ว = หน้าเว็บจำใน User.uiPrefs.tips { [id]: วันที่ } (id ผูกกับระบบ/ล็อต → ล็อตใหม่ = การ์ดใหม่)
//  ระบบแรก/ล็อตแรก อยู่หลังสวิตช์ `tips` · ตัวตรวจย้อนหลัง (L5) อยู่หลังสวิตช์ `tips_history`
// ════════════════════════════════════════════════════════════════════

export type TipKey = 'new-system' | 'new-lot' | HistoryTipKey;

export type Tip = {
  /** ไม่ซ้ำ ใช้จำว่าปิดแล้ว เช่น "new-lot:123" · L5 = "<เรื่อง>:<ระบบหรือปู>:<จุดเริ่มเหตุการณ์>" */
  id: string;
  key: TipKey;
  /** ระบบที่เกี่ยว (หน้าเว็บโชว์เฉพาะตอนเลือกระบบนั้นอยู่) */
  systemIds: number[];
  /** การ์ดของปูรายตัว (L5) */
  crabIds?: number[];
  facts: Record<string, number | string | null>;
};

/** การ์ดแนะนำที่ตรงเงื่อนไขตอนนี้ (การ์ดที่กดซ่อนแล้ว หน้าเว็บกรองเอง · L5 กรองเรื่องที่เพิ่งซ่อนให้ที่นี่) */
export async function listTips(user: AuthUser): Promise<Tip[]> {
  const [l3, l5] = await Promise.all([featureOn('tips', user.role), featureOn('tips_history', user.role)]);
  const now = new Date();
  const tips: Tip[] = [];
  if (l3) tips.push(...(await firstTips(user, now)));
  if (l5) tips.push(...(await historyTips(user, now)));
  return tips;
}

/** L3: ระบบแรก + 2 ล็อตแรก */
async function firstTips(user: AuthUser, now: Date): Promise<Tip[]> {
  const tips: Tip[] = [];

  // ระบบแรกของฟาร์ม · อายุไม่ถึง 6 สัปดาห์ → ระบบกรองอาจยังไม่พร้อม
  const first = await prisma.crabSystem.findFirst({
    where: { ownerId: user.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, createdAt: true },
  });
  if (first) {
    const ageDays = dayDiff(now, first.createdAt);
    if (ageDays < TIP_RULES.newSystemDays) tips.push({ id: `new-system:${first.id}`, key: 'new-system', systemIds: [first.id], facts: { ageDays } });
  }

  // 2 ล็อตแรกของฟาร์ม · รับเข้ามาไม่เกิน 7 วัน · มีปูแล้ว (รับปูเข้ายังไม่เสร็จ = ยังไม่ขึ้น)
  const lots = await prisma.crabLot.findMany({
    where: { ownerId: user.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: TIP_RULES.firstLots,
    select: { id: true, receivedAt: true },
  });
  const recent = lots.filter((l) => {
    const d = dayDiff(now, l.receivedAt);
    return d >= 0 && d <= TIP_RULES.newLotCardDays;
  });
  if (recent.length) {
    const rows = await prisma.crab.groupBy({
      by: ['lotId', 'systemId'],
      where: { lotId: { in: recent.map((l) => l.id) }, deletedAt: null },
      _count: { _all: true },
    });
    for (const l of recent) {
      const mine = rows.filter((r) => r.lotId === l.id);
      const count = mine.reduce((s, r) => s + r._count._all, 0);
      if (!count) continue;
      tips.push({ id: `new-lot:${l.id}`, key: 'new-lot', systemIds: mine.map((r) => r.systemId), facts: { days: dayDiff(now, l.receivedAt), count } });
    }
  }
  return tips;
}

const num = (d: { toNumber(): number } | null) => (d == null ? null : d.toNumber());

/**
 * L5: ตัวตรวจย้อนหลังจากข้อมูลที่มีอยู่แล้ว (ค่าน้ำ · บันทึกการกิน · % ไข่) — ตัวตรวจจริงอยู่ lib/tipDetect.ts
 * ทุกระบบของเจ้าของในคำขอเดียว · เรื่องที่เพิ่งกดซ่อนไป (ระบบ/ปูเดียวกัน) ไม่ขึ้นซ้ำใน `repeatDays` วัน
 */
async function historyTips(user: AuthUser, now: Date): Promise<Tip[]> {
  const systems = await prisma.crabSystem.findMany({
    where: { ownerId: user.id },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: { id: true, createdAt: true },
  });
  if (!systems.length) return [];
  const sysIds = systems.map((s) => s.id);
  const [v2, params, alive, rounds, eggs, me, ...tests] = await Promise.all([
    featureOn('water_v2', user.role),
    prisma.waterParam.findMany({
      where: { systemId: { in: sysIds }, active: true },
      select: { id: true, systemId: true, key: true, name: true, unit: true, min: true, max: true },
    }),
    prisma.crab.groupBy({ by: ['systemId'], where: { ownerId: user.id, status: 'ALIVE', deletedAt: null }, _count: { _all: true } }),
    prisma.feedingRound.findMany({
      where: { systemId: { in: sysIds }, status: 'DONE', feedDate: { gte: ymdLocal(addDays(now, -30)) } },
      orderBy: [{ feedDate: 'desc' }, { id: 'desc' }],
      select: { id: true, systemId: true, feedDate: true, entries: { select: { crabId: true, result: true } } },
    }),
    prisma.crab.findMany({
      where: { ownerId: user.id, status: 'ALIVE', deletedAt: null, type: 'EGG' },
      select: {
        id: true,
        systemId: true,
        name: true,
        box: { select: { code: true } },
        checks: { where: { pct: { not: null } }, orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }], take: 12, select: { id: true, checkedAt: true, pct: true } },
      },
    }),
    prisma.user.findUnique({ where: { id: user.id }, select: { uiPrefs: true } }),
    // ผลวัด 20 ครั้งล่าสุดต่อระบบ (ไม่จำกัดอายุ: การ์ด "ไม่ได้วัดน้ำนาน" ต้องรู้ครั้งล่าสุดเสมอ)
    ...sysIds.map((id) =>
      prisma.waterTest.findMany({
        where: { systemId: id },
        orderBy: [{ testedAt: 'desc' }, { id: 'desc' }],
        take: 20,
        select: { id: true, testedAt: true, readings: { select: { paramId: true, value: true } } },
      }),
    ),
  ]);

  const crabIds = [...new Set(rounds.flatMap((r) => r.entries.map((e) => e.crabId)))];
  const fed = crabIds.length
    ? await prisma.crab.findMany({
        where: { id: { in: crabIds }, deletedAt: null },
        select: { id: true, name: true, systemId: true, status: true, box: { select: { code: true } }, lot: { select: { receivedAt: true } } },
      })
    : [];
  const feedCrabs = fed.map((c) => ({ id: c.id, name: c.name, box: c.box?.code ?? null, systemId: c.systemId, alive: c.status === 'ALIVE', receivedAt: c.lot.receivedAt }));

  const out: Tip[] = [];
  systems.forEach((s, i) => {
    out.push(
      ...detectWater(
        {
          systemId: s.id,
          systemAgeDays: Math.max(0, dayDiff(now, s.createdAt)),
          aliveCrabs: alive.find((a) => a.systemId === s.id)?._count._all ?? 0,
          v2,
          params: params.filter((p) => p.systemId === s.id).map((p) => ({ id: p.id, key: p.key, name: p.name, unit: p.unit, min: num(p.min), max: num(p.max) })),
          tests: tests[i].map((t) => ({ id: t.id, testedAt: t.testedAt, readings: t.readings.map((r) => ({ paramId: r.paramId, value: r.value.toNumber() })) })),
        },
        now,
        TIP_RULES,
      ),
      ...detectFeeding({ systemId: s.id, rounds: rounds.filter((r) => r.systemId === s.id), crabs: feedCrabs }, now, TIP_RULES),
    );
  });
  for (const c of eggs) {
    const t = detectEggStall(
      { crabId: c.id, systemId: c.systemId, name: c.name, box: c.box?.code ?? null, checks: c.checks.map((x) => ({ id: x.id, checkedAt: x.checkedAt, pct: x.pct! })) },
      TIP_RULES,
    );
    if (t) out.push(t);
  }

  // ซ่อนเรื่องเดียวกันไปไม่ถึง repeatDays วัน = ยังไม่ขึ้น (เหตุการณ์ใหม่ของเรื่องเดิม ไม่ต้องสอนซ้ำถี่ๆ)
  const hidden = (((me?.uiPrefs ?? {}) as Record<string, unknown>).tips ?? {}) as Record<string, string>;
  return out.filter((t) => {
    const group = t.id.slice(0, t.id.lastIndexOf(':') + 1);
    return !Object.entries(hidden).some(
      ([id, at]) => id !== t.id && id.startsWith(group) && typeof at === 'string' && daysBetween(now, at) < TIP_RULES.repeatDays,
    );
  });
}

/**
 * ข้อมูลประกอบป๊อปอัปปูตาย — หน้าเว็บใช้เรียงสาเหตุที่น่าจะเป็น
 * ค่าน้ำ = "ค่าล่าสุดที่รู้" ของแต่ละค่า (ชุดเดียวกับแถบสถานะน้ำบนหน้ากล่องปู)
 */
export async function deathFacts(user: AuthUser, crabId: number) {
  const crab = assertOwned(
    await prisma.crab.findFirst({
      where: { id: crabId, deletedAt: null },
      select: {
        id: true,
        ownerId: true,
        name: true,
        status: true,
        diedAt: true,
        systemId: true,
        lot: { select: { receivedAt: true } },
        system: { select: { name: true, createdAt: true } },
      },
    }),
    user,
    'ปูตัวนี้',
  );
  const now = new Date();
  const diedAt = crab.diedAt ?? now;
  // "ใน 3 วัน" = วันนี้กับ 2 วันก่อนหน้า (นับเป็นวัน ไม่ใช่ 72 ชั่วโมง)
  const since = startOfLocalDay(addDays(now, -(TIP_RULES.deathCluster.days - 1)));
  const [deadInSystem3d, water] = await Promise.all([
    prisma.crab.count({ where: { systemId: crab.systemId, status: 'DEAD', deletedAt: null, diedAt: { gte: since } } }),
    getSummary(user, crab.systemId),
  ]);
  const daysSinceIntake = Math.max(0, dayDiff(diedAt, crab.lot.receivedAt));
  const systemAgeDays = Math.max(0, dayDiff(now, crab.system.createdAt));
  const lastWaterTestDaysAgo = water.testedAt ? Math.max(0, dayDiff(now, water.testedAt)) : null;
  return {
    crabId: crab.id,
    crabName: crab.name,
    dead: crab.status === 'DEAD',
    systemId: crab.systemId,
    systemName: crab.system.name,
    daysSinceIntake,
    systemAgeDays,
    lastWaterTestDaysAgo,
    /** ค่าน้ำล่าสุดที่หลุดเกณฑ์ (key = ค่าเริ่มต้น PH/NH3/… · ค่าที่เพิ่มเอง = null) */
    outOfRange: water.off.map((o) => ({ key: o.key, name: o.name, status: o.status, danger: o.danger })),
    deadInSystem3d,
    /** เงื่อนไขที่เป็นจริง (ตัวเลขเกณฑ์อยู่ services/learn/rules.ts ที่เดียว) */
    flags: {
      cluster: deadInSystem3d >= TIP_RULES.deathCluster.count,
      recentIntake: daysSinceIntake <= TIP_RULES.transportDays,
      newSystem: systemAgeDays < TIP_RULES.newSystemDays,
      waterStale: lastWaterTestDaysAgo == null || lastWaterTestDaysAgo > TIP_RULES.waterStaleDays,
    },
    clusterDays: TIP_RULES.deathCluster.days,
  };
}
