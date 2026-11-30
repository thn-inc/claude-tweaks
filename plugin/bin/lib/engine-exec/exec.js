'use strict';
// The engine's one place to start a process that is not a worker (#6384): `gh`, `git`, `security`, `sysctl`. Every
// engine process start other than lib/engine/worker.js goes through here, so tests inject one seam and one scan
// (tests/bin-lib/engine/spawn-scan.test.js) guards the rest. `run` never throws and never inherits the caller's stdin
// (a child that reads it sees an empty pipe, or `input`), and refuses a call with no explicit `env` object (TypeError, the
// one throw: a programming error, raised before anything starts). Separators such as `--` and `--end-of-options` are the
// caller's (gh-api-module-pattern).
//   run(file, args, { cwd, env, input, timeoutMs, maxBuffer })
//     -> { code: number | null, signal: string | null, stdout, stderr, error: string | null }
// `code` is the exit status (null when the process did not exit: not found, timed out, killed). `error` is null on a
// clean exit and otherwise one short word or phrase (ENOENT, ETIMEDOUT, "exited with 1", "killed by SIGTERM"); it
// never carries the command line, which can hold a claim's payload. `stderr` is captured on a failed call only.
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { GH_TIMEOUT_MS, GIT_TIMEOUT_MS } = require('../shared-primitives');

const OTHER_TIMEOUT_MS = 30000;
const MAX_BUFFER = 16 * 1024 * 1024;

function defaultTimeout(file) {
  const base = path.basename(String(file)).replace(/\.(exe|cmd)$/i, '');
  if (base === 'gh') return GH_TIMEOUT_MS;
  if (base === 'git') return GIT_TIMEOUT_MS;
  return OTHER_TIMEOUT_MS;
}

const text = (v) => (v === undefined || v === null ? '' : String(v));

function run(file, args, { cwd, env, input, timeoutMs, maxBuffer } = {}) {
  // No default environment: the engine's own carries ambient tokens, and a child must get only what its caller chose.
  // A programming error, so it throws before anything starts; every run-time failure is a returned value.
  if (env === null || typeof env !== 'object' || Array.isArray(env)) throw new TypeError(`exec.run needs an explicit env object for ${path.basename(String(file))}`);
  const opts = {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : defaultTimeout(file),
    maxBuffer: Number.isFinite(maxBuffer) && maxBuffer > 0 ? maxBuffer : MAX_BUFFER,
    windowsHide: true,
    input: input === undefined ? '' : input,
  };
  if (cwd) opts.cwd = cwd;
  opts.env = env;
  try {
    const stdout = execFileSync(file, args, opts);
    return { code: 0, signal: null, stdout: text(stdout), stderr: '', error: null };
  } catch (e) {
    const code = e && typeof e.status === 'number' ? e.status : null;
    const signal = e && e.signal ? String(e.signal) : null;
    let error;
    if (e && e.code) error = String(e.code);
    else if (signal) error = `killed by ${signal}`;
    else if (code !== null) error = `exited with ${code}`;
    else error = 'failed to run';
    return { code, signal, stdout: text(e && e.stdout), stderr: text(e && e.stderr), error };
  }
}

module.exports = { run };
