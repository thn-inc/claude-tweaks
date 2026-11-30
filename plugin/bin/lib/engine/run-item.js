'use strict';
// The engine's step machine (#6384): one item from admit to a passed Test, and the same path after a stop. The loop keeps
// nothing between steps that is not on disk: every pass reads the checkpoint, decides the next step from it, and writes the
// move; resuming after a stop is the same path as going on. The step is read from `last` ({station, step, try}) and `ends`
// (the visit's tries that ended badly):
//   last schedule·claim                       -> make the working copy
//   last schedule·workspace                   -> Build, visit 1, try 1
//   last build·implement, try = ends.length   -> another try (or the hold the ends add up to); try 0 is a visit's start
//   last build·implement, try > ends.length   -> the last try passed: the checks after Build, then commit and push
//   last build·commit                         -> Test
//   last test·affected                        -> done (`tested`)
// A trip back sets last to build·implement try 0 with `ends` empty and a new visit. `committing`, `worker` and `engine` on
// the checkpoint say a commit, a worker step or Test was under way when the run stopped.
//
// Writes. Every move is checkpoint.move (the checkpoint with `pending` first, the event, the checkpoint again), so a stop
// between its writes replays the event by its key; a resume calls replayPending first. The moves that write no event write
// the checkpoint alone and are named where they are: the intent to commit (`committing`), `engine` before Test, the reset
// after a fault line, and a Build that starts again (a changed process version, a commit whose tree is gone). A stop
// between any two writes of a step leaves a state this file reads again; the table is in the task report.
//
// Restarts. A checkpoint with `engine` set belongs to the process that was running a worker step or Test (isRestart in
// resume.js). The resume kills what the checkpoint's tally and the pid files record, removes the leftovers
// (sweepLeftovers), closes the dead worker's tally, writes one `interrupted` event with reason engine-restart carrying the
// worker block (its tokens, counted once), and repeats that step: no try, no trip. The count `restarts["{station}.{step}"]`
// is per visit; a second restart in the same step is a fault of the setup (one line, the item left at its checkpoint, the
// count reset so the next run tries the step again).
//
// What a try starts from. Always `startTree` and `startCard` of the checkpoint (the working copy is restored to the tree and
// handoff-card.txt to the card before every launch): a repeat after a restart and a fresh try keep both as recorded; a new
// visit, a trip back, and try 2 after a partial card or a ceiling take new ones in the move that ends the earlier state.
//
// Prints. Text from issues, cards, git and tools goes through `collapse` before it is printed or written to an event.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const workspace = require('./workspace');
const checkpoint = require('./checkpoint');
const events = require('./events');
const claimMod = require('./claim');
const admitMod = require('./admit');
const build = require('./build');
const { runTest } = require('./test-step');
const shapes = require('./shapes');
const tries = require('./tries');
const { isRestart, sweepLeftovers } = require('./resume');
const { closeTally } = require('./tally');
const { readAllowance, roomFor, noFile, waitingText } = require('./allowance');
const { lstatType } = require('../path-guard');

const { collapse } = build;
const STEP = Object.freeze({ station: 'build', step: 'implement' });
const MACHINE = 'machine';

class SetupFault extends Error {}

const without = (obj, keys) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !keys.includes(k)));
const toMs = (now) => { const v = typeof now === 'function' ? now() : now; return v instanceof Date ? v.getTime() : new Date(v === undefined ? Date.now() : v).getTime(); };
const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
const minutes = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

function makeState({ ctx, deps, signal }) {
  const account = ctx.account && typeof ctx.account === 'object' ? ctx.account : { name: ctx.account, source: null };
  const itemDir = checkpoint.itemDir(ctx.dir, ctx.slug.split('/')[1], ctx.number);
  const bootId = typeof deps.bootId === 'function' ? deps.bootId() : (deps.bootId === undefined ? null : deps.bootId);
  const s = {
    ctx, deps, signal, dir: ctx.dir, slug: ctx.slug, number: ctx.number, where: `${ctx.slug}#${ctx.number}`,
    itemDir, workDir: path.join(itemDir, 'work'), outDir: path.join(itemDir, 'workers'),
    settingsDir: deps.settingsDir || path.join(ctx.dir, 'settings'), proc: ctx.process, who: account, account: account.name,
    exec: deps.exec, github: ctx.github, machine: ctx.machine || deps.machine || os.hostname(), unchecked: ctx.unchecked === true,
    pid: deps.pid, bootId, alive: deps.alive, chk: null,
  };
  s.say = (text) => { if (deps.print) deps.print(collapse(`#${ctx.number}  ${text}`, 300)); };
  s.now = () => toMs(ctx.now);
  s.installed = `${ctx.process.process}@${ctx.process.version}`;
  s.step = shapes.workerSteps(ctx.process).get('build.implement');
  return s;
}

const at = (s) => ({ exec: s.exec, github: s.github, workDir: s.workDir });
const ev = (s, fields) => ({ repo: s.slug, item: s.number, ...fields });
const stepWord = (st, sp) => `${st} · ${sp}`;

// One move: the checkpoint is read from disk first, so a stale copy is never written back (runBuild writes `starts`).
function mv(s, patch, event) {
  return checkpoint.move({ dir: s.dir, itemDir: s.itemDir, checkpoint: checkpoint.readCheckpoint(s.itemDir), patch, event: ev(s, event), now: s.ctx.now, account: s.account });
}
// The checkpoint alone, for the writes that carry no event.
function put(s, patch) {
  return checkpoint.writeCheckpoint(s.itemDir, checkpoint.bump(checkpoint.readCheckpoint(s.itemDir), patch), s.ctx.now);
}

const workerBlock = (b) => ({ model: b.model, effort: b.effort, turns: b.turns, firstTurn: b.firstTurn, rewritten: b.rewritten, tokens: b.tokens, byModel: b.byModel });
const splitModel = (v) => { const [model, effort] = String(v).split('/'); return { model, effort }; };

// ---- waits ----

const scopeOf = (s, name) => (name === MACHINE ? MACHINE : name === 'repo' ? `repo:${s.slug}` : name === 'setup' ? `setup:${s.where}` : `item:${s.where}`);
function endWaits(s, ...names) {
  for (const n of names) events.endWait({ dir: s.dir, scope: scopeOf(s, n), now: s.ctx.now, account: s.account });
}

// One `waiting` event per start of a wait (events.startWait), one printed line, and the run's result. `reason` is one of the
// vocabulary's; `scope` says whose wait it is: the machine's (no allowance), the repository's (questions, a fault of its
// setup) or the item's (tokens, a fault of the item's step).
function waitFor(s, reason, text, { scope, station, step, taken = true } = {}) {
  if (!shapes.WAITING_REASONS.includes(reason)) throw new Error(`${reason} is not a waiting reason`);
  const mine = scope || (reason === 'no-allowance' ? MACHINE : reason === 'setup' ? 'setup' : 'item');
  const one = collapse(text, 300);
  const fields = mine === MACHINE ? { repo: null, item: null } : mine === 'repo' ? { repo: s.slug, item: null } : { repo: s.slug, item: s.number };
  const wrote = events.startWait({ dir: s.dir, scope: scopeOf(s, mine), event: { kind: 'waiting', ...fields, ...(station ? { station, step } : {}), reason, text: one }, now: s.ctx.now, account: s.account });
  if (wrote.written || !s.deps.quietWaits) s.say(`waiting (${reason}): ${one}`);
  return { end: 'waiting', reason, text: one, taken };
}
const waitSetup = (s, text, opts = {}) => waitFor(s, 'setup', text, { taken: opts.taken === undefined ? true : opts.taken });

function allowanceGate(s) {
  const a = readAllowance({ dir: s.dir, now: s.ctx.now, account: s.who });
  let wait = null;
  if (a.ok) { if (!roomFor(a.file).ok) wait = ['tokens', waitingText(a, s.who)]; } else if (!(s.unchecked && noFile(a.reason))) wait = ['no-allowance', waitingText(a, s.who)];
  if (!wait) { endWaits(s, MACHINE, 'item'); return null; }
  if (wait[0] === 'tokens') { endWaits(s, MACHINE); return waitFor(s, 'tokens', wait[1], { scope: 'item', ...STEP }); }
  endWaits(s, 'item');
  return waitFor(s, 'no-allowance', wait[1], { scope: MACHINE });
}

// ---- holds, trips, faults ----

function hold(s, reason, text, { station, step, extra = {} } = {}) {
  if (!shapes.HELD_REASONS.includes(reason)) throw new Error(`${reason} is not a held reason`);
  const one = collapse(text, 400);
  mv(s, { held: { reason, text: one, ...extra }, worker: null, engine: null }, { kind: 'held', station: station || STEP.station, step: step || STEP.step, reason, text: one });
  s.say(`${stepWord(station || STEP.station, step || STEP.step)}    held (${reason}): ${one}`);
  return { end: 'held', reason, text: one };
}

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

// A trip back to Build: the next step's material is on disk before the event that sends the item back; the edits stay and
// a new start tree and card are taken in the move. A third one holds the item instead.
function tripBack(s, cp, { reason, station, step, tryNo, material, added }) {
  if (!shapes.SENT_BACK_REASONS.includes(reason)) throw new Error(`${reason} is not a sent-back reason`);
  if (cp.roundTrips >= s.proc.roundTrips) {
    return hold(s, 'third-trip-back', `${s.where}: a third trip back to build would be needed (${reason}); it takes a decision from you`, { station, step });
  }
  checkpoint.writeMaterial(s.itemDir, { ...material, forVisit: (cp.visit || 1) + 1, added });
  const startTree = workspace.stageTree(at(s));
  const startCard = checkpoint.readCard(s.itemDir);
  const trips = cp.roundTrips + 1;
  mv(s, { roundTrips: trips, visit: (cp.visit || 1) + 1, ends: [], restarts: {}, last: { ...STEP, try: 0 }, startTree, startCard, worker: null, engine: null }, { kind: 'sent-back', station, step, try: tryNo, to: 'build', reason });
  s.say(`${stepWord(station, step)}    ${reason} → back to build (trip ${trips} of ${s.proc.roundTrips})`);
  return null;
}

// Build starts again as a new visit with no trip counted: the edits stay, the tiers are resolved again.
function restartBuild(s, extra = {}) {
  const startTree = workspace.stageTree(at(s));
  const startCard = checkpoint.readCard(s.itemDir);
  const cp = checkpoint.readCheckpoint(s.itemDir);
  put(s, { visit: (cp.visit || 1) + 1, ends: [], restarts: {}, last: { ...STEP, try: 0 }, startTree, startCard, committing: null, worker: null, engine: null, ...extra });
}

// ---- admit and claim ----

async function admitPath(s) {
  const { ctx } = s;
  const a = admitMod.admit({ github: s.github, slug: s.slug, number: s.number, host: s.machine, dir: s.dir, process: s.proc, account: s.who, now: ctx.now, policy: ctx.policy, named: ctx.mode === 'named', unchecked: s.unchecked });
  if (a.gone) { s.say(a.text); return { end: 'refused', reason: 'gone', text: collapse(a.text), taken: true }; }
  if (a.refused) { s.say(`refused (${a.refused}): ${collapse(a.text)}`); return { end: 'refused', reason: a.refused, text: collapse(a.text), taken: true }; }
  if (a.queued) { s.say(a.text); return { end: 'waiting', reason: 'queued', text: collapse(a.text), taken: false }; }
  if (a.waiting) {
    const scope = a.waiting === 'no-allowance' ? MACHINE : a.waiting === 'tokens' ? 'item' : 'repo';
    return waitFor(s, a.waiting, a.text, { scope, taken: false, ...(a.waiting === 'tokens' ? STEP : {}) });
  }
  endWaits(s, 'repo', MACHINE, 'item');
  const { plan } = a;
  const run = workspace.nextRun(s.github.listBranches(s.slug, `item/${s.number}-`), s.number);
  const branch = workspace.branchName(s.number, run);
  const claimed = (s.deps.claimIssue || claimMod.claimIssue)({ github: s.github, slug: s.slug, number: s.number, runId: ctx.runId, now: ctx.now, host: s.machine });
  if (!claimed.ok) {
    if (claimed.reason === 'claimed') {
      if (!admitMod.alreadyRefused(s.dir, s.slug, s.number, 'claimed')) {
        events.appendEvent({ dir: s.dir, event: ev(s, { kind: 'refused', station: 'schedule', step: 'admit', reason: 'claimed' }), now: ctx.now, account: s.account });
      }
      s.say(`refused (claimed): ${collapse(claimed.detail)}`);
      return { end: 'refused', reason: 'claimed', text: collapse(claimed.detail), taken: true };
    }
    s.say(`the claim could not be written (${collapse(claimed.detail)}); nothing was changed`);
    return { end: 'faulted', reason: 'transport', text: collapse(claimed.detail), taken: false };
  }
  if (claimed.labelFailed) s.say(`the claim stands; ${collapse(claimed.labelFailed)}`);
  checkpoint.writeAdmit(s.itemDir, plan);
  checkpoint.writeMaterial(s.itemDir, { issue: plan.issue.body, convention: plan.conventions.map((c) => ({ read: c.read, text: c.text })) });
  const first = {
    v: 1, item: s.where, process: plan.process, route: plan.route, card: plan.card, branch, models: plan.models, commit: '', pushed: false,
    last: { station: 'schedule', step: 'claim', try: 1 }, roundTrips: 0, restarts: {}, worker: null, pr: null, at: new Date(s.now()).toISOString(),
    starts: 0, ends: [], engine: null,
  };
  checkpoint.move({ dir: s.dir, itemDir: s.itemDir, checkpoint: first, event: admitMod.plannedEvent({ plan, slug: s.slug, number: s.number }), now: ctx.now, account: s.account });
  s.say(`admitted · claimed · branch ${branch}`);
  return null;
}

async function workspacePhase(s, cp) {
  const began = s.now();
  const baseRef = s.github.defaultBranch(s.slug);
  const made = workspace.create({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run: workspace.runOf(cp.branch), baseRef });
  if (made.leftover) s.say(`${made.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
  const tree = workspace.headTree({ exec: s.exec, github: s.github, workDir: made.workDir });
  mv(s, { base: made.base, commit: made.base, pushed: false, last: { station: 'schedule', step: 'workspace', try: 1 }, visit: 1, ends: [], restarts: {}, startTree: tree, startCard: null, tested: false, engine: null }, { kind: 'finished', station: 'schedule', step: 'workspace', try: 1, outcome: 'passed', ms: Math.max(0, s.now() - began) });
  return null;
}

// ---- Build ----

function phaseOf(cp) {
  const { station, step, try: n } = cp.last;
  if (station === 'schedule') return step === 'claim' ? 'workspace' : 'implement';
  if (station === 'build' && step === 'implement') return n > (cp.ends || []).length ? 'checks' : 'implement';
  if (station === 'build' && step === 'commit') return 'test';
  if (station === 'test') return 'done';
  return 'unknown';
}

function gapText(s, end) { return `${s.where}: the worker met a gap it cannot settle: ${end.question || 'see its card'}${end.reading ? ` (its reading: ${end.reading})` : ''}`; }

async function implementPhase(s, cp) {
  const { step } = s;
  if (cp.process !== s.installed) {
    // the tiers are resolved again, with the policy on main now; a policy that cannot be had leaves the item as it is
    let models;
    try {
      const got = s.ctx.policy === undefined ? admitMod.readPolicy(s.github, s.slug) : { policy: s.ctx.policy };
      if (got.bad) return waitSetup(s, got.bad);
      models = admitMod.modelsFor(s.proc, got.policy);
    } catch (err) {
      return waitSetup(s, `the policy file could not be used to resolve the tiers again (${collapse(err.message, 200)})`);
    }
    restartBuild(s, { process: s.installed, models });
    s.say(`the process data changed (${cp.process} → ${s.installed}): build starts again, no trip counted`);
    return null;
  }
  const verdict = tries.afterEnds({ ends: cp.ends, silences: cp.restarts.silences || 0, tries: step.tries });
  if (verdict.kind === 'fault') return silenceFault(s, cp, 'build · implement');
  if (verdict.kind === 'gap') return hold(s, 'gap', gapText(s, verdict.end), { extra: { question: verdict.end.question || '' } });
  if (verdict.kind === 'hold') {
    return hold(s, verdict.reason, `${s.where}: build · implement used both tries, each ending ${verdict.reason === 'ceiling' ? 'at a ceiling or with a partial card' : 'with no valid card or a dead process'}`);
  }
  const tryNo = cp.ends.length + 1;
  const gate = allowanceGate(s);
  if (gate) return gate;
  const material = { ...materialOf(s, cp) };
  const earlier = cp.ends[cp.ends.length - 1];
  if (verdict.continued && earlier && earlier.account) material['earlier-try'] = earlier.account;
  const limits = build.checkLimits(material, step.material);
  if (!limits.ok) return waitSetup(s, `${limits.over.map((o) => `${o.kind} is ${o.size} characters; the limit is ${o.limit}`).join('; ')}`, STEP);
  workspace.restoreTree({ ...at(s), tree: cp.startTree });
  if (cp.startCard === null || cp.startCard === undefined) checkpoint.removeCard(s.itemDir); else checkpoint.writeCard(s.itemDir, cp.startCard);

  const name = `build-${s.number}-${(cp.starts || 0) + 1}`;
  const startedAt = s.now();
  const { model, effort } = splitModel(cp.models[STEP.step]);
  mv(s, { worker: { name, step: 'build.implement', try: tryNo, tally: `workers/${name}.tally.jsonl` }, engine: { pid: s.pid, bootId: s.bootId } }, { kind: 'started', ...STEP, try: tryNo, due: new Date(startedAt + step.due * 1000).toISOString() });
  s.say(`build · implement    worker started ${hhmm(startedAt)} (${model}${effort ? `, ${effort}` : ''}) · due by ${hhmm(startedAt + step.due * 1000)}`);
  const admitted = checkpoint.readAdmit(s.itemDir);
  const r = await build.runBuild({
    ctx: {
      proc: s.proc, projectCard: admitted.projectCard, itemDir: s.itemDir, workDir: s.workDir, settingsDir: s.settingsDir, number: s.number, title: admitted.issue.title,
      account: s.account, model, effort, exec: s.exec, github: s.github, outDir: s.outDir, readPaths: s.deps.readPaths || [], launchWorker: s.deps.launchWorker,
      deps: s.deps.workerDeps, now: s.ctx.now, ...(s.deps.platform ? { platform: s.deps.platform } : {}), ...(s.deps.env ? { env: s.deps.env } : {}), ...(s.deps.bin ? { bin: s.deps.bin } : {}),
    },
    try: tryNo, material, signal: s.signal,
  });
  return afterWorker(s, cp, r, { tryNo, startedAt });
}

// The closing move of a worker step: one event with the worker block, whatever the end (every started worker ends in
// exactly one event with its tokens), and the checkpoint's `ends`, `last` and counts.
function afterWorker(s, cp, r, { tryNo, startedAt }) {
  const base = { ...STEP, try: tryNo };
  if (r.setupFault || r.refused) {
    const detail = r.setupFault ? r.detail : `a material kind is over its limit (${r.refused.join(', ')})`;
    mv(s, { worker: null, engine: null }, { kind: 'interrupted', ...base, reason: 'launch-error' });
    return waitSetup(s, detail, STEP);
  }
  const block = r.block ? workerBlock(r.block) : null;
  const ms = Math.max(0, s.now() - startedAt);
  const closing = (kind, extra = {}) => ({ kind, ...base, ...(block ? { worker: block } : {}), ...extra });
  if (r.outcome === 'died' && r.reason === 'launch-error') {
    mv(s, { worker: null, engine: null }, closing('interrupted', { reason: 'launch-error' }));
    return waitSetup(s, r.detail || 'the worker could not be started', STEP);
  }
  if (r.outcome === 'interrupted' && r.reason !== 'silence') {
    mv(s, { worker: null, engine: null }, closing('interrupted', { reason: r.reason }));
    s.say(`build · implement    stopped (${r.reason}); the tokens so far are counted`);
    return { end: 'interrupted', reason: r.reason };
  }
  const card = r.card || { status: 'none' };
  let entry;
  let passed = false;
  if (r.outcome === 'interrupted') entry = { outcome: 'interrupted', reason: 'silence', card: null };
  else if (r.outcome === 'died') entry = { outcome: 'died', reason: r.reason, card: null };
  else if (card.status === 'gap') entry = { outcome: r.outcome, reason: r.reason, card: 'gap', question: card.question || '', reading: card.reading || null };
  else if (r.outcome === 'ceiling') entry = { outcome: 'ceiling', reason: r.reason, card: card.status };
  else if (card.status === 'done') {
    let chk;
    try { chk = checksOf(s, cp, r); } catch (err) {
      // the worker ended and its tally is closed: its tokens are counted by this event, and the step is repeated by the next run
      mv(s, { worker: null, engine: null }, closing('interrupted', { reason: 'launch-error' }));
      return waitSetup(s, `the checks after build could not be made: ${collapse(err && err.message ? err.message : String(err), 300)}`);
    }
    if (chk.incompleteStream || chk.status === 'none') entry = { outcome: 'ended', reason: null, card: 'none' };
    else { passed = true; s.chk = chk; }
  } else entry = { outcome: 'ended', reason: null, card: card.status };
  const keep = without(cp.restarts, ['build.implement', 'silences']);
  if (passed) {
    mv(s, { worker: null, engine: null, last: { ...STEP, try: tryNo }, restarts: keep }, { kind: 'finished', ...base, outcome: 'ended', ms, ...(block ? { worker: block } : {}) });
    s.say(`build · implement    passed · ${block ? block.turns : 0} turns · ${minutes(ms)}`);
    return null;
  }
  const ends = [...cp.ends, entry];
  const patch = { worker: null, engine: null, ends, last: { ...STEP, try: ends.length }, restarts: entry.reason === 'silence' ? { ...keep, silences: (cp.restarts.silences || 0) + 1 } : keep };
  if (tries.familyOf(entry) === 'ceiling' && ends.length < s.step.tries) {
    entry.account = tries.accountOf({ outputFile: r.outputFile, workDir: s.workDir, outcome: entry.outcome, reason: entry.reason, card: entry.card, block: r.block });
    patch.startTree = workspace.stageTree(at(s));
    patch.startCard = checkpoint.readCard(s.itemDir);
  }
  const closer = entry.outcome === 'ended' || entry.outcome === 'ceiling' ? closing('finished', { outcome: entry.outcome, ms, ...(entry.reason ? { reason: entry.reason } : {}) }) : closing('interrupted', { reason: entry.reason });
  mv(s, patch, closer);
  s.say(`build · implement    ${entry.outcome}${entry.reason ? ` (${entry.reason})` : ''}${entry.card ? ` · card ${entry.card}` : ''} · try ${tryNo} of ${s.step.tries}`);
  return null;
}

// Two silences in a row: a fault of the setup. One line, the count reset so the next run tries the step again.
function silenceFault(s, cp, where, { inBuild = true } = {}) {
  put(s, { restarts: without(cp.restarts, ['silences']), ...(inBuild ? { ends: [], last: { ...STEP, try: 0 } } : {}) });
  const text = `${s.where}: two silences in a row in ${where}; the item stays at its checkpoint, and the next run tries the step again`;
  s.say(text);
  return { end: 'faulted', reason: 'silences', text };
}

// ---- the checks after Build, and the commit ----

function freshCard(s, admitted) {
  const file = s.github.fileAtMain(s.slug, admitMod.CARD_PATH);
  if (file === null) throw new SetupFault(`the project card is not on the default branch any more (${admitMod.CARD_PATH})`);
  let card;
  try { card = shapes.parseProjectCard(file.text); } catch (err) { throw new SetupFault(`the project card does not parse (${collapse(err.message, 120)})`); }
  const verdict = shapes.validateProjectCard(card);
  if (!verdict.ok) throw new SetupFault(`the project card is not valid (${collapse(verdict.errors.join('; '), 200)})`);
  return { ...admitted, screens: card.screens };
}

function streamsOf(s) {
  let names = [];
  try { names = fs.readdirSync(s.outDir); } catch { return []; }
  return names.map((n) => /^build-\d+-(\d+)\.out\.jsonl$/.exec(n)).filter(Boolean).sort((a, b) => Number(a[1]) - Number(b[1])).map((m) => path.join(s.outDir, m[0]));
}

function checksOf(s, cp, r) {
  const admitted = checkpoint.readAdmit(s.itemDir);
  return build.afterBuild({
    ctx: { ...at(s), base: cp.base, projectCard: freshCard(s, admitted.projectCard), material: materialOf(s, cp) },
    workerStreams: streamsOf(s), status: (r && r.card && r.card.status) || 'done',
  });
}

async function checksPhase(s, cp) {
  if (cp.committing) return commitResume(s, cp);
  const chk = s.chk || checksOf(s, cp, null);
  s.chk = null;
  if (chk.incompleteStream) {
    const text = `${s.where}: the worker's stream is gone, so what it read cannot be checked; nothing was changed`;
    s.say(text);
    return { end: 'faulted', reason: 'incomplete-stream', text };
  }
  if (chk.screens.length) {
    return hold(s, 'screen-path', `${s.where}: the change touches ${chk.screens.map((p) => collapse(p, 100)).join(', ')} under a screen path of the project card`, { station: 'build', step: 'implement' });
  }
  if (chk.missingConventions.length) return conventionTrip(s, cp, chk);
  return commit(s, cp, chk.tree);
}

function conventionTrip(s, cp, chk) {
  const material = { ...materialOf(s, cp) };
  const have = new Map((material.convention || []).map((d) => [d.read, d]));
  for (const m of chk.missingConventions) {
    const file = s.github.fileAtMain(s.slug, m.read);
    if (file === null) throw new SetupFault(`the convention document ${collapse(m.read, 100)} is not on the default branch`);
    have.set(m.read, { read: m.read, text: file.text });
  }
  const docs = [...have.values()];
  const total = docs.reduce((n, d) => n + d.text.length, 0);
  const limit = s.step.material.convention;
  if (total > limit) throw new SetupFault(`the convention documents would total ${total} characters; the limit is ${limit}, so the missing one cannot be handed over`);
  return tripBack(s, cp, { reason: 'convention-not-read', ...STEP, tryNo: cp.last.try, material: { ...material, convention: docs }, added: chk.missingConventions.map((m) => m.read) });
}

const intentWriter = (s) => ({ tree, parent }) => put(s, { committing: { tree, parent } });

function commit(s, cp, tree) {
  const admitted = checkpoint.readAdmit(s.itemDir);
  const message = collapse(`${admitted.issue.title} (#${s.number})`, 120);
  const began = s.now();
  const r = workspace.commitAndPush({ ...at(s), branch: cp.branch, message, tree, onIntent: intentWriter(s) });
  return commitDone(s, cp, r, began);
}

async function commitResume(s, cp) {
  const admitted = checkpoint.readAdmit(s.itemDir);
  const r = workspace.finishCommit({ ...at(s), branch: cp.branch, committing: cp.committing, message: collapse(`${admitted.issue.title} (#${s.number})`, 120) });
  if (r.state === 'lost') {
    s.say(`the commit could not be finished (${collapse(r.detail)}); build starts again, no trip counted`);
    restartBuild(s);
    return null;
  }
  return commitDone(s, cp, r, s.now());
}

function commitDone(s, cp, r, began) {
  let pushed = r.pushed === true;
  if (!pushed) {
    const p = workspace.push({ ...at(s), branch: cp.branch });
    if (!p.pushed) return waitSetup(s, p.detail || r.detail || 'the branch could not be pushed', { station: 'build', step: 'commit' });
    pushed = true;
  }
  mv(s, { commit: r.commit, pushed, committing: null, last: { station: 'build', step: 'commit', try: cp.last.try } }, { kind: 'finished', station: 'build', step: 'commit', try: cp.last.try, outcome: 'passed', ms: Math.max(0, s.now() - began) });
  s.say(`build · commit       pushed ${r.commit.slice(0, 7)} on ${cp.branch}`);
  return null;
}

// ---- Test ----

async function testPhase(s, cp) {
  const admitted = checkpoint.readAdmit(s.itemDir);
  const tree = workspace.headTree(at(s));
  const began = s.now();
  put(s, { engine: { pid: s.pid, bootId: s.bootId }, worker: null });
  const r = await runTest({
    ctx: { ...at(s), itemDir: s.itemDir, outDir: s.outDir, proc: s.proc, projectCard: admitted.projectCard },
    tree, signal: s.signal, runTestCommand: s.deps.runTestCommand,
  });
  const base = { station: 'test', step: 'affected', try: 1 };
  const ms = Math.max(0, s.now() - began);
  if (r.setupFault) {
    put(s, { engine: null });
    if (r.treeMoved) {
      const text = `${s.where}: HEAD or the index moved while the test command ran; the committed tree is not what was tested, and the item stays at its checkpoint`;
      s.say(text);
      return { end: 'faulted', reason: 'tree-moved', text };
    }
    return waitSetup(s, r.detail || 'the test command could not be run', { station: 'test', step: 'affected' });
  }
  if (r.outcome === 'interrupted') {
    const silent = r.reason === 'silence';
    const silences = (cp.restarts.silences || 0) + (silent ? 1 : 0);
    mv(s, { engine: null, restarts: silent ? { ...cp.restarts, silences } : cp.restarts }, { kind: 'interrupted', ...base, reason: r.reason });
    if (!silent) { s.say(`test · affected      stopped (${r.reason})`); return { end: 'interrupted', reason: r.reason }; }
    if (silences >= 2) return silenceFault(s, checkpoint.readCheckpoint(s.itemDir), 'test · affected', { inBuild: false });
    return null;
  }
  if (r.outcome === 'failed') {
    return tripBack(s, cp, { reason: 'tests-failed', station: 'test', step: 'affected', tryNo: 1, material: { ...materialOf(s, cp), 'failing-output': r.output }, added: [] });
  }
  mv(s, { engine: null, tested: true, last: { station: 'test', step: 'affected', try: 1 }, restarts: without(cp.restarts, ['test.affected', 'silences']) }, { kind: 'finished', ...base, outcome: 'passed', ms });
  s.say(`test · affected      passed · ${minutes(ms)}`);
  return { end: 'tested', reason: null };
}

// ---- resuming ----

// The dead engine's worker step or Test: kill what is recorded, sweep the leftovers, close the tally, one interrupted
// event, one more on the count, and repeat that step. -> null to go on, else a result.
async function recoverRestart(s, cp) {
  const isTest = !cp.worker;
  const where = isTest ? { station: 'test', step: 'affected' } : STEP;
  const key = `${where.station}.${where.step}`;
  const swept = await sweepLeftovers({ itemDir: s.itemDir, settingsDir: s.settingsDir, cp, deps: { workerDeps: s.deps.workerDeps, pid: s.pid }, bootId: s.bootId });
  swept.lines.forEach((l) => s.say(l));
  if (swept.hold) return waitSetup(s, swept.text, where);
  let block = null;
  if (cp.worker && typeof cp.worker.tally === 'string') {
    const file = path.join(s.itemDir, cp.worker.tally);
    if (lstatType(file).type === 'file') block = workerBlock(closeTally(file, { outcome: 'interrupted', reason: 'engine-restart' }));
  }
  const count = ((cp.restarts || {})[key] || 0) + 1;
  mv(s, { worker: null, engine: null, restarts: { ...cp.restarts, [key]: count } }, { kind: 'interrupted', ...where, try: isTest ? 1 : (cp.worker.try || cp.ends.length + 1), reason: 'engine-restart', ...(block ? { worker: block } : {}) });
  if (count < 2) s.say(`${stepWord(where.station, where.step)}    the engine was stopped here; the step starts again, no try and no trip counted`);
  if (count >= 2) {
    put(s, { restarts: without(checkpoint.readCheckpoint(s.itemDir).restarts, [key]) });
    const text = `${s.where}: a second restart in ${stepWord(where.station, where.step)}; the item stays at its checkpoint, and the next run tries the step again`;
    s.say(text);
    return { end: 'faulted', reason: 'restarts', text };
  }
  return null;
}

// The working copy at the checkpoint's commit, else rebuilt from the pushed branch.
function ensureWorkCopy(s, cp) {
  if (!cp.commit) return;
  let head = null;
  try { head = workspace.headAt(at(s)); } catch { /* no working copy, or a damaged one */ }
  if (head === cp.commit || (cp.committing && head !== null)) return;
  const baseRef = s.github.defaultBranch(s.slug);
  const r = workspace.restoreTo({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, branch: cp.branch, commit: cp.commit, pushed: cp.pushed, base: cp.base, baseRef });
  s.say(`the working copy was ${r.cloned ? 'cloned again' : 'put back'} at ${cp.commit.slice(0, 7)}`);
  if (r.leftover) s.say(`${r.leftover.length} earlier working copy folder(s) could not be deleted; the next start tries again`);
}

async function resumePrelude(s) {
  let { checkpoint: cp } = checkpoint.replayPending({ dir: s.dir, itemDir: s.itemDir, now: s.ctx.now, account: s.account });
  if (cp.held || cp.tested) return null;
  if (cp.engine) {
    const kind = isRestart(cp, { pid: s.pid, bootId: s.bootId, alive: s.alive });
    if (kind === 'live') {
      const text = `${s.where}: another engine process (pid ${cp.engine.pid}) is working on it; nothing was changed`;
      s.say(text);
      return { end: 'faulted', reason: 'engine-running', text };
    }
    if (kind) {
      const out = await recoverRestart(s, cp);
      if (out) return out;
      cp = checkpoint.readCheckpoint(s.itemDir);
    }
  }
  ensureWorkCopy(s, cp);
  return null;
}

// ---- the loop ----

async function drive(s) {
  for (;;) {
    if (s.signal && s.signal.aborted) return { end: 'interrupted', reason: s.signal.reason === 'pause' ? 'pause' : 'engine-restart', taken: true };
    if (s.deps.between) s.deps.between();
    const cp = checkpoint.readCheckpoint(s.itemDir);
    if (cp.held) return { end: 'held', reason: cp.held.reason, text: cp.held.text, taken: true };
    if (cp.tested) return { end: 'tested', reason: null, taken: true };
    const phase = phaseOf(cp);
    let out = null;
    if (phase === 'workspace') out = await workspacePhase(s, cp);
    else if (phase === 'implement') out = await implementPhase(s, cp);
    else if (phase === 'checks') out = await checksPhase(s, cp);
    else if (phase === 'test') out = await testPhase(s, cp);
    else out = { end: 'faulted', reason: 'checkpoint', text: `${s.where}: its checkpoint's last step ${collapse(`${cp.last.station} · ${cp.last.step}`)} is not one this engine knows` };
    if (out) return { ...out, taken: true };
    endWaits(s, 'setup');
  }
}

// A throw is one line and a result, never an unhandled rejection. A fault of the setup (a git or credential failure, a file
// of the repository that is not there) waits at the checkpoint; a failed read of GitHub changes nothing.
function failure(s, err) {
  const text = collapse(err && err.message ? err.message : String(err), 300);
  const name = err && err.name;
  if (name === 'CheckpointError') {
    s.say(`its checkpoint is damaged (${text}); nothing was changed`);
    return { end: 'faulted', reason: 'checkpoint-damaged', text, taken: true };
  }
  if (err instanceof SetupFault || name === 'WorkspaceError' || name === 'NoCredentialError') {
    try { return waitSetup(s, text); } catch (inner) { s.say(collapse(inner.message)); return { end: 'faulted', reason: 'setup', text, taken: true }; }
  }
  s.say(`${name === 'GithubError' ? 'GitHub could not be read' : 'stopped'}: ${text}; nothing was changed`);
  return { end: 'faulted', reason: name === 'GithubError' ? 'github' : 'error', text, taken: false };
}

// ctx: { github, slug, number, dir, account, runId, now, mode, process, unchecked, machine, policy (a test seam: absent, the policy is read from main) }
// deps: { exec, print, pid, bootId, alive, settingsDir, launchWorker, runTestCommand, workerDeps, claimIssue, between, ... }
// -> { end: 'tested' | 'held' | 'waiting' | 'interrupted' | 'faulted' | 'refused', reason, text, taken }
async function runItem({ ctx, deps, signal }) {
  const s = makeState({ ctx, deps, signal });
  try {
    let cp = checkpoint.readCheckpoint(s.itemDir);
    if (cp === null) {
      const out = await admitPath(s);
      if (out) return out;
    } else {
      const out = await resumePrelude(s);
      if (out) return { ...out, taken: true };
      cp = null;
    }
    return await drive(s);
  } catch (err) {
    return failure(s, err);
  }
}

module.exports = { runItem, sweepLeftovers, isRestart, phaseOf };
