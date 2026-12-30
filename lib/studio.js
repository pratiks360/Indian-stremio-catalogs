'use strict';

/**
 * "latest Dharma movies" is a filmography lookup, which TMDB answers exactly
 * and a language model answers from stale memory. search.js tries this first.
 */

const config = require('../config');
const tmdb = require('../tmdb');

const STUDIOS = [
  [/\bdharma\b/, 'Dharma Productions'],
  [/\b(yrf|yash ?raj)\b/, 'Yash Raj Films'],
  [/\bred chill(ies|i)\b/, 'Red Chillies Entertainment'],
  [/\bexcel entertainment\b/, 'Excel Entertainment'],
  [/\bmaddock\b/, 'Maddock Films'],
  [/\bt[- ]series\b/, 'T-Series'],
  [/\bzee studios\b/, 'Zee Studios'],
  [/\bmarvel\b/, 'Marvel Studios'],
  [/\ba24\b/, 'A24'],
  [/\bpixar\b/, 'Pixar']
];

/** @returns {{company:string, year:number|null}|null} */
function parseStudioQuery(query) {
  const q = String(query).toLowerCase();
  // Without "movies/films" it is probably a title search ("Marvel", "Dharma").
  if (!/\b(movies?|films?)\b/.test(q)) return null;
  const hit = STUDIOS.find(([re]) => re.test(q));
  if (!hit) return null;
  const year = /\b(19|20)\d\d\b/.exec(q);
  return { company: hit[1], year: year ? Number(year[0]) : null };
}

/** The studio's released films, newest first, in the addon's languages. */
async function studioMovies({ company, year }) {
  const found = await tmdb.tmdbGet('/search/company', { query: company });
  const ids = (found.results || [])
    .filter(c => c.name.toLowerCase().startsWith(company.toLowerCase()))
    .map(c => c.id).join('|');
  if (!ids) return [];

  const today = new Date().toISOString().slice(0, 10);
  const end = year ? `${year}-12-31` : today;
  const data = await tmdb.tmdbGet('/discover/movie', {
    with_companies: ids,
    'primary_release_date.gte': year ? `${year}-01-01` : undefined,
    'primary_release_date.lte': end < today ? end : today,
    sort_by: 'primary_release_date.desc'
  });

  const out = [];
  for (const c of (data.results || []).filter(r => tmdb.isAllowedLanguage(r.original_language))) {
    const imdb_id = await tmdb.externalImdbId('movie', c.id);
    if (!imdb_id) continue;
    out.push({
      imdb_id, tmdb_id: c.id, type: 'movie', name: c.title,
      poster: c.poster_path ? config.TMDB_IMAGE_BASE + c.poster_path : null,
      description: c.overview || '',
      year: c.release_date ? Number(c.release_date.slice(0, 4)) : null,
      releaseDate: c.release_date || ''
    });
  }
  return out;
}

module.exports = { parseStudioQuery, studioMovies };
