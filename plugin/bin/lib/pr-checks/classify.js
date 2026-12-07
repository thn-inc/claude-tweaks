// bin/lib/pr-checks/classify.js — pure classifier for a run PR's
// statusCheckRollup at HEAD (#3013). The red/pending/empty/green rules are
// _shared/pr-first-merge.md Step 2.5's, applied in the same order (red
// first); that prose stays the single authority and this module is its code
// twin — tests/pr-check-gate-conformance.test.js pins FAILING_CONCLUSIONS
// against the prose list. Additions the merge gate does not need:
//   - `stale`: the rollup's headRefOid is not local HEAD (the newest commit
//     is not pushed or not yet checked) — nothing is concluded from it.
// Shared with the merge gate:
//   - StatusContext entries ({context, state, targetUrl}) carry no
//     status/conclusion, so they are normalized into that shape first;
//     otherwise a literal reading of "status not COMPLETED → pending" would
//     hold a finished commit status pending forever.
//   - `headRuns` (#3405) — workflow runs for HEAD as `gh run list --json`
//     rows (pr-checks.js reads them over REST, lib/gh-cache/pr-state.js),
//     cross-checked alongside the rollup. A rollup that
//     lists only some workflows reads green while others are not yet registered;
//     a run that has not completed (or has a failing conclusion) is what catches
//     that.
//   - `readyRunVerdict` (#5153) — the code twin of Step 2.5's ready-run bullet:
//     a workflow the PR's ready transition must run is `awaiting` until a
//     post-`readySince` PR-event run of it exists, so draft-time skipped jobs
//     never read as green.
//   - `held` (#3467): a check whose newest run concluded CANCELLED,
//     ACTION_REQUIRED or STALE reads pending, not green — newest-per-check
//     decides only this rule (red still wins on any failing row).
//     tests/pr-check-gate-conformance.test.js pins HELD_CONCLUSIONS too.
//   - `supersededTemplateRows` (#6659): a held row named by an unexpanded `${{ … }}`
//     template is dropped from held/pending when a strictly newer row's name is an
//     expansion of it (a cancelled matrix run whose expanded jobs ran later).
//   - `prEventSettle` (#3468): inside 60 s of the PR's createdAt / the earliest
//     head run, with no PR-event run yet, the verdict is pending — GitHub may not
//     have created the `pull_request` run. Opt-in via the `now` input; red wins.
// Any failing check is red: statusCheckRollup does not mark which checks are
// required, and the merge gate already treats every failing check as red.
// The base comparison (#3258) is an addition the merge gate does not have: it
// can only demote `red` to `inherited-red` (every failing check also fails on
// the integration-branch tip), and a failed base read leaves `red` — a
// corroborating read's failure only touches verdicts it could change.
'use strict';

const { matchesJobTemplate } = require('../ci-job-template');

const FAILING_CONCLUSIONS = Object.freeze(['FAILURE', 'TIMED_OUT', 'ERROR', 'STARTUP_FAILURE']);

function normalizeEntry(entry) {
  const e = entry && typeof entry === 'object' ? entry : {};
  if (typeof e.context === 'string' && !('status' in e)) {
    const state = String(e.state || '').toUpperCase();
    const done = state === 'SUCCESS' || state === 'FAILURE' || state === 'ERROR';
    return { name: e.context, url: e.targetUrl || null, status: done ? 'COMPLETED' : 'PENDING', conclusion: done ? state : null };
  }
  return { name: e.name || null, url: e.detailsUrl || null, status: e.status || null, conclusion: e.conclusion || null };
}

// `gh run list --json` rows use lowercase status/conclusion; uppercase them so
// they compare against the same vocabulary as the rollup.
function normalizeHeadRun(row) {
  const r = row && typeof row === 'object' ? row : {};
  return {
    name: r.workflowName || r.name || null,
    url: r.url || r.html_url || null,
    status: r.status ? String(r.status).toUpperCase() : null,
    conclusion: r.conclusion ? String(r.conclusion).toUpperCase() : null,
  };
}

function result(state, headRefOid, extra = {}) {
  return { state, failing: [], pending: [], headRefOid: headRefOid || null, ...extra };
}

const PR_EVENTS = Object.freeze(['pull_request', 'pull_request_target']);

// The --json field list the head-run readers that feed classifyRollup request: heldChecks orders a check's rows by start time then id. (The base-tip and ci-gate-record reads feed other consumers and keep their own lists.)
const HEAD_RUN_FIELDS = 'databaseId,name,workflowName,status,conclusion,url,startedAt,event,createdAt';

// #3468 — GitHub creates the `pull_request` workflow run a beat after the push
// runs, so a PR whose PR-event run does not exist yet can read green on push-only
// runs. The window ends this long after the latest of the PR's createdAt and the
// earliest run GitHub created for the head sha (any event); the head commit's
// committer date stands in when no run exists. After it, no PR-event run means
// none applies (a path-filtered PR). An unreadable anchor fails closed: until null.
const PR_EVENT_SETTLE_MS = 60000;

function prEventSettle({ hasPrCi, headRuns, headCommittedAt, prCreatedAt, now } = {}) {
  if (!hasPrCi || !Number.isFinite(now) || !Array.isArray(headRuns)) return { settling: false, until: null };
  const rows = headRuns.filter((r) => r && typeof r === 'object');
  if (rows.some((r) => PR_EVENTS.includes(r.event))) return { settling: false, until: null };
  const created = rows.map((r) => Date.parse(r.createdAt ?? r.created_at)).filter((t) => Number.isFinite(t));
  const runAnchor = created.length > 0 ? Math.min(...created) : Date.parse(headCommittedAt);
  const prAnchor = Date.parse(prCreatedAt);
  if (!Number.isFinite(runAnchor) || !Number.isFinite(prAnchor)) return { settling: true, until: null };
  const until = Math.max(prAnchor, runAnchor) + PR_EVENT_SETTLE_MS;
  // Past the Date range (8.64e15 ms) the end cannot be formatted: fail closed like an unreadable anchor.
  if (!Number.isFinite(until) || until > 8.64e15) return { settling: true, until: null };
  return { settling: now < until, until: new Date(until).toISOString() };
}

// The head commit's committer-date read (the window's start when no head run exists), shared by
// pr-checks.js, the driver merge gate and the drain; each caller keeps its own call and null-on-failure.
function headCommittedAtArgs(repoSlug, sha) {
  return ['api', `repos/${repoSlug}/commits/${sha}`, '--jq', '.commit.committer.date'];
}

// Conclusions of a run that verified nothing: its jobs were skipped, it was
// cancelled or left waiting for approval, or GitHub marked it stale.
// The held subset is the part of that set a check may not stay green on (#3467):
// SKIPPED stays green-compatible, the rest read pending.
const HELD_CONCLUSIONS = Object.freeze(['CANCELLED', 'ACTION_REQUIRED', 'STALE']);
const UNVERIFIED_CONCLUSIONS = Object.freeze(['SKIPPED', ...HELD_CONCLUSIONS]);

function isHeldRow(row) {
  return row.status === 'COMPLETED' && HELD_CONCLUSIONS.includes(row.conclusion);
}

// The ordering key [start time, id] shared by heldChecks and supersededTemplateRows.
function orderKey(raw) {
  const startedAt = [raw.startedAt, raw.run_started_at, raw.createdAt, raw.created_at].find((v) => v !== undefined && v !== null && v !== '');
  const at = Date.parse(startedAt);
  const rawId = raw.databaseId ?? raw.id;
  return [Number.isNaN(at) ? -Infinity : at, Number.isFinite(rawId) ? rawId : -Infinity];
}

const keyAfter = (a, b) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

// The workflow name a row carries under either field, '' when it has none.
function workflowOf(row) {
  if (typeof row.workflow === 'string') return row.workflow;
  if (typeof row.workflowName === 'string') return row.workflowName;
  return '';
}

// #6659 — names of unexpanded `${{ … }}` template rows superseded by a strictly newer
// row whose name is an expansion of them (matchesJobTemplate). Template-named rows
// never supersede; two rows naming different non-empty workflows never pair. The result is
// a Set of names, so callers drop by name: a template name superseded in workflow Y also drops a
// same-named held row in workflow X (the name-only grouping heldChecks already uses).
function supersededTemplateRows(rows) {
  const out = new Set();
  if (!Array.isArray(rows)) return out;
  const items = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || typeof row.name !== 'string' || row.name === '') continue;
    const key = Array.isArray(row.key) ? row.key : orderKey(row);
    items.push({ name: row.name, key, workflow: workflowOf(row) });
  }
  const templates = new Map();
  for (const it of items) {
    if (!it.name.includes('${{')) continue;
    const g = templates.get(it.name);
    if (!g) templates.set(it.name, { max: it.key, rows: [it] });
    else {
      g.rows.push(it);
      if (keyAfter(it.key, g.max)) g.max = it.key;
    }
  }
  for (const [name, g] of templates) {
    const hit = items.some((r) => r.name !== name && !r.name.includes('${{') && keyAfter(r.key, g.max)
      && matchesJobTemplate(name, r.name)
      && g.rows.some((t) => !(t.workflow && r.workflow && t.workflow !== r.workflow)));
    if (hit) out.add(name);
  }
  return out;
}

// #3467 — checks whose newest row is held. Rows from the rollup and the head
// runs share one ordering key [start time, id]; the first present of startedAt,
// run_started_at, createdAt, created_at is the time, `databaseId ?? id` the id,
// and anything unparseable sorts oldest. A tie at the maximum key that holds a
// held row is held (fail closed). First-seen group order.
function heldChecks(rollup, headRuns) {
  const sources = [
    [Array.isArray(rollup) ? rollup : [], normalizeEntry],
    [Array.isArray(headRuns) ? headRuns : [], normalizeHeadRun],
  ];
  const groups = new Map();
  const namelessHeld = [];
  const flat = [];
  for (const [rows, normalize] of sources) {
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const row = normalize(raw);
      if (!row.name) {
        // A nameless row cannot be grouped or ordered: a held one is its own check (fail closed); any other is skipped.
        if (isHeldRow(row)) namelessHeld.push({ name: null, url: row.url, conclusion: row.conclusion });
        continue;
      }
      const key = orderKey(raw);
      const workflow = typeof raw.workflowName === 'string' ? raw.workflowName : raw.workflow;
      flat.push({ name: row.name, key, workflow });
      if (!groups.has(row.name)) groups.set(row.name, []);
      groups.get(row.name).push({ row, key });
    }
  }
  const held = [];
  const superseded = supersededTemplateRows(flat);
  for (const [name, entries] of groups) {
    if (superseded.has(name)) continue;
    const max = entries.reduce((m, e) => (keyAfter(e.key, m) ? e.key : m), [-Infinity, -Infinity]);
    const top = entries.filter((e) => e.key[0] === max[0] && e.key[1] === max[1]);
    const hit = top.find((e) => isHeldRow(e.row));
    if (hit) held.push({ name: hit.row.name, url: hit.row.url, conclusion: hit.row.conclusion });
  }
  return [...held, ...namelessHeld];
}

// #5153 — the CI run `gh pr ready` starts. Only a REST `actions/runs` row (it
// carries `path`) can count: a `gh run list` row has none, so a run present in
// both shapes is counted once. A row counts for workflow W when runPathMatches,
// its event is a PR event, it was created at or after `readySince`, and it did
// not conclude in UNVERIFIED_CONCLUSIONS; an unparseable date counts for
// nothing, which leaves the workflow awaiting (fail closed). An unverified
// conclusion counts for nothing too, so a green gate always rests on a ready
// run that ran — this also covers a `synchronize` run created after ready whose
// payload still said draft, so its jobs skipped. A run not yet completed is
// never excluded. The newest counted row alone decides W.
// A run path is W, or W plus an `@ref` suffix (a file named `ci@v2.yml` still
// matches its own runs). The suffix must hold a `/` with no `@` before it: a
// ref (`refs/…`) does, while a sibling file `W@x.yml`, with or without its own
// `@ref`, never does (a workflow file name has no `/`), so it never satisfies W.
// A pathless or empty path, or an empty W, never matches.
function runPathMatches(path, W) {
  if (path === '' || W === '') return false;
  if (path === W) return true;
  if (!path.startsWith(`${W}@`)) return false;
  const suffix = path.slice(W.length + 1);
  const slash = suffix.indexOf('/');
  return slash > 0 && !suffix.slice(0, slash).includes('@');
}

function readyRunVerdict({ readySince, readyWorkflows, headRuns } = {}) {
  const verdict = { awaiting: [], pending: [], failing: [] };
  const since = Date.parse(readySince);
  const rows = Array.isArray(headRuns) ? headRuns : [];
  const ids = (r) => (Number.isFinite(r.databaseId ?? r.id) ? r.databaseId ?? r.id : -Infinity);
  for (const W of new Set(Array.isArray(readyWorkflows) ? readyWorkflows : [])) {
    let newest = null;
    let newestAt = -Infinity;
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const path = typeof row.path === 'string' ? row.path : '';
      if (!runPathMatches(path, W) || !PR_EVENTS.includes(row.event)) continue;
      const at = Date.parse(row.createdAt ?? row.created_at);
      if (Number.isNaN(at) || Number.isNaN(since) || at < since) continue;
      const concluded = String(row.status || '').toUpperCase() === 'COMPLETED';
      if (concluded && UNVERIFIED_CONCLUSIONS.includes(String(row.conclusion || '').toUpperCase())) continue;
      if (!newest || at > newestAt || (at === newestAt && ids(row) > ids(newest))) {
        newest = row;
        newestAt = at;
      }
    }
    if (!newest) verdict.awaiting.push(W);
    else if (String(newest.status || '').toUpperCase() !== 'COMPLETED') verdict.pending.push(W);
    else if (FAILING_CONCLUSIONS.includes(String(newest.conclusion || '').toUpperCase())) {
      verdict.failing.push({ name: newest.workflowName || newest.name || W, url: newest.html_url || newest.url || null });
    }
  }
  return verdict;
}

function classifyRollup({ rollup, headRefOid, localHead, hasPrCi, headRuns, readySince, readyWorkflows, now, headCommittedAt, prCreatedAt } = {}) {
  if (!Array.isArray(rollup) || typeof headRefOid !== 'string' || !headRefOid) {
    return result('read-failed', headRefOid, { reason: 'malformed-rollup' });
  }
  if (headRuns !== undefined && !Array.isArray(headRuns)) {
    return result('read-failed', headRefOid, { reason: 'malformed-head-runs' });
  }
  if (readyWorkflows !== undefined && readyWorkflows !== null
    && (!Array.isArray(readyWorkflows) || readyWorkflows.some((w) => typeof w !== 'string' || w === ''))) {
    return result('read-failed', headRefOid, { reason: 'malformed-ready-workflows' });
  }
  if (readySince !== undefined && readySince !== null && typeof readySince !== 'string') {
    return result('read-failed', headRefOid, { reason: 'malformed-ready-since' });
  }
  const readyActive = typeof readySince === 'string' && readySince !== '' && Array.isArray(readyWorkflows) && readyWorkflows.length > 0;
  if (readyActive && Number.isNaN(Date.parse(readySince))) {
    return result('read-failed', headRefOid, { reason: 'malformed-ready-since' });
  }
  if (typeof localHead !== 'string' || !localHead || headRefOid !== localHead) {
    return result('stale', headRefOid);
  }
  const entries = rollup.map(normalizeEntry);
  const checks = [...entries, ...(headRuns || []).map(normalizeHeadRun)];
  // A workflow can appear in both sources (a rollup job and its head run); name it once — the state is unaffected.
  const failing = [];
  for (const e of checks) {
    if (FAILING_CONCLUSIONS.includes(e.conclusion) && !failing.some((f) => f.name === e.name)) {
      failing.push({ name: e.name, url: e.url });
    }
  }
  if (failing.length > 0) return result('red', headRefOid, { failing });
  const held = heldChecks(rollup, headRuns);
  const pending = [...new Set([...checks.filter((e) => e.status !== 'COMPLETED').map((e) => e.name), ...held.map((h) => h.name)])];
  const awaiting = readyActive ? readyRunVerdict({ readySince, readyWorkflows, headRuns }).awaiting : [];
  const settle = prEventSettle({ hasPrCi, headRuns, headCommittedAt, prCreatedAt, now });
  if (pending.length > 0 || awaiting.length > 0 || held.length > 0 || settle.settling) {
    const extra = { pending };
    if (settle.settling) extra.prEventSettle = { until: settle.until };
    if (held.length > 0) extra.held = held;
    if (awaiting.length > 0) extra.awaitingReadyRun = awaiting;
    return result('pending', headRefOid, extra);
  }
  if (entries.length === 0) return result(hasPrCi ? 'pending' : 'no-ci', headRefOid);
  return result('green', headRefOid);
}

// How many distinct checks the head carries and how many of them still run, over the rollup and
// the head's workflow runs. A red verdict returns before pending is computed, so the counts are
// their own read. Null when the rollup is not a list.
function checkCounts({ rollup, headRuns } = {}) {
  if (!Array.isArray(rollup)) return null;
  const checks = [];
  for (const [rows, normalize] of [[rollup, normalizeEntry], [Array.isArray(headRuns) ? headRuns : [], normalizeHeadRun]]) {
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const e = normalize(raw);
      if (e.name) checks.push({ ...e, key: orderKey(raw), workflow: workflowOf(raw) });
    }
  }
  // A template row the classification drops as superseded (#6659) is not a check here either.
  const superseded = supersededTemplateRows(checks);
  const running = new Set();
  const all = new Set();
  for (const e of checks) {
    if (superseded.has(e.name)) continue;
    all.add(e.name);
    if (e.status !== 'COMPLETED') running.add(e.name);
  }
  return { total: all.size, finished: all.size - running.size, running: running.size };
}

// Only the newest run of a workflow counts at the base tip: `gh run list --commit`
// returns every run for the sha, so a failure a later run of the same workflow
// superseded would otherwise mark a real PR failure inherited (check-runs and
// statuses are already latest-per-name from the API). A row with no numeric
// `databaseId` cannot be ordered, so it is dropped: at the base tip a counted
// failure can only make the verdict looser (more checks read inherited), and a
// dropped one can only leave it red — the fail-closed direction.
function newestRunPerWorkflow(runs) {
  const newest = new Map();
  for (const r of runs) {
    const key = r && (r.workflowName || r.name);
    if (!key || !Number.isFinite(r.databaseId)) continue;
    const cur = newest.get(key);
    if (!cur || r.databaseId > cur.databaseId) newest.set(key, r);
  }
  return [...newest.values()];
}

// Names failing at the integration-branch tip, from the three REST reads the
// CLI makes there (check-runs, commit statuses, workflow runs). First-seen
// order, de-duplicated; an unnamed row is never a name to match against.
function failingNamesAt({ checkRuns, statuses, runs } = {}) {
  for (const [field, value] of [['checkRuns', checkRuns], ['statuses', statuses], ['runs', runs]]) {
    if (!Array.isArray(value)) throw new Error(`malformed base read: ${field}`);
  }
  const rows = [...checkRuns.map(normalizeHeadRun), ...statuses.map(normalizeEntry), ...newestRunPerWorkflow(runs).map(normalizeHeadRun)];
  return [...new Set(rows.filter((e) => e.name != null && FAILING_CONCLUSIONS.includes(e.conclusion)).map((e) => e.name))];
}

// `base` is { sha, failing } on a successful read, { sha, reason } on a failed
// one. Only a `red` verdict can change: a failed read leaves it plain red.
function applyBaseComparison(verdict, base) {
  if (verdict.state !== 'red') return verdict;
  if (!base || base.reason) {
    return { ...verdict, baseSha: base?.sha ?? null, baseReason: base?.reason || 'base not read' };
  }
  const failing = verdict.failing.map((f) => ({ ...f, inherited: f.name != null && base.failing.includes(f.name) }));
  const state = failing.length > 0 && failing.every((f) => f.inherited) ? 'inherited-red' : 'red';
  return { ...verdict, state, failing, baseSha: base.sha };
}

module.exports = { FAILING_CONCLUSIONS, HELD_CONCLUSIONS, HEAD_RUN_FIELDS, heldChecks, supersededTemplateRows, PR_EVENTS, PR_EVENT_SETTLE_MS, prEventSettle, headCommittedAtArgs, normalizeEntry, normalizeHeadRun, readyRunVerdict, classifyRollup, checkCounts, failingNamesAt, applyBaseComparison };
