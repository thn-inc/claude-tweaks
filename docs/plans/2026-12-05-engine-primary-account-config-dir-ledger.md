# Open Items — Run engine workers on the primary account with CLAUDE_CONFIG_DIR unset when cc-router answers configDir null (#6672)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 3 commits ahead of local main at run start | acknowledged | Absorbed by the worktree's post-creation catch-up merge (200b1d0 to 103367d); nothing left to do |
| 2 | build | SDD ruling — askPicker normalizes an account answer's configDir (absent → null, unusable → fault): ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | review | Ownability (medium) account-pick.js:101 — launchEnvFor comment gave no reason for removing CLAUDE_CONFIG_DIR instead of setting ~/.claude | fixed | Comment now names the macOS keychain keying (#6672, terminal-config#563) — commit 9762d8459 |
| 4 | review | Test quality (medium) run-item.js:286 — the s.deps.env or process.env fallback engine.js always takes for a primary pick was untested | fixed | New account-pick-run test with no deps.env; proven red with the fallback dropped — commit 9762d8459 |
| 5 | review | Ownability (low) run-item.js:286 — startWorker header did not name the build-env-before-started ordering | fixed | Header comment now states it — commit 9762d8459 |
| 6 | review | Test quality (low) account-pick.js:41 — no null configDir answer through the real exec seam | fixed | makePicker real-script test now covers a null answer — commit 9762d8459 |
| 7 | review | Test quality (low) run-item.js:286 — no test drives a launchEnvFor throw through startWorker | accepted | Not a reachable behavior: pickGate routes every pick through askPicker, which admits only an absolute string or null, and launchEnvFor accepts both, so no input reaches the throw; the throw itself is pinned in account-pick.test.js. A test would have to bypass the real gate |
