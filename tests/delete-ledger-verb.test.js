'use strict';
// tests/delete-ledger-verb.test.js — #2546: `bin/hooks.js delete-ledger`,
// giving wrap-up cleanup item 2 (ledger deletion) a sanctioned verb instead
// of a hand-run `rm`/Bash call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const { scratchDir } = require('./helpers/tmp-dir');
const os = require('os');
const path = require('path');

const { hookEnv, writeIdentity } = require('./helpers/git-fixtures');
const { runCli, spawnCli } = require('./helpers/run-cli');
const { chmodDenialSkip } = require('./helpers/root');
const { STUB_SKIP, writeStubDir } = require('./helpers/path-stub');
const { identityArgs } = require('../plugin/bin/lib/gh-cache/repo-identity');

const HOOKS = path.join(__dirname, '..', 'plugin', 'bin', 'hooks.js');

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

async function runHook(args, { cwd } = {}) {
  const r = await runInProcess(args, { cwd });
  return { code: r.code, stdout: r.stdout };
}

function gitRoot() {
  const root = fs.realpathSync(scratchDir('ct-delledger-'));
  git(['init', '-q', '--initial-branch=main'], root);
  writeIdentity(root, { name: 'Test', email: 'test@example.com' });
  fs.writeFileSync(path.join(root, 'a.txt'), 'one\n');
  git(['add', 'a.txt'], root);
  git(['commit', '-q', '-m', 'seed'], root);
  return root;
}

function runDirFixture(root) {
  const runId = '2026-08-14T120000-spec-999';
  const runDir = path.join(root, '.claude-tweaks', 'pipelines', runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'active' }));
  return runDir;
}

test('delete-ledger: deletes {run-dir}/ledger.md when present and exits cleanly', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.writeFileSync(path.join(runDir, 'ledger.md'), '# Open Items\n');
  const result = await runHook(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(result.stdout, /deleted ledger/);
  assert.ok(!fs.existsSync(path.join(runDir, 'ledger.md')));
});

test('delete-ledger: falls back to the single docs/plans/*-ledger.md candidate when no run-dir ledger.md exists', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  const ledgerPath = path.join(root, 'docs', 'plans', '2026-08-14-sample-ledger.md');
  fs.writeFileSync(ledgerPath, '# Open Items\n');
  const result = await runHook(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(result.stdout, /deleted ledger/);
  assert.ok(!fs.existsSync(ledgerPath));
});

test('delete-ledger: an inherited docs/plans ledger committed on main is not deleted, and the not-found report names it (#3686)', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  const inherited = path.join(root, 'docs', 'plans', '2026-08-14-old-ledger.md');
  fs.writeFileSync(inherited, '# Open Items\n');
  git(['add', 'docs/plans/2026-08-14-old-ledger.md'], root);
  git(['commit', '-q', '-m', 'inherited ledger'], root);
  git(['checkout', '-q', '-b', 'feature'], root);
  const result = await runHook(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(result.stdout, /only inherited ledgers found: .*2026-08-14-old-ledger\.md/);
  assert.match(result.stdout, /not found/);
  assert.ok(fs.existsSync(inherited));
});

test('delete-ledger: an explicit --ledger naming a missing file keeps the plain not-found line (no inherited diagnostic)', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  const inherited = path.join(root, 'docs', 'plans', '2026-08-14-old-ledger.md');
  fs.writeFileSync(inherited, '# Open Items\n');
  git(['add', 'docs/plans/2026-08-14-old-ledger.md'], root);
  git(['commit', '-q', '-m', 'inherited ledger'], root);
  git(['checkout', '-q', '-b', 'feature'], root);
  const missing = path.join(root, 'docs', 'plans', 'missing-ledger.md');
  const result = await runHook(['delete-ledger', '--run', runDir, '--ledger', missing], { cwd: root });
  assert.match(result.stdout, /not found/);
  assert.doesNotMatch(result.stdout, /inherited/);
  assert.ok(fs.existsSync(inherited));
});

test('delete-ledger: unattributable arm — a non-git run-state worktree prints "cannot attribute" and keeps the ledger', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const nonGit = fs.realpathSync(scratchDir('ct-delledger-nongit-'));
  fs.mkdirSync(path.join(nonGit, 'docs', 'plans'), { recursive: true });
  const ledger = path.join(nonGit, 'docs', 'plans', '2026-08-14-x-ledger.md');
  fs.writeFileSync(ledger, '# Open Items\n');
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'active', worktree: nonGit }));
  const result = await runHook(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(result.stdout, /cannot attribute docs\/plans ledgers to 2026-08-14T120000-spec-999/);
  assert.match(result.stdout, /ledger not deleted/);
  assert.ok(fs.existsSync(ledger));
});

test('delete-ledger: running it again on an already-deleted ledger reports not-found, not a crash', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.writeFileSync(path.join(runDir, 'ledger.md'), '# Open Items\n');
  await runHook(['delete-ledger', '--run', runDir], { cwd: root });
  const second = await runHook(['delete-ledger', '--run', runDir], { cwd: root });
  assert.strictEqual(second.code, 0);
  assert.match(second.stdout, /no ledger found for 2026-08-14T120000-spec-999 — not found\n$/);
  assert.doesNotMatch(second.stdout, /inherited/);
});

test('delete-ledger: 2+ docs/plans/*-ledger.md candidates refuses to guess, naming all candidates', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'plans', 'a-ledger.md'), '# A\n');
  fs.writeFileSync(path.join(root, 'docs', 'plans', 'b-ledger.md'), '# B\n');
  const result = await runHook(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(result.stdout, /candidate ledgers found/);
  assert.match(result.stdout, /a-ledger\.md/);
  assert.match(result.stdout, /b-ledger\.md/);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'plans', 'a-ledger.md')));
  assert.ok(fs.existsSync(path.join(root, 'docs', 'plans', 'b-ledger.md')));
});

test('delete-ledger: --ledger explicitly overrides resolution, deleting the named file', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'plans', 'a-ledger.md'), '# A\n');
  fs.writeFileSync(path.join(root, 'docs', 'plans', 'b-ledger.md'), '# B\n');
  const result = await runHook(['delete-ledger', '--run', runDir, '--ledger', path.join(root, 'docs', 'plans', 'a-ledger.md')], { cwd: root });
  assert.match(result.stdout, /deleted ledger/);
  assert.ok(!fs.existsSync(path.join(root, 'docs', 'plans', 'a-ledger.md')));
  assert.ok(fs.existsSync(path.join(root, 'docs', 'plans', 'b-ledger.md')));
});

test('delete-ledger: --ledger naming a file outside the run dir and worktree is refused, nothing deleted', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const outside = fs.realpathSync(scratchDir('ct-delledger-outside-'));
  const victim = path.join(outside, 'victim-ledger.md');
  fs.writeFileSync(victim, '# keep me\n');
  const result = await runHook(['delete-ledger', '--run', runDir, '--ledger', victim], { cwd: root });
  assert.match(result.stdout, /rejected \(outside the run directory and worktree\)/);
  assert.ok(fs.existsSync(victim));
});

test('delete-ledger: no --run exits cleanly with a clear message, nothing deleted', async () => {
  const root = gitRoot();
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'plans', 'a-ledger.md'), '# A\n');
  const result = await runHook(['delete-ledger'], { cwd: root });
  assert.match(result.stdout, /no pipeline run dir found/);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'plans', 'a-ledger.md')));
});

test('delete-ledger --help prints usage and does nothing', async () => {
  const root = gitRoot();
  const result = await runHook(['delete-ledger', '--help'], { cwd: root });
  assert.match(result.stdout, /usage: delete-ledger/);
});

// Characterization (#4026 Task 8, written before the verb logged anything):
// every report's exact stdout, exit code and empty stderr — the self-logging
// change must leave all three untouched.
function runHookFull(args, { cwd, env = {} } = {}) {
  return runInProcess(args, { cwd, env });
}

function decisionsText(runDir) {
  try { return fs.readFileSync(path.join(runDir, 'decisions.md'), 'utf8'); } catch { return null; }
}

function item2Lines(runDir) {
  return (decisionsText(runDir) || '').split('\n').filter((l) => /Cleanup item 2/.test(l));
}

// #5637: a ledger text with one row of the given status.
function ledgerText(status = 'open', resolution = '', record = 9001) {
  return `# Open Items — #${record}\n\n| # | Phase | Item | Status | Resolution |\n|---|---|---|---|---|\n| 1 | build | a finding | ${status} | ${resolution} |\n`;
}

function plansLedger(root, text) {
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  const p = path.join(root, 'docs', 'plans', '2026-08-14-sample-ledger.md');
  fs.writeFileSync(p, text);
  return p;
}

// The four reports that leave the ledger on disk with a resolved run dir.
const LEFT_ON_DISK = {
  'failed to delete': (root, runDir) => {
    fs.mkdirSync(path.join(runDir, 'ledger.md'));
    return { args: ['delete-ledger', '--run', runDir], stdout: new RegExp(`^claude-tweaks: delete-ledger: failed to delete ${path.join(runDir, 'ledger.md').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(.+\\)\\n$`) };
  },
  rejected: (root, runDir) => {
    const outside = fs.realpathSync(scratchDir('ct-delledger-outside-'));
    const victim = path.join(outside, 'victim-ledger.md');
    fs.writeFileSync(victim, '# keep me\n');
    return { args: ['delete-ledger', '--run', runDir, '--ledger', victim], stdout: `claude-tweaks: delete-ledger: --ledger ${victim} rejected (outside the run directory and worktree) — ledger not deleted\n` };
  },
  ambiguous: (root, runDir) => {
    fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'plans', 'a-ledger.md'), '# A\n');
    fs.writeFileSync(path.join(root, 'docs', 'plans', 'b-ledger.md'), '# B\n');
    const plans = path.join(root, 'docs', 'plans');
    return { args: ['delete-ledger', '--run', runDir], stdout: `claude-tweaks: delete-ledger: 2 candidate ledgers found, cannot pick one — pass --ledger <path> explicitly:\n  ${path.join(plans, 'a-ledger.md')}\n  ${path.join(plans, 'b-ledger.md')}\nLedger not deleted.\n` };
  },
  unattributable: (root, runDir) => {
    const nonGit = fs.realpathSync(scratchDir('ct-delledger-nongit-'));
    fs.mkdirSync(path.join(nonGit, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(nonGit, 'docs', 'plans', '2026-08-14-x-ledger.md'), '# Open Items\n');
    fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'active', worktree: nonGit }));
    return { args: ['delete-ledger', '--run', runDir], stdout: /^claude-tweaks: delete-ledger: cannot attribute docs\/plans ledgers to 2026-08-14T120000-spec-999 \(.+\) — pass --ledger <path> explicitly; ledger not deleted\n$/ };
  },
};

for (const [report, setup] of Object.entries(LEFT_ON_DISK)) {
  test(`characterization: the ${report} report keeps its stdout, exit 0 and an empty stderr`, async () => {
    const root = gitRoot();
    const runDir = runDirFixture(root);
    const { args, stdout } = setup(root, runDir);
    const result = await runHookFull(args, { cwd: root });
    assert.strictEqual(result.code, 0);
    if (typeof stdout === 'string') assert.strictEqual(result.stdout, stdout);
    else assert.match(result.stdout, stdout);
    assert.strictEqual(result.stderr, '');
  });
}

test('characterization: deleted and not found keep their stdout and exit 0, and each logs one item-2 line (#5637)', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const ledger = path.join(runDir, 'ledger.md');
  fs.writeFileSync(ledger, '# Open Items\n');
  const first = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.deepStrictEqual(first, { code: 0, stdout: `claude-tweaks: deleted ledger ${ledger}\n`, stderr: '' });
  const second = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.deepStrictEqual(second, { code: 0, stdout: 'claude-tweaks: delete-ledger: no ledger found for 2026-08-14T120000-spec-999 — not found\n', stderr: '' });
  assert.strictEqual(item2Lines(runDir).length, 1, 'the second call adds no line');
});

test('characterization: no run dir found prints its refusal, exits 0 and writes no decisions.md', async () => {
  const root = gitRoot();
  const result = await runHookFull(['delete-ledger'], { cwd: root });
  assert.deepStrictEqual(result, { code: 0, stdout: 'claude-tweaks: no pipeline run dir found — ledger not deleted\n', stderr: '' });
  assert.ok(!fs.existsSync(path.join(root, '.claude-tweaks')));
});

// AC3.1 (#4026 Task 8): with an anchored run dir, a report that leaves the
// ledger on disk appends its own SKIP line under `## /wrap-up` — the line
// cleanup-procedures.md Item 2 told the agent to hand-log.
function skipLine(report) {
  return new RegExp(`^## /wrap-up\\n- SKIP \\d{2}:\\d{2}:\\d{2} — Cleanup item 2 delete-ledger \\(skipped\\): condition: delete-ledger reported ${report} → fallback: ledger left on disk, nothing committed for item 2\\. Reversibility: n/a\\.\\n$`);
}

test('AC3.1: a failed delete logs the SKIP line; deleted and not found log their own item-2 line (#5637)', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.mkdirSync(path.join(runDir, 'ledger.md'));
  const failed = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.strictEqual(failed.code, 0);
  assert.match(failed.stdout, /failed to delete/);
  assert.strictEqual(failed.stderr, '');
  assert.match(decisionsText(runDir), skipLine('failed to delete'));

  const cleanRoot = gitRoot();
  const clean = runDirFixture(cleanRoot);
  fs.writeFileSync(path.join(clean, 'ledger.md'), '# Open Items\n');
  const deleted = await runHookFull(['delete-ledger', '--run', clean], { cwd: cleanRoot });
  assert.match(deleted.stdout, /deleted ledger/);
  assert.equal(item2Lines(clean).length, 1);
  assert.match(item2Lines(clean)[0], /^- AUTO \d{2}:\d{2}:\d{2} — Cleanup item 2 delete-ledger: deleted ledger .+ Reversibility: n\/a\.$/);
  const again = await runHookFull(['delete-ledger', '--run', clean], { cwd: cleanRoot });
  assert.match(again.stdout, /— not found\n$/);
  assert.equal(item2Lines(clean).length, 1, 'not found adds no second line');
});

for (const report of ['rejected', 'ambiguous', 'unattributable']) {
  test(`AC3.1: the ${report} report logs the SKIP line with stdout and exit code unchanged`, async () => {
    const root = gitRoot();
    const runDir = runDirFixture(root);
    const { args } = LEFT_ON_DISK[report](root, runDir);
    const result = await runHookFull(args, { cwd: root });
    assert.strictEqual(result.code, 0);
    assert.strictEqual(result.stderr, '');
    assert.match(decisionsText(runDir), skipLine(report));
  });
}

test('AC3.1: a run dir that is not anchored under a checkout logs nothing', async () => {
  const root = gitRoot();
  const loose = fs.realpathSync(scratchDir('ct-delledger-loose-'));
  fs.mkdirSync(path.join(loose, 'ledger.md'));
  const result = await runHookFull(['delete-ledger'], { cwd: root, env: { PIPELINE_RUN_DIR: loose } });
  assert.strictEqual(result.code, 0);
  assert.match(result.stdout, /failed to delete/);
  assert.strictEqual(result.stderr, '');
  assert.strictEqual(decisionsText(loose), null);
});

test('AC3.1: a candidate refusal logs nothing in any candidate run dir', async () => {
  const root = gitRoot();
  const a = runDirFixture(root);
  const b = path.join(path.dirname(a), '2026-08-14T130000-spec-998');
  fs.mkdirSync(b, { recursive: true });
  fs.writeFileSync(path.join(b, 'run-state.json'), JSON.stringify({ status: 'active' }));
  fs.mkdirSync(path.join(a, 'ledger.md'));
  fs.mkdirSync(path.join(b, 'ledger.md'));
  const result = await runHookFull(['delete-ledger'], { cwd: root });
  assert.strictEqual(result.code, 0);
  assert.match(result.stdout, /pass --run explicitly/);
  assert.strictEqual(decisionsText(a), null);
  assert.strictEqual(decisionsText(b), null);
});

test('AC3.1: a failed append keeps stdout and exit 0 and adds one stderr line', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.mkdirSync(path.join(runDir, 'ledger.md'));
  fs.mkdirSync(path.join(runDir, 'decisions.md'));
  const result = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.strictEqual(result.code, 0);
  assert.match(result.stdout, /^claude-tweaks: delete-ledger: failed to delete .+\n$/);
  assert.match(result.stderr, /^claude-tweaks: delete-ledger: decisions\.md append failed \(.+\) — hand-log the Item 2 SKIP line\n$/);
});

// In-process (#5375): these call hooks.js's run(argv, deps) through runCli. The env is the complete
// environment the verb sees: the ambient one minus the four repo-pointing git variables, with any
// ambient run dir neutralized (#1130), and gh pointed at an unreachable host.
// A `gh` that logs its argv and fails stands first on the PATH the verb sees: the default-branch fallback
// (pack.js's `gh repo view`) reaches it, never a real gh, so nothing for the gh census to count.
const GH_STUB_LOG = path.join(scratchDir('ct-delledger-gh-'), 'argv.log');
const GH_STUB = writeStubDir('gh', `#!/bin/sh\nprintf '%s\\n' "$*" >> '${GH_STUB_LOG}'\nexit 1\n`);
function inProcessEnv(env = {}) {
  return hookEnv({ GH_HOST: 'localhost', GH_TOKEN: 'x', CT_GH_CACHE_DIR: 'off', PATH: GH_STUB.envPath, ...env });
}

function runInProcess(args, { cwd, env } = {}) {
  return runCli(HOOKS, args, { cwd, env: inProcessEnv(env) });
}

// What this platform's fs makes of `<dir>/<name>/` on a file, through the calls delete-ledger makes on an explicit
// --ledger (existsSync, realpathSync, unlinkSync), probed on a sacrificial copy: POSIX refuses the trailing slash,
// so the verb reports not-found; a platform that tolerates it goes on to the realpath and the unlink.
function slashOutcome(dir) {
  const probe = `${dir}${path.sep}probe-ledger.md/`;
  fs.writeFileSync(path.join(dir, 'probe-ledger.md'), '# probe\n');
  try {
    if (!fs.existsSync(probe)) return { kind: 'not-found' };
    try { fs.realpathSync(probe); } catch { return { kind: 'rejected' }; }
    try { fs.unlinkSync(probe); return { kind: 'deleted' }; } catch (err) { return { kind: 'failed', message: err.message }; }
  } finally {
    fs.rmSync(path.join(dir, 'probe-ledger.md'), { force: true });
  }
}

test('#5375: delete-ledger --ledger <relative> deletes against the injected cwd and prints the typed path', async () => {
  const root = gitRoot();
  const run = runDirFixture(root);
  const ledger = path.join(run, 'x-ledger.md');
  fs.writeFileSync(ledger, '# ledger\n');
  // A trailing slash is joined onto the cwd unnormalized, so the kernel sees it as a bare read did at base.
  const outcome = slashOutcome(run);
  const slash = await runInProcess(['delete-ledger', '--run', run, '--ledger', 'x-ledger.md/'], { cwd: run });
  const expected = {
    'not-found': `claude-tweaks: delete-ledger: no ledger found for ${path.basename(run)} — not found\n`,
    rejected: 'claude-tweaks: delete-ledger: --ledger x-ledger.md/ rejected (outside the run directory and worktree) — ledger not deleted\n',
    deleted: 'claude-tweaks: deleted ledger x-ledger.md/\n',
    failed: `claude-tweaks: delete-ledger: failed to delete x-ledger.md/ (${String(outcome.message).split('probe-ledger.md').join('x-ledger.md')})\n`,
  }[outcome.kind];
  assert.deepStrictEqual(slash, { code: 0, stdout: expected, stderr: '' });
  assert.strictEqual(fs.existsSync(ledger), outcome.kind !== 'deleted', 'only a tolerated trailing slash deletes the file');
  if (outcome.kind === 'deleted') fs.writeFileSync(ledger, '# ledger\n');
  const r = await runInProcess(['delete-ledger', '--run', run, '--ledger', 'x-ledger.md'], { cwd: run });
  assert.deepStrictEqual(r, { code: 0, stdout: 'claude-tweaks: deleted ledger x-ledger.md\n', stderr: '' });
  assert.ok(!fs.existsSync(ledger));
});

// The env-only A/B fixture (cli-wrapper-contract.md) on the docs/plans ownership path: the run's recorded worktree
// is not a git checkout, so ownership is computable only when the git children read the injected GIT_DIR (repo B,
// with a recorded origin/HEAD so the integration branch resolves without gh). `inherited` commits the ledger to B,
// so it reads as another run's; otherwise it is untracked there, so it is this run's.
function ownershipFixture({ inherited }) {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const worktree = fs.realpathSync(scratchDir('ct-delledger-nongit-'));
  const rel = 'docs/plans/2026-08-14-x-ledger.md';
  const ledger = path.join(worktree, ...rel.split('/'));
  fs.mkdirSync(path.dirname(ledger), { recursive: true });
  fs.writeFileSync(ledger, '# Open Items\n');
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'active', worktree }));
  const b = gitRoot();
  if (inherited) {
    fs.mkdirSync(path.join(b, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(b, ...rel.split('/')), '# Open Items\n');
    git(['add', rel], b);
    git(['commit', '-q', '-m', 'inherited ledger'], b);
  }
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD'], b);
  git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], b);
  return { root, runDir, ledger, gitDir: path.join(b, '.git') };
}

test('AC10.1: delete-ledger deletes an owned docs/plans ledger only when the ownership git children read the injected env', async () => {
  const f = ownershipFixture({ inherited: false });
  const args = ['delete-ledger', '--run', f.runDir];
  const unowned = await runInProcess(args, { cwd: f.root });
  assert.equal(unowned.code, 0);
  assert.match(unowned.stdout, /cannot attribute docs\/plans ledgers/);
  assert.ok(fs.existsSync(f.ledger));
  if (!STUB_SKIP) {
    // No origin/HEAD in this fixture, so the base lookup reached the gh stub with the identity argv.
    assert.ok(fs.readFileSync(GH_STUB_LOG, 'utf8').split('\n').includes(identityArgs(null).join(' ')), 'the default-branch fallback reached the gh stub');
  }
  const ok = await runInProcess(args, { cwd: f.root, env: { GIT_DIR: f.gitDir } });
  assert.deepStrictEqual(ok, { code: 0, stdout: `claude-tweaks: deleted ledger ${f.ledger}\n`, stderr: '' });
  assert.ok(!fs.existsSync(f.ledger));
});

test('AC10.1: delete-ledger names an inherited docs/plans ledger only when describeRunLedgers reads the injected env', async () => {
  const f = ownershipFixture({ inherited: true });
  const r = await runInProcess(['delete-ledger', '--run', f.runDir], { cwd: f.root, env: { GIT_DIR: f.gitDir } });
  assert.deepStrictEqual(r, {
    code: 0,
    stdout: `claude-tweaks: delete-ledger: no ledger found for ${path.basename(f.runDir)} — only inherited ledgers found: ${f.ledger} — not found\n`,
    stderr: '',
  });
  assert.ok(fs.existsSync(f.ledger));
});

// real process: the script entry (shebang, process.argv, the exit code) of the delete-ledger success path (AC5.1),
// twinned with the same deletion in-process.
test('AC5.1: delete-ledger deleting {run-dir}/ledger.md through runCli and spawnCli returns the same code and stdout', async () => {
  const inProcess = gitRoot();
  const spawned = gitRoot();
  const runA = runDirFixture(inProcess);
  const runB = runDirFixture(spawned);
  fs.writeFileSync(path.join(runA, 'ledger.md'), '# Open Items\n');
  fs.writeFileSync(path.join(runB, 'ledger.md'), '# Open Items\n');
  const a = await runInProcess(['delete-ledger', '--run', runA], { cwd: inProcess });
  const b = spawnCli(HOOKS, ['delete-ledger', '--run', runB], { cwd: spawned, env: inProcessEnv() });
  const shape = (r, run) => ({ code: r.code, stdout: r.stdout.split(path.join(run, 'ledger.md')).join('<ledger>'), stderr: r.stderr });
  assert.deepStrictEqual(shape(a, runA), shape(b, runB));
  assert.deepStrictEqual(shape(a, runA), { code: 0, stdout: 'claude-tweaks: deleted ledger <ledger>\n', stderr: '' });
  assert.ok(!fs.existsSync(path.join(runA, 'ledger.md')));
  assert.ok(!fs.existsSync(path.join(runB, 'ledger.md')));
});

// #5637: a ledger with a row still open leaves the PR branch by moving into the run directory.
test('AC5.1: a docs/plans ledger with an open row is relocated to {run-dir}/ledger.md, one AUTO item-2 line', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const text = ledgerText('open');
  const src = plansLedger(root, text);
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  const dest = path.join(runDir, 'ledger.md');
  assert.deepStrictEqual(r, { code: 0, stdout: `claude-tweaks: relocated ledger ${src} to ${dest} — 1 open row(s)\n`, stderr: '' });
  assert.ok(!fs.existsSync(src));
  assert.strictEqual(fs.readFileSync(dest, 'utf8'), text);
  const lines = item2Lines(runDir);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^- AUTO \d{2}:\d{2}:\d{2} — Cleanup item 2 delete-ledger: relocated ledger .+ to .+ — 1 open row\(s\) kept in the run directory\. Reversibility: n\/a\.$/);
});

test('AC5.1: deleted logs one AUTO item-2 line', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('fixed', 'done'));
  await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.ok(!fs.existsSync(src));
  assert.deepStrictEqual(item2Lines(runDir).map((l) => /^- AUTO .*deleted ledger /.test(l)), [true]);
});

test('AC5.1: not found logs one SKIP item-2 line', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(r.stdout, /— not found\n$/);
  const lines = item2Lines(runDir);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^- SKIP \d{2}:\d{2}:\d{2} — Cleanup item 2 delete-ledger \(skipped\): condition: no ledger found for this run → fallback: nothing deleted\. Reversibility: n\/a\.$/);
});

test('AC5.1: a second call in the same run logs no second item-2 line', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  plansLedger(root, ledgerText('fixed', 'done'));
  await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  const second = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(second.stdout, /— not found\n$/);
  assert.equal(item2Lines(runDir).length, 1);
});

test('an existing {run-dir}/ledger.md is never overwritten', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('open'));
  const existing = path.join(runDir, 'ledger.md');
  fs.writeFileSync(existing, '# mine\n');
  const r = await runHookFull(['delete-ledger', '--run', runDir, '--ledger', src], { cwd: root });
  assert.equal(r.code, 0);
  assert.match(r.stdout, new RegExp(`^claude-tweaks: delete-ledger: failed to relocate ${src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(.+\\)\\n$`));
  assert.strictEqual(fs.readFileSync(existing, 'utf8'), '# mine\n');
  assert.strictEqual(fs.readFileSync(src, 'utf8'), ledgerText('open'));
  const lines = item2Lines(runDir);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^- SKIP .*Cleanup item 2 delete-ledger \(skipped\): condition: delete-ledger reported failed to relocate → fallback: ledger left on disk/);
});

test('a run-dir ledger with open rows is kept', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const own = path.join(runDir, 'ledger.md');
  fs.writeFileSync(own, ledgerText('open'));
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.deepStrictEqual(r, { code: 0, stdout: `claude-tweaks: ledger kept ${own} — 1 open row(s)\n`, stderr: '' });
  assert.strictEqual(fs.readFileSync(own, 'utf8'), ledgerText('open'));
  const lines = item2Lines(runDir);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^- SKIP .*Cleanup item 2 delete-ledger \(skipped\): condition: 1 open row\(s\) in the run directory's own ledger → fallback: ledger kept\./);
});

test('a deferred row naming no staged path or record counts as open', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('deferred', 'later maybe'));
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(r.stdout, /^claude-tweaks: relocated ledger .* — 1 open row\(s\)\n$/);
  assert.ok(!fs.existsSync(src));
  assert.ok(fs.existsSync(path.join(runDir, 'ledger.md')));
});

test('a row with an unrecognized status relocates the ledger', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('mystery'));
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(r.stdout, /^claude-tweaks: relocated ledger .* — 1 open row\(s\)\n$/);
  assert.ok(!fs.existsSync(src));
});

// #5637 fix round 1.
const realFs = { openSync: fs.openSync, unlinkSync: fs.unlinkSync };
function failing(code) { const e = new Error(`${code}: injected`); e.code = code; return e; }

test('a non-EEXIST failure opening a pre-existing {run-dir}/ledger.md never removes it, and keeps the source', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('open'));
  const existing = path.join(runDir, 'ledger.md');
  fs.writeFileSync(existing, '# mine\n');
  fs.openSync = (p, flags, ...rest) => { if (p === existing) throw failing('EMFILE'); return realFs.openSync(p, flags, ...rest); };
  let r;
  try { r = await runHookFull(['delete-ledger', '--run', runDir, '--ledger', src], { cwd: root }); } finally { fs.openSync = realFs.openSync; }
  assert.match(r.stdout, /failed to relocate .* \(EMFILE: injected\)\n$/);
  assert.strictEqual(fs.readFileSync(existing, 'utf8'), '# mine\n');
  assert.strictEqual(fs.readFileSync(src, 'utf8'), ledgerText('open'));
});

test('a non-EEXIST relocation failure with no destination keeps the source and creates nothing', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('open'));
  const dest = path.join(runDir, 'ledger.md');
  fs.openSync = (p, flags, ...rest) => { if (p === dest) throw failing('EMFILE'); return realFs.openSync(p, flags, ...rest); };
  let r;
  try { r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root }); } finally { fs.openSync = realFs.openSync; }
  assert.match(r.stdout, /failed to relocate .* \(EMFILE: injected\)\n$/);
  assert.ok(!fs.existsSync(dest));
  assert.strictEqual(fs.readFileSync(src, 'utf8'), ledgerText('open'));
  assert.equal(item2Lines(runDir).length, 1);
});

test('when the source is already gone after the unlink fails, the destination (the only copy) is kept', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('open'));
  const dest = path.join(runDir, 'ledger.md');
  fs.unlinkSync = (p, ...rest) => { if (p === src) { realFs.unlinkSync(p); throw failing('EIO'); } return realFs.unlinkSync(p, ...rest); };
  let r;
  try { r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root }); } finally { fs.unlinkSync = realFs.unlinkSync; }
  assert.match(r.stdout, /failed to relocate .* \(EIO: injected\)\n$/);
  assert.ok(!fs.existsSync(src));
  assert.strictEqual(fs.readFileSync(dest, 'utf8'), ledgerText('open'));
});

test('when the unlink fails and the source remains, the destination this call created is removed', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('open'));
  fs.unlinkSync = (p, ...rest) => { if (p === src) throw failing('EPERM'); return realFs.unlinkSync(p, ...rest); };
  try { await runHookFull(['delete-ledger', '--run', runDir], { cwd: root }); } finally { fs.unlinkSync = realFs.unlinkSync; }
  assert.strictEqual(fs.readFileSync(src, 'utf8'), ledgerText('open'));
  assert.ok(!fs.existsSync(path.join(runDir, 'ledger.md')));
});

test('an unreadable ledger is kept, reported as failed to delete, with the SKIP line', chmodDenialSkip('root: mode bits do not deny a read'), async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('open'));
  fs.chmodSync(src, 0o000);
  try {
    const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
    assert.match(r.stdout, /^claude-tweaks: delete-ledger: failed to delete .* \(EACCES.*\)\n$/);
    assert.ok(fs.existsSync(src));
    assert.ok(!fs.existsSync(path.join(runDir, 'ledger.md')));
    assert.match(item2Lines(runDir)[0], /^- SKIP .*reported failed to delete/);
  } finally { fs.chmodSync(src, 0o644); }
});

test('a deferred row naming only the run\'s own record counts as open when the run state resolves it', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.writeFileSync(path.join(runDir, 'config.yml'), 'spec: 9001\n');
  const src = plansLedger(root, ledgerText('deferred', 'see #9001'));
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(r.stdout, /^claude-tweaks: relocated ledger .* — 1 open row\(s\)\n$/);
  assert.ok(!fs.existsSync(src));
});

test('a SKIP item-2 line then a second call adds nothing, whatever the second outcome', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(item2Lines(runDir)[0], /^- SKIP /);
  plansLedger(root, ledgerText('open'));
  const second = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(second.stdout, /^claude-tweaks: relocated ledger /);
  assert.equal(item2Lines(runDir).length, 1);
});

test('a `Cleanup item 20` line does not stand in for the item-2 line', () => {
  const { hasItem2Line } = require('../plugin/bin/lib/wrap-up/ledger-delete');
  assert.equal(hasItem2Line('- AUTO 10:00:00 — Cleanup item 20 thing: x. Reversibility: n/a.\n'), false);
  assert.equal(hasItem2Line('- AUTO 10:00:00 — Cleanup item 2 delete-ledger: x. Reversibility: n/a.\n'), true);
  assert.equal(hasItem2Line('- SKIP 10:00:00 — Cleanup item 2 delete-ledger (skipped): x. Reversibility: n/a.\n'), true);
});

test('a relocation in an unanchored run dir logs nothing; a failed append adds one stderr line', async () => {
  const root = gitRoot();
  plansLedger(root, ledgerText('open'));
  const loose = fs.realpathSync(scratchDir('ct-delledger-loose-'));
  const r = await runHookFull(['delete-ledger'], { cwd: root, env: { PIPELINE_RUN_DIR: loose } });
  assert.match(r.stdout, /^claude-tweaks: relocated ledger /);
  assert.strictEqual(r.stderr, '');
  assert.strictEqual(decisionsText(loose), null);

  const root2 = gitRoot();
  const runDir = runDirFixture(root2);
  plansLedger(root2, ledgerText('open'));
  fs.mkdirSync(path.join(runDir, 'decisions.md'));
  const r2 = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root2 });
  assert.match(r2.stdout, /^claude-tweaks: relocated ledger /);
  assert.match(r2.stderr, /^claude-tweaks: delete-ledger: decisions\.md append failed \(.+\) — hand-log the Item 2 AUTO line\n$/);
});

test('the run dir\'s own ledger is recognised through an aliased spelling of the path', async (t) => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const own = path.join(runDir, 'ledger.md');
  fs.writeFileSync(own, ledgerText('open'));
  const alias = path.join(fs.realpathSync(scratchDir('ct-delledger-alias-')), 'run-alias');
  try { fs.symlinkSync(runDir, alias, 'dir'); } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EACCES') { t.skip(`symlink creation denied (${e.code})`); return; }
    throw e;
  }
  const r = await runHookFull(['delete-ledger', '--run', runDir, '--ledger', path.join(alias, 'ledger.md')], { cwd: root });
  assert.match(r.stdout, /^claude-tweaks: ledger kept .* — 1 open row\(s\)\n$/);
  assert.strictEqual(fs.readFileSync(own, 'utf8'), ledgerText('open'));
});

test('a deferred row that names a staged path does not block deletion', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('deferred', 'staged/proposal-1.patch'));
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(r.stdout, /^claude-tweaks: deleted ledger /);
  assert.ok(!fs.existsSync(src));
});

// #5637 final wave: a closed run has no `worktree` (closeRunState keeps the path as `worktreeAtClose`), so the verb
// must act on that checkout, never on the caller's cwd. Every run below is closed by the real closeRunState.
const { closeRunState } = require('../plugin/bin/lib/hooks/close-run-state');
const { readRunState } = require('../plugin/bin/lib/hooks/context');

const CLOSED_RUN_ID = '2026-08-14T120000-spec-999';

function linkedWorktree(root, branch) {
  const wt = path.join(fs.realpathSync(scratchDir('ct-delledger-wt-')), 'wt');
  git(['worktree', 'add', '-q', wt, '-b', branch], root);
  return wt;
}

function commitLedger(wt, name, text) {
  fs.mkdirSync(path.join(wt, 'docs', 'plans'), { recursive: true });
  const file = path.join(wt, 'docs', 'plans', name);
  fs.writeFileSync(file, text);
  git(['add', `docs/plans/${name}`], wt);
  git(['commit', '-q', '-m', `add ${name}`], wt);
  return file;
}

// A main checkout, the parked run's worktree `wt` (its ledger committed on its branch), a live sibling worktree `sib`
// with its own committed ledger, and the run dir closed by closeRunState. The foreign ledger is untracked in main.
function closedRun({ text = '# Open Items — #999\n', id = CLOSED_RUN_ID, config = null } = {}) {
  const root = gitRoot();
  const wt = linkedWorktree(root, 'run-a');
  const parked = commitLedger(wt, '2026-08-14-parked-ledger.md', text);
  const sib = linkedWorktree(root, 'run-b');
  const siblings = commitLedger(sib, '2026-08-14-sibling-ledger.md', ledgerText('open'));
  const runDir = path.join(root, '.claude-tweaks', 'pipelines', id);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'active', worktree: wt }));
  if (config) fs.writeFileSync(path.join(runDir, 'config.yml'), config);
  const closed = closeRunState(runDir, { explicit: true, checkLiveWorktree: false });
  assert.deepStrictEqual([closed.status, closed.writeOk], ['closed', true]);
  const state = readRunState(runDir);
  assert.strictEqual(state.worktree, null);
  assert.strictEqual(state.worktreeAtClose, wt);
  const foreign = plansLedger(root, ledgerText('fixed', 'abc1234'));
  return { root, wt, parked, sib, siblings, runDir, foreign };
}

test('a closed run deletes its ledger from its own worktree when called from the main checkout; an untracked foreign ledger there stays', async () => {
  const f = closedRun();
  const r = await runHookFull(['delete-ledger', '--run', f.runDir], { cwd: f.root });
  assert.strictEqual(r.stdout, `claude-tweaks: deleted ledger ${f.parked}\n`);
  assert.ok(!fs.existsSync(f.parked));
  assert.ok(fs.existsSync(f.foreign));
});

test('a closed run called from a live sibling worktree deletes its own ledger and leaves the sibling\'s ledger and the run dir alone', async () => {
  const f = closedRun();
  const r = await runHookFull(['delete-ledger', '--run', f.runDir], { cwd: f.sib });
  assert.strictEqual(r.stdout, `claude-tweaks: deleted ledger ${f.parked}\n`);
  assert.ok(!fs.existsSync(f.parked));
  assert.strictEqual(fs.readFileSync(f.siblings, 'utf8'), ledgerText('open'));
  assert.ok(!fs.existsSync(path.join(f.runDir, 'ledger.md')));
});

test('an archived closed run relocates its open-row ledger into the archive directory, not the sibling\'s', async () => {
  const f = closedRun({ text: ledgerText('open', '', 999) });
  const archive = path.join(f.root, '.claude-tweaks', 'pipelines', 'archive', CLOSED_RUN_ID);
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  fs.renameSync(f.runDir, archive);
  const r = await runHookFull(['delete-ledger', '--run', archive], { cwd: f.sib });
  assert.strictEqual(r.stdout, `claude-tweaks: relocated ledger ${f.parked} to ${path.join(archive, 'ledger.md')} — 1 open row(s)\n`);
  assert.ok(!fs.existsSync(f.parked));
  assert.strictEqual(fs.readFileSync(path.join(archive, 'ledger.md'), 'utf8'), ledgerText('open', '', 999));
  assert.strictEqual(fs.readFileSync(f.siblings, 'utf8'), ledgerText('open'));
});

test('a closed run whose worktree directory is gone reports not found and never reads the caller\'s checkout', async () => {
  const f = closedRun();
  git(['worktree', 'remove', '--force', f.wt], f.root);
  const r = await runHookFull(['delete-ledger', '--run', f.runDir], { cwd: f.root });
  assert.match(r.stdout, /no ledger found for 2026-08-14T120000-spec-999 — not found\n$/);
  assert.ok(fs.existsSync(f.foreign));
  assert.strictEqual(item2Lines(f.runDir).length, 1);
});

test('a clean run that recorded no worktree at all never falls back to the caller\'s checkout', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'clean', worktree: null }));
  const foreign = plansLedger(root, ledgerText('fixed', 'abc1234'));
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(r.stdout, /no ledger found for 2026-08-14T120000-spec-999 — not found\n$/);
  assert.ok(fs.existsSync(foreign));
});

test('a clean run with no recorded worktree still deletes the run directory\'s own ledger', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'clean' }));
  fs.writeFileSync(path.join(runDir, 'ledger.md'), '# Open Items\n');
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(r.stdout, /^claude-tweaks: deleted ledger /);
  assert.ok(!fs.existsSync(path.join(runDir, 'ledger.md')));
});

test('a run that is not clean and records no worktree still resolves against the caller\'s checkout', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, '# Open Items\n');
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.strictEqual(r.stdout, `claude-tweaks: deleted ledger ${src}\n`);
});

test('when the source lstat is unreadable after a failed unlink, the destination is kept (it may be the only copy)', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('open'));
  const dest = path.join(runDir, 'ledger.md');
  const realLstat = fs.lstatSync;
  let armed = false;
  fs.unlinkSync = (p, ...rest) => { if (p === src) { armed = true; throw failing('EPERM'); } return realFs.unlinkSync(p, ...rest); };
  fs.lstatSync = (p, ...rest) => { if (armed && p === src) throw failing('EACCES'); return realLstat(p, ...rest); };
  try { await runHookFull(['delete-ledger', '--run', runDir], { cwd: root }); } finally { fs.unlinkSync = realFs.unlinkSync; fs.lstatSync = realLstat; }
  assert.strictEqual(fs.readFileSync(dest, 'utf8'), ledgerText('open'));
  assert.strictEqual(fs.readFileSync(src, 'utf8'), ledgerText('open'));
});

test('a failed append names the status that was being logged: AUTO for a relocation, SKIP for a left-on-disk report', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  plansLedger(root, ledgerText('open'));
  fs.mkdirSync(path.join(runDir, 'decisions.md'));
  const auto = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.match(auto.stdout, /^claude-tweaks: relocated ledger /);
  assert.match(auto.stderr, /— hand-log the Item 2 AUTO line\n$/);
  const root2 = gitRoot();
  const runDir2 = runDirFixture(root2);
  fs.mkdirSync(path.join(runDir2, 'ledger.md'));
  fs.mkdirSync(path.join(runDir2, 'decisions.md'));
  const skip = await runHookFull(['delete-ledger', '--run', runDir2], { cwd: root2 });
  assert.match(skip.stderr, /— hand-log the Item 2 SKIP line\n$/);
});

// #5637 targeted fix, N1: a closed run's `worktreeAtClose` can be reused. The checkout is switched to run B's branch,
// so the ledger the branch owns there is B's. The closed run A is built by closeRunState; B's ledger is committed on
// run-b, which `wt` now has checked out.
function reusedCheckout() {
  const f = closedRun();
  git(['checkout', '-q', '--detach'], f.sib);
  git(['checkout', '-q', 'run-b'], f.wt);
  const reused = path.join(f.wt, 'docs', 'plans', '2026-08-14-sibling-ledger.md');
  assert.strictEqual(fs.readFileSync(reused, 'utf8'), ledgerText('open'));
  return { ...f, reused };
}

function liveRunAt(root, worktree, id = '2026-08-14T130000-spec-777', extra = {}) {
  const dir = path.join(root, '.claude-tweaks', 'pipelines', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'run-state.json'), JSON.stringify({ status: 'active', worktree, ...extra }));
  return dir;
}

test('N1: a closed run whose checkout is now another live run\'s keeps that run\'s ledger: ledger kept, one SKIP item-2 line, nothing moved', async () => {
  const f = reusedCheckout();
  liveRunAt(f.root, f.wt);
  const r = await runHookFull(['delete-ledger', '--run', f.runDir], { cwd: f.root });
  assert.match(r.stdout, /^claude-tweaks: ledger kept .*2026-08-14T130000-spec-777\n$/);
  assert.strictEqual(fs.readFileSync(f.reused, 'utf8'), ledgerText('open'));
  assert.ok(!fs.existsSync(path.join(f.runDir, 'ledger.md')));
  assert.strictEqual(git(['status', '--porcelain'], f.wt), '');
  const lines = item2Lines(f.runDir);
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0], /SKIP/);
});

test('N1: the live run\'s ledger also stays when the closed run is called from the live run\'s own checkout', async () => {
  const f = reusedCheckout();
  liveRunAt(f.root, f.wt);
  await runHookFull(['delete-ledger', '--run', f.runDir], { cwd: f.wt });
  assert.strictEqual(fs.readFileSync(f.reused, 'utf8'), ledgerText('open'));
  assert.ok(!fs.existsSync(path.join(f.runDir, 'ledger.md')));
});

test('N1: an ad-hoc run dir or a finished run naming the checkout does not hold it', async () => {
  const f = closedRun();
  liveRunAt(f.root, f.wt, '2026-08-14T130000-adhoc-standalone');
  liveRunAt(f.root, f.wt, '2026-08-14T140000-spec-778', { status: 'clean' });
  const r = await runHookFull(['delete-ledger', '--run', f.runDir], { cwd: f.root });
  assert.strictEqual(r.stdout, `claude-tweaks: deleted ledger ${f.parked}\n`);
});

test('N1: a closed run never acts on a docs/plans ledger its own record does not name, even when no live run holds the checkout', async () => {
  const f = reusedCheckout();
  const r = await runHookFull(['delete-ledger', '--run', f.runDir], { cwd: f.root });
  assert.match(r.stdout, /^claude-tweaks: ledger kept /);
  assert.strictEqual(fs.readFileSync(f.reused, 'utf8'), ledgerText('open'));
  assert.ok(!fs.existsSync(path.join(f.runDir, 'ledger.md')));
  assert.strictEqual(item2Lines(f.runDir).length, 1);
});

test('N1: a closed run whose ledger heading cites its record in a list still deletes it', async () => {
  const f = closedRun({ text: '# Open Items — #998, #999\n' });
  const r = await runHookFull(['delete-ledger', '--run', f.runDir], { cwd: f.root });
  assert.strictEqual(r.stdout, `claude-tweaks: deleted ledger ${f.parked}\n`);
});

test('N1: a closed run named by no number is tied to its ledger through the record its config pins', async () => {
  const own = closedRun({ text: '# Open Items — #555\n', id: '2026-08-14T120000-express-fix', config: 'spec: 555\n' });
  const r = await runHookFull(['delete-ledger', '--run', own.runDir], { cwd: own.root });
  assert.strictEqual(r.stdout, `claude-tweaks: deleted ledger ${own.parked}\n`);
  const other = closedRun({ text: '# Open Items — #556\n', id: '2026-08-14T120000-express-fix', config: 'spec: 555\n' });
  const kept = await runHookFull(['delete-ledger', '--run', other.runDir], { cwd: other.root });
  assert.match(kept.stdout, /^claude-tweaks: ledger kept /);
  assert.ok(fs.existsSync(other.parked));
});

test('N1: a run that is not closed keeps resolving a ledger its heading does not name (the identity check is for closed runs)', async () => {
  const root = gitRoot();
  const runDir = runDirFixture(root);
  const src = plansLedger(root, ledgerText('fixed', 'abc1234'));
  const r = await runHookFull(['delete-ledger', '--run', runDir], { cwd: root });
  assert.strictEqual(r.stdout, `claude-tweaks: deleted ledger ${src}\n`);
});

// N2: archive-merged writes `{status: 'archiving', worktree: null}` into the archive directory before it moves anything.
test('N2: an `archiving` stub resolves no checkout: a sibling\'s ledger is never relocated into it', async () => {
  const f = closedRun();
  const archive = path.join(f.root, '.claude-tweaks', 'pipelines', 'archive', CLOSED_RUN_ID);
  fs.mkdirSync(archive, { recursive: true });
  fs.writeFileSync(path.join(archive, 'run-state.json'), JSON.stringify({ status: 'archiving', worktree: null }));
  const r = await runHookFull(['delete-ledger', '--run', archive], { cwd: f.sib });
  assert.match(r.stdout, /no ledger found for 2026-08-14T120000-spec-999 — not found\n$/);
  assert.strictEqual(fs.readFileSync(f.siblings, 'utf8'), ledgerText('open'));
  assert.ok(!fs.existsSync(path.join(archive, 'ledger.md')));
});
