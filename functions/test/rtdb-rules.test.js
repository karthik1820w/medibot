'use strict';
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { ref, get, set, update } = require('firebase/database');

const PROJECT = 'demo-meditbot-spark';
let env;
const validProfile = (uid) => ({
  name: 'Test User',
  condition: '',
  notes: '',
  createdAt: 1,
  updatedAt: 1,
  ownerUserId: uid,
  patientCode: `MB-${uid}`,
  version: 1,
  archived: false,
  medications: [{
    name: 'Example', dosage: '', schedule: 'Daily', frequency: 1,
    startDate: '2025-01-01', instructions: '', scheduledTime: '13:30',
  }],
});

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    database: {
      rules: fs.readFileSync(path.resolve(__dirname, '../../database.rules.json'), 'utf8'),
      host: '127.0.0.1',
      port: 9000,
    },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.database();
    await update(ref(adminDb), {
      'users/alice': { email: 'alice@example.test', status: 'active', role: 'user', createdAt: 1 },
      'users/bob': { email: 'bob@example.test', status: 'active', role: 'user', createdAt: 1 },
      'users/carol': { email: 'carol@example.test', status: 'active', role: 'user', createdAt: 1 },
      'users/admin': { email: 'admin@example.test', status: 'active', role: 'admin', createdAt: 1 },
      'adminUids/admin': true,
      'patients/alice': validProfile('alice'),
      'patients/bob': validProfile('bob'),
      'patients/carol': validProfile('carol'),
      'devices/reader123456': {
        id: 'reader123456', name: 'Test reader', status: 'active', lastSeenAt: 1,
      },
      'readerDirectory/reader123456': {
        id: 'reader123456', name: 'Test reader', status: 'active', lastSeenAt: 1,
      },
      'cards/01020304': {
        uid: '01020304', patientId: 'alice', ownerUserId: 'alice', status: 'active', createdAt: 1, updatedAt: 1, version: 1,
      },
      'cardIndex/01020304': true,
      'patientCardIndex/alice': '01020304',
      'patientCards/alice/01020304': {
        uid: '01020304', patientId: 'alice', ownerUserId: 'alice', status: 'active', createdAt: 1, updatedAt: 1, version: 1,
      },
      'userCards/alice/01020304': {
        uid: '01020304', patientId: 'alice', ownerUserId: 'alice', status: 'active', createdAt: 1, updatedAt: 1, version: 1,
      },
    });
  });
});
test.after(() => env.cleanup());

test('verified owners are private while an admin can read the patient list', async () => {
  const alice = env.authenticatedContext('alice', { email_verified: true }).database();
  const bob = env.authenticatedContext('bob', { email_verified: true }).database();
  const admin = env.authenticatedContext('admin', { email_verified: true }).database();
  const anonymous = env.unauthenticatedContext().database();

  await assertSucceeds(set(ref(alice, 'patients/alice'), validProfile('alice')));
  await assertSucceeds(set(ref(alice, 'userPatients/alice/alice'), validProfile('alice')));
  await assertSucceeds(get(ref(alice, 'patients/alice')));
  await assertFails(get(ref(alice, 'patients')));
  await assertFails(get(ref(bob, 'patients/alice')));
  await assertFails(set(ref(bob, 'patients/alice'), validProfile('bob')));
  await assertSucceeds(get(ref(admin, 'patients')));
  await assertFails(get(ref(anonymous, 'patients/alice')));
});

test('medication schedules require a supported interval and valid fields', async () => {
  const alice = env.authenticatedContext('alice', { email_verified: true }).database();
  const invalidFrequency = validProfile('alice');
  invalidFrequency.medications[0].frequency = 6;
  await assertFails(set(ref(alice, 'patients/alice'), invalidFrequency));

  const invalidSchedule = validProfile('alice');
  invalidSchedule.medications[0].schedule = 'Weekly';
  await assertFails(set(ref(alice, 'patients/alice'), invalidSchedule));

  const invalidStartDate = validProfile('alice');
  invalidStartDate.medications[0].startDate = '2025-2-01';
  await assertFails(set(ref(alice, 'patients/alice'), invalidStartDate));
});

test('admins can save a patient and its owner index atomically', async () => {
  const admin = env.authenticatedContext('admin', { email_verified: true }).database();
  const patient = {
    ...validProfile('alice'),
    patientCode: 'MB-NEW0001',
  };
  await assertSucceeds(update(ref(admin), {
    'patients/new-patient': patient,
    'userPatients/alice/new-patient': patient,
  }));
  const patientWithoutMedication = { ...patient, patientCode: 'MB-EMPTY001', medications: [] };
  await assertSucceeds(update(ref(admin), {
    'patients/empty-patient': patientWithoutMedication,
    'userPatients/alice/empty-patient': patientWithoutMedication,
  }));
  await assertSucceeds(get(ref(admin, 'patients/new-patient')));
  await assertSucceeds(get(ref(env.authenticatedContext('alice', { email_verified: true }).database(), 'userPatients/alice/new-patient')));
});

test('new accounts cannot self-assign admin access and suspension blocks patient access', async () => {
  const charlie = env.authenticatedContext('charlie', { email_verified: true, email: 'charlie@example.test' }).database();
  const root = env.authenticatedContext('root', { email_verified: true }).database();
  const admin = env.authenticatedContext('admin', { email_verified: true }).database();

  await assertSucceeds(set(ref(charlie, 'users/charlie'), {
    email: 'charlie@example.test', status: 'active', role: 'user', createdAt: 1,
  }));
  await assertFails(set(ref(charlie, 'adminUids/charlie'), true));
  await assertFails(set(ref(charlie, 'users/root'), {
    email: 'root@example.test', status: 'active', role: 'admin', createdAt: 1,
  }));
  await assertSucceeds(set(ref(admin, 'users/bob/status'), 'suspended'));
  await assertFails(get(ref(env.authenticatedContext('bob', { email_verified: true }).database(), 'patients/bob')));
  await assertFails(set(ref(root, 'patients/root'), validProfile('root')));
});

test('card UID locks are first-writer wins and do not expose profile data', async () => {
  const alice = env.authenticatedContext('alice', { email_verified: true }).database();
  const bob = env.authenticatedContext('bob', { email_verified: true }).database();
  const carol = env.authenticatedContext('carol', { email_verified: true }).database();
  const admin = env.authenticatedContext('admin', { email_verified: true }).database();

  await assertSucceeds(set(ref(admin, 'users/bob/status'), 'active'));
  const card = { uid: '04A32B1C', patientId: 'carol', ownerUserId: 'carol', status: 'active', createdAt: 1, updatedAt: 1, version: 1 };
  await assertSucceeds(update(ref(admin), {
    'cardIndex/04A32B1C': true,
    'patientCardIndex/carol': '04A32B1C',
    'cards/04A32B1C': card,
    'patientCards/carol/04A32B1C': card,
    'userCards/carol/04A32B1C': card,
  }));
  await assertSucceeds(get(ref(bob, 'cardIndex/04A32B1C')));
  await assertFails(update(ref(bob), {
    'cardIndex/04A32B1C': true,
    'patientCardIndex/bob': '04A32B1C',
    'cards/04A32B1C': { ...card, patientId: 'bob', ownerUserId: 'bob' },
    'patientCards/bob/04A32B1C': { ...card, patientId: 'bob', ownerUserId: 'bob' },
    'userCards/bob/04A32B1C': { ...card, patientId: 'bob', ownerUserId: 'bob' },
  }));
  await assertFails(set(ref(alice, 'cardIndex/04A32B1C'), true));
  await assertFails(set(ref(alice, 'patientCards/alice/04A32B1C'), card));
  await assertFails(set(ref(alice, 'userCards/alice/04A32B1C'), card));
  await assertSucceeds(get(ref(carol, 'patientCards/carol/04A32B1C')));
  await assertFails(get(ref(bob, 'cards/04A32B1C')));

  await assertSucceeds(update(ref(admin), {
    'cardIndex/04A32B1C': null,
    'patientCardIndex/carol': null,
    'cards/04A32B1C': null,
    'patientCards/carol/04A32B1C': null,
    'userCards/carol/04A32B1C': null,
  }));
  const reassigned = { ...card, patientId: 'bob', ownerUserId: 'bob', createdAt: 2, updatedAt: 2 };
  await assertSucceeds(update(ref(admin), {
    'cardIndex/04A32B1C': true,
    'patientCardIndex/bob': '04A32B1C',
    'cards/04A32B1C': reassigned,
    'patientCards/bob/04A32B1C': reassigned,
    'userCards/bob/04A32B1C': reassigned,
  }));
  await assertSucceeds(get(ref(bob, 'patientCards/bob/04A32B1C')));
  await assertFails(update(ref(admin), {
    'cardIndex/05060708': true,
    'patientCardIndex/bob': '05060708',
    'cards/05060708': { ...reassigned, uid: '05060708' },
    'patientCards/bob/05060708': { ...reassigned, uid: '05060708' },
    'userCards/bob/05060708': { ...reassigned, uid: '05060708' },
  }));
  await assertFails(set(ref(admin, 'patientCardIndex/bob'), '05060708'));
});

test('only admins may start card registration scans and readers may log taps', async () => {
  const alice = env.authenticatedContext('alice', { email_verified: true }).database();
  const bob = env.authenticatedContext('bob', { email_verified: true }).database();
  const admin = env.authenticatedContext('admin', { email_verified: true }).database();
  const reader = env.authenticatedContext('reader123456', { firebase: { sign_in_provider: 'anonymous' } }).database();
  await assertSucceeds(get(ref(alice, 'devices/reader123456/lastSeenAt')));
  await assertFails(get(ref(alice, 'devices/reader123456')));
  await assertFails(get(ref(alice, 'devices/reader123456/rssi')));
  await assertSucceeds(get(ref(admin, 'devices/reader123456')));
  await assertSucceeds(update(ref(reader, 'devices/reader123456'), { lastSeenAt: Date.now(), rssi: -60, firmware: '2.1' }));
  await assertSucceeds(update(ref(reader, 'readerDirectory/reader123456'), { lastSeenAt: Date.now(), rssi: -60, firmware: '2.1' }));
  await assertSucceeds(get(ref(alice, 'readerDirectory')));
  const userRegistrationSession = {
    deviceId: 'reader123456', patientId: 'alice', ownerUserId: 'alice', requestedBy: 'alice', purpose: 'registration',
    status: 'waiting', createdAt: 1, expiresAt: Date.now() + 60_000,
  };
  const userSession = { ...userRegistrationSession, purpose: 'verify' };
  const intakeSession = { ...userRegistrationSession, purpose: 'intake' };
  const adminSession = { ...userRegistrationSession, requestedBy: 'admin' };
  await assertFails(set(ref(alice, 'scanSessions/user-registration'), userRegistrationSession));
  await assertFails(set(ref(alice, 'scanSessions/user-session'), userSession));
  await assertSucceeds(set(ref(alice, 'scanSessions/intake-session'), intakeSession));
  await assertSucceeds(set(ref(admin, 'scanSessions/admin-session'), adminSession));
  const adminCommand = { sessionId: 'admin-session', patientId: 'alice', expiresAt: adminSession.expiresAt };
  const intakeCommand = { sessionId: 'intake-session', patientId: 'alice', expiresAt: intakeSession.expiresAt };
  await assertFails(set(ref(alice, 'deviceCommands/reader123456/current'), adminCommand));
  await assertSucceeds(set(ref(admin, 'deviceCommands/reader123456/current'), adminCommand));
  await assertSucceeds(set(ref(alice, 'deviceCommands/reader123456/current'), intakeCommand));
  await assertSucceeds(update(ref(reader, 'scanSessions/admin-session'), {
    status: 'uid_received', uid: '04A32B1C', receivedAt: Date.now(),
  }));
  await assertSucceeds(update(ref(reader, 'scanSessions/intake-session'), {
    status: 'uid_received', uid: '01020304', receivedAt: Date.now(),
  }));
  const intake = {
    sessionId: 'intake-session',
    patientId: 'alice',
    ownerUserId: 'alice',
    requestedBy: 'alice',
    medicationIndex: '0',
    medicationName: 'Example',
    scheduledTime: '13:30',
    loggedAt: Date.now(),
  };
  await assertSucceeds(set(ref(alice, 'medicationIntakes/alice/intake1'), intake));
  await assertFails(set(ref(alice, 'medicationIntakes/alice/intake2'), { ...intake, scheduledTime: '14:00' }));
  await assertSucceeds(set(ref(alice, 'scanSessions/foreign-card-session'), {
    ...intakeSession, status: 'waiting',
  }));
  await assertSucceeds(update(ref(reader, 'scanSessions/foreign-card-session'), {
    status: 'uid_received', uid: '04A32B1C', receivedAt: Date.now(),
  }));
  await assertFails(set(ref(alice, 'medicationIntakes/alice/foreign-card'), {
    ...intake, sessionId: 'foreign-card-session',
  }));
  await assertSucceeds(set(ref(alice, 'scanSessions/unknown-card-session'), {
    ...intakeSession, status: 'waiting',
  }));
  await assertSucceeds(update(ref(reader, 'scanSessions/unknown-card-session'), {
    status: 'uid_received', uid: '090A0B0C', receivedAt: Date.now(),
  }));
  await assertFails(set(ref(alice, 'medicationIntakes/alice/unknown-card'), {
    ...intake, sessionId: 'unknown-card-session',
  }));
  await assertFails(get(ref(bob, 'medicationIntakes/alice')));
  await assertSucceeds(get(ref(alice, 'medicationIntakes/alice')));
  await assertSucceeds(get(ref(admin, 'medicationIntakes')));
  await assertSucceeds(get(ref(admin, 'scanSessions/admin-session')));
  await assertSucceeds(set(ref(reader, 'deviceScans/reader123456/event1'), { uid: '04A32B1C', scannedAt: Date.now() }));
  await assertFails(set(ref(reader, 'deviceScans/reader123456/event2'), { uid: '04A32B1C', scannedAt: Date.now(), action: 'open' }));
  await assertFails(get(ref(alice, 'deviceScans/reader123456/event1')));
  await assertSucceeds(get(ref(admin, 'deviceScans/reader123456/event1')));
  await assertFails(set(ref(reader, 'patients/alice'), validProfile('alice')));
});

test('Realtime Database denies unverified accounts and invalid profile fields', async () => {
  const unverified = env.authenticatedContext('alice', { email_verified: false }).database();
  const verified = env.authenticatedContext('alice', { email_verified: true }).database();

  await assertFails(set(ref(unverified, 'patients/alice'), validProfile('alice')));
  await assertFails(set(ref(verified, 'patients/alice'), { ...validProfile('alice'), name: 'x'.repeat(81) }));
  await assertFails(set(ref(verified, 'patients/alice'), { ...validProfile('alice'), unexpected: true }));
  await assertFails(set(ref(verified, 'patients/alice'), {
    ...validProfile('alice'),
    medications: Array.from({ length: 21 }, () => validProfile('alice').medications[0]),
  }));
  await assertFails(set(ref(verified, 'patients/alice'), {
    ...validProfile('alice'),
    medications: [{ ...validProfile('alice').medications[0], scheduledTime: '25:00' }],
  }));
});
