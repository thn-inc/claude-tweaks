// tests/verify-scope-declaration.test.js — pins this repo's own
// .claude-tweaks/verify-scope.json (#1924): it parses, no source path maps
// to [], and the engine classifies the two canonical deltas as the parent
// design intends (ledger rows → none, skill prose → impact-selected via the
// test-impact map, #4024). Reads the live file deliberately — the
// declaration IS the contract.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO_ROOT = path.join(__dirname, '..');
const DECL = path.join(REPO_ROOT, '.claude-tweaks', 'verify-scope.json');
const { readDeclaration } = require(path.join(REPO_ROOT, 'plugin', 'bin', 'lib', 'verify', 'declaration.js'));
const { selectScope } = require(path.join(REPO_ROOT, 'plugin', 'bin', 'lib', 'verify', 'scope.js'));
const { encodeImpactMap, parseImpactMap } = require(path.join(REPO_ROOT, 'plugin', 'bin', 'lib', 'verify', 'impact.js'));
const { BOOKKEEPING_RULES } = require(path.join(REPO_ROOT, 'plugin', 'bin', 'lib', 'init', 'verify-scope-starter.js'));
const { readText } = require('./helpers/read-skill');
const VERIFY_JS = path.join(REPO_ROOT, 'plugin', 'bin', 'verify.js');
const STAMP = { sha: 'a'.repeat(40), fullSha: 'a'.repeat(40), scope: 'full' };

test('AC6.1: this repo declares localRuns "on-request" beside its ci block (#5370)', () => {
  const r = readDeclaration(DECL);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.strictEqual(r.decl.localRuns, 'on-request');
  assert.deepStrictEqual(Object.keys(r.decl.ci), ['tests']);
});

test('AC6.1: verify.js --stamp-status --scope reads this checkout\'s declaration with no validation error (#5370)', () => {
  const out = execFileSync(process.execPath, [VERIFY_JS, '--stamp-status', '--scope', '.claude-tweaks/verify-scope.json'],
    { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, CT_TEST_SUITE_SLOT_HELD: '1' } });
  assert.strictEqual(JSON.parse(out).scopeError, null);
  // Control: the same file with its ci block removed fails on the key, so this check can go red.
  const raw = JSON.parse(fs.readFileSync(DECL, 'utf8'));
  delete raw.ci;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'decl-5370-'));
  try {
    fs.writeFileSync(path.join(dir, 'verify-scope.json'), JSON.stringify(raw));
    const bad = readDeclaration(path.join(dir, 'verify-scope.json'));
    assert.strictEqual(bad.ok, false);
    assert.match(bad.errors[0], /^localRuns: needs a ci block/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('this repo declares its own verify scope and it passes readDeclaration (#1924 AC5, #3337)', () => {
  assert.ok(fs.existsSync(DECL), 'missing .claude-tweaks/verify-scope.json');
  const r = readDeclaration(DECL);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.deepStrictEqual(r.decl.suites, ['tests', 'journeys', 'macos']);
  assert.strictEqual(r.decl.checks.tests.tests, 'node tools/run-tests.js --full');
  for (const rule of r.decl.rules) {
    if (rule.match === 'docs/journeys/**') {
      assert.deepStrictEqual(rule.suites, ['journeys'], 'docs/journeys/** maps to the journeys suite only');
      continue;
    }
    if (rule.match === 'tests/**/*.macos.test.js') {
      assert.deepStrictEqual(rule.suites, ['macos'], 'a macOS-only test file maps to the macos suite only (#6643)');
      assert.strictEqual(rule.static, true, 'a macOS-only test file keeps the static checks (#6643)');
      continue;
    }
    if (rule.impact === true) continue;
    assert.ok(rule.suites === '*' || (Array.isArray(rule.suites) && rule.suites.length === 0), `rule ${rule.match} must be "*" or []`);
  }
  // #4024: the test runner and the map builder change how every test runs or
  // how the map is built, not what a test reads — every suite; the rest of
  // plugin/tests/tools goes through the test-impact map.
  const EVERY_SUITE = ['tools/run-tests.js', 'tools/test-impact/**'];
  for (const rule of r.decl.rules) {
    if (!/^(plugin|tests|tools)\//.test(rule.match)) continue;
    if (rule.match === 'tests/**/*.macos.test.js') continue; // #6643: its own macos rule, pinned above
    if (EVERY_SUITE.includes(rule.match)) assert.strictEqual(rule.suites, '*', `${rule.match} must map to every suite`);
    else assert.strictEqual(rule.impact, true, `${rule.match} must be an impact rule`);
  }
  const matches = r.decl.rules.map((rule) => rule.match);
  for (const m of [...EVERY_SUITE, 'plugin/**', 'tests/**', 'tools/**']) assert.ok(matches.includes(m), `missing rule ${m}`);
  for (const m of EVERY_SUITE) assert.ok(matches.indexOf(m) < matches.indexOf('tools/**'), `${m} must precede tools/** (first match wins)`);
  assert.ok(!matches.includes('plugin/skills/**'), 'plugin/skills/** is covered by plugin/**');
  // Root markdown and docs go through the map too; docs/** sits below every
  // specific docs rule so those keep winning, and nothing catches everything.
  for (const m of ['docs/**', '*.md']) {
    const rule = r.decl.rules[matches.indexOf(m)];
    assert.ok(rule && rule.impact === true, `${m} must be an impact rule`);
  }
  for (const m of matches.filter((x) => x.startsWith('docs/') && x !== 'docs/**')) {
    assert.ok(matches.indexOf(m) < matches.indexOf('docs/**'), `${m} must precede docs/** (first match wins)`);
  }
  assert.ok(!matches.includes('**'), 'no catch-all rule — an unknown path fails closed to full');
  assert.strictEqual(r.decl.impact.suite, 'tests');
  assert.ok(r.decl.impact.command.includes('--files-from {files}'), r.decl.impact.command);
  assert.ok(r.decl.impact.fetch.includes('tools/test-impact.js fetch'), r.decl.impact.fetch);
});

// #4347: the full `tests` run is taken from the PR's test.yml `test` job whenever
// HEAD is that PR's head. The suite runs in parallel `shard` jobs (`node tools/test-container.js
// run -- --shard i/n`, inside the test image), and the `test` job prints their merged log, so
// that one job's log still carries the whole suite verify.js reads.
const TEST_WORKFLOW = path.join(REPO_ROOT, '.github', 'workflows', 'test.yml');
const SHARD_FACTS = {
  // A job's name is its key unless it sets `name:`, and the ci source matches the name.
  'a job keyed `test` with no name: override, run after a red shard but not after a cancel':
    /^ {2}test:\n {4}needs: shard\n {4}if: \$\{\{ !cancelled\(\) \}\}\n {4}runs-on: [^\n]+\n(?: {4}timeout-minutes: \d+\n)? {4}steps:\n/m,
  'each shard runs its slice inside the image, keeping the exit code through tee': /^ {8}shell: bash\n {8}run: node tools\/test-container\.js run -- --shard \$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\} \| tee "\$RUNNER_TEMP\/shard-\$\{\{ matrix\.shard \}\}\.tap"\n/m,
  'the shard jobs run on ubuntu-24.04-arm': /^ {4}name: shard \$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}\n {4}runs-on: ubuntu-24\.04-arm\n/m,
  'the shards need build-image': /^ {4}needs: build-image\n/m,
  'shards do not cancel each other': /^ {6}fail-fast: false\n/m,
  'each shard uploads its log even when red': /^ {6}- uses: actions\/upload-artifact@v\d+\n {8}if: always\(\)\n {8}with:\n {10}name: shard-tap-\$\{\{ matrix\.shard \}\}\n/m,
  'test prints the merged log': /^ {8}run: node tools\/merge-shard-logs\.js --expect (\d+) "\$RUNNER_TEMP\/shards"\n/m,
  'test is red when any shard was': /^ {6}- name: Fail when any shard did not succeed\n {8}if: needs\.shard\.result != 'success'\n/m,
  'pull_request trigger': /^on:\n {2}pull_request:\n/m,
};
const missingShardFacts = (text) => Object.keys(SHARD_FACTS).filter((k) => !SHARD_FACTS[k].test(text));

test('the declaration runs the post-merge Windows job\'s per-file reruns four at a time (#5189)', () => {
  const r = readDeclaration(DECL);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.strictEqual(r.decl.concurrency.reruns, 4);
});

test('the tests suite declares test.yml\'s test job as its CI source, and that job prints the whole sharded suite run (#4347)', () => {
  const r = readDeclaration(DECL);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.deepStrictEqual(Object.keys(r.decl.ci), ['tests']);
  assert.strictEqual(r.decl.ci.tests.workflow, 'test.yml');
  assert.strictEqual(r.decl.ci.tests.job, 'test');
  assert.strictEqual(r.decl.checks.tests.tests, 'node tools/run-tests.js --full', 'the shards run the suite the declaration names');
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.scripts.test, 'node tools/run-tests.js', 'npm test (the shards) and the declaration run the same runner');
  const workflow = readText(TEST_WORKFLOW);
  assert.deepStrictEqual(missingShardFacts(workflow), []);
  // The shard count is written twice; a mismatch drops a slice or waits on one that never ran.
  const matrix = /^ {8}shard: \[([\d, ]+)\]\n/m.exec(workflow);
  assert.ok(matrix, 'test.yml must list its shards as `shard: [1, 2, ...]`');
  const shards = matrix[1].split(',').map((s) => Number(s.trim()));
  assert.deepStrictEqual(shards, shards.map((_, i) => i + 1), 'shards must be numbered 1..n');
  assert.strictEqual(Number(SHARD_FACTS['test prints the merged log'].exec(workflow)[1]), shards.length,
    '--expect must equal the number of matrix shards');
  // Each fact goes red on its own: strip only its match and the predicate names exactly it.
  for (const [fact, re] of Object.entries(SHARD_FACTS)) {
    const doctored = workflow.replace(re, '');
    assert.notStrictEqual(doctored, workflow, fact);
    assert.deepStrictEqual(missingShardFacts(doctored), [fact]);
  }
});

// #6645: the image is built once in `build-image` and shared through the Actions cache. The shared
// composite action (.github/actions/test-image) holds the hash, lookup, build and save steps; it is
// used by test.yml's build-image job and by test-image.yml, which saves the entry from main (a cache
// saved on a pull request's ref is readable by that pull request only). The combined `actions/cache@`
// cannot both look up (lookup-only saves nothing in its post-step) and save, so the action restores
// with lookup-only and saves with an explicit step after `docker save`.
const TEST_IMAGE_ACTION = path.join(REPO_ROOT, '.github', 'actions', 'test-image', 'action.yml');
const TEST_IMAGE_WORKFLOW = path.join(REPO_ROOT, '.github', 'workflows', 'test-image.yml');
const jobSection = (text, key) => {
  const m = new RegExp(`^ {2}${key}:\\n[\\s\\S]*?(?=^ {2}[\\w-]+:\\n|(?![\\s\\S]))`, 'm').exec(text);
  return m ? m[0] : '';
};
const stepsOf = (section, indent) => section.split(new RegExp(`^ {${indent}}- `, 'm')).slice(1);
const stepNamed = (steps, name) => steps.find((s) => s.startsWith(`name: ${name}\n`)) || '';
const MISS = "if: steps.cache.outputs.cache-hit != 'true'";
const HASH_KEY = 'key: test-image-${{ steps.hash.outputs.hash }}';
const SPARSE = /^ {10}sparse-checkout: \|\n {12}tools\n {12}\.github\/actions\n/m;
// Every fact is a predicate over the three workflow texts; a fact whose step is missing is false.
const cacheFacts = ({ action, test, push }) => {
  const a = stepsOf(action, 4);
  const hash = stepNamed(a, 'Hash the image definition');
  const lookup = stepNamed(a, 'Look the image up in the cache');
  const build = stepNamed(a, 'Build the image');
  const dockerSave = stepNamed(a, 'Save the image to a file');
  const save = stepNamed(a, 'Cache the image');
  const bi = jobSection(test, 'build-image');
  const sh = stepsOf(jobSection(test, 'shard'), 6);
  const restore = stepNamed(sh, 'Restore the test image');
  const load = stepNamed(sh, 'Load the test image');
  return {
    'the lookup step is actions/cache/restore@v6': /^ {6}uses: actions\/cache\/restore@v6$/m.test(lookup),
    'the lookup step has id: cache': /^ {6}id: cache$/m.test(lookup),
    'the lookup is lookup-only': /^ {8}lookup-only: true$/m.test(lookup),
    'the lookup key is test-image-{hash}': lookup.includes(HASH_KEY),
    'the docker build step runs only on a miss': build.includes(MISS),
    'the docker save step runs only on a miss': dockerSave.includes(MISS),
    'the cache save step is actions/cache/save@v6': /^ {6}uses: actions\/cache\/save@v6$/m.test(save),
    'the cache save step runs only on a miss': save.includes(MISS),
    'the cache save key is test-image-{hash}': save.includes(HASH_KEY),
    'the cache save step comes after docker save': dockerSave !== '' && save !== '' && a.indexOf(dockerSave) < a.indexOf(save),
    'no step uses the combined actions/cache@': !/uses: actions\/cache@/.test(action),
    'the hash step fails on an empty hash': hash.includes('test -n "$hash"'),
    'the hash step writes the hash and the tag outputs': hash.includes('echo "hash=$hash" >> "$GITHUB_OUTPUT"') && hash.includes('echo "tag=$tag" >> "$GITHUB_OUTPUT"'),
    'the build and save steps take the tag from the hash step': [build, dockerSave].every((s) => s.includes('TAG: ${{ steps.hash.outputs.tag }}') && s.includes('"$TAG"')),
    'every run step of the action sets shell: bash': a.filter((s) => /^ {6}run:/m.test(s)).every((s) => /^ {6}shell: bash$/m.test(s)) && a.some((s) => /^ {6}run:/m.test(s)),
    'the action exports hash': /^outputs:\n {2}hash:\n(?: {4}[^\n]+\n)*? {4}value: \$\{\{ steps\.hash\.outputs\.hash \}\}\n/m.test(action),
    'build-image uses the shared action as step image': /^ {8}id: image\n {8}uses: \.\/\.github\/actions\/test-image\n/m.test(bi),
    'build-image exports the hash of that step': /^ {6}hash: \$\{\{ steps\.image\.outputs\.hash \}\}$/m.test(bi),
    'build-image checks out .github/actions': SPARSE.test(bi),
    'the shard restores with actions/cache/restore@v6': /^ {8}uses: actions\/cache\/restore@v6$/m.test(restore),
    'the shard restore key is test-image-{build-image hash}': restore.includes('key: test-image-${{ needs.build-image.outputs.hash }}'),
    'the shard loads the image with docker load': /docker load -i /.test(load),
    'the shard loads only on a cache hit': load.includes("if: steps.cache.outputs.cache-hit == 'true'"),
    'test-image.yml triggers on push to main': /^on:\n {2}push:\n {4}branches: \[main\]\n/m.test(push),
    'test-image.yml has no paths filter': !/^ {4}paths(-ignore)?:/m.test(push),
    'test-image.yml can be dispatched': /^ {2}workflow_dispatch: \{\}$/m.test(push),
    'test-image.yml runs on ubuntu-24.04-arm': /^ {4}runs-on: ubuntu-24\.04-arm$/m.test(push),
    'test-image.yml uses the shared action': /^ {8}uses: \.\/\.github\/actions\/test-image$/m.test(push),
    'test-image.yml checks out .github/actions': SPARSE.test(push),
    'test-image.yml never cancels a build in progress': /^concurrency:\n {2}group: [^\n]+\n {2}cancel-in-progress: false\n/m.test(push),
    'test-image.yml keys its concurrency group on the commit, so a queued push is never cancelled': /^concurrency:\n {2}group: test-image-\$\{\{ github\.sha \}\}\n/m.test(push),
  };
};
const failingFacts = (files) => Object.entries(cacheFacts(files)).filter(([, ok]) => !ok).map(([k]) => k);
// Rewrites only inside the step (or job) block that starts at `anchor`, up to the next list item or job.
const inBlock = (text, anchor, from, to) => {
  const s = text.indexOf(anchor);
  assert.ok(s >= 0, `no block starts at ${anchor}`);
  const m = /\n {4,6}- |\n {2}[\w-]+:\n/.exec(text.slice(s + anchor.length));
  const e = m ? s + anchor.length + m.index + 1 : text.length;
  const block = text.slice(s, e);
  assert.ok(block.includes(from), `${anchor} has no ${from}`);
  return text.slice(0, s) + block.replace(from, () => to) + text.slice(e);
};
const dropLine = (text, anchor, line) => inBlock(text, anchor, line, '');

test('the image is hashed, looked up, built and saved by one shared action that build-image and a main-branch workflow both use, and every cache fact fails on its own (#6645)', () => {
  const files = { action: readText(TEST_IMAGE_ACTION), test: readText(TEST_WORKFLOW), push: readText(TEST_IMAGE_WORKFLOW) };
  assert.deepStrictEqual(failingFacts(files), []);
  const N = (n) => `    - name: ${n}\n`;
  const LOOKUP = N('Look the image up in the cache');
  const SAVEF = N('Save the image to a file');
  const CACHE = N('Cache the image');
  const BUILD = N('Build the image');
  const SHARD_RESTORE = '      - name: Restore the test image\n';
  const SHARD_LOAD = '      - name: Load the test image\n';
  const act = (fn) => (f) => ({ ...f, action: fn(f.action) });
  const tst = (fn) => (f) => ({ ...f, test: fn(f.test) });
  const psh = (fn) => (f) => ({ ...f, push: fn(f.push) });
  const mutations = [
    ['the lookup step is actions/cache/restore@v6', act((t) => inBlock(t, LOOKUP, 'actions/cache/restore@v6', 'actions/cache/other@v6'))],
    ['the lookup step has id: cache', act((t) => dropLine(t, LOOKUP, '      id: cache\n'))],
    ['the lookup is lookup-only', act((t) => dropLine(t, LOOKUP, '        lookup-only: true\n'))],
    ['the lookup key is test-image-{hash}', act((t) => inBlock(t, LOOKUP, HASH_KEY, 'key: test-image'))],
    ['the docker build step runs only on a miss', act((t) => dropLine(t, BUILD, `      ${MISS}\n`))],
    ['the docker save step runs only on a miss', act((t) => dropLine(t, SAVEF, `      ${MISS}\n`))],
    ['the cache save step is actions/cache/save@v6', act((t) => inBlock(t, CACHE, 'actions/cache/save@v6', 'actions/cache/other@v6'))],
    ['the cache save step runs only on a miss', act((t) => dropLine(t, CACHE, `      ${MISS}\n`))],
    ['the cache save key is test-image-{hash}', act((t) => inBlock(t, CACHE, HASH_KEY, 'key: test-image'))],
    ['the cache save step comes after docker save', act((t) => {
      const i = t.indexOf(CACHE);
      const block = t.slice(i);
      return t.slice(0, t.indexOf(SAVEF)) + block + t.slice(t.indexOf(SAVEF), i);
    })],
    ['no step uses the combined actions/cache@', act((t) => `${t}    - uses: actions/cache@v6\n`)],
    ['the hash step fails on an empty hash', act((t) => t.replace(/ {8}test -n "\$hash"[^\n]*\n/, ''))],
    ['the hash step writes the hash and the tag outputs', act((t) => t.replace(/ {8}echo "tag=\$tag" >> "\$GITHUB_OUTPUT"\n/, ''))],
    ['the build and save steps take the tag from the hash step', act((t) => inBlock(t, BUILD, 'TAG: ${{ steps.hash.outputs.tag }}', 'TAG: x'))],
    ['every run step of the action sets shell: bash', act((t) => dropLine(t, BUILD, '      shell: bash\n'))],
    ['the action exports hash', act((t) => t.replace('    value: ${{ steps.hash.outputs.hash }}', '    value: x'))],
    ['build-image uses the shared action as step image', tst((t) => t.replace('uses: ./.github/actions/test-image', 'uses: ./.github/actions/other'))],
    ['build-image exports the hash of that step', tst((t) => t.replace('hash: ${{ steps.image.outputs.hash }}', 'hash: x'))],
    ['build-image checks out .github/actions', tst((t) => t.replace('            .github/actions\n', ''))],
    ['the shard restores with actions/cache/restore@v6', tst((t) => inBlock(t, SHARD_RESTORE, 'actions/cache/restore@v6', 'actions/cache/other@v6'))],
    ['the shard restore key is test-image-{build-image hash}', tst((t) => inBlock(t, SHARD_RESTORE, 'key: test-image-${{ needs.build-image.outputs.hash }}', 'key: test-image'))],
    ['the shard loads the image with docker load', tst((t) => inBlock(t, SHARD_LOAD, 'docker load -i', 'docker inspect -i'))],
    ['the shard loads only on a cache hit', tst((t) => dropLine(t, SHARD_LOAD, "        if: steps.cache.outputs.cache-hit == 'true'\n"))],
    ['test-image.yml triggers on push to main', psh((t) => t.replace('    branches: [main]', '    branches: [trunk]'))],
    ['test-image.yml has no paths filter', psh((t) => t.replace('    branches: [main]\n', '    branches: [main]\n    paths: [tools/**]\n'))],
    ['test-image.yml can be dispatched', psh((t) => t.replace('  workflow_dispatch: {}\n', ''))],
    ['test-image.yml runs on ubuntu-24.04-arm', psh((t) => t.replace('runs-on: ubuntu-24.04-arm', 'runs-on: ubuntu-latest'))],
    ['test-image.yml uses the shared action', psh((t) => t.replace('uses: ./.github/actions/test-image', 'uses: ./.github/actions/other'))],
    ['test-image.yml checks out .github/actions', psh((t) => t.replace('            .github/actions\n', ''))],
    ['test-image.yml never cancels a build in progress', psh((t) => t.replace('cancel-in-progress: false', 'cancel-in-progress: true'))],
    ['test-image.yml keys its concurrency group on the commit, so a queued push is never cancelled', psh((t) => t.replace('group: test-image-${{ github.sha }}', 'group: test-image-${{ github.ref }}'))],
  ];
  // Every fact has a mutation, and each mutation changes the text and turns exactly its own fact red.
  assert.deepStrictEqual(mutations.map(([f]) => f).sort(), Object.keys(cacheFacts(files)).sort());
  for (const [fact, mutate] of mutations) {
    const doctored = mutate(files);
    assert.notDeepStrictEqual(doctored, files, `mutation changes nothing: ${fact}`);
    assert.deepStrictEqual(failingFacts(doctored), [fact]);
  }
});

test('AC10.1: the changed workflow is still test.yml with a job keyed test and no name: override (#6645)', () => {
  const workflow = readText(TEST_WORKFLOW);
  assert.match(workflow, SHARD_FACTS['a job keyed `test` with no name: override, run after a red shard but not after a cancel']);
  const r = readDeclaration(DECL);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  assert.strictEqual(r.decl.ci.tests.workflow, 'test.yml');
  assert.strictEqual(r.decl.ci.tests.job, 'test');
});

// #5319: a bare local `npm test` runs only the impact-selected files, so every caller that needs the whole
// suite must say so (--shard, --record-durations or --full) or rely on CI being set. Scans the live workflows.
const WORKFLOW_DIR = path.join(REPO_ROOT, '.github', 'workflows');
const SUITE_RUN = /\bnpm test\b(?!:)|\bnode\s+\S*run-tests\.js|\bnode\s+\S*test-container\.js\s+run\b/;
const TRACER_RUN = /\bnode\s+\S*test-impact\.js\s+trace\b/;
const WHOLE_SUITE_FLAG = /--(shard|full|record-durations)\b/;
function workflowSuiteLines() {
  const found = [];
  for (const name of fs.readdirSync(WORKFLOW_DIR).filter((f) => f.endsWith('.yml')).sort()) {
    const text = readText(path.join(WORKFLOW_DIR, name));
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*#/.test(line)) continue;
      if (SUITE_RUN.test(line)) found.push({ name, line, kind: 'suite' });
      else if (TRACER_RUN.test(line)) found.push({ name, line, kind: 'tracer' });
    }
  }
  return found;
}

test('AC6.1: every workflow that runs the suite asks for the whole suite (#5319)', () => {
  const found = workflowSuiteLines();
  assert.ok(found.length > 0, 'the scan matched no suite-running line');
  assert.ok(found.some((f) => f.name === 'test.yml' && f.kind === 'suite' && /--shard\b/.test(f.line)), 'test.yml shard line not found');
  assert.ok(found.some((f) => f.name === 'windows-regression.yml' && f.kind === 'suite'), 'windows-regression.yml npm test line not found');
  assert.ok(found.some((f) => f.name === 'test-impact-map.yml' && f.kind === 'tracer'), 'test-impact-map.yml tracer line not found');
  for (const f of found.filter((x) => x.kind === 'suite')) {
    assert.match(f.line, WHOLE_SUITE_FLAG, `${f.name} runs the suite without --shard, --full or --record-durations: ${f.line.trim()}`);
  }
  // The tracer's whole-suite guarantee is its own spawn of run-tests.js, not the workflow line.
  const tracer = readText(path.join(REPO_ROOT, 'tools', 'test-impact.js'));
  assert.match(tracer, /'run-tests\.js'\)\s*,\s*'--full'\s*\]/, "tools/test-impact.js must spawn run-tests.js with '--full'");
  // The remaining whole-suite callers rely on CI being set.
  for (const name of fs.readdirSync(WORKFLOW_DIR).filter((f) => f.endsWith('.yml'))) {
    const text = readText(path.join(WORKFLOW_DIR, name));
    assert.doesNotMatch(text, /^\s*CI:\s*(''|""|false)?\s*$/m, `${name} blanks CI`);
    assert.doesNotMatch(text, /\bunset CI\b/, `${name} unsets CI`);
  }
});

test('AC5.1: verify.js\'s selection still picks a test that reads a changed module, and the tests check\'s full command ends with --full (run-tests.js\'s whole-suite flag, pinned by tests/run-tests-default-run.test.js) (#5319)', () => {
  const { decl } = readDeclaration(DECL);
  const parsed = parseImpactMap(JSON.stringify(encodeImpactMap({
    commit: 'b'.repeat(40), tracedAt: '2026-11-13T00:00:00Z', exitCode: 0, node: 'v20.0.0',
    tests: {
      'tests/bin-lib/dispatch/queue-pull.test.js': { f: ['plugin/bin/lib/dispatch/queue-pull.js'] },
      'tests/other.test.js': { f: ['plugin/bin/verify.js'] },
    },
  })));
  assert.strictEqual(parsed.ok, true);
  const ctx = { map: parsed.map, problem: null, headTests: ['tests/bin-lib/dispatch/queue-pull.test.js', 'tests/other.test.js'] };
  const sel = (files) => selectScope({ decl, files, stamp: STAMP, impact: ctx });
  assert.ok(sel(['plugin/bin/lib/dispatch/queue-pull.js']).impact.files.includes('tests/bin-lib/dispatch/queue-pull.test.js'));
  assert.ok(!sel(['plugin/bin/verify.js']).impact.files.includes('tests/bin-lib/dispatch/queue-pull.test.js'));
  assert.ok(decl.checks.tests.tests.endsWith('--full'), decl.checks.tests.tests);
  assert.ok(decl.impact.command.includes('--files-from {files}'), decl.impact.command);
});

// #4024 expand-contract: the installed plugin build reads this committed file with code that predates
// `impact`, and that reader rejects any rule lacking `suites` (a usage error, not a full-run fallback).
// Every impact rule therefore also carries `"suites": "*"` — older readers run full, current ones ignore it.
// Removal condition: once no installed build older than the release shipping `impact` can read this file.
test('every impact rule also carries the "*" legacy fallback an older reader needs (#4024 expand-contract)', () => {
  const raw = JSON.parse(fs.readFileSync(DECL, 'utf8'));
  const impactRules = raw.rules.filter((rule) => rule.impact === true);
  assert.ok(impactRules.length > 0, 'no impact rules found');
  for (const rule of impactRules) assert.strictEqual(rule.suites, '*', `${rule.match} lacks the legacy suites fallback`);
});

test('a ledger-row delta resolves to none; a skill-prose delta is impact-selected, else its suite runs full (#1924 AC5, #4024)', () => {
  const { decl } = readDeclaration(DECL);
  const sel = (files, impact = null) => selectScope({ decl, files, stamp: STAMP, impact });
  assert.strictEqual(sel(['docs/plans/2026-09-05-spec-1921-ledger.md']).mode, 'none');
  assert.strictEqual(sel(['.claude-tweaks/pipelines/2026-09-05T193518-x/spec-1/work/1-spec.md']).mode, 'none');
  // No catch-all: a path no rule names (package.json, .gitignore) fails closed to full.
  for (const p of ['package.json', '.gitignore', '.claude-tweaks/verify-scope.json']) {
    assert.strictEqual(sel([p]).mode, 'full', p);
    assert.deepStrictEqual(sel([p]).unmatched, [p]);
  }

  // A fixture map: one test reads the skill file, one reads verify.js.
  const parsed = parseImpactMap(JSON.stringify(encodeImpactMap({
    commit: 'b'.repeat(40), tracedAt: '2026-10-24T00:00:00Z', exitCode: 0, node: 'v20.0.0',
    tests: { 'tests/a.test.js': { f: ['plugin/skills/test/SKILL.md'] }, 'tests/b.test.js': { f: ['plugin/bin/verify.js'] } },
  })));
  assert.strictEqual(parsed.ok, true);
  const ctx = { map: parsed.map, problem: null, headTests: ['tests/a.test.js', 'tests/b.test.js'] };
  const prose = sel(['plugin/skills/test/SKILL.md'], ctx);
  assert.strictEqual(prose.mode, 'scoped');
  assert.deepStrictEqual(prose.suites, ['tests']);
  assert.deepStrictEqual(prose.impact.files, ['tests/a.test.js']);
  assert.strictEqual(prose.impact.fallback, null);
  assert.deepStrictEqual(sel(['plugin/bin/verify.js', 'docs/plans/x-ledger.md'], ctx).impact.files, ['tests/b.test.js']);

  // No map context: the impact suite runs its full command and names why.
  const noMap = sel(['plugin/skills/test/SKILL.md']);
  assert.strictEqual(noMap.impact.fallback, 'map-missing');
  assert.strictEqual(noMap.impact.files, null);
  assert.deepStrictEqual(noMap.suites, ['tests']);
  // A changed test runner is never impact-selected: every suite runs.
  assert.strictEqual(sel(['tools/run-tests.js'], ctx).mode, 'full');
  assert.strictEqual(sel(['tools/test-impact/tracer.js'], ctx).mode, 'full');
});

test('the common superseding paths are static impact rules (#4321)', () => {
  const { decl } = readDeclaration(DECL);
  for (const m of ['.claude/**', '.github/workflows/**', '.github/actions/**', 'perf/**', '.release-please-manifest.json']) {
    const rule = decl.rules.find((x) => x.match === m);
    assert.ok(rule && rule.impact === true, `${m} must be an impact rule`);
    assert.strictEqual(rule.static, true, `${m} keeps the static checks`);
  }
});

// Selects `file` as the only change, against a map where tests/a.test.js alone traces it.
function selectTracedBy(decl, file) {
  const parsed = parseImpactMap(JSON.stringify(encodeImpactMap({
    commit: 'b'.repeat(40), tracedAt: '2026-11-02T00:00:00Z', exitCode: 0, node: 'v20.0.0',
    tests: { 'tests/a.test.js': { f: [file] }, 'tests/b.test.js': { f: ['plugin/bin/verify.js'] } },
  })));
  assert.strictEqual(parsed.ok, true);
  const ctx = { map: parsed.map, problem: null, headTests: ['tests/a.test.js', 'tests/b.test.js'] };
  return selectScope({ decl, files: [file], stamp: STAMP, statuses: { [file]: 'M' }, impact: ctx });
}

test('AC3.1: a project-skill-only delta is impact-selected, not superseded (#4321)', () => {
  const { decl } = readDeclaration(DECL);
  const sel = selectTracedBy(decl, '.claude/skills/x/SKILL.md');
  assert.strictEqual(sel.mode, 'scoped');
  assert.deepStrictEqual(sel.unmatched, []);
  assert.strictEqual(sel.impact.superseded, false);
  assert.deepStrictEqual(sel.impact.files, ['tests/a.test.js']);
});

// The rule-shape test above would still pass if an earlier rule shadowed one of these globs; this one
// runs the engine, so a shadowed or missing rule leaves the path unmatched and superseding.
test('each common superseding path reaches the impact path, matched and not superseded (#4321)', () => {
  const { decl } = readDeclaration(DECL);
  for (const p of ['.github/workflows/x.yml', '.github/actions/test-image/action.yml', 'perf/x.test.js', '.release-please-manifest.json']) {
    const sel = selectTracedBy(decl, p);
    assert.strictEqual(sel.mode, 'scoped', p);
    assert.deepStrictEqual(sel.unmatched, [], p);
    assert.strictEqual(sel.impact.superseded, false, p);
    assert.deepStrictEqual(sel.impact.files, ['tests/a.test.js'], p);
  }
});

test('the spec AC1 pair — a skill template plus root CLAUDE.md — is impact-selected, not forced full (#4024)', () => {
  const { decl } = readDeclaration(DECL);
  const parsed = parseImpactMap(JSON.stringify(encodeImpactMap({
    commit: 'b'.repeat(40), tracedAt: '2026-10-24T00:00:00Z', exitCode: 0, node: 'v20.0.0',
    tests: {
      'tests/c.test.js': { f: ['plugin/skills/init/claude-md-template.md', 'CLAUDE.md'] },
      'tests/d.test.js': { f: ['plugin/bin/verify.js'] },
    },
  })));
  assert.strictEqual(parsed.ok, true);
  const ctx = { map: parsed.map, problem: null, headTests: ['tests/c.test.js', 'tests/d.test.js'] };
  const files = ['plugin/skills/init/claude-md-template.md', 'CLAUDE.md'];
  const statuses = { [files[0]]: 'M', [files[1]]: 'M' };
  const sel = selectScope({ decl, files, stamp: STAMP, statuses, impact: ctx });
  assert.strictEqual(sel.mode, 'scoped');
  assert.deepStrictEqual(sel.unmatched, []);
  assert.deepStrictEqual(sel.suites, ['tests']);
  assert.deepStrictEqual(sel.impact.files, ['tests/c.test.js']);
  // A docs file that is not a journey also goes through the map.
  const docs = selectScope({ decl, files: ['docs/skill-graph.md'], stamp: STAMP, impact: ctx });
  assert.deepStrictEqual(docs.unmatched, []);
  assert.strictEqual(docs.impact.fallback, 'untraced-path: docs/skill-graph.md');
});

test('AC8.1: the macos suite is declared with its own command, a retry template with {file}, subsetLaneSuites membership and no ci entry (#6643)', () => {
  const r = readDeclaration(DECL);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
  const { decl } = r;
  assert.strictEqual(decl.checks.tests.macos, 'node tools/run-tests.js --macos');
  assert.ok(decl.retry.macos && decl.retry.macos.includes('{file}'), 'macos suite needs a retry template with {file}');
  assert.ok(decl.subsetLaneSuites.includes('macos'), 'macos runs on the subset lane');
  assert.strictEqual(decl.ci.macos, undefined, 'macos has no ci entry');
  assert.ok(decl.ci.tests, 'the tests suite keeps its ci entry');
});

test('package.json test:macos is node tools/run-tests.js --macos (#6643)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.scripts['test:macos'], 'node tools/run-tests.js --macos');
});

test('a journey-only delta runs only the journeys suite; a journey beside a plugin file is scoped to tests and journeys, and beside tools/run-tests.js stays full (#3337)', () => {
  const { decl } = readDeclaration(DECL);
  const sel = (files) => selectScope({ decl, files, stamp: STAMP });
  const journeyOnly = sel(['docs/journeys/recover-from-a-dispatch-config-deny-3225.md']);
  assert.strictEqual(journeyOnly.mode, 'scoped');
  assert.deepStrictEqual(journeyOnly.suites, ['journeys']);
  assert.deepStrictEqual(journeyOnly.unmatched, []);
  assert.strictEqual(journeyOnly.static, false);
  assert.strictEqual(sel(['docs/journeys/a.md', 'docs/plans/x-ledger.md']).mode, 'scoped');
  // An impact rule selects only the impact suite, so a plugin file beside a journey no longer reaches every suite now that macos is one: the delta runs tests (impact-selected) and journeys.
  const pluginAndJourney = sel(['docs/journeys/a.md', 'plugin/bin/verify.js']);
  assert.strictEqual(pluginAndJourney.mode, 'scoped');
  assert.deepStrictEqual(pluginAndJourney.suites, ['journeys', 'tests']);
  assert.strictEqual(sel(['docs/journeys/a.md', 'tools/run-tests.js']).mode, 'full');
  // #6643: a changed macOS-only test file selects the macos suite (and only it); a journey-only delta does not.
  for (const f of ['tests/lib.macos.test.js', 'tests/bin-lib/engine/worker.macos.test.js']) {
    const r = sel([f]);
    assert.strictEqual(r.mode, 'scoped', f);
    assert.deepStrictEqual(r.suites, ['macos'], f);
    assert.deepStrictEqual(r.unmatched, [], f);
  }
  assert.ok(!journeyOnly.suites.includes('macos'));
  const files = decl.checks.tests.journeys.split(/\s+/).filter((t) => t.startsWith('tests/'));
  assert.ok(files.length > 0, 'journeys suite names no test files');
  for (const f of files) assert.ok(fs.existsSync(path.join(REPO_ROOT, f)), `journeys suite names a missing file: ${f}`);
  assert.ok(decl.retry.journeys && decl.retry.journeys.includes('{file}'), 'journeys suite needs a retry template for baseline adjudication');
});

test('every rule with suites:[] is one of the bookkeeping-only globs — no source tree can ever be mapped to nothing (#1924 A8)', () => {
  const { decl } = readDeclaration(DECL);
  for (const rule of decl.rules) {
    if (Array.isArray(rule.suites) && rule.suites.length === 0) {
      assert.ok(BOOKKEEPING_RULES.includes(rule.match), `${rule.match} maps to no suite but is not a bookkeeping rule`);
    }
  }
});

// #4024: impact.tests names the test files an impact run may select, and tools/run-tests.js's default
// roots name the files the full suite runs (and so the files a trace records). A root added to one and
// not the other makes a traced test unselectable, or a selectable test one the full suite never ran.
test('impact.tests globs and tools/run-tests.js default roots name the same test files (#4024)', () => {
  const { execFileSync } = require('node:child_process');
  const { globToRegExp } = require(path.join(REPO_ROOT, 'plugin', 'bin', 'lib', 'issues', 'blast-radius.js'));
  const { listTestFiles } = require(path.join(REPO_ROOT, 'tools', 'run-tests.js'));
  const { decl } = readDeclaration(DECL);
  const patterns = decl.impact.tests.map((g) => globToRegExp(g));
  const ran = listTestFiles().map((f) => path.relative(REPO_ROOT, f).split(path.sep).join('/'));
  assert.ok(ran.length > 0, 'the default roots list no test files');
  for (const f of ran) assert.ok(patterns.some((re) => re.test(f)), `${f} runs in the full suite but no impact.tests glob names it`);
  const tracked = execFileSync('git', ['ls-files', '-z', '--', '*.test.js'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true })
    .split('\0').filter(Boolean);
  const ranSet = new Set(ran);
  for (const f of tracked) {
    if (patterns.some((re) => re.test(f))) assert.ok(ranSet.has(f), `${f} matches impact.tests but the full suite's default roots never run it`);
  }
});

test('init/SKILL.md lists Step 6.6 and its sub-file exists (#1924)', () => {
  const skill = readText(path.join(REPO_ROOT, 'plugin', 'skills', 'init', 'SKILL.md'));
  assert.ok(skill.includes('### Step 6.6: Verify-Scope Starter'));
  assert.ok(skill.includes('bootstrap/step-06-6-verify-scope.md'));
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'plugin', 'skills', 'init', 'bootstrap', 'step-06-6-verify-scope.md')));
});

// #4135: the installed plugin build reads this committed file with the latest RELEASED declaration.js, which
// the suite above never runs (it requires the working-tree reader). These helpers read git objects only —
// GIT_NO_LAZY_FETCH (git 2.44+; an older git ignores it) keeps a partial clone from reaching the network for a missing blob. GIT_DIR / GIT_INDEX_FILE /
// GIT_WORK_TREE are scrubbed so a spawn in a temp dir never acts on an inherited repo (#4178); LC_ALL=C pins the
// English stderr NO_TAG_STDERR matches.
const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' };
for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE']) delete GIT_ENV[k];
// The throwaway repo AC3.1 inits and commits in also ignores the user's and the system's git config (a global
// core.hooksPath or init.templateDir would otherwise run hooks in it) and any GIT_CONFIG_* injected through env.
const TEMP_REPO_ENV = { ...GIT_ENV, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
for (const k of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS']) delete TEMP_REPO_ENV[k];
const READER_PATH = 'plugin/bin/lib/verify/declaration.js';
// A `git describe` with nothing to name says one of these; any other failure is a broken git call, not a skip.
const NO_TAG_STDERR = /No names found|No tags can describe|cannot describe/i;

function latestReleaseTag(cwd, env = GIT_ENV) {
  try {
    const out = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD'], {
      cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    return { tag: out.trim() };
  } catch (err) {
    const stderr = String(err.stderr || '');
    if (!NO_TAG_STDERR.test(stderr)) throw err;
    return { skip: `no release tag reachable from HEAD (shallow clone?): ${stderr.split('\n')[0].trim()}` };
  }
}

// Whether {tag}:{rel} names an object. `git cat-file -e` exits non-zero for a path the tag lacks; a git that
// never ran (no exit status) is a broken call, not an absence.
function existsAtTag(tag, rel, cwd) {
  try {
    execFileSync('git', ['cat-file', '-e', `${tag}:${rel}`], { cwd, env: GIT_ENV, stdio: 'ignore', windowsHide: true });
    return true;
  } catch (err) {
    if (typeof err.status !== 'number') throw err;
    return false;
  }
}

// Materialize {tag}'s `entry` module (declaration.js for the reader) and every relative require it reaches, transitively, at their
// repo-relative paths under `dir`, then load the materialized copy. A release that adds a require is followed.
// An extensionless target resolves as Node does: {target}.js when the tag has it, else {target}/index.js
// (#6332: v6.180.0's reader requires the `../path-guard` directory).
function loadReleaseModule(tag, dir, entry, cwd = REPO_ROOT) {
  const seen = new Set();
  const queue = [entry];
  while (queue.length > 0) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    seen.add(rel);
    const src = execFileSync('git', ['show', `${tag}:${rel}`], {
      cwd, env: GIT_ENV, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true,
    });
    const dest = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, src);
    for (const m of src.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      const target = path.posix.join(path.posix.dirname(rel), m[1]);
      if (/\.(js|json)$/.test(target)) queue.push(target);
      else queue.push(existsAtTag(tag, `${target}.js`, cwd) ? `${target}.js` : `${target}/index.js`);
    }
  }
  return require(path.join(dir, ...entry.split('/')));
}

function loadReleaseReader(tag, dir, cwd = REPO_ROOT) {
  return loadReleaseModule(tag, dir, READER_PATH, cwd).readDeclaration;
}

// Drop the materialized modules from require.cache (they live under `dir`; cache keys are real paths, and a
// tmpdir may be a symlink), then remove the dir.
function removeReaderDir(dir) {
  const prefixes = new Set([dir, fs.realpathSync(dir)].map((d) => path.join(d, path.sep)));
  for (const key of Object.keys(require.cache)) if ([...prefixes].some((p) => key.startsWith(p))) delete require.cache[key];
  fs.rmSync(dir, { recursive: true, force: true });
}

function assertReleaseReaderAccepts(readDeclaration, tag, declPath) {
  const r = readDeclaration(declPath);
  assert.strictEqual(r.ok, true, `release ${tag}'s reader rejects ${path.basename(declPath)}: ${(r.errors || []).join('; ')}`);
}

// Skips the test when no release tag is reachable; otherwise runs `body(reader, tag, dir)` with the latest
// release's materialized reader and always cleans the temp dir up.
function withLatestReleaseReader(t, body) {
  const found = latestReleaseTag(REPO_ROOT);
  if (found.skip) { t.skip(found.skip); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-scope-reader-'));
  try {
    body(loadReleaseReader(found.tag, dir), found.tag, dir);
  } finally {
    removeReaderDir(dir);
  }
}

test('AC2.1: the committed verify-scope.json parses with the latest release tag\'s declaration reader (#4135)', (t) => {
  withLatestReleaseReader(t, (reader, tag) => {
    assertReleaseReaderAccepts(reader, tag, DECL);
  });
});

test('AC1.1: a rule shape the release reader rejects fails the same assertion, naming the reader\'s error text (#4135)', (t) => {
  withLatestReleaseReader(t, (reader, tag, dir) => {
    const raw = JSON.parse(fs.readFileSync(DECL, 'utf8'));
    const n = raw.rules.length;
    raw.rules.push({ match: 'x/**', suites: 'everything', static: true });
    const fixture = path.join(dir, 'fixture-verify-scope.json');
    fs.writeFileSync(fixture, JSON.stringify(raw));
    assert.throws(
      () => assertReleaseReaderAccepts(reader, tag, fixture),
      (err) => err.message.includes(`rules[${n}].suites:`) && err.message.includes(tag),
    );
  });
});

test('AC3.1: a clone with no reachable release tag skips with its reason (#4135)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-scope-notag-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir, env: TEMP_REPO_ENV, windowsHide: true });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: dir, env: TEMP_REPO_ENV, windowsHide: true });
    const found = latestReleaseTag(dir, TEMP_REPO_ENV);
    assert.deepStrictEqual(Object.keys(found), ['skip']);
    assert.match(found.skip, /no release tag reachable/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('#6332: the release reader loader follows a directory require to its index.js and prefers {target}.js when the tag has both', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-scope-dirreq-'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-scope-reader-'));
  try {
    const files = {
      [READER_PATH]: "const d = require('../dirmod');\nconst f = require('../filemod');\nmodule.exports = { readDeclaration: () => ({ dir: d.name, file: f.name }) };\n",
      'plugin/bin/lib/dirmod/index.js': "module.exports = { name: require('./part').name };\n",
      'plugin/bin/lib/dirmod/part.js': "module.exports = { name: 'dirmod/part.js' };\n",
      'plugin/bin/lib/filemod.js': "module.exports = { name: 'filemod.js' };\n",
      'plugin/bin/lib/filemod/index.js': "module.exports = { name: 'filemod/index.js' };\n",
    };
    for (const [rel, src] of Object.entries(files)) {
      const dest = path.join(repo, ...rel.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, src);
    }
    const git = (...args) => execFileSync('git', args, { cwd: repo, env: TEMP_REPO_ENV, windowsHide: true });
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'x');
    git('tag', 'v0.0.1');
    const reader = loadReleaseReader('v0.0.1', out, repo);
    assert.deepStrictEqual(reader(), { dir: 'dirmod/part.js', file: 'filemod.js' });
    assert.ok(!fs.existsSync(path.join(out, 'plugin', 'bin', 'lib', 'filemod', 'index.js')), 'filemod.js exists at the tag, so its index.js sibling is never materialized');
  } finally {
    removeReaderDir(out);
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

// #6626: the installed build reads this repo's committed declaration with older code, so the top-level `testRuns`
// key must leave the latest release's reader and scope selection untouched.
const TEST_RUNS = {
  commands: [{ run: 'npm test', picksFiles: true }, { run: 'npm test -- --full', suite: 'tests' }],
  files: ['tests/**/*.test.js'],
  workerEnv: [],
  ignore: ['zsh tests/'],
};

test('AC6.1: the latest release\'s declaration reader parses the committed declaration plus a testRuns object or false (#6626)', (t) => {
  withLatestReleaseReader(t, (reader, tag, dir) => {
    const raw = JSON.parse(fs.readFileSync(DECL, 'utf8'));
    for (const [label, value] of [['object', TEST_RUNS], ['false', false]]) {
      const fixture = path.join(dir, `fixture-testruns-${label}.json`);
      fs.writeFileSync(fixture, JSON.stringify({ ...raw, testRuns: value }));
      assertReleaseReaderAccepts(reader, tag, fixture);
    }
  });
});

test('AC6.1: the latest release\'s scope selection picks the same suites with and without testRuns (#6626)', (t) => {
  withLatestReleaseReader(t, (reader, tag, dir) => {
    const { selectScope: releaseSelectScope } = loadReleaseModule(tag, dir, 'plugin/bin/lib/verify/scope.js');
    const raw = JSON.parse(fs.readFileSync(DECL, 'utf8'));
    const withPath = path.join(dir, 'fixture-with.json');
    const withoutPath = path.join(dir, 'fixture-without.json');
    fs.writeFileSync(withPath, JSON.stringify({ ...raw, testRuns: TEST_RUNS }));
    fs.writeFileSync(withoutPath, JSON.stringify(raw));
    const withKey = reader(withPath);
    const withoutKey = reader(withoutPath);
    assert.strictEqual(withKey.ok, true);
    assert.strictEqual(withoutKey.ok, true);
    for (const file of ['plugin/bin/verify.js', 'docs/plans/x-ledger.md', 'package.json', 'plugin/skills/test/SKILL.md']) {
      const a = releaseSelectScope({ decl: withKey.decl, files: [file], stamp: STAMP });
      const b = releaseSelectScope({ decl: withoutKey.decl, files: [file], stamp: STAMP });
      assert.strictEqual(a.mode, b.mode, `${file}: mode differs`);
      assert.deepStrictEqual(a.suites, b.suites, `${file}: suites differ`);
    }
    const sel = releaseSelectScope({ decl: withKey.decl, files: ['plugin/bin/verify.js'], stamp: STAMP });
    assert.notStrictEqual(sel.mode, 'none', 'plugin/bin/verify.js selected no suites at all');
    assert.ok(sel.suites.length > 0, 'plugin/bin/verify.js selected an empty suite list');
  });
});
