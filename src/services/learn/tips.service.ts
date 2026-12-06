import { prisma } from '../../lib/prisma';
import { assertOwned } from '../../lib/scope';
import { addDays, dayDiff, startOfLocalDay } from '../../lib/feedingCycle';
import type { AuthUser } from '../auth.service';
import { featureOn } from '../features.service';
import { getSummary } from '../water/water.service';
import { TIP_RULES } from './rules';

// ════════════════════════════════════════════════════════════════════
//  การ์ดแนะนำ + ข้อมูลประกอบป๊อปอัปปูตาย (L3 · docs/beginner-plan.md ข้อ 6)
//  backend บอกแค่ "เงื่อนไขไหนเป็นจริง + ตัวเลขประกอบ" · ข้อความทั้งหมดอยู่หน้าเว็บ src/content/tips.ts
//  ปิดการ์ดแล้ว = หน้าเว็บจำใน User.uiPrefs.tips { [id]: วันที่ } (id ผูกกับระบบ/ล็อต → ล็อตใหม่ = การ์ดใหม่)
//  อยู่หลังสวิตช์ `tips` (ปิด = ไม่มีการ์ด)
// ════════════════════════════════════════════════════════════════════

export type TipKey = 'new-system' | 'new-lot';

export type Tip = {
  /** ไม่ซ้ำ ใช้จำว่าปิดแล้ว เช่น "new-lot:123" */
  id: string;
  key: TipKey;
  /** ระบบที่เกี่ยว (หน้าเว็บโชว์เฉพาะตอนเลือกระบบนั้นอยู่) */
  systemIds: number[];
  facts: Record<string, number | string | null>;
};

/** การ์ดแนะนำที่ตรงเงื่อนไขตอนนี้ (ยังไม่กรองที่ผู้ใช้ปิดไปแล้ว) */
export async function listTips(user: AuthUser): Promise<Tip[]> {
  if (!(await featureOn('tips', user.role))) return [];
  const now = new Date();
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
