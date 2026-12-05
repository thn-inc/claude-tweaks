// Pins #5162's workflow reader extension, readWorkflowShape (plugin/bin/lib/merge-verification.js):
// the trigger filters, push branches, jobs (job-level if: text, step-level if: count, job-level
// concurrency), workflow-level concurrency, and the exact unparsed reason strings the CI workflow
// review reports. Also pins AC6.2: the shape copies readPullRequestWorkflow's four fields unchanged.
// Every fixture runs LF and CRLF (windows-checkout-test-parity).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mv = require('../plugin/bin/lib/merge-verification');
const { readWorkflowShape, normalizeJobAnchors } = mv;
const { readWorkflowFacts } = require('../plugin/bin/lib/ci-audit/workflow-facts');

function bothEndings(text, fn) { fn(text); fn(text.replace(/\n/g, '\r\n')); }
const MIN = 'on: push\njobs:\n  a:\n    runs-on: x\n';
const JOBS = 'jobs:\n  a:\n    runs-on: x\n';

// The AC6.2 sweep at the end reads every fixture string the tests below read. Each such test is
// a fixtureTest: its body takes the reader as `shape` and is kept here, so the sweep re-runs every
// body with a collecting reader and gets the same strings whichever tests ran before it
// (`--test-name-pattern 'AC6.2'` alone included).
const FIXTURE_BODIES = [];
function fixtureTest(name, body) {
  FIXTURE_BODIES.push(body);
  test(name, () => body(mv.readWorkflowShape));
}

fixtureTest('readWorkflowShape: every exported field is pinned by name — a rename fails here', (shape) => {
  assert.equal(typeof mv.readWorkflowShape, 'function');
  assert.ok(mv.DRAFT_REF instanceof RegExp);
  assert.deepEqual([...mv.PR_FILTER_KEYS], ['branches', 'branches-ignore', 'paths', 'paths-ignore']);
  assert.ok(Object.isFrozen(mv.PR_FILTER_KEYS));
  const s = shape(MIN);
  assert.deepEqual(Object.keys(s).sort(), ['concurrency', 'draftReference', 'jobs', 'name', 'prFilters', 'prFiltersByTrigger',
    'prTrigger', 'pushBranches', 'pushBranchesIgnore', 'pushTags', 'pushTrigger', 'types', 'typesDeclared', 'unparsed']);
  assert.deepEqual(Object.keys(s.jobs[0]).sort(), ['concurrency', 'draftReference', 'id', 'if', 'stepIfCount']);
  bothEndings(MIN, (t) => assert.deepEqual(shape(t), {
    name: null, prTrigger: false, types: [], typesDeclared: false, draftReference: false, prFilters: [], prFiltersByTrigger: {},
    pushTrigger: true, pushBranches: 'absent', pushBranchesIgnore: false, pushTags: false,
    jobs: [{ id: 'a', if: null, stepIfCount: 0, concurrency: false, draftReference: false }], concurrency: 'absent', unparsed: [],
  }));
});

test('readWorkflowShape: non-string or empty input is the empty shape with no on: block, never throws', () => {
  for (const v of [undefined, null, 5, {}, [], '']) {
    assert.deepEqual(mv.readWorkflowShape(v), {
      name: null, prTrigger: false, types: [], typesDeclared: false, draftReference: false, prFilters: [], prFiltersByTrigger: {},
      pushTrigger: false, pushBranches: 'absent', pushBranchesIgnore: false, pushTags: false,
      jobs: [], concurrency: 'absent', unparsed: ['no on: block'],
    });
  }
});

fixtureTest('name: top-level name in bare, quoted and commented forms', (shape) => {
  for (const c of ['name: CI\n', "name: 'CI' # x\n", '"name": "CI"\n']) {
    bothEndings(c + MIN, (t) => assert.equal(shape(t).name, 'CI', JSON.stringify(t)));
  }
  bothEndings(MIN, (t) => assert.equal(shape(t).name, null));
  bothEndings('on: push\njobs:\n  a:\n    name: CI\n    runs-on: x\n', (t) => assert.equal(shape(t).name, null));
  bothEndings(`name:\n${MIN}`, (t) => assert.equal(shape(t).name, null));
  // an alias or a tab-indented line in the name: region is never read as a literal name:
  // the name stays null and the region reason is reported, like on:/jobs:/concurrency:
  // a double-quoted name decodes its escapes; one it cannot decode, or a quote that never
  // closes, leaves name null with the reason `name: not read`
  bothEndings(`name: "C\\u0049 \\"x\\""\n${MIN}`, (t) => assert.equal(shape(t).name, 'CI "x"'));
  for (const c of ['name: "C\\qI"\n', 'name: "CI\n', "name: 'CI\n"]) {
    bothEndings(c + MIN, (t) => {
      const s = shape(t);
      assert.equal(s.name, null, JSON.stringify(t));
      assert.deepEqual(s.unparsed, ['name: not read'], JSON.stringify(t));
    });
  }
  // a value is quoted only when one quoted scalar spans all of it; otherwise it is plain text
  bothEndings(`name: 'a' b\n${MIN}`, (t) => assert.equal(shape(t).name, "'a' b"));
  // a plain value led by `!` is a YAML tag, never the literal name; quoted, `!` is text
  for (const c of ['name: !x\n', 'name: !!str CI\n', 'name: ! CI # c\n', 'name:\n  !x\n']) {
    bothEndings(c + MIN, (t) => {
      const s = shape(t);
      assert.equal(s.name, null, JSON.stringify(t));
      assert.deepEqual(s.unparsed, ['name: not read'], JSON.stringify(t));
    });
  }
  bothEndings(`name: '!x'\n${MIN}`, (t) => assert.equal(shape(t).name, '!x'));
  bothEndings(`name: CI!\n${MIN}`, (t) => assert.equal(shape(t).name, 'CI!'));
  for (const [c, reason] of [['name: *n\n', 'anchor or alias in name:'], ['name: CI\n\tmore\n', 'tab indentation in name:']]) {
    bothEndings(c + MIN, (t) => {
      const s = shape(t);
      assert.equal(s.name, null, JSON.stringify(t));
      assert.deepEqual(s.unparsed, [reason], JSON.stringify(t));
    });
  }
});

// prFiltersByTrigger keeps each PR trigger's own filter keys (sorted), keyed
// pull_request then pull_request_target, a trigger with no filter key omitted.
fixtureTest('prFilters: block, flow-mapping and pull_request_target forms', (shape) => {
  const cases = [
    ["on:\n  pull_request:\n    paths: ['src/**']\n", ['paths'], { pull_request: ['paths'] }],
    ['on: { pull_request: { branches: [main], paths-ignore: [docs/**] } }\n', ['branches', 'paths-ignore'], { pull_request: ['branches', 'paths-ignore'] }],
    ['on:\n  pull_request_target:\n    branches-ignore:\n      - x\n', ['branches-ignore'], { pull_request_target: ['branches-ignore'] }],
    ['on: [push, pull_request]\n', [], {}],
    ["on:\n  push:\n    paths: ['src/**']\n  pull_request:\n", [], {}],
    // both PR triggers contribute; the list is sorted and deduped
    ['on:\n  pull_request_target:\n    paths: [a]\n  pull_request:\n    paths: [b]\n    branches: [main]\n', ['branches', 'paths'],
      { pull_request: ['branches', 'paths'], pull_request_target: ['paths'] }],
    ['on:\n  pull_request:\n    types: [opened]\n  pull_request_target:\n    paths-ignore: [a]\n', ['paths-ignore'], { pull_request_target: ['paths-ignore'] }],
  ];
  for (const [c, want, byTrigger] of cases) {
    bothEndings(c + JOBS, (t) => {
      const s = shape(t);
      assert.deepEqual(s.prFilters, want, JSON.stringify(t));
      assert.deepEqual(s.prFiltersByTrigger, byTrigger, JSON.stringify(t));
      assert.deepEqual(Object.keys(s.prFiltersByTrigger), Object.keys(byTrigger), JSON.stringify(t));
      assert.deepEqual(s.unparsed, [], JSON.stringify(t));
    });
  }
});

fixtureTest('push: absent, all, some, ignore and tags', (shape) => {
  const read = (on) => {
    let out;
    bothEndings(on + JOBS, (t) => {
      const s = shape(t);
      if (out) assert.deepEqual(s, out, JSON.stringify(t));
      out = s;
    });
    return out;
  };
  const plain = read('on: push\n');
  assert.equal(plain.pushTrigger, true);
  assert.equal(plain.pushBranches, 'absent');
  assert.equal(plain.pushBranchesIgnore, false);
  assert.equal(plain.pushTags, false);
  for (const on of ["on:\n  push:\n    branches: ['**']\n", "on:\n  push:\n    branches: '**'\n",
    "on:\n  push:\n    branches:\n      - '**'\n"]) {
    const s = read(on);
    assert.equal(s.pushBranches, 'all', on);
    assert.deepEqual(s.unparsed, [], on);
  }
  for (const on of ['on:\n  push:\n    branches: [main]\n', "on:\n  push:\n    branches:\n      - main\n      - 'release/*'\n",
    'on: { push: { branches: [main] } }\n', "on:\n  push:\n    branches: ['**', main]\n", 'on:\n  push:\n    branches: [release/v2.1]\n']) {
    const s = read(on);
    assert.equal(s.pushBranches, 'some', on);
    assert.deepEqual(s.unparsed, [], on);
  }
  assert.equal(read('on:\n  push:\n    branches-ignore: [x]\n').pushBranchesIgnore, true);
  assert.equal(read('on:\n  push:\n    branches-ignore: [x]\n').pushBranches, 'absent');
  assert.equal(read("on:\n  push:\n    tags: ['v*']\n").pushTags, true);
  assert.equal(read('on:\n  push:\n    tags-ignore: [x]\n').pushTags, true);
  assert.deepEqual(read('on:\n  push:\n    branches: ${{ x }}\n').unparsed, ['push branches not read']);
  // quotes around an item must balance; an unbalanced item is never read as '**'
  for (const on of ["on:\n  push:\n    branches: ['**]\n", "on:\n  push:\n    branches: ['**\"]\n",
    "on:\n  push:\n    branches: '**\"\n", "on:\n  push:\n    branches:\n      - \"**'\n"]) {
    assert.deepEqual(read(on).unparsed, ['push branches not read'], on);
    assert.equal(read(on).pushBranches, 'absent', on);
  }
  assert.deepEqual(read('on:\n  push:\n    branches:\n  pull_request:\n').unparsed, ['push branches not read']);
  // a quoted `!` negation item is read, and any negated item makes the filter 'some', never 'all'
  for (const on of ["on:\n  push:\n    branches: ['**', '!claims-registry']\n", 'on:\n  push:\n    branches: ["**", "!x"]\n',
    "on:\n  push:\n    branches:\n      - '**'\n      - '!claims-registry'\n      - '!health-state'\n",
    "on:\n  push:\n    branches: ['!**']\n", "on:\n  push:\n    branches: '!release/*'\n"]) {
    const s = read(on);
    assert.equal(s.pushBranches, 'some', on);
    assert.deepEqual(s.unparsed, [], on);
  }
  // a bare `!x` is a YAML tag, not a negation pattern (GitHub requires the quotes);
  // unbalanced quotes around a negation stay unread too
  for (const on of ["on:\n  push:\n    branches: ['**', !x]\n", "on:\n  push:\n    branches:\n      - '**'\n      - !x\n",
    "on:\n  push:\n    branches: ['!x\"]\n", "on:\n  push:\n    branches: ['**', '!!x']\n"]) {
    assert.deepEqual(read(on).unparsed, ['push branches not read'], on);
    assert.equal(read(on).pushBranches, 'absent', on);
  }
  // GitHub's filter-pattern characters `?`, `+` and `[]` are read: quoted anywhere,
  // plain where YAML allows them (a plain `[` or `]` only outside a flow sequence)
  for (const on of ["on:\n  push:\n    branches: ['release/v[0-9]*']\n", "on:\n  push:\n    branches: 'v?.x'\n",
    'on:\n  push:\n    branches: v?.x\n', 'on:\n  push:\n    branches: release/v[0-9]+.x\n',
    "on:\n  push:\n    branches:\n      - release/v[0-9]*\n      - 'v+.x'\n      - feat?\n",
    "on:\n  push:\n    branches: [v?.x, 'feature/**', v1+]\n", 'on:\n  push:\n    branches: ["!release/v[0-9]+"]\n']) {
    const s = read(on);
    assert.equal(s.pushBranches, 'some', on);
    assert.deepEqual(s.unparsed, [], on);
  }
  // outside that set, or a plain bracket inside a flow sequence, stays unread
  for (const on of ['on:\n  push:\n    branches: [release/v[0-9]*]\n', "on:\n  push:\n    branches: ['feat~x']\n",
    'on:\n  push:\n    branches: [main, v^1]\n', "on:\n  push:\n    branches:\n      - 'a b'\n", 'on:\n  push:\n    branches: ?x\n']) {
    assert.deepEqual(read(on).unparsed, ['push branches not read'], on);
    assert.equal(read(on).pushBranches, 'absent', on);
  }
  // a plain item starting with `*` is a YAML alias, never a pattern; quoted, `**` still means all.
  // `*` plus a name character is already the on: region's alias reason; `**` and `*-` reach the item read.
  for (const [on, reason] of [
    ['on:\n  push:\n    branches: **\n', 'push branches not read'],
    ['on:\n  push:\n    branches:\n      - **\n', 'push branches not read'],
    ['on:\n  push:\n    branches: [**]\n', 'push branches not read'],
    ['on:\n  push:\n    branches:\n      - main\n      - *-dev\n', 'push branches not read'],
    ['on:\n  push:\n    branches: [main, **]\n', 'push branches not read'],
    ['on:\n  push:\n    branches: *foo\n', 'anchor or alias in on:'],
    ['on:\n  push:\n    branches: [main, *foo]\n', 'anchor or alias in on:'],
  ]) {
    assert.deepEqual(read(on).unparsed, [reason], on);
    assert.equal(read(on).pushBranches, 'absent', on);
  }
  for (const on of ['on:\n  push:\n    branches: "**"\n', 'on:\n  push:\n    branches:\n      - "**"\n', 'on:\n  push:\n    branches: ["**"]\n']) {
    assert.equal(read(on).pushBranches, 'all', on);
    assert.deepEqual(read(on).unparsed, [], on);
  }
  // a lone `-` is a sequence indicator; a plain item led by a YAML indicator
  // character (`?`, `:`, `|`, `>`, `%`, `@`, backtick) is refused deliberately,
  // failing closed on the indicator lead even where YAML reads it as a valid
  // plain scalar (`?x`, `:x`); `&x` is an anchor
  for (const [on, reason] of [
    ['on:\n  push:\n    branches: -\n', 'push branches not read'],
    ['on:\n  push:\n    branches:\n      - -\n', 'push branches not read'],
    ['on:\n  push:\n    branches: [main, -]\n', 'push branches not read'],
    ['on:\n  push:\n    branches: [main, - x]\n', 'push branches not read'],
    ['on:\n  push:\n    branches:\n      - ? x\n', 'push branches not read'],
    ['on:\n  push:\n    branches: [main, ?x]\n', 'push branches not read'],
    ['on:\n  push:\n    branches: [main, :x]\n', 'push branches not read'],
    ['on:\n  push:\n    branches:\n      - :x\n', 'push branches not read'],
    ['on:\n  push:\n    branches: |x\n', 'push branches not read'],
    ['on:\n  push:\n    branches:\n      - >x\n', 'push branches not read'],
    ['on:\n  push:\n    branches: [main, %x]\n', 'push branches not read'],
    ['on:\n  push:\n    branches:\n      - @x\n', 'push branches not read'],
    ['on:\n  push:\n    branches: `x\n', 'push branches not read'],
    ['on:\n  push:\n    branches: [main, &x y]\n', 'anchor or alias in on:'],
  ]) {
    assert.deepEqual(read(on).unparsed, [reason], on);
    assert.equal(read(on).pushBranches, 'absent', on);
  }
  // a `-` followed by a pattern character is a plain scalar and stays readable
  for (const on of ['on:\n  push:\n    branches: -dev\n', 'on:\n  push:\n    branches:\n      - -dev\n      - v?.x\n',
    'on:\n  push:\n    branches: [-dev, main]\n', 'on:\n  push:\n    branches: [--x]\n', 'on:\n  push:\n    branches: -*\n']) {
    assert.equal(read(on).pushBranches, 'some', on);
    assert.deepEqual(read(on).unparsed, [], on);
  }
  assert.equal(read("on:\n  push:\n    branches: ['*-dev', main]\n").pushBranches, 'some');
  assert.equal(read('on:\n  push:\n    branches: [feature/*]\n').pushBranches, 'some');
  // the indentless top-level sequence stays inside the on: region
  assert.equal(read('on:\n- workflow_dispatch\n- push\n').pushTrigger, true);
  const none = read('on: pull_request\n');
  assert.equal(none.pushTrigger, false);
  assert.equal(none.pushBranches, 'absent');
});

fixtureTest('jobs: job-level if in inline, quoted, wrapped, block and folded forms', (shape) => {
  const cases = [
    ['    if: github.event.pull_request.draft == false\n', 'github.event.pull_request.draft == false', true],
    ['    if: "github.event.pull_request.draft == false"\n', 'github.event.pull_request.draft == false', true],
    ["    if: 'github.event.pull_request.draft == false' # c\n", 'github.event.pull_request.draft == false', true],
    ['    if: ${{ !github.event.pull_request.draft }}\n', '${{ !github.event.pull_request.draft }}', true],
    ['    if: |\n      a &&\n      b\n', 'a && b', false],
    ['    if: >-\n      a\n      && b\n', 'a && b', false],
    ['    if: a\n      && b\n', 'a && b', false],
    ['    if:\n      a && b\n', 'a && b', false],
    // a plain value's comment is stripped on its first line and on a continuation line
    ['    if: a == b # c\n', 'a == b', false],
    ['    if: a\n      && b # c\n', 'a && b', false],
    // a block scalar's deeper `#` line is text, never a comment
    ['    if: |\n      a\n      # b\n', 'a # b', false],
    // the rest of YAML's double-quoted escape set decodes to the character it names
    ["    if: \"contains(x, '\\n')\"\n", "contains(x, '\n')", false],
    ['    if: "a\\tb\\/c\\u00e9\\x41\\U0001F600\\ d\\_e\\0f\\\tg"\n', 'a\tb/c\u00e9A\u{1F600} d\u00a0e\0f\tg', false],
    ['    if: "\\a\\b\\v\\f\\r\\e\\N\\L\\P"\n', '\x07\b\v\f\r\x1b\u0085\u2028\u2029', false],
    // a multi-line double-quoted scalar: an escaped line break joins with nothing, a plain line
    // break folds to one space, an empty line folds to a newline, and `#` inside it is text
    ['    if: "a\\\n      b"\n', 'ab', false],
    ['    if: "a &&\n      b"\n', 'a && b', false],
    ['    if: "a\n\n      b"\n', 'a\nb', false],
    ['    if: "a &&\n      b # c"\n', 'a && b # c', false],
    ["    if: 'it''s &&\n      x'\n", "it's && x", false],
    ['    if:\n      "a == b"\n', 'a == b', false],
    // a line break drops the line's trailing whitespace, on the first line and on a continuation
    ['    if: "a   \n      b"\n', 'a b', false],
    ['    if: "a\n      b   \n      c"\n', 'a b c', false],
    // but an escaped space or tab before the break is text, never an escaped line break
    ['    if: "a\\ \n      b"\n', 'a  b', false],
    ['    if: "a\\\t\n      b"\n', 'a\t b', false],
    ['    if: "a\\ \n\n      b"\n', 'a \nb', false],
    ['    if:\n      "a\\ \n      b"\n', 'a  b', false],
    ['    if: "a\n      b\\ \n      c"\n', 'a b  c', false],
    ['    if: "a\n      b\\\t\n      c"\n', 'a b\t c', false],
    // two quoted scalars, or text after the closing quote, are plain text kept as written
    ["    if: 'a' != 'b'\n", "'a' != 'b'", false],
    ['    if: "a" == "b"\n', '"a" == "b"', false],
    ['    if: "a"\n      && b\n', '"a" && b', false],
    // block and folded scalars carry no quoting: their text is never quote-stripped or unescaped
    ["    if: >-\n      'x''' == y'\n", "'x''' == y'", false],
    ["    if: |\n      'a' != 'b'\n", "'a' != 'b'", false],
    // YAML quote escapes are undone: '' in single quotes, \" and \\ in double quotes
    ["    if: 'github.actor != ''bot'''\n", "github.actor != 'bot'", false],
    ['    if: "a == \\"b\\" && c == \'\\\\\'"\n', 'a == "b" && c == \'\\\'', false],
  ];
  for (const [body, want, draftReference] of cases) {
    bothEndings(`on: pull_request\njobs:\n  a:\n${body}    runs-on: x\n  b:\n    runs-on: y\n`, (t) => {
      const s = shape(t);
      assert.deepEqual(s.jobs, [
        { id: 'a', if: want, stepIfCount: 0, concurrency: false, draftReference },
        { id: 'b', if: null, stepIfCount: 0, concurrency: false, draftReference: false },
      ], JSON.stringify(t));
      assert.deepEqual(s.unparsed, [], JSON.stringify(t));
    });
  }
  bothEndings('on: push\njobs:\n  a:\n    if:\n    runs-on: x\n', (t) => {
    const s = shape(t);
    assert.ok(s.unparsed.includes('job a if: not read'), JSON.stringify(s.unparsed));
    assert.equal(s.jobs[0].if, null);
  });
});

fixtureTest('jobs: stepIfCount counts step keys only', (shape) => {
  const wf = [
    'on: push',
    'jobs:',
    '  a:',
    '    runs-on: x',
    '    steps:',
    '      - if: x',
    '        run: one',
    '      - name: n',
    '        if: github.ref == x',
    '        run: two',
    '      - run: |',
    '          if: y',
    '          if [ -f z ]; then echo; fi',
    '      - uses: some/action@v1',
    '        with:',
    '          if: w',
    '      # if: v',
    '      - run: echo',
    '        # if: v',
    '',
  ].join('\n');
  bothEndings(wf, (t) => {
    const s = shape(t);
    assert.deepEqual(s.jobs, [{ id: 'a', if: null, stepIfCount: 2, concurrency: false, draftReference: false }]);
    assert.deepEqual(s.unparsed, []);
  });
  // an indentless step sequence and an item whose keys start on the next line
  bothEndings('on: push\njobs:\n  a:\n    steps:\n    - if: x\n      run: y\n    -\n      if: z\n    runs-on: x\n', (t) => {
    assert.deepEqual(shape(t).jobs, [{ id: 'a', if: null, stepIfCount: 2, concurrency: false, draftReference: false }]);
  });
  // the indentless sequence may follow the step's first key on its `- ` line, or a key on the
  // line after a bare `-`
  for (const steps of ['      - args:\n        - a\n        if: x\n', '      -\n        args:\n        - a\n        if: x\n']) {
    bothEndings(`on: push\njobs:\n  a:\n    steps:\n${steps}`, (t) => {
      const s = shape(t);
      assert.deepEqual(s.jobs, [{ id: 'a', if: null, stepIfCount: 1, concurrency: false, draftReference: false }], JSON.stringify(t));
      assert.deepEqual(s.unparsed, [], JSON.stringify(t));
    });
  }
  // an indentless sequence under a job key with no inline value (valid YAML) is that key's value
  bothEndings('on: push\njobs:\n  a:\n    needs:\n    - b\n    - c\n    if: x\n    runs-on: y\n', (t) => {
    const s = shape(t);
    assert.deepEqual(s.jobs, [{ id: 'a', if: 'x', stepIfCount: 0, concurrency: false, draftReference: false }]);
    assert.deepEqual(s.unparsed, []);
  });
  // an indentless sequence value under a step key (valid YAML) is that key's value
  bothEndings('on: push\njobs:\n  a:\n    steps:\n      - name: n\n        args:\n        - a\n        if: x\n', (t) => {
    const s = shape(t);
    assert.deepEqual(s.jobs, [{ id: 'a', if: null, stepIfCount: 1, concurrency: false, draftReference: false }]);
    assert.deepEqual(s.unparsed, []);
  });
  // a key whose value is only a comment is empty, so the sequence is still its value; and a
  // sequence item's own deeper lines leave the sequence open, at a step key and at a job key
  for (const body of ['    steps:\n      - args: # c\n        - a\n        if: x\n', '    needs: # c\n    - b\n    if: x\n',
    '    steps:\n      - args:\n        - a: 1\n          b: 2\n        - c\n        if: x\n', '    needs:\n    - name: b\n      x: y\n    - c\n    if: x\n']) {
    bothEndings(`on: push\njobs:\n  a:\n${body}`, (t) => {
      const s = shape(t);
      const steps = body.startsWith('    steps:');
      assert.deepEqual(s.jobs, [{ id: 'a', if: steps ? null : 'x', stepIfCount: steps ? 1 : 0, concurrency: false, draftReference: false }], JSON.stringify(t));
      assert.deepEqual(s.unparsed, [], JSON.stringify(t));
    });
  }
  bothEndings('on: push\njobs:\n  build-and-test:\n    uses: ./.github/workflows/r.yml\n', (t) => {
    assert.deepEqual(shape(t).jobs, [{ id: 'build-and-test', if: null, stepIfCount: 0, concurrency: false, draftReference: false }]);
  });
  bothEndings('on: push\njobs:\n  a:\n    concurrency: x\n    runs-on: x\n', (t) => {
    const s = shape(t);
    assert.deepEqual(s.jobs, [{ id: 'a', if: null, stepIfCount: 0, concurrency: true, draftReference: false }]);
    assert.equal(s.concurrency, 'absent');
  });
});

fixtureTest('concurrency: scalar, block and flow forms', (shape) => {
  const cases = [
    ['', 'absent'],
    ['concurrency: ci-${{ github.ref }}\n', 'no-cancel'],
    ['concurrency:\n  group: x\n', 'no-cancel'],
    ['concurrency:\n  group: x\n  cancel-in-progress: true\n', 'cancel-true'],
    ['concurrency:\n  group: x\n  cancel-in-progress: false # keep\n', 'cancel-false'],
    ["concurrency:\n  group: x\n  cancel-in-progress: ${{ github.event_name == 'pull_request' }}\n", 'cancel-expression'],
    ['concurrency: {group: x, cancel-in-progress: true}\n', 'cancel-true'],
    ['concurrency: { group: x }\n', 'no-cancel'],
    // a brace inside a quoted value neither closes nor opens the flow map
    ["concurrency: {group: 'a}b', cancel-in-progress: true}\n", 'cancel-true'],
    // a deeper line under a sub-key is that sub-key's value, never a cancel-in-progress key
    ['concurrency:\n  group: >-\n    cancel-in-progress: true\n', 'no-cancel'],
  ];
  for (const [c, want] of cases) {
    bothEndings(`${MIN}${c}`, (t) => {
      const s = shape(t);
      assert.equal(s.concurrency, want, JSON.stringify(t));
      assert.deepEqual(s.unparsed, [], JSON.stringify(t));
    });
  }
  bothEndings(`${MIN}concurrency: {group: x,\n  cancel-in-progress: true}\n`, (t) => {
    assert.ok(shape(t).unparsed.includes('concurrency not read'));
  });
  bothEndings(`${MIN}concurrency:\n  group: x\n  cancel-in-progress: 'true'\n`, (t) => {
    assert.deepEqual(shape(t).unparsed, ['cancel-in-progress value not read']);
  });
});

// YAML 1.2's core schema spells each boolean three ways; any other spelling is a string.
fixtureTest('concurrency: cancel-in-progress reads True/TRUE and False/FALSE as booleans', (shape) => {
  const cases = [['True', 'cancel-true'], ['TRUE', 'cancel-true'], ['False', 'cancel-false'], ['FALSE', 'cancel-false'], ['tRUE', null], ['yes', null]];
  for (const [v, want] of cases) {
    for (const c of [`concurrency:\n  group: x\n  cancel-in-progress: ${v}\n`, `concurrency: {group: x, cancel-in-progress: ${v}}\n`]) {
      bothEndings(`${MIN}${c}`, (t) => {
        const s = shape(t);
        assert.equal(s.concurrency, want || 'absent', JSON.stringify(t));
        assert.deepEqual(s.unparsed, want ? [] : ['cancel-in-progress value not read'], JSON.stringify(t));
      });
    }
  }
});

// A plain value led by `!` is a YAML tag (the push-branch item rule), so it is never kept as the
// job's if: text; a quoted '!x', a ${{ !x }} expression and block-scalar text are read.
fixtureTest('jobs: a bare `!` job if: is a YAML tag and unread; quoted, ${{ }} and block forms are read', (shape) => {
  const prJob = (body) => `on: pull_request\njobs:\n  a:\n${body}    runs-on: x\n`;
  for (const body of ['    if: !github.event.pull_request.draft\n', '    if: ! x\n', '    if: !x # c\n', '    if:\n      !github.event.pull_request.draft\n']) {
    bothEndings(prJob(body), (t) => {
      const s = shape(t);
      assert.deepEqual(s.unparsed, ['job a if: not read'], JSON.stringify(t));
      assert.equal(s.jobs[0].if, null, JSON.stringify(t));
    });
  }
  const read = [
    ["    if: '!github.event.pull_request.draft'\n", '!github.event.pull_request.draft'],
    ['    if: "!x"\n', '!x'],
    ['    if: ${{ !github.event.pull_request.draft }}\n', '${{ !github.event.pull_request.draft }}'],
    ['    if: |\n      !x\n', '!x'],
  ];
  for (const [body, want] of read) {
    bothEndings(prJob(body), (t) => {
      const s = shape(t);
      assert.equal(s.jobs[0].if, want, JSON.stringify(t));
      assert.deepEqual(s.unparsed, [], JSON.stringify(t));
    });
  }
});

// flowMappingEntries leaves a colon-less entry (an implicit null value) out of `entries`, so
// without this check `on: {push, pull_request}` would read as no triggers at all.
fixtureTest('on: a colon-less flow-mapping entry is unread, at the trigger and at the sub-key level', (shape) => {
  for (const on of ['on: {push, pull_request}\n', 'on: { push: {}, pull_request }\n', 'on: {push: {branches, tags}}\n', 'on:\n  push: {branches}\n']) {
    bothEndings(on + JOBS, (t) => {
      const s = shape(t);
      assert.ok(s.unparsed.includes('on: block not read'), JSON.stringify([t, s.unparsed]));
      assert.equal(s.pushTrigger, false, JSON.stringify(t));
    });
  }
  // Controls: an empty map, a trailing comma and a keyed entry are no colon-less entry.
  for (const on of ['on: {push: {}}\n', 'on: { push: {}, }\n', 'on:\n  push: {branches: [main]}\n']) {
    bothEndings(on + JOBS, (t) => {
      const s = shape(t);
      assert.deepEqual(s.unparsed, [], JSON.stringify(t));
      assert.equal(s.pushTrigger, true, JSON.stringify(t));
    });
  }
});

fixtureTest('unparsed: each reason fires on its own fixture', (shape) => {
  const cases = [
    ['jobs:\n  a:\n    runs-on: x\n', 'no on: block'],
    ['on: push\n', 'no jobs: key'],
    [`on:\n\tpush:\n${JOBS}`, 'tab indentation in on:'],
    ['on: push\njobs:\n\ta:\n\t\truns-on: x\n', 'tab indentation in jobs:'],
    [`${MIN}concurrency:\n\tgroup: x\n`, 'tab indentation in concurrency:'],
    [`on: *t\n${JOBS}`, 'anchor or alias in on:'],
    [`on: &t\n  push:\n${JOBS}`, 'anchor or alias in on:'],
    [`on:\n  push:\n    branches: [main, *b]\n${JOBS}`, 'anchor or alias in on:'],
    ['on: push\njobs:\n  a: *j\n', 'anchor or alias in jobs:'],
    ['on: push\njobs:\n  <<: *base\n  a:\n    runs-on: x\n', 'anchor or alias in jobs:'],
    ['on: push\njobs:\n  <<: {a: {runs-on: x}}\n', 'anchor or alias in jobs:'],
    ['on: push\njobs:\n  a:\n    steps:\n      - *s\n', 'anchor or alias in jobs:'],
    [`${MIN}concurrency: *c\n`, 'anchor or alias in concurrency:'],
    [`${MIN}concurrency: &c\n  group: x\n`, 'anchor or alias in concurrency:'],
    [`name: &n CI\n${MIN}`, 'anchor or alias in name:'],
    [`name:\n\tCI\n${MIN}`, 'tab indentation in name:'],
    [`on: [push,\n  workflow_dispatch]\n${JOBS}`, 'on: block not read'],
    [`on: \${{ x }}\n${JOBS}`, 'on: block not read'],
    [`on:\n  push: nonsense\n${JOBS}`, 'on: block not read'],
    // text after a flow map's closing brace is unread, at the on: line and at a trigger value
    [`on: { push: {} } junk\n${JOBS}`, 'on: block not read'],
    [`on: { push: {} junk }\n${JOBS}`, 'on: block not read'],
    // a flow map that closes and reopens, or never closes its outer brace though it ends in `}`
    [`on: {pull_request: {}} {push: {}}\n${JOBS}`, 'on: block not read'],
    [`on: { push: { branches: [main] }\n${JOBS}`, 'on: block not read'],
    [`on:\n  push: {branches: [main]} {tags: [v1]}\n${JOBS}`, 'on: block not read'],
    [`on:\n  push: {branches: {x: y}\n${JOBS}`, 'on: block not read'],
    // a trigger value that does not start with `{` is no flow map, though it ends in one
    [`on:\n  push: x {}\n${JOBS}`, 'on: block not read'],
    [`on:\n  push: {branches: [main]} junk\n${JOBS}`, 'on: block not read'],
    [`on:\n  pull_request:\n    types: "ready_for_review"\n${JOBS}`, 'pull_request trigger not read'],
    [`on:\n  push:\n    branches: \${{ x }}\n${JOBS}`, 'push branches not read'],
    // an empty value inside a one-line flow mapping has no block list beneath it
    [`on: { push: { branches: } }\n- main\n${JOBS}`, 'push branches not read'],
    ['on: push\njobs: {}\n', 'jobs: not read'],
    ['on: push\njobs:\n', 'jobs: not read'],
    ['on: push\njobs:\n  a: {}\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    steps: [x]\n', 'jobs: not read'],
    // a step whose content is no `key:` entry is unreadable, never "a step with no if:"
    ['on: push\njobs:\n  a:\n    steps:\n      - {if: x, run: y}\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    steps:\n      - { name: n, if: "x" }\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    steps:\n      - run: x\n        not a key\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    steps:\n      -\n        {if: x}\n', 'jobs: not read'],
    // a `- ` line at a step's key column after a bare `-` that follows a keyed step is still a
    // nested sequence (each step starts with no key), and one after a key with a scalar value
    // is no value of that key
    ['on: push\njobs:\n  a:\n    steps:\n      - args:\n      -\n        - if: x\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    steps:\n      - name: n\n        - a\n', 'jobs: not read'],
    // the same at a job's key column: a `- ` line after a job key with a scalar value
    ['on: push\njobs:\n  a:\n    runs-on: x\n    - y\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    steps:\n      - run: a\n        name: n\n        - b\n', 'jobs: not read'],
    // nor after an empty key whose value turned out to be a deeper node, at a step or a job key
    ['on: push\njobs:\n  a:\n    steps:\n      - name:\n          n\n        - a\n        if: x\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    steps:\n      - with:\n          k: v\n        - a\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    runs-on:\n      x\n    - y\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    needs:\n      - b\n    - c\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    steps:\n      - run: a\n    - y\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    if:\n      x\n    - y\n', 'jobs: not read'],
    // a job key-column line that is neither a key nor a `- ` line is unreadable
    ['on: push\njobs:\n  a:\n    runs-on: x\n    junk\n', 'jobs: not read'],
    // a quote that never closes is unread, never a stray quote kept as text
    ['on: push\njobs:\n  a:\n    if: "a && b\n    runs-on: x\n', 'job a if: not read'],
    ["on: push\njobs:\n  a:\n    if: 'a\n", 'job a if: not read'],
    // the quote stops at the next line that is not deeper, though a later line would close it
    ['on: push\njobs:\n  a:\n    if: "a\n    runs-on: x"\n', 'job a if: not read'],
    // a `- ` line at a step's key column before any key is a nested sequence, not a value
    ['on: push\njobs:\n  a:\n    steps:\n      -\n        - if: x\n', 'jobs: not read'],
    ['on: push\njobs:\n  a:\n    if:\n    runs-on: x\n', 'job a if: not read'],
    // a double-quoted escape that cannot be decoded is unread, never kept as literal text
    ['on: push\njobs:\n  a:\n    if: "a \\q b"\n', 'job a if: not read'],
    ['on: push\njobs:\n  a:\n    if: "\\x4"\n', 'job a if: not read'],
    ['on: push\njobs:\n  a:\n    if: "\\u12G4 x"\n', 'job a if: not read'],
    ['on: push\njobs:\n  a:\n    if: "\\U00110000"\n', 'job a if: not read'],
    ['on: push\njobs:\n  a:\n    if: "a\\"\n', 'job a if: not read'],
    [`${MIN}concurrency: {group: x,\n`, 'concurrency not read'],
    [`${MIN}concurrency:\n`, 'concurrency not read'],
    // text after a flow map's closing brace, and a sub-key shallower than the first one
    [`${MIN}concurrency: {group: x} cancel-in-progress: true\n`, 'concurrency not read'],
    [`${MIN}concurrency: {group: x} {cancel-in-progress: true}\n`, 'concurrency not read'],
    [`${MIN}concurrency: {group: x} junk {cancel-in-progress: false}\n`, 'concurrency not read'],
    [`${MIN}concurrency: {group: {x: y}\n`, 'concurrency not read'],
    // a brace inside a quoted value is text: here the outer map closes before the value ends
    [`${MIN}concurrency: {group: '{'}}\n`, 'concurrency not read'],
    // a colon-less flow entry (an implicit null value) is unread, never "no cancel-in-progress"
    [`${MIN}concurrency: {group, cancel-in-progress}\n`, 'concurrency not read'],
    [`${MIN}concurrency: {group: x, cancel-in-progress}\n`, 'concurrency not read'],
    [`name: "C\\qI"\n${MIN}`, 'name: not read'],
    [`${MIN}concurrency:\n    group: x\n  cancel-in-progress: true\n`, 'concurrency not read'],
    [`${MIN}concurrency:\n  group: x\n  cancel-in-progress: 'true'\n`, 'cancel-in-progress value not read'],
  ];
  for (const [c, reason] of cases) {
    bothEndings(c, (t) => assert.deepEqual(shape(t).unparsed, [reason], JSON.stringify(t)));
  }
  // negative controls: none of these is an anchor or alias
  const controls = [
    'on: push\njobs:\n  a:\n    steps:\n      - run: ls *.md\n      - run: echo a *b\n',
    'on: push\njobs:\n  a:\n    if: a && b\n',
    "on:\n  push:\n    paths: ['**/*.md']\njobs:\n  a:\n    runs-on: x\n",
    'on: push\njobs:\n  a:\n    steps:\n      - run: |\n          - *not an alias in a script\n          key: *nor this\n',
    "on: push\njobs:\n  a:\n    if: \"x == '*y'\"\n",
  ];
  for (const c of controls) bothEndings(c, (t) => assert.deepEqual(shape(t).unparsed, [], JSON.stringify(t)));
});

fixtureTest('unparsed: reasons arrive in detection order, deduped', (shape) => {
  bothEndings('on: push\njobs:\n  a:\n    if:\n  a:\n    if:\n', (t) => assert.deepEqual(shape(t).unparsed, ['job a if: not read']));
  bothEndings('concurrency: *c\n', (t) => assert.deepEqual(shape(t).unparsed, ['no on: block', 'no jobs: key', 'anchor or alias in concurrency:']));
});

fixtureTest('BOM: a leading BOM reads as its BOM-less twin', (shape) => {
  const pr = "name: CI\non:\n  pull_request:\n    types: [opened]\n    paths: ['src/**']\njobs:\n  a:\n    if: github.event.pull_request.draft == false\n    steps:\n      - if: x\n        run: y\nconcurrency:\n  cancel-in-progress: true\n";
  const push = "on:\n  push:\n    branches: ['**']\njobs:\n  a:\n    runs-on: x\n";
  for (const f of [pr, push]) {
    bothEndings(f, (t) => assert.deepEqual(shape(`\uFEFF${t}`), shape(t)));
  }
  assert.deepEqual(shape(pr).prFilters, ['paths']);
  assert.equal(shape(`\uFEFF${push}`).pushBranches, 'all');
});

// tests/merge-verification.test.js's AC5.1 and I1 reader strings, inlined.
const DRAFT = 'jobs:\n  a:\n    if: github.event.pull_request.draft == false\n';
const READER_CASES = [
  ...['pull_request', 'pull_request_target'].map((trig) => `name: a\non:\n  push:\n  ${trig}:\n    types: [opened, ready_for_review]\n`),
  'on:\n  pull_request:\n    types:\n      - opened\n      - ready_for_review\n',
  'on:\n  pull_request:\n    types:\n    - opened\n    - ready_for_review\n',
  "on:\n  pull_request:\n    types:\n      - opened\n      - 'ready_for_review'  # trailing\n",
  'on:\n  pull_request:\n',
  'on: [push, pull_request]\n',
  'on: pull_request\n',
  'on:\n  - push\n  - pull_request\n',
  'on:\n- push\n- pull_request\n',
  'on:\n  pull_request:\n    branches: [main]\n',
  'on:\n  pull_request: {}\n',
  'on:\n  pull_request: null\n',
  'on: { pull_request: {} }\n',
  `on: {\n  pull_request: { types: [ready_for_review] } }\n${DRAFT}`,
  `on: { push: {}, pull_request: {\n  types: [ready_for_review] } }\n${DRAFT}`,
  `on: [push,\n  pull_request]\n${DRAFT}`,
  `on: *triggers\n${DRAFT}`,
  `on: \${{ fromJSON(x) }}\n${DRAFT}`,
  `on:\n  <<: *base\n${DRAFT}`,
  `on:\n  push:\n  <<: *base\n${DRAFT}`,
  `on:\n  - push\n  - *pr\n${DRAFT}`,
  `on: [push, *pr]\n${DRAFT}`,
  `on:\n  - push\n  - \${{ x }}\n${DRAFT}`,
  `on:\n- push\n- *pr\n${DRAFT}`,
  'on: push\n', 'on: [push, workflow_dispatch]\n', 'on: { push: {} }\n', 'on:\n  push:\n',
  'on:\n  - push\n  - workflow_dispatch\n',
  'on:\n- push\njobs:\n  a: {}\n',
  'on:\n  push:\njobs:\n  pull_request:\n    runs-on: x\n',
  'on:\n- push\nx:\n- pull_request\n',
  "on: { push: { branches: ['rel #1'] } }\n",
  'on: &t\n  push:\n',
];

test('AC6.2: readWorkflowShape copies readPullRequestWorkflow\'s four fields unchanged', () => {
  const pick = (r) => ({ prTrigger: r.prTrigger, types: r.types, typesDeclared: r.typesDeclared, draftReference: r.draftReference });
  // Re-run every fixture test's body with a collecting reader; ALL then holds each fixture's LF
  // and CRLF forms (every fixture test reads both).
  const ALL = [];
  for (const body of FIXTURE_BODIES) body((t) => { ALL.push(t); return mv.readWorkflowShape(t); });
  const every = [...new Set([...ALL, ...READER_CASES, ...READER_CASES.map((c) => c.replace(/\n/g, '\r\n'))])];
  assert.ok(ALL.length > 100, 'the fixtures above were collected');
  for (const t of every) {
    const pr = mv.readPullRequestWorkflow(t);
    const s = mv.readWorkflowShape(t);
    assert.deepEqual(pick(s), pick(pr), JSON.stringify(t));
    if (pr.unparsed) assert.ok(s.unparsed.includes('pull_request trigger not read'), JSON.stringify(t));
    else assert.ok(!s.unparsed.includes('pull_request trigger not read'), JSON.stringify(t));
  }
});

test('never throws: a stray CR or U+2028 left in a line reads as unparsed, not a throw', () => {
  // readPullRequestWorkflow itself throws on these (its `on:` line regex stops at the stray
  // terminator); the shape reports that read as `pull_request trigger not read`.
  for (const t of ['on: pull_request\r\r\njobs:\r\r\n  a:\r\r\n    if: x\r\r\n', 'on:\u2028 pull_request\njobs:\n  a:\u2028\n',
    'on:\r\n  pull_request:\r\r\njobs:\r\n  a:\r\n    runs-on: x\r\r\nconcurrency:\r\r\n  group: x\r\nname: n\r\r\n']) {
    let s;
    assert.doesNotThrow(() => { s = mv.readWorkflowShape(t); }, JSON.stringify(t));
    assert.ok(s.unparsed.length > 0, JSON.stringify(t));
  }
});

test('AC1.4: draftReference is true for the job whose step env reads the draft flag, false for its siblings', () => {
  const lf = [
    'on: pull_request', 'jobs:',
    '  changes:', '    runs-on: x', '    steps:', '      - run: ./detect.sh', '        env:', '          DRAFT: ${{ github.event.pull_request.draft }}',
    '  test:', '    needs: changes', "    if: needs.changes.outputs.suite == 'true'", '    runs-on: x', '    steps:', '      - run: npm test',
    '  lint:', '    runs-on: x', '    steps:', '      # github.event.pull_request.draft', '      - run: npm run lint', '',
  ].join('\n');
  for (const text of [lf, lf.replace(/\n/g, '\r\n')]) {
    const r = mv.readWorkflowShape(text);
    assert.deepEqual(r.unparsed, [], JSON.stringify(text.slice(0, 20)));
    assert.deepEqual(r.jobs.map((j) => [j.id, j.draftReference]), [['changes', true], ['test', false], ['lint', false]]);
  }
});

test('readWorkflowShape({prTriggers: true}) lists the PR triggers, null when on: is not read; with no option the field is absent', () => {
  const read = (on) => mv.readWorkflowShape(`${on}jobs:\n  a:\n    runs-on: x\n`, { prTriggers: true }).prTriggers;
  assert.deepEqual(read('on: pull_request\n'), ['pull_request']);
  assert.deepEqual(read('on: pull_request_target\n'), ['pull_request_target']);
  assert.deepEqual(read('on: [pull_request_target, pull_request]\n'), ['pull_request', 'pull_request_target']);
  assert.deepEqual(read('on:\n  pull_request_target:\n    branches: [main]\n  push:\n'), ['pull_request_target']);
  assert.deepEqual(read('on: push\n'), []);
  assert.equal(read('on: &t\n  pull_request:\n'), null);
  assert.equal(mv.readWorkflowShape('', { prTriggers: true }).prTriggers, null);
  assert.ok(!('prTriggers' in mv.readWorkflowShape('on: pull_request\njobs:\n  a:\n    runs-on: x\n')));
});

test('readWorkflowShape({runsOn: true}) gives each job its runs-on: plain scalar as written, else null; with no option the field is absent', () => {
  const text = [
    'on: pull_request', 'jobs:',
    '  a:', '    runs-on: ubuntu-latest # hosted',
    '  b:', '    runs-on: ${{ matrix.os }}',
    '  c:', "    runs-on: 'ubuntu-latest'",
    '  d:', '    runs-on: [self-hosted, linux]',
    '  e:', '    runs-on:', '      - self-hosted',
    '  f:', '    runs-on:', '      group: big',
    '  g:', '    runs-on: ubuntu-latest', '      more',
    '  h:', '    steps:', '      - run: a', '        runs-on: ubuntu-latest',
    '  i:', '    runs-on: |', '      ubuntu-latest', '',
  ].join('\n');
  bothEndings(text, (t) => {
    const shape = mv.readWorkflowShape(t, { runsOn: true });
    assert.deepEqual(shape.unparsed, []);
    assert.deepEqual(shape.jobs.map((j) => j.runsOn), ['ubuntu-latest', '${{ matrix.os }}', null, null, null, null, null, null, null]);
    assert.ok(mv.readWorkflowShape(t).jobs.every((j) => !('runsOn' in j)));
  });
});

// normalizeJobAnchors (#6452): the jobs: region with harmless anchors rewritten, fatal when an
// anchor or alias could change what either reader reads.
const DISPATCH_SHAPE = [
  'name: CI',
  'on:', '  pull_request:', '  push:', '    branches: [main]',
  'concurrency:', '  group: ci-${{ github.ref }}', '  cancel-in-progress: true',
  'jobs:',
  '  changes:', '    name: Detect changes', '    runs-on: ubuntu-latest',
  '    outputs:', '      suite: ${{ steps.d.outputs.suite }}',
  '    steps:',
  '      - &step-checkout', '        uses: actions/checkout@v4',
  '      - id: d', '        run: ./detect.sh',
  '        env:', '          DRAFT: ${{ github.event.pull_request.draft }}',
  '  test:', '    name: Test (${{ matrix.package }})', '    needs: changes',
  "    if: ${{ needs.changes.outputs.suite == 'true' }}",
  '    runs-on: ubuntu-latest',
  '    strategy:', '      matrix:', '        package: [packages/core, apps/web]',
  '    services: &test-services', '      postgres:', '        image: postgres:16',
  '    steps:',
  '      - *step-checkout',
  '      - &step-carry', '        name: Carry', '        run: ./carry.sh',
  '      - run: pnpm --filter ${{ matrix.package }} test',
  '  test-shard:', '    name: Shard', '    needs: [changes]',
  "    if: ${{ needs.changes.outputs.suite == 'true' }}",
  '    runs-on: ubuntu-latest',
  '    services: *test-services',
  '    steps:',
  '      - *step-checkout',
  '      - *step-carry',
  '',
].join('\n');

test('AC3.1: the dispatch shape is not fatal and returns the alias-step jobs', () => {
  const n = normalizeJobAnchors(DISPATCH_SHAPE);
  assert.equal(n.fatal, false);
  assert.deepEqual(n.partialStepJobs, ['test', 'test-shard']);
  assert.equal(n.text.split('\n').length, DISPATCH_SHAPE.split('\n').length);
});

test('AC3.2: both readers read the normalised text: ids, names, needs, if: as written, anchored steps listed', () => {
  const { text } = normalizeJobAnchors(DISPATCH_SHAPE);
  const shape = readWorkflowShape(text);
  const facts = readWorkflowFacts(text);
  assert.deepEqual(shape.unparsed, []);
  assert.deepEqual(facts.unparsed, []);
  assert.deepEqual(shape.jobs.map((j) => [j.id, j.if]), [
    ['changes', null],
    ['test', "${{ needs.changes.outputs.suite == 'true' }}"],
    ['test-shard', "${{ needs.changes.outputs.suite == 'true' }}"],
  ]);
  assert.deepEqual(facts.jobs.map((j) => [j.id, j.name, j.needs]), [
    ['changes', 'Detect changes', []],
    ['test', 'Test (${{ matrix.package }})', ['changes']],
    ['test-shard', 'Shard', ['changes']],
  ]);
  assert.deepEqual(facts.jobs[0].steps.map((s) => s.value), ['actions/checkout@v4', './detect.sh']);
  assert.deepEqual(facts.jobs[1].steps.map((s) => s.value), ['./carry.sh', 'pnpm --filter ${{ matrix.package }} test']);
  assert.deepEqual(facts.jobs[2].steps, []);
});

test('AC2.1: called as today, both readers still report anchor or alias in jobs:', () => {
  assert.ok(readWorkflowShape(DISPATCH_SHAPE).unparsed.includes('anchor or alias in jobs:'));
  assert.ok(readWorkflowFacts(DISPATCH_SHAPE).unparsed.includes('anchor or alias in jobs:'));
});

const job = (lines) => ['on: pull_request', 'jobs:', ...lines, ''].join('\n');
const FATAL = {
  'a: *j': job(['  base: &j', '    runs-on: x', '    steps:', '      - run: a', '  a: *j']),
  '<<: at the job-id column': job(['  <<: *base', '  a:', '    runs-on: x', '    steps:', '      - run: a']),
  "<<: at a job's key column": job(['  a:', '    <<: *base', '    runs-on: x', '    steps:', '      - run: a']),
  'if: *c': job(['  a:', '    if: *c', '    runs-on: x', '    steps:', '      - run: a']),
  'name: &n x': job(['  a:', '    name: &n x', '    runs-on: x', '    steps:', '      - run: a']),
  'needs: *n': job(['  a:', '    needs: *n', '    runs-on: x', '    steps:', '      - run: a']),
  'an alias inside a needs: block list': job(['  a:', '    needs:', '      - *n', '    runs-on: x', '    steps:', '      - run: a']),
  'an alias inside strategy:': job(['  a:', '    strategy:', '      matrix: *m', '    runs-on: x', '    steps:', '      - run: a']),
  'steps: *s': job(['  a:', '    runs-on: x', '    steps: *s']),
  'an alias after a line the walk cannot place': job(['  a:', '    runs-on: x', '   odd: 1', '    env: *e']),
  'a rewritten line still flagged (the post-check)': job(['  a:', '    runs-on: x', '    env: &e *f']),
};
for (const [label, text] of Object.entries(FATAL)) {
  test(`AC4.1: the normaliser is fatal for ${label}`, () => {
    assert.deepEqual(normalizeJobAnchors(text), { fatal: true, text: null, partialStepJobs: [] });
  });
}

test('step-level anchors and merge keys mark the job partial and leave it readable', () => {
  for (const line of ['        <<: *common', '        if: *cond', '        run: &r npm test', '        uses: *u', '        working-directory: *w']) {
    const n = normalizeJobAnchors(job(['  a:', '    runs-on: x', '    steps:', '      - name: s', line]));
    assert.equal(n.fatal, false, line);
    assert.deepEqual(n.partialStepJobs, ['a'], line);
    assert.deepEqual(readWorkflowShape(n.text).unparsed, [], line);
  }
});

test('harmless anchors leave partialStepJobs empty: a step opened by an anchor, a with: alias, an unread job key', () => {
  const n = normalizeJobAnchors(job(['  a:', '    runs-on: x', '    env: &e', '      A: 1', '    steps:', '      - &s run: npm test', '        with: *w', '      - uses: x/y@v1', '        with:', '          <<: *w']));
  assert.equal(n.fatal, false);
  assert.deepEqual(n.partialStepJobs, []);
  assert.deepEqual(readWorkflowFacts(n.text).jobs[0].steps.map((s) => s.value), ['npm test', 'x/y@v1']);
});

test('a rewrite that would drop a draft-flag read is fatal; the same read without an alias, or an alias without it, is not', () => {
  const draft = (w) => job(['  a:', '    runs-on: x', '    services: *s', '    steps:', '      - uses: x/y@v1', `        with: ${w}`]);
  assert.deepEqual(normalizeJobAnchors(draft('[ *x, ${{ github.event.pull_request.draft }} ]')), { fatal: true, text: null, partialStepJobs: [] });
  const kept = normalizeJobAnchors(draft('[ 1, ${{ github.event.pull_request.draft }} ]'));
  assert.equal(kept.fatal, false);
  assert.equal(readWorkflowShape(kept.text).jobs[0].draftReference, true);
  const noDraft = normalizeJobAnchors(draft('[ *x, 1 ]'));
  assert.equal(noDraft.fatal, false);
  assert.deepEqual(noDraft.partialStepJobs, []);
  assert.ok(noDraft.text.includes('        with: {}\n'));
});

test('a step name: alias reads as the placeholder name, the step stays listed and the job is not partial', () => {
  const n = normalizeJobAnchors(job(['  a:', '    runs-on: x', '    steps:', '      - name: *n', '        run: npm test']));
  assert.equal(n.fatal, false);
  assert.deepEqual(n.partialStepJobs, []);
  const facts = readWorkflowFacts(n.text);
  assert.deepEqual(facts.unparsed, []);
  assert.deepEqual(facts.jobs[0].steps.map((s) => [s.kind, s.value]), [['command', 'npm test']]);
});

// The draft-flag guarantee: in a file that reads the draft flag, a job another job reads as
// needs.{id}.outputs (a gating job) that holds a literal `*` is fatal.
const DRAFT_EXPR = '${{ github.event.pull_request.draft }}';
const FATAL_RESULT = { fatal: true, text: null, partialStepJobs: [] };
const consult = (id) => ['  t:', '    needs: [g]', `    if: \${{ needs.${id}.outputs.go == 'true' }}`, '    runs-on: x', '    steps:', '      - run: t'];
const GATING = {
  'an alias step in a gating job whose anchored step reads the draft flag': (d, id) => job([
    '  a:', '    runs-on: x', '    steps:', '      - &s', `        run: echo ${d}`,
    '  g:', '    runs-on: x', '    outputs:', '      go: x', '    steps:', '      - *s', ...consult(id)]),
  'a job-level alias in a gating job whose anchor reads the draft flag': (d, id) => job([
    '  a:', '    runs-on: x', '    env: &e', `      D: ${d}`, '    steps:', '      - run: a',
    '  g:', '    runs-on: x', '    outputs:', '      go: x', '    env: *e', '    steps:', '      - run: g', ...consult(id)]),
};
for (const [label, make] of Object.entries(GATING)) {
  test(`AC4.1: the normaliser is fatal for ${label}; not without the draft read, or with the anchoring job consulted`, () => {
    bothEndings(make(DRAFT_EXPR, 'g'), (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
    for (const text of [make('plain', 'g'), make(DRAFT_EXPR, 'a')]) {
      bothEndings(text, (t) => {
        const n = normalizeJobAnchors(t);
        assert.equal(n.fatal, false);
        assert.deepEqual(readWorkflowShape(n.text).unparsed, []);
        assert.deepEqual(readWorkflowFacts(n.text).unparsed, []);
      });
    }
  });
}

// The round-4 re-review's shapes, each importing into a gating job: the literal `*` decides.
const REVIEW_SHAPES = {
  'an anchor after a JSON-style key in a flow map': job([
    '  a:', '    runs-on: x', `    env: {"D":&d '${DRAFT_EXPR}'}`, '    steps:', '      - run: a',
    '  g:', '    runs-on: *d', '    outputs:', '      go: x', '    steps:', '      - run: g', ...consult('g')]),
  'an anchor and alias whose name starts with -': job([
    '  a:', '    runs-on: x', '    env: &-e', `      D: ${DRAFT_EXPR}`, '    steps:', '      - run: a',
    '  g:', '    runs-on: x', '    outputs:', '      go: x', '    env: *-e', '    steps:', '      - run: g',
    '  x:', '    runs-on: x', '    services: &s', '      db:', '        image: x', '    steps:', '      - run: x',
    '  y:', '    runs-on: x', '    services: *s', '    steps:', '      - run: y', ...consult('g')]),
  'a multi-line flow collection in a step item, continued at the job-key column': job([
    '  a:', '    runs-on: x', '    steps:', '      - run: a', '        env: &e {', `    D: '${DRAFT_EXPR}' }`,
    '  g:', '    runs-on: x', '    outputs:', '      go: x', '    steps:', '      - run: g', '        env: *e', ...consult('g')]),
  'a document-root anchor': ['--- &root', 'on: pull_request', 'jobs:',
    '  a:', '    runs-on: x', '    steps:', `      - run: echo ${DRAFT_EXPR}`,
    '  g:', '    runs-on: x', '    outputs:', '      go: x', '    env: *root', '    steps:', '      - run: g', ...consult('g'), ''].join('\n'),
  "the cost: a quoted glob in a gating job's with: value": job([
    '  a:', '    runs-on: x', '    steps:', `      - run: echo ${DRAFT_EXPR}`,
    '  g:', '    runs-on: x', '    outputs:', '      go: x', '    steps:', '      - uses: actions/upload-artifact@v4', '        with:', "          path: '*.md'",
    '  x:', '    runs-on: x', '    services: *s', '    steps:', '      - run: x', ...consult('g')]),
};
for (const [label, text] of Object.entries(REVIEW_SHAPES)) {
  test(`AC4.1: the normaliser is fatal for ${label}, consulted as needs.g.outputs`, () => {
    bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
  });
}

test('an alias-holding job no line consults as needs.{id}.outputs, in a file that reads the draft flag: not fatal', () => {
  const text = job(['  a:', '    runs-on: x', '    env: &e', '      A: 1', '    steps:', '      - &s', '        run: a',
    '  b:', '    runs-on: x', '    steps:', `      - run: echo ${DRAFT_EXPR}`,
    '  c:', '    runs-on: x', '    env: *e', '    steps:', '      - *s']);
  bothEndings(text, (t) => {
    const n = normalizeJobAnchors(t);
    assert.equal(n.fatal, false);
    assert.equal(readWorkflowShape(n.text).jobs[1].draftReference, true);
  });
  // The dispatch shape: test and test-shard hold aliases, only changes is read as needs.changes.outputs.
  bothEndings(DISPATCH_SHAPE, (t) => {
    const n = normalizeJobAnchors(t);
    assert.equal(n.fatal, false);
    assert.deepEqual(readWorkflowShape(n.text).jobs[0].draftReference, true);
  });
});

test('needs.{id}.result is no outputs read, and an id that prefixes another is not consulted: not fatal', () => {
  const result = job(['  a:', '    runs-on: x', '    steps:', `      - run: echo ${DRAFT_EXPR}`,
    '  g:', '    runs-on: x', '    services: *s', '    steps:', '      - run: g',
    '  t:', '    needs: [g]', "    if: ${{ needs.g.result == 'success' }}", '    runs-on: x', '    steps:', '      - run: t']);
  const prefix = job(['  a:', '    runs-on: x', '    steps:', `      - run: echo ${DRAFT_EXPR}`,
    '  test:', '    runs-on: x', '    services: *s', '    steps:', '      - run: test',
    '  test-shard:', '    runs-on: x', '    outputs:', '      go: x', '    steps:', '      - run: shard',
    '  t:', '    needs: [test-shard]', "    if: ${{ needs.test-shard.outputs.go == 'true' }}", '    runs-on: x', '    steps:', '      - run: t']);
  for (const text of [result, prefix]) bothEndings(text, (t) => assert.equal(normalizeJobAnchors(t).fatal, false));
});

test("a `*` only inside a gating job's run: | block is a shell glob: not fatal", () => {
  const text = job(['  a:', '    runs-on: x', '    steps:', `      - run: echo ${DRAFT_EXPR}`,
    '  g:', '    runs-on: x', '    outputs:', '      go: x', '    steps:', '      - run: |', '          ls *.md',
    '  x:', '    runs-on: x', '    services: *s', '    steps:', '      - run: x', ...consult('g')]);
  bothEndings(text, (t) => assert.equal(normalizeJobAnchors(t).fatal, false));
});

test('an alias naming an anchor defined nowhere, with a draft read in a job holding no anchor: not fatal', () => {
  const lines = (env) => job(['  a:', '    runs-on: x', '    env: &e', '      A: 1', '    steps:', '      - run: a', '  b:', '    runs-on: x', `    ${env}`,
    '    steps:', `      - run: echo ${DRAFT_EXPR}`]);
  const expected = lines('env: {}').replace('    env: &e\n', '    env:\n');
  bothEndings(lines('env: *missing'), (t) => assert.deepEqual(normalizeJobAnchors(t), {
    fatal: false, text: t.includes('\r\n') ? expected.replace(/\n/g, '\r\n') : expected, partialStepJobs: [],
  }));
});

// Rule B: a jobs: line with a token the strict detector does not flag has no rewrite. These
// shapes hold an anchor the strict detector does not see; each is fatal whatever it imports.
const LOOSE_SHAPES = {
  'a bare anchor line over a same-column sequence': ['    runs-on:', '      &r', `      - ${DRAFT_EXPR}`],
  'a bare anchor line over a same-column mapping': ['    env:', '      &e', `      D: ${DRAFT_EXPR}`],
  'a tag before the anchor': [`    runs-on: !!str &r ${DRAFT_EXPR}`],
  'a tag before a mapping anchor': ['    env: !!map &e', `      D: ${DRAFT_EXPR}`],
  'a verbatim tag before the anchor': [`    runs-on: !<tag:yaml.org,2002:str> &r ${DRAFT_EXPR}`],
};
for (const [label, anchorLines] of Object.entries(LOOSE_SHAPES)) {
  test(`AC4.1: the normaliser is fatal for ${label}, aliased in another job`, () => {
    const alias = anchorLines[0].includes('env:') ? '    env: *e' : '    runs-on: *r';
    const text = job(['  a:', ...anchorLines, '    steps:', '      - run: a', '  b:', alias, '    steps:', '      - run: b']);
    bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
  });
}

test('Rule B: a jobs: token form the strict detector does not flag is fatal, with no draft read in the file', () => {
  const withAlias = (line) => job(['  a:', '    runs-on: x', '    services: *s', line, '    steps:', '      - run: a']);
  const bare = job(['  a:', '    runs-on:', '      &r', '      - x', '    steps:', '      - run: a', '  b:', '    runs-on: *r']);
  for (const text of [withAlias('    env: { D: 1, E: *x }'), withAlias('    env: {"E":*d}'), withAlias('    env: *-e'), bare]) {
    bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT, JSON.stringify(t)));
  }
});

test('Rule B: `&&` in an if: or an expression is no token', () => {
  const text = job(['  a:', '    if: a && b', '    runs-on: x', '    services: *s', '    steps:', '      - run: echo ${{ x && y }}']);
  bothEndings(text, (t) => {
    const n = normalizeJobAnchors(t);
    assert.equal(n.fatal, false);
    assert.deepEqual(readWorkflowShape(n.text).unparsed, []);
  });
});

test('AC4.1: the normaliser is fatal for a needs.{id}.outputs read on a #-led line of a block if:', () => {
  const text = job(['  a:', '    runs-on: x', '    env: &e', `      D: ${DRAFT_EXPR}`, '    steps:', '      - run: a',
    '  g:', '    runs-on: x', '    outputs:', '      go: x', '    env: *e', '    steps:', '      - run: g',
    '  t:', '    needs: [g]', '    if: >-', "      #${{ needs.g.outputs.go == 'true' }}", '    runs-on: x', '    steps:', '      - run: t']);
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
});

// With nothing the strict detector flags in jobs:, a token at a node start is still a form the
// normaliser does not understand: fatal. A token-like run inside a plain or quoted scalar is not.
const g = (lines) => ['  g:', '    runs-on: x', '    outputs:', '      go: x', ...lines, '    steps:', '      - run: g', ...consult('g')];
const NODE_START = {
  'S1: a flow-map anchor and a flow-map alias': job(['  a:', '    runs-on: x', `    env: {D: &d "${DRAFT_EXPR}"}`, '    steps:', '      - run: a', ...g(['    env: {E: *d}'])]),
  'S1b: JSON-style flow-map keys': job(['  a:', '    runs-on: x', `    env: {"D":&d '${DRAFT_EXPR}'}`, '    steps:', '      - run: a', ...g(['    env: {"E":*d}'])]),
  'S2: a top-level anchor aliased in a flow map': ['on: pull_request', `x-d: &d "${DRAFT_EXPR}"`, 'jobs:', ...g(['    env: {E: *d}']), ''].join('\n'),
  'an alias whose name starts with - as a whole value': job(['  a:', '    runs-on: x', '    env: *-e', '    steps:', '      - run: a']),
  'a bare alias line under runs-on:': job(['  a:', '    runs-on:', '      *r', '    steps:', '      - run: a']),
  'a bare anchor line under runs-on:': job(['  a:', '    runs-on:', '      &r', '      - x', '    steps:', '      - run: a']),
  'a tag before an alias': job(['  a:', '    runs-on: !!str *x', '    steps:', '      - run: a']),
  'a flow-map alias with no draft read': job(['  a:', '    runs-on: x', '    env: { D: 1, E: *x }', '    steps:', '      - run: a']),
};
for (const [label, text] of Object.entries(NODE_START)) {
  test(`AC4.1: the normaliser is fatal for ${label}, with nothing the strict detector flags in jobs:`, () => {
    assert.ok(!readWorkflowShape(text).unparsed.includes('anchor or alias in jobs:'));
    bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
  });
}

test('a token-like run inside a scalar is no node start: the text comes back unchanged', () => {
  const texts = [
    job(['  a:', '    runs-on: x', '    steps:', '      - run: cat *.log']),
    job(['  a:', '    runs-on: x', '    steps:', '      - run: a && b']),
    job(['  a:', '    if: x &y', '    runs-on: x', '    steps:', '      - run: a']),
    job(['  a:', '    runs-on: x', '    steps:', '      - uses: x/y@v1', '        with:', "          path: '*.md'"]),
    job(['  a:', '    runs-on: x', '    steps:', '      - uses: x/y@v1', '        with: { path: "*.md" }']),
    job(['  a:', '    runs-on: x', '    strategy:', '      matrix: { os: [a, b] }', '    steps:', '      - run: a']),
  ];
  for (const text of texts) bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), { fatal: false, text: t, partialStepJobs: [] }, JSON.stringify(t)));
});

// Final fix wave (#6452), parked Task 2 (b): inside a flow collection only a token directly after
// `[`, `{`, `,` or a key's `:` is a node start; a space-led token inside a plain scalar there is text.
const FLOW_SCALAR = {
  'a glob in a flow-map value': job(['  a:', '    runs-on: x', '    steps:', '      - uses: x/y@v1', '        with: { args: --check *.py }']),
  'an & inside a flow sequence item': job(['  a:', '    runs-on: x', '    strategy:', '      matrix: { cmd: [make a &b] }', '    steps:', '      - run: a']),
};
for (const [label, text] of Object.entries(FLOW_SCALAR)) {
  test(`parked (b): ${label} in an anchor-free workflow comes back unchanged and reads as on main`, () => {
    bothEndings(text, (t) => {
      assert.deepEqual(normalizeJobAnchors(t), { fatal: false, text: t, partialStepJobs: [] }, JSON.stringify(t));
      assert.deepEqual(readWorkflowShape(normalizeJobAnchors(t).text), readWorkflowShape(t));
      assert.deepEqual(readWorkflowShape(t).unparsed, []);
      assert.deepEqual(readWorkflowFacts(normalizeJobAnchors(t).text), readWorkflowFacts(t));
      assert.deepEqual(readWorkflowFacts(t).unparsed, []);
    });
  });
}

// Final fix wave (#6452), parked Task 2 (a): a multi-line flow collection's continuation lines are
// flow content to the node-start gate. C9: an alias after the line break of a flow map in a
// consulted job; C3: an alias after a comma on a continuation line of a flow sequence there. The
// anchor is top-level, so nothing in jobs: is flagged and only the gate can see the import.
const FLOW_CONTINUATION = {
  'C9: `env: {A: 1,` / `B: 2, F: *d}` in a consulted job': ['on: pull_request', `x-d: &d "${DRAFT_EXPR}"`, 'jobs:', ...g(['    env: {A: 1,', '      B: 2, F: *d}']), ''].join('\n'),
  'C3: `env: {A: [1,` / `2, *d]}` in a consulted job': ['on: pull_request', `x-d: &d "${DRAFT_EXPR}"`, 'jobs:', ...g(['    env: {A: [1,', '      2, *d]}']), ''].join('\n'),
};
for (const [label, text] of Object.entries(FLOW_CONTINUATION)) {
  test(`parked (a): ${label} is fatal, with nothing the strict detector flags in jobs:`, () => {
    assert.ok(!readWorkflowShape(text).unparsed.includes('anchor or alias in jobs:'));
    bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT, JSON.stringify(t)));
  });
}

test('parked (a): a plain scalar continued across lines inside a flow map is text, not a node start', () => {
  const text = job(['  a:', '    runs-on: x', '    steps:', '      - uses: x/y@v1', '        with: { args: --check', '          *.py, b: 1 }']);
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), { fatal: false, text: t, partialStepJobs: [] }, JSON.stringify(t)));
});

// Targeted fix (#6452, N2): a `[` or `{` opens a tracked flow collection only at a node start, and
// a line deeper than a line holding a non-empty plain scalar is that scalar's continuation (text).
// A collection still open at a line no deeper than its opener, or at the region's end, is fatal;
// after a collection closes, the rest of its line is judged as a node start again.
const TOP_D = (lines) => ['on: pull_request', `x-d: &d "${DRAFT_EXPR}"`, 'jobs:', ...g(lines), ''].join('\n');
const UNBALANCED_NOTE = ['    env:', '      NOTE: see the list', '        [unbalanced'];
const FLOW_GATE_FATAL = {
  'N2 (a): an alias on its own line under a bare `-`, after a plain scalar continued by an unbalanced `[`':
    TOP_D([...UNBALANCED_NOTE, '    strategy:', '      matrix:', '        draft:', '          -', '            *d']),
  'N2 (a): `- - *d` after a plain scalar continued by an unbalanced `[`':
    TOP_D([...UNBALANCED_NOTE, '    strategy:', '      matrix:', '        draft:', '          - - *d']),
  'N2 (a): `- - *d` after a plain scalar continued by an unbalanced `{`':
    TOP_D(['    env:', '      NOTE: see the map', '        {unbalanced', '    strategy:', '      matrix:', '        draft:', '          - - *d']),
  'N2 (b): a flow map as a block key followed by an alias, under a bare key': TOP_D(['    env:', '      {k: 1}: *d']),
  'N2 (b): a flow map as a sibling block key followed by an alias': TOP_D(['    env:', '      A: 1', '      {k: 1}: *d']),
  'N2 (b): a multi-line flow key closed, then an alias': TOP_D(['    env:', '      {k: 1,', '        j: 2}: *d']),
  'rule 2: a collection still open at a line no deeper than its opener': job(['  a:', '    runs-on: x', '    env: [a,', '    steps:', '      - run: a']),
  'rule 2: a collection still open at the next job': job(['  a:', '    runs-on: x', '    steps:', '      - run: a', '    env: {A: 1,', '  b:', '    runs-on: x']),
  'rule 2: a collection still open at the end of jobs:': job(['  a:', '    runs-on: x', '    steps:', '      - run: a', '    env: {A: 1,', '      B: 2']),
};
for (const [label, text] of Object.entries(FLOW_GATE_FATAL)) {
  test(`flow gate: ${label} is fatal, with nothing the strict detector flags in jobs:`, () => {
    assert.ok(!readWorkflowShape(text).unparsed.includes('anchor or alias in jobs:'));
    bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT, JSON.stringify(t)));
  });
}

// Follow-up ruling: a line no deeper than the opener whose first character closes a bracket is flow
// content (GitHub accepts `os: [` … `]` with the `]` at the key's indentation); any other is fatal.
const DEDENT_CLOSE = {
  'a flow sequence': ['    strategy:', '      matrix:', '        os: [', '          ubuntu-latest,', '          windows-latest', '        ]'],
  'a flow map': ['    strategy:', '      matrix:', '        cfg: {', '          os: ubuntu-latest,', '          node: 20', '        }'],
};
for (const [label, lines] of Object.entries(DEDENT_CLOSE)) {
  test(`flow gate: an anchor-free gating job with ${label} closed at the key's own indentation comes back unchanged`, () => {
    const text = job(g(lines));
    bothEndings(text, (t) => {
      assert.deepEqual(normalizeJobAnchors(t), { fatal: false, text: t, partialStepJobs: [] }, JSON.stringify(t));
      assert.deepEqual(readWorkflowShape(t).unparsed, []);
      assert.deepEqual(readWorkflowFacts(t).unparsed, []);
    });
  });
}
const DEDENT_FATAL = {
  'an alias after a comma inside a collection closed at the key\'s indentation':
    TOP_D(['    strategy:', '      matrix:', '        os: [', '          ubuntu-latest, *d', '        ]']),
  'a bare `-` / `*d` pair after a collection closed at the key\'s indentation':
    TOP_D(['    strategy:', '      matrix:', '        os: [', '          ubuntu-latest', '        ]', '        draft:', '          -', '            *d']),
  'a dedented line that does not start with a closing bracket while the collection is open':
    job(['  a:', '    runs-on: x', '    strategy:', '      matrix:', '        os: [', '          a,', '        b]', '    steps:', '      - run: a']),
};
for (const [label, text] of Object.entries(DEDENT_FATAL)) {
  test(`flow gate: ${label} is fatal`, () => {
    assert.ok(!readWorkflowShape(text).unparsed.includes('anchor or alias in jobs:'));
    bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT, JSON.stringify(t)));
  });
}

test('flow gate: an anchor-free plain scalar continued by lines that begin `[note` and `{x` comes back unchanged and reads as on main', () => {
  const text = job(['  a:', '    runs-on: x', '    env:', '      NOTE: see the list', '        [note the bracket', '        {x', '    strategy:',
    '      matrix:', '        os: [a, b]', '    steps:', '      - name: Build', '        run: echo the', '          [step note', '        shell: bash']);
  bothEndings(text, (t) => {
    assert.deepEqual(normalizeJobAnchors(t), { fatal: false, text: t, partialStepJobs: [] }, JSON.stringify(t));
    assert.deepEqual(readWorkflowShape(t).unparsed, []);
    assert.deepEqual(readWorkflowFacts(t).unparsed, []);
  });
});

test('flow gate: a key after a `- key: value` line at the key\'s column is no continuation: its alias is a node start', () => {
  const text = TOP_D(['    strategy:', '      matrix:', '        include:', '          - name: a', '            ? *d', '            : x']);
  assert.ok(!readWorkflowShape(text).unparsed.includes('anchor or alias in jobs:'));
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
});

test('a file with aliases and no draft-flag read: the gating-job check reads nothing, no verdict change', () => {
  // The expected value is what cbf93fc68c (span pass always on) gives for the same text.
  const text = job(['  a:', '    runs-on: x', '    env: &e', '      A: 1', '    steps:', '      - &s', '        run: a',
    '  b:', '    runs-on: x', '    env: *e', '    steps:', '      - *s']);
  const expected = job(['  a:', '    runs-on: x', '    env:', '      A: 1', '    steps:', '      -', '        run: a',
    '  b:', '    runs-on: x', '    env: {}', '    steps:', '      - name: aliased step']);
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), {
    fatal: false, text: t.includes('\r\n') ? expected.replace(/\n/g, '\r\n') : expected, partialStepJobs: ['b'],
  }));
});

test('a rewrite with no result is fatal: an alias item followed by more text under an unread key', () => {
  const text = job(['  a:', '    runs-on: x', '    env:', '      - *x foo', '    steps:', '      - run: a']);
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), { fatal: true, text: null, partialStepJobs: [] }));
});

test('a text with no anchor in jobs:, a tab in jobs:, block-scalar script text and CRLF line ends', () => {
  const plain = job(['  a:', '    runs-on: x', '    steps:', '      - run: |', '          echo *.js &', '          wait']);
  assert.deepEqual(normalizeJobAnchors(plain), { fatal: false, text: plain, partialStepJobs: [] });
  const tab = job(['  a:', '\t  runs-on: x', '    services: *s']);
  assert.deepEqual(normalizeJobAnchors(tab), { fatal: false, text: tab, partialStepJobs: [] });
  const crlf = normalizeJobAnchors(DISPATCH_SHAPE.replace(/\n/g, '\r\n'));
  assert.equal(crlf.fatal, false);
  assert.deepEqual(crlf.partialStepJobs, ['test', 'test-shard']);
  assert.deepEqual(normalizeJobAnchors(42), { fatal: true, text: null, partialStepJobs: [] });
});

test('an anchor in on: keeps its reason after normalising', () => {
  const n = normalizeJobAnchors('on:\n  pull_request: &pr\n    types: [opened]\njobs:\n  a:\n    runs-on: x\n    services: *s\n    steps:\n      - run: a\n');
  assert.equal(n.fatal, false);
  assert.deepEqual(readWorkflowShape(n.text).unparsed.filter((r) => r.includes('anchor')), ['anchor or alias in on:']);
});
