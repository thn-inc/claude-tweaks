---
files:
  - plugin/bin/lib/engine/setting-pr.js
  - plugin/bin/lib/engine/claim-history.js
  - plugin/bin/lib/engine/pulls.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/door.js
  - plugin/bin/lib/engine/measure.js
  - tests/bin-lib/engine/setting-pr.test.js
---

# Merge the Wider Route's Setting Line

**Persona:** the maintainer of a repository where the engine runs with `engine-takes-small: on`, about to switch the wider route on (or off) by merging a pull request that adds (or removes) `engine-takes-wider: on` in `.claude-tweaks/policy.yml`.
**Goal:** see, on that pull request and before merging it, what the line will switch on, what the door will give the engine and the session lane, and whether sessions on an older plugin release are still pulling the queue; then see the engine confirm the start after the merge.
**Entry point:** an open pull request in a repository on the engine's `repositories.json` whose patch for `.claude-tweaks/policy.yml` adds or removes a line naming `engine-takes-wider`, while an engine is running.
**Success state:** the maintainer merged (or did not merge) on what the engine's one comment printed, and after the merge the engine replied once on the same pull request saying the route is on from this merge and whether the measure's four weeks have started; with no engine running there is no comment and the pull request is still theirs alone to merge.

## Steps

### 1. Read the engine's comment before merging
- **URL:** the settings pull request's conversation on GitHub (the engine's comment, whose last line is `<!-- engine-setting-pr {repository name}#{n} before -->`)
- **Action:** open the pull request within a cycle of pushing it and read the engine's comment.
- **Should feel:** like a briefing that changes nothing: one comment, posted once, with numbers that add up and no question to answer.
- **Should understand:**
  - The first line says the pull request switches the wider route on (or off) in this repository: medium items, parts of an order, and the door's new reasons.
  - The stamp line: the medium route of the engine's own plugin release met its bar (`10 and 9 of 12, 2 runs kept`), so medium items go to the engine; or it is under its bar or has no stamp, so they stay with the session lane. On a removal the line says medium items stay with the session lane once this merges.
  - The door block counts the granted, ready medium items as they are today, with the head's setting: the engine's (and how many name a guarded path and will stop at Merge), the session lane's by reason, those naming no key files, and a `wait or are claimed` row when any; items the door could not read are named on their own line, never left out silently.
  - The session lane's last claim, then the last 7 days' claims by the plugin release written on each claim, against the engine's own release; with older claims, three warning lines say to update that session before merging. A claim names no account or machine.
  - While the one-click answering order's count is open, two more lines give the count since the mark and when it closes.
- **Red flags:**
  - A second comment on the same pull request (after a push, an edit or a restart).
  - A comment on a pull request that touches the settings file without adding or removing the line, or on a stale branch whose base moved.
  - Rows that do not add up to the header's total, or unread items left out without the unread line.
  - A path of the engine's machine, a mention that notifies anyone, or a closing phrase in the text.

### 2. Merge, and read the engine's reply
- **URL:** the same pull request's conversation after the merge (the reply's last line is `<!-- engine-setting-pr {repository name}#{n} after -->`)
- **Action:** merge the pull request yourself; the engine never merges, reverts or blocks it. Read the reply the next cycle.
- **Should feel:** a clear starting moment the maintainer chose and can see.
- **Should understand:**
  - In the first repository: `The wider route is on in {repo} from this merge: medium items and parts of an order.`, then that the measure's four weeks have not started and run from the same merge in the repositories still without the line, and that medium items the engine merges here until then count toward the measure's 20.
  - In the second repository (every other repository on the list already has the line on at main): the last line is `The measure's four weeks run from this merge, {date}.`
  - On a removal: the engine finishes the items it holds and takes no new medium item or part.
  - A merge that no longer changes the line (the addition reverted before merge, or main gained the line through another pull request first) gets no reply; so does a rebase merge whose line change sits in an earlier commit.
- **Red flags:**
  - Two replies, or a reply after a merge that did not change the line.
  - No reply after a squash or merge-commit merge that did change it, even across an engine restart.

## Origin
- Created during the build of #7030 (run `2026-12-14T082325-spec-7030`, factory v7 slice 4): the engine's comment on the setting pull request and its after-merge reply.
- Related specs: #6997 (the order), #7009 (One stamp for each route), #7010 (Claim carries its release), #7013 (Queue calls the door), #7015 (New door reasons behind the setting line), #7028 (Engine status shows what waits for a pull), #6953 (the count's mark)
