'use strict';
// `engine run` (#6393, Run the loop): the loop takes granted items by itself, one turn at a time. What the loop owns: which
// repositories it looks at (repositories.json), which open issues are candidates (small, ready, granted to build, single,
// unclaimed, on a card that says `engine: on`), their one global order (granted to merge first, oldest grant first), one pick
// per repository per cycle, a thirty-minute cooldown after a refusal or a fault, and the memory of which items already
// printed their wait. Everything about one item is left to `engine once`'s turn (run-item.js): admission with the issue body,
// the claim, the build, the merge and every event; a candidate here is only a name for that turn to try.
//  - readInstalledVersion: the claude-tweaks version the plugin cache holds for this checkout, so the loop can stop when it
//    is updated under it.
//  - listCandidates / orderCandidates: the queue, read from labels and grant times, never an issue body.
//  - makePicker: one cycle's choice over that queue, with the caller's cooldown and waited sets kept across cycles.
const claim = require('./claim');
const issues = require('./issues');
const paths = require('./paths');
const { collapse } = require('./files');
const { CARD_PATH } = require('./admit');
const { parseProjectCard, validateProjectCard } = require('./shapes');
const { LABELS, TIERS } = require('../issues/record-vocabulary');
const { readInstalledPlugins, selectEntry } = require('../installed-plugins');

const PLUGIN_KEY = 'claude-tweaks@claude-tweaks-marketplace';
const POLL_MS = 30 * 1000;
const COOLDOWN_MS = 30 * 60 * 1000;
const WATCHED_ENV = 'CLAUDE_TWEAKS_ENGINE_WATCHED';
const USAGE_RUN = 'usage: engine run';
const SMALL = `size:${TIERS[0]}`;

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

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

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

  const open = issues.listOpenIssues(github, repo, { labels: [LABELS.AUTO_BUILD] }).issues.filter((i) => i.parent === null && i.subIssues === 0
    && i.labels.includes(SMALL) && i.labels.includes(LABELS.READY) && i.labels.includes(LABELS.AUTO_BUILD) && !i.labels.includes(claim.IN_PROGRESS_LABEL));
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

// One cycle's picker over `items`. `cooldown` (Map<key, untilMs>) and `waited` (Set<key>) belong to the caller and outlive it.
// `ended` acts only on a key this picker handed out: held items reach the caller with `named: false` too.
function makePicker({ items, cooldown, waited, now }) {
  const usedRepos = new Set();
  const picked = new Set();
  let progress = false;
  return {
    pick(free) {
      const t = now().getTime();
      for (const item of items) {
        const key = keyOf(item);
        if (usedRepos.has(item.repo) || !free(key) || cooldown.get(key) > t) continue;
        usedRepos.add(item.repo);
        picked.add(key);
        return { repo: item.repo, number: item.number };
      }
      return null;
    },
    ended(item, result) {
      const key = keyOf(item);
      if (!picked.has(key)) return;
      if (result.end === 'refused' || result.end === 'faulted') cooldown.set(key, now().getTime() + COOLDOWN_MS);
      if (result.end === 'waiting') waited.add(key);
      else waited.delete(key);
      if (result.taken === true) progress = true;
    },
    quiet: (key) => waited.has(key),
    progressed: () => progress,
  };
}

module.exports = {
  PLUGIN_KEY, POLL_MS, COOLDOWN_MS, WATCHED_ENV, USAGE_RUN,
  readInstalledVersion, orderCandidates, listCandidates, makePicker,
};
