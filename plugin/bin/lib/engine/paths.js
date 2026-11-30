'use strict';
// The engine's path matching and its two saved lists (#6384).
//  - A card glob is read by blast-radius.js's globToRegExp, the function v6's `merge-sensitive-paths` reading uses, so a
//    glob means the same in the project card and in policy. `**` spans segments, `*` does not.
//  - repositories.json: an array of `owner/name`, the repositories this engine works in. named-items.json: the items a
//    person named (`engine once`, or a hand-over request), each { repo, number, unchecked, taken }, worked in order.
//    An entry is taken when its item is claimed (or adopted) or refused; a wait or a queued item leaves it untaken.
// Both files are written atomically (files.js). A file that does not parse, or is not an array, throws a named error
// that names it: starting from empty would lose the list.
const path = require('node:path');
const files = require('./files');
const { globToRegExp } = require('../issues/blast-radius');

const asList = (globs) => (Array.isArray(globs) ? globs : [globs]);
const matchesAny = (p, globs) => asList(globs).some((g) => globToRegExp(g).test(p));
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

const readRepositories = (dir) => readList(reposFile(dir), 'ENGINE_REPOSITORIES_UNREADABLE').filter((s) => typeof s === 'string');

// -> true when the repository was new
function addRepository(dir, slug) {
  const list = readRepositories(dir);
  if (list.includes(slug)) return false;
  files.writeJsonAtomic(reposFile(dir), [...list, slug]);
  return true;
}

const readNamed = (dir) => readList(namedFile(dir), 'ENGINE_NAMED_UNREADABLE')
  .filter((e) => e && typeof e.repo === 'string' && Number.isInteger(e.number))
  .map((e) => ({ repo: e.repo, number: e.number, unchecked: e.unchecked === true, taken: e.taken === true }));

const saveNamed = (dir, list) => files.writeJsonAtomic(namedFile(dir), list);

// Named items from one hand-over request { repo, numbers, unchecked }.
const namedFromRequest = (req) => (req.numbers || []).map((number) => ({ repo: req.repo, number, unchecked: req.unchecked === true }));

// Deduplicates on repo and number; naming a taken entry again makes it untaken (and takes the new `unchecked`).
function addNamed(dir, entries) {
  const list = readNamed(dir);
  for (const e of entries) {
    const have = list.find((x) => x.repo === e.repo && x.number === e.number);
    if (have) { have.taken = false; have.unchecked = e.unchecked === true; } else list.push({ repo: e.repo, number: e.number, unchecked: e.unchecked === true, taken: false });
  }
  saveNamed(dir, list);
  return list;
}

// The first untaken entry, not marked.
function takeNext(dir) {
  const e = readNamed(dir).find((x) => !x.taken);
  return e ? { repo: e.repo, number: e.number, unchecked: e.unchecked } : null;
}

function markTaken(dir, { repo, number }) {
  const list = readNamed(dir);
  let changed = false;
  for (const e of list) if (e.repo === repo && e.number === number && !e.taken) { e.taken = true; changed = true; }
  if (changed) saveNamed(dir, list);
  return changed;
}

module.exports = {
  matchesAny, matching, conventionsFor, readRepositories, addRepository,
  readNamed, saveNamed, addNamed, namedFromRequest, takeNext, markTaken,
};
