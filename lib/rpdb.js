'use strict';

/**
 * Rating Poster DB: swaps each catalog poster for one with ratings printed on
 * it. Off unless RPDB_API_KEY is set in .env.
 */

const config = require('../config');

function withRatingPosters(metas, key = config.RPDB_API_KEY) {
  if (!key) return metas;
  return metas.map(m => /^tt\d+$/.test(m.id)
    ? { ...m, poster: `https://api.ratingposterdb.com/${encodeURIComponent(key)}/imdb/poster-default/${m.id}.jpg?fallback=true` }
    : m);
}

module.exports = { withRatingPosters };
