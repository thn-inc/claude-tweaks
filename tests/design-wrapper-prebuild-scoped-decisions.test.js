'use strict';
// Pins #6749 Task 8: design-wrapper pre-build mode Step 4 runs the decisions resolver on the
// record's Key Files and loads each matched scoped decision file; the skill graph and the structure
// doc name the resolver, its sub-file and the dismissed set-item shape. Content-anchored facts over
// the live prose, each proven able to go red.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { missingFactsOf, assertEachPatternGoesRed, lineStartingWith, sectionOf } = require('./helpers/conformance-asserts');
const { commandWithContinuations, rowWithContinuations, treeEntryWithContinuations } = require('./helpers/plugin-structure-entry');

const ROOT = path.join(__dirname, '..');
const PREBUILD = readText(path.join(ROOT, 'plugin', 'skills', 'design-wrapper', 'modes', 'pre-build.md'));
const DESIGN_PREBUILD = readText(path.join(ROOT, 'plugin', 'skills', 'build', 'design-prebuild.md'));
const SKILL_GRAPH = readText(path.join(ROOT, 'docs', 'skill-graph.md'));
const STRUCTURE = readText(path.join(ROOT, 'docs', 'plugin-structure.md'));

function step4Of(md) {
  const start = md.indexOf('### Step 4: Load project design context');
  const end = md.indexOf('### Step 5: Load craft principles');
  assert.ok(start !== -1 && end > start, 'could not locate pre-build Step 4');
  return md.slice(start, end);
}

function designWrapperGraphOf(md) {
  const start = md.indexOf('## design-wrapper');
  const end = md.indexOf('## dispatch');
  assert.ok(start !== -1 && end > start, 'could not locate skill-graph design-wrapper section');
  return md.slice(start, end);
}

const STEP4_FACTS = [
  [/`### Key Files`/, 'Step 4 reads the spec Key Files'],
  [/session-tmp-resolve\.js" KEY_FILES_LIST=design-decisions-key-files\.txt/, 'Step 4 resolves the Key Files list path'],
  [/node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/design-decisions\.js" --root "\{repo\}" --changed-files "\{KEY_FILES_LIST\}"/, 'Step 4 call literal'],
  [/`role: "scoped"` joins `loaded`/, 'a scoped part joins loaded'],
  [/`context_size` stays the volume control/, 'context_size stays the volume control'],
  // Final review M6: "whole" for an excerpts part is reachable through Read's limits.
  [/An `excerpts`-delivery part is read page by page with Read's offset\/limit through its last line/, 'an excerpts part is read page by page'],
  [/each line Read truncates .* is read whole with `\.\.\/decisions-layer\.md`'s long-line recipe/, 'its long lines use the long-line recipe'],
];

test('AC11.1: pre-build runs the resolver on Key Files and loads each matched scoped part', () => {
  const step4 = step4Of(PREBUILD);
  const missing = missingFactsOf(STEP4_FACTS);
  assert.deepEqual(missing(step4), []);
  assertEachPatternGoesRed(step4, STEP4_FACTS, missing);
});

const NO_KEY_FILES_FACTS = [
  [/scoped decision files not loaded — the record names no Key Files/, 'the no-Key-Files missed note'],
  [/whatever `decisionsDir\.status` says \(unset included\)/, 'the note is written whatever the status'],
];

test('AC11.1: no Key Files loads no scoped file and writes one missed note', () => {
  const step4 = step4Of(PREBUILD);
  const missing = missingFactsOf(NO_KEY_FILES_FACTS);
  assert.deepEqual(missing(step4), []);
  assertEachPatternGoesRed(step4, NO_KEY_FILES_FACTS, missing);
});

const MISSED_FACTS = [
  [/Each `uncovered` or `unreadable` entry adds one `missed` note naming the file and its reason/, 'uncovered and unreadable each become a missed note'],
  [/A `decisionsDir\.status` other than `ok` or `unset` \(`missing`, `not-a-directory`, `outside-root`, `unreadable`, `invalid`\) loads no scoped file and adds one `missed` note naming the status and its `reason`/, 'a bad decisionsDir status becomes a missed note'],
  [/A resolver failure loads no scoped file and adds one `missed` note naming the exit, per `\.\.\/decisions-layer\.md`'s Failure handling/, 'a resolver failure becomes a missed note'],
];

test('#6749: uncovered, unreadable, a bad decisionsDir status and a resolver failure each become a missed note', () => {
  const step4 = step4Of(PREBUILD);
  const missing = missingFactsOf(MISSED_FACTS);
  assert.deepEqual(missing(step4), []);
  assertEachPatternGoesRed(step4, MISSED_FACTS, missing);
});

const WHEN_FACTS = [
  [/matched scoped decision files/, 'When this runs lists the matched scoped decision files'],
];

test('#6749: When this runs names the matched scoped decision files', () => {
  const when = sectionOf(PREBUILD, '## When this runs');
  const missing = missingFactsOf(WHEN_FACTS);
  assert.deepEqual(missing(when), []);
  assertEachPatternGoesRed(when, WHEN_FACTS, missing);
});

const TERMINAL_FACTS = [
  [/no `PRODUCT\.md`\/`DESIGN\.md`\/sidecar or scoped file read/, 'the terminal track reads no scoped file'],
];

test('#6749: the terminal track reads no scoped file', () => {
  const step3 = PREBUILD.slice(PREBUILD.indexOf('### Step 3:'), PREBUILD.indexOf('### Step 4:'));
  const missing = missingFactsOf(TERMINAL_FACTS);
  assert.deepEqual(missing(step3), []);
  assertEachPatternGoesRed(step3, TERMINAL_FACTS, missing);
});

const BUILD_FACTS = [
  [/any matched scoped decision files from the wrapper's project-design-context step \(the decisions layer\)/, 'loaded carries matched scoped decision files'],
];

test('#6749: build/design-prebuild.md says loaded carries matched scoped decision files', () => {
  const missing = missingFactsOf(BUILD_FACTS);
  assert.deepEqual(missing(DESIGN_PREBUILD), []);
  assertEachPatternGoesRed(DESIGN_PREBUILD, BUILD_FACTS, missing);
});

test('#6749: skill-graph names the resolver edges from review and pre-build', () => {
  const section = designWrapperGraphOf(SKILL_GRAPH);
  const row = lineStartingWith(section, '| `bin/design-decisions.js`');
  assert.notEqual(row, '', 'the design-wrapper section has no bin/design-decisions.js row');
  for (const fact of ['Step 3.8 (d)', 'pre-build', 'remedyRoute', '`decisions-layer.md`']) {
    assert.ok(row.includes(fact), `the resolver row does not name ${fact}`);
  }
  const craftRow = lineStartingWith(section, '| `_shared/design-craft.md`');
  assert.match(craftRow, /loads the matched scoped decision files the resolver reports/);
});

test('#6749: plugin-structure lists the CLI, the sub-file and the dismissed set-item shape', () => {
  const cli = commandWithContinuations(STRUCTURE, 'node plugin/bin/design-decisions.js');
  assert.notEqual(cli, '', 'plugin-structure has no design-decisions.js command line');
  assert.match(cli, /--changed-files <file> \[--root <dir>\]/);
  assert.match(cli, /exit 0 printed, 1 unreadable --changed-files\/policy\.yml or --root not a directory, 2 malformed/);

  const row = rowWithContinuations(STRUCTURE, '| design-wrapper |');
  assert.match(row, /decisions-layer\.md/);
  assert.match(row, /read by `review` mode Step 3\.8 \(d\) and `pre-build` mode Step 4/);

  const shared = rowWithContinuations(STRUCTURE, '| _shared |') + ' ' + STRUCTURE.split('\n').filter((l) => l.startsWith('| | | design-craft.md')).join(' ');
  assert.match(shared, /any scoped decision files `design-decisions-dir` names/);

  const setItem = commandWithContinuations(STRUCTURE, 'node plugin/bin/console-resolve.js --run <dir> --set-item');
  assert.match(setItem, /--resolution keep-staged\|pending\|carried\|dismissed/);
  assert.match(setItem, /`design-decision-\*` item `pending` → `dismissed` \(`no-record-needed`, #6749\)/);
});

test('#6749: the item-resolution tree entry names the design-decision dismissed rewrite', () => {
  const entry = treeEntryWithContinuations(STRUCTURE, '                                    item-resolution.js');
  assert.notEqual(entry, '', 'plugin-structure has no item-resolution.js tree entry');
  assert.match(entry, /`design-decision-\*` item `pending` → `dismissed` \(`no-record-needed`, #6749\)/);
});
