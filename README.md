# Deal radar

A private deal-flow tracker for angel investing. It lists new startup rounds, ranks them by how
early they are, and shows which rounds still have unsold allocation. The team shares a pipeline
status and notes on each company.

## Where the deals come from

| Source | How |
|---|---|
| SEC Form D | The notice a private company files within 15 days of first taking money in a round. It states the amount sold and the amount left, so it shows when a round is still open. |
| Funding news | Headlines from Google News, TechCrunch and Crunchbase News. Company, amount and stage are read from the headline. |
| Crunchbase, PitchBook, LinkedIn | Not scanned. Each deal has a one-click lookup on each. `addCrunchbase()` in `scanner/scan.mjs` is where a licensed Crunchbase API key would plug in. |

The **Daily scan** GitHub Action runs `scanner/scan.mjs` every morning and commits
`data/deals.json`. Vercel redeploys on that commit. Companies stay listed for 45 days.

## Layout

```
public/index.html     the site (one page, no build step)
api/deals.js          GET the deal list
api/tracking.js       GET and POST pipeline status and notes
lib/                  passcode check and the Redis client
data/deals.json       what the scanner found; not served as a static file
scanner/scan.mjs      the scanner
scripts/dev.mjs       local preview server
```

## Deploying on Vercel

1. In Vercel choose **Add New > Project** and import this repository. Leave the build settings as they are.
2. Under **Settings > Environment Variables** add `RADAR_PASSCODE` with a long passphrase. Everyone who
   opens the site types it once. Until it is set the site stays closed.
3. To share the pipeline between people, open the project's **Storage** tab and add **Upstash for Redis**.
   It sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Without it each person's status and notes stay in
   their own browser.
4. Redeploy so the variables take effect.

On Vercel's Hobby plan a private repository deploys only commits authored by the account owner. The
daily scan commits as the repository owner for that reason. A collaborator's commits need the owner to
merge them with a merge commit, or a Pro plan.

## Running the scan by hand

```bash
node scanner/scan.mjs --days 7
```

The SEC asks automated clients to identify themselves. Set a repository variable named
`SCAN_USER_AGENT` to `Your Name you@example.com` (Settings > Secrets and variables > Actions > Variables).

## Local preview

```bash
RADAR_PASSCODE=something npm run dev
```

Then open http://localhost:3000. Needs Node 22.
