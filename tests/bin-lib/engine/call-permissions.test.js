'use strict';
// The client's call table (#6459): every call the engine makes to GitHub has a name, and each name holds the permission
// of the engine's six it needs. A name the table does not hold is refused before any child starts.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const claim = require(path.join(LIB, 'engine', 'claim'));
const { ENGINE_PERMISSIONS } = require(path.join(LIB, 'engine', 'shapes'));

test('every entry names one of the six at a level the six cover', () => {
  const entries = Object.entries(claim.CALL_PERMISSIONS);
  assert.ok(entries.length > 40, `the table holds ${entries.length} entries`);
  for (const [name, e] of entries) {
    if (e.keychainOnly) continue;
    assert.ok(ENGINE_PERMISSIONS[e.permission] !== undefined, `${name}: ${e.permission} is not one of the six`);
    if (e.level === 'write') assert.strictEqual(ENGINE_PERMISSIONS[e.permission], 'write', `${name}: write on ${e.permission}`);
    else assert.strictEqual(e.level, 'read', name);
  }
  assert.strictEqual(entries.filter(([, e]) => e.keychainOnly).length, 1);
  assert.ok(Object.isFrozen(claim.CALL_PERMISSIONS));
  for (const [, e] of entries) assert.ok(Object.isFrozen(e));
});

test('the table holds the git network calls and the identity reads', () => {
  for (const name of ['git clone', 'git fetch', 'git push', 'list the repositories a token sees', 'read a branch', 'read the rules of a branch', 'read a ruleset']) {
    assert.ok(name in claim.CALL_PERMISSIONS, name);
  }
  for (const name of ['list the repositories a token sees', 'read a branch', 'read the rules of a branch', 'read a ruleset']) {
    assert.deepStrictEqual({ ...claim.CALL_PERMISSIONS[name] }, { permission: 'metadata', level: 'read' }, name);
  }
});

function client() {
  const calls = [];
  const exec = (file, args) => { calls.push({ file, args }); return { code: 0, signal: null, stdout: '0', stderr: '', error: null }; };
  const github = claim.createGithub({ exec, env: {}, platform: 'darwin', host: 'github.com', slug: 'acme/widgets' });
  calls.length = 0; // a keychain read of the token, if any, is not a gh child
  return { github, calls };
}

test('the file-history read is contents read and the per-commit read is gone', () => {
  const name = 'read the history of a file on main';
  assert.deepStrictEqual({ ...claim.CALL_PERMISSIONS[name] }, { permission: 'contents', level: 'read' }, name);
});

test('the report reads a file\'s history in one paged call, never a per-commit file read', () => {
  assert.ok(!readText(path.join(LIB, 'engine', 'report-route.js')).includes("'read a file at a commit'"));
});

test('a call under a name the table does not hold throws CallNameError', () => {
  const { github, calls } = client();
  let err = null;
  try { github.api(['repos/acme/widgets'], 'no such call'); } catch (e) { err = e; }
  assert.ok(err instanceof claim.CallNameError, String(err && err.message));
  assert.ok(!(err instanceof claim.GithubError));
  assert.deepStrictEqual(calls.filter((c) => c.file === 'gh'), []);
});

test('gitEnv with remote and an unknown call throws CallNameError', () => {
  const { github } = client();
  assert.throws(() => github.gitEnv({ call: 'no such call' }), claim.CallNameError);
  assert.throws(() => github.gitEnv({ call: 'read an issue' }), claim.CallNameError); // a table name, but not a git one
});

test('a call with no name throws CallNameError', () => {
  const { github, calls } = client();
  assert.throws(() => github.api(['repos/acme/widgets']), claim.CallNameError);
  assert.throws(() => github.gitEnv({ remote: true }), claim.CallNameError);
  assert.throws(() => github.gitEnv(), claim.CallNameError);
  assert.deepStrictEqual(calls.filter((c) => c.file === 'gh'), []);
});

// ---- the standing source scan: every GitHub call of the engine names a table entry ----------------------------------

const fs = require('node:fs');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { readText } = require('../../helpers/read-skill');

const BIN = path.join(LIB, '..');
// Sites that forward a name they were given or compute one from the table, by file and enclosing function. Inside an allowed
// function a call passes only when one of its top-level arguments is `expr`, the forwarding expression it is allowed for.
const ALLOW = [
  { file: 'lib/engine/claim.js', fn: 'claimStoreApi', expr: 'call', why: 'the adapter forwards the name claim-store gave its ghApi call' },
  { file: 'lib/engine/claim.js', fn: 'routeGithub', expr: 'call', why: 'the router forwards the name its caller gave' },
  { file: 'lib/engine/claim.js', fn: 'must', expr: 'call', why: 'the client\'s own must forwards the name its caller gave' },
  { file: 'lib/engine/pulls.js', fn: 'must', expr: 'call', why: 'pulls.must forwards the name its caller gave' },
  { file: 'lib/engine/period.js', fn: 'readJson', expr: 'call', why: 'period.js\'s readJson forwards the name its caller gave' },
  { file: 'lib/engine/workspace.js', fn: 'hardenedGit', expr: '{ remote, call }', why: 'the workspace\'s hardenedGit (behind git() and the identity proof) forwards the name (and remote) its caller gave' },
];
// readJson is a call only in period.js (report.js's readJson reads a file's text).
const CALL_NAMES = { 'lib/engine/period.js': ['readJson'] };
// workspace.js's must runs a local git command, not a GitHub call.
const NOT_GITHUB = { 'lib/engine/workspace.js': ['\\.must', '(?<![\\w$.])must'] };

// The index just past the string or template literal that opens at `i` (a `${...}` inside a template is code).
function skipString(s, i) {
  const q = s[i];
  let k = i + 1;
  while (k < s.length && s[k] !== q) {
    if (s[k] === '\\') { k += 2; continue; }
    if (q === '`' && s[k] === '$' && s[k + 1] === '{') { k = skipBrackets(s, k + 1); continue; }
    k++;
  }
  return k + 1;
}
// The index just past the bracket that opens at `i`, or -1.
function skipBrackets(s, i) {
  let depth = 0;
  let k = i;
  while (k < s.length) {
    const c = s[k];
    if (c === '\'' || c === '"' || c === '`') { k = skipString(s, k); continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) return k + 1; }
    k++;
  }
  return -1;
}
// The top-level arguments of the call whose `(` is at `open`: -> { args: [text], end } or null.
function argsAt(s, open) {
  const end = skipBrackets(s, open);
  if (end < 0) return null;
  const args = [];
  let depth = 0;
  let from = open + 1;
  for (let k = open + 1; k < end - 1;) {
    const c = s[k];
    if (c === '\'' || c === '"' || c === '`') { k = skipString(s, k); continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { args.push(s.slice(from, k)); from = k + 1; }
    k++;
  }
  args.push(s.slice(from, end - 1));
  return { args: args.map((a) => a.trim()).filter((a) => a !== ''), end };
}
const literalOf = (a) => { const m = /^(['"])((?:\\.|(?!\1)[^\\])*)\1$/.exec(a); return m ? m[2].replace(/\\(.)/g, '$1') : null; };
const isTableName = (a, table) => { const l = literalOf(a); return l !== null && Object.hasOwn(table, l); };

// The innermost `function NAME(...) { ... }` declaration holding `pos`, or null.
function enclosingFunction(s, pos) {
  let best = null;
  for (const m of s.matchAll(/\bfunction\s+([\w$]+)\s*\(/g)) {
    const close = skipBrackets(s, m.index + m[0].length - 1);
    if (close < 0) continue;
    const open = s.indexOf('{', close);
    if (open < 0) continue;
    const end = skipBrackets(s, open);
    if (m.index < pos && pos < end && (best === null || m.index > best.at)) best = { name: m[1], at: m.index };
  }
  return best && best.name;
}
const lineOf = (s, pos) => s.slice(0, pos).split('\n').length;
const isDefinition = (s, pos) => /\bfunction\s+$/.test(s.slice(Math.max(0, pos - 40), pos));

// files: { relPosixPath: source }; table: the call table -> { sites, offenders: [text] }
function scan(files, table, allow = ALLOW) {
  const offenders = [];
  let sites = 0;
  for (const [rel, src] of Object.entries(files)) {
    const verdict = stripperVerdict(src);
    if (verdict !== 'ok') { offenders.push(`${rel}: ${STRIPPER_VERDICT_MESSAGES[verdict]}`); continue; }
    const s = stripComments(src);
    const names = ['\\.api', '(?<![\\w$.])api', '(?<![\\w$.])must', '\\.must', 'apiJson', ...(CALL_NAMES[rel] || [])]
      .filter((n) => !(NOT_GITHUB[rel] || []).includes(n));
    const callRe = new RegExp(`(?:${names.join('|')})\\s*\\(`, 'g');
    const seen = new Set();
    for (const m of s.matchAll(callRe)) {
      const open = m.index + m[0].length - 1;
      if (seen.has(open)) continue;
      seen.add(open);
      if (isDefinition(s, m.index)) continue;
      const parsed = argsAt(s, open);
      sites++;
      const where = `${rel}:${lineOf(s, m.index)}`;
      if (parsed === null) { offenders.push(`${where}: a call this scan cannot bracket`); continue; }
      if (parsed.args.some((a) => isTableName(a, table))) continue;
      const fn = enclosingFunction(s, m.index);
      if (allow.some((a) => a.file === rel && a.fn === fn && parsed.args.includes(a.expr))) continue;
      offenders.push(`${where}: ${m[0].trim()} names no table entry (${parsed.args.map((a) => a.slice(0, 30)).join(' | ')})`);
    }
    for (const m of s.matchAll(/(?<![\w$])gitEnv\s*\(/g)) {
      if (isDefinition(s, m.index)) continue;
      const open = m.index + m[0].length - 1;
      const parsed = argsAt(s, open);
      sites++;
      const where = `${rel}:${lineOf(s, m.index)}`;
      const text = parsed === null ? '' : s.slice(open, parsed.end);
      if (/\bremote\s*:\s*false\b/.test(text)) continue;
      const call = /\bcall\s*:\s*(['"])((?:(?!\1).)*)\1/.exec(text);
      if (call && Object.hasOwn(table, call[2])) continue;
      const fn = enclosingFunction(s, m.index);
      if (allow.some((a) => a.file === rel && a.fn === fn && parsed !== null && parsed.args.includes(a.expr))) continue;
      offenders.push(`${where}: gitEnv with a remote names no table entry in call:`);
    }
  }
  return { sites, offenders };
}

function engineFiles() {
  const files = { 'engine.js': readText(path.join(BIN, 'engine.js')) };
  const dir = path.join(LIB, 'engine');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.js')) files[`lib/engine/${f}`] = readText(path.join(dir, f));
  return files;
}

test('every GitHub call in the engine names a table entry', () => {
  const { sites, offenders } = scan(engineFiles(), claim.CALL_PERMISSIONS);
  assert.deepStrictEqual(offenders, []);
  assert.ok(sites >= 40, `the scan matched ${sites} sites`);
});

test('every table entry is made somewhere', () => {
  const made = new Set();
  // claim-store names its own calls (claimStoreApi passes them on), so the claim's entries are made there
  const sources = { ...engineFiles(), 'lib/issues/claim-store.js': readText(path.join(LIB, 'issues', 'claim-store.js')) };
  for (const src of Object.values(sources)) {
    // a literal that is not an object key: the table's own `'name': entry(` lines make nothing
    // (a ternary's `? 'name' :` is a use)
    const s = stripComments(src);
    for (const m of s.matchAll(/(['"])((?:\\.|(?!\1)[^\\\n])+)\1/g)) {
      const isKey = /^\s*:/.test(s.slice(m.index + m[0].length)) && !/\?\s*$/.test(s.slice(0, m.index));
      if (!isKey) made.add(m[2].replace(/\\(.)/g, '$1'));
    }
  }
  assert.deepStrictEqual(Object.keys(claim.CALL_PERMISSIONS).filter((k) => !made.has(k)), []);
});

test('the scan\'s matcher goes red', () => {
  const table = claim.CALL_PERMISSIONS;
  const run = (src, rel = 'lib/engine/x.js') => scan({ [rel]: src }, table).offenders;
  assert.strictEqual(run('function f(github) { github.api([\'x\']); github.api([\'x\'], \'no such call\'); }\n').length, 2);
  assert.strictEqual(run('function f(github) { github.api([\'x\'], \'read an issue\'); }\n').length, 0);
  // a name in a later argument, after a nested comma and a template
  assert.strictEqual(run('function f(g) { pulls.must(g, `a ${1, 2}`, [\'a\', \'b\'], \'read an issue\'); }\n').length, 0);
  assert.strictEqual(run('function f(g) { pulls.must(g, `a`, [\'a\', \'b\']); }\n').length, 1);
  // a name only in a comment is no name, and a call only in a comment is no call
  assert.strictEqual(run('function f(g) { g.api([\'x\']); // \'read an issue\'\n}\n').length, 1);
  assert.strictEqual(run('function f(g) { // g.api([\'x\'])\n}\n').length, 0);
  // alias and bare calls
  assert.strictEqual(run('function f(g) { apiJson(g, \'w\', []); }\n').length, 1);
  assert.strictEqual(run('function f(g) { readJson(g, \'w\', []); }\n', 'lib/engine/period.js').length, 1);
  assert.strictEqual(run('function f(g) { readJson(g, \'w\', []); }\n').length, 0); // readJson is a call in period.js only
  assert.strictEqual(run('function f() { return api([\'x\']); }\n').length, 1);
  // a definition is no call, and an allow-listed function is skipped by file and function
  assert.strictEqual(run('function must(a, b, c) { return 1; }\nfunction api(args, call) { return 1; }\n').length, 0);
  const fwd = 'function routeGithub(m) { return { api: (a, call) => m.api(a, call) }; }\n';
  assert.strictEqual(scan({ 'lib/engine/claim.js': fwd }, table).offenders.length, 0);
  assert.strictEqual(scan({ 'lib/engine/other.js': fwd }, table).offenders.length, 1);
  // inside an allowed function only the forwarding expression passes: an extra unnamed call, or one forwarding another expression, is an offender
  assert.strictEqual(scan({ 'lib/engine/claim.js': 'function routeGithub(m) { m.api([\'x\']); return m.api([\'y\'], call); }\n' }, table).offenders.length, 1);
  assert.strictEqual(scan({ 'lib/engine/claim.js': 'function claimStoreApi(g) { g.api([\'x\']); return g.api([\'y\'], call); }\n' }, table).offenders.length, 1);
  assert.strictEqual(scan({ 'lib/engine/claim.js': 'function claimStoreApi(g) { return g.api([\'y\'], other); }\n' }, table).offenders.length, 1);
  // gitEnv
  assert.strictEqual(run('function f(g) { g.gitEnv({ call: \'git fetch\' }); g.gitEnv({ remote: false }); }\n').length, 0);
  assert.strictEqual(run('function f(g) { g.gitEnv(); g.gitEnv({ remote: true }); g.gitEnv({ call: \'nope\' }); }\n').length, 3);
  // a source the stripper misreads is an offender, not zero sites
  assert.strictEqual(run('function f( {\n').length, 1);
});

// Who the engine is has three spellings on the hub path, so no file compares an actor with the engine's own login by
// plain equality: `pulls.isEngine` (or a predicate built from it) is the one comparison. claim.js holds the client's own.
// `login()` is the client's own login (github.login(), s.github.login(slug)): a comparison against it, on either side, is the same defect.
const ENGINE_COMPARES = [
  /(===|!==)\s*(pulls\.)?(viewerLogin\(|me\b)/g, /(?:\bviewerLogin\([^)]*\)|\bme)\s*(===|!==)(?!\s*(?:null|undefined)\b)/g,
  /(===|!==)\s*[\w$.]*\blogin\(/g, /\blogin\((?:[^()]|\([^()]*\))*\)\s*(===|!==)(?!\s*(?:null|undefined)\b)/g,
];
function engineCompares(files) {
  const offenders = [];
  for (const [rel, src] of Object.entries(files)) {
    if (rel === 'lib/engine/claim.js') continue;
    const verdict = stripperVerdict(src);
    if (verdict !== 'ok') { offenders.push(`${rel}: ${STRIPPER_VERDICT_MESSAGES[verdict]}`); continue; }
    const s = stripComments(src);
    for (const re of ENGINE_COMPARES) {
      for (const m of s.matchAll(re)) offenders.push(`${rel}:${lineOf(s, m.index)}: ${m[0]}`);
    }
  }
  return offenders;
}

test('no file of the engine compares an actor with the engine\'s login by itself', () => {
  const files = engineFiles();
  assert.ok(Object.keys(files).filter((f) => f.startsWith('lib/engine/')).length > 20, 'the scan reads the engine\'s files');
  assert.deepStrictEqual(engineCompares(files), []);
});

test('the comparison scan goes red', () => {
  const hits = (src) => engineCompares({ 'lib/engine/x.js': src }).length;
  assert.strictEqual(hits('const a = c.login === me;'), 1);
  assert.strictEqual(hits('const a = x.login !== pulls.viewerLogin(g, s);'), 1);
  assert.strictEqual(hits('const a = me === c.login;'), 1);
  assert.strictEqual(hits('if (me === null) me = 1;'), 0);
  assert.strictEqual(hits('const a = c.login === me; // me === c.login'), 1, 'a comment is no comparison');
  assert.strictEqual(engineCompares({ 'lib/engine/claim.js': 'const a = c.login === me;' }).length, 0);
  assert.strictEqual(hits('function f( {\n'), 1);
  // the client's own login(), on either side of the operator
  assert.strictEqual(hits('const a = c.login === github.login();'), 1);
  assert.strictEqual(hits('const a = c.login !== s.github.login(slug);'), 1);
  assert.strictEqual(hits('const a = s.github.login(slug) !== c.login;'), 1);
  assert.strictEqual(hits('if (github.login() === x) y();'), 1);
  assert.strictEqual(hits('if (github.login() === null) y();'), 0, 'a null check is no comparison');
  assert.strictEqual(hits('const a = c.login === 1; // === github.login()'), 0, 'a comment is no comparison');
  assert.strictEqual(hits('const a = c.login === pulls.viewerLogin(g, s);'), 1);
});

// ---- the settings issue's two calls (#6811) ------------------------------------------------------------------------

test('AC16.1: CALL_PERMISSIONS holds \'create a label\', \'edit the body of an issue\' and \'edit a comment\', each issues: write', () => {
  for (const name of ['create a label', 'edit the body of an issue', 'edit a comment']) {
    assert.deepStrictEqual({ ...claim.CALL_PERMISSIONS[name] }, { permission: 'issues', level: 'write' }, name);
  }
});

const issuesModule = require(path.join(LIB, 'engine', 'issues'));
const failing = (status, error, failure = null) => ({ stdout: null, failure, status, error });
// A fake github.api that records (args, call) and answers `reply`.
function recording(reply) {
  const seen = [];
  return { seen, github: { api: (args, call) => { seen.push({ args, call }); return reply; } } };
}
const ALREADY = 'gh: Validation Failed (HTTP 422) {"message":"Validation Failed","errors":[{"resource":"Label","code":"already_exists","field":"name"}],"status":"422"}';

test('createLabel: a 422 naming already_exists is ok; a 422 without it, a 403 and a transport failure are failures', () => {
  const made = recording({ stdout: '{}', failure: null, status: null });
  assert.deepStrictEqual(issuesModule.createLabel(made.github, 'acme/widgets', 'engine-settings'), { ok: true });
  assert.deepStrictEqual(made.seen, [{ args: ['--method', 'POST', 'repos/acme/widgets/labels', '-f', 'name=engine-settings'], call: 'create a label' }]);
  assert.deepStrictEqual(issuesModule.createLabel(recording(failing(422, ALREADY)).github, 'acme/widgets', 'engine-settings'), { ok: true });
  for (const r of [failing(422, 'gh: Validation Failed (HTTP 422) {"errors":[{"code":"invalid","field":"name"}]}'), failing(403, 'gh: Forbidden (HTTP 403)', 'permission-denied'), failing(null, 'timed out', 'network-failure')]) {
    const got = issuesModule.createLabel(recording(r).github, 'acme/widgets', 'engine-settings');
    assert.strictEqual(got.ok, false, JSON.stringify(r));
    assert.ok(typeof got.detail === 'string' && got.detail.includes('engine-settings'), got.detail);
  }
  // already_exists on a status that is not 422 is no label that is there
  assert.strictEqual(issuesModule.createLabel(recording(failing(403, ALREADY)).github, 'acme/widgets', 'engine-settings').ok, false);
});

test('editIssueBody sends PATCH repos/{slug}/issues/{n} with the body', () => {
  const made = recording({ stdout: '{}', failure: null, status: null });
  assert.deepStrictEqual(issuesModule.editIssueBody(made.github, 'acme/widgets', 7, 'new text'), { ok: true });
  assert.deepStrictEqual(made.seen, [{ args: ['--method', 'PATCH', 'repos/acme/widgets/issues/7', '-f', 'body=new text'], call: 'edit the body of an issue' }]);
  const got = issuesModule.editIssueBody(recording(failing(404, 'gh: Not Found (HTTP 404)')).github, 'acme/widgets', 7, 'x');
  assert.strictEqual(got.ok, false);
  assert.ok(got.detail.includes('#7'), got.detail);
});

test('a comment counts as edited when its update time differs from its creation time or is missing, and the settings label has one spelling', () => {
  const { edited } = require(path.join(LIB, 'engine', 'answers'));
  assert.strictEqual(edited({ createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }), false);
  assert.strictEqual(edited({ createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' }), true);
  assert.strictEqual(edited({}), true);
  assert.strictEqual(require(path.join(LIB, 'issues', 'record-vocabulary')).LABELS.ENGINE_SETTINGS, 'engine-settings');
});

test('#7029: the sandbox check\'s runs read is actions read', () => {
  assert.deepStrictEqual({ ...claim.CALL_PERMISSIONS['list the runs of a workflow'] }, { permission: 'actions', level: 'read' });
  assert.ok(readText(path.join(LIB, 'engine', 'report-route.js')).includes("'list the runs of a workflow'"));
});

test('#7030: the setting-change reads are held at their permission', () => {
  for (const [name, permission, level] of [['list open pull requests', 'pull_requests', 'read'], ['read a file at a commit', 'contents', 'read'], ['read a commit', 'contents', 'read']]) {
    assert.deepStrictEqual({ ...claim.CALL_PERMISSIONS[name] }, { permission, level }, name);
  }
});

test('#7027: every call the order closer makes is held at its permission', () => {
  for (const [name, permission, level] of [
    ['close an issue', 'issues', 'write'], ['comment on an issue', 'issues', 'write'], ['list the parts of an order', 'issues', 'read'],
    ['read whether a blocking part is merged', 'pull_requests', 'read'], ['read the comments of an issue', 'issues', 'read'],
    ['read the history of an issue', 'issues', 'read'], ['list open issues', 'issues', 'read'], ['read an issue', 'issues', 'read'],
    ['read a file on a branch', 'contents', 'read'],
    ['search closed issues and their closing pull requests', 'pull_requests', 'read'],
  ]) assert.deepStrictEqual({ ...claim.CALL_PERMISSIONS[name] }, { permission, level }, name);
});
