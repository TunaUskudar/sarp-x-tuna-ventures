import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEdit, validEdit } from '../lib/tracking.js';

const original = { id: 'example', name: 'Example', status: 'watching', note: 'First note', by: 'Tester A', importLocal: true };
test('import preserves distinct browser records and is idempotent after later edits', () => {
  const first = applyEdit(null, original, '1');
  const second = { ...original, by: 'Tester B', status: 'passed', note: 'Other note' };
  const combined = applyEdit(first, second, '2');
  assert.equal(combined.note, original.note);
  assert.equal(combined.originals[0].note, second.note);
  assert.equal(combined.originals[0].status, second.status);
  const updated = applyEdit(combined, { status: 'contacted', by: 'A' }, '3');
  assert.deepEqual(applyEdit(updated, original, '4'), updated);
  assert.deepEqual(applyEdit(updated, second, '5'), updated);
});
test('stale note cannot replace another edit, and status updates preserve notes', () => {
  const start = applyEdit(null, original, '1');
  const changed = applyEdit(start, { note: 'New', baseNote: 'First note', by: 'A' }, '2');
  assert.throws(() => applyEdit(changed, { note: 'Concurrent', baseNote: 'First note' }, '3'), /teammate/);
  assert.equal(applyEdit(changed, { status: 'passed', by: 'B' }, '3').note, 'New');
});
test('validates existing IDs and bounded records', () => {
  assert.ok(validEdit(original)); assert.ok(!validEdit({...original, status:'invalid'}));
  assert.ok(!validEdit({...original, note:'x'.repeat(4001)}));
});
