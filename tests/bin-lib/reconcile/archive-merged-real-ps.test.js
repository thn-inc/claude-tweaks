'use strict';
// #6489: the archive-merged case that reads this process's start time through the real `ps` — the engine's
// test sandbox refuses to start the setuid-root /bin/ps, so tests/sandbox-refused-suites.txt leaves this file
// out of the card's tests.affected. CI runs it. The body moved unchanged from archive-merged-live-skip.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { writeIdentity } = require('../../helpers/git-fixtures');
const { archiveMerged } = require('../../../plugin/bin/lib/reconcile/archive-merged');
const { pidStartTime } = require('../../../plugin/bin/lib/run-liveness/process-probe');

const DAY = 24 * 60 * 60 * 1000;

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// A main checkout on `main` with one merged feature branch; `work-backend:
// local-files` keeps the merged path's GitHub record check out of the picture.
function repo() {
  const root = fs.realpathSync(scratchDir('ct-live-skip-'));
  git(root, 'init', '-q', '-b', 'main');
  writeIdentity(root, { name: 't', email: 't@example.com' });
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# P\n\nwork-backend: local-files\n');
  fs.writeFileSync(path.join(root, '.gitignore'), '.claude-tweaks/\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'init');
  git(root, 'checkout', '-q', '-b', 'feat');
  fs.writeFileSync(path.join(root, 'f.txt'), 'x');
  git(root, 'add', 'f.txt');
  git(root, 'commit', '-q', '-m', 'feat');
  git(root, 'checkout', '-q', 'main');
  git(root, 'merge', '-q', '--no-ff', '-m', 'merge feat', 'feat');
  return { root, mergeSha: git(root, 'rev-parse', 'HEAD') };
}

function runDir(root, name, { state, config = true, ageMs = 0 } = {}) {
  const dir = path.join(root, '.claude-tweaks', 'pipelines', name);
  fs.mkdirSync(dir, { recursive: true });
  if (config) fs.writeFileSync(path.join(dir, 'config.yml'), 'mode: auto\n');
  if (state) fs.writeFileSync(path.join(dir, 'run-state.json'), JSON.stringify(state));
  if (ageMs) {
    const t = new Date(Date.now() - ageMs);
    fs.utimesSync(dir, t, t);
  }
  return dir;
}

// The #3845 shape: stamped `interrupted` by a nested session's SessionEnd while
// the owner process is still alive. Real probes — no runVerdict injection.
test('a falsely interrupted run with a live owner pid is live and left by abandoned-interrupted', () => {
  const { root } = repo();
  const startedAt = pidStartTime(process.pid);
  assert.ok(typeof startedAt === 'string' && startedAt, 'ps must report this process start time');
  const old = new Date(Date.now() - 4 * DAY).toISOString();
  const dir = runDir(root, '2026-10-01T000000-record-88', {
    state: {
      status: 'interrupted', lastEvent: 'session-end', sessionId: 'S1',
      owner: { sessionId: 'S1', host: os.hostname(), pid: process.pid, pidSource: 'env', pidStartedAt: startedAt, heartbeatAt: old },
    },
  });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ ts: old, type: 'session-end', sessionId: 'S1' })}\n`);
  const r = archiveMerged({ cwd: root, dryRun: true, sessionId: null });
  assert.ok(!r.archived.includes(dir), JSON.stringify(r));
  assert.equal(r.skipped.find((s) => s.runDir === dir).reason, 'live');
});
