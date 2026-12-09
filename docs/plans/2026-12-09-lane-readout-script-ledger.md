# Open Items — Lane readout script (#6865)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch-divergence-check: origin/main was 8 commits ahead of local HEAD at run start; continued in auto mode, worktree caught up via post-creation merge | open | — |
| 2 | ops | Task 2 real-input probe: readTranscripts over this machine's 15 transcript roots read 1,453,434 non-virtual Bash calls in 10,182 sessions, 49,552 of them 30 s or more, in 686 s wall; independent count over one top-level transcript 125 = readTranscripts 125 | observation | Recorded as the plan's real-input probe; the reader's count matches the independent count |
| 3 | ops | Task 7 real-input run on this machine: node tools/lane-readout.js --coverage printed "no recording yet: the lane's log has no recording day." exit 3; node tools/lane-readout.js printed "no verdict: 0 of 7 recording days count." exit 3; each took about 10 minutes because run() reads every transcript before the recording-day check | observation | Recorded as the plan's end-to-end real-input run; the slow no-recording path goes to the final review fix wave |
