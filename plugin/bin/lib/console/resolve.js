// plugin/bin/lib/console/resolve.js — one-process resolution of an
// `unattended` Review Console (#1932). Pure through `deps`: reads the run
// dir's decisions.md, staged/ items, engine-state.json, the fact pack's
// member list, and member grants via an injected reader, into ONE snapshot,
// then maps each item to the stance `wrap-up/review-console.md`'s
// "Auto-resolution short-circuit" states. Computes the merge half; never
// executes it. The CLI (bin/console-resolve.js) owns every write.
'use strict';

const crypto = require('crypto');
const path = require('path');
const { evaluateMaturation, withheldGrant } = require('../issues/grant-maturation');
const { resolveRecords, memberRecords } = require('../wrap-up/pack');
const {
  SDD_RULING_REASONS, sddRulingDeferralReason, SDD_RULING_RATIFY_ACTIONS, sddRulingRatifyAction, sddRulingRoute, SDD_RULING_ROUTES,
} = require('./sdd-ruling');
const { REFERENCE_REPAIR_REASONS, referenceRepairHoldReason, referenceFindingsByFile, readableGlobs } = require('./reference-repair');
const { planFilings, planDigestsBesideFilings, isDropRecommended } = require('./finding-filing');
const { UNRESOLVED_RESOLUTIONS } = require('./residue');
const { decisionFactFor, upstreamDecisionFact } = require('./decision-facts');
const { bookkeepingPermissions } = require('../issues/autonomy');
const { UPSTREAM_FILING_TARGET, upstreamFilingRoute, parseStagedUpstream } = require('../issues/upstream-ownership');
const { FINDING_PATH_CLASS, FINDING_LENS_CLASS, FINDING_PATH, FINDING_LOCATION, FINDING_LENS, parseCoincidence } = require('./finding-path');
const { FINDINGS_ARTIFACT, VERDICT_LINE_END } = require('../tiebreak');
const { parseEntry } = require('../log-decision/append');
const { confirmPassingVerdicts, latestVerdicts } = require('../dispatch/merge-verdict');
const { PHASE_EXIT_STEP } = require('../phase-exit/exit-record');
const { parseCategory, isApplicableReflect, parseReflectDestination, deferReasonProblem } = require('./reflect-destination');

// #3942: the apply reason on a deferral ruling — its ratify files a backlog record
// (review-console-appendix.md's sdd-ruling-* bullet), not a bare accepted write-back.
const RATIFY_FILES_RECORD_REASON = 'ratify files a deferral record (Defer-reason carried) — ledger row deferred once it exists';

// Section names exactly as the console renders them (console-template.md;
// engine-render.js's SECTION_SPECS for the five curation sections).
const SECTIONS = {
  AUTO: 'Auto-applied',
  PENDING: 'Pending review',
  LOW: 'Low-confidence findings',
  CONTESTED: 'Contested findings',
  SKILL: 'Skill updates',
  DOC: 'Documentation updates',
  JOURNEY: 'Journey updates',
  CONFIG: 'Configuration updates',
  REF: 'Reference repairs',
  CLEANUP: 'Cleanup actions',
  QUEUE: 'Queue writes',
  MEMORY: 'Memory updates',
  UPSTREAM: 'Upstream feedback',
  INSIGHTS: 'Reflection insights',
  DISMISSED: 'Dismissed duplicates',
  REFUSED: 'Refused — no defer reason',
};

// Ordered: first match wins. Keyed on the staged file's id prefix — the
// `--id <kind>-<n>` stage-item.js wrote, or the filename a skill names.
// Verified against every `staged/…` prefix the skill corpus names (#1932
// plan, decision 6). An unknown prefix is NOT in this table on purpose:
// classifyStagedItem maps it to Pending review with reason 'unmapped-prefix'
// so a new producer can never slip past the console. A row's optional third
// element is a classification reason: a matched item carrying one resolves to
// `pending` regardless of its section's stance.
//
// A sweep-shadow collision copy — `bin/lib/hooks/sweep-shadow.js` names them
// `{preferred}.shadow-dup` / `{preferred}.shadow-dup-{n}` — is handled before
// this table is ever consulted (see SHADOW_DUP_RE below), not as a row here:
// classifying it needs the anchor file's own content, which no other row
// needs and which this table has no way to carry.
const SECTION_MAP = [
  [/^review-unconfirmed-/, SECTIONS.LOW],
  [/^review-(contested|debate)-/, SECTIONS.CONTESTED],
  [/\.patch$/, SECTIONS.PENDING],
  [/^(polish-suggestion|visual-review|build-deviation|simplify|deepen|sdd-ruling)-/, SECTIONS.PENDING],
  // design-decision- (#4038): design-wrapper/modes/review.md Step 5.5 stages it with no
  // diff and a `Remedy:` naming the decision file and the project's route for a human
  // (the plugin writes no decision file), so there is nothing to apply — it resolves
  // pending; a human may settle it `dismissed` (#6749, `item-resolution.js`).
  [/^design-decision-/, SECTIONS.PENDING, 'design-decision-human-remedy'],
  // sibling-premise-disproof- (#3488): bin/materialize.js stages it as a note for a
  // human to read, not a change to apply — so it resolves pending.
  [/^sibling-premise-disproof-/, SECTIONS.PENDING, 'sibling-premise-disproof-note'],
  // plan-citation- (#3488): wrap-up/cleanup-procedures.md stages a kept-plan citation
  // proposal for a human to decide; the reason pins it pending so nothing auto-applies.
  [/^plan-citation-/, SECTIONS.PENDING, 'cited-plan-kept'],
  // translation- (#3488): flow/multi-spec.md stages a translated brief that the
  // consolidated console shows under "Translated briefs"; a human reads it, so it resolves pending.
  [/^translation-/, SECTIONS.PENDING, 'translated-brief'],
  [/^(wrap-up-skill|skills)(-|\b)/, SECTIONS.SKILL],
  // release-backfill- retired #2257 (git describe --contains replaced the
  // staged-backfill mechanism entirely — nothing stages that prefix anymore).
  [/^(wrap-up-doc|tidy-doc|docs)-/, SECTIONS.DOC],
  // wrap-up-claude-md-/wrap-up-adr- (#2773): the curation engine's `claude-md`
  // and `decision-records` registry rows (bin/lib/wrap-up/registry.js) stage
  // their proposals under these prefixes — claude-md-curation.md and
  // adr-curation.md name the exact filenames. Routes to the same
  // SECTIONS.CONFIG the engine-row path (ENGINE_ROW_SECTIONS below) already
  // uses for an `applied` finding from either registry row.
  [/^(wrap-up-claude-md|wrap-up-adr)-/, SECTIONS.CONFIG],
  // wrap-up-reference- (#4585): the curation engine's `references` registry row
  // stages each reference repair under this prefix — reference-sweep.md Step 4
  // names the exact filename. Routes to SECTIONS.REF, the same section the
  // engine-row path (ENGINE_ROW_SECTIONS below) uses for a `references` finding.
  [/^wrap-up-reference-/, SECTIONS.REF],
  [/^(wrap-up-journey|journeys)(-|\b)/, SECTIONS.JOURNEY],
  // premise-satisfied- (#3488): bin/materialize.js stages a proposal to close a record
  // whose premise check already passes; closing is a human call, so it resolves pending.
  [/^premise-satisfied-/, SECTIONS.QUEUE, 'premise-satisfied-close-proposal'],
  // followup-recheck- (#6284): wrap-up stages a proposal to close or narrow an open follow-up record;
  // closing and commenting are Never-reversible (auto-mode-contract.md), so it resolves pending at every tier.
  [/^followup-recheck-/, SECTIONS.QUEUE, 'followup-recheck-human-call'],
  // bundle- (#6283): the proposal bundler stages one `bundle-{n}.md` per cluster of
  // related staged proposals; it carries no Category: line, so it stays Queue writes.
  [/^bundle-/, SECTIONS.QUEUE],
  [/^(reflect|digest-promotion|leftover|ledger-record|upstream-unfiled|red-team|specify-overlap|specify-redteam|flaky-allowlist|efficiency-budget|tidy|plan-retention|feedback-drafts|review-followup|build-followup|reconcile-live-run-archived|wrap-up-cleanup-ordering)(-|\b)/, SECTIONS.QUEUE],
  [/^wrap-up-memory-/, SECTIONS.MEMORY],
  [/^wrap-up-upstream-/, SECTIONS.UPSTREAM],
  // upstream-draft- (#3488): feedback/upstream-draft.md's hand-off draft. The console
  // must never file it, so it resolves pending (a filed stance would auto-file it).
  [/^upstream-draft-/, SECTIONS.UPSTREAM, 'hand-off-draft'],
  // wrap-up-reflect- (#3926): reflect/full-mode.md's staged insights table
  // (wrap-up-reflect-insights.md). Its executor is review-console.md "On approval"
  // step 10, which applies each row's recommended destination (D4/D5 rows stay
  // informational), so it resolves without a human like every other section.
  [/^wrap-up-reflect-/, SECTIONS.INSIGHTS],
];

// One literal string per alternative of every non-`.patch` SECTION_MAP row,
// each with the trailing `-` its regex requires (a `(-|\b)` row still lists
// the `-` form). stage-item.js's unmapped-prefix refusal (#3370) suggests the
// nearest of these. MUST list every alternative of every non-`.patch` row.
// resolve.test.js expands each row's regex source into its alternatives and
// fails when one is missing here; a new row shape its parser does not
// recognise fails loudly there too.
const CANONICAL_PREFIXES = [
  'review-unconfirmed-',
  'review-contested-', 'review-debate-',
  'polish-suggestion-', 'visual-review-', 'build-deviation-', 'simplify-', 'deepen-', 'sdd-ruling-',
  'design-decision-',
  'sibling-premise-disproof-', 'plan-citation-', 'translation-',
  'wrap-up-skill-', 'skills-',
  'wrap-up-doc-', 'tidy-doc-', 'docs-',
  'wrap-up-claude-md-', 'wrap-up-adr-',
  'wrap-up-reference-',
  'wrap-up-journey-', 'journeys-',
  'reflect-', 'digest-promotion-', 'leftover-', 'ledger-record-', 'upstream-unfiled-', 'red-team-',
  'specify-overlap-', 'specify-redteam-', 'flaky-allowlist-', 'efficiency-budget-', 'tidy-', 'plan-retention-', 'feedback-drafts-',
  'review-followup-', 'build-followup-', 'reconcile-live-run-archived-', 'wrap-up-cleanup-ordering-',
  'premise-satisfied-',
  'followup-recheck-',
  'bundle-',
  'wrap-up-memory-',
  'wrap-up-upstream-',
  'upstream-draft-',
  'wrap-up-reflect-',
];

// Staged-id prefixes whose run never reaches this console, so no SECTION_MAP row
// maps them and stage-item.js's unmapped-prefix refusal skips them (#3488). Each
// entry is [pattern over the id without its extension, why the console never sees it].
// An id on this list must NOT also classify mapped (resolve.test.js pins the disjointness).
const STAGING_EXEMPTIONS = Object.freeze([
  [/^release-held(\.|$)/, "/claude-tweaks:release's standalone run dir; surfaced by release's own Step 8 summary (release/SKILL.md; a Step 1.5 hold never renders the Step 4 console), never by wrap-up's console-resolve.js"],
  [/^dispatch-target-missing-/, "/claude-tweaks:dispatch's `*-dispatch-standalone` run dir (queue-pull-script.md); dispatch renders no Review Console"],
  [/^shipped-close-/, "the same dispatch-standalone firing run dir (queue-pull-script.md's #1984 shipped-candidate pass); no Review Console"],
  [/^dream-proposal-/, "harness-health's `*-dream-standalone` run dir (dream-pass.md); report-only, `report.md` is its surface"],
].map((entry) => Object.freeze(entry)));

// The exemption reason for a staged id (with or without its one trailing
// extension), or null when the id is not exempt.
function stagingExemption(id) {
  const stem = id.slice(0, id.length - path.extname(id).length);
  const hit = STAGING_EXEMPTIONS.find(([re]) => re.test(stem));
  return hit ? hit[1] : null;
}

function levenshtein(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// The `n` canonical prefixes closest to the start of `id`: Levenshtein
// distance between the prefix and the same-length head of `id`, divided by the
// prefix length. Raw distance would rank 5-7 character prefixes (`tidy-`,
// `deepen-`) above a long prefix that shares a long stem with a typo'd id
// (`review-13-record` vs `review-debate-`). Ties keep CANONICAL_PREFIXES order.
function nearestCanonicalPrefixes(id, n = 3) {
  return CANONICAL_PREFIXES
    .map((prefix, i) => ({ prefix, i, d: levenshtein(prefix, id.slice(0, prefix.length)) / prefix.length }))
    .sort((x, y) => x.d - y.d || x.i - y.i)
    .slice(0, n)
    .map((x) => x.prefix);
}

// `{preferred}.shadow-dup` / `{preferred}.shadow-dup-{n}` — bin/lib/hooks/
// sweep-shadow.js's name for a collision copy when the preferred destination
// was already taken. Checked before SECTION_MAP so it always wins over
// whatever prefix the copied name still carries. A `.shadow-dup` file is not
// always a duplicate of its anchor (#2773) — a clobbering write can leave two
// real, different proposals behind — so classifyStagedItem compares the
// shadow copy's own text against its anchor's (when both are readable)
// instead of guessing: byte-identical reports `shadow-dup-duplicate`,
// anything else reports `shadow-dup-divergent`. Either side unreadable —
// `siblingText` absent (no anchor found, or its content couldn't be read) or
// the shadow copy's own `text` itself couldn't be read — reports
// `shadow-dup-collision` — "can't tell" is a distinct outcome from
// "confirmed a duplicate," never guessed as one.
//
// Each outcome has a final section (#3946), so none stays pending:
// SHADOW_DUP_OUTCOMES below maps `shadow-dup-duplicate` to Dismissed
// duplicates (nothing to apply — the anchor carries the same content) and the
// other two to Queue writes (the copy may hold a real proposal, so it is filed
// as a record rather than dropped).
const SHADOW_DUP_RE = /^(.*)\.shadow-dup(?:-\d+)?$/;

const SHADOW_DUP_OUTCOMES = Object.freeze({
  'shadow-dup-duplicate': Object.freeze({ section: SECTIONS.DISMISSED, note: 'byte-identical to its anchor — dismissed, nothing to apply' }),
  'shadow-dup-divergent': Object.freeze({ section: SECTIONS.QUEUE, note: 'differs from its anchor, so the copy is filed as a needs:definition backlog record quoting it verbatim (Queue writes, On approval step 7)' }),
  'shadow-dup-collision': Object.freeze({ section: SECTIONS.QUEUE, note: 'no readable anchor to compare, so the copy is filed as a needs:definition backlog record quoting it verbatim (Queue writes, On approval step 7)' }),
});

// The short-circuit's stances, verbatim from review-console.md:
// - every batch section resolves as "Approve all" — Pending review patches
//   apply (after git apply --check), curation rows approve;
// - Low-confidence / Contested rows have no pre-checked default ("the user
//   decides whether to apply, ignore, or escalate") — Approve-all applies
//   nothing, so they stay staged (never auto-applied) — unless the finding
//   carries a tiebreak verdict (#3949), which settles it (tiebreakModel,
//   approveAllDefault below);
// - Q#/M# resolve to Apply, their pre-checked default;
// - U# resolves to FILED — the one point where unattended diverges from an
//   interactive Approve all (#347's Decision Rationale).
const SECTION_STANCES = {
  [SECTIONS.AUTO]: { resolution: 'applied', reason: 'already in commits — override = revert' },
  [SECTIONS.PENDING]: { resolution: 'apply', reason: 'Approve-all default (patch validated with git apply --check first)' },
  [SECTIONS.LOW]: { resolution: 'keep-staged', reason: 'unconfirmed finding with no tiebreak recommendation (legacy shape) — no Approve-all default; never auto-applied' },
  [SECTIONS.CONTESTED]: { resolution: 'keep-staged', reason: 'debate inconclusive with no tiebreak recommendation (legacy shape) — no Approve-all default; never auto-applied' },
  [SECTIONS.SKILL]: { resolution: 'approve', reason: 'Approve-all default' },
  [SECTIONS.DOC]: { resolution: 'approve', reason: 'Approve-all default' },
  [SECTIONS.JOURNEY]: { resolution: 'approve', reason: 'Approve-all default' },
  [SECTIONS.CONFIG]: { resolution: 'approve', reason: 'Approve-all default (stage-only row — the write happens at execution, never silently)' },
  [SECTIONS.REF]: { resolution: 'approve', reason: 'Approve-all default' },
  [SECTIONS.CLEANUP]: { resolution: 'approve', reason: 'Approve-all default — cleanup-procedures.md items run as planned' },
  [SECTIONS.QUEUE]: { resolution: 'apply', reason: 'pre-checked Apply default (batched-item-drill.md)' },
  [SECTIONS.MEMORY]: { resolution: 'apply', reason: 'pre-checked Apply default (batched-item-drill.md)' },
  [SECTIONS.UPSTREAM]: { resolution: 'filed', reason: 'unattended files upstream feedback like M#/Q# (#347)' },
  [SECTIONS.INSIGHTS]: { resolution: 'approve', reason: 'Approve-all default — review-console.md step 10 applies each row\'s recommended destination; D4/D5 rows stay informational' },
  [SECTIONS.DISMISSED]: { resolution: 'dismissed', reason: 'byte-identical to its anchor, which carries the same content — nothing to apply or file' },
  [SECTIONS.REFUSED]: { resolution: 'refused', reason: 'no default; excluded from Approve all and from consoleAutoResolve (refused-proposals.md)' },
};

const ENGINE_ROW_SECTIONS = { skills: SECTIONS.SKILL, docs: SECTIONS.DOC, journeys: SECTIONS.JOURNEY, 'claude-md': SECTIONS.CONFIG, 'decision-records': SECTIONS.CONFIG, references: SECTIONS.REF };

// `text` is the staged file's own content, when the caller has it (readSnapshot loads it for
// every `.md`/`.patch` staged item, every shadow-dup copy, and each copy's anchor).
// Only the QUEUE bucket's un-reasoned row reads it: that
// bucket's contract (`reflect/SKILL.md`'s Auto mode routing table) reserves an actual Queue
// write (a `gh issue create` candidate, resolution `apply`) for `Category: tangential` findings
// — `convention`/`observation` findings share the same filename prefix but carry no
// `Title:`/`Type:`/`Labels:` header for record creation to read, so routing them into Queue
// writes/`apply` the same as a tangential finding would attempt to file a malformed issue
// (#2473). A reflect `observation`/`convention` finding routes to Skill updates instead (#4168):
// its destination line decides what `bin/reflect-apply.js` applies (an edit, a decline, or a
// record proposal), a record whose Defer-reason fails the gate is Refused, and an unparseable
// destination stays Pending review under a named reason. Every other `Category:` value other than
// `tangential` keeps #2473's reroute to Pending review via the existing reason-forces-pending
// mechanism below; a file with no `Category:` line at all (every other QUEUE-bucket producer —
// `digest-promotion-*`, `leftover-*`, etc. — none of which carry this field) is unaffected and
// keeps today's Queue writes/`apply` classification.
function classifyStagedItem(filename, text, siblingText) {
  if (SHADOW_DUP_RE.test(filename)) {
    let outcome = 'shadow-dup-collision';
    if (siblingText !== undefined && siblingText !== null && text !== undefined && text !== null) {
      // Both sides are utf8-decoded, so equal strings prove equal bytes only when no
      // invalid sequence was replaced by U+FFFD on the way in. With one present,
      // identity is unproven and the copy is kept as divergent — never dismissed.
      outcome = text === siblingText && !text.includes('�') ? 'shadow-dup-duplicate' : 'shadow-dup-divergent';
    }
    return { section: SHADOW_DUP_OUTCOMES[outcome].section, outcome };
  }
  for (const [re, section, reason] of SECTION_MAP) {
    if (!re.test(filename)) continue;
    if (section === SECTIONS.QUEUE && !reason) {
      const category = parseCategory(text);
      if (category && category.toLowerCase() !== 'tangential') {
        if (isApplicableReflect(filename, text)) {
          const destination = parseReflectDestination(text);
          if (destination.kind === 'invalid') return { section: SECTIONS.PENDING, reason: `reflect-destination-invalid:${destination.why}` };
          if (destination.kind === 'record' && deferReasonProblem(destination.proposal) !== null) return { section: SECTIONS.REFUSED };
          return { section: SECTIONS.SKILL };
        }
        return { section: SECTIONS.PENDING, reason: `non-tangential-category:${category}` };
      }
    }
    return reason ? { section, reason } : { section };
  }
  return { section: SECTIONS.PENDING, reason: 'unmapped-prefix' };
}

function readText(deps, file) {
  try { return deps.readFile(file); } catch { return null; }
}

function readJson(deps, file) {
  const text = readText(deps, file);
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

// Members: the fact pack's resolved record list when a pack exists (#1930
// gathers it before the console), else pack.js's shared resolveRecords
// ladder (run dir's own headers, the worktree mirror, a parent multi-spec
// run's manifest.yml + spec-*/work/ headers — #2028). Which rungs may name
// members is pack.js's memberRecords, decided once (Reading A, #5347: the
// config rung never does). A pack whose rung grants no members yields []
// with no fallback; a pack with no `sources.records` string predates the
// field and keeps its records as before.
function readMembers(deps, runDir) {
  const pack = readJson(deps, path.join(runDir, 'wrap-up-pack.json'));
  if (pack && pack.inputs && Array.isArray(pack.inputs.records)) {
    const records = pack.inputs.records.map(Number).filter(Number.isFinite);
    const source = pack.inputs.sources && pack.inputs.sources.records;
    if (records.length) return typeof source === 'string' ? memberRecords({ records, source }) : records;
  }
  const state = readJson(deps, path.join(runDir, 'run-state.json'));
  const worktree = state && typeof state.worktree === 'string' ? state.worktree : null;
  return memberRecords(resolveRecords(deps, runDir, worktree));
}

function parseInvariant(patchText) {
  const m = /^Invariant:\s*(.+)$/m.exec(patchText || '');
  return m ? m[1].trim() : null;
}

// Only `.patch` / `.md` / shadow-dup entries and shadow-dup anchors (`isAnchor`) are read. `readError`
// is true only when such an attempted read threw (#4049), so a caller can tell an unreadable file
// from one that was never read at all.
function readStagedEntry(deps, stagedDir, name, isAnchor = false) {
  const file = path.join(stagedDir, name);
  const entry = { name, path: file, text: null, readError: false };
  if (!(name.endsWith('.patch') || name.endsWith('.md') || SHADOW_DUP_RE.test(name) || isAnchor)) return entry;
  try {
    entry.text = deps.readFile(file);
  } catch {
    entry.readError = true;
  }
  return entry;
}

// The run-dir files the finding items derive from. findingItems reads only
// these: settling a finding needs no members, grants or patch checks.
function readRunFiles({ runDir, deps }) {
  const decisions = readText(deps, path.join(runDir, 'decisions.md')) || '';
  const stagedDir = path.join(runDir, 'staged');
  const names = deps.readdir(stagedDir).filter((n) => !n.startsWith('.')).sort();
  // A shadow-dup copy's anchor is read whatever its extension, so the duplicate check compares
  // the same bytes bin/shadow-dup-proposal.js reads from disk (#3946 M1).
  const anchors = new Set(names.map((n) => SHADOW_DUP_RE.exec(n)).filter(Boolean).map((m) => m[1]));
  const staged = names.map((name) => readStagedEntry(deps, stagedDir, name, anchors.has(name)));
  const engineState = readJson(deps, path.join(runDir, 'engine-state.json'));
  // The tiebreak findings artifact: absent, unparseable or not an array reads as [].
  const reviewFindings = readJson(deps, path.join(runDir, FINDINGS_ARTIFACT));
  return { decisions, staged, engineState, findings: Array.isArray(reviewFindings) ? reviewFindings : [] };
}

// Everything resolveAll reads, read once. No resolution is computed here.
function readSnapshot({ runDir, deps }) {
  const files = readRunFiles({ runDir, deps });
  const members = readMembers(deps, runDir);
  let grants = null;
  let grantsError = null;
  if (members.length) {
    try { grants = deps.readGrants(members) || {}; } catch (err) { grantsError = err; }
  }
  // A re-derived patch (#3290) applies only on top of its earlier patch, so when the caller supplies
  // a stacked check the verdicts come from ONE walk over the .patch entries in apply order; without
  // it, each patch is checked alone against the unmodified worktree.
  const patchItems = files.staged.filter((item) => item.name.endsWith('.patch'));
  const patchChecks = deps.checkPatchStack
    ? deps.checkPatchStack(patchItems.map((item) => item.path))
    : Object.fromEntries(patchItems.map((item) => [item.name, deps.gitApplyCheck(item.path)]));
  // The merge-sensitive globs, for the reference-repair floor (#4636). Anything but a list of strings
  // reads as null, so a caller that omits it holds the repair rather than approves it.
  return { ...files, members, grants, grantsError, patchChecks, sensitivePaths: readableGlobs(deps.sensitivePaths) };
}

function decisionLines(decisions) {
  return decisions.split(/\r?\n/).filter((l) => /^- (AUTO|STAGED|SKIP|KEPT-PROMPT|SCANNED|REFUSED|FAILED) /.test(l));
}

// `refused-proposals.md`'s refused row, logged as
// `REFUSED {time} — Queue write {Q#}: no valid Defer-reason on {staged path};
// kept staged.` — the staged path it names IS the item. Extension-anchored the
// same way coordinationItems is, so trailing punctuation never joins the name.
function refusedStagedNames(decisions) {
  const out = new Set();
  for (const line of decisionLines(decisions)) {
    if (!/^- REFUSED /.test(line)) continue;
    const m = /staged\/([A-Za-z0-9_-]+\.(?:md|patch))/.exec(line);
    if (m) out.add(m[1]);
  }
  return out;
}

function needsHumanVerdict(decisions) {
  return decisionLines(decisions).find((l) => /needs-human/i.test(l) && /merge-check|assess-agent-autonomy/i.test(l)) || null;
}

// The Auto-merge gate's own drain-PR-overlap hold (dispatch/drain-pr-overlap.md
// Step 6, #1985) logs this line when this group's PR overlaps a still-open PR
// opened earlier by the same drain firing. Unlike needsHumanVerdict's carve-out
// (an assess-agent-autonomy verdict, permanent), this hold is explicitly NOT
// persisted — drain-pr-overlap.md re-reads the overlapping PR's live state every
// time the Auto-merge gate runs and self-heals once that PR merges or closes.
// A historical decisions.md line alone is therefore not enough to resolve
// leave-open forever after — mergeResolution re-verifies every named PR's
// current state (below) before trusting it. A group can be held by more than
// one hold line at once (drain-pr-overlap.md Step 6: "Any hit whose
// overlapping drain PR is still open holds this group back") — e.g. two
// distinct overlapping drain PRs, or the same group held more than once
// across retries — so every distinct PR named across all hold lines is
// returned; the group only clears once EVERY one of them is confirmed
// merged/closed. The "held" keyword is the load-bearing discriminator against
// Step 4's differently-worded advisory-only line (`AUTO … group [{issues}]
// overlaps drain PR #{pr}`, no "held"; STAGED before #3520), which must never
// match this regex.
const DRAIN_OVERLAP_HOLD_RE = /held\s*[-—]\s*overlaps drain PR #(\d+)/i;

function drainOverlapHoldPrs(decisions) {
  const found = new Set();
  for (const line of decisionLines(decisions)) {
    const m = DRAIN_OVERLAP_HOLD_RE.exec(line);
    if (m) found.add(Number(m[1]));
  }
  return [...found];
}

function mergeResolution(snapshot, deps) {
  const verdict = needsHumanVerdict(snapshot.decisions);
  if (verdict) return { resolution: 'leave-open', reason: `merge-check verdict needs-human takes precedence: ${verdict.replace(/^- /, '')}` };
  for (const holdPr of drainOverlapHoldPrs(snapshot.decisions)) {
    let state;
    try {
      state = deps.checkPrState(holdPr);
    } catch (err) {
      return { resolution: 'leave-open', reason: `drain-overlap hold: could not re-verify PR #${holdPr}'s current state (${err && err.message ? err.message : err}) — failing closed, same posture as grants-unreadable` };
    }
    // Fail closed on anything other than a confirmed MERGED/CLOSED — an
    // unrecognized state (a future gh output shape, undefined, etc.) must
    // never be treated as "hold cleared, proceed to merge."
    if (state !== 'MERGED' && state !== 'CLOSED') {
      const stateDesc = state === 'OPEN' ? 'still open' : `in an unrecognized state (${state === undefined ? 'undefined' : JSON.stringify(state)})`;
      return { resolution: 'leave-open', reason: `drain-overlap hold: PR #${holdPr} is ${stateDesc} — merge order is a human call (re-checked live against current PR state, not a persisted hold — see dispatch/drain-pr-overlap.md Step 6)` };
    }
    // state is MERGED or CLOSED for this PR: self-healed — keep checking any other named hold PR.
  }
  if (!snapshot.members.length) return { resolution: 'leave-open', reason: 'members-unresolved' };
  if (snapshot.grantsError) return { resolution: 'leave-open', reason: 'grants-unreadable' };
  for (const n of snapshot.members) {
    const g = snapshot.grants[n] || { labels: [], pendingSince: null };
    const labels = g.labels || [];
    const mat = evaluateMaturation({
      hasBuildLabel: labels.includes('auto:build'),
      hasMergeLabel: labels.includes('auto:merge'),
      hasPendingLabel: labels.includes('auto:merge-pending'),
      pendingSince: g.pendingSince || null,
      vetoWindowHours: deps.vetoWindowHours,
      now: deps.now(),
    });
    if (!mat.mature) {
      // #3358: name the untrusted marker comments ghReadGrants passed over, so an
      // unknown-age grant is not mistaken for "never granted".
      const passedOver = Array.isArray(g.skippedUntrusted) && g.skippedUntrusted.length ? ` — ${g.skippedUntrusted.join('; ')}` : '';
      const withheld = withheldGrant(mat, labels);
      if (withheld.missing === 'build-grant') {
        return { resolution: 'leave-open', reason: `#${n}: ${withheld.detail}${passedOver}` };
      }
      return { resolution: 'leave-open', reason: `#${n} lacks auto:merge and a matured auto:merge-pending (${withheld.detail})${passedOver}` };
    }
  }
  return { resolution: 'merge', reason: 'every member carries auto:build with auto:merge or a matured auto:merge-pending; no needs-human verdict' };
}

// #5833: a `merge` resolution persisted before the Auto-merge short-circuit logs its merge-check
// verdict must not authorize a merge on its own. Null unless the half resolved `merge` and some member
// still lacks a confirmed pass verdict in decisions.md.
function mergeStaleFor(merge, snapshot) {
  if (merge.resolution !== 'merge') return null;
  const confirmed = confirmPassingVerdicts(snapshot.decisions, snapshot.members);
  const unconfirmed = snapshot.members.filter((n) => !confirmed[Number(n)].confirmed);
  if (!unconfirmed.length) return null;
  const first = unconfirmed[0];
  const latest = confirmed[Number(first)].latest;
  return { unconfirmed, reason: `#${first}: no confirmed merge-check verdict in decisions.md yet (latest: ${latest || 'none'}) — the Auto-merge short-circuit applies, so the merge site re-checks before merging` };
}

const MERGE_RECHECK_LOCATION = 'Merge re-check';

// Merge-site re-check of a stored merge half against the decisions.md as it stands now. The
// re-check's own `Merge re-check` line is dropped first so it never matches itself.
function recheckMerge(merge, decisions, mergeStale) {
  const filtered = String(decisions).split(/\r?\n/).filter((ln) => {
    const entry = parseEntry(ln);
    return !(entry && (entry.location === MERGE_RECHECK_LOCATION || entry.location.endsWith(` — ${MERGE_RECHECK_LOCATION}`)));
  }).join('\n');
  let hit = null;
  const line = needsHumanVerdict(filtered);
  if (line) {
    hit = { kind: 'needs-human', lateVerdict: line.replace(/^- /, '') };
  } else {
    for (const [n, v] of latestVerdicts(filtered)) {
      if (v === 'unparsed') { hit = { kind: 'unparsed', lateVerdict: `#${n} merge-check verdict line unparsed` }; break; }
    }
    if (!hit && mergeStale && mergeStale.membersUnresolved === true) {
      hit = { kind: 'unconfirmed', lateVerdict: 'members-unresolved: the run\'s members could not be read, so no merge-check verdict can be confirmed' };
    }
    if (!hit && mergeStale && Array.isArray(mergeStale.unconfirmed) && mergeStale.unconfirmed.length) {
      const confirmed = confirmPassingVerdicts(filtered, mergeStale.unconfirmed);
      const n = mergeStale.unconfirmed.find((m) => !confirmed[Number(m)].confirmed);
      if (n !== undefined) hit = { kind: 'unconfirmed', lateVerdict: `#${n} has no confirmed merge-check verdict at merge time (latest: ${confirmed[Number(n)].latest || 'none'})` };
    }
  }
  if (!hit) return { hit: false, kind: null, changed: false, lateVerdict: null, merge };
  if (merge && merge.resolution === 'merge') {
    return { hit: true, kind: hit.kind, changed: true, lateVerdict: hit.lateVerdict, merge: { resolution: 'leave-open', reason: `merge withheld at merge time (${hit.kind}): ${hit.lateVerdict}`, recheckedFrom: 'merge' } };
  }
  return { hit: true, kind: hit.kind, changed: false, lateVerdict: hit.lateVerdict, merge };
}

// ---- tiebreak verdicts are a finding's final outcome (#3949) ----
//
// tiebreak.js's resolveTiebreak writes exactly four decisions.md shapes, read
// here by shape (never by the keywords the legacy classifier uses — a finding
// path containing "debate" must not reclassify its own verdict line):
//   STAGED … Tiebreak tiebreak:{id}: lens "L" finding P:N console: {reason}. Severity: {s}. Recommendation: {r}.
//   AUTO   … Tiebreak tiebreak:{id}: lens "L" finding P:N digested: {reason}. Severity: {s}.
//   AUTO   … Tiebreak tiebreak:{id}: lens "L" finding P:N dropped: refuted by tiebreak. Evidence: {e}. Severity: {s}.
//   AUTO   … Reproduction: lens "L" finding P:N confirmed by tiebreak:{id}. Confirmed.
// Anchored on the verdict line's own shape, mirroring tiebreak.js's verdictLineRe (whose confirmed
// alternative ends on the same imported VERDICT_LINE_END anchor, #4632), so a marker quoted
// inside another line's text never parses as a verdict. The finding path is producer-supplied and may
// hold spaces, so everything after it is matched against the resolver-written rest of the line, anchored
// on the line's end: a path can never forge the kind, severity or recommendation (#3949 review).
const VERDICT_LINE_HEAD = '^- (?:AUTO|STAGED) \\d{2}:\\d{2}:\\d{2} — ';
const VERDICT_SEV = '(critical|high|medium|low|info)';
const TIEBREAK_STEP_HEAD = `${VERDICT_LINE_HEAD}Tiebreak tiebreak:([0-9a-f]{12}): lens "([^"]*)" finding (.+):([^\\s:]+) `;
// The reason is one of resolveTiebreak's own tokens (`verdict:cant-tell`, `status:BLOCKED`, …), never free text.
const TIEBREAK_CANT_TELL_RE = new RegExp(`${TIEBREAK_STEP_HEAD}(console|digested): ([A-Za-z0-9:_-]+)\\. Severity: ${VERDICT_SEV}\\.(?: Recommendation: (file|drop|none)\\.)?${VERDICT_LINE_END}`);
// The evidence path always equals the finding path (tiebreak.js's evidenceProblem), so it is a backreference.
const TIEBREAK_DROPPED_RE = new RegExp(`${TIEBREAK_STEP_HEAD}dropped: refuted by tiebreak\\. Evidence: (\\3:\\d+ .*)\\. Severity: ${VERDICT_SEV}\\.${VERDICT_LINE_END}`);
// The path may hold a space (#4632): the greedy group is anchored on the resolver-written tail.
const TIEBREAK_CONFIRMED_RE = new RegExp(`${VERDICT_LINE_HEAD}Reproduction: lens "([^"]*)" finding (.+):([^\\s:]+) confirmed by tiebreak:([0-9a-f]{12})\\. Confirmed\\.${VERDICT_LINE_END}`);
const STAGED_FILE_RE = /staged\/([A-Za-z0-9_-]+\.(?:md|patch))/;

// A verdict's path is resolver-written, so it keys whole, never FINDING_PATH-truncated (#4632).
// The lens goes through findingKey's own class, so a quoted `"3a b"` keys `3a` on both sides.
function verdictKey(lens, file, lineNo) {
  const l = VERDICT_LENS_RE.exec(lens);
  return l && /^\d+$/.test(lineNo) ? `${l[0]}|${file}:${lineNo}` : null;
}

function parseTiebreakLine(line) {
  if (!/^- (STAGED|AUTO) /.test(line)) return null;
  const verdict = (kind, [id, lens, file, lineNo], rest) => ({
    kind, id, key: verdictKey(lens, file, lineNo), lens, path: file, line: /^\d+$/.test(lineNo) ? Number(lineNo) : lineNo,
    severity: null, recommendation: null, reason: null, evidence: null, ...rest,
  });
  const c = TIEBREAK_CONFIRMED_RE.exec(line);
  if (c) return verdict('confirmed', [c[4], c[1], c[2], c[3]], {});
  const ct = TIEBREAK_CANT_TELL_RE.exec(line);
  if (ct) {
    const recommendation = ct[8] !== undefined && ct[8] !== 'none' ? ct[8] : null;
    return verdict(ct[5], ct.slice(1, 5), { severity: ct[7], recommendation, reason: ct[6] });
  }
  const d = TIEBREAK_DROPPED_RE.exec(line);
  if (d) return verdict('dropped', d.slice(1, 5), { severity: d[6], evidence: d[5] });
  return null;
}

// The human-present Approve-all default: only an explicit `drop` recommendation drops, every other
// recommendation files (the unattended resolveAll routes by recommendation too, but digests rather than drops).
function approveAllDefault(recommendation) {
  return recommendation === 'drop' ? 'dropped' : 'filed';
}

// A STAGED line's finding keys: its first location's, plus the second location of a
// two-finding coincidence line (finding-path.js parseCoincidence, the clause the aggregate detector exempts).
// Each location takes its longest candidate (locationCandidates) a settler's key names, else the
// FINDING_PATH match (#4632). The second location's candidates start after the ` / `. A second
// location FINDING_PATH cannot read keys as its raw text, which no settler names, so the line stays open.
// With no `known`, the keys are each location's shortest candidate (prose settlers' keys).
function lineKeys(line, known = new Set()) {
  const keys = [];
  const lens = FINDING_LENS_RE.exec(line);
  const loc = FINDING_LOC_RE.exec(line);
  if (lens && loc) keys.push(namedCandidate(locationCandidates(line, loc, lens[1]), known));
  const co = parseCoincidence(line);
  const second = co && FINDING_LOC_RE.exec(co.second);
  if (second) keys.push(namedCandidate(locationCandidates(co.second, second, co.lens), known));
  else if (co) keys.push(`${co.lens}|${co.second}`);
  return keys;
}

// A converged-positive cross-lens debate (review step 3: `AUTO … Debate: cross-lens disagreement on P:N
// converged positive after R round(s) (lens "L" finding P:N; lens "M" finding P:M — both confirmed)`) settles
// every finding its lens list names (#4563). A list entry's path defaults to the region path P (the
// as-recorded `lens 3a :5` shape); a quoted multi-word lens keys on its first token (FINDING_LENS, #4581).
// A line with no lens list, or any other debate outcome, names nothing.
// The optional `Step N: ` prefix is the shape log-decision.js writes when the line is logged with `--step`.
const DEBATE_CONVERGED_RE = new RegExp(String.raw`^- AUTO \d{2}:\d{2}:\d{2} — (?:Step [\d.]+: )?Debate: cross-lens disagreement on (${FINDING_PATH}):(\d+) converged positive\b(.*)$`);
const DEBATE_ENTRY_RE = new RegExp(String.raw`\b${FINDING_LENS}\s+(?:finding\s+)?(${FINDING_PATH})?:(\d+)`, 'gi');
const FINDING_LOC_RE = new RegExp(FINDING_LOCATION);
const FINDING_LENS_RE = new RegExp(String.raw`\blens\s+"?([${FINDING_LENS_CLASS}]+)"?`, 'i');
const VERDICT_LENS_RE = new RegExp(`^[${FINDING_LENS_CLASS}]+`);
const FINDING_PATH_CHAR = new RegExp(`[${FINDING_PATH_CLASS}]`);

// The candidate keys of one FINDING_LOC_RE match in `text`, shortest first (#4632). The first is
// the FINDING_PATH match, which stops at a space. Each longer one starts right after another
// character outside FINDING_PATH_CHAR further left, so `[a dir/x.ts:3]` also yields `a dir/x.ts`.
// The scan stops at a `"`, an em dash or the text start, which bounds a prose lead-in.
function locationCandidates(text, match, lens) {
  const end = match.index + match[1].length;
  const keys = [`${lens}|${match[1]}:${match[2]}`];
  for (let j = match.index - 1; j >= 0 && text[j] !== '"' && text[j] !== '—'; j--) {
    if (j === 0 || !FINDING_PATH_CHAR.test(text[j - 1])) keys.push(`${lens}|${text.slice(j, end)}:${match[2]}`);
  }
  return keys;
}

// A STAGED location's key: its longest candidate some settler's key names, else the shortest (#4632).
// That fallback lets drifted prose (`finding at src/a.ts:4`) settle, so a space path with no verdict
// of its own (`b dir/x.ts:3`) still settles on a plain-path verdict at its suffix (`dir/x.ts:3`), as before.
function namedCandidate(candidates, known) {
  for (let i = candidates.length - 1; i > 0; i--) if (known.has(candidates[i])) return candidates[i];
  return candidates[0];
}

function debateConvergedKeys(line) {
  const m = DEBATE_CONVERGED_RE.exec(line);
  if (!m) return [];
  return Array.from(m[3].matchAll(DEBATE_ENTRY_RE), (e) => `${e[1] ?? e[2]}|${e[3] || m[1]}:${e[4]}`);
}

const FINDING_SECTIONS = [SECTIONS.LOW, SECTIONS.CONTESTED];
// Which verdict decides a staged file settled by several: the one needing a human first.
const VERDICT_PRECEDENCE = ['console', 'confirmed', 'digested', 'dropped'];

// The findings a staged contested file's `## Positions` section names: one locationCandidates list per
// `- **Finding X (lens …)**` bullet (step3-debate-and-refutation.md's Mixed / partial shape), up to
// the next `## ` heading (#4563, #4632). Any other list line there — one inside a quoted claim — names
// nothing. Null text or no such section names none.
function contestedPositionCandidates(text) {
  if (typeof text !== 'string') return [];
  const out = [];
  let inPositions = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^## /.test(line)) inPositions = /^## Positions\s*$/.test(line);
    else if (inPositions && /^- \*\*Finding [A-Z]\b/.test(line)) {
      const lens = FINDING_LENS_RE.exec(line);
      const loc = FINDING_LOC_RE.exec(line);
      if (lens && loc) out.push(locationCandidates(line, loc, lens[1]));
    }
  }
  return out;
}

// Every tiebreak verdict in decisions.md, indexed by the finding key it settles (latest wins) and by
// its id, plus which staged review-* files those verdicts settle. A key is settled for a STAGED line
// only by a verdict logged AFTER it; a keyless line is never settled.
function tiebreakModel(snapshot) {
  const lines = decisionLines(snapshot.decisions);
  const settledByKey = new Map();
  const proseByKey = new Map(); // the latest prose settler (debate, #3772) per key, at its shortest key (#4632)
  const latestById = new Map();
  const setProse = (key, v) => { settledByKey.set(key, v); proseByKey.set(key, v); };
  lines.forEach((line, index) => {
    const t = parseTiebreakLine(line);
    const debateKeys = debateConvergedKeys(line);
    if (t) {
      const v = { index, ...t };
      latestById.set(v.id, v);
      if (v.key) settledByKey.set(v.key, v);
    } else if (debateKeys.length > 0) { // #4563: a converged-positive debate confirms every finding it names
      for (const key of debateKeys) setProse(key, { index, kind: 'confirmed', id: null, key, via: 'debate' });
    } else if (/^- AUTO /.test(line) && /\bConfirmed\b/.test(line)) { // #3772: the producer's own elevation sentence
      const key = findingKey(line);
      if (key) setProse(key, { index, kind: 'confirmed', id: null, key });
    }
  });
  // The verdict settling one STAGED location after `index`, else null: its resolved key's, or a prose
  // settler's at its shortest key (#4632) — prose settlers key there, so a location a whole-path verdict
  // resolved (`a dir/x.ts`) still settles on a later one, as before. A tiebreak verdict settles only
  // through the resolved key, which is the shortest key only on namedCandidate's fallback.
  const settlerAfter = (index, key, short) => {
    const v = settledByKey.get(key);
    if (v && v.index > index) return v;
    const p = proseByKey.get(short);
    return p && p.index > index ? p : null;
  };
  const settledAfter = (index, keys, shorts = keys) => keys.length > 0 && keys.every((k, i) => settlerAfter(index, k, shorts[i]) !== null);
  // The keys some settler names: a STAGED location resolves to its longest candidate among them (#4632).
  const known = new Set(settledByKey.keys());
  const keysOf = (line) => lineKeys(line, known);

  const stagedNames = new Set(snapshot.staged.map((s) => s.name));
  const refused = refusedStagedNames(snapshot.decisions);
  const naming = new Map();
  lines.forEach((line, index) => {
    if (!/^- STAGED /.test(line) || parseTiebreakLine(line)) return;
    const m = STAGED_FILE_RE.exec(line);
    if (!m || !stagedNames.has(m[1])) return;
    naming.set(m[1], [...(naming.get(m[1]) || []), { index, keys: keysOf(line), shorts: lineKeys(line) }]);
  });
  function computeSettledFiles() {
    const settledFiles = new Map();
    const absorbed = new Set();
    for (const [name, refs] of naming) {
      const cls = classifyStagedItem(name);
      if (refused.has(name) || cls.outcome || cls.reason || !FINDING_SECTIONS.includes(cls.section)) continue;
      // A console verdict a linked file carries is never its own item, settled file or not: an
      // unsettled file stays keep-staged until all its keys settle, so the finding is not lost.
      for (const r of refs) {
        for (const k of r.keys) {
          const v = settledByKey.get(k);
          if (v && v.kind === 'console' && v.index > r.index) absorbed.add(v.id);
        }
      }
      if (!refs.every((r) => settledAfter(r.index, r.keys, r.shorts))) continue;
      const verdicts = refs.flatMap((r) => r.keys.map((k, i) => settlerAfter(r.index, k, r.shorts[i])));
      // A contested file settles only on a verdict judged for it: an inherited one leaves its own
      // pair (and the partner it names) unjudged, so the file stays keep-staged.
      if (/^review-contested-/.test(name) && verdicts.some((v) => v.inheritedFrom)) continue;
      const chosen = VERDICT_PRECEDENCE.map((kind) => verdicts.find((v) => v.kind === kind)).find(Boolean);
      settledFiles.set(name, chosen);
    }
    return { settledFiles, absorbed };
  }
  // #4563: a settled contested file settles its partner finding too. The partner's key comes from the
  // staged file's `## Positions` text, not from tiebreak.js's verdict line, whose one-key-per-id shape
  // stays unchanged on purpose: only the staged file also covers runs already on disk (decided at
  // #4563's plan review). The partner takes the pair's verdict (and its index) where no verdict
  // names its key at all, or where its own verdict predates its latest STAGED line (#4583: a
  // re-stage) and the pair's verdict follows that line: one tiebreak wave logs in arbitrary order,
  // so a direct verdict wins whatever its position relative to the pair's, except that a verdict
  // the re-stage outdated settles nothing, and a pair verdict that also predates it settles nothing
  // either, so it must not replace the partner's own.
  // Inheritance is one hop: only a contested file settled by its own tiebreak verdict passes it on,
  // and computeSettledFiles never settles a contested file on an inherited verdict, so a pair whose
  // own tiebreak logged nothing stays keep-staged instead of taking a neighbouring pair's outcome.
  // The second pass settles the partners' own staged files. Only `review-contested-*` files carry a
  // Positions section (SECTIONS.CONTESTED also holds `review-debate-*`).
  const stagedText = new Map(snapshot.staged.map((s) => [s.name, s.text]));
  // key -> index of its latest STAGED line: `naming`'s STAGED filter, but no named staged file is
  // required, so a keyless-file re-flag counts too.
  const latestStaged = new Map();
  lines.forEach((line, index) => {
    if (!/^- STAGED /.test(line) || parseTiebreakLine(line)) return;
    for (const key of keysOf(line)) latestStaged.set(key, index);
  });
  const superseded = new Set(); // ids of console verdicts a re-stage outdated and a pair's verdict replaced
  for (const [name, chosen] of computeSettledFiles().settledFiles) {
    if (!/^review-contested-/.test(name)) continue;
    for (const candidates of contestedPositionCandidates(stagedText.get(name))) {
      // The bullet's key is the one its STAGED lines resolve to (#4632): its own verdict names it.
      const key = namedCandidate(candidates, known);
      const own = settledByKey.get(key);
      const stagedAt = latestStaged.get(key);
      if (!own || (own.index < stagedAt && chosen.index > stagedAt)) {
        if (own && own.kind === 'console') superseded.add(own.id);
        settledByKey.set(key, { ...chosen, key, inheritedFrom: name });
      }
    }
  }
  const result = computeSettledFiles();
  for (const id of superseded) result.absorbed.add(id);
  return { lines, latestById, settledAfter, keysOf, settledFiles: result.settledFiles, absorbed: result.absorbed };
}

const tiebreakField = (v) => ({ id: v.id, key: v.key, lens: v.lens, path: v.path, line: v.line, severity: v.severity, recommendation: v.recommendation, reason: v.reason });

function consoleVerdictResolution(v) {
  const resolution = approveAllDefault(v.recommendation);
  return { resolution, reason: `tiebreak could not settle it (${v.reason}, severity ${v.severity}); recommendation ${v.recommendation || 'none'} — Approve-all default ${resolution}`, tiebreak: tiebreakField(v) };
}

// The final outcome a settled staged file takes instead of keep-staged.
function settledFileResolution(v) {
  // An inherited can't-tell verdict files once, on the contested file that carries it (#4563).
  if (v.inheritedFrom && v.kind === 'console') return { resolution: 'dismissed', reason: `covered by ${v.inheritedFrom} — its contested pair's tiebreak item carries the verdict` };
  // An inherited verdict was judged under the carrier's key, so its reason names the pair.
  const via = v.inheritedFrom ? ` (via contested pair ${v.inheritedFrom})` : '';
  if (v.kind === 'confirmed' && v.via === 'debate') return { resolution: 'dismissed', reason: `superseded — cross-lens debate confirmed it; routed through Step 3 Routing${via}` };
  if (v.kind === 'confirmed') return { resolution: 'dismissed', reason: `superseded — tiebreak confirmed it; routed through Step 3 Routing${via}` };
  if (v.kind === 'dropped') return { resolution: 'dropped', reason: `refuted by tiebreak${via}` };
  if (v.kind === 'digested') return { resolution: 'dismissed', reason: `can't-tell below medium — logged to the materiality digest${via}` };
  return consoleVerdictResolution(v);
}

function stagedItems(snapshot) {
  const model = tiebreakModel(snapshot);
  // The `references` findings grouped by staged file: each repair's JSON `hold` must agree with its header (#4636).
  const referenceFindings = referenceFindingsByFile(snapshot.engineState);
  // Refusal is a decisions.md fact about the item, not a fact about its name —
  // so it is decided before SECTION_MAP ever runs and outranks every stance.
  const refused = refusedStagedNames(snapshot.decisions);
  // Anchor lookup for the shadow-dup divergence check: `{preferred}.shadow-dup`
  // compares against `{preferred}`'s own text, when that anchor is also a
  // staged item in this same snapshot.
  const textByName = new Map(snapshot.staged.map((s) => [s.name, s.text]));
  return snapshot.staged.map((s) => {
    if (refused.has(s.name)) return { id: s.name, section: SECTIONS.REFUSED, ...SECTION_STANCES[SECTIONS.REFUSED] };
    const anchorMatch = SHADOW_DUP_RE.exec(s.name);
    const siblingText = anchorMatch && textByName.has(anchorMatch[1]) ? textByName.get(anchorMatch[1]) : undefined;
    const { section, reason, outcome } = classifyStagedItem(s.name, s.text, siblingText);
    if (outcome) return { id: s.name, section, resolution: SECTION_STANCES[section].resolution, reason: `${outcome} — ${SHADOW_DUP_OUTCOMES[outcome].note}` };
    if (reason) return { id: s.name, section, resolution: 'pending', reason };
    let ratifyReason = null;
    if (/^sdd-ruling-/.test(s.name)) {
      const r = s.readError ? SDD_RULING_REASONS.UNREADABLE : sddRulingDeferralReason(s.text);
      if (r) return { id: s.name, section, resolution: 'pending', reason: r };
      // #3942: ratifying a deferral files a record at step 7 — the reason says so.
      if (sddRulingRatifyAction(s.text) === SDD_RULING_RATIFY_ACTIONS.FILE_RECORD) ratifyReason = RATIFY_FILES_RECORD_REASON;
    }
    if (/^wrap-up-reference-/.test(s.name)) {
      const r = referenceRepairHoldReason(s, referenceFindings.get(s.name) || [], snapshot.sensitivePaths);
      if (r) return { id: s.name, section, resolution: 'pending', reason: r };
    }
    const settled = model.settledFiles.get(s.name);
    if (settled) return { id: s.name, section, ...settledFileResolution(settled) };
    const stance = SECTION_STANCES[section];
    if (ratifyReason) return { id: s.name, section, resolution: stance.resolution, reason: ratifyReason };
    if (s.name.endsWith('.patch')) {
      const check = snapshot.patchChecks[s.name] || { ok: false, error: 'not checked' };
      if (!check.ok) {
        const inv = parseInvariant(s.text);
        return { id: s.name, section, resolution: 'stale', reason: `git apply --check failed (${check.error || 'unknown'}) — re-derive from Invariant: ${inv || '(no Invariant: line)'}` };
      }
    }
    return { id: s.name, section, resolution: stance.resolution, reason: stance.reason };
  });
}

// engine-state.json: { results: { <rowId>: { result, target?, findings: [{targetPath, action, commit?, stagePath?}] } } }
// (engine-render.js's worklistRows/collectFindings shape). The id names the
// finding's targetPath; legacy findings carry `target` instead, and a finding
// with neither takes the row-level `target`. A staged finding whose stagePath
// names a staged/ file is the same item as that file.
function engineItems(snapshot, stagedIds) {
  const out = [];
  const results = (snapshot.engineState && snapshot.engineState.results) || {};
  for (const [rowId, section] of Object.entries(ENGINE_ROW_SECTIONS)) {
    const entry = results[rowId];
    if (!entry || entry.result !== 'findings') continue;
    for (const f of entry.findings || []) {
      const label = f.targetPath || f.target || entry.target;
      if (f.action === 'staged') {
        // A non-string stagePath counts as no staged file (#4636).
        const base = typeof f.stagePath === 'string' && f.stagePath ? path.basename(f.stagePath) : null;
        // Already an item via staged/ — except a references finding naming a staged file that is not a
        // wrap-up-reference- repair: only those run the hold rule, so that file's own section would approve
        // it with the finding's hold never read. That finding stays its own row, held below.
        if (base && stagedIds.has(base) && !(rowId === 'references' && !/^wrap-up-reference-/.test(base))) continue;
        // A staged repair with no staged file has no header to agree with its JSON verdict, so it holds.
        const stance = rowId === 'references' ? { resolution: 'pending', reason: REFERENCE_REPAIR_REASONS.UNCLASSIFIED } : SECTION_STANCES[section];
        out.push({ id: `${rowId}:${label}`, section, resolution: stance.resolution, reason: stance.reason });
      } else if (f.action === 'applied') {
        out.push({ id: `${rowId}:${label}`, section, resolution: 'applied', reason: `applied (${f.commit || 'commit unknown'})` });
      }
    }
  }
  return out;
}

// decisions.md STAGED lines from review coordination that have no staged/
// file of their own (single-read unconfirmed findings). A line naming a
// staged/ path that exists is the same item as that file.
//
// A STAGED line is superseded (no item) when every one of its finding keys
// (lens + path:line; tiebreakModel's lineKeys) is settled by a LATER tiebreak
// verdict line, by the producer's own `Confirmed` AUTO sentence — review
// step 3 stages a finding as low-confidence, then logs the elevation as AUTO
// once reproduced (#3772; case-sensitive so `not confirmed` never matches) —
// or by a converged-positive debate AUTO line that names it in its lens list
// (debateConvergedKeys, #4563), or by the verdict of a settled
// review-contested file that lists it in its `## Positions` section (partner
// inheritance in tiebreakModel, #4563). A keyless line is never superseded. A
// can't-tell `console` verdict supersedes its STAGED line too, and re-enters
// as one `tiebreak:{id}` item (#3949). A verdict line keys its whole
// resolver-written path; a STAGED location takes its longest candidate
// (locationCandidates) some settler's key names, else the FINDING_PATH match
// findingKey returns, which the prose settlers above still key on (#4632).
function findingKey(line) {
  const lens = FINDING_LENS_RE.exec(line);
  const loc = FINDING_LOC_RE.exec(line);
  return lens && loc ? `${lens[1]}|${loc[1]}:${loc[2]}` : null;
}

// A coordination item's id is `decision:` + line.slice(2, 60) + `#` + the first 8 hex chars of
// sha256(full line), plus `-{n}` for the n-th (n >= 2) byte-identical repeat among item-producing
// lines. The hash keeps same-second lines that share a lead-in distinct (#3816).
// The id is content-derived, so it is stable across re-renders only because decisions.md is
// append-only: a later line can supersede a line but never rewrites it.
// Stored ids are opaque to every reader, so a console.json written with the old 58-character id
// still reads and re-renders unchanged. Old-shape ids are not unique (several stored items can
// share one), so never join a stored old-shape id to a recomputed one.
// The 8-hex hash suffix of a coordination item's id, derived from the full decisions line.
// Exported so a reader that recovers a line from its item id mints the same hash.
function decisionLineHash(line) {
  return crypto.createHash('sha256').update(line).digest('hex').slice(0, 8);
}

function coordinationItems(snapshot, stagedIds) {
  const out = [];
  const model = tiebreakModel(snapshot);
  const lineSection = (line) => {
    const named = STAGED_FILE_RE.exec(line);
    if (named && stagedIds.has(named[1])) return classifyStagedItem(named[1]).section;
    if (/low-confidence|not directly verified|unconfirmed/i.test(line)) return SECTIONS.LOW;
    if (/contested|debate/i.test(line)) return SECTIONS.CONTESTED;
    return null;
  };
  const occurrences = new Map();
  for (const [i, line] of model.lines.entries()) {
    if (!/^- STAGED /.test(line) || parseTiebreakLine(line)) continue;
    if (model.settledAfter(i, model.keysOf(line), lineKeys(line))) continue;
    // Extension-anchored so trailing sentence punctuation (a period ending
    // the decisions.md line right after ".md") is never captured into the
    // filename — `.` is deliberately excluded from the body class.
    const named = STAGED_FILE_RE.exec(line);
    if (named && stagedIds.has(named[1])) continue;
    const section = lineSection(line);
    if (!section) continue;
    const seen = (occurrences.get(line) || 0) + 1;
    occurrences.set(line, seen);
    const hash = decisionLineHash(line);
    const repeatSuffix = seen > 1 ? `-${seen}` : '';
    out.push({ id: `decision:${line.slice(2, 60)}#${hash}${repeatSuffix}`, section, resolution: 'keep-staged', reason: SECTION_STANCES[section].reason });
  }
  // A can't-tell verdict no settled staged file carries is its own item; it takes Contested when
  // an earlier line for the same finding was a debate, else Low-confidence.
  for (const v of model.latestById.values()) {
    if (v.kind !== 'console' || model.absorbed.has(v.id)) continue;
    const contested = model.lines.some((line, i) => i < v.index && /^- STAGED /.test(line) && !parseTiebreakLine(line)
      && model.keysOf(line).includes(v.key) && lineSection(line) === SECTIONS.CONTESTED);
    out.push({ id: `tiebreak:${v.id}`, section: contested ? SECTIONS.CONTESTED : SECTIONS.LOW, ...consoleVerdictResolution(v) });
  }
  return out;
}

// The Low-confidence / Contested items alone, from readRunFiles' run-dir files (no members,
// grants or patch checks; engine-state.json is read but no engine item is built): staged
// review-* files, STAGED coordination lines, and can't-tell verdicts, each at its Approve-all
// default, plus the review-findings.json findings they were read with. resolveAll builds the same
// items but routes every can't-tell item by its recommendation (the unattended rule: `drop` digests,
// anything else files a verification task).
function findingItems({ runDir, deps }) {
  const snapshot = { ...readRunFiles({ runDir, deps }), patchChecks: {} };
  const stagedIds = new Set(snapshot.staged.map((s) => s.name));
  const items = [...stagedItems(snapshot), ...coordinationItems(snapshot, stagedIds)].filter((i) => FINDING_SECTIONS.includes(i.section));
  return { items, findings: snapshot.findings, decisions: snapshot.decisions, dropped: droppedByTiebreak(snapshot.decisions) };
}

// Every cell is escaped, ids included: a staged filename is producer-supplied
// text, so an unescaped `|` in one silently splits the row.
function cell(value) {
  return String(value).replace(/\|/g, '\\|');
}

// The refuted drops a human should still see (#3949 AC4): severity high or critical, in log order.
// Read-only — each is a final outcome with no console item. Lower severities stay auditable in
// decisions.md; a drop line with no (or an unrecognised) severity parses to a null severity and is omitted.
function droppedByTiebreak(decisions) {
  return decisionLines(decisions)
    .map(parseTiebreakLine)
    .filter((t) => t && t.kind === 'dropped' && (t.severity === 'high' || t.severity === 'critical'))
    .map((t) => ({ id: t.id, lens: t.lens, path: t.path, line: t.line, severity: t.severity, evidence: t.evidence }));
}

// The read-only "Dropped by tiebreak" block as lines, led by a blank line; [] when nothing dropped.
function renderDroppedBlock(dropped) {
  if (!dropped.length) return [];
  const lines = ['', '#### Dropped by tiebreak (read-only — no decision)', '', '| Path:Line | Lens | Severity | Evidence |', '|---|---|---|---|'];
  dropped.forEach((d) => lines.push(`| ${cell(`${d.path}:${d.line}`)} | ${cell(d.lens)} | ${cell(d.severity)} | ${cell(d.evidence ?? '—')} |`));
  return lines;
}

function renderRows({ items, cleanup, merge, intro, dropped = [] }) {
  const lines = ['### Wrap-Up Review Console (auto-resolved at unattended)', '', intro, '', '| # | Section | Item | Resolution | Reason |', '|---|---|---|---|---|'];
  items.forEach((it, i) => lines.push(`| ${i + 1} | ${cell(it.section)} | ${cell(it.id)} | AUTO-RESOLVED: ${cell(it.resolution)} | ${cell(it.reason)} |`));
  lines.push(`| ${items.length + 1} | Cleanup actions | cleanup-procedures.md items | AUTO-RESOLVED: ${cell(cleanup.resolution)} | ${cell(cleanup.reason)} |`);
  lines.push('', `Merge: **${merge.resolution}** — ${merge.reason}`);
  lines.push(...renderDroppedBlock(dropped));
  return lines.join('\n');
}

// A Phase exit record (#6143) traces a phase boundary, not an applied decision, so it is not counted.
function renderTable(result) {
  const autoCount = decisionLines(result.snapshot.decisions)
    .filter((l) => /^- AUTO /.test(l) && (parseEntry(l) || {}).location !== PHASE_EXIT_STEP).length;
  return renderRows({ items: result.items, cleanup: result.sections.cleanup, merge: result.merge, dropped: result.droppedByTiebreak, intro: `Auto-applied entries in decisions.md: ${autoCount} (already in commits — override = revert).` });
}

// The idempotent re-render: a console.json already carrying `resolved: true`
// is re-shown verbatim (#1932 I3) — no snapshot is read and nothing is
// re-resolved, so the stored items ARE the table. Two item shapes reach here:
// this CLI's own ({section, resolution, reason}) and `_shared/console-on-pr.md`'s
// ({kind, summary, stagedHash, commentId}) once the reconciler has executed a
// PR-rendered console. Every column falls back per field so the second shape
// renders as recorded data rather than a row of `undefined`.
function renderStoredTable(consoleJson) {
  const cj = consoleJson || {};
  const items = (Array.isArray(cj.items) ? cj.items : []).map((it) => ({
    id: it.id || it.kind || '—',
    section: it.section || '—',
    resolution: it.resolution || 'recorded',
    reason: it.reason || it.summary || '',
  }));
  return renderRows({
    items,
    cleanup: SECTION_STANCES[SECTIONS.CLEANUP],
    merge: cj.merge || { resolution: 'unknown', reason: 'not recorded in console.json' },
    dropped: Array.isArray(cj.droppedByTiebreak) ? cj.droppedByTiebreak : [],
    intro: `Already resolved at ${cj.at || 'an unrecorded time'} — re-rendered from console.json; nothing re-resolved.`,
  });
}

// resolveAll is always unattended (console-auto): a can't-tell item routes by the tiebreak's
// recommendation (#4679). `drop` digests (a line in the materiality digest, nothing filed); every other
// recommendation (`file`, or none) files a verification task — an item with no recommendation
// is never digested. Approve-all (findingItems) keeps its own
// recommendation-driven default (approveAllDefault) for a present human, and files `needs:definition` records.
const UNATTENDED_FILED_REASON = 'unattended: can\'t-tell finding filed as a verification task (needs-verification)';
// A `drop` item whose fingerprint another item's filing already covers: it rides on that filing, nothing digested.
const UNATTENDED_SHADOWED_DROP_REASON = 'unattended: can\'t-tell finding the tiebreak recommended dropping — its fingerprint is covered by another item\'s verification-task filing in this batch, so nothing is digested';
const UNATTENDED_DIGESTED_REASON = 'unattended: can\'t-tell finding the tiebreak recommended dropping — logged to the materiality digest (tiebreak-cant-tell), nothing filed';

// A multi-spec per-spec run dir is {pipelines}/{parent-run-id}/spec-{N}: name the parent run too.
function runIdOf(runDir) {
  const base = path.basename(runDir);
  return /^spec-\d+$/.test(base) ? `${path.basename(path.dirname(runDir))}/${base}` : base;
}

// Control mode (#4620): an item a human must decide is carried into the acceptance packet as a
// decision fact instead of being left unresolved. refused (no Defer-reason) is a gate rejection the
// packet carries too; stale patches and filed can't-tell items are not (re-derived / already filed).
const CARRIED_RESOLUTION = 'carried';
const CARRY_FROM = Object.freeze([...UNRESOLVED_RESOLUTIONS, 'refused']);

// Control mode (#4621): a wrap-up upstream-feedback item the stance files is filed only into a repo this
// project owns; any other target is held and carried to the packet as a decision fact. Hand-off drafts
// (`upstream-draft-*`) are `pending` and keep the carry above. deps.upstreamOwnership() is read lazily, once,
// and only when such an item exists; absent, throwing or empty it leaves every target owner-unresolved.
const UPSTREAM_OWNERSHIP_NONE = Object.freeze({ ownerContext: null, ownedOwners: Object.freeze([]) });

function routeUpstreamItems(items, { snapshot, deps, runDir, facts }) {
  // `unattended` is the ceiling resolveAll runs at; ownedUpstreamFiling comes from controlMode alone, so any
  // ceiling would give the same permission here.
  const permissions = bookkeepingPermissions('unattended', { controlMode: true });
  const textByName = new Map(snapshot.staged.map((s) => [s.name, s.text]));
  let ownership = null;
  const readOwnership = () => {
    if (ownership !== null) return ownership;
    try {
      ownership = (typeof deps.upstreamOwnership === 'function' && deps.upstreamOwnership()) || UPSTREAM_OWNERSHIP_NONE;
    } catch {
      ownership = UPSTREAM_OWNERSHIP_NONE;
    }
    return ownership;
  };
  return items.map((it) => {
    if (it.section !== SECTIONS.UPSTREAM || it.resolution !== 'filed' || !it.id.startsWith('wrap-up-upstream-')) return it;
    const { ownerContext, ownedOwners } = readOwnership();
    // An unreadable file has no text, which parseStagedUpstream reads as '' — no target line, so it holds as external.
    const staged = parseStagedUpstream(textByName.get(it.id));
    const verdict = upstreamFilingRoute({ permissions, targetRepo: staged.targetRepo, ownerContext, ownedOwners, filingTarget: UPSTREAM_FILING_TARGET });
    if (verdict.route === 'file') return { ...it, reason: `control mode: owned target ${verdict.targetRepo} — filed with no prompt` };
    // Only `file` files: any other verdict holds (reason `external` when it names none), so an unexpected one fails closed.
    const reason = verdict.reason || 'external';
    const fact = upstreamDecisionFact({ id: it.id, targetRepo: staged.targetRepo, title: staged.title, body: staged.body, reason, runDir, staged: true });
    facts.push(fact);
    return { ...it, resolution: CARRIED_RESOLUTION, carriedFrom: 'filed', reason: `carried to the acceptance packet as ${fact.id} — held: ${reason}` };
  });
}

function resolveAll({ runDir, policy, deps, controlMode }) {
  if (policy !== 'console-auto') throw new RangeError(`unsupported policy: ${policy} (expected console-auto)`);
  const snapshot = readSnapshot({ runDir, deps });
  const stagedIds = new Set(snapshot.staged.map((s) => s.name));
  let items = [...stagedItems(snapshot), ...engineItems(snapshot, stagedIds), ...coordinationItems(snapshot, stagedIds)]
    .map((it) => {
      if (!it.tiebreak) return it;
      return isDropRecommended(it.tiebreak)
        ? { ...it, resolution: 'digested', reason: UNATTENDED_DIGESTED_REASON }
        : { ...it, resolution: 'filed', reason: UNATTENDED_FILED_REASON };
    });
  // Control mode (#4620) carries only CARRY_FROM items; a can't-tell item is already `filed` or `digested`
  // above (#4679), so the carry and the digest routing below never touch the same item.
  const decisionFacts = [];
  if (controlMode === true) {
    // Before the carry below, so a held upstream item (now `carried`) is not carried twice.
    items = routeUpstreamItems(items, { snapshot, deps, runDir, facts: decisionFacts });
    items = items.map((it) => {
      if (!CARRY_FROM.includes(it.resolution)) return it;
      const fact = decisionFactFor(it, { runDir, staged: stagedIds.has(it.id) });
      decisionFacts.push(fact);
      return { ...it, resolution: CARRIED_RESOLUTION, carriedFrom: it.resolution, reason: `carried to the acceptance packet as ${fact.id} — ${it.reason}` };
    });
  }
  const sections = { cleanup: { ...SECTION_STANCES[SECTIONS.CLEANUP] } };
  const merge = mergeResolution(snapshot, deps);
  const mergeStale = mergeStaleFor(merge, snapshot);
  const runId = runIdOf(runDir);
  const filings = planFilings({ items, findings: snapshot.findings, runId, unattended: true });
  // A finding filed and digested in one batch (two items sharing a fingerprint, `file` and `drop`): the record
  // wins, as an existing record wins over a digest line — the digested twin resolves `filed` and plans no digest.
  const { digests, shadowed } = planDigestsBesideFilings({ items, findings: snapshot.findings, runId, filings });
  if (shadowed.size > 0) {
    items = items.map((it) => (shadowed.has(it.id) ? { ...it, resolution: 'filed', reason: UNATTENDED_SHADOWED_DROP_REASON } : it));
  }
  const result = { ceiling: 'unattended', items, sections, merge, mergeStale, droppedByTiebreak: droppedByTiebreak(snapshot.decisions), filings, digests, snapshot, decisionFacts };
  result.table = renderTable(result);
  return result;
}

module.exports = { CARRIED_RESOLUTION, CARRY_FROM, UNATTENDED_SHADOWED_DROP_REASON, decisionLineHash, SECTIONS, SECTION_MAP, SHADOW_DUP_RE, SHADOW_DUP_OUTCOMES, CANONICAL_PREFIXES, STAGING_EXEMPTIONS, stagingExemption, nearestCanonicalPrefixes, SECTION_STANCES, ENGINE_ROW_SECTIONS, SDD_RULING_REASONS, sddRulingDeferralReason, SDD_RULING_RATIFY_ACTIONS, sddRulingRatifyAction, sddRulingRoute, SDD_RULING_ROUTES, RATIFY_FILES_RECORD_REASON, REFERENCE_REPAIR_REASONS, classifyStagedItem, readSnapshot, resolveAll, recheckMerge, readMembers, findingItems, refusedStagedNames, runIdOf, cell, renderDroppedBlock, parseTiebreakLine, approveAllDefault, renderTable, renderStoredTable, drainOverlapHoldPrs, findingKey, lineKeys, DEBATE_CONVERGED_RE };
