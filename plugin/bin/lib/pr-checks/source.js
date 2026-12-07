'use strict';
// Where pr-checks.js's answer came from (#6729): the `source` key on every envelope. The reads are
// made through the conditional getter, whose getDetailedSync reports per read whether the hub or
// GitHub answered; recordingGetter keeps those reports and answerSource folds them into one verdict.
// `hub` only when the pull, check-runs and workflow-runs reads for headRefOid were ALL hub-answered
// (a single GitHub read makes the verdict GitHub: the answer is only as fresh as its stalest read),
// and then `checkedAt` is the oldest of them. The statuses read is not one of the three kinds.

const GITHUB_SOURCE = Object.freeze({ from: 'github', commit: null, checkedAt: null });

// Wraps a getter ({get} or {getDetailedSync, get}) so each read's origin is recorded, in call order.
// A getter without getDetailedSync (a test fake, a plain `get`) records its reads as GitHub.
function recordingGetter(base) {
  const records = [];
  function get(apiPath, run, opts) {
    const detailed = typeof base.getDetailedSync === 'function';
    const call = detailed ? base.getDetailedSync : base.get;
    const answer = opts === undefined ? call.call(base, apiPath, run) : call.call(base, apiPath, run, opts);
    if (!detailed) {
      records.push({ apiPath, from: 'github', commit: null, checkedAt: null });
      return answer;
    }
    records.push({ apiPath, from: answer.from, commit: answer.commit, checkedAt: answer.checkedAt });
    return answer.body;
  }
  return { get, records };
}

// records: recordingGetter's. The verdict for the PR `pr` at `headRefOid`.
function answerSource(records, { pr, headRefOid }) {
  if (pr === null || pr === undefined || !headRefOid) return { ...GITHUB_SOURCE };
  const pulls = records.filter((r) => r.apiPath.endsWith(`/pulls/${pr}`));
  const checkRuns = records.filter((r) => r.apiPath.includes(`/commits/${headRefOid}/check-runs?`));
  const workflowRuns = records.filter((r) => r.apiPath.includes(`/actions/runs?head_sha=${headRefOid}&`));
  const all = [...pulls, ...checkRuns, ...workflowRuns];
  if (!pulls.length || !checkRuns.length || !workflowRuns.length) return { ...GITHUB_SOURCE };
  if (!all.every((r) => r.from === 'hub' && typeof r.checkedAt === 'string' && !Number.isNaN(Date.parse(r.checkedAt)))) return { ...GITHUB_SOURCE };
  if (!checkRuns.every((r) => r.commit === headRefOid)) return { ...GITHUB_SOURCE };
  const oldest = all.reduce((a, b) => (Date.parse(b.checkedAt) < Date.parse(a.checkedAt) ? b : a));
  return { from: 'hub', commit: headRefOid, checkedAt: oldest.checkedAt };
}

module.exports = { GITHUB_SOURCE, recordingGetter, answerSource };
