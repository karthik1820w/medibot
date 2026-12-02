# MeditBot: RFID ESP32 + patient/card management

Scope: patients, RFID cards, and the RFID ESP32 only (no car-driving controls).
Stack: React Native (React Native Firebase) app, Firebase Auth + Firestore + Cloud Functions, ESP32 (Arduino).

## Architecture
```
App (Admin / User)  --callables (App Check + role claim + MFA)-->  Cloud Functions  -->  Firestore
        ^                                                                 ^   |
        +------------- Firestore listeners (read-only, role-scoped) ------+   |
ESP32 --HTTPS/TLS + HMAC(ts, nonce, body)--> deviceIngest / devicePair -------+
```
* Clients can only READ Firestore. Every write is a Cloud Function that checks role, ownership, schema and version.
* Patient condition and prescription fields are saved through `savePatient`; Firestore rules limit record reads to its owner or an authorized admin. Audit entries never include these health details.
* Scan flow: User taps Scan -> `startScanSession` -> ESP32 posts UID -> session `uid_received` (UID received, NOT saved)
  -> User confirms -> `confirmCardRegistration` runs an atomic transaction (UID = document ID) -> `confirmedByBackend`.

## Data model (Firestore)
| Collection | Key fields | Client access |
|---|---|---|
| users/{uid} | email, role(none/user/admin), status(pending/active/suspended/deleted), version | self or admin read |
| patients/{id} | name, nameLower, condition?, prescription?, identifier?, notes?, ownerUserId, archived, version, createdBy/At, updatedBy/At | owner or admin read |
| cardRegistrations/{NORMALIZED_UID} | patientId, ownerUserId, status(pending/active/inactive/rejected), version, audit fields, confirmedByBackend | owner or admin read |
| scanSessions/{id} | patientId, deviceId, requestedBy, status(waiting/uid_received/confirmed/duplicate/failed), uid, expiresAt (TTL purge) | owner/admin read |
| devices/{id} | name, status(active/revoked/rekey_required), keyVersion, assignedUserIds, lastSeenAt, fw, rssi (no secrets) | admin or assigned user read |
| approvalRequests/{id} | type(register/reassign), uid, patientId, requestedBy, status, baseVersion | admin, or requester read |
| auditLogs, securityAlerts | append-only, IDs/codes only (never names or notes) | admin read |
| pairingCodes, deviceNonces, rateLimits | hashed / TTL, backend only | none |

## Setup
1. Create three Firebase projects (dev, staging, prod). `firebase use --add` for each.
2. Enable Auth (email/password), **Identity Platform + TOTP MFA**, email-enumeration protection, password policy (min 12 chars).
3. Enable **App Check** (Play Integrity / App Attest) and set *Enforce* for Firestore and Functions. Register debug tokens for dev only.
4. Set the device master secret: `firebase functions:secrets:set DEVICE_MASTER_SECRET` (use `openssl rand -hex 32`). Never reuse across projects.
5. `cd functions && npm ci && cd .. && firebase deploy --only firestore,functions`
6. Enable Firestore TTL on `rateLimits.expiresAt`, `deviceNonces.expiresAt`, `scanSessions.purgeAt` (declared in `firestore.indexes.json`).
7. Restrict API keys to package name / bundle ID and required APIs; set budget alerts and function `maxInstances` (already set).
8. **First admin:** sign up in the app, verify email, then on a trusted machine `node scripts/bootstrap-admin.js <projectId> <email>`. It refuses to run if an admin exists. Sign in again and enrol MFA.
9. App: add `google-services.json` / `GoogleService-Info.plist` (git-ignored), `cd app && npm ci`, build a dev client (Expo Go is not supported).
10. Local dev: `firebase emulators:start`; set `USE_EMULATOR=1`.
11. Hooks: `mkdir .githooks && mv .githooks-pre-commit .githooks/pre-commit && chmod +x .githooks/pre-commit && git config core.hooksPath .githooks`.

## Pairing an ESP32 securely
1. Admin app -> Devices -> Create pairing code (single use, expires in 10 min, only its hash is stored).
2. Copy `esp32/secrets.example.h` to `secrets.h`, fill Wi-Fi, `API_BASE`, and the root CA PEM of your endpoint.
3. Flash, open the serial monitor, type the code. The device calls `POST /devicePair`, receives `deviceId` + `key` once, stores them in NVS.
4. Each device has its own key: `HMAC(master, deviceId|keyVersion)`. Nothing per-device is stored server-side.
5. Rotate/revoke from Admin app: `keyVersion` bumps, so the old key is rejected on the very next message.
6. Protect the secret on the ESP32: enable **flash encryption, secure boot v2 and NVS encryption**; disable UART/JTAG download in production; never commit `secrets.h`.

## Device API (proposed default, configurable)
`POST {API_BASE}/deviceIngest` over TLS (validate the server cert; no `setInsecure`).
Headers: `x-ts` (unix seconds), `x-nonce` (16-32 hex chars, random per message), `x-sig`.
`x-sig = hex(HMAC_SHA256(deviceKey, "<x-ts>.<x-nonce>.<raw JSON body>"))`
Body (strict schema, <= 512 bytes): `{"deviceId":"dev_ab12...","type":"heartbeat|uid_scan","uid":"04A32B1C","fw":"1.0","rssi":-60}`
Backend checks in order: IP rate limit, size/schema, device exists + active, signature, timestamp within +/-60 s, nonce unused (atomic `create`, 5 min TTL), per-device rate limit. Failures create `securityAlerts` (unknown device, revoked device, bad signature, stale, replay).
Responses: `200 {ok,accepted}`, `400` schema, `401` identity/signature/freshness, `409` replay, `429` rate limit.
`POST /devicePair` body `{"code":"A1B2C3D4E5"}` returns `{deviceId,keyVersion,key}` once.
Swap transports (e.g. BLE for provisioning only) via `app/src/transport/DeviceTransport.js`.

## Tests
* `cd functions && npm run test:unit`: UID normalization, HMAC forgery/tamper/rotation, freshness (ran and passes here).
* `npm run test:emu` (needs Firebase CLI + Java): rules (cross-user leak, no client writes, admin needs MFA, suspended/pending denied), privilege checks, **25-way concurrent registration yields one winner**, duplicate name hiding, approval reservation, stale-version refusal, nonce replay.

## UI tests and screenshots (no phone needed)
`cd preview && npm ci && npm run uitest` runs 25 behaviour checks on the real app code in headless Chromium (react-native-web,
Firebase replaced by fixtures). `npm run shots` regenerates `screenshots/`. `node --test app/test/errors.test.mjs` tests error mapping.
These do not replace on-device tests (Play Integrity, Keychain, FLAG_SECURE, real Firebase).

## Real-time sync (verified)
`cd preview && python3 sync_tests.py` opens a User client and an Admin client against one shared live store and asserts, with no reloads:
user adds patient -> admin sees it; user submits a card -> admin approval queue updates; admin approves -> user's card flips
pending -> active; device goes silent -> both show offline (time-driven, no new data needed) and back online; offline badge and
clean resync after a dropped connection; admin suspends a user -> user is signed out at once and stays locked out until re-approved.
How it works in production: screens use Firestore `onSnapshot` listeners (`app/src/data/live.js`), scoped by role and detached on unmount;
the live `users/{uid}` listener signs a suspended user out immediately and Firestore rules re-check the user's live status on every request.
Note: these tests use a stand-in server with the same rules; Firestore's own push behaviour and the emulator suite (`npm run test:emu`) still need running on your machine.

## APIs and services required
**Google Cloud / Firebase APIs to enable (Blaze plan required for Functions and Secret Manager):**
| API / service | Why |
|---|---|
| Cloud Firestore API | patients, cards, devices, audit, real-time listeners |
| Firebase Authentication + Identity Toolkit API (Identity Platform upgrade) | sign-in, email verification, **TOTP MFA** |
| Cloud Functions API (2nd gen) with Cloud Run Admin, Cloud Build, Artifact Registry, Eventarc APIs | callables + device HTTPS endpoints (deploy dependencies) |
| Secret Manager API | `DEVICE_MASTER_SECRET` |
| Firebase App Check API + **Play Integrity API** (Android) + **App Attest / DeviceCheck** (iOS, Apple developer account) | only genuine app builds reach the backend |
| Firebase Management API, Service Usage API, Cloud Resource Manager API, Identity and Access Management API | CLI deploy and IAM least-privilege setup |
| Cloud Logging / Monitoring, Cloud Billing Budget API | alerts and denial-of-wallet budgets |

**Our own API surface (Cloud Functions, region `europe-west1`):**
| Type | Endpoint | Caller | Needs |
|---|---|---|---|
| callable | `ensureProfile` | any verified user | App Check |
| callable | `savePatient`, `startScanSession`, `confirmCardRegistration`, `deactivateCard`, `reassignCardFn` | user or admin | App Check, role, active account |
| callable (admin only, re-auth <5 min) | `archivePatient` | admin | App Check, MFA, recent sign-in |
| callable (admin only, re-auth <5 min) | `setUserAccess`, `forceSignOut`, `deleteUser`, `reassignPatientOwner`, `decideApproval`, `createPairingCode`, `revokeDevice`, `updateDevice` | admin | App Check, MFA, recent sign-in |
| HTTPS | `POST /devicePair` | ESP32 once | single-use pairing code |
| HTTPS | `POST /deviceIngest` | ESP32 | TLS + HMAC + timestamp + nonce |

**Tooling:** Node 20, Firebase CLI, Java 11+ (emulators), Android Studio / Xcode (dev build), Arduino-ESP32 core 2.x with the MFRC522 library.
No third-party paid APIs are used; everything runs on Firebase.

## CI
`.github/workflows/ci.yml` runs: secret scan, backend audit (production deps) + unit tests, Firestore emulator tests (Java 21),
app install + audit + unit test (`npm ci --ignore-scripts --legacy-peer-deps`), and the browser UI + two-client sync tests.
Windows note: run `python` (not `python3`) and run each command from the folder named in this README (`functions`, `app`, `preview`).
