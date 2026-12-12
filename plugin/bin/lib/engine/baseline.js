'use strict';
// The v6 baseline (#6389): what one merged size:low record cost v6's session lane, the number the engine's report
// sets its own cost per merged item against. It counts by RULE below: the run-directory archive names the runs, gh
// says which records were merged by their pull request and carried size:low, and the session transcripts (the main
// one and every subagent one) give the tokens, weighted per million with the engine's weights.json. A session that
// ran several record runs is split by working folder: each transcript entry goes to the record run whose worktree
// holds its folder (the deepest worktree wins; two runs holding the same one attribute to neither), and the entries
// under no record run's worktree are the session's pool, shared equally among its record runs. A session's runs are
// its record runs only; the drain's own dispatch, tidy and release directories take no share. For a session of two or
// more runs, a run with no worktree is left out as no-worktree and one with no entry of its own as nothing-attributed;
// all of them are left out as shared-session when a run's work is in another session's transcript. A lone record run
// is counted whole, its attributed tokens and its pool listed apart. In any session, an `{ts}-adhoc-standalone`
// directory that committed outside every record run's worktree, or whose events cannot be read, leaves the runs out
// as shared-session.
//
// The maintainer runs it once by hand through tools/engine-baseline.js, which supplies the real gh runner and writes
// baseline.json into the engine's folder on the machine ($CLAUDE_TWEAKS_ENGINE_DIR, else ~/.claude-tweaks/engine);
// that file stays on the machine, and its validator lives here, not in shapes.js. The size:medium baseline's committed
// projection (committedBaseline) is written into the repository at plugin/engine/baseline-medium.json by
// tools/engine-baseline.js --size medium; its validator lives here too. This module starts no process (only worker.js
// under lib/engine/ may, behind the sandbox guard): gh comes in as the `runner` parameter. The tests build
// their own fixture archive, transcripts and fake gh runner. The same rule counts the medium baseline (#7006): a `size`
// parameter swaps the size label it filters on and the one size word in the rule it reports.
const fs = require('node:fs');
const path = require('node:path');
const { readUsage, locateTranscripts, subagentsDirFor } = require('../timing/transcript');
const { TOKEN_KINDS, result } = require('./shapes');
const { lstatType } = require('../path-guard');
const { isPathContained } = require('../shared-primitives');
const { priorWorktree } = require('../run-state-worktree');
const { normalizeLabelNames } = require('../issues/record-vocabulary');

const RULE = 'The thirty most recently merged size:low records that v6\'s session lane built one record to a run, ordered by '
  + 'their pull request\'s merge time; tokens by kind and model from the session transcript and its subagent '
  + 'transcripts, the largest value per message, weighted per million tokens with weights.json; tokens of a model '
  + 'weights.json has no entry for are listed but add no points; the median of the records\' points. A session that '
  + 'ran several record runs is split by working folder: each entry goes to the record run whose worktree holds its '
  + 'folder, and the entries under no record run\'s worktree are shared equally among the session\'s record runs; a run '
  + 'of such a session with no worktree is left out as no-worktree, one with no entry of its own as '
  + 'nothing-attributed, and all of its runs as shared-session when one of them was run from another session\'s '
  + 'transcript. A session\'s runs are also left out as shared-session when an ad-hoc standalone run opened in the '
  + 'session committed outside every record run\'s worktree or its events cannot be read, and a run is left out as '
  + 'shared-session when its second session id is named by another directory.';
const SIZES = ['size:low', 'size:medium'];
// The rule a given size's baseline is counted by: RULE with its one size:low replaced by that size.
function ruleFor(size) {
  if (!SIZES.includes(size)) throw new TypeError(`size must be one of ${SIZES.join(', ')}`);
  return RULE.replace('size:low', size);
}
const MAX_RECORDS = 30;
const THIN_BELOW = 10;
const RUN_DIR_RE = /^\d{4}-\d{2}-\d{2}T\d{6}-record-(\d+)$/;
// The same test as isAdHocRunDir in ../hooks/context.js, copied rather than required: that module loads process
// probes, and this one starts no process. The names read here are the archive's, already on disk.
const ADHOC_DIR_RE = /-adhoc-standalone$/;
const STANDALONE_DIR_RE = /^\d{4}-\d{2}-\d{2}T\d{6}-record-(\d+)-standalone$/;
const SPEC_DIR_RE = /^\d{4}-\d{2}-\d{2}T\d{6}-spec-(\d+(?:-\d+)*)$/;

// A run directory's name -> the records it built: one for `-record-N` and `-record-N-standalone`, the id list of
// `-spec-A-B-…`, none for any other name.
function recordsOfRunName(name) {
  const one = RUN_DIR_RE.exec(name) || STANDALONE_DIR_RE.exec(name);
  if (one) return [Number(one[1])];
  const spec = SPEC_DIR_RE.exec(name);
  return spec ? [...new Set(spec[1].split('-').map(Number))] : [];
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isAbsPath = (p) => typeof p === 'string' && path.isAbsolute(p);

function readJsonOrNull(fsImpl, file) {
  try { return JSON.parse(fsImpl.readFileSync(file, 'utf8')); } catch { return null; }
}

// Every distinct session id a run-state names (`sessionId` first, then `owner.sessionId`): the first is the session whose
// transcript is read, and all of them feed the shared-session check.
function sessionIdsOf(state) {
  if (!isObject(state)) return [];
  const ids = [state.sessionId, isObject(state.owner) ? state.owner.sessionId : null];
  return [...new Set(ids.filter((id) => typeof id === 'string' && id))];
}

// An ad-hoc directory (the hooks open one in the session of any run) holds other work when its events.jsonl is there
// and cannot be read or parsed, or records a `commit` event whose `dir` is not an absolute path to one of the
// session's record runs' `worktrees` or under it (a relative `dir` cannot be placed, so it counts; a null or relative
// worktree holds nothing). No events.jsonl is no commit. Reads through fsImpl only.
function holdsOtherWork(adhocDir, worktrees, fsImpl) {
  const own = worktrees.filter(isAbsPath);
  const inOwn = (dir) => isAbsPath(dir) && own.some((wt) => isPathContained(dir, wt, { orEqual: true }));
  const file = path.join(adhocDir, 'events.jsonl');
  if (lstatType(file, { fsImpl }).type === 'missing') return false;
  try {
    for (const text of fsImpl.readFileSync(file, 'utf8').split('\n')) {
      if (!text.trim()) continue;
      const ev = JSON.parse(text);
      if (isObject(ev) && ev.type === 'commit' && !inOwn(ev.dir)) return true;
    }
  } catch { return true; }
  return false;
}

// { archiveDir, fsImpl? } -> [{ runId, record, sessionId, pr }] in run-id order. Throws when the archive cannot be
// listed. A run is kept when its directory is one record's (not -standalone), its manifest's lane is not driver (an
// absent manifest passes), and its run-state names a session and a PR number. `sessionId` is the one whose transcript
// is read. The session's runs (its members) are every directory, archived or live beside the archive in its parent,
// that builds a record (`-record-N`, `-record-N-standalone`, `-spec-…`) and names that session (`sessionId` or
// `owner.sessionId`); any other directory naming it (dispatch, tidy, release standalone) is the session's own work.
// A session of two or more members is split between them, so each needs a worktree (`no-worktree` otherwise). The
// run is left out as shared-session when a member of a several-run session names two different sessions (its work is
// in another transcript), when its own second id is named by any other directory, or when an
// `{ts}-adhoc-standalone` directory of the session holds other work than its members', see holdsOtherWork. A run's
// worktree is its run-state's `worktree`, else `worktreeAtClose` (an archived run's `worktree` is null).
function selectRuns({ archiveDir, fsImpl = fs }) {
  return selection({ archiveDir, fsImpl }).kept.map(({ runId, record, sessionId, pr }) => ({ runId, record, sessionId, pr }));
}

// selectRuns' work, plus every record-shaped directory it leaves out: { kept, left: [{ runId, record, reason }] }, the
// reason one of no-session, shared-session, no-worktree, no-pr, unreadable-manifest, driver-lane. Each kept entry
// also carries the run's `worktree` and its session's `members` ([{ runId, worktree }], itself included). Directories
// that are not record-shaped are never listed.
function selection({ archiveDir, fsImpl = fs }) {
  const names = fsImpl.readdirSync(archiveDir).sort();
  const shaped = [];
  const sessionCount = new Map();
  const adhoc = new Map(); // session id -> the ad-hoc directories naming it
  const membersBySession = new Map(); // session id -> [{ runId, worktree, twoIds }], the record runs naming it
  const countDir = (name, dir, state) => {
    const ids = sessionIdsOf(state);
    const isAdhoc = ADHOC_DIR_RE.test(name);
    const member = recordsOfRunName(name).length > 0
      ? { runId: name, worktree: priorWorktree(state), twoIds: ids.length > 1 } : null;
    for (const id of ids) {
      if (isAdhoc) {
        adhoc.set(id, [...(adhoc.get(id) || []), dir]);
      } else {
        sessionCount.set(id, (sessionCount.get(id) || 0) + 1);
      }
      if (member) membersBySession.set(id, [...(membersBySession.get(id) || []), member]);
    }
    return ids;
  };
  for (const runId of names) {
    const dir = path.join(archiveDir, runId);
    if (lstatType(dir, { fsImpl }).type !== 'directory') continue;
    const state = readJsonOrNull(fsImpl, path.join(dir, 'run-state.json'));
    const ids = countDir(runId, dir, state);
    if (RUN_DIR_RE.test(runId)) shaped.push({ runId, dir, state, sessionId: ids[0] || null, ids });
  }
  // A run still live sits beside the archive in its parent (the pipelines directory): a session it names served more
  // than the archived run, so its ids count too. The archive itself is not one of them, nor is a directory named like
  // an archived run: that is the same run left behind by a partial archive move or a late write, not a second one.
  const archivePath = path.resolve(archiveDir);
  const pipelinesDir = path.dirname(archivePath);
  const archived = new Set(names);
  for (const name of fsImpl.readdirSync(pipelinesDir)) {
    const dir = path.join(pipelinesDir, name);
    if (dir === archivePath || archived.has(name) || lstatType(dir, { fsImpl }).type !== 'directory') continue;
    countDir(name, dir, readJsonOrNull(fsImpl, path.join(dir, 'run-state.json')));
  }
  const kept = [];
  const left = [];
  for (const { runId, dir, state, sessionId, ids } of shaped) {
    const record = Number(RUN_DIR_RE.exec(runId)[1]);
    const leave = (reason) => left.push({ runId, record, reason });
    if (!sessionId) { leave('no-session'); continue; }
    const members = membersBySession.get(sessionId);
    if (members.length > 1 && members.some((m) => m.twoIds)) { leave('shared-session'); continue; }
    if (ids.slice(1).some((id) => sessionCount.get(id) !== 1)) { leave('shared-session'); continue; }
    const adhocDirs = new Set(ids.flatMap((id) => adhoc.get(id) || []));
    const worktrees = members.map((m) => m.worktree);
    if ([...adhocDirs].some((d) => holdsOtherWork(d, worktrees, fsImpl))) { leave('shared-session'); continue; }
    const worktree = priorWorktree(state);
    if (members.length > 1 && !worktree) { leave('no-worktree'); continue; }
    const pr = isObject(state.pr) ? state.pr.number : null;
    if (!Number.isInteger(pr) || pr < 1) { leave('no-pr'); continue; }
    const manifestFile = path.join(dir, 'manifest.json');
    if (lstatType(manifestFile, { fsImpl }).type !== 'missing') {
      const manifest = readJsonOrNull(fsImpl, manifestFile);
      if (!isObject(manifest)) { leave('unreadable-manifest'); continue; }
      if (manifest.lane === 'driver') { leave('driver-lane'); continue; }
    }
    kept.push({ runId, record, sessionId, pr, worktree, members: members.map((m) => ({ runId: m.runId, worktree: m.worktree })) });
  }
  return { kept, left };
}

// A model id -> its family word (the weights.json key a family's tokens are weighted by), or null for any other id,
// which is then keyed by the full id.
function familyOf(modelId) {
  const m = /^claude-(?:[a-z0-9.]+-)*?(opus|sonnet|haiku|fable)(?:-|$)/.exec(String(modelId || ''));
  return m ? m[1] : null;
}

const zeroTokens = () => Object.fromEntries(TOKEN_KINDS.map((k) => [k, 0]));

// A usage row's tokens, keyed by model ({ input, output, cacheWrite, cacheRead }), added into `out`. A row that is
// not an assistant's or holds no tokens adds nothing. readUsage keeps each message's largest values on its first row
// and zeroes the rest, so summing rows counts a message once.
function addRow(out, row) {
  if (row.role !== 'assistant') return;
  const add = { input: row.inputTokens, output: row.outputTokens, cacheWrite: row.cacheCreate, cacheRead: row.cacheRead };
  if (TOKEN_KINDS.every((k) => !add[k])) return;
  const key = familyOf(row.model) || row.model || 'unknown';
  const t = out[key] || (out[key] = zeroTokens());
  for (const k of TOKEN_KINDS) t[k] += add[k];
}

// (rows read with keepCwd, runs [{ runId, worktree }]) -> { byRun: Map<runId, tokens>, unattributed: tokens }. A row
// goes to the run whose worktree is the deepest one holding its cwd, and only when exactly one run holds that
// worktree; every other row (a relative or missing cwd, a cwd under no worktree, a worktree two runs hold) is
// unattributed. A relative or missing worktree holds nothing.
function attribute(rows, runs) {
  const byRun = new Map(runs.map((r) => [r.runId, {}]));
  const unattributed = {};
  // A worktree's depth is its resolved path's length: every holder of a row contains the same cwd, so the holders lie
  // on one chain of nested folders and the longest path is the deepest.
  const held = runs.filter((r) => isAbsPath(r.worktree)).map((r) => ({ runId: r.runId, worktree: r.worktree, depth: path.resolve(r.worktree).length }));
  for (const row of rows) {
    const holders = isAbsPath(row.cwd) ? held.filter((r) => isPathContained(row.cwd, r.worktree, { orEqual: true })) : [];
    // With no holder, Math.max() is -Infinity, no run matches it, and the row goes to the pool.
    const deepest = Math.max(...holders.map((r) => r.depth));
    const at = holders.filter((r) => r.depth === deepest);
    addRow(at.length === 1 ? byRun.get(at[0].runId) : unattributed, row);
  }
  return { byRun, unattributed };
}

// A token key is weighted when weights.json holds an entry for it with a non-negative number per token kind: the
// validated sonnet and opus, or any other model family the maintainer added (the validator lets extra keys through
// unchecked, so the check is made here). Every other key is listed as unweighted.
const isWeightEntry = (w) => isObject(w) && TOKEN_KINDS.every((k) => typeof w[k] === 'number' && Number.isFinite(w[k]) && w[k] >= 0);
const weightedKeys = (tokens, weights) => Object.keys(tokens).filter((k) => Object.hasOwn(weights, k) && isWeightEntry(weights[k]));

function pointsOf(tokens, weights) {
  let points = 0;
  for (const key of weightedKeys(tokens, weights)) {
    for (const kind of TOKEN_KINDS) points += (tokens[key][kind] / 1e6) * weights[key][kind];
  }
  return points;
}

function median(numbers) {
  if (!numbers.length) return null;
  const s = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// The session's agent-*.jsonl files under its subagents directory, walked recursively (workflow agents sit at
// subagents/workflows/{id}/). Symlinks are not followed.
function agentFiles(dir, fsImpl = fs) {
  let entries;
  try {
    entries = fsImpl.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    // Only an absent directory means no subagents; any other failure propagates so the caller skips the record
    // as unreadable rather than undercounting it.
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    throw err;
  }
  const out = [];
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...agentFiles(p, fsImpl));
    else if (e.isFile() && /^agent-.+\.jsonl$/.test(e.name)) out.push(p);
  }
  return out;
}

function ghJson(runner, args) {
  try {
    const v = JSON.parse(runner(args));
    return isObject(v) ? v : null;
  } catch { return null; }
}

// One selected run -> { ok: { …, transcript } } or { skip: reason }.
function qualify(sel, { configDirs, runner, size }) {
  let transcript = null;
  for (const configDir of configDirs) {
    const found = locateTranscripts({ sessionId: sel.sessionId, configDir });
    if (found.length) { transcript = found[0].path; break; }
  }
  if (!transcript) return { skip: 'no-transcript' };
  const pr = ghJson(runner, ['pr', 'view', String(sel.pr), '--json', 'state,mergedAt,closingIssuesReferences']);
  if (!pr) return { skip: 'gh-failed' };
  if (pr.state !== 'MERGED' || typeof pr.mergedAt !== 'string') return { skip: 'not-merged' };
  const closing = Array.isArray(pr.closingIssuesReferences) ? pr.closingIssuesReferences : [];
  if (!closing.some((c) => c && c.number === sel.record)) return { skip: 'not-closed-by-pr' };
  const issue = ghJson(runner, ['issue', 'view', String(sel.record), '--json', 'labels,state']);
  if (!issue || !Array.isArray(issue.labels)) return { skip: 'gh-failed' };
  if (!normalizeLabelNames(issue.labels).includes(size)) return { skip: `not-${size.replace(':', '-')}` };
  if (issue.state !== 'CLOSED') return { skip: 'not-closed' };
  return { ok: { ...sel, mergedAt: pr.mergedAt, transcript } };
}

// `runner(args)` is gh, invoked as if `gh ${args.join(' ')}`, returning stdout; a throw is a failed call.
async function computeBaseline({ archiveDir, configDirs, weights, runner, now = new Date(), fsImpl = fs, size = 'size:low' }) {
  if (typeof runner !== 'function') throw new TypeError('computeBaseline needs a gh runner');
  const rule = ruleFor(size);
  const qualifying = [];
  // Every record-shaped run left out is listed with its reason, once per record: the first reason recorded wins.
  const skipped = [];
  const skippedRecords = new Set();
  const skip = (record, reason) => {
    if (skippedRecords.has(record)) return;
    skippedRecords.add(record);
    skipped.push({ record, reason });
  };
  // A record named by more than one run directory of the archive (`-record-N`, `-record-N-standalone`, or a `-spec-…`
  // id list holding N) was built more than once: which run's cost it carries cannot be told, so it is left out.
  const runsPerRecord = new Map();
  for (const name of fsImpl.readdirSync(archiveDir)) {
    const records = recordsOfRunName(name);
    if (!records.length || lstatType(path.join(archiveDir, name), { fsImpl }).type !== 'directory') continue;
    for (const r of records) runsPerRecord.set(r, (runsPerRecord.get(r) || 0) + 1);
  }
  for (const [record, count] of [...runsPerRecord].sort((a, b) => a[0] - b[0])) {
    if (count > 1) skip(record, 'record-in-several-runs');
  }
  const { kept, left } = selection({ archiveDir, fsImpl });
  for (const l of left) skip(l.record, l.reason);
  for (const sel of kept) {
    if (skippedRecords.has(sel.record)) continue;
    const q = qualify(sel, { configDirs, runner, size });
    if (q.skip) skip(sel.record, q.skip);
    else qualifying.push(q.ok);
  }
  qualifying.sort((a, b) => (a.mergedAt < b.mergedAt ? 1 : a.mergedAt > b.mergedAt ? -1 : 0));
  const records = [];
  // A session is read and attributed once, whatever number of its runs is counted: sessionId -> { byRun, unattributed }
  // or { failed: true }. Every kept run of a session carries the same members, so one attribution serves them all, and
  // only its token sums are kept, never the rows: a drain session's rows run to hundreds of thousands.
  const sessions = new Map();
  const attributionOf = async (q) => {
    if (!sessions.has(q.sessionId)) {
      const rows = [];
      try {
        for (const file of [q.transcript, ...agentFiles(subagentsDirFor(q.transcript))]) {
          // A loop, not a spread: spreading a very large transcript's rows throws RangeError, which the catch below
          // would misreport as an unreadable transcript.
          for (const r of await readUsage(file, { keepCwd: true })) rows.push(r);
        }
      } catch {
        sessions.set(q.sessionId, { failed: true });
        return sessions.get(q.sessionId);
      }
      sessions.set(q.sessionId, attribute(rows, q.members));
    }
    return sessions.get(q.sessionId);
  };
  for (const q of qualifying) {
    if (records.length >= MAX_RECORDS) { skip(q.record, 'over-cap'); continue; }
    const read = await attributionOf(q);
    if (read.failed) { skip(q.record, 'unreadable-transcript'); continue; }
    const { byRun, unattributed: unattributedTokens } = read;
    const tokens = byRun.get(q.runId);
    const sessionRuns = q.members.length;
    if (sessionRuns > 1 && !Object.keys(tokens).length) { skip(q.record, 'nothing-attributed'); continue; }
    // A transcript that reads fine but holds no assistant usage is not a cost of zero: it says nothing.
    if (sessionRuns === 1 && !Object.keys(tokens).length && !Object.keys(unattributedTokens).length) { skip(q.record, 'no-usage'); continue; }
    const attributedPoints = pointsOf(tokens, weights);
    const unattributedPoints = pointsOf(unattributedTokens, weights) / sessionRuns;
    const weighted = new Set([...weightedKeys(tokens, weights), ...weightedKeys(unattributedTokens, weights)]);
    const keys = [...new Set([...Object.keys(tokens), ...Object.keys(unattributedTokens)])];
    records.push({
      record: q.record, pr: q.pr, mergedAt: q.mergedAt, runId: q.runId, sessionId: q.sessionId,
      tokens, unattributedTokens, sessionRuns, attributedPoints, unattributedPoints,
      points: attributedPoints + unattributedPoints,
      unweighted: keys.filter((k) => !weighted.has(k)).sort(),
    });
  }
  return {
    v: 1,
    median: median(records.map((r) => r.points)),
    records,
    date: now.toISOString().slice(0, 10),
    rule,
    weights: weights.measured,
    thin: records.length < THIN_BELOW,
    skipped,
  };
}

const isCount = (v) => Number.isInteger(v) && v >= 0;
const isPosInt = (v) => Number.isInteger(v) && v >= 1;

function recordErrors(r, i) {
  const at = `records[${i}]`;
  if (!isObject(r)) return [`${at} must be an object`];
  const errors = [];
  if (!isPosInt(r.record)) errors.push(`${at}.record must be a positive integer`);
  if (!isPosInt(r.pr)) errors.push(`${at}.pr must be a positive integer`);
  for (const key of ['mergedAt', 'runId', 'sessionId']) {
    if (typeof r[key] !== 'string' || !r[key]) errors.push(`${at}.${key} must be a non-empty string`);
  }
  const isPoints = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  for (const key of ['points', 'attributedPoints', 'unattributedPoints']) {
    if (!isPoints(r[key])) errors.push(`${at}.${key} must be a non-negative number`);
  }
  if (isPoints(r.points) && isPoints(r.attributedPoints) && isPoints(r.unattributedPoints)
    && r.points !== r.attributedPoints + r.unattributedPoints) {
    errors.push(`${at}.points must be attributedPoints plus unattributedPoints`);
  }
  if (!isPosInt(r.sessionRuns)) errors.push(`${at}.sessionRuns must be a positive integer`);
  for (const field of ['tokens', 'unattributedTokens']) {
    if (!isObject(r[field])) { errors.push(`${at}.${field} must be an object`); continue; }
    for (const [key, t] of Object.entries(r[field])) {
      if (!isObject(t) || !TOKEN_KINDS.every((k) => isCount(t[k]))) errors.push(`${at}.${field}.${key} must hold a non-negative integer per token kind`);
    }
  }
  const listed = (k) => (isObject(r.tokens) && k in r.tokens) || (isObject(r.unattributedTokens) && k in r.unattributedTokens);
  if (!Array.isArray(r.unweighted) || !r.unweighted.every((k) => typeof k === 'string' && listed(k))) {
    errors.push(`${at}.unweighted must list keys of tokens or unattributedTokens`);
  }
  return errors;
}

function validateBaseline(obj) {
  if (!isObject(obj)) return result(['baseline must be an object']);
  const errors = [];
  if (obj.v !== 1) errors.push('v must be 1');
  if (!Array.isArray(obj.records)) errors.push('records must be an array');
  const records = Array.isArray(obj.records) ? obj.records : [];
  if (records.length > MAX_RECORDS) errors.push(`records must hold at most ${MAX_RECORDS}`);
  records.forEach((r, i) => errors.push(...recordErrors(r, i)));
  const points = records.map((r) => (isObject(r) ? r.points : NaN));
  const expected = points.every((p) => typeof p === 'number' && Number.isFinite(p)) ? median(points) : undefined;
  if (expected !== undefined && obj.median !== expected) errors.push('median must be the median of the records\' points');
  if (typeof obj.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.date)) errors.push('date must be YYYY-MM-DD');
  if (obj.rule !== RULE) errors.push('rule must be the counting rule');
  if (typeof obj.weights !== 'string' || !obj.weights) errors.push('weights must name the weights file\'s measured date');
  if (obj.thin !== (records.length < THIN_BELOW)) errors.push(`thin must be true exactly when fewer than ${THIN_BELOW} records`);
  if (!Array.isArray(obj.skipped) || !obj.skipped.every((s) => isObject(s) && isPosInt(s.record) && typeof s.reason === 'string' && s.reason)) {
    errors.push('skipped must list { record, reason }');
  }
  return result(errors);
}

// The public projection of a computed baseline, the form committed to the repository: no path, session or run id.
// The size is read back from the rule; a rule that is none of SIZES' throws.
function committedBaseline(full) {
  const size = SIZES.find((s) => ruleFor(s) === full.rule);
  if (!size) throw new TypeError('committedBaseline: the rule matches no known size');
  const count = full.records.length;
  return {
    v: 1,
    size,
    median: full.median,
    count,
    date: full.date,
    rule: full.rule,
    weights: full.weights,
    thin: count < THIN_BELOW,
    records: full.records.map((r) => ({ record: r.record, pr: r.pr, mergedAt: r.mergedAt, points: r.points })),
    skipped: full.skipped.map((s) => ({ record: s.record, reason: s.reason })).sort((a, b) => a.record - b.record),
  };
}

function validateCommittedBaseline(obj) {
  if (!isObject(obj)) return result(['baseline must be an object']);
  const errors = [];
  const isNonEmpty = (v) => typeof v === 'string' && v.length > 0;
  const isPoints = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!Number.isInteger(obj.v) || obj.v < 1) errors.push('v must be a positive integer');
  if (!SIZES.includes(obj.size)) errors.push(`size must be one of ${SIZES.join(', ')}`);
  if (!isPoints(obj.median)) errors.push('median must be a non-negative number');
  if (!isPosInt(obj.count)) errors.push('count must be a positive integer');
  if (typeof obj.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.date)) errors.push('date must be YYYY-MM-DD');
  if (!isNonEmpty(obj.rule)) errors.push('rule must be a non-empty string');
  else if (SIZES.includes(obj.size) && obj.rule !== ruleFor(obj.size)) errors.push('rule must be the counting rule for size');
  if (typeof obj.weights !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.weights)) errors.push('weights must be YYYY-MM-DD');
  if (!Array.isArray(obj.records)) {
    errors.push('records must be an array');
  } else {
    if (isPosInt(obj.count) && obj.count !== obj.records.length) errors.push('count must be the number of records');
    if (obj.thin !== (obj.records.length < THIN_BELOW)) errors.push(`thin must be true exactly when fewer than ${THIN_BELOW} records`);
    obj.records.forEach((r, i) => {
      const ok = isObject(r) && isPosInt(r.record) && isPosInt(r.pr) && isNonEmpty(r.mergedAt) && isPoints(r.points);
      if (!ok) errors.push(`records[${i}] must hold record, pr (positive integers), mergedAt (non-empty string) and points (non-negative number)`);
    });
  }
  if (!Array.isArray(obj.skipped) || !obj.skipped.every((s) => isObject(s) && isPosInt(s.record) && isNonEmpty(s.reason))) {
    errors.push('skipped must list { record, reason }');
  }
  return result(errors);
}

module.exports = {
  RULE, SIZES, ruleFor, MAX_RECORDS, THIN_BELOW, selectRuns, familyOf, attribute, pointsOf, weightedKeys, median, computeBaseline, validateBaseline,
  committedBaseline, validateCommittedBaseline,
};
