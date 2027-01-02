# Research Studio

The public Open Projects board contains Tech Stonks and Value Stonks. Floyd Projects and TS Projects use separate authenticated workspaces and add a combined Overview. A24 remains in the researched data/catalog but is not a navigation tab.

## Runtime

`index.html` and `client/` are the browser application. `server/project-api.mjs` handles passwords, sessions and versioned private state in Cloudflare D1. The private `ProjectPasswordVerifier` Durable Object performs PBKDF2 verification through RPC so password hashing fits within the Workers Free CPU budget without reducing its iteration count. `scripts/build-worker.mjs` embeds the public assets and API into `dist/worker.mjs`. Public market data and quarterly research are published by the existing GitHub Pages workflow.

Run `npm run build`, then deploy the built Worker using Wrangler. Bind the project database as `DB`. The deployment account and actual D1 database ID belong in `wrangler.jsonc` after provisioning; neither is a password. Runtime secrets must never be checked into source or static assets:

- `FLOYD_PASSWORD_HASH` and `TS_PASSWORD_HASH`: `pbkdf2-sha256$100000$<16-byte-or-longer random salt in hex>$<32-byte PBKDF2-SHA256 result in hex>`.
- `SESSION_SECRET`: at least 32 random characters, used to pseudonymize rate-limit keys.

Provision secrets through a protected JSON file or stdin to Wrangler. Do not pass the password hashes through Dotenv or shell interpolation: they contain literal dollar signs. Keep secrets outside this checkout and delete temporary deployment files after provisioning. Normal code deployments preserve existing secrets. Changing a profile password hash invalidates that profile's older sessions.

Account recovery uses the Worker secret `RESEND_API_KEY` and an `ACCOUNT_MAIL_FROM` sender on a domain verified in Resend. The API key must be permitted to send from that domain. Keep link tracking disabled for recovery emails. Each private user saves and verifies their own address in **Mein Konto**. The production recovery links point to the Cloudflare Worker landing page and expire after 30 minutes. The mail feature stays unavailable until a sender and transport are configured.

## Staging preview

Use the `staging` branch to collect changes. Run `npm run deploy:staging` to build the studio and publish it to the private Treehouse preview. Test the result at `https://research-studio-staging.research-studio.workers.dev` and promote the reviewed commit to `main` for the live release.

Staging uses the same studio build behind a password page, with its own D1 database and no scheduled jobs. Store the gateway password as `PREVIEW_PASSWORD` and an independent `SESSION_SECRET` on the staging Worker. Open the preview URL and enter the preview password. Then open Members and sign in as `Budenheim` with demo PIN `0000`. The demo starts with sample depots and purchase history. Leave production mail, Eulerpool and GitHub credentials out of staging.

## Private Research pilot

Research uses the local catalog for name, ticker, ISIN and WKN searches. Charting compares securities from the active project's depots. The Floyd depot securities have issuer profiles, published financial statements or fund figures, and segment or geographic data where available. Other titles use available historical prices and SEC earnings series. EUR price comparisons rebase on a common observed close. Eulerpool is optional and available to the signed-in Floyd workspace for the 12 HP Bazooka securities only.

The Research earnings calendar tracks the stock catalogue. The `quarterly_refresh` lane runs daily at 10:17 UTC using the existing GitHub workflow. It checks Yahoo Finance's listed or estimated dates and rechecks the filing and investor-relations sources after a due release. It can publish verified issuer earnings from a press exhibit before a standardized data feed or quarterly filing catches up. The site shows a period-matched presentation if one is verified and links to the financial release or report when that is the available evidence. Submission dates, reporting periods and the date of the last successful source read are stored separately. Incomplete source checks preserve saved statements. The HTML, quote and quarterly research paths run independently of the optional Eulerpool quota.


`scripts/build-hp-filings.py <companyfacts-directory>` generates the consolidated statements from SEC EDGAR Company Facts JSON files named by ticker. The three `client/deep-research-hp-*.json` profile overlays capture issuer-reported revenue breakdowns and guidance with their document links. The Worker build merges them and exposes each company's report individually.

Create a key in the [Eulerpool developer dashboard](https://eulerpool.com/developers), then set it at the Wrangler prompt without putting it into a file or command argument.

```sh
pnpm exec wrangler secret put EULERPOOL_API_KEY --profile research-studio
```

**Load Fair Value** requests the Eulerpool star rating for one ISIN. A single shared claim per Berlin calendar day covers manual and scheduled requests across the pilot. Search, opening a stock and reading its refresh timestamp do not call the provider. The worker stores request timestamps and quota metadata. The browser keeps the latest successful rating in the authenticated tab's session so a reload can restore it. The API continues to return the recorded date and quota independently of the tab.

Enable `FAIR_VALUE_STORAGE_ALLOWED=true` only when the account terms permit persistent caching. That enables storing the latest rating and the 22:00 Berlin fallback. The fallback prioritizes Shopping BUY positions without a successful refresh in the last seven Berlin calendar days, then picks the oldest or unrefreshed pilot position. The existing market refresh schedule is independent. [Data licensing](https://eulerpool.com/financial-data-api/licensing)

## Private state

Each private workspace has independent Tech/Value scenario inputs and one shared Outlook horizon for Tech, Value and Overview. The horizon is mirrored into the existing depot and Overview settings when changed; older saved settings use the first valid Overview, Tech or Value horizon in that order. Authentication is enforced on the server for every read and write. Session cookies are HttpOnly, Secure, SameSite=Strict and scoped to the selected profile API path. Login attempts are limited to five per fifteen minutes per profile and pseudonymized source IP. Responses containing private settings are not cached.

Updates use `If-Match` revisions; stale updates return HTTP 409 instead of overwriting another device. Only the public sandbox uses browser-local scenario storage. No existing browser-local personal input is silently copied into the public sandbox or uploaded to a private workspace.

Portfolio membership is separate from scenario inclusion: `removed` hides a position in that project's Shopping and Outlook views, while `excluded` only greys it out of a projection. Confirmed removals retain the researched catalog entry and saved quantities, so the catalog search can restore them. The Open sandbox stores its own membership locally; private membership uses the existing authenticated, versioned state API. Old imports without membership data preserve the current project's removals.

Each Outlook card can override its annual gross total-return assumption through `returnOverrides[ticker]` (−99 to 1000 percent). A missing ticker inherits the selected manual or historical basis; `null` is an unfinished input, and resetting a card removes its key. Explicit typing pins a card rate even when it equals the inherited basis; focusing an unchanged field does not. Overrides are separate for each project and depot and feed both its projection and the combined Overview. Older clients/imports that omit the map preserve saved overrides; an explicit empty map clears them. The published historical returns and dividend-growth observations remain source data, independent of these scenario assumptions.

Both Tech and Value expose `Allocation % / Shares` as direct input-mode buttons. Switching modes preserves both numeric maps; share quantities and EUR-converted quote values determine the effective allocation in Shares mode. Card labels show `% growth p.a.` and `% allocation`. Tech's `Wachstum pro Jahr` KPI is the normalized start-allocation-weighted mean of the effective per-card annual assumptions, including inherited rates only where no own rate exists. Value retains its year-end net-dividend KPI.

The one-time `project-membership-2026-11-21-v1` database migration runs on the first authenticated state read/write. It removes NET/NOW from TS Tech and AVGO/TSM from Floyd Tech, and leaves Allianz, AXA, Munich Re, Hannover Re and DBS in Floyd Value. It retains numeric inputs and dormant shares/weights, and records a separate atomic migration marker so later explicit restorations are respected. Older clients that omit `removed` preserve the stored map.

The GitHub Pages address redirects to the Cloudflare application and publishes the shared market-data feed and refresh status. Floyd and TS are the only private workspaces. Their saved depots are stored in Cloudflare D1.

The Overview sums both independent monthly projections for the shared selected horizon. Changing the horizon in any Outlook view updates all three views while preserving each depot's capital, monthly purchases, saved exclusions and extra positions. Tech uses the selected total-return basis directly for growth in every workspace and has no separate dividend model. Overview dividends and the reinvestment control come exclusively from Value Stonks. Its charts follow the individual depot presentation: consolidated portfolio value and annual net distributions by the origin of Value's invested capital. Historical rates remain assumptions rather than predictions.

## Custom depots

Private Floyd and TS workspaces can create up to 20 named custom depots with `+ New Depot`. Each depot has an immutable UUID, a growth/dividend type, and its own scenario, positions, shares, allocations and rate overrides. New depots start with zero capital and no positions; the existing catalog search and Portfolio input add researched securities. Custom definitions stay in the private project state, never in the public market-data feed. Open Projects retains its shared preset views.

The `Add to Overview` switch applies to each built-in or custom depot and defaults to enabled. Overview sums only included depots, including their independent savings and dividend reinvestment choices; growth depots contribute no separate dividend payouts. Zero-funded empty depots add zero, while funded depots without positions require correction when included. The selected horizon is shared across every depot and Overview. Private state uses the existing authenticated revision/CAS storage across devices; older clients and legacy imports preserve custom collections and omitted inclusion settings.

Custom depot checks: `node scripts/test-custom-depots-api.mjs`, `node scripts/test-custom-depots-overview.cjs`, `node scripts/test-custom-depots-dialog.cjs`, and `node scripts/test-custom-depots-integration.cjs`.

## Market updates

The primary market-data trigger is the Cloudflare Worker's scheduled handler in `server/refresh-scheduler.mjs`. Its UTC polling window covers both European seasons; a `Europe/Berlin` check starts the refresh at 07:30 local time Monday through Friday and watches it until 08:25. The handler dispatches `.github/workflows/daily_update.yml`, where Python still performs the complete Yahoo/CNN/ECB update and Pages publication. Runner and provider latency affect completion time; the trigger time is not a guarantee that the dataset is finished at exactly 07:30.

Activation requires the encrypted Worker secret `GITHUB_REFRESH_TOKEN`: a fine-grained GitHub token limited to `Floydshot/research-studio` with Actions write access. It does not need Contents write access. Provision the secret without printing it, adding it to source, or passing it in command-line arguments; preserve the existing login and mail secrets. Without this credential the scheduled handler fails closed while normal dashboard/API requests continue to work. Configuring this additional access requires the owner's explicit approval.

The scheduler uses a separate D1 day/lease table for idempotency, correlates dispatches using `refresh-<Berlin date>-<request ID>`, avoids dispatching over an active run, and limits retries to three attempts. It checks the published `refresh-status.json`, a small sidecar generated from the same dataset and deployed in the same Pages artifact. An accepted dispatch or partial batch is not success: every required security input and all shared providers must be current, with matching complete/total counts. Partial data is still published honestly, but the workflow reports failure and remains eligible for the bounded morning repair attempts. Scheduler queries never read private portfolio state or mail requests.

During regular trading sessions the Cloudflare Worker also dispatches the quote-only workflow every ten minutes. It deduplicates scheduled slots in D1. GitHub performs the quote fetch and publishes through the same feed; the quote timestamp and the full-batch status are independent.

`refresh_repair.py` checks every portfolio and catalog security after the initial fetch. Only incomplete tickers are fetched again, deduplicated across depots, with at most two rounds and four concurrent requests. A 180-second budget prevents new request waves from starting late; the last in-flight wave retains the existing per-ticker timeout. Replacements must remove missing fields without losing previously confirmed fields or rolling back quote/history dates. Failed attempts preserve the original observations and their source timestamps. The public `refresh_repairs` summary records attempts, recovered tickers and unresolved fields. Invalid supplied return histories now carry an explicit rejection note instead of silently appearing as an unexplained old value.

GitHub's own 05:30/06:30 UTC schedules remain a fallback, with a Berlin-time/freshness guard in `scripts/refresh_due.py`; early seasonal triggers and already-published daily batches are skipped. Workflow concurrency keeps all pending runs instead of replacing a queued refresh with a later UI push. A manual workflow dispatch with no scheduler inputs always forces a full refresh. The Worker proxies the public JSON with a short cache. New researched universe entries participate through `RESERVE_REFERENCES`; private holdings and login configuration never belong in the dataset or public repository.

`issuer_net.py` rechecks Cloudflare's latest SEC filing and USD GAAP `NetIncomeLoss` contexts on every full run. TTM earnings use the previous full year minus prior-year YTD plus current YTD, never rounded EPS or adjusted earnings. A bounded official quarterly-release fallback preserves its rounding uncertainty. A confirmed nonpositive result clears the old initial P/E, suppresses the P/E bar/discount, and displays an economic N/A with its source; it counts as complete only when the evidence was retrieved in that batch. A source outage keeps the original evidence date and remains partial.

`issuer_dbs.py` discovers DBS' latest quarterly financial PDF from its official index and reads the cumulative reported ROE with the annualisation and ordinary-shareholder footnotes checked. This period-specific issuer observation takes precedence over the vendor field and is explicitly labelled, e.g. `ROE · 9M 2026`, rather than called TTM. Unsupported layouts, newer conflicting provider periods and stale reports fail closed.

Checks: `python -m unittest scripts/test_issuer_net.py scripts/test_issuer_dbs.py scripts/test_researched_metrics.py`.

## Accumulating technology ETF in the research catalog

WKN `A142N1` / ISIN `IE00B3WJKG14` identifies the iShares S&P 500 Information Technology Sector UCITS ETF USD (Acc). The catalog uses its `QDVE.DE` Xetra quotation in EUR; the fund share-class currency is USD and its domicile is Ireland. WKN, ISIN and exchange ticker all resolve through Outlook search and portfolio import. Adding the catalog entry does not select it for any portfolio.

Reserve ETFs participate in the same daily refresh as portfolio securities. The issuer-confirmed accumulating policy and complete cash history produce zero external distributions and no defined dividend-growth CAGR; the projection uses zero cash growth without adding internally retained income a second time. Price, technical indicators and return periods remain on the EUR-listed share basis.

`issuer_qdve.py` reads the dated holdings P/E from the official iShares product components and verifies the ISIN, accumulating policy and published methodology. This adjusted fund statistic is not company earnings or a fund-level forward earnings forecast. The checked issuer reports do not provide a comparable five- or ten-year P/E series, so the catalog records that coverage gap explicitly; it does not backfill historical portfolios using today's constituents. Company ROE, sales and forward-P/E metrics are inapplicable to this fund. The individual staged-entry proposal remains a disclosed technical assumption; ETF automatic buy signals stay disabled.

## Stock requests

The Outlook catalog opens an in-app request form instead of redirecting to GitHub. `POST /api/projects/{open|floyd|ts}/stock-requests` only accepts a bounded stock name, a client-generated UUID and an empty honeypot. Private routes require the existing profile session. Same-origin checks, transactional limits of five requests per source IP per UTC day and thirty globally, and a project-scoped 24-hour name duplicate check bound notification volume. D1 stores only requests and delivery state in separate tables; this endpoint cannot alter holdings, the researched catalog or source code.

Set `STOCK_REQUEST_FROM`, `STOCK_REQUEST_TO` and `RESEND_API_KEY` as Worker secrets before enabling production requests. The recipient is a single fixed server-side address. The Resend bootstrap sender `onboarding@resend.dev` can send only to that Resend account's own registered email; another recipient requires a verified sending domain. Alternatively a server-side `STOCK_REQUEST_EMAIL.send()` binding can supply the same transport contract. Never put recipient addresses, keys, hashes or provider credentials in browser assets or checked-in configuration.

Only a confirmed provider acceptance produces `sent`; it does not guarantee inbox delivery. Failed or uncertain sends remain `pending` with their original request UUID and never retry automatically. Duplicate submissions do not generate additional mail. Until the mail secrets/binding are provisioned, the Worker keeps the previous GitHub request link active; it enables the in-app form on the next page load after mail configuration is present. The public activation flag contains no credentials or addresses. The backend persists no private portfolio amounts and never runs submitted text as instructions.

Authenticated TS and Floyd requests enter `stock_research_jobs` independently of the notification status. The Worker dispatches the existing GitHub Actions workflow immediately and checks due work on the existing weekday cron ticks. A shared D1 lease avoids duplicate dispatch across a request and a cron tick. Recoverable errors wait 10, 30 and 90 minutes before a longer source-review interval, using the next available tick. The workflow uses the repository, branch, workflow and audience restrictions on GitHub OIDC. The private form can read only its project's request stages and results.

The hosted workflow admits unambiguous US common stocks. If SEC is unavailable or its historical facts are incomplete, it checks the exchange symbol directory and reads matching original annual reports from issuer IR sites or their public archived copies. Financial observations must match the listing, USD quote history and verified fiscal periods. KGV uses positive earnings years, and KUV also includes loss years. Both references and source details stay with the data.

A targeted quote refresh and the same rating evaluator as Shopping must produce Kaufenswert or Hold before publishing. The workflow verifies the live catalog and includes the initial rating in the request and existing publication notice. Missing fields are retried and shown in the request. ETFs, REITs, BDCs, split-sensitive references and unsupported listings retain separate evidence requirements. Open Projects keeps its existing request flow.
