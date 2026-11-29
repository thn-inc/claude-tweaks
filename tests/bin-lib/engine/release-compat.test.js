'use strict';
// Release compatibility (#6382): a reader of release N reads every later release. The frozen release-1 examples
// still validate, no required list gained a field, no known field changed type, and the event kinds are unchanged.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const S = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'shapes'));
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));

const RELEASE_1 = path.join(ROOT, 'tests', 'fixtures', 'engine', 'release-1');

// The same table as AC1.1 in shapes.test.js: example file -> its validator.
const EXAMPLE_TABLE = [
  ['allowance.json', (t) => S.validateAllowance(JSON.parse(t))],
  ['checkpoint.json', (t) => S.validateCheckpoint(JSON.parse(t))],
  ['events.jsonl', (t) => {
    const errors = S.parseEventLines(t).flatMap((p) => (p.error ? [p.error] : S.validateEvent(p.event).errors));
    return { ok: errors.length === 0, errors };
  }],
  ['findings.json', (t) => S.validateFindings(JSON.parse(t))],
  ['handoff-card.txt', (t) => S.validateHandoffCard(t)],
  ['project-card.yml', (t) => S.validateProjectCard(S.parseProjectCard(t))],
  ['weights.json', (t) => S.validateWeights(JSON.parse(t))],
];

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
};
const PROJECT_CARD_SECTIONS_1 = { tests: ['affected', 'full'], ci: ['workflow', 'job', 'starts-on'] };
const EVENT_KINDS_1 = ['planned', 'started', 'finished', 'sent-back', 'interrupted', 'waiting', 'held', 'decided', 'stopped'];

// Release 1's FIELD_TYPES, frozen as literals. Types never change; new fields may be added.
const FIELD_TYPES_1 = {
  event: {
    v: ['integer'], key: ['string'], at: ['string'], repo: ['string'], item: ['integer'],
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

const visibleFiles = (dir) => fs.readdirSync(dir).filter((f) => !f.startsWith('.')).sort();

test('every release-1 example still validates against the current validators', () => {
  assert.deepStrictEqual(
    visibleFiles(RELEASE_1).filter((f) => f !== 'README.md'),
    EXAMPLE_TABLE.map(([file]) => file).sort(),
  );
  for (const [file, validate] of EXAMPLE_TABLE) {
    assert.deepStrictEqual(validate(readText(path.join(RELEASE_1, file))), { ok: true, errors: [] }, file);
  }
});

test('no required list gained a field since release 1', () => {
  assertListsOnlyShrink(S, REQUIRED_1);
  assertListsOnlyShrink(S.EVENT_KIND_REQUIRED, EVENT_KIND_REQUIRED_1);
  assertListsOnlyShrink(S.PROJECT_CARD_SECTIONS, PROJECT_CARD_SECTIONS_1);
  assert.deepStrictEqual([...S.EVENT_KINDS].sort(), [...EVENT_KINDS_1].sort(), 'the closed set of kinds is unchanged');
});

test('no known field changed type since release 1', () => {
  assertTypesUnchanged(S.FIELD_TYPES, FIELD_TYPES_1);
});

test('the compatibility pins go red on a gained field, a changed type and a removed shape', () => {
  assert.throws(() => assertListsOnlyShrink({ ...S, EVENT_REQUIRED: [...S.EVENT_REQUIRED, 'extra'] }, REQUIRED_1), /gained required field extra/);
  assert.throws(() => assertListsOnlyShrink({ ...S, WORKER_STEP_REQUIRED: undefined }, REQUIRED_1), /still exported/);
  assert.throws(() => assertListsOnlyShrink(
    { ...S.EVENT_KIND_REQUIRED, held: ['text', 'more'] }, EVENT_KIND_REQUIRED_1,
  ), /gained required field more/);
  assert.throws(() => assertTypesUnchanged({ ...S.FIELD_TYPES, event: { ...S.FIELD_TYPES.event, item: ['string'] } }, FIELD_TYPES_1), /item changed/);
  assert.throws(() => assertTypesUnchanged({ ...S.FIELD_TYPES, worker: undefined }, FIELD_TYPES_1), /worker still exists/);
});
