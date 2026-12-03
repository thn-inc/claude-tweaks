# Step 10: File

Loaded by `/claude-tweaks:design` when `status` resumes at step 10.

The approved parts become issues, filed by `/claude-tweaks:specify` and nothing else. `action: 'continue'` → run section 1 again, then go on at section 2; section 3's filing skips every part already marked `owner/name#N`.

## 1. Check the approval

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/design-session.js" check-approval --folder "{folder}"
```

Exit 1 → stop and show the `reason` it printed, then run step 9 again (`not-approved`, `digest-mismatch`) or fix the parts in step 8 (`no-parts`, `invalid-parts`). On `no-repository`, run it again with `--repository {owner/name}` when the session knows this checkout's repository (`gh repo view --json nameWithOwner -q .nameWithOwner`, or the cloud session's repository); otherwise stop and say so. Exit 2 → stop and show stderr.

## 2. Planning at specify

On exit 0, read the `work-backend` field as `_shared/record-queue-fetch.md`'s `work-backend` resolution says. Under any backend other than `github-issues`, `/claude-tweaks:specify` never plans: say `Plan at specify: off — {backend} does not plan at specify`, never ask or edit, and go on to section 3.

Under `github-issues`, resolve the key and say its value in one line, `Plan at specify: {on|off} for this filing`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" --values plan-at-specify
```

On a resume, first look at `## Decisions`. A `plan-at-specify turned on for this filing` line with no `plan-at-specify restored after filing` line after it means a filing stopped before its restore. Restore first: put the `plan-at-specify:` and `planning-decisions:` lines of `{repo root}/.claude-tweaks/policy.yml` back exactly as that line's `was:` recorded them, setting a recorded value and removing the line for `absent`. When the line records the file as absent and nothing else is left in it, delete the file. Append the restored line (item 3 below), then resolve and say the value.

When the value is `on`, or `check-approval`'s `filing.file` holds one part, only say it. When it is `off` and `filing.file` holds more than one part, ask with one `AskUserQuestion`: `Turn it on for this filing (Recommended)` or `File without planning`. Recommend turning it on: plan review then finds each part's gaps during filing, while this session can still answer them, instead of one gap per build. Append a `File without planning` answer to `## Decisions` (`by: maintainer`).

Turning it on lasts for this filing only:

1. Keep the current text of `{repo root}/.claude-tweaks/policy.yml`, or note that the file is absent. Before any edit, append `- {date} — plan-at-specify turned on for this filing (was: file {present|absent}, plan-at-specify {absent|value}, planning-decisions {absent|value}) — by: maintainer` to `## Decisions`, each value as the file's line holds it.
2. Set `plan-at-specify: on`: change the key's line when the file has one, else add the line. Resolve again. When it prints `off` and stderr warns of the `planning-decisions` conflict, also set `planning-decisions: asked-classes` the same way and resolve once more. Say the new value.
3. Once `/claude-tweaks:specify` returns, whether it filed or stopped, restore the kept text byte for byte, or delete the file when it was absent. Append `- {date} — plan-at-specify restored after filing — by: model`.

The edit is never committed, so the project's setting is unchanged once the filing ends.

## 3. File

Invoke `/claude-tweaks:specify {design.md path}` with the Skill tool, `{design.md path}` being the repository-relative path of `design.md`. Decomposition files the parts as written, marks each part's Issue cell and keeps the folder. On an approved parts list it first runs the part check (`decomposition-mode.md`'s `### Part check`), which compares each drafted part body with the storyboard and settles or asks before any part is filed.

When decomposition stopped on the blockers check's change answer, write `## Filing` with `Status: in-progress` and the line ending `changed`, then stop: the order goes back for a new approval. No part is checked. In that case the line reads `Blockers check: {checked} rows checked, {flagged} flagged — changed`. Set `## Approval` back to `Status: in-progress` and remove its `Approved:` line, as step 9's approval rule does, so `status` resumes at step 9; change the blockers in step 8 first, then approve again in step 9.

Otherwise run `parts --folder "{folder}"` and check every part carries an Issue mark and none is still marked `left for` this checkout's repository. A part that fails → say which, and run section 3 again.

## 4. Write

```
## Filing
Status: done
Parent: {owner/name}#{N}
Blockers check: {checked} rows checked, {flagged} flagged — {kept|staged}
Part check: {checked} parts checked, {changed} changed, {asked} asked
Plan at specify: {on|off}
```

The `Blockers check:` line below the `Parent:` lines is the line from `/claude-tweaks:specify`'s Step 9 summary; it reads `Blockers check: none — no blockers table` when it printed that. The `Part check:` line is from the same summary; it reads `Part check: not run — {reason}` when it printed that form. `Plan at specify:` is the value the filing ran with, `off` under any backend other than `github-issues`. A later repository's run adds its own `Blockers check:`, `Part check:` and `Plan at specify:` lines below the earlier ones.

Every `Parent:` line is repository-qualified, in the same form as the filed marks: `{owner/name}` is this checkout's repository (`check-approval`'s `thisRepository`), and `{N}` the parent's issue number under `github-issues` or its record id under `local-files`. There is one line per repository: a later repository's run keeps the earlier lines and adds its own below them. A collapse to one part writes `Parent: {owner/name} — none, one part`. Append the filing to `## Decisions` (`by: model`).

## 5. Parts for another repository

A part marked `left for {owner/name}` belongs to that repository. `/claude-tweaks:specify`'s Step 9 committed this folder, its marks included; the copy for that repository is taken from that commit. Tell the maintainer to copy the folder as committed into the same path of that repository's checkout and run `/claude-tweaks:design {argument}` there. `status` there reads that repository, so the part marked `left for` it keeps step 10 open: it resumes at step 10, which files only that repository's parts, skips the parts already marked `owner/name#N`, and rewrites the symbolic blockers in the earlier repository's issues. That run checks its own parts with the part check the same way.

Then run `status` (with `--repository {owner/name}` when section 1 passed it to `check-approval`) and render SKILL.md's `## Next Actions`.
