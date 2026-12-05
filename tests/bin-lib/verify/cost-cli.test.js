'use strict';
// #6627: verify.js measuring each locally run check, logging one cost line per check, showing a CPU
// column and recording the testRuns declaration. Spawns the real CLI in scratch repos; the CI-answered
// cases put a fake `gh` first on PATH (POSIX only, as ci-cli.test.js does).
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { execFileSync, execFile, spawnSync } = require('child_process');

const { slotEnv } = require('../../helpers/suite-slot-env');
const { scratchDir } = require('../../helpers/tmp-dir');
const { initRepo } = require('../../helpers/git-fixtures');
const { CLI, tmpDir, runCli, tmpGitRepo, flakyRepo, reportAt } = require('./cli-helpers');

const SKIP = process.platform === 'win32' ? 'a PATH shim named gh is not spawnable on win32 and the measured wrapper is POSIX only' : false;
const COST_DIR = 'claude-tweaks-test-costs';

// The child's env, with its own slot dir so it never queues on this machine's real suite slot.
const envFor = (extra = {}, base = process.env) => slotEnv(tmpDir(), extra, base);

const costLines = (gitDir) => {
  const dir = path.join(gitDir, COST_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
};

test('AC4.1: each locally run check appends exactly one line to the day\'s cost-log file', { skip: SKIP }, async () => {
  const r = tmpGitRepo();
  const res = await runCli(['--cmd', 'types=node -e 0', '--cmd', 'tests=node -e 0', '--no-stamp'], { cwd: r.repo, env: envFor() });
  assert.strictEqual(res.code, 0, res.stdout + res.stderr);
  const dir = path.join(r.gitDir, COST_DIR);
  const today = new Date().toISOString().slice(0, 10);
  const files = fs.readdirSync(dir);
  assert.ok(files.length === 1 && /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(files[0]), files.join(','));
  assert.ok(Math.abs(Date.parse(`${files[0].slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) <= 86400000);
  const lines = costLines(r.gitDir);
  assert.strictEqual(lines.length, 2);
  assert.deepStrictEqual(lines.map((l) => l.check).sort(), ['tests', 'types']);
  for (const l of lines) {
    assert.deepStrictEqual(Object.keys(l).sort(), ['at', 'check', 'command', 'cpuSystemMs', 'cpuUserMs', 'event', 'exitCode', 'processStarts', 'tool', 'v', 'wallMs', 'worktree']);
    assert.strictEqual(l.v, 1);
    assert.strictEqual(l.tool, 'verify');
    assert.strictEqual(l.event, 'run');
    assert.strictEqual(l.command, 'node -e 0');
    assert.strictEqual(l.worktree, fs.realpathSync(r.repo));
    assert.ok(Number.isInteger(l.wallMs) && l.wallMs >= 0, String(l.wallMs));
    assert.ok(typeof l.cpuUserMs === 'number' && typeof l.cpuSystemMs === 'number');
    assert.strictEqual(l.processStarts, null);
    assert.strictEqual(l.exitCode, 0);
  }
});

test('AC4.2: the line parses as JSON and is under 4 KB with a 10,000-character command', { skip: SKIP }, async () => {
  const r = tmpGitRepo();
  const res = await runCli(['--cmd', `tests=node -e 0 #${'x'.repeat(10000)}`, '--no-stamp'], { cwd: r.repo, env: envFor() });
  assert.strictEqual(res.code, 0, res.stderr);
  const file = path.join(r.gitDir, COST_DIR, fs.readdirSync(path.join(r.gitDir, COST_DIR))[0]);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(Buffer.byteLength(raw) < 4096, String(Buffer.byteLength(raw)));
  const line = JSON.parse(raw.trim());
  assert.strictEqual(line.command.length, 300);
  assert.ok(line.command.startsWith('node -e 0 #xxx'));
});

test('AC6.1: outside a git repository the check runs, the report carries cost, and no log line is written and nothing throws', { skip: SKIP }, async () => {
  const dir = tmpDir();
  const json = path.join(dir, 'out', 'report.json');
  fs.mkdirSync(path.dirname(json));
  // An inherited repo must not rescue the run: no GIT_DIR/GIT_WORK_TREE, and discovery stops at the temp dir's parent.
  const env = envFor({ GIT_CEILING_DIRECTORIES: path.dirname(dir) });
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  const res = await runCli(['--cmd', 'tests=node -e 0', '--no-stamp', '--json', json, '--log-dir', path.join(dir, 'logs')], { cwd: dir, env });
  assert.strictEqual(res.code, 0, res.stdout + res.stderr);
  const report = JSON.parse(fs.readFileSync(json, 'utf8'));
  assert.strictEqual(typeof report.checks.tests.cost, 'object');
  assert.notStrictEqual(report.checks.tests.cost, null);
  const found = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === COST_DIR) found.push(path.join(d, e.name)); if (e.isDirectory()) walk(path.join(d, e.name)); } };
  walk(dir);
  assert.deepStrictEqual(found, []);
  assert.doesNotMatch(res.stderr, /TypeError|at .*\.js:\d+/);
});

test('a measured run prints the CPU column; an unmeasured (skipped) row shows a dash', { skip: SKIP }, async () => {
  const r = tmpGitRepo();
  const res = await runCli(['--cmd', 'types=node -e "process.exit(1)"', '--cmd', 'tests=node -e 0', '--no-stamp'], { cwd: r.repo, env: envFor() });
  assert.strictEqual(res.code, 1);
  assert.match(res.stdout, /^\| Check \| Status \| Duration \| CPU \| Summary \|$/m);
  assert.match(res.stdout, /^\|---\|---\|---\|---\|---\|$/m);
  assert.match(res.stdout, /^\| types \| fail \| \d+\.\ds \| \d+\.\d \| /m);
  assert.match(res.stdout, /^\| tests \| skipped[^|]*\| — \| — \| — \|$/m);
});

// ---- CI-answered checks (fake gh) ----

const FAKE_GH = `#!/usr/bin/env node
const fs = require('fs');
const a = process.argv.slice(2);
const ep = a[1] || '';
const mode = process.env.FAKE_GH_MODE;
const out = (v) => process.stdout.write(JSON.stringify(v));
let m;
if ((m = ep.match(/commits\\/([0-9a-f]{40})\\/pulls$/))) out([{ number: 7, state: 'open', head: { sha: m[1] } }]);
else if (/pulls\\/7$/.test(ep)) out({ number: 7, mergeable_state: 'clean' });
else if ((m = ep.match(/runs\\?head_sha=([0-9a-f]{40})/))) out({ workflow_runs: [{ id: 41, head_sha: m[1], status: 'completed', html_url: 'https://example.test/runs/41' }] });
else if (/runs\\/41\\/jobs/.test(ep)) out({ jobs: [{ id: 99, name: 'test', status: 'completed', conclusion: mode === 'red' ? 'failure' : 'success', started_at: '2026-10-25T17:27:00Z', completed_at: '2026-10-25T17:30:30Z', html_url: 'https://example.test/job/99' }] });
else if (/jobs\\/99\\/logs$/.test(ep)) {
  if (!a.includes('--allow-escape-sequences')) { process.stderr.write('pass --allow-escape-sequences'); process.exit(1); }
  process.stdout.write(fs.readFileSync(process.env.FAKE_GH_LOG_FILE, 'utf8'));
} else { process.stderr.write('unexpected gh ' + a.join(' ')); process.exit(1); }
`;

// A repo with a branch point and a HEAD commit adding the declaration, as ci-cli.test.js's repoWith does.
function ciRepo(declExtra) {
  const repo = scratchDir('verify-cost-ci-', { realpath: true });
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  initRepo(repo, { name: 'verify test', email: 'verify-test@example.invalid', cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  fs.mkdirSync(path.join(repo, 'tests'));
  fs.writeFileSync(path.join(repo, 'tests', 'env.test.js'), "require('node:test')('env', () => { throw new Error('env-specific'); });\n");
  fs.writeFileSync(path.join(repo, 'tests', 'ok.test.js'), "require('node:test')('ok', () => {});\n");
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const branch = git('symbolic-ref', '--short', 'HEAD').trim();
  git('checkout', '-q', '-b', 'feature');
  const ci = { tests: { workflow: 'test.yml', job: 'test', waitSeconds: 5, pollSeconds: 1 } };
  const decl = { checks: { tests: 'npm test' }, rules: [{ match: '**', suites: '*', static: true }], ci, ...declExtra };
  fs.mkdirSync(path.join(repo, '.claude-tweaks'));
  fs.writeFileSync(path.join(repo, '.claude-tweaks', 'verify-scope.json'), JSON.stringify(decl));
  git('add', '.');
  git('commit', '-q', '-m', 'head');
  return { repo, branch, gitDir: path.join(repo, '.git') };
}

function ghEnv(mode, r, files) {
  const nodeEnv = { ...process.env };
  delete nodeEnv.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: r.repo, encoding: 'utf8', env: nodeEnv });
  const logFile = path.join(tmpDir(), 'job.log');
  fs.writeFileSync(logFile, run.stdout.split(r.repo).join('/home/runner/work/proj/proj').split('\n').map((l) => `2026-10-25T17:28:00.1234567Z ${l}`).join('\n'));
  const bin = tmpDir();
  fs.writeFileSync(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
  const env = { ...nodeEnv, PATH: [bin, path.dirname(process.execPath), process.env.PATH].join(path.delimiter), FAKE_GH_MODE: mode, FAKE_GH_LOG_FILE: logFile };
  return slotEnv(tmpDir(), {}, env);
}

const runVerify = (args, { cwd, env }) => new Promise((resolve) => {
  execFile(process.execPath, [CLI, ...args], { maxBuffer: 10 * 1024 * 1024, cwd, env },
    (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
});
const SCOPE = (r) => ['--scope', '.claude-tweaks/verify-scope.json', '--integration-branch', r.branch, '--cmd', 'tests=node -e 0'];

test('AC8.1: the printed table shows the CPU column for a run with two checks, one measured and one CI-answered', { skip: SKIP }, async () => {
  const r = ciRepo({ checks: { tests: { tests: 'npm test', other: 'node -e 0' } }, ci: { tests: { workflow: 'test.yml', job: 'test', waitSeconds: 5, pollSeconds: 1 } } });
  const env = ghEnv('green', r, ['tests/ok.test.js']);
  const res = await runVerify(SCOPE(r), { cwd: r.repo, env });
  assert.strictEqual(res.code, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /^\| Check \| Status \| Duration \| CPU \| Summary \|$/m);
  assert.match(res.stdout, /^\| tests \| [^|]*\| \d+\.\ds \| — \| /m, 'the CI-answered row has no CPU figure');
  assert.match(res.stdout, /^\| other \| pass \| \d+\.\ds \| \d+\.\d \| /m, 'the measured row has one');
  const report = reportAt(r);
  assert.strictEqual(report.checks.tests.cost, null);
  assert.strictEqual(typeof report.checks.other.cost, 'object');
  assert.deepStrictEqual(costLines(r.gitDir).map((l) => l.check), ['other'], 'only the locally run check is logged');
});

// The CI job is red on tests/env.test.js; the declaration lists it flaky and its retry runs here.
const RETRY_DECL = { flaky: { files: ['tests/env.test.js'] }, retry: { tests: 'node -e "process.exit(3)" {file}' } };

test('a CI-answered check with one local retry writes one cost-log line while report cost stays null, and its CPU cell is a dash', { skip: SKIP }, async () => {
  const r = ciRepo(RETRY_DECL);
  const env = ghEnv('red', r, ['tests/env.test.js', 'tests/ok.test.js']);
  const res = await runVerify(SCOPE(r), { cwd: r.repo, env });
  assert.strictEqual(res.code, 1, res.stdout + res.stderr);
  const check = reportAt(r).checks.tests;
  assert.strictEqual(check.cost, null);
  assert.strictEqual(check.retryAttempts.length, 1);
  assert.match(res.stdout, /^\| tests \| [^|]*\| \d+\.\ds \| — \| /m);
  const lines = costLines(r.gitDir);
  assert.strictEqual(lines.length, 1);
  const [line] = lines;
  assert.strictEqual(line.check, 'tests');
  assert.ok(Number.isInteger(line.wallMs) && line.wallMs >= 0, String(line.wallMs));
  assert.strictEqual(check.retryAttempts[0].exitCode, 3);
  assert.notStrictEqual(check.exitCode, 3, 'the check\'s own exit code differs from the retry\'s');
  assert.strictEqual(line.exitCode, 3, 'the line carries the last attempt\'s exit code');
  assert.ok(typeof line.cpuUserMs === 'number' && typeof line.cpuSystemMs === 'number');
});

test('a CI-answered check with no local retry writes no cost-log line', { skip: SKIP }, async () => {
  const r = ciRepo({});
  const env = ghEnv('green', r, ['tests/ok.test.js']);
  const res = await runVerify(SCOPE(r), { cwd: r.repo, env });
  assert.strictEqual(res.code, 0, res.stdout + res.stderr);
  assert.strictEqual(reportAt(r).checks.tests.cost, null);
  assert.deepStrictEqual(costLines(r.gitDir), []);
});

test('a retried local check writes one line whose wallMs and cpu are the summed figures, equal to the report\'s cost', { skip: SKIP }, async () => {
  const r = flakyRepo();
  const res = await runCli(r.args, { cwd: r.repo, env: envFor() });
  assert.strictEqual(res.code, 0, res.stderr);
  const check = reportAt(r).checks.tests;
  assert.strictEqual(check.retryAttempts.length, 1);
  const lines = costLines(r.gitDir);
  assert.strictEqual(lines.length, 1);
  assert.ok(lines[0].wallMs > check.durationMs, `wallMs ${lines[0].wallMs} must include the retry on top of ${check.durationMs}`);
  assert.strictEqual(lines[0].cpuUserMs, check.cost.cpuUserMs);
  assert.strictEqual(lines[0].cpuSystemMs, check.cost.cpuSystemMs);
  assert.strictEqual(lines[0].exitCode, 0);
});

// ---- testRuns ----

function declRepo(extra) {
  const r = tmpGitRepo();
  const decl = { checks: { tests: { tests: 'node --test', e2e: 'npx playwright' } }, rules: [{ match: '**', suites: '*', static: true }], ...extra };
  fs.mkdirSync(path.join(r.repo, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(r.repo, '.claude-tweaks', 'verify-scope.json'), JSON.stringify(decl));
  r.git('add', '.');
  r.git('commit', '-q', '-m', 'decl');
  return { ...r, branch: r.git('symbolic-ref', '--short', 'HEAD').trim() };
}
const ARGS = (r) => ['--scope', '.claude-tweaks/verify-scope.json', '--integration-branch', r.branch, '--no-stamp', '--cmd', 'tests=node -e 0', '--cmd', 'e2e=node -e 0'];

test('report.testRuns is declared:true with the uncovered checks when the declaration carries a testRuns key', { skip: SKIP }, async () => {
  const r = declRepo({ testRuns: { commands: [{ run: 'node --test' }], files: ['**/*.test.js'] } });
  const res = await runCli(ARGS(r), { cwd: r.repo, env: envFor() });
  assert.strictEqual(res.code, 0, res.stdout + res.stderr);
  assert.deepStrictEqual(reportAt(r).testRuns, { declared: true, uncoveredChecks: ['e2e'] });
});

test('an invalid testRuns makes a --scope run exit 2 naming the error', { skip: SKIP }, async () => {
  const r = declRepo({ testRuns: 5 });
  const res = await runCli(ARGS(r), { cwd: r.repo, env: envFor() });
  assert.strictEqual(res.code, 2, res.stdout + res.stderr);
  assert.ok(res.stderr.includes('testRuns: must be false or an object'), res.stderr);
});

test('report.testRuns is declared:null without the key and declared:false for false', { skip: SKIP }, async () => {
  const none = declRepo({});
  assert.strictEqual((await runCli(ARGS(none), { cwd: none.repo, env: envFor() })).code, 0);
  assert.deepStrictEqual(reportAt(none).testRuns, { declared: null, uncoveredChecks: [] });
  const off = declRepo({ testRuns: false });
  assert.strictEqual((await runCli(ARGS(off), { cwd: off.repo, env: envFor() })).code, 0);
  assert.deepStrictEqual(reportAt(off).testRuns, { declared: false, uncoveredChecks: [] });
});

test('a run with no declaration at all reports testRuns declared:null', { skip: SKIP }, async () => {
  const r = tmpGitRepo();
  const res = await runCli(['--cmd', 'tests=node -e 0', '--no-stamp'], { cwd: r.repo, env: envFor() });
  assert.strictEqual(res.code, 0, res.stderr);
  assert.deepStrictEqual(reportAt(r).testRuns, { declared: null, uncoveredChecks: [] });
});

test('AC9: a check ended by --cmd-timeout has cost unavailable killed, a null-cpu null-exit log line, and the unmeasured verdict', { skip: SKIP }, async () => {
  const r = tmpGitRepo();
  const res = await runCli(['--cmd', 'tests=node -e "setTimeout(() => {}, 60000)"', '--cmd-timeout', 'tests=1500', '--no-stamp'], { cwd: r.repo, env: envFor() });
  assert.strictEqual(res.code, 1, res.stdout + res.stderr);
  const report = reportAt(r);
  assert.strictEqual(report.pass, false);
  assert.strictEqual(report.checks.tests.exitCode, null);
  assert.strictEqual(report.checks.tests.timedOut, true);
  assert.deepStrictEqual(report.checks.tests.cost, { unavailable: 'killed' });
  assert.match(res.stdout, /^\| tests \| [^|]*\| \d+\.\ds \| — \| /m);
  const lines = costLines(r.gitDir);
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].cpuUserMs, null);
  assert.strictEqual(lines[0].cpuSystemMs, null);
  assert.strictEqual(lines[0].exitCode, null);
});
