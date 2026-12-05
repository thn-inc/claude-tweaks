'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { readEntry, writeEntry } = require('../../../plugin/bin/lib/gh-cache/store');
const {
  isCacheablePath, isNotModified, tolerateNotModified, splitResponse, conditionalGetter,
} = require('../../../plugin/bin/lib/gh-cache/conditional-get');

const PATH = 'repos/{owner}/{repo}/pulls/1';
const ok = (etag, body) => `HTTP/2.0 200 OK\r\n${etag ? `Etag: ${etag}\r\n` : ''}Content-Type: application/json\r\n\r\n${body}`;
const notModified = (etag) => Object.assign(new Error('exit 1'), {
  stdout: `HTTP/2.0 304 Not Modified\r\nEtag: ${etag}\r\n\r\n`, stderr: 'gh: HTTP 304\n',
});

// A counting fake: `answers` is consumed in order, each a function of the argv; any other call throws.
function fakeRun(answers) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    const next = answers.shift();
    if (!next) throw new Error('unexpected ' + args.join(' '));
    return next(args);
  };
  return { run, calls };
}
const conditional = (etag) => (args) => {
  const want = etag ? ['api', '-i', '-H', `If-None-Match: ${etag}`, PATH] : ['api', '-i', PATH];
  if (args.join('\0') !== want.join('\0')) throw new Error('unexpected ' + args.join(' '));
};

function getter(extra = {}) {
  return conditionalGetter({ repo: 'o/r', env: {}, dir: scratchDir('ct-ghc-cg-'), ...extra });
}

test('AC1.1: a repeated read whose answer did not change is served by a 304 and the cache', () => {
  const g = getter();
  assert.equal(g.enabled, true);
  const { run, calls } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => { conditional('W/"a"')(a); throw notModified('"a"'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].slice(2, 4), ['-H', 'If-None-Match: W/"a"']);
});

test('AC1.1: a changed answer replaces the cache', () => {
  const g = getter();
  const { run, calls } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => { conditional('W/"a"')(a); throw notModified('"a"'); },
    (a) => { conditional('W/"a"')(a); return ok('W/"b"', '{"n":2}'); },
    (a) => { conditional('W/"b"')(a); throw notModified('"b"'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":2}');
  assert.equal(g.get(PATH, run), '{"n":2}');
  assert.equal(calls.length, 4);
});

test('a 304 after the entry file was deleted mid-call still returns the body of the ETag that was sent (Review Focus 1)', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => {
      conditional('W/"a"')(a);
      fs.rmSync(path.join(dir, 'conditional'), { recursive: true, force: true });
      throw notModified('"a"');
    },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('a 304 after another writer replaced the entry mid-call returns the body the sent ETag was for (Review Focus 1)', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir });
  const other = conditionalGetter({ repo: 'o/r', env: {}, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => {
      conditional('W/"a"')(a);
      const inner = fakeRun([(b) => { conditional('W/"a"')(b); return ok('W/"z"', '{"n":9}'); }]);
      assert.equal(other.get(PATH, inner.run), '{"n":9}');
      throw notModified('"a"');
    },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('a corrupt entry file reads as a miss: a plain -i call without -H, no throw (Review Focus 2)', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  const sub = path.join(dir, 'conditional');
  for (const f of fs.readdirSync(sub)) fs.writeFileSync(path.join(sub, f), '{"etag":');
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('rate_limit, /rate_limit and graphql go out plain, with no -i, and nothing is written', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir });
  for (const p of ['rate_limit', '/rate_limit', 'graphql']) {
    assert.equal(isCacheablePath(p), false, p);
    const { run, calls } = fakeRun([(a) => {
      if (a.join(' ') !== `api ${p}`) throw new Error('unexpected ' + a.join(' '));
      return 'raw-out';
    }]);
    assert.equal(g.get(p, run), 'raw-out');
    assert.equal(calls.length, 1);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(isCacheablePath(PATH), true);
  assert.equal(isCacheablePath('repos/{owner}/{repo}/branches/{branch}'), false, '{branch} expands per checkout');
});

test('cache off (dir omitted, CT_GH_CACHE_DIR=off): one plain call, stdout returned unchanged', () => {
  const g = conditionalGetter({ repo: 'o/r', env: { CT_GH_CACHE_DIR: 'off' } });
  assert.equal(g.enabled, false);
  const { run, calls } = fakeRun([(a) => {
    if (a.join('\0') !== ['api', PATH].join('\0')) throw new Error('unexpected ' + a.join(' '));
    return '{"raw":true}\n';
  }]);
  assert.equal(g.get(PATH, run), '{"raw":true}\n');
  assert.equal(calls.length, 1);
});

test('a 500 status in stdout is thrown and nothing is stored', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return 'HTTP/2.0 500 Internal Server Error\r\nEtag: W/"x"\r\n\r\noops'; },
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
  ]);
  assert.throws(() => g.get(PATH, run), /500/);
  assert.equal(g.get(PATH, run), '{"n":1}', 'the next call goes out without -H: nothing was stored');
});

test('a thrown non-304 error propagates unchanged (same object)', () => {
  const g = getter();
  const err = Object.assign(new Error('gh: Not Found (HTTP 404)'), { stdout: 'HTTP/2.0 404 Not Found\r\n\r\n{}' });
  const { run } = fakeRun([(a) => { conditional(null)(a); throw err; }]);
  assert.throws(() => g.get(PATH, run), (e) => e === err);
});

test('a 2xx without an Etag is returned and nothing is stored', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok(null, '{"n":1}'); },
    (a) => { conditional(null)(a); return ok(null, '{"n":1}'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('getAsync with a promise-returning run behaves like get for the 200/304 pair', async () => {
  const g = getter();
  const { run, calls } = fakeRun([
    async (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    async (a) => { conditional('W/"a"')(a); throw notModified('"a"'); },
  ]);
  assert.equal(await g.getAsync(PATH, run), '{"n":1}');
  assert.equal(await g.getAsync(PATH, run), '{"n":1}');
  assert.equal(calls.length, 2);
});

test('source: a hit answers with no run call', async () => {
  const g = getter({ source: { get: () => ({ status: 'hit', body: '{"hub":1}', etag: '"h"' }) } });
  const { run, calls } = fakeRun([]);
  assert.equal(g.get(PATH, run), '{"hub":1}');
  assert.equal(await g.getAsync(PATH, run), '{"hub":1}');
  assert.equal(calls.length, 0);
});

test('source: miss, unavailable and a throwing get fall through to the conditional call', () => {
  const sources = [
    { get: () => ({ status: 'miss' }) },
    { get: () => ({ status: 'unavailable' }) },
    { get: () => { throw new Error('hub down'); } },
  ];
  for (const source of sources) {
    const g = getter({ source });
    const { run, calls } = fakeRun([(a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); }]);
    assert.equal(g.get(PATH, run), '{"n":1}');
    assert.equal(calls.length, 1);
  }
});

test('isNotModified reads the status line only', () => {
  assert.equal(isNotModified('HTTP/2.0 304 Not Modified\r\n\r\n'), true);
  assert.equal(isNotModified('HTTP/1.1 304 Not Modified\n\n'), true);
  assert.equal(isNotModified('HTTP/2.0 200 OK\r\n\r\n304'), false);
  assert.equal(isNotModified(undefined), false);
});

test('tolerateNotModified returns a 304 throw as its stdout, rethrows anything else', async () => {
  const e304 = notModified('"a"');
  assert.equal(tolerateNotModified(() => { throw e304; })([]), e304.stdout);
  assert.equal(await tolerateNotModified(async () => { throw e304; })([]), e304.stdout);
  const other = new Error('boom');
  assert.throws(() => tolerateNotModified(() => { throw other; })([]), (e) => e === other);
  await assert.rejects(tolerateNotModified(async () => { throw other; })([]), (e) => e === other);
  assert.equal(tolerateNotModified(() => 'x')([]), 'x');
});

test('splitResponse parses status, case-insensitive headers and body for CRLF and LF', () => {
  const crlf = splitResponse('HTTP/2.0 200 OK\r\nEtag: W/"a"\r\nX-Two: b\r\n\r\n{"n":1}\r\n\r\nmore');
  assert.equal(crlf.status, 200);
  assert.equal(crlf.headers.get('etag'), 'W/"a"');
  assert.equal(crlf.headers.get('x-two'), 'b');
  assert.equal(crlf.body, '{"n":1}\r\n\r\nmore');
  const lf = splitResponse('HTTP/1.1 304 Not Modified\nETag: "a"\n\n');
  assert.equal(lf.status, 304);
  assert.equal(lf.headers.get('etag'), '"a"');
  assert.equal(lf.body, '');
});

test('an unwritable cache dir still returns the live 2xx body, without throwing (Review Focus 4)', () => {
  const root = scratchDir('ct-ghc-cg-');
  const file = path.join(root, 'a-file');
  fs.writeFileSync(file, 'x');
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir: path.join(file, 'cache') });
  assert.equal(g.enabled, true);
  const { run } = fakeRun([(a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); }]);
  assert.equal(g.get(PATH, run), '{"n":1}');
});

test('a literal owner/repo path and its {owner}/{repo} form share one cache entry', () => {
  const g = getter();
  const literal = 'repos/o/r/x';
  const placeholder = 'repos/{owner}/{repo}/x';
  const { run, calls } = fakeRun([
    (a) => { if (a.join(' ') !== `api -i ${literal}`) throw new Error('unexpected ' + a.join(' ')); return ok('W/"a"', '{"n":1}'); },
    (a) => {
      if (a.join('\0') !== ['api', '-i', '-H', 'If-None-Match: W/"a"', placeholder].join('\0')) throw new Error('unexpected ' + a.join(' '));
      throw notModified('"a"');
    },
  ]);
  assert.equal(g.get(literal, run), '{"n":1}');
  assert.equal(g.get(placeholder, run), '{"n":1}', 'the argv keeps the placeholders; the key is shared');
  assert.equal(calls.length, 2);
});

test('getAsync: a source miss and a throwing source fall through to the conditional call', async () => {
  for (const source of [{ get: async () => ({ status: 'miss' }) }, { get: async () => { throw new Error('hub down'); } }]) {
    const g = getter({ source });
    const { run, calls } = fakeRun([async (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); }]);
    assert.equal(await g.getAsync(PATH, run), '{"n":1}');
    assert.equal(calls.length, 1);
  }
});

test('sync get: a source returning a promise (resolving or rejecting) reads as a miss', async () => {
  const sources = [
    { get: () => Promise.resolve({ status: 'hit', body: '{"hub":1}' }) },
    { get: () => Promise.reject(new Error('hub down')) },
  ];
  for (const source of sources) {
    const g = getter({ source });
    const { run, calls } = fakeRun([(a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); }]);
    assert.equal(g.get(PATH, run), '{"n":1}');
    assert.equal(calls.length, 1);
  }
  await new Promise((r) => setImmediate(r)); // a rejection left unhandled would fail the run here
});

test('enabled is false when the repository key resolves to null (a cwd with no origin)', () => {
  const cwd = scratchDir('ct-ghc-noorigin-');
  execFileSync('git', ['init', '-q', cwd], { stdio: 'ignore' });
  // GH_REPO and GH_HOST blanked, so the null key comes from the missing origin, not from the shell's environment.
  const g = conditionalGetter({ cwd, env: { ...process.env, GH_REPO: '', GH_HOST: '' }, dir: scratchDir('ct-ghc-cg-') });
  assert.equal(g.enabled, false);
  const { run } = fakeRun([(a) => { if (a.join(' ') !== `api ${PATH}`) throw new Error('unexpected ' + a.join(' ')); return 'raw'; }]);
  assert.equal(g.get(PATH, run), 'raw');
});

test('a home directory that cannot be read turns the cache off instead of failing the poll', (t) => {
  t.mock.method(require('node:os'), 'homedir', () => { throw new Error('no passwd entry'); });
  const g = conditionalGetter({ repo: 'o/r', env: { ...process.env, CT_GH_CACHE_DIR: '' } });
  assert.equal(g.enabled, false);
  const { run } = fakeRun([(a) => { if (a.join(' ') !== `api ${PATH}`) throw new Error('unexpected ' + a.join(' ')); return 'raw'; }]);
  assert.equal(g.get(PATH, run), 'raw');
});

test('a 304 hit refreshes its entry, so a prune evicts an older-touched entry instead', () => {
  const dir = scratchDir('ct-ghc-cg-');
  const g = conditionalGetter({ repo: 'o/r', env: {}, dir });
  const { run } = fakeRun([
    (a) => { conditional(null)(a); return ok('W/"a"', '{"n":1}'); },
    (a) => { conditional('W/"a"')(a); throw notModified('"a"'); },
  ]);
  assert.equal(g.get(PATH, run), '{"n":1}');
  const key = 'github.com/o/r::repos/o/r/pulls/1';
  writeEntry(dir, 'conditional', 'cold', { etag: 'c', body: 'cold' });
  const sub = path.join(dir, 'conditional');
  const old = (s) => new Date(Date.UTC(2020, 0, 1, 0, 0, s));
  for (const f of fs.readdirSync(sub)) {
    const p = path.join(sub, f);
    const t = JSON.parse(fs.readFileSync(p, 'utf8')).body === 'cold' ? old(2) : old(1);
    fs.utimesSync(p, t, t);
  }
  assert.equal(g.get(PATH, run), '{"n":1}');
  writeEntry(dir, 'conditional', 'new', { etag: 'n', body: 'new' }, { maxEntries: 2 });
  assert.equal(readEntry(dir, 'conditional', key).body, '{"n":1}');
  assert.equal(readEntry(dir, 'conditional', 'cold'), null);
});

test('#6658: a non-304 error thrown under -i is rethrown with its stdout reduced to the body', async () => {
  const body = '{"message":"Not Found","status":"404"}';
  const failing = () => Object.assign(new Error('Command failed: gh api'), {
    status: 1, stderr: 'gh: Not Found (HTTP 404)\n', stdout: `HTTP/2.0 404 Not Found\r\nContent-Type: application/json\r\n\r\n${body}`,
  });
  const g = getter();
  const run = () => { throw failing(); };
  assert.throws(() => g.get(PATH, run), (e) => e.stdout === body && e.status === 1 && e.stderr === 'gh: Not Found (HTTP 404)\n' && /Command failed/.test(e.message));
  await assert.rejects(g.getAsync(PATH, async () => { throw failing(); }), (e) => e.stdout === body && e.status === 1);
  const bare = Object.assign(new Error('boom'), { stdout: 'no preamble' });
  assert.throws(() => g.get(PATH, () => { throw bare; }), (e) => e === bare && e.stdout === 'no preamble');
});
