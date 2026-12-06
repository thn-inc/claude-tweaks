'use strict';

// tools/test-container/image.js: the content hash of the test image's source directory and the
// `docker build` call that tags it (#6645). Docker is never run: `build` takes a fake runner.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { scratchDir } = require('./helpers/tmp-dir');
const { readText } = require('./helpers/read-skill');
const { contentHash, build, ciTag, makeDocker } = require('../tools/test-container/image');

const FILES = {
  'Dockerfile': 'FROM node:20\nRUN true\n',
  'entry.js': 'console.log("hi");\n',
  'lib/helper.sh': '#!/bin/sh\necho helper\n',
};

function makeTree(files = FILES) {
  const dir = scratchDir('ct-image-');
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  return dir;
}

const HEX64 = /^[0-9a-f]{64}$/;

test('AC7.1: two copies of the directory hash the same', () => {
  const a = contentHash(makeTree());
  const b = contentHash(makeTree());
  assert.match(a, HEX64);
  assert.strictEqual(a, b);
});

test('AC7.2: one changed byte in any file changes the hash', () => {
  const base = contentHash(makeTree());
  for (const rel of Object.keys(FILES)) {
    const dir = makeTree({ ...FILES, [rel]: FILES[rel].replace(/.$/s, 'X') });
    assert.notStrictEqual(contentHash(dir), base, `changing ${rel} must change the hash`);
  }
});

test('AC7.3: an added file changes the hash', () => {
  const base = contentHash(makeTree());
  assert.notStrictEqual(contentHash(makeTree({ ...FILES, 'extra.txt': 'x' })), base);
});

test('AC7.4: a removed file changes the hash', () => {
  const base = contentHash(makeTree());
  const { 'entry.js': _gone, ...rest } = FILES;
  assert.notStrictEqual(contentHash(makeTree(rest)), base);
});

test('a rename with the same bytes changes the hash', () => {
  const { 'entry.js': bytes, ...rest } = FILES;
  const renamed = makeTree({ ...rest, 'main.js': bytes });
  assert.notStrictEqual(contentHash(renamed), contentHash(makeTree()));
});

test('contentHash of an empty directory is a stable 64-char hex', () => {
  const a = contentHash(scratchDir('ct-image-empty-'));
  assert.match(a, HEX64);
  assert.strictEqual(a, contentHash(scratchDir('ct-image-empty-')));
});

test('swapping two files contents without renaming them changes the hash', () => {
  const swapped = makeTree({ ...FILES, 'Dockerfile': FILES['entry.js'], 'entry.js': FILES['Dockerfile'] });
  assert.notStrictEqual(contentHash(swapped), contentHash(makeTree()));
});

test('retargeting a symlink changes the hash', (t) => {
  const dir = makeTree();
  try {
    fs.symlinkSync('entry.js', path.join(dir, 'link'));
  } catch (e) {
    t.skip(`cannot create symlinks here: ${e.code}`);
    return;
  }
  const before = contentHash(dir);
  fs.unlinkSync(path.join(dir, 'link'));
  fs.symlinkSync('Dockerfile', path.join(dir, 'link'));
  assert.notStrictEqual(contentHash(dir), before);
});

test('chmod +x on a file changes the hash', { skip: process.platform === 'win32' && 'Windows has no executable bit to set' }, () => {
  const dir = makeTree();
  const before = contentHash(dir);
  fs.chmodSync(path.join(dir, 'entry.js'), 0o755); // root-safe: sets the exec bit only; the test reads the hash, no denial
  assert.notStrictEqual(contentHash(dir), before);
});

test('build calls docker build with the directory and tag, asking the runner to stream', () => {
  const calls = [];
  const docker = (args, opts) => {
    calls.push([args, opts]);
    return { status: 0, stdout: '', stderr: '' };
  };
  build('/some/dir', 'ct-tests:abc', { docker });
  assert.deepStrictEqual(calls, [[['build', '-t', 'ct-tests:abc', '/some/dir'], { streamToStderr: true }]]);
});

test("build throws with docker's stderr on a non-zero status", () => {
  const docker = () => ({ status: 1, stdout: '', stderr: 'no such base image' });
  assert.throws(() => build('/d', 't', { docker }), /no such base image/);
});

test('the runner captures with a large maxBuffer when not streaming', () => {
  let seen;
  const spawn = (cmd, args, opts) => {
    seen = { cmd, args, opts };
    return { status: 0, stdout: 'out', stderr: 'err' };
  };
  const r = makeDocker(spawn)(['images']);
  assert.deepStrictEqual(r, { status: 0, stdout: 'out', stderr: 'err' });
  assert.strictEqual(seen.cmd, 'docker');
  assert.deepStrictEqual(seen.args, ['images']);
  assert.ok(seen.opts.maxBuffer >= 64 * 1024 * 1024);
  assert.strictEqual(seen.opts.windowsHide, true);
});

test('the runner streams through a child that keeps stderr off captured stdout and returns its tail', () => {
  let seen;
  const spawn = (cmd, args, opts) => {
    seen = { cmd, args, opts };
    return { status: 2, stdout: 'last stderr lines', stderr: null };
  };
  const r = makeDocker(spawn)(['build', '-t', 'x', '/d'], { streamToStderr: true });
  assert.deepStrictEqual(r, { status: 2, stdout: '', stderr: 'last stderr lines' });
  assert.strictEqual(seen.cmd, process.execPath);
  assert.deepStrictEqual(seen.args.slice(2), ['docker', 'build', '-t', 'x', '/d']);
  assert.strictEqual(seen.opts.stdio[2], 2, 'the child inherits our stderr, never our stdout');
  assert.strictEqual(seen.opts.windowsHide, true);
});

test('the runner maps a spawn error to status 1 with its message, in both modes', () => {
  const spawn = () => ({ error: new Error('spawn docker ENOENT'), status: null });
  assert.deepStrictEqual(makeDocker(spawn)(['info']), { status: 1, stdout: '', stderr: 'spawn docker ENOENT' });
  assert.deepStrictEqual(makeDocker(spawn)(['build'], { streamToStderr: true }), {
    status: 1, stdout: '', stderr: 'spawn docker ENOENT',
  });
});

test('the runner carries a spawn error code as errorCode', () => {
  const spawn = () => ({ error: Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }), status: null });
  assert.deepStrictEqual(makeDocker(spawn)(['info']), { status: 1, stdout: '', stderr: 'spawn docker ENOENT', errorCode: 'ENOENT' });
});

test('the runner maps a null status (killed child) to 1', () => {
  assert.strictEqual(makeDocker(() => ({ status: null, stdout: '', stderr: '' }))(['info']).status, 1);
});

test('ciTag returns ct-tests-ci:{hash}', () => {
  assert.strictEqual(ciTag('abc123'), 'ct-tests-ci:abc123');
});

// ---- Dockerfile pins (text only; no Docker needed) ----

const REPO_ROOT = path.join(__dirname, '..');
const DOCKERFILE = readText(path.join(REPO_ROOT, 'tools', 'test-container', 'Dockerfile'));
const DOC = readText(path.join(REPO_ROOT, 'docs', 'test-container.md'));

function docValue(docText, key) {
  const m = docText.match(new RegExp(`^${key}: (\\S+)\\s*$`, 'm'));
  if (!m) throw new Error(`docs/test-container.md has no ${key}: line`);
  return m[1];
}

// Backslash-continued lines joined, so one RUN is one logical line.
function logicalLines(text) {
  return text.replace(/\\\r?\n/g, ' ').split(/\r?\n/);
}

// Throws on the first violated pin rule. docText is docs/test-container.md.
function assertPinned(text, docText) {
  const fail = (msg) => { throw new Error(`Dockerfile pin violated: ${msg}`); };
  const lines = logicalLines(text);

  const from = lines.find((l) => /^\s*FROM\s/i.test(l));
  if (!from || !/@sha256:[0-9a-f]{64}(\s|$)/.test(from)) fail('the first FROM line is not pinned by @sha256: digest');

  const snapshotIdx = text.search(/snapshot\.debian\.org\/archive\/debian\/\d{8}T\d{6}Z/);
  if (snapshotIdx < 0) fail('no dated snapshot.debian.org archive URL');
  const secIdx = text.search(/snapshot\.debian\.org\/archive\/debian-security\/\d{8}T\d{6}Z/);
  if (secIdx < 0) fail('no dated snapshot.debian.org debian-security URL');
  const sourcesLine = lines.findIndex((l) => /snapshot\.debian\.org\/archive\/debian\/\d{8}T\d{6}Z/.test(l) && /snapshot\.debian\.org\/archive\/debian-security\/\d{8}T\d{6}Z/.test(l));
  if (sourcesLine < 0) fail('no single RUN writes both dated snapshot sources');
  const installLines = lines.map((l, i) => (!/^\s*#/.test(l) && /\bapt(-get)?\s(?:[^&|;]*\s)?install\b/.test(l) ? i : -1)).filter((i) => i >= 0);
  if (installLines.length < 2) fail('found fewer than 2 apt install lines; the install check cannot be trusted');
  if (installLines.some((i) => i <= sourcesLine)) fail('an apt install occurs before the snapshot sources line');

  const gitVersion = docValue(docText, 'git-version');
  const gitSha = docValue(docText, 'git-sha256');
  if (!text.includes(`ARG GIT_VERSION=${gitVersion}\n`)) fail(`ARG GIT_VERSION is not ${gitVersion}`);
  if (!text.includes(`ARG GIT_SHA256=${gitSha}\n`)) fail('ARG GIT_SHA256 differs from the doc');
  if (!lines.some((l) => /\$\{GIT_SHA256\}\s+\/tmp\/git\.tar\.xz"\s*\|\s*sha256sum -c/.test(l))) fail('no sha256sum -c line for the git source archive');
  if (!text.includes('https://mirrors.edge.kernel.org/pub/software/scm/git/git-${GIT_VERSION}.tar.xz')) fail('git is not fetched from mirrors.edge.kernel.org');

  const ghVersion = docValue(docText, 'gh-version');
  const ghArm = docValue(docText, 'gh-sha256-arm64');
  const ghAmd = docValue(docText, 'gh-sha256-amd64');
  if (!text.includes(`ARG GH_VERSION=${ghVersion}\n`)) fail(`ARG GH_VERSION is not ${ghVersion}`);
  if (!text.includes(`ARG GH_SHA256_ARM64=${ghArm}\n`)) fail('ARG GH_SHA256_ARM64 differs from the doc');
  if (!text.includes(`ARG GH_SHA256_AMD64=${ghAmd}\n`)) fail('ARG GH_SHA256_AMD64 differs from the doc');
  if (!/dpkg --print-architecture/.test(text)) fail('gh is not chosen by dpkg --print-architecture');
  if (!text.includes('gh_${GH_VERSION}_linux_${arch}.tar.gz')) fail('gh archive is not named for the image architecture');
  if (!lines.some((l) => /\$\{gh_sha\}\s+\/tmp\/gh\.tar\.gz"\s*\|\s*sha256sum -c/.test(l))) fail('no sha256sum -c line for the gh release archive');

  if (!text.includes('arm64) gh_sha="${GH_SHA256_ARM64}"')) fail('the gh arm64 case arm does not use GH_SHA256_ARM64');
  if (!text.includes('amd64) gh_sha="${GH_SHA256_AMD64}"')) fail('the gh amd64 case arm does not use GH_SHA256_AMD64');
  const jqVersion = docValue(docText, 'jq-version');
  const jqArm = docValue(docText, 'jq-sha256-arm64');
  const jqAmd = docValue(docText, 'jq-sha256-amd64');
  if (!text.includes(`ARG JQ_VERSION=${jqVersion}\n`)) fail(`ARG JQ_VERSION is not ${jqVersion}`);
  if (!text.includes(`ARG JQ_SHA256_ARM64=${jqArm}\n`)) fail('ARG JQ_SHA256_ARM64 differs from the doc');
  if (!text.includes(`ARG JQ_SHA256_AMD64=${jqAmd}\n`)) fail('ARG JQ_SHA256_AMD64 differs from the doc');
  if (!text.includes('jq-${JQ_VERSION}/jq-linux-${arch}')) fail('jq binary is not named for the image architecture');
  if (!lines.some((l) => /\$\{jq_sha\}\s+\/tmp\/jq"\s*\|\s*sha256sum -c/.test(l))) fail('no sha256sum -c line for the jq binary');
  if (!text.includes('arm64) jq_sha="${JQ_SHA256_ARM64}"')) fail('the jq arm64 case arm does not use JQ_SHA256_ARM64');
  if (!text.includes('amd64) jq_sha="${JQ_SHA256_AMD64}"')) fail('the jq amd64 case arm does not use JQ_SHA256_AMD64');
  const users = [...text.matchAll(/^USER\s+(\S+)/gm)];
  if (!users.length || /^(root|0)(:|$)/.test(users[users.length - 1][1])) fail('the image does not end as a non-root USER');

  const dubious = /^ownership-(mac|runner): dubious\s*$/m.test(docText);
  const hasSafe = /git config --system --add safe\.directory '\*'/.test(text);
  if (dubious && !hasSafe) fail("the doc records a dubious ownership result but safe.directory '*' is not set");
  if (!dubious && hasSafe) fail("safe.directory '*' is set although the doc records no dubious ownership");
}

function mutated(replacer) {
  const out = replacer(DOCKERFILE);
  assert.notStrictEqual(out, DOCKERFILE, 'the mutation changed nothing');
  return out;
}

test('AC8.1: the Dockerfile passes assertPinned', () => {
  assertPinned(DOCKERFILE, DOC);
});

test('AC8.2: a FROM line without a digest fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/(FROM \S+?)@sha256:[0-9a-f]{64}/, '$1')), DOC), /FROM/);
});

test('AC8.3: an apt install before the snapshot line fails', () => {
  const m = mutated((t) => t.replace(/^(FROM .*\n)/m, '$1RUN apt-get install -y curl\n'));
  assert.throws(() => assertPinned(m, DOC), /before the snapshot/);
});

test('a snapshot URL without a date fails', () => {
  const m = mutated((t) => t.replace(/archive\/debian\/\d{8}T\d{6}Z/g, 'archive/debian/latest'));
  assert.throws(() => assertPinned(m, DOC), /snapshot/);
});

const SOURCES_RUN = /RUN rm -f \/etc\/apt\/sources\.list[\s\S]*?snapshot\.list\n/;
const FIRST_INSTALL_RUN = /RUN apt-get -o Acquire::Check-Valid-Until=false update[\s\S]*?locale-gen[\s\S]*?\n\n/;

test('the real Dockerfile has at least two apt install lines, all after the sources RUN', () => {
  assert.match(DOCKERFILE, SOURCES_RUN);
  assert.match(DOCKERFILE, FIRST_INSTALL_RUN);
  assertPinned(DOCKERFILE, DOC);
});

test('moving the first real apt-get install RUN ahead of the snapshot-sources RUN fails', () => {
  const m = mutated((t) => {
    const install = t.match(FIRST_INSTALL_RUN)[0];
    return t.replace(install, '').replace(SOURCES_RUN, (s) => install + s);
  });
  assert.throws(() => assertPinned(m, DOC), /before the snapshot/);
});

test('a new apt-get -o ... install RUN before the sources RUN fails', () => {
  const m = mutated((t) => t.replace(SOURCES_RUN, (s) => `RUN apt-get -o Acquire::Check-Valid-Until=false install -y something\n${s}`));
  assert.throws(() => assertPinned(m, DOC), /before the snapshot/);
});

test('a sha256sum -c against another file does not satisfy the git or gh check', () => {
  const g = mutated((t) => t.replace('"${GIT_SHA256}  /tmp/git.tar.xz" | sha256sum -c -', '"${GIT_SHA256}  /tmp/git.tar.xz" | cat && sha256sum -c /etc/hostname'));
  assert.throws(() => assertPinned(g, DOC), /git source archive/);
  const h = mutated((t) => t.replace('"${gh_sha}  /tmp/gh.tar.gz" | sha256sum -c -', '"${gh_sha}  /tmp/gh.tar.gz" | cat && sha256sum -c /etc/hostname'));
  assert.throws(() => assertPinned(h, DOC), /gh release archive/);
});

test('swapping the gh checksums between the architecture case arms fails', () => {
  const m = mutated((t) => t.replace('arm64) gh_sha="${GH_SHA256_ARM64}"', 'arm64) gh_sha="${GH_SHA256_AMD64}"'));
  assert.throws(() => assertPinned(m, DOC), /arm64 case arm/);
});

test('an image whose last USER is root fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace('USER tester', 'USER root')), DOC), /non-root USER/);
});

test('AC8.4: a git version differing from the doc fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/ARG GIT_VERSION=\S+/, 'ARG GIT_VERSION=2.0.0')), DOC), /GIT_VERSION/);
});

test('a checksum differing from the doc fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/ARG GIT_SHA256=[0-9a-f]{64}/, `ARG GIT_SHA256=${'0'.repeat(64)}`)), DOC), /GIT_SHA256/);
});

test('a git archive with no sha256sum -c line fails', () => {
  const m = mutated((t) => t.split('\n').map((l) => (/git\.tar\.xz/.test(l) ? l.replace(/sha256sum -c -?/, 'cat') : l)).join('\n'));
  assert.throws(() => assertPinned(m, DOC), /git source archive/);
});

test('a gh version differing from the doc fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/ARG GH_VERSION=\S+/, 'ARG GH_VERSION=1.0.0')), DOC), /GH_VERSION/);
});

test('a gh arm64 checksum differing from the doc fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/ARG GH_SHA256_ARM64=[0-9a-f]{64}/, `ARG GH_SHA256_ARM64=${'0'.repeat(64)}`)), DOC), /ARM64/);
});

test('a gh amd64 checksum differing from the doc fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/ARG GH_SHA256_AMD64=[0-9a-f]{64}/, `ARG GH_SHA256_AMD64=${'0'.repeat(64)}`)), DOC), /AMD64/);
});

test('a gh download with no sha256sum -c line fails', () => {
  const m = mutated((t) => t.split('\n').map((l) => (/gh\.tar\.gz/.test(l) ? l.replace(/sha256sum -c -?/, 'cat') : l)).join('\n'));
  assert.throws(() => assertPinned(m, DOC), /gh release archive/);
});

test('a jq version differing from the doc fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/ARG JQ_VERSION=\S+/, 'ARG JQ_VERSION=1.0.0')), DOC), /JQ_VERSION/);
});

test('a jq arm64 checksum differing from the doc fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/ARG JQ_SHA256_ARM64=[0-9a-f]{64}/, `ARG JQ_SHA256_ARM64=${'0'.repeat(64)}`)), DOC), /JQ_SHA256_ARM64/);
});

test('a jq amd64 checksum differing from the doc fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/ARG JQ_SHA256_AMD64=[0-9a-f]{64}/, `ARG JQ_SHA256_AMD64=${'0'.repeat(64)}`)), DOC), /JQ_SHA256_AMD64/);
});

test('a jq download with no sha256sum -c line fails', () => {
  const m = mutated((t) => t.split('\n').map((l) => (/\/tmp\/jq"/.test(l) && /sha256sum -c/.test(l) ? l.replace(/sha256sum -c -?/, 'cat') : l)).join('\n'));
  assert.throws(() => assertPinned(m, DOC), /jq binary/);
});

test('a sha256sum -c against another file does not satisfy the jq check', () => {
  const m = mutated((t) => t.replace('"${jq_sha}  /tmp/jq" | sha256sum -c -', '"${jq_sha}  /tmp/jq" | cat && sha256sum -c /etc/hostname'));
  assert.throws(() => assertPinned(m, DOC), /jq binary/);
});

test('swapping the jq checksums between the architecture case arms fails', () => {
  const m = mutated((t) => t.replace('arm64) jq_sha="${JQ_SHA256_ARM64}"', 'arm64) jq_sha="${JQ_SHA256_AMD64}"'));
  assert.throws(() => assertPinned(m, DOC), /jq arm64 case arm/);
  const n = mutated((t) => t.replace('amd64) jq_sha="${JQ_SHA256_AMD64}"', 'amd64) jq_sha="${JQ_SHA256_ARM64}"'));
  assert.throws(() => assertPinned(n, DOC), /jq amd64 case arm/);
});

test('a jq download not keyed on the image architecture fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace('jq-linux-${arch}', 'jq-linux-arm64')), DOC), /jq binary is not named/);
});

test('a gh download not keyed on the image architecture fails', () => {
  assert.throws(() => assertPinned(mutated((t) => t.replace(/dpkg --print-architecture/g, 'echo arm64')), DOC), /print-architecture/);
});

test('a missing safe.directory line fails when the doc records a dubious ownership result', () => {
  assert.match(DOC, /^ownership-runner: dubious$/m);
  const m = mutated((t) => t.replace(/git config --system --add safe\.directory '\*'/, 'true'));
  assert.throws(() => assertPinned(m, DOC), /safe\.directory/);
});

test('a safe.directory line fails when the doc records no dubious ownership result', () => {
  const cleanDoc = DOC.replace(/^(ownership-\w+): dubious$/gm, '$1: ok');
  assert.notStrictEqual(cleanDoc, DOC);
  assert.throws(() => assertPinned(DOCKERFILE, cleanDoc), /safe\.directory/);
});

// --- the real stream wrapper, against a fake docker executable on PATH ---

const { spawn } = require('child_process');
const { installFakeDocker, writeFakeDockerDir, STUB_SKIP } = require('./helpers/fake-docker');

function streamBuild(env) {
  const restore = installFakeDocker();
  try {
    return makeDocker()(['build', '-t', 'x', 'dir'], { streamToStderr: true, env: { ...process.env, ...env } });
  } finally {
    restore();
  }
}

test("the real stream wrapper returns docker's status, an empty stdout and the end of its stderr", { skip: STUB_SKIP }, () => {
  const r = streamBuild({ FAKE_BUILD_EXIT: '3' });
  assert.strictEqual(r.status, 3);
  assert.strictEqual(r.stdout, '');
  assert.ok(r.stderr.endsWith('last-line-marker\n'), r.stderr);
  assert.ok(!r.stderr.includes('fake-build-stdout'), 'docker stdout leaked into the captured tail');
});

test('the real stream wrapper keeps its stderr tail by bytes, not by characters', { skip: STUB_SKIP }, () => {
  const r = streamBuild({ FAKE_BUILD_STDERR_E: '3000' });
  assert.strictEqual(r.status, 0);
  // 3000 two-byte characters are 6000 bytes; the tail is the last 4096 bytes (plus at most one replacement
  // character where the cut falls inside a character), never the last 4096 characters.
  assert.ok(Buffer.byteLength(r.stderr) <= 4096 + 3, `tail is ${Buffer.byteLength(r.stderr)} bytes`);
  assert.ok(r.stderr.endsWith('é\n'));
});

async function waitUntil(fn, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await new Promise((r) => setTimeout(r, 25));
  }
}

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };

test('a SIGKILL of the process running a build leaves no docker build process alive within 5 seconds', { skip: STUB_SKIP || (process.platform === 'win32' && 'SIGKILL and re-parenting are POSIX behavior') }, async () => {
  const fake = writeFakeDockerDir();
  const work = scratchDir('ct-image-kill-', { realpath: true });
  const pidFile = path.join(work, 'build-pid');
  const driver = path.join(work, 'driver.js');
  fs.writeFileSync(driver, `const { build } = require(${JSON.stringify(path.join(REPO_ROOT, 'tools', 'test-container', 'image.js'))});\ntry { build(${JSON.stringify(work)}, 'ct-tests-run:kill-probe'); } catch (_) { process.exit(1); }\n`);
  const driverChild = spawn(process.execPath, [driver], {
    stdio: 'ignore', windowsHide: true,
    env: { ...process.env, PATH: fake.envPath, FAKE_BUILD_PID: pidFile, FAKE_BUILD_HANG_MS: '60000' },
  });
  let buildPid = null;
  try {
    buildPid = await waitUntil(() => { try { const t = fs.readFileSync(pidFile, 'utf8'); return /^\d+$/.test(t) ? Number(t) : null; } catch (_) { return null; } }, 20000);
    assert.ok(buildPid, 'the fake docker build never started');
    assert.strictEqual(pidAlive(buildPid), true);
    driverChild.kill('SIGKILL');
    const gone = await waitUntil(() => !pidAlive(buildPid), 5000);
    assert.ok(gone, 'the fake docker build is still alive 5 seconds after its parent was killed');
  } finally {
    try { driverChild.kill('SIGKILL'); } catch (_) { /* already gone */ }
    if (buildPid && pidAlive(buildPid)) { try { process.kill(buildPid, 'SIGKILL'); } catch (_) { /* gone */ } }
    fake.remove();
  }
});
