#!/usr/bin/env node
'use strict';
// tools/engine-baseline.js: computes the v6 baseline once, the cost per merged size:low record of v6's session lane that
// the engine's report compares its own cost per merged item against (#6389). The counting rule and every calculation are
// plugin/bin/lib/engine/baseline.js's; this file supplies the real gh runner and the git seam, reads weights.json and
// writes baseline.json. It lives here, not under plugin/bin/lib/engine/, because only worker.js there may start a process.
//
//   node tools/engine-baseline.js [--archive <dir>] [--config-dir <dir>]... [--engine-dir <dir>] [--size low|medium]
//
// --archive defaults to the main checkout's .claude-tweaks/pipelines/archive (the parent of git's common dir, so a run
// from a linked worktree reads the real archive, never a shadow [IL-127]); --config-dir (repeatable) to $CLAUDE_CONFIG_DIR,
// else ~/.claude; --engine-dir to $CLAUDE_TWEAKS_ENGINE_DIR, else ~/.claude-tweaks/engine. baseline.json is written into
// the engine's folder on the machine and is never committed. --size low|medium (default low, the last one wins): medium
// counts size:medium records by the same rule and writes the committed projection (committedBaseline) to
// plugin/engine/baseline-medium.json under deps.root (default: the folder above tools/, the checkout holding this file).
// Exit codes: 0 written; 1 weights.json missing or invalid, the main checkout not found, the archive missing, no size:medium
// record qualifies, or the committed baseline fails validation; 2 usage, including a --size value other than low or medium.
// Seam: run(argv, deps).

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { computeBaseline, committedBaseline, validateCommittedBaseline } = require('../plugin/bin/lib/engine/baseline');
const { validateWeights } = require('../plugin/bin/lib/engine/shapes');
const { ghOptions } = require('../plugin/bin/lib/repo-resolve');
const { writeFileAtomic } = require('../plugin/bin/lib/atomic-write');
const { lstatType } = require('../plugin/bin/lib/path-guard');
const { GH_TIMEOUT_MS } = require('../plugin/bin/lib/shared-primitives');

function defaultRunner(args) {
  return execFileSync('gh', args, ghOptions(args, {
    encoding: 'utf8', windowsHide: true, timeout: GH_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'],
  }));
}

// Local only (rev-parse), so it owes no timeout.
function defaultGit(args, { cwd } = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

// The default writer for the committed medium file: makes its folder, then writes atomically.
function writeMedium(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, text);
}

const USAGE = 'usage: node tools/engine-baseline.js [--archive <dir>] [--config-dir <dir>]... [--engine-dir <dir>] [--size low|medium]\n';

const VALUE_FLAGS = new Set(['--archive', '--config-dir', '--engine-dir', '--size']);

function parseArgs(argv) {
  const opts = { archive: null, configDirs: [], engineDir: null, size: 'size:low' };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!VALUE_FLAGS.has(flag)) return { error: `unknown argument: ${flag}` };
    const value = argv[i + 1];
    if (typeof value !== 'string' || !value || value.startsWith('--')) return { error: `${flag} needs a value`, usage: flag === '--size' };
    i++;
    if (flag === '--archive') opts.archive = value;
    else if (flag === '--config-dir') opts.configDirs.push(value);
    else if (flag === '--engine-dir') opts.engineDir = value;
    else {
      if (value !== 'low' && value !== 'medium') return { error: `--size must be low or medium, not ${value}`, usage: true };
      opts.size = `size:${value}`;
    }
  }
  return { opts };
}

async function run(argv, deps = {}) {
  const env = deps.env || process.env;
  const homedir = deps.homedir || os.homedir();
  const stdout = deps.stdout || ((s) => process.stdout.write(s));
  const stderr = deps.stderr || ((s) => process.stderr.write(s));
  const git = deps.git || defaultGit;
  const fail = (code, text) => { stderr(`baseline: ${text}\n`); return code; };

  if (argv.includes('--help') || argv.includes('-h')) {
    stdout(USAGE);
    return 0;
  }
  const parsed = parseArgs(argv);
  if (parsed.error) {
    const code = fail(2, parsed.error);
    if (parsed.usage) stderr(USAGE);
    return code;
  }
  const { opts } = parsed;
  const engineDir = opts.engineDir || env.CLAUDE_TWEAKS_ENGINE_DIR || path.join(homedir, '.claude-tweaks', 'engine');
  const configDirs = opts.configDirs.length ? opts.configDirs : [env.CLAUDE_CONFIG_DIR || path.join(homedir, '.claude')];

  const weightsFile = path.join(engineDir, 'weights.json');
  // stat, not lstat: a weights.json symlinked to a regular file is read through the link.
  let weightsStat = null;
  try { weightsStat = fs.statSync(weightsFile); } catch { weightsStat = null; }
  if (!weightsStat) {
    return fail(1, `weights.json not found in ${engineDir}: the maintainer writes it from the token measurement (docs/engine-setup.md); run again after`);
  }
  if (!weightsStat.isFile()) return fail(1, `weights.json in ${engineDir} is not a regular file`);
  let weightsText;
  try {
    weightsText = fs.readFileSync(weightsFile, 'utf8');
  } catch (err) {
    return fail(1, `weights.json in ${engineDir} could not be read (${(err && err.code) || 'EUNKNOWN'})`);
  }
  let weights = null;
  try {
    weights = JSON.parse(weightsText);
  } catch (err) {
    return fail(1, `weights.json in ${engineDir} is not valid JSON: ${String(err && err.message).split('\n')[0]}`);
  }
  const checked = validateWeights(weights);
  if (!checked.ok) return fail(1, `weights.json in ${engineDir} is not valid: ${checked.errors.join('; ')}`);

  let archiveDir = opts.archive;
  if (!archiveDir) {
    try {
      const common = String(git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: deps.cwd || process.cwd() })).trim();
      archiveDir = path.join(path.dirname(common), '.claude-tweaks', 'pipelines', 'archive');
    } catch (err) {
      return fail(1, `cannot find the main checkout: ${String(err && err.message).split('\n')[0]}`);
    }
  }
  if (lstatType(archiveDir).type !== 'directory') return fail(1, `archive not found: ${archiveDir}`);

  const b = await computeBaseline({
    archiveDir, configDirs, weights, runner: deps.runner || defaultRunner, now: deps.now || new Date(), size: opts.size,
  });
  if (opts.size === 'size:medium') {
    if (b.records.length === 0) return fail(1, 'no size:medium record qualifies; nothing written');
    const committed = committedBaseline(b);
    const verdict = validateCommittedBaseline(committed);
    if (!verdict.ok) return fail(1, `the committed baseline is not valid: ${verdict.errors.join('; ')}`);
    const out = path.join(deps.root || path.join(__dirname, '..'), 'plugin', 'engine', 'baseline-medium.json');
    (deps.writeFile || writeMedium)(out, `${JSON.stringify(committed, null, 2)}\n`);
    stdout(`baseline: size:medium, median ${Number(committed.median.toFixed(4))} points over ${committed.count} records, measured ${committed.date}; written to plugin/engine/baseline-medium.json\n`);
    if (committed.thin) stdout(`the baseline is thin: ${committed.count} records; the report will say the bar is not readable\n`);
    return 0;
  }
  const file = path.join(engineDir, 'baseline.json');
  writeFileAtomic(file, `${JSON.stringify(b, null, 2)}\n`);
  // The line shows the median to four decimals; the file keeps it unrounded.
  const shown = b.median === null ? 'null' : Number(b.median.toFixed(4));
  stdout(`baseline: ${shown} over ${b.records.length} records${b.thin ? ', thin' : ''} -> ${file}\n`);
  return 0;
}

module.exports = { run, defaultRunner, defaultGit };

if (require.main === module) {
  run(process.argv.slice(2), {}).then((code) => { process.exitCode = code; }, (err) => {
    process.stderr.write(`baseline: ${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 1;
  });
}
