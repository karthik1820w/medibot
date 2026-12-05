import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, ScrollView, AppState } from 'react-native';
import { initSecurity, onAuth, loadAccount, signIn, signUp, signOut, resetPassword } from './data/firebase';
import { useConnection } from './data/live';
import { MODES, C } from './ui/theme';
import { Backdrop, Logo, Card, Txt, Field, Button, Banner } from './ui/Parts';
import { FeedbackProvider } from './ui/Feedback';
import { Shell } from './ui/Shell';
import { PatientsScreen, PatientDetail, PatientForm } from './screens/Patients';
import { ScanScreen } from './screens/Scan';
import { RequestsScreen } from './screens/Requests';
import { UserDevices } from './screens/Devices';
import { Approvals, Users } from './screens/Admin';

const IDLE = 15 * 60_000;

export default function App() {
  const [ready, setReady] = useState(false); const [initError, setInitError] = useState(false); const [appCheckError, setAppCheckError] = useState(false); const [me, setMe] = useState(null); const userRef = useRef(null);
  const initialize = useCallback(async () => {
    setReady(false); setInitError(false); setAppCheckError(false);
    try { await initSecurity(); }
    catch (error) {
      console.error('Firebase App Check initialization failed', error);
      setAppCheckError(true);
    }
    try { await signOut(); setReady(true); }
    catch (error) {
      console.error('Firebase authentication initialization failed', error);
      setInitError(true);
    }
  }, []);
  useEffect(() => { initialize(); }, [initialize]);
  const resolve = (u) => {
    userRef.current = u;
    if (!u) return setMe(null);
    if (!u.emailVerified) return setMe({ state: 'verify' });
    setMe({ state: 'loading' });
    loadAccount(u).then((account) => {
      if (userRef.current?.uid === u.uid) setMe(account ? { state: 'ok', ...account } : null);
    }).catch(() => {
      if (userRef.current?.uid === u.uid) setMe({ state: 'account-error' });
    });
  };
  useEffect(() => (ready ? onAuth(resolve) : undefined), [ready]);
  const T = me?.role === 'admin' ? MODES.admin : MODES.user;
  let body;
  if (initError) body = <FirebaseSetupFailure retry={initialize} />;
  else if (!ready) body = null;
  else if (!me) body = <Welcome />;
  else if (me.state !== 'ok') body = me.state === 'loading' ? null : <Gate state={me.state} resend={() => userRef.current?.sendEmailVerification?.()} />;
  else body = <Signed me={me} T={T} />;
  return (
    <FeedbackProvider mode={T}>
      <View style={{ flex: 1 }}>
        {appCheckError && ready && (
          <View style={{ paddingHorizontal: 16, paddingTop: 12, backgroundColor: C.bg }}>
            <Banner tone="danger">App Check could not start. Firebase sign-in remains available, but Firebase may reject protected requests until App Check is configured.</Banner>
            <Button label="Retry App Check" mode={T} onPress={initialize} />
          </View>
        )}
        {body}
      </View>
    </FeedbackProvider>
  );
}

function FirebaseSetupFailure({ retry }) {
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}><Backdrop />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <Card style={{ width: '100%', maxWidth: 460 }} pad={28}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Logo size={42} /><Txt v="h2">MediBot</Txt></View>
          <Txt v="title" accessibilityRole="header" style={{ marginTop: 18, fontSize: 24 }}>Firebase unavailable</Txt>
          <Txt style={{ marginTop: 8, marginBottom: 20 }}>The app could not start Firebase Authentication. Check the Android Firebase config and internet connection, then retry.</Txt>
          <Button label="Retry" mode={MODES.user} onPress={retry} />
        </Card>
      </View>
    </View>);
}

const TITLES = {
  patients: 'Patients', patient: 'Patient record', patientEdit: 'Edit profile', register: 'Add patient',
  scan: 'Scan RFID Card', requests: 'Service requests', devices: 'Devices',
  users: 'Users', approvals: 'Approvals',
};

function Signed({ me, T }) {
  const [routes, setRoutes] = useState([{ key: 'patients', params: {} }]); const idle = useRef(Date.now());
  const route = routes[routes.length - 1];
  const go = useCallback((key, params = {}) => {
    setRoutes((stack) => {
      let existing = -1;
      stack.forEach((item, index) => {
        if (item.key === key && JSON.stringify(item.params) === JSON.stringify(params)) existing = index;
      });
      return existing >= 0 ? stack.slice(0, existing + 1) : [...stack, { key, params }];
    });
  }, []);
  const goBack = useCallback(() => {
    if (routes.length < 2) return false;
    setRoutes((stack) => stack.slice(0, -1));
    return true;
  }, [routes.length]);
  const connection = useConnection();
  useEffect(() => {
    const t = setInterval(() => Date.now() - idle.current > IDLE && signOut(), 15_000);
    const s = AppState.addEventListener('change', (st) => { if (st === 'active' && Date.now() - idle.current > IDLE) signOut(); idle.current = Date.now(); });
    return () => { clearInterval(t); s.remove(); };
  }, []);

  const p = route.params;
  const userItems = [
    { key: 'patients', label: 'My profile' },
    { key: 'scan', label: 'Scan RFID Card' },
    { key: 'requests', label: 'Service requests' },
    { key: 'devices', label: 'Devices' },
  ];
  const adminItems = [
    { key: 'patients', label: 'All patients' },
    { key: 'users', label: 'Users' },
    { key: 'scan', label: 'Register RFID Card' },
    { key: 'requests', label: 'Service requests' },
    { key: 'approvals', label: 'Approvals' },
  ];
  const items = me.role === 'admin' ? adminItems : userItems;
  const allowed = new Set(items.map((item) => item.key).concat(['patient', 'patientEdit', 'register']));
  const k = allowed.has(route.key) ? route.key : 'patients';
  let screen;
  if (k === 'patients') screen = <PatientsScreen me={me} T={T} go={go} />;
  else if (k === 'patient') screen = <PatientDetail me={me} T={T} go={go} id={p.id} />;
  else if (k === 'patientEdit' || k === 'register') screen = <PatientForm me={me} T={T} go={go} id={p.id} />;
  else if (k === 'scan') screen = <ScanScreen me={me} T={T} go={go} patientId={p.patientId} />;
  else if (k === 'requests') screen = <RequestsScreen me={me} T={T} go={go} patientId={p.patientId} />;
  else if (k === 'devices') screen = <UserDevices me={me} T={T} />;
  else if (k === 'users') screen = <Users me={me} T={T} />;
  else if (k === 'approvals') screen = <Approvals me={me} T={T} go={go} />;
  const active = k === 'patient' || k === 'patientEdit' ? 'patients' : k;
  return (
    <View style={{ flex: 1 }} onStartShouldSetResponderCapture={() => { idle.current = Date.now(); return false; }}>
      <Shell me={me} T={T} items={items} active={active} go={go} onBack={goBack} connection={connection} onSignOut={signOut} title={k === 'scan' && me.role === 'admin' ? 'Register RFID Card' : TITLES[k] ?? 'My profile'}>
        <View key={`${k}:${JSON.stringify(p)}`}>{screen}</View>
      </Shell>
    </View>);
}

function Welcome() {
  const [mode, setMode] = useState('in'); const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [err, setErr] = useState(''); const [info, setInfo] = useState('');
  const up = mode === 'up';
  const submit = async () => {
    setErr(''); setInfo('');
    if (!email.trim() || !pw) return setErr('Enter your email and password.');
    if (up && pw.length < 12) return setErr('Use at least 12 characters for your password.');
    if (up && pw !== pw2) return setErr('The two passwords don’t match.');
    try { await (up ? signUp(email.trim(), pw) : signIn(email.trim(), pw)); }
    catch { setErr(up ? 'We couldn’t create that account. Check the details and try again.' : 'Email or password is incorrect, or sign-in is temporarily limited.'); }
  };
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}><Backdrop />
      <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <Card style={{ width: '100%', maxWidth: 440 }} pad={28}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 }}><Logo size={42} /><View><Txt v="h2">MediBot</Txt><Txt v="small">Caring for You, 24/7</Txt></View></View>
          <Txt v="title" accessibilityRole="header" style={{ marginTop: 22, marginBottom: 18, fontSize: 24 }}>{up ? 'Create your account' : 'Sign in to MediBot'}</Txt>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" textContentType="username" />
          <Field label="Password" value={pw} onChangeText={setPw} secure textContentType={up ? 'newPassword' : 'password'} hint={up ? 'At least 12 characters.' : undefined} />
          {up && <Field label="Confirm password" value={pw2} onChangeText={setPw2} secure />}
          {!!err && <Banner tone="danger">{err}</Banner>}{!!info && <Banner tone="ok">{info}</Banner>}
          <Button label={up ? 'Create account' : 'Sign in'} mode={MODES.user} onPress={submit} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', marginTop: 12, gap: 8 }}>
            <Button label={up ? 'I already have an account' : 'Create an account'} variant="secondary" small mode={MODES.user} onPress={async () => { setMode(up ? 'in' : 'up'); setErr(''); }} />
            {!up && <Button label="Reset password" variant="secondary" small mode={MODES.user} onPress={async () => { await resetPassword(email.trim()); setInfo('If an account exists for that email, a reset link is on its way.'); }} />}
          </View>
          {up && <Txt v="small" style={{ marginTop: 14 }}>Verify your email before saving health information. Admin access is granted separately by the project owner.</Txt>}
        </Card>
      </ScrollView>
    </View>);
}

const MSG = {
  verify: ['Verify your email', 'We sent you a link. Open it, then sign in again.'],
  'account-error': ['Could not load your account', 'Check your connection and Realtime Database rules, then sign in again.'],
};
function Gate({ state, resend }) {
  const [t, b] = MSG[state];
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}><Backdrop />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <Card style={{ width: '100%', maxWidth: 460 }} pad={28}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Logo size={42} /><Txt v="h2">MediBot</Txt></View>
          <Txt v="title" accessibilityRole="header" style={{ marginTop: 18, fontSize: 24 }}>{t}</Txt>
          <Txt style={{ marginTop: 8, marginBottom: 20 }}>{b}</Txt>
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            {state === 'verify' && <Button label="Resend email" mode={MODES.user} onPress={async () => resend?.()} />}
            <Button label="Sign out" variant="secondary" mode={MODES.user} onPress={signOut} />
          </View>
        </Card>
      </View>
    </View>);
}
