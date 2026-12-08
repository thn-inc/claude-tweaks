---
files:
  - tools/test-container.js
  - tools/test-container-lifecycle.js
  - tools/test-container-state.js
  - tools/test-container/setup.js
  - tools/test-container/entry.js
  - docs/test-container.md
  - tests/test-container-lifecycle.test.js
  - tests/test-container-setup.test.js
  - tests/test-container-state.test.js
---

# Switch a Mac to the Linux Test Container

**Persona:** The claude-tweaks maintainer at a terminal on their Mac, with Docker Desktop running and several agent sessions working in worktrees, who wants this Mac's test runs to stop costing macOS process-start CPU and is about to change how every one of those sessions' runs behave.
**Goal:** Give the Mac one long-lived Linux test container that is proven to pass the whole suite, know at any moment what state it is in, and be able to take it away again with one command.
**Entry point:** `node tools/test-container.js on` from the repository's main checkout (or a linked worktree whose `tools/test-container/` is what `origin/main` holds), in a real terminal.
**Success state:** `on` ends with `this Mac now runs its test suite in the Linux test container` and exit 0; `status` prints `routing    on since {date}` and an `image` line ending `container running`; `docker ps` shows one container named `ct-tests`. After `off`: `this Mac runs every test on macOS again; the container and its image are removed`, `status` prints `routing    off`, and no `ct-tests` container or image is left. Until the routing part (#6648) lands, no test run enters the container: `on` proves it and records the switch.

## Steps

### 1. Look before switching — terminal
- **Action:** Run `node tools/test-container.js status`.
- **Expect:** Four lines, exit 0, nothing written: `routing    off`, `image      none`, `docker     {n} CPUs and {m} GB for the VM`, `set-up     never run`. With Docker Desktop stopped the third line reads `docker     Docker is not running — start Docker Desktop`.
- **Should feel:** A glance, safe to run from anywhere at any time, by a person or an agent.
- **Red flags:** A state folder created by `status`; an exit code other than 0; a wait.

### 2. Switch on — terminal
- **Action:** Run `node tools/test-container.js on`.
- **Expect:** It builds main's test image (or finds it built), starts `ct-tests` with the main checkout mounted read-only, and prints `image      built from tools/test-container/ as on origin/main ({hash7}), {duration}`, `container  ct-tests started, {main checkout} mounted read-only` and `docker     {n} CPUs and {m} GB for the VM`. Then the whole suite runs once inside the container with its output passing through (minutes; it takes a suite slot like any full run and may wait for one first). On `# fail 0` it prints `proof      the whole suite passed in the container, read through the mount, {duration}` and `this Mac now runs its test suite in the Linux test container`.
- **Should feel:** Earned: routing is switched on only after this Mac has shown the suite passes in the container, and every line says what was just made.
- **Red flags:** The closing line after a suite that printed failures or no summary; routing on in `status` after a Ctrl-C; a prompt asking to confirm.

### 3. Be refused, with nothing changed — terminal or agent session
- **Action:** Run `on` where it must not work: from an agent's shell (no terminal), on Linux, with Docker stopped, from a worktree whose `tools/test-container/` differs from `origin/main`, or again while routing is already on.
- **Expect:** One line on standard error and exit 1, with nothing built and `state.json` untouched: ``test-container.js: `on` and `off` change every session's runs on this Mac, so only a person at a terminal runs them — nothing changed``; `test-container.js: the container saves CPU only on macOS — nothing changed`; `test-container.js: Docker is not running — nothing changed`; `test-container.js: this checkout's tools/test-container/ is not what origin/main holds — nothing changed`. Already on: `this Mac already runs its test suite in the Linux test container (since {date})`, exit 0.
- **Should feel:** Told in one line why not, and sure that nothing moved.
- **Red flags:** An image build before a refusal; a refusal that ends without `nothing changed`; an agent session able to switch routing.

### 4. A proof that fails — terminal
- **Action:** Run `on` when a test fails inside the container, or when the proof is cut off (Docker runs out of memory, the Docker client is stopped).
- **Expect:** The failing tests in the suite's own output, then `test-container.js: {n} tests failed in the container on this Mac — nothing changed`, or `test-container.js: the proof run ended without a summary (exit {code}) — nothing changed`. `on` removes the container and image it made (not ones already there), leaves routing off and exits 1.
- **Should feel:** Back where they started, with the reason on the last line.
- **Red flags:** Routing on without a `# fail 0` summary; a `ct-tests` container left by an `on` that failed; an image removed that this `on` did not build.

### 5. Read the state later — terminal
- **Action:** Run `status` on another day: after main's `tools/test-container/` changed, after the Docker VM was resized, after an image build failed, or while the set-up step is replacing the container.
- **Expect:** `image      {hash7}, older than origin/main's tools/test-container/ ({hash7 of origin}) — container running`; `docker     {live} for the VM now; {recorded} when routing was switched on`; `set-up     last run {time}, main's test image did not build — fix tools/test-container/ on main, or run on again` followed by at most 10 lines of build output and `           full output: {path to setup.log}`; `set-up     running now, waiting for {n} run{s} inside the container ({worktrees})`.
- **Should feel:** Each line that needs someone says what is wrong and what to do; the others read as plain facts.
- **Red flags:** More than 10 lines of build output; a `last run` line while a step holds the lock; `container running` when `docker ps` shows none.

### 6. Switch off — terminal
- **Action:** Run `node tools/test-container.js off`, also while a set-up build is under way or runs are inside the container.
- **Expect:** Routing is written off first. A build under way is stopped. With runs inside (found by the entry process's path in the container's process list) it prints `waiting for {n} run{s} inside the container ({worktrees}) …` then ` done` (or ` still inside after 10 minutes`, after which it removes the container anyway). It ends with `this Mac runs every test on macOS again; the container and its image are removed`, exit 0. With Docker stopped: `this Mac runs every test on macOS again; Docker is not running, so the container and its image were not removed — run off again when it is`.
- **Should feel:** One command that always gets the Mac back to plain macOS runs, and says so even when something could not be cleaned up yet.
- **Red flags:** A run cut off without the waiting line having named its worktree; `off` sending a signal to a process that is not a test-container process; routing still on after `off` exited 0.

### 7. Interrupt — terminal
- **Action:** Press Ctrl-C during `on` (while it waits for a suite slot, during the build, during the proof) or during `off`.
- **Expect:** The command ends at once with no further line (exit 130) and writes nothing more. After a Ctrl-C in `on`, routing is as it was and a container or image already made stays for the next `on` to reuse; after one in `off`, routing is already off and the container stays for the next `off`.
- **Should feel:** Safe to interrupt at any moment; the next command picks up from what is there.
- **Red flags:** A build still running in Docker a minute after the Ctrl-C; a `setup.lock` left behind; a half-written `state.json`.

### 8. Change the lifecycle code — editor, then terminal
- **Action:** Edit `tools/test-container-lifecycle.js`, `tools/test-container-state.js` or `tools/test-container/setup.js`, then run `node tools/run-tests.js tests/test-container-lifecycle.test.js tests/test-container-setup.test.js tests/test-container-state.test.js`.
- **Expect:** The three suites pin steps 1 to 7's lines, refusals, exit codes and state-folder writes without Docker: `tests/helpers/fake-docker-world.js` gives them an in-process fake Docker, a fake clock and a scratch repository, and the real-process cases in `tests/test-container-setup.test.js` put the `docker` stub from `tests/helpers/fake-docker.js` on PATH. A changed line or exit code in a step above fails its test; update the test, `docs/test-container.md` and this journey together.
- **Should feel:** Checked without Docker; real Docker stays the live check recorded in `docs/test-container.md`.
- **Red flags:** A green run after a refusal stopped ending in `nothing changed`; a test that starts the real `docker`.

## Origin
- Created during the build of #6646 (run `2026-12-06T065432-spec-6646`), the part of order #6642 that adds the routed container's lifecycle. The set-up step, the replace with a run inside and the stop signals were checked on real Docker and are recorded in `docs/test-container.md` under "Live checks"; steps 2, 4 and 6 from a real terminal are the maintainer's check.
- Related: `run-tests-inside-the-test-image-6645.md` (the same image, one throwaway container per run), `queue-verify-runs-behind-a-machine-wide-slot-5119.md` (the suite slot the proof takes), `take-the-full-suite-verdict-from-ci-4347.md`.
