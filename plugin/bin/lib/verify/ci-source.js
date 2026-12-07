// plugin/bin/lib/verify/ci-source.js — a suite's full-run verdict taken from
// the PR's CI job on HEAD instead of a local run (#4347). verify.js calls
// fetchCiVerdict for a suite whose `.claude-tweaks/verify-scope.json` names a
// `ci` source; every `gh` call goes through the injectable `runner(args, opts)`
// seam (gh-api-module-pattern), REST only, with gh's own `{owner}/{repo}`
// path placeholders resolved from the checkout's remote (REST follows a repo
// rename; GraphQL is never needed).
//
// The verdict is either `used: true` with a check result shaped like
// run.js's runOne output — its log is the CI job's log, normalized so the
// existing extract/flaky/baseline paths read it as if it ran here — or
// `used: false` with a named `fallback` reason, and verify.js runs the suite
// locally as before. Every unknown falls back; nothing here ever reports a
// pass it did not read from a completed, successful CI job at exactly HEAD,
// except the declared not-needed verdict below.
// An exception to "every unknown falls back": under the declaration's
// `localRuns: "on-request"`, a red job whose log cannot be fetched is CI's
// verdict (`used: true`, exit 1, `ci.logUnavailable`), not a fallback (#5369).
// The second: under the declaration's top-level `ciSkipped: "not-needed"`, a
// job CI skipped in a successful run on a non-draft PR, in a pull request run
// created at or after its last ready-for-review event, is CI's verdict
// (`used: true`, exit 0, `ci.notNeeded`) (#6607).
// Under the declaration's top-level `draftPr: "mark-ready"`, and only then, it
// changes PR state: it marks a draft PR ready (`gh pr ready`) and re-runs a
// cancelled ready run (`gh run rerun`), each at most once per `once` guard —
// one verify.js invocation (#5173).
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { GH_TIMEOUT_MS, GH_BATCH_TIMEOUT_MS, LARGE_MAX_BUFFER_BYTES } = require('../shared-primitives');
const { ghOptions } = require('../repo-resolve');
const { conditionalGetter } = require('../gh-cache/conditional-get');

// A job log is one download of up to a few MB — wider than the 5s single-call
// bound on purpose, so a slow log fetch is not misread as "unavailable".
const LOG_TIMEOUT_MS = 30000;
const SHA_RE = /^[0-9a-f]{40}$/;
// gh 2.103.3 refuses a job log carrying terminal escapes without this flag (#5369).
const LOG_ESCAPE_FLAG = '--allow-escape-sequences';
const UNKNOWN_ESCAPE_FLAG_RE = /unknown flag: --allow-escape-sequences/;
// Reasons verify.js records for a CI-declared suite it did not run locally under
// `localRuns: "on-request"` (#5369).
const LOCAL_REQUESTED = 'local-requested';
const NOT_CONSULTED = 'not-consulted';
const HEAD_NOT_PUSHED = 'head-not-pushed';

// LOG_ESCAPE_FLAG hands over the job log's raw bytes, and a PR's test output is
// text this tool did not write: every terminal control sequence except SGR
// colour (which extract.js's stripAnsi removes before a region is read) is
// dropped, so an OSC title or clipboard write, a cursor move or a screen clear
// in a CI log never reaches the terminal through the printed failing region.
// Each pattern is linear: ESC is outside every repeated class, so no two
// attempts rescan the same run (perf/ci-log-controls-linearity.test.js).
const OSC_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
const NON_SGR_CSI_RE = /\x1b\[[0-?]*[ -/]*[@-ln-~]/g;
const CONTROL_RE = /[\x00-\x08\x0b-\x1a\x1c-\x1f\x7f\u0080-\u009f]|\x1b(?!\[[0-9;]*m)/g;

function stripTerminalControls(line) {
  return line.replace(OSC_RE, '').replace(NON_SGR_CSI_RE, '').replace(CONTROL_RE, '');
}

function defaultRunner(args, { cwd = null, timeout = GH_TIMEOUT_MS } = {}) {
  return execFileSync('gh', args, ghOptions(args, {
    encoding: 'utf8', cwd: cwd || undefined, timeout, maxBuffer: LARGE_MAX_BUFFER_BYTES, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  }));
}

function defaultSleep(ms) { return new Promise((resolve) => { setTimeout(resolve, ms); }); }

// GitHub's job log prefixes every line with an ISO timestamp, and the runner
// checks the repo out at /home/runner/work/{repo}/{repo} (D:\a\{repo}\{repo} on
// Windows). Both are stripped/remapped so failing-file extraction resolves
// paths against the local checkout (extract.js relativizes under its cwd).
function normalizeCiLog(text, localRoot) {
  const root = String(localRoot || '').replace(/[\\/]+$/, '');
  return String(text)
    .split(/\r?\n/)
    .map(stripTerminalControls)
    .map((line) => line.replace(/^\uFEFF?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/, ''))
    .map((line) => (root
      ? line
        .replace(/\/home\/runner\/work\/[^/\s]+\/[^/\s]+(?=[/\s:)]|$)/g, root)
        .replace(/[A-Za-z]:\\a\\[^\\\s]+\\[^\\\s]+(?=[\\\s:)]|$)/g, root)
      : line))
    .join('\n');
}

function errText(err) {
  const raw = String((err && (err.stderr || err.message)) || err).trim();
  return raw.split(/\r?\n/)[0] || 'unknown error';
}

function isMissingCommit(err) {
  return /HTTP 422\b|No commit found/i.test(String((err && (err.stderr || err.message)) || ''));
}

// Distinguishes "gh is not installed" from a gh call that ran and failed.
class CiFallback extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

const GH_MAX_ATTEMPTS = 5;
const GH_RETRY_BACKOFF_MS = [1000, 2000, 5000, 15000];
// A rate-limited read waits for the limit's reset when `gh api rate_limit`
// reports one within this cap and the wait budget, else backs off (#6656).
const RATE_LIMIT_MAX_WAIT_MS = 600000;
const RATE_LIMIT_BACKOFF_MS = [30000, 60000];
const RATE_LIMIT_MAX_RETRIES = 3;
// A run that has not appeared by `waitSeconds` gets one more window (#6656).
const NO_RUN_GRACE_MAX_SECONDS = 300;
const NO_RUN_GRACE_MIN_POLL_SECONDS = 30;
// A mark's read-back must hold a ready event at or after the mark's start,
// less this allowance for clock skew between this machine and GitHub (#5173).
const READY_EVENT_SKEW_MS = 60000;
// The timeline API can lag the mark: the read-back is re-read up to this many
// times in all, this far apart, while the wait budget has room (#5173).
const READY_READBACK_ATTEMPTS = 3;
const READY_READBACK_INTERVAL_MS = 2000;

function isTimeout(err) {
  return !!err && (err.code === 'ETIMEDOUT' || err.signal != null);
}

// Reads one error's stderr/message string; the alternation has no repeated
// group, so the scan is linear in that string.
function isRateLimited(err) {
  if (!err) return false;
  return /API rate limit exceeded|secondary rate limit|HTTP 429\b/i.test(String(err.stderr || err.message || ''));
}
const SECONDARY_RATE_LIMIT_RE = /secondary rate limit/i;

function ghErrorReason(err) {
  return err && err.ciAttempts > 1
    ? `gh-error after ${err.ciAttempts} attempts: ${errText(err)}`
    : `gh-error: ${errText(err)}`;
}

// A matrix job CI skipped is listed under its unexpanded template name, e.g.
// `Test (${{ matrix.package }})`. True when `declared` is a name that template
// could have expanded to: the literal parts around each `${{ … }}` expression
// match in order and each expression stands for at least one character. No
// RegExp is built from either name, and the middle-part search is KMP, so the
// whole match is worst-case linear in the two names' lengths (#6607).
function templateParts(templateName) {
  const parts = [];
  let from = 0;
  for (;;) {
    const open = templateName.indexOf('${{', from);
    const close = open === -1 ? -1 : templateName.indexOf('}}', open + 3);
    if (close === -1) { parts.push(templateName.slice(from)); return parts; }
    parts.push(templateName.slice(from, open));
    from = close + 2;
  }
}

// First index m in [from, to - pat.length] where `pat` occurs in `text`, else -1.
// `to` is exclusive: the whole match must end before index `to`.
function kmpFind(text, from, to, pat) {
  if (pat.length === 0) return from <= to ? from : -1;
  const fail = new Array(pat.length).fill(0);
  for (let i = 1, k = 0; i < pat.length; i++) {
    while (k > 0 && pat[i] !== pat[k]) k = fail[k - 1];
    if (pat[i] === pat[k]) k++;
    fail[i] = k;
  }
  for (let i = from, k = 0; i < to; i++) {
    while (k > 0 && text[i] !== pat[k]) k = fail[k - 1];
    if (text[i] === pat[k]) k++;
    if (k === pat.length) return i - k + 1;
  }
  return -1;
}

function matchesJobTemplate(templateName, declared) {
  if (typeof templateName !== 'string' || typeof declared !== 'string') return false;
  const parts = templateParts(templateName);
  if (parts.length < 2 || parts.every((p) => p === '')) return false;
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (!declared.startsWith(first) || !declared.endsWith(last)) return false;
  // `next` is the earliest index the next literal part may start at: every
  // expression before it consumes at least one character. `end` (exclusive,
  // for kmpFind) stops one character short of where `last` starts, so the
  // expression before `last` keeps at least one character too; the closing
  // check makes the same reservation when no middle part moved `next`.
  let next = first.length + 1;
  const end = declared.length - last.length - 1;
  for (let i = 1; i < parts.length - 1; i++) {
    const m = kmpFind(declared, next, end, parts[i]);
    if (m === -1) return false;
    next = m + parts[i].length + 1;
  }
  return declared.length - last.length >= next;
}

function readyStamps(timeline) {
  return String(timeline).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => Date.parse(l));
}

// The ready-event bound of a not-needed verdict (#6607 Deliverable 4).
// `timeline` is the timeline read's --jq output, one ready_for_review
// created_at per line. No such event means the PR was never a draft, so any
// run counts. Otherwise the run must be created at or after the latest event;
// an unparseable stamp on either side is never a verdict.
function createdAfterLastReady(timeline, runCreatedAt) {
  const stamps = readyStamps(timeline);
  if (stamps.length === 0) return true;
  if (stamps.some(Number.isNaN)) return false;
  const created = Date.parse(runCreatedAt);
  return !Number.isNaN(created) && created >= Math.max(...stamps);
}

// The once-per-invocation guard for the two state-changing calls (#5173):
// `markReady` keyed by PR number, `rerun` by run id. Each entry is the first
// call's outcome, which every later suite reads instead of calling again.
// Suites are assumed sequential (verify.js awaits each); a concurrent caller
// between a mark and its read-back sees no timeline and fails closed.
function createCiOnce() {
  return { markReady: new Map(), rerun: new Map() };
}

async function fetchCiVerdict({
  suite, source, headSha, logDir, localRoot, cwd = null, localRuns = null, ciSkipped = null,
  draftPr = null, once = createCiOnce(), onNotice = () => {},
  runner = defaultRunner, sleep = defaultSleep, now = Date.now, ghCache = null,
}) {
  const startedMs = now();
  const ci = {
    suite, workflow: source.workflow, job: source.job, used: false, fallback: null,
    prNumber: null, runId: null, runUrl: null, jobId: null, conclusion: null, waitedMs: 0,
  };
  const fallback = (reason) => {
    ci.fallback = reason;
    ci.waitedMs = now() - startedMs;
    return { used: false, ci };
  };
  // The wait budget's end: `waitSeconds` from the start, moved to the grace
  // end when the polling loop opens a grace window.
  let deadline = startedMs + source.waitSeconds * 1000;
  // How long a rate-limited read may sleep before its next attempt, or null to
  // stop: the reported reset when it lands within the cap, else the next
  // backoff entry that fits it. The reset is read straight through `runner`
  // (the endpoint does not count against the limit); any failure reading it
  // is an unreadable reset. A secondary limit has no reset there (the core
  // reset is the primary window's), so it backs off directly.
  const rateLimitWait = (backoff, err) => {
    const cap = Math.min(RATE_LIMIT_MAX_WAIT_MS, deadline - now());
    let reset = NaN;
    if (!SECONDARY_RATE_LIMIT_RE.test(String(err.stderr || err.message || ''))) {
      try {
        const out = String(runner(['api', 'rate_limit', '--jq', '.resources.core.reset'], { cwd, timeout: GH_TIMEOUT_MS })).trim();
        if (/^\d+$/.test(out)) reset = Number(out);
      } catch { /* unreadable reset */ }
    }
    if (Number.isSafeInteger(reset)) {
      const wait = reset * 1000 - now() + 1000;
      if (wait > 0 && wait <= cap) return wait;
    }
    if (backoff.next < RATE_LIMIT_BACKOFF_MS.length && RATE_LIMIT_BACKOFF_MS[backoff.next] <= cap) {
      return RATE_LIMIT_BACKOFF_MS[backoff.next++];
    }
    return null;
  };
  const gh = async (args, timeout = GH_TIMEOUT_MS) => {
    let rateLimitRetries = 0;
    const backoff = { next: 0 };
    for (let attempt = 1; ; attempt++) {
      try {
        return runner(args, { cwd, timeout });
      } catch (err) {
        if (err && err.code === 'ENOENT') throw new CiFallback('gh-unavailable');
        if (isTimeout(err) && attempt < GH_MAX_ATTEMPTS) {
          await sleep(GH_RETRY_BACKOFF_MS[attempt - 1]);
          continue;
        }
        if (isRateLimited(err) && rateLimitRetries < RATE_LIMIT_MAX_RETRIES) {
          const wait = rateLimitWait(backoff, err);
          if (wait !== null) {
            rateLimitRetries++;
            await sleep(wait);
            continue;
          }
        }
        if (err && typeof err === 'object') err.ciAttempts = attempt;
        throw err;
      }
    }
  };
  let cache = null;
  const ghJson = async (args) => {
    // A plain REST GET goes through the conditional cache; --paginate, --jq and
    // the log read keep the direct call. A 304 is gh's exit 1, not a timeout,
    // so gh() rethrows it unretried and the cache reads it from err.stdout.
    const out = args.length === 2 && args[0] === 'api'
      ? await cache.getAsync(args[1], (a) => gh(a))
      : await gh(args);
    try { return JSON.parse(out); } catch { throw new CiFallback(`gh-error: unparseable response from gh ${args[1]}`); }
  };

  if (typeof headSha !== 'string' || !SHA_RE.test(headSha)) return fallback('no-head-sha');
  // One cache per verdict, so every poll in it shares the stored ETags (#6658);
  // built after the early return so a verdict that ends at once resolves no remote.
  cache = ghCache || conditionalGetter({ cwd: cwd || process.cwd() });
  try {
    // HEAD must be on GitHub and be the head of an open PR — CI's pull_request
    // runs exist only for a PR's head, and a run for any other sha would
    // vouch for a tree this checkout is not.
    let pulls;
    try {
      pulls = await ghJson(['api', `repos/{owner}/{repo}/commits/${headSha}/pulls`]);
    } catch (err) {
      if (err instanceof CiFallback) throw err;
      if (isMissingCommit(err)) return fallback(HEAD_NOT_PUSHED);
      throw new CiFallback(ghErrorReason(err));
    }
    const pr = Array.isArray(pulls)
      ? pulls.find((p) => p && p.state === 'open' && p.head && p.head.sha === headSha)
      : null;
    if (!pr) return fallback('no-open-pr-at-head');
    ci.prNumber = pr.number;
    // A conflicted PR gets no pull_request runs at all — say so now instead of
    // waiting out the whole budget. A failed read here is not evidence either
    // way; the wait below still bounds it.
    try {
      const full = await ghJson(['api', `repos/{owner}/{repo}/pulls/${Number(pr.number)}`]);
      if (full && full.mergeable_state === 'dirty') return fallback('pr-conflicted');
    } catch (err) {
      if (err instanceof CiFallback && err.reason === 'gh-unavailable') throw err;
    }

    // The ready-event read (#6607), made at most once per verdict; null when it failed.
    let timelineRead;
    const timelineArgs = ['api', `repos/{owner}/{repo}/issues/${Number(pr.number)}/timeline?per_page=100`, '--paginate', '--jq', '.[] | select(.event == "ready_for_review") | .created_at'];
    // Under draftPr a draft PR is marked ready once per guard, then read back:
    // its new ready event bounds which runs may decide, and the PR counts as
    // not a draft from here on (#5173). The mark changes state, so it is never
    // retried; the read-back is a plain read through gh()'s retries, re-read a
    // bounded number of times while it shows no new ready event. A PR this
    // guard already marked counts as that draft even when it now reads ready,
    // and one whose read-back failed gets the same fallback, never a verdict.
    let isDraft = pr.draft;
    let markedTimeline = null;
    const priorMark = once.markReady.get(pr.number);
    if (draftPr === 'mark-ready' && (pr.draft === true || (priorMark && (priorMark.ok || priorMark.marked)))) {
      let marked = priorMark;
      if (!marked) {
        const markStartedMs = now();
        try {
          runner(['pr', 'ready', String(pr.number)], { cwd, timeout: GH_TIMEOUT_MS });
          marked = { ok: true };
        } catch (err) {
          marked = { ok: false, marked: false, error: `ci-mark-ready-failed: ${errText(err)}` };
        }
        once.markReady.set(pr.number, marked);
        if (marked.ok) {
          onNotice(`CI: PR #${pr.number} was a draft — marked it ready for a CI verdict (undo: gh pr ready ${pr.number} --undo)`);
          try {
            for (let read = 1; ; read++) {
              const timeline = String(await gh(timelineArgs, GH_BATCH_TIMEOUT_MS));
              // No ready event after a successful mark would let every run decide,
              // and a lagging read holding only an earlier event would let a
              // draft-time run created after that event decide.
              const stamps = readyStamps(timeline);
              if (stamps.some(Number.isNaN)) throw new Error('no ready_for_review event at or after the mark');
              let missing = null;
              if (stamps.length === 0) missing = 'no ready_for_review event';
              else if (Math.max(...stamps) < markStartedMs - READY_EVENT_SKEW_MS) missing = 'no ready_for_review event at or after the mark';
              if (missing === null) {
                marked.timeline = timeline;
                break;
              }
              if (read >= READY_READBACK_ATTEMPTS || READY_READBACK_INTERVAL_MS > deadline - now()) throw new Error(missing);
              await sleep(READY_READBACK_INTERVAL_MS);
            }
          } catch (err) {
            Object.assign(marked, { ok: false, marked: true, error: `ci-mark-ready-failed: ready event unreadable: ${errText(err)}` });
          }
        }
      }
      ci.draft = true;
      if (marked.ok || marked.marked) ci.markedReady = true;
      if (!marked.ok) return fallback(marked.error);
      isDraft = false;
      markedTimeline = marked.timeline;
      timelineRead = marked.timeline;
    }

    let inGrace = false;
    const workflowSeg = encodeURIComponent(source.workflow);
    let job = null;
    let run = null;
    let list = [];
    // Set when the newest run did not run the declared job (#5173).
    let skipping = null;
    let cancelledNewest = null;
    const setRun = (r) => {
      ci.runId = r.id;
      ci.runUrl = r.html_url || null;
    };
    // The run's job of the declared name; CI lists a skipped matrix job under
    // its unexpanded template name.
    const declaredJob = async (r) => {
      const jobs = await ghJson(['api', `repos/{owner}/{repo}/actions/runs/${Number(r.id)}/jobs?per_page=100`]);
      const listed = jobs && Array.isArray(jobs.jobs) ? jobs.jobs : [];
      const exact = listed.find((j) => j && j.name === source.job) || null;
      if (exact || r.status !== 'completed') return exact;
      return listed.find((j) => j && j.status === 'completed' && j.conclusion === 'skipped' && matchesJobTemplate(j.name, source.job)) || null;
    };
    const readTimeline = async () => {
      if (timelineRead === undefined) {
        try {
          timelineRead = await gh(timelineArgs, GH_BATCH_TIMEOUT_MS);
        } catch {
          timelineRead = null;
        }
      }
      return timelineRead;
    };
    // A draft proves nothing: only an explicit `draft: false` allows a verdict.
    // The skip is a fact about the PR only in a run a pull request triggered.
    const isPrRun = (r) => r.event === 'pull_request' || r.event === 'pull_request_target';
    const verdictPossible = (r) => ciSkipped === 'not-needed' && isDraft === false && isPrRun(r);
    // A pull request run cancelled after the PR last became ready, while
    // another run skipped the job, is the ready run that never finished:
    // never inferred from id or creation order (#5173). A push run's
    // cancellation says nothing about the PR; a failed ready-event read
    // skips this rule, and so does a PR with no ready event: never a draft, it
    // had no draft-time run.
    const cancelledReadyRun = async () => {
      const cancelled = list.filter((r) => r.id !== run.id && isPrRun(r)
        && ((cancelledNewest && r.id === cancelledNewest.id) || (r.status === 'completed' && r.conclusion === 'cancelled')));
      if (cancelled.length === 0) return null;
      const timeline = await readTimeline();
      if (timeline === null || readyStamps(timeline).length === 0) return null;
      return cancelled.find((r) => createdAfterLastReady(timeline, r.created_at)) || null;
    };
    // Under draftPr the cancelled ready run is re-run once per guard; only its
    // new attempt (run_attempt above the one read before the rerun) decides.
    let rerunTarget = null;
    const rerunOnce = (target) => {
      let entry = once.rerun.get(target.id);
      if (!entry) {
        const attemptBefore = Number(target.run_attempt) || 1;
        try {
          runner(['run', 'rerun', String(target.id)], { cwd, timeout: GH_TIMEOUT_MS });
          entry = { ok: true, attemptBefore, error: null };
        } catch (err) {
          entry = { ok: false, attemptBefore, error: `ci-rerun-failed: ${errText(err)}` };
        }
        once.rerun.set(target.id, entry);
      }
      return entry;
    };
    const followRerun = (target, entry) => {
      rerunTarget = { run: target, attemptBefore: entry.attemptBefore };
      ci.draft = pr.draft ?? null;
      ci.rerunOf = target.id;
      run = target;
      setRun(run);
    };
    for (;;) {
      const runs = await ghJson(['api', `repos/{owner}/{repo}/actions/workflows/${workflowSeg}/runs?head_sha=${headSha}&per_page=20`]);
      list = runs && Array.isArray(runs.workflow_runs)
        ? runs.workflow_runs.filter((r) => r && r.head_sha === headSha)
        : [];
      // After a mark, only pull request runs created at or after its ready event count.
      if (markedTimeline !== null) list = list.filter((r) => isPrRun(r) && createdAfterLastReady(markedTimeline, r.created_at));
      list.sort((a, b) => Number(b.id) - Number(a.id));
      run = list[0] || null;
      // A run an earlier suite re-ran under this guard is followed the same way.
      if (!rerunTarget && draftPr === 'mark-ready') {
        const rerun = list.find((r) => once.rerun.has(r.id) && once.rerun.get(r.id).ok);
        if (rerun) followRerun(rerun, once.rerun.get(rerun.id));
      }
      if (rerunTarget) {
        run = list.find((r) => r.id === rerunTarget.run.id) || rerunTarget.run;
        setRun(run);
        if ((Number(run.run_attempt) || 1) > rerunTarget.attemptBefore) {
          job = await declaredJob(run);
          if (job && job.status === 'completed'
            && (job.conclusion !== 'skipped' || run.status === 'completed' || !verdictPossible(run))) break;
          if (!job && run.status === 'completed') return fallback('ci-job-not-found');
        }
      } else if (run) {
        setRun(run);
        job = await declaredJob(run);
        if (job && job.status === 'completed') {
          // A skip in a run still in progress is final only when no verdict can
          // follow; otherwise wait for the run to conclude.
          const settled = job.conclusion !== 'skipped' || run.status === 'completed' || !verdictPossible(run);
          if (settled && job.conclusion !== 'skipped' && job.conclusion !== 'cancelled') break;
          if (settled) {
            // The newest run did not run the job: an older run at HEAD that ran
            // it decides (#5173), and one whose job is still pending keeps the
            // wait going. Else the skip is classified below; a cancelled newest
            // run is a cancelled candidate beside another run's skip.
            let pending = null;
            let decided = false;
            skipping = job.conclusion === 'skipped' ? { run, job } : null;
            cancelledNewest = job.conclusion === 'cancelled' ? run : null;
            for (const older of list.slice(1)) {
              const j = await declaredJob(older);
              // A run not yet listing the declared job (queued) is pending too.
              if (!j) {
                if (older.status !== 'completed') pending = pending || older;
                continue;
              }
              if (j.name === source.job && j.status === 'completed' && (j.conclusion === 'success' || j.conclusion === 'failure')) {
                run = older;
                job = j;
                setRun(run);
                decided = true;
                break;
              }
              if (j.status !== 'completed') pending = pending || older;
              else if (j.conclusion === 'skipped' && !skipping) skipping = { run: older, job: j };
            }
            if (decided) break;
            if (!pending) {
              if (skipping) {
                run = skipping.run;
                job = skipping.job;
                setRun(run);
              }
              if (job.conclusion !== 'skipped' || draftPr !== 'mark-ready' || isDraft === true) break;
              const ready = await cancelledReadyRun();
              if (!ready) break;
              const entry = rerunOnce(ready);
              if (!entry.ok) {
                ci.draft = pr.draft ?? null;
                ci.cancelledRunId = ready.id;
                return fallback(entry.error);
              }
              followRerun(ready, entry);
            } else {
              // The wait goes on for the older run still pending: name it.
              run = pending;
              setRun(run);
            }
          }
        } else if (!job && run.status === 'completed') return fallback('ci-job-not-found');
      }
      if (now() >= deadline) {
        if (run) return fallback('ci-run-incomplete-within-wait');
        // No run for HEAD yet: one grace window, polled no faster than every
        // 30 s while no run exists. A run found in it is polled at
        // pollSeconds again and bounded by the grace end (#6656).
        const graceMs = Math.min(source.waitSeconds, NO_RUN_GRACE_MAX_SECONDS) * 1000;
        if (inGrace || graceMs <= 0) return fallback('no-ci-run-within-wait');
        inGrace = true;
        deadline += graceMs;
      }
      const pollSeconds = inGrace && !run ? Math.max(source.pollSeconds, NO_RUN_GRACE_MIN_POLL_SECONDS) : source.pollSeconds;
      await sleep(Math.min(pollSeconds * 1000, Math.max(0, deadline - now())));
    }

    ci.jobId = job.id;
    ci.conclusion = job.conclusion;
    const logPath = path.join(logDir, `${suite}.log`);
    if (job.conclusion === 'skipped') {
      if (isDraft === true) {
        ci.draft = true;
        return fallback('ci-job-skipped-on-draft');
      }
      const ready = await cancelledReadyRun();
      if (ready) {
        ci.draft = pr.draft ?? null;
        ci.cancelledRunId = ready.id;
        return fallback('ci-ready-run-cancelled');
      }
      // `run.status !== 'completed'` is unreachable today (the polling loop only
      // leaves a verdict-capable skip once the run completed); kept fail-closed so
      // a later loop change cannot turn an unfinished run's skip into a verdict.
      if (!verdictPossible(run) || run.status !== 'completed' || run.conclusion !== 'success') return fallback('ci-job-skipped');
      // The skip counts only if the run was created after the PR last became
      // ready: a draft-time run skips jobs for the draft, not for being unneeded.
      const timeline = await readTimeline();
      if (timeline === null || !createdAfterLastReady(timeline, run.created_at)) return fallback('ci-job-skipped-before-ready');
      fs.writeFileSync(logPath, `CI run ${run.html_url || run.id} skipped job "${job.name}" as not needed.\n`);
      ci.used = true;
      ci.notNeeded = true;
      ci.waitedMs = now() - startedMs;
      return {
        used: true,
        ci,
        result: {
          name: suite,
          command: `ci: ${source.workflow} / ${source.job} — run ${run.id} (skipped: not needed)`,
          exitCode: 0,
          durationMs: 0,
          logPath,
          notNeeded: true,
        },
      };
    }
    if (job.conclusion === 'cancelled') return fallback('ci-run-cancelled');
    if (job.conclusion !== 'success' && job.conclusion !== 'failure') return fallback(`ci-job-${job.conclusion}`);

    let logText = null;
    let logErr = null;
    const logArgs = ['api', `repos/{owner}/{repo}/actions/jobs/${Number(job.id)}/logs`];
    try {
      try {
        logText = await gh([...logArgs, LOG_ESCAPE_FLAG], LOG_TIMEOUT_MS);
      } catch (err) {
        // A gh older than the flag rejects it as unknown: one retry without it.
        if (!(err instanceof CiFallback) && UNKNOWN_ESCAPE_FLAG_RE.test(String((err && (err.stderr || err.message)) || ''))) {
          logText = await gh(logArgs, LOG_TIMEOUT_MS);
        } else {
          throw err;
        }
      }
    } catch (err) {
      if (err instanceof CiFallback && err.reason === 'gh-unavailable') throw err;
      // A red job with no log names no failing test — never adjudicable, so
      // the suite runs here instead, unless the declaration asked for CI's
      // verdict on request: then the red job itself stands. A green job's
      // verdict stands without a log.
      if (job.conclusion === 'failure') {
        if (localRuns !== 'on-request') return fallback('ci-log-unavailable');
        ci.logUnavailable = true;
      }
      logErr = err;
    }
    let body;
    if (logText !== null) body = `${normalizeCiLog(logText, localRoot)}\n`;
    else if (ci.logUnavailable) {
      body = `CI run ${ci.runUrl || run.id} failed (job ${job.html_url || job.id}); its log could not be fetched (${errText(logErr)}). Run verify.js with --local to reproduce the failure on this machine.\n`;
    } else body = `CI job ${job.html_url || job.id} passed; its log could not be fetched.\n`;
    fs.writeFileSync(logPath, body);
    const started = Date.parse(job.started_at);
    const completed = Date.parse(job.completed_at);
    ci.used = true;
    ci.waitedMs = now() - startedMs;
    return {
      used: true,
      ci,
      result: {
        name: suite,
        command: `ci: ${source.workflow} / ${source.job} — run ${run.id}`,
        exitCode: job.conclusion === 'success' ? 0 : 1,
        durationMs: Number.isFinite(started) && Number.isFinite(completed) ? completed - started : 0,
        logPath,
      },
    };
  } catch (err) {
    if (err instanceof CiFallback) return fallback(err.reason);
    return fallback(ghErrorReason(err));
  }
}

// The remedy a draft-skip fallback names (#5173).
const DRAFT_REMEDY = (n) => `PR #${n} is a draft and CI skips drafts — mark it ready (gh pr ready ${n}) for a CI verdict, or declare "draftPr": "mark-ready"`;

// The human text for a verdict's `ci.fallback`: the two reasons a person can
// act on carry the PR and the command; every other reason reads as itself.
function describeFallback(ci) {
  const reason = ci.fallback;
  if (reason === 'ci-job-skipped-on-draft') return ci.prNumber == null ? reason : `${reason} — ${DRAFT_REMEDY(ci.prNumber)}`;
  if (reason === 'ci-ready-run-cancelled') {
    return `${reason} — run ${ci.cancelledRunId} was cancelled after PR #${ci.prNumber} became ready; re-run it: gh run rerun ${ci.cancelledRunId}`;
  }
  return reason;
}

// One CI job can answer several checks (#6656): the second and later checks
// naming it reuse the first read's verdict — same run, same log — under their
// own name, so no gh call repeats. Returns a copy; the original is untouched.
function reuseCiVerdict(verdict, suite, logDir) {
  const ci = { ...verdict.ci, suite };
  if (!verdict.used) return { ...verdict, ci };
  const logPath = path.join(logDir, `${suite}.log`);
  if (logPath !== verdict.result.logPath) fs.copyFileSync(verdict.result.logPath, logPath);
  return { ...verdict, ci, result: { ...verdict.result, name: suite, logPath } };
}

module.exports = {
  fetchCiVerdict, createCiOnce, reuseCiVerdict, describeFallback, matchesJobTemplate, normalizeCiLog, defaultRunner, LOG_TIMEOUT_MS, LOG_ESCAPE_FLAG, LOCAL_REQUESTED, NOT_CONSULTED, HEAD_NOT_PUSHED,
  READY_EVENT_SKEW_MS, READY_READBACK_ATTEMPTS, READY_READBACK_INTERVAL_MS, GH_MAX_ATTEMPTS, GH_RETRY_BACKOFF_MS, RATE_LIMIT_MAX_WAIT_MS, RATE_LIMIT_BACKOFF_MS, NO_RUN_GRACE_MAX_SECONDS, isRateLimited,
};
