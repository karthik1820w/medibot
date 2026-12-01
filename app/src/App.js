import React, { useEffect, useRef, useState } from 'react';
import { SafeAreaView, View, Text, TextInput, Pressable, Alert, AppState, PanResponder } from 'react-native';
import JailMonkey from 'jail-monkey';
import FlagSecure from 'react-native-flag-secure-android';
import { initSecurity, onAuth, signIn, signOut, resetPassword, claims, call } from './data/firebase';
import { useQuery, useDoc, patientsQuery, useConnection } from './data/live';
import { user as UT, admin as AT } from './ui/theme';
import { ActionButton, LiveBadge } from './ui/Parts';
import { Patients, Scan, Devices } from './screens/UserScreens';
import { Approvals, Alerts, Audit, Users, AdminDevices } from './screens/AdminScreens';

const IDLE = { user: 15 * 60_000, admin: 5 * 60_000 }; // inactivity auto-logout

export default function App() {
  const [ready, setReady] = useState(false); const [me, setMe] = useState(null); const [tab, setTab] = useState('patients');
  const [sel, setSel] = useState(null); const idle = useRef(Date.now());
  useEffect(() => { initSecurity().then(() => setReady(true)); FlagSecure?.activate?.(); }, []);   // blocks screenshots / app-switcher previews (Android)
  useEffect(() => onAuth(async (u) => {
    if (!u) return setMe(null);
    if (!u.emailVerified) { await u.sendEmailVerification().catch(() => {}); return setMe({ state: 'verify' }); }
    await call('ensureProfile', {}).catch(() => {});
    const c = await claims(true);
    if (c.role === 'admin' && !c.firebase?.sign_in_second_factor) return setMe({ state: 'mfa' });
    if (c.role !== 'user' && c.role !== 'admin') return setMe({ state: 'pending' });
    setMe({ state: 'ok', uid: u.uid, role: c.role });
  }), [ready]);
  useEffect(() => { // idle timer + app lock when backgrounded for too long
    if (me?.state !== 'ok') return; const lim = IDLE[me.role];
    const t = setInterval(() => Date.now() - idle.current > lim && signOut(), 15_000);
    const s = AppState.addEventListener('change', (st) => { if (st === 'active' && Date.now() - idle.current > lim) signOut(); idle.current = Date.now(); });
    return () => { clearInterval(t); s.remove(); };
  }, [me]);

  // Live profile: suspension / role change takes effect immediately (a revoked ID token alone can linger up to 1 h).
  const prof = useDoc(me?.uid ? `users/${me.uid}` : 'users/none', [me?.uid]);
  useEffect(() => {
    if (me?.state === 'ok' && prof.error === 'permission-denied') { signOut(); return; } // rules cut a suspended user off
    if (me?.state !== 'ok' || prof.loading || !prof.data) return;
    if (prof.data.status !== 'active') { signOut(); return; }
    if (prof.data.role !== me.role) claims(true).then((c) => setMe((m) => ({ ...m, role: c.role }))).catch(() => signOut());
  }, [prof.data?.status, prof.data?.role, prof.error]);

  if (!ready) return null;
  if (!me) return <SignIn />;
  if (me.state !== 'ok') return <Gate state={me.state} />;
  const T = me.role === 'admin' ? AT : UT;
  const rooted = JailMonkey.isJailBroken();
  if (rooted && me.role === 'admin') return <Gate state="rooted" />;     // Admin refused on rooted/jailbroken devices
  const tabs = me.role === 'admin' ? ['patients', 'scan', 'approvals', 'users', 'devices', 'alerts', 'audit'] : ['patients', 'scan', 'devices'];
  const screens = { patients: <Patients me={me} T={T} onScan={(p) => { setSel(p); setTab('scan'); }} />, scan: <Scan me={me} T={T} patient={sel} />,
    devices: me.role === 'admin' ? <AdminDevices T={T} /> : <Devices me={me} T={T} />, approvals: <Approvals T={T} />, users: <Users T={T} />, alerts: <Alerts T={T} />, audit: <Audit T={T} /> };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: T.bg }} onTouchStart={() => (idle.current = Date.now())}>
      <Header me={me} T={T} />
      <View style={{ flex: 1 }}>{screens[tab]}</View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', backgroundColor: T.bar }}>
        {tabs.map((t) => <Pressable key={t} accessibilityRole="tab" onPress={() => setTab(t)} style={{ padding: 12, minHeight: 44, borderBottomWidth: 3, borderColor: tab === t ? '#fff' : 'transparent' }}><Text style={{ color: '#fff' }}>{t}</Text></Pressable>)}
        <Pressable onPress={signOut} style={{ padding: 12 }}><Text style={{ color: '#fff' }}>Sign out</Text></Pressable>
      </View>
    </SafeAreaView>);
}
function Header({ me, T }) {
  const { fromCache } = useQuery(() => patientsQuery(me.uid, me.role).limit(1), []);
  return <View style={{ backgroundColor: T.bar, padding: 14, flexDirection: 'row', justifyContent: 'space-between' }}>
    <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700' }}>{me.role === 'admin' ? 'MeditBot · Admin mode' : 'MeditBot'}</Text>
    <LiveBadge state={useConnection(fromCache)} /></View>;
}
function SignIn() {
  const [e, setE] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState('');
  return <SafeAreaView style={{ flex: 1, padding: 24, backgroundColor: UT.bg, justifyContent: 'center' }}>
    <Text style={{ fontSize: 28, fontWeight: '700', color: UT.ink, marginBottom: 20 }}>Sign in to MeditBot</Text>
    <TextInput placeholder="Email" autoCapitalize="none" keyboardType="email-address" textContentType="username" value={e} onChangeText={setE} style={{ borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 10 }} />
    <TextInput placeholder="Password" secureTextEntry textContentType="password" value={p} onChangeText={setP} style={{ borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 10 }} />
    {!!err && <Text accessibilityLiveRegion="polite" style={{ color: UT.warn, marginBottom: 8 }}>{err}</Text>}
    <ActionButton theme={UT} label="Sign in" onPress={async () => { setErr(''); try { await signIn(e.trim(), p); } catch { setErr('Email or password is incorrect, or sign-in is temporarily limited.'); } }} />
    <Pressable onPress={() => { resetPassword(e.trim()); Alert.alert('If an account exists, a reset email is on its way.'); }} style={{ padding: 14 }}><Text style={{ color: UT.accent }}>Reset password</Text></Pressable>
  </SafeAreaView>;
}
const MSG = { verify: 'Check your inbox and verify your email, then sign in again.', mfa: 'Admins must enrol multi-factor authentication. Complete the second-factor step to continue.',
  pending: 'Your account is waiting for admin approval. You\'ll get access as soon as it\'s approved.', rooted: 'Admin access is blocked on rooted or jailbroken devices.' };
const Gate = ({ state }) => <SafeAreaView style={{ flex: 1, padding: 24, justifyContent: 'center', backgroundColor: UT.bg }}>
  <Text style={{ fontSize: 18, color: UT.ink, marginBottom: 16 }}>{MSG[state]}</Text><ActionButton theme={UT} label="Sign out" onPress={signOut} /></SafeAreaView>;
