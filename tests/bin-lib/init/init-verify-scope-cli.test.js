// tests/bin-lib/init/init-verify-scope-cli.test.js — plugin/bin/init-verify-scope.js
// (#1924), the thin CLI over plugin/bin/lib/init/verify-scope-starter.js. It
// shells out to nothing but fs, so these tests call its exported run in-process
// (#5385) against real temp dirs under os.tmpdir(), never this checkout, and
// assert on exit code, stdout, and file side effects. Two tests stay on a real
// process: the script entry's success path and its no-argument refusal.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { scratchDir } = require('../../helpers/tmp-dir');
const os = require('os');
const path = require('path');
const { runCliSync, spawnCli } = require('../../helpers/run-cli');
const { readText } = require('../../helpers/read-skill');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');

const CLI = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'init-verify-scope.js');
const { readDeclaration } = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'verify', 'declaration.js'));

// stderr is captured on a clean exit too — a warning line can print on stderr
// alongside exit 0 (A5). Maps the helper's `code` onto the `status` the
// assertions below use.
function cli(args, opts = {}) {
  const { code, stdout, stderr } = runCliSync(CLI, args, opts);
  return { status: code, stdout, stderr };
}

function tmpRoot(prefix) {
  return scratchDir(prefix);
}

test('(a) single-package root, no --write: --json reports written:false, existed:false, checks.tests is the root test script', () => {
  const root = tmpRoot('ivs-single-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj', scripts: { test: 'node --test' } }));

  // Real process: proves the script entry (the require.main guard), exit 0 and JSON on stdout.
  const { code, stdout, stderr } = spawnCli(CLI, ['--root', root, '--json']);
  const res = { status: code, stdout, stderr };
  assert.strictEqual(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.strictEqual(out.written, false);
  assert.strictEqual(out.existed, false);
  assert.strictEqual(out.declaration.checks.tests, 'node --test');
  assert.strictEqual(out.path, path.join(root, '.claude-tweaks', 'verify-scope.json'));
  assert.ok(!fs.existsSync(out.path), 'no --write must never create the file');
});

test('(b) --write creates a readDeclaration-valid file; a second --write leaves mtime unchanged (AC3) and reports exists/existed:true', async () => {
  const root = tmpRoot('ivs-write-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj', scripts: { test: 'node --test' } }));
  const targetPath = path.join(root, '.claude-tweaks', 'verify-scope.json');

  const first = cli(['--root', root, '--write']);
  assert.strictEqual(first.status, 0, first.stderr);
  assert.match(first.stdout, /^written: /m);
  assert.ok(fs.existsSync(targetPath), 'file must exist after --write');
  const parsed = readDeclaration(targetPath);
  assert.strictEqual(parsed.ok, true, JSON.stringify(parsed.errors));

  const firstMtimeMs = fs.statSync(targetPath).mtimeMs;
  await new Promise((r) => { setTimeout(r, 25); });

  const second = cli(['--root', root, '--write']);
  assert.strictEqual(second.status, 0, second.stderr);
  assert.match(second.stdout, /^exists: /m);
  assert.match(second.stdout, new RegExp(`exists: ${targetPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(left unchanged\\)`));

  const secondJson = cli(['--root', root, '--write', '--json']);
  assert.strictEqual(secondJson.status, 0, secondJson.stderr);
  assert.strictEqual(JSON.parse(secondJson.stdout).existed, true);

  assert.strictEqual(fs.statSync(targetPath).mtimeMs, firstMtimeMs, 'a second --write must never touch an existing file (AC3)');
});

test('(c) --root /nonexistent: exit 2, usage on stderr', () => {
  const res = cli(['--root', '/nonexistent-path-for-init-verify-scope-test']);
  assert.strictEqual(res.status, 2);
  assert.match(res.stderr, /usage:/);
});

test('(d) unknown flag: exit 2, usage on stderr', () => {
  const root = tmpRoot('ivs-badflag-');
  const res = cli(['--root', root, '--bogus']);
  assert.strictEqual(res.status, 2);
  assert.match(res.stderr, /usage:/);
});

test('(e) a package.json with no name produces a `warning: skipped` line on stderr (A5)', () => {
  const root = tmpRoot('ivs-skip-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj', workspaces: ['packages/*'] }));
  fs.mkdirSync(path.join(root, 'packages', 'noname'), { recursive: true });
  fs.writeFileSync(path.join(root, 'packages', 'noname', 'package.json'), JSON.stringify({ scripts: { test: 'jest' } }));

  const res = cli(['--root', root]);
  assert.strictEqual(res.status, 0, res.stderr);
  assert.match(res.stderr, /warning: skipped packages\/noname — package\.json has no name/);
});

test('(f) --drift: a hand-written declaration naming suite `legacy` vs a workspace with `api` reports extra/missing (A6)', () => {
  const root = tmpRoot('ivs-drift-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj', workspaces: ['apps/*'] }));
  fs.mkdirSync(path.join(root, 'apps', 'api'), { recursive: true });
  fs.writeFileSync(path.join(root, 'apps', 'api', 'package.json'), JSON.stringify({ name: 'api', scripts: { test: 'jest' } }));
  fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify({
    checks: { tests: { legacy: 'jest' } },
    rules: [{ match: 'apps/**', suites: ['legacy'], static: true }],
  }));

  const res = cli(['--root', root, '--drift', '--json']);
  assert.strictEqual(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.strictEqual(out.declared, true);
  assert.deepStrictEqual(out.extraSuites, ['legacy']);
  assert.deepStrictEqual(out.missingSuites, ['api']);

  const text = cli(['--root', root, '--drift']);
  assert.strictEqual(text.status, 0, text.stderr);
  assert.match(text.stdout, /drift: suites legacy not in workspace; packages api have no suite/);
});

test('(g) --drift with no declaration: declared:false, exit 0 (A6)', () => {
  const root = tmpRoot('ivs-nodecl-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj' }));

  const jsonRes = cli(['--root', root, '--drift', '--json']);
  assert.strictEqual(jsonRes.status, 0, jsonRes.stderr);
  assert.deepStrictEqual(JSON.parse(jsonRes.stdout), { declared: false });

  const textRes = cli(['--root', root, '--drift']);
  assert.strictEqual(textRes.status, 0, textRes.stderr);
  assert.match(textRes.stdout, /^no declaration at /);
});

test('(h) --drift with --write is a usage error, exit 2 (A6)', () => {
  const root = tmpRoot('ivs-driftwrite-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj' }));
  const res = cli(['--root', root, '--drift', '--write']);
  assert.strictEqual(res.status, 2);
  assert.match(res.stderr, /usage:/);
});

test('(i) --root value beginning with -- is a usage error, exit 2 (A7)', () => {
  const res = cli(['--root', '--bogus']);
  assert.strictEqual(res.status, 2);
  assert.match(res.stderr, /--root requires a directory value/);
});

test('AC6.1: no arguments on a real process exits 2 with the --root usage on stderr and empty stdout', () => {
  // Real process: proves the script entry's exit code and stderr bytes when run with no arguments.
  const res = spawnCli(CLI, []);
  assert.strictEqual(res.code, 2);
  assert.strictEqual(res.stdout, '');
  assert.strictEqual(res.stderr, 'init-verify-scope.js: --root <dir> is required\nusage: init-verify-scope.js --root <dir> [--write | --drift] [--apply <ci,localRuns,ciSkipped,draftPr>] [--json]\n');
});

test('AC9.1: a relative --root resolves against the injected cwd', () => {
  const parent = tmpRoot('ivs-cwd-');
  assert.notStrictEqual(parent, process.cwd());
  fs.mkdirSync(path.join(parent, 'proj'));
  fs.writeFileSync(path.join(parent, 'proj', 'package.json'), JSON.stringify({ name: 'proj', scripts: { test: 'node --test' } }));

  const res = cli(['--root', 'proj', '--json'], { cwd: parent });
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(JSON.parse(res.stdout).path, path.join(parent, 'proj', '.claude-tweaks', 'verify-scope.json'));
});

// A deleted working directory makes the real cwd() throw; an absolute --root never needed it.
test('an absolute --root succeeds with an unreadable cwd, as before the entry contract', () => {
  const root = tmpRoot('ivs-nocwd-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj', scripts: { test: 'node --test' } }));
  const expected = cli(['--root', root, '--json']);
  const res = cli(['--root', root, '--json'], {
    deps: { cwd: () => { throw Object.assign(new Error('ENOENT: process.cwd failed'), { code: 'ENOENT' }); } },
  });
  assert.strictEqual(res.status, 0, res.stderr);
  assert.strictEqual(res.stderr, '');
  assert.strictEqual(res.stdout, expected.stdout);
  assert.strictEqual(JSON.parse(res.stdout).path, path.join(root, '.claude-tweaks', 'verify-scope.json'));
});

test('(j) --drift with an unparseable declaration prints its errors on stderr and exits 1', () => {
  const root = tmpRoot('ivs-baddecl-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj' }));
  fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), '{bad');

  const res = cli(['--root', root, '--drift']);
  assert.strictEqual(res.status, 1);
  assert.strictEqual(res.stdout, '');
  assert.match(res.stderr, /verify-scope\.json: could not parse JSON/);
});

// --- CI-source proposal and --apply (#6452) ---

function run(args, opts = {}) {
  const { code, stdout, stderr } = runCliSync(CLI, args, opts);
  return { code, stdout, stderr };
}

// A scratch project: package.json with `scripts`, `.github/workflows/{name}` files, and a declaration when `decl` is given.
function project({ scripts, workflows, decl }) {
  const root = tmpRoot('ivs-ci-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'proj', scripts }));
  for (const [name, text] of Object.entries(workflows)) {
    fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(root, '.github', 'workflows', name), text);
  }
  if (decl) {
    fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), `${JSON.stringify(decl, null, 2)}\n`);
  }
  return root;
}

const ALWAYS_WF = 'on: pull_request\njobs:\n  verify:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node --test\n';
const DECL = { checks: { tests: 'node --test' }, rules: [] };
const GATED_WF = [
  'on: pull_request',
  'jobs:',
  '  changes:',
  '    runs-on: ubuntu-latest',
  '    outputs:',
  '      s: ${{ steps.f.outputs.s }}',
  '    steps:',
  '      - id: f',
  '        run: echo s=true',
  '  t:',
  '    needs: changes',
  "    if: needs.changes.outputs.s == 'true'",
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - run: node --test',
  '',
].join('\n');

test('AC15.1: --write --apply ci,localRuns creates a readDeclaration-valid file holding the proposed ci and localRuns', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const r = run(['--root', root, '--write', '--apply', 'ci,localRuns', '--json']);
  assert.equal(r.code, 0);
  const parsed = readDeclaration(path.join(root, '.claude-tweaks', 'verify-scope.json'));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.decl.localRuns, 'on-request');
  assert.deepEqual([parsed.decl.ci.tests.workflow, parsed.decl.ci.tests.job], ['ci.yml', 'verify']);
  assert.deepEqual(JSON.parse(r.stdout).applied, ['ci.tests', 'localRuns']);
});

test('AC15.2: --apply localRuns on a file with ci and no localRuns adds only that key', () => {
  const decl = { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify', waitSeconds: 1200 } } };
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl });
  const r = run(['--root', root, '--apply', 'localRuns']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'added localRuns: "on-request"\n');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), 'utf8')), { ...decl, localRuns: 'on-request' });
});

test('AC15.3: --apply ci on a file with one of two proposed suites already sourced adds only the other', () => {
  const wf = 'on: pull_request\njobs:\n  verify:\n    runs-on: x\n    steps:\n      - run: node a.js\n      - run: node b.js\n';
  const decl = { checks: { tests: { a: 'node a.js', b: 'node b.js' } }, rules: [], ci: { a: { workflow: 'other.yml', job: 'mine' } } };
  const root = project({ scripts: {}, workflows: { 'ci.yml': wf }, decl });
  const r = run(['--root', root, '--apply', 'ci']);
  assert.equal(r.stdout, 'added ci.b: ci.yml / verify\n');
  const after = JSON.parse(fs.readFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), 'utf8'));
  assert.deepEqual(after.ci, { a: { workflow: 'other.yml', job: 'mine' }, b: { workflow: 'ci.yml', job: 'verify' } });
});

test('AC15.4: --apply ciSkipped on a file with no ci block exits 1 naming ciSkipped and leaves the file byte-identical', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: {}, decl: DECL });
  const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
  const before = fs.readFileSync(file);
  const r = run(['--root', root, '--apply', 'ciSkipped']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--apply ciSkipped: needs a ci block — nothing written/);
  assert.ok(before.equals(fs.readFileSync(file)));
});

const DRAFT_WF = 'on:\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]\njobs:\n  verify:\n    if: github.event.pull_request.draft == false\n    runs-on: ubuntu-latest\n    steps:\n      - run: node --test\n';

test('AC8.3: --apply draftPr on a file with a ci block adds the key and exits 0', () => {
  const decl = { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify' } } };
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': DRAFT_WF }, decl });
  const r = run(['--root', root, '--apply', 'draftPr']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'added draftPr: "mark-ready"\n');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), 'utf8')), { ...decl, draftPr: 'mark-ready' });
});

test('AC8.4: --apply draftPr on a file with no ci block exits 1 and leaves the file byte-identical', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: {}, decl: DECL });
  const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
  const before = fs.readFileSync(file);
  const r = run(['--root', root, '--apply', 'draftPr']);
  assert.equal(r.code, 1);
  assert.equal(r.stderr, 'init-verify-scope.js: --apply draftPr: needs a ci block — nothing written\n');
  assert.ok(before.equals(fs.readFileSync(file)));
});

test('the CI sources block offers draftPr only when the review finds draft-skip-with-ci-source', () => {
  const ci = { tests: { workflow: 'ci.yml', job: 'verify' } };
  const LINE = '  draftPr: CI skips draft PRs in a workflow a ci source names — apply with --apply draftPr';
  const draft = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': DRAFT_WF }, decl: { ...DECL, ci } });
  assert.ok(run(['--root', draft]).stdout.includes(LINE));
  assert.equal(JSON.parse(run(['--root', draft, '--json']).stdout).ci.draftPr, true);
  const plain = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl: { ...DECL, ci } });
  assert.ok(!run(['--root', plain]).stdout.includes('draftPr:'));
  const declared = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': DRAFT_WF }, decl: { ...DECL, ci, draftPr: 'mark-ready' } });
  assert.ok(!run(['--root', declared]).stdout.includes('draftPr:'));
});

test('AC15.5: --apply with --drift exits 2', () => {
  const root = project({ scripts: {}, workflows: {} });
  for (const args of [['--drift', '--apply', 'ci'], ['--apply'], ['--apply', 'ci,,localRuns'], ['--apply', 'everything']]) {
    assert.equal(run(['--root', root, ...args]).code, 2, args.join(' '));
  }
});

test('AC15.6: a file written by --write and then extended by --apply differs only by the added members', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
  run(['--root', root, '--write']);
  const first = fs.readFileSync(file, 'utf8');
  const r = run(['--root', root, '--apply', 'ci,localRuns']);
  assert.doesNotMatch(r.stdout, /reformatted/);
  const second = fs.readFileSync(file, 'utf8');
  const { ci, localRuns, ...rest } = JSON.parse(second);
  assert.equal(`${JSON.stringify(rest, null, 2)}\n`, first);
  assert.deepEqual([ci, localRuns], [{ tests: { workflow: 'ci.yml', job: 'verify' } }, 'on-request']);
  assert.equal(run(['--root', root, '--apply', 'ci,localRuns']).stdout, 'nothing to add\n');
});

test('AC16.1, AC16.2: --drift --json names the sourced suites in ciWithoutLocalRuns, and gives [] with localRuns', () => {
  const ci = { tests: { workflow: 'ci.yml', job: 'verify' } };
  const without = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl: { ...DECL, ci } });
  const a = JSON.parse(run(['--root', without, '--drift', '--json']).stdout);
  assert.deepEqual(a.ciWithoutLocalRuns, ['tests']);
  assert.deepEqual([a.ci.proposed, a.ci.localRuns], [[], true]);
  const withKey = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl: { ...DECL, ci, localRuns: 'on-request' } });
  assert.deepEqual(JSON.parse(run(['--root', withKey, '--drift', '--json']).stdout).ciWithoutLocalRuns, []);
});

// Read over the shared stripper's comment-blanked text, so a comment naming
// readWorkflowSet( cannot satisfy the positive match. `\.ya\?ml` catches a
// `/\.ya?ml$/` regex literal in the source, which `.yml` and `.yaml` miss.
const READS_CALL = /readWorkflowSet\(/;
const OWN_WORKFLOW_READ = /readdirSync|\.ya\?ml|\.yml|\.yaml/;

test('AC16.3: workflow files are read only through readWorkflowSet', () => {
  const src = readText(CLI);
  const code = stripComments(src);
  const verdict = stripperVerdict(src, code);
  assert.equal(verdict, 'ok', STRIPPER_VERDICT_MESSAGES[verdict]);
  assert.match(code, READS_CALL);
  assert.doesNotMatch(code, OWN_WORKFLOW_READ);
});

test('AC16.3 scan self-test: a comment never counts as the call, and each banned spelling is caught', () => {
  const commentOnly = '// readWorkflowSet(root) reads them\nconst x = 1;\n';
  assert.doesNotMatch(stripComments(commentOnly), READS_CALL);
  assert.match(stripComments('const s = readWorkflowSet(root);\n'), READS_CALL);
  for (const line of ['fs.readdirSync(dir);', "if (/\\.ya?ml$/.test(n)) n;", "n.endsWith('.yml');", "n.endsWith('.yaml');"]) {
    assert.match(stripComments(line), OWN_WORKFLOW_READ, line);
  }
  assert.doesNotMatch(stripComments('// see ci.yml\nconst y = 2;\n'), OWN_WORKFLOW_READ);
  assert.equal(stripperVerdict('if (b) /\'/.test(b); const c = \'x\';\n', 'if (b) /\'/.test(b); const c = \'x\n'), 'misparsed');
});

test('proposal mode prints the CI sources block, and nothing extra when there is nothing to say', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': GATED_WF } });
  const r = run(['--root', root]);
  assert.match(r.stdout, /\nCI sources:\n  tests: ci\.yml \/ t\n  localRuns: "on-request" is not declared — apply with --apply localRuns\n  ciSkipped: CI can skip the job behind tests — apply with --apply ciSkipped\n$/);
  const bare = project({ scripts: {}, workflows: {} });
  assert.doesNotMatch(run(['--root', bare]).stdout, /CI sources/);
  assert.deepEqual(JSON.parse(run(['--root', bare, '--json']).stdout).ci, { proposed: [], notProposed: [], localRuns: false, ciSkipped: [], draftPr: false, unreadable: [], prWorkflows: 0 });
});

test('an unparsed workflow is warned about on stderr and never reads as no job', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': 'on: pull_request\njobs:\n  a:\n    if: *c\n    runs-on: x\n' } });
  const r = run(['--root', root, '--json']);
  assert.match(r.stderr, /warning: skipped \.github\/workflows\/ci\.yml — anchor or alias in jobs:\n/);
  assert.equal(JSON.parse(r.stdout).ci.notProposed[0].reason, 'not judged: .github/workflows/ci.yml was not read');
});

test('a .github/workflows that is a regular file is unreadable, not empty', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: {} });
  fs.mkdirSync(path.join(root, '.github'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github', 'workflows'), 'not a directory');
  const ci = JSON.parse(run(['--root', root, '--json']).stdout).ci;
  assert.equal(ci.unreadable[0].workflow, '.github/workflows');
  assert.equal(ci.notProposed[0].reason, 'not judged: .github/workflows was not read');
});

test('--apply keeps a hand-formatted file\'s values, uses its indentation and says it reformatted', () => {
  const decl = { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify' } } };
  for (const [label, text, indent, newline] of [
    ['four spaces, no trailing newline', JSON.stringify(decl, null, 4), '    ', ''],
    ['tabs', `${JSON.stringify(decl, null, '\t')}\n`, '\t', '\n'],
    ['one line', `${JSON.stringify(decl)}\n`, '  ', '\n'],
  ]) {
    const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
    const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const r = run(['--root', root, '--apply', 'localRuns']);
    assert.equal(r.code, 0, label);
    assert.equal(fs.readFileSync(file, 'utf8'), `${JSON.stringify({ ...decl, localRuns: 'on-request' }, null, indent)}${newline}`, label);
    assert.equal(/reformatted/.test(r.stdout), label === 'one line', label);
  }
});

test('--apply on an absent declaration exits 1 and writes nothing; --write --apply with no ci block creates nothing', () => {
  const absent = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const a = run(['--root', absent, '--apply', 'ci']);
  assert.equal(a.code, 1);
  assert.match(a.stderr, /no declaration at .* — pass --write to create it/);
  const refused = project({ scripts: { test: 'node --test' }, workflows: {} });
  assert.equal(run(['--root', refused, '--write', '--apply', 'localRuns']).code, 1);
  assert.throws(() => fs.readFileSync(path.join(refused, '.claude-tweaks', 'verify-scope.json')), /ENOENT/);
});

const WRITE_APPLY_EXISTS = (file) => `init-verify-scope.js: --write --apply: ${file} already exists — left unchanged; run --apply without --write to add to an existing declaration\n`;

test('--write --apply on an existing valid file refuses: exit 1, the one stderr line, nothing on stdout, the file byte-identical', () => {
  for (const keys of ['ci', 'ci,localRuns']) {
    for (const json of [false, true]) {
      const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl: DECL });
      const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
      const before = fs.readFileSync(file);
      const mtime = fs.statSync(file).mtimeMs;
      const w = run(['--root', root, '--write', '--apply', keys, ...(json ? ['--json'] : [])]);
      const label = `${keys} json=${json}`;
      assert.equal(w.code, 1, label);
      assert.equal(w.stdout, '', label);
      assert.equal(w.stderr, WRITE_APPLY_EXISTS(file), label);
      assert.ok(before.equals(fs.readFileSync(file)), label);
      assert.equal(fs.statSync(file).mtimeMs, mtime, label);
    }
  }
});

test('--write --apply on an existing invalid file prints the same refusal, not its validation errors, and leaves it byte-identical', () => {
  for (const json of [false, true]) {
    const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
    const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{bad');
    const mtime = fs.statSync(file).mtimeMs;
    const w = run(['--root', root, '--write', '--apply', 'ci', ...(json ? ['--json'] : [])]);
    assert.equal(w.code, 1, `json=${json}`);
    assert.equal(w.stdout, '', `json=${json}`);
    assert.equal(w.stderr, WRITE_APPLY_EXISTS(file), `json=${json}`);
    assert.equal(fs.readFileSync(file, 'utf8'), '{bad');
    assert.equal(fs.statSync(file).mtimeMs, mtime);
  }
});

test('--write --apply that loses the create race to another process gets the same refusal, exit 1', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
  const realWrite = fs.writeFileSync;
  fs.writeFileSync = function writeFileSync(p, data, opts) {
    if (p === file && opts && opts.flag === 'wx') realWrite.call(this, p, '{"winner":true}');
    return realWrite.call(this, p, data, opts);
  };
  let w;
  try { w = run(['--root', root, '--write', '--apply', 'ci']); } finally { fs.writeFileSync = realWrite; }
  assert.equal(w.code, 1);
  assert.equal(w.stdout, '');
  assert.equal(w.stderr, WRITE_APPLY_EXISTS(file));
  assert.equal(fs.readFileSync(file, 'utf8'), '{"winner":true}');
});

test('a relative --root resolves against the injected cwd for --apply too', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl: { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify' } } } });
  const r = run(['--root', path.basename(root), '--apply', 'localRuns'], { cwd: path.dirname(root) });
  assert.equal(r.stdout, 'added localRuns: "on-request"\n');
});

test('smoke: a real process --write --apply ci,localRuns exits 0 and writes a parseable file', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const res = spawnCli(CLI, ['--root', root, '--write', '--apply', 'ci,localRuns']);
  assert.equal(res.code, 0, res.stderr);
  const parsed = JSON.parse(fs.readFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), 'utf8'));
  assert.equal(parsed.localRuns, 'on-request');
});

test('--apply validates its candidate with readDeclaration before any write: a blank job name exits 1 and writes nothing', () => {
  const blank = ALWAYS_WF.replace('  verify:\n', '  verify:\n    name: " "\n');
  const existing = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': blank }, decl: DECL });
  const file = path.join(existing, '.claude-tweaks', 'verify-scope.json');
  const before = fs.readFileSync(file);
  const a = run(['--root', existing, '--apply', 'ci']);
  assert.equal(a.code, 1);
  assert.match(a.stderr, /ci\.tests\.job: must be a non-empty string/);
  assert.ok(before.equals(fs.readFileSync(file)));
  const fresh = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': blank } });
  const w = run(['--root', fresh, '--write', '--apply', 'ci']);
  assert.equal(w.code, 1);
  assert.match(w.stderr, /ci\.tests\.job: must be a non-empty string/);
  assert.throws(() => fs.readFileSync(path.join(fresh, '.claude-tweaks', 'verify-scope.json')), /ENOENT/);
});

test('--apply never changes an existing value: a suite already sourced keeps its source, waitSeconds and key order', () => {
  const decl = { checks: { tests: 'node --test' }, rules: [], ci: { tests: { workflow: 'mine.yml', job: 'other', waitSeconds: 60 } } };
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF }, decl });
  const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
  const before = fs.readFileSync(file);
  const r = run(['--root', root, '--apply', 'ci']);
  assert.equal(r.stdout, 'nothing to add\n');
  assert.ok(before.equals(fs.readFileSync(file)));
});

test('an existing declaration that is invalid: proposal mode warns and gives ci null; --apply exits 1 with its errors', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{bad');
  const p = run(['--root', root, '--json']);
  assert.equal(p.code, 0);
  assert.match(p.stderr, /warning: ci proposal skipped — existing declaration invalid\n/);
  assert.equal(JSON.parse(p.stdout).ci, null);
  const a = run(['--root', root, '--apply', 'ci']);
  assert.equal(a.code, 1);
  assert.match(a.stderr, /could not parse JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{bad');
});

// --- fix round 1: forged lines, declaration path guard, CRLF, nothing to add ---

const FORGED = 'added ci.tests: z - y';
const lineList = (s) => s.split(/\r\n|[\n\r\u2028\u2029\u0085]/);
const assertNoForgedLine = (out) => assert.ok(!lineList(out).includes(FORGED), out);
const symlinkOk = process.platform !== 'win32';

test('a newline in a workflow file name never forges an output line on stdout or stderr', { skip: !symlinkOk && 'a file name cannot carry a newline on win32' }, () => {
  const name = `x\n${FORGED}\n.yml`;
  const root = project({ scripts: { test: 'node --test' }, workflows: { [name]: 'on: pull_request\njobs:\n  a:\n    if: *c\n    runs-on: x\n' } });
  const r = run(['--root', root]);
  assertNoForgedLine(r.stdout);
  assertNoForgedLine(r.stderr);
  assert.ok(r.stdout.includes(`x\\n${FORGED}\\n.yml`), r.stdout);
  assert.ok(r.stderr.includes(`x\\n${FORGED}\\n.yml`), r.stderr);
});

test('a CR or U+2028 in a job-level if: never reaches stdout unescaped', () => {
  const wf = 'on: pull_request\njobs:\n  verify:\n    if: "github.actor == \'a\\rb\\u2028c\'"\n    runs-on: x\n    steps:\n      - run: node --test\n';
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': wf } });
  const r = run(['--root', root]);
  assert.match(r.stdout, /warning: job-level if: .*can skip the job/, r.stdout);
  assert.doesNotMatch(r.stdout, /[\r\u2028\u2029]/);
  assert.match(r.stdout, /\\r/);
});

function outsideLink({ linkDir, decl = { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify' } } } }) {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const outside = tmpRoot('ivs-outside-');
  const real = path.join(outside, 'verify-scope.json');
  fs.writeFileSync(real, `${JSON.stringify(decl, null, 2)}\n`);
  if (linkDir) fs.symlinkSync(outside, path.join(root, '.claude-tweaks'));
  else {
    fs.mkdirSync(path.join(root, '.claude-tweaks'));
    fs.symlinkSync(real, path.join(root, '.claude-tweaks', 'verify-scope.json'));
  }
  return { root, real, before: fs.readFileSync(real) };
}

test('a .claude-tweaks symlinked outside the root is refused by --apply and --write --apply, the outside file untouched', { skip: !symlinkOk }, () => {
  for (const args of [['--apply', 'localRuns'], ['--write', '--apply', 'ci,localRuns']]) {
    const { root, real, before } = outsideLink({ linkDir: true });
    const r = run(['--root', root, ...args]);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /verify-scope\.json: \.claude-tweaks resolves outside the checkout — not touched/);
    assert.ok(before.equals(fs.readFileSync(real)));
  }
});

test('a symlinked verify-scope.json is refused by --apply and --write --apply, the link and its target untouched', { skip: !symlinkOk }, () => {
  for (const args of [['--apply', 'localRuns'], ['--write', '--apply', 'ci,localRuns']]) {
    const { root, real, before } = outsideLink({ linkDir: false });
    const r = run(['--root', root, ...args]);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /verify-scope\.json: .*(is a symlink|resolves outside the checkout) — not touched/);
    assert.ok(fs.lstatSync(path.join(root, '.claude-tweaks', 'verify-scope.json')).isSymbolicLink());
    assert.ok(before.equals(fs.readFileSync(real)));
  }
});

test('--apply keeps a CRLF file CRLF and does not call it reformatted; mixed endings are written LF and reformatted', () => {
  const decl = { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify' } } };
  const crlf = JSON.stringify(decl, null, 2).replace(/\n/g, '\r\n');
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${crlf}\r\n`);
  const r = run(['--root', root, '--apply', 'localRuns']);
  assert.doesNotMatch(r.stdout, /reformatted/);
  const after = fs.readFileSync(file, 'utf8');
  assert.equal(after, `${JSON.stringify({ ...decl, localRuns: 'on-request' }, null, 2).replace(/\n/g, '\r\n')}\r\n`);
  assert.ok(!/(^|[^\r])\n/.test(after));
  const mixed = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const mfile = path.join(mixed, '.claude-tweaks', 'verify-scope.json');
  fs.mkdirSync(path.dirname(mfile), { recursive: true });
  fs.writeFileSync(mfile, `${crlf.replace('\r\n', '\n')}\n`);
  const m = run(['--root', mixed, '--apply', 'localRuns']);
  assert.match(m.stdout, /reformatted:/);
  assert.ok(!fs.readFileSync(mfile, 'utf8').includes('\r'));
});

test('--write --apply with nothing proposed prints nothing to add', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: {} });
  const r = run(['--root', root, '--write', '--apply', 'ci']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /\nwritten: .*\nnothing to add\n$/);
});

test('the --apply commands step-06-6 and update-mode.md print are accepted by the CLI', () => {
  const { parseArgs } = require(CLI);
  const skills = path.join(__dirname, '..', '..', '..', 'plugin', 'skills', 'init');
  let seen = 0;
  for (const file of ['bootstrap/step-06-6-verify-scope.md', 'update-mode.md']) {
    const text = readText(path.join(skills, file));
    for (const m of text.matchAll(/--apply ([a-zA-Z,]+)/g)) {
      seen++;
      assert.doesNotThrow(() => parseArgs(['--root', '.', '--apply', m[1]]), `${file}: --apply ${m[1]}`);
    }
  }
  assert.ok(seen >= 3, 'the prose prints at least three --apply commands');
});

// --- fix round 2: declaration errors escaped, the no-ci refusal pinned, leaf symlink under plain --write, starter block ---

const FORGED_LOCAL = 'added localRuns: "on-request"';
const assertNoLine = (out, line) => assert.ok(!lineList(out).includes(line), out);

test('a suite key or a rules[].suites entry with a newline never forges a line through a declaration error, under --apply and --drift', () => {
  const cases = [
    { decl: { checks: { tests: { [`a\n${FORGED_LOCAL}\n`]: 'node --test' } }, rules: [] }, forged: FORGED_LOCAL, escaped: `a\\n${FORGED_LOCAL}\\n` },
    { decl: { checks: { tests: { a: 'node --test' } }, rules: [{ match: '**', suites: [`b\n${FORGED}`] }] }, forged: FORGED, escaped: `b\\n${FORGED}` },
  ];
  for (const { decl, forged, escaped } of cases) {
    for (const mode of [['--apply', 'localRuns'], ['--drift']]) {
      const root = project({ scripts: { test: 'node --test' }, workflows: {}, decl });
      const file = path.join(root, '.claude-tweaks', 'verify-scope.json');
      const before = fs.readFileSync(file);
      const r = run(['--root', root, ...mode]);
      const label = `${mode.join(' ')} ${escaped}`;
      assert.equal(r.code, 1, label);
      assertNoLine(r.stdout, forged);
      assertNoLine(r.stderr, forged);
      assert.ok(r.stderr.includes(escaped), `${label}: ${r.stderr}`);
      assert.ok(before.equals(fs.readFileSync(file)), label);
    }
  }
});

test('a workflow file name with a newline never forges an `added ci.` line under --apply or --write --apply', { skip: !symlinkOk && 'a file name cannot carry a newline on win32' }, () => {
  const name = `x\n${FORGED}\n.yml`;
  const existing = project({ scripts: { test: 'node --test' }, workflows: { [name]: ALWAYS_WF }, decl: DECL });
  const fresh = project({ scripts: { test: 'node --test' }, workflows: { [name]: ALWAYS_WF } });
  for (const [root, args] of [[existing, ['--apply', 'ci']], [fresh, ['--write', '--apply', 'ci']]]) {
    const r = run(['--root', root, ...args]);
    assertNoLine(r.stdout, FORGED);
    assertNoLine(r.stderr, FORGED);
  }
});

test('--write --apply ci,draftPr writes a starter holding draftPr; --write --apply draftPr alone exits 1 and writes nothing', () => {
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const r = run(['--root', root, '--write', '--apply', 'ci,draftPr', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const parsed = readDeclaration(path.join(root, '.claude-tweaks', 'verify-scope.json'));
  assert.equal(parsed.ok, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.decl.draftPr, 'mark-ready');
  assert.deepEqual(JSON.parse(r.stdout).applied, ['ci.tests', 'draftPr']);
  const bare = project({ scripts: { test: 'node --test' }, workflows: {} });
  const w = run(['--root', bare, '--write', '--apply', 'draftPr']);
  assert.equal(w.code, 1);
  assert.equal(w.stderr, 'init-verify-scope.js: --apply draftPr: needs a ci block — nothing written\n');
  assert.equal(w.stdout, '');
  assert.throws(() => fs.readFileSync(path.join(bare, '.claude-tweaks', 'verify-scope.json')), /ENOENT/);
});

test('--write --apply localRuns or ciSkipped with no ci block prints the refusal text exactly and creates no file', () => {
  for (const [keys, lines] of [
    ['localRuns', ['localRuns']], ['ciSkipped', ['ciSkipped']], ['localRuns,ciSkipped', ['localRuns', 'ciSkipped']],
  ]) {
    const root = project({ scripts: { test: 'node --test' }, workflows: {} });
    const r = run(['--root', root, '--write', '--apply', keys]);
    assert.equal(r.code, 1, keys);
    assert.equal(r.stderr, lines.map((k) => `init-verify-scope.js: --apply ${k}: needs a ci block — nothing written\n`).join(''), keys);
    assert.equal(r.stdout, '', keys);
    assert.throws(() => fs.readFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json')), /ENOENT/, keys);
  }
});

function insideLink() {
  const decl = { ...DECL, ci: { tests: { workflow: 'ci.yml', job: 'verify' } } };
  const root = project({ scripts: { test: 'node --test' }, workflows: { 'ci.yml': ALWAYS_WF } });
  const dir = path.join(root, '.claude-tweaks');
  fs.mkdirSync(dir);
  const real = path.join(dir, 'real.json');
  fs.writeFileSync(real, `${JSON.stringify(decl, null, 2)}\n`);
  const link = path.join(dir, 'verify-scope.json');
  fs.symlinkSync(real, link);
  return { root, real, link, before: fs.readFileSync(real) };
}

test('a verify-scope.json symlink resolving inside the root: plain --write reports it present and writes nothing; any --apply refuses it', { skip: !symlinkOk }, () => {
  const w = insideLink();
  const r = run(['--root', w.root, '--write']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /\nexists: .*verify-scope\.json \(left unchanged\)\n/);
  assert.ok(fs.lstatSync(w.link).isSymbolicLink());
  assert.ok(w.before.equals(fs.readFileSync(w.real)));
  for (const args of [['--apply', 'localRuns'], ['--write', '--apply', 'localRuns']]) {
    const a = insideLink();
    const x = run(['--root', a.root, ...args]);
    assert.equal(x.code, 1, args.join(' '));
    assert.match(x.stderr, /verify-scope\.json: is a symlink — not touched/);
    assert.ok(fs.lstatSync(a.link).isSymbolicLink());
    assert.ok(a.before.equals(fs.readFileSync(a.real)));
  }
});

test('plain --write still refuses a .claude-tweaks outside the root and a dangling verify-scope.json, writing nothing', { skip: !symlinkOk }, () => {
  const { root, real, before } = outsideLink({ linkDir: true });
  const a = run(['--root', root, '--write']);
  assert.equal(a.code, 1);
  assert.match(a.stderr, /verify-scope\.json: \.claude-tweaks resolves outside the checkout — not touched/);
  assert.ok(before.equals(fs.readFileSync(real)));
  const dangling = project({ scripts: { test: 'node --test' }, workflows: {} });
  fs.mkdirSync(path.join(dangling, '.claude-tweaks'));
  const link = path.join(dangling, '.claude-tweaks', 'verify-scope.json');
  fs.symlinkSync(path.join(dangling, 'nowhere.json'), link);
  const b = run(['--root', dangling, '--write']);
  assert.equal(b.code, 1);
  assert.match(b.stderr, /verify-scope\.json: dangling symlink — not touched/);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.ok(!fs.existsSync(path.join(dangling, 'nowhere.json')));
});

test('the printed starter block escapes U+2028, U+2029 and U+0085 from a repository-derived script, and stays valid JSON', () => {
  const [LS, PS, NEL] = [0x2028, 0x2029, 0x85].map((c) => String.fromCharCode(c));
  const script = `node${LS}--test${PS}--x${NEL}--y`;
  const root = project({ scripts: { test: script }, workflows: {} });
  const r = run(['--root', root]);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(![LS, PS, NEL].some((c) => r.stdout.includes(c)), r.stdout);
  assert.ok(r.stdout.includes('node\\u2028--test\\u2029--x\\u0085--y'), r.stdout);
  const block = r.stdout.slice(r.stdout.indexOf('{'), r.stdout.lastIndexOf('}') + 1);
  assert.equal(JSON.parse(block).checks.tests, script);
});

// --- final fix wave: the wx create pinned in-process; plain proposal mode never reads an outside declaration ---

test('plain --write: a declaration read that reports ENOENT while an in-root leaf symlink sits there still ends in exists:, exit 0, the target untouched (the wx create)', { skip: !symlinkOk }, () => {
  const w = insideLink();
  const realRead = fs.readFileSync;
  fs.readFileSync = function readFileSync(p, ...rest) {
    if (p === w.link) throw Object.assign(new Error(`ENOENT: no such file or directory, open '${p}'`), { code: 'ENOENT' });
    return realRead.call(this, p, ...rest);
  };
  let r;
  try { r = run(['--root', w.root, '--write']); } finally { fs.readFileSync = realRead; }
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /\nexists: .*verify-scope\.json \(left unchanged\)\n/);
  assert.ok(fs.lstatSync(w.link).isSymbolicLink());
  assert.ok(w.before.equals(fs.readFileSync(w.real)));
});

const SENTINEL = 'outsideSentinel7f3a';
for (const linkDir of [true, false]) {
  test(`plain proposal mode never reads a declaration ${linkDir ? 'under a .claude-tweaks' : 'through a verify-scope.json symlink'} resolving outside the root`, { skip: !symlinkOk }, () => {
    const { root, real, before } = outsideLink({ linkDir, decl: { checks: { tests: { [SENTINEL]: 'node --test' } }, rules: [] } });
    for (const args of [[], ['--json']]) {
      const r = run(['--root', root, ...args]);
      assert.equal(r.code, 0, r.stderr);
      assert.ok(!r.stdout.includes(SENTINEL) && !r.stderr.includes(SENTINEL), `${args}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /^warning: ci proposal skipped — .*verify-scope\.json: (\.claude-tweaks )?resolves outside the checkout — not touched\n/m);
      if (args.length === 0) {
        assert.match(r.stdout, /^Proposed \.claude-tweaks\/verify-scope\.json:\n/);
        assert.match(r.stdout, /\nexists: .*verify-scope\.json \(left unchanged\)\n$/);
      } else {
        assert.equal(JSON.parse(r.stdout).ci, null);
      }
    }
    assert.ok(before.equals(fs.readFileSync(real)));
  });

  test(`--drift never reads a declaration ${linkDir ? 'under a .claude-tweaks' : 'through a verify-scope.json symlink'} resolving outside the root: exit 1, the refusal on stderr`, { skip: !symlinkOk }, () => {
    const { root, real, before } = outsideLink({ linkDir, decl: { checks: { tests: { [SENTINEL]: 'node --test' } }, rules: [] } });
    for (const args of [[], ['--json']]) {
      const r = run(['--root', root, '--drift', ...args]);
      assert.equal(r.code, 1, `${args}: ${r.stdout}`);
      assert.equal(r.stdout, '', `${args}`);
      assert.ok(!r.stderr.includes(SENTINEL), `${args}: ${r.stderr}`);
      assert.match(r.stderr, /^init-verify-scope\.js: .*verify-scope\.json: (\.claude-tweaks )?resolves outside the checkout — not touched\n$/);
    }
    assert.ok(before.equals(fs.readFileSync(real)));
  });
}
