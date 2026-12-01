import { useEffect, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { col } from './firebase';

// Scoped listener: detaches on unmount, limited by query. Server-confirmed data only.
export function useQuery(buildQuery, deps) {
  const [state, set] = useState({ docs: [], loading: true, error: null, fromCache: false });
  useEffect(() => {
    set((s) => ({ ...s, loading: true }));
    const off = buildQuery().onSnapshot({ includeMetadataChanges: true },
      (snap) => set({ docs: snap.docs.map((d) => ({ id: d.id, ...d.data() })), loading: false, error: null, fromCache: snap.metadata.fromCache }),
      (error) => set({ docs: [], loading: false, error, fromCache: false }));
    return off;
  }, deps);
  return state;
}
export function useDoc(path, deps) {
  const [s, set] = useState({ data: null, loading: true, error: null });
  useEffect(() => col(path.split('/')[0]).doc(path.split('/')[1]).onSnapshot((d) => set({ data: d.exists ? { id: d.id, ...d.data() } : null, loading: false }), (e) => set({ data: null, loading: false, error: e?.code })), deps);
  return s;
}
// live | reconnecting | offline
export function useConnection(fromCache) {
  const [net, setNet] = useState(true);
  useEffect(() => NetInfo.addEventListener((s) => setNet(!!s.isConnected)), []);
  return !net ? 'offline' : fromCache ? 'reconnecting' : 'live';
}
export const patientsQuery = (uid, role) => role === 'admin' ? col('patients').orderBy('nameLower').limit(200)
  : col('patients').where('ownerUserId', '==', uid).orderBy('nameLower').limit(200);
export const cardsQuery = (uid, role, patientId) => {
  let q = col('cardRegistrations'); if (role !== 'admin') q = q.where('ownerUserId', '==', uid);
  return q.where('patientId', '==', patientId).limit(50);
};
export const devicesQuery = (uid, role) => role === 'admin' ? col('devices').limit(50) : col('devices').where('assignedUserIds', 'array-contains', uid);
export const approvalsQuery = () => col('approvalRequests').where('status', '==', 'pending').limit(100);
export const alertsQuery = () => col('securityAlerts').orderBy('at', 'desc').limit(50);
export const auditQuery = () => col('auditLogs').orderBy('at', 'desc').limit(100);
// A device going silent produces no new Firestore write, so "offline" must be time-driven:
// useTick() re-renders on an interval so isOnline() is re-evaluated without any snapshot.
export const isOnline = (d, now = Date.now()) => !!d.lastSeenAt && now - d.lastSeenAt.toMillis() < 90_000;
export function useTick(ms = window?.__TICK_MS ?? 5000) { const [, set] = useState(0); useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]); }
