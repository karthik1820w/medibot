'use strict';
const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const { normalizeUid } = require('./uid');

const TAKEN = ['active', 'pending'];

// Atomic registration. The normalized UID is the document ID, so simultaneous attempts
// contend on one document and the transaction guarantees a single winner.
async function registerCard(db, { rawUid, patientId, actor, requireApproval }) {
  const uid = normalizeUid(rawUid);
  if (!uid) throw new HttpsError('invalid-argument', 'Invalid card UID.');
  const regRef = db.doc(`cardRegistrations/${uid}`);
  const patRef = db.doc(`patients/${patientId}`);

  return db.runTransaction(async (tx) => {
    const [reg, pat] = await Promise.all([tx.get(regRef), tx.get(patRef)]);
    if (!pat.exists || pat.data().archived) throw new HttpsError('not-found', 'Patient not found.');
    const p = pat.data();
    if (actor.role !== 'admin' && p.ownerUserId !== actor.uid) throw new HttpsError('permission-denied', 'Not allowed.');

    if (reg.exists && TAKEN.includes(reg.data().status)) {
      const r = reg.data();
      let name = null;
      if (actor.role === 'admin' || r.ownerUserId === actor.uid) {
        const other = await tx.get(db.doc(`patients/${r.patientId}`));
        name = other.exists ? other.data().name : null;
      }
      throw new HttpsError('already-exists', 'This RFID card is already registered.',
        { uid, existingPatientId: name ? r.patientId : null, existingPatientName: name });
    }
    const needsApproval = requireApproval && actor.role !== 'admin';
    const status = needsApproval ? 'pending' : 'active';
    const prev = reg.exists ? reg.data() : null;
    const version = (prev ? prev.version : 0) + 1;
    tx.set(regRef, {
      uid, patientId, ownerUserId: p.ownerUserId, status, version,
      createdBy: prev ? prev.createdBy : actor.uid,
      createdAt: prev ? prev.createdAt : FieldValue.serverTimestamp(),
      updatedBy: actor.uid, updatedAt: FieldValue.serverTimestamp(), confirmedByBackend: true,
    });
    let approvalId = null;
    if (needsApproval) {
      const a = db.collection('approvalRequests').doc(); approvalId = a.id;
      tx.set(a, { type: 'register', uid, patientId, requestedBy: actor.uid, status: 'pending',
        createdAt: FieldValue.serverTimestamp(), version: 1 });
    }
    return { uid, status, approvalId, version };
  });
}

async function reassignCard(db, { uid, newPatientId, expectedVersion, actor, requireApproval }) {
  const regRef = db.doc(`cardRegistrations/${uid}`);
  const patRef = db.doc(`patients/${newPatientId}`);
  return db.runTransaction(async (tx) => {
    const [reg, pat] = await Promise.all([tx.get(regRef), tx.get(patRef)]);
    if (!reg.exists) throw new HttpsError('not-found', 'Card not found.');
    const r = reg.data();
    if (r.version !== expectedVersion) throw new HttpsError('aborted', 'This record changed. Review and retry.');
    if (actor.role !== 'admin' && r.ownerUserId !== actor.uid) throw new HttpsError('permission-denied', 'Not allowed.');
    if (!pat.exists || pat.data().archived) throw new HttpsError('not-found', 'Patient not found.');
    if (actor.role !== 'admin' && pat.data().ownerUserId !== actor.uid) throw new HttpsError('permission-denied', 'Not allowed.');
    if (actor.role !== 'admin' && requireApproval) {
      const a = db.collection('approvalRequests').doc();
      tx.set(a, { type: 'reassign', uid, patientId: newPatientId, requestedBy: actor.uid, status: 'pending',
        baseVersion: r.version, createdAt: FieldValue.serverTimestamp(), version: 1 });
      return { status: 'pending-approval', approvalId: a.id };
    }
    tx.update(regRef, { patientId: newPatientId, ownerUserId: pat.data().ownerUserId, version: r.version + 1,
      updatedBy: actor.uid, updatedAt: FieldValue.serverTimestamp() });
    return { status: 'active', version: r.version + 1 };
  });
}
module.exports = { registerCard, reassignCard };
