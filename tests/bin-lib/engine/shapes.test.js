'use strict';
// The engine's file shapes (#6382): event lines and the checkpoint (AC1.1, AC3, AC4.1).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const {
  EXAMPLES_DIR, VERSIONS, EVENT_KINDS, EVENT_REQUIRED, EVENT_KIND_REQUIRED, CHECKPOINT_REQUIRED, FIELD_TYPES, typeErrors,
  LINE_ORDER_BY, LINE_PRIORITIES, REFUSED_REASONS, WAITING_REASONS, PAUSE_BY, PAUSE_REASONS, HELD_REASONS, SENT_BACK_REASONS,
  validateEvent, validateCheckpoint, parseEventLines,
  CARD_LABELS, CARD_STATUSES, FINDING_STATES, FINDINGS_REQUIRED, FINDING_REQUIRED, WEIGHTS_REQUIRED, MODEL_WEIGHT_REQUIRED,
  WEIGHT_MODELS, ALLOWANCE_REQUIRED, RESERVE_REQUIRED, PROJECT_CARD_REQUIRED,
  validateGithubIdentity, validateRepositories, isIsoTime,
  ENGINE_PERMISSIONS, TOKEN_FILE_REQUIRED, validateGithubToken, permissionsBeyond, permissionsMissing,
  validateGithubTokenReport, SETTING_NAMES, BRANCH_STATES, BRANCH_CAUSES, BEHIND_STATES, aboutErrors, ABOUT_KEYS, ABOUT_CARD_KEYS,
  validateHandoffCard, cardOpenReading, cardNeed, validateFindings, validateWeights, validateAllowance, parseProjectCard, validateProjectCard, validatePlan, PLAN_TITLE_MAX,
} = require(path.join(LIB, 'engine', 'shapes'));

const { readText } = require(path.join(__dirname, '..', '..', 'helpers', 'read-skill'));

const copy = (value) => JSON.parse(JSON.stringify(value));
const eventsText = fs.readFileSync(path.join(EXAMPLES_DIR, 'events.jsonl'), 'utf8');
const EVENTS = parseEventLines(eventsText).map((e) => e.event);
const CHECKPOINT = JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, 'checkpoint.json'), 'utf8'));
const readExample = (file) => readText(path.join(EXAMPLES_DIR, file));
const CARD_TEXT = readExample('handoff-card.txt');
const FINDINGS = JSON.parse(readExample('findings.json'));
const WEIGHTS = JSON.parse(readExample('weights.json'));
const ALLOWANCE = JSON.parse(readExample('allowance.json'));
const IDENTITY = JSON.parse(readExample('github-identity.json'));
const TOKEN = JSON.parse(readExample('github-token.json'));
const REPORT = JSON.parse(readExample('github-token-report.json'));
const entry = (slug) => REPORT.repos[slug];
const PROJECT_CARD_TEXT = readExample('project-card.yml');
const PROJECT_CARD = parseProjectCard(PROJECT_CARD_TEXT);
const crlf = (text) => text.replace(/\n/g, '\r\n');
// The example card padded (on its Open line) to exactly n characters.
const cardOfLength = (n) => {
  const pad = n - CARD_TEXT.length + 'nothing.'.length;
  return CARD_TEXT.replace('nothing.', 'x'.repeat(pad));
};
const lineOf = (kind, station, step) => EVENTS.find((e) => e.kind === kind && (!station || (e.station === station && e.step === step)));

test('the nine medium-route lines for 7010 are present, in order', () => {
  const got = EVENTS.filter((e) => e.item === 7010).map((e) => [e.kind, e.station, e.step, e.task ? `${e.task.n}/${e.task.of}` : null, e.tasks ?? null]);
  assert.deepStrictEqual(got, [
    ['planned', 'schedule', 'admit', null, null], ['started', 'plan', 'write', null, null], ['finished', 'plan', 'write', null, 4],
    ['finished', 'plan', 'check', null, null], ['started', 'plan', 'split', null, null], ['finished', 'plan', 'split', null, 5],
    ['started', 'build', 'task', '2/5', null], ['finished', 'build', 'task', '2/5', null], ['sent-back', 'test', 'affected', '3/5', null],
  ]);
});

test('each 7010 line validates with task and tasks deleted', () => {
  const rows = EVENTS.filter((x) => x.item === 7010);
  assert.strictEqual(rows.length, 9);
  for (const e of rows) {
    const copy = { ...e };
    delete copy.task;
    delete copy.tasks;
    assert.deepStrictEqual(validateEvent(copy), { ok: true, errors: [] }, `${e.kind} ${e.station}.${e.step}`);
  }
});

test('AC1.1: every event line in the example validates', () => {
  const parsed = parseEventLines(eventsText);
  assert.strictEqual(parsed.length, 48);
  for (const p of parsed) {
    assert.strictEqual(p.error, undefined, `line ${p.line}`);
    assert.deepStrictEqual(validateEvent(p.event), { ok: true, errors: [] }, `line ${p.line}`);
  }
  assert.deepStrictEqual([...new Set(EVENTS.map((e) => e.kind))].sort(), [...EVENT_KINDS].sort());
  assert.strictEqual(EVENTS.filter((e) => e.kind === 'finished' && e.step === 'read').length, 1);
});

const WAITING_BEFORE = EVENTS.filter((e) => e.kind === 'waiting' && !('cause' in e));
test('AC7.1: a waiting event may carry cause credential and an agent state, and agent needs cause', () => {
  const base = WAITING_BEFORE[0];
  assert.deepStrictEqual(validateEvent({ ...copy(base), cause: 'credential', agent: 'hub-unreachable' }), { ok: true, errors: [] });
  assert.strictEqual(validateEvent({ ...copy(base), cause: 'other' }).ok, false);
  assert.ok(validateEvent({ ...copy(base), agent: 'ok' }).errors.includes('agent is allowed only beside cause'));
  assert.strictEqual(validateEvent({ ...copy(base), cause: 'credential' }).ok, true);
  assert.strictEqual(validateEvent({ ...copy(base), cause: 'credential', agent: 'asleep' }).ok, false);
  assert.strictEqual(validateEvent({ ...copy(base), cause: 7 }).ok, false);
  assert.strictEqual(WAITING_BEFORE.length, 3);
  for (const e of WAITING_BEFORE) assert.deepStrictEqual(validateEvent(e), { ok: true, errors: [] });
  const added = EVENTS.filter((e) => e.kind === 'waiting' && 'cause' in e);
  assert.deepStrictEqual(added.map((e) => [e.cause, e.changed]), [['credential', undefined], ['base-failed', 'main'], ['base-failed', 'machine'], ['base-failed', 'cannot-tell'], ['base-failed', 'main']]);
  assert.strictEqual(added[0].agent, 'hub-unreachable');
  assert.strictEqual(EVENTS.filter((e) => e.kind === 'cleared').length, 1);
});
test('given-back event: kind, required fields and value checks', () => {
  const base = { v: 2, key: 'k1', at: '2026-12-14T09:10:00.000Z', repo: 'thn-inc/claude-tweaks', item: 5302, order: null, account: 'a1' };
  const ok = (over) => validateEvent({ ...base, kind: 'given-back', where: 'plan', need: 'network', points: 0.08, ...over }).ok;
  assert.ok(Q.EVENT_KINDS.includes('given-back'));
  assert.deepStrictEqual([...Q.NEEDS_WORDS], ['github', 'sandbox', 'protected', 'network', 'tool', 'remove', 'rename', 'other']);
  assert.deepStrictEqual(validateEvent({ ...base, kind: 'given-back', where: 'plan', need: 'network', points: 0.08 }), { ok: true, errors: [] });
  assert.strictEqual(ok({ where: 'build', need: 'large', points: 0 }), true);
  for (const over of [{ where: 'merge' }, { need: 'other' }, { need: 'nope' }, { points: -1 }, { points: undefined }, { where: undefined }, { need: undefined }]) {
    const e = { ...base, kind: 'given-back', where: 'plan', need: 'network', points: 0.08, ...over };
    for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
    assert.strictEqual(validateEvent(e).ok, false, JSON.stringify(over));
  }
  assert.strictEqual(EVENTS.filter((e) => e.kind === 'given-back').length, 1);
  assert.ok(Q.REFUSED_REASONS.includes('given-back'));
});
const baseFailed = (over = {}) => ({
  v: 2, key: 'k1', at: '2026-12-14T09:10:00.000Z', repo: 'thn-inc/claude-tweaks', item: null, order: null, account: 'a1',
  kind: 'waiting', reason: 'setup', cause: 'base-failed', changed: 'main', failure: 'tests',
  base: 'a'.repeat(40), lastPassed: 'b'.repeat(40), failingTests: 11, ...over,
});
const cleared = (over = {}) => ({
  v: 2, key: 'k2', at: '2026-12-14T10:40:00.000Z', repo: 'thn-inc/claude-tweaks', item: null, order: null, account: 'a1',
  kind: 'cleared', reason: 'setup', cause: 'base-failed', base: 'c'.repeat(40), ...over,
});
const okOfEvent = (e) => validateEvent(e).ok;
const BF_FIELDS = ['changed', 'failure', 'base', 'lastPassed', 'failingTests'];

test('a failing-base waiting event validates, and lastPassed is null exactly when changed is cannot-tell', () => {
  assert.deepStrictEqual(validateEvent(baseFailed()), { ok: true, errors: [] });
  assert.strictEqual(okOfEvent(baseFailed({ changed: 'cannot-tell', lastPassed: null })), true);
  assert.strictEqual(okOfEvent(baseFailed({ changed: 'cannot-tell' })), false);
  assert.strictEqual(okOfEvent(baseFailed({ changed: 'main', lastPassed: null })), false);
  assert.strictEqual(okOfEvent(baseFailed({ changed: 'machine', lastPassed: null })), false);
});
test('a failing-base waiting event refuses a missing field, a value outside its set and a bad type', () => {
  for (const field of BF_FIELDS) assert.strictEqual(okOfEvent(without(baseFailed(), field)), false, field);
  for (const over of [{ changed: 'other' }, { failure: 'other' }, { base: 'a0f99e6' }, { base: 'A'.repeat(40) }, { failingTests: -1 },
    { failingTests: 1.5 }, { failingTests: '11' }, { item: 5 }, { repo: null }]) {
    assert.strictEqual(okOfEvent(baseFailed(over)), false, JSON.stringify(over));
  }
});
test('the five failing-base fields are allowed only beside cause base-failed', () => {
  for (const field of BF_FIELDS) {
    for (const cause of ['credential', null]) {
      const e = { ...baseFailed(), ...(cause ? { cause } : {}) };
      if (!cause) delete e.cause;
      assert.ok(validateEvent(e).errors.includes(`${field} is allowed only beside cause base-failed`), `${field} beside ${cause}`);
    }
  }
});
test('a failing-base waiting event refuses cross-field contradictions', () => {
  assert.strictEqual(okOfEvent(baseFailed({ failure: 'install', failingTests: 3 })), false);
  assert.strictEqual(okOfEvent(baseFailed({ failure: 'tests', failingTests: 0 })), false);
  assert.strictEqual(okOfEvent(baseFailed({ changed: 'machine', lastPassed: 'a'.repeat(40) })), false);
  assert.strictEqual(okOfEvent(baseFailed({ failure: 'install', failingTests: 0 })), true);
});
test('with lastPassed set and changed missing, only the missing-field error shows', () => {
  assert.deepStrictEqual(validateEvent(without(baseFailed(), 'changed')).errors, ['base-failed waiting event requires changed']);
});
test('a failing-base waiting event with a reason other than setup is refused', () => {
  const tokens = validateEvent(baseFailed({ reason: 'tokens' }));
  assert.strictEqual(tokens.ok, false);
  assert.ok(tokens.errors.includes('base-failed waiting event requires reason setup'));
});
test('a failing-base waiting event refuses an agent', () => {
  const agent = validateEvent(baseFailed({ agent: 'ok' }));
  assert.strictEqual(agent.ok, false);
  assert.ok(agent.errors.includes('agent is allowed only beside cause credential'));
});
test('a failing-base waiting event with changed cannot-tell requires lastPassed to be present', () => {
  assert.deepStrictEqual(validateEvent(without(baseFailed({ changed: 'cannot-tell', lastPassed: null }), 'lastPassed')).errors, ['base-failed waiting event requires lastPassed']);
});
test('a malformed lastPassed is refused with the lastPassed error', () => {
  for (const lastPassed of ['A'.repeat(40), 'abc123', 'g'.repeat(40)]) {
    const r = validateEvent(baseFailed({ lastPassed }));
    assert.strictEqual(r.ok, false, lastPassed);
    assert.ok(r.errors.includes('lastPassed must be 40 lowercase hex characters'), lastPassed);
  }
});
test('a missing changed does not also report a lastPassed cross-check error', () => {
  const r = validateEvent(without(baseFailed({ lastPassed: null }), 'changed'));
  assert.ok(r.errors.includes('base-failed waiting event requires changed'));
  assert.ok(!r.errors.some((e) => e.includes('lastPassed')), r.errors.join('; '));
});
test('a cleared event ends a failing base', () => {
  assert.deepStrictEqual(validateEvent(cleared()), { ok: true, errors: [] });
  assert.strictEqual(okOfEvent(cleared({ text: 'main passes' })), true);
  for (const field of ['reason', 'cause', 'base']) assert.strictEqual(okOfEvent(without(cleared(), field)), false, field);
  for (const over of [{ reason: 'tokens' }, { cause: 'credential' }, { base: 'a0f99e6' }, { item: 5 }, { repo: null }]) {
    assert.strictEqual(okOfEvent(cleared(over)), false, JSON.stringify(over));
  }
  assert.strictEqual(okOfEvent(cleared({ changed: 'main' })), true, 'the five fields are not refused on cleared');
});
test('AC10.1: release-1\'s waiting lines validate with the two new vocabularies in place', () => {
  const frozen = parseEventLines(readText(path.join(__dirname, '..', '..', 'fixtures', 'engine', 'release-1', 'events.jsonl'))).map((p) => p.event).filter((e) => e.kind === 'waiting');
  assert.ok(frozen.length > 0);
  for (const e of frozen) assert.deepStrictEqual(validateEvent(e), { ok: true, errors: [] });
});

test('AC1.1: the example checkpoint validates', () => {
  assert.deepStrictEqual(validateCheckpoint(CHECKPOINT), { ok: true, errors: [] });
});

// A frozen copy of the validator as it was before the Needs line, so a release-1 reader still accepts the new card.
// Only the labelled-line acceptance is pinned: the length check and the CARD_STATUSES error text are left out on purpose.
function validateHandoffCardBefore(text) {
  const labels = ['Item:', 'Did:', 'Changed:', 'Decided:', 'For the next step:', 'Open:', 'STATUS:'];
  const norm = text.replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  const errors = [];
  const first = /^CARD (\d+)$/.exec(lines[0]);
  if (!first) errors.push('first line must be "CARD {n}"');
  else if (!(Number(first[1]) >= 1)) errors.push('version');
  let last = -1;
  for (const label of labels) {
    const at = [];
    lines.forEach((l, i) => { if (l.startsWith(label)) at.push(i); });
    if (at.length === 0) { errors.push(label + ' is required'); continue; }
    if (at.length > 1) errors.push(label + ' appears more than once');
    if (at[0] < last) errors.push(label + ' is out of order');
    else last = at[0];
    if (label === 'STATUS:' && !['done', 'partial', 'gap'].includes(lines[at[0]].slice(label.length).trim())) errors.push('STATUS');
  }
  return errors;
}

const NEEDS_CARD_TEXT = readExample('handoff-card-needs.txt');
const WITH_NEEDS = (line) => CARD_TEXT.replace('STATUS: done', line + '\nSTATUS: done');

test('a card may carry one Needs line between Open: and STATUS:', () => {
  assert.strictEqual(validateHandoffCard(WITH_NEEDS('Needs: other needs jq')).ok, true);
  assert.strictEqual(validateHandoffCard(WITH_NEEDS('Needs: git x')).ok, false);
  assert.strictEqual(validateHandoffCard(WITH_NEEDS('Needs: other a\nNeeds: other b')).ok, false);
  assert.strictEqual(validateHandoffCard(CARD_TEXT.replace('Open:', 'Needs: other jq\nOpen:')).ok, false);
  assert.strictEqual(validateHandoffCard(CARD_TEXT + 'Needs: other jq\n').ok, false);
  assert.strictEqual(validateHandoffCard(WITH_NEEDS('Needs: other needs jq').replace(/\n/g, '\r\n')).ok, true);
  assert.strictEqual(validateHandoffCard(WITH_NEEDS('Needs: github mark #1')).ok, false);
});

test('cardOpenReading ends the Open section at a Needs line', () => {
  assert.deepStrictEqual(cardOpenReading(['Open: q?', 'Reading: r', 'Needs: other jq', 'STATUS: gap']).section, [' q?', 'Reading: r']);
});

test('both example cards validate', () => {
  assert.deepStrictEqual(validateHandoffCard(CARD_TEXT), { ok: true, errors: [] });
  assert.deepStrictEqual(validateHandoffCard(NEEDS_CARD_TEXT), { ok: true, errors: [] });
  assert.notStrictEqual(cardNeed(NEEDS_CARD_TEXT), null);
  assert.strictEqual(cardNeed(CARD_TEXT), null);
  assert.deepStrictEqual(cardNeed(NEEDS_CARD_TEXT.replace(/\n/g, '\r\n')), { need: 'other', words: 'needs `jq`, which is not on this machine', doneWhen: null });
  assert.strictEqual(cardNeed(WITH_NEEDS('Needs: git x')), null);
});

test('a frozen copy of today\'s validator accepts the Needs card', () => {
  assert.deepStrictEqual(validateHandoffCardBefore(NEEDS_CARD_TEXT), []);
});

test('AC3.1: an event and a checkpoint with an unknown extra field still validate', () => {
  for (const e of EVENTS) {
    assert.strictEqual(validateEvent({ ...copy(e), extra: { anything: true } }).ok, true, e.kind);
  }
  assert.strictEqual(validateCheckpoint({ ...copy(CHECKPOINT), extra: { anything: true } }).ok, true);
});

test('AC3.2: an event or checkpoint missing a required field fails', () => {
  for (const e of EVENTS) {
    for (const field of [...EVENT_REQUIRED, ...EVENT_KIND_REQUIRED[e.kind]]) {
      const c = copy(e);
      delete c[field];
      const r = validateEvent(c);
      assert.strictEqual(r.ok, false, `${e.kind} without ${field}`);
      assert.ok(r.errors.some((m) => m === `${field} is required` || m === `${e.kind} event requires ${field}`), `${e.kind} without ${field}: ${r.errors}`);
    }
  }
  for (const field of CHECKPOINT_REQUIRED) {
    const c = copy(CHECKPOINT);
    delete c[field];
    const r = validateCheckpoint(c);
    assert.strictEqual(r.ok, false, field);
    assert.ok(r.errors.includes(`${field} is required`), `${field}: ${r.errors}`);
  }
  for (const field of ['station', 'step', 'try']) {
    const c = copy(CHECKPOINT);
    delete c.last[field];
    const r = validateCheckpoint(c);
    assert.strictEqual(r.ok, false, `last.${field}`);
    assert.ok(r.errors.includes(`last.${field} is required`), `last.${field}: ${r.errors}`);
  }
});

test('AC4.1: every example event and the checkpoint carry their version, and a missing or non-integer one fails', () => {
  for (const e of EVENTS) {
    assert.strictEqual(e.v, VERSIONS.event);
    for (const v of [undefined, '2', 2.5, 0]) {
      const c = copy(e);
      if (v === undefined) delete c.v; else c.v = v;
      assert.strictEqual(validateEvent(c).ok, false, `${e.kind} v=${String(v)}`);
    }
    assert.strictEqual(validateEvent({ ...copy(e), v: 3 }).ok, true, e.kind);
  }
  assert.strictEqual(CHECKPOINT.v, VERSIONS.checkpoint);
  for (const v of [undefined, '1', 1.5, 0]) {
    const c = copy(CHECKPOINT);
    if (v === undefined) delete c.v; else c.v = v;
    assert.strictEqual(validateCheckpoint(c).ok, false, String(v));
  }
  assert.strictEqual(validateCheckpoint({ ...copy(CHECKPOINT), v: 3 }).ok, true);
});

const setLine = () => ({
  v: 2, key: 'e5a1…', at: '2026-12-09T13:30:00.000Z', repo: 'thn-inc/claude-tweaks', item: null, order: null, account: 'a1',
  kind: 'decided', decision: 'set', by: 'maintainer', setting: 'deputy-points', value: '0.10', settingsIssue: 7001,
  settingsComment: 123456789,
});

test('AC15.1: validateEvent accepts the set decided event', () => {
  assert.deepStrictEqual(SETTING_NAMES, ['clean-accepts', 'clean-accepts-limit', 'deputy', 'deputy-points', 'priority-first', 'count-mark', 'branches-up-to-date']);
  for (const [setting, value] of [['clean-accepts', 'on rule 1'], ['deputy', 'off'], ['clean-accepts-limit', '20'], ['priority-first', 'on'], ['count-mark', 'here']]) {
    assert.deepStrictEqual(validateEvent({ ...setLine(), setting, value }), { ok: true, errors: [] }, setting);
  }
  assert.strictEqual(validateEvent(setLine()).ok, true);
  assert.strictEqual(validateEvent(EVENTS.find((e) => e.decision === 'set')).ok, true, 'the example set event');
});

test('AC7.3: a count-mark set event validates with markedAt and without it', () => {
  const mark = { ...setLine(), setting: 'count-mark', value: 'here' };
  assert.deepStrictEqual(validateEvent({ ...mark, markedAt: '2026-12-10T09:00:00Z' }), { ok: true, errors: [] });
  assert.deepStrictEqual(validateEvent(mark), { ok: true, errors: [] });
});

test('AC15.2: refuses a setting outside SETTING_NAMES', () => {
  assert.deepStrictEqual(validateEvent({ ...setLine(), setting: 'sleep' }).errors, [notOneOf('setting', 'sleep', SETTING_NAMES)]);
});

test('AC15.3: refuses a non-integer settingsIssue, settingsComment, setting or value', () => {
  for (const [field, bad] of [['settingsIssue', '7001'], ['settingsIssue', 1.5], ['settingsComment', '1'], ['setting', 5], ['value', 20]]) {
    assert.strictEqual(validateEvent({ ...setLine(), [field]: bad }).ok, false, field);
  }
});

test('an unknown event kind fails', () => {
  const r = validateEvent({ ...copy(EVENTS[0]), kind: 'frozen' });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((m) => m.includes('frozen')));
  assert.strictEqual(EVENT_KINDS.length, 18);
});

const countedEvent = () => ({ v: 2, key: 'k'.repeat(16), at: '2026-12-11T10:00:00.000Z', repo: 'o/r', item: null, order: null, account: 'a', kind: 'counted',
    markedAt: '2026-12-10T09:00:00.000Z', settingsComment: 55, merged: 2, questions: { hold: 1 } });

test('AC7.1: validateEvent accepts a counted event', () => {
  const ok = countedEvent();
  assert.deepStrictEqual(validateEvent(ok), { ok: true, errors: [] });
  assert.deepStrictEqual(validateEvent({ ...ok, merged: 0, questions: {} }), { ok: true, errors: [] });
});

test('AC7.2: validateEvent refuses a malformed counted event', () => {
  const ok = countedEvent();
  const without = (f) => { const e = { ...ok }; delete e[f]; return e; };
  const both = 'counted event requires a non-null repo and a null item';
  const cases = [
    [{ ...ok, repo: null }, both], [{ ...ok, item: 7 }, both],
    [without('markedAt'), 'counted event requires markedAt'], [without('settingsComment'), 'counted event requires settingsComment'],
    [without('merged'), 'counted event requires merged'], [without('questions'), 'counted event requires questions'],
    [{ ...ok, questions: { hold: -1 } }, 'questions.hold must be a non-negative integer'],
    [{ ...ok, questions: { hold: 'x' } }, 'questions.hold must be a non-negative integer'],
    [{ ...ok, markedAt: 'yesterday' }, 'markedAt'], [{ ...ok, merged: -1 }, 'merged must not be negative'],
  ];
  for (const [event, message] of cases) {
    const r = validateEvent(event);
    assert.strictEqual(r.ok, false, message);
    assert.ok(r.errors.some((m) => m.includes(message)), message + ' in ' + JSON.stringify(r.errors));
  }
});

const refusedLine = () => EVENTS.find((e) => e.kind === 'refused');
const pausedLine = () => EVENTS.find((e) => e.kind === 'paused');
const resumedLine = () => EVENTS.find((e) => e.kind === 'resumed');
const waitingLines = () => EVENTS.filter((e) => e.kind === 'waiting');
const notOneOf = (field, value, list) => `${field} ${JSON.stringify(value)} is not one of ${list.join(', ')}`;

test('the refused, paused and resumed kinds require their fields and pass as the examples', () => {
  assert.deepStrictEqual(EVENT_KIND_REQUIRED.refused, ['reason']);
  assert.deepStrictEqual(EVENT_KIND_REQUIRED.paused, ['by', 'text']);
  assert.deepStrictEqual(EVENT_KIND_REQUIRED.resumed, ['by', 'text']);
  for (const kind of ['refused', 'paused', 'resumed']) {
    const e = EVENTS.find((x) => x.kind === kind);
    assert.ok(e, kind);
    assert.deepStrictEqual(validateEvent(e), { ok: true, errors: [] }, kind);
    for (const field of EVENT_KIND_REQUIRED[kind]) {
      const c = copy(e);
      delete c[field];
      assert.deepStrictEqual(validateEvent(c).errors, [`${kind} event requires ${field}`], `${kind} without ${field}`);
    }
  }
  assert.strictEqual(refusedLine().item, 7003);
  assert.strictEqual(refusedLine().reason, 'not-small');
  assert.deepStrictEqual([pausedLine().repo, pausedLine().item, pausedLine().order], [null, null, null]);
  assert.deepStrictEqual([resumedLine().repo, resumedLine().item, resumedLine().by], [null, null, 'maintainer']);
});

test('the closed reason and by vocabularies are enforced', () => {
  assert.deepStrictEqual(REFUSED_REASONS, [
    'body-too-long', 'screen-path', 'blocked', 'part-of-an-order', 'conventions-too-long', 'claimed', 'not-small',
    'not-ready', 'not-granted', 'set-aside', 'failing-base', 'part-not-merged', 'given-back', 'edit-left', 'large', 'no-write-path', 'scored-file',
  ]);
  assert.deepStrictEqual(WAITING_REASONS, ['tokens', 'no-allowance', 'questions', 'setup']);
  assert.deepStrictEqual(PAUSE_BY, ['maintainer', 'engine']);
  assert.deepStrictEqual(PAUSE_REASONS, ['silence', 'restart']);
  const withField = (e, field, value) => ({ ...copy(e), [field]: value });
  for (const reason of REFUSED_REASONS) assert.strictEqual(validateEvent(withField(refusedLine(), 'reason', reason)).ok, true, reason);
  assert.deepStrictEqual(
    validateEvent(withField(refusedLine(), 'reason', 'too-big')).errors, [notOneOf('reason', 'too-big', REFUSED_REASONS)],
  );
  for (const reason of WAITING_REASONS) assert.strictEqual(validateEvent(withField(waitingLines()[0], 'reason', reason)).ok, true, reason);
  assert.deepStrictEqual(
    validateEvent(withField(waitingLines()[0], 'reason', 'sleepy')).errors, [notOneOf('reason', 'sleepy', WAITING_REASONS)],
  );
  for (const kind of [pausedLine(), resumedLine()]) {
    for (const by of PAUSE_BY) assert.strictEqual(validateEvent(withField(kind, 'by', by)).ok, true, by);
    assert.deepStrictEqual(validateEvent(withField(kind, 'by', 'cron')).errors, [notOneOf('by', 'cron', PAUSE_BY)]);
  }
  for (const reason of PAUSE_REASONS) assert.strictEqual(validateEvent(withField(pausedLine(), 'reason', reason)).ok, true, reason);
  assert.deepStrictEqual(
    validateEvent(withField(pausedLine(), 'reason', 'boredom')).errors, [notOneOf('reason', 'boredom', PAUSE_REASONS)],
  );
  const noReason = copy(pausedLine());
  delete noReason.reason;
  assert.strictEqual(validateEvent(noReason).ok, true);
  // A decided event's by is closed by DECIDED_BY (#6813).
  for (const by of ['maintainer', 'clean-accepts']) assert.strictEqual(validateEvent(withField(lineOf('decided'), 'by', by)).ok, true, by);
  assert.strictEqual(validateEvent(withField(lineOf('decided'), 'by', 'anyone')).ok, false);
  assert.strictEqual(validateEvent(withField(lineOf('stopped'), 'reason', 'anything')).ok, true);
});

test('AC13.8: validateEvent accepts a decided event with openUntil as a string and openTo as an array, and refuses openUntil: 5', () => {
  const open = { ...copy(lineOf('decided')), openUntil: '2026-12-14T10:00:00.000Z', openTo: ['take-out'] };
  assert.deepStrictEqual(validateEvent(open), { ok: true, errors: [] });
  assert.strictEqual(validateEvent({ ...open, openUntil: 5 }).ok, false);
  assert.strictEqual(validateEvent({ ...open, openTo: 'x' }).ok, false);
});

test('held and sent-back reasons are closed lists; a held event with no reason still passes', () => {
  assert.deepStrictEqual(HELD_REASONS, [
    'guarded-file', 'no-merge-grant', 'screen-path', 'findings-over-limit', 'third-trip-back', 'gap', 'ceiling',
    'no-valid-card', 'diff-too-large', 'no-ci-run', 'accept',
  ]);
  assert.deepStrictEqual(SENT_BACK_REASONS, ['tests-failed', 'convention-not-read', 'finding', 'ci-red', 'conflict', 'change']);
  const withField = (e, field, value) => ({ ...copy(e), [field]: value });
  for (const reason of HELD_REASONS) assert.strictEqual(validateEvent(withField(lineOf('held'), 'reason', reason)).ok, true, reason);
  assert.deepStrictEqual(
    validateEvent(withField(lineOf('held'), 'reason', 'nonsense')).errors, [notOneOf('reason', 'nonsense', HELD_REASONS)],
  );
  const noReason = copy(lineOf('held'));
  delete noReason.reason;
  assert.strictEqual(validateEvent(noReason).ok, true);
  for (const reason of SENT_BACK_REASONS) assert.strictEqual(validateEvent(withField(lineOf('sent-back'), 'reason', reason)).ok, true, reason);
  assert.deepStrictEqual(
    validateEvent(withField(lineOf('sent-back'), 'reason', 'tests-failed-ish')).errors,
    [notOneOf('reason', 'tests-failed-ish', SENT_BACK_REASONS)],
  );
});

test('a sent-back event may carry a note', () => {
  const e = (note) => ({ ...copy(lineOf('sent-back')), note });
  assert.strictEqual(validateEvent(e('ps')).ok, true);
  assert.strictEqual(validateEvent(e('')).ok, false);
  assert.strictEqual(validateEvent(e(3)).ok, false);
});

test('repo and item may be null; a null repo with an item fails', () => {
  const base = copy(lineOf('held'));
  assert.strictEqual(validateEvent({ ...base, item: null }).ok, true, 'a repository event');
  assert.strictEqual(validateEvent({ ...base, repo: null, item: null }).ok, true, 'a machine event');
  const r = validateEvent({ ...base, repo: null, item: 7 });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.errors, ['item must be null when repo is null']);
  for (const field of ['repo', 'item']) {
    const c = copy(base);
    delete c[field];
    assert.deepStrictEqual(validateEvent(c).errors, [`${field} is required`], field);
  }
  assert.strictEqual(validateEvent({ ...base, repo: 5 }).ok, false);
  assert.strictEqual(validateEvent({ ...base, item: '7' }).ok, false);
  assert.strictEqual(validateEvent({ ...base, item: 1.5 }).ok, false);
  assert.strictEqual(validateEvent({ ...base, text: 5 }).ok, false);
  // A refusal is about one item: a refused event with a null repo or item fails, with the exact message.
  const refusedMessage = ['refused event requires a non-null repo and item'];
  assert.deepStrictEqual(validateEvent(refusedLine()), { ok: true, errors: [] });
  assert.deepStrictEqual(validateEvent({ ...copy(refusedLine()), item: null }).errors, refusedMessage);
  assert.deepStrictEqual(validateEvent({ ...copy(refusedLine()), repo: null, item: null }).errors, refusedMessage);
  assert.deepStrictEqual(validateEvent({ ...copy(refusedLine()), repo: null }).errors.includes(refusedMessage[0]), true);
  assert.deepStrictEqual([FIELD_TYPES.event.repo, FIELD_TYPES.event.item], [['null', 'string'], ['null', 'integer']]);
  // The waiting examples cover an item, the repository and the machine (the credential wait on an item, then the four failing-base waits on a repository).
  assert.deepStrictEqual(waitingLines().map((e) => [e.repo === null, e.item === null]), [[false, false], [false, true], [true, true], [false, false], [false, true], [false, true], [false, true], [false, true]]);
  for (const e of waitingLines()) assert.strictEqual(validateEvent(e).ok, true);
});

test('a worker step\'s finished event needs its worker block', () => {
  const impl = lineOf('finished', 'build', 'implement');
  const noWorker = copy(impl);
  delete noWorker.worker;
  const r1 = validateEvent(noWorker);
  assert.strictEqual(r1.ok, false);
  assert.ok(r1.errors.some((m) => m.includes('worker')));

  const code = { ...copy(impl), station: 'schedule', step: 'workspace' };
  delete code.worker;
  assert.strictEqual(validateEvent(code).ok, true);

  // A known code step that carries a worker block: the block is checked, but rewritten is not required on it.
  const codeWithWorker = { ...copy(impl), station: 'schedule', step: 'workspace' };
  delete codeWithWorker.worker.rewritten;
  assert.deepStrictEqual(validateEvent(codeWithWorker), { ok: true, errors: [] });
  const codeBadWorker = { ...copy(impl), station: 'schedule', step: 'workspace' };
  delete codeBadWorker.worker.model;
  assert.strictEqual(validateEvent(codeBadWorker).ok, false);

  // events.jsonl outlives process versions: a step the process data does not know passes without a worker block,
  // and a worker block it carries is still validated.
  const unknown = { ...copy(impl), station: 'test', step: 'full' };
  delete unknown.worker;
  assert.deepStrictEqual(validateEvent(unknown), { ok: true, errors: [] });
  const withWorker = { ...copy(impl), station: 'test', step: 'full' };
  assert.deepStrictEqual(validateEvent(withWorker), { ok: true, errors: [] });
  for (const drop of [(w) => delete w.rewritten, (w) => delete w.tokens.cacheRead, (w) => delete w.model]) {
    const c = { ...copy(impl), station: 'test', step: 'full' };
    drop(c.worker);
    assert.strictEqual(validateEvent(c).ok, false);
  }
  const badType = { ...copy(impl), station: 'test', step: 'full' };
  badType.worker.turns = 'many';
  assert.strictEqual(validateEvent(badType).ok, false);
  const noKindField = { ...copy(unknown) };
  delete noKindField.outcome;
  assert.strictEqual(validateEvent(noKindField).ok, false);

  for (const drop of [(w) => delete w.rewritten, (w) => delete w.tokens.cacheRead]) {
    const c = copy(impl);
    drop(c.worker);
    assert.strictEqual(validateEvent(c).ok, false);
  }

  const interrupted = lineOf('interrupted');
  assert.strictEqual(interrupted.worker.rewritten, undefined);
  assert.strictEqual(validateEvent(interrupted).ok, true);
  const noTokens = copy(interrupted);
  delete noTokens.worker.tokens;
  assert.strictEqual(validateEvent(noTokens).ok, false);
  const badToken = copy(interrupted);
  badToken.worker.tokens.input = -1;
  assert.strictEqual(validateEvent(badToken).ok, false);
});

test('a worker block\'s other fields are typed when present', () => {
  const impl = lineOf('finished', 'build', 'implement');
  for (const [key, bad] of [['model', 3], ['effort', 3], ['turns', 'x'], ['firstTurn', -1], ['rewritten', 1.5]]) {
    const c = copy(impl);
    c.worker[key] = bad;
    const r = validateEvent(c);
    assert.strictEqual(r.ok, false, key);
    assert.ok(r.errors.some((m) => m.startsWith(`worker.${key} must be`)), key);
  }
  const zero = copy(impl);
  zero.worker.turns = 0;
  zero.worker.rewritten = 0;
  assert.strictEqual(validateEvent(zero).ok, true);
});

test('validateEvent takes an explicit process over the shipped one', () => {
  const impl = lineOf('finished', 'build', 'implement');
  const proc = { stations: { build: [{ step: 'other', by: 'code' }] } };
  // build.implement is unknown to this process, so its worker block is validated but not required.
  assert.deepStrictEqual(validateEvent(impl, { process: proc }), { ok: true, errors: [] });
  const noWorker = copy(impl);
  delete noWorker.worker;
  assert.deepStrictEqual(validateEvent(noWorker, { process: proc }), { ok: true, errors: [] });
  assert.strictEqual(validateEvent(noWorker).ok, false);
  const broken = copy(impl);
  delete broken.worker.tokens;
  assert.strictEqual(validateEvent(broken, { process: proc }).ok, false);
  // The same step as a worker step in the explicit process makes the block required.
  const workerProc = { stations: { build: [{ step: 'implement', by: 'worker' }] } };
  assert.strictEqual(validateEvent(noWorker, { process: workerProc }).ok, false);
  assert.strictEqual(validateEvent(impl).ok, true);
});

test('validateEvent reports unreadable injected process data instead of throwing', () => {
  const impl = lineOf('finished', 'build', 'implement');
  const unreadable = [
    [{ stations: { build: [{ step: 'implement', by: 'worker' }, { step: 'implement', by: 'worker' }] } }, 'duplicate step build.implement'],
    [{ stations: { build: 'implement' } }, 'station build is not a list of steps'],
    [{ stations: { build: [null] } }, 'station build has a step that is not an object'],
    [null, ''],
  ];
  for (const [proc, reason] of unreadable) {
    const r = validateEvent(impl, { process: proc });
    assert.strictEqual(r.ok, false, JSON.stringify(proc));
    assert.ok(r.errors.some((m) => m.startsWith(`process data cannot be read: ${reason}`)), r.errors.join('; '));
  }
});

test('the Review step\'s readings are checked when present', () => {
  const review = EVENTS.find((e) => e.readings);
  assert.ok(review);
  assert.strictEqual(validateEvent(review).ok, true);
  const bad = copy(review);
  bad.readings.sensitive.yes = 'no';
  assert.strictEqual(validateEvent(bad).ok, false);
  const noAsked = copy(review);
  delete noAsked.readings.asked;
  const r = validateEvent(noAsked);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((m) => m.includes('asked')));
  const none = copy(review);
  delete none.readings;
  assert.strictEqual(validateEvent(none).ok, true);
});

test('a changed field type fails', () => {
  assert.strictEqual(validateEvent({ ...copy(EVENTS[0]), item: '7001' }).ok, false);
  assert.strictEqual(validateCheckpoint({ ...copy(CHECKPOINT), pushed: 'yes' }).ok, false);
  assert.strictEqual(validateEvent({ ...copy(EVENTS[0]), order: 12 }).ok, true);
});

test('every example field has the frozen type', () => {
  const check = (shape, obj, label) => {
    assert.deepStrictEqual(typeErrors(shape, obj), [], label);
    for (const field of Object.keys(obj)) {
      assert.ok(field in FIELD_TYPES[shape], `${label}: ${field} is not pinned in FIELD_TYPES.${shape}`);
    }
  };
  for (const e of EVENTS) check('event', e, e.kind);
  check('checkpoint', CHECKPOINT, 'checkpoint');
  check('findings', FINDINGS, 'findings');
  check('allowance', ALLOWANCE, 'allowance');
  check('projectCard', PROJECT_CARD, 'project card');
  // A weights file pins only its three reserved fields; the validated models are WEIGHT_MODELS, any other key passes unvalidated.
  assert.deepStrictEqual(typeErrors('weights', WEIGHTS), []);
  for (const field of ['v', 'measured', 'unit']) assert.ok(field in FIELD_TYPES.weights, field);
});

test('parseEventLines skips blank lines and names a malformed line', () => {
  const out = parseEventLines('{"a":1}\n\n{bad\n');
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[0], { line: 1, event: { a: 1 } });
  assert.strictEqual(out[1].line, 3);
  assert.match(out[1].error, /line 3/);
});

test('events and the checkpoint validate with CRLF line endings', () => {
  const crlf = parseEventLines(eventsText.replace(/\n/g, '\r\n'));
  assert.deepStrictEqual(crlf, parseEventLines(eventsText));
  for (const p of crlf) assert.strictEqual(validateEvent(p.event).ok, true);
  // Discriminates because JSON.parse quotes the offending line in its error, so a stray \r would show (Node 20 and 26).
  const bad = parseEventLines('{"a":1}\r\n\r\nnope\r\n');
  assert.deepStrictEqual(bad, parseEventLines('{"a":1}\n\nnope\n'));
  assert.doesNotMatch(bad[1].error, /\r/);
  const cp = JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, 'checkpoint.json'), 'utf8').replace(/\n/g, '\r\n'));
  assert.deepStrictEqual(cp, CHECKPOINT);
});

// ---- the handoff card, findings, weights, allowance and project card ----

const DISPATCH_CARD = `card: 1
engine: on
merge-grants-from: 2027-01-05
tests:
  affected: pnpm test:affected     # its own command; the engine only runs it
  full: ci
ci:
  workflow: ci.yml
  job: test
  starts-on: pull-request
guarded:
  - .github/**
  - .claude-tweaks/**
  - CLAUDE.md
  - .claude/**
  - "**/migrations/**"             # a database change is held for the maintainer
screens:                           # no screen route yet: an item that touches these is not built
  - web/**                         # example paths
  - ui/**
`;

const { EXAMPLE_TABLE } = require('./example-table');
const withoutLine = (text, label) => text.split('\n').filter((l) => !l.startsWith(label)).join('\n');

test('AC1.1: every example file validates against its shape\'s validator', () => {
  // A dotfile (a stray .DS_Store) is not an example.
  assert.deepStrictEqual(fs.readdirSync(EXAMPLES_DIR).filter((f) => !f.startsWith('.')).sort(), EXAMPLE_TABLE.map(([file]) => file).sort());
  for (const [file, validate] of EXAMPLE_TABLE) {
    assert.deepStrictEqual(validate(readExample(file)), { ok: true, errors: [] }, file);
  }
});

test('AC3.1: findings, weights, allowance and the project card accept an unknown extra field', () => {
  const extra = { extra: { anything: true } };
  assert.strictEqual(validateFindings({ ...copy(FINDINGS), ...extra }).ok, true);
  assert.strictEqual(validateWeights({ ...copy(WEIGHTS), ...extra, note: 'x', source: { from: 'replay' } }).ok, true);
  assert.strictEqual(validateAllowance({ ...copy(ALLOWANCE), ...extra }).ok, true);
  assert.strictEqual(validateProjectCard({ ...copy(PROJECT_CARD), ...extra }).ok, true);
  const f = copy(FINDINGS);
  f.findings[0].extra = 1;
  f.readings.extra = 1;
  assert.strictEqual(validateFindings(f).ok, true);
  assert.strictEqual(validateHandoffCard(CARD_TEXT.replace('STATUS: done', 'Extra: x\nSTATUS: done')).ok, true);
});

test('AC3.2: a missing required field fails, named exactly', () => {
  const cases = [
    [FINDINGS_REQUIRED, FINDINGS, validateFindings, (c, k) => delete c[k], (k) => `${k} is required`],
    [FINDING_REQUIRED, FINDINGS, validateFindings, (c, k) => delete c.findings[0][k], (k) => `findings[0].${k} is required`],
    [WEIGHTS_REQUIRED, WEIGHTS, validateWeights, (c, k) => delete c[k], (k) => `${k} is required`],
    [MODEL_WEIGHT_REQUIRED, WEIGHTS, validateWeights, (c, k) => delete c.opus[k], (k) => `opus.${k} is required`],
    [ALLOWANCE_REQUIRED, ALLOWANCE, validateAllowance, (c, k) => delete c[k], (k) => `${k} is required`],
    [RESERVE_REQUIRED, ALLOWANCE, validateAllowance, (c, k) => delete c.reserve[k], (k) => `reserve.${k} is required`],
    [PROJECT_CARD_REQUIRED, PROJECT_CARD, validateProjectCard, (c, k) => delete c[k], (k) => `${k} is required`],
  ];
  for (const [list, example, validate, drop, message] of cases) {
    assert.ok(list.length > 0);
    for (const key of list) {
      const c = copy(example);
      drop(c, key);
      const r = validate(c);
      assert.strictEqual(r.ok, false, key);
      assert.ok(r.errors.includes(message(key)), `${key}: ${r.errors}`);
    }
  }
});

test('AC4.1: every new example carries its version and the validators reject a missing or non-integer one', () => {
  const versioned = [
    ['findings', FINDINGS, validateFindings, 'v'], ['weights', WEIGHTS, validateWeights, 'v'],
    ['allowance', ALLOWANCE, validateAllowance, 'v'], ['projectCard', PROJECT_CARD, validateProjectCard, 'card'],
  ];
  for (const [shape, example, validate, key] of versioned) {
    assert.strictEqual(example[key], VERSIONS[shape], shape);
    for (const v of [undefined, '1', 1.5, 0]) {
      const c = copy(example);
      if (v === undefined) delete c[key]; else c[key] = v;
      assert.strictEqual(validate(c).ok, false, `${shape} ${key}=${String(v)}`);
    }
    assert.strictEqual(validate({ ...copy(example), [key]: 2 }).ok, true, shape);
  }
  assert.strictEqual(validateProjectCard(parseProjectCard(PROJECT_CARD_TEXT.replace('card: 1', 'card: "1"'))).ok, false);
  assert.strictEqual(validateProjectCard(parseProjectCard(PROJECT_CARD_TEXT.replace('card: 1', 'card: 1.5'))).ok, false);
  assert.strictEqual(validateProjectCard(parseProjectCard(PROJECT_CARD_TEXT.replace('card: 1', 'card: 2'))).ok, true);

  assert.strictEqual(CARD_TEXT.split('\n')[0], `CARD ${VERSIONS.handoffCard}`);
  for (const first of ['CARD', 'CARD 0', 'CARD 1.5', 'CARD "1"', 'CARD one', 'Card 1', '']) {
    const r = validateHandoffCard(CARD_TEXT.replace('CARD 1', first));
    assert.strictEqual(r.ok, false, JSON.stringify(first));
  }
  assert.strictEqual(validateHandoffCard(CARD_TEXT.replace('CARD 1', 'CARD 2')).ok, true);
  assert.strictEqual(validateHandoffCard(CARD_TEXT.replace('CARD 1\n', '')).ok, false);
});

test('the handoff card checks its labels, status and limit', () => {
  assert.deepStrictEqual(CARD_LABELS, ['Item:', 'Did:', 'Changed:', 'Decided:', 'For the next step:', 'Open:', 'STATUS:']);
  assert.deepStrictEqual(CARD_STATUSES, ['done', 'partial', 'gap']);
  for (const label of CARD_LABELS) {
    const r = validateHandoffCard(withoutLine(CARD_TEXT, label));
    assert.strictEqual(r.ok, false, label);
    assert.ok(r.errors.includes(`${label} is required`), `${label}: ${r.errors}`);
  }
  const lines = CARD_TEXT.split('\n');
  const swapped = [...lines];
  [swapped[4], swapped[6]] = [lines[6], lines[4]];
  const r = validateHandoffCard(swapped.join('\n'));
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((m) => m.includes('order')), r.errors.join('; '));
  assert.strictEqual(validateHandoffCard(CARD_TEXT.replace('Did:', 'Did: a\nDid:')).ok, false);
  for (const status of CARD_STATUSES) assert.strictEqual(validateHandoffCard(CARD_TEXT.replace('STATUS: done', `STATUS: ${status}`)).ok, true, status);
  for (const status of ['finished', '', 'Done']) assert.strictEqual(validateHandoffCard(CARD_TEXT.replace('STATUS: done', `STATUS: ${status}`)).ok, false, status);
  assert.strictEqual(cardOfLength(4000).length, 4000);
  assert.strictEqual(validateHandoffCard(cardOfLength(4000)).ok, true);
  assert.strictEqual(validateHandoffCard(cardOfLength(4001)).ok, false);
  assert.strictEqual(validateHandoffCard(cardOfLength(4001), { limit: 4001 }).ok, true);
});

test('a UTF-8 byte-order mark at the start of a text file is dropped', () => {
  const bom = '\uFEFF';
  assert.deepStrictEqual(parseEventLines(bom + eventsText), parseEventLines(eventsText));
  assert.strictEqual(validateEvent(parseEventLines(bom + eventsText)[0].event).ok, true);
  assert.deepStrictEqual(parseProjectCard(bom + PROJECT_CARD_TEXT), PROJECT_CARD);
  assert.deepStrictEqual(validateHandoffCard(bom + CARD_TEXT), { ok: true, errors: [] });
  assert.strictEqual(validateHandoffCard(bom + cardOfLength(4000)).ok, true);
});

test('the handoff card and project card validate with CRLF line endings', () => {
  assert.notStrictEqual(crlf(CARD_TEXT), CARD_TEXT);
  assert.deepStrictEqual(validateHandoffCard(crlf(CARD_TEXT)), { ok: true, errors: [] });
  // The limit counts the text with \r\n normalised to \n, so 4,000 LF characters stay in limit as CRLF.
  assert.ok(crlf(cardOfLength(4000)).length > 4000);
  assert.strictEqual(validateHandoffCard(crlf(cardOfLength(4000))).ok, true);
  assert.strictEqual(validateHandoffCard(crlf(cardOfLength(4001))).ok, false);
  assert.strictEqual(validateHandoffCard(crlf(CARD_TEXT.replace('STATUS: done', 'STATUS: finished'))).ok, false);

  assert.notStrictEqual(crlf(PROJECT_CARD_TEXT), PROJECT_CARD_TEXT);
  assert.deepStrictEqual(parseProjectCard(crlf(PROJECT_CARD_TEXT)), PROJECT_CARD);
  assert.deepStrictEqual(validateProjectCard(parseProjectCard(crlf(PROJECT_CARD_TEXT))), { ok: true, errors: [] });
  assert.deepStrictEqual(parseProjectCard(crlf(DISPATCH_CARD)), parseProjectCard(DISPATCH_CARD));
  assert.throws(() => parseProjectCard(crlf('a: 1\nb: |\n')), /line 2/);
});

test('the findings file routes only known states', () => {
  assert.deepStrictEqual(FINDING_STATES, ['listed', 'open', 'fixed', 'filing']);
  const withState = (state) => {
    const c = copy(FINDINGS);
    c.findings[1].state = state;
    return validateFindings(c);
  };
  for (const state of ['listed', 'open', 'fixed', 'filing', 'filed #7044', 'filed #1']) assert.strictEqual(withState(state).ok, true, state);
  for (const state of ['filed', 'closed', 'filed #', 'filed #7044 ', 'filed #x', 7, null]) assert.strictEqual(withState(state).ok, false, String(state));
  const bad = copy(FINDINGS);
  bad.readings.sensitive.yes = 'no';
  assert.strictEqual(validateFindings(bad).ok, false);
  const noReadings = copy(FINDINGS);
  delete noReadings.readings;
  assert.strictEqual(validateFindings(noReadings).ok, false);
  for (const [key, value] of [['inside', 'yes'], ['ship', 1], ['where', 3], ['text', null], ['id', 1]]) {
    const c = copy(FINDINGS);
    c.findings[0][key] = value;
    assert.strictEqual(validateFindings(c).ok, false, key);
  }
  assert.strictEqual(validateFindings({ ...copy(FINDINGS), findings: 'none' }).ok, false);
  assert.strictEqual(validateFindings({ ...copy(FINDINGS), findings: [] }).ok, true);
});

test('an allowance file with no reserve fails', () => {
  const noReserve = copy(ALLOWANCE);
  delete noReserve.reserve;
  assert.strictEqual(validateAllowance(noReserve).ok, false);
  const noFive = copy(ALLOWANCE);
  delete noFive.reserve.fiveHour;
  assert.strictEqual(validateAllowance(noFive).ok, false);
  for (const [key, value] of [['account', 1], ['weeklyLeft', '41'], ['fiveHourLeft', null], ['readAt', 5], ['reserve', 'none']]) {
    assert.strictEqual(validateAllowance({ ...copy(ALLOWANCE), [key]: value }).ok, false, key);
  }
  const textReserve = copy(ALLOWANCE);
  textReserve.reserve.weekly = '15';
  assert.strictEqual(validateAllowance(textReserve).ok, false);
});

test('the weights file needs four token kinds per model', () => {
  const noCacheRead = copy(WEIGHTS);
  delete noCacheRead.opus.cacheRead;
  assert.strictEqual(validateWeights(noCacheRead).ok, false);
  const negative = copy(WEIGHTS);
  negative.sonnet.input = -0.1;
  assert.strictEqual(validateWeights(negative).ok, false);
  const text = copy(WEIGHTS);
  text.sonnet.output = '0.8';
  assert.strictEqual(validateWeights(text).ok, false);
  assert.deepStrictEqual(WEIGHT_MODELS, ['sonnet', 'opus']);
  const r = validateWeights({ v: 1, measured: '2026-11-28', unit: 'x', source: { from: 'replay' } });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((m) => m.includes('sonnet, opus')), r.errors.join('; '));
  const onlyOpus = copy(WEIGHTS);
  delete onlyOpus.sonnet;
  assert.strictEqual(validateWeights(onlyOpus).ok, true);
  assert.strictEqual(validateWeights({ ...copy(WEIGHTS), opus: 3 }).ok, false);
  assert.strictEqual(validateWeights({ ...copy(WEIGHTS), measured: 20261128 }).ok, false);
});

test('parseProjectCard reads the example and the second repository\'s card', () => {
  assert.deepStrictEqual(PROJECT_CARD, {
    card: 1,
    engine: 'on',
    'merge-grants-from': '2026-12-15',
    tests: { affected: 'npm test', full: 'ci' },
    ci: { workflow: 'test.yml', job: 'test', 'starts-on': 'pull-request' },
    guarded: [
      '.github/**', '.claude-tweaks/policy.yml', '.claude-tweaks/project-card.yml', 'CLAUDE.md', '.claude/**',
      'plugin/bin/engine.js', 'plugin/bin/lib/engine/**', 'plugin/engine/**', 'docs/workers/**',
    ],
    conventions: [
      { paths: 'plugin/skills/**', read: 'docs/workers/skill-text.md' },
      { paths: 'plugin/bin/lib/hooks/**', read: 'docs/workers/hooks.md' },
    ],
    screens: [],
  });
  const second = parseProjectCard(DISPATCH_CARD);
  assert.ok(second.guarded.includes('**/migrations/**'));
  assert.deepStrictEqual(second.screens, ['web/**', 'ui/**']);
  assert.strictEqual('conventions' in second, false);
  assert.strictEqual(second['merge-grants-from'], '2027-01-05');
  assert.strictEqual(second.tests.affected, 'pnpm test:affected');
  assert.deepStrictEqual(validateProjectCard(second), { ok: true, errors: [] });
});

test('parseProjectCard keeps a # inside quotes and fails loudly on unsupported YAML', () => {
  assert.deepStrictEqual(parseProjectCard('a: "x # y"'), { a: 'x # y' });
  assert.deepStrictEqual(parseProjectCard('a: \'x # y\' # tail'), { a: 'x # y' });
  assert.deepStrictEqual(parseProjectCard('a: "say \\"hi\\""'), { a: 'say "hi"' });
  assert.deepStrictEqual(parseProjectCard('a: "x"\t# y\nb: \'z\' \t #w'), { a: 'x', b: 'z' });
  assert.deepStrictEqual(parseProjectCard('a: x#y # tail\nb: -3\nc: 1.5\nd: on\ne: []\nf: ""\n# top\n\n'), { a: 'x#y', b: -3, c: '1.5', d: 'on', e: [], f: '' });
  assert.deepStrictEqual(parseProjectCard('a:\n  - x\n  - k: v\n    j: 2\n  - "y"\n'), { a: ['x', { k: 'v', j: 2 }, 'y'] });
  const bad = [
    ['a:\n\tb: 1', 2], ['a:\n \tb: 1', 2], ['a: |', 1], ['a: >', 1], ['x: 1\na: {b: 1}', 2], ['a: [x]', 1], ['a: 1\nb: 2\na: 3', 3],
    ['a:\n   b: 1', 2], ['a:\n  b:\n    c: 1', 2], ['a:\n  b: 1\n  b: 2', 3], ['a:\n  - k: 1\n    k: 2', 3], ['a: "open', 1],
    ['a: "x" y', 1], ['a: "x"#y', 1], ['a: \'x\'#y', 1], ['a: ]x', 1], ['a: }x', 1], ['a: ?x', 1], ['a: ,x', 1], ['a: b: c', 1], ['- x', 1], ['a:', 1], ['a: 1\n  b: 2', 2], ['a:\n  - x\n  y: 1', 3], ['a: *x', 1], ['just text', 1],
  ];
  for (const [text, line] of bad) {
    assert.throws(() => parseProjectCard(text), (err) => err instanceof Error && err.message.includes(`line ${line}`), JSON.stringify(text));
  }
});

test('validateProjectCard enforces a field later added to FIELD_TYPES.projectCard', () => {
  // FIELD_TYPES is frozen, so load a copy of the module whose projectCard pin has one more field. The probe goes in
  // right after the table's opening, so a reformat of the existing fields does not break the patch.
  const Module = require('node:module');
  const file = path.join(LIB, 'engine', 'shapes.js');
  const opening = 'projectCard: Object.freeze({';
  const source = readText(file);
  assert.strictEqual(source.split(opening).length, 2, 'the projectCard table opens exactly once');
  const patched = new Module(file, module);
  patched.filename = file;
  patched.paths = Module._nodeModulePaths(path.dirname(file));
  patched._compile(source.replace(opening, `${opening} probe: ['string'],`), file);
  const { validateProjectCard: validate } = patched.exports;
  const bad = validate({ ...copy(PROJECT_CARD), probe: 1 });
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.errors.some((m) => m.startsWith('probe must be')), bad.errors.join('; '));
  assert.strictEqual(validate({ ...copy(PROJECT_CARD), probe: 'x' }).ok, true);
  assert.strictEqual(validate(copy(PROJECT_CARD)).ok, true);
});

test('a __proto__ key in a project card is an own key, not the prototype', () => {
  const card = parseProjectCard('__proto__: x\nother: 1\n');
  assert.strictEqual(Object.getPrototypeOf(card), Object.prototype);
  assert.deepStrictEqual(Object.keys(card), ['__proto__', 'other']);
  assert.strictEqual(Object.getOwnPropertyDescriptor(card, '__proto__').value, 'x');
  assert.throws(() => parseProjectCard('__proto__: x\n__proto__: y\n'), /line 2/);
});

test('a project card value keeps inner blanks and drops trailing ones', () => {
  // The linearity of the trim on a long blank run is pinned in perf/project-card-linearity.test.js.
  assert.strictEqual(parseProjectCard('k: a  \t b \t \n').k, 'a  \t b');
  assert.strictEqual(parseProjectCard('k: a   # note\n').k, 'a');
});

test('project card: tests.baseline is optional and must be a string', () => {
  const card = (baseline) => { const c = copy(PROJECT_CARD); c.tests.baseline = baseline; return c; };
  assert.strictEqual(validateProjectCard(copy(PROJECT_CARD)).ok, true);
  assert.strictEqual(validateProjectCard(card('npm test -- --full')).ok, true);
  const bad = validateProjectCard(card(5));
  assert.strictEqual(bad.ok, false);
  assert.deepStrictEqual(bad.errors, ['tests.baseline must be a string']);
});

test('a project card with engine true or a bad date fails', () => {
  const card = (patch) => ({ ...copy(PROJECT_CARD), ...patch });
  for (const engine of ['yes', 'true', 'On', true, 1]) assert.strictEqual(validateProjectCard(card({ engine })).ok, false, String(engine));
  assert.strictEqual(validateProjectCard(card({ engine: 'off' })).ok, true);
  assert.deepStrictEqual(validateProjectCard(card({ engine: 'yes' })).errors, ['engine must be "on" or "off"']);
  for (const date of ['15-12-2026', '2026-13-01', '2026-02-30', 20261215, '2026-12-15T00:00:00Z']) {
    assert.strictEqual(validateProjectCard(card({ 'merge-grants-from': date })).ok, false, String(date));
  }
  assert.strictEqual(validateProjectCard(card({ tests: { affected: 'npm test' } })).ok, false);
  assert.strictEqual(validateProjectCard(card({ ci: { workflow: 'a', job: 'b' } })).ok, false);
  assert.strictEqual(validateProjectCard(card({ guarded: ['a', 1] })).ok, false);
  assert.strictEqual(validateProjectCard(card({ screens: 'web/**' })).ok, false);
  assert.strictEqual(validateProjectCard(card({ conventions: [{ paths: 'a' }] })).ok, false);
  assert.strictEqual(validateProjectCard(card({ conventions: 'x' })).ok, false);
  assert.strictEqual(validateProjectCard(card({ guarded: [], screens: [] })).ok, true);
});

test('tests.install is optional and, when present, must be a string', () => {
  const card = (install) => {
    const c = copy(PROJECT_CARD);
    if (install !== undefined) c.tests.install = install;
    return c;
  };
  assert.deepStrictEqual(validateProjectCard(card()), { ok: true, errors: [] });
  assert.deepStrictEqual(validateProjectCard(card('pnpm install --frozen-lockfile')), { ok: true, errors: [] });
  const bad = validateProjectCard(card(1));
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.errors.includes('tests.install must be a string'), bad.errors.join('; '));
});

test('STEPS: every step the engine names is one of the process data', () => {
  const S = require(path.join(LIB, 'engine', 'shapes'));
  const known = S.knownSteps(S.loadProcess());
  for (const [name, { station, step }] of Object.entries(S.STEPS)) assert.ok(known.has(`${station}.${step}`), name);
  assert.deepStrictEqual(Object.keys(S.STEPS), ['ADMIT', 'CLAIM', 'WORKSPACE', 'PLAN_WRITE', 'PLAN_CHECK', 'PLAN_SPLIT', 'IMPLEMENT', 'TASK', 'COMMIT', 'AFFECTED', 'READ', 'OPEN', 'CI', 'FACTS', 'LAND', 'CLEAN_UP', 'ASK']);
});

test('AC5.1: validateGithubIdentity fails for source keychain and for a missing chosenAt', () => {
  assert.deepStrictEqual(validateGithubIdentity(IDENTITY), { ok: true, errors: [] });
  assert.ok(validateGithubIdentity({ ...IDENTITY, source: 'keychain' }).errors.includes('source must be one of hub'));
  const c = copy(IDENTITY); delete c.chosenAt;
  assert.ok(validateGithubIdentity(c).errors.includes('chosenAt is required'));
});
test('AC6.1: validateRepositories fails for a bare name and a non-array, passes for an empty array', () => {
  assert.deepStrictEqual(validateRepositories(['claude-tweaks']).errors, ['repositories[0] must be "owner/name"']);
  for (const bad of [{}, 'thn-inc/claude-tweaks', null]) assert.deepStrictEqual(validateRepositories(bad).errors, ['repositories must be an array']);
  assert.deepStrictEqual(validateRepositories([]), { ok: true, errors: [] });
  assert.strictEqual(validateRepositories(['a/b', 'a/b/c']).ok, false);
  // The engine's own slug rule (claim.js): letters, digits, _ . - in each part, and never a . or .. part.
  for (const slug of ['a/b@c', 'a b/c', './x', 'x/..']) assert.strictEqual(validateRepositories([slug]).ok, false, slug);
  assert.strictEqual(validateRepositories(['my.org/my_repo-2']).ok, true);
});
test('AC12.1: identity times must be ISO with a zone; unknown fields pass; the version rule holds', () => {
  for (const t of ['tomorrow', 1765280345000, '2026-12-09T11:39:05', '2026-13-45T25:00Z']) {
    assert.ok(validateGithubIdentity({ ...IDENTITY, chosenAt: t }).errors.some((e) => e.startsWith('chosenAt')), String(t));
  }
  assert.strictEqual(validateGithubIdentity({ ...IDENTITY, extra: { a: 1 } }).ok, true);
  for (const v of [undefined, 0, 1.5, '1']) { const c = copy(IDENTITY); if (v === undefined) delete c.v; else c.v = v; assert.strictEqual(validateGithubIdentity(c).ok, false); }
  assert.strictEqual(validateGithubIdentity({ ...IDENTITY, v: 2 }).ok, true);
  assert.strictEqual(IDENTITY.v, VERSIONS.githubIdentity);
});
test('isIsoTime accepts Z and offsets, with or without seconds and fractions', () => {
  for (const t of ['2026-12-09T11:39:05Z', '2026-12-09T11:39Z', '2026-12-09T11:39:05.123+01:00']) assert.strictEqual(isIsoTime(t), true, t);
  for (const t of ['2026-12-09', '2026-12-09 11:39:05Z', '', null, 5]) assert.strictEqual(isIsoTime(t), false, String(t));
  for (const t of ['2026-02-30T00:00:00Z', '2026-04-31T12:00Z', '2027-02-29T00:00:00Z']) assert.strictEqual(isIsoTime(t), false, t);
  for (const t of ['2028-02-29T00:00:00Z', '2026-12-31T23:59:59Z', '0000-02-29T00:00:00Z']) assert.strictEqual(isIsoTime(t), true, t);
  // A field out of range that the pattern lets through: month and day fail the day check, hour and minute fail Date.parse.
  for (const t of ['2026-13-10T00:00Z', '2026-00-10T00:00Z', '2026-12-01T25:00Z', '2026-12-01T00:60Z']) assert.strictEqual(isIsoTime(t), false, t);
});
test('the identity and repository validators return, never throw, on a non-object', () => {
  for (const bad of [null, [], 'x', 5]) assert.strictEqual(validateGithubIdentity(bad).ok, false);
  for (const bad of [null, {}, 'x', 5]) assert.strictEqual(validateRepositories(bad).ok, false);
});
test('a non-string source fails the identity validator', () => {
  assert.strictEqual(validateGithubIdentity({ ...IDENTITY, source: 5 }).ok, false);
});
test('AC2.1: validateGithubToken fails with any one of its seven fields removed, and for a level not read or write', () => {
  assert.deepStrictEqual(validateGithubToken(TOKEN), { ok: true, errors: [] });
  assert.doesNotMatch(TOKEN.token, /^(gh[pousr]_|github_pat_)|^[0-9a-f]{40}$/, 'the example token must not be shaped like a GitHub token');
  assert.strictEqual(TOKEN_FILE_REQUIRED.length, 7);
  for (const key of TOKEN_FILE_REQUIRED) { const c = copy(TOKEN); delete c[key]; assert.ok(validateGithubToken(c).errors.includes(`${key} is required`), key); }
  for (const k of ['host', 'login', 'token']) assert.ok(validateGithubToken({ ...TOKEN, [k]: '' }).errors.includes(`${k} must be a non-empty string`), k);
  assert.ok(validateGithubToken({ ...TOKEN, permissions: { ...TOKEN.permissions, checks: 'admin' } }).errors.includes('permissions.checks must be read or write'));
});
test('AC2.2: a token file with a seventh permission still passes the shape', () => {
  assert.strictEqual(validateGithubToken({ ...TOKEN, permissions: { ...TOKEN.permissions, administration: 'write' } }).ok, true);
});
test('AC3.1: permissionsBeyond names a permission outside the six and a write where the set says read', () => {
  assert.deepStrictEqual(permissionsBeyond({ ...TOKEN.permissions, administration: 'write' }), ['administration']);
  assert.deepStrictEqual(permissionsBeyond({ ...TOKEN.permissions, metadata: 'write' }), ['metadata']);
});
test('permissionsBeyond names a level that is neither read nor write', () => {
  assert.deepStrictEqual(permissionsBeyond({ ...TOKEN.permissions, metadata: 'admin' }), ['metadata']);
  assert.deepStrictEqual(permissionsBeyond({ ...TOKEN.permissions, contents: 'admin' }), ['contents']);
});
test('AC3.2: permissionsMissing names a lacking permission and a read where the set says write', () => {
  const p = copy(TOKEN.permissions); delete p.checks;
  assert.deepStrictEqual(permissionsMissing(p), ['checks']);
  assert.deepStrictEqual(permissionsMissing({ ...TOKEN.permissions, contents: 'read' }), ['contents']);
});
test('AC3.3: both helpers return an empty list for the example as shipped', () => {
  assert.deepStrictEqual(permissionsBeyond(TOKEN.permissions), []);
  assert.deepStrictEqual(permissionsMissing(TOKEN.permissions), []);
  assert.deepStrictEqual(Object.keys(TOKEN.permissions).sort(), Object.keys(ENGINE_PERMISSIONS).sort());
});
test('the permission helpers use own keys only', () => {
  assert.deepStrictEqual(permissionsBeyond(JSON.parse('{"__proto__":"write","toString":"read"}')), ['__proto__', 'toString']);
  assert.deepStrictEqual(permissionsMissing({ constructor: 'write' }), Object.keys(ENGINE_PERMISSIONS));
  // An inherited level is not a granted one.
  assert.deepStrictEqual(permissionsMissing(Object.create({ ...ENGINE_PERMISSIONS })), Object.keys(ENGINE_PERMISSIONS));
  assert.deepStrictEqual(permissionsMissing(null), Object.keys(ENGINE_PERMISSIONS));
  assert.deepStrictEqual(permissionsBeyond(null), []);
});
test('AC12.1: the token file\'s expiresAt must be ISO with a zone, unknown fields pass at every level, and the version rule holds', () => {
  for (const t of ['tomorrow', 1765280370000]) assert.ok(validateGithubToken({ ...TOKEN, expiresAt: t }).errors.some((e) => e.startsWith('expiresAt')));
  assert.strictEqual(validateGithubToken({ ...TOKEN, extra: 1, permissions: { ...TOKEN.permissions, extra: 'read' } }).ok, true);
  assert.strictEqual(validateGithubToken({ ...TOKEN, repo: 'claude-tweaks' }).ok, false);
  for (const v of [undefined, 0, 1.5, '1']) { const c = copy(TOKEN); if (v === undefined) delete c.v; else c.v = v; assert.strictEqual(validateGithubToken(c).ok, false); }
  assert.strictEqual(validateGithubToken({ ...TOKEN, v: 2 }).ok, true);
  assert.strictEqual(TOKEN.v, VERSIONS.githubToken);
  for (const bad of [null, [], 'x', 5]) assert.strictEqual(validateGithubToken(bad).ok, false);
});
test('AC13.1: no error of validateGithubToken carries a value from the file', () => {
  const M = 'MARKER-7f3a-secret';
  // A valid file whose every string value carries the marker; each variant then breaks exactly one field.
  const marked = { ...copy(TOKEN), host: M, login: M, token: M, repo: `${M}/${M}` };
  assert.deepStrictEqual(validateGithubToken(marked), { ok: true, errors: [] });
  const variants = [];
  for (const key of TOKEN_FILE_REQUIRED) { const c = copy(marked); delete c[key]; variants.push(c); }
  for (const key of TOKEN_FILE_REQUIRED) variants.push({ ...copy(marked), [key]: key === 'v' ? M : 7 });
  variants.push({ ...copy(marked), repo: M }, { ...copy(marked), expiresAt: M }, { ...copy(marked), permissions: { ...TOKEN.permissions, contents: M } });
  for (const file of variants) {
    const { ok, errors } = validateGithubToken(file);
    assert.strictEqual(ok, false, JSON.stringify(Object.keys(file)));
    for (const e of errors) assert.ok(!e.includes(M), e);
  }
});

test('AC4.1: validateGithubTokenReport fails for a state, machine or list outside its vocabulary, and a refused entry with no error', () => {
  assert.deepStrictEqual(validateGithubTokenReport(REPORT), { ok: true, errors: [] });
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, machine: 'gone' }).ok, false);
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, list: 'empty' }).ok, false);
  const s = copy(REPORT); s.repos['thn-inc/claude-tweaks'].state = 'fine';
  assert.strictEqual(validateGithubTokenReport(s).ok, false);
  for (const bad of [5, null, ['ok']]) {
    const b = copy(REPORT); b.repos['thn-inc/claude-tweaks'].state = bad;
    assert.ok(validateGithubTokenReport(b).errors.some((e) => e.startsWith('repos["thn-inc/claude-tweaks"].state must be one of')), JSON.stringify(bad));
  }
  const r = copy(REPORT); delete r.repos['thn-inc/dispatch'].error;
  assert.ok(validateGithubTokenReport(r).errors.includes('repos["thn-inc/dispatch"].error is required'));
  const st = copy(REPORT); delete st.repos['thn-inc/dispatch'].status;
  assert.ok(validateGithubTokenReport(st).errors.includes('repos["thn-inc/dispatch"].status is required'));
});
test('AC4.2: a report with no repositories passes', () => {
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, repos: {} }).ok, true);
});
test('AC12.2: an ok entry without since or without at fails', () => {
  for (const key of ['since', 'at']) {
    const c = copy(REPORT); delete c.repos['thn-inc/claude-tweaks'][key];
    assert.ok(validateGithubTokenReport(c).errors.includes(`repos["thn-inc/claude-tweaks"].${key} is required`), key);
  }
});
test('AC12.1: report times must be ISO with a zone, unknown fields pass at every level, and the version rule holds', () => {
  for (const t of ['tomorrow', 1765281002000]) {
    assert.strictEqual(validateGithubTokenReport({ ...REPORT, writtenAt: t }).ok, false);
    for (const key of ['since', 'at']) {
      const c = copy(REPORT); c.repos['thn-inc/claude-tweaks'][key] = t; assert.strictEqual(validateGithubTokenReport(c).ok, false, key);
    }
  }
  const x = copy(REPORT); x.extra = 1; x.repos['thn-inc/dispatch'].extra = 1; x.repos['thn-inc/dispatch'].githubStatus = 403;
  assert.strictEqual(validateGithubTokenReport(x).ok, true);
  for (const v of [undefined, 0, 1.5, '1']) { const c = copy(REPORT); if (v === undefined) delete c.v; else c.v = v; assert.strictEqual(validateGithubTokenReport(c).ok, false); }
  assert.strictEqual(validateGithubTokenReport({ ...REPORT, v: 2 }).ok, true);
  assert.strictEqual(REPORT.v, VERSIONS.githubTokenReport);
});
test('a report entry with a bad key, a non-object value or a non-number status fails, and any error code passes', () => {
  assert.ok(validateGithubTokenReport({ ...REPORT, repos: { 'claude-tweaks': entry('thn-inc/claude-tweaks') } }).errors.includes('repos["claude-tweaks"] must be keyed by "owner/name"'));
  assert.ok(validateGithubTokenReport({ ...REPORT, repos: { 'a/b': 'ok' } }).errors.includes('repos["a/b"] must be an object'));
  const s = copy(REPORT); s.repos['thn-inc/dispatch'].status = '404'; assert.strictEqual(validateGithubTokenReport(s).ok, false);
  const g = copy(REPORT); g.repos['thn-inc/dispatch'].githubStatus = 'x'; assert.strictEqual(validateGithubTokenReport(g).ok, false);
  const e = copy(REPORT); e.repos['thn-inc/dispatch'].error = 'some_new_code'; assert.strictEqual(validateGithubTokenReport(e).ok, true);
  const n = copy(REPORT); n.repos['thn-inc/dispatch'].error = 5; assert.strictEqual(validateGithubTokenReport(n).ok, false);
  for (const bad of [null, [], 'x', 5]) assert.strictEqual(validateGithubTokenReport(bad).ok, false);
});

// The `question` block on a held event (#6808): AC12 and AC14.
const Q = require(path.join(LIB, 'engine', 'shapes'));
const EXAMPLE = {
  v: 2, key: 'k1', at: '2026-12-09T11:41:30.000Z', repo: 'thn-inc/claude-tweaks', item: 7002, order: null, account: 'a1',
  kind: 'held', reason: 'accept', station: 'accept', step: 'ask', text: 'the posted comment',
  question: {
    rule: 'accept, when the change on main is what you asked for; change or take out, with a note, when it is not.',
    answers: [
      { word: 'accept', usage: '/answer accept', effect: 'the item is done' },
      { word: 'change', usage: '/answer change <note>', effect: 'the issue is opened again; back to Build with your note' },
    ],
    usual: 'accept', usualWhy: null, needsReading: false, why: [],
    markText: 'review left no note · no guarded file or screen path touched',
    standIn: 'off', standInText: 'the stand-in "Clean accepts" is off in claude-tweaks', noteMax: 2000,
  },
};
const withQuestion = (mutate, top) => {
  const e = copy(EXAMPLE);
  if (top) top(e);
  mutate(e.question);
  return e;
};
const rejected = (e, field) => {
  const r = Q.validateEvent(e);
  assert.strictEqual(r.ok, false, `${field}: the event should be rejected`);
  // the field as a whole word: `usual` must not be satisfied by an error about `usualWhy`
  const named = new RegExp(`\\b${field}\\b`);
  assert.ok(r.errors.some((m) => named.test(m)), `${field}: no error names it in ${JSON.stringify(r.errors)}`);
};

test('AC12.1: the example question block validates, and a held event without question is valid', () => {
  assert.deepStrictEqual(Q.validateEvent(EXAMPLE), { ok: true, errors: [] });
  const bare = copy(EXAMPLE);
  delete bare.question;
  assert.strictEqual(Q.validateEvent(bare).ok, true);
  const held = EVENTS.filter((e) => e.kind === 'held');
  assert.ok(held.length > 0);
  for (const e of held) {
    const stripped = copy(e);
    delete stripped.question;
    assert.strictEqual(Q.validateEvent(stripped).ok, true, e.reason);
    assert.strictEqual(Q.validateEvent(e).ok, true, `${e.reason} as written`);
  }
});

test('AC12.1: the shipped example events hold a held event that carries a valid question block', () => {
  const withBlock = EVENTS.filter((e) => e.kind === 'held' && e.question !== undefined);
  assert.ok(withBlock.length > 0, 'no held example carries a question');
  for (const e of withBlock) {
    assert.strictEqual(typeof e.question, 'object', e.reason);
    assert.ok(e.question !== null && !Array.isArray(e.question), e.reason);
    assert.deepStrictEqual(Q.validateEvent(e), { ok: true, errors: [] }, e.reason);
  }
});

test('AC12.2: a missing QUESTION_REQUIRED field is rejected', () => {
  assert.deepStrictEqual(Q.QUESTION_REQUIRED, [
    'rule', 'answers', 'usual', 'usualWhy', 'needsReading', 'why', 'markText', 'standIn', 'standInText', 'noteMax',
  ]);
  for (const field of Q.QUESTION_REQUIRED) rejected(withQuestion((q) => { delete q[field]; }), field);
});

test('AC12.3: standIn outside STAND_IN_REASONS is rejected', () => {
  assert.deepStrictEqual(Q.STAND_IN_REASONS, ['needs-reading', 'off', 'not-handed-over', 'error', 'older-rule', 'over-limit', 'not-sure', 'drafted']);
  for (const v of Q.STAND_IN_REASONS) {
    const e = withQuestion((q) => { q.standIn = v; });
    assert.strictEqual(Q.validateEvent(e).ok, true, v);
  }
  rejected(withQuestion((q) => { q.standIn = 'on'; }), 'standIn');
});

test('AC12.4: a why code outside MARK_REASONS is rejected', () => {
  assert.deepStrictEqual(Q.MARK_REASONS, [
    'review-note', 'sensitive', 'not-read', 'guarded-file', 'guarded-not-recorded', 'screen-path',
    'screen-not-recorded', 'changed-after-merge', 'history-unread', 'deputy-answered', 'not-the-acceptance',
  ]);
  rejected(withQuestion((q) => { q.needsReading = true; q.usual = null; q.usualWhy = 'x'; q.why = ['made-up']; }), 'why');
});

test('AC12.5: an answer lacking word, usage or effect is rejected', () => {
  assert.deepStrictEqual(Q.QUESTION_ANSWER_REQUIRED, ['word', 'usage', 'effect']);
  for (const field of Q.QUESTION_ANSWER_REQUIRED) rejected(withQuestion((q) => { delete q.answers[0][field]; }), field);
});

test('AC12.6: usual is not null when needsReading is true, or when the reason is not accept', () => {
  const reading = (q) => { q.needsReading = true; q.why = ['review-note']; q.usualWhy = null; };
  rejected(withQuestion(reading), 'usual');
  rejected(withQuestion(() => {}, (e) => { e.reason = 'guarded-file'; }), 'usual');
});

test('AC12.7: usual is neither null nor accept', () => {
  rejected(withQuestion((q) => { q.usual = 'change'; }), 'usual');
  assert.strictEqual(Q.validateEvent(withQuestion((q) => { q.usual = null; q.usualWhy = 'it needs reading'; })).ok, true);
});

test('AC12.8: usualWhy is not null while usual is not null', () => {
  rejected(withQuestion((q) => { q.usualWhy = 'because'; }), 'usualWhy');
});

test('AC12.9: needsReading false with a non-empty why, and true with an empty why, are rejected', () => {
  rejected(withQuestion((q) => { q.why = ['review-note']; }), 'why');
  rejected(withQuestion((q) => { q.needsReading = true; q.usual = null; q.usualWhy = null; q.why = []; }), 'why');
});

test('AC12.10: the string, boolean and integer fields are checked', () => {
  for (const field of ['rule', 'markText', 'standInText']) {
    rejected(withQuestion((q) => { q[field] = ''; }), field);
    rejected(withQuestion((q) => { q[field] = 5; }), field);
  }
  for (const field of ['usage', 'effect']) rejected(withQuestion((q) => { q.answers[0][field] = ''; }), field);
  rejected(withQuestion((q) => { q.answers = []; }), 'answers');
  rejected(withQuestion((q) => { q.needsReading = 'no'; }), 'needsReading');
  for (const v of [0, -1, 1.5, '2000']) rejected(withQuestion((q) => { q.noteMax = v; }), 'noteMax');
  rejected(withQuestion((q) => { q.usualWhy = 5; }), 'usualWhy');
  assert.strictEqual(Q.validateEvent({ ...copy(EXAMPLE), question: 'x' }).ok, false);
  assert.deepStrictEqual(Q.FIELD_TYPES.event.question, ['object']);
});

test('AC14.1: EVENT_KINDS is the same list as before the question block (word came from #6807, line from #6816, measured from #6814, counted from #6953, cleared from #6998, given-back from #7017)', () => {
  assert.deepStrictEqual([...Q.EVENT_KINDS], [
    'planned', 'started', 'finished', 'sent-back', 'interrupted', 'waiting', 'held', 'decided', 'stopped', 'refused',
    'paused', 'resumed', 'word', 'line', 'measured', 'counted', 'cleared', 'given-back',
  ]);
});

const wordEvent = (over = {}) => ({
  v: 2, key: 'k1', at: '2026-12-09T12:41:00.000Z', repo: null, item: null, order: null, account: 'a1', kind: 'word',
  version: '6.191.0', knows: [], ...over,
});

test('AC1.1: a word event validates with an empty list, an unknown or dev version, and named rules', () => {
  const ok = { ok: true, errors: [] };
  assert.deepStrictEqual(validateEvent(wordEvent()), ok);
  assert.deepStrictEqual(validateEvent(wordEvent({ version: 'unknown' })), ok);
  assert.deepStrictEqual(validateEvent(wordEvent({ version: '6.191.0-dev+abc1234' })), ok);
  assert.deepStrictEqual(validateEvent(wordEvent({ knows: [{ name: 'answers-while-working' }, { name: 'clean-accepts', rule: 1 }] })), ok);
});

test('AC1.2: a malformed word event is rejected, each error naming its field', () => {
  const cases = [
    ['version', (() => { const e = wordEvent(); delete e.version; return e; })()],
    ['version', wordEvent({ version: '' })],
    ['version', wordEvent({ version: 6 })],
    ['knows', (() => { const e = wordEvent(); delete e.knows; return e; })()],
    ['knows', wordEvent({ knows: {} })],
    ['knows[0]', wordEvent({ knows: ['x'] })],
    ['knows[0].name', wordEvent({ knows: [{}] })],
    ['knows[0].name', wordEvent({ knows: [{ name: 'Bad_Name' }] })],
    ['knows[1].name', wordEvent({ knows: [{ name: 'a' }, { name: 'a' }] })],
    ['knows[0].rule', wordEvent({ knows: [{ name: 'a', rule: 0 }] })],
    ['knows[0].rule', wordEvent({ knows: [{ name: 'a', rule: 1.5 }] })],
    ['word event requires a null repo and item', wordEvent({ repo: 'a/b', item: null })],
    ['word event requires a null repo and item', wordEvent({ repo: 'a/b', item: 1 })],
    ['word event requires a null repo and item', wordEvent({ repo: null, item: 1 })],
  ];
  for (const [field, e] of cases) {
    const r = validateEvent(e);
    assert.strictEqual(r.ok, false, field);
    assert.ok(r.errors.some((m) => m.includes(field)), `${field}: ${r.errors.join('; ')}`);
  }
});

test('AC2.1: the knows list is open', () => {
  assert.deepStrictEqual(validateEvent(wordEvent({ knows: [{ name: 'something-later' }] })), { ok: true, errors: [] });
});

test('AC3.1: EVENT_KINDS gains exactly word and, from #6816, line, measured from #6814', () => {
  assert.deepStrictEqual([...EVENT_KINDS].sort(), [
    'planned', 'started', 'finished', 'sent-back', 'interrupted', 'waiting', 'held', 'decided', 'stopped',
    'refused', 'paused', 'resumed', 'word', 'line', 'measured', 'counted', 'cleared', 'given-back',
  ].sort());
});

test('AC3.2: the examples carry exactly one word line', () => {
  assert.strictEqual(EVENTS.filter((e) => e.kind === 'word').length, 1);
});

// ---- the line event (#6816) ----

const lineEvent = () => EVENTS.find((e) => e.kind === 'line');
const without = (e, field) => { const c = copy(e); delete c[field]; return c; };

test('AC14.1: validateEvent accepts the example line event', () => {
  assert.deepStrictEqual(validateEvent(lineEvent()), { ok: true, errors: [] });
  assert.deepStrictEqual(EVENT_KIND_REQUIRED.line, ['orderBy', 'line', 'waiting', 'setAside', 'larger']);
  assert.deepStrictEqual([...LINE_ORDER_BY], ['grant', 'priority']);
});

test('AC14.2: a line event without orderBy, line, waiting, setAside or larger is rejected', () => {
  for (const field of ['orderBy', 'line', 'waiting', 'setAside', 'larger']) {
    assert.deepStrictEqual(validateEvent(without(lineEvent(), field)).errors, [`line event requires ${field}`], field);
  }
});

test('AC14.2b: an orderBy that is not grant or priority is rejected', () => {
  const r = validateEvent({ ...copy(lineEvent()), orderBy: 'oldest' });
  assert.deepStrictEqual(r.errors, [notOneOf('orderBy', 'oldest', LINE_ORDER_BY)]);
  assert.strictEqual(validateEvent({ ...copy(lineEvent()), orderBy: 'priority' }).ok, true);
});

test('AC14.3: each broken entry is rejected, its error naming the entry path', () => {
  const withEntry = (list, mutate) => {
    const e = copy(lineEvent());
    mutate(e[list][0]);
    return e;
  };
  const cases = [
    ['line', 'number', (x) => { x.number = 1.5; }],
    ['line', 'title', (x) => { x.title = 5; }],
    ['line', 'priority', (x) => { x.priority = 'urgent'; }],
    ['line', 'merge', (x) => { x.merge = 'yes'; }],
    ['line', 'grantedAt', (x) => { x.grantedAt = 7; }],
    ['line', 'counted[0].label', (x) => { delete x.counted[0].label; }],
    ['line', 'counted[0].label', (x) => { x.counted[0].label = 3; }],
    ['line', 'counted[0].on', (x) => { x.counted[0].on = 'true'; }],
    ['setAside', 'notCounted[0].label', (x) => { delete x.notCounted[0].label; }],
    ['setAside', 'notCounted[0].on', (x) => { x.notCounted[0].on = 1; }],
    ['setAside', 'taken', (x) => { x.taken = 3; }],
    ['line', 'taken', (x) => { x.taken = 'build.implement'; }],
  ];
  for (const [list, path, mutate] of cases) {
    const r = validateEvent(withEntry(list, mutate));
    assert.strictEqual(r.ok, false, `${list}[0].${path}`);
    assert.ok(r.errors.some((m) => m.includes(`${list}[0].${path}`)), `${list}[0].${path}: ${r.errors.join('; ')}`);
  }
  const waiting = copy(lineEvent());
  waiting.waiting = [{ ...copy(waiting.line[0]), taken: 'build.implement' }];
  assert.ok(validateEvent(waiting).errors.some((m) => m.includes('waiting[0].taken')));
  assert.ok(validateEvent({ ...copy(lineEvent()), line: ['x'] }).errors.some((m) => m.includes('line[0]')));
  assert.ok(validateEvent({ ...copy(lineEvent()), wouldBe: [1.5] }).errors.some((m) => m.includes('wouldBe[0]')));
  assert.ok(validateEvent({ ...copy(lineEvent()), unread: ['7'] }).errors.some((m) => m.includes('unread[0]')));
  for (const field of ['larger', 'moved']) {
    assert.ok(validateEvent({ ...copy(lineEvent()), [field]: -1 }).errors.some((m) => m.includes(field)), field);
  }
  for (const [field, bad] of [['note', 5], ['capped', 'yes'], ['wouldBe', 'x'], ['unread', 'x'], ['larger', 1.5]]) {
    assert.strictEqual(validateEvent({ ...copy(lineEvent()), [field]: bad }).ok, false, field);
  }
  const ok = { ok: true, errors: [] };
  assert.deepStrictEqual(validateEvent({ ...copy(lineEvent()), line: [], waiting: [], setAside: [], larger: 0, note: 'no card' }), ok);
  assert.deepStrictEqual(validateEvent({ ...copy(lineEvent()), capped: true, unread: [7009] }), ok);
});

test('AC14.3b: a line event with a null repo or a non-null item is rejected', () => {
  const message = 'line event requires a non-null repo and a null item';
  assert.ok(validateEvent({ ...copy(lineEvent()), repo: null }).errors.includes(message));
  assert.ok(validateEvent({ ...copy(lineEvent()), item: 7001 }).errors.includes(message));
});

test('AC15.1: a refused event may carry the reason set-aside', () => {
  assert.strictEqual(validateEvent({ ...copy(refusedLine()), reason: 'set-aside' }).ok, true);
});

test('AC15.2: the example file gains exactly a line event and a refused event with reason set-aside', () => {
  assert.strictEqual(EVENTS.filter((e) => e.kind === 'line').length, 1);
  assert.strictEqual(EVENTS.filter((e) => e.kind === 'refused' && e.reason === 'set-aside').length, 1);
  assert.strictEqual(EVENTS.filter((e) => e.kind === 'refused').length, 2);
  assert.strictEqual(lineEvent().item, null);
  assert.strictEqual(typeof lineEvent().repo, 'string');
});

test('LINE_PRIORITIES equals PRIORITIES of the record vocabulary (shapes.js imports nothing, so the copy is pinned here)', () => {
  const { PRIORITIES } = require(path.join(LIB, 'issues', 'record-vocabulary'));
  assert.deepStrictEqual([...LINE_PRIORITIES], PRIORITIES);
});

const DEPUTY_BASE = {
  v: 2, key: 'k1', at: '2026-12-09T11:41:30.000Z', repo: 'thn-inc/claude-tweaks', item: 7002, order: null, account: 'a1',
  kind: 'decided', decision: 'run-again', by: 'deputy', text: 'the deputy answered',
};
const DEPUTY_OBJ = { rule: 1, outcome: 'passed', cause: 'answered', reading: 'looks fine', points: 1.5, failing: ['a', 'b'] };

test('AC18.1: validateEvent refuses a decided event whose by is outside maintainer, clean-accepts, deputy', () => {
  assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, by: 'x' }).ok, false);
  assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, by: 'deputy' }).ok, true);
});

test('the deputy event fields validate and wrong types fail', () => {
  const good = { hold: 'no-ci-run', note: 'n', why: 'w', quoted: 3, points: 2.5, failing: ['a'], deputy: DEPUTY_OBJ };
  assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, ...good }).ok, true);
  const bad = { hold: 5, note: 5, why: 5, quoted: 'x', points: 'x', failing: 'x', deputy: 'x' };
  for (const [k, v] of Object.entries(bad)) assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, [k]: v }).ok, false, k);
  assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, failing: ['a', 'b', 'c', 'd'] }).ok, false);
  assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, hold: 'nope' }).ok, false);
  const withDeputy = (d) => Q.validateEvent({ ...DEPUTY_BASE, deputy: { ...DEPUTY_OBJ, ...d } }).ok;
  assert.strictEqual(withDeputy({ outcome: 'maybe' }), false);
  assert.strictEqual(withDeputy({ points: null }), false);
  assert.strictEqual(withDeputy({ outcome: 'not-called', points: null, reading: null }), true);
  assert.strictEqual(withDeputy({ outcome: 'not-called', points: 1 }), false);
  assert.strictEqual(withDeputy({ outcome: 'failed', points: 0, reading: null }), true);
  assert.strictEqual(withDeputy({ rule: 0 }), false);
  assert.strictEqual(withDeputy({ failing: ['a', 'b', 'c', 'd'] }), false);
});

test('AC19.4: STAND_IN_REASONS includes not-sure', () => {
  assert.ok(Q.STAND_IN_REASONS.includes('not-sure'));
  assert.deepStrictEqual(Q.DEPUTY_OUTCOMES, ['not-called', 'passed', 'failed', 'refused', 'drafted']);
});

const HELD_BASE = (() => { const b = { ...DEPUTY_BASE, kind: 'held', text: 't' }; delete b.decision; delete b.by; return b; })();
const DRAFT = { answer: 'change', note: 'read only the top part of src/a.js', quotes: ['STATUS: partial'] };
const DRAFTED = { rule: 1, outcome: 'drafted', cause: 'drafted', reading: null, points: 0.02, failing: [], draft: DRAFT };
const DAY = { date: '2026-12-11', used: 0.04, limit: 0.1 };
const held = (deputy, extra = {}) => Q.validateEvent({ ...HELD_BASE, deputy, ...extra });

test('#6956 AC17.1: validateEvent accepts a drafted deputy object, a day, draftUse and draftOutcome, and refuses each bad shape', () => {
  assert.deepStrictEqual(held(DRAFTED).errors, []);
  assert.deepStrictEqual(held({ ...DRAFTED, draft: { answer: 'run-again', quotes: ['FAIL tests/a.test.js'] } }).errors, []);
  assert.deepStrictEqual(held({ ...DEPUTY_OBJ, day: DAY }).errors, []);
  for (const w of Q.DRAFT_USES) assert.deepStrictEqual(Q.validateEvent({ ...DEPUTY_BASE, by: 'maintainer', draftUse: w }).errors, []);
  for (const o of Q.DRAFT_OUTCOMES) assert.deepStrictEqual(Q.validateEvent({ ...DEPUTY_BASE, kind: 'stopped', draftOutcome: o }).errors, []);
  const noDraft = { ...DRAFTED };
  delete noDraft.draft;
  const refused = [
    ['draft not an object', { ...DRAFTED, draft: 'x' }, /deputy\.draft must be an object/],
    ['answer outside change and run-again', { ...DRAFTED, draft: { ...DRAFT, answer: 'merge' } }, /deputy\.draft\.answer/],
    ['change with no note', { ...DRAFTED, draft: { answer: 'change', quotes: ['STATUS: partial'] } }, /deputy\.draft\.note/],
    ['run-again carrying a note', { ...DRAFTED, draft: { answer: 'run-again', note: 'x', quotes: ['FAIL tests/a.test.js'] } }, /deputy\.draft\.note must be absent/],
    ['quotes empty', { ...DRAFTED, draft: { ...DRAFT, quotes: [] } }, /deputy\.draft\.quotes/],
    ['quotes not strings', { ...DRAFTED, draft: { ...DRAFT, quotes: [3] } }, /deputy\.draft\.quotes/],
    ['draft beside passed', { ...DEPUTY_OBJ, draft: DRAFT }, /deputy\.draft must be present exactly when/],
    ['drafted without draft', noDraft, /deputy\.draft must be present exactly when/],
    ['day not an object', { ...DEPUTY_OBJ, day: 'x' }, /deputy\.day must be an object/],
    ['day date not YYYY-MM-DD', { ...DEPUTY_OBJ, day: { ...DAY, date: '2026-12-1' } }, /deputy\.day\.date/],
    ['day used negative', { ...DEPUTY_OBJ, day: { ...DAY, used: -0.1 } }, /deputy\.day\.used/],
    ['day limit not finite', { ...DEPUTY_OBJ, day: { ...DAY, limit: Infinity } }, /deputy\.day\.limit/],
  ];
  for (const [name, d, field] of refused) {
    const r = held(d);
    assert.strictEqual(r.ok, false, name);
    assert.ok(r.errors.some((e) => field.test(e)), `${name}: ${r.errors.join('; ')}`);
  }
  assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, draftUse: 'kept' }).ok, false);
  assert.strictEqual(Q.validateEvent({ ...DEPUTY_BASE, kind: 'stopped', draftOutcome: 'landed' }).ok, false);
});

test('#6956 AC6.2: the drafted stand-in code and its text', () => {
  assert.deepStrictEqual(Q.DRAFT_USES, ['as-written', 'edited', 'not-used']);
  assert.deepStrictEqual(Q.DRAFT_OUTCOMES, ['merged', 'held-again', 'stopped', 'given-back']);
  assert.ok(Q.STAND_IN_REASONS.includes('drafted') && Q.DEPUTY_OUTCOMES.includes('drafted'));
  assert.strictEqual(require(path.join(LIB, 'engine', 'question')).STAND_IN_TEXT.drafted, 'the deputy drafted an answer; sending it is yours');
});

test('AC18.1: validateEvent accepts the two new example lines', () => {
  const answer = EVENTS.find((e) => e.kind === 'decided' && e.by === 'deputy');
  const pass = EVENTS.find((e) => e.kind === 'held' && e.deputy && typeof e.deputy === 'object');
  assert.ok(answer && pass, 'the examples hold a deputy answer and a deputy pass');
  assert.deepStrictEqual(Q.validateEvent(answer), { ok: true, errors: [] });
  assert.deepStrictEqual(Q.validateEvent(pass), { ok: true, errors: [] });
  for (const key of ['hold', 'rule', 'comment', 'text', 'note', 'why', 'quoted', 'points', 'failing', 'worker']) assert.ok(key in answer, `the answer carries ${key}`);
  assert.deepStrictEqual([pass.deputy.outcome, pass.question.standIn, typeof pass.worker], ['passed', 'not-sure', 'object']);
  // neither is a loop item's, and the pass is closed by a later decided of its item: no report guard moves for them
  for (const e of [answer, pass]) assert.ok(!EVENTS.some((p) => p.kind === 'planned' && p.item === e.item), String(e.item));
  assert.ok(EVENTS.some((d) => d.kind === 'decided' && d.item === pass.item && Date.parse(d.at) > Date.parse(pass.at)));
});

// The branch-state fields (#6957 Task 1).
const STARTED = EVENTS.find((e) => e.kind === 'started');
const started = (extra) => ({ ...copy(STARTED), ...extra });
const heldFromStarted = (extra) => ({ ...copy(STARTED), kind: 'held', text: 'a question', ...extra });
const heldEvent = (extra) => { const e = heldFromStarted(extra); for (const k of ['try', 'due', 'station', 'step']) delete e[k]; return e; };
const okOf = (e) => validateEvent(e).ok;

test('AC12.1: validateEvent accepts branchState, conflictFiles, cause and behindVisits', () => {
  assert.deepStrictEqual([...BRANCH_STATES], ['current', 'behind', 'brought-up-to-date', 'conflict', 'update-failed', 'unread']);
  for (const branchState of BRANCH_STATES) {
    const extra = { branchState };
    if (BRANCH_CAUSES[branchState]) extra.cause = BRANCH_CAUSES[branchState][0];
    if (branchState === 'conflict') extra.conflictFiles = 2;
    assert.strictEqual(okOf(started(extra)), true, branchState);
  }
  for (const cause of BRANCH_CAUSES['update-failed']) assert.strictEqual(okOf(started({ branchState: 'update-failed', cause })), true, cause);
  for (const cause of BRANCH_CAUSES.unread) assert.strictEqual(okOf(started({ branchState: 'unread', cause })), true, cause);
  assert.strictEqual(okOf(heldEvent({ behindVisits: 0 })), true);
  assert.deepStrictEqual([...BEHIND_STATES], ['behind', 'brought-up-to-date', 'conflict', 'update-failed']);
});

test('AC12.2: validateEvent refuses a branch field outside its rule', () => {
  assert.strictEqual(okOf(started({ branchState: 'stale' })), false);
  for (const conflictFiles of [0, 1.5, '2']) assert.strictEqual(okOf(started({ branchState: 'conflict', conflictFiles })), false, String(conflictFiles));
  assert.strictEqual(okOf(started({ branchState: 'conflict' })), false, 'conflict needs conflictFiles');
  assert.strictEqual(okOf(started({ branchState: 'behind', conflictFiles: 1 })), false);
  assert.strictEqual(okOf(started({ conflictFiles: 1 })), false, 'conflictFiles without branchState');
  for (const behindVisits of [-1, 2.5]) assert.strictEqual(okOf(heldEvent({ behindVisits })), false, String(behindVisits));
  assert.strictEqual(okOf(started({ branchState: 'update-failed', cause: 'fetch-failed' })), false);
  assert.strictEqual(okOf(started({ branchState: 'unread', cause: 'moved' })), false);
  assert.strictEqual(okOf(started({ branchState: 'update-failed' })), false, 'update-failed needs a cause');
  assert.strictEqual(okOf(started({ branchState: 'current', cause: 'moved' })), false);
});

test('AC12.3: cause on an event without branchState keeps the existing rules', () => {
  const waiting = { ...copy(STARTED), kind: 'waiting', reason: 'setup', cause: 'credential' };
  delete waiting.station; delete waiting.step; delete waiting.try; delete waiting.due;
  const w = validateEvent(waiting);
  assert.strictEqual(w.ok, true, w.errors && w.errors.join('; '));
  const h = validateEvent(heldEvent({ reason: 'gap', cause: 'tests-failed' }));
  assert.strictEqual(h.ok, true, h.errors && h.errors.join('; '));
});

test('SETTING_NAMES ends with branches-up-to-date and a decided set event naming it validates', () => {
  assert.strictEqual(SETTING_NAMES[SETTING_NAMES.length - 1], 'branches-up-to-date');
  const base = EVENTS.find((e) => e.decision === 'set');
  const e = { ...copy(base), setting: 'branches-up-to-date', value: 'on rule 1', item: null };
  const r = validateEvent(e);
  assert.strictEqual(r.ok, true, r.errors && r.errors.join('; '));
});

const CHECKPOINTS = require(path.join(LIB, 'engine', 'checkpoint'));
test('AC10.5: a checkpoint without branchVisits reads as the zero value', () => {
  assert.deepStrictEqual(CHECKPOINTS.branchVisitsOf({}), { behind: 0, updated: false, conflictFiles: null });
  assert.deepStrictEqual(CHECKPOINTS.BRANCH_VISITS_ZERO, { behind: 0, updated: false, conflictFiles: null });
  assert.ok(Object.isFrozen(CHECKPOINTS.BRANCH_VISITS_ZERO));
  const withVisits = { branchVisits: { behind: 3, updated: true, conflictFiles: 2 } };
  assert.deepStrictEqual(CHECKPOINTS.branchVisitsOf(withVisits), withVisits.branchVisits);
});

test('foldBranchVisit counts behind visits, remembers an update and keeps the newest conflict', () => {
  const { foldBranchVisit, BRANCH_VISITS_ZERO } = CHECKPOINTS;
  let v = foldBranchVisit(BRANCH_VISITS_ZERO, { branchState: 'behind' });
  v = foldBranchVisit(v, { branchState: 'brought-up-to-date' });
  v = foldBranchVisit(v, { branchState: 'current' });
  assert.deepStrictEqual(v, { behind: 2, updated: true, conflictFiles: null });
  v = foldBranchVisit(v, { branchState: 'conflict', conflictFiles: 3 });
  assert.deepStrictEqual(v, { behind: 3, updated: true, conflictFiles: 3 });
  v = foldBranchVisit(v, { branchState: 'unread', cause: 'error' });
  assert.deepStrictEqual(v, { behind: 3, updated: true, conflictFiles: null });
  assert.deepStrictEqual(foldBranchVisit(BRANCH_VISITS_ZERO, { branchState: 'behind' }, { remembered: true }), { behind: 1, updated: true, conflictFiles: null });
  assert.deepStrictEqual(foldBranchVisit(BRANCH_VISITS_ZERO, { branchState: 'conflict' }), { behind: 1, updated: false, conflictFiles: null }, 'a conflict without a size folds to null');
  assert.deepStrictEqual(BRANCH_VISITS_ZERO, { behind: 0, updated: false, conflictFiles: null }, 'the zero value is not mutated');
});

test('checkpointErrors refuses malformed branchVisits, branchUpdate and branchVisit and accepts well-formed ones', () => {
  const errs = (extra) => CHECKPOINTS.checkpointErrors({ ...copy(CHECKPOINT), ...extra });
  assert.deepStrictEqual(errs({}), []);
  assert.deepStrictEqual(errs({ branchVisits: { behind: 1, updated: true, conflictFiles: 2 }, branchUpdate: { commit: 'abc' }, branchVisit: { visit: 1, fields: { branchState: 'conflict', conflictFiles: 2 } } }), []);
  assert.deepStrictEqual(errs({ branchUpdate: null, branchVisit: null }), []);
  assert.ok(errs({ branchVisits: { behind: -1, updated: false, conflictFiles: null } }).some((m) => m.startsWith('branchVisits')));
  assert.ok(errs({ branchVisits: { behind: 0, updated: false, conflictFiles: 0 } }).some((m) => m.startsWith('branchVisits')));
  assert.ok(errs({ branchUpdate: { commit: 3 } }).some((m) => m.startsWith('branchUpdate')));
  assert.ok(errs({ branchVisit: { visit: 1, fields: {} } }).some((m) => m.startsWith('branchVisit')));
  assert.ok(errs({ branchVisit: { visit: 1, fields: { branchState: 'behind', cause: 'moved' } } }).some((m) => m.startsWith('branchVisit')), 'a cause no state takes');
  assert.ok(errs({ branchVisit: { visit: 0, fields: { branchState: 'behind' } } }).some((m) => m.startsWith('branchVisit')), 'visit 0');
  assert.ok(errs({ branchVisit: { visit: 1, fields: { branchState: 'conflict' } } }).some((m) => m.startsWith('branchVisit')), 'conflict without conflictFiles');
});

test('AC10.1 AC10.2 AC10.3: validateEvent takes a held event with or without about and refuses each bad about', () => {
  const base = copy(EVENTS.find((e) => e.kind === 'held' && !('about' in e)));
  assert.deepStrictEqual(validateEvent(base), { ok: true, errors: [] }, 'no about: an older engine\'s event');
  const full = { title: 'T', card: { did: 'd', decided: 'x', open: 'o', status: 'gap' }, reading: 'r', reviewerNote: 'n', openNotes: 2 };
  const accepted = { 'all keys': full, 'an unknown key': { ...full, extra: 1 }, 'card null': { ...full, card: null } };
  for (const [name, about] of Object.entries(accepted)) assert.deepStrictEqual(validateEvent({ ...base, about }), { ok: true, errors: [] }, name);
  const refused = [
    ['about', 'x'], ['title', { ...full, title: 3 }], ['card', { ...full, card: 'x' }], ['card.did', { ...full, card: { did: 4 } }],
    ['card.status', { ...full, card: { status: 'done-ish' } }], ['reading', { ...full, reading: 1 }],
    ['reviewerNote', { ...full, reviewerNote: null }], ['openNotes', { ...full, openNotes: 0 }], ['openNotes', { ...full, openNotes: 1.5 }],
  ];
  for (const [field, about] of refused) {
    const out = validateEvent({ ...base, about });
    assert.strictEqual(out.ok, false, field + ' ' + JSON.stringify(about));
    assert.ok(out.errors.some((e) => e.includes(field)), field + ' named in ' + JSON.stringify(out.errors));
  }
  assert.deepStrictEqual(ABOUT_KEYS, ['title', 'card', 'reading', 'reviewerNote', 'openNotes']);
  assert.deepStrictEqual(ABOUT_CARD_KEYS, ['did', 'decided', 'open', 'status']);
  assert.deepStrictEqual(aboutErrors(full), []);
});

// #7020: the medium route's task of a visit and the plan's task count
const taskBase = { v: 2, key: 'k'.repeat(16), at: '2026-12-10T10:00:00.000Z', repo: 'o/r', item: 7010, order: null, account: 'a1' };
const taskStarted = { ...taskBase, kind: 'started', station: 'build', step: 'task', try: 1, due: '2026-12-10T10:20:00Z' };
const taskFinished = (step) => ({ ...taskBase, kind: 'finished', station: step === 'task' ? 'build' : 'plan', step, try: 1, outcome: 'passed', ...(step === 'check' ? {} : { worker: lineOf('finished', 'build', 'implement').worker }) }); // the shipped data's build.task, plan.write and plan.split are worker steps
const taskSentBack = { ...taskBase, kind: 'sent-back', to: 'build', reason: 'tests-failed' };
const taskHeld = { ...taskBase, kind: 'held', text: 't' };

test('task and tasks are pinned types', () => {
  assert.deepStrictEqual(FIELD_TYPES.event.task, ['object']);
  assert.deepStrictEqual(FIELD_TYPES.event.tasks, ['integer']);
});

test('a task on started, finished and sent-back passes, and an extra key passes', () => {
  for (const base of [taskStarted, taskFinished('task'), taskSentBack]) {
    assert.deepStrictEqual(validateEvent({ ...base, task: { n: 2, of: 5 } }), { ok: true, errors: [] });
    assert.deepStrictEqual(validateEvent({ ...base, task: { n: 2, of: 5, title: 'x' } }), { ok: true, errors: [] });
  }
});

test('a bad task fails, naming the field', () => {
  for (const task of [{ n: 6, of: 5 }, { n: 0, of: 5 }, { n: 2 }, 3, [2, 5], null, { n: '2', of: 5 }, { n: 2, of: 2.5 }]) {
    const r = validateEvent({ ...taskStarted, task });
    assert.strictEqual(r.ok, false, JSON.stringify(task));
    assert.ok(r.errors.some((m) => m.startsWith('task')), JSON.stringify(task) + ' ' + r.errors);
  }
  const has = (task, msg) => assert.ok(validateEvent({ ...taskStarted, task }).errors.includes(msg), msg);
  has({ n: 6, of: 5 }, 'task.n must not exceed task.of');
  has({ n: 0, of: 5 }, 'task.n must be a positive integer');
  has({ n: 2 }, 'task.of must be a positive integer');
  has(3, 'task must be object');
});

test('task on a held event fails', () => {
  assert.ok(validateEvent({ ...taskHeld, task: { n: 1, of: 2 } }).errors.includes('task is allowed only on started, finished and sent-back events'));
});

test('tasks rides only on a finished event at plan.write or plan.split', () => {
  for (const step of ['write', 'split']) assert.deepStrictEqual(validateEvent({ ...taskFinished(step), tasks: 4 }), { ok: true, errors: [] });
  assert.ok(validateEvent({ ...taskFinished('write'), tasks: 0 }).errors.includes('tasks must be a positive integer'));
  const only = 'tasks is allowed only on a finished event at plan.write or plan.split';
  for (const e of [taskStarted, taskFinished('task'), taskFinished('check')]) {
    assert.ok(validateEvent({ ...e, tasks: 4 }).errors.includes(only), e.step);
  }
});

// #7024: the medium route's review read leaves the change's files it did not read
const readFinished = () => ({ ...copy(EVENTS.find((e) => e.kind === 'finished' && e.station === 'review' && e.step === 'read')) });

test('AC5.1: a cut read\'s finished event at review.read carries left and validates', () => {
  assert.deepStrictEqual(FIELD_TYPES.event.left, ['array']);
  assert.deepStrictEqual(validateEvent({ ...readFinished(), left: ['src/b.js'] }), { ok: true, errors: [] });
  assert.deepStrictEqual(validateEvent({ ...readFinished(), left: [] }), { ok: true, errors: [] });
});

test('AC5.2: validateEvent fails left: "x" and left: [3], naming left', () => {
  for (const left of ['x', [3], [null], {}]) {
    const r = validateEvent({ ...readFinished(), left });
    assert.strictEqual(r.ok, false, JSON.stringify(left));
    assert.ok(r.errors.some((m) => m.startsWith('left')), JSON.stringify(left) + ' ' + r.errors);
  }
});

test('left is allowed only on a finished event at review.read', () => {
  const only = 'left is allowed only on a finished event at review.read';
  assert.ok(validateEvent({ ...taskStarted, left: ['a'] }).errors.includes(only));
  assert.ok(validateEvent({ ...readFinished(), step: 'facts', left: ['a'] }).errors.includes(only));
  assert.ok(validateEvent({ ...taskFinished('task'), left: ['a'] }).errors.includes(only));
});

// ---- validatePlan (#7021) ----
const planTask = (n, over = {}) => ({ n, title: 'Task ' + n, files: ['plugin/a.js'], doneWhen: [1], tests: ['tests/a.test.js'], after: [], needs: [], ...over });
const planOf = (count, over = {}) => ({ v: 1, tasks: Array.from({ length: count }, (_, i) => planTask(i + 1)), ...over });
const planErrors = (plan, opts = { doneWhenCount: 4 }) => validatePlan(plan, opts).errors;

test('validatePlan accepts a 9-task plan and a known needs word', () => {
  assert.deepStrictEqual(validatePlan(planOf(9), { doneWhenCount: 4 }), { ok: true, errors: [] });
  const plan = planOf(1);
  plan.tasks[0].needs = [{ word: 'network', words: 'to add the package yaml', doneWhen: [] }];
  assert.strictEqual(validatePlan(plan, { doneWhenCount: 4 }).ok, true);
});

test('validatePlan rejects an unknown needs word', () => {
  const plan = planOf(1);
  plan.tasks[0].needs = [{ word: 'shell', words: 'x', doneWhen: [] }];
  const res = validatePlan(plan, { doneWhenCount: 4 });
  assert.strictEqual(res.ok, false);
  assert.ok(res.errors.some((e) => /shell/.test(e) && /tasks\[0\]\.needs\[0\]\.word/.test(e)), res.errors.join('\n'));
});

test('validatePlan names the field path of each error', () => {
  const plan = planOf(2);
  plan.tasks[1].after = [3];
  assert.ok(planErrors(plan).some((e) => /tasks\[1\]\.after/.test(e)));
  const gap = planOf(2);
  gap.tasks[1].n = 3;
  assert.ok(planErrors(gap).some((e) => /tasks\[1\]\.n/.test(e)));
  const range = planOf(1);
  range.tasks[0].doneWhen = [5];
  assert.ok(planErrors(range).some((e) => /tasks\[0\]\.doneWhen/.test(e)));
  for (const bad of ['../x', '/abs', 'a/../b', '', 'a\\..\\b']) {
    const p = planOf(1);
    p.tasks[0].files = [bad];
    assert.ok(planErrors(p).some((e) => /tasks\[0\]\.files/.test(e)), bad);
  }
});

test('validatePlan refuses a Windows absolute file (a drive or a leading backslash), as the key-file read does, and keeps a relative one', () => {
  for (const bad of ['C:\\x', 'C:/x', 'c:x', '\\x', '\\\\server\\share\\x']) {
    const p = planOf(1);
    p.tasks[0].files = [bad];
    assert.ok(planErrors(p).some((e) => /tasks\[0\]\.files\[0\] must be a repository-relative path/.test(e)), bad);
  }
  for (const good of ['src/a.js', 'src\\a.js', 'docs/a:b.md', '.github/x.yml']) {
    const p = planOf(1);
    p.tasks[0].files = [good];
    assert.strictEqual(validatePlan(p, { doneWhenCount: 4 }).ok, true, good);
  }
});

test('validatePlan checks the version, tasks, title length and plan size', () => {
  assert.strictEqual(validatePlan({ v: 2 }, { doneWhenCount: 4 }).ok, false);
  assert.strictEqual(validatePlan('x').ok, false);
  const long = planOf(1);
  long.tasks[0].title = 'x'.repeat(PLAN_TITLE_MAX + 1);
  assert.ok(planErrors(long).some((e) => /title/.test(e)));
  const big = planOf(1);
  big.tasks[0].title = 'x'.repeat(PLAN_TITLE_MAX);
  big.tasks[0].tests = ['t'.repeat(16000)];
  assert.ok(validatePlan(big, { doneWhenCount: 4, planLimit: 16000 }).errors.some((e) => /plan/.test(e)));
  assert.strictEqual(validatePlan(big, { doneWhenCount: 4 }).ok, true);
});

test('validatePlan rejects extra task keys, long needs words and bad needs doneWhen', () => {
  const extra = planOf(1);
  extra.tasks[0].extra = 1;
  assert.ok(planErrors(extra).some((e) => /tasks\[0\]\.extra/.test(e)));
  const need = planOf(1);
  need.tasks[0].needs = [{ word: 'tool', words: 'w'.repeat(301), doneWhen: [9] }];
  const errs = planErrors(need);
  assert.ok(errs.some((e) => /needs\[0\]\.words/.test(e)));
  assert.ok(errs.some((e) => /needs\[0\]\.doneWhen/.test(e)));
});

test('validatePlan rejects unknown plan and need keys', () => {
  assert.ok(planErrors({ ...planOf(1), extra: 1 }).some((e) => /extra/.test(e)));
  const need = planOf(1);
  need.tasks[0].needs = [{ word: 'tool', words: 'x', doneWhen: [], extra: 1 }];
  assert.ok(planErrors(need).some((e) => /needs\[0\]\.extra/.test(e)));
});

test('validatePlan names a missing doneWhenCount once', () => {
  const plan = planOf(2);
  for (const opts of [undefined, {}, { doneWhenCount: -1 }, { doneWhenCount: 2.5 }]) {
    const errs = validatePlan(plan, opts).errors;
    assert.deepStrictEqual(errs, ['doneWhenCount must be a non-negative integer']);
  }
});

test('validatePlan accepts a plan exactly planLimit characters long', () => {
  const plan = planOf(1);
  const size = JSON.stringify(plan).length;
  assert.strictEqual(validatePlan(plan, { doneWhenCount: 4, planLimit: size }).ok, true);
  assert.strictEqual(validatePlan(plan, { doneWhenCount: 4, planLimit: size - 1 }).ok, false);
});

test('#7019: a decided accept may carry editsLeft, an integer of at least 0; on any other event, or below 0, it is refused; the example accept line carries 0', () => {
  const accept = { ...copy(lineOf('decided')), decision: 'accept' };
  for (const n of [0, 2]) assert.strictEqual(validateEvent({ ...accept, editsLeft: n }).ok, true, String(n));
  assert.strictEqual(lineOf('decided').editsLeft, 0, 'the shipped example shows the field');
  assert.deepStrictEqual(validateEvent({ ...accept, editsLeft: -1 }).errors, ['editsLeft must be an integer of at least 0']);
  assert.strictEqual(validateEvent({ ...accept, editsLeft: '1' }).ok, false);
  assert.deepStrictEqual(validateEvent({ ...accept, decision: 'change', editsLeft: 1 }).errors, ['editsLeft is allowed only on a decided event with decision accept']);
});
