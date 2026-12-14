'use strict';
// The engine's admit step (#6384): every condition a named or picked item must meet before the engine claims it.
//  - admit(...) -> { ok: true, plan } | { ok: false, refused: reason, text, event } | { ok: false, waiting, text } |
//    { ok: false, queued: true, text } | { ok: false, gone: true, text }. It claims nothing (run-item.js calls claimIssue
//    after it succeeded) and writes no event at all: a refusal carries its own, and the caller appends it with recordRefusal
//    once it knows the engine was not being stopped (a read a Ctrl-C took down fails closed and is no refusal). One `refused`
//    event per (repository, item, reason): an earlier line of events.jsonl with the same three stops a second one.
//  - A closed issue, a missing one and a pull request number are `gone`: no event, no claim; the named entry is taken.
//    Any other GithubError of a read (and of the claim read) propagates: the caller prints one line and changes nothing.
//  - Reasons are the REFUSED_REASONS of shapes.js. A fault of the repository (no card, a card that does not validate, a
//    `tests.affected` the launcher would refuse, a convention document missing from main or of a wrong form) is
//    `waiting: 'setup'`, never a refusal: it is not the item's. `engine: on|off` is the loop's rule, not admit's.
//  - Order: gone, engine-settings, the door's verdict (door.js's reading order: claim, line, blockers, failing-base, size,
//    set-aside, order, body), the card's tests.* setup waits, the policy and models read, then a screen path or conventions
//    over the limit (held until the repository's setup is known good), then the waits (queued, questions, allowance).
//  - Blockers: door.js's `blockers` (one verdict as dispatch's queue pull gives, fail closed).
//  - Limits are read from the process data by door.js's `limits`; nothing here holds a number.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const { GithubError } = require('./claim');
const { allowanceWait } = require('./allowance');
const { noticeNotCounted } = require('./admin-labels');
const { readCheckpoint, waitsForYou, atAccept } = require('./checkpoint');
const { appendEvent } = require('./events');
const { STEPS, routeWorkerSteps, parseEventLines } = require('./shapes');
const { CARD_PATH, POLICY_PATH, readMain, keyFilesOf, gatherDoor, verdict, DoorSetupError } = require('./door');
const { isPart } = require('./order');
const { loadRelease } = require('./release');
const { resolve } = require('../model-profiles/profiles');
const { parsePolicyModelConfig } = require('../model-profiles/policy-fragment');
const { LABELS } = require('../issues/record-vocabulary');

const ROUTE = 'small';
const AFFECTED = /^[A-Za-z0-9._\/:=-]+( [A-Za-z0-9._\/:=-]+)*$/;
const { oneLine } = files;

const hasLabel = (issue, name) => issue.labels.includes(name);
const wait = (waiting, text) => ({ ok: false, waiting, text });

// The checkpoints of other items in this repository: [{ item, held, question, takeOut, tested, reviewed }]; `tested` and `reviewed`
// are false for an item at a Merge step, which is active.
function siblings(dir, slug, number) {
  const root = path.join(dir, 'items');
  let names;
  try { names = fs.readdirSync(root); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  const out = [];
  const folder = new RegExp(`^${slug.split('/')[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);
  for (const name of names) {
    if (name.startsWith('.')) continue; // a stranded `.gone-*` or `.cloning-*` is no item
    let cp;
    try { cp = readCheckpoint(path.join(root, name)); } catch {
      // a checkpoint that cannot be read says nothing of the item's state: it counts as active, so nothing starts beside it
      const m = folder.exec(name);
      if (m && Number(m[1]) !== number) out.push({ item: `items/${name}`, held: false, question: false, tested: false, reviewed: false });
      continue;
    }
    if (!cp || typeof cp.item !== 'string' || !cp.item.startsWith(`${slug}#`) || cp.item === `${slug}#${number}`) continue;
    // a tested or reviewed item at a Merge step before Accept is still being worked (merge.js loads this file: required when called)
    const working = require('./merge').atMerge(cp);
    // `takeOut` rides along: checkpoint.waitsForYou reads it, so admit and `engine status` count a take-out the same way
    out.push({ item: cp.item, held: Boolean(cp.held), question: Boolean(cp.question) || atAccept(cp), takeOut: cp.takeOut || null, tested: cp.tested === true && !working, reviewed: cp.reviewed === true && !working });
  }
  return out;
}

// Has events.jsonl a `refused` line for this repository, item and reason? An unreadable line is skipped.
function alreadyRefused(dir, slug, number, reason) {
  const text = files.readText(path.join(dir, 'events.jsonl'));
  if (text === null) return false;
  return parseEventLines(text).some((l) => l.event && l.event.kind === 'refused' && l.event.repo === slug && l.event.item === number && l.event.reason === reason);
}

// `text` rides only on a `large` refusal: its numbers are the reason's evidence (the others' text is in the refusal, not the event)
function refusedEvent({ slug, number }, reason, text) {
  return { kind: 'refused', repo: slug, item: number, ...STEPS.ADMIT, reason, ...(reason === 'large' ? { text } : {}) };
}
const refusal = (item, reason, text) => ({ ok: false, refused: reason, text, event: refusedEvent(item, reason, text) });

// Appends a refusal's event, unless this repository, item and reason has one.
function recordRefusal({ dir, event, now, account }) {
  if (!alreadyRefused(dir, event.repo, event.item, event.reason)) appendEvent({ dir, event, now, account });
}

// The fields of a plan's `planned` event; Task 9's move adds repo and item.
function plannedFields(plan) {
  return { process: plan.process, route: plan.route, stations: [...plan.stations], card: plan.card, models: { ...plan.models }, mode: plan.mode };
}

// The whole `planned` event for an item, before events.js completes it.
const plannedEvent = ({ plan, slug, number }) => ({ kind: 'planned', repo: slug, item: number, station: 'schedule', step: 'admit', ...plannedFields(plan) });

// .claude-tweaks/policy.yml on main -> { policy } (an absent file is the defaults) | { bad } for a path of the wrong form; a failed read throws
// GithubError, a file that does not parse throws the parser's Error. The plugin's own in-memory parser, no second YAML reader.
function readPolicy(github, slug, already) {
  const read = already || readMain(github, slug, POLICY_PATH); // `already`: the door's read of the same file, when it made one
  if (read.bad) return { bad: `the policy file ${read.bad}` };
  return { policy: read.file === null ? {} : parsePolicyModelConfig(read.file.text) };
}

function modelsFor(proc, policy, route = 'small') {
  const out = {};
  for (const step of routeWorkerSteps(proc, route).values()) {
    const r = resolve(step.tier, { policy: policy || {} });
    out[step.step] = r.effort ? `${r.model}/${r.effort}` : r.model;
  }
  return out;
}

// { github, slug, number, host, machine, dir, process, account, now, policy, named, checkAllowance }
// `checkAllowance` false: the allowance file is not read (#6556: with cc-router each worker step picks its own account).
function admit({ github, slug, number, host, machine, dir, process: proc, account, now, policy, named = false, checkAllowance = true, say = null, permissions = new Map(), noticed, release = loadRelease({ process: proc }) }) {
  const who = account && typeof account === 'object' ? account : { name: account, source: null };
  const ctx = { slug, number };
  const where = `${slug}#${number}`;

  let issue;
  try { issue = github.issue(slug, number); } catch (err) {
    if (err instanceof GithubError && err.status === 404) return { ok: false, gone: true, text: `${where} does not exist or is a pull request` };
    throw err;
  }
  if (issue.state !== 'OPEN') return { ok: false, gone: true, text: `${where} is closed` };

  if (hasLabel(issue, LABELS.ENGINE_SETTINGS)) return { ok: false, gone: true, text: `${where} is the Engine settings issue, never an item` };
  const setup = (text) => wait('setup', `${slug}: ${text}`);
  let door;
  try {
    door = gatherDoor({ github, slug, number, permissions, host, machine, now, issue, policy, process: proc, release });
  } catch (err) {
    if (err instanceof DoorSetupError) return setup(err.text);
    throw err;
  }
  if (say) {
    noticeNotCounted(say, number, LABELS.AUTO_BUILD, door.grant, noticed);
    noticeNotCounted(say, number, LABELS.SET_ASIDE, door.aside, noticed);
  }
  const v = verdict(door.facts, release);
  let late = null; // a verdict a card mark decided (a screen path, a path no worker may write, a scored file, conventions over the limit, large, and behind the line a body over the limit or not small) is refused after the repository's setup waits (the card's tests.*, the policy)
  if (v.verdict === null) {
    if (v.outside === 'claimed') return refusal(ctx, 'claimed', v.text);
    return refusal(ctx, v.why === 'not-granted' ? 'not-granted' : 'not-ready', v.text); // a closed item never gets here: admit refused it above
  }
  if (v.verdict === 'waits') return refusal(ctx, v.reason, v.text);
  if (v.verdict === 'session') {
    // the card was read only because no early mark decided, so a card mark did (door.js MARKS and walk: the card is read only past
    // every `card: false` mark, and every later mark is `card: true`)
    if (door.facts.card) late = v;
    else return refusal(ctx, v.reason, v.text);
  }
  const card = door.card;

  if (!AFFECTED.test(card.tests.affected)) return setup('tests.affected may hold only letters, digits and ._/:=-, in words one space apart');
  if (card.tests.baseline !== undefined && !AFFECTED.test(card.tests.baseline)) return setup('tests.baseline may hold only letters, digits and ._/:=-, in words one space apart');
  if ('install' in card.tests && !AFFECTED.test(card.tests.install)) return setup('tests.install may hold only letters, digits and ._/:=-, in words one space apart');

  // The policy is read from main in the same moment as the card. `policy` handed in is the test seam; production passes none.
  let models;
  try {
    const got = policy === undefined ? readPolicy(github, slug, door.policyRead) : { policy };
    if (got.bad) return setup(got.bad);
    models = modelsFor(proc, got.policy, ROUTE);
  } catch (err) {
    if (err && err.name === 'NoCredentialError') throw err;
    if (err instanceof GithubError) return setup(`the policy file could not be read (${oneLine(err.message)})`);
    return setup(`the policy file is not usable (${oneLine(err.message)})`);
  }

  if (late) return refusal(ctx, late.reason, late.text);

  const others = siblings(dir, slug, number);
  // an item that waits for the maintainer (held, waiting at Accept, or with a pending question: checkpoint.waitsForYou)
  // gives up its place and counts as a question
  const active = others.filter((o) => !waitsForYou(o) && !o.tested && !o.reviewed);
  if (active.length) return { ok: false, queued: true, text: `${active[0].item} is being worked in ${slug}` };
  const questions = others.filter(waitsForYou).length;
  if (questions >= proc.waitingForYou) return wait('questions', `${questions} questions wait for you in ${slug}`);

  const allowance = checkAllowance ? allowanceWait({ dir, now, account: who }) : null;
  if (allowance) return wait(allowance.reason, allowance.text);

  return {
    ok: true,
    plan: {
      process: `${proc.process}@${proc.version}`,
      route: ROUTE,
      stations: [...proc.routes[ROUTE]],
      card: door.cardSha7,
      projectCard: card,
      models,
      issue: { title: issue.title, body: issue.body },
      // a part's builder is handed its order's body (#7026): only behind the setting line, where a part is let through
      order: door.facts.setting.wider && isPart(issue) && issue.order ? issue.order : null,
      keyFiles: door.facts.keyFiles,
      conventions: door.conventions,
      mode: named ? 'named' : 'loop',
      wider: door.facts.setting.wider,
    },
  };
}

module.exports = { admit, plannedFields, plannedEvent, modelsFor, readPolicy, refusedEvent, recordRefusal, CARD_PATH, POLICY_PATH, AFFECTED, keyFilesOf };
