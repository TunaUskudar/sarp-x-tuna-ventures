import Anthropic from '@anthropic-ai/sdk';
import { gate } from '../lib/auth.js';
import { hasStore, redis } from '../lib/store.js';

// Deep research on one company, run only when someone clicks Research on the site.
// Claude searches the web and writes a competitive brief: what the company does, founders,
// backers, competitors, market, risks and questions to ask.
//
// GET  /api/research         -> { configured, shared, index }   which companies have a brief; spends nothing
// GET  /api/research?id=acme -> { brief }                       one saved brief; spends nothing
// POST /api/research            { id, name, by, facts, refresh }
//                               answers with a saved brief when there is one, otherwise researches the
//                               company and streams progress as one JSON object per line:
//                               { type: "status", text } ... then { type: "done", brief } or { type: "error", message }
//
// Uses the Claude API with the key in ANTHROPIC_API_KEY. Without a shared store the brief goes back
// to the browser, which keeps it locally.
const MODEL = 'claude-opus-5-6';
const BRIEFS = 'radar:research';
const INDEX = 'radar:research:index';
const LOCK = 'radar:research:lock:';
const BUDGET_MS = 270000;          // the function may run 300 seconds; stop in time to answer
const MAX_RESUMES = 3;
const TOOLS = [
  { type: 'web_search_20260318', name: 'web_search', max_uses: 10 },
  { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 5, max_content_tokens: 6000 },
];

const SYSTEM = `You write competitive-intelligence briefs for two angel investors. They track newly announced startup funding rounds and try to reach a founder while there is still room in the round, or early enough to be remembered for the next one. They read your brief to decide whether a company is worth a call this week and what to ask on that call. They will not redo your research, so anything you found and left out is lost to them, and a wrong fact costs them credibility with the founder.

Research the company on the web, then write the brief.

How to research:
- First make sure you have the right company. Startup names collide, so use the round details you are given to tell it apart from namesakes. If you cannot confirm which company this is, say so in the first line of the Verdict and explain what you found instead.
- Look for the company's own site, the founders and what they did before, earlier rounds and who led them, the closest competing startups and the incumbents they would displace, evidence on market size and why now, and signs of traction such as customers, launches and hiring.
- Keep each tool output small. Use narrow search terms and read only the section you need. Widen only if the first look misses.
- About ten searches is the budget. Stop when more searching stops changing the picture.

How to write:
- Markdown, with exactly these sections in this order, each as a "## " heading:
  Verdict (two or three sentences: worth a call or not, and the main reason)
  What they do
  Founders
  Funding and backers
  Competitors (a markdown table with the columns Company, What they do, Funding or scale, How this company differs; four to six rows covering the closest startups and the main incumbent)
  Market and timing
  Traction signals
  Risks
  Questions for the founder (five questions that the research could not answer)
- State only what a source supports. Where you are inferring, say it is your read. "Not found" is better than a guess, above all for founders' names and funding figures.
- Plain, direct sentences. About 600 words outside the table. Start with the first heading and end with the last question.`;

const str = (v, max) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);
const web = (u) => (typeof u === 'string' && /^https?:\/\/[^\s<>"]+$/.test(u) ? u.slice(0, 600) : '');
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

function question(name, facts, today) {
  const f = facts && typeof facts === 'object' ? facts : {};
  const lines = [
    ['Round', str(f.round, 120)], ['Backers named', str(f.investors, 300)], ['Sector', str(f.sector, 120)],
    ['Based in', str(f.location, 120)], ['Headline', str(f.summary, 400)], ['Description', str(f.about, 600)],
    ['Hiring on LinkedIn', str(f.roles, 300)], ['Reported by', str(f.outlets, 300)], ['First seen', str(f.date, 10)],
  ].filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`);
  // Google News links are redirects that cannot be opened; pass only real pages.
  const pages = (Array.isArray(f.links) ? f.links : []).map(web).filter((u) => u && host(u) !== 'news.google.com').slice(0, 5);
  return `Company: ${name}

What our scanner picked up. It reads news headlines and job posts, so treat it as a lead and not as fact:
${lines.join('\n') || '- Nothing beyond the name.'}
${pages.length ? `\nPages about it:\n${pages.map((u) => `- ${u}`).join('\n')}\n` : ''}
Today is ${today}.`;
}

// What Claude is doing right now, for the progress line on the page.
function describe(block) {
  if (block.type === 'text') return 'Writing the brief';
  if (block.type !== 'server_tool_use') return '';
  const input = block.input && typeof block.input === 'object' ? block.input : {};
  if (block.name === 'web_search' && typeof input.query === 'string') return `Searching: ${input.query.slice(0, 90)}`;
  if (block.name === 'web_fetch' && host(input.url)) return `Reading ${host(input.url)}`;
  return 'Sifting the results';
}

// Turns the response blocks into the brief's text and its numbered sources.
// A sentence that cites a page gets a "[^n]" marker; the page shows it as a link to source n.
export function compose(content) {
  const isTool = (b) => b.type === 'server_tool_use' || /_tool_result$/.test(b.type);
  const texts = (blocks) => blocks.filter((b) => b.type === 'text' && b.text);
  let last = -1;
  content.forEach((b, i) => { if (isTool(b)) last = i; });
  // The brief is what was written after the last search; anything earlier is working notes.
  let blocks = texts(content.slice(last + 1));
  if (blocks.reduce((n, b) => n + b.text.length, 0) < 400) blocks = texts(content);

  const sources = []; const seen = new Map();
  const cite = (url, title) => {
    const u = web(url); if (!u) return 0;
    if (!seen.has(u)) { if (sources.length >= 40) return 0; sources.push({ url: u, title: str(title, 160) || host(u) }); seen.set(u, sources.length); }
    return seen.get(u);
  };
  let text = '';
  for (const b of blocks) {
    const marks = [...new Set((b.citations || []).filter((c) => c.type === 'web_search_result_location').map((c) => cite(c.url, c.title)).filter(Boolean))];
    // The marker goes after the last word, and inside the last cell when the text ends on a table row.
    const body = b.text.replace(/\s*\|?\s*$/, '');
    text += body + marks.map((n) => `[^${n}]`).join('') + b.text.slice(body.length);
  }
  if (!sources.length) {
    // No sentence-level citations came back: list the pages that were searched and read instead.
    for (const b of content) {
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) { if (sources.length < 10) cite(r.url, r.title); }
      if (b.type === 'web_fetch_tool_result' && b.content && b.content.type === 'web_fetch_result') cite(b.content.url, '');
    }
  }
  return { text: text.trim().slice(0, 40000), sources };
}

class Fail extends Error {}

async function research(client, name, facts, say, deadline) {
  const messages = [{ role: 'user', content: question(name, facts, new Date().toISOString().slice(0, 10)) }];
  const content = [];
  let container; let searches = 0; let model = MODEL; let partial = false;
  for (let turn = 0; ; turn++) {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',                       // if a safety check declines, another Claude model answers
      output_config: { effort: 'medium' },
      system: SYSTEM,
      tools: TOOLS,
      messages,
      ...(container ? { container } : {}),
    });
    stream.on('contentBlock', (block) => { const t = describe(block); if (t) say(t); });
    const timer = setTimeout(() => stream.abort(), Math.max(1000, deadline - Date.now()));
    let message;
    try { message = await stream.finalMessage(); } finally { clearTimeout(timer); }
    content.push(...message.content);
    model = message.model || model;
    searches += (message.usage && message.usage.server_tool_use && message.usage.server_tool_use.web_search_requests) || 0;
    if (message.container && message.container.id) container = message.container.id;

    // A long search turn can pause; sending it back unchanged lets the server carry on.
    if (message.stop_reason === 'pause_turn' && turn < MAX_RESUMES) { messages.push({ role: 'assistant', content: message.content }); continue; }
    if (message.stop_reason === 'refusal') throw new Fail('Claude declined to research this company.');
    partial = message.stop_reason !== 'end_turn';
    break;
  }
  const { text, sources } = compose(content);
  if (text.length < 200) throw new Fail('The research came back empty. Try again.');
  return { text, sources, searches, model, partial };
}

function reason(e) {
  if (e instanceof Fail) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return 'The Anthropic API key was refused. Check ANTHROPIC_API_KEY.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This Anthropic API key is not allowed to use the research model or web search.';
  if (e instanceof Anthropic.RateLimitError) return 'The Anthropic rate limit was hit. Try again in a minute.';
  if (e instanceof Anthropic.BadRequestError) return `Anthropic turned the request down: ${str(e.message, 200)}`;
  if (e instanceof Anthropic.APIUserAbortError) return 'The research ran past the time limit. Try again.';
  if (e instanceof Anthropic.APIConnectionError) return 'Anthropic could not be reached. Try again.';
  if (e instanceof Anthropic.APIError) return `The research failed (${e.status || 'no status'}). Try again.`;
  return 'The research failed. Try again.';
}

const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };

export default async function handler(req, res) {
  if (!gate(req, res)) return;
  const configured = Boolean(process.env.ANTHROPIC_API_KEY);
  const shared = hasStore();
  const validId = (v) => (typeof v === 'string' && /^[a-z0-9-]{1,80}$/.test(v) ? v : '');
  let id; let name; let by; let facts;
  try {
    if (req.method === 'GET') {
      const want = new URL(req.url, 'http://localhost').searchParams.get('id');
      if (want != null) {
        const brief = shared && validId(want) ? parse(await redis('HGET', BRIEFS, want)) : null;
        return brief ? res.status(200).json({ brief }) : res.status(404).json({ error: 'missing', message: 'No brief is saved for this company.' });
      }
      const index = {};
      if (shared) {
        const flat = (await redis('HGETALL', INDEX)) || [];
        for (let i = 0; i + 1 < flat.length; i += 2) { const v = parse(flat[i + 1]); if (v) index[flat[i]] = v; }
      }
      return res.status(200).json({ configured, shared, index });
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'method', message: 'Use GET or POST.' });
    }
    const b = (typeof req.body === 'string' ? parse(req.body) : req.body) || {};
    id = validId(b.id); name = str(b.name, 80); by = str(b.by, 40); facts = b.facts;
    if (!id || !name) return res.status(400).json({ error: 'invalid', message: 'Unknown company.' });
    if (shared && !b.refresh) {
      const brief = parse(await redis('HGET', BRIEFS, id));
      if (brief) return res.status(200).json({ brief, shared: true });
    }
    if (!configured) return res.status(503).json({ error: 'research_off', message: 'Not connected yet. Add ANTHROPIC_API_KEY in the Vercel project settings, then redeploy.' });
    // One run per company at a time, so two people clicking together pay for one brief.
    if (shared && !(await redis('SET', LOCK + id, by || 'someone', 'NX', 'EX', 300))) {
      return res.status(409).json({ error: 'busy', message: 'A teammate is already researching this company. Open it again in a few minutes.' });
    }
  } catch {
    return res.status(502).json({ error: 'store', message: 'The shared store did not answer.' });
  }

  // From here the answer is a stream of lines, so the page can show progress while Claude works.
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('X-Accel-Buffering', 'no');
  const send = (line) => { try { res.write(JSON.stringify(line) + '\n'); } catch { /* the reader left; keep going so the brief is still saved */ } };
  let lastStatus = '';
  const say = (text) => { if (text !== lastStatus) { lastStatus = text; send({ type: 'status', text }); } };
  const beat = setInterval(() => send({ type: 'tick' }), 10000);
  try {
    say(`Starting research on ${name}`);
    const client = new Anthropic({ maxRetries: 1 });
    const found = await research(client, name, facts, say, Date.now() + BUDGET_MS);
    const brief = { id, name, by, at: new Date().toISOString(), ...found };
    // If the store fails now, the browser still gets the brief and keeps its own copy.
    let saved = false;
    if (shared) {
      try {
        await redis('HSET', BRIEFS, id, JSON.stringify(brief));
        await redis('HSET', INDEX, id, JSON.stringify({ at: brief.at, by }));
        saved = true;
      } catch (e) { console.error('research: could not save the brief:', e && e.message); }
    }
    send({ type: 'done', brief, shared: saved });
  } catch (e) {
    console.error('research failed:', e && e.name, e && e.status, e && e.message);
    send({ type: 'error', message: reason(e) });
  } finally {
    clearInterval(beat);
    if (shared) await redis('DEL', LOCK + id).catch(() => {});
    res.end();
  }
}
