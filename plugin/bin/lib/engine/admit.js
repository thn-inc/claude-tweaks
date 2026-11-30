'use strict';
// The engine's admit step (#6384): every condition a named or picked item must meet before the engine claims it.
//  - admit(...) -> { ok: true, plan } | { ok: false, refused: reason, text } | { ok: false, waiting, text } |
//    { ok: false, queued: true, text } | { ok: false, gone: true, text }. It claims nothing (run-item.js calls claimIssue
//    after it succeeded) and writes no waiting event (Task 9 uses events.startWait). A refusal is appended as one `refused`
//    event per (repository, item, reason): an earlier line of events.jsonl with the same three stops a second one.
//  - A closed issue, a missing one and a pull request number are `gone`: no event, no claim; the named entry is taken.
//    Any other GithubError of a read (and of the claim read) propagates: the caller prints one line and changes nothing.
//  - Reasons are the REFUSED_REASONS of shapes.js. A fault of the repository (no card, a card that does not validate, a
//    `tests.affected` the launcher would refuse, a convention document missing from main, `engine: off` for a picked item)
//    is `waiting: 'setup'`, never a refusal: it is not the item's.
//  - Order: gone, the three labels, part-of-an-order, body-too-long, blocked, claim, the card (setup), screen-path,
//    conventions-too-long, then the waits (questions, queued, allowance). The cheap checks come first so nothing is read
//    for an item a label refuses.
//  - Blockers: one verdict as dispatch's queue pull gives (record-dependencies.js's helpers), over the three forms of the
//    body (`Blocked by #N`, `Blocked by owner/name#N`, the symbolic line) and the native `blockedBy`. A state that cannot
//    be read blocks (fail closed). Foreign states are read through `github.api` and handed to bodyForeignBlockers as
//    `states`, so its CLI leg never starts; a spawn that is asked anyway throws and reads null.
//  - Limits are read from the process data (the implement step's material); nothing here holds a number.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const { GithubError, readClaim } = require('./claim');
const { readAllowance, roomFor, noFile, waitingText } = require('./allowance');
const { readCheckpoint } = require('./checkpoint');
const { appendEvent } = require('./events');
const { workerSteps, parseProjectCard, validateProjectCard, parseEventLines } = require('./shapes');
const { conventionsFor, matchesAny } = require('./paths');
const { parseDependencies, partitionByOpenBodyBlockers } = require('../issues/record-dependencies');
const { parseCrossRepoDependencies, parseCrossRepoRef, GRAPHQL_INT_MAX } = require('../issues/cross-repo-refs');
const { bodyForeignBlockers } = require('../issues/cross-repo-states');
const { extractKeyFilesSection } = require('../issues/grouping');
const { resolve } = require('../model-profiles/profiles');

const CARD_PATH = '.claude-tweaks/project-card.yml';
const ROUTE = 'small';
const AFFECTED = /^[A-Za-z0-9._\/:=-]+( [A-Za-z0-9._\/:=-]+)*$/;
const NATIVE_UNREADABLE = 'native blockers (state unreadable)';
const { oneLine } = files;

const hasLabel = (issue, name) => issue.labels.includes(name);
const refuse = (reason, text) => ({ ok: false, refused: reason, text });
const wait = (waiting, text) => ({ ok: false, waiting, text });

// The materials limits of the process data's implement step: { issue, convention }.
function limits(proc) {
  const step = [...workerSteps(proc).values()].find((s) => s.material && Number.isInteger(s.material.issue) && Number.isInteger(s.material.convention));
  if (!step) throw new Error('the process data has no worker step with an issue and a convention material limit');
  return step.material;
}

// One `gh api` read of another repository's issue state -> 'OPEN' | 'CLOSED' | null (unreadable).
function foreignState(github, ref) {
  const parsed = parseCrossRepoRef(ref);
  if (!parsed || parsed.number > GRAPHQL_INT_MAX) return null;
  const r = github.api([`repos/${parsed.repository}/issues/${parsed.number}`, '-q', '.state']);
  if (r.failure || r.status) return null;
  const s = String(r.stdout || '').trim().toUpperCase();
  return s === 'OPEN' || s === 'CLOSED' ? s : null;
}

// This repository's issue state for a `Blocked by #N` line; anything unreadable is 'OPEN' (blocks).
function localState(github, slug, number) {
  if (number > GRAPHQL_INT_MAX) return 'OPEN';
  try { return github.issue(slug, number).state === 'CLOSED' ? 'CLOSED' : 'OPEN'; } catch (err) {
    if (err instanceof GithubError) return 'OPEN';
    throw err;
  }
}

// -> the refs that hold the item: [] when nothing blocks.
function blockers({ github, slug, issue }) {
  const states = {};
  for (const ref of parseCrossRepoDependencies(issue.body)) states[ref] = foreignState(github, ref);
  const foreign = bodyForeignBlockers([{ number: issue.number, body: issue.body }], {
    states,
    spawn: () => { throw new Error('a foreign blocker state was not supplied'); },
    stderr: () => {},
  });
  const open = new Set(parseDependencies(issue.body).filter((n) => localState(github, slug, n) !== 'CLOSED'));
  const refs = partitionByOpenBodyBlockers([{ number: issue.number, body: issue.body }], open, foreign).excluded.flatMap((e) => e.blockedBy.map((b) => (typeof b === 'number' ? `#${b}` : b)));
  const native = issue.blockedBy || { nodes: [], totalCount: 0 };
  if (native.totalCount > native.nodes.length) refs.push(NATIVE_UNREADABLE);
  for (const n of native.nodes) {
    if (!n || typeof n !== 'object') { refs.push(NATIVE_UNREADABLE); continue; }
    const repo = n.repository && typeof n.repository.nameWithOwner === 'string' ? n.repository.nameWithOwner : null;
    if (repo === null) { refs.push(`#${n.number} (state unreadable)`); continue; }
    const state = n.state === 'OPEN' || n.state === 'CLOSED' ? n.state : null;
    if (state === 'CLOSED') continue;
    const same = repo.toLowerCase() === slug.toLowerCase();
    refs.push(`${same ? '' : repo}#${n.number}${state === null ? ' (state unreadable)' : ''}`);
  }
  return [...new Set(refs)];
}

// The checkpoints of other items in this repository: [{ item, held, tested }].
function siblings(dir, slug, number) {
  const root = path.join(dir, 'items');
  let names;
  try { names = fs.readdirSync(root); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  const out = [];
  for (const name of names) {
    let cp;
    try { cp = readCheckpoint(path.join(root, name)); } catch { continue; } // a damaged checkpoint is that item's own matter
    if (!cp || typeof cp.item !== 'string' || !cp.item.startsWith(`${slug}#`) || cp.item === `${slug}#${number}`) continue;
    out.push({ item: cp.item, held: Boolean(cp.held), tested: cp.tested === true });
  }
  return out;
}

// Has events.jsonl a `refused` line for this repository, item and reason? An unreadable line is skipped.
function alreadyRefused(dir, slug, number, reason) {
  const text = files.readText(path.join(dir, 'events.jsonl'));
  if (text === null) return false;
  return parseEventLines(text).some((l) => l.event && l.event.kind === 'refused' && l.event.repo === slug && l.event.item === number && l.event.reason === reason);
}

function refusal({ dir, slug, number, now, accountName }, reason, text) {
  if (!alreadyRefused(dir, slug, number, reason)) {
    appendEvent({ dir, event: { kind: 'refused', repo: slug, item: number, station: 'schedule', step: 'admit', reason }, now, account: accountName });
  }
  return refuse(reason, text);
}

// The fields of a plan's `planned` event; Task 9's move adds repo and item.
function plannedFields(plan) {
  return { process: plan.process, route: plan.route, stations: [...plan.stations], card: plan.card, models: { ...plan.models }, mode: plan.mode };
}

// The whole `planned` event for an item, before events.js completes it.
const plannedEvent = ({ plan, slug, number }) => ({ kind: 'planned', repo: slug, item: number, station: 'schedule', step: 'admit', ...plannedFields(plan) });

function modelsFor(proc, policy) {
  const out = {};
  for (const step of workerSteps(proc).values()) {
    const r = resolve(step.tier, { policy: policy || {} });
    out[step.step] = r.effort ? `${r.model}/${r.effort}` : r.model;
  }
  return out;
}

// { github, slug, number, host, dir, process, account, now, policy, named, unchecked }
function admit({ github, slug, number, host, dir, process: proc, account, now, policy, named = false, unchecked = false }) {
  const accountName = account && typeof account === 'object' ? account.name : account;
  const who = account && typeof account === 'object' ? account : { name: account, source: null };
  const ctx = { dir, slug, number, now, accountName };
  const where = `${slug}#${number}`;

  let issue;
  try { issue = github.issue(slug, number); } catch (err) {
    if (err instanceof GithubError && err.status === 404) return { ok: false, gone: true, text: `${where} does not exist or is a pull request` };
    throw err;
  }
  if (issue.state !== 'OPEN') return { ok: false, gone: true, text: `${where} is closed` };

  if (!hasLabel(issue, 'size:small')) return refusal(ctx, 'not-small', `${where} is not labelled size:small`);
  if (!hasLabel(issue, 'ready')) return refusal(ctx, 'not-ready', `${where} is not labelled ready`);
  if (!hasLabel(issue, 'auto:build')) return refusal(ctx, 'not-granted', `${where} has no auto:build grant`);
  if (issue.parent !== null || issue.subIssues > 0) {
    return refusal(ctx, 'part-of-an-order', issue.parent !== null ? `${where} is a part of order #${issue.parent}` : `${where} is the parent of ${issue.subIssues} part(s)`);
  }

  const max = limits(proc);
  if (issue.body.length > max.issue) {
    return refusal(ctx, 'body-too-long', `${where} has a body of ${issue.body.length} characters; the limit is ${max.issue}`);
  }

  const held = blockers({ github, slug, issue });
  if (held.length) return refusal(ctx, 'blocked', `${where} is blocked by ${held.join(', ')}`);

  const seen = readClaim({ github, slug, number, host, now });
  if (seen.state === 'foreign') return refusal(ctx, 'claimed', `${where} is claimed: ${oneLine(seen.detail)}`);
  if (seen.state === 'unreadable') throw new GithubError(`claim of ${where}`, oneLine(seen.detail));

  const setup = (text) => wait('setup', `${slug}: ${text}`);
  const found = github.fileAtMain(slug, CARD_PATH);
  if (found === null) return setup(`there is no project card at ${CARD_PATH} on the default branch`);
  let card;
  try { card = parseProjectCard(found.text); } catch (err) { return setup(`the project card does not parse (${oneLine(err.message)})`); }
  const verdict = validateProjectCard(card);
  if (!verdict.ok) return setup(`the project card is not valid (${verdict.errors.map(oneLine).join('; ')})`);
  if (!AFFECTED.test(card.tests.affected)) return setup('tests.affected may hold only letters, digits and ._/:=-, in words one space apart');
  if (card.engine === 'off' && !named) return setup('the project card has engine: off, so only items the maintainer names are taken');

  const keyFiles = extractKeyFilesSection(issue.body);
  for (const file of keyFiles) {
    if (matchesAny(file, card.screens)) return refusal(ctx, 'screen-path', `${where} names ${oneLine(file)}, a screen path of the project card`);
  }

  const conventions = [];
  let total = 0;
  for (const c of conventionsFor(keyFiles, card.conventions)) {
    const doc = github.fileAtMain(slug, c.read);
    if (doc === null) return setup(`the convention document ${oneLine(c.read)} is not on the default branch`);
    conventions.push({ read: c.read, text: doc.text });
    total += doc.text.length;
  }
  if (total > max.convention) {
    return refusal(ctx, 'conventions-too-long', `${where}'s conventions total ${total} characters; the limit is ${max.convention}`);
  }

  const others = siblings(dir, slug, number);
  const questions = others.filter((o) => o.held).length;
  if (questions >= proc.waitingForYou) return wait('questions', `${questions} questions wait for you in ${slug}`);
  const active = others.filter((o) => !o.held && !o.tested);
  if (active.length) return { ok: false, queued: true, text: `${active[0].item} is being worked in ${slug}` };

  const allowance = readAllowance({ dir, now, account: who });
  if (!allowance.ok) {
    if (!(unchecked && noFile(allowance.reason))) return wait('no-allowance', waitingText(allowance, who));
  } else if (!roomFor(allowance.file).ok) {
    return wait('tokens', waitingText(allowance, who));
  }

  return {
    ok: true,
    plan: {
      process: `${proc.process}@${proc.version}`,
      route: ROUTE,
      stations: [...proc.routes[ROUTE]],
      card: found.sha7,
      projectCard: card,
      models: modelsFor(proc, policy),
      issue: { title: issue.title, body: issue.body },
      keyFiles,
      conventions,
      mode: named ? 'named' : 'loop',
    },
  };
}

module.exports = { admit, plannedFields, plannedEvent, CARD_PATH };
