// Stand-in "Firestore + Cloud Functions" for sync testing: one shared store, push (SSE) listeners, and the same
// rules the real backend applies (role checks, versioning, uniqueness, approval flow, live suspension cut-off).
// It exercises the app's real listeners/screens across TWO clients. It does not test Firebase itself.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); const PORT = +process.env.PORT || 4173;
let S; const L = new Set(); let seq = 1;
const reset = () => { const now = Date.now(); S = {
  users: { alice: { role: 'user', status: 'active', email: 'alice@clinic.org' }, bob: { role: 'user', status: 'active', email: 'bob@clinic.org' }, root: { role: 'admin', status: 'active', email: 'root@clinic.org' } },
  patients: { p1: { name: 'Margaret Okafor', nameLower: 'margaret okafor', ownerUserId: 'alice', archived: false, version: 1 }, p3: { name: 'Priya Nair', nameLower: 'priya nair', ownerUserId: 'bob', archived: false, version: 1 } },
  devices: { dev_1: { name: 'Ward A reader', status: 'active', assignedUserIds: ['alice'], lastSeenAt: now } },
  cardRegistrations: {}, approvalRequests: {}, scanSessions: {}, securityAlerts: {}, auditLogs: {} }; push(); };
const err = (code, message = code, details) => Object.assign(new Error(message), { code, details });
const uidNorm = (r) => { const s = String(r).replace(/[\s:-]/g, '').toUpperCase(); return /^[0-9A-F]{8}$|^[0-9A-F]{14}$|^[0-9A-F]{20}$/.test(s) ? s : null; };
const rows = (c) => Object.entries(S[c] || {}).map(([id, d]) => ({ id, ...d }));
const match = (d, f) => f.every(([k, op, v]) => op === 'array-contains' ? (d[k] || []).includes(v) : d[k] === v);
// "Rules": role + live account status; users read own scoped queries only
const allowed = (as, c) => { const u = S.users[as]; if (!u || u.status !== 'active') return false; if (u.role === 'admin') return true;
  return ['patients', 'cardRegistrations', 'devices', 'scanSessions', 'approvalRequests'].includes(c) || c === 'users'; };
function send(l) { if (!allowed(l.as, l.col) || (l.col === 'users' && l.doc && l.doc !== l.as && S.users[l.as].role !== 'admin')) { l.res.write('event: denied\ndata: {}\n\n'); l.res.end(); L.delete(l); return; }
  const list = rows(l.col).filter((d) => match(d, l.filters)).filter((d) => l.doc ? d.id === l.doc : true);
  l.res.write(`event: snap\ndata: ${JSON.stringify(list)}\n\n`); }
const push = () => [...L].forEach(send);
const add = (c, id, d) => { S[c][id] = d; };
const nid = (p) => `${p}${seq++}`;
const H = {
  savePatient(as, d) { const u = S.users[as];
    if (!d.patientId) { const id = nid('p'); add('patients', id, { name: d.name, nameLower: d.name.toLowerCase(), ownerUserId: as, archived: false, version: 1 }); return { patientId: id }; }
    const p = S.patients[d.patientId]; if (p.version !== d.expectedVersion) throw err('aborted'); if (u.role !== 'admin' && p.ownerUserId !== as) throw err('permission-denied');
    Object.assign(p, { name: d.name, version: p.version + 1 }); return {}; },
  startScanSession(as, d) { const dev = S.devices[d.deviceId]; if (!dev || !dev.assignedUserIds.includes(as) && S.users[as].role !== 'admin') throw err('not-found');
    if (Date.now() - dev.lastSeenAt > 90000) throw err('unavailable', 'device-offline');
    const id = nid('s'); add('scanSessions', id, { ownerUserId: S.patients[d.patientId].ownerUserId, requestedBy: as, patientId: d.patientId, deviceId: d.deviceId, status: 'waiting' }); return { sessionId: id }; },
  confirmCardRegistration(as, d) { const u = S.users[as]; const s = S.scanSessions[d.sessionId]; if (!s || s.status !== 'uid_received') throw err('failed-precondition');
    const ex = S.cardRegistrations[s.uid];
    if (ex && ['active', 'pending'].includes(ex.status)) { const mine = u.role === 'admin' || ex.ownerUserId === as; s.status = 'duplicate'; throw err('already-exists', 'dup', { existingPatientName: mine ? S.patients[ex.patientId].name : null }); }
    const needs = u.role !== 'admin'; add('cardRegistrations', s.uid, { patientId: s.patientId, ownerUserId: s.ownerUserId, status: needs ? 'pending' : 'active', version: 1 });
    if (needs) add('approvalRequests', nid('a'), { type: 'register', uid: s.uid, patientId: s.patientId, requestedBy: as, status: 'pending' });
    s.status = 'confirmed'; return { status: needs ? 'pending' : 'active' }; },
  decideApproval(as, d) { if (S.users[as].role !== 'admin') throw err('permission-denied'); const a = S.approvalRequests[d.approvalId]; if (!a || a.status !== 'pending') throw err('failed-precondition');
    a.status = d.decision; S.cardRegistrations[a.uid].status = d.decision === 'approved' ? 'active' : 'rejected'; S.cardRegistrations[a.uid].version++; return {}; },
  setUserAccess(as, d) { if (S.users[as].role !== 'admin') throw err('permission-denied'); Object.assign(S.users[d.targetUid], { role: d.role, status: d.status }); return {}; },
  revokeDevice(as, d) { if (S.users[as].role !== 'admin') throw err('permission-denied'); S.devices[d.deviceId].status = 'revoked'; return {}; },
  createPairingCode(as) { if (S.users[as].role !== 'admin') throw err('permission-denied'); return { code: 'A1B2C3D4E5' }; },
  forceSignOut() { return {}; }, archivePatient() { return {} }, ensureProfile() { return {} },
};
const body = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b ? JSON.parse(b) : {})); });
const mime = { '.html': 'text/html', '.js': 'text/javascript' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const q = u.searchParams;
  if (u.pathname === '/listen') { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }); res.write('retry: 1000\n\n');
    const l = { res, as: q.get('as'), col: q.get('col'), doc: q.get('doc'), filters: JSON.parse(q.get('filters') || '[]') }; L.add(l); req.on('close', () => L.delete(l)); return send(l); }
  if (u.pathname === '/whoami') { const x = S.users[q.get('as')]; return res.end(JSON.stringify(x ? { role: x.status === 'active' ? x.role : 'none' } : { role: 'none' })); }
  if (req.method === 'POST' && u.pathname === '/call') { const { as, name, data } = await body(req);
    try { const out = (H[name] || (() => ({})))(as, data || {}); push(); res.end(JSON.stringify({ ok: true, out })); }
    catch (e) { res.statusCode = 400; res.end(JSON.stringify({ ok: false, code: e.code || 'internal', message: e.message, details: e.details })); } return; }
  if (req.method === 'POST' && u.pathname === '/sim/uid') { const { deviceId, uid } = await body(req); const n = uidNorm(uid);   // the ESP32 reports a UID
    const s = Object.values(S.scanSessions).reverse().find((x) => x.deviceId === deviceId && x.status === 'waiting'); if (s && n) { s.status = 'uid_received'; s.uid = n; s.alreadyRegistered = !!S.cardRegistrations[n]; push(); } return res.end('{}'); }
  if (req.method === 'POST' && u.pathname === '/sim/heartbeat') { const { deviceId, ageSec = 0 } = await body(req); S.devices[deviceId].lastSeenAt = Date.now() - ageSec * 1000; push(); return res.end('{}'); }
  if (req.method === 'POST' && u.pathname === '/sim/addPatient') { const d = await body(req); add('patients', nid('p'), { name: d.name, nameLower: d.name.toLowerCase(), ownerUserId: d.owner, archived: false, version: 1 }); push(); return res.end('{}'); }
  if (req.method === 'POST' && u.pathname === '/sim/drop') { const { as } = await body(req); [...L].filter((l) => l.as === as).forEach((l) => { l.res.destroy(); L.delete(l); }); return res.end('{}'); } // network drop
  if (u.pathname === '/sim/reset') { reset(); return res.end('{}'); }
  const f = path.join(here, u.pathname === '/' ? 'sync.html' : u.pathname); if (!f.startsWith(here) || !fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', mime[path.extname(f)] || 'text/plain'); res.end(fs.readFileSync(f));
}).listen(PORT, '127.0.0.1', () => console.log('sync server on', PORT)); reset();
