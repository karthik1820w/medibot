import React, { useEffect, useRef, useState } from 'react';
import { SafeAreaView, View, Text, TextInput, Pressable, Alert, AppState, useWindowDimensions } from 'react-native';
import JailMonkey from 'jail-monkey';
import FlagSecure from 'react-native-flag-secure-android';
import { initSecurity, onAuth, signIn, signOut, resetPassword, claims, call } from './data/firebase';
import { useQuery, useDoc, patientsQuery, useConnection } from './data/live';
import { user as UT, admin as AT } from './ui/theme';
import { ActionButton, LiveBadge } from './ui/Parts';
import { Patients, Scan, Devices } from './screens/UserScreens';
import { Approvals, Alerts, Audit, Users, AdminDevices } from './screens/AdminScreens';

const IDLE = { user: 15 * 60_000, admin: 5 * 60_000 }; // inactivity auto-logout
const NAV = {
  patients: { label: 'Patients', icon: 'P' },
  scan: { label: 'Scan & register', icon: 'R' },
  approvals: { label: 'Approvals', icon: 'A' },
  users: { label: 'Users', icon: 'U' },
  devices: { label: 'Devices', icon: 'D' },
  alerts: { label: 'Alerts', icon: '!' },
  audit: { label: 'Audit log', icon: 'L' },
};

export default function App() {
  const [ready, setReady] = useState(false); const [me, setMe] = useState(null); const [tab, setTab] = useState('patients');
  const [sel, setSel] = useState(null); const [menuOpen, setMenuOpen] = useState(false); const idle = useRef(Date.now());
  const { width } = useWindowDimensions(); const wide = width >= 980;
  useEffect(() => setMenuOpen(wide), [wide]);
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
  const selectTab = (next) => { setTab(next); if (!wide) setMenuOpen(false); };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: T.bg }} onTouchStart={() => (idle.current = Date.now())}>
      <Header me={me} T={T} menuOpen={menuOpen} onMenu={() => setMenuOpen((open) => !open)} />
      <View style={{ flex: 1, flexDirection: 'row' }}>
        {wide && menuOpen && <Navigation tabs={tabs} tab={tab} T={T} onSelect={selectTab} />}
        <View style={{ flex: 1, alignItems: 'center', backgroundColor: T.bg }}>
          <View style={{ flex: 1, width: '100%', maxWidth: 1240 }}>{screens[tab]}</View>
        </View>
      </View>
      {!wide && menuOpen && <View style={{ position: 'absolute', top: 66, left: 0, right: 0, bottom: 0, zIndex: 20, flexDirection: 'row' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close navigation" onPress={() => setMenuOpen(false)} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(12, 31, 38, 0.42)' }} />
        <Navigation tabs={tabs} tab={tab} T={T} onSelect={selectTab} />
      </View>}
    </SafeAreaView>);
}
function Navigation({ tabs, tab, T, onSelect }) {
  return <View style={{ width: 252, padding: 16, backgroundColor: T.surface, borderRightWidth: 1, borderColor: T.line, justifyContent: 'space-between' }}>
    <View>
      <Text style={{ color: T.mute, fontSize: 11, fontWeight: '700', letterSpacing: 1.2, marginBottom: 14 }}>WORKSPACE</Text>
      {tabs.map((t) => {
        const active = tab === t;
        return <Pressable key={t} accessibilityRole="tab" accessibilityLabel={t} accessibilityState={{ selected: active }} onPress={() => onSelect(t)}
          style={{ minHeight: 48, paddingHorizontal: 12, marginBottom: 5, borderRadius: 10, flexDirection: 'row', alignItems: 'center', backgroundColor: active ? '#E5F3F2' : 'transparent' }}>
          <View style={{ width: 28, height: 28, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? T.accent : '#EEF3F4', marginRight: 11 }}>
            <Text style={{ color: active ? '#fff' : T.mute, fontWeight: '700', fontSize: 12 }}>{NAV[t].icon}</Text>
          </View>
          <Text style={{ color: active ? T.ink : T.mute, fontWeight: active ? '700' : '500', fontSize: 14 }}>{NAV[t].label}</Text>
        </Pressable>;
      })}
    </View>
    <Text style={{ color: T.mute, fontSize: 12, lineHeight: 18 }}>Patient information is restricted to authorized accounts.</Text>
  </View>;
}
function Header({ me, T, menuOpen, onMenu }) {
  const { fromCache } = useQuery(() => patientsQuery(me.uid, me.role).limit(1), []);
  return <View style={{ minHeight: 66, backgroundColor: T.surface, paddingHorizontal: 18, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: T.line }}>
    <Pressable accessibilityRole="button" accessibilityLabel={menuOpen ? 'Close navigation' : 'Open navigation'} onPress={onMenu}
      style={{ width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EDF4F5', marginRight: 14 }}>
      <Text style={{ color: T.ink, fontSize: 21, fontWeight: '600' }}>☰</Text>
    </Pressable>
    <View style={{ flex: 1 }}>
      <Text style={{ color: T.ink, fontSize: 18, fontWeight: '700' }}>{me.role === 'admin' ? 'MeditBot · Admin mode' : 'MeditBot'}</Text>
      <Text style={{ color: T.mute, fontSize: 12, marginTop: 2 }}>Secure clinical care workspace</Text>
    </View>
    <LiveBadge state={useConnection(fromCache)} />
    <Pressable accessibilityRole="button" onPress={signOut} style={{ minHeight: 42, justifyContent: 'center', paddingHorizontal: 12, marginLeft: 10 }}>
      <Text style={{ color: T.ink, fontSize: 14, fontWeight: '600' }}>Sign out</Text>
    </Pressable>
  </View>;
}
function SignIn() {
  const [e, setE] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState('');
  return <SafeAreaView style={{ flex: 1, padding: 24, backgroundColor: UT.bg, justifyContent: 'center', alignItems: 'center' }}>
    <View style={{ width: '100%', maxWidth: 440, padding: 28, backgroundColor: UT.surface, borderRadius: 20, borderWidth: 1, borderColor: UT.line }}>
      <Text style={{ color: UT.accent, fontSize: 12, fontWeight: '700', letterSpacing: 1.3, marginBottom: 10 }}>SECURE CARE ACCESS</Text>
      <Text style={{ fontSize: 28, fontWeight: '700', color: UT.ink, marginBottom: 8 }}>Sign in to MeditBot</Text>
      <Text style={{ color: UT.mute, marginBottom: 22 }}>Your account provides access only to records authorized for your role.</Text>
      <TextInput placeholder="Email" autoCapitalize="none" keyboardType="email-address" textContentType="username" value={e} onChangeText={setE} style={inputStyle(UT)} />
      <TextInput placeholder="Password" secureTextEntry textContentType="password" value={p} onChangeText={setP} style={inputStyle(UT)} />
      {!!err && <Text accessibilityLiveRegion="polite" style={{ color: UT.warn, marginBottom: 8 }}>{err}</Text>}
      <ActionButton theme={UT} label="Sign in" onPress={async () => { setErr(''); try { await signIn(e.trim(), p); } catch { setErr('Email or password is incorrect, or sign-in is temporarily limited.'); } }} />
      <Pressable onPress={() => { resetPassword(e.trim()); Alert.alert('If an account exists, a reset email is on its way.'); }} style={{ padding: 14, alignItems: 'center' }}><Text style={{ color: UT.accent, fontWeight: '600' }}>Reset password</Text></Pressable>
    </View>
  </SafeAreaView>;
}
const inputStyle = (T) => ({ minHeight: 48, borderWidth: 1, borderColor: T.line, borderRadius: 10, paddingHorizontal: 13, paddingVertical: 11, marginBottom: 12, color: T.ink, backgroundColor: '#FBFDFD' });
const MSG = { verify: 'Check your inbox and verify your email, then sign in again.', mfa: 'Admins must enrol multi-factor authentication. Complete the second-factor step to continue.',
  pending: 'Your account is waiting for admin approval. You\'ll get access as soon as it\'s approved.', rooted: 'Admin access is blocked on rooted or jailbroken devices.' };
const Gate = ({ state }) => <SafeAreaView style={{ flex: 1, padding: 24, justifyContent: 'center', backgroundColor: UT.bg }}>
  <Text style={{ fontSize: 18, color: UT.ink, marginBottom: 16 }}>{MSG[state]}</Text><ActionButton theme={UT} label="Sign out" onPress={signOut} /></SafeAreaView>;
