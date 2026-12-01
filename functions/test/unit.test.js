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
