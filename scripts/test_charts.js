'use strict';
// Parsers against minimal copies of each site's markup, plus the last-good fallback.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const prime = require('../sources/primevideo');
const jio = require('../sources/jiohotstar');
const sony = require('../sources/sonyliv');
const newonott = require('../sources/newonott');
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

const t = (id, lang, date, extra) => ({ id, title: id, languages: [lang], releaseDate: date, platforms: ['netflix'], ...extra });
assert.deepStrictEqual(
  newonott.parseReleases(
    { weeks: [{ releases: [t('m-1', 'hi', '2026-12-20', { imdbId: 'tt9' }), t('m-2', 'ta', '2026-12-21'), t('m-3', 'en', '2027-02-01'), t('m-4', 'en', '2026-12-01', { platforms: ['theatres'] })] }] },
    { titles: [t('m-1', 'hi', '2026-12-20'), t('t-5', 'mr', '2026-12-25')] },
    '2026-12-30'
  ).map(r => [r.tmdb_id, r.type, r.imdb_id]),
  [[5, 'series', null], [1, 'movie', 'tt9']]);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chart-'));
  await withLastGood('t', async () => [1], dir);
  assert.deepStrictEqual(await withLastGood('t', async () => [], dir), [1]);
  await assert.rejects(withLastGood('none', async () => [], dir));
  console.log('PASS: chart parsers and last-good fallback');
})();
