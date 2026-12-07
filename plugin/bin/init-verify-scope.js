#!/usr/bin/env node
// plugin/bin/init-verify-scope.js — thin CLI over the verify-scope starter
// module (plugin/bin/lib/init/verify-scope-starter.js, #1924). Resolves the
// project's root package.json scripts, detects its workspace, and composes
// the proposed .claude-tweaks/verify-scope.json — printing it, and with
// --write creating it only when the file is absent (never overwriting an
// existing one). Consumed standalone and by /claude-tweaks:init Step 6.6.
// Pure fs reads/writes rooted at --root; it spawns nothing and never reads
// run history.
// Exit 0 on any valid invocation, including "nothing detected" (still
// prints the bookkeeping-only starter — deciding whether to *offer* it is
// the sub-file's job, not this CLI's); 1 an --apply that cannot be applied
// (no declaration, an invalid one, a key that needs a ci block, a candidate
// readDeclaration refuses), a --write --apply onto an occupied declaration path
// (below), a --write or --apply the declaration path guard
// refuses (.claude-tweaks resolving outside --root or a dangling symlink in
// any writing mode; a verify-scope.json symlink under --apply, or one
// resolving outside --root), and a --drift whose declaration is invalid or
// resolves outside --root (.claude-tweaks or a verify-scope.json symlink
// resolving outside: the guard's refusal on stderr, nothing read);
// 2 malformed invocation (unknown flag, missing/malformed --root or --apply
// value, --root not a directory, --drift combined with --write or --apply).
// A verify-scope.json symlink resolving inside --root under a plain --write is
// reported as `exists: … (left unchanged)`, exit 0, nothing written.
// After the proposal (or, under --drift, the drift report), one
// `warning: skipped {glob|path} — {reason}` line prints to stderr per
// detectWorkspace `skipped` entry — a glob or directory the starter could
// not confidently turn into a package, surfaced rather than silently
// dropped (parse-signal-discipline) — then one per `ci.unreadable` entry
// (proposal mode only). `--json` folds the same entries into a `skipped`
// array on the JSON payload.
// CI sources (#6452): the workflows are read once through readWorkflowSet and
// proposeCiSources judges which declared suite an always-reporting PR job runs.
// A `CI sources:` block follows the written/exists line when it has anything to
// say; `--json` adds `ci` ({proposed, notProposed, localRuns, ciSkipped, draftPr,
// unreadable, prWorkflows}; null when the existing declaration is invalid).
// The proposal is computed against the existing declaration, or the composed
// starter when there is none. Plain proposal mode (no --write, --apply or
// --drift) never reads a declaration that resolves outside --root (a
// verify-scope.json symlink, or .claude-tweaks, resolving outside): it prints
// `warning: ci proposal skipped — {why}` and no proposal, exit 0, as for an
// invalid existing declaration.
// `--apply <ci,localRuns,ciSkipped,draftPr>` writes the named proposals: with --write
// and no file, into the created starter; without --write, into an existing file
// (adding a source for each suite that has none and each named key that is
// absent, never changing or removing a value; an invalid existing declaration
// exits 1). --write stays create-if-absent in every combination: `--write
// --apply` when the declaration path is already occupied (a valid or invalid
// file) writes nothing, prints one stderr line (`--write --apply: {path}
// already exists — left unchanged; run --apply without --write to add to an
// existing declaration`), nothing on stdout, exit 1 — also when another process
// creates the file between the check and the create. The path guard runs first
// and keeps its own refusals. What is added
// is decided by ./lib/init/declaration-apply. The candidate is validated
// with readDeclaration before any write, and written atomically in the file's
// own indentation and trailing newline (`reformatted:` says when the original
// was not in JSON.stringify form). `--json` adds `applied` and `reformatted`.
// `--drift` reads the project's existing .claude-tweaks/verify-scope.json
// (via readDeclaration) and reports its drift against the live workspace,
// rather than proposing a fresh declaration: a declaration resolving outside
// --root → the guard's refusal to stderr, exit 1; ok:false → its errors to
// stderr, exit 1; missing → `no declaration at {path}`, exit 0; otherwise a
// `drift: suites … not in workspace; packages … have no suite` line
// (JSON: {declared, missingSuites, extraSuites, skipped, ci,
// ciWithoutLocalRuns}), exit 0.
'use strict';

const fs = require('fs');
const path = require('path');
const {
  detectWorkspace, composeStarter, diffAgainstWorkspace,
} = require('./lib/init/verify-scope-starter');
const { readDeclaration } = require('./lib/verify/declaration');
const { readWorkflowSet, resolveDeclarationTarget, reviewWorkflows } = require('./lib/init/ci-workflow-review');
const { listCiJobs } = require('./lib/init/ci-source-jobs');
const { proposeCiSources } = require('./lib/init/ci-source-proposal');
const { mergeIntoExisting, starterApply, serializeLike } = require('./lib/init/declaration-apply');
const { writeFileAtomic } = require('./lib/atomic-write');
const { lstatType } = require('./lib/path-guard');
const { oneLine } = require('./lib/init/one-line');

class UsageError extends Error {}

const USAGE = 'usage: init-verify-scope.js --root <dir> [--write | --drift] [--apply <ci,localRuns,ciSkipped,draftPr>] [--json]';
const APPLY_KEYS = ['ci', 'localRuns', 'ciSkipped', 'draftPr'];

function parseApply(value) {
  if (value === undefined || value.startsWith('--')) throw new UsageError(`--apply requires a comma list of ${APPLY_KEYS.join(', ')}`);
  const items = value.split(',');
  for (const item of items) {
    if (!APPLY_KEYS.includes(item)) throw new UsageError(`--apply: ${JSON.stringify(item)} is not one of ${APPLY_KEYS.join(', ')}`);
  }
  return [...new Set(items)];
}

function parseArgs(argv) {
  let root = null;
  let write = false;
  let json = false;
  let drift = false;
  let apply = null;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--write') { write = true; continue; }
    if (flag === '--json') { json = true; continue; }
    if (flag === '--drift') { drift = true; continue; }
    if (flag === '--apply') {
      apply = parseApply(argv[i + 1]);
      i++;
      continue;
    }
    if (flag === '--root') {
      const value = argv[i + 1];
      i++;
      if (value === undefined) throw new UsageError('--root requires a value');
      if (value.startsWith('--')) throw new UsageError('--root requires a directory value');
      root = value;
      continue;
    }
    throw new UsageError(`unknown flag: ${flag}`);
  }
  if (!root) throw new UsageError('--root <dir> is required');
  if (drift && write) throw new UsageError('--drift and --write are mutually exclusive');
  if (drift && apply) throw new UsageError('--drift and --apply are mutually exclusive');
  return {
    root, write, json, drift, apply,
  };
}

function printSkippedWarnings(skipped, d) {
  for (const s of skipped || []) {
    d.stderr(`warning: skipped ${oneLine(s.glob || s.path)} — ${oneLine(s.reason)}\n`);
  }
}

// A readDeclaration error can carry a declaration value (a suite key, a rules[].suites entry): one error, one printed line.
function printErrors(errors, d) {
  for (const err of errors) d.stderr(`${oneLine(err)}\n`);
}

function printUnreadableWarnings(ci, d) {
  if (!ci) return;
  for (const u of ci.unreadable) d.stderr(`warning: skipped ${oneLine(u.workflow)} — ${oneLine(u.reason)}\n`);
}

// The workflows are read once per invocation, only through readWorkflowSet. An
// unreadable set gives no rows and an `unreadable` entry of its own, so no suite
// reads as "no job".
function computeCi(decl, workspace, root) {
  const set = readWorkflowSet(root);
  const rows = set.ok ? listCiJobs(set.workflows) : [];
  const extraUnreadable = set.ok ? [] : [{ workflow: '.github/workflows', reason: set.error }];
  const input = {
    tests: decl.checks.tests,
    toolScoped: decl.toolScoped,
    ci: decl.ci,
    localRuns: decl.localRuns,
    ciSkipped: decl.ciSkipped,
    draftPr: decl.draftPr,
    rows,
    rootScripts: workspace.rootScripts,
    extraUnreadable,
  };
  // draftPr is offered only when a workflow a ci source names (declared or proposed) skips drafts.
  let draftSkipWithCiSource = false;
  if (set.ok) {
    const declared = Object.entries(decl.ci || {}).map(([suite, s]) => ({ suite, workflow: s.workflow, job: s.job }));
    const proposed = proposeCiSources(input).proposed.map((p) => ({ suite: p.suite, workflow: p.workflow, job: p.job }));
    const { findings } = reviewWorkflows({
      workflows: set.workflows, ciSources: [...declared, ...proposed], ciSkipped: decl.ciSkipped, draftPr: decl.draftPr,
    });
    draftSkipWithCiSource = findings.some((f) => f.check === 'draft-skip-with-ci-source');
  }
  return proposeCiSources({ ...input, draftSkipWithCiSource });
}

// The declaration file's text, read once with read-and-catch: absent (no file or
// no directory above it), or present with its text or its read error.
function readTarget(targetPath) {
  try {
    return { present: true, text: fs.readFileSync(targetPath, 'utf8'), err: null };
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return { present: false, text: null, err: null };
    return { present: true, text: null, err };
  }
}

function validateTarget(targetPath, target) {
  return readDeclaration(targetPath, {
    readFileSync: () => {
      if (target.err) throw target.err;
      return target.text;
    },
  });
}

function ciBlock(ci) {
  const lines = [];
  for (const p of ci.proposed) {
    lines.push(`  ${oneLine(p.suite)}: ${oneLine(p.workflow)} / ${oneLine(p.job)}`);
    for (const w of p.warnings) lines.push(`    warning: ${oneLine(w)}`);
  }
  for (const n of ci.notProposed) {
    const jobs = n.candidates && n.candidates.length ? ` (jobs: ${n.candidates.map(oneLine).join(', ')})` : '';
    lines.push(`  ${oneLine(n.suite)}: not proposed — ${oneLine(n.reason)}${jobs}`);
  }
  if (ci.localRuns) lines.push('  localRuns: "on-request" is not declared — apply with --apply localRuns');
  if (ci.ciSkipped.length > 0) lines.push(`  ciSkipped: CI can skip the job behind ${ci.ciSkipped.map(oneLine).join(', ')} — apply with --apply ciSkipped`);
  if (ci.draftPr) lines.push('  draftPr: CI skips draft PRs in a workflow a ci source names — apply with --apply draftPr');
  for (const u of ci.unreadable) lines.push(`  not read: ${oneLine(u.workflow)} — ${oneLine(u.reason)}`);
  return lines.length ? `CI sources:\n${lines.join('\n')}\n` : '';
}

function runDrift(root, targetPath, json, d) {
  // As plain proposal mode: a declaration resolving outside the root is never read.
  const guard = resolveDeclarationTarget(root, { allowSymlinkLeaf: true });
  if (!guard.ok && guard.outside) {
    d.stderr(`init-verify-scope.js: ${oneLine(guard.error)}\n`);
    return 1;
  }
  const parsed = readDeclaration(targetPath);
  if (!parsed.ok) {
    printErrors(parsed.errors, d);
    return 1;
  }
  if (parsed.missing) {
    if (json) d.stdout(`${JSON.stringify({ declared: false })}\n`);
    else d.stdout(`no declaration at ${targetPath}\n`);
    return 0;
  }
  const workspace = detectWorkspace({ root });
  const { missingSuites, extraSuites } = diffAgainstWorkspace(parsed.decl, workspace);
  const skipped = workspace.skipped || [];
  if (json) {
    const ci = computeCi(parsed.decl, workspace, root);
    const ciWithoutLocalRuns = parsed.decl.localRuns === null ? Object.keys(parsed.decl.ci || {}) : [];
    d.stdout(`${JSON.stringify({
      declared: true, missingSuites, extraSuites, skipped, ci, ciWithoutLocalRuns,
    })}\n`);
  } else {
    const extra = extraSuites.length ? extraSuites.map(oneLine).join(', ') : 'none';
    const missing = missingSuites.length ? missingSuites.map(oneLine).join(', ') : 'none';
    d.stdout(`drift: suites ${extra} not in workspace; packages ${missing} have no suite\n`);
  }
  printSkippedWarnings(skipped, d);
  return 0;
}

function reportNeedsCi(keys, d) {
  for (const k of keys) d.stderr(`init-verify-scope.js: --apply ${k}: needs a ci block — nothing written\n`);
}

function reportWriteApplyExists(targetPath, d) {
  d.stderr(`init-verify-scope.js: --write --apply: ${targetPath} already exists — left unchanged; run --apply without --write to add to an existing declaration\n`);
}

// One printed line per addition; every repository-derived value goes through oneLine.
function additionLine(a) {
  return a.suite !== undefined ? `added ci.${oneLine(a.suite)}: ${oneLine(a.workflow)} / ${oneLine(a.job)}`
    : `added ${a.id}: ${JSON.stringify(a.value)}`;
}

// --apply on an existing, valid file (never with --write, which run() refuses first): add the named proposals to it.
function applyToExisting(ctx, d) {
  const {
    targetPath, target, named, ci, workspace, json,
  } = ctx;
  const raw = JSON.parse(target.text);
  const { next, additions, needsCi } = mergeIntoExisting({ raw, named, proposed: ci.proposed });
  if (needsCi.length) { reportNeedsCi(needsCi, d); return 1; }

  const serialize = serializeLike(target.text);
  const reformatted = additions.length > 0 && target.text !== serialize(raw);
  if (additions.length > 0) {
    const candidate = serialize(next);
    const check = readDeclaration(targetPath, { readFileSync: () => candidate });
    if (!check.ok) {
      printErrors(check.errors, d);
      return 1;
    }
    try {
      writeFileAtomic(targetPath, candidate);
    } catch (err) {
      d.stderr(`init-verify-scope.js: could not write ${targetPath}: ${err.message}\n`);
      return 1;
    }
  }
  const skipped = workspace.skipped || [];
  if (json) {
    d.stdout(`${JSON.stringify({
      declaration: next, written: additions.length > 0, existed: true, path: targetPath, skipped, ci, applied: additions.map((a) => a.id), reformatted,
    })}\n`);
  } else {
    for (const a of additions) d.stdout(`${additionLine(a)}\n`);
    if (additions.length === 0) d.stdout('nothing to add\n');
    if (reformatted) d.stdout(`reformatted: ${targetPath} was not in JSON.stringify form\n`);
  }
  printSkippedWarnings(skipped, d);
  printUnreadableWarnings(ci, d);
  return 0;
}

function run(argv, deps = {}) {
  const d = { ...realDeps, ...deps };
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    d.stderr(`init-verify-scope.js: ${err.message}\n${USAGE}\n`);
    return 2;
  }

  // An absolute --root never reads d.cwd(), so a deleted working directory fails only a relative one.
  const root = path.isAbsolute(parsed.root) ? path.resolve(parsed.root) : path.resolve(d.cwd(), parsed.root);
  let rootStat = null;
  try { rootStat = fs.statSync(root); } catch { /* doesn't exist, or unreadable */ }
  if (!rootStat || !rootStat.isDirectory()) {
    d.stderr(`init-verify-scope.js: --root is not a directory: ${parsed.root}\n${USAGE}\n`);
    return 2;
  }

  const targetPath = path.join(root, '.claude-tweaks', 'verify-scope.json');

  if (parsed.drift) {
    return runDrift(root, targetPath, parsed.json, d);
  }

  // detectWorkspace reads the root package.json once and returns its scripts
  // as rootScripts — composeStarter defaults to them (no second read here).
  const workspace = detectWorkspace({ root });
  let decl = composeStarter({ workspace });
  const named = parsed.apply ? new Set(parsed.apply) : null;

  // Every mode that writes (and --apply's read) goes through the declaration guard first. A plain --write
  // never writes through a leaf symlink that resolves inside the root (it reports it as present), so only
  // --apply refuses one.
  // Plain proposal mode never reads a declaration that resolves outside the root: no proposal, a
  // warning naming why, and only whether the path is occupied (lstat, never a read) for the exists line.
  let outside = null;
  if (named || parsed.write) {
    const guard = resolveDeclarationTarget(root, { allowSymlinkLeaf: !named });
    if (!guard.ok) {
      d.stderr(`init-verify-scope.js: ${oneLine(guard.error)}\n`);
      return 1;
    }
  } else {
    const guard = resolveDeclarationTarget(root, { allowSymlinkLeaf: true });
    if (!guard.ok && guard.outside) outside = guard.error;
  }

  const target = outside === null ? readTarget(targetPath) : { present: lstatType(targetPath).type !== 'missing', text: null, err: null };
  let existed = target.present;
  const existing = target.present && outside === null ? validateTarget(targetPath, target) : null;

  // --write is create-if-absent in every combination: with --apply it never edits what is already there.
  if (named && parsed.write && target.present) { reportWriteApplyExists(targetPath, d); return 1; }
  const applyExisting = named !== null && target.present;
  if (named && !target.present && !parsed.write) {
    d.stderr(`init-verify-scope.js: no declaration at ${targetPath} — pass --write to create it\n`);
    return 1;
  }
  if (applyExisting && !existing.ok) {
    printErrors(existing.errors, d);
    return 1;
  }

  // The proposal is judged against the existing declaration, else the composed starter.
  const basis = outside !== null ? null : existing || readDeclaration(targetPath, { readFileSync: () => JSON.stringify(decl) });
  const usable = basis !== null && basis.ok && !basis.missing;
  const ci = usable ? computeCi(basis.decl, workspace, root) : null;
  if (outside !== null) {
    d.stderr(`warning: ci proposal skipped — ${oneLine(outside)}\n`);
  } else if (!usable && !named) {
    d.stderr(`warning: ci proposal skipped — ${target.present ? 'existing' : 'starter'} declaration invalid\n`);
  }

  if (applyExisting) {
    return applyToExisting({
      targetPath, target, named, ci, workspace, json: parsed.json,
    }, d);
  }

  let applied = [];
  let written = false;
  if (parsed.write && !existed) {
    if (named) {
      if (!ci) {
        d.stderr('init-verify-scope.js: --apply: the starter declaration is invalid — nothing written\n');
        return 1;
      }
      const plan = starterApply({ named, proposed: ci.proposed });
      if (plan.needsCi.length) { reportNeedsCi(plan.needsCi, d); return 1; }
      decl = composeStarter({
        workspace, apply: { ci: plan.sources, localRuns: named.has('localRuns'), ciSkipped: named.has('ciSkipped'), draftPr: named.has('draftPr') },
      });
      applied = plan.applied;
    }
    const text = `${JSON.stringify(decl, null, 2)}\n`;
    const check = readDeclaration(targetPath, { readFileSync: () => text });
    if (!check.ok) {
      printErrors(check.errors, d);
      return 1;
    }
    fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
    try {
      // wx: create-only. A concurrent creator winning the race between the
      // read above and this write surfaces as EEXIST, which we
      // fold into "already existed" rather than clobbering it.
      fs.writeFileSync(targetPath, text, { flag: 'wx' });
      written = true;
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        if (named) { reportWriteApplyExists(targetPath, d); return 1; }
        existed = true;
        applied = [];
      } else throw err;
    }
  }

  const skipped = workspace.skipped || [];
  if (parsed.json) {
    const payload = {
      declaration: decl, written, existed, path: targetPath, skipped, ci,
    };
    if (named) { payload.applied = applied; payload.reformatted = false; }
    d.stdout(`${JSON.stringify(payload)}\n`);
  } else {
    d.stdout('Proposed .claude-tweaks/verify-scope.json:\n');
    // JSON.stringify leaves U+0085, U+2028 and U+2029 raw, and the starter holds repository-derived strings (suite names, scripts).
    d.stdout(`${JSON.stringify(decl, null, 2).replace(/[\u0085\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`);
    if (existed) d.stdout(`exists: ${targetPath} (left unchanged)\n`);
    else if (written) d.stdout(`written: ${targetPath}\n`);
    else d.stdout('not written (pass --write)\n');
    if (applied.length > 0) {
      for (const id of applied) {
        const line = id.startsWith('ci.') ? `added ${oneLine(id)}: ${oneLine(decl.ci[id.slice(3)].workflow)} / ${oneLine(decl.ci[id.slice(3)].job)}`
          : `added ${id}: ${JSON.stringify(decl[id])}`;
        d.stdout(`${line}\n`);
      }
    } else if (named) d.stdout('nothing to add\n');
    else if (ci) d.stdout(ciBlock(ci));
  }
  printSkippedWarnings(skipped, d);
  printUnreadableWarnings(ci, d);
  return 0;
}

const realDeps = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  cwd: () => process.cwd(),
};

module.exports = {
  run, realDeps, parseArgs, UsageError,
};

if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);
