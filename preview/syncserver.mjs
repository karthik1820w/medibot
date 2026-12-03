// Test stand-in for "Firestore + Cloud Functions". It starts EMPTY (no patients, devices or cards). Only three sign-in identities exist
// so the harness can log in. It mirrors the real backend's rules: role checks, owner-scoped profile edits, versioned writes, saved history,
// approval flows, recent-sign-in for sensitive actions, and rule-style query scoping (a user's query must be constrained to their own data).
// It exercises the app's real screens and listeners across several clients. It does not test Firebase itself.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); const PORT = +process.env.PORT || 4173;
let S; let seq = 1; const nid = (p) => `${p}${seq++}`;
const ident = (email, role = 'user', status = 'active') => ({ email, role, status, authTime: Date.now() });
const reset = () => { S = { users: { admin: ident('admin@test.local', 'admin'), user1: ident('user1@test.local'), user2: ident('user2@test.local') },
  patients: {}, patientCodes: {}, revisions: {}, devices: {}, cardRegistrations: {}, approvalRequests: {}, serviceRequests: {}, scanSessions: {}, securityAlerts: {}, auditLogs: {}, pairingCodes: {} }; push(); };
const err = (code, message = code, details) => Object.assign(new Error(message), { code, details });
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; const part = (n) => Array.from({ length: n }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join('');
const newCode = () => { let c; do c = `MB-${part(4)}-${part(4)}`; while (S.patientCodes[c]); return c; };
const uidNorm = (r) => { const s = String(r).replace(/[\s:-]/g, '').toUpperCase(); return /^([0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.test(s) ? s : null; };
const rows = (c) => Object.entries(S[c] || {}).map(([id, d]) => { const { authTime, ...r } = d; return { id, ...r }; });
const match = (d, f) => f.every(([k, op, v]) => op === 'array-contains' ? (d[k] || []).includes(v) : d[k] === v);
const hasF = (f, k, op, v) => f.some((x) => x[0] === k && x[1] === op && x[2] === v);
const ownerOf = { patients: (d) => d.ownerUserId, cardRegistrations: (d) => d.ownerUserId, scanSessions: (d) => d.ownerUserId, serviceRequests: (d) => d.requestedBy, approvalRequests: (d) => d.requestedBy };

// Mirrors firestore.rules: active account + role, users scoped to their own data, queries must carry the owner constraint.
function allowed(as, c, filters, doc) {
  const u = S.users[as]; if (!u || u.status !== 'active' || !['user', 'admin'].includes(u.role)) return false;
  if (u.role === 'admin') return true;
  if (doc) { if (c === 'users') return doc === as; const d = S[c]?.[doc]; if (!d) return false;
    if (c === 'devices') return (d.assignedUserIds || []).includes(as); return ownerOf[c]?.(d) === as; }
  if (c === 'devices') return hasF(filters, 'assignedUserIds', 'array-contains', as);
  if (['patients', 'cardRegistrations', 'scanSessions'].includes(c)) return hasF(filters, 'ownerUserId', '==', as);
  if (['serviceRequests', 'approvalRequests'].includes(c)) return hasF(filters, 'requestedBy', '==', as);
  return false;
}
const subs = new Map(); const conns = new Map();   // one SSE stream per client (like Firestore's single connection); subscriptions are POSTed
function send(sub) {
  const res = conns.get(sub.sid); if (!res) return;
  if (!allowed(sub.as, sub.col, sub.filters, sub.doc)) { res.write(`event: denied\ndata: ${JSON.stringify({ id: sub.id, col: sub.col })}\n\n`); subs.delete(`${sub.sid}|${sub.id}`); return; }
  const rowsOut = rows(sub.col).filter((d) => match(d, sub.filters)).filter((d) => (sub.doc ? d.id === sub.doc : true));
  res.write(`event: snap\ndata: ${JSON.stringify({ id: sub.id, rows: rowsOut })}\n\n`);
}
const push = () => [...subs.values()].forEach(send);

const actor = (as) => { const u = S.users[as]; if (!u || u.status !== 'active' || !['user', 'admin'].includes(u.role)) throw err('permission-denied'); return u; };
const adminOnly = (as) => { const u = actor(as); if (u.role !== 'admin') throw err('permission-denied'); return u; };
const recent = (as) => { if (Date.now() - S.users[as].authTime > 300000) throw err('failed-precondition', 'reauth-required'); };
const aud = (type, as, targetType, targetId) => { S.auditLogs[nid('l')] = { type, actorUid: as, outcome: 'ok', targetType, targetId, at: Date.now() }; };
const s = (v, max, min = 0) => { const t = String(v ?? '').trim(); if (t.length < min || t.length > max) throw err('invalid-argument'); return t; };
function fieldsFrom(d) {
  const meds = d.medications ?? []; if (!Array.isArray(meds) || meds.length > 20) throw err('invalid-argument');
  const f = { name: s(d.name, 80, 1), condition: s(d.condition, 300), notes: s(d.notes, 500),
    medications: meds.map((m) => ({ name: s(m.name, 80, 1), dosage: s(m.dosage, 40), frequency: s(m.frequency, 40), instructions: s(m.instructions, 200) })) };
  return { ...f, nameLower: f.name.toLowerCase() };
}
const snapshot = (id, as) => { (S.revisions[id] ??= []).push({ ...S.patients[id], replacedBy: as, replacedAt: Date.now() }); };
const CATS = ['medication_refill', 'prescription_change', 'device_support', 'other'];

const H = {
  ensureProfile() { return {}; },
  savePatient(as, d) {
    const u = actor(as); const f = fieldsFrom(d);
    if (!d.patientId) {
      let owner = as;
      if (d.ownerUserId && d.ownerUserId !== as) { if (u.role !== 'admin') throw err('permission-denied'); const o = S.users[d.ownerUserId]; if (!o || o.status !== 'active') throw err('failed-precondition'); owner = d.ownerUserId; }
      if ((u.role === 'user' || owner !== as) && Object.values(S.patients).some((p) => p.ownerUserId === owner)) throw err('already-exists', 'A profile already exists for this account.');
      const code = newCode(); const id = nid('p'); S.patientCodes[code] = { patientId: id };
      S.patients[id] = { ...f, patientCode: code, ownerUserId: owner, archived: false, version: 1, createdBy: as, createdAt: Date.now(), updatedBy: as, updatedAt: Date.now() };
      aud('patient_created', as, 'patient', id); return { patientId: id, patientCode: code, version: 1 };
    }
    const p = S.patients[d.patientId]; if (!p || (u.role !== 'admin' && p.ownerUserId !== as)) throw err('not-found');
    if (p.version !== d.expectedVersion) throw err('aborted'); snapshot(d.patientId, as);
    Object.assign(p, f, { version: p.version + 1, updatedBy: as, updatedAt: Date.now() }); aud('patient_updated', as, 'patient', d.patientId); return { patientId: d.patientId, version: p.version };
  },
  archivePatient(as, d) { adminOnly(as); const p = S.patients[d.patientId]; if (!p) throw err('not-found'); if (p.version !== d.expectedVersion) throw err('aborted');
    snapshot(d.patientId, as); Object.assign(p, { archived: true, version: p.version + 1, updatedAt: Date.now() }); aud('patient_archived', as, 'patient', d.patientId); return {}; },
  createServiceRequest(as, d) { const u = actor(as); const p = S.patients[d.patientId]; if (!p || p.archived || (u.role !== 'admin' && p.ownerUserId !== as)) throw err('not-found');
    if (!CATS.includes(d.category)) throw err('invalid-argument'); const id = nid('r');
    S.serviceRequests[id] = { patientId: d.patientId, ownerUserId: p.ownerUserId, requestedBy: as, category: d.category, message: s(d.message, 500, 1), status: 'pending', version: 1, createdAt: Date.now() }; aud('service_request_created', as, 'serviceRequest', id); return { requestId: id }; },
  decideServiceRequest(as, d) { adminOnly(as); const r = S.serviceRequests[d.requestId]; if (!r) throw err('not-found'); if (r.status !== 'pending') throw err('failed-precondition');
    Object.assign(r, { status: d.decision, decidedBy: as, decidedAt: Date.now(), version: r.version + 1 }); aud('service_request_decided', as, 'serviceRequest', d.requestId); return {}; },
  startScanSession(as, d) { const u = actor(as); const p = S.patients[d.patientId]; const dev = S.devices[d.deviceId];
    if (!p || p.archived || (u.role !== 'admin' && p.ownerUserId !== as)) throw err('not-found');
    if (!dev || dev.status !== 'active' || (u.role !== 'admin' && !dev.assignedUserIds.includes(as))) throw err('not-found');
    if (Date.now() - dev.lastSeenAt > 90000) throw err('unavailable', 'device-offline');
    for (const x of Object.values(S.scanSessions)) if (x.deviceId === d.deviceId && x.status === 'waiting') x.status = 'superseded';
    const id = nid('s'); S.scanSessions[id] = { ownerUserId: p.ownerUserId, requestedBy: as, patientId: d.patientId, deviceId: d.deviceId, status: 'waiting', createdAt: Date.now() }; return { sessionId: id }; },
  confirmCardRegistration(as, d) { const u = actor(as); const x = S.scanSessions[d.sessionId]; if (!x || x.status !== 'uid_received') throw err('failed-precondition');
    const ex = S.cardRegistrations[x.uid];
    if (ex && ['active', 'pending'].includes(ex.status)) { x.status = 'duplicate'; const mine = u.role === 'admin' || ex.ownerUserId === as; throw err('already-exists', 'dup', { existingPatientName: mine ? S.patients[ex.patientId]?.name ?? null : null }); }
    const needs = u.role !== 'admin'; S.cardRegistrations[x.uid] = { patientId: x.patientId, ownerUserId: x.ownerUserId, status: needs ? 'pending' : 'active', version: 1, createdAt: Date.now() };
    if (needs) S.approvalRequests[nid('a')] = { type: 'register', uid: x.uid, patientId: x.patientId, requestedBy: as, status: 'pending', createdAt: Date.now() };
    x.status = 'confirmed'; aud('card_registered', as, 'card', x.uid); return { status: needs ? 'pending' : 'active' }; },
  decideApproval(as, d) { adminOnly(as); recent(as); const a = S.approvalRequests[d.approvalId]; if (!a || a.status !== 'pending') throw err('failed-precondition');
    a.status = d.decision; const c = S.cardRegistrations[a.uid]; c.status = d.decision === 'approved' ? 'active' : 'rejected'; c.version++; aud('approval_decided', as, 'approval', d.approvalId); return {}; },
  deactivateCard(as, d) { const u = actor(as); const c = S.cardRegistrations[d.uid]; if (!c) throw err('not-found'); if (u.role !== 'admin' && c.ownerUserId !== as) throw err('permission-denied');
    if (c.version !== d.expectedVersion) throw err('aborted'); Object.assign(c, { status: 'inactive', version: c.version + 1 }); return {}; },
  setUserAccess(as, d) { adminOnly(as); recent(as); if (d.targetUid === as) throw err('failed-precondition'); const t = S.users[d.targetUid]; if (!t) throw err('not-found');
    Object.assign(t, { role: d.role, status: d.status }); aud('role_change', as, 'user', d.targetUid); return {}; },
  forceSignOut(as) { adminOnly(as); recent(as); return {}; },
  createPairingCode(as, d) { adminOnly(as); recent(as); const code = part(10).replace(/[^0-9A-F]/g, 'A'); S.pairingCodes[code] = { name: d.name ?? null, used: false }; aud('pairing_code_created', as); return { code }; },
  updateDevice(as, d) { adminOnly(as); const dev = S.devices[d.deviceId]; if (!dev) throw err('not-found'); Object.assign(dev, { name: s(d.name, 40, 1), assignedUserIds: d.assignedUserIds }); return {}; },
  revokeDevice(as, d) { adminOnly(as); recent(as); const dev = S.devices[d.deviceId]; if (!dev) throw err('not-found'); dev.status = d.rotate ? 'rekey_required' : 'revoked'; aud('device_revoked', as, 'device', d.deviceId); return d.rotate ? { code: 'ROTATE0001' } : {}; },
};
const body = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b ? JSON.parse(b) : {})); });
const json = (res, o, code = 200) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
const mime = { '.html': 'text/html', '.js': 'text/javascript' };

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const q = u.searchParams; const P = u.pathname;
  if (P === '/stream') { const sid = q.get('sid'); res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }); res.write('retry: 1000\n\n');
    conns.set(sid, res); req.on('close', () => { if (conns.get(sid) === res) conns.delete(sid); }); return [...subs.values()].filter((x) => x.sid === sid).forEach(send); }   // (re)connect: resend every snapshot
  if (req.method === 'POST' && P === '/sub') { const b = await body(req); const sub = { sid: b.sid, id: b.id, as: b.as, col: b.col, filters: b.filters || [], doc: b.doc }; subs.set(`${b.sid}|${b.id}`, sub); send(sub); return json(res, {}); }
  if (req.method === 'POST' && P === '/unsub') { const b = await body(req); subs.delete(`${b.sid}|${b.id}`); return json(res, {}); }
  if (P === '/whoami') { const x = S.users[q.get('as')]; return json(res, x ? { email: x.email, role: x.status === 'active' ? x.role : 'none' } : { email: `${q.get('as')}@test.local`, role: 'none' }); }
  if (req.method === 'POST' && P === '/call') { const { as, name, data } = await body(req);
    try { const out = (H[name] || (() => ({})))(as, data || {}); push(); return json(res, { ok: true, out }); } catch (e) { return json(res, { ok: false, code: e.code || 'internal', message: e.message, details: e.details }, 400); } }
  if (req.method === 'POST' && P === '/signin') { const { email } = await body(req); const hit = Object.entries(S.users).find(([, x]) => x.email === email); return hit ? json(res, { uid: hit[0] }) : json(res, {}, 401); }
  if (req.method === 'POST' && P === '/signup') { const { email } = await body(req); if (Object.values(S.users).some((x) => x.email === email)) return json(res, {}, 409);
    const uid = email.split('@')[0].replace(/[^a-z0-9]/gi, '') + seq++; S.users[uid] = ident(email, 'none', 'pending'); push(); return json(res, { uid }); }
  if (req.method === 'POST' && P === '/reauth') { const { as, password } = await body(req); if (!password || password === 'wrong') return json(res, {}, 401); S.users[as].authTime = Date.now(); return json(res, {}); }
  if (req.method === 'POST' && P.startsWith('/sim/')) { const b = await body(req);
    if (P === '/sim/uid') { const n = uidNorm(b.uid); const x = Object.values(S.scanSessions).reverse().find((y) => y.deviceId === b.deviceId && y.status === 'waiting'); if (x && n) { Object.assign(x, { status: 'uid_received', uid: n, alreadyRegistered: !!S.cardRegistrations[n] }); push(); } }
    if (P === '/sim/heartbeat') { S.devices[b.deviceId].lastSeenAt = Date.now() - (b.ageSec ?? 0) * 1000; push(); }
    if (P === '/sim/pair') { const c = S.pairingCodes[b.code]; if (!c || c.used) return json(res, {}, 403); c.used = true; const id = `dev_${crypto.randomBytes(4).toString('hex')}`;   // the ESP32 pairing with an admin-made code
      S.devices[id] = { name: c.name ?? id, status: 'active', keyVersion: 1, assignedUserIds: [], lastSeenAt: Date.now() }; push(); return json(res, { deviceId: id }); }
    if (P === '/sim/alert') { S.securityAlerts[nid('s')] = { kind: b.kind, severity: b.severity ?? 'high', deviceId: b.deviceId ?? null, at: Date.now() }; push(); }   // backend reaction to a forged/replayed device message
    if (P === '/sim/expireAuth') S.users[b.as].authTime = 0;
    if (P === '/sim/drop') { new Set([...subs.values()].filter((x) => x.as === b.as).map((x) => x.sid)).forEach((sid) => { conns.get(sid)?.destroy(); conns.delete(sid); }); }
    if (P === '/sim/reset') reset();
    return json(res, {}); }
  if (P === '/sim/state') return json(res, S);
  const f = path.join(here, P === '/' ? 'index.html' : P); if (!f.startsWith(here) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', mime[path.extname(f)] || 'text/plain'); res.end(fs.readFileSync(f));
}).listen(PORT, '127.0.0.1', () => console.log('harness on', PORT)); reset();
