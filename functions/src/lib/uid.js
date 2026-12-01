'use strict';
// Canonical card UID: uppercase hex, no separators. Mifare UIDs are 4, 7 or 10 bytes.
function normalizeUid(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().replace(/[\s:\-]/g, '').toUpperCase();
  if (!/^[0-9A-F]+$/.test(s)) return null;
  if (![8, 14, 20].includes(s.length)) return null;
  return s;
}
module.exports = { normalizeUid };
