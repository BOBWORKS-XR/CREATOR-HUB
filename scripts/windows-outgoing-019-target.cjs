'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const feed = require('./self-update-outgoing-019-feed.cjs');
const binding = require('./fixtures/private-028-0200-binding.json');
const KIND = 'direct-outgoing-028-0200';
const ASSET = 'Creator.Hub_0.2.0_x64-setup.exe';
const BASELINE_ASSET = 'Creator.Hub_0.1.28_x64-setup.exe';
const EXPECTED_TARGET_SOURCE = Object.freeze({"commit":"dbc077bdfdb129d989bc872c25bb9ce66c0c0f2d","tree":"9af0614ccc78707c31677230494c9af442712e51"});
const REVIEWED_TARGET = Object.freeze({"source":{"commit":"dbc077bdfdb129d989bc872c25bb9ce66c0c0f2d","tree":"9af0614ccc78707c31677230494c9af442712e51"},"version":"0.2.0","asset":"Creator.Hub_0.2.0_x64-setup.exe","manifest":{"schemaVersion":1,"platform":"windows","arch":"x86_64","modules":{"mcp":{"executable":"mcp/creator-works-mcp-launcher.exe","version":"2.7.12","files":{"mcp/creator-works-mcp-launcher.exe":"1bec27e7c95bceeeee40a537671b62e463b16b02864d6aabdbd3bc9a3551a128","mcp/server/creator-works-mcp.mjs":"0c196c0982b76eefc1a2f9526287f3f5194d774b6f12a6c2b0a7a25115705158","mcp/server/runtime/node.exe":"c6335d08331c23d68b9f2b18adb102002d76ef150b47248e954c507e0d033664","mcp/server/runtime/LICENSE":"8efdacdc1cfa3460aeb7fe98e3c54337b971d5da70e6eee292b73b981acb220c","mcp/server/runtime/VERSION":"98182b41c9ce3357797985cf12dc3b0124490ef88bc918a905373e7688e6aec9","mcp/server/unity-extension/Editor/BanterMCPBridge.cs":"4b946d41a673f42f28f4344dcd965630bcb00b9fcb63308af97202cc769dbe90","mcp/server/unity-extension/Editor/CreatorWorksMCPLogo.png":"f3f68baa0d887de92e6cf7aba8beae7ff8ea5c44b13444f018413041ade19ea7","mcp/server/LICENSE":"b1cfe8ff7191d3e9c6c6b0f832adcd2ebece8e6070ef72d2f7afc1c082fb757f","mcp/server/THIRD_PARTY_NOTICES.md":"d784cb1383f50d5687a384924df86809b5dfad57e2a3fa21b2f25811aed1abf4"}},"setup":{"executable":"setup/creator-project-setup.exe","version":"0.3.7","files":{"setup/creator-project-setup.exe":"db906eaaad4836c4039fa06feef4719a436c09a1ca0a28f1e444404af6dfd24c"}}},"managedRouting":{"protocol":1,"files":{"routing/creator-hub-mcp-router.exe":"98c48fefc592d1045ac6832ad6fb56bb64f89fc09a984686715a70affaaa7f85","routing/router.json":"92919761cdb9254f0d016e1ff9f2c3d5e9d2bf21aef48804447fd2b517b8cc5b","routing/router.minisig":"3334549088cdb01e035597210fa515d2874b4dbd3a3967f0b6409d275bd92c27","routing/runtime.json":"9eb0760ba55e1356481c5239d108831838b0e176fd1d1e6a966deb246dbd71c7","routing/runtime.minisig":"6598cb296f30e66733e6e3daf96645239371c937cc8593761ab9dcad299d85ec"}}},"installer":{"bytes":39046007,"sha256":"dab72818964ca84abb71d83785058d2da3ef1fc1913cc926e006cd8c0aada285"},"descriptor":{"bytes":503,"sha256":"a42ba243a79054003206ff4b31cea60666d1a08c89a4cc5880ad3b9eaeb7956f"},"descriptorSignature":{"bytes":316,"sha256":"dc28f3206562fd0e84092893f7a14c4f3c4000e3cf9bd8d2cd4d09fffe91dbdb"},"latest":{"bytes":673,"sha256":"e8f4794d77594c393661624fb7157a66d2e8adea0c45ac91dce505fcab2118f6"},"executable":{"bytes":20163584,"sha256":"09a8397d11e86cdcb858249773a4bf71f2d9ee7814da2e221c55ed1fc965ea63"},"generation":"d24fe9f79f8755502b3921a9315be6eb61bbeed5f4b980c34672861d2ccedba8","buildExitCode":0,"sourceUnchanged":true,"verificationReceiptSha256":"fc18a9fbca3d3932ae660f5cd50e7fe17bd7688fb3e43f6ed6d771fb827431c7","privateRelease":{"id":479780207,"tag":"lab-windows-0200-dbc077b","source":"dbc077bdfdb129d989bc872c25bb9ce66c0c0f2d","assets":{"creator-hub-windows-x86_64.json":{"id":871532212,"bytes":503,"sha256":"a42ba243a79054003206ff4b31cea60666d1a08c89a4cc5880ad3b9eaeb7956f"},"creator-hub-windows-x86_64.json.minisig":{"id":871532382,"bytes":316,"sha256":"dc28f3206562fd0e84092893f7a14c4f3c4000e3cf9bd8d2cd4d09fffe91dbdb"},"Creator.Hub_0.2.0_x64-setup.exe":{"id":871531816,"bytes":39046007,"sha256":"dab72818964ca84abb71d83785058d2da3ef1fc1913cc926e006cd8c0aada285"},"latest.json":{"id":871532554,"bytes":673,"sha256":"e8f4794d77594c393661624fb7157a66d2e8adea0c45ac91dce505fcab2118f6"}}}}); // Full independently reviewed target including manifest and draft pins.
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
function validateBindingShape(value) {
  assert.equal(value.schemaVersion, 1); assert.equal(value.enabled, true, 'Pending 0.1.28/0.2.0 pins: native admission refused');
  assert.equal(value.privateOnly, true); assert.equal(value.kind, KIND);
  assert.notEqual(value.target.installer.sha256,'3159591795b3be1208d65a1664e05fec8fb448ef481d73317a77e48f9f35192d');
  assert.notEqual(value.target.generation,'c02cda35b8a00dd7e636441755760b79b9a90463fad4cf12d70d91ef2b39979e');
  assert.equal(value.baseline.version, '0.1.28'); assert.equal(value.target.version, '0.2.0');
  assert.equal(value.baseline.asset, BASELINE_ASSET); assert.equal(value.target.asset, ASSET);
  assert.equal(value.baseline.releaseId,459784740); assert.equal(value.baseline.assetId,797228771);
  assert.equal(value.baseline.installer.sha256,'1cb612c8cff49950004d0c429cf4b4ddb9adf2e2821ab72e31e8351490cad1b1');
  assert.equal(value.baseline.executable.sha256,'0d0dac1967c65c1f0ba1373949122596825751e87a9a2c27030794d89a6856f8');
  assert.equal(value.baseline.verificationReceiptSha256,'84ef51ace83dfe9c679a361d8dabdbee2b6820e2fd7388b12ba9209f3981be42');
  for (const item of [value.baseline, value.target]) {
    source(item.source); pin(item.installer, 'installer'); pin(item.executable, 'executable');
    assert.equal(item.buildExitCode, 0); assert.equal(item.sourceUnchanged, true);
    assert.match(item.verificationReceiptSha256 || '', /^[a-f0-9]{64}$/);
    const manifest = item.manifest;
    assert.equal(manifest?.schemaVersion, 1); assert.equal(manifest.platform, 'windows'); assert.equal(manifest.arch, 'x86_64');
    assert.deepEqual(Object.keys(manifest.modules).sort(), ['mcp', 'setup']);
    assert.equal(manifest.modules.mcp.executable, 'mcp/creator-works-mcp-launcher.exe');
    assert.equal(manifest.modules.setup.executable, 'setup/creator-project-setup.exe');
    assert.match(manifest.modules.mcp.version, /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/);
    assert.match(manifest.modules.setup.version, /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/);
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
  assert.equal(value.target.generation, generation(value.target.manifest.modules.mcp));
  assert.notEqual(value.baseline.generation,value.target.generation);
  const a=value.baseline.manifest.modules.mcp.files,b=value.target.manifest.modules.mcp.files;
  assert.ok(REVIEWED_TARGET && EXPECTED_TARGET_SOURCE, 'Pending 0.2.0 target review');
  assert.deepEqual(value.target, REVIEWED_TARGET, 'Exact reviewed resource and asset set required');
  assert.notDeepEqual(a, b, 'A new MCP generation is required for this scenario');
  assert.notEqual(value.baseline.manifest.managedRouting.files['routing/runtime.json'],value.target.manifest.managedRouting.files['routing/runtime.json']);
  assert.equal(value.baseline.manifest.modules.setup.version, '0.3.7');
  assert.equal(value.target.manifest.modules.mcp.version, REVIEWED_TARGET.manifest.modules.mcp.version);
  assert.equal(value.baseline.manifest.modules.mcp.version, '2.7.11');
  for (const key of ['releaseId', 'assetId']) assert.ok(Number.isSafeInteger(value.baseline[key]) && value.baseline[key] > 0);
  for (const key of ['descriptor', 'descriptorSignature', 'latest']) pin(value.target[key], key, key === 'descriptorSignature' ? 4096 : 32768);
  const release = value.target.privateRelease;
  assert.ok(release && Number.isSafeInteger(release.id) && release.id > 0);
  assert.notEqual(value.baseline.releaseId, release.id);
  assert.equal(release.source, value.target.source.commit);
  assert.equal(release.tag, REVIEWED_TARGET.privateRelease.tag);
  const assetPins = { [ASSET]: value.target.installer, 'creator-hub-windows-x86_64.json': value.target.descriptor,
    'creator-hub-windows-x86_64.json.minisig': value.target.descriptorSignature, 'latest.json': value.target.latest };
  assert.deepEqual(Object.keys(release.assets).sort(), Object.keys(assetPins).sort());
  const ids = [value.baseline.assetId];
  for (const [name, expected] of Object.entries(assetPins)) {
    const actual = release.assets[name]; assert.ok(Number.isSafeInteger(actual.id) && actual.id > 0);
    assert.deepEqual({ bytes: actual.bytes, sha256: actual.sha256 }, expected); ids.push(actual.id);
  }
  assert.equal(new Set(ids).size, ids.length);
  const q = value.fixtureQualification;
  assert.equal(q.kind, 'windows-0200-signed-project-scope'); assert.deepEqual(q.source, value.target.source);
  assert.equal(q.sha256, value.target.verificationReceiptSha256);
  assert.equal(q.sourceUnchanged, true); assert.equal(q.buildExitCode, 0);
  assert.ok(Number.isSafeInteger(q.inputCount) && q.inputCount > 0); assert.equal(q.payloadFiles, 15);
  assert.equal(q.fixtureUsableForOutgoingTest, true);
  for (const key of ['productionSourceGuardException', 'productionApproval', 'outgoingNativeAccepted', 'published', 'releaseReady']) assert.equal(q[key], false, key);
}
function validateBinding(value = binding) {
  validateBindingShape(value);
  assert.deepEqual(value.target.source, EXPECTED_TARGET_SOURCE, 'Only reviewed 0.2.0 source is admitted');
  assert.deepEqual(value, binding, 'Only the exact independently reviewed checked-in binding is admitted');
}
function assertHost(env = process.env, platform = process.platform) {
  assert.equal(platform, 'win32');
  for (const [key, expected] of Object.entries({ GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows', RUNNER_ARCH: 'X64',
    GITHUB_REPOSITORY: 'BOBWORKS-XR/CREATOR-HUB', GITHUB_REPOSITORY_ID: '1364807512', GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_JOB: env.GITHUB_JOB === 'manual' ? 'manual' : 'acceptance', GITHUB_REF: 'refs/heads/codex/windows-0200-dbc077b-acceptance-r1',
    GITHUB_WORKFLOW_REF: 'BOBWORKS-XR/CREATOR-HUB/.github/workflows/windows-outgoing-019.yml@refs/heads/codex/windows-0200-dbc077b-acceptance-r1' })) assert.equal(env[key], expected, key);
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
    baseline: { version: '0.1.28', installer: binding.baseline.installer.sha256, exe: binding.baseline.executable.sha256 },
    targetVersion: '0.2.0', directory, pins: { descriptor: binding.target.descriptor.sha256,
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
function itemFor(version) { assert.ok(['0.1.28', '0.2.0'].includes(version)); return version === '0.1.28' ? binding.baseline : binding.target; }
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
  for (const [rows, version] of [[held, '0.1.28'], [fresh, '0.2.0']]) {
    const locations = managedLocations(profile.local, version, profile.home);
    assert.equal(normalize(rows[0].image), normalize(locations.command), 'Exact version-bound router required');
    assert.equal(normalize(rows[1].image), normalize(path.join(locations.payload, 'mcp/server/runtime/node.exe')),
      'Exact version-bound generation required');
  }
}
module.exports = { managedLocations, EXPECTED_TARGET_SOURCE, assertFreshConnection, KIND, ASSET, BASELINE_ASSET, CASES, binding, hash, generation, RESOURCE_PATHS, validateBindingShape, validateBinding, assertHost, assertAdmission,
  configFor, assertBound, readConfig, loadContract, assertInstalledResources, assertGenerationProcess, assertActiveResources,
  readHash, readBounded: feed.readBounded, LIMITS: feed.LIMITS, assertRunner: assertHost, startLabProxy: feed.startLabProxy };
