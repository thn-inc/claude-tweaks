// tests/gh-census/report.test.js
//
// #6658: tools/gh-census/report.js reads the NUL-framed log tools/gh-census/gh-shim.sh writes and counts the calls.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const { parseCensus, classifyCall, callSite, summarize, run } = require(path.join(ROOT, 'tools', 'gh-census', 'report.js'));

// One record as the shim writes it.
function rec(ts, argv, { pid = 1, ppid = 2, session = 's1', cwd = '/w', parent = 'node /x/plugin/bin/verify.js' } = {}) {
  return ['GHC1', ts, pid, ppid, session, cwd, parent, argv.length, ...argv].map((f) => `${f}\0`).join('');
}

test('parseCensus reads two records, an empty argument and an argument with a newline', () => {
  const buf = Buffer.from(rec('2026-12-05T11:00:00Z', ['pr', 'view', '--jq', '']) + rec('2026-12-05T11:00:01Z', ['issue', 'comment', '--body', 'a\nb'], { session: '' }));
  const { records, torn } = parseCensus(buf);
  assert.strictEqual(torn, 0);
  assert.strictEqual(records.length, 2);
  assert.deepStrictEqual(records[0].argv, ['pr', 'view', '--jq', '']);
  assert.strictEqual(records[0].session, 's1');
  assert.strictEqual(records[0].pid, 1);
  assert.strictEqual(records[0].ppid, 2);
  assert.deepStrictEqual(records[1].argv, ['issue', 'comment', '--body', 'a\nb']);
  assert.strictEqual(records[1].session, '');
});

test('parseCensus counts a record whose argc runs past the end of the buffer as torn', () => {
  const whole = rec('2026-12-05T11:00:00Z', ['pr', 'view']);
  const cut = ['GHC1', 't', 1, 2, 's', '/w', 'p', 3, 'pr'].map((f) => `${f}\0`).join('');
  const { records, torn } = parseCensus(Buffer.from(whole + cut));
  assert.strictEqual(torn, 1);
  assert.strictEqual(records.length, 1);
});

test('parseCensus counts a record cut short by the next GHC1 as torn and keeps the next record', () => {
  const cut = ['GHC1', 't', 1, 2, 's', '/w', 'p', 3, 'pr'].map((f) => `${f}\0`).join('');
  const { records, torn } = parseCensus(Buffer.from(cut + rec('2026-12-05T11:00:02Z', ['issue', 'list'])));
  assert.strictEqual(torn, 1);
  assert.strictEqual(records.length, 1);
  assert.deepStrictEqual(records[0].argv, ['issue', 'list']);
});

test('parseCensus counts an unterminated tail as torn', () => {
  const { records, torn } = parseCensus(Buffer.from(rec('t', ['a']) + 'GHC1\0t'));
  assert.strictEqual(records.length, 1);
  assert.strictEqual(torn, 1);
});

test('classifyCall', () => {
  const cases = [
    [['api', 'graphql', '-f', 'query=query { viewer { login } }'], { api: 'graphql', write: false }],
    [['api', 'graphql'], { api: 'graphql', write: false }],
    [['api', 'graphql', '-f', 'query=mutation { addComment }'], { api: 'graphql', write: true }],
    [['api', 'repos/{owner}/{repo}/pulls/1'], { api: 'rest', write: false, endpoint: 'repos/{owner}/{repo}/pulls/N' }],
    [['api', '-X', 'PATCH', 'repos/o/r/issues/12', '-f', 'state=closed'], { api: 'rest', write: true, endpoint: 'repos/o/r/issues/N' }],
    [['api', '--method', 'POST', 'repos/o/r/issues/12/comments'], { api: 'rest', write: true }],
    [['api', 'repos/o/r/issues/1/comments', '-f', 'body=x'], { api: 'rest', write: true }],
    [['api', '-X', 'GET', 'search/issues', '-f', 'q=x'], { api: 'rest', write: false, endpoint: 'search/issues' }],
    [['api', 'repos/o/r/actions/runs/7/jobs?per_page=100&head_sha=abc'], { api: 'rest', write: false, endpoint: 'repos/o/r/actions/runs/N/jobs' }],
    [['api', 'repos/o/r/issues/1', '-XPOST'], { api: 'rest', write: true }],
    [['api', 'repos/o/r/issues/1', '-X=PATCH'], { api: 'rest', write: true }],
    [['api', 'repos/o/r/issues/1', '--method=DELETE'], { api: 'rest', write: true }],
    [['api', 'repos/o/r/issues/1', '--method=GET', '-fq=1'], { api: 'rest', write: false }],
    [['api', 'repos/o/r/issues/1', '--field=x=1'], { api: 'rest', write: true }],
    [['api', 'repos/o/r/issues/1', '-fx=1'], { api: 'rest', write: true }],
    [['api', 'repos/o/r/issues/1', '-Fx=1'], { api: 'rest', write: true }],
    [['api', 'repos/o/r/issues/1', '--raw-field=x=1'], { api: 'rest', write: true }],
    [['api', 'graphql', '--field=query=mutation { x }'], { api: 'graphql', write: true }],
    [['api', 'repos/o/r/issues', '--paginate'], { api: 'rest', write: false, paginate: true }],
    [['api', '-H', 'Accept: x', '--jq', '.a', 'rate_limit'], { api: 'rest', write: false, endpoint: 'rate_limit' }],
    [['pr', 'view', '1'], { api: 'graphql', write: false }],
    [['issue', 'view', '1'], { api: 'graphql', write: false }],
    [['pr', 'list'], { api: 'graphql', write: false }],
    [['issue', 'list'], { api: 'graphql', write: false }],
    [['repo', 'view'], { api: 'graphql', write: false }],
    [['run', 'list'], { api: 'rest', write: false }],
    [['run', 'view', '5'], { api: 'rest', write: false }],
    [['issue', 'edit', '1'], { api: 'graphql', write: true }],
    [['pr', 'edit', '1'], { api: 'graphql', write: true }],
    [['issue', 'comment', '1'], { api: 'graphql', write: true }],
    [['label', 'create', 'x'], { api: 'rest', write: true }],
    [['--version'], { api: 'none', write: false }],
    [['auth', 'status'], { api: 'none', write: false }],
  ];
  for (const [argv, want] of cases) {
    const got = classifyCall(argv);
    for (const k of Object.keys(want)) assert.strictEqual(got[k], want[k], `${argv.join(' ')} -> ${k}`);
  }
});

test('callSite', () => {
  assert.strictEqual(callSite('node /x/plugin/bin/verify.js --run a'), 'bin/verify.js');
  assert.strictEqual(callSite('node bin/engine.js'), 'bin/engine.js');
  assert.strictEqual(callSite('/bin/zsh -c source ~/.zshrc && gh pr view'), 'agent-shell');
  assert.strictEqual(callSite('bash -c "gh x"'), 'agent-shell');
  assert.strictEqual(callSite('node --test tests/a.test.js'), 'node-test');
  assert.strictEqual(callSite('/usr/bin/python3 foo.py'), 'python3');
  assert.strictEqual(callSite(''), 'unknown');
});

test('summarize keeps only records in the window and tallies totals', () => {
  const mk = (ts, argv, session = 's1') => ({ ts, pid: 1, ppid: 2, session, cwd: '/w', parent: 'node bin/a.js', argv });
  const records = [
    mk('2026-12-05T10:00:00Z', ['pr', 'view']),
    mk('2026-12-05T11:00:00Z', ['pr', 'view']),
    mk('2026-12-05T11:30:00Z', ['api', 'repos/o/r/pulls/1']),
    mk('2026-12-05T11:40:00Z', ['api', '-X', 'POST', 'repos/o/r/issues']),
    mk('2026-12-05T11:41:00Z', ['issue', 'edit', '1'], 's2'),
    mk('2026-12-05T11:42:00Z', ['--version'], 's2'),
    mk('2026-12-05T13:00:00Z', ['pr', 'view']),
  ];
  const s = summarize(records, { from: '2026-12-05T11:00:00Z', to: '2026-12-05T12:00:00Z' });
  assert.strictEqual(s.total, 5);
  assert.deepStrictEqual(s.totals, { restRead: 1, restWrite: 1, graphqlRead: 1, graphqlWrite: 1, none: 1, paginated: 0 });
  assert.strictEqual(s.bySite[0].site, 'bin/a.js');
  assert.strictEqual(s.bySession.length, 2);
  const s2 = summarize(records, { sessions: ['s2'] });
  assert.strictEqual(s2.total, 2);
});

test('run prints totals and a per-site table; exits 2 on bad usage', async () => {
  const lines = [];
  const buf = Buffer.from(rec('2026-12-05T11:00:00Z', ['pr', 'view', '1']) + rec('2026-12-05T11:00:01Z', ['api', 'rate_limit']));
  const code = await run(['calls.nul'], { log: (l) => lines.push(l), readFile: () => buf });
  assert.strictEqual(code, 0);
  const out = lines.join('\n');
  assert.match(out, /REST reads 1, REST writes 0, GraphQL reads 1, GraphQL writes 0 \(GraphQL total ≈ 1 points\), other 0; 0 paginated/);
  assert.match(out, /bin\/verify\.js/);
  const j = [];
  assert.strictEqual(await run(['calls.nul', '--json'], { log: (l) => j.push(l), readFile: () => buf }), 0);
  assert.strictEqual(JSON.parse(j.join('\n')).total, 2);
  assert.strictEqual(await run([], { log: () => {}, err: () => {} }), 2);
  assert.strictEqual(await run(['x', '--bogus'], { log: () => {}, err: () => {} }), 2);
  for (const bad of [['--session', ''], ['--session', ',']]) {
    assert.strictEqual(await run(['x', ...bad], { log: () => {}, err: () => {}, readFile: () => buf }), 2, bad.join(' '));
  }
});

test('parseCensus detects a record interleaved inside the field of another', () => {
  // A's first write ends mid-field, B lands whole, then A's second write: the token before B's marker ends with GHC1.
  const a1 = ['GHC1', 't', 1, 2, 's', '/w', 'p', 2, 'pr'].map((f) => `${f}\0`).join('') + 'vie';
  const b = rec('2026-12-05T11:00:03Z', ['issue', 'list']);
  const a2 = 'w\0';
  const { records, torn } = parseCensus(Buffer.from(a1 + b + a2));
  assert.strictEqual(torn, 1);
  assert.strictEqual(records.length, 1);
  assert.deepStrictEqual(records[0].argv, ['issue', 'list']);
});

test('parseCensus counts a header cut by the next marker and a non-numeric argc, once each', () => {
  const head = ['GHC1', 't', 1, 2].map((f) => `${f}\0`).join('');
  const r1 = parseCensus(Buffer.from(head + rec('t', ['a'])));
  assert.deepStrictEqual([r1.torn, r1.records.length], [1, 1]);
  const bad = ['GHC1', 't', 1, 2, 's', '/w', 'p', 'x'].map((f) => `${f}\0`).join('');
  const r2 = parseCensus(Buffer.from(bad + rec('t', ['a'])));
  assert.strictEqual(r2.torn, 1);
  assert.strictEqual(r2.records.length, 1);
});

test('parseCensus counts a cut record once even with an unterminated tail', () => {
  const cut = ['GHC1', 't', 1, 2, 's', '/w', 'p', 3, 'pr'].map((f) => `${f}\0`).join('') + 'GH';
  assert.strictEqual(parseCensus(Buffer.from(rec('t', ['a']) + cut)).torn, 1);
  assert.strictEqual(parseCensus(Buffer.from(rec('t', ['a']) + 'GH')).torn, 1);
});

test('summarize skips unparseable timestamps when a window is given and counts paginated calls', () => {
  const mk = (ts, argv) => ({ ts, pid: 1, ppid: 2, session: 's', cwd: '/w', parent: 'node bin/a.js', argv });
  const records = [mk('garbage', ['pr', 'view']), mk('2026-12-05T11:00:00Z', ['api', 'x/issues', '--paginate'])];
  assert.strictEqual(summarize(records, { from: '2026-12-05T10:00:00Z' }).total, 1);
  assert.strictEqual(summarize(records, {}).total, 2);
  assert.strictEqual(summarize(records, {}).totals.paginated, 1);
});
