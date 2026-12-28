'use strict';

/** Server-rendered view of the run log, organized by catalog (platform/type). */

const { esc, shell } = require('./ui_base');

const PLATFORM_NAMES = {
  'platform:netflix': 'Netflix India',
  'platform:primevideo': 'Amazon Prime Video India',
  'platform:zee5': 'ZEE5 India',
  'platform:jiohotstar': 'JioHotstar India',
  'platform:sonyliv': 'SonyLIV India'
};

function titleList(added) {
  const items = added
    .map(it => `<li><a href="https://www.imdb.com/title/${esc(it.id)}/" target="_blank" rel="noopener">${esc(it.name)}</a><span class="meta">${esc(it.type)}${it.year ? ` · ${esc(it.year)}` : ''}</span></li>`)
    .join('');
  return `<ul>${items || '<li class="none">No new titles this run</li>'}</ul>`;
}

function catRow(label, entry) {
  return `
    <div class="cat">
      <div>
        <h3>${esc(label)}</h3>
        <div class="when"><time datetime="${esc(entry.at)}">${esc(entry.at)}</time> · ${entry.added.length} new</div>
      </div>
      ${titleList(entry.added)}
    </div>`;
}

function renderRunLogPage(entries, version) {
  // Newest entry per catalog key (entries arrive newest-first).
  const byKey = new Map();
  for (const entry of entries) {
    if (!byKey.has(entry.catalog)) byKey.set(entry.catalog, entry);
  }

  const groups = [];

  for (const [key, name] of Object.entries(PLATFORM_NAMES)) {
    const rows = [];
    for (const type of ['movie', 'series', 'trending']) {
      const entry = byKey.get(`${key}-${type}`);
      if (!entry) continue;
      const label = type === 'movie' ? 'Top movies · accumulated'
        : type === 'series' ? 'Top shows · accumulated'
        : 'Trending · daily delta';
      rows.push(catRow(label, entry));
    }
    if (rows.length) groups.push(`<section class="group"><h2>${esc(name)}</h2>${rows.join('')}</section>`);
  }

  const marathi = [];
  const mm = byKey.get('lang:marathi-latest-movie');
  const ms = byKey.get('lang:marathi-latest-series');
  if (mm) marathi.push(catRow('Movies · accumulated', mm));
  if (ms) marathi.push(catRow('Shows · accumulated', ms));
  if (marathi.length) groups.push(`<section class="group"><h2>Marathi — latest releases</h2>${marathi.join('')}</section>`);

  const body = `
  <h1>Run log</h1>
  <p class="sub">Newest additions per catalog. Movies and shows accumulate over time; Trending shows what changed since the last refresh. A catalog with no recent entry just had nothing new — it still refreshes daily.</p>
  ${groups.length ? groups.join('') : '<p class="meta">No runs logged yet.</p>'}`;

  return shell({ title: 'Run log — Desi StreamHouse', active: 'runlog', body, version });
}

module.exports = { renderRunLogPage };
