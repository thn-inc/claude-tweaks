'use strict';
// `engine status` (#6388): what this machine's engine holds, why it starts nothing (the quiet floor), and the issues it
// claimed that no checkpoint here accounts for. It reads and prints; it writes nothing, and it never takes the lock or
// creates a file: `machine-id` is read as text and tested, never through lock.machineId (which creates it).
// "yours to do" lists the open issues whose `edit-left` the engine put on (#7019), read from GitHub whatever the setting says.
const path = require('node:path');
const files = require('./files');
const { collapse } = files;
const paths = require('./paths');
const events = require('./events');
const lock = require('./lock');
const claim = require('./claim');
const checkpoint = require('./checkpoint');
const identity = require('./identity');
const pause = require('./pause');
const issues = require('./issues');
const { engineRunning } = require('./liveness');
const { readAllowance, roomFor, waitingText } = require('./allowance');
const { parseEventLines, parseProjectCard } = require('./shapes');
const { normalise, conventionLimit } = require('./conventions');
const door = require('./door');
const { LABELS } = require('../issues/record-vocabulary');
const { resolveValue } = require('../policy-schema');
const { atMerge } = require('./merge');
const { readGivenBack, NEED_LABELS } = require('./given-back-marker');
const { NO_READING } = require('./holds');
const { SETUP_REMEDIES, loginWaitOf } = require('./loop-setup');
const { pendingAccepts, ageText, leftForYouOf, keptEditsByItem } = require('./accept');
const { cardMarker } = require('./end');
const pulls = require('./pulls');
const { waitsOn, listParts, mergedState } = require('./order');
const { guardedGlobs } = require('./facts');
const { matchesAny } = require('./paths');
const baseState = require('./base-state');
const pullWait = require('./pull-wait');
const { readClosedOrders } = require('./order-close');
const { forTerminal } = require('./holds');
const { engineLabelState } = require('./admin-labels');
const { loadRelease } = require('./release');

const { itemOf, phaseOf } = checkpoint;
const USAGE_STATUS = 'usage: engine status [--not-taken | --order N | --order owner/name#N]';
const USAGE_ORDER = 'usage: engine status [--order N | --order owner/name#N]';
const FETCH_LIMIT = resolveValue('backlog-fetch-limit', undefined); // the loop's own cap (loop.js FETCH_LIMIT); no further cap
const NEXT_STEP = Object.freeze({ workspace: 'schedule · workspace', plan: 'plan · write', 'plan-check': 'plan · check', split: 'plan · split', task: 'build · task', 'task-checks': 'build · task', 'task-test': 'build · task', 'whole-test': 'test · affected', implement: 'build · implement', checks: 'build · commit', test: 'test · affected', review: 'review · read', route: 'review · read', open: 'merge · open', ci: 'merge · ci', facts: 'merge · facts', land: 'merge · land', 'clean-up': 'merge · clean-up' });
const TASK_PHASES = new Set(['task', 'task-checks', 'task-test']);
const NONE = '  (none)';
const NOT_RECORDED = " (no running engine has recorded how it picks accounts; judged by this terminal's PATH)";
const SECTIONS = Object.freeze({
  working: 'working',
  waits: 'waits for a part before it (neither lane takes these)',
  tokens: 'waiting for tokens',
  you: 'waiting for you · answer in a comment on the issue, as its first line',
  claimed: 'claimed by the engine, with no checkpoint on this machine',
  closed: 'orders the engine closed',
});

const { hhmm } = files;

// A medium item at one of its task phases: `build · task n of m` (n: the task in hand, else the next one not built; m: the tasks in
// plan.json, read as plain JSON). A plan that is missing or unreadable leaves `build · task`; the read writes nothing.
function taskStep(dir, it, cp) {
  let count = 0;
  try {
    const plan = JSON.parse(files.readText(path.join(checkpoint.itemDir(dir, it.repo.slice(it.repo.indexOf('/') + 1), it.number), 'plan.json')));
    count = Array.isArray(plan.tasks) ? plan.tasks.length : 0;
  } catch { return NEXT_STEP.task; }
  if (count < 1) return NEXT_STEP.task;
  const t = checkpoint.tasksOf(cp);
  let n = t.current;
  if (!Number.isInteger(n)) { n = 1; while (t.built.includes(n)) n += 1; }
  return n > count ? NEXT_STEP.task : `${NEXT_STEP.task} ${n} of ${count}`;
}
const points = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const row = (...cells) => `  ${cells.join('   ')}`;
const label = (it) => `${it.repo} #${it.number}`;

function version() {
  return files.engineVersion();
}

// One line per item folder whose checkpoint cannot be read, as `engine once` says it (engine.js nextItem); the read is
// made again for its error, and a folder that reads now is still named, with no detail.
function damagedLines(dir, damaged) {
  return [...damaged].sort().map((name) => {
    let detail = '';
    try { checkpoint.readCheckpoint(path.join(dir, 'items', name)); } catch (err) { detail = ` (${collapse(err.message, 160)})`; }
    return `${collapse(name, 60)}: its checkpoint cannot be read${detail}; it was left as it is`;
  });
}

function eventsOf(dir) {
  const text = files.readText(path.join(dir, 'events.jsonl'));
  return text === null ? [] : parseEventLines(text).filter((e) => e.event).map((e) => e.event);
}

const lastOf = (list, kind, it) => list.filter((e) => e.kind === kind && e.repo === it.repo && e.item === it.number).pop() || null;

// The card and its convention documents on main, per repository -> { lines (floor lines 1 and 2), failed }
function cardLines(github, repos, proc) {
  const setup = [];
  const off = [];
  let failed = false;
  const limit = conventionLimit(proc);
  for (const repo of repos) {
    let what = `the project card`;
    try {
      const found = github.fileAtMain(repo, door.CARD_PATH);
      if (found === null) continue; // a missing card is the setup wait's to say
      let card;
      try { card = parseProjectCard(found.text); } catch { continue; } // an unreadable card likewise
      if (card.engine === 'off') off.push(`switched off in ${repo}: nothing new is taken`);
      const reads = [...new Set((Array.isArray(card.conventions) ? card.conventions : []).map((c) => c && c.read).filter((r) => typeof r === 'string'))];
      for (const read of reads) {
        what = `the convention document ${collapse(read, 120)}`;
        const doc = github.fileAtMain(repo, read);
        if (doc === null) continue;
        const n = normalise(doc.text).length;
        if (n > limit) setup.push(`setup: ${collapse(read, 120)} is ${n.toLocaleString('en-US')} characters; a convention document must fit ${limit.toLocaleString('en-US')}`);
      }
    } catch (err) {
      failed = true;
      setup.push(`setup: ${what} of ${collapse(repo, 100)} could not be read (${collapse(err.message, 200)})`);
    }
  }
  return { setup, off, failed };
}

// The items the engine claimed on this machine and holds no checkpoint for -> { rows, failed, detail }
function claimedRows({ github, dir, repos, held, damaged, now, machine, id = lock.readMachineId(dir) }) {
  // `id`: the id this machine's claims carry, if the engine has ever run here; never created
  if (id === null || repos.length === 0) return { rows: [] };
  const rows = [];
  let failed = false;
  for (const repo of repos) {
    try {
      for (const issue of issues.listOpenIssues(github, repo, { labels: [claim.IN_PROGRESS_LABEL] }).issues) {
        if (held.has(`${repo}#${issue.number}`) || damaged.has(`${repo.slice(repo.indexOf('/') + 1)}-${issue.number}`)) continue;
        const seen = claim.readClaim({ github, slug: repo, number: issue.number, host: machine, machine: id, now });
        const name = label({ repo, number: issue.number });
        if (seen.state === 'own') rows.push(row(name));
        else if (seen.state === 'unreadable') {
          failed = true;
          rows.push(row(name, seen.transport ? `(could not be read: ${collapse(seen.detail, 200)})` : `(its claim could not be read: ${collapse(seen.detail, 200)})`));
        }
      }
    } catch (err) { failed = true; rows.push(`  (could not be read: ${collapse(err.message, 200)})`); }
  }
  return { rows, failed };
}

// The door's session-lane items per repository -> [{ repo, items: [{ number, reason }], waits: [{ number, on }] } | { repo, error }].
// `waits`: the items the door holds for a blocking part not merged (behind the setting line), `on` order.waitsOn's entries. A read that fails
// (GithubError, NoCredentialError, DoorSetupError) stops that repository's block; anything else is a defect and propagates.
const READ_FAULTS = new Set(['GithubError', 'NoCredentialError', 'DoorSetupError']);
function doorRows({ github: client, dir, repos, now, machine, proc, id = lock.readMachineId(dir), release = loadRelease({ process: proc }) }) {
  const github = door.cachedFiles(client); // one read of the card and each convention document in this run
  return repos.map((repo) => {
    try {
      const permissions = new Map();
      const items = [];
      const waits = [];
      const listed = issues.listOpenIssues(github, repo, { labels: [LABELS.AUTO_BUILD], limit: FETCH_LIMIT });
      // GitHub's `labels:` filter matches ANY label it is given, so the list asks for one and the ready check runs here; the door decides the grant
      for (const issue of listed.issues.filter((i) => i.labels.includes(LABELS.READY))) {
        const got = door.gatherDoor({ github, slug: repo, number: issue.number, permissions, host: machine, machine: id, now, process: proc, release });
        const v = door.verdict(got.facts, release);
        if (v.verdict === 'session') {
          const givenBackAt = v.reason === 'given-back' && got.facts.givenBack ? got.facts.givenBack.at : null;
          const since = pullWait.sinceOf({ events: got.events, grantedAt: got.grant.at, givenBackAt });
          items.push({ number: issue.number, reason: v.reason, givenBack: got.facts.givenBack ? got.facts.givenBack.body : undefined, since });
        } else if (v.verdict === 'waits' && v.reason === 'part-not-merged') waits.push({ number: issue.number, on: got.waits });
      }
      return { repo, items, waits, more: listed.more };
    } catch (err) {
      if (err && READ_FAULTS.has(err.name)) return { repo, error: collapse(err.message, 200) };
      throw err;
    }
  });
}

const YOURS_TITLE = 'yours to do · none of these is a question';
const WORDS_NOT_KEPT = 'its words were not kept';
// The refs of a waits row: owner/name#N shown as owner/name #N, joined "A", "A and B", "A, B and C".
const shownRef = (text) => text.replace(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#/, '$1 #');
function refsText(texts) {
  const shown = texts.map(shownRef);
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

const DAY_MS = 24 * 3600 * 1000;
const UNKNOWN = { kind: 'unknown', text: 'state unknown' };
const NOT_FILED = { kind: 'not-filed', text: 'not filed yet' }; // a symbolic blocker line: a part not filed, no read failed
const NOT_READY = "not `ready`";

// Where one blocking ref is, one hop only (its own blockers are asked whether they hold it, never placed in turn): the first
// that applies of this machine's checkpoint, a live claim, a blocker of its own, closed, not ready, ready. -> { kind, text }
function placeOf({ github, slug, cps, log, now, machine, id }, ref) {
  if (ref.symbolic) return NOT_FILED;
  if (ref.unreadable || ref.repo === null || ref.number === null) return UNKNOWN;
  const cp = cps.find((c) => c.item === `${ref.repo}#${ref.number}`);
  if (cp) {
    const last = log.filter((e) => e.repo === ref.repo && e.item === ref.number).pop();
    const station = String(cp.last.station);
    return { kind: 'engine', text: `with the engine, at ${station.charAt(0).toUpperCase()}${station.slice(1)} since ${hhmm(last ? last.at : cp.at)}` };
  }
  const ms = files.msOf(now);
  const client = ref.repo === slug || typeof github.for !== 'function' ? github : github.for(ref.repo); // another repository's read carries its own token
  try {
    const seen = claim.readClaim({ github: client, slug: ref.repo, number: ref.number, host: machine, machine: id, now });
    if (seen.state === 'unreadable') return UNKNOWN;
    if (seen.state === 'own' || seen.state === 'foreign') {
      const at = Date.parse(seen.at);
      if (Number.isNaN(at)) return UNKNOWN;
      let lane = 'with the session lane';
      if (seen.state === 'own') lane = 'with the engine on this machine'; // its claim, its checkpoint not here
      else if (seen.engine) lane = 'with the engine on another machine';
      return { kind: 'claimed', text: `${lane}, claimed ${ageText(ms - at)} ago` };
    }
    const issue = client.issue(ref.repo, ref.number);
    // fail-closed: a blocking ref of its own that cannot be read holds it too (waitsOn lists it), so it still waits itself
    if (waitsOn({ github, slug: ref.repo, issue }).length) return { kind: 'waits', text: `${shownRef(ref.text)} waits itself` };
    if (issue.state === 'CLOSED') return { kind: 'closed', text: 'closed without a merged pull request' };
    if (issue.labels.includes(LABELS.READY)) return { kind: 'ready', text: 'with no lane yet: `ready`, not claimed' };
    // the engine's own stop card: its marker the last line, the newest by id
    const marker = cardMarker(ref.repo.slice(ref.repo.indexOf('/') + 1), ref.number);
    const isMine = pulls.engineMatcher(client, ref.repo);
    const card = pulls.comments(client, ref.repo, ref.number)
      .filter((c) => String(c.body).trimEnd().split(/\r?\n/).pop() === marker && isMine(c.login))
      .reduce((a, c) => (a === null || c.id > a.id ? c : a), null);
    const at = card === null ? null : card.updatedAt || card.createdAt; // end.js edits the card in place on a later stop: its last edit is the stop
    const stopped = at === null ? NaN : Date.parse(at);
    if (Number.isNaN(stopped)) return { kind: 'not-ready', text: `with no lane: ${NOT_READY}` };
    const days = Math.floor((ms - stopped) / DAY_MS);
    const since = days < 1 ? 'since today' : `for ${days} ${days === 1 ? 'day' : 'days'}`;
    return { kind: 'not-ready', text: `with no lane ${since}: ${NOT_READY} since a stop on ${at.slice(0, 10)}` };
  } catch (err) {
    if (err && (err.name === 'GithubError' || err.name === 'NoCredentialError')) return UNKNOWN;
    throw err;
  }
}

// One waits row's text after the item's label -> { text, unknown }: the first ref that waits itself is placed, else the first;
// it is named when the place does not name it and the item waits for more than one ref.
// An unreadable ref other than the placed one is said after it, so none is hidden. `ctx.memo` keeps each ref's place for one
// status call (a ref several items wait for is read once).
function waitText(ctx, on) {
  const placeOnce = (ref) => {
    if (ref.symbolic) return NOT_FILED;
    if (ref.unreadable || ref.repo === null || ref.number === null) return UNKNOWN;
    const key = `${ref.repo}#${ref.number}`;
    if (!ctx.memo.has(key)) ctx.memo.set(key, placeOf(ctx, ref));
    return ctx.memo.get(key);
  };
  const places = on.map(placeOnce);
  const i = Math.max(0, places.findIndex((p) => p.kind === 'waits'));
  const named = on.length > 1 && places[i].kind !== 'waits' ? `${shownRef(on[i].text)} ` : '';
  const hidden = on.filter((r, j) => j !== i && places[j] === UNKNOWN).map((r) => ` · ${shownRef(r.text)} ${UNKNOWN.text}`).join('');
  return { text: `waits for ${refsText(on.map((r) => r.text))} · ${named}${places[i].text}${hidden}`, unknown: places.some((p) => p === UNKNOWN) };
}

const COUNT_LEAD = "  the session lane's, by the door's reason   ";
const COUNT_WIDTH = 120;
const MORE_LINE = `  the list stopped at ${FETCH_LIMIT} issues; later ones are not counted`;
const EDIT_LEAD = '  an edit left at Accept'.padEnd(COUNT_LEAD.length);
const LIST_HINT = '          list them: engine status --not-taken';
// The count line: reasons by count, then in the words' own order; wrapped at COUNT_WIDTH.
function doorCountLines(items, words = door.REASON_WORDS) {
  if (items.length === 0) return [`${COUNT_LEAD}none`];
  const order = [...new Set(Object.values(words))]; // ties keep the words' own order
  const counts = new Map();
  for (const it of items) counts.set(words[it.reason], (counts.get(words[it.reason]) || 0) + 1);
  const parts = [...counts].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0])).map(([w, n]) => `${w} ${n}`);
  const lines = [];
  let line = COUNT_LEAD + parts[0];
  parts.slice(1).forEach((p, i, rest) => {
    const tail = i === rest.length - 1 ? LIST_HINT : ''; // the last segment carries the hint, which counts toward the width
    if (`${line} · ${p}${tail}`.length <= COUNT_WIDTH) line += ` · ${p}`;
    else { lines.push(line); line = `${' '.repeat(COUNT_LEAD.length)}· ${p}`; }
  });
  lines.push(line + LIST_HINT);
  return lines;
}

const KEPT_FILE = 'edits-left.jsonl';

// The open issues the engine left an edit on, per repository -> [{ repo, rows, more } | { repo, error }]. The list asks for the label; the
// issue's history decides whether it is the engine's own (engineLabelState). The words: the kept checkpoint's, else the newest line of
// edits-left.jsonl for the item (kept when its folder was removed; the file is read once per run, at the first issue that needs it), else
// the newest engine comment that holds Left-for-you lines, else none kept; each printed for a terminal (holds.forTerminal). A failed read (one of READ_FAULTS) stops that repository's block; anything else propagates.
function yoursRows({ github, dir, repos, now, checkpoints }) {
  const ms = files.msOf(now);
  let keptFile = null; // edits-left.jsonl as read once for every repository: { byItem } or the read's { err }, thrown again at each use
  const keptOf = (repo, number) => {
    if (keptFile === null) { try { keptFile = { byItem: keptEditsByItem(dir) }; } catch (err) { keptFile = { err }; } }
    if (keptFile.err) throw keptFile.err;
    return keptFile.byItem.get(`${repo}#${number}`) || [];
  };
  return repos.map((repo) => {
    try {
      const listed = issues.listOpenIssues(github, repo, { labels: [LABELS.EDIT_LEFT], limit: FETCH_LIMIT });
      let isMine = null; // built at the first issue: the matcher reads the login and identity source once, and a repository with none listed needs neither
      const rows = [];
      let keptFault = null; // the code of a failed read of the kept file, said once under the block's rows
      for (const issue of [...listed.issues].sort((a, b) => a.number - b.number)) {
        if (isMine === null) isMine = pulls.engineMatcher(github, repo);
        const state = engineLabelState(pulls.issueEvents(github, repo, issue.number), LABELS.EDIT_LEFT, isMine);
        if (!state.on) continue;
        const kept = checkpoints.find((cp) => cp.item === `${repo}#${issue.number}`);
        let edits = kept && kept.editLeft && Array.isArray(kept.editLeft.edits) ? kept.editLeft.edits : [];
        // no kept file, or a directory in its place, is no kept words; any other failed read is said once, and the comment is read next
        if (edits.length === 0) {
          try { edits = keptOf(repo, issue.number); } catch (err) {
            if (!err || typeof err.code !== 'string') throw err;
            if (err.code !== 'ENOENT' && err.code !== 'EISDIR') keptFault = err.code;
          }
        }
        if (edits.length === 0) {
          const mine = pulls.comments(github, repo, issue.number).filter((c) => isMine(c.login)).reverse();
          edits = mine.map((c) => leftForYouOf(c.body)).find((e) => e.length > 0) || [];
        }
        const words = edits.length ? edits.map(forTerminal).join('; ') : WORDS_NOT_KEPT;
        const at = state.at === null ? NaN : Date.parse(state.at);
        rows.push(`${EDIT_LEAD}#${issue.number}  ${collapse(words, 200)}${Number.isNaN(at) ? '' : ` · open ${ageText(ms - at)}`}`);
      }
      if (keptFault !== null) rows.push(`  (${KEPT_FILE} could not be read: ${collapse(keptFault, 60)}; its words were looked for in the comments)`);
      return { repo, rows, more: listed.more };
    } catch (err) {
      if (err && READ_FAULTS.has(err.name)) return { repo, error: collapse(err.message, 200) };
      throw err;
    }
  });
}

// One line per given-back item, in issue order, drawn so its `#` stands at the column the count line's words start at.
function givenBackLines(items) {
  return items.filter((it) => it.reason === 'given-back').map((it) => {
    const read = readGivenBack(it.givenBack);
    let detail = 'given back (its comment no longer reads as written)';
    if (read) {
      let needs = read.station === 'Plan' ? 'large' : 'proved large'; // a plan given back as large proved nothing at Build
      if (read.need !== 'large') {
        let words = '';
        if (read.words !== null) words = read.words === `(${NO_READING})` ? ` ${read.words}` : ` (${read.words})`;
        needs = `needs ${NEED_LABELS[read.need]}${words}`;
      }
      detail = `at ${read.station} · ${needs} · ${read.points} points`;
    }
    return `${'  given back'.padEnd(COUNT_LEAD.length)}#${it.number}  ${detail}`;
  });
}

// `engine status --not-taken`: one line per session-lane item -> { lines, code }
function notTakenLines({ dir, github, now, machine, proc, identity: ident = null, release = loadRelease({ process: proc }) }) {
  const noToken = ident ? ident.noToken : new Set();
  const repos = paths.readRepositories(dir).filter((r) => !noToken.has(r));
  const lines = [...(ident ? ident.setup : [])]; // a repository skipped for having no token is said first, as bare status says it
  const head = lines.length;
  let code = ident ? ident.code : 0;
  for (const b of doorRows({ github, dir, repos, now, machine, proc, release })) {
    if (b.error !== undefined) {
      code = 1;
      lines.push(`  ${b.repo} (could not be read: ${b.error})`);
      continue;
    }
    for (const it of b.items) lines.push(row(label({ repo: b.repo, number: it.number }), door.REASON_WORDS[it.reason]));
    if (b.more) lines.push(`  ${b.repo}: ${MORE_LINE.trim()}`);
  }
  return { lines: lines.length > head ? lines : [...lines, NONE], code };
}

// The GitHub identity, as the lines after the header and the lines that open the floor (#6457). It reads the identity file,
// the token files' metadata and the report, never waits and writes nothing. `login` (keychain path) names the fixed token's
// account, `keychainHolds` says whether the keychain holds the item, `text` is claim.KEYCHAIN_TEXT (the one file that names it).
// -> { github, setup, noToken (the repositories with no token, which no GitHub read is made for), code, hub (the hub chosen:
//    a repository off the list has no token either) }
function identityLines({ dir, now, repos, host, source, login, keychainHolds, text }) {
  const setup = [];
  const noToken = new Set();
  if (source !== 'hub') {
    let code = 0;
    let head;
    try { head = text.fixed(login()); } catch (err) {
      code = 1;
      head = `github: fixed token from the keychain (its login could not be read: ${collapse(err.message, 200)})`;
    }
    const github = [head];
    if (identity.unusedTokens(dir, { now }) > 0) github.push(text.unused);
    return { github, setup, noToken, code };
  }
  const invalid = identity.read(dir).invalid;
  if (invalid) {
    const first = identity.tokenFor(dir, { host, slug: repos[0] || 'none/none', now });
    setup.push(`setup: ${first.none.text}`);
    return { github: ['github: no identity · github-identity.json does not validate'], setup, noToken: new Set(repos), code: 0, hub: true };
  }
  const ms = files.msOf(now);
  // a hand-edited entry that is not owner/name has no token file: its own "cannot be used" line, never a thrown error
  const tokenOf = (repo) => {
    try { return identity.tokenFor(dir, { host, slug: repo, now: ms }); } catch (err) {
      if (!err || err.code !== 'ENGINE_REPOSITORIES_INVALID') throw err;
      const text = `the GitHub token file for ${collapse(repo, 100)} cannot be used: it is not owner/name. Fix or remove its line in repositories.json.`;
      return { none: { reason: 'general', text, row: text } };
    }
  };
  const rows = repos.map((repo) => ({ repo, got: tokenOf(repo) }));
  const first = rows.find((r) => r.got.token !== undefined);
  const word = (r) => {
    if (r.got.token !== undefined) return `good for ${Math.floor((Date.parse(r.got.expiresAt) - ms) / 60000)} min`;
    return `no token: ${r.got.none.row}`;
  };
  for (const r of rows) {
    if (r.got.token === undefined) { noToken.add(r.repo); setup.push(`setup: ${r.got.none.text}`); } else if (r.got.missing.length) setup.push(`setup: ${identity.missingText(r.repo, r.got.missing)}`);
  }
  const base = first ? `github: ${first.got.login} · token from the hub` : 'github: token from the hub';
  let github;
  if (rows.length === 1) github = [`${base} · ${rows[0].repo} ${rows[0].got.token !== undefined ? word(rows[0]) : 'has no token'}`];
  else {
    const width = Math.max(0, ...rows.map((r) => r.repo.length));
    github = [base, ...rows.map((r) => `  ${r.repo.padEnd(width)}   ${word(r)}`)];
  }
  if (keychainHolds() === true) setup.push(text.beside);
  return { github, setup, noToken, code: 0, hub: true };
}

// -> { lines, code }: code 1 when something could not be read. `identity`: identityLines' answer, when the caller has one.
function statusLines({ dir, github, now, env = {}, bootId = null, alive, machine, proc, identity: ident = null, picked: ownPicked = false }) {
  const account = events.accountName(env);
  const live = engineRunning({ dir, bootId, alive, now });
  // a running engine's own record of how it picks accounts (#6561) beats this terminal's verdict (`ownPicked`); with none,
  // the terminal's verdict stands and the header says so
  const recorded = live.accounts;
  const picked = recorded ? recorded.picked : ownPicked;
  // `picked`: the account is chosen per step (cc-router), so the allowance file is not read
  const allowance = picked ? null : readAllowance({ dir, now, account });
  const room = allowance && allowance.ok ? roomFor(allowance.file) : { ok: false };
  const log = eventsOf(dir);
  // the newest `started` event carries the account its step's worker ran under, for every item, including a step whose
  // checkpoint worker record is already cleared
  const lastStarted = log.filter((e) => e.kind === 'started').pop();
  const accountSegment = picked
    ? [`account picked per step · last step: ${lastStarted && typeof lastStarted.account === 'string' ? collapse(lastStarted.account, 60) : 'none yet'}`]
    : [
      `account ${collapse(account.name, 60)}`,
      allowance.ok
        ? `room above your reserve: ${points(allowance.file.weeklyLeft - allowance.file.reserve.weekly)} weekly points, ${points(allowance.file.fiveHourLeft - allowance.file.reserve.fiveHour)} five-hour points`
        : 'room above your reserve: unknown',
    ];
  if (!recorded) accountSegment[accountSegment.length - 1] += NOT_RECORDED;
  const header = [
    `engine ${version()}`,
    live.running ? `running since ${hhmm(live.owner && live.owner.since)}${live.silentSince ? `, silent since ${hhmm(live.silentSince)}` : ''}` : 'not running',
    ...accountSegment,
  ].join(' · ');

  const repos = paths.readRepositories(dir);
  const damaged = new Set();
  const cps = checkpoint.readItems(dir, damaged);
  const waits = events.readWaiting(dir);
  const paused = pause.readPause(dir);
  // read from each held item's issue, only when a line says the count: paused, or no engine running
  const noToken = ident ? ident.noToken : new Set();
  const readable = repos.filter((r) => !noToken.has(r)); // no GitHub read is made for a repository with no token
  const waiting = paused || !live.running ? pause.answersWaiting(dir, () => github) : { items: [], unread: [] };
  // an item of a repository with no token cannot be read: its setup line says so, so no "could not be read" line repeats it.
  // On the hub path a repository taken off the list is one: the agent brings it no token.
  const tokenless = (repo) => noToken.has(repo) || Boolean(ident && ident.hub && !repos.includes(repo));
  waiting.unread = waiting.unread.filter((u) => { const it = itemOf(u.item); return !(it && tokenless(it.repo)); });
  const answers = waiting.items;
  let code = waiting.unread.length || (ident && ident.code) ? 1 : 0;

  // the quiet floor, in order
  const cards = cardLines(github, readable, proc);
  if (cards.failed) code = 1;
  const bad = damagedLines(dir, damaged);
  if (bad.length) code = 1;
  const floor = [...(ident ? ident.setup : []), ...bad];
  // a failing repository's wait (scope base:{repo}) is printed as its block from bases.json, in the wait's place; the block counts as a floor line
  const failingBases = Object.entries(baseState.readBases(dir).repos).filter(([, e]) => e && typeof e === 'object' && e.failing && typeof e.failing === 'object').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [repo, entry] of failingBases) floor.push(...baseState.failingBlock(repo, entry.failing, baseState.itemsHeld(dir, repo)));
  const cut = (l) => (l.startsWith('setup: ') ? `setup: ${collapse(l.slice('setup: '.length), 300)}` : l); // a waiting line is cut at 300: compare on that form
  for (const key of Object.keys(waits).sort()) {
    if (!waits[key].event || waits[key].event.reason !== 'setup' || key.startsWith('base:')) continue;
    const prefix = Object.keys(SETUP_REMEDIES).find((p) => key.startsWith(p));
    const line = `setup: ${collapse(waits[key].event.text, 300)}${prefix ? `. ${SETUP_REMEDIES[prefix]}` : ''}`;
    if (!floor.some((l) => cut(l) === line)) floor.push(line);
  }
  floor.push(...cards.setup, ...cards.off);
  // #6668: the loop admits no new item while a worker cannot log in. Said only for a wait the loop would count: a repository on
  // repositories.json, with a token; a card off hides nothing, as a held item there is still handed a turn (the loop's own gate also reads GitHub, which a status never does)
  const noLogin = loginWaitOf(dir, (repo) => readable.includes(repo));
  if (noLogin) floor.push(`not admitting new items: a worker could not log in on account ${collapse(noLogin.account, 60)} (${collapse(noLogin.repo, 100)}#${noLogin.item})`);
  if (paused) floor.push(...pause.pauseLines(paused, { answers: answers.length, home: env.HOME }));
  if (!picked && (!allowance.ok || !room.ok)) floor.push(waitingText(allowance, account));
  for (const repo of repos) {
    const k = cps.filter((cp) => checkpoint.waitsForYou(cp) && cp.item.startsWith(`${repo}#`)).length; // admit's own count
    if (k >= proc.waitingForYou) floor.push(`not admitting in ${collapse(repo, 100)}: ${k} questions wait for you`);
  }
  if (!live.running) {
    const numbers = answers.map((a) => `#${itemOf(a).number}`);
    let tail = '';
    if (numbers.length === 1) tail = ` · 1 answer waits on ${numbers[0]} and is carried out when one next runs`;
    else if (numbers.length > 1) tail = ` · ${numbers.length} answers wait on ${numbers.join(', ')} and are carried out when one next runs`;
    floor.push(`no engine is running on this machine${live.silentSince ? `, silent since ${hhmm(live.silentSince)}` : ''}${tail}`);
  }
  floor.push(...pause.unreadLines(waiting.unread));
  if (floor.length === 0) floor.push('setup: complete');

  // the sections
  const tokenKeys = Object.keys(waits).sort().filter((k) => k.startsWith('item:') && waits[k].event && waits[k].event.reason === 'tokens');
  const tokenItems = new Set(tokenKeys.map((k) => k.slice('item:'.length)));
  const working = [];
  const you = [];
  // a part of an order, by its admit plan, ends its working row with the order's number
  const orderCell = (it) => {
    let plan = null;
    try { plan = checkpoint.readAdmit(checkpoint.itemDir(dir, it.repo.slice(it.repo.indexOf('/') + 1), it.number)); } catch { return []; } // a damaged admit.json: no cell
    return plan && plan.order && Number.isInteger(plan.order.number) ? [`a part of order #${plan.order.number}`] : [];
  };
  for (const cp of cps) {
    const it = itemOf(cp.item);
    const name = label(it);
    if (cp.verdict === 'accept' && cp.afterAccept) continue; // accepted, its window open: nothing for the maintainer, nothing running
    if (checkpoint.takingOut(cp) && !cp.verdict) { // a take-out under way: the engine's own work, not a question
      working.push(row(name, `taking out at Accept: ${collapse(cp.takeOut.step, 20)}${Number.isInteger(cp.takeOut.pr) ? ` · revert pull request #${cp.takeOut.pr}` : ''}`, ...orderCell(it)));
      continue;
    }
    if (cp.held) {
      const held = lastOf(log, 'held', it);
      const station = held && typeof held.station === 'string' ? held.station : cp.last.station;
      you.push(row(name, `held at ${collapse(station, 40)}   ${collapse(cp.held.reason, 80).replace(/-/g, ' ')}, since ${hhmm(held ? held.at : cp.at)}`));
      continue;
    }
    // a tested or reviewed item is not worked here unless it is at a Merge step still to run; one waiting at Accept is not
    if (((cp.tested === true || cp.reviewed === true) && !atMerge(cp)) || tokenItems.has(cp.item)) continue;
    const ours = live.running && cp.engine && live.owner && cp.engine.pid === live.owner.pid && lock.sameBoot(cp.engine.bootId, live.owner.bootId);
    if (cp.worker && ours) {
      // the deputy's call writes no `started` event: its own start is on the worker record, and it has no due time
      const own = cp.worker.step === 'deputy.call';
      const started = own ? { at: cp.worker.started } : lastOf(log, 'started', it);
      working.push(row(name, cp.route === 'medium' && cp.worker.step === 'build.task' ? taskStep(dir, it, cp) : collapse(cp.worker.step, 60).replace('.', ' · '), `try ${cp.worker.try}`, own ? `started ${hhmm(started.at)}` : `started ${hhmm(started && started.at)}, due by ${hhmm(started && started.due)}`, ...orderCell(it)));
    } else if (ours) {
      working.push(row(name, 'test · affected', 'running', ...orderCell(it)));
    } else {
      const phase = phaseOf(cp);
      working.push(row(name, cp.route === 'medium' && TASK_PHASES.has(phase) ? taskStep(dir, it, cp) : NEXT_STEP[phase] || phase, 'at its checkpoint', ...orderCell(it)));
    }
  }
  for (const p of pendingAccepts({ dir, now, checkpoints: cps, events: log })) you.push(row(label(itemOf(p.item)), `waiting at Accept, since ${hhmm(p.since)}${p.ageMs === null ? '' : ` (${ageText(p.ageMs)})`}`));
  const tokens = tokenKeys.map((k) => { const it = itemOf(k.slice('item:'.length)); return it ? row(label(it), `since ${hhmm(waits[k].since)}`) : null; }).filter(Boolean);
  const id = lock.readMachineId(dir); // read once for this call: the claims, the door and the waits rows
  const claimed = claimedRows({ github, dir, repos: readable, held: new Set(cps.map((cp) => cp.item)), damaged, now, machine, id });
  if (claimed.failed) code = 1;
  const claimedLines = claimed.rows;
  const doorBlocks = doorRows({ github, dir, repos: readable, now, machine, proc, id });
  if (doorBlocks.some((b) => b.error !== undefined)) code = 1;
  const yoursBlocks = yoursRows({ github, dir, repos: readable, now, checkpoints: cps });
  if (yoursBlocks.some((b) => b.error !== undefined)) code = 1;
  const placing = { github, cps, log, now, machine, id, memo: new Map() }; // the memo lives for this call only
  const waitRows = [];
  for (const b of doorBlocks) {
    for (const it of b.waits || []) {
      const said = waitText({ ...placing, slug: b.repo }, it.on);
      if (said.unknown) code = 1;
      waitRows.push(row(label({ repo: b.repo, number: it.number }), said.text));
    }
  }

  const closedRows = readClosedOrders(dir).map((o) => row(label({ repo: o.repo, number: o.number }), `${o.parts} of ${o.parts} parts merged · closed ${o.closedAt.slice(0, 10)}`));
  const section = (title, list) => ['', title, ...(list.length ? list : [NONE])];
  const lines = [header, ...(ident ? ident.github : []), ...floor, ...section(SECTIONS.working, working), ...(waitRows.length ? section(SECTIONS.waits, waitRows) : []), ...(closedRows.length ? section(SECTIONS.closed, closedRows) : []), ...section(SECTIONS.tokens, tokens), ...section(SECTIONS.you, you), ...section(SECTIONS.claimed, claimedLines)];
  for (const b of doorBlocks) {
    const y = yoursBlocks.find((x) => x.repo === b.repo);
    const yoursLines = ['', YOURS_TITLE, ...(y.error !== undefined ? [`  (could not be read: ${y.error})`] : [...(y.rows.length ? y.rows : [`${EDIT_LEAD}none`]), ...(y.more ? [MORE_LINE] : [])])];
    if (b.error !== undefined) {
      lines.push('', `not with the engine · ${b.repo}`, `  (could not be read: ${b.error})`, '', `${pullWait.HEADING} · ${b.repo}`, `  (could not be read: ${b.error})`, ...yoursLines);
      continue;
    }
    let last = null; // with no item waiting, no claim is read
    if (b.items.length > 0) {
      try { last = pullWait.lastSessionClaim(github, b.repo, { now }); } catch (err) {
        if (!err || !READ_FAULTS.has(err.name)) throw err;
        last = { error: collapse(err.message, 200) };
        code = 1;
      }
    }
    lines.push('', `not with the engine · ${b.repo}`, ...doorCountLines(b.items), ...givenBackLines(b.items), pullWait.summaryLine({ items: b.items, last, now }), ...(b.more ? [MORE_LINE] : []));
    lines.push('', ...pullWait.blockLines({ repo: b.repo, items: b.items, last, engineRelease: version(), now }), ...(b.more ? [MORE_LINE] : []));
    lines.push(...yoursLines);
  }
  return { lines, code };
}

// `engine status --order N` (#7026): the door's verdict today for every part of an order, read only -> { lines, code }.
// Each part is read with the line's marks taken as met (open, `ready`, granted, no claim, nothing blocking) to give the lane it would
// get; what holds it today (a claim, not `ready`, no grant, a blocking part) is said after it. Nothing is written.
const SIZE_WORDS = Object.freeze({ 'size:low': 'small', 'size:medium': 'medium', 'size:high': 'large' });
const HEADINGS = Object.freeze({ engine: "the engine's", session: "the session lane's", merge: 'will stop at Merge' });
const sizeWord = (labels) => { const k = Object.keys(SIZE_WORDS).find((l) => labels.includes(l)); return k ? SIZE_WORDS[k] : null; };

function orderLines({ dir, github, now, machine, proc, slug, number, longForm = false, id = lock.readMachineId(dir), release = loadRelease({ process: proc }) }) {
  const shown = (repo, n) => (repo === slug && !longForm ? `#${n}` : `${repo} #${n}`);
  const name = shown(slug, number);
  let listed;
  try { listed = listParts({ github, slug, number }); } catch (err) {
    if (err && READ_FAULTS.has(err.name)) return { lines: [`order ${name} could not be read (${collapse(err.message, 200)})`], code: 1 };
    throw err;
  }
  if (listed.missing) return { lines: [`${name}: no such issue`], code: 1 };
  if (listed.none) return { lines: [`${name} is not an order: it has no parts`], code: 1 };
  const clients = new Map(); // one client, with its own file cache, per repository
  const clientOf = (repo) => {
    if (!clients.has(repo)) clients.set(repo, door.cachedFiles(repo === slug || typeof github.for !== 'function' ? github : github.for(repo)));
    return clients.get(repo);
  };
  const settings = new Map();
  const permissions = new Map(); // repo -> (login -> permission): a right in one repository says nothing of another
  const permissionsOf = (repo) => {
    if (!permissions.has(repo)) permissions.set(repo, new Map());
    return permissions.get(repo);
  };
  const lanes = { engine: [], session: [], merge: [] };
  const guarded = [];
  let code = 0;
  for (const part of listed.parts) {
    const partLabel = shown(part.repo, part.number);
    try {
      const client = clientOf(part.repo);
      if (!settings.has(part.repo)) settings.set(part.repo, door.readSetting(client, part.repo));
      const setting = settings.get(part.repo);
      if (setting.settingUnread) { // an unreadable policy file is not "the line is absent": no verdict is guessed
        code = 1;
        lanes.session.push(`${partLabel} could not be read`);
        continue;
      }
      const got = door.gatherDoor({ github: client, slug: part.repo, number: part.number, permissions: permissionsOf(part.repo), host: machine, machine: id, now, process: proc, release, policy: setting.flat, everything: true });
      const { facts } = got;
      const met = { ...facts, claim: 'none', granted: true, blockedBy: [], issue: { ...facts.issue, state: 'OPEN', labels: [...new Set([...facts.issue.labels, LABELS.READY])] } };
      const v = door.verdict(met, release);
      const labels = facts.issue.labels;
      let text;
      if (v.verdict === 'engine') text = [sizeWord(labels) || 'small', ...(facts.keyFiles.length === 0 ? ['names no key files'] : [])].join(', ');
      else text = v.reason === 'not-small' ? sizeWord(labels) || door.REASON_WORDS[v.reason] : door.REASON_WORDS[v.reason];
      const holds = [];
      if (part.state === 'CLOSED') {
        const merged = mergedState({ github: client, ref: { repo: part.repo, number: part.number } });
        if (merged === 'unreadable') code = 1;
        if (merged === 'merged') holds.push('merged');
        else if (merged === 'unreadable') holds.push('merged state could not be read');
        else holds.push('closed');
      } else {
        if (facts.claim !== 'none') holds.push('claimed'); // this machine's own claim holds it here as well
        if (!labels.includes(LABELS.READY)) holds.push('not ready');
        else if (!facts.granted) holds.push('no grant');
        // not in line, the door reads no blocker: the one it will meet once it is ready is read here
        let held = [];
        if (facts.blockedBy.length) held = got.waits;
        else if (facts.setting.wider && !labels.includes(LABELS.READY)) held = waitsOn({ github: client, slug: part.repo, issue: got.issue });
        if (held.some((h) => h.unreadable && !h.symbolic)) code = 1; // a blocker whose state cannot be read is a state unknown, as the waits rows count it; a part not filed yet is not
        const blocking = facts.blockedBy.length ? facts.blockedBy : held.map((h) => h.text);
        if (blocking.length) holds.push(`waits for ${refsText(blocking)}`);
        if (facts.keyFiles.some((f) => matchesAny(f, guardedGlobs(got.card)))) guarded.push(partLabel);
      }
      lanes[v.verdict === 'engine' ? 'engine' : 'session'].push(`${partLabel} ${[text, ...holds].join(', ')}`);
    } catch (err) {
      if (!err || !READ_FAULTS.has(err.name)) throw err;
      code = 1;
      lanes.session.push(`${partLabel} could not be read`);
    }
  }
  if (guarded.length) lanes.merge.push(`${refsText(guarded)} ${guarded.length === 1 ? 'names a guarded path in its key files' : 'name a guarded path in their key files'}: yours to read`);
  const count = listed.parts.length;
  const lines = [`order ${name} · ${count} ${count === 1 ? 'part' : 'parts'} · the door's verdict today`];
  for (const k of ['engine', 'session', 'merge']) lines.push(`  ${HEADINGS[k].padEnd(26)}${lanes[k].length ? lanes[k].join(' · ') : 'none'}`);
  return { lines, code };
}

module.exports = { statusLines, identityLines, doorRows, yoursRows, doorCountLines, givenBackLines, notTakenLines, orderLines, refsText, USAGE_STATUS, USAGE_ORDER };
