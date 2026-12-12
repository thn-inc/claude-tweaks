#!/usr/bin/env node
'use strict';
// tools/engine-replay-set.js: builds the replay set's medium items (#7007) into a folder outside this checkout. The rule, the
// four checks and the folder writes are tools/engine-replay-score/build-set.js's; this file parses the arguments, keeps the
// set outside the checkout, refuses a set built by another rule, supplies the real gh and git runners and scrubs what it prints.
//
//   node tools/engine-replay-set.js <the replay set> [--before YYYY-MM-DD] [--count N]
//
// Exit codes: 0 count items are in the set; 1 fewer qualify, a read fails, a folder cannot be written or the set holds a
// folder the rule no longer chooses; 2 usage, a replay
// set inside this checkout, or a set built by another rule (nothing written). Seam: run(argv, deps).

const { execFileSync } = require('node:child_process');
const nodeFs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildSet, renderList } = require('./engine-replay-score/build-set');
const { scrubOf } = require('./engine-replay-score/score-item');
const { ghOptions } = require('../plugin/bin/lib/repo-resolve');
const { GH_TIMEOUT_MS } = require('../plugin/bin/lib/shared-primitives');

const USAGE = 'usage: node tools/engine-replay-set.js <the replay set> [--before YYYY-MM-DD] [--count N]\n';
const ROOT = path.resolve(__dirname, '..');

// The checkout, read once on first use (not at module load) and reused.
let memoRoot = null;
function gitRoot() {
  if (memoRoot !== null) return memoRoot;
  try { memoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: __dirname, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (_) { memoRoot = ROOT; }
  return memoRoot;
}

// A failed git read keeps execFileSync's error and its .status: gitItem reads exit 1 of rev-parse as "no parent".
const gitIn = (cwd) => (args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
const realDeps = {
  gh: (args) => execFileSync('gh', args, ghOptions(args, { encoding: 'utf8', windowsHide: true, timeout: GH_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })),
  git: (args) => gitIn(realDeps.root)(args),
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  now: () => new Date(),
  cwd: () => process.cwd(),
  homeDir: os.homedir(),
};

function parseArgs(argv) {
  const opts = { setPath: null, before: '2026-12-11', count: 12 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--before' || a === '--count') {
      const v = argv[++i];
      if (a === '--before') {
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
        const t = new Date(`${v}T00:00:00Z`);
        // A month or day out of range (2026-13-01) is an invalid Date, whose toISOString would throw.
        if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== v) return null;
        opts.before = v;
      } else {
        if (typeof v !== 'string' || !/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(Number(v))) return null;
        opts.count = Number(v);
      }
    } else if (a.startsWith('--') || opts.setPath !== null) return null;
    else opts.setPath = a;
  }
  return opts.setPath === null || opts.setPath === '' ? null : opts;
}

// The real path of p, or of its nearest existing parent joined with the rest.
function realOrNearest(fs, p) {
  const rest = [];
  let cur = p;
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest.reverse()); } catch (err) {
      const up = path.dirname(cur);
      if (up === cur) return p;
      rest.push(path.basename(cur));
      cur = up;
    }
  }
}

function run(argv, deps = realDeps) {
  const d = { ...realDeps, ...deps, root: deps.root !== undefined ? deps.root : realDeps.root };
  const fs = d.fs || nodeFs;
  const stdout = d.stdout;
  const stderr = d.stderr;
  const opts = parseArgs(argv);
  if (!opts) { stderr(USAGE); return 2; }
  const setDir = path.resolve(d.cwd(), opts.setPath);
  const scrub = scrubOf({ replayDir: setDir, home: d.homeDir, root: d.root });
  const fail = (code, text) => { stderr(`${scrub(text)}\n`); return code; };

  const git = deps.git || gitIn(d.root);
  // Any checkout of this repository: this root, and the parent of the common git dir (the main checkout, from a linked worktree).
  const roots = [d.root];
  try {
    const common = String(git(['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
    if (common) roots.push(path.dirname(common));
  } catch (_) { /* no common dir to read: the run's own root is the only checkout known */ }
  const realSet = realOrNearest(fs, setDir);
  for (const r of roots) {
    const rel = path.relative(realOrNearest(fs, r), realSet);
    if (rel === '' || !(rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel))) return fail(2, 'the replay set must be outside this checkout');
  }

  const ruleFile = path.join(setDir, 'rule.json');
  let existing = null;
  try { existing = fs.readFileSync(ruleFile, 'utf8'); } catch (err) {
    if (!err || err.code !== 'ENOENT') return fail(1, `rule.json could not be read: ${err && err.message ? err.message : err}`);
  }
  if (existing !== null) {
    let rule = null;
    try { rule = JSON.parse(existing); } catch (_) { return fail(1, 'rule.json is not valid JSON'); }
    if (!rule || rule.before !== opts.before || rule.count !== opts.count) {
      return fail(2, `this set was built by another rule (${rule && rule.before}, ${rule && rule.count}): a rule change means a fresh replay set`);
    }
  }

  try { fs.mkdirSync(setDir, { recursive: true }); } catch (err) { return fail(1, `the replay set folder could not be created: ${err && err.message ? err.message : err}`); }
  let result;
  try {
    result = buildSet({ setDir, before: opts.before, count: opts.count, gh: d.gh, git, root: d.root, now: d.now, fs });
  } catch (err) { return fail(1, err && err.message ? err.message : String(err)); }
  stdout(scrub(renderList({ before: opts.before, count: opts.count, chosen: result.chosen, leftOut: result.leftOut })));
  if (result.error) stderr(`${scrub(result.error)}\n`);
  return result.code;
}

// Not enumerable: the checkout is read (one git spawn) only when a run has no root of its own.
Object.defineProperty(realDeps, 'root', { get: gitRoot, enumerable: false });

module.exports = { run, realDeps };

if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);
