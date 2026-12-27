import { gate } from '../lib/auth.js';
import { hasStore, redis } from '../lib/store.js';

// Shortlist a company into the shared Notion "Deal Flow" database with one click.
//
// GET  /api/notion -> { configured, items: { [dealId]: notionPageUrl } }   what was already sent
// POST /api/notion    { id, name, stage, amount, currency, sector, summary, about, investors, location,
//                       link, note, by }
//                     -> { ok, url, existed }   creates the page, or returns the one already there
//
// Needs NOTION_TOKEN (an internal integration that the Deal Flow database is shared with).
// NOTION_DATA_SOURCE_ID defaults to the Deal Flow data source; override it to point elsewhere.
const API = 'https://api.notion.com/v1';
const VERSION = '2025-09-03';
const HASH = 'radar:notion';
const DEFAULT_DS = '443ecab2-4c4c-815d-9382-000bd0cc5ac2';
const ROUNDS = { 'pre-seed': 'Pre-seed', 'seed': 'Seed', 'series a': 'Series A' };
const SECTORS = ['AI', 'SaaS', 'Consumer', 'E-commerce', 'Fintech', 'Marketplace'];

const str = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
const https = (u) => (typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u) ? u.slice(0, 1900) : '');
const text = (s) => [{ type: 'text', text: { content: s.slice(0, 1990) } }];
const token = () => process.env.NOTION_TOKEN || '';
const dataSource = () => (process.env.NOTION_DATA_SOURCE_ID || DEFAULT_DS).replace(/^collection:\/\//, '');

async function notion(path, body) {
  let res;
  try {
    res = await fetch(API + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token()}`, 'Notion-Version': VERSION, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch { throw Object.assign(new Error('Notion could not be reached. Try again.'), { status: 502 }); }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = res.status === 401 ? 'Notion refused the token. Check NOTION_TOKEN.'
      : res.status === 404 ? 'Notion cannot see the Deal Flow database. Share it with the integration (••• > Connections).'
      : `Notion said: ${str(out.message, 200) || res.status}`;
    throw Object.assign(new Error(msg), { status: 502 });
  }
  return out;
}

const money = (n, cur) => (n ? `${cur && cur !== 'USD' ? cur + ' ' : '$'}${n >= 1e6 ? +(n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : n}` : '');

export function buildPage(d) {
  const round = ROUNDS[str(d.stage, 20).toLowerCase()];
  const sectors = SECTORS.filter((s) => str(d.sector, 120).toLowerCase().includes(s.toLowerCase()));
  const amount = Number.isFinite(+d.amount) && +d.amount > 0 ? money(+d.amount, str(d.currency, 5)) : '';
  const oneLiner = str(d.about, 300) || str(d.summary, 300);
  const props = {
    Company: { title: text(str(d.name, 120)) },
    Status: { status: { name: 'Sourced' } },
    'Found Via': { select: { name: 'Deal Radar' } },
    'Source / Intro': { rich_text: text(['Deal Radar', str(d.by, 40) && 'shortlisted by ' + str(d.by, 40)].filter(Boolean).join(' · ')) },
  };
  if (oneLiner) props['One-liner'] = { rich_text: text(oneLiner) };
  if (round) props.Round = { select: { name: round } };
  if (sectors.length) props.Sector = { multi_select: sectors.map((name) => ({ name })) };
  if (https(d.link)) props['Radar Link'] = { url: https(d.link) };

  const facts = [
    ['Round', [str(d.stage, 20), amount].filter(Boolean).join(', ')],
    ['Backers named', str(d.investors, 240)],
    ['Based in', str(d.location, 120)],
    ['Sector', str(d.sector, 120)],
  ].filter(([, v]) => v);
  const children = [
    { object: 'block', type: 'heading_2', heading_2: { rich_text: text('From Deal Radar') } },
    ...facts.map(([k, v]) => ({ object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: [
      { type: 'text', text: { content: k + ': ' }, annotations: { bold: true } }, ...text(v)] } })),
  ];
  if (str(d.summary, 300)) children.push({ object: 'block', type: 'quote', quote: { rich_text: text(str(d.summary, 300)) } });
  if (str(d.note, 4000)) {
    children.push({ object: 'block', type: 'heading_3', heading_3: { rich_text: text('Our notes') } });
    children.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: text(str(d.note, 1990)) } });
  }
  return { parent: { type: 'data_source_id', data_source_id: dataSource() }, properties: props, children };
}

export default async function handler(req, res) {
  if (!gate(req, res)) return;
  const configured = Boolean(token());
  try {
    if (req.method === 'GET') {
      let items = {};
      if (configured && hasStore()) {
        const flat = (await redis('HGETALL', HASH)) || [];
        for (let i = 0; i + 1 < flat.length; i += 2) items[flat[i]] = flat[i + 1];
      }
      return res.status(200).json({ configured, items });
    }
    if (req.method === 'POST') {
      if (!configured) return res.status(503).json({ error: 'setup', message: 'Add NOTION_TOKEN in the Vercel project settings, then redeploy.' });
      const d = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const id = str(d.id, 80);
      if (!/^[a-z0-9-]+$/.test(id) || !str(d.name, 120)) return res.status(400).json({ error: 'invalid', message: 'Unknown company.' });

      // Already shortlisted? First our own record, then Notion itself (same company name).
      if (hasStore()) {
        const known = await redis('HGET', HASH, id);
        if (known) return res.status(200).json({ ok: true, url: known, existed: true });
      }
      const found = await notion(`/data_sources/${dataSource()}/query`, {
        filter: { property: 'Company', title: { equals: str(d.name, 120) } }, page_size: 1,
      });
      let url = found.results && found.results[0] && found.results[0].url;
      const existed = Boolean(url);
      if (!url) url = (await notion('/pages', buildPage(d))).url;
      if (hasStore() && url) await redis('HSET', HASH, id, url);
      return res.status(200).json({ ok: true, url, existed });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method', message: 'Use GET or POST.' });
  } catch (e) {
    return res.status(e.status || 502).json({ error: 'notion', message: e.message || 'Notion request failed.' });
  }
}
