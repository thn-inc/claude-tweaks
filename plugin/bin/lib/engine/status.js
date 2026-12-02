'use strict';
// `engine status` (#6388): what this machine's engine holds, why it starts nothing (the quiet floor), and the issues it
// claimed that no checkpoint here accounts for. It reads and prints; it writes nothing, and it never takes the lock or
// creates a file: `machine-id` is read as text and tested, never through lock.machineId (which creates it).
const path = require('node:path');
const files = require('./files');
const { collapse } = files;
const paths = require('./paths');
const events = require('./events');
const lock = require('./lock');
const claim = require('./claim');
const checkpoint = require('./checkpoint');
const pause = require('./pause');
const issues = require('./issues');
const { engineRunning } = require('./liveness');
const { readAllowance, roomFor, waitingText } = require('./allowance');
const { parseEventLines, parseProjectCard } = require('./shapes');
const { normalise, conventionLimit } = require('./conventions');
const { CARD_PATH } = require('./admit');
const { atMerge } = require('./merge');
const { SETUP_REMEDIES } = require('./loop-setup');
const { pendingAccepts, ageText } = require('./accept');

const { itemOf, phaseOf } = checkpoint;
const USAGE_STATUS = 'usage: engine status';
const PLUGIN_JSON = path.join(__dirname, '..', '..', '..', '.claude-plugin', 'plugin.json');
const NEXT_STEP = Object.freeze({ workspace: 'schedule · workspace', implement: 'build · implement', checks: 'build · commit', test: 'test · affected', review: 'review · read', route: 'review · read', open: 'merge · open', ci: 'merge · ci', facts: 'merge · facts', land: 'merge · land', 'clean-up': 'merge · clean-up' });
const NONE = '  (none)';
const SECTIONS = Object.freeze({
  working: 'working',
  tokens: 'waiting for tokens',
  you: 'waiting for you · answer in a comment on the issue, as its first line',
  claimed: 'claimed by the engine, with no checkpoint on this machine',
});

const { hhmm } = files;
const points = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const row = (...cells) => `  ${cells.join('   ')}`;
const label = (it) => `${it.repo} #${it.number}`;

function version() {
  try { return JSON.parse(files.readText(PLUGIN_JSON)).version; } catch { return 'unknown'; }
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
      const found = github.fileAtMain(repo, CARD_PATH);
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
function claimedRows({ github, dir, repos, held, damaged, now, machine }) {
  const id = lock.readMachineId(dir); // the id this machine's claims carry, if the engine has ever run here; never created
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

// -> { lines, code }: code 1 when something could not be read.
function statusLines({ dir, github, now, env = {}, bootId = null, alive, machine, proc }) {
  const account = events.accountName(env);
  const live = engineRunning({ dir, bootId, alive, now });
  const allowance = readAllowance({ dir, now, account });
  const room = allowance.ok ? roomFor(allowance.file) : { ok: false };
  const header = [
    `engine ${version()}`,
    live.running ? `running since ${hhmm(live.owner && live.owner.since)}${live.silentSince ? `, silent since ${hhmm(live.silentSince)}` : ''}` : 'not running',
    `account ${collapse(account.name, 60)}`,
    allowance.ok
      ? `room above your reserve: ${points(allowance.file.weeklyLeft - allowance.file.reserve.weekly)} weekly points, ${points(allowance.file.fiveHourLeft - allowance.file.reserve.fiveHour)} five-hour points`
      : 'room above your reserve: unknown',
  ].join(' · ');

  const repos = paths.readRepositories(dir);
  const damaged = new Set();
  const cps = checkpoint.readItems(dir, damaged);
  const log = eventsOf(dir);
  const waits = events.readWaiting(dir);
  const paused = pause.readPause(dir);
  // read from each held item's issue, only when a line says the count: paused, or no engine running
  const waiting = paused || !live.running ? pause.answersWaiting(dir, () => github) : { items: [], unread: [] };
  const answers = waiting.items;
  let code = waiting.unread.length ? 1 : 0;

  // the quiet floor, in order
  const cards = cardLines(github, repos, proc);
  if (cards.failed) code = 1;
  const floor = damagedLines(dir, damaged);
  if (floor.length) code = 1;
  for (const key of Object.keys(waits).sort()) {
    if (!waits[key].event || waits[key].event.reason !== 'setup') continue;
    const prefix = Object.keys(SETUP_REMEDIES).find((p) => key.startsWith(p));
    floor.push(`setup: ${collapse(waits[key].event.text, 300)}${prefix ? `. ${SETUP_REMEDIES[prefix]}` : ''}`);
  }
  floor.push(...cards.setup, ...cards.off);
  if (paused) floor.push(...pause.pauseLines(paused, { answers: answers.length, home: env.HOME }));
  if (!allowance.ok || !room.ok) floor.push(waitingText(allowance, account));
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
  for (const cp of cps) {
    const it = itemOf(cp.item);
    const name = label(it);
    if (checkpoint.takingOut(cp) && !cp.verdict) { // a take-out under way: the engine's own work, not a question
      working.push(row(name, `taking out at Accept: ${collapse(cp.takeOut.step, 20)}${Number.isInteger(cp.takeOut.pr) ? ` · revert pull request #${cp.takeOut.pr}` : ''}`));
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
      const started = lastOf(log, 'started', it);
      working.push(row(name, collapse(cp.worker.step, 60).replace('.', ' · '), `try ${cp.worker.try}`, `started ${hhmm(started && started.at)}, due by ${hhmm(started && started.due)}`));
    } else if (ours) {
      working.push(row(name, 'test · affected', 'running'));
    } else {
      const phase = phaseOf(cp);
      working.push(row(name, NEXT_STEP[phase] || phase, 'at its checkpoint'));
    }
  }
  for (const p of pendingAccepts({ dir, now, checkpoints: cps, events: log })) you.push(row(label(itemOf(p.item)), `waiting at Accept, since ${hhmm(p.since)}${p.ageMs === null ? '' : ` (${ageText(p.ageMs)})`}`));
  const tokens = tokenKeys.map((k) => { const it = itemOf(k.slice('item:'.length)); return it ? row(label(it), `since ${hhmm(waits[k].since)}`) : null; }).filter(Boolean);
  const claimed = claimedRows({ github, dir, repos, held: new Set(cps.map((cp) => cp.item)), damaged, now, machine });
  if (claimed.failed) code = 1;
  const claimedLines = claimed.rows;

  const section = (title, list) => ['', title, ...(list.length ? list : [NONE])];
  const lines = [header, ...floor, ...section(SECTIONS.working, working), ...section(SECTIONS.tokens, tokens), ...section(SECTIONS.you, you), ...section(SECTIONS.claimed, claimedLines)];
  return { lines, code };
}

module.exports = { statusLines, USAGE_STATUS };
