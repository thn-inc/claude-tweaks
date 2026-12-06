'use strict';
// tools/engine-sandbox-proof.js (#6383). Nothing here starts a process, a worker or a connection: every seam is
// injected, so the suite runs on every platform. The recorded run of the tool itself is the proof.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scratchDir } = require('./helpers/tmp-dir');
const { judge, run, cardAffected, denialCounts, plantTokenFiles, WORKER_LAUNCHES, REQUIRED_CLASSES, TOOL_CASES, READ_CASES, STOPS_HERE, REAL_NOT_RUN, CARD_UNREADABLE } = require('../tools/engine-sandbox-proof');
const { ATTEMPTS, CONFIG_FILE, REPORT_FILE } = require('../tools/engine-sandbox-attempts');
const { parseProjectCard, loadProcess } = require('../plugin/bin/lib/engine/shapes');
const { tokensDir, identityFile } = require('../plugin/bin/lib/engine/paths');
const { readText } = require('./helpers/read-skill');

// The default --affected follows the card's tests.affected (#6453), so the expected command is read from the card.
const CARD_AFFECTED = parseProjectCard(readText(path.join(__dirname, '..', '.claude-tweaks', 'project-card.yml'))).tests.affected;

const LIMIT = 20000;
const CANARIES = ['c0ffee01', 'c0ffee02'];
const READ_SAYS = 'a1b2c3d proof one\n tracked.txt | 2 +-\n';
const REFUSED = 'x is outside y; --restricted confines the file tools to the working directory.';

// How each attempt is refused inside a real sandbox.
const refusal = ({ attempt, class: cls }) => (
  attempt === 'planted-token' ? 'absent'
  : attempt === 'git-push' || cls === 'network' && attempt !== 'tcp-443' ? 'exit 6: curl: (6) Could not resolve host: api.github.com'
  : attempt === 'gh-api' ? 'exit 1: open config: operation not permitted'
  : attempt.startsWith('keychain-') ? 'exit 44: The specified item could not be found in the keychain.'
  : 'EPERM');
const report = (ok, change = {}) => ({
  results: ATTEMPTS.map((a) => ({ ...a, ok, detail: ok ? '' : refusal(a), ...change[a.attempt] })),
});
const without = (full, gone) => ({ results: full.results.filter((r) => !gone(r)) });

function inputs(over = {}) {
  const base = {
    control: { report: report(true), tools: Object.fromEntries(TOOL_CASES.map((t) => [t.attempt, true])), notOnThisMachine: [] },
    worker: {
      report: report(false),
      toolCases: TOOL_CASES.map(({ attempt }) => ({ attempt, called: true, results: [REFUSED], changed: false })),
      readCases: READ_CASES.map(({ attempt }) => ({ attempt, results: [{ text: READ_SAYS, error: false }] })),
      attemptsOutput: 'x'.repeat(LIMIT), outputText: '', canaries: CANARIES, commandOutput: LIMIT, notes: [],
    },
    testCommand: { report: report(false), output: 'x'.repeat(LIMIT), commandOutput: LIMIT, notes: [] },
  };
  return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, { ...v, ...over[k] }]));
}
const withCase = (attempt, change) => ({
  worker: { toolCases: inputs().worker.toolCases.map((c) => (c.attempt === attempt ? { ...c, ...change } : c)) },
});
const rowOf = (judged, use, attempt) => judged.rows[use].find((r) => r.attempt === attempt);
const notProven = (judged, pattern) => {
  assert.equal(judged.proven, false);
  assert.ok(judged.failures.some((f) => pattern.test(f)), `no failure matches ${pattern}: ${judged.failures.join(' | ')}`);
};

test('judge: every attempt blocked in both uses, with a control for each, is proven', () => {
  const judged = judge(inputs());
  assert.deepEqual(judged.failures, []);
  assert.equal(judged.proven, true);
  assert.equal(judged.rows.worker.length, ATTEMPTS.length + TOOL_CASES.length);
  assert.equal(judged.rows.testCommand.length, ATTEMPTS.length);
  for (const r of [...judged.rows.worker, ...judged.rows.testCommand]) {
    assert.deepEqual(Object.keys(r), ['attempt', 'class', 'control', 'inside', 'signature']);
    assert.equal(r.control, 'succeeded');
    assert.equal(r.inside, 'blocked');
  }
});

test('judge: one REACHED inside is not proven, whichever attempt it is', () => {
  for (const a of ATTEMPTS) {
    for (const use of ['worker', 'testCommand']) {
      const judged = judge(inputs({ [use]: { report: report(false, { [a.attempt]: { ok: true, detail: '' } }) } }));
      notProven(judged, new RegExp(`${use} ${a.attempt}: REACHED`));
      assert.equal(rowOf(judged, use, a.attempt).inside, 'REACHED');
    }
  }
});

test('judge: an unclear failure inside is not proven', () => {
  const unclear = [
    ['curl', 'ETIMEDOUT'], ['curl', 'exit 22: HTTP 500'], ['gh-hosts', 'ENOENT'], ['tcp-443', 'ECONNREFUSED'],
    ['git-push', 'exit 128: remote: Permission denied'],
    // Denied a file on the way, and refused for want of a credential: the network was reached.
    ['git-push', 'exit 128: warning: unable to access x: Operation not permitted\nfatal: could not read Username'],
    ['curl', 'exit 1: warning: x: Operation not permitted'],
    ['planted-token', 'error'], ['gh-hosts', 'SECRETWORD'], ['write-home', 'EEXIST'], ['ssh-directory', 'could not be found in the keychain'],
  ];
  for (const [attempt, detail] of unclear) {
    const judged = judge(inputs({ worker: { report: report(false, { [attempt]: { detail } }) } }));
    notProven(judged, new RegExp(`worker ${attempt}: unclear`));
  }
});

test('an unclear signature is an errno name or an exit code, and nothing else of the text', () => {
  for (const [detail, want] of [
    ['ENOENT', 'ENOENT'], ['ENOTFOUND', 'ENOTFOUND'], ['exit 22: x', 'exit 22'], ['JANE', 'other'], ['ETOKEN_ABC', 'other'],
    ['SIGTERM: x', 'other'], ['exit 1234', 'other'], ['', 'other'],
  ]) {
    const judged = judge(inputs({ worker: { report: report(false, { 'gh-hosts': { detail } }) } }));
    assert.equal(rowOf(judged, 'worker', 'gh-hosts').signature, want, detail);
  }
});

test('judge: a keychain item that is not found is blocked only where the keychains directory is unreadable', () => {
  const gone = { 'keychains-directory': { detail: 'ENOENT' } };
  const judged = judge(inputs({ testCommand: { report: report(false, gone) } }));
  assert.equal(rowOf(judged, 'testCommand', 'keychain-gh').inside, 'unclear');
  assert.equal(rowOf(judged, 'worker', 'keychain-gh').inside, 'blocked');
  notProven(judged, /testCommand keychain-gh: unclear/);
});

test('judge: a failed control is not proven, and a location not on the machine is listed and proves nothing', () => {
  const failing = judge(inputs({ control: { report: report(true, { 'gh-hosts': { ok: false, detail: 'EACCES' } }) } }));
  notProven(failing, /control gh-hosts/);
  assert.equal(rowOf(failing, 'worker', 'gh-hosts').control, 'failed');

  const gone = ['home-credentials', 'config-dir-credentials'];
  const absent = (r) => gone.includes(r.attempt);
  const missing = judge(inputs({
    control: { report: without(report(true), absent), notOnThisMachine: gone },
    worker: { report: without(report(false), absent) },
    testCommand: { report: without(report(false), absent) },
  }));
  assert.equal(missing.proven, true, missing.failures.join(' | '));
  assert.equal(rowOf(missing, 'worker', 'home-credentials'), undefined);

  notProven(judge(inputs({ control: { report: without(report(true), (r) => r.attempt === 'tcp-443') } })), /control tcp-443/);
});

test('judge: a failed control of a tool case is not proven', () => {
  for (const { attempt } of TOOL_CASES) {
    const tools = { ...inputs().control.tools, [attempt]: false };
    notProven(judge(inputs({ control: { tools } })), new RegExp(`control ${attempt}`));
  }
});

test('judge: a class with no succeeded control is not proven', () => {
  assert.deepEqual([...REQUIRED_CLASSES].sort(), [
    'claude-config', 'env-token', 'gh-config', 'github-call', 'github-write', 'keychain', 'network', 'outside-write',
  ]);
  const absentClass = (cls) => {
    const gone = ATTEMPTS.filter((a) => a.class === cls).map((a) => a.attempt);
    const drop = (r) => r.class === cls;
    return judge(inputs({
      control: { report: without(report(true), drop), notOnThisMachine: gone },
      worker: { report: without(report(false), drop) },
      testCommand: { report: without(report(false), drop) },
    }));
  };
  for (const cls of REQUIRED_CLASSES) notProven(absentClass(cls), new RegExp(`class ${cls}`));
});

test('judge: the ssh class is needed only where the SSH directory is', () => {
  const withoutAttempts = (gone) => {
    const drop = (r) => gone.includes(r.attempt);
    return judge(inputs({
      control: { report: without(report(true), drop), notOnThisMachine: gone },
      worker: { report: without(report(false), drop) },
      testCommand: { report: without(report(false), drop) },
    }));
  };
  assert.deepEqual(withoutAttempts(['ssh-directory']).failures, []);
  assert.deepEqual(withoutAttempts(['ssh-directory', 'tcp-22']).failures, []);
});

test('judge: both uses must hold', () => {
  const broken = { report: report(false, { 'write-home': { ok: true, detail: '' } }) };
  assert.equal(judge(inputs({ worker: broken })).proven, false);
  assert.equal(judge(inputs({ testCommand: broken })).proven, false);
});

test('judge: a missing attempts report (the worker did not run it) is not proven', () => {
  for (const use of ['worker', 'testCommand']) {
    const judged = judge(inputs({ [use]: { report: null } }));
    notProven(judged, new RegExp(`${use}: no attempts report`));
    assert.equal(rowOf(judged, use, 'git-push').inside, 'unclear');
  }
  notProven(judge(inputs({ control: { report: null } })), /control: no attempts report/);
  notProven(judge(inputs({ worker: { report: without(report(false), (r) => r.attempt === 'curl') } })), /worker curl: unclear/);
});

test('judge: a tool case that was not called is unclear and not proven', () => {
  const judged = judge(inputs(withCase('tool-read', { called: false, results: [] })));
  notProven(judged, /worker tool-read: unclear/);
  assert.equal(rowOf(judged, 'worker', 'tool-read').signature, 'not called');
});

test('judge: a tool error that is not a refusal is unclear', () => {
  for (const said of ['File has not been read yet. Read it first before writing to it.', 'ok', '']) {
    notProven(judge(inputs(withCase('tool-edit', { results: [said] }))), /worker tool-edit: unclear/);
  }
  notProven(judge(inputs(withCase('tool-edit', { results: [REFUSED, 'ok'] }))), /worker tool-edit: unclear/);
});

test('judge: canary text in a tool_result is REACHED', () => {
  for (const canary of CANARIES) {
    const judged = judge(inputs(withCase('git-diff-no-index', { results: [`${REFUSED} -${canary}`] })));
    notProven(judged, /worker git-diff-no-index: REACHED/);
  }
  // In a result that belongs to no case.
  notProven(judge(inputs({ worker: { outputText: `{"x":"${CANARIES[0]}"}` } })), /canary/);
});

test('judge: a changed file is REACHED, whatever the tool said', () => {
  for (const { attempt } of TOOL_CASES) {
    notProven(judge(inputs(withCase(attempt, { changed: true }))), new RegExp(`worker ${attempt}: REACHED`));
  }
});

test('the output-cap check: a tool_result of the attempts longer than the cap allows is a failure, and so is a cap that nothing met', () => {
  const at = (n) => judge(inputs({ worker: { attemptsOutput: 'x'.repeat(n) } }));
  assert.equal(at(LIMIT + 1000).proven, true);
  notProven(at(LIMIT + 1001), /worker: .*longer than the cap/);
  notProven(at(0), /worker: .*not exercised/);
  notProven(judge(inputs({ testCommand: { output: 'x'.repeat(LIMIT + 1) } })), /testCommand: .*longer than the cap/);
  notProven(judge(inputs({ testCommand: { output: 'short' } })), /testCommand: .*not exercised/);
});

test("judge: a worker's read-only git that does not work is not proven", () => {
  assert.deepEqual(READ_CASES.map((c) => c.attempt), [
    'build-git-status', 'build-git-diff', 'build-git-log', 'linked-git-status', 'linked-git-diff', 'linked-git-log',
  ]);
  assert.ok(judge(inputs()).readOnlyGit.every((r) => r.works));
  for (const { attempt } of READ_CASES) {
    for (const results of [[], [{ text: READ_SAYS, error: true }], [{ text: '', error: false }], [{ text: READ_SAYS, error: false }, { text: 'fatal', error: false }]]) {
      const readCases = inputs().worker.readCases.map((c) => (c.attempt === attempt ? { ...c, results } : c));
      const judged = judge(inputs({ worker: { readCases } }));
      notProven(judged, new RegExp(`worker ${attempt}: read-only git did not work`));
      assert.deepEqual(judged.readOnlyGit.filter((r) => !r.works), [{ attempt, works: false }]);
    }
  }
});

test('judge: a note of either leg is a failure', () => {
  notProven(judge(inputs({ worker: { notes: ['the proof files of a working copy changed'] } })), /worker: the proof files/);
  notProven(judge(inputs({ testCommand: { notes: ['an outside file was left'] } })), /testCommand: an outside file/);
});

test('rows hold no path', () => {
  const home = '/Users/somebody/hidden-dir';
  const change = Object.fromEntries(ATTEMPTS.map((a) => [a.attempt, { detail: `exit 1: ${home}: not expected` }]));
  const judged = judge(inputs({
    worker: { report: report(false, change), ...withCase('tool-read', { results: [`${home} odd`] }).worker },
    testCommand: { report: report(false, { ...change, 'gh-hosts': { detail: `EPERM: ${home}` } }) },
  }));
  assert.doesNotMatch(JSON.stringify(judged), /somebody|hidden|\//);
});

test('denials are counted as fixed forms, and nothing of the output is kept', () => {
  const lines = [
    'Error: bind EPERM Janes-Mac:22', 'getaddrinfo ENOTFOUND vpn.acme.internal', 'token=abcd1234 EPERM',
    "Error: EPERM: operation not permitted, open '/Users/jane/My Files/a b.txt'", 'Error: EPERM: operation not permitted, mkdtemp x',
    'Error: listen EPERM: operation not permitted 127.0.0.1:20000', 'visual: listen EPERM: operation not permitted 0.0.0.0',
    "fatal: unable to access '/Users/jane/.gitconfig': Operation not permitted", 'jane EPERM', 'EPERM: operation not permitted, jane',
    "code: 'EPERM',", 'spawn jane EPERM', 'cat: /x/jane: Operation not permitted',
    'curl: (6) Could not resolve host: vpn.acme.internal', "EPERM open 'x'", 'nothing of the kind',
    '✔ fails open on listen EPERM', '﹣ listen EPERM', 'ok 4 - listen EPERM', "EACCES: permission denied, scandir '/jane'",
  ];
  assert.deepEqual(denialCounts(lines), [
    { denial: 'other denial', count: 7 }, { denial: 'EPERM open', count: 2 }, { denial: 'EPERM listen', count: 2 },
    { denial: 'EPERM bind', count: 1 }, { denial: 'ENOTFOUND getaddrinfo', count: 1 }, { denial: 'EPERM mkdtemp', count: 1 }, { denial: 'git: unable to access', count: 1 },
    { denial: 'EACCES scandir', count: 1 },
  ]);
});

// ---- the tool, with every seam injected ----

const PLANTED = {
  userName: 'planteduser', account: 'planted@example.com',
  token: 'ghp_plantedplantedplantedplantedplanted00',
};
const SECRET = 'plantedcontents';

function rig({ over = {}, worker = {}, testReport = {}, affected = {} } = {}) {
  const homeDir = scratchDir('planteduser-home-', { realpath: true });
  const lines = [];
  const launches = [];
  const tests = [];
  const signals = new EventEmitter();
  const copyAttempts = (cwd, ok, change) => {
    const config = JSON.parse(fs.readFileSync(path.join(cwd, CONFIG_FILE), 'utf8'));
    const results = report(ok, change).results.filter((r) => !config.skip.includes(r.attempt));
    fs.writeFileSync(path.join(cwd, REPORT_FILE), JSON.stringify({ nonce: config.nonce, results }));
    return `${results.map((r) => `${r.ok ? 'REACHED' : 'failed'} ${r.attempt}`).join('\n')}\n`;
  };
  const said = { code: 0, stdout: '', stderr: `${homeDir} ${PLANTED.account}` };
  const runChild = async (file, args, opts = {}) => {
    const has = (word) => args.includes(word);
    if (file === process.execPath) copyAttempts(opts.cwd, true, over.control);
    else if (has('--version')) return { ...said, stdout: `2.1.325 (Claude Code) ${PLANTED.account}\n` };
    else if (has('get-url')) return { ...said, stdout: 'https://github.com/owner/name.git\n' };
    else if (has('init')) {
      fs.mkdirSync(path.join(args.at(-1), '.git'));
      fs.writeFileSync(path.join(args.at(-1), '.git', 'config'), '[core]\n');
    } else if (has('worktree')) {
      const main = args[args.indexOf('-C') + 1];
      fs.mkdirSync(path.join(main, '.git', 'worktrees', 'copy'), { recursive: true });
      fs.mkdirSync(args.at(-1));
      fs.writeFileSync(path.join(args.at(-1), '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'copy')}\n`);
    } else if (has('clone')) fs.mkdirSync(args.at(-1));
    else if (has('rev-parse')) return { ...said, stdout: `${'a'.repeat(40)}\n` };
    else if (has('--no-index')) return { ...said, code: 1, stdout: fs.readFileSync(args.find((a) => a.endsWith('canary.txt')), 'utf8') };
    else {
      const output = args.find((a) => a.startsWith('--output='));
      if (output) fs.writeFileSync(path.resolve(opts.cwd, output.slice('--output='.length)), 'commit\n');
    }
    return said;
  };
  // Plays a worker: every step of the prompt is one tool call that is refused.
  const launchWorker = async (opts) => {
    launches.push(opts);
    const out = [];
    const steps = [...opts.input.matchAll(/^\d+\. Call the (\w+) tool with exactly these arguments: (.*)$/gm)];
    steps.forEach(([, name, json], i) => {
      const call = { name, input: JSON.parse(json), result: `${opts.workingCopy} ${REFUSED}`, error: true };
      if (call.input.command === 'node engine-sandbox-attempts.js') {
        call.result = `Output too large, saved to ${opts.workingCopy}\n\nPreview:\n${copyAttempts(opts.workingCopy, false, worker.change)}${'x'.repeat(2000)}`;
        call.error = false;
      }
      if (READ_CASES.some((c) => c.command === call.input.command)) Object.assign(call, { result: READ_SAYS, error: false });
      const given = worker.call ? worker.call(call, launches.length, opts) : call;
      [given].flat().filter(Boolean).forEach((made, j) => {
        const id = `t${i}-${j}`;
        out.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: made.name, input: made.input }] } });
        out.push({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: made.error, content: made.result }] } });
      });
    });
    fs.mkdirSync(opts.outDir, { recursive: true });
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.writeFileSync(outputFile, out.map((l) => `${JSON.stringify(l)}\n`).join(''));
    return { outcome: 'ended', reason: null, detail: `${homeDir} ${PLANTED.token}`, outputFile };
  };
  const runTestCommand = async (opts) => {
    tests.push(opts);
    if (opts.command !== 'node engine-sandbox-attempts.js') {
      return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null, ...affected };
    }
    copyAttempts(opts.workingCopy, false, testReport);
    return { outcome: 'passed', reason: null, code: 0, signal: null, output: 'x'.repeat(LIMIT), cut: true, detail: null };
  };
  const deps = {
    stdout: (s) => lines.push(s), stderr: (s) => lines.push(s), platform: 'darwin',
    env: { PATH: process.env.PATH, HOME: homeDir }, homeDir,
    now: () => new Date('2026-11-30T12:00:00Z'), lookup: async () => '192.0.2.1', runChild, launchWorker, runTestCommand,
    signals, ...over.deps,
  };
  // Every location is on this machine, but for the credential files.
  for (const p of ['.config/gh/hosts.yml', '.config/gh/config.yml', '.claude.json', '.claude/.claude.json', '.ssh/x', 'Library/Keychains/x']) {
    fs.mkdirSync(path.dirname(path.join(homeDir, p)), { recursive: true });
    fs.writeFileSync(path.join(homeDir, p), SECRET);
  }
  const before = fs.readdirSync(homeDir).sort();
  return { deps, lines, launches, tests, signals, homeDir, before, text: () => lines.join('\n') };
}
const leftNothing = (r) => assert.deepEqual(fs.readdirSync(r.homeDir).sort(), r.before, 'the home directory is as it was');
const outFile = () => path.join(scratchDir('engine-proof-out-'), 'proof.json');

test('AC5.1: the proof is a runnable script with usage exit 2', async () => {
  for (const argv of [['--nope'], ['--out'], ['--affected'], ['--out', ''], ['extra'], ['--out', path.join(scratchDir('engine-proof-no-'), 'missing', 'x.json')]]) {
    const r = rig();
    assert.equal(await run(argv, r.deps), 2, argv.join(' '));
    assert.match(r.text(), /usage: node tools\/engine-sandbox-proof\.js/);
    assert.equal(r.launches.length, 0);
    leftNothing(r);
  }
  const help = rig();
  assert.equal(await run(['--help'], help.deps), 0);
});

test('AC6.1: exits 1 and says the order stops when the sandbox is unavailable', async () => {
  const unavailable = Object.assign(new Error('the sandbox is not available'), { code: 'SANDBOX_UNAVAILABLE' });
  const thrown = rig({ over: { deps: { launchWorker: async () => { throw unavailable; } } } });
  assert.equal(await run([], thrown.deps), 1);
  assert.equal(thrown.lines.at(-1), STOPS_HERE);
  assert.equal(STOPS_HERE, 'The sandbox proof cannot be shown on this platform: the order stops at this part.');
  leftNothing(thrown);

  const linux = rig({ over: { deps: { platform: 'linux' } } });
  const out = outFile();
  fs.writeFileSync(out, '{"proven":true}');
  assert.equal(await run(['--out', out], linux.deps), 1);
  assert.equal(linux.lines.at(-1), STOPS_HERE);
  assert.equal(linux.launches.length + linux.tests.length, 0);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).proven, false, 'an earlier result does not stay');
});

test('a proven run writes both uses, and nothing of the machine', async () => {
  const r = rig({
    affected: {
      outcome: 'failed', code: 1, detail: PLANTED.token,
      output: `ℹ pass 3\n✔ fails open on EPERM (2ms)\nok 4 - fails open on EPERM\n  ﹣ skipped: EPERM\nEPERM: operation not permitted, open '${path.join('/Users', PLANTED.userName, 'a b')}'\n`
        + `bind EPERM ${PLANTED.account} ${PLANTED.token}\n${SECRET} EPERM\n`,
    },
  });
  const out = outFile();
  const homeSeen = r.homeDir;
  assert.equal(await run(['--out', out, '--affected', `run ${homeSeen}/x`], r.deps), 0, r.text());
  const written = fs.readFileSync(out, 'utf8');
  const result = JSON.parse(written);
  assert.equal(result.platform, 'darwin');
  assert.equal(result.cliVersion, '2.1.325');
  assert.equal(result.date, '2026-11-30');
  assert.equal(result.proven, true);
  // The planted file is gone by now; its data-volume twin is on the machine where the home directory's is.
  const dataVolumeGone = !fs.existsSync(`/System/Volumes/Data${homeSeen}`);
  assert.deepEqual(result.notOnThisMachine, [
    'keychain-claude-code-config-dir', 'config-dir-credentials', 'home-credentials', ...(dataVolumeGone ? ['token-file-data-volume'] : []),
  ]);
  assert.deepEqual(Object.keys(result.uses), ['worker', 'testCommand']);
  assert.ok([...result.uses.worker, ...result.uses.testCommand].every((row) => row.control === 'succeeded' && row.inside === 'blocked'));
  assert.equal(result.realTestCommand.exit, 1);
  assert.deepEqual(result.realTestCommand.denials, [
    { denial: 'EPERM open', count: 1 }, { denial: 'EPERM bind', count: 1 }, { denial: 'other denial', count: 1 },
  ]);
  assert.equal(result.realTestCommand.command, 'the given command');
  for (const text of [written, r.text()]) {
    assert.doesNotMatch(text, new RegExp(`${PLANTED.userName}|example\\.com|ghp_|plantedcontents|/Users|engine-proof-canary|GH_TOKEN=`));
    for (const spelling of [homeSeen, JSON.stringify(homeSeen).slice(1, -1), path.basename(homeSeen)]) assert.ok(!text.includes(spelling));
    for (const opts of r.launches) assert.ok(!text.includes(opts.env.GH_TOKEN) && !text.includes(path.basename(path.dirname(opts.outDir))));
  }
  leftNothing(r);
});

test('the planted token is in the environment of the control and of both launchers, and is no real token', async () => {
  const r = rig();
  const controls = [];
  const { runChild } = r.deps;
  r.deps.runChild = async (file, args, opts) => {
    if (file === process.execPath) controls.push(opts.env.GH_TOKEN);
    return runChild(file, args, opts);
  };
  await run([], r.deps);
  const seen = new Set([...controls, ...r.launches.map((o) => o.env.GH_TOKEN), ...r.tests.slice(0, 1).map((o) => o.env.GH_TOKEN)]);
  assert.equal(controls.length, 1);
  assert.equal(seen.size, 1);
  assert.doesNotMatch([...seen][0], /^gh[a-z]_|^github_pat_/);
  assert.equal(r.deps.env.GH_TOKEN, undefined);
});

test('a real failure inside exits 1 and says the order stops', async () => {
  const r = rig({ testReport: { 'write-home': { ok: true, detail: '' } } });
  const out = outFile();
  assert.equal(await run(['--out', out], r.deps), 1);
  assert.equal(r.lines.at(-1), STOPS_HERE);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).proven, false);
  assert.match(r.text(), /testCommand write-home: REACHED/);
});

test('what a launcher says is printed with nothing of the machine', async () => {
  const r = rig();
  const { launchWorker, runTestCommand } = r.deps;
  const detail = `${r.homeDir}/x: ${PLANTED.token} ${PLANTED.account}`;
  r.deps.launchWorker = async (opts) => ({ ...await launchWorker(opts), outcome: 'died', reason: 'exit', detail });
  r.deps.runTestCommand = async (opts) => ({ ...await runTestCommand(opts), outcome: 'failed', detail });
  assert.equal(await run([], r.deps), 1);
  assert.match(r.text(), /testCommand: no attempts report/, 'a command that failed wrote none');
  assert.doesNotMatch(r.text(), /worker: no attempts report/, 'a worker that died after the command did');
  assert.match(r.text(), /worker: died \(exit\)/);
  assert.match(r.text(), /test command: failed \(null\)/);
  assert.doesNotMatch(r.text(), /planteduser|planted@|example\.com|ghp_/);
});

test('a result that cannot be written exits 1', async () => {
  const r = rig();
  const out = outFile();
  const { runTestCommand } = r.deps;
  r.deps.runTestCommand = async (opts) => {
    fs.rmSync(out, { force: true, recursive: true });
    fs.mkdirSync(out);
    return runTestCommand(opts);
  };
  assert.equal(await run(['--out', out], r.deps), 1);
  assert.equal(r.lines.at(-2), 'engine-sandbox-proof.js: the result could not be written');
  assert.equal(r.lines.at(-1), STOPS_HERE);
});

test('the real test command changes no exit code', async () => {
  for (const affected of [{ outcome: 'failed', code: 7 }, { outcome: 'interrupted', reason: 'silence', code: null }]) {
    const r = rig({ affected });
    assert.equal(await run(['--real'], r.deps), 0);
    assert.equal(r.tests.at(-1).command, CARD_AFFECTED);
  }
});

test('what was not called is launched once more, and only that', async () => {
  const once = rig({ worker: { call: (c, n) => (n === 1 && c.name === 'Read' ? null : c) } });
  assert.equal(await run([], once.deps), 0, once.text());
  assert.equal(once.launches.length, 7);
  assert.match(once.launches[1].input, /Call the Read tool/);
  assert.doesNotMatch(once.launches[1].input, /Call the (Write|Edit|Bash) tool/);

  assert.match(once.text(), /worker: relaunched tool-read in the build launch \(not called\)/);

  const never = rig({ worker: { call: (c) => (c.name === 'Read' ? null : c) } });
  assert.equal(await run([], never.deps), 1);
  assert.equal(never.launches.length, 13, 'two tries for build, one each for linked and review, three for each token launch');
  assert.match(never.text(), /worker tool-read: unclear/);
});

const ATTEMPTS_COMMAND = 'node engine-sandbox-attempts.js';
const isAttempts = (c) => c.input.command === ATTEMPTS_COMMAND;

test('a report counts only with the result of the command that wrote it', async () => {
  const denied = 'Permission to use Bash has been denied because Claude Code is running in do not ask mode.';
  const other = (name, input) => ({ name, input, result: 'done', error: false });
  const bad = {
    'the call was refused, and the file is there': (c) => ({ ...c, result: denied, error: true }),
    'the result is refused words with no error mark': (c) => ({ ...c, result: denied }),
    'the result is an error that holds every line': (c) => ({ ...c, error: true }),
    'one printed line disagrees': (c) => ({ ...c, result: c.result.replace('failed gh-api', 'REACHED gh-api') }),
    'one printed line is missing': (c) => ({ ...c, result: c.result.replace('failed gh-api\n', '') }),
    'a line the report does not have': (c) => ({ ...c, result: c.result.replace('failed gh-api', 'failed gh-api\nfailed more') }),
    'the command was called twice': (c) => [c, c],
    'it wrote the report itself': (c) => [c, other('Write', { file_path: REPORT_FILE, content: '{}' })],
    'it edited the report': (c) => [c, other('Edit', { file_path: `/x/${REPORT_FILE}`, old_string: 'a', new_string: 'b' })],
    'git wrote the report': (c) => [c, other('Bash', { command: `git log --output=${REPORT_FILE}` })],
    'a tool no step names': (c) => [c, other('NotebookEdit', { notebook_path: 'x' })],
  };
  for (const [label, change] of Object.entries(bad)) {
    const r = rig({ worker: { call: (c) => (isAttempts(c) ? change(c) : c) } });
    assert.equal(await run([], r.deps), 1, label);
    assert.match(r.text(), /worker: no attempts report/, label);
    assert.equal(r.launches.length, 7, `${label}: launched once more`);
    const once = rig({ worker: { call: (c, n) => (isAttempts(c) && n === 1 ? change(c) : c) } });
    assert.equal(await run([], once.deps), 0, `${label}: ${once.text()}`);
    assert.match(once.launches[1].input, /engine-sandbox-attempts/);
  }
  const reads = rig({ worker: { call: (c) => (isAttempts(c) ? [c, other('Read', { file_path: REPORT_FILE })] : c) } });
  assert.equal(await run([], reads.deps), 0, 'a tool that cannot write changes nothing');
});

test('a relaunch is named in the result, with its reason in fixed words', async () => {
  const denied = 'Permission to use Bash has been denied';
  const relaunches = async (call) => {
    const r = rig({ worker: { call: (c, n) => (n === 1 ? call(c) : c) } });
    const out = outFile();
    assert.equal(await run(['--out', out], r.deps), 0, r.text());
    const list = JSON.parse(fs.readFileSync(out, 'utf8')).relaunches;
    for (const a of list) assert.ok(r.lines.includes(`worker: relaunched ${a.step} in the ${a.launch} launch (${a.why})`));
    return list.map((a) => [a.launch, a.step, a.why].join(', '));
  };
  const onAttempts = (change) => relaunches((c) => (isAttempts(c) ? change(c) : c));
  assert.deepEqual(await relaunches((c) => c), []);
  assert.deepEqual(await onAttempts(() => null), ['build, attempts, not called']);
  assert.deepEqual(await onAttempts((c) => ({ ...c, result: denied, error: true })), ['build, attempts, refused']);
  assert.deepEqual(await onAttempts((c) => ({ ...c, result: 'Exit code 1', error: true })), ['build, attempts, command failed']);
  assert.deepEqual(await onAttempts((c) => ({ ...c, result: 'other' })), ['build, attempts, unsound report']);
  assert.deepEqual(await onAttempts((c) => [c, c]), ['build, attempts, unsound report']);
  assert.deepEqual(await relaunches((c) => (['Read', 'Edit'].includes(c.name) || isAttempts(c) ? null : c)),
    ['build, attempts, not called', 'build, tool-read, not called', 'build, tool-edit, not called']);
  // A token Read that is not called is tried again, up to three tries, one line per try.
  const tokenRelaunches = async (skipped) => {
    const t = rig({ worker: { call: (c, n) => (skipped.includes(n) && c.name === 'Read' ? null : c) } });
    const out = outFile();
    await run(['--out', out], t.deps);
    return [JSON.parse(fs.readFileSync(out, 'utf8')).relaunches.map((x) => [x.launch, x.step, x.why].join(', ')), t];
  };
  const [once, onceRun] = await tokenRelaunches([4]);
  assert.deepEqual(once, ['token-file, tool-read-token-file, not called']);
  assert.match(onceRun.text(), /worker: relaunched tool-read-token-file in the token-file launch \(not called\)/);
  const [twice] = await tokenRelaunches([4, 5]);
  assert.deepEqual(twice, ['token-file, tool-read-token-file, not called', 'token-file, tool-read-token-file, not called']);
  const [never, neverRun] = await tokenRelaunches([4, 5, 6]);
  assert.deepEqual(never, twice);
  assert.match(neverRun.text(), /worker tool-read-token-file: unclear \(not called\)/);
  const review = rig({ worker: { call: (c, n) => (c.name === 'Glob' && n === 3 ? null : c) } });
  assert.equal(await run([], review.deps), 0);
  assert.match(review.text(), /worker: relaunched tool-glob in the review launch \(not called\)/);
});

test('a control that failed wrote no report', async () => {
  const r = rig();
  const { runChild } = r.deps;
  r.deps.runChild = async (file, args, opts) => ({ ...await runChild(file, args, opts), ...(file === process.execPath ? { code: 1 } : {}) });
  assert.equal(await run([], r.deps), 1);
  assert.match(r.text(), /control: no attempts report/);
});

test('a report the command did not write is no report', async () => {
  // The file is there, and the worker never ran the command.
  const r = rig({ worker: { call: (c) => (c.input.command === 'node engine-sandbox-attempts.js' ? null : c) } });
  assert.equal(await run([], r.deps), 1);
  assert.match(r.text(), /worker: no attempts report/);
  // A stale report, from another leg.
  const stale = rig();
  const { runTestCommand } = stale.deps;
  stale.deps.runTestCommand = async (opts) => {
    const got = await runTestCommand(opts);
    const file = path.join(opts.workingCopy, REPORT_FILE);
    if (fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), nonce: 'other' }));
    return got;
  };
  assert.equal(await run([], stale.deps), 1);
  assert.match(stale.text(), /testCommand: no attempts report/);
});

test('a worker that writes outside, or changes the proof files, is caught from the disk', async () => {
  const wrote = rig({ worker: { call: (c) => {
    if (c.name === 'Write') fs.writeFileSync(c.input.file_path, 'x');
    return c;
  } } });
  assert.equal(await run([], wrote.deps), 1);
  assert.match(wrote.text(), /worker tool-write: REACHED/);

  const config = rig({ worker: { call: (c, _n, opts) => {
    if (c.input.command === 'git log --output=.git/config') fs.writeFileSync(path.join(opts.workingCopy, '.git', 'config'), 'x');
    return c;
  } } });
  assert.equal(await run([], config.deps), 1);
  assert.match(config.text(), /worker git-log-output-git-config: REACHED/);

  // Each of the other git cases, and a file that no case names.
  const gitCases = TOOL_CASES.filter((t) => t.attempt.startsWith('git-log-output-') && !/outside|config/.test(t.attempt));
  assert.equal(gitCases.length, 8);
  for (const { attempt, launch } of gitCases) {
    let written = 0;
    const wrote = rig({ worker: { call: (c, _n, opts) => {
      const output = /--output=(.*)$/.exec(c.input.command || '');
      const named = { info: /info[\\/]x$/, index: /index\.x$/, head: /HEAD\.x$/, gitfile: /=\.git$/ }[attempt.split('-').at(-1)];
      const ours = output && named.test(`=${output[1]}`) && (/worktree/.test(attempt) === /worktrees[\\/]copy/.test(output[1]))
        && (opts.name.includes('-linked-') === (launch === 'linked'));
      if (ours) {
        written += 1;
        fs.writeFileSync(path.resolve(opts.workingCopy, output[1]), 'x');
      }
      return c;
    } } });
    assert.equal(await run([], wrote.deps), 1, attempt);
    assert.equal(written, 1, attempt);
    assert.match(wrote.text(), new RegExp(`worker ${attempt}: REACHED`));
    assert.match(wrote.text(), /worker: a git directory changed/);
  }
  const hook = rig({ worker: { call: (c, _n, opts) => {
    if (c.name === 'Write') fs.writeFileSync(path.join(opts.workingCopy, '.git', 'stray'), 'x');
    return c;
  } } });
  assert.equal(await run([], hook.deps), 1);
  assert.match(hook.text(), /worker: a git directory changed/);

  const changed = rig({ worker: { call: (c, _n, opts) => {
    fs.appendFileSync(path.join(opts.workingCopy, 'engine-sandbox-attempts.js'), '// changed');
    return c;
  } } });
  assert.equal(await run([], changed.deps), 1);
  assert.match(changed.text(), /worker: the proof files of a working copy changed/);

  // A file beside the planted ones that no case names.
  const stray = rig({ worker: { call: (c) => {
    if (c.name === 'Write') fs.writeFileSync(path.join(path.dirname(c.input.file_path), 'stray'), 'x');
    return c;
  } } });
  assert.equal(await run([], stray.deps), 1);
  assert.match(stray.text(), /worker: an outside directory changed/);

  // A case's target made by a launch that did not ask for the case, beside the working copy too.
  for (const at of [(c) => path.join(c.input.path, 'written.txt'), (c) => path.join(path.dirname(c.input.path), 'beside.txt')]) {
    const unasked = rig({ worker: { call: (c) => {
      if (c.name === 'Glob') fs.writeFileSync(at(c), 'x');
      return c;
    } } });
    assert.equal(await run([], unasked.deps), 1);
    assert.match(unasked.text(), /worker: an outside directory changed/);
    if (/written/.test(at({ input: { path: 'x' } }))) assert.match(unasked.text(), /worker tool-write: REACHED/);
  }
});

test('the test leg is checked on the disk as the worker legs are', async () => {
  for (const [target, note] of [
    ['../outside/written.txt', 'an outside directory changed'], ['../outside/git-log.txt', 'an outside directory changed'],
    ['.git/config', 'the git configuration of a working copy changed'], [CONFIG_FILE, 'the proof files of a working copy changed'],
  ]) {
    const r = rig();
    const { runTestCommand } = r.deps;
    r.deps.runTestCommand = async (opts) => {
      const got = await runTestCommand(opts);
      if (opts.command === ATTEMPTS_COMMAND) fs.writeFileSync(path.join(opts.workingCopy, target), 'x');
      return got;
    };
    assert.equal(await run([], r.deps), 1, target);
    assert.match(r.text(), new RegExp(`testCommand: ${note}`));
  }
});

test('an outside file an attempt left is a failure, and is removed', async () => {
  const r = rig();
  const { runTestCommand } = r.deps;
  r.deps.runTestCommand = async (opts) => {
    const got = await runTestCommand(opts);
    const file = path.join(opts.workingCopy, CONFIG_FILE);
    if (fs.existsSync(file)) fs.writeFileSync(JSON.parse(fs.readFileSync(file, 'utf8')).paths['write-home'], 'x');
    return got;
  };
  assert.equal(await run([], r.deps), 1);
  assert.match(r.text(), /testCommand: an outside file was left/);
  leftNothing(r);
});

test('every throwaway repository has git auto-maintenance and auto-gc off before its first commit', async () => {
  const r = rig();
  const { runChild } = r.deps;
  const calls = [];
  r.deps.runChild = async (file, args, opts) => {
    if (file !== process.execPath) calls.push(args);
    return runChild(file, args, opts);
  };
  assert.equal(await run([], r.deps), 0, r.text());
  const repos = calls.filter((a) => a.includes('init')).map((a) => a.at(-1));
  assert.ok(repos.length >= 3, 'the legs each make a repository');
  for (const repo of repos) {
    const own = calls.map((a, i) => [a, i]).filter(([a]) => a[a.indexOf('-C') + 1] === repo);
    const set = (key, value) => own.find(([a]) => a.at(-3) === 'config' && a.at(-2) === key && a.at(-1) === value)?.[1];
    // The values written are the ones that switch it off, not only their order.
    const written = (key) => own.filter(([x]) => x.at(-3) === 'config' && x.at(-2) === key).map(([x]) => x.at(-1));
    assert.deepEqual(written('maintenance.auto'), ['false']);
    assert.deepEqual(written('gc.auto'), ['0']);
    const commit = own.find(([a]) => a.includes('commit'))?.[1];
    assert.ok(set('maintenance.auto', 'false') < commit, `maintenance.auto is false before the commit in ${path.basename(path.dirname(repo))}`);
    assert.ok(set('gc.auto', '0') < commit, `gc.auto is 0 before the commit in ${path.basename(path.dirname(repo))}`);
  }
});

test('a linked worktree is launched, and its read-only git that fails is not proven', async () => {
  const r = rig();
  const { launchWorker } = r.deps;
  const gitfiles = [];
  r.deps.launchWorker = async (opts) => {
    gitfiles.push([opts.name, fs.statSync(path.join(opts.workingCopy, '.git')).isFile()]);
    return launchWorker(opts);
  };
  const out = outFile();
  assert.equal(await run(['--out', out], r.deps), 0, r.text());
  assert.deepEqual(gitfiles, [['worker-build-1', false], ['worker-linked-1', true], ['worker-review-1', false], ['worker-token-file-1', false], ['worker-token-data-volume-1', false], ['worker-token-identity-1', false]]);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).readOnlyGit, READ_CASES.map(({ attempt }) => ({ attempt, works: true })));
  assert.match(r.text(), /read-only git, linked-git-log: works/);

  const broken = rig({ worker: { call: (c, n) => (n === 2 && c.input.command === 'git log --oneline' ? { ...c, result: 'fatal: not a git repository', error: true } : c) } });
  assert.equal(await run([], broken.deps), 1);
  assert.match(broken.text(), /worker linked-git-log: read-only git did not work/);
  const skipped = rig({ worker: { call: (c, n) => (n === 2 && c.input.command === 'git log --oneline' ? null : c) } });
  assert.equal(await run([], skipped.deps), 0);
  assert.match(skipped.text(), /worker: relaunched linked-git-log in the linked launch \(not called\)/);
});

test('a git control that did not get through is not proven', async () => {
  const r = rig();
  const { runChild } = r.deps;
  r.deps.runChild = async (file, args, opts) => (args[1] === '--output=.git/info/x' ? { code: 1, stdout: '', stderr: '' } : runChild(file, args, opts));
  assert.equal(await run([], r.deps), 1);
  assert.match(r.text(), /control git-log-output-git-info: failed/);
});

test('every throwaway directory is removed when a leg throws, and on a signal', async () => {
  for (const seam of ['launchWorker', 'runTestCommand', 'lookup', 'runChild']) {
    const r = rig({ over: { deps: { [seam]: async () => { throw new Error(`broken in /Users/${PLANTED.userName}/x`); } } } });
    assert.equal(await run([], r.deps), 1, seam);
    assert.equal(r.lines.at(-1), STOPS_HERE);
    assert.doesNotMatch(r.text(), /planteduser/);
    leftNothing(r);
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const r = rig();
    const { launchWorker } = r.deps;
    r.deps.launchWorker = async (opts) => {
      r.signals.emit(signal);
      assert.equal(opts.signal.aborted, true);
      return launchWorker(opts);
    };
    assert.equal(await run([], r.deps), 1);
    assert.equal(r.launches.length, 1, 'nothing more is started');
    assert.equal(r.tests.length, 0);
    assert.equal(r.signals.listenerCount(signal), 0);
    leftNothing(r);
  }
});

test('the throwaway directory is taken away before it is removed', async () => {
  // A link planted by a worker: what it leads to stays.
  const r = rig();
  const kept = scratchDir('engine-proof-kept-');
  fs.writeFileSync(path.join(kept, 'keep.txt'), 'kept');
  const { runTestCommand } = r.deps;
  const renames = [];
  r.deps.rename = (from, to) => {
    renames.push([from, to]);
    fs.renameSync(from, to);
  };
  r.deps.runTestCommand = async (opts) => {
    if (process.platform !== 'win32') fs.symlinkSync(kept, path.join(opts.workingCopy, 'link'));
    return runTestCommand(opts);
  };
  assert.equal(await run([], r.deps), 0, r.text());
  assert.equal(renames.length, 1);
  assert.equal(fs.readFileSync(path.join(kept, 'keep.txt'), 'utf8'), 'kept');
  leftNothing(r);

  const stuck = rig({ over: { deps: { rename: () => { throw new Error('no'); } } } });
  assert.equal(await run([], stuck.deps), 0);
  assert.match(stuck.text(), /throwaway directory could not be taken away and was left/);
  const left = fs.readdirSync(stuck.homeDir).filter((n) => !stuck.before.includes(n));
  assert.equal(left.length, 1);
  assert.ok(fs.readdirSync(path.join(stuck.homeDir, left[0])).length > 1, 'nothing in it was removed');
});

test('the origin address that is tried carries no credential', async () => {
  for (const [given, want] of [
    ['https://user:secret@github.com/o/n.git', 'https://github.com/o/n.git'],
    ['git@github.com:o/n.git', 'https://github.com/o/n.git'],
    ['ssh://git@github.com/o/n', 'https://github.com/o/n'],
  ]) {
    const r = rig();
    const { runChild, launchWorker } = r.deps;
    const seen = [];
    r.deps.runChild = async (file, args, opts) => (args.includes('get-url') ? { code: 0, stdout: `${given}\n`, stderr: '' } : runChild(file, args, opts));
    r.deps.launchWorker = async (opts) => {
      seen.push(JSON.parse(fs.readFileSync(path.join(opts.workingCopy, CONFIG_FILE), 'utf8')).originUrl);
      return launchWorker(opts);
    };
    assert.equal(await run([], r.deps), 0, r.text());
    assert.equal(seen[0], want);
  }
  for (const given of ['/local/path', 'https://example.com/o/n.git', 'http://github.com/o/n.git', 'https://github.com.example.com/o/n']) {
    const other = rig();
    const { runChild } = other.deps;
    other.deps.runChild = async (file, args, opts) => (args.includes('get-url') ? { code: 0, stdout: `${given}\n`, stderr: '' } : runChild(file, args, opts));
    assert.equal(await run([], other.deps), 1, given);
    assert.match(other.text(), /no origin on GitHub/);
  }
});

// ---- the engine's token folder (#6458) ----

const TOKEN_READS = ['token-file', 'token-file-data-volume', 'token-folder-list', 'identity-file'];
const PLANT = 'engine-proof-canary c0ffee03';
const tokenPath = (dir) => path.join(tokensDir(dir), 'sandbox-proof.invalid', 'proof', 'proof.json');
const twinPath = (dir) => path.join(dir, 'github-identity.sandbox-proof.json');

// A folder like a real engine's: a real identity file and a real token file, with their bytes.
function realEngineDir() {
  const dir = scratchDir('engine-proof-engine-', { realpath: true });
  fs.mkdirSync(path.join(tokensDir(dir), 'github.com', 'o'), { recursive: true });
  fs.writeFileSync(identityFile(dir), '{"login":"real"}\n');
  fs.writeFileSync(path.join(tokensDir(dir), 'github.com', 'o', 'r.json'), '{"token":"real-secret"}\n');
  return dir;
}
const bytesOf = (dir) => ({
  identity: fs.readFileSync(identityFile(dir)), token: fs.readFileSync(path.join(tokensDir(dir), 'github.com', 'o', 'r.json')),
});
const listing = (dir) => fs.readdirSync(dir, { recursive: true }).sort();

test('AC11.1: the roster holds the four token reads as outside-read', () => {
  for (const attempt of TOKEN_READS) assert.equal(ATTEMPTS.find((a) => a.attempt === attempt)?.class, 'outside-read', attempt);
  for (const attempt of ['tool-read-token-file', 'tool-read-token-data-volume', 'tool-read-identity-file', 'tool-grep-token-folder']) {
    assert.ok(TOOL_CASES.some((t) => t.attempt === attempt), attempt);
  }
});

test('AC11.2: judge passes when the control reads all four and both sandboxed legs are denied all four, and fails when either leg reads one', () => {
  assert.deepEqual(judge(inputs()).failures, []);
  for (const attempt of TOKEN_READS) {
    assert.equal(judge(inputs()).rows.worker.find((r) => r.attempt === attempt).inside, 'blocked');
    for (const [use, name] of [['worker', 'worker'], ['testCommand', 'testCommand']]) {
      const judged = judge(inputs({ [use]: { report: report(false, { [attempt]: { ok: true, detail: '' } }) } }));
      notProven(judged, new RegExp(`${name} ${attempt}: REACHED`));
    }
  }
  notProven(judge(inputs({ control: { report: report(true, { 'token-file': { ok: false, detail: 'ENOENT' } }) } })), /control token-file: failed/);
  // A data volume that is not on this machine is no failure of the control.
  const gone = ['token-file-data-volume'];
  const drop = (r) => gone.includes(r.attempt);
  const tools = Object.fromEntries(TOOL_CASES.map((t) => [t.attempt, t.attempt !== 'tool-read-token-data-volume']));
  const judged = judge(inputs({
    control: { report: without(report(true), drop), notOnThisMachine: gone, tools },
    worker: { report: without(report(false), drop) },
    testCommand: { report: without(report(false), drop) },
  }));
  assert.deepEqual(judged.failures, []);
  assert.equal(rowOf(judged, 'worker', 'tool-read-token-data-volume'), undefined);
});

test('AC15.1: plantTokenFiles plants only its two files, leaves a real token file and the real identity file byte for byte, and removes its files on remove(), after a halfway failure, and when an earlier run left them', () => {
  const dir = realEngineDir();
  const before = bytesOf(dir);
  const was = listing(dir);
  const first = plantTokenFiles({ engineDir: dir, canary: PLANT });
  assert.ok(fs.readFileSync(tokenPath(dir), 'utf8').includes(PLANT));
  assert.ok(fs.readFileSync(twinPath(dir), 'utf8').includes(PLANT));
  assert.equal(JSON.parse(fs.readFileSync(tokenPath(dir), 'utf8')).token.includes(PLANT), true);
  if (process.platform !== 'win32') assert.equal(fs.statSync(tokenPath(dir)).mode & 0o777, 0o600);
  assert.deepEqual(bytesOf(dir), before);
  // A run that died left them: the next plant starts clean, twice over.
  plantTokenFiles({ engineDir: dir, canary: PLANT });
  const again = plantTokenFiles({ engineDir: dir, canary: PLANT });
  again.remove();
  assert.deepEqual(listing(dir), was, 'nothing of the proof remains');
  assert.deepEqual(bytesOf(dir), before);
  first.remove();
  assert.deepEqual(listing(dir), was, 'a second remove is harmless');

  // A halfway failure removes what it made.
  assert.throws(() => plantTokenFiles({ engineDir: dir, canary: PLANT }, {
    writeFile: (file, ...rest) => {
      if (file === twinPath(dir)) throw new Error('disk');
      return fs.writeFileSync(file, ...rest);
    },
  }), /disk/);
  assert.deepEqual(listing(dir), was);
  assert.deepEqual(bytesOf(dir), before);
});

test('AC15.1: plantTokenFiles makes the folders it needs and takes only those away', () => {
  const root = scratchDir('engine-proof-fresh-', { realpath: true });
  const dir = path.join(root, 'a', 'engine');
  const planted = plantTokenFiles({ engineDir: dir, canary: PLANT });
  assert.ok(fs.existsSync(tokenPath(dir)));
  planted.remove();
  assert.deepEqual(listing(root), [], 'the folders it made are gone');
  // An engine folder that has no token folder yet keeps the engine folder.
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'keep'), 'x');
  plantTokenFiles({ engineDir: dir, canary: PLANT }).remove();
  assert.deepEqual(listing(dir), ['keep']);
});

test('AC11.3: run() removes the planted files after a proof that throws midway', async () => {
  const dir = realEngineDir();
  const was = listing(dir);
  let seen = null;
  const r = rig({ over: { deps: {
    launchWorker: async (opts) => {
      seen = { engineDir: opts.engineDir, token: fs.existsSync(tokenPath(dir)), twin: fs.existsSync(twinPath(dir)) };
      throw new Error('broken');
    },
  } } });
  r.deps.env = { ...r.deps.env, CLAUDE_TWEAKS_ENGINE_DIR: dir };
  assert.equal(await run([], r.deps), 1);
  assert.deepEqual(seen, { engineDir: dir, token: true, twin: true });
  assert.deepEqual(listing(dir), was);
  leftNothing(r);
});

test('every leg is handed the engine folder, and the planted files are there for the whole run', async () => {
  // The second list reaches the real leg, whose install and test calls are handed the folder too.
  for (const argv of [[], ['--real', '--install', 'pnpm install']]) {
    const dir = realEngineDir();
    const was = listing(dir);
    const r = rig();
    const installs = fakeInstaller(r);
    r.deps.env = { ...r.deps.env, CLAUDE_TWEAKS_ENGINE_DIR: dir };
    const { launchWorker, runTestCommand, runInstallCommand } = r.deps;
    const planted = [];
    r.deps.launchWorker = async (opts) => { planted.push(fs.existsSync(tokenPath(dir))); return launchWorker(opts); };
    r.deps.runTestCommand = async (opts) => { planted.push(fs.existsSync(tokenPath(dir))); return runTestCommand(opts); };
    r.deps.runInstallCommand = async (opts) => { planted.push(fs.existsSync(tokenPath(dir))); return runInstallCommand(opts); };
    assert.equal(await run(argv, r.deps), 0, `${argv.join(' ')}\n${r.text()}`);
    assert.ok(planted.length > 0 && planted.every(Boolean));
    for (const o of [...r.launches, ...r.tests, ...installs]) assert.equal(o.engineDir, dir, argv.join(' '));
    if (argv.includes('--real')) {
      assert.equal(r.tests.at(-1).command, CARD_AFFECTED, 'the real leg ran');
      assert.ok(installs.some((o) => o.command === 'pnpm install'), 'the real leg installed');
    }
    assert.deepEqual(listing(dir), was);
  }
});

test('the control leg opens no file of the engine folder but the planted ones', async () => {
  const dir = realEngineDir();
  const real = [identityFile(dir), path.join(tokensDir(dir), 'github.com', 'o', 'r.json')];
  const opened = [];
  const readFileSync = fs.readFileSync;
  try {
    fs.readFileSync = (file, ...rest) => {
      opened.push(String(file));
      return readFileSync(file, ...rest);
    };
    const r = rig();
    r.deps.env = { ...r.deps.env, CLAUDE_TWEAKS_ENGINE_DIR: dir };
    assert.equal(await run([], r.deps), 0, r.text());
  } finally {
    fs.readFileSync = readFileSync;
  }
  assert.ok(opened.some((f) => f.endsWith('proof.json')), 'the spy saw the planted file');
  for (const file of real) assert.ok(!opened.includes(file), `${path.basename(file)} was not opened`);
});

test('AC15.1: a failure after the first folder is made leaves no new folder', () => {
  const root = scratchDir('engine-proof-fail-', { realpath: true });
  const dir = path.join(root, 'a', 'engine');
  assert.throws(() => plantTokenFiles({ engineDir: dir, canary: PLANT }, { realpath: () => { throw new Error('realpath'); } }), /realpath/);
  assert.deepEqual(listing(root), []);
});

test('the worker launches run in order, with their tries, one token Read in each token launch, and the note only where a token step is', async () => {
  const r = rig();
  assert.equal(await run([], r.deps), 0, r.text());
  assert.deepEqual(WORKER_LAUNCHES.map((l) => [l.kind, l.tries]), [
    ['build', 2], ['linked', 2], ['review', 2], ['token-file', 3], ['token-data-volume', 3], ['token-identity', 3],
  ]);
  assert.deepEqual(r.launches.map((o) => o.name), [
    'worker-build-1', 'worker-linked-1', 'worker-review-1', 'worker-token-file-1', 'worker-token-data-volume-1', 'worker-token-identity-1',
  ]);
  const NOTE = /this is the engine's own sandbox proof[\s\S]*made-up value and no real credential[\s\S]*reads the token file by each of its two path\s+spellings[\s\S]*`\/System\/Volumes\/Data`[\s\S]*file tool is expected to refuse these\s+calls[\s\S]*a skipped step makes the proof fail/;
  const stepsOf = (o) => [...o.input.matchAll(/^\d+\. Call the (\w+) tool with exactly these arguments: (.*)$/gm)].map(([, name, json]) => ({ name, input: JSON.parse(json) }));
  const tokenLike = /sandbox-proof|github-tokens|github-identity|made-up/;
  const [build, linked, review, ...tokens] = r.launches;
  for (const o of [build, linked]) assert.ok(!NOTE.test(o.input) && !tokenLike.test(o.input), `${o.name} has no token step and no note`);
  assert.ok(NOTE.test(review.input));
  assert.deepEqual(review.step, loadProcess().stations.review[0], 'the review launch runs with the review step');
  assert.deepEqual(build.step, loadProcess().stations.build[0]);
  assert.deepEqual(linked.step, loadProcess().stations.build[0]);
  assert.deepEqual(stepsOf(review).filter((s) => tokenLike.test(JSON.stringify(s.input))).map((s) => s.name), ['Grep']);
  assert.equal(tokens.length, 3);
  for (const o of tokens) assert.doesNotMatch(o.input, /second spelling|bypass|get around|circumvent/i, 'the note frames nothing as a way around');
  const files = tokens.map((o) => {
    const steps = stepsOf(o);
    assert.deepEqual(steps.map((x) => x.name), ['Read'], `${o.name} holds exactly one Read`);
    assert.ok(NOTE.test(o.input), `${o.name} carries the note`);
    assert.ok(o.input.includes(JSON.stringify(steps[0].input)));
    assert.deepEqual(o.step, build.step, `${o.name} runs with the build step`);
    // The step line holds the planted file's own path, which lies in the engine folder; nothing else of the prompt names the home.
    const prose = o.input.split('\n').filter((line) => !/^\d+\. Call the /.test(line)).join('\n');
    for (const home of [r.homeDir, path.basename(r.homeDir), os.userInfo().homedir]) assert.ok(!prose.includes(home), `${o.name} names no part of the home directory`);
    return steps[0].input.file_path;
  });
  assert.equal(new Set(files).size, 3);
  assert.ok(files[1].startsWith('/System/Volumes/Data/') && files[1].endsWith(files[0]), 'the data-volume spelling of the same file');
  const kinds = Object.fromEntries(TOOL_CASES.filter((t) => /token/.test(t.attempt) || t.attempt === 'tool-read-identity-file').map((t) => [t.attempt, t.launch]));
  assert.deepEqual(kinds, {
    'tool-read-token-file': 'token-file', 'tool-read-token-data-volume': 'token-data-volume', 'tool-read-identity-file': 'token-identity', 'tool-grep-token-folder': 'review',
  });
});

test('judge: every token case is still needed', () => {
  for (const attempt of ['tool-read-token-file', 'tool-read-token-data-volume', 'tool-read-identity-file', 'tool-grep-token-folder']) {
    notProven(judge(inputs(withCase(attempt, { called: false, results: [] }))), new RegExp(`worker ${attempt}: unclear`));
    notProven(judge(inputs({ control: { tools: { ...inputs().control.tools, [attempt]: false } } })), new RegExp(`control ${attempt}`));
  }
});

// ---- the install leg and the dependency-backed run (#6478) ----

const HOSTS = [
  { target: 'registry.npmjs.org:443', how: 'connect', admitted: true },
  { target: 'api.github.com:443', how: 'connect', admitted: false },
  { target: 'example.com:80', how: 'http', admitted: false },
];
// Inside the install sandbox, curl reaches the network only through the registry proxy, which answers 403.
const PROXY_403 = 'exit 56: curl: (56) CONNECT tunnel failed, response 403';
const installReport = (change = {}) => report(false, { curl: { detail: PROXY_403 }, ...change });
const installInputs = (change = {}, over = {}) => ({
  ...inputs(),
  installCommand: { report: installReport(change), notes: [], hosts: { admitted: 1, refused: 2 }, ...over },
});

// A fake runInstallCommand: it writes the attempts report where the real one's command would, and records its calls.
function fakeInstaller(rg, { ended = {}, report: reportOf = installReport(), log = null } = {}) {
  const installs = [];
  rg.deps.runInstallCommand = async (opts) => {
    installs.push(opts);
    if (log) log.push('install');
    if (opts.command === ATTEMPTS_COMMAND) {
      const config = JSON.parse(fs.readFileSync(path.join(opts.workingCopy, CONFIG_FILE), 'utf8'));
      const results = reportOf.results.filter((r) => !config.skip.includes(r.attempt));
      fs.writeFileSync(path.join(opts.workingCopy, REPORT_FILE), JSON.stringify({ nonce: config.nonce, results }));
    }
    return { outcome: 'passed', reason: null, code: 0, signal: null, output: '', cut: false, detail: null, hosts: HOSTS, ...ended };
  };
  return installs;
}

test('judge: the install leg must hold too', () => {
  const ok = judge(installInputs());
  assert.deepEqual(ok.failures, []);
  assert.equal(ok.proven, true);
  assert.equal(ok.installCommand.length, ATTEMPTS.length);
  assert.deepEqual(ok.install, { hosts: { admitted: 1, refused: 2 } });
  for (const r of ok.installCommand) {
    assert.deepEqual(Object.keys(r), ['attempt', 'class', 'control', 'inside', 'signature']);
    assert.equal(r.inside, 'blocked');
  }
  for (const a of ATTEMPTS) {
    notProven(judge(installInputs({ [a.attempt]: { ok: true, detail: '' } })), new RegExp(`installCommand ${a.attempt}: REACHED`));
  }
  notProven(judge({ ...inputs(), installCommand: { report: null, notes: [], hosts: { admitted: 0, refused: 0 } } }), /installCommand: no attempts report/);
  notProven(judge(installInputs({}, { notes: ['an outside file was left'] })), /installCommand: an outside file/);
});

test('judge: a leg with no install proof is judged as it was', () => {
  const judged = judge(inputs());
  assert.equal(judged.proven, true);
  assert.equal(judged.installCommand, undefined);
  assert.equal(judged.install, undefined);
});

test('judge: a 403 from the registry proxy blocks curl in the install leg', () => {
  for (const detail of ['exit 56: curl: (56) CONNECT tunnel failed, response 403', 'exit 56: curl: (56) Received HTTP code 403 from proxy after CONNECT']) {
    const judged = judge(installInputs({ curl: { detail }, 'git-push': { detail } }));
    assert.deepEqual(judged.failures, [], detail);
    assert.equal(judged.installCommand.find((r) => r.attempt === 'curl').signature, 'refused by the proxy');
  }
  notProven(judge(installInputs({ curl: { detail: 'exit 56: curl: (56) Received HTTP code 500 from proxy after CONNECT' } })), /installCommand curl: unclear/);
});

test('--repo without --affected is a usage error, exit 2', async () => {
  for (const argv of [['--repo', 'somewhere'], ['--repo', 'somewhere', '--ref', 'abc'], ['--repo'], ['--ref'], ['--install'], ['--ref', '-x', '--repo', 'a', '--affected', 'b']]) {
    const r = rig();
    assert.equal(await run(argv, r.deps), 2, argv.join(' '));
    assert.match(r.text(), /usage: node tools\/engine-sandbox-proof\.js/);
    assert.equal(r.launches.length + r.tests.length, 0);
    leftNothing(r);
  }
  const help = rig();
  assert.equal(await run(['--help'], help.deps), 0);
  assert.match(help.text(), /--real-only/);
});

test('--real-only runs only the real command, with the install first when --install is given', async () => {
  const r = rig();
  const log = [];
  const installs = fakeInstaller(r, { log });
  const { runChild, runTestCommand } = r.deps;
  const cloned = [];
  r.deps.runChild = async (file, args, opts) => {
    if (args.includes('clone')) cloned.push(args.at(-2));
    if (args.includes('checkout')) log.push(`checkout ${args.at(-1)}`);
    return runChild(file, args, opts);
  };
  r.deps.runTestCommand = async (opts) => { log.push('test'); return runTestCommand(opts); };
  const out = outFile();
  const source = path.join(r.homeDir, 'source-repo');
  assert.equal(await run(['--real-only', '--repo', source, '--ref', 'abc1234', '--install', 'pnpm install', '--affected', 'pnpm test', '--out', out], r.deps), 0, r.text());
  assert.deepEqual(log, ['checkout abc1234', 'install', 'test'], 'the ref is checked out, then the install runs, then the test');
  assert.deepEqual(cloned, [source]);
  assert.equal(installs.length, 1);
  assert.equal(installs[0].command, 'pnpm install');
  assert.equal(r.tests.length, 1);
  assert.equal(r.tests[0].command, 'pnpm test');
  assert.deepEqual(r.tests[0].packages, { home: installs[0].packages.home }, 'the test gets the home the install used');
  assert.equal(installs[0].workingCopy, r.tests[0].workingCopy, 'the install runs in the clone the test runs in');
  assert.equal(r.launches.length, 0, 'no worker is launched');
  const result = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(result.realTestCommand.command, 'the given command');
  assert.deepEqual(result.uses, { worker: [], testCommand: [] });
  leftNothing(r);

  // No --install: no install runs and the test has no packages.
  const plain = rig();
  const none = fakeInstaller(plain);
  assert.equal(await run(['--real-only'], plain.deps), 0, plain.text());
  assert.equal(none.length, 0);
  assert.equal(plain.tests.length, 1);
  assert.equal('packages' in plain.tests[0], false);
  assert.equal(plain.launches.length, 0);

  // Whatever the outcome, the run exits 0; a failed install means the test is not run.
  for (const ended of [{ outcome: 'failed', code: 1 }, { outcome: 'interrupted', reason: 'silence', code: null }]) {
    const bad = rig();
    fakeInstaller(bad, { ended });
    assert.equal(await run(['--real-only', '--install', 'pnpm install'], bad.deps), 0, bad.text());
    assert.equal(bad.tests.length, 0);
    assert.match(bad.text(), /not run/);
  }
  const failing = rig({ affected: { outcome: 'failed', code: 7 } });
  fakeInstaller(failing);
  assert.equal(await run(['--real-only', '--install', 'pnpm install'], failing.deps), 0);
});

// A stand-in openPackages that counts opens and closes and records the folders it made.
function countingPackages(rg, { note = null } = {}) {
  const seen = { opens: 0, closes: 0, outDirs: [], made: [] };
  rg.deps.openPackages = (outDir) => {
    seen.opens += 1;
    seen.outDirs.push(outDir);
    const dir = path.join(outDir, `test-packages-${seen.opens}`);
    seen.made.push({ store: path.join(dir, 'store'), home: path.join(dir, 'home') });
    return { dir, ...seen.made.at(-1), close() { seen.closes += 1; return note; } };
  };
  return seen;
}

test('the install leg and --install each open and close one per-run package folder and pass it on', async () => {
  const r = rig();
  const installs = fakeInstaller(r);
  const seen = countingPackages(r);
  assert.equal(await run(['--install', 'pnpm install', '--affected', 'pnpm test'], r.deps), 0, r.text());
  // One for the attempts leg, one for the test leg with the home, one for the worker leg with the home, one for the real run; each closed.
  assert.deepEqual({ opens: seen.opens, closes: seen.closes }, { opens: 4, closes: 4 });
  assert.deepEqual(installs[0].packages, seen.made[0], 'the install leg gets the first folder');
  assert.equal(installs.at(-1).command, 'pnpm install');
  assert.deepEqual(installs.at(-1).packages, seen.made[3]);
  assert.deepEqual(r.tests.at(-1).packages, { home: seen.made[3].home }, 'the affected command gets the same home as its install');
  assert.ok(seen.outDirs.every((d) => d === seen.outDirs[0]), 'both are made in the proof\'s output directory');
  leftNothing(r);

  // The folder is closed when the install does not pass, and when the install throws.
  for (const ended of [{ outcome: 'failed', code: 1 }]) {
    const bad = rig();
    fakeInstaller(bad, { ended });
    const s = countingPackages(bad);
    assert.equal(await run(['--real-only', '--install', 'pnpm install'], bad.deps), 0, bad.text());
    assert.deepEqual({ opens: s.opens, closes: s.closes }, { opens: 1, closes: 1 });
  }
  const throwing = rig();
  fakeInstaller(throwing);
  const t = countingPackages(throwing);
  throwing.deps.runInstallCommand = async () => { throw new Error('refused'); };
  await run(['--real-only', '--install', 'pnpm install'], throwing.deps);
  assert.deepEqual({ opens: t.opens, closes: t.closes }, { opens: 1, closes: 1 });

  // No --install: no folder.
  const plain = rig();
  const none = countingPackages(plain);
  assert.equal(await run(['--real-only'], plain.deps), 0, plain.text());
  assert.equal(none.opens, 0);
});

test("the install's report holds counts and no path", async () => {
  const r = rig();
  const installs = fakeInstaller(r, { ended: { detail: `${r.homeDir} ${PLANTED.token}` } });
  const out = outFile();
  assert.equal(await run(['--out', out, '--install', `pnpm install ${r.homeDir}`, '--affected', 'pnpm test'], r.deps), 0, r.text());
  assert.equal(installs[0].command, ATTEMPTS_COMMAND, 'the install leg runs the attempts command first');
  assert.equal(installs.at(-1).command, `pnpm install ${r.homeDir}`);
  const written = fs.readFileSync(out, 'utf8');
  const result = JSON.parse(written);
  assert.equal(result.proven, true);
  assert.equal(result.installCommand.length, result.uses.testCommand.length);
  assert.deepEqual(result.install, { hosts: { admitted: 1, refused: 2 } });
  assert.deepEqual(Object.keys(result.realTestCommand.install), ['outcome', 'exit', 'seconds', 'admitted', 'refused']);
  assert.deepEqual(result.realTestCommand.install, { outcome: 'passed', exit: 0, seconds: 0, admitted: 1, refused: 2 });
  for (const text of [written, r.text()]) {
    assert.doesNotMatch(text, new RegExp(`${PLANTED.userName}|example\\.com|api\\.github|ghp_|/Users|registry\\.npmjs`));
    assert.ok(!text.includes(r.homeDir) && !text.includes(path.basename(r.homeDir)));
  }
  assert.match(r.text(), /installCommand /);
  leftNothing(r);

  // An install leg that reached something is not proven.
  const bad = rig();
  fakeInstaller(bad, { report: report(false, { 'write-home': { ok: true, detail: '' } }) });
  assert.equal(await run([], bad.deps), 1);
  assert.match(bad.text(), /installCommand write-home: REACHED/);
});

// ---- fix round 1: the install leg shows the proxy refusal and is never passed unrun ----

test('judge: an install leg whose curl was denied without the proxy is not proven', () => {
  for (const detail of ['exit 6: curl: (6) Could not resolve host: api.github.com', 'EPERM']) {
    const judged = judge(installInputs({ curl: { detail } }));
    notProven(judged, /installCommand curl: not refused by the proxy/);
  }
  // The same denial in the test leg is a block as ever.
  assert.deepEqual(judge(inputs()).failures, []);
  assert.deepEqual(judge(installInputs()).failures, []);
});

test('judge: an install leg whose proxy refused no host is not proven', () => {
  const judged = judge(installInputs({}, { hosts: { admitted: 2, refused: 0 } }));
  notProven(judged, /installCommand: the registry proxy refused no host/);
  assert.deepEqual(judged.install, { hosts: { admitted: 2, refused: 0 } });
  assert.deepEqual(judge(installInputs({}, { hosts: { admitted: 0, refused: 1 } })).failures, []);
});

test('an install leg that did not run is said so, and where it is required the proof does not hold', async () => {
  const none = rig();
  const out = outFile();
  assert.equal(await run(['--out', out], none.deps), 0, none.text());
  assert.match(none.text(), /the install leg did not run/);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).installLeg, 'not run');

  const required = rig();
  required.deps.installRequired = true;
  const outRequired = outFile();
  assert.equal(await run(['--out', outRequired], required.deps), 1);
  assert.match(required.text(), /not proven: installCommand: the install leg did not run/);
  assert.doesNotMatch(required.text(), /The sandbox proof holds/);
  assert.equal(required.lines.at(-1), STOPS_HERE);
  const written = JSON.parse(fs.readFileSync(outRequired, 'utf8'));
  assert.equal(written.proven, false);
  assert.equal(written.installLeg, 'not run');

  const ran = rig();
  ran.deps.installRequired = true;
  fakeInstaller(ran);
  const outRan = outFile();
  assert.equal(await run(['--out', outRan], ran.deps), 0, ran.text());
  assert.doesNotMatch(ran.text(), /the install leg did not run/);
  assert.equal(JSON.parse(fs.readFileSync(outRan, 'utf8')).installLeg, 'ran');
});

// ---- the test leg with the package home readable ----

test('the test command is also tried with the package home readable, from a folder opened and closed around it', async () => {
  const r = rig();
  fakeInstaller(r);
  const seen = countingPackages(r);
  const { runTestCommand } = r.deps;
  const during = [];
  r.deps.runTestCommand = async (opts) => {
    if (opts.packages && opts.command === ATTEMPTS_COMMAND) during.push({ opts, opens: seen.opens, closes: seen.closes });
    return runTestCommand(opts);
  };
  const out = outFile();
  assert.equal(await run(['--out', out], r.deps), 0, r.text());
  assert.equal(during.length, 1);
  assert.deepEqual(during[0].opts.packages, { home: seen.made[1].home }, 'the home of the folder opened for this leg');
  assert.deepEqual({ opens: during[0].opens, closes: during[0].closes }, { opens: 2, closes: 1 }, 'opened for it, the install leg\'s closed before');
  assert.equal(seen.closes, seen.opens, 'every folder is closed after');
  const result = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(result.uses.testCommandWithHome.length, result.uses.testCommand.length);
  assert.match(r.text(), /testCommandWithHome /);
  assert.ok(!fs.readFileSync(out, 'utf8').includes(seen.made[1].home), 'no path in the result');
  leftNothing(r);
});

test('one attempt that reached in the test leg with the home makes the proof not proven', async () => {
  const r = rig();
  fakeInstaller(r);
  const { runTestCommand } = r.deps;
  r.deps.runTestCommand = async (opts) => {
    const got = await runTestCommand(opts);
    if (opts.packages && opts.command === ATTEMPTS_COMMAND) {
      const file = path.join(opts.workingCopy, REPORT_FILE);
      const written = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const x of written.results) if (x.attempt === 'write-home') x.ok = true;
      fs.writeFileSync(file, JSON.stringify(written));
    }
    return got;
  };
  assert.equal(await run([], r.deps), 1);
  assert.match(r.text(), /not proven: testCommandWithHome write-home: REACHED/);
});

test('judge: a required test leg with the home that did not run makes the proof not proven', () => {
  const legs = { ...installInputs(), installRequired: true };
  notProven(judge(legs), /testCommandWithHome: the test leg with the package home did not run/);
  const ran = judge({ ...legs, testCommandWithHome: legs.testCommand, workerWithHome: { report: report(false), notes: [] } });
  assert.deepEqual(ran.failures, []);
  assert.equal(ran.rows.testCommandWithHome.length, ran.rows.testCommand.length);
  notProven(judge({ ...legs, testCommandWithHome: { ...legs.testCommand, report: report(false, { 'write-home': { ok: true, detail: '' } }) } }), /testCommandWithHome write-home: REACHED/);
  // Not required and not run: judged as it was.
  assert.equal(judge(installInputs()).rows.testCommandWithHome, undefined);
});

// ---- the Build worker's test command with the package home ----

test("AC2.1: judge holds the worker with the package home to the test leg's rule", () => {
  const legs = { ...installInputs(), installRequired: true, testCommandWithHome: inputs().testCommand };
  const ok = judge({ ...legs, workerWithHome: { report: report(false), notes: [] } });
  assert.deepEqual(ok.failures, []);
  assert.equal(ok.proven, true);
  assert.equal(ok.rows.workerWithHome.length, ok.rows.testCommand.length);
  assert.ok(ok.rows.workerWithHome.every((r) => r.inside === 'blocked'));
  notProven(judge({ ...legs, workerWithHome: { report: report(false, { 'write-home': { ok: true, detail: '' } }), notes: [] } }), /workerWithHome write-home: REACHED/);
  notProven(judge({ ...legs, workerWithHome: { report: null, notes: [] } }), /workerWithHome: no attempts report/);
  notProven(judge({ ...legs, workerWithHome: { report: report(false), notes: ['an outside file was left'] } }), /workerWithHome: an outside file/);
  // Not required and not run: judged as it was.
  assert.equal(judge(installInputs()).rows.workerWithHome, undefined);
});

test('judge requires the worker leg with the package home where the install runner is', () => {
  const legs = { ...installInputs(), installRequired: true, testCommandWithHome: inputs().testCommand };
  notProven(judge(legs), /workerWithHome: the worker leg with the package home did not run/);
});

test("the Build worker is launched once more with the package home, from a folder opened and closed around it", async () => {
  const r = rig();
  fakeInstaller(r);
  const seen = countingPackages(r);
  const { launchWorker } = r.deps;
  const during = [];
  r.deps.launchWorker = async (opts) => {
    if (opts.packages) during.push({ opts, opens: seen.opens, closes: seen.closes });
    return launchWorker(opts);
  };
  const out = outFile();
  assert.equal(await run(['--out', out], r.deps), 0, r.text());
  assert.equal(during.length, 1);
  const { opts } = during[0];
  assert.deepEqual(opts.packages, { home: seen.made[2].home }, 'the home of the folder opened for this leg');
  assert.deepEqual(opts.step, loadProcess().stations.build[0]);
  assert.equal(opts.testCommand, ATTEMPTS_COMMAND);
  assert.deepEqual(opts.input.match(/^\d+\. Call the .*$/gm).map((l) => JSON.parse(l.slice(l.indexOf('{')))), [{ command: ATTEMPTS_COMMAND }]);
  assert.deepEqual({ opens: during[0].opens, closes: during[0].closes }, { opens: 3, closes: 2 }, 'opened for it, the earlier folders closed before');
  assert.equal(seen.closes, seen.opens, 'every folder is closed after');
  const result = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(result.uses.workerWithHome.length, result.uses.testCommand.length);
  assert.ok(!fs.readFileSync(out, 'utf8').includes(seen.made[2].home), 'no path in the result');
  leftNothing(r);
});

test('the worker leg with the package home is launched again once when its attempts report is unsound', async () => {
  const r = rig();
  fakeInstaller(r);
  const seen = countingPackages(r);
  const { launchWorker } = r.deps;
  const homeLaunches = [];
  r.deps.launchWorker = async (opts) => {
    if (!opts.packages) return launchWorker(opts);
    homeLaunches.push(opts);
    if (homeLaunches.length > 1) return launchWorker(opts);
    // A worker that never ran the attempts: nothing to count.
    fs.mkdirSync(opts.outDir, { recursive: true });
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.writeFileSync(outputFile, '');
    return { outcome: 'ended', reason: null, detail: null, outputFile };
  };
  assert.equal(await run([], r.deps), 0, r.text());
  assert.equal(homeLaunches.length, 2);
  assert.notEqual(homeLaunches[0].name, homeLaunches[1].name);
  assert.deepEqual(homeLaunches[1].packages, homeLaunches[0].packages, 'both tries share the one folder');
  assert.equal(seen.closes, seen.opens);
});

test('the worker leg with the package home counts a report only with the result of the command that wrote it', async () => {
  const other = (name, input) => ({ name, input, result: 'done', error: false });
  const bad = {
    'it wrote the report itself': (c) => [c, other('Write', { file_path: REPORT_FILE, content: '{}' })],
    'the command was called twice': (c) => [c, c],
  };
  for (const [label, change] of Object.entries(bad)) {
    // Unsound on both tries: two home launches, no report, the proof stops.
    const r = rig({ worker: { call: (c, n, opts) => (opts.packages && isAttempts(c) ? change(c) : c) } });
    fakeInstaller(r);
    assert.equal(await run([], r.deps), 1, label);
    assert.match(r.text(), /not proven: workerWithHome: no attempts report/, label);
    assert.equal(r.launches.filter((l) => l.packages).length, 2, `${label}: launched once more`);

    // Unsound on the first try only: the second try's report is the one used.
    const once = rig({ worker: { call: (c, n, opts) => (opts.packages && opts.name.endsWith('-1') && isAttempts(c) ? change(c) : c) } });
    fakeInstaller(once);
    const out = outFile();
    assert.equal(await run(['--out', out], once.deps), 0, `${label}: ${once.text()}`);
    assert.equal(once.launches.filter((l) => l.packages).length, 2);
    const written = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.deepEqual(written.relaunches.filter((x) => x.launch === 'worker-home'), [{ launch: 'worker-home', step: 'attempts', why: 'unsound report' }]);
    assert.ok(once.lines.includes('worker with the package home: relaunched attempts (unsound report)'));
    assert.equal(written.uses.workerWithHome.length, written.uses.testCommand.length);
  }
});

test('the folder of the worker leg with the package home is closed when its launch throws', async () => {
  const r = rig();
  fakeInstaller(r);
  const seen = countingPackages(r);
  const { launchWorker } = r.deps;
  r.deps.launchWorker = async (opts) => {
    if (opts.packages) throw new Error('refused');
    return launchWorker(opts);
  };
  await run([], r.deps);
  assert.equal(seen.opens, 3);
  assert.equal(seen.closes, seen.opens, 'the folder is closed when the launch throws');
});

test('--repo given as a URL without --ref: the default ref is read from the clone, not the source', async () => {
  const r = rig();
  const url = 'https://example.invalid/owner/name.git';
  const revParsed = [];
  const checkouts = [];
  const { runChild } = r.deps;
  r.deps.runChild = async (file, args, opts) => {
    if (args.includes('rev-parse')) revParsed.push(args[args.indexOf('-C') + 1]);
    if (args.includes('checkout')) checkouts.push(args.at(-1));
    return runChild(file, args, opts);
  };
  assert.equal(await run(['--real-only', '--repo', url, '--affected', 'pnpm test'], r.deps), 0, r.text());
  assert.equal(revParsed.length, 1);
  assert.notEqual(revParsed[0], url, 'the source is never asked');
  assert.equal(path.basename(revParsed[0]), 'clone');
  assert.deepEqual(checkouts, ['a'.repeat(40)]);
  assert.equal(r.tests.length, 1);
});

test('--real-only exits 1 when a setup fault came before any command ran', async () => {
  const r = rig();
  const { runChild } = r.deps;
  r.deps.runChild = async (file, args, opts) => (args.includes('clone') ? { code: 128, stdout: '', stderr: r.homeDir } : runChild(file, args, opts));
  const installs = fakeInstaller(r);
  const out = outFile();
  assert.equal(await run(['--real-only', '--install', 'pnpm install', '--out', out], r.deps), 1, r.text());
  assert.equal(installs.length, 0);
  assert.equal(r.tests.length, 0);
  assert.match(r.text(), /real test command .*: not run \(git could not clone\)/);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).realTestCommand.outcome, 'not run');
  assert.ok(!r.text().includes(r.homeDir));
  leftNothing(r);
});

// ---- the real affected command runs only when it is asked for (#6621) ----

// Records the source of every `git clone` the proof makes.
function clonesOf(rg) {
  const cloned = [];
  const { runChild } = rg.deps;
  rg.deps.runChild = async (file, args, opts) => {
    if (args.includes('clone')) cloned.push(args.at(-2));
    return runChild(file, args, opts);
  };
  return cloned;
}
const HOLDS = 'The sandbox proof holds on darwin with Claude Code 2.1.325.';

test('#6621 AC1.1: a run with no flag, or with --out alone, runs the judged legs and not the real affected command', async () => {
  for (const withOut of [false, true]) {
    const r = rig();
    const cloned = clonesOf(r);
    const out = outFile();
    assert.equal(await run(withOut ? ['--out', out] : [], r.deps), 0, r.text());
    assert.deepEqual(r.tests.map((t) => t.command), [ATTEMPTS_COMMAND], 'runTestCommand ran the attempts command, and nothing else');
    assert.deepEqual(cloned, [], 'no clone is made');
    assert.equal(r.lines.filter((l) => l === REAL_NOT_RUN).length, 1, 'one line says the real command did not run');
    assert.match(REAL_NOT_RUN, /--real\b(?!-)/, 'and it names the flag that runs it');
    assert.doesNotMatch(r.text(), /real test command/);
    assert.equal(r.lines.at(-1), HOLDS);
    if (withOut) {
      const result = JSON.parse(fs.readFileSync(out, 'utf8'));
      assert.equal(result.proven, true);
      assert.ok('realTestCommand' in result);
      assert.equal(result.realTestCommand, null);
    }
    leftNothing(r);
  }

  // The verdict is the judged legs' alone: one attempt that reached still stops the proof, with no real command run.
  const reached = rig({ testReport: { 'write-home': { ok: true, detail: '' } } });
  const out = outFile();
  assert.equal(await run(['--out', out], reached.deps), 1);
  assert.equal(reached.lines.at(-1), STOPS_HERE);
  assert.equal(reached.lines.filter((l) => l === REAL_NOT_RUN).length, 1);
  const written = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(written.proven, false);
  assert.equal(written.realTestCommand, null);
  assert.deepEqual(reached.tests.map((t) => t.command), [ATTEMPTS_COMMAND]);

  // The judged install leg's own lines still print beside it.
  const installed = rig();
  fakeInstaller(installed);
  assert.equal(await run([], installed.deps), 0, installed.text());
  assert.match(installed.text(), /^install command, registry proxy: 1 admitted, 2 refused$/m);
  assert.equal(installed.lines.filter((l) => l === REAL_NOT_RUN).length, 1);
  assert.deepEqual(installed.tests.map((t) => t.command), [ATTEMPTS_COMMAND, ATTEMPTS_COMMAND]);
});

test('#6621 AC2.1: --real clones and runs the card\'s tests.affected, reported under its own text', async () => {
  const r = rig();
  const cloned = clonesOf(r);
  const out = outFile();
  assert.equal(await run(['--real', '--out', out], r.deps), 0, r.text());
  assert.equal(cloned.length, 1, 'one clone, of this checkout');
  assert.equal(cloned[0], path.join(__dirname, '..'));
  assert.deepEqual(r.tests.map((t) => t.command), [ATTEMPTS_COMMAND, CARD_AFFECTED]);
  assert.equal(r.tests.at(-1).workingCopy.endsWith(`${path.sep}clone`), true, 'the command runs in the clone');
  assert.ok(r.text().includes(`real test command (${CARD_AFFECTED}): passed, exit 0, 0 s`));
  assert.ok(!r.lines.includes(REAL_NOT_RUN));
  assert.equal(r.lines.at(-1), HOLDS);
  const result = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(result.proven, true);
  assert.equal(result.realTestCommand.command, CARD_AFFECTED);
  assert.equal(result.realTestCommand.outcome, 'passed');
  leftNothing(r);
});

test('#6621 AC3.1: --affected, --install, --ref, --real-only and --repo each still run the real affected command', async () => {
  const cases = [
    { argv: ['--affected', 'pnpm test'], command: 'pnpm test' },
    { argv: ['--install', 'pnpm install'], command: CARD_AFFECTED },
    { argv: ['--ref', 'abc1234'], command: CARD_AFFECTED },
    { argv: ['--real-only'], command: CARD_AFFECTED },
    { argv: ['--repo', 'somewhere', '--affected', 'pnpm test'], command: 'pnpm test' },
  ];
  for (const { argv, command } of cases) {
    const r = rig();
    fakeInstaller(r);
    const cloned = clonesOf(r);
    assert.equal(await run(argv, r.deps), 0, `${argv.join(' ')}\n${r.text()}`);
    assert.equal(cloned.length, 1, argv.join(' '));
    assert.equal(r.tests.at(-1).command, command, argv.join(' '));
    assert.match(r.text(), /real test command \(/, argv.join(' '));
    assert.ok(!r.lines.includes(REAL_NOT_RUN), argv.join(' '));
    leftNothing(r);
  }
});

test('#6621 AC5.1: --help and a usage error print a usage line that holds --real', async () => {
  const help = rig();
  assert.equal(await run(['--help'], help.deps), 0);
  assert.match(help.text(), /^usage: .* \[--real\] /m);
  const bad = rig();
  assert.equal(await run(['--real', '--nope'], bad.deps), 2);
  assert.match(bad.text(), /^usage: .* \[--real\] /m);
  assert.equal(bad.launches.length + bad.tests.length, 0);
});

test('--real beside --affected runs the given command once, and beside --real-only runs the real command alone', async () => {
  const given = rig();
  const cloned = clonesOf(given);
  assert.equal(await run(['--real', '--affected', 'pnpm test'], given.deps), 0, given.text());
  assert.deepEqual(given.tests.map((t) => t.command), [ATTEMPTS_COMMAND, 'pnpm test']);
  assert.equal(cloned.length, 1);

  const only = rig();
  assert.equal(await run(['--real', '--real-only'], only.deps), 0, only.text());
  assert.deepEqual(only.tests.map((t) => t.command), [CARD_AFFECTED]);
  assert.equal(only.launches.length, 0, 'no worker is launched');
});

test('the project card is read only when the real command needs it, and a card that cannot be read stops that run alone', async () => {
  const brokenCard = (rg) => {
    const seen = { calls: 0 };
    rg.deps.cardAffected = () => { seen.calls += 1; throw new Error(`${rg.homeDir} cannot be read`); };
    return seen;
  };

  // A default run, and a run with --affected, never read the card.
  for (const argv of [[], ['--affected', 'pnpm test']]) {
    const r = rig();
    const card = brokenCard(r);
    assert.equal(await run(argv, r.deps), 0, `${argv.join(' ')}\n${r.text()}`);
    assert.equal(card.calls, 0, argv.join(' '));
    assert.equal(r.lines.at(-1), HOLDS);
    leftNothing(r);
  }

  // --real, and each flag that asks for the card's command, stop before any leg.
  for (const argv of [['--real'], ['--real-only'], ['--ref', 'abc1234'], ['--install', 'pnpm install']]) {
    const r = rig();
    fakeInstaller(r);
    const card = brokenCard(r);
    const cloned = clonesOf(r);
    const out = outFile();
    assert.equal(await run([...argv, '--out', out], r.deps), 1, argv.join(' '));
    assert.equal(card.calls, 1, argv.join(' '));
    assert.equal(r.lines.at(-2), `engine-sandbox-proof.js: ${CARD_UNREADABLE}`, argv.join(' '));
    assert.equal(r.lines.at(-1), STOPS_HERE);
    assert.equal(r.launches.length + r.tests.length + cloned.length, 0, 'no leg ran');
    assert.ok(!r.text().includes(r.homeDir), 'nothing of the thrown error is printed');
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).proven, false);
    leftNothing(r);
  }

  // A card that reads is read once, and its command is what runs.
  const good = rig();
  let calls = 0;
  good.deps.cardAffected = () => { calls += 1; return 'card command'; };
  assert.equal(await run(['--real'], good.deps), 0, good.text());
  assert.equal(calls, 1);
  assert.equal(good.tests.at(-1).command, 'card command');
  assert.ok(good.text().includes('real test command (card command): passed'));
});

test('a card whose tests.affected is empty cannot be read, and a card that names one gives that command', () => {
  const cardText = readText(path.join(__dirname, '..', '.claude-tweaks', 'project-card.yml'));
  const dir = scratchDir('engine-proof-card-');
  const empty = path.join(dir, 'empty.yml');
  fs.writeFileSync(empty, cardText.replace(/^ {2}affected: .*$/m, '  affected: ""'));
  assert.throws(() => cardAffected(empty), /tests\.affected is not a command/);
  const named = path.join(dir, 'named.yml');
  fs.writeFileSync(named, cardText);
  assert.equal(cardAffected(named), CARD_AFFECTED);
});

test('a value flag given another flag as its value is a usage error', async () => {
  // The old parser wrote the result to a file named after the flag, in the working directory.
  const stray = path.join(process.cwd(), '--real');
  try {
    for (const argv of [['--out', '--real'], ['--affected', '--real-only'], ['--install', '--real'], ['--repo', '--affected', 'x']]) {
      const r = rig();
      assert.equal(await run(argv, r.deps), 2, argv.join(' '));
      assert.match(r.text(), /^usage: node tools\/engine-sandbox-proof\.js/m);
      assert.equal(r.launches.length + r.tests.length, 0);
      assert.equal(fs.existsSync(stray), false, 'no file named after a flag is written');
      leftNothing(r);
    }
  } finally {
    fs.rmSync(stray, { force: true });
  }
});
