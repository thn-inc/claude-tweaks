'use strict';
// A shared world for run-item.test.js and engine-cli.test.js (#6384, Task 9): real git against a local bare repository
// standing in for the remote, an in-memory GitHub behind the engine's own `createGithub` (claims, labels, files, issues),
// a fake worker that really writes a tally with `createTally`, a fake test runner, injectable clock, pids and processes.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const claimModule = require(path.join(LIB, 'engine', 'claim'));
const { createTally } = require(path.join(LIB, 'engine', 'tally'));
const { run } = require(path.join(LIB, 'engine-exec', 'exec'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const { LABELS, TIERS } = require(path.join(LIB, 'issues', 'record-vocabulary'));

const SLUG = 'acme/widgets';
const HOST = 'github.test';
const MACHINE = 'machine-a';
const MACHINE_ID = '11111111-2222-4333-8444-555555555555';
const TOKEN = 'tok_WORLD_SECRET_0123456789';
const START = Date.parse('2026-11-30T10:00:00.000Z');
const SKILL_DOC = 'docs/workers/skill-text.md';
const PROJECT_CARD = readText(path.join(ENGINE, 'examples', 'project-card.yml'));
const ok = (stdout = '') => ({ code: 0, signal: null, stdout, stderr: '', error: null });
const bad = (stderr, code = 1) => ({ code, signal: null, stdout: '', stderr, error: `exited with ${code}` });

const hermetic = (home) => ({ PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });

const goodIssue = (extra = {}) => ({
  number: 7, title: 'Do a thing', body: 'A body.\n\n### Key Files\n\n- `src/a.js`\n', state: 'OPEN',
  labels: [LABELS.READY, `size:${TIERS[0]}`, LABELS.AUTO_BUILD], parent: null, subIssues: 0, blockedBy: { nodes: [], totalCount: 0 }, ...extra,
});

// A valid handoff card with the given status; `open` and `reading` are for a gap card.
function cardText(status = 'done', { open = 'nothing.', reading = null, tag = '' } = {}) {
  const lines = ['CARD 1', `Item: ${SLUG}#7 — Do a thing${tag}`, 'Did: a change.', 'Changed: src/a.js (1 line)', 'Decided: the smallest one.', 'For the next step: nothing.', `Open: ${open}`];
  if (reading) lines.push(`Reading: ${reading}`);
  lines.push(`STATUS: ${status}`);
  return `${lines.join('\n')}\n`;
}

const readLine = (id, file) => ({ type: 'assistant', parent_tool_use_id: null, message: { id, model: 'claude-sonnet-x', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', id: `t${id}`, name: 'Read', input: { file_path: file } }] } });
const readResult = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${id}`, content: 'text' }] } });
const RESULT = { type: 'result', subtype: 'success', is_error: false };

function world(t, opts = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-world-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const dir = path.join(root, 'engine');
  fs.mkdirSync(dir, { recursive: true });
  const sh = (cwd, ...args) => {
    const r = run('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.invalid', '-c', 'init.defaultBranch=trunk', '-c', 'commit.gpgsign=false', ...args], { cwd, env: hermetic(home) });
    assert.ok(r.code === 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const bare = path.join(root, 'remote.git');
  fs.mkdirSync(bare);
  sh(bare, 'init', '--bare');
  const seed = path.join(root, 'seed');
  fs.mkdirSync(path.join(seed, 'src'), { recursive: true });
  fs.mkdirSync(path.join(seed, 'plugin', 'skills'), { recursive: true });
  sh(seed, 'init');
  fs.writeFileSync(path.join(seed, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(seed, 'src', 'a.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(seed, 'plugin', 'skills', 'x.md'), 'skill\n');
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-m', 'seed');
  sh(seed, 'remote', 'add', 'origin', bare);
  sh(seed, 'push', 'origin', 'trunk');

  const w = {
    root, dir, home, bare, seed, sh, now: START, lines: [], calls: [], blobs: new Map(), labels: [], comments: [], launches: [], testRuns: [],
    issues: new Map([[7, goodIssue()]]), files: new Map([['.claude-tweaks/project-card.yml', { text: PROJECT_CARD, sha7: '3fa9c02' }], [SKILL_DOC, { text: 'SKILL TEXT RULES\n', sha7: 'aaaaaaa' }]]),
    reads: [], queue: [], testQueue: [], alivePids: new Set(), processes: [], kills: [], pid: 4242, bootId: 'boot-A', launchCount: 0, cloneCount: 0,
    commentIds: 1000, commentsDown: false, commentReadsDown: false, commentNoId: false, userDown: false, pulls: new Map(), pullPatches: [], pullsDown: false,
    // Merge (#6386, Task 9): pull requests (w.pulls), workflow runs (w.runs: {id, event, status, conclusion, headSha, workflow?}),
    // their jobs (w.jobs: run id -> [{id, name, status, conclusion}]) and logs (w.logs: job id -> text), the issue's events
    // (w.events_: GitHub's raw rows, of every issue in w.issues), a pull request's own events (w.prEvents: number -> rows; the
    // engine's own close adds one, as GitHub does), collaborator permissions (w.permissions: login -> permission), every write gh made
    // (w.writes: {method, path, fields}) and every git push with the pull requests open at that moment (w.pushes). A pull
    // request's `headAtMerge` is the head the merge call sees (a head that moves during the call); `w.mergeRefused` a 405.
    // `ghCap`: past this many fake gh calls the world throws and sets `overCap`, so an engine that loops (a step that never
    // moves, in a loop with no real await, which no test timeout can cut) ends the run instead of hanging the suite.
    pullIds: 50, runs: [], jobs: new Map(), logs: new Map(), events_: [], prEvents: new Map(), eventIds: 5000, permissions: {}, writes: [], pushes: [], mergeRefused: null,
    ghCalls: 0, ghCap: Infinity, overCap: false, ...opts,
  };
  let n = 0;
  const sha = () => String(++n).padStart(40, 'a');
  const URL = `https://${HOST}/${SLUG}.git`;
  const remoteSha = (branch) => {
    const r = run('git', ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { cwd: bare, env: hermetic(home) });
    return r.code === 0 ? r.stdout.trim() : null;
  };
  const headOf = (pr) => pr.headSha || (pr.head ? remoteSha(pr.head) : null) || 'b'.repeat(40);
  const lineList = (rows) => ok(rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const pullJson = (pr) => ({
    number: pr.number, state: pr.state, merged: pr.merged === true, merged_by: pr.mergedBy || null, merge_commit_sha: pr.mergeCommit || null,
    // GitHub reports no mergeability for a closed pull request
    head: { sha: headOf(pr), ref: pr.head || null }, base: { ref: 'trunk' }, mergeable: pr.state === 'closed' ? null : (pr.mergeable === undefined ? true : pr.mergeable),
    mergeable_state: pr.state === 'closed' ? 'unknown' : (pr.mergeableState || 'clean'), created_at: pr.createdAt || null, html_url: `https://${HOST}/${SLUG}/pull/${pr.number}`, draft: pr.draft === true,
  });
  // The pull request's files: its own `files` when a test set them, else the real diff of its branch against trunk.
  const filesOf = (pr) => {
    if (pr.files) return pr.files;
    const r = run('git', ['diff', '--name-only', `trunk...${headOf(pr)}`], { cwd: bare, env: hermetic(home) });
    return r.stdout.split('\n').filter(Boolean).map((f) => ({ filename: f, patch: `@@ ${f}`, sha: null }));
  };
  w.exec = (file, args, o = {}) => {
    w.calls.push({ file, args, env: o.env, cwd: o.cwd });
    if (file === '/usr/bin/security') return ok(`${TOKEN}\n`);
    if (file === 'git') {
      if (args.includes('clone')) w.cloneCount++;
      if (args.includes('push')) w.pushes.push({ args, open: [...w.pulls.values()].filter((pr) => pr.state === 'open').map((pr) => pr.number) });
      return run(file, ['-c', `url.${bare}.insteadOf=${URL}`, ...args], o);
    }
    if (file === 'gh') {
      if (++w.ghCalls > w.ghCap) { w.overCap = true; throw new Error(`more than ${w.ghCap} gh calls: the engine is looping`); }
      const a = args.slice(args[1] === '--hostname' ? 3 : 1);
      const fields = {};
      for (let i = 0; i < a.length; i++) if (a[i] === '-f' || a[i] === '-F') { const [k, ...v] = a[i + 1].split('='); fields[k] = v.join('='); i++; }
      const method = a.includes('--method') ? a[a.indexOf('--method') + 1] : 'GET';
      const p = a.find((x) => x.startsWith('repos/')) || a[0];
      if (method !== 'GET') w.writes.push({ method, path: p, fields });
      let m = /^repos\/([^/]+\/[^/]+)$/.exec(p);
      if (m) return ok('trunk\n');
      m = /^repos\/[^/]+\/[^/]+\/contents\/(claims\/issue-\d+\.json)(?:\?.*)?$/.exec(p);
      if (m) {
        const blob = w.blobs.get(m[1]);
        if (method === 'GET') return blob ? ok(JSON.stringify({ content: blob.content, sha: blob.sha })) : bad('gh: Not Found (HTTP 404)');
        const content = Buffer.from(fields.content, 'base64').toString('utf8');
        if (!('sha' in fields) && blob) return bad('HTTP 422 Validation failed: Target issue has already been taken');
        if ('sha' in fields && (!blob || fields.sha !== blob.sha)) return bad('HTTP 409 does not match');
        w.blobs.set(m[1], { content, sha: sha() });
        w.claimWrites = (w.claimWrites || 0) + 1;
        return ok('{}');
      }
      m = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/labels(?:\/(.+))?$/.exec(p);
      if (m) { w.labels.push({ method, number: Number(m[1]), label: m[2] ? decodeURIComponent(m[2]) : fields['labels[]'] }); return ok('[]'); }
      m = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/.exec(p);
      if (m && method === 'GET') {
        if (w.commentReadsDown) return bad('gh: Server Error (HTTP 502)');
        // the engine's own comments, and any a test put in w.comments with its own login and type; `updatedAt` set by a
        // test is an edit after the post
        const posted = '2026-12-17T09:00:00Z';
        const lines = w.comments.filter((c) => c.number === Number(m[1])).map((c) => JSON.stringify({
          id: c.id, user: { login: c.login, type: c.type || 'Bot' }, body: c.body, created_at: c.createdAt || posted, updated_at: c.updatedAt || c.createdAt || posted,
        }));
        return ok(lines.map((l) => `${l}\n`).join(''));
      }
      if (m) {
        if (w.commentsDown) return bad('gh: Server Error (HTTP 502)');
        const id = ++w.commentIds;
        w.comments.push({ number: Number(m[1]), body: fields.body, id, login: 'engine-bot' });
        return ok(w.commentNoId ? '{}' : JSON.stringify({ id }));
      }
      m = /^repos\/[^/]+\/[^/]+\/pulls\?(.*)$/.exec(p);
      if (m) {
        const head = new URLSearchParams(m[1]).get('head') || '';
        const branch = head.slice(head.indexOf(':') + 1);
        return ok(JSON.stringify([...w.pulls.values()].filter((pr) => pr.state === 'open' && pr.head === branch).map(pullJson)));
      }
      if (/^repos\/[^/]+\/[^/]+\/pulls$/.test(p) && method === 'POST') {
        const number = w.pullIds++;
        const pr = { number, state: 'open', head: fields.head, base: fields.base, title: fields.title, body: fields.body, draft: fields.draft === 'true', createdAt: new Date(w.now).toISOString() };
        w.pulls.set(number, pr);
        return ok(JSON.stringify(pullJson(pr)));
      }
      m = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/files$/.exec(p);
      if (m) { const pr = w.pulls.get(Number(m[1])); return pr ? lineList(filesOf(pr)) : bad('gh: Not Found (HTTP 404)'); }
      m = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/merge$/.exec(p);
      if (m && method === 'PUT') {
        const pr = w.pulls.get(Number(m[1]));
        if (!pr) return bad('gh: Not Found (HTTP 404)');
        if (w.mergeRefused) return bad(`gh: ${w.mergeRefused} (HTTP 405)`);
        if (fields.sha !== (pr.headAtMerge || headOf(pr))) return bad('gh: Head branch was modified. Review and try the merge again. (HTTP 409)');
        Object.assign(pr, { state: 'closed', merged: true, mergeCommit: sha(), mergeTitle: fields.commit_title, mergeMethod: fields.merge_method });
        return ok(JSON.stringify({ merged: true, sha: pr.mergeCommit, message: 'Pull Request successfully merged' }));
      }
      m = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(p);
      if (m) {
        const pr = w.pulls.get(Number(m[1]));
        if (!pr) return bad('gh: Not Found (HTTP 404)');
        if (method === 'PATCH') {
          w.pullPatches.push({ number: Number(m[1]), ...fields });
          if (w.pullsDown) return bad('gh: Server Error (HTTP 502)');
          if (fields.state === 'closed' && pr.state !== 'closed') {
            const rows = w.prEvents.get(Number(m[1])) || [];
            rows.push({ id: ++w.eventIds, event: 'closed', actor: { login: 'engine-bot', type: 'Bot' }, created_at: new Date(w.now).toISOString() });
            w.prEvents.set(Number(m[1]), rows);
          }
          pr.state = fields.state || pr.state;
          return ok('{}');
        }
        return ok(JSON.stringify({ ...pullJson(pr), number: Number(m[1]) }));
      }
      m = /^repos\/[^/]+\/[^/]+\/actions\/workflows\/([^/]+)\/runs\?(.*)$/.exec(p);
      if (m) {
        const want = new URLSearchParams(m[2]).get('head_sha');
        const workflow = decodeURIComponent(m[1]);
        const rows = w.runs.filter((r) => r.headSha === want && (!r.workflow || r.workflow === workflow));
        return ok(JSON.stringify({ workflow_runs: rows.map((r) => ({ id: r.id, event: r.event, status: r.status, conclusion: r.conclusion || null, head_sha: r.headSha, created_at: r.createdAt || null })) }));
      }
      m = /^repos\/[^/]+\/[^/]+\/actions\/runs\/(\d+)\/jobs$/.exec(p);
      if (m) return lineList(w.jobs.get(Number(m[1])) || []);
      m = /^repos\/[^/]+\/[^/]+\/actions\/jobs\/(\d+)\/logs$/.exec(p);
      if (m) return w.logs.has(Number(m[1])) ? ok(w.logs.get(Number(m[1]))) : bad('gh: Not Found (HTTP 404)');
      m = /^repos\/[^/]+\/[^/]+\/git\/ref\/heads\/(.+)$/.exec(p);
      if (m) { const s = remoteSha(decodeURIComponent(m[1])); return s ? ok(JSON.stringify({ object: { sha: s } })) : bad('gh: Not Found (HTTP 404)'); }
      m = /^repos\/[^/]+\/[^/]+\/git\/refs\/heads\/(.+)$/.exec(p);
      if (m && method === 'DELETE') {
        const branch = decodeURIComponent(m[1]);
        if (!remoteSha(branch)) return bad('gh: Reference does not exist (HTTP 422)');
        sh(bare, 'update-ref', '-d', `refs/heads/${branch}`);
        return ok('');
      }
      m = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/events$/.exec(p);
      if (m) return lineList(w.issues.has(Number(m[1])) ? w.events_ : (w.prEvents.get(Number(m[1])) || []));
      m = /^repos\/[^/]+\/[^/]+\/collaborators\/([^/]+)\/permission$/.exec(p);
      if (m) {
        const permission = w.permissions[decodeURIComponent(m[1])];
        return permission ? ok(JSON.stringify({ permission, role_name: permission })) : bad('gh: Not Found (HTTP 404)');
      }
      if (p === 'user') return w.userDown ? bad('gh: Server Error (HTTP 502)') : ok(JSON.stringify({ login: 'engine-bot' }));
      return bad(`fake gh: no route for ${a.join(' ')}`);
    }
    return bad(`unexpected process ${file}`);
  };
  // The engine's own GitHub module over w.exec. `mod` is the claim.js to build it from: a test that loads the engine's modules
  // again hands the fresh one over, so the GitHub object is not one of an earlier load.
  w.makeGithub = (mod = claimModule) => ({
    ...mod.createGithub({ exec: w.exec, env: { PATH: process.env.PATH, HOME: home }, platform: 'darwin', host: HOST }),
    issue: (slug, number) => {
      w.reads.push(`issue ${number}`);
      const i = w.issues.get(number);
      if (!i) throw new mod.GithubError(`issue ${slug}#${number}`, 'GitHub has no such issue', { status: 404 });
      return i;
    },
    fileAtMain: (slug, p) => {
      w.reads.push(`file ${p}`);
      const f = w.files.get(p);
      if (f && f.down) throw new mod.GithubError(`${p} at ${slug}`, 'HTTP 502', { failure: 'network-failure' });
      return f || null;
    },
    listBranches: (slug, prefix) => {
      const r = run('git', ['for-each-ref', '--format=%(refname:short)', `refs/heads/${prefix}`], { cwd: bare, env: hermetic(home) });
      return r.stdout.split('\n').filter(Boolean);
    },
  });
  w.github = w.makeGithub();

  w.tick = (ms) => { w.now += ms; };
  w.allowance = (extra = {}) => fs.writeFileSync(path.join(dir, 'allowance.json'), JSON.stringify({ v: 1, account: 'primary', weeklyLeft: 50, fiveHourLeft: 40, reserve: { weekly: 10, fiveHour: 10 }, readAt: new Date(w.now - 60000).toISOString(), ...extra }));
  if (opts.allowance !== false) w.allowance();

  // The fake worker: really writes a tally (createTally), records a process, edits the working copy, writes the stream.
  // `behavior`: { act({ workDir, opts }), card, reads: [paths], tokens, outcome, reason, pid, started, hang, survives, noResult }
  w.launch = async (o) => {
    const b = w.queue.shift() || {};
    w.launchCount++;
    w.launches.push({ opts: o, input: o.input, name: o.name });
    if (b.early) { b.onHang && b.onHang(); await new Promise(() => {}); } // killed before the launcher wrote anything
    fs.mkdirSync(o.outDir, { recursive: true });
    const tallyFile = path.join(o.outDir, `${o.name}.tally.jsonl`);
    const outputFile = path.join(o.outDir, `${o.name}.out.jsonl`);
    const tally = createTally(tallyFile, { model: o.model, effort: o.effort, account: o.account });
    const pid = b.pid || 91000 + w.launchCount;
    tally.recordProcess({ pid, started: b.started === undefined ? `started-${pid}` : b.started });
    if (b.alive !== false) { w.processes.push({ pid, ppid: 1, started: b.started === undefined ? `started-${pid}` : b.started }); }
    const tokens = b.tokens || 100;
    const usage = { input_tokens: tokens, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 1 };
    tally.observe({ type: 'assistant', parent_tool_use_id: null, message: { id: `msg-${o.name}-1`, model: 'claude-sonnet-x', usage, content: [] } });
    if (b.act) b.act({ workDir: o.workingCopy, opts: o, w });
    if (b.card !== undefined && b.card !== null) fs.writeFileSync(path.join(o.workingCopy, 'HANDOFF-CARD.txt'), b.card);
    const lines = [];
    let i = 0;
    for (const f of b.reads || []) { i++; lines.push(readLine(`${o.name}-r${i}`, path.join(o.workingCopy, f)), readResult(`${o.name}-r${i}`)); }
    if (b.hang) {
      fs.writeFileSync(outputFile, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
      b.onHang && b.onHang({ tallyFile, pid });
      await new Promise(() => {}); // the engine is killed here: nothing after this line runs
    }
    if (!b.noResult) lines.push(RESULT);
    fs.writeFileSync(outputFile, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
    const outcome = b.outcome || 'ended';
    const reason = b.reason === undefined ? null : b.reason;
    if (!b.survives) w.processes = w.processes.filter((p) => p.pid !== pid); // `survives`: the launcher could not see it exit
    const block = tally.close({ outcome, reason });
    w.launchDone = true;
    return { outcome, reason, detail: b.detail || null, block, tallyFile, outputFile };
  };
  w.testRunner = async (o) => {
    const b = w.testQueue.shift() || {};
    w.testRuns.push(o);
    if (b.act) b.act({ opts: o, w });
    if (b.hang) { b.onHang && b.onHang(); await new Promise(() => {}); }
    w.testDone = true;
    return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null, ...(b.result || {}) };
  };
  w.workerDeps = {
    listProcesses: () => w.processes.map((p) => ({ ...p })),
    kill: (pid, signal) => { w.kills.push([pid, signal]); w.processes = w.processes.filter((p) => p.pid !== pid); },
    timers: { setTimeout: (fn) => setImmediate(fn), clearTimeout: () => {} },
  };
  w.deps = (extra = {}) => ({
    exec: w.exec, print: (l) => w.lines.push(l), pid: w.pid, bootId: w.bootId, alive: (pid) => w.alivePids.has(pid), settingsDir: path.join(dir, 'settings'),
    launchWorker: w.launch, runTestCommand: w.testRunner, workerDeps: w.workerDeps, ...extra,
  });
  w.ctx = (extra = {}) => ({
    github: w.github, slug: SLUG, number: 7, dir, account: { name: 'primary', source: 'default' }, runId: '2026-11-30T100000-engine-7', now: () => new Date(w.now),
    mode: 'named', process: shapes.loadProcess(), machine: MACHINE, machineId: MACHINE_ID, ...extra,
  });
  w.itemDir = path.join(dir, 'items', 'widgets-7');
  w.workDir = path.join(w.itemDir, 'work');
  w.events = () => { try { return readText(path.join(dir, 'events.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  w.cp = () => JSON.parse(readText(path.join(w.itemDir, 'checkpoint.json')));
  w.remoteBranch = (b) => { try { return sh(bare, 'rev-parse', `refs/heads/${b}`); } catch { return null; } };
  return w;
}

// Drive runItem with the world's defaults.
function runWith(w, runItem, { ctx, deps, signal } = {}) {
  return runItem({ ctx: w.ctx(ctx), deps: w.deps(deps), signal });
}

// The deps `run` of plugin/bin/engine.js takes: the world's fakes, a git remote that is github.com's, every output line
// collected in `out`, a sleep that records instead of waiting (and throws after SLEEPS_MAX, so a run that waits for ever fails
// instead of hanging) and a signal seam the test fires through `state.handler`.
const SLEEPS_MAX = 20;
function cliDeps(w, extra = {}) {
  const out = [];
  const state = { slept: [], offCalled: false, handler: null };
  const deps = {
    stdout: (text) => out.push(text), cwd: () => w.root,
    env: { PATH: process.env.PATH, HOME: w.home, CLAUDE_TWEAKS_ENGINE_DIR: w.dir },
    exec: (file, args, o) => (file === 'git' && args[0] === 'remote' ? { code: 0, signal: null, stdout: 'https://github.com/acme/widgets.git\n', stderr: '', error: null } : w.exec(file, args, o)),
    createGithub: () => w.github, pid: w.pid, bootId: 'boot-A', alive: (pid) => w.alivePids.has(pid), now: () => new Date(w.now),
    sleep: async (ms) => { if (state.slept.push(ms) > SLEEPS_MAX) throw new Error(`the engine slept more than ${SLEEPS_MAX} times`); },
    onSignal: (handler) => { state.handler = handler; return () => { state.offCalled = true; }; },
    launchWorker: w.launch, runTestCommand: w.testRunner, workerDeps: w.workerDeps, machine: 'machine-a', ...extra,
  };
  return { deps, out, state };
}

module.exports = { world, runWith, cliDeps, cardText, goodIssue, SLUG, HOST, MACHINE, MACHINE_ID, START, SKILL_DOC, TOKEN };
