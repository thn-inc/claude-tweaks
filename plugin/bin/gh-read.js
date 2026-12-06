#!/usr/bin/env node
// bin/gh-read.js -- read an issue's or a pull request's fields over REST, through the machine's agent and the
// conditional cache (#6727), in `gh issue view --json` / `gh pr view --json`'s shape. A skill or hook that
// wants a few fields calls this instead of a GraphQL `gh issue view` / `gh pr view`.
//
//   node bin/gh-read.js issue|pr <n> (--json <fields> | --raw <field>) [--repo [HOST/]owner/name] [--fresh] [--help]
//
// --json prints one JSON object holding exactly the named fields. --raw prints one field as text: a string as it
// is, `labels` as one name per line, any other value as JSON. The served fields are SERVED_FIELDS, a closed set;
// any other field exits 2 with the command that serves it. An answer the hub gave prints one stderr line
// (`from the hub, checked {n} s ago`; for a pull request `for {sha7}, from the hub, checked {n} s ago`), or the
// undated `from the hub` / `for {sha7}, from the hub` when the answer's `checkedAt` is missing or unparseable.
// Exit 0 ok; 2 malformed call; 4 a refused read (the refusal text on stderr); 1 any other failed read, a missing
// `gh` included. A failed read never falls back to another way of reading.
'use strict';

const { execFileSync } = require('child_process');
const { ghAvailable, ghOptions, pinExplicitRepoHost } = require('./lib/repo-resolve');
const { GH_TIMEOUT_MS, LARGE_MAX_BUFFER_BYTES } = require('./lib/shared-primitives');
const { conditionalGetter, REFUSED_CODE } = require('./lib/gh-cache/conditional-get');
const { splitRepo, repoBase, readPullRest } = require('./lib/gh-cache/pr-state');
const { readIssueRest } = require('./lib/gh-cache/issue-state');

const SERVED_FIELDS = {
  issue: ['number', 'title', 'body', 'state', 'stateReason', 'labels', 'url', 'createdAt', 'closedAt', 'updatedAt'],
  pr: ['state', 'mergeStateStatus', 'mergeable', 'headRefOid', 'baseRefName', 'createdAt', 'isDraft'],
};

const USAGE = 'usage: gh-read.js issue|pr <n> (--json <field,field> | --raw <field>) [--repo [HOST/]owner/name] [--fresh] [--help]\n'
  + `  issue fields: ${SERVED_FIELDS.issue.join(', ')}\n`
  + `  pr fields: ${SERVED_FIELDS.pr.join(', ')}\n`
  + '  --json prints one JSON object of exactly the named fields; --raw prints one field as text (labels one name per line, other non-strings as JSON)\n'
  + '  a hub answer prints one stderr line saying so; --fresh asks for a read no older than now\n'
  + '  exit 0 ok; 2 malformed call or a field not served; 4 refused read; 1 any other failed read (gh absent included)\n';

const QUIET = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };

const realDeps = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  env: process.env,
  cwd: () => process.cwd(),
  ghAvailable: () => ghAvailable(),
  pinGhHost: (repoSpec, { env, cwd } = {}) => pinExplicitRepoHost(repoSpec, { env, cwd }),
  gh: (args) => execFileSync('gh', args, ghOptions(args, { ...QUIET, timeout: GH_TIMEOUT_MS, maxBuffer: LARGE_MAX_BUFFER_BYTES, windowsHide: true })),
  getter: null,
  now: () => Date.now(),
};

function parseArgs(argv) {
  const o = { kind: null, number: null, json: null, raw: null, repo: null, fresh: false, help: false };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--fresh') o.fresh = true;
    else if (a === '--json' || a === '--raw' || a === '--repo') {
      const v = argv[++i];
      if (typeof v !== 'string' || !v) return { error: `${a} needs a value` };
      if (a === '--json') o.json = v;
      else if (a === '--raw') o.raw = v;
      else o.repo = v;
    } else if (a.startsWith('-')) return { error: `unknown argument: ${a}` };
    else positional.push(a);
  }
  if (o.help) return o;
  if (positional.length !== 2) return { error: 'expected issue|pr and a number' };
  if (positional[0] !== 'issue' && positional[0] !== 'pr') return { error: `unknown kind: ${positional[0]} (issue or pr)` };
  if (!/^[1-9]\d*$/.test(positional[1])) return { error: `the number must be a positive integer, got: ${positional[1]}` };
  o.kind = positional[0];
  o.number = Number(positional[1]);
  if ((o.json === null) === (o.raw === null)) return { error: 'exactly one of --json <fields> or --raw <field> is required' };
  if (o.raw !== null && o.raw.includes(',')) return { error: '--raw takes one field' };
  o.fields = (o.json !== null ? o.json : o.raw).split(',');
  if (o.fields.some((f) => !f)) return { error: 'an empty field name' };
  if (o.repo !== null) {
    try { o.repoParts = splitRepo(o.repo); } catch (e) { return { error: e.message }; }
  }
  return o;
}

// The one line naming an unserved field and the command that serves it.
function remedy(kind, n, field) {
  if (kind === 'pr' && field === 'statusCheckRollup') return `field ${field} is not served by gh-read.js; use pr-checks.js --pr ${n}`;
  return `field ${field} is not served by gh-read.js; use gh ${kind} view ${n} --json ${field}`;
}

function rawText(field, value) {
  if (field === 'labels' && Array.isArray(value)) return value.map((l) => l.name).join('\n');
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function hubLine(kind, detailed, pull, now) {
  // No evidence of when the hub checked (a missing or unparseable time): say so without an age rather than claim a fresh check.
  const at = Date.parse(detailed.checkedAt);
  const age = Number.isFinite(at) ? `, checked ${Math.max(0, Math.round((now() - at) / 1000))} s ago` : '';
  const head = kind === 'pr' && pull && pull.head && typeof pull.head.sha === 'string' ? `for ${pull.head.sha.slice(0, 7)}, ` : '';
  return `${head}from the hub${age}\n`;
}

async function run(argv, overrides = {}) {
  const deps = { ...realDeps, ...overrides };
  const o = parseArgs(argv);
  if (o.error) { deps.stderr(`gh-read.js: ${o.error}\n${USAGE}`); return 2; }
  if (o.help) { deps.stdout(USAGE); return 0; }
  for (const f of o.fields) {
    if (!SERVED_FIELDS[o.kind].includes(f)) { deps.stderr(`gh-read.js: ${remedy(o.kind, o.number, f)}\n`); return 2; }
  }
  try {
    if (!deps.ghAvailable()) { deps.stderr('gh-read.js: gh is not available\n'); return 1; }
    // An explicit --repo names its own host (a bare owner/name means github.com): pin it for every gh call, as the house seam does.
    if (o.repoParts) deps.pinGhHost(o.repoParts, { env: deps.env, cwd: deps.cwd() });
    const runGh = (args) => deps.gh(args);
    const getter = deps.getter || conditionalGetter({ cwd: deps.cwd(), env: deps.env, ...(o.repo ? { repo: o.repo } : {}) });
    const apiPath = `${repoBase(o.repo)}/${o.kind === 'pr' ? 'pulls' : 'issues'}/${o.number}`;
    const detailed = await getter.getDetailed(apiPath, runGh, { fresh: o.fresh });
    // Replays the body getDetailed already returned through readPullRest/readIssueRest's getter seam, so the read
    // asks the agent once and is never fetched or counted twice.
    const adapter = { get: () => detailed.body };
    const args = { getter: adapter, run: runGh, repo: o.repo === null ? undefined : o.repo, fresh: o.fresh };
    const values = o.kind === 'pr' ? readPullRest({ ...args, pr: o.number }) : readIssueRest({ ...args, issue: o.number });
    if (detailed.from === 'hub') deps.stderr(hubLine(o.kind, detailed, o.kind === 'pr' ? JSON.parse(String(detailed.body)) : null, deps.now));
    if (o.json !== null) deps.stdout(`${JSON.stringify(Object.fromEntries(o.fields.map((f) => [f, values[f]])))}\n`);
    else deps.stdout(`${rawText(o.fields[0], values[o.fields[0]])}\n`);
    return 0;
  } catch (e) {
    if (e && e.code === REFUSED_CODE) { deps.stderr(`gh-read.js: ${e.message}\n`); return 4; }
    deps.stderr(`gh-read.js: read failed: ${[e && e.message, e && e.stderr].filter(Boolean).join(' ').trim() || String(e)}\n`);
    return 1;
  }
}

module.exports = { run, realDeps, parseArgs, SERVED_FIELDS };

if (require.main === module) {
  Promise.resolve(run(process.argv.slice(2), realDeps)).then((code) => { process.exitCode = code; });
}
