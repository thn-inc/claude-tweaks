'use strict';
// tests/bin-lib/wrap-up/finish-console-cli.test.js — #2546: exercises
// `wrap-up-engine.js finish-console --run-dir <dir> --approve-all` end to
// end as an in-process `run` call (runCliSync, with the cwd, env and stdin
// injected and `gh` faked). Mirrors engine-cli.test.js's anchoring setup
// (a real git repo as the "main checkout"; run dirs nest under it) since
// run()'s #790/[IL-127] guard rejects an unanchored --run-dir for every
// verb, this one included.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chmodDenialSkip } = require('../../helpers/root');
const { runCliSync } = require('../../helpers/run-cli');
const { cleanGitEnv, committedRepo, initRepo } = require('../../helpers/git-fixtures');
const { identityArgs } = require('../../../plugin/bin/lib/gh-cache/repo-identity');

const CLI = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'wrap-up-engine.js');
const { runVerify } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'wrap-up', 'engine-verify'));
const { ledgerRowCells } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'wrap-up', 'ledger-cells'));

let repoDir;

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

// `gh` absent: the docs/plans fallback's `gh repo view` probe reads as a failed lookup, so the real gh
// is never reached (a fixture with no remote fails it the same way).
function ghAbsent() {
  throw Object.assign(new Error('spawnSync gh ENOENT'), { code: 'ENOENT' });
}

function run(args, { cwd, input, env, deps } = {}) {
  const r = runCliSync(CLI, args, {
    cwd: cwd || repoDir, stdin: input !== undefined ? input : '', env: env || { ...process.env }, deps: { gh: ghAbsent, ...deps },
  });
  return { status: r.code, stdout: r.stdout, stderr: r.stderr };
}

before(() => {
  repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finish-console-cli-'));
  initRepo(repoDir, { name: 'Test', email: 'test@example.com', cwd: repoDir, encoding: 'utf8' });
  fs.writeFileSync(path.join(repoDir, 'a.txt'), 'one\n');
  git(['add', '.'], repoDir);
  git(['commit', '-q', '-m', 'base'], repoDir);
});

after(() => {
  fs.rmSync(repoDir, { recursive: true, force: true });
});

function makeRunDir() {
  return fs.mkdtempSync(path.join(repoDir, 'finish-console-rundir-'));
}

// Contents of each artifact a finish-console call can write, null when absent.
function snapshotArtifacts(runDir) {
  const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
  return {
    expectations: read(path.join(runDir, 'verify-expectations.json')),
    decisions: read(path.join(runDir, 'decisions.md')),
    ledger: read(path.join(runDir, 'ledger.md')),
  };
}

const LEDGER_SAMPLE = [
  '# Open Items — Sample',
  '',
  '| # | Phase | Item | Status | Resolution |',
  '|---|-------|------|--------|------------|',
  '| 1 | review | Needs a memory capture | open | — |',
  '| 2 | test | Flaky selector | open | — |',
  '',
].join('\n');

test('finish-console with an empty payload writes an empty verify-expectations.json and the terminal decision line', () => {
  const runDir = makeRunDir();
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: '{}' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /0 memory, 0 upstream, 0 ledger update/);

  const expectations = JSON.parse(fs.readFileSync(path.join(runDir, 'verify-expectations.json'), 'utf8'));
  assert.deepStrictEqual(expectations, { version: 1, memory: [], upstream: [] });

  const decisions = fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8');
  assert.match(decisions, /Approved via finish-console --approve-all/);
});

test('finish-console writes memory/upstream into verify-expectations.json and logs one decision line per outcome', () => {
  const runDir = makeRunDir();
  const payload = JSON.stringify({
    memory: [{ file: 'memory/foo.md', indexFile: 'MEMORY.md' }],
    upstream: [{ url: 'https://github.com/org/repo/issues/1' }],
  });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 memory, 1 upstream, 0 ledger update/);

  const expectations = JSON.parse(fs.readFileSync(path.join(runDir, 'verify-expectations.json'), 'utf8'));
  assert.deepStrictEqual(expectations.memory, [{ file: 'memory/foo.md', indexFile: 'MEMORY.md' }]);
  assert.deepStrictEqual(expectations.upstream, [{ url: 'https://github.com/org/repo/issues/1' }]);

  const decisions = fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8');
  assert.match(decisions, /Memory update applied: memory\/foo\.md \(index: MEMORY\.md\)/);
  assert.match(decisions, /Upstream feedback filed: https:\/\/github\.com\/org\/repo\/issues\/1/);
});

test('finish-console preserves oversightExempt and re-writes memory/upstream on an existing verify-expectations.json', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(
    path.join(runDir, 'verify-expectations.json'),
    JSON.stringify({ version: 1, memory: [], upstream: [], oversightExempt: [42] }),
  );
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: '{"memory":[{"file":"m.md","indexFile":"MEMORY.md"}]}' });
  assert.strictEqual(r.status, 0, r.stderr);
  const expectations = JSON.parse(fs.readFileSync(path.join(runDir, 'verify-expectations.json'), 'utf8'));
  assert.deepStrictEqual(expectations.oversightExempt, [42]);
  assert.deepStrictEqual(expectations.memory, [{ file: 'm.md', indexFile: 'MEMORY.md' }]);
});

test('finish-console flips a {run-dir}/ledger.md row\'s Status/Resolution cells and logs the outcome', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'deferred', resolution: 'Filed as #456' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /0 memory, 0 upstream, 1 ledger update/);

  const ledgerText = fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8');
  assert.match(ledgerText, /\| 1 \| review \| Needs a memory capture \| deferred \| Filed as #456 \|/);
  assert.match(ledgerText, /\| 2 \| test \| Flaky selector \| open \| — \|/, 'row 2 untouched');

  const decisions = fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8');
  assert.match(decisions, /Ledger item #1 -> deferred: Filed as #456/);
});

test('finish-console applies multiple ledger updates in one call', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE);
  const payload = JSON.stringify({
    ledger: [
      { item: 1, status: 'deferred', resolution: 'Filed as #456' },
      { item: 2, status: 'accepted', resolution: 'Flake confirmed environmental' },
    ],
  });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 0, r.stderr);
  const ledgerText = fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8');
  assert.match(ledgerText, /\| 1 \| review \| Needs a memory capture \| deferred \| Filed as #456 \|/);
  assert.match(ledgerText, /\| 2 \| test \| Flaky selector \| accepted \| Flake confirmed environmental \|/);
});

test('finish-console with a ledger update but no ledger file anywhere exits 1 naming the failure and writes nothing', () => {
  const runDir = makeRunDir();
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ memory: [{ file: 'memory/foo.md', indexFile: 'MEMORY.md' }], ledger: [{ item: 1, status: 'fixed', resolution: 'x' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ledger pre-flight failed: no ledger found/);
  assert.match(r.stderr, /nothing written/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'verify-expectations.json, decisions.md and the ledger must be byte-identical (absent stays absent)');
});

test('finish-console --ledger overrides resolution to an explicit path', () => {
  const runDir = makeRunDir();
  const explicitPath = path.join(repoDir, 'explicit-ledger.md');
  fs.writeFileSync(explicitPath, LEDGER_SAMPLE);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'fixed', resolution: 'Fixed directly' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all', '--ledger', explicitPath], { input: payload });
  assert.strictEqual(r.status, 0, r.stderr);
  const ledgerText = fs.readFileSync(explicitPath, 'utf8');
  assert.match(ledgerText, /\| 1 \| review \| Needs a memory capture \| fixed \| Fixed directly \|/);
});

test('finish-console rejects an unknown ledger item number, and writes none of its artifacts', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE);
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ memory: [{ file: 'memory/foo.md', indexFile: 'MEMORY.md' }], ledger: [{ item: 99, status: 'fixed', resolution: 'x' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ledger pre-flight failed at ledger\[0\]: no ledger row for item #99/);
  assert.match(r.stderr, /nothing written/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'verify-expectations.json, decisions.md and the ledger must be byte-identical — nothing partially written');
});

test('finish-console refuses a ledger row with an unescaped raw pipe before writing any artifact', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE.replace('Needs a memory capture', 'match a|b'));
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ memory: [{ file: 'memory/foo.md', indexFile: 'MEMORY.md' }], ledger: [{ item: 1, status: 'accepted', resolution: 'ratified' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ledger pre-flight failed at ledger\[0\]: .*5-column shape/);
  assert.match(r.stderr, /nothing written/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'verify-expectations.json, decisions.md and the ledger must be byte-identical');
});

test('finish-console refuses a ledger with duplicate row numbers before writing any artifact (#3834)', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE.replace('| 2 | test | Flaky selector', '| 1 | test | Flaky selector'));
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ memory: [{ file: 'memory/foo.md', indexFile: 'MEMORY.md' }], ledger: [{ item: 1, status: 'accepted', resolution: 'ratified' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ledger pre-flight failed at ledger\[0\]: .*duplicate row number\(s\) #1/);
  assert.match(r.stderr, /nothing written/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'verify-expectations.json, decisions.md and the ledger must be byte-identical');
});

test('finish-console rejects an invalid ledger status (e.g. "open") at payload validation, before any write', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'open', resolution: 'x' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ledger\[0\]\.status must be one of fixed, deferred, accepted, acknowledged, observation/);
  assert.ok(!fs.existsSync(path.join(runDir, 'verify-expectations.json')), 'validation failure must precede any write, including step 1');
});

// #3942: a ratified deferral ruling's row goes deferred only with the record its ratify filed.
test('AC3.1: finish-console rejects a deferred "ratified" ledger entry with no record number before any write (#3942)', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE);
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'deferred', resolution: 'ratified at Review Console — deferral' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ledger\[0\]: a ratified deferral needs its record number \(ratified → #\{n\}\)/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'nothing written');
});

test('AC1.1: finish-console accepts a deferred "ratified → #4501" ledger entry and an accepted ratify (#3942)', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE);
  const payload = JSON.stringify({ ledger: [
    { item: 1, status: 'deferred', resolution: 'ratified → #4501' },
    { item: 2, status: 'accepted', resolution: 'ratified at Review Console — settled' },
  ] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 0, r.stderr);
  const ledgerText = fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8');
  assert.match(ledgerText, /\| 1 \| review \| Needs a memory capture \| deferred \| ratified → #4501 \|/);
  assert.match(ledgerText, /\| 2 \| test \| Flaky selector \| accepted \| ratified at Review Console — settled \|/);
});

test('AC3.1: finish-console rejects a deferred "ratified" entry whose only #n is not the ratified → #{n} shape (#3942)', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE);
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'deferred', resolution: 'ratified (see PR #12)' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ledger\[0\]: a ratified deferral needs its record number \(ratified → #\{n\}\)/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'nothing written');
});

// A run dir whose ledger row 1 is an SDD ruling staged as stage-item.js --ledger stages one:
// the file's `Ledger:` header names the row, and the row's Item names the file.
function makeRulingRun(rulingText) {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE.replace('Needs a memory capture', 'SDD ruling — x: ratify or reverse at the Review Console (staged/sdd-ruling-1.md)'));
  fs.mkdirSync(path.join(runDir, 'staged'));
  fs.writeFileSync(path.join(runDir, 'staged', 'sdd-ruling-1.md'), rulingText);
  return runDir;
}
const rulingHeader = (lines) => `Title: x\nKind: sdd-ruling\nRuling: x — why\n${lines}Staged-at: abc1234\nLedger: ledger.md#1\n\nThe ruling text.\n`;

test('AC3.1: finish-console rejects an accepted entry for a deferral ruling before any write (#3942)', () => {
  const runDir = makeRulingRun(rulingHeader('Defers: yes\nDefer-reason: genuinely-larger\n'));
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'accepted', resolution: 'accepted, ratified at Review Console — why' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ledger\[0\]: sdd-ruling-1\.md is not a settled `Defers: no` ruling — its ratify files a record \(deferred, ratified → #\{n\}\), never accepted/);
  assert.match(r.stderr, /nothing written/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'nothing written');
});

test('AC3.1: the ruling a row\'s Item names wins over a stray deferral ruling whose Ledger: header carries the same number (#3942)', () => {
  // The Item-named ruling is a settled `Defers: no`; the stray one is a deferral that a header-number-only
  // lookup would also match. Only the Item-first rule lets this accepted entry through.
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE.replace('Needs a memory capture', 'SDD ruling — x: ratify or reverse at the Review Console (staged/sdd-ruling-2.md)'));
  fs.mkdirSync(path.join(runDir, 'staged'));
  fs.writeFileSync(path.join(runDir, 'staged', 'sdd-ruling-1.md'), rulingHeader('Defers: yes\nDefer-reason: genuinely-larger\n').replace('Ledger: ledger.md#1', 'Ledger: other-ledger.md#1'));
  fs.writeFileSync(path.join(runDir, 'staged', 'sdd-ruling-2.md'), rulingHeader('Defers: no\n'));
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'accepted', resolution: 'ratified at Review Console — why' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8'), /\| 1 \| review \| .* \| accepted \| ratified at Review Console — why \|/);
});

test('AC3.1: with no Item-named file, every ruling carrying the row\'s Ledger: number must be a settled Defers: no, whatever the list order (#3942)', () => {
  const deferral = rulingHeader('Defers: yes\nDefer-reason: genuinely-larger\n');
  const settled = rulingHeader('Defers: no\n');
  for (const [first, second, refused] of [[settled, deferral, 'sdd-ruling-2'], [deferral, settled, 'sdd-ruling-1']]) {
    const runDir = makeRunDir();
    fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE);
    fs.mkdirSync(path.join(runDir, 'staged'));
    fs.writeFileSync(path.join(runDir, 'staged', 'sdd-ruling-1.md'), first);
    fs.writeFileSync(path.join(runDir, 'staged', 'sdd-ruling-2.md'), second);
    const before = snapshotArtifacts(runDir);
    const payload = JSON.stringify({ ledger: [{ item: 1, status: 'accepted', resolution: 'ratified at Review Console — why' }] });
    const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
    assert.strictEqual(r.status, 1, r.stderr);
    assert.match(r.stderr, new RegExp(`ledger\\[0\\]: ${refused}\\.md is not a settled`));
    assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'nothing written');
  }
});

test('AC3.1: a staged ruling symlinked out of the run dir reads as unreadable, never as ruling text (#3942, IL-161)', (t) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'finish-console-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'ruling.md'), rulingHeader('Defers: no\n'));
  const runDir = makeRulingRun(rulingHeader('Defers: no\n'));
  const link = path.join(runDir, 'staged', 'sdd-ruling-1.md');
  fs.rmSync(link);
  try { fs.symlinkSync(path.join(outside, 'ruling.md'), link); } catch (e) { t.skip(`cannot create a symlink here: ${e.code}`); return; }
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'accepted', resolution: 'ratified at Review Console — why' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /ledger\[0\]: sdd-ruling-1\.md is not ratifiable \(empty, blank, or unreadable\)/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'nothing written');
});

test('AC3.1: a ruling mapped by its Ledger: header alone (the row\'s Item names no staged file) is refused accepted (#3942)', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE);
  fs.mkdirSync(path.join(runDir, 'staged'));
  fs.writeFileSync(path.join(runDir, 'staged', 'sdd-ruling-1.md'), rulingHeader('Defers: yes\nDefer-reason: genuinely-larger\n'));
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'accepted', resolution: 'ratified at Review Console — why' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /ledger\[0\]: sdd-ruling-1\.md is not a settled `Defers: no` ruling/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'nothing written');
});

test('AC6.3: an accepted entry whose row names a staged ruling that is gone is refused (#3942)', () => {
  const runDir = makeRulingRun('');
  fs.rmSync(path.join(runDir, 'staged', 'sdd-ruling-1.md'));
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'accepted', resolution: 'ratified at Review Console — why' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /ledger\[0\]: sdd-ruling-1\.md is not ratifiable \(empty, blank, or unreadable\)/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'nothing written');
});

// chmod cannot make a file unreadable on win32 or for root.
test('AC6.3: an accepted entry for an unreadable staged ruling is refused (#3942)', chmodDenialSkip('root ignores file permissions'), (t) => {
  const runDir = makeRulingRun(rulingHeader('Defers: no\n'));
  const file = path.join(runDir, 'staged', 'sdd-ruling-1.md');
  fs.chmodSync(file, 0o000);
  t.after(() => fs.chmodSync(file, 0o644));
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'accepted', resolution: 'ratified at Review Console — why' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /ledger\[0\]: sdd-ruling-1\.md is not ratifiable \(empty, blank, or unreadable\)/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'nothing written');
});

test('AC6.3: finish-console rejects an accepted entry for an empty staged ruling before any write (#3942)', () => {
  const runDir = makeRulingRun('');
  const before = snapshotArtifacts(runDir);
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'accepted', resolution: 'ratified at Review Console — why' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ledger\[0\]: sdd-ruling-1\.md is not ratifiable \(empty, blank, or unreadable\) — its row stays open, never accepted/);
  assert.deepStrictEqual(snapshotArtifacts(runDir), before, 'nothing written');
});

test('AC1.1: finish-console accepts an accepted entry for a Defers: no ruling (#3942)', () => {
  const runDir = makeRulingRun(rulingHeader('Defers: no\n'));
  const payload = JSON.stringify({ ledger: [{ item: 1, status: 'accepted', resolution: 'ratified at Review Console — why' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8'), /\| 1 \| review \| .* \| accepted \| ratified at Review Console — why \|/);
});

test('AC1.1: finish-console accepts a non-ruling accepted entry beside a staged deferral ruling (#3942)', () => {
  const runDir = makeRulingRun(rulingHeader('Defers: yes\nDefer-reason: genuinely-larger\n'));
  const payload = JSON.stringify({ ledger: [{ item: 2, status: 'accepted', resolution: 'accepted — not a ruling' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8'), /\| 2 \| test \| Flaky selector \| accepted \| accepted — not a ruling \|/);
});

test('finish-console validates the stdin payload shape before writing anything (malformed memory entry)', () => {
  const runDir = makeRunDir();
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: '{"memory":[{"file":"m.md"}]}' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /memory\[0\] must be \{file, indexFile\}/);
  assert.ok(!fs.existsSync(path.join(runDir, 'verify-expectations.json')), 'validation failure must precede any write');
});

test('finish-console with malformed stdin JSON exits 1, not 2', () => {
  const runDir = makeRunDir();
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: 'not json' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
});

test('finish-console with a falsy JSON stdin (null) exits 0 with no output', () => {
  // pins today's `if (!payload) return 0;`
  const r = run(['finish-console', '--run-dir', makeRunDir(), '--approve-all'], { input: 'null' });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
  assert.strictEqual(r.stderr, '');
});

test('finish-console without --approve-all exits 2 with usage', () => {
  const runDir = makeRunDir();
  const r = run(['finish-console', '--run-dir', runDir], { input: '{}' });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /usage: wrap-up-engine\.js/);
});

test('finish-console without --run-dir exits 2 with usage', () => {
  const r = run(['finish-console', '--approve-all'], { input: '{}' });
  assert.strictEqual(r.status, 2);
});

test('AC1.1: finish-console writes an issues array into verify-expectations.json, preserving every other field', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(
    path.join(runDir, 'verify-expectations.json'),
    JSON.stringify({ version: 1, memory: [], upstream: [], oversightExempt: [42], deferred: ['worktree'] }),
  );
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: '{"issues":[3394]}' });
  assert.strictEqual(r.status, 0, r.stderr);
  const expectations = JSON.parse(fs.readFileSync(path.join(runDir, 'verify-expectations.json'), 'utf8'));
  assert.deepStrictEqual(expectations.issues, [3394]);
  assert.deepStrictEqual(expectations.oversightExempt, [42]);
  assert.deepStrictEqual(expectations.deferred, ['worktree']);
  assert.match(r.stdout, /issues: \[3394\]/);
  assert.match(fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8'), /issues: \[3394\]/);
});

test('finish-console without an issues key leaves a stored issues array untouched', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(
    path.join(runDir, 'verify-expectations.json'),
    JSON.stringify({ version: 1, memory: [], upstream: [], issues: [77] }),
  );
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: '{}' });
  assert.strictEqual(r.status, 0, r.stderr);
  const expectations = JSON.parse(fs.readFileSync(path.join(runDir, 'verify-expectations.json'), 'utf8'));
  assert.deepStrictEqual(expectations.issues, [77]);
});

test('finish-console treats a null issues key like an absent one (stored array untouched)', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(
    path.join(runDir, 'verify-expectations.json'),
    JSON.stringify({ version: 1, memory: [], upstream: [], issues: [77] }),
  );
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: '{"issues":null}' });
  assert.strictEqual(r.status, 0, r.stderr);
  const expectations = JSON.parse(fs.readFileSync(path.join(runDir, 'verify-expectations.json'), 'utf8'));
  assert.deepStrictEqual(expectations.issues, [77]);
});

test('AC2.1: finish-console rejects a non-integer issues entry before any write', () => {
  const runDir = makeRunDir();
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: '{"issues":[1,"2"]}' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /issues\[1\] must be a positive integer/);
  assert.ok(!fs.existsSync(path.join(runDir, 'verify-expectations.json')), 'validation failure must precede any write');
});

test('AC3.1: finish-console issues reach carrier-commit on a header-less run dir (never skip)', () => {
  const runDir = makeRunDir();
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: '{"issues":[900]}' });
  assert.strictEqual(r.status, 0, r.stderr);
  const withCommit = (args) => (args[0] === 'log' ? 'x\n\nFixes #900\n' : '');
  const passing = runVerify({ runDir, base: 'main', deps: { git: withCommit, gh: () => '' } });
  assert.strictEqual(passing.rows.find((row) => row.check === 'carrier-commit').result, 'pass');
  const failing = runVerify({ runDir, base: 'main', deps: { git: () => '', gh: () => '' } });
  const failRow = failing.rows.find((row) => row.check === 'carrier-commit');
  assert.strictEqual(failRow.result, 'fail');
  assert.match(failRow.detail, /900/);
});

test('AC1.1: finish-console --approve-all flips a row whose Item carries an escaped pipe, completing all three steps', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'ledger.md'), LEDGER_SAMPLE.replace('Needs a memory capture', String.raw`SDD ruling — match a\|b`));
  const payload = JSON.stringify({ memory: [{ file: 'memory/foo.md', indexFile: 'MEMORY.md' }], ledger: [{ item: 1, status: 'accepted', resolution: 'ratified — keep a|b' }] });
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: payload });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 memory, 0 upstream, 1 ledger update/);
  assert.ok(fs.existsSync(path.join(runDir, 'verify-expectations.json')), 'step 1');
  assert.match(fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8'), /Ledger item #1 -> accepted/, 'step 2');
  const row = fs.readFileSync(path.join(runDir, 'ledger.md'), 'utf8').split('\n').find((l) => l.startsWith('| 1 |'));
  assert.deepStrictEqual(ledgerRowCells(row), ['1', 'review', 'SDD ruling — match a|b', 'accepted', 'ratified — keep a|b'], 'step 3');
});

// ---- ledger pre-flight branches (#3684): each resolution/read refusal reports
// its own detail and writes none of the three artifacts. ---------------------

const PREFLIGHT_PAYLOAD = JSON.stringify({
  memory: [{ file: 'memory/foo.md', indexFile: 'MEMORY.md' }],
  ledger: [{ item: 1, status: 'fixed', resolution: 'x' }],
});

// A throwaway git repo on `branch` (no remote), so resolveLedgerPath's docs/plans
// ownership read sees the same inputs a linked worktree would: `main` resolves a
// merge base, any other name leaves it unavailable.
function makeScratchRepo(t, branch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finish-console-scratch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  initRepo(dir, { name: 'Test', email: 'test@example.com', cwd: dir, encoding: 'utf8' });
  git(['checkout', '-q', '-b', branch], dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  git(['add', '.'], dir);
  git(['commit', '-q', '-m', 'base'], dir);
  fs.mkdirSync(path.join(dir, 'docs', 'plans'), { recursive: true });
  return { dir, runDir: fs.mkdtempSync(path.join(dir, 'finish-console-rundir-')) };
}

function assertNothingWritten(runDir, r, detail) {
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, detail);
  assert.match(r.stderr, /nothing written/);
  assert.deepStrictEqual(
    snapshotArtifacts(runDir),
    { expectations: null, decisions: null, ledger: null },
    'verify-expectations.json, decisions.md and the ledger must all stay absent',
  );
}

test('finish-console refuses an ambiguous docs/plans ledger before writing any artifact', (t) => {
  const { dir, runDir } = makeScratchRepo(t, 'main');
  fs.writeFileSync(path.join(dir, 'docs', 'plans', 'a-ledger.md'), LEDGER_SAMPLE);
  fs.writeFileSync(path.join(dir, 'docs', 'plans', 'b-ledger.md'), LEDGER_SAMPLE);
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { cwd: dir, input: PREFLIGHT_PAYLOAD });
  assertNothingWritten(runDir, r, /ledger pre-flight failed: 2 candidate ledgers found, cannot pick one/);
});

test('finish-console refuses a docs/plans ledger it cannot attribute to this run before writing any artifact', (t) => {
  const { dir, runDir } = makeScratchRepo(t, 'feature');
  fs.writeFileSync(path.join(dir, 'docs', 'plans', 'a-ledger.md'), LEDGER_SAMPLE);
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { cwd: dir, input: PREFLIGHT_PAYLOAD });
  assertNothingWritten(runDir, r, /ledger pre-flight failed: cannot attribute docs\/plans ledgers to this run/);
});

test('finish-console refuses an unattributable ledger when the run-state worktree is not a git checkout, leaving the ledger byte-identical', (t) => {
  const runDir = makeRunDir();
  const wt = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'finish-console-nongit-')));
  t.after(() => fs.rmSync(wt, { recursive: true, force: true }));
  fs.mkdirSync(path.join(wt, 'docs', 'plans'), { recursive: true });
  const ledger = path.join(wt, 'docs', 'plans', 'a-ledger.md');
  fs.writeFileSync(ledger, LEDGER_SAMPLE);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ worktree: wt }));
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { input: PREFLIGHT_PAYLOAD });
  assertNothingWritten(runDir, r, /ledger pre-flight failed: cannot attribute docs\/plans ledgers to this run/);
  assert.strictEqual(fs.readFileSync(ledger, 'utf8'), LEDGER_SAMPLE);
});

test('finish-console refuses a --ledger whose name is not a ledger file before writing any artifact', () => {
  const runDir = makeRunDir();
  fs.writeFileSync(path.join(runDir, 'notes.md'), LEDGER_SAMPLE);
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all', '--ledger', path.join(runDir, 'notes.md')], { input: PREFLIGHT_PAYLOAD });
  assertNothingWritten(runDir, r, /ledger pre-flight failed: --ledger .*notes\.md rejected \(not a ledger file name/);
});

test('finish-console refuses a --ledger outside the run directory and worktree before writing any artifact', (t) => {
  const runDir = makeRunDir();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'finish-console-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'ledger.md'), LEDGER_SAMPLE);
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all', '--ledger', path.join(outside, 'ledger.md')], { input: PREFLIGHT_PAYLOAD });
  assertNothingWritten(runDir, r, /ledger pre-flight failed: --ledger .*ledger\.md rejected \(outside the run directory and worktree\)/);
});

// chmod cannot make a file unreadable on win32 or for root, where the read would succeed.
const unreadableSkip = chmodDenialSkip('root ignores file permissions');
test('finish-console refuses a ledger it cannot read before writing any artifact', unreadableSkip, (t) => {
  const runDir = makeRunDir();
  const unreadable = path.join(runDir, 'locked-ledger.md');
  fs.writeFileSync(unreadable, LEDGER_SAMPLE);
  fs.chmodSync(unreadable, 0o000);
  t.after(() => fs.chmodSync(unreadable, 0o644));
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all', '--ledger', unreadable], { input: PREFLIGHT_PAYLOAD });
  assertNothingWritten(runDir, r, /ledger pre-flight failed: could not read .*locked-ledger\.md/);
});

// ---- injected cwd / env wiring (#5379) --------------------------------------

const FLIP_PAYLOAD = JSON.stringify({ ledger: [{ item: 1, status: 'fixed', resolution: 'Fixed in place' }] });
const FLIPPED_ROW = /\| 1 \| review \| Needs a memory capture \| fixed \| Fixed in place \|/;

test('AC8.1: with no worktree in run-state, the ledger resolves under the injected cwd', (t) => {
  // The run dir has no run-state.json, so the worktree falls back to the injected cwd. Only that
  // cwd holds the docs/plans ledger (untracked, so this branch owns it); the runner's own cwd holds none.
  const { dir, runDir } = makeScratchRepo(t, 'main');
  const ledger = path.join(dir, 'docs', 'plans', 'a-ledger.md');
  fs.writeFileSync(ledger, LEDGER_SAMPLE);
  assert.ok(!fs.existsSync(path.join(process.cwd(), 'docs', 'plans', 'a-ledger.md')), 'the runner cwd must not hold the ledger');
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { cwd: dir, input: FLIP_PAYLOAD, env: cleanGitEnv() });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(ledger, 'utf8'), FLIPPED_ROW);
});

test('relative --ledger resolves against the injected cwd', () => {
  const runDir = makeRunDir();
  const ledger = path.join(runDir, 'x-ledger.md');
  fs.writeFileSync(ledger, LEDGER_SAMPLE);
  const rel = path.relative(repoDir, ledger);
  assert.ok(!path.isAbsolute(rel), rel);
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all', '--ledger', rel], { cwd: repoDir, input: FLIP_PAYLOAD });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(ledger, 'utf8'), FLIPPED_ROW);
});

test('an outside relative --ledger is rejected, naming the value as typed', (t) => {
  const runDir = makeRunDir();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'finish-console-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'ledger.md'), LEDGER_SAMPLE);
  const rel = path.relative(repoDir, path.join(outside, 'ledger.md'));
  assert.ok(!path.isAbsolute(rel), rel);
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all', '--ledger', rel], { cwd: repoDir, input: PREFLIGHT_PAYLOAD });
  assertNothingWritten(runDir, r, new RegExp(`ledger pre-flight failed: --ledger ${rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} rejected \\(outside the run directory and worktree\\)`));
});

test('the docs/plans fallback asks gh for the default branch through the one gh seam, handing it the injected env', (t) => {
  // No policy and no origin/HEAD in the fixture, so resolveIntegrationBranch reaches `gh repo view`.
  // A resolveBase override that left pack.js's own gh in place would never call this fake.
  const { dir, runDir } = makeScratchRepo(t, 'main');
  const ledger = path.join(dir, 'docs', 'plans', 'a-ledger.md');
  fs.writeFileSync(ledger, LEDGER_SAMPLE);
  const env = { ...cleanGitEnv(), CT_GH_SEAM_MARK: 'injected', CT_GH_CACHE_DIR: 'off' };
  const calls = [];
  const gh = (args, cwd, ctx) => { calls.push({ args, cwd, ctx }); return JSON.stringify({ nameWithOwner: 'o/r', defaultBranchRef: { name: 'main' } }); };
  const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { cwd: dir, input: FLIP_PAYLOAD, env, deps: { gh } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(calls.length, 1, 'one gh call: the default-branch probe');
  assert.deepStrictEqual(calls[0].args, identityArgs(null));
  assert.strictEqual(calls[0].cwd, dir);
  assert.strictEqual(calls[0].ctx.env.CT_GH_SEAM_MARK, 'injected');
  assert.match(fs.readFileSync(ledger, 'utf8'), FLIPPED_ROW);
});

test('AC8.1: the docs/plans ownership git follows the injected env (GIT_DIR only in env)', () => {
  // cwd is repo A, on `feature` with no `main`: its own git cannot resolve a merge base. The injected
  // env points GIT_DIR at repo B, whose `main` resolves one. The base lookup (defaultDeps' git) and the
  // ownership diff (resolveLedgerPath's git) must both run under that env: with the first on the real
  // env the base is unavailable, with the second on it B's base sha is unknown to A's git. Either way the
  // ledger reads unattributable instead of flipping.
  const a = committedRepo({ prefix: 'finish-console-env-a-', branch: 'feature' });
  const b = committedRepo({ prefix: 'finish-console-env-b-', branch: 'main' });
  try {
    fs.mkdirSync(path.join(a.dir, 'docs', 'plans'), { recursive: true });
    const ledger = path.join(a.dir, 'docs', 'plans', 'a-ledger.md');
    fs.writeFileSync(ledger, LEDGER_SAMPLE);
    const runDir = fs.mkdtempSync(path.join(a.dir, 'finish-console-rundir-'));
    const env = { ...cleanGitEnv(), GIT_DIR: path.join(b.dir, '.git') };
    const r = run(['finish-console', '--run-dir', runDir, '--approve-all'], { cwd: a.dir, input: FLIP_PAYLOAD, env });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(fs.readFileSync(ledger, 'utf8'), FLIPPED_ROW);
  } finally {
    fs.rmSync(a.dir, { recursive: true, force: true });
    fs.rmSync(b.dir, { recursive: true, force: true });
  }
});
