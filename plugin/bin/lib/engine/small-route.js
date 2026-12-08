'use strict';
// The small route's predicate (#6395), used by v6's queue pull (the engine's loop reads each grant's counted state instead): a record is on the small route when it
// is a single issue (no parent, no sub-issues) labelled small, ready and granted to build. Pure: it requires nothing that spawns.
// It does not test the claim label; each caller keeps its own claim filter.
const { LABELS, TIERS, normalizeLabelNames } = require('../issues/record-vocabulary');

const SMALL = `size:${TIERS[0]}`;

// issue: { labels: string[] | {name}[], parent?: number|null, subIssues?: number } -> boolean. An absent parent or subIssues
// field reads as single (the queue pull's records carry neither).
function isSmallRoute(issue) {
  if (!issue) return false;
  const labels = normalizeLabelNames(issue.labels);
  const single = (issue.parent === null || issue.parent === undefined) && (issue.subIssues === 0 || issue.subIssues === undefined);
  return single && labels.includes(SMALL) && labels.includes(LABELS.READY) && labels.includes(LABELS.AUTO_BUILD);
}

module.exports = { isSmallRoute, SMALL };
