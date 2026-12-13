#!/usr/bin/env node
'use strict';
// tools/engine-route-chart.js: draws the engine's route from its process data (#6522). Writes a Mermaid chart of the
// stations, their steps and the trips back into docs/engine-route.md; tests/engine-route-chart.test.js fails when the
// committed file no longer equals what this renders.
//
//   node tools/engine-route-chart.js [--out <file>]
//
// Read only on plugin/engine/process.json (loaded through shapes.js). Exit codes: 0 written (or `--help`/`-h`, which
// prints the usage line and reads nothing); 1 the process data is invalid or unreadable, or the file could not be
// written; 2 usage. Seam: run(argv, { loadProcess, stderr, stdout }), so a
// test can feed invalid or colliding process data without touching process.json.

const fs = require('node:fs');
const path = require('node:path');
const { loadProcess, validateProcess, routeSteps } = require('../plugin/bin/lib/engine/shapes');

const ROOT = path.join(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'docs', 'engine-route.md');
const USAGE = 'usage: node tools/engine-route-chart.js [--out <file>]';

function safe(text) {
  return String(text).replace(/[^A-Za-z0-9_]/g, '_');
}

function nodeId(station, step) {
  return `${safe(station)}__${safe(step)}`;
}

// Route order first (every route in key order, unseen stations appended), then the stations no route names.
function stationOrder(proc) {
  const order = [];
  for (const route of Object.values(proc.routes)) {
    for (const station of route) if (!order.includes(station)) order.push(station);
  }
  for (const station of Object.keys(proc.stations)) if (!order.includes(station)) order.push(station);
  return order.filter((station) => proc.stations[station]);
}

function nodeLine(station, s) {
  const id = nodeId(station, s.step);
  const tag = Array.isArray(s.routes) ? `<br/>${s.routes.join(', ')}` : '';
  if (s.by === 'worker') return `${id}(["${s.step}<br/>worker: ${s.brief}${tag}"]):::worker`;
  return `${id}["${s.step}<br/>code${tag}"]:::code`;
}

// Two names that sanitize to one Mermaid id would draw as one box: stop and name them.
function assertNoIdCollisions(proc, order) {
  const seen = new Map();
  const claim = (id, label) => {
    if (seen.has(id) && seen.get(id) !== label) throw new Error(`${seen.get(id)} and ${label} both become the chart id ${id}`);
    seen.set(id, label);
  };
  for (const station of order) {
    claim(safe(station), `station ${station}`);
    for (const s of proc.stations[station]) claim(nodeId(station, s.step), `step ${station}.${s.step}`);
  }
}

function renderRouteChart(proc) {
  const order = stationOrder(proc);
  assertNoIdCollisions(proc, order);
  const lines = [];
  const edges = [];
  const cache = new Map();
  const routeStepsOf = (name) => {
    if (!cache.has(name)) cache.set(name, routeSteps(proc, name));
    return cache.get(name);
  };
  const backs = [];
  for (const station of order) {
    const list = proc.stations[station];
    lines.push(`  subgraph ${safe(station)}["${station}"]`);
    for (const s of list) lines.push(`    ${nodeLine(station, s)}`);
    lines.push('  end');
    const named = Object.keys(proc.routes).filter((name) => proc.routes[name].includes(station));
    if (!named.length) {
      for (let i = 1; i < list.length; i++) edges.push(`  ${nodeId(station, list[i - 1].step)} --> ${nodeId(station, list[i].step)}`);
    } else {
      // Per route over that route's steps here; an edge several routes draw is drawn once, unlabelled when every route that lists the station draws it.
      const inside = new Map();
      for (const name of named) {
        const own = list.filter((s) => routeStepsOf(name).has(`${station}.${s.step}`));
        for (let i = 1; i < own.length; i++) {
          const key = `${nodeId(station, own[i - 1].step)} ${nodeId(station, own[i].step)}`;
          if (!inside.has(key)) inside.set(key, { fromId: nodeId(station, own[i - 1].step), toId: nodeId(station, own[i].step), names: [] });
          inside.get(key).names.push(name);
        }
      }
      for (const { fromId, toId, names } of inside.values()) {
        edges.push(`  ${fromId} ${names.length === named.length ? '-->' : `-- ${names.join(', ')} -->`} ${toId}`);
      }
    }
    for (const s of list) if (s['back-to']) backs.push(`  ${nodeId(station, s.step)} -. back .-> ${safe(s['back-to'])}`);
  }
  const labelled = Object.keys(proc.routes).length > 1;
  const stepsAt = (name, station) => proc.stations[station].filter((s) => routeStepsOf(name).has(`${station}.${s.step}`));
  const between = new Map();
  for (const [name, route] of Object.entries(proc.routes)) {
    for (let i = 1; i < route.length; i++) {
      if (!proc.stations[route[i - 1]] || !proc.stations[route[i]]) continue;
      const from = stepsAt(name, route[i - 1]);
      const to = stepsAt(name, route[i]);
      if (!from.length || !to.length) continue;
      const fromId = nodeId(route[i - 1], from[from.length - 1].step);
      const toId = nodeId(route[i], to[0].step);
      const key = `${fromId} ${toId}`;
      if (!between.has(key)) between.set(key, { fromId, toId, names: [] });
      between.get(key).names.push(name);
    }
  }
  for (const { fromId, toId, names } of between.values()) {
    edges.push(`  ${fromId} ${labelled ? `-- ${names.join(', ')} -->` : '-->'} ${toId}`);
  }
  return [
    '# The engine route',
    '',
    'Generated by `node tools/engine-route-chart.js` from `plugin/engine/process.json`; do not edit it by hand, a test fails when it is out of date.',
    '',
    '- A box is a step the engine runs as code; a rounded box is a step a worker runs, named with its brief.',
    '- A solid arrow is the next step, or the next station along a route.',
    '- A dashed arrow labelled `back` is a step that sends work back to the station it names.',
    '',
    '```mermaid',
    'flowchart TD',
    ...lines,
    ...edges,
    ...backs,
    '  classDef code fill:#eef,stroke:#446',
    '  classDef worker fill:#fed,stroke:#a60',
    '```',
    '',
  ].join('\n');
}

function run(argv, { loadProcess: load = loadProcess, stderr = process.stderr, stdout = process.stdout } = {}) {
  if (argv.includes('--help') || argv.includes('-h')) {
    stdout.write(`${USAGE}\n`);
    return 0;
  }
  let out = DEFAULT_OUT;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) out = path.resolve(argv[++i]);
    else {
      stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  let proc;
  try {
    proc = load();
  } catch (err) {
    stderr.write(`engine-route-chart: ${err.message}\n`);
    return 1;
  }
  const verdict = validateProcess(proc);
  if (!verdict.ok) {
    for (const e of verdict.errors) stderr.write(`engine-route-chart: ${e}\n`);
    return 1;
  }
  let text;
  try {
    text = renderRouteChart(proc);
  } catch (err) {
    stderr.write(`engine-route-chart: ${err.message}\n`);
    return 1;
  }
  try {
    fs.writeFileSync(out, text);
  } catch (err) {
    stderr.write(`engine-route-chart: cannot write ${path.basename(out)}: ${err.message}\n`);
    return 1;
  }
  return 0;
}

module.exports = { renderRouteChart, nodeId, safe, run };

if (require.main === module) process.exitCode = run(process.argv.slice(2));
