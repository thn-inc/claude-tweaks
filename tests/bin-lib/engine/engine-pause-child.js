'use strict';
// The child of the real-process case in pause.test.js (#6388, Task 3): the real command with its real timers and signal
// handlers over engine-world.js's fakes. Its worker writes `ready` to standard output and then waits for its abort (at most
// 10 seconds), with the event loop free as during a real worker; the parent types `engine pause --now` against the folder
// named in ENGINE_TEST_KEEP. At the end it prints one JSON line of what the run left.
const fs = require('node:fs');
const path = require('node:path');
const engine = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'engine.js'));
const { world } = require('./engine-world');

const w = world({ after: () => {} });
fs.writeFileSync(process.env.ENGINE_TEST_KEEP, JSON.stringify({ root: w.root, dir: w.dir }));

const launchWorker = async (o) => {
  fs.writeSync(1, 'ready\n');
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 10000);
    o.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
  w.queue.push({ outcome: 'interrupted', reason: o.signal.aborted ? o.signal.reason : 'timeout', tokens: 321 });
  return w.launch(o);
};

const lines = [];
engine.run(['once', '#7'], {
  ...engine.realDeps, makePicker: null, stdout: (text) => lines.push(text), cwd: () => w.root,
  env: { PATH: process.env.PATH, HOME: w.home, CLAUDE_TWEAKS_ENGINE_DIR: w.dir },
  exec: (file, args, o) => (file === 'git' && args[0] === 'remote' ? { code: 0, signal: null, stdout: 'https://github.com/acme/widgets.git\n', stderr: '', error: null } : w.exec(file, args, o)),
  createGithub: () => w.github, bootId: 'boot-A', now: () => new Date(w.now), pausePollMs: 50,
  launchWorker, runTestCommand: w.testRunner, workerDeps: w.workerDeps, machine: 'machine-a',
}).then((code) => {
  const events = w.events().map((e) => ({ kind: e.kind, reason: e.reason || null }));
  fs.writeSync(1, `${JSON.stringify({ code, lines, events, lock: fs.existsSync(path.join(w.dir, 'lock')) })}\n`);
  process.exitCode = code;
});
