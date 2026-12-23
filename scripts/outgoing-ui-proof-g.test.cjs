'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const ui = require('./outgoing-ui-proof-g.cjs');
const direct = require('./native-outgoing-direct-019.cjs');
const retention = require('./sdk-retention-023.cjs');
const { verifySdkRegistryDenial } = require('./sdk-registry-denial-023.cjs');

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const payload = Buffer.from('in-memory fixture, not an installer');
const binding = { privateOnly: true, baseline: { version: '0.2.0' },
  target: { version: '0.2.1', installer: { bytes: payload.length, sha256: hash(payload) } } };
const local = 'C:/Fixture/Local';
const hub = path.win32.join(local, 'Creator Hub/creator-hub.exe');
const lanes = [['mcp', true, 'core,banter'], ['setup', true, 'read'], ['setup', false, 'all']];
const driverSource = fs.readFileSync(path.join(__dirname, 'windows-outgoing-019-driver.cjs'), 'utf8');

// Load only the exported functions. No target, profile, process, CDP or installer.
function driverExports() {
  const module = { exports: {} };
  const imports = { 'node:assert/strict': assert, 'node:path': path, 'node:fs': {}, 'node:child_process': {},
    './windows-outgoing-019-target.cjs': {}, './native-outgoing-direct-019.cjs': direct,
    './outgoing-ui-proof-g.cjs': ui };
  compileFunction(driverSource, ['module', 'require', '__dirname', 'process'])(module, name => {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  }, __dirname, { env: {} });
  return module.exports;
}

// Run the actual browser callbacks against an isolated, minimal document.
function fixture() {
  const header = { hidden: true };
  const rect = () => ({ top: 5, left: 10, width: 120, height: 24, right: 130, bottom: 29 });
  const toast = { textContent: '', getBoundingClientRect: rect };
  const current = { dataset: { view: 'hub' } };
  let click, notify;
  const button = { id: 'hub-update-button', innerText: 'Install update', disabled: true, parentElement: header,
    matches: s => s === 'button:enabled' && !button.disabled, getBoundingClientRect: rect,
    contains: node => node === button, click: () => click({ target: { closest: () => button } }) };
  const fields = { '#feature-setup [data-field="name"]': 'Direct Hub navigation retains this unsaved draft',
    '#feature-mcp [data-field="project"]': '' };
  const ids = { 'header-update': header, 'hub-update-button': button, 'update-toast': toast,
    'check-updates': { disabled: false }, 'preview-channel': { checked: false }, 'auto-download': { checked: true },
    'hub-update-status': { textContent: 'Version 0.2.1 has been downloaded.' } };
  const state = { visibleActions: 1, bytes: payload, renderedButton: button, reads: 0,
    status: { currentVersion: '0.2.0', availableVersion: '0.2.1', downloaded: true, installBlocked: null, warning: null } };
  const feature = { getAttribute: () => 'false', querySelector: () => ({ textContent: 'Ready' }) };
  const context = {
    document: {
      getElementById: name => ids[name],
      addEventListener(type, fn, capture) { assert.equal(type, 'click'); assert.equal(capture, true); click = fn; },
      querySelector: key => ({ '#suite-menu [aria-current="page"]': current,
        '#header-update > #hub-update-button': state.renderedButton, '.footer-version': { innerText: '0.2.0' },
        '#feature-mcp': feature, '#feature-setup': feature }[key]),
      querySelectorAll: key => [ids[key.slice(1)]], elementFromPoint: () => button,
    },
    window: { CreatorHubNative: { invoke(command, args) {
      assert.equal(command, 'hub_update_status');
      assert.deepEqual(args, { online: false, preview: false });
      return { ...state.status };
    } } },
    navigator: { onLine: true }, getComputedStyle: () => ({ visibility: 'visible' }),
    innerWidth: 800, innerHeight: 600,
    MutationObserver: class {
      constructor(fn) { notify = fn; }
      observe(node) { assert.equal(node, toast); }
      disconnect() { notify = null; }
    },
  };
  const evaluate = (fn, arg) => compileFunction('return (' + fn.toString() + ')(arg)',
    [...Object.keys(context), 'arg'])(...Object.values(context), arg);
  const observation = evaluate(ui.watchStartup);
  const monitor = { evaluate: fn => evaluate(fn, observation),
    getProperty: key => ({ asElement: () => observation[key] }) };
  const page = {
    evaluate, waitForFunction(fn, arg) { assert.ok(evaluate(fn, arg === monitor ? observation : arg)); },
    locator: key => ({
      waitFor: () => {}, getAttribute: () => current.dataset.view, scrollIntoViewIfNeeded() {},
      isHidden: () => toast.textContent === '', textContent: () => 'Hub update cancelled. Nothing was installed.',
      isVisible: () => Object.hasOwn(fields, key), isEnabled: () => true,
      fill(value) { assert.equal(key, '#feature-mcp [data-field="project"]'); fields[key] = value; },
      inputValue: () => fields[key],
    }),
    getByRole(role, options) {
      assert.equal(role, 'button'); assert.deepEqual(options, { name: 'Install update', exact: true });
      return { count: () => state.visibleActions };
    },
  };
  const target = { binding, hash, readBounded(file, limit) {
    assert.equal(file, path.join(local, 'CreatorHub/downloads/hub-' + hash(payload) + '.exe'));
    assert.equal(limit, payload.length);
    state.reads++;
    return state.bytes;
  } };
  const proof = { cacheAbsent: true, views: [], nativeButtons: [] };
  async function start() {
    header.hidden = false; button.disabled = false;
    toast.textContent = 'Update downloaded'; notify();
    await ui.checkStartup(page, monitor, proof, local, target, () => { toast.textContent = ''; });
  }
  return { page, monitor, target, proof, state, start, button, fields,
    select: view => { current.dataset.view = view === 'home' ? 'hub' : view; },
    manualCheck: () => click({ target: { closest: () => ({ id: 'check-updates' }) } }) };
}

async function exercise(tool, restore) {
  const f = fixture();
  const { page, monitor, proof } = f;
  await f.start();
  proof.preferences = { schemaVersion: 1, autoDownload: true, preview: false, restoreHostedViews: restore };
  for (const view of ['home', 'mcp', 'setup']) {
    f.select(view);
    proof.views.push(await ui.captureView(page, monitor, view));
  }
  f.select(tool);
  proof.draft = await ui.prepareDraft(page, tool);
  proof.beforePrompt = await ui.captureView(page, monitor, tool);
  await ui.clickInstall(monitor, tool, 1);
  proof.nativeButtons.push('Not now');
  proof.notNow = await ui.checkCancel(page, monitor, local, f.target, tool);
  proof.draft.after = await ui.readDraft(page, tool);
  proof.clickedFrom = await ui.clickInstall(monitor, tool, 2);
  proof.nativeButtons.push('Update Hub');
  assert.equal(f.state.reads, 2);
  return { lastTool: tool, restore, beforeRoot: { image: hub }, privateOnly: true, uiProof: proof,
    cancelPreserved: true, activeRouteUnchangedAfterCancel: true, automaticRestart: true, normalRestartPreserved: true,
    restoredLastTool: restore ? tool : null, ...(restore ? { observedTicket: { schemaVersion: 1, fromVersion: '0.2.0',
      toVersion: '0.2.1', views: [{ app: tool, direct: true, bundled: true, path: hub }] } } : {}) };
}

for (const [tool, restore, groups] of lanes) {
  test(tool + ' restore=' + restore + ': clean automatic download, tool consent, drafts and manual settings', async () => {
    const report = await exercise(tool, restore);
    ui.verifyUiProof(JSON.parse(JSON.stringify(report)), binding);
    const saved = report.uiProof.preferences;
    driverExports().assertSavedPreferences(saved, restore);
    assert.throws(() => driverExports().assertSavedPreferences({ ...saved, autoDownload: false }, restore));
    const bytes = retention.settings(tool, restore), old = bytes.replaceAll('\n', '\r\n');
    assert.equal(retention.verify(tool, restore, bytes, old).toolGroups, groups);
    assert.throws(() => retention.verify(tool, restore, bytes.replace(groups, 'auto'), old));
    assert.throws(() => retention.verify(tool, restore, bytes, bytes));
  });
}

test('observation rejects manual discovery, stale native state, wrong bytes and duplicate or swapped controls', async () => {
  for (const change of [f => f.manualCheck(), f => { f.state.status.downloaded = false; },
    f => { f.state.status.warning = 'offline'; }, f => { f.state.bytes = Buffer.alloc(payload.length); }]) {
    const f = fixture(); change(f);
    await assert.rejects(f.start());
  }
  const f = fixture(); await f.start();
  f.state.visibleActions = 2;
  await assert.rejects(ui.captureView(f.page, f.monitor, 'home'));
  f.state.visibleActions = 1; f.state.renderedButton = { ...f.button };
  await assert.rejects(ui.captureView(f.page, f.monitor, 'home'));
  await assert.rejects(ui.clickInstall(f.monitor, 'mcp', 1), /selected tool/);
});

test('receipt refuses missed or stale observations, redirected prompts, lost drafts and mismatched restoration', async () => {
  const report = await exercise('mcp', true);
  for (const mutate of [
    p => { p.cacheAbsent = false; }, p => { p.startup.toast = ''; }, p => { p.startup.manualChecks++; },
    p => { p.toastCleared = false; }, p => { p.download.status.availableVersion = '0.2.0'; },
    p => { p.download.status.installBlocked = 'blocked'; }, p => { p.preferences.preview = true; },
    p => { p.views.pop(); }, p => { p.views.reverse(); }, p => { p.views[1].installClicks++; },
    p => { p.views[2].headerCount++; }, p => { p.views[2].unobstructed = false; },
    p => { p.beforePrompt.view = 'home'; }, p => { p.notNow.header.sameControl = false; },
    p => { p.notNow.download.installer.sha256 = '0'.repeat(64); }, p => { p.notNow.message = 'cancelled'; },
    p => { p.draft.after = ''; }, p => { p.clickedFrom[1] = 'hub'; }, p => { p.nativeButtons.reverse(); },
    (_, r) => { r.observedTicket.fromVersion = '0.2.1'; }, (_, r) => { r.observedTicket.views[0].app = 'setup'; },
    (_, r) => { r.observedTicket.views[0].direct = false; }, (_, r) => { r.observedTicket.views[0].path = 'other.exe'; },
    (_, r) => { r.cancelPreserved = false; }, (_, r) => { r.privateOnly = false; },
  ]) {
    const changed = structuredClone(report);
    mutate(changed.uiProof, changed);
    assert.throws(() => ui.verifyUiProof(changed, binding), String(mutate));
  }
  const noRestore = await exercise('setup', false);
  noRestore.observedTicket = report.observedTicket;
  assert.throws(() => ui.verifyUiProof(noRestore, binding));
});

test('driver requires admission first, does not recheck online, and never leaves the tool between consent steps', () => {
  const positions = ['target.assertAdmission()', 'target.readConfig(', 'execFileSync(installer,', 'proof.cacheAbsent =',
    'await connect(\'0.2.0\')', 'await show(lastTool);', 'await prompt(\'Not now\');', 'await ui.checkCancel(',
    'await ui.readDraft(', 'report.cancelPreserved = true', 'await prompt(\'Update Hub\');',
    'await observeAutomaticSuccessor({ hub,', 'await probe(\'automatic\'', 'report.normalRestartRoot =',
    'await probe(\'normal\'', 'ui.verifyUiProof(report, target.binding)', 'report.passed = true']
    .map(token => driverSource.indexOf(token));
  assert.ok(positions.every((p, i) => p >= 0 && (!i || p > positions[i - 1])));
  assert.doesNotMatch(driverSource.slice(positions[5] + 'await show(lastTool);'.length, positions[10]), /showHome|await show\(/);
  assert.doesNotMatch(driverSource, /#check-updates['"]\)\.click|#preview-channel['"]\)\.setChecked|online:\s*true/);
  assert.match(driverSource, /schemaVersion: 1, preview: false \}\), \{ flag: 'wx' \}/);
});

test('enabled Check in initial markup does not skip a late migration guide or trigger a manual check', async () => {
  const ids = { 'convergence-dialog': { open: false }, 'check-updates': { disabled: false },
    'hub-update-status': { textContent: 'Checking Hub...' } };
  const document = { getElementById: name => ids[name] };
  const clicks = [];
  let waits = 0;
  const page = {
    locator: key => ({
      isVisible: () => key === '#convergence-dialog' && ids['convergence-dialog'].open,
      waitFor: () => assert.equal(ids['convergence-dialog'].open, false),
      click() { clicks.push(key); ids['convergence-dialog'].open = false; },
    }),
    waitForFunction(fn) {
      const read = compileFunction('return (' + fn.toString() + ')()', ['document']);
      assert.equal(read(document), false);
      if (waits++ === 0) {
        ids['check-updates'].disabled = true;
        ids['convergence-dialog'].open = true;
      } else {
        ids['hub-update-status'].textContent = 'You are using Hub 0.2.1. No newer update was found.';
        ids['check-updates'].disabled = false;
      }
      assert.equal(read(document), true);
    },
  };
  const report = {};
  await driverExports().completeStartup(page, '0.2.1', report);
  assert.equal(waits, 2);
  assert.equal(report.migrationDeferred, true);
  assert.deepEqual(clicks, ['#convergence-later']);
});

test('exact integrated protocol and PE version are required before automatic replacement verification', async () => {
  const driver = driverExports();
  for (const version of ['0.2.0', '0.2.1']) {
    const state = { version, protocol: 1, integrated: true, services: { integrated: true, features: ['setup', 'mcp'] } };
    direct.assertProtocol(state, version); driver.assertProtocol(state, version);
    assert.throws(() => direct.assertProtocol({ ...state, integrated: false }, version));
  }
  let verified = 0;
  const run = version => driver.observeAutomaticSuccessor({ hub, previousPid: 10, expectedSha256: 'expected',
    inventory: () => [{ pid: 11, image: hub, kernelIdentityVerified: true }], hashFile: () => 'expected',
    peVersion: () => version, onObserved() {}, verifyResources() { verified++; }, wait: fn => fn() });
  await assert.rejects(run([0, 2, 0, 0]), /PE version/);
  await run([0, 2, 1, 0]); assert.equal(verified, 1);
});

test('registry gate continues to reject unknown destinations, unattributed requests and overflow', () => {
  const root = { pid: 2, parentPid: 1, image: hub, startTicks: '639336373230936708' };
  const report = { beforeRoot: { ...root, kernelIdentityVerified: true } };
  const lifecycle = { rejectedRequestCount: 1, rejectionOverflow: 0, connectDiagnosticOverflow: 0, connectTraceOverflow: 0,
    rejectionSummary: { kind: 'connect-policy', code: null, count: 1 },
    connectDiagnostics: { authority: '[redacted]', headPresent: false, singleHost: true, duplicateHost: false,
      hostHeaderMatchesAuthority: false, sensitiveHeadersPresent: false, count: 1 },
    connectTrace: { target: { kind: 'dns', host: 'greenfield-registry.sdq.st', port: 443 },
      hostHeaderMatchesAuthority: true, clientPort: 2000, proxyPort: 3000, owner: { status: 'observed', processes: [root] } } };
  assert.equal(verifySdkRegistryDenial(lifecycle, report).sdkRegistryConnectionAdmitted, false);
  for (const change of [l => { l.connectTrace.target.host = 'unrelated.invalid'; },
    l => { l.connectTrace.owner.status = 'unknown'; }, l => { l.connectTraceOverflow++; }]) {
    const altered = structuredClone(lifecycle); change(altered);
    assert.throws(() => verifySdkRegistryDenial(altered, report));
  }
});
