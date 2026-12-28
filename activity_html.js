'use strict';

/** Server-rendered tabbed ops console over activity-log.js's buckets + live local-seed state. */

const { esc, icon, shell } = require('./ui_base');

function ok(v) {
  return v
    ? `<span class="yes">${icon('check', 14)}OK</span>`
    : `<span class="no">${icon('x', 14)}Failed</span>`;
}

function timeCell(ts) {
  return ts ? `<time datetime="${esc(ts)}">${esc(ts)}</time>` : '';
}

// Each col is [header, class]; `clip` truncates long text (full value shown on hover).
const TABS = [
  {
    key: 'stream_search',
    label: 'Streams',
    cols: [['Time', 'nowrap'], ['Title', 'clip'], ['Type', ''], ['Prowlarr query', 'clip'], ['Results', 'nowrap'], ['Releases', 'clip'], ['Status', 'nowrap']],
    row: e => [
      timeCell(e.timestamp), esc(e.title), esc(e.searchType), esc(e.prowlarrQuery),
      esc(e.releaseCount),
      esc(Array.isArray(e.releases) ? e.releases.join(', ') : ''),
      ok(e.success)
    ]
  },
  {
    key: 'user_click',
    label: 'Clicks',
    cols: [['Time', 'nowrap'], ['Release', 'clip'], ['Indexer', ''], ['Info hash', 'mono'], ['Delivery', '']],
    row: e => [timeCell(e.timestamp), esc(e.releaseTitle), esc(e.indexer), esc(e.infoHash), esc(e.deliveryPath)]
  },
  {
    key: 'torrent_fetch',
    label: 'Fetches',
    cols: [['Time', 'nowrap'], ['Release', 'clip'], ['Indexer', ''], ['Status', 'nowrap'], ['Duration', 'nowrap'], ['Error', 'clip']],
    row: e => [timeCell(e.timestamp), esc(e.releaseTitle), esc(e.indexer), ok(e.success), fmtMs(e.duration_ms), esc(e.errorMsg)]
  },
  {
    key: 'catalog_refresh',
    label: 'Catalog refreshes',
    cols: [['Time', 'nowrap'], ['Platform', ''], ['Items added', 'nowrap'], ['Duration', 'nowrap']],
    row: e => [timeCell(e.timestamp), esc(e.platform), esc(e.itemsAdded), fmtMs(e.duration_ms)]
  },
  {
    key: 'rd_action',
    label: 'RD actions',
    cols: [['Time', 'nowrap'], ['Action', ''], ['Torrent hash', 'mono'], ['RD status', ''], ['Status', 'nowrap'], ['Duration', 'nowrap']],
    row: e => [timeCell(e.timestamp), esc(e.action), esc(e.torrentHash), esc(e.status), ok(e.success), fmtMs(e.duration_ms)]
  },
  {
    key: 'local_seed',
    label: 'Local seed',
    cols: [['Time', 'nowrap'], ['Release', 'clip'], ['Phase', ''], ['Status', 'nowrap'], ['Duration', 'nowrap'], ['Detail', 'clip']],
    row: e => [timeCell(e.timestamp), esc(e.releaseTitle), esc(e.phase), ok(e.success), fmtMs(e.duration_ms), esc(e.errorMsg)]
  }
];

function fmtMs(n) {
  if (n == null || n === '') return '';
  return n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`;
}

function pct(n, d) {
  return d ? Math.round((n / d) * 100) + '%' : '—';
}

function avg(nums) {
  const vals = nums.filter(n => typeof n === 'number' && !Number.isNaN(n));
  if (!vals.length) return '—';
  return fmtMs(vals.reduce((a, b) => a + b, 0) / vals.length);
}

/**
 * Headline numbers computed from the same (already-capped, latest-first)
 * buckets the tabs render — a quick read on "is this healthy right now".
 */
function computeSummary(buckets) {
  const searches = buckets.stream_search || [];
  const fetches = buckets.torrent_fetch || [];
  const rd = buckets.rd_action || [];
  const local = buckets.local_seed || [];

  const todayCutoff = Date.now() - 24 * 60 * 60 * 1000;
  const isToday = e => {
    const t = Date.parse(e.timestamp);
    return !Number.isNaN(t) && t >= todayCutoff;
  };
  const searchesToday = searches.filter(isToday);

  const failedFetchesByIndexer = {};
  for (const f of fetches) {
    if (f.success) continue;
    const key = f.indexer || 'unknown';
    failedFetchesByIndexer[key] = (failedFetchesByIndexer[key] || 0) + 1;
  }
  let worstIndexer = null;
  for (const [name, count] of Object.entries(failedFetchesByIndexer)) {
    if (!worstIndexer || count > worstIndexer.count) worstIndexer = { name, count };
  }

  return [
    { label: 'Searches (24h)', value: String(searchesToday.length) },
    { label: 'Search success', value: pct(searches.filter(e => e.success).length, searches.length) },
    { label: 'Avg fetch time', value: avg(fetches.map(e => e.duration_ms)) },
    { label: 'Fetch success', value: pct(fetches.filter(e => e.success).length, fetches.length) },
    { label: 'Worst indexer', value: worstIndexer ? `${esc(worstIndexer.name)} · ${worstIndexer.count} failed` : '—' },
    { label: 'RD actions', value: String(rd.length) },
    { label: 'Local-seed events', value: String(local.length) }
  ];
}

function fmtBytes(n) {
  if (!n) return '0 MB';
  const gb = n / 1073741824;
  if (gb >= 1024) return `${(gb / 1024).toFixed(2)} TB`;
  return gb >= 1 ? `${gb.toFixed(2)} GB` : `${Math.round(n / 1048576)} MB`;
}

function fmtSpeed(bps) {
  if (!bps) return '0 KB/s';
  const mb = bps / 1048576;
  return mb >= 1 ? `${mb.toFixed(1)} MB/s` : `${Math.round(bps / 1024)} KB/s`;
}

function fmtAgo(ms) {
  if (!ms) return '—';
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

/**
 * Unified Files panel: still-downloading VPS torrents (listActive()) and
 * finished files on the Drive mount (listMounted()), one table, a Location
 * column to tell them apart, checkboxes + bulk delete (POST /admin/delete-file).
 */
function renderFilesPanel(ls, disk) {
  const { active, mounted, capBytes, drive, autoDeleteDays } = ls;
  const expiry = ms => {
    if (!autoDeleteDays) return '';
    const left = Math.ceil((ms + autoDeleteDays * 86400000 - Date.now()) / 86400000);
    return left > 0 ? ` · auto-deletes in ${left}d` : ' · auto-deletes today';
  };

  const activeRows = active.map(t => `<tr>
      <td class="sel"><input type="checkbox" class="filerow" data-location="vps" data-id="${esc(t.infoHash)}" aria-label="Select ${esc(t.title)}"></td>
      <td class="clip">${esc(t.title)}</td>
      <td><span class="chip vps">Local</span></td>
      <td class="clip mono">${esc(t.path)}</td>
      <td class="nowrap">${fmtBytes(t.downloadedBytes)} / ${fmtBytes(t.totalBytes)}</td>
      <td class="nowrap"><span class="progress" aria-hidden="true"><i style="width:${Math.min(100, t.progressPct)}%"></i></span>${t.progressPct}% · ${fmtSpeed(t.downloadSpeedBps)} · ${esc(t.peers)} peers</td>
    </tr>`);

  const mountedRows = mounted.map(m => `<tr>
      <td class="sel"><input type="checkbox" class="filerow" data-location="gdrive" data-id="${esc(m.file)}" aria-label="Select ${esc(m.releaseTitle || m.file)}"></td>
      <td class="clip">${esc(m.releaseTitle || m.file)}</td>
      <td><span class="chip gdrive">Drive</span></td>
      <td class="clip mono">${esc(m.path || m.file)}</td>
      <td class="nowrap">${fmtBytes(m.sizeBytes)}</td>
      <td class="nowrap">Played ${fmtAgo(m.lastPlayed)}${m.lastPlayed ? expiry(m.lastPlayed) : ''}</td>
    </tr>`);

  const rows = [...activeRows, ...mountedRows];
  const tbody = rows.length
    ? rows.join('')
    : '<tr><td class="none" colspan="6">Nothing on local disk or the Drive mount. Local downloads appear here while they run.</td></tr>';

  const driveUsed = mounted.reduce((a, m) => a + (m.sizeBytes || 0), 0);
  const space = [
    disk ? `<div><dt>Local disk free</dt><dd>${fmtBytes(disk.freeBytes)} <span class="dim">of ${fmtBytes(disk.totalBytes)} · ${disk.usedPct}% used</span></dd></div>` : '',
    drive ? `<div><dt>Drive free</dt><dd>${fmtBytes(drive.freeBytes)} <span class="dim">of ${fmtBytes(drive.totalBytes)}</span></dd></div>` : '',
    capBytes ? `<div><dt>Drive cap used</dt><dd>${fmtBytes(driveUsed)} <span class="dim">of ${fmtBytes(capBytes)} · ${Math.round(driveUsed / capBytes * 100)}%</span></dd></div>` : '',
    autoDeleteDays ? `<div><dt>Auto-delete</dt><dd>${autoDeleteDays} days <span class="dim">unused</span></dd></div>` : ''
  ].join('');

  return `
    <section class="panel" id="panel-files" role="tabpanel" hidden>
      <dl class="health">${space}</dl>
      <p class="meta">${active.length} on local disk (downloading or seeding) · ${mounted.length} on Drive</p>
      <div class="actions">
        <button class="btn danger" id="filesDeleteBtn" disabled>${icon('trash')}<span>Delete selected</span></button>
        <span class="status" id="filesCount" aria-live="polite"></span>
      </div>
      <div class="tablewrap"><table>
        <thead><tr><th class="sel"><input type="checkbox" id="selAll" aria-label="Select all"></th><th>File</th><th>Location</th><th>Path</th><th>Size</th><th>Status</th></tr></thead>
        <tbody>${tbody}</tbody>
      </table></div>
    </section>`;
}

/** Friend Recommendations: paste box + current list. */
function renderFriendsPanel(items) {
  const rows = items
    .slice()
    .sort((a, b) => b.addedAt - a.addedAt)
    .map(it => `<li>
        <span class="grow">${esc(it.name)} <span class="dim">${esc(it.type)}${it.year ? ` · ${esc(it.year)}` : ''}</span></span>
        <button class="iconbtn frdel" data-imdb="${esc(it.imdb_id)}" data-type="${esc(it.type)}" aria-label="Remove ${esc(it.name)}">${icon('trash')}</button>
      </li>`)
    .join('');

  return `
    <section class="panel add" id="panel-friends" role="tabpanel" hidden data-nofilter>
      <p class="meta">One title, IMDb id (tt1234567) or IMDb link per line. Feeds the Friend Recommendations catalog.</p>
      <textarea id="friendRecsInput" aria-label="Titles to add" placeholder="Sacred Games&#10;tt1234567&#10;https://www.imdb.com/title/tt7366338/"></textarea>
      <div class="row">
        <button class="btn primary" id="friendRecsSubmit">${icon('plus')}<span>Add to catalog</span></button>
        <span class="status" id="friendRecsStatus" aria-live="polite"></span>
      </div>
      ${items.length ? `<ul class="list">${rows}</ul>` : '<p class="meta">Nothing added yet.</p>'}
    </section>`;
}

const SCRIPT = `
(function () {
  var tabs = [].slice.call(document.querySelectorAll('[role=tab]'));
  var panels = [].slice.call(document.querySelectorAll('.panel'));
  var filter = document.getElementById('filter');

  function applyFilter() {
    var q = filter.value.trim().toLowerCase();
    var panel = panels.filter(function (p) { return !p.hidden; })[0];
    filter.parentNode.hidden = !panel || panel.hasAttribute('data-nofilter');
    if (!panel) return;
    panel.querySelectorAll('tbody tr').forEach(function (tr) {
      if (tr.querySelector('td.none')) return;
      tr.hidden = q && tr.textContent.toLowerCase().indexOf(q) === -1;
    });
  }
  function show(id, push) {
    if (!document.getElementById(id)) id = tabs[0].dataset.target;
    tabs.forEach(function (t) {
      var on = t.dataset.target === id;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
    });
    panels.forEach(function (p) { p.hidden = p.id !== id; });
    if (push) history.replaceState(null, '', '#' + id.replace('panel-', ''));
    applyFilter();
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { show(t.dataset.target, true); });
    t.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      var n = tabs[(i + d + tabs.length) % tabs.length];
      n.focus(); show(n.dataset.target, true);
    });
  });
  filter.addEventListener('input', applyFilter);
  show('panel-' + location.hash.slice(1), false);

  // Label every cell from its column header so tables can stack as cards on phones.
  document.querySelectorAll('table').forEach(function (t) {
    var heads = [].slice.call(t.querySelectorAll('thead th')).map(function (h) { return h.textContent; });
    t.querySelectorAll('tbody tr').forEach(function (tr) {
      [].slice.call(tr.children).forEach(function (td, i) { if (heads[i]) td.setAttribute('data-label', heads[i]); });
    });
  });

  // Truncated cells get their full text on hover.
  document.querySelectorAll('td.clip').forEach(function (td) { td.title = td.textContent; });

  var rb = document.getElementById('refreshBtn');
  var rs = document.getElementById('refreshStatus');
  rb.addEventListener('click', function () {
    rb.disabled = true; rb.classList.add('is-busy'); rs.textContent = 'Refreshing catalogs…';
    fetch('/admin/refresh-catalogs', { method: 'POST' })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b, s: r.status }; }); })
      .then(function (x) {
        if (x.ok) { location.reload(); return; }
        rs.textContent = 'Refresh failed: ' + (x.b.error || x.s);
      })
      .catch(function (e) { rs.textContent = 'Refresh failed: ' + e.message; })
      .then(function () { rb.disabled = false; rb.classList.remove('is-busy'); });
  });

  var fs = document.getElementById('friendRecsSubmit');
  if (fs) {
    fs.addEventListener('click', function () {
      var input = document.getElementById('friendRecsInput');
      var st = document.getElementById('friendRecsStatus');
      var text = input.value.trim();
      if (!text) return;
      fs.disabled = true; st.textContent = 'Resolving titles…';
      fetch('/admin/friend-recs', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: text })
        .then(function (r) { return r.json().then(function (b) { if (!r.ok) throw new Error(b.error || r.status); return b; }); })
        .then(function (b) {
          st.textContent = 'Added ' + b.added.length + ', skipped ' + b.skipped.length +
            (b.skipped.length ? ' (' + b.skipped.map(function (s) { return s.line + ': ' + s.reason; }).join('; ') + ')' : '');
          if (b.added.length) { input.value = ''; setTimeout(function () { location.reload(); }, 900); }
        })
        .catch(function (e) { st.textContent = 'Failed: ' + e.message; })
        .then(function () { fs.disabled = false; });
    });
  }
  document.querySelectorAll('.frdel').forEach(function (btn) {
    btn.addEventListener('click', function () {
      btn.disabled = true;
      fetch('/admin/friend-recs/delete?imdb_id=' + encodeURIComponent(btn.dataset.imdb) + '&type=' + encodeURIComponent(btn.dataset.type), { method: 'POST' })
        .then(function () { location.reload(); })
        .catch(function () { btn.disabled = false; });
    });
  });

  var del = document.getElementById('filesDeleteBtn');
  if (del) {
    var boxes = [].slice.call(document.querySelectorAll('.filerow'));
    var all = document.getElementById('selAll');
    var cnt = document.getElementById('filesCount');
    function sync() {
      var n = boxes.filter(function (b) { return b.checked; }).length;
      del.disabled = !n;
      cnt.textContent = n ? n + ' selected' : '';
      all.checked = n > 0 && n === boxes.length;
      all.indeterminate = n > 0 && n < boxes.length;
    }
    boxes.forEach(function (b) { b.addEventListener('change', sync); });
    all.addEventListener('change', function () { boxes.forEach(function (b) { b.checked = all.checked; }); sync(); });
    del.addEventListener('click', function () {
      var chosen = boxes.filter(function (b) { return b.checked; });
      if (!chosen.length || !confirm('Delete ' + chosen.length + ' file(s)? This cannot be undone.')) return;
      del.disabled = true; cnt.textContent = 'Deleting…';
      chosen.reduce(function (p, b) {
        return p.then(function () {
          return fetch('/admin/delete-file?location=' + encodeURIComponent(b.dataset.location) + '&id=' + encodeURIComponent(b.dataset.id), { method: 'POST' }).catch(function () {});
        });
      }, Promise.resolve()).then(function () { location.reload(); });
    });
  }
})();
`;

/**
 * @param {object} buckets activityLog.readAll()'s per-type event buckets
 * @param {{enabled:boolean, active:Array, mounted:Array, capBytes?:number}} [localseedInfo]
 *   Live local-seed state (not log events) — omitted/disabled when the
 *   Drive mount isn't configured on this box.
 * @param {Array} [friendRecsItems] lib/friend_recs.js's list()
 * @param {{low:boolean, usedPct:number, freeBytes:number, totalBytes:number}|null} [disk]
 * @param {string} [version] addon version for the header
 */
function renderActivityPage(buckets, localseedInfo, friendRecsItems, disk, version) {
  const ls = localseedInfo && localseedInfo.enabled ? localseedInfo : null;

  const tabDefs = TABS.map(t => ({ id: `panel-${t.key}`, label: t.label, count: (buckets[t.key] || []).length }));
  if (ls) tabDefs.push({ id: 'panel-files', label: 'Files', count: ls.active.length + ls.mounted.length });
  tabDefs.push({ id: 'panel-friends', label: 'Friend recs', count: (friendRecsItems || []).length });

  const tabButtons = tabDefs.map((t, i) =>
    `<button class="tab" role="tab" id="tab-${t.id}" data-target="${t.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${esc(t.label)} <span class="n">${t.count}</span></button>`
  ).join('');

  const logPanels = TABS.map((tab, i) => {
    const rows = buckets[tab.key] || [];
    const thead = `<tr>${tab.cols.map(([h, cls]) => `<th class="${cls}">${esc(h)}</th>`).join('')}</tr>`;
    const tbody = rows.length
      ? rows.map(e => `<tr>${tab.row(e).map((c, j) => `<td class="${tab.cols[j][1]}">${c}</td>`).join('')}</tr>`).join('')
      : `<tr><td class="none" colspan="${tab.cols.length}">No events yet.</td></tr>`;
    return `
      <section class="panel" id="panel-${tab.key}" role="tabpanel" ${i === 0 ? '' : 'hidden'}>
        <p class="meta">Latest ${rows.length} of up to 100 events, newest first. 7-day retention.</p>
        <div class="tablewrap"><table><thead>${thead}</thead><tbody>${tbody}</tbody></table></div>
      </section>`;
  }).join('');

  const panels = logPanels + (ls ? renderFilesPanel(ls, disk) : '') + renderFriendsPanel(friendRecsItems || []);

  const diskBanner = disk && disk.low
    ? `<div class="alert" role="alert">${icon('alert', 18)}<div><strong>VPS disk ${disk.usedPct}% full</strong><br>Only ${fmtBytes(disk.freeBytes)} free of ${fmtBytes(disk.totalBytes)}. New Local downloads are disabled until space is freed — delete files in the Files tab.</div></div>`
    : '';

  const health = computeSummary(buckets).map(s => `<div><dt>${esc(s.label)}</dt><dd>${s.value}</dd></div>`).join('');

  const body = `
  <div style="display:flex;align-items:flex-start;gap:1rem;flex-wrap:wrap;margin-bottom:1rem">
    <div style="margin-right:auto"><h1>Activity</h1><p class="sub" style="margin:0">What the addon searched, fetched and downloaded.</p></div>
    <div style="display:flex;align-items:center;gap:0.75rem">
      <span class="status" id="refreshStatus" aria-live="polite"></span>
      <button class="btn" id="refreshBtn">${icon('refresh')}<span>Refresh catalogs</span></button>
    </div>
  </div>
  ${diskBanner}
  <dl class="health">${health}</dl>
  <div class="bar">
    <div class="tabs" role="tablist" aria-label="Activity sections">${tabButtons}</div>
    <label class="filter">${icon('search')}<input id="filter" type="search" placeholder="Filter rows" aria-label="Filter rows"></label>
  </div>
  ${panels}`;

  return shell({ title: 'Activity — Desi StreamHouse', active: 'activity', body, script: SCRIPT, version });
}

module.exports = { renderActivityPage };
