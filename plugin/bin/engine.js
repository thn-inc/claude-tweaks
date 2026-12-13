#!/usr/bin/env node
'use strict';
// engine — the command of the engine (#6384). One verb in this part, `once`; the verbs that come later (status, check,
// pause, run, report, sandbox) are rows of VERBS, not branches of `run`.
//
//   engine once [#N ...]
//
// The repository is the one the command is typed in (its GitHub origin, through gateOriginRepo: a host with no positive
// GitHub signal is refused before any call); typed outside a checkout it prints one line and exits 2. One engine runs per
// machine: whichever process holds the lock (lib/engine/lock.js) is the engine.
//   - An engine already runs: the command writes one request file in the engine's folder, prints one line and exits 0, with
//     no claim, no checkpoint and no other output. `engine once` with no item prints one line too. A request written while
//     that engine is letting go is not lost: after writing it the command looks at the lock again and becomes the engine
//     when it is free, and an engine that has let go looks for requests and takes the lock again when there are any.
//   - No engine runs: this process becomes it, says so, writes the events that moves of a killed engine left unwritten (of
//     every item, the held and the tested ones too), and works the named items one after another (the list is saved, so
//     a second `engine once` takes the ones not yet taken), then every checkpoint it holds. Between steps it takes the
//     requests the other commands wrote. An item that waits for room (`tokens`, `no-allowance`) or for its pull request's CI
//     run (`ci`) keeps the process up: the allowance file and the run are read again once a minute, and the item goes on by
//     itself. An item that waits for something else (`setup`, `questions`) ends its own run with one line, and the engine
//     goes on with the rest; the exit code is then non-zero. An item queued behind another of its repository is tried again
//     whenever an item ends, and an item named again by a request is tried again whatever it ended with. A held item with a
//     question has its answers read on every start and, since #6806, every half minute while the process is up, also while
//     a worker, a test command or the minute's sleep of the process runs (lib/engine/answer-read.js:
//     the answer is carried out up to the step that needs a worker or a test command); it does not keep the process up itself;
//     it makes the exit code non-zero. A tested or reviewed item goes on only while it is at
//     Merge; past it (waiting at Accept) it is never run again by this part: named again, it prints one line saying so.
//     Since #6387 an item waiting at Accept is read like a held item with a question (accept.js).
//     A fault of the setup (two silences in a row, a second restart in the same step) ends the whole run: one line, exit 1,
//     and the named items not yet taken keep their place for the next `engine once`.
//   - The allowance gate. With no fresh allowance file (missing, unreadable, with no reserve, older than ten minutes, or
//     naming another account) a named item waits like any other (`no-allowance`): the process stays up, reads the file again
//     once a minute, and the item goes on by itself (storyboard 12). With cc-router on the engine's PATH at start, each worker
//     step's account is picked per step instead and allowance.json is not read (docs/engine-setup.md, "The account each worker runs under").
//   - Ctrl-C, a termination signal and a hangup (the terminal closed) abort the running worker (its tokens are counted),
//     release the lock and exit 130 / 143 / 129; a hard kill leaves the lock, which the next engine takes over. An output
//     nobody reads any more does not end the engine.
// `run` returns an exit code (a Promise of one): 0 when nothing is left to do and nothing faulted, 1 when an item faulted, was
// refused or waits for something only a person can settle, 2 for a bad command line. No `process.exit()` and no write to
// `process.exitCode` happens here but in the entry at the end, so the last write is flushed (the write-vs-exit race).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run: execRun, childEnv } = require('./lib/engine-exec/exec');
const accountPick = require('./lib/engine/account-pick');
const lock = require('./lib/engine/lock');
const baseState = require('./lib/engine/base-state');
const files = require('./lib/engine/files');
const { collapse, faultText } = files;
const paths = require('./lib/engine/paths');
const events = require('./lib/engine/events');
const claim = require('./lib/engine/claim');
const identity = require('./lib/engine/identity');
const checkpoint = require('./lib/engine/checkpoint');
const shapes = require('./lib/engine/shapes');
const report = require('./lib/engine/report');
const { runItem, grantStep } = require('./lib/engine/run-item');
const { atMerge } = require('./lib/engine/merge');
const { stopped } = require('./lib/engine/item-state');
const pause = require('./lib/engine/pause');
const liveness = require('./lib/engine/liveness');
const selfPause = require('./lib/engine/self-pause');
const statusModule = require('./lib/engine/status');
const checkModule = require('./lib/engine/check');
const loopModule = require('./lib/engine/loop');
const periodModule = require('./lib/engine/period');
const answerRead = require('./lib/engine/answer-read');
const word = require('./lib/engine/word');
const sandboxCheck = require('./lib/engine/sandbox-check');
const { GRAPHQL_INT_MAX, parseCrossRepoRef } = require('./lib/issues/cross-repo-refs');
const { gateOriginRepo } = require('./lib/repo-resolve');

const HUB = 'github.com';
const MINUTE = 60 * 1000;
const SIGNAL_CODES = Object.freeze({ SIGHUP: 129, SIGINT: 130, SIGTERM: 143 });
const USAGE = 'usage: engine once [#N ...]';
// A wait the process stays up for: the allowance comes back by itself, and a pull request's CI run ends by itself.
const STAY_UP = new Set(['tokens', 'no-allowance', 'ci']);

const hhmm = (iso) => { const m = /^\d{4}-\d\d-\d\dT(\d\d:\d\d)/.exec(typeof iso === 'string' ? iso : ''); return m ? m[1] : '--:--'; };

function parseArgs(args) {
  const numbers = [];
  for (const a of args) {
    const number = /^#?[1-9]\d*$/.test(a) ? Number(a.replace('#', '')) : NaN;
    // past GRAPHQL_INT_MAX GitHub has no item, and a saved one would fail every run
    if (!(number <= GRAPHQL_INT_MAX)) return { error: collapse(a, 60) };
    numbers.push(number);
  }
  return { numbers: [...new Set(numbers)] };
}

function alivePid(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    if (signal) { if (signal.aborted) done(); else signal.addEventListener('abort', done, { once: true }); }
  });
}

function onSignal(handler) {
  const handlers = Object.keys(SIGNAL_CODES).map((name) => [name, () => handler(name)]);
  for (const [name, fn] of handlers) process.on(name, fn);
  return () => { for (const [name, fn] of handlers) process.removeListener(name, fn); };
}

// A closed output (a pipe whose reader went, a terminal that is gone) is an 'error' event, and one nobody listens to would
// end the process with the lock held. It can come after the last write, so the listener stays.
const unread = () => {};
function guardOutput() {
  for (const stream of [process.stdout, process.stderr]) if (!stream.listeners('error').includes(unread)) stream.on('error', unread);
}

const realDeps = {
  stdout: (text) => process.stdout.write(text),
  guardOutput,
  cwd: () => process.cwd(),
  env: process.env,
  exec: execRun,
  // the engine's one picker over `cc-router engine account` (#6556), or null when cc-router is not on the PATH it is given
  makePicker: ({ env }) => accountPick.makePicker({ env, exec: execRun }),
  createGithub: ({ host, slug = null, dir = null }) => claim.createGithub({ host, slug, dir }),
  pid: process.pid,
  bootId: () => lock.bootId({ exec: (cmd, args) => { const r = execRun(cmd, args, { env: childEnv(process.env) }); if (r.code !== 0) throw new Error('no boot id'); return r.stdout; } }),
  alive: alivePid,
  now: () => new Date(),
  sleep,
  onSignal,
  machine: os.hostname(),
  // left to the launcher's own defaults: the real worker, the real test runner and the real process seams
  launchWorker: undefined,
  runTestCommand: undefined,
  runInstallCommand: undefined,
  openPackages: undefined,
  workerDeps: undefined,
};

// ---- the verb ----

// The repository the command is typed in, by its origin remote: gateOriginRepo's { spec, refusal }, or null when the
// folder is not a checkout with an origin remote.
function checkoutOrigin(deps) {
  let remote;
  try { remote = deps.exec('git', ['remote', 'get-url', 'origin'], { cwd: deps.cwd(), env: childEnv(deps.env) }); } catch { return null; }
  if (remote.code !== 0) return null;
  return gateOriginRepo(String(remote.stdout).trim(), { env: deps.env });
}

// The line `engine once` and `engine check` print when they add the repository they are typed in to repositories.json.
const TOKEN_WAIT_STOPPED = new Error('the wait for a GitHub token was stopped by a signal');
const addedLine = (slug) => `engine: ${collapse(slug, 100)} was added to the engine's list (repositories.json); cc-router's agent now brings a token for it.`;

async function once(args, deps) {
  const out = (line) => deps.stdout(`${line}\n`); // external text is collapsed where it is put in
  const parsed = parseArgs(args);
  if (parsed.error) { out(`${USAGE} (unknown argument: ${parsed.error})`); return 2; }
  const { numbers } = parsed;
  const env = deps.env;
  let dir;
  try { dir = lock.engineDir(env); } catch (err) { out(collapse(err.message, 300)); return 2; }
  const heldBack = pausedAtStart(dir, deps, out);
  if (heldBack !== null) return heldBack;

  const gate = checkoutOrigin(deps);
  if (gate === null) { out('engine once: this is not a checkout with an origin remote; type it in the repository the item is in'); return 2; }
  if (!gate.spec) { out(gate.refusal ? `engine once: ${collapse(gate.refusal, 400)}` : 'engine once: the origin remote is not a GitHub repository'); return 2; }
  const slug = `${gate.spec.owner}/${gate.spec.repo}`;
  const host = gate.spec.host;
  // a failing base (#7000): no visit starts there, so a named item is neither claimed nor handed over
  const failing = numbers.length ? baseState.failingOf(dir, slug) : null;
  if (failing) { out(`engine once: the base of ${collapse(slug, 100)} fails on this machine (main at ${String(failing.base).slice(0, 7)}); the engine starts no visit there until a base passes · see engine status`); return 0; }

  const bootNow = typeof deps.bootId === 'function' ? deps.bootId() : deps.bootId;
  const boot = bootNow === undefined ? null : bootNow;
  const take = () => lock.acquire({ dir, pid: deps.pid, bootId: boot, alive: deps.alive, now: deps.now, accounts: accountPick.accountsOf(deps.picker) });
  let held;
  try {
    held = take();
    if (!held.held) {
      if (paths.addRepository(dir, slug)) out(addedLine(slug)); // a hand-over adds its repository too: the running loop reads its card from the next cycle
      const since = hhmm(held.owner && held.owner.since);
      if (numbers.length === 0) { out(`an engine is already running on this machine (since ${since}) · it goes on with what it holds · watch it with \`engine status\``); return 0; }
      const file = lock.writeRequest({ dir, request: { repo: slug, numbers, ...(host === HUB ? {} : { host }) }, now: deps.now });
      held = take();
      if (!held.held) {
        out(`handed to the running engine (since ${since}) · it is next in ${collapse(slug, 100)} · watch it with \`engine status\``);
        return 0;
      }
      fs.rmSync(file, { force: true }); // it let go in the meantime: this process is the engine, and names the items itself
    }
  } catch (err) { out(collapse(err.message, 300)); return 1; }

  // The repository is listed and said first, then the hub's token is waited for (up to 90 s); whatever comes, the item runs: a
  // token still missing is then the item's own credential wait.
  // A signal in the wait stops it: the sleep ends at once and the next poll throws TOKEN_WAIT_STOPPED, so the lock is let go.
  const waitStop = new AbortController();
  let waitStoppedBy = null;
  const offWait = deps.onSignal && identity.read(dir).source === 'hub' ? deps.onSignal((name) => { waitStoppedBy = name; waitStop.abort(); }) : () => {}; // only a hub run waits
  try {
    if (paths.addRepository(dir, slug)) out(addedLine(slug));
    await identity.awaitToken({ dir, host, slug, now: deps.now, out, sleep: async (ms) => { await deps.sleep(ms, waitStop.signal); if (waitStop.signal.aborted) throw TOKEN_WAIT_STOPPED; } });
  } catch (err) {
    try { lock.release({ dir, pid: deps.pid, bootId: boot, nonce: held.nonce }); } catch { /* a lock that is not ours any more is not ours to remove */ }
    if (err === TOKEN_WAIT_STOPPED) return SIGNAL_CODES[waitStoppedBy] || 130;
    throw err;
  } finally { offWait(); }

  let code = 0;
  let named = numbers;
  let said = false;
  for (let before = null; ;) {
    let ran;
    try {
      ran = await engineMain({ deps, out, dir, slug, host, numbers: named, boot, said });
    } finally {
      try { lock.release({ dir, pid: deps.pid, bootId: boot, nonce: held.nonce }); } catch { /* a lock that is not ours any more is not ours to remove */ }
    }
    code = Math.max(code, ran.code);
    said = true;
    // A request that came after the last look and before the lock was free is this process's to take. One that was there
    // the last time too could not be taken (a file that cannot be deleted): it does not keep the engine up.
    const left = ran.goOn ? lock.pendingRequests(dir) : [];
    if (left.length === 0 || (before !== null && left.every((n) => before.includes(n)))) return code;
    before = left;
    named = [];
    try { held = take(); } catch (err) { out(collapse(err.message, 300)); return 1; }
    if (!held.held) return code; // another engine is up: the requests are its to take
  }
}

// One turn at being the engine -> { code, goOn }; `goOn` is false when it must not be one again (stopped, a fault
// of the setup). `said`: an earlier turn of this process said that it is the engine.
// `loop` comes from `engine run`; with it the loop owns the liveness timer, picks items, and asks halt(); the result also carries `signal` and `paused`.
async function engineMain({ deps, out, dir, slug, host, numbers, boot, said, loop }) {
  const account = events.accountName(deps.env);
  const swept = files.sweepEngine(dir);
  for (const p of swept.failed) out(`${collapse(path.basename(p), 80)} in the engine's folder could not be deleted; the next start tries again`);
  const machineId = lock.machineId(dir);
  if (slug) paths.addRepository(dir, slug);
  if (numbers.length) paths.addNamed(dir, numbers.map((number) => ({ repo: slug, number, host })));
  if (!said) out('no engine is running on this machine: this terminal is the engine until it exits · not watched: no version exit');

  const controller = new AbortController();
  let stoppedBy = null;
  const off = deps.onSignal ? deps.onSignal((name) => { stoppedBy = name; controller.abort('engine-restart'); }) : () => {};
  // `engine pause --now` (#6388): the pause file says `now`, so the worker that runs is stopped; its end counts no try.
  const pauseTimer = setInterval(() => { try { const p = pause.readPause(dir); if (p && p.now) controller.abort('pause'); } catch { /* read again next tick */ } }, deps.pausePollMs || pause.PAUSE_POLL_MS);
  pauseTimer.unref();
  const stopLiveness = loop ? () => {} : liveness.startLiveness({ dir, now: deps.now, every: deps.every, out }); // the loop runs its own for its whole life
  try {
    const { failed, fault } = await workLoop({ deps, out, dir, slug, host, boot, machineId, account, signal: controller.signal, loop });
    if (stoppedBy) return { code: SIGNAL_CODES[stoppedBy] || 130, goOn: false, signal: stoppedBy };
    const paused = fault ? null : pause.readPause(dir);
    if (paused) { for (const l of pauseLinesOf(paused, dir, deps)) out(l); return { code: failed ? 1 : 0, goOn: false, signal: null, paused: true }; }
    return { code: failed ? 1 : 0, goOn: !fault, signal: null };
  } finally {
    stopLiveness();
    clearInterval(pauseTimer);
    off();
  }
}

// Every item the engine holds, then the named ones not yet taken; hand-over requests are taken between steps.
// -> { failed, fault }: `fault` is a fault of the setup, which ends the engine's run.
async function workLoop({ deps, out, dir, slug, host, boot, machineId, account, signal, loop }) {
  const proc = shapes.loadProcess();
  const hosts = new Map([[slug, host]]);
  const githubs = new Map();
  const githubFor = (repo) => {
    const h = hosts.get(repo) || HUB;
    const key = `${h} ${repo}`;
    if (!githubs.has(key)) githubs.set(key, deps.createGithub({ host: h, slug: repo, dir }));
    return githubs.get(key);
  };
  const settled = new Set(); // items whose run ended for something only a person can settle, or that are done this run
  const waiting = new Set(); // items that wait for room: tried again once a minute
  const again = new Set(); // those, on the minute after: their wait is not said a second time
  const queued = new Set(); // items behind another of their repository: tried again when an item ends
  const asked = new Set(); // held items whose answers were read: read again on the minute, which they do not keep up
  let failed = false;

  // A move a killed engine left half-written is completed before anything is taken: a held, tested or reviewed item may not
  // be run again, so nothing later would write its last event. A folder whose checkpoint is another item's is left alone.
  for (const name of checkpoint.itemFolders(dir)) {
    const item = path.join(dir, 'items', name);
    let cp;
    try { cp = checkpoint.readCheckpoint(item); } catch { continue; } // nextItem says it
    if (!cp || !cp.pending || checkpoint.folderNameOf(cp.item) !== name) continue;
    try { checkpoint.replayPending({ dir, itemDir: item, now: deps.now, account: account.name }); } catch (err) {
      settled.add(cp.item);
      failed = true;
      out(`${collapse(name, 60)}: the event of its last move could not be written (${collapse(err.message, 160)}); it was left as it is`);
    }
  }

  const takeIn = () => {
    const taken = lock.takeRequests({
      dir,
      save: (req) => {
        const entries = paths.namedFromRequest(req);
        paths.addNamed(dir, entries);
        for (const e of entries) for (const set of [settled, waiting, queued, asked]) set.delete(`${e.repo}#${e.number}`);
      },
    });
    for (const b of taken.bad) out(`a hand-over request was not valid and was removed (${collapse(b.file, 60)}: ${collapse(b.error, 100)})`);
    return taken.length;
  };

  // -> { repo, number, named, host: the one it was named on, null when nothing says } | null
  const nextItem = () => {
    const named = paths.readNamed(dir);
    const own = new Set(); // every item with a checkpoint here: the loop's picker never hands one out (its label may be gone)
    for (const name of checkpoint.itemFolders(dir)) {
      let cp;
      try { cp = checkpoint.readCheckpoint(path.join(dir, 'items', name)); } catch (err) {
        if (!settled.has(`folder:${name}`)) { settled.add(`folder:${name}`); failed = true; out(`${collapse(name, 60)}: its checkpoint cannot be read (${collapse(err.message, 160)}); it was left as it is`); }
        continue;
      }
      const m = cp && typeof cp.item === 'string' ? /^([^#\s]+\/[^#\s]+)#([1-9]\d*)$/.exec(cp.item) : null;
      if (m) own.add(cp.item);
      // a held item with a question is read again (its answers), a tested or reviewed one only while it is at Merge
      const idle = cp && (cp.held ? !cp.question : (cp.tested === true || cp.reviewed === true) && !atMerge(cp));
      // an item at Accept is read like a held item with a question (#6387, accept.js): on every start and once a minute
      if (m && idle && checkpoint.phaseOf(cp) === 'accept' && !settled.has(cp.item) && !waiting.has(cp.item) && !asked.has(cp.item)) {
        const entry = named.find((e) => e.repo === m[1] && e.number === Number(m[2]));
        if (loop && loop.may && !loop.may(m[1])) continue; // the loop resumes no held item in a repository without the gate's ok (#6455, loop.js makeRepoGate)
        return { repo: m[1], number: Number(m[2]), named: false, host: entry ? entry.host || HUB : null };
      }
      if (!m || idle || settled.has(cp.item) || waiting.has(cp.item) || asked.has(cp.item)) continue;
      if (loop && loop.cooling(cp.item)) continue; // its last turn ended in a wait or a fault it would meet again (a held one carrying out an answer too); a turn that ends held clears it
      const entry = named.find((e) => e.repo === m[1] && e.number === Number(m[2]));
      if (loop && loop.may && !loop.may(m[1])) continue; // the loop resumes no held item in a repository without the gate's ok (#6455, loop.js makeRepoGate)
      return { repo: m[1], number: Number(m[2]), named: false, host: entry ? entry.host || HUB : null };
    }
    const free = (key) => !settled.has(key) && !waiting.has(key) && !queued.has(key);
    const e = named.find((x) => !x.taken && free(`${x.repo}#${x.number}`));
    if (!e && loop) { const p = loop.pick((k) => free(k) && !own.has(k)); if (p) return { repo: p.repo, number: p.number, named: false, host: null }; }
    return e ? { repo: e.repo, number: e.number, named: true, host: e.host || HUB } : null;
  };

  // The refusal of an item this engine would not work: the host it would be worked on, and the line that says why (null: none).
  // A named item says its own host only when it is not github.com. An item of another repository is taken to be on github.com:
  // from a checkout on another host that is a guess, so it is refused. So is an item named on another host than the one it would
  // be worked on: a same-named repository is not it. The main flow and the half-minute read (#6806) ask the same rule.
  const hostRuleOf = (item, key) => {
    const itemHost = item.repo === slug ? host : HUB;
    if (itemHost === host && (item.host === null || item.host === itemHost)) return { itemHost, line: null };
    return {
      itemHost,
      line: item.host !== null && item.host !== itemHost
        ? `${collapse(key, 100)}: it was named on ${collapse(item.host, 80)} and this engine would work it on ${collapse(itemHost, 80)}: it is left as it is; type engine once in a checkout of that repository when no engine runs`
        : `${collapse(key, 100)}: an item of another repository cannot be worked from a checkout on ${collapse(host, 80)}: the engine keeps no host per repository yet, and it will not guess; type engine once in a checkout of that repository`,
    };
  };

  // One turn of runItem on an item; `over` replaces what the main flow hands it (the half-minute read's turns).
  const turnOn = (item, key, quiet, over = {}) => runItem({
    ctx: {
      // made when runItem reads it: a saved name createGithub refuses is runItem's one "cannot be worked" line, never a throw here
      get github() { return githubFor(item.repo); },
      slug: item.repo, number: item.number, dir, account, runId: claim.mintRunId(item.number, deps.now), now: deps.now,
      mode: item.named ? 'named' : 'loop', process: proc, policy: deps.policy, machine: deps.machine || os.hostname(), machineId,
    },
    deps: {
      exec: deps.exec, print: out, pid: deps.pid, bootId: boot === undefined ? null : boot, alive: deps.alive, settingsDir: path.join(dir, 'settings'),
      launchWorker: deps.launchWorker, runTestCommand: deps.runTestCommand, runInstallCommand: deps.runInstallCommand, openPackages: deps.openPackages, workerDeps: deps.workerDeps, claimIssue: deps.claimIssue, between: takeIn, picker: deps.picker || null,
      quietWaits: quiet, onTaken: () => paths.markTaken(dir, { repo: item.repo, number: item.number }),
      beforeStep: (s, cp) => beforeStep(dir, s, cp, loop && loop.halt),
      ...over,
    },
    signal,
  });

  // The self-pause (storyboard 13) is written before the run returns; one that could not be written is printed, and the run
  // still ends as a fault of the setup -> the end of workLoop.
  const selfPauseFor = (repo, itemHost, result) => {
    try {
      for (const line of selfPause.selfPause({ dir, fault: { reason: result.reason, item: result.item, step: result.step, outputs: result.outputs, text: result.text, host: itemHost }, github: githubFor(repo), now: deps.now, account: account.name })) out(line);
      const now = pause.readPause(dir);
      if (now) for (const l of pauseLinesOf(now, dir, deps)) out(l);
    } catch (err) { out(`the engine could not pause itself (${collapse(err.message, 200)}); the item stays at its checkpoint`); }
    return { failed: true, fault: true };
  };

  // How an item's end is kept, for the main flow's own run and for the read's turn alike. A pause and an interrupt add nothing:
  // the main flow's own pass sees them. A turn that stopped at the step that needs a worker (`behind`) leaves the item at its
  // checkpoint, not held: it is taken out of `asked` (its earlier read put it there) so that nextItem hands it the turn.
  // `settles` and `book` sort ends the same way (behind, paused, interrupted, held, waiting to stay up or queued, else
  // settled): change one, change the other.
  const settles = (result) => !['behind', 'paused', 'interrupted', 'held'].includes(result.end)
    && !(result.end === 'waiting' && (STAY_UP.has(result.reason) || result.reason === 'queued'));
  const book = (key, result) => {
    if (result.end === 'behind') { asked.delete(key); return; }
    if (result.end === 'paused' || result.end === 'interrupted') return;
    if (result.end === 'waiting' && STAY_UP.has(result.reason)) { waiting.add(key); return; }
    if (result.end === 'waiting' && result.reason === 'queued') { queued.add(key); return; }
    if (result.end === 'held') asked.add(key); else settled.add(key);
    queued.clear();
    if (result.end === 'faulted' || result.end === 'refused' || result.end === 'waiting' || (result.end === 'held' && result.before)) failed = true;
  };

  // The half-minute read (#6806). `current` is the key of the item whose runItem the main flow is in: the read never turns on
  // it, and the main flow never calls runItem for an item the read has a turn on (each pass settles the read first).
  let current = null;
  const read = answerRead.makeAnswerRead({
    dir, deps, out, signal, loop, githubFor, settled,
    getCurrent: () => current,
    beforeStep: (s, cp) => beforeStep(dir, s, cp, loop && loop.halt),
    runItemFor: async (it, over) => {
      const entry = paths.readNamed(dir).find((e) => e.repo === it.repo && e.number === it.number);
      const { line } = hostRuleOf({ repo: it.repo, host: entry ? entry.host || HUB : null }, it.key);
      let result;
      if (line) { out(line); result = { end: 'refused', reason: 'host', text: line }; } else result = await turnOn({ repo: it.repo, number: it.number, named: false }, it.key, true, over);
      // an end the main flow would settle the item on is kept at once, so the next tick does not turn on it again (its
      // answer is still on the issue) before the main flow's pass books the result
      if (result.stop || settles(result)) settled.add(it.key);
      return result;
    },
  });
  // -> the end of workLoop when a result of the read is a stop of the setup, else null
  const bookResults = (given) => {
    for (const { item, result } of given) {
      if (result.stop) return selfPauseFor(item.repo, item.repo === slug ? host : HUB, result);
      book(item.key, result);
      // The spec's "loop.ended is not asked" is overridden for `behind`: the read carried out an answer and the item's Build must wait
      // only behind the running item, so a cooldown, a quiet mark or refusals left by its earlier turn end here, as they would
      // had the main flow's own turn ended `behind` (loop.js makePicker's ended clears them for an end that is neither a fault nor a wait).
      if (result.end === 'behind' && loop) loop.ended({ repo: item.repo, number: item.number }, result);
    }
    return null;
  };
  // Under `engine run` each tick first says the engine's word (#6807), whether or not a read starts, so a long worker turn still
  // shows a live engine; a throw from it stops neither the read nor the main flow. `engine once` says none.
  const tick = () => {
    if (loop) { try { word.sayWord({ dir, now: deps.now, account: account.name, first: false }); } catch { /* the word is said again next tick */ } }
    read.tick();
  };
  const readTimer = setInterval(tick, deps.answerReadMs || answerRead.ANSWER_READ_MS);
  readTimer.unref();
  // every return: the timer ends, the read in flight returns and its results are booked
  const finish = async (end = {}) => {
    clearInterval(readTimer);
    return bookResults(await read.settle()) || { failed, ...end };
  };

  try {
    for (;;) {
      if (await stopped(signal)) return await finish();
      // no await from here to the call of runItem: the read in flight has returned, its results are kept, and `current` is set
      // before the read can start another turn
      const fault = bookResults(await read.settle());
      if (fault) return await finish(fault);
      if (pause.readPause(dir)) return await finish();
      if (loop && loop.halt()) return await finish();
      takeIn();
      const item = nextItem();
      if (!item) {
        if (waiting.size === 0) return await finish({ failed: failed || queued.size > 0 });
        await deps.sleep(MINUTE, signal);
        for (const k of [...waiting, ...asked]) again.add(k);
        waiting.clear();
        asked.clear();
        continue;
      }
      const key = `${item.repo}#${item.number}`;
      const { itemHost, line } = hostRuleOf(item, key);
      if (line) {
        out(line);
        settled.add(key);
        failed = true;
        continue;
      }
      const quiet = again.delete(key) || Boolean(loop && loop.quiet(key));
      current = key;
      let result;
      try { result = await turnOn(item, key, quiet); } finally { current = null; }
      if (loop) loop.ended(item, result);
      if (result.taken) paths.markTaken(dir, { repo: item.repo, number: item.number });
      // a pause, or a loop's version halt (beforeStep's reason `new-version`, with no pause file): runLoop asks halt() again to tell them apart
      if (result.end === 'paused') return await finish();
      if (result.end === 'interrupted') return await finish();
      if (result.stop) return await finish(selfPauseFor(item.repo, itemHost, result));
      book(key, result);
    }
  } finally {
    clearInterval(readTimer);
    await read.settle(); // a throw leaves no read of this workLoop running behind it
  }
}

// The pause lines, as every place that says "paused" prints them (each through `out`): all of `pauseLines`, with the answers that wait.
// The count is read from each held item's issue (as `engine status` reads it, on github.com) only for the line that says it.
function pauseLinesOf(p, dir, deps) {
  const githubs = new Map();
  const githubOf = (repo) => { if (!githubs.has(repo)) githubs.set(repo, deps.createGithub({ host: HUB, slug: repo, dir })); return githubs.get(repo); };
  const waiting = !p.damaged && p.by !== 'engine' ? pause.answersWaiting(dir, githubOf) : { items: [], unread: [] };
  return [...pause.pauseLines(p, { answers: waiting.items.length, home: deps.env.HOME }), ...pause.unreadLines(waiting.unread)];
}

// The engine's own pause whose comment did not land (#6388): posted on the next engine start, before anything else is touched -> lines.
// pause.json is a file on disk, not the engine's word: its item is posted on only when its repository is one the engine knows
// (repositories.json) and reads as owner/name, so a file someone else wrote cannot point the post at another repository.
const SLUG = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
function postMissingComment(dir, p, deps) {
  try {
    const m = /^([^#\s]+)#[1-9]\d*$/.exec(typeof p.item === 'string' ? p.item : '');
    if (m && !(SLUG.test(m[1]) && paths.readRepositories(dir).includes(m[1]))) {
      return ['the pause names an item this engine does not know, so its comment is not posted; `engine status` shows the pause'];
    }
    return selfPause.postSelfComment({ dir, pause: p, github: deps.createGithub({ host: typeof p.host === 'string' && p.host ? p.host : HUB, slug: m && SLUG.test(m[1]) ? m[1] : null, dir }), own: true });
  } catch (err) {
    const n = /#(\d+)$/.exec(typeof p.item === 'string' ? p.item : '');
    return [`the engine could not post its pause${n ? ` on #${n[1]}` : ''} (${collapse(err.message, 200)}); \`engine status\` shows the pause`];
  }
}

// `engine once` while paused: the line and exit 0, before the remote, the lock or the named list is touched -> exit code | null.
function pausedAtStart(dir, deps, out) {
  const p = pause.readPause(dir);
  if (!p) return null;
  const retry = p.by === 'engine' && !p.damaged && p.commented !== true ? postMissingComment(dir, p, deps) : [];
  for (const l of pauseLinesOf(p, dir, deps)) out(l);
  for (const line of retry) out(line);
  return 0;
}

// The same retry for `engine run` (#6393), on every cycle it is paused, until the comment lands -> lines.
const retryPauseComment = (dir, p, deps) => (p.by === 'engine' && !p.damaged && p.commented !== true ? postMissingComment(dir, p, deps) : []);

// Asked by `runItem` before every step: a pause ends the item's run there, at the checkpoint -> a result | null. Then the
// grant and the ending are run-item.js's (`grantStep`).
async function beforeStep(dir, s, cp, halt) {
  const p = pause.readPause(dir);
  if (p) return { end: 'paused', reason: 'pause', text: pause.pauseText(p) };
  // a version halt ends the turn like a pause, with no pause file; runLoop (loop.js) tells the two apart by asking halt() again after the turn
  if (halt && halt()) return { end: 'paused', reason: 'new-version', text: 'a new plugin version is installed' };
  return grantStep(s, cp);
}

// The boot id for `pause`, `resume` and `status`, which only use it to name the running step: one that cannot be read is
// unknown (null), and the command still goes on -> string | null.
function bootOrNull(deps) {
  try {
    const boot = typeof deps.bootId === 'function' ? deps.bootId() : deps.bootId;
    return boot === undefined ? null : boot;
  } catch { return null; }
}

// `pause` and `resume` (#6388): the pause file's two commands, in lib/engine/pause.js.
const pauseVerbOf = (command) => async (args, deps) => {
  const out = (line) => deps.stdout(`${line}\n`);
  let dir;
  try { dir = lock.engineDir(deps.env); } catch (err) { out(collapse(err.message, 300)); return 2; }
  return command(args, { dir, out, now: deps.now, env: deps.env, bootId: bootOrNull(deps), alive: deps.alive, sleep: deps.sleep });
};
// `identity hub|keychain`: the maintainer's one choice of GitHub identity (lib/engine/identity.js); refuses while anything would change under it.
async function identityVerb(args, deps) {
  const out = (line) => deps.stdout(`${line}\n`);
  let dir;
  try { dir = lock.engineDir(deps.env); } catch (err) { out(collapse(err.message, 300)); return 2; }
  return identity.identityCommand(args, {
    dir, out, now: deps.now, sleep: deps.sleep, alive: deps.alive, bootId: bootOrNull(deps),
    keychainHolds: () => claim.keychainHolds({ exec: deps.exec, env: childEnv(deps.env) }), text: claim.KEYCHAIN_TEXT,
  });
}
const pauseVerb = pauseVerbOf(pause.pauseCommand);
const resumeVerb = pauseVerbOf(pause.resumeCommand);

// `status` (#6388): read-only. A credential that cannot be read is refused before the engine's folder is touched.
async function statusVerb(args, deps) {
  const out = (line) => deps.stdout(`${line}\n`);
  const notTaken = args.length === 1 && args[0] === '--not-taken';
  let order = null; // --order N (this repository) | --order owner/name#N
  if (args[0] === '--order' && args.length <= 2 && !args.includes('--not-taken')) {
    const ref = args.length === 2 ? parseCrossRepoRef(args[1]) : null;
    const bare = args.length === 2 ? /^#?([1-9]\d*)$/.exec(args[1]) : null;
    if (bare && Number(bare[1]) <= GRAPHQL_INT_MAX) order = { number: Number(bare[1]), slug: null };
    else if (ref && ref.number >= 1 && ref.number <= GRAPHQL_INT_MAX) order = { number: ref.number, slug: ref.repository };
    else { out(statusModule.USAGE_ORDER); return 2; }
  } else if (args.length && !notTaken) { out(statusModule.USAGE_STATUS); return 2; }
  let dir;
  try { dir = lock.engineDir(deps.env); } catch (err) { out(collapse(err.message, 300)); return 2; }
  const github = claim.routeGithub({ host: HUB, make: (slug) => deps.createGithub({ host: HUB, slug, dir }) });
  const source = identity.read(dir).source;
  if (source === 'keychain') { // the hub's token is per repository: it is read in identityLines, and never waited for
    try { github.token(); } catch (err) {
      if (err instanceof claim.NoCredentialError) {
        if (err.noItem) { for (const line of claim.KEYCHAIN_TEXT.noIdentity) out(line); return 1; }
        out(`engine status: refused · ${collapse(err.message, 300)}`);
        return 1;
      }
      throw err;
    }
  }
  if (order !== null) {
    const listed = paths.readRepositories(dir);
    if (order.slug === null && listed.length !== 1) { out(`engine status --order: the engine's list holds ${listed.length} repositories; name one as --order owner/name#N`); return 2; }
    const r = statusModule.orderLines({ dir, github, now: deps.now, machine: deps.machine || os.hostname(), proc: shapes.loadProcess(), slug: order.slug || listed[0], number: order.number, longForm: order.slug !== null });
    for (const line of r.lines) out(line);
    return r.code;
  }
  const idLines = statusModule.identityLines({
    dir, now: deps.now, repos: paths.readRepositories(dir), host: HUB, source, login: () => github.login(),
    keychainHolds: () => claim.keychainHolds({ exec: deps.exec, env: childEnv(deps.env) }), text: claim.KEYCHAIN_TEXT,
  });
  if (notTaken) {
    const r = statusModule.notTakenLines({ dir, github, now: deps.now, machine: deps.machine || os.hostname(), proc: shapes.loadProcess(), identity: idLines });
    for (const line of r.lines) out(line);
    return r.code;
  }
  const result = statusModule.statusLines({ dir, github, now: deps.now, env: deps.env, bootId: bootOrNull(deps), alive: deps.alive, machine: deps.machine || os.hostname(), proc: shapes.loadProcess(), identity: idLines, picked: deps.picker !== null && deps.picker !== undefined });
  for (const line of result.lines) out(line);
  return result.code;
}

// `check [#N]` (#6388): reads the backlog's labels, or admit's verdict for one item; claims nothing. The origin gate is `once`'s;
// a credential that cannot be read is refused before anything is written, then the repository is added to repositories.json.
async function checkVerb(args, deps) {
  const out = (line) => deps.stdout(`${line}\n`);
  const number = args.length === 1 && /^#?[1-9]\d*$/.test(args[0]) ? Number(args[0].replace('#', '')) : null;
  if (args.length > 1 || (args.length === 1 && !(number !== null && number <= GRAPHQL_INT_MAX))) { out(checkModule.USAGE_CHECK); return 2; }
  const env = deps.env;
  let dir;
  try { dir = lock.engineDir(env); } catch (err) { out(collapse(err.message, 300)); return 2; }
  const gate = checkoutOrigin(deps);
  if (gate === null) { out('engine check: this is not a checkout with an origin remote; type it in the repository to check'); return 2; }
  if (!gate.spec) { out(gate.refusal ? `engine check: ${collapse(gate.refusal, 400)}` : 'engine check: the origin remote is not a GitHub repository'); return 2; }
  const slug = `${gate.spec.owner}/${gate.spec.repo}`;
  const github = deps.createGithub({ host: gate.spec.host, slug, dir });
  let hub = identity.read(dir).source === 'hub';
  let head = null;
  if (hub) { // the repository is listed and said first: the agent brings no token for one that is not
    if (paths.addRepository(dir, slug)) out(addedLine(slug));
    const got = await identity.awaitToken({ dir, host: gate.spec.host, slug, now: deps.now, sleep: deps.sleep, out });
    if (got === null) hub = false; // the identity file went between the two reads: the keychain's way
    else if (got.token === undefined) { out(`setup: ${collapse(got.none.text, 600)}`); return 1; }
    else head = `github: ${collapse(got.login, 100)} · token from the hub · good for ${Math.floor((Date.parse(got.expiresAt) - files.msOf(deps.now)) / MINUTE)} min`;
  }
  if (!hub) {
    try { github.token(); } catch (err) {
      if (err instanceof claim.NoCredentialError) { out(`engine check: refused · ${collapse(err.message, 300)}`); return 1; }
      throw err;
    }
    if (paths.addRepository(dir, slug)) out(addedLine(slug));
  }
  if (number !== null) {
    const proc = shapes.loadProcess();
    // the running engine's recorded choice of how it picks accounts wins over this terminal's own picker (#6561)
    const recorded = liveness.engineRunning({ dir, bootId: bootOrNull(deps), alive: deps.alive }).accounts;
    const result = checkModule.checkItem({ github, slug, number, dir, now: deps.now, account: events.accountName(env), machine: deps.machine || os.hostname(), machineId: lock.readMachineId(dir), proc, checkAllowance: !(recorded ? recorded.picked : Boolean(deps.picker)) });
    for (const line of result.lines) out(line);
    return result.code;
  }
  // the identity block (#6458) comes before the backlog's lines; its fault fails the command whatever the backlog's code
  if (head === null) {
    let login;
    try { login = github.login(); } catch (err) {
      if (!(err instanceof claim.GithubError || err instanceof claim.NoCredentialError)) throw err;
      login = 'a login that could not be read';
    }
    head = claim.KEYCHAIN_TEXT.fixed(login);
  }
  const entries = await checkModule.identityBlock({
    github, slug, dir, host: gate.spec.host, source: hub ? 'hub' : 'keychain', env,
    sandbox: deps.runTestCommand,
    ...checkModule.keychainWiring({ exec: deps.exec, env }),
  });
  const block = checkModule.blockLines(head, entries);
  for (const line of block.lines) out(line);
  const result = checkModule.checkRepository({ github, slug, dir, machine: deps.machine || os.hostname(), machineId: lock.readMachineId(dir), now: deps.now });
  for (const line of result.lines) out(line);
  return Math.max(block.code, result.code);
}

// `period [keep|another --change <#N|key: value>|stop]` (#6395): with no answer the period's state, which also advances
// the keep phase on what GitHub shows; with one, the answer recorded and carried out (lib/engine/period.js).
async function periodVerb(args, deps) {
  const out = (line) => deps.stdout(`${line}\n`);
  let dir;
  try { dir = lock.engineDir(deps.env); } catch (err) { out(collapse(err.message, 300)); return 2; }
  const now = deps.now;
  if (args.length === 0) {
    return periodModule.periodStatus({ dir, github: claim.routeGithub({ host: HUB, make: (slug) => deps.createGithub({ host: HUB, slug, dir }) }), now, out, version: loopModule.installedVersionOf(deps) });
  }
  const [answer, ...rest] = args;
  let change;
  if (rest.length === 2 && rest[0] === '--change') change = rest[1];
  else if (rest.length !== 0) { out(periodModule.USAGE_PERIOD); return 2; }
  return periodModule.recordAnswer({ answer, change, dir, github: claim.routeGithub({ host: HUB, make: (slug) => deps.createGithub({ host: HUB, slug, dir }) }), now, out });
}

// The report is given the checkout's origin so it finds each repository's host the way workLoop does.
const runReport = (args, deps) => report.runReport(args, { ...deps, checkoutOrigin: () => checkoutOrigin(deps) });

const VERBS = {
  once: { run: once, usage: USAGE },
  report: { run: runReport, usage: report.USAGE },
  status: { run: statusVerb, usage: statusModule.USAGE_STATUS },
  pause: { run: pauseVerb, usage: pause.USAGE_PAUSE },
  resume: { run: resumeVerb, usage: pause.USAGE_RESUME },
  check: { run: checkVerb, usage: checkModule.USAGE_CHECK },
  period: { run: periodVerb, usage: periodModule.USAGE_PERIOD },
  identity: { run: identityVerb, usage: identity.USAGE_IDENTITY },
  sandbox: { run: sandboxCheck.runSandboxVerb, usage: sandboxCheck.USAGE_SANDBOX },
  run: { run: (args, deps) => loopModule.runLoop(args, deps, { engineMain, pauseLinesOf, SIGNAL_CODES, STAY_UP, retryPauseComment }), usage: loopModule.USAGE_RUN },
};

// One usage line per verb, from the rows of VERBS: what a command that names no verb, or an unknown one, prints. `USAGE` stays `once`'s.
const usageLinesOf = () => Object.values(VERBS).map((v) => v.usage);

async function run(argv, deps = realDeps) {
  if (deps.guardOutput) deps.guardOutput();
  const verb = argv[0];
  const entry = typeof verb === 'string' && Object.hasOwn(VERBS, verb) ? VERBS[verb] : null;
  if (!entry) { for (const line of usageLinesOf()) deps.stdout(`${line}\n`); return 2; }
  // one picker per engine process, decided here: a test's deps without `makePicker` or `picker` get none
  const picker = deps.picker !== undefined ? deps.picker : (deps.makePicker ? deps.makePicker({ env: deps.env }) : null);
  try { return await entry.run(argv.slice(1), { ...deps, picker }); } catch (err) {
    deps.stdout(`${collapse(faultText(err), 300)}\n`);
    return 1;
  }
}

module.exports = { VERBS, USAGE, run, realDeps };
module.exports.engineMain = engineMain; // a test seam: `engine run` gets engineMain through runLoop's third argument

if (require.main === module) run(process.argv.slice(2), realDeps).then((code) => { process.exitCode = code; });
