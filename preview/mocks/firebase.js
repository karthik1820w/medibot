// Fixture-backed stand-in for app/src/data/firebase.js. Mirrors its exports; mimics backend behaviour
// (role-scoped data, duplicate-card name hiding, latency) so UI logic can be exercised without Firebase.
const P = new URLSearchParams(location.search); const role = P.get('role') || 'user';
const now = Date.now(); const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
window.__calls = [];
const F = {
  patients: [
    { id: 'p1', name: 'Margaret Okafor', nameLower: 'margaret okafor', ownerUserId: 'alice', archived: false, version: 3 },
    { id: 'p2', name: 'Daniel Reyes', nameLower: 'daniel reyes', ownerUserId: 'alice', archived: false, version: 1 },
    { id: 'p3', name: 'Priya Nair', nameLower: 'priya nair', ownerUserId: 'bob', archived: false, version: 2 }],
  cardRegistrations: [
    { id: '04A32B1C', patientId: 'p1', ownerUserId: 'alice', status: 'active', version: 1 },
    { id: '0AAAAAAA', patientId: 'p2', ownerUserId: 'alice', status: 'pending', version: 1 },
    { id: '07F1C2D3E4A5B6', patientId: 'p3', ownerUserId: 'bob', status: 'active', version: 2 }],
  devices: [
    { id: 'dev_1', name: 'Ward A reader', status: 'active', assignedUserIds: ['alice'], lastSeenAt: ts(now - 8000) },
    { id: 'dev_2', name: 'Ward B reader', status: 'active', assignedUserIds: ['bob'], lastSeenAt: ts(now - 900000) },
    { id: 'dev_3', name: 'Spare reader', status: 'revoked', assignedUserIds: [], lastSeenAt: ts(now - 86400000) }],
  approvalRequests: [
    { id: 'a1', type: 'register', uid: '0AAAAAAA', patientId: 'p2', requestedBy: 'alice', status: 'pending' },
    { id: 'a2', type: 'reassign', uid: '07F1C2D3E4A5B6', patientId: 'p1', requestedBy: 'bob', status: 'pending' }],
  users: [
    { id: 'alice', email: 'alice@clinic.org', role: 'user', status: 'active' },
    { id: 'bob', email: 'bob@clinic.org', role: 'user', status: 'active' },
    { id: 'carol', email: 'carol@clinic.org', role: 'none', status: 'pending' }],
  securityAlerts: [
    { id: 's1', severity: 'high', kind: 'replay_detected', deviceId: 'dev_2' },
    { id: 's2', severity: 'high', kind: 'revoked_device_attempt', deviceId: 'dev_3' },
    { id: 's3', severity: 'medium', kind: 'stale_message', deviceId: 'dev_1' }],
  auditLogs: [
    { id: 'l1', type: 'card_registered', actorUid: 'alice', outcome: 'ok' },
    { id: 'l2', type: 'role_change', actorUid: 'root', outcome: 'ok' },
    { id: 'l3', type: 'privilege_denied', actorUid: 'bob', outcome: 'ok' }],
};
const snap = (rows) => ({ docs: rows.map((d) => ({ id: d.id, data: () => { const { id, ...r } = d; return r; } })), metadata: { fromCache: false } });
const chain = (name, filters = []) => ({
  where: (f, op, v) => chain(name, [...filters, [f, op, v]]), orderBy: () => chain(name, filters), limit: () => chain(name, filters),
  doc: (id) => docRef(name, id),
  onSnapshot: (a, b) => { const cb = typeof a === 'function' ? a : b;
    const rows = (F[name] || []).filter((d) => filters.every(([f, op, v]) => op === 'array-contains' ? (d[f] || []).includes(v) : d[f] === v));
    const t = setTimeout(() => cb(snap(rows)), 30); return () => clearTimeout(t); },
});
// A scan session: "waiting" first, then the reader reports a UID (not saved yet).
const docRef = (name, id) => ({ onSnapshot: (cb) => {
  if (name !== 'scanSessions') { cb({ exists: false }); return () => {}; }
  const emit = (d) => cb({ exists: true, id, data: () => d });
  const t1 = setTimeout(() => emit({ status: 'waiting' }), 20);
  const t2 = setTimeout(() => emit({ status: 'uid_received', uid: '04A32B1C9D', alreadyRegistered: P.get('dup') === '1' }), 900);
  return () => { clearTimeout(t1); clearTimeout(t2); }; } });
export const col = (n) => chain(n);
export const initSecurity = async () => {};
export const call = async (name, data) => {
  window.__calls.push({ name, data }); await new Promise((r) => setTimeout(r, 350));
  if (name === 'startScanSession') return { sessionId: 's1' };
  if (name === 'confirmCardRegistration') {
    if (P.get('dup') === '1') throw { code: 'already-exists', details: { existingPatientName: role === 'admin' ? 'Margaret Okafor' : null } };
    return { status: role === 'admin' ? 'active' : 'pending' }; }
  if (name === 'createPairingCode') return { code: 'A1B2C3D4E5' };
  return {};
};
export const claims = async () => ({ role: role === 'pending' ? 'none' : role, firebase: { sign_in_second_factor: role === 'admin' && P.get('nomfa') !== '1' ? 'totp' : undefined } });
export const signIn = async () => { await new Promise((r) => setTimeout(r, 200)); throw new Error('auth/invalid-credential'); };
export const signOut = async () => { window.__signedOut = true; };
export const resetPassword = async () => {};
export const onAuth = (cb) => { if (role === 'signedout') cb(null); else cb({ uid: role === 'admin' ? 'root' : 'alice', emailVerified: role !== 'unverified', sendEmailVerification: async () => {} }); return () => {}; };
