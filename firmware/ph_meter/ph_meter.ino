// เครื่องวัด pH: บอร์ด pH -> ตัวต้านทาน 10k + 10k -> D34 แล้วส่งขึ้นเว็บทาง Wi-Fi
// ตั้งค่าใน secrets.h (คัดลอกจาก secrets.example.h) · วิธีใช้ดู README.md
//
// คำสั่งใน Serial Monitor (115200):
//   7 = บันทึกค่าตอนหัววัดแช่น้ำยา 6.86
//   4 = บันทึกค่าตอนหัววัดแช่น้ำยา 4.01
//   r = ล้างค่าคาลิเบรต กลับไปใช้ค่าประมาณ
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Preferences.h>
#include <WiFi.h>

#include "certs.h"
#include "logic.h"
#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Missing secrets.h: copy secrets.example.h to secrets.h and fill in Wi-Fi + device key"
#endif

const char *FW = "0.1.0";
const int PH_PIN = 34;  // ADC1 (ขา ADC2 ใช้พร้อม Wi-Fi ไม่ได้)
const float DIVIDER = 2.0;
const float DEF_V686 = 2.525;  // ค่าประมาณก่อนคาลิเบรต
const float DEF_V401 = 3.038;
const int WINDOW = 5;  // ส่งค่ากลางของ 5 ครั้งล่าสุด (ราว 4 วินาที)
const uint32_t WIFI_RETRY_MS = 30000;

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

// ── หัววัด ──────────────────────────────────────────────

float readPo() {
  uint32_t sum = 0;
  for (int i = 0; i < 200; i++) {
    sum += analogReadMilliVolts(PH_PIN);
    delay(4);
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

void waitWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.printf("[เน็ต] กำลังต่อ Wi-Fi \"%s\"\n", WIFI_SSID);
  while (WiFi.status() != WL_CONNECTED) {
    uint32_t start = millis();
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    while (WiFi.status() != WL_CONNECTED && millis() - start < WIFI_RETRY_MS) delay(250);
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("[เน็ต] ยังต่อไม่ได้ เช็คชื่อ/รหัส Wi-Fi และต้องเป็น 2.4 GHz · ลองใหม่เอง");
    }
  }
  Serial.printf("[เน็ต] ต่อแล้ว IP %s สัญญาณ %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
}

/** คืน HTTP status (ติดลบ = ต่อ server ไม่ได้) */
int postReading(const Reading &r, String &reply) {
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
  http.addHeader("x-device-key", DEVICE_KEY);

  char body[128];
  buildBody(body, sizeof(body), FW, r.ph, r.calibrated);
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
  if (strlen(DEVICE_KEY) != 48) {
    Serial.println("[เน็ต] !! กุญแจใน secrets.h ต้องยาว 48 ตัว ตอนนี้ไม่ส่งขึ้นเว็บ");
    vTaskDelete(NULL);
  }
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);

  uint32_t fails = 0;
  for (;;) {
    waitWifi();

    portENTER_CRITICAL(&sharedMux);
    Reading r = shared;
    portEXIT_CRITICAL(&sharedMux);
    if (!r.ready) {
      delay(500);
      continue;
    }
    if (!phValid(r.ph)) {
      Serial.println("[เน็ต] ไม่ส่ง: ค่า pH อยู่นอก 0-14 เช็คสายหัววัด");
      delay(10000);
      continue;
    }

    String reply;
    int code = postReading(r, reply);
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
    delay(waitSec * 1000);
  }
}

// ── หลัก ────────────────────────────────────────────────

void setup() {
  Serial.begin(115200);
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
