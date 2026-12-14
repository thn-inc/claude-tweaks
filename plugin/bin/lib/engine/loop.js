'use strict';
// `engine run` (#6393, Run the loop): the loop takes granted items by itself, one turn at a time. What the loop owns: which
// repositories it looks at (repositories.json), which open issues are candidates (small, ready, granted to build, single,
// unclaimed, on a card that says `engine: on`), their one global order (granted to merge first, oldest grant first), one pick
// per repository per cycle, a cooldown after a refusal or a fault (thirty minutes, doubled for each refusal in a row, up to a
// day; for an item it holds, after a wait or a fault it would meet again next cycle), and the memory of which items already
// printed their wait. Everything about one item is left to `engine once`'s turn (run-item.js): admission with the issue body,
// the claim, the build, the merge and every event; a candidate here is only a name for that turn to try.
//  - readInstalledVersion: the claude-tweaks version the plugin cache holds for this checkout, so the loop can stop when it
//    is updated under it.
//  - listCandidates / orderCandidates: the queue, read from labels and the counted state of the grants (admin-labels.js), never an issue body.
//  - makePicker: one cycle's choice over that queue, with the caller's cooldown and waited sets kept across cycles.
//  - makeRepoGate: whether the loop may take an item in a repository at all (#6455, loopMayTake), asked by the picker and by
//    engine.js's nextItem for an item the loop holds.
//  - makeTokenGate: with the hub chosen (#6457), the repositories with no usable token file, left out of a pass; on either
//    identity, a repository whose token GitHub refused on the backlog read, left out until the hub's token file holds another
//    token (on the keychain, until the engine is started again).
//  - the order look (#7027): once an hour per repository the loop may take, order-close.js's lookRepo closes each order whose parts are all merged.
//  - listPass: one pass's list, the token gate first.
//  - loginWaitOf (#6668, loop-setup.js): the open setup wait of a worker that could not log in, in a repository the loop may take this cycle,
//    for an item whose folder holds a readable checkpoint; while one stands the picker admits nothing new, and the item it names
//    is handed a turn again on the next cycle, then backing off (doubling, at most every thirty minutes) while the login still
//    fails. A named hand-over (`engine once #N`, an answer) is not gated: it is an explicit human request.
//  - runLoop: the verb. It holds the lock for its whole life and runs `engine once`'s turn (engine.js's engineMain, handed in:
//    this module never requires engine.js) once a cycle, with a picker, a halt and no named items of its own. At its start it
//    tries once whether a test command can read the engine's token (check.js's tokenReadDenied, #6458): unless that read is
//    denied, it writes one setup wait and takes nothing, idle until a signal or a new plugin version.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const os = require('node:os');
const claim = require('./claim');
const events = require('./events');
const identity = require('./identity');
const issues = require('./issues');
const paths = require('./paths');
const pulls = require('./pulls');
const lock = require('./lock');
const { accountsOf } = require('./account-pick');
const pause = require('./pause');
const checkpoint = require('./checkpoint');
const liveness = require('./liveness');
const { collapse, hhmm, msOf, engineVersion } = files;
const settings = require('./settings');
const orderClose = require('./order-close');
const settingPr = require('./setting-pr');
const { CARD_PATH } = require('./admit');
const { parseProjectCard, validateProjectCard, parseEventLines, loadProcess } = require('./shapes');
const door = require('./door');
const { loadRelease } = require('./release');
const { isPart } = require('./order');
const baseState = require('./base-state');
const { LABELS, PRIORITIES, TIERS } = require('../issues/record-vocabulary');
const { SMALL } = require('./small-route');
const { grantStates, grantVerdict } = require('./admin-labels');
const oldCheck = require('./old-check');
const report = require('./report');
const check = require('./check');
const fixRun = require('./fix-run');
const word = require('./word');
const { readInstalledPlugins, selectEntry } = require('../installed-plugins');
const { canonicalRealpath } = require('../path-guard');
const { pathScrubber } = require('./item-state');
const { resolveValue } = require('../policy-schema');
const {
  ADMIN_SCOPE_PREFIX, UNREADABLE_SCOPE_PREFIX, CREDENTIAL_SCOPE_PREFIX, TOKEN_READ_SCOPE, TOKEN_READ_WAIT_TEXT, UNREADABLE_WAIT_MS, SETUP_REMEDIES, adminWaitText, unreadableWaitText,
  loginWaitOf,
} = require('./loop-setup');

const PLUGIN_KEY = 'claude-tweaks@claude-tweaks-marketplace';
const POLL_MS = 30 * 1000;
const COOLDOWN_MS = 30 * 60 * 1000;
// A key refused (or faulted) again waits twice as long as the last time, up to a day: its line is not said every thirty minutes.
const COOLDOWN_MAX_MS = 24 * 60 * 60 * 1000;
const WATCHED_ENV = 'CLAUDE_TWEAKS_ENGINE_WATCHED';
const USAGE_RUN = 'usage: engine run';
// The backlog scan's own cap, the policy key's default: the loop reads no repository's policy file to list its queue.
const FETCH_LIMIT = resolveValue('backlog-fetch-limit', undefined);
const HUB = 'github.com';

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

function byText(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

// The six labels a ready issue's place depends on, each read as its counted state (admin-labels.grantStates), never off the label
// list; the priority names are the record vocabulary's. A set-aside or priority label no admin ever changed reads as off.
const PRIORITY_LABELS = PRIORITIES.map((p) => `priority:${p}`);
const SIX = [LABELS.AUTO_BUILD, LABELS.AUTO_MERGE, LABELS.SET_ASIDE, ...PRIORITY_LABELS];
const UNSEEN_OFF = [LABELS.SET_ASIDE, ...PRIORITY_LABELS];
const LARGER = TIERS.slice(1).map((t) => `size:${t}`);
const MEDIUM = `size:${TIERS[1]}`; // the size the door may give to the engine behind the setting line, with a met medium stamp
const RANK = { high: 0, medium: 1, low: 2 };

// A new array: every item of a higher priority before a lower one when its repository has the switch on (`priorityFirst(repo)`;
// `priorityOf(item)` -> 'high' | 'medium' | 'low' | null, null reading as medium); within a rank, every merge grant before every
// build-only grant, the oldest grant first (ISO text compares as time), an unknown grant time last; ties by issue number, then
// repository. An item of a repository with the switch off sorts at rank medium. That keeps one total order, and only which
// repository goes first in a cycle can differ, because `makePicker` hands out at most one item per repository per cycle (its
// `usedRepos`): the items of one repository still come in that repository's own order. The one place the order is decided.
function orderCandidates(list, { priorityFirst = () => false, priorityOf = () => null } = {}) {
  const rankOf = (item) => (priorityFirst(item.repo) ? RANK[priorityOf(item)] ?? RANK.medium : RANK.medium);
  return [...list].sort((a, b) => {
    const rank = rankOf(a) - rankOf(b);
    if (rank !== 0) return rank;
    if (a.merge !== b.merge) return a.merge ? -1 : 1;
    if (a.grantedAt !== b.grantedAt) {
      if (a.grantedAt === null) return 1;
      if (b.grantedAt === null) return -1;
      return byText(a.grantedAt, b.grantedAt);
    }
    return a.number - b.number || byText(a.repo, b.repo);
  });
}

// A label state's change as a `line` entry's counted item, and an uncounted change as its notCounted item.
const countedOf = (label, s) => ({ label, on: s.on, at: s.at, by: s.by });
const notCountedOf = (label, c) => ({ label, on: c.event === 'labeled', at: c.at, by: c.by });
const byLabelThenAt = (a, b) => byText(a.label, b.label) || byText(a.at, b.at);

// One asked issue's entry for the `line` event (the spec's entry table): `states` is its six counted states by label.
function entryOf(issue, states) {
  const build = states.get(LABELS.AUTO_BUILD);
  const merge = states.get(LABELS.AUTO_MERGE);
  const counted = SIX.filter((l) => states.get(l).at !== null).map((l) => countedOf(l, states.get(l))).sort(byLabelThenAt);
  const notCounted = SIX.flatMap((l) => states.get(l).notCounted.map((c) => notCountedOf(l, c))).sort(byLabelThenAt);
  return {
    number: issue.number,
    title: issue.title,
    priority: PRIORITIES.find((p) => states.get(`priority:${p}`).on) || null,
    merge: merge.on,
    grantedAt: merge.on ? merge.at : (build.on ? build.at : null),
    counted,
    ...(notCounted.length ? { notCounted } : {}),
  };
}

// One repository's candidates, or the note that says why it gives none this time. The open `ready` issues are listed (one label
// filter, FETCH_LIMIT of them); the single ones (no parent, no sub-issues, not the Engine settings issue) are partitioned: the
// `size:medium` and `size:high` ones are only counted (`larger`), the `size:low` ones are asked about, those that carry the
// claim label only when `checkpointOf(repo#N)` finds this engine's checkpoint for them. Behind `engine-takes-wider` the `size:low`
// and `size:medium` singles are handed to the door (engineParts) in place of that: a held one is asked with no door read, an unheld one when the door gives it to the engine. The state of the six labels (`SIX`) on each
// asked issue is read by admin-labels.grantStates (a set-aside or priority label no admin changed reads as off, `unseenAsOff`).
// An asked issue with any of its six states null (a failed batch, an unreadable permission, a grant label unseen in a full window)
// is `unread` and in no list. Else: set-aside counted on -> `setAside`, granted or not; else a claimed one is dropped; else
// `auto:build` counted on -> a candidate (and an item: `auto:merge` counted on puts it in the merge lane, off in the build
// lane; `grantedAt` is that lane's label's counted put-on time), off -> `waiting`. `permissions` (login -> permission) is the
// pass's cache. Behind `engine-takes-wider` a part of an order, and a small or medium single, that the door gives to the engine is asked and listed like a small single (engineParts).
// -> { note } | { items, unread, quiet, facts }: `unread` lists the numbers whose state could not be read, so the pass can say so; `facts`
// = { candidates, waiting, setAside, larger, capped, unread }, the entries the `line` event is made from (entryOf; a `setAside`
// entry of an issue this engine holds carries `taken`, the station of its checkpoint's last step), in issue-number order. `quiet`: the unread
// numbers this engine holds a checkpoint for, labelled or not (in work, so the pass does not say it is not taking them); they stay in `unread`.
function candidatesOf(github, repo, { permissions = new Map(), checkpointOf = () => null, doorWho = null } = {}) {
  const found = github.fileAtMain(repo, CARD_PATH);
  if (found === null) return { note: `${repo}: there is no project card at ${CARD_PATH} on the default branch; the engine takes nothing here` };
  let card;
  try { card = parseProjectCard(found.text); } catch (err) {
    return { note: `${repo}: the project card does not parse (${collapse(err.message, 200)}); the engine takes nothing here` };
  }
  const verdict = validateProjectCard(card);
  if (!verdict.ok) return { note: `${repo}: the project card is not valid (${verdict.errors.map((e) => collapse(e, 120)).join('; ')}); the engine takes nothing here` };
  if (card.engine !== 'on') return { note: `switched off in ${repo}: nothing new is taken` };

  const { more, issues: listed } = issues.listOpenIssues(github, repo, { labels: [LABELS.READY], limit: FETCH_LIMIT });
  const single = listed.filter((i) => !i.labels.includes(LABELS.ENGINE_SETTINGS) && i.parent === null && i.subIssues === 0);
  const claimed = (i) => i.labels.includes(claim.IN_PROGRESS_LABEL);
  const held = (i) => checkpointOf(`${repo}#${i.number}`);
  const unread = [];
  const quiet = [];
  // behind the setting line a part of an order (a parent, no sub-issues) is the door's to decide; one it gives to the engine is asked like a small single
  const parts = listed.filter((i) => !i.labels.includes(LABELS.ENGINE_SETTINGS) && isPart(i) && (!claimed(i) || held(i)));
  const sized = single.filter((i) => (i.labels.includes(SMALL) || i.labels.includes(MEDIUM)) && (!claimed(i) || held(i)));
  const taken = engineParts({ github, repo, parts, singles: sized, permissions, doorWho, held, unread, quiet });
  // asked: the grant-state path's issues. The size:low singles always (the door only decides which of them are candidates); behind the
  // line also the taken parts and medium singles; with the line absent (or its setting unread) also the held size:medium singles
  const lows = single.filter((i) => i.labels.includes(SMALL) && (!claimed(i) || held(i)));
  const takenSet = new Set(taken || []);
  const asked = [...new Set([...lows, ...(taken === null ? sized.filter(held) : taken)])].sort((a, b) => a.number - b.number);
  // a size:medium or size:high single no grant-state path asks about is only counted
  const larger = single.filter((i) => LARGER.some((l) => i.labels.includes(l)) && !asked.includes(i)).length;
  const states = asked.length
    ? grantStates({ github, slug: repo, numbers: asked.map((i) => i.number), labels: SIX, permissions, unseenAsOff: UNSEEN_OFF })
    : new Map();
  const items = [];
  const facts = { candidates: [], waiting: [], setAside: [], larger, capped: more, unread };
  for (const i of asked) {
    const s = states.get(i.number);
    if (SIX.some((l) => s.get(l) === null)) { if (!unread.includes(i.number)) { unread.push(i.number); if (held(i)) quiet.push(i.number); } continue; }
    const entry = entryOf(i, s);
    if (s.get(LABELS.SET_ASIDE).on) {
      const cp = held(i);
      facts.setAside.push(cp && cp.last ? { ...entry, taken: cp.last.station } : entry);
      continue;
    }
    if (claimed(i)) continue;
    if (grantVerdict(s.get(LABELS.AUTO_BUILD), s.get(LABELS.AUTO_MERGE)) !== 'granted') { if (!unread.includes(i.number)) facts.waiting.push(entry); continue; } // a door-unread single is unread, not waiting
    if (taken !== null && !takenSet.has(i)) continue; // behind the line only what the door took is a candidate
    facts.candidates.push(entry);
    items.push({ repo, number: i.number, merge: entry.merge, grantedAt: entry.grantedAt });
  }
  unread.sort((a, b) => a - b);
  quiet.sort((a, b) => a - b);
  return { items, unread, quiet, facts };
}

// The parts of an order and the `size:low` and `size:medium` singles the door gives to the engine, behind the setting line `engine-takes-wider` (#7026): the setting is read
// once (the policy it parsed is handed to every door read), and only when the repository has a part or a single to decide, so with none, or the line absent, the pass makes no door read.
// A single this engine holds is taken with no door read (the door decided it when it was taken). -> the taken issues, or null when the line is not on (absent, off, or its setting unread: the singles then take today's grant-state path).
// A part or single whose verdict is the session's, a wait or outside is in no list. A part the door could not read (a GithubError, or the
// repository's setup, DoorSetupError) goes to `unread` (and `quiet` when this engine holds it); a NoCredentialError is the token gate's.
// A policy file that cannot be read is not "the line is absent": every part goes to `unread` likewise.
// One pass reads each blocker's merged state once (`memo`) and the card and convention documents once (door.cachedFiles); the next
// pass calls this again and reads them afresh.
// `doorWho()` -> { host, machine, now, process, release }: the claim reader's names, the clock, the process data and the caller's release (each read here, once, when absent).
function engineParts({ github: client, repo, parts, singles, permissions, doorWho, held, unread, quiet }) {
  if (parts.length === 0 && singles.length === 0) return null;
  const github = door.cachedFiles(client);
  const notRead = (i) => { unread.push(i.number); if (held(i)) quiet.push(i.number); };
  const read = door.readSetting(github, repo);
  if (read.settingUnread) { parts.forEach(notRead); return null; }
  if (!read.setting.wider) return null;
  const who = doorWho ? doorWho() : { host: os.hostname(), machine: null, now: () => new Date() };
  const release = who.release || loadRelease({ process: who.process || loadProcess() });
  const proc = release.process;
  const memo = new Map();
  const taken = singles.filter(held);
  for (const i of [...parts, ...singles.filter((s) => !held(s))]) {
    try {
      const facts = door.readDoorFacts({ github, slug: repo, number: i.number, permissions, host: who.host, machine: who.machine, now: who.now, process: proc, release, policy: read.flat, memo });
      if (door.verdict(facts, release).verdict === 'engine') taken.push(i);
    } catch (err) {
      if (!err || (err.name !== 'GithubError' && err.name !== 'DoorSetupError')) throw err;
      notRead(i);
    }
  }
  return taken;
}

// The line for a repository whose issues' grant states could not be read, up to ten numbers named.
const UNREAD_SHOWN = 10;
function unreadLine(repo, numbers) {
  const named = numbers.slice(0, UNREAD_SHOWN).map((n) => `#${n}`).join(', ');
  const more = numbers.length > UNREAD_SHOWN ? ` and ${numbers.length - UNREAD_SHOWN} more` : '';
  const verb = numbers.length === 1 ? 'it is' : 'they are';
  return `${repo}: could not read who granted ${named}${more}; ${verb} not taken this pass`;
}

// -> { items, notes, unread, repos, lines, settingsNumbers }: the candidates of every repository in one order, a Map<repo, line> of the repositories skipped
// this time, a Map<repo, line> of the repositories where some issue's grant state could not be read (those issues are not listed;
// the repository's others are), and the repositories.json list read. `lines`: Map<repo, { priorityFirst, note } | { priorityFirst, facts }>,
// one flat value per repository whose card or backlog was read (a card note included, with `priorityFirst: null`: its settings are not read; `facts` is candidatesOf's), absent for a failed read,
// a credential refusal and a repository in `skip`; `priorityFirst` is `settingsOf(repo)`, asked only for a repository with no note (a failure of it reads as off, never as a backlog note),
// and null when it was not asked: a card note, or a repository the loop's gate refuses this pass (`settingsOf` answers null), and
// the order switch of that repository's items (orderCandidates). `checkpointOf(item)`: this engine's checkpoint of "owner/repo#N" or null
// (candidatesOf). `settingsNumbers`: Map<repo, number[]>, the caller's, which `settingsOf` fills; handed back as it is.
// One repository's failure is its note; the others go on. A damaged
// repositories.json throws. `permissions`: Map<repo, Map<login, permission>>, the pass's permission reads (candidatesOf). A repository in `skip` (the token
// gate's, makeTokenGate) is not read: it gives no candidate and no note. `repos`: the list as the token gate read it this pass,
// so a repository added in between is not read before the gate has asked about it; absent, repositories.json is read here.
// `credential(repo, err)`: asked for a NoCredentialError from the read; true means it wrote the repository's credential wait
// (the token gate's refused), and the repository gets no note.
function listCandidates({ github, dir, permissions = new Map(), skip = new Set(), repos = paths.readRepositories(dir), credential = () => false, settingsOf = () => false, checkpointOf = () => null, settingsNumbers = new Map(), doorWho = null }) {
  const all = [];
  const notes = new Map();
  const unread = new Map();
  const lines = new Map();
  const priorities = new Map(); // repo#N -> the item's priority
  for (const repo of repos) {
    if (skip.has(repo)) continue;
    let r;
    let priorityFirst = null; // null: the settings were not read this pass
    let read = true;
    if (!permissions.has(repo)) permissions.set(repo, new Map());
    // by name, as run-item.js's failure tells it: a module loaded twice still matches
    const refused = (err) => err && err.name === 'NoCredentialError' && credential(repo, err);
    try {
      r = candidatesOf(github, repo, { permissions: permissions.get(repo), checkpointOf, doorWho });
    } catch (err) {
      if (refused(err)) continue;
      read = false;
      r = { note: `${repo}: its backlog could not be read (${collapse(err && err.message, 200)}); nothing is taken there this time` };
    }
    // a repository with a note costs no settings read; one whose settings cannot be read has the switch off, its backlog kept
    if (!r.note) {
      try {
        const s = settingsOf(repo);
        priorityFirst = s === null ? null : s === true; // null: the loop may not take this repository this pass, so its settings were not asked
      } catch (err) {
        if (refused(err)) continue;
        // a failed read is a GithubError or a NoCredentialError that is no token refusal (keychain unreadable, hub without a token); a bug is not
        if (!(err instanceof claim.GithubError) && !(err && err.name === 'NoCredentialError')) throw err;
        priorityFirst = false;
      }
    }
    if (r.note) {
      notes.set(repo, r.note);
      if (read) lines.set(repo, { priorityFirst: null, note: r.note });
    } else {
      all.push(...r.items);
      for (const c of r.facts.candidates) priorities.set(`${repo}#${c.number}`, c.priority);
      lines.set(repo, { priorityFirst, facts: r.facts });
      const said = r.unread.filter((n) => !r.quiet.includes(n));
      if (said.length) unread.set(repo, unreadLine(repo, said));
    }
  }
  const ordered = orderCandidates(all, {
    priorityFirst: (repo) => lines.has(repo) && lines.get(repo).priorityFirst === true,
    priorityOf: (item) => priorities.get(keyOf(item)) || null,
  });
  return { items: ordered, notes, unread, repos, lines, settingsNumbers };
}

// One pass's list -> { skip, list }: the token gate first (the repositories with no usable token, left out), then the
// candidates of the others. repositories.json is read once, here, and listCandidates lists the same list; one that cannot be
// read leaves nothing out, and listCandidates reads it again and says so as its note. A backlog read whose token GitHub
// refused is the token gate's credential wait (tokenGate.refused), and its repository is left out of the rest of the pass.
// `may(repo)`: the loop's gate for a repository this pass; one it refuses gets no settings read (`priorityFirst` null in its line).
// The Engine settings issues of a repository are listed once, when its list is read: the numbers stay in `list.settingsNumbers`
// for the settings upkeep, and readSettings reads the priority-first switch from them. A failed settings list leaves the
// repository out of the map, and readSettings and the upkeep then list it themselves.
function listPass({ github, dir, tokenGate, may = () => true, doorWho = null }) {
  const permissions = new Map(); // one cache per pass: a login's permission in a repository is read once
  const settingsNumbers = new Map();
  const settingsReads = new Map(); // repo -> readSettings' result, for the upkeep: the comments are read and judged once a pass
  let listed = null;
  try { listed = paths.readRepositories(dir); } catch { /* listCandidates' note */ }
  const skip = listed ? tokenGate.pass(listed) : new Set();
  const credential = (repo, err) => {
    if (!tokenGate.refused(repo, err)) return false;
    skip.add(repo);
    return true;
  };
  const settingsOf = (repo) => {
    if (!may(repo)) return null; // the upkeep skips it too: no Engine settings list call here either
    try { settingsNumbers.set(repo, settings.settingsIssues(github, repo)); } catch (err) {
      if (!(err instanceof claim.GithubError)) throw err; // a NoCredentialError is the token gate's
    }
    const s = settings.readSettings(github, repo, { numbers: settingsNumbers.get(repo) });
    settingsReads.set(repo, s);
    return s.ok && s.values['priority-first'] === true;
  };
  // one read of the checkpoints per pass, found by their item key
  const held = new Map(checkpoint.readItems(dir).map((cp) => [cp.item, cp]));
  const checkpointOf = (item) => held.get(item) || null;
  let list;
  try { list = listCandidates({ github, dir, permissions, skip, credential, settingsOf, checkpointOf, settingsNumbers, doorWho, ...(listed ? { repos: listed } : {}) }); } catch (err) {
    // with the list in hand nothing reads it again: the throw is a wait write that failed, which ends `engine run`
    if (listed) throw err;
    list = { items: [], notes: new Map([['', `the engine's repositories.json could not be read (${collapse(err.message, 200)}); no new item is taken`]]), unread: new Map(), lines: new Map(), settingsNumbers: new Map() };
  }
  list.settingsReads = settingsReads;
  return { skip, list };
}

// ---- the `line` event (#6816): each repository's line, written when it changes ----

// An entry's keys in the entry table's order, the title cut to 100 characters; the counted and uncounted changes by label,
// then time. A key the entry lacks (notCounted, taken) stays out.
const CHANGE_KEYS = ['label', 'on', 'at', 'by'];
const onlyKeys = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const changesOf = (list) => [...list].sort(byLabelThenAt).map((c) => onlyKeys(c, CHANGE_KEYS));
const ENTRY_KEYS = ['number', 'title', 'priority', 'merge', 'grantedAt', 'counted', 'notCounted', 'taken'];
function entryText(e) {
  const out = onlyKeys(e, ENTRY_KEYS);
  if (out.title !== undefined) out.title = collapse(out.title, 100);
  if (out.counted !== undefined) out.counted = changesOf(out.counted);
  if (e.notCounted && e.notCounted.length) out.notCounted = changesOf(e.notCounted);
  else delete out.notCounted;
  return out;
}
const byNumber = (a, b) => a.number - b.number;

// One repository's `list.lines` value -> its `line` event: the picker's walk of its candidates (orderCandidates over the
// repository's own entries), what waits, what is set aside, the larger count, the grant-order comparison, the cap and the
// unread numbers. A note value (a card that gives none: its settings were not read, `priorityFirst` null) has empty lists
// and the order `noteOrderBy` names, the last one written for this repository, so a note never flips the report's order.
// A facts value with `priorityFirst` null (a repository the gate refused: its settings were not read) keeps that last order too, lists and all.
function lineEventOf(repo, v, { scrub = (s) => s, noteOrderBy = 'grant' } = {}) {
  const base = { kind: 'line', repo, item: null };
  if (v.facts === undefined) return { ...base, orderBy: noteOrderBy, note: collapse(scrub(v.note), 300), line: [], waiting: [], setAside: [], larger: 0 };
  const f = v.facts;
  const orderBy = v.priorityFirst === null ? noteOrderBy : v.priorityFirst ? 'priority' : 'grant';
  const entries = f.candidates.map((e) => ({ ...entryText(e), repo }));
  const walk = (priorityFirst) => orderCandidates(entries, { priorityFirst: () => priorityFirst, priorityOf: (e) => e.priority });
  const line = walk(orderBy === 'priority').map(({ repo: _repo, ...e }) => e);
  const event = {
    ...base, orderBy, line, waiting: f.waiting.map(entryText).sort(byNumber), setAside: f.setAside.map(entryText).sort(byNumber), larger: f.larger,
  };
  if (orderBy === 'grant') {
    event.wouldBe = walk(true).map((e) => e.number);
    event.moved = event.wouldBe.filter((n, i) => n !== line[i].number).length;
  }
  if (f.capped) event.capped = true;
  if (f.unread.length) event.unread = [...f.unread].sort((a, b) => a - b);
  return event;
}

// repository -> the `orderBy` of the newest `line` event in the engine folder's events.jsonl; nothing when it cannot be read.
function lineOrdersOf(dir) {
  const orders = new Map();
  try {
    for (const r of parseEventLines(files.readText(path.join(dir, 'events.jsonl')) ?? '')) {
      const e = r.event;
      if (e && e.kind === 'line' && typeof e.repo === 'string' && (e.orderBy === 'grant' || e.orderBy === 'priority')) orders.set(e.repo, e.orderBy);
    }
  } catch { /* an unreadable file seeds nothing */ }
  return orders;
}

// The text two `line` events are compared by: the same facts give the same text however their changes or lists came in
// (`waiting`, `setAside` and `unread` by number; `line` keeps the picker's walk).
function canonicalLine(event) {
  const out = { orderBy: event.orderBy };
  if (event.note !== undefined) out.note = event.note;
  out.line = event.line.map(entryText);
  out.waiting = event.waiting.map(entryText).sort(byNumber);
  out.setAside = event.setAside.map(entryText).sort(byNumber);
  out.larger = event.larger;
  if (event.wouldBe) { out.wouldBe = event.wouldBe; out.moved = event.moved; }
  if (event.capped) out.capped = event.capped;
  if (event.unread) out.unread = [...event.unread].sort((a, b) => a - b);
  return JSON.stringify(out);
}

// Once a cycle, after the list: every open loop wait is asked about again, so it does not outlive its cause while its
// repository has no candidate. On repositories.json with its card on (no note this cycle): the cycle's `may` reads it (`ok`
// ends the waits, a refusal keeps the admin wait, unreadable keeps counting). Off repositories.json: the gate forgets it
// (its waits end). A card off or invalid (a note): left as it is, so the wait shows again when the card is switched on.
// A repository the gate forgot that is on repositories.json again is checked as when first met (gate.listed).
function sweepLoopWaits({ dir, gate, may, repos, notes }) {
  gate.listed(repos);
  for (const scope of Object.keys(events.readWaiting(dir))) {
    const prefix = [ADMIN_SCOPE_PREFIX, UNREADABLE_SCOPE_PREFIX].find((p) => scope.startsWith(p));
    if (!prefix) continue;
    const repo = scope.slice(prefix.length);
    if (!repos.includes(repo)) gate.forget(repo);
    else if (!notes.has(repo)) may(repo);
  }
}

const keyOf = (item) => `${item.repo}#${item.number}`;

// One cycle's picker over `items`. `cooldown` (Map<key, untilMs>), `waited` (Set<key>) and `strikes` (Map<key, refusals in a
// row>) belong to the caller and outlive it. `stayUp`: the waits a turn stays up for (engine.js's STAY_UP). `ended` cools a
// key this picker handed out after a refusal or a fault, and an item the item folders hand the turn (`named: false`, not
// picked) after a wait the turn does not stay up for or a fault that did not stop the engine: either would come back every
// cycle. A named item is never cooled. `may(repo)`: the gate of the run (makeRepoGate), asked for a repository's item once
// the picker reaches it (and by `admitting()` for a login wait); the default lets every repository through (runLoop always
// hands one in).
// `retryCredential` (the hub chosen, #6457): a turn that ended in a credential wait (`cause: 'credential'`) cools nothing and
// counts no strike. The item runner holds such an item, reading no GitHub, until the token file holds another token
// (run-item.js credentialHold), so the first pass after that tries it. On the keychain a credential wait is cooled as any other.
// A result with a `login` (a setup wait on an account that could not log in, #6668) is treated the same on either identity: the
// item is no strike and uses nothing: it is tried again on the next cycle, as the wait ends when a later pick authenticates,
// then backs off while the login still fails: cooldown = min(POLL_MS * 2 ** n, COOLDOWN_MS), n the key's login results in a row
// before this one, counted in `loginRetries` (Map<key, n>, the caller's like `strikes`, which it never touches). Any other end
// of the key's turn clears the count and the cooldown. A login result keeps its key quiet, picked or not. `admitting()`
// (loginWaitOf): false admits no new item; it is asked at every pick.
function makePicker({ items, cooldown, waited, strikes = new Map(), loginRetries = new Map(), stayUp = new Set(), now, may = () => true, retryCredential = false, admitting = () => true }) {
  const usedRepos = new Set();
  const picked = new Set();
  let progress = false;
  // thirty minutes, doubled for each one in a row, up to a day
  const cool = (key) => {
    const n = strikes.get(key) || 0;
    strikes.set(key, n + 1);
    cooldown.set(key, now().getTime() + Math.min(COOLDOWN_MS * 2 ** n, COOLDOWN_MAX_MS));
  };
  return {
    pick(free) {
      if (!admitting()) return null;
      const t = now().getTime();
      for (const [key, until] of cooldown) if (until <= t) cooldown.delete(key); // every cooldown that is over, a candidate now or not
      for (const item of items) {
        const key = keyOf(item);
        if (usedRepos.has(item.repo) || !free(key) || cooldown.has(key) || !may(item.repo)) continue;
        usedRepos.add(item.repo);
        picked.add(key);
        return { repo: item.repo, number: item.number };
      }
      return null;
    },
    ended(item, result) {
      const key = keyOf(item);
      // Its line was said once: a held item (picked or one the item folders hand the turn), or a picked or named item's wait,
      // stays quiet on later cycles, until it ends any other way.
      const login = result.login !== undefined;
      // a wait on the repository's failing base (#7000) is no fault of the item: no cooldown and no strike, so the cycle after the base passes moves it on
      const baseWait = result.end === 'waiting' && result.cause === 'base-failed';
      if (login || baseWait || result.end === 'held' || (result.end === 'waiting' && (picked.has(key) || item.named))) waited.add(key);
      else waited.delete(key);
      if (!login) { loginRetries.delete(key); cooldown.delete(key); } // any other end, named or not: no count and no login cooldown left (a refusal or fault re-cools below)
      const retried = (retryCredential && result.cause === 'credential') || login || baseWait;
      if (picked.has(key)) {
        if (!retried && (result.end === 'refused' || result.end === 'faulted')) cool(key);
        else strikes.delete(key); // admitted: a later refusal starts at thirty minutes again
        // progress: a picked item admitted and moved; a refusal, a fault or a wait is none, taken or not
        if (result.taken === true && !['refused', 'faulted', 'waiting'].includes(result.end)) progress = true;
      } else if (!item.named) {
        if (!retried && ((result.end === 'waiting' && !stayUp.has(result.reason)) || (result.end === 'faulted' && !result.stop))) cool(key);
        else strikes.delete(key); // it moved, or ended: no cooldown left over (cleared above)
      }
      if (login) { // backs off: the next cycle, then 60 s, 2 min, ... at most thirty minutes; a named item is never cooled
        const n = loginRetries.get(key) || 0;
        loginRetries.set(key, n + 1);
        if (!item.named) cooldown.set(key, now().getTime() + Math.min(POLL_MS * 2 ** n, COOLDOWN_MS));
      }
    },
    // a key the item folders would hand the turn, cooling down (engine.js's nextItem asks it of every item it holds)
    cooling: (key) => cooldown.get(key) > now().getTime(),
    quiet: (key) => waited.has(key),
    progressed: () => progress,
  };
}

// The installed version as the loop reads it when `deps.installedVersion` is not handed in: installed_plugins.json for the
// loop's cwd, with the real file read and the native realpath (through path-guard, as installed-plugins.js compares paths).
function installedVersionOf(deps) {
  if (typeof deps.installedVersion === 'function') return deps.installedVersion;
  const realpath = (p) => {
    const r = canonicalRealpath(p);
    if (r === null) throw new Error('the path does not resolve');
    return r;
  };
  return () => readInstalledVersion({ env: deps.env, homedir: os.homedir, readFile: (p) => fs.readFileSync(p, 'utf8'), realpath, cwd: deps.cwd });
}

// The stand-ins measure's readings (#6814) and the count from the maintainer's mark (#6953), published as `measured` and
// `counted` events at most once every ten minutes. `state` is { next, last }: the earliest time of the next pass and the
// text of each body last written (key: `repo reading`, or `counted repo markedAt`), both in memory, so a new engine start
// writes every body once more. A fault in the measure never stops the loop: a failed read is said once and tried again at
// the next ten-minute check; a body that cannot be written is not remembered, so the next pass tries it again.
// -> { worked, appended }
const MEASURE_EVERY_MS = 10 * 60 * 1000;
function publishMeasures({ dir, now, account, state, say, scrub = pathScrubber(dir, { engineFolder: false }), read = report.measuredEventsOf, readCounted = report.countedEventsOf, append = events.appendEvent }) {
  const t = msOf(now);
  if (t < state.next) return { worked: false, appended: 0 };
  state.next = t + MEASURE_EVERY_MS;
  const text = (err) => collapse(scrub(String(err && err.message || err)), 200);
  // The two reads are separate fault lines: a failed one skips only its own bodies, the other still runs in the pass.
  const parts = [];
  try { parts.push({ bodies: read(dir, { now: t }), key: (body) => `${body.repo} ${body.reading}`, cannotWrite: 'a stand-ins reading could not be written', cannotPublish: 'the stand-ins readings could not be published' }); } catch (err) { say(`the stand-ins measure could not be worked out: ${text(err)}`); }
  try { parts.push({ bodies: readCounted(dir, { now: t }), key: (body) => `counted ${body.repo} ${body.markedAt}`, cannotWrite: 'a count from your mark could not be written', cannotPublish: 'the counts from your mark could not be published' }); } catch (err) { say(`the count from your mark could not be worked out: ${text(err)}`); }
  let appended = 0;
  for (const part of parts) {
    try {
      for (const body of part.bodies) {
        const key = part.key(body);
        const seen = JSON.stringify(body);
        if (state.last.get(key) === seen) continue;
        try {
          append({ dir, event: body, now, account });
        } catch (err) {
          // an event the writer refused or an fs fault (EACCES, ENOSPC); a Node ERR_ code is a programming fault and stops the pass
          if (!(err && (err.code === 'EVENT_INVALID' || (typeof err.code === 'string' && /^E[A-Z]+$/.test(err.code))))) throw err;
          say(`${part.cannotWrite}: ${text(err)}`);
          continue;
        }
        state.last.set(key, seen);
        appended += 1;
      }
    } catch (err) { say(`${part.cannotPublish}: ${text(err)}`); }
  }
  return { worked: true, appended };
}

// `engine run` -> Promise<exit code>: 0 at a version exit, 1 when another engine holds the lock, 2 for any argument or no
// engine folder, 129/130/143 for a signal. `engine` is engine.js's { engineMain, pauseLinesOf, SIGNAL_CODES, STAY_UP,
// retryPauseComment }: its exit code per signal, the waits a turn stays up for, and the retry of a self-pause comment that did
// not land (pause lines -> lines).
async function runLoop(args, deps, engine) {
  const out = (line) => deps.stdout(`${line}\n`);
  if (args.length) { out(USAGE_RUN); return 2; }
  let dir;
  try { dir = lock.engineDir(deps.env); } catch (err) { out(collapse(err.message, 300)); return 2; }
  const bootNow = typeof deps.bootId === 'function' ? deps.bootId() : deps.bootId;
  const boot = bootNow === undefined ? null : bootNow;
  let held;
  try { held = lock.acquire({ dir, pid: deps.pid, bootId: boot, alive: deps.alive, now: deps.now, accounts: accountsOf(deps.picker) }); } catch (err) { out(collapse(err.message, 300)); return 1; }
  if (!held.held) {
    const pid = held.owner && held.owner.pid !== null && held.owner.pid !== undefined ? held.owner.pid : 'unknown';
    out(`an engine is already running on this machine (pid ${collapse(pid, 20)}, since ${hhmm(held.owner && held.owner.since)}) · engine run starts no second one`);
    return 1;
  }

  const stopLiveness = liveness.startLiveness({ dir, now: deps.now, every: deps.every, out });
  try {
    const version = installedVersionOf(deps);
    const baseline = version();
    const watched = deps.env[WATCHED_ENV] === '1';
    if (!watched) out(`the loop is the engine on this machine, in this terminal · not watched: no version exit, it finishes on ${baseline === null ? 'the version it started with' : collapse(baseline, 60)}`);
    else if (baseline === null) out('the loop is the engine on this machine · watched, but the installed plugin version cannot be read: it keeps running');
    else out(`the loop is the engine on this machine · watched: it exits for a new plugin version (installed now: ${collapse(baseline, 60)})`);

    let latest = baseline;
    let unreadSaid = false;
    // Read fresh at every ask: between turns, at the top of a turn's every item and before every step.
    const halt = () => {
      if (!watched || baseline === null) return false;
      const current = version();
      if (current === null) {
        if (!unreadSaid) { unreadSaid = true; out('the installed plugin version cannot be read; the loop keeps running'); }
        return false;
      }
      latest = current;
      return current !== baseline;
    };
    const exit = () => { out(`the installed plugin version changed (${collapse(baseline, 60)} → ${collapse(latest, 60)}): the loop exits at this step's end so the machine agent starts the new one`); return 0; };
    // A signal is caught by the loop only while it sleeps; during a turn engineMain catches it -> the signal's name | null.
    const nap = async () => {
      const controller = new AbortController();
      let by = null;
      const off = deps.onSignal ? deps.onSignal((name) => { by = name; controller.abort(); }) : () => {};
      try { await deps.sleep(POLL_MS, controller.signal); } finally { off(); }
      return by;
    };

    const cooldown = new Map();
    const strikes = new Map();
    const loginRetries = new Map(); // key -> login results in a row (#6668), never a strike
    const waited = new Set();
    const stayUp = new Set(engine.STAY_UP);
    const noted = new Map(); // repository -> the last note printed for it
    const settingsNoted = new Map(); // `repository:kind` -> the last settings line printed for it, never pruned (a pruned entry would print again every cycle)
    const ordersLookedAt = new Map(); // repository -> ms of its last order look (#7027), set before the look so a failed one waits the hour too
    const settingPrMemo = new Map(); // the setting pull request pass's memory of the pull requests it read quiet (#7030), kept across cycles
    const unreadNoted = new Map(); // repository -> the last unread-grant line printed for it
    const lineSaid = new Map(); // repository -> the canonical text of the last `line` event written for it (a repository not read this pass keeps its entry)
    // repository -> the `orderBy` of its last `line` event, seeded from the events already in the folder: a note line after a restart keeps the order
    const orderSaid = lineOrdersOf(dir);
    const cappedSaid = new Set(); // repositories whose cap line was printed and have had no uncapped read since
    const eventScrub = pathScrubber(dir); // a line event leaves the machine
    const measuredState = { next: 0, last: new Map() }; // publishMeasures' memory, empty at every start
    const measuredSaid = new Set(); // the measure fault lines printed since a worked pass last said none
    let pauseSaid = null; // the `at` of the pause whose lines were printed
    let retrySaid = ''; // the lines the last pause-comment retry printed
    const pauseKey = (p) => (typeof p.at === 'string' ? p.at : '');
    // the identity is read once: `engine identity` refuses to change it while an engine runs
    const tokenKind = identity.read(dir).source === 'hub' ? 'hub' : 'fixed';
    const account = events.accountName(deps.env).name;
    const gate = makeRepoGate({ dir, out, now: deps.now, account, tokenKind });
    const tokenGate = makeTokenGate({ dir, out, now: deps.now, account, host: HUB, tokenKind });
    // the door's reads of a part of an order name this machine as the claim does (engine.js's turn); asked only once a part is decided
    const doorWho = () => ({ host: deps.machine || os.hostname(), machine: lock.machineId(dir), now: deps.now, process: loadProcess() });
    // The one-time old merge check (old-check.js), asked after each unpaused turn until it settles: at once when it ran,
    // found its file written, or found a period that ended with nothing merged; after its third failure (a throw, or a
    // worker that did not end), so a broken check is not met again every cycle. A wait for the period, an item in flight
    // or the allowance never settles it.
    let oldCheckSettled = false;
    let oldCheckFailures = 0;
    const oldCheckSeen = {}; // old-check.js's cache of a period that has not ended, kept for this process
    let allowanceSaid = false; // the old check's wait for the allowance is said once per wait, as the loop's other waits are
    let accountSaid = null; // the text of the account wait last said: said again only when it changes
    const sayScrub = pathScrubber(dir, { engineFolder: false }); // the account wait's line has no event, but its home still reads ~
    // A failing base (#7000): the loop's own once-per-key line printer for the retries (the process-wide one would outlive a test's engine)
    const baseSaid = new Set();
    const baseSayLine = (line) => out(sayScrub(line)); // a block's lines keep their indent: no collapse
    const baseSayOnce = (key, text) => { if (baseSaid.has(key)) return; baseSaid.add(key); out(collapse(sayScrub(text), 300)); };
    let baseProc = null;
    // One cycle of the failing repositories: the waits brought in line with bases.json (the block printed for each new one), then
    // each failing repository on the list not in `skip` tests main again when it is due, whatever the take gate says (a base run is
    // not a visit) -> the signal's name that stopped a retry | null.
    const retryBases = async (list, skip) => {
      if (list.repos) baseState.sweepCopies(dir, list.repos);
      const printBlock = (repo) => {
        const failing = baseState.failingOf(dir, repo, { say: baseSayLine });
        if (failing) for (const l of baseState.failingBlock(repo, failing, baseState.itemsHeld(dir, repo))) out(sayScrub(l));
      };
      for (const repo of baseState.syncWaits({ dir, now: deps.now(), account, say: baseSayLine })) printBlock(repo);
      // A passed base's issue the engine could not close is closed now, whether the repository fails again or not.
      for (const repo of list.repos || []) {
        if (!baseState.closePendingOf(dir, repo, { say: baseSayLine })) continue;
        try {
          const own = deps.createGithub({ host: HUB, slug: repo, dir }); // the repository's own client, as the failing retry builds it
          await baseState.retryPendingClose({ dir, github: own, now: deps.now, scrub: eventScrub, account }, { repo, say: (line) => baseSayOnce(`${dir}:${repo}:close-pending-line:${line}`, line) });
        } catch (err) {
          if (!(err instanceof claim.GithubError) && !(err && err.name === 'NoCredentialError')) throw err;
          baseSayOnce(`${dir}:${repo}:close-pending:${err.message}`, `${repo}: the failing-base issue could not be closed (${collapse(err.message, 200)}); it is tried again next cycle`);
        }
      }
      // runBaseAt's ctx (base-state.js), shared by the base retries and the fix runs
      const baseRunCtx = (github, signal) => ({
        dir, github, exec: deps.exec, proc: (baseProc === null ? (baseProc = loadProcess()) : baseProc), signal, now: deps.now, scrub: eventScrub, account,
        runTestCommand: deps.runTestCommand, runInstallCommand: deps.runInstallCommand, openPackages: deps.openPackages, sayOnce: baseSayOnce,
      });
      for (const repo of list.repos || []) {
        if (skip.has(repo) || !baseState.failingOf(dir, repo, { say: baseSayLine })) continue;
        let card;
        let own;
        let due;
        const ctxOf = (signal) => baseRunCtx(own, signal);
        try {
          own = deps.createGithub({ host: HUB, slug: repo, dir }); // the router has no working copy: the base run needs the repository's own client
          due = baseState.baseRunDue(ctxOf(undefined), { repo, say: baseSayLine }); // main's head is read here, once; an idle cycle reads no card
          if (!due.due) continue;
          const r = check.readCard({ github: own, slug: repo });
          if (r.refusal) { baseSayOnce(`${dir}:${repo}:base-card:${r.refusal}`, `${r.refusal}; the failing base is not tested again until it reads`); continue; }
          card = r.card;
        } catch (err) {
          if (!(err instanceof claim.GithubError) && !(err && err.name === 'NoCredentialError')) throw err;
          baseSayOnce(`${dir}:${repo}:base-card-read:${err.message}`, `${repo}: the project card could not be read (${collapse(err.message, 200)}); the failing base is not tested again this cycle`);
          continue;
        }
        const controller = new AbortController();
        let by = null;
        const off = deps.onSignal ? deps.onSignal((name) => { by = name; controller.abort(); }) : () => {};
        try {
          await baseState.retryFailing(ctxOf(controller.signal), { repo, card, due, say: baseSayLine }); // it prints the new block itself when the verdict changed
        } finally { off(); }
        if (by) return by;
      }
      // The tests on the fix pull request (#7002), after the base retries, one repository at a time: never beside a base run.
      for (const repo of list.repos || []) {
        if (skip.has(repo) || !fixRun.hasWork(dir, repo, { say: baseSayLine })) continue; // an idle repository makes no client
        let own;
        try {
          own = deps.createGithub({ host: HUB, slug: repo, dir });
        } catch (err) {
          if (!(err instanceof claim.GithubError) && !(err && err.name === 'NoCredentialError')) throw err;
          baseSayOnce(`${dir}:${repo}:fix-run-github:${err.message}`, `${repo}: the fix pull request's tests could not be run (${collapse(err.message, 200)}); they are tried again next cycle`);
          continue;
        }
        const controller = new AbortController();
        let by = null;
        const off = deps.onSignal ? deps.onSignal((name) => { by = name; controller.abort(); }) : () => {};
        try {
          const ctx = {
            ...baseRunCtx(own, controller.signal),
            readCard: () => { const r = check.readCard({ github: own, slug: repo }); if (r.refusal) throw new Error(r.refusal); return r.card; },
          };
          await fixRun.cycle(ctx, { repo, say: baseSayLine });
        } finally { off(); }
        if (by) return by;
      }
      return null;
    };
    let loginSaid = null; // the text of the login wait last said: said again only when it changes
    const sayLogin = (may) => {
      const wait = loginWaitOf(dir, may);
      if (wait !== null && wait.text !== loginSaid) out(`not admitting new items: a worker could not log in on account ${collapse(sayScrub(wait.account), 100)}; that item is tried again, at most every 30 minutes`);
      loginSaid = wait === null ? null : wait.text;
    };
    const OLD_CHECK_TRIES = 3;
    const oldCheckFailed = (text) => {
      oldCheckFailures += 1;
      if (oldCheckFailures >= OLD_CHECK_TRIES) oldCheckSettled = true;
      const next = oldCheckSettled ? 'this engine process does not ask it again' : 'it is asked again next cycle';
      out(`${collapse(text, 200)}; ${next} · attempt ${oldCheckFailures} of ${OLD_CHECK_TRIES}`);
    };
    const askOldCheck = async (github) => {
      const controller = new AbortController();
      let by = null;
      const off = deps.onSignal ? deps.onSignal((name) => { by = name; controller.abort(); }) : () => {};
      try {
        const r = await (deps.runIfDue || oldCheck.runIfDue)({
          dir, github, now: deps.now, out, env: deps.env, launch: deps.launchWorker, workerDeps: deps.workerDeps, signal: controller.signal, seen: oldCheckSeen, picker: deps.picker || null,
        });
        if (r.reason === 'allowance' && !allowanceSaid) out('the old merge check waits for the allowance: it runs when there is room');
        allowanceSaid = r.reason === 'allowance';
        const accountText = r.reason === 'account' ? String(r.text) : null;
        if (accountText !== null && accountText !== accountSaid) out(`the old merge check waits for an account: ${collapse(sayScrub(accountText), 200)}`);
        accountSaid = accountText;
        if (['ran', 'done', 'none-merged'].includes(r.reason)) oldCheckSettled = true;
        else if (r.reason === 'launch') oldCheckFailed('the old merge check did not finish');
      } catch (err) {
        oldCheckFailed(`the old merge check could not run (${err && err.message ? err.message : String(err)})`);
      } finally { off(); }
      return by;
    };
    // The engine's word (#6807), said at the top of every pass: the first of this process is `first`, the rest wait for a quiet minute.
    let saidFirst = false;
    const say = () => {
      const first = !saidFirst;
      saidFirst = true;
      word.sayWord({ dir, now: deps.now, account, first });
    };
    // Whether a test command can read the engine's token, tried once for this process. Unless the sandbox denies it, the loop
    // takes nothing: one setup wait, then it idles as the paused loop does (a signal, a new plugin version).
    // A signal during the try is noted and answered once the try has settled, so the folder it made is cleaned up first.
    let triedBy = null;
    const offTry = deps.onSignal ? deps.onSignal((name) => { triedBy = name; }) : () => {};
    let tried;
    try {
      tried = await check.tokenReadDenied({
        dir, slug: null, host: HUB, sandbox: deps.runTestCommand,
        ...check.keychainWiring({ exec: deps.exec, env: deps.env }), env: deps.env,
      });
    } finally { offTry(); }
    if (triedBy) return engine.SIGNAL_CODES[triedBy] || 130;
    if (tried !== null && !tried.denied) {
      // the event is written once while the wait stays open; the line is said at every start, so an idle loop says why
      events.startWait({
        dir, scope: TOKEN_READ_SCOPE, now: deps.now, account,
        event: { kind: 'waiting', repo: null, item: null, reason: 'setup', text: TOKEN_READ_WAIT_TEXT },
      });
      out(`waiting (setup): ${TOKEN_READ_WAIT_TEXT}`);
      for (;;) {
        say();
        if (halt()) return exit();
        const by = await nap();
        if (by) return engine.SIGNAL_CODES[by] || 130;
      }
    }
    // closes a token-read wait an earlier engine start left open, now that the read is denied
    events.endWait({ dir, scope: TOKEN_READ_SCOPE, now: deps.now, account });
    for (;;) {
      say();
      const paused = pause.readPause(dir);
      if (paused) {
        if (pauseKey(paused) !== pauseSaid) {
          pauseSaid = pauseKey(paused);
          for (const l of engine.pauseLinesOf(paused, dir, deps)) out(l);
        }
        // every paused cycle, a pause the loop itself wrote in a turn included: the engine's own pause comment that did not
        // land is tried again, as `engine once` does at its start; once it lands this asks nothing. A line is said once while
        // it stays the same, so a comment that keeps failing does not repeat its line every cycle.
        const retry = engine.retryPauseComment(dir, paused, deps);
        const retryLines = retry.join('\n');
        if (retryLines !== retrySaid) { retrySaid = retryLines; for (const l of retry) out(l); }
        if (halt()) return exit();
        const by = await nap();
        if (by) return engine.SIGNAL_CODES[by] || 130;
        continue;
      }

      if (halt()) return exit(); // a version that changed while it slept: no further read
      // a client per cycle, as workLoop makes one per turn: its token is read again, so a rotated credential is taken up
      const github = claim.routeGithub({ host: HUB, make: (slug) => deps.createGithub({ host: HUB, slug, dir }) });
      const gateMay = gate.cycle(github);
      // the repositories with no usable token this pass, or whose token GitHub refused: not read, not picked, no held item
      // resumed there (listPass)
      const { skip, list } = listPass({ github, dir, tokenGate, may: gateMay, doorWho });
      const mayTake = (repo) => !skip.has(repo) && gateMay(repo);
      for (const repo of [...noted.keys()]) if (!list.notes.has(repo)) noted.delete(repo);
      for (const [repo, note] of list.notes) if (noted.get(repo) !== note) { noted.set(repo, note); out(note); }
      for (const repo of [...unreadNoted.keys()]) if (!list.unread.has(repo)) unreadNoted.delete(repo);
      for (const [repo, line] of list.unread) if (unreadNoted.get(repo) !== line) { unreadNoted.set(repo, line); out(line); }
      for (const [repo, v] of list.lines) {
        const event = lineEventOf(repo, v, { scrub: eventScrub, noteOrderBy: orderSaid.get(repo) || 'grant' });
        const text = canonicalLine(event);
        if (lineSaid.get(repo) !== text) {
          events.appendEvent({ dir, event, now: deps.now, account });
          lineSaid.set(repo, text);
          orderSaid.set(repo, event.orderBy);
        }
        if (v.facts && v.facts.capped) {
          if (!cappedSaid.has(repo)) { cappedSaid.add(repo); out(`${repo}: more than ${FETCH_LIMIT} ready issues; the oldest were not read this pass`); }
        } else if (v.facts) cappedSaid.delete(repo);
      }
      if (list.repos) sweepLoopWaits({ dir, gate, may: gateMay, repos: list.repos, notes: list.notes });
      {
        const by = await retryBases(list, skip);
        if (by) return engine.SIGNAL_CODES[by] || 130;
      }
      // the Engine settings issue of each repository the loop may take: opened, kept current, its lines answered and published
      for (const repo of list.repos || []) {
        // a note means the repository's card or backlog does not let the engine act there this pass (the rule sweepLoopWaits applies too): no upkeep
        if (list.notes.has(repo) || !mayTake(repo)) continue;
        const saidNow = new Set();
        const say = (kind, text) => {
          const k = `${repo}:${kind}`;
          saidNow.add(kind);
          if (settingsNoted.get(k) === text) return;
          settingsNoted.set(k, text);
          out(collapse(sayScrub(text), 300));
        };
        const failed = (write, detail) => say('failure', `${repo}: the Engine settings upkeep stopped at "${write}": ${collapse(detail, 200)}`);
        try {
          const r = (deps.upkeep || settings.upkeep)({ github, slug: repo, dir, now: deps.now, account, version: engineVersion(), say, numbers: list.settingsNumbers.get(repo), read: list.settingsReads && list.settingsReads.get(repo) });
          if (r && r.failure) failed(r.failure.write, r.failure.detail);
          else { // a condition or failure that is gone is news again when it comes back
            settingsNoted.delete(`${repo}:failure`);
            for (const kind of ['twin', 'author']) if (!saidNow.has(kind)) settingsNoted.delete(`${repo}:${kind}`);
          }
        } catch (err) {
          // by name, as listCandidates asks it: a credential fault goes to the token gate, which writes the wait and leaves the repository out of the pass
          const credential = err && err.name === 'NoCredentialError';
          if (!credential && !(err instanceof claim.GithubError)) throw err;
          if (credential && tokenGate.refused(repo, err)) { skip.add(repo); continue; }
          failed('a read', err.message);
        }
      }

      // the orders of each repository the loop may take, looked at once an hour (#7027): an order whose parts are all merged is closed
      for (const repo of list.repos || []) {
        if (list.notes.has(repo) || !mayTake(repo)) continue;
        const last = ordersLookedAt.get(repo);
        const nowMs = msOf(deps.now);
        if (last !== undefined && nowMs - last < orderClose.ORDER_LOOK_MS) continue;
        ordersLookedAt.set(repo, nowMs);
        try {
          (deps.lookOrders || orderClose.lookRepo)({ github, slug: repo, dir, now: deps.now, say: (l) => out(collapse(sayScrub(l), 300)) });
        } catch (err) {
          const credential = err && err.name === 'NoCredentialError';
          if (!credential && !(err instanceof claim.GithubError)) throw err;
          if (credential && tokenGate.refused(repo, err)) { skip.add(repo); continue; }
          out(collapse(sayScrub(`${repo}: the orders could not be read (${collapse(err.message, 200)}); looked at again in an hour`), 300));
        }
      }

      // the settings pull requests of each repository the loop may take (#7030): the comment before a merge and the reply after it
      for (const repo of list.repos || []) {
        if (list.notes.has(repo) || !mayTake(repo)) continue;
        try {
          (deps.settingPrPass || settingPr.settingPrPass)({ github, slug: repo, dir, now: deps.now, doorWho, say: (l) => out(collapse(sayScrub(l), 300)), scrub: eventScrub, memo: settingPrMemo });
        } catch (err) {
          const credential = err && err.name === 'NoCredentialError';
          if (!credential && !(err instanceof claim.GithubError)) throw err;
          if (credential && tokenGate.refused(repo, err)) { skip.add(repo); continue; }
          out(collapse(sayScrub(`${repo}: the settings pull requests could not be read (${collapse(err.message, 200)}); tried again next cycle`), 300));
        }
      }

      let measureFaulted = false;
      const measured = publishMeasures({
        dir, now: deps.now, account, state: measuredState, read: deps.measuredEventsOf || report.measuredEventsOf, readCounted: deps.countedEventsOf || report.countedEventsOf, scrub: sayScrub,
        say: (l) => { measureFaulted = true; if (!measuredSaid.has(l)) { measuredSaid.add(l); out(l); } },
      });
      if (measured.worked && !measureFaulted) measuredSaid.clear(); // a clean pass: the next fault is news again

      // a failing repository (#7000) admits nothing: the picker leaves it out, while the turn's `loop.may` stays mayTake so a held item there still gets its turn
      const mayAdmit = (repo) => mayTake(repo) && !baseState.failingOf(dir, repo, { say: baseSayLine });
      const picker = makePicker({ items: list.items, cooldown, waited, strikes, loginRetries, stayUp, now: deps.now, may: mayAdmit, retryCredential: tokenKind === 'hub', admitting: () => loginWaitOf(dir, mayTake) === null });
      sayLogin(mayTake);
      const turn = await engine.engineMain({
        deps, out, dir, slug: null, host: HUB, numbers: [], boot, said: true,
        loop: { pick: picker.pick, ended: picker.ended, quiet: picker.quiet, cooling: picker.cooling, halt, may: mayTake },
      });
      if (turn.signal) return turn.code;
      sayLogin(mayTake); // a wait the turn just wrote
      const now = pause.readPause(dir);
      if (now) pauseSaid = pauseKey(now); // the turn printed it as it ended
      // a fault of the setup whose self-pause could not be written: the next cycle would carry the same item into it again.
      // A turn that ended on a pause is none, even when the pause was resumed before this read.
      if (!turn.goOn && !turn.signal && !turn.paused && !now) { out('the loop stops: a fault of the setup could not be paused, so it would come back every cycle · see `engine status`'); return turn.code || 1; }
      if (halt()) return exit();
      if (!now && !oldCheckSettled) {
        const by = await askOldCheck(github);
        if (by) return engine.SIGNAL_CODES[by] || 130;
      }
      if (!picker.progressed()) {
        const by = await nap();
        if (by) return engine.SIGNAL_CODES[by] || 130;
      }
    }
  } finally {
    stopLiveness();
    try { lock.release({ dir, pid: deps.pid, bootId: boot, nonce: held.nonce }); } catch { /* a lock that is not ours any more is not ours to remove */ }
  }
}

// The loop takes nothing in a repository where its fixed token's own login has admin rights (#6455):
// the engine's acts there could not be told from the maintainer's. Closed rule: only a read answer
// that is not `admin` lets the loop take an item; every other outcome is a refusal or unreadable.
// A missing keychain item is neither: `no-credential` lets the item through to the item runner,
// whose token read fails before any GitHub act and writes its own setup wait (run-item.js failure),
// naming the real cause. Any other throw is unreadable (fail closed).
// The setup waits' scopes and texts are loop-setup.js's, re-exported here.
const NOT_ADMIN = new Set(['maintain', 'write', 'triage', 'read', 'none']);

function loopMayTake({ github, slug, tokenKind, login = (g, s) => pulls.viewerLogin(g, s) }) {
  if (tokenKind === 'hub') return { verdict: 'ok' };
  if (tokenKind !== 'fixed') return { verdict: 'unreadable' };
  try {
    const permission = pulls.permissionOf(github, slug, login(github, slug));
    if (permission === 'admin') return { verdict: 'refused', text: adminWaitText(slug) };
    return { verdict: NOT_ADMIN.has(permission) ? 'ok' : 'unreadable' };
  } catch (err) {
    // by name, as run-item.js's failure tells it: a module loaded twice still matches
    if (err instanceof Error && err.name === 'NoCredentialError') return { verdict: 'no-credential' };
    return { verdict: 'unreadable' };
  }
}

// The run's gate over loopMayTake -> { cycle(github) -> may(repo) -> boolean }. `ok` and `refused` are kept for the run;
// `unreadable` for the pass (one `cycle`) only, so a pass reads a repository's permission at most once however often the
// picker or engine.js's nextItem asks. The login is read once per run, from the first read that succeeds. A refusal is
// the repository's setup wait (scope loop-admin:), written and printed once; an unreadable streak is said once and becomes
// a setup wait (scope loop-unreadable:) after UNREADABLE_WAIT_MS of consecutive unreadable passes (a pass that did not ask
// the repository breaks the streak); `ok` ends both. `no-credential` lets the item through, cached for no pass, so the item
// runner reports the missing keychain item. `forget(repo)` ends its loop waits and drops what the gate knows of it; until
// `listed(repos)` names it again it answers false with no read and no write, so a repository added back is checked again as
// when first met.
function makeRepoGate({ dir, out, now, account, tokenKind = 'fixed' }) {
  const verdicts = new Map();
  // #6455: a repository taken off repositories.json while the engine still holds an item there (held, or at Accept) is
  // asked by engine.js's nextItem every pass. Answering from this set, not reading again, keeps its ended wait ended:
  // a read would write a new waiting event and print its line on every pass for as long as the item is held.
  const forgotten = new Set();
  const unreadableSince = new Map();
  const lastUnreadable = new Map(); // repository -> the pass of its last unreadable answer
  const saidUnreadable = new Set();
  let pass = 0;
  let me = null;
  const login = (github, slug) => {
    if (me === null) me = pulls.viewerLogin(github, slug);
    return me;
  };
  const wait = (scope, repo, text) => {
    const { written } = events.startWait({ dir, scope, event: { kind: 'waiting', repo, item: null, reason: 'setup', text }, now, account });
    if (written) out(`waiting (setup): ${text}`);
  };
  const endWait = (scope) => events.endWait({ dir, scope, now, account });
  const endSetupWaits = (repo) => {
    endWait(`${ADMIN_SCOPE_PREFIX}${repo}`);
    endWait(`${UNREADABLE_SCOPE_PREFIX}${repo}`);
  };
  return {
    cycle(github) {
      pass++;
      const unreadableNow = new Set();
      return (repo) => {
        if (forgotten.has(repo)) return false;
        if (verdicts.has(repo)) return verdicts.get(repo) === 'ok';
        if (unreadableNow.has(repo)) return false;
        const r = loopMayTake({ github, slug: repo, tokenKind, login });
        if (r.verdict === 'no-credential') return true;
        if (r.verdict === 'ok') {
          // cached only once its wait writes succeeded: a throw ends `engine run` (exit 1) and leaves the next pass to read again
          endSetupWaits(repo);
          verdicts.set(repo, 'ok');
          return true;
        }
        if (r.verdict === 'refused') {
          endWait(`${UNREADABLE_SCOPE_PREFIX}${repo}`);
          wait(`${ADMIN_SCOPE_PREFIX}${repo}`, repo, r.text);
          verdicts.set(repo, 'refused'); // after its wait writes, as for ok
          return false;
        }
        unreadableNow.add(repo);
        const t = now().getTime();
        if (lastUnreadable.get(repo) !== pass - 1) unreadableSince.set(repo, t); // a new streak
        lastUnreadable.set(repo, pass);
        if (!saidUnreadable.has(repo)) {
          saidUnreadable.add(repo);
          out(`${repo}: the permission of the engine's own login there could not be read from GitHub; nothing is taken there this pass`);
        }
        const since = unreadableSince.get(repo);
        if (t - since >= UNREADABLE_WAIT_MS) wait(`${UNREADABLE_SCOPE_PREFIX}${repo}`, repo, unreadableWaitText(repo, new Date(since).toISOString()));
        return false;
      };
    },
    // a repository taken off repositories.json: its loop waits end and what the gate knew of it is dropped
    forget(repo) {
      endSetupWaits(repo);
      verdicts.delete(repo);
      unreadableSince.delete(repo);
      lastUnreadable.delete(repo);
      saidUnreadable.delete(repo);
      forgotten.add(repo);
    },
    // the repositories on repositories.json this pass: a forgotten one among them is asked again
    listed(repos) {
      for (const repo of repos) forgotten.delete(repo);
    },
  };
}

// The hub's token per repository, once a pass (#6457) -> { pass(repos) -> Set<repo>, refused(repo, err) }: the repositories of
// `repos` (the list read this pass) with no usable token file under `host`, left out of the pass so the loop works the others
// meanwhile. On the keychain (`tokenKind` fixed) it reads no token and leaves out only what `refused` took; its first pass
// that succeeds ends every loop-credential: wait an earlier hub run left, so `engine status` says no setup the keychain does
// not have. Per repository on the hub:
// a token ends its setup wait (scope loop-credential:) and forgets when it was first found without one; none in a state the
// agent will come out of (identity.waitsForToken) is left out, and its wait is written once 90 seconds have passed since the
// pass that first found none; none for a reason the fresh report gives is left out with its wait written at once. A wait is
// printed only when its event was written. A repository off the list has its wait ended and its first-seen time forgotten,
// so when it comes back it has its 90 seconds again. Nothing is kept before a write returns: a failed write throws (ending
// `engine run`, as makeRepoGate's does) and the next pass reads again.
// A wait's text can hold a path of this machine (an identity file that cannot be read): the event's goes through the item
// runner's scrubber, the printed line keeps the engine folder (engine-output-path-scrubbing). When the reason changes while a
// wait is open (other words, or another agent word), the old wait ends and the new one is written and printed: startWait
// keeps an open wait of the same reason and cause as it is.
// `refused(repo, err)`: GitHub refused the token a backlog read used (a NoCredentialError with `refused`; a token that could
// not be read is no refusal: the item runner says it, as loopMayTake's no-credential lets it). Its wait is written now and
// the repository is left out until the credential changes: on the hub while the token file holds no usable token or the one
// whose expiry failed (waiting.json keeps failedExpiresAt, as run-item.js credentialHold); on the keychain, one token for the
// process, for the run. -> true when it took the error.
function makeTokenGate({ dir, out, now, account, host, tokenKind = 'fixed' }) {
  const firstNone = new Map(); // repository -> the time of the pass that first found it without a token
  const refusedForRun = new Set(); // the keychain: repositories whose fixed token GitHub refused
  const scopeOf = (repo) => `${CREDENTIAL_SCOPE_PREFIX}${repo}`;
  const scrub = pathScrubber(dir);
  const sayScrub = pathScrubber(dir, { engineFolder: false });
  let leftoversEnded = false; // the keychain: the hub's leftover waits ended (set only after the ends returned)
  const wait = (repo, raw, agent, record = {}) => {
    const scope = scopeOf(repo);
    const text = collapse(scrub(raw), 300);
    const event = { kind: 'waiting', repo, item: null, reason: 'setup', cause: 'credential', ...(agent !== undefined ? { agent } : {}), text };
    const open = events.readWaiting(dir)[scope];
    if (open && open.event && (open.event.text !== text || open.event.agent !== event.agent)) events.endWait({ dir, scope, now, account });
    const { written } = events.startWait({ dir, scope, event, now, account, record });
    if (written) out(`waiting (setup): ${collapse(sayScrub(raw), 300)}`);
  };
  return {
    pass(repos) {
      const skip = new Set();
      if (tokenKind !== 'hub') {
        if (!leftoversEnded) {
          for (const scope of Object.keys(events.readWaiting(dir))) {
            if (scope.startsWith(CREDENTIAL_SCOPE_PREFIX)) events.endWait({ dir, scope, now, account });
          }
          leftoversEnded = true;
        }
        for (const repo of refusedForRun) if (repos.includes(repo)) skip.add(repo);
      } else {
        for (const repo of [...firstNone.keys()]) if (!repos.includes(repo)) firstNone.delete(repo);
        const t = msOf(now);
        const waits = events.readWaiting(dir);
        for (const repo of repos) {
          let r;
          try { r = identity.tokenFor(dir, { host, slug: repo, now: t }); } catch (err) {
            // a hand-edited entry that is not owner/name: left out, with no wait (`engine status` says it)
            if (!err || err.code !== 'ENGINE_REPOSITORIES_INVALID') throw err;
            skip.add(repo);
            continue;
          }
          if (!r.none) {
            const open = waits[scopeOf(repo)];
            // the token GitHub refused is still the file's: left out, its wait kept
            if (open && open.failedExpiresAt !== undefined && open.failedExpiresAt === r.expiresAt) { skip.add(repo); continue; }
            events.endWait({ dir, scope: scopeOf(repo), now, account });
            firstNone.delete(repo);
            continue;
          }
          skip.add(repo);
          if (identity.waitsForToken(r.none)) {
            const since = firstNone.has(repo) ? firstNone.get(repo) : t;
            if (t - since < identity.TOKEN_WAIT_MS) {
              firstNone.set(repo, since);
              continue;
            }
          }
          wait(repo, r.none.text, r.none.agent);
        }
      }
      for (const scope of Object.keys(events.readWaiting(dir))) {
        if (!scope.startsWith(CREDENTIAL_SCOPE_PREFIX)) continue;
        const repo = scope.slice(CREDENTIAL_SCOPE_PREFIX.length);
        if (!repos.includes(repo)) events.endWait({ dir, scope, now, account });
      }
      // off the list, its wait ended: when it comes back it is read again
      for (const repo of [...refusedForRun]) if (!repos.includes(repo)) refusedForRun.delete(repo);
      return skip;
    },
    refused(repo, err) {
      if (!err || err.refused !== true) return false;
      wait(repo, err.message, tokenKind === 'hub' ? err.agent : undefined, tokenKind === 'hub' && err.failedExpiresAt ? { failedExpiresAt: err.failedExpiresAt } : {});
      if (tokenKind !== 'hub') refusedForRun.add(repo); // after its wait was written, as every other state here
      return true;
    },
  };
}

module.exports = {
  PLUGIN_KEY, POLL_MS, COOLDOWN_MS, COOLDOWN_MAX_MS, WATCHED_ENV, USAGE_RUN,
  readInstalledVersion, installedVersionOf, MEASURE_EVERY_MS, publishMeasures, orderCandidates, listCandidates, listPass, lineEventOf, canonicalLine, loginWaitOf, makePicker, runLoop,
  ADMIN_SCOPE_PREFIX, UNREADABLE_SCOPE_PREFIX, CREDENTIAL_SCOPE_PREFIX, TOKEN_READ_SCOPE, TOKEN_READ_WAIT_TEXT, UNREADABLE_WAIT_MS, SETUP_REMEDIES, adminWaitText, unreadableWaitText,
  loopMayTake, makeRepoGate, makeTokenGate,
};
