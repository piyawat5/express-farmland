# งาน: รับค่า pH จาก ESP32 เข้า farmland แบบ realtime และแจ้งเตือนเจ้าของบัญชี

เขียน 28 ธ.ค. 2026 จากการอ่านโค้ดจริง (อ่านอย่างเดียว ยังไม่ได้แก้หรือรันอะไร)
- Backend: `D:\my-project\Backend\express-farmland` branch `v2` (commit 0623bde)
- Frontend: `D:\my-project\Frontend\farmland-web` branch `v2` (commit d38229e)

**ถึง Claude Code:** อ่าน `CLAUDE.md` ของทั้ง 2 repo ก่อนเริ่ม แล้วทำทีละเฟสตามลำดับ จบเฟสให้ผู้ใช้ทดสอบก่อนไปต่อ ถ้าโค้ดปัจจุบันไม่ตรงกับที่เขียนไว้ที่นี่ ให้ยึดโค้ดและบอกผู้ใช้

## เป้าหมาย
หัววัด pH 1 ชุด → ESP32 → API → ขึ้นหน้าน้ำทันที และเด้งเตือนเฉพาะบัญชีเจ้าของเครื่อง (เครื่องแรกเป็นของบัญชี LINE "เจมส์ปิ")

## สถานะฮาร์ดแวร์
- ESP32 อ่านหัววัด E-201-C ได้แล้ว ค่านิ่ง: น้ำเปล่า ~6.75, เซเว่นอัพผสมน้ำ ~3.33 (**ยังไม่คาลิเบรต** รอน้ำกลั่น)
- ใช้ขา D34 (ADC1) จึงใช้พร้อม Wi-Fi ได้ (ADC2 ใช้ไม่ได้ตอนเปิด Wi-Fi)
- โค้ดปัจจุบัน `Downloads\ph_meter\ph_meter.ino` ส่งค่าออก USB อย่างเดียว ยังไม่มี Wi-Fi

## แยกบัญชียังไง (หัวใจของงานนี้)
```
กุญแจในเครื่อง (x-device-key) → Device → ownerId (User) → WebSocket ทุกจอของ user นั้น
                                       → systemId (ระบบปู)
```
- ผูกด้วย **`User.id`** ไม่ใช่ชื่อที่แสดง เพราะชื่อ LINE ซ้ำและเปลี่ยนได้
- ผู้ใช้ล็อกอิน LINE → กดเพิ่มอุปกรณ์ → ระบบใช้ `req.user.id` เป็นเจ้าของเอง ไม่มีช่องให้พิมพ์ชื่อบัญชี
- ESP32 ส่งแค่กุญแจกับค่าที่วัด **ห้ามรับ `ownerId`/`systemId` จาก body**
- ห้ามฝัง JWT ของผู้ใช้ใน ESP32 (ตรงกับข้อควรระวังใน `docs/freshwater-automation/06-future-phases.md` เฟส 4)
- `model Device` ตัวนี้ให้ระบบเติมน้ำจืด (เฟส 4 ในไฟล์นั้น) ใช้ร่วมได้ อย่าสร้างซ้ำ

## ข้อห้าม / จุดที่พลาดง่าย
1. **ห้ามบันทึกค่าเซนเซอร์ลง `WaterTest`** เพราะ
   - `loadSystem()` ใช้ 30 ผลวัดล่าสุดหา "ค่าล่าสุดที่รู้" ถ้าส่งทุกนาที ค่าอัลคาไลน์/แอมโมเนียที่วัดมือจะหลุดหายไปในครึ่งชั่วโมง
   - `recordTest()` เรียก `waterTested()` ซึ่งปิดงาน "วัดค่าน้ำ" ผู้ใช้จะไม่ถูกเตือนให้วัดค่าอื่น
2. ฝั่งหน้าเว็บ WebSocket ต่อสายเฉพาะตอน `needed()` เป็นจริง (มี `listeners` หรือ `rooms`) และ `inboxFns` **ไม่ถูกนับ** ถ้าเพิ่มผู้ฟังใหม่โดยไม่แก้ `needed()` จะไม่เด้งเตือนตอนอยู่หน้าอื่น
3. เว็บมีตัวจริงตัวเดียว ไม่มี dev/uat และมีลูกค้าจ่ายเงินแล้ว: migration ต้อง**เพิ่มอย่างเดียว** ถามผู้ใช้ก่อนรันกับ DB จริง และซ่อนทุกอย่างหลังสวิตช์
4. route รับค่าจากเครื่องต้อง mount **ก่อน** `api.use(requireAuth)` และไม่ผ่าน `markDirty`
5. ข้อความที่ผู้ใช้เห็น: ภาษาไทย ห้ามใช้ขีดยาว ปุ่มสูงอย่างน้อย 44px ไม่ใช้ `backdrop-filter` และต้องเติม mock คู่กับ http
6. Passenger พัก process ได้ อย่าพึ่งตัวจับเวลาในโปรเซส สถานะที่สำคัญต้องอยู่ใน DB

## กันกระทบลูกค้าที่ใช้อยู่
- **สำรอง DB ก่อนรัน migration** และตรวจว่ากู้คืนได้
- ให้ผู้ใช้อ่าน `migration.sql` ก่อน ต้องมีแค่ `CREATE TABLE`, `CREATE INDEX` และ `ADD CONSTRAINT` ของตารางใหม่ 3 ตาราง ถ้ามี `DROP`, `MODIFY`, `RENAME` หรือแตะคอลัมน์ของตารางเดิม ให้หยุด
- กับ DB จริงใช้ `prisma migrate deploy` เท่านั้น **ห้าม** `migrate reset`, `db push` และห้ามตอบ yes ถ้า `migrate dev` ขอ reset (ข้อมูลหายทั้งหมด)
- เช็คก่อนว่า `.env` ในเครื่องชี้ DB ไหน ถ้าเป็นตัวจริง การทดสอบใน localhost ก็เขียนลง DB จริง ให้ใช้เฉพาะบัญชีและ "ระบบทดสอบ" ของผู้ใช้เอง
- สวิตช์ `iot` ต้องเป็น admin จนกว่าผู้ใช้สั่งเปลี่ยน และต้องเช็คทั้งฝั่ง API กับหน้าเว็บ
- ไฟล์ที่ลูกค้าใช้ร่วมอยู่และต้องเทสของเดิมซ้ำ: `realtime.ts` ทั้ง 2 ฝั่ง (รอบให้อาหาร 2 แท็บ, หมู่บ้าน), `routes/index.ts`, `tick()` (อีเมลสรุปต้องยังส่ง แม้ส่วนเซนเซอร์ error ให้ครอบ try/catch แยก), `AppLayout`, `WaterView`
- deploy ตอนคนใช้น้อย เลี่ยงช่วงให้อาหาร (แอปรีสตาร์ท) ลำดับ: migration → backend → frontend · จด commit เดิมไว้ถอยกลับ ตารางใหม่ทิ้งไว้ได้ไม่ต้องลบ

---

## เฟส 1: Backend

### สวิตช์
เพิ่มใน `FEATURES`: `iot: 'อุปกรณ์วัดค่าน้ำอัตโนมัติ (ESP32) + เด้งเตือนทันที'` (ค่าเริ่มต้นเป็น admin อยู่แล้ว)

### Prisma (ปรับชื่อให้เข้ากับของเดิมได้)
```prisma
model Device {
  id              Int       @id @default(autoincrement())
  owner           User      @relation(fields: [ownerId], references: [id], onDelete: Cascade)
  ownerId         Int
  system          CrabSystem @relation(fields: [systemId], references: [id], onDelete: Cascade)
  systemId        Int
  name            String    @db.VarChar(40)
  /// sha256 ของกุญแจ (แบบเดียวกับ RefreshToken) กุญแจจริงแสดงครั้งเดียวตอนสร้าง
  keyHash         String    @unique @db.VarChar(64)
  /// 4 ตัวท้าย ไว้ให้ผู้ใช้เทียบ
  keyHint         String    @db.VarChar(8)
  active          Boolean   @default(true)
  firmwareVersion String?   @db.VarChar(20)
  lastSeenAt      DateTime?
  createdAt       DateTime  @default(now())
  readings        SensorReading[]
  alerts          SensorAlert[]
  @@index([ownerId])
}

model SensorReading {
  id         Int      @id @default(autoincrement())
  device     Device   @relation(fields: [deviceId], references: [id], onDelete: Cascade)
  deviceId   Int
  systemId   Int
  /// ตรงกับ WaterParam.key: PH TEMP SAL
  paramKey   String   @db.VarChar(8)
  value      Decimal  @db.Decimal(10, 3)
  calibrated Boolean  @default(false)
  at         DateTime @default(now())
  @@index([deviceId, paramKey, at])
  @@index([systemId, paramKey, at])
}

model SensorAlert {
  id             Int       @id @default(autoincrement())
  device         Device    @relation(fields: [deviceId], references: [id], onDelete: Cascade)
  deviceId       Int
  ownerId        Int
  systemId       Int
  paramKey       String    @db.VarChar(8)
  /// LOW | HIGH | OFFLINE
  status         String    @db.VarChar(8)
  danger         Boolean   @default(false)
  value          Decimal?  @db.Decimal(10, 3)
  /// มีค่าเฉพาะตอนยังไม่จบ "dev:3:PH" กันแจ้งซ้ำเมื่อคำขอมาพร้อมกัน (แนวเดียวกับ Task.openKey)
  openKey        String?   @unique
  openedAt       DateTime  @default(now())
  lastNotifiedAt DateTime  @default(now())
  ackAt          DateTime?
  closedAt       DateTime?
  @@index([ownerId, closedAt])
}
```

### Route สำหรับเครื่อง (ก่อน requireAuth)
`POST /api/device/readings` header `x-device-key: <กุญแจ>`
```json
{ "fw": "0.1.0", "calibrated": false, "values": [{ "key": "PH", "value": 6.75 }] }
```
ลำดับการทำงาน:
1. sha256 กุญแจ → หา `Device` ไม่เจอหรือ `active=false` → 401
2. `getAccess(ownerId)` หมดสิทธิ์ → 402 · เจ้าของต้องเปิด feature `iot`
3. zod: key เป็น PH/TEMP/SAL, PH อยู่ใน 0 ถึง 14, ไม่เกิน 5 ค่าต่อครั้ง
4. จำกัดความถี่: ถี่กว่า 5 วินาทีต่อเครื่อง → 429
5. บันทึก `SensorReading` + `lastSeenAt` แล้วประเมินการเตือน
6. `publishToUser(ownerId, { t: 'sensor.changed', systemId, deviceId })`
7. ตอบ `{ "ok": true, "nextSec": 60 }` ให้ server เป็นคนกำหนดความถี่ (โหมดทดสอบ 10 วินาที)

ใช้เวลาของ server เป็นหลัก · ห้าม log กุญแจ

### Route สำหรับผู้ใช้ (ชั้น 3 หลัง requireActiveSubscription)
| Route | ใช้ทำอะไร |
|---|---|
| `GET /api/devices` | รายการเครื่องของฉัน + ค่าล่าสุด + ออนไลน์ไหม |
| `POST /api/devices` `{ name, systemId }` | สร้างเครื่อง ตรวจว่า system เป็นของตัวเอง ตอบกุญแจ**ครั้งเดียว** |
| `PATCH /api/devices/:id` | เปลี่ยนชื่อ / ระบบ / ปิดใช้งาน |
| `POST /api/devices/:id/rotate-key` | ออกกุญแจใหม่ ของเก่าใช้ไม่ได้ทันที |
| `DELETE /api/devices/:id` | ลบ |
| `GET /api/devices/live?systemId=` | ค่าล่าสุด + เตือนที่ยังเปิด + กราฟ 24 ชม. (รวมเป็นช่วง 10 นาที) |
| `POST /api/devices/alerts/:id/ack` | กด "รับทราบ" |

ของคนอื่นตอบ 404 เหมือน route อื่น (ใช้ `assertOwned`)

### กติกาการเตือน
- เกณฑ์ใช้ `WaterParam` ของระบบนั้น (key PH) และใช้ `assess()` ใน `lib/water.ts` เดิม ห้ามเขียนเกณฑ์ใหม่ (pH มาตรฐาน 7.8-8.2 · อันตราย 7.1 ลงมา หรือ 8.9 ขึ้นไป)
- หลุดเกณฑ์ติดกัน **3 ครั้ง** → เปิด `SensorAlert` และเคาะ `{ t: 'sensor.alert', systemId, alertId }`
- กลับเข้าเกณฑ์ลึกเกินขอบ 0.05 ติดกัน 3 ครั้ง → ปิดเตือน (กันเด้งไปมาที่ขอบ)
- ยังไม่หาย: เตือนซ้ำทุก 60 นาที · กดรับทราบแล้ว: ซ้ำทุก 6 ชม. · จากเตือนกลายเป็นอันตราย: เตือนทันที
- `calibrated=false`: โชว์ป้าย "ยังไม่คาลิเบรต" บนค่าและบนข้อความเตือน และ**ห้ามแนะนำให้ใส่สารจากค่านี้**
- เครื่องเงียบเกิน 10 นาที = OFFLINE เช็คใน `tick()` (Plesk เรียกทุก 15 นาที จึงรู้ช้าสุดราว 25 นาที) และให้หน้าเว็บคำนวณจาก `lastSeenAt` ด้วย
- `tick()` ลบ `SensorReading` ที่เก่ากว่า 90 วัน ทีละไม่เกิน 5,000 แถว

### realtime.ts
เพิ่มใน `ServerEvent`: `sensor.changed`, `sensor.alert` ส่งด้วย `publishToUser` ที่มีอยู่แล้ว ใช้หลัก "เคาะแล้วให้หน้าเว็บ GET ใหม่" เหมือนเดิม **ESP32 ไม่ต้องต่อ WebSocket** ใช้ HTTPS POST พอ

---

## เฟส 2: Frontend
1. `api/contract.ts` + `types.ts` + http + mock: กลุ่ม `devices`
2. `api/http/realtime.ts`: เพิ่ม `onSensor(fn)` และ**ให้ `needed()` นับผู้ฟังชุดนี้** · polling สำรองต้องเรียกผู้ฟังนี้ด้วย · ตอน `hello` ให้โหลดใหม่เสมอ
3. `stores/sensors.ts`: ค่าล่าสุด + เตือนที่เปิดอยู่ · เริ่มฟังใน `AppLayout` เมื่อมี feature `iot` เพื่อให้เตือนได้ทุกหน้า
4. หน้าน้ำ: การ์ด "ค่าจากเครื่อง" เหนือรายการค่าน้ำ · ตัวเลขใหญ่ สีตามโซนเดิม เวลาล่าสุด ป้ายออนไลน์/ขาดการติดต่อ/ยังไม่คาลิเบรต กราฟเล็ก (ใช้ `Sparkline`) · ปุ่ม "บันทึกเป็นผลวัด" ส่งเข้า `recordTest` เมื่อผู้ใช้กดเองเท่านั้น และซ่อนเมื่อยังไม่คาลิเบรต
5. ป๊อปอัปเตือน: ดูแนว `components/reminders/UrgentPopup.vue` และ `lib/sound.ts` · ข้อความตัวอย่าง "pH ต่ำ 6.75 (เกณฑ์ 7.8-8.2) · ระบบปู 1 · เครื่องวัดบ่อ 1" ปุ่ม "รับทราบ" กับ "ดูค่าน้ำ" · เปิดหลายแท็บให้ดังแท็บเดียว
6. หน้าอุปกรณ์: เพิ่ม / เปลี่ยนชื่อ / ออกกุญแจใหม่ / ลบ · หลังสร้างโชว์กุญแจพร้อมปุ่มคัดลอก บอกชัดว่าเห็นครั้งเดียว

---

## เฟส 3: ทดสอบโดยยังไม่ต้องใช้ ESP32
สร้าง **"ระบบทดสอบ"** แยกจากระบบปูจริงก่อน ค่าทดลองจะได้ไม่ปน แล้วเพิ่มอุปกรณ์ในระบบนั้น

PowerShell:
```powershell
$h = @{ 'x-device-key' = '<กุญแจ>' }
$b = '{"fw":"test","calibrated":false,"values":[{"key":"PH","value":3.33}]}'
Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/device/readings' -Headers $h -ContentType 'application/json' -Body $b
```
ผ่านเมื่อ:
- [ ] ค่าบนจอเปลี่ยนภายใน 2 วินาทีโดยไม่กดรีเฟรช
- [ ] ส่งค่าหลุดเกณฑ์ 3 ครั้ง (ห่างกันเกิน 5 วินาที) แล้วเด้ง 1 ครั้ง ไม่ใช่ 3 ครั้ง และเด้งแม้อยู่หน้าอื่น
- [ ] ส่ง 8.00 สามครั้งแล้วเตือนหายเอง
- [ ] **เปิดอีกบัญชีไว้ข้างกัน ต้องไม่เห็นค่าและไม่เด้ง** ทั้ง WebSocket และเรียก API ตรง (404)
- [ ] กุญแจผิด / กุญแจเก่าหลัง rotate ได้ 401
- [ ] ค่าน้ำที่วัดมือเดิมและงาน "วัดค่าน้ำ" ไม่เปลี่ยน
- [ ] `tsc`, `vue-tsc`, `build`, `build:demo` ผ่าน

## เฟส 4: ESP32 ส่งจริง
- รวมกับ `ph_meter.ino` เดิม เก็บคำสั่งคาลิเบรต 7 / 4 / r ไว้ · `calibrated` = มีครบทั้ง 2 จุด
- เก็บ Wi-Fi และกุญแจใน `secrets.h` ที่อยู่ใน `.gitignore` · ใช้ Wi-Fi 2.4 GHz เท่านั้น
- ส่งทุก `nextSec` · Wi-Fi หลุดให้ต่อใหม่เองโดยไม่หยุดอ่านค่า · ส่งไม่สำเร็จให้หน่วงเพิ่มทีละเท่า สูงสุด 5 นาที
- ทดสอบในบ้าน: `http://<IP โน้ตบุ๊ก>:3000` (อยู่ Wi-Fi เดียวกัน และอนุญาต Node ใน Windows Firewall)
- ตัวจริง: `https://api-farmland2.family-sivarom.com` ตั้งเวลาด้วย NTP ก่อน แล้วตรวจใบรับรองด้วย root CA ที่โดเมนใช้จริง **ห้ามใช้ `setInsecure()`**
- ผ่านเมื่อ: ย้ายหัวจากน้ำเปล่าไปเซเว่นอัพแล้วจอเปลี่ยนและเด้งเตือนเอง (น้ำเปล่า 6.75 จะถูกนับว่าต่ำกว่าเกณฑ์ปูอยู่แล้ว จะเริ่มจากสถานะปกติให้ส่งค่า 8.0 ด้วยคำสั่งในเฟส 3 ก่อน)

## เฟส 5 (ทำทีหลัง): เด้งเข้าแอป LINE
เฟส 1-4 เด้งได้เฉพาะตอนเปิดเว็บอยู่ ปิดเว็บแล้วไม่ได้รับ ถ้าต้องการให้เข้ามือถือตอนปิดเว็บ:
1. สร้าง LINE Official Account + Messaging API channel **ใต้ Provider เดียวกับ LINE Login ที่ใช้อยู่** ย้ายทีหลังไม่ได้ ถ้าคนละ Provider รหัสผู้ใช้จะไม่ตรงกัน
2. ผู้ใช้เพิ่ม OA เป็นเพื่อน
3. หา `OAuthAccount` ของเจ้าของเครื่องที่ `provider = LINE` แล้วส่ง push ไปที่ `providerAccountId` (โค้ดปัจจุบันเก็บ LINE user ID ไว้ในช่องนี้แล้ว) คนที่ล็อกอินด้วย Google/Facebook ต้องมีปุ่มเชื่อม LINE เพิ่ม
4. ส่งเฉพาะระดับอันตรายกับเครื่องขาดการติดต่อ เพราะแพ็กเกจฟรีมีโควตาข้อความต่อเดือน (บันทึกโปรเจกต์: 300 ข้อความทั้งบัญชี)
5. ก่อนมี OA ใช้อีเมล (`User.notifyEmail` + mailer เดิม) เป็นทางสำรองได้

## เฟส 6 (ทำก่อนขายจริง): ตั้งค่าเครื่องผ่านมือถือ
✅ โค้ดเสร็จ 2026-12-29 (`firmware/ph_meter/portal.h` · `portal_page.h`) ผู้ใช้ตั้งค่าด้วยมือถือจริงได้แล้ว · เหตุผลเดิม: Wi-Fi กับกุญแจอยู่ใน `secrets.h` เปลี่ยนทีต้องแก้ไฟล์แล้วอัปโหลดใหม่ ลูกค้าทำเองไม่ได้
1. เครื่องที่ยังไม่ได้ตั้งค่า (หรือกดปุ่มบนบอร์ดค้าง) เปิด Wi-Fi ของตัวเอง ลูกค้าเอามือถือต่อแล้วมีหน้าตั้งค่าเด้งขึ้น
2. เลือก Wi-Fi บ้าน (โชว์เฉพาะ 2.4 GHz) ใส่รหัส ใส่กุญแจเครื่อง แล้วเก็บในหน่วยความจำของบอร์ด (NVS)
3. ที่อยู่ API ฝังเป็นตัวจริงในโปรแกรม ลูกค้าไม่ต้องใส่ IP
4. Wi-Fi ของเครื่องต้องมีรหัส (พิมพ์บนสติกเกอร์) และปิดเองเมื่อตั้งค่าเสร็จ
5. เปลี่ยน Wi-Fi แล้วค่าคาลิเบรตต้องไม่หาย

## ก่อนใช้กับบ่อจริง
- [ ] คาลิเบรต 6.86 และ 4.01 · ถ้าได้ผง 9.18 ให้ใช้ 6.86 + 9.18 แทน เพราะบ่อปูอยู่ที่ 7.8-8.2
- [ ] เปลี่ยนจาก ADC ในตัว ESP32 เป็น ADS1115 แล้วคาลิเบรตใหม่
- [ ] เทียบกับชุดหยดหรือเครื่องอื่นอย่างน้อย 3 วัน
- [ ] เปิดทิ้งไว้ 48 ชม. ไม่หลุด และทดลองปิด Wi-Fi แล้วกลับมาส่งเอง

## ประโยคเริ่มงานใน Claude Code
> อ่าน CLAUDE.md ของ express-farmland และ farmland-web แล้วอ่านไฟล์ farmland-iot-ph-realtime.md นี้ ย้ายไฟล์ไปไว้ที่ express-farmland/docs/iot-ph-realtime.md จากนั้นทำเฟส 1 อย่างเดียว ห้ามรัน migration กับ DB จริงและห้าม deploy จนกว่าฉันจะอนุญาต จบแล้วสรุปผลเทสให้ฉันดู
