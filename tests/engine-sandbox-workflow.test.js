// The workflow engine-test-step.yml is read as text: its job name, triggers, permissions, run line and the three bash steps
// that look up and take the release (#7004). The bash steps run for real under a fake gh and a fake node.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readText } = require('./helpers/read-skill');

const WF_DIR = path.join(__dirname, '..', '.github', 'workflows');
const WF = path.join(WF_DIR, 'engine-test-step.yml');
const text = readText(WF).replace(/\r\n/g, '\n');
const WIN = process.platform === 'win32';

const LOOKUP = "Read the release of main's last green run";
const RUN = 'Run the engine sandbox check';
const TAKE = 'Take the release this run used';

// The dedented run: | block of the step named `name`.
function stepRun(src, name) {
  const lines = src.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.ok(at >= 0, `step ${name} exists`);
  const out = [];
  let inRun = false;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^      - /.test(l)) break;
    if (!inRun) { if (/^        run: \|$/.test(l)) inRun = true; continue; }
    if (l.trim() === '') { out.push(''); continue; }
    if (!l.startsWith('          ')) break;
    out.push(l.slice(10));
  }
  assert.ok(inRun, `step ${name} has a run block`);
  return out.join('\n') + '\n';
}

function runBlocks(src) {
  const lines = src.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(- )?run:/.test(lines[i])) {
      let b = lines[i];
      while (i + 1 < lines.length && (lines[i + 1].trim() === '' || /^ {10}/.test(lines[i + 1]))) b += '\n' + lines[++i];
      blocks.push(b);
    }
  }
  return blocks;
}

const FORBIDDEN = ['--exclude-from', 'sandbox-exec', 'x.test.js', 'npm test', 'run-tests.js', 'node --test', 'tools/engine-test-step-ci.js'];
const FORBIDDEN_RE = [/--exclude-from/, /sandbox-exec/, /\.test\.js/, /npm test/, /run-tests\.js/, /node --test/, /tools\/engine-test-step-ci\.js/];
const forbiddenHits = (src) => src.split('\n').filter((l) => FORBIDDEN_RE.some((re) => re.test(l)));

test('AC1.1: engine-test-step.yml is the only workflow that runs engine.js sandbox, and no engine-sandbox.yml exists', () => {
  const files = fs.readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f));
  const holders = files.filter((f) => readText(path.join(WF_DIR, f)).includes('engine.js sandbox'));
  assert.deepEqual(holders, ['engine-test-step.yml']);
  assert.ok(!files.includes('engine-sandbox.yml') && !files.includes('engine-sandbox.yaml'));
});

test('AC1.2: the job engine-test-step is named engine sandbox (macOS), runs on macos-latest, and runs on pull_request (no paths or branches), push to main, one daily schedule and workflow_dispatch', () => {
  assert.match(text, /^ {2}engine-test-step:\n {4}name: engine sandbox \(macOS\)$/m);
  assert.match(text, /^ {4}runs-on: macos-latest$/m);
  assert.ok(text.includes("on:\n  pull_request:\n  push:\n    branches: [main]\n  schedule:\n    - cron: '17 4 * * *'\n  workflow_dispatch:\n"));
  assert.ok(!/^\s*(paths|paths-ignore|branches-ignore):/m.test(text));
  assert.equal(text.split('- cron:').length - 1, 1);
});

test('AC1.3 / AC3.1: the shape test pins the job name, concurrency, upload condition and cron as literals', () => {
  assert.ok(text.includes('name: engine sandbox (macOS)'));
  assert.ok(text.includes('group: engine-test-step-${{ github.event_name }}-${{ github.ref }}'));
  assert.ok(text.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}"));
  assert.equal(text.split("if: success() && github.ref == 'refs/heads/main'").length - 1, 2);
  assert.ok(text.includes("cron: '17 4 * * *'"));
  assert.ok(text.includes('select(.event != "pull_request")'));
});

test('AC2.1 / AC2.2: the workflow calls node plugin/bin/engine.js sandbox and holds no list, sandbox rule or other suite runner', () => {
  assert.ok(text.includes('node plugin/bin/engine.js sandbox --log "$RUNNER_TEMP/engine-test-step.log"'));
  assert.deepEqual(forbiddenHits(text), []);
  for (const f of FORBIDDEN) assert.ok(forbiddenHits(text + `\n        run: ${f}\n`).length > 0, `control catches ${f}`);
});

test('AC4.1 / AC4.2: permissions are exactly contents: read and actions: read, and no job asks for write', () => {
  assert.equal(text.split('permissions:').length - 1, 1);
  assert.match(text, /^permissions:\n {2}contents: read\n {2}actions: read\n(?:\n|(?=\S))/m);
  assert.ok(!text.includes(': write'));
  assert.equal(text.split('GH_TOKEN').length - 1, 1);
  assert.ok(stepLookupHasToken());
  for (const b of runBlocks(text)) assert.ok(!b.includes('${{ steps.'), 'no steps expression inside a run block');
});

function stepLookupHasToken() {
  const at = text.indexOf(`- name: ${LOOKUP}`);
  const next = text.indexOf('\n      - ', at + 1);
  const body = text.slice(at, next < 0 ? undefined : next);
  return body.includes('GH_TOKEN: ${{ github.token }}');
}

test('kept facts: checkout fetch-depth 0 and persist-credentials false, Node 22, timeout 120, the log uploaded always', () => {
  assert.ok(text.includes('fetch-depth: 0'));
  assert.ok(text.includes('persist-credentials: false'));
  assert.ok(text.includes('node-version: 22'));
  assert.ok(text.includes('timeout-minutes: 120'));
  assert.match(text, /if: always\(\)\n {8}with:\n {10}name: engine-test-step-log/);
});

const made = [];
after(() => { for (const p of made) fs.rmSync(p, { recursive: true, force: true }); });
function tmp() { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-sandbox-wf-')); made.push(p); return p; }
function bash(script, env, cwd) {
  return spawnSync('bash', ['-eo', 'pipefail', '-c', script], { env, cwd, encoding: 'utf8' });
}

const FAKE_GH = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
if [ "$1 $2" = "run list" ]; then
  [ -n "$FAKE_LIST_EXIT" ] && exit 1
  [ -n "$FAKE_LIST_OUT" ] && echo "$FAKE_LIST_OUT"
  if [ -n "$FAKE_RUNS_JSON" ]; then
    expr=""
    while [ $# -gt 0 ]; do [ "$1" = "--jq" ] && expr="$2"; shift; done
    printf '%s' "$FAKE_RUNS_JSON" | jq -r "$expr"
  fi
  exit 0
fi
if [ "$1 $2" = "run download" ]; then
  [ -n "$FAKE_DL_EXIT" ] && exit 1
  dir=""
  while [ $# -gt 0 ]; do [ "$1" = "--dir" ] && dir="$2"; shift; done
  mkdir -p "$dir"
  printf '%s\\n' "$FAKE_ARTIFACT" > "$dir/engine-release.txt"
  exit 0
fi
exit 1
`;

function lookup(extra) {
  const dir = tmp();
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
  const out = path.join(dir, 'out');
  const log = path.join(dir, 'gh.log');
  const env = { PATH: bin + path.delimiter + process.env.PATH, RUNNER_TEMP: dir, GITHUB_OUTPUT: out, GITHUB_REPOSITORY: 'o/r', FAKE_LOG: log, GH_TOKEN: 'x', ...extra };
  const r = bash(stepRun(text, LOOKUP), env, dir);
  const outText = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
  const line = outText.split('\n').find((l) => l.startsWith('release=')) ?? null;
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  return { r, line, calls, dir };
}

test('AC5.2: the lookup passes main\'s last green release, and none when there is no earlier green run or gh fails', { skip: WIN }, () => {
  const ok = lookup({ FAKE_LIST_OUT: '4711', FAKE_ARTIFACT: '6.196.0' });
  assert.equal(ok.r.status, 0, ok.r.stderr);
  assert.equal(ok.line, 'release=6.196.0');
  assert.equal(ok.calls[0], 'run list --repo o/r --workflow engine-test-step.yml --branch main --status success --limit 20 --json databaseId,event --jq [.[] | select(.event != "pull_request")][0].databaseId // empty');
  assert.equal(ok.calls[1], `run download 4711 --repo o/r --name engine-release --dir ${ok.dir}/last-green`);
  const cases = [
    [{ FAKE_ARTIFACT: '6.196.0' }, 'release='],
    [{ FAKE_LIST_EXIT: '1', FAKE_ARTIFACT: '6.196.0' }, 'release='],
    [{ FAKE_LIST_OUT: '4711', FAKE_DL_EXIT: '1' }, 'release='],
    [{ FAKE_LIST_OUT: '4711', FAKE_ARTIFACT: '6.196.0; rm -rf x' }, 'release='],
    [{ FAKE_LIST_OUT: '4711', FAKE_ARTIFACT: 'v6.196.0' }, 'release=v6.196.0'],
    [{ FAKE_LIST_OUT: '4711', FAKE_ARTIFACT: '6.196.0\n../x' }, 'release=6.196.0'],
    [{ FAKE_LIST_OUT: '4711', FAKE_ARTIFACT: '/tmp/x' }, 'release='],
  ];
  for (const [env, want] of cases) {
    const c = lookup(env);
    assert.equal(c.r.status, 0, c.r.stderr);
    assert.equal(c.line, want, JSON.stringify(env));
  }
});

const HAS_JQ = !WIN && spawnSync('jq', ['--version']).status === 0;
test('AC5.2: the fork-run filter, run through jq, skips pull_request runs and takes the newest push run', { skip: WIN ? 'win32: the bash steps are not run' : (HAS_JQ ? false : 'jq is not on PATH') }, () => {
  const mixed = lookup({ FAKE_RUNS_JSON: '[{"event":"pull_request","databaseId":1},{"event":"push","databaseId":2}]', FAKE_ARTIFACT: '6.196.0' });
  assert.equal(mixed.r.status, 0, mixed.r.stderr);
  assert.equal(mixed.line, 'release=6.196.0');
  assert.equal(mixed.calls[1], `run download 2 --repo o/r --name engine-release --dir ${mixed.dir}/last-green`);
  const forks = lookup({ FAKE_RUNS_JSON: '[{"event":"pull_request","databaseId":1},{"event":"pull_request","databaseId":3}]', FAKE_ARTIFACT: '6.196.0' });
  assert.equal(forks.r.status, 0, forks.r.stderr);
  assert.equal(forks.line, 'release=');
  assert.equal(forks.calls.length, 1);
});

test('AC5.1: a green run\'s first line gives the uploaded release, and a run with no verdict line fails the step', { skip: WIN }, () => {
  const take = (body) => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'engine-sandbox.out'), body);
    const r = bash(stepRun(text, TAKE), { PATH: process.env.PATH, RUNNER_TEMP: dir }, dir);
    const f = path.join(dir, 'engine-release.txt');
    return { r, got: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null };
  };
  const green = take('engine sandbox (macOS) \u00b7 engine 6.196.0 - passed\n  main has no earlier green run of this check\n');
  assert.equal(green.r.status, 0, green.r.stderr);
  assert.equal(green.got, '6.196.0\n');
  const NOT_VERDICT = 'is not an engine sandbox (macOS) verdict';
  const noise = take('noise\nengine sandbox (macOS) \u00b7 engine 6.196.0 - passed\n');
  assert.notEqual(noise.r.status, 0);
  assert.ok(noise.r.stderr.includes(NOT_VERDICT), noise.r.stderr);
  const failed = take('engine sandbox (macOS) \u00b7 engine 6.196.0 - failed\n');
  assert.notEqual(failed.r.status, 0);
  assert.ok(failed.r.stderr.includes(NOT_VERDICT), failed.r.stderr);

  const runWith = (lastGreen) => {
    const dir = tmp();
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'node'), '#!/usr/bin/env bash\necho "$*"\n', { mode: 0o755 });
    const r = bash(stepRun(text, RUN), { PATH: bin + path.delimiter + process.env.PATH, RUNNER_TEMP: dir, LAST_GREEN: lastGreen }, dir);
    return { r, out: fs.readFileSync(path.join(dir, 'engine-sandbox.out'), 'utf8').trim() };
  };
  const withLg = runWith('6.1.0');
  assert.equal(withLg.r.status, 0, withLg.r.stderr);
  assert.ok(withLg.out.endsWith('--last-green 6.1.0'), withLg.out);
  const without = runWith('');
  assert.equal(without.r.status, 0, without.r.stderr);
  assert.ok(!without.out.includes('--last-green'), without.out);
});

// The step's own block (name line to the next step), for its keys outside run.
function stepBlock(src, name) {
  const at = src.indexOf(`- name: ${name}`);
  assert.ok(at >= 0, `step ${name} exists`);
  const next = src.indexOf('\n      - ', at + 1);
  return src.slice(at, next < 0 ? undefined : next);
}

test('the run step fails the job when the command exits non-zero: it declares shell: bash, and the failure reaches it only through pipefail', { skip: WIN }, () => {
  assert.match(stepBlock(text, RUN), /^ {8}shell: bash$/m);
  const failing = (flags) => {
    const dir = tmp();
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'node'), '#!/usr/bin/env bash\necho "engine sandbox (macOS) \u00b7 engine 6.1.0 - failed"\nexit 1\n', { mode: 0o755 });
    return spawnSync('bash', [...flags, '-c', stepRun(text, RUN)], { env: { PATH: bin + path.delimiter + process.env.PATH, RUNNER_TEMP: dir, LAST_GREEN: '' }, cwd: dir, encoding: 'utf8' });
  };
  // GitHub's explicit bash shell runs bash --noprofile --norc -eo pipefail {0}
  assert.notEqual(failing(['--noprofile', '--norc', '-eo', 'pipefail']).status, 0);
  // control: without pipefail the tee masks the failure, so pipefail is what carries it
  assert.equal(failing(['--noprofile', '--norc', '-e']).status, 0);
});

test('the release step\'s sed pins against the emitter: sandbox-check.js prints engine sandbox (macOS) \u00b7 engine {release} - {verdict} as its verdict line', () => {
  const src = readText(path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'engine', 'sandbox-check.js'));
  assert.ok(src.includes('say(`engine sandbox (macOS) \u00b7 engine ${release} - ${'), 'the emitter prints the line the sed parses');
  assert.ok(stepBlock(text, TAKE).includes('^engine sandbox \\(macOS\\) \u00b7 engine ([^ ]+) - passed$'), 'the sed matches the same prefix and the passed verdict');
});

test('retired: nothing names tools/engine-test-step-ci.js, and the registry row still names the workflow', () => {
  const root = path.join(__dirname, '..');
  assert.equal(fs.existsSync(path.join(root, 'tools', 'engine-test-step-ci.js')), false);
  const files = [
    'plugin/bin/lib/engine/sandbox-check.js',
    'docs/plugin-structure.md',
    'docs/REGISTRY.md',
    '.claude/skills/headless-worker-launch/SKILL.md',
    'docs/journeys/check-a-change-under-the-engine-sandbox-7003.md',
    'docs/journeys/read-a-red-engine-test-step-6946.md',
  ];
  for (const f of files) {
    assert.ok(!readText(path.join(root, f)).includes('engine-test-step-ci'), f + ' still names the retired tool');
  }
  const row = readText(path.join(root, 'docs', 'REGISTRY.md')).split('\n').find((l) => l.startsWith('| docs/engine-setup.md |'));
  assert.ok(row && row.includes('.github/workflows/engine-test-step.yml'));
});
