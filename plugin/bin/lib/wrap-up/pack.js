// plugin/bin/lib/wrap-up/pack.js — one deterministic fact pack for
// /claude-tweaks:wrap-up's Phases 3-4 (#1930). The runner owns execution and
// bounding, the skill owns judgment: eight independent reads run concurrently
// and come back as one JSON document with a per-probe envelope — a failing
// probe degrades its own field, never the pack. Read-only by construction:
// nothing here releases a claim, archives, posts, or appends the shipped
// record. Every subprocess and fs read goes through `deps` so tests inject
// fakes. Named pack.js because bin/lib/wrap-up/facts.js (the curation-gate
// facts) already exists.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile: execFileCb, execFileSync } = require('child_process');
const { promisify } = require('util');
const { resolvePolicyConfig, parseFlatLines } = require('../policy-schema');
const { parseManifestYaml } = require('../flow/manifest');
const { parseDependencies, withoutCrossRepoBlockers, foreignBlockerBlocks, DEFER_REASONS } = require('../issues/record');
const { parseCrossRepoDependencies, foreignEntries, bodyOnlyForeign, distinctCrossRepoRefs } = require('../issues/cross-repo-refs');
const { hasSymbolicBlocker } = require('../issues/blocker-lines');
const { runWithConcurrency } = require('../reconcile/gh-pool');
const { gateOriginRepo, repoSlug, ghOptions, injectedGhDeps } = require('../repo-resolve');
const { readRunStateWithParent } = require('../hooks/context');
const { ownedPlansFiles } = require('./ledger-ownership');
const { ledgerRowCells } = require('./ledger-cells');
const { isTimeoutError, execTimeoutMsFor } = require('../shared-primitives');
const { parseWorkBackend } = require('../work-backend');
const { PIN_PATTERNS } = require('../set-config/write');
const { listHeaderDirs } = require('../run-header');
const { readRepoIdentity } = require('../gh-cache/repo-identity');

const PROBE_NAMES = ['residue', 'state', 'blastRadius', 'pr', 'recordLabels', 'claim', 'ledger', 'unblocked'];
const BIN = path.join(__dirname, '..', '..');

// Every async subprocess this module spawns through execBounded is bounded the
// same way: a 32 MB stdout ceiling (a `gh issue list --limit 200` of long bodies
// overruns Node's 1 MB default and comes back as a truncation error) and a
// per-command wall clock (`execTimeoutMsFor(cmd)`: gh and git follow their policy
// keys, node stays 30 s), so one hung async `gh` can never hold the whole pack
// open. The wall clock is added at each call site, not held here, so the message
// names the bound the call carried. The synchronous runners below (execSync,
// defaultGit, defaultGhSync, defaultResolvePolicy's git) carry neither bound on
// purpose: bounding them is #5870's decision, not #5050's.
// Merged with `cwd` at each call site; never mutated.
const EXEC_OPTS = { maxBuffer: 32 * 1024 * 1024, windowsHide: true };

// The default `wrap` of execBounded and execSync: hands the options through unchanged.
const keepOptions = (_args, opts) => opts;

// Node reports a timeout kill as the generic `Command failed: …`, which reads
// as a crash and hid #3479's 0.5 s of headroom — so a timeout kill (the
// shared isTimeoutError check) is rethrown naming the timeout. Every other
// rejection (ENOENT for gh-absent, a maxBuffer overflow) passes through
// unchanged. `wrap` transforms the options per call: identity by default,
// ghOptions (#4505's GH_HOST seam) for a gh spawn.
async function execBounded(deps, cmd, args, cwd, wrap = keepOptions) {
  const timeout = execTimeoutMsFor(cmd);
  try {
    return await deps.execFile(cmd, args, wrap(args, { cwd, ...EXEC_OPTS, timeout }));
  } catch (err) {
    if (isTimeoutError(err)) {
      const target = cmd === 'node' ? path.basename(args[0]) : args[0];
      throw new Error(`timeout after ${timeout}ms: ${cmd} ${target} (killed by ${err.signal || 'timeout'})`, { cause: err });
    }
    throw err;
  }
}

// The per-probe outer bound, one level above the per-spawn execTimeoutMsFor bound: a probe that makes no
// subprocess call at all (a module probe spinning, an fs read on a dead mount)
// is still bounded. Injectable via deps.probeTimeoutMs for tests.
const PROBE_TIMEOUT_MS = 60000;

// The policy levers the pack reads, resolved ONCE per run in resolveInputs and
// stored on inputs.policy — no probe resolves policy for itself (#1930 review
// I8: three synchronous resolve-policy.js spawns, one of them mid-fan-out).
// work-backend is deliberately NOT here: it is not in policy.yml (read from
// CLAUDE.md by resolveWorkBackend below), so resolve-policy.js would answer unknown-key.
const POLICY_KEYS = ['integration-branch', 'work-links'];

// stderr is piped rather than inherited or ignored: a failing call cannot
// spray the CLI's own stderr, and its diagnostic still survives on
// `err.stderr` for any consumer module that classifies a failure by message.
// `wrap` transforms the options, as execBounded's does: identity by default,
// ghOptions (#4505's GH_HOST seam) for a gh spawn.
// `env` (from the opts) is the caller's injected environment (#5379); absent, the child inherits the real one.
// `stderr` is the caller's injected note sink for ghOptions's repo-resolution note; absent, the note goes to the real stderr.
function execSync(bin, args, { cwd, env, stderr } = {}, wrap = keepOptions) {
  return execFileSync(bin, args, wrap(args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...(env ? { env } : {}) }, injectedGhDeps({ env, stderr })));
}

function defaultGit(args, opts) {
  return execSync('git', args, opts);
}

// Synchronous sibling of defaultGit, for the one ladder rank (#2385) that
// needs `gh` before resolveInputs has anything async to await.
function defaultGhSync(args, opts) {
  return execSync('gh', args, opts, ghOptions);
}

// In-process replacement for `node resolve-policy.js --values <key>` (#1930
// review I8). Same scalar semantics as that CLI's --values mode: an unknown
// key, an error entry, or a null/absent value all read as ''. One call
// resolves every key the pack needs.
// `env` is the caller's injected environment (#5379); absent, the git child inherits the real one.
// `cwd` is the repo-root fallback when `git rev-parse --show-toplevel` fails (it replaces
// `process.cwd()` there, policy-schema.js), so an in-process caller's policy read never falls back
// to the test runner's cwd.
function defaultResolvePolicy(keys, cwd, env) {
  const out = {};
  const git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, ...(env ? { env } : {}) });
  const readFile = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
  try {
    const { result } = resolvePolicyConfig({ git, readFile, keys, cwd, ...(env ? { env } : {}) });
    for (const key of keys) {
      const entry = result[key];
      out[key] = !entry || entry.error !== undefined || entry.value === null || entry.value === undefined ? '' : String(entry.value);
    }
  } catch {
    for (const key of keys) out[key] = '';
  }
  return out;
}

// `{ env }` is the caller's injected environment (#5379): it reaches `git`, `ghSync` and `resolvePolicy`'s
// own git, each of which merges it into the options its caller passes, and the factory-layer read of both
// policy reads (`resolvePolicy` and `computeBlastRadius`, #6006). Absent, behavior is unchanged.
// `{ stderr }` is the sink for `ghSync`'s repo-resolution note; absent, the note goes to the real stderr.
function defaultDeps(cwd, { env, stderr } = {}) {
  const { computeBlastRadius } = require('../blast-radius-cli');
  return {
    now: () => Date.now(),
    ...(env ? { env } : {}),
    git: env ? (args, opts) => defaultGit(args, { ...opts, env }) : defaultGit,
    ghSync: env || stderr ? (args, opts) => defaultGhSync(args, { ...opts, ...(env ? { env } : {}), ...(stderr ? { stderr } : {}) }) : defaultGhSync,
    execFile: promisify(execFileCb),
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    readdir: (p) => { try { return fs.readdirSync(p); } catch { return []; } },
    resolvePolicy: (keys, policyCwd) => defaultResolvePolicy(keys, policyCwd || cwd, env),
    computeBlastRadius: env ? (opts, d) => computeBlastRadius(opts, { ...d, env }) : computeBlastRadius,
    readClaimBlob: require('../issues/claim-store').readClaimBlob,
    classifyClaimBlob: require('../issues/claims').classifyClaimBlob,
    gitRunner: require('../issues/claims-git-cas').defaultRunner,
    queryRecords: require('../issues/local-store').queryRecords,
    readRecord: require('../issues/local-store').readRecord,
    ghApi: () => { throw new Error('claim: git transport to the claims branch failed and the pack has no gh API fallback'); },
  };
}

function readJson(deps, file) {
  try { return JSON.parse(deps.readFile(file)); } catch { return null; }
}

function readText(deps, file) {
  try { return deps.readFile(file); } catch { return null; }
}

// The worktree's CLAUDE.md `## Work records` block -> the work-backend value,
// or null. work-record-config.md's key table marks no default for this key
// (its "Values / default" cell lists only the two accepted values), so an
// absent file or line is UNCONFIGURED, not a driver choice. Defaulting it to
// `local-files` made a GitHub-backed project with no declaration report an
// empty `unblocked` list — a clean empty standing in for an unresolved input,
// the exact shape C2 rejected elsewhere (#1930 review E3).
function resolveWorkBackend(deps, worktree) {
  const value = parseWorkBackend(readText(deps, path.join(worktree, 'CLAUDE.md')));
  return value !== null ? { value, source: 'claude-md' } : { value: null, source: 'unconfigured' };
}

function sortedUnique(nums) {
  return [...new Set(nums)].sort((a, b) => a - b);
}

// The {number, title} shape every unblocked-dependent list returns, regardless
// of which of the three ladder branches (local-files, native, body-text) found it.
function toSummary(r) {
  return { number: r.number, title: r.title };
}

// One directory of materialized headers: work/{n}-spec.md, one per record.
// The frontmatter `record:` line wins over the filename when both exist.
// `parkedAtShaping` is true when any file for that record carries the flag —
// read only from the leading frontmatter block, so a body line quoting the key
// never counts (#3399). `record:` is read from that block only too, so a quoted
// body line never wins over the filename (#4814).
function headerEntries(deps, dir) {
  const byRecord = new Map();
  for (const name of deps.readdir(dir)) {
    const m = /^(\d+)-spec\.md$/.exec(name);
    if (!m) continue;
    let text = '';
    try { text = deps.readFile(path.join(dir, name)); } catch { continue; }
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    const rec = front !== null ? /^record:\s*(\d+)\s*$/m.exec(front[1]) : null;
    const n = Number(rec ? rec[1] : m[1]);
    const parked = front !== null && /^parked-at-shaping:\s*true\s*$/m.test(front[1]);
    byRecord.set(n, byRecord.get(n) === true || parked);
  }
  return [...byRecord.keys()].sort((a, b) => a - b).map((record) => ({ record, parkedAtShaping: byRecord.get(record) }));
}

function headerRecords(deps, dir) {
  return headerEntries(deps, dir).map((e) => e.record);
}

// Rungs (a)/(b)'s read: the flat-`work/` headers of one run dir, live and archived
// (run-header.js), merged by record. A record present in both counts once, the
// earlier (live) copy winning — its `parkedAtShaping` with it (#3974).
function flatEntries(deps, runDir) {
  const byRecord = new Map();
  // The flat dirs need no `spec-*` listing (`nested: false` skips it: one fewer run-dir read per call).
  for (const { dir } of listHeaderDirs([runDir], { nested: false })) {
    for (const entry of headerEntries(deps, dir)) {
      if (!byRecord.has(entry.record)) byRecord.set(entry.record, entry);
    }
  }
  return [...byRecord.values()].sort((a, b) => a.record - b.record);
}

// Which resolveRecords rungs may receive a closing keyword (Ruling R1): only
// the header rungs. Manifest ids include not-run/failed specs, whose PR-body
// line is `Refs`, not `Fixes`. The `config` rung is not closing either: a
// config.yml `spec:` is the lowest of a run's records, so it names one record
// of a multi-record run and carries no closing intent (an express run's PR
// body already carries its own `Fixes`). Decided here once; consumers read the result.
// Array-or-null (#4108): an array, possibly empty, is the set the run may
// close; `null` means no records resolved (`unavailable`): no decision, so
// only then may a reader fall back to Phase 1's identified record.
const CLOSING_RECORD_SOURCES = new Set(['headers', 'worktree-headers']);

function closingRecords({ records, source }) {
  if (source === 'unavailable') return null;
  return CLOSING_RECORD_SOURCES.has(source) ? records : [];
}

// Which rungs may name the unattended console's merge members (Reading A,
// #5347): the header and manifest rungs. Members are wider than the closing
// set (a manifest's not-run spec is still a member), but the `config` rung
// names only a run's lowest record and carries no header-stated intent, so it
// never grants members. An allowlist, like CLOSING_RECORD_SOURCES, so a new
// rung grants nothing until it is listed here.
const MEMBER_RECORD_SOURCES = new Set(['headers', 'worktree-headers', 'manifest', 'worktree-manifest']);

function memberRecords({ records, source }) {
  return MEMBER_RECORD_SOURCES.has(source) ? records : [];
}

// The worktree's own mirror of a run dir: everything from the
// `.claude-tweaks/pipelines` segment onward, re-rooted under the worktree.
// Materialized headers are committed on the feature branch, so on a real
// pr-first run they exist only here — never in the main-checkout run dir the
// CLI anchors --run to (#1930 review C1).
function worktreeMirror(runDir, worktree) {
  if (typeof worktree !== 'string') return null;
  const parts = path.resolve(runDir).split(path.sep);
  const i = parts.lastIndexOf('.claude-tweaks');
  if (i === -1 || parts[i + 1] !== 'pipelines') return null;
  return path.join(worktree, ...parts.slice(i));
}

// Rung (c)'s read: a parent multi-spec run's manifest.yml ids plus any
// spec-*/work/ headers, both anchored at `dir`. Factored out so the
// worktree-mirror fallback (#2391) can re-run the exact same read against the
// mirrored path instead of a second hand-copy of this scan.
function manifestRecords(deps, dir) {
  const nums = [];
  const manifest = parseManifestYaml(readText(deps, path.join(dir, 'manifest.yml')));
  const specs = manifest && manifest.multispec && Array.isArray(manifest.multispec.specs) ? manifest.multispec.specs : [];
  for (const spec of specs) {
    const n = Number(spec && spec.id);
    if (Number.isInteger(n)) nums.push(n);
  }
  for (const { dir: workDir } of listHeaderDirs([dir], { readdir: deps.readdir }).filter((e) => e.specDir !== null)) {
    nums.push(...headerRecords(deps, workDir));
  }
  return sortedUnique(nums);
}

// Rung (e)'s read: the run dir's config.yml `spec:` pin as a one-element list,
// or [] when absent or not a positive integer. parseFlatLines keeps the last
// occurrence, the same semantics set-config.js's setConfigLever documents.
// The shape test is the writer's own PIN_PATTERNS.spec, so what set-config
// accepts and what this rung reads back cannot drift apart.
function configRecords(deps, dir) {
  const spec = parseFlatLines(readText(deps, path.join(dir, 'config.yml'))).spec;
  return typeof spec === 'string' && PIN_PATTERNS.spec.re.test(spec) ? [Number(spec)] : [];
}

// True only when `dir` provably holds no manifest.yml: a missing file (ENOENT)
// or a deps.readFile that signals absence by returning null. Any other read
// error (EACCES, EISDIR, EIO) is a manifest that exists but cannot be read —
// a possibly broken multi-spec parent — so it is not absent (fail closed).
function manifestAbsent(deps, dir) {
  try {
    return deps.readFile(path.join(dir, 'manifest.yml')) === null;
  } catch (err) {
    return Boolean(err) && err.code === 'ENOENT';
  }
}

// The record-resolution ladder, in order, reporting which rung won:
// (a) the run dir's own materialized headers; (b) the worktree's mirror of the
// same run dir; (c) a parent multi-spec run's manifest.yml ids plus any
// spec-*/work/ headers, then that same rung's own worktree mirror (#2391 —
// materialize.md commits spec-{n}/work/{n}-spec.md on the feature branch, so
// on a real pr-first dispatch group it exists only in the worktree, never in
// the main-checkout run dir --run anchors to, same reason rung (b) mirrors
// rung (a)); (e) last, the run dir's config.yml `spec:` pin (#5347, the express
// lane — skipped for a spec-* subdirectory or a run dir holding a manifest.yml);
// else none.
function resolveRecords(deps, runDir, worktree) {
  // `parkedAtShaping` (record number -> boolean) is populated for the two
  // header rungs only; the manifest rungs and `unavailable` carry `{}`.
  const fromHeaders = (entries, source) => ({
    records: entries.map((e) => e.record),
    source,
    parkedAtShaping: Object.fromEntries(entries.map((e) => [e.record, e.parkedAtShaping])),
  });

  const own = flatEntries(deps, runDir);
  if (own.length) return fromHeaders(own, 'headers');

  const mirror = worktreeMirror(runDir, worktree);
  if (mirror && path.resolve(mirror) !== path.resolve(runDir)) {
    const mirrored = flatEntries(deps, mirror);
    if (mirrored.length) return fromHeaders(mirrored, 'worktree-headers');
  }

  const own2 = manifestRecords(deps, runDir);
  if (own2.length) return { records: own2, source: 'manifest', parkedAtShaping: {} };

  if (mirror && path.resolve(mirror) !== path.resolve(runDir)) {
    const mirrored2 = manifestRecords(deps, mirror);
    if (mirrored2.length) return { records: mirrored2, source: 'worktree-manifest', parkedAtShaping: {} };
  }

  // (e) the run dir's config.yml `spec:` pin (#5347) — an express run writes no
  // header or manifest. Never for a spec-* subdirectory: its config.yml is a
  // byte copy of the parent's, so `spec:` names the parent's lowest record.
  // Nor when a manifest.yml is present: an empty or unparseable one is a broken
  // multi-spec parent, which the pin would hide behind its lowest record — and
  // an unreadable manifest.yml counts as present, never absent.
  if (!/^spec-/.test(path.basename(runDir)) && manifestAbsent(deps, runDir)) {
    const pinned = configRecords(deps, runDir);
    if (pinned.length) return { records: pinned, source: 'config', parkedAtShaping: {} };
  }

  return { records: [], source: 'unavailable', parkedAtShaping: {} };
}

function hasPrNumber(state) {
  return Boolean(state && state.pr && Number.isInteger(state.pr.number));
}

// run-state.json, with the parent fallback a per-spec subdirectory needs: a
// `spec-*/` run dir carries its own status but not the run's worktree or PR —
// those live one level up, on the parent run's state (#1930 review C1). The
// rule itself is hooks/context.js's readRunStateWithParent (#2858), read
// here through `deps`; `source` is 'parent' only when a field actually came
// from there.
function resolveState(deps, runDir) {
  const { state, filled } = readRunStateWithParent(runDir, {
    read: (dir) => readJson(deps, path.join(dir, 'run-state.json')),
  });
  if (filled.length) return { state, source: 'parent' };
  return { state, source: state ? 'run-state.json' : 'unavailable' };
}

// `_shared/integration-branch.md`'s canonical ladder, minus the two ranks
// with no meaning inside this CLI (an explicit argument, a routine template)
// and rank 4 (a branching model stated in CLAUDE.md prose — no mechanical
// reader for that exists anywhere in bin/lib; `worktree-reap.js`'s
// resolveIntegrationBranch and run-integrity.js's deriveBranch skip the same
// rank for the same reason, per that file's own per-consumer table). Policy
// wins outright (rank 3); else the offline git pointer at origin/HEAD (rank
// 5's git half); else `gh repo view`'s default branch (rank 5's gh half);
// else the pre-existing 'main' literal, so a repo with no remote at all sees
// no behavior change (#2385).
function resolveIntegrationBranch(deps, worktree, policyValue) {
  if (policyValue) return { branch: policyValue, source: 'policy' };
  try {
    const out = deps.git(['rev-parse', '--symbolic-full-name', 'refs/remotes/origin/HEAD'], { cwd: worktree }).trim();
    const name = out.replace(/^refs\/remotes\/origin\//, '');
    if (name) return { branch: name, source: 'git-default' };
  } catch { /* fall through to gh */ }
  try {
    const out = readRepoIdentity({ run: (args) => deps.ghSync(args, { cwd: worktree }), cwd: worktree, env: deps.env }).defaultBranch;
    if (out) return { branch: out, source: 'gh-default' };
  } catch { /* fall through to the final fallback */ }
  return { branch: 'main', source: 'default' };
}

function mergeBase(deps, cwd, integrationBranch) {
  for (const ref of [`origin/${integrationBranch}`, integrationBranch]) {
    try {
      const out = deps.git(['merge-base', 'HEAD', ref], { cwd }).trim();
      if (out) return { base: out, ref };
    } catch { /* try the next ref */ }
  }
  return { base: null, ref: null };
}

// The merge base of `worktree`'s HEAD against its integration branch, or null
// when it cannot be resolved. Same ladder resolveInputs uses for `inputs.base`
// (policy key, then git/gh default, then origin/{branch} before the local
// branch) so a caller outside the pack — ledger-write.js's resolveLedgerPath
// — attributes ledgers against the same base. Never throws.
function resolveWorktreeBase(worktree, deps = defaultDeps(worktree)) {
  try {
    const values = deps.resolvePolicy(['integration-branch'], worktree) || {};
    const { branch } = resolveIntegrationBranch(deps, worktree, values['integration-branch']);
    return mergeBase(deps, worktree, branch).base;
  } catch {
    return null;
  }
}

// Resolved once, reported with sources: state ← run-state.json (or the parent
// run's, for a spec-* subdirectory); records ← the resolveRecords ladder;
// pr/worktree ← that state; policy ← one resolvePolicyConfig call;
// base ← merge-base against origin/{branch}, then the local branch.
function resolveInputs({ runDir, cwd, deps }) {
  const sources = {};
  const { state, source: stateSource } = resolveState(deps, runDir);
  sources.state = stateSource;
  const hasWorktree = state && typeof state.worktree === 'string';
  const worktree = hasWorktree ? state.worktree : cwd;
  sources.worktree = hasWorktree ? 'run-state.json' : 'cwd';
  const resolution = resolveRecords(deps, runDir, worktree);
  const { records, parkedAtShaping } = resolution;
  sources.records = resolution.source;
  const pr = hasPrNumber(state) ? state.pr.number : null;
  sources.pr = pr === null ? 'unavailable' : 'run-state.json';
  const values = deps.resolvePolicy(POLICY_KEYS, worktree) || {};
  const backend = resolveWorkBackend(deps, worktree);
  sources.workBackend = backend.source;
  const policy = {
    integrationBranch: values['integration-branch'] || '',
    workBackend: backend.value,
    workLinks: values['work-links'] || '',
  };
  const branchResolution = resolveIntegrationBranch(deps, worktree, policy.integrationBranch);
  const integrationBranch = branchResolution.branch;
  sources.integrationBranch = branchResolution.source;
  const mb = mergeBase(deps, worktree, integrationBranch);
  sources.base = mb.base ? 'merge-base' : 'unavailable';
  // One record is a record; several are a parent multi-spec run, whose
  // record-scoped questions ("what did closing it unblock?") have no single
  // answer — null rather than a silently-picked first element.
  const record = records.length === 1 ? records[0] : null;
  return { records, closingRecords: closingRecords(resolution), parkedAtShaping, record, pr, base: mb.base, baseRef: mb.ref, integrationBranch, worktree, policy, sources, runDir };
}

async function wrapProbe(name, fn, now) {
  const t0 = now();
  try {
    const value = await fn();
    return { ok: true, durationMs: now() - t0, value };
  } catch (err) {
    return { ok: false, durationMs: now() - t0, error: String((err && err.message) || err) };
  }
}

// Outer per-probe bound. The timer is cleared on every settle path so a fast
// probe never holds the event loop open past its own resolution.
function withTimeout(fn, ms) {
  return () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
    Promise.resolve().then(fn).then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

// _shared/ledger-format.md's closed status enum: `open` (blocking) plus five
// terminal values. A row whose Status cell holds none of these six values
// (a typo, a synonym, a retired word like `staged`/`resolved`) is neither —
// #2080: it must count as `unrecognized`, distinguishable from both `open`
// and the legitimately-resolved terminal case, never silently folded into
// "terminal" the way it was before this fix.
const LEDGER_TERMINAL_STATUSES = new Set(['fixed', 'deferred', 'accepted', 'acknowledged', 'observation']);

// #3327: a `deferred` row must name where its work went — a `staged/…` proposal
// or a record reference (_shared/ledger-format.md's Resolution-text requirements). A
// triage-only Resolution is parked with no trace, so it is flagged. A record
// reference is an issue/PR URL path (`gh issue create` prints URLs) or a `#N`
// token — except the run's own record numbers (`excludeRecords`: the run's
// origin, not a carrying record) and a `#N` preceded by the word `item` (a
// ledger-item cross-reference, not a record).
const LEDGER_DEFERRED_STAGED_RE = /\bstaged\//;
const LEDGER_DEFERRED_URL_RE = /\/(?:issues|pull)\/\d+/;
const LEDGER_DEFERRED_HASH_RE = /#(\d+)/g;

// Whether `text` up to `index` ends in the word `item` and any whitespace — `/\bitem\s*$/i` over
// `text.slice(0, index)`, walked back by hand: that regex retried at every `item` and rescanned the
// whole prefix once per `#N` match (quadratic on `'item #1 '.repeat(n)`, .claude/skills/regex-scan-linearity).
function endsWithItemWord(text, index) {
  let end = index;
  while (end > 0 && /\s/.test(text[end - 1])) end -= 1;
  if (end < 4 || !/^item$/i.test(text.slice(end - 4, end))) return false;
  return end === 4 || !/\w/.test(text[end - 5]); // the `\b` before `item`
}

function namesRecordReference(resolution, excludeRecords) {
  if (LEDGER_DEFERRED_URL_RE.test(resolution)) return true;
  for (const m of resolution.matchAll(LEDGER_DEFERRED_HASH_RE)) {
    if (excludeRecords.includes(Number(m[1]))) continue;
    if (endsWithItemWord(resolution, m.index)) continue;
    return true;
  }
  return false;
}

// A `deferred` Resolution naming neither a `staged/` path nor a record reference. The one definition
// behind parseLedger's deferredUnstaged count and stage-item/ledger.js's incomplete-deferral guard.
// A control-mode console (#4620) settles a row it carried into the acceptance packet with this text;
// naming the decision fact makes it a complete deferral, like a record reference.
const LEDGER_CARRIED_RE = /\bcarried to the acceptance packet as decision:\S+/;

function isDeferredUnstaged(resolution, excludeRecords) {
  if (LEDGER_CARRIED_RE.test(resolution)) return false;
  return !LEDGER_DEFERRED_STAGED_RE.test(resolution) && !namesRecordReference(resolution, excludeRecords);
}

// #3004: /build must not park a review minor without a valid `Defer-reason:`
// (_shared/deferral-gate.md). The backstop covers rows whose Phase is exactly
// `build` (case-insensitive) with status `deferred` or `open`. `build/skill`,
// `build/docs`, and `build/ops` rows are other producers (skill observations,
// doc deferrals, ops items) and are out of scope. A blocked-work row must name
// `blocked-dependency` or `blocked-external` like any other, so it is not
// special-cased. A row naming a `staged/…` path or a record reference is
// exempt: its reason lives in the staged proposal's or filed record's own
// `Defer-reason:`. A row whose Item starts with the SDD ruling producer's
// fixed `SDD ruling —` template is exempt too: a deferral ruling's reason
// lives in its staged file's `Defer-reason:` header (gated by
// console/sdd-ruling.js's sddRulingDeferralReason), not in the ledger row, and
// the producer's no-run-dir and degraded stage-item.js paths emit it `open`
// with no staged path (build/dispatch.md). A Resolution is valid iff it
// carries exactly one token and its value is in DEFER_REASONS.
const LEDGER_DEFER_REASON_RE = /Defer-reason:\s*`?([A-Za-z-]+)(?![\w-])`?/g;
const LEDGER_SDD_RULING_ITEM_RE = /^SDD ruling —/;

function hasValidDeferReason(resolution) {
  const matches = [...resolution.matchAll(LEDGER_DEFER_REASON_RE)];
  return matches.length === 1 && DEFER_REASONS.includes(matches[0][1]);
}

function parseLedger(text, { excludeRecords = [] } = {}) {
  const rows = text.split('\n').filter((l) => /^\|\s*\d+\s*\|/.test(l));
  const byPhase = {};
  let open = 0;
  let unrecognized = 0;
  const unrecognizedValues = new Set();
  const deferredUnstagedItems = [];
  const missingDeferReasonItems = [];
  for (const row of rows) {
    const cells = ledgerRowCells(row);
    const phase = cells[1] || 'unknown';
    const status = (cells[3] || '').toLowerCase();
    byPhase[phase] = byPhase[phase] || { open: 0, total: 0, unrecognized: 0 };
    byPhase[phase].total += 1;
    if (status === 'open') {
      open += 1; byPhase[phase].open += 1;
    } else if (!LEDGER_TERMINAL_STATUSES.has(status)) {
      unrecognized += 1; byPhase[phase].unrecognized += 1; unrecognizedValues.add(cells[3] || '');
    }
    if (status === 'deferred') {
      const resolution = cells.slice(4).join('|');
      if (isDeferredUnstaged(resolution, excludeRecords)) deferredUnstagedItems.push(cells[0]);
    }
    if (phase.toLowerCase() === 'build' && (status === 'deferred' || status === 'open')) {
      const item = cells[2] || '';
      const resolution = cells.slice(4).join('|');
      const reasonLivesElsewhere = LEDGER_DEFERRED_STAGED_RE.test(item) || LEDGER_DEFERRED_STAGED_RE.test(resolution)
        || LEDGER_SDD_RULING_ITEM_RE.test(item) || namesRecordReference(resolution, excludeRecords)
        || LEDGER_CARRIED_RE.test(resolution); // #4620: the reason lives in the carried decision fact
      if (!reasonLivesElsewhere && !hasValidDeferReason(resolution)) missingDeferReasonItems.push(cells[0]);
    }
  }
  return {
    open, total: rows.length, byPhase, unrecognized, unrecognizedValues: [...unrecognizedValues],
    deferredUnstaged: deferredUnstagedItems.length, deferredUnstagedItems,
    missingDeferReason: missingDeferReasonItems.length, missingDeferReasonItems,
  };
}

// A ledger filename names record {n} only at a `-{n}-` or `-{n}.` boundary. A
// bare substring test let the date prefix answer for a record number
// (`#26` matching `2026-09-05-…`), silently folding a stranger's ledger into
// this run's counts (#1930 review M5). `_shared/ledger-format.md`'s Location
// section defines the canonical filename as embedding the plan/spec TOPIC
// slug, not the record number, so this check cannot be the test that makes a
// ledger this run's. `ledgerProbe` uses it only to choose among ledgers the
// branch already owns (#2563, #2887).
function namesRecord(file, n) {
  return file.includes(`-${n}-`) || file.includes(`-${n}.`);
}

function ledgerProbe(inputs, deps) {
  // _shared/ledger-format.md's Location section: a gated no-worktree run
  // (worktree-always and a run that will never have a worktree —
  // current-branch or wrap-up-only, #3036) writes its ledger at
  // {run-dir}/ledger.md instead of docs/plans/ — the mechanical PreToolUse
  // gate would deny a docs/plans/ write from the main checkout in that
  // shape. That file, when present, is authoritative; the docs/plans/ glob
  // below is only the fallback for every other run (#2563 AC4).
  const runDirLedgerText = readText(deps, path.join(inputs.runDir, 'ledger.md'));
  const ownRecords = (inputs.records || []).map(Number);
  if (runDirLedgerText !== null) {
    const one = parseLedger(runDirLedgerText, { excludeRecords: ownRecords });
    return {
      ...one,
      deferredUnstagedItems: one.deferredUnstagedItems.map((i) => `ledger.md#${i}`),
      missingDeferReasonItems: one.missingDeferReasonItems.map((i) => `ledger.md#${i}`),
      files: ['ledger.md'],
    };
  }

  const dir = path.join(inputs.worktree, 'docs', 'plans');
  const candidates = deps.readdir(dir).filter((f) => f.endsWith('-ledger.md'));
  if (candidates.length === 0) {
    return { open: 0, total: 0, byPhase: {}, files: [], unattributedFiles: [], unrecognized: 0, unrecognizedValues: [], deferredUnstaged: 0, deferredUnstagedItems: [], missingDeferReason: 0, missingDeferReasonItems: [] };
  }
  // Ownership decides which docs/plans ledgers belong to this run (#2887). A
  // ledger this branch's diff against the merge base adds, or that sits
  // untracked in the worktree, is this run's. A ledger inherited from the base
  // was written by another run: it is listed as unattributed, never counted.
  // Filename matching cannot make this call (a topic-slug ledger names no
  // record, and a stray can name any), so a merge base is required, and a git
  // failure fails the probe instead of guessing. Ownership also retires the
  // #2563 fallback that counted every candidate when none named the record:
  // that fallback traded hiding this run's items behind a stray ledger for
  // over-counting strangers' ledgers, and ownership removes that dilemma.
  // If wrap-up runs after the branch already merged into the integration
  // branch, the merge base equals HEAD and the run's committed ledger reads as
  // unattributed. Base equal to HEAD is not treated as an error, because a
  // current-branch run legitimately has it (its uncommitted ledger is still
  // owned).
  if (!inputs.base) throw new Error('ledger: merge base unavailable — cannot attribute docs/plans ledgers to this run');
  const owned = ownedPlansFiles({ worktree: inputs.worktree, base: inputs.base, git: deps.git });
  const ownedCandidates = candidates.filter((f) => owned.has(f));
  // Two or more owned ledgers (a branch that carries an earlier run's ledger
  // beside its own): the record-number boundary picks this run's, when it
  // names one (#1930 review M5).
  const named = ownedCandidates.filter((f) => inputs.records.some((n) => namesRecord(f, n)));
  const files = ownedCandidates.length > 1 && named.length > 0 ? named : ownedCandidates;
  // An owned ledger displaced by the namesRecord tie-break above is also listed
  // here under unattributedFiles; it is not counted.
  const unattributedFiles = candidates.filter((f) => !files.includes(f));
  const totals = {
    open: 0, total: 0, byPhase: {}, files: files.map((f) => path.posix.join('docs', 'plans', f)),
    unattributedFiles: unattributedFiles.map((f) => path.posix.join('docs', 'plans', f)),
    unrecognized: 0, unrecognizedValues: [],
    deferredUnstaged: 0, deferredUnstagedItems: [],
    missingDeferReason: 0, missingDeferReasonItems: [],
  };
  const unrecognizedValuesSet = new Set();
  for (const f of files) {
    // Read-and-catch, like headerRecords: a ledger archived between the
    // readdir snapshot and this read is skipped, not a whole-probe failure.
    const text = readText(deps, path.join(dir, f));
    if (text === null) continue;
    const one = parseLedger(text, { excludeRecords: ownRecords });
    totals.open += one.open; totals.total += one.total; totals.unrecognized += one.unrecognized;
    const displayPath = path.posix.join('docs', 'plans', f);
    totals.deferredUnstaged += one.deferredUnstaged;
    totals.deferredUnstagedItems.push(...one.deferredUnstagedItems.map((i) => `${displayPath}#${i}`));
    totals.missingDeferReason += one.missingDeferReason;
    totals.missingDeferReasonItems.push(...one.missingDeferReasonItems.map((i) => `${displayPath}#${i}`));
    for (const v of one.unrecognizedValues) unrecognizedValuesSet.add(v);
    for (const [phase, c] of Object.entries(one.byPhase)) {
      totals.byPhase[phase] = totals.byPhase[phase] || { open: 0, total: 0, unrecognized: 0 };
      totals.byPhase[phase].open += c.open; totals.byPhase[phase].total += c.total; totals.byPhase[phase].unrecognized += c.unrecognized;
    }
  }
  totals.unrecognizedValues = [...unrecognizedValuesSet];
  return totals;
}

// work-backend: local-files — the same two-pass predicate
// wrap-up/unblocked-records.md's local branch runs: dependents whose declared
// blockers are all either the record that just closed or an already-closed
// record.
function unblockedLocal(inputs, deps, closed) {
  const dir = path.join(inputs.worktree, 'specs');
  const files = deps.readdir(dir).filter((f) => /^\d+-.*\.md$/.test(f));
  const dependents = deps.queryRecords(dir, {})
    // #6374: a `Blocked by: {part} (left for owner/name)` line names no record to look up, so it holds the dependent.
    .filter((r) => !hasSymbolicBlocker(r.body))
    .map((r) => ({ number: r.id, title: r.title, blockedBy: (r.facets && r.facets.blockedBy) || [] }))
    .filter((r) => r.blockedBy.includes(closed));
  const isResolved = (id) => {
    const file = files.find((f) => f.startsWith(`${id}-`));
    if (!file) return true; // already gone — treat as resolved
    // The readdir above is a snapshot; a sibling session can prune the file
    // before this read (#901's race, [IL-146]) — a vanished record is the same
    // "already gone" outcome, not a probe failure.
    try { return deps.readRecord(path.join(dir, file)).facets.closed === true; } catch { return true; }
  };
  return dependents
    .filter((d) => d.blockedBy.every((b) => b === closed || isResolved(b)))
    .map(toSummary);
}

// #4793: the 'owner/name#N' strings of foreignEntries-shaped entries.
const foreignRefStrings = (entries) => entries.map((e) => `${e.repository}#${e.number}`);

// A rejected execFile -> its cause, as cross-repo-states.js's failureCause words it:
// `exit {code}: {first stderr line}` when those fields exist (a promisified execFile error's
// message is only `Command failed: ...`), else the first message line (a timeout has no code).
const firstLine = (v) => String(v || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
function lookupCause(err) {
  const stderr = firstLine(err && err.stderr);
  const head = err && typeof err.code === 'number' ? `exit ${err.code}` : firstLine((err && err.message) || err);
  return stderr ? `${head}: ${stderr}` : head;
}

// candidates [{ item, refs }] -> the items none of whose foreign refs blocks. ONE
// resolve-foreign-blockers.js call covers every distinct ref (none, no call). The CLI
// answers OPEN, CLOSED or null per ref; foreignBlockerBlocks blocks on anything but
// CLOSED. A failed call or unparseable output throws (a per-ref null state does not:
// it reads as blocking), so the probe reports ok:false with the cause and nothing is
// reported unblocked (fail closed, never a silent pass).
async function dropForeignBlocked(deps, inputs, repoArgs, candidates) {
  const all = candidates.flatMap((c) => c.refs);
  if (!all.length) return candidates.map((c) => c.item);
  const keys = distinctCrossRepoRefs(all).distinct.map(({ key }) => key);
  let answer;
  try {
    const res = await execBounded(deps, 'node', [path.join(BIN, 'resolve-foreign-blockers.js'), keys.join(','), ...repoArgs], inputs.worktree);
    answer = JSON.parse(String(res.stdout).trim());
  } catch (err) {
    throw new Error(`foreign blocker state lookup failed (${lookupCause(err)}) — a body-declared foreign blocker keeps its dependent blocked`);
  }
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) throw new Error('foreign blocker state lookup failed (unparseable output) — a body-declared foreign blocker keeps its dependent blocked');
  const states = new Map(Object.entries(answer));
  return candidates.filter((c) => !foreignEntries(c.refs, states).some(foreignBlockerBlocks)).map((c) => c.item);
}

// The eight probes. Module probes call the exported functions the CLIs already
// compute from; subprocess probes go through deps.execFile.
function buildProbes(inputs, deps) {
  const git = (args) => deps.git(args, { cwd: inputs.worktree });
  const forge = inputs.policy.workBackend === 'github-issues';
  const forgeOrThrow = () => { if (!forge) throw new Error('no-forge'); };
  // Unconfigured is not a backend. It must never collapse into `no-forge`
  // (which asserts "this project has no forge") or into a clean empty
  // (#1930 review E3) — every backend-gated probe says so and fails its own
  // field. `claim` is deliberately NOT in that set: the claims-registry branch
  // read is backend-agnostic (neither `_shared/issue-claims.md` nor
  // bin/lib/issues/claim-store.js mentions work-backend), so it stays gated
  // on records alone.
  const backendOrThrow = () => {
    if (inputs.policy.workBackend === null) throw new Error('work-backend unconfigured — no `work-backend:` line in CLAUDE.md');
  };
  // A record-scoped probe with no records is not a clean empty result — it is
  // an unresolved input, and must read as one (#1930 review C2).
  const recordsOrThrow = () => {
    if (inputs.records.length === 0) throw new Error('records unresolved — no materialized header or manifest found');
  };
  const gh = async (args) => {
    try { return await execBounded(deps, 'gh', args, inputs.worktree, ghOptions); } catch (err) {
      if (err && err.code === 'ENOENT') throw new Error('gh-absent');
      throw err;
    }
  };
  return {
    state: async () => {
      if (!inputs.base) throw new Error('base unresolved — no merge-base against the integration branch');
      const { stdout } = await execBounded(deps, 'node', [path.join(BIN, 'wrap-up-state.js'), '--since', String(inputs.base), '--json'], inputs.worktree);
      return JSON.parse(stdout);
    },
    blastRadius: () => deps.computeBlastRadius({ base: inputs.base, integrationBranch: inputs.integrationBranch }, { git }),
    // No mergeSize probe (#1930 fix round 4). #3310 removed its only consumer,
    // the pre-merge merge-size step: size limits block only at the Read rail,
    // which the rail tests enforce on the merged tree.
    ledger: () => { recordsOrThrow(); return ledgerProbe(inputs, deps); },
    // --no-suite: a fact pack never re-runs the project's test suite. Suite
    // state belongs to /claude-tweaks:test's verification stamp, which already
    // holds it by the time wrap-up runs; re-running it here costs minutes (on
    // this repo residue.js's suite probe exceeds both the node spawn's 30 s bound and
    // the per-probe race), so every pack-fed residue carries
    // `suite: {ran: false, reason: 'skipped via --no-suite'}` by construction
    // — residue-sweep.md's "Running the sweep" says where the sweep reads
    // suite state instead (#1930 review E2).
    residue: async () => {
      if (!inputs.base) throw new Error('base unresolved — no merge-base against the integration branch');
      const argv = [path.join(BIN, 'residue.js'), '--base', String(inputs.base), '--integration-branch', String(inputs.baseRef || inputs.integrationBranch), '--scope', 'blast-radius', '--no-suite', '--json'];
      // #1781: a pr-first run's own recorded PR (run-state.json's pr.number,
      // the same read the `pr` probe above uses) is open by design until
      // Phase 4 decides merge/arm/park — excluding it here keeps it off the
      // residue-sweep ledger as an `open` item. local-merge has no recorded
      // PR (inputs.pr is null there), so this appends nothing and the probe
      // behaves exactly as before this change.
      if (inputs.pr !== null) argv.push('--own-pr', String(inputs.pr));
      const { stdout } = await execBounded(deps, 'node', argv, inputs.worktree);
      return JSON.parse(stdout);
    },
    pr: async () => {
      backendOrThrow(); forgeOrThrow(); if (inputs.pr === null) throw new Error('no PR number in run-state.json');
      const { stdout } = await gh(['pr', 'view', String(inputs.pr), '--json', 'state,isDraft,mergeStateStatus,headRefOid,statusCheckRollup,reviewDecision']);
      const view = JSON.parse(stdout);
      // #3469: the rollup alone reads a partial run green — pr-checks.js adds
      // the head-run read and classifies, so the console never re-derives it.
      // `--pr`, not `--run`: --run reads `stale` whenever local HEAD differs
      // from the PR head, which would lose the PR head's own verdict; the
      // console shows the PR head's own verdict.
      let ci;
      try {
        const { stdout: out } = await deps.execFile('node', [path.join(BIN, 'pr-checks.js'), '--pr', String(inputs.pr)], { cwd: inputs.worktree || undefined, ...EXEC_OPTS, timeout: execTimeoutMsFor('node') });
        const lines = String(out).split('\n').map((l) => l.trim()).filter(Boolean);
        ci = JSON.parse(lines[lines.length - 1]);
        if (ci === null || typeof ci !== 'object') throw new Error('pr-checks.js output is not a JSON object');
      } catch (err) {
        ci = { state: 'read-failed', reason: (err && err.message) || String(err) };
      }
      return { ...view, ci };
    },
    // Concurrency-capped (gh-pool.js's DEFAULT_CONCURRENCY) rather than a
    // raw unbounded Promise.all fan-out, so a large multi-spec record list
    // never fires more than a handful of simultaneous `gh issue view` calls
    // at once (`gh`'s own rate limiting). Failure propagation is otherwise
    // unchanged from the old Promise.all: this probe is an audit-only
    // snapshot (`auto-merge-short-circuit.md`/`review-console.md` both
    // render it beside a live label read and never substitute it), so a
    // mid-list `gh` failure aborting the WHOLE field to `ok:false` is the
    // deliberate, correct behavior — the console already treats an
    // `ok:false` recordLabels field as "omit the snapshot line entirely"
    // rather than showing a partial, possibly-misleading label set.
    recordLabels: async () => {
      backendOrThrow(); forgeOrThrow(); recordsOrThrow();
      const results = await runWithConcurrency(inputs.records, async (n) => {
        const { stdout } = await gh(['issue', 'view', String(n), '--json', 'labels']);
        return { n, labels: JSON.parse(stdout).labels.map((l) => l.name) };
      });
      const out = {};
      for (const r of results) {
        if (r instanceof Error) throw r;
        out[r.n] = r.labels;
      }
      return out;
    },
    claim: async () => {
      recordsOrThrow();
      const out = {};
      const gitRunner = (args, opts = {}) => deps.gitRunner(args, { cwd: inputs.worktree, ...opts });
      for (const n of inputs.records) {
        const blob = await deps.readClaimBlob({ gitRunner, ghApi: deps.ghApi }, null, n);
        if (blob.failure) throw new Error(`claim read failed: ${blob.failure}`);
        out[n] = { ...deps.classifyClaimBlob(blob.absent ? null : blob.content, deps.now()), via: blob.via || 'git' };
      }
      return out;
    },
    unblocked: async () => {
      recordsOrThrow();
      const closed = inputs.record;
      if (closed === null) throw new Error('record unresolved');
      backendOrThrow();
      if (inputs.policy.workBackend === 'local-files') return unblockedLocal(inputs, deps, closed);
      forgeOrThrow();
      // #2425/#2538: derive `--repo {host/}owner/repo` ONCE, before any of
      // this probe's three gh invocations (both direct `gh issue list`
      // calls below, and the resolve-blockers.js child spawn) — a GitHub
      // Enterprise remote can't otherwise be inferred by a plain `gh` call
      // the way #2425 already fixed for the child spawn alone. `repoSlug`
      // resolves to bare `owner/repo` on github.com, a true no-op there.
      let remote = null;
      try {
        remote = git(['remote', 'get-url', 'origin']);
      } catch { /* no origin remote — every gh call below falls back to its own cwd-derived default, unchanged */ }
      // #4933: the origin host must carry a positive GitHub signal before gh is
      // handed it. The refusal throws OUTSIDE the catch above (inside it, it
      // would be swallowed and a bare `gh issue list` would hit github.com),
      // before the first gh call, so wrapProbe reports it as the probe's failure.
      const { spec: repoSpec, refusal } = gateOriginRepo(remote, deps.gateDeps);
      if (refusal) throw new Error(refusal);
      const repoArgs = repoSpec ? ['--repo', repoSlug(repoSpec)] : [];
      const { stdout } = await gh(['issue', 'list', '--state', 'open', '--json', 'number,title,body', '--limit', '200', ...repoArgs]);
      const records = JSON.parse(stdout);
      if (inputs.policy.workLinks === 'native') {
        if (!records.length) return [];
        const res = await execBounded(deps, 'node', [path.join(BIN, 'resolve-blockers.js'), records.map((r) => r.number).join(','), ...repoArgs], inputs.worktree);
        const byNumber = JSON.parse(res.stdout.trim());
        // #4793 Decisions Q2/Q5: a foreign ref is stripped before the closed
        // test, and a foreign blocker that is not CLOSED keeps the dependent
        // blocked. A body-declared foreign blocker (`Blocked by owner/name#N`)
        // counts under this mode too; a ref already natively linked is not
        // looked up twice.
        const candidates = records.filter((r) => {
          const e = byNumber[r.number];
          // #6374: a symbolic blocker line keeps the dependent blocked and is never looked up.
          return e && !hasSymbolicBlocker(r.body) && withoutCrossRepoBlockers(e.blockedBy, e.crossRepoBlockers).includes(closed) && !e.openBlocker && !(e.crossRepoBlockers || []).some(foreignBlockerBlocks);
        }).map((r) => ({
          item: r,
          // The empty Map is deliberate: foreignEntries only reshapes the body's refs into entries so
          // bodyOnlyForeign can drop the natively linked ones; dropForeignBlocked looks up the states.
          refs: foreignRefStrings(bodyOnlyForeign(byNumber[r.number].crossRepoBlockers || [], foreignEntries(parseCrossRepoDependencies(r.body || ''), new Map()))),
        }));
        return (await dropForeignBlocked(deps, inputs, repoArgs, candidates)).map(toSummary);
      }
      // work-links: body-text — the same passes unblocked-records.md runs.
      // Pass 1 is `parseDependencies` (the canonical line-anchored `Blocked by
      // #N` parse), pass 2 checks every OTHER blocker is closed too: a
      // dependent still held by a second open blocker is not unblocked, and
      // pass 3 keeps a dependent blocked while a body-declared foreign
      // blocker is open or unreadable (#4793). The foreign ref is stripped
      // before the closed test, because `parseDependencies` only reads
      // `Blocked by #N`.
      const dependents = records
        // #6374: a symbolic blocker line keeps the dependent blocked and is never looked up.
        .filter((r) => !hasSymbolicBlocker(r.body || ''))
        .map((r) => ({ number: r.number, title: r.title, blockedBy: parseDependencies(r.body || ''), foreignRefs: parseCrossRepoDependencies(r.body || '') }))
        .filter((r) => r.blockedBy.includes(closed));
      if (!dependents.length) return [];
      const states = await gh(['issue', 'list', '--state', 'all', '--json', 'number,state', '--limit', '200', ...repoArgs]);
      const stateOf = new Map(JSON.parse(states.stdout).map((i) => [i.number, i.state]));
      const candidates = dependents
        .filter((d) => d.blockedBy.every((b) => b === closed || stateOf.get(b) === 'CLOSED'))
        .map((d) => ({ item: d, refs: d.foreignRefs }));
      return (await dropForeignBlocked(deps, inputs, repoArgs, candidates)).map(toSummary);
    },
  };
}

async function gatherPack({ runDir, cwd = process.cwd(), only = null, deps: overrides = {} } = {}) {
  const deps = { ...defaultDeps(cwd), ...overrides };
  const limit = Number.isFinite(deps.probeTimeoutMs) ? deps.probeTimeoutMs : PROBE_TIMEOUT_MS;
  const t0 = deps.now();
  const inputs = resolveInputs({ runDir, cwd, deps });
  const probes = buildProbes(inputs, deps);
  const names = PROBE_NAMES.filter((n) => !only || only.includes(n));
  const settled = await Promise.all(names.map((n) => wrapProbe(n, withTimeout(probes[n] || (() => { throw new Error(`probe ${n} not implemented`); }), limit), deps.now)));
  const pack = { generatedAt: new Date().toISOString(), durationMs: 0, inputs };
  names.forEach((n, i) => { pack[n] = settled[i]; });
  pack.durationMs = deps.now() - t0;
  return pack;
}

// The run's own record numbers — the `excludeRecords` input the ledger
// predicates above take (`stage-item/ledger.js`'s checkLedgerStatus/settleRow):
// the resolveRecords ladder's records, empty when it is `unavailable`.
function ownRecordNumbers(runDir, worktree) {
  return resolveRecords(defaultDeps(worktree || process.cwd()), runDir, worktree).records;
}

module.exports = {
  gatherPack, resolveInputs, resolveWorktreeBase, wrapProbe, withTimeout, parseLedger, PROBE_NAMES, resolveRecords, headerRecords, closingRecords, memberRecords, worktreeMirror,
  LEDGER_DEFERRED_STAGED_RE, LEDGER_CARRIED_RE, namesRecordReference, isDeferredUnstaged, hasValidDeferReason, ownRecordNumbers, defaultDeps,
};
