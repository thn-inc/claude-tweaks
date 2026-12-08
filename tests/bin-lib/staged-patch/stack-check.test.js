// tests/bin-lib/staged-patch/stack-check.test.js — #3290's staging-time stacked check: apply-order
// conflict attribution. Every patch is a real `git diff` captured in a throwaway fixture repo
// (edit f.txt, capture the diff, restore f.txt with git checkout inside that fixture) — never
// hand-typed hunks.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { FIXTURE_TIMEOUT_MS } = require('../../helpers/git-fixtures');
const { warmCallStartsNoGit } = require('../../helpers/git-trace');
const { checkStack, gitEnv, headerSources, rederive, stagedApplyOrder, stackVerdicts } = require('../../../plugin/bin/lib/staged-patch/stack-check');
const { readSnapshot } = require('../../../plugin/bin/lib/console/resolve');

// gitFixture/repoWith are template copies (#5772); FIXTURE_ENV is gitEnv() taken once at load.
const { gitFixture, repoWith, BASE, FIXTURE_ENV } = require('./stack-check-fixtures');
const PREAMBLE = 'Target: f.txt\nInvariant: x\n\n';

// Edit f.txt in a fixture whose HEAD is `base`, capture `git diff`, then restore f.txt.
function captureDiff(t, base, edit) {
  const fx = gitFixture(t, base);
  fs.writeFileSync(path.join(fx.dir, 'f.txt'), edit(base));
  const d = fx.git('diff');
  assert.equal(d.status, 0, d.stderr);
  fx.runOk('checkout', '--', 'f.txt');
  return d.stdout;
}

function stagedDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-check-staged-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function stage(dir, name, diff) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, PREAMBLE + diff);
  return file;
}

const insertAboveAnchor = (tag) => (text) => text.replace('anchor\n', `${tag}a\n${tag}b\nanchor\n`);
const editLine = (from, to) => (text) => text.replace(`${from}\n`, `${to}\n`);

test('AC1.1: two patches inserting above the same anchor are reported naming both', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, BASE, insertAboveAnchor('new1')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, BASE, insertAboveAnchor('new2')));
  const r = checkStack({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(r.ok, false);
  assert.equal(r.targetConflict.patch, 'review-2.patch');
  assert.equal(r.targetConflict.conflictsWith, 'review-1.patch');
  assert.match(r.targetConflict.error, /patch failed|does not apply/);
});

test('AC2.1: patches on separate regions stack cleanly', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, BASE, editLine('a3', 'a3-edit')));
  const r = checkStack({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.skipped, []);
});

// #4493: a CRLF working copy with core.autocrlf=true (local config here, so it runs on every platform).
function crlfWorktree(t, autocrlf) {
  const fx = gitFixture(t);
  if (autocrlf) fx.runOk('config', '--local', 'core.autocrlf', 'true');
  fs.writeFileSync(path.join(fx.dir, 'f.txt'), BASE.replace(/\n/g, '\r\n'));
  return fx;
}

test('#4493: an LF patch on a CRLF worktree with core.autocrlf=true passes the stacked check', (t) => {
  const fx = crlfWorktree(t, true);
  const dir = stagedDir(t);
  const p = stage(dir, 'review-1.patch', captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  assert.equal(fx.git('apply', '--check', p).status, 0);
  const r = checkStack({ worktree: fx.dir, patches: [p], target: p });
  assert.equal(r.ok, true);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.skipped, []);
});

test('#4493: with core.autocrlf unset the CRLF worktree behaves as before (the patch is skipped)', (t) => {
  const fx = crlfWorktree(t, false);
  const dir = stagedDir(t);
  const p = stage(dir, 'review-1.patch', captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  const r = checkStack({ worktree: fx.dir, patches: [p], target: p });
  assert.equal(r.ok, false);
  assert.equal(r.skipped.length, 1);
});

test('#4493: a genuine conflict on an autocrlf worktree still names both patches', (t) => {
  const fx = crlfWorktree(t, true);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, BASE, insertAboveAnchor('new1')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, BASE, insertAboveAnchor('new2')));
  const r = checkStack({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(r.ok, false);
  assert.equal(r.targetConflict.conflictsWith, 'review-1.patch');
});

test('#4493: rederive on an autocrlf CRLF worktree emits a patch that applies', (t) => {
  const fx = crlfWorktree(t, true);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, BASE, editLine('l2', 'l2-edit')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, BASE, editLine('a2', 'a2-edit')));
  const r = rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(r.ok, true, r.reason);
});

test('#4493: the worktree .gitattributes reaches the scratch (eol=crlf without any autocrlf)', (t) => {
  const fx = crlfWorktree(t, false);
  fs.writeFileSync(path.join(fx.dir, '.gitattributes'), '*.txt text eol=crlf\n');
  const dir = stagedDir(t);
  const p = stage(dir, 'review-1.patch', captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  assert.equal(fx.git('apply', '--check', p).status, 0);
  const r = checkStack({ worktree: fx.dir, patches: [p], target: p });
  assert.equal(r.ok, true);
});

test('#4493 / #3997: env-injected config still does not reach the scratch repo', (t) => {
  const fx = crlfWorktree(t, true);
  const dir = stagedDir(t);
  const p = stage(dir, 'review-1.patch', captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  const saved = { c: process.env.GIT_CONFIG_COUNT, k: process.env.GIT_CONFIG_KEY_0, v: process.env.GIT_CONFIG_VALUE_0 };
  t.after(() => {
    for (const [name, v] of [['GIT_CONFIG_COUNT', saved.c], ['GIT_CONFIG_KEY_0', saved.k], ['GIT_CONFIG_VALUE_0', saved.v]]) {
      if (v === undefined) delete process.env[name]; else process.env[name] = v;
    }
  });
  process.env.GIT_CONFIG_COUNT = '1';
  process.env.GIT_CONFIG_KEY_0 = 'apply.whitespace';
  process.env.GIT_CONFIG_VALUE_0 = 'error';
  const seen = [];
  const git = (args, opts) => {
    const r = spawnSync('git', [...(opts.lineEndings || []), ...args], { cwd: opts.cwd, encoding: 'utf8', env: gitEnv() });
    if (opts.cwd !== fx.dir && args[0] === 'config') seen.push(args);
    return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
  };
  const r = checkStack({ worktree: fx.dir, patches: [p], target: p, git });
  assert.equal(r.ok, true);
  const env = gitEnv();
  assert.equal(env.GIT_CONFIG_COUNT, undefined);
  assert.deepEqual(seen, []);
});

test('AC1.1: order — a new patch sorting first is still caught', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  stage(dir, 'review-2.patch', captureDiff(t, BASE, insertAboveAnchor('new2')));
  const p10 = stage(dir, 'review-10.patch', captureDiff(t, BASE, insertAboveAnchor('new10')));
  const patches = stagedApplyOrder(['review-2.patch', 'review-10.patch']).map((n) => path.join(dir, n));
  const r = checkStack({ worktree: fx.dir, patches, target: p10 });
  assert.deepEqual(r.order, ['review-10.patch', 'review-2.patch']);
  assert.equal(r.targetConflict.patch, 'review-2.patch');
  assert.equal(r.targetConflict.conflictsWith, 'review-10.patch');
});

test('a patch that fails alone is skipped, not a conflict', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const mid = BASE.replace('a3\n', 'a3-mid\n');
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  const r3 = stage(dir, 'review-3.patch', captureDiff(t, mid, editLine('a3-mid', 'a3-new')));
  const r = checkStack({ worktree: fx.dir, patches: [r1, r3], target: r1 });
  assert.deepEqual(r.skipped.map((s) => s.patch), ['review-3.patch']);
  assert.match(r.skipped[0].error, /patch failed|does not apply/);
  assert.deepEqual(r.conflicts, []);
});

test('worktree untouched: the check leaves git status clean and f.txt at its base bytes', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, BASE, insertAboveAnchor('new1')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, BASE, insertAboveAnchor('new2')));
  checkStack({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(fx.git('status', '--porcelain').stdout, '');
  assert.equal(fs.readFileSync(path.join(fx.dir, 'f.txt'), 'utf8'), BASE);
});

// Real git for every call except those `intercept` answers (it returns a result, or null to pass).
function gitIntercepting(intercept) {
  return (args, { cwd }) => {
    const faked = intercept(args);
    if (faked) return faked;
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: FIXTURE_ENV });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
}

// Injectable-git seam: the numstat call reports `reported` as the patch's copied path; every other
// call runs real git. `calls` records each invocation so a test can prove what was never run.
function numstatReporting(reported, calls) {
  return gitIntercepting((args) => {
    calls.push(args);
    return args[0] === 'apply' && args[1] === '--numstat'
      ? { status: 0, stdout: `1\t1\t${reported}\0`, stderr: '' }
      : null;
  });
}

test('a copied path with a .. segment is skipped as unsafe and never read', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const p = stage(dir, 'unsafe.patch', captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  const calls = [];
  const r = checkStack({ worktree: fx.dir, patches: [p], target: p, git: numstatReporting('../escape.txt', calls) });
  assert.deepEqual(r.skipped, [{ patch: 'unsafe.patch', error: 'unsafe path ../escape.txt' }]);
  assert.equal(r.ok, false);
  assert.equal(r.targetUnapplicable, true);
  assert.deepEqual(calls.filter((a) => a[0] === 'apply' && a[1] !== '--numstat'), []);
});

test('an absolute copied path is skipped as unsafe and never read', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const p = stage(dir, 'absolute.patch', captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  const calls = [];
  const r = checkStack({ worktree: fx.dir, patches: [p], target: p, git: numstatReporting('/etc/passwd', calls) });
  assert.deepEqual(r.skipped, [{ patch: 'absolute.patch', error: 'unsafe path /etc/passwd' }]);
  assert.equal(r.ok, false);
  assert.deepEqual(calls.filter((a) => a[0] === 'apply' && a[1] !== '--numstat'), []);
});

test('stagedApplyOrder sorts byte-wise and drops non-patches', () => {
  assert.deepEqual(stagedApplyOrder(['review-2.patch', 'x.md', 'review-10.patch']), ['review-10.patch', 'review-2.patch']);
});

const NINE = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9'].join('\n') + '\n';

test('AC1.1: overlapping-context edits re-derive onto the earlier patch', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  const before = checkStack({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(before.targetConflict.conflictsWith, 'review-1.patch');
  const r = rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.patch.toString().startsWith(PREAMBLE));
  assert.match(r.patch.toString(), /^\+L5$/m);
  assert.match(r.patch.toString(), /^ L2$/m);
});

test('re-derived patch passes the stacked check', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  const r = rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(r.ok, true, r.reason);
  fs.writeFileSync(r2, r.patch);
  const check = checkStack({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(check.ok, true);
  assert.deepEqual(check.conflicts, []);
});

test('AC1.1: same-anchor insertions are not re-derived', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, BASE, insertAboveAnchor('new1')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, BASE, insertAboveAnchor('new2')));
  const r = rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.deepEqual(r, { ok: false, reason: 'conflict in f.txt' });
});

test('create-mode patch is not re-derived', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const creator = gitFixture(t);
  fs.writeFileSync(path.join(creator.dir, 'g.txt'), 'new\n');
  creator.runOk('add', '-N', 'g.txt');
  const d = creator.git('diff');
  assert.equal(d.status, 0, d.stderr);
  const p = stage(dir, 'create.patch', d.stdout);
  const r = rederive({ worktree: fx.dir, patches: [p], target: p });
  assert.deepEqual(r, { ok: false, reason: 'non-modification hunk' });
});

test('the emitted patch keeps a/ b/ prefixes under a user config that drops them', (t) => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-check-cfg-'));
  t.after(() => fs.rmSync(cfgDir, { recursive: true, force: true }));
  const cfg = path.join(cfgDir, 'gitconfig');
  fs.writeFileSync(cfg, '[diff]\n\tnoprefix = true\n\tmnemonicPrefix = true\n');
  const priorCfg = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = cfg;
  t.after(() => {
    if (priorCfg === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = priorCfg;
  });
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  const r = rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.patch.includes('diff --git a/f.txt b/f.txt\n'), r.patch.toString());
  assert.ok(r.patch.includes('+++ b/f.txt\n'), r.patch.toString());
});

test('a content-and-mode change is not re-derived', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const modder = gitFixture(t);
  fs.writeFileSync(path.join(modder.dir, 'f.txt'), BASE.replace('l1\n', 'l1-edit\n'));
  // The mode goes through the index, not the filesystem: a checkout with core.fileMode=false (Windows) never sees a chmod, so a worktree `git diff` would carry no mode line there.
  modder.runOk('add', 'f.txt');
  modder.runOk('update-index', '--chmod=+x', 'f.txt');
  const d = modder.git('diff', '--cached');
  assert.equal(d.status, 0, d.stderr);
  assert.match(d.stdout, /^new mode 100755$/m, 'the fixture diff carries the mode change');
  const p = stage(dir, 'mode.patch', d.stdout);
  const r = rederive({ worktree: fx.dir, patches: [p], target: p });
  assert.deepEqual(r, { ok: false, reason: 'non-modification hunk' });
});

// A fixture whose f.txt ends in a Latin-1 line (`caf\xe9`) — bytes that are not valid UTF-8. The
// diff is captured as a Buffer, so no byte is ever decoded on the way to a staged file.
const LATIN1_BASE = Buffer.concat([Buffer.from(NINE), Buffer.from('caf\xe9\n', 'latin1')]);

function captureBytesDiff(t, base, from, to) {
  const fx = gitFixture(t, base);
  fs.writeFileSync(path.join(fx.dir, 'f.txt'), Buffer.from(base.toString('latin1').replace(`${from}\n`, `${to}\n`), 'latin1'));
  const d = spawnSync('git', ['diff'], { cwd: fx.dir, env: FIXTURE_ENV, timeout: FIXTURE_TIMEOUT_MS });
  assert.equal(d.status, 0, String(d.stderr));
  return d.stdout;
}

function stageBytes(dir, name, diff) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(PREAMBLE), diff]));
  return file;
}

test('M3: a Latin-1 file re-derives byte-safely — applies on the stacked state and touches only the edited line', (t) => {
  const fx = gitFixture(t, LATIN1_BASE);
  const dir = stagedDir(t);
  const r1 = stageBytes(dir, 'review-1.patch', captureBytesDiff(t, LATIN1_BASE, 'l4', 'L4'));
  const r2 = stageBytes(dir, 'review-2.patch', captureBytesDiff(t, LATIN1_BASE, 'l7', 'L7'));
  assert.equal(checkStack({ worktree: fx.dir, patches: [r1, r2], target: r2 }).targetConflict.conflictsWith, 'review-1.patch');
  const r = rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(r.ok, true, r.reason);
  assert.ok(Buffer.isBuffer(r.patch));
  assert.ok(r.patch.includes(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a])), 'the Latin-1 context line keeps its raw byte');
  assert.equal(r.patch.includes(Buffer.from([0xef, 0xbf, 0xbd])), false, 'no U+FFFD replacement bytes');
  const changed = r.patch.toString('latin1').split('\n').filter((l) => /^[+-](?![+-]{2} )/.test(l));
  assert.deepEqual(changed, ['-l7', '+L7']);
  fs.writeFileSync(r2, r.patch);
  assert.equal(checkStack({ worktree: fx.dir, patches: [r1, r2], target: r2 }).ok, true);
});

test('T2: a failing final git diff is reported, not read as already satisfied', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  const git = gitIntercepting((args) => (args[0] === 'diff' ? { status: 129, stdout: '', stderr: 'fatal: boom\n' } : null));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [r1, r2], target: r2, git }), { ok: false, reason: 'git diff failed: fatal: boom' });
});

test('M3: a re-derived diff that does not apply on the stacked state is refused, not returned', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  // Only the verification copy (same basename, outside staged/) fails its apply check.
  const git = gitIntercepting((args) => (args[0] === 'apply' && args[1] === '--check' && args[2] !== r2 && path.basename(args[2]) === 'review-2.patch'
    ? { status: 1, stdout: '', stderr: `error: patch failed: ${args[2]}\n` } : null));
  const r = rederive({ worktree: fx.dir, patches: [r1, r2], target: r2, git });
  assert.equal(r.ok, false);
  assert.match(r.reason, /^re-derived diff failed verification: error: patch failed: review-2\.patch/);
});

test('M4: stagedApplyOrder agrees with the order readSnapshot hands the stacked check', (t) => {
  const names = ['review-2.patch', '.hidden.patch', 'x.md', 'review-10.patch', '.review-0.patch', 'review-2.patch.shadow-dup'];
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-check-run-'));
  t.after(() => fs.rmSync(runDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(runDir, 'staged'));
  fs.mkdirSync(path.join(runDir, 'work')); // empty: no members, so readGrants is never consulted
  for (const n of names) fs.writeFileSync(path.join(runDir, 'staged', n), 'x\n');
  fs.writeFileSync(path.join(runDir, 'decisions.md'), '');
  const seen = [];
  readSnapshot({ runDir, deps: {
    readFile: (f) => fs.readFileSync(f, 'utf8'),
    readdir: (d) => fs.readdirSync(d),
    gitApplyCheck: () => ({ ok: true }),
    readGrants: () => ({}),
    checkPatchStack: (paths) => { seen.push(paths.map((p) => path.basename(p))); return {}; },
  } });
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], stagedApplyOrder(names));
  assert.deepEqual(seen[0], ['review-10.patch', 'review-2.patch']);
});

test('I1: stackVerdicts — a re-derived dependent pair is ok at both positions', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  assert.equal(stackVerdicts({ worktree: fx.dir, patches: [r1, r2] })['review-2.patch'].ok, false);
  const re = rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(re.ok, true, re.reason);
  fs.writeFileSync(r2, re.patch);
  assert.deepEqual(stackVerdicts({ worktree: fx.dir, patches: [r1, r2] }), { 'review-1.patch': { ok: true }, 'review-2.patch': { ok: true } });
});

test('I1: stackVerdicts — a same-anchor pair is ok for the first and not the second, with the walk error', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, BASE, insertAboveAnchor('new1')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, BASE, insertAboveAnchor('new2')));
  const v = stackVerdicts({ worktree: fx.dir, patches: [r1, r2] });
  assert.deepEqual(v['review-1.patch'], { ok: true });
  assert.equal(v['review-2.patch'].ok, false);
  assert.match(v['review-2.patch'].error, /patch failed|does not apply/);
  assert.equal(v['review-2.patch'].error.includes(dir), false, 'basenames only');
});

test('#3696 AC1.1: gitEnv on win32 uses /dev/null, never the \\\\.\\nul device path', () => {
  const env = gitEnv({ platform: 'win32', devNull: '\\\\.\\nul', env: {} });
  assert.strictEqual(env.GIT_CONFIG_GLOBAL, '/dev/null');
  assert.ok(!String(env.GIT_CONFIG_GLOBAL).includes('\\\\.\\nul'));
});

test('#3696 AC1.2: gitEnv on linux uses the platform devNull', () => {
  const env = gitEnv({ platform: 'linux', devNull: '/dev/null', env: {} });
  assert.strictEqual(env.GIT_CONFIG_GLOBAL, '/dev/null');
});

test('#3696: gitEnv keeps NOSYSTEM, drops repo pointers, and never mutates the input env', () => {
  const input = { PATH: '/bin', GIT_DIR: '/x/.git', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x/i' };
  const env = gitEnv({ platform: 'linux', devNull: '/dev/null', env: input });
  assert.strictEqual(env.GIT_CONFIG_NOSYSTEM, '1');
  assert.strictEqual(env.PATH, '/bin');
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) assert.ok(!(k in env), k);
  assert.deepStrictEqual(input, { PATH: '/bin', GIT_DIR: '/x/.git', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x/i' });
});

test('#3997: gitEnv drops GIT_COMMON_DIR and GIT_DIFF_OPTS, which re-point the repo and reshape emitted diffs', () => {
  const env = gitEnv({ platform: 'linux', devNull: '/dev/null', env: { PATH: '/bin', GIT_COMMON_DIR: '/x/.git', GIT_DIFF_OPTS: '-u0' } });
  for (const k of ['GIT_COMMON_DIR', 'GIT_DIFF_OPTS']) assert.ok(!(k in env), k);
  assert.strictEqual(env.PATH, '/bin');
});

test('#3997: gitEnv drops env-carried config (GIT_CONFIG_PARAMETERS/COUNT/KEY_n/VALUE_n), keeps PATH and author identity, never mutates the input env', () => {
  const input = {
    PATH: '/bin',
    GIT_AUTHOR_NAME: 'Author',
    GIT_CONFIG_PARAMETERS: "'core.autocrlf'='true'",
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'core.autocrlf',
    GIT_CONFIG_VALUE_0: 'true',
    GIT_CONFIG_KEY_1: 'diff.noprefix',
    GIT_CONFIG_VALUE_1: 'true',
    GIT_CONFIG_KEY_10: 'x',
    GIT_CONFIG_VALUE_10: 'y',
    GIT_CONFIG_KEY_X: 'keep',
  };
  const before = { ...input };
  const env = gitEnv({ platform: 'linux', devNull: '/dev/null', env: input });
  for (const k of ['GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0', 'GIT_CONFIG_KEY_1', 'GIT_CONFIG_VALUE_1', 'GIT_CONFIG_KEY_10', 'GIT_CONFIG_VALUE_10']) assert.ok(!(k in env), k);
  assert.strictEqual(env.PATH, '/bin');
  assert.strictEqual(env.GIT_AUTHOR_NAME, 'Author');
  assert.strictEqual(env.GIT_CONFIG_KEY_X, 'keep');
  assert.deepStrictEqual(input, before);
});

// A real git capture: a fixture committed with `files`, `mutate(fx)` run on it, then `git <gitArgs>`.
function captureFrom(t, files, mutate, gitArgs = ['diff']) {
  const fx = repoWith(t, files);
  mutate(fx);
  const d = fx.git(...gitArgs);
  assert.equal(d.status, 0, d.stderr);
  return d.stdout;
}

const write = (fx, name, content) => fs.writeFileSync(path.join(fx.dir, name), content);

test('AC1.1: a preamble line reading "rename from ../x" does not skip a valid patch', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const p = path.join(dir, 'review-1.patch');
  fs.writeFileSync(p, 'Target: f.txt\nrename from ../escape.txt\nInvariant: x\n\n' + captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  const r = checkStack({ worktree: fx.dir, patches: [p], target: p });
  assert.equal(r.ok, true);
  assert.deepEqual(r.skipped, []);
});

test('AC1.1: headerSources reads sources from the diff only and strips CRLF', () => {
  const crlf = 'Target: x\r\nrename from ../evil\r\n\r\ndiff --git a/a b/b\r\nsimilarity index 90%\r\nrename from a.txt\r\nrename to b.txt\r\n';
  assert.deepEqual(headerSources(crlf), ['a.txt']);
  assert.deepEqual(headerSources('no diff here\nrename from a.txt\n'), []);
});

test('AC1.1: a copied path with a backslash .. segment is skipped as unsafe and never read', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const p = stage(dir, 'unsafe.patch', captureDiff(t, BASE, editLine('l1', 'l1-edit')));
  const calls = [];
  const r = checkStack({ worktree: fx.dir, patches: [p], target: p, git: numstatReporting('..\\escape.txt', calls) });
  assert.deepEqual(r.skipped, [{ patch: 'unsafe.patch', error: 'unsafe path ..\\escape.txt' }]);
  assert.deepEqual(calls.filter((a) => a[0] === 'apply' && a[1] !== '--numstat'), []);
});

test('AC1.1: a git merge-file error (exit 255) is reported as a git error, not a conflict', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  const git = gitIntercepting((args) => (args[0] === 'merge-file' ? { status: 255, stdout: '', stderr: 'error: Could not stat ours\n' } : null));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [r1, r2], target: r2, git }), { ok: false, reason: 'git merge-file failed on f.txt: error: Could not stat ours' });
});

test('AC1.1: a git merge-file error reason carries no scratch path, and an empty stderr falls back to the exit status', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  // args are [merge-file, ours, base, theirs]: the stderr names the base file by its absolute scratch path.
  const leaking = gitIntercepting((args) => (args[0] === 'merge-file' ? { status: 255, stdout: '', stderr: `error: Could not stat ${args[2]}\n` } : null));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [r1, r2], target: r2, git: leaking }), { ok: false, reason: 'git merge-file failed on f.txt: error: Could not stat base' });
  const silent = gitIntercepting((args) => (args[0] === 'merge-file' ? { status: 255, stdout: '', stderr: '' } : null));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [r1, r2], target: r2, git: silent }), { ok: false, reason: 'git merge-file failed on f.txt: exit 255' });
});

test('AC1.1: a two-hunk conflict (merge-file exit 2) is a conflict, not a git error', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const both = (a, b) => (text) => editLine('l8', b)(editLine('l2', a)(text));
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, both('A2', 'A8')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, both('B2', 'B8')));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 }), { ok: false, reason: 'conflict in f.txt' });
});

test('AC1.1: rederive names the earlier staged patch that creates a missing target file', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const create = stage(dir, 'create-1.patch', captureFrom(t, {}, (c) => { write(c, 'g.txt', 'one\n'); c.runOk('add', '-N', 'g.txt'); }));
  const modify = stage(dir, 'modify-2.patch', captureFrom(t, { 'g.txt': 'one\n' }, (c) => write(c, 'g.txt', 'one more\n')));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [create, modify], target: modify }),
    { ok: false, reason: 'g.txt is not in the worktree; an earlier staged patch, create-1.patch, creates it' });
});

test('AC1.1: rederive does not name an earlier staged patch that only edits the missing target file', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const edit = stage(dir, 'edit-1.patch', captureFrom(t, { 'g.txt': 'one\n' }, (c) => write(c, 'g.txt', 'one edit\n')));
  const modify = stage(dir, 'modify-2.patch', captureFrom(t, { 'g.txt': 'one\n' }, (c) => write(c, 'g.txt', 'one more\n')));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [edit, modify], target: modify }),
    { ok: false, reason: 'g.txt is not a file in the worktree' });
});

const renameDiff = (t) => captureFrom(t, { 'f.txt': NINE }, (fx) => {
  fx.runOk('mv', 'f.txt', 'h.txt');
  write(fx, 'h.txt', NINE.replace('l5\n', 'L5\n'));
  fx.runOk('add', '-A');
}, ['diff', '--cached', '-M']);
const deleteDiff = (t) => captureFrom(t, { 'f.txt': NINE }, (fx) => fx.runOk('rm', '-q', 'f.txt'), ['diff', '--cached']);

// Patch kinds (AC1.1). Red when headerSources returns [] — the rename's source is never copied.
test('AC1.1: a rename-with-content-change patch stacks cleanly (source copied from the header)', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const rename = stage(dir, 'rename-1.patch', renameDiff(t));
  const r = checkStack({ worktree: fx.dir, patches: [rename], target: rename });
  assert.equal(r.ok, true);
  assert.deepEqual(r.skipped, []);
});

test('AC1.1: two patches creating the same new file conflict, naming both', (t) => {
  const fx = gitFixture(t);
  const dir = stagedDir(t);
  const creating = (content) => captureFrom(t, {}, (c) => { write(c, 'g.txt', content); c.runOk('add', '-N', 'g.txt'); });
  const n1 = stage(dir, 'new-1.patch', creating('one\n'));
  const n2 = stage(dir, 'new-2.patch', creating('two\n'));
  const r = checkStack({ worktree: fx.dir, patches: [n1, n2], target: n2 });
  assert.equal(r.ok, false);
  assert.equal(r.targetConflict.patch, 'new-2.patch');
  assert.equal(r.targetConflict.conflictsWith, 'new-1.patch');
  assert.match(r.targetConflict.error, /already exists/);
});

test('AC1.1: an edit stacked on a patch that deletes the file conflicts with the deleter', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', deleteDiff(t));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  const r = checkStack({ worktree: fx.dir, patches: [r1, r2], target: r2 });
  assert.equal(r.ok, false);
  assert.equal(r.targetConflict.patch, 'review-2.patch');
  assert.equal(r.targetConflict.conflictsWith, 'review-1.patch');
});

test('AC1.1: a full-index binary patch applies; a binary diff without --binary is skipped with git\'s error', (t) => {
  const files = { 'f.txt': NINE, 'bin.dat': Buffer.from([0, 1, 2, 3, 255, 0, 7]) };
  const fx = repoWith(t, files);
  const dir = stagedDir(t);
  const edit = (c) => write(c, 'bin.dat', Buffer.from([0, 1, 9, 3, 255, 0, 7, 8]));
  const full = stage(dir, 'binary-1.patch', captureFrom(t, files, edit, ['diff', '--binary']));
  assert.equal(checkStack({ worktree: fx.dir, patches: [full], target: full }).ok, true);
  const plain = stage(dir, 'binary-2.patch', captureFrom(t, files, edit));
  const r = checkStack({ worktree: fx.dir, patches: [plain], target: plain });
  assert.equal(r.ok, false);
  assert.equal(r.targetUnapplicable, true);
  assert.deepEqual(r.skipped.map((s) => s.patch), ['binary-2.patch']);
  assert.match(r.skipped[0].error, /without full index line/);
});

// rederive branches (AC1.1)
test('AC1.1: rederive reports a target already satisfied by an earlier patch', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 }), { ok: false, reason: 'already satisfied by an earlier patch' });
});

test('AC1.1: rederive refuses an unsafe copied path', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const p = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [p], target: p, git: numstatReporting('../escape.txt', []) }),
    { ok: false, reason: 'unsafe path ../escape.txt' });
});

test('AC1.1: rederive throws when the target is not in patches', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const r1 = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l2', 'L2')));
  const r2 = stage(dir, 'review-2.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  assert.throws(() => rederive({ worktree: fx.dir, patches: [r1], target: r2 }), /is not in patches/);
});

test('AC1.1: a multi-file target reports the file that conflicts, not the one that merged', (t) => {
  const files = { 'f.txt': NINE, 'g.txt': NINE };
  const fx = repoWith(t, files);
  const dir = stagedDir(t);
  const edit = (f, g) => (c) => {
    write(c, 'f.txt', NINE.replace(`${f[0]}\n`, `${f[1]}\n`));
    write(c, 'g.txt', NINE.replace(`${g[0]}\n`, `${g[1]}\n`));
  };
  const r1 = stage(dir, 'review-1.patch', captureFrom(t, files, edit(['l2', 'L2'], ['l5', 'P5'])));
  const r2 = stage(dir, 'review-2.patch', captureFrom(t, files, edit(['l5', 'L5'], ['l5', 'T5'])));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [r1, r2], target: r2 }), { ok: false, reason: 'conflict in g.txt' });
});

test('AC1.1: rederive refuses a rename and a delete as non-modification hunks', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const rename = stage(dir, 'rename-1.patch', renameDiff(t));
  const del = stage(dir, 'delete-1.patch', deleteDiff(t));
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [rename], target: rename }), { ok: false, reason: 'non-modification hunk' });
  assert.deepEqual(rederive({ worktree: fx.dir, patches: [del], target: del }), { ok: false, reason: 'non-modification hunk' });
});

test('AC1.1: a numstat or summary failure is reported with git\'s first line', (t) => {
  const fx = gitFixture(t, NINE);
  const dir = stagedDir(t);
  const p = stage(dir, 'review-1.patch', captureDiff(t, NINE, editLine('l5', 'L5')));
  const failing = (flag) => gitIntercepting((a) => (a[0] === 'apply' && a[1] === flag ? { status: 1, stdout: '', stderr: 'error: corrupt patch at line 9\n' } : null));
  for (const flag of ['--summary', '--numstat']) {
    assert.deepEqual(rederive({ worktree: fx.dir, patches: [p], target: p, git: failing(flag) }), { ok: false, reason: 'error: corrupt patch at line 9' }, flag);
  }
});

// #5846: the stack-check fixtures are templates (#5772) — a warm-up call may build, a further call starts no
// git process, and a copy carries the repo-local config. They live here because this file's own tests build
// gitFixture and repoWith templates; the Latin-1-only and g.txt variants are built by these tests alone.
for (const [name, make] of [
  ['stack-check gitFixture(BASE)', () => gitFixture(null)],
  ['stack-check gitFixture(Latin-1 bytes)', () => gitFixture(null, Buffer.from('caf\xe9\n', 'latin1'))],
  ['stack-check repoWith(files)', () => repoWith(null, { 'g.txt': 'one\n', 'bin.dat': Buffer.from([0, 1, 255]) })],
]) {
  test(`AC3.1: ${name}: a second call starts no git process`, (t) => {
    warmCallStartsNoGit(make, { track: (r) => t.after(() => fs.rmSync(r.dir, { recursive: true, force: true })) });
  });
}

test('AC4.1: a stack-check fixture copy carries maintenance.auto=false and gc.auto=0 in its own config', (t) => {
  const fx = gitFixture(null);
  t.after(() => fs.rmSync(fx.dir, { recursive: true, force: true }));
  assert.strictEqual(fx.git('config', '--local', 'maintenance.auto').stdout.trim(), 'false');
  assert.strictEqual(fx.git('config', '--local', 'gc.auto').stdout.trim(), '0');
  assert.strictEqual(fx.git('config', '--local', 'user.email').stdout.trim(), 'stack-check@example.invalid');
});

test('#4271 AC3: gitEnv builds on git-exec.js repoPinnedEnv, so a name that list drops is dropped too', () => {
  const gitExecPath = require.resolve('../../../plugin/bin/lib/hooks/git-exec');
  const stackPath = require.resolve('../../../plugin/bin/lib/staged-patch/stack-check');
  const savedGitExec = require.cache[gitExecPath];
  const savedStack = require.cache[stackPath];
  try {
    const sentinel = 'GIT_4271_SENTINEL';
    require.cache[gitExecPath] = {
      id: gitExecPath, filename: gitExecPath, loaded: true,
      exports: { repoPinnedEnv: (env) => { const out = { ...env }; delete out[sentinel]; return out; } },
    };
    delete require.cache[stackPath];
    const fresh = require(stackPath);
    const input = { PATH: '/bin', [sentinel]: 'x' };
    const env = fresh.gitEnv({ platform: 'linux', devNull: '/dev/null', env: input });
    assert.equal(sentinel in env, false);
    assert.equal(env.PATH, '/bin');
    assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
    assert.equal(sentinel in input, true, 'the caller env is not mutated');
  } finally {
    if (savedGitExec) require.cache[gitExecPath] = savedGitExec; else delete require.cache[gitExecPath];
    if (savedStack) require.cache[stackPath] = savedStack; else delete require.cache[stackPath];
  }
});
