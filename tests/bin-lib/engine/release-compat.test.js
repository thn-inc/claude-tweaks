'use strict';
// Release compatibility (#6382): a copy from an older release still validates against a newer validator. The frozen
// release-1 examples still validate, no required list gained a field, no known field changed type, and no event kind
// is removed. The other direction is not checked: a validator copied from an older release rejects a newer file
// that uses a new set value or drops a field it requires, so a release that does either says so in its release note.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const S = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'shapes'));
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));

const RELEASE_1 = path.join(ROOT, 'tests', 'fixtures', 'engine', 'release-1');

// The same table as AC1.1 in shapes.test.js, shared: example file -> its validator.
const { EXAMPLE_TABLE } = require('./example-table');

// Release 1's required lists, frozen as literals. A current list may only lose fields, never gain one.
const REQUIRED_1 = {
  EVENT_REQUIRED: ['v', 'key', 'at', 'repo', 'item', 'order', 'account', 'kind'],
  WORKER_REQUIRED: ['model', 'effort', 'turns', 'firstTurn', 'tokens'],
  FINISHED_WORKER_REQUIRED: ['rewritten'],
  READINGS_REQUIRED: ['instruction', 'sensitive', 'asked'],
  CHECKPOINT_REQUIRED: [
    'v', 'item', 'process', 'route', 'card', 'branch', 'models', 'commit', 'pushed', 'last', 'roundTrips', 'restarts',
    'worker', 'pr', 'at',
  ],
  LAST_REQUIRED: ['station', 'step', 'try'],
  FINDINGS_REQUIRED: ['v', 'readings', 'findings'],
  FINDING_REQUIRED: ['id', 'inside', 'ship', 'where', 'text', 'state'],
  WEIGHTS_REQUIRED: ['v', 'measured', 'unit'],
  MODEL_WEIGHT_REQUIRED: ['input', 'output', 'cacheWrite', 'cacheRead'],
  ALLOWANCE_REQUIRED: ['v', 'account', 'weeklyLeft', 'fiveHourLeft', 'reserve', 'readAt'],
  RESERVE_REQUIRED: ['weekly', 'fiveHour'],
  PROJECT_CARD_REQUIRED: ['card', 'engine', 'merge-grants-from', 'tests', 'ci', 'guarded', 'screens'],
  PROCESS_REQUIRED: ['process', 'version', 'routes', 'roundTrips', 'waitingForYou', 'worker', 'stations', 'handoffCard', 'fit'],
  WORKER_STEP_REQUIRED: ['brief', 'tier', 'tools', 'turns', 'context', 'tries', 'due'],
  CONVENTION_REQUIRED: ['paths', 'read'],
};
const EVENT_KIND_REQUIRED_1 = {
  planned: ['process', 'route', 'stations', 'card', 'models', 'mode'],
  started: ['station', 'step', 'try', 'due'],
  finished: ['station', 'step', 'try', 'outcome'],
  'sent-back': ['to', 'reason'],
  interrupted: [],
  waiting: ['reason'],
  decided: ['decision', 'by'],
  held: ['text'],
  stopped: [],
  refused: ['reason'],
  paused: ['by', 'text'],
  resumed: ['by', 'text'],
};
const PROJECT_CARD_SECTIONS_1 = { tests: ['affected', 'full'], ci: ['workflow', 'job', 'starts-on'] };
// Release 1 is the first release and has not shipped, so the three later kinds are part of it.
const EVENT_KINDS_1 = [
  'planned', 'started', 'finished', 'sent-back', 'interrupted', 'waiting', 'held', 'decided', 'stopped',
  'refused', 'paused', 'resumed',
];
// Release 1's closed value sets, frozen as literals. A current set may gain a value, never lose one.
const VALUE_SETS_1 = {
  FINDING_STATES: ['listed', 'open', 'fixed'],
  CARD_STATUSES: ['done', 'partial', 'gap'],
  ENGINE_VALUES: ['on', 'off'],
  TOKEN_KINDS: ['input', 'output', 'cacheWrite', 'cacheRead'],
  REFUSED_REASONS: [
    'body-too-long', 'screen-path', 'blocked', 'part-of-an-order', 'conventions-too-long', 'claimed', 'not-small',
    'not-ready', 'not-granted',
  ],
  WAITING_REASONS: ['tokens', 'no-allowance', 'questions', 'setup'],
  PAUSE_BY: ['maintainer', 'engine'],
  PAUSE_REASONS: ['silence', 'restart'],
};

// Release 1's FIELD_TYPES, frozen as literals. Types never change; new fields may be added.
const FIELD_TYPES_1 = {
  event: {
    v: ['integer'], key: ['string'], at: ['string'], repo: ['null', 'string'], item: ['null', 'integer'],
    order: ['null', 'integer'], account: ['string'], kind: ['string'], station: ['string'],
    step: ['string'], try: ['integer'], due: ['string'], outcome: ['string'], ms: ['integer'],
    to: ['string'], reason: ['string'], text: ['string'], decision: ['string'], by: ['string'],
    process: ['string'], route: ['string'], stations: ['array'], card: ['string'], models: ['object'],
    mode: ['string'], worker: ['object'], readings: ['object'],
  },
  checkpoint: {
    v: ['integer'], item: ['string'], process: ['string'], route: ['string'], card: ['string'],
    branch: ['string'], commit: ['string'], at: ['string'], models: ['object'], pushed: ['boolean'],
    last: ['object'], roundTrips: ['integer'], restarts: ['object'], worker: ['null', 'object'],
    pr: ['null', 'integer'],
  },
  worker: {
    model: ['string'], effort: ['string'], turns: ['integer'], firstTurn: ['integer'], rewritten: ['integer'],
    tokens: ['object'],
  },
  findings: { v: ['integer'], readings: ['object'], findings: ['array'] },
  weights: { v: ['integer'], measured: ['string'], unit: ['string'] },
  allowance: {
    v: ['integer'], account: ['string'], weeklyLeft: ['number'], fiveHourLeft: ['number'],
    reserve: ['object'], readAt: ['string'],
  },
  projectCard: {
    card: ['integer'], engine: ['string'], 'merge-grants-from': ['string'], tests: ['object'], ci: ['object'],
    guarded: ['array'], conventions: ['array'], screens: ['array'],
  },
};

// Each name's current list is a subset of its release-1 snapshot: a new field is never required.
function assertListsOnlyShrink(current, snapshot) {
  for (const [name, old] of Object.entries(snapshot)) {
    assert.ok(Array.isArray(current[name]), `${name} is still exported`);
    for (const field of current[name]) assert.ok(old.includes(field), `${name} gained required field ${field}`);
  }
}

// Every release-1 field is in the current FIELD_TYPES with the same types.
function assertTypesUnchanged(current, snapshot) {
  for (const [shape, fields] of Object.entries(snapshot)) {
    assert.ok(current[shape], `FIELD_TYPES.${shape} still exists`);
    for (const [field, types] of Object.entries(fields)) {
      assert.deepStrictEqual(current[shape][field], types, `FIELD_TYPES.${shape}.${field} changed`);
    }
  }
}

// Every release-1 event kind is still in the current list.
function assertKindsKept(kinds, kinds1) {
  for (const kind of kinds1) assert.ok(kinds.includes(kind), `a release-1 event kind was removed: ${kind}`);
}

// Every release-1 value is still in the current set: a closed set may grow, never shrink.
function assertValueSetsKept(current, snapshot) {
  for (const [name, old] of Object.entries(snapshot)) {
    assert.ok(Array.isArray(current[name]), `${name} is still exported`);
    for (const value of old) assert.ok(current[name].includes(value), `${name} lost value ${value}`);
  }
}

const visibleFiles = (dir) => fs.readdirSync(dir).filter((f) => !f.startsWith('.')).sort();

// Examples added after release 1 have no frozen copy: release 1 has shipped, so nothing is copied into release-1/.
// The release that adds release-2/ freezes them and empties this list.
const AFTER_RELEASE_1 = ['github-identity.json', 'github-token.json', 'github-token-report.json', 'repositories.json', 'handoff-card-needs.txt'];

// Every release-1 file has a table row, and every table row is frozen in release 1 or named in `after`.
function assertReleaseFilesCovered(releaseFiles, tableFiles, after) {
  for (const f of releaseFiles) assert.ok(tableFiles.includes(f), `release-1 file ${f} has no validator in the example table`);
  for (const f of after) assert.ok(tableFiles.includes(f), `AFTER_RELEASE_1 lists ${f}, which is not in the example table`);
  for (const f of tableFiles) {
    if (releaseFiles.includes(f)) {
      assert.ok(!after.includes(f), `${f} is frozen in release 1 and also listed in AFTER_RELEASE_1`);
    } else {
      assert.ok(after.includes(f), `example ${f} has no frozen copy: list it in AFTER_RELEASE_1 until a release freezes it`);
    }
  }
}

test('every release-1 example still validates against the current validators', () => {
  const frozen = visibleFiles(RELEASE_1).filter((f) => f !== 'README.md');
  assertReleaseFilesCovered(frozen, EXAMPLE_TABLE.map(([file]) => file), AFTER_RELEASE_1);
  for (const [file, validate] of EXAMPLE_TABLE.filter(([f]) => frozen.includes(f))) {
    assert.deepStrictEqual(validate(readText(path.join(RELEASE_1, file))), { ok: true, errors: [] }, file);
  }
});

test('no required list gained a field since release 1', () => {
  assertListsOnlyShrink(S, REQUIRED_1);
  assertListsOnlyShrink(S.EVENT_KIND_REQUIRED, EVENT_KIND_REQUIRED_1);
  assertListsOnlyShrink(S.PROJECT_CARD_SECTIONS, PROJECT_CARD_SECTIONS_1);
});

test('AC4.1: every release-1 kind is still in EVENT_KINDS', () => {
  assertKindsKept(S.EVENT_KINDS, EVENT_KINDS_1);
});

test('no known field changed type since release 1', () => {
  assertTypesUnchanged(S.FIELD_TYPES, FIELD_TYPES_1);
});

test('no closed value set lost a value since release 1', () => {
  assertValueSetsKept(S, VALUE_SETS_1);
});

test('the compatibility pins go red on a gained field, a changed type and a removed shape', () => {
  assert.throws(() => assertListsOnlyShrink({ ...S, EVENT_REQUIRED: [...S.EVENT_REQUIRED, 'extra'] }, REQUIRED_1), /gained required field extra/);
  assert.throws(() => assertListsOnlyShrink({ ...S, WORKER_STEP_REQUIRED: undefined }, REQUIRED_1), /still exported/);
  assert.throws(() => assertListsOnlyShrink(
    { ...S.EVENT_KIND_REQUIRED, held: ['text', 'more'] }, EVENT_KIND_REQUIRED_1,
  ), /gained required field more/);
  assert.throws(() => assertTypesUnchanged({ ...S.FIELD_TYPES, event: { ...S.FIELD_TYPES.event, item: ['string'] } }, FIELD_TYPES_1), /item changed/);
  assert.throws(() => assertTypesUnchanged({ ...S.FIELD_TYPES, worker: undefined }, FIELD_TYPES_1), /worker still exists/);
  assert.throws(() => assertValueSetsKept({ ...S, PAUSE_BY: ['maintainer'] }, VALUE_SETS_1), /PAUSE_BY lost value engine/);
  assert.throws(() => assertValueSetsKept({ ...S, TOKEN_KINDS: undefined }, VALUE_SETS_1), /TOKEN_KINDS is still exported/);
  assert.throws(() => assertKindsKept(S.EVENT_KINDS.filter((k) => k !== 'resumed'), EVENT_KINDS_1), /a release-1 event kind was removed/);
  const rel = ['a.json', 'b.json'];
  assert.throws(() => assertReleaseFilesCovered(rel, ['a.json', 'b.json', 'c.json'], []), /example c\.json has no frozen copy/);
  assert.throws(() => assertReleaseFilesCovered(rel, ['a.json'], []), /release-1 file b\.json has no validator/);
  assert.throws(() => assertReleaseFilesCovered(rel, ['a.json', 'b.json'], ['b.json']), /b\.json is frozen in release 1 and also listed/);
  assert.throws(() => assertReleaseFilesCovered(rel, ['a.json', 'b.json'], ['c.json']), /AFTER_RELEASE_1 lists c\.json, which is not in the example table/);
  assert.doesNotThrow(() => assertReleaseFilesCovered(rel, ['a.json', 'b.json', 'c.json'], ['c.json']));
});
