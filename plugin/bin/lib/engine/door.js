'use strict';
// The door (#7012, the design's third rule "One door, one code"): one verdict per item in the line, deciding whether
// the engine builds it (route `small`), the session lane builds it (with a reason) or it waits.
//  - verdict(facts, release) reads only its two arguments: `facts`, read on GitHub at the head of main (the issue, its
//    claim, the grant and set-aside marks, its blockers, the project card, the convention documents, the setting line),
//    and the caller's release (`release.process`, the process data whose limits it applies). Nothing else: no clock, no
//    file, no environment.
//  - -> { verdict: 'engine', route: 'small' } | { verdict: 'session', reason, text } | { verdict: 'waits', reason:
//    'edit-left', text } | { verdict: 'waits', reason: 'blocked' | 'part-not-merged', on, text }
//    | { verdict: null, outside: 'claimed' | 'not-in-line', text }.
//  - Reading order (a contract): MARKS, below, is its one statement. The first match decides; siblings add their marks in place,
//    never reorder. Each entry's `line` field says whether it is read with the setting line on (facts.setting.wider, #7026), off,
//    or both; an own claim falls through like no claim. The `too-large` mark returns reason `large`, the same reason the `size`
//    mark gives a `size:high` item.
//  - Closed rule: the three verdicts and the two outside states are the complete set, and every reason is one of
//    REASONS. A state the list leaves out is refused by the reader with a thrown GithubError, never given a verdict.
//  - The plan's amendments: a project card at fault, or a convention document the item needs, is the repository's setup
//    (DoorSetupError from the reader), never a verdict (a screen-path item reads no convention document); the reader takes
//    `now` and the `issue` / `policy` / `process` seams; `facts` carries `claimDetail`, and `card`, `keyFiles` and
//    `conventionChars` are null when an early mark decided, `conventionChars` also null for a screen-path item;
//    `granted`, `setAside` and `editLeft` are false, with no read of the labels' history, for an issue that is not OPEN or not ready;
//    body-too-long (line off) is an early mark (skipped when `release` is null, as is too-long).
//  - The given-back comment (`facts.givenBack`) is believed from the engine's own login; a client with `knowsEngine === false` (the session door)
//    believes the author of a marker comment who has write access instead (#7116), through admin-labels.js's commentWriteAccess.
//  - This file requires nothing that spawns: the reader's GitHub-reading modules load lazily, through lib(). gatherDoor reads
//    the facts in two stages (the early marks, then the card only if none decided); readDoorFacts is its facts-only face.
const { routeWorkerSteps, routeSteps, parseProjectCard, validateProjectCard } = require('./shapes');
const { matchesAny, conventionsFor } = require('./paths');
const { oneLine } = require('./files');
const { hasBaseFailedMarker } = require('./base-failed-marker');
const { LABELS, TIERS } = require('../issues/record-vocabulary');
const { findSection } = require('../markdown-blocks');
const { routeVerdict } = require('./stamps');
const { sizeVisit, keyFileBound, PLAN_HEADINGS } = require('./visit-size');

const SMALL = `size:${TIERS[0]}`; // the record vocabulary's smallest size (size:low)
const REASONS = Object.freeze(['edit-left', 'blocked', 'part-not-merged', 'failing-base', 'given-back', 'not-small', 'set-aside', 'part-of-an-order', 'body-too-long', 'screen-path', 'no-write-path', 'scored-file', 'conventions-too-long', 'large']);
const REASON_WORDS = Object.freeze({
  'screen-path': 'a screen path',
  'no-write-path': 'a path no worker may write',
  'scored-file': 'a scored file',
  large: 'large',
  'body-too-long': 'too long',
  'conventions-too-long': 'too long',
  'set-aside': 'set aside',
  'not-small': 'not small',
  'part-of-an-order': 'a part of an order',
  'failing-base': 'a failing base',
  'given-back': 'given back',
  blocked: 'blocked',
  'edit-left': 'an edit left at Accept',
  'part-not-merged': 'waits for a part before it',
});

const CARD_PATH = '.claude-tweaks/project-card.yml';
const POLICY_PATH = '.claude-tweaks/policy.yml';

// The reader's GitHub-reading modules, required on first use: requiring this file loads none of them (nor node:child_process).
let loaded = null;
function lib() {
  if (loaded === null) {
    const claim = require('./claim');
    const labels = require('./admin-labels');
    const refs = require('../issues/cross-repo-refs');
    const order = require('./order');
    loaded = {
      GithubError: claim.GithubError,
      readClaim: claim.readClaim,
      buildGrant: labels.buildGrant,
      issueLabelState: labels.issueLabelState,
      engineLabelState: labels.engineLabelState,
      engineMatcher: require('./pulls').engineMatcher,
      commentWriteAccess: labels.commentWriteAccess,
      unreadableError: labels.unreadableError,
      issueEvents: require('./pulls').issueEvents,
      comments: require('./pulls').comments,
      markerNeed: require('./given-back-marker').markerNeed,
      lastLine: require('./given-back-marker').lastLine,
      parseCrossRepoRef: refs.parseCrossRepoRef,
      GRAPHQL_INT_MAX: refs.GRAPHQL_INT_MAX,
      extractKeyFiles: require('../issues/grouping').extractKeyFiles,
      parseFlatLines: require('../policy-schema').parseFlatLines,
      waitsOn: order.waitsOn,
      blockingEntries: order.blockingEntries,
      UNREADABLE: order.UNREADABLE,
    };
  }
  return loaded;
}

// The materials limits of the process data's implement step: { issue, convention }.
function limits(proc) {
  const step = [...routeWorkerSteps(proc, 'small').values()].find((s) => s.material && Number.isInteger(s.material.issue) && Number.isInteger(s.material.convention));
  if (!step) throw new Error('the process data has no worker step with an issue and a convention material limit');
  return step.material;
}

// The route the size label gives an item, read by the marks behind the setting line: 'small', 'medium' (size:medium, once the release's
// medium stamp met its bar), or null. With the line absent every item is read on the small route. `release` null (no process) gives no medium.
const MEDIUM_SIZE = `size:${TIERS[1]}`;
const LARGE = `size:${TIERS[2]}`;
function routeOf(facts, release) {
  if (!facts.setting.wider) return 'small';
  const { labels } = facts.issue;
  if (labels.includes(SMALL)) return 'small';
  if (labels.includes(MEDIUM_SIZE) && release && routeVerdict(release.stamps, release.bar, 'medium').verdict === 'met') return 'medium';
  return null;
}

const session = (reason, text) => ({ verdict: 'session', reason, text });
const notLabelledSmall = (ctx) => session('not-small', `${ctx.where} is not labelled ${SMALL}`); // the line-off mark and the size mark say it alike
const outside = (state, text, why) => (why === undefined ? { verdict: null, outside: state, text } : { verdict: null, outside: state, text, why }); // `why`: which check refused a not-in-line item

// The door's marks, in the order they are read (a contract: the first that matches decides; a sibling part adds its mark here and its
// row to CARRY in tests/bin-lib/engine/door.test.js in the same change, never reorders). `line` ('on' | 'off') names the setting line
// (facts.setting.wider) the mark is read under, absent for both; `card` marks need the project card and the convention documents,
// the others are read before the card; `comments` marks need the issue's comments, read after the marks before them. read(facts, release, ctx) -> a verdict or null, with ctx = { where }.
const outsideNot = (ctx, text, why) => outside('not-in-line', `${ctx.where} ${text}`, why);
const MARKS = Object.freeze([
  { name: 'claim', card: false, read: (facts, release, ctx) => (facts.claim === 'foreign' ? outside('claimed', `${ctx.where} is claimed: ${facts.claimDetail}`) : null) },
  {
    name: 'not-in-line', card: false,
    read: (facts, release, ctx) => {
      const { issue } = facts;
      if (issue.state !== 'OPEN') return outsideNot(ctx, 'is closed', 'closed');
      if (!issue.labels.includes(LABELS.READY)) return outsideNot(ctx, `is not labelled ${LABELS.READY}`, 'not-ready');
      if (!facts.granted) return outsideNot(ctx, `has no ${LABELS.AUTO_BUILD} grant from an account with admin rights`, 'not-granted');
      return null;
    },
  },
  {
    name: 'edit-left', card: false, // storyboard mark 3 (#7019): the engine's own label, read whatever the setting says
    read: (facts, release, ctx) => (facts.editLeft ? { verdict: 'waits', reason: 'edit-left', text: `${ctx.where} carries the engine's ${LABELS.EDIT_LEFT}: an edit on GitHub is left for the maintainer, who closes the issue once it is made` } : null),
  },
  {
    name: 'blocked', card: false,
    read: (facts, release, ctx) => {
      if (!facts.blockedBy.length) return null;
      const refs = facts.blockedBy.map(oneLine).join(', ');
      return facts.setting.wider
        ? { verdict: 'waits', reason: 'part-not-merged', on: [...facts.blockedBy], text: `${ctx.where} waits for ${refs}: a blocking issue is not merged` }
        : { verdict: 'waits', reason: 'blocked', on: [...facts.blockedBy], text: `${ctx.where} is blocked by ${refs}` };
    },
  },
  {
    name: 'failing-base', card: false,
    read: (facts, release, ctx) => (hasBaseFailedMarker(facts.issue.body) ? session('failing-base', `${ctx.where} carries the engine's failing-base marker: it is the session lane's whatever its size`) : null),
  },
  // read only once the marks before it did not decide: the reader reads the issue's comments for it (`comments`), #7017
  {
    name: 'given-back', card: false, comments: true,
    read: (facts, release, ctx) => (facts.givenBack ? session('given-back', `${ctx.where} was given back by the engine: it is the session lane's while that comment stands`) : null),
  },
  { name: 'not-small', line: 'off', card: false, read: (facts, release, ctx) => (facts.issue.labels.includes(SMALL) ? null : notLabelledSmall(ctx)) },
  { name: 'set-aside', card: false, read: (facts, release, ctx) => (facts.setAside ? session('set-aside', `${ctx.where} is set aside: put it back to have it taken`) : null) },
  {
    name: 'part-of-an-order', card: false,
    read: (facts, release, ctx) => {
      const { issue } = facts;
      if (facts.setting.wider) return issue.subIssues > 0 ? session('part-of-an-order', `${ctx.where} is the parent of ${issue.subIssues} part(s)`) : null;
      if (issue.parent === null && !(issue.subIssues > 0)) return null;
      return session('part-of-an-order', issue.parent !== null ? `${ctx.where} is a part of order #${issue.parent}` : `${ctx.where} is the parent of ${issue.subIssues} part(s)`);
    },
  },
  { name: 'body-too-long', line: 'off', card: false, read: (facts, release, ctx) => (release === null ? null : bodyTooLong(facts, release, ctx)) },
  {
    name: 'paths', card: true,
    read: (facts, release, ctx) => {
      if (!facts.setting.wider) { // the line absent: today's screen check
        for (const file of facts.keyFiles) {
          if (matchesAny(file, facts.card.screens)) return session('screen-path', `${ctx.where} names ${oneLine(file)}, a screen path of the project card`);
        }
        return null;
      }
      const hit = pathReason(facts.keyFiles, { card: facts.card, release });
      return hit === null ? null : session(hit.reason, `${ctx.where} names ${oneLine(hit.path)}, ${PATH_TEXT[hit.reason]}`);
    },
  },
  { name: 'conventions-too-long', line: 'off', card: true, read: (facts, release, ctx) => conventionsTooLong(facts, release, ctx) },
  // behind the line a length limit binds an item on the small route only (a medium item is read by `size`)
  {
    name: 'too-long', line: 'on', card: true,
    read: (facts, release, ctx) => {
      if (release === null || routeOf(facts, release) !== 'small') return null;
      return bodyTooLong(facts, release, ctx) || conventionsTooLong(facts, release, ctx);
    },
  },
  // the medium route's own limit (#7015): a key file, or the plan visit, too large to plan
  { name: 'too-large', line: 'on', card: true, read: (facts, release, ctx) => (release === null || routeOf(facts, release) !== 'medium' ? null : tooLarge(facts, release, ctx)) },
  {
    name: 'size', line: 'on', card: true, // behind the setting line size is read last, and gives the route
    read: (facts, release, ctx) => {
      const route = routeOf(facts, release);
      if (route !== null) return { verdict: 'engine', route };
      const { labels } = facts.issue;
      if (labels.includes(LARGE)) return session('large', `${ctx.where} is labelled ${LARGE}`);
      if (labels.includes(MEDIUM_SIZE)) return session('not-small', `${ctx.where} is labelled ${MEDIUM_SIZE}; the medium route of this release has not met its bar`);
      return notLabelledSmall(ctx);
    },
  },
].map((m) => Object.freeze(m)));

const PATH_TEXT = Object.freeze({ 'screen-path': 'a screen path of the project card', 'no-write-path': 'a path no worker may write', 'scored-file': 'a scored file of this release' });

// Whether the `/`-separated segments of `name` appear as consecutive whole segments of `p`, at any depth (sandbox.js `anyDepth`).
function hasSegments(p, name) {
  const have = p.split('/');
  const want = name.split('/');
  for (let i = 0; i + want.length <= have.length; i++) if (want.every((s, k) => have[i + k] === s)) return true;
  return false;
}

// The first key file the door cannot leave to the engine for its path: a reason is tried over every path before the next reason.
// -> { path, reason } | null. `release.protectedNames` must be an array (TypeError); the scored lists count only when the stamp read.
function pathReason(paths, { card, release }) {
  if (!Array.isArray(release.protectedNames)) throw new TypeError('the release holds no protected names');
  const screen = paths.find((p) => matchesAny(p, card.screens));
  if (screen !== undefined) return { path: screen, reason: 'screen-path' };
  const noWrite = paths.find((p) => release.protectedNames.some((n) => hasSegments(p, n)));
  if (noWrite !== undefined) return { path: noWrite, reason: 'no-write-path' };
  const { stamps } = release;
  if (stamps && stamps.ok) {
    const scored = new Set(Object.values(stamps.routes).flatMap((e) => e.scored));
    const hit = paths.find((p) => scored.has(p));
    if (hit !== undefined) return { path: hit, reason: 'scored-file' };
  }
  return null;
}

function bodyTooLong(facts, release, ctx) {
  const max = limits(release.process);
  return facts.issue.body.length > max.issue ? session('body-too-long', `${ctx.where} has a body of ${facts.issue.body.length} characters; the limit is ${max.issue}`) : null;
}
function conventionsTooLong(facts, release, ctx) {
  const max = limits(release.process);
  return facts.conventionChars > max.convention ? session('conventions-too-long', `${ctx.where}'s conventions total ${facts.conventionChars} characters; the limit is ${max.convention}`) : null;
}

// The medium route's limit: the plan visit and the build task visit each send the brief, the conventions, the body and the key files; a key
// file over limits.keyFileWhole goes as an outline of bounded size (#7198), so a file's size only matters up to that bound, and an item is large
// when a visit is over with every key file at its bound. The plan visit also counts its done-when part (the headings and the numbered
// Acceptance Criteria lines, bounded from above). Each is sized by visit-size from the process data, so no number lives here. A file
// GitHub gave no size for is too large.
function tooLarge(facts, release, ctx) {
  const sizes = facts.keyFileSizes;
  if (!Array.isArray(sizes)) throw new TypeError('the facts hold no key-file sizes: the reader reads them for a medium item behind the setting line');
  const proc = release.process;
  for (const { path: file, chars } of sizes) {
    if (chars === null) return session('large', `${ctx.where} names ${oneLine(file)}, a file GitHub gives no size for`);
  }
  // planInput's text around the body and its done-when lines (plan.js's doneWhenLines is not required here: its chain spawns): the two
  // headings, shared through visit-size, and an upper bound on the numbered lines, each Acceptance Criteria line growing by at most
  // "{n}. " (#7198)
  const ac = findSection(facts.issue.body, 'Acceptance Criteria');
  const acLines = ac === null ? 0 : ac.split('\n').length;
  const planFraming = PLAN_HEADINGS.item.length + PLAN_HEADINGS.doneWhen.length + (ac === null ? 0 : ac.length + acLines * (String(acLines).length + 2));
  const { keyFileWhole } = proc.limits.medium;
  const keyFileWords = sizes.length === 0 ? 'with no key files' : `with its ${sizes.length} key file(s), any over ${keyFileWhole} characters as an outline`;
  for (const [step, name] of [['plan.write', 'plan'], ['build.task', 'task']]) {
    const brief = routeSteps(proc, 'medium').get(step).brief;
    const size = sizeVisit({
      proc, route: 'medium', step,
      parts: [
        { kind: 'brief', chars: proc.fit.briefs[brief] * proc.fit.charsPerToken }, { kind: 'convention', chars: facts.conventionChars },
        { kind: 'issue', chars: facts.issue.body.length },
        ...(step === 'plan.write' ? [{ kind: 'done-when', chars: planFraming }] : []),
        ...sizes.map((f) => ({ kind: 'key-file', chars: keyFileBound({ limits: proc.limits.medium, path: f.path, chars: f.chars }) })),
      ],
    });
    if (!size.fits) return session('large', `${ctx.where}'s ${name} visit would be sent ${size.tokens} tokens ${keyFileWords} (${step === 'plan.write' ? 'the brief, the conventions, the body and its done-when lines' : 'the brief, the conventions and the body'}); it may be sent ${size.may}`);
  }
  return null;
}

// Walk the marks read under the facts' setting line; the first that matches decides, else null. `stop` ('comments' | 'card' | null) stops
// at the first mark needing the comments, or the card, unread.
function walk(facts, release, stop) {
  const line = facts.setting.wider ? 'on' : 'off';
  const ctx = { where: `${facts.repo}#${facts.number}` };
  for (const mark of MARKS) {
    if (mark.line && mark.line !== line) continue;
    if (mark.comments && stop === 'comments') return null;
    if (mark.card) {
      if (stop !== null) return null;
      if (facts.card === null) throw new TypeError('the facts hold no card: the reader stopped at an early mark');
    }
    const v = mark.read(facts, release, ctx);
    if (v !== null) return v;
  }
  return null;
}

// The verdict of the marks read before the issue's comments, else null (the reader's first stage).
const beforeComments = (facts, release) => walk(facts, release, 'comments');
// The verdict of the marks that need no card, else null (the reader's second stage).
const early = (facts, release) => walk(facts, release, 'card');

const verdict = (facts, release) => walk(facts, release, null) || { verdict: 'engine', route: 'small' };

// One GraphQL `issue(number:)` read of another repository's issue, the shape dispatch asks: a pull request number
// resolves to no issue (gh exits 1), so a closed pull request never reads CLOSED. -> 'OPEN' | 'CLOSED' | null (unreadable).
// The read goes through a client for that repository (`github.for`), so on the hub path it carries that repository's token.
// Any failure to read it (a GithubError, a client's refusal, a NoCredentialError for THAT repository) is unreadable: it
// blocks, and is never this item's credential wait.
const STATE_QUERY = 'query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ state } } }';
function foreignState(github, ref) {
  const { parseCrossRepoRef, GRAPHQL_INT_MAX } = lib();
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
  const { GithubError, GRAPHQL_INT_MAX } = lib();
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
  const { GithubError } = lib();
  try { return { file: github.fileAtMain(slug, p) }; } catch (err) {
    if (err instanceof GithubError && err.status === null && err.failure === null) return { bad: oneLine(err.message) };
    throw err;
  }
}

// The size of a file at the head of main, in bytes (the contents API's size; a non-ASCII file over-counts, which errs toward large):
// 0 for a file that is not there and for a path GitHub refuses as a path or as a file (readSizeAtMain's two refusals, marked
// `refusal`), null when GitHub gives no size. Any other failed read throws, a garbled answer included.
function sizeAtMain(github, slug, p) {
  const { GithubError } = lib();
  try {
    const got = github.fileSizeAtMain(slug, p);
    return got === null ? 0 : got.size;
  } catch (err) {
    if (err instanceof GithubError && err.refusal !== undefined) return 0;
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
  const { extractKeyFiles } = lib();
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

// -> the refs that hold the item: [] when nothing blocks. The references are order.blockingEntries' (one parser); each is held
// here until it is closed: body numbers, then cross-repository lines, then symbolic lines, then native links.
function blockers({ github, slug, issue }) {
  const { blockingEntries, parseCrossRepoRef, GRAPHQL_INT_MAX, UNREADABLE } = lib();
  const entries = blockingEntries(issue, slug);
  const foreign = new Map();
  for (const e of entries) if (e.kind === 'cross') foreign.set(e.ref, foreignState(github, e.ref)); // the foreign states are read before the local ones
  const local = new Map();
  for (const e of entries) if (e.kind === 'body' && !local.has(e.number)) local.set(e.number, localState(github, slug, e.number));
  const refs = [];
  for (const e of entries) {
    if (e.kind === 'body') { if (local.get(e.number) !== 'CLOSED') refs.push(`#${e.number}`); continue; }
    if (e.kind === 'cross') {
      const parsed = parseCrossRepoRef(e.ref);
      if (!parsed) { refs.push(`${e.ref}${UNREADABLE}`); continue; }
      const state = foreign.get(e.ref);
      if (state === 'CLOSED') continue;
      refs.push(`${parsed.repository}#${parsed.number > GRAPHQL_INT_MAX ? parsed.digits : parsed.number}${state === 'OPEN' ? '' : UNREADABLE}`);
      continue;
    }
    if (e.kind === 'native' && !e.unreadable) {
      if (e.state === 'CLOSED') continue;
      refs.push(`${e.text}${e.state === 'OPEN' ? '' : UNREADABLE}`);
      continue;
    }
    refs.push(e.text); // a symbolic line, or a native link that cannot be read
  }
  return [...new Set(refs)];
}

class DoorSetupError extends Error {
  constructor(text) { super(text); this.name = 'DoorSetupError'; this.text = text; }
}

const settingOf = (flat, unread) => {
  const small = flat['engine-takes-small'] === 'on';
  const wider = small && flat['engine-takes-wider'] === 'on';
  return { setting: { small, wider }, settingUnread: unread };
};
const unread = () => ({ setting: { small: false, wider: false }, settingUnread: true });

// The two setting lines of .claude-tweaks/policy.yml at the head of main. A file that is absent is the defaults; one that cannot
// be read (a failed read, a path of the wrong form, text that is not a string) is unread.
// `policyRead` rides along (the readMain result, absent when the read failed) so a caller that needs the file does not read it twice.
function readSetting(github, slug) {
  const { GithubError, parseFlatLines } = lib();
  let read;
  try { read = readMain(github, slug, POLICY_PATH); } catch (err) {
    if (err instanceof GithubError || (err && err.name === 'NoCredentialError')) return unread();
    throw err;
  }
  if (read.bad) return { ...unread(), policyRead: read };
  if (read.file === null) return { ...settingOf({}, false), flat: {}, policyRead: read };
  if (typeof read.file.text !== 'string') return { ...unread(), policyRead: read };
  const flat = parseFlatLines(read.file.text);
  return { ...settingOf(flat, false), flat, policyRead: read }; // `flat`: what was parsed, for a caller that hands it on as gatherDoor's `policy`
}

// The newest comment whose last non-empty line is this issue's given-back marker and whose author is believed -> { id, body, at } | null
// (`at`: its createdAt). The engine's client believes the engine's own login; a client that cannot know it (`knowsEngine === false`, the
// session door) believes an author with write access (#7116). A newer marker nobody believes does not hide an older one that is believed.
// The two lanes can disagree on a marker a write-access person wrote by hand (the session door believes it, the engine's does not);
// the claim mark, read first in both lanes, settles which one builds. A failed read, or a permission that cannot be read, throws GithubError.
function readGivenBackComment(github, slug, number, permissions = new Map()) {
  const { comments, engineMatcher, commentWriteAccess, markerNeed, lastLine } = lib();
  const isMine = engineMatcher(github, slug);
  const trusted = github.knowsEngine === false ? commentWriteAccess({ github, slug, number, permissions }) : (c) => isMine(c.login);
  const repoName = slug.split('/')[1];
  const marked = comments(github, slug, number).filter((c) => markerNeed(lastLine(c.body), repoName, number) !== null).sort((a, b) => b.id - a.id);
  for (const c of marked) if (trusted(c)) return { id: c.id, body: c.body, at: c.createdAt };
  return null;
}

// Everything the verdict reads, read at the head of main in two stages: the marks that need no card, then (only when none of
// them decided) the project card and the convention documents. -> { facts, issue, grant, aside, card, cardSha7, conventions, policyRead }.
// `memo` (a Map, optional): the pass's merged-state reads, handed to order.waitsOn so a blocker several parts wait on is read once.
function gatherDoor({ github, slug, number, permissions = new Map(), host, machine, now, issue: given, policy, process: proc, release, everything = false, memo }) {
  const { GithubError, readClaim, issueEvents, buildGrant, issueLabelState, engineLabelState, engineMatcher, unreadableError, waitsOn } = lib();
  const where = `${slug}#${number}`;
  const issue = given || github.issue(slug, number); // a GithubError (a 404 included) propagates
  const seen = readClaim({ github, slug, number, host, machine, now });
  if (seen.state === 'unreadable' && seen.transport) throw new GithubError(`claim of ${where}`, oneLine(seen.detail));
  let claim = 'none';
  if (seen.state === 'own') claim = 'own';
  else if (seen.state === 'foreign' || seen.state === 'unreadable') claim = 'foreign'; // a blob that does not parse is nobody's to break
  // A closed or not-ready item is not in line whatever its labels' history says (not-in-line is read before the grant): its events
  // and labelers' permissions are not read, so a failed read there cannot hide the refusal. The states carry no uncounted change.
  const inLine = issue.state === 'OPEN' && issue.labels.includes(LABELS.READY);
  let grant = { on: false, notCounted: [] };
  let aside = { on: false, notCounted: [], unreadable: null };
  let events = null; // the issue's label events when it is in line (handed on for engine status), else not read
  let editLeft = false;
  if (inLine) {
    events = issueEvents(github, slug, number); // one read serves the grant, the set-aside label and edit-left
    grant = buildGrant({ github, slug, number, permissions, events }); // GithubError when a labeler's permission cannot be read
    aside = issueLabelState({ github, slug, number, label: LABELS.SET_ASIDE, permissions, events });
    if (aside.unreadable !== null) throw unreadableError(slug, number, aside.unreadable, `${LABELS.SET_ASIDE} label`);
    editLeft = engineLabelState(events, LABELS.EDIT_LEFT, engineMatcher(github, slug)).on;
  }
  // not in line is refused before blockers or the setting matter: neither is read, so a failed read there cannot hide the refusal
  const { policyRead, ...setting } = policy !== undefined ? settingOf(policy, false) : inLine ? readSetting(github, slug) : { ...settingOf({}, false), policyRead: undefined }; // policyRead: undefined for a handed policy, a failed read, or an item not in line (closed or not ready), whose policy file is not read
  // behind the setting line a blocker holds the item until it is merged (order.waitsOn); without it, until it is closed
  const wider = inLine && setting.setting.wider;
  const waits = wider ? waitsOn({ github, slug, issue, memo }) : [];
  let blockedBy = [];
  if (wider) blockedBy = waits.map((w) => w.text);
  else if (inLine) blockedBy = blockers({ github, slug, issue });
  const facts = {
    repo: slug, number,
    issue: { state: issue.state, labels: [...issue.labels], body: issue.body, parent: issue.parent, subIssues: issue.subIssues },
    claim, claimDetail: claim === 'foreign' ? oneLine(seen.detail) : null,
    granted: grant.on, setAside: aside.on, editLeft, blockedBy,
    card: null, keyFiles: null, keyFileSizes: null, conventionChars: null,
    setting: setting.setting, settingUnread: setting.settingUnread,
    givenBack: null,
  };
  const out = { facts, issue, grant, aside, card: null, cardSha7: null, conventions: [], policyRead, waits, events };
  let rel = release;
  if (rel === undefined) rel = proc === undefined ? null : { process: proc };
  if (!everything && beforeComments(facts, rel) !== null) return out; // marks before the given-back comment decided: the comments are not read
  facts.givenBack = readGivenBackComment(github, slug, number, permissions);
  if (!everything && early(facts, rel) !== null) return out; // decided before the card: nothing of the repository is read for it (`everything`: engine status --order reads the comments and the card stage whatever the early marks say)

  // the card stage: a fault of the card or a convention document is the repository's setup, never the item's
  const read = readMain(github, slug, CARD_PATH);
  if (read.bad) throw new DoorSetupError(`the project card ${read.bad}`);
  const found = read.file;
  if (found === null) throw new DoorSetupError(`there is no project card at ${CARD_PATH} on the default branch`);
  let card;
  try { card = parseProjectCard(found.text); } catch (err) { throw new DoorSetupError(`the project card does not parse (${oneLine(err.message)})`); }
  const checked = validateProjectCard(card);
  if (!checked.ok) throw new DoorSetupError(`the project card is not valid (${checked.errors.map(oneLine).join('; ')})`);
  const keyFiles = keyFilesOf(issue);
  const conventions = [];
  let total = null;
  // a path mark decides before any convention document or size is read (a missing document is then no setup fault of this item):
  // a screen path always, and behind the setting line a no-write path or a scored file too (pathReason, as the paths mark reads it)
  const onScreen = keyFiles.some((f) => matchesAny(f, card.screens));
  const pathDecided = onScreen || (setting.setting.wider && rel !== null && Array.isArray(rel.protectedNames) && pathReason(keyFiles, { card, release: rel }) !== null);
  if (!pathDecided) total = 0;
  for (const c of pathDecided ? [] : conventionsFor(keyFiles, card.conventions || [])) {
    const got = readMain(github, slug, c.read);
    if (got.bad) throw new DoorSetupError(`the convention document ${got.bad}`);
    const doc = got.file;
    if (doc === null) throw new DoorSetupError(`the convention document ${oneLine(c.read)} is not on the default branch`);
    conventions.push({ read: c.read, text: doc.text });
    total += doc.text.length;
  }
  facts.card = { screens: [...card.screens], conventions: (card.conventions || []).map((c) => ({ paths: c.paths, read: c.read })) };
  facts.keyFiles = keyFiles;
  // sizes are read only when the too-large mark can be reached: no path mark decided, and the medium route is open
  if (!pathDecided && setting.setting.wider && routeOf(facts, rel) === 'medium') facts.keyFileSizes = keyFiles.map((p) => ({ path: p, chars: sizeAtMain(github, slug, p) }));
  facts.conventionChars = total;
  out.card = card;
  out.cardSha7 = found.sha7;
  out.conventions = conventions;
  return out;
}

const readDoorFacts = (args) => gatherDoor(args).facts;

// One read of a file on main per repository and path for the client it wraps: the card and the convention documents are the same
// for every item of a call or a pass. A failed read throws and is not kept. A new call or pass wraps the client again.
function cachedFiles(client) {
  const files = new Map();
  const sizes = new Map();
  const cached = (map, read) => (slug, p) => { const key = `${slug}\0${p}`; if (!map.has(key)) map.set(key, read(slug, p)); return map.get(key); };
  const out = { ...client, fileAtMain: cached(files, (slug, p) => client.fileAtMain(slug, p)) };
  if (client.fileSizeAtMain) out.fileSizeAtMain = cached(sizes, (slug, p) => client.fileSizeAtMain(slug, p));
  return out;
}

module.exports = { verdict, pathReason, MARKS, REASONS, REASON_WORDS, SMALL, limits, gatherDoor, readDoorFacts, cachedFiles, DoorSetupError, keyFilesOf, blockers, readMain, readSetting, settingOf, CARD_PATH, POLICY_PATH };
