'use strict';
// Merge's GitHub calls (#6386): the one place the Merge station, the holds and the answer reader talk to GitHub about a
// pull request, its CI, an issue's events and comments, and a commenter's repository permission. Every call goes through
// `github.api(args, call)` (claim.js's createGithub; `call` is a key of its CALL_PERMISSIONS): this file loads no process module, names no token and builds no host.
//  - A read throws GithubError(what, detail, { status, failure }) when GitHub refused or answered with text that is not
//    JSON; a write returns { ok: true, ... } | { ok: false, detail } and never throws for GitHub's refusal, except a
//    refusal of the credential (GitHub's 401 or the integration 403): `github.api` throws NoCredentialError for it, read
//    or write, and it passes through.
//  - A read's GithubError also carries `planRefusal: true` when it is the plan's 403 on a private repository (`refused`
//    below, #6619); planAllowsNoRules is its one reader.
//  - A paginated read passes `-q '.[]'` (or the array's name) so every item is one JSON value on its own line: the
//    listBranches pattern in claim.js.
//  - A slug is checked with claim.js's rule and every path segment taken from a name is encoded.
const { GithubError, checkSlug, encodePath } = require('./claim');
const { oneLine } = require('./files');
const { leadWithFailures } = require('./failing-output');

const PERMISSIONS = ['admin', 'maintain', 'write', 'triage', 'read', 'none'];

const enc = encodeURIComponent;
// Why a caller-supplied name may not go into a path: GitHub normalizes `.` and `..` segments, so encoding is not enough.
// -> null when the name is fit, else the reason.
// `whole`: the name is one encoded segment (a label), so only the whole name is judged.
function badName(name, { whole = false } = {}) {
  if (typeof name !== 'string' || name === '') return 'is empty';
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'holds a control character';
  if (whole) return name === '.' || name === '..' ? 'is a dot name' : null;
  if (name.split('/').some((p) => p === '' || p === '.' || p === '..')) return 'has an empty, . or .. segment';
  return null;
}
const checkName = (what, kind, name) => {
  const bad = badName(name);
  if (bad) throw new GithubError(what, `the ${kind} ${oneLine(JSON.stringify(name))} ${bad}`);
};

const num = (n) => {
  if (!Number.isInteger(Number(n)) || Number(n) < 1) throw new GithubError('number', `${oneLine(JSON.stringify(n))} is not a positive integer`);
  return Number(n);
};

const failed = (r) => r.failure !== null || r.status !== null;
const why = (r) => oneLine(r.error || r.failure || `HTTP ${r.status}`);
// GitHub's refusal of a rules read on a private repository whose owner's plan has no rulesets (#6619). The plan's name varies
// by owner type. It is read here from gh's full text (`r.error`), not from the error's message: the message is collapsed to 80
// characters (files.oneLine) after gh's own `exited with 1 ` prefix, which cuts the sentence short.
const PLAN_REFUSAL = /Upgrade to GitHub \S+ or make this repository public to enable this feature/;
const refused = (what, r) => {
  const err = new GithubError(what, why(r), { status: r.status, failure: r.failure });
  if (r.status === 403 && PLAN_REFUSAL.test(String(r.error))) err.planRefusal = true;
  return err;
};

function must(github, what, args, call) {
  const r = github.api(args, call);
  if (failed(r)) throw refused(what, r);
  return r.stdout;
}

function json(what, out) {
  try { return JSON.parse(out); } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
}

// One JSON value per non-empty line.
function lines(what, out) {
  return String(out).split('\n').filter((l) => l.trim() !== '').map((l) => {
    const v = json(what, l);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new GithubError(what, 'GitHub answered with an entry that is not an object');
    return v;
  });
}

const obj = (what, v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new GithubError(what, 'GitHub answered with something that is not an object');
  return v;
};

const actor = (u) => (u && typeof u.login === 'string' ? { login: u.login, type: typeof u.type === 'string' ? u.type : null } : null);

// A client that knows its own login (claim.js's createGithub and routeGithub: the hub's token file names it) is asked;
// any other github is read once with `user` and cached.
const viewers = new WeakMap();
function viewerLogin(github, slug) {
  if (typeof github.login === 'function') return github.login(slug);
  if (viewers.has(github)) return viewers.get(github);
  const what = 'the engine\'s own account';
  const j = obj(what, json(what, must(github, what, ['user'], 'read the engine\'s own account')));
  if (typeof j.login !== 'string' || j.login === '') throw new GithubError(what, 'GitHub reported no login');
  viewers.set(github, j.login);
  return j.login;
}

function pullShape(j) {
  return { number: j.number, url: j.html_url || null, headSha: (j.head && j.head.sha) || null, createdAt: j.created_at || null };
}

function findOpenPull(github, slug, branch) {
  checkSlug(slug);
  const what = `open pull request of ${branch} in ${slug}`;
  const [owner] = slug.split('/');
  const list = json(what, must(github, what, [`repos/${slug}/pulls?state=open&head=${enc(`${owner}:${branch}`)}`], 'find an open pull request'));
  if (!Array.isArray(list)) throw new GithubError(what, 'GitHub answered with something that is not a list');
  return list.length === 0 ? null : pullShape(list[0]);
}

function openPull(github, slug, { branch, base, title, body }) {
  checkSlug(slug);
  const r = github.api(['--method', 'POST', `repos/${slug}/pulls`, '-f', `title=${title}`, '-f', `body=${body}`, '-f', `head=${branch}`, '-f', `base=${base}`, '-F', 'draft=false'], 'open a pull request');
  if (failed(r)) return { ok: false, detail: `open pull request: ${why(r)}` };
  let j;
  try { j = JSON.parse(r.stdout); } catch { return { ok: false, detail: 'open pull request: GitHub answered with text that is not JSON' }; }
  if (!j || !Number.isInteger(j.number)) return { ok: false, detail: 'open pull request: GitHub answered without a number' };
  return { ok: true, ...pullShape(j) };
}

function pull(github, slug, n) {
  checkSlug(slug);
  const what = `pull request ${slug}#${n}`;
  const j = obj(what, json(what, must(github, what, [`repos/${slug}/pulls/${num(n)}`], 'read a pull request')));
  if (j.state !== 'open' && j.state !== 'closed') throw new GithubError(what, `GitHub answered with the state ${oneLine(JSON.stringify(j.state))}`);
  const mb = actor(j.merged_by);
  return {
    number: j.number,
    state: j.state,
    merged: j.merged === true,
    mergedBy: mb,
    mergeCommit: typeof j.merge_commit_sha === 'string' && j.merge_commit_sha !== '' ? j.merge_commit_sha : null,
    headSha: (j.head && j.head.sha) || null,
    baseRef: (j.base && j.base.ref) || null,
    mergeable: typeof j.mergeable === 'boolean' ? j.mergeable : null,
    mergeableState: typeof j.mergeable_state === 'string' ? j.mergeable_state : null,
    createdAt: j.created_at || null,
    url: j.html_url || null,
    commits: Number.isInteger(j.commits) ? j.commits : null,
    mergedAt: typeof j.merged_at === 'string' && j.merged_at !== '' ? j.merged_at : null,
  };
}

// Every open pull request of the repository. -> [{ number, headSha, baseSha, baseRef, defaultBranch, title }]: baseRef is the branch
// it merges into (base.ref), defaultBranch the repository's default branch (base.repo.default_branch); a sha, the base ref or the
// default branch is null when GitHub gives none.
function openPulls(github, slug) {
  checkSlug(slug);
  const what = `open pull requests of ${slug}`;
  return lines(what, must(github, what, [`repos/${slug}/pulls?state=open&per_page=100`, '--paginate', '-q', '.[]'], 'list open pull requests')).map((j) => ({
    number: j.number,
    headSha: (j.head && typeof j.head.sha === 'string' && j.head.sha) || null,
    baseSha: (j.base && typeof j.base.sha === 'string' && j.base.sha) || null,
    baseRef: (j.base && typeof j.base.ref === 'string' && j.base.ref) || null,
    defaultBranch: (j.base && j.base.repo && typeof j.base.repo.default_branch === 'string' && j.base.repo.default_branch) || null,
    title: typeof j.title === 'string' ? j.title : '',
  }));
}

// A file as it stands at one commit. -> { text } | null (no such file at that commit: GitHub's 404). A directory, a symlink or a
// file too large for the contents API to inline is a GithubError, as is any other refusal.
function fileAtCommit(github, slug, file, sha) {
  checkSlug(slug);
  const what = `${file} at ${sha} in ${slug}`;
  checkName(what, 'path', file);
  checkName(what, 'commit', sha);
  const r = github.api([`repos/${slug}/contents/${encodePath(file)}?ref=${enc(sha)}`], 'read a file at a commit');
  if (r.status === 404) return null;
  if (failed(r)) throw refused(what, r);
  const j = obj(what, json(what, r.stdout));
  if (j.type !== 'file' || typeof j.content !== 'string' || j.encoding !== 'base64') throw new GithubError(what, 'GitHub answered with something that is not the content of a file');
  return { text: Buffer.from(j.content, 'base64').toString('utf8') };
}

// The first parent of a commit, null for a root commit.
function commitParent(github, slug, sha) {
  checkSlug(slug);
  const what = `commit ${sha} in ${slug}`;
  checkName(what, 'commit', sha);
  const j = obj(what, json(what, must(github, what, [`repos/${slug}/commits/${enc(sha)}`], 'read a commit')));
  const first = Array.isArray(j.parents) ? j.parents[0] : null;
  return first && typeof first.sha === 'string' && first.sha !== '' ? first.sha : null;
}

// A rename lists both its names. Rows are { path, patch, sha } (sha: the file's blob sha, null when absent).
function pullFiles(github, slug, n) {
  checkSlug(slug);
  const what = `files of ${slug}#${n}`;
  const out = [];
  for (const f of lines(what, must(github, what, [`repos/${slug}/pulls/${num(n)}/files`, '--paginate', '-q', '.[]'], 'list the files of a pull request'))) {
    const patch = typeof f.patch === 'string' ? f.patch : '';
    // the blob sha stands for the content when GitHub gives no patch (a binary file, a very large diff)
    const sha = typeof f.sha === 'string' && f.sha !== '' ? f.sha : null;
    out.push({ path: f.filename, patch, sha });
    if (typeof f.previous_filename === 'string' && f.previous_filename !== '') out.push({ path: f.previous_filename, patch, sha });
  }
  return out;
}

function closePull(github, slug, n) {
  checkSlug(slug);
  const r = github.api(['--method', 'PATCH', `repos/${slug}/pulls/${num(n)}`, '-f', 'state=closed'], 'close a pull request');
  return failed(r) ? { ok: false, detail: `close pull request: ${why(r)}` } : { ok: true };
}

// The merge is pinned to `sha`. -> { ok, sha } | { ok: false, conflict: true, detail } (409: the head moved, Build can redo it)
// | { ok: false, refused: true, conflict: false, detail } (405: GitHub will not merge it, such as a required review or check,
// which Build cannot fix) | { ok: false, conflict: false, detail } (any other failure). Every failure carries `refusal`: true when
// GitHub itself answered and did not merge (a 4xx, or a 200 whose body says merged is not true), false for a transport failure,
// a 5xx, a 401, 403 or 429 (a credential or a rate limit: a later call may go through), and a 200 whose body cannot be read or
// says merged with no sha (the merge may have gone through).
function squashMerge(github, slug, n, { sha, title }) {
  checkSlug(slug);
  const r = github.api(['--method', 'PUT', `repos/${slug}/pulls/${num(n)}/merge`, '-f', 'merge_method=squash', '-f', `sha=${sha}`, '-f', `commit_title=${title}`], 'squash merge a pull request');
  if (failed(r)) {
    const said = (code) => r.status === code || new RegExp(`\\bHTTP ${code}\\b`).test(String(r.error || ''));
    const m = /\bHTTP (\d{3})\b/.exec(String(r.error || ''));
    const status = Number.isInteger(r.status) ? r.status : m ? Number(m[1]) : null;
    const refusal = status !== null && status >= 400 && status < 500 && ![401, 403, 429].includes(status);
    // 409: the head moved (Build can redo it). 405: GitHub will not merge it (a required review or check): Build cannot fix that.
    return { ok: false, ...(said(405) ? { refused: true } : {}), conflict: said(409) && !said(405), refusal, detail: `merge: ${why(r)}` };
  }
  let j = null;
  try { j = JSON.parse(r.stdout); } catch { /* handled below */ }
  // a 200 whose body cannot be read is no refusal: the merge may have gone through, and the caller reads the pull request back
  const said = j !== null && typeof j === 'object';
  if (!said || j.merged !== true || typeof j.sha !== 'string') return { ok: false, conflict: false, refusal: said && j.merged !== true, detail: `merge: ${oneLine((said && j.message) || 'GitHub did not report the merge')}` };
  return { ok: true, sha: j.sha };
}

function runsFor(github, slug, { workflow, headSha }) {
  checkSlug(slug);
  const what = `runs of ${workflow} for ${headSha} in ${slug}`;
  checkName(what, 'workflow', workflow);
  const j = obj(what, json(what, must(github, what, [`repos/${slug}/actions/workflows/${enc(workflow)}/runs?head_sha=${enc(headSha)}&per_page=100`], 'find the CI runs of a commit')));
  if (!Array.isArray(j.workflow_runs)) throw new GithubError(what, 'GitHub answered without a run list');
  return j.workflow_runs.map((r) => ({ id: r.id, event: r.event, status: r.status, conclusion: r.conclusion || null, headSha: r.head_sha, createdAt: r.created_at }));
}

function jobsOf(github, slug, runId) {
  checkSlug(slug);
  const what = `jobs of run ${runId} in ${slug}`;
  return lines(what, must(github, what, [`repos/${slug}/actions/runs/${num(runId)}/jobs`, '--paginate', '-q', '.jobs[]'], 'read the result of a named job'))
    .map((j) => ({ id: j.id, name: j.name, status: j.status, conclusion: j.conclusion || null }));
}

// A job's log of at most `max` characters, terminal escapes stripped: the failure blocks lead when there are any, else the
// last `max` characters; a failed read is the empty string (the log is a help, not a fact).
// gh refuses a log with escape sequences unless told otherwise; a gh too old to know the flag is asked again without it.
function jobLog(github, slug, jobId, max) {
  checkSlug(slug);
  const p = `repos/${slug}/actions/jobs/${num(jobId)}/logs`;
  let r = github.api(['--allow-escape-sequences', p], 'read the output of a failing job');
  if (failed(r) && /unknown flag|unknown shorthand flag/i.test(String(r.error || ''))) r = github.api([p], 'read the output of a failing job');
  if (failed(r) || typeof r.stdout !== 'string') return '';
  const text = r.stdout.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b/g, '');
  if (!(max > 0)) return '';
  let led = null;
  try {
    led = leadWithFailures(text, max);
  } catch { /* the lead is a help: the tail cut below stands in */ }
  if (led !== null) return led;
  return text.length > max ? text.slice(-max) : text;
}

function branchHead(github, slug, branch) {
  checkSlug(slug);
  const what = `head of ${branch} in ${slug}`;
  checkName(what, 'branch', branch);
  const j = obj(what, json(what, must(github, what, [`repos/${slug}/git/ref/heads/${encodePath(branch)}`], 'read a branch head')));
  if (!j.object || typeof j.object.sha !== 'string') throw new GithubError(what, 'GitHub answered without a sha');
  return j.object.sha;
}

// A branch that is already gone is deleted.
function deleteBranch(github, slug, branch) {
  checkSlug(slug);
  const bad = badName(branch);
  if (bad) return { ok: false, detail: `delete branch: the branch ${oneLine(JSON.stringify(branch))} ${bad}` };
  const r = github.api(['--method', 'DELETE', `repos/${slug}/git/refs/heads/${encodePath(branch)}`], 'delete a branch');
  if (!failed(r)) return { ok: true };
  if (r.status === 404 || (r.status === 422 && /Reference does not exist/i.test(String(r.error || '')))) return { ok: true };
  return { ok: false, detail: `delete branch ${branch}: ${why(r)}` };
}

function issueEvents(github, slug, n) {
  checkSlug(slug);
  const what = `events of ${slug}#${n}`;
  return lines(what, must(github, what, [`repos/${slug}/issues/${num(n)}/events`, '--paginate', '-q', '.[]'], 'read the history of an issue'))
    .map((e) => ({
      id: e.id, event: e.event, label: e.label && typeof e.label.name === 'string' ? e.label.name : null, actor: actor(e.actor), createdAt: e.created_at,
      ...(typeof e.commit_id === 'string' && e.commit_id !== '' ? { commitId: e.commit_id } : {}),
    }));
}

// The latest `closed` row of issueEvents' rows (the highest id), or null.
const lastClosed = (events) => events.filter((e) => e.event === 'closed').reduce((a, b) => (a === null || (b.id || 0) > (a.id || 0) ? b : a), null);

// The number of the pull request that merged as commit `sha`, or null when none did; a failed read throws.
function mergedAs(github, slug, sha) {
  const what = `pull requests of commit ${sha} in ${slug}`;
  const list = json(what, must(github, what, [`repos/${slug}/commits/${enc(sha)}/pulls`], 'find the pull request of a commit'));
  if (!Array.isArray(list)) throw new GithubError(what, 'GitHub answered with something that is not a list');
  const hit = list.find((p) => p && p.merge_commit_sha === sha && Number.isInteger(p.number));
  return hit ? hit.number : null;
}

const CLOSING_PULLS_QUERY = 'query($owner:String!,$name:String!,$number:Int!,$after:String){ repository(owner:$owner,name:$name){ issue(number:$number){ closedByPullRequestsReferences(first:50, after:$after, includeClosedPrs:false){ pageInfo{ hasNextPage endCursor } nodes{ number headRefName headRefOid headRepository{ nameWithOwner } } } } } }';

// The open pull requests that close issue `issue`, in GitHub's order, every page: [{ number, headRefName, headSha, headRepo }]
// (headRepo null when the head repository is gone). A refusal, a GraphQL error or an answer without the issue throws.
function closingPulls(github, slug, issue) {
  const what = `pull requests that close issue ${issue} of ${slug}`;
  checkSlug(slug);
  const [owner, name] = slug.split('/');
  const found = [];
  let cursor = null;
  for (;;) {
    const r = github.api(['graphql', '-f', `query=${CLOSING_PULLS_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${num(issue)}`, ...(cursor === null ? [] : ['-f', `after=${cursor}`])], 'find the pull requests that close an issue');
    if (failed(r)) throw refused(what, r);
    const page = json(what, r.stdout);
    if (page === null || typeof page !== 'object' || Array.isArray(page)) throw new GithubError(what, 'GitHub answered with something that is not an object');
    const errors = Array.isArray(page.errors) ? page.errors : [];
    if (errors.length) throw new GithubError(what, oneLine(errors.map((e) => (e && e.message) || 'an error').join('; ')));
    const list = page.data && page.data.repository && page.data.repository.issue && page.data.repository.issue.closedByPullRequestsReferences;
    if (!list || !Array.isArray(list.nodes)) throw new GithubError(what, 'GitHub answered without the issue or its closing pull requests');
    for (const n of list.nodes) {
      if (!n || !Number.isInteger(n.number) || typeof n.headRefName !== 'string' || typeof n.headRefOid !== 'string') throw new GithubError(what, 'GitHub answered with a pull request that lacks its number, branch or head commit');
      found.push({ number: n.number, headRefName: n.headRefName, headSha: n.headRefOid, headRepo: n.headRepository && typeof n.headRepository.nameWithOwner === 'string' ? n.headRepository.nameWithOwner : null });
    }
    const info = list.pageInfo;
    if (!info || info.hasNextPage !== true) return found;
    // a page that says there is more with no new cursor would be read again for ever
    if (typeof info.endCursor !== 'string' || info.endCursor === '' || info.endCursor === cursor) throw new GithubError(what, 'GitHub said there are more closing pull requests without a cursor to read them');
    cursor = info.endCursor;
  }
}

// The pull request that closed issue `n`: the one whose merge commit is the commit on the issue's last `closed` event that
// carries one. null when no such event or no pull request merged as that commit; a failed read throws.
function closingPull(github, slug, n) {
  checkSlug(slug);
  const last = lastClosed(issueEvents(github, slug, n).filter((e) => e.event === 'closed' && e.commitId));
  return last === null ? null : mergedAs(github, slug, last.commitId);
}

// The issue's latest close, when a pull request merged as its commit: { number, commitId }. null when the latest close carries
// no commit or no pull request merged as it (a close by hand, even after an earlier merge closed the issue); a failed read throws.
function lastCloseMerge(github, slug, n) {
  checkSlug(slug);
  const last = lastClosed(issueEvents(github, slug, n));
  if (last === null || !last.commitId) return null;
  const number = mergedAs(github, slug, last.commitId);
  return number === null ? null : { number, commitId: last.commitId };
}

// A pull request's unified diff, cut to `max` bytes. -> { text, cut }
function pullDiff(github, slug, n, max) {
  checkSlug(slug);
  const what = `diff of ${slug}#${n}`;
  if (!Number.isInteger(max) || max < 0) throw new GithubError(what, `the cap ${oneLine(JSON.stringify(max))} is not a non-negative integer`);
  const out = String(must(github, what, [`repos/${slug}/pulls/${num(n)}`, '-H', 'Accept: application/vnd.github.diff'], 'read the diff of a pull request'));
  const buf = Buffer.from(out);
  if (buf.length <= max) return { text: out, cut: false };
  // a cut inside a multi-byte character backs up to that character's first byte (a continuation byte is 10xxxxxx)
  let end = max;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return { text: buf.subarray(0, end).toString(), cut: true };
}

// A one-file change as a pull request: a new branch off `base`, the file rewritten by `edit(text)` (null or the same text is
// no change), one commit, one pull request. An open pull request on `branch` is returned as it is and nothing is written.
// A failed read or write throws a GithubError; a branch left behind by a failure is picked up by the next call.
function proposeFileChange(github, slug, { base, branch, path: file, edit, message, title, body }) {
  checkSlug(slug);
  const what = `file change ${file} on ${branch} in ${slug}`;
  checkName(what, 'branch', branch);
  checkName(what, 'base branch', base);
  checkName(what, 'path', file);
  for (const [kind, name] of [['branch', branch], ['base branch', base]]) {
    if (name.startsWith('-')) throw new GithubError(what, `the ${kind} ${oneLine(JSON.stringify(name))} starts with -`);
  }
  const open = findOpenPull(github, slug, branch);
  if (open) return { pr: open.number, url: open.url, reused: true };
  const baseSha = branchHead(github, slug, base);
  const made = github.api(['--method', 'POST', `repos/${slug}/git/refs`, '-f', `ref=refs/heads/${branch}`, '-f', `sha=${baseSha}`], 'create a branch');
  let existed = false;
  if (failed(made)) {
    // 422 means both "already exists" and a ruleset refusal: only a re-read of the branch tells them apart
    if (made.status !== 422 && !/\bHTTP 422\b/.test(String(made.error || ''))) throw refused(what, made);
    try { branchHead(github, slug, branch); } catch (err) {
      if (err && err.name === 'NoCredentialError') throw err;
      throw refused(what, made);
    }
    existed = true;
  }
  const at = `repos/${slug}/contents/${encodePath(file)}`;
  const readAt = (ref) => {
    const r = obj(what, json(what, must(github, what, [`${at}?ref=${enc(ref)}`], 'read a file on a branch')));
    if (typeof r.sha !== 'string' || typeof r.content !== 'string') throw new GithubError(what, 'GitHub answered without the file content');
    return { sha: r.sha, text: Buffer.from(r.content, 'base64').toString('utf8') };
  };
  const noChange = () => {
    const gone = deleteBranch(github, slug, branch);
    throw new GithubError('propose file change', `no change to ${file}${gone.ok ? '' : ` (${gone.detail})`}`);
  };
  const onBranch = readAt(branch);
  let next;
  let committed = false;
  if (existed) {
    // a branch left by an earlier call may already hold the change: judge "no change" against the base file, never the branch file
    const baseText = readAt(base).text;
    next = edit(baseText);
    if (next === null || next === baseText) noChange();
    committed = onBranch.text === next;
  } else {
    next = edit(onBranch.text);
    if (next === null || next === onBranch.text) noChange();
  }
  if (!committed) {
    const put = github.api(['--method', 'PUT', at, '-f', `message=${message}`, '-f', `content=${Buffer.from(next, 'utf8').toString('base64')}`, '-f', `sha=${onBranch.sha}`, '-f', `branch=${branch}`], 'write a file on a branch');
    if (failed(put)) throw refused(what, put);
  }
  const pr = openPull(github, slug, { branch, base, title, body });
  if (!pr.ok) throw new GithubError(what, pr.detail);
  return { pr: pr.number, url: pr.url, reused: false };
}

// The GitHub App a comment was posted through (performed_via_github_app) -> { slug, permissions } | null.
const appOf = (a) => (a && typeof a === 'object' && typeof a.slug === 'string' && a.slug !== '' && a.permissions && typeof a.permissions === 'object' && !Array.isArray(a.permissions)
  ? { slug: a.slug, permissions: a.permissions }
  : null);

// Comments with an id above `after`, in id order. `createdAt` and `updatedAt` are GitHub's own times (null when absent):
// a comment whose two differ was edited after it was posted, by its author or by anyone with write access. `app` is the App
// the comment was posted through (appOf), null when none.
function comments(github, slug, n, { after = 0 } = {}) {
  checkSlug(slug);
  const what = `comments of ${slug}#${n}`;
  const time = (v) => (typeof v === 'string' && v !== '' ? v : null);
  return lines(what, must(github, what, [`repos/${slug}/issues/${num(n)}/comments`, '--paginate', '-q', '.[]'], 'read the comments of an issue'))
    .filter((c) => c.id > after)
    .sort((a, b) => a.id - b.id)
    .map((c) => {
      const u = actor(c.user);
      return {
        id: c.id, login: u ? u.login : null, type: u ? u.type : null, body: typeof c.body === 'string' ? c.body : '',
        createdAt: time(c.created_at), updatedAt: time(c.updated_at), app: appOf(c.performed_via_github_app),
      };
    });
}

function postComment(github, slug, n, body) {
  checkSlug(slug);
  const r = github.api(['--method', 'POST', `repos/${slug}/issues/${num(n)}/comments`, '-f', `body=${body}`], 'comment on an issue');
  if (failed(r)) return { ok: false, detail: `comment: ${why(r)}` };
  let id = null;
  try { const j = JSON.parse(r.stdout); if (j && Number.isInteger(j.id)) id = j.id; } catch { /* posted; no id to report */ }
  return { ok: true, id };
}

function editComment(github, slug, id, body) {
  checkSlug(slug);
  const r = github.api(['--method', 'PATCH', `repos/${slug}/issues/comments/${num(id)}`, '-f', `body=${body}`], 'edit a comment');
  if (failed(r)) return { ok: false, detail: `edit comment: ${why(r)}` };
  return { ok: true };
}

function removeLabel(github, slug, n, label) {
  checkSlug(slug);
  const bad = badName(label, { whole: true });
  if (bad) return { ok: false, detail: `remove label: the label ${oneLine(JSON.stringify(label))} ${bad}` };
  const r = github.api(['--method', 'DELETE', `repos/${slug}/issues/${num(n)}/labels/${enc(label)}`], 'remove a label');
  if (!failed(r) || r.status === 404) return { ok: true };
  return { ok: false, detail: `remove label ${label}: ${why(r)}` };
}

function reopenIssue(github, slug, n) {
  checkSlug(slug);
  const r = github.api(['--method', 'PATCH', `repos/${slug}/issues/${num(n)}`, '-f', 'state=open'], 'reopen an issue');
  return failed(r) ? { ok: false, detail: `reopen issue: ${why(r)}` } : { ok: true };
}

function addLabel(github, slug, n, label) {
  checkSlug(slug);
  const bad = badName(label, { whole: true });
  if (bad) return { ok: false, detail: `add label: the label ${oneLine(JSON.stringify(label))} ${bad}` };
  const r = github.api(['--method', 'POST', `repos/${slug}/issues/${num(n)}/labels`, '-f', `labels[]=${label}`], 'add a label');
  return failed(r) ? { ok: false, detail: `add label ${label}: ${why(r)}` } : { ok: true };
}

// Fails closed: any failure, non-JSON, missing field or unknown value is null. `permission` folds `maintain` into
// `write`, so `role_name` names the maintain role. `throwOnRefusal` (engine check, #6458): a call GitHub refuses or does
// not answer throws GithubError with the status instead; an answer that is not a permission is still null.
function permissionOf(github, slug, login, { throwOnRefusal = false } = {}) {
  checkSlug(slug);
  if (badName(login)) return null;
  const r = github.api([`repos/${slug}/collaborators/${enc(login)}/permission`], 'read a commenter\'s permission');
  if (failed(r)) {
    if (throwOnRefusal) throw refused(`permission of ${login} in ${slug}`, r);
    return null;
  }
  let j;
  try { j = JSON.parse(r.stdout); } catch { return null; }
  if (!j || typeof j.permission !== 'string' || !PERMISSIONS.includes(j.permission)) return null;
  if (j.permission === 'write' && j.role_name === 'maintain') return 'maintain';
  return j.permission;
}

// `engine check`'s identity reads (#6458): what the token sees and the rules GitHub applies to a branch. Each is a read;
// a failed one throws GithubError with the status.

// The `full_name` of every repository the installation token can see.
function visibleRepositories(github) {
  const what = 'the repositories the token can see';
  return lines(what, must(github, what, ['installation/repositories?per_page=100', '--paginate', '-q', '.repositories[]'], 'list the repositories a token sees'))
    .map((r) => r.full_name).filter((n) => typeof n === 'string');
}

// The rules GitHub applies to `branch`, from every ruleset that targets it. -> [{ type, parameters, rulesetId }]
function branchRules(github, slug, branch) {
  checkSlug(slug);
  const what = `rules of ${branch} in ${slug}`;
  checkName(what, 'branch', branch);
  return lines(what, must(github, what, [`repos/${slug}/rules/branches/${encodePath(branch)}?per_page=100`, '--paginate', '-q', '.[]'], 'read the rules of a branch'))
    .map((r) => ({
      type: typeof r.type === 'string' ? r.type : String(r.type),
      parameters: r.parameters && typeof r.parameters === 'object' ? r.parameters : {},
      rulesetId: Number.isInteger(r.ruleset_id) ? r.ruleset_id : null,
    }));
}

// Whether `err`, thrown by a rules read, is that plan refusal on a private repository: a repository whose plan has no rulesets
// holds none, so nothing there refuses the engine. False with no call unless `err` is a 403 GithubError that `refused` flagged
// as the plan's message; then one read of the repository's visibility, since the same message on a public repository is a
// fault. A failed read throws.
function planAllowsNoRules(github, slug, err) {
  if (!(err instanceof Error && err.name === 'GithubError' && err.status === 403 && err.planRefusal === true)) return false;
  checkSlug(slug);
  const what = `the visibility of ${slug}`;
  const out = String(must(github, what, [`repos/${slug}`, '-q', '.private'], 'read the repository')).trim();
  if (out !== 'true' && out !== 'false') throw new GithubError(what, 'GitHub reported no visibility');
  return out === 'true';
}

// Whether GitHub reads `branch` as protected (older-style protection or a ruleset); a branch that does not exist is not.
function branchProtected(github, slug, branch) {
  checkSlug(slug);
  const what = `branch ${branch} in ${slug}`;
  checkName(what, 'branch', branch);
  const r = github.api([`repos/${slug}/branches/${encodePath(branch)}`], 'read a branch');
  if (failed(r)) {
    if (r.status === 404) return false;
    throw refused(what, r);
  }
  return obj(what, json(what, r.stdout)).protected === true;
}

const BYPASS_MODES = new Set(['always', 'pull_requests_only', 'never']);
// Whether the token's own identity may bypass ruleset `id`: a missing or unknown answer is `never`.
function rulesetBypass(github, slug, id) {
  checkSlug(slug);
  const what = `ruleset ${id} in ${slug}`;
  const j = obj(what, json(what, must(github, what, [`repos/${slug}/rulesets/${num(id)}`], 'read a ruleset')));
  return BYPASS_MODES.has(j.current_user_can_bypass) ? j.current_user_can_bypass : 'never';
}

// Whether `actor` is the engine's own identity in `slug`: the client's answer; a client with no isEngine is a defect.
function isEngine(github, slug, actor) {
  if (typeof github.isEngine !== 'function') throw new TypeError('github.isEngine is not a function');
  return github.isEngine(actor, slug);
}

// The same question for a loop over many actors: a predicate bound to one read of the engine's login and identity source.
// A client with no engineMatcher is a defect.
function engineMatcher(github, slug) {
  if (typeof github.engineMatcher !== 'function') throw new TypeError('github.engineMatcher is not a function');
  return github.engineMatcher(slug);
}

module.exports = {
  isEngine, engineMatcher, visibleRepositories, branchRules, planAllowsNoRules, branchProtected, rulesetBypass,
  must, json, viewerLogin, findOpenPull, openPull, pull, openPulls, fileAtCommit, commitParent, pullFiles, closePull, squashMerge, runsFor, jobsOf, jobLog,
  branchHead, deleteBranch, issueEvents, lastClosed, closingPull, closingPulls, lastCloseMerge, pullDiff, proposeFileChange, comments, postComment, editComment, removeLabel, reopenIssue, addLabel, permissionOf,
};
