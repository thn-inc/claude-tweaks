'use strict';
// SMALL is the engine loop's size label (#6395): the record vocabulary's smallest size, `size:low`. Pure: it requires nothing that spawns.
// Which record the engine takes is the door's to decide (engine/door.js, #7013); v6's queue pull asks the door, not this file.
const { TIERS } = require('../issues/record-vocabulary');

const SMALL = `size:${TIERS[0]}`;

module.exports = { SMALL };
