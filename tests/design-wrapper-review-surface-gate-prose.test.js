// tests/design-wrapper-review-surface-gate-prose.test.js — pins the #1863
// addition to skills/design-wrapper/modes/review.md's Step 3.8: the
// design-surface gate at (b) that skips craft-critic dispatch on a
// control-flow-only diff, and the instructed-read shape for the decisions
// layer in (e) item 3 (replacing verbatim inlining) — and #6749's resolver
// call in (d), excerpt delivery, silence rule and (f) path rule, with the new
// skills/design-wrapper/decisions-layer.md sub-file. Reads the live skill
// file — this test pins prose we just wrote, not a third-party fact (the
// skill-prose-conformance-tests live-vs-fixture distinction).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText, crlfCheckoutRead } = require('./helpers/read-skill');
const { missingFactsOf, assertEachPatternGoesRed, lineStartingWith, sectionOf } = require('./helpers/conformance-asserts');

const REVIEW_MD = path.join(__dirname, '..', 'plugin', 'skills', 'design-wrapper', 'modes', 'review.md');
const DESIGN_CRAFT_MD = path.join(__dirname, '..', 'plugin', 'skills', '_shared', 'design-craft.md');
const DECISIONS_LAYER_MD = path.join(__dirname, '..', 'plugin', 'skills', 'design-wrapper', 'decisions-layer.md');

function read(p) {
  return readText(p);
}

// A prose phrase as a regex that tolerates a line wrap (and its indent) wherever the phrase has a space.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const prose = (s) => new RegExp(escapeRe(s).replace(/ /g, '\\s+'));
// Several phrases in order, anything between them.
const inOrder = (...phrases) => new RegExp(phrases.map((p) => prose(p).source).join('[\\s\\S]*?'));

// The one resolver call (d) runs and decisions-layer.md's Run the resolver documents (#6749).
const RESOLVER_CALL = 'node "${CLAUDE_PLUGIN_ROOT}/bin/design-decisions.js" --root "{repo}" --changed-files "{CHANGED_LIST}"';

function stepSlice(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  assert.notEqual(start, -1, `expected to find "${startMarker}"`);
  const end = endMarker ? text.indexOf(endMarker, start) : text.length;
  return text.slice(start, end === -1 ? text.length : end);
}

// --- Step 3.8 (b): design-surface gate ---

test('review.md Step 3.8 (b) is a design-surface gate before roster selection', () => {
  const text = read(REVIEW_MD);
  assert.match(text, /\*\*\(b\) Design-surface gate, then roster selection\.\*\*/);
});

test('review.md design-surface gate scopes to the web track only', () => {
  const text = read(REVIEW_MD);
  const step = stepSlice(text, '**(b) Design-surface gate', '**Roster selection.**');
  assert.match(step, /This gate applies \*\*only on `surface_track === "web"`\*\*/);
});

test('review.md design-surface gate calls the design-detect.js --surface-lines CLI', () => {
  const text = read(REVIEW_MD);
  const step = stepSlice(text, '**(b) Design-surface gate', '**Roster selection.**');
  assert.match(step, /design-detect\.js" --surface-lines <scratch-path>/);
});

test('review.md design-surface gate skips dispatch and logs SCANNED naming the gate', () => {
  const text = read(REVIEW_MD);
  const step = stepSlice(text, '**(b) Design-surface gate', '**Roster selection.**');
  assert.match(step, /no roster read, no dispatch, and `craft_critics` is \*\*omitted\*\* from/);
  assert.match(step, /SCANNED \{time\} — review Step 3\.8: design-surface gate: no JSX\/CSS\/template\/copy lines changed\. Reversibility: n\/a\./);
});

test('review.md design-surface gate fails open (never blocks) on an unreadable diff', () => {
  const text = read(REVIEW_MD);
  const step = stepSlice(text, '**(b) Design-surface gate', '**Roster selection.**');
  assert.match(step, /never blocks the step — fail open toward\s*\ndispatching/);
  assert.match(step, /SCANNED \{time\} — review Step 3\.8: design-surface gate: diff unavailable/);
});

// --- Step 3.8 (e): instructed-read shape for the decisions layer ---

test('review.md (e) item 1 rewords the rationale as an unnamed, uninstructed path', () => {
  const text = read(REVIEW_MD);
  assert.match(text, /an unnamed, uninstructed path reaches nothing/);
  assert.doesNotMatch(text, /\(a path string reaches nothing — see/);
});

test('review.md (e) item 3 sends an instructed read of DESIGN.md and the sidecar, never inlined verbatim', () => {
  const text = read(REVIEW_MD);
  const item3 = stepSlice(text, '3. The decisions layer from (d)', '4. The two questions');
  assert.match(item3, prose('Read these files first, before judging — DESIGN.md, then .impeccable/design.json when both are listed.'));
  assert.match(item3, /subagent_type: general-purpose`.*carries the `Read`\s+tool unconditionally/s);
  assert.match(item3, /No DESIGN\.md or sidecar exists for this project — emit no `decisions` rows/);
});

test('review.md no longer inlines DESIGN.md/sidecar verbatim in (e)', () => {
  const text = read(REVIEW_MD);
  assert.doesNotMatch(text, /inlined verbatim \(`DESIGN\.md`, then `\.impeccable\/design\.json`\)/);
});

test('review.md (d) resolves decisions-layer paths for an instructed read, not verbatim inlining', () => {
  const text = read(REVIEW_MD);
  const stepD = stepSlice(text, '**(d) Decisions layer.**', '**(e) Dispatch.**');
  assert.ok(stepD.includes(RESOLVER_CALL), `(d) must carry the resolver call: ${RESOLVER_CALL}`);
  assert.match(stepD, prose('each with its **absolute path**'));
  assert.match(stepD, prose('instructed read of those paths, never the file content itself'));
});

// --- design-craft.md Subagent Contract compliance reword ---

test('design-craft.md Subagent Contract compliance names the instructed-read exception', () => {
  const text = read(DESIGN_CRAFT_MD);
  const section = stepSlice(text, '## Subagent Contract compliance');
  assert.match(section, /an unnamed, uninstructed path/);
  assert.match(section, prose('A **named** path paired with an explicit "read this file first" instruction is not that case'));
  assert.match(section, prose("Step 3.8 (e) item 3's instructed read of the decisions layer is the one consumer that takes this exception"));
  assert.match(section, prose('for a part over the Read tool\'s single-read limit that read is a ranged read: the named path, the line ranges to read, a heading outline and a statement that the excerpt is partial'));
});

test('design-craft.md states pre-build/explore still inline unconditionally', () => {
  const text = read(DESIGN_CRAFT_MD);
  const section = stepSlice(text, '## Subagent Contract compliance');
  assert.match(section, prose('`pre-build`/`explore` inline every source class unconditionally'));
});

// --- Prompt byte-size acceptance criterion (#1863) ---
//
// review.md's Step 3.8 (e) prompt items are literal template text assembled
// by an LLM at dispatch time, not code — so this composes a reference
// fixture from the SAME literal blocks review.md itself defines (items 4-6,
// extracted below, never hand-duplicated) plus fixture SKILL.md/paths
// content sized to the incident's own numbers (~28 KB SKILL.md, ~25 KB
// DESIGN.md, ~20 KB sidecar — the #1863 issue body's own figures), and
// asserts the new instructed-read shape lands under the 35 KB ceiling while
// proving the old verbatim-inlining shape it replaced would not have
// (discrimination, not just a passing number — reverting to the old shape
// must make this test fail).

function extractItem4Questions(reviewText) {
  const start = reviewText.indexOf('4. The two questions, verbatim:');
  const end = reviewText.indexOf('5. The status-line protocol', start);
  assert.ok(start !== -1 && end !== -1, 'expected to find item 4 in review.md');
  return reviewText.slice(start, end);
}

function extractItem5Template(reviewText) {
  const marker = '5. The status-line protocol and the findings template — this literal block:';
  const start = reviewText.indexOf(marker);
  assert.notEqual(start, -1, 'expected to find item 5 marker in review.md');
  const fenceStart = reviewText.indexOf('```', start);
  const fenceEnd = reviewText.indexOf('```', fenceStart + 3);
  assert.ok(fenceStart !== -1 && fenceEnd !== -1, 'expected a fenced block for item 5');
  return reviewText.slice(fenceStart, fenceEnd + 3);
}

function extractItem6Constraint(reviewText) {
  const marker = '6. The read-only constraint, verbatim:';
  const start = reviewText.indexOf(marker);
  assert.notEqual(start, -1, 'expected to find item 6 in review.md');
  const end = reviewText.indexOf('\n\n', start);
  return reviewText.slice(start, end === -1 ? reviewText.length : end);
}

const FIXTURE_SKILL_MD = 'x'.repeat(28 * 1024); // emil-design-eng-sized fixture, per the issue body
const FIXTURE_DESIGN_MD = 'y'.repeat(25 * 1024); // DESIGN.md-sized fixture, per the issue body
const FIXTURE_SIDECAR = 'z'.repeat(20 * 1024); // .impeccable/design.json-sized fixture, per the issue body
const FIXTURE_FILE_LIST = '/repo/src/components/Widget.tsx\n/repo/src/components/Widget.module.css';
const FIXTURE_REPO_PATH = '/repo';

test('reference-fixture prompt (new instructed-read shape) is under the 35 KB ceiling', () => {
  const reviewText = read(REVIEW_MD);
  const item4 = extractItem4Questions(reviewText);
  const item5 = extractItem5Template(reviewText);
  const item6 = extractItem6Constraint(reviewText);

  const item3InstructedRead = `3. The decisions layer as an instructed read: ${FIXTURE_REPO_PATH}/DESIGN.md, then `
    + `${FIXTURE_REPO_PATH}/.impeccable/design.json — "Read these files first, before judging."`;

  const prompt = [
    `1. ${FIXTURE_SKILL_MD}`,
    `2. ${FIXTURE_REPO_PATH}\n${FIXTURE_FILE_LIST}`,
    item3InstructedRead,
    item4,
    item5,
    item6,
  ].join('\n\n');

  const bytes = Buffer.byteLength(prompt, 'utf8');
  assert.ok(bytes < 35 * 1024, `expected the new-shape prompt under 35 KB, got ${(bytes / 1024).toFixed(1)} KB`);
});

test('reference-fixture prompt (old verbatim-inlining shape) exceeds the 35 KB ceiling — proves discrimination', () => {
  const reviewText = read(REVIEW_MD);
  const item4 = extractItem4Questions(reviewText);
  const item5 = extractItem5Template(reviewText);
  const item6 = extractItem6Constraint(reviewText);

  const item3VerbatimInlined = `3. ${FIXTURE_DESIGN_MD}\n${FIXTURE_SIDECAR}`;

  const prompt = [
    `1. ${FIXTURE_SKILL_MD}`,
    `2. ${FIXTURE_REPO_PATH}\n${FIXTURE_FILE_LIST}`,
    item3VerbatimInlined,
    item4,
    item5,
    item6,
  ].join('\n\n');

  const bytes = Buffer.byteLength(prompt, 'utf8');
  assert.ok(bytes >= 35 * 1024, `expected the old-shape prompt to exceed 35 KB (this proves the test can discriminate), got ${(bytes / 1024).toFixed(1)} KB`);
});

test('design-wrapper: the paragraph search still finds its break under CRLF line endings (#3574)', () => {
  const FILE = REVIEW_MD;
  const { raw, text } = crlfCheckoutRead(FILE);
  assert.ok(raw.includes('\r\n'), 'the CRLF input must contain \\r\\n line breaks');
  assert.ok(!raw.includes('\r\r\n'), 'the CRLF input must not contain \\r\\r\\n');
  assert.strictEqual(raw.indexOf('\n\n'), -1, 'a raw CRLF read has no LF paragraph break');
  assert.strictEqual(text, readText(FILE));
  assert.match(extractItem6Constraint(text), /^6\. The read-only constraint, verbatim:/);
});

// --- #6749: scoped decision files, read-budget excerpts and the cross-surface silence rule ---

const item3Of = (text) => stepSlice(text, '3. The decisions layer from (d)', '4. The two questions');
const item4Of = (text) => stepSlice(text, '4. The two questions, verbatim:', '5. The status-line protocol');
const stepFOf = (text) => stepSlice(text, '**(f) Parse and encode', 'Log lines for this step');

// The fenced excerpt template inside decisions-layer.md's Critic brief: the fence whose body says PARTIAL.
function excerptBlockOf(layerText) {
  const brief = sectionOf(layerText, '## Critic brief');
  const fences = brief.split('```').filter((_, i) => i % 2 === 1);
  const block = fences.find((f) => f.includes('PARTIAL'));
  assert.ok(block, 'decisions-layer.md Critic brief has no fenced block naming PARTIAL');
  return block;
}

const TWO_FILE_SENTENCE = prose('Read these files first, before judging — DESIGN.md, then .impeccable/design.json when both are listed.');

test('AC1.2: item 3 keeps the two-file instructed read for full parts', () => {
  const item3 = item3Of(read(REVIEW_MD));
  const all = item3.match(new RegExp(TWO_FILE_SENTENCE.source, 'g')) || [];
  assert.equal(all.length, 1, 'the two-file read-first sentence must occur exactly once in item 3');
  const excerptsAt = item3.indexOf('An `excerpts` part');
  assert.notEqual(excerptsAt, -1, 'item 3 has no "An `excerpts` part" clause');
  assert.ok(item3.search(TWO_FILE_SENTENCE) < excerptsAt, 'the two-file sentence must precede the excerpts clause');
});

const ITEM3_FACTS = [
  [prose("An `excerpts` part is sent as its absolute path, the line ranges to read with Read's offset/limit, its heading outline, the long-line instruction, and the statement that the excerpt is partial"), 'excerpts part carries path, ranges, outline, long-line instruction, partial statement'],
  [prose('never a bare read-first instruction'), 'excerpts part is never a bare read-first'],
  [prose('one entry per part, then one per `unreadable` entry'), 'unreadable entries are briefed after the parts'],
];
const EXCERPT_BLOCK_FACTS = [
  [/PARTIAL/, 'block states the excerpt is partial'],
  [/offset\/limit/, "block names Read's offset/limit"],
  [/Outline/, 'block carries the heading outline'],
  [/2,000 characters/, 'block names the long-line cap'],
  [/Grep the whole file/, 'block tells the critic to Grep the whole file before claiming silence'],
];

test('AC5.1/AC5.2: an excerpts part is path + line ranges + outline + partial statement, never a bare read-first', () => {
  const item3 = item3Of(read(REVIEW_MD));
  const item3Missing = missingFactsOf(ITEM3_FACTS);
  assert.deepEqual(item3Missing(item3), []);
  assertEachPatternGoesRed(item3, ITEM3_FACTS, item3Missing);

  const block = excerptBlockOf(read(DECISIONS_LAYER_MD));
  const blockMissing = missingFactsOf(EXCERPT_BLOCK_FACTS);
  assert.deepEqual(blockMissing(block), []);
  assertEachPatternGoesRed(block, EXCERPT_BLOCK_FACTS, blockMissing);
  assert.doesNotMatch(block, /Read these files first/, 'an excerpts part must never carry the bare read-first sentence');
});

const ITEM4_FACTS = [
  [prose('Silence is a `decisions` row only for a sub-topic that binds more than one surface'), 'silence row only for a cross-surface sub-topic'],
  [prose("a single-surface behaviour that the diff's code and tests already pin is not a `decisions` row"), 'a pinned single-surface behaviour is no row'],
  [prose('search the decision files by the behaviour in plain words — what the element does, its size, colour, timing, motion — not only by class, selector or component name'), 'behaviour search in plain words (#6397)'],
  [prose('Grep the whole of any file sent as excerpts, not only its sent ranges'), 'Grep the whole of an excerpts file'],
  [prose('`Evidence` citing the nearest line you found, or stating that a behaviour search found none'), 'Evidence cites the nearest line or the empty search'],
];

test('AC6.1/AC6.2/AC6.3/AC6.4/AC6.5: item 4 states the silence rule, the behaviour search and the Evidence requirement', () => {
  const item4 = item4Of(read(REVIEW_MD));
  const missing = missingFactsOf(ITEM4_FACTS);
  assert.deepEqual(missing(item4), []);
  assertEachPatternGoesRed(item4, ITEM4_FACTS, missing);
});

test('#6749: item 5 example decisions row cites its nearest line and a behaviour search', () => {
  const item5 = extractItem5Template(read(REVIEW_MD));
  const row = lineStartingWith(item5, '| medium | decisions |');
  assert.ok(row, 'item 5 has no example decisions row');
  assert.match(row, /\| DESIGN\.md:18 \|/);
  assert.match(row, /Nearest line DESIGN\.md:18, a `typography:` block with no `min`/);
  assert.match(row, /a behaviour search for "caption", "small text" and "12px" found no other \|$/);
});

test('#6749: the Critic brief reaches unreadable entries and states when to omit empty excerpt lines', () => {
  const brief = sectionOf(read(DECISIONS_LAYER_MD), '## Critic brief');
  const facts = [
    [prose('One entry per part, in `parts` order, then one per `unreadable` entry'), 'brief order covers unreadable entries'],
    [prose('`{path} exists but could not be read ({reason}) — make no claim that it is silent.`'), 'unreadable entry sentence'],
    [prose('Omit the long-lines line when `longLines` is empty, and the frontmatter range when `frontmatter` is null'), 'omit empty long-lines line and null frontmatter range'],
  ];
  const missing = missingFactsOf(facts);
  assert.deepEqual(missing(brief), []);
  assertEachPatternGoesRed(brief, facts, missing);
});

const STEP_F_DROP = inOrder('A `decisions` row whose `Path`', 'is not a decision file the brief delivered', 'a part (d) reported, or a hand-resolved fallback file', 'is **dropped** and counted in the same `dropped_rows`');

test('AC8.1: (f) drops and counts a decisions row naming an undelivered file', () => {
  const stepF = stepFOf(read(REVIEW_MD));
  assert.match(stepF, STEP_F_DROP);
});

test('go-red: (f) without the hand-resolved fallback clause fails the drop-rule pin', () => {
  const stepF = stepFOf(read(REVIEW_MD));
  const mutated = stepF.replace(/, or a hand-resolved fallback file/, '');
  assert.notEqual(mutated, stepF, 'the fallback clause was not found — the control cannot discriminate');
  assert.doesNotMatch(mutated, STEP_F_DROP, '(f) drop rule must name the hand-resolved fallback file');
});

// Each --flag in a pinned call line must appear in the CLI's own usage string.
function checkFlagsAccepted(line, usage, what) {
  const flags = line.match(/--[a-z][a-z-]*/g) || [];
  assert.ok(flags.length >= 2, `${what}: found only ${flags.length} flags in the pinned call`);
  for (const flag of flags) assert.ok(usage.split(/[\s[\]<>|]+/).includes(flag), `${what}: the CLI usage does not list ${flag}`);
}

test('#6749: (d) runs the resolver once on Step 2\'s files', () => {
  const text = read(REVIEW_MD);
  const stepD = stepSlice(text, '**(d) Decisions layer.**', '**(e) Dispatch.**');
  assert.equal(stepD.split(RESOLVER_CALL).length - 1, 1, '(d) must carry the resolver call exactly once');
  assert.match(stepD, prose("write Step 2's resolved file list to the session temp list"));
  const layer = read(DECISIONS_LAYER_MD);
  const run = sectionOf(layer, '## Run the resolver');
  assert.ok(run.includes(RESOLVER_CALL), 'decisions-layer.md Run the resolver must carry the same call');
  assert.ok(run.includes('node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" CHANGED_LIST=design-decisions-changed.txt'), 'Run the resolver must name the session temp list');
  const { USAGE } = require('../plugin/bin/design-decisions.js');
  checkFlagsAccepted(RESOLVER_CALL, USAGE, 'resolver call');
  assert.throws(() => checkFlagsAccepted(RESOLVER_CALL.replace('--root', '--roots'), USAGE, 'resolver call'), { message: /resolver call: the CLI usage does not list --roots/ });
});

test('#6749: design-craft.md admits scoped files, keeps DESIGN.md authoritative, and names the ranged read', () => {
  const text = read(DESIGN_CRAFT_MD);
  const row = lineStartingWith(text, '| **Decisions** |');
  assert.match(row, /`design-decisions-dir`/);
  assert.match(row, /`covers:`/);
  assert.match(row, /the project owns its scoped files/);
  const authority = sectionOf(text, '## The authority rule');
  const facts = [
    [prose('A scoped file extends `DESIGN.md` for the surfaces its `covers:` globs match'), 'scoped file extends DESIGN.md'],
    [prose('on a direct conflict `DESIGN.md` wins'), 'DESIGN.md wins a conflict'],
    [prose('reported `uncovered` — never silently applied, never silently dropped'), 'bad covers: is reported uncovered'],
  ];
  const missing = missingFactsOf(facts);
  assert.deepEqual(missing(authority), []);
  assertEachPatternGoesRed(authority, facts, missing);
  const compliance = sectionOf(text, '## Subagent Contract compliance');
  assert.match(compliance, prose('a ranged read: the named path, the line ranges to read, a heading outline and a statement that the excerpt is partial'));
  assert.match(compliance, prose("this contract's writing-time assembly adds no size handling of its own"));
});

test('#6749: decisions-layer.md failure table covers every resolver outcome', () => {
  const failure = sectionOf(read(DECISIONS_LAYER_MD), '## Failure handling');
  const facts = [
    [/^\| resolver \| exit 2 \|/m, 'exit 2 row'],
    [/^\| resolver \| exit 1 or any other non-zero \|/m, 'exit 1 / other non-zero row'],
    [/^\| resolver \| exit 0, stdout not one JSON object \|/m, 'unparseable stdout row'],
    [/^\| resolver \| `decisionsDir\.status` not `ok`\/`unset` \|/m, 'decisionsDir non-ok status row'],
    [/^\| resolver \| an `unreadable` entry \|/m, 'unreadable entry row'],
    [/^\| resolver \| a file in `uncovered` \|/m, 'uncovered file row'],
  ];
  const missing = missingFactsOf(facts);
  assert.deepEqual(missing(failure), []);
  assertEachPatternGoesRed(failure, facts, missing);
});
