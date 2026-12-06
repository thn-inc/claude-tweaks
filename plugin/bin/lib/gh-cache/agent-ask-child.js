// plugin/bin/lib/gh-cache/agent-ask-child.js — the sync child of agent-ask.js's askSync (#6727).
// Reads one JSON line (a readAsk, or with --report a directReadReport) on stdin. Ask mode prints one
// line: the answer's JSON, "NO_GATE" or "NO_ANSWER". Exits 0 always. The ack clock starts when
// askAgent writes the ask, so this process's own startup is not counted against the 200 ms.
'use strict';
const { askAgent, reportDirectRead, NO_ANSWER } = require('./agent-ask');
const { defaultTransport } = require('./agent-transport');

function readStdin() {
  return new Promise((resolve) => {
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { buf += c; });
    process.stdin.on('end', () => resolve(buf));
    process.stdin.on('error', () => resolve(buf));
  });
}

// `--flag <n>` as a finite number >= 0, else undefined (askAgent/reportDirectRead then use their defaults).
function numericFlag(argv, flag) {
  const i = argv.indexOf(flag);
  if (i < 0) return undefined;
  const raw = argv[i + 1];
  const n = raw !== undefined && raw.trim() !== '' ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

async function main() {
  const report = process.argv.includes('--report');
  const bounds = {};
  const ackMs = numericFlag(process.argv, '--ack-ms');
  const answerMs = numericFlag(process.argv, '--answer-ms');
  if (ackMs !== undefined) bounds.ackMs = ackMs;
  if (answerMs !== undefined) bounds.answerMs = answerMs;
  let message;
  try { message = JSON.parse(await readStdin()); } catch { message = null; }
  const transport = defaultTransport({ env: process.env, platform: process.platform });
  if (report) {
    if (message) await reportDirectRead(message, { transport, ...(bounds.answerMs !== undefined && { answerMs: bounds.answerMs }) });
  } else {
    const result = message ? await askAgent(message, { transport, ...bounds }) : NO_ANSWER;
    process.stdout.write(JSON.stringify(result) + '\n');
  }
  process.exitCode = 0;
}

if (require.main === module) main().catch(() => { process.exitCode = 0; });

module.exports = { main };
