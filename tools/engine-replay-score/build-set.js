'use strict';
// Builds the replay set's medium items (#7007). Maintainer-side: tools/ does not ship.
// Removal condition: once "New door reasons behind the setting line" has merged, pathRowsOf is replaced by the door's own
// function in the next change to this tool; sets already written stay frozen.
const path = require('node:path');
const { PROTECTED_NAMES } = require('../../plugin/bin/lib/engine/sandbox');
const { matchesAny } = require('../../plugin/bin/lib/engine/paths');
const { scoredFiles } = require('./stamp');
const { mergedFilesOf } = require('./replay-set');
const { parseProjectCard } = require('../../plugin/bin/lib/engine/shapes');
const { TIERS } = require('../../plugin/bin/lib/issues/record-vocabulary');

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
  for (const row of ['screen', 'protected', 'scored']) {
    for (const f of files) {
      if (row === 'screen' ? matchesAny(f, screens) : row === 'protected' ? protectedAt(f) : scored.has(f)) return { row, path: f };
    }
  }
  return null;
}

const testsTouched = (files) => files.filter((f) => f.startsWith('tests/') && f.endsWith('.test.js'));

const REPO = 'thn-inc/claude-tweaks';
const SIZE_LABEL = `size:${TIERS[1]}`;
const QUERY = 'query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){issues(first:100,after:$after,states:CLOSED,labels:["size:medium"],orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{number title body updatedAt labels(first:50){nodes{name}} closedByPullRequestsReferences(first:10,includeClosedPrs:true){nodes{number mergedAt mergeCommit{oid} repository{nameWithOwner}}}}}}}';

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
    if (!p.mergedAt || p.mergedAt >= cutoff || !p.mergeCommit || !p.mergeCommit.oid) continue;
    if (!p.repository || String(p.repository.nameWithOwner).toLowerCase() !== slug.toLowerCase()) continue;
    if (!best || p.mergedAt > best.mergedAt) best = { number: p.number, mergedAt: p.mergedAt, oid: p.mergeCommit.oid };
  }
  return best;
}

function candidatesIn(page, { slug, cutoff }) {
  const out = [];
  for (const i of page.issues) {
    const labels = ((i.labels && i.labels.nodes) || []).map((l) => l.name);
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
  const diff = readGit(git, ['diff', '--no-renames', '--no-ext-diff', '--no-color', base, oid]);
  return { base, diff, files: mergedFilesOf(diff) };
}

// null when the base can run the card's test command; else the why.
function baseCanRun({ git, base }) {
  if (base === null) return 'the merge commit has no parent';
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

module.exports = { gitItem, baseCanRun, pathRowsOf, protectedAt, testsTouched, ROW_WORDS, QUERY, REPO, readPage, closingPull, candidatesIn, cutoffOf };
