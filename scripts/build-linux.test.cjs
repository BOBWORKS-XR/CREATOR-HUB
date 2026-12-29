const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./build-linux.cjs');

test('local source build orders locked dependencies, bundle and pinned runtime before Cargo, without packaging', () => {
  const calls = [];
  build({ platform: 'linux', arch: 'x64', env: { npm_execpath: 'npm' }, run: (cmd, args) => calls.push([cmd, ...args]) });
  const mcp = [process.execPath, 'npm', '--prefix', 'modules/mcp'];
  assert.deepEqual(calls, [
    [...mcp, 'ci', '--no-audit', '--no-fund'],
    [...mcp, 'run', 'bundle:server'],
    [...mcp, 'run', 'stage:runtime'],
    ['cargo', 'build', '--release', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--features', 'linux-local-source'],
  ]);
});
test('refuse other hosts, payload substitutions and pin overrides before running anything', () => {
  let count = 0;
  const options = { platform: 'linux', arch: 'x64', env: { npm_execpath: 'npm' }, run: () => count++ };
  for (const host of [{ platform: 'win32' }, { arch: 'arm64' }]) {
    assert.throws(() => build({ ...options, ...host }), /Linux x86_64/);
  }
  for (const key of ['CREATOR_BUILTIN_MANIFEST', 'CREATOR_HUB_INTEGRATED_MCP_PAYLOAD',
    'STAGE_NODE_ARCHIVE_SHA256_LINUX_X64', 'STAGE_NODE_BINARY_SHA256_LINUX_X64']) {
    assert.throws(() => build({ ...options, env: { ...options.env, [key]: 'alternate' } }), /Unset/);
  }
  assert.equal(count, 0);
  assert.throws(() => build({ ...options, run: (_, args) => {
    count++;
    if (args.includes('stage:runtime')) throw Error('checksum mismatch');
  } }), /checksum mismatch/);
  assert.equal(count, 3);
});
