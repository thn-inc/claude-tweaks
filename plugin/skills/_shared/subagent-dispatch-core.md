# Subagent Dispatch Core — Working Directory, Foreground Execution, Read-only Reviewers, Model Selection, Template A, Retrieval, Fan-Out

The dispatch-facing sections of `_shared/subagent-output-contract.md` (#2019), composed as a lean bundle; that file stays the canonical parent contract, so a section changes here first. The Foreground Execution (#2271) and Read-only Reviewer (#3001) Disciplines originate here.

## Working Directory Discipline

Agents do not inherit the dispatcher's CWD reliably. When a dispatch will run `git`, `node --test`, or any path-sensitive command, **anchor the working directory explicitly** in the prompt — and do it **without a preceding `cd`**:

- **`git` commands**: `git -C "/absolute/path/to/worktree" <subcommand>` for every invocation, never `cd "..." && git ...`.
- **Non-`git` commands** (`grep`, `node --test`, etc.): pass the absolute path as the command's own argument (e.g. `grep -rn "pattern" "/absolute/path/to/worktree/tests/"`) rather than `cd`-ing first.

**Never precede a path-sensitive command with `cd`, even in a `&&` chain.** The harness's Bash permission checker statically scans a command for paths it might read before running it; a `cd "<dir>" && <command>` shape asks it to resolve `<command>`'s target relative to a `cd` argument it cannot always evaluate (an interpolated variable, worktree-relative form, or platform path rewriting), and a git revision range like `origin/master...HEAD` gets misread as a path token on top of that because it contains a slash. When the checker cannot resolve where a command reads from, and any `Read()` deny rule is configured anywhere in the session's settings — common baseline hardening (`.env`, `.ssh/**`, `*.pem`, and similar), unrelated to the file actually being read — it cannot prove the read avoids that rule and escalates to the user instead of auto-approving, even under `--dangerously-skip-permissions` (a deny rule is a hard block that bypass mode does not lift). The `git -C` / absolute-path forms above are the actual fix: a self-contained command with no `cd` gives the checker a target it can resolve on the first line, so it clears without a prompt. See `docs/incident-log.md` `[IL-151]`.

**Substitute the path before dispatching.** The prompt must carry the resolved absolute path, never an unexpanded placeholder like `$WORKTREE` — the agent's shell does not share the dispatcher's variables. A brief that says "verify `cd "$WORKTREE"`" while also forbidding the agent from creating worktrees leaves it no legal move when the substitution didn't happen: `BLOCKED` is then the correct response, and the round-trip is pure waste. If the dispatch template interpolates a path, check one rendered prompt before sending the batch.

Before any commit step, the implementer must echo `pwd` and `git rev-parse --show-toplevel` and verify both match the expected worktree. A mismatch means the commit is about to land on the wrong branch — `BLOCKED` is the correct response.

**The prompt's stated path is the authority; ambient context is not.** A freshly dispatched agent's ambient context — the `CLAUDE.md` the harness injects, the working directory its environment block names — can point at a sibling worktree other than the one the prompt states. A dispatch that will Read, Edit, or Write files, not only one that commits, must tell the agent to run `pwd` and `git rev-parse --show-toplevel` before its first file operation and compare both against the prompt's stated path, never against the ambient context. A mismatch is `BLOCKED`; diffing the two worktrees' copies and picking the one that looks right is not a recovery.

**Why this matters:** When the dispatcher is itself inside a worktree (e.g., running from `.claude/worktrees/<name>/`), a dispatched agent can resolve a different CWD and commit to the parent repo's checked-out branch instead of the worktree branch. The branches diverge silently — the dispatcher's `git status` looks fine, but the commit went to `main`. The same risk applies to reviewer agents that run `node --test` from the parent repo where the new test files don't exist and report false failures.

When the dispatch is for a verification or test-running agent (no commits), the working directory still matters: results depend on which files are visible.

During worktree-mode pipeline runs this rule is mechanically enforced — the plugin's PreToolUse hook denies commits whose resolved checkout differs from the run's recorded worktree assignment.

**A denial is recoverable, and the dispatch prompt must say how.** E1 resolves the run's worktree assignment from `run-state.json`, and under concurrent sibling pipeline runs that lookup can read as stale or misattributed — so a correctly-placed implementer can still see its *first* commit denied. The fix is an idempotent re-stamp of the assignment onto this run, from either checkout: `node "${CLAUDE_PLUGIN_ROOT}/bin/hooks.js" record-worktree --run "<resolved-run-dir>" "<worktree>"`, then retry the commit. Both values must be substituted as literal absolute paths before dispatch, per the substitution rule above — never `--run` omitted, which lets the command's fallback resolver pick some other session's run and corrupt its state. A denial that survives one re-stamp is a genuine wrong-checkout mismatch: report `BLOCKED`, do not keep retrying.

**One plain command per Bash call.** Any dispatched agent — implementer, reviewer, or lens agent — **may** be guard-isolated: it entered its worktree via the native `EnterWorktree` tool, or inherits a harness-pinned one, and the harness's worktree Bash guard then refuses some command shapes outright. Observed both ways (#3480's lens agents hit the guard; #3340's implementer ran unguarded), so every dispatch prompt carries the rule regardless. The refused set changes between Claude Code builds, and one plain command per call avoids every refused shape at little cost, so the dispatch prompt says so explicitly — one plain command per Bash call, `Edit`/`Write` instead of a heredoc for a path inside the agent's own worktree, and no reliance on a shell variable surviving between calls. The current refused shapes and their workarounds are documented once, canonically, in `_shared/scratch-worktree.md` §7 ("Shell constraint") — cite it rather than restating it here. Prompts that omitted it hit the guard repeatedly (#3675).

Inline this line verbatim into every `/claude-tweaks:review` Step 3 dispatch prompt (lens, debate, refutation, gap-sweep, tiebreak), outside any byte-pinned Calibration/Output block; an implementer or other dispatch states the rule above in its own prompt:

`SHELL DISCIPLINE: run one plain Bash command per call and spell every path as a literal absolute path — never a path held in a shell variable (W="…"; sed -n … "$W/…"), never cd … &&, never a heredoc inside a compound command — never put a backtick inside a double-quoted shell argument, because the shell runs it as a command; pass a search pattern containing a backtick in single quotes, or search with the Grep tool — and read files with the Read and Grep tools, not cat or sed -n.`

**Never run `git stash` in any form.** A dispatched agent shares its worktree with the dispatcher and possibly sibling agents, and `git stash` (worse, `--include-untracked`) sweeps *their* in-flight state — staged edits, untracked files it never saw created — into a stash entry nothing else knows exists; an agent that finishes without restoring it has silently deleted sibling work, and the loss surfaces only when the dispatcher next looks for those files. The stash stack is also shared repo-wide across every worktree, so even a restore can collide with another session's entries. To compare against a clean baseline, read it without mutating the tree: `git show HEAD:<path>` for file contents, `git diff HEAD -- <path>` for what changed. To set your own work aside, make a WIP commit on the branch instead.

**Never kill a process by image or name.** `taskkill /IM`, `pkill`, `killall`, and `Stop-Process -Name` — and their equivalents, a `pgrep`-fed `kill`, `taskkill /FI` with any non-PID filter, `Get-Process … | Stop-Process` — match every process of that name on the machine, and the process table is shared machine-wide with every sibling session and worktree: one `taskkill /F /IM node.exe` takes down their dev servers and tooling along with yours (#4548). Kill only a PID you captured when you started the process, or the PID of the listener on a port you own: `lsof -nP -iTCP:{port} -sTCP:LISTEN -t` on POSIX (then `kill {pid}`), `taskkill /PID {pid} /T /F` on win32. If neither PID can be identified, leave the process running and report it rather than reaching for a broader kill. The PreToolUse hook warns on these shapes, wrapped in `sh -c`/`cmd /c`/`powershell -Command` too (`docs/hooks.md`), but the warning lands after the command has run.

## Foreground Execution Discipline

**Background work.** A dispatched agent cannot count on being re-woken once its turn ends. Measured
on Claude Code (#3722): interactive 2.1.302 holds it open and re-wakes it when a nested child or
`Monitor` watch it started reports; headless (`claude -p`) 2.1.299 and older never re-wake it for a
nested child, whose result goes to the top-level session instead; headless 2.1.302 and later runs a
nested `Agent` call synchronously. An agent cannot tell in advance whether it will be re-woken, so
it never relies on one. So a backgrounded `Bash` call or `Monitor` watch it ends on can hang it
until an outside caller intervenes (#1965, #2271). Run long-running commands in the **foreground**
of the current turn — a generous timeout, output redirected to a file if it's long — never
`run_in_background`, and never end a turn hoping a notification will re-wake it.
`test/verification.md`'s Foreground rule and `dispatch/task-prompt.md`'s Context pack item 7 are the
concrete pattern; point a new dispatch site at them rather than re-deriving it.

**Nested `Agent` children (#2644, #3078).** A nested `Agent` call from a dispatched agent launches
async — its tool result is launch metadata, not the child's reply — and the child's
`<task-notification>` reaches the agent only while its turn is alive. When the call instead returns
the child's own reply (headless 2.1.302 and later, above), that child has reported and needs no
wait. A dispatched agent may fan out nested agents at every tier (lens pairs, single reads, curation
judges), but it keeps its own turn alive with bounded foreground waits —
`node "${CLAUDE_PLUGIN_ROOT}/bin/wait-for.js" agents --ids {ids} --max-seconds 150`, 20 minutes per
wave of children (the set launched together; a child that keeps editing its worktree earns more
windows, below), stopping as soon as every child's `<task-notification>` has arrived, never reading
or tailing a running child's `output_file` (a failed child's output is retrieved per Failed-agent
retrieval below) — until every child has reported, and never ends its turn with a child outstanding.
`{ids}` are the agent ids of the children whose notification has not arrived and that no call has
reported, comma-separated (the last call's `pending` list; empty means the wait is over). Each call is a foreground Bash call with no `timeout` parameter: the
command returns within 150 seconds, under the 180-second ceiling a dispatched agent's foreground
call has (#5602). Exit 0 means a listed child stopped: its notification is in hand or arrives next;
call again while any child is outstanding. Exit 3 with `"bound":"call"` means call again. Exit 3
with `"bound":"deadline"` means the 20-minute window is over: the bound has expired, and when the
rule below grants another window, the next call is that window. Any other exit is a failed wait call. The
command's output line is the wait's log line, so the agent writes no separate one. A reply that ends
without a tool call ends the turn, whatever is still in flight. **Fallback:**
when no `Agent`/`Task` tool exists (`ToolSearch` finds none, deferred or otherwise — the normal case
in a cloud routine sandbox), or a child has not reported when the bound expires, judge that unit
in-session, applying the child's own checklist or template as a genuinely adversarial self-review,
log the downgrade (which unit, why) to `{run-dir}/decisions.md` when a pipeline run directory is set,
otherwise as one line in the reply, and mark every finding from that unit `unconfirmed`. Never skip
the unit or fabricate a dispatch. A child whose unit was self-judged at the bound is abandoned: it no
longer counts as outstanding, and the agent's final reply still ends with `STATUS: {WORD}`;
`INTERIM_STATUS:` is only for a turn that ends while a keep-alive wait is still in progress. An
abandoned child cannot be stopped (`TaskStop` refuses a nested child), so it keeps running, and the
harness may hold the agent's final result until it finishes: the bound caps the wait, not the
delivery. Outside the rendered-UI exception below, a child result that arrives after its unit was
self-judged is ignored; it never changes a verdict already reached, and a late notification that
re-wakes the agent after its final reply is answered by repeating its whole final reply unchanged:
the dispatcher keeps only the agent's latest reply, so a bare `STATUS:` line would replace the report
(#3722). A child that reports a failure (a `failed` notification, an API error, a
`BLOCKED`/`NEEDS_CONTEXT` reply) has reported, so it is not outstanding: handle it per the
dispatching skill's own status handling where one exists (`superpowers:subagent-driven-development`'s
BLOCKED handling, or Failed-agent retrieval below), otherwise judge that unit as in the fallback. The
self-judge fallback is for a read-only unit (a lens, a single read, a judge); a write-capable child
(one that edits files) still silent at the bound is never redone in-session, because an abandoned
child keeps running and may still write — stop, and end with `STATUS: BLOCKED`
naming that child and its unit. Before that stop (#4557), probe the worktree its prompt names,
read-only: `git -C "{child-worktree}" rev-parse HEAD`, `git -C "{child-worktree}" --no-optional-locks
status --porcelain` and `git -C "{child-worktree}" --no-optional-locks diff HEAD` piped to `git
hash-object --stdin` (a `fatal:` line fails the probe), against the previous probe (taken right after
launching the wave, then at each bound; lacking one, the first bound's probe sets it and grants a
window). Per wave, while any child shows a change, log one wait line and grant one more 20-minute
window; stop when a whole window passes with no change, or at a ceiling of 3 windows (60 minutes) per
wave, naming which fired (`no progress for one window` or `ceiling reached while progressing`) and
every unchanged child. Children sharing a worktree progress together; a child whose prompt names no
worktree counts as unchanged. A failed wait call counts as no wait but ends its window, and the probe
runs as at any bound; a failed probe command counts as no change, never retried in another form.
Read-only units keep the first-bound self-judge. Exception: a rendered-UI unit (review Step 6/6.5)
gets more windows while its artifact directory changes; stage its late result
(`_shared/rendered-ui-units.md`). A wait call that is blocked or fails (a harness or hook refusal, or
exit 2) is not a wait and does not move the window's deadline; never retry it in another form (a
`sleep` of any length, or a longer, wrapped or backgrounded call): treat every child still
outstanding as silent at the bound and apply the fallback above.

**Top-level dispatchers.** A session waiting on its own `Agent`/`Task` children within its turn is
the pattern `_shared/dispatch-waiting.md` documents; this section restricts only what a dispatched
agent instructs itself or its children to do.

**Bounded polling for a long external wait.** A genuinely long *external* process with no
completion notification (a live CI run, a cloud deploy) that a dispatched agent must verify
finished is never backgrounded with the turn ended on it (the violation above), and the agent
cannot block for however long it takes either. The compliant shape is a **bounded check-interval
loop run with real foreground tool calls**. For a pull request's checks, a workflow run or a local
process it is `wait-for.js` (`wait-for.js ci --pr {n}`, `wait-for.js ci --run {id}`,
`wait-for.js pid --pid {pid}`), called as the `agents` form above (foreground, no `timeout`,
`--max-seconds 150`; a `ci` call may run 20 s past it): 0 means read the result, 3 with
`"bound":"call"` means call again, and 3 with `"bound":"deadline"` means the bound is exhausted
(below); on exit 2 call it once more, which joins the failed call's window, and a second exit 2
ends the wait unresolved. Its bound is its 20-minute window and its output line is its log line;
the cap, interval and logging rules below are for any other condition (a deploy, a log line),
whose repeated `Bash` calls (or a `Monitor` watch over a polling script) check it on a fixed
interval, never a backgrounded watcher left to report back on its own. Cap the loop to a fixed
iteration count rather than leaving it open-ended; `release/execute.md`'s re-render poll already
uses 20-second intervals for up to 15 attempts (5 minutes) and is a reasonable default to copy
rather than re-derive. When the bound is exhausted without the condition resolving, that is a
**re-arm**, not a failure: run the same bounded loop again as an explicit new attempt and say so,
rather than silently extending the original wait or escalating to backgrounding instead.

Log every iteration: name what's being waited on, the iteration number against the bound, and
the current status, in one line — e.g. "Polling CI run {id}: attempt 4/15, status=in_progress".
Without it, bounded polling and a silent loop look the same from outside the transcript, and a
coordinating session has no signal before a false-alarm check-in (#2784).

## Read-only Reviewer Discipline

Applies only to dispatches whose job is to read and report: `/claude-tweaks:review` Step 3's
lens, debate, refutation, and gap-sweep agents. It never applies to an implementer, test, or QA
dispatch, whose job is to run things. Inline this line verbatim into every such prompt, outside
any byte-pinned Calibration/Output block:

`READ-ONLY REVIEW: never run the project's test suites, builds, dev servers, or e2e runners — read and report only, since mechanical verification belongs to /claude-tweaks:test (a throwaway probe under your SCRATCH: path is fine; sole suite exception: one targeted test case, run in the foreground, when lens 3f's Vacuity-evidence diagnostic needs execution evidence).`

Reading a test file is always fine; running the suite is not. A reviewer that starts the
project's suite or server races any server the same review started (`/visual-review`'s
ephemeral dev server), and it reports failures produced by the wrong harness rather than by the
diff. #3001 observed exactly this: a Fast-profile lens agent ran a full Playwright e2e suite in
the background on the framework's default ports.

## Discrimination checks in a scratch checkout

Applies to any dispatch that proves a test discriminates against reverted or edited code:
`/claude-tweaks:build`'s SDD task reviewers (`build/dispatch.md`, #2740) and `/claude-tweaks:review`'s
lens 3f Vacuity-evidence diagnostic. The dispatcher pastes these steps into the prompt — the agent
never reads this file — and substitutes `{plugin-root}`, `{worktree}`, `{reviewed-sha}` and
`{base-sha}` literally (a caller that pastes before the commit under review exists substitutes
the first two and leaves the rest to the per-dispatch composer); each agent builds `{id}` from its
own distinct token (lens and pair member, or task, reviewer role and round). Never mutate the
shared worktree in place: a sibling agent's in-flight edit there would be lost. For lens 3f these
steps are the READ-ONLY REVIEW line's Vacuity-evidence exception. One plain command per Bash call,
literal absolute paths; `{disc-path}` is outside your worktree, so write files there with one
`node -e` call, never Write/Edit:

1. **Location.** `node "{plugin-root}/bin/session-tmp-resolve.js" --value disc-{id}`
   (`_shared/session-tmp-root.md`); paste the printed `{disc-path}` literally — never under the run
   directory or inside the shared worktree. If it already exists, report `BLOCKED` naming it: never
   write into or delete a path you did not create.
2. **Create.** `git -C "{worktree}" worktree add --detach "{disc-path}" HEAD`, then
   `git -C "{disc-path}" rev-parse HEAD` must print `{reviewed-sha}`; otherwise tear down (step 6):
   the check has no evidence.
3. **Mutate only there**, once the unmutated checkout passes a step 4 run (red there means it lacks
   an input the test needs: report that; nothing counts):
   `git -C "{disc-path}" checkout {base-sha} -- {path}`, or rewrite the file under `{disc-path}`.
4. **Run the one targeted test there**, reaching dependencies through the language's search-path
   variable, never a link (`ln -s`, `mklink /J`): a link leaves a path into the shared tree for a
   mutation or teardown to reach through — for Node (CommonJS `require` only):
   `NODE_PATH="{worktree}/node_modules" node --test "{disc-path}/{test-file}"`. A green run counts
   as evidence only after a control has gone red in this same checkout (a rewrite under `{disc-path}`
   making the mutated file throw at load); a control that stays green means the run did not load the
   scratch copy (the code ran from the shared tree, or the test never loads the mutated file):
   no evidence, tear down.
5. **A run that fails on module or binary resolution** has no evidence: tear down and report that —
   never fall back to the shared tree.
6. **Tear down before the status word.** `git -C "{worktree}" worktree remove --force "{disc-path}"`;
   `git -C "{worktree}" worktree list` then shows no entry for `{disc-path}`. A failed teardown
   reports `DONE_WITH_CONCERNS` naming the leftover path.

**No-git fallback** — when the guard refuses step 2's create, or the dispatcher says to take it
outright: write each file the test loads at its repo-relative path under `{disc-path}` (Read for
unchanged files; for base content, the read-only `git -C "{worktree}" show {base-sha}:{path}`),
run it per step 4, and delete the copies before the status word: `rm -r "{disc-path}"`; a failed
delete reports `DONE_WITH_CONCERNS` naming it.

The create, checkout, test-run and teardown shapes passed the worktree guard from a
worktree-isolated dispatched agent (#4556, 2026-10-31); `_shared/scratch-worktree.md` §7 records them.

## Model Selection

Match the profile to the work. A **work profile** names the kind of work; this table — the single canonical resolution — says what runs it:

| Profile | Model | Effort | Constraints |
|---|---|---|---|
| Fast | haiku | — | No effort dial (Haiku ignores effort) |
| Standard | sonnet | high | — |
| Capable | opus | high | — |
| Frontier | fable | high | Singleton-only (one named exception, below); degrades to Capable |

This table is pinned to `bin/lib/model-profiles/profiles.js` by test — change them together. Models are family aliases, never versioned IDs. The effort scale is ordered `low < medium < high < xhigh < max`.

**Dispatching.** Name the profile in the prompt as `[Use: {Profile}]`, and resolve it mechanically: run `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-profile.js" {profile}` (profile lowercase; add `--run-dir "$PIPELINE_RUN_DIR"` inside a pipeline, `--unattended` in any headless context) and copy the returned `model` into the Agent tool's `model` parameter. When the returned `launchEffort` is not `null`, set the Agent tool's `effort` parameter to it on that launch; when it is `null`, set no effort — this sentence is the instruction the Agent tool's description asks for before `effort` is set. Exemptions, which set no `effort`: a `fork` launch (`subagent_type: "fork"`); an agent type whose definition carries `effort:` frontmatter the dispatcher can read (today `plugin/agents/qa-agent.md`; a launch effort overrides it, as the 2026-11-21 probe showed); a session whose Agent tool schema has no `effort` parameter. The executing agent substitutes the absolute plugin root for `${CLAUDE_PLUGIN_ROOT}` itself (`docs/skill-authoring.md`'s Plugin-root references section). The two flag families answer different questions: `--frontier-used N` / `--run-dir` express the Frontier singleton tally (how many Frontier dispatches this run has already spent), while `--unattended` expresses "no human is present" and unconditionally degrades a Frontier resolution — so a Frontier singleton call site must never hard-code `--unattended` unconditionally — write the interactive form (or, for a command that only ever runs headless, state the headless context beside it) and append the flag only when the invocation is genuinely headless, resolved from session state. Append the returned `effortLine` to the dispatch prompt. Its shape is `[Effort: {level} — apply {level}-level reasoning depth to this task.]`. When a dispatched agent's own failure is specifically a credit/usage-exhaustion error (not a reasoning failure, not a timeout), run `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-profile.js" record-failure {model}` — `{model}` is the family alias this dispatch resolved to (`haiku`/`sonnet`/`opus`/`fable`) — before any retry or re-dispatch this session. The same call covers a usage-limit warning hit inline on the main thread, where `{model}` is the session's own active model family alias. The resolver reads this session-scoped blacklist on every later resolution and steps down to the next viable tier rather than re-resolving the same failed model (#763); the blacklist lives under `os.tmpdir()`, keyed by `CLAUDE_CODE_SESSION_ID`, and is never consulted across sessions.

**Overrides.** The resolver merges *values* in precedence order: per-invocation override > project policy (`model-profiles` rows in `policy.yml`; factory layer: #6007) > the table. The run stance (`--stance`, else the policy's `model-stance`) is a run-level *posture*, not a value source: it applies after the merge, shifting the resolved effort one notch (`economy` down, `max-rigor` up, capped at the scale's ends), and `economy` resolves a still-Frontier result as Capable. Stance applies even to per-invocation choices, and Frontier's own gates (below) apply last regardless of how Frontier was selected. `model-ceiling` clamps any resolution whose per-invocation override named no field. The per-invocation override is the resolver's `cliOverride` API argument — deliberately not exposed as CLI flags; a dispatch site's per-invocation lever is normally which profile it names. Stances shift effort, never the model upward. `CLAUDE_CODE_SUBAGENT_MODEL` and the session's `/model`/`/effort` are harness-level and always win — the plugin defers to them **only when a dispatch omits the Agent tool's `model` parameter entirely**. An explicit per-invocation `model` value **does** override the session's own ambient model — "the plugin defers to them" describes a choice not to pass `model`, not a structural limit on passing it. This is what licenses `build/SKILL.md`'s whole-branch-review model-resolution step — see there for the one site that acts on it.

**Selection and upgrade.** Default to the cheapest profile that can do the job. Upgrade one profile when the agent comes back `BLOCKED` for reasoning reasons (not for context reasons). Capable→Frontier upgrades are valid only at the singleton slots enumerated in this section (the named fan-out exception is not an upgrade path).

**Frontier is singleton-only.** Profiles govern *dispatches*; inline steps ride the session model by design. Frontier is never valid in a parallel fan-out — one agent whose judgment is the bottleneck, at an enumerated slot only (sole exception: the named fan-out row, under its own limit and step-down rules in `_shared/frontier-exception.md`, not the preconditions below). Preconditions (all enforced by the resolver): interactive context, stance at `default` or above, and the per-run cap (`frontier-run-cap`, default 3, tallied in the run dir's `frontier-tally.log`; standalone skill invocations get 1 per invocation, enforced by the calling skill). Any miss degrades to Capable with the reason in the resolution's `source`. A harness usage-limit warning observed in-session, or a dispatched agent's own credit/usage-exhaustion failure, is recorded via `record-failure` (see Dispatching above) and degrades that specific model to the next viable tier for the remainder of the session — the *avoidance* is a real mechanism (#763); noticing the failure and recording it remains a best-effort agent step.

**The enumerated slots.** Two categories of deliberate, singleton-shaped dispatch site, plus the one named fan-out exception — for the two categories, degradation to Capable via the preconditions above is always the fallback, never a separate code path:

| Category | Slot | Shape |
|---|---|---|
| Verdict gate (#220) | `/review`'s gap-sweep (`step3-debate-and-refutation.md` Step 3.6) | Single agent, no reproduction pair — deliberately fresh-eyes. |
| Verdict gate (#220) | `/review`'s cross-lens debate agent (`step3-debate-and-refutation.md` Step 3.5, `multi-agent-coordination.md` Mode 2) | The one contract-enumerated exception to strict single-agent shape: a fixed 2-agent, 1-round pair per contradiction — bounded by the contradiction count, not a variable-N fan-out over a candidate set, which is what the no-fan-out rule actually guards against. |
| Verdict gate (#220) | `/specify`'s red-team synthesis/write-back (`specify/red-team.md`) | Single agent, dispatched only when interactive and the resolver returns `frontier`; otherwise runs main-thread exactly as today — never a Capable dispatch of this step. |
| Self-improvement (#221) | `/wrap-up`'s Phase 2 curation-engine row-judgment, when fewer than 3 rows are open (`wrap-up/curation-engine.md` section 4) | Single agent judging every open row in one pass. The existing 3+-row branch is a genuine parallel fan-out and stays Capable unconditionally. |
| Self-improvement (#221) | `/reflect`'s lens procedure, standalone invocations only (`reflect/SKILL.md` Step 2) | Single agent running every lens. Component-invoked runs (a `/review`- or `/wrap-up`-owned run dir, or an explicit `--source`) never dispatch this — main-thread only. |
| Self-improvement (#221) | `/feedback`'s session-evaluation judge (`feedback/session-evaluation.md`) | Single agent per invocation — the standalone-invocation cap (no `--run-dir` in the common case). The Step 6 scrub this slot previously named now resolves Capable (record #221's entry knowingly superseded). |
| Self-improvement (#221) | `/init`'s CLAUDE.md generation/patch synthesis (`init/claude-md-template.md`) | Single agent; `--unattended` in headless (scheduled Routine) contexts. |
| Named fan-out exception (#6351) | `/design`'s readers: `frontier --exception design-reader --session-dir {design folder}` | The one fan-out use of Frontier: up to 22 per design session; any step-down exits 3 and the skill stops and asks, never lowering the tier itself. Full rules: `_shared/frontier-exception.md`. |

**`/challenge` is excluded from the verdict-gate category.** Its `framing-check` mode is inline-only by that skill's own Component-Skill Contract — dispatching it as a Task agent is a named anti-pattern there. Profiles govern dispatches only; an inline step rides the session model by design and has no profile to carry, so `framing-check` is never a candidate for this enumeration regardless of how singleton-shaped its judgment is.

**Session-inherit protection.** No fresh-agent dispatch omits `model` — inheriting the session model is only ever an explicit, stated choice (`[Use: inherit — {reason}]`), never a silent default; this is what makes running a session on Fable or Opus safe. Fork dispatches are exempt (the Agent tool ignores a fork's `model` override structurally; fork usage is already restricted — see the incident-log rule on forks). Every agent definition under `agents/` must declare `model:` in its frontmatter.

## Template A — Review-style (returns findings)

Use when an agent audits code, designs, or specs and returns findings to be acted on.

```
OUTPUT FORMAT (required):
Return ONLY a markdown table, no preamble:

| Severity | Path:Line | Finding | Evidence |
|---|---|---|---|
| critical | src/auth.ts:42 | Missing token expiry check | uses `<` not `<=` |
| medium | src/api.ts:180 | Unhandled rejection | line 184: `await fetch(...)` no try/catch |

Severity scale: critical / high / medium / low / info
If no findings: return literal text "No findings."
Return at most 15 rows, highest severity first; if more were found, append a final row reading "+N more" with the count in place of N — never omit this row when findings exceed the cap.
Do not add narration, headers, or summaries before or after the table.
```

**Used by:** `/review` (review angles), `/visual-review` (per-page review agents), `/specify` (per-persona red-team findings), `/build` (Common Step 1.6 plan review — a variant adding Class, Resolution and Suggested resolution columns, `build/plan-review.md`).

## Failed-agent retrieval

A dispatched agent that dies mid-flight (session-limit interruption, tool crash) is a
different case from one that finished — do not treat both the same way when collecting
results.

**Check the task-notification's `<status>` first.** `completed` → read the result as
documented above. `failed` → the full envelope is not worth blocking on: retrieve only the
tail — either a non-blocking `TaskOutput` call read for its trailing `<error>` block, or
`tail -n 50` on the notification's own `<output-file>` path — never a blocking full-envelope
`TaskOutput {block:true}`. The trailing error is the only actionable content; the rest is
raw transcript internals (measured at ~6% of one run's total tool-result characters for zero
net information when read in full).

**The session-limit signature is a terminal, non-retryable-now failure class, distinct from a
transient 5xx.** An agent whose trailing `<error>` block reads `Agent terminated early due to an
API error: You've hit your session limit` will not succeed on an immediate retry the way a
transient 5xx/timeout might — the caller's account-level limit, not the agent's own work, caused
the termination. A dispatch site handling a reproduction-pair partner's death this way retries
once (to rule out a spurious one-off) and, on a second failure, degrades rather than retrying
again in a loop — see `review/step3-tier-variants.md`'s partner-died paragraph for the
degrade procedure this classification feeds.

**A subagent whose *parent* session was terminated leaves a 0-byte output file — not a readable
failure.** The case above assumes the dispatched agent itself died; when instead the *dispatching*
session is the one cut off (an API session limit hitting the coordinator mid-fan-out, not any one
subagent's own error), every in-flight subagent's own output file is empty. There is no trailing
`<error>` block to retrieve, and `tail -n 50` on the output file returns nothing — "read its
transcript tail" is not a recovery path here, because there is no transcript to read. The only
surviving record of such an agent's result is a relay a *coordinating* session may have captured
before the termination reached it. Treat an empty output file as **"no result — re-dispatch,"
never "no findings"**: observed live on a design-review fan-out (2026-09-04, plugin 6.114.1) — the
dispatching session hit a session limit while three critique agents were in flight, all three
output files were 0 bytes, and one agent's findings survived only via a coordinating session's
relay; re-dispatching the other two against identical input produced a different critique score on
the retry (30/40 → 25/40) — non-determinism an empty file makes indistinguishable from a genuine
re-run without that relay.

## How to integrate at a dispatch site

**Fan-out dispatch shape.** Emit all N `Agent`/`Task` calls of a fan-out as tool_use blocks in a single assistant message; a call per message is a serialized dispatch even when the prose says parallel — the harness only runs tool calls concurrently when they arrive as multiple `tool_use` blocks in one message. When a fan-out spans multiple independent units of work (e.g. several records, each needing its own persona set), batch by unit: one message per record's persona set, never one message per individual agent.

In a Form B blockquote:

```
> **Parallel execution:** Dispatch {scope} as parallel Task agents — each runs independently and returns findings in Template A format. Assemble results after all agents complete.
> **Contract:** Each agent follows the Subagent Contract — minimal input (scope + path + output template, no conversation), Template A, then one of {DONE / DONE_WITH_CONCERNS / NEEDS_CONTEXT / BLOCKED} as a labeled trailing line — `STATUS: {WORD}`, the reply's last non-empty line, after the output template (WRONG: "Based on my review, DONE" as the first line). Pick the cheapest work profile that fits ({Fast | Standard | Capable} — Frontier only at singleton slots or the one named exception, §Model Selection) and resolve it per §Model Selection. Inline the template literally; reject and re-prompt on format violations.
```

In the actual `Task()` call, the prompt body must contain the literal template — not a reference to it. Concrete example:

```
Task scope: Review src/auth.ts and src/api.ts for security issues.

Status line (required): after the output format below, on its own trailing line — the reply's last non-empty line — write exactly `STATUS: {WORD}`, where {WORD} is one of: DONE / DONE_WITH_CONCERNS / NEEDS_CONTEXT / BLOCKED. WRONG: putting the status word first, before the table.

OUTPUT FORMAT (required):
Return ONLY a markdown table, no preamble:

| Severity | Path:Line | Finding | Evidence |
|---|---|---|---|
| critical | src/auth.ts:42 | Missing token expiry check | uses `<` not `<=` |

Severity scale: critical / high / medium / low / info
If no findings: return literal text "No findings."
Return at most 15 rows, highest severity first; if more were found, append a final row reading "+N more" with the count in place of N — never omit this row when findings exceed the cap.
Do not add narration, headers, or summaries before or after the table.

[Use: Standard]
```

The blockquote above is the dispatch-site directive; the fenced block is what each `Task()` call's prompt actually contains.
