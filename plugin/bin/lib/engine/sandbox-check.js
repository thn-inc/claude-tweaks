'use strict';
// engine sandbox (#7003): runs a checkout's whole test set through the engine's own Test step (test-step.js's runTest) under
// its macOS test sandbox, in a standalone clone at the engine's path length, and reports. Moved here from
// a maintainer-side CI tool (#6946) that #7004 retired: the engine sandbox workflow calls the command itself.
//
// The clone. The checkout is cloned standalone (--no-hardlinks, detached at its HEAD) into <item>/work, where item is the folder
// checkpoint.js's itemDir gives an engine item under a temporary engine folder. A standalone clone, because a linked
// worktree's gitfile points outside the sandbox profile; an engine-length item folder (ITEM_FOLDER_MIN), because the
// maintainer's real folder is that long and paths of about 234 characters hit ENAMETOOLONG. A temp root shorter than that is
// padded by one path part. The root is made under /tmp, which keeps the item folder at the engine's real length; os.tmpdir()
// on macOS (/private/var/folders/.../T/) would overshoot it, and is only the fallback. The checkout itself is never written:
// uncommitted edits stay where they are and are not tested, and the card and policy are read from the clone (HEAD).
//
// The run. Without --command the command is the card's tests.baseline (base-test.js's baselineCommand). It goes through the
// real runTest with worker.js's runners, so a change to the sandbox or to how the step runs tests changes this check with it.
// git starts only through engine-exec/exec.js's run, with exec.js's childEnv of the caller's env (PATH and the home only) and
// GIT_CONFIG_GLOBAL and GIT_CONFIG_SYSTEM at /dev/null. The output
// cap is COMMAND_OUTPUT, not the process data's worker.commandOutput: the whole test set's output is the report's input.
//
// The verdict is the Test step's outcome, made only stricter by FAILING_TOTALS: a passed run whose output holds a
// node --test totals line counting failures exits 1, so the check never goes green over failing tests.
//
// The lists. When the tests failed and the output is node --test output (extract.js's sniffFamily: spec or tap), the
// failing tests are named (failingTestDetails). When the card's tests.affected takes files (npm test or node), each failing
// file runs once more outside the sandbox through worker.js's runPlainTestCommand, as tests.affected with that file
// appended, at most RERUN_POOL at a time; a file holding a glob character is never run again. Each test is then sorted by
// (file, name): passes outside, fails outside too, or could not be run again. Other output, and node --test output that
// names no failing test, gets its last LAST_LINES lines, each scrubbed, then cut.
// A stop during the reruns prints only the interrupted line. The guard check: the settings file and every list the card's
// test commands name after --exclude-from must be in the clone, in merge-sensitive-paths and on the card's guarded list
// (facts.guardedGlobs); a miss fails the run even when every test passed.
// Exit codes: 0 the tests passed and the guard check held; 1 a test failed, the run was interrupted, or a guard miss; 2 a usage error, a card that is missing or
// invalid, a platform other than macOS, or a setup fault (the clone, the install or the test command could not run, an
// unwritable --log or temp tree after a pass). --log writes the test command's output, then every printed line.
//
// Printed text passes once through the edge scrubber (engine-output-path-scrubbing, "A maintainer tool that runs engine steps
// scrubs at its own edge"): the temp root reads <clone>, the source checkout <checkout>, the home ~. The temp tree is
// renamed to a sibling and then removed when the run ends (headless-worker-launch, "Rename before a recursive removal").
// Seams: runSandboxCheck(opts, deps) and runSandboxVerb(args, deps), engine.js's row.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, childEnv } = require('../engine-exec/exec');
const { canonicalRealpath, lstatType } = require('../path-guard');
const { sniffFamily, failingTestDetails } = require('../verify/extract');
const { parseFlatLines, resolveValue } = require('../policy-schema');
const { guardedGlobs } = require('./facts');
const { matchesAny } = require('./paths');
const { runTest } = require('./test-step');
const { listOf } = require('./check');
const { baselineCommand } = require('./base-test');
const { parseProjectCard, validateProjectCard, loadProcess } = require('./shapes');
const { itemDir } = require('./checkpoint');
const { engineDir: engineDirOf } = require('./lock');
const { engineVersion, collapse, hex, removeTree } = require('./files');
const workspace = require('./workspace');

const ITEM_FOLDER_MIN = 71;
const REPO_NAME = 'claude-tweaks';
const ITEM_NUMBER = 1000;
const COMMAND_OUTPUT = 2000000;
const MAX_LISTED = 10;
const LAST_LINES = 20;
// The reruns outside the sandbox that run at once: a refusal that breaks the whole suite fails every file, and one rerun
// after another would then overrun a CI job's time. Each failing file is still run again once.
const RERUN_POOL = Math.max(1, Math.min(4, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length));
// The clone's timeout: exec.js gives git 30 s by default, too little to copy a whole repository's objects. The engine's own
// clone gets workspace.js's REMOTE_TIMEOUT_MS; this clone uses the same value.
const CLONE_TIMEOUT_MS = workspace.REMOTE_TIMEOUT_MS;
const USAGE_SANDBOX = 'usage: engine sandbox [--last-green <release>] [--command <cmd>] [--log <file>]';
// The TAP or spec reporter's totals line with a non-zero failure count. A command can exit 0 while its own totals count
// failures (a wrapper that drops node --test's exit code), so a passed outcome with this line still exits 1.
const FAILING_TOTALS = /^\s*(?:#|ℹ) fail ([1-9]\d*)\s*$/m;
const RELEASE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const CARD_PATH = path.join('.claude-tweaks', 'project-card.yml');
const POLICY_PATH = path.join('.claude-tweaks', 'policy.yml');
const POLICY_NAME = '.claude-tweaks/policy.yml';
// The output families node --test writes: TAP (Node 22's default) and spec (Node 23 and later).
const NODE_FAMILIES = Object.freeze(['spec', 'tap']);
// The runners that take test files as operands, so a failing file can be run again alone.
const RERUNNABLE = /^(npm test|node)( |$)/;
// A character that makes a node --test path operand match anything but itself (node-test-output-evidence).
const GLOB_CHARS = /[[\]{}()!+@*?\\]/;
const EXCLUDE_FROM = '--exclude-from';
const NOT_NODE = `  the command's output is not node --test output, so the engine cannot name the failing tests; its last ${LAST_LINES} lines:`;
const NO_NAMES = `  the engine cannot name the failing tests in the command's node --test output; its last ${LAST_LINES} lines:`;
const FLAGS = Object.freeze({ '--last-green': 'lastGreen', '--command': 'command', '--log': 'log' });
// What may follow a root for it to be the whole path prefix (tools/engine-replay-score/score-item.js's ROOT_END).
const CUT_MARK = '...';
// A character a path name continues with: a cut root's fragment right after one is part of a longer name, not a root.
const NAME_CHAR = /[A-Za-z0-9._~-]/;
// A terminal colour or cursor sequence just before the fragment ends there, so its final letter is no name character. Also
// its form after runTest's collapse, which turns the ESC into a space: a colour code `[<digits;>m` with no ESC left.
const ANSI_END = /(?:\x1b\[[0-9;]*[A-Za-z]|\[[0-9;]*m)$/;
const ROOT_END = '(?=$|[/\\s\'"`),:]|[.;\\]>]+(?:\\s|$))';

// FAILING_TOTALS without its m flag, matched line by line: the /m pattern over a 2 MB output is not bounded
// (regex-scan-linearity, "Split on '\n' and match each line without m").
const TOTALS_LINE = new RegExp(FAILING_TOTALS.source);
const hasFailingTotals = (output) => String(output).split('\n').some((line) => TOTALS_LINE.test(line));

const describe = (err) => (err && (err.message || err.code) ? String(err.message || err.code) : String(err));
// Text as one line, uncut: the edge scrubber runs before any cut.
const flat = (t) => collapse(t, Number.MAX_SAFE_INTEGER);

// The engine folder under root, padded by one path part when the item folder would be shorter than min; a longer one is left.
function engineDirFor(root, min = ITEM_FOLDER_MIN) {
  const under = (base) => engineDirOf({ HOME: base });
  const unpadded = itemDir(under(root), REPO_NAME, ITEM_NUMBER);
  if (unpadded.length >= min) return { engineDir: under(root), item: unpadded };
  const engineDir = under(path.join(root, 'p'.repeat(Math.max(1, min - unpadded.length - 1))));
  return { engineDir, item: itemDir(engineDir, REPO_NAME, ITEM_NUMBER) };
}

// -> { lastGreen, command, log, help } or null for a usage error. --last-green drops a leading v.
function parseSandboxArgs(argv) {
  const flags = { lastGreen: null, command: null, log: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--help' || argv[i] === '-h') return { ...flags, help: true };
    const name = Object.hasOwn(FLAGS, argv[i]) ? FLAGS[argv[i]] : null;
    const value = argv[(i += 1)];
    if (!name || !value || value.startsWith('--')) return null;
    if (name === 'lastGreen') {
      const m = RELEASE.exec(value);
      if (!m) return null;
      flags.lastGreen = m[1];
    } else flags[name] = value;
  }
  return flags;
}

// The line after the verdict: information only, it never changes the exit code.
function releaseLine({ branch, lastGreen, release }) {
  const name = branch || 'the default branch';
  if (lastGreen === null || lastGreen === undefined) return `  ${name} has no earlier green run of this check`;
  if (lastGreen === release) return `  ${name}'s last green run of this check used engine ${release}, the same release`;
  return `  ${name}'s last green run of this check used engine ${lastGreen}: the release changed since, and may be the cause`;
}

// Each root by its given and its real spelling, longest first, replaced only as a whole path prefix. A text an earlier step
// cut (it ends with `...`, collapse's mark) can end inside a root: the longest such fragment of at least two characters is
// replaced with that root's label too, since the scrub here runs after runTest's own cut. The fragment must start where a
// path can (not right after a NAME_CHAR, unless that character ends an ANSI sequence); when it begins several roots, the shortest root names it, since the
// fragment cannot tell them apart and the shorter one is all it has named so far.
function edgeScrubber({ clone = null, checkout = null, home = null } = {}) {
  const pairs = [];
  for (const [root, label] of [[clone, '<clone>'], [checkout, '<checkout>'], [home, '~']]) {
    if (typeof root !== 'string' || root.length < 2) continue;
    for (const form of new Set([root, canonicalRealpath(root) || root])) if (form.length > 1) pairs.push([form, label]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  const rules = pairs.map(([form, label]) => [new RegExp(`${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${ROOT_END}`, 'g'), label]);
  // The colour code is read from its own opening bracket (and the ESC before it), not a fixed window: a 24-bit code
  // (`[38;2;255;255;255m`) is longer than any short one.
  const ansiBefore = (body, at) => {
    const open = body.lastIndexOf('[', at - 1);
    return open >= 0 && ANSI_END.test(body.slice(Math.max(0, open - 1), at));
  };
  const startsPath = (body, at) => at === 0 || !NAME_CHAR.test(body[at - 1]) || ansiBefore(body, at);
  const fragment = (body) => {
    let best = null;
    for (const [form, label] of pairs) {
      for (let k = Math.min(form.length - 1, body.length); k >= 2 && (!best || k >= best.k); k--) {
        if (!body.endsWith(form.slice(0, k)) || !startsPath(body, body.length - k)) continue;
        if (!best || k > best.k || form.length < best.size) best = { k, label, size: form.length };
        break;
      }
    }
    return best ? `${body.slice(0, body.length - best.k)}${best.label}` : body;
  };
  return (text) => {
    const whole = rules.reduce((s, [re, label]) => s.replace(re, () => label), String(text));
    return whole.endsWith(CUT_MARK) ? `${fragment(whole.slice(0, -CUT_MARK.length))}${CUT_MARK}` : whole;
  };
}

// The paths after --exclude-from <p> and --exclude-from=<p> in tests.affected, then tests.baseline, in order, each once.
// The card's own rule keeps words one space apart with no quoting, so splitting on single spaces reads them.
function excludeLists(card) {
  const tests = (card && card.tests) || {};
  const lists = [];
  for (const command of [tests.affected, tests.baseline]) {
    if (typeof command !== 'string') continue;
    const words = command.split(' ');
    words.forEach((word, i) => {
      let named = null;
      if (word === EXCLUDE_FROM) named = words[i + 1];
      else if (word.startsWith(`${EXCLUDE_FROM}=`)) named = word.slice(EXCLUDE_FROM.length + 1);
      if (named && !named.startsWith('--') && !lists.includes(named)) lists.push(named);
    });
  }
  return lists;
}

// The settings file and each list the card's test commands name must be in the checkout, in merge-sensitive-paths and on
// the card's guarded list. -> the printed miss lines, none when the check holds. A missing policy or key matches nothing.
function guardMisses({ card, policyText, exists }) {
  const flatPolicy = parseFlatLines(typeof policyText === 'string' ? policyText : '');
  const sensitive = listOf(resolveValue('merge-sensitive-paths', flatPolicy['merge-sensitive-paths']));
  const guarded = guardedGlobs(card);
  const lines = [];
  for (const p of new Set([POLICY_NAME, ...excludeLists(card)])) {
    if (!exists(p)) {
      lines.push(p === POLICY_NAME
        ? `  ${p} is not in the checkout: merge-sensitive-paths cannot guard anything`
        : `  ${p} is named by the project card's test commands but is not in the checkout`);
      continue;
    }
    if (!matchesAny(p, sensitive)) lines.push(`  ${p} is not in merge-sensitive-paths: a change to it would merge unread`);
    if (!matchesAny(p, guarded)) lines.push(`  ${p} is not on the project card's guarded list: a change to it would merge unread`);
  }
  return lines;
}

const rerunnable = (card) => RERUNNABLE.test(String((card && card.tests && card.tests.affected) || ''));

// At most `max` failing tests, one line each, then how many more.
function listLines(tests, { max = MAX_LISTED } = {}) {
  const lines = tests.slice(0, max).map((t) => `    ${t.file} › ${t.name ?? '(unnamed test)'}        ${t.line ?? '(no failure line)'}`);
  if (tests.length > max) lines.push(`    ... ${tests.length - max} more`);
  return lines;
}

// What a failing run tells the author, naming the card's lists.
function hintLines(lists) {
  const lines = ["  Merged, this change would stop the engine's Test step in this repository."];
  if (!lists.length) return [...lines, '  Write the tests without what the sandbox refuses.'];
  lines.push('  Write the tests without what the sandbox refuses. A suite that cannot be is listed in');
  lines.push(lists.length === 1
    ? `  ${lists[0]}; that file is guarded, so the maintainer reads the change before it merges.`
    : `  ${lists.join(' or ')}; those files are guarded, so the maintainer reads the change before it merges.`);
  return lines;
}

// The last `n` lines of an output (a final newline ends the last line, it opens none), found by walking back with
// lastIndexOf so no regex reads the whole output (regex-scan-linearity).
function lastLines(output, n = LAST_LINES) {
  const text = String(output);
  const end = text.endsWith('\n') ? text.length - 1 : text.length;
  if (end <= 0) return [];
  let start = end;
  for (let k = 0; k < n; k += 1) {
    if (k > 0 && start === 0) break;
    const from = k === 0 ? end - 1 : start - 2;
    start = from < 0 ? 0 : text.lastIndexOf('\n', from) + 1;
  }
  return text.slice(start, end).split('\n');
}

// One shell word, POSIX single-quoted: the rerun's command line runs under /bin/sh -c, and a path may hold a space,
// a quote, $, ; or a backtick.
const shellWord = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// The interrupted reason as the Test step names a stop (test-step.js).
const stopReason = (signal) => (signal.reason === 'pause' ? 'pause' : 'engine-restart');

// The failing tests, each (file, name) once, the first kept: runTestCommand's composed output puts the kept failure
// blocks first and then a tail that can hold the same blocks again, and TAP is read from both. A test with no name is told
// apart by its failure line too, so two unnamed tests of one file are not taken for one.
function distinctTests(tests) {
  const seen = new Set();
  return tests.filter((t) => {
    const key = JSON.stringify([t.file, t.name, t.name === null ? t.line : null]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Why a rerun could not run, as one line for the refusal column: the first line of the text, whitespace collapsed (the
// edge scrubber reads the printed line).
const rerunFailed = (text) => `rerun failed: ${flat(String(text).split('\n')[0])}`;

// Each distinct failing file run once more, outside the sandbox, as tests.affected with that file as its one operand, at
// most deps.rerunPool at a time. -> { interrupted } when a signal stopped the reruns, else { outside, both, unrun }, each
// in log order; an unrun test whose rerun failed has the cause after its failure line.
async function rerunFailing({ failing, card, workingCopy, outDir, engineDir, silence, deps }) {
  const { signal } = deps;
  const bucket = new Map();
  const cause = new Map();
  const put = (tests, name, why = null) => tests.forEach((t) => {
    bucket.set(t, name);
    if (why !== null) cause.set(t, why);
  });
  const byFile = new Map();
  for (const t of failing) {
    if (byFile.has(t.file)) byFile.get(t.file).push(t);
    else byFile.set(t.file, [t]);
  }
  const queue = [];
  for (const [file, tests] of byFile) {
    if (GLOB_CHARS.test(file)) put(tests, 'unrun');
    else queue.push([file, tests]);
  }
  // One file's rerun, its tests sorted. -> the interrupted reason when the run must stop, else null.
  const rerunOne = async (file, tests) => {
    let r;
    try {
      r = await deps.runPlainTestCommand({ command: `${card.tests.affected} ${shellWord(file)}`, workingCopy, outDir, engineDir, commandOutput: COMMAND_OUTPUT, silence, signal, env: deps.env });
    } catch (err) {
      if (signal && signal.aborted) return stopReason(signal);
      put(tests, 'unrun', rerunFailed(describe(err)));
      return null;
    }
    if (signal && signal.aborted) return stopReason(signal);
    // A signal (engine-restart, pause) stops the run; the silence limit is a ceiling, so a quiet rerun is one that could
    // not be run again, and the other files still run.
    if (r.outcome === 'interrupted' && r.reason !== 'silence') return r.reason || 'unknown';
    if (r.outcome === 'interrupted') {
      put(tests, 'unrun');
      return null;
    }
    if (r.reason === 'launch-error') {
      put(tests, 'unrun', rerunFailed((Array.isArray(r.notes) && r.notes[0]) || r.reason));
      return null;
    }
    const output = String(r.output || '');
    if (r.outcome === 'passed' && !hasFailingTotals(output)) {
      put(tests, 'outside');
      return null;
    }
    const family = sniffFamily(output);
    if (!NODE_FAMILIES.includes(family)) {
      put(tests, 'both');
      return null;
    }
    // A rerun that names no failing test cannot show this one passing; one that names others shows it did. A test with
    // no name cannot be told apart from another, so its file failing again counts against it.
    const again = failingTestDetails(output, family, { cwd: workingCopy });
    const same = (t) => again.some((a) => a.file === t.file && a.name !== null && a.name === t.name);
    for (const t of tests) bucket.set(t, t.name === null || !again.length || same(t) ? 'both' : 'outside');
    return null;
  };
  // Workers take the next file until the queue is empty or a stop is seen; a stop starts no new rerun, and the ones
  // already running are awaited (a signal reaches them too).
  let stop = null;
  let next = 0;
  const work = async () => {
    while (stop === null && next < queue.length) {
      if (signal && signal.aborted) {
        stop = stopReason(signal);
        break;
      }
      const [file, tests] = queue[(next += 1) - 1];
      const why = await rerunOne(file, tests);
      if (why !== null && stop === null) stop = why;
    }
  };
  const settled = await Promise.allSettled(Array.from({ length: Math.max(1, Math.min(deps.rerunPool, queue.length)) }, work));
  const thrown = settled.find((s) => s.status === 'rejected');
  if (thrown) throw thrown.reason;
  if (stop !== null) return { interrupted: stop };
  const of = (name) => failing.filter((t) => bucket.get(t) === name);
  const unrun = of('unrun').map((t) => (cause.has(t) ? { ...t, line: `${t.line ?? '(no failure line)'} (${cause.get(t)})` } : t));
  return { outside: of('outside'), both: of('both'), unrun };
}

// The lists for a run whose tests failed. -> { interrupted } or { lines }; a not-node line is scrubbed, then cut, here.
async function failingLists({ result, card, workingCopy, outDir, engineDir, silence, deps, scrub }) {
  const output = String(result.output || '');
  const family = sniffFamily(output);
  const node = NODE_FAMILIES.includes(family);
  const failing = node ? distinctTests(failingTestDetails(output, family, { cwd: workingCopy })) : [];
  const max = deps.maxListed;
  const lines = [];
  if (!failing.length) {
    lines.push("  the tests fail under the engine's test sandbox");
    lines.push(node ? NO_NAMES : NOT_NODE, ...lastLines(output).map((line) => ({ scrubbed: `    ${collapse(scrub(line))}` })));
  } else if (!rerunnable(card)) {
    lines.push(`  ${failing.length} tests fail under the engine's test sandbox:`, ...listLines(failing, { max }));
  } else {
    const sorted = await rerunFailing({ failing, card, workingCopy, outDir, engineDir, silence, deps });
    if (sorted.interrupted) return sorted;
    const sections = [
      [sorted.outside, (n) => `  ${n} tests pass in the ordinary test job and fail under the engine's test sandbox:`],
      [sorted.both, (n) => `  ${n} tests fail outside the sandbox too:`],
      [sorted.unrun, (n) => `  ${n} tests could not be run again outside the sandbox:`],
    ];
    for (const [tests, heading] of sections) if (tests.length) lines.push(heading(tests.length), ...listLines(tests, { max }));
  }
  if (result.cut) lines.push('  (the output was cut)');
  return { lines };
}

// The injected environment's HOME first, so the seam decides it; os.homedir() when it names none.
function homeOf(env) {
  if (env && typeof env.HOME === 'string' && env.HOME) return env.HOME;
  try { return os.homedir(); } catch { return null; }
}

function makeTemp() {
  try { return fs.mkdtempSync('/tmp/ets'); } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'ets-')); }
}

// Renamed to a sibling first, then removed: a rename that fails removes nothing.
function takeAway(dir) {
  const gone = path.join(path.dirname(dir), `.gone-${hex()}`);
  fs.renameSync(dir, gone);
  removeTree(gone);
}

function defaultSandboxDeps() {
  const worker = require('./worker');
  return {
    source: process.cwd(),
    platform: process.platform,
    env: process.env,
    signal: undefined,
    exec: run,
    runTestCommand: worker.runTestCommand,
    runInstallCommand: worker.runInstallCommand,
    openPackages: worker.openPackages,
    runPlainTestCommand: worker.runPlainTestCommand,
    loadProcess,
    mkdtemp: makeTemp,
    rm: takeAway,
    writeFile: (file, text) => fs.writeFileSync(file, text),
    stdout: (text) => process.stdout.write(text),
    engineVersion,
    onClone: () => {},
    maxListed: MAX_LISTED,
    rerunPool: RERUN_POOL,
  };
}

// Each dep from `given` unless it is undefined there: engine.js hands runTestCommand, runInstallCommand and openPackages as
// undefined, and a plain spread would replace the real runners with them.
function withDefaults(given) {
  const deps = defaultSandboxDeps();
  for (const key of Object.keys(deps)) if (given[key] !== undefined) deps[key] = given[key];
  return deps;
}

class SetupFault extends Error {}

// The card and the policy text from the clone. -> { card, policyText } or { why }.
function readCard(workingCopy) {
  let text;
  try { text = fs.readFileSync(path.join(workingCopy, CARD_PATH), 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') return { why: `there is no project card at ${CARD_PATH.split(path.sep).join('/')}` };
    return { why: `it could not be read (${err.code || describe(err)})` };
  }
  let card;
  try { card = parseProjectCard(text); } catch (err) { return { why: `it does not parse (${describe(err)})` }; }
  const checked = validateProjectCard(card);
  if (!checked.ok) return { why: `it is not valid (${checked.errors.join('; ')})` };
  let policyText = null;
  try { policyText = fs.readFileSync(path.join(workingCopy, POLICY_PATH), 'utf8'); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return { card, policyText };
}

// The source checkout's default branch (origin/HEAD without its origin/), or null when it cannot be read.
function defaultBranch(deps, gitEnv, source) {
  const r = deps.exec('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: source, env: gitEnv });
  const name = r.code === 0 && !r.error ? r.stdout.trim().replace(/^origin\//, '') : '';
  return name || null;
}

// From the clone to the verdict lines. -> the exit code; `state` gets the temp root and the test command's output.
async function cloneAndRun({ lastGreen, command }, deps, state, say) {
  const gitEnv = { ...childEnv(deps.env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  const git = (args, cwd, timeoutMs) => {
    const r = deps.exec('git', args, { cwd, env: gitEnv, timeoutMs });
    if (r.code !== 0 || r.error) throw new SetupFault(`git ${args[0]} failed: ${flat((r.stderr && r.stderr.trim()) || r.error || `exit ${r.code}`)}`);
    return r.stdout;
  };
  // The checkout's root, so a run from one of its subdirectories clones the repository; a folder in no repository ends
  // here as a setup fault.
  const source = git(['rev-parse', '--show-toplevel'], deps.source).trim();
  const given = deps.mkdtemp();
  const root = canonicalRealpath(given) || given;
  state.root = root;
  state.rescrub(given, source);
  const { engineDir, item } = engineDirFor(root);
  // <item>/work and <item>/workers must mirror the engine's item folder (item-state.js's makeState): the Test step passes
  // <item>/workers as outDir, and the test command's TMPDIR is made under it.
  const workingCopy = path.join(item, 'work');
  const outDir = path.join(item, 'workers');
  fs.mkdirSync(outDir, { recursive: true });
  // Detached at the source's HEAD, so the tested commit is the checkout's, whatever branch the clone opened on.
  git(['clone', '--quiet', '--no-hardlinks', '--end-of-options', source, workingCopy], item, CLONE_TIMEOUT_MS);
  const head = git(['rev-parse', '--verify', 'HEAD'], source).trim();
  git(['checkout', '--quiet', '--detach', '--end-of-options', head], workingCopy);
  deps.onClone(workingCopy);

  const read = readCard(workingCopy);
  if (read.why) {
    say(`engine sandbox: the project card cannot be read: ${flat(read.why)}`);
    return 2;
  }
  const { card, policyText } = read;
  const proc = deps.loadProcess();
  // A stand-in for the engine's GitHub client: every git call runTest makes is local, so no credential and no remote.
  const localGit = { gitEnv: () => gitEnv };
  const ctx = {
    workDir: workingCopy, dir: engineDir, itemDir: item, outDir, exec: deps.exec, github: localGit, projectCard: card,
    proc: { ...proc, worker: { ...proc.worker, commandOutput: COMMAND_OUTPUT } },
  };
  // runTest turns a thrown runner error into a generic setup fault, so the error's code is lost on the way back; it is
  // noted here and rethrown, so the setup-fault branch below can print the could-not-start wording for SANDBOX_UNAVAILABLE.
  let unavailable = false;
  const tracked = async (opts) => {
    try {
      return await deps.runTestCommand({ ...opts, env: deps.env });
    } catch (err) {
      if (err && err.code === 'SANDBOX_UNAVAILABLE') unavailable = true;
      throw err;
    }
  };
  const result = await runTest({
    ctx, tree: workspace.headTree({ exec: deps.exec, github: localGit, workDir: workingCopy }),
    command: command ?? baselineCommand(card), signal: deps.signal,
    runTestCommand: tracked, runInstallCommand: (opts) => deps.runInstallCommand({ ...opts, env: deps.env }), openPackages: deps.openPackages,
  });
  state.output = result.output;
  // On disk before any rerun, so a job cancelled during the reruns still leaves the test output.
  state.logOutput();

  if (result.setupFault) {
    const detail = flat(result.detail || result.reason || 'no detail');
    if (result.reason === 'launch-error' || unavailable) say(`engine sandbox: the test sandbox could not start on this machine: ${detail}`);
    else say(`engine sandbox: the tests could not be run: ${detail}`);
    return 2;
  }
  // A signal (engine-restart, pause) stops the run; the silence limit is a ceiling, so a quiet test is a failed run.
  if (result.outcome === 'interrupted' && result.reason !== 'silence') {
    say(`engine sandbox: the run was interrupted: ${result.reason || 'unknown'}`);
    return 1;
  }
  const failingTotals = result.outcome === 'passed' && hasFailingTotals(result.output);
  const testsPassed = result.outcome === 'passed' && !failingTotals;
  // Everything is gathered before the first line, so a stop during the reruns prints the interrupted line alone.
  let lists = [];
  if (!testsPassed) {
    const found = await failingLists({ result, card, workingCopy, outDir, engineDir, silence: ctx.proc.worker.silence, deps, scrub: state.scrub });
    if (found.interrupted) {
      say(`engine sandbox: the run was interrupted: ${found.interrupted}`);
      return 1;
    }
    lists = [...found.lines, ...hintLines(excludeLists(card))];
  }
  const misses = guardMisses({ card, policyText, exists: (p) => lstatType(path.join(workingCopy, p)).type !== 'missing' });
  const passed = testsPassed && !misses.length;
  const release = deps.engineVersion();
  say(`engine sandbox (macOS) · engine ${release} - ${passed ? 'passed' : 'failed'}`);
  say(releaseLine({ branch: defaultBranch(deps, gitEnv, source), lastGreen, release }));
  if (failingTotals) say('  the command passed but its output reports failing tests');
  for (const line of [...lists, ...misses]) say(line);
  return passed ? 0 : 1;
}

async function runSandboxCheck({ lastGreen = null, command = null, log = null } = {}, given = {}) {
  const deps = withDefaults(given);
  const home = homeOf(deps.env);
  let scrub = edgeScrubber({ checkout: deps.source, home });
  const printed = [];
  // A line handed as { scrubbed } was scrubbed, then cut, by its maker; it is not scrubbed twice.
  const say = (line) => {
    const text = typeof line === 'object' && line !== null ? line.scrubbed : scrub(line);
    printed.push(text);
    deps.stdout(`${text}\n`);
  };
  const hasLog = log !== null && log !== undefined;
  const outputText = () => (state.output ? `${state.output}\n` : '');
  const state = {
    root: null, output: '', scrub: (text) => scrub(text),
    rescrub: (clone, checkout = deps.source) => { scrub = edgeScrubber({ clone, checkout, home }); },
    // A failure here is not reported: the closing write below rewrites the whole log, and its failure is the one that counts.
    logOutput: () => {
      if (!hasLog) return;
      try { deps.writeFile(log, outputText()); } catch { /* the closing write decides */ }
    },
  };
  let code;
  if (deps.platform !== 'darwin') {
    say("engine sandbox: the engine's test sandbox exists on macOS only");
    code = 2;
  } else {
    try {
      code = await cloneAndRun({ lastGreen, command }, deps, state, say);
    } catch (err) {
      say(`engine sandbox: the tests could not be run: ${flat(describe(err))}`);
      code = 2;
    } finally {
      if (state.root !== null) {
        try {
          deps.rm(state.root);
        } catch (err) {
          say(`engine sandbox: the temporary tree could not be removed: ${err.code || flat(describe(err))}`);
          if (code === 0) code = 2;
        }
      }
    }
  }
  if (hasLog) {
    try {
      deps.writeFile(log, `${outputText()}${printed.map((l) => `${l}\n`).join('')}`);
    } catch (err) {
      say(`engine sandbox: the log file could not be written: ${err.code || flat(describe(err))}`);
      if (code === 0) code = 2;
    }
  }
  return code;
}

// engine.js's row: a signal stops the run the way an engine restart does (interrupted, exit 1), through engine.js's own
// onSignal, whose handler is removed when the run ends.
async function runSandboxVerb(args, deps) {
  const flags = parseSandboxArgs(args);
  if (flags === null || flags.help) {
    deps.stdout(`${USAGE_SANDBOX}\n`);
    return flags === null ? 2 : 0;
  }
  const controller = new AbortController();
  const off = typeof deps.onSignal === 'function' ? deps.onSignal(() => controller.abort('engine-restart')) : () => {};
  try {
    return await runSandboxCheck(
      { lastGreen: flags.lastGreen, command: flags.command, log: flags.log },
      { ...deps, source: deps.cwd(), signal: controller.signal },
    );
  } finally {
    off();
  }
}

module.exports = {
  ITEM_FOLDER_MIN, REPO_NAME, ITEM_NUMBER, COMMAND_OUTPUT, FAILING_TOTALS, MAX_LISTED, LAST_LINES, USAGE_SANDBOX, RERUN_POOL, CLONE_TIMEOUT_MS,
  engineDirFor, parseSandboxArgs, releaseLine, edgeScrubber, defaultSandboxDeps, runSandboxCheck, runSandboxVerb,
  excludeLists, guardMisses, listLines, hintLines, rerunnable, lastLines,
};
