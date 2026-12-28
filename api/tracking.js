import { gate } from '../lib/auth.js';
import { hasStore, redis } from '../lib/store.js';
import { applyEdit, validEdit } from '../lib/tracking.js';

const HASH = 'radar:tracking';
const compareAndSet = `
local old = redis.call('HGET', KEYS[1], ARGV[1])
if (old or '') ~= ARGV[2] then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[3])
return 1`;

export default async function handler(req, res) {
  if (!gate(req, res)) return;
  if (!hasStore()) return res.status(200).json({ shared: false });
  try {
    if (req.method === 'GET') {
      const flat = await redis('HGETALL', HASH);
      const items = Object.create(null);
      for (let i = 0; i < flat.length; i += 2) items[flat[i]] = JSON.parse(flat[i + 1]);
      return res.status(200).json({ shared: true, items });
    }
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      if (!validEdit(b)) return res.status(400).json({ error: 'invalid', message: 'Invalid tracking edit.' });
      if (!b.importLocal && 'note' in b && !('baseNote' in b)) {
        return res.status(409).json({ error: 'reload', message: 'Reload Deal Radar before editing the shared note.' });
      }
      for (let attempt = 0; attempt < 5; attempt++) {
        const raw = await redis('HGET', HASH, b.id);
        const previous = raw ? JSON.parse(raw) : null;
        const item = applyEdit(previous, b, new Date().toISOString());
        if (item === previous || await redis('EVAL', compareAndSet, 1, HASH, b.id, raw || '', JSON.stringify(item))) {
          return res.status(200).json({ ok: true, item });
        }
      }
      return res.status(409).json({ error: 'busy', message: 'Another edit is being saved. Please retry.' });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method' });
  } catch (e) {
    if (e.conflict) return res.status(409).json({ error: 'conflict', message: e.message });
    return res.status(502).json({ error: 'store', message: 'Shared records could not be loaded or saved.' });
  }
}
