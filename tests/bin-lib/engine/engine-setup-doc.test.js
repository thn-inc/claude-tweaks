'use strict';
// The engine's setup-steps document (#6389): AC5.1 — it names no person, account or machine.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));

const DOC = path.join(ROOT, 'docs', 'engine-setup.md');

const SHAPES = [
  ['unix path', /(?:^|[\s"'(=:`<[])\/(?:Users|home)\/[^\s/`]+/],
  ['windows path', /[A-Za-z]:\\{1,2}Users\\/],
  ['e-mail address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z.]+/],
  ['@-account', /(?:^|[\s(])@[A-Za-z0-9][A-Za-z0-9-]*/m],
  ['.local host name', /\b[\w-]+\.local\b/],
];

// One message per line per shape hit, naming the shape.
function scanForPersonal(text) {
  const hits = [];
  text.split('\n').forEach((line, i) => {
    for (const [name, re] of SHAPES) {
      if (re.test(line)) hits.push(`line ${i + 1}: ${name}`);
    }
  });
  return hits;
}

test('AC5.1: the setup steps name no person, account or machine', () => {
  assert.deepStrictEqual(scanForPersonal(readText(DOC)), []);
});

test('AC5.1 control: each personal shape is caught, by its own shape', () => {
  const cases = [
    ['/Users/someone/x', 'unix path'],
    ['see </Users/someone/x>', 'unix path'],
    ['see [/home/someone/x]', 'unix path'],
    ['C:\\Users\\someone', 'windows path'],
    ['C:\\\\Users\\\\someone', 'windows path'],
    ['name@example.com', 'e-mail address'],
    ['@someone', '@-account'],
    ['host.local', '.local host name'],
  ];
  for (const [line, shape] of cases) {
    assert.deepStrictEqual(scanForPersonal(line), [`line 1: ${shape}`], line);
  }
  const hits = scanForPersonal(`${readText(DOC)}\n${cases.map((c) => c[0]).join('\n')}`);
  assert.strictEqual(hits.length, cases.length, hits.join('\n'));
});

test('AC5.1 control: a relative path with home or Users in it is not a local path', () => {
  assert.deepStrictEqual(scanForPersonal('docs/home/x and src/Users/y'), []);
});

test('the setup steps cover the identity, the weights file, the baseline and switching on', () => {
  const text = readText(DOC);
  for (const h of ["## The engine's GitHub identity", '## The weights file', '## The baseline', '## Switching the loop on']) {
    assert.ok(text.split('\n').includes(h), `missing heading ${h}`);
  }
  for (const w of ['engine: on', 'merge-grants-from', 'weights.json', 'tools/engine-baseline.js', 'write', 'admin']) {
    assert.ok(text.includes(w), `missing ${w}`);
  }
});

// A section's body: from its heading to the next `## ` heading (or the end).
function section(text, heading) {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  assert.ok(start >= 0, `missing heading ${heading}`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (lines[i].startsWith('## ')) { end = i; break; }
  return lines.slice(start + 1, end).join('\n');
}

test('the setup steps have the sections the engine text points to, and the first day', () => {
  const text = readText(DOC);
  for (const h of ['## A machine with no hub', '## The Dispatch app', '## Enrolling a repository on the hub', '## A push GitHub refuses', '## Items that cannot be finished', '## Taking a machine off', '## The first day']) {
    assert.ok(text.split('\n').includes(h), `missing heading ${h}`);
  }
});

test('the setup steps describe engine sandbox: what it runs, what it prints, exit codes 0, 1 and 2', () => {
  const text = readText(DOC);
  const body = section(text, '## The sandbox check');
  for (const w of ['engine sandbox', '--last-green', '--command', '--log', 'tests.baseline', 'exits 0', 'exits 1', 'exits 2', 'engine sandbox (macOS)']) {
    assert.ok(body.includes(w), `missing ${w}`);
  }
  const heads = text.split('\n').filter((l) => l.startsWith('## '));
  assert.strictEqual(heads.indexOf('## The sandbox check'), heads.indexOf('## The sandbox proof') + 1, 'the check follows the proof');
  assert.deepStrictEqual(scanForPersonal(body), []);
  assert.ok(!text.includes('engine-test-step-ci'), 'the retired wrapper is no longer named');
});

test('#7004: the engine sandbox check section says what the check runs, that it is required from its merge, the way back, and why the name is pinned', () => {
  const text = readText(DOC);
  const body = section(text, '## The engine sandbox check');
  for (const w of ['engine sandbox (macOS)', 'node plugin/bin/engine.js sandbox', '--last-green', 'engine-release', "is required in main's branch rules", 'not required', 'never by widening the sandbox', 'orphans', 'superseded', 'tests/engine-sandbox-workflow.test.js', '### The first run']) {
    assert.ok(body.includes(w), `missing ${w}`);
  }
  const heads = text.split('\n').filter((l) => l.startsWith('## '));
  assert.strictEqual(heads.indexOf('## The engine sandbox check'), heads.indexOf('## The sandbox check') + 1, 'it follows the sandbox check');
  assert.deepStrictEqual(scanForPersonal(body), []);
});

test('the first day has twelve numbered steps in storyboard order', () => {
  const items = section(readText(DOC), '## The first day').split('\n').filter((l) => /^\d+\. /.test(l));
  assert.strictEqual(items.length, 12, items.join('\n'));
  items.forEach((l, i) => assert.ok(l.startsWith(`${i + 1}. `), l));
  const need = ['token call', 'report.json', 'release that has', 'enrolled on the hub', 'sandbox proof', 'No engine is running', 'engine identity hub', 'engine status', 'engine check', 'tools/engine-identity-proof.js', 'engine once', 'engine: on'];
  need.forEach((word, i) => assert.ok(items[i].includes(word), `step ${i + 1} lacks ${word}`));
});

test("the dependencies section says how a repository sets tests.install and what the install sandbox admits", () => {
  const body = section(readText(DOC), "## A repository's dependencies");
  for (const w of [
    'install: pnpm install --frozen-lockfile', 'packageManager', 'test-packages-<hex>/{store,home}', 'never a test failure',
    'admits `registry.npmjs.org:443` and nothing else', 'refused with a 403', '`tree-moved` fault', 'installs cold',
    'Build runs the same install, once per Build visit before its first worker', 'setup wait at `build · implement`',
  ]) {
    assert.ok(body.includes(w), `the dependencies section lacks ${w}`);
  }
});

test('the identity section says nothing under the app\'s login is an answer or a grant', () => {
  assert.ok(section(readText(DOC), "## The engine's GitHub identity").includes('never an answer or a grant'));
});

test('#7006: the baseline section has the medium baseline step', () => {
  const body = section(readText(DOC), '## The baseline');
  for (const w of ['### The medium baseline', 'node tools/engine-baseline.js --size medium', 'plugin/engine/baseline-medium.json', '--config-dir', 'before the first switch-on']) {
    assert.ok(body.includes(w), `the baseline section lacks ${w}`);
  }
});

const PULL_SAMPLE = [
  "waits for the session lane's next pull · acme/widgets",
  '  3 items · the oldest: #5302, given back at Plan, 26 h ago',
  "  the session lane last claimed an item here 31 h ago: #5288, from plugin 6.199.0, older than this engine's 6.201.0",
  "  A session on that release leaves these. The engine starts no session: a pull is yours to start, or your routine's.",
  "  waits for the session lane's next pull     3 · the oldest #5302, 26 h · the last session claim here 31 h ago",
];

test("#7028: the setup steps say what engine status shows about the session lane's next pull", () => {
  const body = section(readText(DOC), '## What waits for the session lane');
  for (const w of ["waits for the session lane's next pull", 'the last 7 days', 'claims-registry', 'no recorded release', "older than this engine's", 'The engine starts no session', 'exits 1', 'one read per claim written in the last 7 days']) {
    assert.ok(body.includes(w), `the pull section lacks ${w}`);
  }
  for (const l of PULL_SAMPLE) assert.ok(body.includes(l), `the pull section lacks the sample line ${l}`);
});

test('#7015: the setup doc says set-aside has no effect on a held item only where engine-takes-wider is absent, and what it does with the line on', () => {
  const text = readText(DOC);
  assert.match(text, /once the engine holds the item, the label has no effect where `engine-takes-wider` is absent; where it is on, an admin's `set-aside` on a held item is a stop that keeps `ready`/);
  assert.match(text, /removes the item's branch, releases its claim and replies once/);
  assert.doesNotMatch(text, /once the engine holds the item the label has no effect\./);
});

// #7029: the report's route and door blocks, and the reads behind them, are in the setup steps.
test('the report section names every block, the window and the unread wording, and every GitHub read the report makes', () => {
  const doc = readText(DOC);
  const section = doc.slice(doc.indexOf('## What the report prints by route and for the door'), doc.indexOf('## Scoring the briefs on the replay set'));
  assert.ok(section.length > 500, 'the section is there');
  for (const phrase of [
    'by route · since the setting was merged', 'the wider route is not on in any repository', 'the wider route is on in {repository} since {date}; the window opens when it is merged in the second repository',
    "the setting's merge could not be read: {reason}", 'no baseline for a medium item yet; the bar is not readable', 'baseline-medium.json is not valid ({reason}); the bar is not readable',
    'not read ({reason})', 'points not recorded', 'engine-takes-wider: on', 'plugin/engine/scored.json', 'bases.json', 'edit-left', 'engine-test-step.yml',
  ]) assert.ok(section.includes(phrase), phrase);
  // every call the report-route reads make is named in the section, as the code names it
  const source = readText(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'report-route.js'));
  const own = ['read the history of a file on main', 'search closed issues and their closing pull requests', 'search issues', 'list the runs of a workflow'];
  // the others go through the issue, pull and claim readers the report-route calls
  for (const call of [...own, 'read the history of an issue', 'list open issues', 'read the claims branch', 'read the claim']) {
    assert.ok(section.includes('`' + call + '`'), 'the setup steps name ' + call);
  }
  for (const call of own) assert.ok(source.includes("'" + call + "'"), 'report-route.js makes ' + call);
});

test('#7030: the setup steps say what the engine comments on a settings pull request', () => {
  const body = section(readText(DOC), '## The comment on a settings pull request');
  for (const w of ['engine-takes-wider', 'setting-prs.json']) assert.ok(body.includes(w), `missing ${w}`);
  assert.deepStrictEqual(scanForPersonal(body), []);
  // the reply reads the merge commit against its first parent: the rebase-merge gap is stated, and the patch rule
  assert.match(body, /The reply compares the merge commit with its first parent\. A squash merge and a merge commit are read exactly; a rebase merge of a pull request with several commits, whose line change sits in an earlier commit than the last, gets no reply\./);
  assert.match(body, /own change to `policy\.yml` \(GitHub's patch, against the merge base\) adds or removes a line naming `engine-takes-wider`/);
});
