'use strict';
// lane-watcher.js (#6857): the detached entry and startWatcher.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runCli, spawnCli } = require('../../helpers/run-cli');
const { scratchDir } = require('../../helpers/tmp-dir');

const CLI = path.resolve(__dirname, '..', '..', '..', 'plugin', 'bin', 'lane-watcher.js');
const SPEC = { v: 1, callId: 'c1', callText: 'npm test', sessionPid: 100, commands: [] };
const MARKER = 'CALLTEXT-MARKER-9f3a';

function specFile(text) {
  const dir = scratchDir('lane-watcher-entry-');
  const file = path.join(dir, 'spec.json');
  if (text !== undefined) fs.writeFileSync(file, text);
  return { dir, file };
}

test('AC11.1, AC11.4: run reads the spec, deletes it, then runs the watcher', async () => {
  const { file } = specFile(JSON.stringify(SPEC));
  const calls = [];
  const watch = async (arg) => { calls.push({ gone: !fs.existsSync(file), spec: arg.spec, deps: arg.deps }); };
  const r = await runCli(CLI, [file], { deps: { watch, watchDeps: () => ({ fake: true }) } });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].gone, true);
  assert.deepEqual(calls[0].spec, SPEC);
  assert.deepEqual(calls[0].deps, { fake: true });
});

test('AC11.2: a malformed or missing spec exits 0 having changed nothing', async () => {
  let watched = 0;
  const deps = { watch: async () => { watched += 1; }, watchDeps: () => ({}) };
  for (const text of ['{not json', JSON.stringify({ v: 2 }), 'null']) {
    const { file } = specFile(text);
    const r = await runCli(CLI, [file], { deps });
    assert.equal(r.code, 0);
    assert.equal(r.stdout + r.stderr, '');
    assert.equal(fs.readFileSync(file, 'utf8'), text);
  }
  assert.equal((await runCli(CLI, [], { deps })).code, 0);
  const { dir } = specFile();
  assert.equal((await runCli(CLI, [path.join(dir, 'missing.json')], { deps })).code, 0);
  assert.equal(watched, 0);
});

test('AC11.2: a v1 spec with no commands array exits 0, leaves the spec file and never watches', async () => {
  let watched = 0;
  const deps = { watch: async () => { watched += 1; }, watchDeps: () => ({}) };
  const { commands, ...noCommands } = SPEC;
  assert.deepEqual(commands, []);
  const text = JSON.stringify(noCommands);
  const { file } = specFile(text);
  const r = await runCli(CLI, [file], { deps });
  assert.equal(r.code, 0);
  assert.equal(r.stdout + r.stderr, '');
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  assert.equal(watched, 0);
});

test('AC11.3: run and startWatcher are exported and the script entry exits 0 silently', () => {
  const mod = require(CLI);
  assert.equal(typeof mod.run, 'function');
  assert.equal(typeof mod.startWatcher, 'function');
  const { dir } = specFile();
  const r = spawnCli(CLI, [path.join(dir, 'missing.json')]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout + r.stderr, '');
});

test('AC11.5: a watcher that throws after the delete is not retried and run still returns 0', async () => {
  const { file } = specFile(JSON.stringify(SPEC));
  let calls = 0;
  const watch = async () => { calls += 1; throw new Error('boom'); };
  const r = await runCli(CLI, [file], { deps: { watch, watchDeps: () => ({}) } });
  assert.equal(r.code, 0);
  assert.equal(r.stdout + r.stderr, '');
  assert.equal(calls, 1);
  assert.equal(fs.existsSync(file), false);
});

function fakeSpawn(record, pid = 4242) {
  return (execPath, args, opts) => {
    record.push({ execPath, args, opts });
    return { pid, on: (event) => { (record.events = record.events || []).push(event); }, unref: () => { record.unref = (record.unref || 0) + 1; } };
  };
}

test('AC12.1, AC12.3: startWatcher writes the spec and spawns the detached watcher', () => {
  const { startWatcher } = require(CLI);
  const tmp = scratchDir('lane-watcher-start-');
  const env = { CT_LANE_TMP: tmp };
  const record = [];
  const r = startWatcher(SPEC, { env, spawn: fakeSpawn(record) });
  assert.deepEqual(r, { started: true, pid: 4242 });
  assert.equal(record.length, 1);
  const [{ execPath, args, opts }] = record;
  assert.equal(execPath, process.execPath);
  assert.equal(args[0], path.join(path.dirname(CLI), 'lane-watcher.js'));
  const specPath = args[1];
  assert.equal(path.dirname(specPath), path.join(tmp, 'watcher-specs'));
  assert.match(path.basename(specPath), /^\d+-\d+-[0-9a-f]+\.json$/);
  assert.deepEqual(JSON.parse(fs.readFileSync(specPath, 'utf8')), SPEC);
  assert.deepEqual(opts, { detached: true, stdio: 'ignore', windowsHide: true, env });
  assert.equal(record.unref, 1);
  assert.deepEqual(record.events, ['error']);
});

test('startWatcher keeps the call text off the spawn argv', () => {
  const { startWatcher } = require(CLI);
  const tmp = scratchDir('lane-watcher-argv-');
  const record = [];
  const spec = { ...SPEC, callText: `npm test # ${MARKER}` };
  assert.equal(startWatcher(spec, { env: { CT_LANE_TMP: tmp }, spawn: fakeSpawn(record) }).started, true);
  const { args } = record[0];
  assert.equal(args.length, 2);
  assert.equal(args[0], path.join(path.dirname(CLI), 'lane-watcher.js'));
  assert.equal(path.dirname(args[1]), path.join(tmp, 'watcher-specs'));
  assert.ok(!JSON.stringify(record[0]).includes(MARKER));
  assert.ok(fs.readFileSync(args[1], 'utf8').includes(MARKER));
});

test('startWatcher merges partial deps over startDeps', () => {
  const { startWatcher } = require(CLI);
  const tmp = scratchDir('lane-watcher-merge-');
  const record = [];
  assert.equal(startWatcher(SPEC, { env: { CT_LANE_TMP: tmp }, spawn: fakeSpawn(record) }).started, true);
  assert.equal(fs.existsSync(record[0].args[1]), true);
});

test('startWatcher prunes spec files older than an hour before writing its own', () => {
  const { startWatcher } = require(CLI);
  const tmp = scratchDir('lane-watcher-prune-');
  const dir = path.join(tmp, 'watcher-specs');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const old = path.join(dir, '1000-1-aaaaaaaa.json');
  const fresh = path.join(dir, '2000-2-bbbbbbbb.json');
  const other = path.join(dir, 'notes.txt');
  for (const f of [old, fresh, other]) fs.writeFileSync(f, '{}');
  const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000);
  fs.utimesSync(old, hoursAgo(2), hoursAgo(2));
  fs.utimesSync(fresh, hoursAgo(0.5), hoursAgo(0.5));
  fs.utimesSync(other, hoursAgo(2), hoursAgo(2));
  const record = [];
  assert.equal(startWatcher(SPEC, { env: { CT_LANE_TMP: tmp }, spawn: fakeSpawn(record) }).started, true);
  assert.equal(fs.existsSync(old), false, 'the old spec file is pruned');
  assert.equal(fs.existsSync(fresh), true, 'a spec file under an hour old is kept');
  assert.equal(fs.existsSync(other), true, 'a file not shaped like a spec file is left alone');
  assert.equal(fs.existsSync(record[0].args[1]), true, 'its own spec is written');
  const unlink = () => { throw new Error('EPERM'); };
  fs.writeFileSync(old, '{}');
  fs.utimesSync(old, hoursAgo(2), hoursAgo(2));
  assert.equal(startWatcher(SPEC, { env: { CT_LANE_TMP: tmp }, unlink, spawn: fakeSpawn([]) }).started, true, 'a failed prune is ignored');
});

test('AC12.2: a failed write or spawn returns started false and never throws', () => {
  const { startWatcher } = require(CLI);
  const tmp = scratchDir('lane-watcher-fail-');
  const env = { CT_LANE_TMP: tmp };
  const dir = path.join(tmp, 'watcher-specs');
  const writeFile = () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); };
  assert.deepEqual(startWatcher(SPEC, { env, writeFile, spawn: fakeSpawn([]) }), { started: false, reason: 'ENOSPC' });
  const spawn = () => { throw new Error('nope'); };
  assert.deepEqual(startWatcher(SPEC, { env, spawn }), { started: false, reason: 'spawn-failed' });
  assert.deepEqual(startWatcher(SPEC, { env, spawn: fakeSpawn([], null) }), { started: false, reason: 'spawn-failed' });
  assert.deepEqual(fs.readdirSync(dir), []);
});
