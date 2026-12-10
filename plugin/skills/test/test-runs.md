The `testRuns` key of `.claude-tweaks/verify-scope.json` (#6626) — how a repository declares which commands start a test run, which files are test files, and the one permission rule that goes with it. Read when reading, writing or validating that key, or when `report.json`'s `testRuns` block says a check is uncovered.

# The `testRuns` declaration

`testRuns` is a top-level key of `.claude-tweaks/verify-scope.json`; a build older than the key ignores it. `ct-test-run` and the verify gate read it for behavior (below), and the report's `testRuns` coverage block does too (`test-cost.md`).

## Shape

- `testRuns: false` means the repository declined: nothing is routed, noticed or reported as not routed there.
- `commands` (required, non-empty) is a list of `{ run, via?, picksFiles?, from?, suite? }`.
  - `run` is the exact leading words that start a test run, and the longest `run` that matches a call wins.
  - `suite` names the suite under `checks.tests` that the command runs whole when it is typed with no test file; a command whose `run` is a suite's check command needs no `suite`.
  - `via` is the command the path starts in place of those words, with `{workers}` replaced by the worker bound.
  - `picksFiles: true` marks a command that chooses its own test files when typed with none.
  - `from` is the folder, relative to the checkout's root, that the command's file arguments are read from; without it they are read from the folder the call runs in.
- `files` (required, non-empty) is a list of globs, relative to the checkout's root, that name the test files. The glob dialect is the one `rules[].match` uses; there is no negation syntax.
- `workerEnv` (optional) is a list of environment variable names the path sets to the worker bound.
- `ignore` (optional) is a list of leading words that are neither routed nor noticed.
- The permission rule is `Bash(ct-test-run:*)` in the repository's `.claude/settings.json`.

## Rules the validator enforces

- Words: consumers compare a `run` as its trimmed text split on runs of whitespace (the validator's duplicate check and the reader's matcher both do); the validator only requires each `ignore` entry to be a non-blank string. There is no shell quoting and no env-prefix stripping inside the declaration; stripping `NAME=value` words and `cd x &&` from a call stays the caller's job.
- Duplicates: two commands whose `run` splits to the same words are an error, so the longest match is always unique.
- Paths: `from` and every `files` glob are non-blank relative paths with no surrounding whitespace — not absolute, no drive letter, no `..` segment. Whether `from` exists is not checked at parse.
- `workerEnv` entries are environment variable names; `suite` must name a suite declared under `checks.tests`.
- Strict keys: an unknown key in `testRuns` or in a command is an error, and an invalid `testRuns` makes a `--scope` run of `verify.js` exit 2.

## Combination rules

- An explicit `suite` wins over the implicit "run equals a suite's check command" rule.
- `suite` and `picksFiles` may combine.
- `via` without `{workers}` is valid; it simply gets no bound substituted. `workerEnv` is independent of `{workers}` — they are two ways to pass the same bound.

## The reader

`plugin/bin/lib/test-runs/declared.js` is the one reader. `readTestRuns(root, { fs })` never throws and returns exactly one of:

- `{ status: 'no-declaration' }` — the declaration file is missing.
- `{ status: 'absent' }` — the file has no `testRuns` key.
- `{ status: 'declined' }` — `testRuns: false`.
- `{ status: 'invalid', errors }` — any other read error, bad JSON, validation errors, or a missing, non-string or blank `root` (`test-runs: root must be a non-empty path`).
- `{ status: 'declared', commands, files, workerEnv, ignore }`.

`matchCommand(commands, words)` returns the entry whose `run` words are the longest whole-word leading match of an already-split call, or `null`; `splitWords(text)` is the split.

# ct-test-run

`ct-test-run -- <command>` (`bin/ct-test-run`; also `sh "{plugin}/bin/ct-test-run" -- <command>` when the mode bit is lost) runs a declared test command:

1. Match the command to a `commands` entry; if none matches it prints the reason to stdout, ending `test-run: nothing ran (exit 2).`, and writes an `answer` line (`answer: not-declared`).
2. Classify the arguments as scope `quick` (1 to 4 named test files), `subset`, `whole` or `unknown`; a recently slow file moves a run out of the quick lane, with the reason on stderr.
3. Take a suite slot in that scope's lane, unless the lane holds for the call in a repository that set no limit (`suite-slots.md` says when a run takes a slot). When it takes a slot, a quick run that waits 20 s starts without one (`test-run: quick lane full, started without a slot after 20 s.` on stderr, an `unslotted` line in the wait log: `queuedAt` of the run's `queued` line, `limit` the slot count, `maxWaitMs` the wait limit, `waitedMs` the time waited).
4. Bound the workers: `CT_TEST_WORKERS` and each `workerEnv` name are set to the bound unless already set; `via`'s `{workers}` takes it too.
5. Run the command, then write one cost line to the cost log (it is not printed) and release. Nothing is printed after the runner starts.

Exit codes: the command's own (128 + n after a signal); 2 when nothing ran (not declared, usage error, slot unavailable); 127 when the launcher found no node or the command could not be started (nothing ran).

A repository's own runner may read `CT_TEST_SUITE_SLOT_HELD` (`1` while a slot is held, where the lane holds the run, or when the run is unslotted; a nested `ct-test-run` of a declared command then runs as typed, with no slot or line) and `CT_TEST_RUN_ENTRY` (`test-run` for a typed run, `verify` for a gate check). A value the caller already set for either variable, or for `CT_TEST_WORKERS` or a `workerEnv` name, wins.

The `run` line carries `tool: test-run`, `build`, `command`, `scope`, `fileCount`, `files` (quick only), `lane`, `workers`, `wallMs`, `cpuUserMs`, `cpuSystemMs`, `processStarts` (the counted node and git starts, `null` when the counter did not run), `exitCode`, and `perFile` (only when the counter found one node process per test file). The gate routes a local check whose command matches a declaration through the same classifier and worker bound, inside the slot it holds, or with none where the lane holds the call, and its `tool: verify` line gains `scope`, `fileCount`, `lane` (the held slot's lane, `null` when the gate holds no slot), `workers` and `build`. A check without `via` is routed with its command verbatim (entry env and scope); only a `via` check whose command holds shell syntax (anything beyond plain words) runs as typed, unrouted, and says so on stderr.
