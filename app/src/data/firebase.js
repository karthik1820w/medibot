// Single module for Firebase access. UI never calls Firebase directly.
import auth from '@react-native-firebase/auth';
import database from '@react-native-firebase/database';
import appCheck from '@react-native-firebase/app-check';
import { normalizeCardUid } from './cardUid';
import { formatLocalDate, isMedicationDue, normalizeScheduledTime, normalizeStartDate } from './medicationSchedule';

const db = () => database().ref();
const error = (code, message) => Object.assign(new Error(message), { code });
const userRef = (uid) => database().ref(`users/${uid}`);
const isVerified = (user) => !!user && user.emailVerified;
const validId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

async function requireUser() {
  const user = auth().currentUser;
  if (!isVerified(user)) throw error('email-not-verified', 'Verify your email before using patient data.');
  const status = await userRef(user.uid).child('status').once('value');
  if (status.val() === 'suspended') throw error('permission-denied', 'This account has been suspended.');
  return user;
}

export async function loadAccount(user) {
  if (!user || !user.emailVerified) return null;
  const accountRef = userRef(user.uid);
  const account = await accountRef.once('value');
  if (!account.exists()) {
    await accountRef.set({ email: user.email ?? '', status: 'active', role: 'user', createdAt: Date.now() });
  } else if (!account.child('status').exists()) {
    await accountRef.child('status').set('active');
  }
  const [adminSnapshot, statusSnapshot] = await Promise.all([
    database().ref(`adminUids/${user.uid}`).once('value'),
    accountRef.child('status').once('value'),
  ]);
  if (statusSnapshot.val() === 'suspended') {
    await auth().signOut();
    return null;
  }
  const role = adminSnapshot.val() === true ? 'admin' : 'user';
  const roleSnapshot = await accountRef.child('role').once('value');
  if (roleSnapshot.val() !== role) await accountRef.child('role').set(role);
  const patientSnapshot = await profileRef(user.uid).once('value');
  if (patientSnapshot.exists()) {
    const oldPatient = patientSnapshot.val();
    if (!oldPatient.ownerUserId || !oldPatient.patientCode || !oldPatient.version || typeof oldPatient.archived !== 'boolean') {
      const patient = {
        ...oldPatient,
        ownerUserId: user.uid,
        patientCode: oldPatient.patientCode ?? user.uid,
        createdAt: oldPatient.createdAt ?? Date.now(),
        updatedAt: oldPatient.updatedAt ?? Date.now(),
        version: oldPatient.version ?? 1,
        archived: oldPatient.archived ?? false,
      };
      await db().update({
        [`patients/${user.uid}`]: patient,
        [`userPatients/${user.uid}/${user.uid}`]: patient,
      });
    }
  }
  return {
    uid: user.uid,
    email: user.email ?? '',
    role,
  };
}

export async function initSecurity() {
  if (__DEV__ && process.env.USE_EMULATOR) {
    auth().useEmulator('http://10.0.2.2:9099');
    database().useEmulator('10.0.2.2', 9000);
  }
  const p = appCheck().newReactNativeFirebaseAppCheckProvider();
  p.configure({ android: { provider: __DEV__ ? 'debug' : 'playIntegrity' }, apple: { provider: __DEV__ ? 'debug' : 'appAttestWithDeviceCheckFallback' } });
  await appCheck().initializeAppCheck({ provider: p, isTokenAutoRefreshEnabled: true });
}
export const profileRef = (uid) => database().ref(`patients/${uid}`);
export const saveProfile = async (uid, profile) => {
  const user = await requireUser();
  if (user.uid !== uid) throw error('permission-denied', 'You can only save your own profile.');
  const existing = await profileRef(uid).once('value');
  const current = existing.val() ?? {};
  const patient = {
    ...profile,
    ownerUserId: uid,
    patientCode: current.patientCode ?? uid,
    createdAt: current.createdAt ?? profile.createdAt ?? Date.now(),
    updatedAt: profile.updatedAt ?? Date.now(),
    version: (current.version ?? 0) + 1,
    archived: current.archived ?? false,
  };
  await db().update({
    [`patients/${uid}`]: patient,
    [`userPatients/${uid}/${uid}`]: patient,
  });
};

function validatePatient(data) {
  if (!data || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 80) {
    throw error('invalid-argument', 'Enter a patient name of 1–80 characters.');
  }
  if (typeof (data.condition ?? '') !== 'string' || (data.condition ?? '').length > 300
      || typeof (data.notes ?? '') !== 'string' || (data.notes ?? '').length > 500) {
    throw error('invalid-argument', 'A patient field exceeds its allowed length.');
  }
  const medications = Array.isArray(data.medications) ? data.medications : [];
  if (medications.length > 20 || medications.some((medication) => (
    !medication || typeof medication.name !== 'string' || !medication.name.trim()
    || medication.name.length > 80 || typeof (medication.dosage ?? '') !== 'string' || (medication.dosage ?? '').length > 40
    || !Number.isInteger(medication.frequency) || medication.frequency < 1 || medication.frequency > 5
    || !['Daily', 'Monthly', 'Yearly'].includes(medication.schedule)
    || typeof (medication.instructions ?? '') !== 'string' || (medication.instructions ?? '').length > 200
    || !normalizeStartDate(medication.startDate) || !normalizeScheduledTime(medication.scheduledTime)
  ))) throw error('invalid-argument', 'Check the medication details and try again.');
  return medications.map((medication) => ({
    name: medication.name.trim(),
    dosage: medication.dosage ?? '',
    schedule: medication.schedule,
    frequency: medication.frequency,
    startDate: medication.startDate,
    instructions: medication.instructions ?? '',
    scheduledTime: normalizeScheduledTime(medication.scheduledTime),
  }));
}

async function savePatient(data) {
  const user = await requireUser();
  const admin = (await database().ref(`adminUids/${user.uid}`).once('value')).val() === true;
  const requestedOwnerId = data.ownerUserId ?? user.uid;
  if (!validId(requestedOwnerId) || (data.patientId != null && !validId(data.patientId))) {
    throw error('invalid-argument', 'The patient reference is invalid.');
  }
  if (requestedOwnerId !== user.uid && !admin) throw error('permission-denied', 'Only admins can register a profile for another account.');
  const medications = validatePatient(data);
  const patientId = data.patientId ?? (admin ? database().ref('patients').push().key : user.uid);
  if (!validId(patientId)) throw error('failed-precondition', 'Could not create a patient ID. Try again.');
  const ref = database().ref(`patients/${patientId}`);
  const current = await ref.once('value');
  const previous = current.val();
  const ownerUserId = data.ownerUserId ?? previous?.ownerUserId ?? user.uid;
  if (!admin && previous && previous.ownerUserId !== user.uid) throw error('permission-denied', 'You can only edit your own profile.');
  if (ownerUserId !== user.uid && !admin) throw error('permission-denied', 'Only admins can register a profile for another account.');
  if (data.expectedVersion != null && previous?.version !== data.expectedVersion) throw error('aborted', 'This record changed. Load it again before saving.');
  const now = Date.now();
  const patient = {
    ...(previous ?? {}),
    name: data.name.trim(),
    condition: (data.condition ?? '').trim(),
    notes: (data.notes ?? '').trim(),
    medications,
    ownerUserId,
    patientCode: previous?.patientCode ?? `MB-${patientId.slice(-8).toUpperCase()}`,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    version: (previous?.version ?? 0) + 1,
    archived: previous?.archived ?? false,
  };
  await db().update({
    [`patients/${patientId}`]: patient,
    [`userPatients/${ownerUserId}/${patientId}`]: patient,
  });
  return { patientId, patientCode: patient.patientCode, version: patient.version };
}

async function registerCard(rawUid, patientId, actor) {
  const uid = normalizeCardUid(rawUid);
  if (!uid) throw error('invalid-argument', 'The reader returned an invalid card UID.');
  if (!validId(patientId)) throw error('invalid-argument', 'The patient reference is invalid.');
  const patientSnapshot = await database().ref(`patients/${patientId}`).once('value');
  const patient = patientSnapshot.val();
  if (!patient || patient.archived || (actor.role !== 'admin' && patient.ownerUserId !== actor.uid)) {
    throw error('permission-denied', 'You do not have access to this patient.');
  }
  const index = database().ref(`cardIndex/${uid}`);
  const patientIndex = database().ref(`patientCardIndex/${patientId}`);
  const cardRef = database().ref(`cards/${uid}`);
  const patientCardsRef = database().ref(`patientCards/${patientId}`);
  const [indexSnapshot, patientIndexSnapshot, existingCardSnapshot, patientCardsSnapshot] = await Promise.all([
    index.once('value'), patientIndex.once('value'), cardRef.once('value'), patientCardsRef.once('value'),
  ]);
  const assignedCards = patientCardsSnapshot.val() ?? {};
  const hasActiveCard = Object.entries(assignedCards).some(([assignedUid, card]) => (
    assignedUid !== uid && card?.status === 'active'
  ));
  if ((patientIndexSnapshot.exists() && patientIndexSnapshot.val() !== uid) || hasActiveCard) {
    throw error('already-exists', 'This patient already has an RFID card assigned.');
  }
  if (indexSnapshot.val() === true || existingCardSnapshot.exists()) {
    throw error('already-exists', 'This RFID card is already registered.');
  }
  const card = { uid, patientId, ownerUserId: patient.ownerUserId, status: 'active', createdAt: Date.now(), updatedAt: Date.now(), version: 1 };
  try {
    await db().update({
      [`cardIndex/${uid}`]: true,
      [`patientCardIndex/${patientId}`]: uid,
      [`cards/${uid}`]: card,
      [`patientCards/${patientId}/${uid}`]: card,
      [`userCards/${patient.ownerUserId}/${uid}`]: card,
    });
  } catch (writeError) {
    const [currentCardSnapshot, currentPatientIndexSnapshot] = await Promise.all([
      cardRef.once('value'), patientIndex.once('value'),
    ]);
    const currentCard = currentCardSnapshot.val();
    if (currentPatientIndexSnapshot.exists() && currentPatientIndexSnapshot.val() !== uid) {
      throw error('already-exists', 'This patient already has an RFID card assigned.');
    }
    if (currentCard?.status === 'active') throw error('already-exists', 'This RFID card is already registered.');
    throw writeError;
  }
  return { uid, status: 'active' };
}

async function createServiceRequest(data) {
  const user = await requireUser();
  if (!validId(data.patientId)) throw error('invalid-argument', 'Choose a valid patient.');
  const patient = (await database().ref(`patients/${data.patientId}`).once('value')).val();
  const categories = ['medication_refill', 'prescription_change', 'device_support', 'other'];
  if (!patient || patient.archived || (user.uid !== patient.ownerUserId && (await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true)
      || !categories.includes(data.category) || !String(data.message ?? '').trim() || data.message.trim().length > 500) {
    throw error('invalid-argument', 'Choose an accessible patient and enter a request message.');
  }
  const requestRef = database().ref('serviceRequests').push();
  const request = {
    patientId: data.patientId, ownerUserId: patient.ownerUserId, requestedBy: user.uid,
    category: data.category, message: data.message.trim(), status: 'pending', createdAt: Date.now(), version: 1,
  };
  await db().update({
    [`serviceRequests/${requestRef.key}`]: request,
    [`userRequests/${patient.ownerUserId}/${requestRef.key}`]: request,
  });
  return { requestId: requestRef.key };
}

async function setUserStatus(data) {
  const user = await requireUser();
  if (!validId(data.targetUid)) throw error('invalid-argument', 'The account reference is invalid.');
  if ((await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true || data.targetUid === user.uid) {
    throw error('permission-denied', 'Only an admin can change another user’s access.');
  }
  if (!['active', 'suspended'].includes(data.status)) throw error('invalid-argument', 'Choose active or suspended.');
  await userRef(data.targetUid).child('status').set(data.status);
  return { ok: true };
}

export async function beginScan(patientId, deviceId, purpose = 'registration') {
  const user = await requireUser();
  const admin = (await database().ref(`adminUids/${user.uid}`).once('value')).val() === true;
  if ((admin && purpose !== 'registration') || (!admin && purpose !== 'intake')) {
    throw error('permission-denied', 'Users can only scan for intake; only admins can register cards.');
  }
  if (!validId(patientId) || !validId(deviceId)) throw error('invalid-argument', 'Choose a valid patient and reader.');
  const [patientSnapshot, deviceSnapshot, heartbeatSnapshot] = await Promise.all([
    database().ref(`patients/${patientId}`).once('value'),
    database().ref(`${admin ? 'devices' : 'readerDirectory'}/${deviceId}`).once('value'),
    admin ? Promise.resolve(null) : database().ref(`devices/${deviceId}/lastSeenAt`).once('value'),
  ]);
  const patient = patientSnapshot.val();
  const device = deviceSnapshot.val();
  if (!patient || patient.archived || (!admin && patient.ownerUserId !== user.uid)) {
    throw error('permission-denied', 'You do not have access to this patient.');
  }
  if (!device || device.status !== 'active') {
    throw error('unavailable', 'This RFID reader is not registered or active.');
  }
  const lastSeenAt = admin ? device.lastSeenAt : heartbeatSnapshot.val();
  if (!lastSeenAt || Date.now() - lastSeenAt > 90_000) {
    throw error('unavailable', 'device-offline');
  }
  const sessionRef = database().ref('scanSessions').push();
  const expiresAt = Date.now() + 60_000;
  const session = {
    deviceId, patientId, ownerUserId: patient.ownerUserId, requestedBy: user.uid,
    purpose, status: 'waiting', createdAt: Date.now(), expiresAt,
  };
  await sessionRef.set(session);
  try {
    await database().ref(`deviceCommands/${deviceId}/current`).set({ sessionId: sessionRef.key, patientId, expiresAt });
  } catch (commandError) {
    await sessionRef.remove();
    throw commandError;
  }
  return sessionRef.key;
}

async function recordMedicationIntake(data, user) {
  if (!validId(data.sessionId) || typeof data.medicationIndex !== 'string' || !/^(?:[0-9]|1[0-9])$/.test(data.medicationIndex)) {
    throw error('invalid-argument', 'The scan or medication reference is invalid.');
  }
  const session = (await database().ref(`scanSessions/${data.sessionId}`).once('value')).val();
  if (!session || session.purpose !== 'intake' || session.status !== 'uid_received'
      || session.requestedBy !== user.uid || session.expiresAt <= Date.now()) {
    throw error('failed-precondition', 'The scan expired or is no longer available. Start another intake scan.');
  }
  const patient = (await database().ref(`patients/${session.patientId}`).once('value')).val();
  if (!patient || patient.archived || patient.ownerUserId !== user.uid) {
    throw error('permission-denied', 'You do not have access to this patient.');
  }
  const cardUid = normalizeCardUid(session.uid);
  const card = cardUid ? (await database().ref(`cards/${cardUid}`).once('value')).val() : null;
  if (!card || card.status !== 'active' || card.patientId !== session.patientId || card.ownerUserId !== user.uid) {
    throw error('permission-denied', 'The scanned card is not assigned to this patient.');
  }
  const medication = patient.medications?.[Number(data.medicationIndex)];
  const scheduledTime = normalizeScheduledTime(medication?.scheduledTime);
  if (!medication || !scheduledTime) {
    throw error('failed-precondition', 'This medicine does not have a valid schedule. Ask an admin to update it.');
  }
  if (!isMedicationDue(medication)) {
    throw error('failed-precondition', 'This dose is not due based on its schedule.');
  }

  // A stable key makes each medication's scheduled occurrence idempotent. The
  // RTDB rule only allows creating a record once, so repeat taps cannot log it again.
  const intakeId = `dose_${data.medicationIndex}_${formatLocalDate()}`;
  const intakeRef = database().ref(`medicationIntakes/${session.patientId}/${intakeId}`);
  if ((await intakeRef.once('value')).exists()) {
    throw error('already-taken', 'You have already taken this medicine for its scheduled dose.');
  }
  const loggedAt = Date.now();
  try { await intakeRef.set({
    sessionId: data.sessionId,
    patientId: session.patientId,
    ownerUserId: user.uid,
    requestedBy: user.uid,
    medicationIndex: data.medicationIndex,
    medicationName: medication.name,
    scheduledTime,
    loggedAt,
  }); } catch (writeError) {
    // A concurrent scan may have created the same dose after the read above.
    if ((await intakeRef.once('value')).exists()) {
      throw error('already-taken', 'You have already taken this medicine for its scheduled dose.');
    }
    throw writeError;
  }
  return { intakeId, loggedAt };
}

export async function linkReader(deviceId, name = '') {
  const user = await requireUser();
  if ((await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true) {
    throw error('permission-denied', 'Only an admin can register a reader.');
  }
  if (!/^[A-Za-z0-9_-]{10,128}$/.test(deviceId)) throw error('invalid-argument', 'Enter the reader UID shown in its Serial Monitor.');
  const deviceRef = database().ref(`devices/${deviceId}`);
  const existing = await deviceRef.once('value');
  if (existing.exists()) throw error('already-exists', 'That reader is already registered.');
  const record = { id: deviceId, name: name.trim() || `Reader ${deviceId.slice(-4)}`, status: 'active', createdAt: Date.now(), lastSeenAt: 0 };
  await db().update({ [`devices/${deviceId}`]: record, [`readerDirectory/${deviceId}`]: record });
}

async function syncReaderDirectory() {
  const user = await requireUser();
  if ((await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true) {
    throw error('permission-denied', 'Admins only.');
  }
  const snapshot = await database().ref('devices').once('value');
  const devices = snapshot.val() ?? {};
  const updates = {};
  for (const [deviceId, device] of Object.entries(devices)) {
    updates[`devices/${deviceId}/assignedUserIds`] = null;
    updates[`readerDirectory/${deviceId}`] = {
      id: deviceId,
      name: device.name ?? `Reader ${deviceId.slice(-4)}`,
      status: device.status ?? 'active',
      createdAt: device.createdAt ?? Date.now(),
      lastSeenAt: device.lastSeenAt ?? 0,
      ...(typeof device.rssi === 'number' ? { rssi: device.rssi } : {}),
      ...(typeof device.firmware === 'string' ? { firmware: device.firmware } : {}),
    };
  }
  if (Object.keys(updates).length) await db().update(updates);
  return { count: Object.keys(updates).length };
}

async function decideServiceRequest(data) {
  const user = await requireUser();
  if ((await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true) throw error('permission-denied', 'Admins only.');
  if (!validId(data.requestId)) throw error('invalid-argument', 'The request reference is invalid.');
  if (!['approved', 'rejected'].includes(data.decision)) throw error('invalid-argument', 'Choose approve or reject.');
  const requestRef = database().ref(`serviceRequests/${data.requestId}`);
  const decidedAt = Date.now();
  const result = await requestRef.transaction((request) => (
    request?.status === 'pending'
      ? { ...request, status: data.decision, note: data.note ?? '', decidedBy: user.uid, decidedAt, version: (request.version ?? 0) + 1 }
      : undefined
  ));
  if (!result.committed) throw error('failed-precondition', 'This request has already been handled.');
  const updated = result.snapshot.val();
  await db().update({
    [`serviceRequests/${data.requestId}`]: updated,
    [`userRequests/${updated.ownerUserId}/${data.requestId}`]: updated,
  });
  return { ok: true };
}

export async function call(name, data = {}) {
  const user = await requireUser();
  if (name === 'savePatient') return savePatient(data);
  if (name === 'archivePatient') {
    if (!validId(data.patientId)) throw error('invalid-argument', 'The patient reference is invalid.');
    const patientRef = database().ref(`patients/${data.patientId}`);
    const patient = (await patientRef.once('value')).val();
    if (!patient || (await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true) throw error('permission-denied', 'Admins only.');
    const updated = { ...patient, archived: true, version: patient.version + 1, updatedAt: Date.now() };
    await db().update({ [`patients/${data.patientId}`]: updated, [`userPatients/${patient.ownerUserId}/${data.patientId}`]: updated });
    return { ok: true };
  }
  if (name === 'createServiceRequest') return createServiceRequest(data);
  if (name === 'decideServiceRequest') return decideServiceRequest(data);
  if (name === 'syncReaderDirectory') return syncReaderDirectory();
  if (name === 'recordMedicationIntake') return recordMedicationIntake(data, user);
  if (name === 'confirmCardRegistration') {
    if ((await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true) {
      throw error('permission-denied', 'Only an admin can register a card.');
    }
    if (!validId(data.sessionId)) throw error('invalid-argument', 'The scan reference is invalid.');
    const sessionRef = database().ref(`scanSessions/${data.sessionId}`);
    const session = (await sessionRef.once('value')).val();
    if (!session || session.purpose !== 'registration' || session.requestedBy !== user.uid || session.status !== 'uid_received' || session.expiresAt < Date.now()) {
      throw error('failed-precondition', 'The scan expired or is no longer available. Scan again.');
    }
    try {
      const admin = (await database().ref(`adminUids/${user.uid}`).once('value')).val() === true;
      const result = await registerCard(session.uid, session.patientId, { uid: user.uid, role: admin ? 'admin' : 'user' });
      await sessionRef.update({ status: 'confirmed', result: result.status, updatedAt: Date.now() });
      return result;
    } catch (cause) {
      if (cause.code === 'already-exists') await sessionRef.update({ status: 'duplicate', updatedAt: Date.now() });
      throw cause;
    }
  }
  if (name === 'deactivateCard') {
    const admin = (await database().ref(`adminUids/${user.uid}`).once('value')).val() === true;
    if (!admin) throw error('permission-denied', 'Only an admin can deactivate a card.');
    const uid = normalizeCardUid(data.uid);
    if (!uid) throw error('invalid-argument', 'Invalid card UID.');
    const card = (await database().ref(`cards/${uid}`).once('value')).val();
    if (!card) throw error('not-found', 'Card not found.');
    if (card.status !== 'active') throw error('failed-precondition', 'This card is not active.');
    if (data.expectedVersion != null && card.version !== data.expectedVersion) {
      throw error('aborted', 'This card changed. Refresh the list and try again.');
    }
    await db().update({
      [`cards/${uid}`]: null,
      [`cardIndex/${uid}`]: null,
      [`patientCardIndex/${card.patientId}`]: null,
      [`patientCards/${card.patientId}/${uid}`]: null,
      [`userCards/${card.ownerUserId}/${uid}`]: null,
    });
    return { ok: true };
  }
  if (name === 'isCardRegistered') {
    const uid = normalizeCardUid(data.uid);
    if (!uid) throw error('invalid-argument', 'The reader returned an invalid card UID.');
    return { registered: (await database().ref(`cardIndex/${uid}`).once('value')).val() === true };
  }
  if (name === 'updateDevice') {
    if ((await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true) throw error('permission-denied', 'Admins only.');
    if (!validId(data.deviceId) || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 40) {
      throw error('invalid-argument', 'Check the reader name.');
    }
    const device = (await database().ref(`devices/${data.deviceId}`).once('value')).val();
    if (!device) throw error('not-found', 'Reader not found.');
    await db().update({ [`devices/${data.deviceId}/name`]: data.name, [`readerDirectory/${data.deviceId}/name`]: data.name });
    return { ok: true };
  }
  if (name === 'revokeDevice') {
    if ((await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true) throw error('permission-denied', 'Admins only.');
    if (!validId(data.deviceId)) throw error('invalid-argument', 'The reader reference is invalid.');
    const device = (await database().ref(`devices/${data.deviceId}`).once('value')).val();
    if (!device) throw error('not-found', 'Reader not found.');
    await db().update({ [`devices/${data.deviceId}/status`]: 'revoked', [`readerDirectory/${data.deviceId}/status`]: 'revoked' });
    return { ok: true };
  }
  if (name === 'restoreDevice') {
    if ((await database().ref(`adminUids/${user.uid}`).once('value')).val() !== true) throw error('permission-denied', 'Admins only.');
    if (!validId(data.deviceId)) throw error('invalid-argument', 'The reader reference is invalid.');
    const device = (await database().ref(`devices/${data.deviceId}`).once('value')).val();
    if (!device) throw error('not-found', 'Reader not found.');
    await db().update({ [`devices/${data.deviceId}/status`]: 'active', [`readerDirectory/${data.deviceId}/status`]: 'active' });
    return { ok: true };
  }
  if (name === 'setUserAccess') return setUserStatus(data);
  if (name === 'decideApproval') throw error('unimplemented', 'Card registration is direct on Spark and has no separate approval step.');
  if (name === 'forceSignOut') throw error('unimplemented', 'Force sign-out requires a trusted server and is not available on Spark.');
  throw error('unimplemented', `Unsupported Spark operation: ${name}`);
}

export const signIn = (e, p) => auth().signInWithEmailAndPassword(e, p);
export const signUp = async (e, p) => { const c = await auth().createUserWithEmailAndPassword(e, p); await c.user.sendEmailVerification(); return c; };
export const signOut = async () => {
  if (auth().currentUser) await auth().signOut();
};
export const resetPassword = (e) => auth().sendPasswordResetEmail(e).catch(() => {}); // never reveal if account exists
export const onAuth = (cb) => auth().onAuthStateChanged(cb);
