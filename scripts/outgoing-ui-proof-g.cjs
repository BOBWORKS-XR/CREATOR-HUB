'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const BASELINE = '0.2.0', SUCCESSOR = '0.2.1';
const CANCELLED = 'Hub update cancelled. Nothing was installed.';
const startup = { toast: 'Update downloaded', visible: true, online: true, autoDownload: true, preview: false,
  manualChecks: 0, installClicks: 0 };
const drafts = {
  mcp: { field: 'project', value: 'Unsaved MCP draft' },
  setup: { field: 'name', value: 'Direct Hub navigation retains this unsaved draft' },
};

// Arm behind the first-run terms dialog. Only observe the renderer, never
// intercept IPC, seed an offer, or manufacture a download from a manual check.
function watchStartup() {
  const byId = id => document.getElementById(id);
  const button = byId('hub-update-button'), header = byId('header-update'), toast = byId('update-toast');
  if (!header.hidden || toast.textContent || !button.disabled) throw Error('Expected clean pre-startup updater');
  const state = { button, header, manualChecks: 0, installClicks: 0, clickedFrom: [], startup: null };
  document.addEventListener('click', event => {
    const control = event.target.closest('button');
    if (control?.id === 'hub-update-button') {
      state.installClicks++;
      state.clickedFrom.push(document.querySelector('#suite-menu [aria-current="page"]')?.dataset.view);
    }
    if (control?.id === 'check-updates') state.manualChecks++;
  }, true);
  const observer = new MutationObserver(() => {
    if (!toast.textContent) return;
    const rect = toast.getBoundingClientRect();
    state.startup = { toast: toast.textContent,
      visible: !header.hidden && rect.width > 0 && rect.height > 0 && getComputedStyle(toast).visibility === 'visible',
      online: navigator.onLine, autoDownload: byId('auto-download').checked, preview: byId('preview-channel').checked,
      manualChecks: state.manualChecks, installClicks: state.installClicks };
    observer.disconnect();
  });
  observer.observe(toast, { childList: true, characterData: true, subtree: true });
  return state;
}

function cachePath(local, binding) {
  assert.match(binding.target.installer.sha256, /^[a-f0-9]{64}$/);
  return path.join(local, 'CreatorHub/downloads', 'hub-' + binding.target.installer.sha256 + '.exe');
}

function checkDownload(proof, binding) {
  assert.deepEqual(proof.status, { currentVersion: BASELINE, availableVersion: SUCCESSOR,
    downloaded: true, installBlocked: null, warning: null });
  assert.deepEqual(proof.installer, binding.target.installer, 'Wrong cached successor');
}

async function downloadProof(page, local, target) {
  const status = await page.evaluate(() => window.CreatorHubNative.invoke('hub_update_status',
    { online: false, preview: document.getElementById('preview-channel').checked }));
  const bytes = target.readBounded(cachePath(local, target.binding), target.binding.target.installer.bytes);
  const proof = { status, installer: { bytes: bytes.length, sha256: target.hash(bytes) } };
  checkDownload(proof, target.binding);
  return proof;
}

async function checkStartup(page, monitor, proof, local, target, screenshot) {
  await page.waitForFunction(state => state.startup !== null && !document.getElementById('check-updates').disabled,
    monitor, { timeout: 120000 });
  proof.startup = await monitor.evaluate(state => state.startup);
  assert.deepEqual(proof.startup, startup);
  await screenshot('downloaded-home');
  proof.download = await downloadProof(page, local, target);
  await page.waitForFunction(() => document.getElementById('update-toast').textContent === '');
  proof.toastCleared = await page.locator('#update-toast').isHidden();
  assert.equal(proof.toastCleared, true);
}

function checkView(row, view, installClicks) {
  assert.deepEqual(row, { view, version: BASELINE, status: 'Version ' + SUCCESSOR + ' has been downloaded.',
    label: 'Install update', headerCount: 1, buttonCount: 1, visibleInstallActions: 1,
    sameControl: true, enabled: true, inViewport: true, unobstructed: true,
    manualChecks: 0, installClicks }, 'Expected one persistent actionable install control on ' + view);
}

async function captureView(page, monitor, view, clicks = 0) {
  const selector = view === 'home' ? '#view-projects' : '#feature-' + view;
  await page.locator(selector).waitFor({ state: 'visible' });
  await page.waitForFunction(selector => {
    const root = document.querySelector(selector);
    return !document.querySelector('dialog[open]') && !document.getElementById('hub-update-button').disabled
      && (selector === '#view-projects' || (root.getAttribute('aria-busy') === 'false'
        && root.querySelector('[data-field="status"]')?.textContent === 'Ready'));
  }, selector, { timeout: 90000 });
  assert.equal(await page.locator('#suite-menu [aria-current="page"]').getAttribute('data-view'), view === 'home' ? 'hub' : view);
  // Focusing a draft can scroll this non-sticky header out of view.
  await page.locator('#header-update > #hub-update-button').scrollIntoViewIfNeeded();
  const snapshot = await monitor.evaluate(state => {
    const button = document.querySelector('#header-update > #hub-update-button');
    const box = button.getBoundingClientRect();
    return {
      version: document.querySelector('.footer-version').innerText.trim(),
      status: document.getElementById('hub-update-status').textContent,
      label: button.innerText.trim(),
      headerCount: document.querySelectorAll('#header-update').length,
      buttonCount: document.querySelectorAll('#hub-update-button').length,
      sameControl: button === state.button && button.parentElement === state.header,
      enabled: button.matches('button:enabled'),
      inViewport: box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0
        && box.right <= innerWidth && box.bottom <= innerHeight,
      unobstructed: button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)),
      manualChecks: state.manualChecks, installClicks: state.installClicks,
    };
  });
  const visibleInstallActions = await page.getByRole('button', { name: 'Install update', exact: true }).count();
  const row = { view, ...snapshot, visibleInstallActions };
  checkView(row, view, clicks);
  return row;
}

async function readDraft(page, tool) {
  const draft = drafts[tool];
  const field = page.locator('#feature-' + tool + ' [data-field="' + draft.field + '"]');
  assert.equal(await field.isVisible(), true);
  assert.equal(await field.isEnabled(), true);
  const value = await field.inputValue();
  assert.equal(value, draft.value, tool + ' draft lost');
  return value;
}

async function prepareDraft(page, tool) {
  // Setup was filled by checkPages. MCP input alone invalidates the displayed
  // connection check; do not browse, check, add, save or apply this draft.
  if (tool === 'mcp') await page.locator('#feature-mcp [data-field="project"]').fill(drafts.mcp.value);
  return { tool, field: drafts[tool].field, before: await readDraft(page, tool) };
}

async function clickInstall(monitor, tool, expectedClicks) {
  // Use the original element, not a locator that could silently rebind to a replacement.
  const control = await monitor.getProperty('button');
  await control.asElement().click();
  const clickedFrom = await monitor.evaluate(state => state.clickedFrom);
  assert.deepEqual(clickedFrom, Array(expectedClicks).fill(tool), 'Native consent must originate on the selected tool');
  return clickedFrom;
}

async function checkCancel(page, monitor, local, target, tool) {
  await page.locator('#operation-progress').waitFor({ state: 'visible' });
  const message = await page.locator('#progress-message').textContent();
  assert.equal(message, CANCELLED);
  const header = await captureView(page, monitor, tool, 1);
  const download = await downloadProof(page, local, target);
  return { message, header, download };
}

function assertTicket(ticket, lastTool, hub) {
  assert.equal(ticket.schemaVersion, 1);
  assert.equal(ticket.fromVersion, BASELINE);
  assert.equal(ticket.toVersion, SUCCESSOR);
  assert.ok(Array.isArray(ticket.views));
  assert.equal(ticket.views.length, 1);
  const view = ticket.views[0];
  assert.equal(view.app, lastTool);
  assert.equal(view.direct, true);
  assert.equal(view.bundled, true);
  assert.equal(path.win32.normalize(view.path).toLowerCase(), path.win32.normalize(hub).toLowerCase());
}

function verifyUiProof(report, binding) {
  assert.equal(binding.privateOnly, true);
  assert.equal(report.privateOnly, true);
  assert.equal(binding.baseline.version, BASELINE);
  assert.equal(binding.target.version, SUCCESSOR);
  const tool = report.lastTool;
  assert.ok(Object.hasOwn(drafts, tool));
  assert.equal(typeof report.restore, 'boolean');
  assert.ok(report.restore || tool === 'setup');
  const proof = report.uiProof;
  assert.equal(proof.cacheAbsent, true);
  assert.deepEqual(proof.startup, startup);
  checkDownload(proof.download, binding);
  assert.equal(proof.toastCleared, true);
  assert.deepEqual(proof.preferences, { schemaVersion: 1, preview: false, autoDownload: true,
    restoreHostedViews: report.restore });
  assert.equal(proof.views.length, 3);
  for (const [i, view] of ['home', 'mcp', 'setup'].entries()) checkView(proof.views[i], view, 0);
  checkView(proof.beforePrompt, tool, 0);
  assert.equal(proof.notNow.message, CANCELLED);
  checkView(proof.notNow.header, tool, 1);
  checkDownload(proof.notNow.download, binding);
  assert.deepEqual(proof.draft, { tool, field: drafts[tool].field, before: drafts[tool].value, after: drafts[tool].value });
  assert.deepEqual(proof.clickedFrom, [tool, tool]);
  assert.deepEqual(proof.nativeButtons, ['Not now', 'Update Hub']);
  assert.equal(report.cancelPreserved, true);
  assert.equal(report.activeRouteUnchangedAfterCancel, true);
  assert.equal(report.automaticRestart, true);
  assert.equal(report.normalRestartPreserved, true);
  assert.equal(report.restoredLastTool, report.restore ? report.lastTool : null);
  if (report.restore) assertTicket(report.observedTicket, tool, report.beforeRoot.image);
  else assert.equal(report.observedTicket, undefined);
}

module.exports = { watchStartup, cachePath, checkStartup, captureView, prepareDraft, readDraft,
  clickInstall, checkCancel, assertTicket, verifyUiProof };
