# SafeAI service operations dashboard

A small, data-driven operations dashboard built with Node.js, Express, and a static HTML/CSS/JavaScript page. It has no frontend framework, build step, or database. The dashboard reads `service-usage.json` directly and derives its KPIs, charts, table, and insights from the cleaned records.

## Dashboard QA screenshots

- [Desktop — 1920 × 1080](qa-screenshots/dashboard-1920x1080.png)
- [Laptop — 1366 × 768](qa-screenshots/dashboard-1366x768.png)
- [Tablet — 768 × 1024](qa-screenshots/dashboard-768x1024.png)
- [Mobile — 390 × 844](qa-screenshots/dashboard-390x844.png)

## Run locally

Install the sole direct dependency once, then run the whole app with one command:

```sh
npm install
npm start
```

Open <http://localhost:3000>. The server defaults to port 3000; set the `PORT` environment variable to override it. Keep the terminal open while using the dashboard. Run all cleaning, metric, and API integration tests with `npm test`.

## Architecture

- `server.js` creates the Express application, validates API filters, and serves the static page.
- `cleaning.js` normalizes service labels, removes exact duplicates, preserves source rows, and records data warnings.
- `metrics.js` calculates filtered period aggregates, coverage, trends, comparisons, and service insights.
- `public/index.html` renders the responsive dashboard and SVG charts without third-party client libraries.
- `test/` contains Node's built-in unit and HTTP integration tests.

## API

### `GET /api/health`

Returns server status, cleaned record count, and the available data date bounds.

### `GET /api/services?search=<text>`

Returns normalized service names. Optional `search` matches service names case-insensitively.

### `GET /api/usage`

Returns cleaned records, selected period and comparison metrics, daily chart points, service rankings, actionable insights, coverage details, and data warnings.

Optional query parameters:

- `service=<name>` selects one normalized service.
- `search=<text>` filters to service names containing the text.
- `from=YYYY-MM-DD&to=YYYY-MM-DD` selects an inclusive date range. Supply both dates; each must be valid and within the data bounds.

If dates are omitted, the current period is the latest seven calendar dates available. A custom range is compared with the same number of calendar days immediately before its start. If the preceding period is outside available history, a selected period has missing dates, or a service lacks complete comparison coverage, comparison changes and related insights are marked unavailable. Invalid filters return HTTP 400 with a JSON error. The service selector, service search, charts, table, KPI cards, and insights use the same API filters.

## Metric definitions

- **Error rate:** total errors divided by total requests in each period. It is unavailable when there are no records or no requests; an empty result is not displayed as a zero error rate.
- **Worst observed p95:** the maximum non-null per-record `p95_ms` value in the period, with its service and date. This is the worst supplied daily p95 observation, not a newly computed percentile over raw requests.
- **Cost:** sum of non-negative `cost_usd` rows. Negative cost rows stay in the returned data and are flagged, but do not reduce totals.
- **Trend charts:** error rate uses daily total errors divided by daily total requests; latency uses the maximum non-null daily p95. Dates with no usable data are chart gaps, not zero-valued points.
- **Insights:** a service is flagged when its error rate rises by at least 0.005 percentage points or its worst p95 is higher than the preceding equal-length period. The error-rate threshold avoids red alerts for changes that round to `+0.00 pp` at the dashboard's displayed precision. Insights are withheld where comparisons lack complete date coverage or are affected by an unconfirmed service label.

## Cleaning decisions and assumptions

- Service labels are trimmed and lowercased before exact-duplicate detection. Records are sorted by date; no missing rows are synthesized.
- Exact duplicate rows are removed. Null `p95_ms` values remain in records, are counted in the warning panel, and are excluded from latency statistics.
- Negative cost values remain in records and are flagged, but are excluded from cost totals.
- The October 19 record whose original label is `Payments-API` is **not** reassigned. It remains counted under normalized `payments-api`. Its high request volume, 46 ms p95, and cost resemble `web-gateway`, but that classification is unconfirmed by the source. The dashboard flags the issue, explains that the payment-service metrics include the row while gateway lacks an entry that date, and withholds service-level comparisons for the affected services when the issue falls within the comparison window. Aggregate system totals continue to include the source row once.
- Missing calendar dates and service/date combinations are surfaced as coverage gaps and never filled with invented zeros. When selected dates do not support a complete comparison, deltas and insights are unavailable instead of implying a complete baseline.

## Limitations

- The dashboard is a local, read-only view of the supplied static JSON dataset; it has no authentication, database, live telemetry ingestion, or alert delivery.
- The supplied data ends on 2026-10-30. New operational periods require updated source data.
- The October 19 service identity cannot be confirmed without an authoritative source correction.
- Charts use daily aggregates already present in the dataset; they do not reconstruct request-level latency distributions.
