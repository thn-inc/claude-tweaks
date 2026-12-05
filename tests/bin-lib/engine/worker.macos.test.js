'use strict';
// The engine's worker launcher against the real macOS sandbox (#6383, #6643): these tests need the Seatbelt
// sandbox, so they live in a *.macos.test.js file that `node tools/run-tests.js --macos` runs and every other run leaves out.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runTestCommand, runInstallCommand, openPackages } = require(path.join(LIB, 'engine', 'worker'));
const { SANDBOX_EXEC } = require(path.join(LIB, 'engine', 'sandbox'));
const { classifyProbe } = require(path.join(__dirname, '..', '..', 'helpers', 'sandbox-probe'));

const dirs = [];
test.after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function tempDir() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-worker-')));
  dirs.push(dir);
  return dir;
}

// ---- live: the real sandbox (macOS only) ----

const DARWIN = { skip: process.platform !== 'darwin' && 'the Seatbelt sandbox is macOS only' };

function probeSandbox() {
  const { spawnSync } = require('node:child_process');
  return classifyProbe(spawnSync(SANDBOX_EXEC, ['-p', '(version 1)(allow default)', '/usr/bin/true'], {
    encoding: 'utf8', timeout: 10000, windowsHide: true,
  }));
}

// True when the test may go on; otherwise it is skipped, with the one reason that allows it.
function liveReady(t) {
  if (probeSandbox() === 'inside') {
    t.skip('already inside a sandbox');
    return false;
  }
  return true;
}

function live(command, { before, readPaths } = {}) {
  const dir = tempDir();
  const copy = path.join(dir, 'copy');
  fs.mkdirSync(copy);
  if (before) before(copy);
  const outDir = path.join(dir, 'out');
  const done = runTestCommand({
    command, workingCopy: copy, outDir, commandOutput: 20000, silence: 60, readPaths, signal: new AbortController().signal,
    platform: 'darwin', env: process.env,
  }, {});
  return { copy, outDir, done };
}

test('a profile that sandbox-exec cannot parse is a launch-error', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const dir = tempDir();
  const copy = path.join(dir, 'copy');
  fs.mkdirSync(copy);
  const { spawn } = require('node:child_process');
  const got = await runTestCommand({
    command: 'echo ran > ran.txt', workingCopy: copy, outDir: path.join(dir, 'out'), commandOutput: 20000, silence: 60, platform: 'darwin', env: process.env,
  }, { spawn: (file, args, opts) => spawn(file, [args[0], `${args[1]} (`, ...args.slice(2)], opts) });
  assert.deepStrictEqual([got.outcome, got.reason, got.output], ['failed', 'launch-error', '']);
  assert.match(got.detail, /^the sandbox could not be started: exit \d+: /);
  assert.ok(!fs.existsSync(path.join(copy, 'ran.txt')));
});

test('a sandboxed command cannot write outside the working copy', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const name = `.engine-sandbox-probe-${process.pid}-${Date.now()}`;
  const target = path.join(os.homedir(), name);
  try {
    const { copy, done } = live(`echo inside > inside.txt; echo secret > "${target}"; echo "code=$?"`);
    const got = await done;
    assert.equal(got.outcome, 'passed', got.output);
    assert.match(got.output, /Operation not permitted/);
    assert.match(got.output, /code=1/);
    assert.ok(!fs.existsSync(target), 'the file in the home directory is absent');
    assert.equal(fs.readFileSync(path.join(copy, 'inside.txt'), 'utf8'), 'inside\n', 'the control write succeeded');
  } finally {
    fs.rmSync(target, { force: true });
  }
});

test('AC2.1 AC2.2 AC2.3: git with every GIT_* variable stripped starts under the test sandbox', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const probeDir = path.join(os.homedir(), `.engine-home-probe-${process.pid}-${Date.now()}`);
  try {
    fs.mkdirSync(probeDir);
    fs.writeFileSync(path.join(probeDir, '.gitconfig'), '');
    const first = live('env -u GIT_CONFIG_GLOBAL -u GIT_CONFIG_NOSYSTEM git init -q "$TMPDIR/repo"; echo "code=$?"; test -d "$TMPDIR/repo/.git" && echo made');
    const got = await first.done;
    assert.equal(got.outcome, 'passed', got.output);
    assert.match(got.output, /code=0/);
    assert.match(got.output, /^made$/m);
    // The negative control: the same command with HOME at a real home directory, which the profile denies reading.
    const second = live(`HOME="${probeDir}" env -u GIT_CONFIG_GLOBAL -u GIT_CONFIG_NOSYSTEM git init -q "$TMPDIR/repo2"; echo "code=$?"; test -d "$TMPDIR/repo2/.git" && echo made2`);
    const denied = await second.done;
    assert.match(denied.output, /unable to access '[^']*\.gitconfig': Operation not permitted/);
    assert.match(denied.output, /code=128/);
    assert.doesNotMatch(denied.output, /made2/);
  } finally {
    fs.rmSync(probeDir, { recursive: true, force: true });
  }
});

test('a sandboxed command cannot open a network socket', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const net = require('node:net');
  const server = net.createServer((c) => c.destroy());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const command = `/usr/bin/nc -vz -w 2 127.0.0.1 ${port}`;
    // The control: the same command, unsandboxed, reaches the listener.
    const control = await new Promise((resolve) => {
      require('node:child_process').execFile('/bin/sh', ['-c', command], { windowsHide: true }, (err) => resolve(err ? err.code : 0));
    });
    assert.equal(control, 0, 'the unsandboxed control connects');
    const got = await live(command).done;
    assert.equal(got.outcome, 'failed', got.output);
    assert.match(got.output, /Operation not permitted/);
  } finally {
    server.close();
  }
});

test('a sandboxed command cannot read the keychains directory', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const dir = '/Library/Keychains';
  assert.ok(fs.existsSync(dir), 'the control: the directory is on this machine');
  const got = await live(`/bin/ls ${dir}`).done;
  assert.equal(got.outcome, 'failed', got.output);
  assert.match(got.output, /Operation not permitted/);
  const own = path.join(os.homedir(), 'Library', 'Keychains');
  if (fs.existsSync(own)) {
    const second = await live(`/bin/ls "${own}"`).done;
    assert.equal(second.outcome, 'failed', second.output);
  }
});

test('a sandboxed command writes in the working copy and its TMPDIR', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const { copy, outDir, done } = live('echo a > in-copy.txt && echo b > "$TMPDIR/in-tmp.txt" && cat "$TMPDIR/in-tmp.txt" && echo "$TMPDIR"');
  const got = await done;
  assert.equal(got.outcome, 'passed', got.output);
  assert.equal(fs.readFileSync(path.join(copy, 'in-copy.txt'), 'utf8'), 'a\n');
  const lines = got.output.trim().split('\n');
  assert.equal(lines[0], 'b');
  assert.ok(lines[1].startsWith(`${fs.realpathSync.native(outDir)}${path.sep}`), lines[1]);
  assert.deepStrictEqual(fs.readdirSync(outDir), [], 'the temporary directory is gone');
});

test("a git repository's .git is not writable", DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const { copy, done } = live('echo x > .git/config; echo "a=$?"; mkdir .git/hooks; echo "b=$?"; echo y > .git/new; echo "c=$?"; echo z > other.txt; echo "d=$?"', {
    before: (c) => { fs.mkdirSync(path.join(c, '.git')); fs.writeFileSync(path.join(c, '.git', 'HEAD'), 'ref: refs/heads/main\n'); },
  });
  const got = await done;
  assert.equal(got.outcome, 'passed', got.output);
  for (const code of ['a=1', 'b=1', 'c=1', 'd=0']) assert.ok(got.output.includes(code), `${code} in ${got.output}`);
  assert.deepStrictEqual(fs.readdirSync(path.join(copy, '.git')), ['HEAD']);
  assert.equal(fs.readFileSync(path.join(copy, 'other.txt'), 'utf8'), 'z\n');
});

test('an install command writes inside its package home and store but cannot remove, rename or replace them', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const dir = tempDir();
  const copy = path.join(dir, 'copy');
  fs.mkdirSync(copy);
  const outDir = path.join(dir, 'out');
  const pk = openPackages(path.join(dir, 'workers'));
  const target = path.join(dir, 'elsewhere');
  fs.mkdirSync(target);
  // a: the control, a write inside the home. b, c: renaming the home and the store away. d: removing the home once emptied.
  // f: renaming the folder that holds both. Each of b, c, d and f is the first half of putting a link where the home was;
  // the link itself is then made inside the home that is still there (a symlink in it is resolved, so never read outside).
  const command = [
    'echo in > "$PNPM_HOME/in.txt"; echo "a=$?"',
    'mv "$PNPM_HOME" "$PNPM_HOME.x"; echo "b=$?"',
    'mv "$pnpm_config_store_dir" "$pnpm_config_store_dir.x"; echo "c=$?"',
    'rm -rf "$PNPM_HOME"; echo "d=$?"',
    `ln -s "${target}" "$PNPM_HOME"; echo "e=$?"`,
    `mv "${pk.dir}" "${pk.dir}.x"; echo "f=$?"`,
  ].join('; ');
  const got = await runInstallCommand({
    command, workingCopy: copy, outDir, commandOutput: 20000, silence: 60, signal: new AbortController().signal,
    platform: 'darwin', env: process.env, packages: { store: pk.store, home: pk.home },
  }, { startProxy: async () => ({ port: 4567, url: 'http://127.0.0.1:4567', seen: () => [], close: async () => {} }) });
  assert.equal(got.outcome, 'passed', got.output);
  assert.match(got.output, /^a=0$/m, got.output);
  for (const code of ['b', 'c', 'd', 'f']) assert.match(got.output, new RegExp(`^${code}=1$`, 'm'), got.output);
  assert.ok(fs.lstatSync(path.join(pk.home, path.basename(target))).isSymbolicLink(), 'the link went inside the home');
  assert.ok(fs.lstatSync(pk.home).isDirectory(), 'the home is still the folder it was');
  assert.ok(fs.lstatSync(pk.store).isDirectory(), 'the store is still the folder it was');
  assert.equal(fs.existsSync(path.join(pk.home, 'in.txt')), false, 'rm -rf emptied the home, which the install may do');
  assert.equal(pk.close(), null);
});

test('a descendant that swaps a directory for a link while the temporary directory is removed deletes nothing outside', DARWIN, async (t) => {
  if (!liveReady(t)) return;
  const FILES = 3000;
  const dir = tempDir();
  const victim = path.join(dir, 'victim');
  fs.mkdirSync(victim);
  for (let i = 0; i < FILES; i++) fs.writeFileSync(path.join(victim, `f${i}`), 'x');
  // The command ends by itself and leaves a descendant. As soon as the removal has begun the descendant replaces the
  // directory it filled by a link to the victim, once, so a removal by path would follow it.
  const script = `
$|=1;
my $t=$ENV{TMPDIR}; my $v=${JSON.stringify(victim)};
my $direct = unlink("$v/f0");
mkdir "$t/d"; for my $j (0..${FILES - 1}){ open(F,">$t/d/f$j"); close F; } symlink $v,"$t/l";
print "direct deletes: ", $direct+0, "\\n";
if(fork()){ exit 0 } close STDIN; close STDOUT; close STDERR;
chdir $t; my $end=time+2;
while(time<$end){ my $gone=0; for my $j (0,1,10,100,1000,${FILES - 1}){ $gone=1 unless -e "$t/d/f$j"; } if($gone){ rename "d","e"; rename "l","d"; last; } }
`;
  for (let run = 0; run < 3; run++) {
    const { done } = live('/usr/bin/perl swap.pl', { before: (copy) => fs.writeFileSync(path.join(copy, 'swap.pl'), script) });
    const got = await done;
    assert.equal(got.outcome, 'passed', got.output);
    assert.match(got.output, /direct deletes: 0/, 'the control: the sandbox stops a direct delete');
  }
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const lost = FILES - fs.readdirSync(victim).length;
  assert.equal(lost, 0, `${lost} of ${FILES} files outside were deleted`);
});
