const test = require('node:test');
const assert = require('node:assert/strict');
const exportedApp = require('../server');
const { createApp } = exportedApp;

async function startTestServer(t) {
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('health and usage endpoints return actual cleaned dataset and metadata', async t => {
  assert.equal(typeof exportedApp, 'function', 'server.js exports an Express app for Vercel');
  assert.equal(typeof exportedApp.createApp, 'function', 'server.js retains its test app factory');
  const base = await startTestServer(t);
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'ok');

  const response = await fetch(`${base}/api/usage`);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.records.length, 240);
  assert.equal(result.services.length, 8);
  assert.equal(result.windows.current.from, '2026-10-24');
  assert.equal(result.windows.current.to, '2026-10-30');
  assert.equal(result.warnings.unconfirmedLabelIssues.length, 1);
  assert.ok(result.insights.some(item => item.service === 'search' && item.issues.some(issue => issue.metric === 'error-rate')));

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Error-rate trend/);
  assert.match(html, /date-from/);
});

test('service and text search filters return matching services and records', async t => {
  const base = await startTestServer(t);
  const response = await fetch(`${base}/api/usage?service=SEARCH`);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.filters.service, 'search');
  assert.equal(result.records.length, 30);
  assert.ok(result.records.every(row => row.service === 'search'));
  assert.ok(result.windows.current.requests > 0);

  const search = await fetch(`${base}/api/services?search=search`);
  assert.deepEqual((await search.json()).services, ['search']);
  const empty = await fetch(`${base}/api/usage?search=no-such-service`);
  const emptyResult = await empty.json();
  assert.equal(emptyResult.windows.current.recordCount, 0);
  assert.equal(emptyResult.windows.current.errorRate, null);
  assert.equal(emptyResult.windows.current.costUsd, null);
});

test('invalid service and date filters return clear client errors', async t => {
  const base = await startTestServer(t);
  const invalidService = await fetch(`${base}/api/usage?service=not-a-service`);
  assert.equal(invalidService.status, 400);
  assert.match((await invalidService.json()).error, /Unknown service/);

  const invalidDate = await fetch(`${base}/api/usage?from=2026-02-30&to=2026-03-01`);
  assert.equal(invalidDate.status, 400);
  const reversed = await fetch(`${base}/api/usage?from=2026-10-25&to=2026-10-24`);
  assert.equal(reversed.status, 400);
  const partial = await fetch(`${base}/api/usage?from=2026-10-24`);
  assert.equal(partial.status, 400);
  const outOfBounds = await fetch(`${base}/api/usage?from=2026-09-30&to=2026-10-02`);
  assert.equal(outOfBounds.status, 400);
});

test('custom date ranges return current and equal-length prior periods', async t => {
  const base = await startTestServer(t);
  const response = await fetch(`${base}/api/usage?from=2026-10-24&to=2026-10-26`);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.windows.current.from, '2026-10-24');
  assert.equal(result.windows.current.to, '2026-10-26');
  assert.equal(result.windows.previous.from, '2026-10-21');
  assert.equal(result.windows.previous.to, '2026-10-23');
  assert.equal(result.daily.length, 3);

  const early = await fetch(`${base}/api/usage?from=2026-10-01&to=2026-10-02`);
  const earlyResult = await early.json();
  assert.equal(earlyResult.windows.comparison.available, false);
  assert.match(earlyResult.windows.comparison.reason, /Insufficient history/);
  assert.equal(earlyResult.windows.change.errorRate, null);
});

test('all services, search variants, and single-day date filters return valid results', async t => {
  const base = await startTestServer(t);
  const all = (await (await fetch(`${base}/api/services`)).json()).services;
  assert.equal(all.length, 8);
  for (const service of all) {
    const response = await fetch(`${base}/api/usage?service=${encodeURIComponent(service)}`);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.ok(result.records.length > 0);
    assert.ok(result.records.every(row => row.service === service));
  }
  assert.deepEqual((await (await fetch(`${base}/api/services?search=pay`)).json()).services, ['payments-api']);
  assert.deepEqual((await (await fetch(`${base}/api/services?search=SEARCH`)).json()).services, ['search']);
  assert.deepEqual((await (await fetch(`${base}/api/services?search=does-not-exist`)).json()).services, []);
  const oneDay = await fetch(`${base}/api/usage?from=2026-10-20&to=2026-10-20`);
  const oneDayResult = await oneDay.json();
  assert.equal(oneDay.status, 200);
  assert.equal(oneDayResult.daily.length, 1);
  assert.equal(oneDayResult.daily[0].date, '2026-10-20');
});

test('auth-api insignificant rate movement is not presented as a worsening insight', async t => {
  const base = await startTestServer(t);
  const result = await (await fetch(`${base}/api/usage`)).json();
  const auth = result.rankings.find(row => row.service === 'auth-api');
  assert.ok(auth.errorRateChange > 0);
  assert.ok(auth.errorRateChange * 100 < 0.005);
  assert.equal(result.insights.some(item => item.service === 'auth-api' &&
    item.issues.some(issue => issue.metric === 'error-rate')), false);
});
