---
files:
  - plugin/bin/lib/gh-cache/agent-transport.js
  - plugin/bin/lib/gh-cache/agent-ask.js
  - plugin/bin/lib/gh-cache/agent-ask-child.js
  - plugin/bin/lib/gh-cache/conditional-get.js
  - plugin/bin/lib/gh-cache/issue-state.js
  - plugin/bin/gh-read.js
  - plugin/bin/lib/hooks/gh-read-gate.js
  - plugin/bin/lib/hooks/pre-tool-use.js
  - plugin/bin/lib/hooks/bash-prefilter.js
  - plugin/bin/pr-checks.js
  - plugin/bin/wait-for.js
  - plugin/bin/ready-run.js
  - plugin/bin/lib/driver/merge.js
  - plugin/bin/lib/wait-for/index.js
  - docs/hooks.md
---

# Serve a Fleet's GitHub Reads From the Hub

**Persona:** A maintainer whose Mac runs a dozen Claude sessions on one shared `gh` token, with the machine's agent (cc-router's GitHub gate, thn-inc/terminal-config#574) running beside them. The conditional-GET cache from #6658 already stopped unchanged polls from spending the budget. But each session still decided on its own when to read GitHub, so a busy afternoon could still drain the hour's budget, and no one could slow the fleet down before that happened.
**Goal:** One place on the machine sees every GitHub read before it happens. It can answer the read from the hub, slow it down, or refuse it while the budget is low. A session that cannot reach that place reads GitHub exactly as before.
**Entry point:** Any GitHub read. That covers a plugin CLI read through `conditionalGetter` (`pr-checks.js`, `wait-for.js ci --run`, the CI-source verdict, ready-run), a model's own `gh issue view` / `gh pr checks` / `gh api …` Bash call, and a named-state read with `gh-read.js`.
**Success state:** With the agent running, reads are counted, sometimes served from the hub, slowed when the agent asks, and refused, with the agent's own text, once the budget is spent. With no agent, or any failure talking to it, nothing changes. The maintainer feels the budget stop running out, and never sees a session break because the gate was down.

## Steps

### 1. A plugin read asks the agent first — `plugin/bin/lib/gh-cache/conditional-get.js`
- **URL:** —
- **Action:**
  - Before a cacheable read, the getter sends one JSON line over the agent's Unix socket (`$XDG_CONFIG_HOME/cc/github-gate.sock`, else `~/.config/cc/github-gate.sock`): the URL, `api: rest`, `origin: path`, the session id, and `fresh` only when the caller asked for it.
  - The agent acknowledges within 200 ms and answers within 5 s.
  - A `hub` answer is served as the body, with no GitHub call.
  - `go_ahead` reads GitHub, after the answer's delay if it has one. The getter prints the agent's notice once per process, and the slowed waits add up to at most 120 000 ms per process.
  - `refused` throws a refusal the caller reports through its own failed-read path, with the agent's text.
- **Should feel:** Invisible while the budget is healthy. While it is tight, the agent's own notice and refusal text explain what is happening.
- **Should understand:**
  - No socket file, `CT_GITHUB_GATE=off`, a refused connect, no acknowledgement in 200 ms, or no answer in 5 s all fall back to the direct read the cache already did. After a lost answer, a detached report tells the agent the read happened anyway.
  - `pr-checks.js --run` reads the pull request with `fresh: true` right after a push.
  - The merge step never asks: its in-process getter and the `ready-run.js --direct` child it spawns both read GitHub directly, so the gate can never hold or stop the step that decides a merge.
  - `wait-for.js ci --run` cuts a slowed wait to the read's remaining time, so the call keeps its 170 s ceiling.
- **Red flags:**
  - A session hanging on the socket. Every wait is bounded by the client, never by the agent.
  - A refused read retried in a loop.
  - A merge held or stopped by a slowed or refused answer.

### 2. A model's typed `gh` read is checked by the PreToolUse hook — `plugin/bin/lib/hooks/gh-read-gate.js`
- **URL:** —
- **Action:**
  - When a session's Bash call holds a typed read, the hook asks the agent once per read with `origin: typed`. The reads it checks are `gh issue view|list`, `gh pr view|checks|diff|list`, `gh run list|view|watch`, `gh repo view`, `gh label list`, `gh release view|list`, a GET `gh api <path>`, and a `gh api graphql` read query.
  - `hub`, `go_ahead` with no delay, no gate, or no answer let the command run silently.
  - A delay holds the command, then lets it run with the agent's notice shown in the session.
  - `refused` with `reason: "budget"` denies the command, and the agent's text is the reason the model sees.
  - A `gh pr checks … --watch` (any true spelling) or `gh run watch` is asked as a watch. If the agent refuses it as a watch, the command is denied with `use the wait: node "{plugin root}/bin/wait-for.js" ci --pr {n} waits for CI without polling GitHub`. The session's third typed `gh pr checks {n}` within 300 s runs, and the same line reaches the model as context. A `gh pr checks` watch or check that names another repository is neither denied with that line nor counted; a `gh run watch` that names a github.com repository is denied with `ci --run {id} --repo {owner}/{name}`.
- **Should feel:** Nothing, until the budget is low. Then a clear, agent-worded reason why the read was held or refused, instead of a rate-limit error deep in some output.
- **Should understand:**
  - The repository is the `-R`/`--repo` value, else `GH_REPO`, else the cwd's origin at that segment. A `cd other-repo && gh …` is counted against the other repository.
  - The gate's own time, its asks and its hold together add at most 60 000 ms to a Bash call. That is the hold measured safe for a top-level session, a subagent and a headless `claude -p` run. An ask that could end past that is not started.
  - A machine with no socket file pays one file check per `gh` read and spawns no `git`.
  - The hook's Bash prefilter (`plugin/bin/lib/hooks/bash-prefilter.js`) sends a `gh` call to this check only when its words also hold a read group (`issue`, `pr`, `run`, `api`, `repo`, `label` or `release`), so `gh --version` or `gh config list` still takes the hook's fast skip path.
  - Uncounted by design: `gh search`, writes, a `gh` call a script spawns, reads hidden in `$(…)` or `bash -c`, and `gh … ls` aliases. `docs/hooks.md`'s "GitHub read gate" section lists them all.
- **Red flags:**
  - A Bash call denied for anything other than a budget refusal.
  - A command held longer than 60 s.
  - A watch denied for any answer but a watch refusal, or a third `gh pr checks` blocked rather than hinted.
  - A session broken because the gate threw (every error lets the command run).

### 3. Read a named issue or PR state with `gh-read.js` — `plugin/bin/gh-read.js`
- **URL:** —
- **Action:**
  - In place of `gh issue view N --json …` or `gh pr view N --json …`, run `node plugin/bin/gh-read.js issue N --json body,title` (or `--raw body`, `--raw labels`, `pr N --json state`).
  - It reads the REST resource through the same getter, so the agent is asked first, and prints the fields in `gh`'s `--json` shape.
- **Should feel:** Like `gh … --json`, with the same keys and values. Over a hub answer it prints one stderr line such as `for 1a2b3c4, from the hub, checked 12 s ago`, so the maintainer knows the answer did not come straight from GitHub.
- **Should understand:**
  - The served fields are closed: ten issue fields and seven pull request fields.
  - Any other field exits 2 and names the command that serves it. For `statusCheckRollup` that is `pr-checks.js --pr N`; for anything else it is the typed `gh issue view` / `gh pr view` call.
  - Exit 4 means the agent refused the read (its text is on stderr). Exit 1 is any other failed read, including a missing `gh`. `gh-read.js` never falls back to a different way of reading.
- **Red flags:**
  - A value that differs from `gh issue view --json` / `gh pr view --json` for the same field. AC11 pins all seventeen against captured answers.
  - A stale hub answer passed off as fresh, with no stderr line.

### 4. Turn the gate off, or see why it is off — `docs/hooks.md`
- **URL:** —
- **Action:**
  - `CT_GITHUB_GATE=off` turns the gate off for one command. `tools/run-tests.js` sets it for every test run, beside `CT_GH_CACHE_DIR=off`.
  - Stopping the agent removes its socket and turns the gate off for every session at once.
  - A script that runs under Claude Code's sandbox needs `sandbox.network.allowUnixSockets` to reach the socket.
- **Should feel:** Safe. The gate is an optimisation layered on top of reads that already work, never something the reads depend on.
- **Should understand:**
  - On Windows the gate is off until the agent offers a transport Node can reach there. The CI runner could not even listen on a Unix socket path, so win32 reach is recorded as "not measured".
  - The hold ceiling (`MAX_HOOK_HOLD_MS = 60000`) and the measurements behind it are in `docs/hooks.md`.
- **Red flags:**
  - A test run reaching the live agent socket on a maintainer's machine.
  - A read failing outright because the agent was stopped.

## Origin
- Created during build of #6727 (Read path and hook ask the agent), the claude-tweaks side of the order "Serve the fleet's GitHub reads from the hub" (thn-inc/dispatch#3341).
- Extended during build of #6729 (Wait for CI without polling): step 2 gained the watch refusal and the repeated-`gh pr checks` hint, and `pr-checks.js` reports where its answer came from. The wait itself is in `wait-for-a-prs-ci-without-polling-6729.md`.
- Steps 1–4 were built in this session. The wire's shape is copied from thn-inc/dispatch's fixture at commit `ee84fdf5458fdbba2acd34d37d32d9993e237b60`.
- Related: `run-many-sessions-under-one-github-rate-limit-6658.md` (the conditional-GET cache this asks in front of), `stop-a-run-on-its-own-red-pr-check-3013.md` (the PR-check gate whose read is now fresh after a push), `block-on-a-child-agent-ci-or-process-5602.md` (`wait-for.js`, whose ci call keeps its ceiling).
