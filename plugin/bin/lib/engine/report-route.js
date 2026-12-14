'use strict';
// The report's route window and file-history reader (#7029). The window is the stretch after the setting line
// `engine-takes-wider: on` is merged to main in every repository the engine serves: it starts at the later merge and
// ends 28 days on, or at the 20th medium land counted from the first merge, whichever is first. Each reader asks GitHub
// through `github.api(args, call)`; a failed read throws GithubError, and readWindow turns that into { state: 'unread' }.
const { GithubError, NoCredentialError, checkSlug } = require('./claim');
const pulls = require('./pulls');
const { parseFlatLines } = require('../policy-schema');
const baseline = require('./baseline');
const { sessionClaims } = require('./claim-history');
const { isOlderRelease } = require('../issues/claims');
const { isReleaseVersion } = require('../plugin-version');
const { markerNeed, lastLine } = require('./given-back-marker');
const { parseBaseFailedMarker } = require('./base-failed-marker');
const baseState = require('./base-state');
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

const LANE_QUERY = 'query($q:String!,$endCursor:String){ search(query:$q, type:ISSUE, first:50, after:$endCursor){ pageInfo{ hasNextPage endCursor } nodes{ ... on Issue{ number closedAt stateReason parent{ number } labels(first:20){ nodes{ name } } timelineItems(itemTypes:[CLOSED_EVENT], last:1){ nodes{ ... on ClosedEvent{ closer{ __typename ... on PullRequest{ number merged mergedAt } } } } } comments(last:100){ nodes{ body author{ login } } } } } } }';
const SIZE_OF = { 'size:low': 'small', 'size:medium': 'medium' };

// One repository's closed-as-completed issues since `since` (a date), paged: -> [issue node]. Throws the client's error.
function closedIssues({ github, slug, since }) {
  checkSlug(slug);
  const what = `the closed issues of ${slug}`;
  const q = `repo:${slug} is:issue is:closed reason:completed closed:>=${String(since).slice(0, 10)}`;
  const nodes = [];
  let cursor = null;
  for (;;) {
    const out = pulls.must(github, what, ['graphql', '-f', `query=${LANE_QUERY}`, '-f', `q=${q}`, ...(cursor === null ? [] : ['-f', `endCursor=${cursor}`])], 'search closed issues and their closing pull requests');
    const page = pulls.json(what, out);
    const errors = page && Array.isArray(page.errors) ? page.errors : [];
    if (errors.length) throw new GithubError(what, errors.map((e) => (e && e.message) || 'an error').join('; ').replace(/\s+/g, ' '));
    const search = page && page.data && page.data.search;
    if (!search || !Array.isArray(search.nodes)) throw new GithubError(what, 'GitHub answered without the search');
    nodes.push(...search.nodes.filter((n) => n && Number.isInteger(n.number)));
    const info = search.pageInfo;
    if (!info || info.hasNextPage !== true) break;
    if (typeof info.endCursor !== 'string' || info.endCursor === '' || info.endCursor === cursor) throw new GithubError(what, 'GitHub said there is more without a cursor to read it');
    cursor = info.endCursor;
  }
  return nodes;
}

// The session lane's merges from GitHub (#7029): per repository, the issues closed as completed whose closer is a merged pull request,
// closed in [since, until], sized `size:low` or `size:medium`, and not merged by the engine (`engineMerged`: a Set of `${slug}#${number}` keys).
// -> { bySize: { small, medium }, givenBack } | { notRead: reason }; an entry is { key, number, closedAt, order, olderRelease, givenBack }.
// Given back: the key is in `givenBackKeys`, or an engine comment's last line is the issue's marker (only the last 100 comments are read, the
// event still counts older ones). `givenBack` lists every given-back key of a repository in the window that the engine did not merge, closed or open.
// olderRelease: the issue's claim has no release or an older one than `engineRelease`; null when the claims could not be read.
function readLane({ githubFor, repos, since, until, engineMerged, givenBackKeys, engineRelease }) {
  const merged = new Set(engineMerged);
  const given = new Set(givenBackKeys);
  const sinceMs = Date.parse(since);
  const untilMs = Date.parse(until);
  if (Number.isNaN(sinceMs) || Number.isNaN(untilMs)) throw new TypeError(`readLane: since and until must be dates, got ${JSON.stringify(since)} and ${JSON.stringify(until)}`);
  const bySize = { small: [], medium: [] };
  const givenBack = [];
  for (const repo of repos) {
    const github = githubFor(repo);
    let nodes;
    try {
      nodes = closedIssues({ github, slug: repo, since });
    } catch (err) {
      if (err instanceof GithubError || err instanceof NoCredentialError) return { notRead: err.status ? `HTTP ${err.status}` : err.message };
      throw err;
    }
    let claims = null; // issue number -> the newest claim, null when unread
    const claimsOf = () => {
      if (claims !== null) return claims;
      try {
        claims = new Map();
        for (const c of sessionClaims(github, repo, { since })) if (!claims.has(c.issue)) claims.set(c.issue, c);
      } catch (err) {
        if (err instanceof GithubError || err instanceof NoCredentialError) claims = false;
        else throw err;
      }
      return claims;
    };
    const repoName = repo.split('/')[1];
    const isMine = pulls.engineMatcher(github, repo);
    const seen = new Set();
    for (const n of nodes) {
      const key = `${repo}#${n.number}`;
      const closer = n.timelineItems && Array.isArray(n.timelineItems.nodes) && n.timelineItems.nodes[0] && n.timelineItems.nodes[0].closer;
      const size = (n.labels && Array.isArray(n.labels.nodes) ? n.labels.nodes : []).map((l) => SIZE_OF[l && l.name]).find(Boolean);
      const closedMs = Date.parse(n.closedAt);
      if (!size || merged.has(key) || !closer || closer.__typename !== 'PullRequest' || closer.merged !== true || !(closedMs >= sinceMs && closedMs <= untilMs)) continue;
      const comments = n.comments && Array.isArray(n.comments.nodes) ? n.comments.nodes : [];
      let marked;
      try {
        marked = comments.some((c) => c && c.author && isMine(c.author.login) && markerNeed(lastLine(c.body), repoName, n.number) !== null);
      } catch (err) { // the engine's own account is read on the first comparison
        if (err instanceof GithubError || err instanceof NoCredentialError) return { notRead: err.status ? `HTTP ${err.status}` : err.message };
        throw err;
      }
      const isGiven = given.has(key) || marked;
      const all = claimsOf();
      const claim = all === false ? undefined : all.get(n.number);
      let older = null;
      if (all !== false) older = !claim || !isReleaseVersion(claim.release) || !isReleaseVersion(engineRelease) ? true : isOlderRelease(claim.release, engineRelease);
      const entry = { key, number: n.number, closedAt: n.closedAt, order: n.parent && Number.isInteger(n.parent.number) ? n.parent.number : null, olderRelease: older, givenBack: isGiven };
      bySize[size].push(entry);
      seen.add(key);
      if (isGiven) givenBack.push({ ...entry });
    }
    // a given-back item the search did not return (its issue is still open, or closed some other way) counts only as given back
    for (const key of given) {
      if (seen.has(key) || merged.has(key) || key.split('#')[0] !== repo) continue;
      givenBack.push({ key, number: Number(key.split('#')[1]), closedAt: null, order: null, olderRelease: null, givenBack: true });
    }
  }
  return { bySize, givenBack };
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

const landAtOf = (f) => {
  const land = f.events.find((e) => e.kind === 'finished' && e.station === 'merge' && e.step === 'land' && e.outcome === 'passed');
  return land ? Date.parse(land.at) : null;
};
const verdict = (ok) => (ok === null ? null : (ok ? 'met' : 'not met'));

// A hold ends at the item's next decided, stopped or given-back event; with none it is open, and runs to `nowMs`.
function waitOf(events, i, nowMs) {
  const end = events.slice(i + 1).find((e) => endsHold(e) || e.kind === 'given-back');
  return end ? { ms: Date.parse(end.at) - Date.parse(events[i].at), open: false } : { ms: nowMs - Date.parse(events[i].at), open: true };
}

// The columns that need nothing but the items: merged count, spend and the median of the merged items' spend.
function basicsOf({ items, landed, totalOf }) {
  return { engineMerged: landed.length, medianPoints: baseline.median(landed.map(totalOf)), spendPerMerged: ratio(sum(items.map(totalOf)), landed.length) };
}

// One route's column. `items`: the route's window set; `landed`: those whose land time is inside [from, end]; `from`/`end`: ms;
// `laneIn`: the session lane's entries of the route inside it (null when the lane was not read); `base`: the route's baseline median or null.
function columnOf({ route, items, openHolds, landed, from, end, laneIn, laneGiven, base, totalOf, workerEvents, blockTokens, nowMs }) {
  const spend = sum(items.map(totalOf));
  const basics = basicsOf({ items, landed, totalOf });
  const spendPerMerged = basics.spendPerMerged;
  const bar = base === null ? null : base / 5;
  const laneMerged = laneIn === null ? null : laneIn.length;
  const both = laneMerged === null || base === null ? null : ratio(spend + base * laneMerged, landed.length + laneMerged);
  const givenBack = items.filter((f) => f.events.some((e) => e.kind === 'given-back'));
  const stopped = items.filter((f) => f.stopped);
  const rule = GUARD[route];
  const guarded = rule.stoppedCounts ? new Set([...givenBack, ...stopped]) : new Set(givenBack);
  const events = items.flatMap((f) => f.events);
  // every hold of the route's items; the ones asked inside the window are the questions, the ones still open at now wait
  const allHolds = items.flatMap((f) => f.events.map((e, i) => [e, i, f]).filter(([e]) => isHold(e)));
  const holds = allHolds.filter(([e]) => Date.parse(e.at) >= from && Date.parse(e.at) <= end);
  const per = (n) => ratio(n, landed.length);
  const countHolds = (fn) => holds.filter(([e]) => fn(e)).length;
  const buildSide = countHolds((e) => e.reason !== 'accept' && e.reason !== 'guarded-file' && BUILD_SIDE.has(e.station));
  const editsLeft = events.filter((e) => e.kind === 'decided' && e.decision === 'accept' && typeof e.editsLeft === 'number' && e.editsLeft >= 1 && Date.parse(e.at) >= from && Date.parse(e.at) <= end).length;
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
      for (const t of Object.values(blockTokens(e.worker))) { read += t.cacheRead; all += t.input + t.cacheWrite + t.cacheRead; }
    }
    cacheShare = ratio(read, all);
  }
  const hasLeft = (x) => x !== undefined && x !== null;
  return {
    spend,
    engineMerged: basics.engineMerged,
    laneMerged,
    laneOlder: laneIn === null ? null : laneIn.filter((x) => x.olderRelease === true).length,
    laneGivenBack: laneGiven,
    laneGivenMerged: laneIn === null ? null : laneIn.filter((x) => x.givenBack === true && items.some((f) => f.key === x.key)).length,
    medianPoints: basics.medianPoints,
    spendPerMerged, baseline: base, bar,
    barVerdict: bar === null || spendPerMerged === null ? null : verdict(spendPerMerged <= bar),
    bothLanes: both,
    taken: items.length, givenBack: givenBack.length, stopped: stopped.length,
    guard: { count: guarded.size, of: items.length, limit: rule.limit, verdict: items.length === 0 ? null : verdict(guarded.size / items.length <= rule.limit) },
    questions: {
      all: per(holds.length), accept: per(countHolds((e) => e.reason === 'accept')), guarded: per(countHolds((e) => e.reason === 'guarded-file')),
      buildSide: per(buildSide), editsLeft: per(editsLeft),
      together: route === 'medium' ? together : null,
      togetherVerdict: route === 'medium' && together !== null ? verdict(together <= 0.9) : null,
    },
    waiting: { now: openHolds, medianMs: baseline.median(waits.map((x) => x.ms)) },
    ceilings,
    readsCut: events.filter((e) => e.kind === 'finished' && e.station === 'review' && e.step === 'read' && (hasLeft(e.left) || (e.worker && hasLeft(e.worker.left)))).length,
    dearest, cacheShare,
  };
}

// facts: report.js decode's `facts`; window: a windowOf result (any state but 'on' gives null); small, medium: each route's baseline
// (an object with a numeric `median`, anything else is no baseline); lane: Task 4's lane or { notRead }. Points and tokens come in through
// totalOf/workerEvents/blockTokens, made by report.js. An item is in a route's set when it was taken or landed inside
// [from, window.end] (from: window.start for small, window.earliest for medium, medium only in window.repos); it counts as merged when it landed there.
// `parts` is a reduced column over the part-items of both sets: { engineMerged, laneMerged, medianPoints, spendPerMerged }.
function routeFigures({ facts, window, totalOf, workerEvents, blockTokens, small, medium, lane, now }) {
  if (!window || window.state !== 'on') return null;
  const bounds = { small: Date.parse(window.start), medium: Date.parse(window.earliest) };
  const end = Date.parse(window.end);
  const nowMs = Date.parse(now);
  const planned = [...facts.items.values()].filter((f) => f.takenAt !== null);
  const within = (t, from) => t !== null && t >= from && t <= end;
  const setOf = (route) => {
    const from = bounds[route];
    const items = planned.filter((f) => routeOf(f) === route && (route === 'small' || window.repos.includes(f.repo))
      && (within(Date.parse(f.takenAt), from) || within(landAtOf(f), from)));
    // a hold still open at now waits whatever its time, on any item of the route
    const openHolds = planned.filter((f) => routeOf(f) === route && (route === 'small' || window.repos.includes(f.repo)))
      .reduce((n, f) => n + f.events.filter((e, i) => isHold(e) && waitOf(f.events, i, nowMs).open).length, 0);
    return { items, openHolds, landed: items.filter((f) => within(landAtOf(f), from)), from };
  };
  const laneRead = Boolean(lane) && lane.notRead === undefined;
  const laneIn = (route) => {
    if (!laneRead) return null;
    return ((lane.bySize || {})[route] || []).filter((x) => {
      const repo = String(x.key).split('#')[0]; // lane keys are `${slug}#${number}`, the slug facts use
      return within(Date.parse(x.closedAt), bounds[route]) && (route === 'small' || window.repos.includes(repo));
    });
  };
  const baseOf = (b) => (b && typeof b.median === 'number' ? b.median : null);
  const sets = { small: setOf('small'), medium: setOf('medium') };
  // lane.givenBack: the items the engine gave back, merged by the session lane or still open; they belong to the route the engine took them on
  const givenIn = (route) => {
    if (!laneRead) return null;
    const keys = new Set(sets[route].items.map((f) => f.key));
    return (lane.givenBack || []).filter((x) => keys.has(x.key)).length;
  };
  const column = (route, base) => columnOf({ route, ...sets[route], end, laneIn: laneIn(route), laneGiven: givenIn(route), base: baseOf(base), totalOf, workerEvents, blockTokens, nowMs });
  const partItems = [...sets.small.items, ...sets.medium.items].filter(isPart);
  const partLanded = [...sets.small.landed, ...sets.medium.landed].filter(isPart);
  const partLane = laneRead ? [...laneIn('small'), ...laneIn('medium')].filter((x) => x.order !== null && x.order !== undefined).length : null;
  const parts = { ...basicsOf({ items: partItems, landed: partLanded, totalOf }), laneMerged: partLane };
  return { small: column('small', small), medium: column('medium', medium), parts };
}

const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const round1 = (x) => Math.round(x * 10) / 10;

// Settled reading 8: `the {route} route`, ` on the {items} items` when the runs' items differ from the route, `, attempt {n}` past the first,
// `, {count} run(s)` when more than one.
function scoringLabel(route, e) {
  const items = [...new Set(e.runs.map((x) => x.items))];
  let label = `the ${route} route`;
  if (items.length !== 1 || items[0] !== route) label += ` on the ${items.join(' and ')} items`;
  if (e.attempt > 1) label += `, attempt ${e.attempt}`;
  if (e.runs.length > 1) label += `, ${COUNT_WORDS[e.runs.length] || e.runs.length} runs`;
  return label;
}

// stamps: readStamps's result. Every entry of routes and history, each route's history (oldest first) before its current entry.
// points: the sum of the runs' points, null when none of them recorded any (a null run adds 0). -> { entries: [{ label, points }], total } | { notRead }.
function scoringFigures(stamps) {
  if (!stamps || stamps.ok !== true) return { notRead: stamps && stamps.error ? String(stamps.error) : 'scored.json is not read' };
  const entries = [];
  for (const route of Object.keys(stamps.routes)) {
    for (const e of [...(stamps.history[route] || []), stamps.routes[route]]) {
      const recorded = e.runs.filter((x) => typeof x.points === 'number');
      entries.push({ label: scoringLabel(route, e), points: recorded.length === 0 ? null : round1(sum(recorded.map((x) => x.points))) });
    }
  }
  return { entries, total: round1(sum(entries.map((e) => e.points || 0))) };
}

// medium: routeFigures' medium column; scoring: scoringFigures' result; mediumBase: report.js's tagged baseline. The all-in per item is what the
// engine spent building medium items, scoring them, and the medium items it gave back would have cost at the baseline median, over the medium
// items the engine took that either lane merged (its own merges plus the session lane's merges of items it gave back); the guard is half the baseline median. Any piece unread makes the figures that need it null.
function allInFigures({ medium, scoring, mediumBase, window }) {
  const base = mediumBase && typeof mediumBase.median === 'number' ? mediumBase.median : null;
  const scored = scoring && typeof scoring.total === 'number' ? scoring.total : null;
  const has = (x) => x !== null && x !== undefined;
  const givenBackCount = medium.givenBack;
  const givenBackCost = base === null ? null : round1(givenBackCount * base);
  const mergedByEither = has(medium.laneGivenMerged) ? medium.engineMerged + medium.laneGivenMerged : null;
  const total = scored === null || givenBackCost === null ? null : round1(medium.spend + scored + givenBackCost);
  const perItem = total === null ? null : ratio(total, mergedByEither);
  const guard = base === null ? null : base / 2;
  const judged = perItem !== null && guard !== null && !(window && window.open === false);
  return { building: medium.spend, scoring: scored, givenBackCost, givenBackCount, total, mergedByEither, perItem, guard, verdict: judged ? verdict(perItem <= guard) : null };
}

const SCORED_PATH = 'plugin/engine/scored.json';
const notReadOf = (err) => ({ notRead: err.status ? `HTTP ${err.status}` : err.message });
const isReadFault = (err) => err instanceof GithubError || err instanceof NoCredentialError;

// issues: [{ slug, number }] -> Map of `${slug}#${number}` to the time the issue was first labelled `ready` (null when never), or { notRead }.
function readyAtOf({ githubFor, issues }) {
  const out = new Map();
  for (const { slug, number } of issues) {
    try {
      const first = pulls.issueEvents(githubFor(slug), slug, number).filter((e) => e.event === 'labeled' && e.label === 'ready' && typeof e.createdAt === 'string')
        .reduce((a, e) => (a === null || Date.parse(e.createdAt) < Date.parse(a) ? e.createdAt : a), null);
      out.set(`${slug}#${number}`, first);
    } catch (err) {
      if (isReadFault(err)) return notReadOf(err);
      throw err;
    }
  }
  return out;
}

// The acts of the window the report counts besides merges: issues made ready, scores started (stamp runs dated in the window), stamp commits to main.
// Each is a number or { notRead }. window: a windowOf result in state 'on'.
function readOtherActs({ githubFor, repos, window, stamps, readyAt }) {
  const from = Date.parse(window.start);
  const to = Date.parse(window.end);
  const inWindow = (t) => t >= from && t <= to;
  const madeReady = readyAt instanceof Map ? [...readyAt.values()].filter((t) => t !== null && inWindow(Date.parse(t))).length : { notRead: readyAt.notRead };
  let scoresStarted;
  if (stamps && stamps.ok === true) {
    const days = Math.floor(from / 864e5) * 864e5;
    const runs = [...Object.values(stamps.routes), ...Object.values(stamps.history).flat()].flatMap((e) => e.runs);
    scoresStarted = runs.filter((x) => { const t = Date.parse(x.date); return t >= days && t <= to; }).length;
  } else {
    scoresStarted = { notRead: stamps && stamps.error ? String(stamps.error) : 'scored.json is not read' };
  }
  let stampsCommitted = 0;
  for (const repo of repos) {
    try {
      stampsCommitted += fileHistory({ github: githubFor(repo), slug: repo, path: SCORED_PATH }).filter((c) => inWindow(Date.parse(c.at))).length;
    } catch (err) {
      if (isReadFault(err)) { stampsCommitted = notReadOf(err); break; }
      throw err;
    }
  }
  return { madeReady, scoresStarted, stampsCommitted };
}

const DAY = 24 * 3600e3;
// Items stopped while held (a held event, then a decided 'stop' before any other decided) whose issue was labelled `set-aside` between the two.
// Only those items' histories are read, once each; a failed read makes the figure { notRead }.
function setAsideCount({ items, githubFor, inWindow }) {
  let n = 0;
  for (const f of items) {
    const evs = f.events;
    const stopAt = evs.findIndex((e, i) => e.kind === 'decided' && e.decision === 'stop' && evs.slice(0, i).some((h) => h.kind === 'held') && inWindow(e));
    if (stopAt < 0) continue;
    const heldAt = evs.slice(0, stopAt).reverse().find((e) => e.kind === 'held');
    if (evs.slice(evs.indexOf(heldAt) + 1, stopAt).some((e) => e.kind === 'decided')) continue;
    const [lo, hi] = [Date.parse(heldAt.at), Date.parse(evs[stopAt].at)];
    try {
      if (pulls.issueEvents(githubFor(f.repo), f.repo, f.number).some((e) => e.event === 'labeled' && e.label === 'set-aside' && Date.parse(e.createdAt) >= lo && Date.parse(e.createdAt) <= hi)) n += 1;
    } catch (err) {
      if (isReadFault(err)) return notReadOf(err);
      throw err;
    }
  }
  return n;
}
const NEED_LINE = 'The builder says, not checked: ';
const issues = require('./issues');
const files = require('./files');
const { REASON_WORDS, REASONS } = require('./door');
const { isOlderRelease: olderThan } = require('../issues/claims');
const { sessionClaims: readClaims } = require('./claim-history');
// the refusal reasons that leave an item for the session lane (door.js: every reason but the three that make it wait)
const SESSION_REASONS = new Set(REASONS.filter((r) => !['edit-left', 'blocked', 'part-not-merged'].includes(r)));
// [[text, n]], largest first, ties by text
const tally = (texts) => {
  const by = new Map();
  for (const t of texts) by.set(t, (by.get(t) || 0) + 1);
  return [...by].sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1));
};
const latestRefusal = (f) => f.events.filter((e) => e.kind === 'refused').reduce((a, e) => (a === null || Date.parse(e.at) >= Date.parse(a.at) ? e : a), null);

// The door block's figures for the route window (#7029); `lane` is readLane's result or { notRead }, `editLeftOpen` readEditLeft's list (or a count / { notRead }), `small`/`medium`
// the baselines. The given-back items are costed at each size's baseline median, never at a figure from the session lane's run. Text is kept as read: the render collapses it.
function doorFigures({ facts, window, lane, small, medium, editLeftOpen, claims, engineRelease, githubFor, now }) {
  if (!window || window.state !== 'on') return null;
  const { givenBackCounts } = require('./report'); // required late: report.js is the one that will require this file
  const from = Date.parse(window.start);
  const end = Date.parse(window.end);
  const inWindow = (e) => { const t = Date.parse(e.at); return t >= from && t <= end; };
  const items = [...facts.items.values()];
  const events = items.flatMap((f) => f.events).filter(inWindow);
  const counts = givenBackCounts(events);
  const base = (b) => (b && typeof b.median === 'number' ? b.median : null);
  const routed = (route) => items.filter((f) => routeOf(f) === route && f.events.some((e) => e.kind === 'given-back' && inWindow(e))).length;
  const cost = (n, b) => (b === null ? null : round1(n * b));
  const mediumCount = routed('medium');
  const smallCount = routed('small');
  const laneRead = Boolean(lane) && lane.notRead === undefined;
  const byKey = new Map(items.map((f) => [f.key, f]));
  const laneEntries = laneRead ? [...(lane.bySize.small || []), ...(lane.bySize.medium || [])] : [];
  const refused = laneEntries.map((x) => [x, byKey.has(x.key) ? latestRefusal(byKey.get(x.key)) : null]).filter(([, r]) => r !== null);
  const claimsRead = Array.isArray(claims);
  const waited = () => {
    const mine = (key) => claims.filter((c) => c.key === key).map((c) => Date.parse(c.claimedAt)).sort((a, b) => a - b);
    const waits = [];
    for (const f of items) {
      const refusals = f.events.filter((e) => e.kind === 'refused' && SESSION_REASONS.has(e.reason) && inWindow(e)).map((e) => Date.parse(e.at)).sort((a, b) => a - b);
      if (refusals.length === 0) continue;
      const claim = mine(f.key).find((t) => t >= refusals[0]);
      const since = claim === undefined ? refusals[refusals.length - 1] : refusals.filter((t) => t <= claim).pop();
      waits.push((claim === undefined ? Date.parse(now) : claim) - since);
    }
    const over = waits.filter((ms) => ms > DAY);
    const newest = claims.filter((c) => Date.parse(c.claimedAt) >= from && Date.parse(c.claimedAt) <= end).sort((a, b) => Date.parse(b.claimedAt) - Date.parse(a.claimedAt))[0];
    const older = newest === undefined ? null : !isReleaseVersion(newest.release) || !isReleaseVersion(engineRelease) ? true : olderThan(newest.release, engineRelease);
    return { count: over.length, longestMs: over.length ? Math.max(...over) : 0, lastClaimOlder: older };
  };
  const needWords = events.filter((e) => e.kind === 'held' && typeof e.text === 'string')
    .map((e) => e.text.split('\n').map((l) => l.trim()).find((l) => l.startsWith(NEED_LINE)))
    .filter((l) => l !== undefined).map((l) => files.collapse(l.slice(NEED_LINE.length), 200));
  return {
    laneByReason: laneRead ? tally(refused.map(([, r]) => REASON_WORDS[r.reason] || r.reason)) : { notRead: lane && lane.notRead },
    givenBack: { ...counts, mediumCount, smallCount, mediumCost: cost(mediumCount, base(medium)), smallCost: cost(smallCount, base(small)) },
    setAside: setAsideCount({ items, githubFor, inWindow }),
    unnamedNeeds: { count: needWords.length, words: tally(needWords) },
    editsLeft: events.filter((e) => e.kind === 'decided' && e.decision === 'accept' && typeof e.editsLeft === 'number').reduce((n, e) => n + e.editsLeft, 0),
    editIssuesOpen: Array.isArray(editLeftOpen) ? editLeftOpen.length : editLeftOpen,
    sentBackNotes: tally(events.filter((e) => e.kind === 'sent-back' && typeof e.note === 'string' && e.note !== '').map((e) => files.collapse(e.note, 200))),
    waitedOverDay: claimsRead ? waited() : { notRead: claims && claims.notRead },
  };
}

// -> [{ key: `${slug}#${issue}`, claimedAt, release }] (the session claims since `since`, one read per repository), or { notRead } when a read fails.
function readSessionClaims({ githubFor, repos, since }) {
  const out = [];
  for (const repo of repos) {
    try {
      for (const c of readClaims(githubFor(repo), repo, { since })) if (typeof c.claimedAt === 'string') out.push({ key: `${repo}#${c.issue}`, claimedAt: c.claimedAt, release: c.release });
    } catch (err) {
      if (isReadFault(err)) return notReadOf(err);
      throw err;
    }
  }
  return out;
}

// ---- yours to do, main failed in the engine, the sandbox check (#7029) ----
const WORKFLOW = 'engine-test-step.yml';
const WORKFLOW_PATH = `.github/workflows/${WORKFLOW}`;
const SANDBOX_JOB = 'engine sandbox (macOS)';

// bases: { dir } (the engine folder) or { notRead } -> { state } | { notRead }, base-state's own read.
function readBasesFor(bases) {
  if (!bases || bases.notRead !== undefined || typeof bases.dir !== 'string') return { notRead: (bases && bases.notRead) || 'bases.json is not given' };
  return baseState.readBasesChecked(bases.dir);
}

// The open edit-left issues with the time each got its (last) edit-left label: [{ repo, number, since }] or { notRead }.
// One list read per repository, one history read per issue.
function readEditLeft({ githubFor, repos }) {
  const out = [];
  for (const repo of repos) {
    try {
      const github = githubFor(repo);
      for (const i of issues.listOpenIssues(github, repo, { labels: ['edit-left'] }).issues.filter((x) => x.labels.includes('edit-left'))) {
        const at = pulls.issueEvents(github, repo, i.number).filter((e) => e.event === 'labeled' && e.label === 'edit-left' && typeof e.createdAt === 'string').map((e) => e.createdAt).sort().pop();
        out.push({ repo, number: i.number, since: at === undefined ? null : at });
      }
    } catch (err) {
      if (isReadFault(err)) return notReadOf(err);
      throw err;
    }
  }
  return out;
}

// "Yours to do, open now". editLeftOpen: readEditLeft's result; bases: { dir }; readyAt: readyAtOf's result. The failing-base issues open now are the ones
// bases.json names under `failing`, counted when readyAt holds no time for them (never made ready, or never asked about).
// -> { editLeft: [{ number, ageMs|null }] | { notRead }, failingOpenCount: n | { notRead } }
function yoursFigures({ editLeftOpen, bases, readyAt, now }) {
  const nowMs = Date.parse(now);
  const editLeft = Array.isArray(editLeftOpen)
    ? editLeftOpen.map((i) => ({ number: i.number, ageMs: typeof i.since === 'string' ? nowMs - Date.parse(i.since) : null }))
    : { notRead: editLeftOpen && editLeftOpen.notRead };
  const read = readBasesFor(bases);
  let failingOpenCount;
  if (read.notRead !== undefined) failingOpenCount = { notRead: read.notRead };
  else if (!(readyAt instanceof Map)) failingOpenCount = { notRead: readyAt && readyAt.notRead };
  else {
    failingOpenCount = Object.entries(read.state.repos)
      .filter(([repo, e]) => e && e.failing && Number.isInteger(e.failing.issue) && !readyAt.get(`${repo}#${e.failing.issue}`)).length;
  }
  return { editLeft, failingOpenCount };
}

const isBaseWait = (e) => e.kind === 'waiting' && e.cause === 'base-failed';
const isBaseClear = (e) => e.kind === 'cleared' && e.cause === 'base-failed';
const sha7 = (s) => String(s).slice(0, 7);
// When an item's place ended: its landing or its stop, null while it is open.
const endedAt = (f) => {
  const ends = f.events.filter((e) => e.kind === 'stopped' || (e.kind === 'decided' && e.decision === 'stop')).map((e) => Date.parse(e.at));
  const land = landAtOf(f);
  return [...ends, ...(land === null ? [] : [land])].reduce((a, t) => (a === null || t < a ? t : a), null);
};
// True when the item had a question open at `at`: a held event, with no decided, stopped or given-back event after it before then.
const heldAt = (f, at) => {
  const before = f.events.filter((e) => Date.parse(e.at) < at);
  const last = before.map((e, i) => (e.kind === 'held' ? i : -1)).reduce((a, i) => Math.max(a, i), -1);
  return last >= 0 && !before.slice(last + 1).some((e) => endsHold(e) || e.kind === 'given-back');
};

// One repository's failing-base issues, from ONE paged search of issue bodies for the engine's marker (open and closed): Map of the marker's sha to the issue number
// (the lowest when several carry it). Only a marker naming this repository counts. Throws the client's error.
function failingBaseIssues({ github, slug }) {
  checkSlug(slug);
  const what = `the failing-base issues of ${slug}`;
  const q = encodeURIComponent(`repo:${slug} is:issue in:body "engine-base-failed"`);
  const out = pulls.must(github, what, [`search/issues?q=${q}&per_page=100`, '--paginate', '-q', '.items[]'], 'search issues');
  const bySha = new Map();
  for (const l of String(out).split('\n').filter((x) => x.trim() !== '')) {
    const i = pulls.json(what, l);
    if (!i || !Number.isInteger(i.number) || i.pull_request || typeof i.body !== 'string') continue;
    for (const line of i.body.replace(/\r\n/g, '\n').split('\n')) {
      const m = parseBaseFailedMarker(line);
      if (m && m.repoName === slug.split('/')[1] && (!bySha.has(m.sha) || i.number < bySha.get(m.sha))) bySha.set(m.sha, i.number);
    }
  }
  return bySha;
}

// The failing-base episodes of the window (#7029), one row per episode. An episode runs from a repository's first base-failed `waiting` event, of any verdict
// (that is when bases.json's failing.since is set), to its `cleared` event (an open one to `now`, at most the window's end); its verdict is the last
// `changed` it was given, and only main and machine episodes count in mainChanged and machineChanged. The issue of an episode is the one whose marker names
// the sha7 of the base on any waiting event of the episode (one search per repository); none matches, and the row has no issue (number, rounds and points null).
// readyAfterMs: readyAt's time for the issue minus the episode's start (null when never, not read or no issue). rounds and points come from the issue's
// fixRuns rows (points: the sum of the numeric ones, null when no row has one). Items kept: items of the repository taken before the episode ended, not landed
// or stopped before it began and with no question open at its start; kept time is the episode's span; questions are the `held` events in it.
// -> { mainChanged, machineChanged, issues: [{ repo, number, readyAfterMs, rounds, points, itemsKept, keptMs, questions }] } | { notRead }
function failingDays({ facts, window, bases, readyAt, now, githubFor }) {
  const read = readBasesFor(bases);
  if (read.notRead !== undefined) return { notRead: read.notRead };
  if (!window || window.state !== 'on') return { mainChanged: 0, machineChanged: 0, issues: [] };
  const from = Date.parse(window.start);
  const to = Date.parse(window.end);
  const nowMs = Date.parse(now);
  const all = [...facts.events].filter((e) => typeof e.repo === 'string').sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const items = [...facts.items.values()].filter((f) => f.takenAt !== null).map((f) => ({ f, ended: endedAt(f), taken: Date.parse(f.takenAt) }));
  const out = { mainChanged: 0, machineChanged: 0, issues: [] };
  for (const repo of [...new Set(all.filter((e) => isBaseWait(e) || isBaseClear(e)).map((e) => e.repo))].sort()) {
    const episodes = [];
    let open = null;
    for (const e of all.filter((x) => x.repo === repo)) {
      if (isBaseWait(e)) {
        if (open === null) { open = { start: Date.parse(e.at), end: null, changed: e.changed, shas: new Set() }; episodes.push(open); }
        open.changed = e.changed;
        if (typeof e.base === 'string') open.shas.add(sha7(e.base));
      } else if (isBaseClear(e) && open !== null) { open.end = Date.parse(e.at); open = null; }
    }
    const inWindow = episodes.filter((ep) => ep.start >= from && ep.start <= to);
    if (inWindow.length === 0) continue;
    let bySha;
    try {
      bySha = failingBaseIssues({ github: githubFor(repo), slug: repo });
    } catch (err) {
      if (isReadFault(err)) return notReadOf(err);
      throw err;
    }
    const entry = read.state.repos[repo];
    for (const ep of inWindow) {
      if (ep.changed === 'main') out.mainChanged += 1;
      else if (ep.changed === 'machine') out.machineChanged += 1;
      const number = [...ep.shas].map((s) => bySha.get(s)).filter((n) => n !== undefined).sort((a, b) => a - b)[0] ?? null;
      const end = ep.end === null ? Math.min(nowMs, to) : ep.end;
      const stored = number !== null && entry && entry.fixRuns && Array.isArray(entry.fixRuns[String(number)]) ? entry.fixRuns[String(number)].filter((r) => r !== null && typeof r === 'object') : [];
      const pointed = stored.filter((r) => typeof r.points === 'number' && Number.isFinite(r.points));
      const ready = number !== null && readyAt instanceof Map ? readyAt.get(`${repo}#${number}`) : null;
      out.issues.push({
        repo, number,
        readyAfterMs: typeof ready === 'string' ? Date.parse(ready) - ep.start : null,
        rounds: number === null ? null : stored.length,
        points: pointed.length ? sum(pointed.map((r) => r.points)) : null,
        itemsKept: items.filter((x) => x.f.repo === repo && x.taken <= end && (x.ended === null || x.ended >= ep.start) && !heldAt(x.f, ep.start)).length,
        keptMs: end - ep.start,
        questions: all.filter((e) => e.kind === 'held' && e.repo === repo && Date.parse(e.at) >= ep.start && Date.parse(e.at) <= end).length,
      });
    }
  }
  return out;
}

// One repository's runs of the sandbox workflow created on or after `date`, paged: -> [run]. Throws the client's error.
function workflowRuns({ github, slug, date }) {
  checkSlug(slug);
  const what = `the runs of ${WORKFLOW} at ${slug}`;
  const out = pulls.must(github, what, [`repos/${slug}/actions/workflows/${WORKFLOW}/runs?created=>=${date}&per_page=100`, '--paginate', '-q', '.workflow_runs[]'], 'list the runs of a workflow');
  return String(out).split('\n').filter((l) => l.trim() !== '').map((l) => pulls.json(what, l)).filter((r) => r && typeof r === 'object');
}

// The "engine sandbox" check row (#7029). since: the oldest commit date at which any repository's workflow file holds the job (Settled reading 9), null when
// none does (the row prints `not in any repository`; no run is read then). Counted over the window: distinct pull requests with a failed pull_request
// run; failed push runs on main at a sha in passedBases (a Set or array of shas the engine recorded passing); failed push runs on main titled
// `chore(main): release`. -> { since, redBeforeMerge, redWhileBasePassed, redAfterRelease } | { notRead }
function readSandboxCheck({ githubFor, repos, window, passedBases }) {
  if (!window || window.state !== 'on') throw new TypeError('readSandboxCheck: the window must be one that is on');
  const passed = new Set(passedBases);
  const from = Date.parse(window.start);
  const to = Date.parse(window.end);
  let since = null;
  const failed = [];
  for (const repo of repos) {
    try {
      const github = githubFor(repo);
      const got = firstCommitHolding({ github, slug: repo, path: WORKFLOW_PATH, holds: (text) => text.includes(SANDBOX_JOB) });
      if (got === null) continue;
      if (since === null || Date.parse(got.at) < Date.parse(since)) since = got.at;
      for (const r of workflowRuns({ github, slug: repo, date: window.start.slice(0, 10) })) {
        const t = Date.parse(r.created_at);
        if (r.conclusion === 'failure' && t >= from && t <= to) failed.push({ repo, ...r });
      }
    } catch (err) {
      if (isReadFault(err)) return notReadOf(err);
      throw err;
    }
  }
  const prs = new Set(failed.filter((r) => r.event === 'pull_request').map((r) => `${r.repo}#${Array.isArray(r.pull_requests) && r.pull_requests[0] ? r.pull_requests[0].number : r.head_branch}`));
  const onMain = failed.filter((r) => r.event === 'push' && r.head_branch === 'main');
  return {
    since,
    redBeforeMerge: prs.size,
    redWhileBasePassed: onMain.filter((r) => passed.has(r.head_sha)).length,
    redAfterRelease: onMain.filter((r) => typeof r.display_title === 'string' && r.display_title.startsWith('chore(main): release')).length,
  };
}

module.exports = { yoursFigures, failingDays, readSandboxCheck, readEditLeft, readSessionClaims, doorFigures, scoringFigures, allInFigures, readyAtOf, readOtherActs, readLane, routeOf, isPart, routeFigures, settingHolds, fileHistory, firstCommitHolding, windowOf, readWindow, POLICY_PATH };
