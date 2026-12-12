'use strict';
// The door (#7012, the design's third rule "One door, one code"): one verdict per item in the line, deciding whether
// the engine builds it (route `small`), the session lane builds it (with a reason) or it waits.
//  - verdict(facts, release) reads only its two arguments: `facts`, read on GitHub at the head of main (the issue, its
//    claim, the grant and set-aside marks, its blockers, the project card, the convention documents, the setting line),
//    and the caller's release (`release.process`, the process data whose limits it applies). Nothing else: no clock, no
//    file, no environment.
//  - -> { verdict: 'engine', route: 'small' } | { verdict: 'session', reason, text } | { verdict: 'waits', reason:
//    'blocked', on, text } | { verdict: null, outside: 'claimed' | 'not-in-line', text }.
//  - Reading order (a contract: the first match decides; siblings add their reasons in place, never reorder): a foreign
//    claim (outside), closed / not ready / not granted (outside), blocked (waits), the failing-base marker, not small,
//    set aside, a part of an order, a body over the limit (early marks, needing no card), then a screen path and
//    conventions over the limit (late marks, needing the card). An own claim falls through like no claim.
//  - Closed rule: the three verdicts and the two outside states are the complete set, and every reason is one of
//    REASONS. A state the list leaves out is refused by the reader with a thrown GithubError, never given a verdict.
//  - The plan's amendments: a card or convention document at fault is the repository's setup (DoorSetupError from the
//    reader), never a verdict; the reader takes `now` and the `issue` / `policy` / `process` seams; `facts` carries
//    `claimDetail`, and `card`, `keyFiles` and `conventionChars` are null when an early mark decided; body-too-long
//    is an early mark (skipped when `release` is null).
//  - This file requires nothing that spawns; the reader's GitHub-reading modules load lazily (Task 5).
const { workerSteps } = require('./shapes');
const { matchesAny } = require('./paths');
const { oneLine } = require('./files');
const { hasBaseFailedMarker } = require('./base-failed-marker');
const { LABELS, TIERS } = require('../issues/record-vocabulary');

const SMALL = `size:${TIERS[0]}`; // the record vocabulary's smallest size (size:low)
const REASONS = Object.freeze(['blocked', 'failing-base', 'not-small', 'set-aside', 'part-of-an-order', 'body-too-long', 'screen-path', 'conventions-too-long']);
const REASON_WORDS = Object.freeze({
  'screen-path': 'a screen path',
  'body-too-long': 'too long',
  'conventions-too-long': 'too long',
  'set-aside': 'set aside',
  'not-small': 'not small',
  'part-of-an-order': 'a part of an order',
  'failing-base': 'a failing base',
  blocked: 'blocked',
});

// The materials limits of the process data's implement step: { issue, convention }.
function limits(proc) {
  const step = [...workerSteps(proc).values()].find((s) => s.material && Number.isInteger(s.material.issue) && Number.isInteger(s.material.convention));
  if (!step) throw new Error('the process data has no worker step with an issue and a convention material limit');
  return step.material;
}

const session = (reason, text) => ({ verdict: 'session', reason, text });
const outside = (state, text) => ({ verdict: null, outside: state, text });

// The marks that need no card: the first that matches decides, else null.
function early(facts, release) {
  const where = `${facts.repo}#${facts.number}`;
  const { issue } = facts;
  const labels = issue.labels;
  if (facts.claim === 'foreign') return outside('claimed', `${where} is claimed: ${facts.claimDetail}`);
  if (issue.state !== 'OPEN') return outside('not-in-line', `${where} is closed`);
  if (!labels.includes(LABELS.READY)) return outside('not-in-line', `${where} is not labelled ${LABELS.READY}`);
  if (!facts.granted) return outside('not-in-line', `${where} has no ${LABELS.AUTO_BUILD} grant from an account with admin rights`);
  if (facts.blockedBy.length) {
    return { verdict: 'waits', reason: 'blocked', on: [...facts.blockedBy], text: `${where} is blocked by ${facts.blockedBy.map(oneLine).join(', ')}` };
  }
  if (hasBaseFailedMarker(issue.body)) return session('failing-base', `${where} carries the engine's failing-base marker: it is the session lane's whatever its size`);
  if (!labels.includes(SMALL)) return session('not-small', `${where} is not labelled ${SMALL}`);
  if (facts.setAside) return session('set-aside', `${where} is set aside: put it back to have it taken`);
  if (issue.parent !== null || issue.subIssues > 0) {
    return session('part-of-an-order', issue.parent !== null ? `${where} is a part of order #${issue.parent}` : `${where} is the parent of ${issue.subIssues} part(s)`);
  }
  if (release !== null) {
    const max = limits(release.process);
    if (issue.body.length > max.issue) return session('body-too-long', `${where} has a body of ${issue.body.length} characters; the limit is ${max.issue}`);
  }
  return null;
}

// The marks that need the card, read only when no early mark decided.
function late(facts, release) {
  if (facts.card === null) throw new TypeError('the facts hold no card: the reader stopped at an early mark');
  const where = `${facts.repo}#${facts.number}`;
  const max = limits(release.process);
  for (const file of facts.keyFiles) {
    if (matchesAny(file, facts.card.screens)) return session('screen-path', `${where} names ${oneLine(file)}, a screen path of the project card`);
  }
  if (facts.conventionChars > max.convention) {
    return session('conventions-too-long', `${where}'s conventions total ${facts.conventionChars} characters; the limit is ${max.convention}`);
  }
  return { verdict: 'engine', route: 'small' };
}

const verdict = (facts, release) => early(facts, release) || late(facts, release);

module.exports = { verdict, REASONS, REASON_WORDS, SMALL, limits };
