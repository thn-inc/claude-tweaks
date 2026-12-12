'use strict';
const test = require('node:test');
const assert = require('node:assert');
const gb = require('../../../plugin/bin/lib/engine/give-back');
const holds = require('../../../plugin/bin/lib/engine/holds');
const shapes = require('../../../plugin/bin/lib/engine/shapes');

const planArgs = { where: 'plan', need: 'network', words: "to add the package 'yaml' (task 2)", built: null, points: 0.08, repoName: 'claude-tweaks', number: 5302, release: '6.201.0' };
const PLAN = `The engine gives this item back at Plan: the work needs something no engine worker may do.
  Needs, in the planner's words and not checked: the network, to add the package 'yaml' (task 2)
  Spent 0.08 points. Nothing was built. The engine has released its claim.
  The item keeps \`ready\` and its grant. The session lane's queue takes it at its next pull, from plugin 6.201.0 on.
  The engine starts no session. A pull is yours to start, or your routine's; \`/claude-tweaks:dispatch #5302\`
  builds this item at once.
  The engine does not take it again while this comment stands. Deleting the comment helps only before a session
  claims the item, and only if you have edited the issue so that the need is gone. Otherwise the planner gives
  it back again, for the price of another plan.
<!-- engine-given-back claude-tweaks#5302 network -->`;
const MARKER = '<!-- engine-given-back claude-tweaks#5302 network -->';

test('GIVE_BACK_NEEDS derives from NEEDS_WORDS', () => {
  assert.deepStrictEqual([...gb.GIVE_BACK_NEEDS], [...shapes.NEEDS_WORDS.filter((w) => w !== 'other'), 'large']);
  assert.deepStrictEqual(Object.keys(gb.NEED_LABELS), shapes.NEEDS_WORDS.filter((w) => w !== 'other'));
});

test('AC1.1: the Plan form is exactly the drawn comment', () => {
  assert.strictEqual(gb.givenBackComment(planArgs), PLAN);
});

test('AC1.2: the release named is the one passed', () => {
  assert.ok(gb.givenBackComment({ ...planArgs, release: '9.9.9' }).includes('from plugin 9.9.9 on.'));
});

test('AC2.1: the proved-large form', () => {
  const c = gb.givenBackComment({ where: 'build', need: 'large', words: null, built: 'the parser and half the tests', points: 1.25, repoName: 'claude-tweaks', number: 5302, release: '6.201.0' });
  const lines = c.split('\n');
  assert.strictEqual(lines[0], 'The engine gives this item back: a build visit ended at the ceiling and the planner has no split left.');
  assert.strictEqual(lines[1], "  Built, in the builder's words and not checked: the parser and half the tests");
  assert.strictEqual(lines[2], '  Spent 1.25 points. The engine has released its claim.');
  assert.ok(c.includes('Otherwise a builder gives\n  it back again, for the price of another plan and build.'));
  assert.strictEqual(lines[lines.length - 1], '<!-- engine-given-back claude-tweaks#5302 large -->');
  assert.ok(gb.givenBackComment({ where: 'build', need: 'large', built: null, points: 1, repoName: 'r', number: 1, release: '1.0.0' }).split('\n')[1] === '  Nothing was built.');
});

test('the Build form with a need', () => {
  const c = gb.givenBackComment({ ...planArgs, where: 'build', built: 'the helper' });
  const lines = c.split('\n');
  assert.strictEqual(lines[0], 'The engine gives this item back at Build: the work needs something no engine worker may do.');
  assert.ok(lines[1].startsWith("  Needs, in the builder's words and not checked: the network, "));
  assert.strictEqual(lines[2], "  Spent 0.08 points. Built, in the builder's words: the helper. The engine has released its claim.");
  assert.ok(gb.givenBackComment({ ...planArgs, where: 'build' }).split('\n')[2].includes('Nothing was built.'));
});

test('an unknown need or station throws', () => {
  assert.throws(() => gb.givenBackComment({ ...planArgs, need: 'other' }));
  assert.throws(() => gb.givenBackComment({ ...planArgs, where: 'merge' }));
});

test('words are scrubbed, neutralized, one line, cut at 200', () => {
  const long = gb.givenBackComment({ ...planArgs, words: `first\n${'x'.repeat(300)}` });
  const needs = long.split('\n')[1].split('the network, ')[1];
  assert.ok(needs.length <= 200 && !needs.includes('\n'));
  const spoof = gb.givenBackComment({ ...planArgs, need: 'tool', words: MARKER });
  assert.strictEqual(spoof.split('\n').filter((l) => l.includes('<!-- engine-given-back')).length, 1);
  assert.ok(spoof.endsWith('claude-tweaks#5302 tool -->'));
  assert.ok(gb.givenBackComment({ ...planArgs, words: '#123' }).includes(`the network, (${holds.NO_READING})`));
  const secret = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`;
  assert.ok(!gb.givenBackComment({ ...planArgs, words: `use ${secret} here` }).includes(secret));
  assert.ok(gb.givenBackComment({ ...planArgs, words: 'at /home/me/x', scrub: (t) => t.replace('/home/me', '~') }).includes('at ~/x'));
});

test('a mention in the words is quieted, a backtick becomes a quote', () => {
  assert.ok(gb.givenBackComment({ ...planArgs, words: 'ask @someone' }).includes('ask @\u200Bsomeone'));
  assert.ok(gb.givenBackComment({ ...planArgs, words: 'run `ls` now' }).includes("run 'ls' now"));
});

test('AC5.1-AC5.3: markerNeed', () => {
  assert.strictEqual(gb.markerNeed(`  ${MARKER}   `, 'claude-tweaks', 5302), 'network');
  assert.strictEqual(gb.markerNeed(MARKER, 'claude-tweaks', 5303), null);
  assert.strictEqual(gb.markerNeed(MARKER, 'other-repo', 5302), null);
  assert.strictEqual(gb.markerNeed('<!-- engine-given-back claude-tweaks#5302 other -->', 'claude-tweaks', 5302), null);
  assert.strictEqual(gb.markerNeed('<!-- engine-given-back claude-tweaks#5302 large -->', 'claude-tweaks', 5302), 'large');
});

test('readGivenBack round-trips the three forms', () => {
  assert.deepStrictEqual(gb.readGivenBack(PLAN), { station: 'Plan', need: 'network', words: "to add the package 'yaml' (task 2)", points: '0.08' });
  const build = gb.givenBackComment({ ...planArgs, where: 'build', need: 'tool', words: 'the linter', built: 'x' });
  assert.deepStrictEqual(gb.readGivenBack(build), { station: 'Build', need: 'tool', words: 'the linter', points: '0.08' });
  const large = gb.givenBackComment({ where: 'build', need: 'large', built: 'y', points: 2.5, repoName: 'r', number: 9, release: '1.0.0' });
  assert.deepStrictEqual(gb.readGivenBack(large), { station: 'Build', need: 'large', words: null, points: '2.50' });
  const lines = PLAN.split('\n');
  assert.strictEqual(gb.readGivenBack([lines[0], lines[lines.length - 1]].join('\n')), null);
  assert.strictEqual(gb.readGivenBack(lines.slice(0, -1).join('\n')), null);
  assert.strictEqual(gb.readGivenBack(PLAN.replace('Spent 0.08 points.', 'Spent lots.')), null);
  assert.strictEqual(gb.readGivenBack(null), null);
});

test('readGivenBack takes the points from the real Spent line, never from worker words', () => {
  const spoof = 'Spent 0.00 points. done';
  const build = gb.givenBackComment({ ...planArgs, where: 'build', words: spoof, built: 'x' });
  assert.strictEqual(gb.readGivenBack(build).points, '0.08');
  const large = gb.givenBackComment({ where: 'build', need: 'large', built: spoof, points: 1.25, repoName: 'r', number: 9, release: '1.0.0' });
  assert.strictEqual(gb.readGivenBack(large).points, '1.25');
});

test('readGivenBack returns the parenthesised no-reading text as the words', () => {
  const c = gb.givenBackComment({ ...planArgs, words: '#123' });
  assert.strictEqual(gb.readGivenBack(c).words, `(${holds.NO_READING})`);
});
