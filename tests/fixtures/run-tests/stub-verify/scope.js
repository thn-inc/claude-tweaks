'use strict';
// Test stub (#5761): see declaration.js. The selection comes from CT_STUB_IMPACT_FILES (a JSON array).
module.exports = {
  selectScope: () => ({ impact: { files: JSON.parse(process.env.CT_STUB_IMPACT_FILES) }, suites: ['tests'] }),
};
