'use strict';
// merge.js (#5226): the driver's merge step. Every test drives merge(ctx, deps) through the
// scripted harness below, which mirrors run.test.js's harness: a call with no scripted answer
// throws `unexpected {kind} {args}`, so a step that makes a call its test did not plan for fails
// loudly. Later tasks append their happy-path replies to defaultMergeScript and add over.* knobs.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const {
  merge, parkComment, conflictComment, refusedComment, classifyMergeFailure, REASONS, PREFIXED_REASONS, isReason,
  MERGE_WATCH_BOUND_MS, MERGE_WATCH_POLL_MS, RECONCILE_TIMEOUT_MS, parkTimeoutMs, decideTimeoutMs,
} = require(path.join(LIB, 'driver', 'merge'));
const { MERGE_STEP_NAMES } = require(path.join(LIB, 'driver', 'events'));
const { createJudgments } = require(path.join(LIB, 'driver', 'judgments'));
const { VERDICT_STEPS, verdictMarker, verdictText } = require(path.join(LIB, 'dispatch', 'merge-verdict'));
const { formatEntry, STATUSES } = require(path.join(LIB, 'log-decision', 'append'));
const { aggregateReproductionProblem } = require(path.join(LIB, 'log-decision', 'aggregate-reproduction'));
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { readText } = require('../../helpers/read-skill');
const { BAD_MERGE_CHECK_ENVELOPES } = require('../../helpers/merge-check-envelopes');
const { gitRepo, fixtureGit } = require('../../helpers/git-fixtures');
const { realDeps } = require(path.join(LIB, 'driver', 'run'));
const { MODEL_POLICY_KEYS, roleModel } = require(path.join(LIB, 'driver', 'launch.js'));
const { DRIVER_ROLE_PROFILES } = require(path.join(LIB, 'driver', 'roles.js'));
const { PROFILES } = require(path.join(LIB, 'model-profiles', 'profiles.js'));
const { conditionalGetter } = require(path.join(LIB, 'gh-cache', 'conditional-get'));
const { isolateGhCache, wireFixture } = require('../../helpers/gh-cache');
const { startAgent, startAgentProcess, tempDir: agentTempDir, socketDirReason, WIN32_SOCKET_REACH } = require('../../helpers/agent-socket');
const { resolvePolicyKeys } = require(path.join(LIB, 'policy-schema.js'));

const MAIN_NOW = new Date(2026, 10, 13, 9, 0, 0);
const CLOCK_START = 1000;

function verdictLine(verdict) {
  const marker = verdictMarker(VERDICT_STEPS.gate, 7, verdict);
  const [step, ...rest] = marker.split(': ');
  return formatEntry({ status: 'AUTO', now: MAIN_NOW, step, text: rest.join(': '), reversibility: 'high' });
}

// No merge read here may reach the machine cache, whoever launches the file.
let restoreGhCache = null;
test.before(() => { isolateGhCache({ after: (f) => { restoreGhCache = f; } }); });
test.after(() => { if (restoreGhCache) restoreGhCache(); });

const roots = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

// A real temp main checkout (a `.git` dir) holding the run directory and its decisions.md, the one
// file merge.js reads from disk itself (confirmFromFile).
// `realMain` (optional): an existing real git checkout to build the run dir inside, in place of a fake one.
function fixture(realMain) {
  const main = realMain || fs.mkdtempSync(path.join(os.tmpdir(), 'merge-test-'));
  roots.push(main);
  if (!realMain) fs.mkdirSync(path.join(main, '.git'));
  const runDir = path.join(main, '.claude-tweaks', 'pipelines', '2026-11-13T000000-drive-7');
  fs.mkdirSync(runDir, { recursive: true });
  const worktree = path.join(main, '.claude', 'worktrees', 'drive-7');
  const decisions = path.join(runDir, 'decisions.md');
  const writeDecisions = (content) => {
    if (content === null) fs.rmSync(decisions, { force: true });
    else fs.writeFileSync(decisions, content);
  };
  const ctx = {
    record: 7, pr: 9, repo: 'o/r', branch: 'drive-7', base: 'main', head: 'a'.repeat(40),
    runDir, runRoot: main, mainCheckout: main, worktree, summaryLogged: true, widenedBy: [],
  };
  return { main, runDir, worktree, decisions, writeDecisions, ctx };
}
const fx = fixture();
const CTX = fx.ctx;
const CONFIRMED = `${verdictLine()}\n`;

const base = (p) => path.basename(p);
const isNode = (name) => (c) => c.kind === 'node' && base(c.args[0]) === name;
const isGh = (...words) => (c) => c.kind === 'gh' && words.every((w, i) => c.args[i] === w);
const isAcceptPark = (verb) => (c) => isNode('accept-park.js')(c) && c.args[1] === verb;
// `gh pr merge` goes out through the write-bound ghCreate kind; any kind is matched so a merge on the
// wrong kind still counts as a merge.
const isMergeCall = (c) => ['gh', 'ghBatch', 'ghCreate'].includes(c.kind) && c.args[0] === 'pr' && c.args[1] === 'merge';
const describeArgs = (args) => args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');

// The lever read's core reply (resolvePolicy's shape): `{ 'merge-verification': entry }`, or `{}` when entry is undefined.
function leverReply(entry) {
  return { code: 0, result: entry === undefined ? {} : { 'merge-verification': entry }, invalidRaw: new Map(), degrades: new Map() };
}
// The integration-model read's core reply, the same shape.
function modelReply(value) {
  return { code: 0, result: { 'integration-model': { value, source: 'run-config' } }, invalidRaw: new Map(), degrades: new Map() };
}

// The gate's first read is REST (#6658): the pull, then its check runs and commit statuses, then the head's
// workflow runs. The `wait` row's re-read stays a `gh pr view` of REREAD_FIELDS.
const PULL_PATH = 'repos/o/r/pulls/9';
const checkRunsPath = (sha) => `repos/o/r/commits/${sha}/check-runs?per_page=100`;
const statusPath = (sha) => `repos/o/r/commits/${sha}/status?per_page=100`;
const runsPath = (sha) => `repos/o/r/actions/runs?head_sha=${sha}&per_page=100`;
const CHECK_RUNS_PATH = checkRunsPath('a'.repeat(40));
const STATUS_PATH = statusPath('a'.repeat(40));
const RUNS_PATH = runsPath('a'.repeat(40));
// The remote branch delete: the one `gh api` call that is not a gate read.
const isApiDelete = (c) => isGh('api')(c) && c.args[1] === '-X' && c.args[2] === 'DELETE';
const apiPathOf = (c) => (c.kind === 'gh' && c.args[0] === 'api' ? c.args.find((a) => /^repos\//.test(a)) : undefined);
// Which gate read a `gh api` call is, whatever head sha it names.
const restKind = (c) => {
  const p = apiPathOf(c);
  if (/^repos\/[^/]+\/[^/]+\/pulls\/9$/.test(p || '')) return 'pull';
  if (/^repos\/[^/]+\/[^/]+\/commits\/[0-9a-f]{40}\/check-runs\?per_page=100$/.test(p || '')) return 'checks';
  if (/^repos\/[^/]+\/[^/]+\/commits\/[0-9a-f]{40}\/status\?per_page=100$/.test(p || '')) return 'status';
  if (/^repos\/[^/]+\/[^/]+\/actions\/runs\?head_sha=[0-9a-f]{40}&per_page=100$/.test(p || '')) return 'runs';
  return null;
};
const REREAD_FIELDS = 'state,mergeStateStatus,mergeable,headRefOid';
const GREEN_CHECK = { __typename: 'CheckRun', name: 'unit', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'u' };
// #3468: an ordinary green PR carries a pull_request run, so the settle window never applies to it.
const GREEN_RUN = { name: 'CI', workflowName: 'CI', status: 'completed', conclusion: 'success', url: 'u', event: 'pull_request' };
const MET = { state: 'met', failing: [], draftSkipWithoutReadyTrigger: [] };
// The confirmation read after a merge call that exited 0 (Step 3 item 6, plus mergeCommit).
const CONFIRM_FIELDS = 'state,mergedAt,autoMergeRequest,statusCheckRollup,mergeCommit';
const MERGE_SHA = 'f'.repeat(40);
const TITLE = 'feat: composed title';
// What a merged run carries when every post-merge call succeeds (post-merge-run.js verdict clean).
const POST_MERGE_STUB = { verdict: 'clean', failedSteps: [], failures: [] };
// lstatType's real answer shape, `{ type, code }` (path-guard's lstatType), read from the real
// filesystem so a test that moves or deletes a fixture directory is seen as it would be.
function realLstat(p) {
  try {
    const st = fs.lstatSync(p);
    return { type: st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'directory' : st.isFile() ? 'file' : 'other', code: null };
  } catch (err) {
    return { type: err.code === 'ENOENT' ? 'missing' : 'unreadable', code: err.code };
  }
}
const isGit = (...words) => (c) => c.kind === 'git' && words.every((w, i) => c.args[i + 2] === w);
// `git worktree list --porcelain` as the post-merge teardown reads it: the main checkout plus the record's worktree.
const worktreeListing = (f) => `worktree ${f.main}\nHEAD ${'1'.repeat(40)}\nbranch refs/heads/main\n\n`
  + `worktree ${f.worktree}\nHEAD ${'2'.repeat(40)}\nbranch refs/heads/drive-7\nlocked\n`;
// The gate's REST answers (#6658), rendered from the same knobs the GraphQL-shaped replies used: a pull
// from the prState object, its rollup as check-runs and commit statuses, the runs knob as workflow runs.
const lower = (v) => (typeof v === 'string' ? v.toLowerCase() : v);
function restPull(v) {
  return {
    state: v.state === undefined ? undefined : v.state === 'OPEN' ? 'open' : 'closed',
    merged: v.state === 'MERGED',
    mergeable: v.mergeable === 'MERGEABLE' ? true : v.mergeable === 'CONFLICTING' ? false : null,
    mergeable_state: lower(v.mergeStateStatus),
    head: { sha: v.headRefOid },
    base: { ref: 'main' },
    created_at: v.createdAt,
    draft: false,
  };
}
const restCheckRuns = (rollup) => (rollup || []).filter((e) => e.__typename === 'CheckRun').map((e) => ({
  name: e.name, status: lower(e.status), conclusion: lower(e.conclusion) || null, details_url: e.detailsUrl,
  started_at: e.startedAt || null, completed_at: e.completedAt || null,
}));
const restStatuses = (rollup) => (rollup || []).filter((e) => !e.__typename && e.context).map((e) => ({
  context: e.context, state: lower(e.state), target_url: e.targetUrl,
}));
const restRuns = (runs) => ({ workflow_runs: runs.map((r, i) => ({
  id: r.databaseId === undefined ? i + 1 : r.databaseId, name: r.name, status: r.status, conclusion: r.conclusion || null,
  html_url: r.url, run_started_at: r.startedAt, event: r.event, created_at: r.createdAt,
})) });

// A knob may be a function (evaluated per call, so a test can script a sequence with seq()).
const knob = (v) => (typeof v === 'function' ? v() : v);
// An object is merged over the default reply; a string is the raw stdout; an Error throws.
function jsonReply(v, dflt) {
  if (v instanceof Error) throw v;
  if (typeof v === 'string') return v;
  return JSON.stringify(v === undefined ? dflt : { ...dflt, ...v });
}

// Replies for every call the entry makes on the happy path. Later tasks append theirs here.
function defaultMergeScript(over, files, logs, applied) {
  const restState = { cur: null };
  return [
    [isGh('issue', 'view'), () => {
      // Read per call, so seq() can script the entry read and the pre-merge read apart.
      const labels = over.labels === undefined ? [{ name: 'auto:build' }, { name: 'auto:merge' }] : knob(over.labels);
      if (labels instanceof Error) throw labels;
      if (typeof labels === 'string') return labels;
      return JSON.stringify({ labels: [...labels, ...applied.map((name) => ({ name }))] });
    }],
    [(c) => c.kind === 'policyCore' && c.args.includes('integration-model'),
      over.integrationModel || modelReply('pr-first')],
    [(c) => c.kind === 'policyCore' && c.args.includes('merge-verification'),
      over.verification || leverReply({ value: 'merge-when-green', source: 'run-config' })],
    [isNode('log-decision.js'), (c) => {
      const a = c.args;
      const file = a[a.indexOf('--text-file') + 1];
      // The real CLI's refusals (log-decision.js run(): exit 2), so a call it would reject goes red here.
      // The status set is the real exported one (append.js STATUSES); log-decision.js exports no
      // other rule, so the text and reversibility checks below are local copies of its own.
      const flag = (name) => (a.includes(name) ? a[a.indexOf(name) + 1] : undefined);
      const stepName = flag('--step');
      const line = String(files[file]).replace(/\s+$/, '');
      const reversibility = flag('--reversibility') === undefined ? 'n/a' : flag('--reversibility');
      // The CLI's aggregate-reproduction check, called as it calls it (a pure function; STAGED lines only).
      const aggregate = aggregateReproductionProblem({ status: flag('--status'), step: stepName, text: line });
      const refusal = aggregate ? 'aggregate reproduction' : !STATUSES.includes(flag('--status')) ? 'bad status'
        : !line.trim() ? 'empty text'
          : /[\r\n]/.test(line) ? 'interior line break'
            : (typeof stepName === 'string' && stepName !== '' && line.trim().startsWith(`${stepName}:`)) ? 'text repeats step'
              : !/^(?:high|med|low|n\/a)( \(.+\))?$/.test(reversibility) ? 'bad reversibility' : null;
      if (refusal) return { code: 2, stdout: '', stderr: `log-decision.js: ${refusal}\n` };
      logs.push({ status: a[a.indexOf('--status') + 1], step: a[a.indexOf('--step') + 1], text: String(files[file]).trim(), args: a.slice(1) });
      return over.logReply || { code: 0, stdout: '', stderr: '' };
    }],
    [(c) => c.kind === 'readFile' && base(c.args[0]) === 'run-state.json',
      () => {
        const rs = over.runState === undefined ? { pr: { number: 9 } } : over.runState;
        if (rs instanceof Error) throw rs;
        return typeof rs === 'string' ? rs : JSON.stringify(rs);
      }],
    [isNode('closing-links.js'), over.closingLinks || { code: 0, stdout: JSON.stringify({ action: 'clean', keepOpen: [] }), stderr: '' }],
    [isNode('compose-subject.js'), over.compose || { code: 0, stdout: "SUBJECT_TITLE='x'\n", stderr: '' }],
    [(c) => c.kind === 'readFile' && base(c.args[0]) === 'title.txt', () => {
      const ti = over.title === undefined ? TITLE : over.title;
      if (ti instanceof Error) throw ti;
      return ti;
    }],
    [(c) => isGh('pr', 'view')(c) && c.args.includes('isDraft'), () => {
      const d = over.isDraft === undefined ? true : over.isDraft;
      if (d instanceof Error) throw d;
      return typeof d === 'string' ? d : JSON.stringify({ isDraft: d });
    }],
    [isGh('pr', 'ready'), () => {
      if (over.ready instanceof Error) throw over.ready;
      return '';
    }],
    [(c) => c.kind === 'lstatType', (c) => realLstat(c.args[0])],
    // One gate read is several REST calls: the pull evaluates the prState knob once and the rollup reads
    // that same answer, so a seq() knob advances once per gate read as it did for the one pr view call.
    [(c) => restKind(c) === 'pull', () => {
      const v = knob(over.prState);
      if (v instanceof Error) throw v;
      if (typeof v === 'string') { restState.cur = null; return v; }
      restState.cur = {
        state: 'OPEN', mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', headRefOid: CTX.head, statusCheckRollup: [GREEN_CHECK], ...(v || {}),
      };
      return JSON.stringify(restPull(restState.cur));
    }],
    [(c) => restKind(c) === 'checks', () => {
      const rollup = restState.cur && restState.cur.statusCheckRollup;
      // A null rollup is a check-runs answer the reader cannot use, as a gate read the old shape check refused.
      return JSON.stringify(rollup === null ? { total_count: 0, check_runs: null } : { total_count: restCheckRuns(rollup).length, check_runs: restCheckRuns(rollup) });
    }],
    [(c) => restKind(c) === 'status', () => {
      const rollup = (restState.cur && restState.cur.statusCheckRollup) || [];
      return JSON.stringify({ total_count: restStatuses(rollup).length, statuses: restStatuses(rollup) });
    }],
    [(c) => isGh('pr', 'view')(c) && c.args.includes(REREAD_FIELDS), () => jsonReply(knob(over.reread), {
      state: 'OPEN', mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', headRefOid: CTX.head,
    })],
    [(c) => restKind(c) === 'runs', () => {
      const runs = knob(over.runs);
      if (runs instanceof Error) throw runs;
      return typeof runs === 'string' ? runs : JSON.stringify(restRuns(runs === undefined ? [GREEN_RUN] : runs));
    }],
    [isNode('ready-run.js'), () => {
      const rr = knob(over.readyRun);
      if (rr instanceof Error) throw rr;
      if (rr && typeof rr === 'object' && 'code' in rr) return rr;
      return { code: 0, stdout: `${JSON.stringify(rr === undefined ? MET : rr)}\n`, stderr: '' };
    }],
    [isGh('label', 'list'), () => (over.labelList === undefined ? 'bot:parked\n' : over.labelList)],
    [isGh('label', 'create'), ''],
    [isGh('issue', 'edit'), (c) => {
      const mode = knob(over.addLabel);
      if (mode instanceof Error) throw mode;
      // addLabel: 'noop' leaves the label off, as a write GitHub accepted but did not apply
      if (mode !== 'noop') applied.push(c.args[c.args.indexOf('--add-label') + 1]);
      return '';
    }],
    [isGh('issue', 'comment'), () => {
      if (over.issueComment instanceof Error) throw over.issueComment;
      return '';
    }],
    [isGh('pr', 'comment'), ''],
    // The local acceptance park (#4615): accept-park.js `parked` answers not-parked (exit 5) and
    // `decide` answers no park, so a run that plans no park merges as it did before. `park` has no
    // default: a run that parks must script it (over.park), and an unplanned park call throws.
    [isAcceptPark('parked'), () => {
      const r = knob(over.parked);
      if (r instanceof Error) throw r;
      return r || { code: 5, stdout: 'not-parked\n', stderr: '' };
    }],
    [isAcceptPark('decide'), () => {
      const r = knob(over.decide);
      if (r instanceof Error) throw r;
      // decide's real shape: one decision per --record (control mode off: consulted false).
      return r || { code: 0, stdout: `${JSON.stringify({ park: false, decisions: [{ record: 7, consulted: false, park: false, target: null, reason: null }] })}\n`, stderr: '' };
    }],
    [(c) => isAcceptPark('park')(c) && over.park !== undefined, (c) => {
      const r = typeof over.park === 'function' ? over.park(c) : over.park;
      if (r instanceof Error) throw r;
      return r;
    }],
    [isMergeCall, () => {
      const m = knob(over.prMerge);
      if (m instanceof Error) throw m;
      return typeof m === 'string' ? m : '';
    }],
    [(c) => isGh('pr', 'view')(c) && c.args.includes(CONFIRM_FIELDS), () => jsonReply(knob(over.confirm), {
      state: 'MERGED', mergedAt: '2026-11-13T09:30:00Z', autoMergeRequest: null, statusCheckRollup: [GREEN_CHECK], mergeCommit: { oid: MERGE_SHA },
    })],
    // The post-merge sequence (Task 6). Each knob may be a function; an Error throws, `{code}` is a CLI reply.
    [isNode('post-merge-run.js'), () => {
      const r = knob(over.postMergeRun);
      if (r instanceof Error) throw r;
      return r || { code: 0, stdout: `${JSON.stringify({ verdict: 'clean', next: 'none' })}\n`, stderr: '' };
    }],
    [isGit('fetch'), () => { if (over.fetch instanceof Error) throw over.fetch; return ''; }],
    [isGit('describe'), () => {
      const d = knob(over.describe);
      if (d instanceof Error) throw d;
      return d === undefined ? 'v6.170.0~2\n' : d;
    }],
    // The run's close (settle-close's port) is a hooks.js call too: matched first, its own knob.
    [(c) => isNode('hooks.js')(c) && c.args[1] === 'close-run', () => {
      const r = knob(over.closeRun);
      if (r instanceof Error) throw r;
      return r || { code: 0, stdout: '', stderr: '' };
    }],
    [isNode('hooks.js'), (c) => {
      const r = knob(over.reconcile);
      if (r instanceof Error) throw r;
      if (typeof r === 'function') return r(c);
      return r || { code: 0, stdout: '', stderr: '' };
    }],
    [isGit('worktree', 'list'), () => {
      const l = knob(over.worktreeList);
      if (l instanceof Error) throw l;
      return l === undefined ? worktreeListing(over.fx || fx) : l;
    }],
    [isGit('worktree', 'unlock'), () => { if (over.unlock instanceof Error) throw over.unlock; return ''; }],
    [isGit('worktree', 'remove'), () => { if (over.remove instanceof Error) throw over.remove; return ''; }],
    [isGit('rev-parse'), () => { if (over.revParse instanceof Error) throw over.revParse; return `${'3'.repeat(40)}\n`; }],
    [isGit('branch'), () => { if (over.branchDelete instanceof Error) throw over.branchDelete; return ''; }],
    [(c) => isGh('api')(c) && c.args[1] === '-X' && c.args[2] === 'DELETE', () => {
      if (over.deleteBranch instanceof Error) throw over.deleteBranch;
      return '';
    }],
  ];
}

// over: script (tried first), deps (replaces a dep, `undefined` removes it), labels, runState,
// integrationModel, verification, logReply, ghAvailable, decisions (decisions.md text; null = absent),
// supplier (the judgments reply), closingLinks / compose (CLI replies), title (title.txt text or
// Error), isDraft (boolean, raw string or Error), ready (an Error makes gh pr ready throw).
// Gate knobs (each may be a function, so seq() scripts a per-call sequence): prState / reread (the
// first read and the wait re-read: an object merged over the green default, a raw string or an
// Error), runs (array, raw string or Error), readyRun (an envelope object, a full {code,stdout}
// reply or an Error), labelList (`gh label list` stdout), addLabel ('noop' or an Error),
// issueComment (an Error makes the record comment throw).
// Merge-call knobs (each may be a function): labels (also per call, so seq() splits the entry read
// from the pre-merge read), prMerge (the ghCreate `pr merge` reply: '' or an Error carrying stderr),
// confirm (the confirmation read: an object merged over the MERGED default, a raw string or an Error).
// Post-merge knobs (each may be a function): fx (a fixture other than the module's, whose decisions.md
// is written and whose worktree the default listing names), postMergeRun / reconcile (full CLI replies;
// a reconcile function runs real fs moves and returns the reply), closeRun (the hooks.js close-run
// reply, or an Error), fetch / unlock / remove / revParse /
// branchDelete / deleteBranch (an Error throws), describe (stdout or an Error), worktreeList (stdout or Error).
// Local acceptance park knobs (#4615): parked / decide (full accept-park.js replies, each may be a
// function), park (a full reply, or a function of the call returning one; no default).
function mergeHarness(over = {}) {
  const calls = [];
  const events = [];
  const logs = [];
  const files = {};
  const applied = [];
  const clock = { t: CLOCK_START };
  (over.fx || fx).writeDecisions(over.decisions === undefined ? CONFIRMED : over.decisions);
  const script = [...(over.script || []), ...defaultMergeScript(over, files, logs, applied)];
  function dispatch(kind, args, cwd, extra = {}) {
    const call = { kind, args, cwd, ...extra };
    calls.push(call);
    for (const [match, reply] of script) {
      if (!match(call)) continue;
      if (reply instanceof Error) throw reply;
      return typeof reply === 'function' ? reply(call) : reply;
    }
    throw new Error(`unexpected ${kind} ${describeArgs(args)}`);
  }
  const supplier = over.supplier === undefined
    ? { mergeCheck: { verdict: 'auto-merge' }, acceptance: { completed: true } }
    : over.supplier;
  const deps = {
    gh: (args) => dispatch('gh', args),
    ghBatch: (args) => dispatch('ghBatch', args),
    ghCreate: (args) => dispatch('ghCreate', args),
    git: (args, opts = {}) => dispatch('git', args, opts.cwd, { remoteWrite: opts.remoteWrite, env: opts.env }),
    node: (script_, args, opts = {}) => dispatch('node', [script_, ...args], opts.cwd, { env: opts.env, timeout: opts.timeout }),
    resolvePolicyCore: (opts, coreDeps) => dispatch('policyCore', opts.keys, coreDeps.cwd(), { runDir: opts.runDir, env: coreDeps.env, coreDeps }),
    readFile: (p) => dispatch('readFile', [p]),
    lstatType: (p) => dispatch('lstatType', [p]),
    writeFile: (p, s) => { files[p] = s; },
    mkdirSync: () => {},
    ghAvailable: () => {
      calls.push({ kind: 'ghAvailable', args: [] });
      return over.ghAvailable === undefined ? true : over.ghAvailable;
    },
    judgments: async (ctx) => {
      calls.push({ kind: 'judgments', args: [ctx] });
      if (typeof supplier === 'function') return supplier(ctx);
      if (supplier instanceof Error) throw supplier;
      return supplier;
    },
    emit: (step, status, ms, detail, extra) => { events.push({ step, status, ms, detail, extra }); },
    rebindEvents: () => {},
    interrupted: () => null,
    watchClock: () => null,
    now: () => { clock.t += 1; return clock.t; },
    sleep: async (ms) => { clock.t += ms; },
    env: { HARNESS: '1' },
    // The gate's REST reads go through a getter; a plain one sends one `gh api <path>` per read and never
    // touches the machine cache. A test of the cache itself passes its own as deps.ghCache.
    ghCache: conditionalGetter({ repo: 'o/r', env: {}, dir: null }),
    // The spawn cwd's origin, as the host lookup reads it: github.com, so a bare repo sends no --hostname.
    ghHostDeps: { remoteUrl: () => 'git@github.com:o/r.git' },
    ...(over.deps || {}),
  };
  for (const k of Object.keys(deps)) if (deps[k] === undefined) delete deps[k];
  return { deps, calls, events, logs, files, clock };
}

const pick = (r) => ({ outcome: r.outcome, reason: r.reason, mergeCommit: r.mergeCommit, postMerge: r.postMerge });
const kindsOf = (h) => h.calls.map((c) => c.kind);

// Residue row 1 of the spec's table: the PR is still a draft, no label or comment was written,
// nothing merged. A write would be an `issue edit`/`issue comment`/`pr comment`/`pr ready`/`pr merge`.
function assertNoReadyNoMerge(h) {
  for (const c of h.calls) {
    if (!['gh', 'ghBatch', 'ghCreate', 'git'].includes(c.kind)) continue;
    const j = describeArgs(c.args);
    assert.doesNotMatch(j, /\bpr ready\b|\bpr merge\b|\bissue edit\b|\bissue comment\b|\bpr comment\b|\bpr edit\b|\bpush\b/, `forbidden call: ${c.kind} ${j}`);
  }
}

test('harness: a call with no scripted answer throws unexpected {kind} {args}', () => {
  const h = mergeHarness();
  assert.throws(() => h.deps.gh(['pr', 'view', '9']), /unexpected gh pr view 9/);
  assert.deepEqual(h.deps.lstatType(fx.runDir), { type: 'directory', code: null });
  assert.deepEqual(h.deps.lstatType(path.join(fx.main, 'nope')), { type: 'missing', code: 'ENOENT' });
});

test('events: MERGE_STEP_NAMES is the frozen sub-step vocabulary', () => {
  assert.ok(Object.isFrozen(MERGE_STEP_NAMES));
  assert.equal(MERGE_STEP_NAMES[0], 'merge-entry');
  assert.equal(new Set(MERGE_STEP_NAMES).size, MERGE_STEP_NAMES.length);
  assert.ok(MERGE_STEP_NAMES.every((n) => /^merge-[a-z-]+$/.test(n)));
});

test('entry passing: the happy path merges, every entry call as specified', async () => {
  const h = mergeHarness();
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'merged', reason: null, mergeCommit: MERGE_SHA, postMerge: POST_MERGE_STUB });
  assert.equal(r.runDir, CTX.runDir);
  assert.equal(r.ciWaitMs, 0);
  assert.equal(r.eventsStdoutOnly, false);
  assert.deepEqual(kindsOf(h).slice(0, 6), ['ghAvailable', 'gh', 'policyCore', 'readFile', 'policyCore', 'judgments']);
  assert.deepEqual(h.calls[1].args, ['issue', 'view', '7', '--repo', 'o/r', '--json', 'labels']);
  const a = h.calls[2];
  const b = h.calls[4];
  assert.deepEqual(a.args, ['integration-model']);
  assert.deepEqual(b.args, ['merge-verification']);
  for (const c of [a, b]) {
    assert.equal(c.runDir, CTX.runDir);
    assert.equal(c.cwd, CTX.mainCheckout);
    assert.deepEqual(c.env, { HARNESS: '1' });
  }
  assert.ok(!h.calls.some((c) => c.kind === 'node' && base(c.args[0]) === 'resolve-policy.js'), 'no node call names resolve-policy.js');
  assert.equal(h.calls[3].args[0], path.join(CTX.runDir, 'run-state.json'));
  assert.deepEqual(h.logs.filter((l) => l.step === 'Step 2.5'), []);
  assert.equal(h.events[0].step, 'merge-entry');
  assert.equal(h.events[0].status, 'ok');
  for (const e of h.events) assert.ok(MERGE_STEP_NAMES.includes(e.step));
});

test('AC1.1: no supplier makes no call at all and returns no-supplier', async () => {
  const h = mergeHarness({ deps: { judgments: undefined } });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'no-supplier', mergeCommit: null, postMerge: null });
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.events.map((e) => [e.step, e.status]), [['merge-entry', 'stop']]);
  assert.deepEqual(h.logs, []);
  const h2 = mergeHarness({ deps: { judgments: 'not a function' } });
  assert.equal((await merge(CTX, h2.deps)).reason, 'no-supplier');
  assert.deepEqual(h2.calls, []);
});

test('AC1.2, AC1.3: labels without auto:merge, empty, auto:merge-pending only → not-authorized; unreadable → labels-unreadable', async () => {
  const rows = [
    [[], 'not-authorized'],
    [[{ name: 'auto:merge-pending' }], 'not-authorized'],
    [[{ name: 'auto:build' }], 'not-authorized'],
    [new Error('HTTP 502'), 'labels-unreadable'],
    ['not json', 'labels-unreadable'],
    ['{"labels":"auto:merge"}', 'labels-unreadable'],
    ['{"labels":[{"nom":"auto:merge"}]}', 'labels-unreadable'],
    ['{"labels":["auto:merge"]}', 'labels-unreadable'],
    ['null', 'labels-unreadable'],
  ];
  for (const [labels, reason] of rows) {
    const h = mergeHarness({ labels });
    const r = await merge(CTX, h.deps);
    assert.equal(r.outcome, 'pending-review');
    assert.equal(r.reason, reason, String(labels));
    assertNoReadyNoMerge(h);
    assert.ok(!kindsOf(h).includes('judgments'));
    assert.ok(!kindsOf(h).includes('policyCore'), 'labels are read before any policy read');
  }
  const ok = mergeHarness({ labels: [{ name: 'bug' }, { name: 'auto:build' }, { name: 'auto:merge' }] });
  assert.equal((await merge(CTX, ok.deps)).outcome, 'merged');
});

test('AC2.1–AC2.6: entry refusals with their residue', async () => {
  const noAcceptance = { mergeCheck: { verdict: 'auto-merge' } };
  const rows = [
    // [name, over, ctx override, reason]
    ['summaryLogged false', {}, { summaryLogged: false }, 'summary-entry-missing'],
    ['summaryLogged "true"', {}, { summaryLogged: 'true' }, 'summary-entry-missing'],
    ['summaryLogged undefined', {}, { summaryLogged: undefined }, 'summary-entry-missing'],
    ['local-merge', { integrationModel: modelReply('local-merge') }, {}, 'not-pr-first'],
    ['resolver exit 1', { integrationModel: { code: 1, message: 'x' } }, {}, 'not-pr-first'],
    ['resolver timeout', { integrationModel: { code: null, message: 'x' } }, {}, 'not-pr-first'],
    ['empty value', { integrationModel: modelReply('') }, {}, 'not-pr-first'],
    ['run-state without pr', { runState: { other: 1 } }, {}, 'not-pr-first'],
    ['run-state pr.number 0', { runState: { pr: { number: 0 } } }, {}, 'not-pr-first'],
    ['run-state pr.number string', { runState: { pr: { number: '9' } } }, {}, 'not-pr-first'],
    ['run-state pr.number fractional', { runState: { pr: { number: 1.5 } } }, {}, 'not-pr-first'],
    ['run-state unparseable', { runState: '{nope' }, {}, 'not-pr-first'],
    ['run-state unreadable', { runState: new Error('ENOENT') }, {}, 'not-pr-first'],
    ['gh absent', { ghAvailable: false }, {}, 'gh-absent'],
    ['judgments throws', { supplier: new Error('boom') }, {}, 'supplier-failed', /^judgments threw: boom$/],
    ['judgments rejects', { supplier: () => Promise.reject(new Error('boom')) }, {}, 'supplier-failed', /^judgments threw: boom$/],
    ['judgments returns null', { supplier: null }, {}, 'supplier-failed'],
    ['verdict not a string', { supplier: { mergeCheck: { verdict: 1 }, acceptance: { completed: true } } }, {}, 'supplier-failed'],
    ['completed not boolean', { supplier: { acceptance: { completed: 'yes' }, mergeCheck: { verdict: 'auto-merge' } } }, {}, 'supplier-failed'],
    ['acceptance missing', { supplier: noAcceptance }, {}, 'supplier-failed'],
    ['verdict needs-human', { supplier: { mergeCheck: { verdict: 'needs-human' }, acceptance: { completed: true } } }, {}, 'verdict-not-confirmed'],
    ['acceptance not completed', { supplier: { mergeCheck: { verdict: 'auto-merge' }, acceptance: { completed: false } } }, {}, 'acceptance-not-completed'],
  ];
  for (const [name, over, ctxOver, reason, detail] of rows) {
    const h = mergeHarness(over);
    const ctx = { ...CTX, ...ctxOver };
    const r = await merge(ctx, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason, mergeCommit: null, postMerge: null }, name);
    // A thrown or rejected supplier is named as such, never as the shape check's "unusable shape".
    if (detail) assert.match(r.detail, detail, name);
    assert.equal(r.runDir, CTX.runDir, name);
    assertNoReadyNoMerge(h);
    assert.ok(h.events.length >= 1, name);
    assert.equal(h.events[h.events.length - 1].status === 'ok', false, `${name}: last event is not ok`);
  }
});

test('AC2: gh-absent is decided before any label read; summary is decided after the labels', async () => {
  const absent = mergeHarness({ ghAvailable: false });
  await merge(CTX, absent.deps);
  assert.deepEqual(kindsOf(absent), ['ghAvailable']);
  const noLabel = mergeHarness({ labels: [] });
  const r = await merge({ ...CTX, summaryLogged: false }, noLabel.deps);
  assert.equal(r.reason, 'not-authorized');
  const noSummary = mergeHarness();
  await merge({ ...CTX, summaryLogged: false }, noSummary.deps);
  assert.ok(!kindsOf(noSummary).includes('policyCore'), 'no policy read before the summary check');
});

test('AC2: a not-pr-first integration-model read stops before the lever read and the supplier', async () => {
  const h = mergeHarness({ integrationModel: { code: 1, message: 'x' } });
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'not-pr-first');
  assert.equal(h.calls.filter((c) => c.kind === 'policyCore').length, 1);
  assert.ok(!kindsOf(h).includes('judgments'));
});

test('AC3.1–AC3.3: a supplier auto-merge without a confirmed decisions.md line is verdict-not-confirmed', async () => {
  const rows = [
    ['no verdict line', { decisions: '- AUTO 09:00:00 — Step 1: unrelated. Reversibility: high.\n' }, /latest none|none/],
    ['decisions.md missing', { decisions: null }, /ENOENT/],
    ['a later needs-human', { decisions: `${verdictLine()}\n${verdictLine('needs-human')}\n` }, /needs-human/],
  ];
  for (const [name, over, detail] of rows) {
    const h = mergeHarness(over);
    const r = await merge(CTX, h.deps);
    assert.equal(r.reason, 'verdict-not-confirmed', name);
    assert.match(r.detail, detail, name);
    assert.equal(r.outcome, 'pending-review');
    assert.ok(!h.calls.some((c) => c.kind === 'node' && base(c.args[0]) === 'closing-links.js'), name);
    assertNoReadyNoMerge(h);
  }
  // A verdict for another record never confirms this one.
  const other = mergeHarness({ decisions: `${verdictLine().replace('#7', '#8')}\n` });
  assert.equal((await merge(CTX, other.deps)).reason, 'verdict-not-confirmed');
});

test('AC8.1: merge-verification off, empty, unparseable and a resolver error all run as wait', async () => {
  const rows = [
    ['off', leverReply({ value: 'off', source: 'run-config' }), /^lever off is not ported on the driver lane — proceeding as wait$/, 'run-config'],
    ['empty', leverReply({ value: '', source: 'default' }), /^lever unresolved \(""\) — proceeding as wait$/, 'default'],
    ['entry error', leverReply({ error: 'boom' }), /^lever unresolved \(""\) — proceeding as wait$/, 'unresolved'],
    ['missing key', leverReply(undefined), /^lever unresolved \(""\)/, 'unresolved'],
    ['non-string value', leverReply({ value: 3, source: 'run-config' }), /^lever unresolved \(""\)/, 'unresolved'],
    ['exit 1', { code: 1, message: 'x' }, /^lever unresolved \(""\)/, 'unresolved'],
    ['timeout', { code: null, message: 'x' }, /^lever unresolved \(""\)/, 'unresolved'],
    ['unknown value', leverReply({ value: 'merge-when-gren', source: 'policy' }), /^lever unresolved \("merge-when-gren"\) — proceeding as wait$/, 'policy'],
    ['value with a closing ref', leverReply({ value: 'closes #5', source: 'policy' }), /^lever unresolved \(""\)/, 'policy'],
  ];
  for (const [name, verification, text, source] of rows) {
    const h = mergeHarness({ verification });
    const r = await merge(CTX, h.deps);
    assert.equal(r.outcome, 'merged', `${name}: entry passed (supplier reached, no stop)`);
    assert.ok(kindsOf(h).includes('judgments'), name);
    h.logs = h.logs.filter((l) => l.step === 'Step 2.5');
    assert.equal(h.logs.length, 1, name);
    assert.equal(h.logs[0].status, 'AUTO');
    assert.equal(h.logs[0].step, 'Step 2.5');
    assert.match(h.logs[0].text, text, name);
    assert.ok(h.logs[0].args.includes('/express-lane'), name);
    assert.doesNotMatch(h.logs[0].text, /#\d/, `${name}: neutralized`);
    const entryEvent = h.events.find((e) => e.step === 'merge-entry');
    assert.match(entryEvent.detail, new RegExp(`lever wait \\(${source}\\)`), name);
  }
});

test('AC8.1: merge-when-green and wait are taken as given, and no lever line is logged', async () => {
  for (const [value, expected] of [['merge-when-green', 'merge-when-green'], ['wait', 'wait']]) {
    const h = mergeHarness({ verification: leverReply({ value, source: 'run-config' }) });
    await merge(CTX, h.deps);
    assert.deepEqual(h.logs.filter((l) => l.step === 'Step 2.5'), [], value);
    assert.match(h.events[0].detail, new RegExp(`lever ${expected} \\(run-config\\)`));
  }
});

test('a factory-sourced merge-verification passes through to the merge-entry event as (factory) (#6006)', async () => {
  const entry = resolvePolicyKeys(['merge-verification'], { factoryRaw: 'merge-verification: wait\n' })['merge-verification'];
  const h = mergeHarness({ verification: leverReply(entry) });
  await merge(CTX, h.deps);
  assert.match(h.events.find((e) => e.step === 'merge-entry').detail, /lever wait \(factory\)/);
});

test('AC8.1: a failed merge-verification read never stops entry; a failed integration-model read is not-pr-first', async () => {
  const lever = mergeHarness({ verification: { code: 1, message: 'x' } });
  const r = await merge(CTX, lever.deps);
  assert.notEqual(r.reason, 'not-pr-first');
  assert.ok(kindsOf(lever).includes('judgments'));
  const model = mergeHarness({ integrationModel: { code: 1, message: 'x' } });
  const r2 = await merge(CTX, model.deps);
  assert.equal(r2.reason, 'not-pr-first');
  assert.ok(!model.calls.some(isLeverRead), 'no merge-verification read');
  assert.ok(!kindsOf(model).includes('judgments'));
});

const isLeverRead = (c) => c.kind === 'policyCore' && c.args.includes('merge-verification');
const isModelRead = (c) => c.kind === 'policyCore' && c.args.includes('integration-model');
const resolverThrow = () => Object.assign(new Error('Command failed: policy core --run /x'), { stderr: 'spawn exploded\n' });

test('AC2: a throwing integration-model resolver is not-pr-first, never unclassified, and reads no lever', async () => {
  const h = mergeHarness({ script: [[isModelRead, resolverThrow()]] });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'not-pr-first', mergeCommit: null, postMerge: null });
  assert.equal(r.detail, 'integration-model read failed: spawn exploded');
  assert.doesNotMatch(r.detail, /Command failed|--run/);
  assert.ok(!h.calls.some(isLeverRead), 'no merge-verification read');
  assert.ok(!kindsOf(h).includes('judgments'));
  assert.deepEqual([h.events[h.events.length - 1].step, h.events[h.events.length - 1].status], ['merge-entry', 'stop']);
});

test('AC8.1: a throwing merge-verification resolver runs as wait: state reads before an immediate merge', async () => {
  const h = mergeHarness({ script: [[isLeverRead, resolverThrow()]] });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.match(h.events.find((e) => e.step === 'merge-entry').detail, /lever wait \(unresolved\)/);
  assert.deepEqual(h.logs.filter((l) => l.step === 'Step 2.5').map((l) => l.text), ['lever unresolved ("") — proceeding as wait']);
  const merges = h.calls.filter(isMergeCall);
  assert.equal(merges.length, 1);
  assert.ok(!merges[0].args.includes('--auto'), 'the wait row merges immediately, never arms');
  const first = h.calls.indexOf(merges[0]);
  const reads = h.calls.filter((c) => restKind(c) === 'pull' || (isGh('pr', 'view')(c) && c.args.includes(REREAD_FIELDS)));
  assert.equal(reads.length, 2, 'the gate read and the wait row re-read');
  assert.ok(reads.every((c) => h.calls.indexOf(c) < first), 'both state reads precede the merge call');
});

test('seam: both reads pass the harness env and the main checkout through callerDeps, with a discarding stderr', async () => {
  const h = mergeHarness({ deps: { env: { HARNESS: 'custom' } } });
  await merge(CTX, h.deps);
  const reads = h.calls.filter((c) => c.kind === 'policyCore');
  assert.equal(reads.length, 2);
  for (const call of reads) {
    assert.equal(call.env, h.deps.env);
    assert.deepEqual(call.env, { HARNESS: 'custom' });
    assert.equal(call.coreDeps.cwd(), CTX.mainCheckout);
    assert.equal(typeof call.coreDeps.stderr, 'function');
    const written = [];
    const realWrite = process.stderr.write;
    process.stderr.write = (chunk) => { written.push(String(chunk)); return true; };
    try {
      call.coreDeps.stderr('note');
    } finally {
      process.stderr.write = realWrite;
    }
    assert.deepEqual(written, []);
  }
});

test('AC2: a non-OK core result is not-pr-first with the exit code', async () => {
  const h = mergeHarness({ integrationModel: { code: 1, message: '--run dir does not exist or is not a directory: /x' } });
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'not-pr-first');
  assert.equal(r.detail, 'integration-model did not resolve pr-first (exit 1)');
  assert.ok(!h.calls.some(isLeverRead), 'no lever read');
});

test('AC2: an error-entry or null integration-model value reads (empty)', async () => {
  for (const reply of [{ code: 0, result: { 'integration-model': { error: 'x' } } }, modelReply(null)]) {
    const h = mergeHarness({ integrationModel: reply });
    const r = await merge(CTX, h.deps);
    assert.equal(r.reason, 'not-pr-first');
    assert.equal(r.detail, 'integration-model did not resolve pr-first (empty)');
  }
});

test('AC2: a non-OK core result for merge-verification runs as wait (unresolved)', async () => {
  const h = mergeHarness({ verification: { code: 1, message: 'x' } });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.match(h.events.find((e) => e.step === 'merge-entry').detail, /lever wait \(unresolved\)/);
  assert.deepEqual(h.logs.filter((l) => l.step === 'Step 2.5').map((l) => l.text), ['lever unresolved ("") — proceeding as wait']);
});

test('AC2: a core reply with no result reads integration-model (empty), never unclassified', async () => {
  const h = mergeHarness({ integrationModel: { code: 0 } });
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'not-pr-first');
  assert.equal(r.detail, 'integration-model did not resolve pr-first (empty)');
});

test('AC8.1: a core reply with no result runs merge-verification as wait (unresolved), never unclassified', async () => {
  const h = mergeHarness({ verification: { code: 0 } });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.match(h.events.find((e) => e.step === 'merge-entry').detail, /lever wait \(unresolved\)/);
  assert.deepEqual(h.logs.filter((l) => l.step === 'Step 2.5').map((l) => l.text), ['lever unresolved ("") — proceeding as wait']);
});

// The production seam (run.js realDeps.resolvePolicyCore), not a fake: a broken wiring there
// fails this test instead of shipping green behind every harness's injected core.
test('real core: both reads resolve through realDeps.resolvePolicyCore from the run dir config.yml', async () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.runDir, 'config.yml'), 'integration-model: pr-first\nmerge-verification: wait\n');
  const h = mergeHarness({ fx: f, deps: { resolvePolicyCore: realDeps.resolvePolicyCore } });
  const r = await merge(f.ctx, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.match(h.events.find((e) => e.step === 'merge-entry').detail, /lever wait \(run-config\)/);
  assert.deepEqual(h.logs.filter((l) => l.step === 'Step 2.5'), []);
});

test('AC8.1: a lever log that fails never stops entry; it is named in the entry event detail', async () => {
  const h = mergeHarness({ verification: leverReply({ value: 'off', source: 'run-config' }), logReply: { code: 1, stdout: '', stderr: 'x' } });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.ok(kindsOf(h).includes('judgments'));
  assert.match(h.events.find((e) => e.step === 'merge-entry').detail, /log:Step 2\.5/);
});

// The run-level catch is reached by a throw from a sub-step that does not catch its own errors:
// the supplier step's post-await interrupt check (deps.interrupted) is such a call.
test('a thrown error is classified on its stderr, never on the argv-bearing message', async () => {
  const err = Object.assign(new Error('Command failed: node resolve-policy.js --run /x --values integration-model'), { stderr: 'HTTP 502 bad gateway\n' });
  const h = mergeHarness({ deps: { interrupted: () => { throw err; } } });
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'unclassified');
  assert.equal(r.detail, 'merge-supplier: HTTP 502 bad gateway');
  assert.doesNotMatch(r.detail, /Command failed|--values/);
});

test('merge never throws: a throw inside a step is unclassified naming the sub-step; a throwing emit is swallowed', async () => {
  const h = mergeHarness({ deps: { interrupted: () => { throw new Error('spawn exploded'); } } });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'unclassified', mergeCommit: null, postMerge: null });
  assert.match(r.detail, /^merge-supplier: spawn exploded/);
  assert.ok(kindsOf(h).includes('judgments'), 'the throw came after the supplier call');
  assert.ok(!h.calls.some(isNode('closing-links.js')), 'no later sub-step ran');
  const h2 = mergeHarness({ deps: { emit: () => { throw new Error('emit broke'); } } });
  const r2 = await merge(CTX, h2.deps);
  assert.equal(r2.outcome, 'merged');
  assert.equal(r2.runDir, CTX.runDir);
});

test('merge never throws: a throwing clock reads 0 for event timing and the merge still lands', async () => {
  const h = mergeHarness({ deps: { now: () => { throw new Error('clock broke'); } } });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.ok(h.events.length > 0);
  assert.ok(h.events.every((e) => e.ms === 0), JSON.stringify(h.events.map((e) => e.ms)));
});

// ---- Task 2: closing links, subject composition, mark ready ----

const isReadyCall = (c) => c.kind === 'gh' && c.args[0] === 'pr' && c.args[1] === 'ready';
const nodeCalls = (h, name) => h.calls.filter((c) => isNode(name)(c));
const closingReply = (obj) => ({ code: 0, stdout: JSON.stringify(obj), stderr: '' });
const skipsOf = (h) => h.logs.filter((l) => l.status === 'SKIP');

test('AC4.1: the tail runs closing links, compose, the isDraft read, gh pr ready, then the gate reads in that order', async () => {
  const h = mergeHarness();
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  const seq = beforePostMerge(h.calls.slice(h.calls.findIndex((c) => c.kind === 'judgments') + 1)).map((c) => (
    c.kind === 'node' ? base(c.args[0]) : restKind(c) ? `gh api ${restKind(c)}` : c.kind === 'gh' ? `gh ${c.args.slice(0, 2).join(' ')}` : c.kind));
  assert.deepEqual(seq, ['closing-links.js', 'compose-subject.js', 'readFile', 'gh pr view', 'gh pr ready', 'log-decision.js',
    'gh api pull', 'gh api checks', 'gh api status', 'gh api runs', 'ready-run.js', 'accept-park.js', 'accept-park.js', 'gh issue view', 'ghCreate', 'gh pr view']);
  const cl = nodeCalls(h, 'closing-links.js')[0];
  assert.deepEqual(cl.args.slice(1), ['--run', CTX.runDir, '--mode', 'pre-merge']);
  assert.equal(cl.cwd, CTX.mainCheckout);
  assert.equal(cl.timeout, 120000);
  assert.deepEqual(cl.env, { HARNESS: '1' });
  const view = h.calls.find((c) => isGh('pr', 'view')(c));
  assert.deepEqual(view.args, ['pr', 'view', '9', '--repo', 'o/r', '--json', 'isDraft']);
  assert.deepEqual(h.calls.find(isReadyCall).args, ['pr', 'ready', '9', '--repo', 'o/r']);
  const ready = h.logs.find((l) => l.step === 'Step 2 (mark ready)');
  assert.equal(ready.status, 'AUTO');
  assert.equal(ready.text, 'undrafted PR #9 (was draft).');
  assert.equal(ready.args[ready.args.indexOf('--reversibility') + 1], 'high (gh pr ready 9 --undo)');
  for (const step of ['merge-closing-links', 'merge-compose', 'merge-ready']) {
    assert.deepEqual(h.events.filter((e) => e.step === step).map((e) => e.status), ['ok'], step);
  }
});

test('compose argv: --tag auto-merge, --pr, --out-dir under the run dir, --keep-open only when closing-links names the record', async () => {
  const outDir = path.join(CTX.runDir, 'merge-subject');
  const none = mergeHarness({ closingLinks: closingReply({ action: 'clean', keepOpen: [] }) });
  await merge(CTX, none.deps);
  const a = nodeCalls(none, 'compose-subject.js')[0];
  assert.deepEqual(a.args.slice(1), ['7', '--repo', 'o/r', '--tag', 'auto-merge', '--pr', '9', '--out-dir', outDir]);
  assert.equal(a.cwd, CTX.mainCheckout);
  assert.equal(a.timeout, 120000);
  const keep = mergeHarness({ closingLinks: closingReply({ action: 'unlinked', keepOpen: [7, 12] }) });
  await merge(CTX, keep.deps);
  assert.deepEqual(nodeCalls(keep, 'compose-subject.js')[0].args.slice(1),
    ['7', '--repo', 'o/r', '--tag', 'auto-merge', '--keep-open', '7', '--pr', '9', '--out-dir', outDir]);
  const other = mergeHarness({ closingLinks: closingReply({ action: 'unlinked', keepOpen: [12] }) });
  await merge(CTX, other.deps);
  assert.ok(!nodeCalls(other, 'compose-subject.js')[0].args.includes('--keep-open'));
  assert.equal(keep.calls.find((c) => c.kind === 'readFile' && base(c.args[0]) === 'title.txt').args[0], path.join(outDir, 'title.txt'));
});

test('closing links: still-linked is left for post-merge Step 4.0 and named in the event; no SKIP', async () => {
  const h = mergeHarness({ closingLinks: closingReply({ action: 'still-linked', keepOpen: [7] }) });
  await merge(CTX, h.deps);
  const e = h.events.find((x) => x.step === 'merge-closing-links');
  assert.equal(e.status, 'ok');
  assert.match(e.detail, /still-linked.*post-merge Step 4\.0/);
  assert.ok(nodeCalls(h, 'compose-subject.js')[0].args.includes('--keep-open'));
  assert.deepEqual(skipsOf(h), []);
});

test('closing-links exit 3 warns, logs a SKIP and proceeds; exit 5 proceeds without a second SKIP', async () => {
  const skipText = (code) => `condition: closing-links.js exited ${code} → fallback: closing links not checked this merge`;
  const three = mergeHarness({ closingLinks: { code: 3, stdout: '', stderr: 'run dir not anchored' } });
  const r3 = await merge(CTX, three.deps);
  assert.equal(r3.outcome, 'merged');
  assert.ok(!nodeCalls(three, 'compose-subject.js')[0].args.includes('--keep-open'));
  assert.equal(skipsOf(three).length, 1);
  assert.equal(skipsOf(three)[0].step, 'Closing links (pre-merge) (degraded)');
  assert.equal(skipsOf(three)[0].text, skipText(3));
  const ri = skipsOf(three)[0].args.indexOf('--reversibility');
  assert.equal(skipsOf(three)[0].args[ri + 1], 'n/a');
  const ev3 = three.events.find((e) => e.step === 'merge-closing-links');
  assert.equal(ev3.status, 'ok');
  assert.match(ev3.detail, /exit 3/);
  for (const code of [4, 5]) {
    const h = mergeHarness({ closingLinks: { code, stdout: '', stderr: 'self-logged' } });
    await merge(CTX, h.deps);
    assert.deepEqual(skipsOf(h), [], `exit ${code} is self-logged by closing-links.js`);
    const ev = h.events.find((e) => e.step === 'merge-closing-links');
    assert.equal(ev.status, 'ok');
    assert.match(ev.detail, new RegExp(`exit ${code}`));
  }
  const seven = mergeHarness({ closingLinks: { code: 7, stdout: '', stderr: 'x' } });
  await merge(CTX, seven.deps);
  assert.equal(skipsOf(seven)[0].text, skipText(7));
  const nul = mergeHarness({ closingLinks: { code: null, stdout: '', stderr: 'timed out' } });
  await merge(CTX, nul.deps);
  assert.equal(skipsOf(nul).length, 1);
});

test('closing links: exit-0 degraded results proceed with keepOpen [] and log one SKIP, except gh-absent (self-logged by the CLI)', async () => {
  const rows = [
    [closingReply({ action: 'gh-absent', keepOpen: [7] }), null],
    [closingReply({ action: 'no-pr', keepOpen: [7] }), /exited 0 with action no-pr →/],
    [closingReply({ action: 'no-fixes-span', keepOpen: [7] }), /exited 0 with action no-fixes-span →/],
    [closingReply({ action: 'mystery', keepOpen: [7] }), /exited 0 with action mystery →/],
    [{ code: 0, stdout: 'not json', stderr: '' }, /exited 0 with unparseable output →/],
    [{ code: 0, stdout: JSON.stringify({ action: 'clean' }), stderr: '' }, /exited 0 with action clean →/],
    [{ code: 0, stdout: 'null', stderr: '' }, /exited 0 with unparseable output →/],
  ];
  for (const [closingLinks, skip] of rows) {
    const h = mergeHarness({ closingLinks });
    const r = await merge(CTX, h.deps);
    assert.equal(r.outcome, 'merged', JSON.stringify(closingLinks));
    assert.ok(!nodeCalls(h, 'compose-subject.js')[0].args.includes('--keep-open'), JSON.stringify(closingLinks));
    assert.equal(h.events.find((e) => e.step === 'merge-closing-links').status, 'ok');
    const skips = skipsOf(h);
    if (!skip) {
      assert.deepEqual(skips, [], 'gh-absent is self-logged by closing-links.js');
      continue;
    }
    assert.equal(skips.length, 1, JSON.stringify(closingLinks));
    assert.equal(skips[0].step, 'Closing links (pre-merge) (degraded)');
    assert.match(skips[0].text, skip);
    assert.match(skips[0].text, /fallback: closing links not checked this merge$/);
    assert.equal(skips[0].args[skips[0].args.indexOf('--reversibility') + 1], 'n/a');
  }
});

test('AC7.1: compose-subject exit 1 is compose-refused with the reduced stderr line, PR still draft', async () => {
  const h = mergeHarness({ compose: { code: 1, stdout: '', stderr: 'compose-subject.js: record(s) #7 carry no non-empty "## Release Note" section\nsecond line\n' } });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'compose-refused', mergeCommit: null, postMerge: null });
  assert.match(r.detail, /carry no non-empty/);
  assert.doesNotMatch(r.detail, /second line|"|#7/);
  assert.ok(!h.calls.some(isReadyCall), 'no gh pr ready recorded');
  assert.ok(!h.calls.some((c) => isGh('pr', 'view')(c)), 'the isDraft read comes after compose');
  assertNoReadyNoMerge(h);
  assert.deepEqual(h.events.filter((e) => e.step === 'merge-compose').map((e) => e.status), ['stop']);
});

test('AC11.10: compose-subject exit 2 is gh-absent, no ready', async () => {
  const h = mergeHarness({ compose: { code: 2, stdout: '', stderr: 'compose-subject.js: origin host "git.example.com" has no GitHub signal\nmore\n' } });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'gh-absent', mergeCommit: null, postMerge: null });
  assert.match(r.detail, /origin host .*git\.example\.com.* has no GitHub signal/);
  assert.doesNotMatch(r.detail, /more|"/);
  const bare = mergeHarness({ compose: { code: 2, stdout: '', stderr: '' } });
  assert.equal((await merge(CTX, bare.deps)).detail, 'compose-subject.js could not use gh');
  assertNoReadyNoMerge(h);
});

test('compose: exit 3, another exit or a timeout is unclassified naming the exit; empty or unreadable title.txt is unclassified', async () => {
  for (const code of [3, 9, null]) {
    const h = mergeHarness({ compose: { code, stdout: '', stderr: 'read failed' } });
    const r = await merge(CTX, h.deps);
    assert.equal(r.reason, 'unclassified');
    assert.equal(r.detail, `compose: compose-subject.js exited ${code}`);
    assertNoReadyNoMerge(h);
  }
  for (const title of ['', '  \n', new Error('ENOENT')]) {
    const h = mergeHarness({ title });
    const r = await merge(CTX, h.deps);
    assert.equal(r.reason, 'unclassified');
    assert.match(r.detail, /^compose: .*title/);
    assertNoReadyNoMerge(h);
  }
});

test('compose: the composed event carries the title.txt text, never the single-quoted stdout line', async () => {
  const h = mergeHarness({ title: 'feat: a title\n', compose: { code: 0, stdout: "SUBJECT_TITLE='from stdout'\n", stderr: '' } });
  await merge(CTX, h.deps);
  const ev = h.events.find((e) => e.step === 'merge-compose');
  assert.equal(ev.status, 'ok');
  assert.doesNotMatch(ev.detail, /from stdout/);
});

test('AC4.3: an already-ready PR skips gh pr ready and logs the skip', async () => {
  const h = mergeHarness({ isDraft: false });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.ok(!h.calls.some(isReadyCall));
  const l = h.logs.find((x) => x.step === 'Step 2 (mark ready)');
  assert.equal(l.status, 'AUTO');
  assert.equal(l.text, 'PR #9 already ready — skipped gh pr ready.');
  assert.equal(l.args[l.args.indexOf('--reversibility') + 1], 'n/a (no state change)');
});

test('AC4.4: a failed isDraft read, a non-boolean isDraft or a failed gh pr ready is ready-failed and no merge call', async () => {
  const readyErr = Object.assign(new Error('Command failed: gh pr ready 9 --repo o/r'), { stderr: 'GraphQL: Resource not accessible\n' });
  const rows = [
    [{ isDraft: new Error('HTTP 502') }, /isDraft/],
    [{ isDraft: 'not json' }, /isDraft/],
    [{ isDraft: '{"isDraft":"yes"}' }, /isDraft/],
    [{ isDraft: '{}' }, /isDraft/],
    [{ isDraft: 'null' }, /isDraft/],
    [{ isDraft: true, ready: readyErr }, /Resource not accessible/],
  ];
  for (const [over, detail] of rows) {
    const h = mergeHarness(over);
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'ready-failed', mergeCommit: null, postMerge: null }, JSON.stringify(over));
    assert.match(r.detail, detail);
    assert.doesNotMatch(r.detail, /Command failed|--repo/);
    assert.ok(!h.calls.some(isMergeCall));
    const last = h.events[h.events.length - 1];
    assert.deepEqual([last.step, last.status], ['merge-ready', 'stop']);
    assert.ok(!h.logs.some((l) => l.step === 'Step 2 (mark ready)'), 'no AUTO line for a failed ready');
  }
});

test('mark ready: compose precedes ready, and a failed log write never stops the step', async () => {
  const h = mergeHarness({ logReply: { code: 1, stdout: '', stderr: 'x' } });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  const order = h.calls.map((c) => (c.kind === 'node' ? base(c.args[0]) : isReadyCall(c) ? 'ready' : null)).filter(Boolean);
  assert.ok(order.indexOf('compose-subject.js') < order.indexOf('ready'));
  assert.match(h.events.find((e) => e.step === 'merge-ready').detail, /log:Step 2 \(mark ready\)/);
});

// ---- Task 3: the merge-verification gate, Red path, Conflict path ----

const isGateRead = (c) => restKind(c) === 'pull';
const isReread = (c) => isGh('pr', 'view')(c) && c.args.includes(REREAD_FIELDS);
const isUndo = (c) => isReadyCall(c) && c.args.includes('--undo');
const isParkCall = (c) => ['label', 'issue'].includes(c.args[0]) && ['list', 'create', 'edit', 'comment'].includes(c.args[1]);
const WAIT = leverReply({ value: 'wait', source: 'run-config' });
const seq = (...xs) => { let i = 0; return () => xs[Math.min(i++, xs.length - 1)]; };
const PARKED_DESC = 'Bot state: merge-verification parked it (CI red/timed-out) — auto:* grants stay intact';
const FAILING_CHECK = { __typename: 'CheckRun', name: 'unit', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'u' };
const PENDING_CHECK = { ...GREEN_CHECK, status: 'IN_PROGRESS', conclusion: null };
const B = 'b'.repeat(40);
const lastEvent = (h) => h.events[h.events.length - 1];
// The mode of the last merge call a run made: --auto (merge-when-green) or immediate; null for none.
const modeOf = (h) => {
  const m = h.calls.filter(isMergeCall);
  if (!m.length) return null;
  return m[m.length - 1].args.includes('--auto') ? 'auto' : 'immediate';
};
const shortOf = (c) => (c.kind === 'node' ? base(c.args[0]) : restKind(c) ? `gh api ${restKind(c)}` : c.kind === 'gh' ? `gh ${c.args.slice(0, 2).join(' ')}` : c.kind);
// Calls after the first match, up to the post-merge sequence (which the Task 6 tests below read in full via afterAll).
const beforePostMerge = (calls) => {
  const pm = calls.findIndex(isNode('post-merge-run.js'));
  return pm === -1 ? calls : calls.slice(0, pm);
};
const afterAll = (h, pred) => h.calls.slice(h.calls.findIndex(pred) + 1);
const after = (h, pred) => {
  const rest = afterAll(h, pred);
  const pm = rest.findIndex(isNode('post-merge-run.js'));
  return pm === -1 ? rest : rest.slice(0, pm);
};
const noMerge = (h) => assert.ok(!h.calls.some(isMergeCall), 'no gh pr merge');

test('AC4.2: the gate reads state, the head runs and ready-run, each as specified', async () => {
  const h = mergeHarness();
  await merge(CTX, h.deps);
  assert.equal(modeOf(h), 'auto');
  const g = h.calls.findIndex(isGateRead);
  assert.deepEqual(h.calls.slice(g, g + 4).map((c) => c.args),
    [['api', PULL_PATH], ['api', CHECK_RUNS_PATH], ['api', STATUS_PATH], ['api', RUNS_PATH]]);
  const rr = h.calls[g + 4];
  assert.equal(base(rr.args[0]), 'ready-run.js');
  assert.deepEqual(rr.args.slice(1), ['--pr', '9', '--sha', CTX.head, '--direct']);
  assert.equal(rr.cwd, CTX.mainCheckout);
  assert.equal(rr.timeout, 120000);
  assert.deepEqual(rr.env, { HARNESS: '1' });
  assert.deepEqual(beforePostMerge(h.calls.slice(g + 5)).map(shortOf), ['accept-park.js', 'accept-park.js', 'gh issue view', 'ghCreate', 'gh pr view'],
    'then the local acceptance park check (Step 2.9), the pre-merge label read, the merge call and the confirmation read');
  assert.deepEqual(h.events.filter((e) => e.step === 'merge-gate').map((e) => e.status), ['ok']);
  assert.match(h.events.find((e) => e.step === 'merge-gate').detail, /green/);
});

test('AC5.1–AC5.6: red, draft-skip and read failures never merge', async () => {
  const failingRun = (workflowName, conclusion = 'failure') => ({ name: workflowName, workflowName, status: 'completed', conclusion, url: 'u' });
  const parks = [
    // [name, over, reason, parkComment's names/files]
    ['rollup FAILURE', { prState: { statusCheckRollup: [GREEN_CHECK, FAILING_CHECK] } }, 'check-failed:unit', { names: ['unit'] }],
    ['rollup red beats a pending entry', { prState: { statusCheckRollup: [PENDING_CHECK, FAILING_CHECK] } }, 'check-failed:unit', { names: ['unit'] }],
    ['status context ERROR', { prState: { statusCheckRollup: [{ context: 'ci/legacy', state: 'ERROR', targetUrl: 'u' }] } }, 'check-failed:ci/legacy', { names: ['ci/legacy'] }],
    ['head run completed/failure', { runs: [GREEN_RUN, failingRun('lint')] }, 'check-failed:lint', { names: ['lint'] }],
    ['head run completed/timed_out', { runs: [failingRun('build', 'timed_out')] }, 'check-failed:build', { names: ['build'] }],
    ['ready-run red', { readyRun: { state: 'red', failing: [{ name: 'e2e', url: 'u' }], draftSkipWithoutReadyTrigger: [] } }, 'check-failed:e2e', { names: ['e2e'] }],
    ['names de-duplicated, rollup then runs then ready-run', {
      prState: { statusCheckRollup: [{ ...FAILING_CHECK, name: 'lint' }] },
      runs: [failingRun('lint')],
      readyRun: { state: 'red', failing: [{ name: 'lint' }, { name: 'e2e' }], draftSkipWithoutReadyTrigger: [] },
    }, 'check-failed:lint,e2e', { names: ['lint', 'e2e'] }],
    ['draft-skip', { readyRun: { state: 'draft-skip-without-ready-trigger', failing: [], draftSkipWithoutReadyTrigger: ['.github/workflows/test.yml'] } },
      'draft-skip-without-ready-trigger:.github/workflows/test.yml', { files: ['.github/workflows/test.yml'] }],
    ['red beats draft-skip', {
      prState: { statusCheckRollup: [FAILING_CHECK] },
      readyRun: { state: 'draft-skip-without-ready-trigger', failing: [], draftSkipWithoutReadyTrigger: ['.github/workflows/test.yml'] },
    }, 'check-failed:unit', { names: ['unit'] }],
    ['ready-run red with no failing names', { readyRun: { state: 'red', failing: [], draftSkipWithoutReadyTrigger: [] } },
      'check-failed:unnamed', { names: ['unnamed'] }],
  ];
  for (const [name, over, reason, info] of parks) {
    const h = mergeHarness(over);
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason, mergeCommit: null, postMerge: null }, name);
    noMerge(h);
    assert.ok(!h.calls.some(isUndo), `${name}: PR not re-drafted`);
    assert.ok(!h.calls.some((c) => isGh('pr', 'comment')(c)), `${name}: no PR comment`);
    assert.deepEqual(afterAll(h, (c) => c.kind === 'node' && base(c.args[0]) === 'ready-run.js').map(shortOf),
      ['gh label list', 'gh issue edit', 'gh issue view', 'gh issue comment', 'log-decision.js'], name);
    assert.deepEqual(h.calls.find((c) => isGh('issue', 'edit')(c)).args, ['issue', 'edit', '--repo', 'o/r', '--add-label', 'bot:parked', '--', '7']);
    const comments = h.calls.filter((c) => isGh('issue', 'comment')(c));
    assert.equal(comments.length, 1, name);
    const body = parkComment({ value: 'merge-when-green', reason, pr: 9, ...info });
    assert.deepEqual(comments[0].args, ['issue', 'comment', '--repo', 'o/r', '--body', body, '--', '7'], name);
    assert.match(body, info.files ? /Resume once its workflow is fixed or a post-ready run lands\.$/ : /Resume once green\.$/, name);
    const log = h.logs.find((l) => l.step === 'Step 2.5 (merge-verification gate)');
    assert.equal(log.status, 'AUTO');
    assert.equal(log.text, `parked — ${reason} on PR #9; bot:parked applied to #7`, name);
    assert.equal(log.args[log.args.indexOf('--reversibility') + 1], 'high (label removal + resume)');
    assert.equal(log.args[log.args.indexOf('--lever') + 1], 'merge-verification=merge-when-green (run-config)');
    assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-park', 'stop'], name);
    assert.ok(!h.events.some((e) => e.step === 'merge-call'), name);
  }
  // The literal comment, so the template is pinned apart from parkComment itself.
  const lit = mergeHarness({ prState: { statusCheckRollup: [FAILING_CHECK] } });
  await merge(CTX, lit.deps);
  assert.equal(lit.calls.find((c) => isGh('issue', 'comment')(c)).args[5],
    'Parked by merge-verification (merge-when-green): unit on PR #9. Resume once green.');

  const failures = [
    ['state read throws', { prState: new Error('HTTP 502') }],
    ['state read unparseable', { prState: 'not json' }],
    ['state read without a rollup list', { prState: { statusCheckRollup: null } }],
    ['state read without a state', { prState: { state: undefined } }],
    ['state read without headRefOid', { prState: { headRefOid: null } }],
    ['run list throws', { runs: new Error('HTTP 502') }],
    ['run list not an array', { runs: '{"runs":[]}' }],
    ['run list unparseable', { runs: 'nope' }],
    ['ready-run exit 2', { readyRun: { code: 2, stdout: '', stderr: 'usage' } }],
    ['ready-run timed out', { readyRun: { code: null, stdout: '', stderr: '' } }],
    ['ready-run read-failed', { readyRun: { state: 'read-failed', reason: 'timeline read failed' } }],
    ['ready-run without a state', { readyRun: { failing: [] } }],
    ['ready-run unparseable', { readyRun: { code: 0, stdout: 'nope', stderr: '' } }],
    ['ready-run unknown state', { readyRun: { state: 'mystery' } }],
  ];
  for (const [name, over] of failures) {
    const h = mergeHarness(over);
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'state-read-failed', mergeCommit: null, postMerge: null }, name);
    assert.ok(!h.calls.some(isParkCall), `${name}: parks nothing`);
    assert.ok(!h.calls.some(isUndo), name);
    noMerge(h);
    assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-gate', 'stop'], name);
  }
  // A ready-run read-failed names its own reason in the detail.
  const rf = mergeHarness({ readyRun: { state: 'read-failed', reason: 'timeline read failed' } });
  assert.equal((await merge(CTX, rf.deps)).detail, 'ready-run read-failed: timeline read failed');
  for (const state of ['CLOSED', 'MERGED']) {
    const h = mergeHarness({ prState: { state, statusCheckRollup: [FAILING_CHECK] } });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'pr-not-open', mergeCommit: null, postMerge: null }, state);
    // CLOSED is named in other words (prStateWords), though neutralize would now keep a bare `closed`.
    assert.equal(r.detail, state === 'CLOSED' ? 'PR state shut, not merged' : 'PR state MERGED', state);
    assert.deepEqual(afterAll(h, isGateRead), [], `${state}: no further call`);
    noMerge(h);
  }
});

test('AC5.7: label still missing after one retry re-drafts the PR and says so', async () => {
  for (const [addLabel, error] of [['noop', 'label missing after retry'], [new Error('HTTP 502'), 'label add failed: HTTP 502']]) {
    const h = mergeHarness({ prState: { statusCheckRollup: [FAILING_CHECK] }, addLabel });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'check-failed:unit', mergeCommit: null, postMerge: null });
    assert.deepEqual(afterAll(h, (c) => c.kind === 'node' && base(c.args[0]) === 'ready-run.js').map(shortOf),
      ['gh label list', 'gh issue edit', 'gh issue view', 'gh issue edit', 'gh issue view', 'gh pr ready', 'gh issue comment', 'log-decision.js']);
    const undos = h.calls.filter(isUndo);
    assert.equal(undos.length, 1);
    assert.deepEqual(undos[0].args, ['pr', 'ready', '9', '--repo', 'o/r', '--undo']);
    const ev = h.events.find((e) => e.step === 'merge-park');
    assert.equal(ev.status, 'stop');
    assert.equal(ev.extra.parked, false);
    assert.match(ev.detail, /bot:parked NOT applied/);
    assert.match(ev.detail, /re-drafted/);
    assert.equal(h.logs.find((l) => l.step === 'Step 2.5 (merge-verification gate)').text,
      `parked — check-failed:unit on PR #9; bot:parked NOT applied to #7 (${error}); PR re-drafted as the fallback lock`);
    noMerge(h);
  }
  // Applied on the retry: no re-draft.
  const retry = mergeHarness({ prState: { statusCheckRollup: [FAILING_CHECK] }, addLabel: seq('noop', undefined) });
  await merge(CTX, retry.deps);
  assert.equal(retry.calls.filter((c) => isGh('issue', 'edit')(c)).length, 2);
  assert.ok(!retry.calls.some(isUndo));
  assert.equal(retry.logs.find((l) => l.step === 'Step 2.5 (merge-verification gate)').text,
    'parked — check-failed:unit on PR #9; bot:parked applied to #7');
});

test('AC5.8: bot:parked is bootstrapped (label create) when the repo lacks it', async () => {
  for (const labelList of ['', 'bot:parked-old\n']) {
    const h = mergeHarness({ prState: { statusCheckRollup: [FAILING_CHECK] }, labelList });
    await merge(CTX, h.deps);
    assert.deepEqual(h.calls.find((c) => isGh('label', 'list')(c)).args,
      ['label', 'list', '--repo', 'o/r', '--search', 'bot:parked', '--json', 'name', '-q', '.[].name']);
    const create = h.calls.findIndex((c) => isGh('label', 'create')(c));
    assert.deepEqual(h.calls[create].args,
      ['label', 'create', 'bot:parked', '--repo', 'o/r', '--color', '6A737D', '--description', PARKED_DESC], JSON.stringify(labelList));
    assert.ok(create < h.calls.findIndex((c) => isGh('issue', 'edit')(c)), 'created before the add');
  }
  const present = mergeHarness({ prState: { statusCheckRollup: [FAILING_CHECK] } });
  await merge(CTX, present.deps);
  assert.ok(!present.calls.some((c) => isGh('label', 'create')(c)));
});

test('park: a failed bootstrap read or record comment never changes the reason, and the event names it', async () => {
  const h = mergeHarness({
    prState: { statusCheckRollup: [FAILING_CHECK] },
    issueComment: Object.assign(new Error('Command failed: gh issue comment --body x'), { stderr: 'HTTP 502\n' }),
    script: [[isGh('label', 'list'), new Error('HTTP 500')]],
  });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'check-failed:unit', mergeCommit: null, postMerge: null });
  assert.ok(h.calls.some((c) => isGh('issue', 'edit')(c)), 'the add still runs');
  assert.ok(!h.calls.some(isUndo), 'the add landed, so no fallback');
  const ev = h.events.find((e) => e.step === 'merge-park');
  assert.equal(ev.extra.parked, true);
  assert.match(ev.detail, /label bootstrap failed/);
  assert.match(ev.detail, /record comment failed: HTTP 502/);
  assert.doesNotMatch(ev.detail, /Command failed|--body/);
  noMerge(h);
});

test('AC6.1: DIRTY or CONFLICTING on the first read is conflict: one PR comment, no further call', async () => {
  const text = 'Merge stopped: PR #9 conflicts with main. The driver does not update a conflicting branch; resolve the conflict and run the record again.';
  assert.equal(conflictComment({ pr: 9, base: 'main' }), text);
  const rows = [{ mergeStateStatus: 'DIRTY' }, { mergeable: 'CONFLICTING' }, { mergeStateStatus: 'DIRTY', statusCheckRollup: [FAILING_CHECK] }];
  for (const lever of [undefined, WAIT]) {
    for (const prState of rows) {
      const h = mergeHarness({ prState, verification: lever });
      const r = await merge(CTX, h.deps);
      assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'conflict', mergeCommit: null, postMerge: null }, JSON.stringify(prState));
      assert.deepEqual(afterAll(h, isGateRead).map((c) => [c.kind, c.args]), [['gh', ['pr', 'comment', '--repo', 'o/r', '--body', text, '--', '9']]]);
      assert.ok(!h.calls.some((c) => c.kind === 'git'));
      assert.ok(!h.calls.some(isUndo), 'PR left ready');
      assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-conflict', 'stop']);
    }
  }
  // AC6: "on any read" — a DIRTY or CONFLICTING wait re-read is conflict too, with no merge call.
  for (const reread of [{ mergeStateStatus: 'DIRTY' }, { mergeable: 'CONFLICTING' }]) {
    const w = mergeHarness({ verification: WAIT, reread });
    const r = await merge(CTX, w.deps);
    assert.equal(r.reason, 'conflict', JSON.stringify(reread));
    assert.deepEqual(afterAll(w, isReread).map((c) => c.args), [['pr', 'comment', '--repo', 'o/r', '--body', text, '--', '9']], JSON.stringify(reread));
    noMerge(w);
  }
  // The re-read asks for mergeable, and a re-read without it is unusable, never a guess.
  const noField = mergeHarness({ verification: WAIT, reread: JSON.stringify({ state: 'OPEN', mergeStateStatus: 'CLEAN', headRefOid: CTX.head }) });
  assert.equal((await merge(CTX, noField.deps)).reason, 'state-read-failed');
  noMerge(noField);
  // A failed comment still stops as conflict, and the event says the comment failed.
  const f = mergeHarness({ prState: { mergeable: 'CONFLICTING' }, script: [[isGh('pr', 'comment'), new Error('HTTP 502')]] });
  assert.equal((await merge(CTX, f.deps)).reason, 'conflict');
  assert.match(lastEvent(f).detail, /PR comment failed/);
});

test('AC9.1: a first read whose headRefOid differs from ctx.head is moving-target, no merge call', async () => {
  for (const lever of [undefined, WAIT]) {
    const h = mergeHarness({ prState: { headRefOid: B }, verification: lever });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'moving-target', mergeCommit: null, postMerge: null });
    assert.deepEqual(afterAll(h, isGateRead), []);
    assert.ok(!h.events.some((e) => e.step === 'merge-call'));
    noMerge(h);
  }
});

test('AC9.2: a head change between the first read and the re-read re-enters once and then merges (wait)', async () => {
  const h = mergeHarness({ verification: WAIT, reread: seq({ headRefOid: B }, {}) });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.equal(modeOf(h), 'immediate');
  assert.equal(nodeCalls(h, 'compose-subject.js').length, 2, 'initial before ready, and the re-entry');
  // The re-entry recomposes only after its own first read's guards pass, before the handoff.
  assert.deepEqual(after(h, (c) => isReadyCall(c)).map(shortOf), [
    'log-decision.js', 'gh api pull', 'gh api checks', 'gh api status', 'gh api runs', 'ready-run.js', 'gh pr view',
    'gh api pull', 'gh api checks', 'gh api status', 'gh api runs', 'ready-run.js', 'compose-subject.js', 'readFile', 'gh pr view',
    'accept-park.js', 'accept-park.js', 'gh issue view', 'ghCreate', 'gh pr view',
  ]);
  assert.equal(h.calls.filter(isGateRead).length, 2);
  assert.equal(h.calls.filter(isReread).length, 2);
  assert.equal(h.calls.filter(isReadyCall).length, 1, 'the re-entry does not mark ready again');
  assert.ok(h.events.some((e) => e.step === 'merge-gate' && /re-enter/.test(e.detail)));
  // A state no longer OPEN on the re-read re-enters too; the re-entry's first read decides.
  const m = mergeHarness({ verification: WAIT, reread: { state: 'MERGED' }, prState: seq({}, { state: 'MERGED' }) });
  assert.equal((await merge(CTX, m.deps)).reason, 'pr-not-open');
  assert.equal(nodeCalls(m, 'compose-subject.js').length, 1, 'a re-entry that stops composes nothing');
  assert.equal(m.calls.filter(isReread).length, 1);
  // The re-entry's first read must again equal ctx.head.
  const moved = mergeHarness({ verification: WAIT, reread: { headRefOid: B }, prState: seq({}, { headRefOid: B }) });
  assert.equal((await merge(CTX, moved.deps)).reason, 'moving-target');
  assert.equal(moved.calls.filter(isGateRead).length, 2);
  assert.equal(nodeCalls(moved, 'compose-subject.js').length, 1, 'a re-entry that stops composes nothing');
  // A re-entry that parks composes nothing either.
  const parked = mergeHarness({ verification: WAIT, reread: { headRefOid: B }, prState: seq({}, { statusCheckRollup: [FAILING_CHECK] }) });
  assert.equal((await merge(CTX, parked.deps)).reason, 'check-failed:unit');
  assert.equal(nodeCalls(parked, 'compose-subject.js').length, 1);
  // A compose refusal on re-entry returns its reason with the PR ready, and the event says so.
  const refused = mergeHarness({
    verification: WAIT, reread: seq({ headRefOid: B }, {}),
    compose: seq({ code: 0, stdout: '', stderr: '' }, { code: 1, stdout: '', stderr: 'compose-subject.js: no type label\n' }),
  });
  const rr = await merge(CTX, refused.deps);
  assert.equal(rr.reason, 'compose-refused');
  assert.ok(!refused.calls.some(isUndo));
  assert.equal(refused.calls.filter(isGateRead).length, 2, 'the recompose follows the re-entry read');
  assert.equal(refused.calls.filter(isReread).length, 1, 'a refusal hands off nothing');
  const stops = refused.events.filter((e) => e.step === 'merge-compose');
  assert.deepEqual(stops.map((e) => e.status), ['ok', 'stop']);
  assert.match(stops[1].detail, /re-entry.*PR left ready/);
  noMerge(refused);
});

test('AC9.3: two changes return moving-target', async () => {
  const h = mergeHarness({ verification: WAIT, reread: { headRefOid: B } });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'moving-target', mergeCommit: null, postMerge: null });
  assert.equal(h.calls.filter(isGateRead).length, 2);
  assert.equal(h.calls.filter(isReread).length, 2);
  assert.equal(nodeCalls(h, 'compose-subject.js').length, 2);
  assert.deepEqual(afterAll(h, (c) => h.calls.filter(isReread)[1] === c), []);
  assert.ok(!h.events.some((e) => e.step === 'merge-call'));
  noMerge(h);
});

test('AC8.2: merge-when-green pending with BLOCKED arms; pending with CLEAN runs the wait row (watch)', async () => {
  const green = mergeHarness();
  await merge(CTX, green.deps);
  assert.equal(modeOf(green), 'auto');
  assert.ok(!green.calls.some(isReread));
  const blocked = mergeHarness({ prState: { statusCheckRollup: [PENDING_CHECK], mergeStateStatus: 'BLOCKED' } });
  await merge(CTX, blocked.deps);
  assert.equal(modeOf(blocked), 'auto');
  assert.ok(!blocked.calls.some(isReread));
  const pendings = [
    ['a rollup entry not COMPLETED', { prState: { statusCheckRollup: [PENDING_CHECK] } }],
    ['an empty rollup', { prState: { statusCheckRollup: [] } }],
    ['a head run not completed', { runs: [{ ...GREEN_RUN, status: 'in_progress', conclusion: '' }] }],
    ['ready-run awaiting', { readyRun: { state: 'awaiting', failing: [], draftSkipWithoutReadyTrigger: [] } }],
    ['a status context PENDING', { prState: { statusCheckRollup: [{ context: 'ci/x', state: 'PENDING' }] } }],
    ['a held rollup entry (CANCELLED), #3467', { prState: { statusCheckRollup: [{ ...GREEN_CHECK, conclusion: 'CANCELLED' }] } }],
    ['a held head run (cancelled), #3467', { runs: [{ ...GREEN_RUN, conclusion: 'cancelled' }] }],
  ];
  for (const [name, over] of pendings) {
    const h = mergeHarness(over);
    const r = await merge(CTX, h.deps);
    // Pending and not BLOCKED: the wait row's bounded watch, which these constant reads never leave.
    assert.equal(r.reason, 'checks-pending-timeout', name);
    assert.ok(!h.calls.some(isReread), name);
    assert.ok(h.calls.some(isParkCall), name);
    noMerge(h);
  }
  // A not-applicable ready-run is no requirement: green.
  const na = mergeHarness({ readyRun: { state: 'not-applicable', failing: [], draftSkipWithoutReadyTrigger: [] } });
  await merge(CTX, na.deps);
  assert.equal(modeOf(na), 'auto');
});

test('AC8.3: wait re-reads state and compares the head before the immediate merge', async () => {
  const h = mergeHarness({ verification: WAIT });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.equal(modeOf(h), 'immediate');
  const rereads = h.calls.filter(isReread);
  assert.equal(rereads.length, 1);
  assert.deepEqual(rereads[0].args, ['pr', 'view', '9', '--repo', 'o/r', '--json', REREAD_FIELDS]);
  assert.ok(h.calls.indexOf(rereads[0]) > h.calls.findIndex((c) => isNode('ready-run.js')(c)));
  assert.deepEqual(after(h, isReread).map(shortOf), ['accept-park.js', 'accept-park.js', 'gh issue view', 'ghCreate', 'gh pr view'],
    'the re-read is the last state read before the merge call');
  assert.ok(!h.calls.some((c) => c.args.includes('--auto')));
  // A re-read that fails is state-read-failed, no merge.
  const f = mergeHarness({ verification: WAIT, reread: new Error('HTTP 502') });
  assert.equal((await merge(CTX, f.deps)).reason, 'state-read-failed');
  const g = mergeHarness({ verification: WAIT, reread: '{"state":"OPEN"}' });
  assert.equal((await merge(CTX, g.deps)).reason, 'state-read-failed');
  // wait never arms: a BLOCKED pending read watches.
  const blocked = mergeHarness({ verification: WAIT, prState: { statusCheckRollup: [PENDING_CHECK], mergeStateStatus: 'BLOCKED' } });
  assert.equal((await merge(CTX, blocked.deps)).reason, 'checks-pending-timeout');
  noMerge(blocked);
});

test('AC8.4: a state read always precedes the first merge call under every lever value', async () => {
  const levers = [
    leverReply({ value: 'merge-when-green', source: 'run-config' }),
    WAIT,
    leverReply({ value: 'off', source: 'run-config' }),
    leverReply({ value: '', source: 'default' }),
    { code: 1, message: 'x' },
  ];
  for (const verification of levers) {
    const h = mergeHarness({ verification });
    await merge(CTX, h.deps);
    assert.ok(modeOf(h), JSON.stringify(verification));
    const steps = h.events.map((e) => e.step);
    assert.ok(steps.indexOf('merge-gate') >= 0 && steps.indexOf('merge-gate') < steps.indexOf('merge-call'), JSON.stringify(verification));
    assert.ok(h.calls.some(isGateRead));
    if (modeOf(h) === 'immediate') assert.ok(h.calls.some(isReread), 'wait re-reads before the immediate merge');
  }
});

test('parkComment and conflictComment are fixed templates with reduced free text', () => {
  assert.equal(parkComment({ value: 'wait', reason: 'check-failed:unit,lint', pr: 9, names: ['unit', 'lint'] }),
    'Parked by merge-verification (wait): unit, lint on PR #9. Resume once green.');
  assert.equal(parkComment({ value: 'merge-when-green', reason: 'checks-pending-timeout', pr: 9 }),
    'Parked by merge-verification (merge-when-green): checks still pending after 15m on PR #9. Resume once green.');
  assert.equal(parkComment({ value: 'wait', reason: 'draft-skip-without-ready-trigger:.github/workflows/test.yml', pr: 9, files: ['.github/workflows/test.yml'] }),
    'Parked by merge-verification (wait): .github/workflows/test.yml skips drafts with no ready_for_review trigger — add ready_for_review to its types (_shared/ci-skips-drafts.md) on PR #9. Resume once its workflow is fixed or a post-ready run lands.');
  for (const value of ['off', '', undefined, 'closes #5']) {
    assert.match(parkComment({ value, reason: 'checks-pending-timeout', pr: 9 }), /^Parked by merge-verification \(wait\): /);
  }
  const hostile = parkComment({ value: 'wait', reason: 'check-failed:x', pr: 9, names: ['@octo `x` closes #5'] });
  assert.doesNotMatch(hostile, /@|`|#5/);
  assert.doesNotMatch(conflictComment({ pr: 9, base: '@octo/main #5' }), /@|#5/);
});

// ---- Task 4: the bounded watch (AC10, AC5's pending-timeout and read-failure clauses, AC8.2's BLOCKED arm) ----

const WATCH_POLLS = Math.ceil(MERGE_WATCH_BOUND_MS / MERGE_WATCH_POLL_MS);
const PENDING = { statusCheckRollup: [PENDING_CHECK] };
const GREEN = {};
const C = 'c'.repeat(40);
// A harness whose sleep records its argument; a poll's sleeps are the polls made.
function watchHarness(over) {
  const h = mergeHarness(over);
  const sleeps = [];
  const watchClock = [];
  const realSleep = h.deps.sleep;
  h.deps.sleep = async (ms) => { sleeps.push(ms); return realSleep(ms); };
  h.deps.watchClock = (v) => { watchClock.push(v); };
  return { ...h, sleeps, watchClock };
}
const parkLabelAdds = (h) => h.calls.filter((c) => isGh('issue', 'edit')(c) && c.args.includes('bot:parked'));
const mergeCalls = (h) => h.calls.filter(isMergeCall);

test('AC10.1: the watch constants are 15 minutes and 30 seconds', () => {
  assert.equal(MERGE_WATCH_BOUND_MS, 15 * 60 * 1000);
  assert.equal(MERGE_WATCH_POLL_MS, 30 * 1000);
});

test('AC10.2: a PR that turns conflicting mid-watch returns conflict at that poll, not checks-pending-timeout', async () => {
  for (const state of [{ mergeStateStatus: 'DIRTY' }, { mergeable: 'CONFLICTING' }]) {
    const h = watchHarness({ verification: WAIT, prState: seq(PENDING, PENDING, PENDING, { ...PENDING, ...state }) });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'conflict', mergeCommit: null, postMerge: null });
    assert.equal(h.sleeps.length, 3);
    assert.equal(h.calls.filter(isGateRead).length, 4, 'the first read and three polls');
    // The conflicting poll decides before the checks are read: only the PR comment follows its read.
    assert.deepEqual(afterAll(h, (c) => h.calls.filter(isGateRead)[3] === c).map(shortOf), ['gh pr comment']);
    assert.ok(!h.calls.some((c) => isGh('issue', 'edit')(c)), 'nothing parked');
    noMerge(h);
  }
});

test('AC10.3: a red result at any poll takes the Red path at once', async () => {
  const h = watchHarness({ verification: WAIT, prState: seq(PENDING, PENDING, { statusCheckRollup: [FAILING_CHECK] }) });
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'check-failed:unit');
  assert.equal(h.sleeps.length, 2);
  assert.equal(parkLabelAdds(h).length, 1);
  assert.ok(!h.calls.some(isUndo));
  noMerge(h);
  // A draft-skip workflow found at a poll parks the same way.
  const d = watchHarness({
    verification: WAIT,
    readyRun: seq(
      { state: 'awaiting', failing: [], draftSkipWithoutReadyTrigger: [] },
      { state: 'draft-skip-without-ready-trigger', failing: [], draftSkipWithoutReadyTrigger: ['.github/workflows/t.yml'] },
    ),
    prState: PENDING,
  });
  const dr = await merge(CTX, d.deps);
  assert.equal(dr.reason, 'draft-skip-without-ready-trigger:.github/workflows/t.yml');
  assert.equal(d.sleeps.length, 1);
  noMerge(d);
});

test('AC10.4: still pending at the bound parks as checks-pending-timeout after WATCH_POLLS polls', async () => {
  for (const verification of [WAIT, undefined]) {
    const h = watchHarness({ verification, prState: PENDING });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'checks-pending-timeout', mergeCommit: null, postMerge: null });
    assert.equal(h.sleeps.length, WATCH_POLLS);
    assert.ok(h.sleeps.every((ms) => ms === MERGE_WATCH_POLL_MS));
    assert.equal(parkLabelAdds(h).length, 1);
    const comment = h.calls.find((c) => isGh('issue', 'comment')(c));
    const body = comment.args[comment.args.indexOf('--body') + 1];
    assert.equal(body, parkComment({ value: verification ? 'wait' : 'merge-when-green', reason: 'checks-pending-timeout', pr: 9 }));
    // The minutes in the comment agree with the bound the watch waits.
    assert.match(body, new RegExp(`after ${MERGE_WATCH_BOUND_MS / 60000}m`));
    assert.ok(!h.calls.some(isUndo), 'the PR is left ready');
    noMerge(h);
  }
});

test('AC10.5: watch time is reported as ciWaitMs, on the result and on the exit event', async () => {
  const h = watchHarness({ verification: WAIT, prState: seq(PENDING, PENDING, PENDING, GREEN) });
  const r = await merge(CTX, h.deps);
  assert.equal(h.sleeps.length, 3);
  assert.ok(r.ciWaitMs >= 3 * MERGE_WATCH_POLL_MS, `ciWaitMs ${r.ciWaitMs}`);
  const watchEvents = h.events.filter((e) => e.step === 'merge-watch');
  assert.equal(watchEvents.length, 1);
  assert.equal(watchEvents[0].extra.ciWaitMs, r.ciWaitMs);
  // The watch clock is armed with the start and cleared on exit.
  assert.equal(h.watchClock.length, 2);
  assert.equal(typeof h.watchClock[0], 'number');
  assert.equal(h.watchClock[1], null);
  // Every kind of exit clears it, and a gate that never watches reports no CI wait.
  const t = watchHarness({ verification: WAIT, prState: PENDING });
  const tr = await merge(CTX, t.deps);
  assert.ok(tr.ciWaitMs >= WATCH_POLLS * MERGE_WATCH_POLL_MS);
  assert.equal(t.watchClock[t.watchClock.length - 1], null);
  const none = watchHarness({ verification: WAIT });
  assert.equal((await merge(CTX, none.deps)).ciWaitMs, 0);
  assert.equal(none.watchClock.length, 0);
});

test('AC5.9: a read failure during the watch is checks-read-failed and parks nothing', async () => {
  const cases = [
    ['the state read throws', { prState: seq(PENDING, new Error('HTTP 502')) }],
    ['the state read is unusable', { prState: seq(PENDING, '{"state":"OPEN"}') }],
    ['the head-runs read throws', { prState: PENDING, runs: seq(undefined, new Error('HTTP 502')) }],
    ['ready-run read-failed', { prState: PENDING, readyRun: seq(undefined, { state: 'read-failed', reason: 'x' }) }],
    ['ready-run exits non-zero', { prState: PENDING, readyRun: seq(undefined, { code: 3, stdout: '', stderr: '' }) }],
  ];
  for (const [name, over] of cases) {
    const h = watchHarness({ verification: WAIT, ...over });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'checks-read-failed', mergeCommit: null, postMerge: null }, name);
    assert.equal(h.sleeps.length, 1, name);
    assert.ok(!h.calls.some((c) => isGh('issue', 'edit')(c) || isGh('issue', 'comment')(c) || isUndo(c)), `${name}: parks nothing`);
    // The stop the watch itself returns still reports its time: one stop event carrying ciWaitMs.
    const stops = h.events.filter((e) => e.step === 'merge-watch');
    assert.equal(stops.length, 1, name);
    assert.equal(stops[0].status, 'stop', name);
    assert.ok(stops[0].extra.ciWaitMs > 0, name);
    assert.equal(stops[0].extra.ciWaitMs, r.ciWaitMs, name);
    noMerge(h);
  }
});

test('watch: a green poll re-reads and merges immediately (no --auto)', async () => {
  const w = watchHarness({ verification: WAIT, prState: seq(PENDING, GREEN) });
  await merge(CTX, w.deps);
  assert.equal(modeOf(w), 'immediate');
  assert.equal(w.sleeps.length, 1);
  assert.equal(w.calls.filter(isReread).length, 1);
  assert.ok(!w.calls.some((c) => c.args.includes('--auto')));
  // A pending read that was not BLOCKED ran the wait row, so even under merge-when-green its green poll
  // merges immediately after a re-read, never via --auto.
  const m = watchHarness({ prState: seq(PENDING, GREEN) });
  await merge(CTX, m.deps);
  assert.equal(modeOf(m), 'immediate');
  assert.equal(m.calls.filter(isReread).length, 1);
});

test('AC8.2: under merge-when-green a pending poll that reads BLOCKED arms (--auto), under wait it keeps watching', async () => {
  const BLOCKED = { ...PENDING, mergeStateStatus: 'BLOCKED' };
  const mwg = watchHarness({ prState: seq(PENDING, PENDING, BLOCKED) });
  await merge(CTX, mwg.deps);
  assert.equal(modeOf(mwg), 'auto');
  assert.equal(mwg.sleeps.length, 2, 'armed at poll 2, no further sleep');
  assert.ok(!mwg.calls.some(isReread));
  assert.ok(!mwg.calls.some(isParkCall));
  const wait = watchHarness({ verification: WAIT, prState: seq(PENDING, BLOCKED, BLOCKED, GREEN) });
  await merge(CTX, wait.deps);
  assert.equal(modeOf(wait), 'immediate');
  assert.equal(wait.sleeps.length, 3, 'wait never arms on BLOCKED');
  assert.ok(!wait.calls.some((c) => c.args.includes('--auto')));
});

test('watch: an interrupt during a sleep makes no further call', async () => {
  const h = watchHarness({ verification: WAIT, prState: PENDING });
  let seenAtInterrupt = null;
  h.deps.interrupted = () => {
    if (h.sleeps.length < 1) return null;
    if (seenAtInterrupt === null) seenAtInterrupt = h.calls.length;
    return 'SIGTERM';
  };
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'unclassified');
  assert.equal(r.detail, 'watch: interrupted');
  assert.equal(h.sleeps.length, 1);
  assert.equal(h.calls.length, seenAtInterrupt, 'no gh, node or file call after the interrupted sleep');
  assert.equal(h.watchClock[h.watchClock.length - 1], null);
  assert.ok(!h.events.some((e) => e.step === 'merge-watch'), 'an interrupted watch emits nothing after the handler');
  assert.equal(r.ciWaitMs > 0, true, 'the time is still summed on the result');
  noMerge(h);
});

test('supplier: an interrupt during the supplier call makes no further call and emits nothing (resolved, thrown or rejected)', async () => {
  const good = { mergeCheck: { verdict: 'auto-merge' }, acceptance: { completed: true } };
  const rows = [
    ['resolves', () => good],
    ['throws', () => { throw new Error('supplier aborted'); }],
    ['rejects', () => Promise.reject(new Error('supplier aborted'))],
    ['resolves unusable', () => null],
  ];
  for (const lever of [undefined, WAIT]) {
    for (const [name, reply] of rows) {
      let signal = null;
      // The signal lands while the supplier is awaited, as run.js's handler would set it.
      const h = mergeHarness({ verification: lever, supplier: (ctx) => { signal = 'SIGTERM'; return reply(ctx); } });
      h.deps.interrupted = () => signal;
      const r = await merge(CTX, h.deps);
      assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'unclassified', mergeCommit: null, postMerge: null }, name);
      assert.equal(r.detail, 'supplier: interrupted', name);
      assert.equal(h.calls[h.calls.length - 1].kind, 'judgments', `${name}: no gh, node, git or file call after the supplier`);
      assert.deepEqual(h.events.map((e) => [e.step, e.status]), [['merge-entry', 'ok']], `${name}: nothing emitted after the supplier`);
      assert.ok(!h.calls.some((c) => isNode('closing-links.js')(c) || isReadyCall(c)), name);
      noMerge(h);
    }
  }
  // No interrupt: the same supplier replies run on as before.
  const plain = mergeHarness({ supplier: () => good });
  assert.equal((await merge(CTX, plain.deps)).outcome, 'merged');
});

test('watch: a throw inside the watch emits a fail merge-watch event carrying ciWaitMs and is unclassified', async () => {
  const h = watchHarness({ verification: WAIT, prState: PENDING });
  const realSleep = h.deps.sleep;
  let n = 0;
  h.deps.sleep = async (ms) => {
    await realSleep(ms);
    n += 1;
    if (n === 2) throw new Error('sleep rejected');
  };
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'pending-review');
  assert.equal(r.reason, 'unclassified');
  assert.match(r.detail, /^merge-watch: /);
  const ev = h.events.filter((e) => e.step === 'merge-watch');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].status, 'fail');
  assert.ok(ev[0].extra.ciWaitMs >= 2 * MERGE_WATCH_POLL_MS);
  assert.equal(ev[0].extra.ciWaitMs, r.ciWaitMs);
  assert.equal(h.watchClock[h.watchClock.length - 1], null);
  noMerge(h);
});

test('watch: a head change mid-watch re-enters the gate once; a second change is moving-target', async () => {
  // Compares s.lastRead's head with the poll's: a lastRead overwritten before the comparison never re-enters.
  const h = watchHarness({ verification: WAIT, prState: seq(PENDING, { ...PENDING, headRefOid: B }, PENDING, GREEN) });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.equal(modeOf(h), 'immediate');
  assert.equal(nodeCalls(h, 'compose-subject.js').length, 2, 'the re-entry recomposes once');
  assert.ok(h.events.some((e) => e.step === 'merge-watch' && /re-entering the gate once/.test(e.detail)));
  assert.equal(h.sleeps.length, 2, 'one poll before the change, one after the re-entry');
  assert.equal(h.events.filter((e) => e.step === 'merge-watch').length, 2, 'each watch reports its own CI wait');
  assert.equal(h.calls.filter(isReadyCall).length, 1);
  assert.equal(mergeCalls(h).length, 1, 'one merge, after the re-entry');
  const two = watchHarness({ verification: WAIT, prState: seq(PENDING, { ...PENDING, headRefOid: B }, PENDING, { ...PENDING, headRefOid: C }) });
  const tr = await merge(CTX, two.deps);
  assert.deepEqual(pick(tr), { outcome: 'pending-review', reason: 'moving-target', mergeCommit: null, postMerge: null });
  assert.equal(two.sleeps.length, 2);
  assert.ok(!two.calls.some(isParkCall));
  noMerge(two);
  const watchStops = two.events.filter((e) => e.step === 'merge-watch' && e.status === 'stop');
  assert.equal(watchStops.length, 1, 'the second watch ends in a stop event');
  assert.ok(watchStops[0].extra.ciWaitMs > 0);
  // The ciWaitMs of both watches is summed.
  assert.ok(tr.ciWaitMs >= 2 * MERGE_WATCH_POLL_MS);
  // A change onto a head that is not the verified one is moving-target at the re-entry's first read.
  const off = watchHarness({ verification: WAIT, prState: seq(PENDING, { ...PENDING, headRefOid: B }, { ...PENDING, headRefOid: B }) });
  assert.equal((await merge(CTX, off.deps)).reason, 'moving-target');
});

test('watch: a PR no longer OPEN mid-watch re-enters, and the gate reports pr-not-open', async () => {
  const h = watchHarness({ verification: WAIT, prState: seq(PENDING, { state: 'MERGED' }, { state: 'MERGED' }) });
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'pr-not-open');
  assert.equal(nodeCalls(h, 'compose-subject.js').length, 1, 'a re-entry that stops composes nothing');
  assert.ok(!h.calls.some(isParkCall));
  noMerge(h);
});

test('watch: under merge-when-green a red poll parks and makes no merge call', async () => {
  const h = watchHarness({ prState: seq(PENDING, PENDING, { statusCheckRollup: [FAILING_CHECK] }) });
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'check-failed:unit');
  assert.equal(mergeCalls(h).length, 0);
});

// ---- Task 5: Step 3's merge call, failure signatures and confirmation (AC11, AC1.4, AC1.5, AC4, AC9.4) ----

// Fixture stderr literals — source: _shared/pr-first-merge.md Step 3 (items 1–5)
const SIG = {
  notAllowed: 'GraphQL: Auto merge is not allowed for this repository (enablePullRequestAutoMerge)',
  protectedRules: 'GraphQL: Pull request Protected branch rules not configured for this branch (enablePullRequestAutoMerge)',
  cleanStatus: 'GraphQL: Pull request Pull request is in clean status (enablePullRequestAutoMerge)',
  mutationOnly: 'GraphQL: something unexpected (enablePullRequestAutoMerge)',
  checks: 'X Pull request o/r#9 is not mergeable: the base branch policy requires 1 required status check.',
  permission: 'HTTP 403: Resource not accessible by integration',
  conflict: 'X Pull request o/r#9 is not mergeable: the merge commit cannot be cleanly created (conflict).',
  conflictWithMutation: 'GraphQL: Pull request is not mergeable: conflict (enablePullRequestAutoMerge)',
  unknown: 'some brand new failure',
};
// A failed gh call as execFileSync throws it: the message carries the whole argv (the title
// included); gh's own words are on stderr.
const ghErr = (stderr) => Object.assign(new Error(`Command failed: gh pr merge 9 --repo o/r --squash -t ${TITLE}`), { stderr: `${stderr}\n` });
const argAfter = (c, flags) => flags.map((f) => (c.args.includes(f) ? c.args[c.args.indexOf(f) + 1] : undefined));
const isConfirmRead = (c) => isGh('pr', 'view')(c) && c.args.includes(CONFIRM_FIELDS);
const isLabelRead = isGh('issue', 'view');
const AUTO_MERGE = [{ name: 'auto:build' }, { name: 'auto:merge' }];
const ARMED = { state: 'OPEN', mergedAt: null, autoMergeRequest: { enabledAt: '2026-11-13T09:30:00Z', mergeMethod: 'SQUASH' }, mergeCommit: null };
const BLOCKED_PENDING = { ...PENDING, mergeStateStatus: 'BLOCKED' };
const BODY_FILE = path.join(CTX.runDir, 'merge-subject', 'body.md');
const ARMED_LOG = 'armed — forge holds the merge (mergeStateStatus BLOCKED, checks pending) on PR #9; reconciler completes cleanup on merged evidence.';

// Each recorded call from the supplier call on, as a short label; log-decision.js calls are dropped.
function sequenceFromSupplier(calls) {
  return calls.slice(Math.max(0, calls.findIndex((c) => c.kind === 'judgments'))).filter((c) => !isNode('log-decision.js')(c)).map((c) => {
    if (c.kind === 'judgments') return 'judgments';
    if (c.kind === 'readFile') return `readFile ${base(c.args[0])}`;
    if (c.kind === 'node') {
      const name = base(c.args[0]);
      return `${name} ${c.args.slice(1, name === 'ready-run.js' ? 3 : 2).join(' ')}`;
    }
    const a = c.args;
    const json = a.includes('--json') ? a[a.indexOf('--json') + 1] : null;
    if (isMergeCall(c)) return `${c.kind} pr merge ${a[2]} ${a.filter((x) => x === '--auto' || x === '--squash').join(' ')}`;
    if (a[0] === 'pr' && a[1] === 'view') return `gh pr view ${json}`;
    if (a[0] === 'issue' && a[1] === 'view') return `gh issue view ${a[2]} ${json}`;
    if (restKind(c)) return `gh api ${restKind(c)}`;
    if (a[0] === 'pr' && a[1] === 'ready') return `gh pr ready ${a[2]}`;
    if (c.kind === 'git') return `git ${a.slice(2).join(' ')}`;
    if (a[0] === 'pr' && a[1] === 'comment') return 'gh pr comment --body-file';
    return `${c.kind} ${describeArgs(a)}`;
  });
}

test('AC11.1: the auto-not-allowed signatures degrade to the wait row — a state read before an immediate merge', async () => {
  const paraphrase = 'GraphQL: auto-merge is not enabled on this repository';
  for (const stderr of [SIG.notAllowed, SIG.protectedRules, SIG.cleanStatus, SIG.mutationOnly, paraphrase]) {
    const h = mergeHarness({ prMerge: seq(ghErr(stderr), '') });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'merged', reason: null, mergeCommit: MERGE_SHA, postMerge: POST_MERGE_STUB }, stderr);
    const [armed, immediate, ...rest] = mergeCalls(h);
    assert.deepEqual(rest, [], stderr);
    assert.ok(armed.args.includes('--auto'), stderr);
    assert.ok(!immediate.args.includes('--auto'), stderr);
    // The wait row: a fresh state read, then the pre-merge label read, then the immediate merge.
    const then = after(h, (c) => c === armed);
    assert.deepEqual(then.map(shortOf), ['gh pr view', 'gh issue view', 'ghCreate', 'gh pr view'], stderr);
    assert.ok(isReread(then[0]), stderr);
    assert.equal(nodeCalls(h, 'compose-subject.js').length, 1, 'the merge call composes nothing');
    // The degrade is a hand-off (ok), as the gate's are; the run goes on to the merge.
    const ev = h.events.filter((e) => e.step === 'merge-call');
    assert.deepEqual(ev.map((e) => e.status), ['ok', 'ok'], stderr);
    assert.match(ev[0].detail, /auto-not-allowed.*wait row/, stderr);
    assert.ok(!h.calls.some(isParkCall), stderr);
  }
  // A pending read that armed (BLOCKED) degrades into the bounded watch, never into an immediate
  // merge while checks are pending; with --auto refused the watch never arms again.
  const w = watchHarness({ prState: seq(BLOCKED_PENDING, BLOCKED_PENDING, BLOCKED_PENDING, GREEN), prMerge: seq(ghErr(SIG.notAllowed), '') });
  const wr = await merge(CTX, w.deps);
  assert.equal(wr.outcome, 'merged');
  assert.equal(w.sleeps.length, 3, 'two BLOCKED polls watched, the third poll green');
  assert.deepEqual(mergeCalls(w).map((c) => c.args.includes('--auto')), [true, false], '--auto is tried once');
  const lastGate = w.calls.filter(isGateRead).pop();
  assert.deepEqual(after(w, (c) => c === lastGate).map(shortOf),
    ['gh api checks', 'gh api status', 'gh api runs', 'ready-run.js', 'gh pr view', 'gh issue view', 'ghCreate', 'gh pr view'], 'the immediate merge follows the green poll');
  // A degrade at a late poll resumes the same watch at its original deadline (the head did not
  // change): checks-pending-timeout after WATCH_POLLS polls in all, never a fresh 15 minutes.
  const late = watchHarness({
    prState: seq(...Array(1 + WATCH_POLLS - 3).fill(PENDING), BLOCKED_PENDING, PENDING),
    prMerge: ghErr(SIG.notAllowed),
  });
  const lr = await merge(CTX, late.deps);
  assert.deepEqual(pick(lr), { outcome: 'pending-review', reason: 'checks-pending-timeout', mergeCommit: null, postMerge: null });
  assert.equal(late.sleeps.length, WATCH_POLLS, 'the bound counts from the first watch\'s start');
  assert.equal(mergeCalls(late).length, 1, 'only the refused --auto call');
  const lateWatches = late.events.filter((e) => e.step === 'merge-watch');
  assert.equal(lateWatches.length, 2, 'the interrupted watch and the resumed one each report their own time');
  // Single-counted: the result is the sum of the two watches' own times, about one bound in all.
  assert.equal(lateWatches.reduce((n, e) => n + e.extra.ciWaitMs, 0), lr.ciWaitMs);
  assert.ok(lr.ciWaitMs >= WATCH_POLLS * MERGE_WATCH_POLL_MS && lr.ciWaitMs < (WATCH_POLLS + 1) * MERGE_WATCH_POLL_MS, `ciWaitMs ${lr.ciWaitMs}`);
  // A degrade from the gate's own arm starts the watch afresh: a full WATCH_POLLS of polls.
  const fromGate = watchHarness({ prState: seq(BLOCKED_PENDING, PENDING), prMerge: ghErr(SIG.notAllowed) });
  assert.equal((await merge(CTX, fromGate.deps)).reason, 'checks-pending-timeout');
  assert.equal(fromGate.sleeps.length, WATCH_POLLS);
  // A head change re-enters the gate, which owns no running watch: when the re-entry's arm is
  // refused, its watch counts a fresh bound (as any re-entry's watch does), not the old watch's.
  const reentered = watchHarness({
    prState: seq(...Array(1 + 10).fill(PENDING), { ...PENDING, headRefOid: B }, BLOCKED_PENDING, PENDING),
    prMerge: ghErr(SIG.notAllowed),
  });
  assert.equal((await merge(CTX, reentered.deps)).reason, 'checks-pending-timeout');
  assert.equal(reentered.sleeps.length, 11 + WATCH_POLLS, 'eleven polls before the re-entry, then a full bound');
  // A re-entry after the degrade runs as wait too: no second --auto.
  const re = mergeHarness({ prMerge: seq(ghErr(SIG.notAllowed), ''), reread: seq({ headRefOid: B }, {}) });
  assert.equal((await merge(CTX, re.deps)).outcome, 'merged');
  assert.deepEqual(mergeCalls(re).map((c) => c.args.includes('--auto')), [true, false]);
  assert.equal(nodeCalls(re, 'compose-subject.js').length, 2, 'the initial compose and the re-entry recompose');
});

test('AC11.2: an immediate call never degrades again', async () => {
  const h = mergeHarness({ verification: WAIT, prMerge: ghErr(SIG.notAllowed) });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'merge-refused', mergeCommit: null, postMerge: null });
  assert.match(r.detail, /^merge-refused \(unrecognized\): /);
  assert.equal(mergeCalls(h).length, 1, 'exactly one immediate merge call');
  assert.equal(h.calls.filter(isReread).length, 1);
  assert.deepEqual(afterAll(h, isMergeCall).map(shortOf), ['gh pr comment'], 'only the merge-refused PR comment follows');
  // After a degrade, the immediate call's own refusal is final too: --auto once, immediate once.
  const d = mergeHarness({ prMerge: ghErr(SIG.notAllowed) });
  const dr = await merge(CTX, d.deps);
  assert.equal(dr.reason, 'merge-refused');
  assert.match(dr.detail, /^merge-refused \(unrecognized\): /);
  assert.deepEqual(mergeCalls(d).map((c) => c.args.includes('--auto')), [true, false]);
});

// _shared/pr-first-merge.md Step 3 items 2, 4 and 5 "degrade to ready+comment": the contract beats
// the spec's residue row ("merge-refused → comments none"), so every merge-refused stop leaves one
// PR comment from refusedComment's fixed template, and nothing parked.
const refusedPost = (cls, detail) => ['gh', ['pr', 'comment', '--repo', 'o/r', '--body', refusedComment({ pr: 9, cls, detail }), '--', '9']];

test('AC11.3–AC11.5: checks, permission and unrecognized are merge-refused with the class named, one PR comment, nothing parked', async () => {
  const rows = [
    [SIG.checks, 'checks'],
    ['X Pull request o/r#9 is not mergeable: review required', 'checks'],
    [SIG.permission, 'permission'],
    ['GraphQL: Resource not accessible by integration', 'permission'],
    ['GraphQL: you must have write access to merge', 'permission'],
    [SIG.unknown, 'unrecognized'],
    ['', 'unrecognized'],
  ];
  for (const lever of [undefined, WAIT]) {
    for (const [stderr, cls] of rows) {
      const name = `${cls}: ${stderr}`;
      const h = mergeHarness({ verification: lever, prMerge: ghErr(stderr) });
      const r = await merge(CTX, h.deps);
      assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'merge-refused', mergeCommit: null, postMerge: null }, name);
      assert.ok(r.detail.startsWith(`merge-refused (${cls}): `), `${name}: ${r.detail}`);
      assert.doesNotMatch(r.detail, /Command failed|composed title/, name);
      const ev = lastEvent(h);
      assert.deepEqual([ev.step, ev.status], ['merge-call', 'stop'], name);
      assert.match(ev.detail, new RegExp(`\\(${cls}\\)`), name);
      assert.equal(mergeCalls(h).length, 1, name);
      const said = r.detail.slice(`merge-refused (${cls}): `.length);
      assert.deepEqual(afterAll(h, isMergeCall).map((c) => [c.kind, c.args]), [refusedPost(cls, said)], `${name}: one PR comment after the refused merge`);
      assert.ok(!h.calls.some(isParkCall), `${name}: nothing parked`);
      assert.ok(!h.calls.some(isUndo), `${name}: no re-draft`);
      assert.ok(!h.calls.some((c) => describeArgs(c.args).includes('bot:parked')), `${name}: no bot:parked`);
      assert.deepEqual(h.logs.filter((l) => l.status === 'SKIP'), [], `${name}: a posted comment logs no degrade trace`);
    }
  }
  // The immediate call's own auto-not-allowed refusal is unrecognized, and comments too.
  const imm = mergeHarness({ verification: WAIT, prMerge: ghErr(SIG.notAllowed) });
  const ir = await merge(CTX, imm.deps);
  assert.deepEqual(afterAll(imm, isMergeCall).map((c) => [c.kind, c.args]),
    [refusedPost('unrecognized', ir.detail.slice('merge-refused (unrecognized): '.length))]);
  assert.equal((await merge(CTX, mergeHarness({ prMerge: ghErr(SIG.checks) }).deps)).detail,
    'merge-refused (checks): X Pull request o/r 9 is not mergeable: the base branch policy requires 1 required status check.');
});

test('AC11.6: a conflict wording (with or without the mutation name) returns conflict', async () => {
  const text = conflictComment({ pr: 9, base: 'main' });
  for (const lever of [undefined, WAIT]) {
    for (const stderr of [SIG.conflict, SIG.conflictWithMutation, 'GraphQL: mergeable: CONFLICTING']) {
      const h = mergeHarness({ verification: lever, prMerge: ghErr(stderr) });
      const r = await merge(CTX, h.deps);
      assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'conflict', mergeCommit: null, postMerge: null }, stderr);
      assert.deepEqual(afterAll(h, isMergeCall).map((c) => [c.kind, c.args]), [['gh', ['pr', 'comment', '--repo', 'o/r', '--body', text, '--', '9']]], stderr);
      assert.equal(mergeCalls(h).length, 1, `${stderr}: a conflict never degrades`);
      assert.ok(!h.calls.some((c) => c.kind === 'git'));
      assert.ok(!h.calls.some(isUndo), 'PR left ready');
      assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-conflict', 'stop']);
      // One stop for one stop: the merge call's event is the hand-off (ok), the conflict path stops.
      assert.deepEqual(h.events.filter((e) => e.status === 'stop').map((e) => e.step), ['merge-conflict'], stderr);
      const handoff = h.events.find((e) => e.step === 'merge-call');
      assert.deepEqual([handoff.status, /conflict path/.test(handoff.detail)], ['ok', true], stderr);
    }
  }
});

test('classifyMergeFailure order: conflict and permission beat the bare mutation name', () => {
  assert.equal(classifyMergeFailure(SIG.conflictWithMutation), 'conflict');
  assert.equal(classifyMergeFailure('HTTP 403 (enablePullRequestAutoMerge)'), 'permission');
  assert.equal(classifyMergeFailure(SIG.mutationOnly), 'auto-not-allowed');
  const table = [
    [SIG.notAllowed, 'auto-not-allowed'], [SIG.protectedRules, 'auto-not-allowed'], [SIG.cleanStatus, 'auto-not-allowed'],
    ['auto-merge is not allowed here', 'auto-not-allowed'], ['Auto-Merge not enabled', 'auto-not-allowed'],
    [SIG.checks, 'checks'], ['not mergeable: checks are failing', 'checks'], [SIG.permission, 'permission'],
    [SIG.conflict, 'conflict'], ['state CONFLICTING', 'conflict'], [SIG.unknown, 'unrecognized'], ['', 'unrecognized'],
    // `conflicting` in lower case is no CONFLICTING reason, and `not mergeable` alone names no class.
    ['the PR is conflicting', 'unrecognized'], ['not mergeable', 'unrecognized'], ['HTTP 4031', 'unrecognized'],
    // A PR or issue number 403 is no HTTP 403.
    ['X Pull request o/r#403 is not mergeable: the base branch policy requires 1 required status check.', 'checks'],
    ['record #403 has no label', 'unrecognized'], ['HTTP 403 on #403', 'permission'],
    [undefined, 'unrecognized'], [null, 'unrecognized'],
  ];
  for (const [stderr, cls] of table) assert.equal(classifyMergeFailure(stderr), cls, String(stderr));
});

test('a failed merge call is classified on its stderr, never on the argv-bearing message', async () => {
  const err = Object.assign(new Error('Command failed: gh pr merge 9 -t fix: not mergeable conflict 403 enablePullRequestAutoMerge'), { stderr: `${SIG.unknown}\n` });
  const h = mergeHarness({ prMerge: err });
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'merge-refused');
  assert.equal(r.detail, 'merge-refused (unrecognized): some brand new failure');
  assert.equal(mergeCalls(h).length, 1);
  // A throw with no stderr and no kill signature is unrecognized and names no argv either.
  const t = mergeHarness({ prMerge: Object.assign(new Error('Command failed: gh pr merge 9 -t x'), { code: 'ENOENT' }) });
  const tr = await merge(CTX, t.deps);
  assert.equal(tr.reason, 'merge-refused');
  assert.match(tr.detail, /^merge-refused \(unrecognized\): .*ENOENT/);
  assert.doesNotMatch(tr.detail, /Command failed/);
  // A timeout kill is no refusal: its outcome is unknown, so the confirmation read decides it.
  const k = mergeHarness({ prMerge: Object.assign(new Error('Command failed: gh pr merge 9 -t x'), { code: 'ETIMEDOUT' }) });
  assert.equal((await merge(CTX, k.deps)).outcome, 'merged');
});

const timedOut = (over = {}) => Object.assign(new Error('Command failed: gh pr merge 9 -t x'), { stderr: '', ...over });

test('a timed-out or killed merge call with no stderr takes the confirmation read: MERGED is merged with the post-merge', async () => {
  for (const [name, over] of [['ETIMEDOUT', { code: 'ETIMEDOUT', signal: 'SIGTERM' }], ['signal', { signal: 'SIGKILL' }], ['killed', { killed: true }]]) {
    const h = mergeHarness({ prMerge: timedOut(over) });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'merged', reason: null, mergeCommit: MERGE_SHA, postMerge: POST_MERGE_STUB }, name);
    assert.equal(mergeCalls(h).length, 1, `${name}: never a second merge call`);
    const reads = h.calls.filter(isConfirmRead);
    assert.equal(reads.length, 1, name);
    assert.ok(h.calls.indexOf(reads[0]) > h.calls.indexOf(mergeCalls(h)[0]), `${name}: the read follows the merge call`);
    // The post-merge release-status comment is expected; a refusal comment is not.
    assert.ok(!h.calls.some((c) => describeArgs(c.args).includes('Merge stopped')), `${name}: no refusal comment`);
    const handoff = h.events.find((e) => e.step === 'merge-call');
    assert.equal(handoff.status, 'ok', name);
    assert.match(handoff.detail, /timed out with no stderr .*reading the state/, name);
    assert.doesNotMatch(handoff.detail, /Command failed/, name);
  }
  // Armed on the forge before the kill: armed, exactly as the exit-0 path routes it.
  const a = mergeHarness({ prState: BLOCKED_PENDING, confirm: ARMED, prMerge: timedOut({ code: 'ETIMEDOUT' }) });
  assert.equal((await merge(CTX, a.deps)).outcome, 'armed');
  // Neither merged nor armed: the exit-0 path's own unconfirmed refusal.
  const o = mergeHarness({ confirm: { state: 'OPEN', autoMergeRequest: null }, prMerge: timedOut({ code: 'ETIMEDOUT' }) });
  const or = await merge(CTX, o.deps);
  assert.deepEqual(pick(or), { outcome: 'pending-review', reason: 'merge-refused', mergeCommit: null, postMerge: null });
  assert.equal(or.detail, 'confirmation read state OPEN');
  // A timeout signature with stderr present keeps the stderr classification.
  const w = mergeHarness({ prMerge: timedOut({ code: 'ETIMEDOUT', stderr: `${SIG.permission}\n` }) });
  const wr = await merge(CTX, w.deps);
  assert.equal(wr.reason, 'merge-refused');
  assert.match(wr.detail, /^merge-refused \(permission\): /);
  assert.equal(w.calls.filter(isConfirmRead).length, 0, 'a classified refusal reads no state');
});

test('a timed-out merge call whose confirmation read fails twice is state-read-failed, says it timed out, and posts no refusal comment', async () => {
  const h = mergeHarness({ prMerge: timedOut({ code: 'ETIMEDOUT' }), confirm: new Error('HTTP 502') });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'state-read-failed', mergeCommit: null, postMerge: null });
  assert.equal(r.detail, 'merge call timed out (ETIMEDOUT); state unconfirmed');
  const reads = h.calls.filter(isConfirmRead);
  assert.equal(reads.length, 2, 'retried once');
  assert.deepEqual(afterAll(h, (c) => c === reads[1]), [], 'no call after the second read: no comment, no post-merge');
  assert.ok(!h.calls.some(isGh('pr', 'comment')), 'no refusal comment');
  assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-confirm', 'stop']);
  assert.match(lastEvent(h).detail, /^state-read-failed: merge call timed out/);
});

test('AC11.7: MERGED is merged with the merge commit; OPEN with autoMergeRequest is armed; anything else merge-refused', async () => {
  const h = mergeHarness();
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'merged', reason: null, mergeCommit: MERGE_SHA, postMerge: POST_MERGE_STUB });
  assert.deepEqual(h.calls.filter(isConfirmRead).map((c) => c.args), [['pr', 'view', '9', '--repo', 'o/r', '--json', CONFIRM_FIELDS]]);
  const confirmEvent = h.events.find((e) => e.step === 'merge-confirm');
  assert.deepEqual([confirmEvent.status, confirmEvent.detail], ['ok', 'merged, unit concluded SUCCESS']);
  assert.equal(r.detail, 'merged, unit concluded SUCCESS');
  // The rollup at merge time is read before the merge is reported (Step 3 item 6).
  const rollups = [
    [[], 'merged — no status checks on this PR'],
    [[GREEN_CHECK, PENDING_CHECK], 'merged — unit had not concluded at merge time'],
    [[GREEN_CHECK, { context: 'ci/legacy', state: 'SUCCESS', targetUrl: 'u' }], 'merged, unit, ci/legacy concluded SUCCESS, SUCCESS'],
    [[{ context: 'ci/legacy', state: 'PENDING' }], 'merged — ci/legacy had not concluded at merge time'],
    [null, 'merged — status checks unreadable at merge time'],
  ];
  for (const [statusCheckRollup, detail] of rollups) {
    const m = mergeHarness({ confirm: { statusCheckRollup } });
    const mr = await merge(CTX, m.deps);
    assert.equal(mr.outcome, 'merged', detail);
    assert.equal(m.events.find((e) => e.step === 'merge-confirm').detail, detail);
    assert.equal(mr.detail, detail);
  }
  // The whole name list is bounded by reduceDetail's cap (200), not each name: ~40 checks.
  const many = Array.from({ length: 40 }, (_, i) => ({ ...GREEN_CHECK, name: `integration-suite-${i}` }));
  for (const statusCheckRollup of [many, [...many, PENDING_CHECK, ...many.map((c) => ({ ...c, status: 'QUEUED', conclusion: null }))]]) {
    const m = mergeHarness({ confirm: { statusCheckRollup } });
    const d = (await merge(CTX, m.deps)).detail;
    const parts = /^merged, (.*) concluded (.*)$/.exec(d) || /^merged — (.*) had not concluded at merge time$/.exec(d);
    assert.ok(parts, d);
    for (const part of parts.slice(1)) assert.ok(part.length <= 200, `${part.length} chars`);
    assert.ok(d.length <= 2 * 200 + 'merged,  concluded '.length, `${d.length} chars`);
  }
  // A hostile check name is reduced and neutralized before it reaches the result detail.
  const hostile = mergeHarness({ confirm: { statusCheckRollup: [{ ...GREEN_CHECK, name: '@octo `x` closes #5' }] } });
  const hr = await merge(CTX, hostile.deps);
  assert.match(hr.detail, /^merged, .* concluded SUCCESS$/);
  assert.doesNotMatch(hr.detail, /@|`|#/);
  // reduceDetail has already removed the `#`, so `closes 5` links nothing and neutralize keeps the
  // bare keyword (it strips one only before a `#N` or issue/PR path); the same keyword before a
  // host-free issue path is a link marker, and since #5352 the path itself goes with it.
  assert.equal(hr.detail, 'merged, at octo x closes 5 concluded SUCCESS');
  const linking = mergeHarness({ confirm: { statusCheckRollup: [{ ...GREEN_CHECK, name: 'closes o/r/issues/5' }] } });
  const lr = await merge(CTX, linking.deps);
  assert.equal(lr.detail, 'merged, concluded SUCCESS');
  assert.doesNotMatch(lr.detail, /closes|issues\/5/i);
  for (const mergeCommit of [null, {}, { oid: '' }, 'abc']) {
    const m = mergeHarness({ confirm: { mergeCommit } });
    // No merge commit to describe: the release status is unavailable, the merge is still merged.
    assert.deepEqual(pick(await merge(CTX, m.deps)),
      { outcome: 'merged', reason: null, mergeCommit: null, postMerge: { ...POST_MERGE_STUB, failures: ['release-status'] } });
  }
  // Armed: the forge holds the merge. Logged once, nothing torn down, no post-merge.
  const a = mergeHarness({ prState: BLOCKED_PENDING, confirm: ARMED });
  const ar = await merge(CTX, a.deps);
  assert.deepEqual(pick(ar), { outcome: 'armed', reason: null, mergeCommit: null, postMerge: null });
  assert.equal(modeOf(a), 'auto');
  const log = a.logs.find((l) => l.step === 'Step 2.5 (merge-verification gate)');
  assert.equal(log.status, 'AUTO');
  assert.equal(log.text, ARMED_LOG);
  assert.equal(log.args[log.args.indexOf('--reversibility') + 1], 'high (gh pr merge --disable-auto)');
  assert.equal(log.args[log.args.indexOf('--lever') + 1], 'merge-verification=merge-when-green (run-config)');
  assert.deepEqual(afterAll(a, isConfirmRead).map(shortOf), ['log-decision.js'], 'no teardown, no post-merge');
  assert.deepEqual([lastEvent(a).step, lastEvent(a).status], ['merge-confirm', 'ok']);
  assert.match(lastEvent(a).detail, /armed/);
  // Armed from a green read says what that read showed.
  const g = mergeHarness({ confirm: ARMED });
  assert.equal((await merge(CTX, g.deps)).outcome, 'armed');
  assert.equal(g.logs.find((l) => l.step === 'Step 2.5 (merge-verification gate)').text,
    'armed — forge holds the merge (mergeStateStatus CLEAN, checks green) on PR #9; reconciler completes cleanup on merged evidence.');
  // A failed armed log never changes the outcome; the event names it.
  const lf = mergeHarness({ prState: BLOCKED_PENDING, confirm: ARMED, logReply: { code: 1, stdout: '', stderr: 'x' } });
  assert.equal((await merge(CTX, lf.deps)).outcome, 'armed');
  assert.match(lastEvent(lf).detail, /log:Step 2\.5 \(merge-verification gate\)/);
  // CLOSED is named in other words (prStateWords), though neutralize would now keep a bare `closed`.
  for (const [state, shown] of [['CLOSED', 'shut, not merged'], ['DRAFT', 'DRAFT']]) {
    const c = mergeHarness({ confirm: { state } });
    const cr = await merge(CTX, c.deps);
    assert.deepEqual(pick(cr), { outcome: 'pending-review', reason: 'merge-refused', mergeCommit: null, postMerge: null }, state);
    assert.equal(cr.detail, `confirmation read state ${shown}`);
    assert.equal(lastEvent(c).detail, `merge-refused: confirmation read state ${shown}`);
    assert.deepEqual(afterAll(c, isConfirmRead).map((x) => [x.kind, x.args]), [refusedPost('unconfirmed', `confirmation read state ${shown}`)], state);
    // The posted text, literally: it names the state the read found and claims no ready PR.
    const post = afterAll(c, isConfirmRead)[0].args;
    const body = post[post.indexOf('--body') + 1];
    assert.equal(body, 'Merge stopped: PR #9 was not merged (unconfirmed: the merge call exited 0 but the PR read back neither merged '
      + `nor holding auto-merge). Detail: confirmation read state ${shown}. A human decides what happens next; nothing was parked.`, state);
    assert.doesNotMatch(body, /stays ready/, state);
  }
});

test('AC11.8: exit 0 alone is never merged', async () => {
  for (const lever of [undefined, WAIT]) {
    const h = mergeHarness({ verification: lever, confirm: { state: 'OPEN', autoMergeRequest: null } });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'merge-refused', mergeCommit: null, postMerge: null });
    assert.equal(r.detail, 'confirmation read state OPEN');
    assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-confirm', 'stop']);
    assert.deepEqual(afterAll(h, isConfirmRead).map((x) => [x.kind, x.args]), [refusedPost('unconfirmed', 'confirmation read state OPEN')]);
  }
});

test('refusedComment is a fixed template: closed-set class words, reduced free text, nothing parked', () => {
  assert.equal(refusedComment({ pr: 9, cls: 'checks', detail: 'X Pull request o/r 9 is not mergeable: review required' }),
    'Merge stopped: PR #9 was not merged (checks: checks are red or still running, and there is no auto-merge to arm around them). '
    + 'Detail: X Pull request o/r 9 is not mergeable: review required. The PR stays ready for a human to decide; nothing was parked.');
  assert.match(refusedComment({ pr: 9, cls: 'permission', detail: 'HTTP 403' }), /\(permission: a permission gap needs a human with the right access, not a retry\)/);
  assert.match(refusedComment({ pr: 9, cls: 'unrecognized', detail: 'x' }), /\(unrecognized: an error this procedure does not recognize/);
  assert.match(refusedComment({ pr: 9, cls: 'unconfirmed', detail: 'confirmation read state OPEN' }),
    /\(unconfirmed: the merge call exited 0 but the PR read back neither merged nor holding auto-merge\)\. Detail: confirmation read state OPEN\. A human decides what happens next; nothing was parked\.$/);
  // Only a refusal of the merge call itself claims the PR stays ready.
  for (const cls of ['checks', 'permission', 'unrecognized']) {
    assert.match(refusedComment({ pr: 9, cls, detail: 'x' }), /The PR stays ready for a human to decide; nothing was parked\.$/, cls);
  }
  // Any class outside the set, and a non-integer PR, render as closed-set words.
  for (const cls of ['auto-not-allowed', 'closes #5', undefined, 'toString', '__proto__']) {
    assert.match(refusedComment({ pr: 9, cls, detail: 'x' }), /^Merge stopped: PR #9 was not merged \(unrecognized: /, String(cls));
  }
  assert.match(refusedComment({ pr: '9; @octo', cls: 'checks', detail: 'x' }), /^Merge stopped: PR #unknown /);
  assert.match(refusedComment({ pr: 9, cls: 'checks' }), /Detail: none\./);
  const hostile = refusedComment({ pr: 9, cls: 'checks', detail: '@octo `x` closes #5 www.evil.com /Users/me/x ghp_abcdefghijklmnopqrstu' });
  assert.doesNotMatch(hostile, /@|`|#5|www\.|\/Users|ghp_/);
});

test('merge-refused: a failed PR comment never changes the reason; the detail names it and a SKIP degrade trace is logged', async () => {
  const postFails = [[isGh('pr', 'comment'), Object.assign(new Error('Command failed: gh pr comment --body x'), { stderr: 'HTTP 502\n' })]];
  const rows = [
    ['merge call (permission)', { prMerge: ghErr(SIG.permission) }, 'merge-call', /^merge-refused \(permission\): HTTP 403/],
    ['confirmation read', { confirm: { state: 'OPEN', autoMergeRequest: null } }, 'merge-confirm', /^confirmation read state OPEN/],
  ];
  for (const [name, over, step, head] of rows) {
    const h = mergeHarness({ ...over, script: postFails });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'merge-refused', mergeCommit: null, postMerge: null }, name);
    assert.match(r.detail, head, name);
    assert.match(r.detail, /\(PR comment failed: HTTP 502\)$/, name);
    assert.doesNotMatch(r.detail, /Command failed|--body/, name);
    assert.deepEqual([lastEvent(h).step, lastEvent(h).status], [step, 'stop'], name);
    assert.match(lastEvent(h).detail, /PR comment failed: HTTP 502/, name);
    const skips = h.logs.filter((l) => l.status === 'SKIP');
    assert.deepEqual(skips.map((l) => [l.step, l.text]), [['Step 3 (merge refused) (degraded)',
      'condition: merge-refused PR comment post failed (HTTP 502) → fallback: refusal kept in the event and the result only']], name);
    assert.ok(!h.calls.some(isParkCall) && !h.calls.some(isUndo), `${name}: still nothing parked, no re-draft`);
  }
  // A SKIP line that could not be written is named too.
  const lf = mergeHarness({ prMerge: ghErr(SIG.permission), script: postFails, logReply: { code: 1, stdout: '', stderr: 'x' } });
  const lr = await merge(CTX, lf.deps);
  assert.equal(lr.reason, 'merge-refused');
  assert.match(lr.detail, /PR comment failed: HTTP 502 \(log:Step 3 \(merge refused\) \(degraded\)\)\)$/);
});

test('AC11.9: a confirmation read that fails twice is state-read-failed, detail says unconfirmed, no post-merge call', async () => {
  for (const confirm of [new Error('HTTP 502'), 'not json', '{"state":7}', 'null']) {
    const h = mergeHarness({ confirm });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'state-read-failed', mergeCommit: null, postMerge: null }, String(confirm));
    assert.equal(r.detail, 'merge call exited 0; state unconfirmed');
    const reads = h.calls.filter(isConfirmRead);
    assert.equal(reads.length, 2, 'retried once');
    assert.deepEqual(afterAll(h, (c) => c === reads[1]), [], 'no call after the second read');
    assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-confirm', 'stop']);
  }
  // One failure, then a good read: merged on the retry.
  const once = mergeHarness({ confirm: seq(new Error('HTTP 502'), undefined) });
  assert.equal((await merge(CTX, once.deps)).outcome, 'merged');
  assert.equal(once.calls.filter(isConfirmRead).length, 2);
});

test('AC1.4: auto:merge removed between the two label reads is not-authorized with no merge call', async () => {
  for (const second of [[], [{ name: 'auto:merge-pending' }], [{ name: 'auto:build' }]]) {
    const h = mergeHarness({ labels: seq(AUTO_MERGE, second) });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'not-authorized', mergeCommit: null, postMerge: null }, JSON.stringify(second));
    const reads = h.calls.filter(isLabelRead);
    assert.equal(reads.length, 2);
    assert.ok(h.calls.indexOf(reads[1]) > h.calls.findIndex(isGateRead), 'the second read is the pre-merge read');
    assert.deepEqual(afterAll(h, (c) => c === reads[1]), []);
    noMerge(h);
    assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-call', 'stop']);
  }
  // Removed during the bounded watch: the BLOCKED poll's pre-merge read refuses.
  const w = watchHarness({ prState: seq(PENDING, PENDING, BLOCKED_PENDING), labels: seq(AUTO_MERGE, []) });
  assert.equal((await merge(CTX, w.deps)).reason, 'not-authorized');
  assert.equal(w.sleeps.length, 2);
  noMerge(w);
  // The labels are read again before every merge call: the degraded immediate call too.
  const d = mergeHarness({ prMerge: ghErr(SIG.notAllowed), labels: seq(AUTO_MERGE, AUTO_MERGE, []) });
  assert.equal((await merge(CTX, d.deps)).reason, 'not-authorized');
  assert.equal(mergeCalls(d).length, 1, 'only the --auto call went out');
  assert.equal(d.calls.filter(isLabelRead).length, 3);
});

test('AC1.5: a failed pre-merge label read is labels-unreadable with no merge call', async () => {
  for (const second of [new Error('HTTP 502'), 'not json', '{"labels":null}']) {
    const h = mergeHarness({ labels: seq(AUTO_MERGE, second) });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'labels-unreadable', mergeCommit: null, postMerge: null }, String(second));
    assert.equal(h.calls.filter(isLabelRead).length, 2);
    noMerge(h);
    assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-call', 'stop']);
  }
});

test('AC9.4: every pr merge call carries --match-head-commit ctx.head — auto, immediate, degraded and re-entered paths', async () => {
  const runs = [
    ['auto', {}, ['auto']],
    ['immediate', { verification: WAIT }, ['immediate']],
    ['degraded', { prMerge: seq(ghErr(SIG.notAllowed), '') }, ['auto', 'immediate']],
    ['re-entered', { verification: WAIT, reread: seq({ headRefOid: B }, {}) }, ['immediate']],
    ['watched', { prState: seq(PENDING, BLOCKED_PENDING) }, ['auto']],
  ];
  for (const [name, over, modes] of runs) {
    const h = mergeHarness(over);
    assert.equal((await merge(CTX, h.deps)).outcome, 'merged', name);
    const calls = mergeCalls(h);
    assert.deepEqual(calls.map((c) => (c.args.includes('--auto') ? 'auto' : 'immediate')), modes, name);
    for (const c of calls) {
      assert.equal(c.kind, 'ghCreate', `${name}: the write-bound gh kind`);
      assert.deepEqual(argAfter(c, ['--match-head-commit']), [CTX.head], name);
      assert.deepEqual(argAfter(c, ['-t', '--body-file', '--repo']), [TITLE, BODY_FILE, 'o/r'], name);
      assert.ok(!c.args.includes('--admin') && !c.args.includes('--delete-branch'), name);
    }
  }
  const h = mergeHarness();
  await merge(CTX, h.deps);
  assert.deepEqual(mergeCalls(h)[0].args,
    ['pr', 'merge', '9', '--repo', 'o/r', '--auto', '--squash', '-t', TITLE, '--body-file', BODY_FILE, '--match-head-commit', CTX.head]);
});

test('AC4.1, AC4.2: the happy path calls happen in this order', async () => {
  const h = mergeHarness();
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.deepEqual(sequenceFromSupplier(h.calls), [
    'judgments', 'closing-links.js --run', 'compose-subject.js 7', 'readFile title.txt', 'gh pr view isDraft', 'gh pr ready 9',
    'gh api pull', 'gh api checks', 'gh api status', 'gh api runs', 'ready-run.js --pr 9',
    'accept-park.js parked', 'accept-park.js decide', 'gh issue view 7 labels', 'ghCreate pr merge 9 --auto --squash',
    'gh pr view state,mergedAt,autoMergeRequest,statusCheckRollup,mergeCommit',
    'post-merge-run.js --run', 'git fetch --end-of-options origin main', `git describe --tags --contains --first-parent --match v* --end-of-options ${MERGE_SHA}`,
    'gh pr comment --body-file', 'hooks.js reconcile', `lstatType ${CTX.runDir}`,
    'git worktree list --porcelain', `git worktree unlock ${CTX.worktree}`, `git worktree remove ${CTX.worktree}`,
    'git rev-parse --verify --quiet --end-of-options refs/heads/drive-7', 'git branch -D --end-of-options drive-7',
    'gh api -X DELETE repos/o/r/git/refs/heads/drive-7', 'hooks.js close-run',
  ]);
  const m = h.calls.find(isMergeCall);
  assert.deepEqual(argAfter(m, ['-t', '--body-file', '--match-head-commit']), [TITLE, path.join(CTX.runDir, 'merge-subject', 'body.md'), CTX.head]);
  assert.deepEqual(h.events.slice(-8).map((e) => [e.step, e.status]), [
    ['merge-call', 'ok'], ['merge-confirm', 'ok'], ['merge-post-merge', 'ok'], ['merge-release-status', 'ok'],
    ['merge-reconcile', 'ok'], ['merge-teardown', 'ok'], ['merge-delete-branch', 'ok'], ['merge-close-run', 'ok'],
  ]);
});

// ---- Task 6: the post-merge sequence ----

const postCalls = (h) => afterAll(h, isConfirmRead).filter((c) => !isNode('log-decision.js')(c));
const failureEvents = (h) => h.events.filter((e) => e.status === 'fail');
const SEQ_AFTER_CONFIRM = [
  'post-merge-run.js --run', 'git fetch --end-of-options origin main', `git describe --tags --contains --first-parent --match v* --end-of-options ${MERGE_SHA}`,
  'gh pr comment --body-file', 'hooks.js reconcile', `lstatType ${CTX.runDir}`, 'git worktree list --porcelain', `git worktree unlock ${CTX.worktree}`,
  `git worktree remove ${CTX.worktree}`, 'git rev-parse --verify --quiet --end-of-options refs/heads/drive-7',
  'git branch -D --end-of-options drive-7', 'gh api -X DELETE repos/o/r/git/refs/heads/drive-7', 'hooks.js close-run',
];

test('AC12.1: on merged the post-merge sequence runs in order', async () => {
  const h = mergeHarness();
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'merged', reason: null, mergeCommit: MERGE_SHA, postMerge: POST_MERGE_STUB });
  assert.deepEqual(sequenceFromSupplier(postCalls(h)), SEQ_AFTER_CONFIRM);
  const by = (name) => postCalls(h).find((c) => (c.kind === 'node' ? base(c.args[0]) : '') === name);
  assert.deepEqual(by('post-merge-run.js').args.slice(1), ['--run', CTX.runDir]);
  const rc = by('hooks.js');
  assert.deepEqual(rc.args.slice(1), ['reconcile', '--checks', 'mirror,release,archive']);
  assert.ok(rc.timeout >= 150000, `reconcile timeout ${rc.timeout}`);
  assert.equal(rc.cwd, CTX.mainCheckout);
  assert.equal(RECONCILE_TIMEOUT_MS, 150000);
  // Every git call is `git -C {main} …` run in the main checkout. None writes to the remote, so none
  // asks for the push bound: the fetch is a read and takes the ordinary git bound, as steps.js's does.
  const gits = postCalls(h).filter((c) => c.kind === 'git');
  assert.equal(gits.length, 7);
  for (const g of gits) {
    assert.deepEqual(g.args.slice(0, 2), ['-C', CTX.mainCheckout]);
    assert.equal(g.cwd, CTX.mainCheckout);
    assert.equal(g.remoteWrite, undefined, g.args.join(' '));
  }
  // The fetch's ref and the describe's commit sit behind --end-of-options.
  assert.deepEqual(gits.find((g) => g.args[2] === 'fetch').args.slice(2), ['fetch', '--end-of-options', 'origin', 'main']);
  assert.deepEqual(gits.find((g) => g.args[2] === 'describe').args.slice(-2), ['--end-of-options', MERGE_SHA]);
  // The worktree is removed without a force flag, and the branch deleted behind --end-of-options.
  assert.ok(!gits.some((g) => g.args.includes('--force') || g.args.includes('-f')));
  assert.deepEqual(failureEvents(h), []);
  assert.equal(r.eventsStdoutOnly, false);
  assert.equal(r.runDir, CTX.runDir);
});

test('AC12.2: a failure in any post-merge call stays merged and is listed', async () => {
  const gitFail = (stderr, status = 128) => Object.assign(new Error(`Command failed: git -C /x ${stderr}`), { stderr: `${stderr}\n`, status });
  const rows = [
    ['post-merge-run exit 3', { postMergeRun: { code: 3, stdout: '', stderr: 'x' } }, 'post-merge-run', 'merge-post-merge'],
    ['post-merge-run unparseable', { postMergeRun: { code: 0, stdout: 'nope', stderr: '' } }, 'post-merge-run', 'merge-post-merge'],
    ['post-merge-run no verdict', { postMergeRun: { code: 0, stdout: '{"action":"ran"}', stderr: '' } }, 'post-merge-run', 'merge-post-merge'],
    ['post-merge-run throws', { postMergeRun: new Error('spawn failed') }, 'post-merge-run', 'merge-post-merge'],
    ['describe fails generically', { describe: gitFail('fatal: bad object') }, 'release-status', 'merge-release-status'],
    ['fetch fails', { fetch: gitFail('fatal: could not read from remote') }, 'release-status', 'merge-release-status'],
    ['run comment fails', { script: [[isGh('pr', 'comment'), new Error('boom')]] }, 'release-status-comment', 'merge-release-status'],
    ['reconcile code null', { reconcile: { code: null, stdout: '', stderr: '' } }, 'reconcile', 'merge-reconcile'],
    ['reconcile exit 1', { reconcile: { code: 1, stdout: '', stderr: 'x' } }, 'reconcile', 'merge-reconcile'],
    ['worktree remove throws', { remove: gitFail('fatal: contains modified or untracked files') }, 'teardown-worktree', 'merge-teardown'],
    ['worktree list throws', { worktreeList: gitFail('fatal: not a git repository') }, 'teardown-worktree', 'merge-teardown'],
    ['branch -D throws', { branchDelete: gitFail('error: branch not fully merged') }, 'teardown-branch', 'merge-teardown'],
    ['rev-parse fails other than 1', { revParse: gitFail('fatal: bad', 128) }, 'teardown-branch', 'merge-teardown'],
    ['DELETE throws HTTP 500', { deleteBranch: Object.assign(new Error('Command failed'), { stderr: 'gh: Server Error (HTTP 500)\n' }) }, 'delete-branch', 'merge-delete-branch'],
  ];
  for (const [name, over, failure, step] of rows) {
    const h = mergeHarness(over);
    const r = await merge(CTX, h.deps);
    assert.equal(r.outcome, 'merged', name);
    assert.equal(r.mergeCommit, MERGE_SHA, name);
    assert.ok(r.postMerge.failures.includes(failure), `${name}: ${JSON.stringify(r.postMerge.failures)}`);
    assert.ok(failureEvents(h).some((e) => e.step === step), name);
    // The run keeps going: the later sub-steps still ran (the delete only when its worktree is gone).
    assert.ok(h.events.some((e) => e.step === 'merge-delete-branch'), name);
  }
  // A failed describe or fetch posts no comment, and logs the reason once.
  for (const over of [{ describe: gitFail('fatal: bad object') }, { fetch: gitFail('fatal: no remote') }]) {
    const h = mergeHarness(over);
    await merge(CTX, h.deps);
    assert.ok(!h.calls.some((c) => isGh('pr', 'comment')(c)));
    assert.match(h.logs.find((l) => l.step === 'pr-first-merge Step 4.1').text, /^release status unavailable \(.+\)$/);
  }
  const noFetchDescribe = mergeHarness({ fetch: gitFail('fatal: no remote') });
  await merge(CTX, noFetchDescribe.deps);
  assert.ok(!noFetchDescribe.calls.some(isGit('describe')), 'no describe after a failed fetch');
  // No merge commit: nothing to describe, a failure, no git release call.
  const nm = mergeHarness({ confirm: { mergeCommit: null } });
  const nr = await merge(CTX, nm.deps);
  assert.equal(nr.outcome, 'merged');
  assert.ok(nr.postMerge.failures.includes('release-status'));
  assert.ok(!nm.calls.some(isGit('fetch')) && !nm.calls.some(isGit('describe')));
  // A post-merge-run `failed` verdict is carried, and is not a `failures` entry.
  const fv = mergeHarness({ postMergeRun: { code: 0, stdout: JSON.stringify({ verdict: 'failed', failedSteps: ['4.0', '4.0b'], next: 'none' }), stderr: '' } });
  const fr = await merge(CTX, fv.deps);
  assert.deepEqual(fr.postMerge, { verdict: 'failed', failedSteps: ['4.0', '4.0b'], failures: [] });
  const ev = failureEvents(fv).find((e) => e.step === 'merge-post-merge');
  assert.deepEqual([ev.extra.verdict, ev.extra.failedSteps], ['failed', ['4.0', '4.0b']]);
  // already-done and in-flight are not failures either.
  for (const verdict of ['already-done', 'in-flight']) {
    const v = mergeHarness({ postMergeRun: { code: 0, stdout: JSON.stringify({ verdict, next: 'none' }), stderr: '' } });
    assert.deepEqual((await merge(CTX, v.deps)).postMerge, { verdict, failedSteps: [], failures: [] });
  }
  // A throw out of a sub-step (here the git dep itself) is that sub-step's failure.
  const th = mergeHarness({ deps: { git: () => { throw new Error('git dep exploded'); } } });
  const tr = await merge(CTX, th.deps);
  assert.equal(tr.outcome, 'merged');
  assert.deepEqual(tr.postMerge.failures, ['release-status', 'teardown-worktree', 'delete-branch: worktree kept']);
});

test('AC12.3: the remote delete never targets the integration branch', async () => {
  for (const branch of ['main', '']) {
    const h = mergeHarness();
    const r = await merge({ ...CTX, branch }, h.deps);
    assert.equal(r.outcome, 'merged');
    assert.ok(!h.calls.some((c) => isApiDelete(c)), `no DELETE for branch ${JSON.stringify(branch)}`);
    assert.ok(r.postMerge.failures.includes('delete-branch: refused (integration branch)'), JSON.stringify(r.postMerge.failures));
    assert.ok(!h.calls.some(isGit('branch')), 'the local integration branch is never deleted either');
  }
});

test('AC12: the remote delete takes a bare owner/name path; a host-qualified repo slug sends its host as --hostname', async () => {
  const gheRepo = 'ghe.example.com/acme/w';
  const h = mergeHarness();
  const r = await merge({ ...CTX, repo: gheRepo }, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.deepEqual(r.postMerge.failures, []);
  const del = h.calls.filter((c) => isApiDelete(c));
  assert.deepEqual(del.map((c) => c.args), [['api', '-X', 'DELETE', 'repos/acme/w/git/refs/heads/drive-7', '--hostname', 'ghe.example.com']]);
  // Every --repo still carries the qualified slug.
  const repoArgs = h.calls.filter((c) => c.args.includes('--repo')).map((c) => c.args[c.args.indexOf('--repo') + 1]);
  assert.ok(repoArgs.length > 0 && repoArgs.every((x) => x === gheRepo), JSON.stringify(repoArgs));
  // github.com (a bare slug): the path as before, no --hostname.
  const gh = mergeHarness();
  await merge(CTX, gh.deps);
  assert.deepEqual(gh.calls.filter((c) => isApiDelete(c)).map((c) => c.args), [['api', '-X', 'DELETE', 'repos/o/r/git/refs/heads/drive-7']]);
});

// M3: the DELETE carries no --repo, so ghOptions would hand a bare repo's call the spawn cwd's origin host.
test('M3: a bare ctx.repo with a GHE cwd origin and no GH_HOST deletes the remote branch with --hostname github.com', async () => {
  const ghe = mergeHarness({ deps: { ghHostDeps: { remoteUrl: () => 'https://acme.ghe.com/o/r.git' } } });
  assert.equal((await merge(CTX, ghe.deps)).outcome, 'merged');
  assert.deepEqual(ghe.calls.filter((c) => isApiDelete(c)).map((c) => c.args),
    [['api', '-X', 'DELETE', 'repos/o/r/git/refs/heads/drive-7', '--hostname', 'github.com']]);
  // Under an exported GH_HOST gh's own default wins: the argv is the plain one.
  const exported = mergeHarness({ deps: { env: { HARNESS: '1', GH_HOST: 'acme.ghe.com' }, ghHostDeps: { remoteUrl: () => 'https://acme.ghe.com/o/r.git' } } });
  await merge(CTX, exported.deps);
  assert.deepEqual(exported.calls.filter((c) => isApiDelete(c)).map((c) => c.args), [['api', '-X', 'DELETE', 'repos/o/r/git/refs/heads/drive-7']]);
  // The ordinary case (cwd on github.com, the harness default) is unchanged.
  const plain = mergeHarness();
  await merge(CTX, plain.deps);
  assert.deepEqual(plain.calls.filter((c) => isApiDelete(c)).map((c) => c.args), [['api', '-X', 'DELETE', 'repos/o/r/git/refs/heads/drive-7']]);
});

test('AC12: the remote delete encodes the branch per path segment, keeping its slashes', async () => {
  const h = mergeHarness();
  const r = await merge({ ...CTX, branch: 'feat/a#b' }, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.deepEqual(h.calls.filter((c) => isApiDelete(c)).map((c) => c.args), [['api', '-X', 'DELETE', 'repos/o/r/git/refs/heads/feat/a%23b']]);
});

test('a merge commit oid that is not a full hex object id is no merge commit, and is never passed to git describe', async () => {
  const bad = '--output=/tmp/x';
  for (const oid of [bad, 'f'.repeat(39), 'g'.repeat(40)]) {
    const h = mergeHarness({ confirm: { mergeCommit: { oid } } });
    const r = await merge(CTX, h.deps);
    assert.equal(r.outcome, 'merged', oid);
    assert.equal(r.mergeCommit, null, oid);
    assert.ok(r.postMerge.failures.includes('release-status'), `${oid}: ${JSON.stringify(r.postMerge.failures)}`);
    assert.ok(!h.calls.some((c) => c.kind === 'git' && c.args.includes(oid)), `${oid}: no git call carries the value`);
    assert.ok(!h.calls.some(isGit('describe')), `${oid}: no describe`);
  }
  // A SHA-256 id (64 hex digits, either case) is a merge commit.
  const long = 'A'.repeat(64);
  const l = mergeHarness({ confirm: { mergeCommit: { oid: long } } });
  assert.equal((await merge(CTX, l.deps)).mergeCommit, long);
  assert.ok(l.calls.some((c) => isGit('describe')(c) && c.args.includes(long)));
});

test('AC12: the release-status describe runs in the C locale; the fetch keeps the inherited env', async () => {
  const h = mergeHarness();
  await merge(CTX, h.deps);
  const describe = h.calls.find(isGit('describe'));
  assert.deepEqual(describe.env, { HARNESS: '1', LC_ALL: 'C' }, 'the caller env, plus LC_ALL=C');
  assert.equal(h.calls.find(isGit('fetch')).env, undefined, 'only the describe is pinned');
  // A not-yet-tagged answer still reads as such (the C-locale wording).
  const untagged = mergeHarness({ describe: Object.assign(new Error('Command failed'), { stderr: "fatal: cannot describe 'abc'\n", status: 128 }) });
  await merge(CTX, untagged.deps);
  assert.equal(untagged.logs.find((l) => l.step === 'pr-first-merge Step 4.1').text, 'release status — not yet in a release — bump pending.');
});

test('AC12.4: "Reference does not exist" counts as success', async () => {
  for (const stderr of ['gh: Reference does not exist (HTTP 422)\n', 'REFERENCE DOES NOT EXIST\n']) {
    const h = mergeHarness({ deleteBranch: Object.assign(new Error('Command failed: gh api -X DELETE'), { stderr }) });
    const r = await merge(CTX, h.deps);
    assert.deepEqual(r.postMerge, POST_MERGE_STUB, stderr);
    assert.deepEqual(failureEvents(h), []);
  }
  // The phrase is matched on stderr, never on the argv-bearing message.
  const m = mergeHarness({ deleteBranch: Object.assign(new Error('Reference does not exist'), { stderr: 'gh: Server Error (HTTP 500)\n' }) });
  assert.deepEqual((await merge(CTX, m.deps)).postMerge.failures, ['delete-branch']);
});

test('AC12.5: the release-status comment carries the run-comment marker and the human line', async () => {
  const cases = [
    [{ describe: 'v6.170.0~2\n' }, 'already carried by v6.170.0'],
    [{ describe: 'v6.170.0^0\n' }, 'already carried by v6.170.0'],
    [{ describe: 'v6.170.0\n' }, 'already carried by v6.170.0'],
    [{ describe: Object.assign(new Error('Command failed'), { stderr: "fatal: cannot describe 'abc'\n", status: 128 }) }, 'not yet in a release — bump pending'],
  ];
  for (const [over, line] of cases) {
    const h = mergeHarness(over);
    const r = await merge(CTX, h.deps);
    assert.deepEqual(r.postMerge, POST_MERGE_STUB, line);
    const c = h.calls.find((x) => isGh('pr', 'comment')(x));
    assert.deepEqual(c.args, ['pr', 'comment', '9', '--repo', 'o/r', '--body-file', path.join(CTX.runDir, 'release-status-comment.md')]);
    assert.equal(h.files[c.args[6]], `<!-- run-comment: release-status -->\n${line}\n`);
    assert.equal(h.logs.find((l) => l.step === 'pr-first-merge Step 4.1').text, `release status — ${line}.`);
  }
  // A describe that prints something that is not a tag is unavailable, never a public comment.
  const odd = mergeHarness({ describe: 'not a tag @octo\n' });
  assert.deepEqual((await merge(CTX, odd.deps)).postMerge.failures, ['release-status']);
  assert.ok(!odd.calls.some((c) => isGh('pr', 'comment')(c)));
});

// A fixture of its own: these tests move or delete the run directory for real.
function movingFixture(reply) {
  const f = fixture();
  const archive = path.join(f.main, '.claude-tweaks', 'pipelines', 'archive', path.basename(f.runDir));
  const h = mergeHarness({ fx: f, reconcile: () => { reply(f, archive); return { code: 0, stdout: '', stderr: '' }; } });
  const order = [];
  h.deps.rebindEvents = (dir) => { h.events.push({ step: 'REBIND', dir }); order.push(dir); };
  return { f, archive, h, order };
}
const logRunArgs = (h, from) => h.calls.slice(from).filter(isNode('log-decision.js')).map((c) => c.args[c.args.indexOf('--run') + 1]);
const reconcileAt = (h) => h.calls.findIndex(isNode('hooks.js'));

test('AC12.6: after reconcile archives the run dir, later writes and runDir follow the archive', async () => {
  const { f, archive, h, order } = movingFixture((fx2, arch) => {
    fs.mkdirSync(path.dirname(arch), { recursive: true });
    fs.renameSync(fx2.runDir, arch);
  });
  const r = await merge(f.ctx, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.equal(r.runDir, archive);
  assert.equal(r.eventsStdoutOnly, false);
  assert.deepEqual(order, [archive]);
  const names = h.events.map((e) => e.step);
  assert.ok(names.indexOf('REBIND') < names.indexOf('merge-reconcile'), 'rebind before the reconcile event');
  // post-merge-run.js and the release log ran on the original path, before the move.
  assert.deepEqual(h.calls.find(isNode('post-merge-run.js')).args.slice(1), ['--run', f.runDir]);
  const later = logRunArgs(h, reconcileAt(h));
  assert.ok(later.length >= 2, 'the teardown and remote-delete lines were written after reconcile');
  assert.ok(later.every((p) => p === archive), JSON.stringify(later));
  const lines = Object.keys(h.files).filter((p) => /merge-log-\d+\.txt$/.test(p));
  assert.ok(lines.some((p) => path.dirname(p) === archive), 'a decision text file lives in the archive dir');
  assert.deepEqual(r.postMerge, POST_MERGE_STUB);
});

test('AC12.7: neither path existing sends the final event to stdout only', async () => {
  const { f, h, order } = movingFixture((fx2) => { fs.rmSync(fx2.runDir, { recursive: true, force: true }); });
  const r = await merge(f.ctx, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.equal(typeof r.runDir, 'string');
  assert.equal(r.runDir, f.runDir);
  assert.equal(r.eventsStdoutOnly, true);
  assert.deepEqual(order, [null]);
  assert.deepEqual(logRunArgs(h, reconcileAt(h)), [], 'no log-decision call after reconcile');
  const logged = h.calls.filter(isNode('log-decision.js')).length;
  assert.equal(Object.keys(h.files).filter((p) => /merge-log-\d+\.txt$/.test(p)).length, logged, 'no decision text file is written either');
  // Each skipped decision line is named, and the sequence still finished.
  const teardown = h.events.find((e) => e.step === 'merge-teardown');
  assert.match(teardown.detail, /log:Step 4 \(teardown\)/);
  assert.deepEqual(r.postMerge, POST_MERGE_STUB);
  assert.deepEqual(h.calls.slice(reconcileAt(h) + 1).filter((c) => c.kind === 'gh').map((c) => c.args[0]), ['api']);
});

test('reconcile follow reads lstatType as an object: a directory keeps the path, a file at the path does not count', async () => {
  // The shape the real dep answers (path-guard's lstatType), through the harness's real-fs wrapper.
  const sample = mergeHarness();
  assert.deepEqual(sample.deps.lstatType(fx.runDir), { type: 'directory', code: null });
  assert.deepEqual(sample.deps.lstatType(path.join(fx.runDir, 'absent')), { type: 'missing', code: 'ENOENT' });
  // A directory at the run-dir path: kept, no rebind to anything else.
  const kept = movingFixture(() => {});
  const kr = await merge(kept.f.ctx, kept.h.deps);
  assert.equal(kr.runDir, kept.f.runDir);
  assert.equal(kr.eventsStdoutOnly, false);
  assert.deepEqual(kept.order, [kept.f.runDir]);
  // A file where the run dir was, and a directory at the archive path: the archive wins.
  const swapped = movingFixture((fx2, arch) => {
    fs.rmSync(fx2.runDir, { recursive: true, force: true });
    fs.writeFileSync(fx2.runDir, 'not a directory');
    fs.mkdirSync(arch, { recursive: true });
  });
  const sr = await merge(swapped.f.ctx, swapped.h.deps);
  assert.equal(sr.runDir, swapped.archive);
  assert.equal(sr.eventsStdoutOnly, false);
  // A file at the run-dir path and nothing at the archive: neither counts.
  const none = movingFixture((fx2) => {
    fs.rmSync(fx2.runDir, { recursive: true, force: true });
    fs.writeFileSync(fx2.runDir, 'not a directory');
  });
  const nr = await merge(none.f.ctx, none.h.deps);
  assert.deepEqual([nr.runDir, nr.eventsStdoutOnly], [none.f.runDir, true]);
  // A lstat that throws is "not there", never a throw out of merge.
  const th = mergeHarness({ deps: { lstatType: () => { throw new Error('lstat exploded'); } } });
  const tr = await merge(CTX, th.deps);
  assert.deepEqual([tr.outcome, tr.runDir, tr.eventsStdoutOnly], ['merged', CTX.runDir, true]);
});

test('AC12.8: a failed or timed-out reconcile keeps the original path', async () => {
  for (const reconcile of [{ code: null, stdout: '', stderr: '' }, { code: 1, stdout: '', stderr: 'x' }]) {
    const rebinds = [];
    const h = mergeHarness({ reconcile, deps: { rebindEvents: (d) => rebinds.push(d) } });
    const r = await merge(CTX, h.deps);
    assert.equal(r.outcome, 'merged');
    assert.equal(r.runDir, CTX.runDir);
    assert.equal(r.eventsStdoutOnly, false);
    assert.deepEqual(rebinds, []);
    assert.deepEqual(r.postMerge.failures, ['reconcile']);
    assert.ok(logRunArgs(h, reconcileAt(h)).every((p) => p === CTX.runDir));
    // The teardown still ran after the failed reconcile.
    assert.ok(h.calls.some(isGit('worktree', 'remove')));
  }
});

// settle.js's settle-close row, ported: the run reconcile kept in place is closed last.
const isCloseRun = (c) => isNode('hooks.js')(c) && c.args[1] === 'close-run';
const isRemoteDelete = (c) => isGh('api')(c) && c.args[1] === '-X' && c.args[2] === 'DELETE';

test('close-run: a run reconcile kept in place is closed with --run {runDir}, after the remote delete, as the last call', async () => {
  const h = mergeHarness();
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'merged', reason: null, mergeCommit: MERGE_SHA, postMerge: POST_MERGE_STUB });
  const closes = h.calls.filter(isCloseRun);
  assert.equal(closes.length, 1);
  assert.deepEqual(closes[0].args.slice(1), ['close-run', '--run', CTX.runDir]);
  assert.equal(closes[0].cwd, CTX.mainCheckout);
  assert.equal(closes[0].timeout, 120000);
  assert.deepEqual(closes[0].env, { HARNESS: '1' });
  const del = h.calls.findIndex(isRemoteDelete);
  assert.ok(del !== -1 && h.calls.indexOf(closes[0]) > del, 'after the remote branch delete');
  assert.deepEqual(afterAll(h, isCloseRun), [], 'the last post-merge call');
  assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-close-run', 'ok']);
});

test('close-run: no call when reconcile archived the run, the run dir is gone, or the worktree was kept', async () => {
  const archived = movingFixture((fx2, arch) => {
    fs.mkdirSync(path.dirname(arch), { recursive: true });
    fs.renameSync(fx2.runDir, arch);
  });
  const ar = await merge(archived.f.ctx, archived.h.deps);
  assert.deepEqual([ar.outcome, ar.runDir], ['merged', archived.archive]);
  assert.ok(!archived.h.calls.some(isCloseRun), 'archived: archiving closes the run');
  assert.deepEqual(ar.postMerge, POST_MERGE_STUB);
  const gone = movingFixture((fx2) => { fs.rmSync(fx2.runDir, { recursive: true, force: true }); });
  const gr = await merge(gone.f.ctx, gone.h.deps);
  assert.deepEqual([gr.outcome, gr.eventsStdoutOnly], ['merged', true]);
  assert.ok(!gone.h.calls.some(isCloseRun), 'stdout-only: no run directory to close');
  const kept = mergeHarness({ remove: Object.assign(new Error('Command failed: git -C x worktree remove'),
    { stderr: 'fatal: contains modified or untracked files, use --force to delete it\n', status: 128 }) });
  const kr = await merge(CTX, kept.deps);
  assert.equal(kr.outcome, 'merged');
  assert.ok(!kept.calls.some(isCloseRun), 'worktree kept: close-run would refuse a live worktree');
  assert.ok(!kr.postMerge.failures.includes('close-run'));
});

test('close-run: a non-zero, timed-out or throwing close-run stays merged and is listed as a post-merge failure', async () => {
  const rows = [
    ['exit 1', { code: 1, stdout: '', stderr: 'claude-tweaks: close-run: refused\n' }, /^close-run: hooks\.js close-run exited 1$/],
    ['timed out', { code: null, stdout: '', stderr: '' }, /^close-run: hooks\.js close-run did not finish \(timed out or killed\)$/],
    ['throws', new Error('spawn failed'), /^close-run: threw: spawn failed$/],
  ];
  for (const [name, closeRun, detail] of rows) {
    const h = mergeHarness({ closeRun });
    const r = await merge(CTX, h.deps);
    assert.deepEqual([r.outcome, r.reason, r.mergeCommit], ['merged', null, MERGE_SHA], name);
    assert.deepEqual(r.postMerge.failures, ['close-run'], name);
    const ev = lastEvent(h);
    assert.deepEqual([ev.step, ev.status], ['merge-close-run', 'fail'], name);
    assert.match(ev.detail, detail, name);
  }
});

test('teardown: a worktree that refuses removal stays, is named, and the branch and remote delete are skipped', async () => {
  const stderr = 'fatal: contains modified or untracked files, use --force to delete it\n';
  const h = mergeHarness({ remove: Object.assign(new Error('Command failed: git -C x worktree remove'), { stderr, status: 128 }) });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.deepEqual(r.postMerge.failures, ['teardown-worktree', 'delete-branch: worktree kept']);
  const rm = h.calls.find(isGit('worktree', 'remove'));
  assert.deepEqual(rm.args, ['-C', CTX.mainCheckout, 'worktree', 'remove', CTX.worktree], 'no force flag');
  assert.ok(!h.calls.some(isGit('rev-parse')) && !h.calls.some(isGit('branch')));
  assert.ok(!h.calls.some((c) => isApiDelete(c)));
  const ev = h.events.find((e) => e.step === 'merge-teardown');
  assert.equal(ev.status, 'fail');
  assert.ok(ev.detail.includes(CTX.worktree), ev.detail);
  assert.match(ev.detail, /modified or untracked/);
});

test('teardown: unlock tolerates "not locked", an absent worktree is already gone, rev-parse status 1 skips branch -D', async () => {
  const notLocked = mergeHarness({ unlock: Object.assign(new Error('Command failed'), { stderr: 'fatal: The working tree is not locked\n', status: 128 }) });
  const nr = await merge(CTX, notLocked.deps);
  assert.deepEqual(nr.postMerge, POST_MERGE_STUB);
  assert.ok(notLocked.calls.some(isGit('worktree', 'remove')));
  // Another unlock refusal does not stop the removal attempt, and is named.
  const otherUnlock = mergeHarness({ unlock: Object.assign(new Error('Command failed'), { stderr: 'fatal: permission denied\n', status: 128 }) });
  const or = await merge(CTX, otherUnlock.deps);
  assert.deepEqual(or.postMerge, POST_MERGE_STUB);
  assert.match(otherUnlock.events.find((e) => e.step === 'merge-teardown').detail, /unlock failed: fatal: permission denied/);
  // The worktree is not in the listing: already gone, nothing unlocked or removed, the rest proceeds.
  const gone = mergeHarness({ worktreeList: `worktree ${fx.main}\nHEAD ${'1'.repeat(40)}\nbranch refs/heads/main\n\n` });
  const gr = await merge(CTX, gone.deps);
  assert.deepEqual(gr.postMerge, POST_MERGE_STUB);
  assert.ok(!gone.calls.some(isGit('worktree', 'unlock')) && !gone.calls.some(isGit('worktree', 'remove')));
  assert.ok(gone.calls.some(isGit('branch')) && gone.calls.some((c) => isApiDelete(c)));
  assert.match(gone.events.find((e) => e.step === 'merge-teardown').detail, /worktree already gone/);
  // The branch is already gone (rev-parse --quiet exits 1): no branch -D, no failure, the remote delete still runs.
  const noBranch = mergeHarness({ revParse: Object.assign(new Error('Command failed'), { stderr: '', status: 1 }) });
  const br = await merge(CTX, noBranch.deps);
  assert.deepEqual(br.postMerge, POST_MERGE_STUB);
  assert.ok(!noBranch.calls.some(isGit('branch')));
  assert.ok(noBranch.calls.some((c) => isApiDelete(c)));
  // A branch -D that itself exits 1 is a failure, never "already gone".
  const bd = mergeHarness({ branchDelete: Object.assign(new Error('Command failed'), { stderr: 'error: not found\n', status: 1 }) });
  assert.deepEqual((await merge(CTX, bd.deps)).postMerge.failures, ['teardown-branch']);
});

test('AC8.5: armed tears nothing down and makes no post-merge call', async () => {
  for (const over of [{ prState: BLOCKED_PENDING, confirm: ARMED }, { confirm: ARMED }]) {
    const h = mergeHarness(over);
    const r = await merge(CTX, h.deps);
    assert.deepEqual(pick(r), { outcome: 'armed', reason: null, mergeCommit: null, postMerge: null });
    assert.deepEqual(afterAll(h, isConfirmRead).filter((c) => !isNode('log-decision.js')(c)), []);
    assert.ok(!h.calls.some((c) => c.kind === 'git' || isNode('post-merge-run.js')(c) || isNode('hooks.js')(c) || isApiDelete(c)));
    assert.deepEqual(failureEvents(h), []);
  }
});

// ---- Task 6 fix round 1 ----

test('every decision line the post-merge sequence writes is accepted by the log-decision.js rules the harness mirrors', async () => {
  const h = mergeHarness();
  await merge(CTX, h.deps);
  assert.ok(!h.events.some((e) => /log:/.test(e.detail)), JSON.stringify(h.events.filter((e) => /log:/.test(e.detail))));
  assert.deepEqual(h.logs.filter((l) => /Step 4\.1|Step 4 \(|Step 5/.test(l.step)).map((l) => l.step),
    ['pr-first-merge Step 4.1', 'Step 4 (teardown)', 'Step 5 (delete remote branch)']);
  // The harness fake refuses a text that repeats its step, as the real CLI does.
  const refused = mergeHarness();
  refused.files['/x.txt'] = 'Step 5 (delete remote branch): again';
  const r = refused.deps.node(path.join(LIB, '..', 'log-decision.js'),
    ['--run', CTX.runDir, '--status', 'AUTO', '--step', 'Step 5 (delete remote branch)', '--text-file', '/x.txt']);
  assert.equal(r.code, 2);
  // ... and the aggregate-reproduction rule, which applies to STAGED lines only.
  refused.files['/y.txt'] = 'Reproduction: 3 single-agent findings';
  const agg = (status) => refused.deps.node(path.join(LIB, '..', 'log-decision.js'),
    ['--run', CTX.runDir, '--status', status, '--step', 'Lens 3', '--text-file', '/y.txt']).code;
  assert.deepEqual([agg('STAGED'), agg('AUTO')], [2, 0]);
});

test('teardown canonicalizes the worktree path through the realpath seam before matching git\'s listing', async () => {
  const listing = (listed) => `worktree ${CTX.mainCheckout}\nHEAD ${'1'.repeat(40)}\nbranch refs/heads/main\n\n`
    + `worktree ${listed}\nHEAD ${'2'.repeat(40)}\nbranch refs/heads/drive-7\nlocked\n`;
  // (i) the worktree's own realpath resolves: git lists the canonical path.
  const own = '/canon/own/drive-7';
  const a = mergeHarness({ worktreeList: listing(own), deps: { realpath: (p) => (p === CTX.worktree ? own : null) } });
  const ar = await merge(CTX, a.deps);
  assert.deepEqual(ar.postMerge, POST_MERGE_STUB);
  assert.deepEqual(a.calls.filter((c) => isGit('worktree', 'unlock')(c) || isGit('worktree', 'remove')(c)).map((c) => c.args.slice(2)),
    [['worktree', 'unlock', CTX.worktree], ['worktree', 'remove', CTX.worktree]]);
  // (ii) the directory is gone, its parent resolves: the parent's realpath plus the leaf.
  const parent = '/canon/parent';
  const b = mergeHarness({
    worktreeList: listing(`${parent}/drive-7`),
    deps: { realpath: (p) => (p === path.dirname(CTX.worktree) ? parent : null) },
  });
  const br = await merge(CTX, b.deps);
  assert.deepEqual(br.postMerge, POST_MERGE_STUB);
  assert.ok(b.calls.some(isGit('worktree', 'unlock')) && b.calls.some(isGit('worktree', 'remove')));
  // Neither resolves: the path as given matches a listing that names it as given (the fixture's own case).
  const c = mergeHarness({ deps: { realpath: () => null } });
  assert.deepEqual((await merge(CTX, c.deps)).postMerge, POST_MERGE_STUB);
  assert.ok(c.calls.some(isGit('worktree', 'remove')));
});

test('a post-merge-run `failed` skip with no failedSteps names its reason and next routing', async () => {
  const h = mergeHarness({ postMergeRun: { code: 0, stdout: JSON.stringify({ verdict: 'failed', reason: 'claim-failed', next: 'rerun' }), stderr: '' } });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(r.postMerge, { verdict: 'failed', failedSteps: [], failures: [] });
  const ev = failureEvents(h).find((e) => e.step === 'merge-post-merge');
  assert.equal(ev.detail, 'post-merge steps failed: claim-failed (next rerun)');
  assert.deepEqual(ev.extra, { verdict: 'failed', failedSteps: [], reason: 'claim-failed', next: 'rerun' });
});

test('an empty ctx.worktree is a teardown-worktree failure and skips the branch and remote delete', async () => {
  const h = mergeHarness();
  const r = await merge({ ...CTX, worktree: '' }, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.deepEqual(r.postMerge.failures, ['teardown-worktree', 'delete-branch: worktree kept']);
  assert.ok(!h.calls.some(isGit('worktree', 'remove')) && !h.calls.some(isGit('branch')) && !h.calls.some((c) => isApiDelete(c)));
  assert.match(h.events.find((e) => e.step === 'merge-teardown').detail, /no worktree path/);
});

test('a failed release-status comment post is also logged to decisions.md as a SKIP degrade trace', async () => {
  const h = mergeHarness({ script: [[isGh('pr', 'comment'), Object.assign(new Error('x'), { stderr: 'HTTP 502\n' })]] });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(r.postMerge.failures, ['release-status-comment']);
  const skip = h.logs.find((l) => l.status === 'SKIP' && l.step === 'pr-first-merge Step 4.1 (degraded)');
  assert.equal(skip.text, 'condition: release-status comment post failed (HTTP 502) → fallback: release line kept in decisions.md and the event');
  assert.ok(h.logs.some((l) => l.status === 'AUTO' && l.text.startsWith('release status — already carried by')));
});

// ---- Task 8: source scans (AC6, AC14), real-git conflict proof (AC6), verify fixtures (AC13) ----

const MERGE = path.join(LIB, 'driver', 'merge.js');
// merge.js code with comments blanked (literals kept, so a quoted argv word still reads). A file the
// stripper mis-parsed is a failure, never a clean scan (bin-source-scan-conformance).
function codeOf(file) {
  const raw = readText(file);
  const stripped = stripComments(raw);
  const v = stripperVerdict(raw, stripped);
  assert.equal(v, 'ok', `${path.basename(file)}: ${STRIPPER_VERDICT_MESSAGES[v]}`);
  return stripped;
}

test('codeOf self-test: a comment never matches, code after a literal opener still does, a mis-parse is flagged', () => {
  const planted = "// runGit(s, ['push'])\nconst s = '/*'; runGit(s, ['fetch']);\n";
  const stripped = stripComments(planted);
  assert.equal(stripped.split('\n')[0].trim(), '', 'the comment line is blanked');
  assert.match(stripped, /runGit\(s, \['fetch'\]\)/, 'the live call after a /* string is still seen');
  assert.equal(stripped.length, planted.length, 'offsets are preserved');
  const misparse = "if (b) /'/.test(b); const c = 'x'; f(c);";
  assert.equal(stripperVerdict(misparse, stripComments(misparse, { literals: 'blank' })), 'misparsed', 'a mis-parse is a verdict, never a clean scan');
  assert.ok(codeOf(MERGE).length > 10000, 'merge.js is read whole');
});

// Recall limits: a require built from a variable or a computed string (`require(name)`), and a model
// reached through a differently named binding, are invisible to this regex scan; it pins the spellings
// merge.js would plausibly use, and review owns the rest.
function noModelCall(src) {
  return !/require\([^)]*\b(worker|roles|judgments?)\b/.test(src) && !/\blaunchWorker\b/.test(src) && !/['"`]claude(\.cmd)?['"`]/.test(src);
}
const bareJudgments = (src) => /(?<!deps\.)\bjudgments\b/.test(src.replace(/['"`][^'"`\n]*['"`]/g, '""'));

test('AC14.1–AC14.3: merge.js requires no worker, roles or judgments module, names no launchWorker and spawns no claude', () => {
  const code = codeOf(MERGE);
  assert.ok(noModelCall(code));
  for (const bad of ["const w = require('./worker');", "const r = require('./roles');", "require('./judgments')", 'deps.launchWorker(x)', "spawn('claude', [])", 'spawn("claude.cmd", [])']) {
    assert.ok(!noModelCall(bad), `go-red: ${bad}`);
  }
  assert.equal(bareJudgments(code), false, 'AC14.2: judgments only as deps.judgments');
  assert.ok(code.includes('deps.judgments'), 'the supplier is reached as deps.judgments');
  assert.ok(bareJudgments('const j = require("./x").judgments; j(ctx);'), 'go-red: bare judgments');
  assert.equal(bareJudgments('const j = deps.judgments;'), false, 'deps.judgments is the sanctioned form');
});

test('AC14 twin pin: the rollup verdict comes from classify.js classifyRollup, never a local re-implementation', () => {
  const twinImport = (src) => /\{[^}]*\bclassifyRollup\b[^}]*\}\s*=\s*require\(\s*['"]\.\.\/pr-checks\/classify['"]\s*\)/.test(src);
  const twinCall = (src) => /\bclassifyRollup\(/.test(src);
  // Recall limit: a copy of the conclusion list under another name (`const FAILED = [...]`) is not seen;
  // the scan names the identifiers the twin owns, and the Step 2.5 conformance suite owns the list itself.
  const reimplements = (src) => /\bFAILING_CONCLUSIONS\b/.test(src) || /\bfunction\s+(?:normalizeEntry|classifyRollup)\b/.test(src)
    || /\b(?:const|let|var)\s+(?:normalizeEntry|classifyRollup)\s*=/.test(src);
  const code = codeOf(MERGE);
  assert.ok(twinImport(code), 'classifyRollup is imported from ../pr-checks/classify');
  assert.ok(twinCall(code), 'the gate calls classifyRollup');
  assert.equal(reimplements(code), false, 'no local FAILING_CONCLUSIONS, normalizeEntry or classifyRollup');
  // go-red controls: each broken shape must fail the matcher that guards it.
  assert.equal(twinImport("const { classifyRollup } = require('./local-classify');"), false, 'go-red: wrong module');
  assert.equal(twinImport('const classifyRollup = (r) => r;'), false, 'go-red: a local binding');
  assert.equal(twinCall('const x = classifyRollup;'), false, 'go-red: imported, never called');
  assert.ok(reimplements("const FAILING_CONCLUSIONS = ['FAILURE'];"), 'go-red: a copied conclusion list');
  assert.ok(reimplements('function normalizeEntry(e) { return e; }'), 'go-red: a local normalizeEntry');
  assert.ok(reimplements('const classifyRollup = () => ({ state: "green" });'), 'go-red: a local classifyRollup');
  assert.equal(reimplements("const { classifyRollup, normalizeEntry } = require('../pr-checks/classify');"), false, 'the destructured import is not a re-implementation');
});

// AC6: every git argv is a literal array passed to runGit. Collect each runGit( call's balanced
// argument text (string and template literals skipped, so a paren inside one never unbalances it).
function gitArgTexts(src) {
  const out = [];
  const re = /(?<![.\w])runGit\(/g;
  let m;
  while ((m = re.exec(src))) {
    if (/\bfunction\s+$/.test(src.slice(Math.max(0, m.index - 12), m.index))) continue;
    let depth = 1;
    let i = re.lastIndex;
    let quote = null;
    for (; i < src.length && depth > 0; i++) {
      const ch = src[i];
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = null;
      } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
      else if (ch === '(') depth++;
      else if (ch === ')') depth--;
    }
    out.push(src.slice(re.lastIndex, i - 1));
  }
  return out;
}
const gitWritesBranch = (texts) => texts.some((t) => /['"`](merge|push|rebase)['"`]/.test(t));
const forbiddenText = (src) => /\brebase\b|--force-with-lease|--force\b/.test(src);
const GIT_SUBCOMMANDS = ['fetch', 'describe', 'worktree', 'rev-parse', 'branch'];
const subcommandOf = (t) => (/\[\s*['"`]([^'"`]+)['"`]/.exec(t) || [])[1];
const literalArgv = (t) => /^\s*\w+\s*,\s*\[\s*['"`]/.test(t);
// `.git(` as a call on any receiver: deps.git, d.git, this.git; the sanctioned site is runGit's own body.
const gitCallSites = (src) => (src.match(/\.git\(/g) || []).length;

test('AC6.2: merge.js names no rebase, no --force, and passes no merge or push to git', () => {
  const src = codeOf(MERGE);
  const texts = gitArgTexts(src);
  // fetch, describe, worktree list, worktree unlock, worktree remove, rev-parse, branch -D: 7 sites today.
  // Fewer means the call-site matcher stopped matching, not that the calls went away.
  assert.ok(texts.length >= 7, `runGit call sites seen: ${texts.length}`);
  assert.equal(gitWritesBranch(texts), false);
  assert.equal(forbiddenText(src), false);
  assert.ok(texts.every(literalArgv), `every runGit call passes a literal argv array: ${texts.filter((t) => !literalArgv(t)).join(' | ')}`);
  assert.deepEqual([...new Set(texts.map(subcommandOf))].sort(), [...GIT_SUBCOMMANDS].sort(), 'the git subcommands used are exactly the reviewed set');
  assert.equal(gitCallSites(src), 1, 'runGit is the only deps.git call site');
  // go-red controls
  assert.ok(gitWritesBranch(gitArgTexts("runGit(s, ['merge', 'origin/main'])")), 'go-red: merge');
  assert.ok(gitWritesBranch(gitArgTexts("runGit(s, ['push', 'origin', b])")), 'go-red: push');
  assert.ok(gitWritesBranch(gitArgTexts('runGit(s, [`rebase`, base])')), 'go-red: a backtick-quoted word');
  assert.ok(forbiddenText("x = ['--force']"), 'go-red: --force');
  assert.ok(forbiddenText("x = ['--force-with-lease']"), 'go-red: --force-with-lease');
  assert.ok(forbiddenText("x = ['rebase']"), 'go-red: rebase');
  assert.equal(gitArgTexts("function runGit(s, args) { return 1; }\nrunGit(s, ['fetch', f(a, 'b)')]);").length, 1, 'the definition is skipped, a paren in a string does not unbalance');
  assert.equal(gitArgTexts("runGit(s, ['a']);\nrunGit(s, ['b']);\nrunGit(s, ['c']);").length, 3, 'every call is collected');
  assert.equal(literalArgv('s, argv'), false, 'go-red: a non-literal argv');
  assert.equal(literalArgv("s, ['fetch']"), true);
  assert.equal(gitCallSites("deps.git(['status']); d.git(['push']);"), 2, 'go-red: a second call site');
  assert.ok(!GIT_SUBCOMMANDS.includes(subcommandOf("s, ['gc']")), 'go-red: an unreviewed subcommand');
});

// The spec's closed rule, mechanically: every reason merge.js can report is in REASONS. The extractor
// reads, over comment-stripped code, the reason argument of these shapes: stop(s, '<step>', R),
// halt(R), park(s, R), gateReads(s, R), result(s, '<outcome>', R) and an object's `stop: R`. A literal
// R (a template is read up to its first `${`, so `check-failed:${…}` reads as the stem plus a colon)
// must be in the set; a non-literal R must be one of the reviewed pass-throughs below, each of which
// only forwards a value some literal site produced. Recall limits: a reason built from a constant, or
// handed out through any other call or property name, is invisible here, and review owns it.
const REASON_PASSTHROUGHS = {
  stop: ['reason', 'g.stop'], halt: [], park: [], gateReads: [], result: ['e.stop', 'c.stop', 'ready.stop', 'g.stop', 'null'],
  'stop:': ['reason', 'word', 'out.step.stop'],
};
const REASON_SHAPES = [
  ['stop', /(?<![.\w])stop\(\s*\w+\s*,\s*['"`][^'"`]*['"`]\s*,\s*([^,)]+)/g],
  ['halt', /(?<![.\w])halt\(\s*([^,)]+)/g],
  ['park', /(?<![.\w])park\(\s*\w+\s*,\s*([^,)]+)/g],
  ['gateReads', /(?<![.\w])gateReads\(\s*\w+\s*,\s*([^,)]+)/g],
  ['result', /(?<![.\w])result\(\s*\w+\s*,\s*['"`][^'"`]*['"`]\s*,\s*([^,)]+)/g],
  ['stop:', /(?<![.\w])stop:\s*([^,}]+)/g],
];
function reasonSites(src) {
  const sites = [];
  for (const [shape, re] of REASON_SHAPES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) {
      if (/\bfunction\s+$/.test(src.slice(Math.max(0, m.index - 12), m.index))) continue;
      const arg = m[1].trim();
      const line = src.slice(0, m.index).split('\n').length;
      const literal = /^['"`]/.test(arg) ? /^['"`]([^'"`$]*)/.exec(arg)[1] : null;
      sites.push({ shape, line, literal, expr: literal === null ? arg : null });
    }
  }
  return sites;
}
const reasonOk = (site) => (site.literal === null
  ? REASON_PASSTHROUGHS[site.shape].includes(site.expr)
  : (site.literal.endsWith(':') ? PREFIXED_REASONS.includes(site.literal.slice(0, -1)) : isReason(site.literal)));

test('REASONS: the frozen closed set is the spec\'s 29 reasons plus unclassified, and isReason reads both prefix forms', () => {
  assert.ok(Object.isFrozen(REASONS) && Object.isFrozen(PREFIXED_REASONS));
  // The spec's closed list (Acceptance Criteria, "Closed rule"), word for word and in its order; a
  // `:{…}` form is held in REASONS by its stem and listed in PREFIXED_REASONS.
  const SPEC_REASONS = [
    'no-supplier', 'labels-unreadable', 'not-authorized', 'summary-entry-missing', 'not-pr-first', 'gh-absent',
    'supplier-failed', 'verdict-not-confirmed', 'acceptance-not-completed', 'compose-refused', 'ready-failed',
    'state-read-failed', 'pr-not-open', 'moving-target', 'checks-read-failed', 'check-failed:{names}', 'checks-pending-timeout',
    'draft-skip-without-ready-trigger:{files}', 'conflict', 'merge-refused',
    // #5232: the drain-overlap hold's four words.
    'drain-overlap', 'near-duplicate', 'in-flight-unreadable', 'in-flight-read-failed',
    // #4615: the local acceptance park's four words (pr-first-merge.md Step 2.9).
    'awaiting-local-acceptance', 'park-failed', 'already-parked', 'park-state-unknown',
    // #6018: a widened admission stops at the merge entry.
    'widened-admission',
  ];
  assert.equal(SPEC_REASONS.length, 29);
  const stem = (w) => w.replace(/:\{[a-z]+\}$/, '');
  assert.deepEqual([...REASONS], [...SPEC_REASONS.map(stem), 'unclassified']);
  assert.deepEqual([...PREFIXED_REASONS], SPEC_REASONS.filter((w) => w.includes(':')).map(stem));
  for (const ok of ['conflict', 'merge-refused', 'unclassified', 'check-failed:unit,lint', 'draft-skip-without-ready-trigger:.github/workflows/t.yml']) {
    assert.equal(isReason(ok), true, ok);
  }
  for (const bad of ['check-failed', 'check-failed:', 'draft-skip-without-ready-trigger', 'conflict:x', 'nope', '', null, undefined, 7]) {
    assert.equal(isReason(bad), false, String(bad));
  }
});

test('REASONS: every reason literal and pass-through merge.js reports is in the closed set', () => {
  const sites = reasonSites(codeOf(MERGE));
  const literals = sites.filter((x) => x.literal !== null);
  // 41 literal reason sites when this scan landed. Fewer means a shape stopped matching, not that
  // the stops went away; raise it when stops are added, never lower it to go green.
  assert.ok(literals.length >= 41, `literal reason sites seen: ${literals.length}`);
  assert.deepEqual(sites.filter((x) => !reasonOk(x)).map((x) => `${x.shape} line ${x.line}: ${x.literal ?? x.expr}`), []);
  // Every reason in the set except unclassified's own literal forms is produced at some literal site.
  const produced = new Set(literals.map((x) => (x.literal.endsWith(':') ? x.literal.slice(0, -1) : x.literal)));
  assert.deepEqual(REASONS.filter((r) => !produced.has(r)), [], 'every reason in the set has a producer');
  // go-red controls: one planted offender per shape, flagged at its exact line.
  const planted = [
    "x;\nreturn stop(s, 'merge-gate', 'brand-new-reason', 'd');",
    "x;\nreturn halt('compose-borked', d);",
    "x;\nreturn park(s, `checks-red:${names}`, {});",
    "x;\nconst g = gateReads(s, 'read-borked');",
    "x;\nreturn result(s, 'pending-review', 'shiny', d);",
    "x;\nreturn { stop: 'other-word', detail };",
    "x;\nreturn stop(s, 'merge-gate', someVar, d);",
    "x;\nreturn { stop: unreviewed.value, detail };",
  ];
  for (const src of planted) {
    const bad = reasonSites(src).filter((x) => !reasonOk(x));
    assert.deepEqual(bad.map((x) => x.line), [2], `go-red: ${src}`);
  }
  // The compliant forms pass, and a definition is not a site.
  const clean = "function park(s, reason, o) {}\nfunction stop(s, step, reason, detail) {}\npark(s, `check-failed:${n}`, {});\nstop(s, 'merge-gate', 'conflict', d);\n({ stop: 'unclassified', detail: 'x' });";
  const cs = reasonSites(clean);
  assert.equal(cs.length, 3);
  assert.deepEqual(cs.filter((x) => !reasonOk(x)), []);
});

test('AC6.3: a conflict run leaves the branch tip and the integration branch tip unchanged (real git)', async () => {
  const repo = gitRepo({ branch: 'main' });
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' };
  // An inherited repo pointer (a hook or nested git run) would aim these calls at another repository.
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  const git = (...args) => fixtureGit(['-C', repo, ...args], { env, encoding: 'utf8', windowsHide: true }).trim();
  // Diverged tips: a branch commit and a later main commit, so a merge, rebase or reset would move one.
  git('switch', '-q', '-c', 'drive-7');
  git('commit', '-q', '--allow-empty', '-m', 'branch work');
  git('switch', '-q', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'main moved on');
  const tips = () => ({ branch: git('rev-parse', 'refs/heads/drive-7'), main: git('rev-parse', 'refs/heads/main'), head: git('rev-parse', 'HEAD') });
  const before = tips();
  assert.notEqual(before.branch, before.main);
  const f = fixture(repo);
  const real = [];
  // A real deps.git, bounded and windowsHide'd, so any git call merge made would have really run.
  const realGit = (args, opts = {}) => {
    real.push(args);
    return fixtureGit(args, { cwd: opts.cwd, env, encoding: 'utf8', windowsHide: true });
  };
  const h = mergeHarness({ fx: f, prState: { mergeStateStatus: 'DIRTY', mergeable: 'CONFLICTING' }, deps: { git: realGit } });
  const r = await merge(f.ctx, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'conflict', mergeCommit: null, postMerge: null });
  assert.deepEqual(tips(), before, 'both branch tips and HEAD are unchanged');
  // The conflict path makes no git call at all (it reads the PR through gh and comments on it), so the
  // contract is an empty list, not a filter over one: any git call here is a change to review.
  assert.deepEqual(real, []);
  assert.ok(!h.calls.some(isMergeCall), 'no gh pr merge went out');
});

// ---- AC13: express-lane.js verify over runs the driver drove to each outcome ----

const EXPRESS_LANE = path.join(LIB, '..', 'express-lane.js');
// The run dir as Phase 1 leaves it, plus the verdict line merge.js reads.
const verifyDecisions = () => [
  '## /flow',
  '- AUTO 09:00:00 — Step 2.8: claimed #7 (bin/claim-targets.js, transport: git). Reversibility: high.',
  '## /express-lane',
  `- AUTO 09:01:00 — Express lane check: #7 proceed — 1 changed file(s), 4 implementation line(s) within bounds; runner stamp verifies HEAD ${'a'.repeat(40)}. Reversibility: n/a.`,
  verdictLine(),
  '',
].join('\n');

function spawnVerify(f) {
  const { spawnSync } = require('node:child_process');
  return spawnSync(process.execPath, [EXPRESS_LANE, 'verify', '--run', f.runDir, '--issue', '7'], { cwd: f.main, encoding: 'utf8', windowsHide: true, timeout: 30000 });
}

test('AC13.1–AC13.3: express-lane.js verify exits 0 for fixture runs driven to merged, armed, and pending-review after a red check', async () => {
  const outcomes = [
    ['merged', {}, 'merged', null],
    ['armed', { prState: BLOCKED_PENDING, confirm: ARMED }, 'armed', null],
    ['pending-review after a red check', { prState: { statusCheckRollup: [FAILING_CHECK] } }, 'pending-review', 'check-failed:unit'],
  ];
  for (const [name, over, outcome, reason] of outcomes) {
    const f = fixture();
    fs.writeFileSync(path.join(f.runDir, 'run-state.json'), JSON.stringify({ worktree: f.worktree, pr: { number: 9, url: 'https://github.com/o/r/pull/9' } }));
    const h = mergeHarness({ ...over, fx: f, decisions: verifyDecisions() });
    const r = await merge(f.ctx, h.deps);
    assert.equal(r.outcome, outcome, name);
    assert.equal(r.reason, reason, name);
    assert.equal(r.runDir, f.runDir, `${name}: the run dir stays where verify will look`);
    const v = spawnVerify(f);
    assert.equal(v.status, 0, `${name}: verify exit ${v.status}: ${v.stdout}${v.stderr}`);
    assert.deepEqual(JSON.parse(v.stdout), { ok: true, missing: [] }, name);
  }
});

// ---- AC10: the real judgment supplier (judgments.js, acceptance.js) behind merge() ----

const POLICY_CEILINGS = { 'express-driver-wall-clock-minutes': { value: 30 }, 'express-driver-spend-ceiling-dollars': { value: 5 }, ...resolvePolicyKeys(MODEL_POLICY_KEYS, { policyRaw: '' }) };
test('the fixture policy carries the model keys a launch needs (#5917)', () => {
  assert.strictEqual(roleModel('merge-check', POLICY_CEILINGS), PROFILES[DRIVER_ROLE_PROFILES['merge-check']].model);
});
const TRY_IT_GROUP = { name: 'Run the thing', precondition: 'none', access: 'none', entryPoint: 'node bin/x.js', steps: ['Run it', 'Read the output'], expected: 'It prints ok' };

// The replies the supplier's own reads and writes need, tried before the merge harness's defaults: the
// blast radius (finite ceilings), log-decision.js's `--text` form appending the real formatEntry line to
// decisions.md as the CLI does, the policy floors, a `gated` parent gate (try-it-only), and the record,
// diff, checks and PR comment reads. The merge harness's own `--text-file` log calls fall through.
function supplierScript(f) {
  const flag = (c, name) => c.args[c.args.indexOf(name) + 1];
  return [
    [isNode('blast-radius.js'), { code: 0, stdout: JSON.stringify({ config: { autoMergeMaxLines: 200, autoMergeMaxFiles: 12 }, summary: { sensitiveFilesTouched: [], files: 1 } }), stderr: '' }],
    [(c) => isNode('log-decision.js')(c) && c.args.includes('--text'), (c) => {
      fs.appendFileSync(f.decisions, `${formatEntry({ status: flag(c, '--status'), now: MAIN_NOW, step: flag(c, '--step'), text: flag(c, '--text'), reversibility: flag(c, '--reversibility') })}\n`);
      return { code: 0, stdout: '', stderr: '' };
    }],
    [(c) => isNode('resolve-policy.js')(c) && c.args.includes('risk-floor'), { code: 0, stdout: 'high\nhigh\n', stderr: '' }],
    [isNode('parent-gate.js'), { code: 0, stdout: JSON.stringify({ parent: 42, state: 'gated', exceeds: null, subIssues: [], skipped: [] }), stderr: '' }],
    [(c) => isGh('issue', 'view')(c) && flag(c, '--json') === 'title,body', JSON.stringify({ title: 'Rec', body: 'Rec body' })],
    [isGh('pr', 'checks'), JSON.stringify([{ name: 'ci', bucket: 'pass' }])],
    [(c) => isGh('pr', 'view')(c) && flag(c, '--json') === 'comments', JSON.stringify({ comments: [] })],
    [(c) => c.kind === 'git' && c.args.includes('diff'), (c) => (c.args.includes('--name-only') ? 'plugin/bin/x.js\0' : 'diff --git a/x b/x\n+line\n')],
  ];
}

// A merge harness whose `judgments` is the real supplier over the harness's own deps. `envelopes` maps a
// worker role to its launch envelope; the verdict line is left for the supplier to write.
function realSupplierHarness(f, envelopes) {
  const launched = [];
  const h = mergeHarness({
    fx: f,
    decisions: verifyDecisions().replace(`${verdictLine()}\n`, ''),
    script: supplierScript(f),
    deps: { launchWorker: async (opts) => { launched.push(opts); return envelopes[opts.role]; }, runner: () => ({}), platform: 'linux' },
  });
  h.deps.judgments = createJudgments({ deps: h.deps, shared: { policy: POLICY_CEILINGS, activeWorker: null } });
  fs.writeFileSync(path.join(f.runDir, 'run-state.json'), JSON.stringify({ worktree: f.worktree, pr: { number: 9, url: 'https://github.com/o/r/pull/9' } }));
  return { ...h, launched };
}

test('AC10: the real supplier drives a record to merged and express-lane verify passes', async () => {
  const f = fixture();
  const h = realSupplierHarness(f, {
    'merge-check': { status: 'ok', result: { verdict: 'auto-merge', rationale: 'r' } },
    acceptance: { status: 'ok', result: { tryIt: [TRY_IT_GROUP], observationPlan: {}, claims: [], parentBrief: {} } },
  });
  const r = await merge(f.ctx, h.deps);
  assert.deepEqual(pick(r), { outcome: 'merged', reason: null, mergeCommit: MERGE_SHA, postMerge: POST_MERGE_STUB });
  assert.deepEqual(h.launched.map((o) => o.role), ['merge-check', 'acceptance']);
  assert.ok(fs.readFileSync(f.decisions, 'utf8').includes(verdictText(7)), 'the supplier logged the verdict line itself');
  const tryIt = Object.values(h.files).filter((text) => String(text).includes('<!-- run-comment: try-it -->'));
  assert.equal(tryIt.length, 1, 'the Try it comment body was written once');
  assert.ok(tryIt[0].includes('Run the thing'));
  const commented = h.calls.filter(isGh('pr', 'comment')).map((c) => c.args[c.args.indexOf('--body-file') + 1]);
  assert.ok(Object.keys(h.files).some((p) => commented.includes(p) && String(h.files[p]).includes('<!-- run-comment: try-it -->')), 'and posted through gh pr comment');
  const v = spawnVerify(f);
  assert.equal(v.status, 0, `verify exit ${v.status}: ${v.stdout}${v.stderr}`);
  assert.deepEqual(JSON.parse(v.stdout), { ok: true, missing: [] });
});

// AC2's last sentence, for every envelope that must not read as auto-merge (the supplier suite's own table).
for (const [name, envelope] of BAD_MERGE_CHECK_ENVELOPES) {
  test(`AC2 over merge: ${name} through the real supplier is pending-review with no ready and no merge`, async () => {
    const f = fixture();
    const h = realSupplierHarness(f, { 'merge-check': envelope });
    const r = await merge(f.ctx, h.deps);
    assert.equal(r.outcome, 'pending-review');
    assert.equal(r.reason, 'verdict-not-confirmed');
    assert.deepEqual(h.launched.map((o) => o.role), ['merge-check'], 'acceptance never launched');
    assert.ok(!h.calls.some(isGh('pr', 'ready')), 'no gh pr ready');
    assert.ok(!h.calls.some(isMergeCall), 'no gh pr merge');
  });
}

// ---- #5232: the drain-overlap hold (--in-flight-prs / --near-dup-pairs) and the adopted-worktree keep ----

const IN_FLIGHT = path.join(fx.main, 'in-flight.json');
const PAIRS_FILE = path.join(fx.main, 'near-dup-pairs.json');
const holdCtx = (extra = {}) => ({ ...CTX, inFlightPrsFile: IN_FLIGHT, ...extra });
const isFile = (file) => (c) => c.kind === 'readFile' && c.args[0] === file;
// A `gh pr view {n} --json …` read through the batch bound. `isGh` matches only kind gh, so it must not answer these.
const isBatchView = (n) => (c) => c.kind === 'ghBatch' && c.args[0] === 'pr' && c.args[1] === 'view' && c.args[2] === String(n);
const pathList = (paths) => paths.map((p) => ({ path: p }));
const throwing = (err) => () => { throw err; };
// Replies for a hold run: the list file, the own PR's files, and each listed PR ({ state, files, closing } or an Error / raw string).
function holdScript({ list = [{ number: 12 }], own = ['a.js', 'b.js'], others = { 12: { state: 'OPEN', files: ['b.js'] } }, pairs } = {}) {
  const reply = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  const script = [[isFile(IN_FLIGHT), reply(list)]];
  if (pairs !== undefined) script.push([isFile(PAIRS_FILE), reply(pairs)]);
  script.push([isBatchView(CTX.pr), own instanceof Error ? throwing(own) : reply({ files: pathList(own) })]);
  for (const [n, o] of Object.entries(others)) {
    if (o instanceof Error) script.push([isBatchView(n), throwing(o)]);
    else if (typeof o === 'string') script.push([isBatchView(n), o]);
    else script.push([isBatchView(n), reply({ state: o.state, files: pathList(o.files), closingIssuesReferences: (o.closing || []).map((number) => ({ number })) })]);
  }
  return script;
}
const overlapStop = (h) => h.events.find((e) => e.step === 'merge-overlap' && e.status === 'stop');
const readyCalls = (h) => h.calls.filter((c) => isGh('pr', 'ready')(c) || c.args.includes('isDraft'));
async function assertHeld(h, ctx, reason) {
  const r = await merge(ctx, h.deps);
  assert.equal(r.outcome, 'pending-review');
  assert.equal(r.reason, reason);
  assertNoReadyNoMerge(h);
  assert.deepEqual(readyCalls(h), [], 'the PR was never read for draft state, so never marked ready');
  assert.ok(!h.events.some((e) => e.step === 'merge-ready' || e.step === 'merge-gate'), 'no sub-step past the hold ran');
  // Before the judgment supplier: a held record launches no merge-check or acceptance worker.
  assert.deepEqual(h.calls.filter((c) => c.kind === 'judgments'), [], 'the judgment supplier was never called');
  assert.ok(!h.events.some((e) => e.step === 'merge-supplier'), 'no supplier sub-step ran');
  for (const e of h.events) assert.ok(MERGE_STEP_NAMES.includes(e.step), `${e.step} is in MERGE_STEP_NAMES`);
  assert.equal(h.events.at(-1).step, 'merge-overlap', 'the hold is the last event');
  return { r, e: overlapStop(h) };
}

test('#5232 AC9.1, AC9.3, AC9.4, AC9.7, AC9.11: a path shared with an open in-flight PR holds at pending-review, PR left in draft', async () => {
  const h = mergeHarness({ script: holdScript() });
  const { e } = await assertHeld(h, holdCtx(), 'drain-overlap');
  // A `#N` would be stripped by neutralize, so the PR is named by its number.
  assert.match(e.detail, /in-flight PR 12 on b\.js/);
  assert.doesNotMatch(e.detail, /a\.js/, 'only the shared path is named');
});

test('#5232 the hold runs before the judgment supplier: a held record makes no deps.judgments call', async () => {
  const h = mergeHarness({ script: holdScript() });
  const r = await merge(holdCtx(), h.deps);
  assert.equal(r.reason, 'drain-overlap');
  assert.equal(h.calls.filter((c) => c.kind === 'judgments').length, 0);
  // The authorization checks still come first: an unauthorized record stops there, before any in-flight read.
  const unauth = mergeHarness({ labels: [], script: holdScript() });
  assert.equal((await merge(holdCtx(), unauth.deps)).reason, 'not-authorized');
  assert.ok(!unauth.calls.some((c) => c.kind === 'ghBatch' || (c.kind === 'readFile' && c.args[0] === IN_FLIGHT)));
});

test('#5232 the in-flight file in dispatch Step 5\'s entry shape: the hold reads `number`, the forge supplies the files', async () => {
  // drain-pr-overlap.md Step 5 appends { number, files, closingIssueNumbers } entries; its files may be stale.
  const entry = { number: 12, files: ['stale-from-the-list.js'], closingIssueNumbers: [30] };
  const held = mergeHarness({ script: holdScript({ list: [entry], others: { 12: { state: 'OPEN', files: ['b.js'] } } }) });
  const { e } = await assertHeld(held, holdCtx(), 'drain-overlap');
  assert.match(e.detail, /in-flight PR 12 on b\.js/);
  assert.ok(held.calls.some(isBatchView(12)), 'PR 12 was read from the forge');
  const clear = mergeHarness({ script: holdScript({ list: [{ number: 12, files: ['b.js'], closingIssueNumbers: [30] }], others: { 12: { state: 'OPEN', files: ['c.js'] } } }) });
  assert.equal((await merge(holdCtx(), clear.deps)).outcome, 'merged', 'the list\'s own files are not the evidence');
});

test('#5232 AC9.8: disjoint paths proceed to the merge', async () => {
  const h = mergeHarness({ script: holdScript({ others: { 12: { state: 'OPEN', files: ['c.js'] } } }) });
  const r = await merge(holdCtx(), h.deps);
  assert.equal(r.outcome, 'merged');
  assert.ok(h.events.some((e) => e.step === 'merge-overlap' && e.status === 'ok' && /read 1 in-flight PR; none overlaps/.test(e.detail)));
  const steps = h.events.map((e) => e.step);
  assert.ok(steps.indexOf('merge-overlap') > steps.indexOf('merge-entry') && steps.indexOf('merge-overlap') < steps.indexOf('merge-supplier'), 'between entry and the supplier');
  assert.ok(steps.indexOf('merge-overlap') < steps.indexOf('merge-compose') && steps.indexOf('merge-overlap') < steps.indexOf('merge-ready'));
  for (const e of h.events) assert.ok(MERGE_STEP_NAMES.includes(e.step), `${e.step} is in MERGE_STEP_NAMES`);
  assert.ok(h.calls.some(isMergeCall));
});

test('#5232 AC9.5, AC9.9, AC9.11: a malformed in-flight file holds', async () => {
  for (const content of ['not json', '{"number":12}', '[0]', '["12"]', '[{ "number": -1 }]', '[1.5]', '[null]']) {
    const h = mergeHarness({ script: [[isFile(IN_FLIGHT), content]] });
    await assertHeld(h, holdCtx(), 'in-flight-unreadable');
    assert.ok(!h.calls.some((c) => c.kind === 'ghBatch'), `${content}: no PR read after an unusable list`);
  }
});

test('#5232 AC9.5, AC9.11: an unreadable in-flight file holds', async () => {
  const h = mergeHarness({ script: [[isFile(IN_FLIGHT), Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' })]] });
  await assertHeld(h, holdCtx(), 'in-flight-unreadable');
});

test('#5232 AC9.5, AC9.10, AC9.11: a failed read of the own PR or of a listed PR holds', async () => {
  const own = mergeHarness({ script: holdScript({ own: new Error('gh: HTTP 502') }) });
  await assertHeld(own, holdCtx(), 'in-flight-read-failed');
  const listed = mergeHarness({ script: holdScript({ others: { 12: new Error('gh: HTTP 502') } }) });
  await assertHeld(listed, holdCtx(), 'in-flight-read-failed');
  for (const bad of ['not json', '[]', '{"state":"OPEN"}', '{"state":"OPEN","files":[{"path":3}]}']) {
    const h = mergeHarness({ script: holdScript({ others: { 12: bad } }) });
    await assertHeld(h, holdCtx(), 'in-flight-read-failed');
  }
});

test('#5232 AC9.6: with the flag absent no hold is applied', async () => {
  const h = mergeHarness();
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.ok(!h.calls.some((c) => c.kind === 'ghBatch' || c.args.includes('files') || c.args.includes('state,files')), 'no files read');
  assert.ok(!h.calls.some((c) => c.kind === 'readFile' && c.args[0] === IN_FLIGHT));
  assert.ok(!h.events.some((e) => e.step === 'merge-overlap'), 'no merge-overlap event at all');
  const empty = mergeHarness();
  assert.equal((await merge({ ...CTX, inFlightPrsFile: '' }, empty.deps)).outcome, 'merged', 'an empty path is no flag');
});

test('#5232 paths compare by plain equality: a shared basename is no overlap, a shared hub file is', async () => {
  const sameName = mergeHarness({ script: holdScript({ own: ['src/a.js'], others: { 12: { state: 'OPEN', files: ['lib/a.js', 'a.js'] } } }) });
  assert.equal((await merge(holdCtx(), sameName.deps)).outcome, 'merged');
  for (const hub of ['package.json', 'CHANGELOG.md', 'docs/index.md']) {
    const h = mergeHarness({ script: holdScript({ own: [hub, 'src/a.js'], others: { 12: { state: 'OPEN', files: [hub] } } }) });
    const { e } = await assertHeld(h, holdCtx(), 'drain-overlap');
    assert.ok(e.detail.includes(hub), `${hub}: ${e.detail}`);
  }
});

test('#5232 Review Focus 3: a listed PR no longer open is skipped', async () => {
  for (const state of ['MERGED', 'CLOSED']) {
    const h = mergeHarness({ script: holdScript({ others: { 12: { state, files: ['b.js'] } } }) });
    assert.equal((await merge(holdCtx(), h.deps)).outcome, 'merged', state);
  }
});

test('#5232 Review Focus 2, AC9.11: a 100-file list is treated as possibly truncated and holds', async () => {
  const hundred = Array.from({ length: 100 }, (_, i) => `f${i}.js`);
  const own = mergeHarness({ script: holdScript({ own: hundred, others: { 12: { state: 'OPEN', files: ['x.js'] } } }) });
  const { e } = await assertHeld(own, holdCtx(), 'in-flight-read-failed');
  assert.match(e.detail, /may be truncated/);
  const listed = mergeHarness({ script: holdScript({ others: { 12: { state: 'OPEN', files: hundred } } }) });
  await assertHeld(listed, holdCtx(), 'in-flight-read-failed');
  const ninetyNine = mergeHarness({ script: holdScript({ own: hundred.slice(1), others: { 12: { state: 'OPEN', files: ['x.js'] } } }) });
  assert.equal((await merge(holdCtx(), ninetyNine.deps)).outcome, 'merged', '99 entries are a complete list');
});

// The pairs file as the real producer writes it: queue-pull.js's own near-dup-pairs pass run over two
// groups, so the entries have the real `{ records, signals, sharedAnchors }` shape and no `strong` field.
const NEAR_DUP_BODY = '## Current State\n\nThe `WidgetScheduler.flush` path and `schedulerCache.evict` disagree on ordering.\n';
function realWriterPairs(groups) {
  const { PASSES, runPasses } = require(path.join(LIB, 'dispatch', 'queue-pull'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'near-dup-writer-'));
  roots.push(dir);
  const paths = { 'dispatch-groups.json': path.join(dir, 'groups.json'), 'dispatch-near-dup-pairs.json': path.join(dir, 'pairs.json') };
  fs.writeFileSync(paths['dispatch-groups.json'], JSON.stringify(groups));
  runPasses(PASSES.filter((p) => p.id === 'near-dup-pairs'), { deps: { stderr: () => {} }, paths, options: {} });
  return fs.readFileSync(paths['dispatch-near-dup-pairs.json'], 'utf8');
}
const rec = (number, title, body) => ({ number, title, body, labels: [], state: 'OPEN' });

test('#5232 near-dup: the real producer\'s file (strong pairs, no strong field) holds', async () => {
  const text = realWriterPairs([[rec(7, 'Fix the scheduler flush ordering', NEAR_DUP_BODY)], [rec(30, 'Tidy the release notes generator', NEAR_DUP_BODY)]]);
  const parsed = JSON.parse(text);
  assert.equal(parsed.length, 1, text);
  assert.deepEqual(Object.keys(parsed[0]), ['records', 'signals', 'sharedAnchors'], 'the real shape: no strong field');
  assert.deepEqual([...parsed[0].records].sort((a, b) => a - b), [7, 30]);
  const h = mergeHarness({ script: holdScript({ others: { 12: { state: 'OPEN', files: ['c.js'], closing: [30] } }, pairs: text }) });
  const { e } = await assertHeld(h, holdCtx({ nearDupPairsFile: PAIRS_FILE }), 'near-duplicate');
  assert.match(e.detail, /in-flight PR 12 \(near-duplicate of record 30\)/);
  // With no strong pair the producer writes [], and the same PR is no hold.
  const none = realWriterPairs([[rec(7, 'Alpha', 'unrelated')], [rec(30, 'Zeta', 'other things')]]);
  assert.equal(none, '[]');
  const clear = mergeHarness({ script: holdScript({ others: { 12: { state: 'OPEN', files: ['c.js'], closing: [30] } }, pairs: none }) });
  assert.equal((await merge(holdCtx({ nearDupPairsFile: PAIRS_FILE }), clear.deps)).outcome, 'merged');
});

test('#5232 near-dup: a still-open listed PR closing a strong partner holds', async () => {
  const pairs = [{ records: [7, 30], signals: ['body-anchor-overlap'], sharedAnchors: ['a', 'b'] }];
  const pr = (state) => ({ 12: { state, files: ['c.js'], closing: [30] } });
  const h = mergeHarness({ script: holdScript({ others: pr('OPEN'), pairs }) });
  const { e } = await assertHeld(h, holdCtx({ nearDupPairsFile: PAIRS_FILE }), 'near-duplicate');
  assert.match(e.detail, /in-flight PR 12 \(near-duplicate of record 30\)/);
  const view = h.calls.find(isBatchView(12));
  assert.equal(view.args[view.args.indexOf('--json') + 1], 'state,files,closingIssuesReferences');
  // The same PR shut: no hold.
  const closed = mergeHarness({ script: holdScript({ others: pr('CLOSED'), pairs }) });
  assert.equal((await merge(holdCtx({ nearDupPairsFile: PAIRS_FILE }), closed.deps)).outcome, 'merged');
  // The partner is the other way round in the pair.
  const flipped = mergeHarness({ script: holdScript({ others: pr('OPEN'), pairs: [{ records: [30, 7], signals: [], sharedAnchors: [] }] }) });
  await assertHeld(flipped, holdCtx({ nearDupPairsFile: PAIRS_FILE }), 'near-duplicate');
  // No pairs file: the same listed PR is no hold, and its read asks no closing references.
  const none = mergeHarness({ script: holdScript({ others: pr('OPEN') }) });
  assert.equal((await merge(holdCtx({ nearDupPairsFile: null }), none.deps)).outcome, 'merged');
  const noneView = none.calls.find(isBatchView(12));
  assert.equal(noneView.args[noneView.args.indexOf('--json') + 1], 'state,files');
  // A pair about other records is not this record's, and an empty file is no hold.
  for (const p of [[{ records: [8, 30] }], []]) {
    const other = mergeHarness({ script: holdScript({ others: pr('OPEN'), pairs: p }) });
    assert.equal((await merge(holdCtx({ nearDupPairsFile: PAIRS_FILE }), other.deps)).outcome, 'merged', JSON.stringify(p));
  }
});

test('#5232 near-dup: an unusable pairs file holds in-flight-unreadable before any PR read', async () => {
  for (const pairs of ['not json', '{"records":[7,30]}', '[{"records":[7]}]', '[{"signals":[]}]', '[null]', '[{"records":[7,"30"]}]', '[{"records":[8,30]},{"records":[7]}]']) {
    const h = mergeHarness({ script: holdScript({ pairs }) });
    await assertHeld(h, holdCtx({ nearDupPairsFile: PAIRS_FILE }), 'in-flight-unreadable');
    assert.ok(!h.calls.some((c) => c.kind === 'ghBatch'), `${pairs}: no PR read`);
  }
  const absent = mergeHarness({ script: [[isFile(PAIRS_FILE), new Error('ENOENT')], ...holdScript()] });
  await assertHeld(absent, holdCtx({ nearDupPairsFile: PAIRS_FILE }), 'in-flight-unreadable');
});

test('#5232 the own PR in the list is excluded', async () => {
  const h = mergeHarness({ script: holdScript({ list: [9, 12, { number: 12 }], others: { 12: { state: 'OPEN', files: ['c.js'] } } }) });
  assert.equal((await merge(holdCtx(), h.deps)).outcome, 'merged');
  const nine = h.calls.filter(isBatchView(9));
  assert.equal(nine.length, 1, 'the own PR is read once, as the own PR');
  assert.equal(nine[0].args[nine[0].args.indexOf('--json') + 1], 'files');
  assert.equal(h.calls.filter(isBatchView(12)).length, 1, 'a duplicate entry is read once');
  const only = mergeHarness({ script: [[isFile(IN_FLIGHT), '[9]']] });
  assert.equal((await merge(holdCtx(), only.deps)).outcome, 'merged');
  assert.ok(only.events.some((e) => e.step === 'merge-overlap' && e.status === 'ok' && /no in-flight PR besides this one/.test(e.detail)));
  assert.ok(!only.calls.some((c) => c.kind === 'ghBatch'));
});

test('#5232 the files reads use the batch bound', async () => {
  const h = mergeHarness({ script: holdScript({ others: { 12: { state: 'OPEN', files: ['c.js'], closing: [] } }, pairs: [] }) });
  assert.equal((await merge(holdCtx({ nearDupPairsFile: PAIRS_FILE }), h.deps)).outcome, 'merged');
  const reads = h.calls.filter((c) => c.args.includes('--json') && /files/.test(c.args[c.args.indexOf('--json') + 1]));
  assert.equal(reads.length, 2, 'the own PR and the one listed PR');
  for (const c of reads) {
    assert.equal(c.kind, 'ghBatch', describeArgs(c.args));
    assert.equal(c.args[c.args.indexOf('--repo') + 1], CTX.repo);
  }
});

test('#5232 a hold detail is inert: a shared path with markup is reduced', async () => {
  const h = mergeHarness({ script: holdScript({ own: ['@evil/<b>x</b>.js'], others: { 12: { state: 'OPEN', files: ['@evil/<b>x</b>.js'] } } }) });
  const { e } = await assertHeld(h, holdCtx(), 'drain-overlap');
  assert.doesNotMatch(e.detail, /<b>|<\/b>|@/);
});

// #5232 final review, Minor 5: a drain-overlap or near-duplicate hold also writes the prose hold's
// decisions.md line (`drain-pr-overlap.md` Step 6), which the Review Console's resolver parses
// (`console/resolve.js`'s drainOverlapHoldPrs). The line goes through the real log-decision.js, run
// in-process against a real run directory, and is read back by the real parser.
const { drainOverlapHoldPrs } = require(path.join(LIB, 'console', 'resolve'));
const logDecisionCli = require(path.join(LIB, '..', 'log-decision.js'));
const isHoldLog = (c) => isNode('log-decision.js')(c) && c.args.includes('Auto-merge gate');
function realLogHarness(over) {
  const own = fixture();
  const real = [isNode('log-decision.js'), (c) => {
    const out = [];
    const err = [];
    const code = logDecisionCli.run(c.args.slice(1), { cwd: () => own.main, mainRoot: own.main, now: () => MAIN_NOW.getTime(), stdout: (s) => out.push(s), stderr: (s) => err.push(s) });
    return { code, stdout: out.join(''), stderr: err.join('') };
  }];
  const h = mergeHarness({ ...over, fx: own, script: [...(over.script || []), real], deps: { writeFile: (p, s) => fs.writeFileSync(p, s) } });
  return { h, own, ctx: { ...own.ctx, inFlightPrsFile: IN_FLIGHT, ...(over.ctx || {}) } };
}

test('#5232 a drain-overlap hold writes the decisions.md line drainOverlapHoldPrs parses', async () => {
  const { h, own, ctx } = realLogHarness({ script: holdScript() });
  assert.equal((await merge(ctx, h.deps)).reason, 'drain-overlap');
  const text = fs.readFileSync(own.decisions, 'utf8');
  assert.deepEqual(drainOverlapHoldPrs(text), [12], text);
  assert.match(text, /^- AUTO \d{2}:\d{2}:\d{2} — Auto-merge gate: group \[#7\] held — overlaps drain PR #12 on b\.js; merge order is a human call\. Reversibility: n\/a\.$/m);
  assert.equal(h.calls.filter(isHoldLog).length, 1);
});

test('#5232 a near-duplicate hold writes the decisions.md line drainOverlapHoldPrs parses', async () => {
  const pairs = [{ records: [7, 30], signals: ['body-anchor-overlap'], sharedAnchors: ['a', 'b'] }];
  const { h, own, ctx } = realLogHarness({ script: holdScript({ others: { 12: { state: 'OPEN', files: ['c.js'], closing: [30] } }, pairs }), ctx: { nearDupPairsFile: PAIRS_FILE } });
  assert.equal((await merge(ctx, h.deps)).reason, 'near-duplicate');
  const text = fs.readFileSync(own.decisions, 'utf8');
  assert.deepEqual(drainOverlapHoldPrs(text), [12], text);
  assert.match(text, /^- AUTO \d{2}:\d{2}:\d{2} — Auto-merge gate: group \[#7\] held — overlaps drain PR #12 \(near-duplicate of #30\); merge order is a human call\. Reversibility: n\/a\.$/m);
});

test('#5232 a fail-closed hold names no PR, so it writes no hold line; a disjoint list writes none either', async () => {
  for (const script of [[[isFile(IN_FLIGHT), 'not json']], holdScript({ others: { 12: new Error('gh: HTTP 502') } })]) {
    const { h, own, ctx } = realLogHarness({ script });
    assert.equal((await merge(ctx, h.deps)).outcome, 'pending-review');
    assert.equal(h.calls.filter(isHoldLog).length, 0);
    assert.deepEqual(drainOverlapHoldPrs(fs.readFileSync(own.decisions, 'utf8')), []);
  }
  const disjoint = mergeHarness({ script: holdScript({ others: { 12: { state: 'OPEN', files: ['c.js'] } } }) });
  assert.equal((await merge(holdCtx(), disjoint.deps)).outcome, 'merged');
  assert.equal(disjoint.calls.filter(isHoldLog).length, 0);
});

test('#5232 a hold line that cannot be written still holds, and the hold event names the failed log', async () => {
  const h = mergeHarness({ script: [[isHoldLog, { code: 3, stdout: '', stderr: 'unanchored\n' }], ...holdScript()] });
  const { e } = await assertHeld(h, holdCtx(), 'drain-overlap');
  assert.match(e.detail, /\(log:Auto-merge gate\)$/);
});

test('#5232 adopted: a --run merge keeps the worktree and local branch', async () => {
  const h = mergeHarness();
  const r = await merge({ ...CTX, adopted: true }, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.deepEqual(r.postMerge.failures, []);
  const gitSubs = h.calls.filter((c) => c.kind === 'git').map((c) => c.args[2]);
  for (const forbidden of ['worktree', 'branch', 'rev-parse']) assert.ok(!gitSubs.includes(forbidden), `no git ${forbidden}: ${gitSubs}`);
  assert.ok(h.calls.some((c) => isGh('api')(c) && c.args[1] === '-X' && c.args[2] === 'DELETE'), 'the remote branch is still deleted');
  assert.ok(h.calls.some((c) => isNode('hooks.js')(c) && c.args[1] === 'close-run'), 'the run is still closed');
  const tear = h.events.find((e) => e.step === 'merge-teardown');
  assert.equal(tear.status, 'ok');
  assert.match(tear.detail, /adopted worktree and local branch kept for the caller/);
  assert.ok(h.events.some((e) => e.step === 'merge-delete-branch' && e.status === 'ok'));
  assert.ok(h.events.some((e) => e.step === 'merge-close-run' && e.status === 'ok'));
  // Standalone is unchanged: the worktree and the branch go.
  const standalone = mergeHarness();
  await merge(CTX, standalone.deps);
  assert.ok(standalone.calls.some(isGit('worktree', 'remove')) && standalone.calls.some(isGit('branch')));
  const falsey = mergeHarness();
  await merge({ ...CTX, adopted: false }, falsey.deps);
  assert.ok(falsey.calls.some(isGit('worktree', 'remove')));
});

// docs/driver.md's "Event lines" list, MERGE_STEP_NAMES and the module's emit guard are three hand-kept
// places for one vocabulary: pin the docs pair (the guard is pinned by emit throwing on an unknown name).
const DRIVER_DOCS = path.join(__dirname, '..', '..', '..', 'docs', 'driver.md');
const docMergeSteps = (text) => [...new Set([...text.matchAll(/`(merge-[a-z-]+)`/g)].map((m) => m[1]))].sort();
function eventLinesSection(text) {
  const start = text.indexOf('## Event lines');
  assert.notEqual(start, -1, 'docs/driver.md has an "Event lines" section');
  const rest = text.slice(start + 3);
  const next = rest.search(/\n## /);
  return next === -1 ? rest : rest.slice(0, next);
}

test('#5232 docs/driver.md\'s merge sub-step list equals MERGE_STEP_NAMES', () => {
  const names = docMergeSteps(eventLinesSection(readText(DRIVER_DOCS)));
  assert.ok(names.length > 10, `sub-step names parsed: ${names.length}`);
  assert.deepEqual(names, [...MERGE_STEP_NAMES].sort());
  // go-red controls: a name only in the code, and one only in the docs, each fail the comparison.
  assert.throws(() => assert.deepEqual(names, [...MERGE_STEP_NAMES, 'merge-bogus'].sort()));
  assert.throws(() => assert.deepEqual([...names, 'merge-bogus'].sort(), [...MERGE_STEP_NAMES].sort()));
  assert.throws(() => assert.deepEqual(docMergeSteps(eventLinesSection(readText(DRIVER_DOCS)).replace('`merge-overlap`, ', '')), [...MERGE_STEP_NAMES].sort()));
});

// ---- #4615: the local acceptance park (pr-first-merge.md Step 2.9) ----

const parkedReply = (code) => ({ code, stdout: `${code === 0 ? 'parked' : code === 6 ? 'unknown' : 'not-parked'}\n`, stderr: '' });
const decideReply = (decisions, code = 0) => ({
  code, stdout: `${JSON.stringify({ park: decisions.some((d) => d.park === true), decisions })}\n`, stderr: '',
});
const LOCAL = { record: 7, consulted: true, park: true, target: 'local', reason: 'risk-flag' };
const PARK_STEPS = ['packet', 'deploy-status', 'archive', 'release', 'remove'].map((name, i) => ({ step: i + 1, name, ok: true, detail: '' }));
const parkReply = (code = 0, steps = PARK_STEPS) => ({
  code, stdout: `${JSON.stringify({ outcome: code === 0 ? 'parked' : 'park-failed', reason: 'awaiting-local-acceptance', steps })}\n`, stderr: '',
});
const parkCalls = (h, verb) => h.calls.filter(isAcceptPark(verb));
const flagOf = (c, name) => c.args[c.args.indexOf(name) + 1];
// No post-merge teardown ran: no worktree or branch git call, no post-merge-run.js, no reconcile.
function assertNoTeardown(h) {
  assert.ok(!h.calls.some((c) => c.kind === 'git' && ['worktree', 'branch'].includes(c.args[2])), 'no teardown git call');
  assert.ok(!h.calls.some(isNode('post-merge-run.js')) && !h.calls.some(isNode('hooks.js')), 'no post-merge sequence');
}

test('AC3b.1: the auto-merge path never merges a parked PR', async () => {
  for (const verification of [undefined, WAIT]) {
    const h = mergeHarness({ parked: parkedReply(0), verification });
    const r = await merge(CTX, h.deps);
    // Already parked by an earlier run: this run parks nothing, so it reports already-parked, never
    // awaiting-local-acceptance (which says this run's park archived the run and released the claim).
    assert.deepEqual([r.outcome, r.reason], ['pending-review', 'already-parked']);
    assert.equal(h.calls.filter(isMergeCall).length, 0, 'no pr merge call');
    assert.deepEqual(parkCalls(h, 'parked')[0].args.slice(1), ['parked', '--record', '7', '--run', CTX.runDir, '--repo', 'o/r']);
    assert.equal(parkCalls(h, 'decide').length + parkCalls(h, 'park').length, 0, 'a parked record is neither decided nor parked again');
    assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-accept-park', 'stop']);
    assertNoTeardown(h);
  }
});

test('AC3b.1: an unknown parked state also refuses', async () => {
  const h = mergeHarness({ parked: parkedReply(6) });
  const r = await merge(CTX, h.deps);
  assert.deepEqual([r.outcome, r.reason], ['pending-review', 'park-state-unknown']);
  assert.equal(h.calls.filter(isMergeCall).length, 0);
  assert.equal(parkCalls(h, 'decide').length + parkCalls(h, 'park').length, 0, 'an unknown state is neither decided nor parked');
  assert.match(r.detail, /unreadable/);
  assertNoTeardown(h);
});

test('a parked check that fails another way never merges (fail closed)', async () => {
  for (const reply of [parkedReply(2), parkedReply(3), { code: null, stdout: '', stderr: '' }, new Error('spawn failed')]) {
    const h = mergeHarness({ parked: reply });
    const r = await merge(CTX, h.deps);
    assert.deepEqual([r.outcome, r.reason], ['pending-review', 'supplier-failed'], String(reply.code));
    assert.equal(h.calls.filter(isMergeCall).length, 0);
    assert.equal(parkCalls(h, 'decide').length, 0);
  }
});

test('AC3.7: a local control-mode target parks instead of merging', async () => {
  const h = mergeHarness({ decide: decideReply([LOCAL]), park: parkReply() });
  const r = await merge(CTX, h.deps);
  assert.deepEqual([r.outcome, r.reason], ['pending-review', 'awaiting-local-acceptance']);
  assert.equal(h.calls.filter(isMergeCall).length, 0, 'no pr merge call');
  assert.deepEqual(parkCalls(h, 'decide')[0].args.slice(1), ['decide', '--run', CTX.runDir, '--record', '7', '--head', CTX.head, '--repo', 'o/r']);
  const [p] = parkCalls(h, 'park');
  assert.equal(flagOf(p, '--head'), CTX.head, 'the head the gate read');
  // The park's own bound: the sum of its steps' bounds (5 CLI calls, the archive's reconcile bound, two git calls).
  // The harness carries no gitTimeoutMs, so the budget uses git's 30 s default.
  assert.equal(p.timeout, 5 * 120000 + RECONCILE_TIMEOUT_MS + 2 * 30000);
  assert.equal(parkCalls(h, 'decide')[0].timeout, 120000 + 9 * 30000, 'decide: one CLI bound plus nine git calls at the 30 s default');
  assert.deepEqual(['--run', '--record', '--claimed', '--pr', '--repo'].map((f) => flagOf(p, f)), [CTX.runDir, '7', '7', '9', 'o/r']);
  // Step 2.9 sits after the gate (Step 2.5) and before Step 3's pre-merge label read.
  const at = (pred) => h.calls.findIndex(pred);
  assert.ok(at(isGateRead) < at(isAcceptPark('parked')) && at(isAcceptPark('parked')) < at(isAcceptPark('decide'))
    && at(isAcceptPark('decide')) < at(isAcceptPark('park')));
  assert.equal(h.calls.filter(isGh('issue', 'view')).length, 1, 'no pre-merge label read once parked');
  assert.equal(h.calls.slice(at(isAcceptPark('park')) + 1).filter(isNode('log-decision.js')).length, 0, 'no driver decision line after the park');
  assertNoTeardown(h);
  assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-accept-park', 'stop']);
});

test('the park call names the driver\'s worktree', async () => {
  const h = mergeHarness({ decide: decideReply([LOCAL]), park: parkReply() });
  await merge(CTX, h.deps);
  const [p] = parkCalls(h, 'park');
  assert.equal(flagOf(p, '--worktree'), CTX.worktree);
  assert.equal(flagOf(p, '--worktree-mode'), 'remove');
  // A --run adoption's worktree is dispatch's: the park leaves it to the caller, as teardown does.
  const adopted = mergeHarness({ decide: decideReply([LOCAL]), park: parkReply() });
  await merge({ ...CTX, adopted: true }, adopted.deps);
  assert.equal(flagOf(parkCalls(adopted, 'park')[0], '--worktree-mode'), 'caller');
});

test('a failed park never merges', async () => {
  for (const code of [1, 2, 3, 4, null]) {
    const steps = [{ step: 1, name: 'packet', ok: false, detail: 'packet unreadable' }];
    const h = mergeHarness({ decide: decideReply([LOCAL]), park: { ...parkReply(1, steps), code, stderr: 'accept-park.js: refused\n' } });
    const r = await merge(CTX, h.deps);
    assert.deepEqual([r.outcome, r.reason], ['pending-review', 'park-failed'], String(code));
    assert.equal(h.calls.filter(isMergeCall).length, 0, String(code));
    assertNoTeardown(h);
  }
  const threw = mergeHarness({ decide: decideReply([LOCAL]), park: new Error('spawn failed') });
  const r = await merge(CTX, threw.deps);
  assert.deepEqual([r.outcome, r.reason], ['pending-review', 'park-failed']);
  assert.equal(threw.calls.filter(isMergeCall).length, 0);
  assert.match(r.detail, /steps 3-5 may have run .*re-check with accept-park\.js parked --record 7/);
  // A park that exited with a code reported its steps: no "may have run" hedge.
  const exited = mergeHarness({ decide: decideReply([LOCAL]), park: parkReply(1, [{ step: 1, name: 'packet', ok: false, detail: 'x' }]) });
  assert.doesNotMatch((await merge(CTX, exited.deps)).detail, /may have run/);
});

test('a park whose later steps failed still parks and names each failed step', async () => {
  const steps = PARK_STEPS.map((s) => (s.name === 'archive' ? { ...s, ok: false, detail: 'console unresolved' }
    : s.name === 'release' ? { ...s, ok: false, detail: 'claim release failed' } : s));
  const h = mergeHarness({ decide: decideReply([LOCAL]), park: parkReply(0, steps) });
  const r = await merge(CTX, h.deps);
  assert.deepEqual([r.outcome, r.reason], ['pending-review', 'awaiting-local-acceptance']);
  assert.match(r.detail, /archive: console unresolved/);
  assert.match(r.detail, /release: claim release failed/);
  assert.match(lastEvent(h).detail, /archive: console unresolved/);
});

test('a park that archived the run follows the run directory into the archive', async () => {
  const f = fixture();
  const archive = path.join(f.main, '.claude-tweaks', 'pipelines', 'archive', path.basename(f.runDir));
  const h = mergeHarness({
    fx: f, decide: decideReply([LOCAL]),
    park: () => { fs.mkdirSync(path.dirname(archive), { recursive: true }); fs.renameSync(f.runDir, archive); return parkReply(); },
  });
  const order = [];
  h.deps.rebindEvents = (dir) => { h.events.push({ step: 'REBIND', dir }); order.push(dir); };
  const r = await merge(f.ctx, h.deps);
  assert.deepEqual([r.outcome, r.reason, r.runDir, r.eventsStdoutOnly], ['pending-review', 'awaiting-local-acceptance', archive, false]);
  assert.deepEqual(order, [archive]);
  assert.equal(h.events[h.events.length - 2].step, 'REBIND', 'the stop event lands in the archive');
  assert.ok(!fs.existsSync(f.runDir), 'nothing recreated the moved run directory');
});

test('decide failing closed never merges', async () => {
  for (const reply of [decideReply([{ ...LOCAL, reason: 'invalid-input' }], 1), { code: 0, stdout: 'nope\n', stderr: '' },
    { code: 0, stdout: '{"park":true,"decisions":[]}\n', stderr: '' }, new Error('spawn failed'),
    // Another record's decision, an empty no-park and two decisions for one --record are all unusable.
    decideReply([{ ...LOCAL, record: 8 }]), decideReply([{ ...LOCAL, record: 8, park: false }]), decideReply([]),
    decideReply([{ ...LOCAL, park: false }, { ...LOCAL, park: false }]),
    // A top-level no-park over the record's own park (would fail open), and a non-boolean park.
    { code: 0, stdout: `${JSON.stringify({ park: false, decisions: [LOCAL] })}\n`, stderr: '' },
    { code: 0, stdout: `${JSON.stringify({ park: 'yes', decisions: [{ ...LOCAL, park: 'yes' }] })}\n`, stderr: '' }]) {
    const h = mergeHarness({ decide: reply });
    const r = await merge(CTX, h.deps);
    assert.deepEqual([r.outcome, r.reason], ['pending-review', 'supplier-failed'], String(reply.stdout || reply.message));
    assert.equal(parkCalls(h, 'decide').length, 1);
    assert.equal(h.calls.filter(isMergeCall).length, 0);
    assert.equal(parkCalls(h, 'park').length, 0);
  }
});

test('AC6.2: a dev resolution merges exactly as today', async () => {
  const h = mergeHarness({ decide: decideReply([{ record: 7, consulted: true, park: false, target: 'dev', reason: 'policy' }]) });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'merged', reason: null, mergeCommit: MERGE_SHA, postMerge: POST_MERGE_STUB });
  assert.equal(h.calls.filter(isMergeCall).length, 1);
  assert.equal(parkCalls(h, 'park').length, 0);
  const ok = h.events.find((e) => e.step === 'merge-accept-park' && e.status === 'ok');
  assert.match(ok.detail, /target resolved/);
  assert.doesNotMatch(ok.detail, /control mode off/);
});

test('AC2a.3: control mode off changes nothing', async () => {
  // decide's real control-off shape: consulted false, no target, no reason.
  const h = mergeHarness({ decide: decideReply([{ record: 7, consulted: false, park: false, target: null, reason: null }]) });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'merged', reason: null, mergeCommit: MERGE_SHA, postMerge: POST_MERGE_STUB });
  assert.equal(parkCalls(h, 'park').length, 0);
  const ok = h.events.find((e) => e.step === 'merge-accept-park' && e.status === 'ok');
  assert.match(ok.detail, /control mode off/);
  assert.doesNotMatch(ok.detail, /target resolved/);
});

test('the park budget follows the live git bound through deps.gitTimeoutMs', async () => {
  const BASE = 5 * 120000 + RECONCILE_TIMEOUT_MS;
  assert.equal(parkTimeoutMs({}), BASE + 2 * 30000, 'no gitTimeoutMs: git\'s 30 s default');
  assert.equal(parkTimeoutMs({ gitTimeoutMs: () => 120000 }), BASE + 2 * 120000);
  for (const bad of [() => 0, () => -1, () => 'x', () => NaN, () => { throw new Error('policy unreadable'); }]) {
    assert.equal(parkTimeoutMs({ gitTimeoutMs: bad }), BASE + 2 * 30000, String(bad));
  }
  const h = mergeHarness({ decide: decideReply([LOCAL]), park: parkReply(), deps: { gitTimeoutMs: () => 90000 } });
  await merge(CTX, h.deps);
  assert.equal(parkCalls(h, 'park')[0].timeout, BASE + 2 * 90000);
  // decide's budget follows the same bound: one CLI call plus nine git calls (#4619).
  assert.equal(decideTimeoutMs({}), 120000 + 9 * 30000);
  assert.equal(decideTimeoutMs({ gitTimeoutMs: () => 90000 }), 120000 + 9 * 90000);
  assert.equal(decideTimeoutMs({ gitTimeoutMs: () => 0 }), 120000 + 9 * 30000);
  assert.equal(parkCalls(h, 'decide')[0].timeout, 120000 + 9 * 90000);
  // realDeps carries the live bound (shared-primitives' GIT_TIMEOUT_MS getter), not a constant: a
  // child process with the env override set reads a non-default value through it.
  const { spawnSync } = require('node:child_process');
  const child = spawnSync(process.execPath,
    ['-e', 'process.stdout.write(String(require(process.argv[1]).realDeps.gitTimeoutMs()))', path.join(LIB, 'driver', 'run.js')],
    { encoding: 'utf8', windowsHide: true, timeout: 30000, env: { ...process.env, CLAUDE_TWEAKS_GIT_TIMEOUT_MS: '45000' } });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, '45000');
});

test('the park check runs once when an --auto refusal degrades to the wait row', async () => {
  const h = mergeHarness({ prMerge: seq(ghErr(SIG.notAllowed), '') });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.equal(h.calls.filter(isMergeCall).length, 2);
  assert.equal(parkCalls(h, 'parked').length, 1);
  assert.equal(parkCalls(h, 'decide').length, 1);
});

test('AC1.1, AC1.2: auto:merge without auto:build stops not-authorized at merge-entry with no label, comment, ready or merge call', async () => {
  const h = mergeHarness({ labels: [{ name: 'auto:merge' }] });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'not-authorized', mergeCommit: null, postMerge: null });
  assert.equal(r.detail, 'record lacks auto:build');
  assertNoReadyNoMerge(h);
  assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-entry', 'stop']);
  assert.ok(!h.calls.some((c) => c.kind === 'gh' && ((c.args[0] === 'issue' && ['edit', 'comment'].includes(c.args[1])) || (c.args[0] === 'pr' && c.args[1] === 'comment'))), 'no label edit or comment');
});

test('AC2.1, AC2.2: auto:build removed before the pre-merge read stops not-authorized at merge-call with no merge call', async () => {
  const h = mergeHarness({ labels: seq(AUTO_MERGE, [{ name: 'auto:merge' }]) });
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'not-authorized', mergeCommit: null, postMerge: null });
  assert.equal(r.detail, 'record lacks auto:build at the pre-merge read');
  noMerge(h);
  assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-call', 'stop']);
});

// #6018: a record admitted widened (risk above low, a non-fast-lane ceremony) never merges on its own.
const widenedLabels = (...extra) => [{ name: 'auto:build' }, { name: 'auto:merge' }, ...extra.map((name) => ({ name }))];
async function assertWidenedStop(labels, ctx) {
  const h = mergeHarness({ labels });
  const r = await merge(ctx, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'widened-admission', mergeCommit: null, postMerge: null });
  assert.ok(!kindsOf(h).includes('judgments'), 'no judgment worker launches');
  assertNoReadyNoMerge(h);
  return { h, r };
}

test('AC6.1 (#6018): a widened record stops at pending-review, widened-admission, before the supplier', async () => {
  const { h, r } = await assertWidenedStop(widenedLabels('risk:low'), { ...CTX, widenedBy: ['risk'] });
  assert.match(r.detail, /risk/);
  assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-entry', 'stop']);
});

test('AC6.2 (#6018): widenedBy [] with unwidened live labels takes today\'s path', async () => {
  const h = mergeHarness({ labels: widenedLabels('bug') });
  const r = await merge({ ...CTX, widenedBy: [] }, h.deps);
  assert.equal(r.outcome, 'merged');
});

test('AC9.1 (#6018): risk:medium with widenedBy unset, a string, or [] stops at widened-admission and never calls the supplier', async () => {
  const unset = { ...CTX };
  delete unset.widenedBy;
  for (const ctx of [unset, { ...CTX, widenedBy: 'risk' }, { ...CTX, widenedBy: [] }]) {
    await assertWidenedStop(widenedLabels('risk:medium'), ctx);
  }
});

test('an unset or non-array widenedBy stops even with unwidened labels (#6018)', async () => {
  const unset = { ...CTX };
  delete unset.widenedBy;
  for (const ctx of [unset, { ...CTX, widenedBy: null }, { ...CTX, widenedBy: 'risk' }]) {
    const { r } = await assertWidenedStop(widenedLabels('bug'), ctx);
    assert.match(r.detail, /missing or unreadable/);
  }
});

test('Review Focus 1 (#6018): a ceremony:standard live label with widenedBy [] stops at widened-admission', async () => {
  const { r } = await assertWidenedStop(widenedLabels('ceremony:standard'), { ...CTX, widenedBy: [] });
  assert.match(r.detail, /ceremony/);
});

test('ceremony:standard plus ceremony:fast-lane, in either order, with widenedBy [] stops at widened-admission (#6018)', async () => {
  await assertWidenedStop(widenedLabels('ceremony:standard', 'ceremony:fast-lane'), { ...CTX, widenedBy: [] });
  await assertWidenedStop(widenedLabels('ceremony:fast-lane', 'ceremony:standard'), { ...CTX, widenedBy: [] });
});

test('a ceremony:fast-lane, risk:low record with widenedBy [] is not widened (#6018)', async () => {
  const h = mergeHarness({ labels: widenedLabels('ceremony:fast-lane', 'risk:low') });
  const r = await merge({ ...CTX, widenedBy: [] }, h.deps);
  assert.equal(r.outcome, 'merged');
});

test('AC11.1 (#6018, merge half): risk:low plus risk:medium, in either order, with widenedBy [] stops at widened-admission', async () => {
  await assertWidenedStop(widenedLabels('risk:low', 'risk:medium'), { ...CTX, widenedBy: [] });
  await assertWidenedStop(widenedLabels('risk:medium', 'risk:low'), { ...CTX, widenedBy: [] });
});

test('the widening union lists ctx.widenedBy first, then live-label widenings, without duplicates (#6018)', async () => {
  const { r } = await assertWidenedStop(widenedLabels('risk:high', 'ceremony:standard'), { ...CTX, widenedBy: ['risk'] });
  assert.equal(r.detail, 'admitted widened by risk; live labels widen by ceremony (not at admission)');
});

test('the widened detail words the admission list and the live-label recompute apart (#6018)', async () => {
  const live = await assertWidenedStop(widenedLabels('risk:medium'), { ...CTX, widenedBy: [] });
  assert.equal(live.r.detail, 'live labels widen by risk (not at admission)');
  const admitted = await assertWidenedStop(widenedLabels('risk:medium'), { ...CTX, widenedBy: ['risk'] });
  assert.equal(admitted.r.detail, 'admitted widened by risk');
});

test('a non-string widenedBy entry stops as unreadable, not as an empty detail (#6018)', async () => {
  for (const widenedBy of [[null], [1], ['risk', {}]]) {
    const { r } = await assertWidenedStop(widenedLabels('bug'), { ...CTX, widenedBy });
    assert.match(r.detail, /missing or unreadable/);
  }
});

test('a widening label added between entry and the pre-merge read stops at merge-call with no merge call (#6018)', async () => {
  for (const added of ['risk:medium', 'risk:high', 'ceremony:standard']) {
    const h = mergeHarness({ labels: seq(AUTO_MERGE, [...AUTO_MERGE, { name: added }]) });
    const r = await merge({ ...CTX, widenedBy: [] }, h.deps);
    assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'widened-admission', mergeCommit: null, postMerge: null }, added);
    assert.equal(h.calls.filter(isLabelRead).length, 2);
    noMerge(h);
    assert.deepEqual([lastEvent(h).step, lastEvent(h).status], ['merge-call', 'stop']);
    assert.equal(r.detail, `widened by ${added.startsWith('risk') ? 'risk' : 'ceremony'} at the pre-merge read`);
  }
});

test('the widened stop precedes summary-entry-missing and the integration-model read (#6018)', async () => {
  const { h } = await assertWidenedStop(widenedLabels('risk:medium'), { ...CTX, summaryLogged: false, widenedBy: ['risk'] });
  assert.ok(!kindsOf(h).includes('policyCore'), 'no policy read before the stop');
  await assertWidenedStop(widenedLabels('risk:medium'), { ...CTX, summaryLogged: false, widenedBy: [] });
});

// ---- #3468: the PR-event settle window at the gate and at every watch poll ----

const SETTLE_T0 = Date.parse('2026-11-26T12:00:00Z');
const settleIso = (offsetMs) => new Date(SETTLE_T0 + offsetMs).toISOString();
const pushOnlyRun = (offsetMs) => ({ ...GREEN_RUN, event: 'push', createdAt: settleIso(offsetMs) });
const OLD_PR = { createdAt: settleIso(-10 * 60 * 1000) };
const isCommitDateRead = (c) => isGh('api')(c) && String(c.args[1]).includes('/commits/') && c.args.includes('--jq');
// A watch harness whose clock is a real epoch, so ISO dates from the fixtures compare with it.
function settleHarness(over) {
  const h = watchHarness(over);
  const clk = { t: SETTLE_T0 };
  h.deps.now = () => { clk.t += 1; return clk.t; };
  h.deps.sleep = async (ms) => { h.sleeps.push(ms); clk.t += ms; };
  return h;
}

test('AC1.1: a push-only green rollup inside the settle window does not merge — it watches', async () => {
  const h = settleHarness({ prState: OLD_PR, runs: [pushOnlyRun(-10_000)] });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.equal(h.sleeps.length, 2, 'two polls inside the window, the third read past it');
  assert.equal(modeOf(h), 'immediate', 'merged by the wait row after the window, never armed');
  assert.equal(mergeCalls(h).length, 1);
});

test('AC2.1: a path-filtered PR merges once its push runs completed and the window passed', async () => {
  const h = settleHarness({ prState: OLD_PR, runs: [pushOnlyRun(-70_000)] });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.equal(h.sleeps.length, 0);
  assert.equal(modeOf(h), 'auto');
});

test('an empty head-run list reads the committer date; a failed read keeps the gate pending, never a stop', async () => {
  const dated = settleHarness({ prState: OLD_PR, runs: [], script: [[isCommitDateRead, `${settleIso(-70_000)}\n`]] });
  const merged = await merge(CTX, dated.deps);
  assert.equal(merged.outcome, 'merged');
  assert.deepEqual(dated.calls.find(isCommitDateRead).args, ['api', `repos/o/r/commits/${CTX.head}`, '--jq', '.commit.committer.date']);
  const failed = settleHarness({ prState: OLD_PR, runs: [], script: [[isCommitDateRead, new Error('api down')]] });
  const r = await merge(CTX, failed.deps);
  assert.equal(r.reason, 'checks-pending-timeout');
  noMerge(failed);
  const fresh = settleHarness({ prState: OLD_PR, runs: [], script: [[isCommitDateRead, `${settleIso(-1_000)}\n`]] });
  assert.equal((await merge(CTX, fresh.deps)).outcome, 'merged');
  assert.ok(fresh.sleeps.length >= 1, 'a commit pushed seconds ago watched before it merged');
  // A non-empty list never reads it.
  const ran = settleHarness({ prState: OLD_PR, runs: [GREEN_RUN] });
  await merge(CTX, ran.deps);
  assert.ok(!ran.calls.some(isCommitDateRead));
});

test('a pull read without created_at and push-only runs watches, never merges', async () => {
  const h = settleHarness({ runs: [pushOnlyRun(-70_000)] });
  const r = await merge(CTX, h.deps);
  assert.equal(r.reason, 'checks-pending-timeout');
  noMerge(h);
});

test('AC1.1: a settle-only pending read with mergeStateStatus BLOCKED watches, never arms auto-merge', async () => {
  const blocked = { ...OLD_PR, mergeStateStatus: 'BLOCKED' };
  const h = settleHarness({ prState: blocked, runs: [pushOnlyRun(-10_000)] });
  const r = await merge(CTX, h.deps);
  assert.equal(r.outcome, 'merged');
  assert.ok(h.sleeps.length >= 1, 'the gate watched');
  assert.ok(mergeCalls(h).every((c) => !c.args.includes('--auto')), 'no pr merge --auto while settling');
  // Past the window with a required check still pending, BLOCKED arms as before.
  const past = settleHarness({ prState: { ...blocked, statusCheckRollup: [PENDING_CHECK] }, runs: [pushOnlyRun(-70_000)] });
  await merge(CTX, past.deps);
  assert.equal(modeOf(past), 'auto');
  assert.equal(past.sleeps.length, 0);
});

// ---- #6658: the watch's gate reads are REST through the conditional cache ----

// Puts GitHub's conditional-request behavior in front of a harness's gh: the REST read answers as the
// harness scripts it, a 200 carries a weak ETag of its body, and a request whose If-None-Match names that
// ETag gets the 304 `gh api -i` produces (exit 1, the status line on the error's stdout). Records each
// gate read's path, the ETag it sent and the status it got.
function conditionalServer(h) {
  const reads = [];
  const underlying = h.deps.gh;
  h.deps.gh = (args) => {
    if (args[0] !== 'api' || !args.includes('-i')) return underlying(args);
    const apiPath = args.find((a) => /^repos\//.test(a));
    const at = args.indexOf('-H');
    const sent = at === -1 ? null : args[at + 1].replace(/^If-None-Match: /, '');
    const plain = args.filter((a, i) => a !== '-i' && a !== '-H' && !(at !== -1 && i === at + 1));
    const body = String(underlying(plain));
    const tag = crypto.createHash('sha1').update(body).digest('hex').slice(0, 12);
    if (sent === `W/"${tag}"`) {
      reads.push({ apiPath, sent, status: 304, args });
      throw Object.assign(new Error('gh: HTTP 304'), { status: 1, stdout: `HTTP/2.0 304 Not Modified\r\nEtag: "${tag}"\r\n\r\n` });
    }
    reads.push({ apiPath, sent, status: 200, args });
    return `HTTP/2.0 200 OK\r\nEtag: W/"${tag}"\r\n\r\n${body}`;
  };
  return reads;
}

function cacheTmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-ghcache-'));
  roots.push(dir);
  return dir;
}

test('#6658: a watch whose PR and checks do not change sends If-None-Match on every REST read of polls two and three and decides as before', async () => {
  const dir = cacheTmp();
  const h = watchHarness({
    verification: WAIT,
    prState: seq(PENDING, PENDING, PENDING, { statusCheckRollup: [FAILING_CHECK] }),
    deps: { ghCache: conditionalGetter({ repo: 'o/r', env: {}, dir, agent: false }) },
  });
  const reads = conditionalServer(h);
  const r = await merge(CTX, h.deps);
  assert.deepEqual(pick(r), { outcome: 'pending-review', reason: 'check-failed:unit', mergeCommit: null, postMerge: null });
  const byRead = [0, 1, 2, 3].map((i) => reads.slice(i * 4, i * 4 + 4));
  assert.ok(byRead.every((g) => g.length === 4), 'four REST reads per gate read: the pull, check runs, statuses, head runs');
  assert.ok(byRead[0].every((x) => x.sent === null && x.status === 200), 'the first read sends no ETag');
  for (const g of [byRead[1], byRead[2]]) {
    assert.ok(g.every((x) => typeof x.sent === 'string' && x.sent.startsWith('W/"') && x.status === 304), 'an unchanged poll is 304 on every read');
  }
  // The poll that changed re-reads the check runs in full and still serves the unchanged pull from the cache.
  assert.equal(byRead[3][0].status, 304, 'the pull did not change');
  assert.equal(byRead[3][1].status, 200, 'the changed check runs come back in full');
});

test('#6658: a host-qualified ctx.repo sends --hostname on every REST read, names owner/name in the path and keys the cache on that host', async () => {
  const dir = cacheTmp();
  const repo = 'ghe.example.com/acme/w';
  const h = watchHarness({
    verification: WAIT,
    prState: seq(PENDING, PENDING, { statusCheckRollup: [FAILING_CHECK] }),
    deps: { ghCache: undefined, env: { HARNESS: '1', CT_GH_CACHE_DIR: dir } },
  });
  const reads = conditionalServer(h);
  const r = await merge({ ...CTX, repo }, h.deps);
  assert.equal(r.reason, 'check-failed:unit');
  assert.ok(reads.length >= 8);
  for (const x of reads) {
    assert.deepEqual(x.args.slice(0, 3), ['api', '--hostname', 'ghe.example.com'], x.apiPath);
    assert.match(x.apiPath, /^repos\/acme\/w\//);
  }
  assert.ok(reads.some((x) => x.status === 304), 'the second poll is conditional');
  const { readEntry } = require(path.join(LIB, 'gh-cache', 'store'));
  const entry = readEntry(dir, 'conditional', 'ghe.example.com/acme/w::repos/acme/w/pulls/9');
  assert.ok(entry && /^W\//.test(entry.etag), 'the entry is keyed on the host-qualified repository');
  assert.equal(readEntry(dir, 'conditional', 'github.com/acme/w::repos/acme/w/pulls/9'), null, 'not on github.com');
});

// M2: a bare ctx.repo is keyed on the host its reads reach: the --hostname ghRest names, else GH_HOST.
test('M2: a bare ctx.repo keys the cache on github.com under a GHE cwd origin, and on GH_HOST when one is exported', async () => {
  const { readEntry } = require(path.join(LIB, 'gh-cache', 'store'));
  const keyed = async (env) => {
    const dir = cacheTmp();
    const h = watchHarness({
      verification: WAIT,
      prState: seq(PENDING, { statusCheckRollup: [FAILING_CHECK] }),
      deps: { ghCache: undefined, env: { HARNESS: '1', CT_GH_CACHE_DIR: dir, ...env }, ghHostDeps: { remoteUrl: () => 'https://acme.ghe.com/o/r.git' } },
    });
    conditionalServer(h);
    await merge(CTX, h.deps);
    return (host) => Boolean(readEntry(dir, 'conditional', `${host}/o/r::repos/o/r/pulls/9`));
  };
  const named = await keyed({});
  assert.ok(named('github.com') && !named('acme.ghe.com'), 'the --hostname github.com reads are keyed on github.com');
  const exported = await keyed({ GH_HOST: 'acme.ghe.com' });
  assert.ok(exported('acme.ghe.com') && !exported('github.com'), 'the GH_HOST reads are keyed on GH_HOST');
});

// #6727: the merge step's own reads go direct (agent false): a gate that would hold a poll must not hold
// the step that decides a merge. Run in a real cache dir with the machine's agent socket in env (a run
// under tools/run-tests.js switches both off, which would make "no asks" vacuous); the control is the
// default getter, which does ask that socket.
test('AC8.1 (merge half): the merge step\'s getter is built with agent false', { skip: (process.platform === 'win32' && !WIN32_SOCKET_REACH) || socketDirReason(), timeout: 20000 }, async (t) => {
  const agent = await startAgent({ dir: agentTempDir(), onAsk: () => ({ ack: true, answer: wireFixture().readAnswerHub }) });
  t.after(() => agent.close());
  const dir = cacheTmp();
  const env = { HARNESS: '1', CT_GH_CACHE_DIR: dir, ...agent.env };
  const control = conditionalGetter({ repo: 'o/r', env, dir });
  // The control read's own outcome is irrelevant (the fake run is not a `gh api -i` reply); the ask is the point.
  // The default client's 200 ms ack bound can pass on a loaded machine and the ask is then never delivered,
  // so the control reads again until the server has recorded one. An acknowledged ask is recorded before
  // getAsync resolves, so no settle wait follows a read.
  for (let i = 0; i < 10 && agent.asks.length < 1; i += 1) {
    await control.getAsync('repos/o/r/issues/1', () => '{"n":1}').catch(() => {});
  }
  assert.ok(agent.asks.length >= 1, 'control: the default getter in this env asks the agent');
  const before = agent.asks.length;
  const h = watchHarness({ verification: WAIT, prState: seq(PENDING, { statusCheckRollup: [FAILING_CHECK] }), deps: { ghCache: undefined, env } });
  const reads = conditionalServer(h);
  await merge(CTX, h.deps);
  assert.ok(reads.length >= 4, 'the step read through the cache path');
  // The merge reads ask through askSync, which blocks this process while the in-process fake agent cannot
  // answer, so a wrongly delivered ask is recorded only once the loop turns. A sentinel ask on the control
  // getter flushes them: the server takes connections in arrival order, so once the sentinel is recorded
  // every earlier ask is too, and the count must have grown by the sentinel alone.
  for (let i = 0; i < 10 && agent.asks.length === before; i += 1) {
    await control.getAsync('repos/o/r/issues/2', () => '{"n":2}').catch(() => {});
  }
  assert.equal(agent.asks.length, before + 1, 'the merge step asked the agent nothing: only the sentinel was asked');
});

// #6727 (Important 1): the merge step spawns bin/ready-run.js, whose own reads went through a default getter
// that asks the agent. The pair runs the ready-run CLI in-process with the argv merge.js really passes: the
// control drops --direct and does ask; merge's own argv asks nothing. The lib's getter reads process.env, so
// the cache dir and the agent socket are set there (and CT_GITHUB_GATE, which tools/run-tests.js sets to off,
// deleted, or "no asks" would be vacuous). Its get asks through askSync's spawnSync, which blocks this process,
// so the agent runs in a child process.
test('AC8.1 (merge half): the merge step\'s ready-run read passes --direct and asks the agent nothing; without it, it asks', { skip: (process.platform === 'win32' && !WIN32_SOCKET_REACH) || socketDirReason(), timeout: 30000 }, async (t) => {
  const agent = await startAgentProcess({ dir: agentTempDir(), verdict: { ack: true, answer: wireFixture().readAnswerHub } });
  t.after(() => agent.close());
  const dir = cacheTmp();
  const saved = { cache: process.env.CT_GH_CACHE_DIR, xdg: process.env.XDG_CONFIG_HOME, gate: process.env.CT_GITHUB_GATE };
  t.after(() => {
    for (const [k, v] of [['CT_GH_CACHE_DIR', saved.cache], ['XDG_CONFIG_HOME', saved.xdg], ['CT_GITHUB_GATE', saved.gate]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
  process.env.CT_GH_CACHE_DIR = dir;
  process.env.XDG_CONFIG_HOME = agent.env.XDG_CONFIG_HOME;
  delete process.env.CT_GITHUB_GATE;

  const h = mergeHarness();
  await merge(CTX, h.deps);
  const mergeArgv = h.calls.find(isNode('ready-run.js')).args.slice(1);
  const readyRun = require(path.join(LIB, '..', 'ready-run.js'));
  const timeline = JSON.stringify({ data: { repository: { pullRequest: { timelineItems: { nodes: [{ createdAt: '2026-11-11T00:45:28Z' }] } } } } });
  const readerDeps = {
    gh: (args) => { if (args[1] === 'graphql') return timeline; throw new Error('offline'); },
    git: () => { throw new Error('no local objects'); }, // the workflows then come from the contents API, a getter read
    repoTarget: () => ({ host: 'github.com', owner: 'o', repo: 'r' }),
    ghAvailable: () => true,
  };
  const runReadyRun = (argv) => {
    const out = [];
    const code = readyRun.run(argv, { cwd: () => dir, stdout: (x) => out.push(x), stderr: () => {}, readerDeps: () => readerDeps });
    assert.equal(code, 0);
    return JSON.parse(out.join(''));
  };
  const readyAsks = () => agent.asks.filter((a) => a.url.includes('/contents/')).length;
  const until = async (cond) => { for (let i = 0; i < 500 && !cond(); i += 1) await new Promise((r) => setTimeout(r, 10)); };
  // The agent's asks arrive over its stdout pipe: a sentinel ask, waited for by its own url, flushes every earlier one.
  const sentinel = conditionalGetter({ repo: 'o/r', env: { CT_GH_CACHE_DIR: dir, ...agent.env }, dir });
  let n = 0;
  const flush = async () => {
    n += 1;
    const url = `repos/o/r/issues/${9000 + n}`;
    for (let i = 0; i < 5 && !agent.asks.some((a) => a.url.endsWith(url)); i += 1) {
      await sentinel.getAsync(url, () => '{}').catch(() => {});
      await until(() => agent.asks.some((a) => a.url.endsWith(url)));
    }
    assert.ok(agent.asks.some((a) => a.url.endsWith(url)), 'the sentinel ask reached the agent');
  };

  assert.ok(mergeArgv.includes('--direct'), `merge.js passes --direct: ${JSON.stringify(mergeArgv)}`);
  const controlArgv = mergeArgv.filter((a) => a !== '--direct');
  for (let i = 0; i < 5 && readyAsks() === 0; i += 1) {
    runReadyRun(controlArgv);
    await flush();
  }
  assert.ok(readyAsks() >= 1, 'control: the ready-run read without --direct asks the agent');
  const before = readyAsks();
  const direct = runReadyRun(mergeArgv);
  await flush();
  assert.equal(readyAsks(), before, 'the merge step\'s ready-run read asked the agent nothing');
  assert.equal(direct.state, 'read-failed', 'the direct read went to gh, which is offline here');
  assert.match(direct.reason, /offline/);
});

test('#6658: a repo string the readers refuse is a state-read stop, not a call', async () => {
  const h = mergeHarness();
  const r = await merge({ ...CTX, repo: 'o/r;x' }, h.deps);
  assert.equal(r.reason, 'state-read-failed');
  assert.ok(!h.calls.some((c) => c.kind === 'gh' && c.args[0] === 'api'));
});

// A bare ctx.repo reaches the default host; `gh api` carries no --repo, so ghOptions would hand it the spawn
// cwd's origin host. merge.js names the host itself when that origin is not the default host.
async function bareRepoApiArgs(env, remoteUrl) {
  const h = watchHarness({ verification: WAIT, prState: seq(PENDING, { statusCheckRollup: [FAILING_CHECK] }), deps: { env, ghHostDeps: { remoteUrl } } });
  await merge(CTX, h.deps);
  return h.calls.filter((c) => restKind(c)).map((c) => c.args);
}

test('#6658: a bare ctx.repo whose spawn cwd origin is a GHE host and no GH_HOST sends --hostname github.com on every REST read', async () => {
  const argv = await bareRepoApiArgs({ HARNESS: '1' }, () => 'https://acme.ghe.com/o/r.git');
  assert.ok(argv.length >= 8);
  assert.ok(argv.every((a) => a[0] === 'api' && a[1] === '--hostname' && a[2] === 'github.com'), JSON.stringify(argv[0]));
});

test('#6658: a bare ctx.repo under an exported GH_HOST sends no --hostname', async () => {
  const argv = await bareRepoApiArgs({ HARNESS: '1', GH_HOST: 'acme.ghe.com' }, () => 'https://acme.ghe.com/o/r.git');
  assert.ok(argv.length >= 8);
  assert.ok(argv.every((a) => !a.includes('--hostname') && a[0] === 'api'), JSON.stringify(argv[0]));
});

test('#6658: a bare ctx.repo with the cwd on github.com and no GH_HOST sends the plain argv', async () => {
  const argv = await bareRepoApiArgs({ HARNESS: '1' }, () => 'git@github.com:o/r.git');
  assert.ok(argv.length >= 8);
  assert.ok(argv.every((a) => a.length === 2 && a[0] === 'api' && /^repos\/o\/r\//.test(a[1])), JSON.stringify(argv[0]));
});
