'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');

const modPath = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine', 'base-failed-marker');
const { CHANGED_VALUES, markerLine, hasBaseFailedMarker, parseBaseFailedMarker } = require(modPath);

const SHA40 = 'a0f99e6c1b2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f';

test('AC1.1: markerLine main is exact; the reader finds it among other lines, with CRLF and leading spaces', () => {
  const line = markerLine('claude-tweaks', SHA40, 'main');
  assert.equal(line, '<!-- engine-base-failed claude-tweaks a0f99e6 main -->');
  assert.equal(hasBaseFailedMarker(`Main fails.\n\n${line}\nmore text`), true);
  assert.equal(hasBaseFailedMarker(`Main fails.\r\n   ${line}\r\nmore\r\n`), true);
  assert.equal(hasBaseFailedMarker(`x\n${line} \t\ny`), true, 'trailing whitespace is trimmed');
});

test('AC2.1: markerLine cannot-tell is exact and read', () => {
  const line = markerLine('claude-tweaks', SHA40, 'cannot-tell');
  assert.equal(line, '<!-- engine-base-failed claude-tweaks a0f99e6 cannot-tell -->');
  assert.equal(hasBaseFailedMarker(`a\n${line}\n`), true);
});

test('AC3.1: round trip for every value and sha lengths 7, 12, 40', () => {
  assert.deepEqual([...CHANGED_VALUES], ['main', 'machine', 'cannot-tell']);
  assert.ok(Object.isFrozen(CHANGED_VALUES));
  for (const v of CHANGED_VALUES) {
    for (const sha of [SHA40.slice(0, 7), SHA40.slice(0, 12), SHA40]) {
      assert.equal(hasBaseFailedMarker(markerLine('claude-tweaks', sha, v)), true, `${v} ${sha.length}`);
    }
  }
});

test('AC3.2: markerLine throws on a 6-char, an uppercase and a non-hex sha', () => {
  for (const sha of ['a0f99e', 'A0F99E6', 'a0f99e6z']) {
    assert.throws(() => markerLine('claude-tweaks', sha, 'main'), TypeError, sha);
  }
});

test('markerLine throws on an unknown changed value and a bad repository name', () => {
  for (const v of ['other', 'Main', '']) {
    assert.throws(() => markerLine('claude-tweaks', SHA40, v), TypeError, v);
  }
  for (const repo of ['claude tweaks', 'a/b', '']) {
    assert.throws(() => markerLine(repo, SHA40, 'main'), TypeError, repo);
  }
  assert.throws(() => markerLine(5, SHA40, 'main'), TypeError);
  assert.throws(() => markerLine('claude-tweaks', 5, 'main'), TypeError);
  assert.throws(() => markerLine('claude-tweaks', SHA40, 5), TypeError);
});

test('AC4.1: the module source requires only node: built-ins', () => {
  const src = readText(modPath + '.js');
  const specifiers = (s) => [...s.matchAll(/require\(\s*(['"`])([^'"`]+)\1\s*\)/g)].map((m) => m[2]);
  for (const spec of specifiers(src)) assert.ok(spec.startsWith('node:'), spec);
  const control = specifiers(src + "\nrequire('../engine/admit');");
  assert.ok(control.some((s) => !s.startsWith('node:')), 'collector sees a non-node: specifier');
});

test('the reader accepts exactly CHANGED_VALUES and the source holds no second hand-typed copy', () => {
  for (const v of CHANGED_VALUES) {
    assert.equal(hasBaseFailedMarker(`<!-- engine-base-failed r a0f99e6 ${v} -->`), true, v);
  }
  assert.equal(hasBaseFailedMarker('<!-- engine-base-failed r a0f99e6 other -->'), false);
  const src = readText(modPath + '.js');
  assert.ok(!/main\|machine|machine\|cannot-tell/.test(src), 'no hand-typed alternation');
});

test('AC7.1: the reader refuses an inline marker, an unknown value, a non-string body and another engine marker', () => {
  const cases = [
    'see <!-- engine-base-failed claude-tweaks a0f99e6 main --> here',
    '<!-- engine-base-failed claude-tweaks a0f99e6 other -->',
    '<!-- engine-base-failed claude-tweaks A0F99E6 main -->',
    undefined,
    null,
    42,
    {},
    '<!-- engine-question claude-tweaks#5 q1 test -->',
  ];
  for (const body of cases) assert.equal(hasBaseFailedMarker(body), false, String(body));
});

test('parseBaseFailedMarker reads what markerLine writes, for all three values', () => {
  for (const v of CHANGED_VALUES) {
    const line = markerLine('claude-tweaks', 'a0f99e6123', v);
    assert.deepEqual(parseBaseFailedMarker(line), { repoName: 'claude-tweaks', sha: 'a0f99e6', changed: v }, v);
    assert.equal(hasBaseFailedMarker(line), true, v);
  }
  assert.equal(parseBaseFailedMarker('<!-- engine-base-failed x a0f99e6 later -->'), null);
  assert.equal(parseBaseFailedMarker('text'), null);
});
