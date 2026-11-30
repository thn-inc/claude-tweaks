'use strict';
// The engine's GitHub module, credential and claim (#6384): a fake exec behind createGithub, and an in-memory GitHub
// (claim blobs, issues, labels, files) behind it. exec.js itself is run against real processes at the end.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const cp = require('node:child_process');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const claim = require(path.join(LIB, 'engine', 'claim'));
const { run } = require(path.join(LIB, 'engine-exec', 'exec'));
const { claimPayload, isStale, classifyClaimBlob } = require(path.join(LIB, 'issues', 'claims'));

const T0 = Date.parse('2026-11-30T10:00:00.000Z');
const HOUR = 3600e3;
const TOKEN = 'tok_SECRET_0123456789';
const HOST = 'machine-a';
const SLUG = 'acme/widgets';
const ok = (stdout = '') => ({ code: 0, signal: null, stdout, stderr: '', error: null });
const bad = (stderr, code = 1) => ({ code, signal: null, stdout: '', stderr, error: `exited with ${code}` });

function world(opts = {}) {
  const w = {
    token: TOKEN, defaultBranch: 'trunk', calls: [], blobs: new Map(), files: new Map(), issues: new Map(), branches: [],
    labels: [], comments: [], writes: [], refs: [], hook: null, ...opts,
  };
  let n = 0;
  const sha = () => String(++n).padStart(40, 'a');
  w.seed = (number, obj) => w.blobs.set(`claims/issue-${number}.json`, { content: JSON.stringify(obj), sha: sha() });
  w.exec = (file, args, o = {}) => {
    w.calls.push({ file, args, env: o.env });
    if (file === '/usr/bin/security') return w.token === null ? bad('not found', 44) : ok(`${w.token}\n`);
    assert.strictEqual(file, 'gh', `unexpected process ${file}`);
    const a = args.slice(1);
    const hooked = w.hook && w.hook(a);
    if (hooked) return hooked;
    const fields = {};
    for (let i = 0; i < a.length; i++) if (a[i] === '-f' || a[i] === '-F') { const [k, ...v] = a[i + 1].split('='); fields[k] = v.join('='); i++; }
    const method = a.includes('--method') ? a[a.indexOf('--method') + 1] : 'GET';
    const p = a.find((x) => x.startsWith('repos/')) || a[0];
    if (a[0] === 'graphql') return ok(JSON.stringify({ data: { repository: { issue: w.issues.get(`${fields.owner}/${fields.name}#${fields.number}`) || null } } }));
    let m = /^repos\/([^/]+\/[^/]+)$/.exec(p);
    if (m) return ok(`${w.defaultBranch}\n`);
    m = /^repos\/[^/]+\/[^/]+\/contents\/(claims\/issue-\d+\.json)(?:\?.*)?$/.exec(p);
    if (m) {
      const blob = w.blobs.get(m[1]);
      if (method === 'GET') return blob ? ok(JSON.stringify({ content: blob.content, sha: blob.sha })) : bad('gh: Not Found (HTTP 404)');
      const content = Buffer.from(fields.content, 'base64').toString('utf8');
      if (!('sha' in fields) && blob) return bad('HTTP 422 Validation failed: Target issue has already been taken');
      if ('sha' in fields && (!blob || fields.sha !== blob.sha)) return bad('HTTP 409 does not match');
      w.blobs.set(m[1], { content, sha: sha() });
      w.writes.push({ path: m[1], createOnly: !('sha' in fields), sha: fields.sha, content });
      return ok('{}');
    }
    m = /^repos\/[^/]+\/[^/]+\/contents\/(.+?)\?ref=(.*)$/.exec(p);
    if (m) {
      w.refs.push(decodeURIComponent(m[2]));
      const f = w.files.get(decodeURIComponent(m[1]));
      return f ? ok(JSON.stringify({ type: 'file', encoding: 'base64', content: Buffer.from(f.text).toString('base64'), sha: f.sha })) : bad('gh: Not Found (HTTP 404)');
    }
    m = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/labels(?:\/(.+))?$/.exec(p);
    if (m) { w.labels.push({ method, number: Number(m[1]), label: m[2] ? decodeURIComponent(m[2]) : fields['labels[]'] }); return ok('[]'); }
    m = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/.exec(p);
    if (m) { w.comments.push({ number: Number(m[1]), body: fields.body }); return ok('{}'); }
    m = /^repos\/[^/]+\/[^/]+\/git\/matching-refs\/heads\/(.*)$/.exec(p);
    if (m) return ok(w.branches.filter((b) => b.startsWith(decodeURIComponent(m[1]))).map((b) => `refs/heads/${b}`).join('\n'));
    return bad(`fake gh: no route for ${a.join(' ')}`);
  };
  return w;
}

const gh = (w, extra = {}) => claim.createGithub({ exec: w.exec, env: {}, platform: 'darwin', ...extra });
const engineId = (n, at = '2026-11-29T090000') => `${at}-engine-${n}`;
const go = (w, g, extra = {}) => claim.claimIssue({ github: g, slug: SLUG, number: 7, runId: engineId(7, '2026-11-30T100000'), now: T0, host: HOST, ...extra });
const liveClaim = (runId, host = HOST, ttlHours = 8760) => ({ runId, claimedAt: new Date(T0 - HOUR).toISOString(), ttlHours, host });

test('AC6.1: the engine\'s claim carries ttlHours 8760 and v6\'s isStale does not read it stale at 73 hours', () => {
  const w = world();
  assert.deepStrictEqual(go(w, gh(w)), { ok: true });
  const blob = JSON.parse(w.blobs.get('claims/issue-7.json').content);
  assert.strictEqual(blob.ttlHours, 8760);
  assert.strictEqual(blob.host, HOST);
  assert.strictEqual(isStale(blob, T0 + 73 * HOUR), false);
  assert.strictEqual(isStale(blob, T0 + 8760 * HOUR), true);
  assert.strictEqual(classifyClaimBlob(w.blobs.get('claims/issue-7.json').content, T0 + 73 * HOUR).state, 'live');
  // control: v6's default ttl IS stale at 73 hours, so this test can fail
  const dflt = JSON.parse(claimPayload({ issueNumber: 7, runId: 'r', now: T0 }).fileContent);
  assert.strictEqual(isStale(dflt, T0 + 73 * HOUR), true);
});

test('an absent blob is created create-only; the label and the claim comment follow', () => {
  const w = world();
  go(w, gh(w));
  assert.deepStrictEqual(w.writes.map((x) => [x.createOnly, x.sha]), [[true, undefined]]);
  assert.deepStrictEqual(w.labels, [{ method: 'POST', number: 7, label: 'bot:in-progress' }]);
  assert.strictEqual(w.comments.length, 1);
  assert.match(w.comments[0].body, /agent-claim:/);
});

test('a tombstone, and a stale claim, are reclaimed conditionally with their blob sha', () => {
  for (const seed of [{ released: true, runId: 'x', reason: 'done', releasedAt: new Date(T0).toISOString() }, { runId: 'x', claimedAt: new Date(T0 - 100 * HOUR).toISOString(), ttlHours: 72, host: 'h' }]) {
    const w = world();
    w.seed(7, seed);
    const before = w.blobs.get('claims/issue-7.json').sha;
    assert.deepStrictEqual(go(w, gh(w)), { ok: true });
    assert.deepStrictEqual(w.writes.map((x) => [x.createOnly, x.sha]), [[false, before]]);
  }
});

test('a live claim of another lane is refused as claimed and nothing is written', () => {
  const w = world();
  w.seed(7, liveClaim('2026-11-30T100000-fix-engine-12', 'other-host'));
  const r = go(w, gh(w));
  assert.deepStrictEqual([r.ok, r.reason], [false, 'claimed']);
  assert.deepStrictEqual([w.writes, w.labels, w.comments], [[], [], []]);
});

test('an engine claim of the same host and an earlier engine runId, found with no checkpoint, is adopted (the restarted-same-host case)', () => {
  const w = world();
  w.seed(7, liveClaim(engineId(7)));
  assert.deepStrictEqual(go(w, gh(w)), { ok: true, adopted: true });
  assert.deepStrictEqual([w.writes, w.labels, w.comments], [[], [], []]);
});

test('an engine-form claim from another host is refused as claimed and nothing is written (the foreign-host case)', () => {
  const w = world();
  w.seed(7, liveClaim(engineId(7), 'machine-b'));
  const r = go(w, gh(w));
  assert.deepStrictEqual([r.ok, r.reason, w.writes.length], [false, 'claimed', 0]);
});

test('a v6 claim (runId without -engine-), and an engine id naming another issue, are claimed, not adopted', () => {
  for (const runId of ['2026-11-30T100000-fix-engine-12', '2026-11-30T100000-fix-engine-7', '2026-11-30T100000-spec-6384', engineId(8)]) {
    const w = world();
    w.seed(7, liveClaim(runId));
    const r = go(w, gh(w));
    assert.deepStrictEqual([r.ok, r.reason, w.writes.length], [false, 'claimed', 0], runId);
  }
});

test('no host given means nothing is adopted', () => {
  const w = world();
  w.seed(7, { ...liveClaim(engineId(7)), host: '' });
  assert.strictEqual(go(w, gh(w), { host: '' }).reason, 'claimed');
});

test('readClaim names the state and writes nothing', () => {
  const w = world();
  const g = gh(w);
  const read = () => claim.readClaim({ github: g, slug: SLUG, number: 7, host: HOST, now: T0 });
  assert.strictEqual(read().state, 'absent');
  w.seed(7, liveClaim(engineId(7)));
  assert.strictEqual(read().state, 'own');
  w.seed(7, liveClaim('2026-11-30T100000-spec-1'));
  assert.strictEqual(read().state, 'foreign');
  w.blobs.set('claims/issue-7.json', { content: 'not json', sha: 'a'.repeat(40) });
  assert.strictEqual(read().state, 'unreadable');
  assert.strictEqual(w.writes.length, 0);
});

test('a failed claim read is transport, an unparseable blob is claimed; a failed write is transport', () => {
  let w = world();
  w.hook = (a) => (a[0].includes('/contents/claims/') ? bad('HTTP 502 Bad Gateway') : null);
  assert.strictEqual(go(w, gh(w)).reason, 'transport');
  w = world();
  w.blobs.set('claims/issue-7.json', { content: '[1]', sha: 'a'.repeat(40) });
  assert.strictEqual(go(w, gh(w)).reason, 'claimed');
  w = world();
  w.hook = (a) => (a.includes('PUT') ? bad('HTTP 502 Bad Gateway') : null);
  assert.strictEqual(go(w, gh(w)).reason, 'transport');
});

test('a repository with no claims branch gets it created from the default branch, and the claim then lands', () => {
  const w = world();
  let branch = false;
  const real = w.exec;
  w.exec = (file, args, o) => {
    const a = args.slice(1);
    const p = a.find((x) => x.startsWith('repos/')) || '';
    if (file === 'gh' && /\/contents\/claims\//.test(p) && !branch) return bad('gh: Not Found (HTTP 404)');
    if (file === 'gh' && /\/branches\/claims-registry$/.test(p)) return branch ? ok('claims-registry') : bad('gh: Not Found (HTTP 404)');
    if (file === 'gh' && /\/git\/ref\/heads\/trunk$/.test(p)) return ok('c'.repeat(40));
    if (file === 'gh' && /\/git\/refs$/.test(p)) { branch = true; w.created = a.filter((x) => x.startsWith('ref=') || x.startsWith('sha=')); return ok('{}'); }
    return real(file, args, o);
  };
  assert.deepStrictEqual(go(w, gh(w)), { ok: true });
  assert.deepStrictEqual(w.created, ['ref=refs/heads/claims-registry', `sha=${'c'.repeat(40)}`]);
  assert.strictEqual(w.writes.length, 1);
});

test('a label or comment that fails leaves the claim standing and says so', () => {
  const w = world();
  w.hook = (a) => (/\/issues\/7\/(labels|comments)$/.test(a.find((x) => x.startsWith('repos/')) || '') ? bad('HTTP 403 Forbidden') : null);
  const r = go(w, gh(w));
  assert.strictEqual(r.ok, true);
  assert.match(r.labelFailed, /label bot:in-progress/);
  assert.match(r.labelFailed, /comment/);
  assert.strictEqual(w.writes.length, 1);
});

test('releaseClaim writes a tombstone conditional on the sha and removes the label', () => {
  const w = world();
  const g = gh(w);
  go(w, g);
  const sha = w.blobs.get('claims/issue-7.json').sha;
  const r = claim.releaseClaim({ github: g, slug: SLUG, number: 7, runId: engineId(7, '2026-11-30T110000'), reason: 'done', now: T0 + HOUR });
  assert.deepStrictEqual(r, { ok: true });
  const last = w.writes[w.writes.length - 1];
  assert.deepStrictEqual([last.createOnly, last.sha], [false, sha]);
  assert.strictEqual(JSON.parse(last.content).released, true);
  assert.deepStrictEqual(w.labels[w.labels.length - 1], { method: 'DELETE', number: 7, label: 'bot:in-progress' });
});

test('releaseClaim returns its failures, naming the one-year TTL, and never throws; it never releases a claim that is not the engine\'s', () => {
  let w = world();
  w.seed(7, liveClaim('2026-11-30T100000-spec-1'));
  let r = claim.releaseClaim({ github: gh(w), slug: SLUG, number: 7, runId: 'x', reason: 'done', now: T0 });
  assert.strictEqual(r.ok, false);
  assert.match(r.detail, /8760-hour/);
  assert.strictEqual(w.writes.length, 0);
  w = world();
  w.seed(7, liveClaim(engineId(7)));
  w.hook = (a) => (a.includes('PUT') ? bad('HTTP 502 Bad Gateway') : null);
  r = claim.releaseClaim({ github: gh(w), slug: SLUG, number: 7, runId: 'x', reason: 'done', now: T0 });
  assert.deepStrictEqual([r.ok, /8760-hour/.test(r.detail)], [false, true]);
  w = world({ token: null });
  assert.strictEqual(claim.releaseClaim({ github: gh(w), slug: SLUG, number: 7, runId: 'x', reason: 'done', now: T0 }).ok, false);
});

test('mintRunId makes an id ENGINE_RUN_ID reads back as the issue\'s', () => {
  const id = claim.mintRunId(7, T0);
  assert.strictEqual(id, '2026-11-30T100000-engine-7');
  assert.strictEqual(Number(claim.ENGINE_RUN_ID.exec(id)[1]), 7);
  assert.strictEqual(claim.ENGINE_RUN_ID.test('x2026-11-30T100000-engine-7'), false);
  assert.strictEqual(claim.ENGINE_RUN_ID.test('2026-11-30T100000-fix-engine-7'), false);
});

test('the token is read once and never appears in any argv passed to exec', () => {
  const w = world();
  w.issues.set(`${SLUG}#7`, { number: 7, title: 'T', body: 'B', state: 'OPEN', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { totalCount: 0, nodes: [] } });
  const g = gh(w);
  go(w, g);
  g.issue(SLUG, 7);
  g.gitEnv();
  g.fileAtMain(SLUG, 'a.md');
  assert.strictEqual(w.calls.filter((c) => c.file === '/usr/bin/security').length, 1);
  assert.deepStrictEqual(w.calls[0].args, ['find-generic-password', '-s', 'claude-tweaks-engine-github', '-w']);
  const b64 = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  for (const c of w.calls) {
    const argv = [c.file, ...c.args].join('\u0000');
    assert.ok(!argv.includes(TOKEN) && !argv.includes(b64), `argv of ${c.file} carries the token`);
  }
});

test('a missing, empty or unreadable-platform token throws NoCredentialError naming the service', () => {
  for (const [w, extra] of [[world({ token: null }), {}], [world({ token: ' \n' }), {}], [world(), { platform: 'linux' }]]) {
    assert.throws(() => gh(w, extra).token(), (e) => e instanceof claim.NoCredentialError && e.message.includes('claude-tweaks-engine-github'));
    assert.throws(() => gh(w, extra).api(['user']), claim.NoCredentialError);
  }
  assert.throws(() => go(world({ token: null }), gh(world({ token: null }))), claim.NoCredentialError); // a claim does not turn it into a result
});

test('the token is trimmed', () => {
  assert.strictEqual(gh(world({ token: `  ${TOKEN}\n\n` })).token(), TOKEN);
});

test('the engine\'s token wins over an ambient one in every gh call and reaches git only as GIT_CONFIG env', () => {
  const ambient = { GH_TOKEN: 'ambient1', GITHUB_TOKEN: 'ambient2', GH_ENTERPRISE_TOKEN: 'ambient3', GH_HOST: 'ghe.example.test', PATH: '/bin' };
  const w = world();
  const g = gh(w, { env: ambient });
  go(w, g);
  const ghCalls = w.calls.filter((c) => c.file === 'gh');
  assert.ok(ghCalls.length >= 4);
  for (const c of ghCalls) {
    assert.strictEqual(c.env.GH_TOKEN, TOKEN);
    assert.strictEqual(c.env.GH_HOST, 'ghe.example.test');
    assert.strictEqual(c.env.GITHUB_TOKEN, undefined);
    assert.ok(!Object.values(c.env).some((v) => String(v).startsWith('ambient')));
  }
  const e = g.gitEnv();
  assert.deepStrictEqual([e.GIT_CONFIG_COUNT, e.GIT_CONFIG_KEY_0, e.GIT_TERMINAL_PROMPT], ['1', 'http.extraheader', '0']);
  assert.strictEqual(e.GIT_CONFIG_VALUE_0, `Authorization: Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`);
  assert.ok(!Object.keys(e).some((k) => /^(GH|GITHUB)_.*TOKEN$/.test(k)));
  assert.strictEqual(ambient.GH_TOKEN, 'ambient1'); // the caller's env is not written
});

test('gitEnv appends after a GIT_CONFIG_COUNT the environment already carries', () => {
  const w = world();
  const e = gh(w, { env: { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c', GIT_CONFIG_KEY_1: 'd.e', GIT_CONFIG_VALUE_1: 'f' } }).gitEnv();
  assert.deepStrictEqual([e.GIT_CONFIG_COUNT, e.GIT_CONFIG_KEY_2, e.GIT_CONFIG_KEY_0], ['3', 'http.extraheader', 'a.b']);
});

test('a GithubError never contains the token, even when the tool printed it', () => {
  const b64 = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  const w = world();
  w.hook = () => bad(`HTTP 500: bad credentials ${TOKEN} / ${b64}`);
  const g = gh(w);
  const r = g.api(['user']);
  assert.ok(!r.error.includes(TOKEN) && !r.error.includes(b64), r.error);
  for (const call of [() => g.issue(SLUG, 7), () => g.defaultBranch(SLUG), () => g.fileAtMain(SLUG, 'a.md'), () => g.listBranches(SLUG, 'x')]) {
    assert.throws(call, (e) => e instanceof claim.GithubError && !e.message.includes(TOKEN) && !e.message.includes(b64) && !e.stack.includes(TOKEN));
  }
  assert.strictEqual(g.scrub(`a ${TOKEN} b`), 'a *** b');
  // a failure that left the token in stdout is scrubbed too
  w.hook = () => ({ code: 1, signal: null, stdout: `x ${TOKEN}`, stderr: '', error: 'exited with 1' });
  assert.ok(!gh(w).api(['user']).error.includes(TOKEN));
});

test('a failed read is a named GithubError carrying status and failure', () => {
  const w = world();
  assert.throws(() => gh(w).issue(SLUG, 7), (e) => e instanceof claim.GithubError && e.status === 404 && /issue acme\/widgets#7/.test(e.message));
  w.hook = () => bad('HTTP 403 Forbidden');
  assert.throws(() => gh(w).defaultBranch(SLUG), (e) => e instanceof claim.GithubError && e.failure === 'permission-denied');
  assert.throws(() => gh(w).issue('not a slug', 7), claim.GithubError);
  assert.throws(() => gh(w).issue('a/../b', 7), claim.GithubError);
});

test('issue returns title, body, labels, state, parent, sub-issue count and blockedBy', () => {
  const w = world();
  w.issues.set(`${SLUG}#7`, {
    number: 7, title: 'T', body: 'B', state: 'OPEN', labels: { nodes: [{ name: 'ready' }, { name: 'size:small' }] }, parent: { number: 3 },
    subIssues: { totalCount: 2 }, blockedBy: { totalCount: 1, nodes: [{ number: 9, state: 'OPEN', repository: { nameWithOwner: SLUG } }] },
  });
  assert.deepStrictEqual(gh(w).issue(SLUG, 7), {
    number: 7, title: 'T', body: 'B', state: 'OPEN', labels: ['ready', 'size:small'], parent: 3, subIssues: 2,
    blockedBy: { totalCount: 1, nodes: [{ number: 9, state: 'OPEN', repository: { nameWithOwner: SLUG } }] },
  });
  w.issues.set(`${SLUG}#8`, { number: 8, title: 'T', body: null, state: 'CLOSED', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { totalCount: 0, nodes: [] } });
  const i = gh(w).issue(SLUG, 8);
  assert.deepStrictEqual([i.parent, i.subIssues, i.body, i.state], [null, 0, '', 'CLOSED']);
});

test('fileAtMain returns the short blob id (7 characters) and the decoded text from the contents API, using the repository\'s default branch', () => {
  const w = world({ defaultBranch: 'trunk' });
  w.files.set('docs/my spec.md', { text: 'héllo\n', sha: 'abcdef0123456789' });
  const g = gh(w);
  assert.deepStrictEqual(g.fileAtMain(SLUG, 'docs/my spec.md'), { text: 'héllo\n', sha7: 'abcdef0' });
  assert.deepStrictEqual(w.refs, ['trunk']);
  assert.strictEqual(g.fileAtMain(SLUG, 'missing.md'), null);
  g.fileAtMain(SLUG, 'docs/my spec.md');
  assert.strictEqual(w.calls.filter((c) => c.args.includes(`repos/${SLUG}`)).length, 1); // the default branch is resolved once
  assert.ok(w.calls.every((c) => !c.args.some((x) => /\/main\b|ref=main/.test(x))));
});

test('listBranches returns the names under a prefix without refs/heads/', () => {
  const w = world({ branches: ['claude-tweaks/a-1', 'claude-tweaks/b-2', 'other'] });
  assert.deepStrictEqual(gh(w).listBranches(SLUG, 'claude-tweaks/'), ['claude-tweaks/a-1', 'claude-tweaks/b-2']);
  assert.deepStrictEqual(gh(w).listBranches(SLUG, 'zzz'), []);
});

test('with child_process\'s start functions replaced by ones that throw, the reads and the claim run through the fake exec, each gh call carrying GH_TOKEN', () => {
  const names = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
  const saved = Object.fromEntries(names.map((n) => [n, cp[n]]));
  const clear = () => { for (const k of Object.keys(require.cache)) if (k.startsWith(LIB)) delete require.cache[k]; };
  try {
    for (const n of names) cp[n] = () => { throw new Error(`the engine started a process itself: ${n}`); };
    clear();
    const fresh = require(path.join(LIB, 'engine', 'claim'));
    const w = world();
    w.issues.set(`${SLUG}#7`, { number: 7, title: 'T', body: 'B', state: 'OPEN', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { totalCount: 0, nodes: [] } });
    w.files.set('a.md', { text: 'x', sha: 'a'.repeat(40) });
    const g = fresh.createGithub({ exec: w.exec, env: { GH_TOKEN: 'ambient' }, platform: 'darwin' });
    g.issue(SLUG, 7); g.fileAtMain(SLUG, 'a.md'); g.listBranches(SLUG, 'x');
    assert.strictEqual(fresh.claimIssue({ github: g, slug: SLUG, number: 7, runId: engineId(7), now: T0, host: HOST }).ok, true);
    fresh.releaseClaim({ github: g, slug: SLUG, number: 7, runId: engineId(7), reason: 'done', now: T0 });
    const ghCalls = w.calls.filter((c) => c.file === 'gh');
    assert.ok(ghCalls.length >= 8);
    assert.ok(ghCalls.every((c) => c.env.GH_TOKEN === TOKEN));
  } finally {
    for (const n of names) cp[n] = saved[n];
    clear();
  }
});

test('exec.run: never throws, never inherits stdin, reports the exit and the failure', () => {
  const node = process.execPath;
  const readStdin = 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write("["+s+"]"))';
  assert.deepStrictEqual(run(node, ['-e', readStdin]), { code: 0, signal: null, stdout: '[]', stderr: '', error: null });
  assert.strictEqual(run(node, ['-e', readStdin], { input: 'abc' }).stdout, '[abc]');
  const exit3 = run(node, ['-e', 'process.stderr.write("oops");process.stdout.write("out");process.exit(3)']);
  assert.deepStrictEqual([exit3.code, exit3.stdout, exit3.stderr, exit3.error], [3, 'out', 'oops', 'exited with 3']);
  const missing = run('/nonexistent/binary-for-engine-test', []);
  assert.deepStrictEqual([missing.code, missing.error], [null, 'ENOENT']);
  const slow = run(node, ['-e', 'setTimeout(()=>{},5000)'], { timeoutMs: 150 });
  assert.deepStrictEqual([slow.code, slow.error], [null, 'ETIMEDOUT']);
  assert.strictEqual(run(node, ['-e', 'process.stdout.write(process.env.ENGINE_T)'], { env: { ENGINE_T: 'v', PATH: process.env.PATH } }).stdout, 'v');
  assert.strictEqual(run(node, ['-e', 'process.stdout.write(process.cwd())'], { cwd: __dirname }).stdout, __dirname);
  const big = run(node, ['-e', 'process.stdout.write("x".repeat(5000))'], { maxBuffer: 100 });
  assert.notStrictEqual(big.error, null);
});
