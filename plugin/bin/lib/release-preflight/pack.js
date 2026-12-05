'use strict';
// bin/lib/release-preflight/pack.js — the /claude-tweaks:release Step 1 fact
// pack (#2255): engine, last tag, unreleased commits, proposed version, open
// release PR, CI on the tip, a human-edited release PR, hook presence — one
// {ok, value | error} envelope per field, gathered concurrently, each
// degrading only itself (run-directory-fact-packs). Read-only. Every fs, git
// and gh call goes through `deps`. Reuses bin/lib/release-local's commit
// parser and bump precedence by reference — never a second copy.
const fs = require('fs');
const path = require('path');
const { execFile: execFileCb, execFileSync } = require('child_process');
const { promisify } = require('util');
const { conventionalHistory, lastTag } = require('../release-local/commits.js');
const { bumpPart } = require('../release-local/bump.js');
const { readConfig, readBumpFlags, resolveTargets, versionAtRef, MANIFEST_FILE } = require('../release-local/manifest.js');
const { compareVersions, nextVersion } = require('../changelog.js');
const { splitNul } = require('../git-z');
const { resolvePolicyConfig } = require('../policy-schema.js');
const { HELD_CONCLUSIONS } = require('../pr-checks/classify.js');
const { wrapProbe, withTimeout } = require('../wrap-up/pack.js');
const { ghOptions } = require('../repo-resolve.js');
const { readRepoIdentityAsync } = require('../gh-cache/repo-identity');
const { execTimeoutMsFor } = require('../shared-primitives');

const PROBE_NAMES = ['engine', 'lastTag', 'unreleased', 'proposedVersion', 'releasePr', 'ciTip', 'openReleasePrConflict', 'hook'];
const PROBE_TIMEOUT_MS = 60000;
// maxBuffer only: the wall-clock `timeout` is added per spawn through
// execTimeoutMsFor(cmd) (the sync `git` and async execFileAsync runners below).
const EXEC_OPTS = { maxBuffer: 32 * 1024 * 1024 };
const ENGINES = new Set(['pr-first', 'local-merge']);
const CONFIG_SOURCES = new Set(['policy', 'run-config', 'factory']);
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const PR_LIST_LIMIT = 200;
// Only genuine path absence at a ref reads as "no version here" — the same
// split release-local/manifest.js draws, so a bad ref (`invalid object name`)
// degrades the field loudly instead of passing for an unversioned repo.
const PATH_ABSENT_RE = /does not exist|exists on disk, but not in/i;
const HOOK_DISABLED = new Set(['false', 'off', 'none', 'null']);
// Some workflows quote the key ("on":) to dodge YAML 1.1's boolean coercion —
// the same trigger, the same block (re-review of the #2255 fix wave).
const ON_LINE_RE = /^(?:on|"on"|'on'):[ \t]*(.*)$/;
const PUBLISHED_RE = /\bpublished\b/;

// Ruling 10: `hook` reads the workflow's `on:` TRIGGER, never any line that
// says `release:`. The two whole-file regexes this replaced called a job named
// `release` beside the word "published" a release hook (false positive) and
// missed `on: release` and `on: [push, release]` (false negatives, where every
// activity type — published included — fires). A small text scanner, not a
// YAML parser: one `on:` block, its three spellings.
function indentOf(line) { return /^[ \t]*/.exec(line)[0].length; }

function stripComment(value) { return value.replace(/(^|\s+)#.*$/, '').trim(); } // `(^|\s+)`: the key regexes' `[ \t]*` already ate the gap, so a comment can start the value

// The value side of a `release` key in flow form. Empty (a key with no value,
// or the next entry starting) means every activity type; otherwise `published`
// must be among its `types:`.
function releaseValuePublishes(value) {
  const v = value.trim();
  if (v === '' || v.startsWith(',') || v.startsWith('}')) return true;
  const types = /types\s*:\s*\[([^\]]*)\]/.exec(v);
  return types ? PUBLISHED_RE.test(types[1]) : false;
}

// `on: release`, `on: [push, release]`, `on: { release: { types: [published] } }`.
function flowTriggersRelease(inline) {
  if (inline === 'release') return true;
  const list = /^\[(.*)\]$/.exec(inline);
  if (list) return list[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).includes('release');
  const map = /^\{(.*)\}$/.exec(inline);
  const body = map ? map[1] : inline;
  const at = /(^|[{,\s])release\s*:/.exec(body);
  return at ? releaseValuePublishes(body.slice(at.index + at[0].length)) : false;
}

// A `types:` line inside the release sub-block, plus whatever lines are nested
// under it (`types:\n  - published` as well as `types: [published]`).
function subBlockPublishes(sub) {
  const idx = sub.findIndex((l) => /^\s*types\s*:/.test(l));
  if (idx === -1) return false;
  let region = /^\s*types\s*:[ \t]*(.*)$/.exec(sub[idx])[1];
  const typesIndent = indentOf(sub[idx]);
  for (let i = idx + 1; i < sub.length && indentOf(sub[i]) > typesIndent; i += 1) region += `\n${sub[i]}`;
  return PUBLISHED_RE.test(region);
}

function blockTriggersRelease(lines, start, onIndent) {
  const block = [];
  for (let i = start; i < lines.length; i += 1) {
    if (lines[i].trim() === '') continue;
    if (indentOf(lines[i]) <= onIndent) break; // dedent — the on: block ended
    block.push(lines[i]);
  }
  const idx = block.findIndex((l) => /^\s*release\s*:/.test(l));
  if (idx === -1) return false;
  const value = stripComment(/^\s*release\s*:[ \t]*(.*)$/.exec(block[idx])[1]);
  if (value !== '') return releaseValuePublishes(value);
  const releaseIndent = indentOf(block[idx]);
  const sub = [];
  for (let i = idx + 1; i < block.length && indentOf(block[i]) > releaseIndent; i += 1) sub.push(block[i]);
  return sub.length === 0 ? true : subBlockPublishes(sub); // bare `release:` = every activity type
}

function workflowPublishesRelease(text) {
  const lines = String(text).split(/\r?\n/); // CRLF checkouts: `on:\r` never matches ON_LINE_RE's `(.*)$`
  const i = lines.findIndex((l) => ON_LINE_RE.test(l));
  if (i === -1) return false;
  const inline = stripComment(ON_LINE_RE.exec(lines[i])[1]);
  return inline !== '' ? flowTriggersRelease(inline) : blockTriggersRelease(lines, i + 1, indentOf(lines[i]));
}

function defaultDeps(cwd) {
  const execFileAsync = promisify(execFileCb);
  return {
    // EXEC_OPTS' maxBuffer here too, not only on the async runner: `git log --first-parent`
    // over a whole untagged history is the one call that outgrows execFileSync's
    // 1 MB default (this repo's own is ~1.02 MB at 6.121.0), and an ENOBUFS
    // there degrades unreleased, proposedVersion and lastTag together.
    git: (args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...EXEC_OPTS, timeout: execTimeoutMsFor('git'), windowsHide: true }),
    execFileAsync: async (cmd, args, opts = {}) => (await execFileAsync(cmd, args, { cwd, encoding: 'utf8', ...EXEC_OPTS, timeout: execTimeoutMsFor(cmd), ...opts, windowsHide: true })).stdout,
    readFile: (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; } },
    readdir: (p) => { try { return fs.readdirSync(p); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return []; throw e; } },
    now: () => Date.now(),
  };
}

// Ruling 5: a bot is any author identity GitHub renders with a [bot] suffix.
function isBotAuthor(a) {
  if (!a) return false;
  return /\[bot\]$/.test(String(a.login || '')) || /\[bot\]$/.test(String(a.name || '')) || /\[bot\]@users\.noreply\.github\.com$/.test(String(a.email || ''));
}

// Ruling 4 (#3931): release-please's own head branch for THIS integration
// branch (`release-please--branches--{branch}`, or its per-component
// `--components--…` form) selects. The title shape never does — a human PR
// titled "chore: release 1.4.0 …" was picked by it — so RELEASE_TITLE_RE is
// only a warning hint the releasePr probe names when nothing else matched.
const RELEASE_TITLE_RE = /^chore(\([^)]*\))?: release \d/;
function isReleasePr(pr, branch) {
  const head = String(pr.headRefName || '');
  const want = `release-please--branches--${branch}`;
  return Boolean(branch) && (head === want || head.startsWith(`${want}--components--`));
}

function policyString(entry) {
  const v = entry && entry.value;
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

// _shared/integration-branch.md's rank 5 (git-inference), for this consumer's
// fallback when rank 3 (the `integration-branch` policy key) is unset: the
// remote-tracking symbolic ref set up by an ordinary clone, then `git remote
// show origin`'s "HEAD branch:" line as a second try when the symbolic ref
// was never set locally. Never a literal `'main'` (#2422) — an unresolved
// result here is a real preamble failure, not a guess.
function resolveDefaultBranch(deps) {
  try {
    const ref = deps.git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).trim();
    const name = ref.replace(/^origin\//, '');
    if (name) return name;
  } catch { /* not set locally — try the next source */ }
  try {
    const out = deps.git(['remote', 'show', 'origin']);
    const m = /HEAD branch:\s*(\S+)/.exec(out);
    if (m && m[1] && m[1] !== '(unknown)') return m[1];
  } catch { /* no remote, or offline — try the last resort below */ }
  // Last resort only, never tried ahead of the two origin-derived reads above:
  // integration-branch.md's own anti-pattern warning against trusting "the
  // branch the main checkout currently has checked out" (a concurrent session
  // can switch it underfoot) applies with full force here, so this is reached
  // only when there is no `origin` at all to read instead — a repo with no
  // remote has no other signal, and the rank-5 ladder's own rule for that case
  // ("only one resolves → use it") sanctions falling through to it.
  try {
    const name = deps.git(['branch', '--show-current']).trim();
    if (name) return name;
  } catch { /* not even a branch to fall back to */ }
  return null;
}

function memo(fn) {
  let p;
  return () => { if (p === undefined) p = Promise.resolve().then(fn); return p; };
}

// The preamble every probe depends on — policy, root, branch, tip ref — plus
// the probe table itself. Separated from gatherReleasePreflight so that a
// failure here can be caught once and turned into a degraded envelope per
// probe (ruling 13): the pack is still produced, every field says
// `preamble failed: …`, and nobody reads a half-resolved context.
//
// `root`, when the caller already resolved it (the CLI's own exit-3 check runs
// `git rev-parse --show-toplevel` before any run-dir handling), is used as-is —
// one rev-parse per process rather than the same spawn twice. `runDir`, when
// the CLI resolved one, is where a run's pinned config.yml overrides policy.yml
// — the same precedence every other consumer of resolvePolicyConfig honours.
// `cwd` is the directory deps.execFileAsync runs gh in; ghOptions (#4505's GH_HOST
// seam) resolves the host from the same one.
function prepare({ deps, rootArg, runDir, cwd }) {
  const gitForPolicy = rootArg
    ? (args) => (args.join(' ') === 'rev-parse --show-toplevel' ? `${rootArg}\n` : deps.git(args))
    : deps.git;
  // deps.env (optional; resolvePolicyConfig defaults it to the inherited environment) locates the factory layer (#6006).
  const { root, result: policy } = resolvePolicyConfig({ git: gitForPolicy, readFile: deps.readFile, runDir, keys: ['integration-model', 'integration-branch', 'release-hook'], env: deps.env });
  const branch = policyString(policy['integration-branch']) || resolveDefaultBranch(deps);
  if (!branch) throw new Error('integration branch unresolved: no integration-branch policy key, and origin/HEAD could not be determined');
  let tipRef = `refs/heads/${branch}`;
  try { deps.git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]); tipRef = `origin/${branch}`; } catch { /* no remote-tracking ref: read the local branch */ }

  // Ruling 2: an explicitly configured value only — a guessed engine is exactly
  // what AC 6 forbids. Any of the three config sources counts: a run's pinned
  // config.yml is as explicit as policy.yml, and it is what the rest of the run
  // obeys; a factory pin (#6006) is configured too, only below the repository's.
  const engineEntry = policy['integration-model'];
  const engine = engineEntry && CONFIG_SOURCES.has(engineEntry.source) && ENGINES.has(engineEntry.value) ? engineEntry.value : null;
  const needEngine = () => { if (!engine) throw new Error('engine unresolved'); return engine; };

  // Ruling 12: the base is derived exactly as the release engines derive it —
  // the highest strict `v*` tag (a tag off the first-parent chain counts),
  // the manifest version at tipRef, and the first-parent tag. `git show` is
  // the reader, so the base describes the ref the pack reports on, not the
  // working tree. A path that is absent at that ref reads as "no version"; any
  // other git error (a bad ref) propagates and degrades the field.
  // Memoized per path: readConfig (via manifestVersion, inside versionBase)
  // and readBumpFlags both read CONFIG_FILE at the same tipRef moments apart
  // — cache the `git show` result rather than spawning it twice. Only a
  // resolved result (including the path-absent `null`) is cached; a
  // propagating error re-spawns on the next call, same as before.
  const showAtTipCache = new Map();
  const showAtTip = (p) => {
    if (showAtTipCache.has(p)) return showAtTipCache.get(p);
    let result;
    try {
      result = deps.git(['show', `${tipRef}:${p}`]);
    } catch (err) {
      if (PATH_ABSENT_RE.test(String(err.message || err))) { result = null; } else { throw err; }
    }
    showAtTipCache.set(p, result);
    return result;
  };
  // #2791: java/ruby/dotnet's glob targets (`*.gemspec`, `*.csproj` — the
  // filename varies per repo) need a root listing to resolve, same as
  // release-local.js's own `listRoot`. This probe reads at `tipRef`, not the
  // working tree, so the listing is `git ls-tree` at that ref, not `readdir`.
  // Memoized once — the tree at a given tipRef never changes mid-gather.
  let rootAtTipCache = null;
  const listRootAtTip = () => {
    if (rootAtTipCache) return rootAtTipCache;
    try {
      rootAtTipCache = splitNul(deps.git(['ls-tree', '--name-only', '-z', '--end-of-options', tipRef]));
    } catch {
      rootAtTipCache = [];
    }
    return rootAtTipCache;
  };
  const manifestVersion = () => {
    const config = readConfig(showAtTip);
    if (config) return versionAtRef(resolveTargets(config, { listRoot: listRootAtTip }), showAtTip);
    const raw = showAtTip(MANIFEST_FILE);
    if (raw === null) return null;
    // F11: a hand-broken manifest is "no version here", not a thrown probe.
    try {
      const value = JSON.parse(raw)['.'];
      return SEMVER_RE.test(String(value || '')) ? value : null;
    } catch { return null; }
  };
  const highestTagVersion = () => {
    let tip = null;
    for (const line of deps.git(['tag', '-l', 'v*']).split('\n')) {
      const v = line.trim().replace(/^v/, '');
      if (SEMVER_RE.test(v) && (!tip || compareVersions(v, tip) > 0)) tip = v;
    }
    return tip;
  };
  const versionBase = (lastTag) => {
    const candidates = [
      { baseSource: 'tag', base: highestTagVersion() },
      { baseSource: 'manifest', base: manifestVersion() },
      { baseSource: 'first-parent-tag', base: lastTag ? lastTag.replace(/^v/, '') : null },
    ];
    let best = null;
    for (const candidate of candidates) {
      if (!candidate.base || !SEMVER_RE.test(candidate.base)) continue;
      if (!best || compareVersions(candidate.base, best.base) > 0) best = candidate;
    }
    if (!best) throw new Error(`no version base resolvable (no v* tag, no manifest at ${tipRef})`);
    return best;
  };

  // A field that depends on another field's work names that dependency in its
  // error (`engine unresolved`'s convention), so a degraded pack never reads as
  // if the dependent probe itself is what broke.
  const dependency = async (name, fn) => {
    try { return await fn(); } catch (err) { throw new Error(`${name} unresolved: ${String((err && err.message) || err)}`); }
  };

  // #2954: under `pr-first`, release-please (the engine) considers every
  // commit reachable from the tip, not just the first-parent spine — a
  // GitHub-default `--no-ff` PR merge otherwise hides its branch's
  // conventional commits behind one unconventional merge subject, so
  // `unreleased`/`proposedVersion` disagree with the engine that actually
  // decides the bump. `local-merge` keeps the first-parent walk, matching
  // release-local.js's own engine. `needEngine()` throws when the engine is
  // unresolved; `dependency('history', fn)` below is what turns that into an
  // `engine unresolved`-naming degradation rather than crashing the probe
  // outright (ruling: "A field that depends on another field's work names
  // that dependency in its error").
  //
  // `lastTag` alone stays engine-independent: `conventionalHistory`'s own
  // `lastTag` lookup (`git tag --merged`) never reads `--first-parent` either
  // way, and AC 6 requires `lastTag` to keep resolving when the engine is
  // unresolved (an unrelated preamble fact). `tagOnly` recomputes just that
  // tag lookup, sharing the `dependency('history', …)` error-naming
  // convention so a `tag --merged` failure still reads identically on every
  // one of the three fields below, matching the pre-#2954 shape.
  const tagOnly = memo(() => ({ lastTag: lastTag(deps.git, tipRef) }));
  const history = memo(() => conventionalHistory(deps.git, tipRef, needEngine() === 'pr-first' ? { firstParent: false } : {}));
  const historyOf = () => dependency('history', history);
  const releasePr = memo(async () => {
    if (needEngine() === 'local-merge') return 'none';
    const prListArgs = ['pr', 'list', '--state', 'open', '--limit', String(PR_LIST_LIMIT), '--json', 'number,state,mergeable,headRefName,title'];
    const prs = JSON.parse(await deps.execFileAsync('gh', prListArgs, ghOptions(prListArgs, { cwd })));
    const matches = prs.filter((p) => isReleasePr(p, branch));
    if (matches.length > 1) throw new Error(`release PR search inconclusive: ${matches.length} open PRs on release-please--branches--${branch} heads (#${matches.map((p) => p.number).join(', #')})`);
    const pr = matches[0];
    // A miss on a full page is not "there is no release PR" — the release PR
    // may simply be off the end of the page. Say so rather than reporting a
    // clean `none` the skill would act on.
    if (!pr && prs.length >= PR_LIST_LIMIT) throw new Error(`release PR search inconclusive: more than ${PR_LIST_LIMIT} open PRs`);
    const titleOnly = prs.find((p) => RELEASE_TITLE_RE.test(String(p.title || '')));
    if (!pr && titleOnly) throw new Error(`release PR not identified: #${titleOnly.number} has a release title but head ${titleOnly.headRefName}, not release-please--branches--${branch}`);
    return pr ? { number: pr.number, state: pr.state, mergeable: pr.mergeable, headRefName: pr.headRefName, title: pr.title } : 'none';
  });

  const probes = {
    engine: () => { if (!engine) throw new Error('integration-model unresolved'); return engine; },
    lastTag: async () => {
      const { lastTag: tag } = await dependency('history', tagOnly);
      if (!tag) throw new Error(`no v* tag reachable from ${tipRef}`);
      return { tag, version: tag.replace(/^v/, ''), tipRef };
    },
    unreleased: async () => {
      const { lastTag, commits } = await historyOf();
      return { since: lastTag, tipRef, commits: commits.map((c) => ({ sha: c.sha, type: c.type, scope: c.scope, breaking: c.breaking, breakingNote: c.breakingNote, subject: c.subject, description: c.description, unconventional: c.unconventional, fixes: c.fixes, refs: c.refs })) };
    },
    proposedVersion: async () => {
      const { lastTag, commits } = await historyOf();
      // The none/not-none question never depends on the pre-major bump flags
      // below (breaking/feat/fix presence alone decides it) — check it first,
      // bare, so a malformed release-please-config.json never shadows a
      // correct "nothing to release" with a manifest-read error instead.
      if (bumpPart(commits) === 'none') throw new Error(`nothing to release: ${commits.length} commit(s) since ${lastTag || 'the first commit'}, none feat/fix/breaking`);
      const { base, baseSource } = versionBase(lastTag);
      // #2327: preMajor + the config's own bump-minor-pre-major/
      // bump-patch-for-minor-pre-major flags soften the precedence while the
      // base is still 0.x — see bin/lib/release-local/bump.js's own comment.
      const preMajor = /^0\./.test(base);
      const { bumpMinorPreMajor, bumpPatchForMinorPreMajor } = readBumpFlags(showAtTip);
      const part = bumpPart(commits, { preMajor, bumpMinorPreMajor, bumpPatchForMinorPreMajor });
      return { version: nextVersion(base, part), part, base, baseSource, preMajor, bumpMinorPreMajor, bumpPatchForMinorPreMajor, tipRef };
    },
    releasePr,
    // Ruling 11: GitHub is asked for the BRANCH by name, so it resolves its own
    // tip — this pack never fetches, so the local origin/{branch} ref may trail
    // it. The skew is recorded (`localSha`/`headSha`/`tipBehind`) rather than
    // silently read as the tip, and a commit with more check runs than one page
    // holds says so (`truncated`) instead of reporting a partial count as whole.
    ciTip: async () => {
      if (needEngine() === 'local-merge') return 'n/a';
      const localSha = deps.git(['rev-parse', tipRef]).trim();
      const { nameWithOwner, url } = await readRepoIdentityAsync({
        run: (args) => deps.execFileAsync('gh', args, ghOptions(args, { cwd })), cwd, env: deps.env,
      });
      // #3931: `gh repo view` reads origin's host, but a bare `gh api repos/…`
      // goes to github.com — so an Enterprise origin's host rides along as
      // --hostname, unless an exported GH_HOST already names one (it wins).
      let host = null;
      try { host = new URL(url).host; } catch { /* no url: gh's default host */ }
      const hostArgs = host && host !== 'github.com' && !String((deps.env || process.env).GH_HOST || '').trim() ? ['--hostname', host] : [];
      // per_page belongs in the query string, not in `-f`: any -f/-F parameter
      // flips `gh api` to POST, and this endpoint answers a POST with 404 (seen
      // live against this repo before the switch). Every sibling call site in
      // the repo spells a GET parameter the same way.
      const runsArgs = ['api', `repos/${nameWithOwner}/commits/${branch}/check-runs?per_page=100`, ...hostArgs];
      const runs = JSON.parse(await deps.execFileAsync('gh', runsArgs, ghOptions(runsArgs, { cwd })));
      const list = runs.check_runs || [];
      const counts = { total: runs.total_count || 0, success: 0, failure: 0, pending: 0 };
      for (const r of list) {
        // A held conclusion (cancelled, action_required, stale) verified nothing: the remedy is a rerun, so it reads pending, never failure (#3467's family rule).
        if (r.status !== 'completed' || HELD_CONCLUSIONS.includes(String(r.conclusion || '').toUpperCase())) counts.pending += 1;
        else if (r.conclusion === 'success' || r.conclusion === 'skipped' || r.conclusion === 'neutral') counts.success += 1;
        else counts.failure += 1;
      }
      const shaArgs = ['api', `repos/${nameWithOwner}/commits/${branch}`, '--jq', '.sha', ...hostArgs];
      const headSha = list.length && list[0].head_sha
        ? String(list[0].head_sha)
        : (await deps.execFileAsync('gh', shaArgs, ghOptions(shaArgs, { cwd }))).trim();
      let state;
      if (counts.total === 0) state = 'none';
      else if (counts.failure) state = 'failure';
      else if (counts.pending) state = 'pending';
      else state = 'success';
      return { ref: branch, headSha, localSha, tipBehind: headSha !== localSha, state, ...counts, truncated: counts.total > list.length };
    },
    // ANY human-authored commit on the branch is a human edit — release-please
    // force-pushes its own commit on top of one it did not write, so the last
    // commit alone decides nothing. Authorship GitHub did not return is
    // unknown, and a degraded field says so rather than guessing `true`.
    openReleasePrConflict: async () => {
      const pr = await dependency('releasePr', releasePr);
      if (pr === 'none') return false;
      const prViewArgs = ['pr', 'view', String(pr.number), '--json', 'commits'];
      const { commits } = JSON.parse(await deps.execFileAsync('gh', prViewArgs, ghOptions(prViewArgs, { cwd })));
      const list = commits || [];
      if (list.some((c) => !c.authors || !c.authors.length)) throw new Error('release PR commit authorship unavailable');
      return !list.every((c) => c.authors.every(isBotAuthor));
    },
    hook: () => {
      if (needEngine() === 'local-merge') {
        const v = policyString(policy['release-hook']);
        return v !== null && !HOOK_DISABLED.has(v.toLowerCase());
      }
      const dir = path.join(root, '.github', 'workflows');
      return deps.readdir(dir).filter((f) => /\.ya?ml$/.test(f)).some((f) => workflowPublishesRelease(deps.readFile(path.join(dir, f)) || ''));
    },
  };

  return { branch, tipRef, probes };
}

async function gatherReleasePreflight({ cwd = process.cwd(), only = null, deps: overrides = {}, root: rootArg = null, runDir = null } = {}) {
  const deps = { ...defaultDeps(cwd), ...overrides };
  const limit = Number.isFinite(deps.probeTimeoutMs) ? deps.probeTimeoutMs : PROBE_TIMEOUT_MS;
  const t0 = deps.now();
  const names = PROBE_NAMES.filter((n) => !only || only.includes(n));
  let context;
  try {
    context = prepare({ deps, rootArg, runDir, cwd });
  } catch (err) {
    // Ruling 13: the preamble is inside the envelope discipline. Every probe
    // degrades with the same cause and the pack is still written (exit 0) with
    // branch/tipRef null — a consumer reads a fact pack that says what failed,
    // not a stack trace instead of a file.
    const failed = () => { throw new Error(`preamble failed: ${String((err && err.message) || err)}`); };
    context = { branch: null, tipRef: null, probes: Object.fromEntries(names.map((n) => [n, failed])) };
  }
  const pack = { generatedAt: new Date(t0).toISOString(), branch: context.branch, tipRef: context.tipRef };
  const results = await Promise.all(names.map((n) => wrapProbe(n, withTimeout(context.probes[n], limit), deps.now)));
  names.forEach((n, i) => { pack[n] = results[i]; });
  pack.durationMs = deps.now() - t0;
  return pack;
}

module.exports = { PROBE_NAMES, defaultDeps, isBotAuthor, isReleasePr, gatherReleasePreflight };
