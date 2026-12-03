'use strict';
// #5637: tidy and reconcile's ledger-residue check classify a ledger through one rule. tidy reaches it
// through classifyLocalLedgers (the working tree's docs/plans), the check through ledgerResidue (the
// integration tip); this suite pins that the two agree on the same fixture, and that tidy's prose calls
// the shared classifier instead of restating the rule.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { readText } = require('./helpers/read-skill');
const { scratchDir } = require('./helpers/tmp-dir');
const { initRepo } = require('./helpers/git-fixtures');
const { classifyLocalLedgers, ledgerResidue } = require('../plugin/bin/lib/reconcile/ledger-residue');
const { writeRunState } = require('../plugin/bin/lib/hooks/context');
const { closeRunState } = require('../plugin/bin/lib/hooks/close-run-state');

const ROOT = path.join(__dirname, '..');
const PLUGIN = path.join(ROOT, 'plugin');
const scan = readText(path.join(ROOT, 'plugin/skills/tidy/scan-procedures.md'));
const step6 = readText(path.join(ROOT, 'plugin/skills/tidy/step-6-auto.md'));

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const ledgerSection = (text) => text.slice(text.indexOf('Also glob `docs/plans/*-ledger.md`'), text.indexOf('## Step 4.5'));

test('AC3.1: tidy classifies ledgers with the shared classifier', () => {
  const section = ledgerSection(scan);
  assert.ok(section.length > 200, 'the ledger section was found');
  assert.match(section, /classifyLocalLedgers/);
  assert.match(section, /\$\{CLAUDE_PLUGIN_ROOT\}/);
  assert.doesNotMatch(section, /Any row's `Status` column reads `open`/);
  assert.match(section, /saveOpenRows/, 'open rows are saved into the finished run first');
  assert.doesNotMatch(section, /Never classify by directory alone/, 'the directory-only warning gave way to the save-first rule');
  for (const reason of ['referenced-by-open-record', 'run-live', 'ledger-has-open-rows']) assert.ok(section.includes(reason), reason);
});

// The prose block just before the documented save call: the rule stepSeven below encodes by hand.
const saveParagraph = (section) => {
  const blocks = section.split('\n\n');
  const fence = blocks.findIndex((b) => /^```bash\nnode -e [^\n]*saveOpenRows/.test(b));
  return fence > 0 ? blocks[fence - 1] : '';
};
const savesBeforeRemoval = (para) => /first `Commands:` line that Step 7 runs before `git rm`/.test(para) && !/after `git rm`/.test(para);
const keepsWithoutTarget = (para) => /`rows` with `dirs` empty or absent is Keep/.test(para);

test('AC3.1: the save paragraph orders the save (saveOpenRows) before `git rm` and keeps a ledger with no save target', () => {
  const para = saveParagraph(ledgerSection(scan));
  assert.ok(para.length > 100, 'the paragraph before the save call was found');
  assert.ok(savesBeforeRemoval(para), para);
  assert.ok(keepsWithoutTarget(para), para);
});

test('AC3.1 go-red: a save paragraph reordered after `git rm`, or making a target-less ledger Delete, fails the checks', () => {
  const para = saveParagraph(ledgerSection(scan));
  const reordered = para.replace('runs before `git rm`', 'runs after `git rm`');
  const deleting = para.replace('empty or absent is Keep', 'empty or absent is Delete');
  assert.notStrictEqual(reordered, para, 'the order mutation applied');
  assert.notStrictEqual(deleting, para, 'the keep mutation applied');
  assert.strictEqual(savesBeforeRemoval(reordered), false, 'the control must be seen to fail');
  assert.strictEqual(keepsWithoutTarget(deleting), false, 'the control must be seen to fail');
});

test('AC3.1: the documented call is one plain command that classifies, and fails loud', () => {
  const section = ledgerSection(scan);
  const fence = /```bash\n(node -e [^\n]*classifyLocalLedgers[^\n]*)\n```/.exec(section);
  assert.ok(fence, 'a single-line node -e call in a bash fence');
  const cmd = fence[1];
  assert.doesNotMatch(cmd, /<<|&&|;\s*(?:for|while|cd)\b|\bfor\b.*\bdo\b|\|\s*node/, 'no heredoc, chain or loop');
  const repo = scratchDir('tidy-parity-cmd-');
  initRepo(repo, { branch: 'main', name: 't', email: 't@t' });
  fs.mkdirSync(path.join(repo, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs', 'plans', 'x-ledger.md'), '# not a ledger\n');
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN };
  const ok = spawnSync('sh', ['-c', cmd], { cwd: repo, env, encoding: 'utf8' });
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(JSON.parse(ok.stdout).map((e) => [e.path, e.reason]), [['docs/plans/x-ledger.md', 'not-a-ledger']]);
  const bad = spawnSync('sh', ['-c', cmd], { cwd: repo, env: { ...env, CLAUDE_PLUGIN_ROOT: path.join(repo, 'nowhere') }, encoding: 'utf8' });
  assert.notStrictEqual(bad.status, 0, 'a call that cannot load the classifier exits non-zero');
});

test('AC3.1: step-6-auto routes its two ledger rows to the shared classifier', () => {
  const rows = step6.split('\n').filter((l) => /^\| \*\*(?:Residue-ledger removal PR\*\*|Delete\*\* \(marked-as-specified)/.test(l));
  assert.strictEqual(rows.length, 2);
  assert.doesNotMatch(rows[0], /with no `open` row/, 'the residue row no longer states the old keep rule');
  assert.match(rows[0], /run is finished/);
  assert.match(rows[1], /classifyLocalLedgers|shared classifier/);
});

// ---- AC3.2: the two entry points agree ----

const NUM = 4242;
const LEDGER = `docs/plans/2026-12-01-feat-${NUM}-ledger.md`;
const RUN = `2026-12-01T000000-record-${NUM}`;
const table = (rows) => ['# Open Items — #' + NUM + ': a feature', '', '| # | Phase | Item | Status | Resolution |', '|---|-------|------|--------|------------|',
  ...rows.map((r) => `| ${r.join(' | ')} |`), ''].join('\n');
const SETTLED = [['1', 'build', 'thing', 'fixed', 'done']];
const OPEN = [['1', 'build', 'thing', 'open', '—'], ['2', 'review', 'other', 'fixed', 'done']];
const pipelines = (dir) => path.join(dir, '.claude-tweaks', 'pipelines');
function makeRun(dir, { archived = false, status = 'clean' } = {}) {
  const d = archived ? path.join(pipelines(dir), 'archive', RUN) : path.join(pipelines(dir), RUN);
  fs.mkdirSync(d, { recursive: true });
  if (status === 'clean') closeRunState(d, { explicit: true });
  else writeRunState(d, { status });
}

// One fixture per case: the ledger committed on origin/main's tip and present in the working tree, plus the run
// directories and open records that decide its fate. No case names its expected reason: both entry points are run
// and compared, so a reason's fixture needs no retyped expectation. A NEW reason still needs a NEW fixture here:
// the distinct-reason count below only compares the fixtures with the reasons they reach, so a new reason with no
// fixture stays green and is not compared at all; nothing here detects the missing fixture.
const CASES = [
  { name: 'merged and archived run, rows settled after the merge', text: table(SETTLED), run: { archived: true } },
  { name: 'archived run, open rows to save', text: table(OPEN), run: { archived: true } },
  { name: 'finished run not yet archived, rows settled', text: table(SETTLED), run: {} },
  { name: 'finished run not yet archived, open rows to save', text: table(OPEN), run: {} },
  { name: 'not a ledger', text: '# notes\n' },
  { name: 'unrecognized status', text: table([['1', 'build', 'thing', 'wat', '—']]) },
  { name: 'open rows, no run of its own on this machine', text: table(OPEN) },
  { name: 'open rows, run still live', text: table(OPEN), run: { status: 'running' } },
  { name: 'referenced by an open record', text: table(SETTLED), records: [{ number: 9, body: `see ${path.posix.basename(LEDGER)}`, labels: [] }] },
  { name: 'record list unreadable', text: table(SETTLED), records: null },
  { name: 'gh absent', text: table(SETTLED), records: 'gh-absent' },
  { name: 'network failure', text: table(SETTLED), records: 'network-failure' },
  { name: 'ledger unreadable', text: table(SETTLED), unreadable: true },
  { name: 'run directories unlistable', text: table(SETTLED), runDirs: null },
];

function makeFixture({ text, run, unreadable }) {
  const origin = scratchDir('tidy-parity-origin-');
  git(origin, 'init', '--bare', '-b', 'main');
  const dir = scratchDir('tidy-parity-');
  initRepo(dir, { branch: 'main', name: 't', email: 't@t' });
  fs.mkdirSync(path.join(dir, 'docs', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(dir, LEDGER), text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-m', 'init');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-u', 'origin', 'main');
  if (run) makeRun(dir, run);
  // The tip's blob stays readable; the working copy becomes a directory, which readFileSync refuses.
  if (unreadable) {
    fs.rmSync(path.join(dir, LEDGER));
    fs.mkdirSync(path.join(dir, LEDGER));
  }
  return dir;
}

// -> { reconcile, tidy }: the reason each entry point gives the one ledger, null = removable.
function bothReasons(c, tidyOverrides = {}) {
  const dir = makeFixture(c);
  const records = Object.hasOwn(c, 'records') ? () => c.records : () => [];
  const lists = Object.hasOwn(c, 'runDirs') ? { listRunDirs: () => c.runDirs } : {};
  // An unreadable ledger is unreadable to both entry points: the check's blob read fails too.
  const failingBlob = c.unreadable
    ? { git: (args, opts) => { if (args[0] === 'cat-file') throw new Error('unreadable blob'); return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', ...opts }); } }
    : {};
  const res = ledgerResidue({
    cwd: dir, integration: 'main', skipFetch: true, dryRun: true, listRemovalPrs: () => [], refExists: () => false, listOpenRecords: records, ...lists, ...failingBlob,
  });
  assert.strictEqual(res.failure, null);
  const entry = res.entries.find((e) => e.path === LEDGER);
  assert.ok(entry, `${c.name}: the check reported the ledger`);
  const local = classifyLocalLedgers({ root: dir, runRoot: dir, listOpenRecords: records, ...lists, ...tidyOverrides }).find((e) => e.path === LEDGER);
  return { reconcile: entry.reason === 'dry-run' ? null : entry.reason, tidy: local.reason };
}

// Like the classify call above, the save call is executed exactly as the doc writes it.
test('AC3.1: the documented save call moves a finished run\'s open rows into its run directory, and fails loud when it cannot', () => {
  const m = /```bash\n(node -e [^\n]*saveOpenRows[^\n]*)\n```/.exec(ledgerSection(scan));
  assert.ok(m, 'a single-line node -e save call in a bash fence');
  assert.ok(m[1].includes("'{entry-json}'"), 'the entry JSON is the single-quoted second argument');
  assert.doesNotMatch(m[1], /<<|&&|\|\s*node/);
  const dir = makeFixture({ text: table(OPEN), run: {} });
  const [entry] = classifyLocalLedgers({ root: dir, runRoot: dir, listOpenRecords: () => [] });
  assert.strictEqual(entry.reason, null);
  assert.ok(entry.rows > 0 && entry.dirs.length > 0);
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN };
  const run = (e) => spawnSync('sh', ['-c', m[1].replace('{entry-json}', JSON.stringify(e))], { cwd: dir, env, encoding: 'utf8' });
  const bad = run({ ...entry, dirs: [path.join(dir, 'elsewhere')] });
  assert.notStrictEqual(bad.status, 0, 'a save that cannot happen exits non-zero');
  const ok = run(entry);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(JSON.parse(ok.stdout).ok, true);
  assert.strictEqual(fs.readFileSync(path.join(pipelines(dir), RUN, 'ledger.md'), 'utf8'), table(OPEN));
});

// A cited ledger (an open record names it) is deleted by tidy together with its Close rows, so its open rows must be
// saved first. Step 7 as scan-procedures.md writes it: an entry with rows and no save target is kept; otherwise the
// documented save call runs and a non-zero exit keeps the ledger; only then is the ledger removed.
function stepSeven(dir, entry) {
  const m = /```bash\n(node -e [^\n]*saveOpenRows[^\n]*)\n```/.exec(ledgerSection(scan));
  if (entry.rows && !(entry.dirs && entry.dirs.length)) return 'kept';
  if (entry.rows) {
    const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN };
    const saved = spawnSync('sh', ['-c', m[1].replace('{entry-json}', JSON.stringify(entry))], { cwd: dir, env, encoding: 'utf8' });
    if (saved.status !== 0) return 'kept';
  }
  fs.rmSync(path.join(dir, entry.path));
  return 'deleted';
}
const CITED = [{ number: 9, body: `see ${path.posix.basename(LEDGER)}`, labels: [] }];
const savedCopy = (dir) => path.join(pipelines(dir), RUN, 'ledger.md');

test('AC3.2: a cited ledger with an open row has its row in the run directory before tidy removes it', () => {
  const dir = makeFixture({ text: table(OPEN), run: {} });
  const [entry] = classifyLocalLedgers({ root: dir, runRoot: dir, listOpenRecords: () => CITED });
  assert.strictEqual(entry.reason, 'referenced-by-open-record');
  assert.deepStrictEqual(entry.records, [9]);
  assert.strictEqual(stepSeven(dir, entry), 'deleted');
  assert.ok(!fs.existsSync(path.join(dir, LEDGER)), 'the ledger is removed');
  assert.match(fs.readFileSync(savedCopy(dir), 'utf8'), /\| 1 \| build \| thing \| open \|/, 'the open row survives in the saved copy');
});

test('AC3.2: a cited ledger whose rows have no save target is kept, never deleted', () => {
  const dir = makeFixture({ text: table(OPEN), run: {} });
  const [entry] = classifyLocalLedgers({ root: dir, runRoot: dir, listOpenRecords: () => CITED });
  assert.strictEqual(stepSeven(dir, { ...entry, dirs: [] }), 'kept');
  assert.strictEqual(stepSeven(dir, { ...entry, dirs: [path.join(dir, 'elsewhere')] }), 'kept', 'a save the module refuses keeps it too');
  assert.ok(fs.existsSync(path.join(dir, LEDGER)));
});

test('AC3.2 go-red: an entry stripped of the save target the way the old classifier returned it loses the row', () => {
  const dir = makeFixture({ text: table(OPEN), run: {} });
  const [entry] = classifyLocalLedgers({ root: dir, runRoot: dir, listOpenRecords: () => CITED });
  const { rows, dirs, runRoot, ...old } = entry;
  assert.ok(rows > 0 && dirs.length > 0 && runRoot);
  assert.strictEqual(stepSeven(dir, old), 'deleted');
  assert.ok(!fs.existsSync(savedCopy(dir)), 'with the targets dropped the row is saved nowhere: the real entry must carry them');
});

test('AC3.2: classifyLocalLedgers and ledgerResidue agree on every fixture, one per distinct outcome', () => {
  const kept = new Set();
  let removable = 0;
  for (const c of CASES) {
    const { reconcile, tidy } = bothReasons(c);
    assert.strictEqual(tidy, reconcile, c.name);
    if (reconcile === null) removable += 1;
    else kept.add(reconcile);
  }
  assert.strictEqual(removable, 4, 'the four finished-run fixtures are removable');
  assert.strictEqual(kept.size, CASES.length - removable, `every keep fixture reaches its own reason: ${[...kept].join(', ')}`);
});

test('AC3.2 go-red: a tidy side that ignores runFinished disagrees on the finished-run fixtures', () => {
  const finished = CASES.filter((c) => c.run && !c.run.archived && !c.run.status);
  assert.strictEqual(finished.length, 2);
  for (const c of finished) {
    const { reconcile, tidy } = bothReasons(c, { runFinished: () => false });
    assert.notStrictEqual(tidy, reconcile, `${c.name}: the control must be seen to fail`);
  }
});
