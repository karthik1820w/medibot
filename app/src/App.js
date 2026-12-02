import React, { useEffect, useRef, useState } from 'react';
import { View, ScrollView, AppState } from 'react-native';
import JailMonkey from 'jail-monkey';
import FlagSecure from 'react-native-flag-secure-android';
import { initSecurity, onAuth, signIn, signUp, signOut, resetPassword, claims, call, reauthenticate, setReauthHandler } from './data/firebase';
import { useQuery, useDoc, useConnection, pendingApprovalsQuery, pendingRequestsQuery } from './data/live';
import { explain } from './data/errors';
import { MODES, C } from './ui/theme';
import { Backdrop, Logo, Card, Txt, Field, Button, Banner } from './ui/Parts';
import { FeedbackProvider, useFeedback } from './ui/Feedback';
import { Shell, NAV } from './ui/Shell';
import { PatientsScreen, PatientDetail, PatientForm } from './screens/Patients';
import { ScanScreen } from './screens/Scan';
import { RequestsScreen } from './screens/Requests';
import { UserDevices, AdminDevices } from './screens/Devices';
import { Approvals, Users, Alerts, Audit } from './screens/Admin';

const IDLE = { user: 15 * 60_000, admin: 5 * 60_000 }; // inactivity auto-logout

export default function App() {
  const [ready, setReady] = useState(false); const [me, setMe] = useState(null); const userRef = useRef(null);
  useEffect(() => { initSecurity().then(() => setReady(true)); FlagSecure?.activate?.(); }, []); // blocks screenshots / app-switcher previews (Android)
  const resolve = async (u) => {
    userRef.current = u;
    if (!u) return setMe(null);
    if (!u.emailVerified) return setMe({ state: 'verify' });
    await call('ensureProfile', {}).catch(() => {});
    const c = await claims(true);
    if (c.role === 'admin' && !c.firebase?.sign_in_second_factor) return setMe({ state: 'mfa' });
    if (c.role !== 'user' && c.role !== 'admin') return setMe({ state: 'pending' });
    setMe({ state: 'ok', uid: u.uid, email: u.email, role: c.role });
  };
  useEffect(() => (ready ? onAuth(resolve) : undefined), [ready]);
  const T = me?.role === 'admin' ? MODES.admin : MODES.user;
  let body;
  if (!ready) body = null;
  else if (!me) body = <Welcome />;
  else if (me.state !== 'ok') body = <Gate state={me.state} retry={() => resolve(userRef.current)} resend={() => userRef.current?.sendEmailVerification?.()} />;
  else if (me.role === 'admin' && JailMonkey.isJailBroken()) body = <Gate state="rooted" />;      // Admin refused on rooted/jailbroken devices
  else body = <Signed me={me} T={T} />;
  return <FeedbackProvider mode={T}>{body}</FeedbackProvider>;
}

const TITLES = { patients: null, patient: 'Patient', patientEdit: 'Edit patient', register: 'Register patient', scan: 'Scan card', requests: 'Service requests', approvals: 'Approvals', users: 'Users', devices: 'Devices', alerts: 'Security alerts', audit: 'Audit log' };

function Signed({ me, T }) {
  const admin = me.role === 'admin'; const { askPassword } = useFeedback();
  const [route, setRoute] = useState({ key: 'patients', params: {} }); const idle = useRef(Date.now());
  const go = (key, params = {}) => setRoute({ key, params });
  const prof = useDoc(`users/${me.uid}`, [me.uid]); const connection = useConnection(prof.fromCache);
  const a = useQuery(pendingApprovalsQuery, [], { skip: !admin }); const r = useQuery(pendingRequestsQuery, [], { skip: !admin });

  useEffect(() => { // sensitive actions ask for the password once, then retry
    setReauthHandler(async () => {
      const pw = await askPassword({ title: 'Confirm it’s you', body: 'This action needs a recent sign-in.' });
      if (!pw) throw { code: 'cancelled' };
      try { await reauthenticate(pw); } catch { throw { code: 'reauth-failed' }; }
    });
    return () => setReauthHandler(null);
  }, []);
  // Live profile: suspension or role change takes effect at once (a revoked ID token alone can linger up to 1 h).
  useEffect(() => {
    if (prof.error === 'permission-denied') { signOut(); return; }
    if (prof.loading || !prof.data) return;
    if (prof.data.status !== 'active') { signOut(); return; }
    if (prof.data.role !== me.role) signOut();
  }, [prof.data?.status, prof.data?.role, prof.error]);
  useEffect(() => { // idle auto-logout (shorter for admins)
    const lim = IDLE[me.role];
    const t = setInterval(() => Date.now() - idle.current > lim && signOut(), 15_000);
    const s = AppState.addEventListener('change', (st) => { if (st === 'active' && Date.now() - idle.current > lim) signOut(); idle.current = Date.now(); });
    return () => { clearInterval(t); s.remove(); };
  }, []);

  const p = route.params; const k = admin || ['patients', 'patient', 'register', 'scan', 'requests', 'devices'].includes(route.key) ? route.key : 'patients';
  const screens = {
    patients: <PatientsScreen me={me} T={T} go={go} />, patient: <PatientDetail me={me} T={T} go={go} id={p.id} />,
    register: <PatientForm me={me} T={T} go={go} />, patientEdit: <PatientForm me={me} T={T} go={go} id={p.id} />,
    scan: <ScanScreen me={me} T={T} go={go} patientId={p.patientId} />, requests: <RequestsScreen me={me} T={T} go={go} patientId={p.patientId} />,
    devices: admin ? <AdminDevices me={me} T={T} /> : <UserDevices me={me} T={T} />,
    approvals: <Approvals me={me} T={T} go={go} />, users: <Users me={me} T={T} />, alerts: <Alerts />, audit: <Audit />,
  };
  const items = NAV[me.role]; const label = (key) => items.find((i) => i.key === key)?.label;
  const active = { patient: 'patients', patientEdit: 'patients', register: admin ? 'patients' : 'register' }[k] ?? k;
  const pending = a.docs.length + r.docs.length;
  return (
    <View style={{ flex: 1 }} onStartShouldSetResponderCapture={() => { idle.current = Date.now(); return false; }}>
      <Shell me={me} T={T} items={items} active={active} badges={{ approvals: pending || undefined }} go={go} connection={connection} onSignOut={signOut} title={TITLES[k] ?? label(k) ?? 'MeditBot'}>
        <View key={`${k}:${JSON.stringify(p)}`}>{screens[k]}</View>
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
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 }}><Logo color={MODES.user.accent} size={42} /><View><Txt v="h2">MeditBot</Txt><Txt v="small">Patient & medication care</Txt></View></View>
          <Txt v="title" accessibilityRole="header" style={{ marginTop: 22, marginBottom: 18, fontSize: 24 }}>{up ? 'Create your account' : 'Sign in to MeditBot'}</Txt>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" textContentType="username" />
          <Field label="Password" value={pw} onChangeText={setPw} secure textContentType={up ? 'newPassword' : 'password'} hint={up ? 'At least 12 characters.' : undefined} />
          {up && <Field label="Confirm password" value={pw2} onChangeText={setPw2} secure />}
          {!!err && <Banner tone="danger">{err}</Banner>}{!!info && <Banner tone="ok">{info}</Banner>}
          <Button label={up ? 'Create account' : 'Sign in'} mode={MODES.user} onPress={submit} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', marginTop: 12, gap: 8 }}>
            <Button label={up ? 'I already have an account' : 'Create an account'} variant="secondary" small mode={MODES.user} onPress={async () => { setMode(up ? 'in' : 'up'); setErr(''); }} />
            {!up && <Button label="Reset password" variant="secondary" small mode={MODES.user} onPress={async () => { await resetPassword(email.trim()); setInfo('If an account exists for that email, a reset link is on its way.'); }} />}
          </View>
          {up && <Txt v="small" style={{ marginTop: 14 }}>New accounts can’t see anything until a care-team admin approves them.</Txt>}
        </Card>
      </ScrollView>
    </View>);
}

const MSG = {
  verify: ['Verify your email', 'We sent you a link. Open it, then sign in again.'],
  mfa: ['Set up multi-factor sign-in', 'Admin accounts must use multi-factor authentication. Complete the second-factor step to continue.'],
  pending: ['Waiting for approval', 'Your account is created. A care-team admin must approve it before you can see anything.'],
  rooted: ['Admin access blocked', 'Admin access is blocked on rooted or jailbroken devices.'],
};
function Gate({ state, retry, resend }) {
  const [t, b] = MSG[state];
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}><Backdrop />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        <Card style={{ width: '100%', maxWidth: 460 }} pad={28}>
          <Logo color={MODES.user.accent} size={42} />
          <Txt v="title" accessibilityRole="header" style={{ marginTop: 18, fontSize: 24 }}>{t}</Txt>
          <Txt style={{ marginTop: 8, marginBottom: 20 }}>{b}</Txt>
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            {(state === 'pending' || state === 'mfa') && retry && <Button label="Check again" mode={MODES.user} onPress={retry} />}
            {state === 'verify' && <Button label="Resend email" mode={MODES.user} onPress={async () => resend?.()} />}
            <Button label="Sign out" variant="secondary" mode={MODES.user} onPress={signOut} />
          </View>
        </Card>
      </View>
    </View>);
}
