'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const paths = require(path.join(LIB, 'engine', 'paths'));
const { isSensitivePath } = require(path.join(LIB, 'issues', 'blast-radius'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-paths-')); dirs.push(d); return d; };

test("the card's glob and v6's isSensitivePath agree on a table of 12 path/glob pairs", () => {
  const table = [
    ['skills/_shared/a.md', 'skills/_shared/*.md'], ['skills/_shared/x/a.md', 'skills/_shared/*.md'],
    ['skills/a/b/c.md', 'skills/**'], ['skills', 'skills/**'], ['bin/hooks.js', 'bin/hooks.js'],
    ['bin/hooksXjs', 'bin/hooks.js'], ['a/b/c/d.js', '**/d.js'], ['d.js', '**/d.js'],
    ['src/a?b.js', 'src/a?b.js'], ['src/axb.js', 'src/a?b.js'], ['x/y.test.js', '*.test.js'], ['y.test.js', '*.test.js'],
  ];
  assert.strictEqual(table.length, 12);
  for (const [p, g] of table) assert.strictEqual(paths.matchesAny(p, [g]), isSensitivePath(p, [g]), `${p} vs ${g}`);
});

test('** spans segments, * does not', () => {
  assert.strictEqual(paths.matchesAny('a/b/c.md', ['a/**']), true);
  assert.strictEqual(paths.matchesAny('a/b/c.md', ['a/*']), false);
  assert.strictEqual(paths.matchesAny('a/c.md', ['a/*']), true);
  assert.deepStrictEqual(paths.matching(['a/x.md', 'a/b/y.md', 'z.md'], ['a/*.md']), ['a/x.md']);
});

test('conventionsFor returns each document once', () => {
  const conv = [{ paths: 'src/**', read: 'docs/a.md' }, { paths: 'tests/**', read: 'docs/a.md' }, { paths: 'docs/**', read: 'docs/b.md' }];
  const got = paths.conventionsFor(['src/x.js', 'tests/x.test.js'], conv);
  assert.deepStrictEqual(got, [{ read: 'docs/a.md', paths: ['src/x.js', 'tests/x.test.js'] }]);
  assert.deepStrictEqual(paths.conventionsFor(['other.js'], conv), []);
});

test('a repositories file is created, deduplicated and read back', () => {
  const dir = tmp();
  assert.deepStrictEqual(paths.readRepositories(dir), []);
  assert.strictEqual(paths.addRepository(dir, 'a/b'), true);
  assert.strictEqual(paths.addRepository(dir, 'a/b'), false);
  paths.addRepository(dir, 'c/d');
  assert.deepStrictEqual(paths.readRepositories(dir), ['a/b', 'c/d']);
});

test('addRepository refuses a slug that is not a string and writes nothing', () => {
  const dir = tmp();
  for (const bad of [undefined, null, 5, { a: 1 }, ['a/b']]) {
    assert.throws(() => paths.addRepository(dir, bad), (e) => e.code === 'ENGINE_REPOSITORIES_INVALID', String(bad));
  }
  assert.strictEqual(fs.existsSync(path.join(dir, 'repositories.json')), false);
  assert.deepStrictEqual(paths.readRepositories(dir), []);
});

test('repositories.json and named-items.json that do not parse throw a named error naming the file, and are left alone', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'repositories.json'), '{ nope');
  assert.throws(() => paths.addRepository(dir, 'a/b'), (e) => e.code === 'ENGINE_REPOSITORIES_UNREADABLE' && /repositories\.json/.test(e.message));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'repositories.json'), 'utf8'), '{ nope');
  fs.writeFileSync(path.join(dir, 'named-items.json'), '{"not":"an array"}');
  assert.throws(() => paths.takeNext(dir), (e) => e.code === 'ENGINE_NAMED_UNREADABLE' && /named-items\.json/.test(e.message));
  assert.throws(() => paths.addNamed(dir, [{ repo: 'a/b', number: 1 }]), (e) => e.code === 'ENGINE_NAMED_UNREADABLE');
});

test('the named list resumes at the first untaken item', () => {
  const dir = tmp();
  assert.strictEqual(paths.takeNext(dir), null);
  paths.addNamed(dir, [{ repo: 'a/b', number: 1 }, { repo: 'a/b', number: 2 }]);
  assert.deepStrictEqual(paths.takeNext(dir), { repo: 'a/b', number: 1 });
  assert.deepStrictEqual(paths.takeNext(dir), { repo: 'a/b', number: 1 }); // takeNext does not mark
  paths.markTaken(dir, { repo: 'a/b', number: 1 });
  assert.deepStrictEqual(paths.takeNext(dir), { repo: 'a/b', number: 2 });
  paths.markTaken(dir, { repo: 'a/b', number: 2 });
  assert.strictEqual(paths.takeNext(dir), null);
});

test('naming an item twice keeps one entry; naming a taken one again makes it untaken', () => {
  const dir = tmp();
  paths.addNamed(dir, [{ repo: 'a/b', number: 1 }]);
  paths.addNamed(dir, [{ repo: 'a/b', number: 1 }]);
  assert.strictEqual(paths.readNamed(dir).length, 1);
  paths.markTaken(dir, { repo: 'a/b', number: 1 });
  assert.strictEqual(paths.takeNext(dir), null);
  paths.addNamed(dir, [{ repo: 'a/b', number: 1 }]);
  assert.deepStrictEqual(paths.takeNext(dir), { repo: 'a/b', number: 1 });
});

test('a crash between save and delete leaves the item in the list once', () => {
  const dir = tmp();
  const lock = require(path.join(LIB, 'engine', 'lock'));
  lock.writeRequest({ dir, request: { repo: 'a/b', numbers: [7] } });
  const save = (req) => paths.addNamed(dir, paths.namedFromRequest(req));
  const real = fs.unlinkSync;
  fs.unlinkSync = () => { throw new Error('crash'); };
  try { assert.throws(() => lock.takeRequests({ dir, save }), /crash/); } finally { fs.unlinkSync = real; }
  lock.takeRequests({ dir, save }); // the file is taken again
  assert.deepStrictEqual(paths.readNamed(dir), [{ repo: 'a/b', number: 7, taken: false }]);
});

test('a path in non-canonical form is judged as the file it names', () => {
  assert.strictEqual(paths.matchesAny('./src/ui/a.tsx', ['src/ui/**']), true);
  assert.strictEqual(paths.matchesAny('src/x/../ui/a.tsx', ['src/ui/**']), true);
  assert.strictEqual(paths.matchesAny('src\\ui\\a.tsx', ['src/ui/**']), true);
  assert.deepStrictEqual(paths.matching(['./src/ui/a.tsx', 'z.md'], ['src/ui/**']), ['./src/ui/a.tsx']);
});

test('naming an entry again: the last typed host wins, taken or not', () => {
  const dir = tmp();
  const host = 'ghe.example:8443';
  const one = () => paths.readNamed(dir);
  paths.addNamed(dir, [{ repo: 'a/b', number: 1, host }]);
  assert.deepStrictEqual(one(), [{ repo: 'a/b', number: 1, taken: false, host }]);
  paths.markTaken(dir, { repo: 'a/b', number: 1 });
  paths.addNamed(dir, [{ repo: 'a/b', number: 1 }]);
  assert.deepStrictEqual(one(), [{ repo: 'a/b', number: 1, taken: false }]);
  paths.markTaken(dir, { repo: 'a/b', number: 1 });
  paths.addNamed(dir, [{ repo: 'a/b', number: 1, host }]);
  assert.deepStrictEqual(one(), [{ repo: 'a/b', number: 1, taken: false, host }]);
});

test('a named-items.json entry with unchecked from an older engine is read without it', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'named-items.json'), JSON.stringify([{ repo: 'a/b', number: 1, unchecked: true, taken: false }]));
  assert.deepStrictEqual(paths.readNamed(dir), [{ repo: 'a/b', number: 1, taken: false }]);
  paths.addNamed(dir, [{ repo: 'a/b', number: 2, unchecked: true }]);
  assert.ok(!fs.readFileSync(path.join(dir, 'named-items.json'), 'utf8').includes('unchecked'));
});

test('addNamed refuses a wrong-shaped entry before writing anything', () => {
  const dir = tmp();
  for (const bad of [{ repo: 5, number: 1 }, { repo: 'a/b', number: '7' }, { repo: 'a/b', number: 1.5 }, { repo: 'a/b' }, null]) {
    assert.throws(() => paths.addNamed(dir, [{ repo: 'c/d', number: 2 }, bad]), (e) => e.code === 'ENGINE_NAMED_INVALID', JSON.stringify(bad));
  }
  assert.strictEqual(fs.existsSync(path.join(dir, 'named-items.json')), false);
});

test('a stored entry of the wrong shape throws the named error instead of being dropped', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'named-items.json'), JSON.stringify([{ repo: 'a/b', number: '5' }, { repo: 'a/b', number: 6 }]));
  assert.throws(() => paths.markTaken(dir, { repo: 'a/b', number: 6 }), (e) => e.code === 'ENGINE_NAMED_UNREADABLE' && /named-items\.json/.test(e.message));
  fs.writeFileSync(path.join(dir, 'repositories.json'), '[{"slug":"x/y"}]');
  assert.throws(() => paths.addRepository(dir, 'a/b'), (e) => e.code === 'ENGINE_REPOSITORIES_UNREADABLE');
});

test('AC11.1: readRepositories still returns a list holding a string that is not owner/name', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'repositories.json'), '["claude-tweaks","a/b"]');
  assert.deepStrictEqual(paths.readRepositories(dir), ['claude-tweaks', 'a/b']);
});
