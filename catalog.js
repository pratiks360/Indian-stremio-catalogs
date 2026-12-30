'use strict';

/**
 * Platform registry + the scrape -> hydrate -> fallback pipeline.
 *
 * One cache entry per platform holds the fully hydrated ranking for BOTH
 * types; the catalog handler just filters it. That keeps the number of
 * upstream calls tied to the platform count, not to the catalog count.
 */

const config = require('./config');
const cache = require('./cache');
const tmdb = require('./tmdb');
const runlog = require('./runlog');
const { byReleaseDesc } = require('./lib/charts');
const activityLog = require('./activity-log');

const PLATFORMS = {
  netflix: {
    id: 'netflix',
    name: 'Netflix India',
    feedName: /netflix/i,
    source: require('./sources/netflix'),
    providerId: config.WATCH_PROVIDERS.netflix,
    ttl: config.TTL.netflix
  },

  // Prime, JioHotstar and SonyLIV fall back to TMDB Discover only if their
  // scraper fails and no recent saved chart exists. Netflix and ZEE5
  // deliberately do NOT — if theirs break we want an empty catalog and a loud
  // log, not substituted data.
  primevideo: {
    id: 'primevideo',
    name: 'Amazon Prime Video India',
    feedName: /prime|amazon/i,
    source: require('./sources/primevideo'),
    allowDiscover: true,
    providerId: config.WATCH_PROVIDERS.primevideo,
    ttl: config.TTL.primevideo
  },

  zee5: {
    id: 'zee5',
    name: 'ZEE5 India',
    feedName: /zee/i,
    source: require('./sources/zee5'),
    providerId: config.WATCH_PROVIDERS.zee5,
    ttl: config.TTL.zee5
  },

  jiohotstar: {
    id: 'jiohotstar',
    name: 'JioHotstar India',
    feedName: /hotstar/i,
    source: require('./sources/jiohotstar'),
    chartNote: '(JustWatch India chart)',
    allowDiscover: true,
    providerId: config.WATCH_PROVIDERS.jiohotstar,
    ttl: config.TTL.jiohotstar
  },

  sonyliv: {
    id: 'sonyliv',
    name: 'SonyLIV India',
    feedName: /sony/i,
    source: require('./sources/sonyliv'),
    allowDiscover: true,
    providerId: config.WATCH_PROVIDERS.sonyliv,
    ttl: config.TTL.sonyliv
  }
};

/**
 * Hydrated payload for one platform.
 * @returns {Promise<{items:Array, origin:'scrape'|'discover', at:number}>}
 */
async function build(platformId) {
  const platform = PLATFORMS[platformId];
  if (!platform) throw new Error(`unknown platform: ${platformId}`);
  const t0 = Date.now();

  // 1. ranking
  let ranking = null;
  try {
    if (!platform.source) throw new Error('no ranking source (Discover-only platform)');
    ranking = await platform.source.getTrending();
    if (!ranking || !ranking.length) throw new Error('scraper returned no items');
  } catch (err) {
    console.log(`[${platformId}] no ranking (${err.message}) -> TMDB Discover`);
    ranking = null;
  }

  // 2a. happy path: hydrate the real ranking against TMDB
  if (ranking) {
    const items = await tmdb.resolveMany(ranking.slice(0, config.MAX_ITEMS * 2), platform.providerId);
    if (items.length) {
      // Record separately by type: movies/series accumulate, trending is delta-only
      const movies = items.filter(it => it.type === 'movie');
      const series = items.filter(it => it.type === 'series');
      if (movies.length) runlog.record(`platform:${platformId}-movie`, movies, false);
      if (series.length) runlog.record(`platform:${platformId}-series`, series, false);
      runlog.record(`platform:${platformId}-trending`, items, true);
      activityLog.catalogRefresh({ platform: platformId, itemsAdded: items.length, duration_ms: Date.now() - t0 });
      return { items, latest: await latestFor(platform), origin: 'scrape', at: Date.now() };
    }
    console.error(`[${platformId}] nothing resolved from ranking -> TMDB Discover fallback`);
  }

  // 2b. No ranking. TMDB Discover is NOT a substitute for a real chart — it
  // would put titles in the catalog that never charted on this platform. Off
  // unless explicitly enabled.
  if (!platform.allowDiscover && !config.ALLOW_DISCOVER_FALLBACK) {
    console.error(`[${platformId}] no ranking available -> empty catalog (Discover fallback disabled)`);
    return { items: [], origin: 'unavailable', at: Date.now() };
  }

  const [movies, series] = await Promise.all([
    tmdb.discoverByProvider(platform.providerId, 'movie'),
    tmdb.discoverByProvider(platform.providerId, 'series')
  ]);
  const items = [...movies, ...series];
  if (movies.length) runlog.record(`platform:${platformId}-movie`, movies, false);
  if (series.length) runlog.record(`platform:${platformId}-series`, series, false);
  runlog.record(`platform:${platformId}-trending`, items, true);
  activityLog.catalogRefresh({ platform: platformId, itemsAdded: items.length, duration_ms: Date.now() - t0 });
  return { items, latest: await latestFor(platform), origin: 'discover', at: Date.now() };
}

/**
 * @param {string} platformId
 * @param {'movie'|'series'} type
 * @returns {Promise<{metas:Array, origin:string}>}
 */
async function getCatalog(platformId, type) {
  const platform = PLATFORMS[platformId];
  if (!platform) return { metas: [], origin: 'none' };

  const payload = await cache.get(`catalog:${platformId}`, platform.ttl, () => build(platformId));

  const metas = newestWithTop(payload, platform, type);

  return { metas, origin: payload.origin };
}

/**
 * Movies and series merged into one row. Stremio scopes a normal catalog by
 * type in the URL, so a mixed row needs a custom catalog type
 * (`iott_trending`) — Stremio renders it as its own Discover tab, and each
 * meta still carries its real type (movie/series), which is all Stremio
 * needs for the info page and stream lookup downstream.
 *
 * Ordering: platform rank ascending. For a real weekly chart (Netflix, ZEE5)
 * rank is a single sequence already, so this is a genuine combined order. For
 * Discover-fallback platforms movie and series ranks come from two separate
 * TMDB queries (popularity within each type), so a merged sort here
 * interleaves them by that per-type position rather than a true cross-type
 * ranking — the best ordering available without a shared popularity signal.
 *
 * @param {string} platformId
 * @returns {Promise<{metas:Array, origin:string}>}
 */
async function getTrendingCatalog(platformId) {
  const platform = PLATFORMS[platformId];
  if (!platform) return { metas: [], origin: 'none' };

  const payload = await cache.get(`catalog:${platformId}`, platform.ttl, () => build(platformId));

  const metas = newestWithTop(payload, platform);

  return { metas, origin: payload.origin };
}

/**
 * IMDb id as the meta id — Cinemeta fills in the details and every installed
 * stream addon resolves against it.
 */
function toMeta(item, platform, origin) {
  const parts = [origin === 'latest'
    ? `New on ${platform.name} · ${item.releaseDate}`
    : `#${item.rank} on ${platform.name}`];
  if (origin === 'discover') parts.push('(popularity via JustWatch/TMDB)');
  else if (origin !== 'latest' && platform.chartNote) parts.push(platform.chartNote);
  if (item.description) parts.push('\n\n' + item.description);

  return {
    id: item.imdb_id,
    type: item.type,
    name: item.name,
    poster: item.poster || undefined,
    posterShape: 'poster',
    description: parts.join(' ').trim(),
    releaseInfo: item.year ? String(item.year) : undefined
  };
}

/**
 * Language-scoped "latest releases" catalog — not tied to any one of the 5
 * tracked platforms. TMDB Discover, filtered to titles actually streamable
 * somewhere in India (JustWatch-backed watch/monetization data), sorted by
 * release date rather than popularity. Movies and series merged into one row
 * under the same custom trending type used elsewhere in this addon.
 */
const LANGUAGE_CATALOGS = {
  'marathi-latest': { id: 'marathi-latest', name: 'Marathi — Latest Releases', language: 'mr' },
  'new-ott': { id: 'new-ott', name: 'New on OTT — This Week', source: require('./sources/filmychill') }
};

/** This platform's new releases, newest first. Never fails the chart build. */
async function latestFor(platform) {
  try {
    // One feed serves all five platforms — don't refetch it per platform.
    const all = await cache.get('releases:new-ott', 60 * 60 * 1000,
      () => releaseItems(LANGUAGE_CATALOGS['new-ott'].source));
    return all
      .filter(it => platform.feedName.test(it.platform))
      .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
  } catch (err) {
    console.warn(`[${platform.id}] no release feed (${err.message})`);
    return [];
  }
}

/** The platform's new releases plus its chart, each title once, newest release first. */
function newestWithTop(payload, platform, type) {
  const latest = (payload.latest || []).filter(it => !type || it.type === type);
  const seen = new Set(latest.map(it => it.imdb_id));
  const top = payload.items.filter(it => (!type || it.type === type) && !seen.has(it.imdb_id));
  return [
    ...latest.map(it => ({ it, origin: 'latest' })),
    ...top.map(it => ({ it, origin: payload.origin }))
  ]
    .sort((a, b) => byReleaseDesc(a.it, b.it))
    .slice(0, config.MAX_ITEMS)
    .map(({ it, origin }) => toMeta(it, platform, origin));
}

/** A release feed hydrated against TMDB, keeping the feed's date and platform. */
async function releaseItems(source) {
  const releases = await source.getReleases();
  const items = await tmdb.resolveMany(releases);
  return items.map(it => {
    const r = releases[it.rank - 1];
    return { ...it, releaseDate: r.releaseDate || it.releaseDate, platform: r.platform };
  });
}

async function buildLanguageCatalog(catalogId) {
  const cfg = LANGUAGE_CATALOGS[catalogId];
  if (!cfg) throw new Error(`unknown language catalog: ${catalogId}`);
  const t0 = Date.now();

  let movies, series;
  if (cfg.source) {
    const all = await releaseItems(cfg.source);
    movies = all.filter(it => it.type === 'movie');
    series = all.filter(it => it.type === 'series');
  } else {
    [movies, series] = await Promise.all([
      tmdb.discoverLatestByLanguage(cfg.language, 'movie'),
      tmdb.discoverLatestByLanguage(cfg.language, 'series')
    ]);
  }
  const items = [...movies, ...series];
  if (movies.length) runlog.record(`lang:${catalogId}-movie`, movies, false);
  if (series.length) runlog.record(`lang:${catalogId}-series`, series, false);
  activityLog.catalogRefresh({ platform: `lang:${catalogId}`, itemsAdded: items.length, duration_ms: Date.now() - t0 });
  return { items, origin: 'discover', at: Date.now() };
}

/**
 * @param {string} catalogId key into LANGUAGE_CATALOGS
 * @returns {Promise<{metas:Array, origin:string}>}
 */
async function getLanguageCatalog(catalogId) {
  const cfg = LANGUAGE_CATALOGS[catalogId];
  if (!cfg) return { metas: [], origin: 'none' };

  const payload = await cache.get(
    `langcatalog:${catalogId}`,
    config.TTL.zee5, // same 24h cadence as everything else
    () => buildLanguageCatalog(catalogId)
  );

  // Sort by actual release date across the merged movie+series list — rank
  // from discoverLatestByLanguage is per-type only, release date is the real
  // cross-type ordering for a "latest" row.
  const metas = [...payload.items]
    .sort(byReleaseDesc)
    .slice(0, config.MAX_ITEMS)
    .map(it => toLanguageMeta(it, cfg));

  return { metas, origin: payload.origin };
}

function toLanguageMeta(item, cfg) {
  const parts = [cfg.source
    ? `New on ${item.platform}${item.releaseDate ? ` · ${item.releaseDate}` : ''} (via FilmyChill)`
    : `New in ${cfg.name.split(' — ')[0]} (via JustWatch/TMDB)`];
  if (item.description) parts.push('\n\n' + item.description);

  return {
    id: item.imdb_id,
    type: item.type,
    name: item.name,
    poster: item.poster || undefined,
    posterShape: 'poster',
    description: parts.join(' ').trim(),
    releaseInfo: item.year ? String(item.year) : undefined
  };
}

/** Fetch every registered platform once at boot so first render is instant. */
async function warmAll() {
  // Sequential, not parallel. Warming five platforms at once put ~150
  // concurrent TMDB lookups on the wire from a single cloud host, which
  // produced connection resets and silently short catalogs that then sat in
  // cache for the full TTL. Boot is slower this way; the data is complete.
  for (const p of Object.values(PLATFORMS)) {
    await cache.warm(`catalog:${p.id}`, p.ttl, () => build(p.id));
  }
  for (const id of Object.keys(LANGUAGE_CATALOGS)) {
    await cache.warm(`langcatalog:${id}`, config.TTL.zee5, () => buildLanguageCatalog(id));
  }
}

/**
 * Force a real, sequential rebuild of every catalog regardless of TTL —
 * used by the daily scheduler in addon.js. `cache.warm()` alone is NOT
 * enough here: once a key already holds a value, cache.get()'s stale path
 * kicks a background refresh and returns immediately without awaiting it,
 * so a naive `for` loop of warm() calls would fire all 5 platforms'
 * refreshes nearly in parallel instead of one at a time — the exact
 * concurrent-TMDB-connection-reset bug warmAll() was written to avoid.
 * Clearing each key first forces cache.get() down its cold path, which does
 * await the refresh, preserving true one-at-a-time sequencing.
 */
async function refreshAll() {
  for (const p of Object.values(PLATFORMS)) {
    cache.clear(`catalog:${p.id}`);
    await cache.warm(`catalog:${p.id}`, p.ttl, () => build(p.id));
  }
  for (const id of Object.keys(LANGUAGE_CATALOGS)) {
    cache.clear(`langcatalog:${id}`);
    await cache.warm(`langcatalog:${id}`, config.TTL.zee5, () => buildLanguageCatalog(id));
  }
}

module.exports = {
  PLATFORMS,
  LANGUAGE_CATALOGS,
  getCatalog,
  getTrendingCatalog,
  getLanguageCatalog,
  build,
  warmAll,
  refreshAll
};
