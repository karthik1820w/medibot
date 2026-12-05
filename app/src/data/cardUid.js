export function normalizeCardUid(value) {
  if (typeof value !== 'string') return null;
  const uid = value.replace(/[\s:-]/g, '').toUpperCase();
  return /^[0-9A-F]{8,40}$/.test(uid) && uid.length % 2 === 0 ? uid : null;
}
