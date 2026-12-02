// Single module for Firebase access. UI never calls Firebase directly.
import auth from '@react-native-firebase/auth';
import firestore from '@react-native-firebase/firestore';
import functions from '@react-native-firebase/functions';
import appCheck from '@react-native-firebase/app-check';

export async function initSecurity() {
  const p = appCheck().newReactNativeFirebaseAppCheckProvider();
  p.configure({ android: { provider: __DEV__ ? 'debug' : 'playIntegrity' }, apple: { provider: __DEV__ ? 'debug' : 'appAttestWithDeviceCheckFallback' } });
  await appCheck().initializeAppCheck({ provider: p, isTokenAutoRefreshEnabled: true });
  firestore().settings({ persistence: false }); // no patient data cached unencrypted on disk
  if (__DEV__ && process.env.USE_EMULATOR) { auth().useEmulator('http://10.0.2.2:9099'); firestore().useEmulator('10.0.2.2', 8080); functions('europe-west1').useEmulator('10.0.2.2', 5001); }
}
const fns = functions('europe-west1');
let reauthHandler = null;
export const setReauthHandler = (fn) => { reauthHandler = fn; };

// Callable wrapper: when the backend asks for a fresh sign-in (sensitive action), prompt once, then retry once.
export const call = async (name, data, retried = false) => {
  try { return (await fns.httpsCallable(name)(data)).data; }
  catch (e) {
    const err = { code: e.code?.replace('functions/', '') ?? 'internal', details: e.details, message: e.message };
    if (!retried && err.code === 'failed-precondition' && err.message === 'reauth-required' && reauthHandler) { await reauthHandler(); return call(name, data, true); }
    throw err;
  }
};
export const reauthenticate = async (password) => {
  const u = auth().currentUser;
  await u.reauthenticateWithCredential(auth.EmailAuthProvider.credential(u.email, password));
  await u.getIdToken(true); // refresh so auth_time is current
};
export const col = (name) => firestore().collection(name);
export const claims = async (force = false) => (await auth().currentUser.getIdTokenResult(force)).claims;
export const signIn = (e, p) => auth().signInWithEmailAndPassword(e, p);
export const signUp = async (e, p) => { const c = await auth().createUserWithEmailAndPassword(e, p); await c.user.sendEmailVerification(); return c; };
export const signOut = () => auth().signOut();
export const resetPassword = (e) => auth().sendPasswordResetEmail(e).catch(() => {}); // never reveal if account exists
export const onAuth = (cb) => auth().onAuthStateChanged(cb);
