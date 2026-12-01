'use strict';
// The answer words and the comment reader (#6386).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const answers = require(path.join(LIB, 'engine', 'answers'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));

const { parseAnswer, takesLine, whoseWord, WORDS, NOTE_MAX } = answers;
const ALL = ['merge', 'change', 'stop'];
const SLUG = 'acme/widgets';
const good = (out) => ({ stdout: JSON.stringify(out), failure: null, status: null });

function fake(answer) {
  const calls = [];
  return { calls, api(args) { calls.push(args); return answer; } };
}

test('AC4.1: a comment whose first line does not start with /answer is no answer', () => {
  for (const body of ['Looks good', 'please /answer merge', '', '/answers merge', '/Answer merge', '/answermerge', 'ok\n/answer merge',
    '\n/answer merge', '> /answer merge', '```\n/answer merge\n```']) {
    assert.deepStrictEqual(parseAnswer(body, ALL), { kind: 'none' }, JSON.stringify(body));
  }
});

test('a leading byte-order mark is not text the maintainer typed', () => {
  assert.deepStrictEqual(parseAnswer('\uFEFF/answer merge', ALL), { kind: 'answer', word: 'merge', note: '' });
  assert.deepStrictEqual(parseAnswer('\uFEFF/answer change fix it', ALL), { kind: 'answer', word: 'change', note: 'fix it' });
});

test('each answer word parses, CRLF and LF alike', () => {
  assert.deepStrictEqual(parseAnswer('/answer merge', ALL), { kind: 'answer', word: 'merge', note: '' });
  assert.deepStrictEqual(parseAnswer('  /answer stop\r\n', ALL), { kind: 'answer', word: 'stop', note: '' });
  assert.deepStrictEqual(parseAnswer('/answer change use the second\r\nand this line', ALL),
    { kind: 'answer', word: 'change', note: 'use the second\nand this line' });
  assert.deepStrictEqual(parseAnswer('/answer change\nnote on line two', ALL),
    { kind: 'answer', word: 'change', note: 'note on line two' });
});

test('later lines of a merge or stop answer are discussion, not part of it', () => {
  for (const word of ['merge', 'stop']) {
    for (const eol of ['\n', '\r\n']) {
      assert.deepStrictEqual(parseAnswer(`/answer ${word}${eol}${eol}Thanks, looks good.${eol}More.`, ALL),
        { kind: 'answer', word, note: '' }, `${word} ${JSON.stringify(eol)}`);
    }
  }
  assert.strictEqual(parseAnswer('/answer stop now\nthanks', ALL).kind, 'unusable');
});

test('an answer that cannot be used names why', () => {
  const why = (body) => parseAnswer(body, ALL);
  assert.deepStrictEqual(why('/answer stop now'), { kind: 'unusable', why: '`stop` takes no note' });
  assert.deepStrictEqual(why('/answer merge please'), { kind: 'unusable', why: '`merge` takes no note' });
  assert.deepStrictEqual(why('/answer change'), { kind: 'unusable', why: 'change needs a note' });
  assert.deepStrictEqual(why('/answer change  \r\n  '), { kind: 'unusable', why: 'change needs a note' });
  assert.deepStrictEqual(why('/answer merg'), { kind: 'unusable', why: 'merg is not an answer word' });
  assert.deepStrictEqual(why('/answer Merge'), { kind: 'unusable', why: 'Merge is not an answer word' });
  assert.deepStrictEqual(why('/answer'), { kind: 'unusable', why: '/answer needs a word' });
  assert.deepStrictEqual(why(`/answer change ${'x'.repeat(2001)}`),
    { kind: 'unusable', why: 'the note is 2001 characters; the limit is 2000' });
  const edge = parseAnswer(`/answer change ${'x'.repeat(2000)}`, ALL);
  assert.strictEqual(edge.kind, 'answer');
  assert.strictEqual(edge.note.length, 2000);
});

test('a word the question does not offer cannot be used', () => {
  assert.deepStrictEqual(parseAnswer('/answer merge', ['change', 'stop']),
    { kind: 'unusable', why: 'this question does not take merge' });
  assert.strictEqual(parseAnswer('/answer stop', ['change', 'stop']).kind, 'answer');
  assert.deepStrictEqual(parseAnswer('/answer constructor', ALL),
    { kind: 'unusable', why: 'constructor is not an answer word' });
});

test('NOTE_MAX is the process data note limit', () => {
  const step = shapes.loadProcess().stations.build.find((s) => s.step === 'implement');
  assert.strictEqual(NOTE_MAX, step.material.note);
  assert.strictEqual(NOTE_MAX, 2000);
});

test('WORDS is deeply frozen, in the order merge, change, stop', () => {
  assert.deepStrictEqual(Object.keys(WORDS), ALL);
  assert.ok(Object.isFrozen(WORDS));
  for (const row of Object.values(WORDS)) assert.ok(Object.isFrozen(row));
  assert.strictEqual(WORDS.merge.withoutPr, undefined);
  assert.strictEqual(WORDS.stop.usage, '/answer stop');
});

test('takesLine lists only the offered words', () => {
  assert.strictEqual(takesLine(ALL, { pr: true }),
    'This question takes: /answer merge, /answer change <note>, /answer stop.');
  assert.strictEqual(takesLine(['stop', 'change'], { pr: false }),
    'This question takes: /answer change <note>, /answer stop.');
});

test('whoseWord: admin only, a bot and an unreadable permission are never admin', () => {
  const user = { login: 'maint', type: 'User' };
  assert.strictEqual(whoseWord(fake(good({ permission: 'admin' })), SLUG, user), 'admin');
  assert.strictEqual(whoseWord(fake(good({ permission: 'write' })), SLUG, user), 'not-admin');
  assert.strictEqual(whoseWord(fake(good({ permission: 'write', role_name: 'maintain' })), SLUG, user), 'not-admin');
  assert.strictEqual(whoseWord(fake({ stdout: null, failure: 'http', status: 403, error: 'HTTP 403' }), SLUG, user), 'unreadable');
  assert.strictEqual(whoseWord(fake({ stdout: 'not json', failure: null, status: null }), SLUG, user), 'unreadable');
  const bot = fake(good({ permission: 'admin' }));
  assert.strictEqual(whoseWord(bot, SLUG, { login: 'robot[bot]', type: 'Bot' }), 'not-admin');
  assert.strictEqual(whoseWord(bot, SLUG, { login: null, type: 'User' }), 'not-admin');
  assert.strictEqual(whoseWord(bot, SLUG, { login: 'gone', type: undefined }), 'not-admin');
  assert.strictEqual(whoseWord(bot, SLUG, null), 'not-admin');
  assert.strictEqual(whoseWord(bot, SLUG, undefined), 'not-admin');
  assert.deepStrictEqual(bot.calls, []);
});
