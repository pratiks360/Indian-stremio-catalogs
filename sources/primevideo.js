'use strict';

/**
 * Prime Video India — the storefront's own "Top 10 ... in India" rails.
 * Server-rendered; each card carries data-card-title / -entity-type / -position.
 * Amazon answers 503 when hit in bursts, hence the spaced retries. Indian IP only.
 */

const { browserHeaders, fetchWithRetry, sleep } = require('../lib/http');
const { decode, withLastGood } = require('../lib/charts');

// Movies have their own Top 10. There is no series page with a chart, so series
// come from the homepage's mixed "Top 10 with Prime" rail (usually only a few).
const PAGES = [
  { url: 'https://www.primevideo.com/-/en/storefront/movie', keep: 'movie' },
  { url: 'https://www.primevideo.com/-/en/storefront', keep: 'series' }
];

function parseChart(html) {
  const rail = html.split('data-testid="charts-container"')[1];
  if (!rail) return [];
  const out = [];
  const card = /data-card-title="([^"]+)" data-card-entity-type="([^"]+)"[^>]*?data-card-position="(\d+)"/g;
  for (const m of rail.matchAll(card)) {
    if (Number(m[3]) !== out.length || out.length === 10) break; // next rail starts over at 0
    out.push({ title: decode(m[1]), type: /movie/i.test(m[2]) ? 'movie' : 'series', rank: out.length + 1 });
  }
  return out;
}

async function scrape() {
  const items = [];
  for (const { url, keep } of PAGES) {
    try {
      const html = await fetchWithRetry(url, { headers: browserHeaders() }, { label: 'primevideo', retries: 3, minBytes: 100000 });
      items.push(...parseChart(html).filter(i => i.type === keep));
    } catch (err) {
      console.warn(`[primevideo] ${url}: ${err.message}`);
    }
    await sleep(5000);
  }
  // One page failing must not overwrite a saved two-type chart with half of it.
  if (!items.some(i => i.type === 'movie') || !items.some(i => i.type === 'series')) {
    throw new Error(`incomplete chart (${items.length} titles)`);
  }
  return items;
}

module.exports = { getTrending: () => withLastGood('primevideo', scrape), parseChart };
