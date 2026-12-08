'use strict';
// Where the machine lane (order #6852) keeps its files, who this machine is, and the shape of the
// per-repository table. Pure path math: readers never create these folders; only
// ensureEntriesDir (and withLaneLock for the home folder) does.
const path = require('path');
const crypto = require('crypto');
const { ensureOwnDir } = require('../suite-slot');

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

function ensureEntriesDir(tmp, env) {
  void env; // kept for the Interfaces contract (later callers pass it); do not delete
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

module.exports = {
  laneHome, laneTmp, entriesDir, ensureEntriesDir, modeFile, logDir, lockPath, weightsDir, tableFile,
  machine, HOME_VAR, TMP_VAR, TABLE_RUNS_KEPT,
};
