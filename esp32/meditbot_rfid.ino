// ESP32 + MFRC522 scan reader using Firebase anonymous auth and Realtime Database.
// The ESP32 only submits a card UID to an app-created scan session. It never
// reads patient details or actuates medication compartments.
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <SPI.h>
#include <MFRC522.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <time.h>

// Local device settings. Fill these in on your computer; do not share or commit
// this sketch after adding Wi-Fi credentials.
static const char WIFI_SSID[] = "ENTER_WIFI_NAME";
static const char WIFI_PASS[] = "ENTER_WIFI_PASSWORD";
static const char FIREBASE_API_KEY[] = "ENTER_FIREBASE_WEB_API_KEY";
static const char DATABASE_URL[] = "https://YOUR_PROJECT-default-rtdb.firebaseio.com";
static const char ROOT_CA[] = R"ROOT_CA(
-----BEGIN CERTIFICATE-----
PASTE_THE_COMPLETE_TRUSTED_ROOT_CERTIFICATE_HERE
-----END CERTIFICATE-----
)ROOT_CA";

// Change to 0x3F if your LCD I2C scanner reports that address.
#define LCD_I2C_ADDRESS 0x27

constexpr uint8_t RFID_SS_PIN = 5;
constexpr uint8_t RFID_RST_PIN = 4;
constexpr uint8_t LCD_SDA_PIN = 21;
constexpr uint8_t LCD_SCL_PIN = 22;
constexpr uint8_t LCD_COLUMNS = 16;
constexpr uint8_t LCD_ROWS = 2;
constexpr uint32_t WIFI_TIMEOUT_MS = 20000;
constexpr uint32_t CLOCK_TIMEOUT_MS = 15000;

MFRC522 rfid(RFID_SS_PIN, RFID_RST_PIN);
LiquidCrystal_I2C lcd(LCD_I2C_ADDRESS, LCD_COLUMNS, LCD_ROWS);
Preferences prefs;
String deviceUid, idToken, refreshToken, activeSession, lastScannedUid;
uint32_t tokenExpiresAt = 0, lastBeat = 0, lastUid = 0;

void showLine(uint8_t row, String text) {
  text = text.substring(0, LCD_COLUMNS);
  lcd.setCursor(0, row);
  lcd.print(text);
  for (size_t i = text.length(); i < LCD_COLUMNS; i++) lcd.print(' ');
}

void showStatus(const String& first, const String& second) {
  showLine(0, first);
  showLine(1, second);
}

String databaseUrl(String path) {
  String base = DATABASE_URL;
  while (base.endsWith("/")) base.remove(base.length() - 1);
  return base + path + ".json?auth=" + idToken;
}

bool authRequest(const String& url, const String& body, JsonDocument& response) {
  WiFiClientSecure tls;
  tls.setCACert(ROOT_CA);
  HTTPClient http;
  if (!http.begin(tls, url)) return false;
  http.addHeader("Content-Type", "application/json");
  int status = http.POST(body);
  String payload = http.getString();
  http.end();
  if (status < 200 || status >= 300) {
    Serial.printf("Firebase Auth request failed: HTTP %d\n", status);
    return false;
  }
  if (deserializeJson(response, payload)) {
    Serial.println("Firebase Auth returned invalid JSON.");
    return false;
  }
  return true;
}

bool refreshAuth() {
  WiFiClientSecure tls;
  tls.setCACert(ROOT_CA);
  HTTPClient http;
  String url = String("https://securetoken.googleapis.com/v1/token?key=") + FIREBASE_API_KEY;
  if (!http.begin(tls, url)) return false;
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");
  String body = "grant_type=refresh_token&refresh_token=" + refreshToken;
  int status = http.POST(body);
  String payload = http.getString();
  http.end();
  DynamicJsonDocument response(2048);
  if (status < 200 || status >= 300 || deserializeJson(response, payload)) return false;
  idToken = response["id_token"].as<String>();
  refreshToken = response["refresh_token"].as<String>();
  deviceUid = response["user_id"].as<String>();
  prefs.putString("refresh", refreshToken);
  tokenExpiresAt = millis() + 55UL * 60UL * 1000UL;
  return idToken.length() && deviceUid.length();
}

bool ensureAuth() {
  if (idToken.length() && (int32_t)(tokenExpiresAt - millis()) > 0) return true;
  if (refreshToken.length()) {
    if (refreshAuth()) return true;
    Serial.println("Firebase token refresh failed; retaining the saved device identity.");
    return false;
  }

  DynamicJsonDocument response(2048);
  String url = String("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=") + FIREBASE_API_KEY;
  if (!authRequest(url, "{\"returnSecureToken\":true}", response)) return false;
  deviceUid = response["localId"].as<String>();
  idToken = response["idToken"].as<String>();
  refreshToken = response["refreshToken"].as<String>();
  if (!deviceUid.length() || !idToken.length() || !refreshToken.length()) return false;
  prefs.putString("uid", deviceUid);
  prefs.putString("refresh", refreshToken);
  tokenExpiresAt = millis() + 55UL * 60UL * 1000UL;
  Serial.println("Reader Firebase UID: " + deviceUid);
  Serial.println("Register this UID in the app's admin > Devices screen.");
  return true;
}

bool databaseRequest(const String& method, const String& path, const String& body, String* output = nullptr) {
  if (!ensureAuth()) return false;
  WiFiClientSecure tls;
  tls.setCACert(ROOT_CA);
  HTTPClient http;
  if (!http.begin(tls, databaseUrl(path))) return false;
  http.addHeader("Content-Type", "application/json");
  int status = http.sendRequest(method.c_str(), body.c_str());
  String payload = http.getString();
  http.end();
  if (output) *output = payload;
  if (status < 200 || status >= 300) {
    Serial.printf("Realtime Database %s %s failed: HTTP %d\n", method.c_str(), path.c_str(), status);
    if (payload.length()) Serial.println(payload);
    return false;
  }
  return true;
}

bool connectNetwork() {
  if (WiFi.status() != WL_CONNECTED) {
    showStatus("Connecting Wi-Fi", "Please wait...");
    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    uint32_t started = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - started < WIFI_TIMEOUT_MS) delay(250);
  }
  if (WiFi.status() != WL_CONNECTED) {
    showStatus("Wi-Fi offline", "Check SSID/pass");
    Serial.println("Wi-Fi connection failed.");
    return false;
  }

  configTime(0, 0, "pool.ntp.org", "time.google.com");
  uint32_t started = millis();
  while (time(nullptr) < 1700000000 && millis() - started < CLOCK_TIMEOUT_MS) delay(250);
  if (time(nullptr) < 1700000000) {
    showStatus("Time sync failed", "Check internet");
    Serial.println("NTP time sync failed; TLS cannot be verified.");
    return false;
  }
  Serial.print("Wi-Fi connected; IP: ");
  Serial.println(WiFi.localIP());
  return true;
}

void setup() {
  Serial.begin(115200);
  Wire.begin(LCD_SDA_PIN, LCD_SCL_PIN);
  lcd.init();
  lcd.backlight();
  showStatus("MeditBot reader", "Starting...");

  prefs.begin("meditbot", false);
  refreshToken = prefs.getString("refresh", "");
  deviceUid = prefs.getString("uid", "");

  SPI.begin(18, 19, 23, RFID_SS_PIN);
  rfid.PCD_Init();

  if (!connectNetwork()) return;
  if (!ensureAuth()) {
    showStatus("Firebase auth", "Check Serial log");
    Serial.println("Firebase sign-in failed; check the sketch settings and Wi-Fi.");
    return;
  }
  lastBeat = millis() - 30000UL;
  showStatus("Reader ready", "Start scan in app");
}

void loop() {
  if (WiFi.status() != WL_CONNECTED || time(nullptr) < 1700000000) {
    idToken = "";
    if (!connectNetwork()) {
      delay(2000);
      return;
    }
  }
  if (!ensureAuth()) {
    showStatus("Firebase auth", "Check Serial log");
    delay(2000);
    return;
  }

  if (millis() - lastBeat > 30000) {
    lastBeat = millis();
    DynamicJsonDocument heartbeat(256);
    heartbeat["lastSeenAt"] = (uint64_t)time(nullptr) * 1000;
    heartbeat["rssi"] = WiFi.RSSI();
    heartbeat["firmware"] = "2.1";
    String body;
    serializeJson(heartbeat, body);
    databaseRequest("PATCH", "/devices/" + deviceUid, body);
    databaseRequest("PATCH", "/readerDirectory/" + deviceUid, body);
  }

  String command;
  if (!databaseRequest("GET", "/deviceCommands/" + deviceUid + "/current", "", &command)) {
    showStatus("Database error", "Check Serial log");
    delay(1000);
    return;
  }
  DynamicJsonDocument cmd(512);
  if (deserializeJson(cmd, command)) {
    showStatus("Invalid command", "Check app/RTDB");
    delay(1000);
    return;
  }

  String sessionId = cmd["sessionId"] | "";
  uint64_t expiresAt = cmd["expiresAt"] | (uint64_t)0;
  uint64_t now = (uint64_t)time(nullptr) * 1000;
  bool scanActive = sessionId.length() && sessionId != activeSession && expiresAt > now;
  showStatus(scanActive ? "Scan session" : "Reader online", "Tap card now");
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) {
    delay(100);
    return;
  }

  String uid;
  for (byte i = 0; i < rfid.uid.size; i++) {
    char part[3];
    snprintf(part, sizeof(part), "%02X", rfid.uid.uidByte[i]);
    uid += part;
  }
  if (uid == lastScannedUid && millis() - lastUid < 5000) {
    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
    delay(100);
    return;
  }
  lastScannedUid = uid;
  lastUid = millis();

  showStatus("Card captured", uid);
  Serial.println("Scanned card UID: " + uid);

  uint64_t scannedAt = (uint64_t)time(nullptr) * 1000;
  DynamicJsonDocument event(256);
  event["uid"] = uid;
  event["scannedAt"] = scannedAt;
  String body;
  serializeJson(event, body);
  bool logged = databaseRequest("POST", "/deviceScans/" + deviceUid, body);
  if (!logged) Serial.println("Card tap could not be written to deviceScans.");

  if (scanActive) {
    DynamicJsonDocument scan(256);
    scan["status"] = "uid_received";
    scan["uid"] = uid;
    scan["receivedAt"] = scannedAt;
    serializeJson(scan, body);
    if (databaseRequest("PATCH", "/scanSessions/" + sessionId, body)) {
      activeSession = sessionId;
      showStatus("UID sent", "Confirm in app");
      Serial.println("UID sent to the active scan session. Continue in the app.");
    } else {
      showStatus("Session upload", "Check Serial log");
    }
  } else if (logged) {
    showStatus("Tap logged", "No action taken");
    Serial.println("Card tap UID and timestamp logged to Realtime Database.");
  } else {
    showStatus("Log failed", "Check Serial log");
  }
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}
