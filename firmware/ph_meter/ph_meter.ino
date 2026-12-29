// เครื่องวัด pH: บอร์ด pH -> ตัวต้านทาน 10k + 10k -> D34 แล้วส่งขึ้นเว็บทาง Wi-Fi
// Wi-Fi + กุญแจเครื่อง ตั้งผ่านมือถือ (portal.h) ไม่ได้ฝังในโปรแกรม · วิธีใช้ดู README.md
// กดปุ่ม BOOT ค้าง 3 วินาที = เข้าโหมดตั้งค่าใหม่
//
// คำสั่งใน Serial Monitor (115200):
//   7 = บันทึกค่าตอนหัววัดแช่น้ำยา 6.86
//   4 = บันทึกค่าตอนหัววัดแช่น้ำยา 4.01
//   r = ล้างค่าคาลิเบรต กลับไปใช้ค่าประมาณ
//   w = เข้าโหมดตั้งค่า Wi-Fi (เหมือนกดปุ่ม BOOT ค้าง)
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Preferences.h>
#include <WiFi.h>

#include "certs.h"
#include "logic.h"
#include "portal.h"
// ทดสอบกับ backend ในเครื่อง: สร้างไฟล์ dev_api.h (git ignore) มีบรรทัดเดียว
//   #define API_BASE "http://<IP โน้ตบุ๊ก>:3000"
#if __has_include("dev_api.h")
#include "dev_api.h"
#warning "Using dev_api.h: this build does NOT send to the real website"
#endif
#ifndef API_BASE
#define API_BASE "https://api-farmland2.family-sivarom.com"
#endif

const char *FW = "0.2.0";
const int PH_PIN = 34;  // ADC1 (ขา ADC2 ใช้พร้อม Wi-Fi ไม่ได้)
const float DIVIDER = 2.0;
const float DEF_V686 = 2.525;  // ค่าประมาณก่อนคาลิเบรต
const float DEF_V401 = 3.038;
const int WINDOW = 5;  // ส่งค่ากลางของ 5 ครั้งล่าสุด (ราว 4 วินาที)
const uint32_t WIFI_RETRY_MS = 30000;
const int SETUP_PIN = 0;  // ปุ่ม BOOT บนบอร์ด (กดค้างตอนเสียบไฟไม่ได้ จะเข้าโหมดอัปโหลด)
const int LED_PIN = 2;   // ไฟบนบอร์ด ESP32 Dev Module
const uint32_t HOLD_MS = 3000;

enum Light : uint8_t { L_WIFI, L_SETUP, L_OK, L_PROBLEM };
volatile Light light = L_WIFI;
volatile bool setupWanted = false;
Portal portal;

Preferences prefs;
float v686, v401;
bool has686, has401;

float recent[WINDOW];
int recentCount = 0, recentAt = 0;

// ค่าล่าสุดที่ loop() (อ่านหัววัด) ส่งต่อให้ netTask() (ส่งขึ้นเว็บ)
struct Reading {
  float ph;
  bool calibrated;
  bool ready;
};
Reading shared = {0, false, false};
portMUX_TYPE sharedMux = portMUX_INITIALIZER_UNLOCKED;

// ── ปุ่ม + ไฟ (เรียกทุก ~4 ms จาก readPo) ───────────────

void tick() {
  static uint32_t downAt = 0;
  static bool fired = false;
  uint32_t now = millis();
  if (digitalRead(SETUP_PIN) == HIGH) {
    downAt = 0;
    fired = false;
  } else if (!downAt) {
    downAt = now | 1;
  } else if (!fired && now - downAt >= HOLD_MS) {
    fired = true;
    setupWanted = true;
    light = L_SETUP;
  }

  uint32_t t = now % 2000;
  bool on = light == L_OK        ? true
            : light == L_SETUP   ? t % 200 < 100              // กระพริบเร็ว
            : light == L_PROBLEM ? t < 120 || (t > 300 && t < 420)  // กระพริบ 2 ทีแล้วเว้น
                                 : t < 1000;                  // กระพริบช้า
  digitalWrite(LED_PIN, on);
}

// ── หัววัด ──────────────────────────────────────────────

float readPo() {
  uint32_t sum = 0;
  for (int i = 0; i < 200; i++) {
    sum += analogReadMilliVolts(PH_PIN);
    delay(4);
    tick();
  }
  return sum / 200.0 / 1000.0 * DIVIDER;
}

void loadCal() {
  has686 = prefs.isKey("v686");
  has401 = prefs.isKey("v401");
  v686 = has686 ? prefs.getFloat("v686") : DEF_V686;
  v401 = has401 ? prefs.getFloat("v401") : DEF_V401;
}

void save(const char *key, float v, float def, const char *label, bool hasOther, float other) {
  if (fabs(v - def) > 0.4) {
    Serial.printf("!! ไม่บันทึก: Po = %.3f V ห่างจากที่ควรเป็น (~%.2f V) เช็คหัววัดและน้ำยาก่อน\n", v, def);
    return;
  }
  // 2 จุดปกติห่างกันราว 0.5 V · ใกล้กันมาก = แช่น้ำยาขวดเดิม ค่า pH จะเพี้ยนหนัก
  if (hasOther && fabs(v - other) < 0.25) {
    Serial.printf("!! ไม่บันทึก: Po = %.3f V ใกล้กับอีกจุด (%.3f V) เกินไป แช่ผิดขวดหรือเปล่า (เริ่มใหม่พิมพ์ r)\n", v, other);
    return;
  }
  prefs.putFloat(key, v);
  loadCal();
  Serial.printf(">> บันทึกจุด %s แล้ว ที่ Po = %.3f V\n", label, v);
}

// ── ส่งขึ้นเว็บ (ทำงานแยกจากการอ่านหัววัด เน็ตช้า/หลุดก็ยังอ่านค่าต่อ) ──

/** รอแบบเลิกได้ทันทีเมื่อมีคนกดเข้าโหมดตั้งค่า */
void waitMs(uint32_t ms) {
  uint32_t start = millis();
  while (!setupWanted && millis() - start < ms) delay(50);
}

/** false = มีคนกดเข้าโหมดตั้งค่าระหว่างรอ */
bool waitWifi() {
  if (WiFi.status() == WL_CONNECTED) return true;
  light = L_WIFI;
  Serial.printf("[เน็ต] กำลังต่อ Wi-Fi \"%s\"\n", portal.cfg.ssid.c_str());
  while (WiFi.status() != WL_CONNECTED) {
    uint32_t start = millis();
    WiFi.disconnect();
    WiFi.begin(portal.cfg.ssid.c_str(), portal.cfg.pass.length() ? portal.cfg.pass.c_str() : nullptr);
    while (WiFi.status() != WL_CONNECTED && millis() - start < WIFI_RETRY_MS) {
      if (setupWanted) return false;
      delay(250);
    }
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("[เน็ต] ยังต่อไม่ได้ ลองใหม่เอง · ถ้าเปลี่ยนรหัส Wi-Fi บ้าน ให้กดปุ่ม BOOT ค้าง 3 วินาทีเพื่อตั้งใหม่");
    }
  }
  Serial.printf("[เน็ต] ต่อแล้ว IP %s สัญญาณ %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
  return true;
}

int postApi(const char *body, const char *key, String &reply) {
  static const bool secure = strncmp(API_BASE, "https://", 8) == 0;
  NetworkClient plain;
  NetworkClientSecure tls;
  tls.setCACert(ROOT_CA);  // ตรวจว่าเป็น server ของเราจริง ห้ามเปลี่ยนเป็น setInsecure()
  tls.setHandshakeTimeout(20);

  HTTPClient http;
  http.setReuse(false);
  http.setConnectTimeout(10000);
  http.setTimeout(20000);  // server ที่พักอยู่ใช้เวลาตื่นหลายวินาที
  if (!http.begin(secure ? static_cast<NetworkClient &>(tls) : plain, API_BASE "/api/device/readings")) return -1;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-key", key);
  int code = http.POST(String(body));
  reply = code > 0 ? http.getString() : HTTPClient::errorToString(code);
  if (code < 0 && secure) {
    char why[100] = "";
    if (tls.lastError(why, sizeof(why))) reply += String(" · ") + why;
  }
  http.end();
  return code;
}

void netTask(void *) {
  WiFi.persistent(false);
  portal.begin();
  portal.printSticker();
  WiFi.mode(WIFI_STA);

  uint32_t fails = 0;
  for (;;) {
    if (setupWanted || !portal.cfg.ready()) {
      light = L_SETUP;
      portal.run();
      setupWanted = false;
      light = L_WIFI;
      fails = 0;
    }
    if (!waitWifi()) continue;

    portENTER_CRITICAL(&sharedMux);
    Reading r = shared;
    portEXIT_CRITICAL(&sharedMux);
    if (!r.ready) {
      waitMs(500);
      continue;
    }
    if (!phValid(r.ph)) {
      if (!setupWanted) light = L_PROBLEM;
      Serial.println("[เน็ต] ไม่ส่ง: ค่า pH อยู่นอก 0-14 เช็คสายหัววัด");
      waitMs(10000);
      continue;
    }

    char body[128];
    buildBody(body, sizeof(body), FW, r.ph, r.calibrated);
    String reply;
    int code = postApi(body, portal.cfg.key.c_str(), reply);
    uint32_t waitSec;
    if (code == 200) {
      fails = 0;
      waitSec = nextSecFrom(reply.c_str());
      Serial.printf("[เน็ต] ส่ง pH %.2f แล้ว · ครั้งต่อไปใน %u วินาที\n", r.ph, (unsigned)waitSec);
    } else {
      fails++;
      waitSec = backoffSec(fails);
      Serial.printf("[เน็ต] !! ส่งไม่สำเร็จ (%d) %s · ลองใหม่ใน %u วินาที\n", code, reply.substring(0, 200).c_str(), (unsigned)waitSec);
      // ต่อ Wi-Fi อยู่แต่ออกเน็ตไม่ได้หลายครั้งติด (เราเตอร์ค้าง) = ต่อ Wi-Fi ใหม่
      if (code < 0 && fails % 5 == 0) WiFi.disconnect();
    }
    if (!setupWanted) light = code == 200 ? L_OK : L_PROBLEM;
    waitMs(waitSec * 1000);
  }
}

// ── หลัก ────────────────────────────────────────────────

void setup() {
  Serial.begin(115200);
  pinMode(SETUP_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  prefs.begin("ph", false);
  loadCal();
  xTaskCreatePinnedToCore(netTask, "net", 12288, NULL, 1, NULL, 0);
}

void loop() {
  float po = readPo();
  float ph = phFrom(po, v686, v401);
  Serial.printf("Po = %.3f V   pH = %.2f   %s\n", po, ph, (has686 && has401) ? "" : "(ยังไม่คาลิเบรตครบ)");

  while (Serial.available()) {
    char c = Serial.read();
    if (c == '7') save("v686", po, DEF_V686, "6.86", has401, v401);
    if (c == '4') save("v401", po, DEF_V401, "4.01", has686, v686);
    if (c == 'w') {
      setupWanted = true;
      light = L_SETUP;
    }
    if (c == 'r') {
      prefs.clear();
      loadCal();
      Serial.println(">> ล้างค่าคาลิเบรตแล้ว");
    }
  }

  // เก็บเป็นโวลต์ แล้วค่อยแปลงเป็น pH ด้วยค่าคาลิเบรตล่าสุด
  recent[recentAt] = po;
  recentAt = (recentAt + 1) % WINDOW;
  if (recentCount < WINDOW) recentCount++;
  if (recentCount == WINDOW) {
    Reading r = {phFrom(medianOf(recent, WINDOW), v686, v401), has686 && has401, true};
    portENTER_CRITICAL(&sharedMux);
    shared = r;
    portEXIT_CRITICAL(&sharedMux);
  }
}
