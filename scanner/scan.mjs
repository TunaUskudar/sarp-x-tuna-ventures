#!/usr/bin/env node
// Deal radar scanner.
// Pulls new startup raises from public sources and merges them into data/deals.json, which the site
// serves. The "Daily scan" GitHub Action runs this every morning and commits the result.
//
//   node scanner/scan.mjs               scan the last 7 days from every source
//   node scanner/scan.mjs --days 14     wider window
//   node scanner/scan.mjs --only news   one source: news | crunchbase
//
// Behind an HTTPS proxy run with NODE_USE_ENV_PROXY=1 (Node 22.21 or later).
//
// Sources
//   news        Funding headlines from a few hundred Google News searches (by round, sector, region and
//               outlet) and from startup-press feeds. See scanner/news.mjs.
//   crunchbase  Funding rounds from the Crunchbase API. Runs only when CRUNCHBASE_API_KEY is set
//               (a paid Crunchbase API plan).
//
// LinkedIn is not scanned here: the site's Scan button does that on demand (see api/linkedin.js),
// so it only spends API credits when someone clicks it.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { slug } from '../lib/slug.js';
import { FEEDS, searches, parseHeadline, tidyInvestors, regionOf } from './news.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : dflt; };
const DAYS = Number(opt('days', 7));
const ONLY = opt('only', '');
const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'deals.json');
const KEEP_DAYS = 45;                 // deals older than this drop off the list
// Sent as the User-Agent on every request; override with SCAN_USER_AGENT.
const UA = process.env.SCAN_USER_AGENT || 'deal-radar-scanner/1.0';
const NOW = new Date();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (d) => d.toISOString().slice(0, 10);
const daysAgo = (d) => Math.floor((NOW - new Date(d + 'T00:00:00Z')) / 864e5);

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(30000) });
      if (res.status === 404 || res.status === 403) return { status: res.status, text: '' };
      if (res.status === 429 || res.status >= 500) { await sleep(1500 * (i + 1)); continue; }
      return { status: res.status, text: await res.text() };
    } catch (e) {
      if (i === tries - 1) return { status: 0, text: '', error: String(e.cause?.message || e.message) };
      await sleep(1000 * (i + 1));
    }
  }
  return { status: 0, text: '' };
}

const decode = (s) => String(s ?? '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&').trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1]) : ''; };
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => m[1]);

const titleCase = (s) => /[a-z]/.test(s) ? s : s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())
  .replace(/\b(Ai|Llc|Usa|Us|Io|Hq|Ii|Iii|Iv)\b/g, (w) => w.toUpperCase());

// ---------------------------------------------------------------- funding news
const strip = (html) => decode(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const publisherless = (t) => t.replace(/\s+[-|–—]\s+[^-|–—]{2,45}$/, '');

export { slug, parseHeadline };

async function scanNews() {
  const deals = []; const seen = new Set(); const dump = [];
  let headlines = 0, failed = 0;
  // Outlet feeds first: their summaries say what the company does, which a search result does not.
  const sources = [...FEEDS.map(([label, url]) => [label, url, true]), ...searches(DAYS, NOW).map(([label, url]) => [label, url, false])];
  for (const [label, url, isFeed] of sources) {
    const { status, text, error } = await get(url);
    if (status !== 200) {
      failed++;
      if (isFeed) console.error(`news: ${label} feed unavailable (${status || error})`);
      else if (status === 429 || failed > 25) { console.error(`news: Google News is refusing searches (${status || error}); stopping early`); break; }
      continue;
    }
    let n = 0;
    for (const item of tags(text, 'item')) {
      const title = tag(item, 'title'), link = tag(item, 'link'), pub = new Date(tag(item, 'pubDate'));
      if (!title || !/^https:\/\//.test(link) || isNaN(pub) || seen.has(link)) continue;
      seen.add(link); headlines++;
      const date = iso(pub);
      if (daysAgo(date) > DAYS || daysAgo(date) < 0) continue;
      const h = parseHeadline(title);
      if (process.env.SCAN_DUMP) dump.push({ title, ok: !!h, name: h && h.name });
      if (!h || h.stage === 'Later' || h.usd > 60e6) continue;      // too late for an angel cheque
      const about = isFeed ? strip(tag(item, 'description')).replace(/\s*(\[…\]|\[\.\.\.\]|The post .* appeared first on .*)$/, '').slice(0, 300) : '';
      deals.push({
        id: slug(h.name), name: h.name, sources: ['news'], date,
        stage: h.stage, stageInferred: h.stageInferred,
        amount: h.amount, currency: h.currency, usd: h.usd,
        investors: h.investors, tier: h.tier, sector: h.sector, location: h.location, open: h.open,
        about, summary: publisherless(title),
        links: [{ label: (isFeed ? label : tag(item, 'source')) || label, url: link }],
      });
      n++;
    }
    if (isFeed) console.error(`news: ${label} feed gave ${n} funding headlines`);
    await sleep(isFeed ? 300 : 450);
  }
  if (process.env.SCAN_DUMP) await writeFile(process.env.SCAN_DUMP, JSON.stringify(dump));
  console.error(`news: ${sources.length - failed} of ${sources.length} sources answered, ${headlines} headlines read, ${deals.length} described a round`);
  return deals;
}

// ---------------------------------------------------------------- Crunchbase
// Needs a paid Crunchbase API key in CRUNCHBASE_API_KEY. Written from Crunchbase's v4 API reference
// and not yet run against a live key: check the first run's log.
const CB_STAGE = { pre_seed: 'Pre-seed', seed: 'Seed', angel: 'Seed', series_a: 'Series A' };
async function scanCrunchbase() {
  const key = process.env.CRUNCHBASE_API_KEY;
  if (!key) { console.error('crunchbase: skipped, no CRUNCHBASE_API_KEY'); return []; }
  const since = iso(new Date(NOW - DAYS * 864e5));
  let res;
  try {
    res = await fetch('https://api.crunchbase.com/v4/data/searches/funding_rounds', {
      method: 'POST',
      headers: { 'X-cb-user-key': key, 'Content-Type': 'application/json', 'User-Agent': UA },
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        field_ids: ['identifier', 'announced_on', 'investment_type', 'money_raised', 'funded_organization_identifier', 'funded_organization_location', 'funded_organization_description', 'lead_investor_identifiers'],
        query: [
          { type: 'predicate', field_id: 'announced_on', operator_id: 'gte', values: [since] },
          { type: 'predicate', field_id: 'investment_type', operator_id: 'includes', values: Object.keys(CB_STAGE) },
        ],
        order: [{ field_id: 'announced_on', sort: 'desc' }],
        limit: 200,
      }),
    });
  } catch (e) { console.error(`crunchbase: unavailable (${e.message})`); return []; }
  if (!res.ok) { console.error(`crunchbase: request refused (${res.status})`); return []; }
  const body = await res.json().catch(() => ({}));
  const deals = [];
  for (const e of body.entities || []) {
    const p = e.properties || {};
    const org = p.funded_organization_identifier || {};
    if (!org.value || !/^\d{4}-\d\d-\d\d$/.test(p.announced_on || '')) continue;
    const money = p.money_raised || {};
    deals.push({
      id: slug(org.value), name: org.value, sources: ['crunchbase'], date: p.announced_on,
      stage: CB_STAGE[p.investment_type] || '', stageInferred: false,
      amount: Number(money.value) || 0, currency: money.currency || 'USD',
      investors: (p.lead_investor_identifiers || []).map((i) => i.value).filter(Boolean).join(', '),
      location: (p.funded_organization_location || []).map((l) => l.value).filter(Boolean).slice(0, 2).join(', '),
      summary: p.funded_organization_description || '',
      links: org.permalink ? [{ label: 'Crunchbase', url: `https://www.crunchbase.com/organization/${org.permalink}` }] : [],
    });
  }
  console.error(`crunchbase: ${deals.length} funding rounds`);
  return deals;
}

// ---------------------------------------------------------------- merge and write
// The same company seen twice becomes one row. Crunchbase's structured facts beat a headline's guesses.
function merge(all) {
  const byId = new Map();
  // Rows from the retired SEC source are dropped when an older data file still holds them.
  for (const d of all.filter((x) => x.id && !x.sources.includes('sec')).sort((a, b) => a.date.localeCompare(b.date))) {
    // "Almighty Campus" and "AlmightyCampus" are one company.
    const key = d.id.replace(/-/g, '');
    const prev = byId.get(key);
    if (!prev) { byId.set(key, d); continue; }
    // The row that names its round and amount leads; the other fills the gaps.
    const weight = (x) => (x.sources.includes('crunchbase') ? 4 : 0) + (x.stageInferred ? 0 : 2) + (x.amount ? 1 : 0);
    const base = weight(prev) > weight(d) ? prev : d;
    const other = base === d ? prev : d;
    const links = [...base.links, ...other.links].filter((l, i, a) => a.findIndex((x) => x.url === l.url) === i).slice(0, 8);
    const pick = (k) => base[k] || other[k] || '';
    const backers = tidyInvestors([base.investors, other.investors].filter(Boolean).join(', '));
    byId.set(key, {
      ...other, ...base,
      amount: base.amount || other.amount || 0, currency: base.amount ? base.currency : other.currency || base.currency, usd: base.amount ? base.usd || 0 : other.usd || 0,
      summary: pick('summary'), about: pick('about'), sector: pick('sector'), location: pick('location'),
      // One headline saying the round closed settles it; otherwise any headline saying it is still open counts.
      open: [base.open, other.open].includes('closed') ? 'closed' : pick('open'),
      investors: backers, tier: Math.max(base.tier || 0, other.tier || 0),
      sources: [...new Set([...prev.sources, ...d.sources])], links,
      // The first sighting is the date that matters: how long the round has been public.
      date: d.date < prev.date ? d.date : prev.date,
    });
  }
  return [...byId.values()];
}

// Re-read a saved news deal with today's headline reader, so every fix to the reader also cleans the
// deals already on file. A headline it no longer accepts is dropped.
function reread(d) {
  if (!d.summary || d.sources.join() !== 'news') return d;
  const h = parseHeadline(d.summary);
  if (!h || h.stage === 'Later' || h.usd > 60e6) return null;
  return { ...d, id: slug(h.name), name: h.name, usd: d.usd || h.usd, tier: Math.max(d.tier || 0, h.tier), investors: tidyInvestors(d.investors || h.investors),
    sector: h.sector || d.sector || '', location: h.location || d.location || '', open: h.open || d.open || '' };
}

async function main() {
  const found = [];
  if (!ONLY || ONLY === 'news') found.push(...await scanNews());
  if (!ONLY || ONLY === 'crunchbase') found.push(...await scanCrunchbase());
  // Keep what earlier scans found, so a company stays listed after it leaves today's window.
  let old = [];
  try { old = (JSON.parse(await readFile(DATA, 'utf8')).deals || []).map(reread).filter(Boolean); } catch { /* first run */ }
  const deals = merge([...old, ...found])
    .filter((d) => daysAgo(d.date) <= KEEP_DAYS)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .map((d) => ({ ...d, region: regionOf(d) }));
  await mkdir(path.dirname(DATA), { recursive: true });
  // One deal per line, so each day's commit shows only the companies that changed.
  await writeFile(DATA, `{"scannedAt":${JSON.stringify(NOW.toISOString())},"deals":[\n${deals.map((d) => JSON.stringify(d)).join(',\n')}\n]}\n`);
  const fresh = deals.length - old.filter((o) => deals.some((d) => d.id === o.id)).length;
  console.error(`done: ${found.length} found, ${fresh} new, ${deals.length} listed -> ${DATA}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
