'use strict';
// lib/test-cost/preload.js — the per-process logger behind the test-cost process-start counter (#6628).
//
// A `--require` preload carried by NODE_OPTIONS into every node process of a counted run. Inert unless
// CT_COST_DIR is set. On exit each process appends one line to {CT_COST_DIR}/nodes.jsonl:
//   {"pid":int,"ppid":int,"cpuMs":int,"file":string|null,"own":bool,"gitDir":string|null}
// `file` is the declared test file the process belongs to (its own script, or the inherited
// CT_COST_FILE marker), else null; `own` is true only when `file` came from the process's own script;
// `gitDir` is the name of its git-files folder (pid plus a random suffix: pids wrap), else null.
//
// Loads no module beyond fs and path, plus node:worker_threads for its `isMainThread` flag only — the
// one exception (a core module with no I/O): without it a worker thread's exit would write a second
// line for the same pid. It does no work before exit except one decision per process and, for a file
// process only, one non-recursive fs.mkdirSync of its own git folder (a late
// descendant of a finished run finds the run folder gone and creates nothing). Never throws into the host: the whole body is
// inside try/catch, and the exit handler has its own. Counts are a floor — a child started with a
// replaced env drops the preload.
//
// The root is the first node process of the run (CT_COST_SEEN unset): it writes its own line with
// file null, sets CT_COST_SEEN=1 for its children, and is never a file process. The `node --test`
// runner (execArgv includes exactly `--test`) is never a file process either.

// The cheap guards, in order; only 'candidate' needs argv[1] resolved and files.json read.
const classify = ({ execArgv, env }) => {
  if (!env.CT_COST_SEEN) return 'root';
  if (env.CT_COST_FILE) return 'marked';
  if (execArgv.includes('--test')) return 'runner';
  return 'candidate';
};

const decide = ({ argv1, execArgv, env, files }) => {
  const kind = classify({ execArgv, env });
  const isRoot = kind === 'root';
  if (kind === 'marked') return { file: env.CT_COST_FILE, own: false, isRoot };
  if (kind === 'candidate' && argv1 && files.has(argv1)) return { file: argv1, own: true, isRoot };
  return { file: null, own: false, isRoot };
};

try {
  const dir = process.env.CT_COST_DIR;
  if (dir && require('node:worker_threads').isMainThread) {
    const fs = require('fs');
    const path = require('path');

    const env = process.env;
    const couldBeFile = classify({ execArgv: process.execArgv, env }) === 'candidate';
    let argv1 = null;
    let files = new Set();
    if (couldBeFile && process.argv[1] && env.CT_COST_FILES) {
      try {
        // the one realpathSync: a test file reached through a symlinked directory must still match
        argv1 = fs.realpathSync(path.resolve(process.argv[1]));
        files = new Set(JSON.parse(fs.readFileSync(env.CT_COST_FILES, 'utf8')));
      } catch (_) {
        argv1 = null;
      }
    }
    const verdict = decide({ argv1, execArgv: process.execArgv, env, files });

    let gitName = null;
    if (verdict.isRoot) env.CT_COST_SEEN = '1';
    if (verdict.own) {
      env.CT_COST_FILE = verdict.file;
      if (env.CT_COST_GIT === '1') {
        const name = `${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
        const gitDir = path.join(dir, 'git-files', name);
        try {
          fs.mkdirSync(gitDir);
          gitName = name;
          env.GIT_TRACE2_EVENT = gitDir;
        } catch (_) {
          // no git folder: git starts of this file go uncounted
        }
      }
    }

    process.on('exit', () => {
      try {
        const u = process.cpuUsage();
        fs.appendFileSync(path.join(dir, 'nodes.jsonl'), JSON.stringify({
          pid: process.pid,
          ppid: process.ppid,
          cpuMs: Math.round((u.user + u.system) / 1000),
          file: verdict.file,
          own: verdict.own,
          gitDir: gitName,
        }) + '\n');
      } catch (_) {
        // never break the counted process
      }
    });
  }
} catch (_) {
  // never break the counted process
}

module.exports = { decide };
