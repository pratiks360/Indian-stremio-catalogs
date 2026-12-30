'use strict';

/** 06:00 IST is 00:30 UTC (India has no daylight saving). */
function msUntilNextRefresh(now = Date.now()) {
  const next = new Date(now);
  next.setUTCHours(0, 30, 0, 0);
  if (next.getTime() <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now;
}

module.exports = { msUntilNextRefresh };
