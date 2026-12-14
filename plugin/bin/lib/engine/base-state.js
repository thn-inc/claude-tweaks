'use strict';
// The repository base state (#7000): `bases.json` in the engine folder, one entry per repository with the last base that
// passed on this machine (`lastPass`) and, while main fails here, the failing state (`failing`). This part is the file's
// reads and writes, the machine facts (it runs `git version`), the verdict key and the `engine status` block, and the base runs:
// the card's test command run on a base in the repository's own working copy, the verdict on what changed, the waits and the retries.
// Nothing but this engine reads the file (an older release ignores it). A file that does not parse, or whose `v` is not 1,
// reads as empty, is said once per process, and is never written over.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const files = require('./files');
const { run: execRun } = require('../engine-exec/exec');
const { readAll, itemOf } = require('./checkpoint');
const workspace = require('./workspace');
const pulls = require('./pulls');
const events = require('./events');
const baseTest = require('./base-test');
const { stopped } = require('./item-state');
const { runTest } = require('./test-step');
const { redactOrWithhold } = require('../walkthrough/redact');
const { testIdOf, verdictKey, splitVerdictKey, failingCount, factLines } = require('./base-verdict');

const BASES_FILE = 'bases.json';
const BASE_RETRY_MS = 3600000;

const noSay = () => {};
const said = new Set();
// a reader with no printer leaves the key unmarked, so a later caller that can print still says the line
const sayOnce = (say, key, text) => { if (say === noSay || said.has(key)) return; said.add(key); say(text); };

const NO_TEST_LINE = 'not ok - the test command failed and named no failing test';
const namedTests = (lines) => (Array.isArray(lines) && lines.length ? lines : [NO_TEST_LINE]);

const emptyState = () => ({ v: 1, repos: {} });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fileOf = (dir) => path.join(dir, BASES_FILE);

// -> { state, blocked, reason? }: blocked is true for a file that exists but may not be read or written over (reason says why).
function load(dir, say) {
  const file = fileOf(dir);
  let text;
  // a link or a non-file is refused, not followed, as every other engine state file is
  try { text = files.readText(file); } catch {
    sayOnce(say, file + ':unreadable', `${BASES_FILE} cannot be read: the engine treats it as empty and leaves it alone`);
    return { state: emptyState(), blocked: true, reason: `${BASES_FILE} cannot be read` };
  }
  if (text === null) return { state: emptyState(), blocked: false };
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = undefined; }
  if (parsed === undefined || !isObject(parsed)) {
    sayOnce(say, file + ':unparseable', `${BASES_FILE} does not parse: the engine treats it as empty and leaves it alone`);
    return { state: emptyState(), blocked: true, reason: `${BASES_FILE} does not parse` };
  }
  if (parsed.v !== 1 || !isObject(parsed.repos)) {
    sayOnce(say, file + ':version', `${BASES_FILE} is of another version: the engine treats it as empty and leaves it alone`);
    return { state: emptyState(), blocked: true, reason: `${BASES_FILE} is of another version` };
  }
  // #7101: a saved tests failure with no named test reads as one NO_TEST_LINE (in memory; any later update writes it back)
  for (const entry of Object.values(parsed.repos)) {
    if (isObject(entry) && isObject(entry.failing) && entry.failing.failure === 'tests') entry.failing.tests = namedTests(entry.failing.tests);
  }
  return { state: parsed, blocked: false };
}

const readBases = (dir, { say = noSay } = {}) => load(dir, say).state;
// -> { state } | { notRead: reason } for a file that exists and may not be read (a missing file is an empty state)
const readBasesChecked = (dir) => { const r = load(dir, noSay); return r.blocked ? { notRead: r.reason } : { state: r.state }; };

// Re-reads, applies `change` to the repository's entry and writes; false when the file may not be written over.
function update(dir, repo, say, change) {
  const { state, blocked } = load(dir, say);
  if (blocked) return false;
  const entry = isObject(state.repos[repo]) ? state.repos[repo] : { lastPass: null, failing: null };
  if (!('lastPass' in entry)) entry.lastPass = null;
  if (!('failing' in entry)) entry.failing = null;
  if (change(entry) === false) return false;
  state.repos[repo] = entry;
  files.writeJsonAtomic(fileOf(dir), state);
  return true;
}

// The recorded pass when it was made with this command and install command (null for none), else null.
function comparablePass(entry, { command, install }) {
  const pass = entry && entry.lastPass;
  if (!isObject(pass)) return null;
  if (pass.command !== command || (pass.install === undefined ? null : pass.install) !== (install === undefined ? null : install)) return null;
  return pass;
}

const timeOf = (v) => (typeof v === 'number' ? v : Date.parse(v));

// How long `passes` keeps a recorded pass, from the newest one: the report counts the sandbox check's red runs at a base that passed
// here against them, over a window of four weeks.
const PASSES_KEPT_MS = 60 * 24 * 3600e3;

// A pass is the newest in time, whichever base it ran: an older one does not replace it. A recorded pass made with another
// command counts as none, so it is replaced. Each recorded pass is also kept in `passes` ({ base, at }, oldest first, newest last), the passes
// of the last 60 days; an engine of an earlier release reads past the field and leaves it as it is.
function recordPass(dir, repo, { base, endedAt, command, install = null, machine }, { say = noSay } = {}) {
  if (!Number.isFinite(timeOf(endedAt))) {
    sayOnce(say, fileOf(dir) + ':endedAt', `${BASES_FILE}: a pass with no usable end time was not recorded`);
    return false;
  }
  return update(dir, repo, say, (entry) => {
    const kept = comparablePass(entry, { command, install });
    if (kept && !(timeOf(endedAt) > timeOf(kept.at))) return false;
    const at = files.isoOf(timeOf(endedAt));
    entry.lastPass = { base, at, command, install, machine };
    const passes = (Array.isArray(entry.passes) ? entry.passes : []).filter((p) => isObject(p) && typeof p.base === 'string' && Number.isFinite(Date.parse(p.at)));
    passes.push({ base, at });
    passes.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const newest = Date.parse(passes[passes.length - 1].at);
    entry.passes = passes.filter((p) => Date.parse(p.at) >= newest - PASSES_KEPT_MS);
    return true;
  });
}

const recordFailing = (dir, repo, failing, { say = noSay } = {}) => update(dir, repo, say, (entry) => { entry.failing = failing; });
const clearFailing = (dir, repo, { say = noSay } = {}) => update(dir, repo, say, (entry) => {
  if (entry.failing === null) return false;
  entry.failing = null;
  return true;
});
function failingOf(dir, repo, { say = noSay } = {}) {
  const entry = readBases(dir, { say }).repos[repo];
  return entry && isObject(entry.failing) ? entry.failing : null;
}
// The close an earlier pass could not finish: { issue, base, filedTests, filedChanged } on the repository's entry, or null.
const closePendingOf = (dir, repo, { say = noSay } = {}) => {
  const entry = readBases(dir, { say }).repos[repo];
  return entry && isObject(entry.closePending) && Number.isInteger(entry.closePending.issue) ? entry.closePending : null;
};
const recordClosePending = (dir, repo, pending, { say = noSay } = {}) => update(dir, repo, say, (entry) => {
  if (pending === null && !('closePending' in entry)) return false;
  if (pending === null) delete entry.closePending; else entry.closePending = pending;
  return true;
});
// Sets the failing-base issue's fields (issue, filedTests, filedChanged) on the failing entry; false when there is none or the file may not be written.
const recordIssue = (dir, repo, patch, { say = noSay } = {}) => update(dir, repo, say, (entry) => {
  if (!isObject(entry.failing)) return false;
  Object.assign(entry.failing, patch);
  return true;
});

// Fix runs (#7002): the tests run on a pull request's head that closes a failing-base issue, kept beside `failing` under
// `fixRuns[String(issue)]` so clearing the failing state leaves them. One row per pr and head.
const sameRun = (a, b) => a.pr === b.pr && a.head === b.head;
// issue null lists the rows of every issue
function fixRunsOf(dir, repo, issue = null, { say = noSay } = {}) {
  const entry = readBases(dir, { say }).repos[repo];
  const runs = entry && isObject(entry.fixRuns) ? entry.fixRuns : {};
  const keys = issue === null || issue === undefined ? Object.keys(runs) : [String(issue)];
  return keys.flatMap((k) => (Array.isArray(runs[k]) ? runs[k].filter(isObject) : []));
}
const validFixRow = (row) => isObject(row) && Number.isInteger(row.issue) && Number.isInteger(row.pr) && typeof row.head === 'string' && row.head !== '';
const recordFixRun = (dir, repo, row, { say = noSay } = {}) => (!validFixRow(row) ? false : update(dir, repo, say, (entry) => {
  if (!isObject(entry.fixRuns)) entry.fixRuns = {};
  const key = String(row.issue);
  const rows = Array.isArray(entry.fixRuns[key]) ? entry.fixRuns[key] : [];
  const at = rows.findIndex((r) => isObject(r) && sameRun(r, row));
  if (at === -1) rows.push(row); else rows[at] = row;
  entry.fixRuns[key] = rows;
  return true;
}));
// false when no such row is kept or the file may not be written
const dropFixRun = (dir, repo, { issue, pr, head }, { say = noSay } = {}) => update(dir, repo, say, (entry) => {
  const key = String(issue);
  const rows = isObject(entry.fixRuns) && Array.isArray(entry.fixRuns[key]) ? entry.fixRuns[key] : [];
  const kept = rows.filter((r) => !(isObject(r) && sameRun(r, { pr, head })));
  if (kept.length === rows.length) return false;
  if (kept.length) entry.fixRuns[key] = kept; else delete entry.fixRuns[key];
  return true;
});

// The machine's facts: git's version (null when unreadable), the system as os.release()'s major.minor, node without the "v".
function machineFacts({ runCmd = execRun, run = (file, args) => runCmd(file, args, { env: { PATH: process.env.PATH || '' } }), release = os.release, version = process.version } = {}) {
  let git = null;
  try {
    const out = run('git', ['version']);
    const m = out && out.code === 0 ? /git version (\d+(?:\.\d+)+)/.exec(String(out.stdout)) : null;
    if (m) git = m[1];
  } catch { /* unreadable: null */ }
  const sys = /^(\d+)\.(\d+)/.exec(String(release()));
  return { git, system: sys ? `${sys[1]}.${sys[2]}` : null, node: String(version).replace(/^v/, '') };
}

// Item folders of this repository the engine holds on this machine: a checkpoint that reads and has not ended.
function itemsHeld(dir, repo) {
  return readAll(dir, { accept: (cp) => !cp.ending && (itemOf(cp.item) || {}).repo === repo }).length;
}

const sha7 = (sha) => String(sha).slice(0, 7);
const dayOf = (at) => String(at).slice(0, 10);

// The block `engine status` prints for a failing repository, with the issue line once its issue is filed. machineThen is the last
// pass's facts with its `at`; machineNow the facts now.
function failingBlock(repo, failing, held) {
  const n = failingCount(failing.tests);
  const first = failing.failure === 'install'
    ? `setup · ${repo}: main at ${sha7(failing.base)} fails its install step on this machine`
    : `setup · ${repo}: main at ${sha7(failing.base)} fails ${n} tests on this machine`;
  const lp = failing.lastPassed ? sha7(failing.lastPassed) : null;
  const keep = `  the engine starts no visit in this repository · ${held === 1 ? '1 item keeps its' : `${held} items keep their`} place, with no question`;
  const again = '  it tests main again after every merge, and every hour';
  // a verdict that names a last pass without one recorded reads as the cannot-tell form
  const changed = lp ? failing.changed : 'cannot-tell';
  const filed = Number.isInteger(failing.issue) ? `issue #${failing.issue} is filed · ` : '';
  if (changed === 'machine') {
    const run = failing.lastPassedRun;
    const now = run && run.same === false ? `fails ${run.tests} now` : `fails the same ${n} now`;
    const then = failing.machineThen;
    const day = then && then.at ? dayOf(then.at) : '';
    const diff = factLines(then, failing.machineNow);
    return [
      first,
      failing.lastPassed === failing.base
        ? `  main at ${sha7(failing.base)} passed here on ${day} and fails now: this machine changed, not main`
        : `  the last base that passed here, ${lp}, ${now}: this machine changed, not main`,
      diff.length ? `  ${filed}differs from the last pass, on ${day}: ${diff.join(' · ')}` : `  ${filed}no recorded fact differs from the last pass, on ${day}`,
      '  the engine starts no visit in this repository until a base passes here · it tries again every hour',
    ];
  }
  const second = changed === 'main'
    ? `  the last base that passed here, ${lp}, still passes: main changed`
    : lp
      ? `  the last base that passed here, ${lp}, could not be run again: the engine cannot tell whether main or this machine changed`
      : '  no base has passed on this machine yet: the engine cannot tell whether main or this machine changed';
  if (!filed) return [first, second, keep, again];
  const act = changed === 'main' ? 'and the session lane builds the fix at its next pull' : 'or repair the machine';
  return [first, second, `  ${filed}add \`ready\` and the grant, ${act}`, keep, again];
}

// The event's text: the block's first line without its "setup · {repo}: " lead, then its second line trimmed.
function waitingText(failing) {
  const lines = failingBlock('', failing, 0);
  return `${lines[0].slice('setup · : '.length)}; ${lines[1].trim()}`;
}
const clearedText = (base) => `main at ${sha7(base)} passes on this machine: the engine goes on in this repository`;

// bases/{owner}-{name}: the repository's own folder (its working copy is bases/{owner}-{name}/work).
const baseDirOf = (dir, repo) => path.join(dir, 'bases', String(repo).replace('/', '-'));

// ---- base runs, the verdict, the wait and the retry (#7000) ----

const unrunnableLine = (repo, commit, detail) => `${repo}: the base ${sha7(commit)} could not be run on this machine (${detail})`;
const headReadLine = (repo) => `${repo}: main's head could not be read; the base is tried again every hour`;
const isoOf = (ctx) => files.isoOf(ctx.now());
// ctx.sayOnce is (key, text); without one the process-wide once is used
const onceOf = (ctx, say) => (typeof ctx.sayOnce === 'function' ? ctx.sayOnce : (key, text) => sayOnce(say, key, text));

// One install-tail line as the failing state keeps it: scrubbed, then redacted, then cut, so the cut cannot halve a secret the
// redaction would no longer recognise. base-issue.js redacts it again when it publishes, which changes nothing.
const tailLine = (scrub) => (l) => files.collapse(redactOrWithhold(scrub(l)).text, 300);

// Runs the card's base command on `commit` in the repository's own working copy, outside every item's copy.
// ctx: { dir, github, exec, proc, signal, now, scrub, runTestCommand, runInstallCommand, openPackages }; the verdict and the retry
// also read account, machineFacts (absent: the facts are read here) and sayOnce (absent: the process-wide once). Its two builders,
// run-item.js's testPhase and loop.js's retryBases, set each field they need: scrub absent leaves the failing lines unscrubbed.
// Two optional parameters run a pull request's head in this working copy (#7002): baseRef (default: the default branch) is fetched, and
// command is a string or (workDir) => string|null called once the copy is at `commit` (null or a throw: unrunnable, nothing runs).
// -> { outcome: 'passed'|'failed'|'interrupted'|'unrunnable', failure: 'tests'|'install'|null, tests, installTail (an install failure's last 20 lines, scrubbed, redacted, then cut; else []), detail, endedAt } (an interrupted one adds `reason`;
// an unrunnable one adds `code`: the WorkspaceError code of a copy that could not be put at the commit, such as fetch-failed or lost, else null)
async function runBaseAt(ctx, { repo, commit, card, baseRef, command }) {
  const baseDir = baseDirOf(ctx.dir, repo);
  const scrub = typeof ctx.scrub === 'function' ? ctx.scrub : (text) => text;
  // the detail stays unscrubbed: the item's wait scrubs its event and its line itself, and a printed line goes through the caller's printer
  const unrunnable = (detail, code = null) => ({ outcome: 'unrunnable', failure: null, tests: [], detail: files.collapse(String(detail), 300), code, endedAt: ctx.now() });
  let copy;
  try {
    copy = workspace.baseCopyAt({ exec: ctx.exec, github: ctx.github, slug: repo, baseDir, baseRef: baseRef || ctx.github.defaultBranch(repo), commit });
  } catch (err) {
    return unrunnable(files.faultText(err), err instanceof workspace.WorkspaceError ? err.code : null);
  }
  let toRun = baseTest.baselineCommand(card);
  if (typeof command === 'string') toRun = command;
  else if (typeof command === 'function') {
    try { toRun = command(copy.workDir); } catch (err) { return unrunnable(files.faultText(err)); }
  }
  if (command !== undefined && (typeof toRun !== 'string' || toRun === '')) return unrunnable('no test command to run');
  const run = await runTest({
    ctx: { dir: ctx.dir, exec: ctx.exec, github: ctx.github, proc: ctx.proc, workDir: copy.workDir, projectCard: card, itemDir: baseDir, outDir: baseDir },
    tree: copy.tree, command: toRun, signal: ctx.signal,
    runTestCommand: ctx.runTestCommand, runInstallCommand: ctx.runInstallCommand, openPackages: ctx.openPackages,
  });
  const endedAt = ctx.now();
  // a stop of the engine may have killed the install or the test command: what failed is then no verdict on the base
  if (run.setupFault && await stopped(ctx.signal)) return { outcome: 'interrupted', failure: null, tests: [], detail: null, endedAt };
  if (run.setupFault) {
    if (run.faultStep === 'install') return { outcome: 'failed', failure: 'install', tests: [], installTail: (run.installTail || []).map(tailLine(scrub)), detail: files.collapse(scrub(run.detail || 'the install failed'), 300), endedAt };
    return unrunnable(run.detail || 'the test command could not be run');
  }
  if (run.outcome === 'interrupted') return { outcome: 'interrupted', failure: null, tests: [], detail: null, reason: run.reason, endedAt };
  if (run.outcome === 'passed') return { outcome: 'passed', failure: null, tests: [], detail: null, endedAt };
  const lines = baseTest.failingLinesWithText(run.output, Infinity, scrub);
  return { outcome: 'failed', failure: 'tests', tests: namedTests(lines), installTail: [], detail: null, endedAt };
}

const installOf = (card) => { const i = card && card.tests && card.tests.install; return typeof i === 'string' && i ? i : null; };
const facts = (ctx) => (typeof ctx.machineFacts === 'function' ? ctx.machineFacts() : machineFacts());

// Which of main and this machine changed, by running the same command on the last base that passed here.
// -> { changed, lastPassed, lastPassedRun, machineThen, machineNow, rejudge }
async function judgeFailingBase(ctx, { repo, card, failure, tests, base = null, say = noSay }) {
  const machineNow = facts(ctx);
  const entry = readBases(ctx.dir, { say }).repos[repo];
  const pass = comparablePass(entry, { command: baseTest.baselineCommand(card), install: installOf(card) });
  const verdict = (extra) => ({ changed: 'cannot-tell', lastPassed: null, lastPassedRun: null, machineThen: null, machineNow, rejudge: false, ...extra });
  if (!pass) return verdict({});
  const machineThen = { ...pass.machine, at: pass.at };
  // the failing run is itself the rerun of the base that passed here: the machine changed, and nothing is run again
  if (pass.base === base) return verdict({ changed: 'machine', lastPassed: base, machineThen, lastPassedRun: { tests: failingCount(tests), same: true } });
  const kept = { lastPassed: pass.base, machineThen };
  const r = await runBaseAt(ctx, { repo, commit: pass.base, card });
  if (r.outcome === 'passed') {
    recordPass(ctx.dir, repo, { base: pass.base, endedAt: r.endedAt, command: baseTest.baselineCommand(card), install: installOf(card), machine: machineNow }, { say });
    return verdict({ changed: 'main', ...kept });
  }
  if (r.outcome === 'failed' && r.failure === 'tests') {
    return verdict({ changed: 'machine', ...kept, lastPassedRun: { tests: failingCount(r.tests), same: verdictKey('tests', r.tests) === verdictKey(failure, tests) } });
  }
  if (r.outcome === 'interrupted') return verdict({ ...kept, rejudge: true });
  if (r.outcome === 'unrunnable') onceOf(ctx, say)(`${ctx.dir}:${repo}:${pass.base}:judge`, unrunnableLine(repo, pass.base, r.detail));
  return verdict(kept);
}

const sameVerdict = (failing, failure, tests) => verdictKey(failing.failure, failing.tests) === verdictKey(failure, tests);
const fingerprint = (failing) => [failing.changed, failing.failure, verdictKey(failing.failure, failing.tests)].join('|');

const sameBasePass = (failing) => failing.changed === 'machine' && failing.lastPassed === failing.base;
const eventCannotTell = (failing) => failing.changed === 'cannot-tell' || sameBasePass(failing);
function waitEvent(repo, failing) {
  return {
    kind: 'waiting', repo, item: null, reason: 'setup', cause: 'base-failed', changed: eventCannotTell(failing) ? 'cannot-tell' : failing.changed, failure: failing.failure, base: failing.base,
    // the event's shape ties lastPassed to a verdict: none while the engine cannot tell, though bases.json keeps the pass for the block
    // (the machine verdict of a base that passed here and fails now has lastPassed equal to its base: the event cannot tell either)
    lastPassed: eventCannotTell(failing) ? null : failing.lastPassed,
    failingTests: failing.failure === 'install' ? 0 : failingCount(failing.tests), text: waitingText(failing),
  };
}

// Brings the waiting events in line with bases.json: a failing repository has one open wait at base:{repo} (an open one with
// another verdict is ended, no event, and a new one starts), and an open one whose repository no longer fails is ended with the
// cleared event. A file that may not be read changes nothing. -> the repositories whose waiting event was written.
function syncWaits({ dir, now, account, say = noSay }) {
  const { state, blocked } = load(dir, say);
  if (blocked) return [];
  const written = [];
  for (const [repo, entry] of Object.entries(state.repos)) {
    const failing = isObject(entry) && isObject(entry.failing) ? entry.failing : null;
    if (!failing) continue;
    const scope = `base:${repo}`;
    const open = events.readWaiting(dir)[scope];
    if (open && open.fp !== fingerprint(failing)) events.endWait({ dir, scope, now, account });
    const r = events.startWait({ dir, scope, event: waitEvent(repo, failing), now, account, record: { fp: fingerprint(failing) } });
    if (r.written || r.healed) written.push(repo);
  }
  for (const [scope, open] of Object.entries(events.readWaiting(dir))) {
    if (!scope.startsWith('base:')) continue;
    const repo = scope.slice('base:'.length);
    const entry = state.repos[repo];
    if (isObject(entry) && isObject(entry.failing)) continue;
    const pass = isObject(entry) && isObject(entry.lastPass) ? entry.lastPass.base : null;
    const base = pass || (open.event && open.event.base);
    if (typeof base !== 'string' || base === '') {
      sayOnce(say, `${fileOf(dir)}:${scope}:no-base`, `${repo}: the failing-base wait ended with no cleared event: no base is recorded for it`);
      events.endWait({ dir, scope, now, account });
      continue;
    }
    events.endWait({ dir, scope, now, account, event: { kind: 'cleared', repo, item: null, reason: 'setup', cause: 'base-failed', base, text: clearedText(base) } });
  }
  return written;
}

// The block printed once when a new waiting event was written for the repository.
function sayBlock(ctx, repo, written, say) {
  if (!written.includes(repo)) return;
  const failing = failingOf(ctx.dir, repo, { say });
  if (failing) for (const line of failingBlock(repo, failing, itemsHeld(ctx.dir, repo))) say(line);
}

// The failing-base issue's call for one of the three moments (onFailing, onRetried, onPassed): it prints its own failures.
// ctx.baseIssue replaces the module (a test's seam).
async function callIssue(ctx, which, repo, failing, say) {
  const api = ctx.baseIssue || require('./base-issue');
  return api[which](ctx, { repo, failing, held: itemsHeld(ctx.dir, repo), record: (patch) => recordIssue(ctx.dir, repo, patch, { say }), say });
}

const syncOf = (ctx, say) => syncWaits({ dir: ctx.dir, now: ctx.now(), account: ctx.account, say });

async function mainHeadOf(ctx, repo, fallback, say) {
  try {
    return pulls.branchHead(ctx.github, repo, ctx.github.defaultBranch(repo));
  } catch {
    onceOf(ctx, say)(`${ctx.dir}:${repo}:head`, headReadLine(repo));
    return fallback;
  }
}

// A repository's base fails: judge it (unless it already fails the same way), record it and start its wait.
async function enterFailing(ctx, { repo, card, base, failure, tests, installTail = [], say = noSay }) {
  const mainHead = await mainHeadOf(ctx, repo, base, say);
  const existing = failingOf(ctx.dir, repo, { say });
  const pending = closePendingOf(ctx.dir, repo, { say });
  if (existing && sameVerdict(existing, failure, tests)) {
    // the item's base can lag main's head the loop already stamped: only a base that is main's head moves the stamp
    if (base === mainHead) recordFailing(ctx.dir, repo, { ...existing, base, mainHead }, { say });
    return { started: false };
  }
  const judged = await judgeFailingBase(ctx, { repo, card, failure, tests, base, say });
  const now = isoOf(ctx);
  const failing = {
    since: existing ? existing.since : now, base, changed: judged.changed, failure, lastPassed: judged.lastPassed, tests, installTail, machineThen: judged.machineThen, machineNow: judged.machineNow,
    mainTestedAt: now, mainHead, triedAt: now, lastPassedRun: judged.lastPassedRun, rejudge: judged.rejudge,
    // the issue a repository's earlier failing state filed is followed by the new one
    ...(existing && Number.isInteger(existing.issue) ? { issue: existing.issue, filedTests: existing.filedTests, filedChanged: existing.filedChanged }
      // the issue a passed base could not close is followed too, so no second one is filed beside it
      // only its number: the issue's last comment said the base passes, so follow tells it this failure
      : pending ? { issue: pending.issue } : {}),
  };
  // bases.json may not be written: no failing state is kept, and the caller says so in place of pointing at engine status
  if (!recordFailing(ctx.dir, repo, failing, { say })) return { started: false, blocked: true };
  if (pending) recordClosePending(ctx.dir, repo, null, { say });
  const written = syncOf(ctx, say);
  // a provisional verdict (the rerun of the last pass was interrupted) calls no issue: the rejudge's settle makes the call once the
  // verdict is real, so the issue is never filed in the cannot-tell form for a repository the engine can tell about
  if (!failing.rejudge) await callIssue(ctx, 'onFailing', repo, failingOf(ctx.dir, repo, { say }) || failing, say);
  sayBlock(ctx, repo, written, say);
  return { started: true };
}

// Whether a failing repository's base is due this cycle: its main's head moved, an hour passed since the last try, or a judgment is due
// again. Reads main's head once (an unreadable one is said once and counts as not moved). The loop asks it before it reads the card and
// hands the answer to retryFailing, so the head is read once per cycle. -> { failing, head, moved, hour, due }
function baseRunDue(ctx, { repo, say = noSay }) {
  const failing = failingOf(ctx.dir, repo, { say });
  if (!failing) return { failing: null, head: null, moved: false, hour: false, due: false };
  let head = null;
  try {
    head = pulls.branchHead(ctx.github, repo, ctx.github.defaultBranch(repo));
  } catch {
    onceOf(ctx, say)(`${ctx.dir}:${repo}:head`, headReadLine(repo));
  }
  const tried = Date.parse(failing.triedAt);
  const hour = !Number.isFinite(tried) || ctx.now() - tried >= BASE_RETRY_MS;
  const moved = head !== null && head !== failing.mainHead;
  return { failing, head, moved, hour, due: moved || hour || failing.rejudge === true };
}

// One cycle of a failing repository: tests main again when its head moved or an hour has passed (or only judges again when the
// last judgment was interrupted). -> 'idle'|'cleared'|'same'|'changed'|'interrupted'|'unrunnable'|'blocked'
// ('blocked': main passes but bases.json may not be written, so the failing state stays)
async function retryFailing(ctx, { repo, card, say = noSay, due = null }) {
  const d = due || baseRunDue(ctx, { repo, say });
  const { failing, head, moved, hour } = d;
  if (!failing || !d.due) return 'idle';
  const rejudgeOnly = failing.rejudge === true && !moved && !hour;

  // a verdict again (the main run is skipped when only the judgment is due)
  const rejudge = async (current, { base, failure, tests }) => {
    const judged = await judgeFailingBase(ctx, { repo, card, failure, tests, base, say });
    return { ...current, base, failure, tests, changed: judged.changed, lastPassed: judged.lastPassed, machineThen: judged.machineThen, machineNow: judged.machineNow, lastPassedRun: judged.lastPassedRun, rejudge: judged.rejudge };
  };
  const settle = async (next, verdictChanged) => {
    if (!recordFailing(ctx.dir, repo, next, { say })) return 'idle';
    const written = syncOf(ctx, say);
    if (!next.rejudge) await callIssue(ctx, verdictChanged ? 'onFailing' : 'onRetried', repo, failingOf(ctx.dir, repo, { say }) || next, say);
    sayBlock(ctx, repo, written, say);
    if (next.rejudge) return 'interrupted';
    return verdictChanged ? 'changed' : 'same';
  };

  if (rejudgeOnly) {
    const next = await rejudge(failing, failing);
    return await settle(next, fingerprint(next) !== fingerprint(failing));
  }

  const commit = head || failing.mainHead;
  const r = await runBaseAt(ctx, { repo, commit, card });
  if (r.outcome === 'interrupted') return 'interrupted';
  const now = isoOf(ctx);
  if (r.outcome === 'unrunnable') {
    recordFailing(ctx.dir, repo, { ...failing, mainHead: commit, triedAt: now }, { say }); // the head tried is the one stamped, so the next try is the hour's, not the next cycle's
    onceOf(ctx, say)(`${ctx.dir}:${repo}:${commit}:main`, unrunnableLine(repo, commit, r.detail));
    return 'unrunnable';
  }
  if (r.outcome === 'passed') {
    recordPass(ctx.dir, repo, { base: commit, endedAt: r.endedAt, command: baseTest.baselineCommand(card), install: installOf(card), machine: facts(ctx) }, { say });
    // the issue is closed before the failing entry goes: a crash between leaves the state failing, and the next pass repeats an idempotent close
    const finished = await callIssue(ctx, 'onPassed', repo, { ...(failingOf(ctx.dir, repo, { say }) || failing), base: commit }, say);
    // the close failed (GitHub): the engine goes on, and the open issue is closed in a later cycle
    const left = failingOf(ctx.dir, repo, { say }) || failing;
    if (finished === false && Number.isInteger(left.issue)) {
      recordClosePending(ctx.dir, repo, { issue: left.issue, base: commit, filedTests: left.filedTests, filedChanged: left.filedChanged, triedAt: now }, { say });
    }
    const cleared = clearFailing(ctx.dir, repo, { say });
    // false is also an entry a sibling already cleared: only a second read tells a refused write from that
    if (!cleared && load(ctx.dir, noSay).blocked) {
      onceOf(ctx, say)(`${ctx.dir}:${repo}:clear-refused`, `${repo}: main at ${sha7(commit)} passes, but ${BASES_FILE} may not be written: the failing state stays`);
      return 'blocked';
    }
    syncOf(ctx, say);
    return 'cleared';
  }
  const stamped = { ...failing, base: commit, mainHead: commit, mainTestedAt: now, triedAt: now, installTail: r.installTail };
  if (sameVerdict(failing, r.failure, r.tests)) {
    if (failing.rejudge === true) {
      const next = await rejudge(stamped, stamped);
      return await settle(next, fingerprint(next) !== fingerprint(failing));
    }
    // a refused write calls nothing, as settle does
    if (recordFailing(ctx.dir, repo, stamped, { say })) await callIssue(ctx, 'onRetried', repo, failingOf(ctx.dir, repo, { say }) || stamped, say);
    return 'same';
  }
  const next = await rejudge(stamped, { base: commit, failure: r.failure, tests: r.tests });
  return await settle(next, true);
}

// A close an earlier pass could not finish, tried again (the loop calls it each cycle, whether the repository fails or not).
// ctx as callIssue's. -> 'none' | 'closed' | 'pending'
async function retryPendingClose(ctx, { repo, say = noSay }) {
  const pending = closePendingOf(ctx.dir, repo, { say });
  if (!pending) return 'none';
  // at most hourly, the failing retry's own rule
  const tried = Date.parse(pending.triedAt);
  if (Number.isFinite(tried) && ctx.now() - tried < BASE_RETRY_MS) return 'pending';
  const form = pending.filedChanged;
  const { failure, tests } = splitVerdictKey(typeof pending.filedTests === 'string' ? pending.filedTests : '');
  // the entry onPassed reads: the base that passed, and the verdict the issue was filed or last commented for
  const failing = { issue: pending.issue, base: pending.base, failure, tests, changed: form, lastPassed: form === 'cannot-tell' ? null : pending.base, filedTests: pending.filedTests, filedChanged: form };
  const finished = await callIssue(ctx, 'onPassed', repo, failing, say);
  if (finished === false) {
    recordClosePending(ctx.dir, repo, { ...pending, triedAt: isoOf(ctx) }, { say });
    return 'pending';
  }
  recordClosePending(ctx.dir, repo, null, { say });
  return 'closed';
}

// Removes the working copy folder of every repository that is not in `repos`.
function sweepCopies(dir, repos) {
  const keep = new Set((repos || []).map((repo) => path.basename(baseDirOf(dir, repo))));
  const root = path.join(dir, 'bases');
  let names;
  try { names = fs.readdirSync(root); } catch { return; }
  for (const name of names) {
    if (keep.has(name)) continue;
    // a folder that cannot be deleted (a locked file) is left for the next cycle: never a fault of the loop
    try { files.removeTree(path.join(root, name)); } catch { /* tried again next cycle */ }
  }
}

module.exports = {
  BASE_RETRY_MS, BASES_FILE, NO_TEST_LINE, namedTests, readBases, readBasesChecked, recordPass, comparablePass, recordFailing, recordIssue, closePendingOf, retryPendingClose, clearFailing, failingOf, fixRunsOf, recordFixRun, dropFixRun, machineFacts,
  testIdOf, verdictKey, failingCount, itemsHeld, failingBlock, waitingText, clearedText, baseDirOf,
  runBaseAt, factLines, judgeFailingBase, enterFailing, syncWaits, baseRunDue, retryFailing, sweepCopies, installOf,
};
