// Networked mock: talks to syncserver.mjs so two browser clients share one live store.
const P = new URLSearchParams(location.search); const as = P.get('as') || 'alice'; let authCb = null;
const conv = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, /At$/.test(k) && typeof v === 'number' ? { toMillis: () => v, toDate: () => new Date(v) } : v]));
const snap = (rows, fromCache = false) => ({ docs: rows.map((d) => ({ id: d.id, data: () => { const { id, ...r } = d; return conv(r); } })), metadata: { fromCache } });
const listen = (col, filters, doc, onRows, onDenied) => {
  const es = new EventSource(`/listen?as=${as}&col=${col}&filters=${encodeURIComponent(JSON.stringify(filters))}${doc ? `&doc=${doc}` : ''}`); let last = null;
  es.addEventListener('snap', (e) => { last = JSON.parse(e.data); onRows(last, false); });
  es.addEventListener('denied', () => { es.close(); onDenied?.({ code: 'permission-denied' }); });
  es.onerror = () => { if (last) onRows(last, true); };            // like Firestore: cached data, fromCache = true, until it reconnects
  return () => es.close(); };
const chain = (name, filters = []) => ({
  where: (f, op, v) => chain(name, [...filters, [f, op, v]]), orderBy: () => chain(name, filters), limit: () => chain(name, filters),
  doc: (id) => ({ onSnapshot: (cb, ecb) => listen(name, [], id, (rows) => cb(rows[0] ? { exists: true, id, data: () => conv((({ id: _, ...r }) => r)(rows[0])) } : { exists: false }), ecb) }),
  onSnapshot: (a, b, c) => { const ok = typeof a === 'function' ? a : b; const bad = typeof a === 'function' ? b : c; return listen(name, filters, null, (rows, fc) => ok(snap(rows, fc)), bad); },
});
export const col = (n) => chain(n);
export const initSecurity = async () => {};
export const call = async (name, data) => {
  const r = await fetch('/call', { method: 'POST', body: JSON.stringify({ as, name, data }) }); const j = await r.json();
  if (!j.ok) throw { code: j.code, message: j.message, details: j.details }; return j.out; };
export const claims = async () => ({ role: (await (await fetch(`/whoami?as=${as}`)).json()).role, firebase: { sign_in_second_factor: 'totp' } });
export const signIn = async () => { throw new Error('x'); };
export const signOut = async () => { authCb?.(null); };
export const resetPassword = async () => {};
export const onAuth = (cb) => { authCb = cb; cb({ uid: as, emailVerified: true, sendEmailVerification: async () => {} }); return () => {}; };
