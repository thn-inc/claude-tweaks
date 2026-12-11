'use strict';
// A take-out at Accept (#6387, storyboard 9): `take-out <note>` reverts the item's merge through a pull request of its own,
// one recorded step per pass, and asks once more when the revert cannot land. Moved out of accept.js, which loads this file
// (this file never loads accept.js). The bits of the question both share live here: the marker line, the answer column,
// the waiting text and the column-keeping print.
const checkpoint = require('./checkpoint');
const shapes = require('./shapes');
const pulls = require('./pulls');
const files = require('./files');
const holds = require('./holds');
const about = require('./about');
const question = require('./question');
const workspace = require('./workspace');
const facts = require('./facts');
const end = require('./end');
const { latest, PUSH_WAIT } = facts;
const { MAX_AGE_MS } = require('./allowance');
const { WORDS, NOTE_MAX, decidedEvent } = require('./answers');
const { stopped, interruptedEnd, mv, put, waitFor, commitMessage, closePullIfOpen, SetupFault, PUSH_REFUSED_SUFFIX, cutAtLine, HELD_EVENT_MAX, printLine } = require('./item-state');
const { LABELS } = require('../issues/record-vocabulary');

const { ASK } = shapes.STEPS;
const { ACCEPT_PENDING, READY } = LABELS;

// The two lines a take-out that cannot land asks once more (storyboard 9), in their order.
const AGAIN_OFFERS = Object.freeze(['change', 'accept']);
// Storyboard 9's column: an answer's usage padded to it, two spaces in.
const USAGE_WIDTH = 28;
// What the second question's answers do, in one line (the block's `rule`).
const AGAIN_RULE = 'change, with a note, to have a build undo it; accept, to leave it in.';
const WAITING = 'waiting at Accept for your answer on the issue';

const markerLine = (repoName, number, ask) => `<!-- engine-accept ${repoName}#${number} q${ask} -->`;
const sha7 = (sha) => String(sha || '').slice(0, 7);

// A line with its columns kept (s.say would collapse them), scrubbed and cut as hold's question lines are.
function sayColumns(s, line) {
  printLine(s, s.scrub(`#${s.number}  ${line}`));
}

// ---- the second question ----

// The second question, pure: a take-out that cannot land. why: { kind: 'unclean', merges: ['#19', ...], pr? } (pr: the revert
// pull request main moved under, left open)
// | { kind: 'red', pr, detail } | { kind: 'no-run', pr, minutes } | { kind: 'hand' } (no record that the engine made the merge
// as one squash commit: by hand, or found merged after a kill) | { kind: 'refused', pr, detail } (GitHub answered the merge call and did not merge) | { kind: 'closed', pr }
// (the revert pull request closed without a merge, by someone) | { kind: 'empty' } (main no longer carries the change: a revert
// would change nothing). Every input is already scrubbed. `branch`: holds.branchLines of the checkpoint's branchVisits (#6957),
// the lines the acceptance question has about the item's branch.
// No merge named (a rename, history the pathspec does not follow): the sentence still names who changed the lines.
const joinAnd = (xs) => (xs.length === 0 ? 'other changes on main' : xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
function againText({ repoName, number, ask, why, block, branch = [] }) {
  let first;
  if (why.kind === 'hand') first = `The merge of #${number} cannot be taken out by the engine: the engine has no record of making this merge as one squash commit, so it cannot revert it cleanly.`;
  else if (why.kind === 'empty') first = `The merge of #${number} cannot be taken out: main no longer carries this change, so a revert would change nothing.`;
  else if (why.kind === 'unclean' && Number.isInteger(why.pr)) first = `The merge of #${number} can no longer be taken out cleanly: ${joinAnd(why.merges)} changed the same lines since its revert, pull request #${why.pr}, was cut. It is left open for reading.`;
  else if (why.kind === 'unclean') first = `The merge of #${number} can no longer be taken out cleanly: ${joinAnd(why.merges)} changed the same lines since.`;
  else if (why.kind === 'refused') first = `GitHub did not merge the revert of #${number}'s merge: pull request #${why.pr}, ${why.detail}. It is left open for reading.`;
  else if (why.kind === 'closed') first = `The revert of #${number}'s merge was closed without a merge: pull request #${why.pr}. Nothing was taken out.`;
  else if (why.kind === 'red') first = `The revert of #${number}'s merge did not pass its CI run: pull request #${why.pr}, ${why.detail}. It is left open for reading.`;
  else first = `The revert of #${number}'s merge started no CI run: pull request #${why.pr}, ${why.minutes} minutes after it was opened. It is left open for reading.`;
  const offers = block.answers.map(({ word }) => `  ${WORDS[word].usage.padEnd(USAGE_WIDTH)}${WORDS[word].again}`);
  return `${holds.quiet([first, ...branch, ...question.lines(block, { accepting: false }), ...offers].join('\n'))}\n${markerLine(repoName, number, ask)}`;
}

// The commits on main since the item's merge that touched the conflicting files, as the merges that made them: `(#N)` at the
// end of a subject names one, anything else is named by its sha7.
function mergesSince(since) {
  const names = since.map((c) => { const m = /\(#([1-9]\d*)\)\s*$/.exec(c.subject); return m ? `#${m[1]}` : sha7(c.sha); });
  return [...new Set(names)];
}

// Whether the item's merge commit, when it has one parent, is the whole pull request: the engine made the squash itself, or
// the pull request has exactly one commit. Who squashed is what land recorded (`squashedByEngine`); only a checkpoint written
// before that key falls back to GitHub's merger compared with the engine's own login. A rebase merge by hand of more commits,
// a merger or a count GitHub does not report: no (fail closed).
function singleMerge(s, cp) {
  const pr = pulls.pull(s.github, s.slug, cp.pr);
  if (typeof cp.squashedByEngine === 'boolean') return cp.squashedByEngine || pr.commits === 1;
  if (pr.mergedBy && pulls.isEngine(s.github, s.slug, pr.mergedBy.login)) return true;
  return pr.commits === 1;
}

// The merges that changed the same lines, for a revert pull request GitHub calls unmergeable: a fresh revert of the merge on
// main as it is now conflicts the same way and names them. -> { state: 'conflict', merges } (an array, possibly empty)
// | { state: 'clean' } when the revert applies after all (GitHub's word is stale or not about lines: no question)
// | { state: 'unknown' } when no probe could be made (a branch that names no run, a merge commit the engine would not
// revert): nothing is concluded. The probe's copy is removed even when it throws. Nothing is pushed or written on GitHub.
function mergesOnMain(s, cp, baseRef) {
  const run = workspace.runOf(cp.branch);
  if (!Number.isInteger(run)) return { state: 'unknown' };
  try {
    const cut = workspace.revertOnto({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run, baseRef, mergeCommit: cp.mergeCommit, single: singleMerge(s, cp) });
    if (cut.state === 'conflict') return { state: 'conflict', merges: mergesSince(cut.since) };
    return cut.state === 'reverted' ? { state: 'clean' } : { state: 'unknown' };
  } finally {
    workspace.removeCopy(s.itemDir);
  }
}

// The take-out's second question: found posted by its marker, else posted; then one move. The old question is replaced and
// the answer that started the take-out is used up (`lastAnswer`). A kill between the post and the move finds the post by its
// marker and posts no second. A failed post is a fault of the setup before any move. takeOut: null (an unclean revert: the
// copy is removed, nothing is on GitHub but the question) | the red record (the revert pull request stays open). `others`, when
// given, replies to the other answers of the read the take-out answer came in (an older one is told a later answer replaced
// it, a newer one that the question was answered), once the question is posted and before the move: the new question's id is
// past them, so no pass reads them again.
function askAgain(s, cp, why, { answer, takeOut, others }) {
  const n = (cp.asked || 0) + 1;
  const repoName = s.slug.split('/')[1];
  if (takeOut === null) workspace.removeCopy(s.itemDir);
  const mark = question.notAcceptanceMark([]);
  const block = question.block({
    rule: AGAIN_RULE, rows: question.answerRows(AGAIN_OFFERS, (w) => WORDS[w].again), mark, ...question.heldVerdict(),
    noteMax: NOTE_MAX, markText: question.markText(mark),
  });
  // the branch lines (#6957) as the acceptance question has them, before the held move below resets the count they read
  const text = s.scrub(againText({ repoName, number: s.number, ask: n, why, block, branch: holds.branchLines(checkpoint.branchVisitsOf(cp)) }));
  const marker = markerLine(repoName, s.number, n);
  const isMine = pulls.engineMatcher(s.github, s.slug);
  const mine = pulls.comments(s.github, s.slug, s.number).find((c) => isMine(c.login) && String(c.body).split(/\r?\n/).includes(marker));
  let id;
  let asked = text;
  if (mine) { id = mine.id; asked = mine.body; } else {
    const posted = pulls.postComment(s.github, s.slug, s.number, text);
    if (!posted.ok) throw new SetupFault(`the second question could not be posted: ${posted.detail}`, ASK);
    if (!Number.isInteger(posted.id)) throw new SetupFault('the second question could not be posted: GitHub reported no comment id', ASK);
    id = posted.id;
  }
  if (typeof others === 'function') others();
  // standIn: null, the re-ask decides afresh; the day's count is rebuilt from events, not from this checkpoint
  mv(s, { question: { id, kind: 'accept', offers: [...AGAIN_OFFERS], where: { station: ASK.station, step: ASK.step } }, asked: n, lastAnswer: answer, takeOut, verdict: null, afterAccept: null, standIn: null, branchVisits: checkpoint.BRANCH_VISITS_ZERO, branchVisit: null },
    // no reviewer notes on purpose: they belonged to the question the take-out answered; this one carries the title and the card
    about.withAbout({ kind: 'held', ...ASK, reason: 'accept', behindVisits: checkpoint.branchVisitsOf(cp).behind, text: cutAtLine(asked, HELD_EVENT_MAX), question: block }, about.aboutOf(s)));
  sayColumns(s, `${'accept'.padEnd(21)}asked once more on https://${s.github.host}/${s.slug}/issues/${s.number}`);
  return { end: 'held', reason: 'accept', text: WAITING };
}

// A red take-out's revert pull request closed and its branch deleted (both safe to repeat): an answer that ends the item, or
// sends it back to Build, leaves no pull request of its own open.
function closeRevert(s, cp) {
  if (!cp.takeOut || cp.takeOut.step !== 'red') return;
  closePullIfOpen(s, cp.takeOut.pr, ASK);
  const gone = pulls.deleteBranch(s.github, s.slug, cp.takeOut.branch);
  if (!gone.ok) throw new SetupFault(`the revert branch could not be deleted: ${gone.detail}`, ASK);
}

// ---- take-out <note> ----

// `take-out <note>`, one recorded step per pass, read from the checkpoint's `takeOut.step` (each pass returns null after its
// record, so drive's gate runs between steps, and a restart goes on from the recorded step and repeats none):
//   the answer   the revert cut on `revert/{N}-{run}` from main in a fresh working copy; `takeOut` recorded at `pushing`
//                with its commit, then the push (the intent first: a branch head equal to it is the engine's own push)
//   pushing      the branch's head read back: the recorded commit -> the revert pull request opened (or the open one found)
//                and one move with the `decided` event that ends the question; no branch -> the revert cut again; another
//                commit -> a fault of the setup naming it, never opened or merged
//   opened       its own CI run: the latest pull_request run of the card's workflow for the revert commit (a pull request
//                merged by hand meanwhile is read back, as at ci-green)
//   ci-green     the merge, pinned to the revert commit (a pull request merged already is read back, never merged twice)
//   red          a question (askAgain), read as any other; a revert merged by hand since is read back first (redRevertMerged)
//   merged       the revert branch deleted (a failure is said), then `ready` and `accept:pending` off while the issue is
//                still closed: an open issue never carries `ready` with no claim, which a v6 queue pull could take
//   unready      the issue opened again
//   reopened     the end without a merge (end.js): its `stopped` event, its closing comment (the answer's one reply), the
//                release, the folder removed
// A failed write is a fault of the setup at `accept · ask`; the next pass repeats the step it is at. A take-out that cannot
// land (an unclean revert, a change main no longer carries, a red run, no run ten minutes after the open) is asked about once
// more: askAgain.
const takeOutTitle = (s) => s.scrub(`Revert: ${commitMessage(s)}`);
const sayTakeOut = (s, text) => sayColumns(s, `${'accept'.padEnd(21)}take-out: ${text}`);

// The answer (and a `pushing` whose branch is not on GitHub: a kill before the push). -> null | a result.
async function cutRevert(s, cp, { answer, answeredAt, note, others }) {
  const run = workspace.runOf(cp.branch);
  if (!Number.isInteger(run)) throw new SetupFault(`the item's branch names no run: ${files.collapse(String(cp.branch), 100)}`, ASK);
  const baseRef = s.github.defaultBranch(s.slug);
  const cut = workspace.revertOnto({ exec: s.exec, github: s.github, slug: s.slug, itemDir: s.itemDir, number: s.number, run, baseRef, mergeCommit: cp.mergeCommit, single: singleMerge(s, cp) });
  // never a partial revert called a take-out: a merge that is not one commit the engine can revert is asked about once more
  if (cut.state === 'not-single') return askAgain(s, cp, { kind: 'hand' }, { answer, takeOut: null, others });
  if (cut.state === 'conflict') return askAgain(s, cp, { kind: 'unclean', merges: mergesSince(cut.since) }, { answer, takeOut: null, others });
  // main lacks the change already (GitHub's Revert button, a later merge): nothing to push, never a git fault every pass
  if (cut.state === 'empty') return askAgain(s, cp, { kind: 'empty' }, { answer, takeOut: null, others });
  if (await stopped(s.signal)) return interruptedEnd(s);
  // the other answers of the read are replied to here, before the put below moves `lastAnswer` to the take-out answer and
  // no pass reads them again (the reply is marker-deduplicated: a repeat after a kill posts nothing twice)
  if (typeof others === 'function') others();
  // this put moves `lastAnswer` itself, not a later move: run-item's lateAnswers read would otherwise reply to the take-out
  // answer as a late one while the revert is under way. It clears `verdict` and `afterAccept` so a take-out started in the
  // window is not finished, or read as a window, by the accept it undoes, and `standIn` so the stand-in's answer is not an open decision
  // beside its already-written decided event
  put(s, { takeOut: { step: 'pushing', branch: cut.branch, commit: cut.commit, answer, ...(typeof answeredAt === 'string' ? { answeredAt } : {}), ...(typeof note === 'string' ? { note } : {}) }, lastAnswer: answer, verdict: null, afterAccept: null, standIn: null });
  const pushed = workspace.pushRevert({ exec: s.exec, github: s.github, workDir: cut.workDir, branch: cut.branch });
  if (!pushed.pushed) throw new SetupFault(`the revert could not be pushed: ${pushed.detail}`, ASK, { suffix: PUSH_REFUSED_SUFFIX });
  sayTakeOut(s, `the revert of ${sha7(cp.mergeCommit)} pushed on ${cut.branch}`);
  return null;
}

// The head of the revert branch on GitHub, or null when there is no such branch.
function revertHead(s, branch) {
  try { return pulls.branchHead(s.github, s.slug, branch); } catch (err) {
    if (err && err.name === 'GithubError' && err.status === 404) return null;
    throw err;
  }
}

async function openRevert(s, cp) {
  const t = cp.takeOut;
  const head = revertHead(s, t.branch);
  if (head === null) return cutRevert(s, cp, t);
  if (head !== t.commit) throw new SetupFault(`${t.branch} is at ${sha7(head)}, not at the engine's revert ${sha7(t.commit)}; the engine opens and merges only its own`, ASK);
  let pr = pulls.findOpenPull(s.github, s.slug, t.branch);
  const reused = pr !== null;
  if (!pr) {
    const body = s.scrub(`Takes #${s.number} out: reverts ${sha7(cp.mergeCommit)} of pull request #${cp.pr}. Opened by the engine at Accept; the maintainer's reason:\n\n${holds.quiet(t.note ?? '')}`);
    const made = pulls.openPull(s.github, s.slug, { branch: t.branch, base: s.github.defaultBranch(s.slug), title: takeOutTitle(s), body });
    if (!made.ok) throw new SetupFault(`the revert pull request could not be opened: ${made.detail}`, ASK);
    pr = made;
  }
  mv(s, { question: null, lastAnswer: t.answer, takeOut: { ...t, step: 'opened', pr: pr.number } }, decidedEvent(ASK, 'take-out', { answer: t.answer, ...(typeof t.answeredAt === 'string' ? { answeredAt: t.answeredAt } : {}) }));
  sayTakeOut(s, `pull request #${pr.number} ${reused ? 'open already' : 'opened'} from ${t.branch}`);
  return null;
}

// The take-out recorded at `merged` with the merge commit GitHub gave. -> null: the next step goes on.
function recordMerged(s, t, mergeCommit) {
  if (typeof mergeCommit !== 'string') throw new SetupFault(`pull request #${t.pr} is merged, but GitHub reported no merge commit`, ASK);
  put(s, { takeOut: { ...t, step: 'merged', mergeCommit } });
  sayTakeOut(s, `pull request #${t.pr} merged as ${sha7(mergeCommit)}`);
  return null;
}

// A revert pull request found merged (a kill after the engine's merge call, or a merge by hand at any step), read back, never
// merged twice: recorded only when its head is the engine's revert commit; merged at another head is a fault of the setup.
function readBackMerged(s, t, pr) {
  if (pr.headSha !== t.commit) throw new SetupFault(`pull request #${t.pr} was merged at ${sha7(pr.headSha)}, not at the engine's revert ${sha7(t.commit)}; the engine records only its own`, ASK);
  return recordMerged(s, t, pr.mergeCommit);
}

// A red take-out's revert pull request, read before anything answers the question it left (runAccept): one merged by hand
// since is read back as readBackMerged reads it, and the take-out goes on from `merged`; an answer then waiting is not carried
// out (the item ends taken out, and its closing comment says so). -> true when recorded at `merged`, false to read the
// question as before (open, or closed without a merge). Merged at another head throws the setup fault.
function redRevertMerged(s, cp) {
  const t = cp.takeOut;
  if (!t || t.step !== 'red' || !Number.isInteger(t.pr)) return false;
  const pr = pulls.pull(s.github, s.slug, t.pr);
  if (!pr.merged) return false;
  readBackMerged(s, t, pr);
  return true;
}

// As Merge's own CI step reads its pull request's run (merge.js ciStep).
async function revertCi(s, cp) {
  const t = cp.takeOut;
  const pr = pulls.pull(s.github, s.slug, t.pr);
  // merged by hand while the engine waited on its run: read back, never asked about as an open revert
  if (pr.merged) return readBackMerged(s, t, pr);
  if (pr.state === 'closed') return askAgain(s, cp, { kind: 'closed', pr: t.pr }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
  const { ci } = checkpoint.readAdmit(s.itemDir).projectCard;
  const runs = pulls.runsFor(s.github, s.slug, { workflow: ci.workflow, headSha: t.commit });
  if (runs.some((r) => r.event === 'push')) {
    if (await stopped(s.signal)) return interruptedEnd(s);
    return waitFor(s, 'setup', PUSH_WAIT, { scope: 'repo' });
  }
  // main moved onto the same lines after the revert was cut: GitHub starts no run for it, and it would never merge
  if (pr.mergeable === false) {
    // a clean probe is recorded against main's head (`probed`): a pass where the flag stays false clones again only once main moves
    const base = s.github.defaultBranch(s.slug);
    const head = pulls.branchHead(s.github, s.slug, base);
    if (t.probed !== head) {
      const probe = mergesOnMain(s, cp, base);
      if (probe.state === 'conflict') return askAgain(s, cp, { kind: 'unclean', merges: probe.merges, pr: t.pr }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
      // only a probe that ran and applied is recorded: one that could not run concludes nothing, and the next pass tries again
      if (probe.state === 'clean') put(s, { takeOut: { ...t, probed: head } });
    }
  }
  const run = latest(runs.filter((r) => r.event === 'pull_request'));
  if (!run) {
    const opened = Date.parse(pr.createdAt);
    if (Number.isFinite(opened) && s.now() - opened >= MAX_AGE_MS) {
      return askAgain(s, cp, { kind: 'no-run', pr: t.pr, minutes: Math.floor((s.now() - opened) / 60000) }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
    }
    const text = s.scrub(`waiting for the CI run of the revert, pull request #${t.pr}`);
    sayTakeOut(s, text);
    return { end: 'waiting', reason: 'ci', text };
  }
  const jobs = run.status === 'completed' ? pulls.jobsOf(s.github, s.slug, run.id) : [];
  const verdict = facts.ciVerdict({ run, jobs, job: ci.job });
  if (verdict.state === 'pending') {
    const text = s.scrub(`CI run ${run.id} of the revert, pull request #${t.pr}, has not finished`);
    sayTakeOut(s, text);
    return { end: 'waiting', reason: 'ci', text };
  }
  if (verdict.state === 'green') {
    put(s, { takeOut: { ...t, step: 'ci-green' } });
    sayTakeOut(s, `run ${run.id} of pull request #${t.pr} green`);
    return null;
  }
  return askAgain(s, cp, { kind: 'red', pr: t.pr, detail: `CI run ${run.id} did not pass` }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
}

// A pull request merged already (a kill after the merge call, or a merge by hand) is read back (readBackMerged). One closed
// without a merge is asked about once more, as is a merge GitHub answered and refused (a required review, a branch that must
// be up to date): nothing the next pass repeats. Any other failed call (a rate limit, an answer that cannot be read) is a
// fault of the setup: the next pass reads the pull request back first, so a merge that went through is recorded, not redone.
function mergeRevert(s, cp) {
  const t = cp.takeOut;
  const pr = pulls.pull(s.github, s.slug, t.pr);
  if (pr.merged) return readBackMerged(s, t, pr);
  if (pr.state === 'closed') return askAgain(s, cp, { kind: 'closed', pr: t.pr }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
  const r = pulls.squashMerge(s.github, s.slug, t.pr, { sha: t.commit, title: takeOutTitle(s) });
  if (!r.ok && r.refusal) return askAgain(s, cp, { kind: 'refused', pr: t.pr, detail: files.collapse(r.detail, 200) }, { answer: t.answer, takeOut: { ...t, step: 'red' } });
  if (!r.ok) throw new SetupFault(`GitHub did not merge the revert, pull request #${t.pr}: ${r.detail}`, ASK);
  return recordMerged(s, t, r.sha);
}

// The branch is deleted here rather than after the merge's record, so a kill between the two still deletes it (a branch
// already gone counts as deleted).
function unready(s, cp) {
  const t = cp.takeOut;
  const gone = pulls.deleteBranch(s.github, s.slug, t.branch);
  if (!gone.ok) s.say(s.scrub(`the revert branch stays: ${gone.detail}`));
  for (const label of [READY, ACCEPT_PENDING]) {
    const off = pulls.removeLabel(s.github, s.slug, s.number, label);
    if (!off.ok) throw new SetupFault(`the label ${label} could not be taken off: ${off.detail}`, ASK);
  }
  put(s, { takeOut: { ...t, step: 'unready' } });
  sayTakeOut(s, `${READY} and ${ACCEPT_PENDING} taken off`);
  return null;
}

function reopen(s, cp) {
  const opened = pulls.reopenIssue(s.github, s.slug, s.number);
  if (!opened.ok) throw new SetupFault(`the issue could not be opened again: ${opened.detail}`, ASK);
  put(s, { takeOut: { ...cp.takeOut, step: 'reopened' } });
  sayTakeOut(s, 'the issue is open again');
  return null;
}

// A recorded take-out's next step (any step but `red`, which is a question). -> null to go on, else the run's result.
async function takeOutStep(s, cp) {
  const { step } = cp.takeOut;
  if (step === 'pushing') return openRevert(s, cp);
  if (step === 'opened') return revertCi(s, cp);
  if (step === 'ci-green') return mergeRevert(s, cp);
  if (step === 'merged') return unready(s, cp);
  if (step === 'unready') return reopen(s, cp);
  if (step === 'reopened') return end.endFor(s, 'take-out');
  throw new SetupFault(`the take-out's step ${files.collapse(String(step), 40)} is not one this engine goes on from`, ASK);
}

module.exports = {
  AGAIN_OFFERS, USAGE_WIDTH, WAITING, markerLine, sha7, sayColumns, againText, mergesSince, askAgain, closeRevert, cutRevert, takeOutStep,
  redRevertMerged,
};
