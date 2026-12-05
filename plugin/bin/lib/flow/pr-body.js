// bin/lib/flow/pr-body.js — composes and repairs a pr-first run's PR-early
// body (schema documented in skills/_shared/pr-early-run-lifecycle.md's
// Step 3 and Dual-marker scheme). Mechanizes the template every PR-early
// `gh pr create`/repair call site used to hand-compose inline (#2997) —
// nothing else in this module reads or writes a file; callers own the
// `gh pr create --body-file` / `gh pr edit --body-file` round-trip. Also
// parses build's premise-reversal decisions.md lines and rewrites the Spec
// summary span from them (#3050).
'use strict';

const path = require('node:path');
const { escapeRegExp } = require('../shared-primitives');
const { neutralizeClosingPhrases } = require('./closing-links');
const { expressMarker } = require('../express/sampling');
const { fencedLineMask } = require('../markdown-blocks');
const { isRepoRelativeRunDir } = require('../run-dir-guard');

// The five canonical phase rows every PR-early body starts with, unchecked
// and in this order — never narrowed to a run's step list (#2877): a skipped
// phase's row is removed at its own would-be exit, never predicted here.
const CANONICAL_PHASES = ['build', 'test', 'review', 'polish', 'wrap-up'];

// Dual-marker scheme (_shared/pr-early-run-lifecycle.md#929) — every marker
// is written in both an HTML-comment form (what a gh-present read sees) and
// a plain-text companion (what survives a gh-absent MCP read, which strips
// every `<!-- ... -->` span). Neither form is ever removed once written.
function runMarkerHtml(runId) {
  return `<!-- claude-tweaks-run: ${runId} -->`;
}
function runMarkerPlain(runId) {
  return `claude-tweaks-run: ${runId}`;
}

function composePhasesBlock() {
  const rows = CANONICAL_PHASES.map((p) => `- [ ] ${p}`).join('\n');
  return [
    '<!-- phases-start -->',
    '[claude-tweaks-phases-start]',
    rows,
    '[claude-tweaks-phases-end]',
    '<!-- phases-end -->',
  ].join('\n');
}

function composeFixesSpan(fixesLines) {
  const lines = fixesLines && fixesLines.length ? fixesLines : [];
  return [
    '<!-- fixes-start -->',
    '[claude-tweaks-fixes-start]',
    ...lines,
    '[claude-tweaks-fixes-end]',
    '<!-- fixes-end -->',
  ].join('\n');
}

// The line's shape, with `runDir` written verbatim (`{run-dir}` when falsy).
function formatResumeLine({ runDir, target, nextStep }) {
  return `\`PIPELINE_RUN_DIR="${runDir || '{run-dir}'}" /claude-tweaks:flow "${target}" ${nextStep}\``;
}

// runDir -> the repository-relative form a public PR body may carry (#6421):
// from the `.claude-tweaks/pipelines` segments onward, `\` turned into `/`. Any
// other absolute value (either platform's rules) returns undefined, so the
// composer writes the `{run-dir}` placeholder and never a machine path; any
// other value comes back unchanged.
function repoRelativeRunDir(runDir) {
  if (!runDir) return runDir;
  const m = /(?:^|[\\/])(\.claude-tweaks[\\/]pipelines(?:[\\/].*)?)$/.exec(runDir);
  if (m) return m[1].replace(/\\/g, '/');
  return path.posix.isAbsolute(runDir) || path.win32.isAbsolute(runDir) ? undefined : runDir;
}

// Writes the dir repository-relative (repoRelativeRunDir); pr-early-open.js is
// the caller that passes an absolute one.
function composeResumeLine({ runDir, target, nextStep }) {
  return formatResumeLine({ runDir: repoRelativeRunDir(runDir), target, nextStep });
}

// formatResumeLine's parser twin, pinned by the round-trip test. Its untrusted
// input is a PR body whose Resume line /tidy renders as a paste command, so
// only the exact emitted shape passes (#4596). The dir and target classes are
// allowlists, not exclusions, because the line is rendered as a paste command:
// bash `!` history expansion runs inside double quotes, and a control byte
// reaches the terminal as an escape sequence.
// Compatibility (#6421, Don'ts IL-85): the dir class still admits the absolute
// form, so bodies composed before #6421 keep parsing. Removal condition: narrow
// the dir class to the relative form, in its own record, once two minor releases
// have shipped since the release carrying #6421 (so no run started on a
// pre-#6421 release in any project using the plugin can still be open and
// resuming) and `gh pr list --state open --search '"PIPELINE_RUN_DIR=\"/" in:body'`
// finds no open PR in this repository.
const RESUME_LINE_RE = /^`PIPELINE_RUN_DIR="([A-Za-z0-9._~\/:@+, -]+)" \/claude-tweaks:flow "([A-Za-z0-9#,._ -]+)" ([a-z][a-z,-]*)`$/;

// (line, runId) -> { runDir, target, steps } | null. The dir must also end in
// `/{runId}` — a Resume line for another run is never this run's — and holds
// no `..` segment, which the dir class admits but a run dir never carries.
function parseResumeLine(line, runId) {
  // A non-string id would coerce into the suffix ('/undefined', '/null'); an
  // empty one would let any dir ending in `/` pass.
  if (typeof runId !== 'string' || runId === '') return null;
  const m = RESUME_LINE_RE.exec(line);
  if (!m || !m[1].endsWith('/' + runId) || m[1].split('/').includes('..')) return null;
  return { runDir: m[1], target: m[2], steps: m[3] };
}

// body -> the first non-blank line after the last `### Resume` heading, its
// trailing whitespace (a CRLF body's `\r`) removed; null without a heading or
// a line under it. The last heading, not the first: composePrEarlyBody writes
// Resume after the Spec summary, so a summary quoting the heading can't shadow it.
function resumeLineUnder(body) {
  const lines = String(body || '').split('\n');
  const at = lines.findLastIndex((l) => l.trim() === '### Resume');
  if (at === -1) return null;
  const line = lines.slice(at + 1).find((l) => l.trim() !== '');
  return line === undefined ? null : line.trimEnd();
}

// (body, runId) -> { resume, runDir, target, steps } | { resolve: 'no-resume-line' | 'resume-line-shape' };
// the one Resume verdict, read by bin/stale-claim-pr.js --resume and bin/pr-resume-line.js (#4659).
// A relative dir resolves against `root` (the main checkout, injected by the CLIs); `resume` is
// rebuilt from it only when the rebuilt line itself parses, else it stays the body's own line.
function resumeVerdict(body, runId, { root } = {}) {
  const line = resumeLineUnder(body);
  if (line === null) return { resolve: 'no-resume-line' };
  const parsed = parseResumeLine(line, runId);
  if (!parsed) return { resolve: 'resume-line-shape' };
  // Only the form the composer writes is anchored; any other dir stays as the body says it.
  if (!isRepoRelativeRunDir(parsed.runDir) || typeof root !== 'string' || root === '') return { resume: line, ...parsed };
  const runDir = path.join(root, parsed.runDir);
  // The returned runDir stays native (callers read the filesystem with it); the paste
  // command gets `/` because RESUME_LINE_RE's dir class has no `\`, so a win32 join
  // would fail the re-parse below and silently fall back to the relative line.
  const rebuilt = formatResumeLine({ runDir: runDir.replace(/\\/g, '/'), target: parsed.target, nextStep: parsed.steps });
  return { resume: parseResumeLine(rebuilt, runId) ? rebuilt : line, ...parsed, runDir };
}

// { runId, specSummary, target, nextStep, fixesLines, runDir? } ->
// the full PR-early body string, matching
// _shared/pr-early-run-lifecycle.md's Step 3 template byte-for-byte in
// shape (the run marker as the unconditional first line, its plain-text
// companion immediately after, then Spec summary / Phases / Resume /
// Fixes, each delimited per the dual-marker scheme above).
function composePrEarlyBody({ runId, specSummary, target, nextStep, fixesLines, runDir }) {
  if (!runId) throw new Error('composePrEarlyBody: runId is required');
  if (!target) throw new Error('composePrEarlyBody: target is required');
  if (!nextStep) throw new Error('composePrEarlyBody: nextStep is required');
  return [
    runMarkerHtml(runId),
    runMarkerPlain(runId),
    '',
    '### Spec summary',
    '',
    specSummary || '',
    '',
    '### Phases',
    '',
    composePhasesBlock(),
    '',
    '### Resume',
    '',
    composeResumeLine({ runDir, target, nextStep }),
    '',
    composeFixesSpan(fixesLines),
    '',
  ].join('\n');
}

// { runId, specSummary, fixesLines } -> the express lane's (#4025) PR body.
// One agent builds and merges on green, so there is no Phases checklist and
// no Resume line; the dual run markers stay (reconciler and archive tooling
// key on them), the express marker follows, and the fixes span closes the
// record at merge.
function composeExpressBody({ runId, specSummary, fixesLines }) {
  if (!runId) throw new Error('composeExpressBody: runId is required');
  return [
    runMarkerHtml(runId),
    runMarkerPlain(runId),
    expressMarker(runId),
    '',
    '### Spec summary',
    '',
    specSummary || '',
    '',
    composeFixesSpan(fixesLines),
    '',
  ].join('\n');
}

// Presence checks — either marker form counts as "present"; a repair never
// needs to know which form a given read actually returned (gh-present vs.
// gh-absent/MCP, _shared/pr-early-run-lifecycle.md's Root cause section),
// only whether the pair survived onto whatever body this call was handed.
const HTML_RUN_MARKER_RE = /<!--\s*claude-tweaks-run:\s*\S+\s*-->/;
function hasRunMarker(body) {
  return HTML_RUN_MARKER_RE.test(body) || /^claude-tweaks-run:\s*\S+/m.test(body);
}
function hasPhasesPair(body) {
  const html = body.includes('<!-- phases-start -->') && body.includes('<!-- phases-end -->');
  const plain = body.includes('[claude-tweaks-phases-start]') && body.includes('[claude-tweaks-phases-end]');
  return html || plain;
}
function hasFixesPair(body) {
  const html = body.includes('<!-- fixes-start -->') && body.includes('<!-- fixes-end -->');
  const plain = body.includes('[claude-tweaks-fixes-start]') && body.includes('[claude-tweaks-fixes-end]');
  return html || plain;
}

// Strips an orphaned single-sided delimiter line — a start marker present
// with no matching end, or an end present with no matching start, in either
// marker form — before a repair decides whether to append a fresh pair.
// Without this, a body already carrying one half of a pair (a prior partial
// write, a manual edit, or any other source of a malformed span) would fail
// the presence check below, trigger a fresh pair append, and end up with
// the orphan plus the new pair both present: two starts and one end (or the
// mirror), an unclosed span a downstream "find the span between markers"
// read could misparse — swallowing everything between the orphan and the
// new, unrelated close marker, including real freeform content between
// them. Removes only the marker line itself, never surrounding content.
// "Both present" (a real pair, or already two full pairs) and "both absent"
// are left untouched — there is nothing orphaned in either case.
function stripOrphanedHalf(body, startTokens, endTokens) {
  const hasStart = startTokens.some((t) => body.includes(t));
  const hasEnd = endTokens.some((t) => body.includes(t));
  if (hasStart === hasEnd) return body;
  const orphanTokens = hasStart ? startTokens : endTokens;
  let result = body;
  for (const token of orphanTokens) {
    result = result.split('\n').filter((line) => line.trim() !== token).join('\n');
  }
  return result;
}

const PHASES_START_TOKENS = ['<!-- phases-start -->', '[claude-tweaks-phases-start]'];
const PHASES_END_TOKENS = ['<!-- phases-end -->', '[claude-tweaks-phases-end]'];
const FIXES_START_TOKENS = ['<!-- fixes-start -->', '[claude-tweaks-fixes-start]'];
const FIXES_END_TOKENS = ['<!-- fixes-end -->', '[claude-tweaks-fixes-end]'];

// The `restored` names for a whole piece appended because neither marker form
// survived. bin/pr-checklist.js reads this list to word its log line ("carried
// none" only when all three came back), so a rename here reaches it.
const WHOLE_PIECE_RESTORES = ['run marker', 'phases block', 'fixes block'];
const [RESTORED_RUN_MARKER, RESTORED_PHASES_BLOCK, RESTORED_FIXES_BLOCK] = WHOLE_PIECE_RESTORES;

// A run id restored into an HTML comment comes from the PR body, which is
// untrusted: only the characters a minted run id uses, so no `>` or `!` can
// close the comment early and no `<` can open another.
const SAFE_RUN_ID_RE = /^[A-Za-z0-9._+-]+$/;

// Puts `htmlToken` back next to its plain companion on `side` ('above' |
// 'below') of `lines` (mutated); true when it wrote. A blank neighbour (the
// newline a stripped comment leaves behind) is filled; otherwise a new line is
// spliced in, so no existing text is touched. The final element is never
// filled even when blank: it is the empty string a trailing newline leaves
// after split('\n'), and filling it would drop the body's terminating newline.
// A CRLF body keeps its endings. `after` (an index) limits the plain companion
// to a line past it, so an end token is placed against the first plain end
// following its start.
function restoreHtmlForm(lines, htmlToken, plainToken, side, after = -1) {
  if (lines.some((l) => l.includes(htmlToken))) return false;
  const at = lines.findIndex((l, i) => i > after && l.trim() === plainToken);
  if (at === -1) return false;
  const neighbourAt = side === 'above' ? at - 1 : at + 1;
  const neighbour = lines[neighbourAt];
  if (neighbour !== undefined && neighbour.trim() === '' && neighbourAt !== lines.length - 1) {
    lines[neighbourAt] = htmlToken + (neighbour.endsWith('\r') ? '\r' : '');
  } else {
    lines.splice(side === 'above' ? at : at + 1, 0, htmlToken + (lines[at].endsWith('\r') ? '\r' : ''));
  }
  return true;
}

// { body, runId, fixesLines } -> { body, restored }
// Restores whichever of the run marker / phases pair / fixes pair are
// missing from `body`, keeping every byte of its existing content
// (freeform prose included) — never a find-and-replace against content
// that already looks like one of these spans, only an append/prepend of
// what's absent. A gh-absent MCP read strips every HTML-comment marker and
// leaves the plain companions, so a last pass puts the HTML form back next to
// a surviving plain one (#5358). `restored` names what was added, in
// restoration order, for the caller's own AUTO log line (empty when the body
// already carried everything — a no-op repair, safe to call unconditionally).
function repairPrBody({ body, runId, fixesLines }) {
  if (!runId) throw new Error('repairPrBody: runId is required');
  let result = typeof body === 'string' ? body : '';
  const restored = [];

  if (!hasRunMarker(result)) {
    result = `${runMarkerHtml(runId)}\n${runMarkerPlain(runId)}\n\n${result}`;
    restored.push(RESTORED_RUN_MARKER);
  }
  result = stripOrphanedHalf(result, PHASES_START_TOKENS, PHASES_END_TOKENS);
  if (!hasPhasesPair(result)) {
    const sep = result.endsWith('\n') ? '\n' : '\n\n';
    result = `${result}${sep}### Phases\n\n${composePhasesBlock()}\n`;
    restored.push(RESTORED_PHASES_BLOCK);
  }
  result = stripOrphanedHalf(result, FIXES_START_TOKENS, FIXES_END_TOKENS);
  if (!hasFixesPair(result)) {
    const sep = result.endsWith('\n') ? '\n' : '\n\n';
    result = `${result}${sep}${composeFixesSpan(fixesLines)}\n`;
    restored.push(RESTORED_FIXES_BLOCK);
  }

  // The run marker's HTML form takes the plain line's own id, never `runId`:
  // a body naming another run keeps naming it, so firstLineRunId's mismatch
  // refusal still fires. Its presence check is hasRunMarker's whole-body
  // HTML_RUN_MARKER_RE, so an HTML marker with other spacing counts as present
  // (restoreHtmlForm's exact-token check would miss it and add a second one).
  const lines = result.split('\n');
  const plainRunPattern = /^claude-tweaks-run:\s*(\S+)$/;
  const plainRunAt = lines.findIndex((l) => plainRunPattern.test(l.trim()));
  const plainRun = plainRunAt === -1 ? null : plainRunPattern.exec(lines[plainRunAt].trim());
  if (plainRun && SAFE_RUN_ID_RE.test(plainRun[1]) && !HTML_RUN_MARKER_RE.test(result)
    && restoreHtmlForm(lines, runMarkerHtml(plainRun[1]), lines[plainRunAt].trim(), 'above')) {
    restored.push('run marker HTML form');
  }
  // A span's real start is its last plain start token: the Spec summary, where
  // a record quoting these markers puts them, sits above Phases and Fixes, and a
  // repair appends any missing block at the end. Its end is the first plain end
  // after that start.
  const restoreSpan = (start, end) => {
    const lastStart = () => lines.findLastIndex((l) => l.trim() === start[1]);
    const startRestored = restoreHtmlForm(lines, start[0], start[1], 'above', lastStart() - 1);
    return [startRestored, restoreHtmlForm(lines, end[0], end[1], 'below', lastStart())];
  };
  const phases = restoreSpan(PHASES_START_TOKENS, PHASES_END_TOKENS);
  if (phases.some(Boolean)) restored.push('phases HTML markers');
  const fixes = restoreSpan(FIXES_START_TOKENS, FIXES_END_TOKENS);
  if (fixes.some(Boolean)) restored.push('fixes HTML markers');
  result = lines.join('\n');

  return { body: result, restored };
}

// Premise reversals (#3050) — the one canonical decisions.md entry shape,
// defined in _shared/pr-checklist-refresh.md's "Premise-reversal decisions"
// paragraph: `premise reversed: {original claim} → {implemented behavior}`,
// written through bin/log-decision.js, so every real line carries
// formatEntry's `- {STATUS} {HH:MM:SS} — {location}: ` prefix and its
// ` Reversibility: {r}.` suffix. Matched here and nowhere else — a
// differently-worded line for the same decision is silently missed. The
// marker must open the entry text (right after `{location}: `), so a line
// that merely quotes it mid-sentence is never read as a reversal.
const PREMISE_REVERSED_MARKER = 'premise reversed:';
const REVISION_PREFIX = 'Revised during build:';
const PREMISE_REVERSED_RE = new RegExp(
  `^-\\s+[A-Z-]+\\s+\\d{2}:\\d{2}:\\d{2}\\s+—\\s.*?:\\s+${escapeRegExp(PREMISE_REVERSED_MARKER)}\\s+(.+?)\\s+→\\s+(.+?)\\.?\\s+Reversibility:`
);

// A `; ` inside a claim is rewritten to `, ` so no written entry contains the
// note's entry separator: otherwise an existing `X; Y → Z` entry would make a
// distinct new `Y → Z` read as already noted and drop it. A closing-keyword
// phrase is neutralized (#4199): the note lands in the PR body, where GitHub
// would link "closes #N" from a reversal's own wording and close #N at merge.
// The coverage check compares these same neutralized forms.
function formatReversal({ original, replacement }) {
  const clean = (s) => neutralizeClosingPhrases(String(s).replace(/; /g, ', ')).text;
  return `${clean(original)} → ${clean(replacement)}`;
}

// decisions.md text -> [{original, replacement}], first-appearance order,
// deduplicated on formatReversal's key. Splits on the first ` → `; strips at
// most the one trailing period formatEntry adds (internal periods kept).
function parsePremiseReversals(text) {
  const seen = new Set();
  const result = [];
  for (const rawLine of String(text || '').split('\n')) {
    const match = PREMISE_REVERSED_RE.exec(rawLine.replace(/\r$/, ''));
    if (!match) continue;
    const reversal = { original: match[1].trim(), replacement: match[2].trim() };
    const key = formatReversal(reversal);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(reversal);
  }
  return result;
}

// The Spec summary has no delimiter markers: locate it by its heading line,
// up to the next level 1-3 heading. Headings survive both a gh read and a
// gh-absent MCP read (only `<!-- ... -->` spans are stripped).
function locateSpecSummary(lines) {
  const fenced = fencedLineMask(lines, { unclosedAsText: true });
  const start = lines.findIndex((l, i) => !fenced[i] && l.trim() === '### Spec summary');
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (!fenced[i] && /^#{1,3}\s/.test(lines[i])) { end = i; break; }
  }
  return { start, end };
}

// { body, reversals, summary? } -> { body, changed, uncovered, reason }.
// `reason` is null on a change, else one of: 'no-reversals' (nothing to
// cover), 'no-spec-summary-heading' (nowhere to write), 'already-noted'
// (every reversal is already named), 'summary-required' (no --summary-file
// yet), 'summary-not-one-paragraph' (the given summary is not one
// paragraph — a blank line or a heading line inside it would leave a stale
// tail on the next rewrite, since locateSpecSummary stops at a heading).
// Idempotent: a reversal already named in the span's existing
// `Revised during build:` line is covered. An existing note is kept
// verbatim and only uncovered entries are appended (`; `-joined), so a
// sibling spec's entries in a shared bundle PR are never dropped. The new
// paragraph (agent-written from the diff) replaces the old one.
function reviseSpecSummary({ body, reversals, summary }) {
  const text = typeof body === 'string' ? body : '';
  const wanted = (reversals || []).map(formatReversal);
  if (wanted.length === 0) return { body: text, changed: false, uncovered: [], reason: 'no-reversals' };
  const lines = text.split('\n');
  const span = locateSpecSummary(lines);
  if (!span) return { body: text, changed: false, uncovered: wanted, reason: 'no-spec-summary-heading' };
  const note = lines.slice(span.start + 1, span.end)
    .map((l) => l.replace(/\r$/, ''))
    .find((l) => l.startsWith(REVISION_PREFIX));
  const trimmedNote = note !== undefined ? note.trimEnd() : null;
  // Delimited match, not substring: `note.includes(w)` would also match `w`
  // as a bare substring of a longer, distinct entry (e.g. wanted `A → B`
  // falsely "covered" by an existing `XA → B`). An entry is noted only when
  // it appears as a whole `; `-delimited item in the note's entry list.
  // A stray space after the prefix (leading whitespace on the entry list) and
  // trailing whitespace on the note are stripped so neither defeats this
  // delimited match.
  const entryList = trimmedNote ? trimmedNote.slice(REVISION_PREFIX.length).trimStart() : '';
  const isNoted = (w) => trimmedNote !== null && `; ${entryList}; `.includes(`; ${w}; `);
  const uncovered = wanted.filter((w) => !isNoted(w));
  if (uncovered.length === 0) return { body: text, changed: false, uncovered: [], reason: 'already-noted' };
  const paragraph = neutralizeClosingPhrases(String(summary || '').trim()).text;
  if (!paragraph) return { body: text, changed: false, uncovered, reason: 'summary-required' };
  if (/\n\s*\n/.test(paragraph) || /^#{1,6}\s/m.test(paragraph)) {
    return { body: text, changed: false, uncovered, reason: 'summary-not-one-paragraph' };
  }
  const newNote = trimmedNote ? `${trimmedNote}; ${uncovered.join('; ')}` : `${REVISION_PREFIX} ${uncovered.join('; ')}`;
  const out = [...lines.slice(0, span.start + 1), '', newNote, '', paragraph, '', ...lines.slice(span.end)];
  return { body: out.join('\n'), changed: true, uncovered, reason: null };
}

module.exports = {
  CANONICAL_PHASES,
  composePrEarlyBody,
  composeExpressBody,
  composePhasesBlock,
  composeFixesSpan,
  composeResumeLine,
  formatResumeLine,
  repoRelativeRunDir,
  RESUME_LINE_RE,
  parseResumeLine,
  resumeLineUnder,
  resumeVerdict,
  hasRunMarker,
  hasPhasesPair,
  hasFixesPair,
  repairPrBody,
  WHOLE_PIECE_RESTORES,
  PREMISE_REVERSED_MARKER,
  REVISION_PREFIX,
  parsePremiseReversals,
  formatReversal,
  reviseSpecSummary,
};
