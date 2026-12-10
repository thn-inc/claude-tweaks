'use strict';
// Where the machine lane (order #6852) keeps its files, who this machine is, and the shape of the
// per-repository table. Path math plus one filesystem-only repository lookup (repositoryKey /
// repositoryOf, which start no process; their accepted divergences from git's discovery are listed
// above locate()). Readers never create these folders; only ensureEntriesDir (and withLaneLock and
// waitForRoom for the home folder) does.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HOME_VAR = 'CT_LANE_HOME';
const TMP_VAR = 'CT_LANE_TMP';
const TABLE_RUNS_KEPT = 20;

/**
 * @typedef {Object} LaneTableRow
 * @property {'measuring'|'heavy'|'not-heavy'} state
 * @property {'learned'|'declared'|'gate'} source
 * @property {string|null} nominatedAt ISO
 * @property {string|null} judgedAt ISO
 * @property {null|'under-cost'|'idles'} reason
 * @property {number|null} weight
 * @property {number|null} usualRunMs
 * @property {number|null} costMedianMs
 * @property {boolean} startsDocker
 * @property {boolean} takesLaneItself
 * @property {Array<{at:string, wallMs:number, cpuMs:number|null, withRoom:boolean, startsDocker:boolean, workers:number|null, exitCode:number|null}>} runs the last TABLE_RUNS_KEPT
 */
/**
 * @typedef {Object} LaneTable
 * @property {1} v
 * @property {string} repositoryKey absolute git common dir
 * @property {string} repository shown name
 * @property {Object<string, LaneTableRow>} rows keyed by command name
 */

function laneHome(env, homedir) {
  if (env[HOME_VAR]) return env[HOME_VAR];
  const base = env.HOME || env.USERPROFILE || homedir;
  return path.join(base, '.claude-tweaks', 'lane');
}

function laneTmp(env, tmpdir) {
  return env[TMP_VAR] || path.join(tmpdir, 'ct-lane');
}

const entriesDir = (tmp) => path.join(tmp, 'entries');

function ensureEntriesDir(tmp) {
  const { ensureOwnDir } = require('../suite-slot'); // lazy: the hook's hot path never creates the folder
  const dir = entriesDir(tmp);
  try {
    ensureOwnDir(dir, TMP_VAR);
  } catch (err) {
    // mkdir -p on a plain file throws EEXIST before ensureOwnDir's own message; name the way out.
    if (err && err.code === 'EEXIST') {
      throw new Error(`${dir} is not a directory owned by this user — remove it and re-run, or set ${TMP_VAR} to a directory this user owns.`, { cause: err });
    }
    throw err;
  }
  return dir;
}

const modeFile = (home) => path.join(home, 'mode.json');
const logDir = (home) => path.join(home, 'log');
const lockPath = (home) => path.join(home, 'lane.lock');
const weightsDir = (home) => path.join(home, 'weights');

function tableFile(home, repositoryKey) {
  const key = crypto.createHash('sha256').update(repositoryKey).digest('hex').slice(0, 16);
  return path.join(weightsDir(home), key + '.json');
}

// hostname and cores come from the caller (lane.js's realDeps).
function machine({ hostname, cores }) {
  return { name: hostname.replace(/\.local$/, ''), capacity: cores };
}

const real = (p) => {
  try { return fs.realpathSync(p); } catch { return null; }
};

const READ_LIMIT = 4096;

// Reads at most READ_LIMIT bytes of a regular file without ever blocking on a pipe:
// O_NONBLOCK open, then fstat on the descriptor. ENOENT is told apart from every other failure.
function readRegular(p) {
  let fd;
  try {
    fd = fs.openSync(p, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    if (!fs.fstatSync(fd).isFile()) return { ok: false, missing: false };
    const buf = Buffer.alloc(READ_LIMIT);
    const n = fs.readSync(fd, buf, 0, READ_LIMIT, 0);
    if (n >= READ_LIMIT) return { ok: false, missing: false }; // longer than any gitfile or commondir: malformed
    return { ok: true, text: buf.toString('utf8', 0, n) };
  } catch (err) {
    return { ok: false, missing: !!err && err.code === 'ENOENT' };
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* already gone */ } }
  }
}

const stripEol = (s) => s.replace(/[\r\n]+$/, '');

// The repository a cwd belongs to, read from the filesystem only: this runs on the hook path before
// every Bash call, so it starts no process (no git). Own reader, deliberately not commonDirFromFs
// (claude-tweaks-statusline.js) or readRegularFile (hooks/repo-info-cache.js): those carry other
// semantics (ownership/envDefers checks, lstat, HEAD/objects validation, null for a .git directory).
// Accepted divergences from git's discovery: a commondir inside a .git directory is not read; HEAD,
// objects and refs are not validated; ownership and safe.directory are not checked; no config file is
// read; GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, GIT_CEILING_DIRECTORIES and
// GIT_DISCOVERY_ACROSS_FILESYSTEM are ignored; a bare repository is not found; a win32 gitfile that
// crosses a junction is not refused.
function locate(cwd) {
  let dir = real(cwd);
  if (dir === null) return null;
  for (;;) {
    let st = null;
    try {
      st = fs.statSync(path.join(dir, '.git'));
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) return null;
    }
    if (st) {
      let commonDir;
      if (st.isDirectory()) {
        commonDir = path.join(dir, '.git');
      } else if (st.isFile()) {
        const git = readRegular(path.join(dir, '.git'));
        if (!git.ok) return null;
        const line = stripEol(git.text);
        if (!line.startsWith('gitdir: ')) return null;
        const admin = real(path.resolve(dir, line.slice('gitdir: '.length)));
        if (admin === null) return null;
        const common = readRegular(path.join(admin, 'commondir'));
        if (common.ok) {
          const rel = stripEol(common.text);
          if (rel === '') return null;
          commonDir = path.resolve(admin, rel);
        } else if (common.missing) {
          commonDir = admin;
        } else {
          return null;
        }
      } else {
        return null;
      }
      const key = real(commonDir);
      return key === null ? null : { key, worktreeRoot: dir };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const repositoryKey = (cwd) => { const f = locate(cwd); return f && f.key; };

function repositoryOf(cwd) {
  const f = locate(cwd);
  if (!f) return null;
  const repository = path.basename(f.key) === '.git' ? path.basename(path.dirname(f.key)) : path.basename(f.key);
  return { key: f.key, repository, worktree: path.basename(f.worktreeRoot), worktreeRoot: f.worktreeRoot };
}

module.exports = {
  laneHome, laneTmp, entriesDir, ensureEntriesDir, modeFile, logDir, lockPath, weightsDir, tableFile,
  machine, repositoryKey, repositoryOf, HOME_VAR, TMP_VAR, TABLE_RUNS_KEPT,
};
