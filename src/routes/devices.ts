import { Router } from 'express';
import { z } from 'zod';
import { AppError, asyncHandler } from '../lib/http';
import { SENSOR_KEYS } from '../lib/sensor';
import { idParam } from '../lib/validation';
import { validate } from '../middleware/validate';
import * as devices from '../services/devices/device.service';
import { featureOn } from '../services/features.service';

// ════════════════════════════════════════════════════════════════════
//  อุปกรณ์วัดค่าน้ำอัตโนมัติ (docs/farmland-iot-ph-realtime.md)
//   /device   = เครื่อง (ESP32) ส่งค่า — ใช้กุญแจ x-device-key แทนการล็อกอิน (mount ก่อน requireAuth)
//   /devices  = เจ้าของจัดการเครื่อง/ดูค่า — ชั้นมีสิทธิ์ใช้งาน + สวิตช์ iot
// ════════════════════════════════════════════════════════════════════

const LIMITS: Record<(typeof SENSOR_KEYS)[number], [number, number]> = { PH: [0, 14], TEMP: [-10, 100], SAL: [0, 100] };

const readingsBody = z.object({
  fw: z.string().trim().max(20).optional(),
  // ไม่ส่งมา = ถือว่ายังไม่คาลิเบรต
  calibrated: z.boolean().default(false),
  values: z
    .array(
      z
        .object({ key: z.enum(SENSOR_KEYS), value: z.number() })
        .refine((v) => v.value >= LIMITS[v.key][0] && v.value <= LIMITS[v.key][1], 'ค่าอยู่นอกช่วงที่วัดได้'),
    )
    .min(1)
    .max(5)
    .refine((vs) => new Set(vs.map((v) => v.key)).size === vs.length, 'ส่งค่าเดียวกันซ้ำ'),
});

// ── เครื่อง ──
export const deviceIngestRouter = Router();

deviceIngestRouter.post(
  '/readings',
  asyncHandler(async (req, res) => {
    // กุญแจก่อน body: คนที่ไม่มีกุญแจไม่ได้รู้อะไรเรื่องรูปข้อมูล
    const device = await devices.authDevice(req.get('x-device-key'));
    res.json(await devices.receiveReadings(device, readingsBody.parse(req.body)));
  }),
);

// ── เจ้าของ ──
export const deviceRouter = Router();
const name = z.string().trim().min(1, 'ตั้งชื่ออุปกรณ์').max(40);
const systemId = z.number().int().positive();

deviceRouter.use(
  asyncHandler(async (req, _res, next) => {
    if (!(await featureOn('iot', req.user!.role))) throw new AppError(403, 'ยังไม่ได้เปิดใช้อุปกรณ์วัดอัตโนมัติ');
    next();
  }),
);

deviceRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await devices.listDevices(req.user!));
  }),
);

deviceRouter.get(
  '/live',
  validate({ query: z.object({ systemId: z.coerce.number().int().positive() }) }),
  asyncHandler(async (req, res) => {
    res.json(await devices.getLive(req.user!, Number(req.query.systemId)));
  }),
);

deviceRouter.post(
  '/',
  validate({ body: z.object({ name, systemId }) }),
  asyncHandler(async (req, res) => {
    res.status(201).json(await devices.createDevice(req.user!, req.body));
  }),
);

deviceRouter.post(
  '/alerts/:id/ack',
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    await devices.ackAlert(req.user!, Number(req.params.id));
    res.status(204).end();
  }),
);

deviceRouter.patch(
  '/:id',
  validate({ params: idParam, body: z.object({ name, systemId, active: z.boolean() }).partial() }),
  asyncHandler(async (req, res) => {
    res.json(await devices.updateDevice(req.user!, Number(req.params.id), req.body));
  }),
);

deviceRouter.post(
  '/:id/rotate-key',
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    res.json(await devices.rotateKey(req.user!, Number(req.params.id)));
  }),
);

deviceRouter.delete(
  '/:id',
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    await devices.deleteDevice(req.user!, Number(req.params.id));
    res.status(204).end();
  }),
);
