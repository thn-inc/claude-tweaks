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
    ['    if: github.event.pull_request.draft == false\n', 'github.event.pull_request.draft == false'],
    ['    if: "github.event.pull_request.draft == false"\n', 'github.event.pull_request.draft == false'],
    ["    if: 'github.event.pull_request.draft == false' # c\n", 'github.event.pull_request.draft == false'],
    ['    if: ${{ !github.event.pull_request.draft }}\n', '${{ !github.event.pull_request.draft }}'],
    ['    if: |\n      a &&\n      b\n', 'a && b'],
    ['    if: >-\n      a\n      && b\n', 'a && b'],
    ['    if: a\n      && b\n', 'a && b'],
    ['    if:\n      a && b\n', 'a && b'],
    // a plain value's comment is stripped on its first line and on a continuation line
    ['    if: a == b # c\n', 'a == b'],
    ['    if: a\n      && b # c\n', 'a && b'],
    // a block scalar's deeper `#` line is text, never a comment
    ['    if: |\n      a\n      # b\n', 'a # b'],
    // the rest of YAML's double-quoted escape set decodes to the character it names
    ["    if: \"contains(x, '\\n')\"\n", "contains(x, '\n')"],
    ['    if: "a\\tb\\/c\\u00e9\\x41\\U0001F600\\ d\\_e\\0f\\\tg"\n', 'a\tb/c\u00e9A\u{1F600} d\u00a0e\0f\tg'],
    ['    if: "\\a\\b\\v\\f\\r\\e\\N\\L\\P"\n', '\x07\b\v\f\r\x1b\u0085\u2028\u2029'],
    // a multi-line double-quoted scalar: an escaped line break joins with nothing, a plain line
    // break folds to one space, an empty line folds to a newline, and `#` inside it is text
    ['    if: "a\\\n      b"\n', 'ab'],
    ['    if: "a &&\n      b"\n', 'a && b'],
    ['    if: "a\n\n      b"\n', 'a\nb'],
    ['    if: "a &&\n      b # c"\n', 'a && b # c'],
    ["    if: 'it''s &&\n      x'\n", "it's && x"],
    ['    if:\n      "a == b"\n', 'a == b'],
    // a line break drops the line's trailing whitespace, on the first line and on a continuation
    ['    if: "a   \n      b"\n', 'a b'],
    ['    if: "a\n      b   \n      c"\n', 'a b c'],
    // but an escaped space or tab before the break is text, never an escaped line break
    ['    if: "a\\ \n      b"\n', 'a  b'],
    ['    if: "a\\\t\n      b"\n', 'a\t b'],
    ['    if: "a\\ \n\n      b"\n', 'a \nb'],
    ['    if:\n      "a\\ \n      b"\n', 'a  b'],
    ['    if: "a\n      b\\ \n      c"\n', 'a b  c'],
    ['    if: "a\n      b\\\t\n      c"\n', 'a b\t c'],
    // two quoted scalars, or text after the closing quote, are plain text kept as written
    ["    if: 'a' != 'b'\n", "'a' != 'b'"],
    ['    if: "a" == "b"\n', '"a" == "b"'],
    ['    if: "a"\n      && b\n', '"a" && b'],
    // block and folded scalars carry no quoting: their text is never quote-stripped or unescaped
    ["    if: >-\n      'x''' == y'\n", "'x''' == y'"],
    ["    if: |\n      'a' != 'b'\n", "'a' != 'b'"],
    // YAML quote escapes are undone: '' in single quotes, \" and \\ in double quotes
    ["    if: 'github.actor != ''bot'''\n", "github.actor != 'bot'"],
    ['    if: "a == \\"b\\" && c == \'\\\\\'"\n', 'a == "b" && c == \'\\\''],
  ];
  for (const [body, want] of cases) {
    bothEndings(`on: pull_request\njobs:\n  a:\n${body}    runs-on: x\n  b:\n    runs-on: y\n`, (t) => {
      const s = shape(t);
      assert.deepEqual(s.jobs, [
        { id: 'a', if: want, stepIfCount: 0, concurrency: false, draftReference: want.includes('pull_request.draft') },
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
  const r = mv.readWorkflowShape([
    'on: pull_request', 'jobs:',
    '  changes:', '    runs-on: x', '    steps:', '      - run: ./detect.sh', '        env:', '          DRAFT: ${{ github.event.pull_request.draft }}',
    '  test:', '    needs: changes', "    if: needs.changes.outputs.suite == 'true'", '    runs-on: x', '    steps:', '      - run: npm test',
    '  lint:', '    runs-on: x', '    steps:', '      # github.event.pull_request.draft', '      - run: npm run lint', '',
  ].join('\n'));
  assert.deepEqual(r.unparsed, []);
  assert.deepEqual(r.jobs.map((j) => [j.id, j.draftReference]), [['changes', true], ['test', false], ['lint', false]]);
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

// Rule C: an alias in jobs: may import a draft-flag read when some unit (the step item an anchor
// sits in, else its whole job, else the non-jobs part) holds both an anchor and a draft read.
const DRAFT_EXPR = '${{ github.event.pull_request.draft }}';
const FATAL_RESULT = { fatal: true, text: null, partialStepJobs: [] };
const SPAN_CASES = {
  'a job env: alias whose anchor reads the draft flag': (d) => job([
    '  a:', '    runs-on: x', '    env: &e', `      D: ${d}`, '    steps:', '      - run: a',
    '  b:', '    runs-on: x', '    env: *e', '    steps:', '      - run: b']),
  'an alias step whose anchored step reads the draft flag in run:': (d) => job([
    '  a:', '    runs-on: x', '    steps:', '      - &s', `        run: echo ${d}`,
    '  b:', '    runs-on: x', '    steps:', '      - *s']),
  'an alias step whose anchored step reads the draft flag in env:': (d) => job([
    '  a:', '    runs-on: x', '    steps:', '      - &s', '        run: a', '        env:', `          D: ${d}`,
    '  b:', '    runs-on: x', '    steps:', '      - *s']),
  'an anchor on a later line of a step item whose own lines read the draft flag': (d) => job([
    '  a:', '    runs-on: x', '    steps:', '      - name: x', '        uses: y/z@v1', '        with: &w', `          D: ${d}`,
    '  b:', '    runs-on: x', '    steps:', '      - uses: y/z@v1', '        with: *w']),
};
for (const [label, make] of Object.entries(SPAN_CASES)) {
  test(`AC4.1: the normaliser is fatal for ${label}; without the draft read it is not`, () => {
    bothEndings(make(DRAFT_EXPR), (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
    bothEndings(make('plain'), (t) => {
      const n = normalizeJobAnchors(t);
      assert.equal(n.fatal, false);
      assert.deepEqual(readWorkflowShape(n.text).unparsed, []);
      assert.deepEqual(readWorkflowFacts(n.text).unparsed, []);
    });
  });
}

// The open finding's shapes: anchors the strict detector does not see (Rule B) or that sit outside jobs:.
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

test('AC4.1: the normaliser is fatal for a top-level explicit key whose value anchors a draft read', () => {
  const text = ['on: pull_request', 'x-r:', '  ? k', `  : &r ${DRAFT_EXPR}`, 'jobs:', '  b:', '    runs-on: *r', '    steps:', '      - run: b', ''].join('\n');
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
});

test('AC4.1: the normaliser is fatal for a draft read reached through an alias inside an anchored node', () => {
  // Both anchors sit outside jobs:, so the only alias in jobs: is *outer: the non-jobs unit decides.
  const text = ['on: pull_request', 'x-inner: &inner', `  D: ${DRAFT_EXPR}`, 'x-outer: &outer', '  svc:', '    env: *inner',
    'jobs:', '  b:', '    runs-on: x', '    services: *outer', '    steps:', '      - run: b', ''].join('\n');
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
  const nested = ['on: pull_request', 'x-outer: &outer', '  inner: &inner', `    D: ${DRAFT_EXPR}`,
    'jobs:', '  b:', '    runs-on: x', '    services: *outer', '    steps:', '      - run: b', ''].join('\n');
  bothEndings(nested, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
});

test('AC4.1: the normaliser is fatal for an alias of a top-level anchor that reads the draft flag', () => {
  const text = ['on: pull_request', 'env: &e', `  D: ${DRAFT_EXPR}`, 'jobs:', '  a:', '    runs-on: x', '    env: *e', '    steps:', '      - run: a', ''].join('\n');
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
});

test('AC4.1: the normaliser is fatal for the documented cost: a job-level-key anchor in a job that reads the draft flag', () => {
  // `services: &s` holds no draft read, but its unit is the whole job, whose if: reads the flag.
  const text = job(['  a:', '    if: github.event.pull_request.draft == false', '    runs-on: x', '    services: &s', '      db:', '        image: x',
    '    steps:', '      - run: a', '  b:', '    runs-on: x', '    services: *s', '    steps:', '      - run: b']);
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
});

test('AC4.1: the normaliser is fatal for a step anchor whose item the walk loses before a draft read', () => {
  // The alias comes first, so no flagged line follows the unplaced `odd: 1`: only the open item's
  // anchor joining its job decides.
  const text = job(['  a0:', '    runs-on: x', '    steps:', '      - *s',
    '  a:', '    runs-on: x', '    steps:', '      - &s', '        run: a', '       odd: 1', `        env: ${DRAFT_EXPR}`]);
  bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
});

test('a step anchor in a job whose if: reads the draft flag: the alias imports only the step, not fatal', () => {
  const text = job(['  a:', '    if: github.event.pull_request.draft == false', '    runs-on: x', '    steps:', '      - &s', '        run: a',
    '  b:', '    runs-on: x', '    steps:', '      - *s']);
  bothEndings(text, (t) => {
    const n = normalizeJobAnchors(t);
    assert.equal(n.fatal, false);
    assert.deepEqual(n.partialStepJobs, ['b']);
    assert.deepEqual(readWorkflowShape(n.text).jobs.map((j) => [j.id, j.draftReference]), [['a', true], ['b', false]]);
  });
});

test('an anchor on a later line of a step item, with the draft read in a different item of the same job: not fatal', () => {
  const text = job(['  a:', '    runs-on: x', '    steps:', '      - name: x', '        uses: y/z@v1', '        with: &w', '          D: 1',
    `      - run: echo ${DRAFT_EXPR}`, '  b:', '    runs-on: x', '    steps:', '      - uses: y/z@v1', '        with: *w']);
  bothEndings(text, (t) => {
    const n = normalizeJobAnchors(t);
    assert.equal(n.fatal, false);
    assert.deepEqual(n.partialStepJobs, []);
    assert.deepEqual(readWorkflowShape(n.text).jobs.map((j) => [j.id, j.draftReference]), [['a', true], ['b', false]]);
  });
});

test('a draft read in a job holding no anchor, anchors in another job, aliases in a third: not fatal', () => {
  const text = job(['  a:', '    runs-on: x', '    env: &e', '      A: 1', '    steps:', '      - &s', '        run: a',
    '  b:', '    runs-on: x', '    steps:', `      - run: echo ${DRAFT_EXPR}`,
    '  c:', '    runs-on: x', '    env: *e', '    steps:', '      - *s']);
  bothEndings(text, (t) => {
    const n = normalizeJobAnchors(t);
    assert.equal(n.fatal, false);
    assert.deepEqual(n.partialStepJobs, ['c']);
    assert.deepEqual(readWorkflowShape(n.text).jobs.map((j) => [j.id, j.draftReference]), [['a', false], ['b', true], ['c', false]]);
  });
});

test('an alias naming an anchor defined nowhere, with a draft read in a job holding no anchor: not fatal', () => {
  const lines = (env) => job(['  a:', '    runs-on: x', '    env: &e', '      A: 1', '    steps:', '      - run: a', '  b:', '    runs-on: x', `    ${env}`,
    '    steps:', `      - run: echo ${DRAFT_EXPR}`]);
  const expected = lines('env: {}').replace('    env: &e\n', '    env:\n');
  bothEndings(lines('env: *missing'), (t) => assert.deepEqual(normalizeJobAnchors(t), {
    fatal: false, text: t.includes('\r\n') ? expected.replace(/\n/g, '\r\n') : expected, partialStepJobs: [],
  }));
});

test('Rule B: a jobs: token form the strict detector does not flag is fatal, with no draft read in the file', () => {
  const flowMap = job(['  a:', '    runs-on: x', '    services: *s', '    env: { D: 1, E: *x }', '    steps:', '      - run: a']);
  const bare = job(['  a:', '    runs-on:', '      &r', '      - x', '    steps:', '      - run: a', '  b:', '    runs-on: *r']);
  for (const text of [flowMap, bare]) bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), FATAL_RESULT));
});

test('a jobs: region whose only token is a loose one comes back unchanged, as the readers read it', () => {
  const flowMap = job(['  a:', '    runs-on: x', '    env: { D: 1, E: *x }', '    steps:', '      - run: a']);
  const bare = job(['  a:', '    runs-on:', '      &r', '      - x', '    steps:', '      - run: a']);
  for (const text of [flowMap, bare]) bothEndings(text, (t) => assert.deepEqual(normalizeJobAnchors(t), { fatal: false, text: t, partialStepJobs: [] }));
});

// A block sequence that is an anchored key's value may sit at the key's own column; its items are
// in the anchored node.
const SAME_COLUMN = {
  'an anchored key whose same-column sequence reads the draft flag, in jobs:': (item) => job([
    '  a:', '    runs-on: &r', `    - ${item}`, '    steps:', '      - run: a',
    '  b:', '    runs-on: *r', '    steps:', '      - run: b']),
  'a top-level anchored key whose same-column sequence reads the draft flag': (item) => ['on: pull_request', 'x-r: &r', `- ${item}`,
    'jobs:', '  b:', '    runs-on: *r', '    steps:', '      - run: b', ''].join('\n'),
};
for (const [label, make] of Object.entries(SAME_COLUMN)) {
  test(`AC4.1: the normaliser is fatal for ${label}; without the draft read it is not`, () => {
    bothEndings(make("${{ github.event.pull_request.draft && 'x' || 'y' }}"), (t) => assert.deepEqual(normalizeJobAnchors(t), { fatal: true, text: null, partialStepJobs: [] }));
    bothEndings(make('ubuntu-latest'), (t) => {
      const n = normalizeJobAnchors(t);
      assert.equal(n.fatal, false);
      assert.deepEqual(n.partialStepJobs, []);
    });
  });
}

test('a file with aliases and no draft-flag read: Rule C reads nothing, no verdict change', () => {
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
