'use strict';

/**
 * What the viewer opened: one entry per title whose stream list Stremio asked
 * for. The closest thing to "watched" the addon can see — Stremio's own library
 * is behind the user's account. Seeds suggest_catalog.js.
 */

const fs = require('fs');
const path = require('path');

const STORE = path.join(__dirname, '..', 'data', 'watch_history.json');
const MAX = 200;

function list(file = STORE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
}

/** Newest first, one entry per title. Never throws: it sits on the stream path. */
function record(imdbId, type, file = STORE) {
  if (!/^tt\d+$/.test(imdbId)) return;
  try {
    const rest = list(file).filter(e => e.imdbId !== imdbId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([{ imdbId, type, at: Date.now() }, ...rest].slice(0, MAX)));
  } catch (err) {
    console.warn(`[history] ${err.message}`);
  }
}

module.exports = { list, record };
