'use strict';
// The lane watcher against one real shell on macOS (#6857, AC 13): a stand-in session spawns a real
// /bin/sh, the detached watcher startWatcher launches follows it with the real ps and proc_pid_rusage
// reads, and the log gets its one done line. These need those macOS reads, so they live in a
// *.macos.test.js file that `node tools/run-tests.js --macos` runs and every other run leaves out.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin');
const { startWatcher } = require(path.join(LIB, 'lane-watcher'));
const { commandsOf } = require(path.join(LIB, 'lib', 'lane', 'names'));
const { readLines } = require(path.join(LIB, 'lib', 'lane', 'log'));
const { readEntries } = require(path.join(LIB, 'lib', 'lane', 'entries'));
const { entriesDir } = require(path.join(LIB, 'lib', 'lane', 'paths'));

const DARWIN = { skip: process.platform !== 'darwin' && "the watcher's real reads are macOS here", timeout: 30000 };
const WAIT_AFTER_END_MS = 10000;
const POLL_MS = 200;

const dirs = [];
const pids = [];
test.after(() => {
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch (_e) { /* gone */ } }
  dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
});

const BURN = (ms) => '"' + process.execPath + '" -e "const e=Date.now()+' + ms + ';while(Date.now()<e){}"';
// A stand-in session: waits 300 ms, spawns /bin/sh -c <text>, prints "ended" when the shell ends and
// exits 3 s later.
const STAND_IN = [
  "const { spawn } = require('node:child_process');",
  'setTimeout(() => {',
  "  const sh = spawn('/bin/sh', ['-c', process.argv[1]], { stdio: 'ignore', windowsHide: true });",
  "  sh.on('exit', () => { process.stdout.write('ended\\n'); setTimeout(() => process.exit(0), 3000); });",
  '}, 300);',
].join('\n');

async function followed(text) {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lane-watcher-macos-')));
  dirs.push(tmp);
  const env = { ...process.env, CT_LANE_HOME: path.join(tmp, 'home'), CT_LANE_TMP: path.join(tmp, 'tmp') };
  const session = spawn(process.execPath, ['-e', STAND_IN, text], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  pids.push(session.pid);
  const shellEnded = new Promise((resolve, reject) => {
    session.stdout.once('data', resolve);
    session.once('exit', () => reject(new Error('the stand-in session exited before its shell ended')));
  });
  const exited = new Promise((resolve) => session.once('exit', resolve));
  const cwd = tmp;
  const spec = {
    v: 1, sessionPid: session.pid, callText: text, mode: 'recording', entryId: null, weight: 1, waitedMs: 0,
    startedWithoutRoom: false, askedAt: new Date().toISOString(),
    commands: commandsOf(text, { cwd, worktreeRoot: cwd }).map((c) => ({ ...c, state: 'heavy' })),
    repositoryKey: tmp, repository: 'lane-watcher-macos', worktree: 'main', asker: 'main', agentId: null,
    callId: 't', sessionId: 't', cwd,
  };
  const started = startWatcher(spec, { env });
  assert.strictEqual(started.started, true);
  if (started.pid) pids.push(started.pid);
  await shellEnded;
  const lines = () => readLines(env.CT_LANE_HOME, { from: '1970-01-01', to: '9999-12-31' }).filter((l) => l.event === 'run');
  for (let i = 0; i < WAIT_AFTER_END_MS / POLL_MS && lines().length === 0; i++) await new Promise((r) => setTimeout(r, POLL_MS));
  const got = lines();
  await exited;
  return { got, entries: readEntries(entriesDir(env.CT_LANE_TMP)) };
}

test('AC13.1: one shell burning about 2 s of CPU gets one done line', DARWIN, async (t) => {
  const { got, entries } = await followed(BURN(3200) + '; sleep 2; true');
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].ended, 'done');
  assert.ok(got[0].cpuMs >= 1500, 'cpuMs ' + got[0].cpuMs);
  t.diagnostic('cpuMs ' + got[0].cpuMs);
  assert.deepStrictEqual(entries, []);
});

test('AC13.2: two commands of short processes are counted through finished-children CPU', DARWIN, async (t) => {
  const loop = 'for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do ' + BURN(30) + '; done';
  const { got } = await followed(loop + '; ' + loop + '; true');
  assert.strictEqual(got.length, 1);
  assert.ok(got[0].cpuMs >= 1500, 'cpuMs ' + got[0].cpuMs);
  t.diagnostic('cpuMs ' + got[0].cpuMs);
});
