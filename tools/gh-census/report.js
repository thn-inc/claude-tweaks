#!/usr/bin/env node
'use strict';
// tools/gh-census/report.js — counts the `gh` calls tools/gh-census/gh-shim.sh recorded (#6658).
//
//   node tools/gh-census/report.js <calls.nul> [--from ISO] [--to ISO] [--session id[,id]] [--json]
//
// Reads the shim's NUL-framed log (record format: the shim's header comment) and prints a per-call-site table sorted by
// count, a totals line, and a per-session table. GraphQL "points" are counted as one per GraphQL request: the real cost
// of a query varies, so the figure is a floor for comparison between windows, not GitHub's own point count.
// Exit codes: 0 rendered, 2 malformed invocation. The tool only reads.
const fs = require('fs');
const path = require('path');

const MARK = 'GHC1';
const HEADER_FIELDS = 7; // time, pid, ppid, session, cwd, parent, argc

// Splits the log into records. A record is torn when the buffer ends inside it or the next record's GHC1 arrives before its
// argc arguments do; a torn record is counted and skipped, and parsing resumes at the next GHC1. A record appended in two
// write()s with another record between them shows as a token that ENDS with GHC1 (the first half's last field, then the
// intruder's marker); that token becomes a TEAR sentinel followed by the marker, so the open record is counted torn.
const TEAR = '\u0000tear';

function parseCensus(buffer) {
  const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer);
  const raw = text.split('\0');
  // The shim NUL-terminates every field, so a clean buffer ends with an empty last token; anything else is an unterminated
  // tail, dropped here.
  const tail = raw.pop();
  const tokens = raw.flatMap((t) => (t.length > MARK.length && t.endsWith(MARK) ? [TEAR, MARK] : [t]));
  const breaks = (t) => t === MARK || t === TEAR;
  let torn = 0;
  let ranOut = false; // the last record was cut by the end of the buffer: its tail is already counted
  const records = [];
  let i = 0;
  while (i < tokens.length) {
    if (tokens[i] !== MARK) { i += 1; continue; }
    const start = i + 1;
    const head = tokens.slice(start, start + HEADER_FIELDS);
    const cut = head.findIndex(breaks);
    if (head.length < HEADER_FIELDS || cut !== -1) {
      torn += 1;
      if (cut !== -1) i = start + cut;
      else { ranOut = true; i = tokens.length; }
      continue;
    }
    const [ts, pid, ppid, session, cwd, parent, argc] = head;
    if (!/^\d+$/.test(argc)) { torn += 1; i = start; continue; }
    const n = Number(argc);
    const argStart = start + HEADER_FIELDS;
    const argv = tokens.slice(argStart, argStart + n);
    const next = argv.findIndex(breaks);
    if (argv.length < n || next !== -1) {
      torn += 1;
      if (next !== -1) i = argStart + next;
      else { ranOut = true; i = tokens.length; }
      continue;
    }
    records.push({ ts, pid: Number(pid), ppid: Number(ppid), session, cwd, parent, argv });
    i = argStart + n;
  }
  // A tail that is only the start of a marker (or ends in one) belongs to no open record, so it is counted here.
  if (!ranOut && tail !== '' && (MARK.startsWith(tail) || tail.endsWith(MARK))) torn += 1;
  return { records, torn };
}

const NONE = new Set(['auth', 'config', 'version', '--version', 'help', '--help', 'completion', 'alias', 'extension', 'ssh-key', 'gpg-key', 'browse']);
// Groups that talk GraphQL (gh pr/issue/repo/project/status) versus REST (the rest).
const GRAPHQL_GROUPS = new Set(['pr', 'issue', 'project', 'status']);
const WRITE_VERBS = new Set([
  'edit', 'comment', 'create', 'close', 'reopen', 'merge', 'delete', 'ready', 'review', 'lock', 'unlock', 'pin', 'unpin',
  'transfer', 'develop', 'update-branch', 'rerun', 'cancel', 'enable', 'disable', 'set', 'remove', 'add', 'archive',
  'unarchive', 'rename', 'fork', 'sync', 'upload', 'clone-template', 'link', 'unlink', 'copy', 'mark-template', 'field-create',
  'field-delete', 'item-add', 'item-create', 'item-edit', 'item-delete', 'item-archive',
]);
const API_VALUE_FLAGS = new Set(['-H', '--header', '--jq', '-q', '-t', '--template', '--input', '--hostname', '--cache', '-p', '--preview']);

function classifyApi(argv) {
  let method = null;
  let hasFields = false;
  let endpoint = null;
  let mutation = false;
  let paginate = false;
  const field = (v) => {
    hasFields = true;
    if (/^query=\s*mutation\b/.test(v)) mutation = true;
  };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => { i += 1; return argv[i] === undefined ? '' : argv[i]; };
    if (a === '--paginate') paginate = true;
    else if (a === '-X' || a === '--method') method = next().toUpperCase();
    else if (a.startsWith('--method=')) method = a.slice(9).toUpperCase();
    else if (a.startsWith('-X')) method = a.slice(2).replace(/^=/, '').toUpperCase();
    else if (a === '-f' || a === '-F' || a === '--field' || a === '--raw-field') field(next());
    else if (a.startsWith('--field=')) field(a.slice(8));
    else if (a.startsWith('--raw-field=')) field(a.slice(12));
    else if (/^-[fF]./.test(a)) field(a.slice(2).replace(/^=/, ''));
    else if (a === '--input') { hasFields = true; next(); }
    else if (a.startsWith('--input=')) hasFields = true;
    else if (API_VALUE_FLAGS.has(a)) next();
    else if (!a.startsWith('-') && endpoint === null) endpoint = a;
  }
  if (endpoint === 'graphql') return { api: 'graphql', write: mutation, endpoint: 'graphql', paginate };
  const write = method ? method !== 'GET' && method !== 'HEAD' : hasFields;
  // The query string is dropped (a head_sha there would make every call its own site) and numeric segments become N.
  const normalized = (endpoint || '').replace(/\?.*$/, '').replace(/\/\d+(?=\/|$)/g, '/N');
  return { api: 'rest', write, endpoint: normalized, paginate };
}

// What one `gh` invocation costs the API: which family (REST/GraphQL, or neither), and whether it changes state.
function classifyCall(argv) {
  const [group, sub] = argv;
  if (!group || NONE.has(group)) return { api: 'none', write: false, endpoint: group || '' };
  if (group === 'api') return classifyApi(argv);
  const endpoint = sub && !sub.startsWith('-') ? `${group} ${sub}` : group;
  const write = Boolean(sub) && WRITE_VERBS.has(sub);
  let api = 'rest';
  if (GRAPHQL_GROUPS.has(group)) api = group === 'pr' && sub === 'diff' ? 'rest' : 'graphql';
  else if (group === 'repo') api = sub === 'view' || sub === 'list' ? 'graphql' : 'rest';
  return { api, write, endpoint };
}

// The tool that made the call, from the parent process's command line.
function callSite(parent) {
  const cmd = String(parent || '').trim();
  if (!cmd) return 'unknown';
  const tokens = cmd.split(/\s+/);
  const first = path.basename(tokens[0]);
  if (/^(zsh|bash|sh)$/.test(first) && tokens.includes('-c')) return 'agent-shell';
  const bin = /(?:^|[\s/])bin\/([^\s/]+\.js)(?=\s|$)/.exec(cmd);
  if (bin) return `bin/${bin[1]}`;
  if (first === 'node' && tokens.some((t) => t === '--test' || t.startsWith('--test-'))) return 'node-test';
  return first;
}

function summarize(records, { from, to, sessions } = {}) {
  const lo = from ? Date.parse(from) : -Infinity;
  const hi = to ? Date.parse(to) : Infinity;
  const want = sessions && sessions.length ? new Set(sessions) : null;
  const totals = { restRead: 0, restWrite: 0, graphqlRead: 0, graphqlWrite: 0, none: 0, paginated: 0 };
  const sites = new Map();
  const sess = new Map();
  let total = 0;
  for (const r of records) {
    const t = Date.parse(r.ts);
    if ((from || to) && Number.isNaN(t)) continue;
    if (t < lo || t > hi) continue;
    if (want && !want.has(r.session)) continue;
    const c = classifyCall(r.argv);
    total += 1;
    if (c.paginate) totals.paginated += 1;
    totals[c.api === 'none' ? 'none' : `${c.api}${c.write ? 'Write' : 'Read'}`] += 1;
    const site = callSite(r.parent);
    const sk = [site, c.endpoint, c.api, c.write].join('\0');
    const s = sites.get(sk) || { site, endpoint: c.endpoint, api: c.api, write: c.write, count: 0 };
    s.count += 1;
    sites.set(sk, s);
    const e = sess.get(r.session) || { session: r.session, cwd: r.cwd, first: r.ts, last: r.ts, rest: 0, graphql: 0, writes: 0 };
    if (c.api === 'rest') e.rest += 1;
    if (c.api === 'graphql') e.graphql += 1;
    if (c.write) e.writes += 1;
    if (t < Date.parse(e.first)) e.first = r.ts;
    if (t > Date.parse(e.last)) e.last = r.ts;
    sess.set(r.session, e);
  }
  const bySite = [...sites.values()].sort((a, b) => b.count - a.count || a.site.localeCompare(b.site) || a.endpoint.localeCompare(b.endpoint));
  const bySession = [...sess.values()].sort((a, b) => b.rest + b.graphql - (a.rest + a.graphql));
  return { total, bySite, bySession, totals };
}

// Figures are gh invocations, not HTTP requests: a --paginate call is several requests, so those are counted apart.
function totalsLine(t) {
  return `REST reads ${t.restRead}, REST writes ${t.restWrite}, GraphQL reads ${t.graphqlRead}, GraphQL writes ${t.graphqlWrite} (GraphQL total ≈ ${t.graphqlRead + t.graphqlWrite} points), other ${t.none}; ${t.paginated} paginated`;
}

function render(s, torn) {
  const out = [];
  out.push(`gh calls: ${s.total} (${torn} torn record${torn === 1 ? '' : 's'} skipped)`);
  out.push('', 'Per call site (count, api, kind, site, endpoint):');
  for (const r of s.bySite) out.push(`${String(r.count).padStart(6)}  ${r.api.padEnd(7)} ${r.write ? 'write' : 'read '}  ${r.site}  ${r.endpoint}`);
  out.push('', totalsLine(s.totals), 'Counts are gh calls, not HTTP requests (a paginated call is several). GraphQL points are one per GraphQL call, not GitHub\'s own cost.');
  out.push('', 'Per session (rest, graphql, writes, first, last, session, cwd):');
  for (const r of s.bySession) out.push(`${String(r.rest).padStart(6)} ${String(r.graphql).padStart(6)} ${String(r.writes).padStart(6)}  ${r.first}  ${r.last}  ${r.session || '(none)'}  ${r.cwd}`);
  return out.join('\n');
}

function parseArgs(argv) {
  let sawSession = false;
  const opts = { file: null, from: null, to: null, sessions: [], json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--from' || a === '--to' || a === '--session') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) return { error: `${a} needs a value` };
      i += 1;
      if (a === '--session') sawSession = true;
      if (a === '--session') opts.sessions.push(...v.split(',').filter(Boolean));
      else {
        if (Number.isNaN(Date.parse(v))) return { error: `${a} is not a date: ${v}` };
        opts[a.slice(2)] = v;
      }
    } else if (a.startsWith('--')) return { error: `unknown flag ${a}` };
    else if (opts.file === null) opts.file = a;
    else return { error: `unexpected argument ${a}` };
  }
  if (opts.file === null) return { error: 'a calls.nul path is required' };
  if (sawSession && opts.sessions.length === 0) return { error: '--session needs at least one id' };
  return { opts };
}

async function run(argv, deps = {}) {
  const log = deps.log || ((l) => process.stdout.write(`${l}\n`));
  const err = deps.err || ((l) => process.stderr.write(`${l}\n`));
  const readFile = deps.readFile || ((p) => fs.readFileSync(p));
  const parsed = parseArgs(argv);
  if (parsed.error) {
    err(`gh-census report: ${parsed.error}`);
    err('usage: node tools/gh-census/report.js <calls.nul> [--from ISO] [--to ISO] [--session id[,id]] [--json]');
    return 2;
  }
  const { opts } = parsed;
  let buf;
  try {
    buf = readFile(opts.file);
  } catch (e) {
    err(`gh-census report: cannot read ${opts.file}: ${e.message}`);
    return 2;
  }
  const { records, torn } = parseCensus(buf);
  const s = summarize(records, opts);
  log(opts.json ? JSON.stringify({ ...s, torn }, null, 2) : render(s, torn));
  return 0;
}

module.exports = { parseCensus, classifyCall, callSite, summarize, run, parseArgs };

if (require.main === module) {
  run(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
