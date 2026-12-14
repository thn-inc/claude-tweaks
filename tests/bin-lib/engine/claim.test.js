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
const { engineVersion } = require(path.join(LIB, 'engine', 'files'));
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
    const a = args.slice(args[1] === '--hostname' ? 3 : 1); // gh api --hostname {host} {the call}
    const hooked = w.hook && w.hook(a);
    if (hooked) return hooked;
    const fields = {};
    for (let i = 0; i < a.length; i++) if (a[i] === '-f' || a[i] === '-F') { const [k, ...v] = a[i + 1].split('='); fields[k] = v.join('='); i++; }
    const method = a.includes('--method') ? a[a.indexOf('--method') + 1] : 'GET';
    const p = a.find((x) => x.startsWith('repos/')) || a[0];
    if (a[0] === 'graphql') {
      // The shapes gh gives (probed against GitHub): a missing issue, and a pull request number, exit 1 with the data and
      // the error on stdout and gh's own line on stderr; a missing repository has the error at path ["repository"].
      const found = w.issues.get(`${fields.owner}/${fields.name}#${fields.number}`);
      if (found) return ok(JSON.stringify({ data: { repository: { issue: found } } }));
      const gone = (p, m, data) => ({ code: 1, signal: null, stdout: JSON.stringify({ data, errors: [{ type: 'NOT_FOUND', path: p, locations: [{ line: 1, column: 1 }], message: m }] }), stderr: `gh: ${m}`, error: 'exited with 1' });
      if (w.noRepo) return gone(['repository'], `Could not resolve to a Repository with the name '${fields.owner}/${fields.name}'.`, { repository: null });
      return gone(['repository', 'issue'], `Could not resolve to an Issue with the number of ${fields.number}.`, { repository: { issue: null } });
    }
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

const gh = (w, extra = {}) => claim.createGithub({ exec: w.exec, env: {}, platform: 'darwin', host: 'github.com', ...extra });
const engineId = (n, at = '2026-11-29T090000') => `${at}-engine-${n}`;
const go = (w, g, extra = {}) => claim.claimIssue({ github: g, slug: SLUG, number: 7, runId: engineId(7, '2026-11-30T100000'), now: T0, host: HOST, ...extra });
const liveClaim = (runId, host = HOST, ttlHours = 8760) => ({ runId, claimedAt: new Date(T0 - HOUR).toISOString(), ttlHours, host });
// How many PUTs the engine attempted: the fake's own conflict answer must not be what refuses a foreign claim.
const puts = (w) => w.calls.filter((c) => c.args.includes('PUT')).length;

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

test('AC10.2: an engine claim holds engineVersion()', () => {
  const w = world();
  assert.deepStrictEqual(go(w, gh(w)), { ok: true });
  const blob = JSON.parse(w.blobs.get('claims/issue-7.json').content);
  const v = engineVersion();
  assert.strictEqual(blob.release, v);
  assert.match(v, /^\d+\.\d+\.\d+$/);
  assert.ok(w.comments[0].body.includes(`"release":"${v}"`), w.comments[0].body);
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
  assert.match(r.detail, /claimed by run 2026-11-30T100000-fix-engine-12/); // the read's verdict, not the fake's conflict
  assert.deepStrictEqual([w.writes, w.labels, w.comments, puts(w)], [[], [], [], 0]);
});

test('an engine claim of the same host and an earlier engine runId, found with no checkpoint, is adopted (the restarted-same-host case)', () => {
  const w = world();
  w.seed(7, liveClaim(engineId(7)));
  assert.deepStrictEqual(go(w, gh(w)), { ok: true, adopted: true });
  // no new blob and no second comment; the (idempotent) label is put back, since a restart can have lost it
  assert.deepStrictEqual([w.writes, w.labels, w.comments], [[], [{ method: 'POST', number: 7, label: 'bot:in-progress' }], []]);
});

test('an adopted claim whose label cannot be put back says so and stays adopted', () => {
  const w = world();
  w.seed(7, liveClaim(engineId(7)));
  w.hook = (a) => (/\/labels$/.test(a.find((x) => x.startsWith('repos/')) || '') ? bad('HTTP 403 Forbidden') : null);
  const r = go(w, gh(w));
  assert.deepStrictEqual([r.ok, r.adopted, /label bot:in-progress/.test(r.labelFailed)], [true, true, true]);
});

test('an engine-form claim from another host is refused as claimed and nothing is written (the foreign-host case)', () => {
  const w = world();
  w.seed(7, liveClaim(engineId(7), 'machine-b'));
  const r = go(w, gh(w));
  assert.deepStrictEqual([r.ok, r.reason, w.writes.length, puts(w)], [false, 'claimed', 0, 0]);
});

test('a v6 claim (runId without -engine-), and an engine id naming another issue, are claimed, not adopted', () => {
  for (const runId of ['2026-11-30T100000-fix-engine-12', '2026-11-30T100000-fix-engine-7', '2026-11-30T100000-spec-6384', engineId(8)]) {
    const w = world();
    w.seed(7, liveClaim(runId));
    const r = go(w, gh(w));
    assert.deepStrictEqual([r.ok, r.reason, w.writes.length, puts(w)], [false, 'claimed', 0, 0], runId);
  }
});

test('a claim with a machine id is judged by it: the same machine under another name is the engine\'s own, another machine under the same name is not', () => {
  const ID = '11111111-2222-4333-8444-555555555555';
  const w = world();
  assert.deepStrictEqual(go(w, gh(w), { machine: ID }), { ok: true });
  const blob = JSON.parse(w.blobs.get('claims/issue-7.json').content);
  assert.deepStrictEqual([blob.machine, blob.host], [ID, HOST], 'both are written');
  const seeded = (machine, host) => { const w2 = world(); w2.seed(7, { ...liveClaim(engineId(7), host), machine }); return w2; };
  const release = (w2, extra) => claim.releaseClaim({ github: gh(w2), slug: SLUG, number: 7, runId: engineId(7), reason: 'done', now: T0, host: HOST, ...extra }).ok;
  for (const [what, machine, host, mine, own] of [
    ['the same machine, renamed', ID, 'machine-b', ID, true],
    ['another machine of the same name', 'other-id', HOST, ID, false],
    ['no id to compare with', ID, HOST, undefined, false],
    ['an id that is no string', 5, HOST, ID, false],
    ['an empty id', '', HOST, '', false],
  ]) {
    const w2 = seeded(machine, host);
    const g = gh(w2);
    assert.strictEqual(claim.readClaim({ github: g, slug: SLUG, number: 7, host: HOST, machine: mine, now: T0 }).state, own ? 'own' : 'foreign', what);
    assert.deepStrictEqual(go(w2, g, { machine: mine }).ok, own, what);
    assert.strictEqual(puts(w2), 0, what);
    assert.strictEqual(release(w2, { machine: mine }), own, what);
  }
  // a claim of an earlier version has no id: its host decides, as before
  for (const [host, own] of [[HOST, true], ['machine-b', false]]) {
    const w2 = world();
    w2.seed(7, liveClaim(engineId(7), host));
    assert.strictEqual(claim.readClaim({ github: gh(w2), slug: SLUG, number: 7, host: HOST, machine: ID, now: T0 }).state, own ? 'own' : 'foreign');
    assert.strictEqual(release(w2, { machine: ID }), own);
  }
  assert.strictEqual(go(seeded(ID, 'machine-b'), gh(seeded(ID, 'machine-b')), { machine: 'other-id' }).ok, false);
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

test('readClaim: a live claim carries its run id, whether that is an engine run id, and the claim\'s time (#7026)', () => {
  const w = world();
  const g = gh(w);
  const read = () => claim.readClaim({ github: g, slug: SLUG, number: 7, host: HOST, now: T0 });
  const at = new Date(T0 - HOUR).toISOString();
  w.seed(7, liveClaim('2026-11-30T100000-spec-1'));
  assert.deepStrictEqual(read(), { state: 'foreign', detail: 'claimed by run 2026-11-30T100000-spec-1', runId: '2026-11-30T100000-spec-1', engine: false, at });
  w.seed(7, liveClaim(engineId(7), 'machine-b'));
  assert.deepStrictEqual(read(), { state: 'foreign', detail: `claimed by run ${engineId(7)}`, runId: engineId(7), engine: true, at });
  w.seed(7, liveClaim(engineId(8)));
  assert.deepStrictEqual(read(), { state: 'foreign', detail: `claimed by run ${engineId(8)}`, runId: engineId(8), engine: true, at }, 'an engine run id of another issue is still an engine run id');
  w.seed(7, liveClaim(engineId(7)));
  assert.deepStrictEqual(read(), { state: 'own', detail: `an engine claim of this machine (${engineId(7)})`, runId: engineId(7), at });
  w.seed(7, { runId: 5, claimedAt: at, ttlHours: 8760, host: 'machine-b' });
  assert.deepStrictEqual(read(), { state: 'foreign', detail: 'claimed by run 5', runId: null, engine: false, at }, 'a run id that is no string');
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
  const r = claim.releaseClaim({ github: g, slug: SLUG, number: 7, runId: engineId(7, '2026-11-30T110000'), reason: 'done', now: T0 + HOUR, host: HOST });
  assert.deepStrictEqual(r, { ok: true });
  const last = w.writes[w.writes.length - 1];
  assert.deepStrictEqual([last.createOnly, last.sha], [false, sha]);
  assert.strictEqual(JSON.parse(last.content).released, true);
  assert.deepStrictEqual(w.labels[w.labels.length - 1], { method: 'DELETE', number: 7, label: 'bot:in-progress' });
});

test('releaseClaim returns its failures, naming the one-year TTL, and throws only NoCredentialError; it never releases a claim that is not the engine\'s', () => {
  let w = world();
  w.seed(7, liveClaim('2026-11-30T100000-spec-1'));
  let r = claim.releaseClaim({ github: gh(w), slug: SLUG, number: 7, runId: 'x', reason: 'done', now: T0, host: HOST });
  assert.strictEqual(r.ok, false);
  assert.match(r.detail, /8760-hour/);
  assert.strictEqual(w.writes.length, 0);
  w = world();
  w.seed(7, liveClaim(engineId(7)));
  w.hook = (a) => (a.includes('PUT') ? bad('HTTP 502 Bad Gateway') : null);
  r = claim.releaseClaim({ github: gh(w), slug: SLUG, number: 7, runId: 'x', reason: 'done', now: T0, host: HOST });
  assert.deepStrictEqual([r.ok, /8760-hour/.test(r.detail)], [false, true]);
  // no credential is the setup's fault, not a release that failed: it goes on up for the caller's credential wait (#6457)
  w = world({ token: null });
  assert.throws(() => claim.releaseClaim({ github: gh(w), slug: SLUG, number: 7, runId: 'x', reason: 'done', now: T0, host: HOST }), (err) => err.name === 'NoCredentialError');
});

test('releaseClaim never tombstones a live engine claim of another machine, nor one of another issue, nor with no host', () => {
  for (const [seed, host] of [[liveClaim(engineId(7), 'machine-b'), HOST], [liveClaim(engineId(8)), HOST], [liveClaim(engineId(7)), '']]) {
    const w = world();
    w.seed(7, seed);
    const r = claim.releaseClaim({ github: gh(w), slug: SLUG, number: 7, runId: 'x', reason: 'done', now: T0, host });
    assert.strictEqual(r.ok, false, JSON.stringify(seed));
    assert.match(r.detail, /not the engine's/);
    assert.strictEqual(w.writes.length, 0);
  }
  const w = world();
  w.seed(7, liveClaim(engineId(7))); // an adopted claim holds an older id than the releasing run's, on the same host
  assert.strictEqual(claim.releaseClaim({ github: gh(w), slug: SLUG, number: 7, runId: engineId(7, '2026-11-30T120000'), reason: 'done', now: T0, host: HOST }).ok, true);
  assert.strictEqual(w.writes.length, 1);
});

test('NoCredentialError says only what was observed', () => {
  const msg = (w) => { try { gh(w).token(); } catch (e) { return e.message; } return null; };
  assert.match(msg(world({ token: null })), /keychain has no item/); // exit 44
  assert.match(msg(world({ token: '\n' })), /empty value/);
  const w = world();
  const real = w.exec;
  w.exec = (file, a, o) => (file === '/usr/bin/security' ? { code: null, signal: null, stdout: '', stderr: '', error: 'ETIMEDOUT' } : real(file, a, o));
  const m = msg(w);
  assert.match(m, /could not be read \(ETIMEDOUT\)/);
  assert.doesNotMatch(m, /has no item/);
});

test('claimIssue, readClaim and releaseClaim check the slug before anything else', () => {
  const w = world();
  for (const slug of [undefined, 'nope', 'a/../b']) {
    assert.throws(() => claim.claimIssue({ github: gh(w), slug, number: 7, runId: 'x', now: T0, host: HOST }), (e) => e instanceof claim.GithubError, String(slug));
    assert.throws(() => claim.readClaim({ github: gh(w), slug, number: 7, host: HOST, now: T0 }), (e) => e instanceof claim.GithubError && /is not owner\/name/.test(e.message), String(slug));
    // releaseClaim never throws: the refusal is its returned detail, and no call was made
    const r = claim.releaseClaim({ github: gh(w), slug, number: 7, runId: 'x', reason: 'done', now: T0, host: HOST });
    assert.strictEqual(r.ok, false, String(slug));
    assert.match(r.detail, /is not owner\/name/, String(slug));
  }
  assert.strictEqual(w.calls.length, 0);
});

test('fileAtMain refuses a path with an empty, . or .. segment or a leading slash, and prints one line', () => {
  const w = world();
  w.files.set('a.md', { text: 'x', sha: 'a'.repeat(40) });
  for (const p of ['', '/a.md', 'a//b', './a.md', '../a.md', 'a/../b', 'a/.', undefined, 5]) {
    assert.throws(() => gh(w).fileAtMain(SLUG, p), (e) => e instanceof claim.GithubError, String(p));
  }
  // the repository is checked first: a bad slug with a bad path names the slug
  for (const slug of ['nope', 'a/../b', undefined]) assert.throws(() => gh(w).fileAtMain(slug, ''), (e) => e instanceof claim.GithubError && /is not owner\/name/.test(e.message), String(slug));
  assert.strictEqual(w.calls.length, 0);
  w.hook = (a) => (/\/contents\//.test(a[0]) ? bad('HTTP 500') : null);
  assert.throws(() => gh(w).fileAtMain(SLUG, 'x\n\u001b[31my.md'), (e) => !/[\x00-\x1f]/.test(e.message));
});

test('fileAtMain refuses an answer that is not the file\'s text: a directory, a link, a file too large for the contents API, a missing field', () => {
  const w = world();
  const file = { type: 'file', encoding: 'base64', content: Buffer.from('x').toString('base64'), sha: 'a'.repeat(40) };
  const answer = (j) => { w.hook = (a) => (/\/contents\/doc\.md\?ref=/.test(a[0]) ? ok(j) : null); };
  answer(JSON.stringify(file));
  assert.deepStrictEqual(gh(w).fileAtMain(SLUG, 'doc.md'), { text: 'x', sha7: 'aaaaaaa' }); // the control: the same answer, whole
  const without = (k) => { const { [k]: _gone, ...rest } = file; return rest; };
  for (const [what, j] of [
    ['a directory listing', [file]],
    ['null', null],
    ['a directory', { ...file, type: 'dir' }],
    ['a symlink', { ...file, type: 'symlink' }],
    ['a submodule', { ...file, type: 'submodule' }],
    ['a file over 1 MB: encoding none, empty content', { ...file, encoding: 'none', content: '' }],
    ['no encoding', without('encoding')],
    ['no content', without('content')],
    ['content that is not text', { ...file, content: 5 }],
    ['no blob id', without('sha')],
    ['a blob id that is not text', { ...file, sha: 5 }],
  ]) {
    answer(JSON.stringify(j));
    assert.throws(() => gh(w).fileAtMain(SLUG, 'doc.md'), (e) => e instanceof claim.GithubError && /doc\.md/.test(e.message), what);
  }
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
  g.gitEnv({ call: 'git fetch' });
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
    assert.throws(() => gh(w, extra).api(['user'], 'read the repository'), claim.NoCredentialError);
  }
  assert.throws(() => go(world({ token: null }), gh(world({ token: null }))), claim.NoCredentialError); // a claim does not turn it into a result
});

test('the token is trimmed', () => {
  assert.strictEqual(gh(world({ token: `  ${TOKEN}\n\n` })).token(), TOKEN);
});

const AMBIENT = { GH_TOKEN: 'ambient1', GITHUB_TOKEN: 'ambient2', GH_ENTERPRISE_TOKEN: 'ambient3', GITHUB_ENTERPRISE_TOKEN: 'ambient4', GH_HOST: 'ghe.example.test', GH_REPO: 'other/repo', PATH: '/bin' };
const noAmbient = (env) => !Object.values(env).some((v) => String(v).startsWith('ambient')) && !('GH_REPO' in env) && !('GITHUB_TOKEN' in env);

test('the engine\'s token wins over an ambient one in every call, the ambient host and repository never reach a child, and git gets the token only as GIT_CONFIG env', () => {
  const w = world();
  w.issues.set(`${SLUG}#7`, { number: 7, title: 'T', body: '', state: 'OPEN', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { totalCount: 0, nodes: [] } });
  const g = gh(w, { env: AMBIENT });
  go(w, g);
  g.issue(SLUG, 7);
  assert.strictEqual(g.host, 'github.com');
  assert.ok(w.calls.length >= 5);
  for (const c of w.calls) assert.ok(noAmbient(c.env), `${c.file} ${c.args[0]} carries an ambient value`); // the security call included
  const ghCalls = w.calls.filter((c) => c.file === 'gh');
  for (const c of ghCalls) {
    assert.strictEqual(c.env.GH_TOKEN, TOKEN);
    assert.strictEqual(c.env.GH_ENTERPRISE_TOKEN, undefined);
    assert.strictEqual(c.env.GH_HOST, 'github.com');
    assert.deepStrictEqual(c.args.slice(0, 3), ['api', '--hostname', 'github.com']);
  }
  assert.strictEqual(AMBIENT.GH_TOKEN, 'ambient1'); // the caller's env is not written
});

test('the token variable fits the host: GH_TOKEN for github.com and *.ghe.com, GH_ENTERPRISE_TOKEN for a server', () => {
  for (const [host, name, other] of [['github.com', 'GH_TOKEN', 'GH_ENTERPRISE_TOKEN'], ['acme.ghe.com', 'GH_TOKEN', 'GH_ENTERPRISE_TOKEN'], ['ghe.example.test', 'GH_ENTERPRISE_TOKEN', 'GH_TOKEN']]) {
    const w = world();
    const g = gh(w, { env: AMBIENT, host });
    g.api(['user'], 'read the repository');
    const c = w.calls.find((x) => x.file === 'gh');
    assert.strictEqual(c.env[name], TOKEN, host);
    assert.strictEqual(c.env[other], undefined, host);
    assert.strictEqual(c.env.GH_HOST, host);
    assert.deepStrictEqual(c.args.slice(0, 3), ['api', '--hostname', host]);
    assert.strictEqual(g.host, host);
  }
});

test('createGithub needs the repository\'s host and refuses a missing, empty or malformed one', () => {
  const w = world();
  for (const host of [undefined, null, '', '  ', 'a/b', 'a b', 5]) {
    assert.throws(() => claim.createGithub({ exec: w.exec, env: {}, platform: 'darwin', host }), (e) => e instanceof claim.GithubError, String(host));
  }
  assert.throws(() => claim.createGithub({ exec: w.exec, env: {}, platform: 'darwin' }), claim.GithubError);
});

test('gitEnv drops every ambient GIT_* variable, scopes the header to the host, empties credential.helper and never prompts', () => {
  const w = world();
  const env = { ...AMBIENT, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c', GIT_ASKPASS: '/x', GIT_DIR: '/y', HOME: '/h' };
  const e = gh(w, { env, host: 'ghe.example.test' }).gitEnv({ call: 'git fetch' });
  assert.deepStrictEqual(Object.keys(e).filter((k) => k.startsWith('GIT_')).sort(), ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_KEY_1', 'GIT_CONFIG_VALUE_0', 'GIT_CONFIG_VALUE_1', 'GIT_TERMINAL_PROMPT']);
  assert.deepStrictEqual([e.GIT_CONFIG_COUNT, e.GIT_CONFIG_KEY_0, e.GIT_CONFIG_KEY_1, e.GIT_CONFIG_VALUE_1, e.GIT_TERMINAL_PROMPT], ['2', 'http.https://ghe.example.test/.extraheader', 'credential.helper', '', '0']);
  assert.strictEqual(e.GIT_CONFIG_VALUE_0, `Authorization: Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`);
  assert.ok(noAmbient(e) && !('GH_HOST' in e));
  assert.strictEqual(e.HOME, '/h'); // non-GIT_ variables stay
});

test('a GithubError never contains the token, even when the tool printed it', () => {
  const b64 = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  const w = world();
  w.hook = () => bad(`HTTP 500: bad credentials ${TOKEN} / ${b64}`);
  const g = gh(w);
  const r = g.api(['user'], 'read the repository');
  assert.ok(!r.error.includes(TOKEN) && !r.error.includes(b64), r.error);
  for (const call of [() => g.issue(SLUG, 7), () => g.defaultBranch(SLUG), () => g.fileAtMain(SLUG, 'a.md'), () => g.listBranches(SLUG, 'x')]) {
    assert.throws(call, (e) => e instanceof claim.GithubError && !e.message.includes(TOKEN) && !e.message.includes(b64) && !e.stack.includes(TOKEN));
  }
  assert.strictEqual(g.scrub(`a ${TOKEN} b`), 'a *** b');
  // a failure that left the token in stdout is scrubbed too
  w.hook = () => ({ code: 1, signal: null, stdout: `x ${TOKEN}`, stderr: '', error: 'exited with 1' });
  assert.ok(!gh(w).api(['user'], 'read the repository').error.includes(TOKEN));
});

test('a nonexistent issue, and a pull request number, are a 404 GithubError; a missing repository is a different named case', () => {
  const w = world();
  for (const n of [99999999, 12]) { // 12 stands for a pull request: GraphQL's issue() resolves it no more than a missing number
    assert.throws(() => gh(w).issue(SLUG, n), (e) => e instanceof claim.GithubError && e.status === 404 && /no such issue/.test(e.message), String(n));
  }
  w.noRepo = true;
  assert.throws(() => gh(w).issue(SLUG, 7), (e) => e instanceof claim.GithubError && e.status !== 404 && e.failure === 'repository-not-found' && /repository/.test(e.message));
  w.noRepo = false;
  w.hook = () => bad('HTTP 502 Bad Gateway');
  assert.throws(() => gh(w).issue(SLUG, 7), (e) => e.status === null && e.failure === 'network-failure'); // a transport failure stays one
});

// A failed graphql call as gh gives it: exit 1, the whole answer on stdout, gh's own line on stderr.
const gql = (stdout, stderr = '', code = 1) => ({ code, signal: null, stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout), stderr, error: code === 0 ? null : `exited with ${code}` });
const partialIssue = (body) => ({ number: 7, title: 'T', body, state: 'OPEN', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: null });
const issueError = (w) => { try { gh(w).issue(SLUG, 7); } catch (e) { return e; } return assert.fail('issue() did not throw'); };
const answering = (w, r) => { w.hook = (a) => (a[0] === 'graphql' ? r : null); return w; };

test('issue() reads a GraphQL failure from stdout\'s error entries: only NOT_FOUND at exactly repository,issue is a missing issue', () => {
  const quote = 'Could not resolve to an Issue with the number of 1. "path":["repository","issue"] HTTP 404 Not Found'; // the issue's own body
  const data = { repository: { issue: partialIssue(quote) } };
  for (const [what, errors, failure] of [
    ['FORBIDDEN at the issue path', [{ type: 'FORBIDDEN', path: ['repository', 'issue'], message: 'Resource not accessible by personal access token' }], 'permission-denied'],
    ['INSUFFICIENT_SCOPES', [{ type: 'INSUFFICIENT_SCOPES', path: ['repository'], message: 'Your token has not been granted the required scopes' }], 'permission-denied'],
    ['an untyped error at the issue path', [{ path: ['repository', 'issue'], message: 'Something went wrong while executing your query' }], 'network-failure'],
    ['a typed error that is not NOT_FOUND', [{ type: 'SERVICE_UNAVAILABLE', path: ['repository', 'issue'], message: 'Service unavailable' }], 'network-failure'],
    ['a partial error below the issue, the body quoting the missing-issue text', [{ path: ['repository', 'issue', 'blockedBy'], message: 'Something went wrong' }], 'network-failure'],
    ['NOT_FOUND below the issue, not at it', [{ type: 'NOT_FOUND', path: ['repository', 'issue', 'blockedBy'], message: 'Could not resolve to an Issue with the number of 9.' }], 'network-failure'],
    ['NOT_FOUND at another path of the same length', [{ type: 'NOT_FOUND', path: ['repository', 'label'], message: 'Could not resolve to a Label' }], 'network-failure'],
    ['NOT_FOUND at another root of the same length', [{ type: 'NOT_FOUND', path: ['organization', 'issue'], message: 'Could not resolve to an Organization' }], 'network-failure'],
    ['NOT_FOUND with no path', [{ type: 'NOT_FOUND', message: 'Could not resolve to an Issue with the number of 9.' }], 'network-failure'],
  ]) {
    const e = issueError(answering(world(), gql({ data, errors }, `gh: ${errors[0].message}`)));
    assert.ok(e instanceof claim.GithubError, what);
    assert.deepStrictEqual([e.status, e.failure], [null, failure], what);
    assert.ok(!/HTTP 404|Not Found/.test(e.message) && !/[\x00-\x1f]/.test(e.message), `${what}: ${e.message}`);
  }
  // NOT_FOUND at exactly repository,issue stays the missing issue even beside another entry, and the repository's own is its own case
  assert.strictEqual(issueError(answering(world(), gql({ data, errors: [{ type: 'FORBIDDEN', path: ['x'], message: 'm' }, { type: 'NOT_FOUND', path: ['repository', 'issue'], message: 'n' }] }))).status, 404);
  assert.strictEqual(issueError(answering(world(), gql({ data: null, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: 'n' }] }))).failure, 'repository-not-found');
});

test('issue() reads gh\'s own line on stderr as text only when stdout holds no error entry, and never reads stdout as text', () => {
  const missing = 'gh: Could not resolve to an Issue with the number of 6429.';
  const e1 = issueError(answering(world(), gql('', missing)));
  assert.deepStrictEqual([e1.status, e1.failure], [404, null]);
  const e2 = issueError(answering(world(), gql('', 'gh: Could not resolve to a Repository with the name \'acme/widgets\'.')));
  assert.deepStrictEqual([e2.status, e2.failure], [null, 'repository-not-found']);
  // the same words, or "HTTP 404", in an answer that carries the issue's own text: not a missing issue
  const quote = 'Could not resolve to an Issue with the number of 1. Could not resolve to a Repository. HTTP 404 Not Found';
  for (const stdout of [{ data: { repository: { issue: partialIssue(quote) } } }, quote, { message: quote }]) {
    const e = issueError(answering(world(), gql(stdout, 'gh: HTTP 502 Bad Gateway')));
    assert.deepStrictEqual([e.status, e.failure], [null, 'network-failure'], JSON.stringify(stdout));
  }
  // a 401 is the credential fault (AC17 wins over AC1: one fault wherever it falls)
  assert.throws(() => gh(answering(world(), gql({ message: 'Bad credentials', status: '401' }, 'gh: Bad credentials (HTTP 401)'))).issue(SLUG, 7), (e) => e.name === 'NoCredentialError');
  const e4 = issueError(answering(world(), { code: null, signal: null, stdout: '', stderr: '', error: 'ENOENT' }));
  assert.strictEqual(e4.failure, 'gh-absent');
});

test('issue() reads an endpoint-level HTTP 404 (a wrong but well-formed host) as a failed read, not a missing issue', () => {
  const e = issueError(answering(world(), gql('', 'gh: Not Found (HTTP 404)')));
  assert.deepStrictEqual([e.status, e.failure], [null, 'network-failure']);
});

test('issue() with exit 0 and no issue and no error entry is a failed read, not a missing issue', () => {
  const e = issueError(answering(world(), gql({ data: { repository: { issue: null } } }, '', 0)));
  assert.ok(e instanceof claim.GithubError);
  assert.deepStrictEqual([e.status, e.failure, /answered without the issue/.test(e.message)], [null, null, true]);
});

test('issue() scrubs the token from an error entry\'s message', () => {
  const w = answering(world(), gql({ data: null, errors: [{ type: 'X', path: ['repository'], message: `bad credentials ${TOKEN}` }] }));
  const e = issueError(w);
  assert.ok(e.message.includes('bad credentials') && !e.message.includes(TOKEN), e.message);
});

test('a failed read is a named GithubError carrying status and failure', () => {
  const w = world();
  assert.throws(() => gh(w).issue(SLUG, 7), (e) => e instanceof claim.GithubError && e.status === 404 && /issue acme\/widgets#7/.test(e.message));
  w.hook = () => bad('HTTP 403 Forbidden');
  assert.throws(() => gh(w).defaultBranch(SLUG), (e) => e instanceof claim.GithubError && e.failure === 'permission-denied');
  assert.throws(() => gh(w).issue('not a slug', 7), claim.GithubError);
  assert.throws(() => gh(w).issue('a/../b', 7), claim.GithubError);
});

test('issue() returns author: the login, or null when GitHub has none; issue returns title, body, labels, state, parent, sub-issue count and blockedBy', () => {
  const w = world();
  w.issues.set(`${SLUG}#7`, {
    number: 7, title: 'T', body: 'B', state: 'OPEN', author: { login: 'octo' }, labels: { nodes: [{ name: 'ready' }, { name: 'size:low' }] }, parent: { number: 3, title: 'Order', body: 'OB' },
    subIssues: { totalCount: 2 }, blockedBy: { totalCount: 1, nodes: [{ number: 9, state: 'OPEN', repository: { nameWithOwner: SLUG } }] },
  });
  assert.deepStrictEqual(gh(w).issue(SLUG, 7), {
    number: 7, title: 'T', body: 'B', state: 'OPEN', author: 'octo', labels: ['ready', 'size:low'], parent: 3, order: { number: 3, title: 'Order', body: 'OB' }, subIssues: 2,
    blockedBy: { totalCount: 1, nodes: [{ number: 9, state: 'OPEN', repository: { nameWithOwner: SLUG } }] },
  });
  w.issues.set(`${SLUG}#8`, { number: 8, title: 'T', body: null, state: 'CLOSED', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { totalCount: 0, nodes: [] } });
  const i = gh(w).issue(SLUG, 8);
  assert.deepStrictEqual([i.parent, i.order, i.subIssues, i.body, i.state, i.author], [null, null, 0, '', 'CLOSED', null]); // no author (a deleted account) reads null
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

test('fileSizeAtMain reads the contents API size, also for a file whose content GitHub leaves out', () => {
  const w = world({ defaultBranch: 'trunk' });
  const g = gh(w);
  const answer = (j) => { w.hook = (a) => (/\/contents\/big\.md\?ref=/.test(a[0]) ? ok(JSON.stringify(j)) : null); };
  answer({ type: 'file', size: 10007358, encoding: 'none', content: '' });
  assert.deepStrictEqual(g.fileSizeAtMain(SLUG, 'big.md'), { size: 10007358 });
  assert.ok(w.calls.some((c) => c.args.includes(`repos/${SLUG}/contents/big.md?ref=trunk`)));
  answer({ type: 'file' });
  assert.deepStrictEqual(g.fileSizeAtMain(SLUG, 'big.md'), { size: null });
  answer({ type: 'file', size: '12' });
  assert.deepStrictEqual(g.fileSizeAtMain(SLUG, 'big.md'), { size: null });
  w.hook = (a) => (/\/contents\//.test(a[0]) ? bad('HTTP 404 Not Found') : null);
  assert.strictEqual(g.fileSizeAtMain(SLUG, 'big.md'), null);
  for (const j of [[{ type: 'file', size: 1 }], null, { type: 'dir' }, { type: 'symlink', size: 1 }]) {
    answer(j);
    assert.throws(() => g.fileSizeAtMain(SLUG, 'big.md'), (e) => e instanceof claim.GithubError && /is not a file/.test(e.message) && e.refusal === 'not-file', JSON.stringify(j));
  }
  const before = w.calls.length;
  for (const p of ['', './a', 'a/../b', 'a//b', '/a', undefined]) assert.throws(() => g.fileSizeAtMain(SLUG, p), (e) => e instanceof claim.GithubError && /is not a path inside the repository/.test(e.message) && e.refusal === 'path', String(p));
  assert.strictEqual(w.calls.length, before);
});

test('listBranches returns the names under a prefix without refs/heads/', () => {
  const w = world({ branches: ['claude-tweaks/a-1', 'claude-tweaks/b-2', 'other'] });
  assert.deepStrictEqual(gh(w).listBranches(SLUG, 'claude-tweaks/'), ['claude-tweaks/a-1', 'claude-tweaks/b-2']);
  assert.deepStrictEqual(gh(w).listBranches(SLUG, 'zzz'), []);
});

test('with child_process\'s start functions replaced by ones that throw, the reads and the claim run through the fake exec, each gh call carrying GH_TOKEN', () => {
  const names = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
  const saved = Object.fromEntries(names.map((n) => [n, cp[n]]));
  const inLib = (k) => k.startsWith(LIB);
  // the evicted modules are put back after, so a later lazy require loads the instances the rest of this file holds
  const stash = Object.keys(require.cache).filter(inLib).map((k) => [k, require.cache[k]]);
  const clear = () => { for (const k of Object.keys(require.cache)) if (inLib(k)) delete require.cache[k]; };
  try {
    for (const n of names) cp[n] = () => { throw new Error(`the engine started a process itself: ${n}`); };
    clear();
    const fresh = require(path.join(LIB, 'engine', 'claim'));
    const w = world();
    w.issues.set(`${SLUG}#7`, { number: 7, title: 'T', body: 'B', state: 'OPEN', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { totalCount: 0, nodes: [] } });
    w.files.set('a.md', { text: 'x', sha: 'a'.repeat(40) });
    const g = fresh.createGithub({ exec: w.exec, env: { GH_TOKEN: 'ambient' }, platform: 'darwin', host: 'github.com' });
    g.issue(SLUG, 7); g.fileAtMain(SLUG, 'a.md'); g.listBranches(SLUG, 'x');
    assert.strictEqual(fresh.claimIssue({ github: g, slug: SLUG, number: 7, runId: engineId(7), now: T0, host: HOST }).ok, true);
    fresh.releaseClaim({ github: g, slug: SLUG, number: 7, runId: engineId(7), reason: 'done', now: T0, host: HOST });
    const ghCalls = w.calls.filter((c) => c.file === 'gh');
    assert.ok(ghCalls.length >= 8);
    assert.ok(ghCalls.every((c) => c.env.GH_TOKEN === TOKEN));
  } finally {
    for (const n of names) cp[n] = saved[n];
    clear();
    for (const [k, m] of stash) require.cache[k] = m;
  }
});

test('exec.run refuses a call without an explicit env before starting anything', () => {
  const node = process.execPath;
  const marker = path.join(require('node:os').tmpdir(), `engine-no-env-${process.pid}`);
  require('node:fs').rmSync(marker, { force: true });
  for (const bad of [undefined, null, 'PATH=/bin', 5, [], ['PATH=/bin']]) { // an array is an object too: it is no env
    assert.throws(() => run(node, ['-e', `require("fs").writeFileSync(${JSON.stringify(marker)}, "x")`], bad === undefined ? {} : { env: bad }), TypeError, String(bad));
  }
  assert.throws(() => run(node, []), TypeError);
  const started = require('node:fs').existsSync(marker);
  require('node:fs').rmSync(marker, { force: true });
  assert.strictEqual(started, false);
});

test('exec.run: never throws, never inherits stdin, reports the exit and the failure', () => {
  const node = process.execPath;
  const runE = (f, a, o = {}) => run(f, a, { env: { PATH: process.env.PATH }, ...o });
  const readStdin = 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write("["+s+"]"))';
  assert.deepStrictEqual(runE(node, ['-e', readStdin]), { code: 0, signal: null, stdout: '[]', stderr: '', error: null });
  assert.strictEqual(runE(node, ['-e', readStdin], { input: 'abc' }).stdout, '[abc]');
  const exit3 = runE(node, ['-e', 'process.stderr.write("oops");process.stdout.write("out");process.exit(3)']);
  assert.deepStrictEqual([exit3.code, exit3.stdout, exit3.stderr, exit3.error], [3, 'out', 'oops', 'exited with 3']);
  const missing = runE('/nonexistent/binary-for-engine-test', []);
  assert.deepStrictEqual([missing.code, missing.error], [null, 'ENOENT']);
  const slow = runE(node, ['-e', 'setTimeout(()=>{},5000)'], { timeoutMs: 150 });
  assert.deepStrictEqual([slow.code, slow.error], [null, 'ETIMEDOUT']);
  assert.strictEqual(runE(node, ['-e', 'process.stdout.write(process.env.ENGINE_T)'], { env: { ENGINE_T: 'v', PATH: process.env.PATH } }).stdout, 'v');
  assert.strictEqual(runE(node, ['-e', 'process.stdout.write(process.cwd())'], { cwd: __dirname }).stdout, __dirname);
  const big = runE(node, ['-e', 'process.stdout.write("x".repeat(5000))'], { maxBuffer: 100 });
  assert.notStrictEqual(big.error, null);
});

// The hub credential (#6457): the client picks its token before every call, from the hub's token file of its one repository
// or from the keychain, as github-identity.json in the engine's folder says.
const fs = require('node:fs');
const os = require('node:os');
const { readText } = require('../../helpers/read-skill');
const { chmodDenialSkip } = require('../../helpers/root');
const identity = require(path.join(LIB, 'engine', 'identity'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const pulls = require(path.join(LIB, 'engine', 'pulls'));
const ws = require(path.join(LIB, 'engine', 'workspace'));

const WIN = process.platform === 'win32';
const HUB_TOKEN = 'example-hub-token-not-real-0001';
const HUB_TOKEN_2 = 'example-hub-token-not-real-0002';
const HUB_NOW = Date.parse('2026-12-09T12:00:00Z');
const HUB_HOST = 'github.com';
const b64Of = (t) => Buffer.from(`x-access-token:${t}`).toString('base64');
const EXAMPLES = path.join(LIB, '..', '..', 'engine', 'examples');
const example = (name) => JSON.parse(readText(path.join(EXAMPLES, name)));
const hubDirs = [];
test.after(() => { for (const d of hubDirs) fs.rmSync(d, { recursive: true, force: true }); });
const hubTmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-claim-hub-'))); hubDirs.push(d); return d; };

const tokenObject = (extra = {}) => ({
  ...example('github-token.json'), host: HUB_HOST, repo: SLUG, login: 'example-app[bot]', token: HUB_TOKEN, expiresAt: '2026-12-09T13:00:00Z', ...extra,
});
// Writes the token file of `slug`; `text` replaces the JSON, `change` edits the object first.
function writeTokenFile(dir, { slug = SLUG, change = (o) => o, text, mode = 0o600, ...extra } = {}) {
  const file = paths.tokenFile(dir, HUB_HOST, slug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text !== undefined ? text : JSON.stringify(change(tokenObject({ repo: slug, ...extra }))), { mode });
  fs.chmodSync(file, mode);
  return file;
}
const writeIdentityFile = (dir) => fs.writeFileSync(paths.identityFile(dir), JSON.stringify(example('github-identity.json')), { mode: 0o600 });

// A client over a temp engine folder and a recording exec that answers gh and git and throws on any other process (the
// keychain's /usr/bin/security among them). `token`: the token file's token, `file`: its other fields or null for no file,
// `identity`: false for no github-identity.json (the keychain chosen).
function hubClient({ token = HUB_TOKEN, file = {}, identity: chosen = true, slug = SLUG, answer = null, onCall } = {}) {
  const dir = hubTmp();
  if (chosen) writeIdentityFile(dir);
  fs.writeFileSync(path.join(dir, 'repositories.json'), JSON.stringify([SLUG, 'acme/gadgets']));
  if (file !== null) writeTokenFile(dir, { token, ...file });
  const calls = [];
  const exec = (f, args, o = {}) => {
    calls.push({ file: f, args, env: o.env });
    if (f === 'gh') {
      const a = args.slice(3);
      const hooked = answer && answer(a, o);
      if (hooked) return hooked;
      if (a[0] === 'user') return ok(JSON.stringify({ login: 'from-the-user-call' }));
      return ok('{}');
    }
    if (f === 'git') return ok('');
    throw new Error(`unexpected ${f} ${args.join(' ')}`);
  };
  const github = claim.createGithub({ exec, env: {}, platform: 'darwin', host: HUB_HOST, slug, dir, now: () => new Date(HUB_NOW), ...(onCall ? { onCall } : {}) });
  return { dir, calls, exec, github };
}
const thrown = (fn) => { try { fn(); } catch (err) { return err; } return null; };

test('AC1.1, AC1.2: with no identity file no file under github-tokens/ is read and every call carries the keychain token', () => {
  const dir = hubTmp();
  writeTokenFile(dir); // a valid hub token, planted: the keychain is chosen, so it must not be read
  const w = world();
  w.issues.set(`${SLUG}#7`, { number: 7, title: 'T', body: '', state: 'OPEN', labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { totalCount: 0, nodes: [] } });
  const g = claim.createGithub({ exec: w.exec, env: {}, platform: 'darwin', host: HUB_HOST, slug: SLUG, dir, now: () => new Date(HUB_NOW) });
  const seen = [];
  const saved = { readFileSync: fs.readFileSync, lstatSync: fs.lstatSync };
  fs.readFileSync = function (p, ...rest) { seen.push(String(p)); return saved.readFileSync.call(this, p, ...rest); };
  fs.lstatSync = function (p, ...rest) { seen.push(String(p)); return saved.lstatSync.call(this, p, ...rest); };
  try {
    g.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue');
    g.issue(SLUG, 7);
    g.gitEnv({ call: 'git fetch' });
  } finally {
    Object.assign(fs, saved);
  }
  assert.ok(seen.length > 0, 'the identity file was looked for'); // the control: the wrapper sees the reads
  assert.deepStrictEqual(seen.filter((p) => p.includes('github-tokens')), []);
  const ghCalls = w.calls.filter((c) => c.file === 'gh');
  assert.strictEqual(ghCalls.length, 2);
  for (const c of ghCalls) assert.strictEqual(c.env.GH_TOKEN, TOKEN);
  assert.strictEqual(g.source(), 'keychain');
  assert.strictEqual(w.calls.filter((c) => c.file === '/usr/bin/security').length, 1); // read once per process
});

test('AC2.1, AC2.2, AC2.3: the hub\'s token reaches gh in the env and git in GIT_CONFIG_*, in no argv, with no security call', () => {
  const h = hubClient();
  assert.strictEqual(h.github.source(), 'hub');
  h.github.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue');
  const e = h.github.gitEnv({ call: 'git fetch' });
  const gh1 = h.calls.find((c) => c.file === 'gh');
  assert.strictEqual(gh1.env.GH_TOKEN, HUB_TOKEN);
  assert.strictEqual(gh1.env.GH_HOST, HUB_HOST);
  assert.strictEqual(e.GIT_CONFIG_KEY_0, `http.https://${HUB_HOST}/.extraheader`);
  const header = /^Authorization: Basic (.+)$/.exec(e.GIT_CONFIG_VALUE_0);
  assert.ok(header, e.GIT_CONFIG_VALUE_0);
  assert.strictEqual(Buffer.from(header[1], 'base64').toString('utf8'), `x-access-token:${HUB_TOKEN}`);
  for (const c of h.calls) assert.ok(![c.file, ...c.args].join('\u0000').includes(HUB_TOKEN), `argv of ${c.file} carries the token`);
  assert.deepStrictEqual(h.calls.filter((c) => c.file === '/usr/bin/security'), []);
  // a local call's environment carries no credential and picks nothing: it works with no token file at all
  const local = hubClient({ file: null }).github.gitEnv({ remote: false });
  assert.deepStrictEqual(Object.keys(local).filter((k) => k.startsWith('GIT_')), ['GIT_TERMINAL_PROMPT']);
});

const HUB_CLOSED = [
  ['AC3.1', 'missing', () => {}],
  ['AC3.2', 'unparseable', (d) => writeTokenFile(d, { text: '{' })],
  ['AC3.3', 'other-repository', (d) => writeTokenFile(d, { change: (o) => ({ ...o, repo: 'acme/gadgets' }) })],
  ['AC3.4', 'no-login', (d) => writeTokenFile(d, { change: (o) => { delete o.login; return o; } })],
  ['AC3.5', 'mode', (d) => writeTokenFile(d, { mode: 0o644 }), WIN],
  ['AC3.6', 'expiring', (d) => writeTokenFile(d, { expiresAt: '2026-12-09T12:01:30Z' })],
  ['AC3.7', 'beyond', (d) => writeTokenFile(d, { change: (o) => ({ ...o, permissions: { ...o.permissions, administration: 'write' } }) })],
  ['AC3.8', 'other-host', (d) => writeTokenFile(d, { change: (o) => ({ ...o, host: 'acme.ghe.com' }) })],
];
test('AC3.1, AC3.2, AC3.3, AC3.4, AC3.5, AC3.6, AC3.7, AC3.8: with the hub chosen each refusal throws NoCredentialError before any child starts, with its own words', async (t) => {
  for (const [ac, reason, arrange, skip] of HUB_CLOSED) {
    await t.test(`${ac} ${reason}`, { skip: skip && 'file modes are POSIX' }, () => {
      const h = hubClient({ file: null });
      arrange(h.dir);
      const want = identity.tokenFor(h.dir, { host: HUB_HOST, slug: SLUG, now: HUB_NOW }).none;
      assert.strictEqual(want.reason, reason);
      for (const call of [() => h.github.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue'), () => h.github.issue(SLUG, 7), () => h.github.gitEnv({ call: 'git fetch' }), () => h.github.token(), () => h.github.listBranches(SLUG, 'item/')]) {
        const err = thrown(call);
        assert.ok(err instanceof claim.NoCredentialError, `${reason}: ${err && err.message}`);
        assert.strictEqual(err.message, want.text);
        assert.strictEqual(err.agent, want.agent);
        assert.strictEqual(err.noItem, false);
        if (reason === 'expiring') assert.strictEqual(err.failedExpiresAt, '2026-12-09T12:01:30Z');
      }
      assert.deepStrictEqual(h.calls, []);
    });
  }
});

test('AC4.1: a token file replaced between two calls is used by the second, and scrub hides both tokens', () => {
  const h = hubClient();
  h.github.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue');
  writeTokenFile(h.dir, { token: HUB_TOKEN_2 });
  h.github.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue');
  assert.deepStrictEqual(h.calls.map((c) => c.env.GH_TOKEN), [HUB_TOKEN, HUB_TOKEN_2]);
  assert.strictEqual(h.github.scrub(`a ${HUB_TOKEN} b ${HUB_TOKEN_2}`), 'a *** b ***');
  assert.strictEqual(h.github.scrub(`${b64Of(HUB_TOKEN)} ${encodeURIComponent(HUB_TOKEN_2)}`), '*** ***');
});

test('AC5.1, AC5.2: on the hub path login() is the file\'s login and no user call is made; on the keychain path the user call is made', () => {
  const h = hubClient();
  assert.strictEqual(pulls.viewerLogin(h.github, SLUG), 'example-app[bot]');
  assert.strictEqual(h.github.login(), 'example-app[bot]');
  assert.deepStrictEqual(h.calls, []);
  const k = hubClient({ identity: false, file: {} });
  const w = world();
  w.hook = (a) => (a[0] === 'user' ? ok(JSON.stringify({ login: 'keychain-bot' })) : null);
  const g = claim.createGithub({ exec: w.exec, env: {}, platform: 'darwin', host: HUB_HOST, slug: SLUG, dir: k.dir, now: () => new Date(HUB_NOW) });
  assert.strictEqual(pulls.viewerLogin(g, SLUG), 'keychain-bot');
  assert.strictEqual(g.login(), 'keychain-bot'); // cached per client
  assert.deepStrictEqual(w.calls.filter((c) => c.file === 'gh').map((c) => c.args.slice(3)), [['user']]);
  // a user answer with no login is a named GithubError
  const w2 = world();
  w2.hook = (a) => (a[0] === 'user' ? ok('{}') : null);
  const err = thrown(() => claim.createGithub({ exec: w2.exec, env: {}, platform: 'darwin', host: HUB_HOST, slug: SLUG }).login());
  assert.ok(err instanceof claim.GithubError);
  assert.strictEqual(err.message, 'the engine\'s own account: GitHub reported no login');
});

test('AC16.1: a token file lacking checks is used for the call', () => {
  const h = hubClient({ file: { change: (o) => { const p = { ...o.permissions }; delete p.checks; return { ...o, permissions: p }; } } });
  assert.strictEqual(h.github.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue').failure, null);
  assert.strictEqual(h.calls[0].env.GH_TOKEN, HUB_TOKEN);
});

test('AC21.1: a client made for acme/widgets refuses a call naming acme/gadgets before any child starts, on both paths', () => {
  for (const chosen of [true, false]) {
    const h = hubClient({ identity: chosen });
    const other = 'repository: this client is for acme/widgets; the call names acme/gadgets';
    for (const call of [
      () => h.github.api(['repos/acme/gadgets/issues/1'], 'read an issue'),
      () => h.github.api(['/repos/acme/gadgets/issues/1'], 'read an issue'), // gh accepts the leading slash
      () => h.github.api(['--method', 'POST', 'repos/acme/gadgets/issues', '-f', 'title=x', '-f', 'body=y'], 'file an issue'),
      () => h.github.api(['graphql', '-f', 'query=q', '-f', 'owner=acme', '-f', 'name=gadgets'], 'read an issue'),
      () => h.github.issue('acme/gadgets', 1),
      () => h.github.defaultBranch('acme/gadgets'),
      () => h.github.fileAtMain('acme/gadgets', 'a.md'),
      () => h.github.listBranches('acme/gadgets', 'item/'),
    ]) {
      const err = thrown(call);
      assert.ok(err instanceof claim.GithubError, String(err && err.message));
      assert.strictEqual(err.message, other);
    }
    assert.deepStrictEqual(h.calls, [], `identity ${chosen}`);
  }
  const h = hubClient();
  // through `for`, the call goes to a client of acme/gadgets, with acme/gadgets's token
  writeTokenFile(h.dir, { slug: 'acme/gadgets', token: HUB_TOKEN_2 });
  assert.strictEqual(h.github.for('acme/gadgets'), h.github.for('acme/gadgets'));
  assert.strictEqual(h.github.for(SLUG), h.github);
  h.github.for('acme/gadgets').api(['repos/acme/gadgets/issues/1'], 'read an issue');
  assert.deepStrictEqual(h.calls.map((c) => c.env.GH_TOKEN), [HUB_TOKEN_2]);
});

test('#6457 final review: on the keychain path another repository goes through its own client, and the keychain is read once per process by every client and router', () => {
  const w = world();
  const g = claim.createGithub({ exec: w.exec, env: {}, platform: 'darwin', host: HUB_HOST, slug: SLUG, dir: hubTmp(), now: () => new Date(HUB_NOW) });
  assert.strictEqual(thrown(() => g.api(['repos/acme/gadgets/issues/1/labels'], 'read the labels of an issue')).message, 'repository: this client is for acme/widgets; the call names acme/gadgets');
  assert.strictEqual(g.api(['repos/acme/widgets/issues/1/labels'], 'read the labels of an issue').failure, null);
  assert.strictEqual(g.for('acme/gadgets').api(['repos/acme/gadgets/issues/1/labels'], 'read the labels of an issue').failure, null);
  const dir = hubTmp();
  const router = claim.routeGithub({ host: HUB_HOST, make: (slug) => claim.createGithub({ exec: w.exec, env: {}, platform: 'darwin', host: HUB_HOST, slug, dir, now: () => new Date(HUB_NOW) }) });
  for (const slug of [SLUG, 'acme/gadgets', 'acme/sprockets']) router.api([`repos/${slug}/issues/1/labels`], 'read the labels of an issue');
  const ghCalls = w.calls.filter((c) => c.file === 'gh');
  assert.strictEqual(ghCalls.length, 5);
  for (const c of ghCalls) assert.strictEqual(c.env.GH_TOKEN, TOKEN);
  assert.strictEqual(w.calls.filter((c) => c.file === '/usr/bin/security').length, 1);
});

test('repoOfArgs finds the repository after a flag\'s value', () => {
  assert.strictEqual(claim.repoOfArgs(['--method', 'POST', 'repos/acme/gadgets/issues']), 'acme/gadgets');
  assert.strictEqual(claim.repoOfArgs(['-X', 'PATCH', '-H', 'Accept: x', 'repos/acme/gadgets/issues/1']), 'acme/gadgets');
  assert.strictEqual(claim.repoOfArgs(['repos/acme/gadgets/contents/a.md?ref=trunk']), 'acme/gadgets');
  assert.strictEqual(claim.repoOfArgs(['repos/acme/gadgets', '-q', '.default_branch']), 'acme/gadgets');
  assert.strictEqual(claim.repoOfArgs(['/repos/acme/gadgets/issues/1']), 'acme/gadgets');
  assert.strictEqual(claim.repoOfArgs(['graphql', '-f', 'query=q', '-F', 'owner=acme', '-f', 'name=gadgets', '-F', 'number=3']), 'acme/gadgets');
  assert.strictEqual(claim.repoOfArgs(['graphql', '-f', 'query=q', '-f', 'owner=acme']), null);
  assert.strictEqual(claim.repoOfArgs(['user']), null);
  assert.strictEqual(claim.repoOfArgs(['search/issues?q=x']), null);
  const made = [];
  const router = claim.routeGithub({ host: HUB_HOST, make: (slug) => { made.push(slug); return { api: (args, call) => ({ slug, args }) }; } });
  assert.strictEqual(router.api(['--method', 'POST', 'repos/acme/gadgets/issues', '-f', 'title=x'], 'file an issue').slug, 'acme/gadgets');
  assert.deepStrictEqual(made, ['acme/gadgets']);
});

test('a router sends fileSizeAtMain, like fileAtMain, to the client of the slug it is asked about', () => {
  const router = claim.routeGithub({ host: HUB_HOST, make: (slug) => ({ fileAtMain: (s, p) => ({ via: slug, read: 'file', p }), fileSizeAtMain: (s, p) => ({ via: slug, read: 'size', p }) }) });
  assert.deepStrictEqual(router.fileSizeAtMain('acme/gadgets', 'a.md'), { via: 'acme/gadgets', read: 'size', p: 'a.md' });
  assert.deepStrictEqual(router.fileAtMain('acme/widgets', 'b.md'), { via: 'acme/widgets', read: 'file', p: 'b.md' });
});

test('a router makes one client per repository and sends each call to the client of the repository it names; a call naming no repository on the hub path is NoCredentialError', () => {
  const dir = hubTmp();
  writeIdentityFile(dir);
  fs.writeFileSync(path.join(dir, 'repositories.json'), JSON.stringify([SLUG, 'acme/gadgets']));
  writeTokenFile(dir, { slug: SLUG, token: HUB_TOKEN });
  writeTokenFile(dir, { slug: 'acme/gadgets', token: HUB_TOKEN_2 });
  const calls = [];
  const exec = (f, args, o = {}) => {
    calls.push({ file: f, args, env: o.env });
    if (f !== 'gh') throw new Error(`unexpected ${f} ${args.join(' ')}`);
    if (args[3] === 'graphql') return ok(JSON.stringify({ data: { repository: { issue: { number: 1, title: '', body: '', state: 'OPEN', labels: { nodes: [] } } } } }));
    return ok('trunk\n');
  };
  const made = [];
  const router = claim.routeGithub({ host: HUB_HOST, make: (slug) => { made.push(slug); return claim.createGithub({ exec, env: {}, platform: 'darwin', host: HUB_HOST, slug, dir, now: () => new Date(HUB_NOW) }); } });
  assert.strictEqual(router.host, HUB_HOST);
  router.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue');
  router.issue('acme/gadgets', 1);
  router.defaultBranch('acme/widgets');
  router.listBranches('acme/gadgets', 'item/');
  assert.strictEqual(router.login('acme/gadgets'), 'example-app[bot]');
  assert.strictEqual(router.for('acme/widgets'), router.for('acme/widgets'));
  assert.deepStrictEqual(made, ['acme/widgets', 'acme/gadgets']); // one client per repository
  assert.deepStrictEqual(calls.map((c) => c.env.GH_TOKEN), [HUB_TOKEN, HUB_TOKEN_2, HUB_TOKEN, HUB_TOKEN_2]);
  // a call that names no repository (Review Focus 1): no keychain read, no child, the hub's own words
  const before = calls.length;
  for (const call of [() => router.api(['user'], 'read the repository'), () => router.api(['search/issues?q=x'], 'search issues'), () => router.token(), () => router.login()]) {
    const err = thrown(call);
    assert.ok(err instanceof claim.NoCredentialError, String(err && err.message));
    assert.strictEqual(err.message, 'the GitHub call names no repository, and a token from the hub is good for one repository only');
  }
  assert.strictEqual(calls.length, before);
  assert.deepStrictEqual(made, ['acme/widgets', 'acme/gadgets', null]);
  assert.throws(() => router.gitEnv({ call: 'git fetch' }), (e) => e instanceof claim.GithubError && e.message === 'repository: a router has no working copy');
  assert.strictEqual(router.scrub(`${HUB_TOKEN} ${HUB_TOKEN_2}`), '*** ***');
  // two files swapped, each naming the other (Review Focus 5): both refused, neither token is sent
  writeTokenFile(dir, { slug: SLUG, change: (o) => ({ ...o, repo: 'acme/gadgets', token: HUB_TOKEN_2 }) });
  writeTokenFile(dir, { slug: 'acme/gadgets', change: (o) => ({ ...o, repo: SLUG, token: HUB_TOKEN }) });
  const n = calls.length;
  for (const slug of [SLUG, 'acme/gadgets']) {
    const err = thrown(() => router.api([`repos/${slug}/issues/1/labels`], 'read the labels of an issue'));
    assert.ok(err instanceof claim.NoCredentialError, slug);
    assert.match(err.message, /cannot be used: it names another repository\./);
  }
  assert.strictEqual(calls.length, n);
});

// A real repository at `root/work` with one commit, a bare one it was pushed to, and the url the exec maps onto the bare one.
function realRepo(root) {
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const sh = (cwd, ...args) => {
    const r = run('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.invalid', '-c', 'init.defaultBranch=trunk', '-c', 'commit.gpgsign=false', ...args], { cwd, env });
    assert.strictEqual(r.code, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const bare = path.join(root, 'remote.git');
  fs.mkdirSync(bare);
  sh(bare, 'init', '--bare');
  const seed = path.join(root, 'seed');
  fs.mkdirSync(seed);
  sh(seed, 'init');
  fs.writeFileSync(path.join(seed, 'a.txt'), 'a\n');
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-m', 'seed');
  sh(seed, 'remote', 'add', 'origin', bare);
  sh(seed, 'push', 'origin', 'trunk');
  const url = `https://${HUB_HOST}/${SLUG}.git`;
  const calls = [];
  const exec = (f, args, o = {}) => {
    calls.push({ file: f, args, env: o.env });
    if (f !== 'git') throw new Error(`unexpected ${f} ${args.join(' ')}`);
    return run(f, ['-c', `url.${bare}.insteadOf=${url}`, ...args], { ...o, env: { ...o.env, HOME: root } });
  };
  return { exec, calls, seed, sh };
}

test('a local git call through workspace never picks a token', () => {
  const h = hubClient({ file: null }); // the hub chosen, no token file
  const repo = realRepo(h.dir);
  const head = repo.sh(repo.seed, 'rev-parse', 'HEAD');
  assert.strictEqual(ws.headAt({ exec: repo.exec, github: h.github, workDir: repo.seed }), head);
  assert.ok(repo.calls.length > 0);
  for (const c of repo.calls) assert.ok(!('GIT_CONFIG_VALUE_0' in c.env));
  assert.throws(() => h.github.gitEnv({ call: 'git fetch' }), claim.NoCredentialError); // the control: a remote call would have refused
});

test('R15: the client keeps no token after a successful remote git call', () => {
  const h = hubClient();
  const repo = realRepo(h.dir);
  const made = ws.create({ exec: repo.exec, github: h.github, slug: SLUG, itemDir: path.join(h.dir, 'items', 'widgets-7'), number: 7, run: 1, baseRef: 'trunk' });
  const clone = repo.calls.find((c) => c.args.includes('clone'));
  assert.strictEqual(clone.env.GIT_CONFIG_VALUE_0, `Authorization: Basic ${b64Of(HUB_TOKEN)}`); // the remote call carried it
  fs.rmSync(paths.tokenFile(h.dir, HUB_HOST, SLUG));
  // nothing the client holds names the token: the next pick reads the folder again and finds no file
  const held = JSON.stringify(Object.entries(h.github).map(([k, v]) => [k, typeof v === 'function' ? null : v]));
  assert.ok(!held.includes(HUB_TOKEN), held);
  assert.throws(() => h.github.token(), claim.NoCredentialError);
  assert.throws(() => h.github.gitEnv({ call: 'git fetch' }), claim.NoCredentialError);
  assert.strictEqual(ws.headAt({ exec: repo.exec, github: h.github, workDir: made.workDir }), made.base); // local calls go on
  // gitEnv hands its pick back with the environment it made, out of the child's view
  writeTokenFile(h.dir);
  const e = h.github.gitEnv({ call: 'git fetch' });
  assert.strictEqual(e.picked.expiresAt, '2026-12-09T13:00:00Z');
  assert.ok(!Object.keys(e).includes('picked'));
});

test('with the hub chosen off macOS every call is NoCredentialError with its own words, naming no keychain, and no child starts', () => {
  const h = hubClient();
  const g = claim.createGithub({ exec: h.exec, env: {}, platform: 'linux', host: HUB_HOST, slug: SLUG, dir: h.dir, now: () => new Date(HUB_NOW) });
  for (const call of [() => g.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue'), () => g.issue(SLUG, 7), () => g.gitEnv({ call: 'git fetch' }), () => g.token(), () => g.login()]) {
    const err = thrown(call);
    assert.ok(err instanceof claim.NoCredentialError, String(err && err.message));
    assert.strictEqual(err.message, 'no GitHub credential: the engine uses a GitHub token on macOS only, this is linux');
  }
  assert.deepStrictEqual(h.calls, []);
});

test('the hub world\'s fake reads refuse another repository as the real client does, and pick the token for their own', (t) => {
  const { world: hubWorld, SLUG: WORLD_SLUG } = require('./engine-world');
  const w = hubWorld(t, { hub: true });
  const other = 'repository: this client is for acme/widgets; the call names acme/gadgets';
  for (const call of [() => w.github.issue('acme/gadgets', 7), () => w.github.fileAtMain('acme/gadgets', 'a.txt'), () => w.github.listBranches('acme/gadgets', 'item/')]) {
    const err = thrown(call);
    assert.ok(err instanceof claim.GithubError, String(err && err.message));
    assert.strictEqual(err.message, other);
  }
  assert.deepStrictEqual(w.reads, []);
  assert.strictEqual(w.github.issue(WORLD_SLUG, 7).number, 7); // the control: its own repository is read
  w.expireToken();
  assert.throws(() => w.github.issue(WORLD_SLUG, 7), (e) => e instanceof claim.NoCredentialError);
});

test('keychainHolds: exit 0 true, exit 44 false, anything else null, and never passes -w', () => {
  const seen = [];
  const answer = (r) => (f, args, o) => { seen.push({ f, args, env: o.env }); return r; };
  assert.strictEqual(claim.keychainHolds({ exec: answer(ok('')), env: AMBIENT }), true);
  assert.strictEqual(claim.keychainHolds({ exec: answer(bad('not found', 44)), env: {} }), false);
  assert.strictEqual(claim.keychainHolds({ exec: answer(bad('locked', 36)), env: {} }), null);
  assert.strictEqual(claim.keychainHolds({ exec: answer({ code: null, signal: null, stdout: '', stderr: '', error: 'ETIMEDOUT' }), env: {} }), null);
  for (const s of seen) {
    assert.strictEqual(s.f, '/usr/bin/security');
    assert.deepStrictEqual(s.args, ['find-generic-password', '-s', 'claude-tweaks-engine-github']);
  }
  assert.ok(noAmbient(seen[0].env));
});

test('the keychain\'s exit 44 is NoCredentialError with noItem true, and its message is today\'s', () => {
  const err = thrown(() => gh(world({ token: null })).token());
  assert.ok(err instanceof claim.NoCredentialError);
  assert.strictEqual(err.noItem, true);
  assert.strictEqual(err.message, 'no GitHub credential: the keychain has no item; keychain service claude-tweaks-engine-github');
  assert.strictEqual(thrown(() => gh(world({ token: '\n' })).token()).noItem, false);
  assert.strictEqual(thrown(() => gh(world(), { platform: 'linux' }).token()).noItem, false);
});

test('KEYCHAIN_TEXT values are the storyboard\'s words', () => {
  const k = claim.KEYCHAIN_TEXT;
  assert.ok(Object.isFrozen(k) && Object.isFrozen(k.noIdentity));
  assert.deepStrictEqual(k.noIdentity, [
    'engine: no GitHub identity on this machine (docs/engine-setup.md lists what comes first). Either',
    '  engine identity hub      tokens come from the Dispatch hub, brought by cc-router\'s agent',
    '  or keep a fixed token in the keychain under claude-tweaks-engine-github (docs/engine-setup.md, "A machine with no hub")',
  ]);
  assert.strictEqual(k.chosenEmpty, 'github identity: the keychain. It holds no fixed token (claude-tweaks-engine-github), so the engine has no GitHub identity on this machine until one is stored there.');
  assert.strictEqual(k.chosenHeld, 'github identity: the keychain. The engine uses its fixed token (claude-tweaks-engine-github).');
  assert.strictEqual(k.holdsRefusal, 'engine: the keychain holds a fixed token (claude-tweaks-engine-github). A machine has one identity: remove that item first. The identity was not changed.');
  assert.strictEqual(k.beside, 'setup: the keychain also holds a fixed token. It is not used. Remove it: it would become this machine\'s identity if the engine\'s folder were lost.');
  assert.strictEqual(k.unused, 'github-tokens/ holds tokens from the hub, and the hub is not chosen on this machine. They are not used. Choose the hub with engine identity hub, or leave them: cc-router\'s agent removes each when it runs out.');
  assert.strictEqual(k.fixed('example-app[bot]'), 'github: example-app[bot] · fixed token from the keychain');
});

test('Proof(auth): on the hub path the token is in no argv, no returned or thrown text, no other file of the engine folder, and the keychain is never asked', () => {
  // every call but the labels read fails, echoing the token (and its header form) on stdout and stderr
  const h = hubClient({ answer: (a) => (a[0] === 'repos/acme/widgets/issues/7/labels' ? null : { code: 1, signal: null, stdout: `echo ${HUB_TOKEN}`, stderr: `gh: bad ${HUB_TOKEN} ${b64Of(HUB_TOKEN)} (HTTP 500)`, error: 'exited with 1' }) });
  const texts = [];
  texts.push(JSON.stringify(h.github.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue')));
  texts.push(JSON.stringify(h.github.api(['repos/acme/widgets/issues/9'], 'read an issue')));
  const e = h.github.gitEnv({ call: 'git fetch' });
  assert.strictEqual(e.GIT_CONFIG_VALUE_0, `Authorization: Basic ${b64Of(HUB_TOKEN)}`); // the control: the header form is what it says
  for (const call of [() => h.github.api(['repos/acme/gadgets/issues/1'], 'read an issue'), () => h.github.issue(SLUG, 9), () => h.github.defaultBranch(SLUG)]) {
    const err = thrown(call);
    assert.ok(err, 'the call was refused');
    texts.push(err.message, err.stack);
  }
  assert.ok(h.calls.some((c) => c.file === 'gh' && c.env.GH_TOKEN === HUB_TOKEN)); // the control: the token was used
  for (const c of h.calls) {
    const argv = [c.file, ...c.args].join('\u0000');
    assert.ok(!argv.includes(HUB_TOKEN) && !argv.includes(b64Of(HUB_TOKEN)), `argv of ${c.file}`);
    assert.notStrictEqual(c.file, '/usr/bin/security');
  }
  for (const t of texts) assert.ok(!t.includes(HUB_TOKEN) && !t.includes(b64Of(HUB_TOKEN)), t);
  // the failing output reached the texts with the token scrubbed out, not dropped
  assert.ok(texts.some((t) => t.includes('***')), texts.join('\n'));
  const own = paths.tokenFile(h.dir, HUB_HOST, SLUG);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]));
  const others = walk(h.dir).filter((f) => f !== own);
  assert.ok(others.length >= 2, others.join(', ')); // identity and repositories.json at least
  for (const f of others) {
    const text = readText(f);
    assert.ok(!text.includes(HUB_TOKEN) && !text.includes(b64Of(HUB_TOKEN)), f);
  }
});

// GitHub's 401 and the integration 403 are the credential fault (#6457). The fixtures are gh's probed output: a 401 on
// REST and GraphQL alike, and (shape only) the integration 403 on REST, and on GraphQL as a FORBIDDEN entry.
const fail = (stderr, stdout = '') => ({ code: 1, signal: null, stdout, stderr, error: 'exited with 1' });
const R401 = fail('gh: Bad credentials (HTTP 401)\n', '{"message":"Bad credentials","documentation_url":"https://docs.github.com/rest","status":"401"}');
const R403_INTEGRATION = fail('gh: Resource not accessible by integration (HTTP 403)\n', '{"message":"Resource not accessible by integration","documentation_url":"https://docs.github.com/rest","status":"403"}');
const GQL_403_INTEGRATION = fail('gh: Resource not accessible by integration\n', '{"data":null,"errors":[{"type":"FORBIDDEN","message":"Resource not accessible by integration"}]}');
const LABELS = ['repos/acme/widgets/issues/7/labels'];
const REMOVED_401 = 'GitHub refused the token for acme/widgets at 12:00 (401). The engine removed that token file; cc-router\'s agent brings a new one on its next pass.';
const KEPT_401 = 'GitHub refused the token for acme/widgets at 12:00 (401). The token file already holds a newer one, which the next try uses.';
const keychainRefused = (status) => `GitHub refused the keychain's fixed token (claude-tweaks-engine-github) at 12:00 (${status}). Store a token GitHub accepts there; the step is tried again once the engine has been started again.`;
const tokenFileText = (dir) => { try { return readText(paths.tokenFile(dir, HUB_HOST, SLUG)); } catch { return null; } };
const heldToken = (dir) => { const t = tokenFileText(dir); return t === null ? null : JSON.parse(t).token; };
const BOTH_CALLS = [['api', (g) => g.api(LABELS, 'read the labels of an issue')], ['issue', (g) => g.issue(SLUG, 7)]];

test('AC6.1, AC6.2: a 401 on the hub path throws NoCredentialError and removes the token file only while it holds the refused token', () => {
  for (const [name, call] of BOTH_CALLS) {
    const h = hubClient({ answer: () => R401 });
    assert.strictEqual(heldToken(h.dir), HUB_TOKEN); // the control: the file is there before the call
    const err = thrown(() => call(h.github));
    assert.ok(err instanceof claim.NoCredentialError, `${name}: ${err && err.message}`);
    assert.strictEqual(err.message, REMOVED_401, name);
    assert.strictEqual(err.cause, 'credential');
    assert.strictEqual(err.failedExpiresAt, '2026-12-09T13:00:00Z');
    assert.strictEqual(err.agent, 'silent'); // hubClient plants no report: the spec's word for a missing report
    assert.strictEqual(err.refused, true, name);
    assert.strictEqual(tokenFileText(h.dir), null, `${name}: the refused token's file is gone`);
    // the agent wrote the next token while the call was out: that file stays
    const k = hubClient({ answer: () => { writeTokenFile(k.dir, { token: HUB_TOKEN_2 }); return R401; } });
    const kept = thrown(() => call(k.github));
    assert.ok(kept instanceof claim.NoCredentialError, `${name}: ${kept && kept.message}`);
    assert.strictEqual(kept.message, KEPT_401, name);
    assert.strictEqual(kept.failedExpiresAt, '2026-12-09T13:00:00Z');
    assert.strictEqual(heldToken(k.dir), HUB_TOKEN_2, `${name}: the newer token's file stays`);
  }
});

test('a 401 whose token file is gone, or no longer parses, by the time of the removal says so, never "a newer one"', () => {
  for (const [name, change, words] of [
    ['gone', (dir) => fs.rmSync(paths.tokenFile(dir, HUB_HOST, SLUG)), 'The token file is already gone; cc-router\'s agent brings a new one on its next pass.'],
    ['unparseable', (dir) => writeTokenFile(dir, { text: '{' }), 'The token file now holds no token the engine can read; cc-router\'s agent replaces it on its next pass.'],
  ]) {
    const h = hubClient({ answer: () => { change(h.dir); return R401; } });
    const err = thrown(() => h.github.api(LABELS, 'read the labels of an issue'));
    assert.ok(err instanceof claim.NoCredentialError, `${name}: ${err && err.message}`);
    assert.strictEqual(err.message, `GitHub refused the token for acme/widgets at 12:00 (401). ${words}`, name);
    assert.strictEqual(err.failedExpiresAt, '2026-12-09T13:00:00Z');
  }
});

test('a GraphQL call through api whose partial answer quotes "HTTP 401" on stdout is not the credential fault, and the token file stays', () => {
  const h = hubClient({ answer: () => gql({ data: { repository: { issues: { nodes: [{ number: 1, title: 'gh: Bad credentials (HTTP 401)' }] } } }, errors: [{ path: ['repository', 'issues'], message: 'Something went wrong' }] }, 'gh: Something went wrong') });
  const r = h.github.api(['graphql', '-f', 'query=q', '-f', 'owner=acme', '-f', 'name=widgets'], 'read an issue'); // a value, as today: no throw
  assert.strictEqual(r.stdout, null);
  assert.match(r.error, /Something went wrong/);
  assert.strictEqual(heldToken(h.dir), HUB_TOKEN);
});

test('a 401 whose token file cannot be removed is still the credential fault, and says the file stayed', chmodDenialSkip('root unlinks anywhere'), () => {
  const h = hubClient({ answer: () => { fs.chmodSync(path.dirname(paths.tokenFile(h.dir, HUB_HOST, SLUG)), 0o500); return R401; } });
  const folder = path.dirname(paths.tokenFile(h.dir, HUB_HOST, SLUG));
  try {
    const err = thrown(() => h.github.api(LABELS, 'read the labels of an issue'));
    assert.ok(err instanceof claim.NoCredentialError, String(err && err.message));
    assert.strictEqual(err.message, 'GitHub refused the token for acme/widgets at 12:00 (401). The engine could not remove that token file: removing it by hand brings a new one within a minute; otherwise cc-router\'s agent replaces it at its next renewal, within 30 minutes.');
    assert.strictEqual(err.failedExpiresAt, '2026-12-09T13:00:00Z');
    assert.strictEqual(heldToken(h.dir), HUB_TOKEN); // the unlink was refused: the file is still there
  } finally {
    fs.chmodSync(folder, 0o700);
  }
});

test('AC6.3: the integration 403 throws NoCredentialError and leaves the file', () => {
  for (const [name, call, answer, where] of [
    ['REST', (g) => g.api(LABELS, 'read the labels of an issue'), R403_INTEGRATION, 'read the labels of an issue'],
    ['GraphQL', (g) => g.issue(SLUG, 7), GQL_403_INTEGRATION, 'read an issue'],
    ['GraphQL, the entry alone', (g) => g.issue(SLUG, 7), fail('', GQL_403_INTEGRATION.stdout), 'read an issue'],
  ]) {
    const h = hubClient({ answer: () => answer });
    const err = thrown(() => call(h.github));
    assert.ok(err instanceof claim.NoCredentialError, `${name}: ${err && err.message}`);
    assert.strictEqual(err.message, `GitHub refused a call the six permissions do not cover (403, ${where}). This is a defect of the engine: report it. The item waits at its checkpoint.`, name);
    assert.strictEqual(err.cause, 'credential');
    assert.strictEqual(err.failedExpiresAt, '2026-12-09T13:00:00Z');
    assert.strictEqual(err.agent, 'silent'); // no report planted
    assert.strictEqual(err.refused, true, name);
    assert.strictEqual(heldToken(h.dir), HUB_TOKEN, `${name}: the file stays`);
  }
});

test('AC6.4: a 403 rate limit, a 403 Forbidden, a 404 and a 502 stay the GithubError they are today', () => {
  for (const [name, answer, status, failure] of [
    ['403 rate limit', fail('gh: API rate limit exceeded for installation ID 1. (HTTP 403)\n'), null, 'network-failure'],
    ['403 Forbidden', fail('gh: Forbidden (HTTP 403)\n', '{"message":"Forbidden","status":"403"}'), 403, 'permission-denied'],
    ['404', fail('gh: Not Found (HTTP 404)\n', '{"message":"Not Found","status":"404"}'), 404, null],
    ['502', fail('gh: HTTP 502: Bad Gateway\n'), null, 'network-failure'],
  ]) {
    const h = hubClient({ answer: () => answer });
    const r = h.github.api(LABELS, 'read the labels of an issue');
    assert.deepStrictEqual([r.stdout, r.status, r.failure], [null, status, failure], name);
    assert.ok(thrown(() => h.github.defaultBranch(SLUG)) instanceof claim.GithubError, name);
    const e = thrown(() => h.github.issue(SLUG, 7));
    assert.ok(e instanceof claim.GithubError, `${name}: ${e && e.message}`);
    assert.strictEqual(heldToken(h.dir), HUB_TOKEN, `${name}: the file stays`);
  }
});

test('AC16.2: with a token lacking checks the client throws nothing until the 403, which names checks', () => {
  let refuse = false;
  const h = hubClient({
    file: { change: (o) => { const p = { ...o.permissions }; delete p.checks; return { ...o, permissions: p }; } },
    answer: () => (refuse ? R403_INTEGRATION : null),
  });
  assert.strictEqual(h.github.api(LABELS, 'read the labels of an issue').failure, null);
  refuse = true;
  const err = thrown(() => h.github.api(['repos/acme/widgets/commits/abc/check-runs'], 'find the CI runs of a commit'));
  assert.ok(err instanceof claim.NoCredentialError, String(err && err.message));
  assert.strictEqual(err.message, identity.missingText('acme/widgets', ['checks']));
  assert.strictEqual(err.failedExpiresAt, '2026-12-09T13:00:00Z');
  assert.ok(tokenFileText(h.dir) !== null, 'the file stays');
});

test('AC17.1, AC17.2: on the keychain path a 401 and the integration 403 throw NoCredentialError naming the keychain\'s fixed token, and no file is removed', () => {
  for (const [name, call, answer, status] of [
    ['api 401', (g) => g.api(LABELS, 'read the labels of an issue'), R401, 401],
    ['issue 401', (g) => g.issue(SLUG, 7), R401, 401],
    ['api 403', (g) => g.api(LABELS, 'read the labels of an issue'), R403_INTEGRATION, 403],
    ['issue 403', (g) => g.issue(SLUG, 7), GQL_403_INTEGRATION, 403],
  ]) {
    const k = hubClient({ identity: false }); // the keychain chosen; a hub token file planted all the same
    const w = world();
    w.hook = () => answer;
    const g = claim.createGithub({ exec: w.exec, env: {}, platform: 'darwin', host: HUB_HOST, slug: SLUG, dir: k.dir, now: () => new Date(HUB_NOW) });
    const err = thrown(() => call(g));
    assert.ok(err instanceof claim.NoCredentialError, `${name}: ${err && err.message}`);
    assert.strictEqual(err.message, keychainRefused(status), name);
    assert.strictEqual(err.cause, 'credential');
    assert.strictEqual(err.noItem, false);
    assert.strictEqual(err.refused, true, name); // the loop leaves the repository out for the run on it
    assert.ok(!('agent' in err) && !('failedExpiresAt' in err), name);
    assert.strictEqual(heldToken(k.dir), HUB_TOKEN, `${name}: the planted file is still there`);
  }
  // a client with no engine folder is the keychain too
  const w = world();
  w.hook = () => R401;
  assert.strictEqual(thrown(() => gh(w, { now: () => new Date(HUB_NOW) }).api(LABELS, 'read the labels of an issue')).message, keychainRefused(401));
});

test('the words "Resource not accessible by integration" inside an issue body on stdout are not a credential fault', () => {
  const words = 'Resource not accessible by integration';
  const data = { repository: { issue: partialIssue(`${words}\ngh: ${words} (HTTP 403)`) } };
  for (const answer of [
    gql({ data, errors: [{ type: 'SERVICE_UNAVAILABLE', path: ['repository', 'issue'], message: 'Service unavailable' }] }, 'gh: Service unavailable'),
    gql({ data, errors: [{ type: 'FORBIDDEN', path: ['repository', 'issue'], message: `the body says ${words}` }] }, 'gh: Forbidden'),
    gql({ message: `${words} (HTTP 401)` }, 'gh: HTTP 502 Bad Gateway'),
  ]) {
    const h = hubClient({ answer: () => answer });
    const e = thrown(() => h.github.issue(SLUG, 7));
    assert.ok(e instanceof claim.GithubError, String(e && e.message));
    assert.strictEqual(heldToken(h.dir), HUB_TOKEN);
  }
  // nor on a REST answer's stdout
  const h = hubClient({ answer: () => fail('gh: Not Found (HTTP 404)\n', JSON.stringify({ message: `${words} (HTTP 403)` })) });
  assert.strictEqual(h.github.api(LABELS, 'read the labels of an issue').status, 404);
});

test('checkGit: git\'s authentication failure after a remote call is the 401; anything else, and a local call, returns', () => {
  const GIT_401 = { code: 128, signal: null, stdout: '', stderr: 'fatal: could not read Username for \'https://github.com\': terminal prompts disabled\n', error: 'exited with 128' };
  const h = hubClient();
  const env = h.github.gitEnv({ call: 'git fetch' });
  assert.strictEqual(h.github.checkGit({ ...GIT_401, stderr: 'remote: error: GH006: Protected branch update failed\n' }, env), undefined);
  assert.strictEqual(h.github.checkGit(GIT_401, h.github.gitEnv({ remote: false })), undefined); // no pick: nothing to judge
  assert.strictEqual(heldToken(h.dir), HUB_TOKEN);
  const err = thrown(() => h.github.checkGit(GIT_401, env));
  assert.ok(err instanceof claim.NoCredentialError, String(err && err.message));
  assert.strictEqual(err.message, REMOVED_401);
  assert.strictEqual(err.failedExpiresAt, '2026-12-09T13:00:00Z');
  assert.strictEqual(tokenFileText(h.dir), null);
  const k = hubClient();
  const other = thrown(() => k.github.checkGit({ ...GIT_401, stderr: 'remote: Invalid username or token.\nfatal: Authentication failed for \'https://github.com/acme/widgets.git/\'\n' }, k.github.gitEnv({ call: 'git fetch' })));
  assert.strictEqual(other && other.message, REMOVED_401);
});

test('checkGit tells onCall how a named remote git call went', () => {
  const seen = [];
  const h = hubClient({ onCall: (call, outcome) => seen.push([call, outcome]) });
  h.github.checkGit({ code: 0, stdout: '', stderr: '' }, h.github.gitEnv({ call: 'git ls-remote' }));
  h.github.checkGit({ code: 1, stdout: '', stderr: 'fatal: boom\n' }, h.github.gitEnv({ call: 'git fetch' }));
  const err = thrown(() => h.github.checkGit({ code: 128, stdout: '', stderr: 'fatal: Authentication failed for \'https://github.com/x/y.git/\'\n' }, h.github.gitEnv({ call: 'git push' })));
  assert.ok(err instanceof claim.NoCredentialError);
  assert.deepStrictEqual(seen, [['git ls-remote', 'ok'], ['git fetch', 'failed'], ['git push', 'refused']]);
});

test('an onCall that throws never changes what checkGit does', () => {
  const GIT_401 = { code: 128, signal: null, stdout: '', stderr: 'fatal: Authentication failed for \'https://github.com/x/y.git/\'\n', error: 'exited with 128' };
  const told = [];
  const ok = hubClient({ onCall: (call, outcome) => { told.push(outcome); if (outcome === 'ok') throw new Error('observer broke'); } });
  assert.strictEqual(ok.github.checkGit({ code: 0, stdout: '', stderr: '' }, ok.github.gitEnv({ call: 'git fetch' })), undefined);
  const refused = hubClient({ onCall: (call, outcome) => { told.push(outcome); if (outcome === 'refused') throw new Error('observer broke'); } });
  const err = thrown(() => refused.github.checkGit(GIT_401, refused.github.gitEnv({ call: 'git push' })));
  assert.ok(err instanceof claim.NoCredentialError, String(err && err.message));
  assert.deepStrictEqual(told, ['ok', 'refused']);
});

test('keychainHolds with a keychain names it as the last argument', () => {
  const seen = [];
  const exec = (f, args) => { seen.push(args); return bad('not found', 44); };
  assert.strictEqual(claim.keychainHolds({ exec, env: {}, keychain: '/k/login.keychain-db' }), false);
  assert.deepStrictEqual(seen[0], ['find-generic-password', '-s', 'claude-tweaks-engine-github', '/k/login.keychain-db']);
});

test('keychainTryLine quotes the login keychain path and carries no -w', () => {
  const line = claim.keychainTryLine("/Users/it's me");
  assert.strictEqual(line, "/usr/bin/security find-generic-password -s claude-tweaks-engine-github '/Users/it'\\''s me/Library/Keychains/login.keychain-db'");
  assert.ok(!/ -w\b/.test(line));
  assert.ok(claim.loginKeychain('/h').endsWith('Library/Keychains/login.keychain-db'));
});

// The call table, the engine test and the defect line (#6459).
const DEFECT = (call, needs = null) => `GitHub refused a call the six permissions do not cover (403, ${call}${needs === null ? '' : `; GitHub says it needs ${needs}`}). This is a defect of the engine: report it. The item waits at its checkpoint.`;
const JOB = ['repos/acme/widgets/actions/jobs/1'];
const HEADERS = (value) => `HTTP/2.0 403 Forbidden\r\nContent-Type: application/json\r\nX-Accepted-GitHub-Permissions: ${value}\r\n\r\n{"message":"Resource not accessible by integration"}`;

test('isEngine on the hub path accepts the three spellings', () => {
  const h = hubClient({ file: { login: 'dispatch-hub-5098[bot]' } });
  for (const who of ['dispatch-hub-5098[bot]', 'dispatch-hub-5098', 'app/dispatch-hub-5098', { login: 'dispatch-hub-5098', type: 'Bot' }]) {
    assert.strictEqual(h.github.isEngine(who), true, JSON.stringify(who));
  }
  for (const who of ['boss', 'other-app[bot]', 'dispatch-hub-5098x', null, {}, { login: '' }]) {
    assert.strictEqual(h.github.isEngine(who), false, JSON.stringify(who));
  }
});

test('engineMatcher answers as isEngine does and reads the login and source once', () => {
  const h = hubClient({ file: { login: 'dispatch-hub-5098[bot]' } });
  const is = h.github.engineMatcher();
  for (const who of ['dispatch-hub-5098[bot]', 'dispatch-hub-5098', 'app/dispatch-hub-5098', { login: 'dispatch-hub-5098' }]) assert.strictEqual(is(who), true, JSON.stringify(who));
  for (const who of ['boss', 'dispatch-hub-5098x', null, {}]) assert.strictEqual(is(who), false, JSON.stringify(who));
  const w = world();
  w.hook = (a) => (a[0] === 'user' ? ok(JSON.stringify({ login: 'engine-bot' })) : null);
  const m = gh(w).engineMatcher();
  assert.strictEqual(m('engine-bot'), true);
  assert.strictEqual(m('engine-bot[bot]'), false);
});

test('isEngine on the keychain path is the exact login', () => {
  const w = world();
  w.hook = (a) => (a[0] === 'user' ? ok(JSON.stringify({ login: 'engine-bot' })) : null);
  const g = gh(w);
  assert.strictEqual(g.isEngine('engine-bot'), true);
  assert.strictEqual(g.isEngine('engine-bot[bot]'), false);
  assert.strictEqual(g.isEngine('app/engine-bot'), false);
});

test('a 403 integration refusal on a token with all six is the defect line, with what GitHub says it needs', () => {
  const replays = [];
  const h = hubClient({ answer: (a) => { if (a.includes('--include')) { replays.push(a); return fail('gh: Resource not accessible by integration (HTTP 403)\n', HEADERS('statuses=read')); } return R403_INTEGRATION; } });
  const err = thrown(() => h.github.api(JOB, 'read the result of a named job'));
  assert.ok(err instanceof claim.NoCredentialError, String(err && err.message));
  assert.strictEqual(err.message, DEFECT('read the result of a named job', 'statuses: read'));
  assert.strictEqual(err.call, 'read the result of a named job');
  assert.strictEqual(err.needs, 'statuses: read');
  assert.strictEqual(replays.length, 1);
  assert.deepStrictEqual(replays[0], ['--include', ...JOB]);
  assert.strictEqual(heldToken(h.dir), HUB_TOKEN);
});

test('the replay drops --paginate, --slurp and -q with its value, and the header is matched whatever its case', () => {
  const replays = [];
  const h = hubClient({ answer: (a) => { if (a.includes('--include')) { replays.push(a); return fail('', HEADERS('actions=read').replace('X-Accepted-GitHub-Permissions', 'x-accepted-github-permissions')); } return R403_INTEGRATION; } });
  const err = thrown(() => h.github.api([...JOB, '--paginate', '--slurp', '-q', '.jobs'], 'read the result of a named job'));
  assert.strictEqual(err.needs, 'actions: read');
  assert.deepStrictEqual(replays[0], ['--include', ...JOB]);
});

test('no header, a failed replay, or an empty header leaves the clause out', () => {
  for (const [name, replay] of [
    ['no header', () => fail('', 'HTTP/2.0 403 Forbidden\r\nContent-Type: application/json\r\n\r\n{}')],
    ['a replay that throws', () => { throw new Error('spawn failed'); }],
    ['a replay that succeeds', () => ok('{}')],
    ['an empty header', () => fail('', HEADERS(''))],
  ]) {
    const h = hubClient({ answer: (a) => (a.includes('--include') ? replay() : R403_INTEGRATION) });
    const err = thrown(() => h.github.api(JOB, 'read the result of a named job'));
    assert.ok(err instanceof claim.NoCredentialError, `${name}: ${err && err.message}`);
    assert.strictEqual(err.message, DEFECT('read the result of a named job'), name);
    assert.strictEqual(err.needs, null, name);
    assert.strictEqual(err.call, 'read the result of a named job', name);
  }
});

test('a GraphQL answer carrying the integration refusal is the same line', () => {
  const args = ['graphql', '-f', 'query=…', '-f', 'owner=acme', '-f', 'name=widgets'];
  const body = '{"data":null,"errors":[{"type":"FORBIDDEN","message":"Resource not accessible by integration"}]}';
  for (const [name, answer] of [['exit 0', ok(body)], ['exit 1', fail('', body)]]) {
    const h = hubClient({ answer: () => answer });
    const err = thrown(() => h.github.api(args, 'list open issues'));
    assert.ok(h.calls.every((c) => !c.args.includes('--include')), `${name}: GraphQL is answered at 200, no replay`);
    assert.ok(err instanceof claim.NoCredentialError, `${name}: ${err && err.message}`);
    assert.strictEqual(err.message, DEFECT('list open issues'), name);
    assert.strictEqual(err.call, 'list open issues', name);
  }
});

test('a token that lacks one of the six still gives the missing-permission line', () => {
  const h = hubClient({ file: { change: (o) => { const p = { ...o.permissions }; delete p.checks; return { ...o, permissions: p }; } }, answer: () => R403_INTEGRATION });
  const missing = identity.tokenFor(h.dir, { host: HUB_HOST, slug: SLUG, now: HUB_NOW }).missing;
  assert.ok(missing.length > 0);
  const err = thrown(() => h.github.api(JOB, 'read the result of a named job'));
  assert.ok(err instanceof claim.NoCredentialError, String(err && err.message));
  assert.strictEqual(err.message, identity.missingText('acme/widgets', missing));
  assert.ok(!('call' in err) && !('needs' in err));
  assert.ok(h.calls.every((c) => !c.args.includes('--include')), 'no replay when the token itself lacks a permission');
});

test('onCall sees each named call and its outcome', () => {
  const seen = [];
  const h = hubClient({ onCall: (call, outcome) => seen.push([call, outcome]), answer: (a) => (a.some((x) => x.includes('actions/jobs')) ? R403_INTEGRATION : null) });
  h.github.api(['repos/acme/widgets'], 'read the repository');
  assert.ok(thrown(() => h.github.api(JOB, 'read the result of a named job')) instanceof claim.NoCredentialError);
  h.github.api(['repos/acme/widgets/issues/7/labels'], 'read the labels of an issue');
  assert.deepStrictEqual(seen, [['read the repository', 'ok'], ['read the result of a named job', 'refused'], ['read the labels of an issue', 'ok']]);
});

test('an onCall that throws never changes the call\'s outcome', () => {
  const h = hubClient({ onCall: () => { throw new Error('observer broke'); }, answer: (a) => (a.some((x) => x.includes('actions/jobs')) ? R403_INTEGRATION : null) });
  assert.ok(thrown(() => h.github.api(JOB, 'read the result of a named job')) instanceof claim.NoCredentialError);
  assert.strictEqual(h.github.api(['repos/acme/widgets'], 'read the repository').failure, null);
});

test('claimStoreApi: a call with no name, or a name the table does not hold, is a CallNameError', () => {
  const w = world();
  assert.throws(() => claim.claimStoreApi(gh(w))(['repos/acme/widgets/git/refs', '--method']), claim.CallNameError);
  assert.throws(() => claim.claimStoreApi(gh(w))(['repos/acme/widgets'], 'not a call'), claim.CallNameError);
  assert.throws(() => claim.claimStoreApi(gh(w))(['repos/acme/widgets'], 'toString'), claim.CallNameError);
});

test('the client\'s api answers a deleted issue\'s HTTP 410 as status 410, and claimStoreApi hands claim-store the network failure it always saw', () => {
  const w = world();
  w.hook = () => bad('gh: This issue was deleted (HTTP 410)');
  const g = gh(w);
  const r = g.api(['repos/acme/widgets/issues/7'], 'read an issue');
  assert.deepStrictEqual([r.failure, r.status], [null, 410]);
  const viaStore = claim.claimStoreApi(g)(['repos/acme/widgets/contents/claims/7?ref=claims-registry'], 'read the claim');
  assert.deepStrictEqual([viaStore.failure, viaStore.status], ['network-failure', null]);
  w.hook = () => bad('gh: Not Found (HTTP 404)');
  assert.deepStrictEqual([claim.claimStoreApi(g)(['repos/acme/widgets/contents/claims/7?ref=claims-registry'], 'read the claim').failure, g.api(['repos/acme/widgets/issues/7'], 'read an issue').status], [null, 404]);
});

test('claimStoreApi names claim-store\'s calls', () => {
  const seen = [];
  const w = world();
  let made = false;
  w.hook = (a) => {
    const p = a.find((x) => x.startsWith('repos/')) || '';
    const method = a.includes('--method') ? a[a.indexOf('--method') + 1] : 'GET';
    if (/\/contents\/claims\//.test(p) && method === 'PUT' && !made) return bad('gh: Not Found (HTTP 404)');
    if (/\/branches\/claims-registry$/.test(p)) return made ? ok('claims-registry') : bad('gh: Not Found (HTTP 404)');
    if (/\/git\/ref\/heads\/trunk$/.test(p)) return ok('abc123\n');
    if (method === 'POST' && /\/git\/refs$/.test(p)) { made = true; return ok('{}'); }
    return null;
  };
  const g = gh(w, { onCall: (call, outcome) => seen.push([call, outcome]) });
  claim.readClaim({ github: g, slug: SLUG, number: 7, host: HOST, now: T0 });
  assert.strictEqual(go(w, g).ok, true);
  assert.strictEqual(claim.releaseClaim({ github: g, slug: SLUG, number: 7, runId: engineId(7, '2026-11-30T100000'), reason: 'done', now: T0, host: HOST }).ok, true);
  const names = new Set(seen.map(([c]) => c));
  for (const want of ['read the claim', 'write the claim', 'read the claims branch', 'read the repository', 'read a branch head', 'create a branch', 'add a label', 'comment on an issue', 'remove a label']) {
    assert.ok(names.has(want), `${want} was not named; saw ${[...names].join(', ')}`);
  }
  assert.strictEqual(seen.length, w.calls.filter((c) => c.file === 'gh').length, 'every gh call was named');
  assert.throws(() => claim.claimStoreApi(g)(['repos/acme/widgets/pulls']), claim.CallNameError);});
