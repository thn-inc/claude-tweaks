'use strict';

// bin/lib/hooks/test-route-gate.js — the prefilter's test-call reading (#6630, Planning Decision 1):
// `mayStartTest` answers whether a Bash call may start a test, so bash-prefilter.js sends it to the full
// handler, where test-route.js's `decide` makes the real call. A superset by design: any doubt, a throw
// included, reads as true. Split out of test-route.js so a pre-tool-use Bash call that starts no test
// loads only this module and the session store (test-route-session.js), never the decision module.
//
// The caller hands in the words it already read (`words`, one commandWords set per reading) and its
// `commandWords` for the declared words, so this module never requires bash-prefilter.js (no cycle).
// `checkoutRoot` lives here because the gate keys the declared-words cache on it; test-route.js
// requires it from here.
//
// Top-level requires stay at fs, path and ./test-route-session (fs, path and ../session-tmp at its
// top); ../path-guard loads only inside checkoutRoot's walk. No `process.env`, `process.cwd()`, `os.tmpdir()`
// or `os.homedir()`: a missing `env` reads as true.

const fs = require('fs');
const path = require('path');
const { requireEnv, isPlainObject, readSession } = require('./test-route-session');

// Every word a call that may start a test holds: the known runners and their fronts, the routed
// program, the bypass variable, and the shells and interpreters the script step reads through. The
// prefilter tests a call's words against these plus the declared first words.
const TRIGGER_WORDS = Object.freeze([
  'vitest', 'jest', 'mocha', 'pytest', 'node', 'cargo', 'go', 'npx', 'npm', 'pnpm', 'yarn', 'bunx', 'ct-test-run', 'CT_TEST_RUN_DIRECT',
  'sh', 'bash', 'zsh', 'dash', 'python', 'python3', 'source', '.',
]);

// The canonical root of the checkout `dir` sits in: from `dir`'s canonical path up to the nearest
// `.git` entry (a directory, or the file a linked worktree holds). null when `dir` does not resolve,
// no `.git` is found, or a lookup fails with anything but "missing". `realpath` and `lstatType`
// (path-guard's shape: `(p) -> { type }`) replace the file-system answers in tests.
//
// One full-path hook call asks it for the same folder several times (the gate's cache read, decide's
// checkout step, routeBash's log target), each a realpath and a `.git` lstat walk. Each hook call is
// its own process, so the answer is kept for the process, per `pathImpl` and `dir`; a call with an
// injected `realpath` or `lstatType` is never kept, and resetCheckoutRootMemo empties the memo for
// in-process tests that change a folder's `.git` between calls.
const rootMemo = new Map();

function resetCheckoutRootMemo() {
  rootMemo.clear();
}

function checkoutRoot(dir, { pathImpl = path, realpath, lstatType: lstatImpl } = {}) {
  if (typeof dir !== 'string' || !pathImpl.isAbsolute(dir)) return null;
  let memo = null;
  if (!realpath && !lstatImpl) {
    if (!rootMemo.has(pathImpl)) rootMemo.set(pathImpl, new Map());
    memo = rootMemo.get(pathImpl);
    if (memo.has(dir)) return memo.get(dir);
  }
  const root = walkToGit(dir, pathImpl, realpath, lstatImpl);
  if (memo) memo.set(dir, root);
  return root;
}

function walkToGit(dir, pathImpl, realpath, lstatImpl) {
  const { lstatType, canonicalRealpath } = require('../path-guard');
  const typeOf = lstatImpl || lstatType;
  let at = canonicalRealpath(dir, realpath ? { realpath } : {});
  if (!at) return null;
  for (;;) {
    const { type } = typeOf(pathImpl.join(at, '.git'));
    if (type === 'directory' || type === 'file' || type === 'symlink') return at;
    if (type !== 'missing') return null;
    const up = pathImpl.dirname(at);
    if (up === at) return null;
    at = up;
  }
}

const SEGMENT_SPLIT_RE = /[;&|()\n`]/;
const PREFILTER_SKIP_WORDS = new Set(['!', 'if', 'then', 'else', 'elif', 'while', 'until', 'do', 'time', '{']);
const POSITION_ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const DIRECTORY_WORDS = Object.freeze(['cd', 'pushd', 'popd']);
const TRIGGER_SET = new Set([...TRIGGER_WORDS, ...DIRECTORY_WORDS]);

// Whether some segment's program word holds a `/` (a script path: decide's script step reads it).
function programHoldsSlash(text) {
  for (const seg of text.split(SEGMENT_SPLIT_RE)) {
    for (const word of seg.split(/[ \t\r\f\v]+/)) {
      if (!word || POSITION_ASSIGNMENT_RE.test(word) || PREFILTER_SKIP_WORDS.has(word)) continue;
      if (word.includes('/')) return true;
      break;
    }
  }
  return false;
}

// The declared words of every cache entry when the payload's checkout has a current entry, else
// null (a miss: no session id, no readable session file, no entry keyed by exactly the cwd's
// canonical checkout root, or a declaration whose mtime or size differs from the entry's; a payload
// with no absolute cwd misses too). An absolute cwd in no checkout is a hit with no declared words:
// decide declares nothing there, and a `cd`/`pushd`, a program word holding `/` and every trigger
// word still send the call full.
function cachedDeclaredWords(input, env, lstat) {
  if (typeof input.cwd !== 'string' || !path.isAbsolute(input.cwd)) return null;
  const root = checkoutRoot(input.cwd);
  if (root === null) return [];
  const session = readSession(input.session_id, env);
  const map = session && isPlainObject(session.declaredWords) ? session.declaredWords : null;
  if (!map) return null;
  if (!Object.prototype.hasOwnProperty.call(map, root)) return null;
  const entry = map[root];
  if (!isPlainObject(entry) || typeof entry.decl !== 'string') return null;
  let mtimeMs = null;
  let size = null;
  try {
    const st = lstat(entry.decl);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch {
    // missing: the entry must record no file either
  }
  if (entry.mtimeMs !== mtimeMs || entry.size !== size) return null;
  const words = [];
  for (const e of Object.values(map)) if (isPlainObject(e) && Array.isArray(e.words)) words.push(...e.words);
  return words;
}

// Whether a Bash call may start a test, so the prefilter sends it to the full handler: any trigger
// word, a `cd`/`pushd`/`popd` word, a segment program word holding `/`, a cached declared word, or
// any cache miss. A superset by design; a throw reads as true. `words` is the caller's commandWords
// sets, one per reading (shouldRunFull's one scan), and `commandWords` its word reader, used on the
// declared words; a call without either reads as true.
function mayStartTest(input, { env, lstat = fs.lstatSync, words, commandWords } = {}) {
  try {
    const typed = input && input.tool_input && input.tool_input.command;
    if (typeof typed !== 'string') return true;
    if (!Array.isArray(words) || typeof commandWords !== 'function') return true;
    const command = typed.replace(/\0/g, '');
    const readings = command.includes('\\\n')
      ? [command, command.replace(/(\\+)\n/g, (run, slashes) => (slashes.length % 2 ? slashes.slice(0, -1) : run))]
      : [command];
    if (words.some((set) => [...set].some((w) => TRIGGER_SET.has(w)))) return true;
    if (readings.some(programHoldsSlash)) return true;
    const declared = cachedDeclaredWords(input, requireEnv(env, 'test-route mayStartTest'), lstat);
    if (declared === null) return true;
    const known = new Set();
    for (const word of declared) for (const w of commandWords(word)) known.add(w);
    return words.some((set) => [...set].some((w) => known.has(w)));
  } catch {
    return true;
  }
}

module.exports = { mayStartTest, cachedDeclaredWords, checkoutRoot, resetCheckoutRootMemo, TRIGGER_WORDS, DIRECTORY_WORDS };
