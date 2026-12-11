'use strict';
// The Engine settings issue's grammar, defaults, reader and text (#6811).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const settings = require(path.join(LIB, 'engine', 'settings'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const standInRule = require(path.join(LIB, 'engine', 'stand-in'));
const deputy = require(path.join(LIB, 'engine', 'deputy'));
const branchesRule = require(path.join(LIB, 'engine', 'branches-rule'));

const { parseSetLine, defaultWords, readSettings, renderText, versionOf, judge, DEFAULTS } = settings;
const SLUG = 'acme/widgets';
const T0 = '2026-12-01T10:00:00Z';

// A fake client: open issues, the issue's comments, and each login's permission.
function world({ issues = [{ number: 7, labels: ['engine-settings'] }], comments = [], permissions = { boss: 'admin' }, commentsFail = false } = {}) {
  const w = { permissionCalls: [], calls: [], issues, comments, permissions, commentsFail };
  w.api = (args, call) => {
    w.calls.push({ args, call });
    const ok = (out) => ({ stdout: out, failure: null, status: null });
    if (args[0] === 'graphql') {
      const nodes = w.issues.map((i) => ({ number: i.number, title: 'Engine settings', labels: { nodes: i.labels.map((name) => ({ name })) } }));
      return ok(JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }));
    }
    const perm = /collaborators\/([^/]+)\/permission$/.exec(args[0]);
    if (perm) {
      const login = decodeURIComponent(perm[1]);
      w.permissionCalls.push(login);
      const p = w.permissions[login];
      return p ? ok(JSON.stringify({ permission: p })) : { stdout: null, failure: 'http', status: 403, error: 'HTTP 403' };
    }
    if (/\/issues\/\d+\/comments$/.test(args[0])) {
      if (w.commentsFail) return { stdout: null, failure: 'http', status: 500, error: 'HTTP 500' };
      return ok(w.comments.map((c) => JSON.stringify({
        id: c.id, user: c.login === null ? null : { login: c.login, type: c.type || 'User' }, body: c.body,
        created_at: c.createdAt, updated_at: c.updatedAt,
      })).join('\n'));
    }
    throw new Error(`unexpected call ${JSON.stringify(args)}`);
  };
  w.engineMatcher = () => (login) => login === 'engine-bot';
  return w;
}
// Comments as pulls.comments gives them (judge is also handed them directly): createdAt equals updatedAt unless edited.
const c = (id, body, { edited = false, ...extra } = {}) => ({ id, login: 'boss', type: 'User', body, createdAt: T0, updatedAt: edited ? '2026-12-02T10:00:00Z' : T0, ...extra });

// ---- the grammar ----

const LINES = [
  ['/set clean-accepts on rule 1', 'clean-accepts', { on: true, rule: 1 }, 'on rule 1'],
  ['/set clean-accepts off', 'clean-accepts', { on: false, rule: null }, 'off'],
  ['/set clean-accepts limit 20', 'clean-accepts-limit', 20, '20'],
  ['/set deputy on rule 1', 'deputy', { on: true, rule: 1, level: 'answers' }, 'on rule 1'],
  ['/set deputy off', 'deputy', { on: false, rule: null, level: 'off' }, 'off'],
  ['/set deputy points 0.10', 'deputy-points', 0.1, '0.10'],
  ['/set priority-first on', 'priority-first', true, 'on'],
  ['/set priority-first off', 'priority-first', false, 'off'],
  ['/set count-mark here', 'count-mark', { at: null }, 'here'],
];
LINES.forEach(([line, setting, value, text], i) => {
  test(`AC1.${i + 1}: ${line} reads, in LF, CRLF and with a byte-order mark`, () => {
    for (const body of [line, `${line}\r\nthanks`, `\uFEFF${line}`, `\uFEFF${line}\r\n`, `  ${line}\n\nmore`]) {
      assert.deepStrictEqual(parseSetLine(body), { kind: 'set', setting, value, text }, JSON.stringify(body));
    }
  });
});

test('AC1: the words may be several spaces or tabs apart, and text keeps the digits as typed', () => {
  assert.deepStrictEqual(parseSetLine('/set\tdeputy  points\t 0.10'), { kind: 'set', setting: 'deputy-points', value: 0.1, text: '0.10' });
  assert.deepStrictEqual(parseSetLine('/set clean-accepts on rule 007').value, { on: true, rule: 7 });
});

test('AC2.1: a comment whose first line is not a /set line is none', () => {
  for (const body of ['please /set deputy off', 'ok\n/set deputy off', '/settings deputy off', '/Set deputy off', '', 'hello', '\n/set deputy off']) {
    assert.deepStrictEqual(parseSetLine(body), { kind: 'none' }, JSON.stringify(body));
  }
});

test('AC2.2: a /set line that cannot be read is unusable, with a reason', () => {
  for (const body of ['/set', '/set nonsense on', '/set Deputy off', '/set deputy on', '/set deputy on rule', '/set deputy on rule 0', '/set deputy on rule 1000',
    '/set deputy on rule 1.5', '/set deputy on rule 1 now', '/set deputy off now', '/set deputy', '/set deputy limit 5',
    '/set clean-accepts limit 1001', '/set clean-accepts limit -1', '/set clean-accepts limit', '/set clean-accepts limit 5 6', '/set clean-accepts limit 1.5',
    '/set deputy points 10.001', '/set deputy points 0.0001', '/set deputy points .1', '/set deputy points 1.', '/set deputy points 11', '/set deputy points',
    '/set deputy points 1 2', '/set priority-first', '/set priority-first maybe', '/set priority-first on now', '/set @someone off']) {
    const p = parseSetLine(body);
    assert.strictEqual(p.kind, 'unusable', body);
    assert.ok(typeof p.why === 'string' && p.why !== '', body);
    assert.ok(!p.why.includes('@someone'), 'the comment\'s own words are never repeated');
  }
  // the edges that do read
  assert.strictEqual(parseSetLine('/set clean-accepts limit 0').value, 0);
  assert.strictEqual(parseSetLine('/set clean-accepts limit 1000').value, 1000);
  assert.strictEqual(parseSetLine('/set deputy points 10').value, 10);
  assert.strictEqual(parseSetLine('/set deputy points 0.001').value, 0.001);
  assert.strictEqual(parseSetLine('/set deputy on rule 999').value.rule, 999);
});

test('AC1.2: count-mark takes only here, and an unknown setting is refused without a count', () => {
  for (const body of ['/set count-mark', '/set count-mark now', '/set count-mark here again']) {
    assert.deepStrictEqual(parseSetLine(body), { kind: 'unusable', why: 'count-mark takes here' }, body);
  }
  assert.deepStrictEqual(parseSetLine('/set sleep on'), { kind: 'unusable', why: 'the setting name is not one the engine knows' });
});

// ---- reading ----

test('AC3.1: no settings issue gives exactly the defaults', () => {
  const w = world({ issues: [] }); // the query filters on the label, so a repository with none answers an empty list
  const r = readSettings(w, SLUG);
  assert.deepStrictEqual(r, { ok: true, issue: null, values: DEFAULTS, from: Object.fromEntries(shapes.SETTING_NAMES.map((n) => [n, null])), judged: [] });
  assert.deepStrictEqual(DEFAULTS, {
    'clean-accepts': { on: false, rule: null }, 'clean-accepts-limit': 20, deputy: { on: false, rule: null, level: 'off' }, 'deputy-points': 0.1, 'priority-first': false, 'count-mark': { at: null }, 'branches-up-to-date': { on: false, rule: null },
  });
  assert.ok(Object.isFrozen(DEFAULTS));
});

test('AC3.2: an issue with no /set comments gives the defaults', () => {
  const r = readSettings(world({ comments: [c(1, 'hello'), c(2, 'second thoughts')] }), SLUG);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.issue, 7);
  assert.deepStrictEqual(r.values, DEFAULTS);
  assert.deepStrictEqual(r.judged.map((j) => [j.comment.id, j.verdict]), [[1, 'skipped'], [2, 'skipped']], 'what it read, judged, for the upkeep to use');
});

test('the lowest-numbered open issue with the label is the one read, through the label filter', () => {
  const w = world({ issues: [{ number: 12, labels: ['engine-settings'] }, { number: 9, labels: ['engine-settings'] }] });
  assert.strictEqual(settings.findSettingsIssue(w, SLUG), 9);
  assert.ok(w.calls[0].args.some((a) => /labels:\["engine-settings"\]/.test(a)));
});

test('AC4.1: the newest taken line per setting wins', () => {
  const r = readSettings(world({ comments: [c(1, '/set deputy points 0.5'), c(3, '/set deputy points 2'), c(2, '/set deputy points 1')] }), SLUG);
  assert.strictEqual(r.values['deputy-points'], 2);
  assert.strictEqual(r.from['deputy-points'], 3);
});

test('AC4.2: a line for one setting leaves every other as it was', () => {
  const r = readSettings(world({ comments: [c(1, '/set clean-accepts on rule 1'), c(2, '/set deputy points 0.5')] }), SLUG);
  assert.deepStrictEqual(r.values['clean-accepts'], { on: true, rule: 1 });
  assert.strictEqual(r.values['deputy-points'], 0.5);
  assert.deepStrictEqual(r.from, { 'clean-accepts': 1, 'clean-accepts-limit': null, deputy: null, 'deputy-points': 2, 'priority-first': null, 'count-mark': null, 'branches-up-to-date': null });
});

test('AC5.1: lines from the engine, a Bot, a non-User and a non-admin change nothing; the older line stays in force', () => {
  const permissions = { boss: 'admin', writer: 'write', robot: 'admin', org: 'admin' };
  const r = readSettings(world({
    permissions,
    comments: [
      c(1, '/set deputy points 1'),
      c(2, '/set deputy points 2', { login: 'engine-bot' }),
      c(3, '/set deputy points 3', { login: 'robot', type: 'Bot' }),
      c(4, '/set deputy points 4', { login: 'org', type: 'Organization' }),
      c(5, '/set deputy points 5', { login: 'writer' }),
      c(6, '/set priority-first on', { login: 'writer' }),
    ],
  }), SLUG);
  assert.strictEqual(r.values['deputy-points'], 1);
  assert.strictEqual(r.values['priority-first'], false);
  assert.deepStrictEqual([r.from['deputy-points'], r.from['priority-first']], [1, null]);
  const none = readSettings(world({ permissions, comments: [c(5, '/set deputy points 5', { login: 'writer' })] }), SLUG);
  assert.deepStrictEqual(none.values, DEFAULTS);
});

test('AC6.1: comments come through the paginated read, and a failed read is { ok: false, why }, never a partial list', () => {
  const w = world({ comments: [c(1, '/set deputy points 1')] });
  const r = readSettings(w, SLUG);
  assert.strictEqual(r.ok, true);
  const read = w.calls.find((x) => /comments$/.test(x.args[0]));
  assert.ok(read.args.includes('--paginate'));
  assert.strictEqual(read.call, 'read the comments of an issue');
  const bad = readSettings(world({ comments: [c(1, '/set deputy points 1')], commentsFail: true }), SLUG);
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.why.length > 0);
  assert.strictEqual(bad.values, undefined);
});

test('a failed read of the issue list is { ok: false, why }', () => {
  const w = world();
  const api = w.api;
  w.api = (args, call) => (args[0] === 'graphql' ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : api(args, call));
  const r = readSettings(w, SLUG);
  assert.strictEqual(r.ok, false);
  assert.ok(r.why.length > 0);
});

test('AC6.2: newest means the highest comment id, whatever order the list is in', () => {
  const w = world({ comments: [c(5, '/set priority-first on'), c(2, '/set priority-first off')] });
  const r = readSettings(w, SLUG); // ordering comes from pulls.comments
  assert.strictEqual(r.values['priority-first'], true);
  assert.strictEqual(r.from['priority-first'], 5);
});

test('AC6.3: each comment is judged in the contract\'s order', () => {
  const w = world({ permissions: { boss: 'admin', writer: 'write', robot: 'admin' } });
  const verdict = (comment) => judge(w, SLUG, [comment])[0].verdict;
  // (a) the engine's own login, even with a /set line: skipped, and its permission never read
  assert.strictEqual(verdict(c(1, '/set deputy off', { login: 'engine-bot' })), 'skipped');
  // (b) not a /set line: skipped, whoever wrote it (no permission read for a non-line)
  assert.strictEqual(verdict(c(2, 'hello', { login: 'writer' })), 'skipped');
  assert.deepStrictEqual(w.permissionCalls, []);
  // (c) not a User
  assert.strictEqual(verdict(c(3, '/set deputy off', { login: 'robot', type: 'Bot' })), 'not-user');
  assert.strictEqual(verdict(c(4, '/set deputy off', { login: null, type: null })), 'not-user');
  assert.deepStrictEqual(w.permissionCalls, []);
  // (d) permission: not admin, and unreadable
  assert.strictEqual(verdict(c(5, '/set deputy off', { login: 'writer' })), 'not-admin');
  assert.strictEqual(verdict(c(6, '/set deputy off', { login: 'stranger' })), 'unreadable');
  // (e) an admin's parsed line, edited
  assert.strictEqual(verdict(c(7, '/set deputy off', { edited: true })), 'edited');
  // (f) a line that does not parse
  assert.strictEqual(verdict(c(8, '/set deputy maybe')), 'unusable');
  // taken
  const taken = judge(w, SLUG, [c(9, '/set deputy off')])[0];
  assert.deepStrictEqual([taken.verdict, taken.parsed.setting], ['taken', 'deputy']);
  // a non-admin's unparseable line is not-admin, not unusable: the permission rule comes first
  assert.strictEqual(verdict(c(10, '/set nonsense', { login: 'writer' })), 'not-admin');
});

test('AC6.3: an unreadable permission makes the whole read { ok: false }, whatever the line says', () => {
  const r = readSettings(world({ comments: [c(1, '/set deputy points 1'), c(2, 'not a line', { login: 'stranger' }), c(3, '/set deputy off', { login: 'stranger' })] }), SLUG);
  assert.strictEqual(r.ok, false);
  assert.ok(r.why.length > 0);
  assert.strictEqual(r.values, undefined);
  // an unreadable permission for a login whose line does not parse still voids the read
  const bad = readSettings(world({ comments: [c(1, '/set nonsense', { login: 'stranger' })] }), SLUG);
  assert.strictEqual(bad.ok, false);
});

test('AC6.4: the permission is read once per login per read', () => {
  const w = world({ permissions: { boss: 'admin', writer: 'write' }, comments: [
    ...Array.from({ length: 10 }, (_, i) => c(i + 1, '/set deputy points 1')),
    c(11, '/set deputy points 2', { login: 'writer' }), c(12, '/set deputy points 3', { login: 'writer' }),
  ] });
  readSettings(w, SLUG);
  assert.deepStrictEqual([...w.permissionCalls].sort(), ['boss', 'writer']);
  readSettings(w, SLUG);
  assert.strictEqual(w.permissionCalls.length, 4, 'a second read reads again');
});

test('AC21.5: an edited admin line that does not parse is judged unusable, voids nothing, and the older line stays in force', () => {
  const w = world({ comments: [c(1, '/set deputy points 3'), c(2, '/set deputy points nonsense', { edited: true })] });
  assert.strictEqual(judge(w, SLUG, [c(2, '/set deputy points nonsense', { edited: true })])[0].verdict, 'unusable');
  const r = readSettings(w, SLUG);
  assert.strictEqual(r.values['deputy-points'], 3);
  assert.strictEqual(r.from['deputy-points'], 1);
});

test('AC21.1: an edited admin line that is the newest for its setting gives the default, not the older line', () => {
  const r = readSettings(world({ comments: [c(1, '/set deputy on rule 1'), c(2, '/set deputy off', { edited: true })] }), SLUG);
  assert.deepStrictEqual(r.values.deputy, { on: false, rule: null, level: 'off' });
  assert.strictEqual(r.from.deputy, 2, 'the edited comment is the one in force');
  const p = readSettings(world({ comments: [c(1, '/set deputy points 5'), c(2, '/set deputy points 6', { edited: true })] }), SLUG);
  assert.strictEqual(p.values['deputy-points'], 0.1);
  const l = readSettings(world({ comments: [c(1, '/set clean-accepts limit 5'), c(2, '/set clean-accepts limit 6', { edited: true })] }), SLUG);
  assert.strictEqual(l.values['clean-accepts-limit'], 20);
  const f = readSettings(world({ comments: [c(1, '/set priority-first on'), c(2, '/set priority-first on', { edited: true })] }), SLUG);
  assert.strictEqual(f.values['priority-first'], false);
});

test('AC21.1: an edit by someone who is not an admin voids nothing', () => {
  const r = readSettings(world({ permissions: { boss: 'admin', writer: 'write' }, comments: [c(1, '/set deputy points 3'), c(2, '/set deputy points 4', { login: 'writer', edited: true })] }), SLUG);
  assert.strictEqual(r.values['deputy-points'], 3);
});

test('AC21.2: an edited line that does not parse voids nothing', () => {
  const r = readSettings(world({ comments: [c(1, '/set deputy on rule 2'), c(2, '/set deputy on rule 0', { edited: true })] }), SLUG);
  assert.deepStrictEqual(r.values.deputy, { on: true, rule: 2, level: 'answers' });
  assert.strictEqual(r.from.deputy, 1);
});

test('AC21.3: a newer unedited admin line is in force again after a voiding edit', () => {
  const r = readSettings(world({ comments: [c(1, '/set deputy on rule 1'), c(2, '/set deputy off', { edited: true }), c(3, '/set deputy on rule 2')] }), SLUG);
  assert.deepStrictEqual(r.values.deputy, { on: true, rule: 2, level: 'answers' });
  assert.strictEqual(r.from.deputy, 3);
});

test('the voiding edit of one setting leaves the others alone', () => {
  const r = readSettings(world({ comments: [c(1, '/set clean-accepts on rule 1'), c(2, '/set deputy off', { edited: true })] }), SLUG);
  assert.deepStrictEqual(r.values['clean-accepts'], { on: true, rule: 1 });
});

// ---- the marker ----

test('AC9.1: versionOf reads the last line, a prerelease suffix ignored, and nothing else', () => {
  assert.deepStrictEqual(versionOf('text\n\n<!-- engine-settings 6.190.0 -->'), { major: 6, minor: 190, patch: 0 });
  assert.deepStrictEqual(versionOf('text\r\n<!-- engine-settings 6.190.0-rc.1 -->\r\n'), { major: 6, minor: 190, patch: 0 });
  assert.deepStrictEqual(versionOf('<!-- engine-settings 10.2.33 -->\n\n'), { major: 10, minor: 2, patch: 33 });
  for (const body of ['', 'text', '<!-- engine-settings 6.190.0 -->\nand more text', '<!-- engine-settings unknown -->', '<!-- engine-settings 6.190 -->',
    'x <!-- engine-settings 6.190.0 -->', '<!-- engine-settings 6.190.0 --> x', '<!--engine-settings 6.190.0-->', '<!-- engine-settings 6.190.0- -->']) {
    assert.strictEqual(versionOf(body), null, JSON.stringify(body));
  }
});

// ---- the text ----

test('AC7.3: renderText ends in the marker, lists every line, adds one paragraph per rule text and shows its number', () => {
  const plain = renderText({ slug: SLUG, version: '6.192.0' });
  assert.ok(plain.endsWith('\n<!-- engine-settings 6.192.0 -->'));
  assert.ok(plain.split('\n')[0].includes(SLUG) && plain.split('\n')[0].includes('6.192.0'));
  const lineCount = plain.split('\n').filter((l) => l.startsWith('- `/set ')).length;
  assert.strictEqual(lineCount, settings.LINES.length);
  assert.ok(plain.includes("- `/set count-mark here`: the engine counts your questions and the merged items from this comment's time; a new mark restarts the count"));
  assert.ok(plain.includes('priority-first off, count-mark none, branches-up-to-date off.'));
  assert.deepStrictEqual(settings.RULE_TEXTS, [{ standIn: 'clean-accepts', number: 1, text: standInRule.RULE.text }, { standIn: 'deputy', number: 1, text: deputy.ruleText() }, { standIn: 'branches-up-to-date', number: 1, text: branchesRule.RULE.text }]);
  assert.ok(!renderText({ slug: SLUG, version: '6.192.0', rules: [] }).includes('\nRule '));
  const rules = [{ standIn: 'clean-accepts', number: 4, text: 'Accept an item whose checks are green.' }, { standIn: 'deputy', number: 2, text: 'Answer a merge question.' }];
  const text = renderText({ slug: SLUG, version: '6.192.0', rules });
  assert.ok(text.includes('/set clean-accepts on rule 4'));
  assert.ok(text.includes('/set deputy on rule 2'));
  assert.ok(!text.includes('/set clean-accepts on rule {n}'));
  assert.ok(text.includes('Accept an item whose checks are green.') && text.includes('Answer a merge question.'));
  assert.strictEqual(text.split('\n').filter((l) => l.startsWith('- `/set ')).length, settings.LINES.length);
  assert.ok(text.endsWith('\n<!-- engine-settings 6.192.0 -->'));
  assert.deepStrictEqual(versionOf(text), { major: 6, minor: 192, patch: 0 });
});

test('AC15.1: the shipped RULE_TEXTS print Rule 1 of "Clean accepts" with the rule text; a deputy entry prints Rule 1 of the deputy', () => {
  const plain = renderText({ slug: SLUG, version: '6.192.0' });
  assert.ok(plain.split('\n').includes('Rule 1 of "Clean accepts": ' + standInRule.RULE.text));
  assert.ok(plain.includes('/set clean-accepts on rule 1') && plain.includes('/set deputy on rule 1'));
  assert.ok(plain.split('\n').includes('Rule 1 of the deputy: ' + deputy.ruleText()));
  const withDeputy = renderText({ slug: SLUG, version: '6.192.0', rules: [{ standIn: 'deputy', number: 1, text: 'Answer a merge question.' }] });
  assert.ok(withDeputy.split('\n').includes('Rule 1 of the deputy: Answer a merge question.'));
  assert.ok(!plain.includes('(clean-accepts)'));
});

test('defaultWords gives each default in the words of a line, the same words a parsed line carries', () => {
  assert.deepStrictEqual(shapes.SETTING_NAMES.map(defaultWords), ['off', '20', 'off', '0.10', 'off', 'none', 'off']);
  assert.strictEqual(defaultWords('deputy-points'), parseSetLine('/set deputy points 0.10').text);
  assert.strictEqual(defaultWords('clean-accepts-limit'), parseSetLine('/set clean-accepts limit 20').text);
  assert.strictEqual(defaultWords('deputy'), parseSetLine('/set deputy off').text);
  assert.strictEqual(defaultWords('priority-first'), parseSetLine('/set priority-first off').text);
});

test('the body always lists every line; rule texts add paragraphs, and the newest entry of a stand-in names its number', () => {
  const rules = [{ standIn: 'deputy', number: 2, text: 'First rule.' }, { standIn: 'deputy', number: 3, text: 'Second rule.' }];
  const text = renderText({ slug: SLUG, version: '6.192.0', rules });
  assert.strictEqual(text.split('\n').filter((l) => l.startsWith('- `/set ')).length, settings.LINES.length);
  assert.ok(text.includes('/set deputy on rule 3') && !text.includes('/set deputy on rule 2'));
  assert.ok(text.includes('/set clean-accepts on rule {n}'));
  assert.ok(text.includes('First rule.') && text.includes('Second rule.'));
  assert.strictEqual(text.split('\n').filter((l) => l.startsWith('Rule ')).length, 2);
});

test('the module names the settings and the label', () => {
  assert.deepStrictEqual(settings.SETTING_NAMES, shapes.SETTING_NAMES);
  assert.strictEqual(settings.SETTINGS_LABEL, 'engine-settings');
  assert.strictEqual(settings.SETTINGS_TITLE, 'Engine settings');
  assert.deepStrictEqual(Object.keys(DEFAULTS), shapes.SETTING_NAMES);
});

// ---- the upkeep ----

const fs = require('node:fs');
const os = require('node:os');
const eventsModule = require(path.join(LIB, 'engine', 'events'));
const VERSION = '6.192.0';
const marker = (v) => `<!-- engine-settings ${v} -->`;
const replyMark = (issue, id, verdict) => `<!-- engine-settings-reply ${SLUG}#${issue} c${id}${verdict === 'edited' ? ' edited' : ''} -->`;
const bodyOf = (v) => renderText({ slug: SLUG, version: v });

// A fake repository kept in memory: its issues, their comments, each login's permission, and every write that reached it.
function repoWorld({ issues = [], comments = {}, permissions = { boss: 'admin' }, fail = {} } = {}) {
  const w = { issues: issues.map((i) => ({ title: 'Engine settings', body: bodyOf(VERSION), author: 'engine-bot', ...i })), comments, permissions, fail, writes: [], labels: [], nextComment: 1000 };
  const ok = (out) => ({ stdout: out, failure: null, status: null });
  const field = (a, k) => { const i = a.findIndex((x, j) => (a[j - 1] === '-f' || a[j - 1] === '-F') && x.startsWith(`${k}=`)); return i < 0 ? null : a[i].slice(k.length + 1); };
  w.api = (args, call) => {
    if (args[0] === 'graphql') {
      const nodes = w.issues.filter((i) => i.labels.includes('engine-settings')).map((i) => ({ number: i.number, title: i.title, labels: { nodes: i.labels.map((name) => ({ name })) } }));
      return ok(JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }));
    }
    const p = args.find((a) => a.startsWith('repos/')) || args[0];
    const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : 'GET';
    const perm = /collaborators\/([^/]+)\/permission$/.exec(p);
    if (perm) {
      const x = w.permissions[decodeURIComponent(perm[1])];
      return x ? ok(JSON.stringify({ permission: x })) : { stdout: null, failure: 'http', status: 403, error: 'HTTP 403' };
    }
    if (method !== 'GET') {
      w.writes.push(call);
      if (w.fail[call]) return { stdout: null, failure: 'http', status: w.fail[call], error: `HTTP ${w.fail[call]}` };
    }
    if (method === 'POST' && /\/labels$/.test(p)) {
      if (w.labels.includes(field(args, 'name'))) return { stdout: null, failure: 'http', status: 422, error: 'HTTP 422: {"errors":[{"code":"already_exists"}]}' };
      w.labels.push(field(args, 'name'));
      return ok('{}');
    }
    if (method === 'POST' && /\/issues$/.test(p)) {
      const number = 7000 + w.issues.length;
      w.issues.push({ number, title: field(args, 'title'), body: field(args, 'body'), labels: args.filter((a) => a.startsWith('labels[]=')).map((a) => a.slice(9)), author: 'engine-bot' });
      return ok(JSON.stringify({ number }));
    }
    const patch = method === 'PATCH' && /\/issues\/(\d+)$/.exec(p);
    if (patch) { w.issues.find((i) => i.number === Number(patch[1])).body = field(args, 'body'); return ok('{}'); }
    const comm = /\/issues\/(\d+)\/comments$/.exec(p);
    if (comm && method === 'POST') {
      const n = Number(comm[1]);
      const id = ++w.nextComment;
      (w.comments[n] = w.comments[n] || []).push({ id, login: 'engine-bot', type: 'User', body: field(args, 'body'), createdAt: T0, updatedAt: T0 });
      return ok(JSON.stringify({ id }));
    }
    if (comm) {
      if (w.fail.read) return { stdout: null, failure: 'http', status: 500, error: 'HTTP 500' };
      w.reads = (w.reads || 0) + 1;
      return ok((w.comments[Number(comm[1])] || []).map((x) => JSON.stringify({ id: x.id, user: { login: x.login, type: x.type }, body: x.body, created_at: x.createdAt, updated_at: x.updatedAt })).join('\n'));
    }
    throw new Error(`unexpected call ${JSON.stringify(args)}`);
  };
  w.engineMatcher = () => (login) => login === 'engine-bot';
  w.issue = (slug, n) => { const i = w.issues.find((x) => x.number === n); return { number: n, title: i.title, body: i.body, author: i.author, labels: i.labels }; };
  return w;
}
const setIssue = (number, extra = {}) => ({ number, labels: ['engine-settings'], ...extra });
const comment = (id, body, extra = {}) => ({ id, login: 'boss', type: 'User', body, createdAt: T0, updatedAt: T0, ...extra });

function setup(t, world, { version = VERSION } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const said = new Map();
  const lines = [];
  const say = (kind, text) => { if (said.get(kind) !== text) { said.set(kind, text); lines.push(text); } };
  const run = (over = {}) => settings.upkeep({ github: world, slug: SLUG, dir, now: () => new Date('2026-12-01T10:00:00Z'), account: 'primary', version, say, ...over });
  const decided = () => {
    let text = '';
    try { text = fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8'); } catch { /* none yet */ }
    return text.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === 'decided');
  };
  const takenFile = () => JSON.parse(fs.readFileSync(path.join(dir, 'settings-taken.json'), 'utf8'));
  return { dir, lines, run, decided, takenFile };
}

test('AC7.1: with no issue the label is created (a 422 already_exists counts), one issue is filed with the label and the rendered body', (t) => {
  for (const labelThere of [false, true]) {
    const w = repoWorld();
    if (labelThere) w.labels.push('engine-settings');
    const s = setup(t, w);
    const r = s.run();
    assert.strictEqual(r.failure, undefined);
    assert.strictEqual(r.opened, true);
    assert.deepStrictEqual(w.writes, ['create a label', 'file an issue']);
    assert.strictEqual(w.issues.length, 1);
    assert.strictEqual(w.issues[0].title, 'Engine settings');
    assert.deepStrictEqual(w.issues[0].labels, ['engine-settings']);
    assert.strictEqual(w.issues[0].body, bodyOf(VERSION));
    assert.ok(w.issues[0].body.endsWith(marker(VERSION)));
    assert.strictEqual(r.issue, w.issues[0].number);
  }
});

test('AC7.2: a second upkeep files nothing and writes nothing', (t) => {
  const w = repoWorld();
  const s = setup(t, w);
  s.run();
  const writes = w.writes.length;
  const r = s.run();
  assert.strictEqual(w.writes.length, writes);
  assert.strictEqual(r.opened, false);
  assert.strictEqual(w.issues.length, 1);
});

test('AC8.1 and AC8.2: two open issues with the label: the lower is used, nothing is filed or relabelled, one line names both and is said once', (t) => {
  const w = repoWorld({ issues: [setIssue(9), setIssue(4)], comments: { 4: [comment(1, '/set deputy off', { updatedAt: '2026-12-02T10:00:00Z' })] } });
  const s = setup(t, w);
  const r = s.run();
  assert.strictEqual(r.issue, 4);
  assert.deepStrictEqual(w.writes.filter((c) => c !== 'comment on an issue'), []);
  assert.strictEqual(w.issues.length, 2);
  s.run();
  assert.deepStrictEqual(s.lines, [`${SLUG}: the Engine settings issue is #4; #9 also carries engine-settings and is not read`]);
  w.issues.push(setIssue(12));
  s.run();
  assert.strictEqual(s.lines.length, 2, 'a changed text is said again');
  assert.ok(s.lines[1].endsWith('#9, #12 also carry engine-settings and are not read'), s.lines[1]);
});

test('AC23.1: an issue not opened by the engine says so, once, and is still the lowest one used', (t) => {
  const w = repoWorld({ issues: [setIssue(9, { author: 'someone' }), setIssue(12, { author: 'engine-bot' })] });
  const s = setup(t, w);
  const r = s.run();
  s.run();
  assert.strictEqual(r.issue, 9);
  assert.ok(s.lines.includes(`${SLUG}: the Engine settings issue #9 was not opened by the engine`), s.lines.join('|'));
  assert.strictEqual(s.lines.filter((l) => l.includes('was not opened')).length, 1);
});

test("AC9.2: an engine whose version is 'unknown' leaves the body, whatever it holds", (t) => {
  for (const body of ['no marker at all', bodyOf('1.0.0')]) {
    const w = repoWorld({ issues: [setIssue(7, { body })] });
    const r = setup(t, w, { version: 'unknown' }).run();
    assert.strictEqual(r.rewritten, false);
    assert.deepStrictEqual(w.writes, []);
    assert.strictEqual(w.issues[0].body, body);
  }
});

test('AC9.3: a body whose last line is no marker is rewritten', (t) => {
  const w = repoWorld({ issues: [setIssue(7, { body: 'hand written\n<!-- engine-settings 6.192.0 --> trailing' })] });
  const r = setup(t, w).run();
  assert.strictEqual(r.rewritten, true);
  assert.strictEqual(w.issues[0].body, bodyOf(VERSION));
});

test("AC9.4: a lower marker is rewritten through 'edit the body of an issue'", (t) => {
  const w = repoWorld({ issues: [setIssue(7, { body: bodyOf('6.100.0') })] });
  const r = setup(t, w).run();
  assert.strictEqual(r.rewritten, true);
  assert.deepStrictEqual(w.writes, ['edit the body of an issue']);
  assert.strictEqual(w.issues[0].body, bodyOf(VERSION));
});

test('AC9.5: an equal or higher marker leaves the body, a prerelease suffix ignored on both sides', (t) => {
  for (const [marked, running] of [['6.192.0', '6.192.0'], ['6.193.0', '6.192.0'], ['6.192.0-rc.1', '6.192.0'], ['6.192.0', '6.192.0-rc.2'], ['7.0.0-beta.1', '6.999.9'], ['6.192.10', '6.192.9']]) {
    const body = bodyOf(marked);
    const w = repoWorld({ issues: [setIssue(7, { body })] });
    const r = setup(t, w, { version: running }).run();
    assert.strictEqual(r.rewritten, false, `${marked} vs ${running}`);
    assert.strictEqual(w.issues[0].body, body);
    assert.deepStrictEqual(w.writes, []);
  }
});

const GOOD_ISSUE = (comments) => repoWorld({ issues: [setIssue(7)], comments: { 7: comments }, permissions: { boss: 'admin', writer: 'write' } });
const repliesOf = (w) => (w.comments[7] || []).filter((x) => x.login === 'engine-bot');

test('#6956 AC1.1 AC1.2 AC1.3: drafts rule {n} sets the level; its broken forms name the form; on, off and points parse as today', () => {
  assert.deepStrictEqual(parseSetLine('/set deputy drafts rule 1'), { kind: 'set', setting: 'deputy', value: { on: false, rule: 1, level: 'drafts' }, text: 'drafts rule 1' });
  for (const body of ['/set deputy drafts', '/set deputy drafts rule', '/set deputy drafts rule 0', '/set deputy drafts rule 1 now']) {
    const r = parseSetLine(body);
    assert.strictEqual(r.kind, 'unusable', body);
    assert.ok(r.why.includes('drafts rule {n}'), r.why);
  }
  assert.deepStrictEqual(parseSetLine('/set deputy on rule 1'), { kind: 'set', setting: 'deputy', value: { on: true, rule: 1, level: 'answers' }, text: 'on rule 1' });
  assert.deepStrictEqual(parseSetLine('/set deputy off'), { kind: 'set', setting: 'deputy', value: { on: false, rule: null, level: 'off' }, text: 'off' });
  assert.deepStrictEqual(parseSetLine('/set deputy points 0.10'), { kind: 'set', setting: 'deputy-points', value: 0.1, text: '0.10' });
  assert.deepStrictEqual(parseSetLine('/set clean-accepts on rule 1').value, { on: true, rule: 1 }, 'Clean accepts has no level');
  assert.strictEqual(parseSetLine('/set clean-accepts drafts rule 1').kind, 'unusable');
  const levels = [DEFAULTS.deputy, { on: true, rule: 1 }, { on: false, rule: 1, level: 'drafts' }, { on: true, rule: 1, level: 'answers' }, undefined].map(settings.deputyLevel);
  assert.deepStrictEqual(levels, ['off', 'answers', 'drafts', 'answers', 'off']);
});

test('#6956 AC2.1 AC2.2: the set event carries drafts rule 1; a repository on rule 1 reads answers and publishes nothing new', (t) => {
  const w = GOOD_ISSUE([comment(21, '/set deputy drafts rule 1')]);
  const s = setup(t, w);
  s.run();
  assert.deepStrictEqual(s.decided().map((e) => [e.setting, e.value]), [['deputy', 'drafts rule 1']]);
  const on = GOOD_ISSUE([comment(22, '/set deputy on rule 1')]);
  const u = setup(t, on);
  assert.strictEqual(u.run().published, 1);
  assert.strictEqual(readSettings(on, SLUG).values.deputy.level, 'answers');
  assert.strictEqual(u.run().published, 0, 'a second upkeep, as after the upgrade, publishes nothing');
  // the state an older engine left over the same line: its taken file, written from a value with no level
  const old = GOOD_ISSUE([comment(22, '/set deputy on rule 1')]);
  const left = setup(t, old);
  fs.writeFileSync(path.join(left.dir, 'settings-taken.json'), JSON.stringify({ v: 1, repos: { [SLUG]: { issue: 7, taken: { deputy: { comment: 22, voided: false, n: 1 } }, pending: [] } } }));
  assert.strictEqual(left.run().published, 0, 'the first upkeep of the new code over that state publishes nothing');
  assert.deepStrictEqual(left.decided(), []);
});

test('#6956 AC3.1 AC3.2: a drafts line from a commenter who is not an admin changes nothing and is replied to once', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy on rule 1'), comment(2, '/set deputy drafts rule 1', { login: 'writer' })]);
  assert.deepStrictEqual(readSettings(w, SLUG).values.deputy, { on: true, rule: 1, level: 'answers' });
  const s = setup(t, w);
  assert.strictEqual(s.run().replied, 1);
  assert.strictEqual(s.run().replied, 0);
  const replies = repliesOf(w);
  assert.strictEqual(replies.length, 1);
  assert.ok(replies[0].body.startsWith('Only an admin of this repository can change a setting, so this line changed nothing.'), replies[0].body);
});

test('#6956 AC19.1: the settings text lists the drafts line, its older-engine sentence, the on line as today and the points line', () => {
  const lines = renderText({ slug: SLUG, version: '6.195.0' }).split('\n');
  const at = lines.indexOf('- `/set deputy drafts rule 1`: the engine writes its answer into the question; you send it');
  assert.ok(at > 0, lines.join('\n'));
  assert.strictEqual(lines[at + 1], '  To move from answers to drafts while an older engine still runs here, post /set deputy off first.');
  assert.ok(lines.includes('- `/set deputy on rule 1`: the engine answers a question for you, by rule 1'));
  assert.ok(lines.includes('- `/set deputy points {x}`: at most {x} points of drafts and answers a day for each machine (0 to 10, three decimals)'));
});

test('AC10.1 and AC10.4: one reply per untaken /set comment, each ending in its marker, the three texts as the contract says', (t) => {
  const w = GOOD_ISSUE([
    comment(1, '/set deputy on rule 0'),
    comment(2, '/set deputy off', { login: 'writer' }),
    comment(3, '/set priority-first on', { updatedAt: '2026-12-02T10:00:00Z' }),
    comment(4, '/set deputy off'),
    comment(5, 'just talking'),
  ]);
  const r = setup(t, w).run();
  assert.strictEqual(r.replied, 3);
  const replies = repliesOf(w);
  assert.deepStrictEqual(replies.map((x) => x.body.split('\n').pop()), [replyMark(7, 1), replyMark(7, 2), replyMark(7, 3, 'edited')]);
  assert.ok(replies[0].body.includes('the rule is a whole number from 1 to 999') && replies[0].body.includes('/set priority-first off'), replies[0].body);
  for (const line of ['/set clean-accepts on rule {n}', '/set clean-accepts off', '/set clean-accepts limit {n}', '/set deputy on rule {n}', '/set deputy drafts rule {n}', '/set deputy off', '/set deputy points {x}', '/set priority-first on', '/set priority-first off', '/set count-mark here']) {
    assert.ok(replies[0].body.includes(line), line);
  }
  assert.ok(replies[1].body.includes('Only an admin of this repository can change a setting'), replies[1].body);
  assert.ok(replies[2].body.includes('priority-first') && replies[2].body.includes('back to its default until a new comment'), replies[2].body);
  for (const x of replies) assert.ok(!x.body.includes('@'));
});

test('AC10.2: the comments are read again for the marker just before each post', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy on rule 0')]);
  const s = setup(t, w);
  // a sibling machine posts the same reply between this upkeep's judging read and the re-read just before the post
  const read = w.api;
  let readCount = 0;
  w.api = (args, call) => {
    if (call === 'read the comments of an issue') { readCount += 1; if (readCount === 2) w.comments[7].push({ id: 500, login: 'engine-bot', type: 'User', body: `x\n\n${replyMark(7, 1)}`, createdAt: T0, updatedAt: T0 }); }
    return read(args, call);
  };
  const r = s.run();
  assert.strictEqual(readCount, 2, 'one read for the judging, one just before the post');
  assert.strictEqual(r.replied, 0);
  assert.strictEqual(w.writes.filter((c) => c === 'comment on an issue').length, 0);
});

test('AC10.3: a second upkeep over the same comments posts no reply', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set nonsense'), comment(2, '/set deputy off', { login: 'writer' })]);
  const s = setup(t, w);
  assert.strictEqual(s.run().replied, 2);
  assert.strictEqual(s.run().replied, 0);
  assert.strictEqual(repliesOf(w).length, 2);
});

test("AC24.4: an engine whose version is 'unknown' replies to no line it cannot parse and leaves the body alone", (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy on rule 0'), comment(2, '/set deputy off', { login: 'writer' })]);
  w.issues[0].body = 'older text';
  const r = setup(t, w, { version: 'unknown' }).run();
  assert.strictEqual(w.issues[0].body, 'older text');
  assert.strictEqual(r.rewritten, false);
  assert.deepStrictEqual(repliesOf(w).map((x) => x.body.split('\n').pop()), [replyMark(7, 2)], 'only the non-admin line is replied to');
});

test('AC24.1 and AC24.2: a newer marker gets no reply to an unparseable line and changes nothing; the same or an older marker replies as in AC10', (t) => {
  const newer = GOOD_ISSUE([comment(1, '/set deputy on rule 0')]);
  newer.issues[0].body = bodyOf('6.300.0');
  const r = setup(t, newer).run();
  assert.strictEqual(r.replied, 0);
  assert.strictEqual(r.rewritten, false);
  assert.deepStrictEqual(newer.writes, []);
  for (const v of [VERSION, '6.100.0']) {
    const w = GOOD_ISSUE([comment(1, '/set deputy on rule 0')]);
    w.issues[0].body = bodyOf(v);
    assert.strictEqual(setup(t, w).run().replied, 1, v);
  }
});

test('AC11.1 and AC11.2: one decided event per setting newly in force, the line\'s words as the value, none on a second upkeep', (t) => {
  const w = GOOD_ISSUE([
    comment(11, '/set clean-accepts on rule 1'), comment(12, '/set clean-accepts limit 20'), comment(13, '/set deputy off'),
    comment(14, '/set deputy points 0.10'), comment(15, '/set priority-first on'), comment(16, '/set deputy points 0.50'),
  ]);
  const s = setup(t, w);
  const r = s.run();
  assert.strictEqual(r.published, 5);
  const got = s.decided();
  assert.deepStrictEqual(got.map((e) => [e.setting, e.value, e.settingsComment]).sort(), [
    ['clean-accepts', 'on rule 1', 11], ['clean-accepts-limit', '20', 12], ['deputy', 'off', 13], ['deputy-points', '0.50', 16], ['priority-first', 'on', 15],
  ]);
  for (const e of got) {
    assert.strictEqual(e.repo, SLUG); assert.strictEqual(e.item, null); assert.strictEqual(e.decision, 'set'); assert.strictEqual(e.by, 'maintainer'); assert.strictEqual(e.settingsIssue, 7);
    assert.strictEqual(shapes.validateEvent(e).ok, true, JSON.stringify(shapes.validateEvent(e)));
  }
  s.run();
  assert.strictEqual(s.decided().length, 5);
  w.comments[7].push(comment(17, '/set deputy points 0.25'));
  s.run();
  assert.deepStrictEqual(s.decided().slice(5).map((e) => [e.setting, e.value, e.settingsComment]), [['deputy-points', '0.25', 17]]);
  assert.deepStrictEqual(s.takenFile().repos[SLUG].pending, []);
});

test('AC11.5: a published line that is then edited writes one event with the default in its words, voided; the pass after writes none', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy points 3'), comment(2, '/set clean-accepts on rule 2')]);
  const s = setup(t, w);
  s.run();
  assert.strictEqual(s.decided().length, 2);
  w.comments[7][0].updatedAt = '2026-12-02T10:00:00Z';
  s.run();
  const got = s.decided();
  assert.strictEqual(got.length, 3);
  assert.deepStrictEqual([got[2].setting, got[2].value, got[2].settingsComment], ['deputy-points', '0.10', 1]);
  s.run();
  assert.strictEqual(s.decided().length, 3);
});

const MARK_AT = '2026-12-10T09:00:00Z';
const strip = ({ v, key, at, order, account, ...rest }) => rest;

test('AC2.1-2.3: an admin\'s count-mark line publishes one event carrying the comment\'s time, none on a second upkeep, a newer mark a second', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set count-mark here', { createdAt: MARK_AT, updatedAt: MARK_AT })]);
  const s = setup(t, w);
  assert.strictEqual(s.run().published, 1);
  assert.deepStrictEqual(s.decided().map(strip), [{ kind: 'decided', repo: SLUG, item: null, decision: 'set', by: 'maintainer', setting: 'count-mark', value: 'here', markedAt: MARK_AT, settingsIssue: 7, settingsComment: 1 }]);
  assert.strictEqual(s.run().published, 0);
  const later = '2026-12-11T08:00:00Z';
  w.comments[7].push(comment(2, '/set count-mark here', { createdAt: later, updatedAt: later }));
  assert.strictEqual(s.run().published, 1);
  const got = s.decided();
  assert.strictEqual(got.length, 2);
  assert.strictEqual(got[1].markedAt, later);
  assert.deepStrictEqual(readSettings(w, SLUG).values['count-mark'], { at: later });
  for (const e of got) assert.strictEqual(shapes.validateEvent(e).ok, true);
});

test('AC3: a count-mark line from a commenter who is not an admin changes nothing and is answered once', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set count-mark here', { login: 'writer', createdAt: MARK_AT, updatedAt: MARK_AT })]);
  const s = setup(t, w);
  s.run();
  assert.deepStrictEqual(s.decided(), []);
  assert.deepStrictEqual(readSettings(w, SLUG).values['count-mark'], { at: null });
  assert.strictEqual(repliesOf(w).length, 1);
  assert.ok(repliesOf(w)[0].body.startsWith('Only an admin of this repository can change a setting'));
});

test('plan review: a count-mark comment with a null createdAt (answers.edited fails closed on it) publishes one event without markedAt, never throws, and publishes nothing again', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set count-mark here', { createdAt: null, updatedAt: null })]);
  const s = setup(t, w);
  assert.strictEqual(s.run().published, 1);
  const [e] = s.decided();
  assert.strictEqual(e.value, 'none');
  assert.ok(!('markedAt' in e));
  assert.strictEqual(shapes.validateEvent(e).ok, true);
  assert.strictEqual(s.run().published, 0);
});

test('an unedited count-mark comment whose createdAt is not an ISO time publishes value here without markedAt, and never throws', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set count-mark here', { createdAt: 'yesterday', updatedAt: 'yesterday' })]);
  const s = setup(t, w);
  assert.strictEqual(s.run().published, 1);
  const [e] = s.decided();
  assert.strictEqual(e.value, 'here');
  assert.ok(!('markedAt' in e));
  assert.strictEqual(shapes.validateEvent(e).ok, true);
});

test('AC4.1: an edited count-mark line voids the mark: none in force, an event with value none and no markedAt, one reply', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set count-mark here', { createdAt: MARK_AT, updatedAt: '2026-12-10T10:00:00Z' })]);
  const s = setup(t, w);
  assert.deepStrictEqual(readSettings(w, SLUG).values['count-mark'], { at: null });
  s.run();
  const [e] = s.decided();
  assert.strictEqual(e.value, 'none');
  assert.ok(!('markedAt' in e));
  assert.strictEqual(repliesOf(w).length, 1);
  assert.ok(repliesOf(w)[0].body.includes('This line was edited, so the setting it named (count-mark) is back to its default'));
});

test('AC11.3: a kill after the pending write and before the append, then a repeat, appends once', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy off')]);
  const s = setup(t, w);
  const real = eventsModule.appendEvent;
  eventsModule.appendEvent = () => { eventsModule.appendEvent = real; throw new Error('killed'); };
  t.after(() => { eventsModule.appendEvent = real; });
  assert.throws(() => s.run(), /killed/);
  assert.strictEqual(s.takenFile().repos[SLUG].pending.length, 1, 'the pending entry is on disk before the append');
  assert.strictEqual(s.decided().length, 0);
  s.run();
  s.run();
  assert.strictEqual(s.decided().length, 1);
  assert.deepStrictEqual(s.takenFile().repos[SLUG].pending, []);
});

test('AC11.3: a kill after the append and before the pending is cleared repeats nothing either', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy off')]);
  const s = setup(t, w);
  s.run();
  const file = path.join(s.dir, 'settings-taken.json');
  const done = JSON.parse(fs.readFileSync(file, 'utf8'));
  const event = s.decided()[0];
  const { key, at, account, order, v, ...bare } = event;
  done.repos[SLUG] = { issue: 7, taken: {}, pending: [{ key, event: bare }] };
  fs.writeFileSync(file, JSON.stringify(done));
  const again = s.run();
  assert.strictEqual(s.decided().length, 1);
  assert.strictEqual(again.published, 0, 'a duplicate the log already holds is not counted');
});

test('AC11.4: a changed issue number appends the old issue\'s pending events first, then starts taken empty', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy off')]);
  const s = setup(t, w);
  s.run();
  const file = path.join(s.dir, 'settings-taken.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.repos[SLUG].pending = [{ key: 'aaaaaaaaaaaaaaaa', event: { kind: 'decided', repo: SLUG, item: null, decision: 'set', by: 'maintainer', setting: 'priority-first', value: 'on', settingsIssue: 7, settingsComment: 99 } }];
  fs.writeFileSync(file, JSON.stringify(state));
  w.issues = [setIssue(3, { body: bodyOf(VERSION) })]; // the old issue is gone; the new one carries the same line under a new comment id
  w.comments = { 3: [comment(40, '/set deputy off')] };
  s.run();
  const got = s.decided();
  assert.deepStrictEqual(got.map((e) => [e.setting, e.settingsIssue, e.settingsComment]), [['deputy', 7, 1], ['priority-first', 7, 99], ['deputy', 3, 40]]);
  assert.strictEqual(s.takenFile().repos[SLUG].issue, 3);
});

test('AC22.1: a refused label creation, filing, body edit or reply returns at that write with nothing after it', (t) => {
  for (const call of ['create a label', 'file an issue']) {
    const w = repoWorld({ fail: { [call]: 403 } });
    const r = setup(t, w).run();
    assert.strictEqual(r.failure.write, call);
    assert.ok(r.failure.detail.length > 0);
    assert.deepStrictEqual(w.writes, call === 'create a label' ? ['create a label'] : ['create a label', 'file an issue']);
    assert.strictEqual(w.issues.length, 0);
  }
  const edit = repoWorld({ issues: [setIssue(7, { body: 'old' })], comments: { 7: [comment(1, '/set deputy off'), comment(2, '/set nonsense')] }, fail: { 'edit the body of an issue': 500 } });
  const e = setup(t, edit);
  const re = e.run();
  assert.strictEqual(re.failure.write, 'edit the body of an issue');
  assert.deepStrictEqual(edit.writes, ['edit the body of an issue']);
  assert.strictEqual(e.decided().length, 0);
  const reply = repoWorld({ issues: [setIssue(7)], comments: { 7: [comment(1, '/set nonsense'), comment(2, '/set deputy off')] }, fail: { 'comment on an issue': 403 } });
  const p = setup(t, reply);
  const rr = p.run();
  assert.strictEqual(rr.failure.write, 'comment on an issue');
  assert.deepStrictEqual(reply.writes, ['comment on an issue'], 'the second reply is not attempted');
  assert.strictEqual(p.decided().length, 0, 'no event after a refused reply');
});

test('AC22.1: a failed read of the comments stops the upkeep with nothing written', (t) => {
  const w = repoWorld({ issues: [setIssue(7)], comments: { 7: [comment(1, '/set deputy off')] }, fail: { read: true } });
  const s = setup(t, w);
  const r = s.run();
  assert.ok(r.failure && r.failure.detail.length > 0);
  assert.deepStrictEqual(w.writes, []);
  assert.strictEqual(s.decided().length, 0);
});

test('a commenter whose permission cannot be read stops the upkeep with nothing written', (t) => {
  const w = repoWorld({ issues: [setIssue(7)], comments: { 7: [comment(1, '/set deputy off', { login: 'nobody' })] } });
  const s = setup(t, w);
  const r = s.run();
  assert.ok(r.failure);
  assert.deepStrictEqual(w.writes, []);
});

test('a handed read whose commenter permission cannot be read stops the upkeep exactly as without it: no reply, no publish', (t) => {
  const make = () => repoWorld({ issues: [setIssue(7)], comments: { 7: [comment(1, '/set deputy off', { login: 'nobody' })] } });
  const handed = make();
  const read = readSettings(handed, SLUG, { numbers: [7] });
  assert.strictEqual(read.ok, false);
  const s = setup(t, handed);
  const r = s.run({ numbers: [7], read });
  assert.deepStrictEqual(r.failure && r.failure.write, 'read a permission');
  assert.deepStrictEqual([handed.writes, s.decided().length, repliesOf(handed).length], [[], 0, 0]);
  const plain = make();
  const p = setup(t, plain).run({ numbers: [7] });
  assert.deepStrictEqual(p.failure, r.failure, 'the same failure without a handed read');
});

test('a handed read of another issue than the one the upkeep uses is not used: the upkeep reads the comments itself', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy off')]);
  const reads = [];
  const api = w.api;
  w.api = (args, call) => { if (/\/issues\/\d+\/comments$/.test(args[0]) && !args.includes('--method')) reads.push(args[0]); return api(args, call); };
  const s = setup(t, w);
  const r = s.run({ numbers: [7], read: { ok: true, issue: 99, judged: [] } });
  assert.strictEqual(r.failure, undefined);
  assert.ok(reads.length >= 1, 'it read the comments of #7 itself');
  assert.strictEqual(s.decided().length, 1, 'and published the line it found there');
});

test('M5: a change back to an earlier in-force line is published again: A, then B, then B deleted, makes three events', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy points 1')]);
  const s = setup(t, w);
  s.run();
  w.comments[7].push(comment(2, '/set deputy points 2'));
  s.run();
  w.comments[7].pop(); // B deleted: A is in force again
  const r = s.run();
  assert.strictEqual(r.published, 1);
  assert.deepStrictEqual(s.decided().map((e) => [e.value, e.settingsComment]), [['1', 1], ['2', 2], ['1', 1]]);
  assert.strictEqual(s.takenFile().repos[SLUG].taken['deputy-points'].n, 3);
  s.run();
  assert.strictEqual(s.decided().length, 3);
});

test('M5: a kill after the pending write of a change back, then a repeat, still appends it once', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy points 1')]);
  const s = setup(t, w);
  s.run();
  w.comments[7].push(comment(2, '/set deputy points 2'));
  s.run();
  w.comments[7].pop();
  const real = eventsModule.appendEvent;
  eventsModule.appendEvent = () => { eventsModule.appendEvent = real; throw new Error('killed'); };
  t.after(() => { eventsModule.appendEvent = real; });
  assert.throws(() => s.run(), /killed/);
  s.run();
  s.run();
  assert.strictEqual(s.decided().length, 3);
});

test('AC10.4 and AC21: an edited line that is not the one in force for its setting says a newer line stays in force; the one in force says the default', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy on rule 1', { updatedAt: '2026-12-02T10:00:00Z' }), comment(2, '/set deputy on rule 2')]);
  assert.strictEqual(setup(t, w).run().replied, 1);
  const [stale] = repliesOf(w);
  assert.ok(stale.body.includes('no longer counts') && stale.body.includes('newer line for deputy stays in force'), stale.body);
  assert.ok(!stale.body.includes('back to its default'), stale.body);
  const v = GOOD_ISSUE([comment(1, '/set deputy on rule 1'), comment(2, '/set deputy on rule 2', { updatedAt: '2026-12-02T10:00:00Z' })]);
  setup(t, v).run();
  assert.ok(repliesOf(v)[0].body.includes('back to its default until a new comment'), repliesOf(v)[0].body);
});

test('AC10: a line answered as unusable and then edited into a valid line gets the edited reply too', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy on rule 1'), comment(2, '/set deputy on rule 0')]);
  const s = setup(t, w);
  assert.strictEqual(s.run().replied, 1);
  assert.ok(repliesOf(w)[0].body.includes('could not read this line'), repliesOf(w)[0].body);
  Object.assign(w.comments[7][1], { body: '/set deputy on rule 2', updatedAt: '2026-12-02T10:00:00Z' });
  assert.strictEqual(s.run().replied, 1);
  const last = repliesOf(w).pop();
  assert.ok(last.body.includes('back to its default until a new comment'), last.body);
  assert.strictEqual(s.run().replied, 0, 'a third upkeep posts nothing more');
});

test('a comment from someone else that carries the reply marker does not suppress the engine\'s reply', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set nonsense'), comment(2, `hello\n\n${replyMark(7, 1)}`, { login: 'boss' })]);
  const r = setup(t, w).run();
  assert.strictEqual(r.replied, 1);
  assert.strictEqual(repliesOf(w).length, 1);
});

test('crash recovery records what the recovered pending events took, so a later upkeep that stopped early does not publish them again', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set deputy off')]);
  const s = setup(t, w);
  const real = eventsModule.appendEvent;
  eventsModule.appendEvent = () => { eventsModule.appendEvent = real; throw new Error('killed'); };
  t.after(() => { eventsModule.appendEvent = real; });
  assert.throws(() => s.run(), /killed/);
  w.fail.read = true; // the next upkeep recovers the pending event, then stops before its publish step
  assert.ok(s.run().failure);
  const state = s.takenFile().repos[SLUG];
  assert.deepStrictEqual(state.pending, []);
  assert.deepStrictEqual(state.taken.deputy, { comment: 1, voided: false, n: 1 });
  w.fail.read = false;
  s.run();
  assert.strictEqual(s.decided().length, 1);
});

// ---- Branches up to date (#6957) ----

const BRANCH_LINES = [
  ['AC1.1: on rule 1 sets branches-up-to-date', '/set branches-up-to-date on rule 1', { on: true, rule: 1 }, 'on rule 1'],
  ['AC1.2: off sets it off', '/set branches-up-to-date off', { on: false, rule: null }, 'off'],
];
for (const [name, line, value, text] of BRANCH_LINES) {
  test(name, () => assert.deepStrictEqual(parseSetLine(line), { kind: 'set', setting: 'branches-up-to-date', value, text }));
}

test("AC1.3: the stand-ins' reasons refuse on, on rule, on rule 0, on rule 1 now and sometimes", () => {
  const why = (body) => { const p = parseSetLine(body); assert.strictEqual(p.kind, 'unusable', body); return p.why; };
  assert.strictEqual(why('/set branches-up-to-date on'), 'on needs a rule: on rule {n}');
  assert.strictEqual(why('/set branches-up-to-date on rule'), 'on rule needs a rule number from 1 to 999');
  assert.strictEqual(why('/set branches-up-to-date on rule 0'), 'the rule is a whole number from 1 to 999');
  assert.strictEqual(why('/set branches-up-to-date on rule 1 now'), 'nothing may follow the rule number');
  assert.strictEqual(why('/set branches-up-to-date sometimes'), 'branches-up-to-date takes on rule {n} or off');
  assert.strictEqual(why('/set nonsense on'), 'the setting name is not one the engine knows');
});

test("AC1.4: the default is off and its set events are the stand-ins' shape", (t) => {
  assert.deepStrictEqual(DEFAULTS['branches-up-to-date'], { on: false, rule: null });
  for (const [line, value] of [['/set branches-up-to-date on rule 1', 'on rule 1'], ['/set branches-up-to-date off', 'off']]) {
    const w = GOOD_ISSUE([comment(1, line)]);
    const s = setup(t, w);
    s.run();
    const got = s.decided().filter((e) => e.setting === 'branches-up-to-date');
    assert.strictEqual(got.length, 1, line);
    assert.strictEqual(got[0].value, value);
    assert.strictEqual(shapes.validateEvent(got[0]).ok, true, JSON.stringify(shapes.validateEvent(got[0])));
  }
});

test("AC2.1 AC2.2: a non-admin's line changes nothing and draws one reply", (t) => {
  const w = GOOD_ISSUE([comment(1, '/set branches-up-to-date on rule 1', { login: 'writer' })]);
  const s = setup(t, w);
  s.run();
  s.run();
  assert.deepStrictEqual(readSettings(w, SLUG).values['branches-up-to-date'], { on: false, rule: null });
  const replies = repliesOf(w);
  assert.strictEqual(replies.length, 1);
  assert.ok(replies[0].body.includes('Only an admin of this repository can change a setting'));
  assert.ok(replies[0].body.endsWith(replyMark(7, 1, 'not-admin')));
});

// A run state as settingsNotice and branchesSetting read it.
function runState(t, w) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-branches-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const said = [];
  return { github: w, slug: SLUG, dir, say: (x) => said.push(x), scrub: (x) => x, said };
}

test('AC3.1: on rule 2 leaves the setting off', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set branches-up-to-date on rule 2')]);
  assert.deepStrictEqual(settings.branchesSetting(runState(t, w)), { on: false });
});

test('AC3.2: one notice, found by its marker on later passes', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set branches-up-to-date on rule 2')]);
  const s = runState(t, w);
  settings.branchesSetting(s);
  settings.branchesSetting(s);
  const notices = repliesOf(w);
  assert.strictEqual(notices.length, 1);
  const lines = notices[0].body.split('\n');
  assert.strictEqual(lines[0], '"Branches up to date" is off in widgets: you handed over rule 2; this engine runs rule 1.');
  assert.strictEqual(lines.at(-1), '<!-- engine-notice branches-up-to-date rule 2 to 1 -->');
});

test('branchesSetting is on for rule 1 and off for off', (t) => {
  assert.deepStrictEqual(settings.branchesSetting(runState(t, GOOD_ISSUE([comment(1, '/set branches-up-to-date on rule 1')]))), { on: true });
  assert.deepStrictEqual(settings.branchesSetting(runState(t, GOOD_ISSUE([comment(1, '/set branches-up-to-date off')]))), { on: false });
});

test('a settings issue that cannot be read counts as off and is said once, scrubbed', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set branches-up-to-date on rule 1')]);
  w.fail.read = 500;
  const s = runState(t, w);
  s.scrub = (x) => `scrubbed: ${x}`;
  assert.deepStrictEqual(settings.branchesSetting(s), { on: false });
  assert.strictEqual(s.said.length, 1, JSON.stringify(s.said));
  assert.match(s.said[0], /^scrubbed: the branches-up-to-date setting could not be read: \S/);
});

test('AC14.1: the text lists the two lines, the default and the rule paragraph', () => {
  const lines = renderText({ slug: SLUG, version: '6.192.0' }).split('\n');
  assert.ok(lines.includes("- `/set branches-up-to-date on rule 1`: the engine brings an item's branch up to date with main before a worker's visit, by rule 1"));
  assert.ok(lines.includes('- `/set branches-up-to-date off`: the engine leaves every branch as it is'));
  assert.ok(lines.some((l) => l.startsWith('Defaults, when no line counts:') && l.includes('branches-up-to-date off')));
  assert.ok(lines.includes('Rule 1 of "Branches up to date": before a worker\'s visit, the engine brings the item\'s branch up to date with main when it is behind and does not conflict. It adds no visit. A branch that conflicts is left as it is, and its next question says so.'));
});

test('branchesSetting: a read that throws a plain Error counts as off and is said once', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set branches-up-to-date on rule 1')]);
  w.api = () => { throw new Error('boom'); };
  const s = runState(t, w);
  assert.deepStrictEqual(settings.branchesSetting(s), { on: false });
  assert.deepStrictEqual(s.said, ['the branches-up-to-date setting could not be read: boom']);
});

test('branchesSetting: a notice that throws leaves the setting off and is said', (t) => {
  const w = GOOD_ISSUE([comment(1, '/set branches-up-to-date on rule 2')]);
  const s = runState(t, w);
  s.scrub = (x) => { if (x.includes('engine-notice')) throw new Error('scrub failed'); return x; };
  assert.deepStrictEqual(settings.branchesSetting(s), { on: false });
  assert.deepStrictEqual(s.said, ['the notice on the settings issue could not be made: scrub failed']);
});
