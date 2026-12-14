# Influence Radar

A queued Instagram influencer scraper with an Express API, a SQLite-backed worker,
and a Next.js dashboard. Discovered profiles are enriched with follower counts and
emails, then appended to Google Sheets in batches.

## Architecture

```
frontend/            Next.js dashboard (SSE live progress, job history, results)
backend/index.js     Express REST API + Server-Sent Events
backend/worker.js    In-process queue consumer (single browser, cancellable jobs)
backend/jobs/runner.js  Job orchestration: discovery -> scrape -> batch sync
backend/scraper.js   Puppeteer discovery + profile extraction
backend/db.js        node:sqlite persistence (jobs, results, cache, events)
backend/sheets.js    Cached, batched Google Sheets client
backend/cli.js       Headless CLI for one-off runs
backend/tests/       Backend unit tests
```

## Quick start

Requires Node.js 22.5+ (uses built-in `node:sqlite`). Tested on Node 26.

```bash
cp .env.example .env
# Fill in the service-account file path and Instagram credentials
npm install
# Make sure Puppeteer's Chrome is downloaded (see Troubleshooting if your
# installer blocks postinstall scripts):
npx puppeteer browsers install chrome
npm run dev
```

Jobs can only be queued once Google Sheets is configured on the server
(`GOOGLE_SERVICE_ACCOUNT_FILE` pointing at a JSON key in the project root) —
until then the dashboard's **Start scrape** button stays disabled and
`POST /api/jobs` returns `400`. Scraping itself needs Chrome (above) and
network access to Google/Instagram; see **Troubleshooting** below.

### Using your own Google Sheet

Each job takes its own spreadsheet link, so different users can send results to
different sheets:

1. Put a Google service-account JSON key in the project root.
2. Set `GOOGLE_SERVICE_ACCOUNT_FILE` in `.env` to that file.
3. Start the app and open http://localhost:3100.
4. The dashboard shows the service account's email. Share your Google Sheet with
   that email as **Editor**.
5. Paste the Sheet link into **Your Google Sheet link**, then start the job.

The service account can only write to sheets that were explicitly shared with
it. Results are appended to the tab named in the link, or to the first tab when
the link has no tab selected.

Open http://localhost:3100 (override with `WEB_PORT`). The UI proxies `/api/*` to
the API port from `API_PORT` in the root `.env` — both sides read that one value, so
they cannot drift apart. Set `API_TARGET` to override the proxy destination.

With both servers running, verify the connection:

```bash
npm run smoke
```

Production:

```bash
npm run build
npm start          # API on :4000
npm run start:web  # Next.js on :3100
```

One-off CLI run (no UI, no queue):

```bash
npm run cli -- "India's best food bloggers site:instagram.com" 5
```

## Environment variables

Keep a single `.env` at the project root; both the frontend and backend read it.
A `backend/.env` file is also supported and overrides matching root values for
the backend only.

| Variable | Purpose |
| --- | --- |
| `GOOGLE_SERVICE_ACCOUNT_FILE` | Path to the service-account JSON; used for every user's sheet |
| `GOOGLE_SHEET_ID` | Optional fallback spreadsheet ID for CLI runs |
| `GOOGLE_SHEET_RANGE` | Fallback append range for CLI runs, default `Sheet1!A1` |
| `IG_USERNAME` / `IG_PASSWORD` | Instagram login; omit to scrape public profiles only |
| `IG_USER_DATA_DIR` | Chrome profile directory so login survives restarts |
| `PUPPETEER_EXECUTABLE_PATH` | Optional custom Chrome path |
| `HEADLESS` | `false` to see the browser, default `true` |
| `API_PORT` | API port, default `4000`; the dashboard proxies to this port too |
| `PORT` | Legacy alias for `API_PORT` (the API only) |
| `API_TARGET` | Optional override for the dashboard's `/api` proxy target |
| `WEB_PORT` | Dashboard port, default `3100` |
| `DEFAULT_PAGES` / `MAX_PAGES` | Google result page count defaults and cap |
| `SEARCH_CONCURRENCY` | Parallel Google pages, default `2` |
| `PROFILE_TIMEOUT_MS` | Navigation/selector timeout, default `12000` |
| `SHEET_BATCH_SIZE` | Rows per Sheets append call, default `20` |
| `CACHE_TTL_HOURS` | Reuse scraped profiles within this window, default `72` |
| `DATA_DIR` | SQLite location, default `./data` |

## API

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness and config summary |
| `GET` | `/api/config` | Safe config and storage stats |
| `POST` | `/api/sheets/verify` | Verify a user's own Sheet link: `{ sheetUrl }` → access + target tab |
| `POST` | `/api/jobs` | Queue `{ keyword, pages, sheetUrl }` |
| `GET` | `/api/jobs?limit=50` | List jobs, newest first |
| `GET` | `/api/jobs/:id` | Job, results and activity log |
| `GET` | `/api/jobs/:id/stream` | SSE `snapshot` events with live progress |
| `DELETE` | `/api/jobs/:id` | Request cancellation |

## Troubleshooting: why scraping might fail

Scraping runs through several gates in order. When a job won't start — or
starts and finds nothing — check these, in order:

1. **“Sheets not configured” / Start scrape is disabled.**
   The API refuses to queue jobs until the service-account JSON exists.
   Put the JSON key in the project root, set `GOOGLE_SERVICE_ACCOUNT_FILE`
   in `.env` to that filename (the default `influencers-scrapping-*.json`
   is picked up even without the variable), restart the API, share your
   sheet with the service-account email shown in the dashboard as
   **Editor**, and use **Check access** (`POST /api/sheets/verify`) to
   confirm. `GET /api/config` shows `sheetsConfigured` /
   `credentialsConfigured` either way.

2. **“Could not find Chrome” / browser launch failed.**
   Puppeteer's bundled Chrome is downloaded by a postinstall script; if
   your installer blocks install scripts (e.g. an `allowScripts` policy),
   the binary is missing and every job fails at launch. Fix with
   `npx puppeteer browsers install chrome`, or point
   `PUPPETEER_EXECUTABLE_PATH` at any installed Chrome/Chromium. Verify
   with `node -e "require('./backend/browser').getBrowser().then(async b=>{console.log(await b.version()); await b.close();})"`.

3. **“Google blocked automated search (bot check / unusual traffic)”.**
   Google serves a `/sorry/` interstitial to automated-looking traffic.
   The scraper already sends a desktop user-agent (the default
   `HeadlessChrome` UA triggers this instantly) and fails the job with
   this message instead of silently finding 0 profiles. If you hit it:
   wait and retry, keep `SEARCH_CONCURRENCY` and page counts modest, run
   once with `HEADLESS=false` and solve the check in the visible browser
   (reuse a persistent profile via `IG_USER_DATA_DIR`), or switch
   network/IP.

4. **Job completes but finds 0 profiles.**
   Google result links are opaque `google.com/goto?url=…` redirects whose
   targets only resolve inside the browser session — the scraper follows
   each one in a fresh page and keeps only profile URLs, searching with
   the web-results filter (`udm=14`) so Reels/popular pages don't crowd
   out profiles. Keywords matter: a simple niche plus
   `site:instagram.com` works far better than a long sentence. Check the
   job's Activity log — it now reports result-link counts per page and
   retries an empty first load once.

5. **Profiles scrape but followers/email are “Not found”.**
   Without `IG_USERNAME`/`IG_PASSWORD` only public data is visible, and
   Instagram login-walls a lot of it. Set the credentials (plus
   `IG_USER_DATA_DIR=./.chrome-profile` so the session survives restarts)
   for logged-in scraping. `GET /api/config` shows
   `instagramConfigured`.

## What changed from the original script

- **Real backend instead of a one-shot script.** Jobs are queued, persisted, and
  processed by a worker; the UI can cancel them and follow progress over SSE.
- **One browser, reused.** The original launched a browser and never closed it.
  The new runner lazily creates a single browser, reuses a logged-in page, and
  closes everything on shutdown.
- **Batched Sheets writes.** Up to `SHEET_BATCH_SIZE` rows go in a single
  `values.append` call instead of one API request per profile, with retry.
- **No duplicate rows or re-scraping.** `sheet_writes` prevents re-appending a
  URL; `profiles` caches recent scrapes for `CACHE_TTL_HOURS`.
- **Faster discovery.** Google pages fetched with bounded concurrency and short
  jittered delays instead of 8 sequential pages with a fixed 4-second sleep.
- **Google-proof discovery.** Desktop user-agent (the default
  `HeadlessChrome` UA is bot-walled), web-results filter so Reels don't
  crowd out profiles, in-browser resolution of opaque
  `google.com/goto?url=…` result links, explicit detection of the
  `/sorry/` bot-check page, and a retry when a results page loads empty.
- **Faster login.** Form typing delay dropped from 1000ms to 15ms per character,
  and login is skipped when a session is already present.
- **More robust parsing.** URL normalization/deduplication, multiple selector
  fallbacks for followers/bio/email, per-profile error isolation.
- **Observability.** Job events, status/progress persistence, rate limiting,
  input validation, and graceful shutdown.

Instagram and Google may still rate-limit or show a CAPTCHA. Use a dedicated
Chrome profile, keep `SEARCH_CONCURRENCY` modest, and avoid very large page counts.
