import test from 'node:test'; import assert from 'node:assert';
import { explain } from '../src/data/errors.js';
test('known codes map to plain messages', () => {
  assert.match(explain({ code: 'aborted' }), /changed.*retry/i);
  assert.match(explain({ code: 'already-exists' }), /already registered/i);
  assert.match(explain({ code: 'resource-exhausted' }), /too many attempts/i);
  assert.match(explain({ code: 'unavailable', message: 'device-offline' }), /reader is offline/i);
  assert.match(explain({ code: 'failed-precondition', message: 'reauth-required' }), /password/i);
});
test('unknown codes never echo raw server text', () => {
  const m = explain({ code: 'internal', message: 'SELECT secret FROM stack-trace' });
  assert.ok(!m.includes('secret')); assert.match(m, /something went wrong/i);
});
