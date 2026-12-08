// plugin/bin/lib/gh-cache/conditional-get.js — conditional GETs for polling
// `gh api` REST reads (#6658). A read sends the ETag of its last 2xx answer as
// `If-None-Match`; GitHub answers `304 Not Modified` without charging the
// primary rate limit (probed with gh 2.106.0: X-Ratelimit-Used unchanged across
// two conditional calls), and the cached body is returned.
//
// Facts the code relies on:
//   - `gh api -i` prints the status line, the headers, a blank line, then the
//     body, all on stdout. Header names arrive capitalised (`Etag:`) and are
//     matched case-insensitively.
//   - A 304 makes gh EXIT 1 (stderr `gh: HTTP 304`) with the status line in the
//     thrown error's stdout. The 304 is detected from that status line, never
//     from the exit code (tolerateNotModified).
//   - The stored ETag is sent back exactly as received: the 200's is weak
//     (`W/"…"`), the 304's strong (`"…"`).
//   - A 304 is answered with the body of the entry whose ETag was SENT, captured
//     when the request was built, so an entry another process replaced or pruned
//     mid-call never leaks into this answer.
//   - Only a 2xx answer with an Etag is stored. A throw, a non-2xx answer or a
//     2xx without an Etag is never stored, so the next call retries.
//   - Concurrent writers of one entry race last-writer-wins: each writes a valid
//     {etag, body} pair from a real answer, so either result is correct. No lock.
//
// The module spawns nothing: every call goes through the caller's `run(args)`
// (gh-api-module-pattern's runner seam), which keeps the token lookup in gh.
// With the cache off (no cache dir, no repository key, or a path
// isCacheablePath refuses) a read is exactly one `run(['api', apiPath])` and
// its stdout unchanged, as before this module existed.
//
// The `source` seam (dispatch#3234): an optional read-through cache that may
// sit in front of the direct GET later, `source.get(url) -> { status: 'hit',
// body, etag } | { status: 'miss' } | { status: 'unavailable' }`, where `url`
// is the REST URL with {owner}/{repo} expanded. Only a `hit` answers; anything
// else, and a thrown get, falls through to the direct conditional GET. `get`
// and `getDetailedSync` (the sync paths) cannot wait, so a promise from
// source.get reads as a miss there. No source is wired today. The `url` is
// derived from the repository key (the origin remote through gateOriginRepo,
// or the explicit `repo`), not from gh's own base-repo resolution
// (`gh repo set-default`, an `upstream` remote), so it can name another
// repository than the one gh would call (which is why the agent below is asked
// for a cwd read only when gh's base repository is provably the origin). An
// explicit `repo` without a host keys on an exported GH_HOST's host, else
// github.com (store.js repoKey), which is where gh sends it.
//
// The agent (#6727) sits behind a caller's `source`: when no source was passed, a cached-path read
// first asks the machine's agent (agent-ask.js) with a `readAsk` for the same `url`. A `hub` answer
// is the read's answer (a non-2xx one throws the shape a direct non-2xx answer throws) and is never
// stored; `go_ahead` waits its `delayMs` (capped by a per-process total of WAIT_TOTAL_MS, its
// `notice` printed once per process) and then reads GitHub as above; `refused` rejects with
// REFUSED_CODE and run is never called. No agent (NO_GATE) reads GitHub as above; an agent that did
// not answer (NO_ANSWER) does too, then sends a detached directReadReport. `agent: false` never asks.
// A hub answer has no ETag check against the resource gh actually calls, so for a cwd read (no
// explicit `repo`) the agent is asked only when gh's base repository is provably the origin the
// `url` names (baseIsOrigin, decided once per getter from the clone's remote configuration);
// otherwise the read goes to GitHub as with no agent (NO_GATE), with no ask and no report.
'use strict';
const { cacheDir, readEntry, writeEntry, touchEntry, repoKey } = require('./store');
const { agentClient, buildAsk, isAnswer, NO_GATE } = require('./agent-ask');
const { remoteConfig } = require('./repo-identity');

// True when gh's base repository for a cwd read is provably the origin, from `config` (the output of
// `git config --get-regexp '^remote\.'`, or null when git failed): gh takes a remote carrying a
// `gh-resolved` mark (`gh repo set-default`), else the highest-ranked remote by name (`upstream`, then
// `github`, then `origin`). So: no `gh-resolved` on a remote other than origin, and, when no remote
// carries one, no remote named upstream or github. A git failure is not provable.
function baseIsOrigin(config) {
  if (typeof config !== 'string') return false;
  const names = new Set();
  const resolved = new Set();
  for (const line of config.split(/\r?\n/)) {
    const m = /^remote\.(.+)\.([^.\s]+)$/.exec(line.split(' ', 1)[0]);
    if (!m) continue;
    names.add(m[1]);
    if (m[2] === 'gh-resolved') resolved.add(m[1]);
  }
  if ([...resolved].some((name) => name !== 'origin')) return false;
  return resolved.size > 0 || (!names.has('upstream') && !names.has('github'));
}

const REFUSED_CODE = 'GITHUB_READ_REFUSED';
// The spec's per-process total for scripted reads' slowed waits. It does not apply to typed reads, which the
// hook caps per command at MAX_HOOK_HOLD_MS (60 000 ms, gh-read-gate.js).
const WAIT_TOTAL_MS = 120000;

// Per-process state shared by every getter's get and getAsync: the total slowed wait so far, and
// whether a slowed answer's notice was already printed.
let waitTotalMs = 0;
let noticePrinted = false;
function _resetWaitTotal() {
  waitTotalMs = 0;
  noticePrinted = false;
}

// The wait a slowed answer gets: its delayMs, cut to what is left of the process's total.
// "One process waits at most 120 000 ms in total": an answer that would cross it waits the remainder.
function takeWait(delayMs) {
  const ms = Math.max(0, Math.min(delayMs, WAIT_TOTAL_MS - waitTotalMs));
  waitTotalMs += ms;
  return ms;
}

// The agent's result as what the read does next. NO_ANSWER, and any value that is not a valid answer
// (an injected agent's surprise), goes to GitHub and sends the report.
function decide(result) {
  if (result === NO_GATE) return { direct: true, report: false };
  if (!isAnswer(result)) return { direct: true, report: true };
  if (result.answer === 'hub') return { hub: result };
  if (result.answer === 'go_ahead') return { delayMs: result.delayMs, notice: result.notice };
  return { refuse: result };
}

function refusedError(answer) {
  return Object.assign(new Error(answer.text), {
    code: REFUSED_CODE, api: answer.api, percent: answer.percent, resetAt: answer.resetAt,
  });
}

const KIND = 'conditional';
const STATUS_LINE = /^HTTP\/\d+(?:\.\d+)? (\d{3})\b/;

// rate_limit is read fresh before a rate-limit sleep; graphql is a POST; a
// leading `-` would read as a flag. A `{branch}` placeholder expands per
// checkout, so two branches would share one key: the conditional GET stays
// correct (the server validates the sent ETag against the resource actually
// requested), but a source `hit` has no such validation and could serve another
// branch's body, and the shared entry would thrash between branches.
function isCacheablePath(apiPath) {
  const p = String(apiPath || '').replace(/^\/+/, '');
  if (!p || p.startsWith('-') || /\{branch\}/.test(p)) return false;
  const head = p.split(/[/?#]/)[0];
  return head !== 'rate_limit' && head !== 'graphql';
}

function isNotModified(stdout) {
  if (stdout === undefined || stdout === null) return false;
  const m = STATUS_LINE.exec(String(stdout));
  return Boolean(m) && m[1] === '304';
}

function notModifiedOut(err) {
  return err && isNotModified(err.stdout) ? String(err.stdout) : null;
}

function tolerateNotModified(run) {
  return (args) => {
    let result;
    try {
      result = run(args);
    } catch (err) {
      const out = notModifiedOut(err);
      if (out !== null) return out;
      throw err;
    }
    if (result && typeof result.then === 'function') {
      return result.then((v) => v, (err) => {
        const out = notModifiedOut(err);
        if (out !== null) return out;
        throw err;
      });
    }
    return result;
  };
}

function splitResponse(stdout) {
  const text = String(stdout === undefined || stdout === null ? '' : stdout);
  const crlf = text.indexOf('\r\n\r\n');
  const lf = text.indexOf('\n\n');
  let cut = -1;
  let sep = 0;
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    cut = crlf;
    sep = 4;
  } else if (lf !== -1) {
    cut = lf;
    sep = 2;
  }
  const head = cut === -1 ? text : text.slice(0, cut);
  const body = cut === -1 ? '' : text.slice(cut + sep);
  const lines = head.split(/\r?\n/);
  const m = STATUS_LINE.exec(lines[0] || '');
  const headers = new Map();
  for (const line of lines.slice(1)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const name = line.slice(0, i).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(i + 1).trim());
  }
  return { status: m ? Number(m[1]) : 0, headers, body };
}

// A non-304 error thrown under `-i` carries the status line and headers ahead of the body in its
// stdout; callers parse that stdout as the body (a 404's JSON), so hand them the body only, as
// without `-i`. Best effort: a non-string or preamble-less stdout is left as is, and the error is
// otherwise untouched (status, stderr, message).
function bodyOnlyError(err) {
  try {
    if (err && typeof err.stdout === 'string' && STATUS_LINE.test(err.stdout)) err.stdout = splitResponse(err.stdout).body;
  } catch { /* leave the error as thrown */ }
  return err;
}

function validEntry(entry) {
  return entry && typeof entry.etag === 'string' && entry.etag && typeof entry.body === 'string' ? entry : null;
}

// The REST base for a host: api.github.com for github.com, else the GHES API root.
function restBase(host) {
  return host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`;
}

function restUrl(key, expandedPath) {
  const [host] = key.split('/');
  return `${restBase(host)}/${expandedPath.replace(/^\/+/, '')}`;
}

function defaultSleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function defaultSleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function conditionalGetter({
  cwd, env, repo, dir, source = null, now = Date.now, agent, sleepSync = defaultSleepSync, sleep = defaultSleep, session,
  askTimeoutMs,
  stderr = (text) => process.stderr.write(text),
  readRemotes = remoteConfig,
} = {}) {
  // `agent: false` (or null) never asks; omitted, the machine's agent is asked through the default client.
  const gate = agent === undefined ? agentClient({ env: env || process.env }) : (agent || null);
  const sessionId = typeof session === 'string' ? session : ((env || process.env).CLAUDE_CODE_SESSION_ID || '');
  // cacheDir reads the home directory, which can throw (no HOME and no passwd entry): that is a cache-off read, as in
  // repo-identity.js's prepare, never a failed poll.
  let store = dir;
  if (dir === undefined) {
    try { store = cacheDir({ env: env || process.env }); } catch { store = null; }
  }
  const key = store ? repoKey({ cwd, repo, env: env || process.env }) : null;
  const enabled = Boolean(store && key);
  // Whether a cached-path read may ask the agent: an explicit `repo` always (the url and gh's call name the same
  // repository); a cwd read only when gh's base repository is provably the origin. Read once, and only when it matters.
  let askable = false;
  if (enabled && gate && !source) {
    if (repo) askable = true;
    else {
      try { askable = baseIsOrigin(readRemotes(cwd, env || process.env)); } catch { askable = false; }
    }
  }

  const plain = (apiPath) => !enabled || !isCacheablePath(apiPath);

  // The request, built once: the entry whose ETag is sent travels with it.
  function prepare(apiPath) {
    const [, owner, name] = key.split('/');
    const expanded = String(apiPath).replace(/\{owner\}/g, owner).replace(/\{repo\}/g, name);
    const cacheKey = `${key}::${expanded}`;
    const sent = validEntry(readEntry(store, KIND, cacheKey));
    const args = ['api', '-i', ...(sent ? ['-H', `If-None-Match: ${sent.etag}`] : []), apiPath];
    return { cacheKey, sent, args, url: restUrl(key, expanded) };
  }

  function settle(req, apiPath, stdout) {
    const res = splitResponse(stdout);
    if (res.status === 304 && req.sent) {
      // Refresh the served entry so pruning drops the least recently used entry, not the hottest one.
      touchEntry(store, KIND, req.cacheKey);
      return req.sent.body;
    }
    if (res.status >= 200 && res.status < 300) {
      const etag = res.headers.get('etag');
      if (etag) writeEntry(store, KIND, req.cacheKey, { etag, body: res.body, storedAt: now() });
      return res.body;
    }
    throw Object.assign(new Error(`gh api ${apiPath}: HTTP ${res.status || 'response unreadable'}`), { stdout, status: res.status });
  }

  function hitBody(answer) {
    return answer && answer.status === 'hit' && typeof answer.body === 'string' ? answer.body : null;
  }

  function askFor(req, fresh) {
    return buildAsk({ url: req.url, api: 'rest', origin: 'scripted', fresh: fresh === true, session: sessionId });
  }

  // A hub answer is the read's answer; a non-2xx one throws exactly the shape settle throws, with the
  // answer's body (GitHub's reply text) as stdout.
  function hubBody(answer, apiPath) {
    if (answer.status >= 200 && answer.status < 300) return answer.body;
    throw Object.assign(new Error(`gh api ${apiPath}: HTTP ${answer.status}`), { stdout: answer.body, status: answer.status });
  }

  // The wait for a go_ahead: the notice printed once per process, the delay cut to the process total.
  function slowedWait(next) {
    if (!noticePrinted && typeof next.notice === 'string' && next.notice) {
      noticePrinted = true;
      try { stderr(`${next.notice}\n`); } catch { /* a notice is best effort */ }
    }
    return takeWait(next.delayMs);
  }

  // A report must not delay or change the read: reportDetached returns at once, and a throw is dropped.
  function report(req) {
    try {
      gate.reportDetached({ url: req.url, api: 'rest', reason: 'agent_no_answer', session: sessionId });
    } catch { /* a report is best effort */ }
  }

  function detailOf(body, hub) {
    const field = (name) => (hub && hub[name] !== undefined ? hub[name] : null);
    return { body, from: hub ? 'hub' : 'github', commit: field('commit'), checkedAt: field('checkedAt'), changedAt: field('changedAt') };
  }

  // The sync read behind get and getDetailedSync: { body, from, commit, checkedAt, changedAt }.
  function readSync(apiPath, run, fresh) {
    if (plain(apiPath)) return detailOf(run(['api', apiPath]), null);
    const req = prepare(apiPath);
    let next = null;
    if (source) {
      try {
        const answer = source.get(req.url);
        if (answer && typeof answer.then === 'function') answer.then(null, () => {});
        else if (hitBody(answer) !== null) return detailOf(answer.body, null);
      } catch { /* fall through */ }
    } else if (askable) {
      let result;
      try {
        // The sync ask is bounded by the caller's time left (askTimeoutMs, a number or a function of it).
        const left = typeof askTimeoutMs === 'function' ? askTimeoutMs() : askTimeoutMs;
        result = typeof left === 'number' ? gate.askSync(askFor(req, fresh), { timeoutMs: left }) : gate.askSync(askFor(req, fresh));
      } catch { result = undefined; }
      next = decide(result);
      if (next.hub) return detailOf(hubBody(next.hub, apiPath), next.hub);
      if (next.refuse) throw refusedError(next.refuse);
      if (next.delayMs !== undefined) {
        const ms = slowedWait(next);
        if (ms > 0) sleepSync(ms);
      }
    }
    try {
      let stdout;
      try {
        stdout = tolerateNotModified(run)(req.args);
      } catch (err) {
        throw bodyOnlyError(err);
      }
      return detailOf(settle(req, apiPath, stdout), null);
    } finally {
      if (next && next.report) report(req);
    }
  }

  function get(apiPath, run, { fresh = false } = {}) {
    return readSync(apiPath, run, fresh).body;
  }

  function getDetailedSync(apiPath, run, { fresh = false } = {}) {
    return readSync(apiPath, run, fresh);
  }

  // The async read behind getAsync and getDetailed: resolves { body, from, commit, checkedAt, changedAt }.
  async function readDetailed(apiPath, run, fresh) {
    const req = prepare(apiPath);
    let next = null;
    if (source) {
      try {
        const body = hitBody(await source.get(req.url));
        if (body !== null) return detailOf(body, null);
      } catch { /* fall through */ }
    } else if (askable) {
      let result;
      try { result = await gate.ask(askFor(req, fresh)); } catch { result = undefined; }
      next = decide(result);
      if (next.hub) return detailOf(hubBody(next.hub, apiPath), next.hub);
      if (next.refuse) throw refusedError(next.refuse);
      if (next.delayMs !== undefined) {
        const ms = slowedWait(next);
        if (ms > 0) await sleep(ms);
      }
    }
    try {
      let stdout;
      try {
        stdout = await tolerateNotModified(run)(req.args);
      } catch (err) {
        throw bodyOnlyError(err);
      }
      return detailOf(settle(req, apiPath, stdout), null);
    } finally {
      if (next && next.report) report(req);
    }
  }

  async function getAsync(apiPath, run, { fresh = false } = {}) {
    if (plain(apiPath)) return run(['api', apiPath]);
    return (await readDetailed(apiPath, run, fresh)).body;
  }

  async function getDetailed(apiPath, run, { fresh = false } = {}) {
    if (plain(apiPath)) return detailOf(await run(['api', apiPath]), null);
    return readDetailed(apiPath, run, fresh);
  }

  return { enabled, get, getDetailedSync, getAsync, getDetailed };
}

module.exports = {
  REFUSED_CODE, WAIT_TOTAL_MS, isCacheablePath, isNotModified, tolerateNotModified, splitResponse, conditionalGetter, _resetWaitTotal,
  defaultSleepSync, restBase,
};
