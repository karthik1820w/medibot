import { useEffect, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { col } from './firebase';

// Scoped listener: detaches on unmount, limited by query. Shows server-confirmed data only.
export function useQuery(buildQuery, deps, { skip = false } = {}) {
  const [state, set] = useState({ docs: [], loading: !skip, error: null, fromCache: false });
  useEffect(() => {
    if (skip) { set({ docs: [], loading: false, error: null, fromCache: false }); return undefined; }
    set((s) => ({ ...s, loading: true }));
    return buildQuery().onSnapshot({ includeMetadataChanges: true },
      (snap) => set({ docs: snap.docs.map((d) => ({ id: d.id, ...d.data() })), loading: false, error: null, fromCache: snap.metadata.fromCache }),
      (error) => set({ docs: [], loading: false, error, fromCache: false }));
  }, [...deps, skip]);
  return state;
}
export function useDoc(path, deps = []) {
  const [s, set] = useState({ data: null, loading: !!path, error: null, fromCache: false });
  useEffect(() => {
    if (!path) { set({ data: null, loading: false, error: null, fromCache: false }); return undefined; }
    const [c, id] = path.split('/'); set((x) => ({ ...x, loading: true }));
    return col(c).doc(id).onSnapshot({ includeMetadataChanges: true },
      (d) => set({ data: d.exists ? { id: d.id, ...d.data() } : null, loading: false, error: null, fromCache: !!d.metadata?.fromCache }),
      (e) => set({ data: null, loading: false, error: e?.code ?? 'error', fromCache: false }));
  }, [path, ...deps]);
  return s;
}
// live | reconnecting | offline
export function useConnection(fromCache) {
  const [net, setNet] = useState(true);
  useEffect(() => NetInfo.addEventListener((s) => setNet(!!s.isConnected)), []);
  return !net ? 'offline' : fromCache ? 'reconnecting' : 'live';
}

// Queries are constrained exactly as the Firestore rules require (owner/requester/assignee), so a user can never ask for more.
export const patientsQuery = (uid, role) => role === 'admin' ? col('patients').limit(500) : col('patients').where('ownerUserId', '==', uid).limit(500);
export const cardsQuery = (uid, role, patientId) => { let q = col('cardRegistrations'); if (role !== 'admin') q = q.where('ownerUserId', '==', uid); return q.where('patientId', '==', patientId).limit(50); };
export const devicesQuery = (uid, role) => role === 'admin' ? col('devices').limit(50) : col('devices').where('assignedUserIds', 'array-contains', uid);
export const serviceRequestsQuery = (uid, role, patientId) => {
  let q = col('serviceRequests'); if (role !== 'admin') q = q.where('requestedBy', '==', uid); if (patientId) q = q.where('patientId', '==', patientId); return q.limit(200); };
export const pendingApprovalsQuery = () => col('approvalRequests').where('status', '==', 'pending').limit(100);
export const pendingRequestsQuery = () => col('serviceRequests').where('status', '==', 'pending').limit(100);
export const usersQuery = () => col('users').limit(500);
export const alertsQuery = () => col('securityAlerts').orderBy('at', 'desc').limit(50);
export const auditQuery = () => col('auditLogs').orderBy('at', 'desc').limit(100);

// A device that goes silent produces no write, so "offline" is time-driven: useTick() re-renders on an interval.
export const isOnline = (d, now = Date.now()) => !!d.lastSeenAt && now - d.lastSeenAt.toMillis() < 90_000;
export function useTick(ms = (typeof window !== 'undefined' && window.__TICK_MS) || 5000) { const [, set] = useState(0); useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]); }

export const fmt = (ts) => (ts?.toDate ? ts.toDate().toLocaleString() : '');
export const byName = (a, b) => (a.nameLower ?? '').localeCompare(b.nameLower ?? '');
export const byNewest = (a, b) => (b.createdAt?.toMillis?.() ?? Infinity) - (a.createdAt?.toMillis?.() ?? Infinity);
// uid -> email (admin only; users cannot read other accounts)
export function useUsersMap(enabled) {
  const { docs } = useQuery(usersQuery, [], { skip: !enabled });
  return Object.fromEntries(docs.map((u) => [u.id, u]));
}
