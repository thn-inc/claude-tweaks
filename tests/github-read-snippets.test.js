'use strict';
// tests/github-read-snippets.test.js — #6728: the bash fences that read GitHub through gh-read.js and
// branch on its exit carry logic, so each is extracted from its live doc (heading-anchored, the
// "Extract and run" form of docs/skill-authoring.md's "Executable snippets in skill prose") and run
// under bash with CLAUDE_PLUGIN_ROOT pointing at a scratch plugin root whose bin/gh-read.js is a fake
// that records its argv and exits 0, 1 or 4 with canned stdout, and a fake gh on PATH that records
// each call. Each fence: exit 4 propagates as the snippet's exit 4, exit 1 takes the documented
// fallback, exit 0 output reaches the next step. A frozen mutation with the exit-4 branch removed is
// the go-red control. Pattern: tests/risk-flags-refine-prose.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readText } = require('./helpers/read-skill');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_BIN = path.resolve(ROOT, 'plugin', 'bin');
const read = (rel) => readText(path.resolve(ROOT, rel));
const REFINE = read('plugin/skills/backlog/refine-mode.md');
const HEADLESS = read('plugin/skills/backlog/refine-headless.md');
const EFFORT = read('plugin/skills/review/review-effort-derivation.md');

const SKIP_NO_BASH = spawnSync('bash', ['--version'], { stdio: 'ignore' }).status === 0 ? false : 'bash not available';
// The fake gh is a sh script on PATH, which a win32 bash may not resolve the same way.
const SKIP = SKIP_NO_BASH || (process.platform === 'win32' ? 'a sh fake gh cannot run on win32' : false);

const FENCE = '\x60\x60\x60';
const FENCE_RE = new RegExp('^( *)' + FENCE + 'bash\\n([\\s\\S]*?)\\n\\1' + FENCE + '$', 'gm');
// The one bash fence (at any indent) inside the section opened by heading that holds anchor, dedented.
function fence(text, heading, anchor, what) {
  const start = text.indexOf(heading);
  const next = start === -1 ? -1 : text.indexOf('\n## ', start + heading.length);
  const section = start === -1 ? '' : text.slice(start, next === -1 ? text.length : next);
  const blocks = [...section.matchAll(FENCE_RE)].filter((m) => m[2].includes(anchor));
  assert.equal(blocks.length, 1, what + ': extraction pattern is out of sync with the doc');
  const indent = blocks[0][1];
  return blocks[0][2].split('\n').map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l)).join('\n');
}

const SNIPPETS = {
  body: fence(REFINE, '\n## Step 3.5: Body-shape re-verification (before granting)\n', 'gh-read.js" issue "$ISSUE" --raw body', 'refine-mode Step 3.5 body read'),
  priority: fence(REFINE, '\n## Step 5: Apply\n', 'CURRENT_PRIORITY=$(node', 'refine-mode Step 5 priority read'),
  grant: fence(REFINE, '\n## Step 5: Apply\n', 'LABELS=$(node', 'refine-mode Step 5 grant read'),
  headless: fence(HEADLESS, '\n## Step 4: Apply\n', 'LABELS=$(node', 'refine-headless Step 4 grant read'),
  effort: fence(EFFORT, '# Deriving ', 'LABELS_JSON=$(node', 'review-effort-derivation label read').split('{n}').join('7'),
};
const GUARD = '[ "$RC" -eq 4 ] && exit 4; ';

const FAKE_GH_READ = [
  "const fs = require('fs');",
  "fs.appendFileSync(process.env.FAKE_GH_READ_LOG, process.argv.slice(2).join(' ') + '\\n');",
  "process.stdout.write(process.env.FAKE_GH_READ_OUT || '');",
  'process.exitCode = Number(process.env.FAKE_GH_READ_EXIT || 0);',
].join('\n') + '\n';

// Runs a snippet against a fake gh-read.js answering exit/out; -> { status, stdout, stderr, reads, gh, session }.
function run(snippet, { exit, out = '', env = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-read-snippet-'));
  try {
    const root = path.join(dir, 'plugin');
    fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
    fs.symlinkSync(path.join(PLUGIN_BIN, 'lib'), path.join(root, 'bin', 'lib'));
    fs.symlinkSync(path.join(PLUGIN_BIN, 'session-tmp-resolve.js'), path.join(root, 'bin', 'session-tmp-resolve.js'));
    fs.writeFileSync(path.join(root, 'bin', 'gh-read.js'), FAKE_GH_READ);
    const fakeBin = path.join(dir, 'fake-bin');
    fs.mkdirSync(fakeBin);
    fs.writeFileSync(path.join(fakeBin, 'gh'), '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$FAKE_GH_LOG"\n', { mode: 0o755 });
    const tmp = path.join(dir, 'tmp');
    fs.mkdirSync(path.join(tmp, 'ct-session-snippet'), { recursive: true });
    const logs = { reads: path.join(dir, 'reads.log'), gh: path.join(dir, 'gh.log') };
    for (const f of Object.values(logs)) fs.writeFileSync(f, '');
    const r = spawnSync('bash', ['-c', snippet], {
      encoding: 'utf8', windowsHide: true,
      env: {
        ...process.env, ...env, PATH: fakeBin + path.delimiter + process.env.PATH,
        CLAUDE_PLUGIN_ROOT: root.split(path.sep).join('/'), CLAUDE_CODE_SESSION_ID: 'snippet', TMPDIR: tmp,
        FAKE_GH_READ_LOG: logs.reads, FAKE_GH_READ_OUT: out, FAKE_GH_READ_EXIT: String(exit), FAKE_GH_LOG: logs.gh,
      },
    });
    const lines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    const sessionDir = path.join(tmp, 'ct-session-snippet');
    const session = Object.fromEntries(fs.readdirSync(sessionDir).map((f) => [f, fs.readFileSync(path.join(sessionDir, f), 'utf8')]));
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, reads: lines(logs.reads), gh: lines(logs.gh), session };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const unguard = (snippet) => {
  const mutated = snippet.split(GUARD).join('');
  assert.notEqual(mutated, snippet, 'the frozen mutation must apply');
  return mutated;
};

test('refine-mode Step 3.5 body read: exit 0 writes the body, 1 leaves no body and exits 1, 4 exits 4', { skip: SKIP }, () => {
  const env = { ISSUE: '7' };
  const ok = run(SNIPPETS.body, { exit: 0, out: '## Current State\n\nx\n', env });
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(ok.reads, ['issue 7 --raw body']);
  assert.equal(ok.session['backlog-refine-body-7.md'], '## Current State\n\nx\n');
  const failed = run(SNIPPETS.body, { exit: 1, env });
  assert.equal(failed.status, 1);
  assert.ok(!('backlog-refine-body-7.md' in failed.session), 'a failed read leaves no empty body for the spec-shape check');
  assert.match(failed.stderr, /#7: body unreadable/);
  assert.equal(run(SNIPPETS.body, { exit: 4, env }).status, 4);
});

test('refine-mode Step 5 priority read: exit 0 swaps the tier, 1 and 4 exit with no write', { skip: SKIP }, () => {
  const env = { ISSUE: '7', TIER: 'high' };
  const swap = run(SNIPPETS.priority, { exit: 0, out: 'ready\npriority:low\n', env });
  assert.equal(swap.status, 0, swap.stderr);
  assert.deepEqual(swap.reads, ['issue 7 --raw labels']);
  assert.deepEqual(swap.gh, ['issue edit 7 --remove-label priority:low --add-label priority:high']);
  assert.deepEqual(run(SNIPPETS.priority, { exit: 0, out: 'ready\n', env }).gh, ['issue edit 7 --add-label priority:high']);
  // A failed read writes nothing: a tier added beside an unread one could leave two priority:* labels.
  const failed = run(SNIPPETS.priority, { exit: 1, out: 'priority:low\n', env });
  assert.deepEqual([failed.status, failed.gh], [1, []]);
  assert.match(failed.stderr, /#7: labels unreadable/);
  const refused = run(SNIPPETS.priority, { exit: 4, out: 'priority:low\n', env });
  assert.deepEqual([refused.status, refused.gh], [4, []]);
});

test('refine-mode Step 5 grant read: a fresh read, bot:blocked re-authorizes, 1 and 4 exit with no write', { skip: SKIP }, () => {
  const env = { ISSUE: '7', RISK_TIER: 'low', SIZE_TIER: 'low' };
  const blocked = run(SNIPPETS.grant, { exit: 0, out: 'ready\nbot:blocked\n', env });
  assert.equal(blocked.status, 0, blocked.stderr);
  assert.deepEqual(blocked.reads, ['issue 7 --raw labels --fresh']);
  assert.equal(blocked.gh[0], 'issue edit 7 --remove-label bot:blocked --add-label auto:build');
  assert.equal(run(SNIPPETS.grant, { exit: 0, out: 'ready\n', env }).gh[0], 'issue edit 7 --add-label auto:build');
  const failed = run(SNIPPETS.grant, { exit: 1, out: 'bot:blocked\n', env });
  assert.deepEqual([failed.status, failed.gh], [1, []], 'a failed read grants nothing');
  assert.match(failed.stderr, /#7: labels unreadable/);
  const refused = run(SNIPPETS.grant, { exit: 4, out: 'bot:blocked\n', env });
  assert.deepEqual([refused.status, refused.gh], [4, []]);
});

test('refine-headless Step 4 grant read: a fresh read, bot:blocked never gets merge-pending, 1 and 4 exit with no write', { skip: SKIP }, () => {
  const env = { ISSUE: '7', AUTO_MERGE: 'true' };
  const blocked = run(SNIPPETS.headless, { exit: 0, out: 'ready\nbot:blocked\n', env });
  assert.equal(blocked.status, 0, blocked.stderr);
  assert.deepEqual(blocked.reads, ['issue 7 --raw labels --fresh']);
  assert.deepEqual(blocked.gh, ['issue edit 7 --remove-label bot:blocked --add-label auto:build']);
  assert.deepEqual(run(SNIPPETS.headless, { exit: 0, out: 'ready\n', env }).gh, ['issue edit 7 --add-label auto:build', 'issue edit 7 --add-label auto:merge-pending']);
  // A failed read fails closed: no grant, so a bot:blocked record never regains merge trust on an unread premise.
  const failed = run(SNIPPETS.headless, { exit: 1, out: 'bot:blocked\n', env });
  assert.deepEqual([failed.status, failed.gh], [1, []], 'a failed read grants nothing');
  assert.match(failed.stderr, /#7: labels unreadable/);
  const refused = run(SNIPPETS.headless, { exit: 4, out: 'bot:blocked\n', env });
  assert.deepEqual([refused.status, refused.gh], [4, []]);
});

test('review-effort label read: exit 0 yields {risk,size}, 1 fails the read (fall through to step 3), 4 exits 4', { skip: SKIP }, () => {
  const ok = run(SNIPPETS.effort, { exit: 0, out: JSON.stringify({ labels: [{ name: 'risk:high' }, { name: 'size:low' }] }) + '\n' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(ok.reads, ['issue 7 --json labels --fresh']);
  assert.deepEqual(JSON.parse(ok.stdout), { risk: 'high', size: 'low' });
  const failed = run(SNIPPETS.effort, { exit: 1 });
  assert.ok(failed.status !== 0 && failed.status !== 4, 'a failed read is a failed step, status ' + failed.status);
  assert.equal(failed.stdout, '');
  const refused = run(SNIPPETS.effort, { exit: 4 });
  assert.deepEqual([refused.status, refused.stdout], [4, '']);
});

test('control: the old empty-variable exit-1 fallback writes labels on a failed read', { skip: SKIP }, () => {
  const env = { ISSUE: '7', TIER: 'high', AUTO_MERGE: 'true', RISK_TIER: 'low', SIZE_TIER: 'low' };
  const FAIL_CLOSED = 'echo "#$ISSUE: labels unreadable" >&2; exit 1; }';
  for (const [name, variable] of [['priority', 'CURRENT_PRIORITY'], ['grant', 'LABELS'], ['headless', 'LABELS']]) {
    const old = SNIPPETS[name].replace(FAIL_CLOSED, variable + '=; }');
    assert.notEqual(old, SNIPPETS[name], name + ': the frozen mutation must apply');
    const r = run(old, { exit: 1, out: 'bot:blocked\n', env });
    assert.notDeepEqual(r.gh, [], name + ': the old fallback writes on a failed read, so the fail-closed test proves something');
  }
});

test('control: each fence with its exit-4 branch removed no longer exits 4 on a refused read', { skip: SKIP }, () => {
  const env = { ISSUE: '7', TIER: 'high', AUTO_MERGE: 'true', RISK_TIER: 'low', SIZE_TIER: 'low' };
  for (const [name, snippet] of Object.entries(SNIPPETS)) {
    const r = run(unguard(snippet), { exit: 4, env });
    assert.notEqual(r.status, 4, name + ': the unguarded fence still exits 4, so its test proves nothing');
  }
});
