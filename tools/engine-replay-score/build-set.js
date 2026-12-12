'use strict';
// Builds the replay set's medium items (#7007). Maintainer-side: tools/ does not ship.
// Removal condition: once "New door reasons behind the setting line" has merged, pathRowsOf is replaced by the door's own
// function in the next change to this tool; sets already written stay frozen.
const nodeFs = require('node:fs');
const path = require('node:path');
const { PROTECTED_NAMES } = require('../../plugin/bin/lib/engine/sandbox');
const { matchesAny } = require('../../plugin/bin/lib/engine/paths');
const { scoredFiles } = require('./stamp');
const { mergedFilesOf } = require('./replay-set');
const { parseProjectCard } = require('../../plugin/bin/lib/engine/shapes');
const { TIERS } = require('../../plugin/bin/lib/issues/record-vocabulary');
const { keyFilesOf } = require('../../plugin/bin/lib/engine/door');
const { writeFileAtomic } = require('../../plugin/bin/lib/atomic-write');

const CHECKOUT = path.resolve(__dirname, '..', '..');
const ROW_WORDS = Object.freeze({ screen: 'a screen path', protected: 'a path no worker may write', scored: 'a scored file' });

// A name of PROTECTED_NAMES equal to p, or a leading, inner or trailing run of whole segments of it.
function protectedAt(p) {
  const segs = String(p).split('/').filter(Boolean);
  return PROTECTED_NAMES.some((name) => {
    const n = name.split('/');
    for (let i = 0; i + n.length <= segs.length; i += 1) {
      if (n.every((s, k) => segs[i + k] === s)) return true;
    }
    return false;
  });
}

// The scored set is read from disk once, on first use.
let scoredSet = null;
const scoredOnce = () => (scoredSet = scoredSet || new Set(scoredFiles(CHECKOUT)));

// The first failing row in the order screen, protected, scored, files in the order given; null when none fails.
function pathRowsOf({ files, card }) {
  const scored = scoredOnce();
  const screens = (card && card.screens) || [];
  const tests = {
    screen: (f) => matchesAny(f, screens),
    protected: protectedAt,
    scored: (f) => scored.has(f),
  };
  for (const row of ['screen', 'protected', 'scored']) {
    const hit = files.find(tests[row]);
    if (hit !== undefined) return { row, path: hit };
  }
  return null;
}

const testsTouched = (files) => files.filter((f) => f.startsWith('tests/') && f.endsWith('.test.js'));

const REPO = 'thn-inc/claude-tweaks';
const SIZE_LABEL = `size:${TIERS[1]}`;
// The server-side label filter is SIZE_LABEL itself, so it and candidatesIn's check cannot drift apart. first:10 closing
// pull requests per issue: an issue closed by more than ten is not expected; closingPull takes the latest of those read.
const QUERY = 'query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){issues(first:100,after:$after,states:CLOSED,labels:["' + SIZE_LABEL + '"],orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{number title body updatedAt labels(first:50){nodes{name}} closedByPullRequestsReferences(first:10,includeClosedPrs:true){nodes{number mergedAt mergeCommit{oid} repository{nameWithOwner}}}}}}}';

const cutoffOf = (before) => `${before}T00:00:00Z`;

// One page of closed size:medium issues. gh(args) -> stdout; any failure is "the GitHub read failed: ...".
function readPage({ gh, slug, after }) {
  const [owner, name] = slug.split('/');
  try {
    const args = ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, ...(after ? ['-f', `after=${after}`] : [])];
    const body = JSON.parse(gh(args));
    if (body && Array.isArray(body.errors) && body.errors[0] && body.errors[0].message) throw new Error(body.errors[0].message);
    const issues = body.data.repository.issues;
    return { issues: issues.nodes, hasNextPage: issues.pageInfo.hasNextPage, endCursor: issues.pageInfo.endCursor };
  } catch (err) {
    throw new Error(`the GitHub read failed: ${err && err.message ? err.message : err}`, { cause: err });
  }
}

// The latest pull of slug merged before cutoff and carrying a merge commit; null when none. ISO UTC strings compare as text.
function closingPull(issue, { slug, cutoff }) {
  let best = null;
  for (const p of (issue.closedByPullRequestsReferences && issue.closedByPullRequestsReferences.nodes) || []) {
    if (!p || !p.mergedAt || p.mergedAt >= cutoff || !p.mergeCommit || !p.mergeCommit.oid) continue;
    if (!p.repository || String(p.repository.nameWithOwner).toLowerCase() !== slug.toLowerCase()) continue;
    if (!best || p.mergedAt > best.mergedAt) best = { number: p.number, mergedAt: p.mergedAt, oid: p.mergeCommit.oid };
  }
  return best;
}

function candidatesIn(page, { slug, cutoff }) {
  const out = [];
  for (const i of page.issues) {
    if (!i) continue;
    const labels = ((i.labels && i.labels.nodes) || []).filter(Boolean).map((l) => l.name);
    if (!labels.includes(SIZE_LABEL)) continue;
    const pull = closingPull(i, { slug, cutoff });
    if (pull) out.push({ number: i.number, title: i.title, body: i.body, labels, updatedAt: i.updatedAt, pull });
  }
  return out;
}

// git(args) -> stdout in the checkout. A failed read is "the git read failed: ...".
function readGit(git, args) {
  try { return String(git(args)); } catch (err) {
    throw new Error(`the git read failed: ${err && err.message ? err.message : err}`, { cause: err });
  }
}

// The merge commit's first parent, its diff and the files of that diff. A merge commit with no parent has base null.
function gitItem({ git, oid }) {
  readGit(git, ['cat-file', '-e', `${oid}^{commit}`]);
  let base = '';
  try { base = String(git(['rev-parse', '--verify', '--quiet', `${oid}^1`])).trim(); } catch (err) {
    // --verify --quiet exits 1 with no output when there is no such parent; any other failure is a failed read.
    if (!err || err.status !== 1) throw new Error(`the git read failed: ${err && err.message ? err.message : err}`, { cause: err });
  }
  if (!base) return { base: null, diff: null, files: [] };
  // The a/ and b/ prefixes are pinned: a diff.noprefix=true config would leave mergedFilesOf no paths to read.
  const diff = readGit(git, ['diff', '--no-renames', '--no-ext-diff', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', base, oid]);
  return { base, diff, files: mergedFilesOf(diff) };
}

const NO_PARENT = 'the merge commit has no parent';

// null when the base can run the card's test command; else the why.
function baseCanRun({ git, base }) {
  if (base === null) return NO_PARENT;
  const exists = (p) => readGit(git, ['ls-tree', base, '--', p]).split('\n').some((l) => /^\S+ blob /.test(l));
  const card = '.claude-tweaks/project-card.yml';
  if (!exists(card)) return 'the project card is missing at the base';
  const cardText = readGit(git, ['show', `${base}:${card}`]);
  let parsed;
  try { parsed = parseProjectCard(cardText); } catch (_) { return 'the project card does not parse at the base'; }
  const affected = parsed && parsed.tests && parsed.tests.affected;
  if (typeof affected !== 'string' || !affected.trim()) return 'the project card has no tests.affected at the base';
  const excludes = [...affected.matchAll(/--exclude-from\s+(\S+)/g)].map((m) => m[1]);
  for (const p of excludes) if (!exists(p)) return `${p} is missing at the base`;
  if (excludes.length) {
    const runner = 'tools/run-tests.js';
    if (!exists(runner)) return `${runner} is missing at the base`;
    if (!readGit(git, ['show', `${base}:${runner}`]).includes('--exclude-from')) return `${runner} has no --exclude-from at the base`;
  }
  return null;
}

// Writes one item folder into .<n>.tmp beside it and renames it into place; an existing folder is never touched.
function writeItem({ setDir, number, files, fs = nodeFs }) {
  const final = path.join(setDir, String(number));
  if (fs.existsSync(final)) return 'kept';
  const tmp = path.join(setDir, `.${number}.tmp`);
  fs.rmSync(tmp, { recursive: true, force: true });
  try {
    fs.mkdirSync(tmp, { recursive: true });
    for (const name of ['issue.md', 'base', 'merged.diff', 'size']) fs.writeFileSync(path.join(tmp, name), files[name]);
    fs.renameSync(tmp, final);
  } catch (err) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* best effort */ }
    throw err;
  }
  return 'written';
}

const CARD_ARGS = ['api', `repos/${REPO}/contents/.claude-tweaks/project-card.yml`, '-H', 'Accept: application/vnd.github.raw'];
const messageOf = (err) => (err && err.message ? err.message : String(err));

// The four checks over every candidate, newest merge first, until count qualify; then rule.json.
// root is accepted but unused: the scored set is this checkout's own (pathRowsOf).
function buildSet({ setDir, before, count, gh, git, root, now, fs = nodeFs }) {
  const chosen = [];
  const leftOut = [];
  let card;
  try { card = parseProjectCard(String(gh(CARD_ARGS))); } catch (err) {
    return { code: 1, chosen, leftOut, error: `the project card at main could not be read: ${messageOf(err)}` };
  }
  const cutoff = cutoffOf(before);
  const byNumber = new Map();
  try {
    let after = null;
    for (;;) {
      const page = readPage({ gh, slug: REPO, after });
      for (const c of candidatesIn(page, { slug: REPO, cutoff })) if (!byNumber.has(c.number)) byNumber.set(c.number, c);
      if (!page.hasNextPage) break;
      if (!page.endCursor || page.endCursor === after) throw new Error('the GitHub read failed: a page has a next page but its cursor did not move');
      after = page.endCursor;
    }
  } catch (err) { return { code: 1, chosen, leftOut, error: messageOf(err) }; }
  const sorted = [...byNumber.values()].sort((a, b) => (a.pull.mergedAt === b.pull.mergedAt ? b.number - a.number : a.pull.mergedAt < b.pull.mergedAt ? 1 : -1));
  // Select first (checks 1-3, every git read), then write: a read that fails mid-scan writes nothing.
  const picked = [];
  try {
    for (const c of sorted) {
      if (picked.length >= count) break;
      const body = c.body || '';
      const keyFiles = keyFilesOf({ body, labels: c.labels });
      const item = gitItem({ git, oid: c.pull.oid });
      if (item.base === null) { leftOut.push({ number: c.number, why: `its base cannot run the card's test command: ${NO_PARENT}` }); continue; }
      // The rows are applied to the merged change's files too, not only the key files the door reads: the plan check applies
      // the same rows to the files a plan names, and would give such an item back at Plan (the spec's Gotchas).
      const row = pathRowsOf({ files: [...new Set([...keyFiles, ...item.files])], card });
      if (row) { leftOut.push({ number: c.number, why: `${ROW_WORDS[row.row]}: ${row.path}` }); continue; }
      const tests = testsTouched(item.files);
      if (!tests.length) { leftOut.push({ number: c.number, why: 'touches no tests' }); continue; }
      const why = baseCanRun({ git, base: item.base });
      if (why) { leftOut.push({ number: c.number, why: `its base cannot run the card's test command: ${why}` }); continue; }
      picked.push({ c, body, keyFiles, item, tests });
    }
  } catch (err) { return { code: 1, chosen, leftOut, error: messageOf(err) }; }
  // The set is frozen once built: an item folder already in it that this run does not choose (the rule's inputs changed on
  // GitHub or in this checkout since) means a fresh replay set, never an extra folder beside the old one.
  const pickedNumbers = new Set(picked.map((p) => p.c.number));
  let present;
  try { present = fs.readdirSync(setDir).filter((n) => /^[1-9]\d*$/.test(n) && fs.statSync(path.join(setDir, n)).isDirectory()); } catch (err) {
    return { code: 1, chosen, leftOut, error: `the replay set could not be read: ${messageOf(err)}` };
  }
  const dropped = present.map(Number).filter((n) => !pickedNumbers.has(n)).sort((a, b) => a - b);
  if (dropped.length) {
    return { code: 1, chosen, leftOut, error: `the set holds ${dropped.map((n) => '#' + n).join(', ')}, which this run's rule no longer chooses: the set is frozen once built, so a changed answer means a fresh replay set` };
  }
  let failedWrite = false;
  for (const { c, body, keyFiles, item, tests } of picked) {
    let outcome;
    try {
      outcome = writeItem({ setDir, number: c.number, fs, files: { 'issue.md': `# ${c.title}\n${body}`, base: `${item.base}\n`, 'merged.diff': item.diff, size: 'medium\n' } });
    } catch (err) {
      failedWrite = true;
      leftOut.push({ number: c.number, why: `its folder could not be written: ${messageOf(err)}` });
      break;
    }
    chosen.push({ number: c.number, mergedAt: c.pull.mergedAt, pull: c.pull.number, keyFiles: keyFiles.length, tests: tests.length, outcome });
  }
  const rule = { before, count, run: now().toISOString().slice(0, 10), chosen: chosen.map((r) => r.number) };
  try {
    writeFileAtomic(path.join(setDir, 'rule.json'), `${JSON.stringify(rule, null, 2)}\n`, { writeFile: fs.writeFileSync, rename: fs.renameSync, unlink: fs.unlinkSync });
  } catch (err) { return { code: 1, chosen, leftOut, error: `rule.json could not be written: ${messageOf(err)}` }; }
  return { code: chosen.length === count && !failedWrite ? 0 : 1, chosen, leftOut, error: null };
}

// 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st ...
function ordinal(n) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th';
  return `${n}${suffix}`;
}

function renderList({ before, count, chosen, leftOut }) {
  const lines = [`the replay set's medium items, by the rule fixed on ${before}: ${chosen.length} of ${count} found`];
  for (const r of chosen) {
    const outcome = r.outcome === 'kept' ? 'kept, already in the set' : 'written';
    lines.push(`  #${r.number}  merged ${r.mergedAt.slice(0, 10)} by #${r.pull}  key files ${r.keyFiles}  tests touched ${r.tests}  ${outcome}`);
  }
  if (leftOut.length) {
    lines.push(chosen.length >= count ? `left out, merged after the ${ordinal(count)} item:` : 'left out:');
    for (const l of leftOut) lines.push(`  #${l.number}  ${l.why}`);
  }
  lines.push('Keep the set under version control: git -C <replay set> add -A, then git -C <replay set> commit');
  return `${lines.join('\n')}\n`;
}

module.exports = { buildSet, writeItem, renderList, ordinal, gitItem, baseCanRun, pathRowsOf, protectedAt, testsTouched, ROW_WORDS, QUERY, REPO, readPage, closingPull, candidatesIn, cutoffOf };
