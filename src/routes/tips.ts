import { Router } from 'express';
import { asyncHandler } from '../lib/http';
import { listTips } from '../services/learn/tips.service';

// ════════════════════════════════════════════════════════════════════
//  การ์ดแนะนำ (L3 · docs/beginner-plan.md ข้อ 6) — ชั้น "มีสิทธิ์ใช้งาน" (อ่านข้อมูลฟาร์ม)
//  สวิตช์ `tips` ปิดสำหรับคนนี้ = []
// ════════════════════════════════════════════════════════════════════

export const tipsRouter = Router();

tipsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listTips(req.user!));
  }),
);
