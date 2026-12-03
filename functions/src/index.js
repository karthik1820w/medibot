'use strict';
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { z } = require('zod');
const { normalizeUid } = require('./lib/uid');
const H = require('./lib/hmac');
const { hit } = require('./lib/ratelimit');
const { audit, alert } = require('./lib/audit');
const { registerCard, reassignCard } = require('./lib/cards');
const { accountProblem } = require('./lib/access');
const P = require('./lib/patient');

initializeApp();
const db = getFirestore();
const DEVICE_MASTER = defineSecret('DEVICE_MASTER_SECRET'); // firebase functions:secrets:set
const OPTS = { region: 'europe-west1', enforceAppCheck: true, maxInstances: 20, secrets: [DEVICE_MASTER] };
const REQUIRE_APPROVAL = true; // move to config/system when you add the settings screen

// ---------- guard: every privileged callable passes through here ----------
async function guard(req, { admin = false, recent = false, limit = { n: 60, win: 60 }, name }) {
  const a = req.auth;
  if (!a) throw new HttpsError('unauthenticated', 'Sign in required.');
  const t = a.token;
  if (!t.email_verified) throw new HttpsError('permission-denied', 'Verify your email first.');
  const role = t.role;
  if (role !== 'user' && role !== 'admin') throw new HttpsError('permission-denied', 'Access not approved.');
  if (role === 'admin' && !t.firebase?.sign_in_second_factor) throw new HttpsError('permission-denied', 'MFA required.');
  if (admin && role !== 'admin') {
    await audit(db, { type: 'privilege_denied', actorUid: a.uid, actorRole: role, meta: { fn: name } });
    await safeAlert({ kind: 'privilege_escalation_attempt', severity: 'high', actorUid: a.uid, detail: name });
    throw new HttpsError('permission-denied', 'Admins only.');
  }
  const age = Date.now() / 1000 - t.auth_time;
  if (age > (role === 'admin' ? 3600 : 43200)) throw new HttpsError('failed-precondition', 'reauth-required');
  if (recent && age > 300) throw new HttpsError('failed-precondition', 'reauth-required');
  const u = await db.doc(`users/${a.uid}`).get();
  const prob = accountProblem(role, u.exists ? u.data() : null);   // live role/status beats the (up to 1 h old) token
  if (prob === 'stale-role') throw new HttpsError('failed-precondition', 'reauth-required');
  if (prob) throw new HttpsError('permission-denied', 'Account not active.');
  await hit(db, `u:${a.uid}:${name}`, { limit: limit.n, windowSec: limit.win });
  return { uid: a.uid, role };
}
// Alerts are de-duplicated (max 5 per kind+subject per minute) so an attacker cannot flood the feed or the bill.
const safeAlert = async (a) => { try { await hit(db, `alert:${a.kind}:${a.deviceId || a.actorUid || '-'}`, { limit: 5, windowSec: 60 }); await safeAlert(a); } catch (_) { /* never fail a request because of alerting */ } };
const parse = (schema, data) => {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpsError('invalid-argument', 'Invalid input.');
  return r.data;
};
const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

// ---------- profiles & access (admin) ----------
exports.ensureProfile = onCall(OPTS, async (req) => {
  if (!req.auth || !req.auth.token.email_verified) throw new HttpsError('unauthenticated', 'Verify your email first.');
  await hit(db, `u:${req.auth.uid}:ensureProfile`, { limit: 10, windowSec: 600 });
  const ref = db.doc(`users/${req.auth.uid}`);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) tx.set(ref, { email: req.auth.token.email, role: 'none', status: 'pending', createdAt: FieldValue.serverTimestamp(), version: 1 });
  });
  return { ok: true }; // no access until an admin approves
});

exports.setUserAccess = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, recent: true, name: 'setUserAccess' });
  const d = parse(z.object({ targetUid: id.or(z.string().length(28)), role: z.enum(['none', 'user', 'admin']), status: z.enum(['active', 'suspended', 'pending']) }), req.data);
  if (d.targetUid === me.uid) throw new HttpsError('failed-precondition', 'You cannot change your own access.');
  const auth = getAuth();
  const prevRole = (await db.doc(`users/${d.targetUid}`).get()).data()?.role ?? 'none'; const rank = { none: 0, user: 1, admin: 2 };
  await auth.setCustomUserClaims(d.targetUid, { role: d.status === 'active' ? d.role : 'none' }); // only backend sets claims
  await auth.updateUser(d.targetUid, { disabled: d.status === 'suspended' });
  if (d.status !== 'active' || rank[d.role] < rank[prevRole]) await auth.revokeRefreshTokens(d.targetUid); // suspend or demote: end old sessions
  await db.doc(`users/${d.targetUid}`).set({ role: d.role, status: d.status, updatedBy: me.uid, updatedAt: FieldValue.serverTimestamp(), version: FieldValue.increment(1) }, { merge: true });
  await audit(db, { type: 'role_change', actorUid: me.uid, actorRole: 'admin', targetType: 'user', targetId: d.targetUid, meta: { role: d.role, status: d.status } });
  return { ok: true };
});

exports.forceSignOut = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, recent: true, name: 'forceSignOut' });
  const { targetUid } = parse(z.object({ targetUid: z.string().min(1).max(128) }), req.data);
  await getAuth().revokeRefreshTokens(targetUid);
  await audit(db, { type: 'force_signout', actorUid: me.uid, actorRole: 'admin', targetType: 'user', targetId: targetUid });
  return { ok: true };
});

exports.deleteUser = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, recent: true, name: 'deleteUser' });
  const d = parse(z.object({ targetUid: z.string().min(1).max(128), confirm: z.literal(true) }), req.data);
  if (d.targetUid === me.uid) throw new HttpsError('failed-precondition', 'You cannot delete yourself.');
  await getAuth().deleteUser(d.targetUid);
  await db.doc(`users/${d.targetUid}`).set({ status: 'deleted', role: 'none', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await audit(db, { type: 'user_deleted', actorUid: me.uid, actorRole: 'admin', targetType: 'user', targetId: d.targetUid });
  return { ok: true };
});

// ---------- patients (versioned writes, full history kept) ----------
const savePatientSchema = z.object({
  patientId: id.optional(), expectedVersion: z.number().int().min(1).optional(),
  ownerUserId: z.string().min(1).max(128).optional(), ...P.fieldShape,
}).strict();

// Users REGISTER patients (they own them). Only admins can edit or archive afterwards; users ask via a service request.
exports.savePatient = onCall(OPTS, async (req) => {
  const me = await guard(req, { name: 'savePatient' });
  const d = parse(savePatientSchema, req.data);
  const fields = P.toStoredFields(d);
  if (!d.patientId) {
    if (me.role !== 'admin') {
      const existing = await db.collection('patients').where('ownerUserId', '==', me.uid).limit(1).get();
      if (!existing.empty) throw new HttpsError('already-exists', 'A profile already exists for this account.');
    }
    let owner = me.uid;
    if (d.ownerUserId && d.ownerUserId !== me.uid) {
      if (me.role !== 'admin') throw new HttpsError('permission-denied', 'Not allowed.');
      const o = await db.doc(`users/${d.ownerUserId}`).get();
      if (!o.exists || o.data().status !== 'active') throw new HttpsError('failed-precondition', 'Target user is not active.');
      owner = d.ownerUserId;
    }
    const out = await P.createPatient(db, { actorUid: me.uid, ownerUserId: owner, fields });
    await audit(db, { type: 'patient_created', actorUid: me.uid, actorRole: me.role, targetType: 'patient', targetId: out.id });
    return { patientId: out.id, patientCode: out.code, version: 1 };
  }
  if (!d.expectedVersion) throw new HttpsError('invalid-argument', 'Invalid input.');
  if (me.role !== 'admin') {
    const patient = await db.doc(`patients/${d.patientId}`).get();
    if (!patient.exists || patient.data().ownerUserId !== me.uid) throw new HttpsError('not-found', 'Profile not found.');
  }
  const version = await P.updatePatient(db, { patientId: d.patientId, expectedVersion: d.expectedVersion, actorUid: me.uid, fields });
  await audit(db, { type: 'patient_updated', actorUid: me.uid, actorRole: me.role, targetType: 'patient', targetId: d.patientId });
  return { patientId: d.patientId, version };
});

exports.archivePatient = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, name: 'archivePatient' });
  const d = parse(z.object({ patientId: id, expectedVersion: z.number().int().min(1) }), req.data);
  await P.updatePatient(db, { patientId: d.patientId, expectedVersion: d.expectedVersion, actorUid: me.uid, archive: true });
  await audit(db, { type: 'patient_archived', actorUid: me.uid, actorRole: 'admin', targetType: 'patient', targetId: d.patientId });
  return { ok: true };
});

// ---------- service requests (user asks, admin decides) ----------
exports.createServiceRequest = onCall(OPTS, async (req) => {
  const me = await guard(req, { name: 'createServiceRequest', limit: { n: 10, win: 60 } });
  const d = parse(z.object({ patientId: id, category: z.enum(P.CATEGORIES), message: z.string().trim().min(1).max(500) }).strict(), req.data);
  const pat = await db.doc(`patients/${d.patientId}`).get();
  if (!pat.exists || pat.data().archived || (me.role !== 'admin' && pat.data().ownerUserId !== me.uid)) throw new HttpsError('not-found', 'Patient not found.');
  const ref = db.collection('serviceRequests').doc();
  await ref.set({ patientId: d.patientId, ownerUserId: pat.data().ownerUserId, requestedBy: me.uid, category: d.category, message: d.message,
    status: 'pending', version: 1, createdAt: FieldValue.serverTimestamp() });
  await audit(db, { type: 'service_request_created', actorUid: me.uid, actorRole: me.role, targetType: 'serviceRequest', targetId: ref.id, meta: { category: d.category } });
  return { requestId: ref.id };
});

exports.decideServiceRequest = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, name: 'decideServiceRequest' });
  const d = parse(z.object({ requestId: id, decision: z.enum(['approved', 'rejected']), note: z.string().trim().max(200).optional() }).strict(), req.data);
  const ref = db.doc(`serviceRequests/${d.requestId}`);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Request not found.');
    if (s.data().status !== 'pending') throw new HttpsError('failed-precondition', 'Already decided.');
    tx.update(ref, { status: d.decision, note: d.note ?? null, decidedBy: me.uid, decidedAt: FieldValue.serverTimestamp(), version: s.data().version + 1 });
  });
  await audit(db, { type: 'service_request_decided', actorUid: me.uid, actorRole: 'admin', targetType: 'serviceRequest', targetId: d.requestId, meta: { decision: d.decision } });
  return { ok: true };
});

exports.reassignPatientOwner = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, recent: true, name: 'reassignPatientOwner' });
  const d = parse(z.object({ patientId: id, newOwnerUserId: z.string().min(1).max(128), expectedVersion: z.number().int().min(1) }), req.data);
  const owner = await db.doc(`users/${d.newOwnerUserId}`).get();
  if (!owner.exists || owner.data().status !== 'active') throw new HttpsError('failed-precondition', 'Target user is not active.');
  const ref = db.doc(`patients/${d.patientId}`);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Patient not found.');
    if (s.data().version !== d.expectedVersion) throw new HttpsError('aborted', 'This record changed. Review and retry.');
    P.snapshotRevision(tx, ref, s.data(), me.uid);
    tx.update(ref, { ownerUserId: d.newOwnerUserId, version: s.data().version + 1, updatedBy: me.uid, updatedAt: FieldValue.serverTimestamp() });
  });
  // cards follow their patient (done in batches; fine for caregiver-scale data)
  const cards = await db.collection('cardRegistrations').where('patientId', '==', d.patientId).get();
  const b = db.batch(); cards.forEach((c) => b.update(c.ref, { ownerUserId: d.newOwnerUserId, version: FieldValue.increment(1) })); await b.commit();
  await audit(db, { type: 'patient_owner_changed', actorUid: me.uid, actorRole: 'admin', targetType: 'patient', targetId: d.patientId, meta: { to: d.newOwnerUserId } });
  return { ok: true };
});

// ---------- scan flow ----------
exports.startScanSession = onCall(OPTS, async (req) => {
  const me = await guard(req, { name: 'startScanSession', limit: { n: 15, win: 60 } });
  const d = parse(z.object({ patientId: id, deviceId: id }), req.data);
  const [pat, dev] = await Promise.all([db.doc(`patients/${d.patientId}`).get(), db.doc(`devices/${d.deviceId}`).get()]);
  if (!pat.exists || pat.data().archived || (me.role !== 'admin' && pat.data().ownerUserId !== me.uid)) throw new HttpsError('not-found', 'Patient not found.');
  if (!dev.exists || dev.data().status !== 'active' || (me.role !== 'admin' && !dev.data().assignedUserIds.includes(me.uid))) throw new HttpsError('not-found', 'Device unavailable.');
  if (Date.now() - (dev.data().lastSeenAt?.toMillis() ?? 0) > 90_000) throw new HttpsError('unavailable', 'device-offline');
  // one waiting scan per reader: a new session supersedes older ones so a UID can never be delivered to the wrong user
  const old = await db.collection('scanSessions').where('deviceId', '==', d.deviceId).where('status', '==', 'waiting').get();
  const sb = db.batch(); old.forEach((x) => sb.update(x.ref, { status: 'superseded' })); await sb.commit();
  const ref = db.collection('scanSessions').doc();
  await ref.set({ ownerUserId: pat.data().ownerUserId, requestedBy: me.uid, patientId: d.patientId, deviceId: d.deviceId, status: 'waiting',
    createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 60_000), purgeAt: Timestamp.fromMillis(Date.now() + 86_400_000) });
  return { sessionId: ref.id };
});

exports.confirmCardRegistration = onCall(OPTS, async (req) => {
  const me = await guard(req, { name: 'confirmCardRegistration', limit: { n: 20, win: 60 } });
  const d = parse(z.object({ sessionId: id }), req.data);
  const sRef = db.doc(`scanSessions/${d.sessionId}`);
  const s = await sRef.get();
  if (!s.exists || s.data().requestedBy !== me.uid && me.role !== 'admin') throw new HttpsError('not-found', 'Session not found.');
  const sd = s.data();
  if (sd.status !== 'uid_received' || sd.expiresAt.toMillis() < Date.now()) throw new HttpsError('failed-precondition', 'Scan expired. Scan again.');
  try {
    const out = await registerCard(db, { rawUid: sd.uid, patientId: sd.patientId, actor: me, requireApproval: REQUIRE_APPROVAL });
    await sRef.update({ status: 'confirmed', result: out.status });
    await audit(db, { type: 'card_registered', actorUid: me.uid, actorRole: me.role, targetType: 'card', targetId: out.uid, meta: { status: out.status } });
    return out;
  } catch (e) {
    await sRef.update({ status: e.code === 'already-exists' ? 'duplicate' : 'failed' });
    throw e;
  }
});

exports.deactivateCard = onCall(OPTS, async (req) => {
  const me = await guard(req, { name: 'deactivateCard' });
  const d = parse(z.object({ uid: z.string().max(40), expectedVersion: z.number().int().min(1), confirm: z.literal(true) }), req.data);
  const uid = normalizeUid(d.uid); if (!uid) throw new HttpsError('invalid-argument', 'Invalid input.');
  const ref = db.doc(`cardRegistrations/${uid}`);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Card not found.');
    if (me.role !== 'admin' && s.data().ownerUserId !== me.uid) throw new HttpsError('permission-denied', 'Not allowed.');
    if (s.data().version !== d.expectedVersion) throw new HttpsError('aborted', 'This record changed. Review and retry.');
    tx.update(ref, { status: 'inactive', version: s.data().version + 1, updatedBy: me.uid, updatedAt: FieldValue.serverTimestamp() });
  });
  await audit(db, { type: 'card_deactivated', actorUid: me.uid, actorRole: me.role, targetType: 'card', targetId: uid });
  return { ok: true };
});

exports.reassignCardFn = onCall(OPTS, async (req) => {
  const me = await guard(req, { name: 'reassignCard', recent: true });
  const d = parse(z.object({ uid: z.string().max(40), newPatientId: id, expectedVersion: z.number().int().min(1), confirm: z.literal(true) }), req.data);
  const uid = normalizeUid(d.uid); if (!uid) throw new HttpsError('invalid-argument', 'Invalid input.');
  const out = await reassignCard(db, { uid, newPatientId: d.newPatientId, expectedVersion: d.expectedVersion, actor: me, requireApproval: REQUIRE_APPROVAL });
  await audit(db, { type: 'card_reassign', actorUid: me.uid, actorRole: me.role, targetType: 'card', targetId: uid, meta: { status: out.status } });
  return out;
});

exports.decideApproval = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, recent: true, name: 'decideApproval' });
  const d = parse(z.object({ approvalId: id, decision: z.enum(['approved', 'rejected']) }), req.data);
  const aRef = db.doc(`approvalRequests/${d.approvalId}`);
  await db.runTransaction(async (tx) => {
    const a = await tx.get(aRef);
    if (!a.exists || a.data().status !== 'pending') throw new HttpsError('failed-precondition', 'Already decided.');
    const r = a.data(); const cRef = db.doc(`cardRegistrations/${r.uid}`);
    const c = await tx.get(cRef);
    if (!c.exists) throw new HttpsError('not-found', 'Card not found.');
    let pat = null;
    if (r.type === 'reassign' && d.decision === 'approved') {
      if (c.data().version !== r.baseVersion) throw new HttpsError('aborted', 'Card changed since the request. Ask for a new one.');
      pat = await tx.get(db.doc(`patients/${r.patientId}`));
    }
    const upd = { updatedBy: me.uid, updatedAt: FieldValue.serverTimestamp(), version: c.data().version + 1 };
    if (r.type === 'register') tx.update(cRef, { ...upd, status: d.decision === 'approved' ? 'active' : 'rejected' });
    else if (pat) tx.update(cRef, { ...upd, patientId: r.patientId, ownerUserId: pat.data().ownerUserId });
    tx.update(aRef, { status: d.decision, decidedBy: me.uid, decidedAt: FieldValue.serverTimestamp(), version: FieldValue.increment(1) });
  });
  await audit(db, { type: 'approval_decided', actorUid: me.uid, actorRole: 'admin', targetType: 'approval', targetId: d.approvalId, meta: { decision: d.decision } });
  return { ok: true };
});

// ---------- device management (admin) ----------
exports.createPairingCode = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, recent: true, name: 'createPairingCode' });
  const d = parse(z.object({ name: z.string().trim().min(1).max(40).optional(), deviceId: id.optional(), assignedUserIds: z.array(z.string().max(128)).max(50).default([]) }), req.data);
  const code = H.randomCode();
  await db.doc(`pairingCodes/${H.sha256(code)}`).set({ name: d.name ?? null, deviceId: d.deviceId ?? null, assignedUserIds: d.assignedUserIds,
    createdBy: me.uid, expiresAt: Timestamp.fromMillis(Date.now() + 600_000), used: false });
  await audit(db, { type: 'pairing_code_created', actorUid: me.uid, actorRole: 'admin', targetId: d.deviceId ?? null });
  return { code, expiresInSec: 600 }; // shown once; only its hash is stored
});

exports.revokeDevice = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, recent: true, name: 'revokeDevice' });
  const d = parse(z.object({ deviceId: id, confirm: z.literal(true), rotate: z.boolean().default(false) }), req.data);
  const ref = db.doc(`devices/${d.deviceId}`);
  await ref.update({ status: d.rotate ? 'rekey_required' : 'revoked', keyVersion: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }); // old key dead on next message
  await audit(db, { type: d.rotate ? 'device_rotated' : 'device_revoked', actorUid: me.uid, actorRole: 'admin', targetType: 'device', targetId: d.deviceId });
  if (d.rotate) { // issue a re-pair code bound to the same deviceId
    const code = H.randomCode();
    await db.doc(`pairingCodes/${H.sha256(code)}`).set({ deviceId: d.deviceId, assignedUserIds: null, createdBy: me.uid, expiresAt: Timestamp.fromMillis(Date.now() + 600_000), used: false });
    return { code };
  }
  return { ok: true };
});

exports.updateDevice = onCall(OPTS, async (req) => {
  const me = await guard(req, { admin: true, name: 'updateDevice' });
  const d = parse(z.object({ deviceId: id, name: z.string().trim().min(1).max(40), assignedUserIds: z.array(z.string().max(128)).max(50) }), req.data);
  await db.doc(`devices/${d.deviceId}`).update({ name: d.name, assignedUserIds: d.assignedUserIds });
  await audit(db, { type: 'device_updated', actorUid: me.uid, actorRole: 'admin', targetType: 'device', targetId: d.deviceId });
  return { ok: true };
});

// ---------- device HTTP endpoints (no App Check possible on ESP32; HMAC instead) ----------
const reject = (res, code) => res.status(code).json({ ok: false });

exports.devicePair = onRequest({ region: OPTS.region, secrets: [DEVICE_MASTER], maxInstances: 5 }, async (req, res) => {
  if (req.method !== 'POST') return reject(res, 405);
  try {
    await hit(db, `ip:${req.ip}:pair`, { limit: 5, windowSec: 600 });
    const body = z.object({ code: z.string().length(10).regex(/^[0-9A-F]+$/), hw: z.string().max(32).optional() }).parse(req.body);
    const cRef = db.doc(`pairingCodes/${H.sha256(body.code)}`);
    const out = await db.runTransaction(async (tx) => {
      const c = await tx.get(cRef);
      if (!c.exists || c.data().used || c.data().expiresAt.toMillis() < Date.now()) return null;
      tx.update(cRef, { used: true }); // single use
      const cd = c.data();
      const deviceId = cd.deviceId ?? `dev_${require('node:crypto').randomBytes(8).toString('hex')}`;
      const dRef = db.doc(`devices/${deviceId}`); const ds = await tx.get(dRef);
      const keyVersion = ds.exists ? ds.data().keyVersion : 1;
      if (ds.exists) tx.update(dRef, { status: 'active', pairedAt: FieldValue.serverTimestamp() });
      else tx.set(dRef, { name: cd.name ?? deviceId, status: 'active', keyVersion, assignedUserIds: cd.assignedUserIds ?? [], lastSeenAt: null, pairedBy: cd.createdBy, pairedAt: FieldValue.serverTimestamp() });
      return { deviceId, keyVersion };
    });
    if (!out) { await safeAlert({ kind: 'bad_pairing_code', detail: `ip=${req.ip}` }); return reject(res, 403); }
    await audit(db, { type: 'device_paired', targetType: 'device', targetId: out.deviceId });
    const key = H.deriveDeviceKey(DEVICE_MASTER.value(), out.deviceId, out.keyVersion).toString('hex');
    return res.json({ ok: true, deviceId: out.deviceId, keyVersion: out.keyVersion, key }); // key shown once
  } catch (e) { return reject(res, e.code === 'resource-exhausted' ? 429 : 400); }
});

const msgSchema = z.object({ deviceId: id, type: z.enum(['heartbeat', 'uid_scan']), uid: z.string().max(40).optional(), fw: z.string().max(20).optional(), rssi: z.number().int().min(-120).max(0).optional() }).strict();

exports.deviceIngest = onRequest({ region: OPTS.region, secrets: [DEVICE_MASTER], maxInstances: 20 }, async (req, res) => {
  if (req.method !== 'POST') return reject(res, 405);
  const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
  const ts = parseInt(req.get('x-ts'), 10), nonce = req.get('x-nonce') || '', sig = req.get('x-sig') || '';
  try {
    await hit(db, `ip:${req.ip}:ingest`, { limit: 120, windowSec: 60 });
    if (raw.length > 512 || !/^[0-9a-f]{16,32}$/.test(nonce)) return reject(res, 400);
    const parsed = msgSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return reject(res, 400);
    const m = parsed.data;
    await hit(db, `dev:${m.deviceId}`, { limit: 30, windowSec: 60 });
    const dRef = db.doc(`devices/${m.deviceId}`); const ds = await dRef.get();
    if (!ds.exists) { await safeAlert({ kind: 'unknown_device', deviceId: m.deviceId, severity: 'high' }); return reject(res, 401); }
    const dev = ds.data();
    if (dev.status !== 'active') { await safeAlert({ kind: 'revoked_device_attempt', deviceId: m.deviceId, severity: 'high' }); return reject(res, 401); }
    const key = H.deriveDeviceKey(DEVICE_MASTER.value(), m.deviceId, dev.keyVersion);
    if (!H.verify(key, req.get('x-ts'), nonce, raw, sig)) { await safeAlert({ kind: 'bad_signature', deviceId: m.deviceId, severity: 'high' }); return reject(res, 401); }
    if (!H.isFresh(ts)) { await safeAlert({ kind: 'stale_message', deviceId: m.deviceId }); return reject(res, 401); }
    try { await db.doc(`deviceNonces/${m.deviceId}_${nonce}`).create({ expiresAt: Timestamp.fromMillis(Date.now() + 300_000) }); }
    catch { await safeAlert({ kind: 'replay_detected', deviceId: m.deviceId, severity: 'high' }); return reject(res, 409); }

    await dRef.update({ lastSeenAt: FieldValue.serverTimestamp(), fw: m.fw ?? dev.fw ?? null, rssi: m.rssi ?? null });
    if (m.type === 'uid_scan') {
      const uid = normalizeUid(m.uid); if (!uid) return reject(res, 400);
      const q = await db.collection('scanSessions').where('deviceId', '==', m.deviceId).where('status', '==', 'waiting').orderBy('createdAt', 'desc').limit(1).get();
      const s = q.docs[0];
      if (!s || s.data().expiresAt.toMillis() < Date.now()) return res.json({ ok: true, accepted: false }); // no one is waiting
      const existing = await db.doc(`cardRegistrations/${uid}`).get();
      await s.ref.update({ status: 'uid_received', uid, alreadyRegistered: existing.exists && ['active', 'pending'].includes(existing.data().status), receivedAt: FieldValue.serverTimestamp() });
    }
    return res.json({ ok: true, accepted: true });
  } catch (e) { return reject(res, e.code === 'resource-exhausted' ? 429 : 400); }
});
