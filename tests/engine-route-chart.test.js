'use strict';
// The engine's route chart (#6522): docs/engine-route.md is generated from plugin/engine/process.json by
// tools/engine-route-chart.js, and this test fails when the committed picture no longer matches the data.
const test = require('node:test');
const assert = require('node:assert');
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));
const { loadProcess, validateProcess } = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'shapes'));
const { renderRouteChart, nodeId, safe, run } = require(path.join(ROOT, 'tools', 'engine-route-chart'));

const PROCESS_FILE = path.join(ROOT, 'plugin', 'engine', 'process.json');
const CLI = path.join(ROOT, 'tools', 'engine-route-chart.js');

function steps(proc) {
  return Object.entries(proc.stations).flatMap(([station, list]) => list.map((s) => ({ station, ...s })));
}

function runCli(...args) {
  return cp.spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

test('docs/engine-route.md matches the process data', () => {
  const committed = readText(path.join(ROOT, 'docs', 'engine-route.md'));
  assert.ok(committed === renderRouteChart(loadProcess()), 'docs/engine-route.md is out of date: run node tools/engine-route-chart.js');
});

test('a changed step renders differently, so the drift check can fail', () => {
  const proc = loadProcess();
  const changed = JSON.parse(JSON.stringify(proc));
  changed.stations.schedule[0].by = 'worker';
  changed.stations.schedule[0].brief = 'implement';
  assert.notStrictEqual(renderRouteChart(changed), renderRouteChart(proc));
});

test('every step has a node that names code or worker', () => {
  const proc = loadProcess();
  const lines = renderRouteChart(proc).split('\n');
  for (const s of steps(proc)) {
    // A node line is the id, then `["` (code) or `(["` (worker); node ids hold only [A-Za-z0-9_], so they need no escaping.
    const nodeLine = new RegExp(`^\\s*${nodeId(s.station, s.step)}\\(?\\["`);
    const line = lines.find((l) => nodeLine.test(l));
    assert.ok(line, `${s.station}.${s.step} has a node`);
    assert.ok(line.includes(`${s.step}<br/>${s.by === 'worker' ? `worker: ${s.brief}` : 'code'}`), `${s.station}.${s.step} names who runs it`);
    assert.ok(line.endsWith(s.by === 'worker' ? ':::worker' : ':::code'), `${s.station}.${s.step} has its class`);
  }
});

test('every back-to becomes a dashed back arrow to the named station', () => {
  const proc = loadProcess();
  const out = renderRouteChart(proc);
  const backs = steps(proc).filter((s) => s['back-to']);
  assert.ok(backs.length > 0);
  for (const s of backs) assert.ok(out.includes(`${nodeId(s.station, s.step)} -. back .-> ${safe(s['back-to'])}\n`), `${s.station}.${s.step} sends back to ${s['back-to']}`);
  assert.strictEqual(out.split('\n').filter((l) => l.includes('-. back .->')).length, backs.length);
});

test('node ids keep clean-up valid and the output is deterministic LF text', () => {
  assert.strictEqual(nodeId('merge', 'clean-up'), 'merge__clean_up');
  const proc = loadProcess();
  const a = renderRouteChart(proc);
  assert.strictEqual(a, renderRouteChart(proc));
  assert.ok(!a.includes('\r'));
  assert.ok(a.endsWith('\n') && !a.endsWith('\n\n'));
  assert.ok(!a.includes('/Users/') && !a.includes('@'));
});

test('names that sanitize to one chart id make the renderer throw, naming both', () => {
  const stationClash = JSON.parse(JSON.stringify(loadProcess()));
  stationClash.stations['a-b'] = [{ step: 'x', by: 'code' }];
  stationClash.stations.a_b = [{ step: 'y', by: 'code' }];
  assert.throws(() => renderRouteChart(stationClash), /station a-b and station a_b both become the chart id a_b/);
  const stepClash = JSON.parse(JSON.stringify(loadProcess()));
  stepClash.stations.schedule.push({ step: 'clean-up', by: 'code' }, { step: 'clean_up', by: 'code' });
  assert.throws(() => renderRouteChart(stepClash), /schedule\.clean-up and step schedule\.clean_up/);
});

test('the shipped process data is valid and a second route labels the station arrows', () => {
  assert.strictEqual(validateProcess(loadProcess()).ok, true);
  const proc = JSON.parse(JSON.stringify(loadProcess()));
  delete proc.routes.medium; // the shipped data has two routes; this test is about one, then a second
  for (const list of Object.values(proc.stations)) for (const s of list) delete s.routes; // untagged: every route runs every step, so the two routes share their edges
  assert.ok(!/-- small -->/.test(renderRouteChart(proc)), 'one route: no label');
  proc.routes.other = ['schedule', 'build'];
  assert.ok(/-- small, other -->/.test(renderRouteChart(proc)), 'two routes: labelled');
});

test('invalid or colliding process data stops the CLI with exit 1, names the problem and writes nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-chart-'));
  try {
    const out = path.join(dir, 'chart.md');
    const errors = [];
    const stderr = { write: (text) => errors.push(text) };
    // Invalid only where the chart does not look (roundTrips), so the renderer would draw it: only the validation gate can stop it.
    const invalid = { ...loadProcess(), roundTrips: 0 };
    assert.doesNotThrow(() => renderRouteChart(invalid));
    assert.strictEqual(run(['--out', out], { loadProcess: () => invalid, stderr }), 1);
    assert.match(errors.join(''), /^engine-route-chart: roundTrips must be a positive integer$/m);
    assert.ok(!fs.existsSync(out), 'invalid data writes no chart');
    const clash = JSON.parse(JSON.stringify(loadProcess()));
    clash.stations['a-b'] = [{ step: 'x', by: 'code' }];
    clash.stations.a_b = [{ step: 'y', by: 'code' }];
    assert.strictEqual(validateProcess(clash).ok, true, 'the clash fixture passes validation, so only the renderer can stop it');
    errors.length = 0;
    assert.strictEqual(run(['--out', out], { loadProcess: () => clash, stderr }), 1);
    assert.match(errors.join(''), /station a-b and station a_b both become the chart id a_b/);
    assert.ok(!fs.existsSync(out), 'colliding data writes no chart');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the CLI with --out writes there and leaves process.json byte-identical', () => {
  const before = fs.readFileSync(PROCESS_FILE);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-chart-'));
  try {
    const out = path.join(dir, 'chart.md');
    const res = runCli('--out', out);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(fs.readFileSync(out, 'utf8'), renderRouteChart(loadProcess()));
    const again = path.join(dir, 'chart-again.md');
    assert.strictEqual(runCli('--out', again).status, 0);
    assert.ok(fs.readFileSync(out).equals(fs.readFileSync(again)), 'a second run writes byte-identical output');
    assert.ok(before.equals(fs.readFileSync(PROCESS_FILE)));
    assert.strictEqual(runCli('--bogus').status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--help and -h print the usage line on stdout, exit 0 and write nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-chart-help-'));
  try {
    for (const flag of ['--help', '-h']) {
      const res = runCli(flag, '--out', path.join(dir, 'chart.md'));
      assert.strictEqual(res.status, 0, `${flag}: ${res.stderr}`);
      assert.match(res.stdout, /^usage: node tools\/engine-route-chart\.js/);
    }
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AC12.1: the chart of the shipped data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-chart-ac121-'));
  try {
    const out = path.join(dir, 'chart.md');
    assert.strictEqual(runCli('--out', out).status, 0);
    const text = readText(out);
    assert.strictEqual(text, readText(path.join(ROOT, 'docs', 'engine-route.md')));
    assert.ok(text.includes('subgraph plan["plan"]'));
    assert.ok(text.includes('implement<br/>worker: implement<br/>small'));
    assert.ok(text.includes('task<br/>worker: task<br/>medium'));
    assert.ok(!text.split('\n').some((l) => /build__implement\b.*-->.*build__task\b/.test(l)), 'no edge from implement to task');
    assert.ok(text.includes('plan__split -- medium --> build__task'));
    assert.ok(text.includes('schedule__workspace -- small --> build__implement'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('in-station edges per route: implement -> commit and task -> commit, each labelled with its route', () => {
  const out = renderRouteChart(loadProcess());
  assert.ok(out.includes('  build__implement -- small --> build__commit\n'));
  assert.ok(out.includes('  build__task -- medium --> build__commit\n'));
  assert.ok(out.includes('  plan__write --> plan__check\n'), 'a station only one route lists draws unlabelled edges');
});

test('an in-station edge only some routes draw is labelled with exactly those routes; one every route draws is unlabelled', () => {
  const proc = JSON.parse(JSON.stringify(loadProcess()));
  proc.routes.third = ['schedule', 'build'];
  proc.stations.build.find((s) => s.step === 'implement').routes = ['small', 'third'];
  const lines = renderRouteChart(proc).split('\n');
  // implement -> commit: small and third draw it (task is medium-only), so it carries exactly those two labels.
  assert.ok(lines.includes('  build__implement -- small, third --> build__commit'), 'edge drawn by two of three routes');
  assert.ok(lines.includes('  build__task -- medium --> build__commit'), 'edge drawn by one route');
  assert.ok(!lines.some((l) => /build__implement -- .*medium.* --> build__commit/.test(l)));
  // plan.write -> plan.check is drawn by the only route that lists plan, so it stays unlabelled; so does an edge all three routes draw.
  assert.ok(lines.includes('  plan__write --> plan__check'));
  proc.stations.build = proc.stations.build.filter((s) => s.step !== 'task');
  proc.stations.build.find((s) => s.step === 'implement').routes = ['medium', 'small', 'third'];
  assert.ok(renderRouteChart(proc).split('\n').includes('  build__implement --> build__commit'), 'every route draws it: unlabelled');
});

test('stations are drawn in the process data\'s file order: plan between schedule and build', () => {
  const proc = loadProcess();
  const out = renderRouteChart(proc);
  const at = (s) => out.indexOf(`subgraph ${safe(s)}[`);
  assert.ok(at('schedule') < at('plan') && at('plan') < at('build'));
  assert.deepStrictEqual(Object.keys(proc.stations).map(at), Object.keys(proc.stations).map(at).slice().sort((a, b) => a - b));
});

test('RF5: a step tagged for two routes is labelled with both and each in-station edge is drawn once', () => {
  const proc = JSON.parse(JSON.stringify(loadProcess()));
  proc.stations.build = proc.stations.build.filter((s) => s.step !== 'task');
  proc.stations.build.find((s) => s.step === 'implement').routes = ['small', 'medium'];
  const out = renderRouteChart(proc);
  assert.ok(out.includes('implement<br/>worker: implement<br/>small, medium'));
  const lines = out.split('\n');
  assert.strictEqual(lines.filter((l) => l === '  build__implement --> build__commit').length, 1);
  assert.ok(!lines.some((l) => /build__implement -- .*--> build__commit/.test(l)));
});
