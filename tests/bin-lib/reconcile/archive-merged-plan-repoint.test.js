'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { archiveRunDir } = require('../../../plugin/bin/lib/reconcile/archive-merged');
const { initRepo } = require('../../helpers/git-fixtures');

// #4330: archiving a run repoints every plan doc's `**Spec:**` header that cites
// the run's live path, in the archive commit itself.

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function commitFile(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  git(root, 'add', rel);
  git(root, 'commit', '-m', `add ${rel}`);
}

function makeRun(runId) {
  const root = scratchDir('archive-plan-repoint-');
  initRepo(root, { branch: 'main', name: 't', email: 't@t' });
  commitFile(root, 'a.txt', 'a\n');
  commitFile(root, `.claude-tweaks/pipelines/${runId}/work/9-spec.md`, '# spec\n');
  const runDir = path.join(root, '.claude-tweaks', 'pipelines', runId);
  fs.writeFileSync(path.join(runDir, 'run-state.json'), JSON.stringify({ status: 'active' }));
  return { root, runDir };
}

test('archiveRunDir repoints plan Spec headers citing the run, in the archive commit', () => {
  const runId = '2026-12-12T100000-spec-9';
  const { root, runDir } = makeRun(runId);
  const live = `.claude-tweaks/pipelines/${runId}/work/9-spec.md`;
  const archived = `.claude-tweaks/pipelines/archive/${runId}/work/9-spec.md`;
  commitFile(root, 'docs/superpowers/plans/p1.md', `# Plan\n\n**Spec:** \`${live}\` (record #9)\n\nProse keeps \`${live}\` as an example.\n`);
  commitFile(root, 'docs/superpowers/plans/other.md', '**Spec:** `.claude-tweaks/pipelines/2026-01-01T000000-spec-1/work/1-spec.md`\n');

  const result = archiveRunDir(root, runDir);
  assert.equal(result.ok, true);

  const plan = fs.readFileSync(path.join(root, 'docs/superpowers/plans/p1.md'), 'utf8');
  assert.match(plan, new RegExp(`\\*\\*Spec:\\*\\* \`${archived.replace(/[.]/g, '\\.')}\``));
  assert.ok(fs.existsSync(path.join(root, archived)), 'the archive path resolves');
  assert.equal(plan.split('\n')[4], `Prose keeps \`${live}\` as an example.`, 'non-header lines are left alone');
  assert.match(fs.readFileSync(path.join(root, 'docs/superpowers/plans/other.md'), 'utf8'), /pipelines\/2026-01-01T000000-spec-1\//);

  assert.equal(git(root, 'status', '--porcelain', '--', 'docs').trim(), '', 'plan edit is committed');
  const changed = git(root, 'show', '--name-only', '--format=', 'HEAD');
  assert.ok(changed.includes('docs/superpowers/plans/p1.md'));
  assert.ok(!changed.includes('other.md'));
});

test('archiveRunDir does not touch a run id that merely shares a prefix', () => {
  const runId = '2026-12-12T100000-spec-9';
  const { root, runDir } = makeRun(runId);
  const sibling = `**Spec:** \`.claude-tweaks/pipelines/${runId}-b/work/9-spec.md\`\n`;
  commitFile(root, 'docs/superpowers/plans/p2.md', sibling);

  assert.equal(archiveRunDir(root, runDir).ok, true);
  assert.equal(fs.readFileSync(path.join(root, 'docs/superpowers/plans/p2.md'), 'utf8'), sibling);
});
