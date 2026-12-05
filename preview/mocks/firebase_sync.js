// Preview-only auth stand-in. Profile data stays in browser localStorage and never reaches Firebase.
// Sign-in does not check passwords; identity comes from ?as=<uid> or the sign-in form.
const P = new URLSearchParams(location.search); let as = P.get('as'); let authCb = null; let unverified = P.get('unverified') === '1'; let reauthHandler = null;
window.__denied = [];
const profiles = new Map(); const profileListeners = new Map();
const profileSnapshot = (uid) => {
  const value = profiles.get(uid) ?? JSON.parse(localStorage.getItem(`meditbot-profile:${uid}`) || 'null');
  return { exists: () => value != null, val: () => value ?? null };
};
const notifyProfile = (uid) => (profileListeners.get(uid) || []).forEach((listener) => listener(profileSnapshot(uid)));
const strip = ({ id, ...r }) => r;
const conv = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, /At$/.test(k) && typeof v === 'number' ? { toMillis: () => v, toDate: () => new Date(v) } : v]));
const snap = (rows, fromCache = false) => ({ docs: rows.map((d) => ({ id: d.id, data: () => conv(strip(d)) })), metadata: { fromCache } });
// One EventSource per page (a single multiplexed stream, like Firestore); each listener is a subscription registered by POST.
const sid = Math.random().toString(36).slice(2); let es = null; let sn = 0; const subsMap = new Map();
const ensure = () => {
  if (es) return; es = new EventSource(`/stream?sid=${sid}`);
  es.addEventListener('snap', (e) => { const m = JSON.parse(e.data); const s = subsMap.get(m.id); if (s) { s.last = m.rows; s.onRows(m.rows, false); } });
  es.addEventListener('denied', (e) => { const m = JSON.parse(e.data); const s = subsMap.get(m.id); if (s) { subsMap.delete(m.id); window.__denied.push(m.col); s.onDenied?.({ code: 'permission-denied' }); } });
  es.onerror = () => subsMap.forEach((s) => s.last && s.onRows(s.last, true));   // like Firestore: cached data with fromCache=true until it reconnects
};
const listen = (col, filters, doc, onRows, onDenied) => {
  ensure(); const id = String(++sn); subsMap.set(id, { onRows, onDenied, last: null });
  fetch('/sub', { method: 'POST', body: JSON.stringify({ sid, id, as, col, filters, doc }) });
  return () => { subsMap.delete(id); fetch('/unsub', { method: 'POST', body: JSON.stringify({ sid, id }) }); };
};
const chain = (name, filters = [], max = null) => ({
  where: (f, op, v) => chain(name, [...filters, [f, op, v]], max), orderBy: () => chain(name, filters, max), limit: (n) => chain(name, filters, n),
  doc: (id) => ({ onSnapshot: (a, b, c) => { const ok = typeof a === 'function' ? a : b; const bad = typeof a === 'function' ? b : c;
    return listen(name, [], id, (rows, fc) => ok(rows[0] ? { exists: true, id, data: () => conv(strip(rows[0])), metadata: { fromCache: fc } } : { exists: false, metadata: { fromCache: fc } }), bad); } }),
  onSnapshot: (a, b, c) => { const ok = typeof a === 'function' ? a : b; const bad = typeof a === 'function' ? b : c; return listen(name, filters, null, (rows, fc) => ok(snap(max == null ? rows : rows.slice(0, max), fc)), bad); },
});
const post = async (path, body) => { const r = await fetch(path, { method: 'POST', body: JSON.stringify(body) }); return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) }; };
const userObj = async () => { const w = await (await fetch(`/whoami?as=${as}`)).json(); return { uid: as, email: w.email, emailVerified: !unverified, sendEmailVerification: async () => {} }; };

export const col = (n) => chain(n);
export const initSecurity = async () => {};
export const profileRef = (uid) => ({
  on: (event, listener) => {
    if (event !== 'value') return;
    const listeners = profileListeners.get(uid) || [];
    listeners.push(listener); profileListeners.set(uid, listeners);
    listener(profileSnapshot(uid));
  },
  off: (event, listener) => {
    if (event !== 'value') return;
    profileListeners.set(uid, (profileListeners.get(uid) || []).filter((item) => item !== listener));
  },
});
export const saveProfile = async (uid, profile) => {
  if (!as || as !== uid || unverified) throw { code: 'permission-denied' };
  profiles.set(uid, profile);
  localStorage.setItem(`meditbot-profile:${uid}`, JSON.stringify(profile));
  notifyProfile(uid);
};
export const setReauthHandler = (fn) => { reauthHandler = fn; };
export const call = async (name, data, retried = false) => {
  const r = await post('/call', { as, name, data });
  if (r.json.ok) return r.json.out;
  const e = { code: r.json.code, message: r.json.message, details: r.json.details };
  if (!retried && e.code === 'failed-precondition' && e.message === 'reauth-required' && reauthHandler) { await reauthHandler(); return call(name, data, true); }
  throw e;
};
export const reauthenticate = async (password) => { const r = await post('/reauth', { as, password }); if (!r.ok) throw new Error('wrong-password'); };
export const claims = async () => { const w = await (await fetch(`/whoami?as=${as}`)).json(); return { role: w.role, firebase: { sign_in_second_factor: P.get('nomfa') === '1' ? undefined : 'totp' } }; };
export const signIn = async (email) => { const r = await post('/signin', { email }); if (!r.ok) throw new Error('bad-credentials'); as = r.json.uid; unverified = false; authCb?.(await userObj()); };
export const signUp = async (email) => { const r = await post('/signup', { email }); if (!r.ok) throw new Error('exists'); as = r.json.uid; unverified = true; authCb?.(await userObj()); };
export const signOut = async () => { as = null; authCb?.(null); };
export const resetPassword = async () => {};
export const onAuth = (cb) => { authCb = cb; if (as) userObj().then(cb); else cb(null); return () => {}; };
