# Staged: Re-evaluate priority — MCP-transport-blocked dispatch gap

Source: specs/1-dispatch-mcp-transport-gh-present-but-blocked-and-git-push-b.md
Recommendation: Re-evaluate scope/priority — never auto-edited.

The record documents an undocumented MCP-transport fallback gap for dispatch (native `blockedBy` check has no MCP bridge when `gh` is absent/blocked) and now cites two independent live incidents (2026-09-08, 2026-09-18) where real blockers were missed. The record itself requests reconciling a stated discrepancy (mcp-transport.md as of 6.126.0 says issue #1224's substitute is "confirmed infeasible", while this record's own Deliverable 2 claims a working substitute exists via `issue_read`'s `closed_by_pull_requests` field) — that reconciliation needs a human to check #2402 and this record's evidence side by side.

Action needed: a human decision on whether to promote this out of "tangential" (per `deferral-digest-reasons` policy) into an actively prioritized backlog item / GitHub issue, since it has now caused two separate live near-misses in the dispatch pipeline.
