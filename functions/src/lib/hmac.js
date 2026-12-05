'use strict';
const crypto = require('node:crypto');

// Per-device key = HMAC(masterSecret, "deviceId|keyVersion"). Nothing per-device is stored,
// so a Firestore leak reveals no device keys. Bumping keyVersion invalidates the old key.
const deriveDeviceKey = (master, deviceId, keyVersion) =>
  crypto.createHmac('sha256', master).update(`${deviceId}|${keyVersion}`).digest();

// Signed string: "<ts>.<nonce>.<rawBody>"; the body carries deviceId, type, uid.
const sign = (key, ts, nonce, rawBody) =>
  crypto.createHmac('sha256', key).update(`${ts}.${nonce}.${rawBody}`).digest('hex');

function verify(key, ts, nonce, rawBody, sigHex) {
  if (typeof sigHex !== 'string' || !/^[0-9a-f]{64}$/.test(sigHex)) return false;
  const a = Buffer.from(sign(key, ts, nonce, rawBody), 'hex');
  const b = Buffer.from(sigHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const isFresh = (tsSeconds, nowMs = Date.now(), skewSec = 60) =>
  Number.isInteger(tsSeconds) && Math.abs(nowMs / 1000 - tsSeconds) <= skewSec;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const randomCode = () => crypto.randomBytes(5).toString('hex').toUpperCase(); // single use, 10 min

module.exports = { deriveDeviceKey, sign, verify, isFresh, sha256, randomCode };
