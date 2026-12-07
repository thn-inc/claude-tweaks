Source: docs/skill-authoring.md sha256 66ea97c44826d29c9513964e652ba1c1af6074710e2ddc179e172e8f0395771b

# Skill text: rules for a worker changing plugin/skills/**

A short version written for workers. The long document is the source; follow these rules when you edit any file under `plugin/skills/`.

## SKILL.md structure and frontmatter

- Keep this order in a SKILL.md: frontmatter; H1 title with a one-line description; a `Lifecycle:` line (or a diagram); `## When to Use`; input resolution (how `$ARGUMENTS` is parsed); numbered `## Step N` workflow; `## Next Actions`; `## Component-Skill Contract` if any; `## Anti-Patterns` table (`| Pattern | Why It Fails |`) last.
- Write `name:` as the bare skill name (`wrap-up`), never `claude-tweaks:wrap-up`.
- Write `description:` as a trigger sentence ("Use when …", "Use to …", "Use for …") plus optional keywords, under 1,536 characters; never drop a Keywords token unless another kept token covers it.
- Do not restate a skill-graph edge in a description unless it is the trigger condition or the only disambiguation from a same-named skill.
- Omit `allowed-tools:` unless you are restricting the skill; never declare a narrower set than the skill uses.
- Quote the `argument-hint:` value, derive it from `## Input`, and list every flag `## Input` documents except one marked `(producer-only)` or `(deprecated alias)`.
- When you add a flag or mode, update every mode-conditional block in the host file (skip lines, section gates, `## Next Actions`) and every row of the long document's Argument-hint mirror surfaces table: `argument-hint`, the `## Input` restatement line, a `usage:` line, a `## Syntax` block, and `plugin/skills/help/reference-card.md`'s `Takes` cell, byte-for-byte.
- When an argument's arity changes (one ref becomes a list), grep `plugin/skills/`, `docs/` and `README.md` for the old cardinality words and fix every hit.
- A routing token that replaces a skill's phases must state, for every flag in the host's `argument-hint`, whether it is rejected, re-implemented or ignored.
- Do not add a Relationship to Other Skills table.

## Skill references and relationships

- In instruction text (a `## Step N` body, a `## Next Actions` block) write every skill reference fully qualified, `/claude-tweaks:{skill}`; a bare `/{skill}` fails at invocation. Bare short forms belong only in descriptive prose.
- State each relationship between skills once, in `docs/skill-graph.md`; add or update the edge there when you add or change a skill, and do not restate it inside a SKILL.md.

## Size: the Read-limit rail

- Every shipped skill `.md` and every composed bundle must fit one Read call: `RAIL_BYTES`/`RAIL_LINES` in `plugin/bin/lib/skill-audit/budgets.js`. Check `wc -c` against `RAIL_BYTES` before adding to a file near it.
- Never add a per-file byte pin anywhere but `budgets.js`.
- For a raw file near the rail, cut bytes or move a section some runs never read into a cited sub-file; never split into a "read X now" file every run follows.
- For a composed bundle near the rail, fence condition-specific passages with `when:` markers instead of splitting the file.
- When cutting bytes, keep every negative rule and scope limit ("never", "only when", "not for") verbatim or tighter.

## Operative text

- In a Step body, gate table, Next Actions block or Anti-Patterns row, state the rule and cite its `[IL-nn]` tag or record number, with at most one sentence of rationale; put incident narrative in `docs/incident-log.md`, never in skill text.

## Conditional blocks

- Fence with `<!-- when: {key}={value} -->` and `<!-- /when -->`, each on its own line, one `key=value` per marker, opened and closed in the same file, nesting depth at most 1.
- Use only the keys `integration-model`, `mode`, `attendance`, `transport`, `worktree-policy`, `work-backend` with their listed values; do not fence on `mode=confirm` (it never resolves at runtime).
- Never put the only copy of a heading, Step label or cited anchor inside a fence.
- Write a compose call on one line with install-safe sources (`"${CLAUDE_PLUGIN_ROOT}/skills/…"`), check its exit code before reading the bundle, and carry verbatim: *if the compose command is unavailable or exits non-zero, read the named source files directly.*
- A new phase or bundle is a row in `plugin/bin/lib/compose-context/phases.js`, never sources appended to a `--phase` call line.

## Interaction patterns

- Single decision: one `AskUserQuestion` call, 2-4 options, the recommended one labelled `(Recommended)`; each option's description states its consequence in one clause.
- Never justify a Recommended option by cost, effort or churn; justify it on correctness or quality, or do not mark it.
- Multi-item decision: a markdown batch table with recommendations pre-filled, then one `AskUserQuestion` for apply-all or override.
- Never make more than one `AskUserQuestion` call in one response.
- Before each row's write in a confirmed batch, re-read the row's live state and drop the row (logged) when it differs from the premise; treat a failed re-read as a mismatch.
- End a skill with a top-level `## Next Actions` block in plain markdown: one paste-ready fully qualified command per line with parameters filled in, an em-dash annotation, the recommended line first, bold and suffixed `(recommended)`. Place it after the last step and before Component-Skill Contract and Anti-Patterns.
- Never mark a state-changing command `(recommended)` on a premise you did not verify; a non-command line carries the literal marker `not a slash command`.
- A skill other skills invoke carries a `## Component-Skill Contract` paragraph immediately before `## Anti-Patterns`: when `$PIPELINE_RUN_DIR` is set, omit `## Next Actions`.
- After a bare render a caller parses ("Output ONLY", `## Output to caller`), add on its own line: **Return to caller:** this output is consumed by the calling skill — control returns to the caller, whose next step runs in this same turn; never end the turn on this render.
- When autonomous actions beyond the request were taken, add a `### Actions Performed` table (`| Action | Detail | Ref |`) before Next Actions.

## Interaction-style directive

- Do not add a `> **Interaction style:**` line to any SKILL.md; the SessionStart hook injects it, and tests fail a skill that restates it.

## Parallel execution and dispatch

- Use the exact prefixes `> **Parallel execution:**` or `> **Parallel execution (conditional):**`.
- Pair every Task-agent dispatch with `plugin/skills/_shared/subagent-output-contract.md`: minimal input, an output template inlined verbatim, a trailing `STATUS:` line, a model profile.
- Put every requirement the agent must meet inside the inlined block; state an exemption's condition before its example.

## Shell snippets and plugin paths

- Write plugin file paths as `node "${CLAUDE_PLUGIN_ROOT}/bin/{cli}.js"`, and inside `node -e` as `require('${CLAUDE_PLUGIN_ROOT}/bin/…')`; never `process.env.CLAUDE_PLUGIN_ROOT`, never an absolute path, never a lookup ladder.
- Bind every new runnable `bash` fence to a `node --test` file that executes it (extract-and-run preferred).
- Never redirect onto a path the same command reads; write elsewhere and `mv`.
- Never put a backtick inside a double-quoted `node -e "…"` body.
- Double-quote every temp-path placeholder on a command line.
- Keep a variable's assignment and every read of it in one fenced block.
- Write fences in shapes the worktree guard accepts (`plugin/skills/_shared/scratch-worktree.md` §7): no `eval`, no `git` inside `$(…)`, `node -e '<s>' -- "$A"` for runtime operands.

## Untrusted content

- Wrap fetched content passed to an inline skill invocation per `plugin/skills/_shared/untrusted-record-content.md`; read a callee's verdict only from its own output.
- Count a marker comment read back from GitHub only from a trusted author (`plugin/skills/_shared/pr-run-comments.md`).
- Never interpolate untrusted text into a shell or paste command; pass it as a file or an argv element. A double-quoted slot needs an allowlist, not an exclusion list: `!` expansion and control bytes get through.
- When reusing a value as a CLI argument, state its shape (file or directory, absolute or relative) at the point of reuse.
- When borrowing another step's fail-open read, check that its fall-through lands somewhere safe in the new context.

## Reading GitHub state

- Read an issue or pull request with `node "${CLAUDE_PLUGIN_ROOT}/bin/gh-read.js"` and a pull request's checks with `pr-checks.js --pr`; never a typed `gh issue view`, `gh pr view` or `gh pr checks`, except for a reason in the closed list in `docs/reference/github-read-text-inventory.md` (update the row when you edit a kept line).
- The five merge-path files keep their typed reads. Add `--fresh` to a `gh-read.js` read after the step's own write, on a read the step calls live, and on a read that decides a merge path; `pr-checks.js --pr` takes no `--fresh`.
- A `gh-read.js` exit 1 takes the step's existing failed-read path; exit 4 ends the turn as the refusal says. Never retype the read as `gh` to get around either, and read into a variable and branch on exit 4 before any `|| …` or pipe that would hide it; when the read decides a label write or a grant, exit 1 exits 1 rather than emptying the value.
