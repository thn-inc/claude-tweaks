---
name: transcript-payload-verification
description: Use when implementing against a tool, hook, or API payload whose shape is only known from a type declaration, SDK doc, or third-party spec — never an observed live payload — and getting it wrong would be expensive to discover later. Verifies the real shape by reading this session's own locally-stored transcript. Keywords - payload verification, hook contract, SDK types, live capture, ground truth, transcript.
---

# Transcript Payload Verification — Ground Truth Over Documented Contracts

A documented type declaration or SDK contract describes what a payload is *supposed* to look
like. The live boundary — a hook, a tool call, an API response — can differ from that
documentation without warning. This skill is the fix: before writing code that parses or
branches on a payload shape, check what the payload actually looked like the last time it
crossed that boundary in this very session.

**Lifecycle:** utility, no fixed position. Reach for it whenever a plan or task depends on the
exact shape of a tool/hook/API payload and the only evidence available is a type declaration or
documentation, not an observed instance.

## Why this matters

A type declaration is a claim about the documented contract, not a guarantee about what a
specific integration point actually sends. This project shipped an example of the gap: an
`AskUserQuestion` `PostToolUse` hook handler was implemented against the `@anthropic-ai/claude-agent-sdk`'s
documented `AskUserQuestionOutput` shape (`{questions, answers}`) — a reasonable, well-cited
assumption. The real `tool_response` at that hook boundary is always a plain string. Every
parsed `answer` field would have logged `null` forever in production. The mismatch was only
caught by reading a real captured transcript during a final review, by chance, rather than as a
standard step in implementing the handler.

## Procedure

1. **Locate the current session's transcript file.** Session transcripts are stored locally at
   `~/.claude/projects/<project-slug>/<session-id>.jsonl` (one line per turn/event, JSON-encoded).
   The project-slug is derived from the working directory path; the session-id is this session's
   own UUID.
   **Find it by filename, not by re-deriving the slug.** The slug tracks the session's *current*
   cwd, so an `EnterWorktree`/`ExitWorktree` mid-session moves the transcript into a different
   slug directory while its name stays `<session-id>.jsonl`. Search the whole store for that name
   — the same primary resolution `plugin/skills/_shared/transcript-judge.md` uses (#2696):
   ```bash
   find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -mindepth 2 -maxdepth 2 -name "${CLAUDE_CODE_SESSION_ID}.jsonl"
   ```
   A worktree-isolated session's guard refuses that line as written (a runtime-computed variable
   inside `find`); substitute the literal store path and the id from `printenv CLAUDE_CODE_SESSION_ID`.
   **Resolve the config root; do not assume `~/.claude`.** When `$CLAUDE_CONFIG_DIR` is set the
   store is `$CLAUDE_CONFIG_DIR/projects/`. On this machine that is
   `~/.claude-accounts/{account}/projects/`, which `~/.claude/projects/` happens to resolve to
   (same inode) — but the sibling `plugins/` directory does *not* coincide, and reading the
   `~/.claude` spelling of it is what made a probe in #418 report a registered marketplace as
   absent. Never generalize one child's coincidence to the rest of the tree.
2. **Grep for the target tool's `tool_use`/`tool_result` pairs.** Each `tool_use` block names the
   tool and its input; the matching `tool_result` (or a later `tool_use` referencing the same
   `tool_use_id`) carries what actually came back. Read several real examples, not just one — a
   single sample can't distinguish "always this shape" from "this shape, this one time."
3. **Treat the transcript's real payloads as the reference shape** — not the type declaration —
   when writing the parsing/handling code. If the two disagree, the transcript wins for what to
   implement against; the type declaration is worth noting as the documented-but-inaccurate
   contract, so a future reader isn't tempted to "fix" the code back toward it.
4. **Still write defensively.** Verifying against one session's transcript only confirms the
   current harness/SDK version's behavior — it doesn't guarantee future stability. Parse
   defensively (never throw on an unexpected shape) regardless of what the transcript showed; see
   `plugin/bin/lib/hooks/post-tool-use.js`'s `extractToolResponseText` for the pattern this project
   already uses for exactly this reason.

## A hook's *input* payload is not in the transcript at all

The procedure above reaches a tool's `tool_use`/`tool_result` pair — which is where a
`PostToolUse` handler's `tool_response` lives, the shape the Origin case below turned on. It does
**not** reach the **hook input envelope**: the object the harness hands the hook process on stdin
(`hook_event_name`, `agent_type`, `agent_id`, `permission_mode`, `agent_transcript_path`). Those
fields are never written to a session transcript — check it live rather than trusting a count
here: `grep -l hook_event_name "$CLAUDE_CONFIG_DIR"/projects/*/*.jsonl` finds nothing on this
machine's store, while the same grep for `tool_use` matches most files in it. Nothing under
`plugin/bin/lib/hooks/` persists the raw `ctx.input` either, so a run directory's `events.jsonl`
is not a substitute — it carries typed events, never the payload that produced them.

So for a hook-input field, "no relevant transcript exists — proceed defensively" (see *When not to
use*) is the wrong exit: there is never going to be one, and the field is capturable in minutes.
The route this repo has already proven is a **throwaway hook** — point `claude -p` at a scratch
settings file registering the event you care about, have it append its stdin to a capture file,
run each scenario you need to distinguish, then read the raw lines:

```bash
mkdir -p /tmp/cap && cat > /tmp/cap/hook-settings.json <<'JSON'
{"hooks":{"SubagentStop":[{"hooks":[{"type":"command","command":"cat >> /tmp/cap/capture.jsonl"}]}]}}
JSON
cd /tmp/cap && claude -p --settings /tmp/cap/hook-settings.json "<scenario prompt>"
```

Record #371 ran exactly this against `PostToolUse`/`Skill` and pinned five separate answers off
it, including two the reference docs did not state:
`.claude-tweaks/pipelines/archive/2026-08-13T201329-spec-371-372-373/spec-371/work/task0-findings.md`
holds the verbatim payload lines, and `plugin/bin/lib/hooks/skill-invocation.js`'s header comment
carries the distilled `(a)`-`(e)` results. Run one scenario per branch your code will take. Every
`agent_type` captured in this repo since is bare, with no namespace: `"general-purpose"`
(`docs/reference/pretooluse-agent-tool-probe.md`, `docs/reference/blocking-wait-probe.md`) and
`"workflow-subagent"` (`docs/reference/workflow-tool-probe.md`). So the namespaced
`plugin:agent-name` form that `plugin/bin/lib/hooks/subagent-stop.js`'s `isExemptAgentType`
branches on (#1596) rests on the hooks reference doc alone, with no captured instance behind it.

**A second branch on the same footing (#2036).** That same file now also no-ops a `SubagentStop`
whose `agent_transcript_path` equals the same event's own `transcript_path`. The shape was
inferred from the *symptom* — `events.jsonl` `contract-violation` entries whose `firstLine` was
plainly the dispatcher's own async-wait narration — and pinned by hand-built fixtures in
`tests/hooks-log-modules.test.js`, never read off a captured hook-input envelope. Two branches in
one file now rest on inference, and the throwaway-hook recipe above settles both in a single
capture session: run it the next time `subagent-stop.js` is opened, with one scenario per branch
(a real dispatched subagent, and a dispatcher ending its turn on an async wait). The first is now
captured: `docs/reference/blocking-wait-probe.md`'s observed `SubagentStop` envelope carries an
`agent_transcript_path` distinct from `transcript_path`. The async-wait case is still uncaptured.

**A harness-authored text field captures one wording on one tool (#2783).**
`plugin/bin/lib/hooks/post-tool-use-failure.js` rests on the same recipe. A headless `claude -p -w`
probe with scratch hooks showed that Claude Code's own worktree-isolation refusal of a Bash call
fires `PreToolUse` before and `PostToolUseFailure` after, with `error` holding the full refusal
text; the module's header comment records the result and its measurement date. When the captured
value is prose rather than a structured field, two limits follow. The match pattern
(`HARNESS_ISOLATION_REFUSAL_RE`) fits only the wordings someone captured, so a harness rewording,
or a sibling template nobody probed, goes unlogged until the constant is updated. #2783 captured
the session template alone; #3819 found two siblings on 2.1.302 (the `This agent` noun in a
dispatched agent's worktree, and the worktree-gone `Refusing to run there` ending) and widened the
pattern from `harness-refusal.js`'s fragments, while a third 2.1.302 template ("The
working-directory isolation context for this agent was lost…") carries neither noun and is still
unmatched. So before trusting a prose matcher, search the installed binary for the refusal's
shared tail (`Refusing to run`) to list every sibling template, not only the one captured. A
rewording surfaces as upstream drift on the `claude-code` manifest entry (assertions anchored in
`plugin/bin/lib/hooks/harness-refusal.js`) when the upstream-drift sweep runs. And the wording
differs by tool: the Write/Edit refusal reads "Edit the
worktree copy…", not "Refusing to run it" — and it does **not** fire `PostToolUseFailure` at all.
A throwaway-hook probe during #3301 (2026-10-21) showed a `Write` refused with that wording
produced zero captured events, reproduced twice, while the identical setup correctly captured a
`Bash` refusal's event in the same run — see `plugin/skills/reflect/full-mode.md`'s Friction Lens
section for the full measurement. Capture one scenario per tool the pattern is meant to match, and
keep the measurement date beside the pattern.

**A plugin hook's matcher is probed through a scratch plugin, not `--settings` (#4589).** When the
question is whether a `plugin/hooks/hooks.json` entry fires (which tool name it sees, whether its
deny takes effect), load a scratch plugin (`.claude-plugin/plugin.json`, plus `hooks/hooks.json`
running a stdin logger through `${CLAUDE_PLUGIN_ROOT}`) with `claude -p --plugin-dir <scratch>
--output-format stream-json --verbose --include-hook-events`. The entry is then a plugin hook like
the shipped one, and the stream carries each hook's own stdout and exit code beside the tool result.
`docs/reference/pretooluse-agent-tool-probe.md` is the instance: one scenario per branch the gate
takes (a main-thread call, a denied call, a nested call, a prompt passed from a file), with an
`Agent` and a `Task` matcher both registered so the capture shows which name fires (only `Agent`, on
2.1.322). Two of its checks carry over. Prove a deny by its effect, not by the hook's output: the
denied stream held zero `"parent_tool_use_id":"toolu_…"` lines, so no subagent started. And a probe
spawned from inside a Claude Code session removes that session's variables (`CLAUDECODE`,
`CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID` and the rest the probe doc lists) from the child's
environment, so it runs as a fresh top-level session rather than a child that could inherit the
parent's session id. `docs/reference/pretooluse-updatedinput-worktree-guard.md` (#4028) took the same
`--plugin-dir` route against the real `plugin/` directory.

**One exception: a typed event that copies a payload field verbatim.** `session-end.js` writes the
payload's `reason` into every `session-end` event, so the run directories already hold a real
sample of that one field. Tally it from the main checkout before branching on it:
`grep -rh '"type":"session-end"' .claude-tweaks/pipelines --include=events.jsonl | grep -oE '"reason":"[a-z_]+"' | sort | uniq -c`.
#4960's `/clear` carve-out in `session-end.js` branches on `reason === 'clear'`; the tally confirms
that value occurs, and also shows a `resume` value the carve-out does not name. The sample covers
only sessions that owned a run and only the fields an event copies; for any other input field the
throwaway hook above is still the route.

## A fixture is a claim, not ground truth

The same gap one level over: a fixture's literal values are an assertion about the real shape,
made by whoever wrote the fixture — usually the same person writing the code under test, at the
same moment, from the same mental model. When that assertion is wrong, the fixture does not fail;
it agrees with the bug, and the suite certifies the exact regression class it was written to catch.

Record #900 hit this three times inside one record's own fresh code:

- Every archive-path fixture in `tests/bin-lib/wrap-up/engine-verify.test.js` used a timestamp-free
  run id (`test-archived-parent-900`), while every real archived run's basename is
  ISO-timestamped. A fix-round change that stripped the timestamp prefix broke
  `resolveArchivedRunDir` for *every* real run and passed the whole suite. Caught by a
  whole-branch re-review reading the production path, not by a test.
- A worktree match-key fixture had been "fixed" to match the buggy code rather than the real path
  shape, so the defect and its test agreed.
- Acceptance-labeling fixtures never modeled a resolvable parent or a pr-first PR, though every
  real run of this pipeline has both.

So: before trusting a fixture as the reference shape, ask whether its literal values **occur in
production** — is a run id always ISO-timestamped, is a worktree always nested under a resolvable
parent, does a record always have a parent? Where the answer is "unknown", the fixture is suspect
until a real instance is found: a live run directory under `.claude-tweaks/pipelines/`, a real
issue via `gh issue view`, or this session's own transcript per the procedure above. A fixture
built to satisfy the code is worth less than one sampled from the world.

**The sharpest form: a fixture standing in for the producer the bug lives in.** A hand-built
stand-in for one component's output is a claim about how that *producer* behaves — so when the
defect is in the producer, the test cannot see it: it passes identically before and after the
fix. Record #1410's `resolveRun` fix (`plugin/bin/lib/hooks/context.js`) is the instance. The
contaminated `events.jsonl` entry came from `resolveRun` guessing a concurrent sibling
worktree's run dir, and the obvious test for it — hand-build a `ctx.ownedRun` and feed it to
`post-tool-use.js`'s `logAskUserQuestion` — would have exercised only the consumer and stayed
green through the entire bug. The shipped test in
`tests/hooks-post-tool-use-ask-user-question.test.js` instead calls the real `resolveRun`
against real `gitRepo()`/`linkedWorktreeOf()` worktrees and pipes its actual return value into
the consumer, reproducing the full path the bad entry travelled. So before hand-building any
input, ask which component produced it in the incident being pinned — if that component is the
suspect, the fixture must be its real output, not your model of it.

**The mirror case: a correct producer, and a consumer fixture typed from the consumer's guess.**
When the consumer reads a field the producer never writes, the consumer's own fixtures come from
the same wrong guess, so they agree with the bug. Record #3389 is the instance:
`plugin/bin/lib/console/resolve.js`'s `engineItems` built console item ids from `f.target`, while
the curation payload names that field `targetPath` (`plugin/skills/wrap-up/curation-engine.md`'s
payload field table, and every finding fixture in `tests/bin-lib/wrap-up/engine-render.test.js`).
Both engine-state fixtures in `tests/bin-lib/console/resolve.test.js` hand-built `target`, so the
suite stayed green while the console printed `skills:undefined`. Before hand-building a fixture for
a shape another in-repo module writes, grep each field name the consumer reads against the
producer's contract and the producer's own tests (`grep -rn 'targetPath'
plugin/skills/wrap-up/curation-engine.md tests/bin-lib/wrap-up/`). A field name that only the
consumer's side uses is the drift.

## A plausible mechanism is a claim, not a cause

The same gap one level further over: a root-cause explanation for an external system's
behavior, written into contract prose because a documented mechanism *could* produce it. Before
the cause goes into a contract, derive the fingerprint that mechanism would leave in the stored
payloads and check the payloads for it.

Record #3131 is the instance. Its plan stated as fact that escaped MCP marker comments
(`&lt;!-- … --&gt;`) were "composed from sanitized reads", since an MCP read that HTML-escapes
bodies would explain them. A sanitizer would also have escaped the quotes and every other `<`
in the body. The stored bodies held exactly one `&lt;` and one `&gt;`, both in the marker, with
raw quotes elsewhere. #1350's escaped mirror also carried a fresh `claimPayload` runId that no
earlier read could have supplied. The whole-branch review refuted the claim (`8ffe6465f`), and
`plugin/skills/_shared/github-write-transport.md`'s "Marker comments on the MCP path" now records
the cause as not yet identified. So for each candidate cause, write down one thing it predicts
that the alternatives do not, check it against real stored instances (`gh api`, an
`issue_read` body), and ship "cause not yet identified" when nothing discriminates.

## One transcript kind does not speak for another

A shape observed in the main session transcript is a claim about a subagent transcript, not a
fact. `readUsage` (`plugin/bin/lib/timing/transcript.js`, #1929) kept the first line per
`message.id`, on a main-transcript observation that every content block of a turn repeats the
same usage, and #3375 pointed it at subagent transcripts. Those
(`{sessionId}/subagents/agent-{id}.jsonl`) open each turn with a streaming snapshot (`stop_reason`
null, a small `output_tokens`) and close it with the settled count, so first-line dedupe
undercounted subagent output 8-9x and the cost baseline had to be re-run (`a662004f9`). `6de93fc03` takes the max per `message.id` instead. That rule has one implementation, `mergeUsage`
in `plugin/bin/lib/timing/transcript.js` (#5967): `readUsage`, `context-gauge.js`, the cost report
and review replay all fold through it, so a new reader calls it rather than re-deriving the max. When code reads more than one
producer's transcripts, run step 2 against a real sample of each kind (the main transcript, a
subagent transcript, and any path a caller passes with `--transcript`), and keep the observation
date beside the rule, the way `transcript.js`'s header does for the subagent layout.

**Not every assistant line is a model call (#5914).** Claude Code records an API error, such as
a usage or rate limit, as an `assistant` line with `message.model: "<synthetic>"`,
`isApiErrorMessage: true` and every usage field at zero (observed on 2.1.302 with
`error: "rate_limit"`). Zero usage leaves token sums unchanged, so a reader that only adds tokens
never notices the line. A reader that compares each call with the previous one does: with
`<synthetic>` lines kept in the previous-call chain as a model of their own, the pipeline-economy
baseline's main-session model-switch cut came to 170 requests and $621.72, against 17 requests and
$50.92 with them left out. `tools/pipeline-cost-report/spend.js` (`SYNTHETIC_MODEL`) keeps such a
line in its request list at zero cost, never lets it act as the previous call for the model-switch
or idle-gap check, and never lets it use up a pending compaction marker;
`tests/pipeline-cost-report/spend.test.js` pins each case. `transcriptModelOf` in
`plugin/bin/lib/timing/transcript.js` skips the same line when naming a transcript's model. Before
chaining on "the previous call", or counting calls, grep a real store for `"model":"<synthetic>"`
and decide which tallies such a line belongs in.

**A rule over every assistant line meets the same lines (#5990).** `transcriptEffort` in
`tools/review-replay/score.js` reads a judge's effort from each assistant line's top-level `effort`
field and returns `unrecorded` when any line lacks it. A `<synthetic>` error line carries
`perTurnEffort` but never `effort`, so one rate-limit line would have scored a judge that ran at the
right effort as `effort-mismatch`. The spec had asserted that every assistant line carries `effort`
from a probe of one transcript, and only the whole-branch review caught the gap (PR #6014). So a
rule of the form "every turn has X" or "no turn differs" is a third case for the grep above,
beside chaining and counting: probe the shape on a transcript that holds a `<synthetic>` line, and
decide whether the rule ranges over it.

**A per-line field read beside the per-message merge (#6500).** `readUsage` puts a message's
largest usage values on the first row of its `message.id` and zeroes the later lines, so any other
field a caller reads off the row that carries the tokens comes from that first line alone.
`readUsage`'s `keepCwd` option gives each row its own line's `cwd`, and the engine baseline's split
(`attribute` in `plugin/bin/lib/engine/baseline.js`) hands a row's tokens to the run whose worktree
holds that `cwd`. That is right only while every line of one `message.id` shares one `cwd`. Two
real drain sessions bore it out (75 main and subagent transcripts, 5,485 lines, 2026-12-03: every
assistant line carried a string `cwd`, and no id spanned two), and the date sits beside the option
in `transcript.js`'s `readUsage` comment. Before a reader attributes or groups a message's tokens
by any other per-line field, check two things on a real sample of each transcript kind it reads:
the field is present on every line, and it never changes within one `message.id`.

**Not every Bash line is a shell call with its own timing (#6865).** In a REPL-mode (Code Mode)
session the model runs shell commands from inside REPL scripts, and Claude Code logs each one as a
`Bash` `tool_use` on a line marked `isVirtual: true`, with its `tool_result` on a virtual line
carrying the same `timestamp`. One 2.1.339 REPL-mode main transcript (probed 2026-12-09) held 662
virtual Bash calls, every result stamped at its call's time, and no non-virtual Bash call. A reader
that times a Bash call from `tool_use` to `tool_result` reads each one as zero seconds, and a reader
that counts calls counts REPL work as Bash work. `tools/lane-readout.js`'s `readTranscripts` skips
`isVirtual` lines and names REPL-mode sessions as outside its coverage. That session's 40 subagent
transcripts all carried the parent's `sessionId`, so grouping by `sessionId` folds a subagent's
calls into its parent's session. Before timing or counting Bash calls, grep a real store for
`"isVirtual":true` and decide whether each tally skips those lines or keeps them.

## One Claude Code version does not speak for another

The same event can reach a transcript through a different carrier on a different release, so a
fixture sampled from one session covers one carrier. Record #3015's SubagentStop pending-dispatch
count (`plugin/bin/lib/hooks/subagent-stop.js`'s `countPendingDispatches`) was first built on the
one carrier its fixtures showed: a completion as a user entry with `origin.kind:
'task-notification'` (observed on 2.1.258). Real subagent transcripts also carry the same
`<task-notification>` body in an `attachment` entry of type `queued_command` (2.1.283 and later,
often alongside the first shape in one file), a 2.1.302 `api-request-blob` entry echoes the
request and repeats notifications, and a worker fork's transcript opens with its parent's whole
history up to a `<fork-boilerplate>` user entry. The whole-branch review's scan of 6,174 local
subagent transcripts found 829 launches completed only through the attachment shape, so the first
version read finished children as pending for 60 minutes and would have skipped 28 of 31
non-compliant final replies (`.claude-tweaks/pipelines/2026-10-19T093934-record-3015/sdd-final-review.md`).

So before writing a parser for an event that has a carrier: `grep -l` the event's marker (here
`<task-notification>`) across `{store}/projects/*/*/subagents/*.jsonl`, group the matches by the
`version` field on each line, and read one line per distinct version and per distinct `type`.
Build fixtures from those verbatim lines (long values truncated with `…`) and name the source file
and line beside each. Fail closed on a carrier you did not recognize: `subagent-stop.js`'s gate
count (`countPendingDispatches`) returns an indeterminate result when `<task-notification>` or
`<fork-boilerplate>` shows up in any other entry shape, and its tests pin both the recognized
carriers and that fallback. A test that asserts only the fail-closed outcome (`block`) passes whether
the carrier is recognized or not, so also assert the parsed value (a count of `0`, not `null`). Keep
the versions you observed beside the rule, as `subagent-stop.js`'s header comment does.

**Pick each reader's indeterminate rule by what its wrong answer costs.** One scan can feed two
readers whose failures cost different things. Record #5706 is the instance: `scanPendingDispatches`
returns `{ gate, marker }` from one pass. The gate count decides whether a reply is blocked, so it
still returns `null` on any unrecognized carrier. The stop-marker count only decides when
`wait-for.js agents` returns, and a `null` there is a wait that never sees a finished child. So the
marker skips a `<task-notification>` found in the agent's first user message (its own prompt), a
`toolUseResult` line or an assistant line, and keeps counting; any other shape still nulls both
counts. Before loosening one reader, show that no shape it skips can ever be a completion, so its
count never falls below the true pending count, and leave the stricter reader alone unless
something measured says it is wrong. Measure the skipped shapes on real transcripts first (#5706
tallied 31,980 final stops across 2.1.283 to 2.1.325) and record that range beside the rule.

A new carrier must reach every reader of the event, not only the one that surfaced it. #3015
taught `countPendingDispatches` the `queued_command` shape while `isAsyncWaitSignal` (#2041), which
asks whether the reply reacts to the same completion, still recognized only the older ones, so a
reply right after the last completion was graded as final (#3589). Before adding a carrier, `grep`
for each function that reads the event's marker and route them through one shared predicate
(`completionCarrierBody`); a second copy drifts the way the first did.

**Nor does one launch mode speak for another on the same version.** Record #3722 measured nested-dispatch
re-wake behavior: interactive 2.1.302 holds a dispatched agent open and re-wakes it when a nested child or
`Monitor` watch it started reports, headless (`claude -p`) 2.1.302 and later runs a nested `Agent` call
synchronously, and headless 2.1.299 and older never re-wakes it for a nested child. The contract had stated
"never re-woken" as universal, and every restatement had to be qualified once the interactive cell
contradicted it (`tests/foreground-execution-instruction.test.js` now pins five claim sites). A `claude -p`
probe, the throwaway-hook recipe above included, measures headless only. When
contract prose states harness behavior, measure each launch mode and version it will run under, record each
cell's result beside the claim with its version (`plugin/skills/_shared/subagent-dispatch-core.md`'s
"Measured on Claude Code (#3722)" sentence), and word the rule itself as only what holds in every cell — there,
"cannot count on being re-woken".

**A minimum-version claim is probed on the versions either side of it, not read off the changelog
(#6700).** When a change depends on a Claude Code feature that arrived in a given release, find the
introducing entry in the upstream `CHANGELOG.md` (newest-first, so the earliest matching line is the
introduction), then run the same scratch-plugin probe on that version and the one before it with
`npx -y @anthropic-ai/claude-code@<version> -p … --plugin-dir <scratch> --output-format stream-json
--verbose --include-hook-events`. The changelog said when exec-form `args` arrived (2.1.139) but not
what 2.1.138 does with it; only the probe showed it ignores `args`, runs bare `node`, and fails as a
non-blocking hook error. Three things the older CLI needs: pass `--model sonnet` (2.1.138 refused the
session's default model and ended before any tool call), write the probe's own hooks in a form that
version runs (shell form, since it ignores `args`), and strip the parent session's variables, which
includes `AI_AGENT`. To tell code which version it runs under, a hook process gets
`AI_AGENT=claude-code_<major>-<minor>-<patch>_harness` (measured on 2.1.138 and 2.1.325; 2.1.138
overwrites an inherited value); a Bash tool call sees the same prefix with an `_agent` suffix, so parse
only the prefix and treat a missing or unparseable value as unknown (`session-start.js`'s
`claudeCodeBelowExecForm`). `docs/reference/exec-form-hooks-probe.md` sections (b) and (d) hold the
runs.

## Writing a probe up as a `docs/reference` document

Three probe write-ups share one shape: `docs/reference/pretooluse-updatedinput-worktree-guard.md`
(#4028), `docs/reference/pretooluse-agent-tool-probe.md` (#4589) and
`docs/reference/workflow-tool-probe.md` (#5596). The last is the fullest; copy its parts.

- **A scope block first.** The CLI version from `claude --version` and from each child's `init`
  event, the date, the platform, the config root, the permission mode each `init` event reported
  (#5596's `dontAsk` came from user settings, not a flag), every launch mode measured, and each
  probe not run with the reason it could not be.
- **Throwaway tooling in scratch, evidence in the run directory.** The probe plugin and launcher
  live in the session's scratchpad and are never committed. Copy the raw captures into the run
  directory's `evidence/` before the worktree or scratch is torn down, and quote the lines each row
  rests on in an "Observed output" section, which is the permanent copy. Give the full command
  line, the removed environment variables, the working directory and every prompt, so a probe
  re-runs from the document alone.
- **One Results row per probe**, naming its launch mode, the captures and run count it rests on,
  the CLI version, the date, a Result from a closed vocabulary, the observed value, and what it
  means for each record that reads it. Descriptive text stays out of the Result cell: #5596's
  reviews sent seven cells back for it.
- **An interactive measurement is the building session's own transcript.** A `claude -p` child
  cannot measure an interactive session. Quote the building session's transcript rows by file and
  line, and label every row resting on them as one interactive run.
- **A "Depended on by" list** names each record and the rows it reads, with a re-run rule keyed to
  the CLI version (#5596 re-runs a read row when the installed minor version differs).
- **A result that contradicts a dependent record's text** is posted as a comment on that record,
  quoting the row, and the PR lists the comments posted (#5596's AC7).

## When to use

- Implementing a hook handler, integration, or any code that parses a tool's input/output payload
- The only available shape description is a type declaration, SDK doc, or third-party spec — not
  an observed live payload
- Getting the shape wrong would fail silently (a parsed field quietly resolving to `null`/`undefined`
  forever) rather than loudly (a thrown error caught in testing)

## When not to use

- The payload's shape is already directly testable against the real thing (an API you can call, a
  live instance you can read) — call it instead of hunting through a transcript. A fixture checked
  into the repo does **not** qualify; see "A fixture is a claim, not ground truth" below
- No relevant transcript exists yet (the tool/hook has never fired in any session available to
  you) — there is nothing to verify against; note the gap and proceed defensively, or trigger the
  tool once deliberately to generate a sample first

## Origin

Surfaced during #452 (Add a Friction reflect lens fed by hook-denial and AskUserQuestion events) —
see that record's final review and `docs/reference/agent-sdk-payload-notes.md`'s
"AskUserQuestion input/output shapes" section's Correction for the concrete incident this skill
generalizes from.
