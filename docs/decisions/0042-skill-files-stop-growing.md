# 0042. Skill files stop growing: a growth-only word ratchet over every SKILL.md

- **Status:** accepted
- **Date:** 2026-12-03
- **Context:** #6521 and the factory design's "Amendments of 2026-12-03"; amends [0024](0024-skill-size-limits-guard-platform-limits-only.md) for growth only

## Context

Skill files only grow. Measured on 2026-12-03, the 42 `plugin/skills/*/SKILL.md` files hold 158,079
words (`wc -w`). They held 131,486 words on 2026-09-15. Commit 04302060ef (#4168) grew
`reflect/SKILL.md` from 3,518 to 3,742 words, and nothing failed.

[0024](0024-skill-size-limits-guard-platform-limits-only.md) rejected per-file ceilings, because a
byte ceiling tuned per file is a cliff: two branches each green alone merge into a file over the
line, and `main` goes red. The only size check left is the Read-limit rail, which guards a platform
limit and says nothing about growth far below it.

The factory design's "Amendments of 2026-12-03" says that a constraint that must hold is a check
whose error says what to do, and that a rule in text is deleted when its check exists.

## Decision

Skill files stop growing. The 42 `SKILL.md` files are ratcheted by word count.

- Each file has a line in `tools/skill-word-baseline.txt`: its path and its word limit.
- A count over its limit fails, unless the line carries a dated exception that allows it.
- A new `SKILL.md` with no line fails until it is given one.
- A count under its limit never fails. A local run lowers the line to the new count, so a shrink
  is kept. A CI run never rewrites the file.
- `tools/skill-word-ratchet.js` is the check, and `tests/skill-word-ratchet.test.js` runs it over
  the checkout. Its error names the file, the count, the limit and what to do.

**What this amends in 0024.** 0024 rejected per-file ceilings. This decision allows a per-file limit
for growth only. It counts words, not bytes, and it never fails on a lower count. While every
baseline line on `main` is current, two merging branches cannot turn `main` red: each can only
shrink a file or hold it. A stale line breaks that (see Consequences). The Read-limit rail still
blocks oversize. No byte ceiling returns.

**The baseline is the second source of skill-size numbers.** `budgets.js` stays the one place in
code that defines a byte or token limit. `tools/skill-word-baseline.txt` is the second source and
holds the word limits. It is data, not code, and sits outside the trees
`tests/skill-size-single-source.test.js` scans. That test names it in `SECOND_SOURCES`, checks that
it parses, and checks that this decision exists.

**The principle.** A lesson a check can hold goes to a check. A rule in text is deleted when its
check exists, and when in doubt, delete it. Each kind of knowledge has one home: code, a check, a
commit message, an issue or a decision file, or a short convention document.

## Consequences

- Sub-files under a skill's directory are not ratcheted. This gap is accepted: the rail still bounds
  them, and the 42 entry files are where the growth was measured.
- A learned-skills PR that grows a `SKILL.md` goes red. Decision 0040's merge-when-green no longer
  covers it: the change needs a dated exception line or a cut elsewhere in the file.
- The `docs/skill-authoring.md` section this record originally asked for is held by maintainer
  ruling until the measured period after slice 2 ends (hub item 289). `docs/workers/skill-text.md`,
  the scored worker convention engine workers read for `plugin/skills/**`, is pinned to that file by
  a sha256 `Source:` line, and `tests/bin-lib/engine/conventions.test.js` checks the pin.
- The `docs/skill-authoring.md` **Size** paragraph still calls the rail the only blocking limit. It
  stays knowingly stale while that hold lasts.
- A stale baseline line gives silent headroom. CI never writes the file, the engine's Test step
  restores the tree after its test command, and a local run lowers nothing when impact selection
  does not pick the test. A shrink merged without a local run leaves a stale line, and that file
  can regrow to the old limit with no exception line until a local run lowers it. If another
  branch lowers the same line, the two can merge into a red `main`. The mechanism that closes this
  is a follow-up awaiting a maintainer decision.
- Prose that called the Read-limit rail "the only size limit that blocks" now says "the only byte
  limit that blocks".

## Alternatives considered

- **A total-word budget across all skills.** Rejected: one file's growth hides behind another's
  cut, and the total gives a reader no file to fix.
- **A byte ceiling per file.** Rejected: it is the cliff 0024 removed. A byte count also moves with
  edits that add no meaning.

**Revisit when** a limit line is raised by an exception more often than it is lowered by a shrink,
or the measured period after slice 2 ends and the `docs/skill-authoring.md` section lands.
