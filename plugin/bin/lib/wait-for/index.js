'use strict';

// The logic of bin/wait-for.js (#5602): a bounded foreground wait an agent calls
// instead of polling with `sleep`. One call blocks until its target changes
// (exit 0) or a bound is hit (exit 3), and prints one JSON line either way.
//
// Bounds. The call bound is --max-seconds (default 100, at most 150): an agents or pid
// call ends within 150 s, a ci call within 170 s (a slow read may run 20 s past the
// bound; a ci --until-deadline call has no call bound and runs in the background),
// both under the measured 180-second foreground ceiling
// (docs/reference/blocking-wait-probe.md), so the caller passes no Bash `timeout`. The window bound is
// --window-seconds (default 1200, at most 3600), shared across calls: calls with
// the same target and ids/key join one window in the session's waits file, so a
// re-issued call cannot extend the wait past the window's deadline. A window is
// closed `deadline` by the call that hits its deadline, and `done` by an `agents`
// call whose every listed id was reported or a `ci --pr` call that ends failed, finished
// or no-checks (budget-low leaves it open); the next call opens a new one, numbered
// 1 + the session's earlier windows of the same target and key whose first close
// was `deadline`. The call bound and `elapsedSeconds` are measured on
// deps.monotonicNow(); the window's openedAt/deadline and the deadline check use
// the epoch deps.now().
//
// A `ci` call whose first read fails exits 2 after it opened its window, so a retry
// joins that window. Each ci read is a child process killed 20 s (POLL_GRACE_MS) after
// the nearer of the call bound and the window deadline, so a ci call outlasts either
// bound by at most 20 s.
//
// Files: only the two marker-owned files of ./marker.js (the session's stops and
// waits files in the OS temp dir), never a transcript. `agents` reads stops and
// returns each final stop once: it appends a `delivered` record per reported id,
// and a later call skips stops at or below that index.
//
// Exit codes: 0 the target changed; 3 a bound was hit (`bound` is "call", "deadline" or
// "budget", the last for a ci read the machine's GitHub budget refused); 2 a malformed invocation, a missing or invalid session id, a marker
// file refused (a symlink, a non-file), or any unexpected error.
//
// Targets are a seam: TARGETS maps a target name to { key(opts), poll(ctx) }, and
// poll returns { changed, state, extra[, end][, nextMs] }: `extra` is merged into the output,
// `end: { exit, bound }` ends the call at once with that exit code and bound (bound
// may be undefined), and `nextMs` replaces the target's POLL_MS interval before the next read.

const { randomBytes } = require('crypto');
const { readStops, readWaits, appendWait, isFinalStop, SESSION_ID_RE, deadlineClosedWindows } = require('./marker');
const { NO_CHECKS_SECONDS, STUCK_WINDOWS, prVerdict, nextPollMs, ciLine, headOf, stuckCount } = require('./ci-endings');
const { REFUSED_CODE } = require('../gh-cache/conditional-get');
const { splitRepo } = require('../gh-cache/pr-state');

const DEFAULT_MAX_SECONDS = 100;
const MAX_SECONDS_CAP = 150;
const DEFAULT_WINDOW_SECONDS = 1200;
// A ci window is longer: a CI run on a busy repo outlasts 20 minutes, and a window that closes
// early only makes the agent wait twice.
const CI_DEFAULT_WINDOW_SECONDS = 1800;
const WINDOW_SECONDS_CAP = 3600;
const POLL_MS = { agents: 1000, pid: 1000, ci: 30000 };
// A ci poll starts before the nearer bound and is killed by its own timeout, so a call
// lasts at most --max-seconds + POLL_GRACE_MS (170 s at the cap, under the 180 s ceiling).
// The grace is also the floor: a call that joins a window past its deadline still gets one
// full-grace read, so a slow real read (about 3.4 s) is not killed before it can answer.
const POLL_GRACE_MS = 20000;

const USAGE = `usage: wait-for.js agents --ids <a,b> | ci --pr <n> | ci --run <id> | pid --pid <n>
         [--repo <owner>/<name>] [--max-seconds <n>=100 (<=150)] [--window-seconds <n>=1800 for ci, 1200 for agents and pid (<=3600)] [--until-deadline] [--session <id>] [--help]

Blocks in the foreground until the target changes or a bound is hit, then prints
one JSON line. Call it with no Bash timeout: the longest agents or pid call,
--max-seconds 150, takes 150 s, and a ci call up to 170 s (a slow read may run 20 s
past the bound), both under the measured 180-second foreground ceiling
(docs/reference/blocking-wait-probe.md). The exception is ci --until-deadline,
below: it has no call bound and runs as a background call.
  agents --ids <a,b>   returns when a listed subagent id has a final stop (not
                       blocked, pending 0) not returned to an earlier call
  ci --pr <n>          returns when the PR's checks leave pending, classified as
                       pr-checks.js --pr does, and prints an ending and a line:
                       failed, finished, no-checks (exit 0); deadline, stuck (exit 3,
                       bound deadline: stuck is the third deadline on one commit, so
                       report it and do not wait again); budget-low (exit 3, bound
                       budget: the GitHub budget is low, so wait for resetAt). It reads
                       every 10 s from the hub, every 60 s from GitHub
  ci --run <id>        returns when the workflow run's status is completed (reads every 30 s)
  --repo <owner>/<name>  ci --run only: read that repository's run, not the cwd's
  pid --pid <n>        returns when the process is gone
  --until-deadline     ci only: no call bound; the call runs until an ending (deadline, stuck and
                       budget-low included) and prints one line. Start it as a background Bash call.
                       Measured safe as a background Bash call in a top-level session and in a
                       subagent of an interactive session: it runs past 180 s and wakes the caller
                       once when it exits (docs/reference/blocking-wait-probe.md). A dispatched agent
                       follows the Subagent Contract's foreground rule instead
                       (plugin/skills/_shared/subagent-dispatch-core.md) and omits the flag. A caller
                       that cannot start a background call omits the flag and re-issues on bound "call".
                       Not with --max-seconds.
A verify run and a suite slot are not targets: verify.js waits on both itself.

Calls with the same target and ids (or key) share one window of --window-seconds;
a call never runs past its window's deadline (a ci read may, by at most 20 s), and
without --until-deadline not past --max-seconds either. Session: --session, else
CLAUDE_CODE_SESSION_ID ([A-Za-z0-9_-]).

Output keys: target, state, changed, elapsedSeconds, deadlineEpoch, window,
bound (exit 3 only: "call", "deadline" or "budget"), plus the target's own keys
(agents: reported, pending, stops; ci: readFailures, and conclusion for --run;
ci --pr also ending, line and source, and resetAt on budget-low;
a ci read that fails after a good one counts as pending and adds to readFailures,
a first read that fails exits 2 after opening the window, so a retry joins it; each
ci read is killed 20 s after the nearer of the call bound and the window deadline, so
a ci call lasts at most --max-seconds + 20 s, or under --until-deadline until the
window deadline + 20 s).

Exit codes: 0 the target changed; 3 a bound was hit; 2 a malformed invocation,
a missing or invalid session id, a refused marker file, or an unexpected error.
`;

const MAX_PID = 2147483647;
const POSITIVE_INT = /^[1-9]\d*$/;
const COMMON_FLAGS = { '--max-seconds': 'maxSeconds', '--window-seconds': 'windowSeconds', '--session': 'session' };
const TARGET_FLAGS = {
  agents: { '--ids': 'ids' },
  ci: { '--pr': 'pr', '--run': 'run', '--repo': 'repo' },
  pid: { '--pid': 'pid' },
};

function parseArgs(argv) {
  if (argv.includes('--help') || argv.includes('-h')) return { help: true };
  const target = argv[0];
  if (target === undefined) return { error: 'missing target (agents, ci or pid)' };
  if (!Object.hasOwn(TARGET_FLAGS, target)) return { error: `unknown target: ${target}` };
  const flags = { ...COMMON_FLAGS, ...TARGET_FLAGS[target] };
  const raw = {};
  let untilDeadline = false;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--until-deadline') {
      if (untilDeadline) return { error: '--until-deadline given more than once' };
      if (target !== 'ci') return { error: '--until-deadline is only for ci' };
      untilDeadline = true;
      continue;
    }
    if (!Object.hasOwn(flags, a)) return { error: `unknown flag: ${a}` };
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('-')) return { error: `${a} needs a value` };
    if (Object.hasOwn(raw, flags[a])) return { error: `${a} given more than once` };
    raw[flags[a]] = v;
    i++;
  }
  const opts = { target, maxSeconds: DEFAULT_MAX_SECONDS, windowSeconds: target === 'ci' ? CI_DEFAULT_WINDOW_SECONDS : DEFAULT_WINDOW_SECONDS };
  for (const [name, flag] of [['maxSeconds', '--max-seconds'], ['windowSeconds', '--window-seconds'], ['pr', '--pr'], ['run', '--run'], ['pid', '--pid']]) {
    if (!Object.hasOwn(raw, name)) continue;
    if (!POSITIVE_INT.test(raw[name])) return { error: `${flag} must be a positive integer: ${raw[name]}` };
    opts[name] = name === 'run' ? raw[name] : Number(raw[name]);
  }
  if (untilDeadline) {
    if (Object.hasOwn(raw, 'maxSeconds')) return { error: '--until-deadline and --max-seconds cannot be combined' };
    opts.untilDeadline = true;
  }
  if (opts.maxSeconds > MAX_SECONDS_CAP) return { error: `--max-seconds must be at most ${MAX_SECONDS_CAP}` };
  if (opts.windowSeconds > WINDOW_SECONDS_CAP) return { error: `--window-seconds must be at most ${WINDOW_SECONDS_CAP}` };
  if (Object.hasOwn(raw, 'session')) opts.session = raw.session;
  if (target === 'agents') {
    if (!Object.hasOwn(raw, 'ids')) return { error: 'agents needs --ids' };
    const ids = raw.ids.split(',');
    if (ids.some((id) => !SESSION_ID_RE.test(id))) return { error: `--ids must be a comma list of ids matching [A-Za-z0-9_-]: ${raw.ids}` };
    opts.ids = [...new Set(ids)];
  } else if (target === 'ci') {
    if (Object.hasOwn(opts, 'pr') === Object.hasOwn(opts, 'run')) return { error: 'ci needs exactly one of --pr and --run' };
    if (Object.hasOwn(raw, 'repo')) {
      if (Object.hasOwn(opts, 'pr')) return { error: '--repo is only for ci --run' };
      let parts = null;
      try { parts = splitRepo(raw.repo); } catch { /* malformed: refused below */ }
      if (!parts || parts.host !== null) return { error: `--repo must be <owner>/<name>: ${raw.repo}` };
      opts.repo = raw.repo;
    }
  } else if (!Object.hasOwn(opts, 'pid')) {
    return { error: 'pid needs --pid' };
  } else if (opts.pid > MAX_PID) {
    // process.kill rejects a pid above int32, which isPidAlive would read as "gone".
    return { error: `--pid must be at most ${MAX_PID}` };
  }
  return opts;
}

const agents = {
  key: (opts) => [...opts.ids].sort().join(','),
  poll({ opts, sessionId, tmpDir, window, deps }) {
    const { stops, count } = readStops(sessionId, { tmpDir });
    const delivered = {};
    for (const w of readWaits(sessionId, { tmpDir })) {
      if (w.kind === 'delivered') delivered[w.agentId] = Math.max(delivered[w.agentId] ?? -1, w.stop);
    }
    const newest = {};
    for (const s of stops) {
      if (isFinalStop(s) && s.index > (delivered[s.agentId] ?? -1)) newest[s.agentId] = Math.max(newest[s.agentId] ?? -1, s.index);
    }
    const candidates = opts.ids.filter((id) => Object.hasOwn(newest, id));
    if (candidates.length === 0) return { changed: false, state: 'pending', extra: { reported: [], pending: [...opts.ids], stops: count } };
    // Two overlapping calls can both read a stop as undelivered. Each appends its own
    // `delivered` line carrying a random claim; appends are atomic and ordered, so the
    // first line for a stop decides which call returns it and the other keeps waiting.
    const claim = randomBytes(8).toString('hex');
    for (const id of candidates) appendWait(sessionId, { kind: 'delivered', agentId: id, stop: newest[id], claim }, { tmpDir });
    const firstClaim = {};
    for (const w of readWaits(sessionId, { tmpDir })) {
      if (w.kind === 'delivered' && w.stop === newest[w.agentId] && !Object.hasOwn(firstClaim, w.agentId)) firstClaim[w.agentId] = w.claim;
    }
    const reported = candidates.filter((id) => firstClaim[id] === claim);
    const pending = opts.ids.filter((id) => !reported.includes(id));
    if (reported.length === 0) return { changed: false, state: 'pending', extra: { reported, pending, stops: count } };
    if (pending.length === 0) appendWait(sessionId, { kind: 'close', window, reason: 'done', at: Math.floor(deps.now() / 1000) }, { tmpDir });
    return { changed: true, state: 'reported', extra: { reported, pending, stops: count } };
  },
};

const pid = {
  key: (opts) => `pid:${opts.pid}`,
  poll({ opts, deps }) {
    const alive = deps.isPidAlive(opts.pid);
    return { changed: !alive, state: alive ? 'alive' : 'gone', extra: {} };
  },
};

// A runner answer's shape problem, or null. A `--pr` envelope's state is judged by prVerdict.
function shapeProblem(opts, read) {
  if (read === null || typeof read !== 'object' || Array.isArray(read)) return 'the CI read returned no object';
  if (opts.pr !== undefined) {
    if (typeof read.state !== 'string') return 'the PR checks read has no state';
  } else if (typeof read.status !== 'string') {
    return 'the workflow run read has no status';
  }
  return null;
}

// One CI read, judged: { read, problem, refusal } with at most one of problem and refusal set.
// A refusal (the read gate said no: a --run runner throws REFUSED_CODE, a --pr envelope is
// read-refused) is not a failed read: the wait ends budget-low on it.
function readCi({ opts, deps, timeoutMs }, query) {
  let read;
  try {
    read = deps.runner(query, { cwd: deps.cwd(), env: deps.env, timeoutMs });
  } catch (err) {
    if (err && err.code === REFUSED_CODE) return { read: null, refusal: { resetAt: err.resetAt ?? null, reason: err.message } };
    return { read: null, problem: err && err.message ? err.message : String(err) };
  }
  const problem = shapeProblem(opts, read);
  if (problem || opts.pr === undefined) return { read, problem };
  const v = prVerdict(read);
  if (v.kind === 'refused') return { read, refusal: { resetAt: v.resetAt, reason: v.reason } };
  if (v.kind === 'failed-read') return { read, problem: v.reason };
  return { read, verdict: v };
}

const ci = {
  key: (opts) => (opts.pr !== undefined ? `pr:${opts.pr}` : `run:${opts.run}`),
  poll(ctx) {
    const { opts, sessionId, tmpDir, win, deps, scratch } = ctx;
    const byPr = opts.pr !== undefined;
    // pr-checks.js skips its caches for the first read of a call that opened its window, and for
    // the read after one that saw the head commit change.
    const fresh = byPr && ((win.opened && scratch.reads === 0) || scratch.freshNext);
    scratch.freshNext = false;
    scratch.reads += 1;
    let query = opts.repo ? { run: opts.run, repo: opts.repo } : { run: opts.run };
    if (byPr) query = fresh ? { pr: opts.pr, fresh: true } : { pr: opts.pr };
    const { read, problem, refusal, verdict } = readCi(ctx, query);
    if (refusal) {
      return {
        changed: false,
        state: 'read-refused',
        extra: {
          readFailures: scratch.readFailures,
          ...(byPr ? {} : { conclusion: scratch.good ? scratch.good.conclusion ?? null : null }),
          ending: 'budget-low',
          line: ciLine('budget-low', { resetAt: refusal.resetAt, reason: refusal.reason }),
          resetAt: refusal.resetAt,
          ...(byPr ? { source: (read && read.source) ?? null } : {}),
        },
        end: { exit: 3, bound: 'budget' },
      };
    }
    if (problem) {
      if (!scratch.good) throw new Error(`CI read failed: ${problem}`);
      scratch.readFailures += 1;
    } else {
      scratch.good = read;
    }
    const last = scratch.good;
    if (!byPr) {
      return { changed: last.status === 'completed', state: last.status, extra: { readFailures: scratch.readFailures, conclusion: last.conclusion ?? null } };
    }
    const nowMs = deps.now();
    // The no-checks clock runs from the first good read of the head commit being waited on. A read that
    // sees a head other than the one the clock started on (a push inside the window) restarts it, and the
    // next read is fresh. A clock started without a known head adopts the first head it sees.
    const head = problem ? null : headOf(read);
    const headChanged = win.firstReadAt !== null && head !== null && win.firstReadHead !== null && head !== win.firstReadHead;
    if (!problem && (win.firstReadAt === null || headChanged)) {
      win.firstReadAt = Math.floor(nowMs / 1000);
      win.firstReadHead = head;
      scratch.freshNext = headChanged;
      // Persisted rather than kept in memory: a call that joins this window reads the latest record back
      // in resolveWindow, so the no-checks clock and its head survive across calls.
      appendWait(sessionId, { kind: 'first-read', window: win.window, at: win.firstReadAt, ...(head ? { head } : {}) }, { tmpDir });
    } else if (!problem && win.firstReadHead === null) {
      win.firstReadHead = head;
    }
    const v = problem ? prVerdict(last) : verdict;
    const extra = { readFailures: scratch.readFailures, source: last.source ?? null };
    let ending = null;
    if (v.kind === 'end') ending = v.ending;
    else if (v.noChecks && Math.floor(nowMs / 1000) >= win.firstReadAt + NO_CHECKS_SECONDS) ending = 'no-checks';
    if (ending) {
      // An ending finishes the window: a later call on this PR opens its own (a fresh first read, its own
      // deadline and no-checks clock) rather than joining this one. A done close counts toward neither n nor stuck.
      appendWait(sessionId, { kind: 'close', window: win.window, reason: 'done', at: Math.floor(nowMs / 1000) }, { tmpDir });
      return { changed: true, state: last.state, extra: { ...extra, ending, line: ciLine(ending, { envelope: last, nowMs }) }, end: { exit: 0 } };
    }
    // A failed read is paced as a GitHub read: 60 s.
    return { changed: false, state: last.state, extra, nextMs: nextPollMs(problem ? null : read) };
  },
};

const TARGETS = { agents, pid, ci };

// The open window this call joins, or a new one it appends.
// -> { ...the open record, opened: this call appended it, firstReadAt and firstReadHead: the `at` and
// `head` of the window's latest first-read record (the no-checks clock and its commit), or null }.
function resolveWindow(opts, key, { sessionId, tmpDir, start }) {
  const waits = readWaits(sessionId, { tmpDir });
  const opens = new Map();
  const closed = new Set();
  const firstReads = new Map();
  for (const w of waits) {
    if (w.kind === 'open') opens.set(w.window, w);
    else if (w.kind === 'close') closed.add(w.window);
    else if (w.kind === 'first-read') firstReads.set(w.window, w);
  }
  const joinable = [...opens.values()]
    .filter((w) => !closed.has(w.window) && w.target === opts.target)
    .filter((w) => (opts.target === 'agents' ? opts.ids.every((id) => w.ids.includes(id)) : w.key === key));
  if (joinable.length) {
    const open = joinable[joinable.length - 1];
    const first = firstReads.get(open.window);
    return { ...open, opened: false, firstReadAt: first ? first.at : null, firstReadHead: first && typeof first.head === 'string' ? first.head : null };
  }

  const deadlineClosed = deadlineClosedWindows(waits, { target: opts.target, key });
  const openedAt = Math.floor(start / 1000);
  const record = {
    kind: 'open',
    window: `${opts.target}:${key}:${start}`,
    target: opts.target,
    key,
    ...(opts.target === 'agents' ? { ids: key.split(',') } : {}),
    openedAt,
    deadline: openedAt + opts.windowSeconds,
    n: 1 + deadlineClosed.length,
  };
  appendWait(sessionId, record, { tmpDir });
  return { ...record, opened: true, firstReadAt: null, firstReadHead: null };
}

function usageError(deps, reason) {
  deps.stderr(`wait-for.js: ${reason}\n${USAGE}`);
  return 2;
}

async function run(argv, deps) {
  try {
    const opts = parseArgs(argv);
    if (opts.help) {
      deps.stdout(USAGE);
      return 0;
    }
    if (opts.error) return usageError(deps, opts.error);
    const sessionId = opts.session ?? deps.env.CLAUDE_CODE_SESSION_ID;
    if (opts.session === undefined && !sessionId) {
      return usageError(deps, 'no session id: CLAUDE_CODE_SESSION_ID is unset and --session was not given');
    }
    if (!SESSION_ID_RE.test(sessionId)) return usageError(deps, `session id must match [A-Za-z0-9_-]: ${sessionId}`);
    // An explicit --repo names its own host (a bare owner/name means github.com): pinned for the run read's gh call, as gh-read.js does.
    if (opts.repo) deps.pinGhHost(splitRepo(opts.repo), { env: deps.env, cwd: deps.cwd() });

    const target = TARGETS[opts.target];
    const tmpDir = deps.tmpDir();
    const start = deps.now();
    const key = target.key(opts);
    const win = resolveWindow(opts, key, { sessionId, tmpDir, start });
    // The call bound runs on the monotonic clock, so a wall-clock step cannot hold a
    // call past --max-seconds; the window deadline is an epoch shared across calls.
    const monoStart = deps.monotonicNow();
    // --until-deadline has no call bound: only the window deadline and the endings end the call.
    const callEnd = opts.untilDeadline ? Infinity : monoStart + opts.maxSeconds * 1000;
    const deadlineMs = win.deadline * 1000;
    const ctx = { opts, sessionId, tmpDir, window: win.window, win, deps, scratch: { good: null, readFailures: 0, reads: 0, freshNext: false } };
    const print = (res, bound) => {
      const out = {
        target: opts.target,
        state: res.state,
        changed: res.changed,
        elapsedSeconds: Math.round((deps.monotonicNow() - monoStart) / 1000),
        deadlineEpoch: win.deadline,
        window: win.n,
        ...(bound ? { bound } : {}),
        ...res.extra,
      };
      deps.stdout(JSON.stringify(out) + '\n');
    };

    for (;;) {
      // The nearer of the two bounds, plus the grace a slow ci read is allowed past it.
      // Whole ms: performance.now() is fractional and a child-process timeout must be an integer.
      ctx.timeoutMs = Math.max(POLL_GRACE_MS, Math.floor(Math.min(callEnd - deps.monotonicNow(), deadlineMs - deps.now()) + POLL_GRACE_MS));
      const res = await target.poll(ctx);
      if (res.end) {
        print(res, res.end.bound);
        return res.end.exit;
      }
      if (res.changed) {
        print(res);
        return 0;
      }
      const t = deps.now();
      const m = deps.monotonicNow();
      if (t >= deadlineMs) {
        // A --pr close carries the commit the last good read saw, so a later window on that commit can count it.
        const byPr = opts.pr !== undefined;
        const head = byPr ? headOf(ctx.scratch.good) : null;
        const earlier = head ? stuckCount(readWaits(sessionId, { tmpDir }), { key, head, window: win.window }) : 0;
        appendWait(sessionId, { kind: 'close', window: win.window, reason: 'deadline', at: Math.floor(t / 1000), ...(head ? { head } : {}) }, { tmpDir });
        if (byPr) {
          // `earlier` excludes the current window, so STUCK_WINDOWS - 1 earlier deadline closes on this head
          // make this one the third: stuck.
          const ending = earlier >= STUCK_WINDOWS - 1 ? 'stuck' : 'deadline';
          res.extra = { ...res.extra, ending, line: ciLine(ending, { envelope: ctx.scratch.good, nowMs: t }) };
        }
        print(res, 'deadline');
        return 3;
      }
      if (m >= callEnd) {
        print(res, 'call');
        return 3;
      }
      await deps.sleep(Math.min(res.nextMs ?? POLL_MS[opts.target], deadlineMs - t, callEnd - m));
    }
  } catch (err) {
    deps.stderr(`wait-for.js: ${err && err.message ? err.message : err}\n`);
    return 2;
  }
}

module.exports = {
  run,
  parseArgs,
  USAGE,
  TARGETS,
  DEFAULT_MAX_SECONDS,
  MAX_SECONDS_CAP,
  DEFAULT_WINDOW_SECONDS,
  CI_DEFAULT_WINDOW_SECONDS,
  WINDOW_SECONDS_CAP,
  POLL_MS,
};
