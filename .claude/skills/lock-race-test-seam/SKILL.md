---
name: lock-race-test-seam
description: Use when adding or reviewing a test that claims a writer holds a lock (plugin/bin/lib/file-lock.js) across a read-modify-write, so that two concurrent writers cannot lose a row, or that claims a git compare-and-swap (update-ref with an expected old value, a push under --force-with-lease) refuses a concurrent writer. Covers why a two-child-process test cannot prove the lock, the injected read seam that can, the git-runner interleave seam for a ref CAS, and the revert check that shows the test goes red. Keywords - file-lock, withLock, race test, lost update, appendRow, settleRow, read seam, interleave, LOCK_TIMEOUT, update-ref, compare-and-swap, force-with-lease, plan-store, exclusive create, wx, takeover lock, interleaving harness, worker_threads, seeded interleavings.
---

# Lock race test seam

A two-process "concurrent append" test stays green with the lock deleted. Node startup (tens of milliseconds) dwarfs the read-modify-write window (microseconds), so the two children never overlap and each takes the next free number serially. #4439's final review caught it: `tests/hooks-ledger-row.test.js` AC3.1 spawns two children and cannot discriminate the lock.

## What discriminates

Inject a read seam into the locked function (`appendRow({ readLedger })` in `plugin/bin/lib/stage-item/ledger.js`) and, from inside the seam, attempt the second write in-process. The seam runs after the first call has read and before it writes, which is the one moment the lock exists to protect:

1. Run the first call with a short lock wait (`withShortLockWait`), its seam doing `fs.readFileSync` then a second writer call wrapped in try/catch, capturing the error.
2. Assert the captured error has `code === 'LOCK_TIMEOUT'` (the second writer was refused while the first held the lock).
3. Assert the first call's result and the file bytes (no row lost, no row doubled).
4. Retry the second writer after the first returns and assert it takes the next number.

`tests/bin-lib/stage-item/ledger.test.js` ("AC3: a second append attempted between the first call's read and its write ...") is the worked example. Keep the two-child test too when the spec's AC names it: it proves the CLI path end to end, not the lock.

## Prove it goes red

Delete the `withLock` wrapper (or the lock acquisition) and run the seam test: the interleaved append must succeed, the assertion on `LOCK_TIMEOUT` must fail. A race test not run against the lock-removed code has not been shown to test the lock.

**Mutate at load, not in the tree.** The lock-removed run does not need an edited file. A `--require` preload that rewrites the target module's source as Node loads it leaves the shared tree untouched, so a killed run strands no mutated file and needs no scratch checkout (#6856 proved its lane lock and guard tests red this way). One way: wrap `Module.prototype._compile`, and for the one absolute target filename replace the guarded code, throwing when the replacement matched nothing, so a mutation that silently no-ops cannot read as "the test does not discriminate". Run the test file directly (`node --require /abs/mutate.js tests/bin-lib/lane/queue.test.js`) and check that the named test is the one that goes red. The preload reaches only that process: a test that spawns a child `node` reaches the mutated module only when the preload is in the child's `NODE_OPTIONS` too.

## A git compare-and-swap instead of a file lock

The guard can be git's own compare-and-swap rather than `withLock`: `git update-ref <ref> <new> <old>` (an empty `<old>` requires the ref to be absent), or a push under `--force-with-lease={ref}:{sha}`. Two racing processes have the same startup problem, so interleave in-process through the injected git runner: on the first call whose argv carries the guarded verb (`update-ref`, `push`), the wrapper moves the ref itself (`update-ref` in the same checkout, or a push from a second clone) and then delegates to real git. Assert the guarded write lost (failed, or for a write whose push already landed, reported its local ref unmoved) and that the ref still names the interloper's sha. `tests/bin-lib/plan-store/store.test.js` is the worked example for `plugin/bin/lib/plan-store/store.js`'s `writePlan`: "a local writer moving the ref between the prior read and update-ref loses cleanly", one case per push mode so each reports its own red, and "two racing writers: the loser exits no-ref and the winner's ref stands" for the lease. To prove the local case goes red, drop the expected-old argument from the `update-ref` call: the move then succeeds over the interloper and the assertion on the interloper's sha fails.

## When the locked function passes its own wait

`withShortLockWait` shortens the wait through the `CLAUDE_TWEAKS_LOCK_WAIT_MS` env knob, and `acquireLock` reads that knob only when no `waitMs` is passed. A locked function that passes an explicit `waitMs` to `withLock` ignores it: `resolveUnderTally` in `plugin/bin/lib/model-profiles/exception-tally.js` passes `TALLY_LOCK_WAIT_MS` (5 s), so a seam's second writer under `withShortLockWait` blocks the full 5 s before it is refused. Expose `waitMs` as an option on the locked function and give the second writer `waitMs: 0`: it takes the lock only if it is already free, with no wall-clock budget. When the function turns the timeout into its own refusal (`resolveUnderTally` returns `{ ok: false, reason: 'tally' }` for `LOCK_TIMEOUT`), assert that value and name it in the test title, not `LOCK_TIMEOUT`. `tests/bin-lib/model-profiles/exception-tally.test.js` ("a second resolution attempted between the first call's read and its append is refused as reason tally ...") is the worked example.

## A check before the lock and the same check under it

When one condition is checked at two points (a read before the lock and the same read under it, or a refusal on the first read ahead of a later case that handles the same state), the earlier check answers every test that leaves the state alone between them, so the later check can be deleted with the suite still green. #6646's re-reviews found this three times, each time behind a guard the build had just added. Give each point its own test that reaches it past the other: change the state from an injected hook that runs between the two points, and assert the later check's own outcome.

- `tests/test-container-setup.test.js`, AC5.1 (b): routing goes off while another set-up holds the lock; the set-up then takes the lock and must read the new state, and a `readState` spy asserts its one read happened while the lock named this process.
- `tests/test-container-lifecycle.test.js`, R2: the injected `resolveCheckout`, which runs after `on`'s first read, turns `state.json` into a directory, so the refusal at the set-up step is the one that answers. R3b rewrites `state.json` from the lock wait's injected `sleep`, so `off`'s check under the lock is the one that answers.
- `tests/test-container-state.test.js` ("two takers of one stale lock ..."): `withSetupLock`'s `hooks.afterRead` (`tools/test-container-state.js`) lets a second taker win between the first one's stale read and its rename.

Prove each red by deleting the later check alone: its test must fail while the earlier check's test stays green.

## When the locked function is a public writer

A read-seam option on a public writer (`appendRow({ readLedger })`'s shape) lets any caller replace the reader the writer's own checks rely on, so #6855's review removed it from the weights-table writers (`nominate`, `recordMeasurement`, `writeDeclared` in `plugin/bin/lib/lane/table.js`). Keep the reader out of such a writer's options and wrap `fs.readFileSync` in the test instead: fire the second writer only on the first read of the locked file, restore the real function in a `finally`, and assert the wrapper fired, so a refactor that stops reading the file cannot leave the test green with the seam never run. `tests/bin-lib/lane/table.test.js` ("AC16.1: a second writer attempted between the first writer's read and its write is refused with LOCK_TIMEOUT") is the worked example.

## A claim by exclusive create, with a stale-takeover lock

Not every guard is `withLock`. `claimShell` in `plugin/bin/lib/lane/shell-claim.js` (#6857) takes a claim with an exclusive create (`writeFileSync(..., { flag: 'wx' })`, `EEXIST` meaning taken) and replaces a stale claim only under a `.takeover` lock that is itself an exclusive-create file, broken through marker files once older than `TAKEOVER_LOCK_STALE_MS`. It answers "taken" at once instead of waiting, so there is no `LOCK_TIMEOUT` to assert, and the window it protects is a chain of calls across several files (read the claim, list processes, take the lock, re-read the claim, unlink, create). One read seam cannot put a second contender at every point of that chain.

Use an interleaving harness instead:

1. Run each contender's real function in its own `worker_thread`. Its `fsImpl` is a `Proxy` over the real `fs` that stops before every call (and its injected `listProcesses` before every listing) on an `Atomics.wait` until the test grants the next step, so the schedule alone decides the order.
2. Script the interleavings a reviewer names (two breakers of one old lock, a holder whose `now` lags, a claim replaced between the read and the lock) with per-worker `until`/`step`/`finish`.
3. Add a seeded pseudo-random walk over every claim state, lock state and contender count, with a crash injected at a random step in some runs (the crashed worker throws at its next call). It is deterministic per seed, so a red run reproduces.
4. Check one invariant function after every run instead of per-case expectations: at most one owner, no throw, the winner's claim in place, a held or unreadable claim untouched, exactly one owner when the claim was takeable and nothing crashed, no lock or marker file left behind. Put the run's call trace in the failure message.

`tests/bin-lib/lane/watcher.test.js` (`raceRuns`, `raceWorld`, `assertRace`, and "race: seeded interleavings of two and three watchers over every claim and lock state", 480 runs) is the worked example. The go-red rule above still applies: delete one guard (the re-read of the claim under the takeover lock, the nonce check before a lock is removed), and the scripted or seeded run that covers it must fail.

## Anti-patterns

| Pattern | Why it fails |
|---|---|
| Asserting two spawned children get distinct numbers and calling that the lock test | Serial execution also yields distinct numbers; the test passes without the lock |
| Hand-writing a held lock directory (its `.owner` file included) to test the refusal | Couples the test to `file-lock.js`'s on-disk layout, and proves only the refusal path, not that the read-modify-write sits inside the lock. Hold it with `acquireLock(lockPath, { waitMs: 0 })` and release it with `releaseLock(held)`, creating the parent first (with `waitMs: 0`, `acquireLock` gives up after creating a missing parent); pair it with the seam test. `tests/bin-lib/lane/queue.test.js`'s `holdLock` is the worked example |
| A seam that calls the second writer outside try/catch | The refusal throws out of the first call and the test never reaches its assertions |
| Testing a condition checked both before the lock and under it only with the state held still | The earlier check answers every such test; deleting the check under the lock leaves the suite green |
| Proving an exclusive-create claim with a takeover lock through one read seam or a few hand-picked orderings | The window spans several files and calls; only a gated per-call scheduler with seeded walks and crashes reaches the orderings that lose a claim |
