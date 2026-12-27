import { gate } from '../lib/auth.js';
import { hasStore, redis } from '../lib/store.js';
import { slug } from '../lib/slug.js';

// LinkedIn hiring signals, fetched only when someone clicks Scan on the site.
// A startup posting founding roles has usually just closed a round, often before any announcement.
//
// GET  /api/linkedin -> { configured, shared, deals }   what earlier scans saved; spends no credits
// POST /api/linkedin    { roles: ["founding engineer"], location: "United States" }
//                       runs one job search per role (one API request each) and saves what it finds
//
// Uses linkedinscraperapi.com with the key in LINKEDIN_API_KEY. Without a shared store the results
// go back to the browser, which keeps them locally.
const BASE = process.env.LINKEDIN_API_BASE || 'https://api.linkedinscraperapi.com/api/v1';
const HASH = 'radar:linkedin';
const MAX_ROLES = 3;
const KEEP_DAYS = 45;
const FOUNDING = /\bfound(ing|er)\b|\bfirst (hire|engineer|employee|designer|salesperson)\b/i;
// Agencies post founding roles for clients they do not name, which says nothing about who raised.
const RECRUITER = /\b(recruit\w*|staffing|talent|search|headhunt\w*|jobot|cybercoders|aimhire|investigo|hired?|careers?|jobs?)\b|\bhunt$/i;
const REFUSED = { 401: 'The LinkedIn API key was refused. Check LINKEDIN_API_KEY.', 402: 'The LinkedIn API account is out of credits.', 429: 'The LinkedIn API rate limit was hit. Try again in a minute.' };
const str = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
const https = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u.split('?')[0] : '');

async function search(keywords, location) {
  const url = `${BASE}/linkedin/search?keywords=${encodeURIComponent(keywords)}&location=${encodeURIComponent(location)}&api_key=${encodeURIComponent(process.env.LINKEDIN_API_KEY)}`;
  let res;
  try { res = await fetch(url, { signal: AbortSignal.timeout(25000) }); }
  catch { throw new Error('LinkedIn could not be reached. Try again.'); }
  if (!res.ok) throw new Error(REFUSED[res.status] || `LinkedIn search failed (${res.status}).`);
  const body = await res.json();
  return Array.isArray(body.results) ? body.results : [];
}

// Job cards -> one row per company, in the same shape as the deals the daily scan writes.
function toDeals(cards, role, today) {
  const wantFounding = /found/i.test(role);
  const cutoff = new Date(Date.parse(today) - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const out = new Map();
  for (const c of cards) {
    // "Avent (YC S25)" -> name "Avent", with the accelerator batch kept as a tag.
    const raw = str(c.company, 80); const title = str(c.title, 100);
    const batch = (raw.match(/\((YC [A-Z]\d\d)\)/) || [])[1] || '';
    const name = raw.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    const id = slug(name);
    if (!id || !title || RECRUITER.test(name) || (wantFounding && !FOUNDING.test(title))) continue;
    const date = /^\d{4}-\d\d-\d\d$/.test(c.posted_date) ? c.posted_date : today;
    if (date < cutoff) continue;                                   // an old post is not a fresh signal
    const d = out.get(id) || { id, name, sources: ['linkedin'], date, stage: '', amount: 0, sector: batch, location: str(c.location, 60), roles: [], links: [] };
    if (!d.roles.includes(title)) d.roles.push(title);
    if (date > d.date) d.date = date;
    for (const [label, url] of [['Job post', https(c.url)], ['LinkedIn page', https(c.company_url)]]) {
      if (url && d.links.length < 4 && !d.links.some((l) => l.url === url)) d.links.push({ label, url });
    }
    out.set(id, d);
  }
  return [...out.values()];
}

async function stored() {
  const flat = (await redis('HGETALL', HASH)) || [];
  const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const deals = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    try { const d = JSON.parse(flat[i + 1]); if (d.date >= cutoff) deals.push(d); } catch { /* skip a damaged entry */ }
  }
  return deals;
}

export default async function handler(req, res) {
  if (!gate(req, res)) return;
  const configured = Boolean(process.env.LINKEDIN_API_KEY);
  const shared = hasStore();
  try {
    if (req.method === 'GET') return res.status(200).json({ configured, shared, deals: shared ? await stored() : [] });
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'method', message: 'Use GET or POST.' }); }
    if (!configured) return res.status(503).json({ error: 'setup', message: 'Add LINKEDIN_API_KEY in the Vercel project settings, then redeploy.' });

    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const roles = [...new Set((Array.isArray(b.roles) ? b.roles : []).map((r) => str(r, 60)).filter(Boolean))].slice(0, MAX_ROLES);
    const location = str(b.location, 60) || 'United States';
    if (!roles.length) return res.status(400).json({ error: 'invalid', message: 'Give at least one role to search for.' });

    const today = new Date().toISOString().slice(0, 10);
    const runs = await Promise.allSettled(roles.map((role) => search(role, location)));
    const failed = [...new Set(runs.filter((r) => r.status === 'rejected').map((r) => r.reason.message))];
    const requests = runs.filter((r) => r.status === 'fulfilled').length;

    // Merge the roles found per company across searches, and with what an earlier scan saved.
    const byId = new Map(shared ? (await stored()).map((d) => [d.id, d]) : []);
    const found = [];
    runs.forEach((r, i) => {
      if (r.status !== 'fulfilled') return;
      for (const d of toDeals(r.value, roles[i], today)) {
        const prev = byId.get(d.id);
        const next = prev ? { ...prev, date: d.date > prev.date ? d.date : prev.date,
          roles: [...new Set([...(prev.roles || []), ...d.roles])].slice(0, 5),
          links: [...(prev.links || []), ...d.links].filter((l, k, a) => a.findIndex((x) => x.url === l.url) === k).slice(0, 4) } : d;
        byId.set(d.id, next);
        if (!found.includes(d.id)) found.push(d.id);
      }
    });
    const deals = found.map((id) => byId.get(id));
    if (shared && deals.length) await redis('HSET', HASH, ...deals.flatMap((d) => [d.id, JSON.stringify(d)]));
    return res.status(200).json({ configured, shared, deals, requests, failed });
  } catch (e) {
    return res.status(502).json({ error: 'store', message: 'The scan could not be saved. Try again.' });
  }
}
