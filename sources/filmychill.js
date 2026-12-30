'use strict';

/**
 * FilmyChill "New on OTT" — releases grouped by platform, not a ranking.
 * Feeds the "New on OTT" catalog only.
 */

const { browserHeaders, fetchWithRetry } = require('../lib/http');
const { decode, withLastGood } = require('../lib/charts');

const LANGS = /^(English|Hindi|Marathi)$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "25 Dec" -> ISO date; a month ahead of today belongs to last year. */
function isoDate(text, now = new Date()) {
  const m = /Released (\d{1,2}) ([A-Z][a-z]{2})/.exec(text);
  if (!m) return '';
  const month = MONTHS.indexOf(m[2]);
  const year = month > now.getMonth() + 1 ? now.getFullYear() - 1 : now.getFullYear();
  return `${year}-${String(month + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function parseReleases(html, now) {
  const out = [];
  const seen = new Set();
  for (const row of html.split('<a class="row" href="/').slice(1)) {
    const body = row.slice(0, row.indexOf('</a>'));
    const title = (body.match(/<h3>([^<]+)<\/h3>/) || [])[1];
    const meta = decode((body.match(/<div class="rm">([^<]+)<\/div>/) || [])[1] || '');
    const [platform, language] = meta.split(' · ');
    if (!title || !LANGS.test(language || '') || seen.has(title)) continue;
    seen.add(title);
    out.push({
      title: decode(title),
      type: /class="badge">New (show|season|series)/i.test(body) ? 'series' : 'movie',
      platform,
      releaseDate: isoDate(meta, now),
      rank: out.length + 1
    });
  }
  return out;
}

async function scrape() {
  return parseReleases(await fetchWithRetry('https://filmychill.com/new-on-ott/', { headers: browserHeaders() }, { label: 'filmychill', minBytes: 5000 }));
}

module.exports = { getReleases: () => withLastGood('filmychill', scrape), parseReleases, isoDate };
