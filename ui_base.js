'use strict';

/**
 * Shared look for the server-rendered admin pages (/activity, /runlog).
 * Operate surface: a night-time ops console for one person's media server —
 * system sans, one teal accent reserved for the active tab / primary action /
 * focus, semantic green/amber/red for state only. Dark by default via
 * prefers-color-scheme, with a matching light theme.
 */

function esc(s) {
  if (s == null) return '';
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const ICONS = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  alert: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  refresh: '<path d="M19.5 11A7.5 7.5 0 1 0 17.3 16.3"/><path d="M19.5 4.5V11H13"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12.5h10L18 7M9 7V4h6v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'
};

function icon(name, size = 16) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

const CSS = `
:root {
  color-scheme: dark light;
  --bg: oklch(0.17 0.012 255);
  --surface: oklch(0.21 0.013 255);
  --raised: oklch(0.255 0.014 255);
  --line: oklch(0.32 0.013 255);
  --text: oklch(0.94 0.008 255);
  --muted: oklch(0.72 0.015 255);
  --accent: oklch(0.79 0.12 190);
  --accent-ink: oklch(0.18 0.03 190);
  --ok: oklch(0.78 0.15 152);
  --bad: oklch(0.72 0.17 25);
  --warn: oklch(0.82 0.14 82);
  --ok-bg: oklch(0.78 0.15 152 / 0.14);
  --bad-bg: oklch(0.72 0.17 25 / 0.16);
  --vps: oklch(0.78 0.11 245);
  --vps-bg: oklch(0.78 0.11 245 / 0.16);
  --ease: cubic-bezier(0.22, 1, 0.36, 1);
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: oklch(0.975 0.004 255);
    --surface: oklch(1 0 0);
    --raised: oklch(0.955 0.006 255);
    --line: oklch(0.88 0.008 255);
    --text: oklch(0.22 0.02 255);
    --muted: oklch(0.46 0.02 255);
    --accent: oklch(0.5 0.12 200);
    --accent-ink: oklch(0.99 0 0);
    --ok: oklch(0.45 0.13 152);
    --bad: oklch(0.5 0.19 25);
    --warn: oklch(0.5 0.12 70);
    --ok-bg: oklch(0.45 0.13 152 / 0.1);
    --bad-bg: oklch(0.5 0.19 25 / 0.1);
    --vps: oklch(0.45 0.14 250);
    --vps-bg: oklch(0.45 0.14 250 / 0.1);
  }
}
* { box-sizing: border-box; }
html { scrollbar-color: var(--line) transparent; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; font-variant-numeric: tabular-nums; }
::selection { background: var(--accent); color: var(--accent-ink); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
a { color: var(--accent); text-underline-offset: 3px; }
.ic { flex: none; vertical-align: -3px; }
.wrap { max-width: 1280px; margin: 0 auto; padding: 0 1.25rem; }

.top { border-bottom: 1px solid var(--line); background: var(--surface); }
.top .wrap { display: flex; align-items: center; gap: 1.5rem; min-height: 3.5rem; flex-wrap: wrap; padding-block: 0.5rem; }
.brand { font-weight: 650; font-size: 1rem; letter-spacing: -0.01em; margin-right: auto; }
.brand small { color: var(--muted); font-weight: 450; margin-left: 0.5rem; }
.nav { display: flex; gap: 0.25rem; }
.nav a { color: var(--muted); text-decoration: none; padding: 0.4rem 0.75rem; border-radius: 6px; transition: background 150ms var(--ease), color 150ms var(--ease); }
.nav a:hover { background: var(--raised); color: var(--text); }
.nav a[aria-current="page"] { color: var(--text); background: var(--raised); }

main.wrap { padding-block: 1.25rem 4rem; }
h1 { font-size: 1.25rem; margin: 0 0 0.25rem; letter-spacing: -0.01em; }
h2 { font-size: 1rem; margin: 0 0 0.25rem; }
.sub { color: var(--muted); margin: 0 0 1rem; max-width: 70ch; }

.btn { display: inline-flex; align-items: center; gap: 0.45rem; min-height: 2.25rem; padding: 0 0.85rem; font: inherit; font-weight: 550; color: var(--text); background: var(--raised); border: 1px solid var(--line); border-radius: 6px; cursor: pointer; transition: background 150ms var(--ease), border-color 150ms var(--ease), opacity 150ms var(--ease); }
.btn:hover:not(:disabled) { border-color: var(--muted); }
.btn:active:not(:disabled) { background: var(--line); }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
.btn.primary { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
.btn.danger { color: var(--bad); }
.btn.danger:hover:not(:disabled) { background: var(--bad-bg); border-color: var(--bad); }
.btn.is-busy .ic { animation: spin 900ms linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.status { color: var(--muted); font-size: 13px; }

.alert { display: flex; gap: 0.75rem; align-items: flex-start; padding: 0.75rem 1rem; margin-bottom: 1rem; border: 1px solid var(--bad); background: var(--bad-bg); color: var(--text); border-radius: 8px; }
.alert .ic { color: var(--bad); margin-top: 2px; }
.alert strong { color: var(--bad); }

.health { display: grid; grid-template-columns: repeat(auto-fit, minmax(7.25rem, 1fr)); gap: 0.75rem 1.5rem; margin: 0 0 1.25rem; padding: 0.75rem 1rem; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
.health dt { color: var(--muted); font-size: 12px; }
.health dd { margin: 0; font-size: 15px; font-weight: 600; }

.bar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 0.75rem; background: var(--bg); border-bottom: 1px solid var(--line); margin: 0 -1.25rem 1rem; padding: 0.5rem 1.25rem; }
.tabs { display: flex; gap: 0.25rem; overflow-x: auto; flex: 1; scrollbar-width: none; }
.tabs::-webkit-scrollbar { display: none; }
.tab { flex: none; display: inline-flex; gap: 0.45rem; align-items: center; min-height: 2.25rem; padding: 0 0.75rem; font: inherit; color: var(--muted); background: none; border: 0; border-radius: 6px; cursor: pointer; transition: background 150ms var(--ease), color 150ms var(--ease); }
.tab:hover { color: var(--text); background: var(--raised); }
.tab[aria-selected="true"] { color: var(--accent-ink); background: var(--accent); font-weight: 600; }
.tab .n { font-size: 12px; opacity: 0.75; }
.filter { position: relative; flex: none; }
.filter .ic { position: absolute; left: 0.6rem; top: 0.6rem; color: var(--muted); pointer-events: none; }
.filter input { width: 13rem; min-height: 2.25rem; padding: 0 0.6rem 0 2rem; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--line); border-radius: 6px; }
.filter input::placeholder { color: var(--muted); }

.panel[hidden] { display: none; }
.meta { color: var(--muted); margin: 0 0 0.75rem; }
.tablewrap { overflow-x: auto; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 0.55rem 0.85rem; border-bottom: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-weight: 550; font-size: 12px; white-space: nowrap; background: var(--surface); }
tbody tr:last-child td { border-bottom: 0; }
tbody tr { transition: background 150ms var(--ease); }
tbody tr:hover { background: var(--raised); }
td.clip { max-width: 38ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
td.nowrap, th.nowrap { white-space: nowrap; }
td.mono { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 12px; color: var(--muted); }
td.none { color: var(--muted); text-align: center; padding: 2rem 1rem; }
td.sel, th.sel { width: 2.5rem; padding-right: 0; }
input[type=checkbox] { accent-color: var(--accent); width: 1rem; height: 1rem; }
.yes, .no { display: inline-flex; align-items: center; gap: 0.3rem; font-weight: 550; }
.yes { color: var(--ok); }
.no { color: var(--bad); }
.chip { display: inline-block; padding: 0.05rem 0.5rem; border-radius: 999px; font-size: 12px; font-weight: 600; }
.chip.vps { color: var(--vps); background: var(--vps-bg); }
.chip.gdrive { color: var(--ok); background: var(--ok-bg); }
.progress { display: inline-block; width: 4.5rem; height: 0.4rem; margin-right: 0.5rem; vertical-align: middle; background: var(--line); border-radius: 999px; overflow: hidden; }
.progress i { display: block; height: 100%; background: var(--accent); }
.actions { display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.75rem; min-height: 2.25rem; }

.add textarea { width: 100%; max-width: 46rem; min-height: 6.5rem; padding: 0.6rem 0.75rem; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--line); border-radius: 6px; resize: vertical; }
.add textarea::placeholder { color: var(--muted); }
.add .row { display: flex; align-items: center; gap: 0.75rem; margin: 0.6rem 0 1rem; }
.list { list-style: none; margin: 0; padding: 0; max-width: 46rem; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
.list li { display: flex; align-items: center; gap: 0.75rem; padding: 0.55rem 0.85rem; border-bottom: 1px solid var(--line); }
.list li:last-child { border-bottom: 0; }
.list .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dim { color: var(--muted); font-weight: 400; }
.iconbtn { display: inline-grid; place-items: center; width: 2rem; height: 2rem; color: var(--muted); background: none; border: 0; border-radius: 6px; cursor: pointer; }
.iconbtn:hover { color: var(--bad); background: var(--bad-bg); }

.group { margin-bottom: 2rem; }
.group > h2 { padding-bottom: 0.4rem; border-bottom: 1px solid var(--line); margin-bottom: 0.9rem; }
.cat { display: grid; grid-template-columns: 15rem 1fr; gap: 0.5rem 1.5rem; padding: 0.75rem 0; border-bottom: 1px solid var(--line); }
.cat:last-child { border-bottom: 0; }
.cat h3 { font-size: 14px; margin: 0; }
.cat .when { color: var(--muted); font-size: 12px; }
.cat ul { margin: 0; padding: 0; list-style: none; columns: 2 18rem; column-gap: 2rem; }
.cat li { padding: 0.1rem 0; break-inside: avoid; }
.cat li .meta { margin: 0 0 0 0.4rem; font-size: 12px; }
.cat .none { color: var(--muted); }

@media (max-width: 720px) {
  .wrap { padding: 0 0.85rem; }
  .bar { margin: 0 -0.85rem 1rem; padding: 0.5rem 0.85rem; flex-wrap: wrap; }
  .filter { order: 3; flex: 1 0 100%; }
  .filter input { width: 100%; }
  .cat { grid-template-columns: 1fr; }
  .nav { order: 3; width: 100%; }
}
.posters { list-style: none; margin: 0; padding: 0 0 0.5rem; display: flex; gap: 0.85rem; overflow-x: auto; scroll-snap-type: x proximity; }
.posters li { flex: none; width: 120px; scroll-snap-align: start; }
.posters a { display: flex; flex-direction: column; gap: 0.15rem; color: var(--text); text-decoration: none; }
.posters img, .noposter { display: block; width: 120px; height: 180px; object-fit: cover; border-radius: 6px; border: 1px solid var(--line); background: var(--raised); margin-bottom: 0.25rem; }
.posters a:hover img { border-color: var(--accent); }
.ptitle { font-size: 13px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.posters .dim { font-size: 12px; }

[hidden] { display: none !important; }
@media (max-width: 720px) {
  body { font-size: 15px; }
  h1 { font-size: 1.15rem; }
  .brand { font-size: 0.95rem; }
  .health { grid-template-columns: repeat(2, 1fr); }
  .btn, .tab { min-height: 2.75rem; }
  .filter input { min-height: 2.75rem; font-size: 16px; }
  .filter .ic { top: 0.85rem; }
  .add textarea { font-size: 16px; }
  .iconbtn { width: 2.75rem; height: 2.75rem; }
  input[type=checkbox] { width: 1.35rem; height: 1.35rem; }
  .actions, .add .row { flex-wrap: wrap; }
  .tablewrap { overflow: visible; background: none; border: 0; }
  table, tbody, tr, td { display: block; }
  thead { display: none; }
  tbody tr { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; margin-bottom: 0.6rem; padding: 0.35rem 0.85rem; }
  tbody tr:hover { background: var(--surface); }
  td { display: flex; justify-content: space-between; gap: 1rem; padding: 0.3rem 0; border: 0; max-width: none; text-align: right; white-space: normal; overflow: visible; word-break: break-word; }
  td::before { content: attr(data-label); flex: none; color: var(--muted); font-size: 12px; text-align: left; padding-top: 2px; }
  td.mono::before { font-family: system-ui, sans-serif; }
  td.sel { justify-content: flex-start; width: auto; }
  td.sel::before, td.none::before { display: none; }
  td.none { display: block; text-align: center; }
  td.clip, td.nowrap { white-space: normal; max-width: none; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
`;

/**
 * @param {{title:string, active:'activity'|'runlog', body:string, script?:string, version?:string}} opts
 */
function shell({ title, active, body, script = '', version = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${CSS}</style>
</head>
<body>
<header class="top"><div class="wrap">
  <div class="brand">Desi StreamHouse${version ? `<small>v${esc(version)}</small>` : ''}</div>
  <nav class="nav" aria-label="Pages">
    <a href="/activity"${active === 'activity' ? ' aria-current="page"' : ''}>Activity</a>
    <a href="/catalogs"${active === 'catalogs' ? ' aria-current="page"' : ''}>Catalogs</a>
    <a href="/runlog"${active === 'runlog' ? ' aria-current="page"' : ''}>Run log</a>
  </nav>
</div></header>
<main class="wrap">
${body}
</main>
<script>
// Render every <time datetime> in the viewer's own timezone, with age.
(function () {
  function ago(ms) {
    var m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + 'm ago';
    var h = Math.round(m / 60);
    return h < 24 ? h + 'h ago' : Math.round(h / 24) + 'd ago';
  }
  document.querySelectorAll('time[datetime]').forEach(function (t) {
    var d = new Date(t.getAttribute('datetime'));
    if (isNaN(d)) return;
    t.title = d.toLocaleString();
    t.textContent = d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' · ' + ago(d.getTime());
  });
})();
${script}
</script>
</body>
</html>`;
}

module.exports = { esc, icon, shell };
