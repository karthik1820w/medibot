#!/usr/bin/env node
'use strict';
// ONE-TIME first-admin bootstrap. Run from a trusted machine, never from the app.
//   gcloud auth application-default login   (or GOOGLE_APPLICATION_CREDENTIALS from a short-lived key you delete afterwards)
//   node scripts/bootstrap-admin.js <projectId> <email>
// Refuses to run if an admin already exists. The user must already have signed up and verified their email;
// they then enrol MFA on first sign-in (the app blocks admin access until MFA is enrolled).
const { initializeApp } = require('../functions/node_modules/firebase-admin/app');
const { getAuth } = require('../functions/node_modules/firebase-admin/auth');
const { getFirestore, FieldValue } = require('../functions/node_modules/firebase-admin/firestore');
(async () => {
  const [projectId, email] = process.argv.slice(2);
  if (!projectId || !email) { console.error('usage: bootstrap-admin.js <projectId> <email>'); process.exit(1); }
  initializeApp({ projectId }); const auth = getAuth(), db = getFirestore();
  const existing = await db.collection('users').where('role', '==', 'admin').limit(1).get();
  if (!existing.empty) { console.error('An admin already exists. Use the Admin app.'); process.exit(2); }
  const u = await auth.getUserByEmail(email);
  if (!u.emailVerified) { console.error('Email not verified yet.'); process.exit(3); }
  await auth.setCustomUserClaims(u.uid, { role: 'admin' });
  await db.doc(`users/${u.uid}`).set({ email, role: 'admin', status: 'active', createdAt: FieldValue.serverTimestamp(), version: 1 }, { merge: true });
  await db.collection('auditLogs').add({ type: 'bootstrap_admin', actorUid: null, targetId: u.uid, outcome: 'ok', meta: {}, at: FieldValue.serverTimestamp() });
  console.log('Admin set for', u.uid);
})().catch((e) => { console.error(e.message); process.exit(1); });
