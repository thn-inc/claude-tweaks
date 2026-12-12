'use strict';
// The repository base state (#7000): `bases.json` in the engine folder, one entry per repository with the last base that
// passed on this machine (`lastPass`) and, while main fails here, the failing state (`failing`). This part is the file's
// reads and writes, the machine facts, the verdict key and the `engine status` block; it runs no git and no test.
// Nothing but this engine reads the file (an older release ignores it). A file that does not parse, or whose `v` is not 1,
// reads as empty, is said once per process, and is never written over.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const files = require('./files');
const { run: execRun } = require('../engine-exec/exec');
const { readAll, itemOf } = require('./checkpoint');

const BASES_FILE = 'bases.json';
const BASE_RETRY_MS = 3600000;

const noSay = () => {};
const said = new Set();
const sayOnce = (say, key, text) => { if (said.has(key)) return; said.add(key); say(text); };

const emptyState = () => ({ v: 1, repos: {} });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fileOf = (dir) => path.join(dir, BASES_FILE);

// -> { state, blocked }: blocked is true for a file that exists but may not be read or written over.
function load(dir, say) {
  const file = fileOf(dir);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) {
    if (err && err.code === 'ENOENT') return { state: emptyState(), blocked: false };
    sayOnce(say, file + ':unreadable', `${BASES_FILE} cannot be read: the engine treats it as empty and leaves it alone`);
    return { state: emptyState(), blocked: true };
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = undefined; }
  if (parsed === undefined || !isObject(parsed)) {
    sayOnce(say, file + ':unparseable', `${BASES_FILE} does not parse: the engine treats it as empty and leaves it alone`);
    return { state: emptyState(), blocked: true };
  }
  if (parsed.v !== 1 || !isObject(parsed.repos)) {
    sayOnce(say, file + ':version', `${BASES_FILE} is of another version: the engine treats it as empty and leaves it alone`);
    return { state: emptyState(), blocked: true };
  }
  return { state: parsed, blocked: false };
}

const readBases = (dir, { say = noSay } = {}) => load(dir, say).state;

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

// A pass is the newest in time, whichever base it ran: an older one does not replace it. A recorded pass made with another
// command counts as none, so it is replaced.
function recordPass(dir, repo, { base, endedAt, command, install = null, machine }, { say = noSay } = {}) {
  return update(dir, repo, say, (entry) => {
    const kept = comparablePass(entry, { command, install });
    if (kept && !(timeOf(endedAt) > timeOf(kept.at))) return false;
    entry.lastPass = { base, at: files.isoOf(timeOf(endedAt)), command, install, machine };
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

// The machine's facts: git's version (null when unreadable), the system as os.release()'s major.minor, node without the "v".
function machineFacts({ run = (file, args) => execRun(file, args, { env: { PATH: process.env.PATH || '' } }), release = os.release, version = process.version } = {}) {
  let git = null;
  try {
    const out = run('git', ['--version']);
    const m = out && out.code === 0 ? /git version (\d+(?:\.\d+)+)/.exec(String(out.stdout)) : null;
    if (m) git = m[1];
  } catch { /* unreadable: null */ }
  const sys = /^(\d+)\.(\d+)/.exec(String(release()));
  return { git, system: sys ? `${sys[1]}.${sys[2]}` : null, node: String(version).replace(/^v/, '') };
}

// A failing line up to its failure text: the file and the test name, without the runner's marker, duration or directive.
function testIdOf(line) {
  return String(line).trim()
    .replace(/^not ok \d+ - /, '').replace(/^✖ /, '')
    .replace(/\s+#.*$/, '').replace(/\s+\(\d+(?:\.\d+)?ms\)$/, '').trim();
}
const idSet = (lines) => [...new Set((lines || []).map(testIdOf))].sort();
const verdictKey = (failure, lines) => [failure, ...idSet(lines)].join('\n');
const failingCount = (lines) => idSet(lines).length;

// Item folders of this repository the engine holds on this machine: a checkpoint that reads and has not ended.
function itemsHeld(dir, repo) {
  return readAll(dir, { accept: (cp) => !cp.ending && (itemOf(cp.item) || {}).repo === repo }).length;
}

const sha7 = (sha) => String(sha).slice(0, 7);
const dayOf = (at) => String(at).slice(0, 10);

function factLines(then, now) {
  const parts = [];
  const show = (v) => (v === null || v === undefined ? 'unknown' : v);
  for (const [key, label] of [['git', 'git'], ['system', 'the system'], ['node', 'node']]) {
    const a = then ? then[key] : undefined;
    const b = now ? now[key] : undefined;
    if ((a === undefined ? null : a) !== (b === undefined ? null : b)) parts.push(`${label} ${show(a)} → ${show(b)}`);
  }
  return parts;
}

// The block `engine status` prints for a failing repository (no issue line: that is another part's). machineThen is the last
// pass's facts with its `at`; machineNow the facts now.
function failingBlock(repo, failing, held) {
  const n = failingCount(failing.tests);
  const first = failing.failure === 'install'
    ? `setup · ${repo}: main at ${sha7(failing.base)} fails its install step on this machine`
    : `setup · ${repo}: main at ${sha7(failing.base)} fails ${n} tests on this machine`;
  const lp = failing.lastPassed ? sha7(failing.lastPassed) : null;
  const keep = `  the engine starts no visit in this repository · ${held === 1 ? '1 item keeps its' : `${held} items keep their`} place, with no question`;
  const again = '  it tests main again after every merge, and every hour';
  if (failing.changed === 'machine') {
    const run = failing.lastPassedRun;
    const now = run && run.same === false ? `fails ${run.tests} now` : `fails the same ${n} now`;
    const then = failing.machineThen;
    const day = then && then.at ? dayOf(then.at) : '';
    const diff = factLines(then, failing.machineNow);
    return [
      first,
      `  the last base that passed here, ${lp}, ${now}: this machine changed, not main`,
      diff.length ? `  differs from the last pass, on ${day}: ${diff.join(' · ')}` : `  no recorded fact differs from the last pass, on ${day}`,
      '  the engine starts no visit in this repository until a base passes here · it tries again every hour',
    ];
  }
  const second = failing.changed === 'main'
    ? `  the last base that passed here, ${lp}, still passes: main changed`
    : lp
      ? `  the last base that passed here, ${lp}, could not be run again: the engine cannot tell whether main or this machine changed`
      : '  no base has passed on this machine yet: the engine cannot tell whether main or this machine changed';
  return [first, second, keep, again];
}

// The event's text: the block's first line without its "setup · {repo}: " lead, then its second line trimmed.
function waitingText(failing) {
  const lines = failingBlock('', failing, 0);
  return `${lines[0].slice('setup · : '.length)}; ${lines[1].trim()}`;
}
const clearedText = (base) => `main at ${sha7(base)} passes on this machine: the engine goes on in this repository`;

// bases/{owner}-{name}: the repository's own folder (its working copy is bases/{owner}-{name}/work).
const baseDirOf = (dir, repo) => path.join(dir, 'bases', String(repo).replace('/', '-'));

module.exports = {
  BASE_RETRY_MS, BASES_FILE, readBases, recordPass, comparablePass, recordFailing, clearFailing, failingOf, machineFacts,
  testIdOf, verdictKey, failingCount, itemsHeld, failingBlock, waitingText, clearedText, baseDirOf,
};
