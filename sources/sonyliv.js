'use strict';

/** SonyLIV — the homepage's own "Trending In India Today" tray (server-rendered). */

const { browserHeaders, fetchWithRetry } = require('../lib/http');
const { decode, withLastGood } = require('../lib/charts');

function parseChart(html) {
  const start = html.indexOf('Trending In India Today');
  if (start < 0) return [];
  const end = html.indexOf('layout-label', start);
  const tray = html.slice(start, end < 0 ? undefined : end);
  const out = [];
  // Only shows and movies; sports clips share the tray.
  for (const m of tray.matchAll(/aria-label="([^"]+)" href="\/(shows|movies)\//g)) {
    out.push({ title: decode(m[1]), type: m[2] === 'movies' ? 'movie' : 'series', rank: out.length + 1 });
  }
  return out;
}

async function scrape() {
  return parseChart(await fetchWithRetry('https://www.sonyliv.com/', { headers: browserHeaders() }, { label: 'sonyliv', minBytes: 100000 }));
}

module.exports = { getTrending: () => withLastGood('sonyliv', scrape), parseChart };
