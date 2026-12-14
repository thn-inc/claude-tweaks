'use strict';
// The engine's shared-files document (#6382): AC5.1 and AC7.1, and the pin that keeps its tables equal to shapes.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));
const { listTestFiles } = require(path.join(ROOT, 'tools', 'run-tests'));
const S = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'shapes'));
const M = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'measure'));

const DOC = path.join(ROOT, 'docs', 'engine-files.md');
const docText = () => readText(DOC);

// Each `## Required fields` row name -> the exported list it restates, and the version key it carries.
const SHAPE_ROWS = {
  checkpoint: { list: S.CHECKPOINT_REQUIRED, version: 'v' },
  'checkpoint.last': { list: S.LAST_REQUIRED, version: '—' },
  'worker block': { list: S.WORKER_REQUIRED, version: '—' },
  'finished worker block': { list: S.FINISHED_WORKER_REQUIRED, version: '—' },
  readings: { list: S.READINGS_REQUIRED, version: '—' },
  question: { list: S.QUESTION_REQUIRED, version: '—' },
  'question answer': { list: S.QUESTION_ANSWER_REQUIRED, version: '—' },
  'handoff card': { list: S.CARD_LABELS, version: 'CARD {n}' },
  findings: { list: S.FINDINGS_REQUIRED, version: 'v' },
  finding: { list: S.FINDING_REQUIRED, version: '—' },
  weights: { list: S.WEIGHTS_REQUIRED, version: 'v' },
  'model weights': { list: S.MODEL_WEIGHT_REQUIRED, version: '—' },
  allowance: { list: S.ALLOWANCE_REQUIRED, version: 'v' },
  'github identity': { list: S.GITHUB_IDENTITY_REQUIRED, version: 'v' },
  'github token file': { list: S.TOKEN_FILE_REQUIRED, version: 'v' },
  'github token report': { list: S.TOKEN_REPORT_REQUIRED, version: 'v' },
  'report entry': { list: S.REPORT_ENTRY_REQUIRED, version: '—' },
  'refused report entry': { list: S.REFUSED_ENTRY_REQUIRED, version: '—' },
  'allowance.reserve': { list: S.RESERVE_REQUIRED, version: '—' },
  'project card': { list: S.PROJECT_CARD_REQUIRED, version: 'card' },
  'project card tests': { list: S.PROJECT_CARD_SECTIONS.tests, version: '—' },
  'project card ci': { list: S.PROJECT_CARD_SECTIONS.ci, version: '—' },
  convention: { list: S.CONVENTION_REQUIRED, version: '—' },
  'process data': { list: S.PROCESS_REQUIRED, version: 'version' },
  'worker step': { list: S.WORKER_STEP_REQUIRED, version: '—' },
};

const PROJECT_CARD_SECTIONS_KEYS = () => Object.keys(S.PROJECT_CARD_SECTIONS).sort();
const unescapedCells = (row) => row.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const strip = (cell) => cell.replace(/`/g, '').trim();
const ticked = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

function section(text, heading) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l === `## ${heading}`);
  assert.ok(start >= 0, `the document has no "## ${heading}" section`);
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start + 1, end < 0 ? lines.length : end);
}

// The data rows of the section's first table, as arrays of cells.
function tableRows(text, heading) {
  const rows = section(text, heading).filter((l) => l.trim().startsWith('|')).map(unescapedCells);
  assert.ok(rows.length >= 2, `the "${heading}" table is missing`);
  return rows.slice(2);
}

// The backticked names on the section's line that starts with `prefix`.
function lineNames(text, heading, prefix) {
  const line = section(text, heading).find((l) => l.startsWith(prefix));
  assert.ok(line, `the "${heading}" section has no line starting "${prefix}"`);
  return ticked(line.slice(prefix.length));
}

const COUNT_WORDS = {
  9: 'nine', 10: 'ten', 11: 'eleven', 12: 'twelve', 13: 'thirteen', 14: 'fourteen', 15: 'fifteen', 16: 'sixteen',
  17: 'seventeen', 18: 'eighteen', 19: 'nineteen', 20: 'twenty',
};

// Every KNOWS name is a backticked bullet of the "Names a part adds to `knows`" list; every about key and card key is a backticked
// bullet of the `about` list (the lines after the paragraph that starts "A `held` event may carry `about`", up to the next blank line
// that follows the list).
function assertKnowsAndAbout(text) {
  const { KNOWS } = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'word'));
  const lines = section(text, 'Event kinds');
  const bulletsOf = (ls) => ls.filter((l) => l.startsWith('- `')).map((l) => ticked(l.split(/[:,]? [—:]|: /)[0]));
  const knows = bulletsOf(lines);
  for (const e of KNOWS) assert.ok(knows.some((b) => b[0] === e.name), `the knows list names ${e.name}`);
  const start = lines.findIndex((l) => l.startsWith('A `held` event may carry `about`'));
  assert.ok(start >= 0, 'the document has the about paragraph');
  const first = lines.findIndex((l, i) => i > start && l.startsWith('- `'));
  assert.ok(first >= 0, 'the about paragraph has its list');
  let end = lines.findIndex((l, i) => i > first && !l.startsWith('- `'));
  if (end < 0) end = lines.length;
  const about = bulletsOf(lines.slice(first, end));
  for (const k of S.ABOUT_KEYS) assert.ok(about.some((b) => b.includes(k)), `the about list has a bullet for ${k}`);
  for (const k of S.ABOUT_CARD_KEYS) assert.ok(about.some((b) => b.includes(`card.${k}`)), `the about list has a bullet for card.${k}`);
}

function assertDocMatchesCode(text) {
  const kindRows = tableRows(text, 'Event kinds');
  const kinds = kindRows.map((r) => strip(r[0]));
  assert.deepStrictEqual([...kinds].sort(), [...S.EVENT_KINDS].sort(), 'event kinds');
  for (const row of kindRows) {
    const kind = strip(row[0]);
    const fields = strip(row[1]) === '—' ? [] : ticked(row[1]);
    assert.deepStrictEqual(fields, [...S.EVENT_KIND_REQUIRED[kind]], `required fields of ${kind}`);
  }
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Every event requires:'), [...S.EVENT_REQUIRED], 'common fields');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'A worker block requires:'), [...S.WORKER_REQUIRED], 'worker block');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Refused reasons:'), [...S.REFUSED_REASONS], 'refused reasons');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Waiting reasons:'), [...S.WAITING_REASONS], 'waiting reasons');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Waiting causes:'), [...S.WAIT_CAUSES], 'waiting causes');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Waiting agent:'), [...S.WAIT_AGENT], 'waiting agent');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Base changed:'), [...S.BASE_CHANGED], 'base changed');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Base failures:'), [...S.BASE_FAILURES], 'base failures');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Pause by:'), [...S.PAUSE_BY], 'pause by');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Decided by:'), [...S.DECIDED_BY], 'decided by');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Pause reasons:'), [...S.PAUSE_REASONS], 'pause reasons');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Held reasons:'), [...S.HELD_REASONS], 'held reasons');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Sent-back reasons:'), [...S.SENT_BACK_REASONS], 'sent-back reasons');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Setting names:'), [...S.SETTING_NAMES], 'setting names');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Mark reasons:'), [...S.MARK_REASONS], 'mark reasons');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Stand-in reasons:'), [...S.STAND_IN_REASONS], 'stand-in reasons');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Draft uses:'), [...S.DRAFT_USES], 'draft uses');
  assert.deepStrictEqual(lineNames(text, 'Event kinds', 'Draft outcomes:'), [...S.DRAFT_OUTCOMES], 'draft outcomes');
  assert.deepStrictEqual(lineNames(text, 'The measured event', 'Measure units:'), [...S.MEASURE_UNITS], 'measure units');
  assert.deepStrictEqual(lineNames(text, 'The measured event', 'Question kinds:'), [...M.KIND_ORDER], 'question kinds');
  assert.deepStrictEqual(lineNames(text, 'The measured event', 'Spend causes:'), [...M.CAUSES], 'spend causes');
  const countedRows = tableRows(text, 'The counted event');
  assert.deepStrictEqual(countedRows.filter((r) => strip(r[1]) === 'yes').map((r) => strip(r[0])), [...S.EVENT_KIND_REQUIRED.counted], 'required fields of the counted event table');
  const kindsText = section(text, 'Event kinds').join('\n');
  assert.ok(kindsText.includes("counted in UTF-16 code units (JavaScript's `note.length`)"), 'the document states how noteMax is counted');
  assert.ok(kindsText.includes('Mark reasons and Stand-in reasons are add-only: a new code is a contract change that needs a release note.'), 'the document states the add-only rule');
  assert.ok(section(text, 'Required fields').join('\n').includes('`screenTouched` is `null` or the pull request\'s files that matched the card\'s screen paths'), 'the checkpoint paragraph names screenTouched');
  assert.ok(kindsText.includes('`agent` is allowed only beside `cause`'), 'the document states the waiting agent rule');
  assert.ok(kindsText.includes('`item` is null for an event about a repository'), 'the document states the null-item rule');
  assert.ok(kindsText.includes('`repo` and `item` are both null for an event about the machine'), 'the document states the machine rule');
  assert.ok(kindsText.includes('A null `repo` with an `item` fails.'), 'the document states that a null repo with an item fails');
  assert.ok(kindsText.includes('A `refused` event is about one item, so its `repo` and `item` must not be null.'), 'the document states the refused rule');
  assert.ok(kindsText.includes('This supersedes the earlier rule that `repo` and `item` are never null.'), 'the document states the supersession');

  // the line event's field table and its entry table (#6816): names, types and optionality equal shapes.js
  const both = tableRows(text, 'The line event');
  const entryAt = both.findIndex((row) => strip(row[0]) === 'Field');
  const lineRows = both.slice(0, entryAt);
  const lineFields = lineRows.map((r) => strip(r[0]));
  assert.deepStrictEqual(lineFields, ['orderBy', 'line', 'waiting', 'setAside', 'larger', 'wouldBe', 'moved', 'note', 'capped', 'unread'], 'the line event fields');
  for (const row of lineRows) {
    const name = strip(row[0]);
    const type = strip(row[1]);
    assert.strictEqual(type.split(/[ ,]/)[0], S.FIELD_TYPES.event[name][0], `type of line field ${name}`);
    assert.strictEqual(/\boptional\b/.test(type), !S.EVENT_KIND_REQUIRED.line.includes(name), `optionality of line field ${name}`);
  }
  assert.deepStrictEqual(S.EVENT_KIND_REQUIRED.line, lineFields.filter((f) => !/\boptional\b/.test(strip(lineRows[lineFields.indexOf(f)][1]))), 'required line fields');
  assert.deepStrictEqual(ticked(lineRows[0][1]), [...S.LINE_ORDER_BY], 'orderBy values');
  const entryRows = both.slice(entryAt + 2);
  const entryNames = entryRows.map((r) => strip(r[0]));
  assert.deepStrictEqual(entryNames, [...S.LINE_ENTRY_REQUIRED, 'notCounted', 'taken'], 'the entry fields');
  for (const row of entryRows) {
    const optional = /\boptional\b/.test(strip(row[1]));
    assert.strictEqual(optional, !S.LINE_ENTRY_REQUIRED.includes(strip(row[0])), `optionality of entry field ${strip(row[0])}`);
  }
  assert.deepStrictEqual(ticked(entryRows[entryNames.indexOf('priority')][1]).filter((w) => w !== 'null'), [...S.LINE_PRIORITIES], 'entry priorities');

  const shapeRows = tableRows(text, 'Required fields');
  assert.deepStrictEqual(shapeRows.map((r) => strip(r[0])).sort(), Object.keys(SHAPE_ROWS).sort(), 'shape rows');
  for (const row of shapeRows) {
    const name = strip(row[0]);
    const { list, version } = SHAPE_ROWS[name];
    assert.deepStrictEqual(ticked(row[2]), [...list], `required fields of ${name}`);
    assert.strictEqual(strip(row[1]), version, `version key of ${name}`);
  }
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Weight models:'), [...S.WEIGHT_MODELS], 'weight models');
  assert.deepStrictEqual(PROJECT_CARD_SECTIONS_KEYS(), ['ci', 'tests'], 'project card sections are the two the doc rows name');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Token kinds:'), [...S.TOKEN_KINDS], 'token kinds');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Finding states:'), [...S.FINDING_STATES, 'filed #N'], 'finding states');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Card statuses:'), [...S.CARD_STATUSES], 'card statuses');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'GitHub identity sources:'), [...S.GITHUB_IDENTITY_SOURCES], 'github identity sources');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Permission levels:'), [...S.PERMISSION_LEVELS], 'permission levels');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Engine permissions:'), Object.entries(S.ENGINE_PERMISSIONS).map(([k, v]) => `${k}: ${v}`), 'engine permissions');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Report machine:'), [...S.REPORT_MACHINE], 'report machine');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Report list:'), [...S.REPORT_LIST], 'report list');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Report states:'), [...S.REPORT_STATES], 'report states');
  assert.deepStrictEqual(lineNames(text, 'Required fields', 'Engine values:'), [...S.ENGINE_VALUES], 'engine values');
  const fields = section(text, 'Required fields').join('\n');
  assert.ok(fields.includes('merge-grants-from is a YYYY-MM-DD date'), 'the document states the merge-grants-from format');
  assert.ok(fields.includes('conventions list is optional'), 'the document states that conventions is optional');
  // tests.install is optional, so it is not in PROJECT_CARD_SECTIONS (the required lists the table rows pin): its rule is prose.
  assert.ok(fields.includes("The project card's `tests.install` is optional, a string, and takes the same character rule"), 'the document states the tests.install rule');
  assert.ok(fields.includes('the Test step runs it before `tests.affected`, on the committed tree, in the install sandbox'), 'the document states when the install runs');
  const weightsLine = section(text, 'Required fields').find((l) => l.startsWith('Weight models:'));
  assert.ok(weightsLine.includes(`at least one of ${S.WEIGHT_MODELS.join(', ')} is required`), 'the weights line states the at-least-one rule');

  assert.ok(
    section(text, 'Versions and change').join('\n').includes('a `finished` event for a step the process data does not know passes'),
    'the document states the unknown-step rule',
  );
  assert.ok(
    section(text, 'Versions and change').join('\n').includes(`closed set of ${COUNT_WORDS[S.EVENT_KINDS.length]} kinds`),
    `the document states the closed set is ${S.EVENT_KINDS.length} kinds (${COUNT_WORDS[S.EVENT_KINDS.length]})`,
  );
  const versions = section(text, 'Versions and change').find((l) => l.startsWith('Example versions:'));
  assert.ok(versions, 'the Versions section has no "Example versions:" line');
  const found = {};
  for (const m of versions.matchAll(/`(\w+)` (\d+)/g)) found[m[1]] = Number(m[2]);
  assert.deepStrictEqual(found, S.VERSIONS, 'example versions');
}

test('AC5.1: the document names every decided shared-file path', () => {
  assert.ok(fs.existsSync(DOC), 'docs/engine-files.md exists');
  const paths = section(docText(), 'Paths').join('\n');
  for (const p of [
    '.claude-tweaks/project-card.yml', '~/.claude-tweaks/engine/', 'events.jsonl', 'allowance.json', 'weights.json',
    'baseline.json', '`lock`', 'items/{repository name}-{issue number}/', 'checkpoint.json', 'handoff-card.txt',
    'findings.json', 'workers/', 'pause.json', '`liveness`',
    'github-identity.json', 'github-tokens/{host}/{owner}/{name}.json', 'github-tokens/report.json',
    'base-tests.json', 'base-test.out', 'settings-taken.json', 'edits-left.jsonl', 'bases.json', 'bases/{owner}-{name}/work/',
  ]) {
    assert.ok(paths.includes(p), `the Paths section names ${p}`);
  }
});

test('AC12: the document names the card\'s tests.baseline and the checkpoint\'s baseRed (#6572)', () => {
  const fields = section(docText(), 'Required fields').join('\n');
  for (const s of [
    "The project card's `tests.baseline` is optional",
    '`baseRed` is `null` or `{base, command}`',
    'it is cleared by a Test pass, by the update that brings main in, and by any trip back',
  ]) assert.ok(fields.includes(s), `the Required fields section says ${s}`);
});

test('AC8.1: the document states the hub-credential shapes\' change rules and field rules', () => {
  const text = docText();
  const versions = section(text, 'Versions and change').join('\n');
  for (const s of ['`githubIdentity`, `githubToken`, `githubTokenReport` and `repositories` follow these rules', 'a change of type or meaning is a new field, never the old name under a new `v`', 'The release that first carries these four examples is the named release']) assert.ok(versions.includes(s), s);
  const fields = section(text, 'Required fields').join('\n');
  for (const s of ['is a string in ISO 8601 with a time zone', 'may name any permission, each `read` or `write`', '`no-entry`: a report written in the last 3 minutes that does not name the repository', '`silent`: a report that is older than that or missing', 'No error of the token file\'s validator holds a value from the file']) assert.ok(fields.includes(s), s);
  const repos = text.split(/\r?\n/).find((l) => l.startsWith('| `repositories.json` |'));
  assert.ok(repos, 'the Paths table has a repositories.json row');
  assert.ok(repos.includes('cc-router\'s agent') && !repos.includes('the loop part'), repos);
});

test('the document\'s credential row names the keychain service the code reads', () => {
  const { KEYCHAIN_SERVICE } = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'claim'));
  const row = docText().split(/\r?\n/).find((l) => /^\|\s*GitHub credential\s*\|/.test(l));
  assert.ok(row, 'the Paths table has a GitHub credential row');
  assert.deepStrictEqual(ticked(row), [KEYCHAIN_SERVICE]);
});

test('the event-kind and required-field tables equal the code', () => {
  assertDocMatchesCode(docText());
});

// The counted table restates the spec's Data / API Surface rows (#6953), cell for cell.
const COUNTED_TABLE = [
  "| Field | Required | Type | Meaning | Across machines |",
  "|---|---|---|---|---|",
  "| `markedAt` | yes | string, ISO time | the time of the mark this count runs from | identity |",
  "| `settingsComment` | yes | integer | the id of the mark's comment, copied from the mark's `set` event | identity |",
  "| `merged` | yes | integer, 0 or more | loop items merged at or after the mark | summed |",
  "| `questions` | yes | object | kind key to count, keys as in the `measured` event's `questions` | summed per key |"
].map((r) => unescapedCells(r).map(strip));
const countedCells = (text) => section(text, 'The counted event').filter((l) => l.trim().startsWith('|')).map((r) => unescapedCells(r).map(strip));

test('AC10: the document states the failing-base contract and its release floor', () => {
  const text = docText();
  const kinds = text.slice(text.indexOf('## Event kinds'), text.indexOf('## The line event'));
  assert.ok(kinds.includes('`changed`, `failure`, `base`, `lastPassed` and `failingTests` are allowed only beside `cause` `base-failed`'));
  const start = text.indexOf('## The failing base');
  assert.ok(start > -1, 'the failing base section exists');
  const section = text.slice(start, text.indexOf('\n## ', start + 5));
  assert.ok(section.includes('need a validator from this release or later'));
  assert.ok(section.includes('A reader that only displays events skips a kind it does not know'));
});

test('the counted event table carries the spec\'s Field, Required, Type, Meaning and Across machines cells', () => {
  assert.deepStrictEqual(countedCells(docText()), COUNTED_TABLE);
});

test('the counted table pin goes red when a cell drifts', () => {
  const text = docText();
  const mutations = {
    'settingsComment per machine': text.replace('| the id of the mark\'s comment, copied from the mark\'s `set` event | identity |', '| the id of the mark\'s comment, copied from the mark\'s `set` event | per machine |'),
    'merged meaning loosened': text.replace('loop items merged at or after the mark', 'items merged since the mark'),
  };
  for (const [name, m] of Object.entries(mutations)) {
    assert.notStrictEqual(m, text, name + ' did not change the text');
    assert.notDeepStrictEqual(countedCells(m), COUNTED_TABLE, name);
  }
});

test('the document names every KNOWS entry and every about key', () => {
  assertKnowsAndAbout(docText());
});

test('the pin goes red when a kind or field drifts', () => {
  const text = docText();
  const mutations = {
    'markedAt removed from the counted row': text.split('\n')
      .map((l) => (l.startsWith('| `markedAt` |') ? l.replace('| yes |', '| no |') : l)).join('\n'),
    'the held row deleted': text.split('\n').filter((l) => !l.startsWith('| `held` |')).join('\n'),
    'reason removed from the waiting row': text.split('\n')
      .map((l) => (l.startsWith('| `waiting` |') ? l.replace('`reason`', '') : l)).join('\n'),
    'a new kind row added': text.replace(/(\| `stopped` \|[^\n]*\n)/, '$1| `frozen` | — |\n'),
    'the resumed row deleted': text.split('\n').filter((l) => !l.startsWith('| `resumed` |')).join('\n'),
    'a refused reason removed': text.replace(', `not-granted`', ''),
    'a waiting reason added': text.replace('`questions`, `setup`', '`questions`, `setup`, `sleepy`'),
    'a waiting agent dropped': text.replace(', `no-entry`, `silent`', ', `no-entry`'),
    'base-failed removed from the waiting causes': text.replace('Waiting causes: `credential`, `base-failed`', 'Waiting causes: `credential`'),
    'a base-changed value dropped': text.replace('Base changed: `main`, `machine`, `cannot-tell`', 'Base changed: `main`, `machine`'),
    'a base-failures value added': text.replace('Base failures: `tests`, `install`', 'Base failures: `tests`, `install`, `disk`'),
    'a waiting cause added': text.replace('Waiting causes: `credential`', 'Waiting causes: `credential`, `quota`'),
    'the waiting agent rule removed': text.replace('`agent` is allowed only beside `cause`', '`agent` is allowed anywhere'),
    'the pause-by line changed': text.replace('Pause by: `maintainer`, `engine`', 'Pause by: `maintainer`'),
    'the refused rule removed': text.replace('A `refused` event is about one item', 'A `refused` event is about an item'),
    'the supersedes sentence removed': text.replace('This supersedes', 'This replaces'),
    'the null-repo rule removed': text.replace('A null `repo` with an `item` fails.', ''),
    'a mark reason dropped': text.replace(', `not-the-acceptance`\n', '\n'),
    'a mark reason added': text.replace('`deputy-answered`, `not-the-acceptance`', '`deputy-answered`, `sleepy`, `not-the-acceptance`'),
    'a decided-by value removed': text.replace('Decided by: `maintainer`, `clean-accepts`', 'Decided by: `maintainer`'),
    'a stand-in reason added': text.replace('Stand-in reasons: `needs-reading`', 'Stand-in reasons: `quiet`, `needs-reading`'),
    'a draft use dropped': text.replace(', `not-used`', ''),
    'a draft outcome added': text.replace('Draft outcomes: `merged`', 'Draft outcomes: `merged`, `landed`'),
    'a measure unit dropped': text.replace('Measure units: `points`, `tokens`', 'Measure units: `points`'),
    'a question kind dropped': text.replace(', `hold`, `unknown`.', ', `hold`.'),
    'a spend cause added': text.replace('Spend causes: `change-at-hold`', 'Spend causes: `change-at-hold`, `idle`'),
    'the noteMax counting sentence removed': text.replace('counted in UTF-16 code units', 'counted in characters'),
    'the add-only sentence removed': text.replace('are add-only: a new code is a contract change that needs a release note.', 'may change freely.'),
    'screenTouched removed from the checkpoint paragraph': text.replace('`screenTouched` is `null` or the pull request', '`screenOnly` is `null` or the pull request'),
    'noteMax removed from the question row': text.split('\n')
      .map((l) => (l.startsWith('| `question` |') ? l.replace(', `noteMax`', '') : l)).join('\n'),
    'effect removed from the question answer row': text.split('\n')
      .map((l) => (l.startsWith('| `question answer` |') ? l.replace(', `effect`', '') : l)).join('\n'),
    'the kind count changed': text.replace(`are a closed set of ${COUNT_WORDS[S.EVENT_KINDS.length]} kinds`, 'are a closed set of nine kinds'),
    'the machine rule removed': text.replace('`repo` and `item` are both null for an event about the machine', 'x'),
    'reserve removed from the allowance row': text.split('\n')
      .map((l) => (l.startsWith('| `allowance` |') ? l.replace('`reserve`', '') : l)).join('\n'),
    'starts-on removed from the project card ci row': text.split('\n')
      .map((l) => (l.startsWith('| `project card ci` |') ? l.replace(', `starts-on`', '') : l)).join('\n'),
    'cacheRead removed from the token kinds': text.replace('`cacheWrite`, `cacheRead`\n', '`cacheWrite`\n'),
    'a github identity source added': text.replace('GitHub identity sources: `hub`', 'GitHub identity sources: `hub`, `keychain`'),
    'checks dropped from the engine permissions': text.replace(', `checks: read`', ''),
    'a report state dropped': text.replace(', `refused`\n', '\n'),
    'a report machine added': text.replace('`enrolled`, `no-hub-token`', '`enrolled`, `no-hub-token`, `retired`'),
    'metadata made write': text.replace('`metadata: read`', '`metadata: write`'),
    'the filed state removed': text.replace(', `filed #N`', ''),
    'the optional-conventions sentence removed': text.replace('conventions list is optional', 'conventions list is required'),
    'tests.install made required': text.replace('`tests.install` is optional', '`tests.install` is required'),
    'the about paragraph\'s reading key removed': text.split('\n').filter((l) => !l.startsWith('- `reading`:')).join('\n'),
    'the install moved after the test command': text.replace('runs it before `tests.affected`', 'runs it after `tests.affected`'),
  };
  for (const [name, mutated] of Object.entries(mutations)) {
    assert.notStrictEqual(mutated, text, `${name}: the mutation changed the text`);
    assert.throws(() => { assertDocMatchesCode(mutated); assertKnowsAndAbout(mutated); }, assert.AssertionError, `${name} must fail the pin`);
  }
});

test("the document's tests.install refusal is the setup wait admit.js gives", () => {
  const said = 'tests.install may hold only letters, digits and ._/:=-, in words one space apart';
  assert.ok(section(docText(), 'Required fields').join('\n').includes(`"${said}"`), 'the document quotes the refusal');
  assert.ok(readText(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'admit.js')).includes(`setup('${said}')`), 'admit.js gives that refusal');
});

test('the pin reads a CRLF copy of the document', () => {
  assert.doesNotThrow(() => assertDocMatchesCode(docText().replace(/\n/g, '\r\n')));
});

test('AC7.1: plugin-structure names the new directories and npm test finds the new tests', () => {
  const structure = readText(path.join(ROOT, 'docs', 'plugin-structure.md'));
  assert.ok(structure.includes('plugin/engine/'));
  assert.ok(structure.includes('plugin/bin/lib/engine/'));
  const found = listTestFiles(ROOT, ['tests']).map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
  for (const f of ['process-fit', 'shapes', 'engine-files-doc']) {
    assert.ok(found.includes(`tests/bin-lib/engine/${f}.test.js`), `${f}.test.js is discovered`);
  }
});

test('AC18.2 and AC19.4: the doc names deputy in Decided by, not-sure in Stand-in reasons, and the deputy fields, keys and markers', () => {
  const text = docText();
  const paragraph = (name, needle) => {
    const p = section(text, name).join('\n').split(/\n\n/).find((x) => x.includes(needle));
    assert.ok(p, needle);
    return p;
  };
  const deputy = paragraph('Event kinds', 'A `decided` event by the deputy');
  for (const w of ['`hold`', '`why`', '`quoted`', '`points`', '`failing`', 'engine-deputy', 'engine-notice deputy rule']) assert.ok(deputy.includes(w), w);
  const checkpoint = paragraph('Required fields', '`deputyCall` is');
  for (const w of ['`deputyCall`', '`deputyAnswered`', 'engine-deputy']) assert.ok(checkpoint.includes(w), w);
  assert.ok(text.includes('plugin/engine/deputy.md'));
});

test('#6956 AC18.1: the doc names deputy-drafts, the draft, day, draftUse, draftOutcome, the draft marker, the level line and the new checkpoint keys', () => {
  const text = docText();
  assert.ok(section(text, 'Event kinds').join('\n').includes('- `deputy-drafts`, added by'));
  const deputy = section(text, 'Event kinds').join('\n').split(/\n\n/).find((x) => x.includes('A `decided` event by the deputy'));
  for (const w of ['`drafted`', '`draft`', '`day`', '`draftUse`', '`draftOutcome`', 'engine-deputy-draft']) assert.ok(deputy.includes(w), w);
  assert.ok(text.includes('| `/set deputy drafts rule {n}` | `deputy` |'));
  const checkpoint = section(text, 'Required fields').join('\n').split(/\n\n/).find((x) => x.includes('`deputyCall` is'));
  for (const w of ['`deputyDrafted`', '`draftSent`', '`drafted`']) assert.ok(checkpoint.includes(w), w);
  // `day` is deputyCall's: its shape lists `day?`, and the sentence about it names `deputyCall.day`.
  assert.ok(/`deputyCall` is `null` or[^]*?, day\?\}/.test(checkpoint), 'deputyCall shape lists day?');
  assert.ok(checkpoint.includes('`deputyCall.day`, when present, is the `{date, used, limit}`'), 'deputyCall.day sentence');
});

test('AC14.2: the doc names branchState, conflictFiles, behindVisits and the six states', () => {
  const doc = docText();
  for (const name of ['branchState', 'conflictFiles', 'behindVisits']) assert.ok(doc.includes(name), name);
  for (const state of S.BRANCH_STATES) assert.ok(doc.includes('`' + state + '`'), 'state ' + state);
  const causes = new Set(Object.values(S.BRANCH_CAUSES).flat());
  for (const cause of causes) assert.ok(doc.includes('`' + cause + '`'), 'cause ' + cause);
  assert.ok(doc.includes('writes no event of its own and never a `decided` one'), 'the act writes no decided event');
  assert.ok(doc.includes('has `repo`, `item`, `station`, `step` and `at` and no `by`'), 'the visit event has no by');
});

test('the given-back marker contract is documented (#7017)', () => {
  const doc = docText();
  const { GIVEN_BACK_NEEDS } = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'shapes'));
  const marker = '<!-- engine-given-back {repository name}#{n} {need} -->';
  assert.ok(doc.includes(marker), 'the marker literal');
  const para = doc.split(/\r?\n/).find((l) => l.includes(marker));
  for (const need of GIVEN_BACK_NEEDS) assert.ok(para.includes('`' + need + '`'), 'need ' + need + ' in the marker paragraph');
  assert.ok(para.includes('Only `giveBack` writes it, and only where the setting line is on'), 'who writes it');
  assert.ok(para.includes('mark 6 and `engine status` read it whatever the setting line says'), 'who reads it');
  for (const key of ['reason', 'where', 'need', 'words', 'built', 'points', 'commented', 'closed', 'claimRunId']) assert.ok(para.includes('`' + key + '`'), 'ending field ' + key);
  assert.ok(para.includes('a checkpoint `ending` with `reason` `given-back`'), 'the ending reason');
  assert.ok(para.includes('additive key `branchRemoved`'), 'branchRemoved');
});

test('#7016: the doc names the Needs line, the sent-back note, the limit-note kind and the limits table', () => {
  const text = docText();
  assert.ok(text.includes('Needs:'), 'the Needs line');
  for (const word of S.NEEDS_WORDS) assert.ok(text.includes('`' + word + '`'), 'need word ' + word);
  assert.ok(text.includes('plugin/engine/limits.json'), 'the limits table path');
  assert.ok(text.includes('plugin/engine/briefs/needs.md'), 'the Needs brief fragment');
  assert.ok(text.includes('plugin/engine/examples/handoff-card-needs.txt'), 'the second card example');
  const sentBackRow = tableRows(text, 'Event kinds').find((row) => strip(row[0]) === 'sent-back');
  assert.ok(sentBackRow && /optional: note\b/.test(sentBackRow[1]), 'the sent-back table row names the optional note');
  assert.ok(text.includes('A `sent-back` event may carry `note`'), 'the sent-back paragraph');
  assert.ok(text.includes('`limit-note`'), 'the limit-note material kind');
  assert.ok(text.includes('The builder says, not checked:'), 'the Needs: other hold text');
});

test('#7006: the paths table has a baseline-medium.json row and the shapes bullet names its fields', () => {
  const row = tableRows(docText(), 'Paths').find((cells) => cells[0] === '`plugin/engine/baseline-medium.json`');
  assert.ok(row, 'a Paths row for plugin/engine/baseline-medium.json');
  const rest = row.slice(1).join(' | ');
  assert.ok(rest.includes('tools/engine-baseline.js --size medium'), 'names the tool');
  assert.ok(rest.includes('engine report'), 'names the reader');
  const shapes = section(docText(), 'Where the shapes live').join('\n');
  assert.ok(shapes.includes('validateCommittedBaseline'));
  const committed = shapes.slice(shapes.indexOf('committedBaseline'));
  assert.ok(committed.includes('`size:medium`'), 'the size value');
  for (const k of ['v', 'size', 'median', 'count', 'date', 'rule', 'weights', 'thin', 'records', 'skipped']) {
    assert.ok(committed.includes('`' + k + '`'), 'field ' + k);
  }
});

test('the shapes.js bullet spells the Needs words as NEEDS_WORDS does', () => {
  const bullet = section(docText(), 'Where the shapes live').find((l) => l.includes('`NEEDS_WORDS`'));
  assert.ok(bullet, 'the section has a NEEDS_WORDS bullet');
  const list = bullet.match(/`Needs:` list \(([^)]*)\)/);
  assert.ok(list, 'the bullet lists the words in parentheses after "`Needs:` list"');
  assert.deepStrictEqual(ticked(list[1]), [...S.NEEDS_WORDS], 'Needs words');
});

test("the medium route's events section names the plan station's and build's steps and the two fields", () => {
  const body = section(docText(), "The medium route's events").join('\n');
  for (const w of ['`plan.write`', '`plan.check`', '`plan.split`', '`build.task`', '`task`', '`tasks`']) assert.ok(body.includes(w), w);
});

test('#7027: the Paths table has a closed-orders.json row naming its shape, its cap, its writer and engine status', () => {
  const row = tableRows(docText(), 'Paths').find((cells) => cells[0] === '`closed-orders.json`');
  assert.ok(row, 'a Paths row for closed-orders.json');
  const rest = row.slice(1).join(' | ');
  for (const k of ['`{v: 1, orders}`', '`repo`', '`number`', '`parts`', '`closedAt`', `at most ${require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'order-close')).KEEP_PER_REPO}`, 'order-close.js', 'engine status']) assert.ok(rest.includes(k), k);
  assert.strictEqual(require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'order-close')).CLOSED_ORDERS_FILE, 'closed-orders.json');
});

test('#7019: the doc names the label edit-left and its door verdict, the decided field editsLeft and the checkpoint key editLeft with its steps', () => {
  const CP = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'checkpoint'));
  const text = docText();
  const kinds = section(text, 'Event kinds').join('\n');
  for (const s of ['`editsLeft` (#7019)', 'the engine puts its own label `edit-left` on the issue', 'reason `edit-left`, whatever the setting line says']) assert.ok(kinds.includes(s), s);
  const fields = section(text, 'Required fields').join('\n');
  assert.ok(fields.includes('`editLeft` is `null` or `{edits, step}` (#7019)'), 'the editLeft sentence');
  assert.ok(fields.includes('`branchVisit`, `editLeft`, `askedEdits`. `base` is'), 'askedEdits in the additive keys');
  assert.ok(fields.includes('`askedEdits` is `null` or a list of strings (#7019)'), 'the askedEdits sentence');
  for (const step of CP.EDIT_LEFT_STEPS) assert.ok(fields.includes('`' + step + '`'), step);
  assert.ok(section(text, 'Versions and change').join('\n').includes('`edit-left` (#7019) is the newest'), 'the add-only note (Task 2)');
});
