# MeditBot Android

MeditBot is a React Native Android app backed by Firebase Authentication and Firebase Realtime Database. It includes user patient profiles, admin patient/account management, service requests, and RFID reader/card workflows compatible with Firebase's Spark plan. Users must sign in again each time the app is launched. The release APK bundles its JavaScript and assets, so launching it does not require Metro; Firebase writes still require an internet connection.

## Firebase setup (Spark)

Use the existing Firebase project and its existing Android app configuration. Do not substitute project IDs, database URLs, or credentials.

1. In Firebase Console, confirm **Authentication → Sign-in method → Email/Password** is enabled.
2. Enable **Authentication → Sign-in method → Anonymous** for the ESP32 RFID reader.
3. Confirm Realtime Database is created and its URL is present in the existing `app/android/app/google-services.json`. Do not commit this project-specific config file.
4. From the project root, deploy the included RTDB rules to the intended project:

   ```powershell
   firebase login
   firebase projects:list
   firebase deploy --only database --project YOUR_EXISTING_PROJECT_ID
   ```

   Review `database.rules.json` before deploying. The rules deny access by default and do not let app clients grant admin roles.
5. To create an admin, first sign up in the app with the admin's own email, verify that email, and sign in once. In Realtime Database **Data**, add `adminUids/{that Firebase Auth UID}` with boolean value `true`. Obtain the UID from Authentication → Users. Do not share the account password or grant admin access to an untrusted UID.

Admins use **Register RFID Card** to select a patient and scan a card. Each patient can have only one active card; deregister the current card before assigning a replacement.
6. For debug builds, configure App Check's Android Debug provider and register the debug token printed by:

   ```powershell
   adb logcat -s DebugAppCheckProvider
   ```

   Keep the token private. Do not enable App Check enforcement before registering the debug token and configuring the production provider.

App Check initialization is not allowed to prevent the app from opening. If setup fails, the app shows a warning; Firebase services that enforce App Check can still reject requests until a valid provider/token is configured. Firebase availability also depends on network access, service availability, and project quotas, so uninterrupted 24/7 access cannot be guaranteed by the client app.

This app does not require Cloud Functions, Firebase Secret Manager, or a Blaze upgrade. Spark quotas and limits still apply. Security alerts and Audit log navigation are omitted from this Spark build; providing server-generated alerts and tamper-resistant audit history requires a trusted backend. The Spark implementation also cannot provide server-authoritative force sign-out. Do not use real clinical data until you have reviewed access, backups, privacy, and applicable compliance requirements.

## Build and install Android

Requirements: Node.js 20 LTS, JDK 17 (JDK 21 also works here), Android SDK Platform 35, Build Tools 35.0.0, NDK 26.1.10909125, and a USB-debuggable Android phone or emulator.

From the project root:

```powershell
Set-Location app
npm ci
```

### Standalone release (Metro not required)

Build the release APK:

```powershell
Set-Location "C:\path\to\medibot\app\android"
.\gradlew.bat clean assembleRelease
```

The APK is at `app/build/outputs/apk/release/app-release.apk` relative to the Android directory. React Native's release bundle task packages `index.android.bundle` and required assets into the APK. This local test build uses the debug signing key; do not distribute it. Configure a private production signing key for distribution.

Build and install on one connected, USB-debugging-authorized device:

```powershell
Set-Location "C:\path\to\medibot\app\android"
.\gradlew.bat assembleRelease
if ($LASTEXITCODE -ne 0) { throw "Android build failed." }

$adb = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
$apk = Join-Path (Get-Location) "app\build\outputs\apk\release\app-release.apk"
$devices = @(& $adb devices | Select-String '\tdevice$' | ForEach-Object { ($_ -split '\s+')[0] })
if ($devices.Count -ne 1) { throw "Connect and authorize exactly one Android device, then retry." }

& $adb -s $devices[0] install -r $apk
if ($LASTEXITCODE -ne 0) { throw "APK installation failed." }
& $adb -s $devices[0] shell monkey -p com.meditbot 1
```

Stop Metro before launching to verify standalone startup. In Firebase Console, submitted profile data appears under `patients/{patientId}`; the signed-in user's own initial profile ID is their Firebase Auth UID. Admin-created patient records use generated IDs. Card data is stored under `cards/{normalizedCardUid}` and linked through `patientCards` and `userCards`; `cardIndex` prevents duplicate card registration and `patientCardIndex` enforces one active card per patient. Service requests are stored under `serviceRequests` and mirrored in `userRequests`.

### Debug build

Metro is needed for a debug build:

```powershell
Set-Location "C:\path\to\medibot\app"
npm start
```

In another terminal:

```powershell
Set-Location "C:\path\to\medibot\app\android"
.\gradlew.bat installDebug
```

## ESP32 + MFRC522 reader

The reader firmware is `esp32/meditbot_rfid.ino`. Install the ESP32 Arduino core and the **MFRC522**, **ArduinoJson 6**, and **LiquidCrystal_I2C** libraries. Enter the Wi-Fi name/password, Firebase Web API key, Realtime Database URL, and a valid trusted root CA PEM in the configuration block at the top of the sketch. Never disable TLS verification, and do not share or commit the sketch after entering your Wi-Fi credentials.

### ESP32 DevKit V1 wiring

| Module pin | ESP32 pin |
| --- | --- |
| MFRC522 SDA/SS | GPIO 5 |
| MFRC522 SCK | GPIO 18 |
| MFRC522 MISO | GPIO 19 |
| MFRC522 MOSI | GPIO 23 |
| MFRC522 RST | GPIO 4 |
| MFRC522 3.3V | 3V3 (never 5V) |
| MFRC522 GND | GND |
| I2C LCD SDA | GPIO 21 |
| I2C LCD SCL | GPIO 22 |
| I2C LCD VCC/GND | Supply appropriate to the backpack; common GND |

The sketch defaults the LCD backpack to I2C address `0x27`. If that does not match your module, temporarily upload this scanner and change `LCD_I2C_ADDRESS` near the top of the main sketch to the address it prints (commonly `0x27` or `0x3F`):

```cpp
#include <Wire.h>
void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  for (uint8_t address = 1; address < 127; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) Serial.printf("I2C device: 0x%02X\n", address);
  }
}
void loop() {}
```

If the LCD backpack pulls SDA/SCL up to 5V, use a bidirectional I2C level shifter; ESP32 GPIO is not 5V tolerant.

The sketch reports the scanned UID and Firebase status on the LCD/Serial Monitor (115200 baud). On first boot, it creates an anonymous Firebase Auth account and prints the reader UID. The reader must already be registered in Realtime Database; the admin portal no longer includes reader management. Admins select a patient and scan their card from **Register RFID Card**. Users start a 60-second **Scan RFID Card** session with **Start Intake Scan**; the app selects an online registered reader automatically. The server-side database rules verify that the scanned card belongs to the signed-in patient before an intake can be recorded. The exact mismatch message is “Card not registered under your name. Please tap the card assigned to you.” Unknown cards and failed scans show separate retry guidance.

Admins set a medicine schedule (Daily, Monthly, or Yearly), an interval from 1 to 5, a start date, and a local scheduled time. An interval means every N days, months, or years from the selected start date. Monthly schedules use the start date's day and clamp to the last day of shorter months; yearly schedules preserve its month and day and clamp leap dates to the last day of February. The app uses a clock-style time picker, displays whether the schedule is due, and blocks early intake logs. Time checks use the phone's clock and are not an authoritative medical safety interlock. Intake confirmations are stored under `medicationIntakes/{patientId}`.

Registered readers are shown **Online** only while their heartbeat is less than 90 seconds old. Verified active users can read an active reader's heartbeat timestamp to start scans; access to the reader's full device record and diagnostic fields remains restricted. If one stays offline, check its power and Wi-Fi, local Firebase settings, anonymous Firebase sign-in, registered UID, and deployed database rules.

During card registration and user intake scans, the ESP32 writes the UID into the active `scanSessions/{sessionId}` created by the app. It does not read patient records or medical details: Firebase rules reserve those for the authenticated app. Realtime Database rules also validate the scanned UID, active card assignment, patient, account owner, and scan session before accepting an intake record; the client-side check only controls the user experience. A card tap is a log event only; it does not create an actuator request or operate a servo. Do not connect servo signal wires or use RFID alone to open medicine compartments; incorrect or repeated access could cause harm. Any future actuator system needs independent safety review and safeguards. Protect ESP32 flash/NVS because its anonymous Firebase refresh token is stored there.

The reader firmware uses anonymous Firebase Authentication and does not provide App Check attestation. If Realtime Database App Check enforcement is enabled, its REST requests will be rejected until a supported trusted device-attestation design is configured; do not bypass enforcement by weakening database security.

## Tests

Realtime Database rule tests use the Firebase emulator and Java:

```powershell
Set-Location functions
npm ci
npm run test:rtdb
```

Card UID normalization tests:

```powershell
Set-Location app
node --test test\cardUid.test.mjs
node --experimental-default-type=module --test src\data\medicationSchedule.test.mjs
```

The legacy `functions/` code is not deployed as Cloud Functions by this Spark configuration.
