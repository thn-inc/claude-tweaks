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
//  - Order: gone, engine-settings, not-small, not-ready, not-granted, set-aside, part-of-an-order, blocked, body-too-long,
//    claim, the card (setup), screen-path, conventions-too-long, then the waits (queued, questions, allowance). The cheap
//    checks come first so nothing is read for an item a label refuses.
//  - Blockers: one verdict as dispatch's queue pull gives (record-dependencies.js's helpers), over the three forms of the
//    body (`Blocked by #N`, `Blocked by owner/name#N`, the symbolic line) and the native `blockedBy`. A state that cannot
//    be read blocks (fail closed). Foreign states are read through `github.api` and handed to bodyForeignBlockers as
//    `states`, so its CLI leg never starts; a spawn that is asked anyway throws and reads null.
//  - Limits are read from the process data (the implement step's material); nothing here holds a number.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const { GithubError, readClaim } = require('./claim');
const { allowanceWait } = require('./allowance');
const { buildGrant, issueLabelState, noticeNotCounted, unreadableError } = require('./admin-labels');
const pulls = require('./pulls');
const { readCheckpoint, waitsForYou, atAccept } = require('./checkpoint');
const { appendEvent } = require('./events');
const { STEPS, workerSteps, parseProjectCard, validateProjectCard, parseEventLines } = require('./shapes');
const { conventionsFor, matchesAny } = require('./paths');
const { parseDependencies, partitionByOpenBodyBlockers } = require('../issues/record-dependencies');
const { parseCrossRepoDependencies, parseCrossRepoRef, GRAPHQL_INT_MAX } = require('../issues/cross-repo-refs');
const { bodyForeignBlockers } = require('../issues/cross-repo-states');
const { extractKeyFiles } = require('../issues/grouping');
const { findSection } = require('../markdown-blocks');
const { resolve } = require('../model-profiles/profiles');
const { parsePolicyModelConfig } = require('../model-profiles/policy-fragment');
const { LABELS, TIERS } = require('../issues/record-vocabulary');

const CARD_PATH = '.claude-tweaks/project-card.yml';
const POLICY_PATH = '.claude-tweaks/policy.yml';
const ROUTE = 'small';
const AFFECTED = /^[A-Za-z0-9._\/:=-]+( [A-Za-z0-9._\/:=-]+)*$/;
const SMALL = `size:${TIERS[0]}`; // the record vocabulary's smallest size (size:low)
const NATIVE_UNREADABLE = 'native blockers (state unreadable)';
const { oneLine } = files;

const hasLabel = (issue, name) => issue.labels.includes(name);
const wait = (waiting, text) => ({ ok: false, waiting, text });

// The materials limits of the process data's implement step: { issue, convention }.
function limits(proc) {
  const step = [...workerSteps(proc).values()].find((s) => s.material && Number.isInteger(s.material.issue) && Number.isInteger(s.material.convention));
  if (!step) throw new Error('the process data has no worker step with an issue and a convention material limit');
  return step.material;
}

// One GraphQL `issue(number:)` read of another repository's issue, the shape dispatch asks: a pull request number
// resolves to no issue (gh exits 1), so a closed pull request never reads CLOSED. -> 'OPEN' | 'CLOSED' | null (unreadable).
// The read goes through a client for that repository (`github.for`), so on the hub path it carries that repository's token.
// Any failure to read it (a GithubError, a client's refusal, a NoCredentialError for THAT repository) is unreadable: it
// blocks, and is never this item's credential wait.
const STATE_QUERY = 'query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ state } } }';
function foreignState(github, ref) {
  const parsed = parseCrossRepoRef(ref);
  if (!parsed || parsed.number > GRAPHQL_INT_MAX) return null;
  const [owner, name] = parsed.repository.split('/');
  let r;
  try {
    const client = typeof github.for === 'function' ? github.for(parsed.repository) : github;
    r = client.api(['graphql', '-f', `query=${STATE_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${parsed.number}`], 'read the state of an issue');
  } catch (err) {
    if (err && (err.name === 'GithubError' || err.name === 'NoCredentialError')) return null;
    throw err;
  }
  if (r.failure || r.status) return null;
  let state;
  try { state = JSON.parse(r.stdout).data.repository.issue.state; } catch { return null; }
  return state === 'OPEN' || state === 'CLOSED' ? state : null;
}

// This repository's state for a `Blocked by #N` line; anything unreadable is 'OPEN' (blocks). A number that is no issue
// may be a pull request (dispatch's `gh issue view` answers for one): closed or merged does not block, open does.
function localState(github, slug, number) {
  if (number > GRAPHQL_INT_MAX) return 'OPEN';
  try { return github.issue(slug, number).state === 'CLOSED' ? 'CLOSED' : 'OPEN'; } catch (err) {
    if (!(err instanceof GithubError)) throw err;
    if (err.status !== 404) return 'OPEN';
    const r = github.api([`repos/${slug}/pulls/${number}`, '-q', '.state'], 'read a pull request');
    return String(r.stdout || '').trim().toLowerCase() === 'closed' ? 'CLOSED' : 'OPEN'; // a failed read prints nothing
  }
}

// A file of the repository's main branch -> { file } (null when absent) | { bad } for a path of the wrong form (`./`, a
// leading `/`), a directory or a file the contents API will not return: fileAtMain throws those with neither a status nor
// a failure, and the fault is the repository's. A failed read (a status or a failure) still throws.
function readMain(github, slug, p) {
  try { return { file: github.fileAtMain(slug, p) }; } catch (err) {
    if (err instanceof GithubError && err.status === null && err.failure === null) return { bad: oneLine(err.message) };
    throw err;
  }
}

// Every path of the item that can be read, for the screen and convention checks: the Key Files section (backticked
// spans, or the first word of an unbackticked item; a `:line` suffix dropped), a bold `**File:**` header, and what
// extractKeyFiles reads for a health-sweep record.
const LIST_ITEM = /^[ \t]*[-*][ \t]+(.+)$/;
const SPAN = /`([^`]+)`/g;
const BOLD_FILE = /^\*\*Files?:\*\*[ \t]*(.+?)[ \t]*(?:\||$)/gm;
const BOLD_LABEL = /^\*\*Files?:\*\*[ \t]*/;
const barePath = (s) => s.trim().replace(/^`+|`+$/g, '').replace(/:\d+(?:[-:]\d+)*$/, '');
function keyFilesOf(issue) {
  const out = [];
  const add = (s) => { const p = barePath(s); if (p && !/^\{.*\}$/.test(p) && !out.includes(p)) out.push(p); };
  extractKeyFiles({ body: issue.body, labels: issue.labels }).forEach(add);
  const section = findSection(issue.body, 'Key Files');
  // The paths of one text: its backticked spans, else its first word (trailing `,;.:` dropped).
  const pathsIn = (t) => { const spans = [...t.matchAll(SPAN)].map((m) => m[1]); return spans.length ? spans : [t.trim().split(/\s+/)[0].replace(/[,;.:]+$/, '')]; };
  // a value with a backtick takes its spans; otherwise each comma part gives its first word
  const pathsOfValue = (v) => (v.includes('`') ? pathsIn(v) : v.split(',').flatMap(pathsIn)).forEach(add);
  for (const line of section === null ? [] : section.split('\n')) {
    const item = LIST_ITEM.exec(line);
    if (item) pathsOfValue(item[1].replace(BOLD_LABEL, ''));
  }
  for (const m of issue.body.matchAll(BOLD_FILE)) pathsOfValue(m[1]);
  return out;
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

function refusedEvent({ slug, number }, reason) {
  return { kind: 'refused', repo: slug, item: number, ...STEPS.ADMIT, reason };
}
const refusal = (item, reason, text) => ({ ok: false, refused: reason, text, event: refusedEvent(item, reason) });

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
function readPolicy(github, slug) {
  const read = readMain(github, slug, POLICY_PATH);
  if (read.bad) return { bad: `the policy file ${read.bad}` };
  return { policy: read.file === null ? {} : parsePolicyModelConfig(read.file.text) };
}

function modelsFor(proc, policy) {
  const out = {};
  for (const step of workerSteps(proc).values()) {
    const r = resolve(step.tier, { policy: policy || {} });
    out[step.step] = r.effort ? `${r.model}/${r.effort}` : r.model;
  }
  return out;
}

// { github, slug, number, host, machine, dir, process, account, now, policy, named, checkAllowance }
// `checkAllowance` false: the allowance file is not read (#6556: with cc-router each worker step picks its own account).
function admit({ github, slug, number, host, machine, dir, process: proc, account, now, policy, named = false, checkAllowance = true, say = null, permissions = new Map(), noticed }) {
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
  if (!hasLabel(issue, SMALL)) return refusal(ctx, 'not-small', `${where} is not labelled ${SMALL}`);
  if (!hasLabel(issue, LABELS.READY)) return refusal(ctx, 'not-ready', `${where} is not labelled ${LABELS.READY}`);
  const events = pulls.issueEvents(github, slug, number); // one read of the issue's events serves the grant and the set-aside label
  const grant = buildGrant({ github, slug, number, permissions, events }); // GithubError when a labeler's permission cannot be read
  if (say) noticeNotCounted(say, number, LABELS.AUTO_BUILD, grant, noticed);
  if (!grant.on) return refusal(ctx, 'not-granted', `${where} has no ${LABELS.AUTO_BUILD} grant from an account with admin rights`);
  const aside = issueLabelState({ github, slug, number, label: LABELS.SET_ASIDE, permissions, events }); // counted like the grant: an admin's label, until an admin takes it off
  if (aside.unreadable !== null) throw unreadableError(slug, number, aside.unreadable, `${LABELS.SET_ASIDE} label`);
  if (say) noticeNotCounted(say, number, LABELS.SET_ASIDE, aside, noticed);
  if (aside.on) return refusal(ctx, 'set-aside', `${where} is set aside: put it back to have it taken`);
  if (issue.parent !== null || issue.subIssues > 0) {
    return refusal(ctx, 'part-of-an-order', issue.parent !== null ? `${where} is a part of order #${issue.parent}` : `${where} is the parent of ${issue.subIssues} part(s)`);
  }

  const held = blockers({ github, slug, issue });
  if (held.length) return refusal(ctx, 'blocked', `${where} is blocked by ${held.map(oneLine).join(', ')}`);

  const max = limits(proc);
  if (issue.body.length > max.issue) {
    return refusal(ctx, 'body-too-long', `${where} has a body of ${issue.body.length} characters; the limit is ${max.issue}`);
  }

  const seen = readClaim({ github, slug, number, host, machine, now });
  const unparsed = seen.state === 'unreadable' && !seen.transport; // claimIssue's answer is `claimed` too
  if (seen.state === 'foreign' || unparsed) return refusal(ctx, 'claimed', `${where} is claimed: ${oneLine(seen.detail)}`);
  if (seen.state === 'unreadable') throw new GithubError(`claim of ${where}`, oneLine(seen.detail));

  const setup = (text) => wait('setup', `${slug}: ${text}`);
  const read = readMain(github, slug, CARD_PATH);
  if (read.bad) return setup(`the project card ${read.bad}`);
  const found = read.file;
  if (found === null) return setup(`there is no project card at ${CARD_PATH} on the default branch`);
  let card;
  try { card = parseProjectCard(found.text); } catch (err) { return setup(`the project card does not parse (${oneLine(err.message)})`); }
  const verdict = validateProjectCard(card);
  if (!verdict.ok) return setup(`the project card is not valid (${verdict.errors.map(oneLine).join('; ')})`);
  if (!AFFECTED.test(card.tests.affected)) return setup('tests.affected may hold only letters, digits and ._/:=-, in words one space apart');
  if (card.tests.baseline !== undefined && !AFFECTED.test(card.tests.baseline)) return setup('tests.baseline may hold only letters, digits and ._/:=-, in words one space apart');
  if ('install' in card.tests && !AFFECTED.test(card.tests.install)) return setup('tests.install may hold only letters, digits and ._/:=-, in words one space apart');

  // The policy is read from main in the same moment as the card. `policy` handed in is the test seam; production passes none.
  let models;
  try {
    const got = policy === undefined ? readPolicy(github, slug) : { policy };
    if (got.bad) return setup(got.bad);
    models = modelsFor(proc, got.policy);
  } catch (err) {
    if (err && err.name === 'NoCredentialError') throw err;
    if (err instanceof GithubError) return setup(`the policy file could not be read (${oneLine(err.message)})`);
    return setup(`the policy file is not usable (${oneLine(err.message)})`);
  }

  const keyFiles = keyFilesOf(issue);
  for (const file of keyFiles) {
    if (matchesAny(file, card.screens)) return refusal(ctx, 'screen-path', `${where} names ${oneLine(file)}, a screen path of the project card`);
  }

  const conventions = [];
  let total = 0;
  for (const c of conventionsFor(keyFiles, card.conventions)) {
    const got = readMain(github, slug, c.read);
    if (got.bad) return setup(`the convention document ${got.bad}`);
    const doc = got.file;
    if (doc === null) return setup(`the convention document ${oneLine(c.read)} is not on the default branch`);
    conventions.push({ read: c.read, text: doc.text });
    total += doc.text.length;
  }
  if (total > max.convention) {
    return refusal(ctx, 'conventions-too-long', `${where}'s conventions total ${total} characters; the limit is ${max.convention}`);
  }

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
      card: found.sha7,
      projectCard: card,
      models,
      issue: { title: issue.title, body: issue.body },
      keyFiles,
      conventions,
      mode: named ? 'named' : 'loop',
    },
  };
}

module.exports = { admit, plannedFields, plannedEvent, modelsFor, readPolicy, refusedEvent, recordRefusal, CARD_PATH, POLICY_PATH, AFFECTED, keyFilesOf };
