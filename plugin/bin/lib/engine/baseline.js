'use strict';
// The v6 baseline (#6389): what one merged size:low record cost v6's session lane, the number the engine's report
// sets its own cost per merged item against. It counts by RULE below: the run-directory archive names the runs, gh
// says which records were merged by their pull request and carried size:low, and the session transcripts (the main
// one and every subagent one) give the tokens, weighted per million with the engine's weights.json.
//
// The maintainer runs it once by hand: `node plugin/bin/lib/engine/baseline.js [--archive <dir>] [--config-dir <dir>]
// [--engine-dir <dir>]`. It writes baseline.json into the engine's folder on the machine ($CLAUDE_TWEAKS_ENGINE_DIR,
// else ~/.claude-tweaks/engine); that file is never committed, and its validator lives here, not in shapes.js. The
// tests build their own fixture archive, transcripts and fake gh runner.
//
// Exit codes: 0 written; 1 weights.json missing or invalid, the archive unreadable or the main checkout not found;
// 2 a bad flag.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { readUsage, locateTranscripts, subagentsDirFor } = require('../timing/transcript');
const { validateWeights, WEIGHT_MODELS, TOKEN_KINDS, result } = require('./shapes');
const { ghOptions } = require('../repo-resolve');
const { writeFileAtomic } = require('../atomic-write');
const { lstatType } = require('../path-guard');
const { GH_TIMEOUT_MS } = require('../shared-primitives');
const { normalizeLabelNames } = require('../issues/record-vocabulary');

const RULE = 'The thirty most recently merged size:low records that v6\'s session lane built one record to a run, '
  + 'each run\'s session serving that run alone, ordered by their pull request\'s merge time; tokens by kind and model '
  + 'from the session transcript and its subagent transcripts, the largest value per message, weighted per million '
  + 'tokens with weights.json; tokens of a model weights.json has no entry for are listed but add no points; the '
  + 'median of the records\' points.';
const MAX_RECORDS = 30;
const THIN_BELOW = 10;
const RUN_DIR_RE = /^\d{4}-\d{2}-\d{2}T\d{6}-record-(\d+)$/;
const SIZE_LABEL = 'size:low';

function defaultRunner(args) {
  return execFileSync('gh', args, ghOptions(args, {
    encoding: 'utf8', windowsHide: true, timeout: GH_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'],
  }));
}

// Local only (rev-parse), so it owes no timeout.
function defaultGit(args, { cwd } = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function readJsonOrNull(fsImpl, file) {
  try { return JSON.parse(fsImpl.readFileSync(file, 'utf8')); } catch { return null; }
}

function sessionOf(state) {
  if (!isObject(state)) return null;
  if (typeof state.sessionId === 'string' && state.sessionId) return state.sessionId;
  if (isObject(state.owner) && typeof state.owner.sessionId === 'string' && state.owner.sessionId) return state.owner.sessionId;
  return null;
}

// { archiveDir, fsImpl? } -> [{ runId, record, sessionId, pr }] in run-id order. Throws when the archive cannot be
// listed. A run is kept when its directory is one record's (not -standalone), its manifest's lane is not driver (an
// absent manifest passes), its run-state names a session and a PR number, and no other record-shaped directory of
// the archive names the same session.
function selectRuns({ archiveDir, fsImpl = fs }) {
  const names = fsImpl.readdirSync(archiveDir).filter((n) => RUN_DIR_RE.test(n)).sort();
  const shaped = [];
  const sessionCount = new Map();
  for (const runId of names) {
    const dir = path.join(archiveDir, runId);
    if (lstatType(dir, { fsImpl }).type !== 'directory') continue;
    const state = readJsonOrNull(fsImpl, path.join(dir, 'run-state.json'));
    const sessionId = sessionOf(state);
    if (sessionId) sessionCount.set(sessionId, (sessionCount.get(sessionId) || 0) + 1);
    shaped.push({ runId, dir, state, sessionId });
  }
  const kept = [];
  for (const { runId, dir, state, sessionId } of shaped) {
    if (!sessionId || sessionCount.get(sessionId) !== 1) continue;
    const pr = isObject(state.pr) ? state.pr.number : null;
    if (!Number.isInteger(pr) || pr < 1) continue;
    const manifestFile = path.join(dir, 'manifest.json');
    if (lstatType(manifestFile, { fsImpl }).type !== 'missing') {
      const manifest = readJsonOrNull(fsImpl, manifestFile);
      if (!isObject(manifest) || manifest.lane === 'driver') continue;
    }
    kept.push({ runId, record: Number(RUN_DIR_RE.exec(runId)[1]), sessionId, pr });
  }
  return kept;
}

function familyOf(modelId) {
  const m = /^claude-(?:[a-z0-9.]+-)*?(opus|sonnet)(?:-|$)/.exec(String(modelId || ''));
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

const weightedKeys = (tokens, weights) => Object.keys(tokens).filter((k) => WEIGHT_MODELS.includes(k) && isObject(weights[k]));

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
  try { entries = fsImpl.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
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

async function computeBaseline({ archiveDir, configDirs, weights, runner = defaultRunner, now = new Date() }) {
  const qualifying = [];
  const skipped = [];
  for (const sel of selectRuns({ archiveDir })) {
    const q = qualify(sel, { configDirs, runner });
    if (q.skip) skipped.push({ record: sel.record, reason: q.skip });
    else qualifying.push(q.ok);
  }
  qualifying.sort((a, b) => (a.mergedAt < b.mergedAt ? 1 : a.mergedAt > b.mergedAt ? -1 : 0));
  const records = [];
  for (const q of qualifying.slice(0, MAX_RECORDS)) {
    const tokens = await tokensOf([q.transcript, ...agentFiles(subagentsDirFor(q.transcript))]);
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

const VALUE_FLAGS = new Set(['--archive', '--config-dir', '--engine-dir']);

function parseArgs(argv) {
  const opts = { archive: null, configDirs: [], engineDir: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!VALUE_FLAGS.has(flag)) return { error: `unknown argument: ${flag}` };
    const value = argv[i + 1];
    if (typeof value !== 'string' || !value || value.startsWith('--')) return { error: `${flag} needs a value` };
    i++;
    if (flag === '--archive') opts.archive = value;
    else if (flag === '--config-dir') opts.configDirs.push(value);
    else opts.engineDir = value;
  }
  return { opts };
}

async function run(argv, deps = {}) {
  const env = deps.env || process.env;
  const homedir = deps.homedir || os.homedir();
  const stdout = deps.stdout || ((s) => process.stdout.write(s));
  const stderr = deps.stderr || ((s) => process.stderr.write(s));
  const git = deps.git || defaultGit;
  const fail = (code, text) => { stderr(`baseline: ${text}\n`); return code; };

  const parsed = parseArgs(argv);
  if (parsed.error) return fail(2, parsed.error);
  const { opts } = parsed;
  const engineDir = opts.engineDir || env.CLAUDE_TWEAKS_ENGINE_DIR || path.join(homedir, '.claude-tweaks', 'engine');
  const configDirs = opts.configDirs.length ? opts.configDirs : [env.CLAUDE_CONFIG_DIR || path.join(homedir, '.claude')];

  const weightsFile = path.join(engineDir, 'weights.json');
  if (lstatType(weightsFile).type !== 'file') {
    return fail(1, `weights.json not found in ${engineDir}: the maintainer writes it from the token measurement (docs/engine-setup.md); run again after`);
  }
  const weights = readJsonOrNull(fs, weightsFile);
  const checked = validateWeights(weights);
  if (!checked.ok) return fail(1, `weights.json in ${engineDir} is not valid: ${checked.errors.join('; ')}`);

  let archiveDir = opts.archive;
  if (!archiveDir) {
    // The main checkout's archive, never a linked worktree's shadow [IL-127].
    try {
      const common = String(git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: deps.cwd || process.cwd() })).trim();
      archiveDir = path.join(path.dirname(common), '.claude-tweaks', 'pipelines', 'archive');
    } catch (err) {
      return fail(1, `cannot find the main checkout: ${String(err && err.message).split('\n')[0]}`);
    }
  }
  if (lstatType(archiveDir).type !== 'directory') return fail(1, `archive not found: ${archiveDir}`);

  const b = await computeBaseline({
    archiveDir, configDirs, weights, runner: deps.runner || defaultRunner, now: deps.now || new Date(),
  });
  const file = path.join(engineDir, 'baseline.json');
  writeFileAtomic(file, `${JSON.stringify(b, null, 2)}\n`);
  stdout(`baseline: ${b.median} over ${b.records.length} records${b.thin ? ', thin' : ''} -> ${file}\n`);
  return 0;
}

module.exports = {
  RULE, MAX_RECORDS, THIN_BELOW, selectRuns, familyOf, tokensOf, pointsOf, median, computeBaseline,
  validateBaseline, run, defaultRunner,
};

if (require.main === module) {
  run(process.argv.slice(2), {}).then((code) => { process.exitCode = code; }, (err) => {
    process.stderr.write(`baseline: ${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 1;
  });
}
