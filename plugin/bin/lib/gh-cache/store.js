// plugin/bin/lib/gh-cache/store.js — the per-user, cross-process store behind
// gh read caching (#6658). One JSON file per entry under
// `{cacheDir}/{kind}/{sha256(key)}.json`, written atomically through
// json-store.writeJsonFile, owner-only (0700 directories, 0600 entries), so a
// reader never sees a torn file; a missing,
// unreadable or corrupt file reads as a miss (null). Each kind's directory is
// pruned to MAX_ENTRIES[kind] after a write, oldest mtime first.
//
// The store location follows repo-info-cache.js's storePath/storeBypassed
// precedent: CT_GH_CACHE_DIR set to an absolute path is the store; any other
// non-empty value (a relative path, `off`) switches the store off rather than
// writing into whatever directory the process runs in; unset or empty is
// ~/.claude-tweaks/gh-cache. tools/run-tests.js sets it to `off`, so a test run
// never touches the machine cache.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readJsonFile, writeJsonFile } = require('../json-store');
const { originUrl, gateOriginRepo, normalizeHost, injectedGhDeps, ghHostIn } = require('../repo-resolve');

const GH_CACHE_DIR_ENV = 'CT_GH_CACHE_DIR';
const MAX_ENTRIES = { conditional: 1000, identity: 200 };

function cacheDir({ env = process.env, homeDir = os.homedir } = {}) {
  const override = (env || {})[GH_CACHE_DIR_ENV];
  if (override) return path.isAbsolute(override) ? override : null;
  return path.join(homeDir(), '.claude-tweaks', 'gh-cache');
}

function entryPath(dir, kind, key) {
  return path.join(dir, kind, `${crypto.createHash('sha256').update(String(key)).digest('hex')}.json`);
}

// -> the stored object, or null (no dir, missing, corrupt, or not a plain object).
function readEntry(dir, kind, key) {
  if (!dir) return null;
  const value = readJsonFile(entryPath(dir, kind, key));
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

// Entries hold private repositories' API bodies, so the store is readable by its
// owner only: directories it creates are 0700 and every entry is 0600. As in
// repo-info-cache.js's writeOwnerOnly, `mode` applies only when the atomic write's
// temp file is created (a temp file a killed writer left under this pid keeps its
// own mode), so the mode is set again after the write.
const OWNER_ONLY = {
  mkdirSync: (d, o) => fs.mkdirSync(d, { ...o, mode: 0o700 }),
  writeFile: (p, content) => {
    fs.writeFileSync(p, content, { mode: 0o600 });
    fs.chmodSync(p, 0o600);
  },
};

// Best-effort: true when the entry was written, false on any failure. Never throws.
// `maxEntries` overrides MAX_ENTRIES[kind] and `stat` the pruning stat call (tests).
function writeEntry(dir, kind, key, value, { maxEntries = MAX_ENTRIES[kind], stat = fs.statSync } = {}) {
  if (!dir) return false;
  try {
    writeJsonFile(entryPath(dir, kind, key), value, OWNER_ONLY);
  } catch {
    return false;
  }
  if (Number.isInteger(maxEntries) && maxEntries > 0) prune(path.join(dir, kind), maxEntries, stat);
  return true;
}

// Sets an entry's mtime to now, so pruning ranks it as just used. Best effort:
// a missing entry or any failure is ignored. Never throws.
function touchEntry(dir, kind, key, { now = () => new Date() } = {}) {
  if (!dir) return;
  try {
    const t = now();
    fs.utimesSync(entryPath(dir, kind, key), t, t);
  } catch { /* gone or unwritable */ }
}

// Deletes the oldest-mtime entries beyond `max`: a readdir count first, so the
// steady state (at or under the limit) stats nothing. Only `*.json` files count: an
// atomic write's in-flight `*.json.tmp-{pid}` file belongs to another writer.
// A file another process removed first is skipped.
function prune(kindDir, max, stat) {
  let names;
  try {
    names = fs.readdirSync(kindDir).filter((n) => n.endsWith('.json'));
  } catch {
    return;
  }
  if (names.length <= max) return;
  const entries = [];
  for (const name of names) {
    const p = path.join(kindDir, name);
    try { entries.push({ p, mtime: stat(p).mtimeMs }); } catch { /* gone */ }
  }
  entries.sort((a, b) => a.mtime - b.mtime);
  for (const { p } of entries.slice(0, Math.max(0, entries.length - max))) {
    try { fs.unlinkSync(p); } catch { /* gone */ }
  }
}

// The repository a gh read addresses, as `host/owner/name` lower-cased, or null
// when it cannot be told. An explicit `repo` (`owner/name` or `host/owner/name`)
// decides; a bare `owner/name` takes an exported GH_HOST's host (ghHostIn), as gh
// sends it there, else github.com. Otherwise the cwd's origin through
// gateOriginRepo (which folds in GH_HOST); a refusal, a throw or no spec is null. A non-empty GH_REPO makes a
// cwd-keyed read null: gh addresses GH_REPO's repository there, not the origin.
// `homeDir` (optional function) is where gh's hosts.yml lookup falls through to for a non-github.com
// origin, for a caller running against an injected environment that must not read os.homedir().
function repoKey({ cwd, repo, env = process.env, homeDir } = {}) {
  if (repo) {
    const parts = String(repo).trim().split('/');
    if (parts.length < 2 || parts.length > 3 || parts.some((p) => !p)) return null;
    const [host, owner, name] = parts.length === 3 ? parts : [ghHostIn(env) || 'github.com', ...parts];
    return `${normalizeHost(host)}/${owner}/${name}`.toLowerCase();
  }
  const e = env || process.env;
  if (String(e.GH_REPO || '').trim()) return null;
  try {
    const { spec } = gateOriginRepo(originUrl(cwd, e), injectedGhDeps({ env: e, homeDir }));
    return spec ? `${spec.host}/${spec.owner}/${spec.repo}`.toLowerCase() : null;
  } catch {
    return null;
  }
}

module.exports = { GH_CACHE_DIR_ENV, MAX_ENTRIES, cacheDir, readEntry, writeEntry, touchEntry, repoKey };
