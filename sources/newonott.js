'use strict';

/**
 * newonott.in — release calendar + "now streaming in India" catalog, published
 * as JSON (TMDB-sourced, so every row carries a TMDB id: no fuzzy matching).
 * Feeds "latest on <platform>" and the New on OTT catalog; not a ranking.
 *
 * Language is the ORIGINAL language only — the data has no dub tracks, so a
 * Tamil film with a Hindi dub cannot be recognised from this source.
 */

const { browserHeaders, fetchWithRetry } = require('../lib/http');
const { withLastGood } = require('../lib/charts');
const config = require('../config');

const BASE = 'https://newonott.in/data';
const PLATFORM_IDS = ['netflix', 'prime', 'jiohotstar', 'zee5', 'sonyliv'];

/**
 * @param {{weeks:Array}} calendar releases.json
 * @param {{titles:Array}} browse browse.json
 * @returns one row per title on our 5 platforms, hi/en/mr, already released, newest first
 */
function parseReleases(calendar, browse, today = new Date().toISOString().slice(0, 10)) {
  const byId = new Map();
  // Calendar rows last: they are fresher and carry imdbId.
  for (const x of [...browse.titles, ...calendar.weeks.flatMap(w => w.releases)]) {
    const m = /^([mt])-(\d+)$/.exec(x.id || '');
    const platforms = (x.platforms || []).filter(p => PLATFORM_IDS.includes(p));
    if (!m || !platforms.length || !x.releaseDate || x.releaseDate > today) continue;
    if (x.regions && !x.regions.includes('IN')) continue;
    const language = (x.languages || []).find(l => config.ALLOWED_LANGUAGES.includes(l));
    if (!language) continue;
    byId.set(x.id, {
      tmdb_id: Number(m[2]),
      type: m[1] === 't' ? 'series' : 'movie',
      name: x.title,
      imdb_id: x.imdbId || null,
      releaseDate: x.releaseDate,
      year: Number(x.releaseDate.slice(0, 4)),
      poster: x.posterUrl || null,
      description: x.synopsis || '',
      language,
      platforms
    });
  }
  return [...byId.values()].sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
}

async function scrape() {
  const get = async file => JSON.parse(await fetchWithRetry(`${BASE}/${file}.json`, { headers: browserHeaders() }, { label: 'newonott', minBytes: 1000 }));
  const [calendar, browse] = await Promise.all([get('releases'), get('browse')]);
  return parseReleases(calendar, browse);
}

module.exports = { getReleases: () => withLastGood('newonott', scrape), parseReleases };
