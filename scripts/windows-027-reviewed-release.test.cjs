const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { admitted } = require('./windows-027-reviewed-release.cjs');
const publication = {
  intent: '--publish-reviewed-windows-027', platform: 'windows-x86_64',
  receipt: path.resolve('stage-receipt.json'),
  sha256: '8bccaa592b1ca34ba7571fd515d64386490d6efd4f25b1592d814fa895bcea52',
};
test('staging is not promotion; promotion requires a separate evidence pin', () => {
  assert.equal(admitted(publication), false);
  const promote = { ...publication, intent: '--promote-public-tested-windows-027' };
  assert.throws(() => admitted(promote));
  assert.equal(admitted({ ...promote, 'public-review-sha256': '1'.repeat(64) }), true);
});
test('wrong receipt, pin, platform, unknown switches and ambiguous promotion refuse before IO', () => {
  for (const delta of [{ platform: 'linux-x86_64' }, { receipt: 'stage-receipt.json' },
    { receipt: path.resolve('private-draft.json') }, { sha256: 'f'.repeat(64) },
    { 'promote-latest': true }, { 'public-review-sha256': 'a'.repeat(64) }]) {
    assert.throws(() => admitted({ ...publication, ...delta }));
  }
});
