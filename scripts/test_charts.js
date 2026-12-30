'use strict';
// Parsers against minimal copies of each site's markup, plus the last-good fallback.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const prime = require('../sources/primevideo');
const jio = require('../sources/jiohotstar');
const sony = require('../sources/sonyliv');
const chill = require('../sources/filmychill');
const { withLastGood, byReleaseDesc } = require('../lib/charts');

assert.deepStrictEqual(
  [{ n: 'old', releaseDate: '2025-01-01' }, { n: 'yearOnly', year: 2026 }, { n: 'new', releaseDate: '2026-12-25' }, { n: 'none' }].sort(byReleaseDesc).map(x => x.n),
  ['new', 'yearOnly', 'old', 'none']);

const card = (t, kind, pos) => `<article data-card-title="${t}" data-card-entity-type="${kind}" data-card-entitlement="x" data-card-position="${pos}">`;
assert.deepStrictEqual(
  prime.parseChart('x data-testid="charts-container">' + card('A &amp; B', 'Movie', 0) + card('C', 'TV Show', 1) + card('Other rail', 'Movie', 0)),
  [{ title: 'A & B', type: 'movie', rank: 1 }, { title: 'C', type: 'series', rank: 2 }]);

const jw = (n, k, t) => `<div class="item-position" d>${n}</div><a href="/in/${k}/slug" d><img src="p" alt="${t}">`;
assert.deepStrictEqual(jio.parseChart('<div class="top-10-title-list">' + jw(1, 'tv-show', 'Loki') + jw(2, 'movie', 'Home Alone')).map(i => i.title + ':' + i.type),
  ['Loki:series', 'Home Alone:movie']);

assert.deepStrictEqual(
  sony.parseChart('Trending In India Today <a aria-label="KBC" href="/shows/k"></a><a aria-label="Clip" href="/sports-clips/c"></a><a aria-label="Haiwaan" href="/movies/h"></a> layout-label <a aria-label="No" href="/shows/n">').map(i => i.title),
  ['KBC', 'Haiwaan']);

const row = (t, badge, meta) => `<a class="row" href="/movie/x.html"><h3>${t}</h3><span class="badge">${badge}</span><div class="rm">${meta}</div></a>`;
const rel = chill.parseReleases(row('Potter', 'New show', 'JioHotstar · English · Fantasy · Released 25 Dec') + row('Skip', 'New movie', 'Aha · Telugu · Drama · Released 25 Dec'), new Date('2026-12-30'));
assert.deepStrictEqual(rel, [{ title: 'Potter', type: 'series', platform: 'JioHotstar', releaseDate: '2026-12-25', rank: 1 }]);
assert.strictEqual(chill.isoDate('Released 28 Dec', new Date('2027-01-03')), '2026-12-28');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chart-'));
  await withLastGood('t', async () => [1], dir);
  assert.deepStrictEqual(await withLastGood('t', async () => [], dir), [1]);
  await assert.rejects(withLastGood('none', async () => [], dir));
  console.log('PASS: chart parsers and last-good fallback');
})();
