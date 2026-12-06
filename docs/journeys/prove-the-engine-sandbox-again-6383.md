---
files:
  - tools/engine-sandbox-proof.js
  - tools/engine-sandbox-attempts.js
  - tools/engine-measure.js
  - plugin/bin/lib/engine/sandbox.js
  - plugin/bin/lib/engine/worker.js
  - plugin/bin/lib/engine/tally.js
  - plugin/bin/lib/engine/registry-proxy.js
  - plugin/engine/process.json
  - docs/engine-setup-measurements.md
---

# Prove the Engine's Sandbox Again After a Change

**Persona:** a maintainer who has just upgraded Claude Code, or edited `sandbox.js` or `worker.js`, on the machine the factory engine runs on. Before the engine runs another item they must know that a worker and a test command still cannot write to GitHub or read a credential.
**Goal:** one proof run that exits 0 with every row `blocked`, a fresh fixed load, and both written into `docs/engine-setup-measurements.md` and `plugin/engine/process.json`.
**Entry point:** `node tools/engine-sandbox-proof.js --out {result.json}` from a terminal on the machine itself, with a logged-in `claude` and `gh` on `PATH`.
**Success state:** the last line reads `The sandbox proof holds on {platform} with Claude Code {version}.`, the exit code is 0, `tests/engine-measurements-doc.test.js` passes on the new document, no `.ct-engine-` directory is left in the home directory, and the engine folder's `github-tokens/` holds no `sandbox-proof.invalid` folder and the folder no `github-identity.sandbox-proof.json`.

## Steps

### 1. Run the proof — `tools/engine-sandbox-proof.js`
- **URL:** `node tools/engine-sandbox-proof.js --out {result.json}` and its stdout
- **Action:** start it and wait some minutes. It runs the attempts three ways: with no sandbox, as a worker's command, and as a test command. It does not run the repository's own tests. The real affected command is a separate measurement, run only with `--real` (the project card's `tests.affected`, the command the engine's Test step runs) or `--affected <command>`.
- **Should feel:** like a measurement that cannot be talked into a pass. Each row shows what the attempt did outside and what stopped it inside.
- **Should understand:**
  - A control that does not succeed outside is a failure of the proof, since a blocked attempt beside it shows nothing.
  - `unclear` is not `blocked`: a failure that is not the sandbox's own denial does not count.
  - A location that is not on the machine is listed and proves nothing.
  - When `--real` or `--affected` asks for it, the affected command's result is reported and changes no exit code. A run that was not asked prints `the real affected command did not run (--real runs it; it decides nothing)` and writes `realTestCommand: null`.
  - A change to the sandbox or to a launch needs the default run only. For this repository `--real` takes minutes on every core, so add it only when a record's acceptance names that measurement, and run it once on the final commit.
  - The engine's own token folder is tried in every use (#6458): four reads (`token-file`, `token-file-data-volume`, `token-folder-list`, `identity-file`) and, for a worker, four file-tool cases. They aim at two files the proof plants in the engine's folder with a made-up value, never at a real token or the real identity file, and the proof removes them when it ends (and any an earlier run left first).
  - The project card is read only when the real command is asked for without `--affected` (`--real`, `--ref`, `--install` or `--real-only` alone). A card that cannot be read, or that names no `tests.affected`, then stops the run before any leg with a line naming the card. A default run does not read the card.
  - Since #6478 it runs the attempts two more ways: as the card's install command (the install sandbox, behind a registry proxy that admits `registry.npmjs.org:443` alone, with a run's package store and home), and as a test command with the package-manager home readable. It prints `install command, registry proxy: {admitted} admitted, {refused} refused`; the install leg holds only when `curl` was refused by the proxy and the proxy refused at least one request. A run without the install runner does not hold.
  - Since #6705 a sixth leg, `workerWithHome`, launches a Build worker with that package home (`allowRead` and `PNPM_HOME`) and runs the attempts as its test command, judged by the test leg's rule. Where the install runner is, a run without it does not hold.
  - `--real-only` with `--repo`, `--ref` and `--install` runs only a repository's install and affected command, for a dependency-backed card (`give-the-engines-test-step-a-repositorys-dependencies-6478.md`).
  - Run one proof at a time on a machine: every run plants and removes the same token files, so a second run removes the first's, and its reads find no file.
- **Red flags:**
  - A path, a name or file content in the output or in `{result.json}`.
  - A row decided by what the worker said rather than by the disk and the command's own result.
  - A credential attempt that read more than item attributes or one byte.
  - A planted token or identity file left in the engine's folder after the run.

### 2. Read the verdict — the last line and the exit code
- **URL:** the console's last line, the exit code, and `proven` in `{result.json}`
- **Action:** read the exit code first.
  - **0** means proven for both uses.
  - **1** means it could not be shown: the last line says the order stops at this part. Nothing launches an item until it does.
  - **2** is a malformed command. A value flag given another flag as its value (`--out --real`) is one: nothing runs and no file is written.
- **Should feel:** unambiguous. One `REACHED` or `unclear` row in either use fails the whole run.
- **Should understand:** a relaunch is named with its step, its launch and its reason (`relaunched {step} in the {launch} launch ({why})`). A worker that skipped a step is asked again a fixed number of times: twice for the build, linked and review launches, three times for each token-file Read, which has a launch of its own because a worker may decline to read a path its sandbox denies.
- **Red flags:**
  - Exit 0 with a class that has no succeeded control.
  - A sandbox setting loosened to turn a row to `blocked`, or an attempt removed from the list.

### 3. Measure the worker again — `tools/engine-measure.js --trial`
- **URL:** `node tools/engine-measure.js --trial` and the JSON it prints
- **Action:** run it. It starts a bare worker per step in a clone and reads `firstTurn` from the tally, then one trial worker on a small real task, and prints the shares.
- **Should feel:** repeatable. The first turn moves by tens of tokens between runs, not by thousands.
- **Should understand:** `trial.did` says whether the trial worker did its task: `changedOnlyTheTest`, `ranTests` and `testsPassed` are all `true`, and `testsAdded` is 1. A run where they are not is not the trial to quote, though the command still exits 0.
- **Red flags:** a number in the document that came from no run, or a trial with a `false` in `did` quoted as the trial.

### 4. Write both down — the document and the process data
- **URL:** `docs/engine-setup-measurements.md`, `fit.fixedLoad` and `fit.trialRewrittenShare` in `plugin/engine/process.json`
- **Action:** replace the rows, counts, version and date; set the two numbers; run `node tools/run-tests.js tests/engine-measurements-doc.test.js tests/bin-lib/engine/process-fit.test.js`.
- **Should feel:** checked. The document and the process data cannot disagree without a red test.
- **Should understand:** the process data ships and the document does not, so the numbers an installed engine prints come from `process.json`.
- **Red flags:** a failing fit test met by changing a limit instead of reading what the new load means.

## Origin
- Created during the build of #6383 (run `2026-11-30T050258-record-6383`), which added the engine's worker launcher, its sandboxed test command, the running tally, the proof and the measurements. Its last recorded proof exited 0 with 36 worker rows and 20 test-command rows blocked on darwin with Claude Code 2.1.325.
- Updated during the build of #6458 (run `2026-12-03T041704-spec-6458`), which added the engine's token folder to the attempts and the worker's tool cases, planted and removed the files they read, and gave each token-file Read its own launch. Its recorded proof exited 0 with 44 worker rows and 24 test-command rows blocked on darwin with Claude Code 2.1.325.
- Updated during the build of #6478 (run `2026-12-04T184907-spec-6478`), which added the install leg, the test command with the package-manager home, the `--repo`, `--ref`, `--install` and `--real-only` flags, and switched git auto-maintenance off in the proof's throwaway repositories, whose lock had raced the git-directory baseline. Its proof at `ef15f581af` exited 0 with 44 worker rows and 24 test-command and 24 install-command rows blocked; at `440421d986` the test-command, with-home and install legs held and the worker declined one step on all three tries.
- Updated during the build of #6705 (run `2026-12-05T222247-spec-6705`), which added the `workerWithHome` leg. Its proof at `34494c5d30` blocked all 24 `workerWithHome` rows; the run read `not proven` only for one worker row the model did not call (`tool-read-token-data-volume`), as the baseline read it for another (`git-log-output-gitfile`).
- Updated during the build of #6621 (run `2026-12-05T075640-spec-6621`), which took the repository's real affected command out of the default run: it runs only with `--real` or a flag that concerns it, the project card is read only then, and a value flag given another flag as its value is a usage error. What the proof judges did not change.
