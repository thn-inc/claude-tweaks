// tests/hooks-run-dir-resolve.test.js
//
// #692: bin/lib/hooks/run-dir-resolve.js — the pure resolver behind
// `node bin/hooks.js resolve-run-dir`. Implements _shared/run-dir-resolution.md's
// resolution order (env var with adoption-time anchoring check -> newest
// matching dir -> standalone fallback) on top of worktree-detect.js's
// mainCheckoutRoot(), so a skill step can get the anchored $RUN_ROOT/run
// directory without ever composing it from a relative path inside whatever
// worktree happens to be cwd ([IL-127]).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { scratchDir } = require('./helpers/tmp-dir');
const path = require('path');
const { gitRepo, linkedWorktreeOf, harnessWorktreeOf, fixtureGit } = require('./helpers/git-fixtures');
const { resolve, formatTimestamp, adoptionRefusal } = require('../plugin/bin/lib/hooks/run-dir-resolve');
const { ownerBlock } = require('../plugin/bin/lib/hooks/context');
const { runLiveness } = require('../plugin/bin/lib/run-liveness');
const { closeRunState } = require('../plugin/bin/lib/hooks/close-run-state');

function mkRunDir(main, name) {
  const dir = path.join(main, '.claude-tweaks', 'pipelines', name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function writeRunState(dir, state) {
  fs.writeFileSync(path.join(dir, 'run-state.json'), JSON.stringify(state));
}

function mkArchived(main, name) {
  const dir = path.join(main, '.claude-tweaks', 'pipelines', 'archive', name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

test('main-checkout cwd, spec-slug matches an existing run: resolves that run\'s absolute path', () => {
  const main = gitRepo();
  const run = mkRunDir(main, '2026-01-01T000000-spec-42');
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-42' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, run);
  assert.strictEqual(out.created, false);
});

test('linked-worktree cwd, no env var: still resolves a matching run under the MAIN checkout, not the worktree', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const run = mkRunDir(main, '2026-01-01T000000-spec-99');
  const out = resolve({ cwd: wt, env: {}, specSlug: 'spec-99' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, run);
});

test('env var pointing into a linked worktree is rejected, not adopted', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const trapped = mkRunDir(wt, '2026-01-01T000000-spec-7'); // lives in the WORKTREE, not main
  const out = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: trapped }, specSlug: 'spec-7' });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.path, null);
  assert.match(out.message, /shadow|linked worktree/i);
  assert.match(out.message, new RegExp(trapped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('env var pointing into a linked worktree NESTED inside the main checkout (.claude/worktrees/<name>) is rejected, not adopted by a path-prefix false positive', () => {
  const main = gitRepo();
  const wt = harnessWorktreeOf(main, 'nested-wt');
  const trapped = mkRunDir(wt, '2026-01-01T000000-spec-8'); // physically under `main` on disk, but inside the linked worktree's own checkout
  const out = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: trapped }, specSlug: 'spec-8' });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.path, null);
  assert.match(out.message, /shadow|linked worktree/i);
});

test('#6421: a .claude-tweaks/pipelines/../.. escape or the bare pipelines dir is not adopted — only the isUnderPipelines guard rejects them', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const run = mkRunDir(main, '2026-01-01T000000-spec-6424');
  fs.mkdirSync(path.join(main, 'zz6424-escape'));
  const escaped = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: '.claude-tweaks/pipelines/../../zz6424-escape' }, specSlug: 'spec-6424' });
  assert.strictEqual(escaped.ok, true, escaped.message);
  assert.strictEqual(escaped.path, run);
  // The bare pipelines dir is the anchored form but not a run dir: refused without a cwd read, so Step 2 picks.
  const bare = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: '.claude-tweaks/pipelines' }, specSlug: 'spec-6424' });
  assert.strictEqual(bare.ok, true, bare.message);
  assert.strictEqual(bare.path, run);
});

test('#6421: only the `/`-separated form is anchored — a backslash spelling is not adopted from the main checkout', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const id = '2026-01-01T000000-spec-6427';
  mkRunDir(main, id);
  const newer = mkRunDir(main, '2026-02-01T000000-spec-6427'); // Step 2's pick once the value is not adopted
  const out = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: `.claude-tweaks\\pipelines\\${id}` }, specSlug: 'spec-6427' });
  assert.strictEqual(out.ok, true, out.message);
  assert.strictEqual(out.path, newer);
});

test('#6421: a .claude-tweaks/<other>/ spelling that normalizes into pipelines/ is not the anchored form — only the second-segment check rejects it', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  mkRunDir(main, '2026-01-01T000000-spec-6425');
  const newer = mkRunDir(main, '2026-02-01T000000-spec-6425'); // Step 2's pick if the value is not adopted
  fs.mkdirSync(path.join(main, '.claude-tweaks', 'zz6425'));
  const out = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: '.claude-tweaks/zz6425/../pipelines/2026-01-01T000000-spec-6425' }, specSlug: 'spec-6425' });
  assert.strictEqual(out.ok, true, out.message);
  assert.strictEqual(out.path, newer);
});

test('#6421: a refused .claude-tweaks/pipelines/ value is never read against the process cwd', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const newer = mkRunDir(main, '2026-02-01T000000-spec-6426'); // Step 2's pick once the value is not adopted
  const shadowCwd = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'ct-6426-')));
  const id = '2026-01-01T000000-spec-6426';
  mkRunDir(shadowCwd, id); // a same-named shadow under the process cwd, absent from the main checkout
  fs.mkdirSync(path.join(shadowCwd, 'zz6426-escape'));
  const prev = process.cwd();
  process.chdir(shadowCwd);
  try {
    for (const val of [`.claude-tweaks/pipelines/${id}`, '.claude-tweaks/pipelines/../../zz6426-escape']) {
      const out = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: val }, specSlug: 'spec-6426' });
      assert.strictEqual(out.ok, true, `${val}: ${out.message}`);
      assert.strictEqual(out.path, newer, val);
    }
  } finally {
    process.chdir(prev);
    fs.rmSync(shadowCwd, { recursive: true, force: true });
  }
});

test('env var anchored under the main checkout is accepted, even when invoked from a worktree', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const run = mkRunDir(main, '2026-01-01T000000-spec-5');
  const out = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: run }, specSlug: 'spec-5' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, run);
});

test('#6421: a relative .claude-tweaks/pipelines PIPELINE_RUN_DIR adopts the main checkout run dir from a linked worktree', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const run = mkRunDir(main, '2026-01-01T000000-spec-6421');
  // A newer same-slug run proves the result is Step 1's adoption, not Step 2's newest match.
  mkRunDir(main, '2026-02-01T000000-spec-6421');
  const rel = '.claude-tweaks/pipelines/2026-01-01T000000-spec-6421';
  const out = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: rel }, specSlug: 'spec-6421' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, run);
  assert.strictEqual(out.created, false);
});

test('#6421: a .claude-tweaks/.. escape out of pipelines/ is not the anchored form — never adopted from the main checkout', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const run = mkRunDir(main, '2026-01-01T000000-spec-6423');
  fs.mkdirSync(path.join(main, 'zz6423-escape'));
  const out = resolve({ cwd: wt, env: { PIPELINE_RUN_DIR: '.claude-tweaks/../zz6423-escape' }, specSlug: 'spec-6423' });
  assert.strictEqual(out.ok, true, out.message);
  assert.strictEqual(out.path, run);
});

test('env var pointing at a directory that does not exist on disk falls through silently to step 2', () => {
  const main = gitRepo();
  const run = mkRunDir(main, '2026-01-01T000000-spec-11');
  const missing = path.join(main, '.claude-tweaks', 'pipelines', 'does-not-exist');
  const out = resolve({ cwd: main, env: { PIPELINE_RUN_DIR: missing }, specSlug: 'spec-11' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, run);
});

test('nothing resolves and --create is not passed: exits non-zero (ok:false), never creates a directory', () => {
  const main = gitRepo();
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-no-match' });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.created, false);
  const pipelinesDir = path.join(main, '.claude-tweaks', 'pipelines');
  assert.ok(!fs.existsSync(pipelinesDir), 'must never create .claude-tweaks/pipelines/ as a side effect of a failed resolution');
});

test('newest match wins when multiple directories match the spec-slug', () => {
  const main = gitRepo();
  mkRunDir(main, '2026-01-01T000000-spec-3');
  const newer = mkRunDir(main, '2026-06-01T000000-spec-3');
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-3' });
  assert.strictEqual(out.path, newer);
});

// #3865: the slug matches a whole `-`-delimited name segment, never a substring —
// `spec-378` must not adopt a `spec-3784` run dir (or a `spec-3784-3790` multi-spec one).
test('#3865: spec-378 resolves its own run dir, not a newer spec-3784 / spec-3784-3790 run dir that contains it as a prefix', () => {
  const main = gitRepo();
  const own = mkRunDir(main, '2026-01-01T000000-spec-378');
  mkRunDir(main, '2026-06-01T000000-spec-3784');
  mkRunDir(main, '2026-07-01T000000-spec-3784-3790');
  const out378 = resolve({ cwd: main, env: {}, specSlug: 'spec-378' });
  assert.strictEqual(out378.ok, true);
  assert.strictEqual(out378.path, own);
  const out3784 = resolve({ cwd: main, env: {}, specSlug: 'spec-3784' });
  assert.strictEqual(out3784.path, path.join(main, '.claude-tweaks', 'pipelines', '2026-07-01T000000-spec-3784-3790'));
});

test('#3865: spec-378 with no run dir of its own does not adopt a spec-3784 run dir — resolves ok:false', () => {
  const main = gitRepo();
  mkRunDir(main, '2026-06-01T000000-spec-3784');
  mkRunDir(main, '2026-07-01T000000-spec-3784-3790');
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-378' });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
});

test('#3865: a multi-spec run dir that leads with spec-378 (spec-378-379) is still matched by spec-378', () => {
  const main = gitRepo();
  const multi = mkRunDir(main, '2026-03-01T000000-spec-378-379');
  mkRunDir(main, '2026-06-01T000000-spec-3784');
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-378' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, multi);
});

test('#3865: the slug must start at a name segment — subspec-378 is not a spec-378 run dir; a lone spec-3784 dir resolves for spec-3784', () => {
  const main = gitRepo();
  mkRunDir(main, '2026-06-01T000000-subspec-378');
  const lone = mkRunDir(main, '2026-06-02T000000-spec-3784');
  assert.strictEqual(resolve({ cwd: main, env: {}, specSlug: 'spec-378' }).ok, false);
  assert.strictEqual(resolve({ cwd: main, env: {}, specSlug: 'spec-3784' }).path, lone);
});

test('#3865: a -standalone suffixed run dir still matches its slug, and a slug with regex metacharacters matches literally', () => {
  const main = gitRepo();
  const standalone = mkRunDir(main, '2026-06-01T000000-dispatch-standalone');
  assert.strictEqual(resolve({ cwd: main, env: {}, specSlug: 'dispatch-standalone' }).path, standalone);
  const dotted = mkRunDir(main, '2026-06-02T000000-release.1');
  mkRunDir(main, '2026-06-03T000000-releaseX1');
  assert.strictEqual(resolve({ cwd: main, env: {}, specSlug: 'release.1' }).path, dotted);
});

// #1962: a matching run dir left behind by an abandoned prior attempt (its
// PR closed unmerged, the reconciler's archive sweep skipped it with
// reason no-branch) must never be silently adopted by step 2's slug match —
// it would inherit a closed PR number, a stale config.yml, stale staged/
// items, and a foreign claim runId (this record's own Current State).
test('#1962: step 2 skips a matching run dir whose run-state.json status is interrupted, falling through to create', () => {
  const main = gitRepo();
  const stale = mkRunDir(main, '2026-01-01T000000-record-1302');
  writeRunState(stale, { status: 'interrupted', worktree: null, pr: { number: 42, branch: 'worktree-record-1302' } });
  const out = resolve({
    cwd: main, env: {}, specSlug: 'record-1302', create: true,
    now: new Date('2026-06-01T12:00:00Z'),
  });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.notStrictEqual(out.path, stale);
});

test('#1962: step 2 skips a matching run dir whose status is active but the stamped worktree no longer exists on disk', () => {
  const main = gitRepo();
  const stale = mkRunDir(main, '2026-01-01T000000-record-733');
  writeRunState(stale, { status: 'active', worktree: path.join(main, '.claude', 'worktrees', 'gone-record-733') });
  const out = resolve({ cwd: main, env: {}, specSlug: 'record-733', create: true, now: new Date('2026-06-01T00:00:00Z') });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.notStrictEqual(out.path, stale);
});

test('#1962: step 2 still adopts a matching run dir that is genuinely active with a live worktree', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const live = mkRunDir(main, '2026-01-01T000000-record-1442');
  writeRunState(live, { status: 'active', worktree: wt });
  const out = resolve({ cwd: main, env: {}, specSlug: 'record-1442' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, false);
  assert.strictEqual(out.path, live);
});

// #2838: a mint-only `--create` call (no --standalone) must never adopt an
// existing same-slug directory, dead OR alive — including one a live sibling
// session minted seconds earlier. Before this fix, Step 2 ran unconditionally
// whenever --spec-slug was given, so this exact scenario silently returned
// the sibling's directory instead of minting a fresh one, handing both
// sessions the same run dir and worktree (this record's own Current State).
test('#2838: --create with --spec-slug never adopts an existing LIVE same-slug directory — always mints fresh', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const sibling = mkRunDir(main, '2026-01-01T000000-record-2785');
  writeRunState(sibling, { status: 'active', worktree: wt }); // a genuinely live sibling run
  const out = resolve({
    cwd: main, env: {}, specSlug: 'record-2785', create: true,
    now: new Date('2026-06-01T12:00:00Z'),
  });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.notStrictEqual(out.path, sibling);
  assert.strictEqual(path.basename(out.path), '2026-06-01T120000-record-2785');
});

// Without --create, the read-only resolution caller must keep today's
// adopt-newest-matching behavior exactly (AC "Read-only resolve-run-dir
// callers ... keep their current adopt-newest-matching behavior") — the
// #2838 guard above is scoped to --create only.
test('#2838: without --create, a matching directory is still adopted as before (read-only callers unaffected)', () => {
  const main = gitRepo();
  const run = mkRunDir(main, '2026-01-01T000000-record-2786');
  const out = resolve({ cwd: main, env: {}, specSlug: 'record-2786' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, false);
  assert.strictEqual(out.path, run);
});

// A `--create --standalone --spec-slug` call (release/wrap-up's own shape)
// is unaffected by the #2838 guard — it is scoped to --standalone-absent
// mint calls only.
test('#2838: --create with --standalone AND --spec-slug is unaffected by the mint-only guard', () => {
  const main = gitRepo();
  const out = resolve({
    cwd: main, env: {}, specSlug: 'release', standalone: 'release', create: true,
    now: new Date('2026-03-04T05:06:07Z'),
  });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.strictEqual(path.basename(out.path), '2026-03-04T050607-release-standalone');
});

// #2870: a legacy non-canonical name (no `YYYY-MM-DDT` run-id prefix, no
// run-state.json) string-sorts AFTER every canonical run-id, so Step 2 adopted
// it as "newest" forever. Step 2 now only considers canonical run-id names.
const STALE_NON_CANONICAL = '20260911T131119-backlog-standalone';

function mkStaleNonCanonical(main) {
  const dir = mkRunDir(main, STALE_NON_CANONICAL);
  fs.writeFileSync(path.join(dir, 'decisions.md'), '## /backlog\n- AUTO 15:11:19 — refine #1894: stale\n');
  return dir;
}

test('#2870: --create with --spec-slug never hands back a non-canonical dir lacking run-state.json — mints fresh', () => {
  const main = gitRepo();
  const stale = mkStaleNonCanonical(main);
  const out = resolve({
    cwd: main, env: {}, specSlug: 'backlog-standalone', create: true,
    now: new Date('2026-10-01T12:00:00Z'),
  });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.notStrictEqual(out.path, stale);
  assert.strictEqual(path.basename(out.path), '2026-10-01T120000-backlog-standalone');
});

test('#2870: read-only resolution prefers an older canonical match over a non-canonical name that string-sorts last', () => {
  const main = gitRepo();
  mkStaleNonCanonical(main);
  const canonical = mkRunDir(main, '2026-09-20T080000-backlog-standalone');
  const out = resolve({ cwd: main, env: {}, specSlug: 'backlog-standalone' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, false);
  assert.strictEqual(out.path, canonical);
});

test('#2870: read-only resolution never adopts a non-canonical dir even when it is the only match', () => {
  const main = gitRepo();
  mkStaleNonCanonical(main);
  const out = resolve({ cwd: main, env: {}, specSlug: 'backlog-standalone' });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
  assert.strictEqual(out.created, false);
});

test('#1962: step 2 falls through to the next-newest match when the newest is dead', () => {
  const main = gitRepo();
  const older = mkRunDir(main, '2026-01-01T000000-record-91');
  const newer = mkRunDir(main, '2026-06-01T000000-record-91');
  writeRunState(newer, { status: 'interrupted' });
  const out = resolve({ cwd: main, env: {}, specSlug: 'record-91' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, false);
  assert.strictEqual(out.path, older);
});

test('AC4.1 AC4.2: adoptionRefusal on a bare mkdir-only mint (no run-state.json) is adoptable and never throws', () => {
  const main = gitRepo();
  const bare = mkRunDir(main, '2026-01-01T000000-record-1');
  let reason;
  assert.doesNotThrow(() => { reason = adoptionRefusal(bare); });
  assert.strictEqual(reason, null);
});

test('AC4.1 AC4.2: adoptionRefusal on a malformed run-state.json is refused as unreadable rather than throwing', () => {
  const main = gitRepo();
  const dir = mkRunDir(main, '2026-01-01T000000-record-2');
  fs.writeFileSync(path.join(dir, 'run-state.json'), '{not json');
  let reason;
  assert.doesNotThrow(() => { reason = adoptionRefusal(dir); });
  assert.strictEqual(reason, 'unreadable-run-state');
});

// #4419: adoption is not a liveness verdict. An `active` run whose worktree survives but
// whose owner process is gone is exactly a crash a resuming session must adopt.
test('AC3.1 AC3.2 #4419: step 2 adopts an active run whose worktree survives but whose owner pid is gone (crash-resume)', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  // Backdate the worktree's last commit so no liveness probe reads the run as live.
  const old = '2026-01-01T00:00:00Z';
  fixtureGit(['-C', wt, 'commit', '-q', '--allow-empty', '-m', 'old'], {
    env: { ...process.env, GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old },
  });
  const crashed = mkRunDir(main, '2026-01-01T000000-record-4419');
  fs.writeFileSync(path.join(crashed, 'events.jsonl'), '');
  const owner = ownerBlock({
    sessionId: 'crashed-session',
    now: Date.parse(old),
    deps: {
      resolveOwnerPid: () => ({ pid: 2147483646, pidSource: 'env' }),
      pidStartTime: () => 'T1',
    },
  });
  writeRunState(crashed, { status: 'active', worktree: wt, sessionId: 'crashed-session', owner });
  // Precondition: liveness itself reads this run as dead (owner pid gone), so the adoption
  // assertions below pin the ruling rather than a fixture that liveness would call live.
  assert.strictEqual(runLiveness(crashed).verdict, 'dead');
  const out = resolve({ cwd: main, env: {}, specSlug: 'record-4419' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, false);
  assert.strictEqual(out.path, crashed);
});

// #4151: step 2 refuses what `/claude-tweaks:release`'s inline adoption guard used to refuse
// (terminal status, `createdBy: release-standalone`), plus an unreadable run-state.json — via
// `adoptionRefusal`, which `newestMatch` consults for its refusal reasons, the #1962
// unresumable check among them.
test('#4151 AC1.1: adoptionRefusal names each refusal reason', () => {
  const main = gitRepo();
  let count = 0;
  const fresh = () => {
    count += 1;
    return mkRunDir(main, `2026-01-01T0000${String(count).padStart(2, '0')}-record-refusal`);
  };
  const withState = (state) => { const d = fresh(); writeRunState(d, state); return d; };
  const withRaw = (raw) => { const d = fresh(); fs.writeFileSync(path.join(d, 'run-state.json'), raw); return d; };
  const withDirAsFile = () => { const d = fresh(); fs.mkdirSync(path.join(d, 'run-state.json')); return d; };

  assert.strictEqual(adoptionRefusal(withState({ status: 'clean' })), 'terminal');
  assert.strictEqual(adoptionRefusal(withState({ status: 'closed' })), 'terminal');
  assert.strictEqual(adoptionRefusal(withState({ status: 'active', createdBy: 'release-standalone' })), 'release-standalone');
  assert.strictEqual(adoptionRefusal(withState({ createdBy: 'release-standalone' })), 'release-standalone');
  assert.strictEqual(adoptionRefusal(withRaw('{not json')), 'unreadable-run-state');
  assert.strictEqual(adoptionRefusal(withRaw('null')), 'unreadable-run-state');
  assert.strictEqual(adoptionRefusal(withRaw('[]')), 'unreadable-run-state');
  assert.strictEqual(adoptionRefusal(withDirAsFile()), 'unreadable-run-state');
  assert.strictEqual(adoptionRefusal(withState({ status: 'interrupted' })), 'dead');
  assert.strictEqual(adoptionRefusal(withState({ status: 'active' })), null);
  assert.strictEqual(adoptionRefusal(withState({})), null);
  assert.strictEqual(adoptionRefusal(withState({ status: 5 })), null);
  assert.strictEqual(adoptionRefusal(withState({ status: 'active', createdBy: 'flow' })), null);
  assert.strictEqual(adoptionRefusal(fresh()), null);
});

function assertReleaseSlugUnresolved(main) {
  const out = resolve({ cwd: main, env: {}, specSlug: 'release' });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
}

test('#4151 AC1.1: --spec-slug release never returns a terminal release dir', () => {
  const main = gitRepo();
  const dir = mkRunDir(main, '2026-10-01T100000-release-standalone');
  writeRunState(dir, { status: 'clean', createdBy: 'release-standalone' });
  assertReleaseSlugUnresolved(main);
});

test('#4151 AC1.1: --spec-slug release never returns an active release-standalone dir', () => {
  const main = gitRepo();
  const dir = mkRunDir(main, '2026-10-01T100000-release-standalone');
  writeRunState(dir, { status: 'active', createdBy: 'release-standalone' });
  assertReleaseSlugUnresolved(main);
});

test('#4151 AC1.1: --spec-slug release never returns a dir whose run-state.json cannot be parsed', () => {
  const main = gitRepo();
  const dir = mkRunDir(main, '2026-10-01T100000-release');
  fs.writeFileSync(path.join(dir, 'run-state.json'), '{not json');
  assertReleaseSlugUnresolved(main);
});

test('#4151: a refused newest match falls through to an older adoptable one', () => {
  const main = gitRepo();
  const older = mkRunDir(main, '2026-01-01T000000-record-77');
  const newer = mkRunDir(main, '2026-06-01T000000-record-77');
  writeRunState(newer, { status: 'clean' });
  const out = resolve({ cwd: main, env: {}, specSlug: 'record-77' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, older);
});

test('#4151: step 1 PIPELINE_RUN_DIR is never refused, even when terminal and release-standalone', () => {
  const main = gitRepo();
  const dir = mkRunDir(main, '2026-10-02T100000-supplied');
  writeRunState(dir, { status: 'clean', createdBy: 'release-standalone' });
  const out = resolve({ cwd: main, env: { PIPELINE_RUN_DIR: dir }, specSlug: 'release' });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(fs.realpathSync(out.path), fs.realpathSync(dir));
});

test('#4151: --create --standalone with --spec-slug mints fresh past a refused match', () => {
  const main = gitRepo();
  const dir = mkRunDir(main, '2026-01-01T000000-record-88');
  writeRunState(dir, { status: 'clean' });
  const out = resolve({
    cwd: main, env: {}, specSlug: 'record-88', standalone: 'record-88', create: true,
    now: new Date('2026-06-01T12:00:00Z'),
  });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.strictEqual(path.basename(out.path), '2026-06-01T120000-record-88-standalone');
});

test('standalone fallback with --create mints a directory with decisions.md and staged/, matching the reference snippet', () => {
  const main = gitRepo();
  const out = resolve({
    cwd: main, env: {}, standalone: 'tidy', create: true,
    now: new Date('2026-03-04T05:06:07Z'),
  });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.strictEqual(path.basename(out.path), '2026-03-04T050607-tidy-standalone');
  assert.ok(fs.statSync(out.path).isDirectory());
  assert.ok(fs.statSync(path.join(out.path, 'staged')).isDirectory());
  assert.ok(fs.existsSync(path.join(out.path, 'decisions.md')));
});

// #4807: a caller passing a name already ending in `-standalone` (seen 3 times in ~1000 runs,
// e.g. `--standalone backlog-standalone`) minted `{ts}-backlog-standalone-standalone`.
test('AC1.1 #4807: --standalone with a name already ending in -standalone is not suffixed twice', () => {
  const main = gitRepo();
  const now = new Date('2026-03-04T05:06:07Z');
  const out = resolve({ cwd: main, env: {}, standalone: 'backlog-standalone', create: true, now });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.strictEqual(path.basename(out.path), '2026-03-04T050607-backlog-standalone');
  assert.ok(fs.statSync(path.join(out.path, 'staged')).isDirectory());
  // Only a trailing `-standalone` segment counts: a leading `standalone-x` (no leading dash)
  // and a mid-name `-standalone-x` segment are both still suffixed.
  const mid = resolve({ cwd: gitRepo(), env: {}, standalone: 'standalone-x', create: true, now });
  assert.strictEqual(path.basename(mid.path), '2026-03-04T050607-standalone-x-standalone');
  const midDash = resolve({ cwd: gitRepo(), env: {}, standalone: 'backlog-standalone-x', create: true, now });
  assert.strictEqual(path.basename(midDash.path), '2026-03-04T050607-backlog-standalone-x-standalone');
  // The bare word `standalone` has no leading dash, so it is suffixed (`endsWith('standalone')` would not).
  const bare = resolve({ cwd: gitRepo(), env: {}, standalone: 'standalone', create: true, now });
  assert.strictEqual(path.basename(bare.path), '2026-03-04T050607-standalone-standalone');
});

// #848: record #764's run dir was minted as `20260817T173343-spec-764` — no
// dashes — invisible to context.js's RUN_ID_RE-filtered enumeration.
// formatTimestamp is the one implementation every one of the three mint
// sites (flow/claim-targets.md Step 2.8, flow/manifesto.md, dispatch/SKILL.md
// Step 4) now reaches through `resolve-run-dir --create`, so pinning its
// output shape here — rather than only the mint sites' own prose citation —
// mechanically guarantees AC1 at the one place the format is actually
// produced, regardless of what any given skill's prose says.
test('formatTimestamp always produces a dash-containing YYYY-MM-DDTHHMMSS timestamp (#848)', () => {
  assert.strictEqual(formatTimestamp(new Date('2026-03-04T05:06:07Z')), '2026-03-04T050607');
  // Single-digit month/day/hour/minute/second all zero-pad — the exact seam
  // a hand-typed `date -u +%Y%m%dT%H%M%S` (dashes dropped) could otherwise
  // diverge from without a caller noticing.
  assert.strictEqual(formatTimestamp(new Date('2026-01-02T03:04:05Z')), '2026-01-02T030405');
  assert.match(formatTimestamp(new Date('2026-08-17T17:33:43Z')), /^\d{4}-\d{2}-\d{2}T\d{6}$/);
});

test('plain spec-slug fallback with --create mkdir-only mints a bare run directory (the /flow and /dispatch mint shape) — no decisions.md/staged', () => {
  const main = gitRepo();
  const out = resolve({
    cwd: main, env: {}, specSlug: 'spec-88', create: true,
    now: new Date('2026-03-04T05:06:07Z'),
  });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.strictEqual(path.basename(out.path), '2026-03-04T050607-spec-88');
  assert.ok(fs.statSync(out.path).isDirectory());
  assert.ok(!fs.existsSync(path.join(out.path, 'decisions.md')), 'the mkdir-only mint shape must not pre-populate decisions.md');
  assert.ok(!fs.existsSync(path.join(out.path, 'staged')), 'the mkdir-only mint shape must not pre-populate staged/');
  const manifest = JSON.parse(fs.readFileSync(path.join(out.path, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.v, 1);
  assert.strictEqual(manifest.runId, path.basename(out.path));
  assert.strictEqual(manifest.lane, 'unknown');
  assert.strictEqual(manifest.ceremonyProfile, null);
});

// #5903: the mint gathers the run-start facts itself — policy hash, base commit, model profile.
test('#5903: a --create mint records the policy hash, the integration tip as baseCommit, and the model profile', () => {
  const main = gitRepo({ branch: 'main' });
  fixtureGit(['-C', main, 'update-ref', 'refs/remotes/origin/main', 'HEAD']);
  fixtureGit(['-C', main, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
  const tip = String(fixtureGit(['-C', main, 'rev-parse', 'HEAD'])).trim();
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-89', create: true, now: new Date('2026-03-04T05:06:07Z') });
  assert.strictEqual(out.ok, true);
  const manifest = JSON.parse(fs.readFileSync(path.join(out.path, 'manifest.json'), 'utf8'));
  assert.match(manifest.policyHash, /^sha256:[0-9a-f]{64}$/);
  assert.strictEqual(manifest.baseCommit, tip);
  assert.ok(['economy', 'default', 'max-rigor'].includes(manifest.modelProfile.stance), JSON.stringify(manifest.modelProfile));
  assert.ok(Object.prototype.hasOwnProperty.call(manifest.modelProfile, 'ceiling'));
});

// #5903: the mint writes manifest.json beside the directory it creates.
test('#5903: --spec-slug drive-5 --create writes lane driver in manifest.json', () => {
  const main = gitRepo();
  const out = resolve({ cwd: main, env: {}, specSlug: 'drive-5', create: true, now: new Date('2026-03-04T05:06:07Z') });
  assert.strictEqual(out.ok, true);
  const manifest = JSON.parse(fs.readFileSync(path.join(out.path, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.lane, 'driver');
});

test('#5903: near-miss --spec-slug values (drive-5x, drive-) write lane unknown, not driver', () => {
  for (const specSlug of ['drive-5x', 'drive-']) {
    const main = gitRepo();
    const out = resolve({ cwd: main, env: {}, specSlug, create: true, now: new Date('2026-03-04T05:06:07Z') });
    assert.strictEqual(out.ok, true, specSlug);
    const manifest = JSON.parse(fs.readFileSync(path.join(out.path, 'manifest.json'), 'utf8'));
    assert.strictEqual(manifest.lane, 'unknown', specSlug);
  }
});

test('#5903: a mint with env {} (the driver\'s call shape) still writes a non-null pluginVersion', () => {
  const pluginRoot = scratchDir('ct-rdr-plugin-');
  fs.mkdirSync(path.join(pluginRoot, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'fixture', version: '9.8.7' }));
  const saved = process.env.CLAUDE_PLUGIN_ROOT;
  process.env.CLAUDE_PLUGIN_ROOT = pluginRoot;
  try {
    const main = gitRepo();
    const out = resolve({ cwd: main, env: {}, specSlug: 'drive-6', create: true, now: new Date('2026-03-04T05:06:07Z') });
    assert.strictEqual(out.ok, true);
    const manifest = JSON.parse(fs.readFileSync(path.join(out.path, 'manifest.json'), 'utf8'));
    assert.strictEqual(manifest.pluginVersion, '9.8.7');
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_PLUGIN_ROOT;
    else process.env.CLAUDE_PLUGIN_ROOT = saved;
  }
});

test('#5903: standalone mint still pre-populates staged/ and decisions.md and writes lane unknown', () => {
  const main = gitRepo();
  const out = resolve({ cwd: main, env: {}, standalone: 'tidy', create: true, now: new Date('2026-03-04T05:06:07Z') });
  assert.strictEqual(out.ok, true);
  assert.ok(fs.statSync(path.join(out.path, 'staged')).isDirectory());
  assert.ok(fs.existsSync(path.join(out.path, 'decisions.md')));
  const manifest = JSON.parse(fs.readFileSync(path.join(out.path, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.lane, 'unknown');
  assert.strictEqual(manifest.runId, path.basename(out.path));
});

test('#5903: standalone \'adhoc\' mint writes no manifest.json and still pre-populates staged/ and decisions.md', () => {
  const main = gitRepo();
  const out = resolve({ cwd: main, env: {}, standalone: 'adhoc', create: true, now: new Date('2026-03-04T05:06:07Z') });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.ok(fs.statSync(path.join(out.path, 'staged')).isDirectory());
  assert.ok(fs.existsSync(path.join(out.path, 'decisions.md')));
  assert.ok(!fs.existsSync(path.join(out.path, 'manifest.json')), 'a hook-stamped ad-hoc dir carries no manifest');
});

test('#5903: a standalone mint with any other name (tidy) still writes lane unknown', () => {
  const main = gitRepo();
  const out = resolve({ cwd: main, env: {}, standalone: 'tidy', create: true, now: new Date('2026-03-04T05:06:07Z') });
  const manifest = JSON.parse(fs.readFileSync(path.join(out.path, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.lane, 'unknown');
});

test('#5903: re-resolving an existing run writes no manifest and leaves an existing one byte-identical', () => {
  const main = gitRepo();
  // Resolution step 2 (a --standalone --spec-slug call adopts a matching run): no manifest appears.
  const bare = mkRunDir(main, '2026-01-01T000000-spec-31');
  const found = resolve({ cwd: main, env: {}, specSlug: 'spec-31', standalone: 'spec-31', create: true });
  assert.strictEqual(found.created, false);
  assert.strictEqual(found.path, bare);
  assert.ok(!fs.existsSync(path.join(bare, 'manifest.json')), 'finding an existing run must not write a manifest');
  // Resolution step 1 (PIPELINE_RUN_DIR): an existing manifest is left byte-identical.
  const withManifest = mkRunDir(main, '2026-01-01T000000-spec-32');
  const file = path.join(withManifest, 'manifest.json');
  fs.writeFileSync(file, '{"v":1,"keep":"me"}\n');
  const again = resolve({ cwd: main, env: { PIPELINE_RUN_DIR: withManifest }, specSlug: 'spec-32', create: true });
  assert.strictEqual(again.created, false);
  assert.strictEqual(again.path, withManifest);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"v":1,"keep":"me"}\n');
  const bareEnv = mkRunDir(main, '2026-01-01T000000-spec-33');
  const viaEnv = resolve({ cwd: main, env: { PIPELINE_RUN_DIR: bareEnv }, specSlug: 'spec-33', create: true });
  assert.strictEqual(viaEnv.created, false);
  assert.ok(!fs.existsSync(path.join(bareEnv, 'manifest.json')));
});

test('#5903: a manifest write failure does not change the resolve result', (t) => {
  const main = gitRepo();
  const realRename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (/manifest\.json\.tmp-\d+$/.test(String(from))) {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    }
    return realRename(from, to);
  });
  const stderr = [];
  t.mock.method(process.stderr, 'write', (chunk) => { stderr.push(String(chunk)); return true; });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-89', create: true, now: new Date('2026-03-04T05:06:07Z') });
  assert.strictEqual(stderr.length, 1, 'the dropped write leaves exactly one stderr line');
  assert.match(stderr[0], /^claude-tweaks: run-manifest: .*EACCES/);
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
  assert.strictEqual(path.basename(out.path), '2026-03-04T050607-spec-89');
  assert.ok(fs.statSync(out.path).isDirectory());
  assert.ok(!fs.existsSync(path.join(out.path, 'manifest.json')));
});

test('--create with neither --standalone nor --spec-slug fails loud (nothing to name the new directory)', () => {
  const main = gitRepo();
  const out = resolve({ cwd: main, env: {}, create: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.created, false);
});

test('--create with --standalone and --mode confirm (not auto) refuses to create', () => {
  const main = gitRepo();
  const out = resolve({ cwd: main, env: {}, standalone: 'tidy', mode: 'confirm', create: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.created, false);
  const pipelinesDir = path.join(main, '.claude-tweaks', 'pipelines');
  assert.ok(!fs.existsSync(pipelinesDir));
});

test('--create with --standalone and no --mode at all proceeds unconditionally (wrap-up\'s own exception — every mode, not just auto)', () => {
  const main = gitRepo();
  const out = resolve({ cwd: main, env: {}, standalone: 'record-42', create: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.created, true);
});

test('--root-only prints the anchored main checkout root, ignoring every other flag', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const out = resolve({ cwd: wt, env: {}, rootOnly: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, main);
  assert.strictEqual(out.created, false);
});

test('not a git repo at all: fails loud rather than silently resolving to something', () => {
  const os = require('os');
  const dir = scratchDir('ct-rdr-norepo-');
  const out = resolve({ cwd: dir, env: {} });
  assert.strictEqual(out.ok, false);
  assert.match(out.message, /git repo|not a git/i);
});

// #4677: `--archived` is a read-only fallback for `wrap-up/merge-mode.md`. wrap-up closes and
// archives a pr-first leave-open run before the human types `merge`, so the run the merge
// step needs may sit under archive/ (or be closed-but-unarchived) with its `pr` recorded.
test('#4677 AC1.1: --archived resolves an archived-only spec run carrying a pr object', () => {
  const main = gitRepo();
  const dir = mkArchived(main, '2026-01-01T000000-spec-42');
  writeRunState(dir, { status: 'clean', worktree: null, worktreeAtClose: '/gone', pr: { number: 7, url: 'u', branch: 'b' } });
  // The resolver never reads config.yml: AC1's `spec: 43` half is merge-mode.md's own binding step,
  // pinned by wrap-up-merge-mode-conformance.test.js's `record-binding` fact (plan-review ruling, Reading B).
  fs.writeFileSync(path.join(dir, 'config.yml'), 'spec: 42\n');
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-42', archived: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, dir);
  assert.strictEqual(out.created, false);
});

test('#4677: --archived adopts the archived run an inherited PIPELINE_RUN_DIR still names', () => {
  const main = gitRepo();
  const dir = mkArchived(main, '2026-01-06T000000-spec-61');
  writeRunState(dir, { status: 'clean', worktree: null, pr: { number: 16, url: 'u' } });
  const env = { PIPELINE_RUN_DIR: dir };
  const out = resolve({ cwd: main, env, specSlug: 'spec-61', archived: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, dir);
  assert.strictEqual(resolve({ cwd: main, env, specSlug: 'spec-61' }).ok, false);
});

test('#4677 AC1.1 real writer: a run closed by closeRunState then moved to archive/ resolves', () => {
  const main = gitRepo();
  const dir = mkRunDir(main, '2026-01-02T000000-spec-43');
  writeRunState(dir, { status: 'active', worktree: null, pr: { number: 8, url: 'u' } });
  const closed = closeRunState(dir, { explicit: true, callerIdentity: { sessionId: 's-4677' }, checkLiveWorktree: false });
  assert.strictEqual(closed.status, 'closed');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'run-state.json'), 'utf8')).status, 'clean');
  const archived = path.join(main, '.claude-tweaks', 'pipelines', 'archive', path.basename(dir));
  fs.mkdirSync(path.dirname(archived), { recursive: true });
  fs.renameSync(dir, archived);
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-43', archived: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, archived);
});

test('#4677 AC1.2: --archived skips an archived match with no pr object', () => {
  const main = gitRepo();
  writeRunState(mkArchived(main, '2026-01-01T000000-spec-44'), { status: 'clean' });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-44', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
});

test('#4677 AC2.1: a live match still wins over an archived one under --archived', () => {
  const main = gitRepo();
  const live = mkRunDir(main, '2026-01-01T000000-spec-45');
  const archived = mkArchived(main, '2026-02-01T000000-spec-45');
  writeRunState(archived, { status: 'clean', worktree: null, pr: { number: 3, url: 'u' } });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-45', archived: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, live);
});

test('#4677: without --archived an archived-only fixture stays unresolved', () => {
  const main = gitRepo();
  const dir = mkArchived(main, '2026-01-01T000000-spec-42');
  writeRunState(dir, { status: 'clean', worktree: null, pr: { number: 7, url: 'u', branch: 'b' } });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-42' });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
});

test('#4677: --archived with --create is refused before any mkdir, even with a valid PIPELINE_RUN_DIR', () => {
  const main = gitRepo();
  const pipelines = path.join(main, '.claude-tweaks', 'pipelines');
  const names = () => (fs.existsSync(pipelines) ? fs.readdirSync(pipelines) : []);
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-46', archived: true, create: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'archived-create');
  assert.ok(!names().some((n) => n.endsWith('-spec-46')), 'must never mint a spec-46 directory');
  const live = mkRunDir(main, '2026-01-07T000000-spec-46');
  const withEnv = resolve({ cwd: main, env: { PIPELINE_RUN_DIR: live }, specSlug: 'spec-46', archived: true, create: true });
  assert.strictEqual(withEnv.ok, false);
  assert.strictEqual(withEnv.reason, 'archived-create');
});

test('#4677: --archived without --spec-slug is refused', () => {
  const main = gitRepo();
  const out = resolve({ cwd: main, env: {}, archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'archived-unnamed');
});

test('#4677 AC1.1 clarification: --archived adopts a live clean run that archive-run refused', () => {
  const main = gitRepo();
  const live = mkRunDir(main, '2026-01-03T000000-spec-49');
  writeRunState(live, { status: 'clean', worktree: null, pr: { number: 9, url: 'u' } });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-49', archived: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, live);
  const plain = resolve({ cwd: main, env: {}, specSlug: 'spec-49' });
  assert.strictEqual(plain.ok, false);
  assert.strictEqual(plain.reason, 'unresolved');
});

test('#4677: newest closed match wins across live-clean and archived (newer name wins, either order)', () => {
  const main = gitRepo();
  const archivedOld = mkArchived(main, '2026-01-01T000000-spec-50');
  writeRunState(archivedOld, { status: 'clean', pr: { number: 1, url: 'u' } });
  const liveNew = mkRunDir(main, '2026-02-01T000000-spec-50');
  writeRunState(liveNew, { status: 'clean', worktree: null, pr: { number: 2, url: 'u' } });
  assert.strictEqual(resolve({ cwd: main, env: {}, specSlug: 'spec-50', archived: true }).path, liveNew);

  const main2 = gitRepo();
  const liveOld = mkRunDir(main2, '2026-01-01T000000-spec-50');
  writeRunState(liveOld, { status: 'clean', worktree: null, pr: { number: 1, url: 'u' } });
  const archivedNew = mkArchived(main2, '2026-02-01T000000-spec-50');
  writeRunState(archivedNew, { status: 'clean', pr: { number: 2, url: 'u' } });
  assert.strictEqual(resolve({ cwd: main2, env: {}, specSlug: 'spec-50', archived: true }).path, archivedNew);
});

// Pins the outcome only: both twins record a `pr`, and the archived copy is returned because `archiveStatus`
// drops the live twin before the candidate sort. The archived-first name-tie comparator is reachable only
// when `archiveStatus` reads `unknown`, which no fixture here produces; the spec-56 case below discriminates
// the filter alone.
test('#4677 #208: a live clean dir with an archived twin (both recording a pr) resolves to the archived copy', () => {
  const main = gitRepo();
  const live = mkRunDir(main, '2026-01-04T000000-spec-51');
  writeRunState(live, { status: 'clean', worktree: null, pr: { number: 4, url: 'u' } });
  const archived = mkArchived(main, '2026-01-04T000000-spec-51');
  writeRunState(archived, { status: 'clean', pr: { number: 4, url: 'u' } });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-51', archived: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, archived);
});

// Discriminates the #208 archiveStatus filter on its own: the archived twin has no `pr`, so the
// name-tie sort alone would walk past it to the resurrected live copy, which does record one.
test('#4677 #208: a resurrected live clean copy is never adopted even when its archived twin has no pr', () => {
  const main = gitRepo();
  const live = mkRunDir(main, '2026-01-05T000000-spec-56');
  writeRunState(live, { status: 'clean', worktree: null, pr: { number: 13, url: 'u' } });
  const archived = mkArchived(main, '2026-01-05T000000-spec-56');
  writeRunState(archived, { status: 'clean' });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-56', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
});

test('#4677: --archived skips a malformed archived run-state.json in favor of an older valid archived match', () => {
  const main = gitRepo();
  const older = mkArchived(main, '2026-01-01T000000-spec-52');
  writeRunState(older, { status: 'clean', pr: { number: 5, url: 'u' } });
  const newer = mkArchived(main, '2026-02-01T000000-spec-52');
  fs.writeFileSync(path.join(newer, 'run-state.json'), '{');
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-52', archived: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, older);
});

test('#4677: --archived picks the newest match that records a pr, not the newest match outright', () => {
  const main = gitRepo();
  const older = mkArchived(main, '2026-01-01T000000-spec-53');
  writeRunState(older, { status: 'clean', pr: { number: 6, url: 'u' } });
  const newer = mkArchived(main, '2026-02-01T000000-spec-53');
  writeRunState(newer, { status: 'clean' });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-53', archived: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, older);
});

test('#4677: --archived matches the slug as a whole segment (spec-378 never adopts an archived spec-3784)', () => {
  const main = gitRepo();
  writeRunState(mkArchived(main, '2026-01-01T000000-spec-3784'), { status: 'clean', pr: { number: 10, url: 'u' } });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-378', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
});

test('#4677: --archived ignores a non-canonical archived dir name even when it records a pr', () => {
  const main = gitRepo();
  writeRunState(mkArchived(main, '20260101T000000-spec-47'), { status: 'clean', pr: { number: 11, url: 'u' } });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-47', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
});

test('#4677: --archived with no archive/ directory present is unresolved, not a throw', () => {
  const main = gitRepo();
  fs.mkdirSync(path.join(main, '.claude-tweaks', 'pipelines'), { recursive: true });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-55', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
});

// Discriminates the live-candidate `status === 'clean'` filter: a live run step 2 refused (an
// `interrupted` stamp, or an `active` run whose recorded worktree is gone) records a `pr` too, but
// it is not a closed run — `--archived` must never adopt it.
test('#4677: --archived never adopts a live interrupted run that records a pr', () => {
  const main = gitRepo();
  const live = mkRunDir(main, '2026-01-08T000000-spec-57');
  writeRunState(live, { status: 'interrupted', worktree: null, pr: { number: 14, url: 'u' } });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-57', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
});

test('#4677: --archived never adopts a live active run whose worktree is gone, even with a pr', () => {
  const main = gitRepo();
  const live = mkRunDir(main, '2026-01-09T000000-spec-58');
  writeRunState(live, {
    status: 'active',
    worktree: path.join(main, '.claude', 'worktrees', 'gone-spec-58'),
    pr: { number: 15, url: 'u' },
  });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-58', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'unresolved');
});

// #4677 review: an older archived run's leave-open PR is still OPEN, so merge mode's OPEN precondition
// cannot refuse it; a newer live run of the same record that is not closed must stop the fallback.
test('#4677: --archived refuses an older closed match when a newer live run of the slug is not closed', () => {
  const main = gitRepo();
  writeRunState(mkArchived(main, '2026-01-01T000000-spec-62'), { status: 'clean', pr: { number: 17, url: 'u' } });
  writeRunState(mkRunDir(main, '2026-02-01T000000-spec-62'), { status: 'interrupted', worktree: null, pr: { number: 18, url: 'u' } });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-62', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'archived-superseded');
  assert.match(out.message, /2026-02-01T000000-spec-62/);
  assert.match(out.message, /status interrupted/);
});

// #4807: the supersede rule was pinned only by a newer `interrupted` run. An `active` run step 2
// refuses (its recorded worktree is gone) is just as open, and with two open runs the newest is named.
test('AC1.1 #4807: --archived refuses an older closed match when a newer live run is active with its worktree gone', () => {
  const main = gitRepo();
  writeRunState(mkArchived(main, '2026-01-01T000000-spec-64'), { status: 'clean', pr: { number: 20, url: 'u' } });
  writeRunState(mkRunDir(main, '2026-02-01T000000-spec-64'), {
    status: 'active', worktree: path.join(main, '.claude', 'worktrees', 'gone-spec-64'), pr: { number: 21, url: 'u' },
  });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-64', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'archived-superseded');
  assert.match(out.message, /2026-02-01T000000-spec-64/);
  assert.match(out.message, /status active/);
});

test('AC1.1 #4807: with two newer open live runs, --archived names the newest as the superseder', () => {
  const main = gitRepo();
  writeRunState(mkArchived(main, '2026-01-01T000000-spec-65'), { status: 'clean', pr: { number: 22, url: 'u' } });
  writeRunState(mkRunDir(main, '2026-02-01T000000-spec-65'), { status: 'interrupted', worktree: null });
  writeRunState(mkRunDir(main, '2026-03-01T000000-spec-65'), { status: 'interrupted', worktree: null });
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-65', archived: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.reason, 'archived-superseded');
  assert.match(out.message, /2026-03-01T000000-spec-65/);
  assert.doesNotMatch(out.message, /2026-02-01T000000-spec-65/);
});

test('#4677: an older open live run, or a newer live dir whose run-state.json does not parse, does not stop the fallback', () => {
  const main = gitRepo();
  writeRunState(mkRunDir(main, '2026-01-01T000000-spec-63'), { status: 'interrupted', worktree: null });
  const archived = mkArchived(main, '2026-02-01T000000-spec-63');
  writeRunState(archived, { status: 'clean', pr: { number: 19, url: 'u' } });
  fs.writeFileSync(path.join(mkRunDir(main, '2026-03-01T000000-spec-63'), 'run-state.json'), '{');
  const out = resolve({ cwd: main, env: {}, specSlug: 'spec-63', archived: true });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.path, archived);
});

// Discriminates the `pr` shape guards: only a plain object counts as a recorded PR.
test('#4677: --archived treats a non-object pr (array, number) as no pr', () => {
  const main = gitRepo();
  writeRunState(mkArchived(main, '2026-01-10T000000-spec-59'), { status: 'clean', pr: [] });
  const asArray = resolve({ cwd: main, env: {}, specSlug: 'spec-59', archived: true });
  assert.strictEqual(asArray.ok, false);
  assert.strictEqual(asArray.reason, 'unresolved');

  const main2 = gitRepo();
  writeRunState(mkArchived(main2, '2026-01-11T000000-spec-60'), { status: 'clean', pr: 7 });
  const asNumber = resolve({ cwd: main2, env: {}, specSlug: 'spec-60', archived: true });
  assert.strictEqual(asNumber.ok, false);
  assert.strictEqual(asNumber.reason, 'unresolved');
});
