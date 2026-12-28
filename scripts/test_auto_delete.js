'use strict';
// sweepExpired(): local leftovers older than AUTO_DELETE_DAYS are removed, fresh ones kept.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../config');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-'));
config.LOCALSEED.LOCAL_DIR = dir;
config.LOCALSEED.MOUNT_PATH = path.join(dir, 'no-mount');
config.LOCALSEED.AUTO_DELETE_DAYS = 15;

const old = path.join(dir, 'old.mkv'), fresh = path.join(dir, 'fresh.mkv'), oldDir = path.join(dir, 'oldpack');
fs.writeFileSync(old, 'x'); fs.writeFileSync(fresh, 'x'); fs.mkdirSync(oldDir);
const past = new Date(Date.now() - 16 * 86400000);
fs.utimesSync(old, past, past); fs.utimesSync(oldDir, past, past);

require('../lib/localseed').sweepExpired().then(() => {
  assert(!fs.existsSync(old), 'old file deleted');
  assert(!fs.existsSync(oldDir), 'old dir deleted');
  assert(fs.existsSync(fresh), 'fresh file kept');
  console.log('PASS: auto-delete removes 16d-old, keeps fresh');
  process.exit(0);
}).catch(e => { console.error(e); process.exit(1); });
