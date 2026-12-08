#!/usr/bin/env node
'use strict';
// tools/lane-probes/shell-claim.js — #6853 prototype: which shell process runs which tool call?
//   node tools/lane-probes/shell-claim.js --session <pid> --call <id> --text <text> --log <file> --claim-dir <dir>
//   node tools/lane-probes/shell-claim.js --self-test
// Polls every 50 ms for up to 30 s for a child of --session that is a shell (sh, bash, zsh, dash) and
// whose command line contains --text, in pid order, and claims the first one it can create
// <claim-dir>/shell-<pid>.claim for with open flag 'wx' (EEXIST = claimed by another, skip). Appends
// {t, ev: 'shell-claim', callId, shellPid} to --log (shellPid null after 30 s). Any other mkdir/open
// error appends {..., shellPid: null, error: '<code>'}. --self-test spawns two identical shells and two
// claimers and prints the identical-calls answer line.
// Exit codes: 0 printed (or logged); 2 usage.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { listProcesses, childrenOf } = require('./proc-read');
const { parseLog, identicalCalls } = require('./judge');

const USAGE = 'usage: node tools/lane-probes/shell-claim.js --session <pid> --call <id> --text <text> --log <file> --claim-dir <dir> | --self-test';
const SHELLS = ['sh', 'bash', 'zsh', 'dash'];
const POLL_MS = 50;
const MAX_MS = 30000;

function isShellCommand(command) {
  const first = String(command || '').trim().split(/\s+/)[0] || '';
  return SHELLS.includes(path.basename(first));
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--self-test') o.selfTest = true;
    else if (['--session', '--call', '--text', '--log', '--claim-dir'].includes(a) && i + 1 < argv.length) o[a.slice(2)] = argv[++i];
    else return null;
  }
  return o;
}

const realDeps = {
  stdout: (s) => process.stdout.write(s + '\n'),
  stderr: (s) => process.stderr.write(s + '\n'),
  listProcesses: () => listProcesses(),
  fs,
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  maxMs: MAX_MS,
  pollMs: POLL_MS,
};

async function selfTest(d) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-claim-'));
  const log = path.join(dir, 'log.jsonl');
  const claimDir = path.join(dir, 'claims');
  const text = 'sleep 3; echo IDENTICAL';
  const shells = [0, 1].map(() => {
    const s = spawn('/bin/sh', ['-c', text], { stdio: 'ignore' });
    s.on('error', () => {});
    return s;
  });
  const t = Date.now();
  for (const id of ['self-1', 'self-2']) {
    fs.appendFileSync(log, JSON.stringify({ t, phase: 'start', ev: 'PreToolUse', id, cmd: text, agent: null }) + '\n');
  }
  const claimers = ['self-1', 'self-2'].map((id) => new Promise((resolve) => {
    const c = spawn(process.execPath, [__filename, '--session', String(process.pid), '--call', id, '--text', text, '--log', log, '--claim-dir', claimDir], { stdio: 'ignore' });
    c.on('exit', resolve);
    c.on('error', resolve);
  }));
  await Promise.all(claimers);
  for (const s of shells) { try { s.kill(); } catch (_) { /* gone */ } }
  d.stdout(identicalCalls(parseLog(fs.readFileSync(log, 'utf8'))).line);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* scratch */ }
  return 0;
}

async function run(argv, deps = {}) {
  const d = { ...realDeps, ...deps };
  const o = parseArgs(argv);
  if (!o) { d.stderr(USAGE); return 2; }
  if (o.selfTest) return selfTest(d);
  const session = Number(o.session);
  if (!Number.isInteger(session) || session <= 0 || !o.call || o.text === undefined || !o.log || !o['claim-dir']) { d.stderr(USAGE); return 2; }
  const append = (shellPid, error) => {
    const l = { t: d.now(), ev: 'shell-claim', callId: o.call, shellPid };
    if (error) l.error = error;
    try { d.fs.appendFileSync(o.log, JSON.stringify(l) + '\n'); } catch (_) { /* unwritable log: nothing to report to */ }
  };
  try { d.fs.mkdirSync(o['claim-dir'], { recursive: true }); } catch (e) { append(null, e.code || 'ERROR'); return 0; }
  const deadline = d.now() + d.maxMs;
  while (true) {
    let procs = [];
    try { procs = d.listProcesses(); } catch (_) { /* retry */ }
    const cands = childrenOf(session, procs)
      .filter((p) => isShellCommand(p.command) && p.command.includes(o.text))
      .sort((a, b) => a.pid - b.pid);
    for (const p of cands) {
      try {
        d.fs.closeSync(d.fs.openSync(path.join(o['claim-dir'], 'shell-' + p.pid + '.claim'), 'wx'));
      } catch (e) {
        if (e.code === 'EEXIST') continue;
        append(null, e.code || 'ERROR');
        return 0;
      }
      append(p.pid);
      return 0;
    }
    if (d.now() >= deadline) { append(null); return 0; }
    await d.sleep(d.pollMs);
  }
}

module.exports = { isShellCommand, run };

if (require.main === module) {
  run(process.argv.slice(2)).then((c) => { process.exitCode = c; }, () => { process.exitCode = 0; });
}
