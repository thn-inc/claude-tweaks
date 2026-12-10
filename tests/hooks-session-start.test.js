// tests/hooks-session-start.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const { scratchDir } = require('./helpers/tmp-dir');
const { chmodDenialSkip } = require('./helpers/root');
const os = require('os');
const path = require('path');
const sessionStart = require('../plugin/bin/lib/hooks/session-start');
const ctxLib = require('../plugin/bin/lib/hooks/context');
const deps = require('../plugin/bin/lib/deps');
const { INTERACTION_STYLE_DIRECTIVE } = require('../plugin/bin/lib/hooks/interaction-style');
const { fromTemplate, disableReceiveAutoGc } = require('./helpers/git-template');
const { initRepo, writeIdentity } = require('./helpers/git-fixtures');

// #3380: session-start.js reads the real ~/.claude/plugins/installed_plugins.json
// through effectiveSuperpowersVersion unless a test injects `superpowersDeps`.
// Every call here goes through runSessionStart so no test can see the
// maintainer's actual install (and none can start failing when it goes stale).
const NO_INSTALL = { readFile: () => { throw Object.assign(new Error('no install (test)'), { code: 'ENOENT' }); } };
// The default is applied after the spread, so a caller passing
// `superpowersDeps: undefined` still gets NO_INSTALL, never the real file.
// #5392: run() saves process.execPath under ~/.claude-tweaks/node-path unless
// ctx.nodePathHome names another home; every in-process run here passes a
// temp one so no test writes the developer's real home. HOME itself is left
// alone: the git commits below need the global identity in ~/.gitconfig.
const NODE_PATH_HOME = scratchDir('ct-ss-nodepath-');
// #5377: run() takes its environment, home and child starter from the context. These are the real ones;
// `spawn` looks up child_process.spawn per call so a test that stubs it (cp.spawn = ...) is still seen.
const HOME_DIR = () => os.homedir();
const SPAWN = (...args) => require('child_process').spawn(...args);
const runSessionStart = (ctx) => sessionStart.run({
  env: process.env, homeDir: HOME_DIR, spawn: SPAWN, ...ctx, superpowersDeps: ctx.superpowersDeps || NO_INSTALL, nodePathHome: ctx.nodePathHome || NODE_PATH_HOME,
});

test('#5392: run() writes the node path under ctx.nodePathHome, never under HOME', async () => {
  const project = tmpProject();
  const seamHome = scratchDir('ct-ss-seam-');
  const decoyHome = scratchDir('ct-ss-decoy-');
  const prior = process.env.HOME;
  process.env.HOME = decoyHome;
  try {
    await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project, nodePathHome: seamHome });
  } finally {
    if (prior === undefined) delete process.env.HOME;
    else process.env.HOME = prior;
  }
  assert.strictEqual(fs.readFileSync(path.join(seamHome, '.claude-tweaks', 'node-path'), 'utf8'), process.execPath + '\n');
  assert.ok(!fs.existsSync(path.join(decoyHome, '.claude-tweaks', 'node-path')), 'nothing written under HOME');
});

function tmpProject() {
  const dir = scratchDir('ct-ss-');
  fs.mkdirSync(path.join(dir, '.claude-tweaks', 'pipelines'), { recursive: true });
  return dir;
}
function mkRun(project, name, state) {
  const run = path.join(project, '.claude-tweaks', 'pipelines', name);
  fs.mkdirSync(run, { recursive: true });
  if (state) fs.writeFileSync(path.join(run, 'run-state.json'), JSON.stringify(state));
  return run;
}
function mkStagedFile(run, name, content) {
  const stagedDir = path.join(run, 'staged');
  fs.mkdirSync(stagedDir, { recursive: true });
  fs.writeFileSync(path.join(stagedDir, name), content || '{}');
}
// #3977: the banner lists a run only once reconcile cached it as orphaned and
// its run-liveness verdict reads `dead` on the real probes (owner pid gone).
const { seedOrphan, deadOwner, writeOldEvents } = require('./helpers/orphan-fixture');
function mkDeadOrphan(project, name, state, reason) {
  const run = mkRun(project, name, { ...deadOwner(), ...state });
  writeOldEvents(run);
  seedOrphan(project, run, reason);
  return run;
}

// #1909: the Interaction-style directive moved out of 35+ verbatim per-SKILL.md
// copies into this one hook injection point (plugin/bin/lib/hooks/interaction-style.js).
// This is the retargeted pin — every session's additionalContext must carry it,
// regardless of what else the hook finds to report, so this is asserted first and
// unconditionally rather than folded into any one scenario test below.
test('#1909: run() always includes the Interaction-style directive in additionalContext, even with nothing else to report', async () => {
  const project = tmpProject();
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.ok(out.json, 'additionalContext must render even when every other check is silent');
  assert.match(out.json.hookSpecificOutput.additionalContext, /^> \*\*Interaction style:\*\*/);
  assert.ok(out.json.hookSpecificOutput.additionalContext.includes(INTERACTION_STYLE_DIRECTIVE));
});

test('deps.collect returns an array of strings and prints nothing', () => {
  const msgs = deps.collect();
  assert.ok(Array.isArray(msgs));
  for (const m of msgs) assert.strictEqual(typeof m, 'string');
});

test('orphaned runs are reported in additionalContext, capped at 3, newest first', async () => {
  const project = tmpProject();
  // Four orphaned runs (more than MAX_REPORTED=3) so the cap is actually exercised —
  // with only 2 candidates, listRunDirsWithState's own clean-status filter
  // (which drops spec-0 below) does all the work and .slice(0, 3) is a no-op, unable to
  // distinguish "the cap correctly keeps 3" from "there is no cap at all".
  mkDeadOrphan(project, '2026-07-01T090000-spec-1', { status: 'interrupted' });
  mkDeadOrphan(project, '2026-07-02T090000-spec-2', { status: 'active' });
  mkDeadOrphan(project, '2026-07-03T090000-spec-3', { status: 'interrupted' });
  mkDeadOrphan(project, '2026-07-04T090000-spec-4', { status: 'active' });
  mkRun(project, '2026-06-30T090000-spec-0', { status: 'clean' });
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.strictEqual(out.json.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(ctx, /orphaned pipeline run\(s\) whose session is gone/i);
  assert.match(ctx, /… and 1 more orphaned run\(s\) \(newest 3 shown\)/);
  assert.match(ctx, /spec-4/);
  assert.match(ctx, /spec-3/);
  assert.match(ctx, /spec-2/);
  assert.doesNotMatch(ctx, /spec-1/, 'the oldest of 4 non-clean runs must be excluded by the MAX_REPORTED=3 cap');
  assert.doesNotMatch(ctx, /spec-0/, 'the clean run must be excluded before the cap ever runs');
  assert.ok(ctx.indexOf('spec-4') < ctx.indexOf('spec-3'), 'newest-first: spec-4 before spec-3');
  assert.ok(ctx.indexOf('spec-3') < ctx.indexOf('spec-2'), 'newest-first: spec-3 before spec-2');
});

test('#803: the banner names a designated consumer — relay the list once in the first reply', async () => {
  const project = tmpProject();
  mkDeadOrphan(project, '2026-07-01T090000-spec-1', { status: 'interrupted' });
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Relay this list once, in your first reply to the user/);
  assert.ok(ctx.includes('do not proceed silently without mentioning it, and never run any of these commands yourself'), 'AC1.1: orphaned-runs banner says never run the command yourself');
});

test('#3977 AC8: session-start.js no longer carries the owning-session warning', () => {
  const src = fs.readFileSync(require.resolve('../plugin/bin/lib/hooks/session-start'), 'utf8');
  assert.ok(!src.includes('only the session owning a run should close it'));
});

test('#3977: a non-clean run never cached as orphaned is not listed', async () => {
  const project = tmpProject();
  mkRun(project, '2026-07-01T090000-spec-1', { status: 'interrupted', ...deadOwner() });
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /spec-1/);
});

test('#1493 AC5: a fixture with one interrupted run + one cleanly-clean standalone run with non-empty staged/ renders both — close-run for the interrupted run, tidy --approve for the standalone one', async () => {
  const project = tmpProject();
  mkDeadOrphan(project, '2026-07-01T090000-spec-1', { status: 'interrupted' });
  const standalone = mkRun(project, '2026-07-02T090000-tidy-standalone', { status: 'clean' });
  mkStagedFile(standalone, 'stale-close-1.json', '{}');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /spec-1 \(status: interrupted\)/, 'the orphaned run keeps its existing entry');
  assert.match(ctx, /close-run --run/, 'the interrupted run keeps its close-run pointer');
  assert.match(ctx, /2026-07-02T090000-tidy-standalone/, 'the cleanly-finished standalone run is named');
  assert.match(ctx, /\/claude-tweaks:tidy --approve/, 'the standalone run points at tidy --approve, not close-run');
});

test('#1493 I4: the tidy --approve banner names a designated consumer — relay the list once in the first reply — AC1.1: and never to run it', async () => {
  const project = tmpProject();
  const standalone = mkRun(project, '2026-07-02T090000-tidy-standalone', { status: 'clean' });
  mkStagedFile(standalone, 'stale-close-1.json', '{}');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Relay this list once, in your first reply to the user/);
  assert.ok(ctx.includes('naming its tidy --approve command — do not proceed silently without mentioning it, and never run it yourself.'), 'AC1.1: staged-proposals banner says never run the command yourself');
});

test('#3370: an archived run with unreviewed console items gets its own banner naming both items', async () => {
  const project = tmpProject();
  const archived = path.join(project, '.claude-tweaks', 'pipelines', 'archive', '2026-10-16T210949-spec-2821');
  fs.mkdirSync(archived, { recursive: true });
  fs.writeFileSync(path.join(archived, 'console.json'), JSON.stringify({
    resolved: true,
    items: [
      { id: 'review-13-record.md', section: 'Pending review', resolution: 'pending', reason: 'unmapped-prefix' },
      { id: 'review-debate-deviation.md', section: 'Contested findings', resolution: 'keep-staged', reason: 'debate inconclusive' },
    ],
  }));
  // #3772: an item whose staged file is gone is `missing`, not residue.
  mkStagedFile(archived, 'review-13-record.md');
  mkStagedFile(archived, 'review-debate-deviation.md');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /claude-tweaks: closed or archived run\(s\) whose unattended Review Console left item\(s\) no human has reviewed:/);
  assert.match(ctx, /review-13-record\.md/);
  assert.match(ctx, /review-debate-deviation\.md/);
  assert.match(ctx, /console-residue\.js" --ack --run/);
  assert.match(ctx, /Relay this list once, in your first reply to the user, one line per item with its command/);
  // #3419 / #3788: the runnable --ack lines are relayed, never run by the model.
  assert.ok(ctx.includes('and never run it yourself: no human has reviewed these items'), 'console-residue banner says never run it yourself');
  assert.doesNotMatch(ctx, /mark the run reviewed with its own command above/);
});

test('#3370: SessionStart renders no console-residue banner when every console is acknowledged', async () => {
  const project = tmpProject();
  const archived = path.join(project, '.claude-tweaks', 'pipelines', 'archive', '2026-10-16T210949-spec-2821');
  fs.mkdirSync(archived, { recursive: true });
  fs.writeFileSync(path.join(archived, 'console.json'), JSON.stringify({
    resolved: true,
    residueAcknowledgedAt: '2026-10-17T00:00:00.000Z',
    items: [{ id: 'review-13-record.md', section: 'Pending review', resolution: 'pending', reason: 'unmapped-prefix' }],
  }));
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /no human has reviewed/);
});

// #3370 I3: a visible way out of a backlog of unreviewed consoles.
function mkArchivedResidue(project, n) {
  for (let i = 1; i <= n; i++) {
    const dir = path.join(project, '.claude-tweaks', 'pipelines', 'archive', `2026-10-0${i}T000000-spec-${i}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'console.json'), JSON.stringify({
      resolved: true,
      items: [{ id: `review-${i}-x.md`, section: 'Pending review', resolution: 'pending', reason: 'unmapped-prefix' }],
    }));
    mkStagedFile(dir, `review-${i}-x.md`); // #3772: a vanished staged file is `missing`, not residue
  }
}
const OVERFLOW = /^- … more run\(s\) may have unreviewed console items \(newest 3 shown\)\.$/m;
const ACK_ALL = /^To dismiss every listed and older unreviewed item at once after reviewing \(a human decision\): node ".*\/bin\/console-residue\.js" --ack-all$/m;

test('#3370: more than MAX_REPORTED runs with residue adds the overflow line and the --ack-all command', async () => {
  const project = tmpProject();
  mkArchivedResidue(project, 4);
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, OVERFLOW);
  assert.match(ctx, ACK_ALL);
  assert.doesNotMatch(ctx, /review-1-x\.md/, 'the oldest run is past MAX_REPORTED');
});

test('#3370: at most MAX_REPORTED runs with residue carries --ack-all but no overflow line', async () => {
  const project = tmpProject();
  mkArchivedResidue(project, 3);
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.doesNotMatch(ctx, OVERFLOW);
  assert.match(ctx, ACK_ALL);
});

test('#1493: the standalone-approvable list is capped at MAX_REPORTED, newest-first, no overflow line', async () => {
  const project = tmpProject();
  const names = [
    '2026-07-01T090000-tidy-standalone',
    '2026-07-02T090000-tidy-standalone',
    '2026-07-03T090000-tidy-standalone',
    '2026-07-04T090000-tidy-standalone',
  ];
  for (const name of names) {
    const run = mkRun(project, name, { status: 'clean' });
    mkStagedFile(run, 'stale-close-1.json', '{}');
  }
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /2026-07-04T090000-tidy-standalone/);
  assert.match(ctx, /2026-07-03T090000-tidy-standalone/);
  assert.match(ctx, /2026-07-02T090000-tidy-standalone/);
  assert.doesNotMatch(ctx, /2026-07-01T090000-tidy-standalone/, 'the oldest of 4 must be excluded by the MAX_REPORTED cap');
  assert.doesNotMatch(ctx, /and \d+ more/i, 'the sibling stale-runs block renders no overflow line, so this must not invent one either');
});

test('#1493 I2: a clean *-init-standalone run with non-empty staged/ renders NO tidy --approve line — only *-tidy-standalone* is approve-mode-resolvable', async () => {
  const project = tmpProject();
  const standalone = mkRun(project, '2026-07-02T090000-init-standalone', { status: 'clean' });
  mkStagedFile(standalone, 'stale-close-1.json', '{}');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (out.json) {
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /tidy --approve/);
  } else {
    assert.deepStrictEqual(out, {});
  }
});

test('#1494: a *-sweep-standalone* run with non-empty staged/ is listed exactly as a *-tidy-standalone* one is', async () => {
  const project = tmpProject();
  const standalone = mkRun(project, '2026-08-30T120000-sweep-standalone', { status: 'clean' });
  mkStagedFile(standalone, 'stale-close-1.json', '{}');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /2026-08-30T120000-sweep-standalone/, 'the cleanly-finished sweep-standalone run is named');
  assert.match(ctx, /\/claude-tweaks:tidy --approve/, 'the sweep-standalone run points at tidy --approve, same as a tidy-standalone run');
});

// #1738: the hand-rolled readdirSync/sort/run-state.json walk this scan used
// to run lacked the shared iterator's archive-twin skip entirely — a clean
// *-tidy-standalone* run whose archive/{name}/ twin is ITSELF already
// status:'clean' (fully archived) would still have been listed by the old
// hand-rolled walk. Now that this scan shares iterRunDirsWithState's
// { status: 'clean' } filter, that twin is correctly recognized as "already
// archived" and the run is not listed.
test('#1738: a clean *-tidy-standalone* run with a fully-archived (clean) archive twin is not listed — the skip the hand-rolled walk lacked', async () => {
  const project = tmpProject();
  const runId = '2026-07-05T090000-tidy-standalone';
  const standalone = mkRun(project, runId, { status: 'clean' });
  mkStagedFile(standalone, 'stale-close-1.json', '{}');
  mkRun(project, path.join('archive', runId), { status: 'clean' });
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (out.json) {
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /tidy --approve/);
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, new RegExp(runId));
  } else {
    assert.deepStrictEqual(out, {});
  }
});

test('AC10.2: unfinished-run report does not list a clean-twin work-only shell', async () => {
  const project = tmpProject();
  const runId = '2026-07-05T090000-spec-77';
  const live = mkRun(project, runId);
  fs.mkdirSync(path.join(live, 'work'), { recursive: true });
  fs.writeFileSync(path.join(live, 'work', '77-spec.md'), 'x');
  mkRun(project, path.join('archive', runId), { status: 'clean' });
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (out.json) {
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, new RegExp(runId));
  } else {
    assert.deepStrictEqual(out, {});
  }
});

test('#1493: a cleanly-clean standalone run with EMPTY staged/ renders no tidy --approve line', async () => {
  const project = tmpProject();
  const standalone = mkRun(project, '2026-07-02T090000-tidy-standalone', { status: 'clean' });
  fs.mkdirSync(path.join(standalone, 'staged'), { recursive: true });
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (out.json) {
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /tidy --approve/);
  } else {
    assert.deepStrictEqual(out, {});
  }
});

test('#410: a stale run carrying a recorded pr URL includes it in the reported line; one without does not', async () => {
  const project = tmpProject();
  mkDeadOrphan(project, '2026-07-01T090000-spec-1', { status: 'active', pr: { number: 42, url: 'https://github.com/o/r/pull/42' } });
  mkDeadOrphan(project, '2026-07-02T090000-spec-2', { status: 'interrupted' }, 'unpushed commits on feat-2');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /spec-1 \(status: active\) — PR https:\/\/github\.com\/o\/r\/pull\/42/);
  assert.match(ctx, /spec-2 \(status: interrupted\) — unpushed commits on feat-2: /, 'a run with no recorded pr must not gain a PR suffix');
});

test('close-run hint substitutes CLAUDE_PLUGIN_ROOT when set, else keeps the literal placeholder', async () => {
  const project = tmpProject();
  mkDeadOrphan(project, '2026-07-01T090000-spec-1', { status: 'interrupted' });
  const orig = process.env.CLAUDE_PLUGIN_ROOT;

  try {
    delete process.env.CLAUDE_PLUGIN_ROOT;
    const withoutEnv = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.match(withoutEnv.json.hookSpecificOutput.additionalContext, /\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/hooks\.js/);

    process.env.CLAUDE_PLUGIN_ROOT = '/opt/claude-tweaks';
    const withEnv = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.match(withEnv.json.hookSpecificOutput.additionalContext, /\/opt\/claude-tweaks\/bin\/hooks\.js/);
  } finally {
    if (orig === undefined) delete process.env.CLAUDE_PLUGIN_ROOT;
    else process.env.CLAUDE_PLUGIN_ROOT = orig;
  }
});

// #2070: a single process.env.CLAUDE_PLUGIN_ROOT read feeds both the
// build-line message (resolveBuildLine) and the stale-runs report line's
// fallback — set it once and confirm both derived values track that one
// source, in the same run() call.
test('#2070: the build line and the close-run hint derive from the same single CLAUDE_PLUGIN_ROOT read', async () => {
  const root = tmpPluginRoot('6.120.0');
  const project = tmpProject();
  mkDeadOrphan(project, '2026-07-01T090000-spec-1', { status: 'interrupted' });
  const orig = process.env.CLAUDE_PLUGIN_ROOT;
  try {
    process.env.CLAUDE_PLUGIN_ROOT = root;
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    const ctx = out.json.hookSpecificOutput.additionalContext;
    assert.match(ctx, new RegExp(`claude-tweaks v6\\.120\\.0 @ ${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), 'build line uses the captured root');
    assert.match(ctx, new RegExp(`${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/bin/hooks\\.js`), 'close-run hint uses the same captured root');
  } finally {
    if (orig === undefined) delete process.env.CLAUDE_PLUGIN_ROOT;
    else process.env.CLAUDE_PLUGIN_ROOT = orig;
  }
});

test('no stale runs and no deps warnings -> no json output', async () => {
  const project = tmpProject();
  mkRun(project, '2026-07-01T090000-spec-1', { status: 'clean' });
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (out.json) {
    // On machines missing agent-browser, deps warnings alone may produce output — accept both, but stale-run text must be absent.
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /unfinished pipeline run/i);
  } else {
    assert.deepStrictEqual(out, {});
  }
});

function gitProject() {
  return fromTemplate('session-start-git-project', (dir) => {
    fs.mkdirSync(path.join(dir, '.claude-tweaks', 'pipelines'), { recursive: true });
    execFileSync('git', ['-C', dir, 'init', '-q']);
  }, { prefix: 'ct-ss-' });
}
function withPolicy(repo, content) {
  fs.mkdirSync(path.join(repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude-tweaks', 'policy.yml'), content);
}

test('worktree-always nudge appears when policy is on and session is not yet isolated', async () => {
  const project = gitProject();
  withPolicy(project, 'worktree-always: true\n');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(out.json.hookSpecificOutput.additionalContext, /worktree-always/);
  assert.match(out.json.hookSpecificOutput.additionalContext, /using-git-worktrees/);
  // #2727: the nudge scopes itself to repository edits and names the
  // forge-API-only carve-out, so a gh-only skill isn't pushed into a worktree.
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Before editing repository files/);
  assert.doesNotMatch(ctx, /Before making any edits/);
  assert.doesNotMatch(ctx, /isolated worktree for all work/);
  assert.match(ctx, /forge-API call/);
  assert.match(ctx, /Adopt-or-create/);
});

// --- #6700: off-PATH node warning (hooks.sh exports CLAUDE_TWEAKS_NODE_OFF_PATH=1) ---

const offPathRun = (project, value) => runSessionStart({
  input: {}, runDir: null, runState: null, cwd: project,
  env: { ...process.env, CLAUDE_TWEAKS_NODE_OFF_PATH: value },
});

test('AC5.1: CLAUDE_TWEAKS_NODE_OFF_PATH=1 adds the off-PATH warning', async () => {
  const out = await offPathRun(tmpProject(), '1');
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes(sessionStart.NODE_OFF_PATH_WARNING));
  assert.match(ctx, /not on the PATH this session started with/);
  assert.match(ctx, /per-tool-call/);
  assert.match(ctx, /command -v node/);
});

test('AC5.2 AC5.3: no off-PATH warning without the variable, or with 0 or empty', async () => {
  assert.ok(typeof sessionStart.NODE_OFF_PATH_WARNING === 'string' && sessionStart.NODE_OFF_PATH_WARNING.length > 0);
  const unset = { ...process.env };
  delete unset.CLAUDE_TWEAKS_NODE_OFF_PATH;
  const outs = [
    await runSessionStart({ input: {}, runDir: null, runState: null, cwd: tmpProject(), env: unset }),
    await offPathRun(tmpProject(), '0'),
    await offPathRun(tmpProject(), ''),
  ];
  for (const out of outs) {
    assert.ok(!out.json.hookSpecificOutput.additionalContext.includes(sessionStart.NODE_OFF_PATH_WARNING));
  }
});

test('AC5.1: a worktree-always project adds the stop-editing sentence', async () => {
  assert.ok(typeof sessionStart.NODE_OFF_PATH_STOP_EDITS === 'string' && sessionStart.NODE_OFF_PATH_STOP_EDITS.length > 0);
  const on = gitProject();
  withPolicy(on, 'worktree-always: true\n');
  const outOn = await offPathRun(on, '1');
  assert.ok(outOn.json.hookSpecificOutput.additionalContext.includes(sessionStart.NODE_OFF_PATH_STOP_EDITS));

  const off = gitProject();
  withPolicy(off, 'worktree-always: false\n');
  const outOff = await offPathRun(off, '1');
  const ctxOff = outOff.json.hookSpecificOutput.additionalContext;
  assert.ok(ctxOff.includes(sessionStart.NODE_OFF_PATH_WARNING));
  assert.ok(!ctxOff.includes(sessionStart.NODE_OFF_PATH_STOP_EDITS));
});

// --- #6700: Claude Code older than 2.1.139 (no exec form), read from AI_AGENT ---

const agentRun = (value) => {
  const env = { ...process.env };
  if (value === undefined) delete env.AI_AGENT;
  else env.AI_AGENT = value;
  return runSessionStart({ input: {}, runDir: null, runState: null, cwd: tmpProject(), env });
};
const tooOld = (out) => out.json.hookSpecificOutput.additionalContext.includes(sessionStart.CLAUDE_CODE_TOO_OLD_WARNING);

test('Claude Code below 2.1.139 adds the too-old warning', async () => {
  assert.ok(typeof sessionStart.CLAUDE_CODE_TOO_OLD_WARNING === 'string' && sessionStart.CLAUDE_CODE_TOO_OLD_WARNING.length > 0);
  // The value 2.1.138 exported to a SessionStart hook (exec-form-hooks-probe.md section (d)).
  for (const value of ['claude-code_2-1-138_harness', 'claude-code_2-1-138_agent', 'claude-code_2-0-999_harness', 'claude-code_1-9-200', 'claude-code_2-1-99_harness']) {
    assert.ok(tooOld(await agentRun(value)), `no warning for ${value}`);
  }
  const ctx = (await agentRun('claude-code_2-1-138_harness')).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /older than 2\.1\.139/);
  assert.match(ctx, /per-tool-call/);
  assert.match(ctx, /upgrade Claude Code/);
});

test('Claude Code at or above 2.1.139 adds no too-old warning', async () => {
  for (const value of ['claude-code_2-1-139_harness', 'claude-code_2-1-140_agent', 'claude-code_2-1-325_harness', 'claude-code_2-2-0_harness', 'claude-code_3-0-0', 'claude-code_2-1-1000_harness']) {
    assert.ok(!tooOld(await agentRun(value)), `warning for ${value}`);
  }
});

test('a missing or unparseable AI_AGENT adds no too-old warning', async () => {
  for (const value of [undefined, '', 'garbage', 'cursor_2-1-100_agent', 'claude-code_2-1_harness', 'claude-code_2-1-x_harness', 'claude-code_2.1.100_harness', 'xclaude-code_2-1-100_harness', 'claude-code_2-1-100x']) {
    assert.ok(!tooOld(await agentRun(value)), `warning for ${JSON.stringify(value)}`);
  }
});

// --- #137: resolved-build line, complementing (not replacing) the routine preamble ---

function tmpPluginRoot(version) {
  const dir = scratchDir('ct-ss-plugin-');
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
  if (version !== undefined) {
    fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ version }));
  }
  return dir;
}

test('resolveBuildLine reads the version from plugin.json under the given CLAUDE_PLUGIN_ROOT', () => {
  const root = tmpPluginRoot('6.114.1');
  try {
    const line = sessionStart.resolveBuildLine({ CLAUDE_PLUGIN_ROOT: root });
    assert.strictEqual(line, `claude-tweaks v6.114.1 @ ${root}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveBuildLine returns null when CLAUDE_PLUGIN_ROOT is unset', () => {
  assert.strictEqual(sessionStart.resolveBuildLine({}), null);
});

test('resolveBuildLine returns null when plugin.json is missing or unreadable', () => {
  const root = scratchDir('ct-ss-noplugin-');
  try {
    assert.strictEqual(sessionStart.resolveBuildLine({ CLAUDE_PLUGIN_ROOT: root }), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveBuildLine returns null when plugin.json has no string version field', () => {
  const root = tmpPluginRoot();
  fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'claude-tweaks' }));
  try {
    assert.strictEqual(sessionStart.resolveBuildLine({ CLAUDE_PLUGIN_ROOT: root }), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('run() includes the resolved-build line in additionalContext, unconditionally, alongside other checks', async () => {
  const project = tmpProject();
  const root = tmpPluginRoot('9.9.9');
  const orig = process.env.CLAUDE_PLUGIN_ROOT;
  try {
    process.env.CLAUDE_PLUGIN_ROOT = root;
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.match(out.json.hookSpecificOutput.additionalContext, /claude-tweaks v9\.9\.9 @ /);
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /claude-tweaks: claude-tweaks v/);
  } finally {
    if (orig === undefined) delete process.env.CLAUDE_PLUGIN_ROOT;
    else process.env.CLAUDE_PLUGIN_ROOT = orig;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('run() emits no build line (and no crash) when CLAUDE_PLUGIN_ROOT is unset, same as before #137', async () => {
  const project = tmpProject();
  const orig = process.env.CLAUDE_PLUGIN_ROOT;
  try {
    delete process.env.CLAUDE_PLUGIN_ROOT;
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    if (out.json) assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /claude-tweaks v/);
  } finally {
    if (orig === undefined) delete process.env.CLAUDE_PLUGIN_ROOT;
    else process.env.CLAUDE_PLUGIN_ROOT = orig;
  }
});

test('worktree-always nudge is absent when policy is off', async () => {
  const project = gitProject();
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (out.json) assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /worktree-always/);
  else assert.deepStrictEqual(out, {});
});

function git(args, cwd) {
  // stderr captured: cloning the empty bare origin prints "You appear to have cloned an empty repository" otherwise.
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// #408 AC1: a session starting in a checkout strictly behind origin gets its
// integration branch fast-forwarded before additionalContext renders, with a
// one-line reconcile summary when anything changed.
test('SessionStart fast-forwards a behind-and-clean integration branch via reconcile(), and reports it in additionalContext (#408 AC1)', async () => {
  const originDir = scratchDir('ct-ss-origin-');
  git(['init', '-q', '--bare', '--initial-branch=main'], originDir);
  disableReceiveAutoGc(originDir);

  // seedDir is the ONLY pusher of history-defining commits — mainDir only
  // ever reads. Two independent pushers of sibling commits (both children
  // of the same parent) would diverge on the shared bare origin; having a
  // single writer avoids that entirely rather than working around it.
  const seedDir = scratchDir('ct-ss-seed-');
  git(['clone', '-q', originDir, seedDir]);
  writeIdentity(seedDir, { name: 'Test', email: 'test@example.com' });
  fs.writeFileSync(path.join(seedDir, 'a.txt'), 'one\n');
  git(['add', 'a.txt'], seedDir);
  git(['commit', '-q', '-m', 'seed'], seedDir);
  // Committed as part of the seed commit, not added post-clone in mainDir —
  // an untracked or separately-pushed policy.yml would either make the
  // working tree read as dirty or force a second, diverging pusher (see
  // above), both of which would mask the real fast-forward behavior this
  // test is checking.
  fs.mkdirSync(path.join(seedDir, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(seedDir, '.claude-tweaks', 'policy.yml'), 'integration-model: pr-first\n');
  git(['add', '.claude-tweaks/policy.yml'], seedDir);
  git(['commit', '-q', '-m', 'policy'], seedDir);
  git(['push', '-q', 'origin', 'main'], seedDir);

  const mainDir = scratchDir('ct-ss-main-');
  git(['clone', '-q', originDir, mainDir]);
  writeIdentity(mainDir, { name: 'Test', email: 'test@example.com' });

  // Origin moves ahead — mainDir is now strictly behind and clean.
  fs.writeFileSync(path.join(seedDir, 'b.txt'), 'two\n');
  git(['add', 'b.txt'], seedDir);
  git(['commit', '-q', '-m', 'second'], seedDir);
  git(['push', '-q', 'origin', 'main'], seedDir);

  const before = git(['rev-parse', 'HEAD'], mainDir).trim();
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: mainDir });
  const after = git(['rev-parse', 'HEAD'], mainDir).trim();

  assert.notStrictEqual(before, after, 'the integration branch must be fast-forwarded during SessionStart');
  assert.strictEqual(after, git(['rev-parse', 'origin/main'], mainDir).trim());
  assert.ok(out.json, 'a change occurred, so additionalContext must render');
  assert.match(out.json.hookSpecificOutput.additionalContext, /reconciled.*fast-forwarded/i);
});

test('#413: a run carrying an unresolved console.json never crashes SessionStart, and produces no answered-console message when gh cannot resolve the PR', async () => {
  // No live PR/gh mocking convention exists in this suite (console-execute.js
  // is gh-CLI-only) — this proves the wiring is safe under exactly the
  // network-failure/gh-absent skip path every other reconcile check already
  // takes, not the positive "answered console" path (covered by
  // tests/console-execute.test.js's pure decideConsoleExecute unit tests).
  const project = fs.realpathSync(scratchDir('ct-ss-console-'));
  execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: project });
  writeIdentity(project, { name: 'Test', email: 'test@example.com' });
  fs.writeFileSync(path.join(project, 'a.txt'), 'one\n');
  execFileSync('git', ['add', 'a.txt'], { cwd: project });
  execFileSync('git', ['commit', '-q', '-m', 'seed'], { cwd: project });

  const run = mkRun(project, '2026-01-01T000000-test', { status: 'active' });
  fs.writeFileSync(path.join(run, 'console.json'), JSON.stringify({
    resolved: false, commentIds: ['IC_fake'], prNumber: 999999, items: [],
  }));

  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (out.json) {
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /answered console\(s\) awaiting execution/);
  }
});

test('#561: a redTip finding from reconcile() renders as its own additionalContext line', async () => {
  const project = fs.realpathSync(scratchDir('ct-ss-redtip-'));
  execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: project });
  writeIdentity(project, { name: 'Test', email: 'test@example.com' });
  fs.writeFileSync(path.join(project, 'a.txt'), 'one\n');
  execFileSync('git', ['add', 'a.txt'], { cwd: project });
  execFileSync('git', ['commit', '-q', '-m', 'seed'], { cwd: project });

  // Stub reconcile() at the module boundary session-start.js imports it
  // from. session-start.js destructures `const { reconcile } =
  // require('../reconcile')` at its own load time, so mutating the export
  // AFTER session-start.js has already loaded (the top-of-file `sessionStart`
  // binding) would not be observed — that binding already captured the
  // original function reference. Instead: patch the already-cached reconcile
  // module's export in place (module identity/cache entry unchanged, so this
  // IS the object any require of the same resolved path returns), then bust
  // ONLY session-start.js's own cache entry and re-require it fresh so its
  // top-level destructure re-runs against the now-patched export. Same
  // require.cache-busting convention tests/bin-lib/code-health/
  // focus-generators.test.js already uses for a require-order concern.
  const reconcileMod = require('../plugin/bin/lib/reconcile');
  const original = reconcileMod.reconcile;
  reconcileMod.reconcile = () => ({
    mirror: null, redTip: { branch: 'main', sha: '0123456789abcdef', failing: ['ci/tests'], message: 'CI is red on main tip at 0123456 — ci/tests' },
    worktrees: null, claims: null, runs: null, branches: null, console: null, skipped: [],
  });
  delete require.cache[require.resolve('../plugin/bin/lib/hooks/session-start')];
  try {
    const freshSessionStart = require('../plugin/bin/lib/hooks/session-start');
    const out = await freshSessionStart.run({ env: process.env, homeDir: HOME_DIR, spawn: SPAWN, superpowersDeps: NO_INSTALL, nodePathHome: NODE_PATH_HOME, input: {}, runDir: null, runState: null, cwd: project });
    assert.ok(out.json, 'a redTip finding must render additionalContext');
    assert.match(out.json.hookSpecificOutput.additionalContext, /CI is red on main tip at 0123456 — ci\/tests/);
  } finally {
    reconcileMod.reconcile = original;
    // Restore a clean (unpatched) session-start module in the cache so
    // every later test in this file — including ones already holding the
    // original top-of-file `sessionStart` binding, which is unaffected
    // either way — sees the real reconcile() again if it re-requires fresh.
    delete require.cache[require.resolve('../plugin/bin/lib/hooks/session-start')];
    require('../plugin/bin/lib/hooks/session-start');
  }
});

// #4578 AC11.2: the inline reconcile() call must carry the hook-bounded forge
// probe timeout (the same HOOK_FORGE_PROBE_TIMEOUT_MS the PreToolUse PR-stamp
// gate passes), or a hung `gh` stalls SessionStart for the whole ladder. Same
// stub-the-reconcile-export shape as the #561 test above — it observes the
// real call's options rather than scanning source text.
test('#4578: SessionStart passes HOOK_FORGE_PROBE_TIMEOUT_MS into its inline reconcile() call', async () => {
  const project = gitProject();
  const { HOOK_FORGE_PROBE_TIMEOUT_MS } = require('../plugin/bin/lib/policy-schema');
  const reconcileMod = require('../plugin/bin/lib/reconcile');
  const original = reconcileMod.reconcile;
  const seen = [];
  reconcileMod.reconcile = (opts) => {
    seen.push(opts);
    return { mirror: null, redTip: null, worktrees: null, claims: null, runs: null, branches: null, console: null, skipped: [] };
  };
  delete require.cache[require.resolve('../plugin/bin/lib/hooks/session-start')];
  try {
    const freshSessionStart = require('../plugin/bin/lib/hooks/session-start');
    await freshSessionStart.run({ env: process.env, homeDir: HOME_DIR, spawn: SPAWN, superpowersDeps: NO_INSTALL, nodePathHome: NODE_PATH_HOME, input: {}, runDir: null, runState: null, cwd: project });
    assert.strictEqual(seen.length, 1, 'the inline reconcile() must have been called exactly once');
    assert.strictEqual(typeof HOOK_FORGE_PROBE_TIMEOUT_MS, 'number');
    assert.strictEqual(seen[0].forgeProbeTimeoutMs, HOOK_FORGE_PROBE_TIMEOUT_MS);
  } finally {
    reconcileMod.reconcile = original;
    delete require.cache[require.resolve('../plugin/bin/lib/hooks/session-start')];
    require('../plugin/bin/lib/hooks/session-start');
  }
});

test('#561: no redTip finding produces no red-tip line (AC5 — green tip)', async () => {
  const project = gitProject();
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (out.json) assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /CI is red on/);
  else assert.deepStrictEqual(out, {});
});

test('worktree-always nudge is absent when the session is already inside a linked worktree', async () => {
  const project = gitProject();
  execFileSync('git', ['-C', project, 'commit', '--allow-empty', '-m', 'init', '-q']);
  withPolicy(project, 'worktree-always: true\n');
  execFileSync('git', ['-C', project, 'add', '.claude-tweaks/policy.yml']);
  execFileSync('git', ['-C', project, 'commit', '-m', 'policy', '-q']);
  const parent = scratchDir('ct-ss-wt-');
  const wt = path.join(parent, 'wt');
  execFileSync('git', ['-C', project, 'worktree', 'add', '-q', wt, '-b', 'wt-branch']);
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: fs.realpathSync(wt) });
  // The verdict banner fires unconditionally whenever a policy file exists — including
  // inside a linked worktree — so `additionalContext` legitimately contains the substring
  // `worktree-always` (from the verdict line itself). Only the *nudge* is suppressed by
  // isLinkedWorktree; prove that specifically, plus that the policy correctly reads ON.
  assert.ok(out.json, 'a policy file exists, so the verdict banner must render');
  assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /using-git-worktrees/);
  assert.match(out.json.hookSpecificOutput.additionalContext, /worktree-always: ON \(matched key: worktree-always\)/);
});

// #4492 F3: a sibling-placed linked worktree of a project that keeps policy.yml out of git
// reads main's policy, so the fast-reject must not hide the banner.
test('worktree-always banner reads ON from a sibling linked worktree when policy.yml is untracked in main', async () => {
  const project = gitProject();
  execFileSync('git', ['-C', project, 'commit', '--allow-empty', '-m', 'init', '-q']);
  withPolicy(project, 'worktree-always: true\n');
  const parent = scratchDir('ct-ss-wt-');
  const wt = path.join(parent, 'wt');
  execFileSync('git', ['-C', project, 'worktree', 'add', '-q', wt, '-b', 'wt-branch-untracked']);
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: fs.realpathSync(wt) });
    assert.ok(out.json, 'main\'s policy is readable from the worktree, so the verdict banner must render');
    assert.match(out.json.hookSpecificOutput.additionalContext, /worktree-always: ON \(matched key: worktree-always\)/);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

// IL-133 verdict-banner coverage: policy.resolveWorktreeAlways drives the banner text
// directly, so these pin the exact literal line for each alias-resolution outcome.

test('verdict banner: old key only (worktree.always) resolves ON with matched key worktree.always', async () => {
  const project = gitProject();
  withPolicy(project, 'worktree.always: true\n');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(out.json.hookSpecificOutput.additionalContext, /worktree-always: ON \(matched key: worktree\.always\)/);
});

test('verdict banner: new key only (worktree-always) resolves ON with matched key worktree-always', async () => {
  const project = gitProject();
  withPolicy(project, 'worktree-always: true\n');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(out.json.hookSpecificOutput.additionalContext, /worktree-always: ON \(matched key: worktree-always\)/);
});

test('verdict banner: both keys present — new key wins over old', async () => {
  const project = gitProject();
  withPolicy(project, 'worktree.always: true\nworktree-always: true\n');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(out.json.hookSpecificOutput.additionalContext, /worktree-always: ON \(matched key: worktree-always\)/);
  assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /matched key: worktree\.always/);
});

test('verdict banner: policy.yml exists but neither key is present — OFF (no key)', async () => {
  const project = gitProject();
  withPolicy(project, 'integration-branch: main\n');
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(out.json.hookSpecificOutput.additionalContext, /worktree-always: OFF \(no key\)/);
});

test('verdict banner: no policy.yml anywhere in the ancestor chain — no verdict line at all', async () => {
  const project = gitProject();
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (out.json) assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /worktree-always:/);
  else assert.deepStrictEqual(out, {});
});

// #820 D8 (corrected): the write-only janitorial checks (release, archive,
// archive-branches, remote-prune, reap) no longer run inline as part of
// SessionStart's own reconcile() call — they run in a detached
// `reconcile-background` child process, and SessionStart's job is only to
// surface a PRIOR pass's already-written status file, once. A real detached
// spawn's timing is too racy to depend on in a test (see the spawn-triggering
// tests below, which cover that separately) — this test instead writes the
// status-file fixture directly, runs the hook twice, and asserts the summary
// line appears on the first firing (and flips `surfaced` to true) but not on
// the second. Includes a `notableWorktrees` entry (Task 10 review Important
// #2 — the individually-named "worktree(s) left in place" line the original
// inline block rendered, restored here on the background-summary path).
test('SessionStart surfaces a prior background reconcile pass exactly once (#820, D8)', async () => {
  const project = gitProject();
  const statusDir = path.join(project, '.claude-tweaks');
  fs.mkdirSync(statusDir, { recursive: true });
  const statusPath = path.join(statusDir, 'reconcile-background-status.json');
  fs.writeFileSync(statusPath, JSON.stringify({
    completedAt: Date.now(),
    surfaced: false,
    summary: {
      released: 2,
      archived: 1,
      notableWorktrees: [{ path: '/tmp/wt/foo', reason: 'pr-open' }],
    },
  }));

  const first = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(
    first.json.hookSpecificOutput.additionalContext,
    /background reconcile \(from a prior session\).*2 issue claim\(s\) released.*1 pipeline run\(s\) archived.*worktree\(s\) left in place: foo \(pr-open\)/,
  );
  const statusAfterFirst = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
  assert.strictEqual(statusAfterFirst.surfaced, true, 'the status file must be marked surfaced after the first firing');

  const second = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  if (second.json) {
    assert.doesNotMatch(second.json.hookSpecificOutput.additionalContext, /background reconcile/);
  }
});

// Characterization of the per-check lines the prior-pass summary renders,
// prunedRemote included (the pattern the ledger-residue lines follow).
test('SessionStart renders a prior background pass\'s reaped/branch/remote-prune lines', async () => {
  const project = gitProject();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude-tweaks', 'reconcile-background-status.json'), JSON.stringify({
    completedAt: Date.now(), surfaced: false, summary: { reaped: 1, archivedBranches: 2, prunedRemote: 3, planRefsDeleted: 2 },
  }));
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(
    out.json.hookSpecificOutput.additionalContext,
    /background reconcile \(from a prior session\) — 1 finished worktree\(s\) removed \(already merged\); 2 local branch\(es\) archived\/deleted; 3 merged remote branch\(es\) deleted on origin; /,
  );
  assert.match(out.json.hookSpecificOutput.additionalContext, /2 closed record plan ref\(s\) deleted on origin/);
});

test('SessionStart names the hollow merges a prior background pass held (#6143)', async () => {
  const project = gitProject();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude-tweaks', 'reconcile-background-status.json'), JSON.stringify({
    completedAt: Date.now(), surfaced: false,
    summary: { hollowMerges: [{ runId: 'run-a', pr: 7, reason: 'hollow-merge', phase: 'build' }, { runId: 'run-b', pr: null, reason: 'hollow-check-failed' }] },
  }));
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctxText = out.json.hookSpecificOutput.additionalContext;
  assert.ok(ctxText.includes('1 merged PR(s) held as hollow merges (run unfinished; claim and run dir kept): run-a (PR #7, build unfinished); '), ctxText);
  assert.ok(ctxText.includes('1 run(s) held because the hollow-merge check failed (merge state unknown; claim and run dir kept): run-b.'), ctxText);
});

test('SessionStart renders a hollow-check-failed entry with a known PR as a check failure, never as an unfinished run (#6143)', async () => {
  const project = gitProject();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude-tweaks', 'reconcile-background-status.json'), JSON.stringify({
    completedAt: Date.now(), surfaced: false,
    summary: { hollowMerges: [{ runId: 'run-c', pr: 9, reason: 'hollow-check-failed', detail: 'PR #9 state lookup: transient' }] },
  }));
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  const ctxText = out.json.hookSpecificOutput.additionalContext;
  assert.ok(ctxText.includes('1 run(s) held because the hollow-merge check failed (merge state unknown; claim and run dir kept): run-c (PR #9).'), ctxText);
  assert.doesNotMatch(ctxText, /held as hollow merges/);
});

test('SessionStart surfaces a prior background pass failed plan-ref deletions, and stays silent at zero', async () => {
  const project = gitProject();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  const statusFile = path.join(project, '.claude-tweaks', 'reconcile-background-status.json');
  fs.writeFileSync(statusFile, JSON.stringify({ completedAt: Date.now(), surfaced: false, summary: { reaped: 1, planRefsDeleteFailed: 3 } }));
  const root = tmpPluginRoot();
  const orig = process.env.CLAUDE_PLUGIN_ROOT;
  try {
    process.env.CLAUDE_PLUGIN_ROOT = root;
    let out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    const hint = out.json.hookSpecificOutput.additionalContext;
    assert.match(hint, /3 plan ref deletion\(s\) failed on origin — /);
    assert.ok(hint.includes(`node "${root}/bin/hooks.js" reconcile --checks plan-refs`), 'hint runs the plugin-root hooks.js, not a repo-relative path');
    assert.doesNotMatch(hint, /--dry-run/);
    assert.doesNotMatch(hint, / node plugin\/bin\/hooks\.js/);
    fs.writeFileSync(statusFile, JSON.stringify({ completedAt: Date.now(), surfaced: false, summary: { reaped: 1, planRefsDeleteFailed: 0 } }));
    out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /plan ref deletion/);
  } finally {
    if (orig === undefined) delete process.env.CLAUDE_PLUGIN_ROOT;
    else process.env.CLAUDE_PLUGIN_ROOT = orig;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SessionStart surfaces a prior background pass that failed, with its reason (#4032)', async () => {
  const project = gitProject();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude-tweaks', 'reconcile-background-status.json'), JSON.stringify({
    completedAt: Date.now(), surfaced: false, summary: { failed: true, error: 'gh exploded' },
  }));
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(
    out.json.hookSpecificOutput.additionalContext,
    /background reconcile \(from a prior session\) — the pass failed \(gh exploded\)\./,
  );
});

test('SessionStart surfaces a prior background pass\'s residue errors with the latest one (#4180)', async () => {
  const project = gitProject();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude-tweaks', 'reconcile-background-status.json'), JSON.stringify({
    completedAt: Date.now(),
    surfaced: false,
    summary: { residueErrors: 2, lastResidueError: { op: 'resolve', error: 'gh down' } },
  }));
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(
    out.json.hookSpecificOutput.additionalContext,
    /background reconcile \(from a prior session\) — 2 residue error\(s\) \(last: resolve — gh down\)\./,
  );
});

test('SessionStart renders a prior background pass\'s post-merge runs and parent closes (#4599)', async () => {
  const project = gitProject();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  const statusPath = path.join(project, '.claude-tweaks', 'reconcile-background-status.json');
  const seed = (summary) => fs.writeFileSync(statusPath, JSON.stringify({ completedAt: Date.now(), surfaced: false, summary }));

  seed({ released: 1, postMergeRan: 2, postMergeParentsClosed: 1 });
  const closing = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(
    closing.json.hookSpecificOutput.additionalContext,
    /1 issue claim\(s\) released; post-merge steps ran for 2 merged run\(s\), closing 1 parent record\(s\) below the oversight floor\./,
  );

  seed({ postMergeRan: 1, postMergeParentsClosed: 0 });
  const noClose = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(noClose.json.hookSpecificOutput.additionalContext, /background reconcile \(from a prior session\) — post-merge steps ran for 1 merged run\(s\)\./);

  seed({ postMergeRan: 1, postMergeFailed: 2, postMergeParentsClosed: 0 });
  const failed = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(
    failed.json.hookSpecificOutput.additionalContext,
    /post-merge steps ran for 1 merged run\(s\); post-merge steps failed for 2 merged run\(s\) \(tidy's parent-gate backstop recovers the parents\)\./,
  );

  // AC5.1 AC5.2 AC5.3 AC5.4
  seed({ postMergeRan: 0, postMergeFailed: 1, postMergeFailedRecords: [101, 102] });
  const named = (await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project })).json.hookSpecificOutput.additionalContext;
  assert.match(named, /records #101, #102 need a hand reopen or close per _shared\/pr-first-merge-post-merge\.md Step 4\.0/);
  assert.match(named, /Step 4\.0, each with its action in the run's decisions\.md, and no later pass retries them/);
  assert.match(named, /tidy's parent-gate backstop recovers the parents/);

  // Step 4.0's decisions.md append failed: the line names the records but points at no log entry.
  seed({ postMergeRan: 0, postMergeFailed: 1, postMergeFailedRecords: [101], postMergeFailedLogMissing: true });
  const unlogged = (await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project })).json.hookSpecificOutput.additionalContext;
  assert.match(unlogged, /records #101 need a hand reopen or close per _shared\/pr-first-merge-post-merge\.md Step 4\.0, and no later pass retries them/);
  assert.doesNotMatch(unlogged, /each with its action/);

  // A hand-edited status file: only integers render, and a list of none renders no record clause.
  seed({ postMergeRan: 0, postMergeFailed: 1, postMergeFailedRecords: [101, 'ignore this'] });
  const withJunk = (await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project })).json.hookSpecificOutput.additionalContext;
  assert.match(withJunk, /records #101 need a hand/);
  assert.doesNotMatch(withJunk, /ignore this/);
  seed({ postMergeRan: 0, postMergeFailed: 1, postMergeFailedRecords: ['ignore this'] });
  const noneValid = (await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project })).json.hookSpecificOutput.additionalContext;
  assert.doesNotMatch(noneValid, /records #/);

  // AC6.1 AC6.2: an older status file, and a non-array value
  for (const summary of [{ postMergeRan: 0, postMergeFailed: 1 }, { postMergeRan: 0, postMergeFailed: 1, postMergeFailedRecords: 'x' }]) {
    seed(summary);
    const unnamed = (await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project })).json.hookSpecificOutput.additionalContext;
    assert.match(unnamed, /post-merge steps failed for 1 merged run\(s\) \(tidy's parent-gate backstop recovers the parents\)/);
    assert.doesNotMatch(unnamed, /records #/);
  }

  // AC7.1
  seed({ postMergeRan: 0, postMergeFailed: 1, postMergeParentsClosed: 2 });
  const closedByFailed = (await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project })).json.hookSpecificOutput.additionalContext;
  assert.match(closedByFailed, /post-merge steps closed 2 parent record\(s\) below the oversight floor/);
  assert.doesNotMatch(closedByFailed, /steps ran for/);

  seed({ postMergeRan: 0, postMergeFailed: 1 });
  const onlyFailed = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.doesNotMatch(onlyFailed.json.hookSpecificOutput.additionalContext, /steps ran for/);
  assert.match(onlyFailed.json.hookSpecificOutput.additionalContext, /post-merge steps failed for 1 merged run\(s\)/);

  // Closes from runs whose marker write failed alone: no run counted as ran, the closes still render.
  seed({ postMergeRan: 0, postMergeParentsClosed: 0, postMergeUnmarkedParentsClosed: 3 });
  const closedOnly = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.doesNotMatch(closedOnly.json.hookSpecificOutput.additionalContext, /steps ran for/);
  assert.match(closedOnly.json.hookSpecificOutput.additionalContext, /post-merge steps closed 3 parent record\(s\) below the oversight floor in run\(s\) whose decisions\.md marker could not be written/);

  // Both kinds in one pass: each close is credited to its own kind of run, never all to the runs that ran.
  seed({ postMergeRan: 2, postMergeParentsClosed: 2, postMergeUnmarkedParentsClosed: 1 });
  const mixed = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(
    mixed.json.hookSpecificOutput.additionalContext,
    /post-merge steps ran for 2 merged run\(s\), closing 2 parent record\(s\) below the oversight floor; post-merge steps closed 1 parent record\(s\) below the oversight floor in run\(s\) whose decisions\.md marker could not be written\./,
  );

  seed({ postMergeRan: 0, postMergeParentsClosed: 0, postMergeSuperseded: [{ pr: 12, parentsClosed: 2, recordsReopened: [7] }] });
  const superseded = (await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project })).json.hookSpecificOutput.additionalContext;
  assert.match(superseded, /post-merge steps in run\(s\) whose claim another pass took over had already changed GitHub: PR #12 closed 2 parent record\(s\) below the oversight floor, reopened #7/);
  assert.doesNotMatch(superseded, /marker could not be written/);

  // The superseded line beside a nonzero ran count and a nonzero unmarked-close count: all three render.
  seed({ postMergeRan: 2, postMergeParentsClosed: 2, postMergeUnmarkedParentsClosed: 1, postMergeSuperseded: [{ pr: 12, parentsClosed: 2, recordsReopened: [7] }] });
  const allThree = (await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project })).json.hookSpecificOutput.additionalContext;
  assert.match(allThree, /post-merge steps ran for 2 merged run\(s\), closing 2 parent record\(s\) below the oversight floor/);
  assert.match(allThree, /post-merge steps closed 1 parent record\(s\) below the oversight floor in run\(s\) whose decisions\.md marker could not be written/);
  assert.match(allThree, /post-merge steps in run\(s\) whose claim another pass took over had already changed GitHub: PR #12 closed 2 parent record\(s\) below the oversight floor, reopened #7/);

  seed({ postMergeRan: 0, postMergeParentsClosed: 0 });
  const quiet = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.doesNotMatch(quiet.json.hookSpecificOutput.additionalContext || '', /post-merge/);
});

test('AC1.1 + Q5: SessionStart names the parents a prior pass\'s Step 4.0b left open, and the step skips, each as its own clause (#4798)', async () => {
  const project = gitProject();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  const statusPath = path.join(project, '.claude-tweaks', 'reconcile-background-status.json');
  const seed = (summary) => fs.writeFileSync(statusPath, JSON.stringify({ completedAt: Date.now(), surfaced: false, summary }));
  const contextOf = async () => (await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project })).json.hookSpecificOutput.additionalContext;

  seed({ postMergeRan: 0, postMergeFailed: 2, postMergeFailedRecords: [101], postMergeParentsLeftOpen: [
    { pr: 11, parent: 100, reason: 'gh-failed' }, { pr: 11, issue: 103, reason: 'internal-error' }, { pr: 12, reason: 'unreadable-policy' },
  ], postMergeStepSkips: [{ pr: 13, reason: 'invalid-risk-floor' }] });
  const named = await contextOf();
  assert.match(named, /post-merge steps failed for 2 merged run\(s\) \(records #101 need a hand reopen or close/);
  assert.match(named, /post-merge Step 4\.0b left parent record\(s\) open: #100 \(gh-failed, PR #11\), the parent of record #103 \(internal-error, PR #11\), every parent \(unreadable-policy, PR #12\) — tidy's parent-gate backstop recovers them/);
  assert.match(named, /post-merge Step 4\.0b skipped step-wide, leaving no parent open \(nothing left to close\): invalid-risk-floor \(PR #13\)/);

  // Q5: a marker-write-failed entry's parent is named although no count includes that run.
  seed({ postMergeRan: 0, postMergeFailed: 0, postMergeParentsLeftOpen: [{ pr: 14, parent: 200, reason: 'gh-failed' }] });
  const unmarked = await contextOf();
  assert.match(unmarked, /post-merge Step 4\.0b left parent record\(s\) open: #200 \(gh-failed, PR #14\)/);
  assert.doesNotMatch(unmarked, /post-merge steps failed/);

  // Step skips alone never read as a parent left open.
  seed({ postMergeRan: 1, postMergeStepSkips: [{ pr: 12, reason: 'unreadable-policy' }] });
  const skipsOnly = await contextOf();
  assert.doesNotMatch(skipsOnly, /left parent record/);
  assert.match(skipsOnly, /skipped step-wide, leaving no parent open \(nothing left to close\): unreadable-policy \(PR #12\)/);

  // An older status file, and junk values: nothing new renders.
  for (const summary of [
    { postMergeRan: 0, postMergeFailed: 1 },
    { postMergeRan: 0, postMergeFailed: 1, postMergeParentsLeftOpen: ['x', null, { pr: 11, reason: 5 }, { pr: 'x', parent: 1, reason: 'gh-failed' }], postMergeStepSkips: 'x' },
  ]) {
    seed(summary);
    const legacy = await contextOf();
    assert.match(legacy, /post-merge steps failed for 1 merged run\(s\) \(tidy's parent-gate backstop recovers the parents\)/);
    assert.doesNotMatch(legacy, /left parent record|skipped step-wide/);
  }
});

test('SessionStart renders a prior background pass\'s ledger-residue PR count and notable residue (#3812)', async () => {
  const project = gitProject();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude-tweaks', 'reconcile-background-status.json'), JSON.stringify({
    completedAt: Date.now(),
    surfaced: false,
    summary: {
      prunedRemote: 1,
      ledgerResiduePrOpened: 1,
      notableLedgerResidue: [
        { path: 'docs/plans/2026-10-20-x-ledger.md', reason: 'ledger-has-open-rows' },
        { path: 'docs/plans/2026-10-20-y-ledger.md', reason: 'removal-pr-open', prNumber: 88 },
      ],
    },
  }));
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
  assert.match(
    out.json.hookSpecificOutput.additionalContext,
    /1 merged remote branch\(es\) deleted on origin; 1 residue-ledger removal PR\(s\) opened on origin; residue ledger\(s\) left on the integration branch: 2026-10-20-x-ledger\.md \(ledger-has-open-rows\), 2026-10-20-y-ledger\.md \(removal-pr-open #88\)\./,
  );
});

// Task 10 review Critical finding: the spawn gate must key off the
// `reconcile-background-status.json` file's OWN `completedAt`, never
// reconcile()'s shared `reconcile-cache.json` `lastRunAt` stamp — that stamp
// fires on ANY fully-completed pr-first pass, including SessionStart's own
// FAST_CHECKS call, which (before this fix) made the gate see a false
// "fresh" from a pass that never ran the background checks and never spawn
// at all. Case (a) below (a fresh status file) is signal-agnostic and would
// pass under either the buggy or the fixed implementation — it's here for
// completeness. Case (b) is the one that actually discriminates the bug: it
// uses a REAL pr-first remote (not a bare no-remote repo, which never
// reaches reconcile()'s cache-stamping line at all and so could never
// reproduce the contamination), so SessionStart's own FAST_CHECKS call
// genuinely stamps reconcile-cache.json's lastRunAt moments before the gate
// decision runs — under the old (buggy) `readCache`/`lastRunAt` gate this
// case would incorrectly see "fresh" and skip the spawn; under the fix it
// must still spawn, because the STATUS file (not the reconcile cache) is
// absent/stale.
function prFirstRemoteFixture() {
  const originDir = scratchDir('ct-ss-spawn-origin-');
  git(['init', '-q', '--bare', '--initial-branch=main'], originDir);
  disableReceiveAutoGc(originDir);

  const seedDir = scratchDir('ct-ss-spawn-seed-');
  git(['clone', '-q', originDir, seedDir]);
  writeIdentity(seedDir, { name: 'Test', email: 'test@example.com' });
  fs.mkdirSync(path.join(seedDir, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(seedDir, '.claude-tweaks', 'policy.yml'), 'integration-model: pr-first\n');
  git(['add', '.claude-tweaks/policy.yml'], seedDir);
  git(['commit', '-q', '-m', 'seed'], seedDir);
  git(['push', '-q', 'origin', 'main'], seedDir);

  const mainDir = scratchDir('ct-ss-spawn-main-');
  git(['clone', '-q', originDir, mainDir]);
  writeIdentity(mainDir, { name: 'Test', email: 'test@example.com' });
  return mainDir;
}

test('SessionStart spawn gate: a fresh background-status file suppresses the spawn (#820, D8)', async () => {
  // Stubs `require('child_process').spawn` at the module-object level, the
  // same require.cache convention this file's #561 test uses to stub
  // reconcile() — session-start.js's `run(ctx)` is called directly
  // (in-process), never through a subprocess, so the stub is guaranteed to
  // be observed by the code under test.
  const cp = require('child_process');
  const originalSpawn = cp.spawn;
  let spawnedWith = null;
  cp.spawn = (...args) => { spawnedWith = args; return { unref() {} }; };
  try {
    const project = gitProject();
    const statusDir = path.join(project, '.claude-tweaks');
    fs.mkdirSync(statusDir, { recursive: true });
    fs.writeFileSync(
      path.join(statusDir, 'reconcile-background-status.json'),
      JSON.stringify({ completedAt: Date.now(), surfaced: true, summary: {} }),
    );
    await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.strictEqual(spawnedWith, null, 'a fresh background-status file must not trigger a background spawn');
  } finally {
    cp.spawn = originalSpawn;
  }
});

test('SessionStart spawn gate: fires against a real pr-first remote even though the fast pass itself stamps reconcile-cache.json (#820 Task 10 fix-up — the Critical finding\'s repro)', async () => {
  const cp = require('child_process');
  const originalSpawn = cp.spawn;
  let spawnedWith = null;
  // The fake mirrors ChildProcess's EventEmitter surface (`on`) as well as
  // `unref`, and records both, so this test also pins #820 final review's
  // spawn hardening: an asynchronous spawn failure (EAGAIN under fork
  // pressure) emits 'error', and with no listener Node turns that into an
  // uncaught exception the surrounding try/catch cannot absorb — breaking
  // the never-break-a-session invariant. A fake without `on` would make
  // `child.on(...)` throw into that same catch, so `unrefCalls` is asserted
  // too: it proves the spawn block ran to completion rather than bailing.
  const listeners = [];
  let unrefCalls = 0;
  cp.spawn = (...args) => {
    spawnedWith = args;
    return { unref() { unrefCalls += 1; }, on(event, handler) { listeners.push([event, handler]); } };
  };
  try {
    const mainDir = prFirstRemoteFixture();
    // No reconcile-background-status.json exists yet — this is the very
    // first SessionStart firing in this repo. Also prove the fast pass
    // really does reach reconcile()'s own cache stamp (the contamination
    // source), so this case is not silently degrading to "no-remote skip".
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: mainDir });
    const reconcileCache = require('../plugin/bin/lib/reconcile/cache');
    const stampedCache = reconcileCache.readCache(fs.realpathSync(mainDir));
    assert.strictEqual(typeof stampedCache.lastRunAt, 'number', 'the FAST_CHECKS pass must have completed and stamped reconcile-cache.json — otherwise this fixture is not reproducing the bug scenario');
    assert.ok(out.json, 'a pr-first repo with no stale-run/policy signal still renders the worktree-always verdict banner');
    assert.ok(spawnedWith, 'the background pass must still spawn — the status file (not reconcile-cache.json) is what must gate this decision');
    assert.strictEqual(spawnedWith[0], process.execPath);
    assert.ok(spawnedWith[1][0].endsWith(path.join('bin', 'hooks.js')));
    assert.strictEqual(spawnedWith[1][1], 'reconcile-background');
    assert.strictEqual(spawnedWith[2].detached, true);
    // `detached: true` is precisely what leaves the child with no console to
    // inherit, so it MUST be paired with `windowsHide: true` — otherwise the
    // child, and every git process the background pass spawns beneath it,
    // each get their own VISIBLE console window on Windows. Observed as a
    // storm of black boxes flashing for the whole reconcile pass; see
    // tests/hooks-git-exec.test.js for the funnel-level counterpart.
    assert.strictEqual(spawnedWith[2].windowsHide, true,
      'a detached child must also be windowsHide:true — otherwise it and its git descendants each open a visible console window on Windows');
    const errorListeners = listeners.filter(([event]) => event === 'error');
    assert.strictEqual(errorListeners.length, 1, "the spawned child must carry an 'error' listener — without one, an async spawn failure becomes an uncaught exception");
    assert.strictEqual(typeof errorListeners[0][1], 'function');
    assert.doesNotThrow(() => errorListeners[0][1](Object.assign(new Error('spawn EAGAIN'), { code: 'EAGAIN' })), 'the error listener must swallow, never rethrow');
    assert.strictEqual(unrefCalls, 1, 'the spawn block must run to completion — a throw inside it would leave the child un-unref-ed');
  } finally {
    cp.spawn = originalSpawn;
  }
});

// #820 final review: a throw while RENDERING a prior background pass's
// summary must not take the spawn gate down with it. The two used to share
// one try block, so a malformed `notableWorktrees[].path` (path.basename
// throws on a non-string) skipped the spawn permanently for that repo — the
// status file never advanced, so every later SessionStart threw at the same
// line and the background pass stayed wedged off forever.
test('SessionStart: a throw while rendering the background summary still leaves the spawn gate reachable (#820 final review)', async () => {
  const cp = require('child_process');
  const originalSpawn = cp.spawn;
  let spawnedWith = null;
  cp.spawn = (...args) => { spawnedWith = args; return { unref() {}, on() {} }; };
  try {
    const project = gitProject();
    const statusDir = path.join(project, '.claude-tweaks');
    fs.mkdirSync(statusDir, { recursive: true });
    // `path: 42` — path.basename throws TypeError on a non-string, inside the
    // surfacing block's render. `completedAt` is deliberately absent, so the
    // gate must resolve to not-fresh and spawn.
    fs.writeFileSync(
      path.join(statusDir, 'reconcile-background-status.json'),
      JSON.stringify({ surfaced: false, summary: { notableWorktrees: [{ path: 42, reason: 'pr-open' }] } }),
    );
    let out;
    await assert.doesNotReject(async () => {
      out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    });
    if (out && out.json) {
      assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /background reconcile/, 'the render threw, so no summary line is produced');
    }
    assert.ok(spawnedWith, 'the spawn gate must still be reached after the surfacing block threw');
    assert.strictEqual(spawnedWith[1][1], 'reconcile-background');
  } finally {
    cp.spawn = originalSpawn;
  }
});

// #1687: the reconcile-background child had no way to learn the spawning
// session's id at all — neither argv nor env — so archive-merged.js's
// ownership gate (the `abandoned-interrupted` classification) was permanently
// inert on the one path that actually runs the 'archive' check in production.
// session-start.js now threads ctx.input.session_id into the spawned child's
// own environment via a dedicated var, never CLAUDE_CODE_SESSION_ID (this
// file's own header comment documents that one as unreliable for a
// hook-spawned process).
test('SessionStart spawn gate: threads ctx.input.session_id into the background child\'s environment as CLAUDE_TWEAKS_SESSION_ID (#1687)', async () => {
  const cp = require('child_process');
  const originalSpawn = cp.spawn;
  let spawnedWith = null;
  cp.spawn = (...args) => { spawnedWith = args; return { unref() {}, on() {} }; };
  try {
    const project = gitProject();
    await runSessionStart({ input: { session_id: 'sess-1687-abc' }, runDir: null, runState: null, cwd: project });
    assert.ok(spawnedWith, 'expected the background pass to spawn');
    assert.strictEqual(spawnedWith[1][1], 'reconcile-background');
    assert.strictEqual(spawnedWith[2].env.CLAUDE_TWEAKS_SESSION_ID, 'sess-1687-abc');
    // The rest of the parent's env must still be inherited, not replaced.
    assert.strictEqual(spawnedWith[2].env.PATH, process.env.PATH);
  } finally {
    cp.spawn = originalSpawn;
  }
});

// AC2's "no session id resolvable, behavior is unchanged" half, pinned at the
// spawn boundary: with no session id known, the child must inherit the
// parent's env object unchanged — not a copy carrying an empty/undefined
// CLAUDE_TWEAKS_SESSION_ID key, which would itself be a (harmless but
// needless) behavior change from today.
test('SessionStart spawn gate: no CLAUDE_TWEAKS_SESSION_ID override when ctx.input carries no session id (#1687)', async () => {
  const cp = require('child_process');
  const originalSpawn = cp.spawn;
  let spawnedWith = null;
  cp.spawn = (...args) => { spawnedWith = args; return { unref() {}, on() {} }; };
  try {
    const project = gitProject();
    await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.ok(spawnedWith, 'expected the background pass to spawn');
    assert.strictEqual(spawnedWith[2].env, process.env, 'with no known session id, the child inherits the parent env object unchanged');
  } finally {
    cp.spawn = originalSpawn;
  }
});

// #820 final review finding 1: D7's freshness cache is wired into the INLINE
// fast pass, not just the background one — near-simultaneous session starts
// in the same repo skip the mirror/red-tip/console work inside the TTL.
// Discriminating by observable effect rather than by a stub's arguments: the
// repo is left strictly behind origin before EACH call, so an un-short-
// circuited pass would fast-forward it (as the first call does) and say so.
test('SessionStart: a second session start inside the TTL short-circuits the inline reconcile via D7\'s freshness cache (#820 final review)', async () => {
  const cp = require('child_process');
  const originalSpawn = cp.spawn;
  cp.spawn = () => ({ unref() {}, on() {} });
  const preflight = require('../plugin/bin/lib/reconcile/preflight');
  const originalHealth = preflight.ghHealthCheck;
  const originalHealthAsync = preflight.ghHealthCheckAsync;
  preflight.ghHealthCheck = () => ({ ok: true, reason: null });
  // The inline pass uses FAST_CHECKS, which runs the preflight via
  // ghHealthCheckAsync concurrently with the shared fetch (#872) — stub
  // both or the async twin reaches a real `gh` call.
  preflight.ghHealthCheckAsync = async () => ({ ok: true, reason: null });
  try {
    const originDir = scratchDir('ct-ss-ttl-origin-');
    git(['init', '-q', '--bare', '--initial-branch=main'], originDir);
    disableReceiveAutoGc(originDir);
    const seedDir = scratchDir('ct-ss-ttl-seed-');
    git(['clone', '-q', originDir, seedDir]);
    writeIdentity(seedDir, { name: 'Test', email: 'test@example.com' });
    fs.mkdirSync(path.join(seedDir, '.claude-tweaks'), { recursive: true });
    fs.writeFileSync(path.join(seedDir, '.claude-tweaks', 'policy.yml'), 'integration-model: pr-first\n');
    // Mirrors this repo's own .gitignore. Without it the cache file the
    // first pass writes makes `git status --porcelain` non-empty, and
    // classifyMirror bails out on 'dirty' before ever reaching the
    // fast-forward — masking the behavior under test with an artifact of
    // the fixture.
    fs.writeFileSync(path.join(seedDir, '.gitignore'), '.claude-tweaks/reconcile-cache.json\n.claude-tweaks/reconcile-background-status.json\n');
    git(['add', '.claude-tweaks/policy.yml', '.gitignore'], seedDir);
    git(['commit', '-q', '-m', 'seed'], seedDir);
    git(['push', '-q', 'origin', 'main'], seedDir);

    const mainDir = scratchDir('ct-ss-ttl-main-');
    git(['clone', '-q', originDir, mainDir]);
    writeIdentity(mainDir, { name: 'Test', email: 'test@example.com' });

    function advanceOrigin(name) {
      fs.writeFileSync(path.join(seedDir, `${name}.txt`), `${name}\n`);
      git(['add', `${name}.txt`], seedDir);
      git(['commit', '-q', '-m', name], seedDir);
      git(['push', '-q', 'origin', 'main'], seedDir);
    }

    advanceOrigin('second');
    const first = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: mainDir });
    const afterFirst = git(['rev-parse', 'HEAD'], mainDir).trim();
    assert.match(first.json.hookSpecificOutput.additionalContext, /reconciled.*fast-forwarded/i, 'the first (cold-cache) pass must do the real work');

    // Origin moves again; the local mirror is strictly behind once more.
    advanceOrigin('third');
    const second = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: mainDir });
    assert.strictEqual(git(['rev-parse', 'HEAD'], mainDir).trim(), afterFirst, 'the second pass, inside the TTL, must short-circuit before any mirror work');
    if (second.json) {
      assert.doesNotMatch(second.json.hookSpecificOutput.additionalContext, /reconciled.*fast-forwarded/i);
    }

    // Age the freshness stamp past the TTL: the same call must now do the work.
    const cacheLib = require('../plugin/bin/lib/reconcile/cache');
    const root = fs.realpathSync(mainDir);
    const aged = cacheLib.readCache(root);
    cacheLib.writeCache(root, { ...aged, lastRunAt: Date.now() - (cacheLib.DEFAULT_TTL_MS * 2) });
    const third = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: mainDir });
    assert.notStrictEqual(git(['rev-parse', 'HEAD'], mainDir).trim(), afterFirst, 'past the TTL the inline pass must run again');
    assert.match(third.json.hookSpecificOutput.additionalContext, /reconciled.*fast-forwarded/i);
  } finally {
    cp.spawn = originalSpawn;
    preflight.ghHealthCheck = originalHealth;
    preflight.ghHealthCheckAsync = originalHealthAsync;
  }
});

test('verdict banner: a throw from policy.resolveWorktreeAlways is swallowed — no verdict line, hook does not throw', async () => {
  // readPolicyFile/parseFlatLines already fail safe for garbled *content* (a
  // directory at .claude-tweaks/policy.yml resolves to `{}` via the internal
  // try/catch in readPolicyFile, which reads as OFF/no-key, not a throw) — so a
  // throw has to be simulated at the resolver call site itself. `policy` is a
  // module-object property access in session-start.js (`policy.resolveWorktreeAlways(...)`),
  // not a destructured local binding, so mutating the shared module's export in
  // place is observed immediately by the already-required session-start module —
  // no require.cache-busting needed (contrast the reconcile() stub above, which
  // IS destructured and does need it).
  const project = gitProject();
  withPolicy(project, 'worktree-always: true\n');
  const policyMod = require('../plugin/bin/lib/policy');
  const original = policyMod.resolveWorktreeAlways;
  policyMod.resolveWorktreeAlways = () => { throw new Error('simulated malformed policy state'); };
  try {
    let out;
    await assert.doesNotReject(async () => {
      out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    });
    if (out.json) assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /worktree-always:/);
    else assert.deepStrictEqual(out, {});
  } finally {
    policyMod.resolveWorktreeAlways = original;
  }
});

// #381: coalesce redundant git spawns across the stale-runs .map() and the
// trailing reconcile() call within one SessionStart invocation. Deliberately
// no policy.yml integration-branch override here (unlike run-integrity.test.js's
// fixtureRepo()) — this test needs resolveIntegrationBranch to actually reach its
// `git rev-parse --abbrev-ref origin/HEAD` spawn rather than short-circuiting on
// the policy value, so the cache has something real to coalesce.
function fixtureRepoNoPolicy() {
  const root = fs.realpathSync(scratchDir('ct-ss-spawn-'));
  initRepo(root, { name: 'T', email: 't@example.com', branch: 'trunk' });
  fs.writeFileSync(path.join(root, 'a.txt'), 'base\n');
  execFileSync('git', ['-C', root, 'add', 'a.txt']);
  execFileSync('git', ['-C', root, 'commit', '-q', '-m', 'base']);
  const wt = path.join(root, '.claude', 'worktrees', 'feat');
  execFileSync('git', ['-C', root, 'worktree', 'add', '-q', '-b', 'feat-branch', wt]);
  return { root, wt };
}

test('AC1 (#381): one worktree-list spawn and one origin/HEAD spawn per SessionStart, not one per stale run', async (t) => {
  const { root, wt } = fixtureRepoNoPolicy();
  for (const name of ['2026-08-01T090000-spec-1', '2026-08-01T090100-spec-2', '2026-08-01T090200-spec-3']) {
    const run = mkRun(root, name, { status: 'active', worktree: wt, ...deadOwner() });
    fs.writeFileSync(path.join(run, 'events.jsonl'), '');
    seedOrphan(root, run); // #3977: only cached orphans are judged, each through the shared listing
  }

  const cp = require('child_process');
  const realExecFileSync = cp.execFileSync;
  const worktreeListCalls = [];
  const originHeadCalls = [];
  t.mock.method(cp, 'execFileSync', (cmd, args, opts) => {
    if (cmd === 'git' && Array.isArray(args)) {
      if (args.includes('worktree') && args.includes('list')) worktreeListCalls.push(args);
      if (args.includes('rev-parse') && args.includes('origin/HEAD')) originHeadCalls.push(args);
    }
    return realExecFileSync(cmd, args, opts);
  });

  await runSessionStart({ input: {}, runDir: null, runState: null, cwd: root });

  assert.ok(worktreeListCalls.length <= 1, `expected <=1 'git worktree list --porcelain' spawn, got ${worktreeListCalls.length}`);
  assert.ok(originHeadCalls.length <= 1, `expected <=1 'git rev-parse --abbrev-ref origin/HEAD' spawn, got ${originHeadCalls.length}`);
  assert.ok(worktreeListCalls.length >= 1, 'expected the worktree-list spawn to happen at least once');
});

// #1792: port-services -> ensure() -> a rendered claude-tweaks: ports line.
// portsEnsure.ensure is called as `portsEnsure.ensure(...)` (a property
// access, not a destructured import), so patching the property directly on
// the already-required module is observed by session-start.js's own call —
// no require.cache-busting needed (contrast the reconcile() stub above,
// which destructures at load time).
const portsEnsureMod = require('../plugin/bin/lib/ports/ensure');
const portsRegistryMod = require('../plugin/bin/lib/ports/registry');

// AC2: no port-services -> ensure() never called, no ports line.
test('#1792 AC2: no port-services policy -> ensure() is never called, no ports line', async () => {
  const project = gitProject();
  let called = false;
  const original = portsEnsureMod.ensure;
  portsEnsureMod.ensure = async () => { called = true; return { active: false }; };
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.equal(called, false);
    if (out.json) assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /claude-tweaks: ports/);
  } finally {
    portsEnsureMod.ensure = original;
  }
});

// AC3 (session-start's rendering half — ensure()'s own AC3 is pinned in
// tests/bin-lib/ports/ensure.test.js): a fresh block renders exactly one
// line in the documented format.
test('#1792 AC3: port-services set -> ensure() called with the valid service list, one ports line rendered', async () => {
  const project = gitProject();
  withPolicy(project, 'port-services: web,api\n');
  let calledWith = null;
  const original = portsEnsureMod.ensure;
  portsEnsureMod.ensure = async (cwd, opts) => {
    calledWith = { cwd, opts };
    return {
      active: true, base: 20000, ports: [20000, 20001, 20002, 20003, 20004, 20005, 20006, 20007, 20008, 20009],
      vars: [['PORT', '20000'], ['API_PORT', '20001']], reallocated: null, envWriteError: null,
    };
  };
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.deepEqual(calledWith.opts.policyServices, ['web', 'api']);
    const lines = out.json.hookSpecificOutput.additionalContext.split('\n\n');
    const portsLine = lines.find((l) => l.startsWith('claude-tweaks: ports '));
    assert.match(portsLine, /^claude-tweaks: ports 20000-20009 \(PORT=20000 API_PORT=20001\)$/);
  } finally {
    portsEnsureMod.ensure = original;
  }
});

// AC5: a reallocation renders the loud REALLOCATED line, never silently.
test('#1792 AC5: a reallocation renders the REALLOCATED line with old and new blocks', async () => {
  const project = gitProject();
  withPolicy(project, 'port-services: web\n');
  const original = portsEnsureMod.ensure;
  portsEnsureMod.ensure = async () => ({
    active: true, base: 20010, ports: [20010, 20011, 20012, 20013, 20014, 20015, 20016, 20017, 20018, 20019],
    vars: [['PORT', '20010']], reallocated: { from: 20000, to: 20010 }, envWriteError: null,
  });
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.match(
      out.json.hookSpecificOutput.additionalContext,
      /claude-tweaks: ports REALLOCATED 20000→20010 — a foreign process took the old block; URLs moved: 20010-20019 \(PORT=20010\)/,
    );
  } finally {
    portsEnsureMod.ensure = original;
  }
});

// AC6: ensure() throwing is caught, reported, and never breaks the hook —
// every other SessionStart part (here, the worktree-always verdict) still renders.
test('#1792 AC6: ensure() throwing is caught and reported; every other SessionStart part still renders; hook never throws', async () => {
  const project = gitProject();
  withPolicy(project, 'worktree-always: true\nport-services: web\n');
  const original = portsEnsureMod.ensure;
  portsEnsureMod.ensure = async () => { throw new Error('registry unwritable (simulated)'); };
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.match(out.json.hookSpecificOutput.additionalContext, /worktree-always: ON/, 'other parts of the hook still render');
    assert.match(out.json.hookSpecificOutput.additionalContext, /claude-tweaks: ports ensure failed — registry unwritable \(simulated\)/);
  } finally {
    portsEnsureMod.ensure = original;
  }
});

// AC7: an invalid service name is dropped and reported, while valid entries
// still activate port isolation.
test('#1792 AC7: an invalid service name is dropped and reported; valid entries still activate', async () => {
  const project = gitProject();
  withPolicy(project, 'port-services: web,BAD_NAME,api\n');
  let calledWith = null;
  const original = portsEnsureMod.ensure;
  portsEnsureMod.ensure = async (cwd, opts) => {
    calledWith = opts;
    return { active: true, base: 20000, ports: [20000, 20001], vars: [['PORT', '20000'], ['API_PORT', '20001']], reallocated: null, envWriteError: null };
  };
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.deepEqual(calledWith.policyServices, ['web', 'api'], 'the invalid entry is dropped, valid ones still activate');
    assert.match(
      out.json.hookSpecificOutput.additionalContext,
      /claude-tweaks: ports — invalid service name 'BAD_NAME' ignored \(services must match \^\[a-z\]\[a-z0-9-\]\*\$\)/,
    );
  } finally {
    portsEnsureMod.ensure = original;
  }
});

// AC7 (capacity clause): more valid entries than BLOCK_SIZE disables port
// isolation entirely for the session, reported rather than partially applied.
test('#1792 AC7: more than BLOCK_SIZE valid services disables port isolation for the session', async () => {
  const project = gitProject();
  const names = Array.from({ length: portsRegistryMod.BLOCK_SIZE + 1 }, (_, i) => `svc${i}`);
  withPolicy(project, `port-services: ${names.join(',')}\n`);
  let called = false;
  const original = portsEnsureMod.ensure;
  portsEnsureMod.ensure = async () => { called = true; return { active: false }; };
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    assert.equal(called, false, 'ensure() must not be called when the list cannot fit one block');
    assert.match(
      out.json.hookSpecificOutput.additionalContext,
      new RegExp(`claude-tweaks: ports — port-services lists ${names.length} services, more than one block \\(${portsRegistryMod.BLOCK_SIZE}\\) can hold`),
    );
  } finally {
    portsEnsureMod.ensure = original;
  }
});

// #1927: the lease pair travels in vars but never in the rendered ports line (#1792 AC3's shape stays).
test('#1927: the SessionStart ports line omits CLAUDE_TWEAKS_LEASE from the parenthesised list (#1792 AC3 shape stays)', async () => {
  const project = gitProject();
  withPolicy(project, 'port-services: web,api\n');
  const original = portsEnsureMod.ensure;
  portsEnsureMod.ensure = async () => ({
    active: true, base: 20000, ports: [20000, 20001, 20002, 20003, 20004, 20005, 20006, 20007, 20008, 20009],
    vars: [['CLAUDE_TWEAKS_LEASE', '20000'], ['PORT', '20000'], ['API_PORT', '20001']], reallocated: null, envWriteError: null, leaseLineAdded: false,
  });
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    const lines = out.json.hookSpecificOutput.additionalContext.split('\n\n');
    const portsLine = lines.find((l) => l.startsWith('claude-tweaks: ports '));
    assert.match(portsLine, /^claude-tweaks: ports 20000-20009 \(PORT=20000 API_PORT=20001\)$/);
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /CLAUDE_TWEAKS_LEASE/);
  } finally {
    portsEnsureMod.ensure = original;
  }
});

// #2027: a failed .env.local write is silent today — ensure() computes
// envWriteError but session-start.js never reads it. AC1: the ports line is
// followed by a warning naming the error; AC2 (the #1792 cases above) stays
// unchanged when envWriteError is absent/null.
test('#2027: an active result carrying envWriteError renders the ports line followed by an env-file-write warning', async () => {
  const project = gitProject();
  withPolicy(project, 'port-services: web,api\n');
  const original = portsEnsureMod.ensure;
  portsEnsureMod.ensure = async () => ({
    active: true, base: 20000, ports: [20000, 20001, 20002, 20003, 20004, 20005, 20006, 20007, 20008, 20009],
    vars: [['PORT', '20000'], ['API_PORT', '20001']], reallocated: null, envWriteError: 'EACCES: permission denied',
  });
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    const lines = out.json.hookSpecificOutput.additionalContext.split('\n\n');
    const portsLineIndex = lines.findIndex((l) => l.startsWith('claude-tweaks: ports 20000-20009'));
    const warningLineIndex = lines.findIndex((l) => l.startsWith('claude-tweaks: ports — env file write failed'));
    assert.notEqual(portsLineIndex, -1, 'the ports line still renders');
    assert.notEqual(warningLineIndex, -1, 'the warning line renders');
    assert.ok(warningLineIndex > portsLineIndex, 'the warning follows the ports line');
    assert.match(
      lines[warningLineIndex],
      /^claude-tweaks: ports — env file write failed \(EACCES: permission denied\); the lease is recorded in the registry, re-run node ".*\/bin\/ports\.js" env after fixing the file$/,
    );
  } finally {
    portsEnsureMod.ensure = original;
  }
});

// #2027 AC1 (inactive branch guard): envWriteError must never render when
// the result is not active — active gates the whole ports block already,
// but this pins the guard explicitly against a stray active:false + stray
// envWriteError combination.
test('#2027: envWriteError on an inactive result never renders the warning', async () => {
  const project = gitProject();
  withPolicy(project, 'port-services: web\n');
  const original = portsEnsureMod.ensure;
  portsEnsureMod.ensure = async () => ({ active: false, envWriteError: 'should never be read' });
  try {
    const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: project });
    if (out.json) {
      assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /env file write failed/);
    }
  } finally {
    portsEnsureMod.ensure = original;
  }
});

// #3380: the superpowers version notice. Each test writes its own
// installed_plugins.json under a temp CLAUDE_CONFIG_DIR and injects it (plus a
// fake homedir) through `superpowersDeps`, so none can read the real config.
function mkSuperpowersWorld(project, { projectVersion, userVersion, rawFile, userInstallPath } = {}) {
  const tmp = fs.realpathSync(scratchDir('ct-ss-sp-'));
  const config = path.join(tmp, 'config');
  fs.mkdirSync(path.join(config, 'plugins'), { recursive: true });
  const artifact = (name, version) => {
    const d = path.join(tmp, 'inst', name);
    fs.mkdirSync(path.join(d, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(d, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'superpowers', version }));
    return d;
  };
  const entries = [];
  // File order is the ranking (#3541): the project record is listed first so it
  // stays the selected one when both exist.
  if (projectVersion) {
    entries.push({
      scope: 'project', installPath: artifact('p', projectVersion), projectPath: fs.realpathSync(project),
      lastUpdated: '2026-01-01T00:00:00.000Z',
    });
  }
  if (userVersion || userInstallPath) {
    entries.push({ scope: 'user', installPath: userInstallPath || artifact('u', userVersion), lastUpdated: '2026-01-01T00:00:00.000Z' });
  }
  fs.writeFileSync(
    path.join(config, 'plugins', 'installed_plugins.json'),
    rawFile !== undefined ? rawFile : JSON.stringify({ version: 2, plugins: { 'superpowers@claude-plugins-official': entries } }),
  );
  return { env: { CLAUDE_CONFIG_DIR: config }, homedir: () => path.join(tmp, 'home') };
}
const SP_NOTICE = /superpowers 6\.3\.0 is older than 7\.0\.0/g;
const spCtx = (project, input, superpowersDeps) => ({ env: process.env, homeDir: HOME_DIR, spawn: SPAWN, input, runDir: null, runState: null, cwd: project, superpowersDeps });

test('#3380: startup emits the superpowers notice once', async () => {
  const project = tmpProject();
  const sp = mkSuperpowersWorld(project, { projectVersion: '6.3.0', userVersion: '7.0.0' });
  const out = await runSessionStart(spCtx(project, { source: 'startup' }, sp));
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.strictEqual((ctx.match(SP_NOTICE) || []).length, 1);
  assert.match(ctx, /claude plugin update superpowers@claude-plugins-official --scope project/);
  assert.match(ctx, /tell the user once, in your first reply; never run the update yourself/);
});

test('#3380: absent source emits; resume/clear/compact do not', async () => {
  const project = tmpProject();
  const sp = mkSuperpowersWorld(project, { projectVersion: '6.3.0' });
  const absent = await runSessionStart(spCtx(project, {}, sp));
  assert.strictEqual((absent.json.hookSpecificOutput.additionalContext.match(SP_NOTICE) || []).length, 1);
  for (const source of ['resume', 'clear', 'compact']) {
    const out = await runSessionStart(spCtx(project, { source }, sp));
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /superpowers 6\.3\.0/, `source=${source} must stay silent`);
  }
});

test('#3380: no-notice cases leave output byte-identical to a run with no install', async () => {
  const cases = {
    'user-only 7.0.0': (project) => mkSuperpowersWorld(project, { userVersion: '7.0.0' }),
    'malformed plugins file': (project) => mkSuperpowersWorld(project, { rawFile: '{not json' }),
    'unreadable installPath': (project) => mkSuperpowersWorld(project, { userInstallPath: path.join(os.tmpdir(), 'ct-ss-sp-missing', 'nope') }),
  };
  for (const [label, build] of Object.entries(cases)) {
    // Baseline and case run against the SAME project dir: other SessionStart
    // blocks depend on the cwd, so a cross-fixture comparison would be flaky.
    const project = tmpProject();
    const withCase = await runSessionStart(spCtx(project, { source: 'startup' }, build(project)));
    const baseline = await runSessionStart(spCtx(project, { source: 'startup' }, NO_INSTALL));
    assert.strictEqual(JSON.stringify(withCase.json), JSON.stringify(baseline.json), label);
    assert.doesNotMatch(JSON.stringify(withCase.json), /superpowers/i, label);
  }
});

test('#3380: garbage input does not throw', async () => {
  const project = tmpProject();
  const sp = mkSuperpowersWorld(project, { projectVersion: '6.3.0' });
  for (const input of ['%%%', null]) {
    const out = await runSessionStart(spCtx(project, input, sp));
    assert.ok(out.json.hookSpecificOutput.additionalContext, `input=${String(input)}`);
  }
});

test('#3380: a throwing superpowersNotice is swallowed — the rest of the context still renders', async () => {
  // superpowersNotice has no try/catch of its own: the never-break-a-session
  // invariant lives in the hook's block. Same patch-and-re-require convention as
  // the #561 red-tip test above (session-start destructures at load time).
  const project = tmpProject();
  const sp = mkSuperpowersWorld(project, { projectVersion: '6.3.0' });
  const versionMod = require('../plugin/bin/lib/superpowers-version');
  const original = versionMod.superpowersNotice;
  versionMod.superpowersNotice = () => { throw new Error('boom'); };
  delete require.cache[require.resolve('../plugin/bin/lib/hooks/session-start')];
  try {
    const freshSessionStart = require('../plugin/bin/lib/hooks/session-start');
    const out = await freshSessionStart.run({ ...spCtx(project, { source: 'startup' }, sp), nodePathHome: NODE_PATH_HOME });
    assert.match(out.json.hookSpecificOutput.additionalContext, /^> \*\*Interaction style:\*\*/);
    assert.doesNotMatch(out.json.hookSpecificOutput.additionalContext, /superpowers 6\.3\.0/);
  } finally {
    versionMod.superpowersNotice = original;
    delete require.cache[require.resolve('../plugin/bin/lib/hooks/session-start')];
    require('../plugin/bin/lib/hooks/session-start');
  }
});

test('#3380: the notice is inform-only — no permissionDecision, no exit code', async () => {
  const project = tmpProject();
  const sp = mkSuperpowersWorld(project, { projectVersion: '6.3.0' });
  const out = await runSessionStart(spCtx(project, { source: 'startup' }, sp));
  assert.match(out.json.hookSpecificOutput.additionalContext, /superpowers 6\.3\.0/);
  assert.ok(!('permissionDecision' in out.json.hookSpecificOutput));
  assert.strictEqual(out.exitCode, undefined);
});

// #3497: an unfinished multi-spec run whose consolidated pass never ran names
// its re-entry command in the banner. Real git fixture modeled on
// tests/run-integrity.test.js's fixtureRepo: `trunk` integration branch, a
// linked worktree whose `feat-branch` commit is dated after the run's prefix.
const { reentryFixture } = require('./helpers/reentry-fixture');

test('AC6.1 SessionStart banner carries the review-console suffix for an eligible multi-spec run', async () => {
  const { root, wt, runDir } = reentryFixture();
  // #3977: the banner lists only a dead, cached orphan — age the parent's commit
  // past the live window and stamp a gone owner, then seed the reconcile cache.
  execFileSync('git', ['-C', wt, 'commit', '-q', '--amend', '--no-edit', '--date', '2026-09-01T00:00:00Z'], {
    env: { ...process.env, GIT_COMMITTER_DATE: '2026-09-01T00:00:00Z' },
  });
  const state = JSON.parse(fs.readFileSync(path.join(runDir, 'run-state.json'), 'utf8'));
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ ...state, ...deadOwner() }));
  seedOrphan(root, runDir);
  const out = await runSessionStart({ input: {}, runDir: null, runState: null, cwd: root });
  const ctx = out.json.hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes('/claude-tweaks:flow #11,#12 review-console'), ctx);
  assert.ok(ctx.includes('one line per run naming its reason and the command on its line'), ctx);
  assert.ok(ctx.includes('never run any of these commands yourself'), ctx);
  assert.ok(ctx.includes('PIPELINE_RUN_DIR="'), ctx);
});

// #3845: `claude --resume` brings the owning session id back under a new process, so a
// resume SessionStart re-stamps the run's ownerPid; every other start leaves it alone.
async function resumeStamp({ source = 'resume', env = '222', state = {}, attribution = 'session', sessionId = 'sess-r' }) {
  const project = tmpProject();
  const run = mkRun(project, '2026-07-01T090000-spec-1', { status: 'interrupted', sessionId: 'sess-r', ownerPid: 111, ...state });
  const prior = process.env.CLAUDE_PID;
  if (env === null) delete process.env.CLAUDE_PID;
  else process.env.CLAUDE_PID = env;
  try {
    await runSessionStart({ input: { source, session_id: sessionId }, runDir: run, runState: null, cwd: project, ownedRun: { dir: run, attribution } });
  } finally {
    if (prior === undefined) delete process.env.CLAUDE_PID;
    else process.env.CLAUDE_PID = prior;
  }
  return ctxLib.readRunState(run);
}

test('#3845: a resume SessionStart re-stamps the owned run with the resumed process pid', async () => {
  assert.strictEqual((await resumeStamp({})).ownerPid, 222);
});

test('AC3.2/AC3.3: SessionStart re-stamps the owner block before it spawns the reconcile pass', async () => {
  const project = gitProject(); // the spawn gate needs a resolvable main checkout root
  const run = mkRun(project, '2026-07-01T090000-spec-1', {
    status: 'interrupted',
    sessionId: 'sess-o',
    owner: { sessionId: 'sess-o', host: require('os').hostname(), pid: 999999999, pidSource: 'env', pidStartedAt: null, heartbeatAt: new Date(0).toISOString() },
  });
  const childProcess = require('child_process');
  const realSpawn = childProcess.spawn;
  const priorPid = process.env.CLAUDE_PID;
  process.env.CLAUDE_PID = String(process.pid);
  const seen = [];
  childProcess.spawn = () => {
    seen.push(ctxLib.readRunState(run).owner.pid);
    return { on() {}, unref() {} };
  };
  try {
    await runSessionStart({ input: { source: 'resume', session_id: 'sess-o' }, runDir: run, runState: null, cwd: project, ownedRun: { dir: run, attribution: 'session' } });
  } finally {
    childProcess.spawn = realSpawn;
    if (priorPid === undefined) delete process.env.CLAUDE_PID;
    else process.env.CLAUDE_PID = priorPid;
  }
  assert.ok(seen.length >= 1, 'the reconcile spawn stub ran');
  assert.deepStrictEqual(seen, seen.map(() => process.pid), 'the owner block was already re-stamped when the spawn fired');
  assert.strictEqual(ctxLib.readRunState(run).owner.pid, process.pid);
});

test('#4150: a resume SessionStart re-stamps an owner block still inside the heartbeat window', async () => {
  const project = gitProject();
  const run = mkRun(project, '2026-07-01T090000-spec-1', {
    status: 'interrupted',
    sessionId: 'sess-w',
    owner: { sessionId: 'sess-w', host: require('os').hostname(), pid: 999999999, pidSource: 'env', pidStartedAt: null, heartbeatAt: new Date(Date.now() - 5_000).toISOString() },
  });
  const childProcess = require('child_process');
  const realSpawn = childProcess.spawn;
  const priorPid = process.env.CLAUDE_PID;
  process.env.CLAUDE_PID = String(process.pid);
  childProcess.spawn = () => ({ on() {}, unref() {} });
  try {
    await runSessionStart({ input: { source: 'resume', session_id: 'sess-w' }, runDir: run, runState: null, cwd: project, ownedRun: { dir: run, attribution: 'session' } });
  } finally {
    childProcess.spawn = realSpawn;
    if (priorPid === undefined) delete process.env.CLAUDE_PID;
    else process.env.CLAUDE_PID = priorPid;
  }
  assert.strictEqual(ctxLib.readRunState(run).owner.pid, process.pid, 'the in-window owner block was re-stamped at SessionStart');
});

test('#3845: only a resume re-stamps — a startup SessionStart (a nested claude -p looks like one) leaves ownerPid alone', async () => {
  assert.strictEqual((await resumeStamp({ source: 'startup' })).ownerPid, 111);
});

test('#3845: the resume re-stamp fails open — unknown pid, fallback attribution, another session\'s run, an unstamped run', async () => {
  assert.strictEqual((await resumeStamp({ env: null })).ownerPid, 111, 'unknown CLAUDE_PID');
  assert.strictEqual((await resumeStamp({ attribution: 'fallback' })).ownerPid, 111, 'a guessed run is never re-stamped');
  assert.strictEqual((await resumeStamp({ sessionId: 'other-session' })).ownerPid, 111, 'a run recorded for another session');
  assert.ok(!('ownerPid' in (await resumeStamp({ state: { ownerPid: undefined } }))), 'an unstamped run stays unstamped');
});

test('#6858: lane unavailable line joins additionalContext', chmodDenialSkip('root bypasses mode bits'), async (t) => {
  const project = tmpProject();
  const root = scratchDir('ct-ss-lane-');
  const home = path.join(root, 'home');
  const laneTmp = path.join(root, 'tmp');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'mode.json'), JSON.stringify({ v: 1, mode: 'recording', since: '2026-12-01T00:00:00.000Z', setBy: 'person' }));
  fs.mkdirSync(path.join(laneTmp, 'entries'), { recursive: true });
  fs.chmodSync(path.join(laneTmp, 'entries'), 0o500);
  fs.chmodSync(laneTmp, 0o500);
  t.after(() => { fs.chmodSync(laneTmp, 0o700); fs.chmodSync(path.join(laneTmp, 'entries'), 0o700); });
  const env = { ...process.env, CT_LANE_HOME: home, CT_LANE_TMP: laneTmp, CI: '', CLAUDE_CODE_REMOTE: '' };
  const out = await runSessionStart({ input: { source: 'startup' }, runDir: null, runState: null, cwd: project, env });
  const text = out.json.hookSpecificOutput.additionalContext;
  assert.ok(text.includes('claude-tweaks: the machine lane is unavailable ('));
  assert.ok(text.includes('Heavy runs start without it. Tell the user this once, in your first reply.'));
  const compact = await runSessionStart({ input: { source: 'compact' }, runDir: null, runState: null, cwd: project, env });
  assert.ok(!JSON.stringify(compact).includes('machine lane is unavailable'));
});
