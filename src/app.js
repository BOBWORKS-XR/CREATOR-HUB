(() => {
  if (window.CreatorNativeSupport?.active) {
    window.CreatorUsageTerms.requireAcceptance()
      .then(() => window.CreatorNativeSupport.run())
      .catch(reason => window.CreatorNativeSupport.error(reason));
    return;
  }
  const tools = Object.freeze({
    mcp: {
      title: 'Creator Works MCP', letter: 'M', summary: 'Connect AI assistants to Unity with scene, prefab, component and asset tools.',
      facts: [['Clients', 'Codex, Claude Code and compatible MCP clients'], ['Tools', 'Scene, prefab, component and asset operations'], ['SDK support', 'Creator SDK, Banter and Unity Visual Scripting']],
    },
    setup: {
      title: 'Creator Project Setup', letter: 'P', summary: 'Install Unity modules and create or validate Creator SDK projects.',
      facts: [['Project setup', 'Pinned Unity, URP and Creator SDK recipe'], ['Build platforms', 'Android and Windows requirements'], ['Existing projects', 'Read-only inspection, reviewed repairs and settings backup']],
    },
  });
  const title = document.querySelector('#page-title');
  const trigger = document.querySelector('#suite-trigger');
  const menu = document.querySelector('#suite-menu');
  const shell = document.querySelector('#suite-shell');
  const dismiss = document.querySelector('#suite-dismiss');
  const error = document.querySelector('#action-error');
  let current = 'hub';
  let inventory = null;
  let inventoryError = '';
  let hubUpdate = null;
  let checkingHub = false;
  let windowsUpdate = null;
  let updateFailure = null;
  let previewSupported = true;
  let retainedUpdate = null;
  let startupRecoveryRetry = false;
  let startupRunning = false;
  let busy = false;
  let launchRevision = -1;
  const preferenceControls = [['preview-channel', 'preview', 'preview'],
    ['auto-download', 'auto-download', 'autoDownload'], ['restore-hosted-views', 'restore-hosted-views', 'restoreHostedViews']];
  const nativePreferences = window.CreatorHubNative.preferencesPersistence === true;
  let preferencesReady = !nativePreferences;
  let preferencesSaving = 0;
  let preferencesLoading = false;
  const legacyPreferences = {};
  const preferenceFailures = new Map();
  const byId = id => document.getElementById(id);
  const invoke = (command, args) => window.CreatorHubNative.invoke(command, args);
  const directFeatures = window.CreatorHubNative.integratedFeatures === true;
  const updateRecovery = window.CreatorHubNative.updateRecovery === true;
  let directReady = false;
  let focusConnectionHelp = false;
  const mcpRouteUpdate = window.CreatorMcpRouteUpdate.create();
  let routeRead = null;
  const routeService = { state: mcpRouteUpdate, recheck: recheckMcpRoute, openMcp: () => show('mcp') };
  window.CreatorMcpRouteUpdate.mount(byId('hub-mcp-route-update'), routeService);
  window.CreatorFeaturePages.configureMcpRouteUpdate(routeService);
  if (directFeatures) {
    current = 'projects';
    document.body.classList.add('integrated-home');
    const connectionHelp = byId('help-check-connection');
    byId('connection-help-legacy').hidden = true;
    byId('connection-help-integrated').hidden = false;
    connectionHelp.hidden = false;
    connectionHelp.addEventListener('click', () => {
      byId('context-help-dialog').close();
      focusConnectionHelp = true;
      show('mcp');
    });
    byId('restore-hosted-views').closest('label').lastChild.textContent = ' Return to last tool after updating';
    const updater = document.querySelector('.hub-update');
    updater.querySelector('.page-heading').insertBefore(byId('check-updates'), byId('hub-update-button'));
    byId('update-settings').append(document.querySelector('#view-hub > .update-preferences'));
    byId('unified-home-updater').prepend(updater);
    byId('unified-home-updater').append(byId('preferences-status'));
    byId('view-hub').classList.add('hidden');
    byId('view-projects').classList.remove('hidden');
    byId('view-projects').setAttribute('aria-labelledby', 'projects-home-title');
    byId('projects-home-title').hidden = false;
    byId('unified-home-updater').classList.remove('hidden');
    byId('hub-tab-apps').classList.add('hidden');
    byId('hub-tab-projects').classList.add('hidden');
    document.querySelector('#hub-pages .project-actions').classList.remove('hidden');
  }
  const retryPreferences = document.createElement('button');
  retryPreferences.id = 'retry-preferences'; retryPreferences.type = 'button';
  retryPreferences.className = 'text-button hidden'; retryPreferences.hidden = true;
  retryPreferences.innerHTML = '<span class="icon icon-refresh" aria-hidden="true"></span>Retry loading preferences';
  byId('preferences-status').after(retryPreferences);
  const retryStartup = document.createElement('button');
  retryStartup.id = 'retry-startup'; retryStartup.type = 'button';
  retryStartup.className = 'text-button hidden'; retryStartup.hidden = true;
  retryStartup.innerHTML = '<span class="icon icon-refresh" aria-hidden="true"></span>Try starting Hub again';
  error.after(retryStartup);
  retryStartup.addEventListener('click', () => {
    if (!retryStartup.disabled && startupRecoveryRetry) void beginStartup({ readOnly: true });
  });
  const platformLabel = () => {
    const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent;
    if (/mac/i.test(platform)) return 'macOS';
    if (/win/i.test(platform)) return 'Windows';
    if (/linux/i.test(platform)) return 'Linux';
    return 'Desktop';
  };
  const localSource = window.__CREATOR_HUB_LOCAL_SOURCE__ === true;
  const plainLinux = () => !directFeatures && platformLabel() === 'Linux' && inventory?.supported === false;
  const buildAdvice = 'This Hub was built without MCP and Project Setup. On Linux x86_64, run npm run build:linux in the source folder, then open src-tauri/target/release/creator-hub.';
  byId('platform-status').textContent = localSource ? 'Linux · Local unsigned build' : platformLabel();
  if (localSource) {
    byId('unified-home-updater').hidden = true;
    byId('convergence-reopen').classList.add('hidden');
  }
  const windowsHub = platformLabel() === 'Windows';
  const unifiedWindows = windowsHub && directFeatures;
  let pendingDownload = null;
  let checkWentOffline = false;
  let interruptedVersion = null;
  let toastTimer;
  const projectBusy = () => windowsHub && directFeatures && window.CreatorProjects.busy();
  if (unifiedWindows) {
    // Keep Cancel and recovery above long project lists, even on a different tool page.
    byId('unified-home-updater').after(error, retryStartup, byId('operation-progress'));
    window.addEventListener('creator-project-state', () => { renderState(); resumeDownload(); });
    document.addEventListener('focusout', () => {
      if (pendingDownload) setTimeout(resumeDownload, 0);
    });
    document.addEventListener('close', resumeDownload, true);
    window.addEventListener('offline', () => { checkWentOffline = true; pendingDownload = null; renderState(); });
    window.addEventListener('online', renderState);
  }
  if (typeof window.CreatorHubNative.version === 'string') document.querySelector('.footer-version').textContent = window.CreatorHubNative.version;
  for (const [id, key, field] of preferenceControls) {
    byId(id).checked = true;
    try {
      const saved = localStorage.getItem(`creator-hub.${key}`);
      byId(id).checked = saved === null || saved === 'true';
    } catch { /* Keep the default when preference storage is unavailable. */ }
    legacyPreferences[field] = byId(id).checked;
    if (nativePreferences) { byId(id).checked = false; byId(id).disabled = true; }
  }
  const automaticDownloads = () => preferencesReady && !preferencesSaving && byId('auto-download').checked;
  function preferenceError(message = '', key = 'load') {
    if (message) preferenceFailures.set(key, message);
    else preferenceFailures.delete(key);
    byId('preferences-status').textContent = [...preferenceFailures.values()].join(' ');
    byId('preferences-status').hidden = !preferenceFailures.size;
  }
  async function loadPreferences({ readOnly = false } = {}) {
    if (!nativePreferences || preferencesLoading) return;
    preferencesReady = false; preferencesLoading = true; renderState();
    try {
      const saved = await invoke('hub_preferences_status');
      if (saved !== null && (!saved || typeof saved !== 'object' || Array.isArray(saved)
        || Object.keys(saved).some(key => !preferenceControls.some(([, , field]) => field === key))
        || preferenceControls.some(([, , field]) => saved[field] !== undefined && saved[field] !== null && typeof saved[field] !== 'boolean'))) throw Error('Invalid saved Hub preferences.');
      for (const [id, key, field] of preferenceControls) {
        const value = typeof saved?.[field] === 'boolean' ? saved[field] : readOnly ? false : legacyPreferences[field];
        if (!readOnly && typeof saved?.[field] !== 'boolean') await invoke('set_hub_preference', { key, value });
        byId(id).checked = value;
      }
      preferencesReady = true;
      preferenceError();
    } catch (reason) {
      for (const [id] of preferenceControls) byId(id).checked = false;
      preferenceError(`Saved preferences could not be verified: ${String(reason)}. Automatic downloads are off. Existing records were kept.`);
    } finally {
      preferencesLoading = false; renderState();
    }
  }
  retryPreferences.addEventListener('click', () => {
    if (!retryPreferences.disabled) void loadPreferences({ readOnly: true });
  });
  function close(restore = false) {
    if (restore || menu.contains(document.activeElement)) trigger.focus({ preventScroll: true });
    shell.classList.remove('suite-expanded');
    document.body.classList.remove('suite-open');
    menu.inert = true;
    menu.setAttribute('aria-hidden', 'true');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-label', 'Open menu');
    trigger.title = 'Open menu';
  }
  function show(view, preserveError = false) {
    if (!['hub', 'projects'].includes(view) && !Object.hasOwn(tools, view)) return;
    if (directFeatures && view === 'hub') view = 'projects';
    current = view;
    close();
    if (!preserveError) error.classList.add('hidden');
    document.querySelector('#view-hub').classList.toggle('hidden', view !== 'hub');
    byId('hub-pages').classList.toggle('hidden', !['hub', 'projects'].includes(view));
    byId('view-projects').classList.toggle('hidden', view !== 'projects');
    byId('unified-home-updater').classList.toggle('hidden', !directFeatures || view !== 'projects');
    byId('check-updates').classList.toggle('hidden', view !== 'hub' && !(directFeatures && view === 'projects'));
    document.querySelector('#hub-pages .project-actions').classList.toggle('hidden', view !== 'projects');
    for (const item of byId('hub-pages').querySelectorAll('[data-view]')) {
      item.classList.toggle('current', item.dataset.view === view);
      if (item.dataset.view === view) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    if (view === 'projects') window.CreatorProjects.show();
    shell.querySelector('.suite-brand').innerHTML = '<span>CREATOR</span> <strong>HUB</strong>';
    for (const item of menu.querySelectorAll('[data-view]')) {
      const selected = item.dataset.view === (view === 'projects' ? 'hub' : view);
      item.classList.toggle('current', selected);
      if (selected) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    if (Object.hasOwn(tools, view)) {
      const tool = tools[view];
      document.querySelector('#tool-title').textContent = tool.title;
      document.querySelector('#tool-letter').textContent = tool.letter;
      document.querySelector('#tool-summary').textContent = tool.summary;
      const facts = document.querySelector('#tool-facts');
      facts.replaceChildren(...tool.facts.map(([label, value]) => {
        const row = document.createElement('div');
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = label; dd.textContent = value; row.append(dt, dd); return row;
      }));
    }
    renderState();
    const target = view === 'hub' || directFeatures || window.CreatorHosted.active(view) ? title : document.querySelector(view === 'projects' ? '#hub-tab-projects' : appState()?.builtIn ? '#builtin-title' : '#tool-title');
    target.tabIndex = -1;
    target.focus();
  }
  const hostAttempts = new Set();
  const hostOpening = new Set();
  const hostFailures = new Map();
  async function openHostedWhenReady(app) {
    if (directFeatures) return;
    const state = inventory?.apps?.find(item => item.app === app);
    if (busy || inventoryError || !inventory?.supported || hostAttempts.has(app) || window.CreatorHosted.active(app)
      || !(state?.installed && state.trusted && state.hostedPreview && state.hostedCompatible === true && !state.issue)) return;
    hostAttempts.add(app);
    hostOpening.add(app);
    hostFailures.delete(app);
    busy = true; renderState();
    try {
      await window.CreatorHosted.start(app);
      if (current === app) show(app, true);
    } catch (reason) {
      hostFailures.set(app, String(reason));
      if (current === app && !state.builtIn) {
        // Companion installations retain their normal fallback controls.
        error.textContent = String(reason);
        error.classList.remove('hidden');
      }
    } finally {
      hostOpening.delete(app);
      busy = false;
      renderState();
      // A section selected during another startup must not need a second click.
      if (current !== app && Object.hasOwn(tools, current)) void openHostedWhenReady(current);
    }
  }
  function selectView(view, preserveError = false) {
    hostAttempts.delete(view);
    show(view, preserveError);
    if (directFeatures) {
      void invoke('feature_select', { feature: Object.hasOwn(tools, view) ? view : null }).catch(reason => {
        error.textContent = `Could not remember the selected page: ${String(reason)}`;
        error.classList.remove('hidden');
      });
    }
    if (Object.hasOwn(tools, view)) void openHostedWhenReady(view);
  }
  for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => selectView(button.dataset.view));
  window.addEventListener('creator-feature-home', () => { if (!window.CreatorFeaturePages.busy()) selectView('hub'); });
  trigger.addEventListener('click', () => {
    if (trigger.getAttribute('aria-expanded') === 'true') return close(true);
    shell.classList.add('suite-expanded');
    document.body.classList.add('suite-open');
    menu.inert = false;
    menu.setAttribute('aria-hidden', 'false');
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-label', 'Close menu');
    trigger.title = 'Close menu';
    menu.querySelector(`[data-view="${current === 'projects' ? 'hub' : current}"]`).focus({ preventScroll: true });
  });
  document.addEventListener('keydown', event => {
    if (trigger.getAttribute('aria-expanded') === 'true' && event.key === 'Escape') { event.preventDefault(); close(true); }
  });
  dismiss.addEventListener('click', () => close(true));
  for (const name of ['pointerdown', 'focusin']) document.addEventListener(name, event => {
    if (event.target !== dismiss && !shell.contains(event.target)) close();
  });
  menu.addEventListener('keydown', event => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    if (!event.target.closest('button[data-view]')) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll('button[data-view]')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll: true });
  });
  async function open(resource) {
    error.classList.add('hidden');
    try { await invoke('open_resource', { resource }); }
    catch (reason) { error.textContent = String(reason); error.classList.remove('hidden'); }
  }
  for (const button of document.querySelectorAll('[data-resource]')) button.addEventListener('click', () => open(button.dataset.resource));
  document.querySelector('#source-button').addEventListener('click', () => { if (Object.hasOwn(tools, current)) open(`${current}-source`); });
  function retryHosted(app) {
    error.classList.add('hidden');
    hostAttempts.delete(app);
    void openHostedWhenReady(app);
  }
  for (const app of ['setup', 'mcp']) byId(`host-${app}-button`).addEventListener('click', () => retryHosted(app));
  byId('builtin-open').addEventListener('click', () => { if (appState()?.builtIn) retryHosted(current); });
  window.addEventListener('creator-host-closed', () => show(current, true));

  function appState() { return inventory?.apps?.find(app => app.app === current); }
  function canDisconnectForUpdate(state) {
    return state?.app === 'mcp' && state.installed && state.trusted && !state.issue && state.updateAvailable
      && !state.installBlocked && !state.requiredHubVersion && state.updateBlockers?.length > 0
      && state.updateBlockers.every(blocker => blocker.kind === 'connection');
  }
  function acceptInventory(result) {
    if (!result || typeof result.supported !== 'boolean' || !Array.isArray(result.apps)
      || result.apps.some(app => !app || !Object.hasOwn(tools, app.app))) throw 'The app inventory response is unavailable.';
    if (result.supported && (result.apps.length !== Object.keys(tools).length
      || Object.keys(tools).some(id => result.apps.filter(app => app.app === id).length !== 1))) {
      throw 'The app inventory is incomplete. Retry app discovery; one or more app statuses are missing.';
    }
    inventory = result;
    inventoryError = '';
  }
  function appStatus(state) {
    if (state?.builtIn) return state.issue ? 'Built-in module unavailable' : 'Included in Hub';
    if (!state) return 'Status unavailable';
    if (state.installed && !state.trusted && state.issue?.startsWith("Hub couldn't verify this app.")) return 'Installed · not in Hub catalogue';
    if (state.issue) return 'Needs attention';
    if (state.updateAvailable) return state.downloaded ? 'Update ready' : 'Update available';
    if (state.installed) return `Installed ${state.installedVersion || ''}`;
    return state.downloaded ? 'Not installed · Download ready' : `Not installed · ${state.availableVersion} available`;
  }
  function updateReason(state) {
    if (inventoryError) return 'App discovery failed. Retry before updating; last-known versions are shown.';
    if (!inventory?.supported) return `App updates are not supported on ${platformLabel()} in this build.`;
    if (state.issue) return state.issue;
    if (!state.trusted) return 'This installation must be verified before updating.';
    if (state.installBlocked) return state.installBlocked;
    if (state.requiredHubVersion) return `Update Creator Hub to ${state.requiredHubVersion} first.`;
    if (window.CreatorHosted.active(state.app)) return 'Updating asks to close this app\'s Hub view first. Unsaved work is not closed automatically.';
    if (canDisconnectForUpdate(state)) return 'MCP connections are running. Disconnect and update asks permission to stop only MCP\'s private runtime, then continues to installation.';
    if (state.updateBlockers?.length) return state.updateBlockers.some(b => b.kind === 'connection')
      ? 'Other processes are also blocking this update. Disconnect MCP only can stop the private MCP runtime after confirmation; other blockers must be resolved separately.'
      : 'Close the listed app or disconnect its MCP connection, then Check for updates. Unrecognised processes will not be closed.';
    return '';
  }
  // The native warning can contain both a network error and a separate MCP notice.
  const unavailable = /^(?:Release metadata is unavailable\. Check your connection or retry later\.|Metadata download failed\.)(?: |$)/;
  function hubStatusText() {
    if (windowsHub && (checkingHub || (!hubUpdate && startupRunning))) return 'Checking for Hub updates...';
    if (!hubUpdate) return 'Hub update check is unavailable. Try Check for updates.';
    if (hubUpdate.paused) return 'Update check paused while Hub was busy. Choose Check for updates when ready.';
    if (unifiedWindows && (navigator.onLine === false || unavailable.test(hubUpdate.warning))) {
      const cached = !hubUpdate.availableVersion ? '' : hubUpdate.downloaded
        ? ` Version ${hubUpdate.availableVersion} has been downloaded.` : ` Last seen: ${hubUpdate.availableVersion}.`;
      return (navigator.onLine === false ? 'Offline. Check for updates when you reconnect.' : "Can't check for updates. Try again later.") + cached;
    }
    if (interruptedVersion && hubUpdate.availableVersion === interruptedVersion && !hubUpdate.downloaded) {
      return `Download interrupted (${interruptedVersion}). Choose Check for updates to try again.`;
    }
    if (hubUpdate.availableVersion) {
      const version = `Version ${hubUpdate.availableVersion}`;
      if (!hubUpdate.downloaded) return `${version} is available.`;
      // The installer and online restart metadata are verified at install time.
      if (windowsHub) return `${version} has been downloaded.`;
      return `${version} is ready to install.`;
    }
    // Windows also reports shared MCP connection notices through warning.
    if (hubUpdate.warning) return windowsHub && hubUpdate.currentVersion
      ? `Hub ${hubUpdate.currentVersion}` : 'Could not check for a Hub update.';
    return `You are using Hub ${hubUpdate.currentVersion}. No newer update was found.`;
  }
  function updateToast(text = '') {
    clearTimeout(toastTimer);
    byId('update-toast').textContent = text;
    if (text) toastTimer = setTimeout(() => updateToast(), 5000);
  }
  function clearUpdateError(node) {
    // Other operations can replace the shared alert while an update is in flight.
    if (node && error.firstChild === node) error.classList.add('hidden');
  }
  function renderUpdateNotice() {
    const ready = Boolean(hubUpdate?.availableVersion && hubUpdate.downloaded && !hubUpdate.installBlocked);
    const header = byId('header-update'), button = byId('hub-update-button');
    // Keep a single install control and the same approval path on every page.
    const parent = ready ? header : byId('hub-update-title').parentElement;
    if (button.parentElement !== parent) parent.append(button);
    header.hidden = !ready;
    byId('hub-update-label').textContent = ready ? 'Install update' : 'Update Hub';
    if (!ready) updateToast();
    const tool = current !== 'projects';
    const show = !tool || Boolean(hubUpdate?.warning || hubUpdate?.installBlocked || hubUpdate?.paused
      || navigator.onLine === false || (hubUpdate?.availableVersion && !ready && !windowsUpdate));
    byId('unified-home-updater').classList.toggle('tool-notice', tool);
    byId('unified-home-updater').classList.toggle('hidden', !show);
    byId('check-updates').classList.toggle('hidden', !show);
  }
  function renderState() {
    renderToolView();
    const featureBusy = directFeatures && window.CreatorFeaturePages?.busy() === true;
    retryStartup.hidden = !startupRecoveryRetry;
    retryStartup.classList.toggle('hidden', retryStartup.hidden);
    retryStartup.disabled = busy || featureBusy || startupRunning;
    byId('check-updates').disabled = busy || featureBusy || projectBusy() || startupRunning;
    byId('retry-inventory').disabled = busy;
    byId('inventory-error').classList.toggle('hidden', !inventoryError);
    byId('inventory-error-message').textContent = inventoryError ? `App discovery failed: ${inventoryError}${inventory ? ' Last-known versions are shown; retry before using app controls.' : ''}` : '';
    for (const id of Object.keys(tools)) {
      const state = inventory?.apps?.find(app => app.app === id);
      const label = directFeatures ? state?.issue ? 'Unavailable' : 'Included in Hub'
        : plainLinux() ? 'Not built' : inventory?.supported === false ? 'Not supported' : !inventory && busy ? 'Checking' : appStatus(state);
      const status = byId(`status-${id}`);
      status.replaceChildren();
      if ((label.startsWith('Installed') || state?.builtIn) && state?.trusted && !state.issue) {
        const check = document.createElement('span');
        check.className = 'icon icon-check status-indicator';
        check.setAttribute('aria-hidden', 'true');
        status.append(check);
      }
      status.append(document.createTextNode(label));
      status.classList.toggle('not-installed', label.startsWith('Not installed'));
      status.classList.toggle('installed', (label.startsWith('Installed') || state?.builtIn) && state?.trusted && !state.issue);
      status.classList.toggle('unverified', label.startsWith('Installed') && !state?.trusted);
      byId(`menu-status-${id}`).textContent = directFeatures || inventory?.supported === false ? label
        : inventoryError ? 'Check failed' : !inventory && busy ? 'Checking' : appStatus(state);
      byId(`menu-status-${id}`).hidden = directFeatures && !state?.issue;
      const menuDownload = byId(`menu-download-${id}`);
      const canDownload = Boolean(!directFeatures && inventory?.supported && !inventoryError && state && !state.builtIn
        && (!state.installed || state.updateAvailable) && !state.downloaded && !state.issue && !state.installBlocked);
      menuDownload.classList.toggle('hidden', !canDownload);
      menuDownload.disabled = busy;
      menuDownload.title = state?.installed ? `Download latest ${tools[id].title} update` : `Download latest ${tools[id].title}`;
      menuDownload.setAttribute('aria-label', menuDownload.title);
    }
    byId('preview-channel-option').classList.toggle('hidden', previewSupported !== true);
    byId('preview-channel-stable').classList.toggle('hidden', previewSupported !== false);
    retryPreferences.hidden = !nativePreferences || preferencesReady || !preferenceFailures.has('load');
    retryPreferences.classList.toggle('hidden', retryPreferences.hidden);
    retryPreferences.disabled = preferencesLoading || preferencesSaving || busy || featureBusy || startupRunning;
    retryPreferences.setAttribute('aria-busy', String(preferencesLoading));
    for (const [id] of preferenceControls) byId(id).disabled = !preferencesReady || preferencesSaving || (id === 'preview-channel' && (busy || previewSupported !== true));
    if (unifiedWindows) renderUpdateNotice();
    byId('hub-update-button').disabled = busy || featureBusy || projectBusy() || preferencesSaving || !hubUpdate?.availableVersion
      || Boolean(hubUpdate?.installBlocked) || (unifiedWindows && navigator.onLine === false);
    const status = byId('hub-update-status'), text = hubStatusText();
    if (status.textContent !== text) status.textContent = text;
    byId('hub-update-warning').textContent = windowsHub
      ? [...new Set([hubUpdate?.installBlocked, unifiedWindows ? String(hubUpdate?.warning || '').replace(unavailable, '') : hubUpdate?.warning].filter(Boolean))].join(' ')
      : hubUpdate?.installBlocked || hubUpdate?.warning || '';
    byId('hub-update-warning').classList.toggle('hidden', !byId('hub-update-warning').textContent);
    byId('hub-update-fallback').classList.toggle('hidden', !windowsHub || !hubUpdate?.installBlocked);
    byId('hub-update-review').classList.toggle('hidden', !updateRecovery || retainedUpdate?.retained !== true);
    byId('hub-update-review').disabled = busy;
    for (const app of inventory?.apps || []) {
      const update = byId(`update-${app.app}`), reason = byId(`update-reason-${app.app}`);
      const available = Boolean(!directFeatures && app.installed && app.updateAvailable);
      const hosted = window.CreatorHosted.active(app.app);
      update.classList.toggle('hidden', !available);
      update.disabled = busy || Boolean(inventoryError) || !inventory.supported || Boolean(app.issue) || !app.trusted
        || (!app.requiredHubVersion && (Boolean(app.installBlocked) || (!hosted && Boolean(app.updateBlockers?.length) && !canDisconnectForUpdate(app))));
      const updateLabel = app.requiredHubVersion ? 'Update Hub first' : canDisconnectForUpdate(app) ? 'Disconnect and update' : 'Update app';
      update.querySelector('span:last-child').textContent = updateLabel;
      update.setAttribute('aria-label', `${updateLabel}: ${tools[app.app].title}`);
      reason.textContent = available ? updateReason(app) : '';
      reason.classList.toggle('hidden', !reason.textContent);
    }
    const state = appState();
    const mcp = inventory?.apps?.find(app => app.app === 'mcp');
    const canDisconnect = Boolean(mcp?.installed && mcp.trusted && !mcp.issue && mcp.updateBlockers?.some(b => b.kind === 'connection'));
    for (const id of ['disconnect-mcp-row', 'disconnect-mcp-detail']) {
      byId(id).classList.toggle('hidden', !canDisconnect || (id.endsWith('detail') && current !== 'mcp'));
      byId(id).disabled = busy || Boolean(inventoryError) || !inventory?.supported;
    }
    const hostedMismatch = state?.hostedCompatible === false;
    const canHost = state?.installed && state.trusted && state.hostedPreview && state.hostedCompatible === true && !state.issue;
    for (const app of ['setup', 'mcp']) {
      const button = byId(`host-${app}-button`);
      button.classList.toggle('hidden', current !== app || !state?.hostedPreview);
      button.disabled = busy || Boolean(inventoryError) || !canHost;
      button.textContent = state?.hostedPreview === 'read-only' ? 'Open in Hub (read-only)' : 'Open in Hub';
    }
    const blocked = busy || Boolean(inventoryError) || !inventory?.supported || !state || Boolean(state.issue);
    const opening = state?.installed && state.trusted && !state.updateAvailable;
    const blockers = state?.updateBlockers || [];
    const needsRelease = !opening && state?.installBlocked;
    byId('release-button').disabled = needsRelease ? busy || Boolean(inventoryError) : blocked || (!opening && blockers.length > 0 && !canDisconnectForUpdate(state));
    byId('release-button').classList.toggle('hidden', Boolean(opening && canHost));
    byId('download-button').disabled = busy || Boolean(inventoryError) || !inventory?.supported || !state || state.downloaded || Boolean(state.installBlocked);
    byId('adopt-button').disabled = busy || Boolean(inventoryError) || !inventory?.supported || Boolean(state?.builtIn);
    byId('adopt-button').classList.toggle('hidden', Boolean(state?.builtIn));
    byId('open-button').disabled = blocked || !state?.trusted;
    byId('open-button').classList.toggle('hidden', Boolean(state?.builtIn) || !state?.installed || (!state.updateAvailable && !canHost));
    byId('open-button').textContent = canHost ? 'Open separately' : 'Open app';
    byId('primary-label').textContent = !state ? busy ? 'Checking' : 'Unavailable' : opening ? 'Open app' : state.requiredHubVersion ? 'Update Hub first' : needsRelease ? 'Check for an update' : canDisconnectForUpdate(state) ? 'Disconnect and update' : state.updateAvailable ? 'Update app' : 'Install app';
    byId('install-options').classList.toggle('hidden', Boolean(opening || needsRelease) || !state || !inventory?.supported);
    byId('download-button').classList.toggle('hidden', Boolean(state?.builtIn || opening || needsRelease));
    if (state?.builtIn) byId('release-button').classList.add('hidden');
    if (state) {
      const lines = [state.builtIn ? 'Included in this Creator Hub build. Updates are delivered with Hub.' : `Available version: ${state.availableVersion}`, state.builtIn ? '' : state.installed ? `Your version: ${state.installedVersion || 'not verified'}` : state.issue ? 'App needs attention' : 'Not installed',
        state.installedPath ? `Location: ${state.installedPath}` : '',
        state.downloaded ? 'Download ready' : '', state.running ? 'Currently in use' : '',
        state.installerInteractive && !opening && !needsRelease ? 'This release uses its normal installer window. Keep the default folder.' : '', state.issue, state.checkWarning, state.installBlocked].filter(Boolean);
      byId('tool-state').replaceChildren(...lines.map(text => { const p = document.createElement('p'); p.textContent = text; return p; }));
    } else byId('tool-state').textContent = inventory?.supported === false ? `App management is not supported on ${platformLabel()} in this build.` : busy ? 'Checking installed apps and available updates...' : 'App inventory is unavailable. Use Retry app discovery above.';
    byId('update-blockers').classList.toggle('hidden', !state || (!state.issue && !blockers.length));
    byId('update-blockers-help').textContent = canDisconnectForUpdate(state)
      ? 'Disconnect and update asks permission to stop only MCP\'s private runtime before installation. Finish active AI work first. AI apps, Unity and unrelated Node processes stay open.' : blockers.length
      ? `${blockers.some(b => b.kind === 'connection') ? 'Finish active AI work, then use Disconnect MCP only to stop its private runtime, including stuck connections. You will be asked to confirm. If your client reconnects automatically, pause or disable this MCP in that client first.' : 'Finish your work, then disconnect MCP in your AI app or close the listed app.'} Check again when ready. Hub will not force-close AI apps, Unity or unrelated Node processes. Do not end unfamiliar tasks. Uninstalling is not needed.`
      : 'Resolve the issue above, then check again. Nothing will be installed by this check.';
    byId('recheck-app').disabled = busy;
    byId('update-blockers-details').classList.toggle('hidden', !blockers.length);
    byId('update-blockers-list').replaceChildren(...blockers.map(blocker => {
      const row = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = `${blocker.kind === 'connection' ? 'MCP runtime in use' : blocker.kind === 'possibleConnection' ? 'Possible MCP connection' : 'Another app copy'}: ${blocker.name} (PID ${blocker.pid})`;
      row.append(name);
      for (const text of [blocker.executable, blocker.parent ? `Started by ${blocker.parent.name} (PID ${blocker.parent.pid})` : 'Starting app could not be identified.', blocker.parent?.executable].filter(Boolean)) {
        const line = document.createElement('p'); line.textContent = text; row.append(line);
      }
      return row;
    }));
    const unlistedBuild = state?.installed && !state.trusted && state.issue?.startsWith("Hub couldn't verify this app.");
    byId('compatibility-status').textContent = inventoryError ? 'App discovery needs attention' : !state ? 'Checking compatibility' : hostedMismatch ? 'Update needed for Hub' : canHost ? 'Ready to open in Hub' : state?.trusted ? 'Your app is ready' : unlistedBuild ? 'Installed outside Hub catalogue' : state?.detectedCopies?.length ? 'Choose your app' : state?.issue ? 'Check your app' : 'Get started';
    byId('compatibility-detail').textContent = inventoryError || !state
      ? 'Hub needs a completed app check to show installation, update and Open in Hub options.'
      : state.builtIn
      ? state.issue || `Included in Hub${state.hostedPreview === 'read-only' ? '; MCP controls on this platform are currently read-only' : ''}. No separate installation is needed.`
      : hostedMismatch
      ? `${state.requiredHubVersion ? 'Update Hub first, then check this app for updates.' : state.updateAvailable ? 'Update this app to open it inside Hub.' : 'Check for updates to get matching versions of Hub and this app.'} You can still use Open app for a separate window.`
      : unlistedBuild
      ? 'This installed build is not listed in Hub’s signed release catalogue. Hub will not open or update it until its exact build has a signed release entry. Keep using it separately for now.'
      : state?.hostedPreview
      ? `Uses your installed app and existing settings${state.hostedPreview === 'read-only' ? '; changes are disabled' : ''}. This app version asks for permission when opening in Hub. Open separately remains available.`
      : 'This app version opens in its own window and keeps your settings. Check for updates to find a Hub-compatible version.';
    if (plainLinux()) {
      byId('release-button').classList.add('hidden');
      byId('tool-state').textContent = buildAdvice;
      byId('compatibility-status').textContent = 'Optional source build';
      byId('compatibility-detail').textContent = 'The full build includes both tools as pages in Hub. No separate installation is needed.';
    }
    const copies = byId('detected-copies');
    copies.replaceChildren();
    for (const copy of state?.detectedCopies || []) {
      const row = document.createElement('div');
      row.className = 'detected-copy';
      const detail = document.createElement('div');
      const label = document.createElement('strong');
      label.textContent = copy.verified ? `Version ${copy.version}` : 'Copy not recognised';
      const location = document.createElement('p');
      location.textContent = copy.path;
      detail.append(label, location);
      const choose = document.createElement('button');
      choose.type = 'button'; choose.className = 'text-button'; choose.textContent = 'Use this copy';
      choose.disabled = busy || Boolean(inventoryError) || !copy.verified;
      choose.addEventListener('click', () => action('use_existing_app', current, undefined, { path: copy.path }));
      row.append(detail, choose); copies.append(row);
    }
  }

  function showUpdateWait() {
    const wait = byId('update-tool-wait');
    wait.hidden = !tools[current] || !windowsUpdate;
    if (wait.hidden) return;
    const text = byId('cancel-download').classList.contains('hidden') || windowsUpdate.cancelRequested
      ? 'This tool will open when the Hub update finishes.'
      : 'Wait for the download to finish or cancel it above to use this tool.';
    if (wait.textContent !== text) wait.textContent = text;
  }

  function renderToolView() {
    if (directFeatures) {
      const tool = tools[current];
      window.CreatorHosted.show(null);
      document.body.classList.remove('hosting-app');
      byId('view-detail').classList.add('hidden');
      byId('view-builtin').classList.add('hidden');
      // An already mounted page can still send commands even with load:false.
      // Keep its inputs intact, but leave Cancel outside the paused page.
      if (windowsHub) {
        window.CreatorProjects.setUpdating(Boolean(windowsUpdate));
        showUpdateWait();
      }
      const opening = window.CreatorFeaturePages?.show(tool && !windowsUpdate ? current : null, { load: directReady && !windowsUpdate });
      if (focusConnectionHelp && current === 'mcp' && !windowsUpdate) {
        focusConnectionHelp = false;
        opening?.then(ready => {
          if (ready && current === 'mcp' && !document.querySelector('dialog[open]')) {
            document.querySelector('#feature-mcp [data-field="assist-client"]:enabled')?.focus();
          }
        });
      }
      title.innerHTML = '<span>CREATOR</span> <strong>HUB</strong>';
      byId('mode-description').textContent = tool?.summary || 'Unity tools. One place.';
      return;
    }
    const state = appState();
    const tool = tools[current];
    const builtIn = Boolean(state?.builtIn);
    const hosted = window.CreatorHosted.active(current);
    window.CreatorHosted.show(hosted ? current : null);
    document.body.classList.toggle('hosting-app', hosted);
    byId('view-detail').classList.toggle('hidden', !tool || builtIn || hosted);
    byId('view-builtin').classList.toggle('hidden', !builtIn || hosted);
    title.innerHTML = hosted || builtIn
      ? current === 'setup' ? '<span>CREATOR</span> <strong>PROJECT</strong> SETUP' : '<span>CREATOR</span> <strong>WORKS</strong> MCP'
      : '<span>CREATOR</span> <strong>HUB</strong>';
    byId('mode-description').textContent = builtIn ? tool.summary : hosted ? (current === 'setup' ? 'Unity and Creator SDK. Android + Windows.' :
      (window.CreatorHosted.writable(current) ? 'Unity project connections and MCP setup.' : 'Unity project connections. Read-only preview.')) : 'Unity tools. One place.';
    if (!builtIn || hosted) return;
    const label = current === 'setup' ? 'Project Setup' : 'Creator Works MCP';
    const opening = hostOpening.has(current);
    const failure = hostFailures.get(current);
    const canHost = inventory?.supported && state.installed && state.trusted && state.hostedPreview && state.hostedCompatible === true && !state.issue;
    byId('builtin-title').textContent = tool.title;
    byId('builtin-status').textContent = opening ? `Opening ${label}...` : inventoryError ? 'App discovery needs attention'
      : !canHost ? `${label} unavailable` : failure ? `Could not open ${label}` : busy ? `Waiting to open ${label}...` : `Open ${label}`;
    byId('builtin-detail').textContent = opening ? 'Complete the permission prompt to open this built-in tool. No separate app installation is needed.'
      : inventoryError ? 'Retry app discovery above before opening this tool.'
      : state.issue || (!canHost ? 'This built-in tool could not be verified for this platform. Check for a Creator Hub update from Apps.'
        : failure || (busy ? 'Another Hub operation is finishing. This section will open when it is ready.' : 'Included in Creator Hub. Updates are delivered with Hub.'));
    byId('builtin-open').classList.toggle('hidden', opening);
    byId('builtin-open').disabled = busy || Boolean(inventoryError) || !canHost;
    byId('builtin-open').querySelector('span:last-child').textContent = failure ? 'Retry opening' : `Open ${label}`;
  }

  function setProgress(payload) {
    byId('operation-progress').classList.remove('hidden');
    byId('progress-message').textContent = payload.message;
    byId('cancel-download').classList.toggle('hidden', !payload.cancellable);
    byId('cancel-download').disabled = Boolean(windowsUpdate?.cancelRequested);
    if (windowsUpdate && directFeatures) showUpdateWait();
    byId('download-progress').hidden = !payload.total;
    if (payload.total) {
      byId('download-progress').max = payload.total;
      byId('download-progress').value = Math.min(payload.received, payload.total);
    }
    byId('progress-bytes').textContent = payload.total ? `${(payload.received / 1048576).toFixed(1)} / ${(payload.total / 1048576).toFixed(1)} MB` : '';
  }

  async function recheckMcpRoute() {
    if (routeRead) return routeRead;
    mcpRouteUpdate.checking(true);
    routeRead = (async () => {
      try {
        const result = await invoke('hub_update_status', { online: false, preview: byId('preview-channel').checked });
        if (!result || typeof result.currentVersion !== 'string') throw Error('Hub route status is unavailable.');
        hubUpdate = result; mcpRouteUpdate.observe(result.mcpRouteUpdate); renderState();
      } catch (reason) { mcpRouteUpdate.failed(reason); }
      finally { mcpRouteUpdate.checking(false); routeRead = null; resumeDownload(); }
    })();
    return routeRead;
  }

  async function refresh(check = false) {
    if (busy) return;
    pendingDownload = null;
    if (check) {
      interruptedVersion = null;
      checkWentOffline = unifiedWindows && navigator.onLine === false;
    }
    if (windowsHub && directFeatures && check && !windowsUpdate) byId('operation-progress').classList.add('hidden');
    let succeeded = false;
    let hubChecked = false;
    checkingHub = check;
    busy = true; renderState();
    byId('catalog-status').textContent = check ? 'Checking verified releases...' : 'Checking installed apps...';
    try {
      const result = await invoke('app_inventory', { check: check && !directFeatures, preview: byId('preview-channel').checked });
      acceptInventory(result);
      byId('catalog-status').textContent = !inventory.supported ? `App management is not supported on ${platformLabel()} in this build.${plainLinux() ? ' ' + buildAdvice : ''}`
        : inventory.apps.some(app => app.checkWarning) ? 'Some update checks failed. Last verified releases remain available.'
        : check ? 'Update check complete. Installation always needs your approval.' : 'Installed apps checked.';
      succeeded = true;
    } catch (reason) { inventoryError = String(reason); byId('catalog-status').textContent = inventoryError; }
    // A broken companion scan must not hide a Hub update that can repair it.
    try {
      // Local recovery, restoration and inventory have finished. On integrated
      // Windows only the local phase of update discovery holds the operation lock.
      if (windowsHub && directFeatures && check && startupRunning && !directReady) {
        directReady = true;
        renderState();
      }
      const result = await invoke('hub_update_status', { online: check, preview: byId('preview-channel').checked });
      if (!result || typeof result.currentVersion !== 'string'
        || (result.previewSupported !== undefined && typeof result.previewSupported !== 'boolean')) throw 'Hub update response is unavailable.';
      if (check && updateFailure && !result.warning && result.availableVersion !== updateFailure.version) {
        clearUpdateError(updateFailure.node);
        updateFailure = null;
      }
      hubUpdate = result;
      mcpRouteUpdate.observe(result.mcpRouteUpdate);
      previewSupported = result.previewSupported !== false;
      hubChecked = true;
    } catch (reason) {
      const paused = windowsHub && directFeatures && String(reason) === 'Another Hub operation is already running.';
      hubUpdate = paused ? { paused: true } : { warning: String(reason) };
      if (!paused) mcpRouteUpdate.failed(reason);
    }
    finally {
      if (updateRecovery) {
        try { acceptRecovery(await invoke('hub_update_recovery_status')); }
        catch (reason) {
          if (retainedUpdate?.retained) {
            hubUpdate = { ...hubUpdate, installBlocked: retainedUpdate.message || String(reason) };
          }
        }
      }
      checkingHub = false;
      busy = false; renderState();
    }
    if (!directFeatures && check && succeeded && automaticDownloads() && inventory?.supported) {
      for (const app of [...inventory.apps]) {
        if (!automaticDownloads()) break;
        if (app.updateAvailable && !app.downloaded && !app.issue && !app.installBlocked) await action('download_app', app.app, app.availableVersion);
      }
    }
    // A warning may accompany a cached offer. Don't start a second request
    // and lose that notice in the offline readback. Manual updates stay available.
    if (check && hubChecked && !checkWentOffline && (unifiedWindows ? preferencesReady && byId('auto-download').checked : automaticDownloads())
      && hubUpdate?.availableVersion && !hubUpdate.downloaded
      && !hubUpdate.installBlocked && !(windowsHub && hubUpdate.warning)) {
      if (unifiedWindows) {
        pendingDownload = hubUpdate.availableVersion;
        await resumeDownload();
      } else await hubAction('download_hub_update');
    }
    if (succeeded && Object.hasOwn(tools, current)) void openHostedWhenReady(current);
    return succeeded;
  }

  // Only a successful online check may queue a download. Never start one from
  // a cached offer, after Cancel, or over a project operation or active input.
  function resumeDownload() {
    if (!pendingDownload || preferencesSaving || routeRead) return;
    if (pendingDownload !== hubUpdate?.availableVersion || !automaticDownloads() || navigator.onLine === false
      || hubUpdate.installBlocked || hubUpdate.downloaded || hubUpdate.warning) {
      pendingDownload = null;
      return;
    }
    if (busy || windowsUpdate || projectBusy() || window.CreatorFeaturePages.busy()
      || document.querySelector('dialog[open]') || document.activeElement?.matches('input:not([type=checkbox]), textarea, select, [contenteditable=true]')) return;
    pendingDownload = null;
    return hubAction('download_hub_update');
  }

  async function hubAction(command) {
    if (busy || projectBusy() || !hubUpdate?.availableVersion || hubUpdate.installBlocked) return;
    if (unifiedWindows && (navigator.onLine === false || preferencesSaving)) return;
    if (directFeatures && window.CreatorFeaturePages?.busy()) {
      error.textContent = 'MCP or Project Setup is still working. Finish that operation before updating Hub.';
      error.classList.remove('hidden'); return;
    }
    if (command === 'install_hub_update' && window.CreatorHosted.busy()) {
      error.textContent = 'An app view is still working. Wait for it to finish, then update Hub. No views were closed.';
      error.classList.remove('hidden'); return;
    }
    pendingDownload = null;
    interruptedVersion = null;
    const version = hubUpdate.availableVersion;
    let completedDownload = false;
    if (windowsHub) {
      updateToast();
      windowsUpdate = { cancelRequested: false };
      byId('operation-progress').classList.add('hidden');
    }
    busy = true; renderState(); error.classList.add('hidden');
    if (command === 'install_hub_update') window.CreatorHosted.updating(true);
    try {
      const message = await invoke(command, { version, restoreViews: byId('restore-hosted-views').checked });
      completedDownload = unifiedWindows && command === 'download_hub_update' && !windowsUpdate.cancelRequested;
      // The offline readback below reports readiness, including any new blocker.
      if (windowsHub && command === 'download_hub_update') byId('operation-progress').classList.add('hidden');
      else setProgress({ message, total: 0, cancellable: false });
    } catch (reason) {
      const message = String(reason);
      if (unifiedWindows && command === 'download_hub_update' && ['Download interrupted. Retry when connected.',
        'The download failed. Check your connection and try again.'].includes(message)) {
        interruptedVersion = version;
        byId('operation-progress').classList.add('hidden');
      } else if (windowsUpdate && directFeatures && ['Download cancelled.', 'Hub update cancelled.'].includes(message)) {
        setProgress({ message, total: 0, cancellable: false });
      } else {
        byId('operation-progress').classList.add('hidden');
        if (windowsUpdate && ['Hub installer signature verification failed.', 'Invalid Hub installer signature.',
          'Invalid Hub update key.', 'The Hub download changed. Download it again.'].includes(message)) {
          showFailure('Hub could not verify the update. Nothing was installed. Keep using this version and try Check for updates later.', reason);
        } else {
          error.textContent = message; error.classList.remove('hidden');
        }
        if (unifiedWindows) updateFailure = { version, node: error.firstChild };
      }
    }
    finally {
      if (windowsUpdate) {
        windowsUpdate.finished = true;
        clearUpdateError(windowsUpdate.cancelError);
      }
      byId('cancel-download').classList.add('hidden');
      try {
        if (command === 'install_hub_update') await restoreHostedViews();
        window.CreatorHosted.updating(false);
        busy = false; await refresh(false);
      } finally {
        if (windowsUpdate) { windowsUpdate = null; renderState(); }
        if (completedDownload && hubUpdate?.availableVersion === version && hubUpdate.downloaded && !hubUpdate.installBlocked
          && !hubUpdate.warning && navigator.onLine !== false) updateToast('Update downloaded');
      }
    }
  }

  function acceptRecovery(result) {
    if (!result || typeof result.retained !== 'boolean'
      || (result.message !== null && typeof result.message !== 'string')) throw Error('Retained update state is unavailable.');
    retainedUpdate = result;
    if (result.retained || result.message) {
      hubUpdate = { ...hubUpdate, installBlocked: result.message || 'Review the retained update before closing Hub.' };
    }
  }

  async function reviewRetainedUpdate() {
    if (!updateRecovery || retainedUpdate?.retained !== true || busy) return;
    busy = true; renderState(); error.classList.add('hidden');
    try {
      acceptRecovery(await invoke('review_retained_hub_update'));
      setProgress({ message: retainedUpdate.message || 'No retained update needs review.', total: 0, cancellable: false });
    } catch (reason) {
      error.textContent = String(reason); error.classList.remove('hidden');
    } finally {
      busy = false; renderState();
    }
  }

  async function restoreHostedViews() {
    const status = byId('hosted-restore'), message = byId('hosted-restore-message'), retry = byId('retry-hosted-restore');
    retry.disabled = true; retry.classList.add('hidden');
    try {
      const pending = await invoke('pending_hosted_restore');
      if (!pending?.length) return;
      if (!Array.isArray(pending) || pending.length > 2 || pending.some(app => !Object.hasOwn(tools, app)) || new Set(pending).size !== pending.length) throw 'Saved app views are invalid. Open the apps from Hub.';
      status.classList.remove('hidden');
      const failures = [];
      for (const app of pending) {
        if (directFeatures) {
          try {
            const restored = await invoke('restore_hosted_app', { app });
            if (restored?.direct !== true || restored.app !== app) throw Error('Hub page restoration was not verified.');
            // Same-process recovery can follow a failed installer launch.
            selectView(app, true);
            await invoke('complete_hosted_restore', { app });
          } catch (reason) { failures.push(`${tools[app].title}: ${String(reason)}`); }
          continue;
        }
        message.textContent = `Reopening ${tools[app].title} after the Hub update... Check for the app's permission window.`;
        try {
          // Native recovery records are authoritative even if the close event is delayed.
          window.CreatorHosted.discard(app);
          await window.CreatorHosted.start(app, true);
        } catch (reason) { failures.push(`${tools[app].title}: ${String(reason)}`); }
      }
      message.textContent = failures.length ? `Some app views could not reopen. ${failures.join(' ')}`
        : directFeatures ? 'Your Hub page has been restored.' : 'Your app views have reopened. Select an app from the menu.';
      retry.classList.toggle('hidden', !failures.length);
      // Reopening backends must not navigate away from Apps or interrupt a user's selection.
      show(current, true);
    } catch (reason) {
      status.classList.remove('hidden'); message.textContent = `Could not restore app views: ${String(reason)}`;
      retry.classList.remove('hidden');
    } finally { retry.disabled = false; }
  }
  byId('retry-hosted-restore').addEventListener('click', async () => {
    if (busy) return;
    busy = true; renderState(); window.CreatorHosted.updating(true);
    try { await restoreHostedViews(); }
    finally { window.CreatorHosted.updating(false); busy = false; renderState(); }
  });

  async function action(command, app = current, version = appState()?.availableVersion, extra = {}) {
    if (busy || inventoryError || !Object.hasOwn(tools, app)) return;
    busy = true; renderState(); error.classList.add('hidden');
    byId('operation-progress').classList.add('hidden');
    try {
      const args = { app, ...extra };
      if (['download_app', 'install_app'].includes(command)) args.version = version;
      if (command === 'install_app') { args.reopen = extra.reopen ?? byId('reopen-app').checked; args.closeRunning = extra.closeRunning ?? byId('close-running').checked; }
      if (command === 'install_app' && canDisconnectForUpdate(inventory?.apps?.find(item => item.app === app))) {
        setProgress({ message: 'Waiting for permission to disconnect MCP...', total: 0, cancellable: false });
        await invoke('disconnect_mcp', { app });
        // Keep controls locked across confirmation and recheck. Never install from
        // the pre-disconnect snapshot or keep stopping a reconnecting client.
        setProgress({ message: 'Checking MCP connections before installation...', total: 0, cancellable: false });
        acceptInventory(await invoke('app_inventory', { check: false, preview: byId('preview-channel').checked }));
        const updated = inventory.apps.find(item => item.app === app);
        if (!inventory.supported || !updated?.installed || !updated.trusted || updated.issue
          || !updated.updateAvailable || updated.availableVersion !== version || updated.installBlocked || updated.requiredHubVersion) {
          throw 'Update not started. The app or available release changed; review its current status and try again.';
        }
        if (updated.updateBlockers?.length) throw 'Update not started. MCP is still in use or a client reconnected. Pause this MCP in your AI client, then try again. No new connections were stopped.';
      }
      const message = await invoke(command, args);
      setProgress({ message, total: 0, cancellable: false });
    } catch (reason) { byId('operation-progress').classList.add('hidden'); error.textContent = String(reason); error.classList.remove('hidden'); }
    finally {
      byId('cancel-download').classList.add('hidden');
      busy = false;
      await refresh(false);
    }
  }

  for (const app of ['mcp', 'setup']) byId(`update-${app}`).addEventListener('click', async () => {
    if (busy) return;
    let state = inventory?.apps?.find(item => item.app === app);
    if (!state?.installed || !state.updateAvailable || !inventory.supported || state.issue || !state.trusted) return;
    if (state.requiredHubVersion) { byId('hub-update-title').focus(); return refresh(true); }
    if (state.installBlocked) return;
    if (window.CreatorHosted.active(app)) {
      busy = true; renderState();
      let closed = false;
      try { closed = await window.CreatorHosted.close(app); }
      finally { busy = false; renderState(); }
      if (!closed) {
        error.textContent = 'Update not started. The app view is still open; finish its work or approve closing it before updating.';
        error.classList.remove('hidden'); return;
      }
      if (!await refresh(false)) return;
      state = inventory?.apps?.find(item => item.app === app);
    }
    if (!state?.installed || !state.updateAvailable || state.issue || !state.trusted || state.installBlocked || state.requiredHubVersion
      || (state.updateBlockers?.length && !canDisconnectForUpdate(state))) return;
    // Row updates stay on Apps and never inherit another app's hidden close/reopen choices.
    await action('install_app', app, state.availableVersion, { reopen: false, closeRunning: false });
  });
  byId('release-button').addEventListener('click', () => {
    const state = appState();
    if (state?.requiredHubVersion && !(state.installed && state.trusted && !state.updateAvailable)) {
      show('hub'); byId('hub-update-title').focus();
      return refresh(true);
    }
    if (state?.installBlocked && !(state.installed && state.trusted && !state.updateAvailable)) return refresh(true);
    if (state) action(state.installed && state.trusted && !state.updateAvailable ? 'open_app' : 'install_app');
  });
  byId('download-button').addEventListener('click', () => action('download_app'));
  for (const app of ['mcp', 'setup']) byId(`menu-download-${app}`).addEventListener('click', () => {
    const state = inventory?.apps?.find(item => item.app === app);
    if (!state || busy || inventoryError || !inventory?.supported || state.downloaded || state.issue || state.installBlocked
      || (state.installed && !state.updateAvailable)) return;
    void action('download_app', app, state.availableVersion);
  });
  byId('open-button').addEventListener('click', () => action('open_app'));
  byId('adopt-button').addEventListener('click', () => action('use_existing_app'));
  for (const id of ['disconnect-mcp-row', 'disconnect-mcp-detail']) byId(id).addEventListener('click', () => action('disconnect_mcp', 'mcp'));
  byId('check-updates').addEventListener('click', () => startupRecoveryRetry ? beginStartup({ readOnly: true }) : refresh(true));
  byId('retry-inventory').addEventListener('click', () => refresh(false));
  byId('recheck-app').addEventListener('click', async () => {
    if (busy) return;
    const app = current;
    byId('update-blockers-status').textContent = 'Checking running apps...';
    const succeeded = await refresh(false);
    byId('update-blockers-status').textContent = succeeded ? 'Check complete. Review the app status above.' : 'Could not check running apps. Try again.';
    if (succeeded && app === current && !appState()?.issue && !appState()?.updateBlockers?.length) {
      error.classList.add('hidden');
      byId('release-button').focus();
    }
  });
  byId('hub-update-button').addEventListener('click', () => hubAction('install_hub_update'));
  byId('hub-update-review').addEventListener('click', reviewRetainedUpdate);
  window.addEventListener('creator-feature-state', () => {
    if (directFeatures) {
      renderState();
      if (current === 'projects' && !busy) window.CreatorProjects.show();
      resumeDownload();
    }
  });
  byId('cancel-download').addEventListener('click', async () => {
    const cancel = byId('cancel-download'), update = windowsUpdate;
    if (cancel.disabled || cancel.classList.contains('hidden')) return;
    cancel.disabled = true;
    if (update) {
      update.cancelRequested = true;
      if (directFeatures) showUpdateWait();
    }
    try { await invoke('cancel_download'); } catch (reason) {
      if (update) {
        if (update !== windowsUpdate || update.finished) return;
        update.cancelRequested = false;
        cancel.disabled = false;
        if (directFeatures) showUpdateWait();
      }
      error.textContent = String(reason); error.classList.remove('hidden');
      if (update && directFeatures) update.cancelError = error.firstChild;
    }
  });
  for (const [id, key] of preferenceControls) {
    byId(id).addEventListener('change', async () => {
      if (id === 'preview-channel' || (id === 'auto-download' && !byId(id).checked)) pendingDownload = null;
      if (id === 'preview-channel' && previewSupported !== true) return;
      if (nativePreferences) {
        preferencesSaving += 1; renderState();
        try {
          await invoke('set_hub_preference', { key, value: byId(id).checked });
          preferenceError('', key);
        } catch (reason) {
          // A failed attempt to enable automation must not silently enable it.
          byId(id).checked = false;
          preferenceError(`${byId(id).closest('label').textContent.trim()} could not be saved: ${String(reason)}. It is off for this session.`, key);
        } finally { preferencesSaving -= 1; renderState(); resumeDownload(); }
      } else {
        try { localStorage.setItem(`creator-hub.${key}`, String(byId(id).checked)); }
        catch (reason) { preferenceError(`This preference could not be saved: ${String(reason)}. It applies only to this session.`, key); }
      }
      if (id === 'preview-channel') refresh(true);
    });
  }
  async function start({ readOnly = false } = {}) {
    if (directFeatures) show(current);
    function applyLaunch(request) {
      if (!request || !['hub', 'mcp', 'setup'].includes(request.view) || !Number.isSafeInteger(request.revision) || request.revision <= launchRevision) return;
      launchRevision = request.revision;
      // Navigation keeps existing hosted views intact; it never starts an installation.
      selectView(request.view);
    }
    try {
      await window.__TAURI__.event.listen('app-progress', event => {
        // A final download event can arrive after Cancel and the native result.
        if (windowsHub && directFeatures && (!windowsUpdate || windowsUpdate.finished)) return;
        setProgress(event.payload);
      });
      await window.__TAURI__.event.listen('close-blocked', event => { error.textContent = event.payload; error.classList.remove('hidden'); });
      await window.__TAURI__.event.listen('hub-launch-view', event => applyLaunch(event.payload));
      applyLaunch(await invoke('get_launch_request'));
    } catch (reason) { error.textContent = `Progress reporting unavailable: ${String(reason)}`; error.classList.remove('hidden'); }
    // A completion hint is read-only; the Root worker must emit after releasing Manager.
    try { await window.__TAURI__.event.listen('mcp-route-update-complete', () => { void recheckMcpRoute(); }); }
    catch { /* Explicit route recheck remains available when this event is unsupported. */ }
    busy = true; renderState(); window.CreatorHosted.updating(true);
    await restoreHostedViews();
    window.CreatorHosted.updating(false); busy = false;
    await refresh(false);
    if (!readOnly) await refresh(true);
    directReady = true;
    renderState();
  }
  function showFailure(advice, reason) {
    const message = document.createElement('p');
    message.textContent = advice;
    const details = document.createElement('details');
    const summary = document.createElement('summary'); summary.textContent = 'Technical details';
    const description = document.createElement('p'); description.textContent = String(reason);
    details.append(summary, description); error.replaceChildren(message, details);
    error.classList.remove('hidden');
  }
  function startupFailed(reason) {
    startupRecoveryRetry = true;
    showFailure('Hub could not finish starting. Try again to check its status; your existing apps and settings are kept.', reason);
  }
  async function beginStartup({ readOnly = false } = {}) {
    if (startupRunning || busy || window.CreatorFeaturePages?.busy()) return;
    startupRunning = true; renderState(); error.classList.add('hidden');
    try {
      if (readOnly) await window.CreatorUsageTerms.requireAcceptance();
      if (updateRecovery) {
        try {
          acceptRecovery(await invoke('hub_update_recovery_status'));
          startupRecoveryRetry = false;
          // A renderer reload must not hide recovery behind Manager-backed
          // migration or restoration. Reopening through the helper resumes startup.
          if (retainedUpdate.retained) return;
        } catch (reason) {
          startupRecoveryRetry = true;
          startupFailed(reason);
          return;
        }
      }
      if (readOnly) await loadPreferences({ readOnly: true });
      else await loadPreferences();
      await window.CreatorConvergence?.run();
      await start({ readOnly });
      startupRecoveryRetry = false;
    } catch (reason) {
      startupFailed(reason);
    } finally {
      startupRunning = false; renderState();
    }
  }
  window.CreatorUsageTerms.requireAcceptance().then(beginStartup).catch(reason => {
    startupFailed(reason); renderState();
  });
})();
