'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const lab = require('./self-update-outgoing-019-feed.cjs');

const kind = 'direct-outgoing-0200-0201';
const prefix = '/BOBWORKS-XR/CREATOR-HUB/releases/download/v0.2.1/';
const asset = 'Creator.Hub_0.2.1_x64-setup.exe';
const hash = data => createHash('sha256').update(data).digest('hex');
const encode = value => Buffer.from(JSON.stringify(value));
const create = lab.createDirectOutgoing019Contract;

// Unsigned in-memory envelopes. No executable, socket, certificate or native runner.
function fixture() {
  const baseline = { version: '0.2.0',
    installer: '0d6723d4c348440c21e62f1a72df6f807ece018b866cd6454b67cb5cdb08437d',
    exe: '5dd596c70b84c98f2a8ed73cd2708ef59b625852685f4d7e8cccfe82bce837f4' };
  const installer = Buffer.from('not an installer'), executable = hash('not a PE');
  const descriptorSignature = Buffer.from('untrusted comment: descriptor fixture\n');
  const descriptor = encode({ schemaVersion: 1, appId: 'creator-hub', version: '0.2.1',
    platform: 'windows', architecture: 'x86_64', packageType: 'nsis', assetName: asset,
    byteLength: installer.length, sha256: hash(installer), executableSha256: executable,
    identityProtocol: 0, lifecycleProtocol: 0, installerProtocol: 1, minHubVersion: '0.1.19' });
  const manifest = encode({ version: '0.2.1', platforms: { 'windows-x86_64': {
    url: 'https://github.com' + prefix + asset,
    signature: Buffer.from('untrusted comment: manifest fixture\n').toString('base64') } } });
  return { targetVersion: '0.2.1', baseline, descriptor, descriptorSignature, installer, manifest,
    pins: { executable, descriptor: hash(descriptor), descriptorSignature: hash(descriptorSignature),
      installer: hash(installer), manifest: hash(manifest) } };
}

function request(contract, state, host, url, overrides = {}, finish = true) {
  const res = new EventEmitter();
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers; };
  res.end = data => { res.bytes = data; res.emit(finish ? 'finish' : 'close'); };
  lab.requestHandler(contract, state)({ method: 'GET', headers: { host }, rawHeaders: ['Host', host],
    socket: { labHost: host }, url, ...overrides }, res);
  return res;
}

test('only field G to the private 0.2.1 fixture; reject relabelled bytes and stale pins', () => {
  for (const change of [
    f => { f.baseline.version = '0.1.28'; }, f => { f.targetVersion = '0.2.0'; },
    f => { f.baseline.installer = hash('other G'); }, f => { f.baseline.exe = hash('other PE'); },
    f => { f.pins.executable = f.baseline.exe; }, f => { f.pins.installer = f.baseline.installer; },
    ...['descriptor', 'descriptorSignature', 'installer', 'manifest'].map(k => f => f[k].fill(0)),
  ]) {
    const f = fixture(); change(f); assert.throws(() => create(f));
  }
  for (const patch of [{ version: '0.2.0' }, { assetName: 'Creator.Hub_0.2.0_x64-setup.exe' },
    { minHubVersion: '0.2.0' }, { identityProtocol: 1 }, { lifecycleProtocol: 1 }, { installerProtocol: 0 }]) {
    const f = fixture();
    f.descriptor = encode({ ...JSON.parse(f.descriptor), ...patch }); f.pins.descriptor = hash(f.descriptor);
    assert.throws(() => create(f));
  }
  const f = fixture(), manifest = JSON.parse(f.manifest);
  manifest.platforms['windows-x86_64'].url += '?other=1';
  f.manifest = encode(manifest); f.pins.manifest = hash(f.manifest);
  assert.throws(() => create(f), /Manifest URL/);
});

test('five immutable local responses, no baseline download, and only finished installer sends count', () => {
  const f = fixture(), c = create(f), state = lab.newState();
  assert.deepEqual(c.actualScope, { kind, privateOnly: true, acceptanceOnly: true, labDiscovery: true,
    publicDiscovery: false, productAcceptance: false, liveAiAcceptance: false, releaseReady: false });
  assert.ok(Object.isFrozen(c.actualScope) && Object.isFrozen(c.baseline));
  const names = [lab.DESCRIPTOR, lab.DESCRIPTOR + '.minisig', asset, 'latest.json'];
  assert.deepEqual(c.routes.map(r => [r.host, r.path]), [
    ['api.github.com', '/repos/BOBWORKS-XR/CREATOR-HUB/releases?per_page=10'],
    ...names.map(name => ['github.com', prefix + name])]);
  const index = request(c, state, 'api.github.com', lab.FEED_PATH);
  assert.deepEqual(JSON.parse(index.bytes), [{ tag_name: 'v0.2.1', draft: false, prerelease: false,
    assets: names.map(name => ({ name })) }]);
  f.installer.fill(0);
  request(c, state, 'github.com', prefix + asset, {}, false);
  assert.equal(lab.labReport(c, state).installerResponseCount, 0);
  assert.equal(lab.labReport(c, state).servedInstallerSha256, null);
  assert.equal(lab.labReport(c, state).requests.length, 1);
  for (const [i, key] of ['descriptor', 'descriptorSignature', 'installer', 'manifest'].entries()) {
    const res = request(c, state, 'github.com', prefix + names[i]);
    assert.equal(res.status, 200); assert.equal(hash(res.bytes), f.pins[key]);
    assert.equal(res.headers['Content-Length'], String(res.bytes.length));
    assert.equal(res.headers['Cache-Control'], 'no-store'); assert.equal(res.headers.Location, undefined);
  }
  const report = lab.labReport(c, state);
  assert.deepEqual(report.requests, c.routes); assert.equal(report.installerResponseCount, 1);
  assert.equal(report.servedInstallerSha256, f.pins.installer);
  assert.equal(report.publicDiscovery, false); assert.equal(report.nativeAcceptanceTested, false);
  request(c, state, 'github.com', prefix + asset);
  assert.equal(lab.labReport(c, state).installerResponseCount, 2);
  assert.equal(lab.labReport(c, state).requests.length, 5);
});

test('private transport refuses aliases, foreign traffic, credentials and historical discovery overrides', () => {
  const c = create(fixture()), state = lab.newState(), host = 'github.com';
  for (const url of [prefix.replace('v0.2.1', 'v0.2.0') + 'Creator.Hub_0.2.0_x64-setup.exe',
    prefix + '../' + asset, prefix + asset + '?detail=not-for-report', '/releases/492237906']) {
    assert.equal(request(c, state, host, url).status, 404);
  }
  assert.equal(request(c, state, 'elsewhere.invalid', prefix + asset).status, 421);
  assert.equal(request(c, state, host, prefix + asset, { method: 'POST' }).status, 405);
  assert.equal(request(c, state, host, prefix + asset, { headers: { host, authorization: 'not-for-report' } }).status, 400);
  assert.throws(() => lab.bindSigned012EmptyDiscovery(c, { CREATOR_PUBLIC12_R2_EMPTY_DISCOVERY: '1' }));
  const report = lab.labReport(c, state);
  assert.deepEqual(report.requests, []); assert.equal(report.installerResponseCount, 0);
  assert.doesNotMatch(JSON.stringify(report), /not-for-report|elsewhere\.invalid/);
});

test('mock server has only a loopback listener, no relay, and closes once', async t => {
  const c = create(fixture()), listeners = [], servers = [];
  let closed = 0;
  const transport = {
    http: { createServer(options, handler) {
      const server = new EventEmitter();
      server.on('request', handler);
      server.listen = (port, host, done) => { listeners.push({ port, host }); done(); };
      server.address = () => ({ port: 43210 });
      server.close = done => { closed++; done(); };
      servers.push(server);
      return server;
    } },
    tls: { createSecureContext: options => { assert.equal(options.minVersion, 'TLSv1.2'); return {}; } },
  };
  const params = { pfx: Buffer.from('mock'), passphrase: '' };
  await assert.rejects(lab.startLabProxy(c, params, {}, transport), /disposable/);
  const proxy = await lab.startLabProxy(c, params, {
    GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows',
  }, transport);
  t.after(() => proxy.close());
  assert.deepEqual(listeners, [{ port: 0, host: '127.0.0.1' }]);
  assert.equal(proxy.proxyUrl, 'http://127.0.0.1:43210');
  const outer = servers[1];
  let refused = false;
  outer.emit('connection', { remoteAddress: '192.0.2.1', destroy: () => { refused = true; } });
  assert.equal(refused, true);
  const authority = 'elsewhere.invalid:443';
  let reply;
  outer.emit('connect', { url: authority, headers: { host: authority }, rawHeaders: ['Host', authority] },
    { end: data => { reply = data; } }, Buffer.alloc(0));
  assert.match(reply, /^HTTP\/1\.1 400 Rejected/);
  assert.equal(proxy.report().rejectedRequestCount, 1);
  assert.deepEqual(proxy.report().requests, []);
  await proxy.close(); await proxy.close();
  assert.equal(closed, 1);
});

const lifecycle = fs.readFileSync(path.join(__dirname, 'native-self-update-outgoing-019.ps1'), 'utf8');
const bootstrap = name => new vm.Script(lifecycle.split('$' + name + " = @'")[1].split("\n'@")[0]);

test('embedded validation passes both pin pairs and refuses mixed modes and directories before serving', async () => {
  const script = bootstrap('proxyBootstrap'), f = fixture(), contract = create(f);
  const config = { kind, directory: 'C:/fixture/data' };
  async function validate({ input = config, privateOnly = true, result = contract } = {}) {
    const output = [], errors = [];
    const runner = { argv: ['node', 'mock-target', 'C:/fixture/runner-config.json', 'validate'],
      env: { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows' },
      stderr: { write: msg => errors.push(msg) } };
    const target = { assertRunner: () => lab.assertRunner(runner.env), binding: { privateOnly },
      LIMITS: lab.LIMITS, readBounded: () => encode(input), loadContract: () => result };
    await script.runInNewContext({ TextDecoder, process: runner, console: { log: row => output.push(JSON.parse(row)) },
      require: name => { if (name === 'node:path') return path.win32; assert.equal(name, 'mock-target'); return target; } });
    return { output, errors, code: runner.exitCode };
  }
  assert.deepEqual(await validate(), { output: [{ kind: 'lab-contract-validated', targetVersion: '0.2.1',
    installerSha256: f.pins.installer, executableSha256: f.pins.executable,
    baselineVersion: '0.2.0', baselineInstallerSha256: f.baseline.installer, baselineExecutableSha256: f.baseline.exe }],
    errors: [], code: undefined });
  for (const change of [{ privateOnly: false }, { input: { ...config, kind: 'direct-outgoing-028-0200' } },
    { input: { ...config, directory: 'C:/other/data' } }, { result: { ...contract, routes: [] } },
    { result: { ...contract, actualScope: { ...contract.actualScope, publicDiscovery: true } } }]) {
    assert.deepEqual(await validate(change), { output: [], errors: ['Lab adapter refused or failed.\n'], code: 1 });
  }
});

test('native lifecycle stays confined to the reviewed workflow, staged G, pinned feed and owned cleanup', () => {
  bootstrap('driverBootstrap'); // Syntax only. No PowerShell or driver invocation.
  for (const text of [
    "if (-not $Outgoing019 -or $Incoming016", "$env:GITHUB_JOB -cne 'acceptance'",
    "$env:GITHUB_EVENT_NAME -cne 'workflow_dispatch'", "$env:EXPECTED_HARNESS_COMMIT -cne $env:GITHUB_SHA",
    "$env:GITHUB_REF -cne 'refs/heads/codex/windows-0200-44a44c5-forward-g1'",
    "data\\Creator.Hub_0.2.0_x64-setup.exe", "$baselineItem.Length -ne 39062260", "runner-config.json",
    "$validated.baselineVersion -cne '0.2.0'", "$validated.targetVersion -cne '0.2.1'",
    "exact-direct0200-to-qualified0201-acceptance-fixture-lab-only", "if ($Outgoing019) { '" + kind + "' }",
    "$proxy.ExitCode -ne 0", "$feedResult.servedRouteCount -ne 5", "$feedResult.installerResponseCount -lt 1",
    "$feedResult.servedInstallerSha256 -cne $validated.installerSha256", "privateOnly=$true", "publicDiscovery=$false",
    "Remove-LabRoot $rootStore $publicRoot", "Stop-LabProcess $record", "$watcher.ExitCode -ne 0",
    "if ($failed -or -not $cleanupVerified) { exit 1 }",
  ]) assert.ok(lifecycle.includes(text), text);
  assert.doesNotMatch(lifecycle, /0\.1\.28|direct-outgoing-028-0200|publicDiscovery=\$true|releaseReady=\$true/);
});
