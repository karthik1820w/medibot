# Security

## Threat model (STRIDE-style)
| Threat | Example | Mitigations |
|---|---|---|
| Account takeover | Stolen password | Email verification, MFA mandatory for admins, strong password policy, generic sign-in errors, lockout/backoff, session max age (1 h admin / 12 h user), re-auth for sensitive actions, `revokeRefreshTokens`, inactivity logout, App Check |
| Privilege escalation | User calls admin function or edits own role | Roles only as custom claims set by backend; rules deny all client writes; `guard()` re-checks claim, MFA, and `users/{uid}.status`; denied attempts audited + alerted |
| Forged ESP32 message | Attacker posts fake UID | Per-device HMAC key, strict schema, TLS, unknown-device alerts |
| Replayed ESP32 message | Captured request resent | Signed timestamp (+/-60 s) plus unique nonce stored with atomic create |
| Duplicate-card race | Two users register one card | UID is the document ID; transaction; test with 25 parallel attempts |
| Data leakage between users | Reading another caregiver's patient | Owner-scoped rules and queries; duplicate message hides other owners' names; no notes in logs |
| Stolen/lost device | Reader in wrong hands | Revoke or rotate: key version bump rejects next message |
| API abuse / denial of wallet | Scripted calls | App Check, Firestore rate limiter with exponential lockout, `maxInstances`, budget alerts, 512-byte body cap |
| Tampering with audit trail | Editing logs | Append-only, backend-only writes, no client rule allows write |
| Repudiation | "I didn't do that" | Audit entries with actor, role, target, time |
| Info disclosure on device | Dumping flash | Flash/NVS encryption, secure boot, per-device key (blast radius = one device) |

## Hardening checklist
- [ ] App Check enforced (Firestore, Functions); Play Integrity / App Attest configured
- [ ] MFA enrolled for every admin; bootstrap script run once and service credentials deleted
- [ ] `DEVICE_MASTER_SECRET` set per project; rotated on suspected leak (re-pair all devices)
- [ ] Separate dev/staging/prod; least-privilege IAM for function service accounts (Firestore user + Secret accessor only)
- [ ] API keys restricted; budget alerts; TTL policies enabled
- [ ] Release builds: Hermes + R8/ProGuard minification, no debug flags or logs, Android `FLAG_SECURE`, iOS blur-on-background
- [ ] Tokens only in Keychain/Keystore; Firestore persistence disabled (done in `initSecurity`)
- [ ] Root/jailbreak detection (blocks Admin); optional biometric app lock
- [ ] Certificate pinning only if you add a custom domain: pin two keys (current + backup), rotate by shipping the backup first
- [ ] Deep links: accept only verified App Links/Universal Links, ignore unknown params
- [ ] CI: gitleaks, `npm audit`, emulator tests, pinned dependency versions; pre-commit hook installed
- [ ] Retention: scanSessions purge in 24 h; define patient archive retention; no notes or names in logs

## Incident response
1. **Contain:** Admin app -> suspend user (signs out and disables) / force sign-out / revoke device.
2. **Rotate:** device rotate (new pairing code); if the master secret leaks, set a new `DEVICE_MASTER_SECRET`, redeploy, re-pair all devices.
3. **Investigate:** `auditLogs` and `securityAlerts` (filter by actor/device and time). Export before changing data.
4. **Eradicate:** delete compromised accounts, restore rules/functions from git, force App Check token refresh.
5. **Recover and review:** re-enable accounts after reset + MFA re-enrolment; write a post-mortem and add a regression test.

## Known gaps and decisions to confirm
- Sign-in lockout beyond Firebase Auth's built-in throttling needs Identity Platform blocking functions (not included).
- Multi-factor enrolment UI and re-auth prompt dialogs are stubs; the server enforces both.
- Patient names are readable by admins and owners; "optional identifier/notes" are stored in the patient doc. Avoid medical detail.
- Emulator tests and the app were not executed in this environment (no Firebase CLI/Java/device); only unit tests were run.

## Patient data (conditions, prescriptions)
* **Who reads it:** the registering user and admins only. Rules require the owner constraint on every user query (the app's queries are tested to comply: no denied listeners).
* **Who writes it:** only Cloud Functions. Users register; only admins edit or archive. Inputs are schema-validated and length-limited on the server.
* **Preserved:** edits and archives first copy the old record to `patients/{id}/revisions` (append-only, admin-only). There is no client delete. Enable PITR, delete protection and scheduled backups (see README).
* **Never in logs or alerts:** names, conditions, medicines, notes and request text. The audit log holds actor, action, target ID only (tested).
* **Unique patient ID:** `patientCodes/{code}` is created in the same transaction as the patient, so two patients can never share an ID.
* **Not covered:** application-level field encryption, data-subject requests/consent workflows, and regulatory certification. Get a compliance review before real patient use.
