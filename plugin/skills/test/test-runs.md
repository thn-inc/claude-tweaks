The `testRuns` key of `.claude-tweaks/verify-scope.json` (#6626) — how a repository declares which commands start a test run, which files are test files, and the one permission rule that goes with it. Read when reading, writing or validating that key, or when `report.json`'s `testRuns` block says a check is uncovered.

# The `testRuns` declaration

`testRuns` is a top-level key of `.claude-tweaks/verify-scope.json`; a build older than the key ignores it. Nothing reads it for behavior yet beyond the report's `testRuns` coverage block (`test-cost.md`).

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
