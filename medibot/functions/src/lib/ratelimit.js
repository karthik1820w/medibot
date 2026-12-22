'use strict';
const { HttpsError } = require('firebase-functions/v2/https');
const { Timestamp } = require('firebase-admin/firestore');
const { sha256 } = require('./hmac');

// Fixed window + exponential lockout (1m, 2m, 4m ... 1h). Stored in Firestore (TTL on expiresAt).
async function hit(db, key, { limit, windowSec }) {
  const ref = db.doc(`rateLimits/${sha256(key)}`);
  const now = Date.now();
  const res = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    let d = s.exists ? s.data() : { count: 0, windowStart: now, strikes: 0, lockedUntil: 0 };
    if (d.lockedUntil > now) return 'locked';
    if (now - d.windowStart > windowSec * 1000) d = { ...d, count: 0, windowStart: now };
    d.count += 1;
    if (d.count > limit) {
      d.strikes += 1;
      d.lockedUntil = now + Math.min(30_000 * 2 ** d.strikes, 3_600_000);
      tx.set(ref, { ...d, expiresAt: Timestamp.fromMillis(d.lockedUntil + 86_400_000) });
      return 'locked';
    }
    tx.set(ref, { ...d, expiresAt: Timestamp.fromMillis(now + Math.max(windowSec * 1000, 3_600_000)) });
    return 'ok';
  });
  if (res === 'locked') throw new HttpsError('resource-exhausted', 'Too many attempts. Try again later.');
}
module.exports = { hit };
