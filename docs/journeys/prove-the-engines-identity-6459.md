---
files:
  - tools/engine-identity-proof.js
  - plugin/bin/lib/engine/claim.js
  - plugin/bin/lib/engine/pulls.js
  - plugin/bin/lib/engine/workspace.js
  - docs/engine-setup.md
---

# Prove the Engine's Identity Against a Scratch Repository

**Persona:** the maintainer, on a machine where `engine identity hub` was chosen. No call of the engine has run under the Dispatch app's token yet. Before the first named item, they need to know that the six permissions the hub asks for cover every call the engine's GitHub client makes, and that the engine knows its own acts however GitHub spells the bot.
**Goal:** one run of the identity proof that ends `identity proof: green`, with its output written into the record that asked for it.
**Entry point:** `node tools/engine-identity-proof.js {owner/name} [--person {login}]`, run from a checkout of claude-tweaks against a private scratch repository. The repository must be enrolled on the hub and on the engine's list.
**Success state:**
- The last line is `identity proof: green` and the exit code is 0.
- Nothing the proof made is left open or live in the scratch repository: its branches are deleted, its labels removed, its claim released, and its issue and pull requests closed.
- The one file its squash merge added stays on the default branch.

## Steps

### 1. Prepare the scratch repository — `docs/engine-setup.md`, "The first day"
- **URL:** the scratch repository's default branch, its `.github/workflows/`, its branch rules, and `engine check` in its checkout
- **Action:** prepare the repository, enrol it on the hub, then type `engine check` in its checkout so it lands on the engine's list. The repository needs:
  - an empty `.engine-scratch` file at the root of the default branch;
  - the workflow `.github/workflows/engine-scratch.yml`, whose job `scratch` fails when the pushed commit holds `engine-scratch-fail`;
  - one branch ruleset on the default branch, unless the owner's plan allows none on a private repository (see step 2).
- **Should feel:** like setting up a sandbox the proof may write into, and nothing else.
- **Should understand:** the marker, and a card that is absent or says `engine: off`, are what let the proof write. Without them it refuses to start.
- **Red flags:** a real repository, or one whose card says `engine: on`, chosen as the scratch repository.

### 2. Run the proof — `tools/engine-identity-proof.js`
- **URL:** `node tools/engine-identity-proof.js {owner/name}` and its stdout
- **Action:** start it and wait. The CI groups wait for the scratch workflow, for up to 15 minutes. The proof reads the token file as the engine does, then works through ten groups, one line each:
  - read the card, an issue and its history;
  - label, comment (and edit that comment) and ask a question;
  - write and release a claim;
  - clone, push a branch and open a pull request;
  - find its CI run, then read a named job and a failing job's output;
  - read a commenter's permission, for the bot and for a person;
  - read the rules on the default branch;
  - close a pull request;
  - squash merge one and close its issue;
  - the client's remaining calls.
- **Should feel:** like a measurement. Every call of the client's permission table is made once, and nothing is skipped quietly.
- **Should understand:**
  - The first line is `github: {login} · token from the hub · good for {N} min`. The token itself never appears.
  - A refused call is named with its status and with what GitHub says it needs: `FAILED: 403. GitHub says the call needs {permission}, which is not one of the six.`
  - A call GitHub answered with a 404 (no ruleset, or the bot not being a collaborator) is shown as `answered 404`, not counted as ok.
  - On a private repository whose owner's plan has no rulesets, the rules read and the ruleset read get GitHub's 403 naming the upgrade. The rules line shows `1/3 ok, 2 answered 403 (the plan allows no rulesets on this repository)`, those reads are not counted ok, and the proof can still be green.
  - The own-acts line checks a comment, a close and a label the proof made. Each is read back through every interface the engine reads, and `isEngine` must say "the engine" for each spelling GitHub gave.
  - A check of a spelling that throws (a token file that ran out mid-run) prints that line as `FAILED:` and counts as a failed call, never as a spelling taken for the engine.
  - A path under the home folder is printed with `~` in its place.
- **Red flags:**
  - A token, a local path or an account name in the output.
  - A `git push` that went out under the maintainer's own credentials (an SSH `insteadOf`) instead of the token. The proof runs its git calls with the engine workspace's hardening, so this should never happen.
  - `answered 403` on a public repository, or on a 403 with any other message: those are `FAILED:` lines.

### 3. Read the verdict — the last line and the exit code
- **URL:** the console's last line and the exit code
- **Action:** read the exit code first.
  - **0**: `identity proof: green`.
  - **1**: one or more calls failed. The last line names them: `identity proof: {N} call(s) failed: {names}`.
  - **2**: the proof could not start. One line names why: `identity proof: cannot start: {reason}`. It wrote nothing.
- **Should feel:** unambiguous. A missing read-back of an own act fails the run instead of printing green.
- **Should understand:**
  - A 403 on a token that carries all six is a defect of the engine, so report it; the fix is never to widen the six from the engine's side.
  - A Ctrl-C ends with `identity proof: interrupted; cleaned up`, or `…; cleanup failed: {steps}` naming what is left to remove by hand.
  - An interrupted run exits 1. A second Ctrl-C exits 130 at once with `identity proof: interrupted again; cleanup was skipped`: the branches, label, claim, issues and pull requests it made are left for removal by hand.
- **Red flags:**
  - Exit 0 with a `FAILED` line above it.
  - A cleanup line saying a branch, label or claim could not be removed, left unread.

### 4. Record the result — the record that asked for the proof
- **URL:** the record's comments
- **Action:** paste the proof's full output into the record, then go on with "The first day": one named item, `engine once #N`, through to its merge.
- **Should feel:** like the acceptance of the order. The proof's output is the evidence the hub's token can do the engine's work.
- **Should understand:** the proof is run again whenever the set of six or the client's calls change.
- **Red flags:** an item started under the hub's identity before the proof has been run green.

## Origin
- Created during the build of #6459 (run `2026-12-03T081827-spec-6459`). That build added `CALL_PERMISSIONS`, the named client calls, `isEngine`, the 403 defect line and the identity proof. Its fake-world runs ended `identity proof: green`; the first live run with a hub-minted token is the maintainer's step after merge.
- Updated during the build of #6619 (run `2026-12-05T053448-spec-6619`): the plan's 403 on a private repository's rules reads is counted apart as `answered 403`, like a 404 that proves nothing.
- Updated during the build of #6955 (run `2026-12-11T081512-spec-6955`): the label group also edits the proof's own comment, so `edit a comment` (`pulls.editComment`, `issues: write`) is proved under the app's token before the first second stop of an item edits its card comment.
