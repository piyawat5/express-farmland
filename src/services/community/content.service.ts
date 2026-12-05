import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';

// ════════════════════════════════════════════════════════════════════
//  เนื้อหาที่แอดมินตั้งเอง (P8 + L1) — AppSetting key "content"
//    nowBuilding  แถบบนสุดของแท็บไอเดีย "ตอนนี้กำลังพัฒนา: …" (ว่าง = ซ่อน)
//    videos       ลิงก์คลิปสอนต่อเรื่อง { [topicKey]: url } — เรื่องสอนทั้งหมดอยู่ที่หน้าเว็บ (lib/tours.ts)
//                 ยังไม่มีลิงก์ = หน้าสอนใช้งานไม่โชว์ปุ่ม "ดูคลิป"
//    published    key บทความในศูนย์การเรียนรู้ที่เผยแพร่แล้ว (L1 · docs/beginner-plan.md ข้อ 4)
//                 ตัวบทความอยู่ที่หน้าเว็บ (content/learn) · ไม่อยู่ในรายการ = ร่าง เห็นเฉพาะแอดมิน
//                 → ผู้ใช้อ่านทวนบนเว็บจริงแล้วกดเผยแพร่เองได้ ไม่ต้อง deploy ใหม่
// ════════════════════════════════════════════════════════════════════

export type SiteContent = {
  nowBuilding: string | null;
  videos: Record<string, string>;
  published: string[];
};

const KEY = 'content';

export async function getContent(): Promise<SiteContent> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const v = (row?.value ?? {}) as Partial<SiteContent>;
  return {
    nowBuilding: v.nowBuilding ?? null,
    videos: { ...(v.videos ?? {}) },
    published: Array.isArray(v.published) ? v.published.filter((k) => typeof k === 'string') : [],
  };
}

async function save(next: SiteContent): Promise<SiteContent> {
  const value = next as unknown as Prisma.InputJsonValue;
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
  return next;
}

/** videos / published = แทนทั้งชุด (videos ค่าว่าง = ลบลิงก์เรื่องนั้น) */
export async function updateContent(patch: { nowBuilding?: string | null; videos?: Record<string, string>; published?: string[] }): Promise<SiteContent> {
  const cur = await getContent();
  return save({
    nowBuilding: patch.nowBuilding !== undefined ? patch.nowBuilding?.trim() || null : cur.nowBuilding,
    videos:
      patch.videos !== undefined
        ? Object.fromEntries(Object.entries(patch.videos).filter(([, url]) => url.trim()).map(([k, url]) => [k, url.trim()]))
        : cur.videos,
    published: patch.published !== undefined ? [...new Set(patch.published)] : cur.published,
  });
}

/** เผยแพร่/เก็บเป็นร่าง ทีละบทความ (ปุ่มในหน้าบทความ) — ไม่ทับรายการของบทความอื่น */
export async function setPublished(key: string, on: boolean): Promise<SiteContent> {
  const cur = await getContent();
  const rest = cur.published.filter((k) => k !== key);
  return save({ ...cur, published: on ? [...rest, key] : rest });
}
