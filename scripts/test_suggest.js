'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const history = require('../lib/history');
const { msUntilNextRefresh } = require('../lib/schedule');
const { rank } = require('../suggest_catalog');

const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hist-')), 'h.json');
history.record('tt1', 'movie', file);
history.record('tt2', 'series', file);
history.record('tt1', 'movie', file);
history.record('junk', 'movie', file);
assert.deepStrictEqual(history.list(file).map(e => e.imdbId), ['tt1', 'tt2']);

const at = iso => msUntilNextRefresh(Date.parse(iso)) / 3600000;
assert.strictEqual(at('2026-12-30T00:00:00Z'), 0.5);   // 05:30 IST -> 30 min
assert.strictEqual(at('2026-12-30T00:30:00Z'), 24);    // exactly 06:00 -> tomorrow
assert.strictEqual(at('2026-12-31T12:30:00Z'), 12);    // across the year end

// 3 is recommended by two friend-list seeds, 1 by one opened title: both score 2, above 2.
assert.deepStrictEqual(
  rank([{ weight: 2, results: [{ id: 1, popularity: 1 }] }, { weight: 1, results: [{ id: 2, popularity: 9 }, { id: 3, popularity: 5 }] }, { weight: 1, results: [{ id: 3 }] }]).map(r => r.id),
  [3, 1, 2]);
console.log('PASS: history, 6 AM IST schedule, suggestion ranking');
process.exit(0);
