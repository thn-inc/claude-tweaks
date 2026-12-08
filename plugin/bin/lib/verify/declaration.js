// plugin/bin/lib/verify/declaration.js — reads and validates the project's
// .claude-tweaks/verify-scope.json (#1922): the caller-named declaration that
// maps changed-path globs to test suites and static checks. Not a policy key
// (never read by resolve-policy.js); the runner receives its path as an
// explicit --scope input. A missing file is {ok: true, decl: null,
// missing: true} — mode full, today's behavior — never a throw; `missing`
// lets a caller tell "no declaration" (ENOENT) apart from a read that failed
// for another reason (EACCES, EISDIR, ...), which is ok: false instead so it
// is never silently treated as "not declared" (review finding, refs #1922).
// Every invalid field is reported, not just the first, so a project fixes
// its declaration in one pass. A declaration with no `checks.tests` declares
// zero suites — valid, its rules may only use `'*'` or `[]` (#1924).
'use strict';

const fs = require('fs');
const path = require('path');
const { canonicalRealpath, resolveWithin } = require('../path-guard');
const { globToRegExp } = require('../issues/blast-radius');

const DECLARATION_PATH = '.claude-tweaks/verify-scope.json';
const DEFAULT_MAX_RETRIES = 1;
const MAX_RETRIES_CEILING = 2;
const DEFAULT_MAX_AGE_COMMITS = 200;
const GIT_COMMON_DIR_TOKEN = '{git-common-dir}';
const IMPACT_KEYS = ['suite', 'command', 'tests', 'maxAgeCommits', 'map', 'fetch'];
const CI_KEYS = ['workflow', 'job', 'waitSeconds', 'pollSeconds'];
const CONCURRENCY_KEYS = ['suiteSlots', 'reruns', 'timeoutPatterns'];
const TEST_RUNS_KEYS = ['commands', 'files', 'workerEnv', 'ignore'];
const TEST_RUNS_COMMAND_KEYS = ['run', 'via', 'picksFiles', 'from', 'suite'];
// #4347: a CI run of this repo's suite takes ~3.5 min plus queueing; 15 min
// matches the job's own timeout-minutes, so a run that is still going past it
// would have been killed anyway.
const DEFAULT_CI_WAIT_SECONDS = 900;
const DEFAULT_CI_POLL_SECONDS = 20;

function isPlainObject(v) { return typeof v === 'object' && v !== null && !Array.isArray(v); }

// impact.map (#4024): a relative path (either separator) with no `..`
// segment, optionally behind a leading `{git-common-dir}/` — the token is
// expanded only there, so it may not appear anywhere else.
function isSafeMapPath(p) {
  if (typeof p !== 'string' || p === '') return false;
  const rest = p.startsWith(`${GIT_COMMON_DIR_TOKEN}/`) ? p.slice(GIT_COMMON_DIR_TOKEN.length + 1) : p;
  return !rest.includes(GIT_COMMON_DIR_TOKEN) && isRelativeNoDotDot(rest);
}

// The relative-path core shared by impact.map and testRuns: a non-empty path
// (either separator, no drive letter) with no `..` segment.
function isRelativeNoDotDot(p) {
  if (typeof p !== 'string' || p === '') return false;
  if (p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p)) return false;
  return !p.split(/[\\/]/).includes('..');
}

// testRuns.commands[].from and testRuns.files (#6626): that core, plus no
// blank value and no surrounding whitespace. Kept out of the core so
// impact.map acceptance does not change.
function isTrimmedRelativePath(p) {
  return isRelativeNoDotDot(p) && p === p.trim();
}

// The whitespace split every consumer of a testRuns `run` compares by: the
// validator's duplicate check and the reader's matcher.
function splitWords(text) {
  if (typeof text !== 'string') return [];
  return text.trim().split(/\s+/).filter(Boolean);
}

// `selfPath` (optional): the repo-relative path of the file actually read,
// when the caller knows it — a `--scope` naming a declaration outside the
// default location gets the same self-covering `generated` refusal below.
function readDeclaration(filePath, fsImpl = fs, { selfPath = null } = {}) {
  let text;
  try {
    text = fsImpl.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, decl: null, missing: true };
    return { ok: false, errors: [`verify-scope.json: could not read ${filePath}: ${err && err.message ? err.message : String(err)}`] };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`verify-scope.json: could not parse JSON: ${err.message}`] };
  }
  const errors = [];
  if (!isPlainObject(raw)) return { ok: false, errors: ['verify-scope.json: top level must be an object'] };

  // checks
  const checks = raw.checks;
  let suites = [];
  let toolScoped = false;
  let tests = null;
  if (!isPlainObject(checks)) {
    errors.push('checks: must be an object with a `tests` entry');
  } else {
    for (const key of ['types', 'lint']) {
      if (checks[key] !== undefined && typeof checks[key] !== 'string') errors.push(`checks.${key}: must be a string when present`);
    }
    if (checks.tests === undefined) {
      // Valid — zero suites (#1924). tests/suites already default to
      // null/[] above, so there is nothing to assign here.
    } else if (typeof checks.tests === 'string' && checks.tests.trim() !== '') {
      tests = checks.tests;
      suites = ['tests'];
      toolScoped = checks.tests.includes('{base}');
    } else if (isPlainObject(checks.tests) && Object.keys(checks.tests).length > 0) {
      tests = {};
      for (const [name, cmd] of Object.entries(checks.tests)) {
        if (!/^[A-Za-z0-9_-]+$/.test(name)) errors.push(`checks.tests.${name}: suite name must match [A-Za-z0-9_-]+`);
        if (typeof cmd !== 'string' || cmd.trim() === '') errors.push(`checks.tests.${name}: command must be a non-empty string`);
        tests[name] = cmd;
      }
      suites = Object.keys(checks.tests);
    } else if (checks.tests !== undefined && typeof checks.tests !== 'string' && !isPlainObject(checks.tests)) {
      // A present but wrong-typed value (array, number, boolean, null, ...)
      // is a distinct mistake from leaving it out entirely — name the actual
      // type rather than reusing the "required" message (review finding,
      // refs #1922). Undefined is handled above (valid, zero suites); empty
      // string/object still fall through below, keeping the existing
      // "required" message.
      errors.push(`checks.tests: must be a command string or a map of suite name to command, got ${typeof checks.tests}`);
    } else {
      errors.push('checks.tests: required — a command string or a map of suite name to command');
    }
  }
  const declared = new Set(suites);

  // retry
  const retry = {};
  if (raw.retry !== undefined) {
    if (!isPlainObject(raw.retry)) {
      errors.push('retry: must be a map of suite name to a per-file command template');
    } else {
      for (const [name, tmpl] of Object.entries(raw.retry)) {
        if (!declared.has(name)) errors.push(`retry.${name}: unknown suite (declared: ${suites.join(', ') || 'none'})`);
        if (typeof tmpl !== 'string' || !tmpl.includes('{file}')) errors.push(`retry.${name}: template must be a string containing {file}`);
        retry[name] = tmpl;
      }
    }
  }

  // impact (#4024): test-impact selection for one declared suite — a rule
  // `{match, impact: true, static}` runs only the test files (the `tests`
  // globs) a traced map says read a changed path, via `command`'s {files}.
  // `map` null means the default `{git-common-dir}/` + impact.js's
  // DEFAULT_MAP_NAME. Incompatible with a tool-scoped command ({base}): that
  // tool already selects its own tests.
  let impact = null;
  if (raw.impact !== undefined) {
    const before = errors.length;
    const blk = raw.impact;
    if (!isPlainObject(blk)) {
      errors.push('impact: must be an object of {suite, command, tests, maxAgeCommits?, map?, fetch?}');
    } else {
      const unknown = Object.keys(blk).filter((k) => !IMPACT_KEYS.includes(k));
      if (unknown.length) errors.push(`impact: unknown key(s) ${unknown.map((k) => JSON.stringify(k)).join(', ')} (allowed: ${IMPACT_KEYS.join(', ')})`);
      if (toolScoped) errors.push('impact: cannot combine with a tool-scoped checks.tests command ({base}) — that tool selects its own tests');
      if (typeof blk.suite !== 'string' || blk.suite === '') errors.push('impact.suite: must be a declared suite name');
      else if (!declared.has(blk.suite)) errors.push(`impact.suite: unknown suite "${blk.suite}" (declared: ${suites.join(', ') || 'none'})`);
      if (typeof blk.command !== 'string' || !blk.command.includes('{files}')) errors.push('impact.command: must be a string containing {files}');
      if (!Array.isArray(blk.tests) || blk.tests.length === 0 || blk.tests.some((g) => typeof g !== 'string' || g === '')) errors.push('impact.tests: must be a non-empty array of non-empty test-file glob strings');
      if (blk.maxAgeCommits !== undefined && (!Number.isInteger(blk.maxAgeCommits) || blk.maxAgeCommits < 1)) errors.push('impact.maxAgeCommits: must be a positive integer');
      if (blk.map !== undefined && !isSafeMapPath(blk.map)) errors.push(`impact.map: must be a repo-relative path with no .. segment, or start with ${GIT_COMMON_DIR_TOKEN}/ followed by such a path`);
      if (blk.fetch !== undefined && (typeof blk.fetch !== 'string' || blk.fetch.trim() === '')) errors.push('impact.fetch: must be a non-empty command string when present');
      if (errors.length === before) {
        impact = {
          suite: blk.suite, command: blk.command, tests: blk.tests,
          maxAgeCommits: blk.maxAgeCommits === undefined ? DEFAULT_MAX_AGE_COMMITS : blk.maxAgeCommits,
          map: blk.map === undefined ? null : blk.map,
          fetch: blk.fetch === undefined ? null : blk.fetch,
        };
      }
    }
  }

  // ci (#4347, #6656): a declared check (a suite, or types/lint) whose run is
  // taken from the PR's CI job on HEAD instead of a local run —
  // {check: {workflow, job, waitSeconds?, pollSeconds?}}.
  // A reader that predates the key ignores it (no unknown-top-level-key check
  // above), so the committed declaration stays readable by older builds.
  let ci = null;
  if (raw.ci !== undefined) {
    if (!isPlainObject(raw.ci)) {
      errors.push('ci: must be an object of check name to {workflow, job, waitSeconds?, pollSeconds?}');
    } else {
      const before = errors.length;
      const parsedCi = {};
      for (const [name, src] of Object.entries(raw.ci)) {
        const where = `ci.${name}`;
        const staticDeclared = ['types', 'lint'].filter((k) => isPlainObject(checks) && typeof checks[k] === 'string');
        if (!declared.has(name) && !staticDeclared.includes(name)) {
          const known = [...suites, ...staticDeclared];
          errors.push(`${where}: unknown check (declared: ${known.join(', ') || 'none'})`);
        } else if (toolScoped && declared.has(name)) errors.push(`${where}: cannot take a CI source for a tool-scoped checks.tests command ({base}) — CI runs the whole suite, that tool selects its own tests`);
        if (!isPlainObject(src)) { errors.push(`${where}: must be an object of {${CI_KEYS.join(', ')}}`); continue; }
        const unknown = Object.keys(src).filter((k) => !CI_KEYS.includes(k));
        if (unknown.length) errors.push(`${where}: unknown key(s) ${unknown.map((k) => JSON.stringify(k)).join(', ')} (allowed: ${CI_KEYS.join(', ')})`);
        for (const key of ['workflow', 'job']) {
          if (typeof src[key] !== 'string' || src[key].trim() === '') errors.push(`${where}.${key}: must be a non-empty string`);
        }
        for (const key of ['waitSeconds', 'pollSeconds']) {
          if (src[key] !== undefined && (!Number.isInteger(src[key]) || src[key] < 1)) errors.push(`${where}.${key}: must be a positive integer`);
        }
        parsedCi[name] = {
          workflow: src.workflow,
          job: src.job,
          waitSeconds: src.waitSeconds === undefined ? DEFAULT_CI_WAIT_SECONDS : src.waitSeconds,
          pollSeconds: src.pollSeconds === undefined ? DEFAULT_CI_POLL_SECONDS : src.pollSeconds,
        };
      }
      if (errors.length === before) ci = parsedCi;
    }
  }

  // localRuns (#5369): "on-request" keeps CI-declared suites off this machine
  // unless verify.js is given --local. Top-level so a reader that predates the
  // key ignores it (same expand-contract note as ci); valid only beside a ci
  // block. Always present on a parsed declaration: 'on-request' or null.
  let localRuns = null;
  if (raw.localRuns !== undefined) {
    if (raw.localRuns !== 'on-request') errors.push(`localRuns: must be "on-request" when present, got ${JSON.stringify(raw.localRuns)}`);
    else if (raw.ci === undefined) errors.push('localRuns: needs a ci block — "on-request" keeps CI-declared suites off this machine, and no suite declares a ci source');
    else localRuns = raw.localRuns;
  }

  // ciSkipped (#6607): "not-needed" reads a CI job the workflow skipped as the
  // suite's verdict. Top-level, not a key inside a ci source: CI_KEYS rejects
  // unknown keys there, and an installed older reader ignores a top-level key
  // (same expand-contract note as localRuns); valid only beside a ci block.
  // Always present on a parsed declaration: 'not-needed' or null.
  let ciSkipped = null;
  if (raw.ciSkipped !== undefined) {
    if (raw.ciSkipped !== 'not-needed') errors.push(`ciSkipped: must be "not-needed" when present, got ${JSON.stringify(raw.ciSkipped)}`);
    else if (raw.ci === undefined) errors.push('ciSkipped: needs a ci block — "not-needed" reads a CI job the workflow skipped as its verdict, and no suite declares a ci source');
    else ciSkipped = raw.ciSkipped;
  }

  // draftPr (#5173): "mark-ready" lets verify.js mark a draft PR ready (and
  // re-run a draft-time skip) to get a CI verdict. Top-level, not a key inside
  // a ci source: CI_KEYS rejects unknown keys there, and an installed older
  // reader ignores a top-level key (same expand-contract note as ciSkipped);
  // valid only beside a ci block. Always present on a parsed declaration:
  // 'mark-ready' or null.
  let draftPr = null;
  if (raw.draftPr !== undefined) {
    if (raw.draftPr !== 'mark-ready') errors.push(`draftPr: must be "mark-ready" when present, got ${JSON.stringify(raw.draftPr)}`);
    else if (raw.ci === undefined) errors.push('draftPr: needs a ci block — "mark-ready" marks a draft PR ready for a CI verdict, and no suite declares a ci source');
    else draftPr = raw.draftPr;
  }

  // subsetLaneSuites (#5368): declared suites whose own command is small enough
  // to run in the quick lane (#5761; the subset lane before it), trusted on the
  // declaration with no file limit. Top-level so a reader that predates the key
  // ignores it (no unknown-top-level-key check above, same note as ci and
  // localRuns). Always present on a parsed declaration: the list, or [].
  let subsetLaneSuites = [];
  if (raw.subsetLaneSuites !== undefined) {
    if (!Array.isArray(raw.subsetLaneSuites)) {
      errors.push('subsetLaneSuites: must be an array of declared suite names');
    } else {
      const seen = new Set();
      const dupes = new Set();
      const impactSuite = raw.impact && raw.impact.suite;
      for (const name of raw.subsetLaneSuites) {
        if (typeof name !== 'string') { errors.push(`subsetLaneSuites: entries must be strings, got ${typeof name}`); continue; }
        // Judge each name once; its repeats only produce the one duplicate error.
        if (seen.has(name)) {
          if (!dupes.has(name)) errors.push(`subsetLaneSuites: "${name}" is listed more than once`);
          dupes.add(name);
          continue;
        }
        seen.add(name);
        if (!declared.has(name)) errors.push(`subsetLaneSuites: unknown suite "${name}" (declared: ${suites.join(', ') || 'none'})`);
        else if (name === impactSuite) errors.push(`subsetLaneSuites: "${name}" is impact.suite — its full command is the whole-suite run the full lane exists for`);
      }
      subsetLaneSuites = raw.subsetLaneSuites.filter((n) => typeof n === 'string');
    }
  }

  // concurrency (#5119): how many machine-wide suite slots this project's runs
  // may hold at once. A reader that predates the key ignores it. Always present
  // on a parsed declaration; suiteSlots null means "not declared".
  // #5150 adds reruns (how many baseline adjudication reruns may run at once;
  // null = not declared) and timeoutPatterns (literal substrings that mark a
  // failure as a timeout; [] = none). The block stays strict: a reader built
  // before the release carrying #5150 rejects either key as unknown.
  const concurrency = { suiteSlots: null, reruns: null, timeoutPatterns: [] };
  if (raw.concurrency !== undefined) {
    if (!isPlainObject(raw.concurrency)) {
      errors.push('concurrency: must be an object');
    } else {
      const unknown = Object.keys(raw.concurrency).filter((k) => !CONCURRENCY_KEYS.includes(k));
      if (unknown.length) errors.push(`concurrency: unknown key(s) ${unknown.map((k) => JSON.stringify(k)).join(', ')} (allowed: ${CONCURRENCY_KEYS.join(', ')})`);
      const slots = raw.concurrency.suiteSlots;
      if (slots !== undefined) {
        if (!Number.isInteger(slots) || slots < 1) errors.push('concurrency.suiteSlots: must be a positive integer');
        else concurrency.suiteSlots = slots;
      }
      const reruns = raw.concurrency.reruns;
      if (reruns !== undefined) {
        if (!Number.isInteger(reruns) || reruns < 1) errors.push('concurrency.reruns: must be a positive integer');
        else concurrency.reruns = reruns;
      }
      const patterns = raw.concurrency.timeoutPatterns;
      if (patterns !== undefined) {
        if (!Array.isArray(patterns) || !patterns.every((p) => typeof p === 'string' && p !== '')) errors.push('concurrency.timeoutPatterns: must be an array of non-empty strings');
        else concurrency.timeoutPatterns = patterns.slice();
      }
    }
  }

  // testRuns (#6626): which commands run the project's test files and which
  // files those are — `false` declines the declaration, absent is null. Top-level
  // so a reader that predates the key ignores it (no unknown-top-level-key check
  // above, same note as ci). The block stays strict: a later key inside
  // `testRuns` breaks the release that first ships this validator, exactly as
  // for ci/concurrency; extend it with a new top-level key, or keep the new key
  // out of the committed declaration until no installed build older than the
  // extension reads it (the removal condition for that window). `run` is
  // compared as whitespace-split words (the duplicate check here, the matcher in the reader).
  let testRuns = null;
  if (raw.testRuns === false) {
    testRuns = false;
  } else if (raw.testRuns !== undefined) {
    const before = errors.length;
    const blk = raw.testRuns;
    const blank = (v) => typeof v !== 'string' || v.trim() === '';
    const commands = [];
    if (!isPlainObject(blk)) {
      errors.push('testRuns: must be false or an object of {commands, files, workerEnv?, ignore?}');
    } else {
      const unknown = Object.keys(blk).filter((k) => !TEST_RUNS_KEYS.includes(k));
      if (unknown.length) errors.push(`testRuns: unknown key(s) ${unknown.map((k) => JSON.stringify(k)).join(', ')} (allowed: ${TEST_RUNS_KEYS.join(', ')})`);
      if (!Array.isArray(blk.commands) || blk.commands.length === 0) {
        errors.push('testRuns.commands: required — a non-empty array of {run, via?, picksFiles?, from?, suite?}');
      } else {
        const seenRuns = new Map();
        blk.commands.forEach((cmd, i) => {
          const where = `testRuns.commands[${i}]`;
          if (!isPlainObject(cmd)) { errors.push(`${where}: must be an object`); return; }
          const unknownCmd = Object.keys(cmd).filter((k) => !TEST_RUNS_COMMAND_KEYS.includes(k));
          if (unknownCmd.length) errors.push(`${where}: unknown key(s) ${unknownCmd.map((k) => JSON.stringify(k)).join(', ')} (allowed: ${TEST_RUNS_COMMAND_KEYS.join(', ')})`);
          if (blank(cmd.run)) {
            errors.push(`${where}.run: must be a non-empty string`);
          } else {
            const normalizedRun = splitWords(cmd.run).join(' ');
            if (seenRuns.has(normalizedRun)) errors.push(`${where}.run: duplicates commands[${seenRuns.get(normalizedRun)}].run`);
            else seenRuns.set(normalizedRun, i);
          }
          if (cmd.via !== undefined && blank(cmd.via)) errors.push(`${where}.via: must be a non-empty string when present`);
          if (cmd.picksFiles !== undefined && typeof cmd.picksFiles !== 'boolean') errors.push(`${where}.picksFiles: must be a boolean when present`);
          if (cmd.from !== undefined && !isTrimmedRelativePath(cmd.from)) errors.push(`${where}.from: must be a relative folder with no .. segment`);
          if (cmd.suite !== undefined && !declared.has(cmd.suite)) errors.push(`${where}.suite: unknown suite ${JSON.stringify(cmd.suite)} (declared: ${suites.join(', ') || 'none'})`);
          commands.push({
            run: cmd.run,
            via: cmd.via === undefined ? null : cmd.via,
            picksFiles: cmd.picksFiles === undefined ? false : cmd.picksFiles,
            from: cmd.from === undefined ? null : cmd.from,
            suite: cmd.suite === undefined ? null : cmd.suite,
          });
        });
      }
      if (!Array.isArray(blk.files) || blk.files.length === 0) {
        errors.push('testRuns.files: required — a non-empty array of test-file globs relative to the checkout root');
      } else {
        if (blk.files.some(blank)) errors.push('testRuns.files: entries must be non-empty strings');
        for (const g of blk.files) {
          if (!blank(g) && !isTrimmedRelativePath(g)) errors.push(`testRuns.files: entries must be relative globs with no .. segment, got ${JSON.stringify(g)}`);
        }
      }
      if (blk.workerEnv !== undefined) {
        if (!Array.isArray(blk.workerEnv)) {
          errors.push('testRuns.workerEnv: must be an array of environment variable names');
        } else {
          for (const name of blk.workerEnv) {
            if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) errors.push(`testRuns.workerEnv: ${JSON.stringify(name)} is not an environment variable name`);
          }
        }
      }
      if (blk.ignore !== undefined && (!Array.isArray(blk.ignore) || blk.ignore.some(blank))) {
        errors.push('testRuns.ignore: must be an array of non-empty leading-word strings');
      }
      if (errors.length === before) {
        testRuns = {
          commands,
          files: blk.files.slice(),
          workerEnv: blk.workerEnv === undefined ? [] : blk.workerEnv.slice(),
          ignore: blk.ignore === undefined ? [] : blk.ignore.slice(),
        };
      }
    }
  }

  // rules
  const rules = [];
  if (!Array.isArray(raw.rules)) {
    errors.push('rules: required — an array of {match, suites, static}');
  } else {
    raw.rules.forEach((rule, i) => {
      const where = `rules[${i}]`;
      if (!isPlainObject(rule)) { errors.push(`${where}: must be an object`); return; }
      if (typeof rule.match !== 'string' || rule.match === '') errors.push(`${where}.match: must be a non-empty glob string`);
      if (rule.impact === true) {
        // An impact rule (#4024): its suite is impact.suite. It may carry `"suites": "*"` as the
        // expand-contract legacy fallback: a reader built before `impact` existed rejects a rule with
        // no `suites`, but reads this one as "every suite" (full) and ignores `impact`. Current readers
        // never read it. Removal condition: drop it from the committed declaration once no installed
        // plugin build older than the release that shipped `impact` can read it.
        if (rule.suites !== undefined && rule.suites !== '*') errors.push(`${where}.suites: an impact rule may carry only "suites": "*" (the legacy fallback); it runs impact.suite`);
        if (!impact) errors.push(`${where}.impact: needs a valid top-level impact block`);
        if (typeof rule.static !== 'boolean') errors.push(`${where}.static: must be a boolean`);
        rules.push({ match: rule.match, suites: null, impact: true, static: rule.static });
        return;
      }
      if (rule.impact !== undefined) errors.push(`${where}.impact: must be true when present`);
      let ruleSuites;
      if (rule.suites === '*') {
        ruleSuites = '*';
      } else if (Array.isArray(rule.suites)) {
        ruleSuites = rule.suites;
        for (const s of rule.suites) {
          if (typeof s !== 'string') {
            // A non-string entry names its type, not a stringified rendering
            // of the value in an "unknown suite" message (review finding,
            // refs #1922).
            errors.push(`${where}.suites: entries must be strings, got ${typeof s}`);
          } else if (!declared.has(s)) {
            errors.push(`${where}.suites: unknown suite "${s}" (declared: ${suites.join(', ') || 'none'})`);
          }
        }
      } else {
        errors.push(`${where}.suites: must be "*" or an array of declared suite names`);
      }
      if (typeof rule.static !== 'boolean') errors.push(`${where}.static: must be a boolean`);
      rules.push({ match: rule.match, suites: ruleSuites, static: rule.static });
    });
  }

  // flaky
  let flaky = { files: [], maxRetries: DEFAULT_MAX_RETRIES };
  if (raw.flaky !== undefined) {
    if (!isPlainObject(raw.flaky)) {
      errors.push('flaky: must be an object');
    } else {
      const files = raw.flaky.files;
      if (files !== undefined && (!Array.isArray(files) || files.some((f) => typeof f !== 'string'))) errors.push('flaky.files: must be an array of path or glob strings');
      let maxRetries = DEFAULT_MAX_RETRIES;
      if (raw.flaky.maxRetries !== undefined) {
        const n = raw.flaky.maxRetries;
        if (!Number.isInteger(n) || n < 0 || n > MAX_RETRIES_CEILING) errors.push(`flaky.maxRetries: must be an integer from 0 to ${MAX_RETRIES_CEILING}`);
        else maxRetries = n;
      }
      flaky = { files: Array.isArray(files) ? files.filter((f) => typeof f === 'string') : [], maxRetries };
    }
  }

  // preExisting (#3129): known-failing test files/patterns, analogous to
  // flaky.files but with no retry template and no maxRetries — the runner
  // never re-runs these; it only checks whether a failing run's entire
  // failing-file set is covered by this allowlist (verify.js main()). A
  // declared-but-empty list (the default) never waives anything.
  let preExisting = [];
  if (raw.preExisting !== undefined) {
    if (!Array.isArray(raw.preExisting) || raw.preExisting.some((f) => typeof f !== 'string')) {
      errors.push('preExisting: must be an array of path or glob strings');
    } else {
      preExisting = raw.preExisting;
    }
  }

  // generated (#2987): path globs the declared checks themselves regenerate
  // (a build rewriting a tracked type-declaration file, say) — verify.js's
  // pass-stamp dirty gate ignores a dirty path that matches one of these,
  // never the general report's own `dirty` (other readers rely on that one
  // meaning "the tree has any uncommitted change"). Same shape as
  // `preExisting` just above: an array of path/glob strings, default [].
  // A glob that covers the declaration file itself is refused: an
  // uncommitted edit adding a catch-all (`**`) would otherwise exempt both
  // every dirty source path and the edit that declared it, letting the same
  // run stamp clean. Checked against the default location and, when the
  // caller passed one, the path actually read.
  let generated = [];
  if (raw.generated !== undefined) {
    if (!Array.isArray(raw.generated) || raw.generated.some((f) => typeof f !== 'string')) {
      errors.push('generated: must be an array of path glob strings');
    } else {
      const selfPaths = [...new Set([DECLARATION_PATH, selfPath].filter(Boolean))];
      const selfCovering = raw.generated.filter((g) => selfPaths.some((p) => globToRegExp(g).test(p)));
      if (selfCovering.length) {
        const covered = selfPaths.filter((p) => selfCovering.some((g) => globToRegExp(g).test(p)));
        errors.push(`generated: ${selfCovering.map((g) => JSON.stringify(g)).join(', ')} would also cover ${covered.join(', ')} itself — name only the files the checks regenerate`);
      } else {
        generated = raw.generated;
      }
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    decl: {
      checks: { types: typeof checks.types === 'string' ? checks.types : null, lint: typeof checks.lint === 'string' ? checks.lint : null, tests },
      suites, toolScoped, retry, rules, flaky, preExisting, generated, impact, ci, localRuns, ciSkipped, draftPr, subsetLaneSuites, concurrency, testRuns,
    },
  };
}

// #2987: the dirty paths a declared `generated` glob list exempts — every one
// of them (sorted, deduplicated) when ALL match a glob, else null: any other
// dirty path still disqualifies. A failed status read (null) or an empty list
// exempts nothing.
function generatedExemption(dirtyPaths, generated) {
  if (!dirtyPaths || dirtyPaths.length === 0) return null;
  const patterns = generated.map((g) => globToRegExp(g));
  const allGenerated = dirtyPaths.every((f) => patterns.some((re) => re.test(f)));
  return allGenerated ? [...new Set(dirtyPaths)].sort() : null;
}

// #3017: a relative --scope path resolves against the checkout root (`toplevel`), never the bare cwd; outside a git
// work tree (`toplevel` null) it resolves against `fallbackDir`, as every other git call the caller makes fails the same way.
function resolveScopePath(scope, toplevel, fallbackDir) {
  if (path.isAbsolute(scope)) return scope;
  return path.join(toplevel ?? fallbackDir, scope);
}

// #2987: the repo-relative form of a resolved --scope path, so readDeclaration can refuse a `generated` glob covering
// the declaration actually read. null when it can't be proven inside `toplevel` (a file outside never shows in its dirty set).
function scopeSelfPath(resolvedPath, toplevel) {
  if (toplevel === null) return null;
  const leaf = resolveWithin(resolvedPath, toplevel);
  if (leaf === null) return null;
  const rootReal = canonicalRealpath(toplevel);
  if (rootReal === null) return null;
  return path.relative(rootReal, leaf).split(path.sep).join('/') || null;
}

module.exports = {
  readDeclaration, generatedExemption, resolveScopePath, scopeSelfPath, DECLARATION_PATH, DEFAULT_MAX_RETRIES, MAX_RETRIES_CEILING, DEFAULT_MAX_AGE_COMMITS, GIT_COMMON_DIR_TOKEN,
  DEFAULT_CI_WAIT_SECONDS, DEFAULT_CI_POLL_SECONDS, CONCURRENCY_KEYS,
  TEST_RUNS_KEYS, TEST_RUNS_COMMAND_KEYS, splitWords,
};
