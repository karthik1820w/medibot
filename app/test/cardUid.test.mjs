import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCardUid } from '../src/data/cardUid.js';

test('RFID UID normalization makes equivalent formats collide', () => {
  assert.equal(normalizeCardUid('04:a3:2b:1c'), '04A32B1C');
  assert.equal(normalizeCardUid('04-A3-2B-1C'), '04A32B1C');
  assert.equal(normalizeCardUid(' 04 a3 2b 1c '), '04A32B1C');
});

test('RFID UID normalization rejects malformed or unsafe identifiers', () => {
  for (const value of ['', '04A32B1', 'XYZ12345', '04A3;DROP', null, 123]) {
    assert.equal(normalizeCardUid(value), null);
  }
});
