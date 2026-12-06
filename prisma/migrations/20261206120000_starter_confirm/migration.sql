-- L4 แผนอาหารเริ่มต้น + ยืนยันครั้งแรก (2026-12-06 · docs/beginner-plan.md ข้อ 7)
-- เพิ่มอย่างเดียว ค่าเริ่มต้น false = แผน/ระบบเดิมทุกแถว และแถวที่โค้ดเก่าสร้างระหว่างรอ deploy ถือว่าตรวจแล้ว
ALTER TABLE `CrabSystem` ADD COLUMN `waterConfirmNeeded` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `FeedingPlan` ADD COLUMN `confirmNeeded` BOOLEAN NOT NULL DEFAULT false;
