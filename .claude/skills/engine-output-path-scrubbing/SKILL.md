---
name: engine-output-path-scrubbing
description: Use when adding or changing engine text that can hold a path on this machine — a `waiting` or `held` event, a printed waiting, held or fault line, a `waitingText` case, a setup fault's message — in `plugin/bin/lib/engine/` or `plugin/bin/engine.js`, or any other text the plugin publishes off the machine that can carry a run-dir path (a PR or issue body, such as the PR body's Resume line), or a test that asserts such text. Covers the two audiences (events leave the machine, the terminal line is for the person at the keyboard), which scrubber each uses, why callers hand `waitFor` the unscrubbed text, and how to assert a scrubbed path portably. Keywords - engine, scrub, pathScrubber, sayScrub, <engine folder>, ~, waitFor, waitSetup, waitingText, hold, faulted, event text, terminal line, allowance path, redact, redactOrWithhold, issue body, readings, PR body, Resume line, isRepoRelativeRunDir.
---

# Engine output path scrubbing

## Overview

One engine text often has two renderings. The `waiting` or `held` event leaves the machine (other repositories and readers copy the events files), so it holds no path of this machine. The line printed to the terminal is for the person who has to fix something, so it keeps the path they must act on. #6392 decided this for the waiting line after the per-task review had first accepted the fully scrubbed form, which hid the allowance file the person was meant to write.

The same two audiences apply outside the engine. #6421 settled it for the PR body's Resume line: the published line carries the repository-relative run dir (`.claude-tweaks/pipelines/<id>`, normalized by `composeResumeLine` in `plugin/bin/lib/flow/pr-body.js`), never an absolute path. Its readers, `pr-resume-line.js` and `stale-claim-pr.js --resume`, go through `resumeVerdict`, which recognizes that form only through `isRepoRelativeRunDir` (`plugin/bin/lib/run-dir-guard.js`), join it onto the main checkout, never the cwd (IL-127), and print the absolute path only to the terminal of the person resuming. A new PR- or issue-body composer that carries a path follows the same split.

## Key Patterns

### Two scrubbers on the item state

`makeState` in `plugin/bin/lib/engine/item-state.js` builds both from `pathScrubber`:

| Scrubber | Replaces | Used for |
|---|---|---|
| `s.scrub` | the engine folder with `<engine folder>`, the home with `~` (longest root first; real and given forms; a root cut by an earlier `...` is dropped) | every event's `text`, and any other field written into an event (`question` on a gap hold) |
| `s.sayScrub` | the home with `~` only | the printed `waiting (...)` line in `waitFor` |

### Hand `waitFor` the unscrubbed text

`waitFor` scrubs twice from the same input: `s.scrub` for the event, `s.sayScrub` for the line. Text that a caller already passed through `s.scrub` reaches the terminal as `<engine folder>/...`, and the person cannot act on it. `failure` in `plugin/bin/lib/engine/run-item.js` therefore hands `waitSetup` `faultText(err)`, not its own scrubbed `text`. A new caller of `waitFor` or `waitSetup` does the same.

The same holds one level down: a library function whose result field can reach both an event and a printed line returns it unscrubbed, and each consumer scrubs for its own audience. #7000's `runBaseAt` (`plugin/bin/lib/engine/base-state.js`) first scrubbed an unrunnable base's detail with the event scrubber, and the item's wait and the printed line both showed `<engine folder>` (review, `d287e8b491`). Now the detail stays raw: the item's wait scrubs it through `waitFor`, and a printed line goes through the caller's `sayScrub` printer (`baseSay` in `run-item.js`, `baseSayLine` in `loop.js`). Pin: `base-state.test.js`, "an unrunnable base keeps its detail unscrubbed".

### A wait whose content can change in one scope passes `replace`

`events.startWait` keeps a scope's open wait as it is when the reason and cause match, so a later wait at the same scope with new text writes nothing, and `engine status` and the hub keep showing the first one. A wait that can recur in one scope with different content passes `waitFor`'s `replace: true` (`plugin/bin/lib/engine/item-state.js`): when the open wait's text or step differs, it is ended first and the new one starts. #6572's red base at `test · affected` (a new base sha, the cached verdict after a run's), the update's refused push, and the moved-on-GitHub wait all pass it (`run-item.js`, `waitSetup(..., AFFECTED, { replace: true })`). A setup fault's wait does not: its text is the runner's own changing words, so replacing it would write an event every pass. A step end that waits instead of moving also resets what the step's pass would reset: the red-base `put` in `testPhase` clears `restarts[keyOf(AFFECTED)]` and `silences`, or retries days apart count together toward the engine pausing itself (#6572 review, `6706f3d9a4`).

### Not every printed line has the split yet

`hold` and `faulted` print the same `s.scrub` text the event carries. A new held or fault line that must name a file for the person to fix needs the same decision `waitFor` made; do not assume the terminal already shows the real path.

### A wait written outside the item runner builds its own pair

A loop-level gate in `plugin/bin/lib/engine/loop.js` writes `waiting` events with no item state, so it has no `s.scrub` or `s.sayScrub`. #6457's token gate first wrote an unreadable identity file's absolute path into the event and `waiting.json` (review, `ff97864362`). `makeTokenGate` now builds the pair itself: `pathScrubber(dir)` for the event text and `pathScrubber(dir, { engineFolder: false })` for the printed line, each from the unscrubbed text, each cut to 300. A new gate whose text can hold a path does the same. Pin: `loop.test.js`, "an identity file that cannot be read: the wait's event and waiting.json carry no path of the engine folder".

### A line printed with no event still goes through `sayScrub`

"The terminal line keeps the path" means the engine folder stays readable, not that the text is printed raw. A line that has no event beside it, such as a failure the engine reports and carries on past, still passes its path text through `s.sayScrub`, so the home reads `~`. #6544's "the Build streams could not be kept (...)" line first printed the error message raw at both call sites; review routed it through `sayScrub` (`3b7a49be5b`). A helper that prints through a `print` callback and gets no item state takes `sayScrub` as a parameter beside `print`: `endWithoutMerge` in `plugin/bin/lib/engine/end.js` defaults it to the identity, so every caller that has an item state passes `s.sayScrub` (`endFor` does). A helper that has no item state but knows the engine folder defaults its scrubber to `pathScrubber(dir, { engineFolder: false })` instead of the identity, so a caller that leaves it out still prints the home as `~`: `publishMeasures` in `plugin/bin/lib/engine/loop.js` (#6814), whose fault lines (the stand-ins measure could not be worked out, a reading could not be written) have no event beside them; `runLoop` hands it its own `sayScrub`. Pin: `tests/bin-lib/engine/loop-measure.test.js`, "without a scrub handed in, the pass scrubs the home out of a line".

### Assert the scrubbed path with the platform's separator

The scrubber swaps only the root, so the rest of the path keeps the native separator. Build the expected event text with `path.join('<engine folder>', 'allowance.json')` and the expected line with `path.join(dir, 'allowance.json')`, never a literal `/` (`tests/bin-lib/engine/allowance.test.js`; a literal `/` was red on win32 in #6392's review).

A line the engine cuts itself before it reaches an event is scrubbed first, then cut: `base-test.js`'s `failingLines(output, max, scrub)` takes the scrubber so a long engine folder path cannot be cut mid-root, which `uncut` then drops with the file name (#6925: the deputy's lines and the red base's). A new caller of it passes `s.scrub`. `failingLinesWithText` (#7001), which adds each failure's first message line for the failing-base issue, scrubs the name and the message each before its own cut, and takes `s.scrub` the same way. The same holds for a helper that extracts model or issue text for an event: it returns the text whole, and the caller cuts after `s.scrub` and `redactOrWithhold` (`about.cardReading`, #6954). Pin: `about.test.js`, "a path the scrubber rewrites across character 2,000 of a gap reading leaves no raw prefix".

Those joined paths appear whole only while the path is 200 characters or fewer. `waitingText` cuts the path at 200 (`collapse`'s default) before either scrubber runs, `waitFor` cuts the text to `roomFor(suffix)`, `max(300 - suffix length, 200)` characters, and `s.say` cuts the printed line at 300. A `suffix` (#6572: the red base's output and cache paths and its failing lines) is appended whole after that cut and scrubbed for each audience like the text, `s.scrub` for the event and `s.sayScrub` for the printed line, so the event text can run past 300 and the printed line's 300 cut takes the suffix's tail: a caller puts the path the person acts on first in it. A root the 200 cut reaches is dropped whole, so only the `...` is left. The engine's test sandbox has a long temporary directory, so build the expected text with the same cuts: the shared `cut(text, max)` in `tests/bin-lib/engine/cut-text.js` (#6564), and `shownPath` and `printedLine` in `tests/bin-lib/engine/allowance.test.js` (#6489). Keep the 200 a literal in the test, so a change to `collapse`'s default fails it.

A printed line with no suffix but a fixed tail the person must read whole (a clause naming where a file is kept, or what the engine does next) sizes the variable detail before it, not the whole line. `detailRoom(number, fixed)` in `plugin/bin/lib/engine/end.js` (#6955) gives the detail `300 - '#N  '.length - fixed.length` characters, floor 3 (the `...` mark, the smallest room `collapse` cuts correctly), where `fixed` is the lead plus the tail, so `s.say`'s 300 cut lands inside the detail, and reaches the tail only when the tail alone leaves no room past the mark (#6988: the kept folder wins over the detail); it is the printed-line twin of `waitFor`'s `roomFor(suffix)`. A new such line takes its room the same way, and its test builds an item number of four digits or more so the prefix's length counts. Pins: `tests/bin-lib/engine/end.test.js`, "AC8.3c: the edit-refused line ends whole under the 300 cut for a four-digit item number" and "AC8.5: the kept folder wins the card-failure line: the detail gives up room first, down to the mark" (`cardFailureLine`).

The printed line's scrubber runs on the 200-cut text before the cuts (`waitFor` calls `s.sayScrub(text)`, then `collapse` to the room the scrubbed suffix leaves), and `pathScrubber` drops the end of a piece before a `...` that is the start of a root, the home's included (`uncut` in `item-state.js`). Build an expected printed line the same way: `pathScrubber(dir, { engineFolder: false })(text)` first, then the 300 cuts (`printedLine`'s `scrub` argument in `allowance.test.js`, `assertPrintedSetupLine` in `run-item.test.js`, #6564). Pick the regime from the uncut text built from the test's own inputs (`whole.length <= cap`): text that fits keeps its whole-path check, longer text is `strictEqual` to the cut form, so one test holds under a short and a long temporary directory.

Take each regime boundary from the product's own comparison, not from the message as it reads: `collapse` cuts when `length > max`, folds a double space (`#7  ` becomes `#7 `) before it counts, and `firstLine` in `worker.js` reads 256 bytes and splits at the newline, so the newline is not counted. Then prove the boundary by running the test at every `<T>` length around the cap (a range script, as #6564's `shebang-range.txt` evidence did for 178 to 194), not at two sampled lengths: #6564's shebang check counted the newline and failed at exactly one length, `T = 182`, which the 180 and 255 sweeps both missed.

### Model-written text that leaves the machine

A reviewer's or worker's own words can carry a secret or run long, which the path scrub does not touch. Text a model wrote that is published (an outside defect filed as a public issue) or written to an event (the reviewer's readings on a `finished` event) goes through three steps in order: the path scrub, then `redactOrWithhold` from `plugin/bin/lib/walkthrough/redact.js`, then a cut (event text stops at 300 characters, the room `waitFor` gives a text with no suffix). Keep only the fields the shape names; drop any other key the model sent. An issue's own title is outside words too and takes the same three steps; a field outside `text` takes its own shape's cap in the cut: the held event's `about` (`aboutOf` in `plugin/bin/lib/engine/about.js`, #6954) cuts the title to one line of 256, the card texts at the card limit, a reading and the reviewer notes at 2,000, and leaves `about` off whole when the event line would pass 60,000 bytes.

Two follow-ons from #6385:

- A text `redactOrWithhold` withholds whole comes back as one fixed string, so two withheld findings would read the same. When an idempotent lookup compares published text, publish the withheld string with a sha256 fingerprint of the original, and compare the redacted form.
- Text filed on GitHub also passes through the driver's `neutralize` (`plugin/bin/lib/driver/events.js`) so a mention, an issue reference or a closing keyword stays inert. Reuse it; do not write another.

#6386 added a third place: a hold's question, posted as a comment on the item's own issue (`questionText` and `ask` in `plugin/bin/lib/engine/holds.js`), carries the reviewer's reading and a worker's gap line. It is the same channel as a filed defect, but `neutralize` cannot run over it as it is: the question keeps its lines and names its own issue. `quiet` there makes every `@` inert and nothing else, so a `#N`, an `owner/repo#N` or an issue URL inside a reading still links, and backlinks the issue it names. A new post that carries model text applies `neutralize`'s patterns and tests to the model's part (`fact-validated-narration`), not a list of its own.

`neutralize` alone still lets a model's words render: a markdown link or image (`[text](url)`, `![x](url)`) and a raw
HTML tag (`<img>`, `<a>`) both pass through it. #6815's review found both in the deputy's note and reason, which are
posted in a public comment. `holds.modelText` now adds a space between `]` and `(`, and turns every `<` into
`&lt;` (`4309f061e1`, `16f36d4497`). A new comment that carries a model's words goes through `holds.modelText` (or
`modelWords` when it needs a fallback for text that was only references), not `neutralize` alone. Pin:
`tests/bin-lib/engine/deputy.test.js`.

`holds.modelText` and `modelWords` neutralize and escape a model's words; they neither scrub paths nor redact. A new post that
carries a model's words still runs the path scrub and `redactOrWithhold` before them. #7016's `builderLine` in
`plugin/bin/lib/engine/holds.js` (the builder's `Needs: other` words on a hold's question) first went out through
`modelWords` without `redactOrWithhold`, unlike every sibling model-text site, and review added it (`547af3ccf4`): it now
runs `s.scrub`, `redactOrWithhold`, `modelWords`, then its 200-character cut. Pin: `tests/bin-lib/engine/holds.test.js`,
"a secret-shaped value in the builder's words never reaches the hold line".

A comment that carries a model's words over several lines (#6955's worker card on a stopped item's issue, `cardComment` in
`plugin/bin/lib/engine/end.js`) neutralizes each line, because `holds.modelText` makes its input one line. Per line, in order: the
path scrub with `s.scrub`, never `sayScrub`, since the comment leaves the machine; `redactOrWithhold`; `holds.modelWords`; then
the fence cut (runs of three or more backticks or tildes cut to two). The cut goes last because `modelWords` deletes issue
references, which can splice a run of three back together (`~~#12~ x` became `~~~ x`). A line that opens as a link reference
or footnote definition (`[a]: url`, `[^1]: text`, after any quote or list markers) has its `]:` escaped, because a
definition on one line makes `[x][a]` on another render as a link or image. `holds.quiet` runs over the whole, and the
marker goes last. Pin: `end.test.js` AC1.4, AC4.3 and AC4.4.

The scrub, `redactOrWithhold` and `modelWords` steps are one helper, `holds.publicWords(scrub, text, between)` in
`plugin/bin/lib/engine/holds.js`; `between` is the caller's own cut of the redacted text before `modelWords` (the card passes
`cutFences`). Accept's `modelLine`, `cardComment` and the given-back comment's `wordsOf` (`plugin/bin/lib/engine/give-back.js`)
all call it. A new comment that carries a model's words calls it too and does not chain the three by hand: #7017's review
found `wordsOf` was the third hand-written copy of the chain and folded all three into `publicWords`.

`publicWords` cannot tell a withheld text from any other: `modelWords` leaves `WITHHELD_TEXT` readable, so the helper returns
that fixed string, never null. A caller that shows its own words for a withheld text reads the case off the raw
`redactOrWithhold` result instead and chains by hand: `planTitles` in `plugin/bin/lib/engine/accept.js` (#7025) shows
`plan.CANNOT_SHOW` there, as `scrubPlan` in `plan.js` stores it. A second caller with the same need gives `publicWords` a
withheld-aware form rather than copying that chain. Pin: `tests/bin-lib/engine/accept-medium.test.js`, "a title withheld by
redaction prints the placeholder".

Reference sites: `fileFinding` in `plugin/bin/lib/engine/findings.js`, `eventReadings` in `plugin/bin/lib/engine/run-item.js`.

### Runner and file text in a published comment goes in a code span

A test name, a failure line, a file name or a runner's detail is not a model's words, but it is as untrusted once it leaves the machine: a test title can hold an `@` mention, an issue reference or markdown. Such text in a comment or issue body takes the path scrub with `s.scrub` (never `sayScrub`), then `redactOrWithhold`, then its cut, and is then wrapped whole in `codeSpan` (`plugin/bin/lib/engine/files.js`), which folds newlines to spaces and picks a fence longer than any backtick run inside, so the text cannot close its own span. GitHub links no mention, reference or URL inside a code span and renders no markdown there. Text the engine writes itself (the lead line, `... N more`, `not run here:`) stays outside the span. #7002's fix-run comment (`commentOf` in `plugin/bin/lib/engine/fix-run.js`) renders each failing line, the not-run file and the setup or install detail as `'  ' + codeSpan(text)`; the failing-base issue's Key Files (`issueBody` in `base-issue.js`, #7001) and a filed finding's `Where:` line (`findings.js`) do the same. A new published line that carries runner or file text does the same. Pins: `tests/bin-lib/engine/fix-run.test.js`, "AC3.1: could not be run: first line and the Test step's one-line detail" and "a passed run with a file left out is the failing form with its not-run line".

### A maintainer tool that runs engine steps scrubs at its own edge

A tool under `tools/` that runs the engine's steps outside the engine's folder prints worker and git text naming paths `pathScrubber` does not know: the replay set, the tool's scratch directory, this checkout. Such a tool builds its own scrubber over its own roots. `scrubOf` in `tools/engine-replay-score/score-item.js` (#6390) is the reference:

- Each root by its given and its real spelling, longest first, each with its own label (`<replay set>`, `<scratch>`, `~`, `<checkout>`).
- A root is replaced only as a whole path prefix (`ROOT_END`): followed by the end, `/`, whitespace, a quote, `)`, `,` or `:`, or by a run of `.`, `;`, `]` or `>` that whitespace or the end follows. Home `/H/a` leaves `/H/ab` alone; `at /H/u.` becomes `at ~.`, and `/H/u.x` stays.
- Build the scrubber again when a root comes into being: the CLI makes its scratch directory after its first scrubber exists, then calls `scrubFor` again (`tools/engine-replay-score.js`).
- Scrub once, at the edge. Every printed line goes through the CLI's `say` and `warn`, and `scoreItem` scrubs what it returns (the line through `scrubDeep`, a not-run reason through the scrubber itself). The engine modules the tool calls get an identity scrub (the `github` stand-in in `score`), because a second scrubber inside would relabel paths the edge scrubber names.

Pins: the `AC3.1` cases in `tests/engine-replay-score/score-item.test.js`.

`engine sandbox` (`edgeScrubber` in `plugin/bin/lib/engine/sandbox-check.js`, #7003) builds the same edge over `<clone>`, `<checkout>` and `~`, and adds the after-the-cut case. It prints the Test step's setup-fault detail, which `runTest` has already cut to 400 characters (`DETAIL_MAX` in `test-step.js`), so it cannot scrub first and cut after as `failingLines` does: the cut can end inside a root, where the whole-prefix rule matches nothing. When a text ends with `collapse`'s `...`, the scrubber also replaces the longest trailing proper prefix of a root (two characters or more) with that root's label, but only where a path can start: at the start of the text, after a character that cannot continue a path name (`NAME_CHAR`), or right after a terminal colour code, with its ESC or without it (`collapse` turns the ESC into a space), read back from the code's own `[` because a 24-bit code is longer than any fixed window. A fragment that begins several roots takes the shortest root's label, since it has named no more than that. A text no earlier step cut is never fragment-matched, so one that merely ends like a root keeps it. A new caller that prints text the engine already cut uses this rule, not the whole-prefix rules alone. Pins: `tests/bin-lib/engine/sandbox-check.test.js`, "a detail runTest cut inside the clone root or the home prints the fragment as its label", "a cut fragment is labelled only where a path can start" and "a cut fragment that begins several roots is named by the shortest".

A tool that calls the engine's GitHub client directly, without running a step, owes the same edge. The client scrubs tokens from what it returns (`github.scrub`), not paths, and an error's message can name the engine's folder, which lies under home. `tools/engine-identity-proof.js` (#6459) prints every line through `say`, which runs `github.scrub` and then `scrubHome` (`pathScrubber(null, { engineFolder: false })`), and its `fatalLine` and cannot-start line scrub home too; review added the home scrub after the first version printed the raw message. Pin: `tests/engine-identity-proof.test.js`, "a refusal whose error message holds the home directory prints ~ in its place".

### State that stays on the machine keeps its path; its readers keep the path out of text

Not every path the engine holds becomes text. Since #6561 the lock (`acquire` in `plugin/bin/lib/engine/lock.js`) records the absolute path of the cc-router the running engine resolved, as `accounts: { picked: true, ccRouter }`, and nothing scrubs it: the lock never leaves the machine and is never printed, so a scrubbed path there would only lose the path it records. The duty moves to the readers. `engineRunning` in `plugin/bin/lib/engine/liveness.js` hands `accounts` on, and `statusLines` in `status.js` and `checkVerb` in `engine.js` read only its `picked`; neither prints `ccRouter` or writes it into an event. A new field in the engine's on-disk state that holds a path of this machine keeps the same split, and a new reader that turns such a field into a printed line or an event text passes it through `s.sayScrub` or `s.scrub` like any other path. Pins: `tests/bin-lib/engine/account-pick-engine.test.js`, "AC3.1: the recorded cc-router path reaches no status line"; `tests/bin-lib/engine/check.test.js`, "AC3.1: the recorded cc-router path reaches no engine check line" (each plants a unique path and asserts no output line holds it).

## Anti-Patterns

| Pattern | Why It Fails in This Project |
|---|---|
| Publishing a model's text with only the path scrub | A secret or a long text in the model's words reaches a public issue or the events file |
| Scrubbing text before passing it to `waitFor` or `waitSetup` | The terminal line loses the path the person needs; the event was already scrubbed by `waitFor` |
| Printing an error message raw in a terminal-only line, because no event carries it | The home directory reaches the terminal unshortened; every printed path goes through `sayScrub` (#6544 review) |
| Scrubbing a published comment with `sayScrub` because a spec named it | The engine folder's real location reaches a public issue. #6955's spec named `sayScrub`, and review routed the card through `s.scrub` (`endWithoutMerge`'s `scrub` parameter) |
| Printing `s.sayScrub` text into an event field | The engine folder's real location (and anything outside home, unscrubbed) leaves the machine; events promise `<engine folder>` (`item-state.js` header) |
| Wiring a step module's own `say(s, …)` helper into a library's `say` callback (`merge.js`'s `say` is `s.say(s.scrub(text))`, the event scrubber) | The library's lines carry no event, so a path in them prints as `<engine folder>`; pass `(l) => s.say(s.sayScrub(l))` (#7027 review, `dcc0f7a`) |
| Reading a task brief's "scrubbed like every engine line" as overriding an acceptance criterion that names a path | It decided #6392's Task 3 the wrong way; the criterion wins, and the event and line are scrubbed differently |
| Quoting a child's stdout line in a fault text when that line can hold a path (a config folder, a working copy) | `pathScrubber` knows only the engine folder and home, so any other path in the line reaches a `waiting` event. Name what was wrong instead; stderr's first line may still go through `s.scrub` (#6556 review, `account-pick.js`'s `parsePick`) |

## Reference

- Code: `plugin/bin/lib/engine/item-state.js` (`pathScrubber`, `makeState`, `waitFor`, `waitSetup`, `hold`, `faulted`), `plugin/bin/lib/engine/allowance.js` (`waitingText`, `allowanceWait`), `plugin/bin/lib/engine/run-item.js` (`failure`, `eventReadings`), `plugin/bin/lib/engine/findings.js` (`fileFinding`)
- Tests: `tests/bin-lib/engine/allowance.test.js`, `tests/bin-lib/engine/run-item.test.js`
- Related skills: `engine-crash-and-signal-tests` (the step machine's stop and crash rules), `windows-checkout-test-parity` (separators in expected paths)
