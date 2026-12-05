'use strict';
// What a trivial sandbox-exec run says about the machine (#6383): 'works', or 'inside' when it is refused because
// this process is already sandboxed. Any other failure is an error: a test must not skip for a reason it did not check.
// Shared by tests/bin-lib/engine/worker.test.js (the classifier's own test) and worker.macos.test.js (the live probe).
function classifyProbe({ status, stderr = '', error = null }) {
  if (!error && status === 0) return 'works';
  if (!error && status !== 0 && /sandbox_apply: Operation not permitted/.test(stderr)) return 'inside';
  throw new Error(`sandbox-exec failed in an unexpected way: ${error ? error.message : `exit ${status}: ${stderr.trim()}`}`);
}

module.exports = { classifyProbe };
