const express = require('express');
const path = require('node:path');
const { loadCleanData } = require('./cleaning');
const { buildDashboard } = require('./metrics');

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function createApp(options = {}) {
  const app = express();
  const { rows, warnings } = options.data || loadCleanData(options.dataFile);
  const services = [...new Set(rows.map(row => row.service))].sort();
  const dataStart = rows[0]?.date || null;
  const dataEnd = rows.at(-1)?.date || null;

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', rowCount: rows.length, dataBounds: { from: dataStart, to: dataEnd } });
  });

  app.get('/api/services', (req, res) => {
    const search = String(req.query.search || '').trim().toLowerCase();
    res.json({ services: services.filter(name => !search || name.includes(search)) });
  });

  app.get('/api/usage', (req, res) => {
    const service = String(req.query.service || '').trim().toLowerCase();
    const search = String(req.query.search || '').trim().toLowerCase();
    const from = req.query.from ? String(req.query.from) : null;
    const to = req.query.to ? String(req.query.to) : null;

    if (service && !services.includes(service)) {
      return res.status(400).json({ error: `Unknown service: ${service}` });
    }
    if (search.length > 100) return res.status(400).json({ error: 'Search must be 100 characters or fewer.' });
    if (Boolean(from) !== Boolean(to)) {
      return res.status(400).json({ error: 'Provide both from and to dates, or neither.' });
    }
    if (from && (!isIsoDate(from) || !isIsoDate(to))) {
      return res.status(400).json({ error: 'Dates must be valid YYYY-MM-DD calendar dates.' });
    }
    if (from && from > to) return res.status(400).json({ error: 'The from date must be on or before the to date.' });
    if (from && (from < dataStart || to > dataEnd)) {
      return res.status(400).json({ error: `Date range must stay within available data (${dataStart} to ${dataEnd}).` });
    }

    const dashboard = buildDashboard(rows, service, warnings, { from, to, search });
    const selectedServices = services.filter(name => (!service || name === service) && (!search || name.includes(search)));
    const records = rows.filter(row => selectedServices.includes(row.service));
    const currentRecords = records.filter(row => row.date >= dashboard.windows.current.from && row.date <= dashboard.windows.current.to);
    const comparisonRecords = records.filter(row => row.date >= dashboard.windows.previous.from && row.date <= dashboard.windows.previous.to);
    res.json({ ...dashboard, records, currentRecords, comparisonRecords });
  });

  app.use(express.static(path.join(__dirname, 'public')));
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Unexpected server error.' });
  });
  return app;
}

const app = createApp();

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, error => {
    if (error) {
      console.error(`Could not start the service usage dashboard on port ${port}: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(`Service usage dashboard: http://localhost:${port}`);
  });
  server.on('error', error => {
    console.error(`Server error on port ${port}: ${error.message}`);
    process.exitCode = 1;
  });
}

// Vercel's Express preset expects the Express instance itself as the module export.
// Keep the factory helpers attached for local tests and custom app instances.
module.exports = app;
module.exports.createApp = createApp;
module.exports.isIsoDate = isIsoDate;
