'use strict';
// The lane's one lock: a mkdir lock at <home>/lane.lock, fail-closed so a lock that cannot be
// taken throws instead of running fn unlocked.
const fs = require('fs');
const { withLock } = require('../file-lock');
const { lockPath } = require('./paths');

function withLaneLock(home, fn, { waitMs, env } = {}) {
  fs.mkdirSync(home, { recursive: true });
  return withLock(lockPath(home), fn, { failClosed: true, waitMs, env });
}

module.exports = { withLaneLock };
