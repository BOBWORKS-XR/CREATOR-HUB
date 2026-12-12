// Finite Windows acceptance for these exact tested bytes, not a generic release override.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const stage = '8bccaa592b1ca34ba7571fd515d64386490d6efd4f25b1592d814fa895bcea52';
const helper = 'b84a3bdfa2b5ea7a014a2096cc698ae43fb133c201f384e057872f664663346d';
function admitted(options) {
  const promote = options.intent === '--promote-public-tested-windows-027';
  assert.ok(promote || options.intent === '--publish-reviewed-windows-027');
  assert.deepEqual(Object.keys(options).sort(), (promote
    ? ['intent', 'platform', 'public-review-sha256', 'receipt', 'sha256']
    : ['intent', 'platform', 'receipt', 'sha256']).sort());
  assert.equal(options.platform, 'windows-x86_64');
  assert.equal(options.sha256, stage);
  assert.ok(path.isAbsolute(options.receipt));
  assert.equal(path.basename(options.receipt), 'stage-receipt.json');
  if (promote) assert.match(options['public-review-sha256'], /^[0-9a-f]{64}$/);
  return promote;
}
async function run(options) {
  const promote = admitted(options);
  const file = fs.realpathSync(options.receipt), dir = path.dirname(file);
  assert.equal(digest(fs.readFileSync(file)), stage);
  const script = path.join(dir, 'association-publication.cjs');
  assert.equal(fs.lstatSync(script).isSymbolicLink(), false);
  assert.equal(digest(fs.readFileSync(script)), helper);
  const publication = require(script);
  assert.equal(publication.SOURCE.commit, '1598962f4edefd1831e973b0b069bcd8b725df93');
  assert.equal(publication.PRIVATE_ASSETS[publication.NAMES[0]].sha256, '3ef9ce5cc25a00e59b466dee216a8c7d20d63c5c981796f2e2318380af6d37b0');
  return promote ? publication.promote(stage, options['public-review-sha256'], options.intent)
    : publication.publish(stage, options.intent);
}
module.exports = { admitted, run };
