---
name: fact-validated-narration
description: Use when a skill emits LLM-written prose that cites external facts — a report, a digest, a dashboard — and a fabricated citation would be indistinguishable from a real one. Splits the work into gather / narrate / render, validates every citation against the gathered fact set, and names the free-text channels that must be neutralized before anything renders. Also use, for the free-text channel rules alone, when code publishes model-written text to GitHub that cites nothing — an issue it files, a comment, a pull request body. Keywords - fact pack, narration, citation validation, refs, injection, neutralize, truncated, partial gather, never invent, agent verdict, evidence quote, tiebreak, issue body, filed issue, autolink, backlink, mention, inert.
---

# Fact-Validated Narration — Gather, Narrate, Validated Render

A skill that writes prose about external facts — what shipped last week, what the queue looks like,
what a judge found — has a failure mode no reviewer can see from the output: a fabricated PR number,
a mis-attributed author, or a confident "nothing happened this period" that was actually a failed
API call. The prose reads identically either way. The discipline below is what makes the output's
truthfulness a property of the pipeline rather than of the model's care on that particular run.

`/claude-tweaks:activity` (#2757) is the shipped instance this generalizes from.

## The three-stage split

1. **Gather (deterministic).** A CLI writes a fact set to a file: `schemaVersion`, the rows, a
   per-call fail-safe `failures[]`, and a `truncated[]` signal for every row cap it hit. It never
   writes prose.
2. **Narrate (model).** The model reads the fact set and writes a *structured* file — items with
   text plus a `refs[]` array of fact ids. `refs[]` is the **only** citation channel. The model
   never writes a link, never writes the final document, and never writes a number the fact set
   does not contain.
3. **Render (deterministic).** A second CLI resolves every ref against the fact set and emits the
   final document. Anything a ref does not back is not a citation, whatever it looks like.

The model is between two deterministic processes and touches neither the input nor the output
artifact. That is the whole point: the narration step cannot invent a citation that survives,
because it is not the thing that writes citations.

## Ref resolution has three outcomes, not two

Absent, ambiguous, and unparseable each get their **own** warning form in the rendered output.
Collapsing them into one "dropped" case destroys the signal that tells a reader whether the gather
came back short or the narration went wrong. This is `parse-signal-discipline`'s rule applied to a
citation channel — read that skill for the general shape; this is the citation-specific instance.

## Enumerate every free-text channel before writing the renderer

Not one channel per review round. Write down, up front, every string in the output that did not come
from a validated ref, and neutralize all of them in one pass.

The obvious two are item text and headings. The third — the one #2757's whole-branch review caught,
after two earlier fix rounds had each closed exactly one channel — is the **gather step's own
failure messages**, which carry remote-controlled text (a repo name, a `gh` stderr body) straight
into the document. If you are discovering channels one review round at a time, you have not
enumerated; you are patching.

The rule this skill teaches is the enumeration discipline, not the list. The list is always longer
than it looks.

Test a neutralizer against each hostile shape glued to every allowed neighbouring character (`-`,
`.`, `_`, `(`, a letter, the start of the string), not only after a space. The test must go red when
the boundary is narrowed back. #5219's `reduceDetail` passed seven task reviews on space-separated
inputs, while `-C/Users/me/x` and `foo./home/me/.ssh` reached a public comment untouched.

A neutralizer that removes text can splice what was around it into a new hostile shape: removing `#7`
from `h#7ttps://github.com/o/r/issues/5` leaves a live issue URL, and removing `#1` from `<!#1--`
leaves a comment opener. #5269's `neutralize` in `plugin/bin/lib/driver/events.js` repeats its
removals until the text stops changing, and escapes `<!--` only after that loop. Test each removal
against an input built so that removing it forms the next shape (the `#5269 AC2` rebuilt-reference
and `#5269 AC4` comment-opener tests in `tests/bin-lib/driver/run.test.js`), and keep the loop
linear (`regex-scan-linearity`).

Settle which shapes are live by asking GitHub's renderer, not the autolink spec or memory:
`gh api markdown -f mode=gfm -F context={owner}/{repo} -f text='…'` (`-F`, not `-f`, fills the
placeholders from the current repository). #5352's spec said a bare
`github.com/o/r/issues/5` URL autolinks. The probe showed the host never links, and the reference is
the `owner/repo/issues/N` path itself, whatever precedes the owner (only `_` stops it), so `neutralize`
gained `PATH_REF`. Probe against a repository that exists: #5269 pinned
`xhttps://github.com/o/r/issues/5` as surviving from a probe against one that does not, and #5352
had to flip that pin.

Reuse `neutralize` in `plugin/bin/lib/driver/events.js` before writing another neutralizer, even
where the text cites nothing: model text filed as a public issue body or comment is the same
channel. A neutralizer written from memory starts the round-by-round discovery again. #6385's
engine files a reviewer's outside defect as a new issue; its spec listed only `@` mentions and `#N`,
and `inert` in `plugin/bin/lib/engine/findings.js` was written for those two. A later review round
found full issue and pull request URLs still live (`9c46773c7d`), a shape `neutralize` had handled
since #5269, along with `GH-12`, the bare `owner/repo/issues/N` path and `<!--`. When a caller
cannot use `neutralize` as it is (it flattens line breaks, which a multi-paragraph issue body
needs), take its patterns and its tests, not a fresh list.

## A partial gather is never an empty period

`failures.length === 0` belongs in the "nothing happened in this period" predicate. Without it, a
gather that failed every single call renders as a clean, confident "no activity" report — the
highest-cost failure available to a document a human forwards to their manager. See
`isEmptyPeriod` in `plugin/bin/lib/activity/render.js`.

## Row-cap truncation is a rendered signal, not a silent slice

Any cap the gather applies appears in the output. A report that quietly dropped rows 51-200 is
wrong in a way the reader cannot detect.

## Shipped instance to cite

- `plugin/bin/lib/activity/gather.js` — the gather half (`schemaVersion`, per-call fail-safe
  batching, `failures[]`, `truncated[]`).
- `plugin/bin/lib/activity/render.js` — the validating half: `citableRefs`, `resolveRef`, `inline`,
  and `isEmptyPeriod`'s `failures.length === 0` clause.
- `plugin/skills/activity/SKILL.md` — the prose contract the two CLIs bracket.
- `tests/bin-lib/activity/render.test.js` — the injection and failed-gather cases.
- `tests/activity-never-invent-conformance.test.js` — the prose pin.

## Second instance: an agent verdict's evidence quote (#3945)

`plugin/bin/lib/tiebreak.js` applies the same split to an agent's verdict instead of a report. The
`/review` tiebreak agent (`plugin/skills/review/step3-tiebreak.md`) narrates a reply whose only
citation channel is its `Evidence: {path}:{line} {quote}` line, and `resolveTiebreak` is the
deterministic half. Its `evidenceProblem` re-reads the cited file through the injected `readFile`
and accepts the quote only when the whitespace-squashed text appears in the window of
`LINE_TOLERANCE_REPRODUCTION_WIDE` lines around the finding's line and carries three or more
consecutive word characters. Every other case — a `could-not-parse` reply, a non-`DONE` status,
missing evidence, a path mismatch, a quote the window does not contain — resolves to can't-tell,
never to confirmed or dropped. That is "a partial gather is never an empty period" in verdict form:
an unverifiable reply fails toward scrutiny.

Its free-text channels were again found one review round at a time, across #3945 and #3947: a
whitespace-only quote that every window contains, a one-character quote, a cited line far from the
finding, and a line break in an echoed finding field that could forge a second `decisions.md`
verdict line. The channels it now closes are the quote (squashed, content-checked, matched inside
the window), the echoed `lens`/`path`/`line` fields (`badEchoedField` refuses a line break or the
`tiebreak:` marker), and the word `Confirmed`, which `neutralize` lowercases because
`plugin/bin/lib/console/resolve.js` lets a later AUTO line carrying it supersede a STAGED line. The
quote parser can also fail the other way: a backtick-led source line quoted as a Markdown code span
was mangled by the wrapper strip, so a correct refutation became can't-tell (#3947). Pin both
directions in `tests/bin-lib/tiebreak.test.js`.

## Third instance: the acceptance packet (#4611)

`plugin/bin/acceptance-packet.js` runs `gather`, then narration, then `render`, over
`plugin/bin/lib/wrap-up/packet-gather.js`, `packet-validate.js` and `packet-render.js`
(contract: `plugin/skills/_shared/acceptance-packet.md`). The narrative's `refs[]` is the citation
channel, and the output is a comment on the record. It adds four things to the rules above:

- **A ref can resolve and still contradict its claim.** `placeClaim` in `packet-validate.js` moves a
  claim whose wording asserts verification (`VERIFICATION_CLAIM_RE`), and any `risk-proofs` claim,
  when a check or story it cites failed or never ran. It lands in Tried to break or Couldn't test,
  and `movedLine` renders the fact's status beside it. Checking only that the id exists would publish
  "tests pass" citing a failed test.
- **Check what Markdown and the forge make live, not only what the text says.** `inline` in
  `packet-render.js` neutralizes block starts, character references and every autolink shape
  (`#12`, `GH-12`, `@mention`, `owner/repo#12`). Once again these were found a round at a time:
  `GH-12` reached the whole-branch review after two hardening commits.
- **Credentials are a channel too.** `findCredentialInText` screens claims, reasons, ids and plan
  lines, and the matched text never renders. Its key forms also grew by review round, ending with
  `apiKey` and `config[token]`.
- **Side files and stale outputs count.** `--dropped-out` could carry an interpolated reason until it
  wrote only the validator's fixed `reasonKind`. `gather` removes an earlier `--out` and `render` an
  earlier `--out` and `--dropped-out`, so a failed run cannot leave an old file that reads as this one.

Pins: `tests/bin-lib/wrap-up/packet-validate.test.js`, `tests/bin-lib/wrap-up/packet-render.test.js`,
`tests/acceptance-packet-cli.test.js`.

The packet's recording fact (#4612) added two more channels, found the same way:

- **The fact the narrator reads is a channel, not only the rendered page.** A render-time screen
  keeps a secret off the record but not out of the model's context or the session transcript.
  Gather writes the redacted form of the recording's `text`, `captions` and `failure` into the fact,
  with the count in `redactions` (`redactText` in `plugin/bin/lib/walkthrough/redact.js`), and
  `renderRecordingSection` in `packet-render.js` still redacts at one choke point, so a hand-built
  fact cannot leak. The build first redacted only at render; the final review moved it into gather too.
- **A link's path is a channel.** `checkLink` in `packet-links.js` refuses a bearer-shaped path
  segment, and review found two spellings it read past: a `;` path parameter (`/a;{value}`) and a
  route held in a hash-router fragment or a rooted query value (`#/reset/{value}`,
  `?next=/reset/{value}`). `parameterRefusal` and `pathRefusal` read both now.

Pins: `tests/bin-lib/walkthrough/redact.test.js`, `tests/bin-lib/wrap-up/packet-links.test.js`,
`tests/bin-lib/wrap-up/packet-recording.test.js`.

The pipeline driver's acceptance worker (#5228, `plugin/bin/lib/driver/acceptance.js`) narrates the
same packet with no human reading it before it posts, which adds one more rule:

- **The render's counts are the caller's signal, not only the reader's.** `acceptance-packet.js render`
  drops or screens a claim, writes a warning line into the packet, and still exits 0 with `dropped` and
  `screened` counts on stdout. A person reading the packet sees the warning, but an automated caller that
  checks only the exit code does not. Until review's gap sweep, a no-parent packet whose Try it steps
  had all been dropped was still posted, labelled and reported completed. The driver now parses both
  counts and stops with nothing posted when either is non-zero or unreadable.

Pins: `tests/bin-lib/driver/acceptance.test.js` (the `dropped claims` and `screened claims` rows).

## When to use

- Adding or reviewing a skill whose output is model-written prose over facts gathered from outside
  the session — a report, a digest, a dashboard, a judge's rationale.
- Reviewing an existing one and checking whether the model can reach the output file directly, or
  whether any string in the rendered document bypasses ref validation.

## When not to use

- The output is deterministic (a table rendered straight from data with no model step) — there is no
  narration to validate.
- The facts are all inside the session's own transcript and a reader can check them without leaving
  it. The cost this skill pays for is specifically the unverifiable external citation.

## Nearest skills, and why this is separate

- `run-directory-fact-packs` owns the gather-side envelope and the anchored read-only CLI, but stops
  at the pack — it has no opinion on what a model may write from one.
- `parse-signal-discipline` owns one of the four elements (the unparseable case); cited above, not
  duplicated here.
- `gh-api-module-pattern` owns the seam the gather shells out on.

## Origin

Staged by the batch curation pass of run `2026-09-21T213441-spec-2697-2757-2758-2759` (from
`spec-2757/staged/reflect-3.md`, run ledger #13) and created at that run's consolidated Review
Console under the Skill updates section's Approve-all default.

**Reusability.** Two shipped instances: `activity` (#2757) and `/review`'s tiebreak resolver
(#3945, above), so the fold-into-`run-directory-fact-packs` fallback this file was created with no
longer applies. The complexity criterion was met from the start: each instance's channel list was
discovered one channel at a time across fix rounds and a whole-branch review.
The acceptance packet (#4611, above) is a third.
