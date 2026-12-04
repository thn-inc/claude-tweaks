'use strict';
// The engine's path matching and its two saved lists (#6384).
//  - A card glob is read by blast-radius.js's globToRegExp, the function v6's `merge-sensitive-paths` reading uses, so a
//    glob means the same in the project card and in policy. `**` spans segments, `*` does not.
//  - repositories.json: an array of `owner/name`, the repositories this engine works in. named-items.json: the items a
//    person named (`engine once`, or a hand-over request), each { repo, number, taken }, worked in order,
//    with `host` beside them when it was typed in a checkout on another host than github.com.
//    An entry is taken when its item is claimed (or adopted) or refused; a wait or a queued item leaves it untaken.
// The caller passes paths as git names them; matchesAny puts each in comparison form (canonicalPath) before matching.
// Both files are written atomically (files.js). A file that does not parse, or is not an array, throws a named error
// that names it: starting from empty would lose the list.
const path = require('node:path');
const files = require('./files');
const { globToRegExp, canonicalPath } = require('../issues/blast-radius');

const asList = (globs) => (Array.isArray(globs) ? globs : [globs]);
// The path is put in comparison form first (blast-radius's canonicalPath: `./src/a.js`, `src/x/../a.js` and backslashes name the file git would).
const matchesAny = (p, globs) => { const c = canonicalPath(p); return asList(globs).some((g) => globToRegExp(g).test(c)); };
const matching = (paths, globs) => paths.filter((p) => matchesAny(p, globs));

// The conventions (card entries { paths, read }) with at least one path among `paths`, one entry per `read` document.
function conventionsFor(paths, conventions) {
  const out = [];
  for (const c of conventions || []) {
    const hit = matching(paths, c.paths);
    if (!hit.length) continue;
    const have = out.find((o) => o.read === c.read);
    if (have) { for (const p of hit) if (!have.paths.includes(p)) have.paths.push(p); } else out.push({ read: c.read, paths: hit });
  }
  return out;
}

function readList(file, code) {
  const text = files.readText(file);
  if (text === null) return [];
  let parsed;
  try { parsed = JSON.parse(text); } catch (err) {
    throw files.fileError(code, `${path.basename(file)} does not parse (${err.message}); fix or remove ${file}`);
  }
  if (!Array.isArray(parsed)) throw files.fileError(code, `${path.basename(file)} is not an array; fix or remove ${file}`);
  return parsed;
}

const reposFile = (dir) => path.join(dir, 'repositories.json');
const namedFile = (dir) => path.join(dir, 'named-items.json');

function readRepositories(dir) {
  const list = readList(reposFile(dir), 'ENGINE_REPOSITORIES_UNREADABLE');
  if (!list.every((s) => typeof s === 'string')) throw files.fileError('ENGINE_REPOSITORIES_UNREADABLE', `repositories.json holds an entry that is not owner/name; fix or remove ${reposFile(dir)}`);
  return list;
}

// -> true when the repository was new
function addRepository(dir, slug) {
  if (typeof slug !== 'string') throw files.fileError('ENGINE_REPOSITORIES_INVALID', `a repository needs an owner/name string, got ${JSON.stringify(slug)}`);
  const list = readRepositories(dir);
  if (list.includes(slug)) return false;
  files.writeJsonAtomic(reposFile(dir), [...list, slug]);
  return true;
}

const HUB = 'github.com';
// The optional `host` key: absent means github.com.
const hostKey = (e) => (typeof e.host === 'string' && e.host !== HUB ? { host: e.host } : {});
const validEntry = (e) => e !== null && typeof e === 'object' && typeof e.repo === 'string' && Number.isInteger(e.number);

function readNamed(dir) {
  const list = readList(namedFile(dir), 'ENGINE_NAMED_UNREADABLE');
  if (!list.every(validEntry)) throw files.fileError('ENGINE_NAMED_UNREADABLE', `named-items.json holds an entry without a repo and an item number; fix or remove ${namedFile(dir)}`);
  return list.map((e) => ({ repo: e.repo, number: e.number, taken: e.taken === true, ...hostKey(e) }));
}

const saveNamed = (dir, list) => files.writeJsonAtomic(namedFile(dir), list);

// Named items from one hand-over request { repo, numbers, host? }.
const namedFromRequest = (req) => (req.numbers || []).map((number) => ({ repo: req.repo, number, ...hostKey(req) }));

// Deduplicates on repo and number; naming an entry again makes it untaken and the last thing typed wins its host,
// taken or not. An entry of the wrong shape throws ENGINE_NAMED_INVALID before anything is written.
function addNamed(dir, entries) {
  for (const e of entries) {
    if (!validEntry(e)) throw files.fileError('ENGINE_NAMED_INVALID', `a named item needs a repo (owner/name) and an integer number, got ${JSON.stringify(e)}`);
  }
  const list = readNamed(dir);
  for (const e of entries) {
    const have = list.find((x) => x.repo === e.repo && x.number === e.number);
    if (have) {
      delete have.host;
      Object.assign(have, { taken: false, ...hostKey(e) });
    } else list.push({ repo: e.repo, number: e.number, taken: false, ...hostKey(e) });
  }
  saveNamed(dir, list);
  return list;
}

// The first untaken entry, not marked.
function takeNext(dir) {
  const e = readNamed(dir).find((x) => !x.taken);
  return e ? { repo: e.repo, number: e.number } : null;
}

function markTaken(dir, { repo, number }) {
  const list = readNamed(dir);
  let changed = false;
  for (const e of list) if (e.repo === repo && e.number === number && !e.taken) { e.taken = true; changed = true; }
  if (changed) saveNamed(dir, list);
  return changed;
}

// The hub credential's files in the engine's folder: the identity choice, and the token files cc-router's agent writes
// (github-tokens/<host>/<owner>/<name>.json) with its report beside them.
const identityFile = (dir) => path.join(dir, 'github-identity.json');
const tokensDir = (dir) => path.join(dir, 'github-tokens');
// The package store and the package manager's home the install step writes (#6478); engine-owned, never a project's.
const packageStore = (dir) => path.join(dir, 'packages', 'store');
const packageHome = (dir) => path.join(dir, 'packages', 'home');
const reportFile = (dir) => path.join(tokensDir(dir), 'report.json');

function tokenFile(dir, host, slug) {
  const parts = typeof slug === 'string' ? slug.split('/') : [];
  const bad = (s) => typeof s !== 'string' || s === '' || s === '.' || s === '..' || /[\\/]/.test(s);
  if (bad(host) || parts.length !== 2 || parts.some(bad)) {
    throw files.fileError('ENGINE_REPOSITORIES_INVALID', `no token file for host ${JSON.stringify(host)} and repository ${JSON.stringify(slug)}`);
  }
  return path.join(tokensDir(dir), host, parts[0], `${parts[1]}.json`);
}

module.exports = {
  identityFile, tokensDir, tokenFile, reportFile, packageStore, packageHome,
  matchesAny, matching, conventionsFor, readRepositories, addRepository,
  readNamed, saveNamed, addNamed, namedFromRequest, takeNext, markTaken,
};
