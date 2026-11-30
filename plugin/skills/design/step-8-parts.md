# Step 8: Parts

Loaded by `/claude-tweaks:design` when `status` resumes at step 8.

Split the chosen approach into the parts that become issues, with the maintainer. `action: 'continue'` → read the partial `## Parts` and pick up where it stopped.

## 1. Work out the parts

Add `## Parts` after `## Builder check`, with `Status: in-progress`. From the chosen approach and the storyboard, work out the parts with the maintainer: each part is one unit a builder can plan and ship, and the part that makes the order visible to a user goes last. A part for another repository names it in Repository.

Write them in the table `bin/lib/design-session/parts.js`'s header comment defines — columns, sizes, `Waits for` entries, Issue marks. That header is the one definition; this step never restates it. Under the parts table, with a line of text between, write the blockers table the same file's header defines.

## 2. Check

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/design-session.js" parts --folder "{folder}"
```

Exit 1 → fix every reported error until it exits 0. Exit 2 → stop and show stderr. On exit 0 write `estimate.line` under the table exactly as printed, and `lines.chain` and `lines.waves` under it, also exactly as printed. Once the blockers table is written, the output must show `blockers.present: true`; `false` means the check did not read your header as the blockers table, so fix it.

## 3. Cut the chain

The check reads the chain from the `Waits for` entries, so the chain it prints is the chain of the declared blockers, not a verified fact: it does not check that a part truly needs what its row says. A blocker's kind and reason are your judgment, and the maintainer approves them as that.

1. Write a row for every blocker and every pair of parts that share files.
2. Run the check and read the longest chain.
3. For each `interface` blocker on a long chain, and each `overlap` blocker whose edits only add, make the part wait for the earliest part that fixes the shape: set its row to `Blocks: no`, take the entry out of `Waits for`, and fill `Needs`. The printed `loosenable` chains show where to look.
4. Run the check again and read which parts lost something from what they wait for in all (`waitsForInAll`, before against after). Where a part lost something it still needs, add a direct blocker with its own row. This is a judgment step; common examples, not a full list, are a part that merges, deletes, switches something on, or reads what the lost part writes.
5. Show the parts, the blockers, the chain before and after, and the waves, and name each side-by-side pair that has a part you expect to be high-risk.

After action 4's last check, rewrite `estimate.line`, `lines.chain` and `lines.waves` beneath the table exactly as printed: the ones from section 2 describe the table before the re-cut.

When several parts wait for one part only for its shapes, propose a first part that fixes them, and let those parts wait for it.

## 4. Confirm

Ask in a plain message whether the parts and blockers shown are right; change them until the maintainer says so. Append the parts decision to `## Decisions` (`by: maintainer`), set `Status: done`, then run `status` and continue.
