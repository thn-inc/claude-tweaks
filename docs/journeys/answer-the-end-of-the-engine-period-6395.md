---
files:
  - plugin/bin/engine.js
  - plugin/bin/lib/engine/period.js
  - plugin/bin/lib/engine/old-check.js
  - plugin/bin/lib/engine/check.js
  - plugin/bin/lib/engine/loop.js
  - plugin/bin/lib/engine/report.js
  - plugin/bin/lib/dispatch/engine-small.js
  - plugin/bin/lib/dispatch/door-github.js
  - plugin/bin/lib/engine/door.js
  - plugin/bin/lib/engine/base-failed-marker.js
  - docs/driver.md
  - tests/bin-lib/engine/period.test.js
  - tests/driver-removal-condition.test.js
---

# Answer the End of the Engine's Period With `engine period`

**Persona:** the maintainer, at a terminal on the machine the engine runs on. The loop has taken twenty items by itself, or four weeks have passed since its first item. They have read `engine report` and now decide whether the engine replaces v6's driver.
**Goal:** give one answer (keep, another period or stop) and have exactly that answer carried out. Nothing is deleted on a date, a count or a good report.
**Entry point:** `node plugin/bin/engine.js period` (no answer) to read where things stand; `node plugin/bin/engine.js period keep`, `… period another --change <#N|key: value>` or `… period stop` to answer.
**Success state:** `period.json` in the engine's folder holds the answer. For keep, one phase-1 record and pull request on the driver's repository. Later a phase-2 record that deletes the driver's code, filed only once the first release has shipped and a session ran on it.

## Steps

### 1. See that the period has ended and the old check has run
- **URL:** `node plugin/bin/engine.js period`, then the old-check rows of `node plugin/bin/engine.js report`
- **Action:** run `engine period` with no answer. It prints `period: …` (the loop item count, the day and whether the period has ended) and `phase: 0`. While the loop runs, it asks the old merge check once, when the period ends: one worker over the first twenty merged pull requests of loop-taken items, in merge order. Its verdicts go to `merge-check-verdicts.json` beside the events. The report then reads `old merge check on the merged diffs · {h} of {n} would have gone to you` and `of those, not raised by Review · …`.
- **Should feel:** settled. The engine measured itself against the check v6 already trusts.
- **Should understand:**
  - Waiting for the allowance prints `the old merge check waits for the allowance: it runs when there is room` once, and is never a failure. With `cc-router` on the engine's `PATH`, it waits for an account instead, printing `the old merge check waits for an account: {text}` once per change of text (see `run-the-engine-across-accounts-with-cc-router-6556.md`). Neither wait counts as an attempt.
  - Three failed attempts stop this engine process asking. A restart asks again.
- **Red flags:**
  - A verdict file that was overwritten rather than appended to.
  - A reason in it that carries a local path.
  - The old check run before the period ended.

### 2. Answer keep
- **URL:** `node plugin/bin/engine.js period keep`
- **Action:** keep is refused with `the period has not ended: …` before the end, and with `keep is not offered: the old merge check has not run` without verdicts. Otherwise the engine first compares the two admissions over the open single issues `engine check` counts. It writes the result to `admission-comparison.json`, then:
  - If any item the driver admits is one the engine would not take, it prints `the driver stays: the engine would not take #…`, and nothing is filed. A repository with no usable project card, or one saying `engine: off`, counts as not taken.
  - If the comparison is clean, it prints `keep: phase 1 · record #…, pull request #… in owner/name removes the express-driver settings; merging it ships phase 1`. That pull request drops the `express-driver` keys from `.claude-tweaks/policy.yml` and sets `engine-takes-small: on`. Its record carries the release note saying the driver is going.
- **Should feel:** deliberate. Keep is the one answer that removes anything, and it removes nothing by itself: a reviewed pull request does.
- **Should understand:**
  - Running keep again files no second record and no second pull request. Each is read back first.
  - Once the phase-1 change has merged, v6's queue pull asks the door (#7013) about each ready, granted singleton record: what the door gives the engine (its small route; behind the `engine-takes-wider` setting line also its medium route, once the release's medium score has met its bar, #7015) is left to it (`engine-small`) and counted in `left for the engine: N items (S small, M medium)`, what waits is held, and an item the door cannot read waits as unread. `/dispatch #N` still builds one named by number.
  - The engine's own issue for a failing base is the exception: a record whose body carries the `<!-- engine-base-failed … -->` marker line follows the door's `failing-base` reason, the session lane's whatever its size, and is never counted in the `left for the engine` line. It still needs `auto:build` to enter the queue.
- **Red flags:**
  - Any deletion before this answer.
  - A second phase-1 pull request.
  - A clean comparison in a repository whose card the engine cannot read.
  - A record the door gives the session lane (the failing-base marker, say) counted in the `left for the engine` line, or an item left in no lane and in neither stderr line.

### 3. Follow keep through its two releases
- **URL:** `node plugin/bin/engine.js period`, run after the phase-1 pull request merges and again after a release
- **Action:** each run prints what moved:
  1. `phase 1 merged in #…`.
  2. `phase 1 is in release v…`.
  3. `a session on … ran with the express-driver keys absent`.
  4. Once all of that holds, `phase 2 is ready: answer engine period keep to file its record`.
  Answering keep again then prints `keep: phase 2 is record #… in owner/name: the driver's code is deleted by that record's change`. Before then it prints `keep: phase 2 waits · {the condition still missing}`.
- **Should feel:** patient. The two releases protect a session still on the previous release, which then reads the driver's default, off.
- **Should understand:**
  - The removal condition is written down in `docs/driver.md`'s Removal section, and `tests/driver-removal-condition.test.js` tests it.
  - The phase-2 record lists the modules outside the driver that still require into it, to move first.
  - Once the driver is gone from the default branch, the run prints `phase 2: the driver is gone from the default branch` and no ready line. A keep then prints `keep: the driver is already gone from the default branch: nothing to file`.
- **Red flags:**
  - A phase-2 record filed before the release has shipped.
  - `phase 2 is ready` printed after the driver is gone.

### 4. Or answer another period, or stop
- **URL:** `node plugin/bin/engine.js period another --change "#N"` (or `--change "key: value"`), `node plugin/bin/engine.js period stop`
- **Action:**
  - **Another:** records the named change. A new period of the same length starts at the next loop item, and the report's header counts from there.
  - **Stop:** opens one reviewed pull request per repository whose card says `engine: on`, switching it to off. It prints `stop: owner/name pull request #… switches the engine off`. A repository whose change cannot be made is named, and the others still get theirs.
  - **Either one after keep:** before phase 1 merged, the later answer closes the phase-1 pull request and record. After it merged, the later answer is refused.
  - **Keep or another after stop:** closes stop's open pull requests. A merged stop change stands.
- **Should feel:** reversible. Neither answer deletes anything, and the driver stays.
- **Should understand:**
  - Stop counts as carried out only when no card says `engine: on`.
  - The engine keeps carrying out answers for items it still holds.
- **Red flags:**
  - Another without `--change`, which is refused with the usage line.
  - A stop answered twice that records two answers or opens two pull requests per card.

## Origin
- Created during the build of #6395 (run `2026-12-02T063053-spec-6395`). It added the period's end, the old check's one run, `engine period` and the driver's two-release removal.
- Updated during the build of #6556 (run `2026-12-03T205320-spec-6556`): step 1 says the old merge check waits for an account, not the allowance, when `cc-router` is on the engine's `PATH`.
- Updated during the build of #6999 (run `2026-12-12T141747-spec-6999`): step 2 says the queue never leaves the engine's failing-base issue to the engine.
- Updated during the build of #7013 (run `2026-12-12T194222-spec-7013`): step 2 says the queue asks the door, prints `left for the engine: N items (S small, M medium)`, holds waiting and unread items, and the failing-base issue follows the door's own reason.
- Updated at wrap-up of #7015 (run `2026-12-13T170928-spec-7015`): step 2 says the queue leaves a medium record to the engine behind the setting line once the medium route's score met its bar.
