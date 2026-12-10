Source: docs/hooks.md sha256 7c83d2a1bd5b60a0d38d00887154decb14c57d0f0d66b86cc33b0fd9fe4030f8

# Hooks: rules for a worker changing plugin/bin/lib/hooks/**

A short version written for workers. The long document is the source; follow these rules when you edit any file under `plugin/bin/lib/hooks/`.

## One dispatcher

- Every hook registration in `plugin/hooks/hooks.json` ends in `hooks.js <event>`: `session-start`, `session-end` and `pre-compact` through `sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" <event>` (which finds `node`), every other event in exec form (`"command": "node"`, `"args": ["${CLAUDE_PLUGIN_ROOT}/bin/hooks.js", "<event>"]`). Do not add another entry point.
- Put each event's logic in its own module in `plugin/bin/lib/hooks/`; `hooks.js` dispatches to it.
- Register one unconditional handler per tool-use event for `Bash`; never per-pattern `if` entries.
- A new Bash write shape or git action must be reachable through the prefilter's word set (`git-command.js`'s `GUARDED_PROGRAM_WORDS`) and needs its own line in `tests/hooks-bash-prefilter.test.js`'s corpus.
- In `bash-prefilter.js`, load nothing heavy before deciding to skip; fail open to the full handler on anything unreadable.

## Never break a session

- Every harness-dispatched hook path exits 0, a deny included; never set a non-zero exit in a hook module.
- Deny only through `hookSpecificOutput.permissionDecision: 'deny'` in the stdout JSON, never through the exit code.
- Never let an exception escape a hook: wrap each optional block (banner, probe, write) in its own try/catch so a failure costs only that block.
- Require a module that can fail to load lazily inside a try, so a load fault never disables a deny gate.
- Every hold in one PreToolUse `Bash` call (the gh read gate's `MAX_HOOK_HOLD_MS`, 60 s; the machine lane's holding-mode wait, up to `NO_FIT_WAIT_MS`, 240 s, which runs only after every gate has decided) stays inside that registration's `"timeout": 360` in `plugin/hooks/hooks.json`; a new or longer hold raises that timeout with it.
- A new module must pass the garbage-stdin invariant test in `tests/hooks-dispatcher.test.js`.
- CLI verbs of `hooks.js` (`record-worktree`, `close-run`, …) are a separate contract and may exit non-zero; an exception escaping a verb writes `claude-tweaks: {verb}: {message}` to stderr and exits 1.
- When adding a verb or flag, update `hooks.js`'s `VERBS`, usage and `KNOWN_FLAGS`; `--help` prints usage and exits 0, an undeclared flag exits 1.

## Tiered posture

- Give every check a tier: block (deny), warn (non-blocking `systemMessage`), inform (SessionStart `additionalContext`) or log (append to the run dir's `events.jsonl`).
- Ambiguity resolves to allow: deny only a provable mismatch; a missing or unprovable fact falls through to allow, except where the long document names a deliberate deny.
- Do not restate what the `worktree-always` gate covers; it is stated once in `plugin/skills/_shared/policy-schema-coverage.md` and pinned to `pre-tool-use.js`'s `GATE_COVERAGE`.
- Every inform-tier line meant for the user names its relay (`tell the user once, in your first reply`); a line with a runnable command also says `never run it yourself` and names its full target, such as `--run "{dir}"`.
- Key every module off plugin-owned state (`$PIPELINE_RUN_DIR`, `.claude-tweaks/pipelines/`, `.claude-tweaks/policy.yml`), never off project structure.
- A run-dependent check no-ops when no run dir resolves.

## Run-dir resolution

- Run dirs live under the main checkout's `.claude-tweaks/pipelines/`, never a linked worktree's copy; resolve the main checkout, not the cwd.
- Hooks do not see a `PIPELINE_RUN_DIR` exported in a Bash call; resolve runs from the call's cwd.
- Enforcement may read the newest non-terminal run regardless of owner; anything that writes (events, stamps) uses `ctx.ownedRun` and never writes to a run another session owns.
- Decide ownership with `classifyOwnership` (`mine`, `foreign`, `indeterminate`), never raw session-id equality; unprovable evidence is `indeterminate`, never `foreign`.
- Never guess into an `-adhoc-standalone` run dir or an unadopted mint.
- An explicit `--run <dir>` must sit under the main checkout; refuse a path inside a linked worktree. `record-worktree` always requires `--run`.
- Skills write `run-state.json` only through `hooks.js` verbs (`record-worktree`, `close-run`, …); `resolve-run-dir --create` never writes it.
- Never re-create a run dir whose run id already exists under `pipelines/archive/`.
- The ledger verbs (`delete-ledger`, `resolve-ledger`, `ledger-row`) read the run's recorded `worktree`, else `worktreeAtClose`; a `clean` or `archiving` run with neither sees only `{run-dir}/ledger.md`, never the caller's cwd. Refuse a closed run's checkout that another unfinished run records.

## Event context

- Read the environment, cwd, home and child starter from the event context (`ctx.env`, `ctx.cwd`, `ctx.homeDir`, `ctx.spawn`), never from `process.env`, `process.cwd()` or `os.homedir()`.
- Call `ctxLib.requireEnv(ctx)` first in each event's `run`.
- A helper only hook events call takes `env` as required, with no `process.env` default.
- In a verb handler, reach stdout, stderr, cwd and env only through `deps`; `await deps.stdout` where a caller parses the output.
- Lane code: one lane call per hook process, never two.
- Test an event in-process through `tests/helpers/hook-event.js`'s `runHookCli`; a test that fakes git calls `isolateRepoInfoCache(t)` first.

## Guard normalizer

- `guard-rewrite.js` only rewrites, in a linked worktree only; it never emits `permissionDecision` and never throws.
- It requires only `path`, `bin/lib/path-guard` and `bin/lib/shared-primitives`; keep it so.

## GitHub read gate

- `gh-read-gate.js` fails open: any error in the list, the client or the transport allows the command; only an answer `refused` with `reason: "budget"`, or `reason: "watch"` on a watch read, denies.
- Check the gate is present (`agent-ask.js`'s `gateAbsent`) before calling `typedReads`, so a machine with no gate pays no `git` read per Bash call; the one exception is the hint, which needs a session id and `pr` … `checks` in the text.
- The hint (a session's third `gh pr checks` inside 300 s) reaches the model as `additionalContext` on the allowed call; `withGuardRewrite` merges the guard rewrite into that same `hookSpecificOutput`. Any fault in its count file gives no hint and blocks nothing.
- A hold never passes `MAX_HOOK_HOLD_MS`, counted from the gate's entry (its own work counts), and no ask after the first starts when it could end past it (elapsed plus `ASK_BOUND_MS`).
- Without `XDG_CONFIG_HOME` or `HOME` in `ctx.env`, the socket path's home is `ctx.homeDir`, never `os.homedir()`.

## Writes from hooks

- Write run-dir state only through the existing writers; append events, never rewrite `events.jsonl`.
- A best-effort write (hold file, marker, saved node path) never changes the hook's stdout or exit status.
