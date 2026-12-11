#!/usr/bin/env node
'use strict';

// tools/windows-regression/file-issue.js — the post-merge Windows check's
// verdict + issue filer (#3316).
//
// Reads the report.json that `plugin/bin/verify.js --baseline <base> --json`
// wrote on the windows-latest job (`--report <path>`), or every shard's report
// (`--shards-dir <dir> --expect <n>`, #5685), decides the job's exit code, and — on
// `main` only — files ONE `type:bug` GitHub issue naming the test files that
// newly fail (or comments on the open issue already covering this commit; a run
// that names no attributable file also takes an open "(not adjudicated)" one).
// The workflow's result IS this CLI's exit code.
//
// Optional flags: `--log <path>` (with `--report` only) — the uncapped verify
// log of the tests check, the excerpt source when readable (an unreadable one is
// a stderr note, not an error; the report's capped failingRegion is the
// fallback). `--base <sha>` — the commit verify compared against, named in the
// issue's lead line.
//
// Shards (#5685): `--shards-dir <dir> --expect <n>` reads
// <dir>/verify-report-<k>/verify-report.json and its verify-logs/tests.log for
// k = 1..n — the layout actions/download-artifact writes for
// `pattern: verify-report-*` without merge-multiple — and reaches ONE verdict:
// a pass only when every shard's report is present and passes; adjudicated only
// when every report is present and every failing shard is adjudicated. A run
// files at most one issue per commit, listing the adjudicated shards' newly
// failing files (even under the "(not adjudicated)" title) and naming every
// shard without a verdict (no report, or not adjudicated) in its own section.
// The shards' logs, joined, are the excerpt source. No shard report at all is
// the "no verify report" case below. Closing fixed records reads the union of
// the shards' failing sets, and is skipped when any shard's set is unknown or
// missing.
//
// Excerpts follow `baselineAdjudicated.attributedTests` (#3723): one per test
// the adjudication attributed as new, so a file's pre-existing failure is not
// quoted as the regression, at most EXCERPTS_PER_FILE per file (the rest
// counted). A file with no usable entry, or none of whose attributed tests has
// a log block, falls back to the block around the first log line naming it,
// and the issue says which of the two applies. When base and HEAD fail the same
// number of tests here and none of the attributed ones exists at base, the
// bullet carries a possible-rename note.
//
// Closing fixed records (#6222): on main, on every readable report, after
// filing, the CLI closes open regression records whose listed files are all
// absent from the head's failing set and whose filing commit is an ancestor of
// or identical to the head. It closes nothing when the failing set is unknown,
// the run is not `--full`, a test file timed out, or a listed file is
// flaky-passed; a record with no parseable file list, an unknown filing commit,
// or a filing commit that is not an ancestor stays open. A `bot:in-progress`
// record gets one comment (marked, so later runs skip it) instead of a close. A
// `gh` failure there never changes the exit code.
//
// Exit codes (a CLI-local vocabulary; the only caller is the workflow):
//   0  the verify outcome is a pass (raw pass, or a baseline-adjudicated pass)
//      — nothing filed (fixed records may still be closed, see above)
//   1  the verify outcome is a failure, whether or not an issue was filed
//      (a non-main ref files nothing); or the report is missing / unreadable /
//      not a JSON object (on main, that also files a "no verify report" issue —
//      the next push would otherwise take the unevaluated commit as its base);
//      or a `gh` failure while filing. With --shards-dir: any shard's report
//      missing, or any shard failing
//   2  malformed invocation
//
// Fails closed: a failed run whose adjudication never ran or crashed
// (`eligible: false`, or no `baselineAdjudicated` at all) still exits 1 and
// still files, titled "(not adjudicated)" with the raw failing output.
//
// Maintainer-only tooling under tools/ — not shipped plugin payload.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { tapLines } = require('../../plugin/bin/lib/verify/extract.js');

const TOOL = 'windows-regression';
const MAIN_REF = 'refs/heads/main';
const LABEL = 'type:bug';
const BODY_CAP = 60000;
const TRUNCATION_NOTE = '\n\n…(truncated — see the run\'s verify-report artifact)';
const EXCERPT_MAX_LINES = 12;
const EXCERPTS_PER_FILE = 5;
const FALLBACK_LINES = 200;
const NOT_RUN = 'baseline adjudication did not run';
const REQUIRED_FLAGS = ['--ref', '--sha', '--repo', '--run-url'];
// --report and --shards-dir are the two modes: exactly one is required.
const OPTIONAL_FLAGS = ['--report', '--shards-dir', '--expect', '--log', '--base'];
const NOT_ADJUDICATED_SUFFIX = '(not adjudicated)';
const TITLE_PREFIX = 'Windows regression: ';
const GH_TIMEOUT_MS = 60000;

const USAGE = `usage: file-issue.js --report <path> [--log <path>] --ref <ref> --sha <sha> --repo <owner/name> --run-url <url> [--base <sha>]
       file-issue.js --shards-dir <dir> --expect <n> --ref <ref> --sha <sha> --repo <owner/name> --run-url <url> [--base <sha>]

Reads verify.js's report.json (or every shard's) and, when the verify outcome is
a failure on ${MAIN_REF}, files one ${LABEL} issue naming the newly failing
test files — or comments on the open issue already covering this commit.

On ${MAIN_REF}, on every readable report, after filing, it also closes open
regression records whose listed files are all absent from the head's failing
set and whose filing commit is an ancestor of or identical to the head. It
closes nothing when the failing set is unknown, the run is not --full, a test
file timed out, or a listed file is flaky-passed; a record with no parseable
file list, an unknown filing commit, or a non-ancestor one stays open. A
bot:in-progress record gets one comment, not a close. A gh failure there never
changes the exit code.

  --report <path>     verify.js's report.json for the whole suite
  --log <path>        with --report: the uncapped verify log of the tests check;
                      the excerpt source when readable, else the report's capped
                      failingRegion
  --shards-dir <dir>  the shards' reports instead: <dir>/verify-report-<k>/
                      verify-report.json and verify-logs/tests.log, k = 1..n.
                      One verdict for all of them — a pass only when every
                      report is present and passes; at most one issue, which
                      names each shard without a verdict
  --expect <n>        with --shards-dir: the number of shards (positive integer)
  --base <sha>        the commit verify compared against, named in the issue

exit codes:
  0  the verify outcome is a pass — nothing filed (fixed records may be closed)
  1  the verify outcome is a failure (filed on main only), the report (or any
     shard's) is unreadable, or a \`gh\` failure while filing
  2  malformed invocation
`;

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') return { help: true };
    if (!REQUIRED_FLAGS.includes(a) && !OPTIONAL_FLAGS.includes(a)) return { error: `unknown argument: ${a}` };
    const v = argv[++i];
    if (typeof v !== 'string' || !v.trim() || v.startsWith('--')) return { error: `${a} requires a value` };
    opts[a.slice(2)] = v;
  }
  const missing = REQUIRED_FLAGS.filter((f) => !(f.slice(2) in opts));
  if (missing.length) return { error: `missing required flag(s): ${missing.join(', ')}` };
  if (('report' in opts) === ('shards-dir' in opts)) return { error: 'exactly one of --report or --shards-dir is required' };
  if ('log' in opts && !('report' in opts)) return { error: '--log requires --report' };
  if ('expect' in opts && !('shards-dir' in opts)) return { error: '--expect requires --shards-dir' };
  if ('shards-dir' in opts) {
    if (!('expect' in opts)) return { error: '--shards-dir requires --expect' };
    if (!/^[1-9]\d*$/.test(opts.expect)) return { error: `--expect must be a positive integer, got ${opts.expect}` };
    opts.expect = Number(opts.expect);
  }
  return { opts };
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The verify outcome. `pass` — verify.js's own `effectivePass` is the authority;
// a report from an older verify.js lacks it, so only a raw `pass: true` counts
// (fail closed: an adjudicated pass on such a report is a failure).
// `adjudicated` — a usable baseline verdict naming files; false (with `reason`)
// when adjudication was absent, ineligible, or named nothing, in which case a
// failure is reported from the raw output instead.
function classify(report) {
  const ba = isPlainObject(report.baselineAdjudicated) ? report.baselineAdjudicated : null;
  const attributable = ba && Array.isArray(ba.attributable) ? ba.attributable.filter((f) => typeof f === 'string') : [];
  let reason = null;
  if (!ba) reason = NOT_RUN;
  else if (ba.eligible !== true) reason = typeof ba.reason === 'string' && ba.reason ? ba.reason : NOT_RUN;
  const pass = typeof report.effectivePass === 'boolean' ? report.effectivePass : report.pass === true;
  if (reason === null && attributable.length === 0 && !pass) reason = 'baseline adjudication named no failing test file';
  return { outcome: pass ? 'pass' : 'fail', adjudicated: reason === null, attributable, reason };
}

function findMergedPr(pulls) {
  if (!Array.isArray(pulls)) return null;
  const hit = pulls.find((p) => isPlainObject(p) && p.merged_at);
  return hit ? { number: hit.number, url: hit.html_url } : null;
}

// A fence longer than any backtick run inside the text, so test output that
// itself contains ``` cannot close it early.
function fence(text) {
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map((r) => r.length));
  const f = '`'.repeat(longest + 1);
  return `${f}\n${text}\n${f}`;
}

// Backslash runs collapse to one slash: Node's TAP reporter inspect()-quotes a
// Windows location, doubling every backslash (extract.js's relativize does the same).
const slashes = (s) => s.replace(/\\+/g, '/');

// Does `l` (a slashes()-normalized line) name `needle` as a whole repo-relative
// path — on a path boundary before (start, `/`, quote, whitespace) and after
// (`:`, quote, whitespace, end)?
function namesFile(l, needle) {
  for (let at = l.indexOf(needle); at !== -1; at = l.indexOf(needle, at + 1)) {
    const before = at === 0 ? '' : l[at - 1];
    const after = l.charAt(at + needle.length);
    if ((before === '' || /[/'"\s]/.test(before)) && (after === '' || /[:'"\s]/.test(after))) return true;
  }
  return false;
}

const TEST_POINT_KINDS = new Set(['ok', 'notOk']);
const BOUNDARY_KINDS = new Set(['ok', 'notOk', 'subtest', 'yamlClose']);

// The excerpt for `file`, read off `tap` (verify's tapLines classification of
// `lines`, computed once per source): it opens at the owner of the first line
// naming the file — the failing-test line whose block holds that line, so the
// test's name is shown — and runs to the next pass/fail line at or above the
// opening line's indent (a deeper one is the failure's own error text) or
// EXCERPT_MAX_LINES. One effective-owner rule serves the match and the walk
// back: a line past its block's YAML-close line (ownership outlives the close)
// is owned by no one. A match no block owns is a crashed file's stderr, printed
// before its own failing-test line: the excerpt opens just after the nearest
// boundary above the match (a pass/fail, subtest or YAML-close line, or an
// owned line), where the stderr (and its `Error:` line) begins; there the end
// indent is 0. null when no line names the file. `normalized` is `lines`
// mapped through slashes(), computed once per issue rather than per file.
function excerptFor(file, { lines, normalized, tap }) {
  const needle = slashes(file);
  const hit = normalized.findIndex((l) => namesFile(l, needle));
  if (hit === -1) return null;
  const ownerAt = ownerAtOf(tap);
  let start = ownerAt(hit);
  if (start === -1) {
    start = hit;
    for (let i = hit - 1; i >= 0; i--) {
      const t = tap[i];
      if (ownerAt(i) !== -1 || BOUNDARY_KINDS.has(t.kind)) { start = i + 1; break; }
    }
  }
  return excerptFrom(start, lines, tap);
}

// The effective-owner rule `excerptFor` and `excerptsForTests` share: `tap[i]`'s
// owner, or -1 once `i` is past its block's own YAML-close line.
function ownerAtOf(tap) {
  const closes = new Map();
  const closeOf = (o) => {
    if (!closes.has(o)) closes.set(o, tap.findIndex((t, i) => i > o && t.owner === o && t.kind === 'yamlClose'));
    return closes.get(o);
  };
  return (i) => {
    const o = tap[i].owner;
    if (o === -1) return -1;
    const c = closeOf(o);
    return c !== -1 && i > c ? -1 : o;
  };
}

// The excerpt opening at line `start`, ending at the next pass/fail line at or
// above the opening line's indent, or EXCERPT_MAX_LINES.
function excerptFrom(start, lines, tap) {
  const openIndent = tap[start].kind === 'notOk' ? tap[start].indent : 0;
  let end = Math.min(start + EXCERPT_MAX_LINES, lines.length);
  for (let i = start + 1; i < end; i++) {
    if (TEST_POINT_KINDS.has(tap[i].kind) && tap[i].indent <= openIndent) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}

// Modelled on plugin/bin/lib/verify/extract.js's testTree (TAP_POINT_RE /
// TAP_OPEN_RE), whose path elements the adjudicator records. These are
// separate declarations and not identical: whitespace handling differs
// (`-\s` and ` ?` here, ` - ` and `# Subtest: ` there). Names are kept
// untrimmed. Group 1 is the rest of the line.
const TAP_NOT_OK_RE = /^\s*not ok\b(?:\s+\d+)?(?:\s+-\s)?(.*)$/;
const TAP_DIRECTIVE_RE = / # (?:SKIP|TODO)\b/i;
const TAP_SUBTEST_RE = /^\s*# Subtest: ?(.*)$/;

// One excerpt per path in `tests` (suite names outermost first, the test last),
// in order; null for a path with no block in this source. A `not ok` line is a
// path's block when its name is the path's last element, its open `# Subtest:`
// ancestors are exactly the rest of the path, the block (its own line, or a
// line it owns up to its own YAML close) names `file`, and no earlier path in
// `tests` already took it. A one-element path is a top-level test for a file
// present at base (the adjudicator records full suite paths there), but only a
// leaf name for a file absent at base: it takes a top-level block first and
// falls back to the same name at any depth only when no top-level block is
// left. Each path takes the earliest such block, so a repeated path quotes
// each occurrence once.
function excerptsForTests(file, tests, { lines, normalized, tap }) {
  const needle = slashes(file);
  const ownerAt = ownerAtOf(tap);
  const blockNamesFile = (i) => {
    for (let j = i; j < tap.length && (j === i || tap[j].owner === i); j++) {
      if ((j === i || ownerAt(j) === i) && namesFile(normalized[j], needle)) return true;
    }
    return false;
  };
  const stack = [];
  const candidates = [];
  tap.forEach((t, i) => {
    if (t.kind !== 'subtest' && t.kind !== 'ok' && t.kind !== 'notOk') return;
    while (stack.length && stack[stack.length - 1].indent >= t.indent) stack.pop();
    const raw = lines[i].replace(/\r$/, '');
    if (t.kind === 'subtest') { stack.push({ indent: t.indent, name: raw.match(TAP_SUBTEST_RE)[1] }); return; }
    if (t.kind !== 'notOk') return;
    const rest = raw.match(TAP_NOT_OK_RE)[1];
    if (TAP_DIRECTIVE_RE.test(rest)) return;
    if (blockNamesFile(i)) candidates.push({ index: i, name: rest, suites: stack.map((s) => s.name) });
  });
  const taken = new Set();
  return tests.map((path) => {
    const want = path.slice(0, -1);
    const free = candidates.filter((c) => !taken.has(c.index) && c.name === path[path.length - 1]);
    const hit = free.find((c) => c.suites.length === want.length && c.suites.every((s, k) => s === want[k]))
      || (path.length === 1 ? free[0] : undefined);
    if (!hit) return null;
    taken.add(hit.index);
    return excerptFrom(hit.index, lines, tap);
  });
}

// The tests check's failing region, else the first other failed check's — verify.js
// sets a check's failingRegion only when its exitCode is non-zero (null on a hang
// or a pass), and its report entries carry no per-check `pass`.
function failingRegionOf(report) {
  const checks = isPlainObject(report.checks) ? report.checks : {};
  const region = (c) => (isPlainObject(c) && typeof c.failingRegion === 'string' ? c.failingRegion : null);
  if (region(checks.tests) !== null) return checks.tests.failingRegion;
  const other = Object.values(checks).find((c) => region(c) !== null && c.exitCode !== 0);
  return other ? other.failingRegion : '';
}

// The text inside the fence `body` leaves open at its end (its opening backtick
// run), or null — CommonMark: an opener is a line of 3+ backticks (no backtick in
// its info string), closed only by a backtick-only line at least as long.
function openFenceAtEnd(body) {
  let open = null;
  for (const line of body.split('\n')) {
    const m = line.match(open === null ? /^ {0,3}(`{3,})[^`]*$/ : /^ {0,3}(`{3,})\s*$/);
    if (open === null) { if (m) open = m[1]; } else if (m && m[1].length >= open.length) open = null;
  }
  return open;
}

// `body` cut to BODY_CAP: never between a UTF-16 surrogate pair, and a fence the
// cut leaves open is closed before TRUNCATION_NOTE — the closer counts against the
// cap, so each retry cuts earlier and the loop ends.
function truncateBody(body) {
  if (body.length <= BODY_CAP) return body;
  let cut = BODY_CAP;
  for (;;) {
    const c = body.charCodeAt(cut - 1);
    if (cut > 0 && c >= 0xd800 && c <= 0xdbff) cut--;
    const head = body.slice(0, cut);
    const open = openFenceAtEnd(head);
    const closer = open === null ? '' : `\n${open}`;
    if (head.length + closer.length <= BODY_CAP) return head + closer + TRUNCATION_NOTE;
    cut = Math.max(0, BODY_CAP - closer.length);
  }
}

function timedOutOf(report) {
  const ba = report.baselineAdjudicated;
  return isPlainObject(ba) && Array.isArray(ba.timedOut) ? ba.timedOut : [];
}

// The login the post-merge workflow's own comments carry (#6222): a re-comment
// naming a sha is only trusted when this author wrote it.
const WORKFLOW_LOGIN = 'github-actions';

const stringPaths = (a) => a.filter((x) => typeof x === 'string').map(slashes);

// The files failing at this run's head (#6222): the adjudicated failingFiles, an
// empty set when the raw tests check passed, else unknown (never guessed).
function headFailingSet(report) {
  const ba = report.baselineAdjudicated;
  if (isPlainObject(ba) && ba.eligible === true && Array.isArray(ba.failingFiles)) return { files: stringPaths(ba.failingFiles) };
  const tests = isPlainObject(report.checks) ? report.checks.tests : undefined;
  if (isPlainObject(tests) && tests.exitCode === 0) return { files: [] };
  return { unknown: 'baseline adjudication did not run and the tests check did not pass' };
}

// Why this run's evidence cannot close records, or null when it can.
function closeSkipReason(report) {
  const tests = isPlainObject(report.checks) ? report.checks.tests : undefined;
  const command = isPlainObject(tests) ? tests.command : undefined;
  if (typeof command !== 'string' || !/(^|\s)--full(\s|$)/.test(command)) return 'not a full-suite run';
  if (timedOutOf(report).length > 0) return 'a test file timed out';
  return null;
}

// The files composeIssue's "Newly failing test files" list names, or null when
// the body has no such list or the list holds anything but bullets.
function listedFiles(body) {
  const lines = String(body).split(/\r?\n/);
  const at = lines.indexOf('### Newly failing test files');
  if (at === -1) return null;
  const files = [];
  for (const line of lines.slice(at + 1)) {
    if (line === '') break;
    const m = /^- `([^`]+)`/.exec(line);
    if (!m) return null;
    files.push(slashes(m[1]));
  }
  return files.length > 0 ? files : null;
}

// Files that failed at the head but passed on verify's isolated retry: the adjudicated
// flakyPassed list, and the tests check's flakyRetried (a retry that clears every
// failing file rewrites the check to exitCode 0, so adjudication never runs).
function flakyPassedOf(report) {
  const ba = report.baselineAdjudicated;
  const tests = isPlainObject(report.checks) ? report.checks.tests : undefined;
  return [
    ...(isPlainObject(ba) && Array.isArray(ba.flakyPassed) ? stringPaths(ba.flakyPassed) : []),
    ...(isPlainObject(tests) && Array.isArray(tests.flakyRetried) ? stringPaths(tests.flakyRetried) : []),
  ];
}

// Every file a record has tracked: its body's list plus the list in each of the
// workflow's own re-comments (a re-run on the same commit comments its whole body).
// Null when the body has no parseable list.
function trackedFilesOf(issue) {
  const files = listedFiles(issue.body);
  if (files === null) return null;
  const comments = Array.isArray(issue.comments) ? issue.comments : [];
  for (const c of comments) {
    if (!isPlainObject(c) || !isPlainObject(c.author) || c.author.login !== WORKFLOW_LOGIN || typeof c.body !== 'string') continue;
    if (!/^The post-merge Windows check failed on commit /.test(c.body)) continue;
    for (const f of listedFiles(c.body) || []) if (!files.includes(f)) files.push(f);
  }
  return files;
}

// The sha a record's file list was last judged at: the latest workflow re-comment,
// else the short sha in the title, else null.
function recordShaOf(issue) {
  const comments = Array.isArray(issue.comments) ? issue.comments : [];
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i];
    if (!isPlainObject(c) || !isPlainObject(c.author) || c.author.login !== WORKFLOW_LOGIN || typeof c.body !== 'string') continue;
    const m = /^The post-merge Windows check failed on commit ([0-9a-f]{7,40})\b/.exec(c.body);
    if (m) return m[1];
  }
  const t = typeof issue.title === 'string' && issue.title.startsWith(TITLE_PREFIX) ? / after ([0-9a-f]{7,40})\b/.exec(issue.title) : null;
  return t ? t[1] : null;
}

// The adjudication's attributed-test entry for `file`, or null when it is
// missing or malformed (anything but a non-empty array of non-empty string
// arrays under `tests`): the caller falls back to the first-match excerpt.
function attributedEntryOf(report, file) {
  const ba = report.baselineAdjudicated;
  const all = isPlainObject(ba) ? ba.attributedTests : undefined;
  const entry = isPlainObject(all) ? all[file] : undefined;
  if (!isPlainObject(entry) || !Array.isArray(entry.tests) || entry.tests.length === 0) return null;
  const pathOk = (p) => Array.isArray(p) && p.length > 0 && p.every((n) => typeof n === 'string');
  return entry.tests.every(pathOk) ? entry : null;
}

// Base and HEAD fail the same number of tests in this file, and none of the
// attributed ones exists at base: the "new" failure is likely an already-failing
// test under a new name.
function possibleRename(entry) {
  const { headFailing: h, baseFailing: b, absentAtBase: absent, tests } = entry;
  return Number.isInteger(h) && h === b && h > 0 && Array.isArray(absent) && absent.length === tests.length;
}

// `notes` (--shards-dir): one line per shard without a verdict, listed in their
// own section ahead of the files, so the body cap can never drop them. With
// notes, a not-adjudicated verdict still lists the files the adjudicated shards
// attributed; without them (--report) such a verdict lists none, as before.
function composeIssue({ report, verdict, sha, base, pr, runUrl, logText, notes = [] }) {
  const short = sha.slice(0, 9);
  const title = verdict.adjudicated
    ? `${TITLE_PREFIX}${verdict.attributable.length} test file(s) newly failing after ${short}`
    : `${TITLE_PREFIX}tests failing after ${short} ${NOT_ADJUDICATED_SUFFIX}`;
  const region = failingRegionOf(report);
  const regionLines = region ? region.split(/\r?\n/) : [];
  const parts = [
    base ? `The post-merge Windows check failed on commit ${sha} (compared against ${base.slice(0, 9)}).` : `The post-merge Windows check failed on commit ${sha}.`,
    pr ? `**Merged PR:** #${pr.number} (${pr.url})` : '**Merged PR:** unknown',
    `**Run:** ${runUrl}`,
  ];
  if (notes.length) parts.push(['### Shards without a verdict', ...notes.map((n) => `- ${n}`)].join('\n'));
  if (verdict.adjudicated || (notes.length > 0 && verdict.attributable.length > 0)) {
    // Every file name first, excerpts after — the body cap can only drop excerpts.
    const timedOut = new Set(timedOutOf(report));
    // The uncapped log first when readable; a file no log line names retries on
    // the report's failing region before going without an excerpt.
    const sources = (typeof logText === 'string' ? [logText.split(/\r?\n/), regionLines] : [regionLines])
      .map((lines) => ({ lines, normalized: lines.map(slashes), tap: tapLines(lines) }));
    const entries = new Map(verdict.attributable.map((f) => [f, attributedEntryOf(report, f)]));
    const bullets = verdict.attributable.map((f) => {
      const entry = entries.get(f);
      const rename = entry && possibleRename(entry)
        ? ` — possible rename of an already-failing test (base and HEAD both fail ${entry.headFailing} test(s) here; no attributed test exists at base)`
        : '';
      return `- \`${f}\`${timedOut.has(f) ? ' (timed out — no evidence)' : ''}${rename}`;
    });
    parts.push(['### Newly failing test files', ...bullets].join('\n'));
    const excerpts = [];
    for (const file of verdict.attributable) {
      const entry = entries.get(file);
      const found = entry ? entry.tests.map(() => null) : [];
      if (entry) for (const s of sources) excerptsForTests(file, entry.tests, s).forEach((e, k) => { if (found[k] === null) found[k] = e; });
      if (found.some((e) => e !== null)) {
        const all = found.filter((e) => e !== null);
        const quoted = all.slice(0, EXCERPTS_PER_FILE).map(fence);
        const more = all.length > EXCERPTS_PER_FILE ? [`_…and ${all.length - EXCERPTS_PER_FILE} more attributed test(s) not quoted._`] : [];
        const missing = entry.tests.filter((_, k) => found[k] === null).map((p) => `- \`${p.join(' > ')}\`: no log block found`);
        excerpts.push([`#### \`${file}\``, `_Excerpts for the ${entry.tests.length} test(s) the baseline adjudication attributed as new._`, ...quoted, ...more, ...missing].join('\n\n'));
        continue;
      }
      let excerpt = null;
      for (const s of sources) if (excerpt === null) excerpt = excerptFor(file, s);
      const why = entry
        ? `No log block found for the ${entry.tests.length} attributed test(s)`
        : 'Per-test attribution unavailable';
      if (excerpt !== null) excerpts.push(`#### \`${file}\`\n\n_${why} — excerpt around the first log line naming this file._\n\n${fence(excerpt)}`);
    }
    if (excerpts.length) parts.push(['### Failure excerpts', ...excerpts].join('\n\n'));
  }
  // With notes (--shards-dir) the cause is the shards' own reason — adjudication
  // ran on the other shards — and no failing output means every present shard
  // passed: the notes section already names the shards without a verdict.
  if (!verdict.adjudicated) {
    const output = regionLines.slice(0, FALLBACK_LINES).join('\n');
    if (notes.length) {
      if (output) parts.push(`### Failing output (${verdict.reason})\n\n${fence(output)}`);
    } else {
      const cause = verdict.reason === NOT_RUN ? NOT_RUN : `${NOT_RUN}: ${verdict.reason}`;
      parts.push(`### Failing output (${cause})\n\n${output ? fence(output) : '(no failing output captured)'}`);
    }
  }
  parts.push('_Filed by .github/workflows/windows-regression.yml — failures were compared against the push\'s base commit (verify.js --baseline). Shape it with /claude-tweaks:specify before building._');
  return { title, body: truncateBody(parts.join('\n\n')) };
}

// The issue for a main run whose report could not be read: this commit was never
// evaluated, so the next push's run takes it as its base unchecked.
function composeNoReportIssue({ sha, runUrl, problem }) {
  const short = sha.slice(0, 9);
  return {
    title: `${TITLE_PREFIX}no verify report for ${short} ${NOT_ADJUDICATED_SUFFIX}`,
    body: [
      `The post-merge Windows check on commit ${sha} produced no usable verify report (${problem}), so the commit was never evaluated.`,
      `**Run:** ${runUrl}`,
      'The next push to `main` compares against this commit, so anything this commit broke on Windows would read as pre-existing there. Re-run the workflow on this commit (or check its `windows` job log for why the report is missing) before trusting later runs.',
      '_Filed by .github/workflows/windows-regression.yml. Shape it with /claude-tweaks:specify before building._',
    ].join('\n\n'),
  };
}

// { report } or { problem } — the one place a report file is read and checked.
function readReport(reportPath, deps) {
  let report;
  try {
    report = JSON.parse(deps.readFile(reportPath));
  } catch (e) {
    return { problem: `cannot read report ${reportPath}: ${e.message}` };
  }
  return isPlainObject(report) ? { report } : { problem: `report ${reportPath} is not a JSON object` };
}

// Every shard's report and tests log under `dir` (#5685), k = 1..expect. A shard
// whose report is unreadable, unparseable or not an object is `missing`, with
// its problem. A failing shard's log is read too; an unreadable one is a stderr
// note only.
function readShards(dir, expect, deps) {
  const shards = [];
  const missing = [];
  for (let id = 1; id <= expect; id++) {
    const shardDir = path.join(dir, `verify-report-${id}`);
    const read = readReport(path.join(shardDir, 'verify-report.json'), deps);
    if (read.problem) { missing.push({ id, problem: read.problem }); continue; }
    const shard = { id, report: read.report };
    shards.push(shard);
    if (classify(read.report).outcome === 'pass') continue;
    const logPath = path.join(shardDir, 'verify-logs', 'tests.log');
    try {
      shard.logText = deps.readFile(logPath);
    } catch (e) {
      deps.stderr(`${TOOL}: shard ${id}/${expect}: cannot read log ${logPath}: ${e.message}\n`);
    }
  }
  return { shards, missing };
}

// The evidence closeFixedIssues reads from one report.
function evidenceOf(report) {
  return { set: headFailingSet(report), skip: closeSkipReason(report), flaky: flakyPassedOf(report) };
}

// One verdict from every shard (#5685). `report` is a merged report carrying
// exactly what composeIssue reads: every failing shard's region, the
// unadjudicated ones first (the raw output a not-adjudicated issue quotes leads
// with them; the adjudicated ones stay the excerpt fallback), each headed
// `# shard <k>`; the unioned timedOut and attributedTests. `notes` names each
// shard without a verdict. `evidence` is the union of the shards' failing sets —
// unknown when any shard's is unknown or missing.
function combineShards({ shards, missing }) {
  const n = shards.length + missing.length;
  const judged = shards.map((s) => ({ ...s, verdict: classify(s.report) }));
  const failing = judged.filter((s) => s.verdict.outcome === 'fail');
  const unadjudicated = failing.filter((s) => !s.verdict.adjudicated);
  const notes = [
    ...missing.map((m) => ({ id: m.id, line: `shard ${m.id}/${n}: no verify report (${m.problem})` })),
    ...unadjudicated.map((s) => ({ id: s.id, line: `shard ${s.id}/${n}: not adjudicated — ${s.verdict.reason}` })),
  ].sort((a, b) => a.id - b.id).map((x) => x.line);
  const adjudicated = notes.length === 0;
  const verdict = {
    outcome: missing.length === 0 && failing.length === 0 ? 'pass' : 'fail',
    adjudicated,
    attributable: [...new Set(failing.filter((s) => s.verdict.adjudicated).flatMap((s) => s.verdict.attributable))].sort(),
    reason: adjudicated ? null : `${notes.length} of ${n} shard(s) without a verdict`,
  };
  const failingRegion = [...unadjudicated, ...failing.filter((s) => s.verdict.adjudicated)]
    .map((s) => ({ id: s.id, region: failingRegionOf(s.report) }))
    .filter((x) => x.region)
    .map((x) => `# shard ${x.id}\n${x.region}`)
    .join('\n');
  const attributedTests = {};
  for (const s of shards) {
    const ba = s.report.baselineAdjudicated;
    if (isPlainObject(ba) && isPlainObject(ba.attributedTests)) Object.assign(attributedTests, ba.attributedTests);
  }
  const report = {
    checks: { tests: { failingRegion } },
    baselineAdjudicated: { timedOut: [...new Set(shards.flatMap((s) => timedOutOf(s.report)))], attributedTests },
  };
  const sets = shards.map((s) => ({ id: s.id, set: headFailingSet(s.report) }));
  const unknown = sets.find((x) => x.set.unknown);
  let set;
  if (missing.length) set = { unknown: `shard ${missing[0].id}/${n} has no verify report` };
  else if (unknown) set = { unknown: `shard ${unknown.id}/${n}: ${unknown.set.unknown}` };
  else set = { files: [...new Set(sets.flatMap((x) => x.set.files))] };
  const evidence = {
    set,
    skip: shards.map((s) => closeSkipReason(s.report)).find((r) => r !== null) || null,
    flaky: [...new Set(shards.flatMap((s) => flakyPassedOf(s.report)))],
  };
  return { verdict, report, notes, evidence };
}

function lookupMergedPr(repo, sha, deps) {
  try {
    return findMergedPr(JSON.parse(deps.gh(['api', `repos/${repo}/commits/${sha}/pulls`])));
  } catch (e) {
    deps.stderr(`${TOOL}: merged-PR lookup failed: ${e.message} — composing "unknown"\n`);
    return null;
  }
}

// The open issue already covering this run, or null: one of ours (titled
// TITLE_PREFIX…) naming this commit's short sha, else — for a run that names no
// attributable file (`shaOnly` false: not adjudicated, nothing attributed) — one
// of ours ending in the not-adjudicated suffix. Any verdict that names
// attributable files, in either mode and adjudicated or not, never falls back:
// its regressions would be buried in another commit's never-auto-closed issue.
// Each lookup puts its distinguishing words in the search, so a busy label can't
// push the match past --limit. A failing or unparseable listing is "none": it
// must never block filing.
function findExistingIssue(repo, short, shaOnly, deps) {
  const ours = (search) => {
    const issues = JSON.parse(deps.gh(['issue', 'list', '--repo', repo, '--state', 'open', '--label', LABEL,
      '--search', search, '--json', 'number,title', '--limit', '50']));
    if (!Array.isArray(issues)) return [];
    return issues.filter((i) => isPlainObject(i) && Number.isInteger(i.number) && typeof i.title === 'string'
      && i.title.startsWith(TITLE_PREFIX));
  };
  try {
    const hit = ours(`Windows regression ${short} in:title`).find((i) => i.title.includes(short))
      || (shaOnly ? undefined
        : ours('Windows regression not adjudicated in:title').find((i) => i.title.endsWith(NOT_ADJUDICATED_SUFFIX)));
    return hit ? hit.number : null;
  } catch (e) {
    deps.stderr(`${TOOL}: open-issue lookup failed: ${e.message} — filing a new issue\n`);
    return null;
  }
}

function run(argv, deps) {
  const out = (s) => deps.stdout(`${s}\n`);
  const err = (s) => deps.stderr(`${s}\n`);
  const parsed = parseArgs(argv);
  if (parsed.help) { deps.stdout(USAGE); return 0; }
  if (parsed.error) { err(`${TOOL}: ${parsed.error}`); deps.stderr(USAGE); return 2; }
  const { report: reportPath, 'shards-dir': shardsDir, expect, ref, sha, repo, 'run-url': runUrl, log: logPath, base } = parsed.opts;

  const noReport = (problem) => {
    err(`${TOOL}: ${problem}`);
    // On main this commit was never evaluated, yet the next push compares
    // against it — its regressions would silently become that run's baseline.
    if (ref === MAIN_REF) fileOrComment(composeNoReportIssue({ sha, runUrl, problem }), { repo, sha, shaOnly: false }, deps);
    return 1;
  };

  let report;
  let verdict;
  let evidence;
  let notes = [];
  let readLog;
  if (shardsDir !== undefined) {
    const { shards, missing } = readShards(shardsDir, expect, deps);
    if (shards.length === 0) return noReport(missing.map((m) => `shard ${m.id}/${expect}: ${m.problem}`).join('; '));
    ({ report, verdict, notes, evidence } = combineShards({ shards, missing }));
    for (const note of notes) err(`${TOOL}: ${note}`);
    const logs = shards.map((s) => s.logText).filter((t) => typeof t === 'string');
    readLog = () => (logs.length ? logs.join('\n') : undefined);
  } else {
    const read = readReport(reportPath, deps);
    if (read.problem) return noReport(read.problem);
    report = read.report;
    verdict = classify(report);
    evidence = evidenceOf(report);
    readLog = () => {
      if (!logPath || !verdict.adjudicated) return undefined;
      try {
        return deps.readFile(logPath);
      } catch (e) {
        err(`${TOOL}: cannot read log ${logPath}: ${e.message} — using the report's failing region`);
        return undefined;
      }
    };
  }

  const closeCtx = { evidence, repo, sha, runUrl };
  if (verdict.outcome === 'pass') {
    out(`${TOOL}: pass — nothing to file`);
    if (ref === MAIN_REF) closeFixedIssues(closeCtx, deps);
    return 0;
  }
  if (ref !== MAIN_REF) { out(`${TOOL}: fail on ${ref} — not filing (main only)`); return 1; }

  const logText = readLog();
  const issue = composeIssue({ report, verdict, sha, base, pr: lookupMergedPr(repo, sha, deps), runUrl, logText, notes });
  fileOrComment(issue, { repo, sha, shaOnly: verdict.adjudicated || verdict.attributable.length > 0 }, deps);
  closeFixedIssues(closeCtx, deps);
  return 1;
}

// Written first in the comment on a bot:in-progress record, so a later run sees it
// and does not comment twice.
const FILES_PASS_MARKER = '<!-- windows-regression-files-pass -->';

// Close (or, for a bot:in-progress record, comment once on) every open regression
// record whose listed files all pass at this head and whose filing commit is an
// ancestor of it (#6222). A "(not adjudicated)" record is never closed: its list
// (if any) holds only what was adjudicated — in shards mode, not the shard that
// never reported. `evidence` is evidenceOf one report, or
// combineShards' union of every shard's. Every gh failure is a stderr line; the
// exit code is the caller's.
function closeFixedIssues({ evidence, repo, sha, runUrl }, deps) {
  const out = (s) => deps.stdout(`${s}\n`);
  const err = (s) => deps.stderr(`${s}\n`);
  const short = sha.slice(0, 9);
  const { set, skip } = evidence;
  if (set.unknown) { err(`${TOOL}: not closing fixed records — head failing set unknown (${set.unknown})`); return; }
  if (skip) { err(`${TOOL}: not closing fixed records — ${skip}`); return; }
  let records;
  try {
    records = JSON.parse(deps.gh(['issue', 'list', '--repo', repo, '--state', 'open', '--label', LABEL,
      '--search', 'Windows regression in:title', '--json', 'number,title,body,labels,comments', '--limit', '200']));
    if (!Array.isArray(records)) throw new Error('listing is not an array');
  } catch (e) {
    err(`${TOOL}: fixed-record lookup failed: ${e.message}`);
    return;
  }
  const failing = new Set(set.files);
  const flaky = new Set(evidence.flaky);
  for (const r of records) {
    if (!isPlainObject(r) || !Number.isInteger(r.number) || typeof r.title !== 'string'
      || !r.title.startsWith(TITLE_PREFIX) || typeof r.body !== 'string') continue;
    const n = r.number;
    if (r.title.endsWith(NOT_ADJUDICATED_SUFFIX)) { err(`${TOOL}: #${n} left open — not-adjudicated record`); continue; }
    const files = trackedFilesOf(r);
    if (files === null) { err(`${TOOL}: #${n} left open — no parseable file list`); continue; }
    if (files.some((f) => failing.has(f))) continue;
    const flakyFile = files.find((f) => flaky.has(f));
    if (flakyFile !== undefined) { err(`${TOOL}: #${n} left open — ${flakyFile} flaky-passed`); continue; }
    const recordSha = recordShaOf(r);
    if (recordSha === null) { err(`${TOOL}: #${n} left open — filing commit unknown`); continue; }
    try {
      const status = String(deps.gh(['api', `repos/${repo}/compare/${recordSha}...${sha}`, '--jq', '.status'])).trim();
      if (status !== 'ahead' && status !== 'identical') {
        err(`${TOOL}: #${n} left open — ${recordSha} is ${status} relative to ${short}`);
        continue;
      }
    } catch (e) {
      err(`${TOOL}: #${n} left open — compare ${recordSha}...${short} failed: ${e.message}`);
      continue;
    }
    const bullets = files.map((f) => `- \`${f}\``).join('\n');
    const lead = `The post-merge Windows check passed these files at ${sha} (${runUrl}):\n\n${bullets}\n`;
    const inProgress = Array.isArray(r.labels) && r.labels.some((l) => isPlainObject(l) && l.name === 'bot:in-progress');
    if (inProgress) {
      const comments = Array.isArray(r.comments) ? r.comments : [];
      if (comments.some((c) => isPlainObject(c) && typeof c.body === 'string' && c.body.includes(FILES_PASS_MARKER))) {
        out(`${TOOL}: #${n} files pass — already commented (bot:in-progress)`);
        continue;
      }
      try {
        deps.gh(['issue', 'comment', String(n), '--repo', repo, '--body-file', '-'],
          `${FILES_PASS_MARKER}\n${lead}\nThis record is in progress, so it is left open for its claimant to settle.`);
        out(`${TOOL}: #${n} files pass at ${short} — commented (bot:in-progress)`);
      } catch (e) {
        err(`${TOOL}: gh issue comment #${n} failed: ${e.message}`);
      }
      continue;
    }
    try {
      deps.gh(['issue', 'close', String(n), '--repo', repo, '--reason', 'completed', '--comment', `${lead}\nClosing: nothing listed here fails any more.`]);
      out(`${TOOL}: closed #${n} — its files pass at ${short}`);
    } catch (e) {
      err(`${TOOL}: gh issue close #${n} failed: ${e.message}`);
    }
  }
}

// Comment on the open issue already covering this commit, else file a new one.
// A gh failure is a stderr line; the caller's exit code is 1 either way.
function fileOrComment({ title, body }, { repo, sha, shaOnly }, deps) {
  const out = (s) => deps.stdout(`${s}\n`);
  const err = (s) => deps.stderr(`${s}\n`);
  const existing = findExistingIssue(repo, sha.slice(0, 9), shaOnly, deps);
  if (existing !== null) {
    try {
      deps.gh(['issue', 'comment', String(existing), '--repo', repo, '--body-file', '-'], body);
      out(`${TOOL}: commented on #${existing} (existing open issue)`);
    } catch (e) {
      err(`${TOOL}: gh issue comment failed: ${e.message}`);
    }
    return;
  }
  try {
    const url = String(deps.gh(['issue', 'create', '--repo', repo, '--label', LABEL, '--title', title, '--body-file', '-'], body)).trim();
    out(url);
  } catch (e) {
    err(`${TOOL}: gh issue create failed: ${e.message}`);
  }
}

function defaultDeps() {
  return {
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    // Bounded: a hung gh call fails this one call, not the whole `file` job.
    gh: (args, input) => execFileSync('gh', args, { input, encoding: 'utf8', timeout: GH_TIMEOUT_MS }),
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  };
}

function main(argv) {
  process.exitCode = run(argv, defaultDeps());
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { run, classify, findMergedPr, composeIssue, parseArgs, readShards, combineShards, closeFixedIssues, defaultDeps, USAGE, headFailingSet, closeSkipReason, listedFiles, trackedFilesOf, flakyPassedOf, recordShaOf, FILES_PASS_MARKER };
