'use strict';
// What every phase of the step machine shares (#6384): the state of one item's run, its moves, its waits, its holds, and
// what a stop of the engine means to all of them. run-item.js and step-start.js are the callers.
//
// A stop. Every phase but the worker, the test command and the minute's wait is synchronous, and an await that resolves at
// once runs microtasks only, so a signal's handler cannot run inside them and `signal.aborted` stays false. `stopped` lets
// the event loop take two whole turns (one can end in the turn it began in, before the loop polled) and then reads the
// signal. It is asked before every phase, before every launch, and before anything is called a fault of the setup: a
// terminal's Ctrl-C reaches a git or gh child too, and its death must not be read as one. A stop wins over a setup wait.
//
// Text. A `waiting` or `held` event's text holds no path of this machine: the engine's folder reads `<engine folder>`, the
// home directory `~`, and what is left of either where a lower module cut its text (`...`) is dropped.
const os = require('node:os');
const path = require('node:path');
const checkpoint = require('./checkpoint');
const events = require('./events');
const shapes = require('./shapes');
const holds = require('./holds');
const about = require('./about');
const deputyRule = require('./deputy-rule');
const pulls = require('./pulls');
const { allowanceWait } = require('./allowance');
const { askPicker } = require('./account-pick');
const { msOf, collapse, printable } = require('./files');
const { canonicalRealpath } = require('../path-guard');
const { buildGrant, noticeNotCounted } = require('./admin-labels');
const { LABELS } = require('../issues/record-vocabulary');

const { IMPLEMENT, TASK } = shapes.STEPS;
const MACHINE = 'machine';

// A fault of the setup found by a phase; runItem makes it a `waiting` `setup`, at the step it names.
class SetupFault extends Error {
  constructor(message, where, { suffix } = {}) {
    super(message);
    this.where = where;
    if (suffix) this.suffix = suffix;
  }
}

// What a wait for a push GitHub refused ends with: where the way out is written.
const PUSH_REFUSED_SUFFIX = ' See docs/engine-setup.md, "A push GitHub refuses".';

const messageOf = (err) => (err && err.message ? err.message : String(err));

// The text with this machine's paths named, longest root first (a home may hold the engine's folder).
function pathScrubber(dir, { engineFolder = true } = {}) {
  const roots = [];
  let home = '';
  try { home = os.homedir(); } catch { /* none to strip */ }
  for (const [root, name] of [...(engineFolder ? [[dir, '<engine folder>']] : []), [home, '~']]) {
    let real = root;
    try { real = canonicalRealpath(root); } catch { /* not there yet */ }
    for (const form of new Set([root, real])) {
      if (form.length > 1) roots.push([form, new RegExp(`${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-])`, 'g'), name]);
    }
  }
  roots.sort((a, b) => b[0].length - a[0].length);
  // The end of `part` that is the beginning of a root, at least two characters of it, dropped.
  const uncut = (part) => {
    let n = 0;
    for (const [form] of roots) for (let k = Math.min(form.length - 1, part.length); k > Math.max(n, 1); k--) if (part.endsWith(form.slice(0, k))) n = k;
    return part.slice(0, part.length - n);
  };
  return (text) => {
    const parts = String(text).split('...');
    const whole = parts.map((p, i) => (i < parts.length - 1 ? uncut(p) : p)).join('...');
    return roots.reduce((t, [, re, name]) => t.replace(re, () => name), whole);
  };
}

function makeState({ ctx, deps, signal }) {
  const account = ctx.account && typeof ctx.account === 'object' ? ctx.account : { name: ctx.account, source: null };
  const itemDir = checkpoint.itemDir(ctx.dir, ctx.slug.split('/')[1], ctx.number);
  const bootId = typeof deps.bootId === 'function' ? deps.bootId() : (deps.bootId === undefined ? null : deps.bootId);
  const s = {
    ctx, deps, signal, dir: ctx.dir, slug: ctx.slug, number: ctx.number, where: `${ctx.slug}#${ctx.number}`,
    itemDir, workDir: path.join(itemDir, 'work'), outDir: path.join(itemDir, 'workers'),
    settingsDir: deps.settingsDir || path.join(ctx.dir, 'settings'), proc: ctx.process, who: account, account: account.name,
    exec: deps.exec, github: ctx.github, machine: ctx.machine || deps.machine || os.hostname(), machineId: ctx.machineId,
    pid: deps.pid, bootId, alive: deps.alive, scrub: pathScrubber(ctx.dir), sayScrub: pathScrubber(ctx.dir, { engineFolder: false }),
    // the Build visit's open package folders (run-item.js's Build install, #6705); null until Build installs, closed by
    // step-start.js's closeBuildPackages
    buildPackages: null,
  };
  s.say = (text) => { if (deps.print) deps.print(collapse(`#${ctx.number}  ${text}`, 300)); };
  // a line that already names its item, spacing and all (admin-labels' notice, whose parts are cut one by one); `permissions`
  // lives as long as this run's turn, while what was already said lives as long as the process (admin-labels' moduleSeen)
  s.sayLine = (text) => { if (deps.print) deps.print(text); };
  s.permissions = new Map();
  s.now = () => msOf(ctx.now);
  s.installed = `${ctx.process.process}@${ctx.process.version}`;
  s.step = shapes.workerSteps(ctx.process).get(`${IMPLEMENT.station}.${IMPLEMENT.step}`);
  return s;
}

// The state of `auto:build` on the item (admin-labels.buildGrant), its not-counted change printed once; throws GithubError when
// a labeler's permission cannot be read. Every build-grant read of a run goes through here.
function buildGrantOf(s) {
  const state = buildGrant({ github: s.github, slug: s.slug, number: s.number, permissions: s.permissions });
  noticeNotCounted(s.sayLine, s.number, LABELS.AUTO_BUILD, state);
  return state;
}

const at = (s) => ({ exec: s.exec, github: s.github, workDir: s.workDir });
const ev = (s, fields) => ({ repo: s.slug, item: s.number, ...fields });
const stepWord = (where) => `${where.station} · ${where.step}`;
// A step's words padded to the 21-character column the step lines print in.
const stepColumn = (where) => stepWord(where).padEnd(21);

// The commit's subject, and the pull request's and the squash commit's title: at most 120 characters, the issue's title cut,
// never the issue number after it.
function commitMessage(s) {
  const suffix = `(#${s.number})`;
  return `${collapse(checkpoint.readAdmit(s.itemDir).issue.title, 120 - suffix.length - 1)} ${suffix}`.trim();
}

// ---- a stop of the engine ----

const turn = () => new Promise((resolve) => { setImmediate(resolve); });
async function stopped(signal) {
  if (!signal) return false;
  if (!signal.aborted) { await turn(); await turn(); }
  return signal.aborted;
}
const stopReason = (signal) => (signal && signal.reason === 'pause' ? 'pause' : 'engine-restart');
const interruptedEnd = (s, taken = true) => ({ end: 'interrupted', reason: stopReason(s.signal), taken });

// ---- moves ----

// One move: the checkpoint is read from disk first, so a stale copy is never written back (runBuild writes `starts`).
function mv(s, patch, event) {
  return checkpoint.move({ dir: s.dir, itemDir: s.itemDir, checkpoint: checkpoint.readCheckpoint(s.itemDir), patch, event: ev(s, event), now: s.ctx.now, account: s.account });
}
// The checkpoint alone, for the writes that carry no event.
function put(s, patch) {
  return checkpoint.writeCheckpoint(s.itemDir, checkpoint.bump(checkpoint.readCheckpoint(s.itemDir), patch), s.ctx.now);
}
// `engine` says who runs a worker step or Test; `bootId` stays when `engine` is cleared: the boot the recorded processes are of.
const running = (s) => ({ engine: { pid: s.pid, bootId: s.bootId }, bootId: s.bootId });

// ---- waits ----

const scopeOf = (s, name) => (name === MACHINE ? MACHINE : name === 'repo' ? `repo:${s.slug}` : name === 'setup' ? `setup:${s.where}` : `item:${s.where}`);
function endWaits(s, ...names) {
  for (const n of names) events.endWait({ dir: s.dir, scope: scopeOf(s, n), now: s.ctx.now, account: s.account });
}

// The room the text keeps beside a suffix of the audience's own spelling (the printed line keeps real paths, so its suffix can be
// longer than the 300): 300 less the suffix, never under TEXT_FLOOR. A negative room made collapse cut from the wrong end, and a
// longer path must never leave less of the text; 200 is collapse's own default and holds the sentence and a first failing line
// (the printed line's final 300 cut in s.say then trims the tail of the suffix: a caller puts what must survive, a path, first).
const TEXT_FLOOR = 200;
const roomFor = (suffix) => Math.max(300 - suffix.length, TEXT_FLOOR);

// One `waiting` event per start of a wait (events.startWait), one printed line, and the run's result. `reason` is one of the
// vocabulary's; `scope` says whose wait it is: the machine's (no allowance), the repository's (questions, a fault of its
// setup) or the item's (tokens, a fault of the item's step). `where` is the step it waits at.
// The two are scrubbed differently on purpose (#6392): the event leaves the machine, so `scrub` hides the engine folder too;
// the printed line is for the person at this terminal, so `sayScrub` shortens only the home to `~` and keeps the real path
// to act on (the allowance file's, a setup fault's). Callers pass `text` unscrubbed for that reason.
// `suffix` ends the text after the cut (a push's own reason may be long): the words that say where the way out is written.
// `cause` and `agent` go on the event when given (a credential wait: which credential, and cc-router's agent's word);
// `record` goes beside the event in waiting.json (events.startWait). `account`, the picked one, replaces the engine's on the event.
// `replace`: startWait keeps an open wait of the same reason and cause as it is, so an open wait of the scope whose text or step
// differs is ended first and the new one written in its place (a new red base, a refused push; #6572); the same wait writes nothing.
function waitFor(s, reason, text, { scope, where, taken = true, suffix = '', cause, agent, record, account, replace = false } = {}) {
  if (!shapes.WAITING_REASONS.includes(reason)) throw new Error(`${reason} is not a waiting reason`);
  const mine = scope || (reason === 'no-allowance' ? MACHINE : reason === 'setup' ? 'setup' : 'item');
  const eventSuffix = s.scrub(suffix); // the suffix may name a path of this machine too (#6572)
  const one = collapse(s.scrub(text), roomFor(eventSuffix)) + eventSuffix;
  const fields = mine === MACHINE ? { repo: null, item: null } : mine === 'repo' ? { repo: s.slug, item: null } : { repo: s.slug, item: s.number };
  const causeField = cause !== undefined ? { cause } : {};
  const agentField = agent !== undefined ? { agent } : {};
  const accountField = account ? { account } : {}; // a wait inside a picked step names the picked account (#6556)
  // an open login wait (#6668) is ended before any other wait of its scope is written, so its marker never stays on another fault
  let open = events.readWaiting(s.dir)[scopeOf(s, mine)]; // read once: `replace` looks at the same wait
  if (open && open.login !== undefined && (!record || record.login === undefined)) { endWaits(s, mine); open = undefined; }
  if (replace) {
    const here = where || {};
    if (open && open.event && (open.event.text !== one || open.event.station !== here.station || open.event.step !== here.step)) endWaits(s, mine);
  }
  const wrote = events.startWait({ dir: s.dir, scope: scopeOf(s, mine), event: { kind: 'waiting', ...fields, ...(where || {}), reason, ...causeField, ...agentField, ...accountField, text: one }, now: s.ctx.now, account: s.account, record });
  // `healed`: the same wait's event, which a kill kept from the log, was appended now; it is said as a new one is
  if (wrote.written || wrote.healed || !s.deps.quietWaits) {
    const saidSuffix = s.sayScrub(suffix);
    s.say(`waiting (${reason}): ${collapse(s.sayScrub(text), roomFor(saidSuffix))}${saidSuffix}`);
  }
  return { end: 'waiting', reason, ...causeField, text: one, taken };
}

// A fault of the setup at the item's own step. A stop of the engine wins: what failed may have been stopped with it.
async function waitSetup(s, text, where, opts = {}) {
  if (await stopped(s.signal)) return interruptedEnd(s);
  return waitFor(s, 'setup', text, { where, ...opts });
}

// `where` is the step the item's `tokens` wait is at.
function allowanceGate(s, where = IMPLEMENT) {
  const wait = allowanceWait({ dir: s.dir, now: s.ctx.now, account: s.who });
  if (!wait) { endWaits(s, MACHINE, 'item'); return null; }
  if (wait.reason === 'tokens') { endWaits(s, MACHINE); return waitFor(s, 'tokens', wait.text, { scope: 'item', where }); }
  endWaits(s, 'item');
  return waitFor(s, 'no-allowance', wait.text, { scope: MACHINE });
}

// askPicker's answer as pickGate and peekPick both read it: -> { pick: { account, configDir } } | { none } (no account has
// room) | { fault } (any other answer).
function pickOf(got) {
  if (got.account !== undefined) return { pick: { account: got.account, configDir: got.configDir } };
  if (got.none !== undefined) return { none: got.none };
  return { fault: got.fault };
}

// The account a worker step runs on (#6556), asked where the allowance gate is: with no picker (no cc-router) it is that
// gate and the engine's own account. A picked account is `{ account, configDir }` for the launch only (`configDir` is
// null for the primary account); it is never written anywhere. `none` (no account has room) is the item's tokens wait at
// the step; any other failure is a setup wait naming it, its text unscrubbed (waitFor scrubs); a picker that throws or
// answers none of the three is one too, never an escape to the run's failure path. `model` is the one the step launches with.
// -> { gate: a result | null, pick: { account, configDir } | null }
async function pickGate(s, where, model) {
  const { picker } = s.deps;
  if (!picker) return { gate: allowanceGate(s, where), pick: null };
  const got = pickOf(await askPicker(picker, model));
  if (got.pick) {
    endWaits(s, MACHINE, 'item');
    return { gate: null, pick: got.pick };
  }
  // as allowanceGate does, each wait ends the one it supersedes first, so the item never has a tokens and a setup wait open
  if (got.none !== undefined) {
    endWaits(s, MACHINE, 'setup');
    return { gate: waitFor(s, 'tokens', `no account has room: ${got.none}`, { scope: 'item', where }), pick: null };
  }
  endWaits(s, MACHINE, 'item');
  return { gate: await waitSetup(s, `the account for this step could not be picked: ${got.fault}`, where), pick: null };
}

// The account a deputy call would run on (#6815), asked as pickGate asks it but read only: no wait is started, ended or
// written. -> { ok: true, pick: { account, configDir } | null } | { ok: false } (no account has room, a picker fault, or the
// allowance would wait).
async function peekPick(s, model) {
  const { picker } = s.deps;
  try {
    if (picker) {
      const got = pickOf(await askPicker(picker, model));
      return got.pick ? { ok: true, pick: got.pick } : { ok: false };
    }
    return allowanceWait({ dir: s.dir, now: s.ctx.now, account: s.who }) ? { ok: false } : { ok: true, pick: null };
  } catch {
    return { ok: false };
  }
}

// ---- holds and faults ----

// The event's text: the question, cut at a whole line when it is longer than this.
const HELD_EVENT_MAX = 4000;
function cutAtLine(text, max) {
  if (text.length <= max) return text;
  const lines = text.split('\n');
  let kept = lines[0].slice(0, max);
  for (const l of lines.slice(1)) {
    if (kept.length + 1 + l.length > max) break;
    kept += `\n${l}`;
  }
  return kept;
}

// A hold is one question posted on the issue (holds.js), asked before the move: a question that cannot be posted holds
// nothing. desc: { reason, where (IMPLEMENT when absent), found: [lines], checked, reading?, atFacts?, pr?, extra? (more
// fields of `held`) }. The checkpoint's `held.text` is the first found line; the event carries the whole question.
// `asking` names the question before it is posted and the move clears it: a kill between the two leaves a posted question
// with no hold, which the next pass withdraws (withdrawAsking) before it goes on; a hold raised again then asks anew.
const PRINT_LINE_MAX = 300;
// A line printed with its columns kept (s.say would collapse them): made printable and cut at PRINT_LINE_MAX. The caller
// scrubs it when it needs scrubbing.
function printLine(s, line) {
  if (!s.deps.print) return;
  const shown = printable(line);
  s.deps.print(shown.length > PRINT_LINE_MAX ? `${shown.slice(0, PRINT_LINE_MAX - 3)}...` : shown);
}
// The deputy (#6815) is asked first, after `asking` is written and before the question is posted: an answer it carries out
// returns the carry's result (null: the phase goes on); otherwise the question is posted as usual, its stand-in the deputy's
// and its held event carrying the `deputy` object (and, after a call, the call's worker block).
async function hold(s, desc) {
  const { reason, where = IMPLEMENT } = desc;
  if (!shapes.HELD_REASONS.includes(reason)) throw new Error(`${reason} is not a held reason`);
  const cp = checkpoint.readCheckpoint(s.itemDir);
  put(s, { asking: { ask: ((cp && cp.asked) || 0) + 1, reason } });
  const deputy = require('./deputy');
  let got;
  try { got = await deputy.run(s, checkpoint.readCheckpoint(s.itemDir), { ...desc, where }); } catch (err) {
    // as below: a hold that throws leaves no engine behind. A deputy call it cut off is ended first, as a restart ends one
    // (a later pass of this same process is no restart); one that cannot be ended keeps `engine`, for resume() to end
    try { const now = checkpoint.readCheckpoint(s.itemDir); if (!(now.deputyCall && now.deputyCall.step === 'calling') || deputy.cutOff(s, now)) put(s, { engine: null }); } catch { /* the error below is the one that matters */ }
    throw err;
  }
  if (got.answered || got.ended) return got.result;
  const called = got.outcome !== 'not-called';
  return postHold(s, { ...desc, where, standIn: got.standIn, standInText: got.standInText, draft: got.draft }, {
    deputy: { rule: deputy.RULE, outcome: got.outcome, cause: got.cause, reading: got.reading, points: got.points, failing: got.failing, ...(got.day ? { day: got.day } : {}), ...(got.draft ? { draft: got.draft } : {}) },
    worker: got.block, notice: got.notice || null, posted: called,
  });
}

// The question posted and the hold's move. `deputy`, `worker` and `notice` go on the held event; `posted` marks the deputy's
// call as followed by its question (deputyCall.posted), so a later hold calls again. A question with the deputy's draft (desc.draft,
// #6956) records it as deputyDrafted under the number the question was posted under.
function postHold(s, desc, { deputy = null, worker = null, notice = null, posted = false } = {}) {
  const { reason, where, found, extra = {} } = desc;
  const cp = checkpoint.readCheckpoint(s.itemDir);
  // a sent draft's outcome: the next hold writes it once. Never the acceptance question: it comes after the land event, which
  // already wrote the sent draft's outcome ('merged') and cleared draftSent
  const owed = reason === 'accept' ? { patch: {}, event: {} } : checkpoint.draftOwed(cp, 'held-again');
  // A question that is not asked leaves no engine behind: the next run must not read a dead one as a restart.
  // the worker's account (#6954), read again from the item's folder on every pass, so a pass after a kill writes the same one
  let asked;
  let told;
  try {
    // Build's implement tries start from the checkpoint's startCard, written back into the card file before every try; on a
    // no-valid-card hold neither try left a valid card, so the card there is that earlier one, not what the worker left. A ceiling
    // hold is left out: a partial try's card becomes the next try's startCard, so equality cannot tell its own card from an earlier
    // one. The review read's card is the build's, and shows. A task visit's tries (build · task, #7023) start from it the same way.
    const fromStart = [IMPLEMENT, TASK].some((w) => where.station === w.station && where.step === w.step) && reason === 'no-valid-card';
    told = about.aboutOf(s, { gap: reason === 'gap', ...(fromStart ? { startCard: cp.startCard } : {}) });
    asked = holds.ask(s, cp, { ...desc, passage: about.passageLines(told) });
  } catch (err) {
    try { put(s, { engine: null }); } catch { /* the put failure must not mask the error that matters */ }
    throw err;
  }
  if (!asked.ok) {
    put(s, { engine: null });
    throw new SetupFault(`the question could not be posted: ${asked.detail}`, where);
  }
  const one = Array.isArray(found) && typeof found[0] === 'string' ? collapse(s.scrub(found[0]), 400) : '';
  const question = { id: asked.id, kind: reason, offers: asked.offers, where: { station: where.station, step: where.step } };
  const call = posted && cp.deputyCall ? { deputyCall: { ...cp.deputyCall, posted: true } } : {};
  // `about` is a worker's words and the issue's title, untrusted display text: beside the question block (the engine's own
  // words, which the hub reads as trusted labels and answers), never in it, and never on the hub's wire allow-list
  // (ENGINE_WIRE_STRINGS in thn-inc/dispatch), which would send it to a hub-role instance. Left out when the card cannot be read.
  const drafted = desc.draft ? { deputyDrafted: { ask: asked.ask, hold: reason, answer: desc.draft.answer } } : {};
  mv(s, { held: { reason, text: one, ...extra }, question, asked: asked.ask, asking: null, worker: null, engine: null, branchVisits: checkpoint.BRANCH_VISITS_ZERO, branchVisit: null, ...call, ...drafted, ...owed.patch },
    about.withAbout({ kind: 'held', ...where, reason, behindVisits: checkpoint.branchVisitsOf(cp).behind, text: cutAtLine(asked.text, HELD_EVENT_MAX), question: asked.question, ...(deputy ? { deputy } : {}), ...(worker ? { worker } : {}), ...(notice ? { notice } : {}), ...owed.event }, told));
  s.say(`${stepColumn(where)}held (${reason}):`);
  // the question's own lines keep their columns (s.say would collapse them); the marker lines are the comment's alone
  const lines = asked.text.split('\n');
  for (const line of lines.slice(0, -1)) {
    if (line.trim() !== '' && !deputyRule.isDraftMarker(line)) printLine(s, `#${s.number}  ${line}`);
  }
  return { end: 'held', reason, text: one };
}

// A question `asking` names with no hold after it: withdrawn in one marked line when it was posted, and the next question
// takes a number of its own. A post that fails is a fault of the setup at the item's last step.
function withdrawAsking(s, cp) {
  const r = holds.withdraw(s, cp.asking);
  if (!r.ok) throw new SetupFault(`the question could not be withdrawn: ${r.detail}`, { station: cp.last.station, step: cp.last.step });
  put(s, { asking: null, ...(r.found ? { asked: Math.max(cp.asked || 0, cp.asking.ask) } : {}) });
  if (r.posted) s.say(`question ${cp.asking.ask} (${cp.asking.reason}) was withdrawn: the item went on without it`);
}

// The pull request `number` closed when there is one and it is open: Merge's trips, an answer and the end without a merge
// close it the same way. A failed close is a fault of the setup at `where`; a closed one is not closed again.
function closePullIfOpen(s, number, where) {
  if (number === null || number === undefined) return;
  if (pulls.pull(s.github, s.slug, number).state !== 'open') return;
  const closed = pulls.closePull(s.github, s.slug, number);
  if (!closed.ok) throw new SetupFault(`the pull request could not be closed: ${closed.detail}`, where);
}

// A copy of `obj` (none reads as {}) without the keys `keys` names: the checkpoint's restart counts a move drops.
const without = (obj, keys) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !keys.includes(k)));

// One line and a result. `stop` is true for a fault that ends the whole engine run, not only the item's (storyboard 13).
function faulted(s, reason, text, { stop = false } = {}) {
  s.say(text);
  return { end: 'faulted', reason, text, ...(stop ? { stop: true } : {}) };
}

module.exports = {
  MACHINE, SetupFault, PUSH_REFUSED_SUFFIX, messageOf, makeState, buildGrantOf, at, stepWord, stepColumn, commitMessage, stopped, stopReason, interruptedEnd, mv, put, running,
  scopeOf, endWaits, waitFor, waitSetup, allowanceGate, pickGate, peekPick, hold, postHold, withdrawAsking, closePullIfOpen, faulted, cutAtLine, HELD_EVENT_MAX, printLine,
  pathScrubber, without,
};
