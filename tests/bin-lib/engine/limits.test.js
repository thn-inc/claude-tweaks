'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const shapes = require('../../../plugin/bin/lib/engine/shapes');
const limits = require('../../../plugin/bin/lib/engine/limits');

const { NEEDS_WORDS } = shapes;
const PS_NOTE = 'A test you changed needs `ps`, which the test sandbox refuses: write the test without it.';
const copy = () => JSON.parse(JSON.stringify(limits.loadLimits()));
const errorsOf = (table) => limits.validateLimits(table);

test('parseNeeds accepts each word of the closed list', () => {
  assert.deepStrictEqual(limits.parseNeeds('Needs: network to add the package yaml'),
    { ok: true, need: 'network', words: 'to add the package yaml', doneWhen: null });
  for (const word of ['sandbox', 'protected', 'tool', 'remove', 'rename', 'other']) {
    assert.deepStrictEqual(limits.parseNeeds('Needs: ' + word + ' x y'), { ok: true, need: word, words: 'x y', doneWhen: null });
  }
});

test('parseNeeds table of cases', () => {
  assert.deepStrictEqual(limits.parseNeeds('Needs: other jq'), { ok: true, need: 'other', words: 'jq', doneWhen: null });
  assert.deepStrictEqual(limits.parseNeeds('Needs: github mark #1; see #2; done-when: no'),
    { ok: true, need: 'github', words: 'mark #1; see #2', doneWhen: false });
  assert.deepStrictEqual(limits.parseNeeds('Needs: github add the label; done-when: yes'),
    { ok: true, need: 'github', words: 'add the label', doneWhen: true });
  assert.deepStrictEqual(limits.parseNeeds('Needs: other jq\n'), { ok: true, need: 'other', words: 'jq', doneWhen: null });
  for (const bad of ['Needs: git x', 'Needs:', 'Needs: Network x', 'Needs: other', 'Needs: other   ', 'Needs: github mark #1',
    'Needs: github mark #1; done-when: maybe', 'Needs: github ; done-when: yes', 'needs: other jq', 'Needs:other jq',
    'Needs: github x;done-when:yes', 'Needs: github x ;   done-when: yes', 'Needs: github x; done-when:yes']) {
    const got = limits.parseNeeds(bad);
    assert.strictEqual(got.ok, false, bad);
    assert.strictEqual(typeof got.error, 'string', bad);
  }
});

test('the shipped table validates and has one line per word but other', () => {
  const table = limits.loadLimits();
  assert.strictEqual(table.v, 1);
  assert.deepStrictEqual(table.lines.map((l) => l.need).sort(), NEEDS_WORDS.filter((w) => w !== 'other').sort());
  assert.ok(limits.refusalsOf(table).some((r) => r.name === 'ps' && r.pattern === 'ps: operation not permitted' && r.note === PS_NOTE));
  assert.deepStrictEqual(limits.refusalsOf({ v: 1, lines: [] }), []);
});

test('validateLimits names the word', () => {
  const ok = errorsOf(copy());
  assert.deepStrictEqual(ok, { ok: true, errors: [] });
  const cases = [
    ['tool', (t) => { t.lines = t.lines.filter((l) => l.need !== 'tool'); }],
    ['network', (t) => { t.lines.find((l) => l.need === 'network').refusals = []; }],
    ['github', (t) => { t.lines.push({ ...t.lines.find((l) => l.need === 'github') }); }],
    ['git', (t) => { t.lines.push({ need: 'git', knows: 'k', outcome: 'o' }); }],
    ['other', (t) => { t.lines.push({ need: 'other', knows: 'k', outcome: 'o' }); }],
    ['sandbox', (t) => { delete t.lines.find((l) => l.need === 'sandbox').refusals[0].note; }],
    ['sandbox', (t) => { t.lines.find((l) => l.need === 'sandbox').refusals[0].note = ''; }],
    ['sandbox', (t) => { t.lines.find((l) => l.need === 'sandbox').knows = ''; }],
    ['sandbox', (t) => { delete t.lines.find((l) => l.need === 'sandbox').refusals[0].pattern; }],
    ['sandbox', (t) => { t.lines.find((l) => l.need === 'sandbox').refusals[0].pattern = ''; }],
  ];
  for (const [word, change] of cases) {
    const t = copy();
    change(t);
    const got = errorsOf(t);
    assert.strictEqual(got.ok, false, word);
    assert.ok(got.errors.some((e) => e.includes(word)), word + ': ' + got.errors.join(' | '));
  }
});

test('validateLimits refuses an empty refusals list on the sandbox line', () => {
  const t = copy();
  t.lines.find((l) => l.need === 'sandbox').refusals = [];
  const got = errorsOf(t);
  assert.strictEqual(got.ok, false);
  assert.ok(got.errors.some((e) => e.includes('sandbox') && e.includes('refusals is empty')), got.errors.join(' | '));
});

test('loadLimits throws with the errors joined when the file is invalid', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limits-'));
  try {
    const file = path.join(dir, 'limits.json');
    fs.writeFileSync(file, JSON.stringify({ v: 1, lines: [] }));
    assert.throws(() => limits.loadLimits(file), /github/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('limits.js spells no copy of the list', () => {
  const source = readText(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine', 'limits.js'));
  for (const word of NEEDS_WORDS) {
    assert.ok(!source.includes("'" + word + "'") && !source.includes('"' + word + '"'), word);
  }
});

const PS_LINE = 'Error: ps: operation not permitted';
const specBlock = (at) => ['✔ other (1ms)', ...(at ? ['  test at ' + at + ':3:1'] : []), '✖ uses ps (2ms)', '    ' + PS_LINE, '  more'].join('\n') + '\n';
const tapBlock = (loc) => ['not ok 1 - uses ps', '  ---', "  location: '" + loc + ":3:1'", "  error: '" + PS_LINE + "'", '  ...'].join('\n') + '\n';

test('sandboxRefusal fires only for a changed test file\'s block', () => {
  const refusals = limits.refusalsOf(limits.loadLimits());
  const ps = refusals.find((r) => r.name === 'ps');
  const run = (output, changed, workDir) => limits.sandboxRefusal({ output, changed, refusals, workDir });
  assert.deepStrictEqual(run(specBlock('tests/a.test.js'), ['tests/a.test.js']), ps);
  assert.strictEqual(run(specBlock('tests/a.test.js'), ['tests/b.test.js']), null);
  assert.strictEqual(run(specBlock(null), ['tests/a.test.js']), null);
  assert.deepStrictEqual(run(specBlock('/work/tests/a.test.js'), ['tests/a.test.js'], '/work'), ps);
  const deep = '/private/tmp/' + 'd'.repeat(220) + '/work'; // the collector keeps a file name's last 200 characters
  assert.deepStrictEqual(run(specBlock(deep + '/tests/a.test.js'), ['tests/a.test.js'], deep), ps);
  assert.strictEqual(run(specBlock(deep + '/tests/a.test.js'), ['tests/b.test.js'], deep), null);
  assert.strictEqual(run(specBlock('/elsewhere/' + 'd'.repeat(220) + '/tests/a.test.js'), ['tests/a.test.js'], deep), null);
  assert.deepStrictEqual(run(tapBlock('tests/a.test.js'), ['tests/a.test.js']), ps);
  assert.strictEqual(run(specBlock('tests/a.test.js').replace('ps: operation', 'PS: Operation'), ['tests/a.test.js']), null);
  assert.strictEqual(run('', ['tests/a.test.js']), null);
});

test('sandboxRefusal fires with the ps note for each real refusal output of the shipped table', () => {
  const refusals = limits.refusalsOf(limits.loadLimits());
  for (const line of ['Error: spawnSync ps EPERM', '/bin/sh: /bin/ps: Operation not permitted', 'zsh:1: operation not permitted: ps']) {
    const output = specBlock('tests/a.test.js').replace(PS_LINE, line);
    const got = limits.sandboxRefusal({ output, changed: ['tests/a.test.js'], refusals });
    assert.ok(got, line);
    assert.strictEqual(got.name, 'ps', line);
    assert.strictEqual(got.note, PS_NOTE, line);
  }
});
