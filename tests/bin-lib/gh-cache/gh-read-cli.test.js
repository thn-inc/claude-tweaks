'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { run, SERVED_FIELDS } = require('../../../plugin/bin/gh-read');
const { REFUSED_CODE } = require('../../../plugin/bin/lib/gh-cache/conditional-get');

const FIX = path.join(__dirname, '..', '..', 'fixtures', 'gh-cache');
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'));
const FINISHED = fixture('pr-state-finished.json');

const NOW = Date.parse('2026-12-06T14:00:30Z');

// A getter whose getDetailed answers by path from `answers` ({ body, from, checkedAt }); never reaches an agent or the network.
function harness({ answers = {}, error = null, ghAvailable = true } = {}) {
  const out = { stdout: '', stderr: '', paths: [], calls: [], pins: [], ghArgs: [] };
  const deps = {
    stdout: (s) => { out.stdout += s; },
    stderr: (s) => { out.stderr += s; },
    env: {},
    cwd: () => process.cwd(),
    ghAvailable: () => ghAvailable,
    gh: (args) => { out.ghArgs.push(args); return '{}'; },
    pinGhHost: (spec, io) => { out.pins.push({ spec, io }); },
    now: () => NOW,
    getter: {
      getDetailed: async (apiPath, runCall, opts) => {
        out.paths.push(apiPath);
        out.calls.push(opts);
        if (error === null && runCall) runCall(['api', apiPath]);
        if (error) throw error;
        const a = answers[apiPath];
        if (!a) throw new Error(`no answer for ${apiPath}`);
        return { body: JSON.stringify(a.body), from: a.from || 'github', commit: null, checkedAt: a.checkedAt || null, changedAt: null };
      },
    },
  };
  return { deps, out };
}

const issueAnswers = (n, body, extra = {}) => ({ [`repos/{owner}/{repo}/issues/${n}`]: { body, ...extra } });
const pullAnswers = (n, body, extra = {}) => ({ [`repos/{owner}/{repo}/pulls/${n}`]: { body, ...extra } });

const REST_6658 = fixture('issue-6658-rest.json');
const GH_6658 = fixture('issue-6658-gh.json');
const REST_6727 = fixture('issue-6727-rest.json');
const GH_6727 = fixture('issue-6727-gh.json');

test('AC10.1: issue 3234 --json body,title prints exactly those keys', async () => {
  const { deps, out } = harness({ answers: issueAnswers(3234, REST_6658) });
  assert.equal(await run(['issue', '3234', '--json', 'body,title'], deps), 0);
  const printed = JSON.parse(out.stdout);
  assert.deepEqual(Object.keys(printed), ['body', 'title']);
  assert.equal(printed.title, GH_6658.title);
  assert.equal(printed.body, GH_6658.body);
});

test('AC10.2: --raw body prints the body alone', async () => {
  const { deps, out } = harness({ answers: issueAnswers(6658, REST_6658) });
  assert.equal(await run(['issue', '6658', '--raw', 'body'], deps), 0);
  assert.equal(out.stdout, `${GH_6658.body}\n`);
});

test('AC10.3: --raw labels prints one name per line', async () => {
  const { deps, out } = harness({ answers: issueAnswers(6658, REST_6658) });
  assert.equal(await run(['issue', '6658', '--raw', 'labels'], deps), 0);
  assert.equal(out.stdout, `${GH_6658.labels.map((l) => l.name).join('\n')}\n`);
});

test('--raw of a non-string value prints it as JSON', async () => {
  const { deps, out } = harness({ answers: issueAnswers(6727, REST_6727) });
  assert.equal(await run(['issue', '6727', '--raw', 'number'], deps), 0);
  assert.equal(out.stdout, '6727\n');
  const closed = harness({ answers: issueAnswers(6727, REST_6727) });
  assert.equal(await run(['issue', '6727', '--raw', 'closedAt'], closed.deps), 0);
  assert.equal(closed.out.stdout, 'null\n');
});

test('AC10.4: --json comments exits 2, stderr names comments and gh issue view', async () => {
  const { deps, out } = harness();
  assert.equal(await run(['issue', '12', '--json', 'comments'], deps), 2);
  assert.match(out.stderr, /comments/);
  assert.match(out.stderr, /gh issue view 12 --json comments/);
  assert.equal(out.stdout, '');
  assert.deepEqual(out.paths, []);
});

test('AC10.5: pr 12 --json statusCheckRollup exits 2, stderr names pr-checks.js --pr', async () => {
  const { deps, out } = harness();
  assert.equal(await run(['pr', '12', '--json', 'statusCheckRollup'], deps), 2);
  assert.match(out.stderr, /statusCheckRollup/);
  assert.match(out.stderr, /pr-checks\.js --pr 12/);
  assert.deepEqual(out.paths, []);
});

test('a pr field other than statusCheckRollup names gh pr view; an issue-only field is not served for a pr', async () => {
  const { deps, out } = harness();
  assert.equal(await run(['pr', '12', '--json', 'title'], deps), 2);
  assert.match(out.stderr, /gh pr view 12 --json title/);
  assert.equal(await run(['pr', '12', '--raw', 'body'], deps), 2);
});

test('exit 2 on a malformed call', async () => {
  for (const argv of [
    ['issue', '5'],
    ['issue', '5', '--json', 'title', '--raw', 'title'],
    ['issue', 'abc', '--json', 'title'],
    ['issue', '0', '--json', 'title'],
    ['issue', '5', '--json'],
    ['issue', '5', '--json', ''],
    ['issue', '5', '--raw', 'title,body'],
    ['thing', '5', '--json', 'title'],
    ['issue', '5', '--json', 'title', '--bogus'],
    ['issue', '5', '--json', 'title', '--repo', 'not a repo'],
  ]) {
    const { deps, out } = harness();
    assert.equal(await run(argv, deps), 2, argv.join(' '));
    assert.notEqual(out.stderr, '', argv.join(' '));
    assert.deepEqual(out.paths, [], argv.join(' '));
  }
});

test('exit 1 when gh is absent, with no read attempted', async () => {
  const { deps, out } = harness({ ghAvailable: false });
  assert.equal(await run(['issue', '5', '--json', 'title'], deps), 1);
  assert.match(out.stderr, /gh/);
  assert.deepEqual(out.paths, []);
});

test('exit 4 on a refused read, with the refusal text on stderr', async () => {
  const err = Object.assign(new Error('the hub says wait until 15:00'), { code: REFUSED_CODE });
  const { deps, out } = harness({ error: err });
  assert.equal(await run(['issue', '5', '--json', 'title'], deps), 4);
  assert.match(out.stderr, /the hub says wait until 15:00/);
  assert.equal(out.stdout, '');
});

test('exit 1 on any other failed read', async () => {
  const { deps, out } = harness({ error: new Error('gh api: HTTP 500') });
  assert.equal(await run(['pr', '5', '--json', 'state'], deps), 1);
  assert.match(out.stderr, /HTTP 500/);
});

test('--fresh reaches the read; the default does not ask for fresh', async () => {
  const a = harness({ answers: issueAnswers(6658, REST_6658) });
  await run(['issue', '6658', '--json', 'title', '--fresh'], a.deps);
  assert.equal(a.out.calls[0].fresh, true);
  const b = harness({ answers: issueAnswers(6658, REST_6658) });
  await run(['issue', '6658', '--json', 'title'], b.deps);
  assert.equal(b.out.calls[0].fresh, false);
});

test('--repo names the repository literally in the path', async () => {
  const { deps, out } = harness({ answers: { 'repos/thn-inc/claude-tweaks/issues/6658': { body: REST_6658 } } });
  assert.equal(await run(['issue', '6658', '--json', 'title', '--repo', 'github.com/thn-inc/claude-tweaks'], deps), 0);
  assert.deepEqual(out.paths, ['repos/thn-inc/claude-tweaks/issues/6658']);
});

test('SERVED_FIELDS is the ten issue fields and the seven pull fields', () => {
  assert.deepEqual(SERVED_FIELDS.issue, ['number', 'title', 'body', 'state', 'stateReason', 'labels', 'url', 'createdAt', 'closedAt', 'updatedAt']);
  assert.deepEqual(SERVED_FIELDS.pr, ['state', 'mergeStateStatus', 'mergeable', 'headRefOid', 'baseRefName', 'createdAt', 'isDraft']);
});

test('AC11.1: every SERVED_FIELDS value over the captured REST answer equals the captured gh answer', async () => {
  const cases = [
    { kind: 'issue', n: 6658, rest: REST_6658, gh: GH_6658, answers: issueAnswers(6658, REST_6658) },
    { kind: 'issue', n: 6727, rest: REST_6727, gh: GH_6727, answers: issueAnswers(6727, REST_6727) },
    { kind: 'pr', n: FINISHED.pr, rest: FINISHED.rest.pull, gh: FINISHED.gh.prView, answers: pullAnswers(FINISHED.pr, FINISHED.rest.pull) },
  ];
  for (const c of cases) {
    for (const field of SERVED_FIELDS[c.kind]) {
      const { deps, out } = harness({ answers: c.answers });
      assert.equal(await run([c.kind, String(c.n), '--json', field], deps), 0, `${c.kind} ${c.n} ${field}`);
      assert.deepEqual(JSON.parse(out.stdout), { [field]: c.gh[field] }, `${c.kind} ${c.n} ${field}`);
    }
    const all = harness({ answers: c.answers });
    assert.equal(await run([c.kind, String(c.n), '--json', SERVED_FIELDS[c.kind].join(',')], all.deps), 0);
    assert.deepEqual(JSON.parse(all.out.stdout), Object.fromEntries(SERVED_FIELDS[c.kind].map((f) => [f, c.gh[f]])));
  }
});

test('AC11.2: the captures are committed fixture files', () => {
  for (const f of ['issue-6658-rest.json', 'issue-6658-gh.json', 'issue-6727-rest.json', 'issue-6727-gh.json', 'pr-state-finished.json']) {
    assert.ok(fs.existsSync(path.join(FIX, f)), f);
  }
});

test('AC12.1: pr 12 --json state over a hub answer writes a stderr line starting "for " + head sha[0..7] and holding "from the hub, checked"', async () => {
  const checkedAt = new Date(NOW - 42000).toISOString();
  const { deps, out } = harness({ answers: pullAnswers(12, FINISHED.rest.pull, { from: 'hub', checkedAt }) });
  assert.equal(await run(['pr', '12', '--json', 'state'], deps), 0);
  assert.equal(out.stderr, `for ${FINISHED.head.slice(0, 7)}, from the hub, checked 42 s ago\n`);
  assert.deepEqual(JSON.parse(out.stdout), { state: FINISHED.gh.prView.state });
});

test('an issue over a hub answer writes "from the hub, checked {n} s ago"; a checkedAt in the future prints 0', async () => {
  const { deps, out } = harness({ answers: issueAnswers(6658, REST_6658, { from: 'hub', checkedAt: new Date(NOW - 7000).toISOString() }) });
  assert.equal(await run(['issue', '6658', '--json', 'title'], deps), 0);
  assert.equal(out.stderr, 'from the hub, checked 7 s ago\n');
  const future = harness({ answers: issueAnswers(6658, REST_6658, { from: 'hub', checkedAt: new Date(NOW + 9000).toISOString() }) });
  await run(['issue', '6658', '--json', 'title'], future.deps);
  assert.equal(future.out.stderr, 'from the hub, checked 0 s ago\n');
});

test('AC12.2: over a GitHub answer no such line', async () => {
  const { deps, out } = harness({ answers: pullAnswers(12, FINISHED.rest.pull) });
  assert.equal(await run(['pr', '12', '--json', 'state'], deps), 0);
  assert.equal(out.stderr, '');
});

test('--repo pins the explicit repo host through pinGhHost with the parsed spec, and no --hostname is added to gh argv', async () => {
  for (const [repo, spec, base] of [
    ['github.com/thn-inc/claude-tweaks', { host: 'github.com', owner: 'thn-inc', name: 'claude-tweaks' }, 'repos/thn-inc/claude-tweaks'],
    ['ghe.example.com/acme/widgets', { host: 'ghe.example.com', owner: 'acme', name: 'widgets' }, 'repos/acme/widgets'],
    ['thn-inc/claude-tweaks', { host: null, owner: 'thn-inc', name: 'claude-tweaks' }, 'repos/thn-inc/claude-tweaks'],
  ]) {
    const { deps, out } = harness({ answers: { [`${base}/issues/6658`]: { body: REST_6658 } } });
    assert.equal(await run(['issue', '6658', '--json', 'title', '--repo', repo], deps), 0, repo);
    assert.equal(out.pins.length, 1, repo);
    assert.deepEqual(out.pins[0].spec, spec, repo);
    assert.equal(out.pins[0].io.cwd, process.cwd(), repo);
    assert.deepEqual(out.ghArgs, [['api', `${base}/issues/6658`]], repo);
  }
});

test('without --repo nothing is pinned', async () => {
  const { deps, out } = harness({ answers: issueAnswers(6658, REST_6658) });
  assert.equal(await run(['issue', '6658', '--json', 'title'], deps), 0);
  assert.deepEqual(out.pins, []);
});

test('a hub answer with a missing or unparseable checkedAt prints the line without an age', async () => {
  for (const checkedAt of [undefined, 'not a time']) {
    const issue = harness({ answers: issueAnswers(6658, REST_6658, { from: 'hub', checkedAt }) });
    assert.equal(await run(['issue', '6658', '--json', 'title'], issue.deps), 0);
    assert.equal(issue.out.stderr, 'from the hub\n');
    const pr = harness({ answers: pullAnswers(12, FINISHED.rest.pull, { from: 'hub', checkedAt }) });
    assert.equal(await run(['pr', '12', '--json', 'state'], pr.deps), 0);
    assert.equal(pr.out.stderr, `for ${FINISHED.head.slice(0, 7)}, from the hub\n`);
  }
});
