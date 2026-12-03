'use strict';
const crypto = require('node:crypto');
const { z } = require('zod');
const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');

// Unique, human-readable patient ID, e.g. MB-7K3Q-X2PD (no 0/O/1/I/L). Uniqueness is enforced by a
// patientCodes/{code} document created in the same transaction as the patient, never by chance alone.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^MB-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/;
const part = (n) => Array.from({ length: n }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const makeCode = () => `MB-${part(4)}-${part(4)}`;

const text = (max) => z.string().trim().max(max);
const medication = z.object({
  name: text(80).min(1), dosage: text(40).default(''), frequency: text(40).default(''), instructions: text(200).default(''),
}).strict();
const fieldShape = {
  name: text(80).min(1), condition: text(300).default(''),
  medications: z.array(medication).max(20).default([]), notes: text(500).default(''),
};
const toStoredFields = (d) => ({ name: d.name, nameLower: d.name.toLowerCase(), condition: d.condition, medications: d.medications, notes: d.notes });

// Every change keeps the previous version (append-only, admin-readable) so nothing is silently lost.
const snapshotRevision = (tx, ref, prev, actorUid) =>
  tx.create(ref.collection('revisions').doc(`v${prev.version}`), { ...prev, replacedBy: actorUid, replacedAt: FieldValue.serverTimestamp() });

async function createPatient(db, { actorUid, ownerUserId, fields, codeGen = makeCode, uniqueOwner = false }) {
  for (let i = 0; i < 6; i++) {
    const code = codeGen(); const codeRef = db.doc(`patientCodes/${code}`); const ref = db.collection('patients').doc();
    const profileRef = db.doc(`patientProfiles/${ownerUserId}`);
    const taken = await db.runTransaction(async (tx) => {
      if (uniqueOwner) {
        const [profile, existing] = await Promise.all([
          tx.get(profileRef), tx.get(db.collection('patients').where('ownerUserId', '==', ownerUserId).limit(1)),
        ]);
        if (profile.exists || !existing.empty) throw new HttpsError('already-exists', 'A profile already exists for this account.');
      }
      if ((await tx.get(codeRef)).exists) return true;
      tx.create(codeRef, { patientId: ref.id, createdAt: FieldValue.serverTimestamp() });
      if (uniqueOwner) tx.create(profileRef, { patientId: ref.id, createdAt: FieldValue.serverTimestamp() });
      tx.create(ref, { ...fields, patientCode: code, ownerUserId, archived: false, version: 1,
        createdBy: actorUid, createdAt: FieldValue.serverTimestamp(), updatedBy: actorUid, updatedAt: FieldValue.serverTimestamp() });
      return false;
    });
    if (!taken) return { id: ref.id, code };
  }
  throw new HttpsError('internal', 'Could not allocate a patient ID.');
}

async function updatePatient(db, { patientId, expectedVersion, actorUid, fields, archive = false }) {
  const ref = db.doc(`patients/${patientId}`);
  return db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Patient not found.');
    const p = s.data();
    if (p.version !== expectedVersion) throw new HttpsError('aborted', 'This record changed. Review and retry.');
    snapshotRevision(tx, ref, p, actorUid);
    tx.update(ref, { ...(archive ? { archived: true } : fields), version: p.version + 1, updatedBy: actorUid, updatedAt: FieldValue.serverTimestamp() });
    return p.version + 1;
  });
}

const CATEGORIES = ['medication_refill', 'prescription_change', 'device_support', 'other'];
module.exports = { makeCode, CODE_RE, fieldShape, toStoredFields, snapshotRevision, createPatient, updatePatient, CATEGORIES };
