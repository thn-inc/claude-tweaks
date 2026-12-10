---
name: shell-scanner-bash-differential
description: Use when changing or reviewing the write gate's shell scanner in `plugin/bin/lib/hooks/git-command.js` (heredoc stripping, quoting and nesting spans, the segment and cwd walk, `fileWriteTargets`/`gitTargets`/`mkdirTargets`) or the prefilter that shares it, or a shell copy of a JS parser such as `tools/direct-test-run-guard.sh`'s `direct_test_run_guard_needs_node` — judge each case against real bash 3.2 and 5, check base for regressions, fuzz differentially, time adversarial shapes through the real hook, and prove every rule with a mutant. Keywords - shell scanner, heredoc, stripHeredocBodies, forEachShellSegment, bash 3.2, bash 5, differential, fuzz, mutant, fail closed, spurious deny, leak, step budget, cwd cap, routine table, shell mirror, direct-test-run-guard, dash, mawk, gawk, test-route, plainAt, substitutionRun, second shell-text reader.
---

# Shell scanner: judge it against real bash

## Overview

`git-command.js` decides what a Bash command writes, and where, without running it. It is a hand-written model of bash. A gap in that model is a leak: the gate allows a write into the main checkout. #4149 spent six review rounds on this module, and each round found a new divergence. Reasoning about bash by hand converges slowly. What converged was checking each case against a real shell and proving each rule mechanically. The rules below are that method.

## Key Patterns

### Real bash is the oracle, in both versions

Run every case you add or change under `/bin/bash` (3.2, macOS) and a bash 5 (`/opt/homebrew/bin/bash` here). Use a scratch directory, a logging `git` stub in a stub dir that is the whole `PATH`, and real `cp`/`mkdir`/redirect targets, then record what each shell actually wrote and where. Write the verdict into the test comment, the way `tests/hooks-gate-coverage.test.js` does ("bash 3.2 and 5 write /main/f.js for each"). When the versions disagree, note it ("bash 3.2 cannot parse the odd-quote heredoc one") and side with whichever shell writes. Never derive an expected target from the scanner's own output or from memory of the bash manual.

An option-parsing rule (which word `-t` or a long option takes as its value: `LONG_VALUE_OPTIONS`, `explicitTargetDir`) is judged by GNU coreutils, not by bash. macOS's own `cp` and `install` are BSD and reject every long option, so link Homebrew's GNU build into `stubDir` under the bare name (`fs.symlinkSync('/opt/homebrew/bin/gcp', stubDir + '/cp')`, `ginstall` for `install`). Run each shape before writing its row, a shape a record hands you included: GNU validates some values, so `cp --no-preserve -t a M/f.js`, `cp --sparse -t …` and `install --group -t …` exit 1 (`invalid argument`, `invalid group`) and write nothing. Give such a row a value the tool accepts (`install --gro staff -d M/x`), or say in its comment that it pins a reading, not a write (#4483).

### Bias every unknown toward a visible body or a reported target

The gate's tradeoff is that a spurious deny is acceptable and a leak is not. A shape the scanner cannot place keeps its heredoc body visible, or resolves a relative target in the overflow cwd (`walkOptions` in `pre-tool-use.js` passes the main checkout). That is how the reader allowlist works: a non-reader on the opener line keeps the body, and `while read l; do …; done <<EOF` keeps it by design. Pin each fail-closed tradeoff as deliberate, so a later "fix" cannot quietly reopen it (`#4149: a shell loop on the opener line keeps its body (deliberate fail-closed tradeoff)`).

### Compare against base before calling a change a fix

Every new rule can regress a shape that already worked. Run the full case list through `git-command.js` at the merge-base and at earlier revisions of the branch, in a scratch `git worktree add --detach`. Diff the targets. Anything that moves from denied to allowed needs its own bash verdict. The common shapes that must keep stripping live in the `#4149 routine` table in `tests/hooks-gate-coverage.test.js`. Add a shape there whenever a rule touches its neighbourhood.

Build the comparison corpus from more than the suites' own commands. When a change rewires how an existing prefix, option or flag is read, add one row per option the base code skipped or special-cased (read them from the base source's option loop), and run each through the git and write gates at base and at HEAD. #4448's comparison reported no unexplained difference while `env -S git commit -m x` had lost its base deny, because no row held a `-S` option base had skipped as an ordinary flag; the whole-branch review found it.

When the change threads a `pathImpl` through the resolvers, run that base comparison with `path.win32` injected on both sides too. HEAD under `path.win32` against HEAD under POSIX shows only where the platforms differ, not what the change moved: #4281's cross-drive drive-root regression passed that check, and the final review caught it.

### Fuzz differentially, then turn each divergence into a case

Hand-picked cases find the bugs you already imagined. Generate commands from a small alphabet of the constructs the scanner models (quotes, `$( )`, backticks, `${ }`, `$(( ))`, groups, `&`, `|`, `&&`, `cd`, heredoc openers, redirects), run each one under both shells, and compare with the scanner's targets. A shell that writes where the scanner reports nothing is a leak: fix it and pin it. A target bash never wrote is a spurious deny: accept it only when it is the fail-closed side of a stated tradeoff. A generated shape can fork without end, such as a function that calls itself again inside a pipeline (#4716). The driver's process cap stops it and marks the result `forkLimited`. Keep such shapes in the alphabet and set their results aside, since they have no verdict to compare.

Run the fuzz from both start dirs: once from the worktree with `cd M` in the alphabet, and once from the main checkout with `cd W`. A `cd` the bash versions split on leaks in opposite directions from each, so a one-dir run finds only half of them (the `#4448: a cd the bash versions split on is walked under both cwds` comment in `tests/hooks-gate-coverage.test.js` gives each direction's verdicts for `! time cd` and `time time cd`). Random sampling also rarely draws a short repeated chain, so add an exhaustive supplement: every chain of up to three reserved and prefix words (`!`, `time`, `time -p`, `time --`, and `STRIPPED_PREFIX_WORDS`) before a `cd`, run from both dirs. #4448's 400-command fuzz ran from the worktree only and held no version-split row, and the final review found `time time cd` (`c3be6839a`).

### Time adversarial shapes through the real hook, and keep wall clock out of tests/

The scanner runs on every Bash call, so a super-linear shape stalls the session. Time repeated nests, unterminated `"$(` chains and many distinct `cd`s through `hooks.js pre-tool-use` itself, not just the function. #4149 found 12 s at 120 KB and 24 to 49 s at 40 KB that way. Bound them with a cap (`NEST_LEVEL_CAP`, the per-pass step budget, the 16-entry cwd cap), and pin each cap in `tests/` with a timing-free case (a budget-spending line that must leave the next body kept). Wall-clock budgets go in `perf/heredoc-scan-linearity.test.js`. A `ms < 750` assertion in `tests/` failed `npm test` under load. A regex run over a segment's text is the same hazard: `\S*` after an opener rescans the rest of the word from every `$(` or backtick, and #4548's `PGREP_SUBSTITUTION_RE` took 2.5 to 3 s on `kill ` plus 32,000 backticks or `$(` openers until its directory part excluded the delimiters (`` [^\s`()]* ``). Check what the narrower class stops matching: the first fix also excluded `$`, and `$($HOME/bin/pgrep node)` stopped warning. Those shapes are budgeted in `perf/process-kill-linearity.test.js`.

### Every rule earns a mutant that turns a test red

In a scratch worktree, delete or invert each rule one at a time and run the four suites. A mutant that every test survives means one of two things: a pin is missing (add a case that fails on the mutant), or the rule is dead (remove it). #4149 dropped six rules this way (`5f8729589`, `9ba9e4d4a`). Mutate the checks downstream of a rule too: a rule that is only reachable through another rule's branch can look pinned when it is not.

Run the mutant rather than predicting which rows it turns red. A rule the scanner reads in two places reaches the rows through both: #4483's plan said full-name `install --group`/`--owner` rows could not catch a dropped `LONG_VALUE_OPTIONS` entry, because `INSTALL_VALUE_FLAGS` also lists those names for `partitionArgs`, but `explicitTargetDir` reads them through `takesLongValue` alone and the rows went red. A pin tagged with a record gets the same check against the release before that record: load that release's `git-command.js` from a scratch worktree, and if the pin passes there too, it pins nothing the record changed. Give it an input that fails there, or retitle it as a pre-existing pin. A pin for an existing normalization dies when the same normalization is added in an earlier layer: #4245's segmenter dropped the backslash-newline before `tokenize` saw it, so all four #4281 pins stayed green with #4281 reverted. Revert the original layer, not only the new one, before calling such a pin a guard. #4483 replaced a #4303 `$[ … ]` test that returned the same targets at v6.156.2.

### A change to what a word means re-opens every rule keyed on its spelling

When the tokenizer's word changes meaning (#4281 turned it from typed text into the bash value, quotes and escapes removed), every rule that compares a word's spelling gains spellings bash reads differently: the `cd` lead in `visitSegment`, `REDIRECTION_TOKEN_RE` in `dropRedirections`, assignment detection (`isAssignmentWord`), and the prefilter's case-folded match for the process-kill family (`CASE_INSENSITIVE_WORDS_BY_EVENT` in `bash-prefilter.js`, #4548). `\cd sub > f`, `tee 2\> f` and a backslash-newline before `A=x>f` each leaked that way, past the differential fuzz and the whole-branch review, until real bash ran them at base and HEAD. List every spelling-keyed rule in the same change, pin each with an escaped and a quoted spelling, and add escapes inside operators (`2\>`), keywords (`\cd`, `c\d`) and before assignments to the fuzz alphabet. A normalization added to the parsers (the backslash-newline join) gets the same reading in `bash-prefilter.js`'s `shouldRunFull` in that change, with bash's parity rule: a backslash-newline joins only after an odd run of backslashes.

### A rule that matches a redirect operator by its own pattern lists every operator

A rule that spots a redirect with a regex of its own, rather than through `leadingRedirectOpEnd`/`gluedRedirectOpEnd`, names only the operators its author thought of. #4460's glued-cd lead (`/^cd[<>]/`) caught `cd>f` and `cd<>f` but read `cd&>f /main` as no cd, so a later copy into the main checkout resolved in the worktree; the lens pair found it, not the fix rounds. Run every operator bash has through such a rule, glued and spaced: `>`, `>>`, `>|`, `<`, `<>`, `<&`, `>&`, `&>`, `&>>`, `<<<` and an fd prefix, and pin each one bash runs (`&>>` is bash 4+, so side with bash 5).

### A change to what an operator means re-opens every place the splitter cuts at it

The same holds for a separator. #4303 gave `|` subshell semantics (a pipeline element's `cd` is undone), but the splitter already cut at the `|` between case patterns, which base read like `;` and which did no harm. Under the new meaning that cut undid the case arm's `cd`, so `case x in a|x) cd M;; esac; echo x > f` became a fail-open that origin/main did not have. Eight fix rounds missed it, and review found it. When a change gives `|`, `&&`/`||` or `&` new cwd semantics, list every context in which the splitter cuts at that character and the old meaning was harmless: case patterns and a leading-paren `(a|b)`, `[[ … || … ]]`, arithmetic, `|&`, and a `|` inside a backtick or `${x//a|b/c}`. Pin each against bash 3.2 and 5 in the same change, and add those contexts to the fuzz alphabet. When the splitter learns to read an operator across a backslash-newline (`&\<nl>&`, `|\<nl>|`, #4245), every other reader of a raw index next to a cut needs the same join: `separatorOp` still read `|\<nl>|` as a pipe, and the `#` word-start check still read `a\<nl>#c` as a comment, both fail-open.

### A fix that consumers must interpret is a design decision

When a scanner fix needs a new marker or state that more than one consumer of `fileWriteTargets`/`gitTargets`/`mkdirTargets` must interpret, stop and ask for a design decision before building the consumers, with base parity (re-walk the command as base did) as the default option. #4303's cwd-cap fix grew a lost-cwd marker that four consumers read (the worktree gate, the shadow guard, teardown, post-tool-use). Fix rounds 5 and 6 each closed one leak and opened another, round 6 at over 10x base, until the user chose base parity before round 7.

### A compound in a list position re-opens every separator in its body

#4481 made a `case … esac` that sits in a pipeline or an and-or list follow #4303's pipeline rules. Each of its six fix rounds found a new leak where a separator or word inside the case met the list outside it: a nested case, a case after `||`, a leading-paren arm, a redirect on the compound, the `esac` keyword, and an arm's inner `;` that dropped the outer list's `||`/`&&`-skipped branch. The whole-branch review then found one more: a lone `&` before an arm's first separator wipes that skipped state and the pipeline's start. The state the walk keeps for the enclosing list (the skipped cwds, the pipeline's start, the point a `&` returns to) belongs to the compound's own frame, with one record per nesting level, and no separator inside the body may reset it. When a rule moves that enclosing-list state (`spanStart`, the listStart, the skipped cwds), list every consumer of it (the `&&` skip, the `||` fail branch, a `&`, a pipeline's start) and pin each one after the compound's closer: #4486's arm-end move left the `||` after `esac` without the arm's cwd. A nested-compound row must make the inner and outer start cwds differ, or a mutant that swaps them stays green. When a change lets a compound (`case`, a `{ }` group, a subshell) take part in a pipeline or an and-or list, list everything that can appear in its body: `;;`, `;`, a newline, `&`, `|`, `&&`/`||`, a nested compound, and a redirect after its closer. Pin each one with the compound as the first element, as a later element, and after `||`/`&&`, in the same change. Add `case`/`esac`, `;;`, paren patterns and nested compounds to the fuzz alphabet.

### An exception that drops a fail-closed target needs its lookalikes pinned

#4486 made the walk keep a case's start cwd after `esac`, failing closed, and drop it again when a pattern of bare `*`s makes some arm run. That exception narrows what the gate checks, and the base comparison cannot test it: base never kept the start, so a shape the exception misreads reports what base reported. Review found a `*` glued to a closed `$(…)` or extglob group (`$(echo a)*)`, `@(a)*)`) read as a catch-all, and no row pinned any lookalike, so a loosened `*` regex passed the whole table. For each exception that drops a target, list the spellings that resemble its shape but are not it (`"*"`, `\*`, `$*`, `*a`, `a*`, `*(a)`, a `*` after a closed group, the subject in `case * in`), pin each against bash 3.2 and 5, and kill the exception's mutant with a lookalike row, not only with the shape it was written for. List the tokens that end the shape the same way, in every oracle shell: zsh's `;|` arm terminator, which bash rejects, was read as no terminator, so an arm's `cd` chained into the next arm.

### The program is an oracle too, in its GNU and BSD builds

Bash decides where a word lands; the program decides what the word means. macOS's `/bin/cp` and `/bin/mv` are BSD: they stop option parsing at the first operand, so in `cp a b -S .bak` or `cp a b -t d e` every later word, a dash word included, is an operand. GNU coreutils (`gcp`/`gmv` in `/opt/homebrew/bin`) permutes and reads those words as options. #4449 modelled the GNU reading only, and review found BSD writing e/a and e/b for `cp a b -t d e` and -v/a for `cp a b -v`. For a program with both builds, run each case under both (link `/bin/cp` and `/opt/homebrew/bin/gcp` as `cp` in two stub dirs) and report every reading's destination when they differ, since the gate cannot know which build the session's PATH resolves. A reading whose build rejects the command outright (an option BSD lacks before the first operand) writes nothing and is dropped. A destination word that starts with `-` is a file to the program, but `isUnresolvable` drops any such word as a flag, so report it as `./-x`.

### A new consumer of the segment walker is replayed over recorded commands

A classifier built on the walker's exports (`forEachCommandSegment`, `forEachShellSegment`) judges its own question over the same segments, and its table tests hold only the shapes its author imagined. #5547's `tools/direct-test-run-guard.js` passed its tables and two reviews; a read-only replay of every Bash call recorded for this repository since 2026-11-02 (223,044 calls, 174,192 distinct, 7,336 transcript files) then found 3 false denies (a heredoc body line starting with `for`) and about 400 printed replacement lines the runner would refuse (a quoted glob, files in another checkout, a directory beside files, a cut substitution). Before the final review, replay the recorded Bash commands from the local transcript store (`$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`, the store `tools/guard-refusals.js` reads) through the consumer's throwing inner function (`judgeOrThrow`), never its catching wrapper, which turns a throw into a silent allow. Count denies and throws, take an independent count of the shape the consumer targets (a plain regex for `node … --test`) and sample the allowed ones, and feed every command the consumer prints back through the parser that will read it. The replay reads commands; it never runs one.

### What the walker hands a naming consumer, and what it discards

`forEachShellSegment` calls `handler(t, effCwd, quoting, again, body)`. It does not hand a consumer everything a command's shape needs: it strips a `{` that opens a brace body at the start of a segment, drops an arithmetic `for((…))` header's closing `))` and cuts that header at `;`, `&&`, `||` and `|`, passes a heredoc body's text as a segment with `body` true, and hands a group or loop body's heredoc text more than once with `again` unset. #6855's `plugin/bin/lib/lane/names.js` spent five fix rounds and a breaker inferring loop-header extents around those losses, and every round leaked a header piece as a name or dropped a real body command; the review fix wave replaced all of it by naming a call that holds an arithmetic `for` header whole from its text (`holdsArithmeticFor`), as a call with an unquoted substitution already was. A consumer that names or counts commands skips segments with `body` set (a body holding an unquoted substitution still runs it, so that call is named whole), and when a shape depends on structure the walker discards, it falls back to the whole call's text rather than reconstructing the lost extents.

### A second shell-text reader gets the same oracles

A reader that walks Bash command text itself, instead of through the walker's exports, is a second model of bash and owes this skill's method, not only its tables. #6630's `plugin/bin/lib/hooks/test-route.js` reads the typed line beside the walker: `plainAt` (quote and `#`-comment state up to a hit), `substitutionRun` (`$( … )` and backtick spans) and `lexCommandWords`. Its tables passed, and four successive gaps each surfaced only when a shape ran under bash 3.2, bash 5 and zsh: a declared command inside a quoted string or after a non-command word (`9884c11c75`), a double-quoted or `$'…'` apostrophe hiding a later substitution (`993ba04c53`), an apostrophe inside a `#` comment doing the same (`151067f55b`), and a `#` right after a substitution's closing `)` read as a comment, though bash keeps it in the word (`echo $(true)#x` prints `#x`, `91bb195f90`). Before review, run every quote, `$'…'`, comment and substitution-closer spelling such a reader handles under all three shells, say in its header comment which way it fails on doubt (`plainAt` allows a hit inside a double-quoted substitution), and budget it in `perf/` (`perf/test-route-linearity.test.js`).

## Decision Framework

| Situation | Do |
|---|---|
| A new shape the scanner misreads | Get a bash 3.2 and 5 verdict, write the case, then fix |
| Bash versions disagree | Side with the version that writes; note the split in the comment |
| The fix widens what strips or allows | Run the base comparison and the routine table before anything else |
| A mutant survives every suite | Add a discriminating case, or delete the rule as dead |
| A shape is slow through the hook | Cap it, pin the cap timing-free in tests/, time it in perf/ |
| Each round keeps finding a new divergence class | Stop modelling more bash; recognise a fixed set of shapes and keep every other body visible |
| A change gives `\|`, `&&`/`\|\|` or `&` new cwd meaning | List every context where the splitter cuts at it (case patterns, `[[ ]]`, arithmetic, `\|&`, `${x//a\|b/c}`); pin each against bash |
| A fix needs a marker more than one consumer must read | Stop; ask for the design, with base parity as the default |
| A compound (`case`, group, subshell) can now sit in a pipeline or and-or list | Pin every body separator, nesting and closer redirect at first element, later element and after `\|\|`/`&&` |
| An exception drops a fail-closed target for a recognised shape (a catch-all, an arm terminator) | Pin every lookalike spelling and every oracle shell's token for it; the base comparison cannot see these |

## Project Conventions

- A new guarded program word or parser needs its own line in the differential corpus in `tests/hooks-bash-prefilter.test.js` (`docs/hooks.md`, #3092). The prefilter and the six guard parsers must agree on every command in it. The process-kill family (`GUARDED_PROGRAM_WORDS.processKill`) is the one family the prefilter matches case-insensitively, through `CASE_INSENSITIVE_WORDS_BY_EVENT`, because `taskkill` and PowerShell cmdlets are case-insensitive on Windows; a new family keyed on such a program must register there too, or its uppercase spelling skips the prefilter and the gate is dead code (#4548).
- The fail-closed cases are stated once, in `plugin/skills/_shared/policy-schema-coverage.md`'s coverage block. Its reader lists are pinned to `DATA_READER_WORDS`, `READER_WRAPPER_WORDS`, `GIT_DATA_SUBCOMMANDS` and `INERT_NEIGHBOUR_WORDS`, and its stripped-prefix sentence to `STRIPPED_PREFIX_WORDS` (#4448), so changing a list means editing the prose in the same change.
- A shape a change leaves out goes in three places in that change: a test row pinning it, the coverage block's gaps, and the tracking record, which must name it, not just its family. Take its direction from a shell verdict, not from a neighbouring shape: run it with a protected path as every later target, and if a shell writes there, call it a leak, not a wrong name: bash 3.2, bash 5 and zsh all write `/main/leak` for `echo $M\ >ok>/main/leak` (#4294).
- Test titles name the record and the behavior (`#4149: …`), never review-round labels (m1, F2, round N). Test comments state what bash and the scanner do now, citing the record that set it: no `Fix round 1 (#3989):` or `#4481 round 2:` lead and no "an earlier revision of this branch", since the squash merge erases the history they narrate (#4483 rewrote about 25). A comparison with a released version (`before #4210 it did`) is fine.
- Expected paths the scanner resolves go through `path.resolve` (`MAIN_F` in `tests/hooks-gate-coverage.test.js`), or the pin fails on win32.
- A marker the scanner plants in a word value (`STRAY`, a NUL, in `settleStrayBackslash`) needs every typed copy stripped from the input before the walk, or a typed one reads as the marker. `forEachShellSegment` and `shouldRunFull` both drop every NUL first, as bash does with one it reads (#4281).

## Common Operations

This session's Bash guard refuses heredocs, `cd` chains and any argument containing a `git` token. Write the drivers as scratchpad node scripts and run them with `node <script>`:
- bash verdict: `runBash(bash, cmd, { cwd, stubDir, root, guardRepo })` from the Bounded bash verdict block below, then read the stub's log and the files it wrote. Repeat with `/opt/homebrew/bin/bash`. After the last case, call `sweepSurvivors()` and report any pids it returns.
- base comparison: `git worktree add --detach <scratch> <base>`, then `require(<scratch>/plugin/bin/lib/hooks/git-command.js)` beside the branch copy and diff `fileWriteTargets(cmd, cwd)`.
- mutant: edit a copy in a scratch worktree and run `node tools/run-tests.js tests/hooks-gate-coverage.test.js tests/hooks-git-command.test.js tests/hooks-bash-prefilter.test.js tests/teardown-gate.test.js` there. A mutation loop or script calls that same command once per mutant, from inside the mutant's own checkout (add `--test-reporter=tap` to parse the result); it never starts `node --test` itself. Each call takes a machine-wide slot (the quick lane for at most 4 test files, as these four, else the subset lane), so it can queue behind other sessions' runs; a handful of mutants are quicker checked by hand, one single-file `node --test <file>` per mutant.
- mutant of a linearity row: a mutant expected to slow the scan never goes through `tools/run-tests.js`. A quadratic mutant makes the perf file run for minutes, and the run holds one machine-wide slot of its lane (quick for at most 4 test files, else subset) for that long (#5794: about 20 minutes, four runs queued, when the subset lane had one slot). Measure it with the perf file's own driver from a scratch script that takes no suite slot, under a spawn timeout, and compare the ratio with the row's bound. Before running it, read the row's payload and check the mutant is super-linear in the dimension that payload grows: a mutant on the first-word read survives a row whose payload grows its second word.

### Bounded bash verdict

Every real-bash run goes through this driver, copied from the version that passed its checks. Earlier records checked bash 3.2 and 5 with dd, cat, backgrounded dd, an endless loop, an unstubbed word, SIGTERM and SIGKILL of the driver, `cd -`, a bare `cd`, `~`, an inherited CDPATH and BASH_ENV, a cwd outside the tree and a write into the guarded checkout. #4716 re-ran the dd, backgrounded dd, endless loop, unstubbed word and spawn-failure checks on both shells. It added its own self-calling function and a group that keeps forking, each run to the end and with the driver SIGTERMed, plus the forking group with the driver SIGKILLed. It does six things:

- **Caps:** each file a child writes is capped at 4 MiB (`ulimit -f`; bash counts 1024-byte blocks). The case's processes are capped at 256 above the uid's process count when the case starts (`ulimit -u`). That limit counts every process the uid owns, so the cap is relative, and the count is re-read at most once a second. Both limits are set soft and hard, so a child cannot raise them. A fork refused at the cap prints `fork: Resource temporarily unavailable` (bash 5 adds `retry:`), and the result comes back `forkLimited: true`. That is not bash's verdict on the shape. Rerun the case alone, since another session's processes may have used up the headroom. A shape that hits the cap again keeps forking and has no verdict.
- **Process group, timeout, kills:** bash runs as its own process group with a 5 s timeout. The group is reaped in these cases: on timeout, 300 ms after bash exits (so a backgrounded writer has opened its target), on a spawn error, and on driver exit or SIGTERM/SIGINT/SIGHUP. Reaping means stop, then kill, repeated until the kernel reports the group empty. A single SIGKILL races a group that keeps forking: in 11 of 60 trials here it left 44 to 167 members of such a group alive (#4716). On macOS, `kill` on a group of zombies only fails with EPERM, which counts as empty. A group still alive after 2 s rejects the run with `SURVIVORS:`.
- **Survivor sweep:** every case's command line carries the run's tag (`runBash-<driver pid>-<random>`). A forked bash keeps its parent's command line, so `pgrep -f <tag>` finds a case's bash even after it has left the group. `sweepSurvivors()` stops and kills each one and returns their pids. The driver runs it on exit and writes any count to stderr.
- **Stdin and output:** stdin is closed, and at most 64 KiB of each stream is kept.
- **PATH:** PATH is the stub dir alone, so a word with no stub fails as `command not found`. Link into `stubDir` only the real tools a case checks: `cp`, `mv`, `mkdir`, `touch`, `tee`, `ln`, and `dd`/`cat`/`install` only when the case is about them (`fs.symlinkSync('/bin/dd', stubDir + '/dd')`). Redirects need no program. A stub must not need PATH itself: give it an absolute shebang (`#!/bin/sh`) and use builtins only, since `#!/usr/bin/env node` or a call to `date` fails under the stub-only PATH.
- **Environment and escape check:** a spawn's `cwd` does not keep a case in its scratch tree. bash 5's `cd -` reads an imported OLDPWD (3.2 ignores it), a bare `cd` and `~` read HOME, `cd sub` searches CDPATH, BASH_ENV runs a file before the command, and git finds a repo by climbing from the cwd. So the child gets no inherited environment: only PATH, OLDPWD and PWD pinned to `cwd`, HOME pinned to `root` (the scratch tree, which must contain `cwd`), and GIT_CEILING_DIRECTORIES set to `root`'s parent. When `guardRepo` names the real checkout, its HEAD and `git status --porcelain` are read before and after each run, and any change rejects the run. After a fuzz run, check `git log <fix-base>..HEAD` for foreign authors too.

The caps bound disk and process count, not CPU: `while :; do :; done` stops only at the timeout. SIGKILL cannot be handled, so a SIGKILLed driver leaves its in-flight case running. An orphaned writer dies by SIGXFSZ at 4 MiB. A forking shape stays under the process cap but keeps running until the leftover check below kills it.

```js
'use strict';
// Bounded real-bash verdict runner for the shell-scanner differential recipe.
// runBash(bash, cmd, { cwd, stubDir, root, guardRepo }) -> Promise<{ status, signal, timedOut, forkLimited, stdout, stderr }>
// sweepSurvivors() -> pids of this run's processes it found and killed; call it after every fuzz run and report a non-empty list.

const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CAP_KB = 4096; // `ulimit -f` counts 1024-byte blocks: 4 MiB per file, per child
const PROC_HEADROOM = 256; // processes a case may add: `ulimit -u` counts every process of the uid, so the cap is the uid's count plus this
const TIMEOUT_MS = 5000; // wall clock per shape
const GRACE_MS = 300; // after bash exits, let a backgrounded writer open its target before the group kill
const REAP_MS = 2000; // how long the stop-then-kill loop may take to empty a group
const KEEP_BYTES = 64 * 1024; // retained output per stream
// On every case's command line. A forked bash keeps its argv, so a survivor that outlived its group is still found by it.
const RUN_TAG = 'runBash-' + process.pid + '-' + crypto.randomBytes(3).toString('hex');
const FORK_FAILED_RE = /fork: (retry: )?Resource temporarily unavailable/; // bash 3.2 and 5, at the process cap

const live = new Map(); // pgid -> true, every process group not yet confirmed empty
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// false once nothing in the target can run: ESRCH is gone, and EPERM on macOS is a group of zombies only.
function sendSignal(target, sig) {
  try {
    process.kill(target, sig);
    return true;
  } catch (e) {
    if (e.code === 'ESRCH' || e.code === 'EPERM') return false;
    throw e;
  }
}

// One SIGKILL races a group that keeps forking: a child forked during the kill survives it and can regrow the
// group. A stopped process cannot fork, so stop, then kill, and repeat until the kernel reports the group empty.
function reapGroup(pgid) {
  const deadline = Date.now() + REAP_MS;
  while (sendSignal(-pgid, 'SIGSTOP')) {
    sendSignal(-pgid, 'SIGKILL');
    if (Date.now() > deadline) return false;
    pause(5);
  }
  return true;
}

function taggedPids() {
  try {
    return execFileSync('/usr/bin/pgrep', ['-f', RUN_TAG], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number);
  } catch (e) {
    if (e.status === 1) return []; // pgrep: nothing matched
    throw e;
  }
}

function sweepSurvivors() {
  const found = new Set();
  const deadline = Date.now() + REAP_MS;
  for (let pids = taggedPids(); pids.length > 0; pids = taggedPids()) {
    pids.forEach((pid) => found.add(pid));
    if (Date.now() > deadline) throw new Error(`SURVIVORS: ${pids.length} ${RUN_TAG} processes still alive after ${REAP_MS} ms`);
    pids.forEach((pid) => sendSignal(pid, 'SIGSTOP'));
    pids.forEach((pid) => sendSignal(pid, 'SIGKILL'));
    pause(5);
  }
  return [...found];
}

function killAll() {
  for (const pgid of live.keys()) reapGroup(pgid);
  live.clear();
  const survivors = sweepSurvivors();
  if (survivors.length) fs.writeSync(2, `runBash: killed ${survivors.length} surviving ${RUN_TAG} processes\n`);
}

process.on('exit', killAll);
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(sig, () => {
    killAll();
    process.exit(128 + os.constants.signals[sig]);
  });
}

// The uid's process count, re-read at most once a second (ps costs ~20 ms).
let counted = { at: 0, n: 0 };
function procCap() {
  if (Date.now() - counted.at > 1000) {
    const n = execFileSync('/bin/ps', ['-U', String(process.getuid()), '-o', 'pid='], { encoding: 'utf8' }).split('\n').filter(Boolean).length;
    counted = { at: Date.now(), n };
  }
  return counted.n + PROC_HEADROOM;
}

// The real checkout's HEAD and status: a case that left its scratch tree shows up as a change.
function repoState(repo) {
  const git = (args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  return git(['rev-parse', 'HEAD']) + git(['status', '--porcelain', '--untracked-files=all']);
}

function runBash(bash, cmd, { cwd, stubDir, root, guardRepo }) {
  return new Promise((resolve, reject) => {
    if (!root || (cwd !== root && !cwd.startsWith(root + path.sep))) {
      reject(new Error(`runBash: cwd ${cwd} is outside the scratch tree ${root}`));
      return;
    }
    const before = guardRepo ? repoState(guardRepo) : null;
    const prefix = 'ulimit -f ' + CAP_KB + ' -u ' + procCap() + ' || exit 125 # ' + RUN_TAG + '\n';
    const child = spawn(bash, ['-c', prefix + cmd], {
      cwd,
      // Nothing inherited: an imported OLDPWD, HOME, CDPATH or BASH_ENV sends a case outside its tree.
      env: { PATH: stubDir, OLDPWD: cwd, PWD: cwd, HOME: root, GIT_CEILING_DIRECTORIES: path.dirname(root) },
      detached: true, // own session and process group: pgid === child.pid
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const pgid = child.pid; // undefined when spawn itself failed (missing bash, bad cwd)
    if (pgid !== undefined) live.set(pgid, true);

    const streams = { out: [], err: [], outBytes: 0, errBytes: 0 };
    const collect = (chunk, list, key) => {
      if (streams[key] >= KEEP_BYTES) return;
      const part = chunk.subarray(0, KEEP_BYTES - streams[key]);
      list.push(part);
      streams[key] += part.length;
    };
    let forkLimited = false;
    let errTail = ''; // the message can straddle two chunks
    child.stdout.on('data', (c) => collect(c, streams.out, 'outBytes'));
    child.stderr.on('data', (c) => {
      collect(c, streams.err, 'errBytes');
      const text = errTail + c.toString('latin1');
      if (FORK_FAILED_RE.test(text)) forkLimited = true;
      errTail = text.slice(-64);
    });

    // Every path out ends here: no verdict returns while a process of the case can still run.
    const reap = () => {
      if (pgid === undefined || !live.has(pgid)) return true;
      if (!reapGroup(pgid)) return false; // left in `live`, so the exit handler tries again
      live.delete(pgid);
      return true;
    };

    let settled = false;
    let timedOut = false;
    let graceTimer = null;
    const finish = (status, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      if (!reap()) {
        reject(new Error(`SURVIVORS: process group ${pgid} still has live members ${REAP_MS} ms after the kill began`));
        return;
      }
      if (guardRepo && repoState(guardRepo) !== before) {
        reject(new Error(`ESCAPE: ${guardRepo} changed during ${bash} -c ${JSON.stringify(cmd).slice(0, 300)}`));
        return;
      }
      resolve({
        status,
        signal,
        timedOut,
        forkLimited, // a fork failed at the process cap: this is not bash's verdict on the shape
        stdout: Buffer.concat(streams.out).toString(),
        stderr: Buffer.concat(streams.err).toString(),
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      finish(null, 'SIGKILL');
    }, TIMEOUT_MS);

    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reap();
      reject(e);
    });
    child.on('exit', (status, signal) => {
      graceTimer = setTimeout(() => finish(status, signal), GRACE_MS);
    });
  });
}

module.exports = { runBash, sweepSurvivors, RUN_TAG };
```

Leftover check, after a session and after any driver run that was killed: `ps -ax -o pid=,ppid=,etime=,command= | awk '$2 == 1 && $4 ~ /(^|\/)g?(dd|cat)$/'` lists PPID-1 writers. `ps` shows the bare word (`dd if=/dev/zero …`) as argv[0], not the stub path, so match the command word. For each pid, `lsof -p <pid>` shows its open output file; if that sits under a `scratchpad/` or `agent-scratch/` path, `kill -9 <pid>`. `lsof +D <scratch dir>` lists every process whose cwd or open file is under that dir, which finds a case's bash and its children, since they inherit the cwd. Freed space can stay pinned by a Time Machine local snapshot: check `tmutil listlocalsnapshots /`.

Orphaned oracle shells: `pgrep -lf '[r]unBash-'` lists every bash a driver run left behind, and `pgrep -lf 'ulimit -f [0-9]'` lists those left by an older copy of the driver, which carries no tag. The bracket stops the pattern from matching the shell that runs it. The number after `runBash-` is the driver's pid. If `ps -p <pid>` shows no driver, stop that run's processes and then kill them: `pkill -STOP -f '[r]unBash-<pid>-'`, then `pkill -KILL -f '[r]unBash-<pid>-'`. Repeat both until `pgrep` lists nothing. Kill by the run's tag, never by the bare `runBash-` pattern, which also matches a sibling session's live run. An untagged chain is orphaned when its top process has PPID 1; stop and kill its pids the same way. Whenever `ps` output in any task shows one of these, run this check and tell the user. In #4716, a subagent's `ps` listed one of about 2,940 orphans a day into the incident, and nobody acted on it.

## Shell mirror of a JS oracle

`tools/direct-test-run-guard.sh` is the shell copy of JS logic that remains: `direct_test_run_guard_needs_node` decides in sh, before any node starts, whether a call can skip node. (`plugin/bin/hooks.sh` once carried parser copies for its no-node deny; #6700 removed them, decision 0044.) A copy like that drifts silently unless the differential covers these axes (#5392):

- **Every shell and every awk.** Run the shell side under each POSIX shell found on PATH (sh, dash, bash) and each awk (BWK awk on macOS, mawk on Debian/Ubuntu, gawk on Fedora/Arch and in Git Bash). A variant that is absent, or that cannot be measured on a platform, is skipped with a named reason, never dropped silently.
- **Bytes, not characters.** JS `\s` matches non-ASCII whitespace. awk under a UTF-8 locale behaves differently across implementations, so run awk with `LC_ALL=C` and spell each non-ASCII whitespace character as its UTF-8 byte sequence (`\302\240` for U+00A0, and so on).
- **The shell side's own matching is locale-bound too.** Under a UTF-8 locale bash 3.2 (macOS `/bin/sh`) reads `é` as inside `[A-Za-z]`, so `*[!A-Za-z0-9_.+-]*` misses a non-ASCII word and it reads as plain, and bash 3.2 and 5 count `${#v}` in characters while dash counts bytes. Set `LC_ALL=C` around the shell copy's scan and put the caller's `LC_ALL` back afterwards (`direct_test_run_guard_needs_node` in `tools/direct-test-run-guard.sh`, #5794), and run the differential under a UTF-8 locale as well as `C`.
- **An oracle-drift guard.** Each fixture states its expected verdict. Assert the JS oracle still returns it before comparing the shell, so a change to the JS side fails as `oracle drift`, not as a confusing shell mismatch.
- **Go-red controls per pinned literal.** For each literal the copy depends on (a whitespace member such as `\r`, an alias key), copy the script, mutate that one literal, and assert the parity check fails on the fixture that pins it.

Worked example: `tests/direct-test-run-guard.test.js` against `tools/direct-test-run-guard.sh`; the next section says what that twin needs beyond parity. The earlier parity-fixture example in `tests/hooks-launcher.test.js` was deleted with the shell copies it pinned (#6700) and survives in git history.

### Superset prefilter twin

`tools/direct-test-run-guard.sh` (#5794) is a different kind of twin: a sh prefilter that skips node only for a call its JS classifier (`tools/direct-test-run-guard.js`) can never deny. It is a deliberate superset of the classifier, not an equal copy, so parity fixtures do not prove it. It needs these instead:

- **Derive the skip from program positions.** Skip only when every fragment starts with a plain word that is none of the classifier's program words. A filter on text such as `--test` is unsound, because the classifier also reads script files the call runs.
- **Pin the word list both ways.** The sh word list equals the classifier's exported set (`PROGRAM_WORDS`), and every word the classifier compares inline (`=== 'npx'`, `=== 'find'`) is in that set. Scan the classifier's source for the inline comparisons, with a floor of known words, and exempt a state-only word such as `cd` by name (`#5794 AC6.1` in `tests/direct-test-run-guard.test.js`).
- **Run every denied case through the prefilter.** Each command the classifier's own tests see denied must reach node, and a replay of recorded commands shows no command is skipped that the classifier denies under any oracle configuration.
- **Test the downstream process failing.** A prefilter that hands a call on to another process is tested with that process exiting non-zero, failing to load and missing, asserting the hook command's own exit status and stdout. Never `exec` the downstream process from a hook entry that promises exit 0: `exec` gives the hook that process's status. The first version returned status 1 for a guard node could not load, and every fault test had a recorder guard that exits 0 behind the prefilter (`#5794 AC5.2`, fixed in 550e984a6a).

## Anti-Patterns

| Pattern | Why It Fails |
|---|---|
| Writing the expected target from what bash "should" do | Six #4149 rounds found divergences reasoning had missed: `$((cmd) )` is a substitution, a lone `&` inside `$( )` resets the sub run, and a substitution after `<<` runs with the body on stdin |
| Accepting a fix whose tests all pass without a base comparison | A new strip rule can let a write through that base denied, and no case pins the old denial |
| Keeping a rule because it reads as necessary | #4149 found six rules whose mutants no test killed; three were dead and three were equivalent to other code |
| Timing a shape by calling the function only | The hook adds the prefilter and three walks per call (worktree-required, E1, teardown); time `hooks.js pre-tool-use` |
| Asserting wall clock in tests/ | It flakes under sibling-suite load; the timing-free cap pin goes in tests/, the clock in perf/ |
| Re-checking main only at setup on a long scanner run | #4015 landed mid-run on the same functions and needed a semantic merge at review |
| Fuzzing only the shapes the change targets | #4281's fuzz missed three escaped-spelling leaks (`\cd`, `2\>`, an escaped newline before an assignment) in rules the change never edited but whose input it redefined |
| Running a shape under real bash with `spawnSync`, no cap and the real PATH after the stubs | 2026-10-26: three orphaned `dd if=/dev/zero` writers from #4303's oracle tree wrote ~463 GB into deleted files over 7 h, and 30 orphaned `cat a f1` loops from #4281's fuzz scratch were still writing 17 h after that run was archived; `spawnSync` with no timeout kills nobody, and with one it kills only bash. |
| Killing a case's process group with one SIGKILL and trusting it | #4716: a fuzz shape whose function called itself again in a pipeline kept forking through the kill. About 2,940 orphaned `bash -c ulimit -f …` processes ran for 3.5 days, with load average about 437 and swap full. The file cap never fired, because the shape only rewrote tiny files. |
| Spawning the oracle with `{ ...process.env }` and only PATH replaced | #4303 round 5: fuzz seed 99's `(cd - && git commit -qm "work on #12")` ran under bash 5 in the session's worktree, which the imported OLDPWD named, and put four empty commits on the live branch |
| Judging a case only under bash 3.2 and 5 | The session's Bash tool runs the user's shell, which is zsh on this host. #4481: zsh runs a pipeline's last element in the current shell, so `true \| cd ../main; echo x > f.js` writes main/f.js while the scanner's bash model reports ./f.js. Run zsh as a third oracle, as #4481's test comments do, and add each zsh-only divergence to the known gaps in `policy-schema-coverage.md`. Whether the scanner should follow zsh is still an open decision (#4455), so do not quietly side with zsh in the expected target |
| A new consumer of `forEachCommandSegment`/`forEachShellSegment` that reads arguments by position from the raw words, or keeps its own copy of a lead-word set | The walker hands redirection words in place, so #6858's first `modeChangeRefusal` refused `ct-lane mode 2>&1` as a mode change to `2>&1` and missed `ct-lane 2>&1 mode off`; its retyped control-word list was a second copy of `COMPOUND_LEAD_WORDS`. Call `dropRedirections(words, quoting)` first, as `plugin/bin/lib/lane/names.js` does, and import the exported vocabularies (`COMPOUND_LEAD_WORDS`, `COMPOUND_KEYWORDS`) (`fde541b829`) |

## Reference

- `plugin/bin/lib/hooks/git-command.js` — the scanner (`stripHeredocBodies`, `scanPass`, `topLevelSpans`, `forEachShellSegment`, `fileWriteTargets`)
- `plugin/bin/lib/hooks/pre-tool-use.js` — `walkOptions`, the overflow cwd
- `tests/hooks-gate-coverage.test.js` — write-target cases, the `#4149 routine` table, the prose pins
- `perf/heredoc-scan-linearity.test.js` — linearity budgets
- `perf/process-kill-linearity.test.js` — `processKillByName`'s linearity budgets
- `plugin/bin/lib/hooks/test-route.js` — a second shell-text reader (`plainAt`, `substitutionRun`, `lexCommandWords`); `perf/test-route-linearity.test.js` — its budgets
- `docs/hooks.md` — the Bash prefilter section
