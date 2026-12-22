'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const feed = require('./self-update-outgoing-019-feed.cjs');
const binding = require('./fixtures/private-028-0200-binding.json');
const KIND = 'direct-outgoing-0200-0201';
const ASSET = 'Creator.Hub_0.2.1_x64-setup.exe';
const BASELINE_ASSET = 'Creator.Hub_0.2.0_x64-setup.exe';
// Immutable field-g target from r1, including its private draft readback.
const REVIEWED_BASELINE = Object.freeze({"source":{"commit":"44a44c58cb987f2b313c652c507b05833c6da2ed","tree":"90601abb4b13c412676e54a10229bfdb962d32b7"},"version":"0.2.0","asset":"Creator.Hub_0.2.0_x64-setup.exe","manifest":{"schemaVersion":1,"platform":"windows","arch":"x86_64","modules":{"mcp":{"executable":"mcp/creator-works-mcp-launcher.exe","version":"2.7.12","files":{"mcp/creator-works-mcp-launcher.exe":"865fc708a9f7fc78555f5cc4e152eceadbd03d20941b47d05c6caa1564568e61","mcp/server/creator-works-mcp.mjs":"43a6c327f31b5e6254c966efe2ecdd72139f8ef54205b83481b1cbbd311d9ee8","mcp/server/runtime/node.exe":"c6335d08331c23d68b9f2b18adb102002d76ef150b47248e954c507e0d033664","mcp/server/runtime/LICENSE":"8efdacdc1cfa3460aeb7fe98e3c54337b971d5da70e6eee292b73b981acb220c","mcp/server/runtime/VERSION":"98182b41c9ce3357797985cf12dc3b0124490ef88bc918a905373e7688e6aec9","mcp/server/unity-extension/Editor/BanterMCPBridge.cs":"4b946d41a673f42f28f4344dcd965630bcb00b9fcb63308af97202cc769dbe90","mcp/server/unity-extension/Editor/CreatorWorksMCPLogo.png":"f3f68baa0d887de92e6cf7aba8beae7ff8ea5c44b13444f018413041ade19ea7","mcp/server/LICENSE":"b1cfe8ff7191d3e9c6c6b0f832adcd2ebece8e6070ef72d2f7afc1c082fb757f","mcp/server/THIRD_PARTY_NOTICES.md":"d784cb1383f50d5687a384924df86809b5dfad57e2a3fa21b2f25811aed1abf4"}},"setup":{"executable":"setup/creator-project-setup.exe","version":"0.3.7","files":{"setup/creator-project-setup.exe":"22852a193127373ac7e426efedb2fdb59b9203c5db828e9048392b94ee3d0c42"}}},"managedRouting":{"protocol":1,"files":{"routing/creator-hub-mcp-router.exe":"828e75ad73bb81777ba1b9323a5243767bda3f9ad43a26ba0be1fef07a74fdb1","routing/router.json":"d30c6b5c942d4621ab06c84cbc18b89b13b5fff35f1bdd2b27cefa1e0cbc6ee3","routing/router.minisig":"a81223c644bb291f4cdf5a685cc6b2715d8b64cef25e712f83d90d96217e8aa3","routing/runtime.json":"585249d7f2a578bdccf32384316e37b886961891e9d39fd1cb72086051281729","routing/runtime.minisig":"a385476ccd1f60c7c85a911b43aeb431568e7ee08a00eb6f675f79bab47bef59"}}},"installer":{"bytes":39062260,"sha256":"0d6723d4c348440c21e62f1a72df6f807ece018b866cd6454b67cb5cdb08437d"},"descriptor":{"bytes":503,"sha256":"f3d9ba0659758d1557608b2a2d52e9a3e6ce30352958369fc408d4fdd18d54a0"},"descriptorSignature":{"bytes":316,"sha256":"8f80a6ea055cd3c556a2ae0b5c943163a505a762bd5610f7492c48c65aa716d1"},"latest":{"bytes":673,"sha256":"7c7b74f9d78a0eee298b357c44f16aeff255438bada4d054e29e80dd5a45b80a"},"executable":{"bytes":20200960,"sha256":"5dd596c70b84c98f2a8ed73cd2708ef59b625852685f4d7e8cccfe82bce837f4"},"generation":"1a7539900e61754379c67ce9746e04c7efcbe7859cc531a680d22b49d82ef731","buildExitCode":0,"sourceUnchanged":true,"verificationReceiptSha256":"22167d079135fd38f83f6dc6596a20ede96ef04f98102e360bb09dfc45ad8e63","privateRelease":{"id":492237906,"tag":"lab-windows-0200-44a44c5","source":"44a44c58cb987f2b313c652c507b05833c6da2ed","assets":{"creator-hub-windows-x86_64.json":{"id":919475379,"bytes":503,"sha256":"f3d9ba0659758d1557608b2a2d52e9a3e6ce30352958369fc408d4fdd18d54a0"},"creator-hub-windows-x86_64.json.minisig":{"id":919475526,"bytes":316,"sha256":"8f80a6ea055cd3c556a2ae0b5c943163a505a762bd5610f7492c48c65aa716d1"},"Creator.Hub_0.2.0_x64-setup.exe":{"id":919467921,"bytes":39062260,"sha256":"0d6723d4c348440c21e62f1a72df6f807ece018b866cd6454b67cb5cdb08437d"},"latest.json":{"id":919475681,"bytes":673,"sha256":"7c7b74f9d78a0eee298b357c44f16aeff255438bada4d054e29e80dd5a45b80a"}}}});
// Replace both nulls with independent reviewed literals after qualification, never derive them from binding.
const EXPECTED_TARGET_SOURCE = Object.freeze({"commit":"29c084812520f274fed04aaf8f671c1b4fa9756a","tree":"b35aa2755591269a6811ae9fe5e738931bf12a2a"});
const REVIEWED_TARGET = Object.freeze({"source":{"commit":"29c084812520f274fed04aaf8f671c1b4fa9756a","tree":"b35aa2755591269a6811ae9fe5e738931bf12a2a"},"version":"0.2.1","asset":"Creator.Hub_0.2.1_x64-setup.exe","manifest":{"schemaVersion":1,"platform":"windows","arch":"x86_64","modules":{"mcp":{"executable":"mcp/creator-works-mcp-launcher.exe","version":"2.7.12","files":{"mcp/creator-works-mcp-launcher.exe":"98b8d3d06a9ab87cfddf14ee449911ad09c97d92319fa6d4cf681f1ea385e70a","mcp/server/creator-works-mcp.mjs":"43a6c327f31b5e6254c966efe2ecdd72139f8ef54205b83481b1cbbd311d9ee8","mcp/server/runtime/node.exe":"c6335d08331c23d68b9f2b18adb102002d76ef150b47248e954c507e0d033664","mcp/server/runtime/LICENSE":"8efdacdc1cfa3460aeb7fe98e3c54337b971d5da70e6eee292b73b981acb220c","mcp/server/runtime/VERSION":"98182b41c9ce3357797985cf12dc3b0124490ef88bc918a905373e7688e6aec9","mcp/server/unity-extension/Editor/BanterMCPBridge.cs":"4b946d41a673f42f28f4344dcd965630bcb00b9fcb63308af97202cc769dbe90","mcp/server/unity-extension/Editor/CreatorWorksMCPLogo.png":"f3f68baa0d887de92e6cf7aba8beae7ff8ea5c44b13444f018413041ade19ea7","mcp/server/LICENSE":"b1cfe8ff7191d3e9c6c6b0f832adcd2ebece8e6070ef72d2f7afc1c082fb757f","mcp/server/THIRD_PARTY_NOTICES.md":"d784cb1383f50d5687a384924df86809b5dfad57e2a3fa21b2f25811aed1abf4"}},"setup":{"executable":"setup/creator-project-setup.exe","version":"0.3.7","files":{"setup/creator-project-setup.exe":"13d9c014f539297479e6743ae3a1d4b4995a449ca6c1c5551df2ca96e2f6ef76"}}},"managedRouting":{"protocol":1,"files":{"routing/creator-hub-mcp-router.exe":"d31339624111ad95e898ab409b4bbb47fd38fa5ef9baa95b1a2b9f6efe701541","routing/router.json":"c1c6ae17f340d5c6e5284e100281cd313a44b168251f0834fe5dff0446c0c3f2","routing/router.minisig":"f5d5c01782e848f74908257582e475fab9c73151646bf846fdaae9251c429498","routing/runtime.json":"69405e32123050d87a2fc926bcb84d6e67d6779e8109efaba4414f284d872c6a","routing/runtime.minisig":"e22f8cfdc9f1c0e7493397aeaaee76ce374e7ee274cb32b84c3c606d3b4afcf4"}}},"installer":{"bytes":39063064,"sha256":"17b0e7112f1652af904c9494d5fcba163701fc2434ef496ee4c1aa994b1c144b"},"descriptor":{"bytes":503,"sha256":"ab3903f5d2fe3cb15fca3cd295835bdb3364f8f54f18b9cd49602f4fce4d8f4b"},"descriptorSignature":{"bytes":316,"sha256":"69046c6f66288142719d17f98db135d6634555febc61de3c5f76f6e8246e1db0"},"latest":{"bytes":673,"sha256":"1e956eb3a033627882a207294a9ecc803868cb4acc999bd6e2faf43d32101966"},"executable":{"bytes":20198912,"sha256":"bd17bf58e35377d2f2282d816ebb5fe4a5564a8f3b1db240673294ab3fb56f55"},"generation":"452296bd302541247d77480f59dfa0c0a412042c5a8b595e657f5cadb59d1de7","buildExitCode":0,"sourceUnchanged":true,"verificationReceiptSha256":"c2a43fa7f13f524c39badd6f63836bfc30b6badb3b84dbb31c01580a3a6908cd","privateRelease":{"id":492777369,"tag":"lab-windows-0201-29c0848","source":"29c084812520f274fed04aaf8f671c1b4fa9756a","assets":{"creator-hub-windows-x86_64.json":{"id":921416613,"bytes":503,"sha256":"ab3903f5d2fe3cb15fca3cd295835bdb3364f8f54f18b9cd49602f4fce4d8f4b"},"creator-hub-windows-x86_64.json.minisig":{"id":921416810,"bytes":316,"sha256":"69046c6f66288142719d17f98db135d6634555febc61de3c5f76f6e8246e1db0"},"Creator.Hub_0.2.1_x64-setup.exe":{"id":921416262,"bytes":39063064,"sha256":"17b0e7112f1652af904c9494d5fcba163701fc2434ef496ee4c1aa994b1c144b"},"latest.json":{"id":921417014,"bytes":673,"sha256":"1e956eb3a033627882a207294a9ecc803868cb4acc999bd6e2faf43d32101966"}}}});
const CASES = Object.freeze({ 'mcp-restore': ['mcp', 'true'], 'setup-restore': ['setup', 'true'], 'setup-no-restore': ['setup', 'false'] });
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const generation = module => hash(JSON.stringify({ executable: module.executable, version: module.version,
  files: Object.fromEntries(Object.entries(module.files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) }));
const RESOURCE_PATHS = Object.freeze([
  "mcp/creator-works-mcp-launcher.exe",
  "mcp/server/LICENSE",
  "mcp/server/THIRD_PARTY_NOTICES.md",
  "mcp/server/creator-works-mcp.mjs",
  "mcp/server/runtime/LICENSE",
  "mcp/server/runtime/VERSION",
  "mcp/server/runtime/node.exe",
  "mcp/server/unity-extension/Editor/BanterMCPBridge.cs",
  "mcp/server/unity-extension/Editor/CreatorWorksMCPLogo.png",
  "routing/creator-hub-mcp-router.exe",
  "routing/router.json",
  "routing/router.minisig",
  "routing/runtime.json",
  "routing/runtime.minisig",
  "setup/creator-project-setup.exe"
]);
const SUPERSEDED_SOURCES = Object.freeze(['930a2886b6872a08a4a25be4738a5a01a4e911d2',
  'b6c806254746563e81a6715231d7ef6dfa081fc1', '3bed5cc1881cb6c85ef67abd493c68c2ffdb71b3']);
function pin(value, label, max = 512 * 1024 * 1024) {
  assert.ok(value && Number.isSafeInteger(value.bytes) && value.bytes > 0 && value.bytes <= max, label);
  assert.match(value.sha256 || '', /^[a-f0-9]{64}$/, label);
}
function source(value) {
  assert.match(value?.commit || '', /^[a-f0-9]{40}$/); assert.match(value?.tree || '', /^[a-f0-9]{40}$/);
  assert.ok(!SUPERSEDED_SOURCES.includes(value.commit), 'Published18, old lab19 and withdrawn19 source cannot qualify');
}
function checkDraft(item, ids) {
  const release = item.privateRelease;
  assert.ok(release && Number.isSafeInteger(release.id) && release.id > 0);
  assert.equal(release.source, item.source.commit);
  assert.ok(typeof release.tag === 'string' && release.tag.length > 0);
  const assets = { [item.asset]: item.installer, 'creator-hub-windows-x86_64.json': item.descriptor,
    'creator-hub-windows-x86_64.json.minisig': item.descriptorSignature, 'latest.json': item.latest };
  assert.deepEqual(Object.keys(release.assets).sort(), Object.keys(assets).sort());
  for (const [name, expected] of Object.entries(assets)) {
    const { id, ...actual } = release.assets[name];
    assert.ok(Number.isSafeInteger(id) && id > 0 && !ids.has(id), 'Distinct private asset IDs required');
    assert.deepEqual(actual, expected, name);
    ids.add(id);
  }
}
function validateBindingShape(value) {
  assert.equal(value.schemaVersion, 1); assert.equal(value.enabled, true, 'Pending 0.2.0/0.2.1 pins: native admission refused');
  assert.equal(value.privateOnly, true); assert.equal(value.kind, KIND);
  assert.notEqual(value.target.installer.sha256,'3159591795b3be1208d65a1664e05fec8fb448ef481d73317a77e48f9f35192d');
  assert.notEqual(value.target.generation,'c02cda35b8a00dd7e636441755760b79b9a90463fad4cf12d70d91ef2b39979e');
  assert.equal(value.baseline.version, '0.2.0'); assert.equal(value.target.version, '0.2.1');
  assert.equal(value.baseline.asset, BASELINE_ASSET); assert.equal(value.target.asset, ASSET);
  assert.deepEqual(value.baseline, { ...REVIEWED_BASELINE, releaseId: 492237906, assetId: 919467921 },
    'Exact reviewed field-g baseline and draft required');
  const ids = new Set();
  for (const item of [value.baseline, value.target]) {
    source(item.source); pin(item.installer, 'installer'); pin(item.executable, 'executable');
    for (const key of ['descriptor', 'descriptorSignature', 'latest']) pin(item[key], key, key === 'descriptorSignature' ? 4096 : 32768);
    checkDraft(item, ids);
    assert.equal(item.buildExitCode, 0); assert.equal(item.sourceUnchanged, true);
    assert.match(item.verificationReceiptSha256 || '', /^[a-f0-9]{64}$/);
    const manifest = item.manifest;
    assert.equal(manifest?.schemaVersion, 1); assert.equal(manifest.platform, 'windows'); assert.equal(manifest.arch, 'x86_64');
    assert.deepEqual(Object.keys(manifest.modules).sort(), ['mcp', 'setup']);
    assert.equal(manifest.modules.mcp.executable, 'mcp/creator-works-mcp-launcher.exe');
    assert.equal(manifest.modules.setup.executable, 'setup/creator-project-setup.exe');
    assert.equal(manifest.modules.mcp.version, '2.7.12');
    assert.equal(manifest.modules.setup.version, '0.3.7');
    assert.equal(manifest.managedRouting.protocol, 1);
    const files = { ...manifest.modules.mcp.files, ...manifest.modules.setup.files, ...manifest.managedRouting.files };
    assert.deepEqual(Object.keys(files).sort(), RESOURCE_PATHS);
    assert.deepEqual(Object.keys(manifest.modules.mcp.files).sort(), RESOURCE_PATHS.filter(name => name.startsWith('mcp/')));
    assert.deepEqual(Object.keys(manifest.modules.setup.files).sort(), RESOURCE_PATHS.filter(name => name.startsWith('setup/')));
    assert.deepEqual(Object.keys(manifest.managedRouting.files).sort(), RESOURCE_PATHS.filter(name => name.startsWith('routing/')));
    for (const sha of Object.values(files)) assert.match(sha, /^[a-f0-9]{64}$/);
    assert.equal(item.generation, generation(manifest.modules.mcp));
  }
  assert.notEqual(value.baseline.source.commit, value.target.source.commit);
  assert.notEqual(value.baseline.source.tree, value.target.source.tree);
  assert.notEqual(value.baseline.installer.sha256, value.target.installer.sha256);
  assert.notEqual(value.baseline.executable.sha256, value.target.executable.sha256);
  assert.equal(value.baseline.releaseId, value.baseline.privateRelease.id);
  assert.equal(value.baseline.assetId, value.baseline.privateRelease.assets[BASELINE_ASSET].id);
  assert.notEqual(value.baseline.releaseId, value.target.privateRelease.id);
  assert.equal(value.target.privateRelease.tag, `lab-windows-0201-${value.target.source.commit.slice(0, 7)}`);
  assert.notEqual(value.baseline.verificationReceiptSha256, value.target.verificationReceiptSha256);
  assert.notEqual(value.baseline.generation, value.target.generation, 'A new MCP generation is required for this scenario');
  assert.notDeepEqual(value.baseline.manifest.modules.mcp.files, value.target.manifest.modules.mcp.files);
  assert.notEqual(value.baseline.manifest.managedRouting.files['routing/runtime.json'], value.target.manifest.managedRouting.files['routing/runtime.json']);
  assert.ok(REVIEWED_TARGET && EXPECTED_TARGET_SOURCE, 'Pending 0.2.1 target review');
  assert.deepEqual(value.target, REVIEWED_TARGET, 'Exact reviewed resource and asset set required');
  const q = value.fixtureQualification;
  assert.equal(q.kind, 'windows-0201-signed-project-scope'); assert.deepEqual(q.source, value.target.source);
  assert.equal(q.sha256, value.target.verificationReceiptSha256);
  for (const key of ['sourceReceiptSha256', 'buildReportSha256']) assert.match(q[key] || '', /^[a-f0-9]{64}$/, key);
  assert.equal(q.sourceUnchanged, true); assert.equal(q.buildExitCode, 0);
  assert.ok(Number.isSafeInteger(q.inputCount) && q.inputCount > 0); assert.equal(q.payloadFiles, 15);
  assert.equal(q.fixtureUsableForOutgoingTest, true);
  for (const key of ['productionSourceGuardException', 'productionApproval', 'outgoingNativeAccepted', 'published', 'releaseReady']) assert.equal(q[key], false, key);
}
function validateBinding(value = binding) {
  validateBindingShape(value);
  assert.deepEqual(value.target.source, EXPECTED_TARGET_SOURCE, 'Only reviewed 0.2.1 source is admitted');
  assert.deepEqual(value, binding, 'Only the exact independently reviewed checked-in binding is admitted');
}
function assertHost(env = process.env, platform = process.platform) {
  assert.equal(platform, 'win32');
  for (const [key, expected] of Object.entries({ GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows', RUNNER_ARCH: 'X64',
    GITHUB_REPOSITORY: 'BOBWORKS-XR/CREATOR-HUB', GITHUB_REPOSITORY_ID: '1364807512', GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_JOB: env.GITHUB_JOB === 'manual' ? 'manual' : 'acceptance', GITHUB_REF: 'refs/heads/codex/windows-0200-44a44c5-forward-g1',
    GITHUB_WORKFLOW_REF: 'BOBWORKS-XR/CREATOR-HUB/.github/workflows/windows-outgoing-019.yml@refs/heads/codex/windows-0200-44a44c5-forward-g1' })) assert.equal(env[key], expected, key);
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.match(env.GITHUB_SHA || '', /^[a-f0-9]{40}$/); assert.equal(env.EXPECTED_HARNESS_COMMIT, env.GITHUB_SHA);
  assert.ok(Object.hasOwn(CASES, env.CREATOR_OUTGOING_CASE));
  assert.deepEqual([env.CREATOR_OUTGOING_LAST_TOOL, env.CREATOR_OUTGOING_RESTORE], CASES[env.CREATOR_OUTGOING_CASE]);
  assert.equal(env.CREATOR_HOSTED_UPDATE_FIXTURE, undefined);
  validateBinding();
  assert.equal(env.CREATOR_OUTGOING_REVIEW_SHA256, hash(fs.readFileSync(path.join(__dirname, 'fixtures/private-028-0200-binding.json'))));
}
function assertAdmission(env = process.env, platform = process.platform) {
  assertHost(env, platform);
  for (const name of ['NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS', 'ALL_PROXY', 'NODE_OPTIONS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE']) assert.equal(env[name], undefined, name);
  const proxy = new URL(env.HTTPS_PROXY || '');
  assert.equal(proxy.protocol, 'http:'); assert.equal(proxy.hostname, '127.0.0.1');
  assert.ok(Number(proxy.port) > 0 && Number(proxy.port) <= 65535);
  assert.equal(proxy.username + proxy.password + proxy.search + proxy.hash, ''); assert.equal(proxy.pathname, '/');
  assert.equal(env.HTTP_PROXY, env.HTTPS_PROXY); assert.equal(env.NO_PROXY, '127.0.0.1,localhost,::1');
}
function configFor(directory) {
  validateBinding(); assert.ok(path.isAbsolute(directory));
  return { schemaVersion: 1, kind: KIND, sourceCommit: binding.target.source.commit,
    baseline: { version: '0.2.0', installer: binding.baseline.installer.sha256, exe: binding.baseline.executable.sha256 },
    targetVersion: '0.2.1', directory, pins: { descriptor: binding.target.descriptor.sha256,
      descriptorSignature: binding.target.descriptorSignature.sha256, installer: binding.target.installer.sha256,
      executable: binding.target.executable.sha256, manifest: binding.target.latest.sha256 },
    runtime: { baselineDescriptor: binding.baseline.manifest.managedRouting.files['routing/runtime.json'],
      targetDescriptor: binding.target.manifest.managedRouting.files['routing/runtime.json'] } };
}
function assertBound(config) { assert.deepEqual(config, configFor(config.directory)); }
function readConfig(file, env = process.env) {
  assert.ok(path.isAbsolute(file));
  const value = JSON.parse(feed.readBounded(file, 32768));
  assert.match(env.CREATOR_OUTGOING_CONFIG_SHA256 || '', /^[a-f0-9]{64}$/);
  assert.equal(hash(JSON.stringify(value)), env.CREATOR_OUTGOING_CONFIG_SHA256); assertBound(value); return value;
}
function loadContract(config, env = process.env) {
  assertBound(config); assert.equal(hash(JSON.stringify(config)), env.CREATOR_OUTGOING_CONFIG_SHA256);
  const read = (name, expected) => { const bytes = feed.readBounded(path.join(config.directory, name), expected.bytes);
    assert.equal(bytes.length, expected.bytes); assert.equal(hash(bytes), expected.sha256); return bytes; };
  read(BASELINE_ASSET, binding.baseline.installer);
  return feed.createDirectOutgoing019Contract({ targetVersion: config.targetVersion, baseline: config.baseline, pins: config.pins,
    descriptor: read(feed.DESCRIPTOR, binding.target.descriptor), descriptorSignature: read(`${feed.DESCRIPTOR}.minisig`, binding.target.descriptorSignature),
    installer: read(ASSET, binding.target.installer), manifest: read('latest.json', binding.target.latest) });
}
function readHash(file, expected, relativePath = path.basename(file)) {
  let stat, bytes;
  try {
    stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink());
    bytes = feed.readBounded(file, 512 * 1024 * 1024);
    assert.equal(hash(bytes), expected, relativePath);
  } catch (error) {
    error.resourceDiagnostic = { relativePath, absolutePath: file, expectedSha256: expected,
      lstat: stat ? { isFile: stat.isFile(), isDirectory: stat.isDirectory(), isSymbolicLink: stat.isSymbolicLink(), size: stat.size, mtimeMs: stat.mtimeMs } : null,
      actualSha256: bytes ? hash(bytes) : null, hashAvailable: Boolean(bytes), code: error.code || null };
    error.message = `${relativePath}: ${error.message}`;
    throw error;
  }
}
function itemFor(version) { assert.ok(['0.2.0', '0.2.1'].includes(version)); return version === '0.2.0' ? binding.baseline : binding.target; }
function assertInstalledResources(directory, version) {
  const item = itemFor(version); readHash(path.join(directory, 'creator-hub.exe'), item.executable.sha256, 'creator-hub.exe');
  const files = { ...item.manifest.modules.mcp.files, ...item.manifest.modules.setup.files, ...item.manifest.managedRouting.files };
  for (const [name, sha] of Object.entries(files)) readHash(path.join(directory, 'modules', name), sha, `modules/${name}`);
}
function managedLocations(local, version, home) {
  itemFor(version);
  assert.ok(path.win32.isAbsolute(local), 'Explicit Windows LocalAppData required');
  assert.ok(path.win32.isAbsolute(home || ''), 'Explicit Windows home required; no AppData fallback');
  const base = path.join(home, '.creator-hub');
  const root = path.join(base, 'mcp-route-v1/windows-x86_64');
  const router = 'router-v2';
  return { base, root, router, active: path.join(root, 'active.json'),
    command: path.join(root, router, 'creator-hub-mcp-router.exe'),
    payload: path.join(base, 'runtime-generations/windows-x86_64', itemFor(version).generation) };
}
function assertGenerationProcess(image, local, version, home) {
  const expected = path.join(managedLocations(local, version, home).payload, 'mcp/server/runtime/node.exe');
  assert.equal(path.win32.normalize(image).toLowerCase(), path.win32.normalize(expected).toLowerCase());
  readHash(expected, itemFor(version).manifest.modules.mcp.files['mcp/server/runtime/node.exe']);
}
function assertActiveResources(local, version, value, current = true, home) {
  const item = itemFor(version), locations = managedLocations(local, version, home), root = locations.root;
  const files = item.manifest.managedRouting.files;
  assert.deepEqual(value, { schemaVersion: 1, descriptorSha256: files['routing/runtime.json'], generation: item.generation });
  for (const name of ['runtime.json', 'runtime.minisig']) readHash(path.join(root, 'descriptors', value.descriptorSha256, name), files[`routing/${name}`]);
  for (const name of ['router.json', 'router.minisig', 'creator-hub-mcp-router.exe'])
    readHash(path.join(root, locations.router, name), binding.baseline.manifest.managedRouting.files[`routing/${name}`]);
  const identity = JSON.parse(feed.readBounded(path.join(root, locations.router, 'router.json'), 32768));
  assert.deepEqual(identity, { schemaVersion: 1, product: 'com.creatorworks.hub.mcp-router',
    platform: 'windows', arch: 'x86_64', protocol: 1,
    storeBinding: 2, sha256: binding.baseline.manifest.managedRouting.files['routing/creator-hub-mcp-router.exe'] });
  for (const [name, sha] of Object.entries(item.manifest.modules.mcp.files)) readHash(path.join(locations.payload, name), sha);
  if (current) assert.deepEqual(JSON.parse(feed.readBounded(path.join(root, 'active.json'), 4096)), value);
}
function assertFreshConnection(held, fresh, profile) {
  assert.equal(held.length, 2); assert.equal(fresh.length, 2);
  for (const row of [...held, ...fresh]) {
    assert.ok(Number.isSafeInteger(row.pid) && row.pid > 0);
    assert.match(row.startTicks, /^[0-9]+$/); assert.ok(BigInt(row.startTicks) > 0n);
    assert.equal(row.kernelIdentityVerified, true);
  }
  assert.equal(new Set([...held, ...fresh].map(row => row.pid)).size, 4, 'Genuinely new router and runtime required');
  for (const rows of [held, fresh]) assert.equal(rows[1].parentPid, rows[0].pid);
  const normalize = image => path.win32.normalize(image).toLowerCase();
  assert.ok(profile && profile.local && profile.home, 'Explicit old/new profile roots required');
  for (const [rows, version] of [[held, '0.2.0'], [fresh, '0.2.1']]) {
    const locations = managedLocations(profile.local, version, profile.home);
    assert.equal(normalize(rows[0].image), normalize(locations.command), 'Exact version-bound router required');
    assert.equal(normalize(rows[1].image), normalize(path.join(locations.payload, 'mcp/server/runtime/node.exe')),
      'Exact version-bound generation required');
  }
}
module.exports = { managedLocations, EXPECTED_TARGET_SOURCE, assertFreshConnection, KIND, ASSET, BASELINE_ASSET, CASES, binding, hash, generation, RESOURCE_PATHS, validateBindingShape, validateBinding, assertHost, assertAdmission,
  configFor, assertBound, readConfig, loadContract, assertInstalledResources, assertGenerationProcess, assertActiveResources,
  readHash, readBounded: feed.readBounded, LIMITS: feed.LIMITS, assertRunner: assertHost, startLabProxy: feed.startLabProxy };
