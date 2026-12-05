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
// (the sync path) cannot wait, so a promise from source.get reads as a miss
// there. No source is wired today. The `url` is derived from the repository
// key (the origin remote through gateOriginRepo, or the explicit `repo`), not
// from gh's own base-repo resolution (`gh repo set-default`, an `upstream`
// remote), so it can name another repository than the one gh would call. An
// explicit `repo` without a host keys on an exported GH_HOST's host, else
// github.com (store.js repoKey), which is where gh sends it.
'use strict';
const { cacheDir, readEntry, writeEntry, touchEntry, repoKey } = require('./store');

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

function restUrl(key, expandedPath) {
  const [host] = key.split('/');
  const base = host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`;
  return `${base}/${expandedPath.replace(/^\/+/, '')}`;
}

function conditionalGetter({ cwd, env, repo, dir, source = null, now = Date.now } = {}) {
  // cacheDir reads the home directory, which can throw (no HOME and no passwd entry): that is a cache-off read, as in
  // repo-identity.js's prepare, never a failed poll.
  let store = dir;
  if (dir === undefined) {
    try { store = cacheDir({ env: env || process.env }); } catch { store = null; }
  }
  const key = store ? repoKey({ cwd, repo, env: env || process.env }) : null;
  const enabled = Boolean(store && key);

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

  function get(apiPath, run) {
    if (plain(apiPath)) return run(['api', apiPath]);
    const req = prepare(apiPath);
    if (source) {
      try {
        const answer = source.get(req.url);
        if (answer && typeof answer.then === 'function') answer.then(null, () => {});
        else if (hitBody(answer) !== null) return answer.body;
      } catch { /* fall through */ }
    }
    let stdout;
    try {
      stdout = tolerateNotModified(run)(req.args);
    } catch (err) {
      throw bodyOnlyError(err);
    }
    return settle(req, apiPath, stdout);
  }

  async function getAsync(apiPath, run) {
    if (plain(apiPath)) return run(['api', apiPath]);
    const req = prepare(apiPath);
    if (source) {
      try {
        const body = hitBody(await source.get(req.url));
        if (body !== null) return body;
      } catch { /* fall through */ }
    }
    let stdout;
    try {
      stdout = await tolerateNotModified(run)(req.args);
    } catch (err) {
      throw bodyOnlyError(err);
    }
    return settle(req, apiPath, stdout);
  }

  return { enabled, get, getAsync };
}

module.exports = { isCacheablePath, isNotModified, tolerateNotModified, splitResponse, conditionalGetter };
