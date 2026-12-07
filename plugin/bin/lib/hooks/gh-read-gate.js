// bin/lib/hooks/gh-read-gate.js — the PreToolUse hook's list of typed `gh` reads (#6727).
//
// typedReads(command, { cwd, env, platform, homeDir }) returns one { url, api, detail } per typed gh
// read in a Bash command, in command order, with `watch: true` added for a watch command (`gh run watch`,
// and `gh pr checks` holding `--watch` or `--watch=<a true value>` before `--` and not as a flag's
// value). When a -R/--repo or the call's own GH_REPO= prefix names the repository, a `gh pr checks` gets
// `otherRepo: true` (bin/wait-for.js's ci --pr reads the session's repository), and so does a `gh run watch`
// off github.com; a `gh run watch` on github.com gets `waitRepo: '<owner>/<name>'` (ci --run takes --repo).
// The list is closed: TYPED_READS below, plus `gh api <path>` with no write method and no body field, and
// `gh api graphql` whose `query=` value is readable from the text and holds no `mutation`.
// Any other gh command, a `gh api` call with a write method or a body field, and a graphql call whose
// query is unreadable or holds `mutation` return nothing and run untouched. `gh search …` stays
// off the list: it spends GitHub's separate search budget, which the wire's `api` cannot name (docs/hooks.md lists it as knowingly uncounted).
//
// Each segment is read with git-command.js's own walk (forEachCommandSegment, commandWord,
// dropRedirections), as ghPrLifecycleCalls reads it: the command word past assignments, prefix words
// and redirections, its basename case-folded with `.exe` stripped. `{o}/{r}` come from -R/--repo (the
// positional of `gh repo view`), else GH_REPO (the call's own literal prefix over `env`), else the
// origin of the cwd the walk holds for that segment (`cd other && gh pr view 5` reads `other`'s), through
// gh-cache/store.js's repoKey, which reads `git remote get-url origin` and never calls gh. `{base}` is
// restUrl's base for the host from --hostname, else GH_HOST, else the repository key's (a host-qualified
// -R or GH_REPO keeps its own host over GH_HOST); a full `https://…` api endpoint is used as is. When no
// repository resolves (no origin and no -R or GH_REPO, a cwd the walk lost, a GH_REPO/GH_HOST prefix whose
// value the text cannot show), the command is left alone. The URL is for counting only: a typed read is
// never answered from the hub. The `api` column is the budget gh itself spends (measured with
// GH_DEBUG=api, the user's planning decision), not the URL's kind.
//
// typedReads is pure apart from repoKey's origin read: it never spawns gh and never touches the agent
// socket (checkGhReadGate, below, is what asks the agent). The repository modules load only once a
// segment is a gh read on the list. `env` is the hook context's and is required (a hook-only helper;
// ctxLib.assertEnvObject).
'use strict';
const path = require('path');
const ctxLib = require('./context');
const { GH_READ_GROUPS, forEachCommandSegment, commandWord, dropRedirections, keepLost } = require('./git-command');

// The longest hold the hook may impose on a slowed typed read: docs/hooks.md's `## GitHub read gate`
// → `### Measured: hook holds and socket reach` records `MAX_HOOK_HOLD_MS = 60000`, the longest hold
// that was safe for a top-level session, a Task-dispatched subagent and a headless `claude -p`.
const MAX_HOOK_HOLD_MS = 60000;

const REPO_FLAGS = ['-R', '--repo'];
const OUTPUT_FLAGS = ['-q', '--jq', '--json', '-t', '--template'];
const LIST_FLAGS = ['-L', '--limit', '-S', '--search', '-s', '--state', '-l', '--label', '-a', '--assignee', '-A', '--author'];

// The typed reads other than `gh api`. `path` follows `repos/{o}/{r}`; `arg` is what the first positional
// is: a `number` (appended when it reads as one, `#5` included; any other selector asks the URL without
// it), a release `tag`, or the `repo` itself. `flags` are the value flags gh takes for that command, so
// a flag's value is never read as the positional.
const TYPED_READS = Object.freeze([
  { group: 'issue', verb: 'view', api: 'graphql', path: 'issues', arg: 'number', flags: [...REPO_FLAGS, ...OUTPUT_FLAGS] },
  { group: 'issue', verb: 'list', api: 'graphql', path: 'issues', arg: null, flags: [...REPO_FLAGS, ...OUTPUT_FLAGS, ...LIST_FLAGS, '--app', '--mention', '-m', '--milestone', '--type'] },
  { group: 'pr', verb: 'view', api: 'graphql', path: 'pulls', arg: 'number', flags: [...REPO_FLAGS, ...OUTPUT_FLAGS] },
  { group: 'pr', verb: 'checks', api: 'graphql', path: 'pulls', arg: 'number', flags: [...REPO_FLAGS, ...OUTPUT_FLAGS, '-i', '--interval'] },
  { group: 'pr', verb: 'diff', api: 'graphql', path: 'pulls', arg: 'number', flags: [...REPO_FLAGS, '--color', '-e', '--exclude'] },
  { group: 'pr', verb: 'list', api: 'graphql', path: 'pulls', arg: null, flags: [...REPO_FLAGS, ...OUTPUT_FLAGS, ...LIST_FLAGS, '--app', '-B', '--base', '-H', '--head'] },
  { group: 'run', verb: 'list', api: 'rest', path: 'actions/runs', arg: null, flags: [...REPO_FLAGS, ...OUTPUT_FLAGS, '-L', '--limit', '-b', '--branch', '-c', '--commit', '--created', '-e', '--event', '-s', '--status', '-u', '--user', '-w', '--workflow'] },
  { group: 'run', verb: 'view', api: 'rest', path: 'actions/runs', arg: 'number', flags: [...REPO_FLAGS, ...OUTPUT_FLAGS, '-a', '--attempt', '-j', '--job'] },
  { group: 'run', verb: 'watch', api: 'rest', path: 'actions/runs', arg: 'number', flags: [...REPO_FLAGS, '-i', '--interval'] },
  { group: 'repo', verb: 'view', api: 'graphql', path: '', arg: 'repo', flags: [...OUTPUT_FLAGS, '-b', '--branch'] },
  { group: 'label', verb: 'list', api: 'graphql', path: 'labels', arg: null, flags: [...REPO_FLAGS, ...OUTPUT_FLAGS, '-L', '--limit', '-S', '--search', '--order', '--sort'] },
  { group: 'release', verb: 'view', api: 'rest', path: 'releases', arg: 'tag', flags: [...REPO_FLAGS, ...OUTPUT_FLAGS] },
  { group: 'release', verb: 'list', api: 'rest', path: 'releases', arg: null, flags: [...REPO_FLAGS, ...OUTPUT_FLAGS, '-L', '--limit', '-O', '--order'] },
].map((row) => Object.freeze({ ...row, detail: `${row.group} ${row.verb}`, flags: Object.freeze(row.flags) })));

// `gh api`'s value flags, skipped when finding the path; the body flags among them also make a REST
// call a write (gh then defaults to POST), and are where a graphql query is read from.
const API_FLAGS = Object.freeze(['-H', '--header', '-X', '--method', '-q', '--jq', '-t', '--template', '--cache', '--hostname', '-p', '--preview', '-f', '-F', '--field', '--raw-field', '--input']);
const API_BODY_FLAGS = Object.freeze(['-f', '-F', '--field', '--raw-field', '--input']);
const API_QUERY_FLAGS = Object.freeze(['-f', '-F', '--field', '--raw-field']);
const MUTATION_RE = /\bmutation\b/i;

// pflag's reading of the words after the subcommand: each value flag in `valueFlags` as { name, value,
// at } (`at` the index of the word that holds the value), and the positionals in order (`positionalAt` their indices). A long flag
// takes `--name=value` or the next word; a short cluster's first value letter takes the rest of the
// cluster (one leading `=` dropped) or, when nothing is left, the next word. `--` ends the flags.
function readArgs(words, valueFlags) {
  const flags = [];
  const positionals = [];
  const positionalAt = [];
  const positional = (i) => { positionals.push(words[i]); positionalAt.push(i); };
  for (let i = 0; i < words.length; i += 1) {
    const a = words[i];
    if (a === '--') { for (let j = i + 1; j < words.length; j += 1) positional(j); break; }
    if (a === '-' || !a.startsWith('-')) { positional(i); continue; }
    let name;
    let glued = '';
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      name = eq === -1 ? a : a.slice(0, eq);
      if (eq !== -1) glued = `=${a.slice(eq + 1)}`;
    } else {
      const k = [...a.slice(1)].findIndex((c) => valueFlags.includes(`-${c}`));
      if (k === -1) continue;
      name = `-${a[1 + k]}`;
      glued = a.slice(2 + k);
    }
    if (!valueFlags.includes(name)) continue;
    if (glued !== '') flags.push({ name, value: glued.replace(/^=/, ''), at: i });
    else { flags.push({ name, value: i + 1 < words.length ? words[i + 1] : '', at: i + 1 }); i += 1; }
  }
  return { flags, positionals, positionalAt };
}

const lastValue = (flags, names) => {
  const hit = flags.filter((f) => names.includes(f.name)).pop();
  return hit ? hit.value : null;
};

// A word whose value is exactly what was typed: no expansion (`$`, a backtick) outside single quotes or
// an escape, no unquoted glob character, no stray quote (tokenize's span kinds: b bare, e escaped,
// s single-quoted, d double-quoted, x stray).
function literalWord(raw, kinds) {
  if (typeof raw !== 'string' || typeof kinds !== 'string' || kinds.length !== raw.length) return false;
  for (let j = 0; j < raw.length; j += 1) {
    const k = kinds[j];
    if (k === 'x') return false;
    const c = raw[j];
    if ((c === '$' || c === '`') && k !== 's' && k !== 'e') return false;
    if ((c === '*' || c === '?' || c === '[') && k === 'b') return false;
  }
  return true;
}

// restUrl's base rule, one copy in gh-cache/conditional-get.js, required where it is used (the lazy-load posture).
const restBase = (host) => require('../gh-cache/conditional-get').restBase(host);

// `gh api …`: { url, api, detail } or null. `words` follow `api`; `literal(i)` says whether word i is a
// single literal token; `key` is the resolved repository ({ host, owner, name }), `hostFor()` the base's host.
function apiRead(words, literal, hostFor, key) {
  const { flags, positionals, positionalAt } = readArgs(words, API_FLAGS);
  const endpoint = positionals[0];
  // An endpoint the text cannot show (`gh api "$EP"`) names no URL to count.
  if (endpoint === undefined || !literal(positionalAt[0])) return null;
  if (endpoint === 'graphql') {
    // Readable only through a single literal `query=` token after a field flag; `--input` and `-F query=@file`
    // read the query from a file the text does not show.
    if (flags.some((f) => f.name === '--input')) return null;
    const queries = flags.filter((f) => API_QUERY_FLAGS.includes(f.name) && f.value.startsWith('query='));
    if (!queries.length) return null;
    for (const q of queries) {
      if (!literal(q.at)) return null;
      if ((q.name === '-F' || q.name === '--field') && q.value.startsWith('query=@')) return null;
      if (MUTATION_RE.test(q.value)) return null;
    }
    return { url: `${restBase(hostFor())}/graphql`, api: 'graphql', detail: 'api graphql' };
  }
  if (flags.some((f) => API_BODY_FLAGS.includes(f.name))) return null;
  const method = lastValue(flags, ['-X', '--method']);
  if (method !== null && method.toUpperCase() !== 'GET') return null;
  const expanded = endpoint.replace(/\{owner\}/g, key.owner).replace(/\{repo\}/g, key.name);
  // gh accepts a full URL as the endpoint and sends it as is.
  // gh's own check is case-sensitive: `HTTPS://…` is a path under the API root to it, and so here.
  if (/^https?:\/\//.test(expanded)) return { url: expanded, api: 'rest', detail: 'api' };
  return { url: `${restBase(hostFor())}/${expanded.replace(/^\//, '')}`, api: 'rest', detail: 'api' };
}

// The values gh's flag parser (strconv.ParseBool) reads as true, compared case-folded.
const TRUE_WORDS = new Set(['1', 't', 'true']);

// Whether a listed read watches: every `gh run watch`, and `gh pr checks` whose words before `--` hold
// `--watch` or `--watch=<a true value>` as a word no value flag took (readArgs's `at`).
function isWatch(row, words, flags) {
  if (row.group === 'run' && row.verb === 'watch') return true;
  if (row.group !== 'pr' || row.verb !== 'checks') return false;
  const values = new Set(flags.map((f) => f.at));
  for (let i = 0; i < words.length; i += 1) {
    if (values.has(i)) continue;
    if (words[i] === '--') return false;
    if (words[i] === '--watch') return true;
    if (words[i].startsWith('--watch=') && TRUE_WORDS.has(words[i].slice('--watch='.length).toLowerCase())) return true;
  }
  return false;
}

// The reads a refusal or the hint can point at bin/wait-for.js.
const waitable = (row) => (row.group === 'pr' && row.verb === 'checks') || (row.group === 'run' && row.verb === 'watch');

// Whether `spec` passes pr-state.js's splitRepo as an owner/name pair (no host).
function isOwnerName(spec) {
  try { return require('../gh-cache/pr-state').splitRepo(spec).host === null; } catch { return false; }
}

// A listed group read: { url, api, detail } (plus watch: true for a watch command; for a waitable read whose
// repository the command names, waitRepo: '<owner>/<name>' for a `gh run watch` on github.com, else
// otherRepo: true) or null. `prefixRepo` says the call's own GH_REPO=
// prefix set the repository.
function groupRead(row, words, hostFor, keyOf, ownRepo, prefixRepo) {
  const { flags, positionals } = readArgs(words, row.flags);
  const first = positionals[0];
  const explicit = row.arg === 'repo' ? (first !== undefined ? first : null) : lastValue(flags, REPO_FLAGS);
  const named = explicit !== null && Boolean(explicit.trim());
  const key = keyOf(named ? explicit : ownRepo);
  if (!key) return null;
  let tail = row.path ? `/${row.path}` : '';
  if (row.arg === 'number') {
    const n = first === undefined ? null : /^#?(\d+)$/.exec(first);
    if (n) tail += `/${n[1]}`;
  } else if (row.arg === 'tag') {
    tail += first === undefined ? '/latest' : `/tags/${encodeURIComponent(first)}`;
  }
  const host = hostFor(key);
  const read = { url: `${restBase(host)}/repos/${key.owner}/${key.name}${tail}`, api: row.api, detail: row.detail };
  if (isWatch(row, words, flags)) read.watch = true;
  if (waitable(row) && (named || prefixRepo)) {
    // wait-for.js's ci --run takes --repo <owner>/<name> and pins github.com for it; ci --pr takes no --repo.
    if (row.group === 'run' && host === 'github.com' && isOwnerName(`${key.owner}/${key.name}`)) read.waitRepo = `${key.owner}/${key.name}`;
    else read.otherRepo = true;
  }
  return read;
}

function typedReads(command, { cwd, env, platform = process.platform, homeDir } = {}) {
  ctxLib.assertEnvObject(env, 'typedReads');
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const reads = [];
  let repoLib = null;
  const cwdKeys = new Map(); // one origin read per cwd per command
  let segStart = 0; // where the current segment's first visit pushes its read
  forEachCommandSegment(String(command || ''), cwd, (tokens, effCwd, quoting, again) => {
    // The walk visits a segment once per cwd it may run in (after `{ cd x; }` or `cd x || …`), each repeat
    // right after the first, and the later visit is the cwd past the cd. Bash runs the command once, there
    // when the cd succeeded (bash 3.2 and 5 run `{ cd x; }; gh pr view 5` and `cd x || true; gh pr view 5`
    // in x), so a repeat visit's read replaces the first visit's. A repeat visit with no read drops it when
    // that visit's directory exists (the cd there succeeds, and gh reads that directory's repository, or
    // none), and keeps it when the directory is missing (the cd fails and gh runs where the shell was) or
    // the walk cannot name it. A symlink is followed, as cd follows it: a dangling one is missing.
    if (!again) segStart = reads.length;
    let dir = null;
    const exists = (p) => {
      const leaf = repoLib.lstatType(p).type;
      return leaf === 'symlink' ? repoLib.resolveLeaf(p).state === 'resolved' : leaf !== 'missing';
    };
    const settle = (read) => {
      const had = again && reads.length > segStart;
      if (read) {
        if (had) reads[segStart] = read;
        else reads.push(read);
      } else if (had && dir !== null && exists(dir)) {
        reads.splice(segStart, 1);
      }
    };
    const lead = commandWord(tokens, quoting, effCwd);
    if (lead.index === -1) return;
    const from = lead.index;
    // dropRedirections run over the token indices, so each kept word keeps its raw spelling and span kinds.
    const kept = dropRedirections(tokens.slice(from).map((_, i) => from + i), {
      raw: quoting.raw.slice(from), leadQuoted: quoting.leadQuoted.slice(from), spanKinds: quoting.spanKinds.slice(from),
    });
    const words = kept.map((i) => tokens[i]);
    if (words.length < 2 || pathImpl.basename(words[0]).toLowerCase().replace(/\.exe$/, '') !== GH_READ_GROUPS.program) return;
    const group = words[1];
    if (!GH_READ_GROUPS.groups.includes(group)) return;
    const row = group === 'api' ? null : TYPED_READS.find((r) => r.group === group && r.verb === words[2]);
    if (group !== 'api' && !row) return;
    const literal = (i) => i < kept.length && literalWord(quoting.raw[kept[i]], quoting.spanKinds[kept[i]]);
    // The call's own literal GH_REPO=/GH_HOST= prefix lies over the hook env; one the text cannot show
    // leaves the repository unknown.
    const segEnv = { ...env };
    for (let i = 0; i < from; i += 1) {
      const m = /^(GH_REPO|GH_HOST)=/.exec(quoting.raw[i] || '');
      if (!m) continue;
      if (!literalWord(quoting.raw[i], quoting.spanKinds[i])) return;
      segEnv[m[1]] = tokens[i].slice(m[1].length + 1);
    }
    if (!repoLib) {
      const store = require('../gh-cache/store');
      const repoResolve = require('../repo-resolve');
      const pathGuard = require('../path-guard');
      repoLib = { repoKey: store.repoKey, ghHostIn: repoResolve.ghHostIn, normalizeHost: repoResolve.normalizeHost, lstatType: pathGuard.lstatType, resolveLeaf: pathGuard.resolveLeaf };
    }
    dir = !lead.unprovable && typeof lead.dir === 'string' && pathImpl.isAbsolute(lead.dir) ? lead.dir : null;
    const keyOf = (spec) => {
      let key;
      if (spec) key = repoLib.repoKey({ repo: spec, env: segEnv });
      else if (dir === null) key = null;
      else if (!segEnv.GH_REPO && cwdKeys.has(dir)) key = cwdKeys.get(dir);
      else {
        key = repoLib.repoKey({ cwd: dir, env: segEnv, homeDir });
        if (!segEnv.GH_REPO) cwdKeys.set(dir, key);
      }
      if (!key) return null;
      const [host, owner, name] = key.split('/');
      // A host-qualified spec (`-R host/o/r`) keeps its own host over GH_HOST, as gh and repo-resolve.js's
      // resolveRepoTarget (#4794) rank it; repoKey already folds GH_HOST into a bare `o/r`.
      return { host, owner, name, qualified: Boolean(spec) && String(spec).trim().split('/').length === 3 };
    };
    const ownRepo = String(segEnv.GH_REPO || '').trim() || null;
    // The hook env's GH_REPO is the session's, which bin/wait-for.js reads too; a prefix that changes it is not.
    const prefixRepo = ownRepo !== (String(env.GH_REPO || '').trim() || null);
    let read;
    if (row) {
      read = groupRead(row, words.slice(3), (key) => (key.qualified ? key.host : repoLib.ghHostIn(segEnv) || key.host), keyOf, ownRepo, prefixRepo);
    } else {
      const key = keyOf(ownRepo);
      const apiWords = words.slice(2);
      const hostname = lastValue(readArgs(apiWords, API_FLAGS).flags, ['--hostname']);
      const hostFor = () => (hostname ? repoLib.normalizeHost(hostname) : null) || repoLib.ghHostIn(segEnv) || key.host;
      read = key ? apiRead(apiWords, (i) => literal(i + 2), hostFor, key) : null;
    }
    settle(read);
  }, keepLost({ pathImpl }));
  return reads;
}

// The wait a refused watch is pointed at: the run id or PR number from the read's URL, a placeholder
// when the command named none, and --repo for a run watch that carries waitRepo. waitLine is the deny
// reason, rooted at the plugin root.
function waitTarget(read) {
  const run = /\/actions\/runs(?:\/(\d+))?$/.exec(read.url);
  if (run) return `ci --run ${run[1] || '<number>'}${read.waitRepo ? ` --repo ${read.waitRepo}` : ''}`;
  const pr = /\/pulls\/(\d+)$/.exec(read.url);
  return `ci --pr ${pr ? pr[1] : '<number>'}`;
}

function waitLine(root, target) {
  return 'use the wait: node "' + root + '/bin/wait-for.js" ' + target + ' waits for CI without polling GitHub';
}

// The hint: each pull request a command reads with `gh pr checks` counts once per command under its PR
// number (`_` for none) in checks-count.js's per-session file, so a loop that reads one PR twice in one
// Bash call scores 1; the first to reach its third inside 300 s returns the wait line for it (rooted at
// `root`, the deny line's root), or null (no count: any file fault, and a count under three). A watch the
// agent let run is a typed `gh pr checks` too and counts. A read of another repository (`otherRepo`)
// neither counts nor hints: ci --pr reads the session's repository.
function checksHint(reads, session, ctx, root, now) {
  const { countCheck } = require('./checks-count');
  const nowSec = Math.floor(now() / 1000);
  const counted = new Set();
  let line = null;
  for (const read of reads) {
    if (read.detail !== 'pr checks' || read.otherRepo) continue;
    const pr = /\/pulls\/(\d+)$/.exec(read.url);
    const key = pr ? pr[1] : '_';
    if (counted.has(key)) continue;
    counted.add(key);
    const count = countCheck(session, key, { env: ctx.env, nowSec });
    if (line === null && count !== null && count >= 3) line = waitLine(root, waitTarget(read));
  }
  return line;
}

// Whether a `pr` word comes before a `checks` word in `text`, in linear time: the first `pr` is found,
// then `checks` is searched for after it (one regex spanning both rescans to the end from every `pr`).
function prThenChecks(text) {
  const at = text.search(/\bpr\b/i);
  return at !== -1 && /\bchecks\b/i.test(text.slice(at + 2));
}

// checkGhReadGate(ctx, deps) -> { deny: string } | { notice?: string, context?: string } — pre-tool-use.js's run()
// calls it for a Bash call no other gate decided, and turns `deny` into denyResult, `notice` into
// a systemMessage note and `context` (the hint, above) into the allowed call's additionalContext. Each typed read asks the agent once, in order (origin 'typed', fresh false,
// session the payload's session_id or '' without one, detail the read's command words):
//   - `refused` with reason `watch` for a watch read (`watch: true`, sent on its ask): the command is denied
//     with waitLine (the hook's own line naming bin/wait-for.js, the agent's text ignored). A named-repository
//     `gh run watch` on github.com is such a watch, its wait line carrying --repo; a named-repository
//     `gh pr checks` or one off github.com (`otherRepo`) is asked as a plain read, never refused for a watch:
//     ci --pr reads the session's repository, and ci --run's --repo means github.com.
//   - NO_GATE, NO_ANSWER, `hub`, `go_ahead` with delayMs 0, `refused` with reason `watch` for a read that
//     is not a watch, another reason or none, an answer isAnswer rejects: the command runs, with no
//     output. After NO_ANSWER a directReadReport goes to the agent through a detached child the hook
//     does not wait for.
//   - `refused` with reason `budget`: asking stops and the command is denied with the answer's text.
//   - `go_ahead` with a delay: after the last ask the hook holds once, for the largest delay but never
//     past `maxHoldMs` counted from the first ask, then runs the command with the answers' notices.
//   - The clock starts at entry, so the gate's own work (the socket check and the list) counts toward the
//     ceiling with the asks' round-trips: no ask after the first starts when it could end past `maxHoldMs`
//     (elapsed + the client's askBoundMs > maxHoldMs; those reads run unasked and uncounted), and the hold
//     fills only what is left. The gate's work, asks and hold take at most maxHoldMs (MAX_HOOK_HOLD_MS)
//     unless the work before the first ask plus that one ask's bound passes it; hook startup is outside it.
// Fails OPEN: the block is the narrow case, and a wrong deny strands a session while a wrong allow
// only makes the read GitHub would have served anyway. Any throw (the list, the client, the transport)
// returns {}. Machine cost: with the gate off (CT_GITHUB_GATE=off) or no socket file, one env read and
// one lstat decide it before typedReads runs, so a machine with no gate pays no origin `git` read per
// Bash call; the client is built only once the command holds a typed read.
// `deps` seams (pre-tool-use.js's run() deps bag, forwarded verbatim): `agent` (the client, default
// agentClient({ env: ctx.env, platform, homedir: ctx.homeDir }); its `askBoundMs`, else agent-ask.js's ASK_BOUND_MS), `gateAbsent`, `typedReads`, `sleepSync`, `maxHoldMs`
// (default MAX_HOOK_HOLD_MS), `now` (ms clock, default Date.now), `platform` and `pluginRoot` (the deny and
// hint line's root, default context.js's pluginRoot(ctx.env), the one fallback pre-tool-use.js shares). The socket path's home, when
// neither XDG_CONFIG_HOME nor HOME is in ctx.env, is the context's homeDir (docs/hooks.md), never os.homedir().
function checkGhReadGate(ctx, deps = {}) {
  try {
    const now = deps.now || Date.now;
    const startedAt = now();
    const command = ctx && ctx.input && ctx.input.tool_input && ctx.input.tool_input.command;
    if (typeof command !== 'string' || !command) return {};
    // A cheap text test before any require, lstat or segment walk: a command with no `gh` word cannot hold a typed
    // read. A superset of typedReads (the prefilter's reading, quotes, backslashes and NULs dropped, case-folded),
    // and a `$` or backtick lets the command through, since a program word can be built by expansion.
    if (!/gh/i.test(command.replace(/\\\n/g, '').replace(/["'\\\0]/g, '')) && !/[$`]/.test(command)) return {};
    const env = ctx.env;
    const platform = deps.platform || process.platform;
    const homedir = typeof ctx.homeDir === 'function' ? ctx.homeDir : undefined;
    const agentAsk = require('../gh-cache/agent-ask');
    const gateAbsent = deps.gateAbsent || (() => agentAsk.gateAbsent({ env, platform, homedir }));
    const session = typeof ctx.input.session_id === 'string' ? ctx.input.session_id : '';
    // The hint needs a session and a `pr … checks` in the text; it is given with or without the gate, so a
    // machine with none still hints, and spends nothing extra on any other Bash call.
    const countsChecks = session !== '' && prThenChecks(command);
    const absent = gateAbsent();
    if (absent && !countsChecks) return {};
    const reads = (deps.typedReads || typedReads)(command, { cwd: ctx.cwd, env, platform, homeDir: ctx.homeDir });
    if (!reads.length) return {};
    const root = deps.pluginRoot || ctxLib.pluginRoot(env);
    const hint = () => (countsChecks ? checksHint(reads, session, ctx, root, now) : null);
    if (absent) {
      const context = hint();
      return context ? { context } : {};
    }
    const agent = deps.agent || agentAsk.agentClient({ env, platform, homedir });
    const maxHoldMs = typeof deps.maxHoldMs === 'number' ? deps.maxHoldMs : MAX_HOOK_HOLD_MS;
    let delayMs = 0;
    const notices = [];
    // The longest one ask can take (askSync's child kill bound), from the client itself.
    const askBoundMs = typeof agent.askBoundMs === 'number' ? agent.askBoundMs : agentAsk.ASK_BOUND_MS;
    for (let i = 0; i < reads.length; i += 1) {
      // The asks count toward the ceiling too: a read whose ask could end past maxHoldMs is not asked,
      // and it and the reads after it run unasked and uncounted. The first read is always asked.
      if (i > 0 && now() - startedAt + askBoundMs > maxHoldMs) break;
      const read = reads[i];
      const watch = read.watch === true && !read.otherRepo;
      const answer = agent.askSync(agentAsk.buildAsk({ url: read.url, api: read.api, origin: 'typed', fresh: false, session, detail: read.detail, watch }));
      if (watch && agentAsk.isAnswer(answer) && answer.answer === 'refused' && answer.reason === 'watch') {
        return { deny: waitLine(root, waitTarget(read)) };
      }
      if (answer === agentAsk.NO_ANSWER) {
        agent.reportDetached({ url: read.url, api: read.api, reason: 'agent_no_answer', session });
      } else if (answer && answer.answer === 'refused' && answer.reason === 'budget') {
        return { deny: answer.text };
      } else if (answer && answer.answer === 'go_ahead' && answer.delayMs > 0) {
        delayMs = Math.max(delayMs, answer.delayMs);
        if (typeof answer.notice === 'string' && answer.notice && !notices.includes(answer.notice)) notices.push(answer.notice);
      }
    }
    const context = hint();
    if (!delayMs) return context ? { context } : {};
    const holdMs = Math.max(0, Math.min(delayMs, maxHoldMs - (now() - startedAt)));
    if (holdMs > 0) (deps.sleepSync || require('../gh-cache/conditional-get').defaultSleepSync)(holdMs);
    const out = notices.length ? { notice: notices.join(' ') } : {};
    if (context) out.context = context;
    return out;
  } catch {
    return {};
  }
}

module.exports = { typedReads, checkGhReadGate, waitTarget, waitLine, prThenChecks, MAX_HOOK_HOLD_MS, TYPED_READS };
