'use strict';
const fs = require('node:fs');
const path = require('node:path');

// R2 source association 784fe4a imported validation tests without their CI lanes.
// Only absence is optional. A broken link, unreadable file or malformed YAML must fail.
module.exports = function historicalWorkflow(file) {
  const location = path.resolve(__dirname, '..', file);
  if (!fs.lstatSync(location, { throwIfNoEntry: false }))
    return { options: { skip: `Historical workflow absent from checkout: ${file}` } };
  return { workflow: fs.readFileSync(location, 'utf8'), options: {} };
};
