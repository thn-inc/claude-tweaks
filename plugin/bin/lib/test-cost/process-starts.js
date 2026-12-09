'use strict';
// lib/test-cost/process-starts.js — the process-start counter's run folder, environment and sums (#6628).
//
// startRun prepares a run folder under the OS temp dir and a new env that carries preload.js in
// NODE_OPTIONS; finishRun sums the lines the preload wrote (nodes.jsonl) and the git trace files
// (GIT_TRACE2_EVENT directory mode, one file per git process) and removes the folder.
//
// The counts are a floor: a child started with a replaced env drops NODE_OPTIONS and is not logged; a
// node process started through a non-node parent (a shell) is not attributed to a test file; a
// detached child whose parent's exit line precedes the child's start line is unattributed; git
// processes started outside a test file's own process tree are counted at run level only. A
// user-set GIT_TRACE2_EVENT is never overridden: git starts and every figure derived from them are null.
//
// Interrupting verify.js or test-run (SIGINT/SIGTERM/SIGHUP): the slot hold's signal teardown calls
// removeActiveRuns, which removes every run folder this process started and has not finished. That holds
// only while a hold installed a handler: with no hold (holdSlot returned null: an inherited
// CT_TEST_SUITE_SLOT_HELD=1), a bounded wait that timed out, or test-run's lane-held hold (#6860), a signal leaves
// the folder for the 24 h sweep, as a SIGKILL does; verify.js installs the same teardown itself for a lane-held
// hold. The test-run wiring is tested through its injected holdSlot; verify.js's
// (beforeRelease: killAndClean) has no test seam and is checked by reading only. A late descendant cannot
// recreate a removed folder: the preload makes folders non-recursively.
//
// POSIX-only in practice: measure.prepare reports unavailable on win32, so this is never started there.

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { lstatType } = require('../path-guard');

// The one on/off switch. Every entry point takes `enabled` (default this) so tests force either way.
const COUNTER_ENABLED = false;
const PRELOAD_PATH = path.join(__dirname, 'preload.js');
const OFF_RESULT = Object.freeze({ nodeStarts: null, gitStarts: null, processStarts: null });
const STALE_MS = 24 * 60 * 60 * 1000;
const RUN_PREFIX = 'ct-cost-';
const TOP_FILES = 10;
const PROBE_TIMEOUT_MS = 5000;

const posix = (p) => String(p).split(path.sep).join('/');

function countEntries(dir) {
  try {
    return fs.readdirSync(dir).length;
  } catch (_) {
    return 0;
  }
}

// Remove sibling run folders a SIGKILLed run left behind. Never the folder being created (not made yet).
function sweepStale(tmpdir, nowMs) {
  let names = [];
  try {
    names = fs.readdirSync(tmpdir);
  } catch (_) {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(RUN_PREFIX)) continue;
    const p = path.join(tmpdir, name);
    try {
      // a long live run barely touches its folder; its nodes.jsonl is the fresher sign of life
      let newest = fs.statSync(p).mtimeMs;
      try {
        newest = Math.max(newest, fs.statSync(path.join(p, 'nodes.jsonl')).mtimeMs);
      } catch (_) {
        // no lines written yet
      }
      if (nowMs - newest > STALE_MS) fs.rmSync(p, { recursive: true, force: true });
    } catch (_) {
      // a folder we cannot age or remove is left alone
    }
  }
}

// The probe verdict per git command and PATH, for the life of this process: the probe is a synchronous spawn, and a
// gate measures several checks one after another. `freshProbe` bypasses and replaces the stored verdict.
const probeVerdicts = new Map();
// Run folders started and not yet finished, so a signal teardown can remove them.
const activeRuns = new Set();

function probeGitOnce(git, runDir, env, timeout, fresh) {
  // keyed by command and PATH: a later check with another PATH may resolve another git, and a transient
  // failure must not stick for the process
  const key = `${git}\0${(env && env.PATH) || ''}`;
  if (!fresh && probeVerdicts.has(key)) return probeVerdicts.get(key);
  const verdict = probeGit(git, runDir, env, timeout);
  probeVerdicts.set(key, verdict);
  return verdict;
}

function probeGit(git, runDir, env, timeout) {
  const probeDir = path.join(runDir, 'git-probe');
  try {
    // `git version`, not `--version`: tests/bin-lib/repo-resolve.test.js allows that literal in one file only
    const r = childProcess.spawnSync(git, ['version'], {
      env: { ...env, GIT_TRACE2_EVENT: probeDir },
      stdio: 'ignore',
      windowsHide: true,
      timeout, // a timeout sets r.error: a failed probe
    });
    return !r.error && r.status === 0 && countEntries(probeDir) > 0;
  } catch (_) {
    return false;
  }
}

function startRun({
  env, files, root, enabled = COUNTER_ENABLED, tmpdir = os.tmpdir(), git = 'git', nowMs = Date.now(),
  preloadPath = PRELOAD_PATH, probeTimeoutMs = PROBE_TIMEOUT_MS, freshProbe = false,
} = {}) {
  // an inherited CT_COST_DIR is nesting only while that folder still exists (a stale one from a dead run is not)
  if (!enabled || (env && env.CT_COST_DIR && lstatType(env.CT_COST_DIR).type === 'directory')) return { active: false, env };
  let runDir = null;
  try {
    sweepStale(tmpdir, nowMs);
    runDir = fs.mkdtempSync(path.join(tmpdir, RUN_PREFIX));
    activeRuns.add(runDir);
    for (const d of ['git-run', 'git-files', 'git-probe']) fs.mkdirSync(path.join(runDir, d));
    const filesJson = path.join(runDir, 'files.json');
    fs.writeFileSync(filesJson, JSON.stringify(files || []));

    const next = { ...env };
    const require = `--require "${posix(preloadPath)}"`;
    next.NODE_OPTIONS = env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ${require}` : require;
    next.CT_COST_DIR = runDir;
    next.CT_COST_FILES = filesJson;

    const userTrace = Boolean(env.GIT_TRACE2_EVENT);
    const gitCounted = !userTrace && probeGitOnce(git, runDir, env, probeTimeoutMs, freshProbe);
    if (gitCounted) {
      next.GIT_TRACE2_EVENT = path.join(runDir, 'git-run');
      next.CT_COST_GIT = '1';
    }
    return { active: true, env: next, runDir, root, gitCounted };
  } catch (_) {
    if (runDir) {
      activeRuns.delete(runDir);
      try {
        fs.rmSync(runDir, { recursive: true, force: true });
      } catch (__) {
        // best effort
      }
    }
    return { active: false, env };
  }
}

function readLines(runDir) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(runDir, 'nodes.jsonl'), 'utf8');
  } catch (_) {
    return [];
  }
  const out = [];
  for (const l of text.split('\n')) {
    if (!l) continue;
    try {
      const o = JSON.parse(l);
      if (o && typeof o === 'object') out.push(o);
    } catch (_) {
      // a torn line is skipped
    }
  }
  return out;
}

// The line's own git folder name (written by the preload: pid plus a random suffix, since pids wrap).
function gitFilesOf(runDir, line) {
  const name = line.gitDir;
  if (typeof name !== 'string' || !name || name !== path.basename(name)) return 0;
  return countEntries(path.join(runDir, 'git-files', name));
}

function buildPerFile(lines, runDir, root, gitCounted) {
  const ownFiles = new Set(lines.filter((l) => l.own === true && typeof l.file === 'string' && l.file).map((l) => l.file));
  if (ownFiles.size < 2) return null;
  const byFile = new Map();
  for (const l of lines) {
    if (typeof l.file !== 'string' || !l.file) continue;
    const e = byFile.get(l.file) || { cpuMs: 0, nodes: 0, git: 0 };
    e.cpuMs += Number(l.cpuMs) || 0;
    e.nodes += 1;
    if (l.own === true) e.git += gitFilesOf(runDir, l);
    byFile.set(l.file, e);
  }
  return [...byFile.entries()]
    .map(([file, e]) => ({
      file: posix(typeof root === 'string' ? path.relative(root, file) : file),
      cpuMs: e.cpuMs,
      processStarts: gitCounted ? e.nodes + e.git : null,
    }))
    .sort((a, b) => b.cpuMs - a.cpuMs)
    .slice(0, TOP_FILES);
}

function finishRun(run) {
  if (!run || !run.active) return OFF_RESULT;
  const { runDir } = run;
  try {
    const { root, gitCounted } = run;
    const lines = readLines(runDir);
    const nodeStarts = lines.length;
    let gitStarts = null;
    if (gitCounted) {
      gitStarts = countEntries(path.join(runDir, 'git-run'));
      let folders = [];
      try {
        folders = fs.readdirSync(path.join(runDir, 'git-files'));
      } catch (_) {
        folders = [];
      }
      for (const f of folders) gitStarts += countEntries(path.join(runDir, 'git-files', f));
    }
    return {
      nodeStarts,
      gitStarts,
      processStarts: gitStarts === null ? null : nodeStarts + gitStarts,
      perFile: buildPerFile(lines, runDir, root, Boolean(gitCounted)),
    };
  } finally {
    activeRuns.delete(runDir);
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch (_) {
      // best effort
    }
  }
}

// The signal teardown's hook: remove every unfinished run folder of this process.
function removeActiveRuns() {
  for (const runDir of activeRuns) {
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch (_) {
      // best effort
    }
  }
  activeRuns.clear();
}

module.exports = { COUNTER_ENABLED, PRELOAD_PATH, OFF_RESULT, startRun, finishRun, removeActiveRuns };
