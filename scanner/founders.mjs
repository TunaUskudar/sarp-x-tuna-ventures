// Stealth founders: turns a people-search export into data/founders.json, which the Founders tab shows.
//
//   node scanner/founders.mjs export.json
//
// The export is a JSON array of rows { school, name, title, company, started, url, location }: people who
// list a founder role at a "Stealth Startup" page on LinkedIn and studied at `school`. The rows come from
// a people search (Clay's public people data); nothing here calls a network. A person found under two
// schools becomes one founder with both. Founders from earlier imports stay listed until their start
// date is more than KEEP_MONTHS old, so a refresh only ever adds people and updates the ones it sees.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'founders.json');
const KEEP_MONTHS = 12;
const FOUNDER = /\bco-?founder\b|\bfounder\b|\bCEO\b|\bCTO\b|\bchief\b/i;
const str = (v, max) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);
const months = (ym) => { const m = /^(\d{4})-(\d\d)/.exec(ym || ''); return m ? +m[1] * 12 + +m[2] - 1 : NaN; };

// "https://www.linkedin.com/in/Jane-Doe-123/?x=1" -> ["f-jane-doe-123", "https://www.linkedin.com/in/Jane-Doe-123"]
export function profile(url) {
  const m = /^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#]+)/i.exec(str(url, 300));
  if (!m) return null;
  let vanity = m[1]; try { vanity = decodeURIComponent(vanity); } catch { /* keep as written */ }
  const id = vanity.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);
  return id ? ['f-' + id, 'https://www.linkedin.com/in/' + m[1]] : null;
}

export function merge(existing, rows, today) {
  const byId = new Map(existing.map((f) => [f.id, { ...f, schools: [...f.schools] }]));
  let added = 0, skipped = 0;
  for (const r of rows) {
    const p = profile(r.url); const name = str(r.name, 80); const school = str(r.school, 40);
    const started = /^\d{4}-\d\d/.test(r.started || '') ? r.started.slice(0, 7) : '';
    // The search also matches "Founding Engineer": an early hire, not a founder.
    if (!p || !name || !school || !started || !FOUNDER.test(str(r.title, 80))) { skipped++; continue; }
    const [id, url] = p;
    const f = byId.get(id) || { id, name, title: '', company: '', started, schools: [], location: '', url, seen: today };
    if (!byId.has(id)) { byId.set(id, f); added++; }
    Object.assign(f, { name, title: str(r.title, 80) || f.title, company: str(r.company, 60) || f.company, started, location: str(r.location, 80) || f.location, url });
    if (!f.schools.includes(school)) f.schools.push(school);
  }
  const now = months(today);
  const founders = [...byId.values()].filter((f) => now - months(f.started) <= KEEP_MONTHS)
    .sort((a, b) => b.started.localeCompare(a.started) || a.name.localeCompare(b.name));
  return { founders, added, skipped };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node scanner/founders.mjs export.json'); process.exit(1); }
  const rows = JSON.parse(await readFile(file, 'utf8'));
  let existing = [];
  try { existing = JSON.parse(await readFile(DATA, 'utf8')).founders || []; } catch { /* first import */ }
  const today = new Date().toISOString().slice(0, 10);
  const { founders, added, skipped } = merge(existing, rows, today);
  const body = '{\n "updatedAt": ' + JSON.stringify(new Date().toISOString()) + ',\n "founders": [\n' + founders.map((f) => JSON.stringify(f)).join(',\n') + '\n ]\n}\n';
  await writeFile(DATA, body);
  console.error(`founders: ${rows.length} rows read, ${added} new, ${skipped} skipped, ${founders.length} listed -> ${DATA}`);
}
