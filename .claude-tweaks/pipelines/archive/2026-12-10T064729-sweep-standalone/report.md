## Tidy Report — 2026-12-10

**Applied automatically**
```text
reaped        —     26 worktrees (PR merged or closed, clean, pushed)       branches kept
deleted       —     19 plan refs of closed records                          reconcile-converged
deleted       —     1 merged remote learned-skills branch                   reconcile-converged
archived      —     3 dead ad-hoc run directories                           reconcile-converged
opened        —     PR #6939 pruning 37 finished plans (not merged)         branch pushed
```

**Approve (5)**
```text
1  [pr]  #4564  PR #4567: truncation warnings, record closed
   Close stale failing PR #4567 (record #4564 closed)
   gh pr close 4567 -c "Stale: record #4564 is closed"
2  [pr]  #4821  PR #4991: superseded draft, record closed
   Close superseded draft PR #4991 (record #4821 closed)
   gh pr close 4991 -c "Superseded: record #4821 is closed"
3  [parked]  #6530  Candidate: a blind replay
   Wake parked record: #6518 is closed
   gh issue edit 6530 --remove-label parked
4  [parked]  #6679  Measure #6656's local-run drop
   Wake parked record: date trigger passed
   gh issue edit 6679 --remove-label parked
5  [parked]  #5711  Measure three refusal classes
   Wake parked record: date trigger passed
   gh issue edit 5711 --remove-label parked
```

**Yours (4)**
```text
review (4)
   —     [git] dispatch-record-5997 worktree is dirty, 33 unpushed    unpushed work
   —     [git] 42 clean run dirs left unarchived                      would commit on main mid-rele…
   #6418 [digest] container at 141 comments, needs rollover           outward GitHub write
   —     [pr] 10 older drafts with open records                       judgment call
```

**Clean:**
```text
release-note       0 checked
registry           —
```

Full decision log: .claude-tweaks/pipelines/2026-12-10T064729-sweep-standalone/decisions.md
