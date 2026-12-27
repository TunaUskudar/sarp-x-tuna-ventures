# Deal radar

A private deal-flow tracker for angel investing. It lists new pre-seed, seed and Series A rounds,
ranks them by how early they are, and lets the team share a pipeline status and notes on each company.

## Where the deals come from

| Source | How |
|---|---|
| Funding news | Scanned daily. About a hundred Google News searches a day (by round type, sector, region and outlet, in short date windows) plus the feeds of the startup press. Company, amount, stage, backers and location are read from the headline; feeds also give a one-line description. Sector comes from the headline, then the company's name; a company whose headline names neither stays untagged. Each deal is also marked US, outside the US or not stated (from a place in the headline, a non-dollar currency, or a regional outlet), and as still raising or closed when the headline says so. The page hides deals marked outside the US unless the Location filter is changed. `scanner/news.mjs` holds the search list and the headline reader. |
| Stealth founders | On request. The Founders tab lists people who took a founder role at a "Stealth Startup" page on LinkedIn in the last nine months and studied at one of a dozen universities (MIT, Harvard, Stanford and others). The names come from a people search in Clay, saved to `data/founders.json` with `node scanner/founders.mjs export.json`; it is a snapshot, not a daily scan. Founders can be moved into the pipeline like companies. |
| LinkedIn | On demand. The **Scan LinkedIn** button on the site searches job posts for founding roles through [linkedinscraperapi.com](https://linkedinscraperapi.com). It runs only on a click: one API request per role, six roles at most. |
| Deep research | On demand. The **Research** button in a company's details has Claude search the web and write a competitive brief (what the company does, founders, backers, a competitor table, market, risks, questions for the founder) with numbered sources. It runs only on a click, one company at a time, and a saved brief is never paid for twice. `api/research.js` holds the prompt. |
| Crunchbase | Optional. With a paid Crunchbase API key the daily scan also pulls funding rounds. Without one, each deal has a one-click Crunchbase search. |
| PitchBook | Not scanned (subscription data, no public feed). Each deal has a one-click profile search. |

The **Daily scan** GitHub Action runs `scanner/scan.mjs` every morning and commits
`data/deals.json`. Vercel redeploys on that commit. Companies stay listed for 45 days.

## Layout

```
public/index.html     the site (one page, no build step)
api/deals.js          GET the deal list
api/tracking.js       GET and POST pipeline status and notes
api/linkedin.js       the on-demand LinkedIn scan
api/research.js       the on-demand research brief (Claude API with web search)
lib/                  passcode check, the Redis client and company-name ids
data/deals.json       what the scanner found; not served as a static file
scanner/scan.mjs      the scanner
scanner/news.mjs      the news searches and the headline reader
scripts/dev.mjs       local preview server
```

## Deploying on Vercel

1. In Vercel choose **Add New > Project** and import this repository. Leave the build settings as they are.
2. Under **Settings > Environment Variables** add `RADAR_PASSCODE` with a long passphrase. Everyone who
   opens the site types it once. Until it is set the site stays closed.
3. To share the pipeline between people, open the project's **Storage** tab and add **Upstash for Redis**.
   It sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Without it each person's status and notes stay in
   their own browser.
4. For the LinkedIn scan, get an API key at linkedinscraperapi.com and add it as `LINKEDIN_API_KEY`.
   Without it the Scan button stays off. With Redis connected, what a scan finds is shared with the team.
5. For deep research, add an Anthropic API key as `ANTHROPIC_API_KEY`. Create the key in the
   [Claude Console](https://platform.claude.com) (a separate account from claude.ai, billed by usage), and
   turn on web search for the organization there. Without the key the Research box is hidden and nothing is spent. With Redis
   connected, briefs are shared with the team; otherwise each brief stays in the browser that ran it.
6. To shortlist companies into Notion with one click, create an internal integration at
   [notion.so/profile/integrations](https://www.notion.so/profile/integrations) (Capabilities: Read content,
   Insert content), copy its secret and add it as `NOTION_TOKEN`. Then open the **Deal Flow** database in
   Notion, choose **••• > Connections** and add the integration. A **Shortlist to Notion** button then
   appears in each company's details. It creates a Deal Flow page with Status *Sourced*, Found Via
   *Deal Radar*, the round, sector, one-liner, source link and your notes, and marks the company
   *Watching*. A company already in Deal Flow (same name) is linked, not added twice. To point at another
   database, set `NOTION_DATA_SOURCE_ID`. Without the token the button stays hidden.
7. Redeploy so the variables take effect.

A research run takes a few minutes, so `vercel.json` lets `api/research.js` run for up to 300 seconds.
The brief is written by `claude-opus-5-6`, which needs the Anthropic organization's default 30-day data
retention. If a safety check declines a request, the API retries it on another Claude model.

On Vercel's Hobby plan a private repository deploys only commits authored by the account owner. The
daily scan commits as the repository owner for that reason. A collaborator's commits need the owner to
merge them with a merge commit, or a Pro plan.

## Running the scan by hand

```bash
node scanner/scan.mjs --days 7
```

`--days 45` refills the whole list (about 650 searches, ten minutes or so). To add Crunchbase funding
rounds, save the API key as a repository secret named `CRUNCHBASE_API_KEY`; that adapter has not been
run against a live key.

## Local preview

```bash
RADAR_PASSCODE=something npm run dev
```

Then open http://localhost:3000. Needs Node 22.
