'use strict';
// The admin test for labels (#6812): labelState (pure), buildGrant, grantStates and noticeNotCounted.
const test = require('node:test');
const assert = require('node:assert/strict');
const adminLabels = require('../../../plugin/bin/lib/engine/admin-labels');
const { GithubError } = require('../../../plugin/bin/lib/engine/claim');

const SLUG = 'acme/widgets';
const user = (login) => ({ login, type: 'User' });
const row = (event, at, actor, label = 'auto:build', id) => ({ ...(id === undefined ? {} : { id }), event, label, actor, createdAt: at });
const T = (n) => `2026-12-0${n}T09:00:00Z`;

// a permissionOf stub that records every login asked
const perms = (table) => {
  const asked = [];
  const fn = (login) => { asked.push(login); return Object.prototype.hasOwnProperty.call(table, login) ? table[login] : null; };
  fn.asked = asked;
  return fn;
};
const ADMINS = { boss: 'admin', other: 'admin', reader: 'write', nobody: 'read' };

for (const label of ['auto:build', 'priority:high']) {
  const rows = (...r) => r.map(([event, at, actor, id]) => row(event, at, actor, label, id));

  test(`AC7.1 ${label}: an admin's labeled is on, with that event's time and login`, () => {
    const s = adminLabels.labelState(rows(['labeled', T(1), user('boss')]), label, perms(ADMINS));
    assert.deepStrictEqual(s, { on: true, at: T(1), by: 'boss', notCounted: [], unreadable: null });
  });

  test(`AC7.2 ${label}: an admin's labeled, then a non-admin's unlabeled, is on and the removal is not counted`, () => {
    const s = adminLabels.labelState(rows(['labeled', T(1), user('boss')], ['unlabeled', T(2), user('reader')]), label, perms(ADMINS));
    assert.equal(s.on, true);
    assert.equal(s.at, T(1));
    assert.deepStrictEqual(s.notCounted, [{ event: 'unlabeled', by: 'reader', type: 'User', at: T(2) }]);
  });

  test(`AC7.3 ${label}: only a non-admin's labeled is off and is not counted`, () => {
    const s = adminLabels.labelState(rows(['labeled', T(1), user('reader')]), label, perms(ADMINS));
    assert.deepStrictEqual(s, { on: false, at: null, by: null, notCounted: [{ event: 'labeled', by: 'reader', type: 'User', at: T(1) }], unreadable: null });
  });

  test(`AC7.4 ${label}: an admin's labeled, then an admin's unlabeled, is off at the removal`, () => {
    const s = adminLabels.labelState(rows(['labeled', T(1), user('boss')], ['unlabeled', T(2), user('other')]), label, perms(ADMINS));
    assert.deepStrictEqual(s, { on: false, at: T(2), by: 'other', notCounted: [], unreadable: null });
  });

  test(`AC7.5 ${label}: a bot's and a deleted account's changes are not counted and never ask a permission`, () => {
    const p = perms(ADMINS);
    const s = adminLabels.labelState(rows(['labeled', T(1), user('boss')], ['unlabeled', T(2), { login: 'app', type: 'Bot' }], ['labeled', T(3), null]), label, p);
    assert.equal(s.on, true);
    assert.deepStrictEqual(s.notCounted, [{ event: 'unlabeled', by: 'app', type: 'Bot', at: T(2) }, { event: 'labeled', by: null, type: null, at: T(3) }]);
    assert.deepStrictEqual(p.asked, ['boss']);
    for (const type of ['Mannequin', 'Organization']) {
      const o = adminLabels.labelState(rows(['labeled', T(1), { login: 'boss', type }]), label, p);
      assert.equal(o.on, false, type);
      assert.equal(o.notCounted[0].type, type);
    }
  });

  test(`AC7.6 ${label}: a permission that reads null is unreadable, named by login`, () => {
    const s = adminLabels.labelState(rows(['labeled', T(1), user('boss')], ['unlabeled', T(2), user('ghost')]), label, perms(ADMINS));
    assert.equal(s.unreadable, 'ghost');
    assert.equal(adminLabels.labelState(rows(['labeled', T(1), user('ghost')]), label, perms(ADMINS)).unreadable, 'ghost');
  });

  test(`AC7.7 ${label}: newest-first gives what oldest-first gives; equal times order by id`, () => {
    const oldest = rows(['labeled', T(1), user('boss'), 1], ['unlabeled', T(2), user('reader'), 2], ['unlabeled', T(3), user('other'), 3]);
    assert.deepStrictEqual(adminLabels.labelState([...oldest].reverse(), label, perms(ADMINS)), adminLabels.labelState(oldest, label, perms(ADMINS)));
    const same = rows(['labeled', T(1), user('boss'), 7], ['unlabeled', T(1), user('boss'), 9]);
    assert.equal(adminLabels.labelState([...same].reverse(), label, perms(ADMINS)).on, false);
    assert.equal(adminLabels.labelState(same, label, perms(ADMINS)).on, false);
    const noIds = rows(['unlabeled', T(1), user('boss')], ['labeled', T(1), user('boss')]);
    assert.equal(adminLabels.labelState(noIds, label, perms(ADMINS)).on, true, 'equal times with no ids keep the order handed in');
  });
}

test('AC7.9: changes to other labels are ignored and ask nothing', () => {
  const p = perms(ADMINS);
  const s = adminLabels.labelState([row('labeled', T(1), user('boss'), 'size:s'), row('unlabeled', T(2), user('reader'), 'auto:build'), row('closed', T(3), user('boss'), null)], 'auto:build', p);
  assert.equal(s.notCounted.length, 1);
  assert.deepStrictEqual(p.asked, ['reader']);
});

test('AC18.1 a deleted account is not counted and permissionOf is never called for it', () => {
  const p = perms(ADMINS);
  const s = adminLabels.labelState([row('labeled', T(1), null)], 'auto:build', p);
  assert.equal(s.on, false);
  assert.deepStrictEqual(s.notCounted, [{ event: 'labeled', by: null, type: null, at: T(1) }]);
  assert.deepStrictEqual(p.asked, []);
});

test('AC18.3 a login that reads write now is not counted, though it was admin then', () => {
  assert.equal(adminLabels.labelState([row('labeled', T(1), user('reader'))], 'auto:build', perms(ADMINS)).on, false);
});

test('AC19.1 the engine\'s own login never counts, whatever its permission', () => {
  const p = perms({ engine: 'admin' });
  const s = adminLabels.labelState([row('labeled', T(1), user('engine'))], 'auto:build', p, (login) => login === 'engine');
  assert.equal(s.on, false);
  assert.equal(s.notCounted.length, 1);
  assert.deepStrictEqual(p.asked, []);
});

test('a permissionOf that throws passes the error through, NoCredentialError included', () => {
  const noCred = () => { const e = new Error('no token'); e.name = 'NoCredentialError'; throw e; };
  assert.throws(() => adminLabels.labelState([row('labeled', T(1), user('boss'))], 'auto:build', noCred), { name: 'NoCredentialError' });
  assert.throws(() => adminLabels.labelState([row('labeled', T(1), user('boss'))], 'auto:build', () => { throw new TypeError('defect'); }), TypeError);
});

// ---- buildGrant ----

const eventsJson = (rows) => rows.map((e) => JSON.stringify({ id: e.id, event: e.event, label: e.label === null ? null : { name: e.label }, actor: e.actor ? { login: e.actor.login, type: e.actor.type } : null, created_at: e.createdAt }));
const ok = (stdout) => ({ stdout, failure: null, status: null });

// a client whose events read gives `rows` and whose permission reads come from `table`
function client({ rows = [], table = ADMINS, engine = () => false } = {}) {
  const calls = [];
  return {
    calls,
    isEngine: (actor) => engine(actor),
    engineMatcher: () => (actor) => engine(actor),
    api(args, call) {
      calls.push(call);
      if (call === 'read the history of an issue') return ok(eventsJson(rows).join('\n'));
      if (call === 'read a commenter\'s permission') {
        const login = decodeURIComponent(/collaborators\/([^/]+)\/permission/.exec(args[0])[1]);
        return table[login] ? ok(JSON.stringify({ permission: table[login], role_name: table[login] })) : { stdout: '', failure: 'http', status: 404, error: 'Not Found' };
      }
      throw new Error(`unexpected call ${call}`);
    },
  };
}

test('AC18.2 buildGrant: an issue whose only labeled auto:build came from a deleted account is not on', () => {
  const g = client({ rows: [row('labeled', T(1), null, 'auto:build', 1)] });
  const s = adminLabels.buildGrant({ github: g, slug: SLUG, number: 7 });
  assert.equal(s.on, false);
  assert.equal(g.calls.includes('read a commenter\'s permission'), false);
});

test('buildGrant: an admin\'s labeled is on, and the permission cache is shared across calls', () => {
  const g = client({ rows: [row('labeled', T(1), user('boss'), 'auto:build', 1)] });
  const permissions = new Map();
  assert.equal(adminLabels.buildGrant({ github: g, slug: SLUG, number: 7, permissions }).on, true);
  assert.equal(adminLabels.buildGrant({ github: g, slug: SLUG, number: 8, permissions }).on, true);
  assert.equal(g.calls.filter((c) => c === 'read a commenter\'s permission').length, 1);
});

test('buildGrant: the engine\'s own login is not counted', () => {
  const g = client({ rows: [row('labeled', T(1), user('boss'), 'auto:build', 1)], engine: (a) => a === 'boss' });
  assert.equal(adminLabels.buildGrant({ github: g, slug: SLUG, number: 7 }).on, false);
});

test('AC20.1 buildGrant throws GithubError when the permission of a later remover cannot be read', () => {
  const g = client({ rows: [row('labeled', T(1), user('boss'), 'auto:build', 1), row('unlabeled', T(2), user('ghost'), 'auto:build', 2)] });
  assert.throws(() => adminLabels.buildGrant({ github: g, slug: SLUG, number: 7 }), (e) => e instanceof GithubError && /the labeler's permission could not be read/.test(e.message));
});

// ---- grantStates ----

const node = (type, at, login, label, actorType = 'User') => ({ __typename: type, createdAt: at, actor: login === null ? null : { __typename: actorType, login }, label: { name: label } });
const timeline = (nodes, hasPreviousPage = false) => ({ timelineItems: { nodes, pageInfo: { hasPreviousPage } } });

// a client whose graphql reads answer from `answer(args, callNumber)`
function graph(answer, table = ADMINS) {
  const graphql = [];
  const permissionReads = [];
  return {
    graphql, permissionReads,
    isEngine: () => false,
    engineMatcher: () => () => false,
    api(args, call) {
      if (call === 'read the grant history') { graphql.push(args); return answer(args, graphql.length); }
      if (call === 'read a commenter\'s permission') {
        const login = decodeURIComponent(/collaborators\/([^/]+)\/permission/.exec(args[0])[1]);
        permissionReads.push(login);
        return table[login] ? ok(JSON.stringify({ permission: table[login], role_name: table[login] })) : { stdout: '', failure: 'http', status: 404, error: 'Not Found' };
      }
      throw new Error(`unexpected call ${call}`);
    },
  };
}
const answerOf = (repository) => ok(JSON.stringify({ data: { repository } }));
const queryOf = (args) => args.find((a) => a.startsWith('query='));

test('grantStates: 60 numbers make 2 calls and one permission read per login; each state is the label\'s own', () => {
  const g = graph((args) => {
    const repository = {};
    for (const m of queryOf(args).matchAll(/\bi(\d+): issue/g)) repository[`i${m[1]}`] = timeline([node('LabeledEvent', T(1), 'boss', 'auto:build'), node('LabeledEvent', T(2), 'reader', 'priority:high')]);
    return answerOf(repository);
  });
  const numbers = Array.from({ length: 60 }, (_, i) => i + 1);
  const states = adminLabels.grantStates({ github: g, slug: SLUG, numbers, labels: ['auto:build', 'priority:high'] });
  assert.equal(g.graphql.length, 2);
  assert.deepStrictEqual(g.permissionReads.sort(), ['boss', 'reader']);
  assert.equal(states.size, 60);
  assert.equal(states.get(60).get('auto:build').on, true);
  assert.equal(states.get(60).get('auto:build').by, 'boss');
  assert.equal(states.get(60).get('priority:high').on, false);
  const text = queryOf(g.graphql[0]);
  assert.ok(text.includes('timelineItems(itemTypes:[LABELED_EVENT, UNLABELED_EVENT], last:100)'), text);
  assert.ok(text.includes('pageInfo{ hasPreviousPage }') && text.includes('actor{ __typename login }') && text.includes('label{ name }'), text);
  assert.ok(!/\bbody\b/.test(text));
  assert.ok(g.graphql[0].includes('owner=acme') && g.graphql[0].includes('name=widgets'));
});

test('grantStates: an unlabeled event and an actor typename are read as such', () => {
  const g = graph(() => answerOf({ i1: timeline([node('LabeledEvent', T(1), 'boss', 'auto:build'), node('UnlabeledEvent', T(2), 'app', 'auto:build', 'Bot'), node('LabeledEvent', T(3), null, 'auto:build')]) }));
  const s = adminLabels.grantStates({ github: g, slug: SLUG, numbers: [1], labels: ['auto:build'] }).get(1).get('auto:build');
  assert.equal(s.on, true);
  assert.deepStrictEqual(s.notCounted.map((n) => [n.event, n.by, n.type]), [['unlabeled', 'app', 'Bot'], ['labeled', null, null]]);
});

test('grantStates: a failed batch gives null for its numbers and the next batch still runs', () => {
  const g = graph((args, n) => (n === 1
    ? { stdout: '', failure: 'network-failure', status: null, error: 'boom' }
    : answerOf({ i51: timeline([node('LabeledEvent', T(1), 'boss', 'auto:build')]) })));
  const states = adminLabels.grantStates({ github: g, slug: SLUG, numbers: Array.from({ length: 55 }, (_, i) => i + 1), labels: ['auto:build'] });
  assert.equal(g.graphql.length, 2);
  assert.equal(states.get(1).get('auto:build'), null);
  assert.equal(states.get(50).get('auto:build'), null);
  assert.equal(states.get(51).get('auto:build').on, true);
  assert.equal(states.get(52).get('auto:build'), null);
  const text = adminLabels.grantStates({ github: graph(() => ok('not json')), slug: SLUG, numbers: [1], labels: ['auto:build'] });
  assert.equal(text.get(1).get('auto:build'), null);
  assert.equal(adminLabels.grantStates({ github: graph(() => { throw new Error('never called'); }), slug: SLUG, numbers: [], labels: ['auto:build'] }).size, 0);
});

test('grantStates: a rate-limited batch gives null for its numbers', () => {
  const g = graph(() => ({ stdout: '', failure: 'http', status: 403, error: 'API rate limit exceeded' }));
  assert.equal(adminLabels.grantStates({ github: g, slug: SLUG, numbers: [1, 2], labels: ['auto:build'] }).get(2).get('auto:build'), null);
});

test('grantStates: a full window with no counted change gives null; one with a counted change keeps its state', () => {
  const hundred = (login) => Array.from({ length: 100 }, (_, i) => node(i % 2 ? 'UnlabeledEvent' : 'LabeledEvent', `2026-12-01T09:${String(i % 60).padStart(2, '0')}:00Z`, login, 'auto:build'));
  const g = graph(() => answerOf({ i1: timeline(hundred('reader'), true), i2: timeline([...hundred('reader'), node('LabeledEvent', T(5), 'boss', 'auto:build')], true), i3: timeline(hundred('reader'), false) }));
  const states = adminLabels.grantStates({ github: g, slug: SLUG, numbers: [1, 2, 3], labels: ['auto:build'] });
  assert.equal(states.get(1).get('auto:build'), null);
  assert.equal(states.get(2).get('auto:build').on, true);
  assert.equal(states.get(3).get('auto:build').on, false);
});

test('grantStates: an answer with no pageInfo and a hundred nodes is a full window; fewer nodes are not', () => {
  const hundred = Array.from({ length: 100 }, (_, i) => node('LabeledEvent', `2026-12-01T09:${String(i % 60).padStart(2, '0')}:00Z`, 'reader', 'auto:build'));
  const g = graph(() => answerOf({ i1: { timelineItems: { nodes: hundred } }, i2: { timelineItems: { nodes: hundred.slice(0, 99) } } }));
  const states = adminLabels.grantStates({ github: g, slug: SLUG, numbers: [1, 2], labels: ['auto:build'] });
  assert.equal(states.get(1).get('auto:build'), null);
  assert.equal(states.get(2).get('auto:build').on, false);
});

test('grantStates: an unreadable permission gives null for that state only', () => {
  const g = graph(() => answerOf({ i1: timeline([node('LabeledEvent', T(1), 'ghost', 'auto:build')]), i2: timeline([node('LabeledEvent', T(1), 'boss', 'auto:build')]) }));
  const states = adminLabels.grantStates({ github: g, slug: SLUG, numbers: [1, 2], labels: ['auto:build'] });
  assert.equal(states.get(1).get('auto:build'), null);
  assert.equal(states.get(2).get('auto:build').on, true);
});

test('grantStates: a number that is not an issue number never reaches the query text', () => {
  for (const bad of ['7){x}', 1.5, 0, -3, NaN, 2 ** 31]) {
    const g = graph(() => answerOf({}));
    assert.throws(() => adminLabels.grantStates({ github: g, slug: SLUG, numbers: [3, bad], labels: ['auto:build'] }), /not an issue number/, String(bad));
    assert.equal(g.graphql.length, 0);
  }
});

// ---- noticeNotCounted ----

const lines = () => { const out = []; const say = (l) => out.push(l); say.out = out; return say; };
const notCounted = (event, by, type, at = T(2)) => ({ event, by, type, at });

test('noticeNotCounted: a removal by a non-admin while the label stays on prints once per change', () => {
  const say = lines();
  const seen = new Set();
  const state = { on: true, at: T(1), by: 'boss', notCounted: [notCounted('unlabeled', 'reader', 'User')], unreadable: null };
  adminLabels.noticeNotCounted(say, 7, 'auto:build', state, seen);
  adminLabels.noticeNotCounted(say, 7, 'auto:build', state, seen);
  assert.deepStrictEqual(say.out, ['#7  auto:build was taken off by reader, who has no admin rights: not counted']);
  adminLabels.noticeNotCounted(say, 7, 'auto:build', { ...state, notCounted: [notCounted('unlabeled', 'reader', 'User', T(4))] }, seen);
  assert.equal(say.out.length, 2, 'a later change is a new notice');
});

test('noticeNotCounted: a put-on by a deleted account, and by a bot, while the label is off', () => {
  const say = lines();
  const off = (n) => ({ on: false, at: null, by: null, notCounted: [n], unreadable: null });
  adminLabels.noticeNotCounted(say, 3, 'auto:build', off(notCounted('labeled', null, null)), new Set());
  adminLabels.noticeNotCounted(say, 3, 'auto:build', off(notCounted('labeled', 'app', 'Bot')), new Set());
  assert.deepStrictEqual(say.out, [
    '#3  auto:build was put on by a deleted account, who has no admin rights: not counted',
    '#3  auto:build was put on by app, a bot, who has no admin rights: not counted',
  ]);
});

test('noticeNotCounted: says nothing when nothing was left uncounted, or when the newest uncounted change agrees with the state', () => {
  const say = lines();
  adminLabels.noticeNotCounted(say, 7, 'auto:build', { on: true, at: T(1), by: 'boss', notCounted: [], unreadable: null }, new Set());
  adminLabels.noticeNotCounted(say, 7, 'auto:build', { on: true, at: T(1), by: 'boss', notCounted: [notCounted('labeled', 'reader', 'User')], unreadable: null }, new Set());
  assert.deepStrictEqual(say.out, []);
});

test('grantVerdict: a state that was not read is unreadable, otherwise auto:build decides', () => {
  const on = { on: true };
  const off = { on: false };
  assert.equal(adminLabels.grantVerdict(on, on), 'granted');
  assert.equal(adminLabels.grantVerdict(on, off), 'granted');
  assert.equal(adminLabels.grantVerdict(off, on), 'ungranted');
  for (const [build, merge] of [[null, on], [on, null], [null, null], [undefined, on]]) assert.equal(adminLabels.grantVerdict(build, merge), 'unreadable');
});

const ENGINE_LOGIN = 'engine-bot';
const bot = { login: ENGINE_LOGIN, type: 'Bot' };
const isEngine = (login) => login === ENGINE_LOGIN;

test('#7019 engineLabelState: on when the newest change of the label is a labeled by the engine, with its time', () => {
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(1), bot, 'edit-left', 1)], 'edit-left', isEngine), { on: true, at: T(1) });
});

test('#7019 engineLabelState: an unlabeled by anyone after it turns it off, and a person who puts it back does not turn it on', () => {
  const off = [row('labeled', T(1), bot, 'edit-left', 1), row('unlabeled', T(2), user('boss'), 'edit-left', 2)];
  assert.deepEqual(adminLabels.engineLabelState(off, 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState([...off, row('labeled', T(3), user('boss'), 'edit-left', 3)], 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(1), user('boss'), 'edit-left', 1)], 'edit-left', isEngine), { on: false, at: null });
  // the engine put it back after a person took it off
  assert.deepEqual(adminLabels.engineLabelState([...off, row('labeled', T(4), bot, 'edit-left', 4)], 'edit-left', isEngine), { on: true, at: T(4) });
});

test('#7019 engineLabelState: rows in any order are read oldest first; another label, no rows and no actor are off', () => {
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(3), bot, 'edit-left', 3), row('unlabeled', T(2), user('boss'), 'edit-left', 2)], 'edit-left', isEngine), { on: true, at: T(3) });
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(1), bot, 'set-aside', 1)], 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState([], 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState(undefined, 'edit-left', isEngine), { on: false, at: null });
  assert.deepEqual(adminLabels.engineLabelState([row('labeled', T(1), null, 'edit-left', 1)], 'edit-left', isEngine), { on: false, at: null });
});

test('#7116 commentWriteAccess: a Mannequin is not believed; a User with an empty login is not believed and asks nothing; one [bot] is stripped', () => {
  const asked = perms({ boss: 'admin' });
  const github = { api: () => { throw new Error('no api call expected'); } };
  const permissions = new Map();
  for (const login of ['boss']) permissions.set(login, 'admin');
  const believes = adminLabels.commentWriteAccess({ github, slug: SLUG, number: 7, permissions });
  assert.equal(believes({ type: 'Mannequin', login: 'boss', app: null }), false);
  assert.equal(believes({ type: 'User', login: '', app: null }), false);
  assert.equal(believes({ type: 'User', login: 'boss', app: null }), true); // served from the permissions map
  assert.equal(believes({ type: 'Bot', login: 'hub[bot][bot]', app: { slug: 'hub[bot]', permissions: { contents: 'write' } } }), true);
  assert.equal(believes({ type: 'Bot', login: 'hub', app: { slug: 'hub', permissions: { contents: 'write' } } }), true);
  assert.deepEqual(asked.asked, []);
});
