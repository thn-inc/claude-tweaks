#!/usr/bin/env node
'use strict';

// cpu-sampling — does once-a-second process sampling see enough CPU? (#6853)
// Runs a many-short-processes load, samples descendants' CPU each second, and
// compares the sum (own CPU plus the OS's total for each process's finished
// children, maximum over samples) with the operating system's own figure from the shell's
// `times` (plugin/bin/lib/test-cost/measure.js). The live-only own-CPU figure prints beside it:
// it shows the miss of a process that starts and ends between samples, and the judged figure
// recovers it through finished-children CPU (cutime/cstime, proc_pid_rusage).
//
// Usage: node tools/lane-probes/cpu-sampling.js [--command "<cmd>"] [--processes <n>]
// Exit codes: 0 result printed, 2 usage error.

const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepare, parseTimes } = require('../../plugin/bin/lib/test-cost/measure');
const { listProcesses, descendantsOf, childTotals } = require('./proc-read');

const LOOP = 'i=0; while [ "$i" -lt 20000 ]; do i=$((i+1)); done';

function formatResult(sampledCoreS, osCoreS, liveOnlyCoreS) {
  const base = formatBase(sampledCoreS, osCoreS);
  if (liveOnlyCoreS === undefined) return base;
  const m = osCoreS ? (((osCoreS - liveOnlyCoreS) / osCoreS) * 100).toFixed(1) + '%' : 'n/a';
  return base + ' · live only ' + liveOnlyCoreS.toFixed(1) + ' core-s (missed ' + m + ')';
}

function formatBase(sampledCoreS, osCoreS) {
  const head = 'sampled ' + sampledCoreS.toFixed(1) + ' core-s · operating system ';
  if (!osCoreS) return head + 'n/a · missed n/a · verdict: fail';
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
  const totals = deps.childTotals || childTotals;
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
    let finishedMs = 0;
    let short = 0;
    let readings = 0;
    const sample = () => {
      try {
        const desc = descendantsOf(child.pid, list());
        for (const p of desc) last.set(p.pid, p.cpuMs);
        let sum = 0;
        // pids in descendantsOf order (parent first); on Linux known = this sample's own read,
        // in ascending pid order — see childTotals for the wraparound double-count risk
        const got = totals(desc.map((p) => p.pid), { known: desc });
        readings++;
        if (got.size < desc.length) short++;
        for (const v of got.values()) sum += v.cpuMs + v.childCpuMs;
        if (sum > finishedMs) finishedMs = sum;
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
    out(formatResult(finishedMs / 1000, osCoreS, sumMs / 1000) + '\n');
    if (short) err('cpu-sampling: ' + short + ' of ' + readings + ' readings came back short of the pids asked (a failed osascript call, an unreadable pid, or a process gone mid-read)\n');
    return 0;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { formatResult, run };

if (require.main === module) {
  run(process.argv.slice(2)).then((c) => { process.exitCode = c; });
}
