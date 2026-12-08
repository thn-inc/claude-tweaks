'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'init');
const {
  mergeIntoExisting, starterApply, serializeLike, keysNeedingCi,
} = require(path.join(LIB, 'declaration-apply.js'));

const BASE = { checks: { tests: 'node --test' }, rules: [] };
const row = (suite, workflow = 'ci.yml', job = 'verify') => ({ suite, workflow, job });

test('mergeIntoExisting adds a source for each proposed suite with none, and never touches a sourced one', () => {
  const raw = { ...BASE, ci: { a: { workflow: 'other.yml', job: 'mine', waitSeconds: 60 } } };
  const r = mergeIntoExisting({ raw, named: new Set(['ci']), proposed: [row('a'), row('b')] });
  assert.deepEqual(r.next.ci, { a: { workflow: 'other.yml', job: 'mine', waitSeconds: 60 }, b: { workflow: 'ci.yml', job: 'verify' } });
  assert.deepEqual(r.additions, [{
    id: 'ci.b', suite: 'b', workflow: 'ci.yml', job: 'verify',
  }]);
  assert.deepEqual(r.needsCi, []);
  assert.deepEqual(raw.ci, { a: { workflow: 'other.yml', job: 'mine', waitSeconds: 60 } }, 'raw is not mutated');
});

test('mergeIntoExisting reads only own suites: a suite named after an Object.prototype member is not already sourced', () => {
  for (const suite of ['constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
    const r = mergeIntoExisting({ raw: { ...BASE, ci: {} }, named: new Set(['ci']), proposed: [row(suite)] });
    assert.deepEqual(r.additions.map((a) => a.id), [`ci.${suite}`], suite);
    assert.ok(Object.hasOwn(r.next.ci, suite), suite);
  }
});

test('mergeIntoExisting adds localRuns and ciSkipped only when absent, after the ci sources', () => {
  const raw = { ...BASE, ci: { t: { workflow: 'ci.yml', job: 'verify' } }, ciSkipped: 'not-needed' };
  const r = mergeIntoExisting({ raw, named: new Set(['ci', 'localRuns', 'ciSkipped']), proposed: [row('u')] });
  assert.deepEqual(r.additions.map((a) => a.id), ['ci.u', 'localRuns']);
  assert.deepEqual(r.additions[1], { id: 'localRuns', value: 'on-request' });
  assert.equal(r.next.localRuns, 'on-request');
  assert.equal(r.next.ciSkipped, 'not-needed');
  assert.deepEqual(Object.keys(r.next), ['checks', 'rules', 'ci', 'ciSkipped', 'localRuns']);
});

test('mergeIntoExisting adds draftPr after ciSkipped only when absent', () => {
  const raw = { ...BASE, ci: { t: { workflow: 'ci.yml', job: 'verify' } }, ciSkipped: 'not-needed' };
  const r = mergeIntoExisting({ raw, named: new Set(['draftPr']), proposed: [] });
  assert.deepEqual(r.additions, [{ id: 'draftPr', value: 'mark-ready' }]);
  assert.deepEqual(Object.keys(r.next), ['checks', 'rules', 'ci', 'ciSkipped', 'draftPr']);
  const present = mergeIntoExisting({ raw: { ...raw, draftPr: 'mark-ready' }, named: new Set(['draftPr']), proposed: [] });
  assert.deepEqual([present.needsCi, present.additions], [[], []]);
});

test('mergeIntoExisting with no ci block to show for it reports the keys needing one and adds nothing', () => {
  const r = mergeIntoExisting({ raw: BASE, named: new Set(['localRuns', 'ciSkipped']), proposed: [row('t')] });
  assert.deepEqual(r.needsCi, ['localRuns', 'ciSkipped']);
  assert.deepEqual(r.additions, []);
  assert.equal(r.next, BASE);
  const viaCi = mergeIntoExisting({ raw: BASE, named: new Set(['ci', 'localRuns']), proposed: [row('t')] });
  assert.deepEqual(viaCi.needsCi, []);
  assert.deepEqual(viaCi.additions.map((a) => a.id), ['ci.t', 'localRuns']);
  const present = mergeIntoExisting({ raw: { ...BASE, localRuns: 'on-request' }, named: new Set(['localRuns']), proposed: [] });
  assert.deepEqual([present.needsCi, present.additions], [[], []]);
});

test('starterApply builds the sources map and applied ids, or the keys needing a ci block', () => {
  assert.deepEqual(starterApply({ named: new Set(['ci', 'localRuns']), proposed: [row('t')] }), {
    sources: { t: { workflow: 'ci.yml', job: 'verify' } }, needsCi: [], applied: ['ci.t', 'localRuns'],
  });
  assert.deepEqual(starterApply({ named: new Set(['ci', 'ciSkipped']), proposed: [] }), { sources: {}, needsCi: ['ciSkipped'], applied: [] });
  assert.deepEqual(starterApply({ named: new Set(['ci']), proposed: [] }), { sources: {}, needsCi: [], applied: [] });
});

test('keysNeedingCi lists the named ci-dependent keys only when there is no ci block', () => {
  assert.deepEqual(keysNeedingCi(new Set(['ci', 'localRuns', 'ciSkipped']), false), ['localRuns', 'ciSkipped']);
  assert.deepEqual(keysNeedingCi(new Set(['localRuns']), true), []);
});

test('keysNeedingCi lists draftPr without a ci block', () => {
  assert.deepEqual(keysNeedingCi(new Set(['draftPr']), false), ['draftPr']);
  assert.deepEqual(keysNeedingCi(new Set(['draftPr']), true), []);
});

test('serializeLike keeps indentation, CRLF and the trailing newline; mixed endings become LF', () => {
  const v = { a: { b: 1 } };
  assert.equal(serializeLike(JSON.stringify(v, null, 4))(v), JSON.stringify(v, null, 4));
  assert.equal(serializeLike(`${JSON.stringify(v, null, '\t')}\n`)(v), `${JSON.stringify(v, null, '\t')}\n`);
  assert.equal(serializeLike(`${JSON.stringify(v)}\n`)(v), `${JSON.stringify(v, null, 2)}\n`);
  const crlf = `${JSON.stringify(v, null, 2).replace(/\n/g, '\r\n')}\r\n`;
  assert.equal(serializeLike(crlf)(v), crlf);
  const mixed = crlf.replace('\r\n', '\n');
  assert.equal(serializeLike(mixed)(v), `${JSON.stringify(v, null, 2)}\n`);
});
