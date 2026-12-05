'use strict';
// Run with: npm run test:emu  (needs Firebase CLI + Java). Covers rules, privilege escalation,
// duplicate-card concurrency, versioned writes, replay nonce uniqueness.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where } = require('firebase/firestore');
const admin = require('firebase-admin');
const { registerCard, reassignCard } = require('../src/lib/cards');

const PROJECT = 'demo-meditbot'; let env; let db;
test.before(async () => {
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: fs.readFileSync('../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
  if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
  db = admin.firestore();
});
test.after(() => env.cleanup());
test.beforeEach(() => env.clearFirestore());

const ctx = (uid, role, extra = {}) => env.authenticatedContext(uid, { email_verified: true, role, firebase: { sign_in_second_factor: role === 'admin' ? 'totp' : undefined }, ...extra }).firestore();
const seed = () => env.withSecurityRulesDisabled(async (c) => {
  const f = c.firestore();
  for (const [u, r] of [['alice', 'user'], ['bob', 'user'], ['root', 'admin']]) await setDoc(doc(f, `users/${u}`), { role: r, status: 'active' });
  await setDoc(doc(f, 'patients/p1'), { ownerUserId: 'alice', name: 'A', archived: false, version: 1 });
  await setDoc(doc(f, 'patients/p2'), { ownerUserId: 'bob', name: 'B', archived: false, version: 1 });
  await setDoc(doc(f, 'cardRegistrations/04A32B1C'), { ownerUserId: 'alice', patientId: 'p1', status: 'active', version: 1 });
  await setDoc(doc(f, 'auditLogs/x'), { type: 't' });
  await setDoc(doc(f, 'devices/d1'), { assignedUserIds: ['alice'], status: 'active' });
});

test('rules: user reads only own patients; cannot read others', async () => {
  await seed(); const a = ctx('alice', 'user');
  await assertSucceeds(getDoc(doc(a, 'patients/p1')));
  await assertFails(getDoc(doc(a, 'patients/p2')));
  await assertFails(getDocs(collection(a, 'patients'))); // unscoped list denied
  await assertSucceeds(getDocs(query(collection(a, 'patients'), where('ownerUserId', '==', 'alice'))));
});
test('rules: clients can never write anywhere (role, owner, audit, cards, devices)', async () => {
  await seed(); const a = ctx('alice', 'user'); const ad = ctx('root', 'admin');
  for (const c of [a, ad]) {
    await assertFails(setDoc(doc(c, 'users/alice'), { role: 'admin' }));
    await assertFails(updateDoc(doc(c, 'patients/p1'), { ownerUserId: 'alice2' }));
    await assertFails(setDoc(doc(c, 'cardRegistrations/NEWCARD01'), { status: 'active' }));
    await assertFails(setDoc(doc(c, 'auditLogs/y'), { type: 'forged' }));
    await assertFails(deleteDoc(doc(c, 'auditLogs/x')));
    await assertFails(updateDoc(doc(c, 'devices/d1'), { assignedUserIds: ['alice'] }));
  }
});
test('rules: audit/alerts/config admin-only; admin needs MFA + verified email', async () => {
  await seed();
  await assertFails(getDoc(doc(ctx('alice', 'user'), 'auditLogs/x')));
  await assertSucceeds(getDoc(doc(ctx('root', 'admin'), 'auditLogs/x')));
  const noMfa = env.authenticatedContext('root', { email_verified: true, role: 'admin' }).firestore();
  await assertFails(getDoc(doc(noMfa, 'auditLogs/x')));
  const unverified = env.authenticatedContext('root', { email_verified: false, role: 'admin', firebase: { sign_in_second_factor: 'totp' } }).firestore();
  await assertFails(getDoc(doc(unverified, 'patients/p1')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'patients/p1')));
});
test('rules: suspended user is cut off immediately even with a still-valid token', async () => {
  await seed(); const a = ctx('alice', 'user'); await assertSucceeds(getDoc(doc(a, 'patients/p1')));
  await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'users/alice'), { status: 'suspended' }));
  await assertFails(getDoc(doc(a, 'patients/p1')));
});
test('rules: demoted admin loses admin reads immediately despite a stale admin token', async () => {
  await seed(); const ad = ctx('root', 'admin'); await assertSucceeds(getDoc(doc(ad, 'auditLogs/x')));
  await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'users/root'), { role: 'user' }));
  await assertFails(getDoc(doc(ad, 'auditLogs/x')));
});
test('rules: pending / suspended accounts (role none) read nothing; devices scoped to assigned users', async () => {
  await seed();
  await assertFails(getDoc(doc(ctx('alice', 'none'), 'patients/p1')));
  await assertSucceeds(getDoc(doc(ctx('alice', 'user'), 'devices/d1')));
  await assertFails(getDoc(doc(ctx('bob', 'user'), 'devices/d1')));
});
test('concurrency: 25 simultaneous registrations of one card -> exactly one winner', async () => {
  await env.withSecurityRulesDisabled(async (c) => {
    const f = c.firestore();
    await setDoc(doc(f, 'patients/p1'), { ownerUserId: 'alice', name: 'A', archived: false });
    await setDoc(doc(f, 'patients/p9'), { ownerUserId: 'alice', name: 'Z', archived: false });
  });
  const variants = ['04:A3:2B:1C', '04a32b1c', '04-A3-2B-1C', ' 04A32B1C '];
  const r = await Promise.allSettled(Array.from({ length: 25 }, (_, i) =>
    registerCard(db, { rawUid: variants[i % 4], patientId: i % 2 ? 'p1' : 'p9', actor: { uid: 'alice', role: 'user' }, requireApproval: false })));
  assert.strictEqual(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.ok(r.filter((x) => x.status === 'rejected').every((x) => x.reason.code === 'already-exists'));
});
test('duplicate hides other owner\'s patient name', async () => {
  await env.withSecurityRulesDisabled(async (c) => {
    const f = c.firestore();
    await setDoc(doc(f, 'patients/p1'), { ownerUserId: 'alice', name: 'Secret Name', archived: false });
    await setDoc(doc(f, 'patients/p2'), { ownerUserId: 'bob', name: 'B', archived: false });
  });
  await registerCard(db, { rawUid: '04A32B1C', patientId: 'p1', actor: { uid: 'alice', role: 'user' }, requireApproval: false });
  await assert.rejects(registerCard(db, { rawUid: '04a32b1c', patientId: 'p2', actor: { uid: 'bob', role: 'user' }, requireApproval: false }),
    (e) => e.code === 'already-exists' && e.details.existingPatientName === null);
  await assert.rejects(registerCard(db, { rawUid: '04a32b1c', patientId: 'p2', actor: { uid: 'root', role: 'admin' }, requireApproval: false }),
    (e) => e.details.existingPatientName === 'Secret Name');
});
test('user cannot register a card to someone else\'s patient; approval flow reserves UID', async () => {
  await seed();
  await assert.rejects(registerCard(db, { rawUid: '0AAAAAAA', patientId: 'p2', actor: { uid: 'alice', role: 'user' }, requireApproval: false }), (e) => e.code === 'permission-denied');
  const out = await registerCard(db, { rawUid: '0AAAAAAA', patientId: 'p1', actor: { uid: 'alice', role: 'user' }, requireApproval: true });
  assert.strictEqual(out.status, 'pending');
  await assert.rejects(registerCard(db, { rawUid: '0AAAAAAA', patientId: 'p1', actor: { uid: 'alice', role: 'user' }, requireApproval: true }), (e) => e.code === 'already-exists');
});
test('stale version on reassign is refused, never silently overwritten', async () => {
  await seed();
  await assert.rejects(reassignCard(db, { uid: '04A32B1C', newPatientId: 'p1', expectedVersion: 99, actor: { uid: 'alice', role: 'user' }, requireApproval: false }), (e) => e.code === 'aborted');
});
test('replay: nonce document can be created only once', async () => {
  const ref = db.doc('deviceNonces/dev_1_aabbccddeeff0011');
  await ref.create({ ok: 1 });
  await assert.rejects(ref.create({ ok: 1 }));
});

const P = require('../src/lib/patient');
test('rules: service requests and revisions are scoped (owner/requester or admin)', async () => {
  await seed();
  await env.withSecurityRulesDisabled(async (c) => {
    const f = c.firestore();
    await setDoc(doc(f, 'serviceRequests/r1'), { requestedBy: 'alice', patientId: 'p1', status: 'pending' });
    await setDoc(doc(f, 'patients/p1/revisions/v1'), { name: 'old' });
  });
  await assertSucceeds(getDoc(doc(ctx('alice', 'user'), 'serviceRequests/r1')));
  await assertFails(getDoc(doc(ctx('bob', 'user'), 'serviceRequests/r1')));
  await assertSucceeds(getDoc(doc(ctx('root', 'admin'), 'serviceRequests/r1')));
  await assertFails(getDoc(doc(ctx('alice', 'user'), 'patients/p1/revisions/v1')));      // history is admin-only
  await assertSucceeds(getDoc(doc(ctx('root', 'admin'), 'patients/p1/revisions/v1')));
  await assertFails(setDoc(doc(ctx('root', 'admin'), 'serviceRequests/r2'), { status: 'approved' }));
});
test('patient ID collision is retried; update keeps the previous version as history', async () => {
  await db.doc('patientCodes/MB-AAAA-AAAA').set({ patientId: 'x' });
  const codes = ['MB-AAAA-AAAA', 'MB-BBBB-BBBB']; let i = 0;
  const out = await P.createPatient(db, { actorUid: 'u', ownerUserId: 'alice', fields: { name: 'T', nameLower: 't', condition: '', medications: [], notes: '' }, codeGen: () => codes[i++] });
  assert.strictEqual(out.code, 'MB-BBBB-BBBB');
  await P.updatePatient(db, { patientId: out.id, expectedVersion: 1, actorUid: 'root', fields: { name: 'T2', nameLower: 't2', condition: 'c', medications: [], notes: '' } });
  const rev = await db.doc(`patients/${out.id}/revisions/v1`).get(); assert.strictEqual(rev.data().name, 'T');
  await assert.rejects(P.updatePatient(db, { patientId: out.id, expectedVersion: 1, actorUid: 'root', fields: {} }), (e) => e.code === 'aborted');
});
test('an account can own only one patient profile, including concurrent creation attempts', async () => {
  const fields = { name: 'Alice', nameLower: 'alice', condition: '', medications: [], notes: '' };
  const attempts = await Promise.allSettled([
    P.createPatient(db, { actorUid: 'alice', ownerUserId: 'alice', fields, uniqueOwner: true }),
    P.createPatient(db, { actorUid: 'alice', ownerUserId: 'alice', fields, uniqueOwner: true }),
  ]);
  assert.strictEqual(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  const failed = attempts.find((x) => x.status === 'rejected'); assert.strictEqual(failed.reason.code, 'already-exists');
  const first = attempts.find((x) => x.status === 'fulfilled').value;
  const profile = await db.doc('patientProfiles/alice').get();
  assert.strictEqual(profile.data().patientId, first.id);
  const owned = await db.collection('patients').where('ownerUserId', '==', 'alice').get();
  assert.strictEqual(owned.size, 1);
});
test('profile creation detects existing patient records without a profile pointer', async () => {
  await db.doc('patients/legacy').set({ ownerUserId: 'alice', name: 'Legacy' });
  await assert.rejects(P.createPatient(db, { actorUid: 'alice', ownerUserId: 'alice', fields: { name: 'Alice', nameLower: 'alice', condition: '', medications: [], notes: '' }, uniqueOwner: true }), (e) => e.code === 'already-exists');
});
