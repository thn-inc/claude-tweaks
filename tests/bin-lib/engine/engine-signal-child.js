'use strict';
// The child of engine-signal.test.js: the real command with its real signal handlers, over engine-world.js's fakes. It blocks
// the whole process in the phase named on its command line, as a synchronous git call does, after writing `ready`; the test
// sends the signal then. argv: {where} (clone | push | test | review | token) {git: dies | survives | closed} {the file the test writes once it has sent the signal}. At the end it prints one JSON line of what the run left.
// `closed`: the run writes to this process's own standard output, which the test closes, and the JSON line goes to a file beside `sent`.
const fs = require('node:fs');
const path = require('node:path');
const engine = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'engine.js'));
const { world, cardText, goodIssue } = require('./engine-world');

const [where, git, sentFile] = process.argv.slice(2);
const w = world({ after: () => {} }, where === 'token' ? { hub: true } : {}); // `token`: the hub chosen and no token for the repository: the child waits for it with the real sleep, signal handlers and clock that never reaches 90 s
w.issues.set(8, goodIssue({ number: 8, title: 'Another thing' }));
for (let i = 0; i < 2; i++) w.queue.push({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'), card: cardText('done') });

if (process.env.ENGINE_TEST_KEEP) fs.writeFileSync(process.env.ENGINE_TEST_KEEP, JSON.stringify({ root: w.root, dir: w.dir })); // a test that kills this process hard finds what it left

let blocked = false;
// No event loop turn passes in here, however long it takes.
function block() {
  if (blocked) return false;
  blocked = true;
  fs.writeSync(1, 'ready\n');
  const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  for (let waited = 0; !fs.existsSync(sentFile) && waited < 45000; waited += 10) pause(10);
  pause(50); // the signal was sent before the file was made; a moment for it to reach this process
  return true;
}
const exec = (file, args, o) => {
  if (file === 'git' && args[0] === 'remote') return { code: 0, signal: null, stdout: 'https://github.com/acme/widgets.git\n', stderr: '', error: null };
  if (file === 'git' && args.includes(where) && block() && git === 'dies') return { code: null, signal: 'SIGINT', stdout: '', stderr: '', error: 'killed by SIGINT' };
  return w.exec(file, args, o);
};
w.testQueue.push({ act: () => { if (where === 'test') block(); } });
w.reviewQueue.push({ act: () => { if (where === 'review') block(); } });

const lines = [];
engine.run(['once', '#7', '#8'], {
  ...engine.realDeps, makePicker: null, exec, stdout: git === 'closed' ? engine.realDeps.stdout : (text) => { lines.push(text); if (where === 'token' && text.includes('waiting for a GitHub token')) fs.writeSync(1, 'ready\n'); }, cwd: () => w.root,
  env: { PATH: process.env.PATH, HOME: w.home, CLAUDE_TWEAKS_ENGINE_DIR: w.dir },
  createGithub: () => w.github, bootId: 'boot-A', alive: () => false, now: () => new Date(w.now),
  launchWorker: w.launch, runTestCommand: w.testRunner, workerDeps: w.workerDeps, machine: 'machine-a',
}).then((code) => {
  const cp = fs.existsSync(path.join(w.itemDir, 'checkpoint.json')) ? w.cp() : null;
  const line = `${JSON.stringify({
    code, lines, launches: w.launches.length, kinds: w.events().map((e) => e.kind), triedEight: w.reads.includes('issue 8'),
    engine: cp && cp.engine, reviewed: Boolean(cp && cp.reviewed), last: cp && cp.last, lock: fs.existsSync(path.join(w.dir, 'lock')),
  })}\n`;
  if (git === 'closed') fs.writeFileSync(`${sentFile}.result`, line); else fs.writeSync(1, line);
  fs.rmSync(w.root, { recursive: true, force: true });
  process.exitCode = code;
});
