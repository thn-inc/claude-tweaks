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
// The steps run in the order of STEPS: bypass, checkout, scan, route, notice. The wrapper and
// script refusals go between scan and route, and release two's `ct-whole-suite` refusal between scan
// and the wrapper refusal; that one acts only on a segment whose program is `ct-whole-suite`, which
// no declared command is, so today such a line is left alone with nothing logged.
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
  const { lstatType, canonicalRealpath } = require('../path-guard');
  const real = canonicalRealpath(cwd, s.realpath ? { realpath: s.realpath } : {});
  const root = real && lstatType(real).type === 'directory' ? s.checkoutRoot(real) : null;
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

// --- the decision ---

const LOGGED = new Set(['declared', 'absent', 'invalid']);

function result(s, fields) {
  const out = { ...fields };
  if (out.worktree === null || out.worktree === undefined) delete out.worktree;
  if (s.base && s.base.entry) out.declared = s.base.entry;
  return out;
}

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
    name: 'route',
    run(s) {
      const candidates = [];
      for (const seg of s.segments) {
        if (!seg.read) continue;
        seg.checkout = segmentCheckout(seg, s);
        seg.decl = checkoutOf(seg.checkout === null ? s.baseRoot : seg.checkout, s);
        if (seg.decl.status !== 'declared') continue;
        const { matchCommand } = require('../test-runs/declared');
        seg.match = matchCommand(seg.decl.commands, seg.read.words);
        // A declared command behind a prefix word is the wrapper step's, never routed here.
        if (seg.match && !seg.read.prefixed) candidates.push(seg);
      }
      if (!candidates.length) return undefined;
      const leave = (seg, reason) => result(s, { action: 'leave', reason, spelling: cut(seg.match.run), worktree: seg.checkout });
      const unknown = candidates.find((seg) => seg.checkout === null);
      if (unknown) return leave(unknown, 'checkout-unknown');
      if (s.session && s.session.routing === 'off') return leave(candidates[0], 'routing-off');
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
// object or null. `readTestRuns(root)`, `readFile(abs, maxBytes)`, `realpath(p)`, `checkoutRoot(dir)`
// and `pathImpl` replace the file-system answers in tests.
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

module.exports = {
  decide,
  STEPS,
  REASONS,
  TRIGGER_WORDS,
  PERMISSION_MODES,
  RULE,
  sessionFilePath,
  readSession,
  writeSession,
  holdsRule,
  checkoutRoot,
};
