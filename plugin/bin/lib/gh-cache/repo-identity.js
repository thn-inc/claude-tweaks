// plugin/bin/lib/gh-cache/repo-identity.js — a repository's identity (#6658): one
// `gh repo view [slug] --json IDENTITY_FIELDS` per repository per machine per TTL,
// whatever field the caller needs, kept in store.js's `identity` kind.
//
// TTL: REPO_IDENTITY_TTL_MS, 24 h, measured from the stored fetch time (never
// the file mtime), so a hit never extends its own entry's life.
//
// Stale visibility (Review Focus 5): a repository renamed or made private while
// an entry is live reads as it was for up to the TTL. Callers that only compare
// slugs keep working (GitHub redirects a renamed slug). A caller for whom a stale
// value widens exposure passes a smaller `maxAgeMs`: walkthrough/exposure.js
// passes one hour (REPO_VISIBILITY_MAX_AGE_MS), so a repository made public keeps
// reading as private to the exposure check (the direction that links a store) for at
// most an hour. A stale `public` only withholds. `maxAgeMs: 0` always calls.
//
// Complete answers only: an answer is stored only when it carries a non-empty
// `nameWithOwner` and its `url` names the key's host (a GH_HOST can send an
// owner/name slug to another host). An explicit `repo` read is stored as is:
// `gh repo view <slug>` answers that slug's repository, or the one a rename
// redirects to. A cwd read asks gh's own base repository (`gh repo set-default`,
// an `upstream` remote), which can differ from the origin the key names, so it is
// stored only when its owner/name (ignoring case) is the key's.
//
// The cache never changes a cwd read's answer: each entry records the form that
// stored it, and a cwd read hits only a `form: 'cwd'` entry (one that proved gh's
// base repository is the origin) whose `remotes` fingerprint is the reading clone's;
// an explicit read hits either form and ignores the fingerprint. The fingerprint
// hashes what gh picks the base repository from: every remote's name and URL and
// any `gh-resolved` mark (`gh repo set-default`), read with one
// `git config --get-regexp '^remote\.'` and sorted. So another clone of the same
// origin with an `upstream` remote, or this clone after `gh repo set-default`,
// misses and asks gh. A git failure is no fingerprint: the cwd read is live and
// stores nothing. When the base repository is not the origin, a cwd read is always
// live. A partial answer is returned with nulls and not stored; a thrown `run`
// propagates unchanged and an unparseable answer throws, both storing nothing, so
// the next read retries.
//
// No cache (store off, or repoKey null: no origin, GH_REPO set without `repo`):
// exactly one `run` call per read, nothing stored. Cache I/O never throws: an
// unreadable or corrupt entry is a miss and a failed write is ignored.
//
// Every gh call goes through the caller's `run(args)` (gh-api-module-pattern's
// runner seam), invoked as `gh ${args.join(' ')}`. The module's own spawns are git
// reads for a cwd read's key and fingerprint, made only when the store is on.
'use strict';
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { cacheDir, readEntry, writeEntry, repoKey } = require('./store');
const { normalizeHost } = require('../repo-resolve');
const sharedPrimitives = require('../shared-primitives');

const KIND = 'identity';
const IDENTITY_FIELDS = 'nameWithOwner,owner,name,url,defaultBranchRef,isPrivate';
const REPO_IDENTITY_TTL_MS = 24 * 60 * 60 * 1000;

// A host-qualified slug is passed through unchanged: gh repo view accepts it.
function identityArgs(repo) {
  return ['repo', 'view', ...(repo ? [repo] : []), '--json', IDENTITY_FIELDS];
}

const str = (v) => (typeof v === 'string' ? v : null);

function toIdentity(parsed) {
  const nwo = str(parsed.nameWithOwner);
  return {
    nameWithOwner: nwo || null,
    owner: (parsed.owner && typeof parsed.owner === 'object' && str(parsed.owner.login)) || null,
    name: str(parsed.name),
    url: str(parsed.url),
    defaultBranch: (parsed.defaultBranchRef && typeof parsed.defaultBranchRef === 'object' && str(parsed.defaultBranchRef.name)) || null,
    isPrivate: parsed.isPrivate === undefined || parsed.isPrivate === null ? null : parsed.isPrivate === true,
  };
}

function parseAnswer(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(String(stdout));
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('gh repo view: unparseable answer');
  return parsed;
}

function urlHost(url) {
  try {
    return normalizeHost(new URL(url).hostname);
  } catch {
    return null;
  }
}

// True when `identity` is complete and may be stored under `key` (host/owner/name) for a read of
// `form`: the url's host is the key's, and for a cwd read the owner/name is the key's too.
function namesKey(identity, key, form) {
  if (!identity.nameWithOwner) return false;
  const [host, ...rest] = key.split('/');
  if (form === 'cwd' && identity.nameWithOwner.toLowerCase() !== rest.join('/')) return false;
  return identity.url === null || urlHost(identity.url) === host;
}

// The clone's remote configuration: the output of one `git config --get-regexp '^remote\.'` run in
// `cwd` with `env`, or null when git fails (no remote at all also exits non-zero).
function remoteConfig(cwd, env) {
  try {
    return String(execFileSync('git', ['config', '--get-regexp', '^remote\\.'], {
      cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: sharedPrimitives.GIT_TIMEOUT_MS, windowsHide: true,
    }));
  } catch {
    return null;
  }
}

// The clone's base-repository inputs (see the header): each remote's `url` and `gh-resolved`
// lines from remoteConfig, sorted, as a sha256 hex digest. `env` is the environment the git
// child runs in. -> the digest, or null when git fails.
function remotesFingerprint(cwd, env) {
  const out = remoteConfig(cwd, env);
  if (out === null) return null;
  const lines = out.split(/\r?\n/).filter((l) => {
    const key = l.split(' ', 1)[0];
    return key.endsWith('.url') || key.endsWith('.gh-resolved');
  });
  return crypto.createHash('sha256').update(lines.sort().join('\n')).digest('hex');
}

// `homeDir` (optional function): the home a caller running against an injected environment reads
// the cache directory and gh's hosts.yml under; a throwing one turns the cache off.
function prepare({ cwd, repo, env, dir, homeDir }) {
  const e = env || process.env;
  let store = dir;
  if (store === undefined) {
    try {
      store = cacheDir({ env: e, ...(typeof homeDir === 'function' ? { homeDir } : {}) });
    } catch {
      store = null;
    }
  }
  const key = store ? repoKey({ cwd, repo, env: e, homeDir }) : null;
  const form = repo ? 'explicit' : 'cwd';
  const remotes = key && form === 'cwd' ? remotesFingerprint(cwd, e) : null;
  return { store, key: key || null, form, remotes, args: identityArgs(repo) };
}

// The cached identity when its entry is complete and younger than maxAgeMs; null otherwise.
function fresh(req, now, maxAgeMs) {
  if (!req.key) return null;
  let entry;
  try {
    entry = readEntry(req.store, KIND, req.key);
  } catch {
    return null;
  }
  const id = entry && entry.identity;
  if (!id || typeof id !== 'object' || !Number.isFinite(entry.fetchedAt)) return null;
  if (req.form === 'cwd' && (entry.form !== 'cwd' || !req.remotes || entry.remotes !== req.remotes)) return null;
  if (typeof id.nameWithOwner !== 'string' || !id.nameWithOwner) return null;
  const age = now() - entry.fetchedAt;
  if (!(age >= 0 && age < maxAgeMs)) return null;
  return toIdentity({ ...id, owner: { login: id.owner }, defaultBranchRef: { name: id.defaultBranch } });
}

function settle(req, stdout, now) {
  const identity = toIdentity(parseAnswer(stdout));
  if (req.key && namesKey(identity, req.key, req.form) && (req.form !== 'cwd' || req.remotes)) {
    try {
      writeEntry(req.store, KIND, req.key, { fetchedAt: now(), form: req.form, ...(req.form === 'cwd' ? { remotes: req.remotes } : {}), identity });
    } catch { /* best effort */ }
  }
  return identity;
}

function readRepoIdentity({ run, cwd, repo = null, env = process.env, dir, homeDir, now = Date.now, maxAgeMs = REPO_IDENTITY_TTL_MS }) {
  const req = prepare({ cwd, repo, env, dir, homeDir });
  return fresh(req, now, maxAgeMs) || settle(req, run(req.args), now);
}

async function readRepoIdentityAsync({ run, cwd, repo = null, env = process.env, dir, homeDir, now = Date.now, maxAgeMs = REPO_IDENTITY_TTL_MS }) {
  const req = prepare({ cwd, repo, env, dir, homeDir });
  return fresh(req, now, maxAgeMs) || settle(req, await run(req.args), now);
}

module.exports = { IDENTITY_FIELDS, REPO_IDENTITY_TTL_MS, identityArgs, remoteConfig, remotesFingerprint, readRepoIdentity, readRepoIdentityAsync };
