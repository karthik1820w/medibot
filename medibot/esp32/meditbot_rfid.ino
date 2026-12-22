// MeditBot RFID ESP32 - proposed default: HTTPS + per-device HMAC. Arduino-ESP32 core 2.x, MFRC522 library.
// RFID + servo scope only. NEVER commit secrets.h / NVS dumps. See docs/SECURITY.md (flash encryption + secure boot).
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <SPI.h>
#include <MFRC522.h>
#include <mbedtls/md.h>
#include "secrets.h"   // WIFI_SSID, WIFI_PASS, API_BASE ("https://REGION-PROJECT.cloudfunctions.net"), ROOT_CA (PEM)

MFRC522 rfid(5, 22); Preferences prefs;
String deviceId, keyHex; uint32_t lastBeat = 0, lastUid = 0;

static void hmacHex(const uint8_t* key, size_t kl, const String& msg, char* out) {
  uint8_t mac[32];
  mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key, kl, (const uint8_t*)msg.c_str(), msg.length(), mac);
  for (int i = 0; i < 32; i++) sprintf(out + i * 2, "%02x", mac[i]);
}
static size_t unhex(const String& h, uint8_t* o) { for (size_t i = 0; i < h.length() / 2; i++) o[i] = strtoul(h.substring(i*2, i*2+2).c_str(), 0, 16); return h.length() / 2; }

bool post(const String& path, const String& body, bool signedMsg, String* resp = nullptr) {
  WiFiClientSecure tls; tls.setCACert(ROOT_CA);            // certificate validation: no setInsecure()
  HTTPClient http; if (!http.begin(tls, String(API_BASE) + path)) return false;
  http.addHeader("Content-Type", "application/json");
  if (signedMsg) {
    char nonce[17]; snprintf(nonce, 17, "%08x%08x", esp_random(), esp_random());
    String ts = String((uint32_t)time(nullptr)); uint8_t k[32]; size_t kl = unhex(keyHex, k); char sig[65];
    hmacHex(k, kl, ts + "." + nonce + "." + body, sig);
    http.addHeader("x-ts", ts); http.addHeader("x-nonce", nonce); http.addHeader("x-sig", sig);
  }
  int code = http.POST(body); if (resp) *resp = http.getString(); http.end(); return code == 200;
}
void pairIfNeeded() {
  deviceId = prefs.getString("id", ""); keyHex = prefs.getString("key", "");
  if (deviceId.length()) return;
  Serial.println("Enter 10-char pairing code from Admin app:");
  while (!Serial.available()) delay(100);
  String code = Serial.readStringUntil('\n'); code.trim();
  String r; if (!post("/devicePair", "{\"code\":\"" + code + "\"}", false, &r)) { Serial.println("Pairing failed"); return; }
  int a = r.indexOf("\"deviceId\":\"") + 12, b = r.indexOf('"', a); deviceId = r.substring(a, b);
  a = r.indexOf("\"key\":\"") + 7; b = r.indexOf('"', a); keyHex = r.substring(a, b);
  prefs.putString("id", deviceId); prefs.putString("key", keyHex);   // NVS: enable NVS encryption + flash encryption
  Serial.println("Paired: " + deviceId);
}
void setup() {
  Serial.begin(115200); prefs.begin("meditbot", false); SPI.begin(); rfid.PCD_Init();
  WiFi.begin(WIFI_SSID, WIFI_PASS); while (WiFi.status() != WL_CONNECTED) delay(300);
  configTime(0, 0, "pool.ntp.org"); while (time(nullptr) < 1700000000) delay(300);   // signed timestamps need real time
  pairIfNeeded();
}
void loop() {
  if (!deviceId.length()) { pairIfNeeded(); return; }
  if (millis() - lastBeat > 30000) { lastBeat = millis();
    post("/deviceIngest", "{\"deviceId\":\"" + deviceId + "\",\"type\":\"heartbeat\",\"fw\":\"1.0\",\"rssi\":" + String(WiFi.RSSI()) + "}", true); }
  if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial() && millis() - lastUid > 1500) { lastUid = millis();
    String uid; for (byte i = 0; i < rfid.uid.size; i++) { char b[3]; sprintf(b, "%02X", rfid.uid.uidByte[i]); uid += b; }
    post("/deviceIngest", "{\"deviceId\":\"" + deviceId + "\",\"type\":\"uid_scan\",\"uid\":\"" + uid + "\"}", true);
    rfid.PICC_HaltA();
    // servo coordination for your existing RFID/servo logic goes here (unchanged by this system)
  }
}
