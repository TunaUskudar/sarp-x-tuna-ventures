#!/usr/bin/env node
// Deal radar scanner.
// Pulls new raises from public sources and merges them into data/deals.json, which the site serves.
// The "Daily scan" GitHub Action runs this every morning and commits the result.
//
//   node scanner/scan.mjs               scan the last 7 days from every source
//   node scanner/scan.mjs --days 14     wider window
//   node scanner/scan.mjs --only sec    one source: sec | news
//
// Behind an HTTPS proxy run with NODE_USE_ENV_PROXY=1 (Node 22.21 or later).
//
// Sources
//   sec   SEC EDGAR Form D notices. A private company selling securities under Reg D must file one
//         within 15 days of its first sale. The filing gives the amount sold so far and the amount
//         still unsold, so it is the one public source that shows a round is still open.
//   news  Funding headlines from public RSS feeds.
//
// Crunchbase, PitchBook and LinkedIn are not scanned: Crunchbase and PitchBook sell their data
// under licence, and LinkedIn's terms forbid automated collection. See addCrunchbase() below
// for where a licensed Crunchbase API key would plug in.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : dflt; };
const DAYS = Number(opt('days', 7));
const ONLY = opt('only', '');
const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'deals.json');
const KEEP_DAYS = 45;                 // deals older than this drop off the list
// The SEC asks automated clients to identify themselves; set SCAN_USER_AGENT to "Name email".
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

// Run `fn` over `items`, `n` at a time, with a pause between starts (SEC allows 10 requests/s).
async function pool(items, n, gapMs, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
      await sleep(gapMs);
    }
  }));
  return out;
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

// ---------------------------------------------------------------- scoring
// How early and how reachable a round looks to an angel. Each point has a stated reason.
export function score(d) {
  let s = 0; const why = [];
  const add = (n, text) => { s += n; why.push(text); };
  if (d.open) add(30, 'Round still open');
  if (d.open && d.target && d.remaining / d.target > 0.5) add(5, 'More than half still unsold');
  if (d.stage === 'Pre-seed') add(25, 'Pre-seed size'); else if (d.stage === 'Seed') add(22, 'Seed size'); else if (d.stage === 'Series A') add(8, 'Series A');
  const age = daysAgo(d.date);
  if (age <= 3) add(20, 'Surfaced in the last 3 days'); else if (age <= 7) add(12, 'Surfaced this week'); else if (age <= 14) add(6, 'Surfaced in the last 2 weeks');
  if (d.firstSale && daysAgo(d.firstSale) <= 21) add(10, 'First money in under 3 weeks ago');
  if (d.yearInc && d.yearInc >= NOW.getUTCFullYear() - 2) add(8, 'Company under 3 years old');
  if ((d.sources || []).length > 1) add(6, 'Seen in more than one source');
  return { score: Math.min(100, s), why };
}

const stageFromAmount = (usd) => !usd ? '' : usd <= 1.5e6 ? 'Pre-seed' : usd <= 6e6 ? 'Seed' : usd <= 30e6 ? 'Series A' : 'Later';

// ---------------------------------------------------------------- SEC Form D
const SEC = 'https://www.sec.gov/Archives/';
const SKIP_INDUSTRY = /pooled investment|reits|residential|commercial$|other real estate|construction|oil and gas|coal|investing|commercial banking|investment banking|insurance|lodging|restaurants|tourism|airlines|electric utilities/i;
const SKIP_NAME = /\b(fund|spv|reit|trust|bancorp|bank|holdings?|partners|properties|realty|ventures?|capital|opportunity|l\.?p\.?|llc)\b/i;

async function formDIndex(day) {
  const y = day.getUTCFullYear(), q = Math.floor(day.getUTCMonth() / 3) + 1;
  const { status, text } = await get(`${SEC}edgar/daily-index/${y}/QTR${q}/form.${iso(day).replace(/-/g, '')}.idx`);
  if (status !== 200) return [];
  const rows = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^(D|D\/A)\s{2,}(.+?)\s{2,}(\d+)\s+(\d{8})\s+(edgar\/data\/\S+)\s*$/);
    if (m) rows.push({ form: m[1], name: m[2].trim(), cik: m[3], filed: `${m[4].slice(0, 4)}-${m[4].slice(4, 6)}-${m[4].slice(6)}`, file: m[5] });
  }
  return rows;
}

function parseFormD(xml, row) {
  const issuer = tag(xml, 'primaryIssuer');
  const offering = tag(xml, 'offeringData');
  const num = (s) => { const n = Number(String(s).replace(/[^0-9.]/g, '')); return Number.isFinite(n) && n > 0 ? n : 0; };
  const sold = num(tag(offering, 'totalAmountSold'));
  const targetRaw = tag(offering, 'totalOfferingAmount');
  const target = /indefinite/i.test(targetRaw) ? 0 : num(targetRaw);
  const remaining = target ? Math.max(0, target - sold) : 0;
  const yearInc = Number(tag(tag(issuer, 'yearOfInc'), 'value')) || 0;
  const people = tags(xml, 'relatedPersonInfo').slice(0, 5).map((p) => ({
    name: titleCase([tag(p, 'firstName'), tag(p, 'lastName')].filter(Boolean).join(' ')),
    role: tags(p, 'relationship').map(decode).join(', '),
  })).filter((p) => p.name);
  const name = titleCase(tag(issuer, 'entityName') || row.name);
  const city = titleCase(tag(issuer, 'city'));
  const code = tag(issuer, 'stateOrCountry');                       // US state code, or a letter-digit code for other countries
  const state = /^[A-Z]{2}$/.test(code) ? code : titleCase(tag(issuer, 'stateOrCountryDescription'));
  const folder = row.file.replace(/\.txt$/, '').replace(/-/g, '');
  return {
    id: slug(name), name,
    sources: ['sec'], date: row.filed,
    stage: stageFromAmount(target || sold), stageInferred: true,
    amount: sold, target, remaining, currency: 'USD',
    open: remaining > 0 || (!target && /indefinite/i.test(targetRaw)),
    firstSale: tag(tag(offering, 'dateOfFirstSale'), 'value'),
    sector: tag(offering, 'industryGroupType').replace(/^Other$/, ''),
    location: [city, state].filter(Boolean).join(', '),
    yearInc, entityType: tag(issuer, 'entityType'),
    investorCount: Number(tag(offering, 'totalNumberAlreadyInvested')) || 0,
    minInvestment: num(tag(offering, 'minimumInvestmentAccepted')),
    amendment: row.form === 'D/A',
    people,
    links: [{ label: 'SEC filing', url: `https://www.sec.gov/Archives/${folder}/` }],
  };
}

function looksLikeStartup(d) {
  if (!/^corporation$/i.test(d.entityType)) return false;         // funds and property deals file as LLCs and LPs
  if (SKIP_INDUSTRY.test(d.sector) || SKIP_NAME.test(d.name)) return false;
  if (d.yearInc && d.yearInc < NOW.getUTCFullYear() - 7) return false;
  const size = d.target || d.amount;
  if (!size || size < 250e3 || size > 40e6) return false;
  return true;
}

async function scanSEC() {
  const days = [];
  for (let i = 0; i <= DAYS; i++) days.push(new Date(NOW - i * 864e5));
  const rows = (await pool(days, 2, 200, formDIndex)).flat();
  console.error(`sec: ${rows.length} Form D filings in ${DAYS} days`);
  let failed = 0;
  const deals = await pool(rows, 4, 400, async (row) => {       // 4 workers x 400 ms pause keeps this under 10 requests/s
    const folder = row.file.replace(/\.txt$/, '').replace(/-/g, '');
    const { status, text } = await get(`${SEC}${folder}/primary_doc.xml`);
    if (status !== 200) { failed++; return null; }
    return parseFormD(text, row);
  });
  const kept = deals.filter((d) => d && looksLikeStartup(d));
  console.error(`sec: ${kept.length} look like startup rounds (${failed} filings unreadable)`);
  return kept;
}

// ---------------------------------------------------------------- funding news
const FEEDS = [
  ['Google News', 'https://news.google.com/rss/search?q=' + encodeURIComponent('"raises" ("pre-seed" OR "seed round" OR "seed funding") when:7d') + '&hl=en-US&gl=US&ceid=US:en'],
  ['Google News', 'https://news.google.com/rss/search?q=' + encodeURIComponent('startup ("raises" OR "secures" OR "closes") "Series A" when:7d') + '&hl=en-US&gl=US&ceid=US:en'],
  ['Google News', 'https://news.google.com/rss/search?q=' + encodeURIComponent('site:finsmes.com (seed OR "pre-seed" OR "Series A") when:7d') + '&hl=en-US&gl=US&ceid=US:en'],
  ['Google News', 'https://news.google.com/rss/search?q=' + encodeURIComponent('site:techcrunch.com OR site:tech.eu OR site:eu-startups.com raises (seed OR "pre-seed") when:7d') + '&hl=en-US&gl=US&ceid=US:en'],
  ['TechCrunch', 'https://techcrunch.com/category/startups/feed/'],
  ['Crunchbase News', 'https://news.crunchbase.com/feed/'],
];
const VERB = '(?:raises|raised|secures|secured|closes|closed|lands|landed|nabs|bags|snags|scores|banks|gets|receives|received|completes|announces|picks up|pulls in|brings in|hauls in)';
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
  const GENERIC = /^(startup|start-up|platform|company|firm|app|maker|developer|provider|venture|spinout|spin-off|unicorn|lab|studio|fintech|healthtech|biotech|edtech|proptech|insurtech|agritech|deeptech)$/i;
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
        amount: h.amount, currency: h.currency, target: 0, remaining: 0, open: false,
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

// Where a licensed Crunchbase key would plug in (api.crunchbase.com/api/v4/searches/funding_rounds,
// header X-cb-user-key). Return deals in the same shape with sources: ['crunchbase'].
async function addCrunchbase() { return []; }

// ---------------------------------------------------------------- merge and write
function merge(all) {
  const byId = new Map();
  for (const d of all.sort((a, b) => a.date.localeCompare(b.date))) {
    if (!d.id) continue;
    const prev = byId.get(d.id);
    if (!prev) { byId.set(d.id, d); continue; }
    const sec = [d, prev].find((x) => x.sources.includes('sec'));       // filing facts win over headline guesses
    const other = sec === d ? prev : d;
    const links = [...prev.links, ...d.links].filter((l, i, a) => a.findIndex((x) => x.url === l.url) === i).slice(0, 6);
    byId.set(d.id, {
      ...other, ...(sec || d),
      stage: other.stageInferred === false ? other.stage : (sec || d).stage,
      stageInferred: other.stageInferred === false ? false : (sec || d).stageInferred,
      summary: prev.summary || d.summary || '', investors: prev.investors || d.investors || '',
      sources: [...new Set([...prev.sources, ...d.sources])], links,
      date: d.date > prev.date ? d.date : prev.date,
    });
  }
  return [...byId.values()].map((d) => ({ ...d, ...score(d) }));
}

async function main() {
  const found = [];
  if (!ONLY || ONLY === 'sec') found.push(...await scanSEC());
  if (!ONLY || ONLY === 'news') found.push(...await scanNews());
  found.push(...await addCrunchbase());
  // Keep what earlier scans found, so a company stays listed after it leaves today's window.
  let old = [];
  try { old = JSON.parse(await readFile(DATA, 'utf8')).deals || []; } catch { /* first run */ }
  const deals = merge([...old, ...found])
    .filter((d) => daysAgo(d.date) <= KEEP_DAYS)
    .map(({ score: _s, why: _w, ...d }) => d)                       // the site scores deals itself, by today's date
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  await mkdir(path.dirname(DATA), { recursive: true });
  // One deal per line, so each day's commit shows only the companies that changed.
  await writeFile(DATA, `{"scannedAt":${JSON.stringify(NOW.toISOString())},"deals":[\n${deals.map((d) => JSON.stringify(d)).join(',\n')}\n]}\n`);
  const fresh = deals.length - old.filter((o) => deals.some((d) => d.id === o.id)).length;
  console.error(`done: ${found.length} found, ${fresh} new, ${deals.length} listed, ${deals.filter((d) => d.open).length} still open -> ${DATA}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
