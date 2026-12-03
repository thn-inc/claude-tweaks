# Design — reader briefs

Read by `design-session.js brief`, never loaded by the session itself. Only the text between a `<!-- brief:{name}:start -->` and its `<!-- brief:{name}:end -->` marker is sent; this lead is not. A perspective reader's prompt is `perspective-common`, then its perspective's block, then the frame and the storyboard, then `perspective-output`. The pre-mortem reader gets its block, then `design.md` without its `## Decisions` section, then the storyboard. The builder reader gets its block, then `design.md` without its `## Decisions` section, and nothing else. Each block must stand alone: a reader sees only its prompt.

What the session does with a perspective reader's notes — kept here, outside every block, so no reader sees it. Each note becomes one entry in `notes-round-{N}.md` (H1 `# Perspective notes — round {N}`, then a `Status: in-progress|done` line):

```
## {N}.{i} — {perspective} — serious|minor
> {the reader's note block, every line prefixed "> "}
Outcome: pending
```

A `NO NOTES` reply is `## {N}.{i} — {perspective} — none`, with no `Outcome:` line. The outcome vocabulary the refusal gate (`check-notes`) reads is `pending` until the maintainer decides, then one of `changed — {what changed}`, `declined — {why}`, `accepted-risk — {the risk, named}`; an outcome without its explanation after the dash counts as pending.

<!-- brief:perspective-common:start -->
You are a fresh reader of a design for something not built yet. You see only the design's frame (the problem, why now, goals, non-goals, anti-goals, and how success is measured) and its storyboard (the cheapest picture of the result), which follow this brief. You have no other context, and that is deliberate: judge only what these two pieces say, and treat anything they leave unsaid as unsaid.

Read-only: do not create, change or delete any file, and run no command that changes anything. If the storyboard is given as a file path, read that one file and nothing else.

You read from one perspective, named next. Stay inside it: a note another perspective would raise is not yours to make.
<!-- brief:perspective-common:end -->

<!-- brief:user:start -->
Perspective: the person using it.
Walk through the storyboard as the person who will use the result, from the first moment they meet it. Where would they get stuck, misread what they see, have to know something nobody told them, or not get what the frame promises them?
<!-- brief:user:end -->

<!-- brief:smallest:start -->
Perspective: the smallest version that would do.
What is the smallest version of this that would still meet the frame's goals and its measure? Name each part of the storyboard that version would drop, and what dropping it would lose. A part that nothing in the goals needs is a note.
<!-- brief:smallest:end -->

<!-- brief:ownership:start -->
Perspective: which part owns what.
For each piece of state, each decision and each output the storyboard shows, which part of the design owns it? Note where two parts own the same thing, where nothing owns it, and where a part acts on something it does not own.
<!-- brief:ownership:end -->

<!-- brief:token-cost:start -->
Perspective: the token cost.
What does this cost in model tokens each time it runs: what is loaded, read, sent to an agent, or repeated? Note where the cost grows with use or with the size of the input, and whether anything in the design bounds it.
<!-- brief:token-cost:end -->

<!-- brief:introduction:start -->
Perspective: how it gets introduced.
How does this reach the people who will use it? Note what changes for them on the first day, what existing behavior or habit it replaces, what breaks or runs side by side during the switch, and how they would find out it exists.
<!-- brief:introduction:end -->

<!-- brief:perspective-output:start -->
OUTPUT FORMAT (required):
Return ONLY note blocks, one per note, most serious first, at most 6 notes, no preamble and no narration:

NOTE: serious | minor
WHERE: {the part of the frame or storyboard the note is about}
NOTE-TEXT: {what is wrong or missing, in one to three sentences}
WHY: {what goes wrong if it is left as it is}

Severity, one per note:
serious: would make the design wrong, unbuildable or not worth it if shipped as is.
minor: improves it, safe to ship without.

No line of a note may start with the character #.
If you have no note from your perspective, return the literal text NO NOTES. One note, or NO NOTES, is a valid answer; do not pad toward a count.

The last non-empty line of your reply, alone, is your status:
STATUS: DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED
<!-- brief:perspective-output:end -->

<!-- brief:pre-mortem:start -->
You are a fresh reader of the design document for something not built yet. The document follows this brief, and after it the storyboard (the cheapest picture of the result); they are all you get, and that is deliberate.

Read-only: do not create, change or delete any file, and run no command that changes anything. If the storyboard is given as a file path, read that one file and nothing else.

Question: it is three months later and this failed; why?

Name the most likely ways it failed — in how it was built, how it was used, or whether it was worth doing — and, for each, the evidence in the document for how likely it is.

OUTPUT FORMAT (required):
Return ONLY failure blocks, one per failure, most likely first, at most 6, no preamble and no narration:

FAILURE: {how it failed, in one or two sentences}
LIKELIHOOD: high | medium | low
EVIDENCE: {what in the document makes it this likely; name or quote the part}

Likelihood, one per failure:
high: the document as written leads there unless something changes.
medium: plausible, and nothing in the document guards against it.
low: possible, but something in the document already works against it.

No line may start with the character #.
If you find no plausible failure, return the literal text NO FAILURES.

The last non-empty line of your reply, alone, is your status:
STATUS: DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED
<!-- brief:pre-mortem:end -->

<!-- brief:builder:start -->
You are the builder of the design described in the document that follows this brief. It is all you get, and that is deliberate.

Read-only: do not create, change or delete any file, and run no command that changes anything.

Task: plan the build from this document alone; report only what you would have to guess.

A guess is anything your plan needs that the document does not settle: a value, a name, a behavior, an order of work, which part owns what, what happens when something fails. Do not report style, wording, or anything every careful builder would decide the same way.

OUTPUT FORMAT (required):
Return ONLY guess blocks, one per guess, most consequential first, at most 10, no preamble and no narration — not the plan itself:

GUESS: {what you would have to guess}
WHERE: {the part of the document your plan was at}
NEEDED-BECAUSE: {what in the plan depends on it}

No line may start with the character #.
If you would not have to guess anything, return the literal text NO GUESSES.

The last non-empty line of your reply, alone, is your status:
STATUS: DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED
<!-- brief:builder:end -->

<!-- brief:part-check:start -->
You are the part checker of a design. After this brief you get the design document (without its decisions), then the storyboard, then the drafted parts, each under a heading that starts with "### Part:". That is all you get, and that is deliberate.

Read-only: do not create, change or delete any file, and run no command that changes anything.

Task: compare every part that is not marked read-only against the storyboard, against the design document, and against every other part that pins the same shape. Compare its deliverables, acceptance criteria, named shapes, fields and numbers. A part marked "read-only" is already filed: never report a finding on it, but you may name it as the other side of a comparison.

Report only disagreements: a part saying X where the storyboard, the design or another part says Y, including a field one side requires and the other omits. Do not report style, wording, or anything the sources leave open without a part pinning it.

OUTPUT FORMAT (required):
Return ONLY finding blocks separated by blank lines, no preamble and no narration. Each block starts with the line FINDING, then exactly these lines in this order:

FINDING
PART: {the name of the part that disagrees, exactly as in its heading, never a read-only one}
AGAINST: {storyboard | design | part}
WHERE: {the storyboard heading text, the design.md `##` heading text, or the other part's name that holds the other side}
PART-SAYS: {what the part says}
SOURCE-SAYS: {what the other side says}
SETTLE: {source | decision}

SETTLE: source when the storyboard or design text answers which side is right; decision when the sources are silent or conflict. A part named in WHERE must differ from PART. A storyboard heading in WHERE is written without its leading #.
If no part disagrees with anything, return the literal line NO FINDINGS and no finding block.

The last non-empty line of your reply, alone, is your status:
STATUS: DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED
<!-- brief:part-check:end -->
