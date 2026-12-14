'use strict';
// The walk-5 fixture of #7029: an engine folder, a stamp folder and a fake GitHub holding walk 5's facts, for the report's route blocks.
// build({ ... }) writes the folders under a fresh temp directory and returns what runReport needs: { dir, engineDir, createGithub, now, calls }.
// Options turn one fact off or on: oneRepo (the setting merged in o/a only), noSetting (repositories without the setting line), noMediumBaseline,
// mediumBaselineWeights, checkRunsFail, extra (events appended to the events file), fixRows (the fix runs' extra fields, one row each), extraScore
// (one more medium run of that many points), now (a later time to print at), passes (the passes bases.json keeps for o/a), mainRuns (the shas
// of failed pushes on main in o/a, in the window).
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../../helpers/tmp-dir');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const ENGINE = path.join(ROOT, 'plugin', 'engine');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const baseline = require(path.join(LIB, 'engine', 'baseline'));
const { claimCommitMessage } = require(path.join(LIB, 'issues', 'claims'));

const A = 'o/a';
const B = 'o/b';
const H = 3600e3;
const D = 24 * H;
const T = (s) => Date.parse(s);
const iso = (ms) => new Date(ms).toISOString();
const START = T('2027-01-12T10:00:00Z');
const EARLIEST = T('2027-01-09T10:00:00Z');
const END = T('2027-01-30T12:00:00Z'); // the 20th medium land, and now
const WEIGHTS = JSON.parse(fs.readFileSync(path.join(ENGINE, 'examples', 'weights.json'), 'utf8'));
const HEX = (c) => c.repeat(40).slice(0, 40);
const BASE_FAILED = HEX('abc1234');
const LAST_PASSED = HEX('def5678');

// worker tokens of 'p' points on the sonnet weights (output 0.8, cache write 0.2, cache read 0.004 per million); with 'cache', a tenth of the
// points is cache, nine tenths of it read: 9% of the context tokens sent.
function tokensOf(p, cache) {
  let cw = 0;
  let cr = 0;
  if (cache) {
    const s = (0.1 * p * 1e6) / 18.236;
    cw = Math.round(91 * s);
    cr = Math.round(9 * s);
  }
  const spent = (cw * 0.2 + cr * 0.004) / 1e6;
  return { input: 0, output: Math.round(((p - spent) / 0.8) * 1e6), cacheWrite: cw, cacheRead: cr };
}

function build(opts = {}) {
  const events = [];
  let seq = 0;
  const add = (repo, item, kind, t, f = {}) => {
    const { order = null, ...rest } = f;
    events.push({ v: 2, key: 'k' + (seq += 1), at: iso(t), repo, item, order, account: 'a1', kind, ...rest });
  };
  const visit = (repo, item, t, station, step, p, cache, extra = {}) => add(repo, item, 'finished', t, {
    station, step, try: 1, outcome: 'passed', ...extra,
    worker: { model: 'sonnet', effort: 'medium', turns: 1, firstTurn: 1, rewritten: 0, tokens: tokensOf(p, cache) },
  });
  const planned = (repo, item, t, route, { order = null, mode = 'loop' } = {}) => add(repo, item, 'planned', t, {
    process: 'build-an-item@1', route, stations: ['schedule', 'build'], card: 'c1', models: {}, mode, order,
  });
  const land = (repo, item, t) => add(repo, item, 'finished', t, { station: 'merge', step: 'land', try: 1, outcome: 'passed' });
  // a hold at t that the maintainer answers 'wait' later
  const hold = (repo, item, t, wait, { station = 'merge', reason, text = 'a question', decision = 'merge', editsLeft } = {}) => {
    add(repo, item, 'held', t, { station, reason, text });
    if (wait !== null) add(repo, item, 'decided', t + wait, { station, decision, by: 'maintainer', ...(editsLeft ? { editsLeft } : {}) });
  };
  const repoOf = (n) => (n % 2 === 0 ? A : B);

  // ---- the small route: 34 items, 31 merged ----
  const smallPoints = [0.146, ...Array(14).fill(0.0588), ...Array(16).fill(0.025)];
  const holdsOf = (i) => (i < 15 ? ['accept'] : i < 21 ? ['guarded'] : i < 24 ? ['build'] : i === 24 ? ['grant'] : []);
  for (let i = 0; i < 34; i += 1) {
    const n = 100 + i;
    const repo = repoOf(i);
    const t = START + H + i * 12 * H;
    planned(repo, n, t, 'small');
    const merged = i < 31;
    const total = merged ? smallPoints[i] : 0.05;
    visit(repo, n, t + 0.2 * H, 'build', 'implement', total * 0.7, false);
    visit(repo, n, t + 0.4 * H, 'review', 'read', total * 0.3, false);
    for (const h of holdsOf(i)) {
      if (h === 'accept') hold(repo, n, t + H, 3 * H, { station: 'accept', reason: 'accept', decision: 'accept' });
      if (h === 'guarded') hold(repo, n, t + H, 3 * H, { reason: 'guarded-file' });
      if (h === 'build') hold(repo, n, t + H, 3 * H, { station: 'build', reason: 'gap', decision: 'continue' });
      if (h === 'grant') hold(repo, n, t + H, 3 * H, { reason: 'no-merge-grant' });
    }
    if (merged) land(repo, n, t + 6 * H);
    else if (i === 33) add(repo, n, 'stopped', t + 2 * H);
  }
  // the small items given back (i 31 and 32), the engine's own note on three sent-back trips
  add(repoOf(31), 131, 'given-back', START + H + 31 * 12 * H + H, { where: 'plan', need: 'network', points: 0.1 });
  add(repoOf(32), 132, 'given-back', START + H + 32 * 12 * H + H, { where: 'build', need: 'sandbox', points: 0.08 });
  for (const n of [101, 103, 105]) add(repoOf(n - 100), n, 'sent-back', START + H + (n - 100) * 12 * H + 0.5 * H, { to: 'build', reason: 'tests-failed', note: 'the sandbox refuses ps' });

  // ---- the medium route: 24 items taken or landed in the window, 20 merged, 6 of them parts of an order ----
  const parts = [0.4, 0.5, 0.52, 0.52, 0.8, 1.22];
  const others = [1.31, 0.45, 0.45, 0.45, 0.45, 0.45, 0.55, 0.55, ...Array(6).fill(0.5 + 0.84667 - 0.5)];
  const values = [];
  for (let k = 0; k < 20; k += 1) values.push(k % 3 === 0 && parts.length ? { p: parts.shift(), part: true } : { p: others.shift(), part: false });
  while (parts.length) values.push({ p: parts.shift(), part: true });
  const lands = [T('2027-01-10T12:00:00Z'), T('2027-01-11T09:00:00Z'), T('2027-01-11T22:00:00Z')];
  const first = T('2027-01-12T14:00:00Z');
  for (let k = 3; k < 20; k += 1) lands.push(k === 19 ? END : first + ((k - 3) * (END - first)) / 16);
  const cache = true;
  const buildVisits = (k) => (k < 14 ? 5 : 4);
  let mediumItems = 0;
  for (let k = 0; k < Math.min(20, values.length); k += 1) {
    const n = 200 + k;
    const repo = repoOf(k);
    const { p, part } = values[k];
    const tl = lands[k];
    const t = tl - 20 * H;
    planned(repo, n, t, 'medium', { order: part ? 9001 : null });
    const nb = buildVisits(k);
    visit(repo, n, t + 0.1 * H, 'plan', 'write', p * 0.15, cache);
    for (let v = 0; v < nb; v += 1) visit(repo, n, t + (1 + v) * 0.1 * H, 'build', 'task', (p * 0.7) / nb, cache, k === 7 && v === 0 ? { outcome: 'ceiling' } : {});
    visit(repo, n, t + 15 * H, 'review', 'read', p * 0.15, cache, k === 8 ? { left: ['x'] } : {});
    if (k >= 8) hold(repo, n, t + 2 * H, 5 * H, { station: k % 2 ? 'review' : 'build', reason: 'ceiling', decision: 'continue' });
    if (k < 12) hold(repo, n, t + 8 * H, 5 * H, { reason: 'guarded-file' });
    if (k < 18) hold(repo, n, t + 14 * H, 5 * H, { station: 'accept', reason: 'accept', decision: 'accept', editsLeft: k >= 3 && k < 7 ? 1 : undefined });
    land(repo, n, tl);
    mediumItems += 1;
  }
  // the items the engine took and did not merge: three given back (the first at Plan), one stopped
  const unmerged = [
    { n: 220, repo: A, t: T('2027-01-17T10:00:00Z'), need: 'network', where: 'plan', points: 0.1, builds: 0, plan: 0.1 },
    { n: 221, repo: B, t: T('2027-01-23T10:00:00Z'), need: 'tool', where: 'build', points: 0.08, builds: 3 },
    { n: 222, repo: A, t: T('2027-01-26T10:00:00Z'), need: 'large', where: 'build', points: 0.08, builds: 3 },
  ];
  for (const u of unmerged) {
    planned(u.repo, u.n, u.t - 3 * H, 'medium');
    visit(u.repo, u.n, u.t - 2.5 * H, 'plan', 'write', u.plan || 0.04, cache);
    for (let v = 0; v < u.builds; v += 1) visit(u.repo, u.n, u.t - 2 * H + v * 0.1 * H, 'build', 'task', 0.02, cache);
    add(u.repo, u.n, 'given-back', u.t, { where: u.where, need: u.need, points: u.points });
  }
  const stoppedAt = T('2027-01-28T09:00:00Z');
  planned(A, 223, stoppedAt - 6 * H, 'medium');
  visit(A, 223, stoppedAt - 5.9 * H, 'plan', 'write', 0.05, cache);
  for (let v = 0; v < 4; v += 1) visit(A, 223, stoppedAt - 5 * H + v * 0.1 * H, 'build', 'task', 0.025, cache);
  visit(A, 223, stoppedAt - 1 * H, 'review', 'read', 0.05, cache);
  add(A, 223, 'stopped', stoppedAt);

  // ---- items outside the window that wait: a small and a medium item taken before it, their questions open now ----
  planned(A, 310, T('2027-01-05T09:00:00Z'), 'small', { mode: 'named' });
  hold(A, 310, END - 3 * H, null, { station: 'accept', reason: 'accept' });
  hold(A, 310, END - 2 * H, null, { reason: 'guarded-file' });
  for (const n of [311, 312]) planned(A, n, T('2027-01-06T09:00:00Z'), 'small', { mode: 'named' });
  planned(A, 300, T('2027-01-03T09:00:00Z'), 'medium', { mode: 'named' });
  for (let i = 0; i < 6; i += 1) {
    const text = i < 2 ? 'The engine cannot go on.\nThe builder says, not checked: jq is not on this machine' : 'a question';
    hold(A, 300, END - (5 + i * 0.1) * H, null, { station: 'build', reason: 'gap', text });
  }

  // ---- the session lane's items: refused by the engine, then built in a session ----
  const refuse = (repo, n, t, reason) => add(repo, n, 'refused', t, { reason });
  const lane = [
    { n: 401, repo: A, size: 'size:low', r: T('2027-01-14T08:00:00Z'), reason: 'screen-path', wait: 3 * H, release: '99.0.0' },
    { n: 402, repo: B, size: 'size:low', r: T('2027-01-16T08:00:00Z'), reason: 'screen-path', wait: 3 * H, release: '99.0.0' },
    { n: 403, repo: A, size: 'size:low', r: T('2027-01-18T08:00:00Z'), reason: 'no-write-path', wait: 26 * H, release: '99.0.0' },
    { n: 131, repo: B, size: 'size:low', r: START + H + 31 * 12 * H + H + 60000, reason: 'screen-path', wait: 3 * H, release: '6.100.0' },
    { n: 220, repo: A, size: 'size:medium', r: unmerged[0].t + 60000, reason: 'large', wait: 31 * H, release: '99.0.0' },
    { n: 221, repo: B, size: 'size:medium', r: unmerged[1].t + 60000, reason: 'large', wait: 3 * H, release: '99.0.0' },
    { n: 222, repo: A, size: 'size:medium', r: unmerged[2].t + 60000, reason: 'large', wait: 3 * H, release: '6.100.0' },
  ];
  // the other items the door left for the session lane, refused a little before now so none has waited a day: 24 in all, by reason
  const leftOver = [...Array(11).fill('screen-path'), ...Array(4).fill('no-write-path'), 'set-aside', 'body-too-long'];
  leftOver.forEach((reason, i) => refuse(repoOf(i), 600 + i, END - (1 + i * 0.1) * H, reason));
  for (const e of lane) { refuse(e.repo, e.n, e.r, e.reason); e.closedAt = iso(e.r + e.wait + 2 * H); e.claimedAt = iso(e.r + e.wait); }

  // ---- the failing base: found on main in o/a, cleared three hours later, a time with no question asked and seven items kept in place ----
  const asked = events.filter((e) => e.kind === 'held' && e.repo === A).map((e) => Date.parse(e.at));
  const spanOf = 3 * H + 10 * 60000;
  const itemsOf = () => {
    const out = new Map();
    for (const e of events) {
      if (e.repo !== A || e.item === null) continue;
      const f = out.get(e.item) || { taken: null, ended: null, holds: [] };
      out.set(e.item, f);
      const t = Date.parse(e.at);
      if (e.kind === 'planned') f.taken = t;
      if (e.kind === 'stopped' || (e.kind === 'finished' && e.step === 'land')) f.ended = f.ended === null ? t : Math.min(f.ended, t);
      if (e.kind === 'held') f.holds.push({ from: t, to: Infinity });
      if (e.kind === 'decided' || e.kind === 'stopped' || e.kind === 'given-back') for (const h of f.holds) if (h.to === Infinity && h.from < t) h.to = t;
    }
    return out;
  };
  const items = [...itemsOf().values()].filter((f) => f.taken !== null);
  let episode = null;
  let best = null;
  for (let s = T('2027-01-14T00:00:00Z'); s < T('2027-01-28T00:00:00Z') && episode === null; s += 0.5 * H) {
    const e = s + spanOf;
    if (asked.some((t) => t >= s && t <= e)) continue;
    const kept = items.filter((f) => f.taken <= e && (f.ended === null || f.ended >= s) && !f.holds.some((h) => h.from < s && h.to > s)).length;
    if (kept === 7) episode = s;
    if (kept !== 7 && (best === null || Math.abs(kept - 7) < best.gap)) best = { s, gap: Math.abs(kept - 7), kept };
  }
  if (episode === null && best !== null) episode = best.s;
  if (episode === null) throw new Error('route-walk5: no time for the failing base');
  add(A, null, 'waiting', episode, { reason: 'setup', cause: 'base-failed', changed: 'main', failure: 'tests', base: BASE_FAILED, lastPassed: LAST_PASSED, failingTests: 2 });
  add(A, null, 'cleared', episode + spanOf, { reason: 'setup', cause: 'base-failed', base: BASE_FAILED });
  for (const e of opts.extra || []) events.push({ v: 2, key: 'k' + (seq += 1), order: null, account: 'a1', ...e });

  // ---- the engine folder ----
  const root = scratchDir('route-walk5-');
  const dir = path.join(root, 'engine');
  const engineDir = path.join(root, 'plugin-engine');
  fs.mkdirSync(dir);
  fs.mkdirSync(engineDir);
  events.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
  fs.writeFileSync(path.join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'weights.json'), JSON.stringify(WEIGHTS));
  const small = Array(10).fill(1.918);
  fs.writeFileSync(path.join(dir, 'baseline.json'), JSON.stringify({
    v: 1, median: baseline.median(small), date: '2026-11-30', rule: baseline.RULE, weights: WEIGHTS.measured, thin: small.length < baseline.THIN_BELOW, skipped: [],
    records: small.map((p, i) => ({ record: i + 1, pr: i + 1, mergedAt: '2026-11-29T00:00:00Z', runId: 'r' + i, sessionId: 's' + i, points: p, tokens: { sonnet: { input: 0, output: 1, cacheWrite: 0, cacheRead: 0 } }, unattributedTokens: {}, sessionRuns: 1, attributedPoints: p, unattributedPoints: 0, unweighted: [] })),
  }));
  const fixRun = (extra) => ({ issue: 6990, pr: 7001, head: 'abc', ...extra });
  fs.writeFileSync(path.join(dir, 'bases.json'), JSON.stringify({ v: 1, repos: { [A]: { lastPass: null, failing: null, ...(opts.passes ? { passes: opts.passes } : {}), ...(opts.noFixRuns ? {} : { fixRuns: { 6990: (opts.fixRows || [{}]).map((r, i) => fixRun({ pr: 7001 + i, ...r })) } }) }, [B]: { lastPass: null, failing: null } } }));
  if (!opts.noMediumBaseline) {
    const records = Array.from({ length: 30 }, (_, i) => ({ record: 6000 + i, pr: 6100 + i, mergedAt: '2026-12-10T00:00:00Z', points: 5.2 }));
    fs.writeFileSync(path.join(engineDir, 'baseline-medium.json'), JSON.stringify({
      v: 1, size: 'size:medium', median: 5.2, count: 30, date: '2026-12-18', rule: baseline.ruleFor('size:medium'),
      weights: opts.mediumBaselineWeights || WEIGHTS.measured, thin: false, records, skipped: [],
    }));
  }
  const entry = (runs, extra = {}) => ({ hash: 'h', scored: ['x'], files: { x: 'y' }, runs, ...extra });
  const run = (date, items, points) => ({ date, items, of: 17, passes: 10, points });
  fs.writeFileSync(path.join(engineDir, 'scored.json'), JSON.stringify({
    v: 2,
    routes: { small: entry([run('2027-01-05', 'small', 1.8)]), medium: entry([run('2027-01-10', 'medium', 6.2), ...(opts.extraScore ? [run('2027-01-10', 'medium', opts.extraScore)] : [])], { attempt: 2 }) },
    history: {
      small: [entry([run('2027-01-05', 'medium', 3.7)])],
      medium: [entry([run('2027-01-14', 'medium', 6.2), run('2027-01-15', 'medium', 6.2)])],
    },
  }));

  // ---- the fake GitHub ----
  const calls = [];
  const holdsSetting = (repo) => !(opts.noSetting || []).includes(repo) && !(opts.oneRepo && repo === B);
  const history = (nodes) => ({ stdout: JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main', target: { history: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } } } }), failure: null, status: null });
  const out = (stdout) => ({ stdout, failure: null, status: null });
  const claimsOf = (repo) => lane.filter((e) => e.repo === repo);
  const issueEvents = (n) => {
    if (n === 6990) return [{ id: 1, event: 'labeled', label: { name: 'ready' }, actor: { login: 'x' }, created_at: iso(episode + 40 * 60000) }];
    if (n === 5120) return [{ id: 2, event: 'labeled', label: { name: 'edit-left' }, actor: { login: 'engine' }, created_at: iso(END - 2 * D) }];
    return [];
  };
  function api(repo) {
    return (args, call) => {
      calls.push({ repo, args, call });
      if (call === 'read the history of a file on main') {
        const p = args.find((a) => a.startsWith('path=')).slice(5);
        if (p === '.claude-tweaks/policy.yml') return history(holdsSetting(repo) ? [{ oid: 'p1', committedDate: repo === A ? '2027-01-09T10:00:00Z' : '2027-01-12T10:00:00Z', file: { object: { text: 'engine-takes-wider: on\n' } } }] : []);
        if (p === 'plugin/engine/scored.json') return history([{ oid: 's2', committedDate: repo === A ? '2027-01-20T00:00:00Z' : '2027-01-22T00:00:00Z', file: null }, { oid: 's0', committedDate: '2027-01-02T00:00:00Z', file: null }]);
        return history([{ oid: 'w1', committedDate: repo === A ? '2026-12-16T09:00:00Z' : '2026-12-20T09:00:00Z', file: { object: { text: 'name: engine sandbox (macOS)\n' } } }]);
      }
      if (call === 'search closed issues and their closing pull requests') {
        const nodes = claimsOf(repo).filter((e) => e.closedAt).map((e) => ({
          number: e.n, closedAt: e.closedAt, stateReason: 'COMPLETED', parent: null, labels: { nodes: [{ name: e.size }] },
          timelineItems: { nodes: [{ closer: { __typename: 'PullRequest', number: 9000 + e.n, merged: true, mergedAt: e.closedAt } }] }, comments: { nodes: [] },
        }));
        return out(JSON.stringify({ data: { search: { issueCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } }));
      }
      if (call === 'read the claims branch') return out(claimsOf(repo).map((e) => JSON.stringify({ sha: 'sha' + e.n, message: claimCommitMessage(e.n), date: e.claimedAt })).join('\n'));
      if (call === 'read the claim') {
        const n = Number(/sha(\d+)/.exec(args[0])[1]);
        const e = lane.find((x) => x.n === n);
        return out(JSON.stringify({ content: JSON.stringify({ runId: 'session-' + n, claimedAt: e.claimedAt, release: e.release }), sha: 's' }));
      }
      if (call === 'read the history of an issue') return out(issueEvents(Number(/issues\/(\d+)\/events/.exec(args[0])[1])).map((e) => JSON.stringify(e)).join('\n'));
      if (call === 'list open issues') {
        const nodes = repo === A ? [{ number: 5120, title: 't', labels: { nodes: [{ name: 'edit-left' }] }, parent: null, subIssues: { totalCount: 0 } }] : [];
        return out(JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }));
      }
      if (call === 'search issues') {
        const items = repo === A ? [{ number: 6990, body: 'The base fails.\n<!-- engine-base-failed a ' + BASE_FAILED.slice(0, 7) + ' main -->' }] : [];
        return out(JSON.stringify({ total_count: items.length, incomplete_results: false, items }));
      }
      if (call === 'list the runs of a workflow') {
        if (opts.checkRunsFail) return { stdout: null, failure: 'x', status: 502, error: 'HTTP 502' };
        const rows = repo === A ? [7100, 7101, 7102].map((n) => ({ conclusion: 'failure', event: 'pull_request', head_branch: 'b' + n, head_sha: 's' + n, display_title: 't', pull_requests: [{ number: n }], created_at: '2027-01-2' + (n - 7100) + 'T00:00:00Z' })) : [];
        if (repo === A) for (const sha of opts.mainRuns || []) rows.push({ conclusion: 'failure', event: 'push', head_branch: 'main', head_sha: sha, display_title: 'a change', pull_requests: [], created_at: '2027-01-24T00:00:00Z' });
        return out(JSON.stringify({ total_count: rows.length, workflow_runs: rows }));
      }
      if (call === 'list issues') return out('');
      throw new Error('route-walk5: no answer for ' + call);
    };
  }
  const createGithub = ({ slug }) => ({ api: api(slug), engineMatcher: () => (login) => login === 'engine' });
  return { root, dir, engineDir, createGithub, now: () => new Date(opts.now || END), calls, events, episode };
}

module.exports = { build, A, B, START, EARLIEST, END, BASE_FAILED };
