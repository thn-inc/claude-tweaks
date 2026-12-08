#!/usr/bin/env node
'use strict';

// cpu-sampling — does once-a-second process sampling see enough CPU? (#6853)
// Runs a many-short-processes load, samples descendants' CPU each second, and
// compares the sum with the operating system's own figure from the shell's
// `times` (plugin/bin/lib/test-cost/measure.js). The miss of a process that
// starts and ends between samples is the measurement; it is not corrected.
//
// Usage: node tools/lane-probes/cpu-sampling.js [--command "<cmd>"] [--processes <n>]
// Exit codes: 0 result printed, 2 usage error.

const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepare, parseTimes } = require('../../plugin/bin/lib/test-cost/measure');
const { listProcesses, descendantsOf } = require('./proc-read');

const LOOP = 'i=0; while [ "$i" -lt 20000 ]; do i=$((i+1)); done';

function formatResult(sampledCoreS, osCoreS) {
  const head = 'sampled ' + sampledCoreS.toFixed(1) + ' core-s · operating system ';
  if (!osCoreS) return 'sampled ' + sampledCoreS.toFixed(1) + ' core-s · operating system n/a · missed n/a · verdict: fail';
  const missed = ((osCoreS - sampledCoreS) / osCoreS) * 100;
  const verdict = Number(missed.toFixed(1)) <= 20.0 ? 'pass' : 'fail';
  return head + osCoreS.toFixed(1) + ' core-s · missed ' + missed.toFixed(1) + '% · verdict: ' + verdict;
}

function parseArgs(argv) {
  const o = { command: null, processes: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--command' && i + 1 < argv.length) o.command = argv[++i];
    else if (a === '--processes' && i + 1 < argv.length) {
      const v = argv[++i];
      if (!/^[1-9]\d*$/.test(v)) return null;
      o.processes = Number(v);
    } else return null;
  }
  if (o.command !== null && o.processes !== null) return null;
  return o;
}

async function run(argv, deps = {}) {
  const out = deps.out || ((s) => process.stdout.write(s));
  const err = deps.err || ((s) => process.stderr.write(s));
  const list = deps.listProcesses || listProcesses;
  const spawn = deps.spawn || cp.spawn;
  const prep = deps.prepare || prepare;
  const intervalMs = deps.intervalMs || 1000;
  const opts = parseArgs(argv);
  if (!opts) {
    err('usage: cpu-sampling.js [--command "<cmd>"] [--processes <n>]\n');
    return 2;
  }
  const command = opts.command !== null ? opts.command
    : 'seq 1 ' + (opts.processes || 2000) + " | xargs -P 8 -n 1 /bin/sh -c '" + LOOP + "' _";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpu-sampling-'));
  const timesFile = path.join(dir, 'times');
  try {
    const prepared = prep(command, { timesFile });
    if (prepared.unavailable) {
      err('cpu-sampling: ' + prepared.unavailable + '\n');
      out(formatResult(0, null) + '\n');
      return 0;
    }
    const child = spawn('/bin/sh', ['-c', prepared.command], { stdio: 'ignore' });
    const last = new Map();
    const sample = () => {
      try {
        for (const p of descendantsOf(child.pid, list())) last.set(p.pid, p.cpuMs);
      } catch (_e) { /* one failed sample is a miss, not a stop */ }
    };
    let done = false;
    const closed = new Promise((resolve) => {
      child.on('close', () => { done = true; resolve(); });
      child.on('error', () => { done = true; resolve(); });
    });
    while (!done) {
      sample();
      let timer;
      await Promise.race([closed, new Promise((r) => { timer = setTimeout(r, intervalMs); })]);
      clearTimeout(timer);
    }
    let sumMs = 0;
    for (const v of last.values()) sumMs += v;
    let osCoreS = null;
    try {
      const t = parseTimes(fs.readFileSync(timesFile, 'utf8'));
      if (t) osCoreS = (t.cpuUserMs + t.cpuSystemMs) / 1000;
    } catch (_e) { /* no figure */ }
    out(formatResult(sumMs / 1000, osCoreS) + '\n');
    return 0;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { formatResult, run };

if (require.main === module) {
  run(process.argv.slice(2)).then((c) => { process.exitCode = c; });
}
