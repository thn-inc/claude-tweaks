'use strict';
// The v6 baseline (#6389): what one merged size:low record cost v6's session lane, the number the engine's report
// sets its own cost per merged item against. It counts by RULE below: the run-directory archive names the runs, gh
// says which records were merged by their pull request and carried size:low, and the session transcripts (the main
// one and every subagent one) give the tokens, weighted per million with the engine's weights.json. A session that
// also opened an `{ts}-adhoc-standalone` directory still served its run alone, unless that directory's events cannot
// be read or record a commit outside the run's own worktree.
//
// The maintainer runs it once by hand through tools/engine-baseline.js, which supplies the real gh runner and writes
// baseline.json into the engine's folder on the machine ($CLAUDE_TWEAKS_ENGINE_DIR, else ~/.claude-tweaks/engine);
// that file is never committed, and its validator lives here, not in shapes.js. This module starts no process (only
// worker.js under lib/engine/ may, behind the sandbox guard): gh comes in as the `runner` parameter. The tests build
// their own fixture archive, transcripts and fake gh runner.
const fs = require('node:fs');
const path = require('node:path');
const { readUsage, locateTranscripts, subagentsDirFor } = require('../timing/transcript');
const { TOKEN_KINDS, result } = require('./shapes');
const { lstatType } = require('../path-guard');
const { isPathContained } = require('../shared-primitives');
const { priorWorktree } = require('../run-state-worktree');
const { normalizeLabelNames } = require('../issues/record-vocabulary');

const RULE = 'The thirty most recently merged size:low records that v6\'s session lane built one record to a run, '
  + 'each run\'s session serving that run alone, ordered by their pull request\'s merge time; tokens by kind and model '
  + 'from the session transcript and its subagent transcripts, the largest value per message, weighted per million '
  + 'tokens with weights.json; tokens of a model weights.json has no entry for are listed but add no points; the '
  + 'median of the records\' points. An ad-hoc standalone run opened in a run\'s session does not count against that, '
  + 'unless it committed outside the run\'s own worktree or its events cannot be read.';
const SIZE_LABEL = 'size:low';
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
// and cannot be read or parsed, or records a `commit` event whose `dir` is not an absolute path to the run's own
// worktree or under it (`own` null: a run with no worktree has none; a relative `dir` cannot be placed, so it counts).
// No events.jsonl is no commit. Reads through fsImpl only.
function holdsOtherWork(adhocDir, own, fsImpl) {
  const file = path.join(adhocDir, 'events.jsonl');
  if (lstatType(file, { fsImpl }).type === 'missing') return false;
  try {
    for (const text of fsImpl.readFileSync(file, 'utf8').split('\n')) {
      if (!text.trim()) continue;
      const ev = JSON.parse(text);
      if (isObject(ev) && ev.type === 'commit' && !(own && typeof ev.dir === 'string' && path.isAbsolute(ev.dir) && isPathContained(ev.dir, own, { orEqual: true }))) return true;
    }
  } catch { return true; }
  return false;
}

// { archiveDir, fsImpl? } -> [{ runId, record, sessionId, pr }] in run-id order. Throws when the archive cannot be
// listed. A run is kept when its directory is one record's (not -standalone), its manifest's lane is not driver (an
// absent manifest passes), its run-state names a session and a PR number, and no other directory of the archive, of
// any name (standalone, multi-record, spec), nor any live run directory beside the archive in its parent, names a
// session id it names (`sessionId` or `owner.sessionId`): the session must have served that run alone. `sessionId`
// is the one whose transcript is read. The one exception is an `{ts}-adhoc-standalone` directory, archived or live
// (the hooks open one in a session whatever it runs): it counts only when it holds other work than the run's own, see
// holdsOtherWork. The run's own worktree is its run-state's `worktree`, else `worktreeAtClose` (an archived run's
// `worktree` is null).
function selectRuns({ archiveDir, fsImpl = fs }) {
  return selection({ archiveDir, fsImpl }).kept;
}

// selectRuns' work, plus every record-shaped directory it leaves out: { kept, left: [{ runId, record, reason }] }, the
// reason one of no-session, shared-session, no-pr, unreadable-manifest, driver-lane. Directories that are not
// record-shaped are never listed.
function selection({ archiveDir, fsImpl = fs }) {
  const names = fsImpl.readdirSync(archiveDir).sort();
  const shaped = [];
  const sessionCount = new Map();
  const adhoc = new Map(); // session id -> the ad-hoc directories naming it
  const countDir = (name, dir, ids) => {
    const isAdhoc = ADHOC_DIR_RE.test(name);
    for (const id of ids) {
      if (isAdhoc) {
        adhoc.set(id, [...(adhoc.get(id) || []), dir]);
      } else {
        sessionCount.set(id, (sessionCount.get(id) || 0) + 1);
      }
    }
  };
  for (const runId of names) {
    const dir = path.join(archiveDir, runId);
    if (lstatType(dir, { fsImpl }).type !== 'directory') continue;
    const state = readJsonOrNull(fsImpl, path.join(dir, 'run-state.json'));
    const ids = sessionIdsOf(state);
    countDir(runId, dir, ids);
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
    countDir(name, dir, sessionIdsOf(readJsonOrNull(fsImpl, path.join(dir, 'run-state.json'))));
  }
  const kept = [];
  const left = [];
  for (const { runId, dir, state, sessionId, ids } of shaped) {
    const record = Number(RUN_DIR_RE.exec(runId)[1]);
    const leave = (reason) => left.push({ runId, record, reason });
    if (!sessionId) { leave('no-session'); continue; }
    if (ids.some((id) => sessionCount.get(id) !== 1)) { leave('shared-session'); continue; }
    const own = priorWorktree(state);
    const adhocDirs = new Set(ids.flatMap((id) => adhoc.get(id) || []));
    if ([...adhocDirs].some((d) => holdsOtherWork(d, own, fsImpl))) { leave('shared-session'); continue; }
    const pr = isObject(state.pr) ? state.pr.number : null;
    if (!Number.isInteger(pr) || pr < 1) { leave('no-pr'); continue; }
    const manifestFile = path.join(dir, 'manifest.json');
    if (lstatType(manifestFile, { fsImpl }).type !== 'missing') {
      const manifest = readJsonOrNull(fsImpl, manifestFile);
      if (!isObject(manifest)) { leave('unreadable-manifest'); continue; }
      if (manifest.lane === 'driver') { leave('driver-lane'); continue; }
    }
    kept.push({ runId, record, sessionId, pr });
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

// paths -> { [modelKey]: { input, output, cacheWrite, cacheRead } }. readUsage keeps each message's largest values
// on its first row and zeroes the rest, so summing rows counts a message once. A row with no tokens adds no key.
async function tokensOf(paths) {
  const out = {};
  for (const file of paths) {
    for (const row of await readUsage(file)) {
      if (row.role !== 'assistant') continue;
      const add = { input: row.inputTokens, output: row.outputTokens, cacheWrite: row.cacheCreate, cacheRead: row.cacheRead };
      if (TOKEN_KINDS.every((k) => !add[k])) continue;
      const key = familyOf(row.model) || row.model || 'unknown';
      const t = out[key] || (out[key] = zeroTokens());
      for (const k of TOKEN_KINDS) t[k] += add[k];
    }
  }
  return out;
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
function qualify(sel, { configDirs, runner }) {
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
  if (!normalizeLabelNames(issue.labels).includes(SIZE_LABEL)) return { skip: 'not-size-low' };
  if (issue.state !== 'CLOSED') return { skip: 'not-closed' };
  return { ok: { ...sel, mergedAt: pr.mergedAt, transcript } };
}

// `runner(args)` is gh, invoked as if `gh ${args.join(' ')}`, returning stdout; a throw is a failed call.
async function computeBaseline({ archiveDir, configDirs, weights, runner, now = new Date(), fsImpl = fs }) {
  if (typeof runner !== 'function') throw new TypeError('computeBaseline needs a gh runner');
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
    const q = qualify(sel, { configDirs, runner });
    if (q.skip) skip(sel.record, q.skip);
    else qualifying.push(q.ok);
  }
  qualifying.sort((a, b) => (a.mergedAt < b.mergedAt ? 1 : a.mergedAt > b.mergedAt ? -1 : 0));
  const records = [];
  for (const q of qualifying) {
    if (records.length >= MAX_RECORDS) { skip(q.record, 'over-cap'); continue; }
    let tokens;
    try {
      tokens = await tokensOf([q.transcript, ...agentFiles(subagentsDirFor(q.transcript))]);
    } catch {
      skip(q.record, 'unreadable-transcript');
      continue;
    }
    // A transcript that reads fine but holds no assistant usage is not a cost of zero: it says nothing.
    if (!Object.keys(tokens).length) { skip(q.record, 'no-usage'); continue; }
    const weighted = weightedKeys(tokens, weights);
    records.push({
      record: q.record, pr: q.pr, mergedAt: q.mergedAt, runId: q.runId, sessionId: q.sessionId,
      points: pointsOf(tokens, weights), tokens,
      unweighted: Object.keys(tokens).filter((k) => !weighted.includes(k)).sort(),
    });
  }
  return {
    v: 1,
    median: median(records.map((r) => r.points)),
    records,
    date: now.toISOString().slice(0, 10),
    rule: RULE,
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
  if (typeof r.points !== 'number' || !Number.isFinite(r.points) || r.points < 0) errors.push(`${at}.points must be a non-negative number`);
  if (!isObject(r.tokens)) errors.push(`${at}.tokens must be an object`);
  else {
    for (const [key, t] of Object.entries(r.tokens)) {
      if (!isObject(t) || !TOKEN_KINDS.every((k) => isCount(t[k]))) errors.push(`${at}.tokens.${key} must hold a non-negative integer per token kind`);
    }
  }
  if (!Array.isArray(r.unweighted) || !r.unweighted.every((k) => typeof k === 'string' && isObject(r.tokens) && k in r.tokens)) {
    errors.push(`${at}.unweighted must list keys of tokens`);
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

module.exports = {
  RULE, MAX_RECORDS, THIN_BELOW, selectRuns, familyOf, tokensOf, pointsOf, weightedKeys, median, computeBaseline, validateBaseline,
};
