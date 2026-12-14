'use strict';
// The half-minute read of /answer comments (#6806): while the main flow waits on a worker, a test command or a sleep, a
// timer of workLoop (engine.js) calls `tick()`, which reads the held items' comments (answers.answerWaits) and runs a turn
// on an item whose answer waits. The turn carries the answer out, up to the step that needs a worker or a test command
// (checkpoint.READ_PHASES says which steps do not); there it stops and the main flow takes the item by its checkpoint.
//
// One read at a time: `tick()` does nothing while a read is in flight. The main flow awaits `settle()` before every
// `runItem` of its own and books the results; it keeps `getCurrent()` (the key of the item it runs) apart from the read's
// items, so the two never turn on one item. The read never starts a worker or a test command, and holds no lock of its own.
const path = require('node:path');
const answers = require('./answers');
const checkpoint = require('./checkpoint');
const pause = require('./pause');
const { collapse } = require('./files');
const { pathScrubber } = require('./item-state');

const ANSWER_READ_MS = 30 * 1000;
// The read's gh and git calls are synchronous and block the event loop while they run; a tick starts no further item once
// this much of it has passed (the next tick goes on from there), so one tick never holds a running worker's output for long.
const READ_BUDGET_MS = 10 * 1000;
// After a tick that ended on GitHub's limit (403 or 429) the next ticks are skipped 1, 2, 4, then at most this many in a row
// (about four minutes at the half-minute pace), until a tick's reads all succeed.
const MAX_SKIP = 8;

// The station named in the line printed when the read stops a turn: the step that needs a worker or a test command. A phase
// this table does not know, `unknown` and any phase added later included, names Review, the station whose turn reads the
// checkpoint again (#6806's spec, The turn).
const STATION = { workspace: 'Build', plan: 'Plan', 'plan-check': 'Plan', split: 'Plan', task: 'Build', 'task-checks': 'Build', 'task-test': 'Test', 'whole-test': 'Test', implement: 'Build', checks: 'Build', test: 'Test', review: 'Review', unknown: 'Review' };
const stationOf = (phase) => STATION[phase] || 'Review';
const known = (err) => Boolean(err) && (err.name === 'GithubError' || err.name === 'NoCredentialError');
const limited = (err) => err.status === 403 || err.status === 429;

// -> { tick(): void, settle(): Promise<Array<{ item, result }>> }
//   runItemFor(item, over): the main flow's turn on item { repo, number, key } with its deps overridden by `over`
//   beforeStep(s, cp): the main flow's own gate (pause, version halt, grant), asked first
//   getCurrent(): the key of the item the main flow runs, or null; settled: the main flow's set of finished items
function makeAnswerRead({ dir, deps, out, signal, loop, githubFor, runItemFor, getCurrent, settled, beforeStep }) {
  const sayScrub = pathScrubber(dir, { engineFolder: false }); // these lines have no event beside them, but a home still reads ~
  let inflight = null;
  let results = [];
  let off = false; // a fault of the code: no more reads for this workLoop
  let cursor = null; // the folder name of the last item read: the next tick starts after it
  let level = 0; // consecutive ticks that ended on a rate limit
  let skip = 0; // ticks still to skip
  const said = new Map(); // item key -> the text of the failure printed for it

  const gateFor = (item, behind) => async (s, cp) => {
    const main = beforeStep ? await beforeStep(s, cp) : null;
    if (main) return main;
    if (cp.held || cp.ending) return null;
    let phase;
    try { phase = checkpoint.phaseOf(cp); } catch { phase = 'unknown'; }
    if (checkpoint.READ_PHASES.includes(phase)) return null;
    const station = stationOf(phase);
    const text = `${collapse(item.key, 100)}: answer carried out; waits for ${station}${behind ? ` behind ${collapse(behind, 100)}` : ''}`;
    out(text);
    return { end: 'behind', behind, text };
  };

  const fail = (item, err) => {
    const text = `${collapse(item.key, 100)}: its answers could not be read (${collapse(sayScrub(err.message), 160)}); tried again in half a minute`;
    if (said.get(item.key) === text) return;
    said.set(item.key, text);
    out(text);
  };

  // -> the items of this tick in order: after the last one read, then round again
  const candidates = () => {
    const names = checkpoint.itemFolders(dir);
    if (cursor === null) return names;
    return [...names.filter((n) => n > cursor), ...names.filter((n) => n <= cursor)];
  };

  const eligible = (name) => {
    const itemDir = path.join(dir, 'items', name);
    let cp;
    try { cp = checkpoint.readCheckpoint(itemDir); } catch { return null; }
    const m = cp && typeof cp.item === 'string' ? /^([^#\s]+\/[^#\s]+)#([1-9]\d*)$/.exec(cp.item) : null;
    if (!m || checkpoint.folderNameOf(cp.item) !== name) return null;
    if (!cp.question || !(cp.held || checkpoint.atAccept(cp))) return null;
    const key = cp.item;
    if (settled.has(key) || key === getCurrent()) return null;
    if (loop && loop.may && !loop.may(m[1])) return null;
    return { repo: m[1], number: Number(m[2]), key, cp };
  };

  const paused = () => { try { return Boolean(pause.readPause(dir)); } catch { return true; } };

  async function read() {
    let limit = false;
    let clean = true;
    let readAny = false; // at least one item's comments were read this tick
    try {
      const began = deps.now().getTime();
      for (const name of candidates()) {
        if (paused() || (signal && signal.aborted)) break;
        if (deps.now().getTime() - began >= READ_BUDGET_MS) break;
        const item = eligible(name);
        if (!item) continue;
        let waits;
        try {
          waits = answers.answerWaits(githubFor(item.repo), item.repo, item.number, item.cp);
        } catch (err) {
          if (!known(err)) throw err;
          clean = false;
          fail(item, err);
          if (limited(err)) { limit = true; break; } // the cursor stays: this item is read first next time
          cursor = name;
          continue;
        }
        cursor = name;
        readAny = true;
        said.delete(item.key);
        if (!waits) continue;
        const behind = getCurrent();
        let result;
        try {
          result = await runItemFor({ repo: item.repo, number: item.number, key: item.key }, { quietWaits: true, between: null, behind, beforeStep: gateFor(item, behind) });
        } catch (err) {
          if (!known(err)) throw err;
          clean = false;
          fail(item, err);
          if (limited(err)) { limit = true; break; }
          continue;
        }
        results.push({ item, result });
        if (result && (result.stop || result.end === 'paused' || result.end === 'interrupted')) break;
      }
    } catch (err) {
      off = true;
      out(`the half-minute read of answers stopped (${collapse(sayScrub(err && err.message), 200)}); answers are read between jobs as before`);
      return;
    }
    if (limit) { skip = Math.min(2 ** level, MAX_SKIP); level += 1; } else if (clean && readAny) { level = 0; skip = 0; }
  }

  return {
    tick() {
      if (off || inflight) return;
      if (skip > 0) { skip -= 1; return; }
      inflight = read().finally(() => { inflight = null; });
    },
    async settle() {
      if (inflight) await inflight;
      const given = results;
      results = [];
      return given;
    },
  };
}

module.exports = { ANSWER_READ_MS, READ_BUDGET_MS, makeAnswerRead };
