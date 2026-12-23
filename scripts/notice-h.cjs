'use strict';
const assert = require('node:assert/strict');

// Only emulate the WebView's online signal. Never change OS connectivity or native responses.
module.exports = async function checkNotice(page, show, home) {
  const views = [];
  const ctx = page.context();
  assert.equal(await page.evaluate(() => navigator.onLine), true);
  for (const view of ['home', 'mcp', 'setup']) {
    if (view !== 'home') await show(view);
    const selector = view === 'home' ? '#view-projects' : '#feature-' + view;
    await page.locator(selector).waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('#check-updates').disabled);
    const normal = await page.locator('#hub-update-status').textContent();
    assert(!normal.startsWith('Offline.'));
    try {
      await ctx.setOffline(true);
      await page.waitForFunction(() => !navigator.onLine && document.querySelector('#hub-update-status').textContent.startsWith('Offline.'));
      const status = page.locator('#hub-update-status');
      assert(await status.isVisible());
      assert((await status.textContent()).includes('Check for updates when you reconnect.'));
      assert(await page.locator('#check-updates').isVisible());
      assert(await page.locator('#hub-update-button').isDisabled());
      assert(await page.locator('#update-toast').isHidden());
      assert(await page.locator(selector).isVisible());
      assert(await page.evaluate(() => {
        const rect = id => document.getElementById(id).getBoundingClientRect();
        return rect('suite-shell').right <= rect('page-title').left &&
          getComputedStyle(document.getElementById('suite-menu')).visibility === 'hidden';
      }));
    } finally { await ctx.setOffline(false); }
    await page.waitForFunction(() => navigator.onLine && !document.querySelector('#hub-update-status').textContent.startsWith('Offline.'));
    assert.equal(await page.locator('#hub-update-status').textContent(),normal);
    assert(await page.locator(selector).isVisible());
    views.push(view);
  }
  await home(page);
  return { scope:'renderer-offline-signal', views, restored:true };
};
