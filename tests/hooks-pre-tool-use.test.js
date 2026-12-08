// tests/hooks-pre-tool-use.test.js
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { scratchDir } = require('./helpers/tmp-dir');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { harnessWorktreeOf, fixtureGit } = require('./helpers/git-fixtures');
const { canonicalRealpath } = require('../plugin/bin/lib/path-guard');
const { shellQuote } = require('./helpers/shell-quote');
const { STUB_SKIP } = require('./helpers/path-stub');
const { fakeGh } = require('./helpers/fake-gh');
const { readText } = require('./helpers/read-skill');
const { gitRepo, gitRepoWithCommit, gitRepoOnLocalMain, mainAndWorktree, GH_TIMEOUT_ENV, unpinnedRepoWithOrigin } = require('./helpers/pre-tool-use');
const { warmCallStartsNoGit } = require('./helpers/git-trace');
const { pinnedGit: git } = require('./helpers/pinned-git');
const pre = require('../plugin/bin/lib/hooks/pre-tool-use');
// A hook event's context always carries env (hooks.js builds it); a hand-built one passes it explicitly.
// TMPDIR/TEMP point into a scratch folder: a Bash call with a session_id leaves the test-route session
// file (claude-tweaks-test-route-<id>.json) in envTmpdir(env), and that must not be the real tmpdir (#6630).
const BASE_TMP = scratchDir('ct-pre-tool-use-tmp-');
const BASE_ENV = Object.freeze({ ...process.env, TMPDIR: BASE_TMP, TEMP: BASE_TMP });
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('./helpers/strip-comments');

function mkRun(worktree, sessionId) {
  const project = scratchDir('ct-e1run-');
  const run = path.join(project, '.claude-tweaks', 'pipelines', '2026-07-01T090000-spec-1');
  fs.mkdirSync(run, { recursive: true });
  const state = worktree ? { status: 'active', worktree } : { status: 'active' };
  if (sessionId !== undefined) state.sessionId = sessionId;
  fs.writeFileSync(path.join(run, 'run-state.json'), JSON.stringify(state));
  return { run, state };
}
// Multi-run helpers: several run dirs living under the SAME project, so
// listRunDirs(ctx.cwd) can see siblings — mirrors two parallel /flow
// terminals sharing one main checkout.
function tmpProject() {
  const dir = scratchDir('ct-e1proj-');
  fs.mkdirSync(path.join(dir, '.claude-tweaks', 'pipelines'), { recursive: true });
  return dir;
}
function mkRunAt(project, name, worktree) {
  const run = path.join(project, '.claude-tweaks', 'pipelines', name);
  fs.mkdirSync(run, { recursive: true });
  const state = { status: 'active', worktree };
  fs.writeFileSync(path.join(run, 'run-state.json'), JSON.stringify(state));
  return { run, state };
}
// #861: a REAL main checkout + a REAL linked worktree of it (not two
// independent gitRepo() dirs) — needed by every "wrong checkout, still
// in-project" E1 test below, now that the gate distinguishes "wrong location
// WITHIN this project" (still denied) from "an entirely unrelated repo"
// (allowed) via wtDetect.mainCheckoutRoot(). Two independent gitRepo() dirs
// have no shared main-checkout root, so they now read as two different
// projects — which is exactly the OUT-of-project scenario, not the
// wrong-checkout-of-THIS-project scenario most of these tests intend.
const bashInput = (command, cwd) => ({ tool_name: 'Bash', tool_input: { command }, cwd });
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('commit in the assigned worktree is allowed', () => {
  const wt = gitRepo();
  const { run, state } = mkRun(wt);
  const out = pre.run({ env: BASE_ENV, input: bashInput('git commit -m "x"', wt), runDir: run, runState: state, cwd: wt });
  assert.deepStrictEqual(out, {});
});

test('commit in the main checkout is still denied with corrective reason', () => {
  const { main, wt } = mainAndWorktree();
  const { run, state } = mkRun(wt);
  const out = pre.run({ env: BASE_ENV, input: bashInput('git commit -m "x"', main), runDir: run, runState: state, cwd: main });
  const spec = out.json.hookSpecificOutput;
  assert.strictEqual(spec.permissionDecision, 'deny');
  assert.match(spec.permissionDecisionReason, new RegExp(esc(wt)));
  assert.match(spec.permissionDecisionReason, /git -C/);
  const events = fs.readFileSync(path.join(run, 'events.jsonl'), 'utf8');
  assert.match(events, /"type":"wd-deny"/);
});

test('commit in an out-of-repo scratch git repo is allowed (#861)', () => {
  // The over-match this record fixes: a probe subagent committing a scratch
  // fixture repo entirely OUTSIDE this project (not the main checkout, not
  // any known worktree) must not be denied — the gate's purpose is keeping
  // THIS repo's edits in the worktree, not policing unrelated repositories.
  const { wt } = mainAndWorktree();
  const scratch = gitRepo(); // an unrelated repo — no shared main checkout with wt
  const { run, state } = mkRun(wt);
  const out = pre.run({ env: BASE_ENV, input: bashInput('git commit -m "x"', scratch), runDir: run, runState: state, cwd: scratch });
  assert.deepStrictEqual(out, {});
});

test('wrong-checkout commit from a FOREIGN session is allowed with a warn and logs wd-foreign-session', () => {
  const { main, wt } = mainAndWorktree();
  const { run, state } = mkRun(wt, 'owner-session');
  const input = { ...bashInput('git commit -m "x"', main), session_id: 'bystander-session' };
  const out = pre.run({ env: BASE_ENV, input, runDir: run, runState: state, cwd: main });
  assert.ok(!(out.json && out.json.hookSpecificOutput), 'foreign-session commit must not be denied');
  assert.match(out.json.systemMessage, /allowing this commit/);
  assert.match(out.json.systemMessage, new RegExp(esc(wt)));
  assert.match(out.json.systemMessage, /2026-07-01T090000-spec-1/);
  const events = fs.readFileSync(path.join(run, 'events.jsonl'), 'utf8');
  assert.match(events, /"type":"wd-foreign-session"/);
  assert.doesNotMatch(events, /"type":"wd-deny"/);
});

test('wrong-checkout commit from the OWNING session is still denied', () => {
  const { main, wt } = mainAndWorktree();
  const { run, state } = mkRun(wt, 'owner-session');
  const input = { ...bashInput('git commit -m "x"', main), session_id: 'owner-session' };
  const out = pre.run({ env: BASE_ENV, input, runDir: run, runState: state, cwd: main });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
  const events = fs.readFileSync(path.join(run, 'events.jsonl'), 'utf8');
  assert.match(events, /"type":"wd-deny"/);
});

test('missing or malformed session identity on either side falls back to deny (status quo)', () => {
  // Legacy run-state (no recorded owner), caller id present.
  const { main: legacyMain, wt: legacyWt } = mainAndWorktree();
  const legacy = mkRun(legacyWt);
  const legacyOut = pre.run({
    env: BASE_ENV,
    input: { ...bashInput('git commit -m "x"', legacyMain), session_id: 'bystander-session' },
    runDir: legacy.run, runState: legacy.state, cwd: legacyMain,
  });
  assert.strictEqual(legacyOut.json.hookSpecificOutput.permissionDecision, 'deny');

  // Owner recorded, caller id absent from hook input.
  const { main: noCallerMain, wt: noCallerWt } = mainAndWorktree();
  const noCaller = mkRun(noCallerWt, 'owner-session');
  const noCallerOut = pre.run({
    env: BASE_ENV,
    input: bashInput('git commit -m "x"', noCallerMain),
    runDir: noCaller.run, runState: noCaller.state, cwd: noCallerMain,
  });
  assert.strictEqual(noCallerOut.json.hookSpecificOutput.permissionDecision, 'deny');

  // Corrupt owner (non-string) never counts as identity.
  const { main: corruptMain, wt: corruptWt } = mainAndWorktree();
  const corrupt = mkRun(corruptWt, { nested: true });
  const corruptOut = pre.run({
    env: BASE_ENV,
    input: { ...bashInput('git commit -m "x"', corruptMain), session_id: 'bystander-session' },
    runDir: corrupt.run, runState: corrupt.state, cwd: corruptMain,
  });
  assert.strictEqual(corruptOut.json.hookSpecificOutput.permissionDecision, 'deny');
});

// #1563 / #1099: this gate's own ownership check now runs through
// classifyOwnership (#1098) instead of the old raw `owner && caller &&
// owner !== caller` comparison — the explicit decision this test was
// originally pinned to force (see its prior revision's comment, preserved in
// git history). The scenario in "missing or malformed session identity...
// falls back to deny" above uses the MAIN checkout as the caller's cwd, which
// classifyOwnership classifies 'indeterminate' there (its own
// !isLinkedWorktree check) — that scenario is unaffected by this change.
// THIS test puts the caller in a genuinely different LINKED worktree (not
// main, not the run's own assigned worktree) — the case where
// classifyOwnership's binding comparison alone proves 'foreign' regardless of
// session id (#1098's semantics table: "equal or either missing | recorded,
// exists | inside a different live worktree | foreign"). This is the intended
// broadening #1099 exists to ship, not a silent regression: the same
// worktree-binding proof `resolveRun`'s fallback arm has used since #1410 now
// applies uniformly at this gate too.
test('#1563/#1099: commit from a genuinely different LIVE worktree, run has no recorded owner, is foreign-allowed (with systemMessage) — with and without a caller session_id', () => {
  const { main, wt: assignedWt } = mainAndWorktree();
  const callerWt = linkedWorktreeOf(main); // a second, genuinely different live worktree of the same repo
  const { run, state } = mkRun(assignedWt); // no sessionId recorded

  const withoutSessionId = pre.run({
    env: BASE_ENV,
    input: bashInput('git commit -m "x"', callerWt), runDir: run, runState: state, cwd: callerWt,
  });
  assert.strictEqual(withoutSessionId.json.hookSpecificOutput, undefined);
  assert.ok(withoutSessionId.json.systemMessage && withoutSessionId.json.systemMessage.includes('different session'));

  const withSessionId = pre.run({
    env: BASE_ENV,
    input: { ...bashInput('git commit -m "x"', callerWt), session_id: 'caller-session' },
    runDir: run, runState: state, cwd: callerWt,
  });
  assert.strictEqual(withSessionId.json.hookSpecificOutput, undefined);
  assert.ok(withSessionId.json.systemMessage && withSessionId.json.systemMessage.includes('different session'));
});

// AC1 dual case: the caller's OWN cwd (ctx.cwd — where the session stands,
// not the git command's -C target) inside the recorded (assigned) worktree
// still classifies 'mine' and denies, even with no sessionId recorded —
// proving the broadening above is scoped to a genuine cross-worktree
// mismatch, not a general loosening. Uses `git -C {elsewhereWt}` so the
// command's own TARGET differs from `assigned` (reaching the ownership
// check at all requires that mismatch), while the session's own cwd
// (classifyOwnership's second input) stays inside `assignedWt`.
test('#1099 AC1 dual case: session cwd inside the assigned worktree still denies (classifies mine) even when the git target differs, with no sessionId', () => {
  const { main, wt: assignedWt } = mainAndWorktree();
  const elsewhereWt = linkedWorktreeOf(main); // a second, genuinely different live worktree of the same repo
  const { run, state } = mkRun(assignedWt); // no sessionId recorded
  const out = pre.run({
    env: BASE_ENV,
    input: bashInput(`git -C ${shellQuote(elsewhereWt)} commit -m "x"`, assignedWt),
    runDir: run, runState: state, cwd: assignedWt,
  });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
});

test('git -C into the assigned worktree from elsewhere is allowed', () => {
  const wt = gitRepo();
  const other = gitRepo();
  const { run, state } = mkRun(wt);
  const out = pre.run({ env: BASE_ENV, input: bashInput(`git -C ${shellQuote(wt)} commit -m "x"`, other), runDir: run, runState: state, cwd: other });
  assert.deepStrictEqual(out, {});
});

test('push mismatch logs but never denies', () => {
  const { main, wt } = mainAndWorktree();
  const { run, state } = mkRun(wt);
  const out = pre.run({ env: BASE_ENV, input: bashInput('git push origin main', main), runDir: run, runState: state, cwd: main });
  assert.deepStrictEqual(out, {});
  const events = fs.readFileSync(path.join(run, 'events.jsonl'), 'utf8');
  assert.match(events, /"type":"wd-push-mismatch"/);
});

test('ambiguity allows: no worktree assigned, non-repo dir, non-Bash tool, no run dir', () => {
  const wt = gitRepo();
  const { run, state } = mkRun(null);
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: bashInput('git commit -m "x"', wt), runDir: run, runState: state, cwd: wt }), {});
  const assigned = mkRun(wt);
  const nonRepo = scratchDir('ct-nonrepo-');
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: bashInput('git commit -m "x"', nonRepo), runDir: assigned.run, runState: assigned.state, cwd: nonRepo }), {});
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: {}, cwd: wt }, runDir: assigned.run, runState: assigned.state, cwd: wt }), {});
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: bashInput('git commit -m "x"', wt), runDir: null, runState: null, cwd: wt }), {});
});

test('two live runs: commit in the OLDER run\'s own worktree is allowed even when the resolved run is the NEWER one, and logs wd-ambiguous on the resolved run', () => {
  const project = tmpProject();
  const olderWt = gitRepo();
  const newerWt = gitRepo();
  mkRunAt(project, '2026-07-01T090000-spec-1', olderWt); // older, non-terminal, NOT the resolved run
  const newer = mkRunAt(project, '2026-07-02T090000-spec-2', newerWt); // resolved run

  const out = pre.run({
    env: BASE_ENV,
    input: bashInput(`git -C ${shellQuote(olderWt)} commit -m "x"`, project),
    runDir: newer.run,
    runState: newer.state,
    cwd: project,
  });
  assert.deepStrictEqual(out, {});
  const events = fs.readFileSync(path.join(newer.run, 'events.jsonl'), 'utf8');
  const matched = events.split('\n').filter(Boolean).map((line) => JSON.parse(line))
    .filter((e) => e.type === 'wd-ambiguous').map((e) => e.matched);
  assert.deepStrictEqual(matched, [canonicalRealpath(olderWt)]);
});

test('three concurrent live runs: a commit in THIS run\'s own assigned worktree never logs wd-ambiguous, even with multiple unrelated sibling worktrees registered as live candidates (#1329)', () => {
  const project = tmpProject();
  const { main, wt: ownWt } = mainAndWorktree();
  const siblingWtA = linkedWorktreeOf(main);
  const siblingWtB = linkedWorktreeOf(main);
  // Two unrelated concurrent sibling runs registered BEFORE the resolved
  // run, and the resolved run's own worktree is a real, resolvable exact
  // match for the target — the exact-match short-circuit (actual ===
  // assigned) must win over the otherWorktrees ambiguous-match branch for
  // every target in this command, regardless of how many other live
  // worktrees exist to potentially (mis)match against.
  mkRunAt(project, '2026-07-01T090000-spec-1', siblingWtA);
  mkRunAt(project, '2026-07-02T090000-spec-2', siblingWtB);
  const own = mkRunAt(project, '2026-07-03T090000-spec-3', ownWt);

  const out = pre.run({
    env: BASE_ENV,
    input: bashInput(`git -C ${shellQuote(ownWt)} commit -m "x"`, project),
    runDir: own.run,
    runState: own.state,
    cwd: project,
  });
  assert.deepStrictEqual(out, {});
  assert.ok(!fs.existsSync(path.join(own.run, 'events.jsonl')), 'no wd-ambiguous (or any) event should be logged for a genuine exact match');
});

test('two live runs: commit in a THIRD repo matching neither worktree is still denied, reason mentions both worktrees', () => {
  const project = tmpProject();
  // thirdRepo = the shared main checkout itself: a THIRD checkout of the SAME
  // project (still in-scope for this gate), distinct from thirdRepo being a
  // genuinely unrelated repo (which #861 now allows — covered by its own
  // test above).
  const { main, wt: olderWt } = mainAndWorktree();
  const newerWt = linkedWorktreeOf(main);
  const thirdRepo = main;
  mkRunAt(project, '2026-07-01T090000-spec-1', olderWt);
  const newer = mkRunAt(project, '2026-07-02T090000-spec-2', newerWt);

  const out = pre.run({
    env: BASE_ENV,
    input: bashInput(`git -C ${shellQuote(thirdRepo)} commit -m "x"`, project),
    runDir: newer.run,
    runState: newer.state,
    cwd: project,
  });
  const spec = out.json.hookSpecificOutput;
  assert.strictEqual(spec.permissionDecision, 'deny');
  assert.match(spec.permissionDecisionReason, new RegExp(esc(newerWt)));
  assert.match(spec.permissionDecisionReason, new RegExp(esc(olderWt)));
});

test('two live runs: a push mismatch matching another live worktree is not logged at all', () => {
  const project = tmpProject();
  const olderWt = gitRepo();
  const newerWt = gitRepo();
  mkRunAt(project, '2026-07-01T090000-spec-1', olderWt);
  const newer = mkRunAt(project, '2026-07-02T090000-spec-2', newerWt);

  const out = pre.run({
    env: BASE_ENV,
    input: bashInput(`git -C ${shellQuote(olderWt)} push origin main`, project),
    runDir: newer.run,
    runState: newer.state,
    cwd: project,
  });
  assert.deepStrictEqual(out, {});
  assert.ok(!fs.existsSync(path.join(newer.run, 'events.jsonl')));
});

test('deny reason substitutes CLAUDE_PLUGIN_ROOT when set, else keeps the literal placeholder', () => {
  const { main, wt } = mainAndWorktree();
  const withoutRoot = { ...BASE_ENV };
  delete withoutRoot.CLAUDE_PLUGIN_ROOT;

  const { run: run1, state: state1 } = mkRun(wt);
  const withoutEnv = pre.run({ env: withoutRoot, input: bashInput('git commit -m "x"', main), runDir: run1, runState: state1, cwd: main });
  assert.match(withoutEnv.json.hookSpecificOutput.permissionDecisionReason, /\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/hooks\.js/);

  const { run: run2, state: state2 } = mkRun(wt);
  const withEnv = pre.run({ env: { ...BASE_ENV, CLAUDE_PLUGIN_ROOT: '/opt/claude-tweaks' }, input: bashInput('git commit -m "x"', main), runDir: run2, runState: state2, cwd: main });
  assert.match(withEnv.json.hookSpecificOutput.permissionDecisionReason, /\/opt\/claude-tweaks\/bin\/hooks\.js/);
});

function linkedWorktreeOf(main) {
  const parent = scratchDir('ct-e1-wtparent-');
  const wt = path.join(parent, 'wt');
  execFileSync('git', ['-C', main, 'worktree', 'add', '-q', wt, '-b', `wt-branch-${path.basename(parent)}`]);
  return fs.realpathSync(wt);
}

function withPolicy(repo, content) {
  fs.mkdirSync(path.join(repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude-tweaks', 'policy.yml'), content);
}

test('worktree-required: policy off allows Edit/Write/NotebookEdit/commit in the main checkout', () => {
  const repo = gitRepoWithCommit();
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'a.txt') } }, runDir: null, runState: null, cwd: repo }), {});
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: { tool_name: 'Write', tool_input: { file_path: path.join(repo, 'b.txt') } }, runDir: null, runState: null, cwd: repo }), {});
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: { tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(repo, 'n.ipynb') } }, runDir: null, runState: null, cwd: repo }), {});
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: bashInput('git commit -m "x"', repo), runDir: null, runState: null, cwd: repo }), {});
});

test('worktree-required: denies a covered Edit outside a worktree under the pre-#602 spelling worktree.always: true — the alias keeps un-migrated projects gated', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree.always: true\n');
  const out = pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'a.txt') } }, runDir: null, runState: null, cwd: repo });
  const spec = out.json.hookSpecificOutput;
  assert.strictEqual(spec.permissionDecision, 'deny');
  assert.match(spec.permissionDecisionReason, /worktree-always/);
  assert.match(spec.permissionDecisionReason, /using-git-worktrees/);
});

// ─── the indeterminate branch (#134) ───────────────────────────────────────
//
// `wtDetect.repoInfo` is looked up off the module object at call time, so
// replacing the property here reaches the real gate without a production seam.
test('worktree-required: an indeterminate repo status ALLOWS but says so out loud (#134)', () => {
  const wtDetect = require('../plugin/bin/lib/hooks/worktree-detect');
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const real = wtDetect.repoInfo;
  wtDetect.repoInfo = () => ({ repoRoot: null, isLinkedWorktree: false, indeterminate: true });
  let out;
  try {
    out = pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'a.txt') } }, runDir: null, runState: null, cwd: repo });
  } finally {
    wtDetect.repoInfo = real;
  }
  // Allowed: CLAUDE.md's hooks contract is never-break-a-session, and denying
  // on a transient load spike would freeze unattended runs.
  assert.ok(!out.json || !out.json.hookSpecificOutput || out.json.hookSpecificOutput.permissionDecision !== 'deny',
    'an indeterminate git answer must not produce a deny');
  // But no longer silent — the whole defect in #134 was that a load spike and a
  // non-repo were byte-identical, so an enforcement gap left no trace at all.
  assert.match(out.json.systemMessage, /could not determine/i);
  // Says the CHECK could not run — not that a policy was skipped. Reaching this
  // branch proves only that a policy.yml exists somewhere up the chain, not that
  // worktree-always is on for this repo (that needs a repoRoot we never got).
  assert.match(out.json.systemMessage, /check could not run/);
  assert.doesNotMatch(out.json.systemMessage, /gate was NOT applied/,
    'must not assert a policy applied that may not exist');
  assert.strictEqual(out.exit, 0, 'every hook path exits 0, warnings included');
});

test('worktree-required: a DEFINITIVE non-repo answer allows silently, with no warning (#134)', () => {
  // The control that gives the test above its meaning. Both cases yield
  // repoRoot: null; only the indeterminate one warns. Without this, a blanket
  // "always warn on null" implementation would pass the assertion above while
  // spamming every non-git path in the project.
  const wtDetect = require('../plugin/bin/lib/hooks/worktree-detect');
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const real = wtDetect.repoInfo;
  wtDetect.repoInfo = () => ({ repoRoot: null, isLinkedWorktree: false, indeterminate: false });
  let out;
  try {
    out = pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'a.txt') } }, runDir: null, runState: null, cwd: repo });
  } finally {
    wtDetect.repoInfo = real;
  }
  assert.ok(!out.json || !out.json.systemMessage,
    'git answering "not a repo" is a real answer — nothing to warn about');
});

// #4303: a target resolved from a cwd the shell scanner lost (past its cwd cap) follows the same
// rule. From a worktree-always repo, `G16 echo x > out.txt` (16 groups `{ cd /tmp/ct-4303-nK; }`,
// every cd failing): bash 3.2 and 5 write out.txt in the repo. With git's answer indeterminate,
// an earlier revision of this branch denied the lost target; base d9aa6b82d allows and warns, as
// the gate does for every other indeterminate target, so a load spike never freezes a run.
test('worktree-required #4303: a lost target with an indeterminate repo status ALLOWS but says so out loud', () => {
  const wtDetect = require('../plugin/bin/lib/hooks/worktree-detect');
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const groups = Array.from({ length: 16 }, (_, i) => `{ cd /tmp/ct-4303-n${i}; }; `).join('');
  const real = wtDetect.repoInfo;
  wtDetect.repoInfo = () => ({ repoRoot: null, isLinkedWorktree: false, indeterminate: true });
  let out;
  try {
    out = pre.run({ env: BASE_ENV, input: bashInput(`${groups}echo x > out.txt`, repo), runDir: null, runState: null, ownedRun: {}, cwd: repo });
  } finally {
    wtDetect.repoInfo = real;
  }
  assert.ok(!out.json || !out.json.hookSpecificOutput || out.json.hookSpecificOutput.permissionDecision !== 'deny', JSON.stringify(out));
  assert.match(out.json.systemMessage, /could not determine/i);
});

test('worktree-required: policy on allows Edit inside a linked worktree', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  execFileSync('git', ['-C', repo, 'add', '.claude-tweaks/policy.yml']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'policy', '-q']);
  const wt = linkedWorktreeOf(repo);
  const out = pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: path.join(wt, 'a.txt') } }, runDir: null, runState: null, cwd: wt });
  assert.deepStrictEqual(out, {});
});

test('worktree-required: policy on denies Write to a not-yet-existing file, and NotebookEdit, in the main checkout', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const writeOut = pre.run({ env: BASE_ENV, input: { tool_name: 'Write', tool_input: { file_path: path.join(repo, 'new', 'brand-new.txt') } }, runDir: null, runState: null, cwd: repo });
  assert.strictEqual(writeOut.json.hookSpecificOutput.permissionDecision, 'deny');
  const nbOut = pre.run({ env: BASE_ENV, input: { tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(repo, 'n.ipynb') } }, runDir: null, runState: null, cwd: repo });
  assert.strictEqual(nbOut.json.hookSpecificOutput.permissionDecision, 'deny');
});

test('worktree-required: policy on denies a git commit in the main checkout even with NO pipeline run dir at all', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const out = pre.run({ env: BASE_ENV, input: bashInput('git commit -m "x"', repo), runDir: null, runState: null, cwd: repo });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
});

test('worktree-required: policy on denies a bare "git push" in the main checkout, not just "git commit" (finding regression)', () => {
  // checkWorktreeRequired's Bash-command target detection previously only
  // recognized gitTargets(...).find(t => t.action === 'commit'), never
  // 'push' — a `git push` with no accompanying `git commit` in the same
  // invocation never set targetPath, so the gate returned {} (allow)
  // unconditionally, contradicting both the deny message below and
  // CLAUDE.md's Hooks section, which both state the policy covers
  // "git commit/push".
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const out = pre.run({ env: BASE_ENV, input: bashInput('git push origin main', repo), runDir: null, runState: null, cwd: repo });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny', 'a bare git push must be denied from a non-isolated checkout, same as git commit');
  assert.match(out.json.hookSpecificOutput.permissionDecisionReason, /worktree-always/);
});

test('worktree-required: policy on allows "git push" from inside a linked worktree', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  execFileSync('git', ['-C', repo, 'add', '.claude-tweaks/policy.yml']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'policy', '-q']);
  const wt = linkedWorktreeOf(repo);
  const out = pre.run({ env: BASE_ENV, input: bashInput('git push origin HEAD', wt), runDir: null, runState: null, cwd: wt });
  assert.deepStrictEqual(out, {});
});

// ─── powershell-opaque-command gate (#3061) ────────────────────────────────

test('powershell-opaque gate: a plain `powershell -File <path>` is allowed in a worktree session, and from the main checkout too', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const wt = linkedWorktreeOf(repo);
  const inWorktree = pre.run({
    env: BASE_ENV,
    input: bashInput('powershell -NoProfile -File C:/x/probe.ps1', wt), runDir: null, runState: null, cwd: wt,
  });
  assert.deepStrictEqual(inWorktree, {}, 'allowed inside the isolated worktree');
  const inMain = pre.run({
    env: BASE_ENV,
    input: bashInput('powershell -NoProfile -File C:/x/probe.ps1', repo), runDir: null, runState: null, cwd: repo,
  });
  assert.deepStrictEqual(inMain, {}, 'a plain -File invocation is not opaque text — this gate never denies it, even from the main checkout');
});

test('powershell-opaque gate: `-Command "git push"` and `-EncodedCommand ...` are refused from the main checkout', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const cmdOut = pre.run({
    env: BASE_ENV,
    input: bashInput('powershell -Command "git push"', repo), runDir: null, runState: null, cwd: repo,
  });
  assert.strictEqual(cmdOut.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(cmdOut.json.hookSpecificOutput.permissionDecisionReason, /powershell|pwsh/);
  const encOut = pre.run({
    env: BASE_ENV,
    input: bashInput('powershell -EncodedCommand QQBCAEMA', repo), runDir: null, runState: null, cwd: repo,
  });
  assert.strictEqual(encOut.json.hookSpecificOutput.permissionDecision, 'deny');
});

test('powershell-opaque gate: `-Command`/`-EncodedCommand` are allowed from inside the isolated worktree', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  execFileSync('git', ['-C', repo, 'add', '.claude-tweaks/policy.yml']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'policy', '-q']);
  const wt = linkedWorktreeOf(repo);
  const out = pre.run({
    env: BASE_ENV,
    input: bashInput('powershell -Command "git push"', wt), runDir: null, runState: null, cwd: wt,
  });
  assert.deepStrictEqual(out, {});
});

test('powershell-opaque gate: policy off allows `-Command` from the main checkout, same as every other gate here', () => {
  const repo = gitRepoWithCommit();
  const out = pre.run({
    env: BASE_ENV,
    input: bashInput('powershell -Command "git push"', repo), runDir: null, runState: null, cwd: repo,
  });
  assert.deepStrictEqual(out, {});
});

// #2542: the ff-integration-branch push exemption. `cloneWithOrigin` gives the
// clone a real `origin` remote (and populated `refs/remotes/origin/HEAD` +
// `refs/remotes/origin/{branch}`), so `resolveIntegrationBranch` succeeds via
// its origin/HEAD probe with no `integration-branch:` policy key needed —
// deliberately branch-name-agnostic, since `init.defaultBranch` varies by
// host git config.
function cloneWithOrigin() {
  const origin = gitRepoWithCommit();
  const local = scratchDir('ct-e1-clone-');
  execFileSync('git', ['clone', '-q', origin, local]);
  const branch = execFileSync('git', ['-C', local, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim();
  return { local: fs.realpathSync(local), branch };
}

test('ff-integration-branch push exemption: a provable fast-forward push of the integration branch is allowed from the main checkout', () => {
  const { local, branch } = cloneWithOrigin();
  withPolicy(local, 'worktree-always: true\n');
  execFileSync('git', ['-C', local, 'commit', '--allow-empty', '-m', 'local advance', '-q']);
  const out = pre.run({ env: BASE_ENV, input: bashInput(`git push origin ${branch}`, local), runDir: null, runState: null, cwd: local });
  assert.deepStrictEqual(out, {}, 'a pure fast-forward of the integration branch must be exempt');
});

test('ff-integration-branch push exemption: a diverged (non-fast-forward) push of the integration branch stays denied', () => {
  const { local, branch } = cloneWithOrigin();
  withPolicy(local, 'worktree-always: true\n');
  // Diverge: rewrite local HEAD instead of advancing it, so origin/{branch}
  // is no longer an ancestor.
  execFileSync('git', ['-C', local, 'commit', '--amend', '--allow-empty', '-m', 'diverged', '-q']);
  const out = pre.run({ env: BASE_ENV, input: bashInput(`git push origin ${branch}`, local), runDir: null, runState: null, cwd: local });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny', 'a diverged push must not be exempt');
});

test('ff-integration-branch push exemption: a --force push of an otherwise-fast-forward integration branch stays denied', () => {
  const { local, branch } = cloneWithOrigin();
  withPolicy(local, 'worktree-always: true\n');
  execFileSync('git', ['-C', local, 'commit', '--allow-empty', '-m', 'local advance', '-q']);
  const out = pre.run({ env: BASE_ENV, input: bashInput(`git push origin ${branch} --force`, local), runDir: null, runState: null, cwd: local });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny', 'the exemption grammar admits no flags at all, --force included');
});

test('ff-integration-branch push exemption: a fast-forward push of a NON-integration branch stays denied', () => {
  const { local } = cloneWithOrigin();
  withPolicy(local, 'worktree-always: true\n');
  execFileSync('git', ['-C', local, 'checkout', '-q', '-b', 'feature-branch']);
  execFileSync('git', ['-C', local, 'commit', '--allow-empty', '-m', 'feature work', '-q']);
  const out = pre.run({ env: BASE_ENV, input: bashInput('git push origin feature-branch', local), runDir: null, runState: null, cwd: local });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny', 'only the resolved integration branch itself qualifies');
});

test('worktree-required: policy is read from the EDIT TARGET\'s own repo, not the session cwd', () => {
  const policyRepo = gitRepoWithCommit();
  withPolicy(policyRepo, 'worktree-always: true\n');
  const otherRepo = gitRepoWithCommit(); // no policy
  const out = pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: path.join(otherRepo, 'a.txt') } }, runDir: null, runState: null, cwd: policyRepo });
  assert.deepStrictEqual(out, {});
});

test('deny paths always carry exit: 0 — the deny signal is JSON permissionDecision, never the process exit code', () => {
  // Claude Code's PreToolUse deny is communicated entirely via
  // hookSpecificOutput.permissionDecision on stdout with exit 0; exit 2 is a
  // separate, stderr-only mechanism that would drop the custom
  // permissionDecisionReason built by this module. A future edit that adds a
  // non-zero exit to either deny path (worktree-required gate or wd-deny),
  // e.g. to chase CLAUDE.md's misleading "the only deliberate non-zero
  // outcome is the pre-tool-use deny" line, would break the corrective
  // reason message actually shown — this test guards against that.
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const gateOut = pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'a.txt') } }, runDir: null, runState: null, cwd: repo });
  assert.strictEqual(gateOut.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.strictEqual(gateOut.exit, 0);

  const { main, wt } = mainAndWorktree();
  const { run, state } = mkRun(wt);
  const wdOut = pre.run({ env: BASE_ENV, input: bashInput('git commit -m "x"', main), runDir: run, runState: state, cwd: main });
  assert.strictEqual(wdOut.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.strictEqual(wdOut.exit, 0);
});

test('worktree-required: a policy file in an ancestor directory OUTSIDE the target repo does not leak in (repo-scoped, not filesystem-ancestor-scoped)', () => {
  const parent = scratchDir('ct-e1-ancestor-');
  withPolicy(parent, 'worktree-always: true\n');
  const nestedRepo = path.join(parent, 'nested-repo');
  fs.mkdirSync(nestedRepo, { recursive: true });
  execFileSync('git', ['-C', nestedRepo, 'init', '-q']);
  execFileSync('git', ['-C', nestedRepo, 'commit', '--allow-empty', '-m', 'init', '-q']);
  const out = pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: path.join(nestedRepo, 'a.txt') } }, runDir: null, runState: null, cwd: nestedRepo });
  assert.deepStrictEqual(out, {});
});

test('worktree-required: policy on denies a non-git Bash file write in the main checkout (tee, cp, mv)', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const target = path.join(repo, 'a.txt');

  const tee = pre.run({ env: BASE_ENV, input: bashInput(`echo hi | tee ${shellQuote(target)}`, repo), runDir: null, runState: null, cwd: repo });
  assert.strictEqual(tee.json.hookSpecificOutput.permissionDecision, 'deny');

  const cp = pre.run({ env: BASE_ENV, input: bashInput(`cp source.txt ${shellQuote(target)}`, repo), runDir: null, runState: null, cwd: repo });
  assert.strictEqual(cp.json.hookSpecificOutput.permissionDecision, 'deny');

  const mv = pre.run({ env: BASE_ENV, input: bashInput(`mv source.txt ${shellQuote(target)}`, repo), runDir: null, runState: null, cwd: repo });
  assert.strictEqual(mv.json.hookSpecificOutput.permissionDecision, 'deny');
});

test('worktree-required: a non-git Bash file write inside a linked worktree is allowed', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  execFileSync('git', ['-C', repo, 'add', '.claude-tweaks/policy.yml']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'policy', '-q']);
  const wt = linkedWorktreeOf(repo);
  const target = path.join(wt, 'a.txt');
  const out = pre.run({ env: BASE_ENV, input: bashInput(`cp source.txt ${shellQuote(target)}`, wt), runDir: null, runState: null, cwd: wt });
  assert.deepStrictEqual(out, {});
});

test('worktree-required: /dev/null is not treated as a file-write target', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const out = pre.run({ env: BASE_ENV, input: bashInput('cp source.txt /dev/null', repo), runDir: null, runState: null, cwd: repo });
  assert.deepStrictEqual(out, {});
});

test('worktree-required: a Bash command with no file-write shape at all (e.g. a plain read) is allowed', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const out = pre.run({ env: BASE_ENV, input: bashInput('cat a.txt | grep foo', repo), runDir: null, runState: null, cwd: repo });
  assert.deepStrictEqual(out, {});
});

test('worktree-required: a compound Bash command checks EVERY git commit/push target, not just the first (finding regression)', () => {
  // checkWorktreeRequired previously took only gitTargets(...).find(...) —
  // the FIRST commit/push target in the command. A compliant first target
  // (no policy, or an isolated worktree) short-circuited enforcement for
  // every subsequent target in the same compound command.
  const compliant = gitRepoWithCommit(); // no policy.yml — first target, must not mask what follows
  const violating = gitRepoWithCommit();
  withPolicy(violating, 'worktree-always: true\n');
  const out = pre.run({
    env: BASE_ENV,
    input: bashInput(`git -C ${shellQuote(compliant)} commit -q --allow-empty -m "a" && git -C ${shellQuote(violating)} commit -q --allow-empty -m "b"`, compliant),
    runDir: null, runState: null, cwd: compliant,
  });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny',
    'the second target violates worktree-always and must be caught even though the first target was compliant');
  assert.match(out.json.hookSpecificOutput.permissionDecisionReason, new RegExp(esc(violating)));
});

test('worktree-required: a compound Bash command checks EVERY cp/mv/tee write target, not just the first (finding regression)', () => {
  const compliant = gitRepoWithCommit();
  const violating = gitRepoWithCommit();
  withPolicy(violating, 'worktree-always: true\n');
  const out = pre.run({
    env: BASE_ENV,
    input: bashInput(
      `cp source.txt ${shellQuote(path.join(compliant, 'a.txt'))} && cp source.txt ${shellQuote(path.join(violating, 'b.txt'))}`,
      compliant,
    ),
    runDir: null, runState: null, cwd: compliant,
  });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny',
    'the second cp destination violates worktree-always and must be caught even though the first was compliant');
});

// --- .claude-tweaks/pipelines/ bookkeeping exemption (#138) ---
//
// /wrap-up must copy a run's gitignored audit state (config.yml, decisions.md,
// events.jsonl, staged/) from the worktree into the main checkout's archive
// BEFORE `git worktree remove` deletes it. That copy is a plain `cp` into the
// main checkout, which the gate denied — so every worktree-always project lost
// decisions.md on every run, silently, because a denied tool call mid-cleanup
// is not a hard stop.

function archivePathIn(repo, leaf) {
  return path.join(repo, '.claude-tweaks', 'pipelines', 'archive', 'run-1', leaf);
}

// The gate reads policy from the TARGET's repo, and a linked worktree only sees
// a committed policy.yml — so these fixtures commit it before branching.
function repoWithCommittedPolicy() {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  execFileSync('git', ['-C', repo, 'add', '.claude-tweaks/policy.yml']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'policy', '-q']);
  return repo;
}

test('worktree-required: a cp into the main checkout\'s .claude-tweaks/pipelines/ is ALLOWED from a worktree (#138)', () => {
  const repo = repoWithCommittedPolicy();
  const wt = linkedWorktreeOf(repo);
  const out = pre.run({
    env: BASE_ENV,
    input: bashInput(`cp ${shellQuote(path.join(wt, 'decisions.md'))} ${shellQuote(archivePathIn(repo, 'decisions.md'))}`, wt),
    runDir: null, runState: null, cwd: wt,
  });
  assert.deepStrictEqual(out, {}, 'pipeline bookkeeping is not the project work this gate isolates');
});

test('worktree-required: a cp into any OTHER main-checkout path is still denied from the same worktree (#138)', () => {
  const repo = repoWithCommittedPolicy();
  const wt = linkedWorktreeOf(repo);
  const out = pre.run({
    env: BASE_ENV,
    input: bashInput(`cp ${shellQuote(path.join(wt, 'x.js'))} ${shellQuote(path.join(repo, 'src', 'x.js'))}`, wt),
    runDir: null, runState: null, cwd: wt,
  });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny',
    'the exemption must not widen into a general main-checkout write permit');
});

test('worktree-required: the exemption is a prefix on pipelines/, not on .claude-tweaks/ (#138)', () => {
  // A prefix test one segment too short would exempt every file under
  // .claude-tweaks/. policy.yml itself is now separately, deliberately exempt
  // (#537 — its own exact-path exemption, tested in
  // hooks-policy-exemption.test.js), so this uses a SIBLING file that no
  // exemption names: it must stay gated, proving the pipelines/ prefix does
  // not leak one segment up.
  const repo = repoWithCommittedPolicy();
  const wt = linkedWorktreeOf(repo);
  const out = pre.run({
    env: BASE_ENV,
    input: { tool_name: 'Write', tool_input: { file_path: path.join(repo, '.claude-tweaks', 'other.yml') } },
    runDir: null, runState: null, cwd: wt,
  });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny',
    '.claude-tweaks/other.yml is not under .claude-tweaks/pipelines/ and must stay gated');
});

test('worktree-required: git commit/push stay denied even when issued from inside .claude-tweaks/pipelines/ (#138)', () => {
  // gitTargets yields the command's working DIRECTORY, not a file. Applying the
  // path-prefix exemption to those targets would let any commit run from a cwd
  // under .claude-tweaks/pipelines/ — exactly the isolation being enforced.
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const runDir = path.join(repo, '.claude-tweaks', 'pipelines', '2026-08-06T000000-record-1');
  fs.mkdirSync(runDir, { recursive: true });
  for (const cmd of ['git commit -m "x"', 'git push origin main']) {
    const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, runDir), runDir: null, runState: null, cwd: runDir });
    assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny',
      `${cmd} from inside a run dir must stay denied — the exemption covers file writes only`);
  }
});

test('worktree-required: a Write into the main checkout\'s run-dir archive is allowed, same as cp (#138)', () => {
  const repo = repoWithCommittedPolicy();
  const wt = linkedWorktreeOf(repo);
  const out = pre.run({
    env: BASE_ENV,
    input: { tool_name: 'Write', tool_input: { file_path: archivePathIn(repo, 'config.yml') } },
    runDir: null, runState: null, cwd: wt,
  });
  assert.deepStrictEqual(out, {}, 'the exemption is about what the path IS, not which tool writes it');
});

test('isPipelineBookkeeping fails closed on anything it cannot prove (#138)', () => {
  const repo = '/tmp/some-repo';
  const good = path.join(repo, '.claude-tweaks', 'pipelines', 'run-1', 'decisions.md');
  assert.strictEqual(pre.isPipelineBookkeeping(repo, good), true, 'the positive case must actually match');
  // Each of these must be false, or the gate opens on input it never proved.
  assert.strictEqual(pre.isPipelineBookkeeping(repo, '.claude-tweaks/pipelines/run-1/x'), false, 'relative path is unprovable');
  assert.strictEqual(pre.isPipelineBookkeeping(repo, ''), false, 'empty path');
  assert.strictEqual(pre.isPipelineBookkeeping(repo, null), false, 'null path');
  assert.strictEqual(pre.isPipelineBookkeeping(null, good), false, 'null repoRoot');
  assert.strictEqual(pre.isPipelineBookkeeping(repo, path.join(repo, '.claude-tweaks', 'pipelines')), false,
    'the directory itself is not a write target under it');
  assert.strictEqual(pre.isPipelineBookkeeping(repo, '/tmp/other-repo/.claude-tweaks/pipelines/run-1/x'), false,
    'another repo\'s pipelines dir is not this repo\'s bookkeeping');
  assert.strictEqual(pre.isPipelineBookkeeping(repo, path.join(repo, '.claude-tweaks', 'pipelines-evil', 'x')), false,
    'sibling directory sharing the prefix string must not match');
});

// --- named Bash write shapes beyond cp/mv/tee (#70) ---
//
// `sed -i /abs/path/in/main-checkout/file` used to reach the main checkout
// silently: hooks.json never spawned the hook for it, so fileWriteTargets was
// never consulted. The deny direction is the point — but so is NOT denying a
// read, since `sed -n` against the main checkout has to keep working.

function policedRepo() {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  return repo;
}
const decisionOf = (out) => (out.json ? out.json.hookSpecificOutput.permissionDecision : 'allow');

test('worktree-required: sed -i against the main checkout is denied (#70)', () => {
  const repo = policedRepo();
  for (const cmd of [
    `sed -i 's/x/y/' ${shellQuote(path.join(repo, 'a.js'))}`,
    `sed -i.bak -e 's/x/y/' ${shellQuote(path.join(repo, 'a.js'))}`,
    `sed -i '' -e 's/x/y/' ${shellQuote(path.join(repo, 'a.js'))}`, // BSD: suffix is a separate arg
    `sed -ni 's/x/y/p' ${shellQuote(path.join(repo, 'a.js'))}`, // bundled short flags
  ]) {
    const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, '/tmp'), runDir: null, runState: null, cwd: '/tmp' });
    assert.strictEqual(decisionOf(out), 'deny', `must deny: ${cmd}`);
  }
});

test('worktree-required: a READ-only sed against the main checkout stays allowed (#70)', () => {
  const repo = policedRepo();
  for (const cmd of [
    `sed -n '1,5p' ${shellQuote(path.join(repo, 'a.js'))}`,
    `sed 's/x/y/' ${shellQuote(path.join(repo, 'a.js'))}`,
    `sed -e 's/x/y/' ${shellQuote(path.join(repo, 'a.js'))}`,
  ]) {
    const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, '/tmp'), runDir: null, runState: null, cwd: '/tmp' });
    assert.deepStrictEqual(out, {}, `must allow (no in-place flag): ${cmd}`);
  }
});

test('worktree-required: perl -i against the main checkout is denied, -I is not in-place (#70)', () => {
  const repo = policedRepo();
  const denied = pre.run({
    env: BASE_ENV,
    input: bashInput(`perl -pi -e 's/x/y/' ${shellQuote(path.join(repo, 'a.js'))}`, '/tmp'),
    runDir: null, runState: null, cwd: '/tmp',
  });
  assert.strictEqual(decisionOf(denied), 'deny', 'perl -pi is an in-place edit');
  // -Idir contains an 'i' but is an include path, not --in-place. Treating it
  // as in-place would deny an ordinary read-only perl invocation.
  const allowed = pre.run({
    env: BASE_ENV,
    input: bashInput(`perl -Ilib -e 'print 1' ${shellQuote(path.join(repo, 'a.js'))}`, '/tmp'),
    runDir: null, runState: null, cwd: '/tmp',
  });
  assert.deepStrictEqual(allowed, {}, 'perl -Ilib must not be read as in-place');
});

test('worktree-required: install/ln/truncate/dd against the main checkout are denied (#70)', () => {
  const repo = policedRepo();
  for (const cmd of [
    `install -m 644 /tmp/src ${shellQuote(path.join(repo, 'a.js'))}`,
    `install -d ${shellQuote(path.join(repo, 'newdir'))}`,
    `ln -sf /tmp/src ${shellQuote(path.join(repo, 'link.js'))}`,
    `truncate -s 0 ${shellQuote(path.join(repo, 'a.js'))}`,
    `dd if=/dev/zero of=${shellQuote(path.join(repo, 'a.js'))}`,
  ]) {
    const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, '/tmp'), runDir: null, runState: null, cwd: '/tmp' });
    assert.strictEqual(decisionOf(out), 'deny', `must deny: ${cmd}`);
  }
});

test('worktree-required: the new shapes are allowed inside a worktree and under pipelines/ (#70)', () => {
  const repo = policedRepo();
  execFileSync('git', ['-C', repo, 'add', '.claude-tweaks/policy.yml']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'policy', '-q']);
  const wt = linkedWorktreeOf(repo);
  const inWorktree = pre.run({
    env: BASE_ENV,
    input: bashInput(`sed -i 's/x/y/' ${shellQuote(path.join(wt, 'a.js'))}`, wt),
    runDir: null, runState: null, cwd: wt,
  });
  assert.deepStrictEqual(inWorktree, {}, 'editing inside the worktree is the whole point of the policy');
  // #138's exemption must apply to the new shapes too, not just cp/mv/tee.
  const inPipelines = pre.run({
    env: BASE_ENV,
    input: bashInput(`sed -i 's/x/y/' ${shellQuote(path.join(repo, '.claude-tweaks', 'pipelines', 'archive', 'r', 'decisions.md'))}`, wt),
    runDir: null, runState: null, cwd: wt,
  });
  assert.deepStrictEqual(inPipelines, {}, 'pipeline bookkeeping stays exempt for every write shape');
});

test('worktree-required: an unprovable target on a new shape fabricates nothing (#70)', () => {
  // Fails closed the same direction as cp/mv/tee: a path this cannot resolve
  // yields no target rather than a guess. [IL-50] — "looks like its sibling"
  // is not "fails like its sibling".
  const repo = policedRepo();
  for (const cmd of [
    'sed -i \'s/x/y/\' "$SOME_VAR"',
    'sed -i \'s/x/y/\' ~/elsewhere.js',
    'truncate -s 0 "$F"',
    'dd if=/dev/zero of="$OUT"',
    'ln -sf /tmp/src "$DEST"',
  ]) {
    const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, repo), runDir: null, runState: null, cwd: repo });
    assert.deepStrictEqual(out, {}, `must not fabricate a target from: ${cmd}`);
  }
});

test('worktree-required: a same-command shell variable resolving inside the repo is now denied (#630)', () => {
  const repo = policedRepo();
  const cmd = `WT=${shellQuote(repo)}; sed -i 's/x/y/' "$WT/a.js"`;
  const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, '/tmp'), runDir: null, runState: null, cwd: '/tmp' });
  assert.strictEqual(decisionOf(out), 'deny', 'a same-command variable resolving inside the policed repo must now be provable and denied');
});

test('worktree-required: a same-command shell variable resolving outside the repo stays allowed (#630)', () => {
  policedRepo();
  const cmd = 'SP=/private/tmp/elsewhere; sed -i \'\' -e \'s/x/y/\' "$SP/file.md"';
  const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, '/tmp'), runDir: null, runState: null, cwd: '/tmp' });
  assert.deepStrictEqual(out, {}, 'a same-command variable resolving outside the repo must still be allowed — no regression for the originally-reported shape');
});

test('worktree-required: a single-quoted $NAME reference is never substituted, even when the variable resolves inside the repo — real bash does not expand it, so the gate correctly stays unresolvable/allow rather than fabricating a false-outside target (#630)', () => {
  const repo = policedRepo();
  const cmd = `WT=${shellQuote(repo)}; sed -i '' -e 's/x/y/' '$WT/a.js'`;
  const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, '/tmp'), runDir: null, runState: null, cwd: '/tmp' });
  assert.deepStrictEqual(out, {}, 'single-quoted $WT must never be treated as a variable reference — no target is fabricated either way');
});

test('worktree-required: an unexpanded glob still resolves against the cwd and is denied (#70)', () => {
  // Not a fabricated target: the hook sees the raw command string, and
  // `sed -i ... *.js` run from the main checkout really does write there.
  // The literal `repo/*.js` never exists, but repoInfo walks up to the
  // nearest existing directory, so the repo still resolves correctly.
  const repo = policedRepo();
  const out = pre.run({ env: BASE_ENV, input: bashInput("sed -i 's/x/y/' *.js", repo), runDir: null, runState: null, cwd: repo });
  assert.strictEqual(decisionOf(out), 'deny', 'a glob rooted in the main checkout writes to the main checkout');
});

// --- gitignored-target exemption (#1395) ---
//
// A gitignored runtime config (a .env docker compose reads from the main
// checkout) is not the project work this gate exists to isolate. Covers both
// file-tool (Edit/Write) and Bash write-shape (cp/sed -i/tee) targets, per
// the issue's "keyed on exemptible, not fileTool" instruction.
//
// The issue also asked for a second, standalone "untracked, but NOT
// gitignored" branch (via `git ls-files --error-unmatch`). That branch was
// built during triage, then DELIBERATELY REVERTED — see isUntrackedOrIgnored's
// header comment in pre-tool-use.js for the full rationale — after it broke
// three existing security tests in tests/hooks-policy-exemption.test.js by
// blanket-exempting any existing-but-uncommitted file, including
// `.claude-tweaks/policy.yml` itself before its first commit (defeating both
// its Bash-write-shape gating and its symlink-swap identity defense) and
// ordinary real project content (CLAUDE.md) that simply had not been `git
// add`ed yet. Git has no signal that distinguishes those from a genuine
// deploy/scratch artifact. The tests below cover the gitignored branch that
// WAS implemented, plus regression guards proving the reverted branch stays
// reverted.

test('worktree-required: a gitignored write target is exempt (Edit/Write and cp/sed -i/tee)', () => {
  const repo = policedRepo();
  fs.writeFileSync(path.join(repo, '.gitignore'), '*.env\n');
  const target = path.join(repo, 'deploy.env');

  assert.deepStrictEqual(
    pre.run({ env: BASE_ENV, input: { tool_name: 'Write', tool_input: { file_path: target } }, runDir: null, runState: null, cwd: repo }),
    {}, 'Write to a gitignored path must be exempt',
  );
  assert.deepStrictEqual(
    pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: target } }, runDir: null, runState: null, cwd: repo }),
    {}, 'Edit of a gitignored path must be exempt',
  );
  assert.deepStrictEqual(
    pre.run({ env: BASE_ENV, input: bashInput(`cp source.txt ${shellQuote(target)}`, repo), runDir: null, runState: null, cwd: repo }),
    {}, 'cp writing a gitignored destination must be exempt',
  );
  assert.deepStrictEqual(
    pre.run({ env: BASE_ENV, input: bashInput(`sed -i 's/x/y/' ${shellQuote(target)}`, repo), runDir: null, runState: null, cwd: repo }),
    {}, 'sed -i against a gitignored path must be exempt',
  );
  assert.deepStrictEqual(
    pre.run({ env: BASE_ENV, input: bashInput(`echo hi | tee ${shellQuote(target)}`, repo), runDir: null, runState: null, cwd: repo }),
    {}, 'tee writing a gitignored path must be exempt',
  );
});

test('worktree-required: an EXISTING untracked-but-NOT-gitignored write target is still denied (reverted-branch regression guard, #1395)', () => {
  // An existing, never-`git add`ed scratch file that is NOT covered by any
  // .gitignore pattern must stay denied — proving the exemption really is
  // gitignored-only. See the block comment above for the full history: a
  // standalone untracked branch was built, then reverted, because it could
  // not be told apart from real uncommitted project content.
  const repo = policedRepo();
  const target = path.join(repo, 'scratch.txt');
  fs.writeFileSync(target, 'pre-existing, never git-added, not ignored');
  const out = pre.run({ env: BASE_ENV, input: bashInput(`cp source.txt ${shellQuote(target)}`, repo), runDir: null, runState: null, cwd: repo });
  assert.strictEqual(decisionOf(out), 'deny', 'untracked status alone must never exempt a write — only a gitignore match does');
});

test('worktree-required: a NOT-YET-EXISTING file write is still denied', () => {
  const repo = policedRepo();
  const target = path.join(repo, 'brand', 'new-file.js');
  const out = pre.run({ env: BASE_ENV, input: { tool_name: 'Write', tool_input: { file_path: target } }, runDir: null, runState: null, cwd: repo });
  assert.strictEqual(decisionOf(out), 'deny', 'a not-yet-existing, non-ignored file must stay denied');
});

test('worktree-required: a tracked, non-ignored path is STILL denied exactly as today — the exemption never widens for real repo-tracked writes', () => {
  const repo = policedRepo();
  const target = path.join(repo, 'tracked.js');
  fs.writeFileSync(target, 'x');
  execFileSync('git', ['-C', repo, 'add', 'tracked.js']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 't', '-q']);

  const editOut = pre.run({ env: BASE_ENV, input: { tool_name: 'Edit', tool_input: { file_path: target } }, runDir: null, runState: null, cwd: repo });
  assert.strictEqual(decisionOf(editOut), 'deny');
  const sedOut = pre.run({ env: BASE_ENV, input: bashInput(`sed -i 's/x/y/' ${shellQuote(target)}`, repo), runDir: null, runState: null, cwd: repo });
  assert.strictEqual(decisionOf(sedOut), 'deny');
});

test('worktree-required: cp realfile.js .env — a tracked source alongside a gitignored destination resolves on the DESTINATION only (#1395 gotcha)', () => {
  const repo = policedRepo();
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n');
  const source = path.join(repo, 'realfile.js');
  fs.writeFileSync(source, 'x');
  execFileSync('git', ['-C', repo, 'add', 'realfile.js']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 't', '-q']);
  const dest = path.join(repo, '.env');
  const out = pre.run({ env: BASE_ENV, input: bashInput(`cp ${shellQuote(source)} ${shellQuote(dest)}`, repo), runDir: null, runState: null, cwd: repo });
  assert.deepStrictEqual(out, {}, 'cp only ever tracks the destination — a tracked source must not defeat the gitignored destination\'s exemption');
});

test('worktree-required: gitignored-target exemption is allowed inside a worktree too (no regression for the compliant case)', () => {
  const repo = policedRepo();
  execFileSync('git', ['-C', repo, 'add', '.claude-tweaks/policy.yml']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'policy', '-q']);
  const wt = linkedWorktreeOf(repo);
  const out = pre.run({ env: BASE_ENV, input: bashInput(`cp source.txt ${shellQuote(path.join(wt, 'a.js'))}`, wt), runDir: null, runState: null, cwd: wt });
  assert.deepStrictEqual(out, {}, 'inside a worktree, everything is already allowed regardless of this exemption');
});

test('isUntrackedOrIgnored fails closed on anything it cannot prove, and is gitignored-only (#1395)', () => {
  const repo = gitRepoWithCommit();
  fs.writeFileSync(path.join(repo, '.gitignore'), 'ignored.txt\n');
  const ignored = path.join(repo, 'ignored.txt');
  assert.strictEqual(pre.isUntrackedOrIgnored(repo, ignored, { env: BASE_ENV }), true, 'the positive (gitignored) case must actually match');

  const existingUntrackedNotIgnored = path.join(repo, 'scratch.txt');
  fs.writeFileSync(existingUntrackedNotIgnored, 'x');
  assert.strictEqual(pre.isUntrackedOrIgnored(repo, existingUntrackedNotIgnored, { env: BASE_ENV }), false,
    'untracked alone (not gitignored) is never exempt — the reverted branch stays reverted');

  assert.strictEqual(pre.isUntrackedOrIgnored(repo, 'ignored.txt', { env: BASE_ENV }), false, 'relative path is unprovable');
  assert.strictEqual(pre.isUntrackedOrIgnored(repo, '', { env: BASE_ENV }), false, 'empty path');
  assert.strictEqual(pre.isUntrackedOrIgnored(repo, null, { env: BASE_ENV }), false, 'null path');
  assert.strictEqual(pre.isUntrackedOrIgnored(null, ignored, { env: BASE_ENV }), false, 'null repoRoot');
  assert.strictEqual(pre.isUntrackedOrIgnored(repo, path.join(repo, 'never', 'created.txt'), { env: BASE_ENV }), false,
    'a not-yet-existing, non-ignored path is never exempt');
  // A path resolving outside repoRoot is a real git failure (exit 128, with
  // stderr) for check-ignore — indeterminate, not a clean negative, so it
  // must fail closed rather than being read as "not ignored".
  const outsideRepo = scratchDir('ct-e1-outside-');
  fs.writeFileSync(path.join(outsideRepo, 'x.txt'), 'x');
  assert.strictEqual(pre.isUntrackedOrIgnored(repo, path.join(outsideRepo, 'x.txt'), { env: BASE_ENV }), false,
    'a path outside repoRoot is a git fatal error, not a clean negative — fails closed');
});

// --- hasMaterializeCommit range bound (#1674) ---
//
// hasMaterializeCommit is exercised directly (exported, same precedent as
// isPipelineBookkeeping/isUntrackedOrIgnored above) rather than through
// pre.run(), since driving it through the full bookkeeping-stamps gate would
// require standing up run-state.json, stamp files, and integration-model
// resolution just to reach a single git-log call this function makes on its
// own. `hasMaterializeCommit` only ever reads `path.basename(runDir)`, so a
// runDir need not exist on disk — only its basename (the run id) matters.

const MATERIALIZE_RUN_ID = '2026-08-29T120000-spec-1674';

function runDirForId(id) {
  return path.join(os.tmpdir(), 'ct-e1-materialize-runs', id);
}

function currentBranch(repo) {
  return execFileSync('git', ['-C', repo, 'branch', '--show-current']).toString().trim();
}

// Commits `.claude-tweaks/policy.yml` with `integration-branch: {branch}` —
// linked worktrees only ever see a COMMITTED policy.yml (same reason
// repoWithCommittedPolicy() above commits it), so this must land before any
// worktree is branched off `repo`.
function commitIntegrationBranchPolicy(repo, branch) {
  withPolicy(repo, `integration-branch: ${branch}\n`);
  execFileSync('git', ['-C', repo, 'add', '.claude-tweaks/policy.yml']);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'policy', '-q']);
}

// Commits a materialize-commit-shaped spec file for `runId` into `repo`'s
// CURRENT branch — the sentinel hasMaterializeCommit's pathspec matches.
function commitMaterializeFile(repo, runId) {
  const rel = path.join('.claude-tweaks', 'pipelines', runId, 'work', '1-spec.md');
  const full = path.join(repo, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, 'spec\n');
  execFileSync('git', ['-C', repo, 'add', rel.split(path.sep).join('/')]);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'materialize', '-q']);
}

test('hasMaterializeCommit: AC1 — inherited history (materialize commit already merged into integration by an earlier run) must NOT arm the gate', () => {
  // The materialize commit lands on `main` (the integration branch) itself —
  // simulating an earlier attempt under the SAME run id whose commit already
  // shipped and merged — BEFORE the worktree branches off. The fresh worktree
  // therefore has zero commits beyond the integration branch: everything it
  // sees, including the materialize commit, is inherited, not its own.
  //
  // What this test does and does not pin: it proves bounded-vs-unbounded (it
  // fails against the pre-#1674 unbounded walk), but NOT the range *direction*.
  // Both agents of this record's lens-3f pair demonstrated that inverting the
  // range to `HEAD..{integration}` leaves this test green — the worktree branch
  // and the integration branch point at the same commit here, so both
  // directions are empty ranges. AC2 below is the test that actually pins
  // direction; an earlier version of this comment claimed the two were
  // symmetric, which was wrong.
  const main = gitRepoWithCommit();
  const branch = currentBranch(main);
  commitIntegrationBranchPolicy(main, branch);
  commitMaterializeFile(main, MATERIALIZE_RUN_ID);
  const wt = linkedWorktreeOf(main); // branches off main's CURRENT HEAD, which already includes the materialize commit
  const runDir = runDirForId(MATERIALIZE_RUN_ID);
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDir), false,
    'a materialize commit inherited from the integration branch must not arm the gate — against the unbounded implementation this returns true, which is the bug');
});

test('hasMaterializeCommit: AC2 — regression guard: a worktree carrying its OWN unmerged materialize commit still arms the gate (#991)', () => {
  // The materialize commit lands on the WORKTREE's own branch, strictly after
  // it branches off `main` — inside `{integration}..HEAD`, never merged back.
  // This is the opposite direction from AC1 and is what must stay true.
  const main = gitRepoWithCommit();
  const branch = currentBranch(main);
  commitIntegrationBranchPolicy(main, branch);
  const wt = linkedWorktreeOf(main);
  commitMaterializeFile(wt, MATERIALIZE_RUN_ID);
  const runDir = runDirForId(MATERIALIZE_RUN_ID);
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDir), true,
    'a materialize commit unique to this worktree (record #991\'s original fix) must still arm the gate');
});

test('hasMaterializeCommit: AC3 — an unresolvable integration branch falls back to the unbounded walk, keeping the gate armed', () => {
  // No policy.yml (no integration-branch key) and no origin remote (no
  // origin/HEAD) — resolveIntegrationBranch's two sources both come up empty,
  // so it returns null. Reuses AC2's own-commit setup so the only variable is
  // whether an integration branch resolves.
  //
  // #1674's AC3 originally specified `false` here, reading "fail open" as
  // "never a false denial". That is the wrong direction for THIS function:
  // `false` means the IL-131 gate is not armed, and the gate is a protection,
  // not an alarm. Returning `false` disabled it for every repo without a
  // resolvable integration branch — every no-remote / `local-merge` project —
  // and turned 20 pre-existing gate tests red, which is what surfaced it.
  // The unbounded fallback is exactly the pre-#1674 behavior, so it is
  // strictly non-regressive, and it forfeits nothing #1674 set out to fix:
  // the false positive #1674 targets needs a materialize commit merged INTO
  // an integration branch, which cannot exist when none does.
  const { wt } = mainAndWorktree(); // no policy.yml committed
  commitMaterializeFile(wt, MATERIALIZE_RUN_ID);
  const runDir = runDirForId(MATERIALIZE_RUN_ID);
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDir), true,
    'with no integration branch to bound against, the check must fall back to the unbounded walk and stay armed — never silently disable IL-131');
});

test('hasMaterializeCommit: the unresolvable-integration fallback still RUNS the pathspec check, rather than arming unconditionally', () => {
  // The review's lens-3f pair proved AC3 above could not tell the intended
  // fallback (re-run the same git log unbounded) from a degenerate one
  // (`if (!integration) return true`) — injecting the degenerate form left all
  // three AC tests green, and only the separate bookkeeping-stamps-gate suite
  // caught it. This is the missing half: same unresolvable-integration repo,
  // but NO materialize commit anywhere. An unconditional arm returns true here;
  // a real pathspec check returns false.
  const { wt } = mainAndWorktree(); // no policy.yml, no origin -> integration unresolvable
  const runDir = runDirForId(MATERIALIZE_RUN_ID); // nothing ever committed for it
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDir), false,
    'the fallback must still be a real pathspec query — arming unconditionally would deny every covered call in any no-origin repo');
});

test('hasMaterializeCommit: a resolvable-but-nonexistent integration-branch policy value falls back instead of disarming the gate', () => {
  // `policy.readIntegrationBranch` returns the raw `integration-branch:` value
  // with no ref-existence check, so a stale/renamed/mistyped key yields a
  // truthy name for which `git log {bogus}..HEAD` exits 128. Before this
  // guard, the blanket `if (failure) return false` collapsed that into "gate
  // not armed" — disarming IL-131 on a config typo. Found by both agents of
  // the review's lens-3c pair.
  const { wt } = mainAndWorktree();
  // The policy file must live in the WORKTREE, not the main checkout:
  // hasMaterializeCommit is called with the worktree root, linkedWorktreeOf
  // places that outside the main checkout, and readIntegrationBranch walks up
  // from the path it is given. Writing it to `main` instead made this test
  // pass for the wrong reason — integration resolved `null` (the AC3 path)
  // rather than the bogus name — which a mutation probe caught.
  fs.mkdirSync(path.join(wt, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.claude-tweaks', 'policy.yml'), 'integration-branch: no-such-branch-here\n');
  commitMaterializeFile(wt, MATERIALIZE_RUN_ID);
  const runDir = runDirForId(MATERIALIZE_RUN_ID);
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDir), true,
    'a bad integration-branch value must fall back to the unbounded walk, not silently disarm the gate');
});

// --- hasMaterializeCommit's third resolution source (#1688) ---
//
// #1674's own AC3 fixture (no policy.yml, no origin remote) is reused below,
// but with the materialize commit placed on `main` BEFORE the worktree
// branches off it -- AC1's inherited-history shape, not AC3's own-commit
// shape -- to reproduce #1688's exact reported bug: a no-remote repo still
// has a real local integration branch, merely an unresolvable one, so the
// pre-#1688 unbounded fallback armed the gate against history the worktree
// never made.
//
// `gitRepoOnLocalMain` (tests/helpers/pre-tool-use.js) renames the branch
// explicitly to 'main' rather than trusting the host's
// `init.defaultBranch` (this machine's own default is 'master') -- the probe
// itself tries both 'main' and 'master', but the test must be deterministic
// regardless of which default a given machine or CI runner ships.
test('hasMaterializeCommit: #1688 AC1 — a no-remote repo\'s inherited materialize commit is NOT armed once a local main/master probe can bound the range', () => {
  const main = gitRepoOnLocalMain();
  commitMaterializeFile(main, MATERIALIZE_RUN_ID); // lands on `main` itself -- inherited, not the worktree's own
  const wt = linkedWorktreeOf(main); // branches off main's HEAD, which already includes the materialize commit
  const runDir = runDirForId(MATERIALIZE_RUN_ID);
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDir), false,
    'a no-remote repo\'s inherited materialize commit must not arm the gate once the local main/master probe resolves a bound — #1688');
});

test('hasMaterializeCommit: #1688 AC2 regression guard — the local default-branch probe still arms the gate for the worktree\'s own unmerged commit', () => {
  const { wt } = mainAndWorktree({ localMain: true });
  commitMaterializeFile(wt, MATERIALIZE_RUN_ID); // on the worktree's own branch, never merged into main
  const runDir = runDirForId(MATERIALIZE_RUN_ID);
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDir), true,
    'the local default-branch probe must not disarm the gate for a worktree\'s own genuinely-unmerged materialize commit');
});

// --- failure postures, captured before #3974 changed the pathspec list (AC9) ---

test('AC9.3 hasMaterializeCommit returns false when git cannot run', () => {
  const runDir = runDirForId(MATERIALIZE_RUN_ID);
  const missing = path.join(scratchDir('ct-e1-nogit-'), 'does-not-exist');
  assert.strictEqual(pre.hasMaterializeCommit(missing, runDir), false, 'a cwd git cannot spawn in reads as not materialized');
  const notARepo = fs.realpathSync(scratchDir('ct-e1-norepo-'));
  assert.strictEqual(pre.hasMaterializeCommit(notARepo, runDir), false, 'git exiting 128 outside a repo reads as not materialized');
});

test('AC9.3 getMaterializedRecordNumbers returns [] on an unreadable run dir', () => {
  const root = fs.realpathSync(scratchDir('ct-e1-nums-'));
  const runDir = runDirForId(MATERIALIZE_RUN_ID);
  assert.deepStrictEqual(pre.getMaterializedRecordNumbers(path.join(root, 'does-not-exist'), runDir), []);
  // The run dir path is a regular file: every readdir under it fails with ENOTDIR.
  const pipelines = path.join(root, '.claude-tweaks', 'pipelines');
  fs.mkdirSync(pipelines, { recursive: true });
  fs.writeFileSync(path.join(pipelines, MATERIALIZE_RUN_ID), 'not a dir\n');
  assert.deepStrictEqual(pre.getMaterializedRecordNumbers(root, runDir), []);
});

test('getMaterializedRecordNumbers walks only real spec-* directories: a spec-* symlink is skipped', { skip: process.platform === 'win32' && 'directory symlinks need privileges on Windows' }, () => {
  const root = fs.realpathSync(scratchDir('ct-e1-nums-'));
  const base = path.join(root, '.claude-tweaks', 'pipelines', MATERIALIZE_RUN_ID);
  fs.mkdirSync(path.join(base, 'spec-3', 'work'), { recursive: true });
  fs.writeFileSync(path.join(base, 'spec-3', 'work', '3-spec.md'), 'spec\n');
  const elsewhere = scratchDir('ct-e1-symtarget-');
  fs.mkdirSync(path.join(elsewhere, 'work'));
  fs.writeFileSync(path.join(elsewhere, 'work', '9-spec.md'), 'spec\n');
  fs.symlinkSync(elsewhere, path.join(base, 'spec-9'), 'dir');
  assert.deepStrictEqual(pre.getMaterializedRecordNumbers(root, runDirForId(MATERIALIZE_RUN_ID)), [3]);
});

// --- archived spec headers count as materialized (#3974) ---
//
// After wrap-up a run's header moves from `.claude-tweaks/pipelines/{id}/...` to
// `.claude-tweaks/pipelines/archive/{id}/...` (same layout beneath). The pathspec
// list grows to cover both; the `{integration}..HEAD` bound (#1674) does not
// change, so an archived header inherited from the integration branch still
// cannot arm the gate for another run (AC4(b)).

const OTHER_RUN_ID = '2026-08-29T130000-spec-3974';
const liveHeaderRel = (id, tail) => `.claude-tweaks/pipelines/${id}/${tail}`;
const archivedHeaderRel = (id, tail) => `.claude-tweaks/pipelines/archive/${id}/${tail}`;

// Writes and commits one header file at a repo-relative POSIX path.
function commitHeaderAt(repo, rel, message = 'materialize') {
  const full = path.join(repo, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, 'spec\n');
  execFileSync('git', ['-C', repo, 'add', '-f', rel]);
  execFileSync('git', ['-C', repo, 'commit', '-m', message, '-q']);
}

// `git mv` of a tracked header, then a commit: wrap-up's live -> archived move.
function commitHeaderMove(repo, fromRel, toRel) {
  fs.mkdirSync(path.dirname(path.join(repo, ...toRel.split('/'))), { recursive: true });
  execFileSync('git', ['-C', repo, 'mv', fromRel, toRel]);
  execFileSync('git', ['-C', repo, 'commit', '-m', 'archive run', '-q']);
}

test('AC1.1 hasMaterializeCommit: a commit touching only the archived flat header counts', () => {
  const { wt } = mainAndWorktree({ localMain: true });
  commitHeaderAt(wt, archivedHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'));
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDirForId(MATERIALIZE_RUN_ID)), true,
    'a header committed only at the archived flat path must read as materialized');
});

test('AC2.1 hasMaterializeCommit: a commit touching only archive/{id}/spec-{N}/work/{N}-spec.md counts, for the parent and the per-spec run dir', () => {
  const { wt } = mainAndWorktree({ localMain: true });
  commitHeaderAt(wt, archivedHeaderRel(MATERIALIZE_RUN_ID, 'spec-4/work/4-spec.md'));
  const parent = runDirForId(MATERIALIZE_RUN_ID);
  assert.strictEqual(pre.hasMaterializeCommit(wt, parent), true, 'the parent run dir reads the archived spec-* header');
  assert.strictEqual(pre.hasMaterializeCommit(wt, path.join(parent, 'spec-4')), true, 'the per-spec run dir reads its own archived header');
  assert.strictEqual(pre.hasMaterializeCommit(wt, path.join(parent, 'spec-5')), false, 'a sibling spec\'s archived header does not arm spec-5');
});

test('AC3.1 hasMaterializeCommit: branch whose last commit git-mv\'d the header live -> archived', () => {
  // The live materialize commit is inherited from main; the worktree's one own
  // commit is the move, so it is the only commit in `{integration}..HEAD`.
  // This fixture alone does not prove the archived pathspecs: a `git mv` commit
  // deletes the live path, so it already matches through the live pathspec's
  // delete side. The archived-only variants (AC1.1, AC2.1) carry that proof.
  const main = gitRepoOnLocalMain();
  commitHeaderAt(main, liveHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'));
  const wt = linkedWorktreeOf(main);
  commitHeaderMove(wt, liveHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'), archivedHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'));
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDirForId(MATERIALIZE_RUN_ID)), true,
    'a branch whose last commit archives the header must still read as materialized');
});

test('AC4.1 (a) never-materialized run returns false', () => {
  const { wt } = mainAndWorktree({ localMain: true });
  commitHeaderAt(wt, 'src/unrelated.txt', 'unrelated work'); // a non-empty range that touches neither header path
  assert.strictEqual(pre.hasMaterializeCommit(wt, runDirForId(MATERIALIZE_RUN_ID)), false,
    'no commit at the live or the archived path: not materialized');
});

test('AC4.2 (b) run A\'s archived header reachable from the integration branch does not arm run B', () => {
  const { main, wt: wtA } = mainAndWorktree({ localMain: true });
  commitHeaderAt(wtA, liveHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'));
  commitHeaderMove(wtA, liveHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'), archivedHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'));
  execFileSync('git', ['-C', main, 'merge', '--no-ff', currentBranch(wtA), '-m', 'Merge run A', '-q']);
  const wtB = linkedWorktreeOf(main); // cut from main after run A merged: both of A's commits are inherited
  commitHeaderAt(wtB, 'src/b-work.txt', 'run B work'); // run B has its own, unrelated commits in range
  assert.strictEqual(pre.hasMaterializeCommit(wtB, runDirForId(MATERIALIZE_RUN_ID)), false,
    'run A\'s inherited live and archived header commits are outside run B\'s {integration}..HEAD range');
  assert.strictEqual(pre.hasMaterializeCommit(wtB, runDirForId(OTHER_RUN_ID)), false,
    'run B never materialized: run A\'s archived header must not arm it');
});

test('AC4.3 (c) run A\'s own branch with materialize + move commits returns true', () => {
  const { wt: wtA } = mainAndWorktree({ localMain: true });
  commitHeaderAt(wtA, liveHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'));
  commitHeaderMove(wtA, liveHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'), archivedHeaderRel(MATERIALIZE_RUN_ID, 'work/1-spec.md'));
  assert.strictEqual(pre.hasMaterializeCommit(wtA, runDirForId(MATERIALIZE_RUN_ID)), true,
    'run A\'s own unmerged materialize and move commits are inside its range');
});

// getMaterializedRecordNumbers reads the worktree filesystem, not git.
function writeHeaderFile(root, rel) {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, 'spec\n');
}

test('AC1.1 getMaterializedRecordNumbers reads archived-only headers (flat and spec-{N})', () => {
  const root = fs.realpathSync(scratchDir('ct-e1-nums-'));
  writeHeaderFile(root, archivedHeaderRel(MATERIALIZE_RUN_ID, 'work/5-spec.md'));
  writeHeaderFile(root, archivedHeaderRel(MATERIALIZE_RUN_ID, 'spec-7/work/7-spec.md'));
  const nums = pre.getMaterializedRecordNumbers(root, runDirForId(MATERIALIZE_RUN_ID));
  assert.deepStrictEqual([...nums].sort((a, b) => a - b), [5, 7]);
});

test('AC1.1 getMaterializedRecordNumbers merges a run\'s live and archived headers by record, counting a duplicate once', () => {
  const root = fs.realpathSync(scratchDir('ct-e1-nums-'));
  writeHeaderFile(root, liveHeaderRel(MATERIALIZE_RUN_ID, 'work/5-spec.md'));
  writeHeaderFile(root, archivedHeaderRel(MATERIALIZE_RUN_ID, 'work/5-spec.md')); // stale or mid-move copy
  writeHeaderFile(root, archivedHeaderRel(MATERIALIZE_RUN_ID, 'spec-6/work/6-spec.md'));
  writeHeaderFile(root, archivedHeaderRel(OTHER_RUN_ID, 'work/9-spec.md')); // another run's archive is not read
  const nums = pre.getMaterializedRecordNumbers(root, runDirForId(MATERIALIZE_RUN_ID));
  assert.deepStrictEqual([...nums].sort((a, b) => a - b), [5, 6]);
});

test('resolveRunPinnedIntegrationModel: exported for reuse by the phase-boundary precondition check (#2472)', () => {
  const repo = gitRepoWithCommit();
  const runDir = runDirForId('2026-09-17T000000-spec-2472');
  assert.strictEqual(typeof pre.resolveRunPinnedIntegrationModel, 'function');
  // No policy.yml, no remote configured -> detectIntegrationModel falls back
  // to local-merge (no forge to be pr-first against).
  assert.strictEqual(pre.resolveRunPinnedIntegrationModel(repo, runDir), 'local-merge');
});

// --- #4578: timeout + degrade parameters on resolveRunPinnedIntegrationModel ---

test('resolveRunPinnedIntegrationModel forwards opts.timeoutMs to forge detection (#4578 AC8.1, AC13.1)', { skip: STUB_SKIP }, () => {
  const repo = unpinnedRepoWithOrigin();
  const runDir = runDirForId('2026-10-31T000000-spec-4578');
  const gh = fakeGh({ first: 'hang' });
  const seen = [];
  try {
    // The stub's PATH is on the live process.env; the timeout key is left out so detection's ladder falls to its default.
    const env = { ...process.env };
    delete env[GH_TIMEOUT_ENV];
    const result = pre.resolveRunPinnedIntegrationModel(repo, runDir, { timeoutMs: 1000, onDegrade: (d) => seen.push(d), env });
    assert.strictEqual(result, 'local-merge');
    assert.strictEqual(gh.count(), 2);
    // The recorded timeoutMs proves which bound reached detection (no wall-clock assertion).
    assert.deepStrictEqual(seen, [{ reason: 'timeout', timeoutMs: 1000, attempts: 2 }]);
  } finally {
    gh.restore();
  }
});

const GATE_CALL_SHAPE = /resolveRunPinnedIntegrationModel\(mainRoot,\s*ctx\.runDir,\s*\{\s*timeoutMs:\s*HOOK_FORGE_PROBE_TIMEOUT_MS,\s*degradeMemoTtlMs:\s*FORGE_DEGRADE_MEMO_TTL_MS,\s*onDegrade,\s*env:\s*ctx\.env,\s*homeDir:\s*ctx\.homeDir\s*\}\)/;

test('the PreToolUse gate passes HOOK_FORGE_PROBE_TIMEOUT_MS within the 15 s hook budget (#4578 AC8.1, AC12.1, AC12.2)', () => {
  const { HOOK_FORGE_PROBE_TIMEOUT_MS, GIT_REMOTE_PROBE_TIMEOUT_MS, FORGE_PROBE_ATTEMPTS } = require('../plugin/bin/lib/policy-schema');
  assert.strictEqual(HOOK_FORGE_PROBE_TIMEOUT_MS, 5000);
  assert.ok(GIT_REMOTE_PROBE_TIMEOUT_MS + FORGE_PROBE_ATTEMPTS * HOOK_FORGE_PROBE_TIMEOUT_MS <= 15000,
    'git probe + all gh attempts must fit the 15 s hook budget');
  // Scan LIVE code only: comments and literals are blanked, so a commented-out or quoted copy of the
  // call shape cannot satisfy the match, and the verdict is taken on the same text the matcher reads.
  const raw = readText(path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'hooks', 'pre-tool-use.js'));
  const code = stripComments(raw, { literals: 'blank' });
  const verdict = stripperVerdict(raw, code);
  assert.strictEqual(verdict, 'ok', STRIPPER_VERDICT_MESSAGES[verdict]);
  assert.match(
    code,
    GATE_CALL_SHAPE,
    'the gate must bound its forge probe with the hook constant and report degrades (Decision Q3, Q5)',
  );
});

test('the gate call-shape matcher sees live code only (#4578 go-red self-test)', () => {
  const live = 'x = o ? o(m, { onDegrade }) : resolveRunPinnedIntegrationModel(mainRoot, ctx.runDir, { timeoutMs: HOOK_FORGE_PROBE_TIMEOUT_MS, degradeMemoTtlMs: FORGE_DEGRADE_MEMO_TTL_MS, onDegrade, env: ctx.env, homeDir: ctx.homeDir });';
  const scan = (src) => GATE_CALL_SHAPE.test(stripComments(src, { literals: 'blank' }));
  assert.strictEqual(scan(live), true);
  // The same text only in a line comment, a block comment, or a string: the live call is gone.
  assert.strictEqual(scan(`// ${live}\nx = resolveRunPinnedIntegrationModel(mainRoot, ctx.runDir);`), false);
  assert.strictEqual(scan(`/* ${live} */\nx = resolveRunPinnedIntegrationModel(mainRoot, ctx.runDir);`), false);
  assert.strictEqual(scan(`x = '${live}'; y = resolveRunPinnedIntegrationModel(mainRoot, ctx.runDir);`), false);
  // A changed live call shape (no timeoutMs) is not matched even with a comment holding the old one after it.
  assert.strictEqual(scan(`x = resolveRunPinnedIntegrationModel(mainRoot, ctx.runDir, { onDegrade }); // ${live}`), false);
  // The scan still sees the live call after a literal holding a comment opener.
  assert.strictEqual(scan(`s = '/*'; ${live}`), true);
  // A mis-parse is an offender, not a clean scan: a regex after ")" blanks the live call into a string.
  const misparsed = `if (b) /'/.test(b); const c = 'x'; ${live}`;
  assert.strictEqual(stripperVerdict(misparsed, stripComments(misparsed, { literals: 'blank' })), 'misparsed');
});

test('resolveRunPinnedIntegrationModel forwards opts.onDegrade to forge detection (#4578 Q5, AC15.1)', { skip: STUB_SKIP }, () => {
  const repo = unpinnedRepoWithOrigin();
  const runDir = runDirForId('2026-10-31T000000-spec-4578');
  const gh = fakeGh({ first: 'hang' });
  const seen = [];
  try {
    const env = { ...process.env };
    delete env[GH_TIMEOUT_ENV];
    const result = pre.resolveRunPinnedIntegrationModel(repo, runDir, { timeoutMs: 1000, onDegrade: (d) => seen.push(d), env });
    assert.strictEqual(result, 'local-merge');
    assert.deepStrictEqual(seen, [{ reason: 'timeout', timeoutMs: 1000, attempts: 2 }]);
  } finally {
    gh.restore();
  }
});

test('resolveRunPinnedIntegrationModel: a pinned model returns before detection — no gh spawn, onDegrade never called (#4578 Q5)', { skip: STUB_SKIP }, () => {
  const repo = unpinnedRepoWithOrigin();
  fs.mkdirSync(path.join(repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude-tweaks', 'policy.yml'), 'integration-model: local-merge\n');
  const runDir = runDirForId('2026-10-31T000000-spec-4578');
  const gh = fakeGh({ first: 'hang' });
  const seen = [];
  try {
    const result = pre.resolveRunPinnedIntegrationModel(repo, runDir, { timeoutMs: 1000, onDegrade: (d) => seen.push(d) });
    assert.strictEqual(result, 'local-merge');
    assert.strictEqual(gh.count(), 0);
    assert.deepStrictEqual(seen, []);
  } finally {
    gh.restore();
  }
});

// #1967: git-stash worktree-hazard warn — the stash stack is repository-wide,
// shared by every linked worktree of the same main checkout, so a bare
// `git stash`/`git stash pop` from a linked worktree can push onto or pop a
// SIBLING worktree's stash entry (the #1864 review call did exactly this).
// Warn only, never deny, and needs no active pipeline run — runDir/runState
// are both null in every case below.
test('#1967: bare `git stash` from a linked worktree emits the warning line', () => {
  const { wt } = mainAndWorktree();
  const out = pre.run({ env: BASE_ENV, input: bashInput('git stash', wt), runDir: null, runState: null, cwd: wt });
  assert.ok(!(out.json && out.json.hookSpecificOutput), 'must warn, never deny');
  assert.match(out.json.systemMessage, /git stash is repository-wide/);
  assert.match(out.json.systemMessage, /SIBLING worktree/);
});

test('#1967: `git stash pop` from a linked worktree emits the warning line', () => {
  const { wt } = mainAndWorktree();
  const out = pre.run({ env: BASE_ENV, input: bashInput('git stash pop', wt), runDir: null, runState: null, cwd: wt });
  assert.match(out.json.systemMessage, /git stash is repository-wide/);
});

test('#1967: `git stash` from the main checkout (not a linked worktree) is silent', () => {
  const { main } = mainAndWorktree();
  const out = pre.run({ env: BASE_ENV, input: bashInput('git stash', main), runDir: null, runState: null, cwd: main });
  assert.deepStrictEqual(out, {});
});

test('#1967: read-only `git stash list`/`git stash show` from a linked worktree is silent', () => {
  const { wt } = mainAndWorktree();
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: bashInput('git stash list', wt), runDir: null, runState: null, cwd: wt }), {});
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: bashInput('git stash show', wt), runDir: null, runState: null, cwd: wt }), {});
});

test('#1967: an unrelated git command from a linked worktree is silent', () => {
  const { wt } = mainAndWorktree();
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: bashInput('git status', wt), runDir: null, runState: null, cwd: wt }), {});
});

// #2065: the guard widened to every explicit stack-mutating spelling, not
// just bare `stash`/`stash pop` — `stash push` (with or without `-u`/`-m`),
// the flag-first bare forms, and `stash save` all push onto the same
// repository-wide stack the bare form does.
test('#2065: `git stash push -m "wip"` and `git stash push -u` from a linked worktree emit the same warning bare `git stash` produces', () => {
  const { wt } = mainAndWorktree();
  const bare = pre.run({ env: BASE_ENV, input: bashInput('git stash', wt), runDir: null, runState: null, cwd: wt });
  const pushM = pre.run({ env: BASE_ENV, input: bashInput('git stash push -m "wip"', wt), runDir: null, runState: null, cwd: wt });
  const pushU = pre.run({ env: BASE_ENV, input: bashInput('git stash push -u', wt), runDir: null, runState: null, cwd: wt });
  assert.strictEqual(pushM.json.systemMessage, bare.json.systemMessage);
  assert.strictEqual(pushU.json.systemMessage, bare.json.systemMessage);
});

test('#2065: `git stash -u`, `git stash -m "wip"`, and `git stash save wip` from a linked worktree also warn', () => {
  const { wt } = mainAndWorktree();
  for (const cmd of ['git stash -u', 'git stash -m "wip"', 'git stash save wip']) {
    const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, wt), runDir: null, runState: null, cwd: wt });
    assert.match(out.json.systemMessage, /git stash is repository-wide/, `expected a warning for: ${cmd}`);
  }
});

// #4559: `drop` and `clear` destroy stack entries — a sibling worktree's
// in-flight WIP stash included — and `branch` drops the entry it applies,
// while `store` and `import` write onto the stack; all of them warn like
// push/pop. Only the subcommands that leave the stack alone stay silent.
// These are command strings fed to the hook — nothing here runs git stash.
const STASH_SHA = 'a'.repeat(40);
test('AC7.1/AC7.3: `git stash drop`, `drop stash@{0}`, `clear`, `branch`, `store`, `import`, and a compound `git status && git stash drop` from a linked worktree warn', () => {
  const { wt } = mainAndWorktree();
  const cmds = [
    'git stash drop', 'git stash drop stash@{0}', 'git stash clear', 'git status && git stash drop',
    'git stash branch fix-wip', `git stash store -m x ${STASH_SHA}`, `git stash import ${STASH_SHA}`,
  ];
  for (const cmd of cmds) {
    const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, wt), runDir: null, runState: null, cwd: wt });
    assert.match(out.json.systemMessage, /git stash is repository-wide/, `expected a warning for: ${cmd}`);
    assert.notStrictEqual(out.json.hookSpecificOutput?.permissionDecision, 'deny', `must warn, never deny: ${cmd}`);
  }
});

test('#4559: the stash warning names the stash-guard recovery `git stash store` as the one intended exception', () => {
  const { wt } = mainAndWorktree();
  const out = pre.run({ env: BASE_ENV, input: bashInput(`git stash store -m "On main: autostash" ${STASH_SHA}`, wt), runDir: null, runState: null, cwd: wt });
  assert.match(out.json.systemMessage, /Exception: putting back a stash entry that `stash-guard\.js` reported lost/);
  assert.match(out.json.systemMessage, /git stash store -m "<subject>" <sha>/);
});

test('AC7.2: `git stash list`, `show` and `apply` from a linked worktree stay silent', () => {
  const { wt } = mainAndWorktree();
  for (const cmd of ['git stash list', 'git stash show', 'git stash apply']) {
    assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: bashInput(cmd, wt), runDir: null, runState: null, cwd: wt }), {}, `expected silence for: ${cmd}`);
  }
});

test('#4559: `git stash drop` from the main checkout is silent', () => {
  const { main } = mainAndWorktree();
  const out = pre.run({ env: BASE_ENV, input: bashInput('git stash drop', main), runDir: null, runState: null, cwd: main });
  assert.deepStrictEqual(out, {});
});

// #4548: killing a process by image or name matches every process of that name on the
// machine, sibling sessions' dev servers included. The warning is run- and
// location-independent, so every fixture runs in a plain temp dir (no git repo, no
// policy file — which also keeps checkPowershellOpaqueCommand's deny out of the way).
const killDir = scratchDir('ct-4548-');
const runKill = (cmd) => pre.run({ env: BASE_ENV, input: bashInput(cmd, killDir), runDir: null, runState: null, cwd: killDir });
const assertKillWarning = (out) => {
  assert.ok(out.json, 'expected a hook response');
  assert.match(out.json.systemMessage, /by image or name/);
  assert.match(out.json.systemMessage, /-sTCP:LISTEN/);
  assert.ok(!(out.json.hookSpecificOutput && out.json.hookSpecificOutput.permissionDecision), 'a warning must not decide permission');
};
const silentKill = (out) => !out.json || (!out.json.systemMessage && !out.json.hookSpecificOutput);

for (const cmd of [
  'pkill node', 'killall node', 'taskkill /F /IM node.exe', 'taskkill /im node.exe /f',
  'Stop-Process -Name node', 'kill $(pgrep node)', 'pgrep -f x | xargs kill',
  'taskkill /FI "IMAGENAME eq node.exe"', 'taskkill /FI "WINDOWTITLE eq dev*"',
  'Get-Process node | Stop-Process', 'TASKKILL /IM node.exe',
  'powershell -Command "Stop-Process -Name node"', 'powershell -c "Stop-Process -Name node"',
  'pwsh -Command "Get-Process node | Stop-Process"', 'pwsh -c "Stop-Process -Name node"',
  'cmd /c taskkill /IM node.exe', "sh -c 'pkill node'", 'bash -c "killall node"',
]) {
  test(`#4548: \`${cmd}\` warns about killing by image or name`, () => {
    assertKillWarning(runKill(cmd));
  });
}

test('#4548: a compound command with several name kills warns once', () => {
  const out = runKill('npm run dev & sleep 1; pkill -f vite; killall node');
  assertKillWarning(out);
  assert.strictEqual(out.json.systemMessage.split('by image or name').length - 1, 1);
});

for (const cmd of [
  'kill 12345', 'taskkill /PID 12345 /T /F', 'kill -- -12345', 'taskkill /FI "PID eq 123"',
  'lsof -nP -iTCP:3000 -sTCP:LISTEN -t | xargs kill',
]) {
  test(`#4548: \`${cmd}\` is PID-scoped and stays silent`, () => {
    const out = runKill(cmd);
    assert.ok(silentKill(out), `expected no warning for: ${cmd}, got ${JSON.stringify(out)}`);
  });
}

// #3225: checkDispatchConfigGate — a dispatched run (record-worktree
// --dispatch) bound to a REAL linked worktree denies git writes there until
// /claude-tweaks:flow Step 3 writes {runDir}/config.yml. Every fixture hands
// the gate its run via ctx.ownedRun ONLY (runDir null or an unrelated
// sibling): #3225's premise probe measured the session-agnostic ctx.runDir
// resolving an unrelated sibling run from inside a bound worktree.
const DISPATCH_SID = 'sess-3225';
const DISPATCH_CAUSE = /`\/claude-tweaks:flow` Step 3 \(Manifesto\) has not written config\.yml/;
function dispatchedRun(wt, { marked = true, config = false, status = 'active', sessionId = DISPATCH_SID, rawState } = {}) {
  const project = tmpProject();
  const run = path.join(project, '.claude-tweaks', 'pipelines', '2026-10-16T190603-record-3225');
  fs.mkdirSync(run, { recursive: true });
  const state = { status, worktree: wt, sessionId, ...(marked ? { dispatched: true } : {}) };
  fs.writeFileSync(path.join(run, 'run-state.json'), rawState !== undefined ? rawState : JSON.stringify(state));
  if (config) fs.writeFileSync(path.join(run, 'config.yml'), 'mode: auto\n');
  return run;
}
const dispatchInput = (cwd, command = 'git commit -m "Materialize #3225 spec"') => ({ ...bashInput(command, cwd), session_id: DISPATCH_SID });
const dispatchCtx = (run, cwd, input, extra = {}) => ({
  env: BASE_ENV, input, runDir: null, runState: null, ownedRun: { dir: run, attribution: 'session' }, cwd, ...extra,
});
const isDeny = (out) => Boolean(out && out.json && out.json.hookSpecificOutput
  && out.json.hookSpecificOutput.permissionDecision === 'deny');

test('#3225 dispatch config gate: dispatched run, no config.yml, git write in the bound worktree -> deny naming cause and remedy', () => {
  const { wt } = mainAndWorktree();
  const run = dispatchedRun(wt);
  for (const command of ['git commit -m "Materialize #3225 spec"', 'git commit --amend --no-edit', `git -C ${shellQuote(wt)} push origin HEAD`]) {
    const out = pre.run(dispatchCtx(run, wt, dispatchInput(wt, command)));
    assert.ok(isDeny(out), `expected a deny for: ${command}`);
    const reason = out.json.hookSpecificOutput.permissionDecisionReason;
    assert.match(reason, DISPATCH_CAUSE);
    assert.match(reason, /Skill tool/);
    assert.match(reason, /retry this same command unchanged/);
    assert.match(reason, /does not clear this deny/);
    assert.match(reason, /does not count toward any re-stamp\/retry budget/);
    assert.match(reason, /already running \/claude-tweaks:flow, run its Step 3/);
    assert.ok(reason.includes(path.join(run, 'config.yml')), 'reason names the missing config.yml path');
  }
});

test('#3225 dispatch config gate: config.yml exists -> allow', () => {
  const { wt } = mainAndWorktree();
  const run = dispatchedRun(wt, { config: true });
  assert.deepStrictEqual(pre.run(dispatchCtx(run, wt, dispatchInput(wt))), {});
});

test('#3225 dispatch config gate: run-state.json has no dispatched marker -> allow (standalone /build record-mode run)', () => {
  const { wt } = mainAndWorktree();
  const run = dispatchedRun(wt, { marked: false });
  assert.deepStrictEqual(pre.run(dispatchCtx(run, wt, dispatchInput(wt))), {});
});

test('#3225 dispatch config gate: clean run -> allow', () => {
  const { wt } = mainAndWorktree();
  const run = dispatchedRun(wt, { status: 'clean' });
  assert.deepStrictEqual(pre.run(dispatchCtx(run, wt, dispatchInput(wt))), {});
});

test('#3225 dispatch config gate: caller outside any linked worktree (main checkout) -> allow', () => {
  const { main, wt } = mainAndWorktree();
  const run = dispatchedRun(wt);
  assert.deepStrictEqual(pre.run(dispatchCtx(run, main, dispatchInput(main))), {});

  const boundToMain = dispatchedRun(main);
  assert.deepStrictEqual(pre.run(dispatchCtx(boundToMain, main, dispatchInput(main))), {},
    'a run bound to the main checkout itself is outside any linked worktree -> no-op');
});

test('#3225 dispatch config gate: unreadable or malformed run-state.json -> fail open (no deny, no throw)', () => {
  const { wt } = mainAndWorktree();
  const malformed = dispatchedRun(wt, { rawState: '{"dispatched": true, not json' });
  assert.deepStrictEqual(pre.run(dispatchCtx(malformed, wt, dispatchInput(wt))), {});
  const unreadable = dispatchedRun(wt);
  fs.rmSync(path.join(unreadable, 'run-state.json'));
  fs.mkdirSync(path.join(unreadable, 'run-state.json')); // a directory: readFileSync throws EISDIR
  assert.deepStrictEqual(pre.run(dispatchCtx(unreadable, wt, dispatchInput(wt))), {});
});

test('#3225 dispatch config gate: keys on ctx.ownedRun, not ctx.runDir — an unrelated sibling run in ctx.runDir does not disarm it', () => {
  const { wt } = mainAndWorktree();
  const run = dispatchedRun(wt);
  const sibling = path.join(tmpProject(), '.claude-tweaks', 'pipelines', '2026-10-16T191151-record-3028');
  fs.mkdirSync(sibling, { recursive: true });
  fs.writeFileSync(path.join(sibling, 'decisions.md'), '');
  const out = pre.run(dispatchCtx(run, wt, dispatchInput(wt), { runDir: sibling, runState: null }));
  assert.ok(isDeny(out));
  assert.match(out.json.hookSpecificOutput.permissionDecisionReason, DISPATCH_CAUSE);
});

test('#3225 dispatch config gate: git write targeting an unrelated repo from inside the bound worktree -> allow', () => {
  const { wt } = mainAndWorktree();
  const other = gitRepoWithCommit();
  const run = dispatchedRun(wt);
  const out = pre.run(dispatchCtx(run, wt, dispatchInput(wt, `git -C ${shellQuote(other)} commit --allow-empty -m x`)));
  assert.ok(!isDeny(out), 'a foreign-repo target is not this run\'s work');
});

test('#3225 dispatch config gate: caller in a different linked worktree than the binding -> allow (classifyOwnership foreign)', () => {
  const { main, wt } = mainAndWorktree();
  const otherWt = linkedWorktreeOf(main);
  const run = dispatchedRun(wt);
  assert.deepStrictEqual(pre.run(dispatchCtx(run, otherWt, dispatchInput(otherWt))), {});
});

test('#3225 dispatch config gate: non-write Bash (git status) and file tools are out of scope -> allow', () => {
  const { wt } = mainAndWorktree();
  const run = dispatchedRun(wt);
  assert.deepStrictEqual(pre.run(dispatchCtx(run, wt, dispatchInput(wt, 'git status'))), {});
  const edit = { tool_name: 'Edit', tool_input: { file_path: path.join(wt, 'x.js'), old_string: 'a', new_string: 'b' }, cwd: wt, session_id: DISPATCH_SID };
  assert.ok(!isDeny(pre.run(dispatchCtx(run, wt, edit))));
});

test('#3225 ordering fixture: documented order (Step 3 writes config.yml, then Step 4 materialize commit) is never denied', () => {
  const { wt } = mainAndWorktree();
  const run = dispatchedRun(wt);
  fs.writeFileSync(path.join(run, 'config.yml'), 'mode: auto\n'); // Step 3 Manifesto
  const rel = path.join('.claude-tweaks', 'pipelines', '2026-10-16T190603-record-3225', 'work', '3225-spec.md');
  fs.mkdirSync(path.dirname(path.join(wt, rel)), { recursive: true });
  fs.writeFileSync(path.join(wt, rel), '---\nrecord: 3225\n---\nbody\n');
  execFileSync('git', ['-C', wt, 'add', '-f', rel]);
  const out = pre.run(dispatchCtx(run, wt, dispatchInput(wt))); // Step 4 materialize commit
  assert.deepStrictEqual(out, {});
  execFileSync('git', ['-C', wt, 'commit', '-q', '-m', 'Materialize #3225 spec']);
});

test('#3225 ordering fixture: out-of-order first call (#3064/#3066 shape — commit before config.yml) is denied, then the same command passes once Step 3 writes config.yml', () => {
  const { wt } = mainAndWorktree();
  const run = dispatchedRun(wt);
  const input = dispatchInput(wt);
  const denied = pre.run(dispatchCtx(run, wt, input));
  assert.ok(isDeny(denied));
  const reason = denied.json.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, DISPATCH_CAUSE);
  assert.match(reason, /Step 3/);
  assert.match(reason, /retry this same command unchanged/);
  fs.writeFileSync(path.join(run, 'config.yml'), 'mode: auto\n'); // the remedy
  assert.deepStrictEqual(pre.run(dispatchCtx(run, wt, input)), {}, 'the identical, unchanged command now passes');
});

// #3712: Review Console ask gate. The console resolves with zero AskUserQuestion
// calls when the run's autonomy ceiling grants consoleAutoResolve; a console
// question at that ceiling is the #2734 stall, denied here instead.
const askInput = (questions, cwd) => ({ tool_name: 'AskUserQuestion', tool_input: { questions }, session_id: 'sess-1', cwd });
const ownedRunAt = (dir, attribution = 'session') => ({ dir, attribution });
const CONSOLE_Q = [{ header: 'Review Console', question: 'How do you want to handle the Review Console items?', options: [] }];
// The run dir lives inside a REAL temp git repo and ctx.cwd is that repo: the
// gate resolves git's toplevel and fails open when it cannot (a non-git cwd).
// run-state.json names the caller's session with no worktree binding, so a
// main-checkout cwd classifies 'mine'.
function consoleRun(autonomy, name = '2026-07-01T090000-spec-1', repo = gitRepo()) {
  const dir = path.join(repo, '.claude-tweaks', 'pipelines', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'run-state.json'), JSON.stringify({ status: 'active', sessionId: 'sess-1' }));
  if (autonomy) fs.writeFileSync(path.join(dir, 'config.yml'), `autonomy: ${autonomy}\n`);
  return dir;
}
const repoOfRun = (dir) => path.resolve(dir, '..', '..', '..');
const consoleCtx = (dir, questions, ownedRun = ownedRunAt(dir)) => ({
  env: BASE_ENV, input: askInput(questions, repoOfRun(dir)), runDir: dir, runState: { status: 'active' }, ownedRun, cwd: repoOfRun(dir),
});

test('AC1.1: unattended owned run denies a Review Console question', () => {
  const dir = consoleRun('unattended');
  const out = pre.run(consoleCtx(dir, CONSOLE_Q));
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.json.hookSpecificOutput.permissionDecisionReason, /console-resolve\.js/);
  assert.match(out.json.hookSpecificOutput.permissionDecisionReason, /consoleAutoResolve/);
});

test('#3712: deny when any question carries the console header', () => {
  const dir = consoleRun('unattended');
  const out = pre.run(consoleCtx(dir, [
    { header: 'Divergence', question: 'q1', options: [] },
    { header: 'Review Console', question: 'q2', options: [] },
  ]));
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
});

test('AC2.1: trusted and supervised ceilings allow', () => {
  for (const tier of ['trusted', 'supervised']) {
    const dir = consoleRun(tier);
    assert.deepStrictEqual(pre.run(consoleCtx(dir, CONSOLE_Q)), {}, tier);
  }
});

test('AC3.1: other headers allow at unattended', () => {
  const dir = consoleRun('unattended');
  assert.deepStrictEqual(pre.run(consoleCtx(dir, [{ header: 'Shape check', question: 'q', options: [] }])), {});
});

test('AC4.1: no owned run allows', () => {
  const dir = consoleRun('unattended');
  assert.deepStrictEqual(pre.run(consoleCtx(dir, CONSOLE_Q, { dir: null, attribution: null })), {});
});

test('#3712: fallback-attributed run allows', () => {
  const dir = consoleRun('unattended');
  assert.deepStrictEqual(pre.run(consoleCtx(dir, CONSOLE_Q, ownedRunAt(dir, 'fallback'))), {});
});

test('#3712: ad-hoc owned run allows', () => {
  const dir = consoleRun('unattended', '2026-07-01T090000-adhoc-standalone');
  assert.deepStrictEqual(pre.run(consoleCtx(dir, CONSOLE_Q)), {});
});

test('#3712: a session-attributed run not proven mine allows', () => {
  const indeterminate = consoleRun('unattended');
  const state = { status: 'active', sessionId: 'sess-1', worktree: path.join(os.tmpdir(), 'ct-gone-worktree-3712') };
  fs.writeFileSync(path.join(indeterminate, 'run-state.json'), JSON.stringify(state));
  assert.deepStrictEqual(pre.run(consoleCtx(indeterminate, CONSOLE_Q)), {}, 'main-checkout caller, bound run: indeterminate');
  const foreign = consoleRun('unattended');
  fs.writeFileSync(path.join(foreign, 'run-state.json'), JSON.stringify({ status: 'active', sessionId: 'sess-other' }));
  assert.deepStrictEqual(pre.run(consoleCtx(foreign, CONSOLE_Q)), {}, 'another session: foreign');
  const unreadable = consoleRun('unattended');
  fs.rmSync(path.join(unreadable, 'run-state.json'));
  assert.deepStrictEqual(pre.run(consoleCtx(unreadable, CONSOLE_Q)), {}, 'no run-state.json');
});

test('#3712: keys on ctx.ownedRun, not ctx.runDir', () => {
  const repo = gitRepo();
  const owned = consoleRun('unattended', '2026-07-01T090000-spec-1', repo);
  const sibling = consoleRun('supervised', '2026-07-02T090000-spec-2', repo);
  const denyCtx = consoleCtx(owned, CONSOLE_Q);
  denyCtx.runDir = sibling;
  assert.strictEqual(pre.run(denyCtx).json.hookSpecificOutput.permissionDecision, 'deny');
  const allowCtx = consoleCtx(sibling, CONSOLE_Q);
  allowCtx.runDir = owned;
  assert.deepStrictEqual(pre.run(allowCtx), {});
});

test('#3712: the ceiling folds the run config over project policy.yml', () => {
  const fromPolicy = consoleRun(null);
  withPolicy(repoOfRun(fromPolicy), 'autonomy: unattended\n');
  assert.strictEqual(pre.run(consoleCtx(fromPolicy, CONSOLE_Q)).json.hookSpecificOutput.permissionDecision, 'deny');
  const overridden = consoleRun('supervised');
  withPolicy(repoOfRun(overridden), 'autonomy: unattended\n');
  assert.deepStrictEqual(pre.run(consoleCtx(overridden, CONSOLE_Q)), {}, 'run config outranks policy.yml');
});

test('AC4.1: ceiling read failure allows', () => {
  const dir = consoleRun('unattended');
  const out = pre.run(consoleCtx(dir, CONSOLE_Q), { readConsoleCeiling: () => { throw new Error('boom'); } });
  assert.deepStrictEqual(out, {});
});

test('#3712: ceiling comes from the injected reader, not the run config', () => {
  const dir = consoleRun('supervised'); // the real reader would allow here
  const out = pre.run(consoleCtx(dir, CONSOLE_Q), { readConsoleCeiling: () => 'unattended' });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
});

test('#3712: a non-git cwd fails open even with autonomy: unattended in the run config', () => {
  const dir = consoleRun('unattended');
  const notGit = fs.realpathSync(scratchDir('ct-nogit-'));
  const ctx = consoleCtx(dir, CONSOLE_Q);
  ctx.cwd = notGit;
  ctx.input = askInput(CONSOLE_Q, notGit);
  assert.deepStrictEqual(pre.run(ctx), {});
  // The gate never reaches the ceiling there (ownership is unprovable outside a
  // repo), so pin the reader's own git-failure throw, which the gate turns into allow.
  assert.throws(() => pre.readConsoleCeiling(dir, notGit, { env: BASE_ENV }));
});

test('#3712: readConsoleCeiling matches console-resolve.js readPolicy() ceiling', () => {
  const { readPolicy } = require('../plugin/bin/console-resolve');
  const execFile = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', ...opts });
  for (const autonomy of ['unattended', 'trusted', 'supervised', null]) {
    const dir = consoleRun(autonomy);
    const repo = repoOfRun(dir);
    assert.strictEqual(
      pre.readConsoleCeiling(dir, repo, { env: BASE_ENV }),
      readPolicy({ execFile, cwd: repo, runDir: dir }).ceiling,
      `autonomy=${autonomy}`,
    );
  }
});

test('#4620 AC4.10: readConsoleCeiling matches readPolicy() under control mode', () => {
  const { readPolicy } = require('../plugin/bin/console-resolve');
  const execFile = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', ...opts });
  const policies = [
    'control-mode: on\n',
    'control-mode: on\nautonomy: supervised\n',
    'control-mode: on\nautonomy: trusted\n',
    'control-mode: off\n',
    'control-mode: on\nautonomy: supervsed\n',
  ];
  for (const policy of policies) {
    const dir = consoleRun(null);
    const repo = repoOfRun(dir);
    withPolicy(repo, policy);
    assert.strictEqual(pre.readConsoleCeiling(dir, repo, { env: BASE_ENV }), readPolicy({ execFile, cwd: repo, runDir: dir }).ceiling, policy);
  }
  const first = consoleRun(null);
  withPolicy(repoOfRun(first), policies[0]);
  assert.strictEqual(pre.run(consoleCtx(first, CONSOLE_Q)).json.hookSpecificOutput.permissionDecision, 'deny');
  const invalid = consoleRun(null);
  withPolicy(repoOfRun(invalid), 'control-mode: on\nautonomy: supervsed\n');
  assert.deepStrictEqual(pre.run(consoleCtx(invalid, CONSOLE_Q)), {}, 'an invalid autonomy blocks the implication, so the question is allowed');
});

test('#3712: a deny logs one gate-denial event for gate review-console-ask', () => {
  const dir = consoleRun('unattended');
  pre.run(consoleCtx(dir, CONSOLE_Q));
  const lines = fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const hits = lines.filter((e) => e.type === 'gate-denial' && e.gate === 'review-console-ask');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].tool, 'AskUserQuestion');
  assert.strictEqual(hits[0].ceiling, 'unattended');
});

test('#3712: the deny reason names the console file by run shape', () => {
  const single = consoleRun('unattended');
  const rs = pre.run(consoleCtx(single, CONSOLE_Q)).json.hookSpecificOutput.permissionDecisionReason;
  assert.match(rs, /wrap-up\/review-console\.md/);
  assert.doesNotMatch(rs, /multispec-review-console/);
  assert.match(rs, /--dry-run/);
  assert.match(rs, /merge half/);
  assert.match(rs, /non-zero/);
  assert.match(rs, /console-on-pr\.md's Headless conclusion/);
  const multi = consoleRun('unattended');
  fs.writeFileSync(path.join(multi, 'manifest.yml'), 'specs: []\n');
  const rm = pre.run(consoleCtx(multi, CONSOLE_Q)).json.hookSpecificOutput.permissionDecisionReason;
  assert.match(rm, /flow\/multispec-review-console\.md/);
  assert.match(rm, /console-resolve\.js/);
  assert.match(rm, /spec-\{N\}/);
  assert.match(rm, /then once over the parent/);
});

test('#3712: malformed AskUserQuestion input allows', () => {
  const dir = consoleRun('unattended');
  for (const toolInput of [undefined, {}, { questions: 'x' }, { questions: [null, 7] }]) {
    const ctx = consoleCtx(dir, CONSOLE_Q);
    ctx.input = { tool_name: 'AskUserQuestion', tool_input: toolInput, session_id: 'sess-1', cwd: dir };
    assert.deepStrictEqual(pre.run(ctx), {});
  }
});

test('#3712: a near-miss console header allows — the header match is exact', () => {
  const dir = consoleRun('unattended');
  for (const header of ['Review console', 'Review Console ', ' Review Console', 'review console']) {
    assert.deepStrictEqual(pre.run(consoleCtx(dir, [{ header, question: 'q', options: [] }])), {}, JSON.stringify(header));
  }
  // Control: the same run denies the exact header, so the allows above come from the match alone.
  assert.strictEqual(pre.run(consoleCtx(dir, CONSOLE_Q)).json.hookSpecificOutput.permissionDecision, 'deny');
});

test('#3712: a malformed autonomy value in config.yml resolves supervised and allows', () => {
  for (const autonomy of ['bogus', 'Unattended']) {
    const dir = consoleRun(autonomy);
    assert.strictEqual(pre.readConsoleCeiling(dir, repoOfRun(dir), { env: BASE_ENV }), 'supervised', autonomy);
    assert.deepStrictEqual(pre.run(consoleCtx(dir, CONSOLE_Q)), {}, autonomy);
  }
});

test('#3712: REVIEW_CONSOLE_HEADER is exported as the pinned string', () => {
  assert.strictEqual(pre.REVIEW_CONSOLE_HEADER, 'Review Console');
});

// #4028: a full-path Bash call (an assignment plus a $ reference always skips the
// prefilter) gets the guard normalizer's updatedInput on every allow outcome —
// warn notes kept — and never alongside a deny or any permissionDecision.
test('run() merges updatedInput on an allow path and never on a deny', () => {
  const { main, wt } = mainAndWorktree();
  const tool_input = { command: 'P=/x/y; node $P/z.js', description: 'd' };
  const allow = pre.run({ env: BASE_ENV, input: { tool_name: 'Bash', tool_input, cwd: wt }, runDir: null, runState: null, cwd: wt });
  assert.deepStrictEqual(allow, {
    exit: 0,
    json: { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: 'P=/x/y; node /x/y/z.js', description: 'd' } } },
  });

  const warned = pre.run({ env: BASE_ENV, input: bashInput('P=/x/y; node $P/z.js; git stash', wt), runDir: null, runState: null, cwd: wt });
  assert.match(warned.json.systemMessage, /git stash is repository-wide/);
  assert.deepStrictEqual(warned.json.hookSpecificOutput, { hookEventName: 'PreToolUse', updatedInput: { command: 'P=/x/y; node /x/y/z.js; git stash' } });

  // E1 deny: this run is assigned to wt, the commit targets main.
  const { run, state } = mkRun(wt);
  const denyCommand = `P=/x/y; node $P/z.js; git -C ${shellQuote(main)} commit -m x`;
  const denied = pre.run({ env: BASE_ENV, input: bashInput(denyCommand, wt), runDir: run, runState: state, cwd: wt });
  assert.strictEqual(denied.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.ok(!('updatedInput' in denied.json.hookSpecificOutput), 'a deny never carries a rewrite');

  // Outside a linked worktree, and for a non-Bash tool, nothing is merged.
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: bashInput('P=/x/y; node $P/z.js', main), runDir: null, runState: null, cwd: main }), {});
  assert.deepStrictEqual(pre.run({ env: BASE_ENV, input: { tool_name: 'Write', tool_input: { file_path: path.join(wt, 'f'), command: 'P=/x; node $P' }, cwd: wt }, runDir: null, runState: null, cwd: wt }), {});
});

// #3900 item 2 (won't-fix in plugin code — the refusal that prompted it came from
// the Claude Code harness's own guard, not this gate). These pin that the plugin's
// worktree-always gate judges the invoked program, not git-like words inside a
// quoted prose argument. The control is the discrimination evidence: the same
// prose plus a genuine chained `git commit` must still deny.
test('#3900 AC2.1: a log-decision call whose quoted --text names git show is not denied', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const cmd = 'node bin/log-decision.js --run x --status AUTO --text "evidence via git show HEAD:foo, then git commit -m x"';
  const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, repo), runDir: null, runState: null, cwd: repo });
  assert.deepStrictEqual(out, {});
});

test('#3900 AC2.1 control: a genuine git commit chained after the same prose is still denied', () => {
  const repo = gitRepoWithCommit();
  withPolicy(repo, 'worktree-always: true\n');
  const cmd = 'node bin/log-decision.js --run x --text "evidence via git show HEAD:foo"; git commit -m x';
  const out = pre.run({ env: BASE_ENV, input: bashInput(cmd, repo), runDir: null, runState: null, cwd: repo });
  assert.strictEqual(out.json.hookSpecificOutput.permissionDecision, 'deny');
});

// #4492 F1: a submodule initialized inside a linked worktree must keep its own (absent) policy.
// The worktree-always policy lives only in the main checkout (untracked); the submodule's .git
// file points under <main>/.git/worktrees/<wt>/modules, which a loose marker match mistook for
// a linked worktree of the superproject — so the gate denied a Write the base commit allowed.
// A harness worktree sits under main, so findPolicyFile's ancestor walk reaches main's policy.
test('#4492 F1: worktree-required allows a Write inside a submodule initialized in a linked worktree', () => {
  const main = gitRepoWithCommit();
  const subSrc = gitRepoWithCommit();
  fs.writeFileSync(path.join(main, '.gitignore'), '.claude-tweaks/\n');
  withPolicy(main, 'worktree-always: true\nintegration-branch: develop\n');
  fixtureGit(['-C', main, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subSrc, 'sub']);
  fixtureGit(['-C', main, 'add', '.gitignore', '.gitmodules', 'sub']);
  fixtureGit(['-C', main, 'commit', '-q', '-m', 'add sub']);
  const wt = harnessWorktreeOf(main);
  fixtureGit(['-C', wt, '-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '-q']);
  const sub = path.join(wt, 'sub');
  const write = (file) => pre.run({ env: BASE_ENV, input: { tool_name: 'Write', tool_input: { file_path: file } }, runDir: null, runState: null, cwd: sub });
  assert.deepStrictEqual(write(path.join(sub, 'file.txt')), {});
  // Control: the main checkout itself is still gated by the same policy.
  const denied = pre.run({ env: BASE_ENV, input: { tool_name: 'Write', tool_input: { file_path: path.join(main, 'file.txt') } }, runDir: null, runState: null, cwd: main });
  assert.strictEqual(denied.json.hookSpecificOutput.permissionDecision, 'deny');
});

// #4492 F1 + F3: the same submodule case from a SIBLING-placed linked worktree (outside main),
// reached through findPolicyFile's mainPolicyRoot -> locatePolicyFile(sub).
test('#4492 F1: worktree-required allows a Write inside a submodule of a sibling-placed linked worktree', () => {
  const main = gitRepoWithCommit();
  const subSrc = gitRepoWithCommit();
  fs.writeFileSync(path.join(main, '.gitignore'), '.claude-tweaks/\n');
  withPolicy(main, 'worktree-always: true\nintegration-branch: develop\n');
  fixtureGit(['-C', main, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subSrc, 'sub']);
  fixtureGit(['-C', main, 'add', '.gitignore', '.gitmodules', 'sub']);
  fixtureGit(['-C', main, 'commit', '-q', '-m', 'add sub']);
  const wt = linkedWorktreeOf(main);
  fixtureGit(['-C', wt, '-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '-q']);
  const sub = path.join(wt, 'sub');
  const allowed = pre.run({ env: BASE_ENV, input: { tool_name: 'Write', tool_input: { file_path: path.join(sub, 'file.txt') } }, runDir: null, runState: null, cwd: sub });
  assert.deepStrictEqual(allowed, {});
  const denied = pre.run({ env: BASE_ENV, input: { tool_name: 'Write', tool_input: { file_path: path.join(main, 'file.txt') } }, runDir: null, runState: null, cwd: main });
  assert.strictEqual(denied.json.hookSpecificOutput.permissionDecision, 'deny');
});

// #5846: the pre-tool-use fixture builders sit on templates (#5297, #5324) — a warm-up call may
// build, a further call starts no git process — and the copies carry the right git state. They
// live here because this file's own tests already build every one of these templates.
const movedScratch = [];
after(() => {
  for (const d of movedScratch) fs.rmSync(d, { recursive: true, force: true });
});
function mk(prefix) {
  const d = scratchDir(prefix);
  movedScratch.push(d);
  return d;
}
const preToolUseBuilders = {
  'pre-tool-use gitRepo': [() => gitRepo(), (d) => [d]],
  'pre-tool-use gitRepoWithCommit': [() => gitRepoWithCommit(), (d) => [d]],
};
for (const [name, [make, dirsOf]] of Object.entries(preToolUseBuilders)) {
  test(`${name}: a second call starts no git process`, () => {
    warmCallStartsNoGit(make, { track: (r) => movedScratch.push(...dirsOf(r)) });
  });
}
const preToolUsePairs = {
  'pre-tool-use mainAndWorktree': [() => mainAndWorktree(), (r) => [r.main, path.dirname(r.wt)]],
  'pre-tool-use mainAndWorktree({ localMain })': [() => mainAndWorktree({ localMain: true }), (r) => [r.main, path.dirname(r.wt)]],
  'pre-tool-use gitRepoOnLocalMain': [() => gitRepoOnLocalMain(), (d) => [d]],
  'pre-tool-use unpinnedRepoWithOrigin': [() => unpinnedRepoWithOrigin(), (d) => [d]],
};
for (const [name, [make, dirsOf]] of Object.entries(preToolUsePairs)) {
  test(`AC1.1 AC1.2: ${name}: a second call starts no git process`, () => {
    warmCallStartsNoGit(make, { track: (r) => movedScratch.push(...dirsOf(r)) });
  });
}
test('a copied mainAndWorktree pair resolves to its own main, and a second worktree can be added to it', () => {
  const a = mainAndWorktree();
  const b = mainAndWorktree();
  movedScratch.push(a.main, path.dirname(a.wt), b.main, path.dirname(b.wt));
  for (const p of [a, b]) {
    assert.ok(path.basename(p.main).startsWith('ct-e1-'), p.main);
    assert.ok(path.basename(path.dirname(p.wt)).startsWith('ct-e1-wtparent-'), p.wt);
    const common = git(p.wt, ['rev-parse', '--git-common-dir']);
    assert.strictEqual(fs.realpathSync(path.resolve(p.wt, common)), path.join(p.main, '.git'));
    assert.strictEqual(fs.realpathSync(git(p.wt, ['rev-parse', '--show-toplevel'])), p.wt);
  }
  const listed = (p) => git(p.main, ['worktree', 'list', '--porcelain'])
    .split('\n').filter((l) => l.startsWith('worktree ')).map((l) => fs.realpathSync(l.slice(9)));
  assert.ok(listed(a).includes(a.wt), listed(a).join(', '));
  assert.ok(!listed(a).includes(b.wt), listed(a).join(', '));
  const extra = path.join(mk('ct-gt-wt2-'), 'wt');
  git(a.main, ['worktree', 'add', '-q', extra, '-b', 'extra']);
  assert.strictEqual(git(extra, ['rev-parse', 'HEAD']), git(a.main, ['rev-parse', 'HEAD']));
});
test('mainAndWorktree({ localMain: true }) and gitRepoOnLocalMain copies are on main', () => {
  const pair = mainAndWorktree({ localMain: true });
  const repo = gitRepoOnLocalMain();
  movedScratch.push(pair.main, path.dirname(pair.wt), repo);
  assert.strictEqual(git(pair.main, ['symbolic-ref', '--short', 'HEAD']), 'main');
  assert.strictEqual(git(repo, ['symbolic-ref', '--short', 'HEAD']), 'main');
});
test('unpinnedRepoWithOrigin copies carry the GitHub-shaped origin and one commit', () => {
  const repo = unpinnedRepoWithOrigin();
  movedScratch.push(repo);
  assert.strictEqual(git(repo, ['remote', 'get-url', 'origin']), 'https://github.com/o/n.git');
  assert.strictEqual(git(repo, ['rev-list', '--count', 'HEAD']), '1');
});

// --- #6006: the factory layer reaches the two policy reads through the event's own env ---

test('readConsoleCeiling reads the factory layer from the passed env, not the process env', () => {
  const repo = gitRepo();
  const run = path.join(repo, '.claude-tweaks', 'pipelines', '2026-07-01T090000-spec-1');
  fs.mkdirSync(run, { recursive: true });
  const base = { ...BASE_ENV, HOME: scratchDir('ct-fac-home-'), USERPROFILE: '' };
  delete base.CLAUDE_TWEAKS_FACTORY_POLICY;
  assert.notStrictEqual(pre.readConsoleCeiling(run, repo, { env: base }), 'unattended');
  assert.strictEqual(pre.readConsoleCeiling(run, repo, { env: { ...base, CLAUDE_TWEAKS_FACTORY_POLICY: 'autonomy: unattended\n' } }), 'unattended');
});

// #6006 final review Minor 3: the factory file is located through the context's homeDir, as the other hook read
// does (resolveRunPinnedIntegrationModel), never through env.HOME.
test('readConsoleCeiling reads the factory file under opts.homeDir, not env.HOME; the Review Console gate passes ctx.homeDir', () => {
  const repo = gitRepo();
  const run = path.join(repo, '.claude-tweaks', 'pipelines', '2026-07-01T090000-spec-1');
  fs.mkdirSync(run, { recursive: true });
  const base = { ...BASE_ENV, HOME: scratchDir('ct-fac-home-'), USERPROFILE: '' };
  delete base.CLAUDE_TWEAKS_FACTORY_POLICY;
  delete base.CT_FACTORY_POLICY_FILE;
  const fileHome = scratchDir('ct-fac-filehome-');
  fs.mkdirSync(path.join(fileHome, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(fileHome, '.claude-tweaks', 'factory-policy.yml'), 'autonomy: unattended\n');
  assert.strictEqual(pre.readConsoleCeiling(run, repo, { env: base, homeDir: () => fileHome }), 'unattended');

  const dir = consoleRun('supervised');
  const ctx = consoleCtx(dir, CONSOLE_Q);
  const homeDir = () => fileHome;
  ctx.homeDir = homeDir;
  const seen = [];
  pre.run(ctx, { readConsoleCeiling: (runDir, cwd, opts) => { seen.push(opts); return 'supervised'; } });
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(seen[0].homeDir, homeDir);
  assert.strictEqual(seen[0].env, ctx.env);
});

test('resolveRunPinnedIntegrationModel honours a factory integration-model pin from opts.env, and a factory file under opts.homeDir', () => {
  const repo = gitRepo();
  const run = path.join(repo, '.claude-tweaks', 'pipelines', '2026-07-01T090000-spec-1');
  fs.mkdirSync(run, { recursive: true });
  const home = scratchDir('ct-fac-home-');
  const base = { ...BASE_ENV, HOME: home, USERPROFILE: '' };
  delete base.CLAUDE_TWEAKS_FACTORY_POLICY;
  delete base.CT_FACTORY_POLICY_FILE; // the runner's relocation would hide the file under opts.homeDir
  assert.strictEqual(pre.resolveRunPinnedIntegrationModel(repo, run, { env: { ...base, CLAUDE_TWEAKS_FACTORY_POLICY: 'integration-model: pr-first\n' } }), 'pr-first');
  assert.strictEqual(pre.resolveRunPinnedIntegrationModel(repo, run, { env: { ...base, CLAUDE_TWEAKS_FACTORY_POLICY: 'integration-model: local-merge\n' } }), 'local-merge');
  const fileHome = scratchDir('ct-fac-filehome-');
  fs.mkdirSync(path.join(fileHome, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(fileHome, '.claude-tweaks', 'factory-policy.yml'), 'integration-model: pr-first\n');
  assert.strictEqual(pre.resolveRunPinnedIntegrationModel(repo, run, { env: base, homeDir: () => fileHome }), 'pr-first');
});
