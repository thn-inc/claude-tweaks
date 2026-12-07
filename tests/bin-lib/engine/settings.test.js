'use strict';
// The Engine settings issue's grammar, defaults, reader and text (#6811).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const settings = require(path.join(LIB, 'engine', 'settings'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));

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
  ['/set deputy on rule 1', 'deputy', { on: true, rule: 1 }, 'on rule 1'],
  ['/set deputy off', 'deputy', { on: false, rule: null }, 'off'],
  ['/set deputy points 0.10', 'deputy-points', 0.1, '0.10'],
  ['/set priority-first on', 'priority-first', true, 'on'],
  ['/set priority-first off', 'priority-first', false, 'off'],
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

// ---- reading ----

test('AC3.1: no settings issue gives exactly the defaults', () => {
  const w = world({ issues: [] }); // the query filters on the label, so a repository with none answers an empty list
  const r = readSettings(w, SLUG);
  assert.deepStrictEqual(r, { ok: true, issue: null, values: DEFAULTS, from: Object.fromEntries(shapes.SETTING_NAMES.map((n) => [n, null])) });
  assert.deepStrictEqual(DEFAULTS, {
    'clean-accepts': { on: false, rule: null }, 'clean-accepts-limit': 20, deputy: { on: false, rule: null }, 'deputy-points': 0.1, 'priority-first': false,
  });
  assert.ok(Object.isFrozen(DEFAULTS));
});

test('AC3.2: an issue with no /set comments gives the defaults', () => {
  const r = readSettings(world({ comments: [c(1, 'hello'), c(2, 'second thoughts')] }), SLUG);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.issue, 7);
  assert.deepStrictEqual(r.values, DEFAULTS);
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
  assert.deepStrictEqual(r.from, { 'clean-accepts': 1, 'clean-accepts-limit': null, deputy: null, 'deputy-points': 2, 'priority-first': null });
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
  assert.strictEqual(readSettings(w, SLUG).values['priority-first'], true);
  assert.strictEqual(readSettings(w, SLUG).from['priority-first'], 5); // ordering comes from pulls.comments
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
  assert.deepStrictEqual(r.values.deputy, { on: false, rule: null });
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
  assert.deepStrictEqual(r.values.deputy, { on: true, rule: 2 });
  assert.strictEqual(r.from.deputy, 1);
});

test('AC21.3: a newer unedited admin line is in force again after a voiding edit', () => {
  const r = readSettings(world({ comments: [c(1, '/set deputy on rule 1'), c(2, '/set deputy off', { edited: true }), c(3, '/set deputy on rule 2')] }), SLUG);
  assert.deepStrictEqual(r.values.deputy, { on: true, rule: 2 });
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

test('AC7.3: renderText ends in the marker, lists the eight lines, adds one paragraph per rule text and shows its number', () => {
  const plain = renderText({ slug: SLUG, version: '6.192.0' });
  assert.ok(plain.endsWith('\n<!-- engine-settings 6.192.0 -->'));
  assert.ok(plain.split('\n')[0].includes(SLUG) && plain.split('\n')[0].includes('6.192.0'));
  const lineCount = plain.split('\n').filter((l) => l.startsWith('- `/set ')).length;
  assert.strictEqual(lineCount, 8);
  assert.deepStrictEqual(settings.RULE_TEXTS, []);
  assert.strictEqual(renderText({ slug: SLUG, version: '6.192.0', rules: [] }), plain);
  const rules = [{ standIn: 'clean-accepts', number: 4, text: 'Accept an item whose checks are green.' }, { standIn: 'deputy', number: 2, text: 'Answer a merge question.' }];
  const text = renderText({ slug: SLUG, version: '6.192.0', rules });
  assert.ok(text.includes('/set clean-accepts on rule 4'));
  assert.ok(text.includes('/set deputy on rule 2'));
  assert.ok(!text.includes('/set clean-accepts on rule {n}'));
  assert.ok(text.includes('Accept an item whose checks are green.') && text.includes('Answer a merge question.'));
  assert.strictEqual(text.split('\n').filter((l) => l.startsWith('- `/set ')).length, 8);
  assert.ok(text.endsWith('\n<!-- engine-settings 6.192.0 -->'));
  assert.deepStrictEqual(versionOf(text), { major: 6, minor: 192, patch: 0 });
});

test('defaultWords gives each default in the words of a line, the same words a parsed line carries', () => {
  assert.deepStrictEqual(shapes.SETTING_NAMES.map(defaultWords), ['off', '20', 'off', '0.10', 'off']);
  assert.strictEqual(defaultWords('deputy-points'), parseSetLine('/set deputy points 0.10').text);
  assert.strictEqual(defaultWords('clean-accepts-limit'), parseSetLine('/set clean-accepts limit 20').text);
  assert.strictEqual(defaultWords('deputy'), parseSetLine('/set deputy off').text);
  assert.strictEqual(defaultWords('priority-first'), parseSetLine('/set priority-first off').text);
});

test('the body always lists the eight lines; rule texts add paragraphs, and the newest entry of a stand-in names its number', () => {
  const rules = [{ standIn: 'deputy', number: 2, text: 'First rule.' }, { standIn: 'deputy', number: 3, text: 'Second rule.' }];
  const text = renderText({ slug: SLUG, version: '6.192.0', rules });
  assert.strictEqual(text.split('\n').filter((l) => l.startsWith('- `/set ')).length, 8);
  assert.ok(text.includes('/set deputy on rule 3') && !text.includes('/set deputy on rule 2'));
  assert.ok(text.includes('/set clean-accepts on rule {n}'));
  assert.ok(text.includes('First rule.') && text.includes('Second rule.'));
  assert.strictEqual(text.split('\n').filter((l) => l.startsWith('Rule ')).length, 2);
});

test('the module names the five settings and the label', () => {
  assert.deepStrictEqual(settings.SETTING_NAMES, shapes.SETTING_NAMES);
  assert.strictEqual(settings.SETTINGS_LABEL, 'engine-settings');
  assert.strictEqual(settings.SETTINGS_TITLE, 'Engine settings');
  assert.deepStrictEqual(Object.keys(DEFAULTS), shapes.SETTING_NAMES);
});
