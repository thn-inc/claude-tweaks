'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkBlockers, uncarriedPairs, FLAGS } = require('../../../plugin/bin/lib/design-session/blocker-check');

const P = 'plugin/bin/lib/x/';
function unit(name, keyFiles, { risk = 'low', body = '' } = {}) {
  return { name, risk, body, keyFiles: keyFiles.map(([path, change = 'modify']) => ({ path, change })) };
}
function row(part, other, kind, blocks, needs = '') {
  return { part, other, kind, blocks, why: blocks === 'yes' ? 'w' : '', needs };
}
const flagsOf = (rows, units, flag) => checkBlockers({ rows, units }).flags.filter((f) => f.flag === flag);

test('AC1.1: collide is raised for a Blocks: no row sharing a file Needs does not name', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no')], units, 'collide').length, 1);
});
test('AC1.1: collide is not raised when the parts share no file', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}b.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no')], units, 'collide').length, 0);
});
test('AC1.1: maybe-code is raised when the later interface part changes a file the earlier creates', () => {
  const units = [unit('A', [[`${P}a.js`, 'new']]), unit('B', [[`${P}a.js`, 'modify']])];
  assert.equal(flagsOf([row('B', 'A', 'interface', 'yes')], units, 'maybe-code').length, 1);
});
test('AC1.1: maybe-code is not raised when the later part only creates its own files', () => {
  const units = [unit('A', [[`${P}a.js`, 'new']]), unit('B', [[`${P}b.js`, 'new']])];
  assert.equal(flagsOf([row('B', 'A', 'interface', 'yes')], units, 'maybe-code').length, 0);
});
test('AC1.1: maybe-loose is raised when the later code part names nothing the earlier touches', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}b.js`]], { body: 'does other things' })];
  assert.equal(flagsOf([row('B', 'A', 'code', 'yes')], units, 'maybe-loose').length, 1);
});
test('AC1.1: maybe-loose is not raised when the later body names the earlier\'s file', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}b.js`]], { body: 'calls a.js' })];
  assert.equal(flagsOf([row('B', 'A', 'code', 'yes')], units, 'maybe-loose').length, 0);
});
test('AC1.1: no-overlap is raised for an overlap row whose parts share no file', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}b.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'yes')], units, 'no-overlap').length, 1);
});
test('AC1.1: no-overlap is not raised when they share one', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'yes')], units, 'no-overlap').length, 0);
});
test('AC1.1: high-risk-beside is raised for a Blocks: no row with a risk high part', () => {
  const units = [unit('A', [[`${P}a.js`]], { risk: 'high' }), unit('B', [[`${P}b.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no')], units, 'high-risk-beside').length, 1);
});
test('AC1.1: high-risk-beside is not raised when both parts are low', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}b.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no')], units, 'high-risk-beside').length, 0);
});
test('AC2.1: a Blocks: no row whose Needs names the one shared file raises no collide', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no', 'a.js stays stable')], units, 'collide').length, 0);
});
test('AC2.2: the same row with that file missing from Needs raises collide', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no', 'nothing relevant')], units, 'collide').length, 1);
});
test('collide is raised when one part changes a file the other creates, even if Needs names it', () => {
  const units = [unit('A', [[`${P}a.js`, 'new']]), unit('B', [[`${P}a.js`, 'modify']])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no', 'a.js')], units, 'collide').length, 1);
});
test('collide is raised when both parts create the same file, even if Needs names it', () => {
  const units = [unit('A', [[`${P}a.js`, 'new']]), unit('B', [[`${P}a.js`, 'new']])];
  const hits = flagsOf([row('B', 'A', 'overlap', 'no', 'a.js')], units, 'collide');
  assert.equal(hits.length, 1);
  assert.match(hits[0].evidence, /one part changes what the other creates/);
});
test('collide: both parts modifying the file with Needs naming it stays clean', () => {
  const units = [unit('A', [[`${P}a.js`, 'modify']]), unit('B', [[`${P}a.js`, 'modify']])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no', 'a.js')], units, 'collide').length, 0);
});
test('a sentence-final full stop after the file name still names it', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no', 'updates a.js.')], units, 'collide').length, 0);
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no', 'updates a.js. Then more')], units, 'collide').length, 0);
});
test('a dot continuing the name is still not a boundary: a.js.bak does not name a.js', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no', 'a.js.bak')], units, 'collide').length, 1);
});
test('AC3.1: a Blocks: no row with a risk high part is listed as high-risk-beside when no other flag applies', () => {
  const units = [unit('A', [[`${P}a.js`]], { risk: 'high' }), unit('B', [[`${P}a.js`]])];
  const { flags } = checkBlockers({ rows: [row('B', 'A', 'overlap', 'no', 'a.js')], units });
  assert.equal(flags.length, 1);
  assert.equal(flags[0].flag, 'high-risk-beside');
});
test('directory entries are ignored', () => {
  const units = [unit('A', [['plugin/skills/'], [`${P}a.js`]]), unit('B', [['plugin/skills/'], [`${P}b.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'yes')], units, 'no-overlap').length, 1);
  assert.deepEqual(uncarriedPairs(units, []), []);
});
test('a unit whose only key file is a directory counts as having no key files', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [['plugin/skills/']])];
  const r = checkBlockers({ rows: [row('B', 'A', 'overlap', 'yes')], units });
  assert.deepEqual(r.noKeyFiles, ['B']);
  assert.deepEqual(r.flags, []);
});
test('a base name only counts when token-bounded: data.js does not name a.js', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no', 'data.js')], units, 'collide').length, 1);
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'no', '`a.js`')], units, 'collide').length, 0);
});
test('flag fields carry the row and evidence names the shared file', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`]])];
  const [f] = checkBlockers({ rows: [row('B', 'A', 'overlap', 'no')], units }).flags;
  assert.equal(f.part, 'B');
  assert.equal(f.other, 'A');
  assert.equal(f.kind, 'overlap');
  assert.equal(f.blocks, 'no');
  assert.ok(f.evidence.includes(`${P}a.js`));
});
test('maybe-loose is not raised when the later key-file path names the earlier file', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`]], { body: 'nothing' })];
  assert.equal(flagsOf([row('B', 'A', 'code', 'yes')], units, 'maybe-loose').length, 0);
});
test('maybe-code needs an interface row with Blocks: yes', () => {
  const units = [unit('A', [[`${P}a.js`, 'new']]), unit('B', [[`${P}a.js`, 'modify']])];
  assert.equal(flagsOf([row('B', 'A', 'interface', 'no', 'a.js')], units, 'maybe-code').length, 0);
  assert.equal(flagsOf([row('B', 'A', 'code', 'yes')], units, 'maybe-code').length, 0);
});
test('high-risk-beside is not raised on a Blocks: yes row', () => {
  const units = [unit('A', [[`${P}a.js`]], { risk: 'high' }), unit('B', [[`${P}b.js`]])];
  assert.equal(flagsOf([row('B', 'A', 'overlap', 'yes')], units, 'high-risk-beside').length, 0);
});
test('FLAGS is the ordered list', () => {
  assert.deepStrictEqual(FLAGS, ['collide', 'maybe-code', 'maybe-loose', 'no-overlap', 'high-risk-beside']);
});
test('a row naming an undrafted part is skipped and named', () => {
  const r = checkBlockers({ rows: [row('Z', 'A', 'overlap', 'no')], units: [unit('A', [[`${P}a.js`]])] });
  assert.deepEqual(r.unmatched, [{ part: 'Z', other: 'A' }]);
  assert.equal(r.checked, 0);
  assert.equal(r.flagged, 0);
});
test('a part with no key files is named and raises no file flag', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [])];
  const r = checkBlockers({ rows: [row('B', 'A', 'overlap', 'yes')], units });
  assert.deepEqual(r.noKeyFiles, ['B']);
  assert.deepEqual(r.flags, []);
  const hi = [unit('A', [[`${P}a.js`]], { risk: 'high' }), unit('B', [])];
  const r2 = checkBlockers({ rows: [row('B', 'A', 'overlap', 'no')], units: hi });
  assert.deepEqual(r2.flags.map((f) => f.flag), ['high-risk-beside']);
});
test('one row raises several flags, each listed', () => {
  const units = [unit('A', [[`${P}a.js`]], { risk: 'high' }), unit('B', [[`${P}a.js`]])];
  const r = checkBlockers({ rows: [row('B', 'A', 'overlap', 'no')], units });
  assert.deepEqual(r.flags.map((f) => f.flag), ['collide', 'high-risk-beside']);
  assert.equal(r.flagged, 1);
  assert.equal(r.checked, 1);
});
test('AC8.1: uncarriedPairs drops a pair a row carries and keeps one no row carries', () => {
  const units = [unit('A', [[`${P}a.js`]]), unit('B', [[`${P}a.js`], [`${P}b.js`]]), unit('C', [[`${P}b.js`]])];
  assert.deepEqual(uncarriedPairs(units, [row('B', 'A', 'overlap', 'yes')]), [{ a: 'B', b: 'C', files: [`${P}b.js`] }]);
  const r = checkBlockers({ rows: [row('B', 'A', 'overlap', 'no', 'a.js')], units });
  assert.deepEqual(r.uncarried.map((u) => `${u.a}/${u.b}`), ['B/C']);
  assert.deepEqual(uncarriedPairs(units, [row('A', 'B', 'overlap', 'no', 'a.js')]).map((u) => u.b), ['C']);
});
