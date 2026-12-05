'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { normalizeUid } = require('../src/lib/uid');
const H = require('../src/lib/hmac');

test('UID normalization: separators/case collapse to one canonical form', () => {
  for (const v of ['04:a3:2b:1c', '04-A3-2B-1C', ' 04a32b1c ', '04 A3 2B 1C']) assert.strictEqual(normalizeUid(v), '04A32B1C');
  assert.strictEqual(normalizeUid('04A32B1C5D6E7F'), '04A32B1C5D6E7F');
});
test('UID normalization rejects bad input', () => {
  for (const v of ['', 'XYZ12345', '04A3', '04A32B1C5', null, undefined, 123, '04A32B1C; DROP'])
    assert.strictEqual(normalizeUid(v), null);
});
const key = H.deriveDeviceKey('master', 'dev_1', 1);
const body = '{"deviceId":"dev_1","type":"heartbeat"}';
test('HMAC accepts valid signature', () => {
  assert.ok(H.verify(key, '1700000000', 'aabbccddeeff0011', body, H.sign(key, '1700000000', 'aabbccddeeff0011', body)));
});
test('HMAC rejects forged, tampered, wrong-key and malformed signatures', () => {
  const sig = H.sign(key, '1', 'aabbccddeeff0011', body);
  assert.ok(!H.verify(key, '1', 'aabbccddeeff0011', body.replace('heartbeat', 'uid_scan'), sig));
  assert.ok(!H.verify(key, '2', 'aabbccddeeff0011', body, sig));            // ts is covered by the signature
  assert.ok(!H.verify(H.deriveDeviceKey('master', 'dev_2', 1), '1', 'aabbccddeeff0011', body, sig)); // other device
  assert.ok(!H.verify(H.deriveDeviceKey('master', 'dev_1', 2), '1', 'aabbccddeeff0011', body, sig)); // rotated key
  assert.ok(!H.verify(key, '1', 'aabbccddeeff0011', body, 'zz'));
});
test('Freshness window blocks old and future timestamps', () => {
  const now = 1_700_000_000_000;
  assert.ok(H.isFresh(1_700_000_000, now));
  assert.ok(!H.isFresh(1_700_000_000 - 120, now));
  assert.ok(!H.isFresh(1_700_000_000 + 120, now));
  assert.ok(!H.isFresh(NaN, now));
});

const { accountProblem } = require('../src/lib/access');
test('Access: active matching account passes; suspended, missing and stale-role are caught', () => {
  assert.strictEqual(accountProblem('admin', { status: 'active', role: 'admin' }), null);
  assert.strictEqual(accountProblem('admin', { status: 'suspended', role: 'admin' }), 'inactive');
  assert.strictEqual(accountProblem('admin', { status: 'active', role: 'user' }), 'stale-role');   // demoted admin, old token
  assert.strictEqual(accountProblem('user', { status: 'active', role: 'admin' }), 'stale-role');
  assert.strictEqual(accountProblem('user', null), 'no-profile');
});

const P = require('../src/lib/patient');
test('Patient ID: format, no ambiguous characters, effectively unique', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) { const c = P.makeCode(); assert.match(c, P.CODE_RE); seen.add(c); }
  assert.strictEqual(seen.size, 2000);
});
const { z } = require('zod');
const schema = z.object(P.fieldShape).strict();
test('Patient schema: trims, applies defaults, keeps what was entered', () => {
  const r = schema.parse({ name: '  Test A ', condition: ' cond ', medications: [{ name: ' Med1 ', dosage: '5 mg' }] });
  assert.strictEqual(r.name, 'Test A'); assert.strictEqual(r.condition, 'cond'); assert.strictEqual(r.notes, '');
  assert.deepStrictEqual(r.medications[0], { name: 'Med1', dosage: '5 mg', frequency: '', instructions: '' });
});
test('Patient schema: rejects blank name, oversize fields, too many medicines, unknown keys', () => {
  const bad = [{ name: '   ' }, { name: 'x'.repeat(81) }, { name: 'a', condition: 'x'.repeat(301) }, { name: 'a', notes: 'x'.repeat(501) },
    { name: 'a', medications: Array(21).fill({ name: 'm' }) }, { name: 'a', medications: [{ name: '' }] }, { name: 'a', medications: [{ name: 'm', extra: 1 }] }, { name: 'a', role: 'admin' }];
  for (const b of bad) assert.ok(!schema.safeParse(b).success, JSON.stringify(b).slice(0, 60));
});
test('Stored fields derive nameLower and nothing else sneaks in', () => {
  const f = P.toStoredFields(schema.parse({ name: 'Ab C' }));
  assert.deepStrictEqual(Object.keys(f).sort(), ['condition', 'medications', 'name', 'nameLower', 'notes']); assert.strictEqual(f.nameLower, 'ab c');
});
