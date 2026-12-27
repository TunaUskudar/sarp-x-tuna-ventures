import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gate } from '../lib/auth.js';

// GET /api/founders -> { updatedAt, founders: [...] }, the file scanner/founders.mjs writes.
export default function handler(req, res) {
  if (!gate(req, res)) return;
  let body = '{"founders":[]}';
  try { body = readFileSync(path.join(process.cwd(), 'data', 'founders.json'), 'utf8'); } catch { /* no import yet */ }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(200).send(body);
}
