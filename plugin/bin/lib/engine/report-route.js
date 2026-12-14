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
const { engineLabelState, issueLabelState, unreadableError } = require('./admin-labels');
const issues = require('./issues');
const files = require('./files');
const { REASON_WORDS, REASONS } = require('./door');
const { NEED_LINE } = require('./holds');
const { LABELS } = require('../issues/record-vocabulary');
const POLICY_PATH = '.claude-tweaks/policy.yml';
const WINDOW_MS = 28 * 24 * 60 * 60 * 1000;
const MEDIUM_LANDS = 20;

// Shared with report.js, which requires this file at its top (so they live here, where neither load waits on the other).
const DASH = '—';
const sum = (list) => list.reduce((s, x) => s + x, 0);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const isLand = (e) => e.kind === 'finished' && e.station === 'merge' && e.step === 'land' && e.outcome === 'passed';
// A failed GitHub read (the host's or the credential's) is a row's "not read"; anything else is a fault of the report.
const isReadFault = (err) => err instanceof GithubError || err instanceof NoCredentialError;
const notReadOf = (err) => ({ notRead: err.status ? `HTTP ${err.status}` : err.message });
// GitHub's search answers at most 1,000 results, however many pages are asked for.
const SEARCH_CAP = 1000;

// True when the policy text holds the flat line `engine-takes-wider: on`.
function settingHolds(text) {
  return typeof text === 'string' && parseFlatLines(text)['engine-takes-wider'] === 'on';
}

const historyQuery = (node) => `query($owner:String!,$name:String!,$path:String!,$endCursor:String){ repository(owner:$owner,name:$name){ defaultBranchRef{ name target{ ... on Commit{ history(path:$path, first:100, after:$endCursor){ pageInfo{ hasNextPage endCursor } nodes{ ${node} } } } } } } }`;
const HISTORY_QUERY = historyQuery('oid committedDate file(path:$path){ object{ ... on Blob{ text } } }');
// the commit dates alone, for a reader that needs no file text
const DATES_QUERY = historyQuery('oid committedDate');

// -> [{ sha, at, text }]: main's commits that touched `path`, oldest first, one paged GraphQL query for the lot (`at`: the commit date;
// `text`: the file as that commit left it, null where the commit deleted it or it is no text). `withText` false asks GitHub for no file text,
// and every `text` is null. Throws the client's error.
function fileHistory({ github, slug, path, withText = true }) {
  checkSlug(slug);
  const what = `the history of ${path} at ${slug}`;
  const [owner, name] = slug.split('/');
  const rows = [];
  let cursor = null;
  for (;;) {
    const out = pulls.must(github, what, ['graphql', '-f', `query=${withText ? HISTORY_QUERY : DATES_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `path=${path}`, ...(cursor === null ? [] : ['-f', `endCursor=${cursor}`])], 'read the history of a file on main');
    const page = pulls.json(what, out);
    const errors = page && Array.isArray(page.errors) ? page.errors : [];
    if (errors.length) throw new GithubError(what, errors.map((e) => (e && e.message) || 'an error').join('; ').replace(/\s+/g, ' '));
    const ref = page && page.data && page.data.repository && page.data.repository.defaultBranchRef;
    const history = ref && ref.target && ref.target.history;
    if (!history || !Array.isArray(history.nodes)) throw new GithubError(what, 'GitHub answered without the history');
    for (const n of history.nodes) {
      if (!n || typeof n.oid !== 'string' || typeof n.committedDate !== 'string') throw new GithubError(what, 'GitHub answered with a commit that has no sha or date');
      const blob = n.file && n.file.object;
      rows.push({ sha: n.oid, at: n.committedDate, text: withText && blob && typeof blob.text === 'string' ? blob.text : null });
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
  // the 20th land, counted from the earlier merge, can fall before the later one: the window is then born closed, ending where it starts
  const bornClosed = end < start;
  if (bornClosed) end = start;
  const iso = (t) => new Date(t).toISOString();
  return { state: 'on', start: iso(start), earliest: iso(earliest), end: iso(end), open: !bornClosed && new Date(now).getTime() <= end, repos };
}

// Reads each repository's setting merge, then windowOf. Any repository's read failing is { state: 'unread', reason }.
function readWindow({ githubFor, repos, mediumLands, now }) {
  const merges = [];
  for (const repo of repos) {
    try {
      const got = firstCommitHolding({ github: githubFor(repo), slug: repo, path: POLICY_PATH, holds: settingHolds });
      merges.push({ repo, at: got === null ? null : got.at });
    } catch (err) {
      if (isReadFault(err)) return { state: 'unread', reason: notReadOf(err).notRead };
      throw err;
    }
  }
  return windowOf({ merges, mediumLands, now });
}

const LANE_QUERY = 'query($q:String!,$endCursor:String){ search(query:$q, type:ISSUE, first:50, after:$endCursor){ issueCount pageInfo{ hasNextPage endCursor } nodes{ ... on Issue{ number closedAt stateReason parent{ number } labels(first:20){ nodes{ name } } timelineItems(itemTypes:[CLOSED_EVENT], last:1){ nodes{ ... on ClosedEvent{ closer{ __typename ... on PullRequest{ number merged mergedAt } } } } } comments(last:100){ nodes{ body author{ login } } } } } } }';
const SIZE_OF = { 'size:low': 'small', 'size:medium': 'medium' };

// One repository's closed-as-completed issues since `since` (a date), paged: -> [issue node]. Throws the client's error, and a GithubError when
// the search holds more than GitHub answers (its 1,000-result cap): the issues past it would be missed, so the row is not read.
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
    if (!Number.isInteger(search.issueCount)) throw new GithubError(what, 'GitHub answered without the count of the search');
    if (search.issueCount > SEARCH_CAP) throw new GithubError(what, `the search holds ${search.issueCount} issues, more than the ${SEARCH_CAP} GitHub answers`);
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
// olderRelease: the issue's claim has no release or an older one than `engineRelease`; null when the claims could not be read. `claimRows` hands in
// readSessionClaims's result for the same `since`, so the claims branch is read once per repository.
function readLane({ githubFor, repos, since, until, engineMerged, givenBackKeys, engineRelease, claimRows = null }) {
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
      if (isReadFault(err)) return notReadOf(err);
      throw err;
    }
    let claims = null; // issue number -> the newest claim, null when unread
    const claimsOf = () => {
      if (claims !== null) return claims;
      // `claimRows`: readSessionClaims's rows (or its { notRead }) when the caller read the claims branch already, so it is read once
      if (claimRows !== null) {
        if (!Array.isArray(claimRows)) return (claims = false);
        claims = new Map();
        for (const c of claimRows) {
          const issue = c.key.startsWith(`${repo}#`) ? Number(c.key.slice(repo.length + 1)) : NaN;
          if (Number.isInteger(issue) && !claims.has(issue)) claims.set(issue, { issue, claimedAt: c.claimedAt, release: c.release });
        }
        return claims;
      }
      try {
        claims = new Map();
        for (const c of sessionClaims(github, repo, { since })) if (!claims.has(c.issue)) claims.set(c.issue, c);
      } catch (err) {
        if (isReadFault(err)) claims = false;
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
        if (isReadFault(err)) return notReadOf(err);
        throw err;
      }
      const isGiven = given.has(key) || marked;
      const all = claimsOf();
      const claim = all === false ? undefined : all.get(n.number);
      let older = null;
      // the spec: "a claim with no release counts as an older release". A merge with no claim read for it, or a release that is no release
      // number (this engine's own included), cannot be shown to be this release or newer, so it counts the same way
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

const ratio = (n, d) => (d > 0 ? n / d : null);
const BUILD_SIDE = new Set(['plan', 'build', 'test', 'review']);
const isHold = (e) => e.kind === 'held';
const endsHold = (e) => e.kind === 'decided' || e.kind === 'stopped';
// The spec's guards: small items given back at most 1 in 10 of those taken; medium items "given back or stopped" at most 1 in 5. Only the
// medium guard counts stopped items: the medium route is the one on trial, and a stopped medium item is as much a miss as one given back.
const GUARD = { small: { limit: 1 / 10, stoppedCounts: false }, medium: { limit: 1 / 5, stoppedCounts: true } };

const landAtOf = (f) => {
  const land = f.events.find(isLand);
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
    // null when the claims could not be read for any of the entries: an unknown count, not zero
    laneOlder: laneIn === null || laneIn.some((x) => x.olderRelease === null) ? null : laneIn.filter((x) => x.olderRelease === true).length,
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
      stampsCommitted += fileHistory({ github: githubFor(repo), slug: repo, path: SCORED_PATH, withText: false }).filter((c) => inWindow(Date.parse(c.at))).length;
    } catch (err) {
      if (isReadFault(err)) { stampsCommitted = notReadOf(err); break; }
      throw err;
    }
  }
  return { madeReady, scoresStarted, stampsCommitted };
}

const DAY = 24 * 3600e3;
// window (in state 'on') -> (event) => true when the event's time is inside [start, end]
const inWindowOf = (window) => {
  const from = Date.parse(window.start);
  const end = Date.parse(window.end);
  return (e) => { const t = Date.parse(e.at); return t >= from && t <= end; };
};

// The items stopped while held, the stop in the window (a held event, then a decided 'stop' with no other decided between them): [{ f, lo, hi }],
// lo and hi the hold's and the stop's times. Pure.
function setAsideCandidates({ items, inWindow }) {
  const out = [];
  for (const f of items) {
    const evs = f.events;
    const stopAt = evs.findIndex((e, i) => e.kind === 'decided' && e.decision === 'stop' && evs.slice(0, i).some((h) => h.kind === 'held') && inWindow(e));
    if (stopAt < 0) continue;
    const heldAt = evs.slice(0, stopAt).reverse().find((e) => e.kind === 'held');
    if (evs.slice(evs.indexOf(heldAt) + 1, stopAt).some((e) => e.kind === 'decided')) continue;
    out.push({ f, lo: Date.parse(heldAt.at), hi: Date.parse(evs[stopAt].at) });
  }
  return out;
}

// The `set-aside` label of each item stopped while held in the window, as an admin's last change of it (admin-labels.js, #6816): Map of the
// item's key to { on, at }. Only those items' histories are read, once each, and a labeler's permission once per repository. A failed read, or a
// labeler whose permission cannot be read, is { notRead }.
function readSetAside({ githubFor, facts, window }) {
  const out = new Map();
  if (!window || window.state !== 'on') return out;
  const permissions = new Map(); // repository -> login -> permission
  for (const { f } of setAsideCandidates({ items: [...facts.items.values()], inWindow: inWindowOf(window) })) {
    try {
      if (!permissions.has(f.repo)) permissions.set(f.repo, new Map());
      const state = issueLabelState({ github: githubFor(f.repo), slug: f.repo, number: f.number, label: LABELS.SET_ASIDE, permissions: permissions.get(f.repo) });
      if (state.unreadable !== null) return notReadOf(unreadableError(f.repo, f.number, state.unreadable, `${LABELS.SET_ASIDE} label`));
      out.set(f.key, { on: state.on, at: state.at });
    } catch (err) {
      if (isReadFault(err)) return notReadOf(err);
      throw err;
    }
  }
  return out;
}

// Items stopped while held whose `set-aside` label an admin put on between the hold and the stop, and left on. `states`: readSetAside's result.
function setAsideCount({ items, inWindow, states }) {
  if (!(states instanceof Map)) return { notRead: (states && states.notRead) || 'the set-aside labels were not read' };
  return setAsideCandidates({ items, inWindow }).filter(({ f, lo, hi }) => {
    const s = states.get(f.key);
    const t = s && s.on ? Date.parse(s.at) : NaN;
    return t >= lo && t <= hi;
  }).length;
}

// the refusal reasons that leave an item for the session lane (door.js: every reason but the three that make it wait)
const SESSION_REASONS = new Set(REASONS.filter((r) => !['edit-left', 'blocked', 'part-not-merged'].includes(r)));
// [[text, n]], largest first, ties by text
const tally = (texts) => {
  const by = new Map();
  for (const t of texts) by.set(t, (by.get(t) || 0) + 1);
  return [...by].sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1));
};
const latestRefusal = (f, keep = () => true) => f.events.filter((e) => e.kind === 'refused' && keep(e)).reduce((a, e) => (a === null || Date.parse(e.at) >= Date.parse(a.at) ? e : a), null);

// [[words, n]] of refusals by the door's words, largest first, ties by whose first refusal came first
const byReason = (refusals) => {
  const by = new Map();
  for (const r of [...refusals].sort((x, y) => Date.parse(x.at) - Date.parse(y.at))) {
    const words = REASON_WORDS[r.reason] || r.reason;
    const row = by.get(words) || [words, 0, by.size];
    row[1] += 1;
    by.set(words, row);
  }
  return [...by.values()].sort((x, y) => (y[1] - x[1]) || (x[2] - y[2])).map(([w, n]) => [w, n]);
};

// The door block's figures for the route window (#7029); `lane` is readLane's result or { notRead }, `editLeftOpen` readEditLeft's list (or a count / { notRead }), `small`/`medium`
// the baselines, `setAside` readSetAside's result. The given-back items are costed at each size's baseline median, never at a figure from the session lane's run. Text is kept as read: the render collapses it.
function doorFigures({ facts, window, lane, small, medium, editLeftOpen, claims, engineRelease, setAside, now }) {
  if (!window || window.state !== 'on') return null;
  const { givenBackCounts } = require('./report'); // required late: report.js is the one that will require this file
  const from = Date.parse(window.start);
  const end = Date.parse(window.end);
  const inWindow = inWindowOf(window);
  const items = [...facts.items.values()];
  const events = items.flatMap((f) => f.events).filter(inWindow);
  const counts = givenBackCounts(events);
  const base = (b) => (b && typeof b.median === 'number' ? b.median : null);
  const routed = (route) => items.filter((f) => routeOf(f) === route && f.events.some((e) => e.kind === 'given-back' && inWindow(e))).length;
  const cost = (n, b) => (b === null ? null : round1(n * b));
  const mediumCount = routed('medium');
  const smallCount = routed('small');
  // the items the door left for the session lane: each item's latest refusal in the window, when its reason is one that leaves it there
  const left = items.map((f) => latestRefusal(f, inWindow)).filter((r) => r !== null && SESSION_REASONS.has(r.reason));
  const claimsRead = Array.isArray(claims);
  // A wait: its claim is the session's first claim of the item at or after the door's first refusal of it in the window; the wait starts at
  // the last refusal at or before that claim and ends at the claim. With no such claim it starts at the last refusal and runs to now. Only
  // waits over a day count.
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
    const older = newest === undefined ? null : !isReleaseVersion(newest.release) || !isReleaseVersion(engineRelease) ? true : isOlderRelease(newest.release, engineRelease);
    return { count: over.length, longestMs: over.length ? Math.max(...over) : 0, lastClaimOlder: older };
  };
  const needWords = events.filter((e) => e.kind === 'held' && typeof e.text === 'string')
    .map((e) => e.text.split('\n').map((l) => l.trim()).find((l) => l.startsWith(NEED_LINE)))
    .filter((l) => l !== undefined).map((l) => files.collapse(l.slice(NEED_LINE.length), 200));
  return {
    laneByReason: byReason(left),
    givenBack: { ...counts, mediumCount, smallCount, mediumCost: cost(mediumCount, base(medium)), smallCost: cost(smallCount, base(small)) },
    setAside: setAsideCount({ items, inWindow, states: setAside }),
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
      for (const c of sessionClaims(githubFor(repo), repo, { since })) if (typeof c.claimedAt === 'string') out.push({ key: `${repo}#${c.issue}`, claimedAt: c.claimedAt, release: c.release });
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
      let isMine = null; // the matcher reads the login and identity source once: a repository with none listed needs neither
      for (const i of issues.listOpenIssues(github, repo, { labels: ['edit-left'] }).issues) {
        if (isMine === null) isMine = pulls.engineMatcher(github, repo);
        const state = engineLabelState(pulls.issueEvents(github, repo, i.number), 'edit-left', isMine); // the engine's own label, as status.js reads it
        if (state.on) out.push({ repo, number: i.number, since: state.at });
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

// A paged REST list read with `-q '{total_count, …, <key>}'`: one page object per line -> the rows of every page. Throws a GithubError when a page
// has no total_count or no list, when GitHub says the answer is incomplete, or when total_count is past what was read or at GitHub's 1,000-result
// cap: the rows past it would be missed, so the row that counts them is not read.
function pagedRows(what, out, key) {
  const rows = [];
  let total = null;
  for (const l of String(out).split('\n').filter((x) => x.trim() !== '')) {
    const page = pulls.json(what, l);
    if (!page || !Number.isInteger(page.total_count) || !Array.isArray(page[key])) throw new GithubError(what, `GitHub answered a page without total_count or ${key}`);
    if (page.incomplete_results === true) throw new GithubError(what, 'GitHub said its answer is incomplete');
    total = page.total_count;
    rows.push(...page[key]);
  }
  if (total !== null && (total >= SEARCH_CAP || total > rows.length)) throw new GithubError(what, `GitHub holds ${total}, more than the ${rows.length} it answered`);
  return rows;
}

// One repository's failing-base issues, from ONE paged search of issue bodies for the engine's marker (open and closed): Map of the marker's sha to the issue number
// (the lowest when several carry it). Only a marker naming this repository counts. Throws the client's error, and a GithubError past the search's cap.
function failingBaseIssues({ github, slug }) {
  checkSlug(slug);
  const what = `the failing-base issues of ${slug}`;
  const q = encodeURIComponent(`repo:${slug} is:issue in:body "engine-base-failed"`);
  const out = pulls.must(github, what, [`search/issues?q=${q}&per_page=100`, '--paginate', '-q', '{total_count, incomplete_results, items}'], 'search issues');
  const bySha = new Map();
  for (const i of pagedRows(what, out, 'items')) {
    if (!i || !Number.isInteger(i.number) || i.pull_request || typeof i.body !== 'string') continue;
    for (const line of i.body.replace(/\r\n/g, '\n').split('\n')) {
      const m = parseBaseFailedMarker(line);
      if (m && m.repoName === slug.split('/')[1] && (!bySha.has(m.sha) || i.number < bySha.get(m.sha))) bySha.set(m.sha, i.number);
    }
  }
  return bySha;
}

// The failing-base issues of each repository (failingBaseIssues), one search per repository: Map of the repository to its map, or { notRead }.
function readMarkerIssues({ githubFor, repos }) {
  const out = new Map();
  for (const slug of repos) {
    try {
      out.set(slug, failingBaseIssues({ github: githubFor(slug), slug }));
    } catch (err) {
      if (!isReadFault(err)) throw err;
      out.set(slug, notReadOf(err));
    }
  }
  return out;
}

// The failing-base episodes of the window (#7029), one row per episode. An episode runs from a repository's first base-failed `waiting` event, of any verdict
// (that is when bases.json's failing.since is set), to its `cleared` event (an open one to `now`, at most the window's end); its verdict is the last
// `changed` it was given, and only main and machine episodes count in mainChanged and machineChanged. The issue of an episode is the one whose marker names
// the sha7 of the base on any waiting event of the episode (one search per repository); none matches, and the row has no issue (number, rounds and points null).
// readyAfterMs: readyAt's time for the issue minus the episode's start (null when never made ready or no issue; { notRead } when readyAt was not read). rounds and points come from the issue's
// fixRuns rows (points: the sum of the numeric ones, null when no row has one). Items kept: items of the repository taken before the episode ended, not landed
// or stopped before it began and with no question open at its start; kept time is the episode's span; questions are the `held` events in it.
// markerIssues: readMarkerIssues's result for every repository with a failing-base wait in the window; a repository missing from it is not read.
// -> { mainChanged, machineChanged, issues: [{ repo, number, readyAfterMs, rounds, points, itemsKept, keptMs, questions }] } | { notRead }
function failingDays({ facts, window, bases, readyAt, now, markerIssues }) {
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
    // `markerIssues` (repository -> failingBaseIssues' map, or { notRead }) is what the caller searched, to read the issues' ready times too
    const bySha = markerIssues instanceof Map && markerIssues.has(repo) ? markerIssues.get(repo) : { notRead: `the failing-base issues of ${repo} were not searched` };
    if (!(bySha instanceof Map)) return { notRead: bySha.notRead };
    const entry = read.state.repos[repo];
    for (const ep of inWindow) {
      if (ep.changed === 'main') out.mainChanged += 1;
      else if (ep.changed === 'machine') out.machineChanged += 1;
      const number = [...ep.shas].map((s) => bySha.get(s)).filter((n) => n !== undefined).sort((a, b) => a - b)[0] ?? null;
      const end = ep.end === null ? Math.min(nowMs, to) : ep.end;
      const stored = number !== null && entry && entry.fixRuns && Array.isArray(entry.fixRuns[String(number)]) ? entry.fixRuns[String(number)].filter((r) => r !== null && typeof r === 'object') : [];
      const pointed = stored.filter((r) => typeof r.points === 'number' && Number.isFinite(r.points));
      // readyAt that was not read ({ notRead }) is not "never made ready": the row says it was not read
      const ready = number === null ? null : (readyAt instanceof Map ? readyAt.get(`${repo}#${number}`) : { notRead: readyAt && readyAt.notRead });
      out.issues.push({
        repo, number,
        readyAfterMs: typeof ready === 'string' ? Date.parse(ready) - ep.start : (ready !== null && typeof ready === 'object' ? ready : null),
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

// One repository's failed runs of the sandbox workflow created on or after `date`, paged: -> [run]. Every count of the check's row is of failed
// runs, so GitHub is asked for those alone. Throws the client's error, and a GithubError when GitHub holds more runs than it answered (a list
// filtered by its creation date answers at most 1,000).
function workflowRuns({ github, slug, date }) {
  checkSlug(slug);
  const what = `the runs of ${WORKFLOW} at ${slug}`;
  const out = pulls.must(github, what, [`repos/${slug}/actions/workflows/${WORKFLOW}/runs?created=>=${date}&status=failure&per_page=100`, '--paginate', '-q', '{total_count, workflow_runs}'], 'list the runs of a workflow');
  return pagedRows(what, out, 'workflow_runs').filter((r) => r && typeof r === 'object');
}

// The "engine sandbox" check row (#7029). since: the oldest commit date at which any repository's workflow file holds the job (Settled reading 9), null when
// none does (the row prints `not in any repository`; no run is read then). Counted over the window: distinct pull requests with a failed pull_request
// run; failed runs on main (any event but pull_request: push, schedule, a manual run) at a sha in passedBases (a Set or array of shas the engine recorded passing,
// or { notRead } when bases.json could not be read: that count is then { notRead } and the others still print); failed such runs on main titled
// `chore(main): release`. -> { since, redBeforeMerge, redWhileBasePassed, redAfterRelease } | { notRead }
function readSandboxCheck({ githubFor, repos, window, passedBases }) {
  if (!window || window.state !== 'on') throw new TypeError('readSandboxCheck: the window must be one that is on');
  const basesUnread = passedBases && !Array.isArray(passedBases) && !(passedBases instanceof Set) && passedBases.notRead !== undefined;
  const passed = new Set(basesUnread ? [] : passedBases);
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
  const onMain = failed.filter((r) => r.event !== 'pull_request' && r.head_branch === 'main');
  return {
    since,
    redBeforeMerge: prs.size,
    redWhileBasePassed: basesUnread ? { notRead: passedBases.notRead } : onMain.filter((r) => passed.has(r.head_sha)).length,
    redAfterRelease: onMain.filter((r) => typeof r.display_title === 'string' && r.display_title.startsWith('chore(main): release')).length,
  };
}

// ---- the figures together and their lines (#7029) ----
// reads: what runReport read from GitHub and the folder: { lane, claims, editLeftOpen, readyAt, acts, bases, sandbox, engineRelease, markerIssues, setAside }.
// small/medium: the baselines (the small baseline file's parsed object, the tagged medium baseline of report.js's mediumBaseOf); stamps: readStamps's result.
// -> { window } when the window is not on, else every figure the lines print.
function routeAll({ facts, window, totalOf, workerEvents, blockTokens, small, medium, stamps, reads, now }) {
  if (!window || window.state !== 'on') return { window: window || { state: 'off' } };
  const route = routeFigures({ facts, window, totalOf, workerEvents, blockTokens, small, medium, lane: reads.lane, now });
  const scoring = scoringFigures(stamps);
  return {
    window, lane: reads.lane, claims: reads.claims, route, scoring, mediumBase: medium,
    allIn: allInFigures({ medium: route.medium, scoring, mediumBase: medium, window }),
    door: doorFigures({ facts, window, lane: reads.lane, small, medium, editLeftOpen: reads.editLeftOpen, claims: reads.claims, engineRelease: reads.engineRelease, setAside: reads.setAside, now }),
    acts: reads.acts,
    yours: yoursFigures({ editLeftOpen: reads.editLeftOpen, bases: reads.bases, readyAt: reads.readyAt, now }),
    failing: failingDays({ facts, window, bases: reads.bases, readyAt: reads.readyAt, now, markerIssues: reads.markerIssues }),
    sandbox: reads.sandbox,
  };
}

// 40 min, 3 h, 3 h 10 min, 31 h, 2 days: spans of a window that runs for weeks
function spanText(ms) {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h >= 48) return plural(Math.floor(h / 24), 'day', 'days');
  return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`;
}

// text -> lines of at most 'width' characters, broken only at a " · " between two segments (never inside one); a continuation line is
// 'rest' followed by "· " and the segment after the break. A segment longer than the width stays whole on its line.
function wrapText(text, indent, rest, width = 114) {
  const lines = [];
  let line = indent;
  let empty = true;
  for (const seg of text.split(' · ')) {
    if (empty) { line += seg; empty = false; } else if (`${line} · ${seg}`.length > width) { lines.push(line); line = `${rest}· ${seg}`; } else line += ` · ${seg}`;
  }
  lines.push(line);
  return lines;
}

const LABEL_COL = 40;
const CELL_COL = 12;
// A table line: the label to column 40, each cell but the last to 12 more; a long label or cell is followed by one space.
function tableLine(label, cells) {
  let out = label.length >= LABEL_COL ? `${label} ` : label.padEnd(LABEL_COL);
  cells.forEach((c, i) => { out += i === cells.length - 1 ? c : c.padEnd(Math.max(CELL_COL, c.length + 1)); });
  return out.trimEnd();
}

// -> lines: the report's blocks for the route window, the door and the rest, or the one line the window's state gives. Text read from the
// events or GitHub that was not collapsed on the way (a reason, a repository) goes through safe.
function routeLines(fig, { safe, points = (v) => v.toFixed(3), value = (v) => v.toFixed(3) }) {
  const w = fig.window;
  if (w.state === 'off') return ['the wider route is not on in any repository'];
  if (w.state === 'unread') return [`the setting's merge could not be read: ${safe(w.reason, 160)}`];
  if (w.state === 'one') return [`the wider route is on in ${safe(w.repo, 60)} since ${String(w.at).slice(0, 10)}; the window opens when it is merged in the second repository`];
  const out = [];
  const day = (iso) => String(iso).slice(0, 10);
  const isNr = (v) => v !== null && typeof v === 'object' && v.notRead !== undefined;
  const nr = (v) => `not read (${safe(v.notRead, 160)})`;
  // the report's own formatters: `value` for what a loop item cost (points, or tokens with no weights), `points` for the baselines, the bar and the guards
  const n = (v) => (v === null || v === undefined ? DASH : value(v));
  const pt = (v) => (v === null || v === undefined ? DASH : points(v));
  const count = (v, d = 1) => (v === null || v === undefined ? DASH : String(Number(v.toFixed(d))));
  const { small: s, medium: m, parts } = fig.route;
  const where = w.repos.length === 1 ? safe(w.repos[0], 60) : `${w.repos.length === 2 ? 'both' : `all ${w.repos.length}`} repositories`;
  const earlier = day(w.earliest) !== day(w.start) ? ` (medium items from ${day(w.earliest)} counted)` : '';
  const ended = w.open ? '' : ` · the window ended ${day(w.end)}`;
  out.push(`by route · since the setting was merged in ${where}, ${day(w.start)}${earlier}${ended}`);
  const row = (label, cells) => out.push(tableLine(label, cells));
  const laneNr = isNr(fig.lane) ? [nr(fig.lane)] : null;
  const verdictOf = (note, v, width) => (v === null || v === undefined ? note : note.padEnd(width) + v);
  const limit = (g) => `1 in ${Math.round(1 / g.limit)}`;
  row('', ['small', 'medium', 'of which parts of an order']);
  row('  merged by the engine', [String(s.engineMerged), String(m.engineMerged), String(parts.engineMerged)]);
  // the older-release count is unknown when the claims were not read; the reason is the claims read's
  const olderText = s.laneOlder === null || m.laneOlder === null ? `not read (${safe((fig.claims && fig.claims.notRead) || 'the claims could not be read', 160)})` : String(s.laneOlder + m.laneOlder);
  row('  merged by the session lane', laneNr || [String(s.laneMerged), String(m.laneMerged), String(parts.laneMerged), `an older release ${olderText} · given back ${s.laneGivenBack + m.laneGivenBack}`]);
  row('  median points per merged item', [n(s.medianPoints), n(m.medianPoints), n(parts.medianPoints)]);
  out.push('  spend ÷ merged, stopped and given-back items included');
  row('', [n(s.spendPerMerged), n(m.spendPerMerged), n(parts.spendPerMerged)]);
  const mb = fig.mediumBase;
  if (mb && typeof mb.median === 'number') row('  baseline: the session lane, median', [pt(s.baseline), pt(m.baseline), `measured ${safe(mb.date, 40)}, ${mb.count} records, guarded data`]);
  else if (mb && mb.thin !== undefined) row('  baseline: the session lane, median', [pt(s.baseline), `the baseline is thin: ${mb.thin} records; the bar is not readable`]);
  else if (mb && mb.refused !== undefined) {
    const said = String(mb.refused).startsWith('baseline-medium.json is not valid') ? String(mb.refused) : `baseline-medium.json is not valid (${mb.refused})`;
    row('  baseline: the session lane, median', [pt(s.baseline), `${safe(said, 240)}; the bar is not readable`]);
  } else row('  baseline: the session lane, median', [pt(s.baseline), 'no baseline for a medium item yet; the bar is not readable']);
  const bar = (c) => (c.bar === null ? DASH : `${points(c.bar)}${c.barVerdict ? ` ${c.barVerdict}` : ''}`);
  row('  the bar: at most one fifth', [bar(s), bar(m)]);
  row("  both lanes' spend ÷ merged by either", laneNr || [n(s.bothLanes), n(m.bothLanes)]);
  row('  taken by the engine, then given back', [`${s.givenBack} of ${s.taken}`, `${m.givenBack} of ${m.taken}`, verdictOf(`guard, small items: at most ${limit(s.guard)}`, s.guard.verdict, 48)]);
  row('  then given back or stopped', ['', `${m.guard.count} of ${m.guard.of}`, verdictOf(`guard, medium items: at most ${limit(m.guard)}`, m.guard.verdict, 48)]);
  row('  questions of you per merged item', [count(s.questions.all), count(m.questions.all)]);
  for (const [label, key] of [['at Accept', 'accept'], ['at Merge, on a guarded path', 'guarded'], ['Build-side', 'buildSide'], ['edits left for you', 'editsLeft']]) {
    row(`    ${label}`, [count(s.questions[key]), count(m.questions[key])]);
  }
  row('    Build-side and edits left, together', ['', count(m.questions.together, 2), verdictOf('guard: at most 0.9', m.questions.togetherVerdict, 24)]);
  const waitOf = (c) => `${c.waiting.now}${c.waiting.medianMs === null ? '' : ` · ${spanText(c.waiting.medianMs)}`}`;
  row('  waiting for you now, and how long', [waitOf(s), waitOf(m), 'the median wait at a question, in the window']);
  const acts = fig.acts || {};
  const act = (label, v) => (isNr(v) ? `${label} ${nr(v)}` : `${label} ${v}`);
  row('  other acts asked of you in the window', ['', [act('a failing-base issue made ready', acts.madeReady), act('scores started', acts.scoresStarted), act('stamps committed', acts.stampsCommitted)].join(' · ')]);
  const stationRank = (x) => { const i = ['build', 'review', 'plan', 'test'].indexOf(x); return i < 0 ? 9 : i; };
  const stations = Object.entries(m.ceilings).sort((a, b) => stationRank(a[0]) - stationRank(b[0]) || (a[0] < b[0] ? -1 : 1)).map(([k, c]) => `${safe(k, 40)} ${c.ceiling} of ${c.of}`);
  row('  visits that ended at a ceiling', [String(Object.values(s.ceilings).reduce((x, c) => x + c.ceiling, 0)), [...stations, `a review read cut to fit ${m.readsCut}`].join(' · ')]);
  row('  dearest item', [n(s.dearest && s.dearest.points), n(m.dearest && m.dearest.points)]);
  row("  read from another visit's cache", ['-', m.cacheShare === null ? DASH : `${Math.round(m.cacheShare * 100)}% of what visits were sent`]);
  out.push('');
  out.push('scoring, all of it, before the switch-on and since');
  if (isNr(fig.scoring)) out.push(`  ${nr(fig.scoring)}`);
  else {
    const text = fig.scoring.entries.map((e) => `${safe(e.label, 120)} ${e.points === null ? 'points not recorded' : e.points}`).join(' · ');
    const lines = wrapText(text, '  ', '  ');
    const tail = lines.pop();
    out.push(...lines, `${tail.padEnd(Math.max(100, tail.length + 2))}${fig.scoring.total} points`);
  }
  const a = fig.allIn;
  out.push('all in, for the medium items the engine took');
  const given = `the ${a.givenBackCount} given back, on the session lane, ${a.givenBackCost === null ? 'no baseline' : a.givenBackCost}`;
  const buildLine = `  building ${round1(a.building)} · ${isNr(fig.scoring) ? 'scoring not read' : `scoring ${a.scoring}`} · ${given}`;
  out.push(a.total === null ? buildLine : `${buildLine.padEnd(Math.max(100, buildLine.length + 2))}${a.total} points`);
  const half = mb && typeof mb.median === 'number' ? points(mb.median) : DASH;
  const allInLabel = `  ÷ the ${a.mergedByEither === null ? DASH : a.mergedByEither} of them merged by either lane`;
  const allInCells = [pt(a.perItem), a.guard === null ? '' : verdictOf(`guard: at most half of ${half}, ${points(a.guard)}`, a.verdict, 37)];
  // a label past the label column puts the figure at the next column boundary, under the medium column
  if (allInLabel.length < LABEL_COL) row(allInLabel, allInCells);
  else out.push(allInLabel.padEnd(LABEL_COL + CELL_COL * Math.ceil((allInLabel.length + 1 - LABEL_COL) / CELL_COL)) + tableLine(' '.repeat(LABEL_COL), allInCells).slice(LABEL_COL));
  out.push('');

  const d = fig.door;
  const door = (label, text, wrap = true) => out.push(...wrapText(text, label.length >= LABEL_COL ? `${label} ` : label.padEnd(LABEL_COL), ' '.repeat(LABEL_COL), wrap ? 114 : Infinity));
  const tallyText = (t) => (t.length ? t.map(([k, c]) => `${k} ${c}`).join(' · ') : 'none');
  out.push('the door · same period');
  door("  the session lane's, by reason", tallyText(d.laneByReason));
  door('  given back, by need', Object.entries(d.givenBack.byNeed).map(([k, c]) => `${k} ${c}`).join(' · '), false);
  const g = d.givenBack;
  const cost = (c) => (c === null ? 'no baseline' : c);
  door(`    at Plan ${g.plan} · at Build ${g.build}`, `spent ${g.points.toFixed(2)} on them · on the session lane the ${g.mediumCount} medium ones cost about ${cost(g.mediumCost)} and the ${g.smallCount} small ones about ${cost(g.smallCost)}`);
  door('  set aside by you on a hold', isNr(d.setAside) ? nr(d.setAside) : `${d.setAside} · counted with the stopped items`);
  door('  held with a need the table does not name', [String(d.unnamedNeeds.count), ...d.unnamedNeeds.words.map(([k, c]) => `"${k}" ${c}`)].join(' · '));
  const issuesOpen = isNr(d.editIssuesOpen) ? `issues still open ${nr(d.editIssuesOpen)}` : `${plural(d.editIssuesOpen, 'issue', 'issues')} still open`;
  door('  left for you at Accept', `an edit on GitHub ${d.editsLeft} · ${issuesOpen}`);
  door("  sent back with the engine's own note", tallyText(d.sentBackNotes));
  const wd = d.waitedOverDay;
  const claimed = wd.lastClaimOlder === null ? 'none' : wd.lastClaimOlder ? 'an older release' : 'this release';
  door('  waited for a session pull over a day', isNr(wd) ? nr(wd) : [plural(wd.count, 'item', 'items'), ...(wd.count > 0 ? [`the longest ${spanText(wd.longestMs)}`] : []), `the last session claim then: ${claimed}`].join(' · '));
  out.push('');

  const y = fig.yours;
  const aged = (i) => `#${i.number}, ${i.ageMs === null ? 'age not known' : spanText(i.ageMs)}`;
  const editText = isNr(y.editLeft) ? `an edit left at Accept ${nr(y.editLeft)}` : `an edit left at Accept ${y.editLeft.length}${y.editLeft.length ? ` (${y.editLeft.map(aged).join('; ')})` : ''}`;
  const openText = isNr(y.failingOpenCount) ? `an issue for a failing base ${nr(y.failingOpenCount)}` : `an issue for a failing base ${y.failingOpenCount}`;
  door('yours to do, open now', `${editText} · ${openText}`);
  const f = fig.failing;
  if (isNr(f)) door('main failed in the engine', nr(f));
  else {
    const segs = [`main changed ${plural(f.mainChanged, 'time', 'times')}`];
    for (const i of f.issues) {
      segs.push(i.number === null ? 'no issue found' : `issue #${i.number}`);
      segs.push(isNr(i.readyAfterMs) ? `ready not read (${safe(i.readyAfterMs.notRead, 160)})` : i.readyAfterMs === null ? 'not made ready' : `ready after ${spanText(i.readyAfterMs)}`);
      const points = i.points === null ? 'points not recorded' : `${Number(i.points.toFixed(2))} points`;
      if (i.rounds !== null) segs.push(i.rounds === 0 ? 'not fixed by the session lane yet' : `fixed by the session lane in ${plural(i.rounds, 'round', 'rounds')}, ${points}`);
      segs.push(`${plural(i.itemsKept, 'item', 'items')} kept their place ${spanText(i.keptMs)}`, plural(i.questions, 'question', 'questions'));
    }
    segs.push(`the machine changed ${plural(f.machineChanged, 'time', 'times')}`);
    door('main failed in the engine', segs.join(' · '));
  }
  const sb = fig.sandbox;
  let sandboxText;
  if (isNr(sb)) sandboxText = nr(sb);
  else if (sb.since === null) sandboxText = 'not in any repository';
  else sandboxText = `required since it landed, ${day(sb.since)} · red before a merge on ${plural(sb.redBeforeMerge, 'pull request', 'pull requests')} · red while the base passed on the engine's machine ${isNr(sb.redWhileBasePassed) ? nr(sb.redWhileBasePassed) : sb.redWhileBasePassed} · red on main after a release ${sb.redAfterRelease}`;
  door('the "engine sandbox" check', sandboxText);
  return out;
}

module.exports = { DASH, sum, plural, isLand, readSetAside, readMarkerIssues, wrapText, failingBaseIssues, closedIssues, workflowRuns, routeAll, routeLines, spanText, yoursFigures, failingDays, readSandboxCheck, readEditLeft, readSessionClaims, doorFigures, scoringFigures, allInFigures, readyAtOf, readOtherActs, readLane, routeOf, isPart, routeFigures, settingHolds, fileHistory, firstCommitHolding, windowOf, readWindow, POLICY_PATH };
