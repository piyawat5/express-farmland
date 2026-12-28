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
