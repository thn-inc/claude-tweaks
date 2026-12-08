'use strict';
// Room sampler and report for #6853 (lane probes): is a core idle for a whole run of L seconds?
//   node tools/lane-probes/room-samples.js --sample --out <file> [--hours <n>]   (n >= 20, default 24)
//   node tools/lane-probes/room-samples.js --report <file> [--exclude <file>]
// --sample appends one {t, idleCores} JSON line per second (idleCores = idle ms across cores in the
// second / 1000, 3 decimals). --report prints hours sampled, the share of seconds with a core idle,
// and the share of L-second windows (L = 8, 41, 150) where every second had one.
// Exit codes: 0 ok, 1 file unreadable, 2 usage.
const fs = require('fs');
const os = require('os');

const GAP_MS = 1500;
const EXCLUDE_TAIL_MS = 60000;
const LENGTHS = [8, 41, 150];

function idleCoresBetween(prev, cur) {
  let idle = 0;
  for (let i = 0; i < cur.length; i++) idle += Math.max(0, cur[i] - (prev[i] || 0));
  return Math.round((idle / 1000) * 1000) / 1000;
}

function toMs(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim()) return Date.parse(v);
  return NaN;
}

const parseLines = (text) => {
  const out = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skipped */ }
  }
  return out;
};

function report(samples) {
  const n = samples.length;
  const iso = (t) => new Date(t).toISOString();
  const lines = [`hours sampled: ${(n / 3600).toFixed(2)} (first ${n ? iso(samples[0].t) : 'n/a'}, last ${n ? iso(samples[n - 1].t) : 'n/a'})`];
  const idle = samples.filter((s) => s.idleCores >= 1).length;
  lines.push(`seconds with a core idle: ${(n ? (idle / n) * 100 : 0).toFixed(1)}%`);
  const segments = [];
  let seg = [];
  for (let i = 0; i < n; i++) {
    if (i && samples[i].t - samples[i - 1].t > GAP_MS) { segments.push(seg); seg = []; }
    seg.push(samples[i].idleCores >= 1);
  }
  if (seg.length) segments.push(seg);
  for (const L of LENGTHS) {
    let fit = 0;
    let good = 0;
    for (const s of segments) {
      if (s.length < L) continue;
      fit += s.length - L + 1;
      let run = 0; // consecutive idle seconds ending here
      for (let i = 0; i < s.length; i++) {
        run = s[i] ? run + 1 : 0;
        if (i >= L - 1 && run >= L) good++;
      }
    }
    lines.push(`runs of ${L} s: ${(fit ? (good / fit) * 100 : 0).toFixed(1)}% (${good} of ${fit} start seconds)`);
  }
  return lines;
}

const defaults = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  readFile: (f) => fs.readFileSync(f, 'utf8'),
  appendFile: (f, s) => fs.appendFileSync(f, s),
  cpus: () => os.cpus(),
  now: () => Date.now(),
  setInterval: (fn, ms) => setInterval(fn, ms),
};

function run(argv, d = {}) {
  const deps = { ...defaults, ...d };
  const usage = (m) => { deps.stderr(`${m}\nusage: room-samples.js --sample --out <file> [--hours <n>] | --report <file> [--exclude <file>]\n`); return 2; };
  const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
  const hasValue = (name) => { const v = opt(name); return v !== undefined && !v.startsWith('--'); };

  if (argv.includes('--sample')) {
    if (argv.includes('--report')) return usage('--sample and --report are exclusive');
    if (!hasValue('--out')) return usage('--sample needs --out <file>');
    const hours = argv.includes('--hours') ? Number(opt('--hours')) : 24;
    if (!Number.isFinite(hours) || hours < 20) return usage('--hours must be a number of at least 20');
    const out = opt('--out');
    const end = deps.now() + hours * 3600e3;
    let prev = deps.cpus().map((c) => c.times.idle);
    return new Promise((resolve) => {
      const timer = deps.setInterval(() => {
        const now = deps.now();
        const cur = deps.cpus().map((c) => c.times.idle);
        const idleCores = idleCoresBetween(prev, cur);
        prev = cur;
        const stop = (code) => {
          if (typeof timer === 'object' && timer) clearInterval(timer);
          resolve(code);
        };
        try {
          deps.appendFile(out, JSON.stringify({ t: now, idleCores }) + '\n');
        } catch (e) {
          deps.stderr(`cannot write ${out}: ${e.message}\n`);
          stop(1);
          return;
        }
        if (now >= end) stop(0);
      }, 1000);
    });
  }
  if (argv.includes('--report')) {
    if (!hasValue('--report')) return usage('--report needs a file');
    const file = opt('--report');
    if (argv.includes('--exclude') && !hasValue('--exclude')) return usage('--exclude needs a file');
    let samples;
    try { samples = parseLines(deps.readFile(file)).filter((s) => s && Number.isFinite(s.t) && typeof s.idleCores === 'number'); } catch (e) { deps.stderr(`cannot read ${file}: ${e.message}\n`); return 1; }
    if (argv.includes('--exclude')) {
      const ex = [];
      let exText;
      try { exText = deps.readFile(opt('--exclude')); } catch (e) { deps.stderr(`cannot read exclude file: ${e.message}\n`); return 1; }
      String(exText).split('\n').forEach((line, i) => {
        if (!line.trim()) return;
        let r;
        try { r = JSON.parse(line); } catch { r = null; }
        const start = r ? toMs(r.start) : NaN;
        const end = r ? toMs(r.end) : NaN;
        if (Number.isFinite(start) && Number.isFinite(end)) ex.push({ start, end });
        else deps.stderr(`exclude file line ${i + 1}: start/end is not epoch ms or an ISO-8601 time; row skipped\n`);
      });
      samples = samples.filter((s) => !ex.some((r) => r.start <= s.t && s.t <= r.end + EXCLUDE_TAIL_MS));
    }
    deps.stdout(report(samples).join('\n') + '\n');
    return 0;
  }
  return usage('need --sample or --report');
}

module.exports = { idleCoresBetween, report, run };

if (require.main === module) {
  Promise.resolve(run(process.argv.slice(2))).then((c) => { process.exitCode = c; });
}
