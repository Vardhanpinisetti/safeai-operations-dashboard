const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDashboard } = require('../metrics');
const { loadCleanData } = require('../cleaning');

function makeRows() {
  const rows = [];
  for (let day = 1; day <= 14; day += 1) {
    const date = `2026-10-${String(day).padStart(2, '0')}`;
    const current = day > 7;
    rows.push({
      date, service: 'alpha', region: 'r1', requests: 100,
      errors: current ? 4 : 1, p95_ms: current ? (day === 14 ? null : 200) : 100, cost_usd: 5
    });
    rows.push({
      date, service: 'beta', region: 'r2', requests: 100,
      errors: current ? 3 : 5, p95_ms: current ? (day === 14 ? 1200 : 900) : 800,
      cost_usd: 8
    });
    rows.push({
      date, service: 'null-latency', region: 'r3', requests: 100,
      errors: 2, p95_ms: null, cost_usd: 1
    });
  }
  return rows;
}

test('ranks service error rates against the previous 7 days and reports changes', () => {
  const dashboard = buildDashboard(makeRows());
  const alpha = dashboard.rankings.find(row => row.service === 'alpha');
  const beta = dashboard.rankings.find(row => row.service === 'beta');
  assert.equal(alpha.errorRate, 0.04);
  assert.equal(alpha.previousErrorRate, 0.01);
  assert.equal(alpha.errorRateChange, 0.03);
  assert.equal(alpha.requests, 700);
  assert.equal(alpha.worstP95Ms, 200);
  assert.ok(Math.abs(beta.errorRateChange - -0.02) < 1e-12);
  const nullLatency = dashboard.rankings.find(row => row.service === 'null-latency');
  assert.equal(nullLatency.worstP95Ms, null);
  assert.deepEqual(dashboard.largestErrorRateRise, { service: 'alpha', change: 0.03, errorRate: 0.04 });
});

test('attributes the overall worst p95 to its service and date', () => {
  const dashboard = buildDashboard(makeRows());
  assert.equal(dashboard.windows.current.worstP95Ms, 1200);
  assert.deepEqual(dashboard.windows.current.worstP95Source, { service: 'beta', date: '2026-10-14' });
  const alpha = dashboard.rankings.find(row => row.service === 'alpha');
  assert.equal(alpha.worstP95Ms, 200, 'null p95 is ignored when taking a service maximum');
});

test('returns unavailable rates and changes when the previous window has zero requests', () => {
  const rows = makeRows().map(row => row.date < '2026-10-08' ? { ...row, requests: 0, errors: 0 } : row);
  const dashboard = buildDashboard(rows);
  const alpha = dashboard.rankings.find(row => row.service === 'alpha');
  assert.equal(alpha.previousErrorRate, null);
  assert.equal(alpha.errorRateChange, null);
});

test('date and service filters scope the daily series, rankings, and insights', () => {
  const dashboard = buildDashboard(makeRows(), 'alpha', {}, {
    from: '2026-10-08', to: '2026-10-10', search: 'alp'
  });
  assert.equal(dashboard.windows.current.from, '2026-10-08');
  assert.equal(dashboard.windows.previous.from, '2026-10-05');
  assert.equal(dashboard.windows.previous.to, '2026-10-07');
  assert.equal(dashboard.windows.current.requests, 300);
  assert.equal(dashboard.daily.length, 3);
  assert.deepEqual(dashboard.rankings.map(row => row.service), ['alpha']);
  assert.deepEqual(dashboard.insights[0].issues.map(issue => issue.metric), ['error-rate', 'latency']);
});

test('reports insufficient history and incomplete dates instead of treating them as zero', () => {
  const rows = makeRows();
  const early = buildDashboard(rows, '', {}, { from: '2026-10-01', to: '2026-10-02' });
  assert.equal(early.windows.comparison.available, false);
  assert.match(early.windows.comparison.reason, /Insufficient history/);
  assert.equal(early.windows.change.errorRate, null);

  const missingDate = rows.filter(row => row.date !== '2026-10-11');
  const gap = buildDashboard(missingDate, '', {}, { from: '2026-10-08', to: '2026-10-14' });
  assert.equal(gap.windows.current.recordCount, 18);
  assert.deepEqual(gap.windows.current.coverage.missingDates, ['2026-10-11']);
  assert.equal(gap.windows.comparison.available, false);
  assert.equal(gap.windows.change.errorRate, null);
});

test('does not publish confident service insights across the unconfirmed label period', () => {
  const warnings = { unconfirmedLabelIssues: [{
    date: '2026-10-10', normalizedLabel: 'payments-api', suspectedLabel: 'web-gateway', confirmed: false
  }] };
  const rows = makeRows().map(row => ({ ...row, service: row.service === 'alpha' ? 'payments-api' : row.service }));
  const dashboard = buildDashboard(rows, 'payments-api', warnings);
  assert.equal(dashboard.rankings[0].comparisonAvailable, false);
  assert.equal(dashboard.insights.length, 0);
  assert.equal(dashboard.unavailableInsightServices[0].reason, 'Service assignment is unconfirmed.');
});

test('does not flag auth-api rate movement below displayed precision', () => {
  const { rows, warnings } = loadCleanData();
  const dashboard = buildDashboard(rows, '', warnings);
  const auth = dashboard.rankings.find(row => row.service === 'auth-api');
  assert.ok(auth.errorRateChange > 0);
  assert.ok(auth.errorRateChange * 100 < 0.005);
  assert.equal(dashboard.insights.some(item => item.service === 'auth-api' &&
    item.issues.some(issue => issue.metric === 'error-rate')), false);
});
