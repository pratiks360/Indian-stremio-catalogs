'use strict';

/** /catalogs: every browsable catalog exactly as Stremio receives it. */

const { esc, shell } = require('./ui_base');

function poster(m) {
  return `<li><a href="https://www.imdb.com/title/${esc(m.id)}/" target="_blank" rel="noopener" title="${esc(m.description || m.name)}">
    ${m.poster ? `<img src="${esc(m.poster)}" alt="" width="120" height="180" loading="lazy">` : '<span class="noposter"></span>'}
    <span class="ptitle">${esc(m.name)}</span>
    <span class="dim">${esc(m.releaseInfo || '')} · ${m.type === 'series' ? 'Series' : 'Movie'}</span>
  </a></li>`;
}

/** @param {Array<{name:string, type:string, metas:Array}>} rows */
function renderCatalogsPage(rows, version) {
  const body = `
  <h1>Catalogs</h1>
  <p class="sub">What Stremio receives: each platform lists its newest releases, then its top titles. Only Hindi, English and Marathi titles. Empty catalogs are listed at the end.</p>
  ${rows.filter(r => r.metas.length).map(r => `
    <section class="group">
      <h2>${esc(r.name)}${r.type === 'movie' ? ' · Movies' : r.type === 'series' ? ' · Series' : ''} <span class="dim">${r.metas.length}</span></h2>
      <ul class="posters">${r.metas.map(poster).join('')}</ul>
    </section>`).join('')}
  ${rows.some(r => !r.metas.length) ? `<p class="meta">Empty right now: ${rows.filter(r => !r.metas.length).map(r => `${esc(r.name)} (${esc(r.type)})`).join(', ')}.</p>` : ''}`;

  return shell({ title: 'Catalogs — Desi StreamHouse', active: 'catalogs', body, version });
}

module.exports = { renderCatalogsPage };
