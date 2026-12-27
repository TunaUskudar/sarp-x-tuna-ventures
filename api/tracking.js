import { gate } from '../lib/auth.js';
import { hasStore, redis } from '../lib/store.js';

const HASH = 'radar:tracking';
const STATUS = new Set(['', 'watching', 'contacted', 'passed']);
const str = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);

// GET  /api/tracking -> { shared: true, items: { [dealId]: { status, note, name, by, updatedAt } } }
//                       { shared: false } when no store is connected; the page then keeps notes in the browser.
// POST /api/tracking    { id, status, note, name, by } saves one company's status and notes.
export default async function handler(req, res) {
  if (!gate(req, res)) return;
  if (!hasStore()) return res.status(200).json({ shared: false });
  try {
    if (req.method === 'GET') {
      const flat = (await redis('HGETALL', HASH)) || [];
      const items = {};
      for (let i = 0; i + 1 < flat.length; i += 2) {
        try { items[flat[i]] = JSON.parse(flat[i + 1]); } catch { /* skip a damaged entry */ }
      }
      return res.status(200).json({ shared: true, items });
    }
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const id = str(b.id, 80);
      if (!/^[a-z0-9-]+$/.test(id) || !STATUS.has(b.status)) return res.status(400).json({ error: 'invalid', message: 'Unknown deal id or status.' });
      const item = { status: b.status, note: str(b.note, 4000), name: str(b.name, 80), by: str(b.by, 40), updatedAt: new Date().toISOString() };
      await redis('HSET', HASH, id, JSON.stringify(item));
      return res.status(200).json({ ok: true, item });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method', message: 'Use GET or POST.' });
  } catch (e) {
    return res.status(502).json({ error: 'store', message: 'The shared store did not answer.' });
  }
}
