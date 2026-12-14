'use strict';
// The report's route window and file-history reader (#7029). The window is the stretch after the setting line
// `engine-takes-wider: on` is merged to main in every repository the engine serves: it starts at the later merge and
// ends 28 days on, or at the 20th medium land counted from the first merge, whichever is first. Each reader asks GitHub
// through `github.api(args, call)`; a failed read throws GithubError, and readWindow turns that into { state: 'unread' }.
const { GithubError, NoCredentialError, checkSlug } = require('./claim');
const pulls = require('./pulls');
const { parseFlatLines } = require('../policy-schema');
const baseline = require('./baseline');
const POLICY_PATH = '.claude-tweaks/policy.yml';
const WINDOW_MS = 28 * 24 * 60 * 60 * 1000;
const MEDIUM_LANDS = 20;

// True when the policy text holds the flat line `engine-takes-wider: on`.
function settingHolds(text) {
  return typeof text === 'string' && parseFlatLines(text)['engine-takes-wider'] === 'on';
}

const HISTORY_QUERY = 'query($owner:String!,$name:String!,$path:String!,$endCursor:String){ repository(owner:$owner,name:$name){ defaultBranchRef{ name target{ ... on Commit{ history(path:$path, first:100, after:$endCursor){ pageInfo{ hasNextPage endCursor } nodes{ oid committedDate file(path:$path){ object{ ... on Blob{ text } } } } } } } } } }';

// -> [{ sha, at, text }]: main's commits that touched `path`, oldest first, one paged GraphQL query for the lot (`at`: the commit date;
// `text`: the file as that commit left it, null where the commit deleted it or it is no text). Throws the client's error.
function fileHistory({ github, slug, path }) {
  checkSlug(slug);
  const what = `the history of ${path} at ${slug}`;
  const [owner, name] = slug.split('/');
  const rows = [];
  let cursor = null;
  for (;;) {
    const out = pulls.must(github, what, ['graphql', '-f', `query=${HISTORY_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `path=${path}`, ...(cursor === null ? [] : ['-f', `endCursor=${cursor}`])], 'read the history of a file on main');
    const page = pulls.json(what, out);
    const errors = page && Array.isArray(page.errors) ? page.errors : [];
    if (errors.length) throw new GithubError(what, errors.map((e) => (e && e.message) || 'an error').join('; ').replace(/\s+/g, ' '));
    const ref = page && page.data && page.data.repository && page.data.repository.defaultBranchRef;
    const history = ref && ref.target && ref.target.history;
    if (!history || !Array.isArray(history.nodes)) throw new GithubError(what, 'GitHub answered without the history');
    for (const n of history.nodes) {
      if (!n || typeof n.oid !== 'string' || typeof n.committedDate !== 'string') throw new GithubError(what, 'GitHub answered with a commit that has no sha or date');
      const blob = n.file && n.file.object;
      rows.push({ sha: n.oid, at: n.committedDate, text: blob && typeof blob.text === 'string' ? blob.text : null });
    }
    const info = history.pageInfo;
    if (!info || info.hasNextPage !== true) break;
    if (typeof info.endCursor !== 'string' || info.endCursor === '' || info.endCursor === cursor) throw new GithubError(what, 'GitHub said there is more history without a cursor to read it');
    cursor = info.endCursor;
  }
  return rows.reverse();
}

// -> { at, sha } | null: the oldest commit of `path` on main whose text `holds`, null when none does (a commit that deleted the file does not
// hold). Throws the client's error.
function firstCommitHolding({ github, slug, path, holds }) {
  for (const c of fileHistory({ github, slug, path })) if (c.text !== null && holds(c.text)) return { at: c.at, sha: c.sha };
  return null;
}

// merges: [{ repo, at|null }] one per repository; mediumLands: [{ repo, at }] -> the window (see the header).
function windowOf({ merges, mediumLands, now }) {
  const on = merges.filter((m) => m.at !== null && m.at !== undefined);
  if (on.length === 0) return { state: 'off' };
  if (on.length === 1 && merges.length >= 2) return { state: 'one', repo: on[0].repo, at: on[0].at };
  const times = on.map((m) => new Date(m.at).getTime());
  const start = Math.max(...times);
  const earliest = Math.min(...times);
  const repos = on.map((m) => m.repo);
  const lands = mediumLands.filter((l) => repos.includes(l.repo)).map((l) => new Date(l.at).getTime()).filter((t) => t >= earliest).sort((a, b) => a - b);
  let end = start + WINDOW_MS;
  if (lands.length >= MEDIUM_LANDS) end = Math.min(end, lands[MEDIUM_LANDS - 1]);
  const iso = (t) => new Date(t).toISOString();
  return { state: 'on', start: iso(start), earliest: iso(earliest), end: iso(end), open: new Date(now).getTime() <= end, repos };
}

// Reads each repository's setting merge, then windowOf. Any repository's read failing is { state: 'unread', reason }.
function readWindow({ githubFor, repos, mediumLands, now }) {
  const merges = [];
  for (const repo of repos) {
    try {
      const got = firstCommitHolding({ github: githubFor(repo), slug: repo, path: POLICY_PATH, holds: settingHolds });
      merges.push({ repo, at: got === null ? null : got.at });
    } catch (err) {
      if (err instanceof GithubError || err instanceof NoCredentialError) return { state: 'unread', reason: err.status ? `HTTP ${err.status}` : err.message };
      throw err;
    }
  }
  return windowOf({ merges, mediumLands, now });
}

// The route an item took: its planned event's `route`, small when it names none.
function routeOf(item) {
  const plan = item.events.find((e) => e.kind === 'planned');
  return plan && plan.route === 'medium' ? 'medium' : 'small';
}

// True when any of the item's events carries an order: the item is a part of one.
const isPart = (item) => item.events.some((e) => e.order !== null && e.order !== undefined);

const sum = (list) => list.reduce((s, x) => s + x, 0);
const ratio = (n, d) => (d > 0 ? n / d : null);
const BUILD_SIDE = new Set(['plan', 'build', 'test', 'review']);
const isHold = (e) => e.kind === 'held';
const endsHold = (e) => e.kind === 'decided' || e.kind === 'stopped';
const GUARD = { small: { limit: 1 / 10, stoppedCounts: false }, medium: { limit: 1 / 5, stoppedCounts: true } };

// A held event's wait in ms: to the item's next decided or stopped event, to `nowMs` while none came. { ms, open }.
function waitOf(events, i, nowMs) {
  const end = events.slice(i + 1).find(endsHold);
  return end ? { ms: Date.parse(end.at) - Date.parse(events[i].at), open: false } : { ms: nowMs - Date.parse(events[i].at), open: true };
}

// One route's column: `items` are the facts taken on the route inside the window; `laneIn` the session lane's entries of the
// route inside it (null when the lane was not read); `base` the route's baseline median or null.
function columnOf({ route, items, laneIn, laneGiven, base, valueOf, totalOf, workerEvents, nowMs }) {
  const merged = items.filter((f) => f.merged);
  const spend = sum(items.map(totalOf));
  const spendPerMerged = ratio(spend, merged.length);
  const bar = base === null ? null : base / 5;
  const laneMerged = laneIn === null ? null : laneIn.length;
  const both = laneMerged === null || base === null ? null : ratio(spend + base * laneMerged, merged.length + laneMerged);
  const givenBack = items.filter((f) => f.events.some((e) => e.kind === 'given-back'));
  const stopped = items.filter((f) => f.stopped);
  const rule = GUARD[route];
  const guarded = rule.stoppedCounts ? new Set([...givenBack, ...stopped]) : new Set(givenBack);
  const events = items.flatMap((f) => f.events);
  const holds = items.flatMap((f) => f.events.map((e, i) => [e, i, f]).filter(([e]) => isHold(e)));
  const per = (n) => ratio(n, merged.length);
  const countHolds = (fn) => holds.filter(([e]) => fn(e)).length;
  const buildSide = countHolds((e) => e.reason !== 'accept' && e.reason !== 'guarded-file' && BUILD_SIDE.has(e.station));
  const editsLeft = events.filter((e) => e.kind === 'decided' && e.decision === 'accept' && typeof e.editsLeft === 'number' && e.editsLeft >= 1).length;
  const together = per(buildSide + editsLeft);
  const waits = holds.map(([e, i, f]) => waitOf(f.events, i, nowMs));
  const finishedWorker = events.filter((e) => e.kind === 'finished' && workerEvents({ events: [e] }).length > 0);
  const ceilings = {};
  for (const e of finishedWorker) {
    const c = ceilings[e.station] || (ceilings[e.station] = { ceiling: 0, of: 0 });
    c.of += 1;
    if (e.outcome === 'ceiling') c.ceiling += 1;
  }
  let dearest = null;
  for (const f of items) {
    const points = totalOf(f);
    if (dearest === null || points > dearest.points) dearest = { key: f.key, points };
  }
  let cacheShare = null;
  if (route === 'medium') {
    let read = 0;
    let all = 0;
    for (const e of events) {
      if (!e.worker) continue;
      for (const t of Object.values(require('./report').blockTokens(e.worker))) { read += t.cacheRead; all += t.input + t.cacheWrite + t.cacheRead; }
    }
    cacheShare = ratio(read, all);
  }
  return {
    engineMerged: merged.length,
    laneMerged,
    laneOlder: laneIn === null ? null : laneIn.filter((x) => x.olderRelease === true).length,
    laneGivenBack: laneGiven,
    medianPoints: baseline.median(merged.map(totalOf)),
    spendPerMerged, baseline: base, bar,
    barVerdict: bar === null || spendPerMerged === null ? null : (spendPerMerged <= bar ? 'met' : 'missed'),
    bothLanes: both,
    taken: items.length, givenBack: givenBack.length, stopped: stopped.length,
    guard: { count: guarded.size, of: items.length, limit: rule.limit, met: items.length === 0 ? null : guarded.size / items.length <= rule.limit },
    questions: {
      all: per(holds.length), accept: per(countHolds((e) => e.reason === 'accept')), guarded: per(countHolds((e) => e.reason === 'guarded-file')),
      buildSide: per(buildSide), editsLeft: per(editsLeft),
      together: route === 'medium' ? together : null,
      togetherVerdict: route === 'medium' && together !== null ? (together <= 0.9 ? 'met' : 'missed') : null,
    },
    waiting: { now: waits.filter((x) => x.open).length, medianMs: baseline.median(waits.map((x) => x.ms)) },
    ceilings,
    readsCut: events.filter((e) => e.kind === 'finished' && e.station === 'review' && e.step === 'read' && (e.left !== undefined && e.left !== null || e.worker && e.worker.left !== undefined && e.worker.left !== null)).length,
    dearest, cacheShare,
  };
}

// facts: report.js decode's `facts`; window: a windowOf result (any state but 'on' gives null); small, medium: each route's baseline
// (an object with a numeric `median`, anything else is no baseline); lane: Task 4's lane or { notRead }. Points come in through
// valueOf/totalOf/workerEvents, made by report.js.
function routeFigures({ facts, window, valueOf, totalOf, workerEvents, small, medium, lane, now }) {
  if (!window || window.state !== 'on') return null;
  const start = Date.parse(window.start);
  const earliest = Date.parse(window.earliest);
  const end = Date.parse(window.end);
  const nowMs = Date.parse(now);
  const taken = [...facts.items.values()].filter((f) => f.takenAt !== null);
  const inRoute = (route) => taken.filter((f) => {
    if (routeOf(f) !== route) return false;
    const t = Date.parse(f.takenAt);
    return t <= end && (route === 'small' ? t >= start : t >= earliest && window.repos.includes(f.repo));
  });
  const laneIn = (route) => {
    if (!lane || lane.notRead !== undefined) return null;
    const from = route === 'small' ? start : earliest;
    return ((lane.bySize || {})[route] || []).filter((x) => {
      const t = Date.parse(x.closedAt);
      const repo = String(x.key).split('#')[0];
      return t >= from && t <= end && (route === 'small' || window.repos.includes(repo));
    });
  };
  const baseOf = (b) => (b && typeof b.median === 'number' ? b.median : null);
  // lane.givenBack: the items the engine gave back, merged by the session lane or still open; they belong to the route the engine took them on
  const givenIn = (route) => {
    if (!lane || lane.notRead !== undefined) return null;
    const keys = new Set(inRoute(route).map((f) => f.key));
    return (lane.givenBack || []).filter((x) => keys.has(x.key)).length;
  };
  const column = (route, base) => columnOf({ route, items: inRoute(route), laneIn: laneIn(route), laneGiven: givenIn(route), base: baseOf(base), valueOf, totalOf, workerEvents, nowMs });
  const parts = new Set([...inRoute('small'), ...inRoute('medium')].filter(isPart).map((f) => f.key)).size;
  return { small: column('small', small), medium: column('medium', medium), parts };
}

module.exports = { routeOf, isPart, routeFigures, settingHolds, fileHistory, firstCommitHolding, windowOf, readWindow, POLICY_PATH };
