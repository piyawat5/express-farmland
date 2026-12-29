// ส่วนคำนวณล้วนๆ ไม่แตะบอร์ด (เทสบนคอมได้)
#pragma once
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

const uint32_t DEFAULT_NEXT_SEC = 60;
const uint32_t MAX_WAIT_SEC = 300;

inline float phFrom(float po, float v686, float v401) {
  return 6.86f + (po - v686) * (6.86f - 4.01f) / (v686 - v401);
}

inline bool phValid(float ph) {
  return isfinite(ph) && ph >= 0 && ph <= 14;
}

/** ค่ากลาง: ค่ากระโดดครั้งเดียว (ปั๊มติด/ดับ) ไม่ถูกส่งขึ้นเว็บ */
inline float medianOf(const float *src, int n) {
  float a[9];
  if (n > 9) n = 9;
  for (int i = 0; i < n; i++) {
    int j = i;
    for (; j > 0 && a[j - 1] > src[i]; j--) a[j] = a[j - 1];
    a[j] = src[i];
  }
  return n % 2 ? a[n / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

/** ส่งไม่สำเร็จครั้งที่ 1, 2, 3... รอ 10, 20, 40, 80, 160 แล้ว 300 วินาที */
inline uint32_t backoffSec(uint32_t fails) {
  if (fails < 1) fails = 1;
  if (fails > 5) return MAX_WAIT_SEC;
  return 10u << (fails - 1);
}

/** ความถี่ที่ server สั่งมา ("nextSec":60) อ่านไม่ได้ = 60 */
inline uint32_t nextSecFrom(const char *body) {
  const char *p = strstr(body, "\"nextSec\":");
  if (!p) return DEFAULT_NEXT_SEC;
  long v = strtol(p + 10, nullptr, 10);
  if (v <= 0) return DEFAULT_NEXT_SEC;
  return v < 10 ? 10 : v > (long)MAX_WAIT_SEC ? MAX_WAIT_SEC : (uint32_t)v;
}

inline void buildBody(char *out, size_t size, const char *fw, float ph, bool calibrated) {
  snprintf(out, size, "{\"fw\":\"%s\",\"calibrated\":%s,\"values\":[{\"key\":\"PH\",\"value\":%.3f}]}", fw, calibrated ? "true" : "false", ph);
}

// ── หน้าตั้งค่าผ่านมือถือ ──
const int KEY_LEN = 48;

inline bool ssidOk(const char *s) {
  size_t n = strlen(s);
  return n >= 1 && n <= 32;
}

/** ว่าง = Wi-Fi ไม่มีรหัส · WPA ใช้ 8-63 ตัว */
inline bool passOk(const char *s) {
  size_t n = strlen(s);
  return n == 0 || (n >= 8 && n <= 63);
}

/** ตัดช่องว่าง/ขึ้นบรรทัดที่ติดมาตอนคัดลอก · out ต้องยาว KEY_LEN + 1 */
inline bool cleanKey(char *out, const char *in) {
  int n = 0;
  for (; *in; in++) {
    char c = *in;
    if (c == ' ' || c == '\n' || c == '\r' || c == '\t') continue;
    if (c >= 'A' && c <= 'F') c += 'a' - 'A';
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) || n == KEY_LEN) return false;
    out[n++] = c;
  }
  out[n] = 0;
  return n == KEY_LEN;
}

/** ชื่อ Wi-Fi ข้างบ้านเป็นข้อความอะไรก็ได้ ต้อง escape ก่อนใส่ JSON */
inline void jsonEscape(char *out, size_t size, const char *in) {
  size_t n = 0;
  for (; *in && n + 7 < size; in++) {
    unsigned char c = *in;
    if (c == '"' || c == '\\') {
      out[n++] = '\\';
      out[n++] = c;
    } else if (c < 0x20) {
      n += snprintf(out + n, size - n, "\\u%04x", c);
    } else {
      out[n++] = c;
    }
  }
  out[n] = 0;
}
