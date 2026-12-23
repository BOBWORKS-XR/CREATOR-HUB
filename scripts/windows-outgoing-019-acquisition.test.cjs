'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');

const baselineName = 'Creator.Hub_0.2.0_x64-setup.exe';
const targetName = 'Creator.Hub_0.2.1_x64-setup.exe';
const descriptor = 'creator-hub-windows-x86_64.json';
const metadata = [descriptor, descriptor + '.minisig', 'latest.json'];
const bindingPath = './fixtures/private-028-0200-binding.json';

// No shared require-cache mutations, filesystem writes, ambient environment or network.
function isolated(name, overrides, fetch) {
  const filename = path.join(__dirname, name);
  const local = { exports: {} };
  const load = id => {
    if (Object.hasOwn(overrides, id)) return overrides[id];
    assert.ok(['node:path', 'node:crypto', 'node:assert/strict'].includes(id), id);
    return require(id);
  };
  compileFunction(fs.readFileSync(filename, 'utf8'), ['module', 'require', 'process', 'fetch', '__dirname'],
    { filename })(local, load, { env: {} }, fetch, __dirname);
  return local.exports;
}
const checks = isolated('windows-outgoing-019-target.cjs', {
  [bindingPath]: null, './self-update-outgoing-019-feed.cjs': {}, 'node:fs': {}
});

function fixture() {
  const bytes = new Map(), written = new Map(), reads = [];
  function draft(id, installer) {
    const assets = {};
    for (const name of [installer, ...metadata]) {
      const data = Buffer.from(id + '/' + name), assetId = 100 + bytes.size;
      bytes.set(assetId, data);
      assets[name] = { id: assetId, bytes: data.length, sha256: checks.hash(data) };
    }
    return { id, tag: 'test-' + id, source: String(id).repeat(40), assets };
  }
  const baseline = draft(1, baselineName), successor = draft(2, targetName);
  const snapshots = [baseline, successor, baseline, successor].map(release => ({
    id: release.id, tag_name: release.tag, draft: true, prerelease: true, published_at: null, target_commitish: release.source,
    assets: Object.entries(release.assets).map(([name, p]) =>
      ({ name, id: p.id, state: 'uploaded', size: p.bytes, digest: 'sha256:' + p.sha256 }))
  }));
  const base = path.resolve('artifacts/outgoing-019'), data = path.join(base, 'data');
  const storage = {
    existsSync: file => file === base && written.size > 0,
    mkdirSync: dir => assert.equal(dir, data),
    readdirSync: dir => [...written.keys()].filter(file => path.dirname(file) === dir).map(file => path.basename(file)),
    writeFileSync(file, value, options) {
      assert.equal(options.flag, 'wx');
      assert.ok(!written.has(file));
      written.set(file, value);
    }
  };
  let admitted = false, contractChecked = false;
  const target = { ...checks,
    binding: { baseline: { privateRelease: baseline },
      target: { privateRelease: successor, installer: successor.assets[targetName] } },
    assertHost() { admitted = true; },
    configFor(directory) { assert.equal(directory, data); return { directory }; },
    loadContract(config, env) {
      assert.equal(env.CREATOR_OUTGOING_CONFIG_SHA256, checks.hash(JSON.stringify(config)));
      contractChecked = true;
    }
  };
  async function get(url, options) {
    assert.ok(admitted);
    assert.equal(options.method ?? 'GET', 'GET');
    const [, binary, value] = /^https:\/\/api\.github\.com\/repos\/BOBWORKS-XR\/CREATOR-HUB\/releases\/(assets\/)?(\d+)$/.exec(url);
    const id = Number(value);
    reads.push(id);
    if (binary) return { ok: true, arrayBuffer: () => bytes.get(id) };
    const release = snapshots.shift();
    assert.equal(id, release.id);
    return { ok: true, json: () => release };
  }
  const input = isolated('windows-outgoing-019-input.cjs', {
    './sdk-registry-denial-023.cjs': { verifySdkRegistryDenial: row => assert.equal(row.rejectedRequestCount, 0) },
    './windows-outgoing-019-target.cjs': target, './native-outgoing-direct-019.cjs': {}, 'node:fs': storage
  }, get);
  return { ...input, baseline, successor, snapshots, bytes, reads, written,
    file: name => written.get(path.join(base, name)), checked: () => contractChecked };
}

test('offline: verify both drafts before and after all downloads; stage only the two installers and successor metadata', async () => {
  const f = fixture();
  const result = await f.acquire();
  assert.deepEqual(f.reads, [1, 2, ...f.bytes.keys(), 1, 2]);
  assert.ok(f.checked());
  assert.equal(f.written.size, 7);
  for (const name of [baselineName, targetName, ...metadata]) {
    const { id } = (name === baselineName ? f.baseline : f.successor).assets[name];
    assert.deepEqual(f.file('data/' + name), f.bytes.get(id));
  }
  const receipt = JSON.parse(f.file('input-binding.json'));
  assert.equal(receipt.privateOnly, true);
  assert.deepEqual(receipt.baseline, f.baseline);
  assert.deepEqual(receipt.successor, f.successor);
  assert.equal(receipt.configSha256, result.configSha256);
  assert.equal(result.configSha256, checks.hash(f.file('runner-config.json')));
  await assert.rejects(f.acquire(), /Refusing to reuse/);
});

test('offline: neither draft accepts substituted, missing, duplicate or unreviewed assets', () => {
  const f = fixture();
  for (const [i, expected] of [f.baseline, f.successor].entries()) {
    f.verifyRelease(f.snapshots[i], expected);
    for (const mutate of [
      r => r.prerelease = false, r => r.published_at = 'changed', r => r.id++, r => r.tag_name += 'x', r => r.target_commitish = 'c'.repeat(40),
      r => r.assets.pop(), r => r.assets.push({ id: 987 }), r => r.assets[1] = r.assets[0],
      r => r.assets[0].id++, r => r.assets[0].size++, r => r.assets[0].name += 'x',
      r => r.assets[1].state = 'new', r => r.assets[2].digest = 'sha256:' + '0'.repeat(64)
    ]) {
      const row = structuredClone(f.snapshots[i]);
      mutate(row);
      assert.throws(() => f.verifyRelease(row, expected), String(mutate));
    }
  }
});

test('offline: publication before or during acquisition blocks the contract and receipt', async () => {
  for (const i of [0, 1, 2, 3]) {
    const f = fixture();
    f.snapshots[i].draft = false;
    await assert.rejects(f.acquire(), /must still be drafts/);
    if (i < 2) assert.equal(f.written.size, 0);
    assert.equal(f.checked(), false);
    assert.equal(f.file('runner-config.json'), undefined);
    assert.equal(f.file('input-binding.json'), undefined);
  }
});

test('offline: all eight downloads require the exact byte count and hash, including discarded baseline metadata', async () => {
  for (const id of fixture().bytes.keys()) {
    for (const truncate of [true, false]) {
      const f = fixture(), bytes = f.bytes.get(id);
      if (truncate) f.bytes.set(id, bytes.subarray(1));
      else bytes[0] ^= 1;
      await assert.rejects(f.acquire(), truncate ? /length/ : /SHA-256/);
      assert.equal(f.checked(), false);
      assert.equal(f.file('input-binding.json'), undefined);
    }
  }
});

test('offline: the lifecycle must serve the pinned private successor and retain the denial check', () => {
  const f = fixture();
  const row = {
    kind: 'lab-lifecycle-result', scenario: 'direct-outgoing-0200-0201',
    actualScope: 'exact-direct0200-to-qualified0201-acceptance-fixture-lab-only',
    lifecycleSucceeded: true, cleanupVerified: true, systemTlsVerified: true, labDiscovery: true, privateOnly: true,
    publicDiscovery: false, liveAiAcceptance: false, productAcceptance: false, releaseReady: false,
    driverExitCode: 0, servedRouteCount: 5, installerResponseCount: 1, rejectedRequestCount: 0,
    servedInstallerSha256: f.successor.assets[targetName].sha256
  };
  f.checkLifecycle([row], {});
  assert.throws(() => f.checkLifecycle([row, row], {}));
  for (const change of [{ privateOnly: false }, { releaseReady: true }, { publicDiscovery: true }, { actualScope: 'other' },
    { servedRouteCount: 4 }, { installerResponseCount: 0 }, { installerResponseCount: '1' }, { rejectedRequestCount: 1 },
    { servedInstallerSha256: f.baseline.assets[baselineName].sha256 }]) {
    assert.throws(() => f.checkLifecycle([{ ...row, ...change }], {}));
  }
});

// Run these unfiltered in preflight: missing pins or a missing reviewed binding must fail.
test('reviewed: field-h2 and the frozen G-derived fixture require independently pinned drafts and distinct runtime generations', () => {
  const t = require('./windows-outgoing-019-target.cjs');
  t.validateBinding();
  const { baseline, target } = t.binding;
  assert.equal(t.KIND, 'direct-outgoing-0200-0201');
  assert.equal(baseline.releaseId, 494801018);
  assert.equal(baseline.assetId, 928801416);
  assert.equal(baseline.generation, 'a8caf4e9a41dc6e22a2c5fcc71124d77ae1bd18a631623d017d570265687305d');
  assert.notEqual(baseline.generation, target.generation);
  for (const item of [baseline, target]) {
    assert.equal(item.manifest.modules.mcp.version, '2.7.12');
    assert.equal(t.generation(item.manifest.modules.mcp), item.generation);
  }
  const config = t.configFor(path.resolve('artifacts/outgoing-019/data'));
  assert.equal(config.baseline.version, '0.2.0');
  assert.equal(config.targetVersion, '0.2.1');
  assert.equal(config.baseline.installer, baseline.installer.sha256);
  assert.equal(config.pins.installer, target.installer.sha256);
  assert.notEqual(config.runtime.baselineDescriptor, config.runtime.targetDescriptor);
  assert.throws(() => t.assertBound({ ...config, targetVersion: '0.2.0' }));
  assert.throws(() => t.assertBound({ ...config, privateOnly: false }));
  for (const mutate of [
    b => b.privateOnly = false, b => b.enabled = false, b => b.kind = 'other',
    b => b.baseline.releaseId++, b => b.baseline.assetId++, b => delete b.baseline.privateRelease,
    b => b.target.privateRelease.id++, b => b.target.privateRelease.assets[descriptor].id = b.baseline.assetId,
    b => b.baseline.privateRelease.assets['latest.json'].id++,
    b => b.target.privateRelease.assets['latest.json'].sha256 = b.baseline.latest.sha256,
    b => b.target.privateRelease.tag += '-other', b => b.target.privateRelease.source = b.baseline.source.commit,
    b => b.target.source.tree = b.baseline.source.tree, b => b.target.buildExitCode = 1,
    b => b.target.sourceUnchanged = false, b => b.target.manifest.modules.mcp.version = '2.7.13',
    b => b.target.generation = b.baseline.generation,
    b => { b.target.manifest.modules.mcp = b.baseline.manifest.modules.mcp; b.target.generation = b.baseline.generation; },
    b => b.target.manifest.managedRouting.files['routing/runtime.json'] = b.baseline.manifest.managedRouting.files['routing/runtime.json'],
    b => b.fixtureQualification.sha256 = b.baseline.verificationReceiptSha256,
    b => b.fixtureQualification.fixtureUsableForOutgoingTest = false, b => b.fixtureQualification.published = true
  ]) {
    const changed = structuredClone(t.binding);
    mutate(changed);
    assert.throws(() => t.validateBindingShape(changed), String(mutate));
  }
});

test('reviewed: only the exact first-attempt hosted dispatch, binding digest, job and lane are admitted', () => {
  const t = require('./windows-outgoing-019-target.cjs');
  const ref = 'refs/heads/lab/windows-0200-d7ac63b-capture-out';
  const env = {
    GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows', RUNNER_ARCH: 'X64',
    GITHUB_REPOSITORY: 'BOBWORKS-XR/CREATOR-HUB', GITHUB_REPOSITORY_ID: '1364807512', GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: ref, GITHUB_WORKFLOW_REF: 'BOBWORKS-XR/CREATOR-HUB/.github/workflows/windows-outgoing-019.yml@' + ref,
    GITHUB_JOB: 'acceptance', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: 'a'.repeat(40), EXPECTED_HARNESS_COMMIT: 'a'.repeat(40),
    CREATOR_OUTGOING_REVIEW_SHA256: t.hash(fs.readFileSync(require.resolve(bindingPath))),
    CREATOR_OUTGOING_CASE: 'mcp-restore', CREATOR_OUTGOING_LAST_TOOL: 'mcp', CREATOR_OUTGOING_RESTORE: 'true'
  };
  t.assertHost({ ...env, GITHUB_JOB: 'manual' }, 'win32');
  for (const [lane, [tool, restore]] of Object.entries(t.CASES)) {
    t.assertHost({ ...env, CREATOR_OUTGOING_CASE: lane, CREATOR_OUTGOING_LAST_TOOL: tool, CREATOR_OUTGOING_RESTORE: restore }, 'win32');
  }
  for (const key of [...Object.keys(env), 'CREATOR_HOSTED_UPDATE_FIXTURE']) {
    assert.throws(() => t.assertHost({ ...env, [key]: 'wrong' }, 'win32'), key);
  }
  assert.throws(() => t.assertHost(env, 'linux'));
});
