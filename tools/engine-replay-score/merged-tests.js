'use strict';
// The merged change's own test files, laid over the route's final tree and run, for the line to print. It never changes
// the pass: `mergedTests` is a measurement beside it. Runs after every worker has ended and reads the merged diff from the
// replay set; it fetches nothing into the clone. The harness's own git (clean environment, hooks off), its first-line
// reader and its commit identity come from harness-git.js, the one copy score-item.js uses too.
const fs = require('fs');
const path = require('path');
const { unquote, prefixed, gitLinePaths } = require('./replay-set');
const testStep = require('../../plugin/bin/lib/engine/test-step');
const workspace = require('../../plugin/bin/lib/engine/workspace');
const { git, firstLine, ID_ENV } = require('./harness-git');

const isTestPath = (p) => typeof p === 'string' && p.startsWith('tests/') && p.endsWith('.test.js');
const SAFE = /^[A-Za-z0-9._/-]+$/;
const shell = (p) => (SAFE.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`);
// The text is scrubbed first, then cut: a root the cut reached would be left as a piece the scrubber cannot match.
const cut = (text, scrub) => scrub(String(text).split('\n')[0]).slice(0, 200);

// The path a ---/+++ line names (C-quoted when it holds odd bytes), its a/ or b/ dropped; null for /dev/null.
const named = (p) => prefixed(unquote(p.replace(/\t.*$/, '')));

// A test path that could leave the work tree or is not written plainly: absolute, a "." or ".." segment, or not normalized.
const unsafePath = (p) => path.posix.isAbsolute(p) || p.split('/').some((s) => s === '.' || s === '..') || path.posix.normalize(p) !== p;

// The test files a merged diff writes and removes. A rename to a test path writes the new path; a delete, or a rename away
// from a test path, removes the old one. `binary`: a test file's change is binary, which the harness cannot lay over.
function mergedTestPaths(diff) {
  const write = new Set();
  const remove = new Set();
  let binary = false;
  let block = null;
  const close = () => {
    if (!block) return;
    const { from, to, gone, bin } = block;
    const touched = [from, to].filter(isTestPath);
    if (touched.length === 0) { block = null; return; }
    if (bin) binary = true;
    if (gone) { if (isTestPath(from)) remove.add(from); } else {
      if (isTestPath(to)) write.add(to);
      if (isTestPath(from) && from !== to) remove.add(from);
    }
    block = null;
  };
  for (const line of String(diff ?? '').split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      close();
      const [from = null, to = null] = gitLinePaths(line.slice('diff --git '.length)); // replay-set.js reads the header; rename lines correct it
      block = { from, to, gone: false, bin: false, hunks: false };
      continue;
    }
    if (!block) continue;
    if (line.startsWith('@@')) { block.hunks = true; continue; }
    if (block.hunks) continue;
    let m;
    if ((m = /^rename from (.+)$/.exec(line))) block.from = unquote(m[1]);
    else if ((m = /^rename to (.+)$/.exec(line))) block.to = unquote(m[1]);
    else if (/^deleted file mode /.test(line)) block.gone = true;
    else if (/^(Binary files |GIT binary patch)/.test(line)) block.bin = true;
    else if ((m = /^--- (.+)$/.exec(line))) { const p = named(m[1]); if (p) block.from = p; }
    else if ((m = /^\+\+\+ (.+)$/.exec(line))) { const p = named(m[1]); if (p) block.to = p; else block.gone = true; }
  }
  close();
  return { write: [...write].sort(), remove: [...remove].sort(), binary };
}

// -> 'passed' | 'failed' | 'not laid over: {first line of why}'. Never throws.
async function layOver({ item, workDir, itemDir, github, base, commit, tree, proc, projectCard, signal, deps = {}, scrub = (t) => String(t) }) {
  try {
    const { write, remove, binary } = mergedTestPaths(item.diff);
    if (binary) return 'not laid over: a binary test file';
    if (write.length === 0 && remove.length === 0) return 'not laid over: the merged change touches no test file';
    const bad = [...write, ...remove].find(unsafePath);
    if (bad !== undefined) return `not laid over: ${cut(`a test path is not a plain relative path: ${bad}`, scrub)}`;
    const diffFile = path.join(itemDir, 'merged.diff');
    fs.writeFileSync(diffFile, item.diff);
    const index = path.join(itemDir, 'merged.index');
    const out = path.join(itemDir, 'merged-files');
    fs.rmSync(index, { force: true });
    fs.rmSync(out, { recursive: true, force: true });
    const env = { GIT_INDEX_FILE: index };
    git(['-C', workDir, 'read-tree', '--end-of-options', base], env);
    // every path a patch of a wanted file names, so a rename's other side applies with it
    const include = [...new Set([...write, ...remove])].map((p) => `--include=${p}`);
    git(['-C', workDir, 'apply', '--cached', ...include, diffFile], env);
    if (write.length > 0) {
      fs.mkdirSync(out, { recursive: true });
      git(['-C', workDir, 'checkout-index', `--prefix=${out}/`, '--', ...write], env);
    }
    workspace.restoreTree({ github, workDir, tree });
    for (const p of remove) fs.rmSync(path.join(workDir, p), { force: true });
    for (const p of write) {
      fs.mkdirSync(path.dirname(path.join(workDir, p)), { recursive: true });
      fs.copyFileSync(path.join(out, p), path.join(workDir, p));
    }
    const laid = workspace.stageTree({ github, workDir });
    const made = git(['-C', workDir, '-c', 'commit.gpgsign=false', 'commit-tree', laid, '-p', commit, '-m', 'replay merged tests'], ID_ENV);
    git(['-C', workDir, 'update-ref', 'HEAD', made]);
    // A diff that only deletes test files appends no path: tests.affected still runs, on the tree without the deleted files.
    const command = [projectCard.tests.affected, ...write.map(shell)].join(' ');
    const tested = await testStep.runTest({
      ctx: { github, workDir, itemDir, outDir: itemDir, proc, projectCard }, tree: laid, command, signal,
      runTestCommand: deps.runTestCommand, runInstallCommand: deps.runInstallCommand, openPackages: deps.openPackages,
    });
    if (tested.setupFault) return `not laid over: ${cut(tested.detail || 'the test command could not run', scrub)}`;
    if (tested.outcome === 'interrupted') return `not laid over: ${cut(`the test command was stopped (${tested.reason})`, scrub)}`;
    return tested.outcome === 'passed' ? 'passed' : 'failed';
  } catch (err) {
    return `not laid over: ${cut(firstLine(err), scrub)}`;
  }
}

module.exports = { mergedTestPaths, layOver };
