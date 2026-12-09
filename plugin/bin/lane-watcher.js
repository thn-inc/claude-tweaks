'use strict';
// The machine lane's watcher entry (order #6857): a detached process the Bash hook starts through
// startWatcher, not a command a person types. The hook writes the call's spec to a file and spawns
// `node lane-watcher.js <spec-path>`; run reads the spec, deletes the file, then follows the call
// through lib/lane/watcher.js's watch. It always exits 0 and prints nothing: nobody reads its output.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const { ensureOwnDir, isPidAlive } = require('./lib/suite-slot');
const { laneHome, laneTmp, TMP_VAR } = require('./lib/lane/paths');
const { newEntryId, writeEntry, readEntries, updateEntry, takeForRemoval } = require('./lib/lane/entries');
const { appendLine } = require('./lib/lane/log');
const { recordMeasurement } = require('./lib/lane/table');
const { watch } = require('./lib/lane/watcher');
const { listProcesses, readCpuTotals } = require('./lib/lane/proc-read');
const { coreCount } = require('./lib/core-count');

const SPEC_DIR = 'watcher-specs';
const SPEC_NAME = /^\d+-\d+-[0-9a-f]+\.json$/;
const SPEC_KEEP_MS = 60 * 60 * 1000;

// The watch deps, built from the real process, os and modules.
function watchDeps() {
  return {
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    pid: process.pid,
    home: laneHome(process.env, os.homedir()),
    tmp: laneTmp(process.env, os.tmpdir()),
    hostname: os.hostname(),
    cores: coreCount(),
    cpus: () => os.cpus(),
    listProcesses: () => listProcesses(),
    readCpuTotals: (pids) => readCpuTotals(pids),
    isAlive: isPidAlive,
    onSignal: (signal, handler) => { process.on(signal, handler); return () => process.off(signal, handler); },
    writeEntry, readEntries, updateEntry, takeForRemoval, newEntryId, appendLine, recordMeasurement,
    fsImpl: fs,
  };
}

const realDeps = {
  readFile: (p) => fs.readFileSync(p, 'utf8'),
  unlink: (p) => fs.unlinkSync(p),
  watch,
  watchDeps,
};

// Never writes to stdout or stderr; a spec it cannot use is left as it is and the exit is still 0.
async function run(argv, deps) {
  const specPath = argv[0];
  if (!specPath) return 0;
  let spec;
  try {
    spec = JSON.parse(deps.readFile(specPath));
  } catch {
    return 0;
  }
  if (!spec || typeof spec !== 'object' || spec.v !== 1) return 0;
  // The fields watch reads before its own failure handling: a spec without them is malformed too.
  if (!Array.isArray(spec.commands) || typeof spec.callText !== 'string'
    || !Number.isInteger(spec.sessionPid) || spec.sessionPid <= 0) return 0;
  try { deps.unlink(specPath); } catch { /* the watcher still runs; a leftover file is pruned by a later startWatcher */ }
  try {
    await deps.watch({ spec, deps: deps.watchDeps() });
  } catch { /* a watcher that fails is not retried */ }
  return 0;
}

const startDeps = {
  env: process.env,
  tmpdir: () => os.tmpdir(),
  now: () => Date.now(),
  pid: process.pid,
  randomHex: () => crypto.randomBytes(4).toString('hex'),
  ensureOwnDir,
  writeFile: (p, text) => fs.writeFileSync(p, text, { mode: 0o600 }),
  unlink: (p) => fs.unlinkSync(p),
  listDir: (dir) => fs.readdirSync(dir),
  mtimeMs: (p) => fs.lstatSync(p).mtimeMs,
  spawn: cp.spawn,
  execPath: process.execPath,
  script: path.join(__dirname, 'lane-watcher.js'),
};

// Spec files older than SPEC_KEEP_MS are leftovers (run deletes its spec at once): remove them.
// Every error is ignored.
function pruneSpecs(dir, d) {
  let names;
  try { names = d.listDir(dir); } catch { return; }
  for (const name of names) {
    if (!SPEC_NAME.test(name)) continue;
    const file = path.join(dir, name);
    try {
      if (d.now() - d.mtimeMs(file) > SPEC_KEEP_MS) d.unlink(file);
    } catch { /* gone, or not ours to remove */ }
  }
}

// Writes the spec file and spawns the detached watcher. Synchronous; never throws.
function startWatcher(spec, overrides = {}) {
  const d = { ...startDeps, ...overrides };
  let specPath = null;
  try {
    const dir = path.join(laneTmp(d.env, d.tmpdir()), SPEC_DIR);
    d.ensureOwnDir(dir, TMP_VAR);
    pruneSpecs(dir, d);
    specPath = path.join(dir, `${d.now()}-${d.pid}-${d.randomHex()}.json`);
    d.writeFile(specPath, JSON.stringify(spec));
    const child = d.spawn(d.execPath, [d.script, specPath], { detached: true, stdio: 'ignore', windowsHide: true, env: d.env });
    child.on('error', () => { /* an asynchronous spawn failure degrades to no watcher */ });
    child.unref();
    if (!child.pid) throw Object.assign(new Error('no pid'), { code: 'spawn-failed' });
    return { started: true, pid: child.pid };
  } catch (err) {
    if (specPath) { try { d.unlink(specPath); } catch { /* not written, or already gone */ } }
    return { started: false, reason: (err && err.code) || 'spawn-failed' };
  }
}

module.exports = { run, realDeps, startWatcher, startDeps };

if (require.main === module) run(process.argv.slice(2), realDeps).then((code) => { process.exitCode = code; });
