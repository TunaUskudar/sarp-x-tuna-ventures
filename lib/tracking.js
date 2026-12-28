import { createHash } from 'node:crypto';

const statuses = new Set(['', 'watching', 'contacted', 'passed']);
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const validString = (value, max) => typeof value === 'string' && value.length <= max;

export function validEdit(b) {
  if (!b || !validString(b.id, 80) || !/^[a-z0-9-]+$/.test(b.id)) return false;
  if (!validString(b.by, 40) || !validString(b.name, 120)) return false;
  if (!has(b, 'status') && !has(b, 'note')) return false;
  if (has(b, 'status') && !statuses.has(b.status)) return false;
  if (has(b, 'note') && !validString(b.note, 4000)) return false;
  return !has(b, 'baseNote') || validString(b.baseNote, 4000);
}

// Operate on one company's record. A replayed import is a no-op and never
// replaces a teammate's current status or drops a conflicting original note.
export function applyEdit(previous, edit, now) {
  const item = { status: '', note: '', ...previous };
  if (edit.importLocal) {
    const digest = createHash('sha256').update(JSON.stringify([edit.status, edit.note, edit.by])).digest('hex');
    if ((item.imports || []).includes(digest)) return previous;
    item.imports = [...(item.imports || []), digest];
    if (previous && ((edit.note && item.note && edit.note !== item.note) ||
        (edit.status && item.status && edit.status !== item.status))) {
      item.originals = [...(item.originals || []), { by: edit.by, status: edit.status, note: edit.note }];
    }
    item.note ||= edit.note || '';
    item.status ||= edit.status || '';
  } else {
    if (has(edit, 'note')) {
      if (has(edit, 'baseNote') && item.note !== edit.baseNote && item.note !== edit.note) {
        throw Object.assign(new Error('Your teammate changed this note. Your draft is kept; reload and compare before saving.'), { conflict: true });
      }
      item.note = edit.note;
    }
    if (has(edit, 'status')) item.status = edit.status;
  }
  item.by = edit.importLocal && previous ? previous.by : edit.by;
  item.name = edit.name || item.name || '';
  item.updatedAt = now;
  return item;
}
