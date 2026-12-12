const assert = require('node:assert/strict');
const semver = require('semver');

const baselines = Object.freeze([
  Object.freeze({
    version: '0.1.11', asset: 'Creator.Hub_0.1.11_x64-setup.exe',
    installer: '90018f10096a52ad9abb5e2f8634acd6f8dfcea39cffd7ca2e25b92a54a7f07e',
    exe: 'b1ed8b37debb0e9e650ccdd62b954bd68e054590d1821092b25e68f545600c21',
  }),
  Object.freeze({
    version: '0.1.12', asset: 'Creator.Hub_0.1.12_x64-setup.exe',
    installer: '0cd8a4493dd9a5b77fbc5fe160582a2b2698fea43aedd9118b2d5b3bd3c51a18',
    exe: '34c6f05548f469ac23b4faee7aa8355d5cca083c444c4f7b0942426a9c76a7ac',
  }),
  Object.freeze({
    version: '0.1.14', asset: 'Creator.Hub_0.1.14_x64-setup.exe',
    installer: '284820f92de487e8a0f1bb5b3b99cafe5e073f0402a9350a2ea6e76fa9543157',
    exe: 'cd5e3fd2829727d06444c0f3266b178798d1b55c63df651be12eb38ac4523a86',
  }),
  Object.freeze({
    version: '0.1.18', asset: 'Creator.Hub_0.1.18_x64-setup.exe',
    installer: 'c09e3f73ca3e7fab74db2c204a17f6277d5b7817c650f090bd77af00a6f0f3f9',
    exe: 'ae1d15ff3919ee9947e21d8542bcab50abf044e1bf047ce2c87abac4ccebfdc9',
  }),
  Object.freeze({
    version: '0.1.19', asset: 'Creator.Hub_0.1.19_x64-setup.exe',
    installer: '1a0d85127827b854dcdd3ae89f4c5e2aca3824b81623f1b9b05e022871ee6419',
    exe: '5bd277950ac6409b6820005e28767bbd3dd1281ea84e5f87f9b1990ffcda5d12',
  }),
  Object.freeze({
    version: '0.1.20', asset: 'Creator.Hub_0.1.20_x64-setup.exe',
    installer: '2915ffac9b1c39f5facbd4030eb6addf837e0d414b96835e0f0be1564577666b',
    exe: '06908120c81f471e9774edbe5a2d09fa3c985357eea373e29e75404d1f133cf5',
  }),
  Object.freeze({"version":"0.1.21","asset":"Creator.Hub_0.1.21_x64-setup.exe","installer":"09dd6563e5e93a533f7ddedc600c785f56d123f55d1e29a8eada6ab3941cf2b3","exe":"b29fe05699196383bbd376f23af934fe9f603761c3de285f16e6c4a3095222f5"}),
  Object.freeze({
    version: '0.1.28', asset: 'Creator.Hub_0.1.28_x64-setup.exe',
    installer: '1cb612c8cff49950004d0c429cf4b4ddb9adf2e2821ab72e31e8351490cad1b1',
    exe: '0d0dac1967c65c1f0ba1373949122596825751e87a9a2c27030794d89a6856f8',
  }),
]);

function selectBaseline(targetVersion) {
  const target = typeof targetVersion === 'string' && semver.parse(targetVersion);
  if (!target || target.version !== targetVersion || target.build.length) {
    throw Error('Target must be canonical SemVer without build metadata.');
  }
  const baseline = baselines.filter(item => semver.lt(item.version, targetVersion))
    .sort((a, b) => semver.rcompare(a.version, b.version))[0];
  if (!baseline) throw Error(`No pinned public stable baseline is older than ${targetVersion}.`);
  // Fixtures replace their local hashes, never the public registry's pins.
  return { ...baseline };
}

function assertPreviousStable(previousStable, baseline) {
  assert.equal(previousStable, baseline.version, 'Exercise the previous public stable Hub, not an arbitrary older baseline');
}

module.exports = { baselines, selectBaseline, assertPreviousStable };
if (require.main === module) {
  try {
    if (process.argv.length > 3) throw Error('Usage: node scripts/self-update-baselines.cjs [TARGET-VERSION]');
    console.log(JSON.stringify(selectBaseline(process.argv[2] ?? require('../package.json').version)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
