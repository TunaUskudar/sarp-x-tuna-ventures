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
//   news        Funding headlines from Google News searches and startup-press RSS feeds.
//   crunchbase  Funding rounds from the Crunchbase API. Runs only when CRUNCHBASE_API_KEY is set
//               (a paid Crunchbase API plan).
//
// LinkedIn is not scanned here: the site's Scan button does that on demand (see api/linkedin.js),
// so it only spends API credits when someone clicks it.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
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

// A stable id for a company name, so the same company from two sources lands on one row.
export function slug(name) {
  return String(name).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[,.]?\s+(inc|incorporated|corp|corporation|co|company|ltd|limited|llc|plc|pbc|gmbh|sas|bv|ab)\.?$/i, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

const stageFromAmount = (usd) => !usd ? '' : usd <= 1.5e6 ? 'Pre-seed' : usd <= 6e6 ? 'Seed' : usd <= 30e6 ? 'Series A' : 'Later';

// ---------------------------------------------------------------- funding news
const gnews = (q) => ['Google News', 'https://news.google.com/rss/search?q=' + encodeURIComponent(q + ' when:7d') + '&hl=en-US&gl=US&ceid=US:en'];
const FEEDS = [
  gnews('"raises" ("pre-seed" OR "seed round" OR "seed funding")'),
  gnews('startup ("raises" OR "secures" OR "closes") "Series A"'),
  gnews('startup ("secures" OR "closes" OR "lands" OR "bags") ("pre-seed" OR "seed")'),
  gnews('("emerges from stealth" OR "launches with" OR "comes out of stealth") ("seed" OR "pre-seed" OR "funding")'),
  gnews('"angel round" OR "angel funding" startup raises'),
  gnews('"raises" "seed" (AI OR fintech OR "climate tech" OR healthtech OR robotics OR cybersecurity)'),
  gnews('site:finsmes.com (seed OR "pre-seed" OR "Series A")'),
  gnews('site:techcrunch.com OR site:venturebeat.com OR site:axios.com raises (seed OR "pre-seed" OR "Series A")'),
  gnews('site:tech.eu OR site:eu-startups.com OR site:sifted.eu raises (seed OR "pre-seed")'),
  gnews('site:techinasia.com OR site:inc42.com OR site:techcabal.com OR site:wamda.com raises (seed OR "pre-seed")'),
  gnews('site:prnewswire.com OR site:businesswire.com OR site:globenewswire.com "seed funding" OR "pre-seed" raises'),
  ['TechCrunch', 'https://techcrunch.com/category/startups/feed/'],
  ['Crunchbase News', 'https://news.crunchbase.com/feed/'],
];
const VERB = '(?:raises|raised|secures|secured|closes|closed|lands|landed|nabs|bags|snags|scores|banks|gets|receives|received|completes|announces|picks up|pulls in|brings in|hauls in|emerges from stealth with|comes out of stealth with|exits stealth with|launches with|debuts with)';
const HEADLINE = new RegExp(`^(.{2,70}?)\\s+${VERB}\\s+(.*)$`, 'i');
const MONEY = /([$€£])\s?([\d][\d.,]*)\s?(k|thousand|m|mn|mm|million|b|bn|billion)?\b/i;

export function parseHeadline(title) {
  const clean = title.replace(/\s+[-|–—]\s+[^-|–—]{2,40}$/, '').trim();   // drop the trailing "- Publisher"
  const m = clean.match(HEADLINE);
  if (!m) return null;
  const money = m[2].match(MONEY);
  if (!money) return null;
  let amount = Number(money[2].replace(/,/g, ''));
  const unit = (money[3] || '').toLowerCase();
  if (/^(k|thousand)$/.test(unit)) amount *= 1e3; else if (/^(m|mn|mm|million)$/.test(unit)) amount *= 1e6; else if (/^(b|bn|billion)$/.test(unit)) amount *= 1e9;
  if (!Number.isFinite(amount) || amount < 50e3) return null;
  // "AI startup Acme Robotics" -> "Acme Robotics": keep the trailing run of capitalised words.
  const GENERIC = /^(startup|start-up|platform|company|firm|app|maker|developer|provider|venture|spinout|spin-off|unicorn|lab|studio|[a-z]{2,8}tech)$/i;
  let name = m[1].replace(/^.*?:\s+/, '').replace(/,.*$/, '')
    .replace(/\s+(launches|unveils|emerges|debuts|exits|comes out|officially|has|just|quietly)\b.*$/i, '')   // "Acme Launches X and" raises
    .replace(/^.*\b[\w.]+-(based|backed|founded|led|born|focused|powered|native|inspired)\s+/i, '')                // "London-based", "YC-backed"
    .replace(/^.*?\b\S+['’]s\s+/, '')                                                                  // "UAE's Byzanlink"
    .trim();
  let words = name.split(/\s+/);
  const lastGeneric = words.findLastIndex((w) => GENERIC.test(w));
  if (lastGeneric === words.length - 1) return null;                // "Croatian sports startup raises": no company named
  if (lastGeneric >= 0) words = words.slice(lastGeneric + 1);       // "Healthcare Startup Zoomedo" -> "Zoomedo"
  let start = words.length;
  while (start > 0 && /^[A-Z0-9][\w.&'’+-]*$/.test(words[start - 1])) start--;
  name = (start < words.length ? words.slice(start) : words).join(' ');
  if (!name || name.length > 40 || name.split(' ').length > 4 || /^(the|this|how|why|it|we|who|what)$/i.test(name)) return null;
  const st = clean.match(/\b(pre-?seed|seed|series\s+[a-f]\d?|angel)\b/i);
  let stage = '';
  if (st) { const s = st[1].toLowerCase(); stage = /pre/.test(s) ? 'Pre-seed' : /seed|angel/.test(s) ? 'Seed' : /series\s+a/.test(s) ? 'Series A' : 'Later'; }
  const lead = clean.match(/\b(?:[Ll]ed [Bb]y|[Bb]acked [Bb]y|from)\s+([A-Z][^,.;:|]{2,60}?)(?=\s+(?:to|for|as|and|at|in)\s|[,.;:|]|$)/);
  const currency = { $: 'USD', '€': 'EUR', '£': 'GBP' }[money[1]];
  return { name, amount, currency, stage: stage || stageFromAmount(amount), stageInferred: !stage, investors: lead ? lead[1].trim() : '' };
}

async function scanNews() {
  const deals = [];
  for (const [label, url] of FEEDS) {
    const { status, text, error } = await get(url);
    if (status !== 200) { console.error(`news: ${label} unavailable (${status || error})`); continue; }
    let n = 0;
    for (const item of tags(text, 'item')) {
      const title = tag(item, 'title'), link = tag(item, 'link'), pub = new Date(tag(item, 'pubDate'));
      if (!title || !/^https:\/\//.test(link) || isNaN(pub)) continue;
      const date = iso(pub);
      if (daysAgo(date) > DAYS) continue;
      const h = parseHeadline(title);
      if (!h || h.stage === 'Later' || h.amount > 60e6) continue;      // too late for an angel cheque
      deals.push({
        id: slug(h.name), name: h.name, sources: ['news'], date,
        stage: h.stage, stageInferred: h.stageInferred,
        amount: h.amount, currency: h.currency,
        investors: h.investors, summary: title.replace(/\s+[-|–—]\s+[^-|–—]{2,40}$/, ''),
        links: [{ label: tag(item, 'source') || label, url: link }],
      });
      n++;
    }
    console.error(`news: ${label} gave ${n} funding headlines`);
    await sleep(300);
  }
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
    res = await fetch('https://api.crunchbase.com/api/v4/searches/funding_rounds', {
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
    const prev = byId.get(d.id);
    if (!prev) { byId.set(d.id, d); continue; }
    const base = prev.sources.includes('crunchbase') && !d.sources.includes('crunchbase') ? prev : d;
    const other = base === d ? prev : d;
    const links = [...base.links, ...other.links].filter((l, i, a) => a.findIndex((x) => x.url === l.url) === i).slice(0, 6);
    byId.set(d.id, {
      ...other, ...base,
      stage: base.stageInferred && other.stage && !other.stageInferred ? other.stage : base.stage,
      stageInferred: base.stageInferred && !(other.stage && !other.stageInferred),
      summary: base.summary || other.summary || '', investors: base.investors || other.investors || '',
      location: base.location || other.location || '',
      sources: [...new Set([...prev.sources, ...d.sources])], links,
      date: d.date > prev.date ? d.date : prev.date,
    });
  }
  return [...byId.values()];
}

async function main() {
  const found = [];
  if (!ONLY || ONLY === 'news') found.push(...await scanNews());
  if (!ONLY || ONLY === 'crunchbase') found.push(...await scanCrunchbase());
  // Keep what earlier scans found, so a company stays listed after it leaves today's window.
  let old = [];
  try { old = JSON.parse(await readFile(DATA, 'utf8')).deals || []; } catch { /* first run */ }
  const deals = merge([...old, ...found])
    .filter((d) => daysAgo(d.date) <= KEEP_DAYS)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  await mkdir(path.dirname(DATA), { recursive: true });
  // One deal per line, so each day's commit shows only the companies that changed.
  await writeFile(DATA, `{"scannedAt":${JSON.stringify(NOW.toISOString())},"deals":[\n${deals.map((d) => JSON.stringify(d)).join(',\n')}\n]}\n`);
  const fresh = deals.length - old.filter((o) => deals.some((d) => d.id === o.id)).length;
  console.error(`done: ${found.length} found, ${fresh} new, ${deals.length} listed -> ${DATA}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
