'use strict';

/**
 * JioHotstar — JustWatch India's "top 10" strip for the provider. Not
 * JioHotstar's own chart (their site is a client-rendered shell with no list);
 * it ranks what JustWatch users in India are opening.
 */

const { browserHeaders, fetchWithRetry } = require('../lib/http');
const { decode, withLastGood } = require('../lib/charts');

const URL_ = 'https://www.justwatch.com/in/provider/jiohotstar';

function parseChart(html) {
  const start = html.indexOf('top-10-title-list"');
  if (start < 0) return [];
  const out = [];
  const entry = /item-position"[^>]*>(\d+)<\/div><a href="\/in\/(movie|tv-show)\/[^"]+"[\s\S]*?<img[^>]*?alt="([^"]+)"/g;
  for (const m of html.slice(start).matchAll(entry)) {
    if (Number(m[1]) !== out.length + 1) break;
    out.push({ title: decode(m[3]), type: m[2] === 'movie' ? 'movie' : 'series', rank: out.length + 1 });
  }
  return out;
}

async function scrape() {
  return parseChart(await fetchWithRetry(URL_, { headers: browserHeaders() }, { label: 'jiohotstar', minBytes: 100000 }));
}

module.exports = { getTrending: () => withLastGood('jiohotstar', scrape), parseChart };
