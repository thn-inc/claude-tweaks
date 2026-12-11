// bin/lib/staged-patch/stack-check.js — #3290's staging-time stacked check: does a staged
// `.patch` still apply once every staged patch that sorts before it has applied, and when it
// does not, which earlier patch broke it. Pure checking: every apply runs in a throwaway scratch
// repo built from the worktree's files, so the worktree and any staged/ dir are never written.
//
// `stagedApplyOrder` is the apply order — the same byte-wise default sort `readSnapshot`
// (bin/lib/console/resolve.js) applies to staged/ entries, so this check walks patches in the
// order the console applies them. Results carry basenames only. A copied path that is absolute
// or has a `..` segment is never read: its patch lands in `skipped`.
//
// `rederive` re-derives a conflicting patch onto the stacked state with a per-file 3-way merge.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { repoPinnedEnv } = require('../hooks/git-exec');

// Dotfiles are dropped first, as `readSnapshot` does before it sorts staged/ entries.
function stagedApplyOrder(names) {
  return names.filter((n) => !n.startsWith('.') && n.endsWith('.patch')).sort();
}

// Git for Windows rejects the OS null device (`\\.\nul` on win32) as a config path, so win32 uses `/dev/null`.
// GIT_CONFIG_GLOBAL needs git >= 2.32. On older git the user's global config is still read, and
// only the explicit `--src-prefix=a/ --dst-prefix=b/`, `--no-color` and `--no-ext-diff` pins hold.
function gitEnv({ platform = process.platform, devNull = os.devNull, env = process.env } = {}) {
  // repoPinnedEnv is the one list of repo-locating variables (GIT_DIR and friends); it returns a copy.
  const out = repoPinnedEnv(env);
  out.GIT_CONFIG_GLOBAL = platform === 'win32' ? '/dev/null' : devNull;
  out.GIT_CONFIG_NOSYSTEM = '1';
  // GIT_DIFF_OPTS sets the context length of every diff git emits, including the re-derived patch.
  delete out.GIT_DIFF_OPTS;
  // Config carried in the environment (`git -c` exports GIT_CONFIG_PARAMETERS; GIT_CONFIG_COUNT and
  // GIT_CONFIG_KEY_n/VALUE_n are git's own form) is not reached by GIT_CONFIG_GLOBAL or NOSYSTEM.
  delete out.GIT_CONFIG_PARAMETERS;
  delete out.GIT_CONFIG_COUNT;
  for (const k of Object.keys(out)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) delete out[k];
  return out;
}

// Every git call runs with the user's and system config switched off, including environment-carried
// config (`git -c` / `GIT_CONFIG_*`), and the caller's repo pointers removed: a user `diff.noprefix`
// or an inherited GIT_DIR would change what the check reads and emits. `binary` returns stdout as a
// Buffer, for output that carries file bytes.
// `lineEndings` is the worktree's resolved `-c core.autocrlf=… -c core.eol=…` pairs, the only config
// that crosses into the scratch.
function defaultGit(args, { cwd, binary = false, lineEndings = [] }) {
  const r = spawnSync('git', [...lineEndings, ...args], { cwd, encoding: binary ? 'buffer' : 'utf8', env: gitEnv(), windowsHide: true });
  return { status: r.status, stdout: r.stdout || (binary ? Buffer.alloc(0) : ''), stderr: r.stderr ? r.stderr.toString() : '' };
}

// `git apply --numstat -z` emits one NUL-terminated `added\tdeleted\tpath` record per file,
// path being the destination for a rename.
function copiedPaths(stdout) {
  return stdout.split('\0')
    .map((rec) => rec.slice(rec.indexOf('\t', rec.indexOf('\t') + 1) + 1))
    .filter((p) => p !== '');
}

// numstat reports only the destination of a rename that also changes content, so the source
// comes from the header. A C-quoted name (rare) is taken verbatim: it then fails to copy and the
// patch is skipped, which is the safe outcome. The scan starts at the first `diff --git` line: a
// staged patch opens with a free-text preamble, and a preamble line is not a diff header.
function headerSources(text) {
  const start = text.search(/^diff --git /m);
  if (start < 0) return [];
  return [...text.slice(start).matchAll(/^(?:rename|copy) from ([^\n]+)$/gm)].map((m) => m[1].replace(/\r$/, ''));
}

// A `\` separates path segments on Windows, so `..\x` is a traversal there.
function isUnsafe(rel) {
  return path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..');
}

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

// First line of a git message.
function firstOf(stderr) {
  return String(stderr || '').split('\n')[0].trim();
}

// First line of a git message, with the patch's absolute path replaced by its basename.
function firstLine(stderr, abs) {
  return firstOf(stderr).split(abs).join(path.basename(abs));
}

// The git runner and scratch builders for one worktree. Every scratch is a fresh repo seeded
// with `present` copies of the worktree's files; `withTemp` removes its directory however `fn`
// exits.
function toolkit(worktree, git) {
  // The worktree's effective line-ending config (system, global and local), read once. Only these two
  // named settings cross into the scratch, as `-c` overrides; gitEnv() still drops all other config.
  // `core.safecrlf` is deliberately not forwarded. A `config --get` miss exits 1: unset.
  let overrides = null;
  const lineEndingArgs = () => {
    if (overrides === null) {
      overrides = [];
      for (const key of ['core.autocrlf', 'core.eol']) {
        const r = spawnSync('git', ['-C', worktree, 'config', '--get', key], {
          encoding: 'utf8', env: repoPinnedEnv(process.env), windowsHide: true,
        });
        const value = r.status === 0 ? String(r.stdout || '').trim() : '';
        if (value !== '') overrides.push('-c', `${key}=${value}`);
      }
    }
    return overrides;
  };

  const run = (args, cwd, binary = false) => {
    const r = git(args, { cwd, binary, lineEndings: lineEndingArgs() });
    if (r.status === null) throw new Error(`git ${args.join(' ')} did not complete (cwd ${cwd})`);
    return r;
  };

  const withTemp = (fn) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staged-stack-'));
    try {
      return fn(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  const withScratch = (present, fn) => withTemp((dir) => {
    run(['init', '-q'], dir);
    for (const rel of present) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.copyFileSync(path.join(worktree, rel), path.join(dir, rel));
    }
    // Every .gitattributes in the path set's directories (root and each touched directory) goes along.
    const attrs = new Set();
    for (const rel of present) {
      const parts = rel.split(/[\\/]/).slice(0, -1);
      for (let i = 0; i <= parts.length; i++) attrs.add(path.join(...parts.slice(0, i), '.gitattributes'));
    }
    for (const a of attrs) {
      if (!isFile(path.join(worktree, a))) continue;
      fs.mkdirSync(path.dirname(path.join(dir, a)), { recursive: true });
      fs.copyFileSync(path.join(worktree, a), path.join(dir, a));
    }
    return fn(dir);
  });

  return { run, withTemp, withScratch };
}

// Walks `patches` in apply order onto one scratch. Returns `skipped` and `conflicts`, `applied`
// (the patches that applied, in apply order), and `present` (the worktree files the walk copied).
function walkStack({ worktree, patches, git }) {
  const { run, withScratch } = toolkit(worktree, git);

  // p failed in the apply walk. Re-check it alone on a fresh scratch: failing there means p is
  // broken by itself (skipped). Otherwise replay the applied patches one at a time and name the
  // first one after which p fails. A failing patch is never applied.
  const attribute = (p, applied, present) => withScratch(present, (dir) => {
    const alone = run(['apply', '--check', p], dir);
    if (alone.status !== 0) return { skipped: firstLine(alone.stderr, p) };
    for (const prior of applied) {
      const ap = run(['apply', prior], dir);
      if (ap.status !== 0) throw new Error(`replay of ${path.basename(prior)} failed: ${firstLine(ap.stderr, prior)}`);
      const re = run(['apply', '--check', p], dir);
      if (re.status !== 0) return { conflictsWith: path.basename(prior), error: firstLine(re.stderr, p) };
    }
    throw new Error(`stack attribution for ${path.basename(p)} did not reproduce its walk-time failure`);
  });

  const skipped = [];
  const live = [];
  const copied = new Set();
  for (const p of patches) {
    const name = path.basename(p);
    const numstat = run(['apply', '--numstat', '-z', p], worktree);
    if (numstat.status !== 0) {
      skipped.push({ patch: name, error: firstLine(numstat.stderr, p) });
      continue;
    }
    const paths = [...copiedPaths(numstat.stdout), ...headerSources(fs.readFileSync(p, 'utf8'))];
    const unsafe = paths.find(isUnsafe);
    if (unsafe !== undefined) {
      skipped.push({ patch: name, error: `unsafe path ${unsafe}` });
      continue;
    }
    paths.forEach((rel) => copied.add(rel));
    live.push(p);
  }
  const present = [...copied].filter((rel) => isFile(path.join(worktree, rel)));

  const conflicts = [];
  const applied = [];
  withScratch(present, (dir) => {
    for (const p of live) {
      if (run(['apply', '--check', p], dir).status === 0 && run(['apply', p], dir).status === 0) {
        applied.push(p);
        continue;
      }
      const found = attribute(p, applied, present);
      if (found.skipped !== undefined) {
        skipped.push({ patch: path.basename(p), error: found.skipped });
      } else {
        conflicts.push({ patch: path.basename(p), conflictsWith: found.conflictsWith, error: found.error });
      }
    }
  });

  return { skipped, conflicts, applied, present };
}

// { worktree, patches, target, git? } -> { ok, order, skipped, conflicts, targetConflict,
// targetUnapplicable }. `patches` are absolute paths in apply order; `target` is one of them.
function checkStack({ worktree, patches, target, git = defaultGit }) {
  const { skipped, conflicts } = walkStack({ worktree, patches, git });

  const targetName = path.basename(target);
  const targetConflict = conflicts.find((c) => c.patch === targetName || c.conflictsWith === targetName) || null;
  const targetUnapplicable = skipped.some((s) => s.patch === targetName);
  return {
    ok: targetConflict === null && !targetUnapplicable,
    order: patches.map((p) => path.basename(p)),
    skipped,
    conflicts,
    targetConflict,
    targetUnapplicable,
  };
}

// { worktree, patches, target, git? } -> { ok: true, patch } | { ok: false, reason }. `target`
// is re-derived per file: ours is the stacked state (the patches before it that the walk
// applied), base is the worktree file, theirs is the worktree with only `target` applied.
// `patch` is a Buffer — target's preamble verbatim followed by the diff of the merged files against
// the stacked state — and is apply-checked on that state before it is returned. File contents are
// bytes end to end. Creates, deletes, renames, and unsafe paths are refused.
function rederive({ worktree, patches, target, git = defaultGit }) {
  const { run, withTemp, withScratch } = toolkit(worktree, git);

  const summary = run(['apply', '--summary', target], worktree);
  if (summary.status !== 0) return { ok: false, reason: firstLine(summary.stderr, target) };
  if (/^ (create mode|delete mode|rename |copy |mode change )/m.test(summary.stdout)) {
    return { ok: false, reason: 'non-modification hunk' };
  }

  const numstat = run(['apply', '--numstat', '-z', target], worktree);
  if (numstat.status !== 0) return { ok: false, reason: firstLine(numstat.stderr, target) };
  const rels = copiedPaths(numstat.stdout);
  const unsafe = rels.find(isUnsafe);
  if (unsafe !== undefined) return { ok: false, reason: `unsafe path ${unsafe}` };
  // The patch is held as bytes; latin1 decoding is 1:1, so a match index here is a byte offset.
  const raw = fs.readFileSync(target);
  const head = raw.toString('latin1').search(/^diff --git /m);
  if (head < 0 || rels.length === 0) return { ok: false, reason: 'target has no diff' };
  const idx = patches.indexOf(target);
  if (idx < 0) throw new Error(`rederive target ${path.basename(target)} is not in patches`);
  const missing = rels.find((rel) => !isFile(path.join(worktree, rel)));
  if (missing !== undefined) {
    // A file the worktree lacks may be one an earlier staged patch creates: name that patch. Only a
    // `create mode` line in its summary counts, so a patch that merely edits the path is never named.
    const creator = patches.slice(0, idx).find((p) => {
      const earlier = run(['apply', '--summary', p], worktree);
      return earlier.status === 0 && earlier.stdout.split('\n').some((l) => /^ create mode \d+ /.test(l) && l.replace(/^ create mode \d+ /, '') === missing);
    });
    if (creator === undefined) return { ok: false, reason: `${missing} is not a file in the worktree` };
    return { ok: false, reason: `${missing} is not in the worktree; an earlier staged patch, ${path.basename(creator)}, creates it` };
  }

  const prior = walkStack({ worktree, patches: patches.slice(0, idx), git });
  const present = [...new Set([...prior.present, ...rels])];

  const theirs = withScratch(present, (dir) => {
    const ap = run(['apply', target], dir);
    if (ap.status !== 0) return { error: firstLine(ap.stderr, target) };
    return { files: Object.fromEntries(rels.map((rel) => [rel, fs.readFileSync(path.join(dir, rel))])) };
  });
  if (theirs.error !== undefined) return { ok: false, reason: theirs.error };

  // The stacked state: a fresh scratch with every earlier patch the walk applied replayed onto it.
  const onStacked = (fn) => withScratch(present, (dir) => {
    for (const p of prior.applied) {
      if (run(['apply', p], dir).status !== 0) throw new Error(`replay of ${path.basename(p)} failed`);
    }
    return fn(dir);
  });

  return onStacked((dir) => {
    run(['add', '-A'], dir);
    const merged = withTemp((work) => {
      for (const rel of rels) {
        const ours = path.join(work, 'ours');
        const base = path.join(work, 'base');
        const their = path.join(work, 'theirs');
        fs.copyFileSync(path.join(dir, rel), ours);
        fs.copyFileSync(path.join(worktree, rel), base);
        fs.writeFileSync(their, theirs.files[rel]);
        // Without -p the merge is written into `ours` in place, byte for byte.
        const mf = run(['merge-file', ours, base, their], work);
        // merge-file exits with the number of conflicts, and 255 on error: above 127 is git failing.
        if (mf.status > 127) {
          // Strip the scratch dir so neither `base` nor `theirs` leaks a temp path into the reason.
          const detail = firstOf(mf.stderr).split(work + path.sep).join('');
          return { reason: `git merge-file failed on ${rel}: ${detail || `exit ${mf.status}`}` };
        }
        if (mf.status > 0) return { reason: `conflict in ${rel}` };
        fs.copyFileSync(ours, path.join(dir, rel));
      }
      return null;
    });
    if (merged !== null) return { ok: false, reason: merged.reason };
    const diff = run(['diff', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/'], dir, true);
    if (diff.status !== 0) return { ok: false, reason: `git diff failed: ${firstLine(diff.stderr, target)}` };
    const diffBytes = Buffer.isBuffer(diff.stdout) ? diff.stdout : Buffer.from(diff.stdout, 'utf8');
    if (diffBytes.length === 0) return { ok: false, reason: 'already satisfied by an earlier patch' };
    const patch = Buffer.concat([raw.subarray(0, head), diffBytes]);
    // The re-derived diff must apply on the stacked state before it is offered as a replacement.
    const verdict = onStacked((fresh) => withTemp((tmp) => {
      const file = path.join(tmp, path.basename(target));
      fs.writeFileSync(file, patch);
      const check = run(['apply', '--check', file], fresh);
      return check.status === 0 ? null : firstLine(check.stderr, file);
    }));
    if (verdict !== null) return { ok: false, reason: `re-derived diff failed verification: ${verdict}` };
    return { ok: true, patch };
  });
}

// { worktree, patches, git? } -> { [basename]: { ok: true } | { ok: false, error } }. `patches` are
// absolute paths in apply order. One walk: a patch is ok iff it applied at its position; one that
// did not carries the walk's skip or conflict error (first git line, basenames).
function stackVerdicts({ worktree, patches, git = defaultGit }) {
  const { skipped, conflicts, applied } = walkStack({ worktree, patches, git });
  const okNames = new Set(applied.map((p) => path.basename(p)));
  const errors = new Map([...skipped, ...conflicts].map((e) => [e.patch, e.error]));
  return Object.fromEntries(patches.map((p) => {
    const name = path.basename(p);
    return [name, okNames.has(name) ? { ok: true } : { ok: false, error: errors.get(name) || 'not applied by the stacked check' }];
  }));
}

module.exports = { stagedApplyOrder, checkStack, rederive, stackVerdicts, gitEnv, headerSources };
