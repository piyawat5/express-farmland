// โหมดตั้งค่า: เครื่องปล่อย Wi-Fi ของตัวเอง ให้มือถือมากรอก Wi-Fi บ้าน + กุญแจเครื่อง
// ทำงานใน netTask() ทั้งหมด (ระหว่างนี้ยังอ่านหัววัดต่อ แต่ไม่ส่งขึ้นเว็บ)
#pragma once
#include <DNSServer.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>

#include "logic.h"
#include "portal_page.h"

/** ส่ง body ไปที่ API ด้วยกุญแจนี้ · คืน HTTP status (ติดลบ = ต่อ server ไม่ได้) */
int postApi(const char *body, const char *key, String &reply);

const uint32_t PORTAL_IDLE_MS = 10 * 60 * 1000;  // เคยตั้งค่าแล้ว + ไม่มีคนใช้ = กลับไปทำงานด้วยค่าเดิม
const uint32_t TRY_WIFI_MS = 20000;

/** ค่าที่ตั้งผ่านมือถือ เก็บใน NVS "net" (แยกจากคาลิเบรต "ph" ค่าคาลิเบรตจึงไม่หาย) */
struct NetConfig {
  String ssid, pass, key;
  bool ready() const { return ssid.length() && key.length() == KEY_LEN; }
};

class Portal {
 public:
  NetConfig cfg;
  String apName, apPass;

  void begin() {
    nvs.begin("net", false);
    cfg = {nvs.getString("ssid", ""), nvs.getString("pass", ""), nvs.getString("key", "")};
    // รหัสของ Wi-Fi เครื่อง: สุ่มครั้งแรกครั้งเดียว (ห้ามคิดจาก MAC เพราะคนรอบข้างเห็น MAC ได้)
    apPass = nvs.getString("ap", "");
    if (apPass.length() != 8) {
      WiFi.mode(WIFI_STA);  // เปิดวิทยุก่อน ตัวสุ่มของชิปถึงจะสุ่มจริง
      char p[9];
      for (int i = 0; i < 8; i++) p[i] = '0' + esp_random() % 10;
      p[8] = 0;
      apPass = p;
      nvs.putString("ap", apPass);
    }
    uint64_t mac = ESP.getEfuseMac();
    char n[24];
    snprintf(n, sizeof(n), "Thonglang-PH-%02X%02X", (unsigned)(mac >> 32) & 0xFF, (unsigned)(mac >> 40) & 0xFF);
    apName = n;
  }

  void printSticker() { Serial.printf("[ตั้งค่า] Wi-Fi ของเครื่อง: %s · รหัส: %s (พิมพ์ติดสติกเกอร์)\n", apName.c_str(), apPass.c_str()); }

  /** กลับออกมาเมื่อตั้งค่าสำเร็จ หรือเคยตั้งไว้แล้วและไม่มีคนใช้ 10 นาที */
  void run() {
    WiFi.setAutoReconnect(false);
    WiFi.disconnect();
    WiFi.mode(WIFI_AP_STA);
    int n = WiFi.scanNetworks();
    // ใช้ช่องเดียวกับ Wi-Fi ที่แรงสุด (มักเป็นของบ้านนั้น) ตอนลองต่อ มือถือจะได้ไม่หลุดเพราะเปลี่ยนช่อง
    int channel = n > 0 ? WiFi.channel(0) : 1;
    keepScan(n);
    WiFi.softAP(apName.c_str(), apPass.c_str(), channel);
    IPAddress ip = WiFi.softAPIP();
    dns.start(53, "*", ip);
    routes();
    server.begin();
    Serial.println("[ตั้งค่า] เข้าโหมดตั้งค่า เอามือถือต่อ Wi-Fi ของเครื่อง หน้าตั้งค่าจะเด้งขึ้นเอง (หรือเปิด http://192.168.4.1)");
    printSticker();

    state = "idle";
    msg = "";
    pending = done = false;
    lastUse = millis();
    uint32_t doneAt = 0;
    for (;;) {
      dns.processNextRequest();
      server.handleClient();
      if (scanning) {
        int s = WiFi.scanComplete();
        if (s != WIFI_SCAN_RUNNING) keepScan(s);
      }
      if (pending) {
        pending = false;
        tryConnect();
        if (done) doneAt = millis();
      }
      // เผื่อเวลาให้มือถือมาอ่านผลก่อนปิด Wi-Fi ของเครื่อง
      if (done && millis() - doneAt > 8000) break;
      if (!done && cfg.ready() && millis() - lastUse > PORTAL_IDLE_MS) {
        Serial.println("[ตั้งค่า] ไม่มีคนตั้งค่า 10 นาที กลับไปใช้ค่าเดิม");
        break;
      }
      delay(5);
    }
    server.stop();
    dns.stop();
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    Serial.println("[ตั้งค่า] ปิดโหมดตั้งค่าแล้ว");
  }

 private:
  Preferences nvs;
  DNSServer dns;
  WebServer server{80};
  NetConfig trial;
  String nets = "[]";
  const char *state = "idle";
  String msg;
  bool pending = false, done = false, scanning = false, routed = false;
  uint32_t lastUse = 0;

  static String quoted(const String &s) {
    char out[220];  // ชื่อ Wi-Fi ยาวสุด 32 ไบต์ x 6 ("\u00XX")
    jsonEscape(out, sizeof(out), s.c_str());
    return String('"') + out + '"';
  }

  void keepScan(int n) {
    scanning = false;
    nets = "[";
    for (int i = 0; i < n && i < 30; i++) {
      if (i) nets += ',';
      nets += "{\"s\":" + quoted(WiFi.SSID(i)) + ",\"r\":" + String(WiFi.RSSI(i)) + "}";
    }
    nets += "]";
    WiFi.scanDelete();
  }

  /** ระหว่างลองต่อ เครื่องอยู่ใน Wi-Fi บ้านด้วย → ตอบเฉพาะคนที่ต่อ Wi-Fi ของเครื่อง */
  bool fromAp() {
    if (server.client().localIP() == WiFi.softAPIP()) {
      lastUse = millis();
      return true;
    }
    server.send(403, "text/plain", "");
    return false;
  }

  void json(int code, const String &body) {
    server.sendHeader("Cache-Control", "no-store");
    server.send(code, "application/json; charset=utf-8", body);
  }
  void bad(const char *why) { server.send(400, "text/plain; charset=utf-8", why); }

  void routes() {
    if (routed) return;
    routed = true;
    server.on("/", HTTP_GET, [this]() {
      if (!fromAp()) return;
      server.sendHeader("Cache-Control", "no-store");
      server.send_P(200, "text/html; charset=utf-8", PORTAL_PAGE);
    });
    server.on("/info", HTTP_GET, [this]() {
      if (!fromAp()) return;
      if (server.hasArg("scan") && !scanning && !pending) scanning = WiFi.scanNetworks(true) == WIFI_SCAN_RUNNING;
      String hint = cfg.key.length() == KEY_LEN ? cfg.key.substring(KEY_LEN - 4) : String("");
      json(200, "{\"name\":" + quoted(apName) + ",\"ssid\":" + quoted(cfg.ssid) + ",\"hint\":" + quoted(hint) + ",\"scanning\":" + (scanning ? "true" : "false") + ",\"nets\":" + nets + "}");
    });
    server.on("/status", HTTP_GET, [this]() {
      if (!fromAp()) return;
      json(200, String("{\"state\":\"") + state + "\",\"msg\":\"" + msg + "\"}");
    });
    server.on("/save", HTTP_POST, [this]() {
      if (!fromAp()) return;
      if (pending || done) return bad("กำลังลองเชื่อมต่ออยู่");
      String ssid = server.arg("ssid"), pass = server.arg("pass"), key = server.arg("key");
      if (!ssidOk(ssid.c_str())) return bad("ชื่อ Wi-Fi ไม่ถูกต้อง");
      if (!pass.length() && ssid == cfg.ssid) pass = cfg.pass;
      if (!passOk(pass.c_str())) return bad("รหัส Wi-Fi ต้องยาว 8-63 ตัว");
      char k[KEY_LEN + 1];
      if (key.length()) {
        if (!cleanKey(k, key.c_str())) return bad("กุญแจต้องยาว 48 ตัว คัดลอกใหม่อีกครั้ง");
        key = k;
      } else if (cfg.key.length() == KEY_LEN) {
        key = cfg.key;
      } else {
        return bad("วางกุญแจเครื่องก่อน");
      }
      trial = {ssid, pass, key};
      state = "busy";
      msg = "กำลังต่อ Wi-Fi บ้าน";
      pending = true;
      json(202, "{}");
    });
    // มือถือลองเปิดเว็บเพื่อเช็คเน็ต → พามาหน้าตั้งค่า (หน้าต่างเด้งขึ้นเอง)
    server.onNotFound([this]() {
      if (!fromAp()) return;
      server.sendHeader("Location", "http://" + WiFi.softAPIP().toString() + "/");
      server.send(302, "text/plain", "");
    });
  }

  /** ให้หน้าเว็บยังตอบได้ระหว่างรอ */
  void serveFor(uint32_t ms) {
    uint32_t start = millis();
    while (millis() - start < ms) {
      dns.processNextRequest();
      server.handleClient();
      delay(5);
    }
  }

  void finish(bool ok, const char *text) {
    state = ok ? "ok" : "fail";
    msg = text;
    done = ok;
    Serial.printf("[ตั้งค่า] %s\n", text);
    if (!ok) WiFi.disconnect();  // หยุดหา Wi-Fi ไม่งั้นมือถือหลุด
  }

  /** ลองของจริงก่อนบันทึก: ใส่ผิดแล้วค่าเดิมยังอยู่ */
  void tryConnect() {
    if (scanning) {
      WiFi.scanDelete();
      scanning = false;
    }
    serveFor(300);  // ให้คำตอบของ /save ถึงมือถือก่อน
    WiFi.begin(trial.ssid.c_str(), trial.pass.length() ? trial.pass.c_str() : nullptr);
    uint32_t start = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - start < TRY_WIFI_MS) serveFor(200);
    if (WiFi.status() != WL_CONNECTED) {
      bool missing = WiFi.status() == WL_NO_SSID_AVAIL;
      return finish(false, missing ? "หา Wi-Fi นี้ไม่เจอ เช็คชื่อ และต้องเป็น 2.4 GHz" : "ต่อ Wi-Fi ไม่ได้ เช็ครหัสอีกครั้ง (ตัวเล็กตัวใหญ่ต้องตรง)");
    }
    msg = "ต่อ Wi-Fi ได้แล้ว กำลังเช็คกุญแจกับเว็บ";
    serveFor(1700);

    // body ว่าง: server ตรวจกุญแจก่อน แล้วตอบ 400 (ไม่มีค่าไหนถูกบันทึก)
    String reply;
    int code = postApi("{}", trial.key.c_str(), reply);
    if (code == 401) return finish(false, "ต่อ Wi-Fi ได้ แต่กุญแจไม่ถูกต้อง หรือเครื่องถูกปิดใช้งานในเว็บ");
    cfg = trial;
    nvs.putString("ssid", cfg.ssid);
    nvs.putString("pass", cfg.pass);
    nvs.putString("key", cfg.key);
    if (code == 402) return finish(true, "บันทึกแล้ว แต่แพ็กเกจของบัญชีหมดอายุ ต่ออายุแล้วค่าจะขึ้นเอง");
    if (code == 403) return finish(true, "บันทึกแล้ว แต่บัญชีนี้ยังไม่ได้เปิดใช้เครื่องวัด");
    if (code < 200 || code >= 500) return finish(true, "บันทึกแล้ว แต่ตอนนี้ติดต่อเว็บไม่ได้ เครื่องจะลองใหม่เอง");
    finish(true, "ต่อ Wi-Fi และเว็บได้แล้ว");
  }
};
