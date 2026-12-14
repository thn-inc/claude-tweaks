'use strict';
// The door (#7012, the design's third rule "One door, one code"): one verdict per item in the line, deciding whether
// the engine builds it (route `small`), the session lane builds it (with a reason) or it waits.
//  - verdict(facts, release) reads only its two arguments: `facts`, read on GitHub at the head of main (the issue, its
//    claim, the grant and set-aside marks, its blockers, the project card, the convention documents, the setting line),
//    and the caller's release (`release.process`, the process data whose limits it applies). Nothing else: no clock, no
//    file, no environment.
//  - -> { verdict: 'engine', route: 'small' } | { verdict: 'session', reason, text }
//    | { verdict: 'waits', reason: 'edit-left', text } | { verdict: 'waits', reason: 'blocked' | 'part-not-merged', on, text }
//    | { verdict: null, outside: 'claimed' | 'not-in-line', text }.
//  - Reading order (a contract: the first match decides; siblings add their reasons in place, never reorder): a foreign
//    claim (outside), closed / not ready / not granted (outside), the engine's edit-left (waits, read whatever the
//    setting says), blocked (waits), the failing-base marker, given back (an engine comment ending in the give-back marker,
//    read only when those did not decide; not behind the setting line), not small,
//    set aside, a part of an order, a body over the limit (early marks, needing no card), then a screen path and
//    conventions over the limit (late marks, needing the card). An own claim falls through like no claim.
//    Behind the setting line (facts.setting.wider, #7026) the wait is `part-not-merged` (a blocking part is not merged, read by
//    order.waitsOn), a part of an order goes on (only a parent of an order keeps part-of-an-order), and the later rows follow the
//    table: the failing-base marker, given back, set aside, a parent of an order, a body over the limit, a screen path, conventions over the
//    limit, then not small last (size is read after the card, so a missing or broken card waits on setup for a medium item). Without the line the order above is kept exactly.
//  - Closed rule: the three verdicts and the two outside states are the complete set, and every reason is one of
//    REASONS. A state the list leaves out is refused by the reader with a thrown GithubError, never given a verdict.
//  - The plan's amendments: a project card at fault, or a convention document the item needs, is the repository's setup
//    (DoorSetupError from the reader), never a verdict (a screen-path item reads no convention document); the reader takes
//    `now` and the `issue` / `policy` / `process` seams; `facts` carries `claimDetail`, and `card`, `keyFiles` and
//    `conventionChars` are null when an early mark decided, `conventionChars` also null for a screen-path item;
//    `granted`, `setAside` and `editLeft` are false, with no read of the labels' history, for an issue that is not OPEN or not ready;
//    body-too-long is an early mark (skipped when `release` is null).
//  - This file requires nothing that spawns: the reader's GitHub-reading modules load lazily, through lib(). gatherDoor reads
//    the facts in two stages (the early marks, then the card only if none decided); readDoorFacts is its facts-only face.
const { routeWorkerSteps, parseProjectCard, validateProjectCard } = require('./shapes');
const { matchesAny, conventionsFor } = require('./paths');
const { oneLine } = require('./files');
const { hasBaseFailedMarker } = require('./base-failed-marker');
const { LABELS, TIERS } = require('../issues/record-vocabulary');
const { findSection } = require('../markdown-blocks');

const SMALL = `size:${TIERS[0]}`; // the record vocabulary's smallest size (size:low)
const REASONS = Object.freeze(['edit-left', 'blocked', 'part-not-merged', 'failing-base', 'given-back', 'not-small', 'set-aside', 'part-of-an-order', 'body-too-long', 'screen-path', 'conventions-too-long']);
const REASON_WORDS = Object.freeze({
  'screen-path': 'a screen path',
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
      unreadableError: labels.unreadableError,
      issueEvents: require('./pulls').issueEvents,
      comments: require('./pulls').comments,
      engineMatcher: require('./pulls').engineMatcher,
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

const session = (reason, text) => ({ verdict: 'session', reason, text });
const outside = (state, text, why) => (why === undefined ? { verdict: null, outside: state, text } : { verdict: null, outside: state, text, why }); // `why`: which check refused a not-in-line item

// Marks 1 to 5 (the claim, closed / not ready / not granted, blocked, the failing base): decided from what the issue and its
// labels hold, before the comments are read. The first that matches decides, else null.
function firstMarks(facts) {
  const where = `${facts.repo}#${facts.number}`;
  const { issue } = facts;
  const labels = issue.labels;
  if (facts.claim === 'foreign') return outside('claimed', `${where} is claimed: ${facts.claimDetail}`);
  if (issue.state !== 'OPEN') return outside('not-in-line', `${where} is closed`, 'closed');
  if (!labels.includes(LABELS.READY)) return outside('not-in-line', `${where} is not labelled ${LABELS.READY}`, 'not-ready');
  if (!facts.granted) return outside('not-in-line', `${where} has no ${LABELS.AUTO_BUILD} grant from an account with admin rights`, 'not-granted');
  if (facts.editLeft) return { verdict: 'waits', reason: 'edit-left', text: `${where} carries the engine's ${LABELS.EDIT_LEFT}: an edit on GitHub is left for the maintainer, who closes the issue once it is made` };
  const wider = facts.setting.wider;
  if (facts.blockedBy.length) {
    const refs = facts.blockedBy.map(oneLine).join(', ');
    return wider
      ? { verdict: 'waits', reason: 'part-not-merged', on: [...facts.blockedBy], text: `${where} waits for ${refs}: a blocking issue is not merged` }
      : { verdict: 'waits', reason: 'blocked', on: [...facts.blockedBy], text: `${where} is blocked by ${refs}` };
  }
  if (hasBaseFailedMarker(issue.body)) return session('failing-base', `${where} carries the engine's failing-base marker: it is the session lane's whatever its size`);
  return null;
}

// Marks 6 to 10, after the comments are read: given back (not behind the setting line), not small, set aside, a part of an
// order, a body over the limit. The first that matches decides, else null.
function laterEarlyMarks(facts, release) {
  const where = `${facts.repo}#${facts.number}`;
  const { issue } = facts;
  const labels = issue.labels;
  if (facts.givenBack) return session('given-back', `${where} was given back by the engine: it is the session lane's while that comment stands`);
  const wider = facts.setting.wider;
  if (!wider && !labels.includes(SMALL)) return session('not-small', `${where} is not labelled ${SMALL}`);
  if (facts.setAside) return session('set-aside', `${where} is set aside: put it back to have it taken`);
  if (wider) {
    if (issue.subIssues > 0) return session('part-of-an-order', `${where} is the parent of ${issue.subIssues} part(s)`);
  } else if (issue.parent !== null || issue.subIssues > 0) {
    return session('part-of-an-order', issue.parent !== null ? `${where} is a part of order #${issue.parent}` : `${where} is the parent of ${issue.subIssues} part(s)`);
  }
  if (release !== null) {
    const max = limits(release.process);
    if (issue.body.length > max.issue) return session('body-too-long', `${where} has a body of ${issue.body.length} characters; the limit is ${max.issue}`);
  }
  return null;
}

// The marks that need no card: the first that matches decides, else null.
const early = (facts, release) => firstMarks(facts) || laterEarlyMarks(facts, release);

// The marks that need the card, read only when no early mark decided.
function late(facts, release) {
  if (facts.card === null) throw new TypeError('the facts hold no card: the reader stopped at an early mark');
  const where = `${facts.repo}#${facts.number}`;
  const max = limits(release.process);
  for (const file of facts.keyFiles) {
    if (matchesAny(file, facts.card.screens)) return session('screen-path', `${where} names ${oneLine(file)}, a screen path of the project card`);
  }
  if (facts.conventionChars > max.convention) {
    return session('conventions-too-long', `${where}'s conventions total ${facts.conventionChars} characters; the limit is ${max.convention}`);
  }
  if (facts.setting.wider && !facts.issue.labels.includes(SMALL)) return session('not-small', `${where} is not labelled ${SMALL}`); // behind the setting line size is read last
  return { verdict: 'engine', route: 'small' };
}

const verdict = (facts, release) => early(facts, release) || late(facts, release);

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

// The newest comment of the engine's own whose last non-empty line is this issue's given-back marker -> { id, body, at } | null (`at`: its createdAt).
// A failed read throws GithubError.
function readGivenBackComment(github, slug, number) {
  const { comments, engineMatcher, markerNeed, lastLine } = lib();
  const isMine = engineMatcher(github, slug);
  const repoName = slug.split('/')[1];
  let found = null;
  for (const c of comments(github, slug, number)) {
    if (!isMine(c.login) || markerNeed(lastLine(c.body), repoName, number) === null) continue;
    if (found === null || c.id > found.id) found = { id: c.id, body: c.body, at: c.createdAt };
  }
  return found;
}

// Everything the verdict reads, read at the head of main in two stages: the marks that need no card, then (only when none of
// them decided) the project card and the convention documents. -> { facts, issue, grant, aside, card, cardSha7, conventions, policyRead }.
// `memo` (a Map, optional): the pass's merged-state reads, handed to order.waitsOn so a blocker several parts wait on is read once.
function gatherDoor({ github, slug, number, permissions = new Map(), host, machine, now, issue: given, policy, process: proc, everything = false, memo }) {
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
    card: null, keyFiles: null, conventionChars: null,
    setting: setting.setting, settingUnread: setting.settingUnread,
    givenBack: null,
  };
  const out = { facts, issue, grant, aside, card: null, cardSha7: null, conventions: [], policyRead, waits, events };
  const release = proc === undefined ? null : { process: proc };
  if (!everything && firstMarks(facts) !== null) return out; // marks 1 to 5 decided: the comments are not read
  facts.givenBack = readGivenBackComment(github, slug, number);
  if (!everything && laterEarlyMarks(facts, release) !== null) return out; // decided before the card: nothing of the repository is read for it (`everything`: engine status --order reads the comments and the card stage whatever the early marks say)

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
  // a screen path is refused before any convention document is read (a missing document is then no setup fault of this item)
  const onScreen = keyFiles.some((f) => matchesAny(f, card.screens));
  if (!onScreen) total = 0;
  for (const c of onScreen ? [] : conventionsFor(keyFiles, card.conventions || [])) {
    const got = readMain(github, slug, c.read);
    if (got.bad) throw new DoorSetupError(`the convention document ${got.bad}`);
    const doc = got.file;
    if (doc === null) throw new DoorSetupError(`the convention document ${oneLine(c.read)} is not on the default branch`);
    conventions.push({ read: c.read, text: doc.text });
    total += doc.text.length;
  }
  facts.card = { screens: [...card.screens], conventions: (card.conventions || []).map((c) => ({ paths: c.paths, read: c.read })) };
  facts.keyFiles = keyFiles;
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
  return { ...client, fileAtMain: (slug, p) => { const key = `${slug}\0${p}`; if (!files.has(key)) files.set(key, client.fileAtMain(slug, p)); return files.get(key); } };
}

module.exports = { verdict, REASONS, REASON_WORDS, SMALL, limits, gatherDoor, readDoorFacts, cachedFiles, DoorSetupError, keyFilesOf, blockers, readMain, readSetting, settingOf, CARD_PATH, POLICY_PATH };
