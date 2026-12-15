'use strict';
// The one admin test for labels (#6812): a label counts only when an account that holds admin rights today put it on, and
// it stays on until such an account takes it off. Merge's `auto:merge` grant (facts.grant), Admit's `auto:build` grant and
// the loop's candidate list all read a label's state here, so they cannot disagree about who may grant.
//
//   labelState(events, label, permissionOf, isEngine)  pure: the state of one label from pulls.issueEvents rows
//   engineLabelState(events, label, isEngine)  pure: whether the engine's own label stands (#7019), from pulls.issueEvents rows
//   issueLabelState({ github, slug, number, label, permissions })  the state of one label on one issue, read from its events; unreadable is set, never thrown
//   buildGrant({ github, slug, number, permissions })   the state of `auto:build` on one issue, read from its events
//   grantStates({ github, slug, numbers, labels, ... }) the states of labels on many issues, fifty per GraphQL call
//   noticeNotCounted(say, number, label, state, seen)   one line per change that was not counted
//   grantVerdict(build, merge)                           'unreadable' | 'granted' | 'ungranted' from one issue's two grant states
//   commentWriteAccess({ github, slug, number, permissions })  (comment) => whether the comment's author has write access (#7116)
const { GithubError } = require('./claim');
const { oneLine } = require('./files');
const pulls = require('./pulls');
const { GRAPHQL_INT_MAX } = require('../issues/cross-repo-refs');
const { LABELS } = require('../issues/record-vocabulary');

const BUILD_LABEL = LABELS.AUTO_BUILD;
const HISTORY_BATCH = 50;
const WINDOW = 100;
const HISTORY_NODE = '__typename createdAt actor{ __typename login } label{ name }';
const HISTORY_FIELDS = `timelineItems(itemTypes:[LABELED_EVENT, UNLABELED_EVENT], last:${WINDOW}){ nodes{ ... on LabeledEvent{ ${HISTORY_NODE} } ... on UnlabeledEvent{ ${HISTORY_NODE} } } pageInfo{ hasPreviousPage } }`;

const stamp = (e) => (typeof e.createdAt === 'string' ? Date.parse(e.createdAt) : NaN) || 0;
const hasId = (e) => typeof e.id === 'number' && Number.isFinite(e.id);
const isChange = (e) => e && (e.event === 'labeled' || e.event === 'unlabeled');

// One label's label changes, oldest first: by time, then by id when both carry one, else as handed in.
const orderedChanges = (events, label) => (events || []).filter((e) => isChange(e) && e.label === label)
  .map((e, i) => ({ e, i }))
  .sort((a, b) => stamp(a.e) - stamp(b.e) || (hasId(a.e) && hasId(b.e) ? a.e.id - b.e.id : 0) || a.i - b.i)
  .map((x) => x.e);

// -> { on, at, by, notCounted: [{ event, by, type, at }], unreadable }. `events` are pulls.issueEvents rows
// ({ id, event, label, actor: { login, type } | null, createdAt }) in any order: they are sorted here, oldest first by time,
// then by id when both carry one, else as handed in. The counted change is the newest one by a `User` whose permission is
// `admin` and who is not the engine; every change after it is in `notCounted`, and none of them asks for a permission
// unless it was made by a person. A permission that reads null makes the answer `unreadable` (that login).
function labelState(events, label, permissionOf, isEngine = () => false) {
  const ordered = orderedChanges(events, label);
  const asked = new Map();
  const permission = (login) => {
    if (!asked.has(login)) {
      const p = permissionOf(login); // NoCredentialError passes through; pulls.permissionOf answers null for any GitHub failure
      asked.set(login, p === undefined ? null : p);
    }
    return asked.get(login);
  };
  const after = [];
  let counted = null;
  let unreadable = null;
  for (let i = ordered.length - 1; i >= 0; i--) {
    const e = ordered[i];
    const actor = e.actor;
    const person = actor && actor.type === 'User' && typeof actor.login === 'string' && actor.login !== '' && !isEngine(actor.login);
    const p = person ? permission(actor.login) : null;
    if (person && p === 'admin') { counted = e; break; }
    after.unshift({ event: e.event, by: actor && typeof actor.login === 'string' ? actor.login : null, type: actor && typeof actor.type === 'string' ? actor.type : null, at: e.createdAt });
    if (person && p === null) unreadable = actor.login; // ends as the oldest such change after the counted one
  }
  return {
    on: counted !== null && counted.event === 'labeled',
    at: counted ? counted.createdAt : null,
    by: counted ? counted.actor.login : null,
    notCounted: after,
    unreadable,
  };
}

// The engine's own label (#7019, edit-left): on exactly when its newest change is a `labeled` by the engine, so a person who
// puts it back does not turn it on. Reads no permission and makes no GitHub call. -> { on, at }.
function engineLabelState(events, label, isEngine) {
  const ordered = orderedChanges(events, label);
  const last = ordered[ordered.length - 1];
  const login = last && last.actor && typeof last.actor.login === 'string' ? last.actor.login : '';
  if (last && last.event === 'labeled' && login !== '' && isEngine(login)) return { on: true, at: last.createdAt };
  return { on: false, at: null };
}

// `what` names the label's role in the text: the grant by default. `who` names the account's role: the labeler by default.
const unreadableError = (slug, number, login, what = `${BUILD_LABEL} grant`, who = 'labeler') => new GithubError(`the ${what} of ${slug}#${number}`, `the ${who}'s permission could not be read (${oneLine(String(login))})`);

// The state of one label on one issue (labelState), read from its events. `permissions` (a Map of login -> permission) caches
// reads across issues; a null is cached too, so a login is asked once. A labeler whose permission cannot be read sets `unreadable`;
// nothing is thrown for it. `events`: the issue's events when the caller has read them already (pulls.issueEvents), so one read serves
// every label asked about the issue.
function issueLabelState({ github, slug, number, label, permissions = new Map(), events = pulls.issueEvents(github, slug, number) }) {
  return labelState(events, label, cachedPermission(github, slug, permissions), pulls.engineMatcher(github, slug));
}

// The state of `auto:build` on one issue. Throws GithubError when the labeler's permission cannot be read.
function buildGrant({ github, slug, number, permissions = new Map(), events }) {
  const state = issueLabelState({ github, slug, number, label: BUILD_LABEL, permissions, events });
  if (state.unreadable !== null) throw unreadableError(slug, number, state.unreadable);
  return state;
}

function cachedPermission(github, slug, permissions) {
  return (login) => {
    if (!permissions.has(login)) permissions.set(login, pulls.permissionOf(github, slug, login));
    return permissions.get(login);
  };
}

// Whether a comment's author has write access, for a client that cannot know the engine's login (#7116, the session door). A Bot
// has it when it posted as its own App (the login, one `[bot]` stripped, is the App's slug) and that App holds contents: write;
// a User has it when their collaborator permission is admin, maintain or write, and an unreadable permission throws. Any other
// type, or a User with no login, has none. Share `permissions` (a Map) with the grant reads so a login is asked once.
// A Bot is never asked the collaborator read: it answers `none` for every App, so the engine's hub-path comments would never be
// believed. An App can comment here only once an admin installs it on this repository, which is what its own permissions rest on.
function commentWriteAccess({ github, slug, number, permissions = new Map() }) {
  const permissionOf = cachedPermission(github, slug, permissions);
  return (comment) => {
    if (comment.type === 'Bot') {
      const app = comment.app;
      return !!app && typeof comment.login === 'string' && comment.login.replace(/\[bot\]$/, '') === app.slug
        && !!app.permissions && app.permissions.contents === 'write';
    }
    if (comment.type !== 'User' || typeof comment.login !== 'string' || comment.login === '') return false;
    const p = permissionOf(comment.login);
    if (p === null || p === undefined) throw unreadableError(slug, number, comment.login, 'given-back comment', 'commenter');
    return p === 'admin' || p === 'maintain' || p === 'write';
  };
}

const LABEL_EVENTS = { LabeledEvent: 'labeled', UnlabeledEvent: 'unlabeled' };

// The rows of one GraphQL timeline node in pulls.issueEvents' shape, or null when it is not a label change.
function rowOf(node) {
  if (!node || typeof node.createdAt !== 'string' || !node.label || typeof node.label.name !== 'string') return null;
  const event = LABEL_EVENTS[node.__typename];
  if (event === undefined) return null;
  const a = node.actor;
  const actor = a && typeof a.login === 'string' ? { login: a.login, type: typeof a.__typename === 'string' ? a.__typename : null } : null;
  return { id: null, event, label: node.label.name, actor, createdAt: node.createdAt };
}

// -> Map<number, Map<label, labelState | null>>. One call per fifty numbers, each issue's last hundred label changes. A state is
// null when its batch could not be read, a permission could not be read, or the window is full (`hasPreviousPage`) and holds no
// counted change of that label (the one that counts may lie further back). A label named in `unseenAsOff` is the exception to
// the last: a full window with no counted change keeps its state (`on: false`, `at: null`), for a label whose absence reads as
// off (set-aside, a priority); the failed-batch and unreadable-permission nulls stay. Numbers are checked before they enter the
// query text.
function grantStates({ github, slug, numbers, labels, permissions = new Map(), unseenAsOff = [] }) {
  for (const n of numbers) if (!Number.isInteger(n) || n < 1 || n > GRAPHQL_INT_MAX) throw new TypeError(`${oneLine(String(n))} is not an issue number`);
  const [owner, name] = slug.split('/');
  const states = new Map(numbers.map((n) => [n, new Map(labels.map((l) => [l, null]))]));
  const permissionOf = cachedPermission(github, slug, permissions);
  const isEngine = pulls.engineMatcher(github, slug);
  for (let i = 0; i < numbers.length; i += HISTORY_BATCH) {
    const batch = numbers.slice(i, i + HISTORY_BATCH);
    const query = `query($owner:String!,$name:String!){ repository(owner:$owner,name:$name){ ${batch.map((n) => `i${n}: issue(number:${n}){ ${HISTORY_FIELDS} }`).join(' ')} } }`;
    const r = github.api(['graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`], 'read the grant history');
    if (r.failure !== null || r.status !== null) continue;
    let repository;
    try { repository = JSON.parse(r.stdout).data.repository; } catch { continue; }
    if (!repository || typeof repository !== 'object') continue;
    for (const n of batch) {
      const items = repository[`i${n}`] && repository[`i${n}`].timelineItems;
      if (!items || !Array.isArray(items.nodes)) continue;
      const rows = items.nodes.map(rowOf).filter(Boolean);
      const full = items.pageInfo ? items.pageInfo.hasPreviousPage === true : items.nodes.length >= WINDOW; // no pageInfo: a hundred nodes may be a cut window
      for (const label of labels) {
        const state = labelState(rows, label, permissionOf, isEngine);
        if (state.unreadable !== null || (full && state.at === null && !unseenAsOff.includes(label))) continue;
        states.get(n).set(label, state);
      }
    }
  }
  return states;
}

// One issue's two grant states (grantStates) -> 'unreadable' when either is null (not read this pass), else 'granted' when
// `auto:build` is counted on and 'ungranted' when it is counted off: the one rule `engine check` and the loop both apply.
function grantVerdict(build, merge) {
  if (!build || !merge) return 'unreadable';
  return build.on ? 'granted' : 'ungranted';
}

const moduleSeen = new Set();

// One line per change that was not counted and that decides how the label stands: the newest uncounted change, when its
// direction is not the counted state's. `seen` (a Set) makes it once per change.
function noticeNotCounted(say, number, label, state, seen = moduleSeen) {
  const list = state.notCounted;
  if (!list || list.length === 0) return;
  const newest = list[list.length - 1];
  if ((newest.event === 'labeled') === state.on) return;
  const key = `${number}\0${label}\0${newest.at}\0${newest.by}`;
  if (seen.has(key)) return;
  seen.add(key);
  const isBot = newest.by !== null && newest.type !== null && newest.type !== 'User';
  let who = 'a deleted account';
  if (isBot) who = `${oneLine(newest.by)}, a bot,`;
  else if (newest.by !== null) who = oneLine(newest.by);
  const comma = isBot ? '' : ',';
  say(`#${number}  ${label} was ${newest.event === 'labeled' ? 'put on' : 'taken off'} by ${who}${comma} who has no admin rights: not counted`);
}

module.exports = { labelState, engineLabelState, issueLabelState, buildGrant, unreadableError, grantStates, grantVerdict, noticeNotCounted, commentWriteAccess };
