// plugin/bin/lib/verify/extract.js — content-sniffed output-family detection,
// bounded failing-region extraction, and suite-count parsing (#892, AC5).
// Family is sniffed from output CONTENT, never from the check's name. Counts
// fail toward absence: anything ambiguous returns null — a wrong count would
// poison #881's future drop-detection.
// Families: tap, summary (jest/pytest/vitest), spec (node --test's default
// reporter, #3043), generic.
// `extractFailingFiles` (#1925) names the failing TEST files the same way,
// ANSI-stripped, for the runner's flaky retry; `[]` when nothing parses.
// `failingTestDetails` lists each failing test with its first failure line.
// `unattributedFailureCount` accounts spec, tap, and the jest/vitest dialects
// of summary (#3480); pytest and an ambiguous summary log return null.
'use strict';

const MAX_REGION_LINES = 100;
const GENERIC_TAIL_LINES = 30;
const MAX_SUMMARY_CHARS = 200;
const MAX_LINE_CHARS = 500;

const TAP_MARKERS = [/^not ok\b/m, /^ok \d/m, /^# tests\b/m];
// Vitest's own summary block (`Test Files  64 passed (64)` / `Tests  727 passed
// (727)`) carries no colon and no `=`-banner — #1837 adds this as its own
// dialect rather than loosening the jest/pytest regexes.
const SUMMARY_MARKERS = [
  /^FAIL /m, /^PASS /m, /^Tests:.*failed/m, /^=+ .*(passed|failed).*=+$/m,
  /^\s*Test Files\s+\d+ (?:passed|failed)/m,
];
const KNOWN_SUMMARY_CATEGORIES = ['failed', 'passed', 'skipped', 'pending', 'todo'];
// node --test's `spec` reporter — the default since Node 20 (#3043). Its
// summary is `ℹ tests N` / `ℹ pass N` / `ℹ fail N`, and every failure is
// listed after `✖ failing tests:` as `test at <path>:<line>:<col>` followed by
// the failing test's name and diagnostics. Without this family the runner
// sniffed this repo's own `npm test` output as `generic` and named no file.
const SPEC_MARKERS = [/^ℹ tests \d+/m, /^✖ failing tests:/m];
const SPEC_TEST_AT_RE = /^test at (.+):(\d+:\d+)\s*$/;

// Spec first: its markers are unambiguous, while a stray `not ok` line a test
// printed to stdout would otherwise sniff a spec log as tap.
function sniffFamily(text) {
  if (SPEC_MARKERS.some((re) => re.test(text))) return 'spec';
  if (TAP_MARKERS.some((re) => re.test(text))) return 'tap';
  if (SUMMARY_MARKERS.some((re) => re.test(text))) return 'summary';
  return 'generic';
}

function cap(lines) {
  return lines.slice(0, MAX_REGION_LINES)
    .map((line) => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line))
    .join('\n');
}

// The uncapped failing region of the two node --test families, or null for any
// other family: tap = each `not ok` line plus its trailing diagnostic block
// (node --test emits the diagnostics AFTER the failure line — same reason
// verification.md's old recipe used grep -A); spec = everything from
// `✖ failing tests:` on (null when that header is absent).
function failingRegionLines(text, family) {
  const lines = text.split('\n');
  if (family === 'tap') {
    const out = [];
    let inFailure = false;
    for (const line of lines) {
      if (/^not ok\b/.test(line)) { inFailure = true; out.push(line); continue; }
      if (/^(ok \d|# )/.test(line)) { inFailure = false; continue; }
      if (inFailure) out.push(line);
    }
    return out;
  }
  if (family === 'spec') {
    const start = lines.findIndex((line) => /^✖ failing tests:/.test(line));
    if (start !== -1) return lines.slice(start).map((line) => line.replace(/\r$/, ''));
  }
  return null;
}

function extractFailingRegion(text, family) {
  const lines = text.split('\n');
  if (family === 'tap') return cap(failingRegionLines(text, family));
  if (family === 'summary') {
    // FAIL/Error regions (2 before, 20 after each anchor) plus the trailing
    // summary block, deduplicated by line index and kept in file order.
    // #1837 review finding: sniffFamily now routes vitest output to
    // 'summary' too, but the anchors below only matched jest's/pytest's own
    // shapes — a vitest FAIL/❯/FAILED line has no leading-whitespace
    // tolerance here, and vitest's colon-free `Tests`/`Test Files` summary
    // lines never matched the trailing-summary anchor either, so a failed
    // vitest run's failingRegion could come back empty. Mirror this file's
    // own SUMMARY_FAIL_RE (below) and SUMMARY_MARKERS' vitest dialect
    // rather than diverging from patterns this file already has.
    const keep = new Set();
    lines.forEach((line, i) => {
      if (/^\s*(?:FAIL|❯|FAILED)\s|^Error:/.test(line)) {
        for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 20); j++) keep.add(j);
      }
      if (/^Tests:|^=+ .*(passed|failed).*=+$|^\s*Test Files\s+\d+ (?:passed|failed)|^\s*Tests\s+\d+ (?:passed|failed)/.test(line)) keep.add(i);
    });
    return cap([...keep].sort((a, b) => a - b).map((i) => lines[i]));
  }
  if (family === 'spec') {
    const region = failingRegionLines(text, family);
    if (region !== null) return cap(region);
  }
  return cap(lines.slice(-GENERIC_TAIL_LINES));
}

function num(match) {
  return match === null ? null : Number(match[1]);
}

function parseCounts(text, family) {
  if (family === 'tap') {
    const tests = num(text.match(/^# tests (\d+)/m));
    const pass = num(text.match(/^# pass (\d+)/m));
    const fail = num(text.match(/^# fail (\d+)/m));
    if (tests === null || pass === null || fail === null) return null;
    return { tests, pass, fail };
  }
  if (family === 'summary') {
    const lineMatch = text.match(/^Tests:.*$/m) || text.match(/^=+ .*(?:passed|failed).*=+$/m);
    if (lineMatch === null) return parseVitestCounts(text);
    const line = lineMatch[0];
    let failed = num(line.match(/(\d+) failed/));
    let passed = num(line.match(/(\d+) passed/));
    const total = num(line.match(/(\d+) total/));
    if (failed === null && passed === null) return null;
    if (total !== null) {
      const pairs = [...line.matchAll(/(\d+) ([a-z]+)/gi)]
        .filter((m) => m[2].toLowerCase() !== 'total');
      const hasUnknownCategory = pairs.some((m) => !KNOWN_SUMMARY_CATEGORIES.includes(m[2].toLowerCase()));
      if (!hasUnknownCategory) {
        const accounted = pairs.reduce((s, m) => s + Number(m[1]), 0);
        const missing = total - accounted;
        if (missing >= 0) {
          if (failed === null) failed = missing;
          else if (passed === null) passed = missing;
        }
      }
    }
    if (failed === null || passed === null) return null;
    return { tests: total === null ? passed + failed : total, pass: passed, fail: failed };
  }
  if (family === 'spec') {
    const tests = num(text.match(/^ℹ tests (\d+)/m));
    const pass = num(text.match(/^ℹ pass (\d+)/m));
    const fail = num(text.match(/^ℹ fail (\d+)/m));
    if (tests === null || pass === null || fail === null) return null;
    return { tests, pass, fail };
  }
  return null;
}

// Vitest's `Tests` line only — `Test Files` counts suites, not tests, and
// must never feed `counts.tests` (a 64-file suite is not 64 tests).
function parseVitestCounts(text) {
  const lineMatch = text.match(/^\s*Tests\s+\d+.*$/m);
  if (lineMatch === null) return null;
  const line = lineMatch[0];
  let failed = num(line.match(/(\d+) failed/));
  let passed = num(line.match(/(\d+) passed/));
  const skipped = num(line.match(/(\d+) skipped/));
  const total = num(line.match(/\((\d+)\)/));
  if (failed === null && passed === null) return null;
  if (total !== null) {
    const pairs = [...line.matchAll(/(\d+) ([a-z]+)/gi)];
    const hasUnknownCategory = pairs.some((m) => !KNOWN_SUMMARY_CATEGORIES.includes(m[2].toLowerCase()));
    if (!hasUnknownCategory) {
      const accounted = pairs.reduce((s, m) => s + Number(m[1]), 0);
      const missing = total - accounted;
      if (missing >= 0) {
        if (failed === null) failed = missing;
        else if (passed === null) passed = missing;
      }
    }
  }
  if (failed === null || passed === null) return null;
  return { tests: total === null ? passed + failed + (skipped || 0) : total, pass: passed, fail: failed };
}

// One bounded line for the report table: the counts line when one parses,
// else the last non-empty line, truncated.
function summaryLine(text, family) {
  const counts = parseCounts(text, family);
  if (counts !== null) return `tests ${counts.tests}, pass ${counts.pass}, fail ${counts.fail}`;
  const lastLine = text.split('\n').filter((l) => l.trim() !== '').pop() || '';
  return lastLine.slice(0, MAX_SUMMARY_CHARS);
}

// ANSI colour sequences, ESC-anchored (#1837: vitest's coloured summary
// defeated parseCounts). Stripped before every regex below — never
// applied to the region/summary paths, whose fixtures are colour-free.
const ANSI_RE = /\x1b\[[0-9;]*m/g;
function stripAnsi(text) { return text.replace(ANSI_RE, ''); }

// Only test files are retried — a stack frame also names the source files
// under test, and the retry template runs a test file, never a module.
const TEST_FILE_RE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?|(?:^|\/)test_[^/]+\.py|_test\.[a-z]+)$/;
// node --test: `at fn (path:line:col)` / bare `at path:line:col`, and the
// `location: 'path:line:col'` diagnostic newer runners print. Each
// alternative is delimiter-anchored (a quote, a paren, or line-start/end) —
// never bare whitespace — so the captured path can safely contain spaces or
// a Windows drive-letter colon+backslash (`C:\repo\tests\x.test.js:42:10`);
// a whitespace anchor truncated a space-containing checkout path (#3155).
// Exactly one capture group is set per match; consumers read whichever one
// matched.
const TAP_FRAME_RE = /(?:location:\s*'(.+?):\d+:\d+'|\((.+?):\d+:\d+\)|\bat\s+(.+):\d+:\d+\s*$)/g;
// vitest (` FAIL  path > name`, `❯ path (n tests | m failed)`), jest
// (`FAIL path`), pytest (`FAILED path::name`). The path capture is
// unrestricted (`.+?`) so it can contain spaces (#3155); it stops at
// whichever terminator the runner's own output shape uses — ` > ` / ` (`
// for vitest/jest, `::` for pytest's `path::name` (review finding, refs
// #1925 — `:` must not be swallowed into the capture), or end of line for a
// bare `FAIL path` — never at a bare space, which would truncate a
// space-containing path. ` [` also terminates it: vitest's `Failed Suites`
// block prints ` FAIL  path [ path ]` (#3480), and without the bracket
// terminator the suffix is swallowed into the capture. vitest's multi-project
// workspace prefixes the path with a `|project|` label (`FAIL  |unit| tests/a.test.ts > …`,
// #3676); the optional group skips that label so group 1 is the path alone.
const SUMMARY_FAIL_RE = /^\s*(?:FAIL|❯|FAILED)\s+(?:\|[^|]+\|\s+)?(.+?)(?=\s>\s|\s\(|\s\[|::|\r?$)/;

// A run of backslashes is ONE separator: node's TAP `location: '...'` line is
// YAML-quoted, so on Windows it carries `\\` per separator — read as two, the
// path never matched the cwd prefix and the same file listed twice. The fold
// also turns a UNC path outside cwd (`\\srv\share\x.test.js`) into
// `/srv/share/x.test.js` — never under cwd, so it never matches a file at
// base and fails closed (attributable).
function relativize(file, cwd) {
  const normalizedFile = file.replace(/\\+/g, '/');
  const prefix = `${cwd.replace(/\\+/g, '/').replace(/\/+$/, '')}/`;
  return normalizedFile.startsWith(prefix) ? normalizedFile.slice(prefix.length) : normalizedFile;
}

// A path extractFailingFiles would keep: a test file, never a node: internal
// — and, when the caller passes an `exists` predicate, one present in the
// checkout under test (#3153: a path absent there was never a real failing
// file of this run).
function isRetryableFile(rel, exists) {
  return TEST_FILE_RE.test(rel) && !rel.startsWith('node:') && (!exists || exists(rel));
}

// Every `test at <path>:L:C` entry ({file: raw path, loc: 'L:C', next: the
// line right after it, body: the diagnostic lines after that}, in log order)
// inside the spec reporter's `✖ failing tests:` section.
function specEntries(lines) {
  const entries = [];
  let inSection = false;
  let current = null;
  let wantNext = false;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    const m = inSection ? line.match(SPEC_TEST_AT_RE) : null;
    if (wantNext) {
      current.next = line;
      wantNext = false;
      if (!m) continue;
    }
    if (/^✖ failing tests:/.test(line)) { inSection = true; continue; }
    if (!inSection) continue;
    if (m) { current = { file: m[1], loc: m[2], next: '', body: [] }; entries.push(current); wantNext = true; continue; }
    if (current) current.body.push(line);
  }
  return entries;
}

// A spec entry is file-level when node reports the FILE itself as the failing
// test (`✖ <path> (Nms)` right under `test at <path>:1:1`) — the shape a test
// file that fails to load takes, as opposed to a failing test inside it.
const SPEC_FAIL_NAME_RE = /^✖ (.+) \(\d[\d.]*ms\)\s*$/;

// A TAP name carries an optional `# SKIP` / `# TODO` directive after it. A
// block with a directive is not a failure (TAP's `# fail` excludes it), so it
// contributes no name — a todo name at base must never cover a real failure
// at HEAD.
// `[^]` not `.`: a name or directive holding U+2028/U+2029 (which `.` stops at) still parses, separator kept.
const TAP_NAME_RE = /^\s*not ok\b(?:\s+\d+)?(?:\s+-)?\s*([^]*?)(\s+#\s*(?:SKIP|TODO)\b[^]*)?\s*$/i;

// A TAP block whose own top-level failureType is 'subtestsFailed': a parent whose failure is inherited from a child.
function isInheritedParent(block) {
  return block.keys.some((l) => l.replace(/\r$/, '').trim() === "failureType: 'subtestsFailed'");
}

const INCONCLUSIVE_RE = /test timed out after|testTimeoutFailure|cancelledBy|was cancelled|did not finish before/i;
const TAP_LOCATION_RE = /location:\s*'.*:(\d+:\d+)'/;

// The failing test names per relativized test file, in log order, as a
// multiset (a name may repeat): Map<file, (string|null)[]>. spec: the
// `✖ <name> (…)` line after each `test at` entry, minus its duration (null
// when that line does not parse). tap: each `not ok N - <name>` block's name,
// under every test file its frames name — a `# SKIP`/`# TODO` block is
// skipped. A file-level entry's name is the path itself, so it is normalized
// the same way the file is. Entries naming no test file are skipped
// (countUnmatchedFailures counts them); every other family returns an empty
// Map. `located`: each name — file-level ones included — becomes
// `<name>@<line>:<col>` (the failing site; null when the entry carries none),
// so a load failure (`1:1`) and a file-scoped hook failure stay distinct.
// `conclusiveOnly`: an entry whose diagnostics say it timed out or was
// cancelled is dropped — it did not finish, which proves nothing about
// whether it fails. A TAP block's diagnostics are its own top-level YAML keys
// only — an `error:` value can quote a child's timeout (#3153).
// `ownOnly` (#3723): a TAP block whose own top-level `failureType` key is
// 'subtestsFailed' is dropped — that parent's failure is inherited from a
// child, whose own block already carries it. The spec failing section never
// lists an inherited parent, so spec is unaffected.
function failingTestsByFile(text, family, { cwd = process.cwd(), located = false, conclusiveOnly = false, ownOnly = false, exists } = {}) {
  const byFile = new Map();
  const add = (rel, name, loc, diagnostics) => {
    if (conclusiveOnly && diagnostics.some((l) => INCONCLUSIVE_RE.test(l))) return;
    let named = name !== null && relativize(name, cwd) === rel ? rel : name;
    if (located && named !== null) named = loc ? `${named}@${loc}` : null;
    if (!byFile.has(rel)) byFile.set(rel, []);
    byFile.get(rel).push(named);
  };
  const lines = stripAnsi(text).split('\n');
  if (family === 'spec') {
    for (const { file, loc, next, body } of specEntries(lines)) {
      const rel = relativize(file, cwd);
      if (!isRetryableFile(rel, exists)) continue;
      const m = next.match(SPEC_FAIL_NAME_RE);
      add(rel, m ? m[1] : null, loc, body);
    }
  }
  if (family === 'tap') {
    for (const block of tapBlocks(lines)) {
      const parsed = block.line.replace(/\r$/, '').match(TAP_NAME_RE);
      if (!parsed) continue;
      const [, name, directive] = parsed;
      if (directive) continue;
      if (ownOnly && isInheritedParent(block)) continue;
      const locLine = block.frames.map((l) => l.match(TAP_LOCATION_RE)).find(Boolean);
      tapBlockFiles(block, cwd, exists).forEach((rel) => add(rel, name, locLine ? locLine[1] : null, block.keys));
    }
  }
  return byFile;
}

const SPEC_DIRECTIVE_RE = /^[✖⚠] .* \(\d[\d.]*ms\) # (?:SKIP|TODO)\b/;
const ERROR_CLASS_PREFIX_RE = /^[A-Z][\w$.]*(?: \[[A-Z0-9_]+\])?: /;
const BARE_ERROR_CLASS_RE = /^[A-Za-z_$][\w$.]*(?: \[[A-Z0-9_]+\])?$/;
const STACK_FRAME_RE = /^at /;
// The point's `not ok N - ` prefix; the name is the rest of the line, never trimmed.
const TAP_POINT_PREFIX_RE = /^\s*not ok(?: \d+)?(?: - )?/i;

function specFirstLine(body) {
  const first = body.map((l) => l.trim()).find((l) => l !== '');
  if (first === undefined || STACK_FRAME_RE.test(first) || BARE_ERROR_CLASS_RE.test(first)) return null;
  return first.replace(ERROR_CLASS_PREFIX_RE, '');
}

// The first non-empty line of a YAML scalar value written inline (quoted or
// plain), or null.
function yamlInlineFirstLine(value) {
  let text = value;
  if (/^'[^]*'$/.test(value)) text = value.slice(1, -1).replace(/''/g, "'");
  else if (/^"[^]*"$/.test(value)) {
    try { text = JSON.parse(value); } catch { text = value.slice(1, -1); }
  }
  return text.split(/\n|\u2028|\u2029/).find((l) => l.trim() !== '') ?? null;
}

// A TAP block's own top-level `error:` first line, or null. Only the block's
// own top-level key lines are read (keys), never a quoted child's nested one.
function tapFirstLine(block) {
  const keyLine = block.keys.map((l) => l.replace(/\r$/, '')).find((l) => /^\s*error:/.test(l));
  if (keyLine === undefined) return null;
  const [, indent, rest] = keyLine.match(/^(\s*)error:\s*([^]*)$/);
  if (!/^[|>][+-]?\d*$/.test(rest)) return rest === '' ? null : yamlInlineFirstLine(rest);
  const body = block.body.map((l) => l.replace(/\r$/, ''));
  for (let i = body.indexOf(keyLine) + 1; i > 0 && i < body.length; i++) {
    if (body[i].trim() === '') continue;
    if (body[i].length - body[i].trimStart().length <= indent.length) return null;
    return body[i].trim();
  }
  return null;
}

// Every failing test with its first failure line, in log order: Array<{file,
// name, line}> — file relativized like failingTestsByFile's keys, name as the
// log prints it (null when a spec entry's name line does not parse), line the
// failure's first message line (null when none). The same ownOnly rule as
// failingTestsByFile applies: a TAP parent with top-level failureType
// 'subtestsFailed' and any # SKIP / # TODO point (spec or TAP) are left out.
// spec: the first non-empty body line after the `✖ name (…)` line, minus a
// leading error-class prefix; a bare class name (`Error`) or a stack frame
// (`at …`) carries no message, so it reads null. tap: the block's own
// top-level `error:` key — a quoted scalar unquoted, or a block scalar's
// first non-empty line. Every other family returns [].
function failingTestDetails(text, family, { cwd = process.cwd(), exists } = {}) {
  const details = [];
  const lines = stripAnsi(text).split('\n');
  if (family === 'spec') {
    for (const { file, next, body } of specEntries(lines)) {
      const rel = relativize(file, cwd);
      if (!isRetryableFile(rel, exists) || SPEC_DIRECTIVE_RE.test(next)) continue;
      const m = next.match(SPEC_FAIL_NAME_RE);
      const name = m ? m[1] : null;
      details.push({ file: rel, name: name !== null && relativize(name, cwd) === rel ? rel : name, line: specFirstLine(body) });
    }
  }
  if (family === 'tap') {
    for (const block of tapBlocks(lines)) {
      const notOk = block.line.replace(/\r$/, '');
      const parsed = notOk.match(TAP_NAME_RE);
      if (!parsed || parsed[2]) continue;
      if (isInheritedParent(block)) continue;
      const name = notOk.slice(notOk.match(TAP_POINT_PREFIX_RE)[0].length);
      const line = tapFirstLine(block);
      tapBlockFiles(block, cwd, exists).forEach((rel) => {
        details.push({ file: rel, name: relativize(name, cwd) === rel ? rel : name, line });
      });
    }
  }
  return details;
}

// The `ℹ cancelled N` (spec) / `# cancelled N` (tap) count, or null when the
// log carries none — a cancelled test did not finish, so a log with any is no
// evidence of what fails.
function cancelledCount(text, family) {
  const re = { spec: /^ℹ cancelled (\d+)/m, tap: /^# cancelled (\d+)/m }[family];
  const m = re && stripAnsi(text).match(re);
  return m ? Number(m[1]) : null;
}

// Why a failing log may owe a serial rerun (#5150): 'cancelled' (a cancelled
// count), 'inconclusive-marker' (a line of the UNCAPPED failing region matches
// INCONCLUSIVE_RE), 'timeout-pattern' (a project-declared literal substring,
// matched with `includes` on ANSI-stripped text, never a regex), else null —
// checked in that order. Adjudication reads the verdict only to decide whether
// reruns fan out. Unlike failingTestsByFile's `conclusiveOnly` (which tests
// INCONCLUSIVE_RE against a block's own top-level key lines so a quoted child
// timeout cannot make its parent inconclusive), this reads the whole failing
// region: a quoted child timeout can over-match, which costs speed (reruns run
// serially), never a verdict. A family with no failing region (summary,
// generic) reads the whole stripped text. On tap the marker scan reads only
// top-level `not ok` blocks, so a child's timeout (an indented block before its
// parent) shows there through the cancelled count, or through a declared
// pattern, which matches the whole stripped text.
function timeoutEvidence(text, family, patterns = []) {
  if ((cancelledCount(text, family) || 0) > 0) return 'cancelled';
  const stripped = stripAnsi(text);
  const region = failingRegionLines(stripped, family) || stripped.split('\n');
  if (region.some((line) => INCONCLUSIVE_RE.test(line))) return 'inconclusive-marker';
  if (patterns.some((p) => stripped.includes(p))) return 'timeout-pattern';
  return null;
}

// Every test point a single-file log reports. `all`/`passed` count leaf names
// (pass, fail or skip — suites included / only the ones that ran and passed,
// no SKIP/TODO directive), `paths` counts suite paths; `failed` lists each
// failing point by its suite path (a JSON array of names, so no name can
// fake a nesting boundary; a multiset in log order — suites and parent tests
// included), so two tests sharing a leaf name in different suites stay
// distinct. spec reads the tree above `✖ failing tests:` (that section
// repeats failures), nesting from `▶ name` openers and their same-indent
// closers; tap reads every `ok`/`not ok` line at any indentation, nesting
// from `# Subtest: name` lines. Names are read byte-for-byte on both sides,
// never trimmed. `wellFormed` is false when the nesting does not close
// cleanly — a point at a suite's indent that is not its closer, a point
// shallower than an open suite, or a suite still open at the end (a name
// containing a newline prints across lines) — and such a tree is no
// evidence of anything. A parent (a suite, or a test with subtests) appears in
// `failed` only when it failed in its own right — spec: it has its own
// `✖ failing tests:` entry (a hook failure); tap: its block's failureType is
// not 'subtestsFailed' — never for a failure it only inherits from a child,
// which the child's own entry already carries. Any ` # …` suffix (SKIP, TODO,
// a `t.skip('reason')` message) marks a point that neither passed nor
// failed. Other families: empty and well-formed.
const SPEC_TREE_RE = /^( *)([✔✖﹣]) (.+) \(\d[\d.]*ms\)( # .*)?$/;
const SPEC_OPEN_RE = /^( *)▶ (.*)$/;
const TAP_POINT_RE = /^( *)(not ok|ok)(?= |$)(?: \d+)?(?: - )?(.*?)( # (?:SKIP|TODO)\b.*)?$/i;
const TAP_OPEN_RE = /^( *)# Subtest: (.*)$/;
function testTree(text, family) {
  const all = new Map();
  const passed = new Map();
  const paths = new Map();
  const failures = [];
  let wellFormed = true;
  const bump = (map, name) => map.set(name, (map.get(name) || 0) + 1);
  const open = [];
  let lastPoint = null;
  let yaml = null;
  const point = (indent, name, ok, fail) => {
    const top = open[open.length - 1];
    let parent = false;
    if (top && indent < top.indent) wellFormed = false;
    if (top && indent === top.indent) {
      if (top.name === name) { open.pop(); parent = top.hasChildren; } else wellFormed = false;
    }
    if (open.length) open[open.length - 1].hasChildren = true;
    const qualified = JSON.stringify([...open.map((o) => o.name), name]);
    bump(all, name);
    bump(paths, qualified);
    if (ok) bump(passed, name);
    lastPoint = { indent, failure: fail ? { qualified, name, parent, inherited: false } : null };
    if (fail) failures.push(lastPoint.failure);
  };
  if (family !== 'spec' && family !== 'tap') return { all, passed, paths, failed: [], wellFormed };
  const listed = new Map();
  let inFailingSection = false;
  let afterTestAt = false;
  for (const raw of stripAnsi(text).split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (family === 'spec') {
      if (inFailingSection) {
        if (afterTestAt) { const n = line.match(SPEC_FAIL_NAME_RE); if (n) bump(listed, n[1]); }
        afterTestAt = SPEC_TEST_AT_RE.test(line);
        continue;
      }
      if (/^✖ failing tests:/.test(line)) { inFailingSection = true; continue; }
      const o = line.match(SPEC_OPEN_RE);
      if (o) { open.push({ indent: o[1].length, name: o[2] }); continue; }
      const m = line.match(SPEC_TREE_RE);
      if (m) point(m[1].length, m[3], m[2] === '✔' && !m[4], m[2] === '✖' && !m[4]);
    } else {
      // A point's YAML diagnostics block (`---` … `...`, two spaces deeper
      // than the point) is data, never test points — an assertion's
      // expected/actual text can hold `not ok …` or `failureType:` lines.
      // Only the block's own top-level `failureType` key is read: a parent
      // whose failure is only its subtests' says 'subtestsFailed'.
      if (yaml) {
        if (line === `${yaml.pad}...`) yaml = null;
        else if (yaml.failure && yaml.failure.parent && line === `${yaml.pad}failureType: 'subtestsFailed'`) yaml.failure.inherited = true;
        continue;
      }
      if (lastPoint && line === `${' '.repeat(lastPoint.indent + 2)}---`) {
        yaml = { pad: ' '.repeat(lastPoint.indent + 2), failure: lastPoint.failure };
        continue;
      }
      const o = line.match(TAP_OPEN_RE);
      if (o) { open.push({ indent: o[1].length, name: o[2] }); continue; }
      const m = line.match(TAP_POINT_RE);
      if (m) point(m[1].length, m[3], m[2].toLowerCase() === 'ok' && !m[4], m[2].toLowerCase() === 'not ok' && !m[4]);
    }
  }
  if (open.length > 0) wellFormed = false;
  if (family === 'spec') {
    // A spec parent failed in its own right only when the failing section
    // lists it. Failing leaves take their own listings first; what is left
    // under a name vouches for that name's parents — none left: all
    // inherited; one per parent: all their own; anything else is ambiguous,
    // and the tree is no evidence.
    const take = (name) => { if (listed.get(name)) listed.set(name, listed.get(name) - 1); };
    failures.filter((f) => !f.parent).forEach((f) => take(f.name));
    const parentsByName = new Map();
    failures.filter((f) => f.parent).forEach((f) => parentsByName.set(f.name, [...(parentsByName.get(f.name) || []), f]));
    parentsByName.forEach((parents, name) => {
      const left = listed.get(name) || 0;
      if (left === 0) parents.forEach((f) => { f.inherited = true; });
      else if (left !== parents.length) wellFormed = false;
    });
  }
  const failed = failures.filter((f) => !f.inherited).map((f) => f.qualified);
  return { all, passed, paths, failed, wellFormed };
}

// Relativized forward-slash test paths whose failing entries are ALL
// file-level (the name is the path itself). A file with any per-test entry
// is absent. Families other than spec and tap return an empty Set.
function fileLevelFailures(text, family, { cwd = process.cwd(), exists } = {}) {
  const fileLevel = new Set();
  failingTestsByFile(text, family, { cwd, exists }).forEach((names, rel) => {
    if (names.every((n) => n === rel)) fileLevel.add(rel);
  });
  return fileLevel;
}

// Every `test at` entry in a spec log's failing section, matched or not — the
// adjudicator's check that the list accounts for `ℹ fail N`.
function specEntryCount(text) { return specEntries(stripAnsi(text).split('\n')).length; }

// The YAML keys whose values are the failing point's own site: its
// `location:` and its `stack:`. Every other key (`error:`, `expected:`,
// `actual:`) is message text, which can quote a whole TAP document a test
// spawned (#3153) — its paths are that child's, never this point's.
const TAP_FRAME_KEYS = new Set(['location', 'stack']);

// The shared TAP line classifier (#3404): one entry per input line, in order,
// {kind: 'notOk' | 'ok' | 'subtest' | 'comment' | 'yamlOpen' | 'yaml' |
// 'yamlClose' | 'other', indent: the CR-stripped line's leading-whitespace
// length, owner: the index of the `not ok` line whose block holds this line
// (itself, its body, its YAML block included) or -1 — ownership continues past
// the block's yamlClose until the next test point or `# ` line, because
// tapBlocks' body and frames include those lines, key: on a 'yaml' line the
// top-level YAML key in force, else null, keyStart: true on a 'yaml' line that
// starts a `name:` key}. A block ends at the next test point or `# ` line at
// any indentation.
function tapLines(lines) {
  const entries = [];
  let owner = -1;
  let pointPad = null;
  let yamlPad = null;
  let keyPad = null;
  let yamlKey = null;
  lines.forEach((raw, index) => {
    const line = raw.replace(/\r$/, '');
    const entry = { kind: 'other', indent: line.match(/^\s*/)[0].length, owner, key: null, keyStart: false };
    entries.push(entry);
    // A point's YAML block (`---` … `...`, two spaces deeper) is its body,
    // never a new point — an assertion's expected/actual text can hold
    // `not ok …` lines. The `...` terminator is always matched at `yamlPad`
    // (the `---` line's own indent) — node never varies it. Keys are a
    // different matter: node puts them at `yamlPad` too, but a non-node TAP
    // producer (tape-style) can indent them deeper, so the key indent is
    // whatever the FIRST non-blank line after `---` uses (falling back to
    // `yamlPad` when the block closes before any non-blank line) — a line at
    // exactly that indent starts a key; deeper lines continue it.
    if (yamlPad !== null) {
      if (line === `${yamlPad}...`) { entry.kind = 'yamlClose'; yamlPad = null; keyPad = null; return; }
      entry.kind = 'yaml';
      if (keyPad === null) {
        const firstNonBlank = line.match(/^(\s*)\S/);
        if (firstNonBlank) keyPad = firstNonBlank[1];
      }
      if (keyPad !== null && line.startsWith(keyPad) && line.length > keyPad.length && line[keyPad.length] !== ' ') {
        const key = line.slice(keyPad.length).match(/^([A-Za-z_]+):/);
        yamlKey = key ? key[1] : null;
        entry.keyStart = key !== null;
      }
      entry.key = yamlKey;
      return;
    }
    if (pointPad !== null && line === `${pointPad}  ---`) {
      entry.kind = 'yamlOpen';
      yamlPad = `${pointPad}  `;
      keyPad = null;
      yamlKey = null;
      return;
    }
    const notOk = line.match(/^(\s*)not ok\b/);
    if (notOk) { entry.kind = 'notOk'; owner = index; entry.owner = index; pointPad = notOk[1]; return; }
    const ok = line.match(/^(\s*)ok \d/);
    if (ok) { entry.kind = 'ok'; owner = -1; entry.owner = -1; pointPad = ok[1]; return; }
    if (/^\s*# /.test(line)) {
      entry.kind = /^\s*# Subtest:/.test(line) ? 'subtest' : 'comment';
      owner = -1;
      entry.owner = -1;
      pointPad = null;
    }
  });
  return entries;
}

// Every TAP `not ok` block, at any indentation (a failing subtest nests under
// its suite), in log order: {line: the `not ok` line, body: the lines after
// it up to the next test point or `# ` line at any indentation, frames: the
// body lines that can name this point's own file — every line outside its
// YAML block, and inside it only the `location:`/`stack:` keys; keys: its own
// top-level YAML key lines, never their continuation lines}.
function tapBlocks(lines) {
  const blocks = [];
  const byLine = new Map();
  tapLines(lines).forEach((entry, i) => {
    if (entry.kind === 'notOk') {
      const block = { line: lines[i], body: [], frames: [], keys: [] };
      blocks.push(block);
      byLine.set(i, block);
      return;
    }
    const block = byLine.get(entry.owner);
    if (!block) return;
    block.body.push(lines[i]);
    if (entry.kind === 'other' || (entry.kind === 'yaml' && TAP_FRAME_KEYS.has(entry.key))) block.frames.push(lines[i]);
    if (entry.keyStart) block.keys.push(lines[i]);
  });
  return blocks;
}

// Every TAP `not ok` block, counted the same way `specEntryCount` counts
// spec entries — the accounting `unattributedFailureCount` compares against
// `# fail` + `# cancelled`.
function tapBlockCount(text) { return tapBlocks(stripAnsi(text).split('\n')).length; }

// The relativized test files one TAP block's own frames name, deduped.
function tapBlockFiles(block, cwd, exists) {
  const files = [];
  for (const line of block.frames) {
    for (const m of line.matchAll(TAP_FRAME_RE)) {
      const rel = relativize(m[1] ?? m[2] ?? m[3], cwd);
      if (isRetryableFile(rel, exists) && !files.includes(rel)) files.push(rel);
    }
  }
  return files;
}

// How many failing entries extractFailingFiles silently drops: a spec entry
// whose path is no test file (or a node: internal), or a TAP `not ok` block
// whose frames name no test file. The baseline adjudicator refuses to
// classify when this is non-zero — an undercounted file list must never read
// as a clean pass. Every other family returns 0.
function countUnmatchedFailures(text, family, { cwd = process.cwd(), exists } = {}) {
  const lines = stripAnsi(text).split('\n');
  if (family === 'tap') return tapBlocks(lines).filter((b) => tapBlockFiles(b, cwd, exists).length === 0).length;
  if (family !== 'spec') return 0;
  return specEntries(lines)
    .filter(({ file }) => !isRetryableFile(relativize(file, cwd), exists)).length;
}

// The runner behind a summary-family log, from its own summary block: jest
// prints `Test Suites:`/`Tests:` (colon), vitest a colon-free `Test Files  N`.
// null when neither (pytest, anything unrecognized) or more than one — a log
// carrying two runners' markers (jest and vitest, or either beside pytest's
// `=== 1 failed in 0.02s ===` banner) is ambiguous, and accounting against
// one runner's summary line would read the other's failures as accounted
// (#3480). Expects ANSI-stripped text.
function summaryDialect(text) {
  const jest = /^Test Suites:/m.test(text) || /^Tests:/m.test(text);
  const vitest = /^\s*Test Files\s+\d+/m.test(text);
  const pytest = /^=+ .*\b(?:passed|failed|errors?)\b.* in [\d.]+s.*=+$/m.test(text);
  if (pytest || jest === vitest) return null;
  return jest ? 'jest' : 'vitest';
}

// Runner lines that fail the run yet name no test file, so retrying the named
// files would clear a check that still fails (#3480). Each line counts one.
// No runner-specific wording matches the other runner's output, and Node's
// crash trailer belongs to both, so the list applies to both dialects.
const UNATTRIBUTED_LINE_RES = [
  // jest's three coverage-failure wordings (CoverageReporter.js: `Jest:
  // "global" coverage threshold for lines (100%) not met: 66.66%`, a negative
  // threshold's `Jest: Uncovered count for lines (5) exceeds global threshold
  // (2)`, and a path/glob group with no data, `Jest: Coverage data for X was
  // not found.`).
  /^Jest: (?:.*coverage threshold for .* not met|Uncovered count for .* exceeds|Coverage data for .* was not found)/gm,
  // vitest's `ERROR: Coverage for lines (50%) does not meet global threshold
  // (100%)` (or `"glob" threshold`).
  /^ERROR: Coverage for .* does not meet .*threshold/gm,
  // jest's obsolete snapshots: TestScheduler.js fails the run on an unchecked
  // snapshot or an orphaned snapshot file unless `-u` was passed, and the only
  // trace is the summary's `Snapshots:   1 obsolete, …` / `1 file obsolete`.
  // (vitest reports obsolete snapshots without failing the run.)
  /^Snapshots:.*\bobsolete\b/gm,
  // jest's global setup/teardown (runGlobalHook.js): `Error: Jest: Got error
  // running globalTeardown - <path>, reason: …`, under whatever name the thrown
  // error carries (`TypeError: Jest: …` for a module that exports no
  // function), and any other `Error: Jest: ` crash jest-cli prints.
  /^(?:[\w$.]*Error(?: \[[\w-]+\])?: Jest: |(?:[\w$.]+: )?Jest: Got error running global(?:Setup|Teardown)\b)/gm,
  // vitest's global setup/teardown (cli-api): the `⎯ Error during global
  // setup ⎯` banner and `error during global teardown of <file>`.
  /^(?:⎯+ )?error during global (?:setup|teardown)\b/gim,
  // Node's own fatal-exception trailer (`Node.js v22.23.2`): the runner
  // process crashed after its summary printed, e.g. on an unhandled rejection
  // a global teardown left behind.
  /^Node\.js v\d+\.\d+\.\d+\s*$/gm,
];

// A run cut short before every test file reported (#3480). jest's bail prints
// `Test Suites: 1 failed, 1 of 3 total`, but a skipped suite prints the same
// `N of M` form (`1 failed, 1 skipped, 1 passed, 2 of 3 total`), so only a
// reported count (failed + skipped + passed) below M is a cut. vitest 1.6
// prints no bail marker: its cancelled files read `2 skipped`, so any skipped
// file counts, a whole-file `describe.skip` included. That over-refusal only
// falls back to the whole-suite re-run.
function interruptedRun(summary, dialect) {
  if (dialect === 'vitest') return /\b[1-9]\d* skipped\b/.test(summary);
  const of = summary.match(/(\d+) of (\d+) total/);
  if (!of) return false;
  const reported = [...summary.matchAll(/(\d+) (?:failed|skipped|passed)\b/g)].reduce((s, m) => s + Number(m[1]), 0);
  return reported < Number(of[2]);
}

// jest's closing line on a normal run: SummaryReporter's `_getTestSummary`
// prints `Ran all test suites` with the pattern or project filter, then a
// period. A jest log whose last line is anything else crashed after its summary
// (#3674). vitest has no counterpart: it writes its summary to stdout and its
// failure blocks to stderr, so either can end the piped log
// (`vitest-summary-last.txt`).
const JEST_TRAILER_RE = /^Ran all test suites\b.*\.$/;

// `jest --silent` never prints that trailer: SummaryReporter (@jest/reporters
// 29.7.0, SummaryReporter.js:124) appends it only when `!globalConfig.silent`,
// while getSummary.js always ends the summary block with the `Time:` line.
// Summary and trailer leave in one `this.log(message)` write, so a crash cannot
// end a log exactly on `Time:` — a crash under `--silent` prints after it.
const JEST_SILENT_TIME_RE = /^Time:\s+\d/;

// The check command's own stdout+stderr is one log (run.js), so a package
// manager appends its failure lines after jest's trailer. Captured forms only,
// each anchored on the trimmed line: yarn classic 1.22.22 prints the first two,
// pnpm 9.15.9 the third; npm 10.9.8 appends nothing. Any other trailing text
// still refuses (fail closed). Stripped from the end of the log only.
const WRAPPER_TRAILER_RES = [
  /^error Command failed with exit code \d+\.$/, // yarn 1.22.22
  /^info Visit https:\/\/yarnpkg\.com\/en\/docs\/cli\/run for documentation about this command\.$/, // yarn 1.22.22
  /^ELIFECYCLE\s+Test failed\. See above for more details\.$/, // pnpm 9.15.9: U+2009 padding around ELIFECYCLE, so \s
];

// True when a jest log ends the way a normal run does (see the two constants above).
function endsLikeNormalJestRun(clean) {
  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  while (lines.length && WRAPPER_TRAILER_RES.some((re) => re.test(lines[lines.length - 1]))) lines.pop();
  const lastLine = lines.pop();
  return lastLine !== undefined && (JEST_TRAILER_RE.test(lastLine) || JEST_SILENT_TIME_RE.test(lastLine));
}

// The summary family's per-dialect accounting (#3480) — see the comment on
// `unattributedFailureCount`. null for pytest and an ambiguous log.
function summaryUnattributedCount(text, { cwd }) {
  const clean = stripAnsi(text);
  const dialect = summaryDialect(clean);
  if (dialect === null) return null;
  const named = new Set();
  let unmatched = 0;
  for (const line of clean.split('\n')) {
    if (!/^\s*FAIL\s/.test(line)) continue;
    const m = line.match(SUMMARY_FAIL_RE);
    const rel = m && relativize(m[1], cwd);
    if (rel && isRetryableFile(rel)) named.add(rel);
    else unmatched += 1;
  }
  let nonFile = UNATTRIBUTED_LINE_RES.reduce((sum, re) => sum + (clean.match(re) || []).length, 0);
  if (dialect === 'vitest') {
    const errors = clean.match(/^\s*Errors\s+(\d+) errors?\b/m);
    // `Unhandled Rejection` is the banner of a main-process rejection (a
    // reporter's `onFinished`) printed after the summary — no `Errors` line.
    // `Source Errors` is the typecheck pool's block for errors outside every
    // test file, which fails the run the same way.
    const errorsCount = errors ? Number(errors[1]) : 0;
    const hasBanner = /^⎯+ (?:Unhandled (?:Errors?|Rejections?)|Source Errors) ⎯+/m.test(clean);
    nonFile += Math.max(errorsCount, hasBanner ? 1 : 0);
  }
  // More than one summary line is a concatenated multi-run log: the first
  // run's total never accounts for the rest.
  const totalLines = clean.match(dialect === 'jest' ? /^Test Suites:.*$/gm : /^\s*Test Files\s.*$/gm) || [];
  if (totalLines.length > 1) nonFile += 1;
  if (totalLines.length === 1 && interruptedRun(totalLines[0], dialect)) nonFile += 1;
  // A jest run that crashed after its summary (a results processor that threw)
  // prints no line an enumerated channel matches, so the trailer guard counts
  // it. Only when no channel counted anything (`unmatched` FAIL lines included):
  // a channel that already counted the same crash would otherwise count it twice.
  if (dialect === 'jest' && unmatched + nonFile === 0 && !endsLikeNormalJestRun(clean)) nonFile += 1;
  if (unmatched + nonFile > 0) return unmatched + nonFile;
  if (totalLines.length === 0) return 1;
  const failed = totalLines[0].match(/(\d+) failed/);
  return Math.abs(named.size - (failed ? Number(failed[1]) : 0));
}

// Whether a spec/tap log's failing-file list accounts for the whole
// failure — the same accounting `baseline.js`'s `adjudicate` already
// applies before trusting a classification, reused here so the flaky-retry
// hook (#3066) fails closed on the identical gap: a failure
// `countUnmatchedFailures` could not attribute to any test file, a log
// whose summary counts don't parse (truncated or unrecognized — spec and
// tap alike, since TAP's `# fail N` line is exactly as parseable a summary
// as spec's `ℹ fail`), or a failing-entry count that does not add up to
// `ℹ fail`/`# fail` + `ℹ cancelled`/`# cancelled` — any of these means the
// failing-file list used to plan a retry is an undercount, so retrying and
// passing those named files would wrongly clear the whole check. Returns 0
// (accounted) or a positive count (unattributed). The summary family is
// accounted per dialect (#3480): jest compares the distinct test files on its
// `FAIL` lines against `Test Suites: N failed`, vitest against `Test Files N
// failed` plus its `Errors` block, and both add every `FAIL` line naming no
// test file, every `UNATTRIBUTED_LINE_RES` line (coverage, a global hook, a
// jest obsolete snapshot, a crashed runner), an interrupted run, a jest log
// that does not end on its `Ran all test suites` trailer or a `--silent`
// run's `Time:` line, bar a yarn/pnpm failure trailer (#3674), and a log
// carrying more than one summary line — failures no file accounts for.
// pytest (collection `ERROR`s sit outside every `FAILED` line) and an
// ambiguous summary log (more than one runner's markers, or none) return null, as
// does every family other than spec/tap/summary — no failure-accounting guard
// exists for it (the same refusal `baseline.js`'s `adjudicate` applies), so a
// caller must never read null as accounted (#3204).
function unattributedFailureCount(text, family, { cwd = process.cwd() } = {}) {
  if (family === 'summary') return summaryUnattributedCount(text, { cwd });
  if (family !== 'spec' && family !== 'tap') return null;
  const unmatched = countUnmatchedFailures(text, family, { cwd });
  if (unmatched > 0) return unmatched;
  const counts = parseCounts(text, family);
  if (counts === null) return 1;
  const cancelled = cancelledCount(text, family) || 0;
  const entries = family === 'spec' ? specEntryCount(text) : tapBlockCount(text);
  const expected = counts.fail + cancelled;
  return entries === expected ? 0 : Math.abs(entries - expected);
}

// Deduped, log-order, repo-relative test files named by the failing part of
// the log. `[]` whenever nothing parses — no parse ⇒ no retry (the caller
// never guesses). TAP: frames inside `not ok` blocks only, so a passing
// test that printed a stack never reads as failing.
function extractFailingFiles(text, family, { cwd = process.cwd(), exists } = {}) {
  const lines = stripAnsi(text).split('\n');
  const found = [];
  const push = (file) => {
    const rel = relativize(file, cwd);
    if (isRetryableFile(rel, exists) && !found.includes(rel)) found.push(rel);
  };
  if (family === 'tap') {
    tapBlocks(lines).forEach((b) => tapBlockFiles(b, cwd, exists).forEach(push));
    return found;
  }
  if (family === 'summary') {
    for (const line of lines) {
      const m = line.match(SUMMARY_FAIL_RE);
      if (m) push(m[1]);
    }
    return found;
  }
  if (family === 'spec') specEntries(lines).forEach(({ file }) => push(file));
  return found;
}

module.exports = {
  sniffFamily, extractFailingRegion, parseCounts, summaryLine,
  stripAnsi, extractFailingFiles, countUnmatchedFailures, unattributedFailureCount, summaryDialect, fileLevelFailures, failingTestsByFile, failingTestDetails, specEntryCount,
  cancelledCount, timeoutEvidence, testTree, tapLines, TEST_FILE_RE,
  MAX_REGION_LINES, GENERIC_TAIL_LINES, MAX_LINE_CHARS,
};
