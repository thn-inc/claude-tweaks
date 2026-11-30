'use strict';
// tools/engine-measure.js (#6383). Nothing here starts a process or a worker: every seam is injected, so the suite runs
// on every platform. The recorded run of the tool itself is the measurement.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('./helpers/tmp-dir');
const { run, sharesOf } = require('../tools/engine-measure');

const block = (firstTurn, tokens, rewritten = 0) => ({ firstTurn, rewritten, tokens: { output: 5, ...tokens } });

const TEST_FILE = 'tests/bin-lib/engine/process-fit.test.js';
const TEST_COMMAND = `npm test -- ${TEST_FILE}`;
const jsonl = (...blocks) => blocks.map((content) => JSON.stringify({ message: { content } })).join('\n');
const called = (id, command) => ({ type: 'tool_use', id, name: 'Bash', input: { command } });
const answered = (id, isError) => ({ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'x' });
// A worker that adds a test, runs the command and passes.
const DID_ITS_TASK = {
  edit: (dir) => fs.appendFileSync(path.join(dir, TEST_FILE), "test('added', () => {});\n"),
  output: jsonl([called('a', `${TEST_COMMAND}`)], [answered('a', false)]),
};

function setup({ ends = {}, clones, trialWork = DID_ITS_TASK } = {}) {
  const homeDir = scratchDir('measure-home-', { realpath: true });
  const lines = [];
  const errors = [];
  const launches = [];
  const cloned = [];
  const runChild = async (file, args) => {
    if (file === 'claude') return { code: 0, stdout: '2.1.999 (Claude Code)\n' };
    if (file === 'git') {
      if (args.includes('rev-parse')) return { code: 0, stdout: 'abc123\n' };
      if (args.includes('clone')) {
        fs.mkdirSync(args[args.length - 1], { recursive: true });
        cloned.push(args[args.length - 1]);
        fs.mkdirSync(path.join(args[args.length - 1], 'tests', 'bin-lib', 'engine'), { recursive: true });
        fs.writeFileSync(path.join(args[args.length - 1], TEST_FILE), "test('old', () => {});\n");
        fs.writeFileSync(path.join(args[args.length - 1], 'other.txt'), 'other');
      }
      return { code: clones ?? 0, stdout: '' };
    }
    return { code: 0, stdout: JSON.stringify({ model: args[1] === 'capable' ? 'opus' : 'sonnet', launchEffort: 'medium' }) };
  };
  const launchWorker = async (opts) => {
    launches.push(opts);
    assert.ok(fs.existsSync(opts.workingCopy), 'the clone is there when the worker starts');
    const end = ends[opts.name] ?? {};
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.mkdirSync(opts.outDir, { recursive: true });
    fs.writeFileSync(outputFile, opts.testCommand ? trialWork.output : '');
    if (opts.testCommand) trialWork.edit(opts.workingCopy);
    return {
      outputFile,
      outcome: 'ended', reason: null, block: block(opts.testCommand ? 30000 : 9000 + launches.length * 100,
        { input: 10, cacheRead: 600, cacheWrite: 390 }, 100), ...end,
    };
  };
  const deps = {
    stdout: (s) => lines.push(s), stderr: (s) => errors.push(s), env: { PATH: process.env.PATH, GIT_DIR: 'x' },
    platform: 'darwin', homeDir, now: () => new Date('2026-11-30T10:00:00Z'), signals: new EventEmitter(), runChild, launchWorker,
  };
  return { deps, lines, errors, launches, cloned, homeDir };
}

test('sharesOf: cache-read and re-written tokens over input, cache-read and cache-write', () => {
  assert.deepEqual(sharesOf(block(1, { input: 10, cacheRead: 600, cacheWrite: 390 }, 100)), { cacheReadShare: 0.6, rewrittenShare: 0.1 });
  assert.deepEqual(sharesOf(block(0, { input: 0, cacheRead: 0, cacheWrite: 0 })), { cacheReadShare: null, rewrittenShare: null });
});

test('run: prints the first turn of both steps, with the models, and leaves nothing in the home directory', async () => {
  const r = setup();
  assert.equal(await run([], r.deps), 0);
  const out = JSON.parse(r.lines.join('\n'));
  assert.equal(out.cliVersion, '2.1.999');
  assert.equal(out.date, '2026-11-30');
  assert.deepEqual(out.fixedLoad, { implement: 9100, read: 9200 });
  assert.equal(out.trial, null);
  assert.deepEqual(out.models, { implement: 'sonnet', read: 'opus' });
  assert.equal(r.launches[0].input, 'Reply with the one word ok.');
  assert.equal(r.launches[0].effort, 'medium');
  assert.notEqual(r.launches[0].workingCopy, r.launches[1].workingCopy);
  assert.deepEqual(fs.readdirSync(r.homeDir), []);
  assert.deepEqual(r.errors, []);
});

test('run --trial: the trial runs the implement step with the test command and prints its shares', async () => {
  const r = setup();
  assert.equal(await run(['--trial'], r.deps), 0);
  const out = JSON.parse(r.lines.join('\n'));
  assert.equal(r.launches.length, 3);
  assert.equal(r.launches[2].testCommand, 'npm test -- tests/bin-lib/engine/process-fit.test.js');
  assert.equal(out.trial.cacheReadShare, 0.6);
  assert.equal(out.trial.rewrittenShare, 0.1);
  assert.equal(out.trial.block.firstTurn, 30000);
});

test('run: a launch that did not end is named, and the exit code is 1', async () => {
  const r = setup({ ends: { 'measure-read': { outcome: 'died', reason: 'exit' } } });
  assert.equal(await run([], r.deps), 1);
  assert.equal(JSON.parse(r.lines.join('\n')).outcomes.read, 'died (exit)');
});

test('run: a bad argument is a usage error, and an unprobed platform stops with nothing started', async () => {
  const r = setup();
  assert.equal(await run(['--nope'], r.deps), 2);
  assert.equal(await run(['--help'], r.deps), 0);
  assert.equal(await run([], { ...r.deps, platform: 'linux' }), 1);
  assert.equal(r.launches.length, 0);
  assert.deepEqual(fs.readdirSync(r.homeDir), []);
});

test('run: a failed clone stops the run and still removes the throwaway directory', async () => {
  const r = setup({ clones: 1 });
  assert.equal(await run([], r.deps), 1);
  assert.equal(r.launches.length, 0);
  assert.ok(r.errors.some((e) => /git could not/.test(e)));
  assert.deepEqual(fs.readdirSync(r.homeDir), []);
  assert.ok(r.cloned.every((c) => !fs.existsSync(path.resolve(c))));
});

const didOf = async (trialWork) => {
  const r = setup({ trialWork });
  await run(['--trial'], r.deps);
  return JSON.parse(r.lines.join('\n')).trial.did;
};

test('run --trial: a trial that added a test, changed nothing else and passed it says so', async () => {
  assert.deepEqual(await didOf(DID_ITS_TASK), { changedOnlyTheTest: true, testsAdded: 1, ranTests: true, testsPassed: true });
});

test('run --trial: a trial that changed another file, added no test, or never ran the command says so', async () => {
  const other = await didOf({ ...DID_ITS_TASK, edit: (dir) => { DID_ITS_TASK.edit(dir); fs.writeFileSync(path.join(dir, 'other.txt'), 'changed'); } });
  assert.equal(other.changedOnlyTheTest, false);
  assert.equal(other.testsAdded, 1);
  const none = await didOf({ ...DID_ITS_TASK, edit: () => {} });
  assert.deepEqual([none.changedOnlyTheTest, none.testsAdded], [false, 0]);
  const unrun = await didOf({ ...DID_ITS_TASK, output: '' });
  assert.deepEqual([unrun.ranTests, unrun.testsPassed], [false, false]);
});

test('run --trial: a test run that came back as an error is not a pass', async () => {
  const failed = await didOf({ ...DID_ITS_TASK, output: jsonl([called('a', TEST_COMMAND)], [answered('a', true)]) });
  assert.deepEqual([failed.ranTests, failed.testsPassed], [true, false]);
  const other = await didOf({ ...DID_ITS_TASK, output: jsonl([called('a', 'ls')], [answered('a', false)]) });
  assert.equal(other.ranTests, false);
});
