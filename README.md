# Deal radar

A private deal-flow tracker for angel investing. It lists new pre-seed, seed and Series A rounds,
ranks them by how early they are, and lets the team share a pipeline status and notes on each company.

## Where the deals come from

| Source | How |
|---|---|
| Funding news | Scanned daily. Headlines from Google News searches across the startup press, plus the TechCrunch and Crunchbase News feeds. Company, amount and stage are read from the headline. |
| LinkedIn | On demand. The **Scan LinkedIn** button on the site searches job posts for founding roles through [linkedinscraperapi.com](https://linkedinscraperapi.com). It runs only on a click: one API request per role, three roles at most. |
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
lib/                  passcode check, the Redis client and company-name ids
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
4. For the LinkedIn scan, get an API key at linkedinscraperapi.com and add it as `LINKEDIN_API_KEY`.
   Without it the Scan button stays off. With Redis connected, what a scan finds is shared with the team.
5. Redeploy so the variables take effect.

On Vercel's Hobby plan a private repository deploys only commits authored by the account owner. The
daily scan commits as the repository owner for that reason. A collaborator's commits need the owner to
merge them with a merge commit, or a Pro plan.

## Running the scan by hand

```bash
node scanner/scan.mjs --days 7
```

To add Crunchbase, save the API key as a repository secret named `CRUNCHBASE_API_KEY`
(Settings > Secrets and variables > Actions > Secrets). That adapter was written from Crunchbase's
API reference and has not been run against a live key, so read the first run's log.

## Local preview

```bash
RADAR_PASSCODE=something npm run dev
```

Then open http://localhost:3000. Needs Node 22.
