'use strict';

/**
 * "Suggested For You": TMDB's recommendations for what you opened recently and
 * the titles on your Friend Recommendations list. A title recommended by several
 * of those ranks higher; anything already on either list is left out.
 */

const config = require('./config');
const cache = require('./cache');
const tmdb = require('./tmdb');
const activityLog = require('./activity-log');
const friendRecs = require('./lib/friend_recs');
const history = require('./lib/history');
const { byReleaseDesc } = require('./lib/charts');

const KEY = 'catalog:suggested';
const MAX_SEEDS = 30;

function seeds() {
  // Titles you opened count double against the friends' list.
  const all = [
    ...history.list(),
    ...activityLog.readAll().stream_search.map(e => ({ imdbId: e.imdbId, type: e.searchType }))
  ].map(e => ({ id: e.imdbId, type: e.type, weight: 2 }))
    .concat(friendRecs.list().map(f => ({ id: f.imdb_id, type: f.type, weight: 1 })));
  const byId = new Map();
  for (const s of all) if (s.id && !byId.has(s.id)) byId.set(s.id, s);
  return { all: new Set(byId.keys()), used: [...byId.values()].slice(0, MAX_SEEDS) };
}

/** Rank by summed seed weight, popularity breaking ties. */
function rank(recommendationLists) {
  const scored = new Map();
  for (const { weight, results } of recommendationLists) {
    for (const r of results) {
      const entry = scored.get(r.id) || { r, score: 0 };
      entry.score += weight;
      scored.set(r.id, entry);
    }
  }
  return [...scored.values()]
    .sort((a, b) => b.score - a.score || (b.r.popularity || 0) - (a.r.popularity || 0))
    .map(e => e.r);
}

async function build() {
  const { all, used } = seeds();
  const lists = { movie: [], series: [] };
  const seenTmdb = { movie: new Set(), series: new Set() };

  for (const seed of used) {
    const type = seed.type === 'series' ? 'series' : 'movie';
    const path = type === 'series' ? 'tv' : 'movie';
    try {
      const found = await tmdb.tmdbGet(`/find/${seed.id}`, { external_source: 'imdb_id' });
      const hit = (found[`${path}_results`] || [])[0];
      if (!hit) continue;
      seenTmdb[type].add(hit.id);
      const data = await tmdb.tmdbGet(`/${path}/${hit.id}/recommendations`);
      lists[type].push({ weight: seed.weight, results: (data.results || []).filter(r => tmdb.isAllowedLanguage(r.original_language) && !r.adult) });
    } catch (err) {
      console.warn(`[suggest] seed ${seed.id}: ${err.message}`);
    }
  }

  const items = [];
  for (const type of ['movie', 'series']) {
    let n = 0;
    for (const r of rank(lists[type])) {
      if (n === config.MAX_ITEMS) break;
      if (seenTmdb[type].has(r.id)) continue;
      const imdb_id = await tmdb.externalImdbId(type, r.id);
      if (!imdb_id || all.has(imdb_id)) continue;
      const date = r.release_date || r.first_air_date || '';
      items.push({
        imdb_id, type, name: r.title || r.name, releaseDate: date,
        year: date ? Number(date.slice(0, 4)) : null,
        poster: r.poster_path ? config.TMDB_IMAGE_BASE + r.poster_path : null,
        description: r.overview || ''
      });
      n++;
    }
  }
  console.log(`[suggest] ${used.length} seeds -> ${items.length} suggestions`);
  return { items };
}

/** @returns {Promise<{metas:Array, origin:string}>} */
async function getCatalog(type) {
  const { items } = await cache.get(KEY, 24 * 60 * 60 * 1000, build);
  if (!items.length) cache.clear(KEY); // nothing to go on yet — try again next time
  const metas = items
    .filter(it => it.type === type)
    .sort(byReleaseDesc)
    .map(it => ({
      id: it.imdb_id,
      type: it.type,
      name: it.name,
      poster: it.poster || undefined,
      posterShape: 'poster',
      description: `Suggested from what you have opened.\n\n${it.description}`.trim(),
      releaseInfo: it.year ? String(it.year) : undefined
    }));
  return { metas, origin: 'suggested' };
}

module.exports = { getCatalog, rank };
