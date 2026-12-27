import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gate } from '../lib/auth.js';

// GET /api/deals -> { scannedAt, deals: [...] }, the file the daily scan commits.
export default function handler(req, res) {
  if (!gate(req, res)) return;
  const file = path.join(process.cwd(), 'data', 'deals.json');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(200).send(readFileSync(file, 'utf8'));
}
