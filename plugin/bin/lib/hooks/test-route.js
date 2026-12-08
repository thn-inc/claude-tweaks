'use strict';

// bin/lib/hooks/test-route.js — the test-route decision (#6630).
//
// `decide(payload, deps)` reads one Bash PreToolUse payload and answers what the hook does with it:
//   route   a declared test command at a command position gets `ct-test-run -- ` put before it,
//           everything else as typed (`command` is the whole new line)
//   refuse  a shape the hook cannot route (the wrapper and script steps)
//   bypass  the call sets CT_TEST_RUN_DIRECT=1: left as typed, logged as a bypass
//   leave   left as typed; with a `reason` (one of REASONS.unrouted) when the call is a test call
//           the hook logs as unrouted, with none when there is nothing to log
// `spelling` names the test command (cut at 80 characters), `worktree` the checkout it runs in when
// that is known, and `declared` the declared-words cache entry for the payload cwd's checkout
// (Planning Decision 1), which the caller writes to the session file.
//
// Decline on doubt: every answer the text and the file system cannot prove leaves the call as
// typed. A rewrite is accepted only after the rewritten line is walked again and every segment's
// tokens equal the typed line's with `ct-test-run`, `--` put before each routed command and nothing
// else changed (rewriteLine). `decide` never emits a permission decision: a rewrite carries no
// `permissionDecision`, and the repository's rule `Bash(ct-test-run:*)` is what lets a routed call
// run without a prompt in the modes that ask.
//
// The permission modes (PERMISSION_MODES): `bypassPermissions` was observed in real PreToolUse
// payloads (docs/reference/pretooluse-agent-tool-probe.md); `default`, `acceptEdits`, `plan`,
// `auto` and `dontAsk` come from Claude Code's documentation. Release one's acceptance check runs a
// routed call in each mode and moves a mode it finds wrong. A payload with no `permission_mode`, or
// one not listed, is left as typed with reason `unknown-mode`.
//
// The steps run in the order of STEPS: bypass, checkout, scan, wrapper, script, route, notice.
// Release two's `ct-whole-suite` refusal goes between scan and wrapper; that one acts only on a
// segment whose program is `ct-whole-suite`, which no declared command is, so today such a line is
// left alone with nothing logged.
//
// The two refusals are denies, so each fails open on every answer it cannot prove (a wrapped
// declared command whose checkout is unknown is left with `checkout-unknown`; a script whose cwd,
// path or text cannot be worked out is allowed with nothing logged):
//   wrapper  a declared command started by `time`, `nice` or `env` (the prefix words commandWord
//            reads past), `timeout`/`gtimeout`, `xargs`, or the `-c` text of `sh`, `bash`, `zsh` or
//            `dash` (walked with the same walk, at most MAX_WRAPPER_DEPTH deep). Behind any other
//            prefix word (`sudo`, `nohup`, `exec`, `command`, `!`, …), `parallel` or `find -exec`
//            it is left with nothing logged, and never routed.
//   script   a call whose program, or the first operand of an interpreter (SCRIPT_INTERPRETERS),
//            is a script outside the checkout, at most SCRIPT_MAX_BYTES, that starts a declared
//            command itself (Planning Decision 5 as the controller amended it): in a shell script
//            at a command position outside a comment, in a JS or Python script inside a string
//            argument of a process-start call; any other kind, or any doubt, is allowed. A nested
//            `source`, `cd` or `exec` inside the script is not followed. A script call behind any
//            prefix word commandWord reads past (`sudo`, `nohup`, `exec`, `time`, `env`, …) is left
//            with nothing logged.
// A `-c` text's own segments run where their own cwd is: a declared command there whose checkout is
// unknown is left with `checkout-unknown`, and one in another checkout is matched against that
// checkout's declaration and named as the worktree.
// With routing off for the session, a shape either step would refuse is left as typed with
// `routing-off` instead: the command or line a refusal prints would not be routed either.
//
// Where a segment runs (Planning Decision 4): the walk's cwd for it, moved by each literal `cd`. Its
// checkout is unknown, and a declared or runner command there is left with `checkout-unknown`, when
// the walk hands it no cwd (a `cd "$VAR"`, `cd $(…)`, `cd -`, a bare `cd`, `cd ~…`), its cwd does not
// resolve to an existing directory, a `pushd` or `popd`, or a `cd` whose typed words hold an unquoted
// glob character (cdGlobs), came before it,
// its visits sit in two different checkouts (`&&`/`||` branches, a `case`, a brace group), or the
// walk passed its cwd cap (git-command.js's CWD_SET_CAP). Past that cap the walk has lost the cwd;
// this module never reads a `lost` stand-in path: it asks for no `keepLost`, notes the collapse
// through `overflowCwd`, and declines every declared or runner command in such a line. A literal path
// through a symlink resolves with `canonicalRealpath` and counts as known.
//
// Top-level requires stay at fs, path, ./git-command and ../session-tmp: bash-prefilter.js loads this
// module on every Bash call. Every other module is required inside the function that needs it. No
// `process.env`, `process.cwd()`, `os.tmpdir()` or `os.homedir()`: the env, the home folder and every
// file answer come in through `deps`, and a missing `env` throws.

const fs = require('fs');
const path = require('path');
const { forEachShellSegment, commandWord, STRIPPED_PREFIX_WORDS } = require('./git-command');
const { envTmpdir, resolveSessionId } = require('../session-tmp');

const RULE = 'Bash(ct-test-run:*)';
const ROUTE_WORDS = Object.freeze(['ct-test-run', '--']);
const ROUTE_PREFIX = `${ROUTE_WORDS.join(' ')} `;
const BYPASS_ASSIGNMENT = 'CT_TEST_RUN_DIRECT=1';
const BYPASS_LINE_RE = /^[ \t]*CT_TEST_RUN_DIRECT=1[ \t]+(\S[\s\S]*)$/;
const MAX_LINE = 65536;
const SPELLING_MAX = 80;
const SETTINGS_MAX_BYTES = 1048576;
const SESSION_ID_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const GLOB_CHAR_RE = /[*?[]/;

const PERMISSION_MODES = Object.freeze({
  default: Object.freeze({ routes: 'always', known: 'docs' }),
  acceptEdits: Object.freeze({ routes: 'always', known: 'docs' }),
  plan: Object.freeze({ routes: 'always', known: 'docs' }),
  bypassPermissions: Object.freeze({ routes: 'always', known: 'observed' }),
  auto: Object.freeze({ routes: 'with-rule', known: 'docs' }),
  dontAsk: Object.freeze({ routes: 'with-rule', known: 'docs' }),
});

// Keyed by the cost-log event each reason is logged under (Planning Decision 12).
const REASONS = Object.freeze({
  unrouted: Object.freeze([
    'unread-line', 'checkout-unknown', 'routing-off', 'no-permission-rule', 'unknown-mode', 'not-declared', 'rewrite-unverified',
    'invalid-declaration',
  ]),
  refused: Object.freeze(['wrapper', 'script']),
  bypass: Object.freeze(['bypass']),
});

// Every word a call that may start a test holds: the known runners and their fronts, the routed
// program, the bypass variable, and the shells and interpreters the script step reads through. The
// prefilter tests a call's words against these plus the declared first words.
const TRIGGER_WORDS = Object.freeze([
  'vitest', 'jest', 'mocha', 'pytest', 'node', 'cargo', 'go', 'npx', 'npm', 'pnpm', 'yarn', 'bunx', 'ct-test-run', 'CT_TEST_RUN_DIRECT',
  'sh', 'bash', 'zsh', 'dash', 'python', 'python3', 'source', '.',
]);

function requireEnv(env, who) {
  if (env === null || typeof env !== 'object') throw new TypeError(`${who}: env is required`);
  return env;
}

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function cut(text) {
  return text.length > SPELLING_MAX ? text.slice(0, SPELLING_MAX) : text;
}

// --- the session file ---

// The session's file under envTmpdir(env), or null for an empty id or one that is not a plain name.
function sessionFilePath(sessionId, env) {
  requireEnv(env, 'test-route');
  const id = resolveSessionId(sessionId);
  if (!id || !SESSION_ID_RE.test(id)) return null;
  return path.join(envTmpdir(env), `claude-tweaks-test-route-${id}.json`);
}

// The session file's object, or null when it is missing, not JSON or not an object.
function readSession(sessionId, env) {
  const file = sessionFilePath(sessionId, env);
  if (!file) return null;
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

// Read-modify-write of the session file with `patch` merged over what is there. A `routing: "off"`
// already there stays off whatever the patch says (Planning Decision 13). false on any failure.
function writeSession(sessionId, env, patch) {
  const file = sessionFilePath(sessionId, env);
  if (!file || !isPlainObject(patch)) return false;
  try {
    const current = readSession(sessionId, env) || {};
    const next = { ...current, ...patch };
    if (current.routing === 'off') next.routing = 'off';
    const { writeFileAtomic } = require('../atomic-write');
    writeFileAtomic(file, `${JSON.stringify(next)}\n`);
    return true;
  } catch {
    return false;
  }
}

// --- the permission rule ---

// A regular file's text when it is at most `maxBytes`, else null.
function readFileCapped(abs, maxBytes) {
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > maxBytes) return null;
    return fs.readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
}

function userSettingsFile(env, homeDir, pathImpl) {
  const config = typeof env.CLAUDE_CONFIG_DIR === 'string' ? env.CLAUDE_CONFIG_DIR.trim() : '';
  if (config) return pathImpl.join(config, 'settings.json');
  let home = null;
  try {
    home = typeof homeDir === 'function' ? homeDir() : null;
  } catch {
    home = null;
  }
  return typeof home === 'string' && home ? pathImpl.join(home, '.claude', 'settings.json') : null;
}

function textHoldsRule(text) {
  if (typeof text !== 'string') return false;
  try {
    const json = JSON.parse(text);
    const allow = isPlainObject(json) && isPlainObject(json.permissions) ? json.permissions.allow : null;
    return Array.isArray(allow) && allow.includes(RULE);
  } catch {
    return false;
  }
}

// Whether `permissions.allow` holds the exact string RULE in the checkout's `.claude/settings.json`,
// its `.claude/settings.local.json`, or the user's settings file (`settings.json` under
// CLAUDE_CONFIG_DIR when set, else under `<homeDir()>/.claude`). A missing or non-JSON file holds none.
function holdsRule(root, { env, homeDir, readFile = readFileCapped, pathImpl = path } = {}) {
  requireEnv(env, 'test-route holdsRule');
  const files = [];
  if (typeof root === 'string' && root) {
    files.push(pathImpl.join(root, '.claude', 'settings.json'), pathImpl.join(root, '.claude', 'settings.local.json'));
  }
  const user = userSettingsFile(env, homeDir, pathImpl);
  if (user) files.push(user);
  return files.some((file) => textHoldsRule(readFile(file, SETTINGS_MAX_BYTES)));
}

// --- checkouts and declarations ---

// The canonical root of the checkout `dir` sits in: from `dir`'s canonical path up to the nearest
// `.git` entry (a directory, or the file a linked worktree holds). null when `dir` does not resolve,
// no `.git` is found, or a lookup fails with anything but "missing".
function checkoutRoot(dir, { pathImpl = path, realpath } = {}) {
  if (typeof dir !== 'string' || !pathImpl.isAbsolute(dir)) return null;
  const { lstatType, canonicalRealpath } = require('../path-guard');
  let at = canonicalRealpath(dir, realpath ? { realpath } : {});
  if (!at) return null;
  for (;;) {
    const { type } = lstatType(pathImpl.join(at, '.git'));
    if (type === 'directory' || type === 'file' || type === 'symlink') return at;
    if (type !== 'missing') return null;
    const up = pathImpl.dirname(at);
    if (up === at) return null;
    at = up;
  }
}

// One checkout's declaration (readTestRuns' outcome) plus its declared-words cache entry. The
// declaration file is stat-ed before it is read, so a change between the two leaves an entry whose
// size or mtime no longer matches, and the next prefilter read misses.
function readCheckout(root, s) {
  const decl = s.pathImpl.join(root, '.claude-tweaks', 'verify-scope.json');
  let mtimeMs = null;
  let size = null;
  try {
    const st = fs.lstatSync(decl);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch {
    // missing or unreadable: the entry records no file
  }
  let outcome;
  try {
    outcome = s.readTestRuns(root);
  } catch (err) {
    outcome = { status: 'invalid', errors: [String(err && err.message ? err.message : err)] };
  }
  if (!isPlainObject(outcome)) outcome = { status: 'invalid', errors: ['test-runs: no outcome'] };
  const { splitWords } = require('../test-runs/declared');
  const words = outcome.status === 'declared' && Array.isArray(outcome.commands)
    ? [...new Set(outcome.commands.map((c) => splitWords(c && c.run)[0]).filter(Boolean))]
    : [];
  return { ...outcome, entry: { root, decl, mtimeMs, size, words } };
}

function checkoutOf(root, s) {
  if (root === null) return { status: 'no-declaration', entry: null };
  if (!s.checkouts.has(root)) s.checkouts.set(root, readCheckout(root, s));
  return s.checkouts.get(root);
}

// Whether a `cd` segment's words, as typed, hold a glob character bash expands: an unquoted,
// unescaped `*`, `?` or `[` (span kind `b`) in any word after the `cd`. Read from the typed words, never
// from the resolved cwd, so a glob character in the payload cwd's own path (a folder name) is not
// one, and a `cd` that spells that path out again is.
function cdGlobs(seg) {
  const { quoting } = seg.visits[0];
  for (let i = seg.read.index + 1; i < quoting.raw.length; i += 1) {
    const word = quoting.raw[i];
    const kinds = quoting.spanKinds[i] || '';
    for (let k = 0; k < word.length; k += 1) if (kinds[k] === 'b' && GLOB_CHAR_RE.test(word[k])) return true;
  }
  return false;
}

// The checkout a cwd the walk handed over sits in, or null when it is unknown (Planning Decision 4).
function cwdCheckout(cwd, s) {
  if (typeof cwd !== 'string' || !s.pathImpl.isAbsolute(cwd)) return null;
  if (s.cwds.has(cwd)) return s.cwds.get(cwd);
  const { canonicalRealpath } = require('../path-guard');
  const real = canonicalRealpath(cwd, s.realpath ? { realpath: s.realpath } : {});
  const root = real && s.isDirectory(real) ? s.checkoutRoot(real) : null;
  s.cwds.set(cwd, root || null);
  return root || null;
}

// --- the shell walk ---

// Every handler call of the shared walk, in order, and whether the walk passed its cwd cap.
function walkLine(command, cwd, pathImpl) {
  const visits = [];
  let lost = false;
  const overflowCwd = () => {
    lost = true;
    return undefined;
  };
  forEachShellSegment(command, cwd, (t, effCwd, quoting, again) => {
    visits.push({ t: t.slice(), effCwd, again: !!again, quoting });
  }, { pathImpl, overflowCwd });
  return { visits, lost };
}

// The walk's visits grouped per segment: a repeat visit (the walk's fourth argument) belongs to the
// segment visited just before it.
function groupSegments(visits) {
  const segments = [];
  for (const visit of visits) {
    if (visit.again && segments.length) segments[segments.length - 1].visits.push(visit);
    else segments.push({ visits: [visit] });
  }
  return segments;
}

function isPrefixWord(word) {
  if (STRIPPED_PREFIX_WORDS.includes(word)) return true;
  return word.includes('/') && STRIPPED_PREFIX_WORDS.includes(word.slice(word.lastIndexOf('/') + 1));
}

// A segment's program: its index in the tokens, its words from there on, whether a stripped prefix
// word (`time`, `env`, `nice`, `sudo`, `!`, …) stands before it, and whether a CT_TEST_RUN_DIRECT=1
// assignment does. null when the segment runs no command.
function readProgram(visit) {
  const { t, quoting, effCwd } = visit;
  const lead = commandWord(t, quoting, effCwd);
  if (lead.index < 0 || lead.index >= t.length) return null;
  const before = t.slice(0, lead.index);
  return {
    index: lead.index,
    program: t[lead.index],
    words: t.slice(lead.index),
    prefixed: lead.dir !== effCwd || before.some(isPrefixWord),
    bypass: before.includes(BYPASS_ASSIGNMENT),
  };
}

// Whether some segment of `command` runs ct-test-run as its program word, with `--` as the next word
// when `routed`: the routed rewrite's shape (`cd sub && ct-test-run -- npm test` included), never a
// ct-test-run word in an argument or a quoted string. false on any doubt (a walk that throws). The
// failure and denial hooks read it, so a call that only names ct-test-run turns nothing off.
function runsTestRun(command, { cwd, routed = false, pathImpl = path } = {}) {
  if (typeof command !== 'string') return false;
  try {
    const dir = typeof cwd === 'string' && pathImpl.isAbsolute(cwd) ? cwd : pathImpl.resolve(pathImpl.sep);
    return walkLine(command.replace(/\0/g, ''), dir, pathImpl).visits.some((visit) => {
      const read = readProgram(visit);
      return !!read && read.program === ROUTE_WORDS[0] && (!routed || read.words[1] === ROUTE_WORDS[1]);
    });
  } catch {
    return false;
  }
}

// --- the runner notice ---

const RUNNER_WORDS = new Set(['vitest', 'jest', 'mocha', 'pytest']);
const SPELLING_TAIL_RE = /^[a-z][a-z:-]*$/;
const NODE_VALUE_OPTIONS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions']);
const NPX_VALUE_OPTIONS = new Set(['-p', '--package']);
const NPM_VALUE_OPTIONS = new Set(['-w', '--workspace', '--prefix']);
const PNPM_VALUE_OPTIONS = new Set(['--filter', '-F', '-C', '--dir']);
const YARN_VALUE_OPTIONS = new Set(['--cwd']);

function skipOptions(words, i, valueOptions) {
  while (i < words.length && words[i].startsWith('-') && words[i] !== '-') {
    if (words[i] === '--') return i + 1;
    i += valueOptions.has(words[i]) ? 2 : 1;
  }
  return i;
}

const isRunner = (word) => typeof word === 'string' && RUNNER_WORDS.has(word);
const isTestScript = (word) => typeof word === 'string' && word.startsWith('test');

// The index of the runner word in `words` (a segment's words from its program on): a known runner,
// `node --test`, `cargo test`, `go test`, a runner behind npx, bunx, `npm exec`, pnpm or yarn (their
// options and `exec`/`dlx` skipped), or a package script whose name starts with `test`. -1 for none.
function runnerIndex(words) {
  const first = words[0];
  if (RUNNER_WORDS.has(first.slice(first.lastIndexOf('/') + 1))) return 0;
  if (first === 'node') {
    for (let i = 1; i < words.length && words[i].startsWith('-') && words[i] !== '--';) {
      if (words[i] === '--test') return i;
      i += NODE_VALUE_OPTIONS.has(words[i]) ? 2 : 1;
    }
    return -1;
  }
  if (first === 'cargo' || first === 'go') return words[1] === 'test' ? 1 : -1;
  if (first === 'npx' || first === 'bunx') {
    const i = skipOptions(words, 1, NPX_VALUE_OPTIONS);
    return isRunner(words[i]) ? i : -1;
  }
  if (first === 'npm' || first === 'pnpm' || first === 'yarn') {
    const valueOptions = { npm: NPM_VALUE_OPTIONS, pnpm: PNPM_VALUE_OPTIONS, yarn: YARN_VALUE_OPTIONS }[first];
    const i = skipOptions(words, 1, valueOptions);
    const sub = words[i];
    if (sub === 'run' || sub === 'run-script') {
      const j = skipOptions(words, i + 1, valueOptions);
      return isTestScript(words[j]) ? j : -1;
    }
    if (sub === 'exec' || (first === 'npm' && sub === 'x') || (first !== 'npm' && sub === 'dlx')) {
      const j = skipOptions(words, i + 1, first === 'npm' ? NPX_VALUE_OPTIONS : valueOptions);
      return isRunner(words[j]) ? j : -1;
    }
    if (first === 'npm') return sub === 'test' ? i : -1;
    return isTestScript(sub) || isRunner(sub) ? i : -1;
  }
  return -1;
}

// The runner notice's spelling: the words from the program through the runner word, plus one
// following word of lowercase letters, `:` and `-`. null when the words start no runner.
function runnerSpelling(words) {
  const at = runnerIndex(words);
  if (at < 0) return null;
  const tail = words[at + 1];
  return cut(words.slice(0, at + 1).join(' ') + (typeof tail === 'string' && SPELLING_TAIL_RE.test(tail) ? ` ${tail}` : ''));
}

// --- placement: where each routed command starts in the typed text ---

const LEX_BREAK = new Set([' ', '\t', '\n', ';', '&', '|', '(', ')', '<', '>']);
const KEEP_POSITION = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', 'time', '{']);
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

// Past the `)` that closes the `$(` at `i`, counting parentheses only; -1 when none closes it. The
// shared walk reads a substitution as part of its word, never as segments of its own, so the
// placement skips it the same way.
function substitutionEnd(text, i) {
  let depth = 1;
  for (let j = i + 2; j < text.length; j += 1) {
    if (text[j] === '(') depth += 1;
    else if (text[j] === ')' && --depth === 0) return j + 1;
  }
  return -1;
}

function doubleQuotedEnd(text, i) {
  for (let j = i + 1; j < text.length; j += 1) {
    const c = text[j];
    if (c === '\\') j += 1;
    else if (c === '"') return j + 1;
    else if (c === '`') return -1;
    else if (c === '$' && text[j + 1] === '(') {
      const end = substitutionEnd(text, j);
      if (end < 0) return -1;
      j = end - 1;
    }
  }
  return -1;
}

function ansiQuotedEnd(text, i) {
  for (let j = i + 1; j < text.length; j += 1) {
    if (text[j] === '\\') j += 1;
    else if (text[j] === "'") return j + 1;
  }
  return -1;
}

// The end of the word starting at `i`, a `$( … )` in it included; -1 for a shape this reader does
// not follow (a backtick, an unclosed substitution, an unterminated quote or a final backslash).
function wordEnd(text, i) {
  while (i < text.length) {
    const c = text[i];
    if (LEX_BREAK.has(c)) return i;
    if (c === '\\') {
      if (i + 1 >= text.length) return -1;
      i += 2;
    } else if (c === "'") {
      const j = text.indexOf("'", i + 1);
      if (j < 0) return -1;
      i = j + 1;
    } else if (c === '"') {
      i = doubleQuotedEnd(text, i);
      if (i < 0) return -1;
    } else if (c === '`') {
      return -1;
    } else if (c === '$' && text[i + 1] === '(') {
      i = substitutionEnd(text, i);
      if (i < 0) return -1;
    } else if (c === '$' && text[i + 1] === '{') {
      const j = text.indexOf('}', i + 2);
      if (j < 0) return -1;
      i = j + 1;
    } else if (c === '$' && text[i + 1] === "'") {
      i = ansiQuotedEnd(text, i + 1);
      if (i < 0) return -1;
    } else {
      i += 1;
    }
  }
  return i;
}

// Past every pending heredoc body starting at `i` (each up to its delimiter line, leading tabs
// dropped for `<<-`); -1 when a body runs to the end of the text.
function skipHeredocBodies(text, i, pending) {
  for (const { delim, dash } of pending) {
    for (;;) {
      if (i >= text.length) return -1;
      const nl = text.indexOf('\n', i);
      const lineEnd = nl < 0 ? text.length : nl;
      let line = text.slice(i, lineEnd);
      if (dash) line = line.replace(/^\t+/, '');
      i = nl < 0 ? text.length : nl + 1;
      if (line === delim) break;
    }
  }
  pending.length = 0;
  return i;
}

// The words at command positions in `text`, each `{ start, text }` as typed, with heredoc bodies
// skipped, and whether a heredoc body runs to the end of the text (`unterminated`). null for a shape
// it does not follow. This reader only proposes offsets: rewriteLine accepts a rewrite only when the
// shared walk reads the result back as the typed line plus the inserted words, so a misread here
// declines, never routes the wrong text. Linear in the text: each character is read once, a
// `$( … )` included (substitutionEnd counts its parentheses in one pass and the read resumes after it).
function lexCommandWords(text) {
  const words = [];
  const pending = [];
  let depth = 0;
  let commandPosition = true;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\n') {
      i += 1;
      commandPosition = true;
      if (pending.length) {
        i = skipHeredocBodies(text, i, pending);
        if (i < 0) return { words, unterminated: true };
      }
    } else if (c === ' ' || c === '\t') {
      i += 1;
    } else if (c === '\\' && text[i + 1] === '\n') {
      i += 2;
    } else if (c === '#') {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
    } else if (c === ';' || c === '|' || (c === '&' && text[i + 1] !== '>')) {
      i += 1;
      if (text[i] === c || (c === '|' && text[i] === '&')) i += 1;
      commandPosition = true;
    } else if (c === '(') {
      depth += 1;
      i += 1;
      commandPosition = true;
    } else if (c === ')') {
      if (depth === 0) return null;
      depth -= 1;
      i += 1;
      commandPosition = false;
    } else if (c === '<' && text[i + 1] === '<' && text[i + 2] !== '<') {
      i += 2;
      const dash = text[i] === '-';
      if (dash) i += 1;
      while (text[i] === ' ' || text[i] === '\t') i += 1;
      const end = wordEnd(text, i);
      if (end <= i) return null;
      const delim = text.slice(i, end).replace(/['"\\]/g, '');
      if (!delim) return null;
      pending.push({ delim, dash });
      i = end;
    } else if (c === '<' || c === '>' || c === '&') {
      while (i < text.length && '<>&|'.includes(text[i])) i += 1;
      if (text[i] === '(') return null;
      while (text[i] === ' ' || text[i] === '\t') i += 1;
      const end = wordEnd(text, i);
      if (end < 0) return null;
      i = end;
    } else {
      const end = wordEnd(text, i);
      if (end <= i) return null;
      const word = text.slice(i, end);
      if (!((text[end] === '<' || text[end] === '>') && /^\d+$/.test(word)) && commandPosition) {
        words.push({ start: i, text: word });
        if (!KEEP_POSITION.has(word) && !ASSIGNMENT_RE.test(word)) commandPosition = false;
      }
      i = end;
    }
  }
  return { words, unterminated: pending.length > 0 };
}

function sameTokens(a, b) {
  return a.length === b.length && a.every((w, k) => w === b[k]);
}

// The typed line with ROUTE_PREFIX put before each routed segment's program, or null when the
// placement cannot be proven (Planning Decision 10). Each program word the lexer finds at a command
// position is mapped in order to the walk's segments with that program word, and the counts must
// be equal; the rewritten line is then walked again and must give the same visits, under the same
// cwds, with the same tokens, apart from the two inserted words in each routed segment.
function rewriteLine(command, s, routed) {
  const lex = s.lex;
  if (!lex || lex.unterminated) return null;
  const routedSet = new Set(routed);
  const inserts = [];
  for (const program of new Set(routed.map((seg) => seg.read.program))) {
    const starts = lex.words.filter((w) => w.text === program);
    const segments = s.segments.filter((seg) => seg.read && seg.read.program === program);
    if (starts.length !== segments.length) return null;
    segments.forEach((seg, k) => {
      if (routedSet.has(seg)) inserts.push(starts[k].start);
    });
  }
  const parts = [];
  let from = 0;
  for (const at of inserts.sort((a, b) => a - b)) {
    parts.push(command.slice(from, at), ROUTE_PREFIX);
    from = at;
  }
  parts.push(command.slice(from));
  const line = parts.join('');
  let again;
  try {
    again = walkLine(line, s.cwd, s.pathImpl);
  } catch {
    return null;
  }
  if (again.lost !== s.walk.lost) return null;
  const expected = [];
  for (const seg of s.segments) {
    for (const visit of seg.visits) {
      const t = routedSet.has(seg) ? [...visit.t.slice(0, seg.read.index), ...ROUTE_WORDS, ...visit.t.slice(seg.read.index)] : visit.t;
      expected.push({ t, effCwd: visit.effCwd, again: visit.again });
    }
  }
  if (again.visits.length !== expected.length) return null;
  const same = expected.every((want, k) => {
    const got = again.visits[k];
    return got.again === want.again && got.effCwd === want.effCwd && sameTokens(got.t, want.t);
  });
  return same ? line : null;
}

// --- refusals: wrappers and scripts ---

const WRAPPER_PREFIX_WORDS = new Set(['time', 'nice', 'env']);
const TIMEOUT_WORDS = new Set(['timeout', 'gtimeout']);
const SHELL_WORDS = new Set(['sh', 'bash', 'zsh', 'dash']);
const MAX_WRAPPER_DEPTH = 3;
const REPRINT_MAX = 200;
// timeout's options as tools/direct-test-run-guard.js reads them; any other option ends them.
const TIMEOUT_FLAG_RE = /^(?:-[vfp]|--verbose|--foreground|--preserve-status|-[sk].+|--signal=.+|--kill-after=.+)$/;
const TIMEOUT_VALUE_OPTIONS = new Set(['-s', '-k', '--signal', '--kill-after']);
const XARGS_VALUE_OPTIONS = new Set(['-I', '-L', '-n', '-P', '-s', '-d', '-E', '-a', '-J', '-R', '-S', '--arg-file', '--delimiter',
  '--max-args', '--max-lines', '--max-procs', '--max-chars', '--eof', '--process-slot-var']);
// A shell's short-option cluster: one holding `c` after a `-` runs a `-c` text; each `o`/`O` takes a word.
const SHELL_CLUSTER_RE = /^[-+][A-Za-z]+$/;
const SCRIPT_INTERPRETERS = new Set(['sh', 'bash', 'zsh', 'dash', 'node', 'python', 'python3', 'source', '.']);
const SCRIPT_EXT_RE = /\.(sh|bash|zsh|js|mjs|cjs|py)$/;
const SCRIPT_EXT_KIND = Object.freeze({ sh: 'shell', bash: 'shell', zsh: 'shell', js: 'js', mjs: 'js', cjs: 'js', py: 'py' });
const SHELL_POSITION_CHARS = new Set([';', '&', '|', '(', '{', '`']);
const SHELL_POSITION_WORDS = new Set(['then', 'do', 'else', 'if', 'elif', 'while', 'until', '!', 'time']);
const COMMENT_START = new Set([' ', '\t', '\n', '\r', ';', '&', '|', '(', ')']);
const JS_PROCESS_CALLS = new Set(['execSync', 'exec', 'execFile', 'execFileSync', 'spawn', 'spawnSync']);
const PY_PROCESS_CALLS = new Set(['subprocess.run', 'subprocess.call', 'subprocess.check_call', 'subprocess.check_output', 'subprocess.Popen', 'os.system']);
const SCRIPT_MAX_BYTES = 262144;
const NODE_INLINE_OPTIONS = new Set(['-e', '--eval', '-p', '--print']);
const PYTHON_VALUE_OPTIONS = new Set(['-W', '-X']);
const REDIRECT_RE = /^(?:[0-9]*|&)[<>]/;
const REDIRECT_OP_RE = /^(?:[0-9]*|&)(?:>>?|>\||<<?<?|<>|>&|<&)$/;
const RUN_START = new Set([' ', '\t', '\n', '\r', '\f', '\v', "'", '"', '`', '(', '{', ';', '&', '|']);
const RUN_END = new Set([' ', '\t', '\n', '\r', '\f', '\v', "'", '"', '`', ')', ';', '&', '|', '<', '>']);

// The deny text for a declared command `run` started from inside `wrapper` (storyboard Scene 2),
// reprinting at most REPRINT_MAX characters of the wrapped command as typed.
function WRAPPER_TEXT(run, wrapper, typed) {
  return `claude-tweaks: this call starts the declared test command \`${run}\` from inside \`${wrapper}\`, where it cannot be routed. `
    + `Type the test command on its own:\n\n${String(typed).slice(0, REPRINT_MAX)}`;
}

// The deny text for a script that starts the declared command `run` itself (storyboard Scene 2).
function SCRIPT_TEXT(scriptPath, run) {
  return `claude-tweaks: ${scriptPath} starts the declared test command \`${run}\` itself, where it takes no test slot and nothing records what it costs. `
    + `Start each run through the entry inside the script:\n\nct-test-run -- ${run} <file>\n\n`
    + 'Not a test run? Start the call with CT_TEST_RUN_DIRECT=1. The call then runs as typed and is written to the cost log as a bypass.';
}

const baseName = (word) => word.slice(word.lastIndexOf('/') + 1);

// A word as the shell reads it back: each span re-quoted the way it was typed (span kinds `b` bare,
// `e` escaped, `s` single-, `d` double-quoted), or the raw word when its kinds do not line up.
function requote(word, kinds) {
  if (typeof kinds !== 'string' || kinds.length !== word.length) return word;
  if (word === '') return '""';
  let out = '';
  for (let i = 0; i < word.length;) {
    let j = i;
    while (j < word.length && kinds[j] === kinds[i]) j += 1;
    const span = word.slice(i, j);
    if (kinds[i] === 's') out += `'${span}'`;
    else if (kinds[i] === 'd') out += `"${span}"`;
    else if (kinds[i] === 'e') out += span.replace(/[\s\S]/g, '\\$&');
    else out += span;
    i = j;
  }
  return out;
}

// A segment's words from `k` on, with every per-word array of its quoting cut the same way.
function sliceView(view, k) {
  const n = view.t.length;
  const quoting = {};
  for (const [key, value] of Object.entries(view.quoting)) quoting[key] = Array.isArray(value) && value.length === n ? value.slice(k) : value;
  return { t: view.t.slice(k), quoting };
}

// The words from `k` on as typed, joined by spaces.
function typedFrom(view, k) {
  const { raw, spanKinds } = view.quoting;
  return view.t.slice(k).map((w, i) => (Array.isArray(raw) && typeof raw[k + i] === 'string' ? requote(raw[k + i], spanKinds[k + i]) : w)).join(' ');
}

// Past timeout's options and its duration; an option it does not model ends them (and is then read
// as the program, which no declared command is).
function skipTimeout(t, i) {
  while (i < t.length && t[i].startsWith('-')) {
    if (t[i] === '--') {
      i += 1;
      break;
    }
    if (TIMEOUT_FLAG_RE.test(t[i])) i += 1;
    else if (TIMEOUT_VALUE_OPTIONS.has(t[i])) i += 2;
    else return i;
  }
  return i < t.length && !t[i].startsWith('-') ? i + 1 : i;
}

function skipXargs(t, i) {
  while (i < t.length && t[i].startsWith('-') && t[i] !== '--') i += XARGS_VALUE_OPTIONS.has(t[i]) ? 2 : 1;
  return t[i] === '--' ? i + 1 : i;
}

// The `-c` text a `sh|bash|zsh|dash [options] -c <text>` word list (its program at `at`) runs, or null:
// a `-` cluster holding `c` before the shell's first non-option word makes that word the text.
function shellCText(t, at) {
  let sawC = false;
  for (let j = at + 1; j < t.length; j += 1) {
    const w = t[j];
    if (w === '--') return sawC && j + 1 < t.length ? t[j + 1] : null;
    if (SHELL_CLUSTER_RE.test(w)) {
      if (w[0] === '-' && w.includes('c')) sawC = true;
      j += (w.match(/[oO]/g) || []).length;
    } else if (!w.startsWith('--')) {
      return sawC ? w : null;
    }
  }
  return null;
}

// The checkout every visit of a `-c` text's segment runs in, or null when it is unknown.
function visitsCheckout(seg, s) {
  let root;
  for (const visit of seg.visits) {
    const r = cwdCheckout(visit.effCwd, s);
    if (r === null || (root !== undefined && r !== root)) return null;
    root = r;
  }
  return root === undefined ? null : root;
}

// The declared command a segment view starts from inside a wrapper: `{ wrapper, match, typed,
// checkout }`, or null. `outer` is the wrapper already entered (the outermost one is the one named);
// with none, a declared command at the view's own command position is no wrapped one (the route
// step's). `ctx.checkout` is the checkout the view runs in (null: unknown) and `ctx.commands` the
// declared commands matched there: that checkout's when it is known, else the enclosing ones, so a
// match in an unknown cwd is still found and comes back with `checkout: null` (the step then leaves
// it with checkout-unknown, a deny failing open).
function findWrapped(view, dir, ctx, depth, outer, s) {
  const lead = commandWord(view.t, view.quoting, dir);
  if (lead.index < 0 || lead.index >= view.t.length) return null;
  const prefixes = view.t.slice(0, lead.index).filter(isPrefixWord).map(baseName);
  if (prefixes.some((name) => !WRAPPER_PREFIX_WORDS.has(name))) return null;
  const wrapper = outer || prefixes[0] || null;
  const { matchCommand } = require('../test-runs/declared');
  const match = matchCommand(ctx.commands, view.t.slice(lead.index));
  if (match) return wrapper ? { wrapper, match, typed: typedFrom(view, lead.index), checkout: ctx.checkout } : null;
  const name = baseName(view.t[lead.index]);
  const from = typeof lead.dir === 'string' ? lead.dir : dir;
  let next = -1;
  if (TIMEOUT_WORDS.has(name)) next = skipTimeout(view.t, lead.index + 1);
  else if (name === 'xargs') next = skipXargs(view.t, lead.index + 1);
  if (next >= 0) return next < view.t.length ? findWrapped(sliceView(view, next), from, ctx, depth, wrapper || name, s) : null;
  if (!SHELL_WORDS.has(name) || depth >= MAX_WRAPPER_DEPTH) return null;
  const text = shellCText(view.t, lead.index);
  if (text === null) return null;
  let walk;
  try {
    walk = walkLine(text, from, s.pathImpl);
  } catch {
    return null;
  }
  // Each of the text's own segments runs where its own cwd is, read as the outer line is: unknown
  // inside an unknown context, past the walk's cwd cap, after a pushd, popd or globbing cd, or under
  // cwds in two checkouts; a known checkout is matched against its own declaration.
  let guessed = ctx.checkout === null || walk.lost;
  for (const seg of groupSegments(walk.visits)) {
    seg.read = readProgram(seg.visits[0]);
    const checkout = guessed ? null : visitsCheckout(seg, s);
    let commands = ctx.commands;
    if (checkout !== null) {
      const decl = checkoutOf(checkout, s);
      commands = decl.status === 'declared' && Array.isArray(decl.commands) ? decl.commands : [];
    }
    const hit = findWrapped(seg.visits[0], seg.visits[0].effCwd, { checkout, commands }, depth + 1, wrapper || `${name} -c`, s);
    if (hit) return hit;
    const program = seg.read && seg.read.program;
    if (program === 'pushd' || program === 'popd' || (program === 'cd' && cdGlobs(seg))) guessed = true;
  }
  return null;
}

// Whether word `i` of a view is a redirection, and whether it is the operator alone (its target next).
function redirectAt(view, i) {
  const kinds = view.quoting.spanKinds[i];
  if (typeof kinds !== 'string' || kinds[0] !== 'b' || !REDIRECT_RE.test(view.t[i])) return 0;
  return REDIRECT_OP_RE.test(view.t[i]) ? 2 : 1;
}

// The index of an interpreter's script operand (its first non-option word, redirections skipped), or
// -1 when it has none: `node -e/-p`, a shell's `-c`, `python -c/-m`, or a script read from stdin.
function operandIndex(view, at, name) {
  const { t } = view;
  for (let i = at + 1; i < t.length; i += 1) {
    const width = redirectAt(view, i);
    if (width) {
      i += width - 1;
      continue;
    }
    const w = t[i];
    if (name === 'source' || name === '.') return i;
    if (w === '--') {
      for (let j = i + 1; j < t.length; j += 1) {
        const skip = redirectAt(view, j);
        if (!skip) return j;
        j += skip - 1;
      }
      return -1;
    }
    if (name === 'node') {
      if (w.length < 2 || w[0] !== '-') return i;
      if (NODE_INLINE_OPTIONS.has(w.split('=')[0])) return -1;
      if (NODE_VALUE_OPTIONS.has(w)) i += 1;
    } else if (name === 'python' || name === 'python3') {
      if (w.length < 2 || w[0] !== '-') return i;
      if (w === '-c' || w === '-m') return -1;
      if (PYTHON_VALUE_OPTIONS.has(w)) i += 1;
    } else if (SHELL_CLUSTER_RE.test(w)) {
      if (w[0] === '-' && w.includes('c')) return -1;
      i += (w.match(/[oO]/g) || []).length;
    } else if (!w.startsWith('--')) {
      return i;
    }
  }
  return -1;
}

// The kind of text an interpreter runs, by its name.
function interpreterKind(name) {
  if (name === 'node') return 'js';
  if (name === 'python' || name === 'python3') return 'py';
  return 'shell'; // sh, bash, zsh, dash, source, .
}

// The script a segment names: `{ word, kind }`, or null. An interpreter's first operand (its kind
// the interpreter's), else the program word itself when it holds a `/` (its kind from its extension,
// or null: then the script's `#!` line decides).
function scriptOf(visit, read) {
  const program = read.program;
  const name = baseName(program);
  if (SCRIPT_INTERPRETERS.has(name)) {
    const at = operandIndex(visit, read.index, name);
    return at < 0 ? null : { word: visit.t[at], kind: interpreterKind(name) };
  }
  if (!program.includes('/')) return null;
  const ext = SCRIPT_EXT_RE.exec(program);
  return { word: program, kind: ext ? SCRIPT_EXT_KIND[ext[1]] : null };
}

// 'shell', 'js' or 'py' for a script whose first line is a `#!` naming sh/bash/zsh/dash, node or
// python (directly or through env, past env's options and assignments), else null.
function shebangKind(text) {
  if (!text.startsWith('#!')) return null;
  const nl = text.indexOf('\n');
  const words = text.slice(2, nl < 0 ? text.length : nl).trim().split(/[ \t]+/);
  let program = baseName(words[0] || '');
  if (program === 'env') {
    let i = 1;
    while (i < words.length && (words[i].startsWith('-') || ASSIGNMENT_RE.test(words[i]))) {
      if (words[i].startsWith('-S') && words[i].length > 2) {
        words[i] = words[i].slice(2);
        break;
      }
      i += 1;
    }
    program = baseName(words[i] || '');
  }
  if (SHELL_WORDS.has(program)) return 'shell';
  if (program === 'node') return 'js';
  return /^python[0-9.]*$/.test(program) ? 'py' : null;
}

// Whether the declared run's `words` stand whole at `at`: separated by spaces or tabs, after a line
// start, a blank or RUN_START, and followed by the text's end or RUN_END.
function wholeRunAt(text, at, words) {
  if (at > 0 && !RUN_START.has(text[at - 1])) return false;
  let end = at + words[0].length;
  for (let k = 1; k < words.length; k += 1) {
    let j = end;
    while (text[j] === ' ' || text[j] === '\t') j += 1;
    if (j === end || !text.startsWith(words[k], j)) return false;
    end = j + words[k].length;
  }
  return end >= text.length || RUN_END.has(text[end]);
}

// Whether `at` (on the line starting at `ls`) is a shell command position: the line start, or after
// `;`, `&`, `|`, `(`, `{` or a backtick (so `&&`, `||` and `$(` too), or after a word that leaves the
// shell at a command position (`then`, `do`, `else`, `if`, `elif`, `while`, `until`, `!`, `time`)
// when that word itself stands at a command position (so `echo time npm test` is at none), with leading
// assignment words skipped. A run after `ct-test-run --` is at none of these.
function shellCommandPosition(text, ls, at) {
  let j = at;
  for (;;) {
    while (j > ls && (text[j - 1] === ' ' || text[j - 1] === '\t')) j -= 1;
    if (j === ls || SHELL_POSITION_CHARS.has(text[j - 1])) return true;
    let k = j;
    while (k > ls && text[k - 1] !== ' ' && text[k - 1] !== '\t') k -= 1;
    const word = text.slice(k, j);
    if (!SHELL_POSITION_WORDS.has(word) && !ASSIGNMENT_RE.test(word)) return false;
    j = k;
  }
}

// Reads `text` on from `st.pos` to `at`, keeping `st.quote` (the open quote: `'`, `"`, `$'` or '') and
// `st.comment` (inside a `#` comment) current. true when `at` is plain shell text: outside every quote and
// comment and not escaped. Called with `at` moving forward, so a whole scan reads each character once.
// A substitution inside double quotes (`"$(npm test)"`) is not read: a hit there is allowed, the side a
// deny takes on doubt. `st.parens` holds one entry per open unquoted `(`, true for a `$(` opener, so a `#`
// directly after the `)` that closes a substitution (`echo $(true)#x`, a word) is no comment while one after a
// subshell's `)` (`(true)#x`) is.
function plainAt(text, st, at) {
  let i = st.pos;
  while (i < at) {
    const c = text[i];
    if (st.comment) {
      if (c === '\n') st.comment = false;
      i += 1;
    } else if (st.quote === "'") {
      if (c === "'") st.quote = '';
      i += 1;
    } else if (c === '\\') {
      i += 2;
    } else if (st.quote) {
      if (c === st.quote.slice(-1)) st.quote = '';
      i += 1;
    } else {
      if (c === "'" || c === '"') st.quote = c === "'" && text[i - 1] === '$' ? "$'" : c;
      else if (c === '(') st.parens.push(text[i - 1] === '$');
      else if (c === ')') st.substitutionClose = st.parens.pop() === true ? i : -1;
      else if (c === '#' && (i === 0 || (COMMENT_START.has(text[i - 1]) && st.substitutionClose !== i - 1))) st.comment = true;
      i += 1;
    }
  }
  st.pos = i;
  return i === at && !st.quote && !st.comment;
}

// The first declared `run` a shell script starts: at a command position, as plain shell text (outside
// quotes and `#` comments, read from the text's start by plainAt). After a heredoc opener (`<<`) the rest
// of the text may be a body: nothing there counts. Linear: line starts and the quote state are read once
// per declared command as the hits move forward.
function shellRun(text, commands) {
  const { splitWords } = require('../test-runs/declared');
  const heredoc = text.indexOf('<<');
  for (const command of commands) {
    const words = splitWords(command && command.run);
    if (!words.length) continue;
    let ls = 0;
    let nextNl = text.indexOf('\n');
    const st = { pos: 0, quote: '', comment: false, parens: [], substitutionClose: -1 };
    for (let at = text.indexOf(words[0]); at >= 0; at = text.indexOf(words[0], at + 1)) {
      // Deliberately fails open: past the first `<<` nothing counts, so a here-string (`<<<`) or an
      // arithmetic shift (`$(( 1 << 2 ))`) also stops the scan and a later run is allowed.
      if (heredoc >= 0 && at > heredoc) break;
      while (nextNl >= 0 && nextNl < at) {
        ls = nextNl + 1;
        nextNl = text.indexOf('\n', ls);
      }
      if (!wholeRunAt(text, at, words)) continue;
      if (!plainAt(text, st, at)) continue;
      if (shellCommandPosition(text, ls, at)) return command.run;
    }
  }
  return null;
}

// The first declared `run` a command substitution (`$( … )` or a backtick pair) in the typed line starts,
// read as a shell line (shellRun), else null. How the line is read:
// - A backslash escapes the next character.
// - Single-quoted text (`'…'`) and an ANSI-C span (`$'…'`, its backslash escapes honoured) are skipped whole,
//   outside double quotes only; inside double quotes a `'` is literal and a substitution still counts.
// - A `#` starts a comment, skipped to its line's end, only outside quotes and at a word start: the line's
//   start or after a blank, a newline or one of `; & | ( )` (COMMENT_START), but never directly after a
//   substitution's closing `)` or backtick, which the word continues past (`echo $(true)#x` prints `#x`).
// - Anything past the first heredoc opener (`<<`) is not read.
// The shared walk reads a substitution as part of its word, so a declared command there is never routed:
// this only finds it, so the route step can log it. Linear: each substitution is skipped whole once read.
function substitutionRun(text, commands) {
  const heredoc = text.indexOf('<<');
  const end = heredoc < 0 ? text.length : heredoc;
  let i = 0;
  let doubleQuoted = false;
  let spanEnd = -1; // the index just past the last substitution span: the word goes on there
  while (i < end) {
    const c = text[i];
    let inner = null;
    if (c === '\\') {
      i += 2;
    } else if (c === '"') {
      doubleQuoted = !doubleQuoted;
      i += 1;
    } else if (!doubleQuoted && c === '$' && text[i + 1] === "'") {
      i = ansiQuotedEnd(text, i + 1);
      if (i < 0) return null;
    } else if (!doubleQuoted && c === "'") {
      const j = text.indexOf("'", i + 1);
      if (j < 0) return null;
      i = j + 1;
    } else if (!doubleQuoted && c === '#' && i !== spanEnd && (i === 0 || COMMENT_START.has(text[i - 1]))) {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? end : nl;
    } else if (c === '$' && text[i + 1] === '(') {
      const close = substitutionEnd(text, i);
      inner = text.slice(i + 2, close < 0 ? end : close - 1);
      i = close < 0 ? end : close;
      spanEnd = i;
    } else if (c === '`') {
      let j = i + 1;
      while (j < end && text[j] !== '`') j += text[j] === '\\' ? 2 : 1;
      inner = text.slice(i + 1, Math.min(j, end));
      i = j + 1;
      spanEnd = i;
    } else {
      i += 1;
    }
    if (inner !== null) {
      const run = shellRun(inner, commands);
      if (run !== null) return run;
    }
  }
  return null;
}

const isIdentChar = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_' || c === '$';

// The first declared `run` a JavaScript or Python script starts: only inside a string literal within
// the argument list of a process-start call (JS_PROCESS_CALLS, PY_PROCESS_CALLS), read there as a
// shell line (shellRun). Comments are skipped. One pass over the text; null on any doubt (an
// unterminated string or comment, a newline in a one-line string).
function callStringRun(text, commands, kind) {
  const py = kind === 'py';
  // One entry per open bracket: whether a string directly inside it is a process-start call's
  // argument (the call's own parenthesis, or an array literal at that depth), so a string in a
  // callback, an options object or a nested call inside the arguments does not count.
  const brackets = [];
  let pending = false; // the last token was a process-start call's name
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i];
    if ((py && c === '#') || (!py && c === '/' && text[i + 1] === '/')) {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? n : nl;
    } else if (!py && c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      if (e < 0) return null;
      i = e + 2;
    } else if (c === "'" || c === '"' || (!py && c === '`')) {
      const triple = py && text.startsWith(c.repeat(3), i);
      const open = triple ? 3 : 1;
      let j = i + open;
      for (;;) {
        if (j >= n) return null;
        if (text[j] === '\\') j += 2;
        else if (triple ? text.startsWith(c.repeat(3), j) : text[j] === c) break;
        else if (!triple && c !== '`' && text[j] === '\n') return null;
        else j += 1;
      }
      if (brackets.length && brackets[brackets.length - 1]) {
        const run = shellRun(text.slice(i + open, j), commands);
        if (run !== null) return run;
      }
      i = j + open;
      pending = false;
    } else if (isIdentChar(c) && !(c >= '0' && c <= '9')) {
      let j = i;
      while (j < n && (isIdentChar(text[j]) || (text[j] === '.' && isIdentChar(text[j + 1] || '')))) j += 1;
      const parts = text.slice(i, j).split('.');
      pending = py ? PY_PROCESS_CALLS.has(parts.slice(-2).join('.')) : JS_PROCESS_CALLS.has(parts[parts.length - 1]);
      i = j;
    } else if (c === '(' || c === '[' || c === '{') {
      brackets.push(c === '(' ? pending : c === '[' && brackets.length > 0 && brackets[brackets.length - 1]);
      pending = false;
      i += 1;
    } else if (c === ')' || c === ']' || c === '}') {
      brackets.pop();
      pending = false;
      i += 1;
    } else {
      if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') pending = false;
      i += 1;
    }
  }
  return null;
}

// The first declared `run` a script's text starts (controller ruling on Planning Decision 5): by
// kind, a shell command position or a process-start call's string argument; null for an unknown kind.
function scriptRun(text, commands, kind) {
  if (kind === 'shell') return shellRun(text, commands);
  if (kind === 'js' || kind === 'py') return callStringRun(text, commands, kind);
  return null;
}

// The cwd a segment runs in when it is known for certain: one cwd over every visit, an existing
// directory, the walk not lost and no guessed cwd before it; else null.
function knownCwd(seg, s) {
  if (s.walk.lost || seg.cwdGuessed) return null;
  const cwd = seg.visits[0].effCwd;
  if (typeof cwd !== 'string' || !s.pathImpl.isAbsolute(cwd) || seg.visits.some((v) => v.effCwd !== cwd)) return null;
  const { canonicalRealpath } = require('../path-guard');
  const real = canonicalRealpath(cwd, s.realpath ? { realpath: s.realpath } : {});
  return real && s.isDirectory(real) ? cwd : null;
}

// The checkout a segment runs in and that checkout's declaration (the payload cwd's when the
// segment's checkout is unknown or none), worked out once per segment.
function prepareSegment(seg, s) {
  if (seg.decl) return;
  seg.checkout = segmentCheckout(seg, s);
  seg.decl = checkoutOf(seg.checkout === null ? s.baseRoot : seg.checkout, s);
}

// --- the decision ---

const LOGGED = new Set(['declared', 'absent', 'invalid']);

function result(s, fields) {
  const out = { ...fields };
  if (out.worktree === null || out.worktree === undefined) delete out.worktree;
  if (s.base && s.base.entry) out.declared = s.base.entry;
  return out;
}

const routingOff = (s) => Boolean(s.session && s.session.routing === 'off');

function own(object, key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(object, key);
}

const STEPS = Object.freeze([
  Object.freeze({
    name: 'bypass',
    run(s) {
      const m = BYPASS_LINE_RE.exec(s.command);
      if (!m) return undefined;
      return result(s, { action: 'bypass', reason: 'bypass', spelling: cut(m[1].trim()), worktree: s.checkoutRoot(s.cwd) });
    },
  }),
  Object.freeze({
    name: 'checkout',
    run(s) {
      s.baseRoot = s.checkoutRoot(s.cwd);
      s.base = checkoutOf(s.baseRoot, s);
      return undefined;
    },
  }),
  Object.freeze({
    name: 'scan',
    run(s) {
      // Any line not read to its end, in a checkout whose declaration step 2 read (declared, no
      // `testRuns` key, or invalid); spelled as the line itself.
      const unread = () => {
        if (!LOGGED.has(s.base.status)) return result(s, { action: 'leave' });
        return result(s, { action: 'leave', reason: 'unread-line', spelling: cut(s.command), worktree: s.baseRoot });
      };
      if (s.command.length > MAX_LINE) return unread();
      try {
        s.walk = walkLine(s.command, s.cwd, s.pathImpl);
      } catch {
        return unread();
      }
      if (s.walk.visits.some((v) => v.quoting.spanKinds.some((k) => typeof k === 'string' && k.includes('x')))) return unread();
      s.lex = lexCommandWords(s.command);
      if (s.lex && s.lex.unterminated) return unread();
      s.segments = groupSegments(s.walk.visits);
      // After a pushd or popd, or a cd whose typed words hold a glob, the walk's cwd is a guess.
      let cwdGuessed = false;
      for (const seg of s.segments) {
        seg.read = readProgram(seg.visits[0]);
        seg.cwdGuessed = cwdGuessed;
        const program = seg.read && seg.read.program;
        if (program === 'pushd' || program === 'popd' || (program === 'cd' && cdGlobs(seg))) cwdGuessed = true;
      }
      return undefined;
    },
  }),
  Object.freeze({
    name: 'wrapper',
    run(s) {
      let found = null;
      for (const seg of s.segments) {
        if (!seg.read) continue;
        prepareSegment(seg, s);
        if (seg.decl.status !== 'declared') continue;
        const visit = seg.visits[0];
        const hit = findWrapped(visit, visit.effCwd, { checkout: seg.checkout, commands: seg.decl.commands }, 0, null, s);
        if (!hit) continue;
        // A deny fails open: a wrapped command whose checkout is unknown (the segment's, or a `-c`
        // text's own) is left, and logged.
        if (hit.checkout === null) return result(s, { action: 'leave', reason: 'checkout-unknown', spelling: cut(hit.match.run) });
        if (!found) found = hit;
      }
      if (!found) return undefined;
      const run = found.match.run;
      // With routing off the printed command would not be routed either: left as typed, and logged.
      if (routingOff(s)) return result(s, { action: 'leave', reason: 'routing-off', spelling: cut(run), worktree: found.checkout });
      return result(s, { action: 'refuse', reason: 'wrapper', spelling: cut(run), message: WRAPPER_TEXT(run, found.wrapper, found.typed), worktree: found.checkout });
    },
  }),
  Object.freeze({
    name: 'script',
    run(s) {
      const { matchCommand } = require('../test-runs/declared');
      for (const seg of s.segments) {
        if (!seg.read) continue;
        prepareSegment(seg, s);
        if (seg.decl.status !== 'declared') continue;
        // A script behind a prefix word (`sudo`, `nohup`, `exec`, `time`, `env`, …) is left, as the
        // wrapper step leaves a declared command there. A declared command's or a runner's operand
        // is a test file, not a script.
        if (seg.read.prefixed) continue;
        if (matchCommand(seg.decl.commands, seg.read.words) || runnerIndex(seg.read.words) >= 0) continue;
        const script = scriptOf(seg.visits[0], seg.read);
        const cwd = script && knownCwd(seg, s);
        if (!cwd) continue;
        const { canonicalRealpath } = require('../path-guard');
        const { isPathContained } = require('../shared-primitives');
        const abs = s.pathImpl.resolve(cwd, script.word);
        const real = canonicalRealpath(abs, s.realpath ? { realpath: s.realpath } : {});
        const root = seg.checkout === null ? s.baseRoot : seg.checkout;
        if (!real || isPathContained(real, root, { orEqual: true, pathImpl: s.pathImpl })) continue;
        const text = s.readFile(real, SCRIPT_MAX_BYTES);
        if (typeof text !== 'string') continue;
        const run = scriptRun(text, seg.decl.commands, script.kind || shebangKind(text));
        if (run === null) continue;
        // With routing off the line the refusal prints (`ct-test-run -- …`) could not run.
        if (routingOff(s)) return result(s, { action: 'leave', reason: 'routing-off', spelling: cut(run), worktree: root });
        return result(s, { action: 'refuse', reason: 'script', spelling: cut(run), message: SCRIPT_TEXT(abs, run), worktree: root });
      }
      return undefined;
    },
  }),
  Object.freeze({
    name: 'route',
    run(s) {
      const candidates = [];
      for (const seg of s.segments) {
        if (!seg.read) continue;
        prepareSegment(seg, s);
        if (seg.decl.status !== 'declared') continue;
        const { matchCommand } = require('../test-runs/declared');
        seg.match = matchCommand(seg.decl.commands, seg.read.words);
        // A declared command behind a prefix word is the wrapper step's, never routed here.
        if (seg.match && !seg.read.prefixed) candidates.push(seg);
      }
      // A declared command inside a substitution is never routed (the walk does not read it), so the line
      // is left and logged: alone, or beside a routable segment, since routing the rest would still start
      // that one unrouted.
      const commands = [];
      for (const decl of new Set([s.base, ...s.segments.map((seg) => seg.decl)])) {
        if (decl && decl.status === 'declared' && Array.isArray(decl.commands)) commands.push(...decl.commands);
      }
      const inSubstitution = commands.length ? substitutionRun(s.command, commands) : null;
      if (!candidates.length) {
        if (inSubstitution === null) return undefined;
        return result(s, { action: 'leave', reason: 'rewrite-unverified', spelling: cut(inSubstitution), worktree: s.baseRoot });
      }
      const leave = (seg, reason) => result(s, { action: 'leave', reason, spelling: cut(seg.match.run), worktree: seg.checkout });
      const unknown = candidates.find((seg) => seg.checkout === null);
      if (unknown) return leave(unknown, 'checkout-unknown');
      if (routingOff(s)) return leave(candidates[0], 'routing-off');
      const mode = own(PERMISSION_MODES, s.payload.permission_mode) ? PERMISSION_MODES[s.payload.permission_mode] : null;
      if (!mode) return leave(candidates[0], 'unknown-mode');
      if (mode.routes === 'with-rule') {
        const ruleOpts = { env: s.env, homeDir: s.deps.homeDir, readFile: s.readFile, pathImpl: s.pathImpl };
        const held = new Map();
        const missing = candidates.find((seg) => {
          if (!held.has(seg.checkout)) held.set(seg.checkout, holdsRule(seg.checkout, ruleOpts));
          return !held.get(seg.checkout);
        });
        if (missing) return leave(missing, 'no-permission-rule');
      }
      // A bypass assignment on a later segment is no bypass (the bypass step reads the line's start
      // only), but routing past the user's own assignment cannot be shown to keep what was typed.
      const assigned = candidates.find((seg) => seg.read.bypass);
      if (assigned) return leave(assigned, 'rewrite-unverified');
      if (inSubstitution !== null) return leave(candidates[0], 'rewrite-unverified');
      const command = rewriteLine(s.command, s, candidates);
      if (command === null) return leave(candidates[0], 'rewrite-unverified');
      return result(s, { action: 'route', command, spelling: cut(candidates[0].match.run), worktree: candidates[0].checkout });
    },
  }),
  Object.freeze({
    name: 'notice',
    run(s) {
      for (const seg of s.segments) {
        if (!seg.read || seg.match || !LOGGED.has(seg.decl.status)) continue;
        const spelling = runnerSpelling(seg.read.words);
        if (spelling === null) continue;
        if (seg.decl.status === 'declared' && Array.isArray(seg.decl.ignore)) {
          const { matchCommand } = require('../test-runs/declared');
          if (matchCommand(seg.decl.ignore.map((run) => ({ run })), seg.read.words)) continue;
        }
        let reason = 'not-declared';
        if (seg.checkout === null) reason = 'checkout-unknown';
        else if (seg.decl.status === 'invalid') reason = 'invalid-declaration';
        return result(s, { action: 'leave', reason, spelling, worktree: seg.checkout });
      }
      return undefined;
    },
  }),
]);

// The checkout a segment runs in: the one every visit's cwd sits in, or null when it is unknown.
function segmentCheckout(seg, s) {
  if (s.walk.lost || seg.cwdGuessed) return null;
  let root;
  for (const visit of seg.visits) {
    const r = cwdCheckout(visit.effCwd, s);
    if (r === null || (root !== undefined && r !== root)) return null;
    root = r;
  }
  return root === undefined ? null : root;
}

// The decision for one PreToolUse payload (see the header). `deps.env` is required; `deps.homeDir`
// returns the home folder the user's settings file sits under; `deps.session` is the session file's
// object or null. `readTestRuns(root)`, `readFile(abs, maxBytes)` (the settings files and the
// script step's reads), `realpath(p)`, `checkoutRoot(dir)`, `isDirectory(abs)` and `pathImpl` replace
// the file-system answers in tests.
function decide(payload, deps) {
  const env = requireEnv(deps && deps.env, 'test-route decide');
  const pathImpl = deps.pathImpl || path;
  const input = isPlainObject(payload) ? payload : {};
  const command = isPlainObject(input.tool_input) ? input.tool_input.command : undefined;
  if (input.tool_name !== 'Bash' || typeof command !== 'string' || !command.trim()) return { action: 'leave' };
  if (typeof input.cwd !== 'string' || !pathImpl.isAbsolute(input.cwd)) return { action: 'leave' };
  const realpath = deps.realpath;
  const s = {
    payload: input,
    command,
    cwd: input.cwd,
    deps,
    env,
    pathImpl,
    realpath,
    session: isPlainObject(deps.session) ? deps.session : null,
    readFile: deps.readFile || readFileCapped,
    readTestRuns: deps.readTestRuns || ((root) => require('../test-runs/declared').readTestRuns(root)),
    checkoutRoot: deps.checkoutRoot || ((dir) => checkoutRoot(dir, { pathImpl, realpath })),
    isDirectory: deps.isDirectory || ((abs) => require('../path-guard').lstatType(abs).type === 'directory'),
    checkouts: new Map(),
    cwds: new Map(),
    base: null,
  };
  for (const step of STEPS) {
    const out = step.run(s);
    if (out) return out;
  }
  return result(s, { action: 'leave' });
}

// --- the prefilter's test-call reading (Planning Decision 1) ---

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
// any cache miss. A superset by design; a throw reads as true. `words` is the caller's commandWords sets,
// one per reading, when it already holds them (shouldRunFull's one scan).
function mayStartTest(input, { env, lstat = fs.lstatSync, words } = {}) {
  try {
    const typed = input && input.tool_input && input.tool_input.command;
    if (typeof typed !== 'string') return true;
    const command = typed.replace(/\0/g, '');
    const readings = command.includes('\\\n')
      ? [command, command.replace(/(\\+)\n/g, (run, slashes) => (slashes.length % 2 ? slashes.slice(0, -1) : run))]
      : [command];
    const { commandWords } = require('./bash-prefilter');
    const present = words || readings.map((c) => commandWords(c));
    if (present.some((set) => [...set].some((w) => TRIGGER_SET.has(w)))) return true;
    if (readings.some(programHoldsSlash)) return true;
    const declared = cachedDeclaredWords(input, requireEnv(env, 'test-route mayStartTest'), lstat);
    if (declared === null) return true;
    const known = new Set();
    for (const word of declared) for (const w of commandWords(word)) known.add(w);
    return present.some((set) => [...set].some((w) => known.has(w)));
  } catch {
    return true;
  }
}

// The Bash handler's one call (#6630): reads the session, starts one when there is none, decides,
// keeps the declared-words cache current (written only when it differs) and logs the cost line for
// a bypass, a refusal and a left call that carries a reason. `ctx` is the hook context (`env`,
// `input`, `homeDir`); `deps.decide` replaces `decide` in tests. null on any throw, so a fault
// costs only routing.
const LOG_EVENTS = Object.freeze({ bypass: 'bypass', refuse: 'refused', leave: 'unrouted' });

function routeBash(ctx, deps = {}) {
  try {
    const env = requireEnv(ctx && ctx.env, 'test-route routeBash');
    const input = isPlainObject(ctx.input) ? ctx.input : {};
    const sid = input.session_id;
    let session = readSession(sid, env);
    if (!session && sessionFilePath(sid, env)) {
      const { resolvePluginVersion } = require('../plugin-version');
      const fresh = { v: 1, pluginRoot: env.CLAUDE_PLUGIN_ROOT, build: resolvePluginVersion(env), routing: 'on', declaredWords: {} };
      if (writeSession(sid, env, fresh)) session = fresh;
    }
    const decideFn = deps.decide || decide;
    const result = decideFn(input, { env, homeDir: ctx.homeDir, session });
    if (!isPlainObject(result)) return null;
    if (isPlainObject(result.declared) && typeof result.declared.root === 'string' && sessionFilePath(sid, env)) {
      const words = isPlainObject(session && session.declaredWords) ? session.declaredWords : {};
      if (JSON.stringify(words[result.declared.root]) !== JSON.stringify(result.declared)) {
        writeSession(sid, env, { declaredWords: { ...words, [result.declared.root]: result.declared } });
      }
    }
    const event = LOG_EVENTS[result.action];
    if (event && (result.action !== 'leave' || result.reason)) {
      const { appendRunLine } = require('../test-cost/log');
      const { commonDirFor } = require('../test-cost/totals');
      const worktree = result.worktree || checkoutRoot(input.cwd) || input.cwd;
      appendRunLine(commonDirFor(worktree), { tool: 'hook', event, reason: result.reason, spelling: result.spelling }, { worktree });
    }
    return result;
  } catch {
    return null;
  }
}

module.exports = {
  decide,
  routeBash,
  mayStartTest,
  STEPS,
  WRAPPER_TEXT,
  SCRIPT_TEXT,
  REASONS,
  TRIGGER_WORDS,
  PERMISSION_MODES,
  RULE,
  sessionFilePath,
  readSession,
  writeSession,
  holdsRule,
  checkoutRoot,
  runsTestRun,
};
