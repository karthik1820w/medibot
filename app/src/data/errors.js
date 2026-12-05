// Map backend codes to plain, actionable messages. Never echo raw server text.
export const explain = (e) => {
  const code = typeof e?.code === 'string' ? e.code.split('/').pop() : null;
  return ({
  'unauthenticated': 'Sign in again to continue.',
  'permission-denied': 'You don\'t have access to do that.',
  'email-not-verified': 'Verify your email before saving health information.',
  'no-default-database': 'Create a Realtime Database, then download a fresh google-services.json that includes its database URL.',
  'invalid-url': 'The Realtime Database URL is missing or invalid. Check google-services.json.',
  'already-exists': 'This RFID card is already registered.',
  'aborted': 'This record changed. Review the latest version and retry.',
  'resource-exhausted': 'Too many attempts. Wait a few minutes and retry.',
  'unavailable': e?.message === 'device-offline' ? 'The RFID reader is offline. Check power and Wi-Fi, then retry.' : 'Service unavailable. Retry shortly.',
  'failed-precondition': e?.message === 'reauth-required' ? 'Confirm your password to continue.' : 'That action isn\'t possible right now.',
  'network-error': 'Service unavailable. Check your connection and retry.',
  'network-request-failed': 'Service unavailable. Check your connection and retry.',
  'disconnected': 'Service unavailable. Check your connection and retry.',
  'not-found': 'That record no longer exists.',
  'reauth-failed': 'That password didn’t match. Try the action again.',
  'cancelled': 'Action cancelled.',
  'invalid-argument': 'Some details are invalid. Check the form.',
}[code] ?? 'Something went wrong. Try again.');
};
