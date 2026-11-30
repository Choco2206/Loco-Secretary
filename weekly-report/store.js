'use strict';

const fs = require('fs');
const path = require('path');
const { ingest } = require('./model');

function createStore(filename = 'weeklyReports.json', club, firstWeek) {
  const FILE = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), filename);

  function load() {
    if (!fs.existsSync(FILE)) return { version: 1, matches: {}, reports: {} };
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const key of ['matches', 'reports']) {
      if (!data[key] || typeof data[key] !== 'object' || Array.isArray(data[key])) {
        throw new Error('Ungültiger Wochenbericht-Speicher.');
      }
    }
    return data;
  }

  function save(data) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(data, null, 2));
    fs.renameSync(`${FILE}.tmp`, FILE);
  }

  function recordMatches(raw, now = new Date()) {
    const data = load();
    ingest(data, raw, now, club, firstWeek);
    save(data);
  }

  return { FILE, load, save, recordMatches };
}

module.exports = { ...createStore(), createStore };
