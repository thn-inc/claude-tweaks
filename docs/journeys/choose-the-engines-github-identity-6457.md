---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/identity.js
  - plugin/bin/lib/engine/claim.js
  - plugin/bin/lib/engine/status.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/report.js
---

# Choose the Engine's GitHub Identity With `engine identity`

**Persona:** the maintainer of the repositories the engine works on, at a terminal on the Mac the engine runs on. Nothing was chosen on this machine yet and its keychain holds no fixed token. cc-router's agent is installed.
**Goal:** make the Dispatch hub's tokens this machine's one GitHub identity for the engine, see which repository has a token, and know what to do when one does not.
**Entry point:** `node plugin/bin/engine.js identity hub` (the first screen of `engine status` sends the maintainer there).
**Success state:** `engine status` prints `github: {login} · token from the hub · {owner/name} good for {N} min` for each repository on the engine's list, and no `setup:` line about a token.

## Steps

### 1. See that no identity is chosen
- **URL:** `engine status`
- **Action:** type it on a machine with neither the choice nor a keychain item.
- **Should feel:** pointed. The screen says the machine has no GitHub identity and offers exactly two ways out, each on its own line, so the maintainer never has to guess a command.
- **Should understand:**
  - The first line is `engine: no GitHub identity on this machine (docs/engine-setup.md lists what comes first). Either`, then `engine identity hub      tokens come from the Dispatch hub, brought by cc-router's agent`, then `or keep a fixed token in the keychain under claude-tweaks-engine-github (docs/engine-setup.md, "A machine with no hub")`.
  - The command exits 1 and changes nothing.
- **Red flags:**
  - A third way offered, or any path that borrows the maintainer's own login.
  - The screen created a file in the engine's folder.

### 2. Choose the hub
- **URL:** `engine identity hub`
- **Action:** type it.
- **Should feel:** done in one command, with the next one named. The maintainer sees every repository that will get a token before leaving the terminal.
- **Should understand:**
  - Success reads `github identity: the hub. cc-router's agent (reported {HH:MM}) now asks the hub for a token for each repository on the engine's list:`, one `  {owner/name}` line per repository, then `Type engine status in a minute to see what came.` With no repository on the list it says `No repository is on the engine's list yet: type engine check in a checkout.`
  - The command wrote `github-identity.json` in the engine's folder, `{"v":1,"source":"hub","chosenAt":...}`, and nothing else; it promises nothing about the hub, which it cannot see.
  - From now on the engine's commands read the hub's token file for each repository and never look in the keychain.
  - `engine identity keychain` is the way back: it removes that file and says the keychain holds no fixed token, so the machine has no identity until one is stored.
- **Red flags:**
  - A token request sent to the hub by the command itself.
  - A second spelling of the choice, or a file left behind by `engine identity keychain`.

### 3. Meet a refusal
- **URL:** the command's first printed line, each ending `The identity was not changed.` (or beginning with a finish-or-stop-them advice)
- **Action:** type `engine identity hub` or `engine identity keychain` in a state the machine cannot switch from.
- **Should feel:** stopped for a stated reason, with the repair named. Nothing changed, so nothing needs undoing.
- **Should understand:**
  - The keychain holds a fixed token (choosing the hub): `engine: the keychain holds a fixed token (claude-tweaks-engine-github). A machine has one identity: remove that item first. The identity was not changed.`
  - No report from the agent in 3 minutes (choosing the hub): the command first prints `engine: waiting for cc-router's agent to report (it looks once a minute) …` and waits up to 90 seconds, then says either `engine: cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens. Update cc-router, then cc agent install. The identity was not changed.` or `engine: cc-router's agent stopped reporting at {HH:MM}: cc agent ensure starts it. The identity was not changed.`
  - The machine has no hub token: `engine: this machine is not enrolled with the hub: run cc hub enrol. The identity was not changed.`
  - An engine is running: `engine: an engine is running on this machine (since {HH:MM}). Stop it first; the identity was not changed.`
  - The engine holds items (either direction): `engine: {N} items are held on this machine ({owner/name} #N, ...). Finish or stop them first, under the identity they were started with. ...` An item cannot be carried from one identity to another, because what the engine did on it under the first login would stop being its own act.
  - The items folder in the engine's folder cannot be read (either direction): `engine: the items folder in the engine's folder cannot be read, so it is not known whether an item is held. The identity was not changed.`
  - Every refusal exits 1 and writes no file.
- **Red flags:**
  - A refusal that changes the choice anyway.
  - A refusal with no repair named.
  - A hold counted as zero because its folder was named oddly.

### 4. Read what came
- **URL:** `engine status`
- **Action:** type it a minute after choosing.
- **Should feel:** reassuring when every repository has a token, specific when one has not: each repository is on its own line and says either how long its token is good for or why it has none.
- **Should understand:**
  - One repository: `github: {login} · token from the hub · {owner/name} good for {N} min`. Several: a `github: {login} · token from the hub` line, then one line per repository with `good for {N} min` or `no token: {why}`.
  - A repository that has no token also gets its own `setup:` line, for example `setup: no GitHub token for {owner/name}: it is not on the engine's list. Typing engine check in its checkout puts it back.` or `setup: no GitHub token for {owner/name}, and cc-router's agent has not reported since {HH:MM}: cc agent ensure starts it.`
  - `status` never waits, never asks the hub and never adds a repository: it prints what it finds at once.
  - A keychain item added after the choice is not used, and `status` says so: `setup: the keychain also holds a fixed token. It is not used. Remove it: ...`
  - On a machine that kept a fixed token and chose nothing, the line is `github: {login} · fixed token from the keychain`, as before.
- **Red flags:**
  - A token printed anywhere in the output.
  - A repository with no token and no `setup:` line.
  - `status` pausing for up to 90 seconds.

### 5. Add a repository and wait for its token
- **URL:** `engine check` (or `engine once #N`) typed for the first time in a checkout
- **Action:** type it in a repository not yet on the engine's list.
- **Should feel:** visible, not silent. The command says the repository joined the list, says what happens next and, while it waits, says that too.
- **Should understand:**
  - The first line is `engine: {owner/name} was added to the engine's list (repositories.json); cc-router's agent now brings a token for it.` It is printed whenever a command adds a repository.
  - With no usable token and no reason from the agent, the command waits up to 90 seconds, saying `engine: waiting for a GitHub token for {owner/name} (cc-router's agent looks once a minute) …`, and then goes on once the token is there.
  - When the agent's fresh report already gives a reason, there is no waiting: the `setup:` line is printed at once.
  - After 90 seconds `engine check` prints the `setup:` line and ends, having written nothing on GitHub. `engine once` leaves the item where it was and records the wait; typing it again goes on from there.
- **Red flags:**
  - A repository put on the list with no line saying so.
  - A wait longer than 90 seconds, or a wait that writes a GitHub comment.
  - A worker run started for a fault of the token.

### 6. See the loop leave a tokenless repository out
- **URL:** `engine run`, then `engine status` and `engine report`
- **Action:** leave the loop running while one repository on the list has no token.
- **Should feel:** unbothered. The repository with a token keeps being worked; the other is named once and left alone until its token comes.
- **Should understand:**
  - The loop leaves a repository with no token out of its passes and works the others; a token that arrives puts it back at the next pass.
  - `engine status` names that repository with its reason (`no token: {why}` and its `setup:` line) and makes no GitHub read for it.
  - A repository whose token GitHub refuses when the loop reads its backlog (a 401, or a 403 for a call the token's permissions do not cover) is left out too. Its `waiting (setup): GitHub refused …` line is printed once, `engine status` shows it as a `setup:` line, and the repository stays out until the credential changes: under the hub until its token file holds another token, under the keychain until the engine is started again.
  - When the reason a repository has no token changes, the old wait ends and the new `waiting (setup):` line is printed once.
  - `engine report` prints the credential-wait measure: `credential waits with the hub reachable: {n} (with the hub unreachable: {m}; items the loop took under the hub's identity: {k})`, or `credential waits: not measured, the loop took no item under the hub's identity` when no item was taken after the choice. Waits caused by the hub being unreachable are listed apart, so they are not read as a fault of the setup.
- **Red flags:**
  - One repository's missing token stopping the loop everywhere.
  - A hub outage counted as a credential wait with the hub reachable.
  - The same wait line printed every 30 seconds.
  - A repository whose token GitHub refused read again while its token file still holds that token.
  - A local path in a wait's event in `events.jsonl`.

## Origin
- Created during the build of #6457 (run `2026-12-02T142023-spec-6457`), which made the engine read its GitHub token from the Dispatch hub's per-repository token file, added `engine identity hub|keychain`, the `github:` and token `setup:` lines in `engine status`, the added-to-the-list line and 90-second wait in `engine check` and `engine once`, the loop leaving a tokenless repository out, and the credential-wait line in `engine report`.
- Updated at wrap-up of #6457 (run `2026-12-02T142023-spec-6457`), after the review's fixes: step 3 adds the refusal when the items folder cannot be read, and step 6 says a repository whose token GitHub refused is left out with its own wait until the credential changes.
