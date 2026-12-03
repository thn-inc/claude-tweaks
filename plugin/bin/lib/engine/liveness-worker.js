'use strict';
// The liveness worker's body (#6393): started by liveness.js's startLiveness on a worker thread, it touches the liveness file with
// its own clock every ms, whatever the main thread is blocked on.
const { workerData } = require('node:worker_threads');
const { touch } = require('./liveness');

if (workerData && typeof workerData.dir === 'string') {
  setInterval(() => { touch({ dir: workerData.dir, now: () => new Date() }); }, workerData.ms);
}
