const test = require('node:test');
const assert = require('node:assert/strict');
const { captureAfterExit } = require('../test-latest-sdk-creation.cjs');
const { NAMES, row } = require('./unity-preferences-guard.cjs');

const before = {
  schemaVersion: 1,
  entries: Object.fromEntries(NAMES.map(key => [key, row('01')])),
  oldMarker: row('00'),
};

test('a late Unity exit allows an unchanged snapshot, without closing any process', () => {
  let polls = 0;
  const guard = { unityProcesses: () => polls < 2 ? [123] : [], capture: () => before };
  assert.equal(captureAfterExit(guard, before, () => polls++), before);
  assert.equal(polls, 2);
});

test('an open Editor stops the final check before reading or writing preferences', () => {
  let polls = 0;
  assert.throws(() => captureAfterExit({ unityProcesses: () => [123] }, before, () => polls++), /still open/);
  assert.equal(polls, 30);
});

test('changes during an ambiguous exit cannot reach automatic restoration', () => {
  let open = true;
  const guard = { unityProcesses: () => open ? [123] : [], capture: () => ({ ...before, oldMarker: row('02') }) };
  assert.throws(() => captureAfterExit(guard, before, () => { open = false; }), /No automatic restore/);
});
