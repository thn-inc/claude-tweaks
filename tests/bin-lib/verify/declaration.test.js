'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { readDeclaration, generatedExemption } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'declaration.js'));

function fakeFs(files) {
  return {
    readFileSync: (p) => {
      if (!(p in files)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
      return files[p];
    },
  };
}

const EXAMPLE = {
  checks: {
    types: 'pnpm typecheck',
    lint: 'pnpm lint',
    tests: { api: 'pnpm --filter api test', web: 'pnpm --filter web test' },
  },
  retry: { api: 'pnpm --filter api test -- {file}', web: 'pnpm --filter web test -- {file}' },
  rules: [
    { match: 'apps/api/**', suites: ['api'], static: true },
    { match: 'apps/web/**', suites: ['web'], static: true },
    { match: 'packages/shared/**', suites: '*', static: true },
    { match: 'docs/**/*.md', suites: [], static: false },
    { match: 'docs/plans/*-ledger.md', suites: [], static: false },
    { match: '.claude-tweaks/pipelines/**', suites: [], static: false },
  ],
  flaky: { files: ['apps/api/test/mailer.test.ts'], maxRetries: 1 },
};

test('a missing declaration file is ok with decl null (mode full) and missing:true, never a throw', () => {
  assert.deepStrictEqual(readDeclaration('/nope.json', fakeFs({})), { ok: true, decl: null, missing: true });
});

test('a non-ENOENT read failure is ok:false naming the path, distinct from "missing" (#1922 review L10)', () => {
  const fsImpl = {
    readFileSync: () => { const e = new Error('permission denied'); e.code = 'EACCES'; throw e; },
  };
  const r = readDeclaration('/d.json', fsImpl);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errors.length, 1);
  assert.match(r.errors[0], /could not read \/d\.json/);
  assert.match(r.errors[0], /permission denied/);
});

test('the example declaration parses to the normalized shape', () => {
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify(EXAMPLE) }));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.decl.suites, ['api', 'web']);
  assert.strictEqual(r.decl.toolScoped, false);
  assert.strictEqual(r.decl.checks.types, 'pnpm typecheck');
  assert.strictEqual(r.decl.rules.length, 6);
  assert.deepStrictEqual(r.decl.rules[2], { match: 'packages/shared/**', suites: '*', static: true });
  assert.deepStrictEqual(r.decl.flaky, { files: ['apps/api/test/mailer.test.ts'], maxRetries: 1 });
  assert.deepStrictEqual(r.decl.retry, EXAMPLE.retry);
});

test('a string checks.tests declares the single suite "tests"; one carrying {base} is tool-scoped', () => {
  const plain = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'npm test' }, rules: [] }) }));
  assert.strictEqual(plain.ok, true);
  assert.deepStrictEqual(plain.decl.suites, ['tests']);
  assert.strictEqual(plain.decl.toolScoped, false);
  assert.deepStrictEqual(plain.decl.flaky, { files: [], maxRetries: 1 });
  assert.deepStrictEqual(plain.decl.retry, {});
  const tool = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'pnpm vitest --changed {base}' }, rules: [] }) }));
  assert.strictEqual(tool.ok, true);
  assert.strictEqual(tool.decl.toolScoped, true);
  assert.deepStrictEqual(tool.decl.suites, ['tests']);
});

test('unparseable JSON is ok:false with one error naming the parse failure', () => {
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': '{ not json' }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errors.length, 1);
  assert.match(r.errors[0], /parse/i);
});

test('every invalid field is named, including the rule index and the unknown suite (AC6)', () => {
  const bad = {
    checks: { types: 7, tests: { api: 'x' } },
    retry: { web: 'no placeholder' },
    rules: [
      { match: 'a/**', suites: ['api', 'nope'], static: true },
      { match: 'b/**', suites: 'all', static: 'yes' },
      { suites: [], static: false },
    ],
    flaky: { files: 'not-an-array', maxRetries: 5 },
  };
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify(bad) }));
  assert.strictEqual(r.ok, false);
  const joined = r.errors.join('\n');
  assert.match(joined, /checks\.types/);
  assert.match(joined, /rules\[0\].*nope/);
  assert.match(joined, /rules\[1\].*suites/);
  assert.match(joined, /rules\[1\].*static/);
  assert.match(joined, /rules\[2\].*match/);
  assert.match(joined, /retry\.web/);
  assert.match(joined, /flaky\.files/);
  assert.match(joined, /flaky\.maxRetries/);
  assert.ok(r.errors.length >= 8, `expected every invalid field named, got ${r.errors.length}`);
});

test('an empty checks.tests, a non-object checks, and a non-array rules are errors', () => {
  assert.strictEqual(readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: '' }, rules: [] }) })).ok, false);
  assert.strictEqual(readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: 'x', rules: [] }) })).ok, false);
  assert.strictEqual(readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'x' } }) })).ok, false);
});

test('flaky.maxRetries defaults to 1 and accepts 0..2 only', () => {
  const zero = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'x' }, rules: [], flaky: { files: [], maxRetries: 0 } }) }));
  assert.strictEqual(zero.decl.flaky.maxRetries, 0);
  const two = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'x' }, rules: [], flaky: { files: [], maxRetries: 2 } }) }));
  assert.strictEqual(two.decl.flaky.maxRetries, 2);
  const dflt = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'x' }, rules: [], flaky: { files: ['a.js'] } }) }));
  assert.strictEqual(dflt.decl.flaky.maxRetries, 1);
  assert.strictEqual(readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'x' }, rules: [], flaky: { files: [], maxRetries: 3 } }) })).ok, false);
});

test('a present but wrong-typed checks.tests names its actual type, distinct from the required/missing message (#1922 review L15)', () => {
  const arr = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: ['a', 'b'] }, rules: [] }) }));
  assert.strictEqual(arr.ok, false);
  assert.match(arr.errors.join('\n'), /checks\.tests: must be a command string or a map of suite name to command, got object/);

  const num = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 7 }, rules: [] }) }));
  assert.strictEqual(num.ok, false);
  assert.match(num.errors.join('\n'), /checks\.tests: must be a command string or a map of suite name to command, got number/);

  // empty string/object still keep the existing "required" message; undefined
  // is now valid (zero suites, #1924) — covered by the dedicated test below.
  const emptyStr = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: '' }, rules: [] }) }));
  assert.match(emptyStr.errors.join('\n'), /checks\.tests: required/);
  const emptyObj = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: {} }, rules: [] }) }));
  assert.match(emptyObj.errors.join('\n'), /checks\.tests: required/);
});

test('a non-string rules[i].suites entry names its type, not "unknown suite" (#1922 review L15)', () => {
  const r = readDeclaration('/d.json', fakeFs({
    '/d.json': JSON.stringify({
      checks: { tests: { api: 'a' } },
      rules: [{ match: 'x/**', suites: ['api', 7], static: true }],
    }),
  }));
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join('\n'), /rules\[0\]\.suites: entries must be strings, got number/);
  assert.ok(!r.errors.join('\n').includes('unknown suite'), 'a wrong-typed entry must not also fire the unknown-suite message');
});

test('preExisting defaults to [] and parses to the declared array verbatim (#3129)', () => {
  const dflt = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'npm test' }, rules: [] }) }));
  assert.deepStrictEqual(dflt.decl.preExisting, []);
  const declared = readDeclaration('/d.json', fakeFs({
    '/d.json': JSON.stringify({ checks: { tests: 'npm test' }, rules: [], preExisting: ['tests/known-shallow.test.js', 'tests/flaky-pid/**'] }),
  }));
  assert.strictEqual(declared.ok, true, JSON.stringify(declared.errors));
  assert.deepStrictEqual(declared.decl.preExisting, ['tests/known-shallow.test.js', 'tests/flaky-pid/**']);
});

test('preExisting must be an array of strings — a non-array or a non-string entry is an error naming the field (#3129)', () => {
  const notArray = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'x' }, rules: [], preExisting: 'tests/a.test.js' }) }));
  assert.strictEqual(notArray.ok, false);
  assert.match(notArray.errors.join('\n'), /preExisting: must be an array of path or glob strings/);
  const badEntry = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'x' }, rules: [], preExisting: ['tests/a.test.js', 7] }) }));
  assert.strictEqual(badEntry.ok, false);
  assert.match(badEntry.errors.join('\n'), /preExisting: must be an array of path or glob strings/);
});

test('generated defaults to [] and parses to the declared array verbatim (#2987)', () => {
  const dflt = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'npm test' }, rules: [] }) }));
  assert.deepStrictEqual(dflt.decl.generated, []);
  const declared = readDeclaration('/d.json', fakeFs({
    '/d.json': JSON.stringify({ checks: { tests: 'npm test' }, rules: [], generated: ['next-env.d.ts', 'packages/*/dist/**'] }),
  }));
  assert.strictEqual(declared.ok, true, JSON.stringify(declared.errors));
  assert.deepStrictEqual(declared.decl.generated, ['next-env.d.ts', 'packages/*/dist/**']);
});

test('generated must be an array of strings — a non-array or a non-string entry is an error naming the field (#2987)', () => {
  const notArray = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'x' }, rules: [], generated: 'next-env.d.ts' }) }));
  assert.strictEqual(notArray.ok, false);
  assert.match(notArray.errors.join('\n'), /generated: must be an array of path glob strings/);
  const badEntry = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: 'x' }, rules: [], generated: ['next-env.d.ts', 7] }) }));
  assert.strictEqual(badEntry.ok, false);
  assert.match(badEntry.errors.join('\n'), /generated: must be an array of path glob strings/);
});

test('a generated glob that would cover the declaration file itself is refused, naming the glob (#2987)', () => {
  for (const glob of ['**', '**/*', '*/**', '.claude-tweaks/**']) {
    const res = readDeclaration('/d.json', fakeFs({
      '/d.json': JSON.stringify({ checks: { tests: 'x' }, rules: [], generated: ['next-env.d.ts', glob] }),
    }));
    assert.strictEqual(res.ok, false, `${glob} was accepted`);
    assert.match(res.errors.join('\n'), /would also cover \.claude-tweaks\/verify-scope\.json itself/);
    assert.ok(res.errors.join('\n').includes(JSON.stringify(glob)), `error does not name ${glob}`);
  }
});

test('a generated glob covering a declaration read from a non-default path is refused too (#2987)', () => {
  const text = JSON.stringify({ checks: { tests: 'x' }, rules: [], generated: ['ci/**'] });
  const custom = readDeclaration('/d.json', fakeFs({ '/d.json': text }), { selfPath: 'ci/scope.json' });
  assert.strictEqual(custom.ok, false, 'ci/** covers the declaration actually read');
  assert.match(custom.errors.join('\n'), /"ci\/\*\*" would also cover ci\/scope\.json itself/);
  const atDefault = readDeclaration('/d.json', fakeFs({ '/d.json': text }));
  assert.strictEqual(atDefault.ok, true, 'the same glob is fine when the declaration lives at the default path');
});

test('a declaration with no checks.tests is valid — bookkeeping-only rules, zero suites (#1924)', () => {
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { lint: 'eslint .' }, rules: [{ match: 'docs/plans/*-ledger.md', suites: [], static: false }, { match: 'src/**', suites: '*', static: true }] }) }));
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.strictEqual(r.decl.checks.tests, null);
  assert.deepStrictEqual(r.decl.suites, []);
  assert.strictEqual(r.decl.toolScoped, false);
  const named = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: {}, rules: [{ match: 'src/**', suites: ['api'], static: true }] }) }));
  assert.strictEqual(named.ok, false);
  assert.match(named.errors.join('\n'), /rules\[0\].*api/);
  const empty = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: { tests: '' }, rules: [] }) }));
  assert.strictEqual(empty.ok, false);
});

test('generatedExemption exempts a dirty set only when every path matches a declared glob', () => {
  assert.deepStrictEqual(
    generatedExemption(['next-env.d.ts', 'dist/b.js', 'dist/a.js', 'dist/a.js'], ['next-env.d.ts', 'dist/**']),
    ['dist/a.js', 'dist/b.js', 'next-env.d.ts'],
  );
  assert.strictEqual(generatedExemption(['dist/a.js', 'src/edit.js'], ['dist/**']), null);
  assert.strictEqual(generatedExemption([], ['dist/**']), null);
  assert.strictEqual(generatedExemption(null, ['dist/**']), null);
});

// #4024: the `impact` block and the impact rule kind.
const IMPACT = { suite: 'tests', command: 'run {files}', tests: ['tests/**/*.test.js'] };
function readJson(obj) { return readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify(obj) })); }

test('a valid impact block parses (#4024)', () => {
  const r = readJson({ checks: { tests: 'npm test' }, impact: IMPACT, rules: [{ match: 'src/**', impact: true, static: true }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.deepStrictEqual(r.decl.impact, { suite: 'tests', command: 'run {files}', tests: ['tests/**/*.test.js'], maxAgeCommits: 200, map: null, fetch: null });
  assert.deepStrictEqual(r.decl.rules[0], { match: 'src/**', suites: null, impact: true, static: true });
});

test('a fully declared impact block keeps every optional field; a map-form suite name is accepted (#4024)', () => {
  const full = { suite: 'api', command: 'pnpm vitest {files}', tests: ['apps/api/**/*.test.ts', 'packages/**/*.test.ts'], maxAgeCommits: 50, map: '{git-common-dir}/maps/impact.json', fetch: 'node fetch-map.js' };
  const r = readJson({ checks: { tests: { api: 'pnpm --filter api test', web: 'x' } }, impact: full, rules: [{ match: 'apps/api/**', impact: true, static: false }, { match: 'apps/web/**', suites: ['web'], static: true }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.deepStrictEqual(r.decl.impact, full);
  assert.deepStrictEqual(r.decl.rules[0], { match: 'apps/api/**', suites: null, impact: true, static: false });
  assert.deepStrictEqual(r.decl.rules[1], { match: 'apps/web/**', suites: ['web'], static: true }, 'a non-impact rule carries no impact key');
  const rel = readJson({ checks: { tests: 'npm test' }, impact: { ...IMPACT, map: '.cache/impact.json' }, rules: [] });
  assert.strictEqual(rel.ok, true, JSON.stringify(rel.errors));
  assert.strictEqual(rel.decl.impact.map, '.cache/impact.json');
});

test('every invalid impact field is named (#4024)', () => {
  const r = readJson({
    checks: { tests: 'npm test' },
    impact: { suite: 'nope', command: 'run', tests: [], maxAgeCommits: 0, map: '../x', fetch: '' },
    rules: [],
  });
  assert.strictEqual(r.ok, false);
  const joined = r.errors.join('\n');
  assert.match(joined, /impact\.suite: unknown suite "nope" \(declared: tests\)/);
  assert.match(joined, /impact\.command: .*\{files\}/);
  assert.match(joined, /impact\.tests: /);
  assert.match(joined, /impact\.maxAgeCommits: /);
  assert.match(joined, /impact\.map: .*\{git-common-dir\}\//);
  assert.match(joined, /impact\.fetch: /);
  assert.strictEqual(r.errors.length, 6, joined);
});

test('impact.map refuses absolute paths, .. segments anywhere, and a misplaced {git-common-dir} (#4024)', () => {
  for (const map of ['/abs/map.json', 'C:\\maps\\m.json', 'a/../../m.json', 'a\\..\\m.json', '{git-common-dir}/../m.json', '{git-common-dir}/', '{git-common-dir}//abs.json', 'cache/{git-common-dir}/m.json', '', 7]) {
    const r = readJson({ checks: { tests: 'npm test' }, impact: { ...IMPACT, map }, rules: [] });
    assert.strictEqual(r.ok, false, `${JSON.stringify(map)} was accepted`);
    assert.match(r.errors.join('\n'), /impact\.map: /);
  }
});

test('impact field types: non-object block, wrong-typed fields, non-integer maxAgeCommits, unknown keys (#4024)', () => {
  const notObj = readJson({ checks: { tests: 'npm test' }, impact: 'yes', rules: [] });
  assert.strictEqual(notObj.ok, false);
  assert.match(notObj.errors.join('\n'), /impact: must be an object/);
  const bad = readJson({ checks: { tests: 'npm test' }, impact: { suite: 7, command: 7, tests: ['ok', ''], maxAgeCommits: 1.5, fetch: 3, extra: 1, other: 2 }, rules: [] });
  assert.strictEqual(bad.ok, false);
  const joined = bad.errors.join('\n');
  assert.match(joined, /impact\.suite: /);
  assert.match(joined, /impact\.command: /);
  assert.match(joined, /impact\.tests: /);
  assert.match(joined, /impact\.maxAgeCommits: /);
  assert.match(joined, /impact\.fetch: /);
  assert.match(joined, /impact: unknown key\(s\) "extra", "other"/);
  const missing = readJson({ checks: { tests: 'npm test' }, impact: {}, rules: [] });
  assert.strictEqual(missing.ok, false);
  assert.match(missing.errors.join('\n'), /impact\.suite: /);
  assert.match(missing.errors.join('\n'), /impact\.command: /);
  assert.match(missing.errors.join('\n'), /impact\.tests: /);
});

test('an impact rule needs the impact block (#4024)', () => {
  const r = readJson({ checks: { tests: 'npm test' }, rules: [{ match: 'src/**', impact: true, static: true }] });
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join('\n'), /rules\[0\]\.impact: .*impact block/);
  const invalid = readJson({ checks: { tests: 'npm test' }, impact: { ...IMPACT, command: 'run' }, rules: [{ match: 'src/**', impact: true, static: true }] });
  assert.strictEqual(invalid.ok, false);
  assert.match(invalid.errors.join('\n'), /rules\[0\]\.impact: .*impact block/);
});

test('an impact rule may not also carry suites, except the "*" legacy fallback (#4024)', () => {
  const r = readJson({ checks: { tests: 'npm test' }, impact: IMPACT, rules: [{ match: 'src/**', impact: true, suites: ['tests'], static: true }] });
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join('\n'), /rules\[0\]\.suites: .*impact rule/);
  // "*" is what a reader built before `impact` existed needs to read the rule (as: every suite).
  const legacy = readJson({ checks: { tests: 'npm test' }, impact: IMPACT, rules: [{ match: 'src/**', impact: true, suites: '*', static: true }] });
  assert.strictEqual(legacy.ok, true, JSON.stringify(legacy.errors));
  assert.deepStrictEqual(legacy.decl.rules[0], { match: 'src/**', suites: null, impact: true, static: true }, 'a current reader ignores the fallback');
});

test('rules[i].impact must be the boolean true when present; an impact rule still needs a boolean static (#4024)', () => {
  for (const impact of [false, 'true', 1, null]) {
    const r = readJson({ checks: { tests: 'npm test' }, impact: IMPACT, rules: [{ match: 'src/**', impact, suites: '*', static: true }] });
    assert.strictEqual(r.ok, false, `${JSON.stringify(impact)} was accepted`);
    assert.match(r.errors.join('\n'), /rules\[0\]\.impact: must be true/);
  }
  const noStatic = readJson({ checks: { tests: 'npm test' }, impact: IMPACT, rules: [{ match: 'src/**', impact: true }] });
  assert.strictEqual(noStatic.ok, false);
  assert.match(noStatic.errors.join('\n'), /rules\[0\]\.static: must be a boolean/);
});

test('impact with a tool-scoped tests command is refused (#4024)', () => {
  const r = readJson({ checks: { tests: 'pnpm vitest --changed {base}' }, impact: IMPACT, rules: [] });
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join('\n'), /impact: .*\{base\}/);
});

test('no impact block → decl.impact is null and rules keep exactly {match, suites, static} (#4024)', () => {
  const r = readJson(EXAMPLE);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.strictEqual(r.decl.impact, null);
  assert.deepStrictEqual(r.decl.rules[2], { match: 'packages/shared/**', suites: '*', static: true });
  assert.ok(r.decl.rules.every((rule) => !('impact' in rule)), 'a non-impact rule must carry no impact key');
  const zero = readJson({ checks: {}, rules: [] });
  assert.strictEqual(zero.ok, true);
  assert.strictEqual(zero.decl.impact, null);
});

test('a ci block declares a CI source per suite, with wait/poll defaults (#4347)', () => {
  const r = readJson({ ...EXAMPLE, ci: { api: { workflow: 'test.yml', job: 'test' }, web: { workflow: 'web.yml', job: 'unit', waitSeconds: 60, pollSeconds: 5 } } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.deepStrictEqual(r.decl.ci, {
    api: { workflow: 'test.yml', job: 'test', waitSeconds: 900, pollSeconds: 20 },
    web: { workflow: 'web.yml', job: 'unit', waitSeconds: 60, pollSeconds: 5 },
  });
});

test('AC2.1: ci.types and ci.lint are valid beside checks.types/checks.lint (#6656)', () => {
  const src = { workflow: 'ci.yml', job: 'static' };
  const r = readJson({ checks: { types: 'tsc --noEmit', lint: 'pnpm --filter web lint', tests: 'npm test' }, rules: [], ci: { types: src, lint: src } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.deepStrictEqual(r.decl.ci.types, { workflow: 'ci.yml', job: 'static', waitSeconds: 900, pollSeconds: 20 });
  assert.deepStrictEqual(r.decl.ci.lint, { workflow: 'ci.yml', job: 'static', waitSeconds: 900, pollSeconds: 20 });
});

test('ci.types without checks.types is an unknown check (#6656)', () => {
  const r = readJson({ checks: { tests: 'npm test' }, rules: [], ci: { types: { workflow: 'ci.yml', job: 'static' } } });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.includes('ci.types: unknown check (declared: tests)'), r.errors.join('\n'));
});

test('a tool-scoped tests command still refuses ci.tests but accepts ci.types (#6656)', () => {
  const src = { workflow: 'ci.yml', job: 'static' };
  const ok = readJson({ checks: { types: 'tsc --noEmit', tests: 'jest --changedSince={base}' }, rules: [], ci: { types: src } });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.errors));
  const bad = readJson({ checks: { types: 'tsc --noEmit', tests: 'jest --changedSince={base}' }, rules: [], ci: { types: src, tests: src } });
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.startsWith('ci.tests: cannot take a CI source for a tool-scoped')), bad.errors.join('\n'));
  assert.ok(!bad.errors.some((e) => e.startsWith('ci.types')), bad.errors.join('\n'));
});

test('no ci block → decl.ci is null (#4347)', () => {
  assert.strictEqual(readJson(EXAMPLE).decl.ci, null);
});

test('every invalid ci field is reported (#4347)', () => {
  const r = readJson({
    ...EXAMPLE,
    ci: {
      nope: { workflow: 'a.yml', job: 'j' },
      api: { workflow: '', job: 3, waitSeconds: 0, pollSeconds: 1.5, extra: true },
    },
  });
  assert.strictEqual(r.ok, false);
  const text = r.errors.join('\n');
  assert.match(text, /ci\.nope: unknown check/);
  assert.match(text, /ci\.api\.workflow: must be a non-empty string/);
  assert.match(text, /ci\.api\.job: must be a non-empty string/);
  assert.match(text, /ci\.api\.waitSeconds: must be a positive integer/);
  assert.match(text, /ci\.api\.pollSeconds: must be a positive integer/);
  assert.match(text, /ci\.api: unknown key\(s\) "extra"/);
  assert.match(readJson({ ...EXAMPLE, ci: [] }).errors.join('\n'), /ci: must be an object/);
  assert.match(readJson({ ...EXAMPLE, ci: { api: 'test.yml' } }).errors.join('\n'), /ci\.api: must be an object/);
});

test('concurrency.suiteSlots: 2 parses (#5119)', () => {
  const r = readJson({ ...EXAMPLE, concurrency: { suiteSlots: 2 } });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.decl.concurrency, { suiteSlots: 2, reruns: null, timeoutPatterns: [] });
});

test('AC8.1: reruns: 3 and timeoutPatterns: ["deadline"] parse, and an absent or empty block gives every key its default (#5119, #5150)', () => {
  const r = readJson({ ...EXAMPLE, concurrency: { reruns: 3, timeoutPatterns: ['deadline'] } });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.decl.concurrency, { suiteSlots: null, reruns: 3, timeoutPatterns: ['deadline'] });
  assert.strictEqual(readJson(EXAMPLE).ok, true);
  assert.deepStrictEqual(readJson(EXAMPLE).decl.concurrency, { suiteSlots: null, reruns: null, timeoutPatterns: [] });
  assert.deepStrictEqual(readJson({ ...EXAMPLE, concurrency: {} }).decl.concurrency, { suiteSlots: null, reruns: null, timeoutPatterns: [] });
  assert.deepStrictEqual(readJson({ ...EXAMPLE, concurrency: { timeoutPatterns: [] } }).decl.concurrency.timeoutPatterns, []);
});

test('AC8.2: other reruns and timeoutPatterns values each report their exact message (#5150)', () => {
  const errs = (concurrency) => readJson({ ...EXAMPLE, concurrency }).errors;
  for (const v of [0, 1.5, '2', null]) {
    assert.deepStrictEqual(errs({ reruns: v }), ['concurrency.reruns: must be a positive integer']);
  }
  for (const v of ['x', [1], [''], ['a', null], {}]) {
    assert.deepStrictEqual(errs({ timeoutPatterns: v }), ['concurrency.timeoutPatterns: must be an array of non-empty strings']);
  }
  assert.deepStrictEqual(errs({ slots: 2 }), ['concurrency: unknown key(s) "slots" (allowed: suiteSlots, reruns, timeoutPatterns)']);
});

test('concurrency refusals each report their exact message (#5119)', () => {
  const errs = (concurrency) => readJson({ ...EXAMPLE, concurrency }).errors;
  assert.deepStrictEqual(errs([]), ['concurrency: must be an object']);
  assert.deepStrictEqual(errs({ suiteSlots: 0 }), ['concurrency.suiteSlots: must be a positive integer']);
  assert.deepStrictEqual(errs({ suiteSlots: 1.5 }), ['concurrency.suiteSlots: must be a positive integer']);
  assert.deepStrictEqual(errs({ suiteSlots: '2' }), ['concurrency.suiteSlots: must be a positive integer']);
});

test('every invalid concurrency field is reported together (#5119)', () => {
  const r = readJson({ ...EXAMPLE, concurrency: { slots: 2, suiteSlots: 0 } });
  assert.strictEqual(r.ok, false);
  const text = r.errors.join('\n');
  assert.match(text, /concurrency: unknown key\(s\) "slots" \(allowed: suiteSlots, reruns, timeoutPatterns\)/);
  assert.match(text, /concurrency\.suiteSlots: must be a positive integer/);
});

test('AC8.2: CONCURRENCY_KEYS names suiteSlots, reruns and timeoutPatterns (#5150)', () => {
  assert.deepStrictEqual(require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'declaration.js')).CONCURRENCY_KEYS, ['suiteSlots', 'reruns', 'timeoutPatterns']);
});

test('a ci source on a tool-scoped tests command is refused (#4347)', () => {
  const r = readJson({ checks: { tests: 'pnpm vitest --changed {base}' }, ci: { tests: { workflow: 'a.yml', job: 'j' } }, rules: [] });
  assert.strictEqual(r.ok, false);
  assert.match(r.errors.join('\n'), /ci\.tests: .*\{base\}/);
});

const LOCAL_RUNS_CI = { api: { workflow: 'test.yml', job: 'test' } };

test('AC5: localRuns "on-request" with a ci block parses; no key parses to null (#5369)', () => {
  assert.strictEqual(readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI, localRuns: 'on-request' }).decl.localRuns, 'on-request');
  assert.strictEqual(readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI }).decl.localRuns, null);
  assert.strictEqual(readJson(EXAMPLE).decl.localRuns, null);
});

test('AC5.1: localRuns with no ci block fails validation, naming the key (#5369)', () => {
  const r = readJson({ ...EXAMPLE, localRuns: 'on-request' });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.errors, ['localRuns: needs a ci block — "on-request" keeps CI-declared suites off this machine, and no suite declares a ci source']);
});

test('AC5.2: any localRuns value other than "on-request" fails validation, naming the key (#5369)', () => {
  for (const bad of ['always', 'On-Request', '', true, 1, null, ['on-request'], {}]) {
    const r = readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI, localRuns: bad });
    assert.strictEqual(r.ok, false, JSON.stringify(bad));
    assert.deepStrictEqual(r.errors, [`localRuns: must be "on-request" when present, got ${JSON.stringify(bad)}`], JSON.stringify(bad));
  }
  // A wrong value beside no ci block reports only the value error.
  assert.deepStrictEqual(readJson({ ...EXAMPLE, localRuns: 'always' }).errors, ['localRuns: must be "on-request" when present, got "always"']);
});

test('AC9.1: ciSkipped "not-needed" beside a ci block parses (#6607)', () => {
  const r = readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI, ciSkipped: 'not-needed' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.decl.ciSkipped, 'not-needed');
});

test('AC9.2: any other ciSkipped value, and the key with no ci block, fail naming the key (#6607)', () => {
  for (const bad of ['needed', true, null, '']) {
    const r = readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI, ciSkipped: bad });
    assert.strictEqual(r.ok, false, JSON.stringify(bad));
    assert.deepStrictEqual(r.errors, [`ciSkipped: must be "not-needed" when present, got ${JSON.stringify(bad)}`], JSON.stringify(bad));
  }
  const noCi = readJson({ ...EXAMPLE, ciSkipped: 'not-needed' });
  assert.strictEqual(noCi.ok, false);
  assert.deepStrictEqual(noCi.errors, ['ciSkipped: needs a ci block — "not-needed" reads a CI job the workflow skipped as its verdict, and no suite declares a ci source']);
});

test('AC9.3: an absent ciSkipped parses to null (#6607)', () => {
  assert.strictEqual(readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI }).decl.ciSkipped, null);
  assert.strictEqual(readJson(EXAMPLE).decl.ciSkipped, null);
});

test('AC9.4: an unknown key inside a ci source still fails (#6607)', () => {
  const r = readJson({ ...EXAMPLE, ci: { tests: { workflow: 'test.yml', job: 'test', ciSkipped: 'not-needed' } } });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.startsWith('ci.tests: unknown key(s) "ciSkipped"')), r.errors.join('\n'));
});

test('AC7.1: draftPr "mark-ready" beside a ci block parses (#5173)', () => {
  const r = readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI, draftPr: 'mark-ready' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.decl.draftPr, 'mark-ready');
});

test('AC7.2: any other draftPr value fails naming the key (#5173)', () => {
  for (const bad of ['ready', true, 1, null, '']) {
    const r = readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI, draftPr: bad });
    assert.strictEqual(r.ok, false, JSON.stringify(bad));
    assert.deepStrictEqual(r.errors, [`draftPr: must be "mark-ready" when present, got ${JSON.stringify(bad)}`], JSON.stringify(bad));
  }
});

test('AC7.2: draftPr without a ci block fails naming the key (#5173)', () => {
  const r = readJson({ ...EXAMPLE, draftPr: 'mark-ready' });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.errors, ['draftPr: needs a ci block — "mark-ready" marks a draft PR ready for a CI verdict, and no suite declares a ci source']);
});

test('AC7.1: an absent draftPr parses to null (#5173)', () => {
  assert.strictEqual(readJson({ ...EXAMPLE, ci: LOCAL_RUNS_CI }).decl.draftPr, null);
  assert.strictEqual(readJson(EXAMPLE).decl.draftPr, null);
});

test('AC7.3: draftPr inside a ci source is an unknown key (#5173)', () => {
  const r = readJson({ ...EXAMPLE, ci: { tests: { workflow: 'test.yml', job: 'test', draftPr: 'mark-ready' } } });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.startsWith('ci.tests: unknown key(s) "draftPr"')), r.errors.join('\n'));
});

test('AC6.1: a declaration without subsetLaneSuites parses with subsetLaneSuites [] (#5368)', () => {
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify(EXAMPLE) }));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.decl.subsetLaneSuites, []);
});

test('subsetLaneSuites naming declared suites is returned as given (#5368)', () => {
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ ...EXAMPLE, subsetLaneSuites: ['web'] }) }));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.decl.subsetLaneSuites, ['web']);
});

test('AC5.1: subsetLaneSuites that is not an array of strings is rejected naming the key (#5368)', () => {
  const a = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ ...EXAMPLE, subsetLaneSuites: 'web' }) }));
  assert.strictEqual(a.ok, false);
  assert.ok(a.errors.includes('subsetLaneSuites: must be an array of declared suite names'), a.errors.join('\n'));
  const b = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ ...EXAMPLE, subsetLaneSuites: ['web', 3] }) }));
  assert.strictEqual(b.ok, false);
  assert.ok(b.errors.includes('subsetLaneSuites: entries must be strings, got number'), b.errors.join('\n'));
});

test('AC5.2: subsetLaneSuites naming an undeclared suite is rejected (#5368)', () => {
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ ...EXAMPLE, subsetLaneSuites: ['e2e'] }) }));
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.includes('subsetLaneSuites: unknown suite "e2e" (declared: api, web)'), r.errors.join('\n'));
});

test('AC5.3: subsetLaneSuites repeating a name is rejected (#5368)', () => {
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ ...EXAMPLE, subsetLaneSuites: ['web', 'web'] }) }));
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.includes('subsetLaneSuites: "web" is listed more than once'), r.errors.join('\n'));
});

test('subsetLaneSuites reports each repeated name once, declared or not (#5368)', () => {
  const errs = (extra) => readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ ...EXAMPLE, ...extra }) })).errors;
  const count = (errors, msg) => errors.filter((e) => e === msg).length;
  const dup = (n) => `subsetLaneSuites: "${n}" is listed more than once`;
  assert.strictEqual(count(errs({ subsetLaneSuites: ['web', 'web', 'web'] }), dup('web')), 1);
  const u = errs({ subsetLaneSuites: ['e2e', 'e2e'] });
  assert.strictEqual(count(u, 'subsetLaneSuites: unknown suite "e2e" (declared: api, web)'), 1, u.join('\n'));
  assert.strictEqual(count(u, dup('e2e')), 1, u.join('\n'));
  const impact = { suite: 'api', command: 'x {files}', tests: ['**/*.test.ts'] };
  const i = errs({ impact, subsetLaneSuites: ['api', 'api'] });
  const imsg = 'subsetLaneSuites: "api" is impact.suite — its full command is the whole-suite run the full lane exists for';
  assert.strictEqual(count(i, imsg), 1, i.join('\n'));
  assert.strictEqual(count(i, dup('api')), 1, i.join('\n'));
});

test('AC5.4: subsetLaneSuites naming impact.suite is rejected (#5368)', () => {
  const impact = { suite: 'api', command: 'x {files}', tests: ['**/*.test.ts'] };
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ ...EXAMPLE, impact, subsetLaneSuites: ['api'] }) }));
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.includes('subsetLaneSuites: "api" is impact.suite — its full command is the whole-suite run the full lane exists for'), r.errors.join('\n'));
});

// #6626: the top-level testRuns key — which test commands the declaration says
// run the project's test files, and which files those are.
const TR_BASE = { commands: [{ run: 'x' }], files: ['a'] };
function trRead(testRuns) {
  return readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ ...EXAMPLE, ...(testRuns === undefined ? {} : { testRuns }) }) }));
}
function trErrors(testRuns) {
  const r = trRead(testRuns);
  assert.strictEqual(r.ok, false, `expected testRuns ${JSON.stringify(testRuns)} to be rejected`);
  return r.errors;
}

test('AC1.1: a valid testRuns object parses ok with the four lists', () => {
  const r = trRead({
    commands: [
      { run: 'pnpm test', picksFiles: true },
      { run: 'pnpm test -- --full', suite: 'api' },
      { run: 'go test', from: 'tui', via: 'go test -p {workers}' },
    ],
    files: ['apps/**/*.test.ts'],
  });
  assert.strictEqual(r.ok, true, (r.errors || []).join('\n'));
  assert.deepStrictEqual(r.decl.testRuns, {
    commands: [
      { run: 'pnpm test', via: null, picksFiles: true, from: null, suite: null },
      { run: 'pnpm test -- --full', via: null, picksFiles: false, from: null, suite: 'api' },
      { run: 'go test', via: 'go test -p {workers}', picksFiles: false, from: 'tui', suite: null },
    ],
    files: ['apps/**/*.test.ts'],
    workerEnv: [],
    ignore: [],
  });
});

test('AC1.1: workerEnv and ignore default to [] and keep declared values', () => {
  const r = trRead({ ...TR_BASE, workerEnv: ['VITEST_MAX_WORKERS'], ignore: ['zsh tests/'] });
  assert.strictEqual(r.ok, true, (r.errors || []).join('\n'));
  assert.deepStrictEqual(r.decl.testRuns.workerEnv, ['VITEST_MAX_WORKERS']);
  assert.deepStrictEqual(r.decl.testRuns.ignore, ['zsh tests/']);
  const d = trRead(TR_BASE);
  assert.deepStrictEqual([d.decl.testRuns.workerEnv, d.decl.testRuns.ignore], [[], []]);
});

test('AC2.1: testRuns false parses to decl.testRuns === false', () => {
  const r = trRead(false);
  assert.strictEqual(r.ok, true, (r.errors || []).join('\n'));
  assert.strictEqual(r.decl.testRuns, false);
});

test('AC2.2: no testRuns key parses to decl.testRuns === null', () => {
  const r = trRead(undefined);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.decl.testRuns, null);
});

test('AC3.1: testRuns that is neither false nor an object is an error', () => {
  const msg = 'testRuns: must be false or an object of {commands, files, workerEnv?, ignore?}';
  for (const v of [5, true, [], null, 'x']) assert.ok(trErrors(v).includes(msg), JSON.stringify(v));
  const all = trErrors({ commands: [{ run: 'x', suite: 'nope', from: '../up', bogus: 1 }], files: ['a'], extra: 1 });
  for (const e of [
    'testRuns: unknown key(s) "extra" (allowed: commands, files, workerEnv, ignore)',
    'testRuns.commands[0]: unknown key(s) "bogus" (allowed: run, via, picksFiles, from, suite)',
    'testRuns.commands[0].suite: unknown suite "nope" (declared: api, web)',
    'testRuns.commands[0].from: must be a relative folder with no .. segment',
  ]) assert.ok(all.includes(e), `${e}\n${all.join('\n')}`);
});

test('AC3.2: missing or empty commands is an error', () => {
  const msg = 'testRuns.commands: required — a non-empty array of {run, via?, picksFiles?, from?, suite?}';
  assert.ok(trErrors({ files: ['a'] }).includes(msg));
  assert.ok(trErrors({ commands: [], files: ['a'] }).includes(msg));
  assert.ok(trErrors({ commands: 'x', files: ['a'] }).includes(msg));
});

test('AC3.3: a command with no run is an error', () => {
  assert.ok(trErrors({ commands: [{ via: 'x' }], files: ['a'] }).includes('testRuns.commands[0].run: must be a non-empty string'));
});

test('AC3.4: a suite that names no declared suite is an error', () => {
  assert.ok(trErrors({ commands: [{ run: 'x', suite: 'nope' }], files: ['a'] }).includes('testRuns.commands[0].suite: unknown suite "nope" (declared: api, web)'));
});

test('AC3.4: a suite with no declared suites reads (declared: none)', () => {
  const r = readDeclaration('/d.json', fakeFs({ '/d.json': JSON.stringify({ checks: {}, rules: [], testRuns: { commands: [{ run: 'x', suite: 's' }], files: ['a'] } }) }));
  assert.ok(r.errors.includes('testRuns.commands[0].suite: unknown suite "s" (declared: none)'), (r.errors || []).join('\n'));
});

test('AC3.5: a from holding .. is an error', () => {
  assert.ok(trErrors({ commands: [{ run: 'x', from: '../up' }], files: ['a'] }).includes('testRuns.commands[0].from: must be a relative folder with no .. segment'));
});

test('AC3.6: an unknown key inside testRuns is an error', () => {
  assert.ok(trErrors({ ...TR_BASE, extra: 1 }).includes('testRuns: unknown key(s) "extra" (allowed: commands, files, workerEnv, ignore)'));
});

test('AC3.7: an unknown key inside a command is an error', () => {
  assert.ok(trErrors({ commands: [{ run: 'x', bogus: 1 }], files: ['a'] }).includes('testRuns.commands[0]: unknown key(s) "bogus" (allowed: run, via, picksFiles, from, suite)'));
});

test('Review focus: duplicate run words, Windows paths, bare-string commands and bad workerEnv are rejected', () => {
  const has = (testRuns, msg) => { const e = trErrors(testRuns); assert.ok(e.includes(msg), `${msg}\n${e.join('\n')}`); };
  has({ commands: [{ run: 'npm  test' }, { run: 'npm test' }], files: ['a'] }, 'testRuns.commands[1].run: duplicates commands[0].run');
  const from = 'testRuns.commands[0].from: must be a relative folder with no .. segment';
  for (const f of ['C:\\x', '..\\x', '/abs', '\\abs', '']) has({ commands: [{ run: 'x', from: f }], files: ['a'] }, from);
  has({ commands: [{ run: 'x', from: 5 }], files: ['a'] }, from);
  has({ commands: [{ run: 'x' }], files: ['/abs/**'] }, 'testRuns.files: entries must be relative globs with no .. segment, got "/abs/**"');
  has({ commands: [{ run: 'x' }], files: ['../x/**'] }, 'testRuns.files: entries must be relative globs with no .. segment, got "../x/**"');
  has({ commands: ['npm test'], files: ['a'] }, 'testRuns.commands[0]: must be an object');
  has({ ...TR_BASE, workerEnv: ['1BAD'] }, 'testRuns.workerEnv: "1BAD" is not an environment variable name');
  has({ ...TR_BASE, workerEnv: 'X' }, 'testRuns.workerEnv: must be an array of environment variable names');
  has({ commands: [{ run: 'x', picksFiles: 'yes' }], files: ['a'] }, 'testRuns.commands[0].picksFiles: must be a boolean when present');
  for (const v of ['', '  ']) has({ commands: [{ run: 'x', via: v }], files: ['a'] }, 'testRuns.commands[0].via: must be a non-empty string when present');
  for (const v of ['', '  ']) has({ ...TR_BASE, ignore: [v] }, 'testRuns.ignore: must be an array of non-empty leading-word strings');
  has({ ...TR_BASE, ignore: 'zsh' }, 'testRuns.ignore: must be an array of non-empty leading-word strings');
  has({ commands: [{ run: '   ' }], files: ['a'] }, 'testRuns.commands[0].run: must be a non-empty string');
  const filesRequired = 'testRuns.files: required — a non-empty array of test-file globs relative to the checkout root';
  has({ commands: [{ run: 'x' }], files: [] }, filesRequired);
  has({ commands: [{ run: 'x' }] }, filesRequired);
  has({ commands: [{ run: 'x' }], files: [5] }, 'testRuns.files: entries must be non-empty strings');
  has({ commands: [{ run: 'x' }], files: [''] }, 'testRuns.files: entries must be non-empty strings');
  has({ commands: [{ run: 'x' }], files: ['  '] }, 'testRuns.files: entries must be non-empty strings');
  has({ commands: [{ run: 'x', suite: 5 }], files: ['a'] }, 'testRuns.commands[0].suite: unknown suite 5 (declared: api, web)');
});

test('whitespace-only or whitespace-padded from and files entries are rejected', () => {
  const from = 'testRuns.commands[0].from: must be a relative folder with no .. segment';
  for (const f of ['   ', ' a', 'a ']) {
    assert.ok(trErrors({ commands: [{ run: 'x', from: f }], files: ['a'] }).includes(from), JSON.stringify(f));
  }
  const files = (g) => `testRuns.files: entries must be relative globs with no .. segment, got ${JSON.stringify(g)}`;
  for (const g of [' a/**', 'a/** ']) {
    assert.ok(trErrors({ commands: [{ run: 'x' }], files: [g] }).includes(files(g)), JSON.stringify(g));
  }
  assert.strictEqual(trRead({ commands: [{ run: 'x', from: 'apps/api' }], files: ['a/**'] }).ok, true);
});

test('a duplicate run is judged only against valid earlier runs, and a clean testRuns adds no errors', () => {
  const e = trErrors({ commands: [{ run: ' ' }, { run: ' ' }], files: ['a'] });
  assert.ok(!e.some((m) => m.includes('duplicates')), e.join('\n'));
  assert.strictEqual(trRead({ commands: [{ run: 'a b' }, { run: 'a c' }], files: ['x/**'] }).ok, true);
});

test('the parsed decl key set is pinned (#6626)', () => {
  const r = trRead(undefined);
  assert.deepStrictEqual(Object.keys(r.decl).sort(), [
    'checks', 'suites', 'toolScoped', 'retry', 'rules', 'flaky', 'preExisting', 'generated', 'impact', 'ci', 'localRuns', 'ciSkipped', 'draftPr', 'subsetLaneSuites', 'concurrency', 'testRuns',
  ].sort());
});

// #5643: the scope-path helpers verify.js and qa-stamp.js share.
const SCOPE_HELPERS = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'declaration.js');

test('resolveScopePath: absolute as given, relative joined to the toplevel, else the fallback dir', () => {
  const { resolveScopePath } = require(SCOPE_HELPERS);
  const abs = path.resolve('/x/abs.json');
  assert.strictEqual(resolveScopePath(abs, '/top', '/fb'), abs);
  assert.strictEqual(resolveScopePath('a/b.json', '/top', '/fb'), path.join('/top', 'a/b.json'));
  assert.strictEqual(resolveScopePath('a/b.json', null, '/fb'), path.join('/fb', 'a/b.json'));
});

test('scopeSelfPath: forward-slash repo-relative path inside the toplevel, null for no toplevel, outside, or the root itself', () => {
  const fs = require('fs');
  const os = require('os');
  const { scopeSelfPath } = require(SCOPE_HELPERS);
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-scope-self-'));
  try {
    fs.mkdirSync(path.join(top, '.claude-tweaks'));
    const decl = path.join(top, '.claude-tweaks', 'verify-scope.json');
    fs.writeFileSync(decl, '{}');
    assert.strictEqual(scopeSelfPath(decl, top), '.claude-tweaks/verify-scope.json');
    assert.strictEqual(scopeSelfPath(decl, null), null);
    assert.strictEqual(scopeSelfPath(path.join(os.tmpdir(), 'elsewhere.json'), top), null);
    assert.strictEqual(scopeSelfPath(top, top), null);
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
});
