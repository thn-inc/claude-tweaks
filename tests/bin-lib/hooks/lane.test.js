'use strict';
// plugin/bin/lib/hooks/lane.js (#6858): the lane's hook handler. This file holds the mode-change
// refusal's matcher cases; the dispatcher-level cases are in tests/hooks-lane-recording.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { modeChangeRefusal } = require('../../../plugin/bin/lib/hooks/lane');

const reason = (value) => `ct-lane: the lane's mode is a person's choice. Nothing changed. The person types: ! ct-lane mode ${value}`;

test('modeChangeRefusal: refused shapes carry their own value', () => {
  const cases = [
    ['FOO=1 ct-lane mode recording', 'recording'],
    ['env CT_LANE_HOME=/x ct-lane mode off', 'off'],
    ['git status && ct-lane mode holding', 'holding'],
    ['ls | ct-lane mode off', 'off'],
    ['/opt/x/plugin/bin/ct-lane mode holding', 'holding'],
    ['ct-lane mode holding --confirm', 'holding'],
    ['node /x/plugin/bin/lane.js mode recording', 'recording'],
    ["ct-lane 'mode' holding", 'holding'],
  ];
  for (const [command, value] of cases) {
    assert.strictEqual(modeChangeRefusal(command, '/tmp'), reason(value), command);
  }
});

test('modeChangeRefusal: allowed shapes return null', () => {
  for (const command of [
    'bash -c "ct-lane mode holding"', 'echo ct-lane mode holding', 'ct-lane weights --all', 'ct-lane mode',
    'ct-lane', 'ct-lane state', 'ct-lane modes x', 'node lane.js', 'node /x/lane.js status',
  ]) {
    assert.strictEqual(modeChangeRefusal(command, '/tmp'), null, command);
  }
});
