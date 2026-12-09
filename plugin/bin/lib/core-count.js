'use strict';
// The machine's core count (#6857): availableParallelism(), or cpus().length on a Node without it (before 18.14).
function coreCount(osImpl = require('node:os')) {
  return typeof osImpl.availableParallelism === 'function' ? osImpl.availableParallelism() : osImpl.cpus().length;
}

module.exports = { coreCount };
