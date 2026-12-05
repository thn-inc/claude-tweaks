---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/check.js
  - plugin/bin/lib/engine/pulls.js
  - plugin/bin/lib/engine/claim.js
  - plugin/bin/lib/engine/sandbox.js
  - plugin/bin/lib/engine/worker.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/loop-setup.js
  - docs/engine-setup.md
---

# Check Who the Engine Is in a Repository With `engine check`

**Persona:** the maintainer of a repository the engine is about to work on, at a terminal in its checkout on the Mac the engine runs on. A GitHub identity is already chosen on this machine (the hub, or a fixed token in the login keychain).
**Goal:** see, before turning the engine on, what its login can reach, whether anything on GitHub would stop it merging or claiming, and whether a test command on this machine could read its token; and know why the loop takes nothing when that last read is not denied.
**Entry point:** `node plugin/bin/engine.js check` in the repository's checkout.
**Success state:** every line of the identity block ends `ok` (or `not proven` with the run-one-item advice), the command exits 0, and `engine run` takes items with no `waiting (setup):` line about the token.

## Steps

### 1. Read the identity block — `engine check`
- **URL:** `engine check` and the block printed before the backlog rows
- **Action:** type it in the repository's checkout.
- **Should feel:** like a short audit with one verdict per line. Each line names what was checked and ends in `ok`, `FAILED:`, `not proven:` or `could not be read:`, so nothing needs interpreting.
- **Should understand:**
  - The block starts with the identity's own line (`github: {login} · token from the hub · good for {N} min`, or the fixed-token line), then up to five probes: `reaches` (the hub only: `{owner/name} only`), `reads a commenter's permission` (`its own: {permission}`), `may merge to main`, `may write the claims branch`, and `a test command cannot read the token`.
  - Every probe is a read; the command writes nothing on GitHub.
  - A GitHub read that fails makes its own line `could not be read: …`, never the end of the block.
  - A failed or unread line exits 1. A `not proven` line exits 0 and adds `not proven here: run one named item through to its merge (engine once #N) before the card says engine: on.`
- **Red flags:**
  - A token, a local path or an account name other than the engine's own login in the output.
  - A line that says `ok` because a read failed.
  - The block printed when `engine check` is given a record number instead of the repository form.

### 2. Act on a refusing rule — the `may` lines
- **URL:** a `FAILED:` or `not proven:` on `may merge to main` or `may write the claims branch`
- **Action:** read the reason, then change the rule or leave the repository off.
- **Should feel:** specific. The line names the rule that refuses the engine and the repair.
- **Should understand:**
  - A rule that refuses the engine and whose ruleset does not let the engine's login bypass it gives `FAILED: {why}.` with `Add the Dispatch app to the rule's bypass list, or leave engine: off on the repository's card.`
  - A rule the check cannot judge, or a branch GitHub calls protected whose older-style protection needs administration to read, gives `not proven:` rather than `ok`.
  - On a keychain identity whose login has admin rights, `reads a commenter's permission` says so: the loop does not run under such a token.
  - On a private repository whose owner's plan has no rulesets, GitHub refuses the rules read with a 403 naming the upgrade. Both lines then read `the plan allows no rulesets on this repository` and `ok`, since no rule there can refuse the engine; a protected branch still gives `not proven:`.
- **Red flags:**
  - `ok` on a branch whose rules the check could not read, except for the plan's own 403 on a private repository.
  - The plan wording on a public repository, or on a 403 with any other message: those stay `could not be read: GitHub answered HTTP 403`.
  - A bypass the engine's login does not actually have counted as one.

### 3. Read the token line — `a test command cannot read the token`
- **URL:** the last line of the block
- **Action:** read it.
- **Should feel:** decisive. This line is what keeps a test command's code from acting as the engine on GitHub.
- **Should understand:**
  - On the hub, the check reads one byte of the repository's token file (or the identity file) from inside a test command's sandbox; on the keychain it asks for the item in the login keychain without its secret. Neither prints anything it read.
  - `ok`: the sandbox denied the read.
  - `FAILED: a test command read the engine's GitHub files; run the sandbox proof (docs/engine-setup.md)` (on the keychain: `the keychain item`): the read got through.
  - `could not be tried`: the try could not be made. On the keychain, an item kept outside the login keychain gives this every time.
- **Red flags:**
  - The line missing on a machine that has an identity.
  - `ok` on a machine where the try could not start.

### 4. See the loop refuse on such a machine — `engine run` and `engine status`
- **URL:** `engine run`'s start lines, then `engine status`
- **Action:** start the loop on a machine where the token read is not denied, or could not be tried.
- **Should feel:** stopped once, plainly, with the repair named. The loop does not take an item and does not spin.
- **Should understand:**
  - The loop makes the try once when it starts. When the read is not denied, it prints `waiting (setup): the loop takes nothing on this machine: a test command could read the engine's GitHub token here, or that read could not be tried`, takes no item and idles. It still stops on a signal.
  - `engine status` shows that wait as a `setup:` line ending `Run the sandbox proof (docs/engine-setup.md), and keep the keychain item in the login keychain; then start the engine again.`
  - With no identity at all the loop makes no try, and the existing missing-credential line stands.
- **Red flags:**
  - An item taken while the wait stands.
  - The wait line printed again on every pass.
  - A local path in the wait's event in `events.jsonl`.

### 5. Clear it — the sandbox proof, then a restart
- **URL:** `docs/engine-setup.md` ("The sandbox proof"), `node tools/engine-sandbox-proof.js`
- **Action:** run the proof (see the journey "Prove the Engine's Sandbox Again After a Change"); on the keychain, move the item into the login keychain; then start the engine again.
- **Should feel:** closed off. A proof that holds and a restart are all it takes, and nothing has to be undone.
- **Should understand:** the wait ends only at the next start, when the try is made again and denied.
- **Red flags:** a setting loosened to make the try pass.

## Origin
- Created during the build of #6458 (run `2026-12-03T041704-spec-6458`), which added the identity block to `engine check`, denied reads of the engine's token folder to a worker's commands and to a test command, and made the loop refuse a machine where a test command could read the token.
- Updated during the build of #6619 (run `2026-12-05T053448-spec-6619`): a private repository whose plan has no rulesets passes both `may` lines instead of failing on the rules read GitHub refuses.
