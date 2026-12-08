'use strict';
// The measured period's state and its three files (#6395).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const period = require(path.join(LIB, 'engine', 'period'));
const report = require(path.join(LIB, 'engine', 'report'));
const { loadProcess, parseProjectCard } = require(path.join(LIB, 'engine', 'shapes'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-period-')); dirs.push(d); return d; };
const proc = loadProcess();
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const DAY = report.DAY_MS;
const iso = (ms) => new Date(ms).toISOString();

let n = 0;
const KIND_FIELDS = {
  planned: { process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop' },
  held: { station: 'merge', text: 'held' },
  decided: { station: 'merge', decision: 'merge', by: 'maintainer' },
  stopped: {},
  finished: { station: 'merge', step: 'land', try: 1, outcome: 'passed' },
};
const ev = (kind, fields = {}) => ({
  v: 2, key: `k${++n}`, at: iso(T0), repo: 'o/r', item: 1, order: null, account: 'a1', kind, ...KIND_FIELDS[kind], ...fields,
});
const text = (list) => list.map((e) => JSON.stringify(e)).join('\n') + '\n';
const read = (list) => report.readEvents(text(list), { process: proc }).events;
const planned = (item, ms, mode = 'loop') => ev('planned', { item, mode, at: iso(T0 + ms) });
const land = (item, ms) => ev('finished', { item, at: iso(T0 + ms) });
const EMPTY = { v: 1, answers: [], phase: 0 };

test('periodState: zero loop items — the period never ends', () => {
  const s = period.periodState([], EMPTY, T0 + 400 * DAY);
  assert.strictEqual(s.period, null);
  assert.strictEqual(s.ended, false);
  assert.strictEqual(s.since, null);
  assert.deepStrictEqual(s.inPeriod, []);
  assert.deepStrictEqual(s.inFlight, []);
});

test('periodState: twenty items and four weeks fire together — one end', () => {
  const list = [];
  for (let i = 1; i <= 19; i++) list.push(planned(i, (i - 1) * DAY), land(i, (i - 1) * DAY + MIN));
  list.push(planned(20, 28 * DAY), land(20, 28 * DAY + MIN));
  const s = period.periodState(read(list), EMPTY, T0 + 28 * DAY);
  assert.strictEqual(s.ended, true);
  assert.strictEqual(s.period.end, iso(T0 + 28 * DAY));
  const merged = period.mergedInPeriod(s);
  const keys = merged.map((m) => `${m.repo}#${m.item}`);
  assert.strictEqual(new Set(keys).size, keys.length, 'each item once');
  assert.deepStrictEqual(keys, s.inPeriod.map((f) => f.key));
});

test('periodState: 19 loop items on day 27 — not ended', () => {
  const list = [];
  for (let i = 1; i <= 19; i++) list.push(planned(i, i * 60 * MIN));
  const s = period.periodState(read(list), EMPTY, T0 + 27 * DAY);
  assert.strictEqual(s.inPeriod.length, 19);
  assert.strictEqual(s.ended, false);
});

test('periodState: named items never count toward the twenty', () => {
  const list = [];
  for (let i = 1; i <= 19; i++) list.push(planned(i, i * MIN));
  for (let i = 100; i < 105; i++) list.push(planned(i, i * MIN, 'named'));
  const s = period.periodState(read(list), EMPTY, T0 + DAY);
  assert.strictEqual(s.inPeriod.length, 19);
  assert.strictEqual(s.ended, false);
});

test('periodState: an in-flight item is listed; a held one is not', () => {
  const list = [
    planned(1, 0), planned(2, MIN), planned(3, 2 * MIN), planned(4, 3 * MIN), planned(5, 4 * MIN), planned(6, 5 * MIN),
    ev('held', { item: 2, at: iso(T0 + 10 * MIN) }),
    land(3, 11 * MIN),
    ev('stopped', { item: 4, at: iso(T0 + 12 * MIN) }),
    ev('decided', { item: 5, decision: 'take-out', at: iso(T0 + 13 * MIN) }),
    ev('held', { item: 6, at: iso(T0 + 14 * MIN) }),
    ev('decided', { item: 6, at: iso(T0 + 15 * MIN) }),
  ];
  const s = period.periodState(read(list), EMPTY, T0 + DAY);
  assert.deepStrictEqual(s.inFlight, ['o/r#1', 'o/r#6']);
});

test('periodState: another answer starts a new period at the next loop item after it', () => {
  const list = [];
  for (let i = 1; i <= 20; i++) list.push(planned(i, i * MIN), land(i, i * MIN + 30000));
  const answerAt = T0 + DAY;
  for (let i = 21; i <= 23; i++) list.push(planned(i, DAY + i * MIN));
  const doc = { v: 1, phase: 0, answers: [
    { answer: 'another', at: iso(answerAt - 60 * MIN), carriedOut: true, change: '#1' },
    { answer: 'another', at: iso(answerAt), carriedOut: true, change: '#2' },
  ] };
  const s = period.periodState(read(list), doc, answerAt + 60 * MIN);
  assert.strictEqual(s.since, iso(answerAt));
  assert.strictEqual(s.period.start, iso(T0 + DAY + 21 * MIN));
  assert.deepStrictEqual(s.inPeriod.map((f) => f.number), [21, 22, 23]);
  assert.strictEqual(s.ended, false);
  const before = period.periodState(read(list), EMPTY, answerAt + 60 * MIN);
  assert.strictEqual(before.ended, true, 'without the answer the first twenty end the period');
});

test('mergedInPeriod: merge order, not taken order, first twenty', () => {
  const list = [];
  const landOrder = [7, 3, 22, 15, 1, 20, 9, 12, 2, 18, 5, 21, 11, 4, 16, 8, 19, 13, 6, 17, 10, 14];
  for (let i = 1; i <= 22; i++) list.push(planned(i, i * MIN));
  landOrder.forEach((item, k) => list.push(land(item, 60 * MIN + k * MIN)));
  const s = period.periodState(read(list), EMPTY, T0 + DAY);
  const merged = period.mergedInPeriod(s);
  assert.strictEqual(merged.length, report.PERIOD_ITEMS);
  assert.deepStrictEqual(merged.map((m) => m.item), landOrder.filter((x) => x <= 20));
  const times = merged.map((m) => Date.parse(m.landAt));
  assert.deepStrictEqual(times, [...times].sort((a, b) => a - b));
  for (const m of merged) assert.strictEqual(m.repo, 'o/r');
});

const verdict = (item, over = {}) => ({
  repo: 'o/r', item, pr: item + 100, wouldSendToHuman: true, reason: 'touches a guarded file', at: iso(T0), ...over,
});

test('appendVerdicts: appends, never overwrites', () => {
  const dir = tmp();
  assert.strictEqual(period.readVerdicts(dir), null);
  period.appendVerdicts(dir, [verdict(1)]);
  const first = JSON.stringify(period.readVerdicts(dir).entries[0]);
  period.appendVerdicts(dir, [verdict(2, { wouldSendToHuman: null, pr: null })]);
  const doc = period.readVerdicts(dir);
  assert.strictEqual(doc.v, 1);
  assert.deepStrictEqual(doc.entries.map((e) => e.item), [1, 2]);
  assert.strictEqual(JSON.stringify(doc.entries[0]), first);
  assert.throws(() => period.appendVerdicts(dir, [verdict(3, { wouldSendToHuman: 'yes' })]), /not valid/);
  assert.deepStrictEqual(period.readVerdicts(dir).entries.map((e) => e.item), [1, 2], 'a refused append writes nothing');
});

test('validatePeriod: refuses an unknown answer, a phase outside 0..2, a non-boolean carriedOut', () => {
  assert.deepStrictEqual(period.validatePeriod(EMPTY), { ok: true, errors: [] });
  const good = { answer: 'keep', at: iso(T0), carriedOut: false };
  assert.strictEqual(period.validatePeriod({ ...EMPTY, answers: [good], phase: 2, phase2Record: 7,
    phase1: { record: 6, pr: 9, url: 'https://github.com/o/r/pull/9', mergeCommit: null, release: null, sessionAt: null } }).ok, true);
  assert.strictEqual(period.validatePeriod({ ...EMPTY, phase1: null }).ok, true);
  const bad = period.validatePeriod({ v: 1, phase: 3, answers: [{ ...good, answer: 'maybe' }, { ...good, carriedOut: 'yes' }] });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.errors.length, 3, bad.errors.join(' | '));
  assert.ok(bad.errors.some((e) => /answers\[0\]\.answer/.test(e)));
  assert.ok(bad.errors.some((e) => /answers\[1\]\.carriedOut/.test(e)));
  assert.ok(bad.errors.some((e) => /phase/.test(e)));
  for (const p1 of [{ pr: 'x', url: 'u' }, { pr: 9, url: 'u', mergeCommit: 5 }]) {
    assert.strictEqual(period.validatePeriod({ ...EMPTY, phase1: p1 }).ok, false, JSON.stringify(p1));
  }
});

test('validateVerdicts: wouldSendToHuman must be boolean or null; pr a number or null', () => {
  const ok = { v: 1, entries: [verdict(1), verdict(2, { pr: null, wouldSendToHuman: null }), verdict(3, { wouldSendToHuman: false })] };
  assert.deepStrictEqual(period.validateVerdicts(ok), { ok: true, errors: [] });
  const bad = period.validateVerdicts({ v: 1, entries: [verdict(1, { wouldSendToHuman: 'yes' }), verdict(2, { pr: '5' })] });
  assert.strictEqual(bad.errors.length, 2, bad.errors.join(' | '));
  assert.ok(/entries\[0\]\.wouldSendToHuman/.test(bad.errors[0]));
  assert.ok(/entries\[1\]\.pr/.test(bad.errors[1]));
});

test('comparison: written, read back, and validated', () => {
  const dir = tmp();
  assert.strictEqual(period.readComparison(dir), null);
  const doc = { v: 1, at: iso(T0), repositories: [{ repo: 'o/r', driverAdmits: [1, 2], engineWouldNotTake: [2] }] };
  period.writeComparison(dir, doc);
  assert.deepStrictEqual(period.readComparison(dir), doc);
  assert.throws(() => period.writeComparison(dir, { ...doc, repositories: [{ repo: 'o/r', driverAdmits: ['1'], engineWouldNotTake: [] }] }), /not valid/);
  assert.strictEqual(period.validateComparison({ v: 1, at: 'yesterday', repositories: [] }).ok, false);
});

test('readPeriod: missing file gives the empty doc; a link is refused', () => {
  const dir = tmp();
  assert.deepStrictEqual(period.readPeriod(dir), EMPTY);
  const doc = { v: 1, phase: 1, answers: [{ answer: 'keep', at: iso(T0), carriedOut: true }] };
  period.writePeriod(dir, doc);
  assert.deepStrictEqual(period.readPeriod(dir), doc);
  assert.throws(() => period.writePeriod(dir, { ...doc, phase: 5 }), /period\.json is not valid/);
  fs.writeFileSync(path.join(dir, period.PERIOD_FILE), '{"v":1,"answers":[],"phase":9}');
  assert.throws(() => period.readPeriod(dir), /period\.json is not valid: /);
  const linked = tmp();
  fs.symlinkSync(path.join(dir, period.PERIOD_FILE), path.join(linked, period.PERIOD_FILE));
  assert.throws(() => period.readPeriod(linked), (err) => err.code === 'ENGINE_FILE_IS_LINK');
});

test('report.itemFacts without since is unchanged', () => {
  const list = [planned(1, 0), planned(2, MIN, 'named'), planned(3, 2 * MIN), planned(4, 3 * MIN), land(3, 4 * MIN)];
  const events = read(list);
  const plain = report.itemFacts(events);
  const empty = report.itemFacts(events, {});
  assert.deepStrictEqual(empty.loop.map((f) => f.key), plain.loop.map((f) => f.key));
  assert.deepStrictEqual(empty.period, plain.period);
  assert.deepStrictEqual(plain.loop.map((f) => f.number), [1, 3, 4]);
  const since = report.itemFacts(events, { since: iso(T0 + 2 * MIN) });
  assert.deepStrictEqual(since.loop.map((f) => f.number), [3, 4]);
  assert.deepStrictEqual(since.named.map((f) => f.number), [2], 'named items keep their meaning');
  assert.strictEqual(since.items.size, plain.items.size);
  assert.strictEqual(since.period.start, iso(T0 + 2 * MIN));
});

// ---- the answers (Task 7) ----

const paths = require(path.join(LIB, 'engine', 'paths'));
const oldCheck = require(path.join(LIB, 'engine', 'old-check'));
const { CARD_PATH, POLICY_PATH } = require(path.join(LIB, 'engine', 'admit'));
const { readText } = require('../../helpers/read-skill');
const { stripComments } = require('../../helpers/strip-comments');

const PLUGIN = path.join(ROOT, 'plugin');
const DRIVE = 'plugin/bin/drive.js';
const SMALL = ['ready', 'size:low', 'auto:build', 'type:feature', 'risk:low'];
const CARD_ON = readText(path.join(ROOT, 'plugin', 'engine', 'examples', 'project-card.yml')).replace(/^engine: \w+/m, 'engine: on');
const CARD_OFF = CARD_ON.replace(/^engine: on/m, 'engine: off');
const POLICY = 'express-driver: on\n# express-driver-runner: parked\nexpress-driver-runner: session\nproject-maturity: established\n';
const NOW = T0 + DAY;
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

// A GitHub of repositories, branches, files, issues, pull requests and releases, answering the calls the answers make.
// Every call is kept; `writes()` is the non-GET ones. The default branch is `trunk`, so a literal `main` would miss.
function hub(spec) {
  const calls = [];
  const s = { nextIssue: 500, nextPull: 900, repos: {} };
  for (const [slug, r] of Object.entries(spec)) {
    s.repos[slug] = { branches: { trunk: { ...(r.files || {}) } }, singles: (r.singles || []).map((i) => ({ ...i })), issues: (r.issues || []).map((i) => ({ state: 'open', ...i })), pulls: (r.pulls || []).map((p) => ({ ...p })), failOpen: r.failOpen === true, releases: r.releases || [], contains: r.contains || {} };
  }
  const ok = (v) => ({ stdout: typeof v === 'string' ? v : JSON.stringify(v), failure: null, status: null });
  const status = (n) => ({ stdout: '', failure: null, status: n, error: `HTTP ${n}` });
  const field = (args, name) => { const a = args.find((x) => typeof x === 'string' && x.startsWith(`${name}=`)); return a === undefined ? undefined : a.slice(name.length + 1); };
  const pullJson = (slug, p) => ({ number: p.number, state: p.state, merged: p.merged, merge_commit_sha: p.mergeCommit || null, merged_at: p.merged ? '2026-12-01T00:00:00Z' : null, html_url: `https://github.com/${slug}/pull/${p.number}`, head: { sha: `sha-${p.head}` }, base: { ref: p.base } });
  const api = (args, call) => {
    const m = args.indexOf('--method');
    const method = m >= 0 ? args[m + 1] : 'GET';
    const p = args.find((a) => typeof a === 'string' && (a.startsWith('repos/') || a === 'user' || a === 'graphql'));
    calls.push({ method, path: p, args });
    if (p === 'user') return ok({ login: 'engine-bot' });
    if (p === 'graphql') {
      const r = s.repos[`${field(args, 'owner')}/${field(args, 'name')}`];
      if (field(args, 'query').includes('timelineItems')) { // every grant label an issue carries was put on by an admin
        const repository = {};
        for (const m of field(args, 'query').matchAll(/\bi(\d+): ?issue\(number: ?(\d+)\)/g)) {
          const issue = r.singles.find((i) => i.number === Number(m[2]));
          const nodes = ['auto:build', 'auto:merge'].filter((l) => issue && issue.labels.includes(l)).map((name) => ({ __typename: 'LabeledEvent', createdAt: '2026-11-01T09:00:00Z', actor: { __typename: 'User', login: 'maintainer' }, label: { name } }));
          repository[`i${m[1]}`] = { timelineItems: { nodes, pageInfo: { hasPreviousPage: false } } };
        }
        return ok({ data: { repository } });
      }
      const nodes = (r ? r.singles : []).map((i) => ({ number: i.number, title: `Thing ${i.number}`, labels: { nodes: i.labels.map((name) => ({ name })) }, parent: null, subIssues: { totalCount: 0 } }));
      return ok({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } });
    }
    const [, slug, rest] = /^repos\/([^/]+\/[^/]+)\/?(.*)$/.exec(p);
    const r = s.repos[slug];
    if (!r) return status(404);
    const [route, query = ''] = rest.split('?');
    const q = new URLSearchParams(query);
    let x;
    if (route === 'pulls' && method === 'GET') {
      const branch = q.get('head').split(':')[1];
      const want = q.get('state') || 'open';
      return ok(r.pulls.filter((pr) => pr.state === want && pr.head === branch).map((pr) => pullJson(slug, pr)));
    }
    if (route === 'pulls' && method === 'POST') {
      if (r.failOpen) return status(422);
      const pr = { number: s.nextPull++, state: 'open', merged: false, head: field(args, 'head'), base: field(args, 'base'), title: field(args, 'title'), body: field(args, 'body') };
      r.pulls.push(pr);
      return ok(pullJson(slug, pr));
    }
    if ((x = /^pulls\/(\d+)$/.exec(route))) {
      const pr = r.pulls.find((y) => y.number === Number(x[1]));
      if (!pr) return status(404);
      if (method === 'PATCH') pr.state = field(args, 'state');
      return ok(pullJson(slug, pr));
    }
    if ((x = /^git\/ref\/heads\/(.+)$/.exec(route))) return r.branches[decodeURIComponent(x[1])] ? ok({ object: { sha: `sha-${x[1]}` } }) : status(404);
    if (route === 'git/refs' && method === 'POST') {
      const name = field(args, 'ref').replace('refs/heads/', '');
      if (r.branches[name]) return status(422);
      r.branches[name] = { ...r.branches.trunk };
      return ok({});
    }
    if ((x = /^git\/refs\/heads\/(.+)$/.exec(route)) && method === 'DELETE') { delete r.branches[decodeURIComponent(x[1])]; return ok(''); }
    if ((x = /^contents\/(.+)$/.exec(route))) {
      const file = decodeURIComponent(x[1]);
      if (method === 'PUT') { r.branches[field(args, 'branch')][file] = Buffer.from(field(args, 'content'), 'base64').toString('utf8'); return ok({}); }
      const body = (r.branches[q.get('ref')] || {})[file];
      return body === undefined ? status(404) : ok({ sha: `blob-${body.length}`, content: b64(body) });
    }
    if (route === 'issues' && method === 'GET') {
      if (q.get('state') !== 'open') return ok('');
      return ok(r.issues.filter((i) => i.state === 'open' && i.creator === q.get('creator')).map((i) => JSON.stringify({ number: i.number, body: i.body })).join('\n'));
    }
    if (route === 'issues' && method === 'POST') {
      const labels = args.filter((a) => typeof a === 'string' && a.startsWith('labels[]=')).map((a) => a.slice('labels[]='.length));
      const i = { number: s.nextIssue++, title: field(args, 'title'), body: field(args, 'body'), labels, creator: 'engine-bot', state: 'open' };
      r.issues.push(i);
      return ok({ number: i.number });
    }
    if ((x = /^issues\/(\d+)$/.exec(route)) && method === 'PATCH') {
      const i = r.issues.find((y) => y.number === Number(x[1]));
      Object.assign(i, { state: field(args, 'state'), stateReason: field(args, 'state_reason') });
      return ok({});
    }
    if (route === 'collaborators/maintainer/permission') return ok({ permission: 'admin', role_name: 'admin' });
    if (route === 'releases') return ok(r.releases);
    if ((x = /^compare\/([^.]+)\.\.\.(.+)$/.exec(route))) return ok({ status: r.contains[decodeURIComponent(x[2])] ? 'ahead' : 'behind' });
    throw new Error(`unexpected ${method} ${p}`);
  };
  const github = {
    host: 'github.com', api, isEngine: (login) => login === 'engine-bot', engineMatcher: () => (login) => login === 'engine-bot',
    defaultBranch: () => 'trunk',
    fileAtMain: (slug, file) => { const r = s.repos[slug]; const body = r && r.branches.trunk[file]; return body === undefined ? null : { text: body, sha7: 'abcdef0' }; },
    issue: () => { throw new Error('an issue body was read'); },
    token: () => 'token',
  };
  return { github, calls, s, writes: () => calls.filter((c) => c.method !== 'GET') };
}

const DRIVER_REPO = { files: { [DRIVE]: '// the driver\n', [POLICY_PATH]: POLICY, [CARD_PATH]: CARD_ON }, singles: [{ number: 10, labels: SMALL }] };

// An engine folder whose period has ended: twenty loop items merged, the old check's verdicts written unless `verdicts` is false.
function endedDir({ verdicts = true, repos = ['o/r'], items = 20 } = {}) {
  const dir = tmp();
  const list = [];
  for (let i = 1; i <= items; i++) list.push(planned(i, i * MIN), land(i, i * MIN + 30000));
  fs.writeFileSync(path.join(dir, 'events.jsonl'), text(list));
  if (verdicts) period.appendVerdicts(dir, [verdict(1)]);
  for (const r of repos) paths.addRepository(dir, r);
  return dir;
}

const answer = async (dir, h, a, change) => {
  const out = [];
  const code = await period.recordAnswer({ answer: a, change, dir, github: h.github, now: new Date(NOW), out: (l) => out.push(l) });
  return { code, out };
};
const periodText = (dir) => { try { return readText(path.join(dir, period.PERIOD_FILE)); } catch { return null; } };

// The source scan of AC2.1: across the plugin's `.js` files (comments stripped) the name appears only in period.js, as its
// declaration, its one call and its export, and that call sits in recordAnswer's keep branch. Throws on any other shape.
const NAME = 'delete' + 'Driver';
function assertOnlyKeepCall(sources) {
  for (const [rel, raw] of sources) {
    const code = stripComments(raw);
    const hits = [...code.matchAll(new RegExp(`\\b${NAME}\\b`, 'g'))].map((m) => m.index);
    if (rel !== 'plugin/bin/lib/engine/period.js') { assert.strictEqual(hits.length, 0, `${rel} names ${NAME}`); continue; }
    const decl = code.indexOf(`async function ${NAME}(`) + 'async function '.length;
    const exp = code.lastIndexOf('module.exports');
    const calls = hits.filter((i) => i !== decl && i < exp);
    assert.strictEqual(calls.length, 1, `${rel}: ${calls.length} calls of ${NAME}`);
    assert.strictEqual(code.slice(calls[0], calls[0] + NAME.length + 1), `${NAME}(`, 'the one use is a call');
    const start = code.indexOf('async function recordAnswer(');
    const end = code.indexOf('\n}\n', start);
    // the keep branch is recordAnswer's last `if (answer === 'keep') {`, found whatever the spacing
    const branches = [...code.matchAll(/if\s*\(\s*answer\s*===\s*'keep'\s*\)\s*\{/g)].map((m) => m.index).filter((i) => i > start && i < end);
    const keep = branches.length ? branches[branches.length - 1] : -1;
    let close = -1;
    if (keep >= 0) {
      // the branch's own closing brace (template `${…}` braces balance, so counting is enough here)
      for (let i = code.indexOf('{', keep), depth = 0; i < code.length; i++) {
        if (code[i] === '{') depth++;
        else if (code[i] === '}' && --depth === 0) { close = i; break; }
      }
    }
    assert.ok(start >= 0 && keep > start && calls[0] > keep && calls[0] < close && close < end, `the call of ${NAME} is outside recordAnswer's keep branch`);
  }
}

function pluginSources() {
  const out = [];
  const walk = (abs) => {
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const p = path.join(abs, ent.name);
      if (ent.isDirectory() && ent.name !== 'node_modules') walk(p);
      else if (ent.isFile() && ent.name.endsWith('.js')) out.push([path.relative(ROOT, p).split(path.sep).join('/'), readText(p)]);
    }
  };
  walk(PLUGIN);
  return out;
}

test('AC2.1: no deletion function is reachable without the answer', async () => {
  // (a) the source scan, and its go-red controls: a second call in period.js, or a call anywhere else, makes it throw
  const sources = pluginSources();
  assert.ok(sources.some(([rel]) => rel === 'plugin/bin/lib/engine/period.js'));
  assertOnlyKeepCall(sources);
  const planted = sources.map(([rel, t]) => [rel, rel === 'plugin/bin/lib/engine/period.js' ? t.replace('async function periodStatus(', `function extra() { return ${NAME}({}); }\nasync function periodStatus(`) : t]);
  assert.throws(() => assertOnlyKeepCall(planted), new RegExp(`2 calls of ${NAME}`));
  // the one call moved out of the keep branch into the stop part of recordAnswer
  const moved = sources.map(([rel, t]) => [rel, rel === 'plugin/bin/lib/engine/period.js'
    ? t.replace(`return ${NAME}({ dir, github, now, out, doc: readPeriod(dir) });`, 'return 0;').replace('  if (prs.length === 0) out(', `  ${NAME}({});\n  if (prs.length === 0) out(`) : t]);
  assert.notDeepStrictEqual(moved, sources, 'the move control changed the text');
  assert.throws(() => assertOnlyKeepCall(moved), /outside recordAnswer's keep branch/);
  // a reformatted keep branch is still found
  const spaced = sources.map(([rel, t]) => [rel, rel === 'plugin/bin/lib/engine/period.js' ? t.replace("if (answer === 'keep') {\n    // from phase 1 on", "if(answer==='keep'){\n    // from phase 1 on") : t]);
  assert.notDeepStrictEqual(spaced, sources);
  assertOnlyKeepCall(spaced);
  const elsewhere = [...sources, ['plugin/bin/lib/engine/other.js', `require('./period').${NAME}({});\n`]];
  assert.throws(() => assertOnlyKeepCall(elsewhere), /other\.js names/);

  // (b) every other entry point, over an ended period with verdicts: no write names the settings file, the driver or phase 2
  const named = (c) => c.args.some((a) => typeof a === 'string' && (a.includes(POLICY_PATH) || a.includes('drive.js') || a.includes('phase 2') || a.includes('keep, phase')));
  const runs = [
    async (dir, h) => answer(dir, h, 'another', '#12'),
    async (dir, h) => answer(dir, h, 'stop'),
    async (dir, h) => period.periodStatus({ dir, github: h.github, now: new Date(NOW), out: () => {}, version: '9.9.9' }),
    async (dir, h) => oldCheck.runIfDue({ dir, github: h.github, now: new Date(NOW), launch: () => { throw new Error('launched'); } }),
    async (dir, h) => report.runReport([], { stdout: () => {}, env: { CLAUDE_TWEAKS_ENGINE_DIR: dir }, createGithub: () => h.github }),
  ];
  for (const [k, run] of runs.entries()) {
    const dir = endedDir();
    const h = hub({ 'o/r': DRIVER_REPO });
    await run(dir, h);
    assert.deepStrictEqual(h.writes().filter(named).map((c) => `${c.method} ${c.path}`), [], `entry point ${k}`);
    assert.strictEqual(h.s.repos['o/r'].issues.length, 0, `entry point ${k} filed a record`);
  }
});

test('keep: refused before the period ends — nothing written', async () => {
  const dir = endedDir({ items: 19 });
  const h = hub({ 'o/r': DRIVER_REPO });
  const r = await answer(dir, h, 'keep');
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(r.out, ['the period has not ended: 19 of 20 · day 1 of 28']);
  assert.strictEqual(periodText(dir), null);
  assert.strictEqual(period.readComparison(dir), null);
  assert.deepStrictEqual(h.writes(), []);
});

test('keep: refused with no verdict file — keep is not offered', async () => {
  const dir = endedDir({ verdicts: false });
  const h = hub({ 'o/r': DRIVER_REPO });
  const r = await answer(dir, h, 'keep');
  assert.deepStrictEqual([r.code, r.out], [1, ['keep is not offered: the old merge check has not run']]);
  assert.strictEqual(periodText(dir), null);
  assert.deepStrictEqual(h.calls, []);
});

test('keep: refused when every verdict is unjudged — the check did not run', async () => {
  const dir = endedDir({ verdicts: false });
  period.appendVerdicts(dir, [verdict(1, { wouldSendToHuman: null, reason: 'no verdict line' })]);
  assert.strictEqual(period.verdictsRan(period.readVerdicts(dir)), false);
  const h = hub({ 'o/r': DRIVER_REPO });
  const r = await answer(dir, h, 'keep');
  assert.deepStrictEqual([r.code, r.out], [1, ['keep is not offered: the old merge check has not run']]);
  assert.strictEqual(periodText(dir), null);
  assert.deepStrictEqual(h.calls, []);
});

test('keep: comparison names an item the engine would not take — answer recorded, comparison file written, no pull request, driver stays line', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': { ...DRIVER_REPO, singles: [{ number: 10, labels: SMALL }, { number: 12, labels: [...SMALL, 'bot:in-progress'] }] } });
  const r = await answer(dir, h, 'keep');
  assert.deepStrictEqual([r.code, r.out], [0, ['the driver stays: the engine would not take o/r#12']]);
  const doc = period.readPeriod(dir);
  assert.deepStrictEqual(doc.answers.map((a) => [a.answer, a.carriedOut]), [['keep', false]]);
  assert.strictEqual(doc.phase1, undefined);
  assert.deepStrictEqual(period.readComparison(dir).repositories, [{ repo: 'o/r', driverAdmits: [10, 12], engineWouldNotTake: [12] }]);
  assert.deepStrictEqual(h.writes(), []);
});

test('AC3.1: keep with a clean comparison files one phase-1 record and opens exactly one phase-1 pull request on the driver repository', async () => {
  const dir = endedDir({ repos: ['o/s', 'o/r'] });
  const h = hub({ 'o/s': { files: { [POLICY_PATH]: 'express-driver: on\n', [CARD_PATH]: CARD_ON } }, 'o/r': DRIVER_REPO });
  const r = await answer(dir, h, 'keep');
  assert.strictEqual(r.code, 0, r.out.join('\n'));
  const records = h.writes().filter((c) => c.method === 'POST' && /\/issues$/.test(c.path));
  const opened = h.writes().filter((c) => c.method === 'POST' && /\/pulls$/.test(c.path));
  assert.deepStrictEqual([records.length, opened.length], [1, 1]);
  assert.ok(records[0].path.startsWith('repos/o/r/') && opened[0].path.startsWith('repos/o/r/'));
  const [rec] = h.s.repos['o/r'].issues;
  assert.strictEqual(rec.title, 'Remove the express-driver settings (keep, phase 1)');
  assert.deepStrictEqual(rec.labels, ['type:task', 'ready', 'size:low']);
  assert.ok(rec.body.split('\n').includes(period.PHASE1_MARKER));
  assert.strictEqual(rec.body.split('## Release Note')[1].trim(), period.PHASE1_RELEASE_NOTE);
  const [pr] = h.s.repos['o/r'].pulls;
  assert.deepStrictEqual([pr.head, pr.base, pr.title], [period.PHASE1_BRANCH, 'trunk', `Remove the express-driver settings (keep, phase 1) (#${rec.number})`]);
  assert.ok(pr.body.split('\n').includes(`Fixes #${rec.number}`), pr.body);
  assert.strictEqual(h.s.repos['o/r'].branches[period.PHASE1_BRANCH][POLICY_PATH], period.withoutDriverKeys(POLICY));
  assert.ok(!/\/Users\/|\/home\//.test(pr.body + rec.body), 'no local path');
  const doc = period.readPeriod(dir);
  assert.deepStrictEqual(doc.phase1, { record: rec.number, pr: pr.number, url: `https://github.com/o/r/pull/${pr.number}`, mergeCommit: null, release: null, sessionAt: null });
  assert.strictEqual(doc.phase, 0);
  assert.deepStrictEqual(period.readComparison(dir).repositories.map((c) => c.repo), ['o/s', 'o/r']);
  assert.ok(!h.calls.some((c) => /\/merge$/.test(c.path || '')), 'nothing merged');
});

test('keep twice: one record, one pull request', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': DRIVER_REPO });
  assert.strictEqual((await answer(dir, h, 'keep')).code, 0);
  assert.strictEqual((await answer(dir, h, 'keep')).code, 0);
  assert.deepStrictEqual([h.s.repos['o/r'].issues.length, h.s.repos['o/r'].pulls.length], [1, 1]);
  assert.strictEqual(period.readPeriod(dir).answers.length, 1, 'the standing keep is not written again');

  // a run killed between filing the record and opening the change: the re-run reads the record back and files none;
  // a marker in an issue another account filed is not the engine's record
  const dir2 = endedDir();
  const h2 = hub({ 'o/r': { ...DRIVER_REPO, issues: [{ number: 78, body: period.PHASE1_MARKER, creator: 'someone-else' }, { number: 77, body: `${period.PHASE1_MARKER}\n## Overview\n`, creator: 'engine-bot' }] } });
  assert.strictEqual((await answer(dir2, h2, 'keep')).code, 0);
  assert.strictEqual(h2.writes().filter((c) => c.method === 'POST' && /\/issues$/.test(c.path)).length, 0);
  assert.strictEqual(h2.s.repos['o/r'].pulls[0].title, 'Remove the express-driver settings (keep, phase 1) (#77)');
  assert.strictEqual(period.readPeriod(dir2).phase1.record, 77);
});

test('keep again after the phase-1 pull request merged: no second record, no new pull request, phase1 fields kept', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': DRIVER_REPO });
  assert.strictEqual((await answer(dir, h, 'keep')).code, 0);
  const { record, pr } = period.readPeriod(dir).phase1;
  // merged on GitHub, its `Fixes #record` closed the record, before `engine period` advanced the phase
  Object.assign(h.s.repos['o/r'].pulls.find((p) => p.number === pr), { state: 'closed', merged: true, mergeCommit: 'abc1234' });
  Object.assign(h.s.repos['o/r'].issues.find((i) => i.number === record), { state: 'closed' });
  const before = periodText(dir);
  const writes = h.writes().length;
  const r = await answer(dir, h, 'keep');
  assert.deepStrictEqual([r.code, r.out], [0, [`keep: phase 1 has merged in #${pr}: engine period advances it; nothing more to open`]]);
  assert.strictEqual(h.s.repos['o/r'].issues.length, 1, 'no second record');
  assert.strictEqual(h.s.repos['o/r'].pulls.length, 1, 'no new pull request');
  assert.strictEqual(h.writes().length, writes, 'nothing written to GitHub');
  assert.strictEqual(periodText(dir), before, 'period.json untouched');
  assert.strictEqual(period.readPeriod(dir).phase1.pr, pr);
});

// a run killed after proposeFileChange and before the final write leaves phase1 record-only: { record, repo }
const KILLED_PHASE1 = () => ({ ...KEEP_ONLY(), phase1: { record: 77, repo: 'o/r' } });

test('keep again with a record-only phase1 whose pull request merged: phase1 gets pr and url, and engine period advances it', async () => {
  const dir = endedDir();
  const spec = ORPHANS();
  spec.pulls = [{ number: 88, state: 'closed', merged: true, mergeCommit: 'abc1234', head: period.PHASE1_BRANCH, base: 'trunk' }];
  const h = hub({ 'o/r': spec });
  period.writePeriod(dir, KILLED_PHASE1());
  const r = await answer(dir, h, 'keep');
  assert.deepStrictEqual([r.code, r.out], [0, ['keep: phase 1 has merged in #88: engine period advances it; nothing more to open']]);
  assert.strictEqual(h.writes().length, 0, 'no record filed, no pull request opened');
  assert.deepStrictEqual(period.readPeriod(dir).phase1, { record: 77, repo: 'o/r', pr: 88, url: 'https://github.com/o/r/pull/88', mergeCommit: null, release: null, sessionAt: null });
  const out = [];
  assert.strictEqual(await period.periodStatus({ dir, github: h.github, now: new Date(NOW), out: (l) => out.push(l), version: null }), 0);
  const doc = period.readPeriod(dir);
  assert.deepStrictEqual([doc.phase, doc.phase1.mergeCommit], [1, 'abc1234']);
  assert.ok(out.includes('phase 1 merged in #88'), out.join('\n'));
});

test('keep again with a record-only phase1 whose pull request is open: no new record, no second pull request, phase1 gets pr and url', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': ORPHANS() });
  period.writePeriod(dir, KILLED_PHASE1());
  const r = await answer(dir, h, 'keep');
  assert.strictEqual(r.code, 0, r.out.join('\n'));
  assert.strictEqual(h.writes().filter((c) => c.method === 'POST' && /\/issues$/.test(c.path)).length, 0, 'no record filed');
  assert.strictEqual(h.writes().filter((c) => c.method === 'POST' && /\/pulls$/.test(c.path)).length, 0, 'no second pull request');
  assert.strictEqual(h.s.repos['o/r'].pulls.length, 1);
  const { pr, url } = period.readPeriod(dir).phase1;
  assert.deepStrictEqual([pr, url], [88, 'https://github.com/o/r/pull/88']);
});

test('another after an open phase-1 change replaces keep: pull request and record closed, phase1 null', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': DRIVER_REPO });
  await answer(dir, h, 'keep');
  const { record, pr } = period.readPeriod(dir).phase1;
  const r = await answer(dir, h, 'another', '#12');
  assert.strictEqual(r.code, 0, r.out.join('\n'));
  assert.strictEqual(h.s.repos['o/r'].pulls.find((p) => p.number === pr).state, 'closed');
  const rec = h.s.repos['o/r'].issues.find((i) => i.number === record);
  assert.deepStrictEqual([rec.state, rec.stateReason], ['closed', 'not_planned']);
  const doc = period.readPeriod(dir);
  assert.strictEqual(doc.phase1, null);
  assert.deepStrictEqual(doc.answers.map((a) => [a.answer, a.carriedOut, a.note || null]), [['keep', false, 'replaced by another'], ['another', true, null]]);
});

const KEEP_ONLY = () => ({ v: 1, phase: 0, answers: [{ answer: 'keep', at: iso(NOW), carriedOut: false }] });
const ORPHANS = () => ({ ...DRIVER_REPO,
  issues: [{ number: 77, body: `${period.PHASE1_MARKER}\n## Overview\n`, creator: 'engine-bot' }],
  pulls: [{ number: 88, state: 'open', merged: false, head: period.PHASE1_BRANCH, base: 'trunk' }] });

test('another after an orphaned phase-1 change (no phase1 in period.json): the marked record and the open pull request are closed', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': ORPHANS() });
  period.writePeriod(dir, KEEP_ONLY());
  const r = await answer(dir, h, 'another', '#12');
  assert.strictEqual(r.code, 0, r.out.join('\n'));
  assert.strictEqual(h.s.repos['o/r'].pulls[0].state, 'closed');
  assert.deepStrictEqual([h.s.repos['o/r'].issues[0].state, h.s.repos['o/r'].issues[0].stateReason], ['closed', 'not_planned']);
  assert.deepStrictEqual(period.readPeriod(dir).answers.map((a) => [a.answer, a.note || null]), [['keep', 'replaced by another'], ['another', null]]);

  // a change that failed to open after the record was filed: the record is in period.json, and stop closes it
  const dir2 = endedDir();
  const h2 = hub({ 'o/r': { ...DRIVER_REPO, failOpen: true } });
  await assert.rejects(answer(dir2, h2, 'keep'));
  const [rec] = h2.s.repos['o/r'].issues;
  assert.deepStrictEqual(period.readPeriod(dir2).phase1, { record: rec.number, repo: 'o/r' });
  h2.s.repos['o/r'].failOpen = false; // stop's own card change opens
  assert.strictEqual((await answer(dir2, h2, 'stop')).code, 0);
  assert.strictEqual(rec.state, 'closed');
  assert.strictEqual(period.readPeriod(dir2).phase1, null);
});

test('another after an orphaned phase-1 change that has merged is refused as shipped and writes nothing', async () => {
  const dir = endedDir();
  const spec = ORPHANS();
  spec.pulls = [{ number: 88, state: 'closed', merged: true, mergeCommit: 'abc1234', head: period.PHASE1_BRANCH, base: 'trunk' }];
  const h = hub({ 'o/r': spec });
  period.writePeriod(dir, KEEP_ONLY());
  const before = periodText(dir);
  const r = await answer(dir, h, 'another', '#12');
  assert.deepStrictEqual([r.code, r.out], [1, ['keep has shipped (phase 1 merged in #88): it cannot be replaced']]);
  assert.strictEqual(periodText(dir), before);
  assert.deepStrictEqual(h.writes(), []);
});

// o/r with the orphaned record and pull request, but with no drive.js on its default branch: driverRepository finds nothing
const NO_DRIVER = () => { const spec = ORPHANS(); spec.files = { ...spec.files }; delete spec.files[DRIVE]; return spec; };

test('record-only phase1 with no repository resolvable: another is refused, names the record, period.json unchanged', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': NO_DRIVER() });
  period.writePeriod(dir, { ...KEEP_ONLY(), phase1: { record: 77 } });
  const before = periodText(dir);
  const r = await answer(dir, h, 'another', '#12');
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.out.length, 1);
  assert.match(r.out[0], /^keep cannot be replaced yet: its phase-1 record #77 /);
  assert.strictEqual(periodText(dir), before);
  assert.deepStrictEqual(h.writes(), []);
});

test('record-only phase1 with repo: another closes that record through phase1.repo when driverRepository resolves nothing', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': NO_DRIVER() });
  period.writePeriod(dir, { ...KEEP_ONLY(), phase1: { record: 77, repo: 'o/r' } });
  const r = await answer(dir, h, 'another', '#12');
  assert.strictEqual(r.code, 0, r.out.join('\n'));
  assert.deepStrictEqual([h.s.repos['o/r'].issues[0].state, h.s.repos['o/r'].issues[0].stateReason], ['closed', 'not_planned']);
  assert.strictEqual(h.s.repos['o/r'].pulls[0].state, 'closed');
  assert.strictEqual(period.readPeriod(dir).phase1, null);
  assert.strictEqual(period.validatePeriod({ ...KEEP_ONLY(), phase1: { record: 77, repo: 'not a slug' } }).ok, false);
});

test('keep re-run with record-only phase1 and an open phase-1 pull request found by read-back: the driver stays line names it', async () => {
  const dir = endedDir();
  const spec = ORPHANS();
  spec.singles = [...spec.singles, { number: 12, labels: [...SMALL, 'bot:in-progress'] }];
  const h = hub({ 'o/r': spec });
  period.writePeriod(dir, { ...KEEP_ONLY(), phase1: { record: 77, repo: 'o/r' } });
  const r = await answer(dir, h, 'keep');
  assert.deepStrictEqual([r.code, r.out], [0, ['the driver stays: the engine would not take o/r#12 · phase-1 pull request #88 is still open; answer another or stop to withdraw it']]);
});

test('stop twice: one answer, one PR per card', async () => {
  const dir = endedDir({ repos: ['o/r', 'o/s'] });
  const h = hub({ 'o/r': DRIVER_REPO, 'o/s': { files: { [CARD_PATH]: CARD_ON } } });
  assert.strictEqual((await answer(dir, h, 'stop')).code, 0);
  assert.strictEqual((await answer(dir, h, 'stop')).code, 0);
  const doc = period.readPeriod(dir);
  assert.strictEqual(doc.answers.length, 1);
  assert.deepStrictEqual([h.s.repos['o/r'].pulls.length, h.s.repos['o/s'].pulls.length], [1, 1]);
  assert.deepStrictEqual(doc.answers[0].prs, [h.s.repos['o/r'].pulls[0].number, h.s.repos['o/s'].pulls[0].number]);
});

test('keep re-run with an open phase-1 pull request and a comparison no longer clean: the driver stays line names that pull request', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': DRIVER_REPO });
  assert.strictEqual((await answer(dir, h, 'keep')).code, 0);
  const { pr } = period.readPeriod(dir).phase1;
  h.s.repos['o/r'].singles.push({ number: 12, labels: [...SMALL, 'bot:in-progress'] });
  const r = await answer(dir, h, 'keep');
  assert.deepStrictEqual([r.code, r.out], [0, [`the driver stays: the engine would not take o/r#12 · phase-1 pull request #${pr} is still open; answer another or stop to withdraw it`]]);
});

test('stop after phase 1 merged is refused and writes nothing', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': DRIVER_REPO });
  period.writePeriod(dir, { v: 1, phase: 1, answers: [{ answer: 'keep', at: iso(NOW), carriedOut: false }],
    phase1: { record: 5, pr: 9, url: 'https://github.com/o/r/pull/9', mergeCommit: 'abc1234', release: null, sessionAt: null } });
  const before = periodText(dir);
  const r = await answer(dir, h, 'stop');
  assert.deepStrictEqual([r.code, r.out], [1, ['keep has shipped (phase 1 merged in #9): it cannot be replaced']]);
  assert.strictEqual(periodText(dir), before);
  assert.deepStrictEqual(h.writes(), []);

  // merged on GitHub before `engine period` has advanced the phase: the re-read refuses as well
  const dir2 = endedDir();
  const h2 = hub({ 'o/r': DRIVER_REPO });
  await answer(dir2, h2, 'keep');
  const { pr } = period.readPeriod(dir2).phase1;
  Object.assign(h2.s.repos['o/r'].pulls.find((p) => p.number === pr), { state: 'closed', merged: true, mergeCommit: 'abc1234' });
  const before2 = periodText(dir2);
  const writes = h2.writes().length;
  const r2 = await answer(dir2, h2, 'stop');
  assert.deepStrictEqual([r2.code, r2.out], [1, [`keep has shipped (phase 1 merged in #${pr}): it cannot be replaced`]]);
  assert.strictEqual(periodText(dir2), before2);
  assert.strictEqual(h2.writes().length, writes);
});

test('withoutDriverKeys: a block key express-driver-models: with indented rows is dropped whole', () => {
  const lf = 'express-driver-models:\n  implement: sonnet\n  read: opus\nother-key: x\n';
  assert.strictEqual(period.withoutDriverKeys(lf), 'other-key: x\nengine-takes-small: on\n');
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.strictEqual(period.withoutDriverKeys(crlf), 'other-key: x\r\nengine-takes-small: on\r\n');
  assert.strictEqual(period.withoutDriverKeys('a: 1\nengine-takes-small: off\nb: 2\n'), 'a: 1\nengine-takes-small: on\nb: 2\n', 'an existing row is set, not added');
  assert.strictEqual(period.withoutDriverKeys('express-driver-models:\n  a: b\n\n  c: d\n\nnext: 1'), '\nnext: 1\nengine-takes-small: on\n');
});

test('withoutDriverKeys: drops the three committed express-driver lines and their comment, sets engine-takes-small: on', () => {
  // a fixed copy of the committed policy's driver lines (2026-12-02): phase 1 itself removes them from the live file
  const committed = [
    'merge-sensitive-paths: .github/**, .claude-tweaks/policy.yml, CLAUDE.md',
    'express-driver: on',
    '# express-driver-runner (#6120): the driver trial is parked; `session` keeps driver-routable records with the session drain.',
    'express-driver-runner: session',
    '# implementer-tier (#5995): record runs a size:low record with one or two Key Files on Fast.',
    'implementer-tier: low-fast',
    '',
  ].join('\n');
  const before = committed.split('\n');
  const driverLines = before.filter((l) => l.includes('express-driver'));
  assert.strictEqual(driverLines.length, 3, driverLines.join('\n'));
  const after = period.withoutDriverKeys(committed);
  assert.ok(!after.includes('express-driver'), 'no express-driver line is left');
  const expected = before.filter((l) => !l.includes('express-driver') && !/^engine-takes-small\s*:/.test(l));
  expected.splice(expected.length - 1, 0, 'engine-takes-small: on');
  assert.deepStrictEqual(after.split('\n'), expected);
});

test('another: refused without --change; recorded with #N or key: value; carriedOut true', async () => {
  for (const change of [undefined, '', 'bogus', '#', '#12 and more', 'Key: v']) {
    const dir = endedDir();
    const h = hub({ 'o/r': DRIVER_REPO });
    const r = await answer(dir, h, 'another', change);
    assert.deepStrictEqual([r.code, r.out], [2, [period.USAGE_PERIOD]], String(change));
    assert.strictEqual(periodText(dir), null);
  }
  for (const change of ['#12', 'express-driver-max-size: medium']) {
    const dir = endedDir();
    const h = hub({ 'o/r': DRIVER_REPO });
    const r = await answer(dir, h, 'another', change);
    assert.strictEqual(r.code, 0, r.out.join('\n'));
    const [a] = period.readPeriod(dir).answers;
    assert.deepStrictEqual([a.answer, a.change, a.carriedOut], ['another', change, true]);
    assert.strictEqual(period.sinceOf(period.readPeriod(dir)), a.at);
    assert.deepStrictEqual(h.writes(), []);
  }
  const dir = endedDir();
  assert.deepStrictEqual(await answer(dir, hub({}), 'maybe'), { code: 2, out: [period.USAGE_PERIOD] });
  assert.deepStrictEqual(await answer(dir, hub({}), 'stop', '#3'), { code: 2, out: [period.USAGE_PERIOD] });
});

test('stop: one pull request per repository whose card says engine: on; none merged; nothing deleted', async () => {
  const dir = endedDir({ repos: ['o/r', 'o/s', 'o/t'] });
  const h = hub({ 'o/r': DRIVER_REPO, 'o/s': { files: { [CARD_PATH]: CARD_OFF } }, 'o/t': { files: {} } });
  const r = await answer(dir, h, 'stop');
  assert.strictEqual(r.code, 0, r.out.join('\n'));
  const pullsOpened = h.writes().filter((c) => c.method === 'POST' && /\/pulls$/.test(c.path));
  assert.deepStrictEqual(pullsOpened.map((c) => c.path), ['repos/o/r/pulls']);
  const [pr] = h.s.repos['o/r'].pulls;
  assert.deepStrictEqual([pr.head, pr.base, pr.title], ['engine/stop', 'trunk', 'Switch the engine off (stop, refs the period)']);
  assert.strictEqual(h.s.repos['o/r'].branches['engine/stop'][CARD_PATH], CARD_ON.replace(/^engine: on/m, 'engine: off'));
  assert.ok(!h.calls.some((c) => /\/merge$/.test(c.path || '') || c.method === 'DELETE'), 'nothing merged or deleted');
  const [a] = period.readPeriod(dir).answers;
  assert.deepStrictEqual([a.answer, a.carriedOut, a.prs], ['stop', false, [pr.number]]);
  // once every card on the default branch says off, the status carries the stop out
  h.s.repos['o/r'].branches.trunk[CARD_PATH] = CARD_OFF;
  await period.periodStatus({ dir, github: h.github, now: new Date(NOW), out: () => {}, version: null });
  assert.strictEqual(period.readPeriod(dir).answers[0].carriedOut, true);
});

const GOOD = () => ({ v: 1, phase: 1, answers: [{ answer: 'keep', at: iso(NOW), carriedOut: false }],
  phase1: { record: 5, pr: 9, url: 'https://github.com/o/r/pull/9', mergeCommit: 'abc1234', release: 'v6.190.0', sessionAt: iso(NOW) } });

test('phase2Refusal: each of the four conditions refuses alone', () => {
  const clean = 'project-maturity: established\nengine-takes-small: on\n';
  assert.strictEqual(period.phase2Refusal({ doc: GOOD(), policyText: clean }), null);
  const cases = [
    [{ ...GOOD(), phase: 0 }, clean],
    [{ ...GOOD(), phase1: { ...GOOD().phase1, release: null } }, clean],
    [{ ...GOOD(), phase1: { ...GOOD().phase1, sessionAt: null } }, clean],
    [GOOD(), `${clean}express-driver-runner: session\n`],
  ];
  const reasons = cases.map(([doc, policyText]) => period.phase2Refusal({ doc, policyText }));
  for (const r of reasons) assert.ok(typeof r === 'string' && r.length > 10, String(r));
  assert.strictEqual(new Set(reasons).size, 4, reasons.join(' | '));
  assert.ok(period.phase2Refusal({ doc: { ...GOOD(), phase1: null }, policyText: clean }));
});

test('phase2Refusal: all hold -> null; deleteDriver files one phase-2 record, a second call files none', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': { ...DRIVER_REPO, files: { ...DRIVER_REPO.files, [POLICY_PATH]: 'project-maturity: established\nengine-takes-small: on\n' } } });
  period.writePeriod(dir, GOOD());
  const call = () => period[NAME]({ dir, github: h.github, now: new Date(NOW), out: () => {}, doc: period.readPeriod(dir) });
  assert.strictEqual(await call(), 0);
  const filed = h.s.repos['o/r'].issues;
  assert.strictEqual(filed.length, 1);
  assert.strictEqual(filed[0].title, 'Delete the v6 driver (keep, phase 2)');
  assert.ok(filed[0].body.split('\n').includes(period.PHASE2_MARKER));
  assert.ok(filed[0].body.includes('First release: v6.190.0'));
  assert.ok(filed[0].body.includes('`plugin/bin/lib/engine/check.js`'), 'the modules outside the driver that require into it');
  assert.strictEqual(period.readPeriod(dir).phase2Record, filed[0].number);
  const seen = h.calls.length;
  assert.strictEqual(await call(), 0);
  assert.ok(!h.calls.slice(seen).some((c) => /\/issues/.test(c.path || '')), 'a recorded phase2Record is not looked for again');
  // a kill between filing and writing phase2Record: the marker is read back
  period.writePeriod(dir, GOOD());
  assert.strictEqual(await call(), 0);
  assert.strictEqual(h.s.repos['o/r'].issues.length, 1);
  assert.strictEqual(period.readPeriod(dir).phase2Record, filed[0].number);
  // a refusal files nothing
  const h2 = hub({ 'o/r': DRIVER_REPO });
  const dir2 = endedDir();
  period.writePeriod(dir2, GOOD());
  assert.strictEqual(await period[NAME]({ dir: dir2, github: h2.github, now: new Date(NOW), out: () => {}, doc: period.readPeriod(dir2) }), 0);
  assert.deepStrictEqual(h2.writes(), []);
});

test('periodStatus: merged phase-1 pull request advances phase to 1; drive.js absent on main advances to 2', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': { ...DRIVER_REPO, releases: [
    { tag_name: 'v6.191.0', draft: false, published_at: '2026-12-09T00:00:00Z' },
    { tag_name: 'v6.190.0', draft: false, published_at: '2026-12-05T00:00:00Z' },
    { tag_name: 'v6.189.0', draft: false, published_at: '2026-12-01T00:00:00Z' },
  ], contains: { 'v6.191.0': true, 'v6.190.0': true } } });
  await answer(dir, h, 'keep');
  const { pr } = period.readPeriod(dir).phase1;
  const status = async (version) => { const out = []; assert.strictEqual(await period.periodStatus({ dir, github: h.github, now: new Date(NOW), out: (l) => out.push(l), version }), 0); return out; };
  const first = await status(null);
  assert.strictEqual(first[0], 'period: ended');
  assert.strictEqual(period.readPeriod(dir).phase, 0, 'not merged yet');
  Object.assign(h.s.repos['o/r'].pulls.find((p) => p.number === pr), { state: 'closed', merged: true, mergeCommit: 'abc1234' });
  await status('6.189.0');
  let doc = period.readPeriod(dir);
  assert.deepStrictEqual([doc.phase, doc.phase1.mergeCommit, doc.phase1.release, doc.phase1.sessionAt], [1, 'abc1234', 'v6.190.0', null]);
  h.s.repos['o/r'].branches.trunk[POLICY_PATH] = period.withoutDriverKeys(POLICY);
  await status('6.190.0');
  doc = period.readPeriod(dir);
  assert.strictEqual(doc.phase1.sessionAt, iso(NOW));
  assert.strictEqual(doc.phase, 1);
  delete h.s.repos['o/r'].branches.trunk[DRIVE];
  await status('6.190.0');
  doc = period.readPeriod(dir);
  assert.strictEqual(doc.phase, 2);
  assert.strictEqual(doc.answers[0].carriedOut, true);
});

// ---- the final review's fix wave ----

test('periodStatus: phase 2 ready says to answer keep; refused or already filed says nothing of it', async () => {
  const clean = 'project-maturity: established\nengine-takes-small: on\n';
  const READY = 'phase 2 is ready: answer engine period keep to file its record';
  const cases = [
    ['ready', clean, GOOD(), true],
    ['refused: a driver key on main', `${clean}express-driver-runner: session\n`, GOOD(), false],
    ['refused: no session yet', clean, { ...GOOD(), phase1: { ...GOOD().phase1, sessionAt: null } }, false],
    ['already filed', clean, { ...GOOD(), phase2Record: 501 }, false],
  ];
  for (const [name, policy, doc, said] of cases) {
    const dir = endedDir();
    const h = hub({ 'o/r': { ...DRIVER_REPO, files: { ...DRIVER_REPO.files, [POLICY_PATH]: policy } } });
    period.writePeriod(dir, doc);
    const out = [];
    assert.strictEqual(await period.periodStatus({ dir, github: h.github, now: new Date(NOW), out: (l) => out.push(l), version: null }), 0, name);
    assert.strictEqual(out.includes(READY), said, `${name}: ${out.join(' | ')}`);
  }
});

test('periodStatus: an advance to phase 2, or a phase-2 doc, prints no phase-2-ready line', async () => {
  const clean = 'project-maturity: established\nengine-takes-small: on\n';
  const READY = 'phase 2 is ready: answer engine period keep to file its record';
  for (const doc of [GOOD(), { ...GOOD(), phase: 2 }]) {
    const dir = endedDir();
    const files = { ...DRIVER_REPO.files, [POLICY_PATH]: clean };
    delete files[DRIVE];
    const h = hub({ 'o/r': { ...DRIVER_REPO, files } });
    period.writePeriod(dir, doc);
    const out = [];
    await period.periodStatus({ dir, github: h.github, now: new Date(NOW), out: (l) => out.push(l), version: null });
    assert.strictEqual(period.readPeriod(dir).phase, 2);
    assert.ok(!out.includes(READY), `phase ${doc.phase}: ${out.join(' | ')}`);
  }
});

test('deleteDriver at phase 2 with no phase-2 record: refuses and files nothing; a marked record is still read back', async () => {
  const clean = 'project-maturity: established\nengine-takes-small: on\n';
  const PHASE2 = () => ({ ...GOOD(), phase: 2 });
  const dir = endedDir();
  const h = hub({ 'o/r': { ...DRIVER_REPO, files: { [POLICY_PATH]: clean, [CARD_PATH]: CARD_ON } } });
  period.writePeriod(dir, PHASE2());
  const before = periodText(dir);
  const out = [];
  assert.strictEqual(await period[NAME]({ dir, github: h.github, now: new Date(NOW), out: (l) => out.push(l), doc: period.readPeriod(dir) }), 0);
  assert.deepStrictEqual(out, ['keep: the driver is already gone from the default branch: nothing to file']);
  assert.deepStrictEqual(h.writes(), []);
  assert.strictEqual(h.s.repos['o/r'].issues.length, 0);
  assert.strictEqual(periodText(dir), before);
  // a phase-2 record the engine filed earlier is found by its marker and recorded, as before
  const dir2 = endedDir();
  const h2 = hub({ 'o/r': { files: { [POLICY_PATH]: clean, [CARD_PATH]: CARD_ON }, issues: [{ number: 66, body: `${period.PHASE2_MARKER}\n## Overview\n`, creator: 'engine-bot' }] } });
  period.writePeriod(dir2, PHASE2());
  const out2 = [];
  assert.strictEqual(await period[NAME]({ dir: dir2, github: h2.github, now: new Date(NOW), out: (l) => out2.push(l), doc: period.readPeriod(dir2) }), 0);
  assert.strictEqual(period.readPeriod(dir2).phase2Record, 66);
  assert.deepStrictEqual(h2.writes(), []);
  assert.match(out2[0], /^keep: phase 2 is record #66 in o\/r/);
});

test('keep with no repository checked: the driver stays, exit 1, nothing compared', async () => {
  const dir = endedDir({ repos: [] });
  const h = hub({ 'o/r': DRIVER_REPO });
  const r = await answer(dir, h, 'keep');
  assert.deepStrictEqual([r.code, r.out], [1, ['the driver stays: no repository has been checked (engine check adds one)']]);
  assert.strictEqual(period.readComparison(dir), null);
  assert.deepStrictEqual(h.writes(), []);
});

test('keep re-run at phase 1: the phase-0 comparison that gated the change is left as it was', async () => {
  const dir = endedDir();
  const h = hub({ 'o/r': { ...DRIVER_REPO, files: { ...DRIVER_REPO.files, [POLICY_PATH]: 'project-maturity: established\nengine-takes-small: on\n' } } });
  period.writePeriod(dir, GOOD());
  period.writeComparison(dir, { v: 1, at: iso(T0), repositories: [{ repo: 'o/r', driverAdmits: [10], engineWouldNotTake: [] }] });
  const before = readText(path.join(dir, period.COMPARISON_FILE));
  const r = await answer(dir, h, 'keep');
  assert.strictEqual(r.code, 0, r.out.join('\n'));
  assert.strictEqual(readText(path.join(dir, period.COMPARISON_FILE)), before);
  assert.match(r.out.join('\n'), /^keep: phase 2 is record #\d+ in o\/r/m);
});

const stopPulls = (h, slug) => h.s.repos[slug].pulls.filter((p) => p.head === 'engine/stop');

test('another after stop: the open stop pull request is closed; a merged one is left alone', async () => {
  const dir = endedDir({ repos: ['o/r', 'o/s'] });
  const h = hub({ 'o/r': DRIVER_REPO, 'o/s': { files: { [CARD_PATH]: CARD_ON } } });
  assert.strictEqual((await answer(dir, h, 'stop')).code, 0);
  const [merged] = stopPulls(h, 'o/r');
  Object.assign(merged, { state: 'closed', merged: true, mergeCommit: 'abc1234' });
  const [open] = stopPulls(h, 'o/s');
  const r = await answer(dir, h, 'another', '#12');
  assert.strictEqual(r.code, 0, r.out.join('\n'));
  assert.deepStrictEqual([merged.state, merged.merged, open.state], ['closed', true, 'closed']);
  assert.ok(r.out.includes(`another: o/s pull request #${open.number}, which switched the engine off, is closed`), r.out.join('\n'));
  const closes = h.writes().filter((c) => c.method === 'PATCH');
  assert.deepStrictEqual(closes.map((c) => c.path), [`repos/o/s/pulls/${open.number}`], 'the merged change is not touched');
  assert.ok(!h.writes().some((c) => /\/comments$/.test(c.path || '')), 'no comment written');
  assert.deepStrictEqual(period.readPeriod(dir).answers.map((a) => [a.answer, a.note || null]), [['stop', 'replaced by another'], ['another', null]]);
});

test('another after stop, killed after the first close: the re-run closes the rest and records the answer once', async () => {
  const dir = endedDir({ repos: ['o/r', 'o/s'] });
  const h = hub({ 'o/r': DRIVER_REPO, 'o/s': { files: { [CARD_PATH]: CARD_ON } } });
  assert.strictEqual((await answer(dir, h, 'stop')).code, 0);
  const real = h.github.api;
  let dying = true;
  h.github.api = (args) => {
    if (dying && args.some((a) => typeof a === 'string' && a.startsWith('repos/o/s/pulls?'))) { dying = false; throw new Error('killed'); }
    return real(args);
  };
  await assert.rejects(answer(dir, h, 'another', '#12'), /killed/);
  assert.strictEqual(stopPulls(h, 'o/r')[0].state, 'closed');
  assert.strictEqual(stopPulls(h, 'o/s')[0].state, 'open');
  assert.deepStrictEqual(period.readPeriod(dir).answers.map((a) => a.answer), ['stop'], 'nothing recorded before the withdrawal ends');
  assert.strictEqual((await answer(dir, h, 'another', '#12')).code, 0);
  assert.strictEqual(stopPulls(h, 'o/s')[0].state, 'closed');
  assert.strictEqual(h.writes().filter((c) => c.method === 'PATCH').length, 2, 'each pull request closed once');
  assert.deepStrictEqual(period.readPeriod(dir).answers.map((a) => a.answer), ['stop', 'another']);
});

test('stop: engine: on in every form the card parser reads as on is switched off, and the card still parses', async () => {
  const forms = ['engine: "on"', "engine: 'on'", 'engine:   on   # the loop', 'engine: on\t# the loop', 'engine: "on" # quoted'];
  for (const crlf of [false, true]) {
    for (const form of forms) {
      let card = CARD_ON.replace(/^engine: on/m, form);
      if (crlf) card = card.replace(/\n/g, '\r\n');
      const name = `${JSON.stringify(form)}${crlf ? ' crlf' : ''}`;
      assert.strictEqual(parseProjectCard(card).engine, 'on', name);
      const dir = endedDir();
      const h = hub({ 'o/r': { ...DRIVER_REPO, files: { ...DRIVER_REPO.files, [CARD_PATH]: card } } });
      const r = await answer(dir, h, 'stop');
      assert.strictEqual(r.code, 0, `${name}: ${r.out.join('\n')}`);
      const after = h.s.repos['o/r'].branches['engine/stop'][CARD_PATH];
      assert.strictEqual(parseProjectCard(after).engine, 'off', name);
      assert.deepStrictEqual({ ...parseProjectCard(after), engine: 'on' }, parseProjectCard(card), `${name}: nothing else changed`);
    }
  }
});

test('stop: a repository whose change cannot be made is said, and the others still get theirs', async () => {
  const dir = endedDir({ repos: ['o/r', 'o/s'] });
  const h = hub({ 'o/r': { ...DRIVER_REPO, failOpen: true }, 'o/s': { files: { [CARD_PATH]: CARD_ON } } });
  const r = await answer(dir, h, 'stop');
  assert.strictEqual(r.code, 1, r.out.join('\n'));
  assert.match(r.out[0], /^stop: o\/r: the change could not be made \(.+\); answer stop again to try it$/);
  const [pr] = stopPulls(h, 'o/s');
  assert.deepStrictEqual(r.out.slice(1), [`stop: o/s pull request #${pr.number} switches the engine off`]);
  assert.deepStrictEqual(period.readPeriod(dir).answers[0].prs, [pr.number]);
  assert.ok(!r.out.includes('stop: no project card says engine: on'));
});
