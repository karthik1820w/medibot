import { useEffect, useRef, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import database from '@react-native-firebase/database';
import { profileRef } from './firebase';

const ref = (path) => database().ref(path);
const rows = (snapshot) => {
  const value = snapshot.val();
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).map(([id, data]) => ({ id, ...data }));
};

export function useDoc(path, deps = []) {
  const [state, set] = useState({ data: null, loading: !!path, error: null });
  useEffect(() => {
    if (!path) { set({ data: null, loading: false, error: null }); return undefined; }
    let target;
    try { target = path.includes('/') ? ref(path) : profileRef(path); }
    catch (error) { set({ data: null, loading: false, error }); return undefined; }
    let active = true;
    set((current) => ({ ...current, loading: true, error: null }));
    const onValue = (snapshot) => {
      if (active) set({ data: snapshot.exists() ? { id: snapshot.key, ...snapshot.val() } : null, loading: false, error: null });
    };
    const onError = (error) => { if (active) set({ data: null, loading: false, error }); };
    target.on('value', onValue, onError);
    return () => { active = false; target.off('value', onValue); };
  }, [path, ...deps]);
  return state;
}

export function useQuery(queryFn, deps = [], options = {}) {
  const [state, set] = useState({ docs: [], loading: !options.skip, error: null });
  const queryRef = useRef(queryFn);
  queryRef.current = queryFn;
  useEffect(() => {
    if (options.skip) { set({ docs: [], loading: false, error: null }); return undefined; }
    let target;
    try { target = typeof queryRef.current === 'function' ? queryRef.current() : queryRef.current; }
    catch (error) { set({ docs: [], loading: false, error }); return undefined; }
    if (!target) { set({ docs: [], loading: false, error: null }); return undefined; }
    let active = true;
    set((current) => ({ ...current, loading: true, error: null }));
    const onValue = (snapshot) => { if (active) set({ docs: rows(snapshot), loading: false, error: null }); };
    const onError = (error) => { if (active) set({ docs: [], loading: false, error }); };
    target.on('value', onValue, onError);
    return () => { active = false; target.off('value', onValue); };
  }, [options.skip, ...deps]);
  return state;
}

export function useReaderHeartbeats(devices, enabled = true) {
  const ids = devices.map((device) => device.id);
  const key = ids.join('\u0000');
  const [state, set] = useState({ lastSeenAt: {}, loading: enabled, error: null });
  useEffect(() => {
    if (!enabled || ids.length === 0) {
      set({ lastSeenAt: {}, loading: false, error: null });
      return undefined;
    }
    let active = true;
    const received = new Set();
    const lastSeenAt = {};
    const listeners = ids.map((id) => {
      const target = ref(`devices/${id}/lastSeenAt`);
      const onValue = (snapshot) => {
        if (!active) return;
        lastSeenAt[id] = snapshot.val();
        received.add(id);
        set({ lastSeenAt: { ...lastSeenAt }, loading: received.size < ids.length, error: null });
      };
      const onError = (error) => {
        if (active) set((current) => ({ ...current, loading: false, error }));
      };
      target.on('value', onValue, onError);
      return () => target.off('value', onValue);
    });
    set({ lastSeenAt: {}, loading: true, error: null });
    return () => {
      active = false;
      listeners.forEach((unsubscribe) => unsubscribe());
    };
  }, [enabled, key]);
  return state;
}

export function useConnection() {
  const [connected, setConnected] = useState(true);
  useEffect(() => NetInfo.addEventListener((state) => setConnected(!!state.isConnected)), []);
  return connected ? 'live' : 'offline';
}

export function useTick(ms = 1000) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), ms);
    return () => clearInterval(timer);
  }, [ms]);
}

export const patientsQuery = (uid, role) => ref(role === 'admin' ? 'patients' : `userPatients/${uid}`);
export const cardsQuery = (uid, role, patientId) => ref(`patientCards/${patientId}`);
export const allCardsQuery = () => ref('cards');
export const serviceRequestsQuery = (uid, role) => ref(role === 'admin' ? 'serviceRequests' : `userRequests/${uid}`);
export const medicationIntakesQuery = (patientId) => ref(`medicationIntakes/${patientId}`);
export const devicesQuery = (role) => ref(role === 'admin' ? 'devices' : 'readerDirectory');
export const usersQuery = () => ref('users');
export const pendingApprovalsQuery = () => ref('approvals');
export const pendingRequestsQuery = () => ref('serviceRequests').orderByChild('status').equalTo('pending');
export function useUsersMap(enabled) {
  const { docs } = useQuery(usersQuery, [], { skip: !enabled });
  return Object.fromEntries(docs.map((user) => [user.id, user]));
}

export const fmt = (timestamp) => (typeof timestamp === 'number' ? new Date(timestamp).toLocaleString() : '');
export const byNewest = (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0);
export const byName = (a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''));
export const isOnline = (device) => Number(device.lastSeenAt) > 0 && Date.now() - Number(device.lastSeenAt) < 90_000;
