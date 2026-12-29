const { test, expect } = require('@playwright/test');
const { helpOcclusion } = require('./help-layout.cjs');

// Controller cases isolate feature calls; shell cases also run actual app.js routing.
async function open(page, options = {}) {
  if (!options.shell) await page.route('**/app.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.addInitScript(options => {
    localStorage.setItem('creator-usage-terms.hub', JSON.stringify({ policyVersion: '2026-09-28-v1', acceptedAt: '2026-09-28T00:00:00Z' }));
    window.__CREATOR_HUB_FEATURE_PROTOCOL__ = 1;
    if (options.local) {
      window.__CREATOR_HUB_LOCAL_SOURCE__ = true;
      window.localBuild = { included: true };
      window.localUnityCli = options.localUnityCli || null;
    }
    if (options.slowWindowsCheck || options.holdWindowsDownload) Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Windows' } });
    if (options.manualUpdates) localStorage.setItem('creator-hub.auto-download', 'false');
    if (options.holdPreference) window.__CREATOR_HUB_PREFERENCES_PROTOCOL__ = 1;
    window.__actualShellTest = options.shell === true;
    window.calls = []; window.events = {}; window.pending = {}; window.pendingReject = {};
    window.failNext = options.fail || null;
    const recipe = { editorVersion: '6000.3.21f1', creatorSdkVersion: '4.0.14', urpVersion: '17.3.0', inputSystemVersion: '1.20.0' };
    const readyEnvironment = { platform: options.linux ? 'linux' : 'windows', ready: true, hubInstalled: true, hubVersion: '3.21.1', hubAutoRegistration: true,
      recipe, editors: [{ exactRecipe: true, androidPlayer: true, androidSdk: true, androidNdk: true, openJdk: true, windowsStandalone: true, urpTemplate: 'urp.tgz' }], blockers: [], suggestedProjectParent: '/projects' };
    window.setupEnvironment = options.setupMissingRequirements ? { ...readyEnvironment, ready: false, editors: [], blockers: ['Editor is missing'] } : structuredClone(readyEnvironment);
    window.latestSdkRequirements = { version: '4.0.25', unityVersion: '6000.3.21f1', dependencies: {
      'com.unity.visualscripting': '1.9.1', 'com.unity.render-pipelines.universal': '17.4.0', 'com.unity.inputsystem': '1.4.4',
    } };
    const channel = { id: 'one', name: 'Creator project', unity_project_path: '/projects/Creator', enabled: true };
    const profile = { profile: 'creator', label: 'Creator SDK 4.0.14', packages: [] };
    const config = { channels: options.channels || [channel], active_channel_id: options.activeChannel || 'one', mcp_server_path: '/private/server.mjs',
      tool_groups: 'core', auto_start: true, enable_custom_scripts: false, allow_all_tests: true,
      connection_guide_version: options.guide ? 0 : 1, unrelatedSetting: 'preserve' };
    window.savedConfig = config;
    window.pendingRestore = options.restore ? [options.restore] : [];
    window.productStatus = options.productStatus || 'current';
    window.productRecovery = options.productRecovery || options.productRecoveryCompleted ? [{ journal: '/retained/recovery', historical_completed: options.productRecoveryCompleted === true, completed: options.productRecoveryCompleted === true, files: [] }] : [];
    const productBackups = () => window.productStatus === 'legacy-only'
      ? [`/settings/.creator-hub-settings-backups/legacy.json.${'b'.repeat(64)}.bak`]
      : options.productStatus ? [`/settings/.creator-hub-settings-backups/current.json.${'a'.repeat(64)}.bak`,
        `/settings/.creator-hub-settings-backups/legacy.json.${'b'.repeat(64)}.bak`] : [];
    const productReport = () => ({ status: window.productStatus, currentPath: '/settings/current.json', legacyPath: '/settings/legacy.json',
      evidencePath: '/retained/evidence.json', backups: productBackups(), recovery: structuredClone(window.productRecovery) });
    window.feedbackDocuments = structuredClone(options.feedbackDocuments || {});
    const feedback = project => {
      const document = window.feedbackDocuments[project] || {};
      return { enabled: document.feedbackEnabled === true, usageCheckIns: document.feedbackEnabled === true && document.usageCheckInsEnabled === true,
        file: `${project}/.bantworks-mcp/feedback/MCP_FEEDBACK.md` };
    };
    const clients = ['codex', 'claude', 'claudeDesktop', 'antigravity', 'opencode'].map(id => ({ id,
      localConnection: options.local ? options.localConnections?.[id] || 'owned' : undefined,
      detected: ['codex', 'claudeDesktop'].includes(id), configured: true,
      supported: id !== 'claudeDesktop' || !options.unsupportedDesktop }));
    window.emitFeature = (feature, name, payload) => window.events['feature-event']?.({ payload: { feature, name, payload } });
    window.__TAURI__ = {
      event: { listen: async (name, callback) => { window.events[name] = callback; return () => { delete window.events[name]; }; } },
      core: { invoke: async (command, args = {}) => {
        window.calls.push({ command, args: structuredClone(args) });
        if (command === 'open_resource') {
          if (Object.keys(args).length !== 1 || args.resource !== 'unity-cli-docs') throw new Error('Unexpected resource request');
          return null;
        }
        if (command === 'feature_select') return;
        if (command === 'hub_preferences_status') return { preview: false, autoDownload: true, restoreHostedViews: true };
        if (command === 'set_hub_preference' && options.holdPreference) return new Promise(resolve => { window.savedPref = resolve; });
        if (options.local && command === 'app_inventory') return { supported: false, apps: [] };
        if (command === 'app_inventory') return { supported: true, apps: ['mcp', 'setup'].map(app => ({ app, builtIn: true, installed: true, trusted: true, hostedCompatible: true, hostedPreview: 'writable', installedVersion: app === 'mcp' ? '2.7.7' : '0.3.7' })) };
        if (options.slowWindowsCheck && command === 'hub_update_status' && args.online && !window.finishCheck) {
          return new Promise((resolve, reject) => { window.finishCheck = error => error ? reject(error) : resolve({
            currentVersion: '0.1.14', availableVersion: '0.1.15', downloaded: false,
          }); });
        }
        if (options.holdWindowsDownload) {
          if (command === 'open_unity_project') return new Promise(resolve => {
            window.finishProjectOpen = () => resolve('Opened project');
          });
          if (command === 'hub_update_status' && window.offerDownload) return { currentVersion: '0.1.14', availableVersion: '0.1.15', downloaded: Boolean(window.downloaded) };
          if (command === 'download_hub_update') return new Promise((resolve, reject) => {
            window.finishDownload = () => { window.downloaded = true; resolve('Downloaded'); };
            window.stopDownload = () => reject('Download cancelled.');
            window.events['app-progress']({ payload: { message: 'Downloading Creator Hub', received: 10, total: 25, cancellable: true } });
          });
          if (command === 'cancel_download') return window.stopDownload();
          if (command === 'install_hub_update') return 'Hub update cancelled. Nothing was installed.';
        }
        if (command === 'hub_update_status') return { currentVersion: '0.1.14', availableVersion: null, downloaded: false };
        if (command === 'get_launch_request') return { view: 'hub', revision: 0 };
        if (command === 'project_inventory') return { projects: options.homeProjects ? window.savedConfig.channels.map(channel => ({
          id: channel.id, name: channel.name, path: channel.unity_project_path, sdk: 'creator', sdkLabel: 'Creator SDK',
          unityVersion: '6000.3.21f1', source: 'Creator Works MCP', selected: channel.id === window.savedConfig.active_channel_id,
          bridge: options.bridgeStatuses?.[channel.unity_project_path],
        })) : [], warnings: [] };
        if (command === 'pending_hosted_restore') return [...window.pendingRestore];
        if (command === 'restore_hosted_app') return { direct: true, app: args.app };
        if (command === 'complete_hosted_restore') { window.pendingRestore = window.pendingRestore.filter(app => app !== args.app); return; }
        if (command === 'feature_status') return { integrated: options.integrated !== false, features: ['setup', 'mcp'], issue: options.integrated === false ? 'Native features not linked in this build.' : undefined };
        if (command !== 'feature_call') throw new Error('Unexpected outer command: ' + command);
        const { feature, command: name, args: fields } = args;
        if (!['setup', 'mcp'].includes(feature) || !fields || Array.isArray(fields)) throw new Error('Invalid feature request');
        if (window.rejectCommand?.[name]) throw window.rejectCommand[name];
        if (window.failNext === name) { window.failNext = null; throw new Error('Fixture failure: ' + name); }
        if (window.hold === name) await new Promise((resolve, reject) => { window.pending[name] = resolve; window.pendingReject[name] = reject; });
        switch (name) {
          case 'local_mcp_status': case 'choose_local_mcp': case 'use_included_mcp':
            if (!options.local || Object.keys(fields).length) throw Error('Only native file selection is allowed');
            if (name === 'choose_local_mcp' && window.picked) window.localBuild = window.picked;
            if (name === 'use_included_mcp') window.localBuild = { included: true };
            return structuredClone(window.localBuild);
          case 'approve_path_unity_cli': case 'choose_local_unity_cli': case 'withdraw_unity_cli':
            if (!options.local || Object.keys(fields).length) throw Error('Only native Unity CLI selection is allowed');
            if (name === 'approve_path_unity_cli' && window.approvedPathCli) window.localUnityCli = window.approvedPathCli;
            if (name === 'choose_local_unity_cli' && window.chosenLocalCli) window.localUnityCli = window.chosenLocalCli;
            if (name === 'withdraw_unity_cli') window.localUnityCli = window.withdrawnLocalCli || {
              available: false, canEnable: false, enabled: false,
              message: 'A different Unity CLI was found at /home/user/.local/bin/unity. Hub supports pinned Unity CLI 1.0.0-beta.9. You can approve yours or choose another file.',
              local: { state: 'path_found', pinnedVersion: '1.0.0-beta.9', path: null, sha256: null, version: null, detectedPath: '/home/user/.local/bin/unity', canApprovePath: true, canWithdraw: false, issue: null },
            };
            return structuredClone(window.localUnityCli?.local || {});
          case 'probe_environment':
            if (window.incompleteNextProbe) { window.incompleteNextProbe = false; return { ready: true }; }
            return structuredClone(window.setupEnvironment);
          case 'latest_sdk_requirements':
            if (feature !== 'setup' || Object.keys(fields).length) throw new Error('Unexpected latest SDK lookup request');
            return structuredClone(window.latestSdkRequirements);
          case 'pick_parent_folder': return '/projects/chosen';
          case 'open_official_url':
            if (feature !== 'setup' || Object.keys(fields).join() !== 'url' || ![
              'https://unity.com/legal/editor-terms-of-service/software',
              'https://developer.android.com/studio/terms',
              'https://openjdk.org/legal/gplv2+ce.html',
            ].includes(fields.url)) throw new Error('Unexpected Setup licence URL request');
            return null;
          case 'create_project':
            if (window.createOutcome) { const outcome = window.createOutcome; window.createOutcome = null; return structuredClone(outcome); }
            if (options.setupInstallBeforeCreate) window.setupEnvironment = structuredClone(readyEnvironment);
            if (options.setupProbeFailure) window.failNext = 'probe_environment';
            if (options.setupProbeIncomplete) window.incompleteNextProbe = true;
            if (options.setupCreateOutcome === 'licensing-refusal') throw new Error('Unity licence activation is required. Installed requirements were kept; no project was created.');
            if (options.setupCreateOutcome === 'installation-cancelled') throw new Error('Installation cancelled. Nothing was installed.');
            if (options.setupCreateOutcome === 'validation-failure') return { success: false, projectPath: '/projects/Space', message: 'Unity validation reported failures.', logPath: '/reports/create.log' };
            return { success: true, projectPath: '/projects/Space', message: 'Validated project', hub: { registered: true, refreshPending: true, message: 'Registered in Unity Hub' } };
          case 'inspect_project': if (window.inspectionOverride) return { projectPath: fields.path, fingerprint: 'reviewed-fingerprint', ...structuredClone(window.inspectionOverride) };
            return { projectPath: fields.path, fingerprint: 'reviewed-fingerprint', canRepair: fields.path !== options.blockedProject, canValidate: fields.path !== options.blockedProject,
            findings: [{ title: 'Visual Scripting', detail: fields.path === options.blockedProject ? 'Close this project and inspect again.' : options.hostile ? '<img src=x onerror=alert(1)>' : 'Initialization needs repair', status: fields.path === options.blockedProject ? 'blocked' : 'repair' }], proposedChanges: ['Initialize node database'] };
          case 'run_existing_project': return { success: true, projectPath: fields.request.projectPath, message: 'Validation passed', backupPath: '/backups/settings', reportPath: '/reports/validation.json' };
          case 'open_project': case 'launch_hub': case 'register_project': return { registered: true, message: 'Registered' };
          case 'restart_hub': return true;
          case 'begin_ui_operation': return 17;
          case 'finish_ui_operation': return null;
          case 'product_settings_status': return productReport();
          case 'review_product_settings': {
            const pendingRecovery = window.productRecovery.some(item => !item.historical_completed);
            if (window.approveProduct === true) window.productRecovery = window.productRecovery.map(item => ({ ...item, historical_completed: true, completed: true }));
            window.lastProductReview = { ...productReport(), approved: window.approveProduct === true && (window.productStatus !== 'none' || pendingRecovery) };
            return structuredClone(window.lastProductReview);
          }
          case 'load_config': return structuredClone(config);
          case 'save_config': Object.assign(config, structuredClone(fields.config)); return null;
          case 'discover_unity_projects': return [{ name: 'Creator project', path: '/projects/Creator' }];
          case 'get_unity_extension_status': return options.bridgeStatuses?.[fields.unityProjectPath] || { installed: true, current: true };
          case 'get_project_sdk_profile': return options.sdkProfiles?.[fields.unityProjectPath] || profile;
          case 'get_onboarding_status': return { managedRouting: true, runtime: { ready: true, bundled: true },
            project: { valid: Boolean(fields.unityProjectPath?.trim()) && !options.invalidProject, bridgeInstalled: true, bridgeCurrent: true, stateStatus: 'fresh', sdkProfile: profile }, clients,
            unityCli: window.localUnityCli
              ? { ...structuredClone(window.localUnityCli), enabled: config.unity_cli_enabled === true && window.localUnityCli.canEnable === true }
              : { available: true, canEnable: true, enabled: config.unity_cli_enabled === true, message: 'Unity CLI detected; optional and experimental.' } };
          case 'pick_project_folder': return '/projects/picked';
          case 'add_project': return { ...channel, id: 'new', scene_path: null, unity_project_path: options.canonicalPath || fields.projectPath };
          case 'one_click_setup': {
            const canonical = options.canonicalPath || fields.unityProjectPath;
            const selected = config.channels.find(item => item.unity_project_path === canonical)
              || { ...channel, id: 'setup', scene_path: null, unity_project_path: canonical };
            if (!config.channels.includes(selected)) config.channels.push(selected);
            config.active_channel_id = selected.id; config.auto_start = true;
            config.tool_groups = fields.toolGroups; config.enable_custom_scripts = fields.enableCustomScripts;
            if (fields.configureUnityCli !== null) {
              config.unity_cli_enabled = fields.configureUnityCli;
              if (fields.configureUnityCli) config.unity_cli_consent_version = fields.unityCliConsent;
            }
            if (options.setupFailureAfterSave) throw new Error('Fixture setup stopped after saving; earlier steps remain.');
            return { channel: structuredClone(selected), bridgeInstalled: true, codexConfigured: fields.configureCodex,
              claudeConfigured: fields.configureClaude, claudeDesktopConfigured: fields.configureClaudeDesktop,
              antigravityConfigured: fields.configureAntigravity, opencodeConfigured: fields.configureOpencode, runtimeCommand: '/private/node' };
          }
          case 'update_configured_unity_extensions': return { checked: 1 + (options.bridgeFailures?.length || 0), updated: 1, current: 0, failed: options.bridgeFailures || [] };
          case 'pending_client_recovery': return [];
          case 'get_project_feedback_settings':
            if (Object.keys(fields).join() !== 'unityProjectPath' || typeof fields.unityProjectPath !== 'string') throw new Error('Invalid feedback read DTO');
            return options.invalidFeedback ? { enabled: 'unknown' } : feedback(fields.unityProjectPath);
          case 'set_project_feedback_settings':
            if (Object.keys(fields).sort().join() !== 'enabled,unityProjectPath,usageCheckIns' || typeof fields.unityProjectPath !== 'string'
              || typeof fields.enabled !== 'boolean' || typeof fields.usageCheckIns !== 'boolean') throw new Error('Invalid feedback write DTO');
            window.feedbackDocuments[fields.unityProjectPath] = { ...window.feedbackDocuments[fields.unityProjectPath],
              feedbackEnabled: fields.enabled, usageCheckInsEnabled: fields.enabled && fields.usageCheckIns };
            if (options.feedbackFailureAfterSave) throw new Error('<img src=x onerror=alert(1)> Feedback save outcome unknown');
            return feedback(fields.unityProjectPath);
          case 'review_existing_client_connections': return { status: 'migrated', count: fields.clients.length };
          case 'recover_client_connection': return { completed: true };
          case 'update_codex_mcp_config': case 'update_claude_mcp_config': case 'update_claude_desktop_mcp_config':
          case 'update_antigravity_mcp_config': case 'update_opencode_mcp_config':
          case 'remove_codex_mcp_config': case 'remove_claude_mcp_config': case 'remove_claude_desktop_mcp_config':
          case 'remove_antigravity_mcp_config': case 'remove_opencode_mcp_config': {
            const id = name.replace(/^(update|remove)_|_mcp_config$/g, '').replace('claude_desktop', 'claudeDesktop');
            clients.find(client => client.id === id).configured = name.startsWith('update_');
            return null;
          }
          case 'set_unity_custom_scripts': case 'set_unity_allow_all_tests': case 'install_unity_extension': return null;
          default: throw new Error('Unexpected feature command: ' + name);
        }
      } },
    };
  }, options);
  await page.goto('http://127.0.0.1:4188/');
  await page.evaluate(async () => {
    await window.CreatorUsageTerms.requireAcceptance();
    if (!window.__actualShellTest) for (const id of ['view-hub', 'view-projects', 'view-detail', 'view-builtin', 'hub-pages']) document.getElementById(id).classList.add('hidden');
  });
}
const field = (page, feature, name) => page.locator(`#feature-${feature} [data-field="${name}"]`);
const commands = (page, name) => page.evaluate(name => calls.filter(call => call.command === 'feature_call' && call.args.command === name), name);
const show = (page, feature, load = true) => page.evaluate(({ feature, load }) => CreatorFeaturePages.show(feature, { load }), { feature, load });
async function selectSuiteView(page, view) {
  await page.locator('#suite-trigger').click();
  await page.locator(`#suite-menu [data-view="${view}"]`).click();
}

for (const width of [1100, 390, 320]) test(`MCP saved projects show selected state and each bridge at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 844 });
  const channels = ['Current', 'Old bridge', 'Missing bridge'].map((name, index) => ({
    id: index === 0 ? 'one' : String(index), name, unity_project_path: `/projects/${name}`, enabled: true,
  }));
  await open(page, { channels, bridgeStatuses: {
    '/projects/Current': { installed: true, current: true },
    '/projects/Old bridge': { installed: true, current: false },
    '/projects/Missing bridge': { installed: false, current: false },
  } });
  await show(page, 'mcp');
  await expect(field(page, 'mcp', 'controls')).toHaveJSProperty('disabled', false);
  const rows = field(page, 'mcp', 'projects').locator('.feature-project');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).getByRole('button', { name: 'Select Current for MCP', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(rows.nth(0)).toHaveAttribute('data-selected', 'true');
  await expect(field(page, 'mcp', 'discovered')).toHaveValue('/projects/Current');
  await expect(rows.nth(0)).toContainText('Selected for MCP');
  for (const [index, label] of ['Bridge current', 'Bridge update available', 'Bridge not installed'].entries()) {
    await expect(rows.nth(index)).toContainText(label);
    await expect(rows.nth(index)).toContainText('Creator SDK 4.0.14');
  }
  await rows.nth(1).getByRole('button', { name: 'Select Old bridge for MCP', exact: true }).click();
  await expect(rows.nth(1)).toHaveAttribute('data-selected', 'true');
  await expect(rows.nth(0)).toHaveAttribute('data-selected', 'false');
  await expect(field(page, 'mcp', 'project')).toHaveValue('/projects/Old bridge');
  await expect(field(page, 'mcp', 'discovered')).toHaveValue('/projects/Old bridge');
  const saved = await page.evaluate(() => window.savedConfig);
  expect(saved.channels).toEqual(channels);
  expect(saved.active_channel_id).toBe('1');
  expect(saved.unrelatedSetting).toBe('preserve');
  expect(saved.tool_groups).toBe('core');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const row of await rows.all()) {
    expect(await row.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await field(page, 'mcp', 'projects').screenshot({ path: testInfo.outputPath('mcp-project-selection.png') });
});

test('a failed bridge check is not shown as a missing or current bridge and is not retried automatically', async ({ page }) => {
  await open(page, { fail: 'get_unity_extension_status' });
  await show(page, 'mcp');
  await expect(field(page, 'mcp', 'controls')).toHaveJSProperty('disabled', false);
  const row = field(page, 'mcp', 'projects').locator('.feature-project');
  await expect(row).toContainText('Bridge not checked');
  await expect(row).toContainText('Creator SDK 4.0.14');
  await expect(row).not.toContainText('Bridge current');
  await expect(row).not.toContainText('Bridge not installed');
  expect((await commands(page, 'get_unity_extension_status')).length).toBe(1);
});

test('Home refreshes selection after an MCP change, not after read-only checks or ordinary navigation', async ({ page }) => {
  await open(page, { shell: true, homeProjects: true, channels: [
    { id: 'one', name: 'First project', unity_project_path: '/projects/First', enabled: true },
    { id: 'two', name: 'Second project', unity_project_path: '/projects/Second', enabled: true },
  ] });
  const selected = page.locator('.project-row[data-mcp-selected="true"]');
  const inventoryCount = () => page.evaluate(() => calls.filter(call => call.command === 'project_inventory').length);
  await expect(selected).toContainText('First project');
  await page.locator('#project-search').fill('project');
  expect(await inventoryCount()).toBe(1);
  await selectSuiteView(page, 'mcp');
  await expect(field(page, 'mcp', 'controls')).toHaveJSProperty('disabled', false);
  await field(page, 'mcp', 'check').click();
  await expect(field(page, 'mcp', 'status')).toHaveText('Ready');
  await selectSuiteView(page, 'hub');
  expect(await inventoryCount()).toBe(1);
  await selectSuiteView(page, 'mcp');
  await page.getByRole('button', { name: 'Select Second project for MCP', exact: true }).click();
  await expect(field(page, 'mcp', 'status')).toHaveText('Ready');
  expect(await inventoryCount()).toBe(1);
  await selectSuiteView(page, 'hub');
  await expect(selected).toContainText('Second project');
  await expect(page.locator('#project-search')).toHaveValue('project');
  expect(await inventoryCount()).toBe(2);
  await selectSuiteView(page, 'mcp'); await selectSuiteView(page, 'hub');
  expect(await inventoryCount()).toBe(2);
});

test('Home waits for an in-flight MCP selection to finish before refreshing its badges', async ({ page }) => {
  await open(page, { shell: true, homeProjects: true, channels: [
    { id: 'one', name: 'First project', unity_project_path: '/projects/First', enabled: true },
    { id: 'two', name: 'Second project', unity_project_path: '/projects/Second', enabled: true },
  ] });
  await expect(page.locator('.project-row[data-mcp-selected="true"]')).toContainText('First project');
  await selectSuiteView(page, 'mcp');
  await expect(field(page, 'mcp', 'controls')).toHaveJSProperty('disabled', false);
  await page.evaluate(() => { window.hold = 'save_config'; });
  await page.getByRole('button', { name: 'Select Second project for MCP', exact: true }).click();
  await page.waitForFunction(() => pending.save_config);
  await selectSuiteView(page, 'hub');
  expect(await page.evaluate(() => calls.filter(call => call.command === 'project_inventory').length)).toBe(1);
  await page.evaluate(() => { window.hold = null; pending.save_config(); });
  await expect(page.locator('.project-row[data-mcp-selected="true"]')).toContainText('Second project');
  expect(await page.evaluate(() => calls.filter(call => call.command === 'project_inventory').length)).toBe(2);
});

for (const feature of ['mcp', 'setup']) test(`Windows opens ${feature} during slow release discovery without starting an update over it`, async ({ page }) => {
  await open(page, { shell: true, slowWindowsCheck: true, manualUpdates: true });
  await page.waitForFunction(() => typeof window.finishCheck === 'function');
  await selectSuiteView(page, feature);
  const control = field(page, feature, feature === 'setup' ? 'create' : 'setup');
  await expect(control).toBeEnabled();
  await expect(page.locator('#hub-update-button')).toBeDisabled();
  await page.evaluate(() => window.finishCheck());
  await expect(page.locator('#hub-update-status')).toBeVisible();
  await expect(page.locator('#hub-update-status')).toContainText('0.1.15');
  await expect(page.locator('#hub-update-button')).toBeEnabled();
  await expect(control).toBeEnabled();
  expect(await page.evaluate(() => calls.filter(({ command }) =>
    ['download_hub_update', 'install_hub_update', 'install_app'].includes(command)))).toEqual([]);
});

for (const feature of ['mcp', 'setup']) test(`Windows update notice follows ${feature} and installs only on request`, async ({ page }, testInfo) => {
  await open(page, { shell: true, slowWindowsCheck: true, holdWindowsDownload: true });
  await page.waitForFunction(() => window.finishCheck);
  await selectSuiteView(page, feature);
  const entry = field(page, feature, feature === 'setup' ? 'name' : 'project');
  const value = feature === 'setup' ? 'Unfinished project' : '/projects/Unfinished';
  await entry.fill(value);
  await page.evaluate(() => { window.offerDownload = true; window.finishCheck(); });
  const check = page.locator('#check-updates');
  await expect(check).toBeEnabled();
  await expect(entry).toBeFocused();
  expect(await page.evaluate(() => calls.some(c => c.command === 'download_hub_update'))).toBe(false);
  await entry.blur();
  await expect(page.locator('#cancel-download')).toBeVisible({ timeout: 3000 });
  await page.evaluate(() => window.finishDownload());
  await expect(page.locator('#update-toast')).toBeVisible();
  const install = page.getByRole('button', { name: 'Install update', exact: true });
  await expect(install).toBeInViewport();
  await expect(entry).toHaveValue(value);
  await page.screenshot({ path: testInfo.outputPath('downloaded.png') });
  await selectSuiteView(page, 'hub');
  await expect(install).toBeVisible();
  await page.setViewportSize({ width: 360, height: 640 });
  await page.locator('#suite-trigger').click();
  const shell = page.locator('#suite-shell');
  await shell.evaluate(node => Promise.all(node.getAnimations().map(anim => anim.finished)));
  const firstFrame = await page.evaluate(view => {
    const shell = document.querySelector('#suite-shell');
    const menu = document.querySelector('#suite-menu');
    menu.querySelector('[data-view="' + view + '"]').click();
    return {
      right: shell.getBoundingClientRect().right,
      title: document.querySelector('#page-title').getBoundingClientRect().left,
      visibility: getComputedStyle(menu).visibility,
    };
  }, feature);
  expect(firstFrame.right).toBeLessThanOrEqual(firstFrame.title);
  expect(firstFrame.visibility).toBe('hidden');
  await expect(install).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('narrow.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const actions = () => page.evaluate(() => calls.map(c => c.command).filter(c => /^(download|install)_hub_update$/.test(c)));
  expect(await actions()).toEqual(['download_hub_update']);
  await install.click();
  await expect(page.locator('#progress-message')).toContainText('Nothing was installed');
  await expect(entry).toHaveValue(value);
  await expect(install).toBeEnabled();
  await expect(page.locator('#update-toast')).toBeHidden();
  expect(await actions()).toEqual(['download_hub_update', 'install_hub_update']);
});

for (const reason of ['preference save', 'MCP status refresh']) test(`Windows resumes a deferred download once after ${reason}`, async ({ page }) => {
  await open(page, { shell: true, homeProjects: true, slowWindowsCheck: true, holdWindowsDownload: true,
    holdPreference: reason === 'preference save' });
  await page.waitForFunction(() => window.finishCheck);
  await page.locator('.project-open').click();
  await page.waitForFunction(() => window.finishProjectOpen);
  await page.evaluate(() => { window.offerDownload = true; window.finishCheck(); });
  await expect(page.locator('#hub-update-status')).toContainText('0.1.15');
  if (reason === 'preference save') {
    await page.locator('#update-settings summary').click();
    await page.locator('#restore-hosted-views').uncheck();
    await page.waitForFunction(() => window.savedPref);
  } else {
    await page.evaluate(() => window.events['mcp-route-update-complete']());
    await page.waitForFunction(() => calls.filter(c => c.command === 'hub_update_status').length === 3);
  }
  const count = () => page.evaluate(() => calls.filter(c => c.command === 'download_hub_update').length);
  expect(await count()).toBe(0);
  await page.evaluate(() => window.finishProjectOpen());
  if (reason === 'preference save') {
    await expect(page.locator('#project-status')).toContainText('Opened project');
    expect(await count()).toBe(0);
    await page.evaluate(() => window.savedPref());
  }
  await expect(page.locator('#cancel-download')).toBeVisible({ timeout: 1800 });
  await page.locator('#cancel-download').click();
  await expect(page.locator('#check-updates')).toBeEnabled();
  expect(await count()).toBe(1);
});

test('Windows update notice waits for project work and drops a queued download on opt-out', async ({ page }) => {
  await open(page, { shell: true, homeProjects: true, slowWindowsCheck: true, holdWindowsDownload: true });
  await page.waitForFunction(() => window.finishCheck);
  await page.locator('.project-open').click();
  await page.waitForFunction(() => window.finishProjectOpen);
  await page.evaluate(() => window.finishCheck());
  await expect(page.locator('#hub-update-status')).toContainText('0.1.15');
  await expect(page.locator('#hub-update-button')).toBeDisabled();
  await page.locator('#update-settings summary').click();
  await page.locator('#auto-download').uncheck();
  await page.evaluate(() => window.finishProjectOpen());
  await expect(page.locator('#check-updates')).toBeEnabled();
  expect(await page.evaluate(() => calls.some(c => /^(download|install)_hub_update$/.test(c.command)))).toBe(false);
});

for (const feature of ['setup', 'mcp']) test(`Windows update download pauses previously opened ${feature} and project actions until Cancel`, async ({ page }) => {
  await open(page, { shell: true, homeProjects: true, holdWindowsDownload: true });
  const check = page.locator('#check-updates');
  await expect(check).toBeEnabled();
  await selectSuiteView(page, feature);
  const entry = field(page, feature, feature === 'setup' ? 'name' : 'project');
  const value = feature === 'setup' ? 'Unsaved name' : '/projects/Unsaved';
  await entry.fill(value);
  await selectSuiteView(page, 'hub');
  await page.evaluate(() => { window.offerDownload = true; });
  await check.click();
  const cancel = page.locator('#cancel-download');
  await expect(cancel).toBeVisible();
  await expect(page.locator('.project-open')).toBeDisabled({ timeout: 1500 });
  await expect(page.locator('#add-project')).toBeDisabled();
  await page.locator('#project-search').fill('creator');
  await expect(page.locator('.project-open')).toBeDisabled();
  await selectSuiteView(page, feature);
  await expect(entry).not.toBeVisible();
  await expect(page.locator('#update-tool-wait')).toContainText('cancel');
  await expect(cancel).toBeInViewport();
  await cancel.click();
  await expect(page.locator('#update-tool-wait')).toBeHidden();
  await expect(entry).toBeEditable();
  await expect(entry).toHaveValue(value);
  await selectSuiteView(page, 'hub');
  await expect(page.locator('.project-open')).toBeEnabled();
  await expect(page.locator('#add-project')).toBeEnabled();
  expect(await page.evaluate(() => calls.filter(({ command, args }) =>
    ['open_unity_project', 'install_hub_update'].includes(command) || ['one_click_setup', 'save_config', 'create_project'].includes(args?.command)))).toEqual([]);
});

test('Windows defers a delayed release check behind project work and allows one manual recheck', async ({ page }) => {
  await open(page, { shell: true, homeProjects: true, slowWindowsCheck: true, holdWindowsDownload: true });
  await page.waitForFunction(() => window.finishCheck);
  await page.locator('.project-open').click();
  await page.waitForFunction(() => window.finishProjectOpen);
  await page.evaluate(() => window.finishCheck('Another Hub operation is already running.'));
  await expect(page.locator('#hub-update-status')).toContainText('paused', { timeout: 1500 });
  await expect(page.locator('#hub-update-warning')).toBeHidden();
  await expect(page.locator('#check-updates')).toBeDisabled();
  await expect(page.locator('#hub-update-button')).toBeDisabled();
  await page.evaluate(() => window.finishProjectOpen());
  await expect(page.locator('#check-updates')).toBeEnabled();
  await page.locator('#check-updates').click();
  await expect(page.locator('#hub-update-status')).toContainText('No newer update');
  await expect(page.locator('#project-status')).toContainText('Opened project');
  expect(await page.evaluate(() => calls.filter(({ command }) =>
    ['download_hub_update', 'install_hub_update', 'open_unity_project'].includes(command)).map(c => c.command))).toEqual(['open_unity_project']);
});

test('actual Root navigation opens Setup and MCP as pages without hosted startup or frame authority', async ({ page }) => {
  await open(page, { shell: true });
  await expect(page.locator('#catalog-status')).toContainText('Update check complete');
  await selectSuiteView(page, 'setup');
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  await selectSuiteView(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  expect(await page.locator('iframe').count()).toBe(0);
  expect(await page.evaluate(() => calls.filter(call => ['start_hosted_app', 'hosted_app_call', 'stop_hosted_app'].includes(call.command)))).toEqual([]);
  expect(await page.evaluate(() => calls.filter(call => call.command === 'feature_select').map(call => call.args.feature))).toEqual(expect.arrayContaining(['setup', 'mcp']));
});

test('actual Root maps old pending app restoration directly without permission/backend startup', async ({ page }) => {
  await open(page, { shell: true, restore: 'mcp' });
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  expect(await page.evaluate(() => pendingRestore)).toEqual([]);
  expect(await page.evaluate(() => calls.filter(call => call.command === 'restore_hosted_app').map(call => call.args.app))).toEqual(['mcp']);
  expect(await page.evaluate(() => calls.filter(call => call.command === 'complete_hosted_restore').map(call => call.args.app))).toEqual(['mcp']);
  expect(await page.locator('iframe').count()).toBe(0);
  expect(await page.locator('#convergence-dialog')).not.toBeVisible();
  expect(await page.evaluate(() => calls.filter(call => ['start_hosted_app', 'hosted_app_call', 'stop_hosted_app'].includes(call.command)))).toEqual([]);
});

test('Home Help opens built-in connection assistance without starting a repair or support report', async ({ page }) => {
  await open(page, { shell: true });
  await page.locator('#context-help-open').click();
  await page.getByText('My AI cannot see MCP tools', { exact: true }).click();
  await page.getByRole('button', { name: 'Help me connect' }).click();
  await expect(page.locator('#context-help-dialog')).not.toBeVisible();
  await expect(field(page, 'mcp', 'assist-client')).toBeVisible();
  await expect(field(page, 'mcp', 'assist-client')).toBeFocused();
  for (const name of ['install_unity_extension', 'one_click_setup', 'save_config']) expect(await commands(page, name)).toEqual([]);
});

test('real direct pages mount with scoped IDs, original font and icons, no module globals or iframes', async ({ page }) => {
  await open(page); await show(page, 'setup'); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  expect(await page.locator('iframe').count()).toBe(0);
  expect(await page.evaluate(() => window.CreatorRuntime)).toBeUndefined();
  expect(await page.evaluate(() => CreatorHubNative.integratedFeatures)).toBe(true);
  expect(await page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map(el => el.id); return ids.filter((id, index) => ids.indexOf(id) !== index); })).toEqual([]);
  expect(await page.locator('#context-help-open').count()).toBe(1);
  expect(await page.locator('#usage-terms-dialog').count()).toBe(1);
  expect(await field(page, 'mcp', 'project').evaluate(el => getComputedStyle(el).fontFamily)).toBe(await page.locator('body').evaluate(el => getComputedStyle(el).fontFamily));
  expect(await field(page, 'mcp', 'check').locator('.icon').evaluate(el => getComputedStyle(el).getPropertyValue('--icon'))).toContain('refresh');
  expect(await page.evaluate(() => calls.some(call => ['start_hosted_app', 'hosted_app_call', 'install_app'].includes(call.command)))).toBe(false);
  await show(page, 'setup');
  for (const name of ['open', 'another', 'register', 'restart', 'open-existing']) await expect(field(page, 'setup', name)).toBeHidden();
});

test('load false does no API work; repeated true boot initializes once, failed boot retries only explicitly', async ({ page }) => {
  await open(page, { fail: 'probe_environment' });
  await show(page, 'setup', false);
  await expect(field(page, 'setup', 'create')).toBeDisabled();
  expect(await page.evaluate(() => calls.length)).toBe(0);
  await page.evaluate(() => Promise.all(Array.from({ length: 5 }, () => CreatorFeaturePages.show('setup', { load: true }))));
  await expect(field(page, 'setup', 'error')).toContainText('probe_environment');
  await expect(field(page, 'setup', 'error').locator('details')).not.toHaveAttribute('open');
  await expect(field(page, 'setup', 'error').locator('details p')).not.toBeVisible();
  await expect(field(page, 'setup', 'error')).toContainText('Check the details before trying again');
  await field(page, 'setup', 'error').locator('summary').click();
  await expect(field(page, 'setup', 'error').locator('details p')).toBeVisible();
  expect((await commands(page, 'probe_environment')).length).toBe(1);
  await field(page, 'setup', 'retry').click();
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  expect((await commands(page, 'probe_environment')).length).toBe(2);
  await expect(field(page, 'setup', 'retry')).toBeHidden();
});

test('Root load permission survives default show, navigation and Retry until explicit load true', async ({ page }) => {
  await open(page); await show(page, 'setup', false);
  for (const feature of ['setup', 'mcp']) {
    await page.evaluate(feature => CreatorFeaturePages.show(feature), feature);
    await expect(field(page, feature, 'retry')).toBeHidden();
    await field(page, feature, 'retry').dispatchEvent('click');
    await page.evaluate(feature => CreatorFeaturePages.show(feature), feature);
    await expect(field(page, feature, 'controls')).toHaveAttribute('disabled', '');
    await expect(field(page, feature, feature === 'setup' ? 'create' : 'setup')).toBeDisabled();
    await expect(field(page, feature, 'status')).toHaveText('Waiting for Hub startup');
    expect(await page.evaluate(() => calls)).toEqual([]);
  }
  await page.evaluate(() => CreatorFeaturePages.show(null));
  await page.evaluate(() => CreatorFeaturePages.show('setup'));
  expect(await page.evaluate(() => calls)).toEqual([]);
  await show(page, 'setup', true);
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  await page.evaluate(() => CreatorFeaturePages.show('mcp'));
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  expect((await commands(page, 'probe_environment')).length).toBe(1);
  expect((await commands(page, 'load_config')).length).toBe(1);
});

test('failed startup Retry cannot bypass a later Root hold and remains explicit after unlock', async ({ page }) => {
  await open(page, { fail: 'probe_environment' });
  await page.evaluate(() => CreatorFeaturePages.show('setup'));
  await expect(field(page, 'setup', 'retry')).toBeVisible();
  await show(page, 'setup', false);
  await field(page, 'setup', 'retry').dispatchEvent('click');
  await page.evaluate(() => CreatorFeaturePages.show('setup'));
  expect((await commands(page, 'probe_environment')).length).toBe(1);
  await show(page, 'setup', true);
  await expect(field(page, 'setup', 'retry')).toBeVisible();
  expect((await commands(page, 'probe_environment')).length).toBe(1);
  await field(page, 'setup', 'retry').click();
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  await expect(field(page, 'setup', 'retry')).toBeHidden();
  expect((await commands(page, 'probe_environment')).length).toBe(2);
});

test('unlinked native mode stays disabled, shows reason and never falls back to a hosted app', async ({ page }) => {
  await open(page, { integrated: false }); expect(await show(page, 'setup')).toBe(false);
  await expect(field(page, 'setup', 'error')).toContainText('not linked');
  await expect(field(page, 'setup', 'create')).toBeDisabled();
  await expect(field(page, 'setup', 'retry')).toBeVisible();
  expect((await commands(page, 'probe_environment')).length).toBe(0);
  expect(await page.locator('iframe').count()).toBe(0);
});

test('dispose cancels queued mount without late controller or native work', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(async () => {
    const pending = CreatorFeaturePages.show('setup', { load: false });
    const disposed = CreatorFeaturePages.dispose(); await pending; return disposed;
  })).toBe(true);
  expect(await page.locator('#feature-setup').count()).toBe(0);
  expect(await page.evaluate(() => calls.length)).toBe(0);
  await show(page, 'setup'); await expect(field(page, 'setup', 'create')).toBeEnabled();
});

test('navigation retains both forms and does not reinitialize, help uses one shell dialog', async ({ page }) => {
  await open(page); await show(page, 'setup');
  await field(page, 'setup', 'name').fill('Keep this name'); await field(page, 'setup', 'parent').fill('/keep/me');
  await show(page, 'mcp'); await field(page, 'mcp', 'project').fill('/another/project');
  await page.locator('#context-help-open').click(); await expect(page.locator('#context-help-title')).toHaveText('Creator Works MCP help');
  await page.locator('#context-help-close').click();
  await show(page, 'setup'); await expect(field(page, 'setup', 'name')).toHaveValue('Keep this name');
  await expect(field(page, 'setup', 'parent')).toHaveValue('/keep/me');
  await show(page, 'mcp'); await expect(field(page, 'mcp', 'project')).toHaveValue('/another/project');
  expect((await commands(page, 'load_config')).length).toBe(1);
  expect((await commands(page, 'probe_environment')).length).toBe(1);
  await page.evaluate(() => CreatorFeaturePages.show(null)); await expect(page.locator('#view-native-features')).toBeHidden();
});

test('one Refresh call, no duplicate operation or automatic retry, error remains feature-scoped', async ({ page }) => {
  await open(page); await show(page, 'setup');
  await page.evaluate(() => { window.hold = 'probe_environment'; });
  await field(page, 'setup', 'refresh').click();
  await page.waitForFunction(() => pending.probe_environment);
  await field(page, 'setup', 'refresh').dispatchEvent('click');
  expect((await commands(page, 'probe_environment')).length).toBe(2);
  await expect(field(page, 'setup', 'create')).toBeDisabled();
  expect(await page.evaluate(() => CreatorFeaturePages.dispose())).toBe(false);
  await page.evaluate(() => { window.hold = null; pending.probe_environment(); });
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  await page.evaluate(() => { window.failNext = 'probe_environment'; }); await field(page, 'setup', 'refresh').click();
  await expect(field(page, 'setup', 'error')).toContainText('Fixture failure');
  await expect(field(page, 'setup', 'retry')).toBeHidden();
  await expect(field(page, 'setup', 'refresh')).toBeEnabled();
  await show(page, 'mcp'); await expect(field(page, 'mcp', 'error')).toBeHidden();
  expect((await commands(page, 'probe_environment')).length).toBe(3);
});

for (const outcome of ['success', 'error']) test(`Setup requirements refresh blocks Inspect and Repair until ${outcome}, without automatic replay`, async ({ page }) => {
  await open(page); await show(page, 'setup');
  await field(page, 'setup', 'existing-tab').click();
  await field(page, 'setup', 'existing-path').fill('/projects/Reviewed');
  await field(page, 'setup', 'inspect').click();
  await field(page, 'setup', 'approval').check();
  await expect(field(page, 'setup', 'repair')).toBeEnabled();
  expect((await commands(page, 'inspect_project')).length).toBe(1);

  await page.evaluate(() => { window.hold = 'probe_environment'; });
  await field(page, 'setup', 'refresh').click();
  await page.waitForFunction(() => pending.probe_environment);
  await expect(field(page, 'setup', 'inspect')).toBeDisabled();
  await expect(field(page, 'setup', 'repair')).toBeDisabled();
  await field(page, 'setup', 'inspect').dispatchEvent('click');
  await field(page, 'setup', 'repair').dispatchEvent('click');
  expect((await commands(page, 'probe_environment')).length).toBe(2);
  expect((await commands(page, 'inspect_project')).length).toBe(1);
  expect((await commands(page, 'run_existing_project')).length).toBe(0);

  await page.evaluate(outcome => {
    window.hold = null;
    if (outcome === 'error') pendingReject.probe_environment(new Error('Fixture requirements refresh refused'));
    else pending.probe_environment();
  }, outcome);
  await expect(field(page, 'setup', 'inspect')).toBeEnabled();
  await expect(field(page, 'setup', 'repair')).toBeEnabled();
  await expect(field(page, 'setup', 'approval')).toBeChecked();
  await expect(field(page, 'setup', 'existing-path')).toHaveValue('/projects/Reviewed');
  if (outcome === 'error') {
    await expect(field(page, 'setup', 'error')).toContainText('Fixture requirements refresh refused');
    await expect(field(page, 'setup', 'status')).toHaveText('Needs attention');
  } else await expect(field(page, 'setup', 'error')).toBeHidden();
  expect((await commands(page, 'probe_environment')).length).toBe(2);
  expect((await commands(page, 'inspect_project')).length).toBe(1);
  expect((await commands(page, 'run_existing_project')).length).toBe(0);

  await field(page, 'setup', 'inspect').click();
  await expect(field(page, 'setup', 'approval')).not.toBeChecked();
  expect((await commands(page, 'inspect_project')).length).toBe(2);
  expect((await commands(page, 'probe_environment')).length).toBe(2);
  expect((await commands(page, 'run_existing_project')).length).toBe(0);
});

for (const width of [940, 390]) test(`Setup distinguishes selected SDK and declared URP from the build tools at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 800 });
  await open(page); await show(page, 'setup');
  const note = field(page, 'setup', 'sdk-package-plan');
  await expect(field(page, 'setup', 'recipe')).toHaveText('Unity and build tools: Unity 6000.3.21f1 · URP 17.3.0 · Input 1.20.0');
  await expect(field(page, 'setup', 'recipe')).not.toContainText('Creator SDK');
  await expect(field(page, 'setup', 'sdk-selection')).toHaveText('Selected: Creator SDK 4.0.25 (latest stable).');
  await expect(note).toHaveText('URP 17.3.0 will be validated with this SDK; its metadata declares 17.4.0. The project is not ready until Unity validation passes.');
  await expect(note).toBeVisible(); await expect(field(page, 'setup', 'create')).toBeEnabled();
  expect(await note.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('setup-sdk-urp-plan.png'), fullPage: true });
  await page.evaluate(() => { latestSdkRequirements.dependencies['com.unity.render-pipelines.universal'] = '17.3.0'; });
  await field(page, 'setup', 'sdk-retry').click(); await expect(note).toBeHidden();
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  await page.evaluate(() => { latestSdkRequirements.dependencies['com.unity.render-pipelines.universal'] = '17.4.0'; window.hold = 'latest_sdk_requirements'; });
  await field(page, 'setup', 'sdk-retry').click(); await page.waitForFunction(() => pending.latest_sdk_requirements);
  await expect(note).toBeHidden(); await expect(field(page, 'setup', 'create')).toBeDisabled();
  await page.evaluate(() => { window.hold = null; pending.latest_sdk_requirements(); });
  await expect(note).toBeVisible();
  await page.evaluate(() => { window.failNext = 'latest_sdk_requirements'; });
  await field(page, 'setup', 'sdk-retry').click(); await expect(field(page, 'setup', 'sdk-tested')).toBeVisible();
  await expect(note).toBeHidden(); await field(page, 'setup', 'sdk-tested').click();
  await expect(note).toBeHidden();
  await expect(field(page, 'setup', 'sdk-selection')).toHaveText('Selected: Creator SDK 4.0.14 (tested fallback, not latest).');
  await page.screenshot({ path: testInfo.outputPath('setup-tested-sdk.png'), fullPage: true });
  expect(await commands(page, 'create_project')).toEqual([]);
});

async function recommendLatest(page, version, editorVersion, extra = {}) {
  await page.evaluate(({ version, editorVersion, extra }) => {
    const environment = structuredClone(window.setupEnvironment);
    environment.recipe = { ...environment.recipe, creatorSdkVersion: version, editorVersion };
    environment.editors = environment.editors.map(editor => ({ ...editor, version: editorVersion }));
    window.latestSdkRequirements = { ...window.latestSdkRequirements, version, recommendedEditorVersion: editorVersion,
      recommendedEnvironment: environment, recommendationWarning: null, creationProblem: null, ...extra };
  }, { version, editorVersion, extra });
}

test('Setup never checks the SDK on return before startup permission', async ({ page }) => {
  await open(page);
  const before = (await commands(page, 'latest_sdk_requirements')).length;
  await page.evaluate(async () => {
    for (let visit = 0; visit < 2; visit++) {
      await CreatorFeaturePages.show('setup', { load: false });
      await new Promise(resolve => setTimeout(resolve, 0));
      CreatorFeaturePages.hide();
    }
    await CreatorFeaturePages.show('setup', { load: false });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(await commands(page, 'latest_sdk_requirements')).toHaveLength(before);
  await page.evaluate(() => CreatorFeaturePages.show('setup', { load: true }));
  await expect(field(page, 'setup', 'sdk-selection')).toContainText('4.0.25 (latest stable)');
  expect(await commands(page, 'latest_sdk_requirements')).toHaveLength(before + 1);
});

for (const { reason, version, editor, notice } of [
  { reason: 'sdkChanged', version: '5.0.0', editor: '6000.3.21f1', notice: 'Creator SDK 4.0.25 to 5.0.0' },
  { reason: 'editorChanged', version: '4.0.25', editor: '6000.3.22f1', notice: 'Unity 6000.3.21f1 to 6000.3.22f1' },
]) test(`Setup asks for review after a ${reason} refusal and never resubmits by itself`, async ({ page }) => {
  await open(page); await recommendLatest(page, '4.0.25', '6000.3.21f1'); await show(page, 'setup');
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  await field(page, 'setup', 'name').fill('Kept name'); await field(page, 'setup', 'parent').fill('/kept/parent');
  await recommendLatest(page, version, editor);
  await page.evaluate(reason => {
    window.createOutcome = { success: false, failureCode: 'sdkPrecreationRefused', reason, message: 'The reviewed choice changed. No project files were created.' };
    window.hold = 'latest_sdk_requirements';
  }, reason);
  const lookups = (await commands(page, 'latest_sdk_requirements')).length;
  await field(page, 'setup', 'create').click();
  await page.waitForFunction(() => pending.latest_sdk_requirements);
  await expect(field(page, 'setup', 'create')).toBeDisabled();
  await expect(field(page, 'setup', 'sdk-package-plan')).toContainText('No project files were created.');
  await expect(field(page, 'setup', 'error')).toBeHidden();
  await page.evaluate(() => { window.hold = null; pending.latest_sdk_requirements(); });
  await expect(field(page, 'setup', 'sdk-package-plan')).toContainText(notice);
  await expect(field(page, 'setup', 'sdk-package-plan')).toContainText('choose Create again');
  await expect(field(page, 'setup', 'error')).toBeHidden();
  await expect(field(page, 'setup', 'status')).toHaveText('Review changes');
  await expect(field(page, 'setup', 'recipe')).toContainText(`Unity ${editor}`);
  await expect(field(page, 'setup', 'name')).toHaveValue('Kept name');
  await expect(field(page, 'setup', 'parent')).toHaveValue('/kept/parent');
  expect(await commands(page, 'latest_sdk_requirements')).toHaveLength(lookups + 1);
  expect(await commands(page, 'create_project')).toHaveLength(1);
  await field(page, 'setup', 'create').click();
  await expect(field(page, 'setup', 'created')).toContainText('Validated project');
  const requests = (await commands(page, 'create_project')).map(call => call.args.args.request);
  expect(requests).toEqual([
    { projectName: 'Kept name', parentDirectory: '/kept/parent', sdkVersion: '4.0.25', editorVersion: '6000.3.21f1' },
    { projectName: 'Kept name', parentDirectory: '/kept/parent', sdkVersion: version, editorVersion: editor },
  ]);
});

test('Setup leaves no usable stale choice when the recheck after a change fails', async ({ page }) => {
  await open(page); await show(page, 'setup'); await expect(field(page, 'setup', 'create')).toBeEnabled();
  await field(page, 'setup', 'name').fill('Space');
  await page.evaluate(() => {
    window.createOutcome = { success: false, failureCode: 'sdkPrecreationRefused', reason: 'sdkChanged', message: 'Changed.' };
    window.failNext = 'latest_sdk_requirements';
  });
  await field(page, 'setup', 'create').click();
  await expect(field(page, 'setup', 'sdk-error')).toContainText('Latest SDK unavailable');
  await expect(field(page, 'setup', 'sdk-package-plan')).toContainText('No project files were created.');
  await expect(field(page, 'setup', 'sdk-selection')).toHaveText('No SDK selected.');
  await expect(field(page, 'setup', 'create')).toBeDisabled();
  await field(page, 'setup', 'sdk-retry').click();
  await expect(field(page, 'setup', 'create')).toBeEnabled();
});

test('Setup shows a readable latest SDK that is not ready for creation', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { latestSdkRequirements.version = '5.0.0'; delete latestSdkRequirements.dependencies['com.unity.visualscripting']; });
  await show(page, 'setup');
  await expect(field(page, 'setup', 'latest-status')).toContainText('Latest Creator SDK: 5.0.0.');
  await expect(field(page, 'setup', 'latest-error')).toBeHidden();
  await expect(field(page, 'setup', 'sdk-error')).toContainText('no exact version for Visual Scripting');
  await expect(field(page, 'setup', 'create')).toBeDisabled();
  await recommendLatest(page, '5.0.0', '6000.3.21f1', { recommendedEnvironment: null, creationProblem: 'The docs conflict. <img src=x onerror=alert(1)>' });
  await field(page, 'setup', 'refresh').click();
  await expect(field(page, 'setup', 'sdk-error')).toContainText('The docs conflict. <img src=x onerror=alert(1)>');
  expect(await field(page, 'setup', 'sdk-error').locator('img').count()).toBe(0);
  await expect(field(page, 'setup', 'create')).toBeDisabled();
});

test('Setup refresh and return update the default choice but keep typed values and the fallback', async ({ page }) => {
  await open(page); await show(page, 'setup');
  const selection = field(page, 'setup', 'sdk-selection');
  await expect(selection).toContainText('4.0.25'); await field(page, 'setup', 'name').fill('Draft');
  await page.evaluate(() => { latestSdkRequirements.version = '4.0.26'; });
  await field(page, 'setup', 'refresh').click();
  await expect(selection).toHaveText('Selected: Creator SDK 4.0.26 (latest stable).');
  await show(page, 'mcp'); await page.evaluate(() => { latestSdkRequirements.version = '5.0.0'; }); await show(page, 'setup');
  await expect(selection).toHaveText('Selected: Creator SDK 5.0.0 (latest stable).');
  await expect(field(page, 'setup', 'name')).toHaveValue('Draft');
  await page.evaluate(() => { window.failNext = 'latest_sdk_requirements'; });
  await field(page, 'setup', 'sdk-retry').click(); await field(page, 'setup', 'sdk-tested').click();
  const fallback = 'Selected: Creator SDK 4.0.14 (tested fallback, not latest).';
  await field(page, 'setup', 'refresh').click(); await expect(field(page, 'setup', 'latest-status')).toContainText('Latest Creator SDK: 5.0.0.');
  await expect(selection).toHaveText(fallback);
  await show(page, 'mcp'); await show(page, 'setup'); await expect(selection).toHaveText(fallback);
  await field(page, 'setup', 'sdk-retry').click(); await expect(selection).toContainText('5.0.0 (latest stable)');
});

test('Setup shows the recommended Editor without redefining the tested fallback', async ({ page }) => {
  await open(page); await recommendLatest(page, '4.0.48', '6000.4.1f1', { recommendationWarning: 'Recommendation note.' });
  await show(page, 'setup');
  await expect(field(page, 'setup', 'recipe')).toContainText('Unity 6000.4.1f1');
  await expect(field(page, 'setup', 'requirements')).toContainText('Unity 6000.4.1f1');
  await expect(field(page, 'setup', 'sdk-package-plan')).toContainText('Recommendation note.');
  await field(page, 'setup', 'name').fill('Space');
  await page.evaluate(() => { window.hold = 'create_project'; }); await field(page, 'setup', 'create').click();
  await page.waitForFunction(() => pending.create_project);
  await page.evaluate(() => {
    emitFeature('setup', 'setup-progress', { step: 1, detail: 'Checked', environment: latestSdkRequirements.recommendedEnvironment });
    window.hold = null; pendingReject.create_project(new Error('Stopped'));
  });
  await expect(field(page, 'setup', 'error')).toContainText('Stopped');
  await page.evaluate(() => { window.failNext = 'latest_sdk_requirements'; });
  await field(page, 'setup', 'sdk-retry').click();
  await expect(field(page, 'setup', 'sdk-tested')).toHaveText('Use tested SDK 4.0.14');
  await field(page, 'setup', 'sdk-tested').click();
  await expect(field(page, 'setup', 'recipe')).toContainText('Unity 6000.3.21f1');
});

test('Existing repair names an SDK addition in its approval', async ({ page }) => {
  await open(page); await show(page, 'setup'); await field(page, 'setup', 'existing-tab').click();
  const change = 'Add com.sidequest.creator-sdk 4.0.48 (latest stable, verified in the official registry).';
  await page.evaluate(change => {
    window.inspectionOverride = { editorVersion: '6000.3.21f1', sdkVersion: null, sdkEmbedded: false, findings: [], proposedChanges: [change],
      canRepair: true, canValidate: false, partialRepair: true, locked: false, skippedChecks: [] };
  }, change);
  await field(page, 'setup', 'existing-path').fill('/projects/NoSdk'); await field(page, 'setup', 'inspect').click();
  await expect(field(page, 'setup', 'approval-label')).toContainText(change);
  await expect(field(page, 'setup', 'repair')).toBeDisabled();
});

test('Setup creates once with exact DTO, consumes only scoped progress and completes while hidden', async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'sdk-latest')).toHaveText('Latest Creator SDK: 4.0.25');
  expect(await commands(page, 'latest_sdk_requirements')).toHaveLength(1);
  await show(page, 'setup');
  await expect(field(page, 'setup', 'sdk-selection')).toHaveText('Selected: Creator SDK 4.0.25 (latest stable).');
  expect(await commands(page, 'latest_sdk_requirements')).toHaveLength(2);
  await field(page, 'setup', 'name').fill('Space');
  await page.evaluate(() => { window.hold = 'create_project'; }); await field(page, 'setup', 'create').click();
  await page.waitForFunction(() => pending.create_project);
  await field(page, 'setup', 'create').dispatchEvent('click');
  expect((await commands(page, 'create_project')).length).toBe(1);
  expect((await commands(page, 'create_project'))[0].args.args).toEqual({ request: { projectName: 'Space', parentDirectory: '/projects', sdkVersion: '4.0.25' } });
  await page.evaluate(() => {
    emitFeature('mcp', 'setup-progress', { step: 2, detail: 'Foreign progress' });
    emitFeature('setup', 'setup-progress', { step: 3, detail: '<img src=x onerror=alert(1)>' });
  });
  await expect(field(page, 'setup', 'detail')).toHaveText('<img src=x onerror=alert(1)>');
  expect(await field(page, 'setup', 'detail').locator('img').count()).toBe(0);
  await show(page, 'mcp'); await page.evaluate(() => emitFeature('setup', 'requirements-progress', { stage: 'Download', detail: 'Download in progress', percent: 35, transfer: { downloadedBytes: 350, totalBytes: 1000, bytesPerSecond: 25 } }));
  await expect(field(page, 'mcp', 'status')).toHaveText('Ready');
  await page.evaluate(() => { window.hold = null; pending.create_project(); }); await show(page, 'setup');
  await expect(field(page, 'setup', 'created')).toContainText('Validated project');
  await expect(field(page, 'setup', 'open')).toBeVisible();
  await expect(field(page, 'setup', 'restart')).toBeVisible();
});

for (const outcome of ['success', 'licensing-refusal', 'validation-failure', 'installation-cancelled']) test(`Setup regression: refreshes requirements once after ${outcome} without replay or draft loss`, async ({ page }) => {
  await open(page, { setupMissingRequirements: true, setupInstallBeforeCreate: outcome !== 'installation-cancelled', setupCreateOutcome: outcome });
  await show(page, 'mcp'); await show(page, 'setup');
  await expect(field(page, 'setup', 'requirements')).toContainText('Missing');
  await field(page, 'setup', 'name').fill('Retain this draft'); await field(page, 'setup', 'parent').fill('/keep/parent');
  await page.evaluate(() => { window.hold = 'create_project'; }); await field(page, 'setup', 'create').click();
  await page.waitForFunction(() => pending.create_project);
  await page.evaluate(() => { window.hold = 'probe_environment'; pending.create_project(); });
  await expect.poll(async () => (await commands(page, 'probe_environment')).length).toBe(2);
  await page.waitForFunction(() => pending.probe_environment);
  await expect(field(page, 'setup', 'controls')).toHaveAttribute('disabled', '');
  await expect(field(page, 'setup', 'refresh')).toBeDisabled();
  await field(page, 'setup', 'create').dispatchEvent('click');
  expect((await commands(page, 'create_project')).length).toBe(1);
  await page.evaluate(() => { window.hold = null; pending.probe_environment(); });
  await expect(field(page, 'setup', 'controls')).not.toHaveAttribute('disabled');
  await expect(field(page, 'setup', 'refresh')).toBeEnabled();
  expect((await commands(page, 'probe_environment')).length).toBe(2);
  expect((await commands(page, 'create_project'))[0].args.args).toEqual({ request: { projectName: 'Retain this draft', parentDirectory: '/keep/parent', sdkVersion: '4.0.25' } });
  await expect(field(page, 'setup', 'name')).toHaveValue('Retain this draft'); await expect(field(page, 'setup', 'parent')).toHaveValue('/keep/parent');
  if (outcome === 'installation-cancelled') await expect(field(page, 'setup', 'requirements')).toContainText('Missing');
  else await expect(field(page, 'setup', 'requirements')).not.toContainText('Missing');
  if (outcome === 'success') {
    await expect(field(page, 'setup', 'error')).toBeHidden(); await expect(field(page, 'setup', 'status')).toHaveText('Ready');
    await expect(field(page, 'setup', 'open')).toBeVisible();
  } else {
    const message = outcome === 'licensing-refusal' ? 'Unity licence activation is required' : outcome === 'validation-failure' ? 'Unity validation reported failures' : 'Installation cancelled';
    await expect(field(page, 'setup', 'error')).toContainText(message); await expect(field(page, 'setup', 'status')).toHaveText('Needs attention');
    await expect(field(page, 'setup', 'open')).toBeHidden();
    if (outcome === 'validation-failure') await expect(field(page, 'setup', 'created')).toContainText('Log: /reports/create.log');
    await show(page, 'mcp'); await show(page, 'setup');
    await expect(field(page, 'setup', 'error')).toContainText(message);
  }
  expect((await commands(page, 'create_project')).length).toBe(1); expect((await commands(page, 'probe_environment')).length).toBe(2);
});

for (const creationFails of [false, true]) for (const incomplete of [false, true]) test(`Setup regression: exposes refresh ${incomplete ? 'incomplete DTO' : 'failure'} without masking creation ${creationFails ? 'failure' : 'success'}`, async ({ page }) => {
  await open(page, { setupMissingRequirements: true, setupInstallBeforeCreate: true,
    setupCreateOutcome: creationFails ? 'licensing-refusal' : 'success', setupProbeFailure: !incomplete, setupProbeIncomplete: incomplete });
  await show(page, 'setup');
  await field(page, 'setup', 'name').fill('Keep draft'); await field(page, 'setup', 'parent').fill('/keep/path');
  await field(page, 'setup', 'create').click();
  await expect(field(page, 'setup', 'error')).toContainText('Requirements could not be refreshed');
  await expect(field(page, 'setup', 'error')).toContainText('may be out of date');
  await expect(field(page, 'setup', 'error')).toContainText(incomplete ? 'Requirements response is incomplete' : 'Fixture failure: probe_environment');
  if (creationFails) await expect(field(page, 'setup', 'error')).toContainText('Unity licence activation is required');
  else await expect(field(page, 'setup', 'created')).toContainText('Validated project');
  await expect(field(page, 'setup', 'status')).toHaveText('Needs attention');
  await expect(field(page, 'setup', 'activity')).toBeHidden();
  await expect(field(page, 'setup', 'open'))[creationFails ? 'toBeHidden' : 'toBeVisible']();
  await expect(field(page, 'setup', 'name')).toHaveValue('Keep draft'); await expect(field(page, 'setup', 'parent')).toHaveValue('/keep/path');
  expect((await commands(page, 'create_project')).length).toBe(1); expect((await commands(page, 'probe_environment')).length).toBe(2);
  await field(page, 'setup', 'refresh').click();
  await expect(field(page, 'setup', 'error')).toBeHidden(); await expect(field(page, 'setup', 'requirements')).not.toContainText('Missing');
  expect((await commands(page, 'probe_environment')).length).toBe(3); expect((await commands(page, 'create_project')).length).toBe(1);
});

test('Setup regression: invalid local creation draft does not request creation or follow-up probe', async ({ page }) => {
  await open(page); await show(page, 'setup'); await field(page, 'setup', 'name').fill('');
  await field(page, 'setup', 'create').click(); await expect(field(page, 'setup', 'error')).toContainText('Enter a project name and folder');
  expect((await commands(page, 'create_project')).length).toBe(0); expect((await commands(page, 'probe_environment')).length).toBe(1);
});

for (const next of ['create', 'repair', 'validate']) test(`Setup regression: starts ${next} with fresh activity before the first scoped event`, async ({ page }) => {
  await open(page, { setupCreateOutcome: 'licensing-refusal' }); await show(page, 'mcp'); await show(page, 'setup');
  await page.evaluate(() => { window.hold = 'create_project'; }); await field(page, 'setup', 'create').click();
  await page.waitForFunction(() => pending.create_project);
  await page.evaluate(() => {
    emitFeature('setup', 'requirements-progress', { stage: 'Previous download', detail: 'Previous download detail', percent: 35, transfer: { downloadedBytes: 350, totalBytes: 1000, bytesPerSecond: 25 } });
  });
  await expect(field(page, 'setup', 'progress')).toHaveAttribute('value', '35');
  await page.evaluate(() => { window.hold = null; pending.create_project(); });
  await expect(field(page, 'setup', 'status')).toHaveText('Needs attention');
  if (next !== 'create') {
    await field(page, 'setup', 'existing-tab').click(); await field(page, 'setup', 'existing-path').fill('/projects/next');
    await field(page, 'setup', 'inspect').click(); await field(page, 'setup', 'approval').check();
  }
  const command = next === 'create' ? 'create_project' : 'run_existing_project';
  await page.evaluate(command => { window.hold = command; delete window.pending[command]; }, command);
  await field(page, 'setup', next).click(); await page.waitForFunction(command => pending[command], command);
  await expect(field(page, 'setup', 'activity')).toBeVisible();
  await expect(field(page, 'setup', 'stage')).toHaveText(next === 'create' ? 'Creating project' : next === 'repair' ? 'Repairing project' : 'Validating project');
  await expect(field(page, 'setup', 'detail')).toHaveText(next === 'create' ? 'Checking project path and Unity requirements.' : 'Preparing the settings backup.');
  await expect(field(page, 'setup', 'progress')).not.toHaveAttribute('value'); await expect(field(page, 'setup', 'transfer')).toBeEmpty();
  await page.evaluate(next => {
    emitFeature('mcp', 'existing-progress', { detail: 'Foreign feature' });
    emitFeature('setup', next === 'create' ? 'existing-progress' : 'requirements-progress', { stage: 'Wrong operation', detail: 'Wrong operation', percent: 90 });
  }, next);
  await expect(field(page, 'setup', 'detail')).not.toHaveText(/Foreign feature|Wrong operation/);
  await page.evaluate(next => emitFeature('setup', next === 'create' ? 'setup-progress' : 'existing-progress', { step: 1, detail: 'Current operation progress' }), next);
  await expect(field(page, 'setup', 'detail')).toHaveText('Current operation progress');
  await show(page, 'mcp'); await page.evaluate(command => { window.hold = null; pending[command](); }, command); await show(page, 'setup');
  await expect(field(page, 'setup', 'activity')).toBeHidden();
  if (next === 'create') await expect(field(page, 'setup', 'status')).toHaveText('Needs attention');
  else {
    await expect(field(page, 'setup', 'existing-result')).toContainText('Validation passed');
    await expect(field(page, 'setup', 'approval')).not.toBeChecked(); await expect(field(page, 'setup', next)).toBeDisabled();
    expect((await commands(page, 'run_existing_project'))[0].args.args.request).toEqual({ projectPath: '/projects/next', fingerprint: 'reviewed-fingerprint', repair: next === 'repair', approved: true });
  }
  expect((await commands(page, command)).length).toBe(next === 'create' ? 2 : 1);
});

test('Setup licence buttons use only exact pinned service URLs and preserve form/settings state', async ({ page }) => {
  await open(page); await show(page, 'setup');
  await field(page, 'setup', 'name').fill('Retain project name'); await field(page, 'setup', 'parent').fill('/keep/folder');
  const licences = [
    ['unity', 'https://unity.com/legal/editor-terms-of-service/software'],
    ['android', 'https://developer.android.com/studio/terms'],
    ['openjdk', 'https://openjdk.org/legal/gplv2+ce.html'],
  ];
  for (const [key] of licences) {
    await field(page, 'setup', `licence-${key}`).evaluate(button => { button.dataset.url = 'https://untrusted.invalid/'; });
    await field(page, 'setup', `licence-${key}`).click();
    await expect(page.locator('#feature-setup')).toHaveAttribute('aria-busy', 'false');
  }
  expect((await commands(page, 'open_official_url')).map(call => call.args)).toEqual(licences.map(([, url]) => ({ feature: 'setup', command: 'open_official_url', args: { url } })));
  expect(await page.evaluate(() => calls.filter(call => ['open_resource', 'plugin:shell|open', 'hosted_app_call', 'start_hosted_app'].includes(call.command)))).toEqual([]);
  expect(await commands(page, 'create_project')).toEqual([]);
  expect(await commands(page, 'save_config')).toEqual([]);
  await expect(field(page, 'setup', 'name')).toHaveValue('Retain project name');
  await expect(field(page, 'setup', 'parent')).toHaveValue('/keep/folder');
  await expect(field(page, 'setup', 'error')).toBeHidden();
});

test('Setup licence opener failure is visible and retries only when clicked again', async ({ page }) => {
  await open(page, { fail: 'open_official_url' }); await show(page, 'setup');
  await field(page, 'setup', 'licence-android').click();
  await expect(field(page, 'setup', 'error')).toContainText('open_official_url');
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  expect((await commands(page, 'open_official_url')).length).toBe(1);
  await show(page, 'mcp'); await show(page, 'setup');
  expect((await commands(page, 'open_official_url')).length).toBe(1);
  await field(page, 'setup', 'licence-android').click();
  await expect(field(page, 'setup', 'error')).toBeHidden();
  expect((await commands(page, 'open_official_url')).map(call => call.args.args)).toEqual(Array(2).fill({ url: 'https://developer.android.com/studio/terms' }));
  expect(await commands(page, 'create_project')).toEqual([]);
});

test('Setup licence opening never bypasses startup gating or replays a second busy click', async ({ page }) => {
  await open(page); await show(page, 'setup', false);
  await expect(field(page, 'setup', 'licence-unity')).toBeDisabled();
  await field(page, 'setup', 'licence-unity').dispatchEvent('click');
  expect(await commands(page, 'open_official_url')).toEqual([]);
  await show(page, 'setup');
  await page.evaluate(() => { window.hold = 'open_official_url'; });
  await field(page, 'setup', 'licence-unity').click(); await page.waitForFunction(() => pending.open_official_url);
  await expect(field(page, 'setup', 'licence-openjdk')).toBeDisabled();
  await field(page, 'setup', 'licence-unity').dispatchEvent('click');
  await field(page, 'setup', 'licence-openjdk').dispatchEvent('click');
  expect((await commands(page, 'open_official_url')).length).toBe(1);
  await page.evaluate(() => { window.hold = null; pending.open_official_url(); });
  await expect(field(page, 'setup', 'licence-openjdk')).toBeEnabled();
  expect((await commands(page, 'open_official_url')).length).toBe(1);
});

test('inspection is read-only; repairs require approval and reuse exact reviewed fingerprint; changed path invalidates', async ({ page }) => {
  await open(page, { hostile: true }); await show(page, 'setup'); await field(page, 'setup', 'existing-tab').click();
  await field(page, 'setup', 'existing-path').fill('/projects/review'); await field(page, 'setup', 'inspect').click();
  await expect(field(page, 'setup', 'findings')).toContainText('<img src=x onerror=alert(1)>');
  expect(await field(page, 'setup', 'findings').locator('img').count()).toBe(0);
  await expect(field(page, 'setup', 'repair')).toBeDisabled();
  expect((await commands(page, 'run_existing_project')).length).toBe(0);
  await field(page, 'setup', 'approval').check(); await field(page, 'setup', 'repair').click();
  await expect(field(page, 'setup', 'existing-result')).toContainText('Backup: /backups/settings');
  expect((await commands(page, 'run_existing_project'))[0].args.args).toEqual({ request: { projectPath: '/projects/review', fingerprint: 'reviewed-fingerprint', repair: true, approved: true } });
  await field(page, 'setup', 'inspect').click(); await field(page, 'setup', 'approval').check();
  await field(page, 'setup', 'existing-path').fill('/different'); await expect(field(page, 'setup', 'repair')).toBeDisabled();
});

for (const reset of ['path edit', 'folder picker', 'reinspection']) test(`Setup regression: clears prior report paths on ${reset}`, async ({ page }) => {
  const next = reset === 'path edit' ? '/projects/Blocked' : '/projects/chosen';
  await open(page, { blockedProject: next }); await show(page, 'setup'); await field(page, 'setup', 'existing-tab').click();
  await field(page, 'setup', 'existing-path').fill('/projects/First'); await field(page, 'setup', 'inspect').click();
  await field(page, 'setup', 'approval').check(); await field(page, 'setup', 'repair').click();
  await expect(field(page, 'setup', 'existing-result')).toContainText('Report: /reports/validation.json');
  await expect(field(page, 'setup', 'status')).toHaveText('Ready');
  if (reset === 'path edit') await field(page, 'setup', 'existing-path').fill(next);
  else if (reset === 'folder picker') {
    await field(page, 'setup', 'existing-browse').click(); await expect(field(page, 'setup', 'existing-path')).toHaveValue(next);
  } else {
    await page.evaluate(() => { window.hold = 'inspect_project'; }); await field(page, 'setup', 'inspect').click();
    await page.waitForFunction(() => pending.inspect_project);
  }
  await expect(field(page, 'setup', 'existing-result')).toBeEmpty();
  await expect(field(page, 'setup', 'open-existing')).toBeHidden(); await expect(field(page, 'setup', 'approval')).not.toBeChecked();
  await expect(field(page, 'setup', 'repair')).toBeDisabled();
  if (reset === 'reinspection') await page.evaluate(() => { window.hold = null; pending.inspect_project(); });
  else {
    await field(page, 'setup', 'inspect').click(); await expect(field(page, 'setup', 'findings')).toContainText('Close this project');
    await expect(field(page, 'setup', 'repair')).toBeDisabled(); await expect(field(page, 'setup', 'validate')).toBeDisabled();
  }
  await expect(field(page, 'setup', 'existing-result')).toBeEmpty();
  expect((await commands(page, 'run_existing_project')).length).toBe(1);
});

for (const width of [1100, 390]) test(`Setup reports each independent blocker and offers manual review without changing packages at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 850 });
  await open(page); await show(page, 'setup'); await field(page, 'setup', 'existing-tab').click();
  await field(page, 'setup', 'existing-path').fill('/projects/Existing');
  await page.evaluate(() => { window.inspectionOverride = {
    canRepair: false, canValidate: false, proposedChanges: [], findings: [
      { title: 'Unity version', status: 'pass', detail: '6000.3.21f1' },
      { title: 'Creator SDK', status: 'blocked', detail: 'Installed reference 4.0.22 differs from tested 4.0.14. No automatic version replacement.' },
      { title: 'Visual Scripting package', status: 'blocked', detail: 'Installed reference 1.9.12 differs from tested 1.9.1. No automatic version replacement.' },
      { title: 'Project lock', status: 'blocked', detail: 'Close this Unity project, then inspect again.' },
    ],
  }; });
  await field(page, 'setup', 'inspect').click();
  await expect(field(page, 'setup', 'status')).toHaveText('Review findings');
  await expect(field(page, 'setup', 'findings')).toContainText('Unity version: Ready');
  await expect(field(page, 'setup', 'findings')).toContainText('Creator SDK: Needs attention');
  await expect(field(page, 'setup', 'findings')).toContainText('Visual Scripting package: Needs attention');
  await expect(field(page, 'setup', 'inspection-summary')).toContainText('3 items need review');
  await expect(field(page, 'setup', 'inspection-summary')).toContainText('No project files were changed');
  await expect(field(page, 'setup', 'review-hub')).toBeVisible();
  await expect(field(page, 'setup', 'approval').locator('..')).toBeHidden();
  await expect(field(page, 'setup', 'repair')).toBeDisabled();
  await expect(field(page, 'setup', 'validate')).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('setup-blocked-review.png'), fullPage: true });
  await field(page, 'setup', 'review-hub').click();
  expect((await commands(page, 'launch_hub')).length).toBe(1);
  expect((await commands(page, 'open_project')).length).toBe(0);
  await expect(field(page, 'setup', 'status')).toHaveText('Review findings');
  await page.evaluate(() => { window.inspectionOverride.findings.pop(); });
  await field(page, 'setup', 'inspect').click();
  await expect(field(page, 'setup', 'inspection-summary')).toContainText('2 items need review');
  await expect(field(page, 'setup', 'findings')).not.toContainText('Project lock');
  await expect(field(page, 'setup', 'repair')).toBeDisabled();
  expect(await commands(page, 'run_existing_project')).toEqual([]);
  await field(page, 'setup', 'existing-path').fill('/projects/Different');
  await expect(field(page, 'setup', 'inspection-summary')).toBeEmpty();
  await expect(field(page, 'setup', 'review-hub')).toBeHidden();
});

test('Setup reinspection failure discards old findings and remains retryable without repair', async ({ page }) => {
  await open(page, { blockedProject: '/projects/Existing' }); await show(page, 'setup');
  await field(page, 'setup', 'existing-tab').click(); await field(page, 'setup', 'existing-path').fill('/projects/Existing');
  await field(page, 'setup', 'inspect').click();
  await expect(field(page, 'setup', 'findings')).toContainText('Close this project');
  await page.evaluate(() => { window.failNext = 'inspect_project'; });
  await field(page, 'setup', 'inspect').click();
  await expect(field(page, 'setup', 'error')).toContainText('inspect_project');
  await expect(field(page, 'setup', 'findings')).toBeEmpty();
  await expect(field(page, 'setup', 'inspection-summary')).toBeEmpty();
  await expect(field(page, 'setup', 'inspect')).toBeEnabled();
  await expect(field(page, 'setup', 'repair')).toBeDisabled();
  expect(await commands(page, 'run_existing_project')).toEqual([]);
  await field(page, 'setup', 'inspect').click();
  await expect(field(page, 'setup', 'status')).toHaveText('Review findings');
});

test('first-run guide has no connection writes; saving skip failure remains recoverable', async ({ page }) => {
  await open(page, { guide: true }); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'guide-dialog')).toBeVisible();
  expect((await commands(page, 'one_click_setup')).length).toBe(0);
  expect((await commands(page, 'save_config')).length).toBe(0);
  await page.evaluate(() => { window.failNext = 'save_config'; }); await field(page, 'mcp', 'guide-skip').click();
  await expect(field(page, 'mcp', 'guide-dialog')).toBeVisible();
  await field(page, 'mcp', 'guide-skip').click(); await expect(field(page, 'mcp', 'guide-dialog')).toBeHidden();
  expect((await commands(page, 'save_config')).at(-1).args.args.config.connection_guide_version).toBe(1);
});

test('Unity CLI documentation uses only the fixed Hub resource key, not an MCP or shell opener', async ({ page }) => {
  await open(page, { shell: true });
  await expect(page.locator('#catalog-status')).toContainText('Update check complete');
  await selectSuiteView(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  await page.getByText('Optional Unity CLI', { exact: true }).click();
  await field(page, 'mcp', 'cli-docs').click();
  await expect(field(page, 'mcp', 'status')).toHaveText('Ready');
  expect(await page.evaluate(() => calls.filter(call => call.command === 'open_resource'))).toEqual([
    { command: 'open_resource', args: { resource: 'unity-cli-docs' } },
  ]);
  expect((await commands(page, 'open_official_url')).length).toBe(0);
  expect(await page.evaluate(() => calls.filter(call => /shell|opener/.test(call.command)))).toEqual([]);
  await expect(field(page, 'mcp', 'error')).toBeHidden();
});

test('optional CLI needs explicit agreement; reviewed setup uses exact client and consent DTO, balanced lease', async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await field(page, 'mcp', 'cli').locator('xpath=ancestor::details').locator('summary').click();
  await expect(field(page, 'mcp', 'cli')).not.toBeChecked(); await field(page, 'mcp', 'cli').click();
  let modal = page.getByRole('dialog', { name: 'Experimental Unity CLI', exact: true });
  await expect(modal.getByRole('button', { name: 'Agree and enable' })).toBeDisabled();
  await modal.getByRole('button', { name: 'Cancel' }).click(); await expect(field(page, 'mcp', 'cli')).not.toBeChecked();
  await field(page, 'mcp', 'cli').click(); modal = page.getByRole('dialog', { name: 'Experimental Unity CLI', exact: true });
  await modal.getByRole('checkbox').check(); await modal.getByRole('button', { name: 'Agree and enable' }).click();
  await expect(field(page, 'mcp', 'cli')).toBeChecked();
  await field(page, 'mcp', 'setup').click();
  await page.getByRole('dialog', { name: 'Review connection setup' }).getByRole('button', { name: 'Cancel' }).click();
  expect((await commands(page, 'one_click_setup')).length).toBe(0);
  await field(page, 'mcp', 'setup').click(); await page.getByRole('dialog', { name: 'Review connection setup' }).getByRole('button', { name: 'Apply setup' }).click();
  await expect(field(page, 'mcp', 'setup-result')).toContainText('Settings saved');
  const request = (await commands(page, 'one_click_setup'))[0].args.args;
  expect(request).toEqual({ unityProjectPath: '/projects/Creator', configureCodex: true, configureClaude: true, configureClaudeDesktop: true, configureAntigravity: true, configureOpencode: true,
    toolGroups: 'core', enableCustomScripts: false, configureUnityCli: true, unityCliConsent: 'unity-cli-experimental-v1' });
  expect((await commands(page, 'begin_ui_operation')).length).toBe((await commands(page, 'finish_ui_operation')).length);
  expect(await page.evaluate(() => savedConfig.unrelatedSetting)).toBe('preserve');
});

test('explicit setup adopts the returned canonical channel path, enabling Apply after noncanonical input', async ({ page }) => {
  await open(page, { canonicalPath: '/projects/Canonical' }); await show(page, 'mcp');
  await field(page, 'mcp', 'project').fill('/projects/Canonical/.'); await field(page, 'mcp', 'check').click();
  await field(page, 'mcp', 'setup').click();
  await page.getByRole('dialog', { name: 'Review connection setup' }).getByRole('button', { name: 'Apply setup' }).click();
  await expect(field(page, 'mcp', 'setup-result')).toContainText('Settings saved');
  expect((await commands(page, 'one_click_setup'))[0].args.args.unityProjectPath).toBe('/projects/Canonical/.');
  await expect(field(page, 'mcp', 'project')).toHaveValue('/projects/Canonical');
  await page.getByRole('button', { name: 'Apply to Codex', exact: true }).click();
  expect((await commands(page, 'update_codex_mcp_config'))[0].args.args.channel.unity_project_path).toBe('/projects/Canonical');
  expect(await page.evaluate(() => savedConfig.unrelatedSetting)).toBe('preserve');
});

test('explicit Add project adopts the returned canonical path only after saving the selected channel', async ({ page }) => {
  await open(page, { canonicalPath: '/projects/Canonical' }); await show(page, 'mcp');
  await field(page, 'mcp', 'project').fill('/projects/Canonical/.'); await field(page, 'mcp', 'add').click();
  await expect(field(page, 'mcp', 'project')).toHaveValue('/projects/Canonical');
  await expect(page.getByRole('button', { name: 'Apply to Codex', exact: true })).toBeEnabled();
  expect((await commands(page, 'add_project'))[0].args.args).toEqual({ projectPath: '/projects/Canonical/.' });
  const saved = (await commands(page, 'save_config'))[0].args.args.config;
  expect(saved.channels.find(channel => channel.id === saved.active_channel_id).unity_project_path).toBe('/projects/Canonical');
  expect(saved.unrelatedSetting).toBe('preserve');
});

for (const partial of [false, true]) test(`failed explicit setup keeps the unconfirmed draft path, partial native save: ${partial}`, async ({ page }) => {
  await open(page, { canonicalPath: '/projects/Canonical', fail: partial ? undefined : 'one_click_setup', setupFailureAfterSave: partial });
  await show(page, 'mcp');
  await field(page, 'mcp', 'project').fill('/projects/Canonical/.'); await field(page, 'mcp', 'check').click();
  await field(page, 'mcp', 'setup').click();
  await page.getByRole('dialog', { name: 'Review connection setup' }).getByRole('button', { name: 'Apply setup' }).click();
  await expect(field(page, 'mcp', 'error')).toContainText(partial ? 'earlier steps remain' : 'one_click_setup');
  await expect(field(page, 'mcp', 'project')).toHaveValue('/projects/Canonical/.');
  const sequence = await page.evaluate(() => calls.filter(c => c.command === 'feature_call')
    .map(c => c.args.command).filter(n => n === 'load_config' || n === 'one_click_setup'));
  expect(sequence).toEqual(['load_config', 'load_config', 'one_click_setup']);
  expect((await commands(page, 'save_config')).length).toBe(0);
  expect((await commands(page, 'one_click_setup')).length).toBe(1);
  expect(await page.evaluate(() => savedConfig.channels.find(channel => channel.id === savedConfig.active_channel_id).unity_project_path))
    .toBe(partial ? '/projects/Canonical' : '/projects/Creator');
});

for (const failure of ['add_project', 'save_config']) test(`failed Add project keeps the draft when ${failure} refuses`, async ({ page }) => {
  await open(page, { canonicalPath: '/projects/Canonical', fail: failure }); await show(page, 'mcp');
  await field(page, 'mcp', 'project').fill('/projects/Canonical/.'); await field(page, 'mcp', 'add').click();
  await expect(field(page, 'mcp', 'error')).toContainText(failure);
  await expect(field(page, 'mcp', 'project')).toHaveValue('/projects/Canonical/.');
  expect(await page.evaluate(() => savedConfig.active_channel_id)).toBe('one');
  expect((await commands(page, 'load_config')).length).toBe(1);
  expect((await commands(page, 'add_project')).length).toBe(1);
});

test('a config reload unrelated to explicit project selection preserves the project draft', async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await field(page, 'mcp', 'project').fill('/projects/Unsubmitted/.');
  await field(page, 'mcp', 'check').click();
  await page.getByText('Existing client connections and recovery', { exact: true }).click();
  await field(page, 'mcp', 'review').click();
  await expect(field(page, 'mcp', 'status')).toHaveText('Ready');
  await expect(field(page, 'mcp', 'project')).toHaveValue('/projects/Unsubmitted/.');
  expect((await commands(page, 'load_config')).length).toBe(2);
  expect((await commands(page, 'one_click_setup')).length).toBe(0);
  expect((await commands(page, 'add_project')).length).toBe(0);
  expect(await page.evaluate(() => savedConfig.active_channel_id)).toBe('one');
});

test('bridge update preserves counts and every failure reason as text, never HTML', async ({ page }) => {
  const failures = ['First project: <img src=x onerror="window.bridgeInjected=true">', 'Second project: </p><script>window.bridgeInjected=true</script>'];
  await open(page, { bridgeFailures: failures }); await show(page, 'mcp');
  await field(page, 'mcp', 'bridges').click();
  const result = field(page, 'mcp', 'setup-result');
  await expect(result).toContainText('Bridges updated: 1. Failed: 2.');
  for (const failure of failures) await expect(result).toContainText(failure);
  expect(await result.locator('p').allTextContents()).toEqual(['Bridges updated: 1. Failed: 2.', ...failures]);
  expect(await result.locator('img, script').count()).toBe(0);
  expect(await page.evaluate(() => window.bridgeInjected)).toBeUndefined();
  expect((await commands(page, 'update_configured_unity_extensions')).length).toBe(1);
  await expect(field(page, 'mcp', 'error')).toBeHidden();
});

test('Desktop is separate from Code and an unsupported client cannot be selected or configured', async ({ page }) => {
  await open(page, { unsupportedDesktop: true }); await show(page, 'mcp');
  await expect(page.locator('#feature-mcp [data-client="claudeDesktop"]')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Apply to Claude Desktop', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Apply to Claude Code', exact: true }).click();
  expect((await commands(page, 'update_claude_mcp_config')).length).toBe(1);
  expect((await commands(page, 'update_claude_desktop_mcp_config')).length).toBe(0);
});

test('a Hub moved without its server folder says what is missing outside the technical details', async ({ page }) => {
  await open(page, { linux: true, local: true });
  await page.evaluate(() => { window.rejectCommand = { begin_ui_operation:
    "Hub's server folder is missing or incomplete. Keep the whole server folder from the build beside the Hub program, then reopen Hub. Your settings were not changed." }; });
  await show(page, 'mcp');
  await expect(field(page, 'mcp', 'error').locator(':scope > p')).toContainText('server folder is missing');
  await expect(field(page, 'mcp', 'controls')).toHaveJSProperty('disabled', true);
});

test('Linux offers Claude Desktop and shows a plain refusal without reload when Desktop is open', async ({ page }) => {
  await open(page, { linux: true, local: true }); await show(page, 'mcp');
  const mcp = name => field(page, 'mcp', name);
  const desktop = page.locator('#feature-mcp [data-client="claudeDesktop"]');
  await expect(desktop).toBeEnabled();
  await expect(desktop).toBeChecked();
  const running = 'Claude Desktop is open. Quit it fully, then try again. Nothing was changed.';
  await page.evaluate(msg => {
    window.rejectCommand = {
      one_click_setup: msg,
      update_claude_desktop_mcp_config: msg,
      remove_claude_desktop_mcp_config: msg,
    };
  }, running);
  await mcp('setup').click();
  await page.getByRole('dialog', { name: 'Review connection setup' }).getByRole('button', { name: 'Apply setup' }).click();
  await expect(mcp('setup-result')).toHaveText(running);
  await expect(mcp('controls')).toHaveJSProperty('disabled', false);
  await expect(mcp('retry')).toBeHidden();
  await page.getByRole('button', { name: 'Apply to Claude Desktop', exact: true }).click();
  await expect(mcp('setup-result')).toHaveText(running);
  await expect(mcp('controls')).toHaveJSProperty('disabled', false);
  await expect(mcp('retry')).toBeHidden();
  await page.getByRole('button', { name: 'Disconnect Claude Desktop', exact: true }).click();
  await page.getByRole('dialog', { name: 'Disconnect Claude Desktop?' }).getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(mcp('setup-result')).toHaveText(running);
  await expect(mcp('controls')).toHaveJSProperty('disabled', false);
  await expect(mcp('retry')).toBeHidden();

  // If Claude Desktop is opened mid-setup after earlier steps were written, treat as unfinished setup.
  const openedDuringSetup = 'Claude Desktop was opened during setup. Its settings were not changed, but earlier steps were completed. Quit it fully, then run setup again.';
  await page.evaluate(msg => { window.rejectCommand = { one_click_setup: msg }; }, openedDuringSetup);
  await mcp('setup').click();
  await page.getByRole('dialog', { name: 'Review connection setup' }).getByRole('button', { name: 'Apply setup' }).click();
  await expect(mcp('error')).toBeVisible();
  await expect(mcp('error')).toContainText(openedDuringSetup);
  await expect(mcp('error')).not.toContainText('Nothing was changed');
  await expect(mcp('setup-result')).not.toContainText('Nothing was changed');
  await expect(mcp('controls')).toHaveJSProperty('disabled', true);
  await expect(mcp('setup')).toBeDisabled();
  await expect(mcp('retry')).toBeVisible();
});

test('MCP errors do not mutate Setup and an unreleased native workflow stays locked', async ({ page }) => {
  await open(page); await show(page, 'setup'); await show(page, 'mcp');
  await page.evaluate(() => { window.failNext = 'update_codex_mcp_config'; }); await page.getByRole('button', { name: 'Apply to Codex', exact: true }).click();
  await expect(field(page, 'mcp', 'error')).toContainText('update_codex_mcp_config');
  expect((await commands(page, 'update_codex_mcp_config')).length).toBe(1);
  await show(page, 'setup'); await expect(field(page, 'setup', 'error')).toBeHidden();
  await show(page, 'mcp'); await expect(field(page, 'mcp', 'retry')).toBeVisible();
  await field(page, 'mcp', 'retry').click();
  await expect(field(page, 'mcp', 'check')).toBeEnabled();
  await page.evaluate(() => { window.failNext = 'finish_ui_operation'; });
  await field(page, 'mcp', 'check').click(); await expect(field(page, 'mcp', 'error')).toContainText('Operation state is unknown');
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
});

test('first initialization waits for other feature completion, then Root-style rendering initializes once', async ({ page }) => {
  await open(page); await show(page, 'setup');
  await page.evaluate(() => { window.hold = 'create_project'; }); await field(page, 'setup', 'create').click();
  await page.waitForFunction(() => pending.create_project);
  await show(page, 'mcp');
  await expect(field(page, 'mcp', 'status')).toContainText('Waiting for the other feature');
  expect((await commands(page, 'load_config')).length).toBe(0);
  await page.evaluate(() => {
    window.addEventListener('creator-feature-state', () => { void CreatorFeaturePages.show('mcp'); });
    window.hold = null; pending.create_project();
  });
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  expect((await commands(page, 'load_config')).length).toBe(1);
  expect((await commands(page, 'create_project')).length).toBe(1);
});

test('guide never acknowledges completion if releasing its workflow fails', async ({ page }) => {
  await open(page, { guide: true }); await show(page, 'mcp');
  await page.evaluate(() => { window.failNext = 'finish_ui_operation'; }); await field(page, 'mcp', 'guide-skip').click();
  await expect(field(page, 'mcp', 'guide-dialog')).toBeVisible();
  await expect(field(page, 'mcp', 'guide-error')).toContainText('Operation state is unknown');
  expect((await commands(page, 'save_config')).length).toBe(1);
  await field(page, 'mcp', 'guide-skip').click();
  expect((await commands(page, 'save_config')).length).toBe(1);
});

for (const settings of [{ productStatus: 'current' }, { productStatus: 'none' }, { productStatus: 'identical' }, { productRecoveryCompleted: true }]) test(`healthy saved settings stay out of the connection page: ${JSON.stringify(settings)}`, async ({ page }) => {
  await open(page, settings); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  await expect(field(page, 'mcp', 'product-panel')).toBeHidden();
  await expect(field(page, 'mcp', 'retry')).toBeHidden();
  await page.getByText('Advanced settings', { exact: true }).click();
  await expect(field(page, 'mcp', 'product-review-advanced')).toBeEnabled();
  await field(page, 'mcp', 'product-review-advanced').click();
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  await expect(field(page, 'mcp', 'product-panel')).toBeHidden();
  expect(await page.evaluate(() => lastProductReview.approved)).toBe(false);
  expect((await commands(page, 'load_config')).length).toBe(1);
  await show(page, 'setup'); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  await page.evaluate(() => { window.approveProduct = true; }); await field(page, 'mcp', 'product-review-advanced').click();
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  await expect(field(page, 'mcp', 'product-panel')).toBeHidden();
  expect(await page.evaluate(() => lastProductReview.approved)).toBe(settings.productStatus !== 'none');
  expect((await commands(page, 'load_config')).length).toBe(settings.productStatus === 'none' ? 1 : 2);
  expect((await commands(page, 'save_config')).length).toBe(0);
});

for (const issue of ['conflict', 'legacy-only', 'recovery']) test(`a cancelled review cannot preserve Ready after new native ${issue}`, async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await page.getByText('Advanced settings', { exact: true }).click();
  await page.evaluate(issue => {
    if (issue === 'recovery') window.productRecovery = [{ journal: '/new/recovery', historical_completed: false, files: [] }];
    else window.productStatus = issue;
  }, issue);
  await field(page, 'mcp', 'product-review-advanced').click();
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
  await expect(field(page, 'mcp', 'product-panel')).toBeVisible();
  await expect(field(page, 'mcp', 'product-status')).toContainText('Review stopped. Earlier completed changes may remain.');
  expect((await commands(page, 'load_config')).length).toBe(1);
  expect((await commands(page, 'save_config')).length).toBe(0);
});

test('a healthy cancelled review never unlocks an uncertain workflow release', async ({ page }) => {
  await open(page, { productStatus: 'none' }); await show(page, 'mcp');
  await page.getByText('Advanced settings', { exact: true }).click();
  await page.evaluate(() => { window.failNext = 'finish_ui_operation'; });
  await field(page, 'mcp', 'product-review-advanced').click();
  await expect(field(page, 'mcp', 'error')).toContainText('Close and reopen Hub');
  await expect(field(page, 'mcp', 'product-diagnostic')).toContainText('Operation state is unknown');
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
  await expect(field(page, 'mcp', 'product-panel')).toBeVisible();
  expect((await commands(page, 'load_config')).length).toBe(1);
});

test('empty settings review cannot unlock an initially failed load', async ({ page }) => {
  await open(page, { productStatus: 'none', fail: 'load_config' }); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
  await page.evaluate(() => { window.approveProduct = true; });
  await field(page, 'mcp', 'product-review').click();
  expect(await page.evaluate(() => lastProductReview.approved)).toBe(false);
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
  expect((await commands(page, 'load_config')).length).toBe(1);
});

test('ordinary MCP errors keep the existing Check control without startup Retry or settings panel', async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await page.evaluate(() => { window.failNext = 'get_onboarding_status'; }); await field(page, 'mcp', 'check').click();
  await expect(field(page, 'mcp', 'error')).toContainText('get_onboarding_status');
  await expect(field(page, 'mcp', 'check')).toBeEnabled();
  await expect(field(page, 'mcp', 'retry')).toBeHidden();
  await expect(field(page, 'mcp', 'product-panel')).toBeHidden();
  await field(page, 'mcp', 'check').click();
  await expect(field(page, 'mcp', 'error')).toBeHidden();
  expect((await commands(page, 'load_config')).length).toBe(1);
});

test('saved-settings status failures expose recovery actions outside the disabled main form', async ({ page }) => {
  await open(page, { fail: 'product_settings_status' }); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'product-panel')).toBeVisible();
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
  await expect(field(page, 'mcp', 'product-review')).toBeEnabled();
  await expect(field(page, 'mcp', 'product-status')).toContainText('We could not finish checking');
  await expect(field(page, 'mcp', 'product-diagnostic')).toContainText('product_settings_status');
  await expect(field(page, 'mcp', 'product-diagnostic')).not.toBeVisible();
  await expect(field(page, 'mcp', 'retry')).toBeVisible();
  expect((await commands(page, 'load_config')).length).toBe(0);
});

for (const width of [390, 940]) test(`saved setup has clear actions and optional technical detail at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 800 });
  await open(page, { shell: true, productStatus: 'conflict' });
  await selectSuiteView(page, 'mcp');
  await expect(field(page, 'mcp', 'product-title')).toHaveText('Use your saved MCP setup');
  await expect(field(page, 'mcp', 'product-review')).toHaveText('Back up and continue');
  await expect(field(page, 'mcp', 'product-status')).toContainText('current preferences and projects');
  await expect(field(page, 'mcp', 'product-evidence')).not.toBeVisible();
  await expect(field(page, 'mcp', 'product-details')).not.toHaveAttribute('open');
  expect(await commands(page, 'review_product_settings')).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath(`saved-setup-${width}.png`) });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await field(page, 'mcp', 'product-details').locator('summary').click();
  await expect(field(page, 'mcp', 'product-evidence')).toBeVisible();
  await field(page, 'mcp', 'product-details').locator('summary').click();
  await field(page, 'mcp', 'product-later').click();
  await expect(page.locator('#view-projects')).toBeVisible();
  await expect(page.locator('#view-native-features')).toBeHidden();
  expect(await commands(page, 'review_product_settings')).toEqual([]);
  expect(await commands(page, 'load_config')).toEqual([]);
  expect(await commands(page, 'save_config')).toEqual([]);
});

for (const settings of [{ productStatus: 'conflict' }, { productStatus: 'legacy-only' }, { productRecovery: true }]) test(`retained settings review stays outside locked form: ${JSON.stringify(settings)}`, async ({ page }) => {
  await open(page, settings); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
  await expect(field(page, 'mcp', 'product-review')).toBeEnabled();
  await expect(field(page, 'mcp', 'product-panel')).toBeVisible();
  await expect(field(page, 'mcp', 'retry')).toBeHidden();
  await expect(field(page, 'mcp', 'product-evidence')).toContainText('/retained/evidence.json');
  expect((await commands(page, 'load_config')).length).toBe(0);
  await field(page, 'mcp', 'product-review').click();
  await expect(field(page, 'mcp', 'product-status')).toContainText('Review stopped. Earlier completed changes may remain.');
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
  expect(await page.evaluate(() => lastProductReview)).toMatchObject({ approved: false, status: settings.productStatus || 'current' });
  expect((await commands(page, 'load_config')).length).toBe(0);
  expect((await commands(page, 'save_config')).length).toBe(0);
  await page.evaluate(() => { window.approveProduct = true; }); await field(page, 'mcp', 'product-review').click();
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  expect(await page.evaluate(() => lastProductReview)).toMatchObject({ approved: true, status: settings.productStatus || 'current' });
  await expect(field(page, 'mcp', 'product-status')).toContainText('Your saved setup is ready.');
  expect((await commands(page, 'load_config')).length).toBe(1);
  expect(await page.evaluate(() => savedConfig.unrelatedSetting)).toBe('preserve');
  expect((await commands(page, 'save_config')).length).toBe(0);
  if (settings.productStatus) {
    await field(page, 'mcp', 'product-details').locator('summary').click();
    await field(page, 'mcp', 'product-check').click();
    await expect(field(page, 'mcp', 'setup')).toBeEnabled();
    await expect(field(page, 'mcp', 'product-status')).toContainText('Your saved setup is ready.');
    expect((await commands(page, 'review_product_settings')).length).toBe(2);
    expect((await commands(page, 'load_config')).length).toBe(1);
    expect((await commands(page, 'save_config')).length).toBe(0);
  }
});

test('a new pending recovery after approved conflict still locks the form for explicit review', async ({ page }) => {
  await open(page, { productStatus: 'conflict' }); await show(page, 'mcp');
  await page.evaluate(() => { window.approveProduct = true; }); await field(page, 'mcp', 'product-review').click();
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  await page.evaluate(() => { window.productRecovery = [{ journal: '/retained/new-recovery', historical_completed: false, completed: false, files: [] }]; });
  await field(page, 'mcp', 'product-details').locator('summary').click();
  await field(page, 'mcp', 'product-check').click();
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
  await expect(field(page, 'mcp', 'product-status')).toContainText('An earlier settings change did not finish');
  await expect(field(page, 'mcp', 'product-review')).toBeEnabled();
  expect((await commands(page, 'review_product_settings')).length).toBe(1);
  expect((await commands(page, 'load_config')).length).toBe(1);
  expect((await commands(page, 'save_config')).length).toBe(0);
});

test('protected load refusal leaves settings review reachable and does not replace retained configuration', async ({ page }) => {
  await open(page, { fail: 'load_config' }); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeDisabled();
  await expect(field(page, 'mcp', 'product-diagnostic')).toContainText('load_config');
  await expect(field(page, 'mcp', 'error')).toContainText('Your saved setup could not be checked');
  await expect(field(page, 'mcp', 'product-panel')).toBeVisible();
  await expect(field(page, 'mcp', 'product-review')).toBeEnabled();
  await field(page, 'mcp', 'product-review').click();
  expect((await commands(page, 'load_config')).length).toBe(1);
  await page.evaluate(() => { window.approveProduct = true; }); await field(page, 'mcp', 'product-review').click();
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  expect((await commands(page, 'load_config')).length).toBe(2);
  await expect(field(page, 'mcp', 'retry')).toBeHidden();
  expect((await commands(page, 'save_config')).length).toBe(0);
});

test('project feedback initializes read-only and saves exact scoped DTOs without launcher changes', async ({ page }) => {
  await open(page, { feedbackDocuments: { '/projects/Creator': { feedbackEnabled: false, usageCheckInsEnabled: false, unrelated: 'keep' },
    '/projects/Other': { feedbackEnabled: true, usageCheckInsEnabled: true, unrelated: 'other' } } });
  await show(page, 'mcp');
  await expect(field(page, 'mcp', 'feedback-enabled')).toBeEnabled();
  await expect(field(page, 'mcp', 'feedback-enabled')).not.toBeChecked();
  await expect(field(page, 'mcp', 'feedback-usage')).toBeDisabled();
  expect((await commands(page, 'get_project_feedback_settings')).map(call => call.args.args)).toEqual([{ unityProjectPath: '/projects/Creator' }]);
  expect(await commands(page, 'set_project_feedback_settings')).toEqual([]);
  await field(page, 'mcp', 'feedback-enabled').check(); await field(page, 'mcp', 'feedback-usage').check();
  expect(await commands(page, 'set_project_feedback_settings')).toEqual([]);
  await field(page, 'mcp', 'feedback-save').click();
  await expect(field(page, 'mcp', 'feedback-status')).toContainText('Preferences saved and checked');
  expect((await commands(page, 'set_project_feedback_settings'))[0].args.args).toEqual({ unityProjectPath: '/projects/Creator', enabled: true, usageCheckIns: true });
  expect((await commands(page, 'get_project_feedback_settings')).length).toBe(2);
  await field(page, 'mcp', 'feedback-enabled').uncheck();
  await expect(field(page, 'mcp', 'feedback-usage')).not.toBeChecked();
  await expect(field(page, 'mcp', 'feedback-usage')).toBeDisabled();
  await field(page, 'mcp', 'feedback-save').click();
  await expect(field(page, 'mcp', 'feedback-status')).toContainText('Preferences saved and checked');
  expect((await commands(page, 'set_project_feedback_settings'))[1].args.args).toEqual({ unityProjectPath: '/projects/Creator', enabled: false, usageCheckIns: false });
  expect(await page.evaluate(() => feedbackDocuments)).toEqual({ '/projects/Creator': { feedbackEnabled: false, usageCheckInsEnabled: false, unrelated: 'keep' },
    '/projects/Other': { feedbackEnabled: true, usageCheckInsEnabled: true, unrelated: 'other' } });
  expect(await commands(page, 'save_config')).toEqual([]);
  expect(await page.evaluate(() => savedConfig.unrelatedSetting)).toBe('preserve');
});

test('feedback follows the checked draft project, retains navigation state and refuses unchecked or invalid paths', async ({ page }) => {
  await open(page, { feedbackDocuments: { '/projects/Other': { feedbackEnabled: true, usageCheckInsEnabled: true } } }); await show(page, 'mcp');
  await field(page, 'mcp', 'project').fill('/projects/Other');
  await expect(field(page, 'mcp', 'feedback-save')).toBeDisabled();
  await field(page, 'mcp', 'feedback-save').dispatchEvent('click');
  expect(await commands(page, 'set_project_feedback_settings')).toEqual([]);
  await field(page, 'mcp', 'check').click();
  await expect(field(page, 'mcp', 'feedback-enabled')).toBeChecked();
  await expect(field(page, 'mcp', 'feedback-usage')).toBeChecked();
  await expect(field(page, 'mcp', 'feedback-status')).toContainText('/projects/Other/.bantworks-mcp/feedback/MCP_FEEDBACK.md');
  await show(page, 'setup'); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'feedback-usage')).toBeChecked();
  expect((await commands(page, 'get_project_feedback_settings')).length).toBe(2);
  await field(page, 'mcp', 'feedback-usage').uncheck(); await field(page, 'mcp', 'feedback-save').click();
  await expect(field(page, 'mcp', 'feedback-status')).toContainText('Preferences saved and checked');
  expect((await commands(page, 'set_project_feedback_settings'))[0].args.args).toEqual({ unityProjectPath: '/projects/Other', enabled: true, usageCheckIns: false });
  await field(page, 'mcp', 'project').fill(''); await field(page, 'mcp', 'check').click();
  await expect(field(page, 'mcp', 'feedback-enabled')).toBeDisabled();
  await expect(field(page, 'mcp', 'feedback-status')).toContainText('valid Unity project');
  expect((await commands(page, 'get_project_feedback_settings')).length).toBe(3);
});

for (const fixture of [{ invalidProject: true }, { invalidFeedback: true }]) test(`feedback rejects invalid project/response: ${JSON.stringify(fixture)}`, async ({ page }) => {
  await open(page, fixture); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'feedback-enabled')).toBeDisabled();
  await expect(field(page, 'mcp', 'feedback-save')).toBeDisabled();
  if (fixture.invalidProject) expect(await commands(page, 'get_project_feedback_settings')).toEqual([]);
  else await expect(field(page, 'mcp', 'feedback-error')).toContainText('response is incomplete');
  await field(page, 'mcp', 'feedback-save').dispatchEvent('click');
  expect(await commands(page, 'set_project_feedback_settings')).toEqual([]);
});

test('feedback read failure stays local and explicitly retries without rewriting any settings', async ({ page }) => {
  await open(page, { fail: 'get_project_feedback_settings' }); await show(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  await expect(field(page, 'mcp', 'feedback-error')).toContainText('get_project_feedback_settings');
  await expect(field(page, 'mcp', 'feedback-save')).toBeDisabled();
  await field(page, 'mcp', 'feedback-check').click();
  await expect(field(page, 'mcp', 'feedback-enabled')).toBeEnabled();
  await expect(field(page, 'mcp', 'feedback-error')).toBeHidden();
  expect((await commands(page, 'get_project_feedback_settings')).length).toBe(2);
  expect(await commands(page, 'set_project_feedback_settings')).toEqual([]);
  expect(await commands(page, 'save_config')).toEqual([]);
});

test('late feedback reads cannot populate a different project or authorize its save', async ({ page }) => {
  await open(page, { feedbackDocuments: { '/projects/Creator': { feedbackEnabled: true, usageCheckInsEnabled: true } } }); await show(page, 'mcp');
  await page.evaluate(() => { window.hold = 'get_project_feedback_settings'; });
  await field(page, 'mcp', 'feedback-check').click();
  await page.waitForFunction(() => pending.get_project_feedback_settings);
  await field(page, 'mcp', 'project').evaluate(input => { input.value = '/projects/Other'; input.dispatchEvent(new Event('input')); });
  await page.evaluate(() => { window.hold = null; pending.get_project_feedback_settings(); });
  await expect(page.locator('#feature-mcp')).toHaveAttribute('aria-busy', 'false');
  await expect(field(page, 'mcp', 'feedback-enabled')).not.toBeChecked();
  await expect(field(page, 'mcp', 'feedback-save')).toBeDisabled();
  await field(page, 'mcp', 'feedback-save').dispatchEvent('click');
  expect(await commands(page, 'set_project_feedback_settings')).toEqual([]);
  await field(page, 'mcp', 'check').click();
  await expect(field(page, 'mcp', 'feedback-enabled')).toBeEnabled();
  await expect(field(page, 'mcp', 'feedback-enabled')).not.toBeChecked();
  expect((await commands(page, 'get_project_feedback_settings')).at(-1).args.args).toEqual({ unityProjectPath: '/projects/Other' });
});

test('feedback save rechecks its project after acquiring the native workflow', async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await field(page, 'mcp', 'feedback-enabled').check();
  await page.evaluate(() => { window.hold = 'begin_ui_operation'; });
  await field(page, 'mcp', 'feedback-save').click(); await page.waitForFunction(() => pending.begin_ui_operation);
  await field(page, 'mcp', 'project').evaluate(input => { input.value = '/projects/Other'; input.dispatchEvent(new Event('input')); });
  await page.evaluate(() => { window.hold = null; pending.begin_ui_operation(); });
  await expect(field(page, 'mcp', 'error')).toContainText('Project changed before feedback could be saved');
  expect(await commands(page, 'set_project_feedback_settings')).toEqual([]);
  await expect(field(page, 'mcp', 'feedback-save')).toBeDisabled();
});

test('feedback duplicate saves are blocked and an unknown partial write requires a read-only check', async ({ page }) => {
  await open(page, { feedbackFailureAfterSave: true }); await show(page, 'mcp');
  await field(page, 'mcp', 'feedback-enabled').check(); await field(page, 'mcp', 'feedback-usage').check();
  await page.evaluate(() => { window.hold = 'set_project_feedback_settings'; });
  await field(page, 'mcp', 'feedback-save').click(); await page.waitForFunction(() => pending.set_project_feedback_settings);
  await field(page, 'mcp', 'feedback-save').dispatchEvent('click');
  expect((await commands(page, 'set_project_feedback_settings')).length).toBe(1);
  await page.evaluate(() => { window.hold = null; pending.set_project_feedback_settings(); });
  await expect(field(page, 'mcp', 'feedback-error')).toContainText('<img src=x onerror=alert(1)>');
  expect(await field(page, 'mcp', 'feedback-error').locator('img').count()).toBe(0);
  await expect(field(page, 'mcp', 'feedback-status')).toContainText('outcome is unknown');
  await expect(field(page, 'mcp', 'feedback-save')).toBeDisabled();
  expect((await commands(page, 'get_project_feedback_settings')).length).toBe(1);
  await field(page, 'mcp', 'feedback-check').click();
  await expect(field(page, 'mcp', 'feedback-enabled')).toBeChecked();
  await expect(field(page, 'mcp', 'feedback-usage')).toBeChecked();
  await expect(field(page, 'mcp', 'feedback-error')).toBeHidden();
  expect((await commands(page, 'set_project_feedback_settings')).length).toBe(1);
  expect(await commands(page, 'save_config')).toEqual([]);
});

test('feedback save reports uncertain readback and never acknowledges a failed workflow release', async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await field(page, 'mcp', 'feedback-enabled').check();
  await page.evaluate(() => { window.failNext = 'get_project_feedback_settings'; });
  await field(page, 'mcp', 'feedback-save').click();
  await expect(field(page, 'mcp', 'error')).toContainText('could not be verified after saving');
  await expect(field(page, 'mcp', 'feedback-save')).toBeDisabled();
  await field(page, 'mcp', 'feedback-check').click();
  await expect(field(page, 'mcp', 'feedback-enabled')).toBeChecked();
  await page.evaluate(() => { window.failNext = 'finish_ui_operation'; });
  await field(page, 'mcp', 'feedback-save').click();
  await expect(field(page, 'mcp', 'error')).toContainText('Operation state is unknown');
  await expect(field(page, 'mcp', 'feedback-status')).not.toContainText('Preferences saved and checked');
  await expect(field(page, 'mcp', 'feedback-save')).toBeDisabled();
  expect((await commands(page, 'set_project_feedback_settings')).length).toBe(2);
});

test('feedback readback drift displays actual preferences without claiming the requested save', async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await field(page, 'mcp', 'feedback-enabled').check();
  await page.evaluate(() => { window.hold = 'get_project_feedback_settings'; });
  await field(page, 'mcp', 'feedback-save').click(); await page.waitForFunction(() => pending.get_project_feedback_settings);
  await page.evaluate(() => {
    window.feedbackDocuments['/projects/Creator'].feedbackEnabled = false;
    window.hold = null; pending.get_project_feedback_settings();
  });
  await expect(field(page, 'mcp', 'error')).toContainText('Read-back feedback preferences differ');
  await expect(field(page, 'mcp', 'feedback-enabled')).not.toBeChecked();
  await expect(field(page, 'mcp', 'feedback-status')).not.toContainText('Preferences saved and checked');
  expect((await commands(page, 'set_project_feedback_settings')).length).toBe(1);
});

test('MCP manual Desktop apply/disconnect and advanced options preserve unknown config fields', async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await page.getByRole('button', { name: 'Apply to Claude Desktop', exact: true }).click();
  const applied = (await commands(page, 'update_claude_desktop_mcp_config'))[0];
  expect(applied.args.args).toMatchObject({ channel: { id: 'one', unity_project_path: '/projects/Creator' }, mcpServerPath: '/private/server.mjs', toolGroups: 'core' });
  await page.getByRole('button', { name: 'Disconnect Claude Desktop', exact: true }).click();
  await page.getByRole('dialog', { name: 'Disconnect Claude Desktop?' }).getByRole('button', { name: 'Disconnect', exact: true }).click();
  expect((await commands(page, 'remove_claude_desktop_mcp_config')).length).toBe(1);
  expect((await commands(page, 'remove_claude_mcp_config')).length).toBe(0);
  await page.getByText('Advanced settings', { exact: true }).click();
  await field(page, 'mcp', 'server').fill('/private/new-server.mjs'); await field(page, 'mcp', 'groups').selectOption('read');
  await field(page, 'mcp', 'scripts').check(); await field(page, 'mcp', 'save').click();
  await expect(field(page, 'mcp', 'setup-result')).toContainText('Options saved');
  const saved = (await commands(page, 'save_config')).at(-1).args.args.config;
  expect(saved).toMatchObject({ unrelatedSetting: 'preserve', mcp_server_path: '/private/new-server.mjs', tool_groups: 'read', enable_custom_scripts: true });
  expect((await commands(page, 'set_unity_custom_scripts')).at(-1).args.args).toEqual({ unityProjectPath: '/projects/Creator', enabled: true });
  expect((await commands(page, 'update_codex_mcp_config')).at(-1).args.args.toolGroups).toBe('read');
});

test('hide during reviewed setup cancels its dialog, releases workflow and never writes setup', async ({ page }) => {
  await open(page); await show(page, 'mcp'); await field(page, 'mcp', 'setup').click();
  await expect(page.getByRole('dialog', { name: 'Review connection setup' })).toBeVisible();
  await page.evaluate(() => CreatorFeaturePages.hide());
  await expect.poll(async () => (await commands(page, 'begin_ui_operation')).length - (await commands(page, 'finish_ui_operation')).length).toBe(0);
  expect((await commands(page, 'one_click_setup')).length).toBe(0);
  expect(await page.evaluate(() => CreatorFeaturePages.dispose())).toBe(true);
  expect(await page.evaluate(() => Boolean(events['feature-event']))).toBe(false);
});

test('persistent notice requires consent and storage verification before hiding', async ({ page }) => {
  await open(page); await show(page, 'mcp');
  await field(page, 'mcp', 'notice-remember').check(); await field(page, 'mcp', 'notice-close').click();
  const modal = page.getByRole('dialog', { name: 'Confirm hiding this notice' });
  await expect(modal.getByRole('button', { name: 'Confirm and hide' })).toBeDisabled();
  await modal.getByRole('checkbox').check();
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('Fixture storage denied'); }; });
  await modal.getByRole('button', { name: 'Confirm and hide' }).click();
  await expect(field(page, 'mcp', 'notice')).toBeVisible();
  await expect(field(page, 'mcp', 'error')).toContainText('warning remains visible');
});

async function layoutProblems(page, selector) {
  return page.locator(selector).evaluate(root => {
    const items = [];
    const controls = 'button, input, select, textarea, progress';
    const add = (element, rect, kind) => {
      if (rect.width > 0 && rect.height > 0) items.push({ element, rect, kind,
        label: `${element.tagName.toLowerCase()}[${element.dataset.field || element.id || element.textContent.trim().slice(0, 45)}]` });
    };
    for (const element of root.querySelectorAll('*')) {
      if (!element.checkVisibility({ checkVisibilityCSS: true })) continue;
      if (element.matches(controls)) {
        add(element, element.getBoundingClientRect(), 'control');
      } else if (!element.closest(controls) && getComputedStyle(element).visibility === 'visible') {
        for (const child of element.childNodes) {
          if (child.nodeType !== Node.TEXT_NODE || !child.textContent.trim()) continue;
          const range = document.createRange(); range.selectNodeContents(child);
          for (const rect of range.getClientRects()) add(element, rect, 'text');
        }
      }
    }
    const problems = items.filter(({ rect }) => rect.left < -0.5 || rect.right > innerWidth + 0.5)
      .map(({ label, rect }) => ({ kind: 'horizontal-overflow', label, rect: rect.toJSON() }));
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (a.element === b.element) continue;
      if (Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left) > 1
        && Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top) > 1) {
        problems.push({ kind: 'overlap', a: a.label, b: b.label, aRect: a.rect.toJSON(), bRect: b.rect.toJSON() });
      }
    }
    return problems.slice(0, 12);
  });
}

test('feature-load failure stays visible and reopening recovers without changing settings or duplicating pages', async ({ page }) => {
  let requests = 0;
  await page.route('**/features/setup.js', route => ++requests === 1 ? route.abort('failed') : route.continue());
  await open(page);
  const before = await page.evaluate(() => JSON.stringify(savedConfig));
  expect(await show(page, 'setup')).toBe(false);
  const failure = page.locator('#feature-setup');
  await expect(failure.getByRole('alert')).toContainText('Project Setup could not open');
  await expect(failure.getByRole('alert')).toContainText('Close and reopen Hub');
  expect(await page.evaluate(() => CreatorFeaturePages.busy())).toBe(false);
  // Ordinary shell renders must not repeatedly fetch a failed module.
  expect(await show(page, 'setup')).toBe(false);
  expect(requests).toBe(1);
  expect(await show(page, 'mcp')).toBe(true);
  await expect(failure).toBeHidden();
  await expect(page.locator('#feature-mcp')).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(savedConfig))).toBe(before);
  expect(await commands(page, 'save_config')).toEqual([]);
  await page.reload();
  expect(await show(page, 'setup')).toBe(true);
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  expect(requests).toBe(2);
  expect(await page.locator('#feature-setup').count()).toBe(1);
  expect((await commands(page, 'probe_environment')).length).toBe(1);
  expect(await page.evaluate(() => JSON.stringify(savedConfig))).toBe(before);
  expect(await commands(page, 'save_config')).toEqual([]);
  expect(await page.locator('iframe').count()).toBe(0);
});

test('feature-load mount error cannot break other pages or survive disposal as a blank cached page', async ({ page }) => {
  await page.route('**/features/setup.js', route => route.fulfill({ contentType: 'text/javascript',
    body: 'export function mount() { throw new Error("Fixture mount failure"); }' }));
  await open(page);
  expect(await show(page, 'setup')).toBe(false);
  await expect(page.locator('#feature-setup').getByRole('alert')).toContainText('Close and reopen Hub');
  await expect(page.locator('#feature-setup details')).not.toHaveAttribute('open');
  await expect(page.locator('#feature-setup details p')).not.toBeVisible();
  await expect(page.locator('#feature-setup').getByRole('button', { name: 'Back to Home' })).toBeVisible();
  await page.locator('#feature-setup summary').click();
  await expect(page.locator('#feature-setup details p')).toHaveText('Error: Fixture mount failure');
  expect(await show(page, 'mcp')).toBe(true);
  await expect(page.locator('#feature-setup')).toBeHidden();
  expect(await page.evaluate(() => CreatorFeaturePages.dispose())).toBe(true);
  expect(await page.locator('#view-native-features > section').count()).toBe(0);
  expect(await show(page, 'mcp')).toBe(true);
  expect(await commands(page, 'save_config')).toEqual([]);
});

for (const width of [1280, 390, 320]) test(`actual Root feature layouts have no overlap and centered dialogs at ${width}px`, async ({ page }, testInfo) => {
  const height = 780;
  await page.setViewportSize({ width, height }); await open(page, { shell: true });
  await expect(page.locator('#catalog-status')).toContainText('Update check complete');
  await selectSuiteView(page, 'setup');
  await expect(field(page, 'setup', 'create')).toBeEnabled();
  const capture = async (name, fullPage = true) => {
    const screenshot = testInfo.outputPath(`${width}-${name}.png`);
    await page.screenshot({ path: screenshot, fullPage });
    await testInfo.attach(name, { path: screenshot, contentType: 'image/png' });
  };
  const checkPage = async feature => {
    await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))); });
    expect(await page.locator('iframe').count()).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await layoutProblems(page, `#feature-${feature}`)).toEqual([]);
    expect(await helpOcclusion(page, `#feature-${feature} :is(button, input, select):not(details:not([open]) *)`)).toBeNull();
    await page.evaluate(() => scrollTo(0, 0));
  };
  const checkDialog = async (dialog, name, selector = '[open].feature-dialog') => {
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2);
    expect(Math.abs(box.y + box.height / 2 - height / 2)).toBeLessThan(2);
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(await layoutProblems(page, selector)).toEqual([]);
    await capture(name, false);
  };
  const checkHelp = async feature => {
    await page.locator('#context-help-open').click();
    await expect(page.locator('#context-help-title')).toHaveText(feature === 'setup' ? 'Project Setup help' : 'Creator Works MCP help');
    await expect(page.locator('#hub-help-content')).toBeHidden();
    await page.locator('#feature-help-content details').first().locator('summary').click();
    await checkDialog(page.locator('#context-help-dialog'), `${feature}-help`, '#context-help-dialog');
    await page.locator('#context-help-close').click();
  };
  await checkPage('setup'); await capture('setup');
  await checkHelp('setup');
  await field(page, 'setup', 'existing-tab').click();
  await checkPage('setup'); await capture('setup-existing');
  await selectSuiteView(page, 'mcp');
  await expect(field(page, 'mcp', 'setup')).toBeEnabled();
  await checkPage('mcp'); await capture('mcp');
  await checkHelp('mcp');
  await field(page, 'mcp', 'guide').click();
  await checkDialog(field(page, 'mcp', 'guide-dialog'), 'mcp-guide');
  await page.keyboard.press('Escape');
  await field(page, 'mcp', 'notice-remember').check(); await field(page, 'mcp', 'notice-close').click();
  await checkDialog(page.getByRole('dialog', { name: 'Confirm hiding this notice' }), 'mcp-consent');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await field(page, 'mcp', 'setup').click();
  await checkDialog(page.getByRole('dialog', { name: 'Review connection setup' }), 'mcp-setup-review');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => calls.filter(call => ['start_hosted_app', 'hosted_app_call', 'stop_hosted_app'].includes(call.command)))).toEqual([]);
});

test('Linux local source pages label unsigned code, pick natively, refuse drift and recover', async ({ page }) => {
  await open(page, { shell: true, linux: true, local: true });
  await expect(page.locator('#platform-status')).toHaveText('Linux · Local unsigned build');
  await expect(page.locator('#convergence-reopen')).toBeHidden();
  await selectSuiteView(page, 'setup');
  await expect(field(page, 'setup', 'controls')).toHaveJSProperty('disabled', false);
  await selectSuiteView(page, 'mcp');
  const mcp = name => field(page, 'mcp', name);
  await expect(mcp('local-status')).toHaveText('Using the server built with this Hub.');
  await expect(mcp('server')).toBeHidden();
  await expect(mcp('review')).toBeHidden();
  await mcp('local-choose').click();
  await expect(mcp('local-choose')).toBeEnabled();
  await expect(mcp('local-reset')).toBeHidden();
  await page.evaluate(() => { window.picked = { path: '/home/user/<tag>.mjs', sha256: 'a'.repeat(64) }; });
  await mcp('local-choose').click();
  await expect(mcp('local-status')).toContainText('/home/user/<tag>.mjs');
  await expect(mcp('local-status')).toContainText('a'.repeat(64));
  expect((await commands(page, 'choose_local_mcp')).map(c => c.args.args)).toEqual([{}, {}]);
  await expect(mcp('setup')).toBeEnabled();
  await page.evaluate(() => { window.localBuild = { issue: 'MCP changed. Choose it again.' }; });
  await mcp('check').click();
  await expect(mcp('local-status')).toHaveText('MCP changed. Choose it again.');
  await expect(mcp('setup')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Apply to Codex' })).toBeDisabled();
  await mcp('local-reset').click();
  await expect(mcp('setup')).toBeEnabled();
  expect(await commands(page, 'one_click_setup')).toEqual([]);
  expect(await commands(page, 'update_codex_mcp_config')).toEqual([]);
  expect(await commands(page, 'save_config')).toEqual([]);
});

test('Windows integrated MCP retains its normal signed setup without local actions', async ({ page }) => {
  await open(page, { shell: true, slowWindowsCheck: true });
  await selectSuiteView(page, 'mcp');
  const mcp = name => field(page, 'mcp', name);
  await expect(mcp('controls')).toHaveJSProperty('disabled', false);
  await expect(page.locator('#platform-status')).toHaveText('Windows');
  await expect(mcp('local-choose')).toHaveCount(0);
  await expect(mcp('cli-approve-path')).toHaveCount(0);
  await expect(mcp('cli-choose')).toHaveCount(0);
  await expect(mcp('cli-withdraw')).toHaveCount(0);
  await expect(mcp('review')).toHaveCount(1);
  expect(await commands(page, 'local_mcp_status')).toEqual([]);
  expect(await commands(page, 'approve_path_unity_cli')).toEqual([]);

  // Non-local builds keep HEAD renderStatus behaviour: a touched Unity CLI choice and consent
  // are not reset by an unavailable refresh.
  await page.locator('summary', { hasText: 'Optional Unity CLI' }).click();
  await mcp('cli').click();
  const consentDialog = page.getByRole('dialog', { name: 'Experimental Unity CLI' });
  await consentDialog.getByRole('checkbox').check();
  await consentDialog.getByRole('button', { name: 'Agree and enable' }).click();
  await expect(mcp('cli')).toBeChecked();
  await page.evaluate(() => {
    window.localUnityCli = {
      available: false, canEnable: false, enabled: false,
      message: 'No supported, hash-verified Unity CLI found. Creator Works does not need it.',
    };
  });
  await mcp('check').click();
  await expect(mcp('cli')).toBeDisabled();
  await expect(mcp('cli')).toBeChecked();
  await page.evaluate(() => { window.localUnityCli = null; });
  await mcp('check').click();
  await expect(mcp('cli')).toBeEnabled();
  await expect(mcp('cli')).toBeChecked();
  await mcp('setup').click();
  await page.getByRole('dialog', { name: 'Review connection setup' }).getByRole('button', { name: 'Apply setup' }).click();
  expect((await commands(page, 'one_click_setup'))[0].args.args).toMatchObject({
    configureUnityCli: true,
    unityCliConsent: 'unity-cli-experimental-v1',
  });
});

test('Linux local source Unity CLI states, approval, checkbox enabling, drift and withdrawal', async ({ page }) => {
  const pathFound = {
    available: false, canEnable: false, enabled: false,
    message: 'A different Unity CLI was found at /home/user/.local/bin/unity. Hub supports pinned Unity CLI 1.0.0-beta.9. You can approve yours or choose another file.',
    local: { state: 'path_found', pinnedVersion: '1.0.0-beta.9', path: null, sha256: null, version: null, detectedPath: '/home/user/.local/bin/unity', canApprovePath: true, canWithdraw: false, issue: null },
  };
  await open(page, { local: true, linux: true, localUnityCli: pathFound });
  await show(page, 'mcp');
  const mcp = name => field(page, 'mcp', name);
  await page.locator('summary', { hasText: 'Optional Unity CLI' }).click();

  // Different CLI on PATH: message explains pinned version and approval; checkbox stays disabled.
  await expect(mcp('cli-status')).toContainText('different Unity CLI');
  await expect(mcp('cli-status')).toContainText('1.0.0-beta.9');
  await expect(mcp('cli')).toBeDisabled();
  await expect(mcp('cli-approve-path')).toBeVisible();
  await expect(mcp('cli-choose')).toBeVisible();
  await expect(mcp('cli-withdraw')).toBeHidden();

  // Approving from PATH sends no path argument and enables checkbox when project requirements pass.
  const sha = 'b'.repeat(64);
  await page.evaluate(sha => {
    window.approvedPathCli = {
      available: true, canEnable: true, enabled: false,
      message: 'Approved local Unity CLI (1.0.0-beta.13) and com.unity.pipeline detected. Optional; experimental in both Creator Hub and Unity.',
      local: { state: 'approved', pinnedVersion: '1.0.0-beta.9', path: '/home/user/.local/bin/unity', sha256: sha, version: '1.0.0-beta.13', detectedPath: null, canApprovePath: false, canWithdraw: true, issue: null },
    };
  }, sha);
  await mcp('cli-approve-path').click();
  expect((await commands(page, 'approve_path_unity_cli')).map(c => c.args.args)).toEqual([{}]);
  await expect(mcp('cli-status')).toContainText('1.0.0-beta.13');
  await expect(mcp('cli-local-detail')).toContainText('/home/user/.local/bin/unity');
  await expect(mcp('cli-local-detail')).toContainText(sha);
  await expect(mcp('cli')).toBeEnabled();
  await expect(mcp('cli-approve-path')).toBeHidden();
  await expect(mcp('cli-withdraw')).toBeVisible();

  // Enabling checkbox still requires experimental consent and passes consent to setup.
  await mcp('cli').click();
  const consentDialog = page.getByRole('dialog', { name: 'Experimental Unity CLI' });
  await expect(consentDialog).toBeVisible();
  await consentDialog.getByRole('checkbox').check();
  await consentDialog.getByRole('button', { name: 'Agree and enable' }).click();
  await expect(mcp('cli')).toBeChecked();
  await mcp('setup').click();
  await page.getByRole('dialog', { name: 'Review connection setup' }).getByRole('button', { name: 'Apply setup' }).click();
  expect((await commands(page, 'one_click_setup'))[0].args.args).toMatchObject({
    configureUnityCli: true,
    unityCliConsent: 'unity-cli-experimental-v1',
  });

  // Missing com.unity.pipeline disables checkbox while keeping approval details visible.
  await page.evaluate(sha => {
    window.localUnityCli = {
      available: true, canEnable: false, enabled: false,
      message: 'Approved local Unity CLI (1.0.0-beta.13) ready. This project is missing com.unity.pipeline.',
      local: { state: 'approved', pinnedVersion: '1.0.0-beta.9', path: '/home/user/.local/bin/unity', sha256: sha, version: '1.0.0-beta.13', detectedPath: null, canApprovePath: false, canWithdraw: true, issue: null },
    };
  }, sha);
  await mcp('check').click();
  await expect(mcp('cli-status')).toContainText('missing com.unity.pipeline');
  await expect(mcp('cli')).toBeDisabled();
  await expect(mcp('cli-withdraw')).toBeVisible();

  // Original file changed reports drift, offers PATH re-approval and withdrawal, and disables checkbox.
  await page.evaluate(sha => {
    window.localUnityCli = {
      available: false, canEnable: false, enabled: false,
      message: 'Your approved Unity CLI is missing, unsafe or changed. Approve it again to review its SHA-256, or withdraw approval. Existing client entries keep their previous copy.',
      local: { state: 'changed', pinnedVersion: '1.0.0-beta.9', path: '/home/user/.local/bin/unity', sha256: sha, version: null, detectedPath: '/home/user/.local/bin/unity', canApprovePath: true, canWithdraw: true, issue: 'changed' },
    };
  }, sha);
  await mcp('check').click();
  await expect(mcp('cli-status')).toContainText('missing, unsafe or changed');
  await expect(mcp('cli')).toBeDisabled();
  await expect(mcp('cli-approve-path')).toBeVisible();
  await expect(mcp('cli-withdraw')).toBeVisible();

  // Withdrawing approval sends no arguments and returns to path_found state.
  await mcp('cli-withdraw').click();
  expect((await commands(page, 'withdraw_unity_cli')).map(c => c.args.args)).toEqual([{}]);
  await expect(mcp('cli-withdraw')).toBeHidden();
  await expect(mcp('cli-approve-path')).toBeVisible();
  await expect(mcp('cli')).toBeDisabled();
});

test('local standalone entries can switch with setup or Apply but never Disconnect', async ({ page }) => {
  await open(page, { local: true, linux: true, localConnections: { claude: 'legacy', antigravity: 'unknown' } });
  await show(page, 'mcp');
  const mcp = name => field(page, 'mcp', name);
  const row = id => mcp('clients').locator('.feature-client').filter({ has: page.locator(`[data-client="${id}"]`) });
  await expect(row('claude')).toContainText('Old connection');
  await expect(row('claude').getByRole('button', { name: 'Disconnect Claude Code' })).toBeDisabled();
  await expect(row('codex').getByRole('button', { name: 'Disconnect Codex' })).toBeEnabled();
  await mcp('setup').click();
  await expect(mcp('setup-result')).toContainText('Antigravity. Nothing was changed. Untick');
  await expect(page.getByRole('dialog', { name: 'Review connection setup' })).toBeHidden();
  expect(await commands(page, 'one_click_setup')).toEqual([]);
  await row('antigravity').getByRole('checkbox').uncheck();
  await mcp('setup').click();
  await page.getByRole('dialog', { name: 'Review connection setup' }).getByRole('button', { name: 'Apply setup' }).click();
  await expect(mcp('setup-result')).toContainText('Settings saved');
  expect((await commands(page, 'one_click_setup'))[0].args.args).toMatchObject({ configureClaude: true, configureAntigravity: false });
  await row('claude').getByRole('button', { name: 'Apply to Claude Code' }).click();
  await expect(mcp('setup-result')).toContainText('Claude Code settings saved');
  expect(await commands(page, 'update_claude_mcp_config')).toHaveLength(1);
});
