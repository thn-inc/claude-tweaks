'use strict';
// The engine's step machine (#6384): one item from admit to a passed Test, and the same path after a stop. The loop keeps
// nothing between steps that is not on disk: every pass reads the checkpoint, decides the next step from it, and writes the
// move; resuming after a stop is the same path as going on. The step is read from `last` ({station, step, try}) and `ends`
// (the visit's tries that ended badly):
//   last schedule·claim                       -> make the working copy
//   last schedule·workspace                   -> Build, visit 1, try 1
//   last build·implement, try = ends.length   -> another try (or the hold the ends add up to); try 0 is a visit's start
//   last build·implement, try > ends.length   -> the last try passed: the checks after Build, then commit and push. A pass is
//                                                judged from the tree and the stream alone and recorded first; what the checks
//                                                read from GitHub, and a kill or a failed read among them, costs no worker
//   last build·commit                         -> Test
//   last test·affected                        -> done (`tested`)
//   a passed review·read, and every merge step -> Merge's next step (merge.js phaseOfMerge), before `tested` is read
//   `ending` set                              -> the end without a merge is repeated (end.js), before `held` is read
// A trip back sets last to build·implement try 0 with `ends` empty and a new visit. `committing`, `worker` and `engine` on
// the checkpoint say a commit, a worker step or Test was under way when the run stopped.
//
// Writes. Every move is checkpoint.move (the checkpoint with `pending` first, the event, the checkpoint again), so a stop
// between its writes replays the event by its key; a resume calls replayPending first. The moves that write no event write
// the checkpoint alone and are named where they are: the intent to commit (`committing`), `engine` before Test and its
// clearing after a fault of the setup there, the reset after a fault line, and a Build that starts again (a changed process
// version, a commit that cannot be finished, a start that is gone). A stop between any two writes of a step leaves a state
// this file reads again. What throws between the end of a worker, or of Test, and its move is one guard's (afterWorker,
// tripBack): the step is closed, `engine` cleared, a wait of the setup written, and the next run repeats the step.
//
// Restarts. A checkpoint with `engine` set belongs to the process that was running a worker step or Test (isRestart in
// resume.js). The resume kills what the checkpoint's tally and the pid files record, removes the leftovers
// (sweepLeftovers), closes the dead worker's tally, writes one `interrupted` event with reason engine-restart carrying the
// worker block (its tokens, counted once), and repeats that step: no try, no trip. The count `restarts["{station}.{step}"]`
// is per visit; a second restart in the same step, as two silences in a row, is a fault of the setup that stops the engine
// (one line, the item left at its checkpoint, the count reset so the next run tries the step again). The same sweep runs
// before every launch and Test (accountFor).
//
// What a step starts from: step-start.js. What a stop of the engine (Ctrl-C) means to a phase: item-state.js.
//
// Prints. Text from issues, cards, git and tools goes through `collapse` before it is printed or written to an event.
const fs = require('node:fs');
const path = require('node:path');
const workspace = require('./workspace');
const checkpoint = require('./checkpoint');
const claimMod = require('./claim');
const admitMod = require('./admit');
const build = require('./build');
const { runTest } = require('./test-step');
const shapes = require('./shapes');
const tries = require('./tries');
const { isRestart, sweepLeftovers } = require('./resume');
const { closeTally } = require('./tally');
const { lstatType } = require('../path-guard');
const {
  MACHINE, SetupFault, messageOf, makeState, at, stepWord, commitMessage, stopped, stopReason, interruptedEnd, mv, put, running,
  endWaits, waitFor, waitSetup, allowanceGate, hold, withdrawAsking, faulted,
} = require('./item-state');
const { buildAgain, newStart, takeStart, ensureCopy, establish } = require('./step-start');
const merge = require('./merge');
const end = require('./end');
const answers = require('./answers');

const { collapse, faultText } = require('./files');
const { CLAIM, WORKSPACE, IMPLEMENT, COMMIT, AFFECTED } = shapes.STEPS;
const keyOf = (where) => `${where.station}.${where.step}`;

const without = (obj, keys) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !keys.includes(k)));
const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
const minutes = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
const workerBlock = (b) => ({ model: b.model, effort: b.effort, turns: b.turns, firstTurn: b.firstTurn, rewritten: b.rewritten, tokens: b.tokens, byModel: b.byModel });
const splitModel = (v) => { const [model, effort] = String(v).split('/'); return { model, effort }; };

// ---- material and trips ----

const baseMaterial = (s) => { const plan = checkpoint.readAdmit(s.itemDir) || {}; return { issue: (plan.issue && plan.issue.body) || '', convention: (plan.conventions || []).map((c) => ({ read: c.read, text: c.text })) }; };
// material.json holds the material of the visit it was written for: a trip writes the next visit's material before the event that
// sends the item back, with `forVisit` and the documents it `added`. Until that event lands the current visit's workers were
// handed it without them, and the check after Build must judge against what they were handed.
function materialOf(s, cp) {
  const { forVisit, added, ...rest } = checkpoint.readMaterial(s.itemDir) || baseMaterial(s);
  if (Number.isInteger(forVisit) && forVisit > ((cp && cp.visit) || 1) && Array.isArray(rest.convention)) {
    return { ...rest, convention: rest.convention.filter((d) => !(added || []).includes(d.read)) };
  }
  return rest;
}

// A trip back to Build: the next step's material is on disk before the event that sends the item back, and the move takes
// `startTree` (the tree that was judged or tested) and the card as the new start. `material()` is asked here, so whatever
// fails between Test's end and its move is one fault: `engine` is cleared, and the step is repeated by the next run. A
// third trip holds the item instead. `patch` is more of the same move, applied after the trip's own keys (Merge clears its
// pull request and `allowed`, a conflict names the new branch); `resetTrips` (a `change` answer only) skips the third-trip
// check and starts the count again from zero. A trip back always leaves the item not tested. `startCard` is the card that
// belongs to `startTree` when the caller keeps a recorded start (a `change` answer to a hold raised at Build keeps both as
// recorded); absent, the card the last worker left, which belongs to a tree that was judged or tested.
function tripBack(s, cp, { reason, where, tryNo, startTree, startCard: keptCard, material, added, patch = {}, resetTrips = false }) {
  if (!shapes.SENT_BACK_REASONS.includes(reason)) throw new Error(`${reason} is not a sent-back reason`);
  if (!resetTrips && cp.roundTrips >= s.proc.roundTrips) {
    return hold(s, {
      reason: 'third-trip-back', where, found: [`a third trip back to build would be needed (${reason}); it takes a decision from you`],
      checked: `the item has made ${cp.roundTrips} of its ${s.proc.roundTrips} trips back (${reason} would be the next)`,
    });
  }
  const visit = (cp.visit || 1) + 1;
  const trips = resetTrips ? 0 : cp.roundTrips + 1;
  let startCard;
  try {
    checkpoint.writeMaterial(s.itemDir, { ...material(), forVisit: visit, added });
    startCard = keptCard === undefined ? checkpoint.readCard(s.itemDir) : keptCard;
  } catch (err) {
    put(s, { engine: null });
    throw new SetupFault(`the trip back to build could not be prepared: ${messageOf(err)}`, where);
  }
  mv(s, { roundTrips: trips, visit, ends: [], restarts: {}, last: { ...IMPLEMENT, try: 0 }, startTree, startCard, worker: null, engine: null, ...(cp.tested ? { tested: false } : {}), ...patch }, { kind: 'sent-back', ...where, try: tryNo, to: IMPLEMENT.station, reason });
  s.say(`${stepWord(where)}    ${reason} → back to build${resetTrips ? ', the trip count starts again' : ` (trip ${trips} of ${s.proc.roundTrips})`}`);
  return null;
}

// ---- admit and claim ----

function refused(s, event, text) {
  admitMod.recordRefusal({ dir: s.dir, event, now: s.ctx.now, account: s.account });
  s.say(`refused (${event.reason}): ${collapse(text)}`);
  return { end: 'refused', reason: event.reason, text: collapse(text), taken: true };
}

async function admitPath(s) {
  const { ctx } = s;
  const a = admitMod.admit({ github: s.github, slug: s.slug, number: s.number, host: s.machine, machine: s.machineId, dir: s.dir, process: s.proc, account: s.who, now: ctx.now, policy: ctx.policy, named: ctx.mode === 'named' });
  if (await stopped(s.signal)) return interruptedEnd(s, false);
  if (a.gone) { s.say(a.text); return { end: 'refused', reason: 'gone', text: collapse(a.text), taken: true }; }
  if (a.refused) return refused(s, a.event, a.text);
  if (a.queued) { s.say(a.text); return { end: 'waiting', reason: 'queued', text: collapse(a.text), taken: false }; }
  if (a.waiting) {
    const scope = a.waiting === 'no-allowance' ? MACHINE : a.waiting === 'tokens' ? 'item' : 'repo';
    return waitFor(s, a.waiting, a.text, { scope, taken: false, ...(a.waiting === 'tokens' ? { where: IMPLEMENT } : {}) });
  }
  endWaits(s, 'repo', MACHINE, 'item');
  const { plan } = a;
  const run = workspace.nextRun(s.github.listBranches(s.slug, `item/${s.number}-`), s.number);
  const branch = workspace.branchName(s.number, run);
  const claimed = (s.deps.claimIssue || claimMod.claimIssue)({ github: s.github, slug: s.slug, number: s.number, runId: ctx.runId, now: ctx.now, host: s.machine, machine: s.machineId });
  if (!claimed.ok) {
    if (await stopped(s.signal)) return interruptedEnd(s, false);
    if (claimed.reason === 'claimed') return refused(s, admitMod.refusedEvent(s, 'claimed'), claimed.detail);
    s.say(`the claim could not be written (${collapse(claimed.detail)}); nothing was changed`);
    return { end: 'faulted', reason: 'transport', text: collapse(claimed.detail), taken: false };
  }
  if (claimed.labelFailed) s.say(`the claim stands; ${collapse(claimed.labelFailed)}`);
  checkpoint.writeAdmit(s.itemDir, plan);
  checkpoint.writeMaterial(s.itemDir, { issue: plan.issue.body, convention: plan.conventions.map((c) => ({ read: c.read, text: c.text })) });
  const first = {
    v: 1, item: s.where, process: plan.process, route: plan.route, card: plan.card, branch, models: plan.models, commit: '', pushed: false,
    last: { ...CLAIM, try: 1 }, roundTrips: 0, restarts: {}, worker: null, pr: null, at: new Date(s.now()).toISOString(),
    starts: 0, ends: [], engine: null,
  };
  checkpoint.move({ dir: s.dir, itemDir: s.itemDir, checkpoint: first, event: admitMod.plannedEvent({ plan, slug: s.slug, number: s.number }), now: ctx.now, account: s.account });
  if (s.deps.onTaken) s.deps.onTaken();
  s.say(`admitted · claimed · branch ${branch}`);
  return null;
}

async function workspacePhase(s, cp) {
  const began = s.now();
  const baseRef = s.github.defaultBranch(s.slug);
  const made = workspace.create({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run: workspace.runOf(cp.branch), baseRef });
  if (made.leftover) s.say(`${made.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
  const tree = workspace.headTree({ exec: s.exec, github: s.github, workDir: made.workDir });
  mv(s, { base: made.base, commit: made.base, pushed: false, last: { ...WORKSPACE, try: 1 }, visit: 1, ends: [], restarts: {}, startTree: tree, startCard: null, tested: false, engine: null }, { kind: 'finished', ...WORKSPACE, try: 1, outcome: 'passed', ms: Math.max(0, s.now() - began) });
  return null;
}

// ---- Build ----

function phaseOf(cp) {
  const is = (where) => cp.last.station === where.station && cp.last.step === where.step;
  if (merge.phaseOfMerge(cp) !== null) return 'merge';
  if (is(CLAIM)) return 'workspace';
  if (is(WORKSPACE)) return 'implement';
  if (is(IMPLEMENT)) return cp.last.try > (cp.ends || []).length ? 'checks' : 'implement';
  if (is(COMMIT)) return 'test';
  if (is(AFFECTED)) return 'done';
  return 'unknown';
}

// Before any launch, and before Test: no process an earlier one started may still write. The last worker's tally and every
// pid file are accounted for (a worker the launcher could not see exit leaves its record there); else the step is held.
// -> null to go on, else a result
async function accountFor(s, cp, where, { all = false } = {}) {
  const swept = await sweepLeftovers({ itemDir: s.itemDir, settingsDir: s.settingsDir, cp, number: s.number, deps: { workerDeps: s.deps.workerDeps, pid: s.pid }, bootId: s.bootId });
  (all ? swept.lines : swept.notable).forEach((l) => s.say(l));
  return swept.hold ? waitSetup(s, swept.text, where) : null;
}

// What a gap hold found: the worker's question, and its own suggested reading named as the worker's.
function gapFound(end) {
  return [
    collapse(`the worker met a gap it cannot settle: ${end.question || 'see its card'}`, 400),
    ...(end.reading ? [collapse(`the worker's own suggested reading: ${end.reading}`, 400)] : []),
  ];
}

async function implementPhase(s, cp) {
  const { step } = s;
  if (cp.process !== s.installed) {
    // the tiers are resolved again, with the policy on main now; a policy that cannot be had leaves the item as it is
    let models;
    try {
      const got = s.ctx.policy === undefined ? admitMod.readPolicy(s.github, s.slug) : { policy: s.ctx.policy };
      if (got.bad) return waitSetup(s, got.bad, IMPLEMENT);
      models = admitMod.modelsFor(s.proc, got.policy);
    } catch (err) {
      return waitSetup(s, `the policy file could not be used to resolve the tiers again (${collapse(err.message, 200)})`, IMPLEMENT);
    }
    buildAgain(s, { process: s.installed, models });
    s.say(`the process data changed (${cp.process} → ${s.installed}): build starts again, no trip counted`);
    return null;
  }
  const verdict = tries.afterEnds({ ends: cp.ends, silences: cp.restarts.silences || 0, tries: step.tries });
  if (verdict.kind === 'fault') return silenceFault(s, cp, IMPLEMENT);
  if (verdict.kind === 'gap') {
    return hold(s, { reason: 'gap', found: gapFound(verdict.end), checked: "the worker's card says STATUS: gap", extra: { question: s.scrub(verdict.end.question || '') } });
  }
  if (verdict.kind === 'hold') {
    return hold(s, {
      reason: verdict.reason, checked: 'both tries of build · implement ended',
      found: [`build · implement used both tries, each ending ${verdict.reason === 'ceiling' ? 'at a ceiling or with a partial card' : 'with no valid card or a dead process'}`],
    });
  }
  const tryNo = cp.ends.length + 1;
  const gate = allowanceGate(s);
  if (gate) return gate;
  const material = { ...materialOf(s, cp) };
  const earlier = cp.ends[cp.ends.length - 1];
  if (verdict.continued && earlier && earlier.account) material['earlier-try'] = earlier.account;
  const limits = build.checkLimits(material, step.material);
  if (!limits.ok) return waitSetup(s, `${limits.over.map((o) => `${o.kind} is ${o.size} characters; the limit is ${o.limit}`).join('; ')}`, IMPLEMENT);
  const held = await accountFor(s, cp, IMPLEMENT);
  if (held) return held;
  if (!establish(s, cp)) return null;
  if (await stopped(s.signal)) return interruptedEnd(s);

  const admitted = checkpoint.readAdmit(s.itemDir);
  const name = `build-${s.number}-${(cp.starts || 0) + 1}`;
  const startedAt = s.now();
  const { model, effort } = splitModel(cp.models[IMPLEMENT.step]);
  mv(s, { worker: { name, step: keyOf(IMPLEMENT), try: tryNo, tally: `workers/${name}.tally.jsonl` }, ...running(s) }, { kind: 'started', ...IMPLEMENT, try: tryNo, due: new Date(startedAt + step.due * 1000).toISOString() });
  s.say(`build · implement    worker started ${hhmm(startedAt)} (${model}${effort ? `, ${effort}` : ''}) · due by ${hhmm(startedAt + step.due * 1000)}`);
  let r;
  try {
    r = await build.runBuild({
      ctx: {
        proc: s.proc, projectCard: admitted.projectCard, itemDir: s.itemDir, workDir: s.workDir, settingsDir: s.settingsDir, number: s.number, title: admitted.issue.title,
        account: s.account, model, effort, exec: s.exec, github: s.github, outDir: s.outDir, readPaths: s.deps.readPaths || [], launchWorker: s.deps.launchWorker,
        deps: s.deps.workerDeps, now: s.ctx.now, ...(s.deps.platform ? { platform: s.deps.platform } : {}), ...(s.deps.env ? { env: s.deps.env } : {}), ...(s.deps.bin ? { bin: s.deps.bin } : {}),
      },
      try: tryNo, material, signal: s.signal,
    });
  } catch (err) { r = { setupFault: true, detail: messageOf(err) }; }
  return afterWorker(s, cp, r, { tryNo, startedAt, name });
}

// The worker block from a tally on disk, closed when it is not: the tokens of a worker whose launcher gave none.
function tallyBlock(s, tally, end) {
  const file = path.join(s.itemDir, tally);
  return lstatType(file).type === 'file' ? workerBlock(closeTally(file, end)) : null;
}

// What a worker's end was -> { fault } | { interrupted: reason } | { passed: true, patch } | { entry, patch }.
// It may throw: whatever fails between a worker's end and its closing move fails here, under afterWorker's one guard. It
// reads nothing from GitHub: a failed read must not cost a worker that finished.
function judge(s, cp, r) {
  if (r.setupFault) return { fault: r.detail };
  if (r.refused) return { fault: `a material kind is over its limit (${r.refused.join(', ')})` };
  if (r.outcome === 'died' && r.reason === 'launch-error') return { fault: r.detail || 'the worker could not be started' };
  if (r.outcome === 'interrupted' && r.reason !== 'silence') return { interrupted: r.reason };
  const card = r.card || { status: 'none' };
  let entry;
  if (r.outcome === 'interrupted') entry = { outcome: 'interrupted', reason: 'silence', card: null };
  else if (r.outcome === 'died') entry = { outcome: 'died', reason: r.reason, card: null };
  else if (card.status === 'gap') entry = { outcome: r.outcome, reason: r.reason, card: 'gap', question: card.question || '', reading: card.reading || null };
  else if (r.outcome === 'ceiling') entry = { outcome: 'ceiling', reason: r.reason, card: card.status };
  else if (card.status === 'done') {
    const built = build.builtTree({ ctx: { ...at(s), base: cp.base }, workerStreams: streamsOf(s) });
    if (!built.incompleteStream && !built.noChange) return { passed: true, patch: { startTree: built.tree, startCard: checkpoint.readCard(s.itemDir) } };
    entry = { outcome: 'ended', reason: null, card: 'none' };
  } else entry = { outcome: 'ended', reason: null, card: card.status };
  const keep = without(cp.restarts, [keyOf(IMPLEMENT), 'silences']);
  const ends = [...cp.ends, entry];
  const patch = { ends, last: { ...IMPLEMENT, try: ends.length }, restarts: entry.reason === 'silence' ? { ...keep, silences: (cp.restarts.silences || 0) + 1 } : keep };
  if (tries.familyOf(entry) === 'ceiling' && ends.length < s.step.tries) {
    entry.account = tries.accountOf({ outputFile: r.outputFile, workDir: s.workDir, outcome: entry.outcome, reason: entry.reason, card: entry.card, block: r.block });
    Object.assign(patch, takeStart(s));
  }
  return { entry, patch };
}

// The closing move of a worker step: one event with the worker block (every started worker ends in exactly one event with
// its tokens), and the checkpoint's `ends`, `last`, counts and start. The event is the one the launcher's own outcome names,
// whatever the judging of it came to: `finished` for ended and ceiling, else `interrupted` with the launcher's reason. A
// launcher that gave no outcome, or an end whose tokens cannot be read (a `finished` event needs them), is `interrupted`
// `launch-error`, or the stop's word when the engine was stopped.
async function afterWorker(s, cp, r, { tryNo, startedAt, name }) {
  const base = { ...IMPLEMENT, try: tryNo };
  const ms = Math.max(0, s.now() - startedAt);
  const ended = r.outcome === 'ended' || r.outcome === 'ceiling';
  let block = null;
  let end;
  try {
    block = r.block ? workerBlock(r.block) : tallyBlock(s, `workers/${name}.tally.jsonl`, { outcome: 'died', reason: 'launch-error' });
    if (!block && ended) throw new Error('its tokens could not be read');
    end = judge(s, cp, r);
  } catch (err) { end = { fault: `the checks after build could not be made: ${messageOf(err)}` }; }
  const closing = (kind, extra) => ({ kind, ...base, ...(block ? { worker: block } : {}), ...extra });
  const over = { worker: null, engine: null };
  let closer;
  if (ended && block) closer = closing('finished', { outcome: r.outcome, ms, ...(r.reason ? { reason: r.reason } : {}) });
  else if (r.outcome && !ended) closer = closing('interrupted', { reason: r.reason });
  else closer = closing('interrupted', { reason: await stopped(s.signal) ? stopReason(s.signal) : 'launch-error' });
  if (end.fault !== undefined) {
    // the worker is over and its tokens are counted by this event; the step is repeated by the next run, no try used
    mv(s, over, closer);
    return waitSetup(s, end.fault, IMPLEMENT);
  }
  if (end.interrupted) {
    mv(s, over, closer);
    s.say(`build · implement    stopped (${end.interrupted}); the tokens so far are counted`);
    return { end: 'interrupted', reason: end.interrupted };
  }
  if (end.passed) {
    mv(s, { ...over, ...end.patch, last: { ...IMPLEMENT, try: tryNo }, restarts: without(cp.restarts, [keyOf(IMPLEMENT), 'silences']) }, closer);
    s.say(`build · implement    passed · ${block ? block.turns : 0} turns · ${minutes(ms)}`);
    return null;
  }
  const { entry } = end;
  mv(s, { ...over, ...end.patch }, closer);
  s.say(`build · implement    ${entry.outcome}${entry.reason ? ` (${entry.reason})` : ''}${entry.card ? ` · card ${entry.card}` : ''} · try ${tryNo} of ${s.step.tries}`);
  return null;
}

// Two silences in a row: a fault of the setup, which stops the engine. One line, the count reset so the next run tries the
// step again.
function silenceFault(s, cp, where) {
  put(s, { restarts: without(cp.restarts, ['silences']), ...(where === IMPLEMENT ? { ends: [], last: { ...IMPLEMENT, try: 0 } } : {}) });
  return faulted(s, 'silences', `${s.where}: two silences in a row in ${stepWord(where)}; the engine stops, the item stays at its checkpoint, and the next run tries the step again`, { stop: true });
}

// ---- the checks after Build, and the commit ----

function freshCard(s, admitted) {
  const file = s.github.fileAtMain(s.slug, admitMod.CARD_PATH);
  if (file === null) throw new SetupFault(`the project card is not on the default branch any more (${admitMod.CARD_PATH})`, IMPLEMENT);
  let card;
  try { card = shapes.parseProjectCard(file.text); } catch (err) { throw new SetupFault(`the project card does not parse (${collapse(err.message, 120)})`, IMPLEMENT); }
  const verdict = shapes.validateProjectCard(card);
  if (!verdict.ok) throw new SetupFault(`the project card is not valid (${collapse(verdict.errors.join('; '), 200)})`, IMPLEMENT);
  return { ...admitted, screens: card.screens };
}

function streamsOf(s) {
  let names = [];
  try { names = fs.readdirSync(s.outDir); } catch { return []; }
  return names.map((n) => /^build-\d+-(\d+)\.out\.jsonl$/.exec(n)).filter(Boolean).sort((a, b) => Number(a[1]) - Number(b[1])).map((m) => path.join(s.outDir, m[0]));
}

// The checks of a worker that passed, always from what is on disk: going straight on from the worker and resuming are one
// path, and it writes nothing before its verdict, so whatever fails here is asked again by the next run.
async function checksPhase(s, cp) {
  if (cp.committing) return commitResume(s, cp);
  if (!establish(s, cp)) return null;
  const projectCard = freshCard(s, checkpoint.readAdmit(s.itemDir).projectCard);
  const chk = build.afterBuild({ ctx: { ...at(s), base: cp.base, projectCard, material: materialOf(s, cp) }, workerStreams: streamsOf(s) });
  if (chk.incompleteStream) return faulted(s, 'incomplete-stream', `${s.where}: the worker's stream is gone, so what it read cannot be checked; nothing was changed`);
  if (chk.noChange) {
    newStart(s);
    s.say('the change that passed is not in the working copy: build starts again, no trip counted');
    return null;
  }
  if (chk.screens.length) {
    return hold(s, {
      reason: 'screen-path', checked: "the paths of the change against the project card's screens on the default branch",
      found: [collapse(`the change touches ${chk.screens.map((p) => collapse(p, 100)).join(', ')} under a screen path of the project card`, 400)],
    });
  }
  if (chk.missingConventions.length) return conventionTrip(s, cp, chk);
  return commit(s, cp, chk.tree);
}

function conventionTrip(s, cp, chk) {
  const material = { ...materialOf(s, cp) };
  const have = new Map((material.convention || []).map((d) => [d.read, d]));
  for (const m of chk.missingConventions) {
    const file = s.github.fileAtMain(s.slug, m.read);
    if (file === null) throw new SetupFault(`the convention document ${collapse(m.read, 100)} is not on the default branch`, IMPLEMENT);
    have.set(m.read, { read: m.read, text: file.text });
  }
  const docs = [...have.values()];
  const total = docs.reduce((n, d) => n + d.text.length, 0);
  const limit = s.step.material.convention;
  if (total > limit) throw new SetupFault(`the convention documents would total ${total} characters; the limit is ${limit}, so the missing one cannot be handed over`, IMPLEMENT);
  return tripBack(s, cp, { reason: 'convention-not-read', where: IMPLEMENT, tryNo: cp.last.try, startTree: chk.tree, material: () => ({ ...material, convention: docs }), added: chk.missingConventions.map((m) => m.read) });
}

const intentWriter = (s) => ({ tree, parent }) => put(s, { committing: { tree, parent } });

function commit(s, cp, tree) {
  const message = commitMessage(s);
  const began = s.now();
  const r = workspace.commitAndPush({ ...at(s), branch: cp.branch, message, tree, onIntent: intentWriter(s) });
  return commitDone(s, cp, r, began);
}

async function commitResume(s, cp) {
  ensureCopy(s, cp);
  const r = workspace.finishCommit({ ...at(s), branch: cp.branch, committing: cp.committing, message: commitMessage(s) });
  if (r.state === 'lost') {
    s.say(`the commit could not be finished (${collapse(r.detail)}); build starts again, no trip counted`);
    buildAgain(s);
    return null;
  }
  return commitDone(s, cp, r, s.now());
}

async function commitDone(s, cp, r, began) {
  let pushed = r.pushed === true;
  if (!pushed) {
    const p = workspace.push({ ...at(s), branch: cp.branch });
    if (!p.pushed) return waitSetup(s, p.detail || r.detail || 'the branch could not be pushed', COMMIT);
    pushed = true;
  }
  mv(s, { commit: r.commit, pushed, committing: null, last: { ...COMMIT, try: cp.last.try } }, { kind: 'finished', ...COMMIT, try: cp.last.try, outcome: 'passed', ms: Math.max(0, s.now() - began) });
  s.say(`build · commit       pushed ${r.commit.slice(0, 7)} on ${cp.branch}`);
  return null;
}

// ---- Test ----

async function testPhase(s, cp) {
  const admitted = checkpoint.readAdmit(s.itemDir);
  const held = await accountFor(s, cp, AFFECTED);
  if (held) return held;
  ensureCopy(s, cp);
  const tree = workspace.headTree(at(s));
  if (await stopped(s.signal)) return interruptedEnd(s);
  const began = s.now();
  put(s, { ...running(s), worker: null });
  const r = await runTest({
    ctx: { ...at(s), itemDir: s.itemDir, outDir: s.outDir, proc: s.proc, projectCard: admitted.projectCard },
    tree, signal: s.signal, runTestCommand: s.deps.runTestCommand,
  });
  const base = { ...AFFECTED, try: 1 };
  const ms = Math.max(0, s.now() - began);
  // a stop can also end the restore after the command: that is the stop, not a fault of the setup
  const stop = r.setupFault && await stopped(s.signal);
  if (r.setupFault && !stop) {
    put(s, { engine: null });
    if (r.treeMoved) return faulted(s, 'tree-moved', `${s.where}: HEAD or the index moved while the test command ran; the committed tree is not what was tested, and the item stays at its checkpoint`);
    return waitSetup(s, r.detail || 'the test command could not be run', AFFECTED);
  }
  if (stop || r.outcome === 'interrupted') {
    const reason = stop ? stopReason(s.signal) : r.reason;
    const silent = reason === 'silence';
    const silences = (cp.restarts.silences || 0) + (silent ? 1 : 0);
    mv(s, { engine: null, restarts: silent ? { ...cp.restarts, silences } : cp.restarts }, { kind: 'interrupted', ...base, reason });
    if (!silent) { s.say(`test · affected      stopped (${reason})`); return { end: 'interrupted', reason }; }
    return silences >= 2 ? silenceFault(s, checkpoint.readCheckpoint(s.itemDir), AFFECTED) : null;
  }
  if (r.outcome === 'failed') {
    return tripBack(s, cp, { reason: 'tests-failed', where: AFFECTED, tryNo: 1, startTree: tree, material: () => ({ ...materialOf(s, cp), 'failing-output': r.output }), added: [] });
  }
  mv(s, { engine: null, tested: true, last: { ...AFFECTED, try: 1 }, restarts: without(cp.restarts, [keyOf(AFFECTED), 'silences']) }, { kind: 'finished', ...base, outcome: 'passed', ms });
  s.say(`test · affected      passed · ${minutes(ms)}`);
  return { end: 'tested', reason: null };
}

// ---- resuming ----

// The dead engine's worker step or Test: kill what is recorded, sweep the leftovers, close the tally, one interrupted
// event, one more on the count, and repeat that step. -> null to go on, else a result.
async function recoverRestart(s, cp) {
  const isTest = !cp.worker;
  const where = isTest ? AFFECTED : IMPLEMENT;
  const key = keyOf(where);
  const held = await accountFor(s, cp, where, { all: true });
  if (held) return held;
  const block = cp.worker && typeof cp.worker.tally === 'string' ? tallyBlock(s, cp.worker.tally, { outcome: 'interrupted', reason: 'engine-restart' }) : null;
  const count = ((cp.restarts || {})[key] || 0) + 1;
  mv(s, { worker: null, engine: null, restarts: { ...cp.restarts, [key]: count } }, { kind: 'interrupted', ...where, try: isTest ? 1 : (cp.worker.try || cp.ends.length + 1), reason: 'engine-restart', ...(block ? { worker: block } : {}) });
  if (count >= 2) {
    put(s, { restarts: without(checkpoint.readCheckpoint(s.itemDir).restarts, [key]) });
    return faulted(s, 'restarts', `${s.where}: a second restart in ${stepWord(where)}; the engine stops, the item stays at its checkpoint, and the next run tries the step again`, { stop: true });
  }
  s.say(`${stepWord(where)}    the engine was stopped here; the step starts again, no try and no trip counted`);
  return null;
}

async function resumePrelude(s) {
  const { checkpoint: cp } = checkpoint.replayPending({ dir: s.dir, itemDir: s.itemDir, now: s.ctx.now, account: s.account });
  if (cp.held || cp.tested || !cp.engine) return null;
  const kind = isRestart(cp, { pid: s.pid, bootId: s.bootId, alive: s.alive });
  if (kind === 'live') return faulted(s, 'engine-running', `${s.where}: another engine process (pid ${cp.engine.pid}) is working on it; nothing was changed`);
  return kind ? recoverRestart(s, cp) : null;
}

// ---- the loop ----

// The end a checkpoint's `ending` records, repeated: at the step its question was raised at while one is still recorded,
// else at the Merge step the item was at, else at Build (a take-out at Accept is after clean-up, also a Merge step).
// `ready` goes only on a stop.
function endAgain(s, cp) {
  const where = cp.question && cp.question.where ? { station: cp.question.where.station, step: cp.question.where.step }
    : cp.last.station === shapes.STEPS.OPEN.station ? { station: cp.last.station, step: cp.last.step } : IMPLEMENT;
  return end.endWithoutMerge(s, cp, { why: cp.ending, where, removeReady: cp.ending === 'stop' });
}

async function drive(s) {
  for (;;) {
    if (await stopped(s.signal)) return interruptedEnd(s);
    if (s.deps.between) s.deps.between();
    const cp = checkpoint.readCheckpoint(s.itemDir);
    // a question posted by a hold whose move a kill cut off, and no hold now: withdrawn in one line
    if (cp.asking && !cp.held) { withdrawAsking(s, cp); continue; }
    // an end without a merge that did not finish (a failed release keeps the folder and `ending`): it is repeated, not held
    if (cp.ending) {
      const ended = endAgain(s, cp);
      endWaits(s, 'setup'); // the wait an earlier failed end left is over
      return { ...ended, taken: true };
    }
    // a held item: its answers and the hand actions on it are carried out (answers.js); none, and it is said and left as it is
    if (cp.held) {
      const carried = await answers.carry(s, cp, { tripBack, materialOf });
      if (carried === null) continue;
      if (['stopped', 'merged'].includes(carried.end)) endWaits(s, 'setup');
      return { ...carried, taken: true };
    }
    // a change answer whose `decided` event a kill took after its trip back (a question kept on a visit's start): written now
    if (cp.question && cp.last.station === IMPLEMENT.station && cp.last.step === IMPLEMENT.step && cp.last.try === 0) { answers.finishDecided(s, cp); continue; }
    // an /answer posted after the question was answered draws one already-answered reply
    if (cp.lastAnswer && !cp.question) answers.lateAnswers(s, cp);
    const mergePhase = merge.phaseOfMerge(cp);
    // an admin's merge or close by hand, before every merge step up to land
    if (['open', 'ci', 'facts', 'land'].includes(mergePhase)) {
      const hand = answers.handAction(s, cp);
      if (hand.taken && hand.out === null) continue;
      if (hand.taken) { endWaits(s, 'setup'); return { ...hand.out, taken: true }; }
    }
    if (!mergePhase && cp.tested) { s.say('already passed Test; a later part goes on from here'); return { end: 'tested', reason: null, taken: true, before: true }; }
    const phase = phaseOf(cp);
    let out = null;
    if (phase === 'merge') out = await merge.runMerge(s, cp, { phase: mergePhase, tripBack, materialOf });
    else if (phase === 'workspace') out = await workspacePhase(s, cp);
    else if (phase === 'implement') out = await implementPhase(s, cp);
    else if (phase === 'checks') out = await checksPhase(s, cp);
    else if (phase === 'test') out = await testPhase(s, cp);
    else out = { end: 'faulted', reason: 'checkpoint', text: `${s.where}: its checkpoint's last step ${collapse(`${cp.last.station} · ${cp.last.step}`)} is not one this engine knows` };
    if (!out || ['held', 'tested', 'merged', 'stopped'].includes(out.end)) endWaits(s, 'setup'); // the item moved past the fault, or ended; a wait or a fault leaves the setup wait open
    if (out) return { ...out, taken: true };
  }
}

function hasCheckpoint(s) {
  try { return checkpoint.readCheckpoint(s.itemDir) !== null; } catch { return true; }
}

// A throw is one line and a result, never an unhandled rejection. A fault of the setup (a git or credential failure, a file
// of the repository that is not there) waits at the checkpoint; a failed read of GitHub changes nothing. A stop of the
// engine wins over each: what failed may have been stopped with it.
async function failure(s, err) {
  if (await stopped(s.signal)) return interruptedEnd(s, hasCheckpoint(s));
  const text = collapse(s.scrub(faultText(err)), 300);
  const name = err && err.name;
  if (name === 'CheckpointError') return { ...faulted(s, 'checkpoint-damaged', `its checkpoint is damaged (${text}); nothing was changed`), taken: true };
  if (err instanceof SetupFault || name === 'WorkspaceError' || name === 'NoCredentialError') {
    const taken = hasCheckpoint(s); // before the claim there is none: the item keeps its place among the named ones
    // unscrubbed on purpose, not `text`: waitFor scrubs the event itself and prints the real path for the person (#6392)
    try { return { ...await waitSetup(s, faultText(err), err.where), taken }; } catch (inner) { return { ...faulted(s, 'setup', collapse(inner.message)), taken }; }
  }
  const github = name === 'GithubError';
  return { ...faulted(s, github ? 'github' : 'error', `${github ? 'GitHub could not be read' : 'stopped'}: ${text}; nothing was changed`), taken: false };
}

// ctx: { github, slug, number, dir, account, runId, now, mode, process, machine (its name), machineId (lock.js), policy (a test seam: absent, the policy is read from main) }
// deps: { exec, print, pid, bootId, alive, settingsDir, launchWorker, runTestCommand, workerDeps, claimIssue, between, onTaken, ... }
// -> { end: 'tested' | 'held' | 'waiting' | 'interrupted' | 'faulted' | 'refused' | 'merged' | 'stopped', reason, text, taken, stop?, before? };
//    `stop` is true when the fault is the setup's and ends the engine's run, not only the item's; `before` when the item was
//    held or tested already.
async function runItem({ ctx, deps, signal }) {
  let s;
  try { s = makeState({ ctx, deps, signal }); } catch (err) {
    // a saved name no item folder can have (a hand-over request's, say): said once, and taken, so it stops nothing else
    const text = `${collapse(`${ctx.slug}#${ctx.number}`, 100)}: ${collapse(messageOf(err), 160)}; it cannot be worked`;
    if (deps.print) deps.print(text);
    return { end: 'faulted', reason: 'item', text, taken: true };
  }
  try {
    const cp = checkpoint.readCheckpoint(s.itemDir);
    if (cp !== null && cp.item !== s.where) {
      return { ...faulted(s, 'other-item', `${s.where}: its folder holds the checkpoint of ${collapse(cp.item, 100)}; it was left as it is`), taken: false };
    }
    const out = cp === null ? await admitPath(s) : await resumePrelude(s);
    if (out) return cp === null ? out : { ...out, taken: true };
    return await drive(s);
  } catch (err) {
    return failure(s, err);
  }
}

module.exports = { runItem, sweepLeftovers, isRestart, phaseOf };
