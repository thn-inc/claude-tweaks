#!/usr/bin/env node
// bin/design-session.js
//
// The mechanical half of /claude-tweaks:design: where a session's folder is,
// which step it resumes at, whether its evidence and a notes round are
// complete, and the exact text each reader is handed. A thin shell over
// bin/lib/design-session/{folder,status,evidence,notes,brief,parts}.js; no judgement
// lives here. Zero runtime npm deps. The entry contract is
// .claude/skills/gh-api-module-pattern/cli-wrapper-contract.md.
//
// Usage:
//   design-session.js folder --topic <text> --root <repo> [--create]
//       Prints the absolute session folder (docs/superpowers/specs/{date}-{slug}
//       under --root; an existing folder for the slug is reused). --create makes it.
//   design-session.js status --folder <dir> [--repository <owner/name>]
//       Prints { steps, resumeAt, round, action, openSerious[, unresolvedLeftFor] } as JSON. A part marked
//       `left for` this checkout's repository leaves step 10 not done; that
//       repository is --repository, else the origin read as check-approval reads it,
//       and only when a part is marked `left for …`. When neither resolves, every
//       `left for …` mark counts as marked, and a complete session also prints
//       unresolvedLeftFor, the repositories those marks name.
//   design-session.js check-evidence --folder <dir>
//       Prints { done, unsourced, unclosedFence } as JSON.
//   design-session.js check-notes --folder <dir> --round <N>
//       Prints { ok, pending, serious, missingPerspectives, malformed } as JSON.
//   design-session.js brief --folder <dir> --reader <name> [--round <N>]
//       Prints the reader's prompt text. --round is required for a perspective
//       reader (user, smallest, ownership, token-cost, introduction) and ignored
//       for pre-mortem and builder.
//   design-session.js parts --folder <dir>
//       Prints { present, parts, errors, estimate, blockers: { present, rows, errors },
//       chain, waves, waitsForInAll, loosenable, sideBySide, lines: { chain, waves } }
//       for design.md's ## Parts table and its blockers table; exit 0 only when the
//       table is present and errors is empty.
//   design-session.js digest --folder <dir>
//       Prints { ok: true, digest } (the approval digest), or { ok: false,
//       reason: 'missing-sections' } when Frame, Approaches or Parts is absent.
//   design-session.js check-approval --folder <dir> [--repository <owner/name>]
//       Prints checkApproval's verdict plus designSlug, thisRepository (the origin
//       remote of the checkout holding --folder) and, when approved, the filing plan
//       (each part to file carries its blockers-table rows as `rows`).
//       --repository names thisRepository directly and skips the origin read (a cloud
//       sandbox's proxy origin does not parse).
//   design-session.js mark-filed --folder <dir> --marks <file>
//       Writes the Issue marks in the JSON object at --marks ({ "Part": "owner/name#N"
//       | "left for owner/name" }) into design.md in place; prints
//       { marked, unknown, conflicts }, writing nothing when any is non-empty.
//   design-session.js check-blockers --folder <dir> --units <file>
//       Compares design.md's blockers-table rows with the drafted units in --units (a JSON
//       array of { name, risk: low|medium|high, body, keyFiles: [{ path, change: new|modify }] });
//       prints { ok: true, checked, flagged, flags, noKeyFiles, unmatched, uncarried }. Read-only.
//       The blockers table is read first: no table is exit 1 whatever --units holds.
//   design-session.js brief --folder <dir> --reader part-check --units <file>
//       The part-check reader's prompt: the design, the storyboard and each drafted unit in --units
//       (a JSON array of { name, body, filed? }; a filed unit is read-only context).
//   design-session.js check-parts --folder <dir> --units <file> --reply <file>
//       Validates the part-check reader's reply in --reply against the units and the storyboard;
//       prints { ok: true, checked, findings, whereUnchecked } (whereUnchecked: the storyboard is not markdown).
//   design-session.js --help
//
// Exit codes: 0/1/2, shaped like the Payload-1/Invocation-2 family but not a
// member — there, 1 is a bad payload; here a failed check or refused brief is
// a verdict the calling prose branches on, so it is data:
//   0  success; for the check-* verbs, the check passed
//   1  a check failed or a brief was refused — stdout carries the JSON naming why
//      (brief: { ok: false, reason, detail }, reason one of round-cap,
//      pending-outcomes, no-frame, no-storyboard, stale-storyboard, symlink,
//      unknown-reader, no-parts; check-parts: reason malformed-reply, reader-not-done (the reply's STATUS is NEEDS_CONTEXT or BLOCKED, whatever the body holds; checked before malformed-reply; carries status), no-frame, no-parts, no-storyboard, symlink; check-approval: reason one of no-parts, invalid-parts,
//      not-approved, digest-mismatch, no-repository; check-blockers: reason no-blockers-table)
//   2  malformed invocation, or a folder or file the caller named that cannot be
//      read (stderr says which). A missing evidence.md or notes-round-N.md is 2,
//      not 1: the calling step has just written it, so absence means a wrong
//      --folder or --round, which no caller handles differently from a bad call.

'use strict';

const fs = require('fs');
const path = require('path');
const { lstatType } = require('./lib/path-guard');
const { slugFor, findFolder } = require('./lib/design-session/folder');
const { readStatus } = require('./lib/design-session/status');
const { checkEvidence } = require('./lib/design-session/evidence');
const { PERSPECTIVES, checkNotes } = require('./lib/design-session/notes');
const { composeBrief, namedStoryboard, readLeaf, symlinkRefusal } = require('./lib/design-session/brief');
const { sectionField } = require('./lib/design-session/design-md');
const {
  composePartCheckBrief, parsePartCheckReply, storyboardHeadings, designSections,
} = require('./lib/design-session/part-check');
const {
  parseParts, partsDigest, checkApproval, estimate, markFiled, markRepository, REPO_RE, planFiling, designSlug,
  waitsForInAll, waves, longestChain, loosenable, sideBySide, orderLines,
} = require('./lib/design-session/parts');
const { checkBlockers } = require('./lib/design-session/blocker-check');
const { remoteUrl, gateOriginRepo } = require('./lib/repo-resolve');

const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_INVOCATION = 2;

const SPECS_DIR = path.join('docs', 'superpowers', 'specs');
const BRIEFS_FILE = path.join(__dirname, '..', 'skills', 'design', 'reader-briefs.md');

const USAGE = [
  'Usage:',
  '  design-session.js folder --topic <text> --root <repo> [--create]',
  '  design-session.js status --folder <dir> [--repository <owner/name>]',
  '  design-session.js check-evidence --folder <dir>',
  '  design-session.js check-notes --folder <dir> --round <N>',
  '  design-session.js brief --folder <dir> --reader <name> [--round <N>]',
  '  design-session.js parts --folder <dir>',
  '  design-session.js digest --folder <dir>',
  '  design-session.js check-approval --folder <dir> [--repository <owner/name>]',
  '  design-session.js mark-filed --folder <dir> --marks <file>',
  '  design-session.js check-blockers --folder <dir> --units <file>',
  '  design-session.js brief --folder <dir> --reader part-check --units <file>',
  '  design-session.js check-parts --folder <dir> --units <file> --reply <file>',
  '  design-session.js --help',
  '',
  'Flags:',
  '  --topic <text>    the session topic, or an issue ref (#N)',
  '  --root <repo>     the repository root holding docs/superpowers/specs',
  '  --create          create the folder (folder only)',
  '  --folder <dir>    the session folder, relative to the current directory or absolute',
  '  --round <N>       the notes round, 1 to 4',
  '  --reader <name>   user | smallest | ownership | token-cost | introduction | pre-mortem | builder | part-check',
  '  --repository <r>  this checkout owner/name, instead of reading origin (check-approval and status)',
  '  --marks <file>    JSON object of Part name -> "owner/name#N" | "left for owner/name" (mark-filed only)',
  '  --units <file>    JSON array of drafted units { name, risk, body, keyFiles } (check-blockers), or { name, body, filed? } (check-parts and the part-check brief)',
  '  --reply <file>    the part-check reader\'s reply text (check-parts only)',
  '',
  'Exit: 0 ok / check passed, 1 check failed or brief refused (JSON on stdout), 2 malformed invocation.',
  '',
].join('\n');

const VALUE_FLAGS = new Set(['--topic', '--root', '--folder', '--round', '--reader', '--marks', '--repository', '--units', '--reply']);
const BOOL_FLAGS = new Set(['--create']);
const VERBS = new Set(['folder', 'status', 'check-evidence', 'check-notes', 'brief', 'parts', 'digest', 'check-approval', 'mark-filed', 'check-blockers', 'check-parts']);

class UsageError extends Error {}

function parseArgs(argv) {
  const out = { verb: null, flags: {}, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { out.help = true; continue; }
    if (VALUE_FLAGS.has(a)) {
      const v = argv[++i];
      if (typeof v !== 'string' || !v.trim() || v.startsWith('--')) throw new UsageError(`${a} needs a value`);
      if (Object.hasOwn(out.flags, a)) throw new UsageError(`${a} given twice`);
      out.flags[a] = v;
    } else if (BOOL_FLAGS.has(a)) {
      out.flags[a] = true;
    } else if (a.startsWith('-')) {
      throw new UsageError(`unknown flag ${a}`);
    } else if (out.verb === null && VERBS.has(a)) {
      out.verb = a;
    } else {
      throw new UsageError(`unexpected argument '${a}'`);
    }
  }
  return out;
}

function today(now) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// A relative path resolves against deps.cwd(); an absolute one never reads it.
// path.resolve, not resolveAgainst: the folder is printed and embedded in a
// brief, so one absolute normalized value is needed.
function resolveIn(deps, p) {
  return path.isAbsolute(p) ? path.normalize(p) : path.resolve(deps.cwd(), p);
}

function need(flags, names) {
  for (const n of names) {
    if (flags[n] === undefined) throw new UsageError(`${n} is required`);
  }
}

function parseRound(flags) {
  if (!/^[1-9]\d*$/.test(flags['--round'])) throw new UsageError('--round must be a positive integer');
  return Number(flags['--round']);
}

function existingFolder(deps, flags) {
  const folder = resolveIn(deps, flags['--folder']);
  const t = lstatType(folder, { fsImpl: deps.fs });
  if (t.type !== 'directory') throw new UsageError(`--folder is not a directory: ${folder}`);
  return folder;
}

function readFileOrUsage(deps, file, what) {
  try {
    return deps.fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) throw new UsageError(`${what} not found: ${file}`);
    throw err;
  }
}

function json(deps, value) {
  deps.stdout(`${JSON.stringify(value)}\n`);
}

// `owner/name` of the origin remote of the checkout holding `folder`, judged by
// the one origin gate (an unknown host is refused, never sent to gh); null when
// there is no origin, it does not parse, or the gate refuses it (any throw from
// the seam reads as no origin). -> { repository, refusal }.
function thisRepositoryOf(deps, folder) {
  let remote = null;
  try {
    remote = deps.remoteUrl(folder);
  } catch {
    remote = null;
  }
  const gated = gateOriginRepo(remote, deps.gateDeps);
  return { repository: gated.spec ? `${gated.spec.owner}/${gated.spec.repo}` : null, refusal: gated.refusal };
}

// The marks file's JSON object; a missing, unreadable or non-object file is a usage error.
function readMarks(deps, flags) {
  const file = resolveIn(deps, flags['--marks']);
  const text = readFileOrUsage(deps, file, '--marks file');
  let marks;
  try {
    marks = JSON.parse(text);
  } catch (err) {
    throw new UsageError(`--marks is not valid JSON: ${file} (${err.message})`);
  }
  if (marks === null || typeof marks !== 'object' || Array.isArray(marks)) {
    throw new UsageError(`--marks must hold a JSON object of part name to mark: ${file}`);
  }
  return marks;
}

const RISKS = ['low', 'medium', 'high'];
const CHANGES = ['new', 'modify'];

// The drafted-units file: a JSON array, each entry checked field by field; anything else is a usage error.
function readUnits(deps, flags) {
  const file = resolveIn(deps, flags['--units']);
  const text = readFileOrUsage(deps, file, '--units file');
  let units;
  try {
    units = JSON.parse(text);
  } catch (err) {
    throw new UsageError(`--units is not valid JSON: ${file} (${err.message})`);
  }
  if (!Array.isArray(units)) throw new UsageError(`--units must hold a JSON array of units: ${file}`);
  units.forEach((u, i) => {
    const bad = (msg) => new UsageError(`--units entry ${i}: ${msg}`);
    if (u === null || typeof u !== 'object' || Array.isArray(u)) throw bad('must be an object');
    if (typeof u.name !== 'string' || !u.name.trim()) throw bad('name must be a non-empty string');
    if (typeof u.body !== 'string') throw bad('body must be a string');
    if (!RISKS.includes(u.risk)) throw bad('risk must be low, medium or high');
    if (!Array.isArray(u.keyFiles)) throw bad('keyFiles must be an array');
    u.keyFiles.forEach((k, j) => {
      if (k === null || typeof k !== 'object' || typeof k.path !== 'string') throw bad(`keyFiles[${j}].path must be a string`);
      if (!CHANGES.includes(k.change)) throw bad(`keyFiles[${j}].change must be new or modify`);
    });
  });
  return units;
}

// The part-check units file: { name, body, filed? } per entry; other keys are ignored.
function readPartCheckUnits(deps, flags) {
  const file = resolveIn(deps, flags['--units']);
  const text = readFileOrUsage(deps, file, '--units file');
  let units;
  try {
    units = JSON.parse(text);
  } catch (err) {
    throw new UsageError(`--units is not valid JSON: ${file} (${err.message})`);
  }
  if (!Array.isArray(units)) throw new UsageError(`--units must hold a JSON array of units: ${file}`);
  units.forEach((u, i) => {
    const bad = (msg) => new UsageError(`--units entry ${i}: ${msg}`);
    if (u === null || typeof u !== 'object' || Array.isArray(u)) throw bad('must be an object');
    if (typeof u.name !== 'string' || !u.name.trim()) throw bad('name must be a non-empty string');
    if (typeof u.body !== 'string') throw bad('body must be a string');
    if (u.filed !== undefined && (typeof u.filed !== 'string' || !u.filed.trim())) throw bad('filed must be a non-empty string');
  });
  return units;
}

const isFiled = (u) => typeof u.filed === 'string';

function runCheckParts(folder, flags, deps) {
  need(flags, ['--units', '--reply']);
  const units = readPartCheckUnits(deps, flags);
  const reply = readFileOrUsage(deps, resolveIn(deps, flags['--reply']), '--reply file');
  const designFile = readLeaf(path.join(folder, 'design.md'), deps.fs);
  if (designFile.state === 'symlink') {
    json(deps, symlinkRefusal('design.md'));
    return EXIT_REFUSED;
  }
  if (designFile.state !== 'ok') {
    json(deps, { ok: false, reason: 'no-frame', detail: 'design.md is missing or not a regular file' });
    return EXIT_REFUSED;
  }
  // the same refusal the brief gives: a reply over no unfiled part checked nothing, so it never passes
  if (!units.some((u) => !isFiled(u))) {
    json(deps, { ok: false, reason: 'no-parts', detail: 'every unit is already filed; there is no part to check' });
    return EXIT_REFUSED;
  }
  const board = namedStoryboard(folder, designFile.text, deps.fs);
  if (!board.ok) {
    json(deps, board);
    return EXIT_REFUSED;
  }
  const markdown = /\.md$/i.test(sectionField(designFile.text, 'Storyboard', 'File'));
  const parsed = parsePartCheckReply(reply, {
    parts: units.map((u) => u.name),
    filedParts: units.filter(isFiled).map((u) => u.name),
    storyboard: { headings: markdown ? storyboardHeadings(board.text) : null },
    designSections: designSections(designFile.text),
  });
  // a parsed NEEDS_CONTEXT or BLOCKED status wins over whatever the body holds
  if (parsed.status === 'NEEDS_CONTEXT' || parsed.status === 'BLOCKED') {
    json(deps, { ok: false, reason: 'reader-not-done', status: parsed.status });
    return EXIT_REFUSED;
  }
  if (!parsed.ok) {
    json(deps, { ok: false, reason: 'malformed-reply', malformed: parsed.malformed, status: parsed.status });
    return EXIT_REFUSED;
  }
  json(deps, { ok: true, checked: units.filter((u) => !isFiled(u)).length, findings: parsed.findings, whereUnchecked: !markdown });
  return EXIT_OK;
}

function runPartsVerb(verb, folder, flags, deps) {
  if (verb === 'check-blockers') need(flags, ['--units']);
  if (verb === 'mark-filed') need(flags, ['--marks']);
  else if (flags['--marks'] !== undefined) throw new UsageError('--marks applies only to the mark-filed verb');
  const designFile = path.join(folder, 'design.md');
  if (lstatType(designFile, { fsImpl: deps.fs }).type === 'symlink') throw new UsageError(`design.md is a symlink, refusing to use it: ${designFile}`);
  const designText = readFileOrUsage(deps, designFile, 'design.md');

  if (verb === 'check-blockers') {
    const { blockers } = parseParts(designText);
    if (!blockers.present) {
      json(deps, { ok: false, reason: 'no-blockers-table' });
      return EXIT_REFUSED;
    }
    const units = readUnits(deps, flags);
    json(deps, { ok: true, ...checkBlockers({ rows: blockers.rows, units }) });
    return EXIT_OK;
  }

  if (verb === 'parts') {
    const { present, parts, errors, blockers } = parseParts(designText);
    const chain = longestChain(parts);
    const waveList = waves(parts);
    json(deps, {
      present, parts, errors, estimate: estimate(parts), blockers, chain, waves: waveList,
      waitsForInAll: waitsForInAll(parts), loosenable: loosenable(parts, blockers.rows),
      sideBySide: sideBySide(blockers.rows), lines: orderLines(chain, waveList),
    });
    return present && errors.length === 0 ? EXIT_OK : EXIT_REFUSED;
  }

  if (verb === 'digest') {
    const digest = partsDigest(designText);
    if (digest === null) {
      json(deps, { ok: false, reason: 'missing-sections' });
      return EXIT_REFUSED;
    }
    json(deps, { ok: true, digest });
    return EXIT_OK;
  }

  if (verb === 'check-approval') {
    const verdict = checkApproval(designText);
    const { repository: thisRepository, refusal } = flags['--repository'] === undefined
      ? thisRepositoryOf(deps, folder)
      : { repository: flags['--repository'], refusal: null };
    const out = { ...verdict, designSlug: designSlug(path.basename(folder)), thisRepository };
    if (refusal) out.repositoryRefusal = refusal;
    if (verdict.approved && thisRepository === null) {
      out.approved = false;
      out.reason = 'no-repository';
    } else if (verdict.approved) {
      out.filing = planFiling(verdict.parts, thisRepository, verdict.blockers.rows);
    }
    json(deps, out);
    return out.approved ? EXIT_OK : EXIT_REFUSED;
  }

  // mark-filed
  const marks = readMarks(deps, flags);
  const invalid = Object.keys(marks).filter((name) => typeof marks[name] !== 'string' || markRepository(marks[name]) === null);
  if (invalid.length) {
    json(deps, { ok: false, reason: 'invalid-marks', invalid });
    return EXIT_REFUSED;
  }
  const r = markFiled(designText, marks);
  if (r.unknown.length || r.conflicts.length) {
    json(deps, { marked: [], unknown: r.unknown, conflicts: r.conflicts });
    return EXIT_REFUSED;
  }
  if (r.marked.length) deps.fs.writeFileSync(designFile, r.text);
  json(deps, { marked: r.marked, unknown: [], conflicts: [] });
  return EXIT_OK;
}

function runVerb(verb, flags, deps) {
  if (flags['--repository'] !== undefined) {
    if (verb !== 'check-approval' && verb !== 'status') throw new UsageError('--repository applies only to the check-approval and status verbs');
    if (!REPO_RE.test(flags['--repository'])) throw new UsageError('--repository must be owner/name');
  }
  const partCheckBrief = verb === 'brief' && flags['--reader'] === 'part-check';
  if (flags['--units'] !== undefined && verb !== 'check-blockers' && verb !== 'check-parts' && !partCheckBrief) {
    throw new UsageError('--units applies only to the check-blockers verb, the check-parts verb and the part-check brief');
  }
  if (flags['--reply'] !== undefined && verb !== 'check-parts') throw new UsageError('--reply applies only to the check-parts verb');
  if (flags['--create'] && verb !== 'folder') throw new UsageError('--create applies only to the folder verb');
  if (verb === 'folder') {
    need(flags, ['--topic', '--root']);
    let slug;
    try {
      slug = slugFor(flags['--topic']);
    } catch (err) {
      throw new UsageError(`--topic has nothing to name a folder after (${err.message})`);
    }
    const specsDir = path.join(resolveIn(deps, flags['--root']), SPECS_DIR);
    const { folder } = findFolder({ specsDir, slug, today: today(deps.now()) }, deps.fs);
    if (flags['--create']) deps.fs.mkdirSync(folder, { recursive: true });
    deps.stdout(`${folder}\n`);
    return EXIT_OK;
  }

  need(flags, ['--folder']);
  const folder = existingFolder(deps, flags);

  if (verb === 'status') {
    const given = flags['--repository'];
    const repository = () => (given === undefined ? thisRepositoryOf(deps, folder).repository : given);
    json(deps, readStatus(folder, deps.fs, { repository }));
    return EXIT_OK;
  }

  if (verb === 'check-evidence') {
    const r = checkEvidence(readFileOrUsage(deps, path.join(folder, 'evidence.md'), 'evidence.md'));
    json(deps, r);
    return r.done && r.unsourced.length === 0 && !r.unclosedFence ? EXIT_OK : EXIT_REFUSED;
  }

  if (verb === 'check-notes') {
    need(flags, ['--round']);
    const round = parseRound(flags);
    const file = `notes-round-${round}.md`;
    const r = checkNotes(readFileOrUsage(deps, path.join(folder, file), file), round);
    json(deps, r);
    return r.ok ? EXIT_OK : EXIT_REFUSED;
  }

  if (verb === 'check-parts') return runCheckParts(folder, flags, deps);

  if (verb === 'parts' || verb === 'digest' || verb === 'check-approval' || verb === 'mark-filed' || verb === 'check-blockers') {
    return runPartsVerb(verb, folder, flags, deps);
  }

  // brief
  need(flags, ['--reader']);
  const reader = flags['--reader'];
  if (reader === 'part-check') {
    need(flags, ['--units']);
    const units = readPartCheckUnits(deps, flags);
    const briefsText = readFileOrUsage(deps, deps.briefsFile, 'reader-briefs.md');
    const r = composePartCheckBrief({ folder, units, briefsText }, deps.fs);
    if (r.ok) {
      deps.stdout(`${r.text}\n`);
      return EXIT_OK;
    }
    json(deps, r);
    return EXIT_REFUSED;
  }
  const round = flags['--round'] === undefined ? undefined : parseRound(flags);
  if (round === undefined && PERSPECTIVES.includes(reader)) {
    throw new UsageError('--round is required for a perspective reader');
  }
  const briefsText = readFileOrUsage(deps, deps.briefsFile, 'reader-briefs.md');
  const r = composeBrief({ folder, reader, round, briefsText }, deps.fs);
  if (r.ok) {
    deps.stdout(`${r.text}\n`);
    return EXIT_OK;
  }
  json(deps, r);
  return EXIT_REFUSED;
}

function run(argv, deps) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    deps.stderr(`design-session.js: ${err.message}\n${USAGE}`);
    return EXIT_INVOCATION;
  }
  if (args.help) {
    deps.stdout(USAGE);
    return EXIT_OK;
  }
  if (args.verb === null) {
    deps.stderr(`design-session.js: a verb is required\n${USAGE}`);
    return EXIT_INVOCATION;
  }
  try {
    return runVerb(args.verb, args.flags, deps);
  } catch (err) {
    deps.stderr(`design-session.js: ${err instanceof UsageError ? '' : `${args.verb} failed — `}${err && err.message}\n`);
    return EXIT_INVOCATION;
  }
}

const realDeps = {
  stdout: (text) => { process.stdout.write(text); },
  stderr: (text) => { process.stderr.write(text); },
  cwd: () => process.cwd(),
  now: () => new Date(),
  fs,
  briefsFile: BRIEFS_FILE,
  remoteUrl: (dir) => remoteUrl({ cwd: dir }),
};

module.exports = { run, realDeps, parseArgs, USAGE, EXIT_OK, EXIT_REFUSED, EXIT_INVOCATION };

if (require.main === module) process.exitCode = run(process.argv.slice(2), realDeps);
