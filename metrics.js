const DAY_MS = 24 * 60 * 60 * 1000;
// Error-rate changes smaller than half the displayed 0.01 percentage-point
// increment are indistinguishable at the dashboard's precision.
const MIN_ERROR_RATE_CHANGE = 0.00005;

function addDays(isoDate, amount) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function datesBetween(from, to) {
  const dates = [];
  for (let day = from; day <= to; day = addDays(day, 1)) dates.push(day);
  return dates;
}

function aggregate(records) {
  const requests = records.reduce((sum, row) => sum + row.requests, 0);
  const errors = records.reduce((sum, row) => sum + row.errors, 0);
  const costs = records.filter(row => Number.isFinite(row.cost_usd) && row.cost_usd >= 0);
  const latencyRows = records.filter(row => Number.isFinite(row.p95_ms) && row.p95_ms >= 0);
  const worstLatency = latencyRows.reduce((worst, row) => !worst || row.p95_ms > worst.p95_ms ? row : worst, null);
  return {
    recordCount: records.length,
    requests,
    errors,
    errorRate: requests === 0 ? null : errors / requests,
    latencySampleCount: latencyRows.length,
    worstP95Ms: worstLatency?.p95_ms ?? null,
    worstP95Source: worstLatency ? { service: worstLatency.service, date: worstLatency.date } : null,
    costIncludedRows: costs.length,
    costUsd: records.length === 0 ? null : Number(costs.reduce((sum, row) => sum + row.cost_usd, 0).toFixed(2))
  };
}

function difference(current, previous) {
  return current === null || previous === null ? null : current - previous;
}

function coverage(records, services, from, to) {
  const dates = datesBetween(from, to);
  const observedDates = new Set(records.map(row => row.date));
  const observedPairs = new Set(records.map(row => `${row.service}\u0000${row.date}`));
  const expectedServiceDays = dates.length * services.length;
  return {
    calendarDays: dates.length,
    missingDates: dates.filter(date => !observedDates.has(date)),
    expectedServiceDays,
    observedServiceDays: observedPairs.size,
    missingServiceDays: Math.max(0, expectedServiceDays - observedPairs.size)
  };
}

function allDaysPresent(records, from, to) {
  const dates = new Set(records.map(row => row.date));
  return datesBetween(from, to).every(date => dates.has(date));
}

function buildDashboard(rows, service = '', warnings = {}, filters = {}) {
  const allServices = [...new Set(rows.map(row => row.service))].sort();
  const search = String(filters.search || '').trim().toLowerCase();
  const matchingServices = allServices.filter(name => !search || name.includes(search));
  const selectedServices = service ? matchingServices.filter(name => name === service) : matchingServices;
  const filtered = rows.filter(row => selectedServices.includes(row.service));
  const sortedDates = [...new Set(rows.map(row => row.date))].sort();
  const dataStart = sortedDates[0] || null;
  const dataEnd = sortedDates.at(-1) || null;

  let currentFrom = filters.from;
  let currentTo = filters.to;
  if (!currentFrom && !currentTo && dataEnd) {
    currentTo = dataEnd;
    currentFrom = addDays(dataEnd, -6);
    if (dataStart && currentFrom < dataStart) currentFrom = dataStart;
  }
  const periodDays = currentFrom && currentTo
    ? Math.floor((Date.parse(`${currentTo}T00:00:00Z`) - Date.parse(`${currentFrom}T00:00:00Z`)) / DAY_MS) + 1
    : 0;
  const previousFrom = periodDays > 0 ? addDays(currentFrom, -periodDays) : null;
  const previousTo = periodDays > 0 ? addDays(currentFrom, -1) : null;

  const inRange = (row, from, to) => row.date >= from && row.date <= to;
  const currentRows = currentFrom ? filtered.filter(row => inRange(row, currentFrom, currentTo)) : [];
  const previousRows = previousFrom ? filtered.filter(row => inRange(row, previousFrom, previousTo)) : [];
  const current = aggregate(currentRows);
  const previous = aggregate(previousRows);
  const currentCoverage = coverage(currentRows, selectedServices, currentFrom, currentTo);
  const previousCoverage = coverage(previousRows, selectedServices, previousFrom, previousTo);
  const historyAvailable = Boolean(dataStart && previousFrom >= dataStart && previousTo <= dataEnd);
  const currentComplete = allDaysPresent(currentRows, currentFrom, currentTo);
  const previousComplete = historyAvailable && allDaysPresent(previousRows, previousFrom, previousTo);
  const comparisonAvailable = Boolean(selectedServices.length && currentComplete && previousComplete);

  const calendarDates = datesBetween(currentFrom, currentTo);
  const daily = calendarDates.map(date => {
    const dayRows = currentRows.filter(row => row.date === date);
    const stats = aggregate(dayRows);
    return {
      date,
      recordCount: stats.recordCount,
      requests: stats.requests,
      errorRate: stats.errorRate,
      worstP95Ms: stats.worstP95Ms,
      latencySampleCount: stats.latencySampleCount
    };
  });

  const unconfirmed = warnings.unconfirmedLabelIssues || [];
  const uncertainServices = new Set(unconfirmed.flatMap(issue => [issue.normalizedLabel, issue.suspectedLabel]));
  const rankings = selectedServices.map(name => {
    const serviceCurrent = currentRows.filter(row => row.service === name);
    const servicePrevious = previousRows.filter(row => row.service === name);
    const now = aggregate(serviceCurrent);
    const before = aggregate(servicePrevious);
    const currentServiceComplete = allDaysPresent(serviceCurrent, currentFrom, currentTo);
    const previousServiceComplete = historyAvailable && allDaysPresent(servicePrevious, previousFrom, previousTo);
    const hasUnconfirmedLabel = uncertainServices.has(name) && unconfirmed.some(issue =>
      (issue.normalizedLabel === name || issue.suspectedLabel === name) &&
      ((issue.date >= currentFrom && issue.date <= currentTo) || (issue.date >= previousFrom && issue.date <= previousTo))
    );
    const serviceComparisonAvailable = Boolean(
      currentServiceComplete && previousServiceComplete && !hasUnconfirmedLabel
    );
    return {
      service: name,
      recordCount: now.recordCount,
      previousRecordCount: before.recordCount,
      requests: now.requests,
      previousRequests: before.requests,
      errors: now.errors,
      errorRate: now.errorRate,
      previousErrorRate: before.errorRate,
      errorRateChange: serviceComparisonAvailable ? difference(now.errorRate, before.errorRate) : null,
      worstP95Ms: now.worstP95Ms,
      currentCoverageComplete: currentServiceComplete,
      previousCoverageComplete: previousServiceComplete,
      comparisonAvailable: serviceComparisonAvailable,
      unconfirmedLabelIssue: hasUnconfirmedLabel
    };
  }).sort((a, b) => (b.errorRate ?? -1) - (a.errorRate ?? -1));

  const insights = [];
  const unavailableInsightServices = [];
  for (const row of rankings) {
    if (!row.comparisonAvailable) {
      unavailableInsightServices.push({
        service: row.service,
        reason: row.unconfirmedLabelIssue ? 'Service assignment is unconfirmed.' : 'A period lacks complete service data.'
      });
      continue;
    }
    const beforeRows = previousRows.filter(record => record.service === row.service);
    const currentServiceRows = currentRows.filter(record => record.service === row.service);
    const before = aggregate(beforeRows);
    const now = aggregate(currentServiceRows);
    const issues = [];
    if (now.errorRate !== null && before.errorRate !== null &&
        now.errorRate - before.errorRate >= MIN_ERROR_RATE_CHANGE) {
      issues.push({
        metric: 'error-rate',
        current: now.errorRate,
        previous: before.errorRate,
        change: now.errorRate - before.errorRate,
        explanation: `Error rate rose from ${(before.errorRate * 100).toFixed(2)}% to ${(now.errorRate * 100).toFixed(2)}%.`
      });
    }
    if (now.worstP95Ms !== null && before.worstP95Ms !== null && now.worstP95Ms > before.worstP95Ms) {
      issues.push({
        metric: 'latency',
        current: now.worstP95Ms,
        previous: before.worstP95Ms,
        change: now.worstP95Ms - before.worstP95Ms,
        explanation: `Worst p95 rose from ${before.worstP95Ms} ms to ${now.worstP95Ms} ms.`
      });
    }
    if (issues.length) insights.push({ service: row.service, issues });
  }
  const largestErrorRateRise = insights.flatMap(item => item.issues
    .filter(issue => issue.metric === 'error-rate')
    .map(issue => ({ service: item.service, change: issue.change, errorRate: issue.current })))
    .sort((a, b) => b.change - a.change)[0] || null;

  let comparisonReason = null;
  if (!historyAvailable) comparisonReason = `Insufficient history: the previous ${periodDays}-day period is outside available data.`;
  else if (!selectedServices.length) comparisonReason = 'No services match the selected filters.';
  else if (!currentComplete || !previousComplete) comparisonReason = 'Comparison unavailable because the selected filters have missing date data.';

  return {
    asOf: dataEnd,
    dataBounds: { from: dataStart, to: dataEnd },
    filters: { service: service || '', search, from: currentFrom, to: currentTo },
    services: allServices,
    windows: {
      current: { from: currentFrom, to: currentTo, ...current, coverage: currentCoverage },
      previous: { from: previousFrom, to: previousTo, ...previous, coverage: previousCoverage },
      comparison: { available: comparisonAvailable, reason: comparisonAvailable ? null : comparisonReason },
      change: {
        errorRate: comparisonAvailable ? difference(current.errorRate, previous.errorRate) : null,
        worstP95Ms: comparisonAvailable ? difference(current.worstP95Ms, previous.worstP95Ms) : null,
        costUsd: comparisonAvailable ? difference(current.costUsd, previous.costUsd) : null
      }
    },
    daily,
    rankings,
    insights,
    largestErrorRateRise,
    unavailableInsightServices,
    warnings
  };
}

module.exports = { aggregate, buildDashboard, addDays, datesBetween, MIN_ERROR_RATE_CHANGE };
