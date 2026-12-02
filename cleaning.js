const fs = require('node:fs');
const path = require('node:path');

function cleanRows(input) {
  const seen = new Set();
  const rows = [];
  const warnings = { duplicatesRemoved: 0, negativeCostRows: 0, nullLatencyRows: 0, unconfirmedLabelIssues: [] };

  for (const source of input) {
    const row = { ...source, service: String(source.service ?? '').trim().toLowerCase() };

    // This record resembles web-gateway, but the source does not confirm its identity.
    const isUnconfirmedLabelIssue = row.date === '2026-10-19' && row.service === 'payments-api' &&
        row.region === 'ap-south-1' && row.requests === 588035 && row.errors === 737 &&
        row.p95_ms === 46 && row.cost_usd === 147.03;

    const fingerprint = JSON.stringify(row);
    if (seen.has(fingerprint)) {
      warnings.duplicatesRemoved += 1;
      continue;
    }
    seen.add(fingerprint);
    if (isUnconfirmedLabelIssue) {
      warnings.unconfirmedLabelIssues.push({
        date: row.date,
        originalLabel: source.service,
        normalizedLabel: row.service,
        suspectedLabel: 'web-gateway',
        requests: row.requests,
        errors: row.errors,
        p95_ms: row.p95_ms,
        cost_usd: row.cost_usd,
        confirmed: false,
        reason: 'Traffic volume, p95 latency, and cost resemble web-gateway; source data does not confirm the service.'
      });
    }
    if (row.cost_usd < 0) warnings.negativeCostRows += 1;
    if (row.p95_ms === null) warnings.nullLatencyRows += 1;
    rows.push(row);
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));
  return { rows, warnings };
}

function loadCleanData(file = path.join(__dirname, 'service-usage.json')) {
  const rawRows = JSON.parse(fs.readFileSync(file, 'utf8'));
  return cleanRows(rawRows);
}

module.exports = { cleanRows, loadCleanData };
