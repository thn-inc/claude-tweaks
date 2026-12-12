'use strict';

// #6395: the `engine-small` queue-pull pass core. Once `engine period keep` has set `engine-takes-small: on` and the project
// card on the integration branch says `engine: on`, the engine owns small, ready, granted records, so v6's queue pull leaves
// them alone: this module returns one `engine-small` exclusion entry per such record, except a record whose body carries
// the engine's failing-base marker (#6999), which is the session lane's. Pure over its inputs (key, card reader, stderr);
// queue-pull.js wires it as a PASSES row and the retained fence (queue-pull-script.md) mirrors it through runFence.
// Fails open: an unreadable or invalid card, or an unreadable key, excludes nothing with one Warning line.
// Do not require ./queue-pull at top level (it requires this module). The key is read through express/policy lazily.

const { isSmallRoute } = require('../engine/small-route');
const { parseProjectCard, validateProjectCard } = require('../engine/shapes');
const { hasBaseFailedMarker } = require('../engine/base-failed-marker');

// The same value as engine/admit.js's CARD_PATH, not imported: admit.js loads some forty modules the queue pull's fence does not need.
// tests/bin-lib/dispatch/queue-pull.test.js pins the two equal.
const CARD_PATH = '.claude-tweaks/project-card.yml';
const KEY = 'engine-takes-small';
const STOP_EXIT = 4;

const errText = (err) => (err && err.message) || String(err);

function readEngineTakesSmall({ resolvePolicy, stderr = process.stderr } = {}) {
  try {
    const resolve = resolvePolicy || require('../express/policy').defaultResolvePolicy;
    const entry = resolve([KEY], { runDir: null })[KEY];
    return !!entry && entry.value === 'on' && entry.invalid !== true;
  } catch (err) {
    stderr.write(`Warning: ${KEY} unreadable — no engine-small exclusions this pull: ${errText(err)}\n`);
    return false;
  }
}

// `run(cmd, args)` returns the command's stdout or throws. -> { ok: true, text } | { ok: false, cause }.
function readCardFromGit(run, integrationBranch) {
  if (!integrationBranch) return { ok: false, cause: 'no resolvable integration branch' };
  try {
    return { ok: true, text: String(run('git', ['show', `origin/${integrationBranch}:${CARD_PATH}`])) };
  } catch {
    // A fixed cause: git's own text differs by platform, and the retained fence and the module print the same line.
    return { ok: false, cause: `git show origin/${integrationBranch}:${CARD_PATH} failed` };
  }
}

// The card text -> { ok: true, engineOn } | { ok: false, cause }. A card the engine's own validator refuses is invalid.
function cardEngineState(text) {
  try {
    const card = parseProjectCard(text);
    const verdict = validateProjectCard(card);
    if (!verdict.ok) return { ok: false, cause: `invalid project card: ${verdict.errors[0]}` };
    return { ok: true, engineOn: card.engine === 'on' };
  } catch (err) {
    return { ok: false, cause: errText(err) };
  }
}

// keyOn: the resolved key; readCard: () => { ok, text | cause }, called only when the key is on.
function engineSmallExclusions({ groups, keyOn, readCard, stderr = process.stderr }) {
  if (!keyOn) return [];
  let read;
  try { read = readCard(); } catch (err) { read = { ok: false, cause: errText(err) }; }
  const state = read && read.ok === true ? cardEngineState(read.text) : { ok: false, cause: (read && read.cause) || 'no result' };
  if (!state.ok) {
    stderr.write(`Warning: engine-small project card unreadable — no engine-small exclusions this pull: ${state.cause}\n`);
    return [];
  }
  if (!state.engineOn) return [];
  const entries = [];
  // Singleton groups only, as driver-lane does: a small record inside a bundle or related group goes with its group.
  // A record carrying the engine's failing-base marker is the session lane's whatever its size (#6999).
  for (const g of groups) {
    if (Array.isArray(g) && g.length === 1 && isSmallRoute(g[0]) && !hasBaseFailedMarker(g[0].body)) entries.push({ reason: 'engine-small', records: [g[0].number], detail: { route: 'small' } });
  }
  if (entries.length > 0) stderr.write(`engine-small: left to the engine: ${entries.map((e) => `#${e.records[0]}`).join(', ')}\n`);
  return entries;
}

// The retained fence's compute half: real policy, real git; no append.
function entriesFromFiles({ groupsPath, integrationBranch, stderr = process.stderr, deps = {} }) {
  const fs = require('fs');
  const { execFileSync } = require('child_process');
  const keyOn = readEngineTakesSmall({ resolvePolicy: deps.resolvePolicy, stderr });
  const run = deps.run || ((cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, windowsHide: true }));
  const groups = keyOn ? JSON.parse(fs.readFileSync(groupsPath, 'utf8')) : [];
  return engineSmallExclusions({ groups, keyOn, readCard: () => readCardFromGit(run, integrationBranch), stderr });
}

// The fence's entry, with queue-pull.js's postures: a refused append stops the pull (exit 4, after printing the stop line
// itself); any other throw is a `queue-pull: engine-small:` step error and the pull goes on (exit 0).
function runFence({ exclusionsPath, stderr = process.stderr, ...rest }) {
  const { appendExclusion } = require('./exclusions');
  let entries;
  try {
    entries = entriesFromFiles({ ...rest, stderr });
  } catch (err) {
    stderr.write(`queue-pull: engine-small: ${errText(err)}\n`);
    return 0;
  }
  try {
    for (const e of entries) appendExclusion(exclusionsPath, e);
  } catch (err) {
    stderr.write(`dispatch: queue-pull stopped -- engine-small exclusion pass hit a corrupt exclusions file: ${errText(err)}\n`);
    return STOP_EXIT;
  }
  return 0;
}

module.exports = { CARD_PATH, readEngineTakesSmall, readCardFromGit, cardEngineState, engineSmallExclusions, runFence };
