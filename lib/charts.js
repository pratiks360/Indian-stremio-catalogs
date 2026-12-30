'use strict';

/** Shared bits for the HTML chart scrapers in sources/. */

const fs = require('fs');
const path = require('path');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, n) => ENTITIES[n])
    .trim();
}

/**
 * These pages throttle and change. When a fetch or parse fails, serve the last
 * chart that did parse (up to 7 days old) instead of swapping in popularity
 * data; only then let the caller's fallback take over.
 */
async function withLastGood(name, scrape, dir = path.join(__dirname, '..', 'data')) {
  const file = path.join(dir, `chart-${name}.json`);
  try {
    const items = await scrape();
    if (!items.length) throw new Error('parsed 0 titles');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ at: Date.now(), items }));
    return items;
  } catch (err) {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw err; }
    if (Date.now() - saved.at > 7 * 86400000) throw err;
    console.warn(`[${name}] scrape failed (${err.message}) -> using chart from ${new Date(saved.at).toISOString()}`);
    return saved.items;
  }
}

/** Newest release first. Items with only a year sort behind dated ones of that year. */
function byReleaseDesc(a, b) {
  const key = it => it.releaseDate || (it.year ? `${it.year}-00-00` : '');
  return key(b).localeCompare(key(a));
}

module.exports = { decode, withLastGood, byReleaseDesc };
