# MeditBot: patients, prescriptions, RFID cards and the RFID ESP32

Scope: patient/card management and the RFID ESP32 only (no car-driving controls).
Stack: React Native app (React Native Firebase), Firebase Auth + Firestore + Cloud Functions, ESP32 (Arduino).

## Who can do what
| | User (care portal) | Admin (admin console) |
|---|---|---|
| Register a patient (name, **condition, prescription**, notes) | yes, for themselves only | yes, for anyone (can assign to a user) |
| See patients | **only the ones they registered** | all, with the registering user |
| Edit or archive a patient | no (asks via a service request) | yes (versioned; every old version is kept) |
| Register an RFID card | requests it; **needs admin approval** | direct |
| Service requests (refill, prescription change, device support, other) | create and watch status | approve / reject |
| Approve / reject card registrations | no | yes |
| Users, devices, alerts, audit log | no | yes |

Each patient gets a **unique patient ID** (`MB-XXXX-XXXX`, unique by transaction, not by chance). The admin sees every user's condition and
medicines the moment they are saved. Nothing is pre-filled or sample data: the app starts empty and stores only what people type.

## Screens (sidebar button at the top-left on every screen)
* **User sidebar:** My patients, Register patient, Scan card, Service requests, Devices.
* **Admin sidebar:** Patients, Scan card, Approvals (live count), Users, Devices, and under Security: Security alerts, Audit log.
* Phones/tablets: the menu slides in over the page (close with the x, by tapping outside, or by picking an item).
  Laptops/desktops (>= 1024 px): the menu is docked open and the same top-left button collapses or expands it.
* Layout adapts from 360 px to wide desktops (patient cards flow into 1, 2 or 3 columns). Admin mode is navy, user mode is teal.

## Real-time
Every list uses a Firestore `onSnapshot` listener scoped to the user's role and detached when the screen closes. A "Live / Reconnecting /
Offline" badge is always visible. A reader going silent turns "offline" on its own (time-driven), and a suspended user is signed out at once.
Data is shown only after the backend has saved it.

## Run it
**A. See it now (no Firebase needed).** Needs Node 20+. It runs the real app screens in a browser against a local test server that starts **empty**:
```
cd preview
npm ci
node build.mjs
node syncserver.mjs
```
Open `http://127.0.0.1:4173/?as=user1` (user), `?as=admin` (admin), `?as=user2` (a second user) in separate windows. Sign-in here does not check
passwords. Create data by using the forms. Simulate a reader with PowerShell: `curl.exe -X POST http://127.0.0.1:4173/sim/uid -d '{\"deviceId\":\"<id from Devices>\",\"uid\":\"04:a3:2b:1c\"}'`.

**B. Real system.** `firebase.json`, `firestore.rules`, `functions/`, `app/`, `esp32/`. Steps: create 3 Firebase projects (dev, staging, prod) on the Blaze plan; enable
Email/Password and Identity Platform with TOTP MFA; `firebase functions:secrets:set DEVICE_MASTER_SECRET`; `cd functions && npm ci`; `firebase deploy --only firestore,functions`;
create the first admin with `scripts/bootstrap-admin.js <projectId> <email>` (sign up in the app and verify your email first); build the app (`app/` holds source only, so create a
React Native 0.76 project, copy `src/` and `index.js`, add `google-services.json`, register the App Check debug token). Pair a reader: Admin > Devices > Create pairing code,
flash `esp32/meditbot_rfid.ino`, type the code in the serial monitor (details in `docs/SECURITY.md`).
The app is React Native, so on a laptop it runs through a web build (react-native-web) that still needs a web Firebase module; that part is **not included**. The preview above proves the layout and behaviour.

## Protecting and preserving patient data
* Read access: owner or admin only (Firestore rules, deny by default). Clients cannot write anything; every write is a validated Cloud Function.
* Never logged: names, conditions, medicines and notes are kept out of the audit log and alerts (IDs and codes only).
* Preserved: no hard delete exists. "Archive" hides a patient; every edit or archive first saves the previous version to `patients/{id}/revisions` (append-only, admin-only).
* Turn these on in Google Cloud (verify flags with `gcloud firestore ... --help`):
  `gcloud firestore databases update --database='(default)' --enable-pitr --delete-protection` and a scheduled backup,
  e.g. `gcloud firestore backups schedules create --database='(default)' --recurrence=daily --retention=14d`.
* Encrypted in transit (TLS) and at rest (Google). Application-level field encryption is not added. Compliance (HIPAA/GDPR) is not assessed.

## Data model
`users`, `patients` (name, nameLower, patientCode, condition, medications[{name,dosage,frequency,instructions}], notes, ownerUserId, archived, version, audit fields),
`patientCodes` (backend only), `patients/{id}/revisions` (history), `cardRegistrations/{UID}` (UID is the document ID), `scanSessions`, `approvalRequests`,
`serviceRequests`, `devices` (no secrets), `auditLogs`, `securityAlerts`; `pairingCodes`, `deviceNonces`, `rateLimits` are backend-only. Field limits: name 80, condition 300,
notes 500, up to 20 medicines (name 80, dosage 40, frequency 40, instructions 200).

## APIs and services required
**Google Cloud / Firebase (Blaze plan):** Cloud Firestore; Firebase Authentication + Identity Toolkit API (Identity Platform, for TOTP MFA); Cloud Functions 2nd gen with Cloud Run Admin,
Cloud Build, Artifact Registry and Eventarc APIs; Secret Manager; Firebase App Check with Play Integrity (Android) and App Attest/DeviceCheck (iOS); Firebase Management, Service Usage,
Cloud Resource Manager and IAM APIs (CLI deploy); Cloud Logging/Monitoring and Billing Budget API. No paid third-party APIs.

**Our endpoints (`europe-west1`):** callables `ensureProfile`, `savePatient` (create: user/admin; edit: admin), `archivePatient` (admin), `createServiceRequest`, `decideServiceRequest` (admin),
`startScanSession`, `confirmCardRegistration`, `deactivateCard`, `reassignCardFn`, `decideApproval` (admin), `setUserAccess`, `forceSignOut`, `deleteUser`, `reassignPatientOwner`,
`createPairingCode`, `revokeDevice`, `updateDevice` (admin). HTTPS for the ESP32: `POST /devicePair` (single-use code) and `POST /deviceIngest` (TLS + HMAC + timestamp + nonce).

**Device message format:** headers `x-ts` (unix seconds), `x-nonce` (16-32 hex), `x-sig = hex(HMAC_SHA256(deviceKey, "<ts>.<nonce>.<raw body>"))`; body
`{"deviceId":"dev_..","type":"heartbeat|uid_scan","uid":"04A32B1C","fw":"1.0","rssi":-60}`. Key = `HMAC(masterSecret, deviceId|keyVersion)`; revoke/rotate bumps `keyVersion`.

## Tests (all run from their own folder; on Windows use `python`)
| What | Command | Result here |
|---|---|---|
| Backend unit (UID, HMAC, freshness, role check, patient schema and ID) | `cd functions && npm ci && npm run test:unit` | 10/10 |
| App unit (error messages) | `node --test app/test/errors.test.mjs` | 2/2 |
| UI behaviour (real screens in Chromium) | `cd preview && npm ci && node build.mjs && python ui_tests.py` | 16/16 |
| Real-time, several clients at once | `python sync_tests.py` | 10/10 |
| Screenshots (phone + desktop) | `python shoot.py` | writes `screenshots/` |
| Firestore rules, concurrency, replay, ID collision, history | `cd functions && npm run test:emu` (Java + Firebase CLI) | written, **not run here** |
Setup once: `pip install playwright pillow` and `python -m playwright install chromium`.
The browser tests use a stand-in server that mirrors the backend's rules; they test the app's screens and listeners, not Firebase itself.

## CI
`.github/workflows/ci.yml`: secret scan, backend audit (production deps) + unit tests, emulator tests, app install + audit + unit test, browser UI + real-time tests.
