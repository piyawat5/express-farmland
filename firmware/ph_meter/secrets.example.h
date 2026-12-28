// คัดลอกไฟล์นี้เป็นชื่อ secrets.h แล้วแก้ค่าในไฟล์ secrets.h (ห้ามใส่ของจริงในไฟล์นี้)
#pragma once

// Wi-Fi ต้องเป็น 2.4 GHz (ESP32 ต่อ 5 GHz ไม่ได้)
#define WIFI_SSID "ชื่อ Wi-Fi"
#define WIFI_PASS "รหัส Wi-Fi"

// กุญแจ 48 ตัวจากหน้าเว็บ "เครื่องวัดค่าน้ำ" (เห็นครั้งเดียวตอนเพิ่มเครื่อง)
#define DEVICE_KEY "วางกุญแจตรงนี้"

// ทดสอบในบ้าน: IP ของโน้ตบุ๊กที่รัน backend
#define API_BASE "http://192.168.1.46:3000"
// ใช้จริง (หลัง deploy backend แล้ว): ลบบรรทัดบน แล้วเอา // ข้างหน้าบรรทัดนี้ออก
// #define API_BASE "https://api-farmland2.family-sivarom.com"
