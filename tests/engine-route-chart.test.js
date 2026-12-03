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
const { renderRouteChart, nodeId } = require(path.join(ROOT, 'tools', 'engine-route-chart'));

const PROCESS_FILE = path.join(ROOT, 'plugin', 'engine', 'process.json');
const steps = (proc) => Object.entries(proc.stations).flatMap(([station, list]) => list.map((s) => ({ station, ...s })));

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
  for (const s of backs) assert.ok(out.includes(`${nodeId(s.station, s.step)} -. back .-> ${s['back-to']}\n`), `${s.station}.${s.step} sends back to ${s['back-to']}`);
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
  assert.ok(!/-- small -->/.test(renderRouteChart(proc)), 'one route: no label');
  proc.routes.other = ['schedule', 'build'];
  assert.ok(/-- small, other -->/.test(renderRouteChart(proc)), 'two routes: labelled');
});

test('the CLI with --out writes there and leaves process.json byte-identical', () => {
  const before = fs.readFileSync(PROCESS_FILE);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-chart-'));
  try {
    const out = path.join(dir, 'chart.md');
    const res = cp.spawnSync(process.execPath, [path.join(ROOT, 'tools', 'engine-route-chart.js'), '--out', out], { encoding: 'utf8' });
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(fs.readFileSync(out, 'utf8'), renderRouteChart(loadProcess()));
    const again = path.join(dir, 'chart-again.md');
    assert.strictEqual(cp.spawnSync(process.execPath, [path.join(ROOT, 'tools', 'engine-route-chart.js'), '--out', again], { encoding: 'utf8' }).status, 0);
    assert.ok(fs.readFileSync(out).equals(fs.readFileSync(again)), 'a second run writes byte-identical output');
    assert.ok(before.equals(fs.readFileSync(PROCESS_FILE)));
    assert.strictEqual(cp.spawnSync(process.execPath, [path.join(ROOT, 'tools', 'engine-route-chart.js'), '--bogus'], { encoding: 'utf8' }).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
