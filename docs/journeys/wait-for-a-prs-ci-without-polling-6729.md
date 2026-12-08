---
files:
  - plugin/bin/wait-for.js
  - plugin/bin/lib/wait-for/index.js
  - plugin/bin/lib/wait-for/marker.js
  - plugin/bin/pr-checks.js
  - plugin/bin/lib/hooks/gh-read-gate.js
  - plugin/bin/lib/hooks/pre-tool-use.js
  - plugin/skills/dispatch/close-out-update.md
  - plugin/skills/release/execute.md
  - docs/hooks.md
---

# Wait for a Pull Request's CI Without Polling

**Persona:** A dispatched close-out agent (the `/claude-tweaks:dispatch` close-out step) that has just pushed a branch and must hold its turn until the PR's checks finish. A release agent waiting on a workflow run is the same seat. The machine's agent (cc-router's GitHub gate) runs beside it and answers many sessions' GitHub reads from the hub.
**Goal:** Learn that CI finished, failed, never started or cannot be read, with one background call and one line to act on, instead of `gh pr checks --watch`, a `sleep` loop, or a hand-typed `gh pr checks` every minute.
**Entry point:** `node "<plugin root>/bin/wait-for.js" ci --pr {number} --until-deadline` as a background Bash call (`ci --run {databaseId}` for a workflow run).
**Success state:** One JSON line with an `ending` and a `line` the session can act on. `failed`, `finished` and `no-checks` close the window. `deadline` and `stuck` close it on the clock. `budget-low` leaves it open for a later call.

## Steps

### 1. Start the wait — `wait-for.js ci --pr {number} --until-deadline`
- **URL:** `node "<plugin root>/bin/wait-for.js" ci --pr 6729 --until-deadline`, run as a background Bash call. `ci --run {id} --until-deadline` is the same for a run.
- **Action:** The call opens a window for the PR, 30 minutes by default (`agents` and `pid` keep 20). Its first read is fresh, so a wait started right after a push waits on the new commit. A later call that joins the open window reads normally, because the hub's answer is at most 10 s behind; only the read after one that saw the head commit change is fresh again. The flag has no call bound: the one call runs until an ending and prints one line. With `agents` or `pid`, or together with `--max-seconds`, it exits 2.
- **Should feel:** Quiet. The session does no polling of its own, and the model is woken once, when the call ends.
- **Should understand:** Reads go through `pr-checks.js --pr`, so they use the hub-backed read path. The next read comes 10 s later when the hub answered and 60 s later when GitHub did; `ci --run` keeps 30 s. Without the flag the call keeps its bound (`--max-seconds` plus 20 s at most) and is re-issued until an ending.
- **Red flags:** The flag used without a background call (the turn blocks past the 180 s foreground ceiling). A second wait started by hand beside the first.

### 2. Read the ending and its line — `ending`, `line`, exit 0 or 3
- **URL:** the one JSON line: `state`, `changed`, `ending`, `line`, plus `bound` and `resetAt` where they apply
- **Action:** Act on `ending`:
  - `failed` (exit 0): a check has failed, even while others still run. `line` names every failing check and how many are still running.
  - `finished` (exit 0): every check passed. `line` reads like `CI finished for 9f2c1ab: all 7 checks passed · from the hub, checked 2 s ago · the merge step re-reads GitHub itself, so do not re-check by hand`.
  - `no-checks` (exit 0): nothing registered for the commit 360 s after the wait first read that commit. A push inside the window restarts the clock on the new commit. Stop waiting; nothing runs for it.
  - `budget-low` (exit 3, `bound: "budget"`): GitHub's budget is low. `line` gives the reset time and the agent's own refusal text, and ends `then run the wait again`. The window stays open.
  - `deadline` (exit 3, `bound: "deadline"`): the window ran out. `line` says how many checks have finished; judge whether to wait again.
  - `stuck` (exit 3, `bound: "deadline"`): the third deadline on one head commit. `line` says to report it and not wait again.
- **Should feel:** Mechanical. The ending says what to do, and the line says it in words, with the commit and where the answer came from.
- **Should understand:** The line names the commit by its first seven characters and says `from the hub, checked {n} s ago` or `read from GitHub`. A window closes on `failed`, `finished` and `no-checks`, so the next wait starts a new one. `budget-low` does not count toward `stuck`, and it leaves the no-checks clock (360 s from the first read of the current head) as it was. A `pr-checks.js` state outside the six endings' table is a failed read, `unknown pr-checks state {state}`.
- **Red flags:** A `finished` line followed by a hand-run `gh pr checks` (the merge step re-reads GitHub itself). A wait re-issued past `stuck`. `budget-low` retried at once instead of after `resetAt`.

### 3. Try to watch by hand — the read gate refuses it
- **URL:** a typed `gh pr checks {n} --watch` (any true spelling) or `gh run watch {id}` in a Bash call
- **Action:** The PreToolUse hook asks the machine's agent about the command as a watch. When the agent refuses it as a watch, the hook denies the command and shows one line: `use the wait: node "{plugin root}/bin/wait-for.js" ci --pr {n} waits for CI without polling GitHub` (`ci --run {id}` for `gh run watch {id}`; `<number>` when the command names none). The session runs that call instead.
- **Should feel:** A clear redirect, not a wall. The denial names the exact command that does the job.
- **Should understand:** Any other answer from the agent, an answer the hook does not know, no agent, or any error lets the watch run as before. A `gh pr checks` watch that names another repository (`-R`/`--repo`, or its own `GH_REPO=` prefix) is never denied with the wait line, because `ci --pr` reads the cwd's repository; a `gh run watch` that names a github.com repository is, with `--repo` on the wait line. The denial is from the agent's policy, not the hook's own.
- **Red flags:** A watch denied with no agent policy behind it. A denial line with the wrong plugin root.

### 4. Type `gh pr checks` again and again — the hint
- **URL:** a typed `gh pr checks {n}` in a Bash call
- **Action:** The hook counts each session's typed `gh pr checks {n}` per pull request, once per command, and does not count a read of another repository. On the third within 300 s the command still runs, and the same line as in step 3 reaches the model as context beside it.
- **Should feel:** A nudge, never a block.
- **Should understand:** The count lives in `ct-gh-checks-{session id}.json` under the OS temp dir. With no session id, or a file the hook cannot read or write (a symlink or a non-file is refused), there is no hint and nothing is blocked. A lost update between two hooks is accepted.
- **Red flags:** A third `gh pr checks` blocked. A hint on the second call, or after one command that read the same PR twice.

### 5. The text sends sessions here — close-out step 6 and the release recovery line
- **URL:** `plugin/skills/dispatch/close-out-update.md` step 6; `plugin/skills/release/execute.md`'s recovery line
- **Action:** Close-out step 6 waits with one background `wait-for.js ci --pr {number} --until-deadline` and reads its `ending` in place of a watch's exit. The release recovery line names `wait-for.js ci --run {databaseId} --repo {owner}/{repo}`, with `gh run view {databaseId} --repo {owner}/{repo}` for an operator outside a session.
- **Should feel:** The same wait everywhere, with no skill telling a session to watch.
- **Should understand:** `pr-checks.js` reports a read the agent refused as `read-refused`, which every other reader treats as `read-failed`.
- **Red flags:** Skill text that still names `gh pr checks --watch` or `gh run watch` as the way to wait.

## Outcome

A session that waits on CI makes a handful of reads at 10 s or 60 s spacing, mostly served by the hub, and ends with a line it can act on. The same wait costs the fleet far fewer GitHub calls than a watch per session.

## Origin
- Created during build of #6729 (Wait for CI without polling), the second part of the order "Serve the fleet's GitHub reads from the hub".
- Updated after #6729's review fixes: the no-checks clock runs per head commit, a watch or check of another repository is left alone, and the hint counts a PR once per command.
- Updated by #6786 (Recovery line names the repository for the release hook wait): the release recovery line names `wait-for.js ci --run {databaseId} --repo {owner}/{repo}`, with `gh run view {databaseId} --repo {owner}/{repo}` for an operator outside a session.
- Related: `block-on-a-child-agent-ci-or-process-5602.md` (the `wait-for.js` contract this extends), `serve-a-fleets-github-reads-from-the-hub-6727.md` (the read path and hook this builds on), `run-many-sessions-under-one-github-rate-limit-6658.md` (the cache under the hub).
