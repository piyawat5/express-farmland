-- ค่าน้ำมาตรฐาน (2026-11-28 · ลูกค้าขอ: ตั้งค่าน้ำ + สิ่งที่ต้องทำเมื่อต่ำ/สูง ให้เลย ไม่ต้องกรอกเอง)
-- เพิ่มอย่างเดียว: โค้ดเก่าที่ยังรันบนเว็บจริงใช้ต่อได้ระหว่างรอ deploy

-- ปริมาณน้ำทั้งระบบ (ลิตร) ใช้คำนวณจำนวนสารในกฎมาตรฐาน · เวลาที่ตรวจ/ใส่ค่ามาตรฐานแล้ว (null = ระบบเก่ายังไม่เคยตรวจ)
ALTER TABLE `CrabSystem`
  ADD COLUMN `waterLiters` INTEGER NULL,
  ADD COLUMN `waterDefaultsAt` DATETIME(3) NULL;

-- กฎมาตรฐานที่ระบบตั้งให้ (เปลี่ยนลิตรแล้วคิด "ค่าจะขึ้น" ใหม่ให้) · ผู้ใช้แก้กฎเอง = false
ALTER TABLE `WaterRule` ADD COLUMN `auto` BOOLEAN NOT NULL DEFAULT false;
