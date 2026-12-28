'use strict';

/**
 * VPS-local torrent download/seed + Google Drive mount archive.
 *
 * Offered only for releases RD already skips (hasPasskey — see stream.js).
 * The tracker sees the user's own passkey announcing from this one VPS, the
 * same as any legitimate seedbox — unlike RD, which is a third party and
 * therefore excluded from passkey releases entirely (see .env.example).
 *
 * Downloads always land on local disk first: BitTorrent writes pieces out
 * of order as they arrive from peers, and an rclone mount cannot perform
 * that kind of random-access write against Drive without falling back to
 * caching the whole file locally anyway. Once a download is complete (no
 * longer being written), the file is moved onto the mount — a safe
 * operation, since nothing is reading a file on the mount while it is still
 * being written. See docs/superpowers/specs/2026-08-27-local-seed-design.md.
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const config = require('../config');
const { pickFileIdx, parseTorrent } = require('./bencode');
const prowlarr = require('./prowlarr');
const {
  encodePayload, decodePayload, mountFilename, shouldAdmit, selectEvictionTargets
} = require('./localseed_util');
const state = require('./localseed_state');
const activityLog = require('../activity-log');
const cache = require('../cache');

// The "VPS/Drive Downloaded" catalog (lib/localseed_catalog.js) reads this
// sidecar through a 5-minute TTL cache — fine for steady-state, but a user
// who just started or finished a local-seed download expects to see it on
// the catalog right away, not after up to 5 minutes. Every write below that
// changes what the catalog would show (new download starts, moves to the
// mount, or gets evicted) clears the cache so the next request rebuilds
// fresh instead of waiting out the TTL.
function invalidateCatalogCache() {
  cache.clear('catalog:localseed');
}

const STATE_PATH = path.join(__dirname, '..', 'data', 'localseed_meta.json');

// Must match the remote name deploy/rclone-gdrive-mount.service mounts
// (`rclone mount gdrive: /mnt/gdrive`).
const RCLONE_REMOTE = 'gdrive';

let client = null;
function getClient() {
  if (!client) {
    // Loaded lazily so a box that never enables this feature never even
    // requires the webtorrent package to resolve correctly.
    const WebTorrent = require('webtorrent');
    client = new WebTorrent();
  }
  return client;
}

/** Mount path existing on disk is the sole enable/disable switch — same
 * pattern config.REALDEBRID_TOKEN uses for the RD path. */
function mountReady() {
  try {
    return fs.statSync(config.LOCALSEED.MOUNT_PATH).isDirectory();
  } catch {
    return false;
  }
}

function isEnabled() {
  return mountReady();
}

function mountDir() {
  return path.join(config.LOCALSEED.MOUNT_PATH, config.LOCALSEED.MOUNT_SUBDIR);
}

/**
 * Sidecar state key. A season pack is one infoHash with many files — keying
 * the sidecar on infoHash alone meant playing episode 2 after episode 1 was
 * already mounted overwrote episode 1's entire entry (status flipped back
 * to 'local'), silently dropping it from the "VPS/Drive Downloaded" catalog
 * even though the file was still sitting on the mount. Same composite the
 * mount filename already uses (mountFilename in localseed_util.js), so a
 * state key is always a literal prefix of its file's name on disk — that's
 * what sweepEviction()'s startsWith matching below relies on.
 */
function stateKey(infoHash, fileIdx) {
  return `${String(infoHash).toLowerCase()}.${fileIdx}`;
}

/**
 * @param {string} infoHash
 * @param {number} fileIdx which file within the torrent — required, not
 *   optional. A season pack is one infoHash with many files; matching on
 *   infoHash alone made a mount hit for ANY episode of a show serve
 *   whichever episode happened to be mounted first, regardless of which
 *   one was actually requested (found live: browsing to episode 5 silently
 *   played episode 1's bytes).
 * @returns {string|null} absolute path on the mount if this exact file was already downloaded
 */
function findOnMount(infoHash, fileIdx) {
  const dir = mountDir();
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const prefix = `${String(infoHash).toLowerCase()}.${fileIdx}.`;
  const hit = entries.find(f => f.toLowerCase().startsWith(prefix));
  return hit ? path.join(dir, hit) : null;
}

function activeCount() {
  return getClient().torrents.length;
}

/** Currently downloading/seeding torrent for this infoHash, if any. */
function findActiveTorrent(infoHash) {
  const want = String(infoHash).toLowerCase();
  return getClient().torrents.find(t => t.infoHash.toLowerCase() === want) || null;
}

/**
 * Snapshot of one live torrent's peer-seeding counters, in the tracker-ratio
 * sense: bytes uploaded to other torrent peers (torrent.uploaded — HTTP
 * serving to the user's own player does NOT count, only wire-protocol
 * uploads to peers), plus the share of verified downloaded bytes that has
 * been re-seeded. Null when there is no live torrent, e.g. a mount serve
 * long after the seed window ended — the activity-log row then renders '—'.
 * @param {object|null} torrent webtorrent torrent object
 * @returns {null|{uploadedBytes:number, downloadedBytes:number, ratioPct:number|null}}
 */
function seedSnapshot(torrent) {
  if (!torrent) return null;
  const uploadedBytes = torrent.uploaded || 0;
  const downloadedBytes = torrent.downloaded || 0;
  return {
    uploadedBytes,
    downloadedBytes,
    ratioPct: downloadedBytes > 0 ? Math.round((uploadedBytes / downloadedBytes) * 100) : null
  };
}

/** seedSnapshot() for the active torrent matching this infoHash, if any. */
function seedSnapshotFor(infoHash) {
  return seedSnapshot(findActiveTorrent(infoHash));
}

/**
 * Flatten a snapshot into the fields the activity log stores — spreads to
 * nothing when there is no live torrent, so the log row simply lacks the
 * fields and the page renders '—' rather than inventing a zero.
 */
function seedFields(snap) {
  return snap
    ? { uploadedBytes: snap.uploadedBytes, downloadedBytes: snap.downloadedBytes, ratioPct: snap.ratioPct }
    : {};
}

/**
 * Hold a completed torrent on local disk (NO move to the mount yet) until
 * it has re-uploaded at least config.LOCALSEED.MIN_SEED_RATIO_PCT of what
 * it downloaded — tracker-ratio sense, the same counters seedSnapshot()
 * reports — or `deadline` passes, whichever comes first. Re-checks on
 * every piece the swarm pulls from us (WebTorrent's 'upload' event) plus a
 * failsafe timer at `deadline`, so a torrent with no interested peers is
 * never parked on local disk past the seed window.
 * @param {object} torrent webtorrent torrent object
 * @param {number} deadline epoch ms — hard stop (set once at download
 *   completion: completion + LOCALSEED.SEED_WINDOW_MS)
 * @returns {Promise<void>} resolves when the ratio target is met or the
 *   deadline hits, whichever comes first
 */
function holdForSeedRatio(torrent, deadline) {
  const target = config.LOCALSEED.MIN_SEED_RATIO_PCT;
  const met = () => {
    const snap = seedSnapshot(torrent);
    return (snap && snap.ratioPct != null && snap.ratioPct >= target) || Date.now() >= deadline;
  };
  return new Promise(resolve => {
    if (met()) { resolve(); return; }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      torrent.removeListener('upload', onUpload);
      clearTimeout(timer);
      resolve();
    };
    const onUpload = () => { if (met()) finish(); };
    const timer = setTimeout(onUpload, Math.max(0, deadline - Date.now()));
    torrent.on('upload', onUpload);
  });
}

/**
 * Disk health of the volume holding local downloads, for the /activity
 * banner and the Stremio warning stream. `low` mirrors what actually breaks
 * things: free space under the admission floor (new Local downloads get
 * refused), or the volume >= 90% used.
 */
function diskStatus() {
  const dir = fs.existsSync(config.LOCALSEED.LOCAL_DIR) ? config.LOCALSEED.LOCAL_DIR : path.dirname(config.LOCALSEED.LOCAL_DIR);
  const s = fs.statfsSync(dir);
  const totalBytes = s.blocks * s.bsize;
  const freeBytes = s.bavail * s.bsize;
  const usedPct = totalBytes ? Math.round((1 - freeBytes / totalBytes) * 100) : 0;
  return { totalBytes, freeBytes, usedPct, low: freeBytes < config.LOCALSEED.MIN_FREE_BYTES || usedPct >= 90 };
}

/**
 * Torrents currently downloading/seeding in the WebTorrent client, for the
 * /activity "downloading now" view. `seeders` is the tracker-reported count
 * captured once at search time (state sidecar) — not live; `peers` is
 * WebTorrent's own live connected-peer count, which is a different number
 * (connected peers, not tracker-scraped seeders) and shown alongside it
 * rather than in place of it.
 */
function listActive() {
  const meta = state.load(STATE_PATH);
  return getClient().torrents.map(t => {
    // State is keyed `${infoHash}.${fileIdx}` (see stateKey) — a torrent
    // object alone doesn't carry which file was requested, so match by
    // infoHash prefix and take the most recently touched entry for it.
    const prefix = `${t.infoHash.toLowerCase()}.`;
    const entries = Object.entries(meta).filter(([k]) => k.startsWith(prefix));
    entries.sort((a, b) => (b[1].lastPlayed || 0) - (a[1].lastPlayed || 0));
    const m = entries.length ? entries[0][1] : {};
    return {
      infoHash: t.infoHash,
      path: path.join(config.LOCALSEED.LOCAL_DIR, t.name || ''),
      title: m.releaseTitle || t.name || '(unnamed)',
      progressPct: Math.round((t.progress || 0) * 100),
      downloadedBytes: t.downloaded || 0,
      totalBytes: t.length || 0,
      downloadSpeedBps: t.downloadSpeed || 0,
      peers: t.numPeers || 0,
      seeders: m.seeders != null ? m.seeders : null
    };
  });
}

/**
 * Files currently sitting on the Google Drive mount (fully downloaded,
 * moved off local disk) — for the /activity "on disk/drive" view. Distinct
 * from listActive(): those are still downloading on local disk, these are
 * done and living on Drive.
 */
function listMounted() {
  const dir = mountDir();
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return [];
  }

  const meta = state.load(STATE_PATH);
  return entries.map(name => {
    const full = path.join(dir, name);
    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(full).size;
    } catch { /* raced with eviction — skip size, still list the entry */ }

    const infoHash = Object.keys(meta).find(h => name.toLowerCase().startsWith(String(h).toLowerCase()));
    const m = infoHash ? meta[infoHash] : {};
    return {
      file: name,
      path: full,
      sizeBytes,
      releaseTitle: m.releaseTitle || null,
      lastPlayed: m.lastPlayed || null
    };
  });
}

function freeBytesOnLocalDisk() {
  try {
    const stats = fs.statfsSync(config.LOCALSEED.LOCAL_DIR);
    return stats.bavail * stats.bsize;
  } catch {
    // LOCAL_DIR may not exist yet on first run — check its parent instead.
    const stats = fs.statfsSync(path.dirname(config.LOCALSEED.LOCAL_DIR));
    return stats.bavail * stats.bsize;
  }
}

/**
 * Serve a release over HTTP, starting/reusing a local WebTorrent download or
 * serving straight off the mount if this infoHash was already downloaded.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{infoHash:string, trackers:string[], title:string}} release
 * @param {number|null} season
 * @param {number|null} episode
 */
async function streamRelease(req, res, release, season, episode) {
  const { infoHash, trackers, title, guid, downloadUrl, seeders } = release;

  // Resolve which file within the torrent is actually wanted BEFORE
  // touching the mount or the WebTorrent client. This requires the
  // torrent's file list, which is available straight from the cached
  // .torrent file (no WebTorrent/network needed) — the same buffer
  // addTorrent() would fetch anyway, so it's passed through to avoid a
  // second read.
  const torrentBuf = await fetchTorrentBuffer({ guid, downloadUrl });
  if (!torrentBuf) {
    activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'rejected', success: false, errorMsg: 'could not obtain .torrent file' });
    res.status(502).type('text/plain').send('Local seedbox error: could not obtain .torrent file');
    return;
  }
  const parsed = parseTorrent(torrentBuf);
  const wantedIdx = pickFileIdx(parsed.files, season, episode);

  // 1. Already on the mount from a previous download of THIS SPECIFIC
  //    file — serve it directly, no torrent, no re-download. Scoped to
  //    wantedIdx, not just infoHash: a season pack is one infoHash with
  //    many files, and a mount hit for the wrong episode would silently
  //    serve the wrong content (see findOnMount's doc comment).
  const mounted = findOnMount(infoHash, wantedIdx);
  if (mounted) {
    const key = stateKey(infoHash, wantedIdx);
    const entry = state.load(STATE_PATH)[key] || {};
    state.touch(STATE_PATH, key, { lastPlayed: Date.now() });

    // A shared file streams straight from Google's servers instead of
    // being proxied through this VPS — only when GDRIVE_API_KEY is set
    // (see config.js) and this specific file was actually shared (moved
    // in before the key existed, or the share attempt failed — either
    // way, driveFileId absent just means fall back to the VPS proxy).
    if (config.LOCALSEED.GDRIVE_API_KEY && entry.driveFileId) {
      activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'serve-from-drive-direct', success: true, ...seedFields(seedSnapshotFor(infoHash)) });
      return res.redirect(302, driveMediaUrl(entry.driveFileId));
    }

    activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'serve-from-mount', success: true, ...seedFields(seedSnapshotFor(infoHash)) });
    return serveFileRange(req, res, mounted);
  }

  // 2. Already downloading — reuse it.
  let torrent = findActiveTorrent(infoHash);

  // 3. Neither: admission check, then start a fresh download.
  if (!torrent) {
    const admission = shouldAdmit(
      { activeCount: activeCount(), rssBytes: process.memoryUsage().rss, freeBytes: freeBytesOnLocalDisk() },
      {
        maxConcurrent: config.LOCALSEED.MAX_CONCURRENT,
        rssCeilingBytes: config.LOCALSEED.RSS_CEILING_BYTES,
        minFreeBytes: config.LOCALSEED.MIN_FREE_BYTES
      }
    );
    if (!admission.allow) {
      activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'rejected', success: false, errorMsg: admission.reason });
      res.status(503).type('text/plain').send(`Local seedbox busy: ${admission.reason}`);
      return;
    }

    fs.mkdirSync(config.LOCALSEED.LOCAL_DIR, { recursive: true });
    torrent = await addTorrent(torrentBuf);
    // NOTE: a season pack downloads every episode, not just the one
    // requested — WebTorrent selects every file by default, and an attempt
    // to deselect all files then select() only the wanted one (tried live)
    // did not actually restrict the download. Not fixed here; tracked as a
    // known limitation — the bandwidth cost and the longer wait before the
    // wanted file reaches the mount both still apply. What moveToMount()
    // below does clean up is the DISK cost: the unwanted sibling episodes
    // are deleted once the wanted one is safely moved, rather than sitting
    // on local disk forever (confirmed live: a single un-swept season pack
    // left 4.5GB of never-requested episodes behind on a 45GB box).
    activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'download-start', success: true, ...seedFields(seedSnapshot(torrent)) });

    torrent.once('done', () => {
      // From completion the finished file is NOT moved to the mount
      // immediately — it first has to re-upload at least
      // MIN_SEED_RATIO_PCT of what it downloaded (tracker-ratio sense), the
      // whole point of the seedbox being to give a share back to the swarm.
      // Moving the instant a download finished produced ~0% uploads
      // (observed live: 7.6 MB re-seeded of a 6.4 GB file). holdForSeedRatio()
      // keeps it seeding on local disk until that ratio is met or the seed
      // window elapses, whichever comes first; the SAME deadline also bounds
      // how long the torrent stays in the client after the move (see
      // moveToMount's removal timer), so the total lifetime is still one
      // SEED_WINDOW_MS from completion.
      const deadline = Date.now() + config.LOCALSEED.SEED_WINDOW_MS;
      const target = config.LOCALSEED.MIN_SEED_RATIO_PCT;
      const snap = seedSnapshot(torrent);
      if (!snap || snap.ratioPct == null || snap.ratioPct < target) {
        activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'seed-wait', success: true, errorMsg: `seeding to ${target}% upload before move to mount`, ...seedFields(snap) });
      }
      holdForSeedRatio(torrent, deadline).then(() => {
        if (torrent.destroyed) return; // user deleted it mid-seed — nothing left to move
        return moveToMount(torrent, infoHash, title, wantedIdx, deadline);
      }).catch(err => {
        activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'move-to-mount', success: false, errorMsg: err.message, ...seedFields(seedSnapshot(torrent)) });
      });
    });
  }

  await waitForFileSelectable(torrent);
  const file = torrent.files[wantedIdx];

  state.touch(STATE_PATH, stateKey(infoHash, wantedIdx), {
    lastPlayed: Date.now(), status: 'local', releaseTitle: title,
    seeders: seeders != null ? seeders : null
  });
  invalidateCatalogCache();
  streamTorrentFile(req, res, file);
}

/**
 * Adds a torrent to the WebTorrent client using its real .torrent file
 * bytes, not a bare magnet URI. These are private trackers with DHT/PEX
 * disabled (see stream.js's file header) — a magnet has no way to fetch
 * the info dict without them, and would hang forever waiting for metadata
 * that can never arrive. The .torrent file already embeds the full info
 * dict (infoHash, trackers, files), so handing WebTorrent that buffer
 * skips metadata exchange entirely and needs nothing else as input.
 * @param {Buffer} buf raw .torrent file bytes, already fetched by the caller
 */
async function addTorrent(buf) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; reject(new Error('WebTorrent add() timed out')); }
    }, 15000);

    getClient().add(buf, { path: config.LOCALSEED.LOCAL_DIR }, torrent => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(torrent);
    });
  });
}

/** Read the .torrent file from Prowlarr's existing disk cache (already
 * fetched during the search that produced this release); re-fetch over
 * HTTP only if the cache entry is somehow gone. */
async function fetchTorrentBuffer({ guid, downloadUrl }) {
  const cachePath = prowlarr.cachePath({ guid, downloadUrl });
  try {
    return fs.readFileSync(cachePath);
  } catch { /* not cached — fetch it */ }

  if (!downloadUrl) return null;
  try {
    const res = await fetch(downloadUrl, { signal: AbortSignal.timeout(config.PROWLARR_TIMEOUT_MS) });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

function waitForFileSelectable(torrent) {
  if (torrent.files && torrent.files.length) return Promise.resolve();
  return new Promise(resolve => torrent.once('ready', resolve));
}

/** Pipe a byte range of a WebTorrent file into the HTTP response — WebTorrent blocks the stream on pieces not yet downloaded, which naturally paces playback to download progress. */
function streamTorrentFile(req, res, file) {
  const range = req.headers.range;
  const total = file.length;
  let start = 0, end = total - 1;

  if (range) {
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    if (m) {
      start = Number(m[1]);
      end = m[2] ? Number(m[2]) : total - 1;
    }
  }

  res.status(range ? 206 : 200);
  res.set({
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    'Content-Type': 'video/mp4'
  });
  // Express's res.set stringifies an `undefined` value as the literal text
  // "undefined" rather than omitting the header — only set Content-Range at
  // all when this is actually a partial response.
  if (range) res.set('Content-Range', `bytes ${start}-${end}/${total}`);

  const stream = file.createReadStream({ start, end });
  stream.pipe(res);
  stream.on('error', () => res.end());
}

/** Serve a fully-local (mount or completed local) file by plain fs range read. */
function serveFileRange(req, res, absPath) {
  const stat = fs.statSync(absPath);
  const range = req.headers.range;
  let start = 0, end = stat.size - 1;

  if (range) {
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    if (m) {
      start = Number(m[1]);
      end = m[2] ? Number(m[2]) : stat.size - 1;
    }
  }

  res.status(range ? 206 : 200);
  res.set({
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    'Content-Type': 'video/mp4'
  });
  if (range) res.set('Content-Range', `bytes ${start}-${end}/${stat.size}`);

  const stream = fs.createReadStream(absPath, { start, end });
  stream.pipe(res);
  stream.on('error', () => res.end());
}

/**
 * Makes a mounted file "anyone with link" shareable via rclone and returns
 * its Drive file id (parsed out of the share URL rclone prints), or null on
 * any failure — a share failure is never fatal to playback, callers just
 * keep proxying that file through the VPS instead.
 * @param {string} mountRelativePath filename as it sits under mountDir(),
 *   e.g. "abc123.0.mkv"
 */
function shareOnDrive(mountRelativePath) {
  return new Promise(resolve => {
    const remotePath = `${RCLONE_REMOTE}:${config.LOCALSEED.MOUNT_SUBDIR}/${mountRelativePath}`;
    execFile('rclone', ['link', remotePath], { timeout: 30000 }, (err, stdout) => {
      if (err) { resolve(null); return; }
      const m = /[?&]id=([^&\s]+)/.exec(stdout);
      resolve(m ? m[1] : null);
    });
  });
}

/**
 * Direct media URL for a publicly-shared Drive file — Range-capable (302
 * verified live: 206 + correct Content-Range), and skips the large-file
 * virus-scan warning page a plain drive.google.com/open?id= share link
 * hits. NOT the documented googleapis.com/drive/v3/files?alt=media
 * endpoint — that one is blocked for bare-API-key auth as of 2026
 * (confirmed live: 403 API_KEY_SERVICE_BLOCKED, Google requires OAuth for
 * it now). This is drive.usercontent.google.com's own download path,
 * undocumented but currently working; Google has changed this pattern
 * before without notice, so a failure here should just fall back to the
 * VPS proxy rather than erroring the whole stream.
 */
function driveMediaUrl(fileId) {
  return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
}

/**
 * Move a completed download onto the mount. Safe: the file is done,
 * nothing reads it mid-write.
 * @param {number} wantedIdx which file to move — passed explicitly by the
 *   caller (resolved once, up front, in streamRelease) rather than read
 *   off a `torrent._wantedIdx` property set later in an async flow, which
 *   could race against a fast-completing 'done' event.
 * @param {number} [deadline] epoch ms at which the torrent must leave the
 *   client — set once at download completion by the caller
 *   (completion + LOCALSEED.SEED_WINDOW_MS). When omitted (no caller
 *   today) the torrent gets a fresh full window from the move.
 */
async function moveToMount(torrent, infoHash, title, wantedIdx, deadline) {
  if (!mountReady()) {
    activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'move-to-mount', success: false, errorMsg: 'mount not available', ...seedFields(seedSnapshot(torrent)) });
    return;
  }

  const wanted = torrent.files[wantedIdx];
  const srcPath = path.join(config.LOCALSEED.LOCAL_DIR, wanted.path);
  const destDir = mountDir();
  fs.mkdirSync(destDir, { recursive: true });
  const destPath = path.join(destDir, mountFilename(infoHash, wanted.path, wantedIdx));

  const t0 = Date.now();
  await fs.promises.copyFile(srcPath, destPath);
  await fs.promises.unlink(srcPath);

  const key = stateKey(infoHash, wantedIdx);
  state.touch(STATE_PATH, key, { size: wanted.length, lastPlayed: Date.now(), status: 'mounted', releaseTitle: title });
  invalidateCatalogCache();
  activityLog.localSeed({
    infoHash, releaseTitle: title, phase: 'move-to-mount', success: true, duration_ms: Date.now() - t0,
    ...seedFields(seedSnapshot(torrent))
  });

  // Only bother making the file publicly link-shareable if direct-from-
  // Drive streaming is actually enabled (GDRIVE_API_KEY set — see
  // config.js) — no point exposing it otherwise.
  if (config.LOCALSEED.GDRIVE_API_KEY) {
    const fileId = await shareOnDrive(path.basename(destPath));
    if (fileId) {
      state.touch(STATE_PATH, key, { driveFileId: fileId });
      activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'drive-share', success: true, ...seedFields(seedSnapshot(torrent)) });
    } else {
      activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'drive-share', success: false, errorMsg: 'rclone link failed', ...seedFields(seedSnapshot(torrent)) });
    }
  }

  // Season packs download every episode (see the NOTE above), not just the
  // one requested. The wanted file is already off local disk (unlinked
  // above); everything else in this torrent's own download folder is a
  // never-requested sibling episode that will just sit there forever
  // unless removed here — confirmed live: one un-swept pack left 4.5GB of
  // dead weight on a 45GB box. Scoped to files actually belonging to this
  // torrent (torrent.files), so it can never touch another download.
  const cleaned = [];
  for (let i = 0; i < torrent.files.length; i++) {
    if (i === wantedIdx) continue;
    const siblingPath = path.join(config.LOCALSEED.LOCAL_DIR, torrent.files[i].path);
    try {
      await fs.promises.unlink(siblingPath);
      cleaned.push(siblingPath);
    } catch { /* already gone, or never fully written — fine either way */ }
  }
  if (cleaned.length) {
    activityLog.localSeed({ infoHash, releaseTitle: title, phase: 'cleanup-siblings', success: true, errorMsg: `${cleaned.length} file(s)`, ...seedFields(seedSnapshot(torrent)) });
  }

  // Stop seeding this torrent's local copy now that it lives on the mount.
  // `deadline` (download completion + LOCALSEED.SEED_WINDOW_MS, fixed by the
  // caller when the download finished) pins when the torrent leaves the
  // client: one that met the seed-ratio target early keeps announcing for
  // the rest of its window (bonus goodwill uploads, unchanged from before
  // the ratio gate existed), while one that spent its whole window waiting
  // for the ratio is dropped right after the move.
  const delay = Math.max(0, (deadline || Date.now() + config.LOCALSEED.SEED_WINDOW_MS) - Date.now());
  setTimeout(() => {
    // Pin down the torrent's FINAL cumulative seeding totals before the
    // client drops it — uploaded keeps climbing while announcing, and once
    // the torrent is gone no later event (a mount serve, an eviction) can
    // read the counters. This event is the log's authoritative per-release
    // "how much % and MB was seeded" answer.
    const snap = seedSnapshot(torrent);
    getClient().remove(torrent.infoHash, () => {});
    activityLog.localSeed({
      infoHash, releaseTitle: title, phase: 'seed-window-end', success: true, ...seedFields(snap)
    });
  }, delay);
}

/**
 * Free/total space the Drive mount reports. statfs on the FUSE mount is
 * instant; `rclone about` returns the same numbers but took ~11s.
 * @returns {{totalBytes:number, freeBytes:number}|null}
 */
function driveStatus() {
  try {
    const s = fs.statfsSync(config.LOCALSEED.MOUNT_PATH);
    return { totalBytes: s.blocks * s.bsize, freeBytes: s.bavail * s.bsize };
  } catch {
    return null;
  }
}

/**
 * Delete anything older than LOCALSEED.AUTO_DELETE_DAYS: mounted files by
 * last-played (sidecar) else mtime, and local-disk leftovers (not an active
 * torrent) by mtime. Runs daily with sweepEviction().
 */
async function sweepExpired() {
  const days = config.LOCALSEED.AUTO_DELETE_DAYS;
  if (!(days > 0)) return;
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const meta = state.load(STATE_PATH);

  if (mountReady()) {
    let names = [];
    try { names = await fs.promises.readdir(mountDir()); } catch { /* mount hiccup — retry tomorrow */ }
    for (const name of names) {
      const full = path.join(mountDir(), name);
      try {
        const lower = name.toLowerCase();
        const key = Object.keys(meta).find(k => lower.startsWith(k.toLowerCase()));
        const last = key && meta[key].lastPlayed ? meta[key].lastPlayed : (await fs.promises.stat(full)).mtimeMs;
        if (last >= cutoff) continue;
        await fs.promises.rm(full, { recursive: true, force: true });
        if (key) state.remove(STATE_PATH, key);
        invalidateCatalogCache();
        activityLog.localSeed({ releaseTitle: name, phase: 'auto-delete', success: true, errorMsg: `drive, unused ${days}+ days` });
      } catch (err) {
        activityLog.localSeed({ releaseTitle: name, phase: 'auto-delete', success: false, errorMsg: err.message });
      }
    }
  }

  const activeNames = new Set((client ? client.torrents : []).map(t => t.name)); // no client yet = nothing active; don't spin one up just to sweep
  let local = [];
  try { local = await fs.promises.readdir(config.LOCALSEED.LOCAL_DIR); } catch { /* no local dir yet */ }
  for (const name of local) {
    if (activeNames.has(name)) continue;
    const full = path.join(config.LOCALSEED.LOCAL_DIR, name);
    try {
      if ((await fs.promises.stat(full)).mtimeMs >= cutoff) continue;
      await fs.promises.rm(full, { recursive: true, force: true });
      invalidateCatalogCache();
      activityLog.localSeed({ releaseTitle: name, phase: 'auto-delete', success: true, errorMsg: `local, unused ${days}+ days` });
    } catch (err) {
      activityLog.localSeed({ releaseTitle: name, phase: 'auto-delete', success: false, errorMsg: err.message });
    }
  }
}

/** Daily maintenance: age-based deletion first, then cap-based eviction. */
async function sweepAll() {
  await sweepExpired();
  await sweepEviction();
}

/** Daily sweep: evict oldest-played files on the mount once usage exceeds the cap. Called from addon.js on the same interval as the catalog refresh. */
async function sweepEviction() {
  if (!mountReady()) return;

  const dir = mountDir();
  let entries;
  try {
    entries = await fs.promises.readdir(dir);
  } catch {
    return;
  }

  const meta = state.load(STATE_PATH);
  const files = [];
  let usedBytes = 0;
  for (const name of entries) {
    const full = path.join(dir, name);
    let st;
    try {
      st = await fs.promises.stat(full);
    } catch {
      continue;
    }
    const infoHash = Object.keys(meta).find(h => name.toLowerCase().startsWith(h.toLowerCase()));
    const lastPlayed = infoHash && meta[infoHash] ? meta[infoHash].lastPlayed : st.mtimeMs;
    files.push({ path: full, size: st.size, lastPlayed, infoHash });
    usedBytes += st.size;
  }

  const targets = selectEvictionTargets(files, usedBytes, config.LOCALSEED.DRIVE_CAP_BYTES);
  for (const target of targets) {
    try {
      await fs.promises.unlink(target.path);
      if (target.infoHash) state.remove(STATE_PATH, target.infoHash);
      invalidateCatalogCache();
      activityLog.localSeed({ infoHash: target.infoHash, phase: 'evict', success: true, ...seedFields(seedSnapshotFor(target.infoHash)) });
    } catch (err) {
      activityLog.localSeed({ infoHash: target.infoHash, phase: 'evict', success: false, errorMsg: err.message, ...seedFields(seedSnapshotFor(target.infoHash)) });
    }
  }
}

/**
 * Cancel + wipe a still-downloading VPS torrent (from the /activity "Files"
 * delete action). Destroys the WebTorrent handle AND its on-disk pieces
 * (destroyStore), then drops every composite state entry for this infoHash
 * (a season pack can have several — same reasoning as listActive()'s prefix
 * match).
 * @param {string} infoHash
 * @returns {Promise<boolean>} true if a matching active torrent was found
 */
function deleteActive(infoHash) {
  return new Promise(resolve => {
    const t = findActiveTorrent(infoHash);
    if (!t) { resolve(false); return; }
    getClient().remove(t, { destroyStore: true }, err => {
      if (err) console.warn(`[localseed] deleteActive remove failed: ${err.message}`);
      const meta = state.load(STATE_PATH);
      const prefix = `${String(infoHash).toLowerCase()}.`;
      for (const k of Object.keys(meta)) {
        if (k.startsWith(prefix)) state.remove(STATE_PATH, k);
      }
      invalidateCatalogCache();
      resolve(true);
    });
  });
}

/**
 * Delete one file off the Google Drive mount (from the /activity "Files"
 * delete action). `fileName` is exactly what listMounted() returns as
 * `.file` — a bare basename, never a path, so it is validated as such
 * before touching the filesystem.
 * @param {string} fileName
 * @returns {boolean} true (idempotent — already-gone is not an error)
 */
function deleteMounted(fileName) {
  if (!fileName || /[\\/]/.test(fileName) || fileName.includes('..')) {
    throw new Error(`invalid mounted file name: ${fileName}`);
  }
  const full = path.join(mountDir(), fileName);
  try {
    fs.unlinkSync(full);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const meta = state.load(STATE_PATH);
  const lower = fileName.toLowerCase();
  for (const k of Object.keys(meta)) {
    if (lower.startsWith(k.toLowerCase())) state.remove(STATE_PATH, k);
  }
  invalidateCatalogCache();
  return true;
}

module.exports = {
  isEnabled, mountReady, findOnMount, streamRelease, sweepEviction, sweepAll, sweepExpired, driveStatus,
  encodePayload, decodePayload, listActive, listMounted,
  deleteActive, deleteMounted, seedSnapshot, seedSnapshotFor, holdForSeedRatio, diskStatus
};
