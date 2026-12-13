'use strict';
// `engine check` and `engine check #N` (#6388, Task 7): what the backlog holds for the engine, from labels and one list call,
// and what one named item would do. The fake GitHub answers the list query and the label-history batch from the world's
// issues, projecting only the fields the query names; it throws on a body read, on the issue endpoint and on anything it does
// not know. Every call is recorded; the assertions run after.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const ROOT = path.join(__dirname, '..', '..', '..');
const BIN = path.join(ROOT, 'plugin', 'bin');
const LIB = path.join(BIN, 'lib');
const engine = require(path.join(BIN, 'engine.js'));
const check = require(path.join(LIB, 'engine', 'check'));
const issuesModule = require(path.join(LIB, 'engine', 'issues'));
const adminLabels = require(path.join(LIB, 'engine', 'admin-labels'));
const claim = require(path.join(LIB, 'engine', 'claim'));
const lock = require(path.join(LIB, 'engine', 'lock'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { world, cliDeps: cli, goodIssue, SLUG, MACHINE } = require('./engine-world');

const CARD = '.claude-tweaks/project-card.yml';
const POLICY = '.claude-tweaks/policy.yml';
// Every fixture issue also carries the labels the v6 driver's eligibility asks for (a type, risk low); `extra.labels` replaces them all.
const DRIVER_LABELS = ['type:feature', 'risk:low'];
const issue = (number, labels, extra = {}) => ({ number, title: `Thing ${number}`, body: 'a body that must not be read', state: 'OPEN', labels: [...labels, ...DRIVER_LABELS], parent: null, subIssues: 0, blockedBy: { nodes: [], totalCount: 0 }, ...extra });
const SHAPED = ['ready', 'size:low'];

// One issue per count row, a granted-to-merge pair either side of the card's `merge-grants-from` (2026-12-15), and a parent
// with a sub-issue, which are not counted.
const ISSUES = [
  issue(10, [...SHAPED, 'auto:build']),
  issue(11, [...SHAPED, 'auto:build', 'auto:merge']),
  issue(12, [...SHAPED, 'auto:build', 'auto:merge']),
  issue(13, SHAPED),
  issue(14, ['ready']),
  issue(15, ['ready', 'size:medium', 'auto:build']),
  issue(16, ['ready', 'size:high']),
  issue(17, [...SHAPED, 'auto:build', 'bot:in-progress']),
  issue(20, [...SHAPED, 'auto:build'], { subIssues: 2 }),
  issue(21, [...SHAPED, 'auto:build'], { parent: 20 }),
];
const HISTORY = {
  11: [{ at: '2026-11-20T08:00:00Z', by: 'maintainer', name: 'auto:merge' }, { at: '2026-12-01T09:00:00Z', by: 'maintainer', name: 'auto:merge' }],
  12: [{ at: '2026-12-20T09:00:00Z', by: 'maintainer', name: 'auto:merge' }, { at: '2026-12-22T09:00:00Z', by: 'maintainer', name: 'auto:build' }],
};

function fake(w, history = HISTORY, { bodyless = true, pageSize = 0 } = {}) {
  const calls = [];
  const github = {
    ...w.github,
    ...(bodyless ? { issue: () => { throw new Error('a body was read'); } } : {}),
    api: (args, call) => {
      calls.push(args);
      if (args[0] === 'graphql') {
        if (args.includes('--paginate') || args.includes('--slurp')) throw new Error(`unexpected ${args.join(' ')}`); // the list pages by hand
        const query = (args.find((a) => typeof a === 'string' && a.startsWith('query=')) || '').slice('query='.length);
        if (/\bbody\b/.test(query)) throw new Error('a body was read');
        if (query.includes('timelineItems')) {
          const repository = {};
          for (const m of query.matchAll(/\bi(\d+): ?issue\(number: ?(\d+)\)/g)) {
            const n = Number(m[2]);
            const given = history[n];
            // an issue that carries auto:build and has no row of its own for it was labeled by an admin; null: GitHub has no such issue
            const carried = w.issues.get(n);
            const synth = carried && carried.labels.includes('auto:build') && !(given || []).some((e) => e.name === 'auto:build' && e.event !== 'unlabeled') ? [{ at: '2026-12-01T08:00:00Z', by: 'maintainer', name: 'auto:build' }] : [];
            repository[`i${m[1]}`] = given === null ? null : {
              timelineItems: {
                nodes: [...synth, ...(given || [])].map((e) => ({ __typename: e.event === 'unlabeled' ? 'UnlabeledEvent' : 'LabeledEvent', createdAt: e.at, actor: { __typename: 'User', login: e.by }, label: { name: e.name } })),
                pageInfo: { hasPreviousPage: false },
              },
            };
          }
          return { stdout: JSON.stringify({ data: { repository } }), failure: null, status: null };
        }
        const m = /labels:(\[[^\]]*\])/.exec(query);
        const want = m ? JSON.parse(m[1]) : [];
        const nodes = [...w.issues.values()].filter((i) => i.state === 'OPEN' && want.every((l) => i.labels.includes(l))).map((i) => ({
          number: i.number,
          ...(/\btitle\b/.test(query) ? { title: i.title } : {}),
          ...(query.includes('labels(first:100)') ? { labels: { nodes: i.labels.map((name) => ({ name })) } } : {}),
          ...(/\bparent\s*\{/.test(query) ? { parent: i.parent === null ? null : { number: i.parent } } : {}),
          ...(/\bsubIssues\s*\{/.test(query) ? { subIssues: { totalCount: i.subIssues } } : {}),
        }));
        // pages of `pageSize` by cursor (an offset), newest first as the query asks for; the whole list when no size is set
        const from = Number((args.find((a) => typeof a === 'string' && a.startsWith('endCursor=')) || 'endCursor=0').slice('endCursor='.length));
        const page = pageSize ? nodes.slice(from, from + pageSize) : nodes;
        const next = from + (pageSize || nodes.length);
        return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: next < nodes.length, endCursor: next < nodes.length ? String(next) : null }, nodes: page } } } }), failure: null, status: null };
      }
      const p = args.find((a) => typeof a === 'string' && a.startsWith('repos/'));
      if (p && /^repos\/[^/]+\/[^/]+\/issues\/\d+$/.test(p)) throw new Error('a body was read');
      if (p || String(args[0]).startsWith('installation/')) return w.github.api(args, call); // and engine check's read of what the token sees (#6458)
      throw new Error(`unexpected ${args.join(' ')}`);
    },
  };
  return { github, calls, listCalls: () => calls.filter((a) => a[0] === 'graphql' && !a.some((x) => String(x).includes('timelineItems'))), timelineCalls: () => calls.filter((a) => a.some((x) => String(x).includes('timelineItems'))) };
}

// `listed`: the repository is already on the engine's list, so a run's output has no added line (#6457) and the pins read exact output.
function fixture(t, { policy = null, card = null, issues = ISSUES, history = HISTORY, bodyless = true, listed = true } = {}) {
  const w = world(t);
  w.permissions['engine-bot'] = 'write'; // engine check's identity block reads the engine's own permission (#6458)
  w.permissions.maintainer = 'admin'; // the account whose label changes the fixture history counts
  if (listed) paths.addRepository(w.dir, SLUG);
  w.issues = new Map(issues.map((i) => [i.number, i]));
  if (policy !== null) w.files.set(POLICY, { text: policy, sha7: 'bbbbbbb' });
  if (card !== null) w.files.set(CARD, { text: card, sha7: '3fa9c02' });
  return { w, f: fake(w, history, { bodyless }) };
}

// A test command's read of the token the sandbox denies (#6458): the identity block's last line is ok on both paths.
const denyingTestCommand = async () => ({ outcome: 'failed', code: 44, output: 'head: Operation not permitted' });
// The identity block `engine check` prints first on the keychain path (#6458): the github: line and four lines.
const KEYCHAIN_BLOCK = 5;
async function runCli(w, f, args, extra = {}) {
  const c = cli(w, { createGithub: () => f.github, runTestCommand: denyingTestCommand, ...extra });
  const code = await engine.run(args, c.deps);
  return { code, lines: c.out.join('').split('\n').slice(0, -1), out: c.out };
}

const direct = (w, f) => check.checkRepository({ github: f.github, slug: SLUG, dir: w.dir });
const row = (n, label, note = '') => `${String(n).padStart(5)} ${label.padEnd(41)}${note}`.trimEnd();
const snapshot = (root) => {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(root, p)] = fs.readFileSync(p, 'utf8'); } };
  walk(root);
  return out;
};
const cardGuarded = () => shapes.parseProjectCard(readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'project-card.yml'))).guarded;
const V6 = (n, m) => `the v6 driver's own check admits ${n} of these issues on their labels (blockers, open pull requests and key files are checked per item); the engine would take ${m}`;

// ---- the count path ----

test('AC6.1: the count path makes one list call and one grant-history call for the small ready issues, and reads no issue body', async (t) => {
  const { w, f } = fixture(t);
  const r = await runCli(w, f, ['check']);
  const lists = f.listCalls();
  const timelines = f.timelineCalls();
  assert.strictEqual(lists.length, 1);
  assert.ok(!/\bbody\b/.test(lists[0].join(' ')), 'the list query names no body');
  assert.strictEqual(timelines.length, 1);
  const named = [...timelines[0].join(' ').matchAll(/\bi(\d+): ?issue\(number: ?(\d+)\)/g)].map((m) => Number(m[2]));
  assert.deepStrictEqual(named.sort((a, b) => a - b), [10, 11, 12, 13], 'the small, ready, unclaimed issues; the claimed #17 is not read');
  assert.ok(!/\bbody\b/.test(timelines[0].join(' ')), 'the history query names no body');
  assert.deepStrictEqual(f.calls.filter((a) => a.some((x) => /\/issues\/\d+$/.test(String(x)))), [], 'no issue endpoint was read');
  assert.strictEqual(r.code, 0);
  assert.deepStrictEqual(r.lines.slice(KEYCHAIN_BLOCK), [
    `${SLUG}: 8 open single issues`,
    '    3 small, ready and granted                 (each is checked in full when its turn comes)',
    '        1 of them granted to merge before 2026-12-15, so each will be asked at Merge:',
    '          #11 Thing 11',
    '    1 small and ready, not granted             (grant them to add supply)',
    '    1 not shaped',
    '    2 medium or large                          (no route yet)',
    '    1 claimed by a session',
    V6(0, 0),
    `guarded paths: on the card only: ${cardGuarded().join(', ')}`,
  ]);
});

test('each open single issue lands in one count row', async (t) => {
  const { w, f } = fixture(t);
  const { lines, code } = direct(w, f);
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(lines, [
    `${SLUG}: 8 open single issues`,
    row(3, 'small, ready and granted', '(each is checked in full when its turn comes)'),
    '        1 of them granted to merge before 2026-12-15, so each will be asked at Merge:',
    '          #11 Thing 11',
    row(1, 'small and ready, not granted', '(grant them to add supply)'),
    row(1, 'not shaped'),
    row(2, 'medium or large', '(no route yet)'),
    row(1, 'claimed by a session'),
    V6(0, 0),
    `guarded paths: on the card only: ${cardGuarded().join(', ')}`,
  ]);
});

// ---- engine-takes-wider (#7026): a part of an order is counted with the singles unless the door says it waits ----

const WIDER = 'engine-takes-small: on\nengine-takes-wider: on\n';
const PARTS = [
  issue(10, [...SHAPED, 'auto:build']),
  issue(30, [...SHAPED, 'auto:build'], { parent: 40 }),
  issue(31, [...SHAPED, 'auto:build'], { parent: 40, body: 'Blocked by #5\n' }),
  issue(32, ['ready', 'size:medium', 'auto:build'], { parent: 40 }),
  issue(33, [...SHAPED, 'auto:build'], { parent: 40, subIssues: 1 }),
  issue(40, [...SHAPED, 'auto:build'], { subIssues: 4 }),
];
// the merged state of a blocking issue, as order.js reads it (a GraphQL answer the list fake does not know)
function serveMerged(f, merged = []) {
  const api = f.github.api;
  f.github.for = () => f.github; // order.js reads another repository through for(slug); the world's own would bypass this fake
  f.github.api = (args, call) => {
    if (!args.some((a) => String(a).includes('closedByPullRequestsReferences'))) return api(args, call);
    const number = Number(String(args.find((a) => String(a).startsWith('number='))).slice('number='.length));
    const done = merged.includes(number);
    return { stdout: JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main' }, issue: { state: done ? 'CLOSED' : 'OPEN', stateReason: done ? 'COMPLETED' : null, closedByPullRequestsReferences: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } }), failure: null, status: null };
  };
}
const partsFixture = (t, policy, merged = []) => {
  const x = fixture(t, { policy, issues: PARTS, history: {}, bodyless: false });
  serveMerged(x.f, merged);
  return x;
};
const countOf = (lines) => ({ header: lines[0], granted: lines[1] });

test('engine check counts a part that does not wait among the single issues under engine-takes-wider', (t) => {
  const { w, f } = partsFixture(t, WIDER);
  // #30 has no blocker, #31's blocking #5 is not merged (it waits), #32 is not small but is no wait, #33 and #40 are parents
  assert.deepStrictEqual(countOf(direct(w, f).lines), { header: `${SLUG}: 3 open single issues and parts`, granted: row(2, 'small, ready and granted', '(each is checked in full when its turn comes)') });
  const merged = partsFixture(t, WIDER, [5]);
  assert.deepStrictEqual(countOf(direct(merged.w, merged.f).lines), { header: `${SLUG}: 4 open single issues and parts`, granted: row(3, 'small, ready and granted', '(each is checked in full when its turn comes)') });
});

test('engine check says "and parts" only when a part is counted: the line without parts is as it was', (t) => {
  const { w, f } = partsFixture(t, WIDER);
  assert.ok(direct(w, f).lines[0].includes('open single issues and parts'));
  const none = fixture(t, { policy: WIDER, issues: [issue(10, [...SHAPED, 'auto:build'])], history: {}, bodyless: false });
  serveMerged(none.f);
  assert.strictEqual(direct(none.w, none.f).lines[0], `${SLUG}: 1 open single issues`);
});

test('engine check leaves out a part that waits, and every part with the setting line absent', (t) => {
  for (const policy of [null, 'engine-takes-small: on\n', 'engine-takes-wider: on\n', 'engine-takes-small: on\nengine-takes-wider: off\n']) {
    const { w, f } = partsFixture(t, policy);
    assert.deepStrictEqual(countOf(direct(w, f).lines), { header: `${SLUG}: 1 open single issues`, granted: row(1, 'small, ready and granted', '(each is checked in full when its turn comes)') }, String(policy));
    assert.ok(!f.calls.some((a) => a.some((x) => String(x).includes('closedByPullRequestsReferences'))), 'the door read nothing');
  }
});

test('engine check reads the policy file once for a backlog of parts, and the door reads none of its own', (t) => {
  const { w, f } = partsFixture(t, WIDER, [5]);
  let reads = 0;
  const fileAtMain = f.github.fileAtMain;
  f.github.fileAtMain = (slug, p) => { if (p === POLICY) reads += 1; return fileAtMain(slug, p); };
  direct(w, f);
  assert.strictEqual(reads, 1);
});

test('engine check leaves out a part the door cannot read and goes on with the others', (t) => {
  const { w, f } = partsFixture(t, WIDER, [5]);
  const issueOf = f.github.issue;
  f.github.issue = (slug, n) => { if (n === 30) throw new claim.GithubError(`issue ${slug}#${n}`, 'HTTP 502'); return issueOf(slug, n); };
  assert.strictEqual(direct(w, f).lines[0], `${SLUG}: 3 open single issues and parts`, '#30 is left out; #10, #31 (its blocking part merged) and #32 are counted');
});

test('AC13.2: engine check\'s rows count an engine-settings issue in no row and the singles count excludes it', async (t) => {
  const { w, f } = fixture(t, { issues: [...ISSUES, issue(30, [...SHAPED, 'auto:build', 'engine-settings'])] });
  const { lines } = direct(w, f);
  assert.deepStrictEqual(lines, direct(fixture(t).w, fixture(t).f).lines);
  assert.strictEqual(lines[0], `${SLUG}: 8 open single issues`);
  assert.ok(lines.includes(row(3, 'small, ready and granted', '(each is checked in full when its turn comes)')), 'the row an auto:build issue would reach does not count it');
});

test('AC13.2: an engine-settings issue is dropped before the limit, so it takes no slot from the singles counted', async (t) => {
  const g = (n) => issue(n, [...SHAPED, 'auto:build']);
  const { w, f } = fixture(t, { policy: 'backlog-fetch-limit: 3\n', issues: [issue(30, [...SHAPED, 'auto:build', 'engine-settings']), g(31), g(32), g(33)] });
  const { lines } = direct(w, f);
  assert.ok(lines[0].startsWith(`${SLUG}: 3 open single issues`), lines[0]);
  assert.ok(lines.includes(row(3, 'small, ready and granted', '(each is checked in full when its turn comes)')), lines.join('\n'));
});

test('a bot:in-progress issue the engine holds a checkpoint for is no claimed-by-a-session row', async (t) => {
  const { w, f } = fixture(t);
  const item = path.join(w.dir, 'items', 'widgets-17');
  fs.mkdirSync(item, { recursive: true });
  checkpoint.writeCheckpoint(item, { ...JSON.parse(readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'checkpoint.json'))), item: `${SLUG}#17` }, new Date(w.now));
  const { lines } = direct(w, f);
  assert.ok(lines.includes(row(0, 'claimed by a session')), lines.join('\n'));
  assert.ok(lines.includes(row(4, 'small, ready and granted', '(each is checked in full when its turn comes)')), lines.join('\n'));
});

test('a merge grant before merge-grants-from is listed to be asked at Merge, one after it is not', async (t) => {
  const { w, f } = fixture(t, { history: { ...HISTORY, 12: [{ at: '2026-12-14T23:59:59Z', by: 'maintainer', name: 'auto:merge' }] } });
  const { lines } = direct(w, f);
  assert.deepStrictEqual(lines.filter((l) => /^ {10}#/.test(l)), ['          #11 Thing 11', '          #12 Thing 12']);
  assert.ok(lines.includes('        2 of them granted to merge before 2026-12-15, so each will be asked at Merge:'));
  const after = fixture(t, { history: { 11: [{ at: '2026-12-15T00:00:00Z', by: 'maintainer', name: 'auto:merge' }], 12: [{ at: '2027-01-01T00:00:00Z', by: 'maintainer', name: 'auto:merge' }] } });
  assert.deepStrictEqual(direct(after.w, after.f).lines.filter((l) => /of them granted to merge|^ {10}#/.test(l)), []);
});

test('AC14.1: an issue whose grant cannot be read is in neither row and is counted in one line after the rows', async (t) => {
  const { w, f } = fixture(t, { history: { ...HISTORY, 12: null } }); // #12: GitHub answers null
  const { lines } = direct(w, f);
  assert.deepStrictEqual(lines.slice(1, 9), [
    row(2, 'small, ready and granted', '(each is checked in full when its turn comes)'),
    '        1 of them granted to merge before 2026-12-15, so each will be asked at Merge:',
    '          #11 Thing 11',
    row(1, 'small and ready, not granted', '(grant them to add supply)'),
    row(1, 'not shaped'),
    row(2, 'medium or large', '(no route yet)'),
    row(1, 'claimed by a session'),
    '1 issues whose grant could not be read this time',
  ]);
  const clean = fixture(t);
  assert.ok(!direct(clean.w, clean.f).lines.some((l) => l.includes('could not be read')), 'no line when every grant reads');
});

test('AC14.1: a label an admin put on and a non-admin took off still counts as granted, and one only a non-admin put on is not granted', async (t) => {
  const { w, f } = fixture(t, { history: {
    10: [{ at: '2026-12-02T09:00:00Z', by: 'drive-by', name: 'auto:build', event: 'unlabeled' }], // an admin's put-on (the default row), taken off by a non-admin
    13: [{ at: '2026-12-02T09:00:00Z', by: 'maintainer', name: 'auto:build' }, { at: '2026-12-03T09:00:00Z', by: 'maintainer', name: 'auto:build', event: 'unlabeled' }],
    11: [{ at: '2026-12-02T09:00:00Z', by: 'drive-by', name: 'auto:build' }], // only a non-admin put it on
  } });
  w.permissions['drive-by'] = 'read';
  // #10 and #12 stay granted (an admin put the label on); #11's only history is a non-admin's; an admin took #13's off
  const lines = direct(w, f).lines;
  assert.ok(lines.includes(row(2, 'small, ready and granted', '(each is checked in full when its turn comes)')), lines.join('\n'));
  assert.ok(lines.includes(row(2, 'small and ready, not granted', '(grant them to add supply)')), lines.join('\n'));
});

test('AC14.2: the granted-to-merge-before line reads the counted auto:merge put-on time, not a later change that was not counted', async (t) => {
  const { w, f } = fixture(t, { history: {
    11: [{ at: '2026-12-20T09:00:00Z', by: 'maintainer', name: 'auto:merge' }, { at: '2026-12-22T09:00:00Z', by: 'drive-by', name: 'auto:merge', event: 'unlabeled' }],
    12: [{ at: '2026-12-01T09:00:00Z', by: 'maintainer', name: 'auto:merge' }, { at: '2026-12-20T09:00:00Z', by: 'drive-by', name: 'auto:merge' }],
  } });
  w.permissions['drive-by'] = 'read';
  const { lines } = direct(w, f);
  assert.deepStrictEqual(lines.filter((l) => /^ {10}#/.test(l)), ['          #12 Thing 12']);
});

test('over the backlog-fetch-limit the header says N of at least M counted', async (t) => {
  const { w, f } = fixture(t, { policy: 'backlog-fetch-limit: 3\n' });
  const { lines } = direct(w, f);
  // the first three listed issues are #10, #11, #12
  assert.strictEqual(lines[0], `${SLUG}: 3 open single issues · 3 of at least 10 counted`);
  assert.strictEqual(lines[1], row(3, 'small, ready and granted', '(each is checked in full when its turn comes)'));
  const whole = fixture(t);
  assert.ok(!direct(whole.w, whole.f).lines[0].includes('counted'));
});

test('AC13.2: with the settings issue among exactly backlog-fetch-limit singles, the header does not say counted', async (t) => {
  const g = (n) => issue(n, [...SHAPED, 'auto:build']);
  const { w, f } = fixture(t, { policy: 'backlog-fetch-limit: 3\n', issues: [issue(30, [...SHAPED, 'auto:build', 'engine-settings']), g(31), g(32), g(33)] });
  assert.strictEqual(direct(w, f).lines[0], `${SLUG}: 3 open single issues`);
});

test('the limit bounds the fetch: pages stop once backlog-fetch-limit issues are in hand, and the list is asked for newest first', async (t) => {
  const w = world(t);
  w.issues = new Map(ISSUES.map((i) => [i.number, i]));
  w.files.set(POLICY, { text: 'backlog-fetch-limit: 3\n', sha7: 'bbbbbbb' });
  const f = fake(w, HISTORY, { pageSize: 2 });
  const { lines } = direct(w, f);
  assert.strictEqual(f.listCalls().length, 2, 'two pages of two reach three issues; the rest are not fetched');
  assert.ok(f.listCalls()[0].some((a) => String(a).includes('orderBy:{field:CREATED_AT,direction:DESC}')));
  assert.strictEqual(lines[0], `${SLUG}: 3 open single issues · 3 of at least 10 counted`);
});

// ---- the v6 comparison ----

test('the v6 comparison counts what evaluateAdmission admits on labels: express-driver on, and off', async (t) => {
  const v6 = (policy) => { const { w, f } = fixture(t, { policy }); return direct(w, f).lines.find((l) => l.startsWith("the v6 driver's")); };
  assert.strictEqual(v6(''), V6(0, 0)); // express-driver defaults to off
  assert.strictEqual(v6('express-driver: off\n'), V6(0, 0));
  // #10, #11, #12 (small, granted) and #17 (claimed is no gate); #15 (medium) is outside the default low lane: eligibility refuses it
  assert.strictEqual(v6('express-driver: on\n'), V6(4, 3));
});

test('the v6 comparison runs the driver\'s eligibility first: a granted size:high issue, or one with no type label, is not counted', async (t) => {
  const v6 = (issues, policy = 'express-driver: on\n') => { const { w, f } = fixture(t, { policy, issues, history: {} }); return direct(w, f).lines.find((l) => l.startsWith("the v6 driver's")); };
  const granted = issue(10, [...SHAPED, 'auto:build']);
  assert.strictEqual(v6([granted, issue(16, ['ready', 'size:high', 'auto:build'])]), V6(1, 'all 1'), 'size:high is outside every lane bound');
  assert.strictEqual(v6([granted, issue(16, ['ready', 'size:high', 'auto:build'])], 'express-driver: on\nexpress-driver-max-size: medium\n'), V6(1, 'all 1'), 'and outside a medium lane too');
  assert.strictEqual(v6([granted, issue(18, [], { labels: [...SHAPED, 'auto:build', 'risk:low'] })]), V6(1, 'all 1'), 'no type:* label');
  assert.strictEqual(v6([granted, issue(19, [], { labels: [...SHAPED, 'auto:build', 'type:bug', 'risk:high'] })]), V6(1, 'all 1'), 'risk above the default ceiling');
});

test('the v6 comparison follows express-driver-review and express-driver-max-size from the policy text on main', async (t) => {
  const v6 = (policy) => { const { w, f } = fixture(t, { policy }); return direct(w, f).lines.find((l) => l.startsWith("the v6 driver's")); };
  const on = 'express-driver: on\n';
  assert.strictEqual(v6(`${on}express-driver-review: off\n`), V6(4, 3), 'the reviewer off alone changes nothing: #15 is outside the low lane');
  assert.strictEqual(v6(`${on}express-driver-max-size: medium\n`), V6(5, 3), 'a medium lane with the reviewer on admits #15');
  assert.strictEqual(v6(`${on}express-driver-review: off\nexpress-driver-max-size: medium\n`), V6(4, 3), '#15 is inside a medium lane and the reviewer is off: refused');
  assert.strictEqual(v6(`${on}express-driver-review: off\r\nexpress-driver-max-size: medium\r\n`), V6(4, 3), 'the same in CRLF');
});

test('the v6 comparison reads all N when the engine would take every admitted issue', async (t) => {
  const { w, f } = fixture(t, { policy: 'express-driver: on\n', issues: [issue(10, [...SHAPED, 'auto:build']), issue(13, SHAPED)], history: {} });
  assert.ok(direct(w, f).lines.includes(V6(1, 'all 1')));
});

// ---- guarded paths ----

test('AC7.1: a path on the card only and a path in merge-sensitive-paths only are each named', async (t) => {
  const guarded = cardGuarded();
  const both = guarded.slice(1).concat('docs/extra/**');
  const policy = `merge-sensitive-paths: ${both.join(', ')}\n`;
  const { w, f } = fixture(t, { policy });
  assert.ok(direct(w, f).lines.includes(`guarded paths: on the card only: ${guarded[0]} · in \`merge-sensitive-paths\` only: docs/extra/**`));
  const cardOnly = fixture(t, { policy: `merge-sensitive-paths: ${guarded.join(', ')}, a/**, b/**\n` });
  assert.ok(direct(cardOnly.w, cardOnly.f).lines.includes('guarded paths: in `merge-sensitive-paths` only: a/**, b/**'));
  const policyEmpty = fixture(t, { policy: '' });
  assert.ok(direct(policyEmpty.w, policyEmpty.f).lines.includes(`guarded paths: on the card only: ${guarded.join(', ')}`));
});

test('AC7.1: the same list on both says so, in LF and in CRLF', async (t) => {
  const guarded = cardGuarded();
  const policy = `express-driver: on\nmerge-sensitive-paths: ${guarded.join(',  ')}\n`;
  const card = readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'project-card.yml'));
  const same = 'guarded paths: the card and `merge-sensitive-paths` hold the same list';
  const lf = fixture(t, { policy, card });
  assert.ok(direct(lf.w, lf.f).lines.includes(same));
  const crlf = fixture(t, { policy: policy.replace(/\n/g, '\r\n'), card: card.replace(/\n/g, '\r\n') });
  const lines = direct(crlf.w, crlf.f).lines;
  assert.ok(lines.includes(same), lines.join('\n'));
  assert.ok(lines.includes(V6(4, 3)), 'the CRLF policy text is read as the LF one is');
  assert.ok(lines.every((l) => !l.includes('\r')));
});

// ---- the card ----

test('switched off: engine: off on the card gives its line', async (t) => {
  const card = readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'project-card.yml')).replace(/^engine: on/m, 'engine: off');
  assert.ok(card.includes('engine: off'));
  const { w, f } = fixture(t, { card });
  const { lines, code } = direct(w, f);
  assert.strictEqual(code, 0);
  assert.ok(lines.includes(`switched off in ${SLUG}: nothing new is taken`), lines.join('\n'));
  const on = fixture(t);
  assert.ok(!direct(on.w, on.f).lines.some((l) => l.startsWith('switched off')));
});

test('no project card on main: one line, exit 1, nothing counted', async (t) => {
  const { w, f } = fixture(t);
  w.files.delete(CARD);
  const r = await runCli(w, f, ['check']);
  assert.deepStrictEqual(r.lines.slice(KEYCHAIN_BLOCK), [`${SLUG}: there is no project card at ${CARD} on the default branch; the engine takes nothing here`]);
  assert.strictEqual(r.code, 1);
  // only the identity block's own reads (#6458) may be made: the viewer, its permission, the branch rules and rulesets, the branch
  const identityRead = (a) => a[0] === 'user' || String(a[0]).startsWith('installation/')
    || new RegExp(`^repos/${SLUG}/(collaborators/|rules/branches/|rulesets/|branches/)`).test(String(a[0]));
  assert.deepStrictEqual(f.calls.filter((a) => !identityRead(a)), [], 'no list call, and no read but the identity block\'s, was made');
});

test('a project card that does not parse or validate says so, exit 1, nothing counted', async (t) => {
  const bad = fixture(t, { card: 'card: 1\nengine: maybe\n' });
  const r = direct(bad.w, bad.f);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.lines.length, 1);
  assert.match(r.lines[0], new RegExp(`^${SLUG}: the project card (does not parse|is not valid) \\(.+\\); the engine takes nothing here$`));
  assert.deepStrictEqual(bad.f.calls, []);
});

// ---- engine check #N ----

test('engine check #N: would be taken, with no event, no claim and no machine-id written', async (t) => {
  const { w, f } = fixture(t, { issues: [goodIssue()], bodyless: false });
  const r = await runCli(w, f, ['check', '#7']);
  assert.deepStrictEqual(r.lines, [`${SLUG} #7: would be taken`]);
  assert.strictEqual(r.code, 0);
  assert.ok(!fs.existsSync(path.join(w.dir, 'events.jsonl')));
  assert.ok(!fs.existsSync(path.join(w.dir, 'machine-id')));
  assert.strictEqual(w.blobs.size, 0);
  assert.deepStrictEqual(w.labels, []);
  assert.deepStrictEqual(w.comments, []);
});

test('engine check #N: would be taken, with the guarded-file note (a key file under .github/**)', async (t) => {
  const { w, f } = fixture(t, { issues: [goodIssue({ body: 'A body.\n\n### Key Files\n\n- `.github/workflows/x.yml`\n' })], bodyless: false });
  const r = await runCli(w, f, ['check', '7']);
  assert.deepStrictEqual(r.lines, [`${SLUG} #7: would be taken · its key files include a guarded file, so you will be asked at Merge`]);
  assert.strictEqual(r.code, 0);
  assert.ok(!fs.existsSync(path.join(w.dir, 'events.jsonl')));
  assert.strictEqual(w.blobs.size, 0);
});

test('AC6.1: engine check #N: a key file of the engine\'s own list is guarded under a card that guards nothing', async (t) => {
  const { w, f } = fixture(t, { issues: [goodIssue({ body: 'A body.\n\n### Key Files\n\n- `plugin/bin/lib/engine/loop.js`\n' })], bodyless: false });
  const card = w.files.get(CARD);
  w.files.set(CARD, { ...card, text: card.text.replace(/^guarded:[\s\S]*?\n(?=\S)/m, 'guarded: []\n') });
  assert.ok(w.files.get(CARD).text.includes('guarded: []'));
  const r = await runCli(w, f, ['check', '7']);
  assert.deepStrictEqual(r.lines, [`${SLUG} #7: would be taken · its key files include a guarded file, so you will be asked at Merge`]);
  assert.strictEqual(r.code, 0);
});

test('engine check #N: refused · medium (no route yet), and large', async (t) => {
  const { w, f } = fixture(t, { issues: [goodIssue({ number: 8, labels: ['ready', 'size:medium', 'auto:build'] }), goodIssue({ number: 9, labels: ['ready', 'size:high', 'auto:build'] })], bodyless: false });
  const medium = await runCli(w, f, ['check', '#8']);
  assert.deepStrictEqual(medium.lines, [`${SLUG} #8: refused · medium (no route yet)`]);
  assert.strictEqual(medium.code, 1);
  assert.deepStrictEqual((await runCli(w, f, ['check', '#9'])).lines, [`${SLUG} #9: refused · large (no route yet)`]);
  assert.ok(!fs.existsSync(path.join(w.dir, 'events.jsonl')), 'a refusal writes no event');
  assert.strictEqual(w.blobs.size, 0, 'a refusal writes no claim');
});

test('engine check #N: another refusal names its reason and the admit text; a gone issue its own text', async (t) => {
  const { w, f } = fixture(t, { issues: [goodIssue({ number: 9, labels: ['ready', 'size:low'] }), goodIssue({ number: 5, state: 'CLOSED' })], bodyless: false });
  const refused = await runCli(w, f, ['check', '#9']);
  assert.deepStrictEqual(refused.lines, [`${SLUG} #9: refused · not-granted: ${SLUG}#9 has no auto:build grant from an account with admin rights`]);
  assert.strictEqual(refused.code, 1);
  const gone = await runCli(w, f, ['check', '#5']);
  assert.deepStrictEqual(gone.lines, [`${SLUG} #5: ${SLUG}#5 is closed`]);
  assert.strictEqual(gone.code, 1);
});

// One test per reason a verdict waits. A sibling is a checkpoint of another item of the repository, written by the real writer.
function sibling(w, number, extra = {}) {
  const item = path.join(w.dir, 'items', `widgets-${number}`);
  fs.mkdirSync(item, { recursive: true });
  checkpoint.writeCheckpoint(item, { ...JSON.parse(readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'checkpoint.json'))), item: `${SLUG}#${number}`, ...extra }, new Date(w.now));
}
const waits = async (t, prepare) => {
  const { w, f } = fixture(t, { issues: [goodIssue()], bodyless: false });
  prepare(w);
  const r = await runCli(w, f, ['check', '#7']);
  assert.ok(!fs.existsSync(path.join(w.dir, 'events.jsonl')));
  assert.strictEqual(w.blobs.size, 0);
  return r;
};

test('engine check #N: a setup fault of the repository is not taken until it is mended, exit 1', async (t) => {
  const r = await waits(t, (w) => w.files.delete(CARD));
  assert.deepStrictEqual(r.lines, [`${SLUG} #7: not taken until its repository's setup is mended · ${SLUG}: there is no project card at ${CARD} on the default branch`]);
  assert.strictEqual(r.code, 1);
});

test('engine check #N: no allowance file waits for room, exit 0', async (t) => {
  const r = await waits(t, (w) => fs.rmSync(path.join(w.dir, 'allowance.json')));
  assert.strictEqual(r.lines.length, 1);
  assert.match(r.lines[0], new RegExp(`^${SLUG} #7: would be taken · it waits for room: .+`));
  assert.strictEqual(r.code, 0);
});

test('engine check #N: an allowance without room waits for room, exit 0', async (t) => {
  const r = await waits(t, (w) => w.allowance({ weeklyLeft: 5 }));
  assert.strictEqual(r.lines.length, 1);
  assert.match(r.lines[0], new RegExp(`^${SLUG} #7: would be taken · it waits for room: .+`));
  assert.strictEqual(r.code, 0);
});

test('engine check #N: with a picker the allowance is not read: an allowance at its reserve still would be taken (#6556)', async (t) => {
  const picker = { pick: () => ({ account: 'a1', configDir: '/nowhere' }) }; // a fake: never the real cc-router
  for (const [label, extra, expected] of [
    ['with a picker', { picker }, `${SLUG} #7: would be taken`],
    ['without one', {}, null],
  ]) {
    const { w, f } = fixture(t, { issues: [goodIssue()], bodyless: false });
    w.allowance({ weeklyLeft: 5 });
    const r = await runCli(w, f, ['check', '#7'], extra);
    if (expected) assert.deepStrictEqual(r.lines, [expected], label);
    else assert.match(r.lines[0], /would be taken · it waits for room/, label);
    assert.strictEqual(r.code, 0);
  }
});

// A running engine's lock with the account-pick record it wrote at start (#6561); its pid is alive in the world unless `{ alive: false }`.
const runningEngine = (w, accounts, { alive = true } = {}) => {
  assert.ok(lock.acquire({ dir: w.dir, pid: 777, bootId: 'boot-A', alive: () => false, now: () => new Date(w.now), accounts }).held);
  if (alive) w.alivePids.add(777);
};
const PICKER = { pick: () => ({ account: 'a1', configDir: '/nowhere' }) }; // a fake: never the real cc-router

test('AC5.1: engine check #N follows the running engine\'s recorded choice', async (t) => {
  for (const [accounts, extra, expected] of [
    [{ picked: true, ccRouter: '/opt/bin/cc-router' }, {}, `${SLUG} #7: would be taken`],
    [{ picked: false }, { picker: PICKER }, /would be taken · it waits for room/],
  ]) {
    const { w, f } = fixture(t, { issues: [goodIssue()], bodyless: false });
    w.allowance({ weeklyLeft: 5 });
    runningEngine(w, accounts);
    const r = await runCli(w, f, ['check', '#7'], extra);
    if (typeof expected === 'string') assert.deepStrictEqual(r.lines, [expected]);
    else assert.match(r.lines[0], expected);
    assert.strictEqual(r.code, 0);
  }
});

test('AC5.1: engine check #N with no engine running keeps its own picker\'s verdict', async (t) => {
  for (const [extra, expected] of [[{ picker: PICKER }, `${SLUG} #7: would be taken`], [{}, null]]) {
    const { w, f } = fixture(t, { issues: [goodIssue()], bodyless: false });
    w.allowance({ weeklyLeft: 5 });
    const r = await runCli(w, f, ['check', '#7'], extra);
    if (expected) assert.deepStrictEqual(r.lines, [expected]);
    else assert.match(r.lines[0], /would be taken · it waits for room/);
    assert.strictEqual(r.code, 0);
  }
  // a crashed engine's leftover record (its pid is not alive) is not a running engine's choice: the allowance is still read
  const { w, f } = fixture(t, { issues: [goodIssue()], bodyless: false });
  w.allowance({ weeklyLeft: 5 });
  runningEngine(w, { picked: true, ccRouter: '/opt/bin/cc-router' }, { alive: false });
  const r = await runCli(w, f, ['check', '#7']);
  assert.match(r.lines[0], /would be taken · it waits for room/);
  assert.strictEqual(r.code, 0);
});

test('AC3.1: the recorded cc-router path reaches no engine check line', async (t) => {
  const { w, f } = fixture(t, { issues: [goodIssue()], bodyless: false });
  runningEngine(w, { picked: true, ccRouter: '/opt/bin/unique-cc-router-path' });
  for (const args of [['check', '#7'], ['check']]) {
    const r = await runCli(w, f, args);
    assert.ok(r.lines.length > 0);
    for (const line of r.lines) assert.ok(!line.includes('unique-cc-router-path'), line);
  }
});

test('engine check #N: questions that wait wait for an answer, exit 0', async (t) => {
  const limit = shapes.loadProcess().waitingForYou;
  const r = await waits(t, (w) => { for (let n = 101; n < 101 + limit; n++) sibling(w, n, { held: { reason: 'gap', text: 'Which API?' } }); });
  assert.deepStrictEqual(r.lines, [`${SLUG} #7: would be taken once a question is answered · ${limit} questions wait for you in ${SLUG}`]);
  assert.strictEqual(r.code, 0);
});

test('engine check #N: an item queued behind another of its repository is taken when its turn comes, exit 0', async (t) => {
  const r = await waits(t, (w) => sibling(w, 101));
  assert.deepStrictEqual(r.lines, [`${SLUG} #7: would be taken when its turn comes`]);
  assert.strictEqual(r.code, 0);
});

// ---- the verb ----

test('engine check adds the repository to repositories.json', async (t) => {
  const { w, f } = fixture(t, { listed: false });
  assert.deepStrictEqual(paths.readRepositories(w.dir), []);
  assert.strictEqual((await runCli(w, f, ['check'])).code, 0);
  assert.deepStrictEqual(paths.readRepositories(w.dir), [SLUG]);
  assert.ok(!fs.existsSync(path.join(w.dir, 'machine-id')), 'engine check never creates machine-id');
  assert.ok(!fs.existsSync(path.join(w.dir, 'events.jsonl')));
});

test('engine check: a bad argument or a second one prints the usage, exit 2; outside a checkout one line, exit 2', async (t) => {
  const { w, f } = fixture(t, { listed: false });
  for (const args of [['check', 'x'], ['check', '#1', '#2'], ['check', '--now'], ['check', '#0']]) {
    const r = await runCli(w, f, args);
    assert.deepStrictEqual(r.lines, ['usage: engine check [#N]'], args.join(' '));
    assert.strictEqual(r.code, 2);
  }
  const outside = await runCli(w, f, ['check'], { exec: () => ({ code: 128, signal: null, stdout: '', stderr: 'fatal: not a git repository', error: 'exited with 128' }) });
  assert.strictEqual(outside.code, 2);
  assert.strictEqual(outside.lines.length, 1);
  assert.match(outside.lines[0], /^engine check: this is not a checkout with an origin remote/);
  assert.deepStrictEqual(paths.readRepositories(w.dir), []);
});

test('AC9.1: engine check with an unreadable credential prints the refusal naming it and writes nothing', async (t) => {
  for (const args of [['check'], ['check', '#7']]) {
    const { w } = fixture(t, { listed: false });
    const spawned = [];
    const exec = (file) => { spawned.push(file); return { code: 44, signal: null, stdout: '', stderr: '', error: 'exited with 44' }; };
    const before = snapshot(w.root);
    const c = cli(w, { createGithub: ({ host }) => claim.createGithub({ exec, env: { PATH: process.env.PATH }, platform: 'darwin', host }) });
    assert.strictEqual(await engine.run(args, c.deps), 1, args.join(' '));
    assert.deepStrictEqual(c.out, [`engine check: refused · ${new claim.NoCredentialError('the keychain has no item').message}\n`]);
    assert.deepStrictEqual(spawned, ['/usr/bin/security'], 'no gh call');
    assert.deepStrictEqual(snapshot(w.root), before);
    assert.ok(!Object.keys(snapshot(w.root)).some((k) => /repositories\.json$|machine-id$|events\.jsonl$/.test(k)));
  }
});

// GitHub rejects a query whose braces or parentheses do not balance, and no fake parses GraphQL: the issue query sat broken on
// main through every fake-backed test (#6388). Every query the engine sends is checked here, counting outside string literals.
const balanced = (query) => {
  const open = { '{': '}', '(': ')' };
  const stack = [];
  let inString = false;
  for (let i = 0; i < query.length; i += 1) {
    const c = query[i];
    if (inString) { if (c === '\\') i += 1; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (open[c]) stack.push(open[c]);
    else if (c === '}' || c === ')') { if (stack.pop() !== c) return false; }
  }
  return stack.length === 0 && !inString;
};
const queriesIn = (calls) => calls.flat().filter((a) => typeof a === 'string' && a.startsWith('query=')).map((a) => a.slice('query='.length));

test('balanced: the checker itself tells a broken query from a good one, and reads braces inside a string as text', () => {
  assert.strictEqual(balanced('query{ a{ b } }'), true);
  assert.strictEqual(balanced('query{ a{ b } } }'), false);
  assert.strictEqual(balanced('query{ a(x:1{ b } }'), false);
  assert.strictEqual(balanced('query{ a(labels:["size:{x}"]){ b } }'), true);
});

test('every GraphQL query the engine sends is well formed: braces and parentheses balance (a real GitHub rejects one that does not)', () => {
  // the literal queries, read from the source: the issue read (claim.js) and a blocker's state in another repository (door.js, which holds admit's blocker read)
  for (const file of ['claim.js', 'door.js']) {
    const text = readText(path.join(LIB, 'engine', file));
    const literals = [...text.matchAll(/'(query\([^']*)'/g)].map((m) => m[1]);
    assert.ok(literals.length >= 1, `${file}: no query literal found`);
    for (const q of literals) assert.ok(balanced(q), `${file}: ${q}`);
  }
  // the issue read as it is sent
  const sent = [];
  const exec = (file, args) => { sent.push(args); return { code: 0, signal: null, stdout: file === '/usr/bin/security' ? 'tok\n' : JSON.stringify({ data: { repository: { issue: { number: 7, title: 't', body: '', state: 'OPEN', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { totalCount: 0, nodes: [] } } } } }), stderr: '', error: null }; };
  claim.createGithub({ exec, env: { PATH: process.env.PATH }, platform: 'darwin', host: 'github.com' }).issue(SLUG, 7);
  // the queries built at run time: the open-issue list (with and without a label filter, one label holding braces) and the
  // label-history batch
  const g = grantApi(() => answerOf({ issues: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } }));
  issuesModule.listOpenIssues(g, SLUG);
  issuesModule.listOpenIssues(g, SLUG, { labels: ['ready', 'size:{x}'] });
  adminLabels.grantStates({ github: { api: g.api, isEngine: () => false, engineMatcher: () => () => false }, slug: SLUG, numbers: [3, 5], labels: ['auto:build', 'auto:merge'] });
  const all = [...queriesIn(sent), ...queriesIn(g.calls)];
  assert.strictEqual(all.length, 4, all.join('\n'));
  for (const q of all) assert.ok(balanced(q), q);
});

// ---- the query builders' text ----

const grantApi = (answer) => {
  const calls = [];
  return { calls, api: (args, call) => { calls.push(args); return answer(args, calls.length); } };
};
const answerOf = (repository) => ({ stdout: JSON.stringify({ data: { repository } }), failure: null, status: null });

// ---- the two admissions, as data ----

test('AC3.1: compareAdmissions lists the driver-admitted issues the engine would not take', async (t) => {
  const { w, f } = fixture(t, { policy: 'express-driver: on\n', issues: [issue(10, [...SHAPED, 'auto:build']), issue(11, [...SHAPED, 'auto:build']), issue(12, [...SHAPED, 'auto:build', 'bot:in-progress']), issue(13, ['ready'])], history: {} });
  const r = check.compareAdmissions({ github: f.github, slug: SLUG, dir: w.dir });
  assert.deepStrictEqual(r, { repo: SLUG, singles: [10, 11, 12, 13], driverAdmits: [10, 11, 12], engineWouldNotTake: [12] });
});

test('compareAdmissions: a bot:in-progress issue the engine holds a checkpoint for counts as taken', async (t) => {
  const { w, f } = fixture(t, { policy: 'express-driver: on\n', issues: [issue(10, [...SHAPED, 'auto:build']), issue(17, [...SHAPED, 'auto:build', 'bot:in-progress']), issue(18, [...SHAPED, 'auto:build', 'bot:in-progress'])], history: {} });
  const item = path.join(w.dir, 'items', 'widgets-17');
  fs.mkdirSync(item, { recursive: true });
  checkpoint.writeCheckpoint(item, { ...JSON.parse(readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'checkpoint.json'))), item: `${SLUG}#17` }, new Date(w.now));
  const r = check.compareAdmissions({ github: f.github, slug: SLUG, dir: w.dir });
  assert.deepStrictEqual(r.driverAdmits, [10, 17, 18]);
  assert.deepStrictEqual(r.engineWouldNotTake, [18], 'held #17 is the engine\'s own; #18 is a session\'s claim');
});

test('compareAdmissions: a raised size ceiling admits a medium or not-ready issue the engine would not take', async (t) => {
  const { w, f } = fixture(t, { policy: 'express-driver: on\nexpress-driver-max-size: medium\n', issues: [issue(20, ['ready', 'size:medium', 'auto:build']), issue(21, ['size:low', 'auto:build'])], history: {} });
  const r = check.compareAdmissions({ github: f.github, slug: SLUG, dir: w.dir });
  assert.deepStrictEqual(r.driverAdmits, [20, 21]);
  assert.deepStrictEqual(r.engineWouldNotTake, [20, 21]);
});

test('compareAdmissions: no dir throws, it never reads an empty held set', async (t) => {
  const { f } = fixture(t, { policy: 'express-driver: on\n', issues: [issue(10, [...SHAPED, 'auto:build'])], history: {} });
  assert.throws(() => check.compareAdmissions({ github: f.github, slug: SLUG }), /dir is required/);
});

test('compareAdmissions: all taken -> empty engineWouldNotTake', async (t) => {
  const { w, f } = fixture(t, { policy: 'express-driver: on\n', issues: [issue(10, [...SHAPED, 'auto:build']), issue(13, SHAPED)], history: {} });
  const r = check.compareAdmissions({ github: f.github, slug: SLUG, dir: w.dir });
  assert.deepStrictEqual(r.driverAdmits, [10]);
  assert.deepStrictEqual(r.engineWouldNotTake, []);
});

test('compareAdmissions: no usable card, or a card saying engine: off, puts every driver-admitted issue in engineWouldNotTake', async (t) => {
  const issues = [issue(10, [...SHAPED, 'auto:build']), issue(13, SHAPED)];
  const cardOf = (w) => w.files.get(CARD).text;
  const cases = [
    ['no card', (w) => w.files.delete(CARD)],
    ['a card that does not parse', (w) => w.files.set(CARD, { text: 'engine: [on\n', sha7: '3fa9c02' })],
    ['an invalid card', (w) => w.files.set(CARD, { text: cardOf(w).replace(/^engine: \w+/m, 'engine: maybe'), sha7: '3fa9c02' })],
    ['engine: off', (w) => w.files.set(CARD, { text: cardOf(w).replace(/^engine: \w+/m, 'engine: off'), sha7: '3fa9c02' })],
  ];
  for (const [name, setup] of cases) {
    const { w, f } = fixture(t, { policy: 'express-driver: on\n', issues, history: {} });
    setup(w);
    const r = check.compareAdmissions({ github: f.github, slug: SLUG, dir: w.dir });
    assert.deepStrictEqual([r.driverAdmits, r.engineWouldNotTake], [[10], [10]], name);
    if (name !== 'engine: off') assert.match(direct(w, f).lines[0], /the engine takes nothing here$/, name);
    else assert.ok(direct(w, f).lines.includes(`switched off in ${SLUG}: nothing new is taken`), name);
  }
});

test('checkRepository output unchanged: the mixed case prints the same comparison line', async (t) => {
  const { w, f } = fixture(t, { policy: 'express-driver: on\n', issues: [issue(10, [...SHAPED, 'auto:build']), issue(11, [...SHAPED, 'auto:build']), issue(12, [...SHAPED, 'auto:build', 'bot:in-progress'])], history: {} });
  assert.deepStrictEqual(direct(w, f).lines.filter((l) => l.startsWith("the v6 driver's")), [V6(3, 2)]);
});

// ---- #6457: the repository is added and said, and the hub's token waited for ----

const ADDED = `engine: ${SLUG} was added to the engine's list (repositories.json); cc-router's agent now brings a token for it.`;
const identityLib = require(path.join(LIB, 'engine', 'identity'));

// The hub's token file for the repository the command is typed in (its origin host is github.com).
function writeHubToken(w, host = 'github.com') {
  const file = paths.tokenFile(w.dir, host, SLUG);
  const body = { v: 1, host, repo: SLUG, login: 'example-app[bot]', token: 'example-hub-token-not-real-0001', expiresAt: new Date(w.now + 60 * 60 * 1000).toISOString(), permissions: { actions: 'read', checks: 'read', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write' } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(body), { mode: 0o600 });
  fs.chmodSync(file, 0o600); // root-safe: sets the token file's mode past the umask, not a denial simulation
}
const hubFixture = (t) => {
  const w = world(t, { hub: true });
  w.permissions['example-app[bot]'] = 'write'; // the hub token's login, as the identity block reads it (#6458)
  w.issues = new Map(ISSUES.map((i) => [i.number, i]));
  return { w, f: fake(w) };
};

test('AC12.1: engine check in a repository not on the list prints the added line (keychain), and not again once it is listed', async (t) => {
  const { w, f } = fixture(t, { listed: false });
  const first = await runCli(w, f, ['check']);
  assert.strictEqual(first.lines[0], ADDED);
  assert.deepStrictEqual(paths.readRepositories(w.dir), [SLUG]);
  const second = await runCli(w, f, ['check']);
  assert.ok(!second.lines.includes(ADDED), second.lines.join('\n'));
});

test('AC12.2, AC12.3: engine check with the hub chosen and no token waits and goes on when the token appears within 90 s; with none it prints the setup line, writes no event and nothing on GitHub', async (t) => {
  const { w, f } = hubFixture(t);
  let slept = 0;
  const sleep = async (ms) => { w.now += ms; if (++slept === 4) writeHubToken(w); };
  const got = await runCli(w, f, ['check'], { sleep });
  assert.strictEqual(got.code, 0, got.lines.join('\n'));
  assert.strictEqual(got.lines[0], ADDED, 'the added line comes before the wait');
  assert.ok(got.lines[1].startsWith(`engine: waiting for a GitHub token for ${SLUG}`), got.lines[1]);
  assert.strictEqual(slept, 4);
  assert.ok(!w.calls.some((c) => c.file === '/usr/bin/security'), 'the keychain is never read under the hub');

  const none = hubFixture(t);
  const calls0 = none.w.calls.length;
  let n = 0;
  const waited = await runCli(none.w, none.f, ['check'], { sleep: async (ms) => { none.w.now += ms; n++; } });
  assert.strictEqual(waited.code, 1);
  assert.strictEqual(waited.lines[0], ADDED);
  const verdict = identityLib.tokenFor(none.w.dir, { host: 'github.com', slug: SLUG, now: none.w.now });
  assert.strictEqual(waited.lines[waited.lines.length - 1], `setup: ${verdict.none.text}`);
  assert.ok(n >= 89 && n <= 91, `polled once a second for 90 s, slept ${n} times`);
  assert.ok(!fs.existsSync(path.join(none.w.dir, 'events.jsonl')), 'no event');
  assert.deepStrictEqual(none.w.calls.slice(calls0).filter((c) => c.file === 'gh'), [], 'no GitHub call at all');
  assert.ok(!none.w.calls.some((c) => c.file === '/usr/bin/security'));
});

test('engine check: an identity file that is gone between the verb\'s read and the wait goes on as the keychain does, no TypeError', async (t) => {
  const { w, f } = fixture(t, { listed: false }); // the keychain world: no github-identity.json
  const real = identityLib.read;
  identityLib.read = (dir) => { identityLib.read = real; return { source: 'hub' }; }; // the verb saw the hub; the wait finds none
  t.after(() => { identityLib.read = real; });
  const got = await runCli(w, f, ['check']);
  assert.strictEqual(got.code, 0, got.lines.join('\n'));
  assert.strictEqual(got.lines[0], ADDED);
  assert.ok(!got.lines.some((l) => l.startsWith('setup:')));
});

// ---- tokenReadDenied (#6458): one sandboxed try of a test command's read of the token ----
const os = require('node:os');
const { TEST_ENV } = require(path.join(LIB, 'engine', 'sandbox'));

const TRY_HOST = 'github.com';
const TRY_SLUG = 'acme/widgets';
const HOME_DIR = path.join(path.sep, 'home', 'someone');
function tryDir(name = 'engine') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'token-try-test-'));
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  return { base, dir };
}
// A fake sandbox that records its options (and what the working copy held) and answers a scripted result.
function fakeSandbox(result) {
  const calls = [];
  const fn = async (opts) => {
    calls.push({ opts, entries: fs.readdirSync(opts.workingCopy) });
    if (result instanceof Error) throw result;
    return result;
  };
  fn.calls = calls;
  return fn;
}
const tried = (over) => check.tokenReadDenied({ host: TRY_HOST, home: HOME_DIR, env: {}, keychainHolds: () => false, ...over });
const failedWith = (output, code = 1) => ({ outcome: 'failed', code, output });
const PASSED = { outcome: 'passed', code: 0, output: '' };

test('AC12.1: the try tells denied, read and could-not-be-tried apart', async () => {
  const { base, dir } = tryDir();
  try {
    fs.writeFileSync(paths.identityFile(dir), '{}');
    assert.deepStrictEqual(await tried({ dir, sandbox: fakeSandbox(failedWith('head: x: Operation not permitted')) }), { denied: true, ran: true });
    assert.deepStrictEqual(await tried({ dir, sandbox: fakeSandbox(PASSED) }), { denied: false, ran: true });
    assert.deepStrictEqual(await tried({ dir, sandbox: fakeSandbox(failedWith('head: x: No such file or directory')) }), { denied: false, ran: false });
    assert.deepStrictEqual(await tried({ dir, sandbox: fakeSandbox(new Error('boom')) }), { denied: false, ran: false });
    // the keychain path: no identity file, the keychain holds the item, and it is in the login keychain
    fs.rmSync(paths.identityFile(dir));
    const holds = () => true;
    const denied44 = fakeSandbox(failedWith('', 44));
    assert.deepStrictEqual(await tried({ dir, keychainHolds: holds, sandbox: denied44 }), { denied: true, ran: true });
    const read0 = fakeSandbox(PASSED);
    assert.deepStrictEqual(await tried({ dir, keychainHolds: holds, sandbox: read0 }), { denied: false, ran: true });
    assert.deepStrictEqual(await tried({ dir, keychainHolds: holds, sandbox: fakeSandbox(failedWith('', 1)) }), { denied: false, ran: false });
    // the try names the login keychain: the bare form exits 44 everywhere and proves nothing
    for (const s of [denied44, read0]) assert.strictEqual(s.calls[0].opts.command, claim.keychainTryLine(HOME_DIR));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('AC12.2: with no token file on the hub path the try reads github-identity.json', async () => {
  const { base, dir } = tryDir();
  try {
    fs.writeFileSync(paths.identityFile(dir), '{}');
    const none = fakeSandbox(PASSED);
    await tried({ dir, slug: TRY_SLUG, sandbox: none });
    assert.ok(none.calls[0].opts.command.includes('github-identity.json'), none.calls[0].opts.command);
    const file = paths.tokenFile(dir, TRY_HOST, TRY_SLUG);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{}');
    const present = fakeSandbox(PASSED);
    await tried({ dir, slug: TRY_SLUG, sandbox: present });
    assert.ok(present.calls[0].opts.command.includes('widgets.json') && !present.calls[0].opts.command.includes('github-identity.json'), present.calls[0].opts.command);
    fs.rmSync(file);
    fs.symlinkSync(paths.identityFile(dir), file);
    const link = fakeSandbox(PASSED);
    await tried({ dir, slug: TRY_SLUG, sandbox: link });
    assert.ok(link.calls[0].opts.command.includes('github-identity.json'), link.calls[0].opts.command);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('AC14.1: the try\'s working copy is an empty temporary folder that is gone after it, and its env holds TEST_ENV\'s names and no other', async () => {
  const { base, dir } = tryDir();
  try {
    fs.writeFileSync(paths.identityFile(dir), '{}');
    const sandbox = fakeSandbox(PASSED);
    await tried({ dir, sandbox, env: { PATH: '/usr/bin', HOME: '/h', GH_TOKEN: 'x', SECRET_X: 'y' } });
    const { opts, entries } = sandbox.calls[0];
    assert.deepStrictEqual(entries, []);
    assert.ok(!fs.existsSync(path.dirname(opts.workingCopy)), 'the temporary folder is gone');
    assert.ok(Object.keys(opts.env).every((k) => TEST_ENV.includes(k)), Object.keys(opts.env).join());
    assert.deepStrictEqual(Object.keys(opts.env).sort(), ['HOME', 'PATH']);
    assert.strictEqual(opts.engineDir, dir);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('AC7.2: the made-up token never appears in the try\'s command or options', async () => {
  const { base, dir } = tryDir();
  try {
    fs.writeFileSync(paths.identityFile(dir), '{}');
    const file = paths.tokenFile(dir, TRY_HOST, TRY_SLUG);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ token: 'ghs_madeup123' }));
    const sandbox = fakeSandbox(PASSED);
    await tried({ dir, slug: TRY_SLUG, sandbox });
    assert.ok(!JSON.stringify(sandbox.calls[0].opts).includes('ghs_madeup123'));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('no identity file and no keychain item: no try is made', async () => {
  const { base, dir } = tryDir();
  try {
    const sandbox = fakeSandbox(PASSED);
    assert.strictEqual(await tried({ dir, sandbox, keychainHolds: () => false }), null);
    assert.strictEqual(sandbox.calls.length, 0);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a keychain that could not be asked is could-not-be-tried, not no identity', async () => {
  const { base, dir } = tryDir();
  try {
    const sandbox = fakeSandbox(PASSED);
    assert.deepStrictEqual(await tried({ dir, sandbox, keychainHolds: () => null }), { denied: false, ran: false });
    assert.strictEqual(sandbox.calls.length, 0);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a keychain item outside the login keychain is could-not-be-tried', async () => {
  const { base, dir } = tryDir();
  try {
    const sandbox = fakeSandbox(failedWith('', 44));
    const asked = [];
    const holds = (kc) => { asked.push(kc); return kc === undefined; };
    assert.deepStrictEqual(await tried({ dir, sandbox, keychainHolds: holds }), { denied: false, ran: false });
    assert.deepStrictEqual(asked, [undefined, claim.loginKeychain(HOME_DIR)]);
    assert.strictEqual(sandbox.calls.length, 0);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a throwing keychainHolds, or no home on the keychain path, is could-not-be-tried', async () => {
  const { base, dir } = tryDir();
  try {
    const sandbox = fakeSandbox(failedWith('', 44));
    assert.deepStrictEqual(await tried({ dir, sandbox, keychainHolds: () => { throw new Error('boom'); } }), { denied: false, ran: false });
    assert.deepStrictEqual(await tried({ dir, sandbox, keychainHolds: () => true, home: undefined }), { denied: false, ran: false });
    assert.strictEqual(sandbox.calls.length, 0);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a target path with a quote is passed as one quoted word', async () => {
  const { base, dir } = tryDir("it's here");
  try {
    fs.writeFileSync(paths.identityFile(dir), '{}');
    const sandbox = fakeSandbox(PASSED);
    await tried({ dir, sandbox });
    const target = paths.identityFile(dir);
    assert.strictEqual(sandbox.calls[0].opts.command, `/usr/bin/head -c 1 '${target.replace(/'/g, "'\\''")}' >/dev/null`);
    assert.ok(sandbox.calls[0].opts.command.includes("it'\\''s here/github-identity.json' >/dev/null"));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// ---- identityBlock (#6458): who the engine is in the repository, and what may stop it ----
const BYPASS = " Add the Dispatch app to the rule's bypass list, or leave engine: off on the repository's card.";
const NOT_PROVEN_HERE = 'not proven here: run one named item through to its merge (engine once #N) before the card says engine: on.';
const ADMIN_WORDS = 'its own: admin (a fixed token of a login with admin rights: the loop does not run under it)';
const ID = Object.freeze({
  reaches: 'reaches', permission: 'reads a commenter\'s permission', main: 'may merge to main', claims: 'may write the claims branch', token: 'a test command cannot read the token',
});
const rule = (type, rulesetId = 7, parameters = {}) => ({ type, parameters, ruleset_id: rulesetId });
// A GitHub scripted per path. `rules`: branch -> rule rows; `existing`: the branches on the remote (a branch read of another
// is a 404); `protectedBranches`: those of them that read protected; `bypass`: ruleset id -> current_user_can_bypass;
// `fail`: a path (no query) -> an HTTP status it is refused with, or an Error it throws. Every api call is recorded.
// `isPrivate`: what `repos/{slug}` answers to a `-q .private` read. A `fail` value may be `{ status, error }` to carry its own error text.
function idGithub({ visible = [TRY_SLUG], permission = 'write', rules = {}, existing = ['main', 'claims-registry'], protectedBranches = [], bypass = {}, fail = {}, login = 'engine-app[bot]', isPrivate = true } = {}) {
  const calls = [];
  const refuse = (status) => ({ stdout: null, failure: null, status, error: `gh: refused (HTTP ${status})` });
  const okJson = (v) => ({ stdout: JSON.stringify(v), failure: null, status: null });
  const okLines = (rows) => ({ stdout: rows.map((r) => `${JSON.stringify(r)}\n`).join(''), failure: null, status: null });
  const github = {
    login: () => login,
    defaultBranch: () => 'main',
    api: (args, call) => {
      calls.push(args);
      const p = String(args[0]).split('?')[0];
      if (fail[p] !== undefined) {
        if (fail[p] instanceof Error) throw fail[p];
        if (typeof fail[p] === 'object') return { stdout: null, failure: null, status: fail[p].status, error: fail[p].error };
        return refuse(fail[p]);
      }
      if (p === 'installation/repositories') return okLines(visible.map((full_name) => ({ full_name })));
      if (/^repos\/[^/]+\/[^/]+$/.test(p) && args.includes('.private')) return { stdout: `${isPrivate}\n`, failure: null, status: null };
      if (/^repos\/[^/]+\/[^/]+\/collaborators\/[^/]+\/permission$/.test(p)) {
        return permission === null ? okJson({ permission: null }) : okJson({ permission: permission === 'maintain' ? 'write' : permission, role_name: permission });
      }
      let m = /^repos\/[^/]+\/[^/]+\/rules\/branches\/(.+)$/.exec(p);
      if (m) return okLines(rules[decodeURIComponent(m[1])] || []);
      m = /^repos\/[^/]+\/[^/]+\/branches\/(.+)$/.exec(p);
      if (m) { const b = decodeURIComponent(m[1]); return existing.includes(b) ? okJson({ name: b, protected: protectedBranches.includes(b) }) : refuse(404); }
      m = /^repos\/[^/]+\/[^/]+\/git\/ref\/heads\/(.+)$/.exec(p);
      if (m) return existing.includes(decodeURIComponent(m[1])) ? okJson({ object: { sha: 'c'.repeat(40) } }) : refuse(404);
      m = /^repos\/[^/]+\/[^/]+\/rulesets\/(\d+)$/.exec(p);
      if (m) return bypass[m[1]] === undefined ? refuse(404) : okJson({ id: Number(m[1]), current_user_can_bypass: bypass[m[1]] });
      throw new Error(`unexpected ${args.join(' ')}`);
    },
  };
  return { github, calls };
}
const DENIED = () => fakeSandbox(failedWith('head: x: Operation not permitted', 44));
// The block over a scripted GitHub, on the hub path (an identity file in the engine's folder) or the keychain's.
async function blockOf(t, { source = 'hub', sandbox = DENIED(), ...gh } = {}) {
  const { base, dir } = tryDir();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  if (source === 'hub') fs.writeFileSync(paths.identityFile(dir), '{}');
  const g = idGithub(gh);
  const entries = await check.identityBlock({ github: g.github, slug: TRY_SLUG, dir, host: TRY_HOST, source, sandbox, keychainHolds: () => true, home: HOME_DIR, env: {} });
  return { entries, calls: g.calls, sandbox, of: (name) => entries.find((e) => e.name === name) };
}
const okRow = (name, text = '') => `  ${name.padEnd(38)}${text.padEnd(39)} ok`;
const HUB_HEAD = 'github: engine-app[bot] · token from the hub · good for 52 min';

test('AC1.1: with the hub and a token that sees only this repository, the block prints five ok lines under a github: line naming the token file\'s login and token from the hub', async (t) => {
  const { w, f } = hubFixture(t);
  writeHubToken(w);
  const r = await runCli(w, f, ['check']);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  const at = r.lines.findIndex((l) => l.startsWith('github: '));
  assert.deepStrictEqual(r.lines.slice(at, at + 6), [
    'github: example-app[bot] · token from the hub · good for 60 min',
    okRow(ID.reaches, `${SLUG} only`),
    okRow(ID.permission, 'its own: write'),
    okRow(ID.main, 'no rule refuses the engine'),
    okRow(ID.claims, 'no rule refuses the engine'),
    okRow(ID.token),
  ]);
  assert.strictEqual(r.lines[at + 6], `${SLUG}: 8 open single issues`, 'the backlog rows follow the block');
});

test('AC2.1: reaches fails when the token sees a second repository, naming both', async (t) => {
  const b = await blockOf(t, { visible: [TRY_SLUG, 'acme/gadgets'] });
  assert.strictEqual(b.of(ID.reaches).state, 'failed');
  assert.ok(b.of(ID.reaches).text.includes(TRY_SLUG) && b.of(ID.reaches).text.includes('acme/gadgets'), b.of(ID.reaches).text);
  const { lines, code } = check.blockLines(HUB_HEAD, b.entries);
  assert.ok(lines[1].startsWith(`  ${ID.reaches.padEnd(38)}FAILED: `), lines[1]);
  assert.strictEqual(code, 1);
});

test('AC3.1: the permission line shows and passes write, maintain, triage, read, none and admin', async (t) => {
  for (const permission of ['write', 'maintain', 'triage', 'read', 'none', 'admin']) {
    const b = await blockOf(t, { permission });
    assert.deepStrictEqual(b.of(ID.permission), { name: ID.permission, state: 'ok', text: `its own: ${permission}` }, permission);
  }
});

test('AC3.2: the permission line fails when the read returns null', async (t) => {
  const b = await blockOf(t, { permission: null });
  assert.deepStrictEqual(b.of(ID.permission), { name: ID.permission, state: 'unread', text: 'the read returned nothing' });
  const { lines, code } = check.blockLines(HUB_HEAD, b.entries);
  assert.ok(lines.includes(`  ${ID.permission.padEnd(38)}could not be read: the read returned nothing`), lines.join('\n'));
  assert.strictEqual(code, 1);
  // a read GitHub refuses carries GitHub's status, not "returned nothing"
  const refused = await blockOf(t, { fail: { [`repos/${TRY_SLUG}/collaborators/engine-app%5Bbot%5D/permission`]: 403 } });
  assert.deepStrictEqual(refused.of(ID.permission), { name: ID.permission, state: 'unread', text: 'GitHub answered HTTP 403' });
  assert.ok(check.blockLines(HUB_HEAD, refused.entries).lines.includes(`  ${ID.permission.padEnd(38)}could not be read: GitHub answered HTTP 403`));
});

test('an ok line whose text reaches the column keeps a space before ok', () => {
  const long = 'x'.repeat(39);
  const { lines } = check.blockLines(HUB_HEAD, [{ name: ID.permission, state: 'ok', text: ADMIN_WORDS }, { name: ID.main, state: 'ok', text: long }, { name: ID.token, state: 'ok', text: '' }]);
  assert.strictEqual(lines[1], `  ${ID.permission.padEnd(38)}${ADMIN_WORDS} ok`);
  assert.strictEqual(lines[2], `  ${ID.main.padEnd(38)}${long} ok`);
  assert.strictEqual(lines[3], `  ${ID.token.padEnd(38)}${' '.repeat(40)}ok`, 'a short text keeps the storyboard\'s column');
});

test('a no-approval pull_request rule on main that asks for code owner review or resolved threads is not proven and names it', async (t) => {
  const owners = await blockOf(t, { rules: { main: [rule('pull_request', 7, { required_approving_review_count: 0, require_code_owner_review: true })] } });
  assert.deepStrictEqual(owners.of(ID.main), { name: ID.main, state: 'not-proven', text: "main's pull_request rule requires code owner review, which this check does not judge" });
  const threads = await blockOf(t, { rules: { main: [rule('pull_request', 7, { required_approving_review_count: 0, required_review_thread_resolution: true })] } });
  assert.deepStrictEqual(threads.of(ID.main), { name: ID.main, state: 'not-proven', text: "main's pull_request rule requires every review thread resolved, which this check does not judge" });
  const plain = await blockOf(t, { rules: { main: [rule('pull_request', 7, { required_approving_review_count: 0, require_code_owner_review: false, required_review_thread_resolution: false })] } });
  assert.strictEqual(plain.of(ID.main).state, 'ok');
});

test('AC3.3: on the keychain path with admin the line carries the fixed-token words and passes', async (t) => {
  const b = await blockOf(t, { source: 'keychain', permission: 'admin' });
  assert.deepStrictEqual(b.of(ID.permission), { name: ID.permission, state: 'ok', text: ADMIN_WORDS });
  const { lines, code } = check.blockLines(claim.KEYCHAIN_TEXT.fixed('engine-app'), b.entries);
  assert.strictEqual(lines[0], 'github: engine-app · fixed token from the keychain');
  assert.strictEqual(lines[1], okRow(ID.permission, ADMIN_WORDS));
  assert.strictEqual(code, 0);
});

test('AC4.1: may merge to main fails for one required approval and for a push restriction, each ending with the bypass sentence', async (t) => {
  const approval = await blockOf(t, { rules: { main: [rule('deletion'), rule('pull_request', 7, { required_approving_review_count: 1 })] }, bypass: { 7: 'never' } });
  assert.deepStrictEqual(approval.of(ID.main), { name: ID.main, state: 'failed', text: `main requires 1 approval; the engine cannot approve its own pull request.${BYPASS}` });
  const two = await blockOf(t, { rules: { main: [rule('pull_request', 7, { required_approving_review_count: 2 })] }, bypass: { 7: 'never' } });
  assert.strictEqual(two.of(ID.main).text, `main requires 2 approvals; the engine cannot approve its own pull request.${BYPASS}`);
  const push = await blockOf(t, { rules: { main: [rule('update')] }, bypass: { 7: 'never' } });
  assert.deepStrictEqual(push.of(ID.main), { name: ID.main, state: 'failed', text: `only the accounts on the rule's bypass list may update main.${BYPASS}` });
  const { lines, code } = check.blockLines(HUB_HEAD, push.entries);
  assert.strictEqual(lines[3], `  ${ID.main.padEnd(38)}FAILED: only the accounts on the rule's bypass list may update main.${BYPASS}`);
  assert.strictEqual(code, 1);
});

test('AC4.2: with no rule may merge to main is ok', async (t) => {
  const b = await blockOf(t);
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'ok', text: 'no rule refuses the engine' });
  // the harmless rules, and a pull request that asks for no approval, refuse nothing either
  const harmless = ['deletion', 'non_fast_forward', 'required_linear_history', 'required_signatures', 'required_status_checks', 'creation'].map((type) => rule(type));
  const h = await blockOf(t, { rules: { main: [...harmless, rule('pull_request', 7, { required_approving_review_count: 0 })] } });
  assert.deepStrictEqual(h.of(ID.main), { name: ID.main, state: 'ok', text: 'no rule refuses the engine' });
  assert.ok(!h.calls.some((a) => String(a[0]).includes('/rulesets/')), 'no harmless rule\'s ruleset is read');
});

test('AC4.3: a protected branch with no readable rules is not proven, and the block ends with the not proven here line', async (t) => {
  const b = await blockOf(t, { protectedBranches: ['main'] });
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'not-proven', text: 'the branch is protected and its rules need administration to read' });
  const { lines, code } = check.blockLines(HUB_HEAD, b.entries);
  assert.strictEqual(lines[3], `  ${ID.main.padEnd(38)}not proven: the branch is protected and its rules need administration to read`);
  assert.strictEqual(lines[lines.length - 1], NOT_PROVEN_HERE);
  assert.strictEqual(lines.filter((l) => l === NOT_PROVEN_HERE).length, 1);
  assert.strictEqual(code, 0, 'not proven fails nothing');
  assert.ok(!check.blockLines(HUB_HEAD, (await blockOf(t)).entries).lines.includes(NOT_PROVEN_HERE), 'a block with nothing unproven says nothing of it');
});

test('AC5.1: may write the claims branch fails for a required pull request on claims-registry', async (t) => {
  const b = await blockOf(t, { rules: { 'claims-registry': [rule('pull_request', 9, { required_approving_review_count: 0 })] }, bypass: { 9: 'never' } });
  assert.deepStrictEqual(b.of(ID.claims), { name: ID.claims, state: 'failed', text: `claims-registry requires a pull request; the engine writes it directly.${BYPASS}` });
  assert.strictEqual(b.of(ID.main).state, 'ok', 'a rule of the claims branch is not one of main');
  const u = await blockOf(t, { rules: { 'claims-registry': [rule('update', 9)] }, bypass: { 9: 'never' } });
  assert.strictEqual(u.of(ID.claims).text, `only the accounts on the rule's bypass list may update claims-registry.${BYPASS}`);
  const s = await blockOf(t, { rules: { 'claims-registry': [rule('required_status_checks', 9)] }, bypass: { 9: 'never' } });
  assert.strictEqual(s.of(ID.claims).text, `claims-registry requires status checks before a write; the engine writes it directly.${BYPASS}`);
});

test('AC6.1: on the keychain path there is no reaches line and the last line tries the keychain item', async (t) => {
  const b = await blockOf(t, { source: 'keychain' });
  assert.deepStrictEqual(b.entries.map((e) => e.name), [ID.permission, ID.main, ID.claims, ID.token]);
  assert.ok(!b.calls.some((a) => String(a[0]).startsWith('installation/')), 'what the token sees is not asked');
  assert.strictEqual(b.sandbox.calls.length, 1);
  assert.strictEqual(b.sandbox.calls[0].opts.command, claim.keychainTryLine(HOME_DIR));
  assert.deepStrictEqual(b.of(ID.token), { name: ID.token, state: 'ok', text: '' });
  const hub = await blockOf(t);
  assert.deepStrictEqual(hub.entries.map((e) => e.name), [ID.reaches, ID.permission, ID.main, ID.claims, ID.token]);
});

test('AC7.1: the last line is ok when the sandbox denies and FAILED when the read succeeds', async (t) => {
  const denied = await blockOf(t);
  assert.strictEqual(denied.of(ID.token).state, 'ok');
  for (const source of ['hub', 'keychain']) {
    const read = await blockOf(t, { source, sandbox: fakeSandbox({ ...PASSED, output: 'ghs_madeup123' }) });
    assert.strictEqual(read.of(ID.token).state, 'failed', source);
    const { lines, code } = check.blockLines(HUB_HEAD, read.entries);
    const last = lines[lines.length - 1];
    assert.ok(last.startsWith(`  ${ID.token.padEnd(38)}FAILED: a test command read `), last);
    assert.ok(!lines.join('\n').includes('ghs_madeup123'), 'the command\'s output is never printed');
    assert.ok(!lines.join('\n').includes(`${path.sep}home`), 'no path is printed');
    assert.strictEqual(code, 1);
  }
  // a try that could not be made is its own words, and fails the block
  const could = await blockOf(t, { sandbox: fakeSandbox(new Error('boom')) });
  assert.strictEqual(could.of(ID.token).state, 'unread');
  const { lines, code } = check.blockLines(HUB_HEAD, could.entries);
  assert.strictEqual(lines[lines.length - 1], `  ${ID.token.padEnd(38)}could not be tried`);
  assert.strictEqual(code, 1);
});

test('AC8.1: every call the block makes is a read', async (t) => {
  const b = await blockOf(t, {
    rules: { main: [rule('pull_request', 7, { required_approving_review_count: 1 })], 'claims-registry': [rule('creation', 8), rule('update', 9)] },
    bypass: { 7: 'always', 9: 'always' }, protectedBranches: ['main'],
  });
  assert.ok(b.calls.length >= 8, `${b.calls.length} calls`);
  for (const args of b.calls) {
    for (const flag of ['--method', '-X', '-f', '-F']) assert.ok(!args.includes(flag), `${flag} in ${args.join(' ')}`);
    assert.ok(!args.some((a) => /^--method=|^-X./.test(String(a))), args.join(' '));
  }
});

test('AC16.1: an unknown rule type is not proven and names the type', async (t) => {
  const b = await blockOf(t, { rules: { main: [rule('deletion'), rule('merge_queue')] } });
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'not-proven', text: 'main holds a merge_queue rule, which this check does not know' });
  // a refusing rule the engine cannot bypass comes first
  const both = await blockOf(t, { rules: { main: [rule('merge_queue'), rule('update', 7)] }, bypass: { 7: 'never' } });
  assert.strictEqual(both.of(ID.main).state, 'failed');
  // and an unknown rule before a protected branch's line
  const prot = await blockOf(t, { rules: { main: [rule('merge_queue')] }, protectedBranches: ['main'] });
  assert.strictEqual(prot.of(ID.main).text, 'main holds a merge_queue rule, which this check does not know');
});

test('AC16.2: a rules read GitHub refuses is could not be read with the status, and the block\'s code is 1', async (t) => {
  const b = await blockOf(t, { fail: { [`repos/${TRY_SLUG}/rules/branches/main`]: 403 } });
  assert.strictEqual(b.of(ID.main).state, 'unread');
  assert.match(b.of(ID.main).text, /\b403\b/);
  const { lines, code } = check.blockLines(HUB_HEAD, b.entries);
  assert.ok(lines[3].startsWith(`  ${ID.main.padEnd(38)}could not be read: `) && /\b403\b/.test(lines[3]), lines[3]);
  assert.strictEqual(code, 1);
  // a credential GitHub refuses is a line that could not be read too: it never escapes the block
  const cred = await blockOf(t, { fail: { 'installation/repositories': new claim.NoCredentialError(null, { text: 'GitHub refused the token for acme/widgets at 10:00 (401).' }) } });
  assert.strictEqual(cred.of(ID.reaches).state, 'unread');
  assert.strictEqual(cred.of(ID.permission).state, 'ok', 'the next line is still read');
});

// The live answer's shape (2026-12-05): the exec's `exited with 1` prefix, gh's line, then the JSON body.
const PLAN = { status: 403, error: 'exited with 1 gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)\n{"message":"Upgrade to GitHub Pro or make this repository public to enable this feature.","documentation_url":"https://docs.github.com/rest/repos/rules#get-rules-for-a-branch","status":"403"}' };
const PLAN_WORDS = 'the plan allows no rulesets on this repository';
const PROTECTED_WORDS_TEST = 'the branch is protected and its rules need administration to read';
const planFail = () => ({ [`repos/${TRY_SLUG}/rules/branches/main`]: PLAN, [`repos/${TRY_SLUG}/rules/branches/claims-registry`]: PLAN });

test('#6619 AC1.1: the plan 403 on a private repository makes both may lines ok with the plan wording, and the block code 0', async (t) => {
  const b = await blockOf(t, { fail: planFail() });
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'ok', text: PLAN_WORDS });
  assert.deepStrictEqual(b.of(ID.claims), { name: ID.claims, state: 'ok', text: PLAN_WORDS });
  const { lines, code } = check.blockLines(HUB_HEAD, b.entries);
  assert.ok(lines.includes(okRow(ID.main, PLAN_WORDS)), lines.join('\n'));
  assert.strictEqual(code, 0);
});

test('#6619 AC2.1: a 403 with any other message stays could not be read: GitHub answered HTTP 403, code 1', async (t) => {
  const b = await blockOf(t, { fail: { [`repos/${TRY_SLUG}/rules/branches/main`]: 403 } });
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'unread', text: 'GitHub answered HTTP 403' });
  const { lines, code } = check.blockLines(HUB_HEAD, b.entries);
  assert.ok(lines.includes(`  ${ID.main.padEnd(38)}could not be read: GitHub answered HTTP 403`), lines.join('\n'));
  assert.strictEqual(code, 1);
});

test('#6619 AC3.1: the plan 403 on a public repository is still a fault', async (t) => {
  const b = await blockOf(t, { isPrivate: false, fail: planFail() });
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'unread', text: 'GitHub answered HTTP 403' });
  assert.strictEqual(check.blockLines(HUB_HEAD, b.entries).code, 1);
});

test('#6619 the plan 403 with a visibility read that fails is could not be read with that read\'s status', async (t) => {
  const b = await blockOf(t, { fail: { ...planFail(), [`repos/${TRY_SLUG}`]: 502 } });
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'unread', text: 'GitHub answered HTTP 502' });
});

test('#6619 the plan 403 on a branch that reads protected is not proven', async (t) => {
  const b = await blockOf(t, { fail: planFail(), protectedBranches: ['main'] });
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'not-proven', text: PROTECTED_WORDS_TEST });
});

test('a 404 branch read for claims-registry judges the rules alone', async (t) => {
  const none = await blockOf(t, { existing: ['main'] });
  assert.deepStrictEqual(none.of(ID.claims), { name: ID.claims, state: 'ok', text: 'no rule refuses the engine' });
  const created = await blockOf(t, { existing: ['main'], rules: { 'claims-registry': [rule('creation', 8)] }, bypass: { 8: 'never' } });
  assert.deepStrictEqual(created.of(ID.claims), { name: ID.claims, state: 'failed', text: `claims-registry may not be created, and the engine creates it when it is missing.${BYPASS}` });
  const exists = await blockOf(t, { rules: { 'claims-registry': [rule('creation', 8), rule('deletion', 8), rule('non_fast_forward', 8)] } });
  assert.deepStrictEqual(exists.of(ID.claims), { name: ID.claims, state: 'ok', text: 'no rule refuses the engine' });
});

test('a refusing rule whose ruleset the token can always bypass is ok; pull_requests_only is ok on main and FAILED on the claims branch; never is FAILED', async (t) => {
  const rules = { main: [rule('update', 7)], 'claims-registry': [rule('update', 7)] };
  const always = await blockOf(t, { rules, bypass: { 7: 'always' } });
  assert.strictEqual(always.of(ID.main).state, 'ok');
  assert.strictEqual(always.of(ID.claims).state, 'ok');
  const prOnly = await blockOf(t, { rules, bypass: { 7: 'pull_requests_only' } });
  assert.strictEqual(prOnly.of(ID.main).state, 'ok');
  assert.strictEqual(prOnly.of(ID.claims).state, 'failed');
  for (const value of ['never', 'sometimes', null]) {
    const b = await blockOf(t, { rules, bypass: { 7: value } });
    assert.strictEqual(b.of(ID.main).state, 'failed', String(value));
    assert.strictEqual(b.of(ID.claims).state, 'failed', String(value));
  }
});

test('a protected branch whose readable rules are all harmless is not proven', async (t) => {
  const b = await blockOf(t, { rules: { main: [rule('deletion'), rule('non_fast_forward')] }, protectedBranches: ['main'] });
  assert.deepStrictEqual(b.of(ID.main), { name: ID.main, state: 'not-proven', text: 'the branch is protected and its rules need administration to read' });
  const bypassed = await blockOf(t, { rules: { main: [rule('update', 7)] }, bypass: { 7: 'always' }, protectedBranches: ['main'] });
  assert.strictEqual(bypassed.of(ID.main).state, 'not-proven');
});

test('a ruleset read that fails makes the line could not be read', async (t) => {
  const b = await blockOf(t, { rules: { main: [rule('update', 7)] }, fail: { [`repos/${TRY_SLUG}/rulesets/7`]: 502 } });
  assert.strictEqual(b.of(ID.main).state, 'unread');
  assert.match(b.of(ID.main).text, /\b502\b/);
});

test('reaches compares the repository name without letter case', async (t) => {
  const b = await blockOf(t, { visible: ['Acme/Widgets'] });
  assert.deepStrictEqual(b.of(ID.reaches), { name: ID.reaches, state: 'ok', text: `${TRY_SLUG} only` });
  const none = await blockOf(t, { visible: [] });
  assert.strictEqual(none.of(ID.reaches).state, 'failed');
});
