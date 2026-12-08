# Open Items — Command names and the weights table (#6855)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Step 2.5 pre-flight: origin/main was 3 commits ahead of local main at run start | fixed | Post-creation catch-up merged origin/main into the worktree branch (5f924720ec) |
| 2 | build | SDD ruling — Task 5 recordMeasurement validates now and run.wallMs before the lock and before the row lookup (as Task 6 doe: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 3 | build | SDD ruling — Task 2 keeps its own filesystem .git/commondir reader rather than reusing commonDirFromFs (statusline) or read: ratify or reverse at the Review Console (staged/sdd-ruling-2.md) | open | — |
| 4 | build | SDD ruling — names.js strips shell compound keywords before naming: ratify or reverse at the Review Console (staged/sdd-ruling-3.md) | open | — |
| 5 | build | SDD ruling — breaker: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 6 | build | SDD ruling — a heavy row that turns not-heavy gets weight null (fix wave) although the plan's Task 5 text said a not-heavy : ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 7 | build | Task 3 parked: after the breaker fix (4b148b3), the stripped-brace arithmetic loop (';' or newline before '{') leaks junk header names for spaced/bare-name/quoted conditions ('for((i=0; i < 3; i++)); { npm test; }' → i, i++, npm test) — Ruling: kept over f72a0c6's behaviour, which dropped real body commands for empty-piece headers; a junk name is measured and judged not heavy, a dropped heavy command is never held — cost if wrong: extra not-heavy rows in the table for that rare shape. | observation | — |
| 8 | build | Task 3 parked: after an empty-piece arithmetic header and a stripped '{', the fix wave (3fab6c4) recovered path- and hyphen-named body commands; residuals remain: 'for((;max-cur;cur++)); { ls; }' leaks max-cur and cur++, 'for((;;)); { g++ a.c; }' and '{ ! cmd; }' drop the command — Ruling: real, deferred; the root cause is the shell walker (plugin/bin/lib/hooks/git-command.js) stripping a segment-leading '{', a guard module outside this part — Defer-reason: genuinely-larger — cost if wrong: a heavy command in those rare shapes goes unrecorded. | observation | — |
