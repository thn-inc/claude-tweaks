# Open Items — Lane readout script (#6865)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 8 commits ahead of local HEAD at run start; continued in auto mode, worktree caught up via post-creation merge | open | — |
| 2 | ops | Task 2 real-input probe: readTranscripts over this machine's 15 transcript roots read 1,453,434 non-virtual Bash calls in 10,182 sessions, 49,552 of them 30 s or more, in 686 s wall; independent count over one top-level transcript 125 = readTranscripts 125 | observation | Recorded as the plan's real-input probe; the reader's count matches the independent count |
| 3 | ops | Task 7 real-input run on this machine: node tools/lane-readout.js --coverage printed "no recording yet: the lane's log has no recording day." exit 3; node tools/lane-readout.js printed "no verdict: 0 of 7 recording days count." exit 3; each took about 10 minutes because run() reads every transcript before the recording-day check | observation | Recorded as the plan's end-to-end real-input run; the slow no-recording path goes to the final review fix wave |
| 4 | build | SDD ruling — Task 5 renders every verdict-form block it owns (phase table, conditions, equal demand, per-command, releases : ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | open | — |
| 5 | build | SDD ruling (procedural) carried as audit, not staged: olderSessions merges sessions by display name and is unsorted | observation | — |
| 6 | build | SDD ruling (procedural) carried as audit, not staged: review Minor 1 (main-session calls over 5 min counts only done lines) is covered by AC12's literal text "run l | observation | — |
| 7 | build | SDD ruling — session-version "needs a person" finding: ratify or reverse at the Review Console (staged/sdd-ruling-4.md) | open | — |
| 8 | build | SDD ruling — --coverage with recording that started today prints zero rows and exits 0: ratify or reverse at the Review Console (staged/sdd-ruling-5.md) | open | — |
| 9 | build | SDD ruling — printed whole seconds may read equal while lower: yes compares unrounded medians: ratify or reverse at the Review Console (staged/sdd-ruling-6.md) | open | — |
| 10 | build | SDD ruling — a phase whose every qualifying run line holds a cost-changed command has no pooled median: ratify or reverse at the Review Console (staged/sdd-ruling-7.md) | open | — |
| 11 | build | SDD ruling (procedural) carried as audit, not staged: residuals get one targeted fix dispatch plus one scoped re-review (/build's deferral-ruling override: item 7 i | observation | — |
| 12 | build | SDD ruling — a 5-minute window where 10+ intervals overlap but no run line was asked is no longer a qualifying window (it c: ratify or reverse at the Review Console (staged/sdd-ruling-9.md) | open | — |
| 13 | build | SDD ruling (procedural) carried as audit, not staged: five task-review minors were left out of the fix wave by controller omission (Task 1: -h accepted beyond the u | observation | — |
| 14 | build/skill | transcript-payload-verification extends: in a REPL-mode (Code Mode) session every shell call is logged as a Bash tool_use with isVirtual: true whose tool_result has the same timestamp, so a reader that times Bash calls must skip virtual lines; subagent transcripts carry the parent's sessionId but usually no plugin path | observation | Skill observation for /claude-tweaks:wrap-up's Skills curation row |
