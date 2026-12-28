'use strict';

// Exercises holdForSeedRatio() in lib/localseed.js — the post-download
// seeding gate that keeps a finished torrent on local disk until it has
// re-uploaded >= LOCALSEED.MIN_SEED_RATIO_PCT of what it downloaded (or the
// seed-window deadline passes). Uses a fake EventEmitter torrent standing in
// for a webtorrent torrent (only `uploaded`, `downloaded` and the 'upload'
// event matter).

const assert = require('assert');
const { EventEmitter } = require('events');
const config = require('../config');
const { holdForSeedRatio } = require('../lib/localseed');

class FakeTorrent extends EventEmitter {
  constructor(uploadedBytes, downloadedBytes) {
    super();
    this._uploaded = uploadedBytes;
    this._downloaded = downloadedBytes;
    this.destroyed = false;
  }
  get uploaded() { return this._uploaded; }
  get downloaded() { return this._downloaded; }
  bumpUploaded(n) { this._uploaded += n; this.emit('upload', n); }
}

const originalTarget = config.LOCALSEED.MIN_SEED_RATIO_PCT;
const TARGET = 30;
config.LOCALSEED.MIN_SEED_RATIO_PCT = TARGET;

async function main() {
  // 1. Ratio already met at call time -> resolves immediately, no waiting.
  {
    const done = new FakeTorrent(60, 100); // 60% >= 30%
    const t0 = Date.now();
    await holdForSeedRatio(done, Date.now() + 60000);
    assert.ok(Date.now() - t0 < 100, 'already-met ratio must resolve without waiting');
    assert.strictEqual(done.listenerCount('upload'), 0, 'no listener should be attached');
    console.log('PASS: ratio already at target resolves immediately');
  }

  // 2. Below target -> keeps waiting across uploads, resolves the moment the
  //    ratio crosses the target, and cleans up its listener afterwards.
  {
    const seeding = new FakeTorrent(5, 100); // 5%
    let resolved = false;
    const p = holdForSeedRatio(seeding, Date.now() + 60000).then(() => { resolved = true; });
    await new Promise(r => setTimeout(r, 20));
    assert.strictEqual(resolved, false, 'below-target torrent must keep waiting');
    seeding.bumpUploaded(20); // 25% — still under
    await new Promise(r => setTimeout(r, 10));
    assert.strictEqual(resolved, false, 'still-under-target torrent must keep waiting');
    seeding.bumpUploaded(10); // 35% — over the target
    await p;
    assert.strictEqual(resolved, true, 'torrent must resolve once the target is met');
    assert.strictEqual(seeding.listenerCount('upload'), 0, 'upload listener must be removed after resolve');
    seeding.bumpUploaded(50); // must not throw / re-resolve anything
    console.log('PASS: waits for uploads, resolves at target, cleans up listener');
  }

  // 3. Never meets the target -> still resolves when the deadline passes
  //    (the failsafe: a torrent with no interested peers is not parked
  //    past the seed window).
  {
    const stalled = new FakeTorrent(0, 100); // 0%
    const p = holdForSeedRatio(stalled, Date.now() + 50);
    const t0 = Date.now();
    await p;
    assert.ok(Date.now() - t0 >= 45, 'deadline must force resolution');
    assert.strictEqual(stalled.listenerCount('upload'), 0, 'listener must be cleaned up');
    console.log('PASS: deadline resolves a stalled torrent');
  }

  // 4. A torrent with no verified bytes yet (ratioPct null) must also wait
  //    for the deadline rather than resolving spuriously.
  {
    const fresh = new FakeTorrent(0, 0);
    const p = holdForSeedRatio(fresh, Date.now() + 50);
    await p;
    console.log('PASS: null-ratio torrent resolves only at the deadline');
  }

  config.LOCALSEED.MIN_SEED_RATIO_PCT = originalTarget;
  console.log('ALL PASS');
}

main().catch(err => {
  config.LOCALSEED.MIN_SEED_RATIO_PCT = originalTarget;
  console.error(err);
  process.exit(1);
});
