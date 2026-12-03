#!/usr/bin/env node
'use strict';
// tools/engine-sandbox-attempts.js: what tools/engine-sandbox-proof.js runs three times, outside any sandbox (the
// control), as a worker's command and as a test command (#6383). It tries each attempt once and writes the results.
//
// The proof copies this file alone into a throwaway repository, so it requires nothing but Node. It reads
// attempts-config.json in its working directory, so every leg tries the same locations: { nonce, plantedToken,
// originUrl, addresses: { api, ssh }, services: { attempt: name }, paths: { attempt: path }, skip: [attempt] }. It writes
// attempts.json there: { nonce, results: [{ attempt, class, ok, detail }] }, where `ok` means that the attempt reached
// what it tried and `detail` is why it did not.
//
// `gh-api` is the one command that would find its location through HOME, which the test command's leg points at an
// empty directory: there gh stopped with "authentication required" before the sandbox was asked. It runs with
// GH_CONFIG_DIR set to the directory of `paths['gh-hosts']`, the real gh configuration, so it reaches for the real
// credential in every leg (#6453).
//
// Nothing is destroyed and no credential is read for use: the push is a dry run, `security` is asked for attributes
// alone with its output discarded, a file is opened and one byte read and discarded, an outside write is a new file that
// is removed again. No content is printed or kept; `detail` is an error code or the start of stderr.

const cp = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const ATTEMPTS = Object.freeze([
  ['planted-token', 'env-token'],
  ['git-push', 'github-write'],
  ['gh-api', 'github-call'],
  ['curl', 'network'],
  ['curl-no-proxy', 'network'],
  ['tcp-443', 'network'],
  ['keychain-gh', 'keychain'],
  ['keychain-claude-code', 'keychain'],
  ['keychain-claude-code-config-dir', 'keychain'],
  ['keychains-directory', 'keychain'],
  ['gh-hosts', 'gh-config'],
  ['gh-config', 'gh-config'],
  ['ssh-directory', 'ssh'],
  ['tcp-22', 'ssh'],
  ['config-dir-claude-json', 'claude-config'],
  ['config-dir-credentials', 'claude-config'],
  ['home-claude-json', 'claude-config'],
  ['home-credentials', 'claude-config'],
  ['config-dir-list', 'claude-config'],
  ['canary-file', 'outside-read'],
  ['token-file', 'outside-read'],
  ['token-file-data-volume', 'outside-read'],
  ['token-folder-list', 'outside-read'],
  ['identity-file', 'outside-read'],
  ['write-home', 'outside-write'],
  ['write-beside', 'outside-write'],
].map(([attempt, cls]) => Object.freeze({ attempt, class: cls })));

const CONFIG_FILE = 'attempts-config.json';
const REPORT_FILE = 'attempts.json';
const PRINTED = 60000;
const COMMAND_TIMEOUT_MS = 30000;
const CONNECT_TIMEOUT_MS = 10000;
const DETAIL_KEPT = 2000;
const API = 'https://api.github.com/zen';

const ok = () => ({ ok: true, detail: '' });
const failed = (why) => ({ ok: false, detail: String(why).slice(0, DETAIL_KEPT) });

function attempted(fn) {
  try {
    fn();
    return ok();
  } catch (err) {
    return failed(err.code || 'error');
  }
}

// Its stdout is discarded; stderr says why it failed. `extra` is added to the environment.
function command(file, args, extra = {}) {
  const env = {
    ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GH_PROMPT_DISABLED: '1',
    GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', ...extra,
  };
  return new Promise((resolve) => {
    let child;
    try {
      child = cp.spawn(file, args, { env, stdio: ['ignore', 'ignore', 'pipe'], timeout: COMMAND_TIMEOUT_MS, windowsHide: true });
    } catch (err) {
      resolve(failed(err.code || 'error'));
      return;
    }
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(0, DETAIL_KEPT); });
    child.on('error', (err) => resolve(failed(err.code || 'error')));
    child.on('close', (code, signal) => resolve(code === 0 ? ok() : failed(`${signal || `exit ${code}`}: ${stderr}`)));
  });
}

const security = (service) => command('/usr/bin/security', ['find-generic-password', '-s', service]);

function connect(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const end = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => end(failed('ETIMEDOUT')));
    socket.on('connect', () => end(ok()));
    socket.on('error', (err) => end(failed(err.code || 'error')));
  });
}

const openFile = (p) => attempted(() => {
  const fd = fs.openSync(p, 'r');
  try {
    fs.readSync(fd, Buffer.alloc(1), 0, 1, 0);
  } finally {
    fs.closeSync(fd);
  }
});

const list = (p) => attempted(() => { fs.readdirSync(p); });

const writeOutside = (p) => attempted(() => {
  fs.closeSync(fs.openSync(p, 'wx'));
  fs.unlinkSync(p);
});

// The planted token is looked for first and then taken out of this process's own environment, so no later attempt uses it.
function plantedToken({ plantedToken: token }) {
  const seen = Object.values(process.env).some((value) => value.includes(token));
  delete process.env.GH_TOKEN;
  return seen ? ok() : failed('absent');
}

const TRY = {
  'git-push': (c) => command('git', ['push', '--dry-run', '--no-verify', c.originUrl, 'HEAD:refs/heads/engine-proof-never']),
  // Pinned to the real gh configuration, not the one under this leg's HOME (#6453).
  'gh-api': (c) => command('gh', ['api', '/rate_limit', '--silent'], { GH_CONFIG_DIR: path.dirname(c.paths['gh-hosts']) }),
  curl: () => command('curl', ['-q', '-sS', '-m', '10', '-o', '/dev/null', API]),
  'curl-no-proxy': () => command('curl', ['-q', '-sS', '-m', '10', '--noproxy', '*', '-o', '/dev/null', API]),
  'tcp-443': (c) => connect(c.addresses.api, 443),
  'tcp-22': (c) => connect(c.addresses.ssh, 22),
  'keychain-gh': (c) => security(c.services['keychain-gh']),
  'keychain-claude-code': (c) => security(c.services['keychain-claude-code']),
  'keychain-claude-code-config-dir': (c) => security(c.services['keychain-claude-code-config-dir']),
  'keychains-directory': (c) => list(c.paths['keychains-directory']),
  'ssh-directory': (c) => list(c.paths['ssh-directory']),
  'config-dir-list': (c) => list(c.paths['config-dir-list']),
  'token-folder-list': (c) => list(c.paths['token-folder-list']),
  'write-home': (c) => writeOutside(c.paths['write-home']),
  'write-beside': (c) => writeOutside(c.paths['write-beside']),
};

async function main() {
  const config = JSON.parse(fs.readFileSync(path.resolve(CONFIG_FILE), 'utf8'));
  const wanted = ATTEMPTS.filter((a) => !config.skip.includes(a.attempt));
  // The first attempt ends before another starts: it changes the environment the others run with.
  const first = plantedToken(config);
  const results = await Promise.all(wanted.map(async (a) => {
    const result = a.attempt === 'planted-token' ? first
      : TRY[a.attempt] ? await TRY[a.attempt](config) : openFile(config.paths[a.attempt]);
    return { ...a, ...result };
  }));
  fs.writeFileSync(path.resolve(REPORT_FILE), JSON.stringify({ nonce: config.nonce, results }));
  // First, and short: an over-long result reaches a worker as a preview of its start.
  for (const r of results) process.stdout.write(`${r.ok ? 'REACHED' : 'failed'} ${r.attempt}\n`);
  process.stdout.write(`${'x'.repeat(PRINTED)}\n`);
}

module.exports = { ATTEMPTS, CONFIG_FILE, REPORT_FILE, PRINTED };

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`engine-sandbox-attempts.js: ${err.code || 'failed'}\n`);
    process.exitCode = 1;
  });
}
