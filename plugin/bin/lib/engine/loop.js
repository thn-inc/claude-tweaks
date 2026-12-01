'use strict';
// `engine run` (#6393, Run the loop): the loop takes granted items by itself, one turn at a time. What the loop owns: which
// repositories it looks at (repositories.json), which open issues are candidates (small, ready, granted to build, single,
// unclaimed, on a card that says `engine: on`), their one global order (granted to merge first, oldest grant first), one pick
// per repository per cycle, a cooldown after a refusal or a fault (thirty minutes, doubled for each refusal in a row, up to a
// day), and the memory of which items already
// printed their wait. Everything about one item is left to `engine once`'s turn (run-item.js): admission with the issue body,
// the claim, the build, the merge and every event; a candidate here is only a name for that turn to try.
//  - readInstalledVersion: the claude-tweaks version the plugin cache holds for this checkout, so the loop can stop when it
//    is updated under it.
//  - listCandidates / orderCandidates: the queue, read from labels and grant times, never an issue body.
//  - makePicker: one cycle's choice over that queue, with the caller's cooldown and waited sets kept across cycles.
//  - runLoop: the verb. It holds the lock for its whole life and runs `engine once`'s turn (engine.js's engineMain, handed in:
//    this module never requires engine.js) once a cycle, with a picker, a halt and no named items of its own.
const fs = require('node:fs');
const os = require('node:os');
const claim = require('./claim');
const issues = require('./issues');
const paths = require('./paths');
const lock = require('./lock');
const pause = require('./pause');
const liveness = require('./liveness');
const { collapse, hhmm } = require('./files');
const { CARD_PATH } = require('./admit');
const { parseProjectCard, validateProjectCard } = require('./shapes');
const { LABELS, TIERS } = require('../issues/record-vocabulary');
const { readInstalledPlugins, selectEntry } = require('../installed-plugins');
const { canonicalRealpath } = require('../path-guard');
const { resolveValue } = require('../policy-schema');

const PLUGIN_KEY = 'claude-tweaks@claude-tweaks-marketplace';
const POLL_MS = 30 * 1000;
const COOLDOWN_MS = 30 * 60 * 1000;
// A key refused (or faulted) again waits twice as long as the last time, up to a day: its line is not said every thirty minutes.
const COOLDOWN_MAX_MS = 24 * 60 * 60 * 1000;
const WATCHED_ENV = 'CLAUDE_TWEAKS_ENGINE_WATCHED';
const USAGE_RUN = 'usage: engine run';
const SMALL = `size:${TIERS[0]}`;
// The backlog scan's own cap, the policy key's default: the loop reads no repository's policy file to list its queue.
const FETCH_LIMIT = resolveValue('backlog-fetch-limit', undefined);
const HUB = 'github.com';
// engine.js's exit codes for a signal, for one that comes while the loop sleeps between turns.
const SIGNAL_CODES = Object.freeze({ SIGHUP: 129, SIGINT: 130, SIGTERM: 143 });

// -> the `version` of the installed_plugins.json entry a session in `cwd` runs, or null for any failure. Never throws.
// `cwd` is a path, or a function that returns one; `readFile` and `realpath` are the caller's (installed-plugins.js deps).
function readInstalledVersion({ env, homedir, readFile, realpath, cwd }) {
  try {
    const read = readInstalledPlugins({ env, homedir, readFile });
    if (!read.ok || !read.data || typeof read.data !== 'object' || !read.data.plugins || typeof read.data.plugins !== 'object') return null;
    const entries = read.data.plugins[PLUGIN_KEY];
    if (!Array.isArray(entries)) return null;
    const entry = selectEntry(entries, typeof cwd === 'function' ? cwd() : cwd, { realpath, readFile });
    return entry && typeof entry.version === 'string' ? entry.version : null;
  } catch {
    return null;
  }
}

function byText(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

// A new array: every merge grant before every build-only grant; within each, the oldest grant first (ISO text compares as
// time), an unknown grant time last; ties by issue number, then repository.
function orderCandidates(list) {
  return [...list].sort((a, b) => {
    if (a.merge !== b.merge) return a.merge ? -1 : 1;
    if (a.grantedAt !== b.grantedAt) {
      if (a.grantedAt === null) return 1;
      if (b.grantedAt === null) return -1;
      return byText(a.grantedAt, b.grantedAt);
    }
    return a.number - b.number || byText(a.repo, b.repo);
  });
}

// One repository's candidates, or the note that says why it gives none this time.
function candidatesOf(github, repo) {
  const found = github.fileAtMain(repo, CARD_PATH);
  if (found === null) return { note: `${repo}: there is no project card at ${CARD_PATH} on the default branch; the engine takes nothing here` };
  let card;
  try { card = parseProjectCard(found.text); } catch (err) {
    return { note: `${repo}: the project card does not parse (${collapse(err.message, 200)}); the engine takes nothing here` };
  }
  const verdict = validateProjectCard(card);
  if (!verdict.ok) return { note: `${repo}: the project card is not valid (${verdict.errors.map((e) => collapse(e, 120)).join('; ')}); the engine takes nothing here` };
  if (card.engine !== 'on') return { note: `switched off in ${repo}: nothing new is taken` };

  const open = issues.listOpenIssues(github, repo, { labels: [LABELS.AUTO_BUILD], limit: FETCH_LIMIT }).issues.filter((i) => i.parent === null && i.subIssues === 0
    && i.labels.includes(SMALL) && i.labels.includes(LABELS.READY) && !i.labels.includes(claim.IN_PROGRESS_LABEL));
  const merging = open.filter((i) => i.labels.includes(LABELS.AUTO_MERGE));
  const building = open.filter((i) => !i.labels.includes(LABELS.AUTO_MERGE));
  const grantsOf = (list, label) => (list.length ? issues.grantHistory(github, repo, list.map((i) => i.number), label) : new Map());
  const timeOf = (history, n) => { const h = history.get(n); return h && typeof h.at === 'string' ? h.at : null; };
  const mergeTimes = grantsOf(merging, LABELS.AUTO_MERGE);
  const buildTimes = grantsOf(building, LABELS.AUTO_BUILD);
  return {
    items: [
      ...merging.map((i) => ({ repo, number: i.number, merge: true, grantedAt: timeOf(mergeTimes, i.number) })),
      ...building.map((i) => ({ repo, number: i.number, merge: false, grantedAt: timeOf(buildTimes, i.number) })),
    ],
  };
}

// -> { items, notes }: the candidates of every repository in one order, and a Map<repo, line> of the repositories skipped
// this time. One repository's failure is its note; the others go on. A damaged repositories.json throws.
function listCandidates({ github, dir }) {
  const all = [];
  const notes = new Map();
  for (const repo of paths.readRepositories(dir)) {
    let r;
    try { r = candidatesOf(github, repo); } catch (err) {
      r = { note: `${repo}: its backlog could not be read (${collapse(err && err.message, 200)}); nothing is taken there this time` };
    }
    if (r.note) notes.set(repo, r.note);
    else all.push(...r.items);
  }
  return { items: orderCandidates(all), notes };
}

const keyOf = (item) => `${item.repo}#${item.number}`;

// One cycle's picker over `items`. `cooldown` (Map<key, untilMs>), `waited` (Set<key>) and `strikes` (Map<key, refusals in a
// row>) belong to the caller and outlive it. `ended` acts only on a key this picker handed out: held items reach the caller
// with `named: false` too.
function makePicker({ items, cooldown, waited, strikes = new Map(), now }) {
  const usedRepos = new Set();
  const picked = new Set();
  let progress = false;
  return {
    pick(free) {
      const t = now().getTime();
      for (const item of items) {
        const key = keyOf(item);
        if (cooldown.get(key) <= t) cooldown.delete(key); // its cooldown (thirty minutes, or longer after refusals in a row) is over
        if (usedRepos.has(item.repo) || !free(key) || cooldown.get(key) > t) continue;
        usedRepos.add(item.repo);
        picked.add(key);
        return { repo: item.repo, number: item.number };
      }
      return null;
    },
    ended(item, result) {
      const key = keyOf(item);
      // Its line was said once: a held item (picked or one the item folders hand the turn) or a picked item's wait stays quiet
      // on later cycles, until it ends any other way.
      if (result.end === 'held' || (result.end === 'waiting' && picked.has(key))) waited.add(key);
      else waited.delete(key);
      if (!picked.has(key)) return;
      if (result.end === 'refused' || result.end === 'faulted') {
        const n = strikes.get(key) || 0;
        strikes.set(key, n + 1);
        cooldown.set(key, now().getTime() + Math.min(COOLDOWN_MS * 2 ** n, COOLDOWN_MAX_MS));
      } else strikes.delete(key); // admitted: a later refusal starts at thirty minutes again
      // progress: a picked item admitted and moved; a refusal, a fault or a wait is none, taken or not
      if (result.taken === true && !['refused', 'faulted', 'waiting'].includes(result.end)) progress = true;
    },
    quiet: (key) => waited.has(key),
    progressed: () => progress,
  };
}

// The installed version as the loop reads it when `deps.installedVersion` is not handed in: installed_plugins.json for the
// loop's cwd, with the real file read and the native realpath (through path-guard, as installed-plugins.js compares paths).
function installedVersionOf(deps) {
  if (typeof deps.installedVersion === 'function') return deps.installedVersion;
  const realpath = (p) => {
    const r = canonicalRealpath(p);
    if (r === null) throw new Error('the path does not resolve');
    return r;
  };
  return () => readInstalledVersion({ env: deps.env, homedir: os.homedir, readFile: (p) => fs.readFileSync(p, 'utf8'), realpath, cwd: deps.cwd });
}

// `engine run` -> Promise<exit code>: 0 at a version exit, 1 when another engine holds the lock, 2 for any argument or no
// engine folder, 129/130/143 for a signal. `engine` is engine.js's { engineMain, pauseLinesOf }.
async function runLoop(args, deps, engine) {
  const out = (line) => deps.stdout(`${line}\n`);
  if (args.length) { out(USAGE_RUN); return 2; }
  let dir;
  try { dir = lock.engineDir(deps.env); } catch (err) { out(collapse(err.message, 300)); return 2; }
  const bootNow = typeof deps.bootId === 'function' ? deps.bootId() : deps.bootId;
  const boot = bootNow === undefined ? null : bootNow;
  let held;
  try { held = lock.acquire({ dir, pid: deps.pid, bootId: boot, alive: deps.alive, now: deps.now }); } catch (err) { out(collapse(err.message, 300)); return 1; }
  if (!held.held) {
    const pid = held.owner && held.owner.pid !== null && held.owner.pid !== undefined ? held.owner.pid : 'unknown';
    out(`an engine is already running on this machine (pid ${collapse(pid, 20)}, since ${hhmm(held.owner && held.owner.since)}) · engine run starts no second one`);
    return 1;
  }

  const stopLiveness = liveness.startLiveness({ dir, now: deps.now, every: deps.every });
  try {
    const version = installedVersionOf(deps);
    const baseline = version();
    const watched = deps.env[WATCHED_ENV] === '1';
    if (!watched) out(`the loop is the engine on this machine, in this terminal · not watched: no version exit, it finishes on ${baseline === null ? 'the version it started with' : collapse(baseline, 60)}`);
    else if (baseline === null) out('the loop is the engine on this machine · watched, but the installed plugin version cannot be read: it keeps running');
    else out(`the loop is the engine on this machine · watched: it exits for a new plugin version (installed now: ${collapse(baseline, 60)})`);

    let latest = baseline;
    let unreadSaid = false;
    // Read fresh at every ask: between turns, at the top of a turn's every item and before every step.
    const halt = () => {
      if (!watched || baseline === null) return false;
      const current = version();
      if (current === null) {
        if (!unreadSaid) { unreadSaid = true; out('the installed plugin version cannot be read; the loop keeps running'); }
        return false;
      }
      latest = current;
      return current !== baseline;
    };
    const exit = () => { out(`the installed plugin version changed (${collapse(baseline, 60)} → ${collapse(latest, 60)}): the loop exits at this step's end so the machine agent starts the new one`); return 0; };
    // A signal is caught by the loop only while it sleeps; during a turn engineMain catches it -> the signal's name | null.
    const nap = async () => {
      const controller = new AbortController();
      let by = null;
      const off = deps.onSignal ? deps.onSignal((name) => { by = name; controller.abort(); }) : () => {};
      try { await deps.sleep(POLL_MS, controller.signal); } finally { off(); }
      return by;
    };

    const cooldown = new Map();
    const strikes = new Map();
    const waited = new Set();
    const noted = new Map(); // repository -> the last note printed for it
    let github = null;
    let pauseSaid = null; // the `at` of the pause whose lines were printed
    const pauseKey = (p) => (typeof p.at === 'string' ? p.at : '');
    for (;;) {
      const paused = pause.readPause(dir);
      if (paused) {
        if (pauseKey(paused) !== pauseSaid) { pauseSaid = pauseKey(paused); for (const l of engine.pauseLinesOf(paused, dir, deps)) out(l); }
        if (halt()) return exit();
        const by = await nap();
        if (by) return SIGNAL_CODES[by] || 130;
        continue;
      }

      if (halt()) return exit(); // a version that changed while it slept: no further read
      if (github === null) github = deps.createGithub({ host: HUB });
      let list;
      try { list = listCandidates({ github, dir }); } catch (err) {
        list = { items: [], notes: new Map([['', `the engine's repositories.json could not be read (${collapse(err.message, 200)}); no new item is taken`]]) };
      }
      for (const repo of [...noted.keys()]) if (!list.notes.has(repo)) noted.delete(repo);
      for (const [repo, note] of list.notes) if (noted.get(repo) !== note) { noted.set(repo, note); out(note); }

      const picker = makePicker({ items: list.items, cooldown, waited, strikes, now: deps.now });
      const turn = await engine.engineMain({
        deps, out, dir, slug: null, host: HUB, numbers: [], boot, said: true,
        loop: { pick: picker.pick, ended: picker.ended, quiet: picker.quiet, halt },
      });
      if (turn.signal) return turn.code;
      const now = pause.readPause(dir);
      if (now) pauseSaid = pauseKey(now); // the turn printed it as it ended
      // a fault of the setup whose self-pause could not be written: the next cycle would carry the same item into it again.
      // A turn that ended on a pause is none, even when the pause was resumed before this read.
      if (!turn.goOn && !turn.signal && !turn.paused && !now) { out('the loop stops: a fault of the setup could not be paused, so it would come back every cycle · see `engine status`'); return turn.code || 1; }
      if (halt()) return exit();
      if (!picker.progressed()) {
        const by = await nap();
        if (by) return SIGNAL_CODES[by] || 130;
      }
    }
  } finally {
    stopLiveness();
    try { lock.release({ dir, pid: deps.pid, bootId: boot, nonce: held.nonce }); } catch { /* a lock that is not ours any more is not ours to remove */ }
  }
}

module.exports = {
  PLUGIN_KEY, POLL_MS, COOLDOWN_MS, COOLDOWN_MAX_MS, WATCHED_ENV, USAGE_RUN,
  readInstalledVersion, orderCandidates, listCandidates, makePicker, runLoop,
};
