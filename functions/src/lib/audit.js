'use strict';
const { FieldValue } = require('firebase-admin/firestore');
// Append-only. Never pass notes, names or other free text: IDs and codes only.
async function audit(db, { type, actorUid = null, actorRole = null, targetType = null, targetId = null, outcome = 'ok', meta = {} }) {
  await db.collection('auditLogs').add({ type, actorUid, actorRole, targetType, targetId, outcome, meta, at: FieldValue.serverTimestamp() });
}
async function alert(db, { kind, severity = 'medium', deviceId = null, actorUid = null, detail = '' }) {
  await db.collection('securityAlerts').add({ kind, severity, deviceId, actorUid, detail: String(detail).slice(0, 200), at: FieldValue.serverTimestamp(), ack: false });
}
module.exports = { audit, alert };
