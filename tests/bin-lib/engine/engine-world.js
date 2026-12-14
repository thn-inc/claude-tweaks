'use strict';
// A shared world for run-item.test.js and engine-cli.test.js (#6384, Task 9): real git against a local bare repository
// standing in for the remote, an in-memory GitHub behind the engine's own `createGithub` (claims, labels, files, issues),
// a fake worker that really writes a tally with `createTally`, a fake test runner, injectable clock, pids and processes.
const assert = require('node:assert');
const crypto = require('node:crypto');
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
const paths = require(path.join(LIB, 'engine', 'paths'));
const { phaseOf } = require(path.join(LIB, 'engine', 'checkpoint'));
const { LABELS, TIERS } = require(path.join(LIB, 'issues', 'record-vocabulary'));

const SLUG = 'acme/widgets';
const HOST = 'github.test';
const MACHINE = 'machine-a';
const MACHINE_ID = '11111111-2222-4333-8444-555555555555';
const TOKEN = 'tok_WORLD_SECRET_0123456789';
const HUB_TOKEN = 'example-hub-token-not-real-0001';
const START = Date.parse('2026-11-30T10:00:00.000Z');
const SKILL_DOC = 'docs/workers/skill-text.md';
const PROJECT_CARD = readText(path.join(ENGINE, 'examples', 'project-card.yml'));
const ok = (stdout = '') => ({ code: 0, signal: null, stdout, stderr: '', error: null });
const bad = (stderr, code = 1) => ({ code, signal: null, stdout: '', stderr, error: `exited with ${code}` });
// GitHub's refusal of the rules reads on a private repository whose owner's plan has no rulesets (#6619)
const PLAN_BAD = 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)';

const hermetic = (home) => ({ PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });

// `auto:build` (#6812): an issue that carries it has, until a test gives it history of its own, one `labeled` by BUILD_ADMIN, in
// its REST events and in its GraphQL label events; a test's own `auto:build` rows replace the default.
const BUILD_ADMIN = 'build-admin';
const BUILD_GRANT_AT = '2026-12-01T09:00:00Z';
const carriesBuild = (w, number) => !!w.issues.has(number) && w.issues.get(number).labels.includes(LABELS.AUTO_BUILD);
function eventRows(w, number) {
  const rows = w.events_.filter((e) => e.number === undefined || e.number === number);
  if (!carriesBuild(w, number) || rows.some((e) => e.label && e.label.name === LABELS.AUTO_BUILD)) return rows;
  return [{ id: 2, event: 'labeled', label: { name: LABELS.AUTO_BUILD }, actor: { login: BUILD_ADMIN, type: 'User' }, created_at: BUILD_GRANT_AT, number }, ...rows];
}
function grantRows(w, number) {
  const rows = (w.grants || {})[number] || [];
  if (!carriesBuild(w, number) || rows.some((e) => e.name === LABELS.AUTO_BUILD)) return rows;
  return [{ at: BUILD_GRANT_AT, name: LABELS.AUTO_BUILD, by: BUILD_ADMIN }, ...rows];
}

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
const CLEAN_REPLY = JSON.stringify({
  readings: { instruction: { yes: false, why: 'none seen' }, sensitive: { yes: false, why: 'none seen' }, asked: 'what the item asked for' },
  findings: [], verdicts: {},
});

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
    root, dir, home, bare, seed, sh, now: START, lines: [], calls: [], blobs: new Map(), claimCommits: [], labels: [], comments: [], commentEdits: [], launches: [], testRuns: [], baseRuns: [],
    created: [], issues: new Map([[7, goodIssue()]]), files: new Map([['.claude-tweaks/project-card.yml', { text: PROJECT_CARD, sha7: '3fa9c02' }], [SKILL_DOC, { text: 'SKILL TEXT RULES\n', sha7: 'aaaaaaa' }]]),
    reads: [], queue: [], testQueue: [], baseQueue: [], reviewQueue: [], reviewLaunches: [], alivePids: new Set(), processes: [], kills: [], pid: 4242, bootId: 'boot-A', launchCount: 0, cloneCount: 0,
    commentIds: 1000, commentsDown: false, commentReadsDown: false, mergedReadsDown: false, commentNoId: false, userDown: false, pulls: new Map(), pullPatches: [], pullsDown: false, filesAt: new Map(), commitParents: new Map(),
    // Merge (#6386, Task 9): pull requests (w.pulls), workflow runs (w.runs: {id, event, status, conclusion, headSha, workflow?}),
    // their jobs (w.jobs: run id -> [{id, name, status, conclusion}]) and logs (w.logs: job id -> text), the issue's events
    // (w.events_: GitHub's raw rows, of every issue in w.issues), a pull request's own events (w.prEvents: number -> rows; the
    // engine's own close adds one, as GitHub does), collaborator permissions (w.permissions: login -> permission), every write gh made
    // (w.writes: {method, path, fields}) and every git push with the pull requests open at that moment (w.pushes). A pull
    // request's `headAtMerge` is the head the merge call sees (a head that moves during the call); `w.mergeRefused` a 405.
    // `ghCap`: past this many fake gh calls the world throws and sets `overCap`, so an engine that loops (a step that never
    // moves, in a loop with no real await, which no test timeout can cut) ends the run instead of hanging the suite.
    pullIds: 50, runs: [], jobs: new Map(), logs: new Map(), events_: [], prEvents: new Map(), eventIds: 5000, permissions: {}, writes: [], pushes: [], mergeRefused: null,
    ghCalls: 0, ghCap: Infinity, overCap: false,
    // A repository that merges by default (#6386, after #6385's Review): `autoCi` starts a green pull_request run of the card's
    // workflow and job for a pull request's head when it is opened, and `granted` puts `auto:merge` on #7 by an admin on a
    // day after the card's merge-grants-from. Off, the Merge tests set runs and grants themselves.
    // `untilMerge` (runWith only; `engine once` hands runItem its own gate): a run ends where Review has routed its pass, as
    // it did before Merge was in the tree, through the step machine's gate before each step (where the pause is asked).
    // The identity proof's routes (#6459, tools/engine-identity-proof.js), each opt-in and off by default so the suites above are unchanged:
    // `realReads` leaves the real client's `issue`, `fileAtMain` and `listBranches` in place, so their gh calls reach the routes below
    // (an issue the engine files is read back; a main-branch file is w.files'; a file on a branch is w.branchFiles' or the bare repository's;
    // a merge whose pull request body says `Closes #N` closes that issue); `scratchCi` gives a pull request a run of the scratch workflow
    // (failing when its head holds the fail file, with a log for the failing job); `botSpellings` records the engine's own acts under the
    // hub token's login as GitHub spells it per interface; `refuse` = { call: /regex on the path/, needs: 'statuses=read' | null } answers
    // a matching call with the integration 403 (and, for the --include replay, the header that says what it needs).
    // `claimsBranch` models the claims-registry branch: 'present' makes it before the run, 'created' makes it when the first claim is written (as ensureClaimsBranch does); unset, the world has none and never makes one.
    branchFiles: new Map(), releases: [],
    // `auto:build` (#6812): an issue that carries it has, until a test gives it history of its own, one `labeled` by an admin, in
    // the REST events (w.events_) and the GraphQL label events (w.grants: number -> [{ at, name, by, event?, actorType? }], `event:
    // 'unlabeled'` for a removal); the account reads `admin` in every world, whatever `granted` says.
    autoCi: true, granted: true, untilMerge: true, ...opts,
  };
  if (w.granted) {
    const issue = w.issues.get(7);
    if (issue) issue.labels = [...issue.labels, 'auto:merge'];
    w.events_.push({ id: 1, event: 'labeled', label: { name: 'auto:merge' }, actor: { login: 'boss', type: 'User' }, created_at: '2026-12-16T09:00:00Z' });
    w.permissions.boss = 'admin';
  }
  let n = 0;
  const sha = () => String(++n).padStart(40, 'a');
  const URL = `https://${HOST}/${SLUG}.git`;
  const remoteSha = (branch) => {
    const r = run('git', ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { cwd: bare, env: hermetic(home) });
    return r.code === 0 ? r.stdout.trim() : null;
  };
  if (w.claimsBranch === 'present') sh(bare, 'update-ref', 'refs/heads/claims-registry', remoteSha('trunk'));
  const headOf = (pr) => pr.headSha || (pr.head ? remoteSha(pr.head) : null) || 'b'.repeat(40);
  const blobSha = (text) => crypto.createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex');
  // a file as the contents API reads it at `ref`: the branch overlay (a PUT), the default branch's w.files, else the bare repository's own
  const fileAt = (ref, file) => {
    if (w.branchFiles.has(`${ref}\0${file}`)) return w.branchFiles.get(`${ref}\0${file}`);
    if (ref === 'trunk' && w.files.has(file)) return w.files.get(file).text;
    const r = run('git', ['show', `${ref}:${file}`], { cwd: bare, env: hermetic(home) });
    if (r.code === 0) return r.stdout;
    return w.files.has(file) ? w.files.get(file).text : null; // a branch is cut from the default branch, which w.files stands for
  };
  // the engine's own login as GitHub spells it per interface (botSpellings)
  const SPELL = { rest: 'example-app[bot]', graphql: 'example-app', close: 'app/example-app' };
  const who = () => (w.botSpellings ? SPELL.rest : 'engine-bot');
  const lineList = (rows) => ok(rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const pullJson = (pr) => ({
    number: pr.number, state: pr.state, merged: pr.merged === true, merged_by: pr.mergedBy || null, merge_commit_sha: pr.mergeCommit || null,
    // GitHub reports no mergeability for a closed pull request
    head: { sha: headOf(pr), ref: pr.head || null }, base: { ref: 'trunk', repo: { default_branch: 'trunk' } }, mergeable: pr.state === 'closed' ? null : (pr.mergeable === undefined ? true : pr.mergeable),
    mergeable_state: pr.state === 'closed' ? 'unknown' : (pr.mergeableState || 'clean'), created_at: pr.createdAt || null, html_url: `https://${HOST}/${SLUG}/pull/${pr.number}`, draft: pr.draft === true,
    ...(Number.isInteger(pr.commits) ? { commits: pr.commits } : {}),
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
      // a regex tests the path; an object with its own `test` also gets the request's method and fields
      if (w.refuse && w.refuse.call.test(p, { method, fields })) {
        const needs = w.refuse.needs ? `X-Accepted-GitHub-Permissions: ${w.refuse.needs}\n` : '';
        return { code: 1, signal: null, stdout: a.includes('--include') ? `HTTP/2.0 403 Forbidden\n${needs}\n` : '', stderr: 'gh: Resource not accessible by integration (HTTP 403)', error: 'exited with 1' };
      }
      if (method !== 'GET') w.writes.push({ method, path: p, fields });
      let m = /^repos\/([^/]+\/[^/]+)$/.exec(p);
      if (m && w.privateFails === true && a.includes('.private')) return bad('gh: Server Error (HTTP 502)');
      if (m) return ok(a.includes('.private') ? `${w.private === true}\n` : 'trunk\n');
      // the claims branch's history (claim-history.js): one {sha, message, date} per line, newest first, from `since`; claimCommitsDown makes the list a 502, claimCommitsMissing a 404
      m = /^repos\/[^/]+\/[^/]+\/commits\?sha=claims-registry(?:&since=([^&]*))?/.exec(p);
      if (m && method === 'GET') {
        if (w.claimCommitsDown) return bad('gh: Server Error (HTTP 502)');
        if (w.claimCommitsMissing) return bad('gh: Not Found (HTTP 404)'); // a repository whose claims-registry branch was never made
        const since = m[1] ? Date.parse(decodeURIComponent(m[1])) : -Infinity;
        return ok(w.claimCommits.filter((c) => Date.parse(c.date) >= since).reverse().map((c) => JSON.stringify({ sha: c.sha, message: c.message, date: c.date })).join('\n'));
      }
      m = /^repos\/[^/]+\/[^/]+\/contents\/(claims\/issue-\d+\.json)(?:\?(.*))?$/.exec(p);
      if (m) {
        let blob = w.blobs.get(m[1]);
        const ref = method === 'GET' && m[2] ? /(?:^|&)ref=([^&]*)/.exec(m[2]) : null;
        if (ref && decodeURIComponent(ref[1]) !== 'claims-registry') blob = w.claimCommits.find((c) => c.sha === decodeURIComponent(ref[1]) && c.path === m[1]);
        if (ref && blob && blob.blobSha) blob = { content: blob.content, sha: blob.blobSha };
        if (method === 'GET') return blob ? ok(JSON.stringify({ content: blob.content, sha: blob.sha })) : bad('gh: Not Found (HTTP 404)');
        const content = Buffer.from(fields.content, 'base64').toString('utf8');
        if (!('sha' in fields) && blob) return bad('HTTP 422 Validation failed: Target issue has already been taken');
        if ('sha' in fields && (!blob || fields.sha !== blob.sha)) return bad('HTTP 409 does not match');
        if (w.claimsBranch === 'created' && !remoteSha('claims-registry')) sh(bare, 'update-ref', 'refs/heads/claims-registry', remoteSha('trunk'));
        const writtenSha = sha(); // the one counter advance a claim write always made; the commit's own sha is derived from it
        w.blobs.set(m[1], { content, sha: writtenSha });
        w.claimCommits.push({ sha: `commit-${writtenSha}`, blobSha: writtenSha, message: fields.message, date: new Date(w.now).toISOString(), path: m[1], content });
        w.claimWrites = (w.claimWrites || 0) + 1;
        return ok('{}');
      }
      // a file at a commit sha (pulls.fileAtCommit): w.filesAt maps `${sha}\0${path}` to the text. A sha with no entry is a 404, except
      // under realReads, where it falls through to the route below and is read from the bare repository (git show)
      m = /^repos\/[^/]+\/[^/]+\/contents\/([^?]+)\?ref=([0-9a-f]{40})$/.exec(p);
      const atKey = m && `${m[2]}\0${m[1].split('/').map(decodeURIComponent).join('/')}`;
      if (m && method === 'GET' && (w.filesAt.has(atKey) || !w.realReads)) {
        const text = w.filesAt.get(atKey);
        return text === undefined ? bad('gh: Not Found (HTTP 404)') : ok(JSON.stringify({ type: 'file', encoding: 'base64', content: Buffer.from(text).toString('base64'), sha: blobSha(text) }));
      }
      // a file of the default branch or of a branch (realReads), and its write on a branch (a PUT with the file's blob sha)
      m = /^repos\/[^/]+\/[^/]+\/contents\/([^?]+)(?:\?ref=(.*))?$/.exec(p);
      if (m && w.realReads) {
        const file = m[1].split('/').map(decodeURIComponent).join('/');
        if (method === 'GET') {
          const text = fileAt(m[2] ? decodeURIComponent(m[2]) : 'trunk', file);
          return text === null ? bad('gh: Not Found (HTTP 404)') : ok(JSON.stringify({ type: 'file', encoding: 'base64', content: Buffer.from(text).toString('base64'), sha: blobSha(text) }));
        }
        const branch = fields.branch;
        if (!remoteSha(branch)) return bad('gh: Branch not found (HTTP 404)');
        const text = fileAt(branch, file);
        if (text !== null && fields.sha !== blobSha(text)) return bad('gh: does not match (HTTP 409)');
        w.branchFiles.set(`${branch}\0${file}`, Buffer.from(fields.content, 'base64').toString('utf8'));
        return ok(JSON.stringify({ content: { path: file }, commit: { sha: remoteSha(branch) } }));
      }
      // POST of a repository label (issues.js's createLabel): the first create of a name is a 201, a repeat is GitHub's 422 naming already_exists
      if (method === 'POST' && /^repos\/[^/]+\/[^/]+\/labels$/.test(p)) {
        w.repoLabels = w.repoLabels || new Set();
        if (w.repoLabels.has(fields.name)) return { code: 1, signal: null, stdout: '{"message":"Validation Failed","errors":[{"resource":"Label","code":"already_exists","field":"name"}],"status":"422"}', stderr: 'gh: Validation Failed (HTTP 422)', error: 'exited with 1' };
        w.repoLabels.add(fields.name);
        return ok(JSON.stringify({ name: fields.name }));
      }
      m = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/labels(?:\/(.+))?$/.exec(p);
      // a GET of the labels (issues.js's issueLabels, --paginate --slurp): the issue's labels as one page of label objects
      if (m && method === 'GET' && !m[2]) { w.labelReads = (w.labelReads || 0) + 1; const i = w.issues.get(Number(m[1])); return ok(JSON.stringify([(i ? i.labels : []).map((name) => ({ name }))])); }
      if (m) {
        const label = m[2] ? decodeURIComponent(m[2]) : fields['labels[]'];
        w.labels.push({ method, number: Number(m[1]), label });
        // opt-in (labelsTrack): a label write changes the issue's labels, as GitHub's does
        const tracked = w.labelsTrack ? w.issues.get(Number(m[1])) : null;
        if (tracked && method === 'POST' && !tracked.labels.includes(label)) tracked.labels = [...tracked.labels, label];
        if (tracked && method === 'DELETE') tracked.labels = tracked.labels.filter((l) => l !== label);
        if (w.botSpellings && method === 'POST') {
          const at = new Date(w.now).toISOString();
          w.events_.push({ id: ++w.eventIds, event: 'labeled', label: { name: label }, actor: { login: SPELL.rest, type: 'Bot' }, created_at: at, number: Number(m[1]) });
          (w.grants = w.grants || {})[Number(m[1])] = [...((w.grants || {})[Number(m[1])] || []), { at, name: label, by: SPELL.graphql }];
        }
        return ok('[]');
      }
      // PATCH of an issue (pulls.reopenIssue): its state, upper-cased as the issue reads carry it; `reopenDown` is a 502
      m = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)$/.exec(p);
      if (m && method === 'PATCH') {
        if (w.reopenDown) return bad('gh: Server Error (HTTP 502)');
        const i = w.issues.get(Number(m[1]));
        if (i && fields.state) i.state = String(fields.state).toUpperCase();
        if (i && fields.body !== undefined) i.body = fields.body; // editIssueBody
        if (w.botSpellings && fields.state) w.events_.push({ id: ++w.eventIds, event: fields.state === 'closed' ? 'closed' : 'reopened', actor: { login: fields.state === 'closed' ? SPELL.close : SPELL.rest, type: 'Bot' }, created_at: new Date(w.now).toISOString(), number: Number(m[1]) });
        return ok('{}');
      }
      // PATCH of a comment (pulls.editComment): `commentEditsDown` is a 502; an unknown id is a 404; another account's comment is a 403
      m = /^repos\/[^/]+\/[^/]+\/issues\/comments\/(\d+)$/.exec(p);
      if (m && method === 'PATCH') {
        if (w.commentEditsDown) return bad('gh: Server Error (HTTP 502)');
        const c = w.comments.find((x) => x.id === Number(m[1]));
        if (!c) return bad('gh: Not Found (HTTP 404)');
        if (c.login !== who()) return bad('gh: Forbidden (HTTP 403)');
        c.body = fields.body;
        w.commentEdits.push({ id: c.id, body: c.body });
        return ok(JSON.stringify({ id: c.id }));
      }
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
        w.comments.push({ number: Number(m[1]), body: fields.body, id, login: who() });
        return ok(w.commentNoId ? '{}' : JSON.stringify({ id }));
      }
      m = /^repos\/[^/]+\/[^/]+\/pulls\?(.*)$/.exec(p);
      if (m) {
        const head = new URLSearchParams(m[1]).get('head') || '';
        // every open pull request, with the shas the engine's setting-change pass reads (pulls.openPulls): no `head=` filter
        if (!head && new URLSearchParams(m[1]).get('state') === 'open') {
          return lineList([...w.pulls.values()].filter((pr) => pr.state === 'open').map((pr) => ({ ...pullJson(pr), title: pr.title || '', base: { ref: pr.baseRef || 'trunk', sha: pr.baseSha || remoteSha('trunk') || 'a'.repeat(40), repo: { default_branch: 'trunk' } } })));
        }
        const branch = head.slice(head.indexOf(':') + 1);
        if (w.realReads && new URLSearchParams(m[1]).get('state') === 'closed') {
          return ok(JSON.stringify([...w.pulls.values()].filter((pr) => pr.state === 'closed' && pr.head === branch).map((pr) => ({ ...pullJson(pr), merged_at: pr.merged ? new Date(w.now).toISOString() : null }))));
        }
        return ok(JSON.stringify([...w.pulls.values()].filter((pr) => pr.state === 'open' && pr.head === branch).map(pullJson)));
      }
      if (/^repos\/[^/]+\/[^/]+\/pulls$/.test(p) && method === 'POST') {
        const number = w.pullIds++;
        const pr = { number, state: 'open', head: fields.head, base: fields.base, title: fields.title, body: fields.body, draft: fields.draft === 'true', createdAt: new Date(w.now).toISOString() };
        w.pulls.set(number, pr);
        if (w.autoCi) {
          const id = 7000 + number;
          w.runs.push({ id, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: headOf(pr), workflow: 'test.yml' });
          w.jobs.set(id, [{ id: id + 1, name: 'test', status: 'completed', conclusion: 'success' }]);
        }
        if (w.scratchCi) {
          // the scratch workflow: its one job fails when the head carries the fail file
          const id = 8000 + number;
          const head = headOf(pr);
          const fails = run('git', ['cat-file', '-e', `${head}:engine-scratch-fail`], { cwd: bare, env: hermetic(home) }).code === 0;
          w.runs.push({ id, event: 'pull_request', status: 'completed', conclusion: fails ? 'failure' : 'success', headSha: head, workflow: 'engine-scratch.yml' });
          w.jobs.set(id, [{ id: id + 1, name: 'scratch', status: 'completed', conclusion: fails ? 'failure' : 'success' }]);
          if (fails) w.logs.set(id + 1, 'scratch: engine-scratch-fail is present, so this job fails\n');
        }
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
        if (w.onMerge) w.onMerge(pr); // a test's hook: what the merge changes on the default branch
        // merged by the engine's own account, as GitHub's merged_by reports it
        Object.assign(pr, { state: 'closed', merged: true, mergedBy: { login: who(), type: 'Bot' }, mergeCommit: sha(), mergeTitle: fields.commit_title, mergeMethod: fields.merge_method });
        // GitHub closes the issues a merged pull request's body names with a closing keyword, the closed event carrying the merge commit
        const closes = w.realReads ? /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i.exec(pr.body || '') : null;
        const closed = closes ? w.issues.get(Number(closes[1])) : null;
        if (closed) {
          closed.state = 'CLOSED';
          w.events_.push({ id: ++w.eventIds, event: 'closed', actor: { login: who(), type: 'Bot' }, created_at: new Date(w.now).toISOString(), commit_id: pr.mergeCommit, number: closed.number });
        }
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
            rows.push({ id: ++w.eventIds, event: 'closed', actor: { login: who(), type: 'Bot' }, created_at: new Date(w.now).toISOString() });
            w.prEvents.set(Number(m[1]), rows);
          }
          pr.state = fields.state || pr.state;
          return ok('{}');
        }
        if (a.some((x) => /application\/vnd\.github\.diff/.test(x))) return ok(run('git', ['diff', `trunk...${headOf(pr)}`], { cwd: bare, env: hermetic(home) }).stdout);
        return ok(JSON.stringify({ ...pullJson(pr), number: Number(m[1]) }));
      }
      m = /^repos\/[^/]+\/[^/]+\/actions\/workflows\/([^/]+)\/runs\?(.*)$/.exec(p);
      if (m) {
        const want = new URLSearchParams(m[2]).get('head_sha');
        const workflow = decodeURIComponent(m[1]);
        const rows = w.runs.filter((r) => r.headSha === want && (!r.workflow || r.workflow === workflow));
        return ok(JSON.stringify({ total_count: rows.length, workflow_runs: rows.map((r) => ({ id: r.id, event: r.event, status: r.status, conclusion: r.conclusion || null, head_sha: r.headSha, created_at: r.createdAt || null })) }));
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
      if (m) return lineList(w.issues.has(Number(m[1])) ? eventRows(w, Number(m[1])) : (w.prEvents.get(Number(m[1])) || []));
      // the identity proof's reads and ref writes: the pull requests of a commit, releases, a comparison, a branch made at a sha, the branches under a prefix
      // a commit (pulls.commitParent): w.commitParents maps a sha to its first parent's sha; no entry is a root commit
      m = /^repos\/[^/]+\/[^/]+\/commits\/([0-9a-f]{7,40})$/.exec(p);
      if (m) return ok(JSON.stringify({ sha: m[1], parents: w.commitParents.has(m[1]) ? [{ sha: w.commitParents.get(m[1]) }] : [] }));
      m = /^repos\/[^/]+\/[^/]+\/commits\/([^/]+)\/pulls$/.exec(p);
      if (m) return ok(JSON.stringify([...w.pulls.values()].filter((pr) => pr.mergeCommit === m[1]).map((pr) => ({ number: pr.number, merge_commit_sha: pr.mergeCommit }))));
      if (/^repos\/[^/]+\/[^/]+\/releases(?:\?.*)?$/.test(p)) return ok(JSON.stringify(w.releases));
      if (/^repos\/[^/]+\/[^/]+\/compare\/[^/]+\.\.\.[^/]+$/.test(p)) return ok(JSON.stringify({ status: 'identical' }));
      if (/^repos\/[^/]+\/[^/]+\/git\/refs$/.test(p) && method === 'POST') {
        const ref = String(fields.ref || '');
        if (!/^refs\/heads\/.+/.test(ref) || run('git', ['cat-file', '-e', `${fields.sha}^{commit}`], { cwd: bare, env: hermetic(home) }).code !== 0) return bad('gh: Object does not exist (HTTP 422)');
        if (remoteSha(ref.slice('refs/heads/'.length))) return bad('gh: Reference already exists (HTTP 422)');
        sh(bare, 'update-ref', ref, fields.sha);
        return ok(JSON.stringify({ ref, object: { sha: fields.sha } }));
      }
      m = /^repos\/[^/]+\/[^/]+\/git\/matching-refs\/heads\/(.*)$/.exec(p);
      if (m) return ok(run('git', ['for-each-ref', '--format=%(refname)', `refs/heads/${m[1].split('/').map(decodeURIComponent).join('/')}*`], { cwd: bare, env: hermetic(home) }).stdout);
      m = /^repos\/[^/]+\/[^/]+\/collaborators\/([^/]+)\/permission$/.exec(p);
      if (m) {
        const asked = decodeURIComponent(m[1]);
        const permission = w.permissions[asked] || (asked === BUILD_ADMIN ? 'admin' : undefined);
        return permission ? ok(JSON.stringify({ permission, role_name: permission })) : bad('gh: Not Found (HTTP 404)');
      }
      if (p === 'user') return w.userDown ? bad('gh: Server Error (HTTP 502)') : ok(JSON.stringify({ login: 'engine-bot' }));
      // engine check's identity reads (#6458): the repositories the token sees (w.visible, SLUG alone by default), a branch's
      // rules (w.branchRules: branch -> rule rows), a branch on the remote (w.protectedBranches: the protected ones; one not on
      // the remote is a 404) and a ruleset's bypass (w.bypass: ruleset id -> current_user_can_bypass)
      if (p.startsWith('installation/repositories')) return lineList((w.visible || [SLUG]).map((full_name) => ({ full_name })));
      m = /^repos\/[^/]+\/[^/]+\/rules\/branches\/([^?]+)(?:\?.*)?$/.exec(p);
      if (m && w.planRules === true) return bad(PLAN_BAD);
      if (m) return lineList((w.branchRules || {})[decodeURIComponent(m[1])] || []);
      m = /^repos\/[^/]+\/[^/]+\/branches\/([^?]+)$/.exec(p);
      if (m) {
        const branch = decodeURIComponent(m[1]);
        return remoteSha(branch) ? ok(JSON.stringify({ name: branch, protected: (w.protectedBranches || []).includes(branch) })) : bad('gh: Branch not found (HTTP 404)');
      }
      m = /^repos\/[^/]+\/[^/]+\/rulesets\/(\d+)$/.exec(p);
      if (m && w.planRules === true) return bad(PLAN_BAD);
      if (m) { const v = (w.bypass || {})[m[1]]; return v === undefined ? bad('gh: Not Found (HTTP 404)') : ok(JSON.stringify({ id: Number(m[1]), current_user_can_bypass: v })); }
      // Issues filed by the engine (#6385): list, create, and the search that reaches past the list's newest 100.
      if (p.startsWith('search/issues')) {
        if (w.searchFails) return bad('HTTP 503 search is down');
        const q = decodeURIComponent(p.split('q=')[1] || '');
        const text = (/"([^"]*)"/.exec(q) || [])[1] || '';
        return ok(JSON.stringify({ items: w.created.slice(0, Math.max(0, w.created.length - (w.searchLag || 0))).filter((i) => i.body.includes(text)).map(({ number, body }) => ({ number, body })) }));
      }
      m = /^repos\/[^/]+\/[^/]+\/issues(?:\?.*)?$/.exec(p);
      if (m && method === 'GET') {
        if (w.listFails) return bad('HTTP 502 list is down');
        return ok(JSON.stringify(w.created.slice().reverse().slice(0, 100).map(({ number, body }) => ({ number, body }))));
      }
      if (m && method === 'POST') {
        if (w.createFails) return bad('HTTP 500 create failed');
        const number = 900 + w.created.length;
        w.created.push({ number, title: fields.title, body: fields.body, fields: { ...fields } });
        if (w.realReads) w.issues.set(number, goodIssue({ number, title: fields.title, body: fields.body, labels: fields['labels[]'] ? [fields['labels[]']] : [] }));
        return ok(JSON.stringify({ number }));
      }
      // The loop's reads (#6393): the open issues that carry every label the query names, of the asked repository (an issue's
      // `repo`, absent: SLUG), and each issue's label events from `w.grants` (number -> [{ at, name }]).
      if (p === 'graphql') {
        const slug = `${fields.owner}/${fields.name}`;
        const query = fields.query || '';
        // the report's reads of the route window (#7029): a file's history on main and the closed issues with their closing pull requests, both empty
        if (/history\(path:\$path/.test(query)) return ok(JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'trunk', target: { history: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } } }));
        if (/search\(query:\$q, type:ISSUE/.test(query)) return ok(JSON.stringify({ data: { search: { issueCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } }));
        // admit's read of a `Blocked by owner/name#N` blocker (#6457 final review): its state from `w.foreign`
        // ('owner/name#N' -> 'OPEN' | 'CLOSED'), each read recorded in `w.foreignReads` with the token it carried
        if (/issue\(number:\$number\)\{ state \}/.test(query)) {
          const ref = `${slug}#${fields.number}`;
          (w.foreignReads = w.foreignReads || []).push({ ref, token: (o.env || {}).GH_ENTERPRISE_TOKEN }); // HOST is a server's name
          const state = (w.foreign || {})[ref] || (w.realReads && w.issues.has(Number(fields.number)) ? w.issues.get(Number(fields.number)).state : undefined);
          return state ? ok(JSON.stringify({ data: { repository: { issue: { state } } } })) : bad(`gh: Could not resolve to an Issue with the number of ${fields.number}.`);
        }
        // the open pull requests that close an issue (#7002's closingPulls): `w.closingPulls[number]` (absent: none), 50 to a page, `after` a page's offset
        if (/closedByPullRequestsReferences\(first:50, after:\$after, includeClosedPrs:false/.test(query)) {
          const rows = (w.closingPulls || {})[Number(fields.number)] || [];
          const at = fields.after === undefined ? 0 : Number(fields.after);
          const nodes = rows.slice(at, at + 50).map((p) => ({ number: p.number, headRefName: p.headRefName, headRefOid: p.headSha, headRepository: p.headRepo === null ? null : { nameWithOwner: p.headRepo } }));
          return ok(JSON.stringify({ data: { repository: { issue: { closedByPullRequestsReferences: { pageInfo: { hasNextPage: rows.length > at + 50, endCursor: String(at + 50) }, nodes } } } } }));
        }
        // order.js's reads (#7026): whether a blocking part is merged (an issue's `closingPulls`, absent: none; its `stateReason`, absent
        // on a closed issue: COMPLETED; the default branch is trunk) and an order's parts (the issues whose `parent` is the number).
        // A number with no issue here is GraphQL's NOT_FOUND as gh gives it (exit 1, the answer on stdout); `mergedReadsDown` fails every merged-state read.
        if (/closedByPullRequestsReferences/.test(query) || /subIssues\(first:100/.test(query)) {
          if (w.mergedReadsDown && /closedByPullRequestsReferences/.test(query)) return bad('gh: Server Error (HTTP 502)');
          const i = w.issues.get(Number(fields.number));
          const here = i && (i.repo || SLUG) === slug;
          const at = fields.cursor === undefined ? 0 : Number(fields.cursor);
          const page = (rows) => ({ pageInfo: { hasNextPage: rows.length > at + 100, endCursor: String(at + 100) }, nodes: rows.slice(at, at + 100) });
          const missing = (repository) => ({ code: 1, signal: null, stdout: JSON.stringify({ data: { repository }, errors: [{ type: 'NOT_FOUND', path: ['repository', 'issue'], message: `Could not resolve to an Issue with the number of ${fields.number}.` }] }), stderr: `gh: Could not resolve to an Issue with the number of ${fields.number}.\n`, error: 'exited with 1' });
          if (/subIssues\(first:100/.test(query)) {
            if (!here) return missing({ issue: null });
            const rows = [...w.issues.values()].filter((p) => p.parent === i.number).map((p) => ({ number: p.number, state: p.state, repository: { nameWithOwner: p.repo || SLUG } }));
            return ok(JSON.stringify({ data: { repository: { issue: { subIssues: page(rows) } } } }));
          }
          if (!here) return missing({ defaultBranchRef: { name: 'trunk' }, issue: null });
          return ok(JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'trunk' }, issue: { state: i.state, stateReason: i.stateReason || (i.state === 'CLOSED' ? 'COMPLETED' : null), closedByPullRequestsReferences: page(i.closingPulls || []) } } } }));
        }
        // the client's own issue read (realReads): the issue of w.issues in GraphQL's shape, or GraphQL's NOT_FOUND
        if (w.realReads && /issue\(number:\$number\)\{ number title/.test(query)) {
          const i = w.issues.get(Number(fields.number));
          if (!i) return { code: 1, signal: null, stdout: JSON.stringify({ data: { repository: { issue: null } }, errors: [{ type: 'NOT_FOUND', path: ['repository', 'issue'], message: 'Could not resolve to an Issue' }] }), stderr: 'gh: Could not resolve to an Issue', error: 'exited with 1' };
          return ok(JSON.stringify({ data: { repository: { issue: { number: i.number, title: i.title, body: i.body, state: i.state, author: i.author ? { login: i.author } : null, labels: { nodes: i.labels.map((name) => ({ name })) }, parent: i.parent === null ? null : { number: i.parent }, subIssues: { totalCount: i.subIssues }, blockedBy: i.blockedBy } } } }));
        }
        if (query.includes('timelineItems')) {
          const repository = {};
          for (const g of query.matchAll(/\bi(\d+): ?issue\(number: ?(\d+)\)/g)) {
            const rows = grantRows(w, Number(g[2]));
            const kind = (e) => (e.event === 'unlabeled' ? 'UnlabeledEvent' : 'LabeledEvent');
            repository[`i${g[1]}`] = { timelineItems: { nodes: rows.slice(-100).map((e) => ({ __typename: kind(e), createdAt: e.at, actor: e.by === null ? null : { __typename: e.actorType || 'User', login: e.by || 'boss' }, label: { name: e.name } })), pageInfo: { hasPreviousPage: rows.length > 100 } } };
          }
          return ok(JSON.stringify({ data: { repository } }));
        }
        const want = JSON.parse((/labels:(\[[^\]]*\])/.exec(query) || [null, '[]'])[1]);
        const nodes = [...w.issues.values()].filter((i) => (i.repo || SLUG) === slug && i.state === 'OPEN' && want.every((l) => i.labels.includes(l))).map((i) => ({
          number: i.number, title: i.title, labels: { nodes: i.labels.map((name) => ({ name })) }, parent: i.parent === null ? null : { number: i.parent }, subIssues: { totalCount: i.subIssues },
        }));
        return ok(JSON.stringify({ data: { repository: { issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }));
      }
      return bad(`fake gh: no route for ${a.join(' ')}`);
    }
    return bad(`unexpected process ${file}`);
  };
  // The hub chosen (#6457, `hub: true`): github-identity.json and the token file of SLUG on HOST, good for an hour.
  // `w.writeToken(patch)` rewrites the token file with `patch` over it; `w.expireToken()` leaves it a minute.
  const tokenFile = paths.tokenFile(dir, HOST, SLUG);
  let tokenNow = null;
  w.writeToken = (patch = {}) => {
    tokenNow = {
      v: 1, host: HOST, repo: SLUG, login: 'example-app[bot]', token: HUB_TOKEN, expiresAt: new Date(START + 60 * 60 * 1000).toISOString(),
      permissions: { actions: 'read', checks: 'read', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write' },
      ...(tokenNow || {}), ...patch,
    };
    fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
    fs.writeFileSync(tokenFile, JSON.stringify(tokenNow), { mode: 0o600 });
    fs.chmodSync(tokenFile, 0o600);
  };
  w.expireToken = () => w.writeToken({ expiresAt: new Date(w.now + 60 * 1000).toISOString() });
  if (w.hub) {
    fs.writeFileSync(paths.identityFile(dir), JSON.stringify({ v: 1, source: 'hub', chosenAt: new Date(START).toISOString() }), { mode: 0o600 });
    w.writeToken();
  }

  // The engine's own GitHub module over w.exec. `mod` is the claim.js to build it from: a test that loads the engine's modules
  // again hands the fresh one over, so the GitHub object is not one of an earlier load. With the hub chosen, the three fake
  // reads pick the real client's token first, so a token that has run out refuses there too. The client is made for one
  // repository (`mine`, SLUG by default; null: any), as engine.js's realDeps makes it, slug and dir set on both paths (#6457
  // final review): it refuses another repository (AC21), and a read of another repository goes through `github.for(slug)`.
  w.makeGithub = (mod = claimModule, mine = SLUG, onCall = undefined) => {
    const real = mod.createGithub({ exec: w.exec, env: { PATH: process.env.PATH, HOME: home }, platform: 'darwin', host: HOST, slug: mine, dir, now: () => new Date(w.now), ...(onCall ? { onCall } : {}) });
    if (w.realReads) return real; // the real issue, fileAtMain and listBranches: their gh calls reach the routes above
    // as the real client: another repository is refused before the hub's token is picked
    const pick = (slug) => {
      if (mine !== null && slug !== mine) throw new mod.GithubError('repository', `this client is for ${mine}; the call names ${slug}`);
      if (w.hub) real.token();
    };
    return {
      ...real,
      issue: (slug, number) => {
        pick(slug);
        w.reads.push(`issue ${number}`);
        const i = w.issues.get(number);
        if (!i) throw new mod.GithubError(`issue ${slug}#${number}`, 'GitHub has no such issue', { status: 404 });
        return i;
      },
      fileAtMain: (slug, p) => {
        pick(slug);
        w.reads.push(`file ${p}`);
        const f = w.files.get(p);
        if (f && f.down) throw new mod.GithubError(`${p} at ${slug}`, 'HTTP 502', { failure: 'network-failure' });
        return f || null;
      },
      fileSizeAtMain: (slug, p) => {
        pick(slug);
        w.reads.push(`size ${p}`);
        const f = w.files.get(p);
        if (f && f.down) throw new mod.GithubError(`${p} at ${slug}`, 'HTTP 502', { failure: 'network-failure' });
        return f ? { size: f.size !== undefined ? f.size : Buffer.byteLength(f.text) } : null;
      },
      listBranches: (slug, prefix) => {
        pick(slug);
        const r = run('git', ['for-each-ref', '--format=%(refname:short)', `refs/heads/${prefix}`], { cwd: bare, env: hermetic(home) });
        return r.stdout.split('\n').filter(Boolean);
      },
    };
  };
  w.github = w.makeGithub();

  w.tick = (ms) => { w.now += ms; };
  w.allowance = (extra = {}) => fs.writeFileSync(path.join(dir, 'allowance.json'), JSON.stringify({ v: 1, account: 'primary', weeklyLeft: 50, fiveHourLeft: 40, reserve: { weekly: 10, fiveHour: 10 }, readAt: new Date(w.now - 60000).toISOString(), ...extra }));
  if (opts.allowance !== false) w.allowance();

  // The fake worker: really writes a tally (createTally), records a process, edits the working copy, writes the stream.
  // `behavior`: { act({ workDir, opts }), card, reads: [paths], tokens, outcome, reason, authFailed, pid, started, hang, survives, noResult }
  // A name starting `review-` is the reviewer (#6385): its behavior comes from `w.reviewQueue`, it is recorded in
  // `w.reviewLaunches` (not `w.launches` nor `w.launchCount`), and its pid counts from 95000. By default its result line is
  // a valid reply with no findings and both readings no; `reply: string|null` replaces that result text.
  w.launch = async (o) => {
    const review = String(o.name).startsWith('review-');
    const b = (review ? w.reviewQueue.shift() : w.queue.shift()) || {};
    if (review) w.reviewLaunches.push({ opts: o, input: o.input, name: o.name });
    else {
      w.launchCount++;
      w.launches.push({ opts: o, input: o.input, name: o.name });
    }
    if (b.early) { b.onHang && b.onHang(); await new Promise(() => {}); } // killed before the launcher wrote anything
    fs.mkdirSync(o.outDir, { recursive: true });
    const tallyFile = path.join(o.outDir, `${o.name}.tally.jsonl`);
    const outputFile = path.join(o.outDir, `${o.name}.out.jsonl`);
    const tally = createTally(tallyFile, { model: o.model, effort: o.effort, account: o.account });
    const pid = b.pid || (review ? 95000 + w.reviewLaunches.length : 91000 + w.launchCount);
    tally.recordProcess({ pid, started: b.started === undefined ? `started-${pid}` : b.started });
    if (b.alive !== false) { w.processes.push({ pid, ppid: 1, started: b.started === undefined ? `started-${pid}` : b.started }); }
    const tokens = b.tokens || 100;
    const usage = { input_tokens: tokens, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 1 };
    tally.observe({ type: 'assistant', parent_tool_use_id: null, message: { id: `msg-${o.name}-1`, model: 'claude-sonnet-x', usage, content: [] } });
    if (b.act) await b.act({ workDir: o.workingCopy, opts: o, w });
    if (b.card !== undefined && b.card !== null) fs.writeFileSync(path.join(o.workingCopy, 'HANDOFF-CARD.txt'), b.card);
    const lines = [];
    let i = 0;
    for (const f of b.reads || []) { i++; lines.push(readLine(`${o.name}-r${i}`, path.join(o.workingCopy, f)), readResult(`${o.name}-r${i}`)); }
    if (b.hang) {
      fs.writeFileSync(outputFile, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
      b.onHang && b.onHang({ tallyFile, pid });
      await new Promise(() => {}); // the engine is killed here: nothing after this line runs
    }
    if (!b.noResult) lines.push(review ? { ...RESULT, result: b.reply === undefined ? CLEAN_REPLY : b.reply } : RESULT);
    fs.writeFileSync(outputFile, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
    const outcome = b.outcome || 'ended';
    const reason = b.reason === undefined ? null : b.reason;
    if (!b.survives) w.processes = w.processes.filter((p) => p.pid !== pid); // `survives`: the launcher could not see it exit
    const block = tally.close({ outcome, reason });
    w.launchDone = true;
    return { outcome, reason, detail: b.detail || null, block, tallyFile, outputFile, ...(b.authFailed ? { authFailed: b.authFailed } : {}) };
  };
  w.testRunner = async (o) => {
    // A working copy whose HEAD is not a branch ref is detached at the base: a base run, with its own queue and record.
    let head = 'ref:';
    try { head = fs.readFileSync(path.join(o.workingCopy, '.git', 'HEAD'), 'utf8'); } catch { /* no readable HEAD: a branch run */ }
    const isBase = !head.startsWith('ref:');
    const b = (isBase ? w.baseQueue : w.testQueue).shift() || {};
    (isBase ? w.baseRuns : w.testRuns).push(o);
    if (b.act) await b.act({ opts: o, w });
    if (b.hang) {
      b.onHang && b.onHang();
      // a run that hangs ends as interrupted when its signal aborts, as the real runner does
      await new Promise((resolve) => { if (o.signal && o.signal.aborted) resolve(); else if (o.signal) o.signal.addEventListener('abort', () => resolve(), { once: true }); });
      return { outcome: 'interrupted', reason: 'signal', code: null, signal: 'SIGTERM', output: '', cut: false, detail: null };
    }
    w.testDone = true;
    return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null, ...(b.result || {}) };
  };
  w.workerDeps = {
    listProcesses: () => w.processes.map((p) => ({ ...p })),
    kill: (pid, signal) => { w.kills.push([pid, signal]); w.processes = w.processes.filter((p) => p.pid !== pid); },
    timers: { setTimeout: (fn) => setImmediate(fn), clearTimeout: () => {} },
  };
  // The end a run had at a routed Review pass before Merge: `reviewed`, and `before` when no step of this run came first.
  const gated = new WeakSet();
  const reviewedEnd = (s, cp) => {
    const first = !gated.has(s);
    gated.add(s);
    if (phaseOf(cp) !== 'open') return null;
    if (first) s.say('already passed Review; a later part goes on from here');
    return { end: 'reviewed', reason: null, ...(first ? { before: true } : {}) };
  };
  w.deps = (extra = {}) => ({
    exec: w.exec, print: (l) => w.lines.push(l), pid: w.pid, bootId: w.bootId, alive: (pid) => w.alivePids.has(pid), settingsDir: path.join(dir, 'settings'),
    launchWorker: w.launch, runTestCommand: w.testRunner, workerDeps: w.workerDeps, ...(w.untilMerge ? { beforeStep: reviewedEnd } : {}), ...extra,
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
    // as realDeps: a client for the repository asked, with the world's fake reads (the world's own for SLUG)
    createGithub: ({ slug = null } = {}) => (slug === SLUG ? w.github : w.makeGithub(claimModule, slug)),
    pid: w.pid, bootId: 'boot-A', alive: (pid) => w.alivePids.has(pid), now: () => new Date(w.now),
    sleep: async (ms) => { if (state.slept.push(ms) > SLEEPS_MAX) throw new Error(`the engine slept more than ${SLEEPS_MAX} times`); },
    onSignal: (handler) => { state.handler = handler; return () => { state.offCalled = true; }; },
    // no real liveness worker thread for a test's engine: a no-op timer unless the test hands its own
    launchWorker: w.launch, runTestCommand: w.testRunner, workerDeps: w.workerDeps, machine: 'machine-a', every: () => () => {}, ...extra,
  };
  return { deps, out, state };
}

module.exports = { world, runWith, cliDeps, cardText, goodIssue, SLUG, HOST, MACHINE, MACHINE_ID, START, SKILL_DOC, TOKEN, HUB_TOKEN };
