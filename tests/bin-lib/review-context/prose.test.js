'use strict';

// #1893: review-effort-derivation.md read as if `build-review-context.js mint` prints a bare
// directory path (it prints a one-line JSON object by default). Pins that the prose now names
// the actual JSON shape and the `--print-dir` flag, and that step3-lens-dispatch.md defines
// `{ctx-dir}` before it is first used as a bare path.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { PER_FILE_CAP_BYTES, TOTAL_CAP_BYTES } = require('../../../plugin/bin/lib/review-context/build');
const { readText } = require('../../helpers/read-skill');

const ROOT = path.join(__dirname, '..', '..', '..');

const EFFORT_DERIVATION = readText(path.join(ROOT, 'plugin', 'skills', 'review', 'review-effort-derivation.md'));
const LENS_DISPATCH = readText(path.join(ROOT, 'plugin', 'skills', 'review', 'step3-lens-dispatch.md'));
const DEBATE_AND_REFUTATION = readText(path.join(ROOT, 'plugin', 'skills', 'review', 'step3-debate-and-refutation.md'));

test('review-effort-derivation.md names the JSON shape mint prints by default', () => {
  assert.match(EFFORT_DERIVATION, /\{"dir":\s*"…"\}/);
});

test('review-effort-derivation.md uses --print-dir for the {ctx-dir} shell variable', () => {
  assert.match(EFFORT_DERIVATION, /mint --print-dir --run "\$PIPELINE_RUN_DIR"/);
});

test('review-effort-derivation.md documents the .dir fallback for a pre-flag build', () => {
  assert.match(EFFORT_DERIVATION, /JSON\.parse\(require\('fs'\)\.readFileSync\(0\)\)\.dir/);
});

test('step3-lens-dispatch.md defines {ctx-dir} before using it as a bare path in --dir {ctx-dir}', () => {
  const usageIndex = LENS_DISPATCH.indexOf('--dir {ctx-dir}');
  const definitionIndex = LENS_DISPATCH.indexOf('{ctx-dir}` is that path');
  assert.notEqual(usageIndex, -1, 'expected a --dir {ctx-dir} reuse call in step3-lens-dispatch.md');
  assert.notEqual(definitionIndex, -1, 'expected {ctx-dir} to be defined as the printed bare path');
  assert.ok(
    definitionIndex < usageIndex,
    '{ctx-dir} must be defined before the --dir {ctx-dir} reuse call that follows it',
  );
});

test('AC7.1-AC7.2: step3-lens-dispatch.md and docs/plugin-structure.md both name oversizeSections', () => {
  const plugStructure = readText(path.join(ROOT, 'docs', 'plugin-structure.md'));
  assert.ok(LENS_DISPATCH.includes('oversizeSections'), 'step3-lens-dispatch.md must name oversizeSections');
  assert.ok(plugStructure.includes('oversizeSections'), 'docs/plugin-structure.md must name oversizeSections');
  assert.match(LENS_DISPATCH, /\{dir, contextPath, bytes, files, emptySections, oversizeSections, baselinePath, listenersPath\}/);
});

test('3302 AC: step3-lens-dispatch.md never tells the reviewer to write a file under {ctx-dir} by hand', () => {
  assert.ok(!/>\s*\{ctx-dir\}\//.test(LENS_DISPATCH), 'no > {ctx-dir}/ redirect may remain');
  const start = LENS_DISPATCH.indexOf('**Pre-dispatch listing (scratch-sweep baseline).**');
  assert.notEqual(start, -1, 'pre-dispatch listing paragraph must exist');
  const para = LENS_DISPATCH.slice(start, LENS_DISPATCH.indexOf('\n', start));
  assert.match(para, /baselinePath/);
  assert.match(para, /listenersPath/);
  assert.match(para, /Never write either file by hand/);
  assert.doesNotMatch(para, /\btee\b|Write tool|`Write`/, 'no non-redirect hand-write phrasing may creep in');
});

test('F5: step3-lens-dispatch.md names the per-file cap as the build.js constant in KB', () => {
  assert.ok(
    LENS_DISPATCH.includes(`${PER_FILE_CAP_BYTES / 1024} KB`),
    `step3-lens-dispatch.md must name the cap as ${PER_FILE_CAP_BYTES / 1024} KB`,
  );
});

// #2956: the orchestrator-written coordination inputs live in the session-scoped temp dir, not {ctx-dir}.
test('2956: neither step file directs writing the coordination inputs into {ctx-dir}', () => {
  const stepFiles = [
    ['step3-lens-dispatch.md', LENS_DISPATCH],
    ['step3-debate-and-refutation.md', DEBATE_AND_REFUTATION],
  ];
  for (const [name, text] of stepFiles) {
    // Any {ctx-dir}-rooted path ending in lens-*.json or findings-by-lens.json, whatever sits between.
    assert.ok(!/\{ctx-dir\}[^\s`]*\/lens-/.test(text), `${name} must not write {ctx-dir}/…/lens-*.json`);
    assert.ok(!/\{ctx-dir\}[^\s`]*\/findings-by-lens\.json/.test(text), `${name} must not write {ctx-dir}/…/findings-by-lens.json`);
  }
});

test('2956: step3-lens-dispatch.md resolves the per-agent inputs in the session temp dir', () => {
  assert.ok(LENS_DISPATCH.includes('session-tmp-resolve.js'), 'must name session-tmp-resolve.js');
  assert.ok(LENS_DISPATCH.includes('_shared/session-tmp-root.md'), 'must cite _shared/session-tmp-root.md');
  assert.ok(LENS_DISPATCH.includes('review-{ctx-id}-lens-{LENS}-agentA.json'), 'must name the agentA file');
  assert.ok(LENS_DISPATCH.includes('review-{ctx-id}-lens-{LENS}-agentB.json'), 'must name the agentB file');
});

test('2956: step3-debate-and-refutation.md resolves findings-by-lens.json in the session temp dir', () => {
  assert.ok(DEBATE_AND_REFUTATION.includes('session-tmp-resolve.js'), 'must name session-tmp-resolve.js');
  assert.ok(DEBATE_AND_REFUTATION.includes('_shared/session-tmp-root.md'), 'must cite _shared/session-tmp-root.md');
  assert.ok(DEBATE_AND_REFUTATION.includes('review-{ctx-id}-findings-by-lens.json'), 'must name the findings-by-lens file');
});

test('2956: step3-lens-dispatch.md defines {ctx-id} from the {ctx-dir} basename before first use', () => {
  const definition = LENS_DISPATCH.match(/`\{ctx-id\}` is `\{ctx-dir\}`'s parent-directory basename joined with `-` to `\{ctx-dir\}`'s own basename/);
  assert.ok(definition, '{ctx-id} must be defined as the parent-directory basename joined with - to the own basename');
  assert.ok(definition.index < LENS_DISPATCH.indexOf('review-{ctx-id}-'), '{ctx-id} must be defined before its first use');
});

test('2956: the Agent-scratch cleanup check no longer excludes lens-*.json or findings-by-lens.json', () => {
  const cleanup = LENS_DISPATCH.split('\n').find((line) => line.includes('**Agent-scratch cleanup check.**'));
  assert.ok(cleanup, 'Agent-scratch cleanup check paragraph must exist');
  assert.ok(!cleanup.includes('lens-*.json'), 'cleanup check must not name lens-*.json');
  assert.ok(!cleanup.includes('findings-by-lens.json'), 'cleanup check must not name findings-by-lens.json');
});

test('3713: step3-lens-dispatch.md names the markdown stub and where the diff ends', () => {
  assert.ok(LENS_DISPATCH.includes('every readable markdown file'), 'must name the readable-markdown stub rule');
  assert.ok(LENS_DISPATCH.includes('The diff ends at the first `===== {path} =====` line'), 'must say where the diff ends');
});

test('3744 AC: review-effort-derivation.md pipes the record labels on stdin and writes no {ctx-dir}/record-{n}.json', () => {
  assert.ok(!/>\s*"?(?:\{ctx-dir\}|\$\{?CTX_DIR\}?)\//.test(EFFORT_DERIVATION), 'no redirect into {ctx-dir}/ or $CTX_DIR/ may remain');
  assert.ok(!EFFORT_DERIVATION.includes('record-{n}.json'), 'no record-{n}.json file may be written or read');
  assert.match(
    EFFORT_DERIVATION,
    /LABELS_JSON=\$\(node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/gh-read\.js" issue \{n\} --json labels --fresh\) \|\| \{ RC=\$\?; \[ "\$RC" -eq 4 \] && exit 4; LABELS_JSON=; \}\n\s*printf '%s' "\$LABELS_JSON" \| node -e "[^\n]*readFileSync\(0\)[^\n]*parseRecordFacets/,
    'the github-issues label read must pipe into a node -e that reads stdin and calls parseRecordFacets',
  );
});

test('4220: step3-lens-dispatch.md names the total budget in KB and the per-path git diff read', () => {
  assert.ok(
    LENS_DISPATCH.includes(`${TOTAL_CAP_BYTES / 1024} KB total budget`),
    `step3-lens-dispatch.md must name the budget as ${TOTAL_CAP_BYTES / 1024} KB`,
  );
  assert.ok(
    LENS_DISPATCH.includes("read that change with `git diff {base}...{branch} -- '{path}'`, one path per call"),
    'step3-lens-dispatch.md must tell lens agents to read an elided hunk per path',
  );
});

// #5148: size proxy + schema comment-only exception in step 3. Whitespace-collapsed matching.
const collapse = (s) => s.replace(/\s+/g, ' ');
const CODE_MODE_STEPS = readText(path.join(ROOT, 'plugin', 'skills', 'review', 'code-mode-steps.md'));

// [name, check, clause the go-red control strips]
const SIZE_PROXY_CLAIMS = [
  ['size-proxy call', (t) => t.includes('build-review-context.js" size-proxy --base'), 'build-review-context.js" size-proxy --base'],
  ['--files-from tied to Merge-Provenance Check', (t) => /Pass the own-work file list as `--files-from` when Step 2's Merge-Provenance Check detected merge commits/.test(t), "Pass the own-work file list as `--files-from` when Step 2's Merge-Provenance Check detected merge commits"],
  ['--stat fallback with notice', (t) => /non-zero exit or unparseable output falls back to Step 2's unfiltered `git diff --stat` totals with a one-line notice/.test(t), "falls back to Step 2's unfiltered `git diff --stat` totals with a one-line notice"],
  ['never lower', (t) => t.includes('never lower than the filtered count'), 'never lower than the filtered count'],
  ['comment-only schema exception', (t) => /neither blank nor a comment/.test(t), 'neither blank nor a comment'],
  ['schema exception names the targeted git diff -w read', (t) => t.includes('`git diff -w {base}...{branch} -- {file}`'), '`git diff -w {base}...{branch} -- {file}`'],
  ['lockfile is not itself a dependency trigger', (t) => t.includes('a lockfile excluded from the size count is still visible to this check') && !/lockfile change included/.test(t), 'a lockfile excluded from the size count is still visible to this check'],
  ['unclassifiable hunks fire', (t) => /hunks you cannot classify fire the trigger/.test(t), 'hunks you cannot classify fire the trigger'],
];
const missingSizeProxyClaims = (text) => SIZE_PROXY_CLAIMS.filter(([, ok]) => !ok(collapse(text))).map(([n]) => n);

test('AC8.1: review-effort-derivation.md names the size-proxy call, its --stat fallback, and the comment-only schema exception', () => {
  assert.deepEqual(missingSizeProxyClaims(EFFORT_DERIVATION), []);
});

test('AC8.1 go-red: stripping each clause reports exactly that claim missing', () => {
  const live = collapse(EFFORT_DERIVATION);
  for (const [name, , clause] of SIZE_PROXY_CLAIMS) {
    const mutated = live.replace(clause, 'X');
    assert.notEqual(mutated, live, `${name}: strip matched nothing`);
    assert.deepEqual(missingSizeProxyClaims(mutated), [name]);
  }
});

test('the {reasoning} slot names the filtered counts and the exclusions', () => {
  assert.ok(
    collapse(EFFORT_DERIVATION).includes('size medium (3 files / 60 lines; excluded 10 files / 290 lines: bookkeeping 9, lockfile 1)'),
    'the {reasoning} slot must carry the filtered counts and exclusions example',
  );
});

test('the own-work list for --files-from is written to the session temp dir', () => {
  assert.match(collapse(EFFORT_DERIVATION), /--files-from[\s\S]*session-tmp-resolve\.js" --value review-own-work-[\s\S]*`_shared\/session-tmp-root\.md`/);
});

test('the record-size counts no longer claim to come only from --stat', () => {
  const t = collapse(EFFORT_DERIVATION);
  assert.ok(!t.includes("Both counts come from Step 2's `git diff --stat` totals"));
  assert.match(t, /falls back to Step 2's unfiltered `git diff --stat` totals/);
});

test('code-mode-steps.md does not name size-proxy (read-rail constraint)', () => {
  assert.ok(!CODE_MODE_STEPS.includes('size-proxy'));
});
