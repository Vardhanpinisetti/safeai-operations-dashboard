const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanRows } = require('../cleaning');

test('normalizes service names, removes exact duplicates, keeps null p95 and sorts by date', () => {
  const duplicate = { date: '2026-10-02', service: ' AUTH-API ', region: 'r1', requests: 10, errors: 1, p95_ms: null, cost_usd: 2 };
  const { rows, warnings } = cleanRows([
    { date: '2026-10-03', service: 'ledger', region: 'r2', requests: 4, errors: 0, p95_ms: 12, cost_usd: 1 },
    duplicate,
    { ...duplicate, service: 'auth-api' }
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].service, 'auth-api');
  assert.equal(rows[0].p95_ms, null);
  assert.equal(warnings.duplicatesRemoved, 1);
  assert.equal(warnings.nullLatencyRows, 1);
  assert.deepEqual(rows.map(row => row.date), ['2026-10-02', '2026-10-03']);
});

test('does not fabricate missing service/date rows and flags negative cost', () => {
  const source = [{ date: '2026-10-01', service: 'search', region: 'r1', requests: 3, errors: 1, p95_ms: 20, cost_usd: -5 }];
  const result = cleanRows(source);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].cost_usd, -5);
  assert.equal(result.warnings.negativeCostRows, 1);
});

test('keeps the Oct 19 label and reports the suspected web-gateway identity as unconfirmed', () => {
  const row = { date: '2026-10-19', service: ' Payments-API ', region: 'ap-south-1', requests: 588035, errors: 737, p95_ms: 46, cost_usd: 147.03 };
  const result = cleanRows([row]);
  assert.equal(result.rows[0].service, 'payments-api');
  assert.equal(result.rows[0].requests, row.requests);
  assert.equal(result.warnings.unconfirmedLabelIssues.length, 1);
  assert.equal(result.warnings.unconfirmedLabelIssues[0].confirmed, false);
  assert.equal(result.warnings.unconfirmedLabelIssues[0].suspectedLabel, 'web-gateway');
});
