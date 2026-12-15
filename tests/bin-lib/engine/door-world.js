'use strict';
// The fake GitHub the admit and door tests share (moved from admit.test.js, #7012): an admissible item and a world behind
// the `github` surface the engine takes.
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const { GithubError } = require(path.join(LIB, 'engine', 'claim'));
const { LABELS, TIERS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const SMALL = `size:${TIERS[0]}`; // the record's own vocabulary: size:low is the small one

const NOW = new Date('2026-11-30T10:00:00.000Z');
const SLUG = 'acme/widgets';
const HOST = 'machine-a';
const CARD = readText(path.join(ENGINE, 'examples', 'project-card.yml'));
const ACCOUNT = { name: 'primary', source: 'default' };
const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const goodIssue = (extra = {}) => ({
  number: 7, title: 'Do a thing', body: 'A body.\n\n### Key Files\n\n- `src/a.js`\n', state: 'OPEN',
  labels: [LABELS.READY, SMALL, LABELS.AUTO_BUILD], parent: null, subIssues: 0, blockedBy: { nodes: [], totalCount: 0 }, ...extra,
});

// A fake GitHub behind the `github` surface admit takes: issues, files on main, claim blobs, foreign issue states.
function world(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-admit-'));
  dirs.push(dir);
  const w = {
    dir, issues: new Map([[7, goodIssue()]]), files: new Map([['.claude-tweaks/project-card.yml', { text: CARD, sha7: '3fa9c02' }]]),
    claims: new Map(), states: new Map(), prs: new Set(), pulls: new Map(), apiCalls: [], reads: [],
    // #6812: the issue's label events (raw rows), a default admin `labeled` for an issue that carries auto:build and has none of its own
    // the issue's comments (rows: { number, id, login, body, type?: 'Bot' by default, app?: the App it was posted through }), read for the given-back mark (commentReads lists the issue numbers read)
    comments: [], commentReads: [], commentsDown: false, events: [], permissions: { 'build-admin': 'admin' }, ...opts,
  };
  fs.writeFileSync(path.join(dir, 'allowance.json'), JSON.stringify({ v: 1, account: 'primary', weeklyLeft: 50, fiveHourLeft: 40, reserve: { weekly: 10, fiveHour: 10 }, readAt: new Date(NOW.getTime() - 60000).toISOString() }));
  w.github = {
    host: 'github.com',
    isEngine: () => false,
    engineMatcher: () => (login) => login === 'engine-bot',
    issue: (slug, n) => {
      w.reads.push(`issue ${slug}#${n}`);
      const i = w.issues.get(n);
      if (!i) throw new GithubError(`issue ${slug}#${n}`, 'GitHub has no such issue', { status: 404 });
      if (i instanceof Error) throw i;
      return i;
    },
    // as claim.js's fileAtMain: a malformed path and a directory or too-large file are a GithubError with no status and no failure
    fileAtMain: (slug, p) => {
      w.reads.push(`file ${p}`);
      if (p.split('/').some((s) => s === '' || s === '.' || s === '..')) throw new GithubError(`${p} at ${slug}`, 'is not a path inside the repository');
      const f = w.files.get(p);
      if (f && f.dir) throw new GithubError(`${p} at ${slug}`, 'is not a file');
      if (f && f.down) throw new GithubError(`${p} at ${slug}`, 'HTTP 502', { failure: 'network-failure' });
      return f || null;
    },
    // as claim.js's fileSizeAtMain: the contents API size ({ size } from the entry's own size, else its text's bytes), null for an absent file
    fileSizeAtMain: (slug, p) => {
      w.reads.push(`size ${p}`);
      if (p.split('/').some((s) => s === '' || s === '.' || s === '..')) throw Object.assign(new GithubError(`${p} at ${slug}`, 'is not a path inside the repository'), { refusal: 'path' });
      const f = w.files.get(p);
      if (f && f.dir) throw Object.assign(new GithubError(`${p} at ${slug}`, 'is not a file'), { refusal: 'not-file' });
      if (f && f.down) throw new GithubError(`${p} at ${slug}`, 'HTTP 502', { failure: 'network-failure' });
      if (f && f.garbled) throw new GithubError(`${p} at ${slug}`, 'GitHub answered with text that is not JSON');
      if (!f) return null;
      return { size: f.size !== undefined ? f.size : Buffer.byteLength(f.text) };
    },
    api: (args, call) => {
      const cm = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/.exec(args[0]);
      if (cm) { // not in apiCalls: that list holds the reads and writes the other tests pin
        w.commentReads.push(Number(cm[1]));
        if (w.commentsDown) return { stdout: null, failure: 'network-failure', status: null };
        const rows = w.comments.filter((c) => c.number === Number(cm[1]));
        return { stdout: rows.map((c) => JSON.stringify({ id: c.id, user: { login: c.login, type: c.type || 'Bot' }, body: c.body, created_at: '2026-12-05T09:00:00Z', updated_at: '2026-12-05T09:00:00Z', ...(c.app ? { performed_via_github_app: c.app } : {}) })).join('\n'), failure: null, status: null };
      }
      w.apiCalls.push(args);
      const claim = /^repos\/[^/]+\/[^/]+\/contents\/claims\/issue-(\d+)\.json/.exec(args[0]);
      if (claim) {
        const blob = w.claims.get(Number(claim[1]));
        if (blob === 'down') return { stdout: null, failure: 'network-failure', status: null };
        return blob ? { stdout: JSON.stringify({ content: JSON.stringify(blob), sha: 'abc' }), failure: null, status: null } : { stdout: null, failure: null, status: 404 };
      }
      // a GraphQL issue(number:) read: a pull request number resolves to no issue (exit 1, NOT_FOUND), as GitHub answers
      if (args[0] === 'graphql') {
        const f = {};
        for (let i = 0; i < args.length; i++) if (args[i] === '-f' || args[i] === '-F') { const [k, ...v] = args[i + 1].split('='); f[k] = v.join('='); i++; }
        const s = w.states.get(`${f.owner}/${f.name}#${f.number}`);
        return s === undefined || w.prs.has(`${f.owner}/${f.name}#${f.number}`)
          ? { stdout: null, failure: 'network-failure', status: null }
          : { stdout: JSON.stringify({ data: { repository: { issue: { state: s.toUpperCase() } } } }), failure: null, status: null };
      }
      const ev = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/events$/.exec(args[0]);
      if (ev) {
        const rows = w.events.filter((e) => e.number === Number(ev[1]));
        const i = w.issues.get(Number(ev[1]));
        if (i && !(i instanceof Error) && i.labels.includes(LABELS.AUTO_BUILD) && !rows.some((e) => e.label && e.label.name === LABELS.AUTO_BUILD)) rows.unshift({ id: 1, event: 'labeled', label: { name: LABELS.AUTO_BUILD }, actor: { login: 'build-admin', type: 'User' }, created_at: '2026-12-01T09:00:00Z' });
        return { stdout: rows.map((e) => JSON.stringify(e)).join('\n'), failure: null, status: null };
      }
      const perm = /^repos\/[^/]+\/[^/]+\/collaborators\/([^/]+)\/permission$/.exec(args[0]);
      if (perm) {
        const p = w.permissions[perm[1]];
        return p === 'down' ? { stdout: null, failure: 'network-failure', status: null } : { stdout: JSON.stringify({ permission: p || 'read' }), failure: null, status: null };
      }
      const pr = /^repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(args[0]);
      if (pr) {
        const s = w.pulls.get(`${pr[1]}#${pr[2]}`);
        if (s === undefined) return { stdout: null, failure: null, status: 404 };
        return s === 'down' ? { stdout: null, failure: 'network-failure', status: null } : { stdout: `${s}\n`, failure: null, status: null };
      }
      throw new Error(`unexpected api call ${args.join(' ')}`);
    },
  };
  return w;
}
// Serves order.js's merged-state read (closedByPullRequestsReferences) for every issue of the world: the issue's state and stateReason, and the closing pull requests.
function serveMergedState(w, { state, reason = null, prs = [] }) {
  const api = w.github.api;
  w.github.api = (args, call) => (/closedByPullRequestsReferences/.test(args.join(' '))
    ? { stdout: JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main' }, issue: { state, stateReason: reason, closedByPullRequestsReferences: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: prs } } } } }), failure: null, status: null }
    : api(args, call));
  return w;
}
const liveClaim = (runId = '2026-11-30T090000-fix-engine-12', host = 'other-host') => ({ runId, claimedAt: new Date(NOW.getTime() - 3600e3).toISOString(), ttlHours: 8760, host });

// #7015: the process data with an issue-body limit of ten characters, for the tests that hand the door a release.
const tinyIssueLimit = (() => {
  const p = structuredClone(shapes.loadProcess());
  [...shapes.routeWorkerSteps(p, 'small').values()].find((s) => s.material && Number.isInteger(s.material.issue)).material.issue = 10;
  return p;
})();

module.exports = { tinyIssueLimit, serveMergedState, world, goodIssue, liveClaim, NOW, SLUG, HOST, CARD, ACCOUNT };
