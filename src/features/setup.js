import { controller, node, lines, text } from './common.js';

const licenceUrls = {
  unity: 'https://unity.com/legal/editor-terms-of-service/software',
  android: 'https://developer.android.com/studio/terms',
  openjdk: 'https://openjdk.org/legal/gplv2+ce.html',
};
const sdkGuideUrl = 'https://altvr.app/docs/';
// The backend may make two sequential 10-second requests, then checks local Editors.
const latestSdkTimeoutMs = 30000;
const stableSdkVersion = value => typeof value === 'string' && value.length <= 128
  && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(value);
const finalUnityVersion = value => typeof value === 'string' && value.length <= 32 && /^\d+\.\d+\.\d+f[1-9]\d*$/.test(value);
const environmentComplete = value => Boolean(value?.recipe) && Array.isArray(value.editors) && Array.isArray(value.blockers);
const toolPackages = [
  ['com.unity.render-pipelines.universal', 'URP'],
  ['com.unity.inputsystem', 'Input System'],
  ['com.unity.visualscripting', 'Visual Scripting'],
];

// A readable latest version is not automatically one that can create a project.
function creationPlan(value) {
  // Older Hub backends send none of these fields and choose their own Editor.
  const recommends = ['recommendedEditorVersion', 'recommendedEnvironment', 'creationProblem'].some(name => value[name] !== undefined);
  const missing = toolPackages.filter(([name]) => !value.dependencies[name]).map(([, label]) => label);
  const planned = value.recommendedEnvironment;
  if (value.creationProblem) return { problem: text(value.creationProblem) };
  if (missing.length) return { problem: `Its metadata is incomplete: no exact version for ${missing.join(', ')}.` };
  if (recommends && !(finalUnityVersion(value.recommendedEditorVersion) && environmentComplete(planned)
    && planned.recipe.editorVersion === value.recommendedEditorVersion && planned.recipe.creatorSdkVersion === value.version)) {
    return { problem: 'Its recommended Unity setup could not be confirmed.' };
  }
  return { selection: {
    version: value.version, tested: false, declaredUrp: value.dependencies['com.unity.render-pipelines.universal'],
    ...(recommends ? { editorVersion: value.recommendedEditorVersion, environment: planned, warning: value.recommendationWarning ? text(value.recommendationWarning) : '' } : {}),
  } };
}

function sdkAdvice(project, latest) {
  if (project?.sdkEmbedded) return 'Custom SDK: Unity uses the copy in this project. See the Creator SDK finding below before switching to registry updates.';
  const installed = project?.sdkVersion;
  if (installed && !stableSdkVersion(installed)) return 'This SDK uses a custom version or source. Check it in Unity Package Manager before changing it.';
  if (installed && latest) {
    const parts = version => version.split('+')[0].split('.').map(BigInt);
    const current = parts(installed);
    const available = parts(latest.version);
    const difference = current.findIndex((value, index) => value !== available[index]);
    if (difference < 0) return `This project lists Creator SDK ${installed}, the latest stable version.`;
    if (current[difference] > available[difference]) return `This project lists Creator SDK ${installed}, newer than the registry version. Hub will keep it.`;
    return `This project lists Creator SDK ${installed}. Version ${latest.version} is available. Back up your project, then open it in Unity and choose Update under Creator SDK Setup > SDK version if offered. Repair won't switch SDK versions.`;
  }
  return 'For SDK setup issues, use the SDK install/update guide above to update in Unity Package Manager. Open this project and let Unity finish importing and compiling, then Inspect again.';
}

export function mount(root, api) {
  root.innerHTML = `
    <div class="feature-heading"><h2>Project Setup</h2><div class="feature-actions"><span data-field="status" role="status">Checking availability</span><button data-field="home" class="text-button" type="button">Back to Home</button></div></div>
    <p data-field="error" class="feature-error" role="alert" hidden></p>
    <button data-field="retry" class="text-button" type="button" hidden>Check connection again</button>
    <fieldset data-field="controls" disabled aria-label="Project Setup controls">
      <div class="feature-tabs" role="tablist" aria-label="Project mode">
        <button data-field="new-tab" role="tab" aria-selected="true" aria-controls="feature-setup-new" type="button">New project</button>
        <button data-field="existing-tab" role="tab" aria-selected="false" aria-controls="feature-setup-existing" type="button">Existing project</button>
      </div>
      <div class="feature-grid">
        <div>
          <section id="feature-setup-new" role="tabpanel" aria-label="New project">
            <label>Project name<input data-field="name" type="text" maxlength="64" value="My Creator Space" autocomplete="off"></label>
            <div class="feature-input-row"><label>Project folder<input data-field="parent" type="text" autocomplete="off" spellcheck="false"></label><button data-field="browse" class="text-button" type="button"><span class="icon icon-folder" aria-hidden="true"></span> Browse</button></div>
            <p data-field="recipe" class="feature-note">Requirements not checked</p>
            <div class="feature-heading"><h3>New project SDK</h3><button data-field="sdk-retry" class="text-button" type="button"><span class="icon icon-refresh" aria-hidden="true"></span> Retry latest SDK lookup</button></div>
            <p data-field="sdk-selection" role="status">No SDK selected.</p>
            <p data-field="sdk-package-plan" class="feature-note" hidden></p>
            <p data-field="sdk-error" class="feature-note" role="status" hidden></p>
            <button data-field="sdk-tested" class="text-button" type="button" hidden>Use tested SDK</button>
            <p class="feature-note">Installation needs your approval. Unity sign-in, licensing and administrator prompts still need you.</p>
            <div class="feature-actions" aria-label="Installation licence terms"><span class="feature-note">Licence terms:</span><button data-field="licence-unity" class="text-button" type="button">Unity <span class="icon icon-external" aria-hidden="true"></span></button><button data-field="licence-android" class="text-button" type="button">Android SDK/NDK <span class="icon icon-external" aria-hidden="true"></span></button><button data-field="licence-openjdk" class="text-button" type="button">OpenJDK <span class="icon icon-external" aria-hidden="true"></span></button></div>
            <div class="feature-actions"><button data-field="create" class="primary-button" type="button" disabled>Set up and create project</button><button data-field="open" class="text-button" type="button" hidden>Open project in Unity</button><button data-field="another" class="text-button" type="button" hidden>Create another project</button></div>
            <div data-field="created" class="feature-output" role="status"></div>
            <p data-field="hub-result" class="feature-note"></p>
            <div class="feature-actions"><button data-field="register" class="text-button" type="button" hidden>Retry adding to Unity Hub</button><button data-field="restart" class="text-button" type="button" hidden>Restart Unity Hub</button></div>
          </section>
          <section id="feature-setup-existing" role="tabpanel" aria-label="Existing project" hidden>
            <div class="feature-heading"><h3>Latest Creator SDK</h3><button data-field="latest-refresh" class="icon-button" type="button" title="Refresh latest SDK requirements" aria-label="Refresh latest SDK requirements"><span class="icon icon-refresh" aria-hidden="true"></span></button></div>
            <p data-field="latest-status" class="feature-note" role="status">Latest SDK requirements have not been checked.</p>
            <p data-field="latest-error" class="feature-note" role="status" hidden></p>
            <p data-field="latest-dependencies" class="feature-note"></p>
            <button data-field="sdk-guide" class="text-button" type="button">SDK install/update guide <span class="icon icon-external" aria-hidden="true"></span></button>
            <div class="feature-input-row"><label>Unity project folder<input data-field="existing-path" type="text" autocomplete="off" spellcheck="false"></label><button data-field="existing-browse" class="text-button" type="button"><span class="icon icon-folder" aria-hidden="true"></span> Browse</button></div>
            <button data-field="inspect" class="primary-button" type="button">Inspect project</button>
            <p data-field="inspection-summary" role="status"></p>
            <div data-field="findings"></div><ul data-field="changes"></ul>
            <div data-field="skipped" hidden><strong>Checks and repairs not run</strong><ul data-field="skipped-checks"></ul></div>
            <details data-field="diagnostics" hidden><summary>Technical details for support</summary>
              <label>Setup recovery details<textarea data-field="diagnostic-details" rows="5" readonly spellcheck="false"></textarea></label>
              <button data-field="copy-diagnostics" class="text-button" type="button">Copy recovery details</button>
              <p data-field="copy-status" class="feature-note" role="status"></p>
            </details>
            <button data-field="review-hub" class="text-button" type="button" hidden>Open Unity Hub</button>
            <label class="feature-check"><input data-field="approval" type="checkbox"><span data-field="approval-label">Back up settings and allow Unity to import and validate this project.</span></label>
            <div class="feature-actions"><button data-field="repair" class="primary-button" type="button" disabled>Back up and apply repairs</button><button data-field="validate" class="text-button" type="button" disabled>Back up and validate</button><button data-field="open-existing" class="text-button" type="button" hidden>Open project in Unity</button></div>
            <p data-field="import-guidance" class="feature-note" hidden></p>
            <div data-field="existing-result" class="feature-output" role="status"></div>
          </section>
          <div data-field="activity" class="feature-section" role="status" hidden><strong data-field="stage"></strong><p data-field="detail"></p><progress data-field="progress" max="100"></progress><p data-field="transfer" class="feature-note"></p></div>
        </div>
        <section class="feature-section" aria-label="Requirements">
          <div class="feature-heading"><h3 data-field="requirements-title">New-project requirements</h3><button data-field="refresh" class="icon-button" type="button" title="Check requirements again" aria-label="Check requirements again"><span class="icon icon-refresh" aria-hidden="true"></span></button></div>
          <p data-field="platform" class="feature-note"></p><div data-field="requirements"></div><div data-field="blockers" class="feature-note"></div>
          <button data-field="hub" class="text-button" type="button">Open Unity Hub</button>
        </section>
      </div>
    </fieldset>`;
  const page = controller(root, api, 'setup');
  const $ = page.field;
  page.on($('home'), 'click', () => { if (!page.busy()) api.openHome(); });
  let environment = null;
  let created = null;
  let inspection = null;
  let inspectionRevision = 0;
  let inspectedProjectPath = null;
  let latestSdk = null;
  let latestPending = false;
  let latestTimer;
  let selectedSdk = null;
  // The last latest-SDK choice shown to the user, kept only to explain a changed choice.
  let reviewedSdk = null;
  let changeMessage = '';
  let sdkSelectionError = null;
  let sdkRefusalOnly = false;
  let disposed = false;
  let refreshLatestOnShow = false;
  let hub = null;
  let operation = null;
  let stage = 0;
  const run = async (action, label) => {
    if (!page.busy()) sdkRefusalOnly = false;
    const result = await page.run(action, label);
    if (result && !root.querySelector('#feature-setup-existing').hidden && inspection?.findings.some(finding => finding.status === 'blocked')) $('status').textContent = 'Review findings';
    controls(); return result;
  };
  function clearSdkError() {
    sdkSelectionError = null;
    // The shared alert may instead belong to a later action or a failed requirements probe.
    if (!sdkRefusalOnly) return;
    sdkRefusalOnly = false;
    $('error').hidden = true;
    $('status').textContent = 'Ready';
  }
  // `environment` always keeps the original probe's recipe, which defines the tested fallback.
  function newEnvironment() {
    const planned = selectedSdk?.environment;
    if (!planned || !environment) return environment;
    // The local probe is newer, but its readiness only applies to its own Editor version.
    return planned.recipe.editorVersion === environment.recipe.editorVersion
      ? { ...environment, recipe: planned.recipe } : planned;
  }
  function sdkChangeNotice() {
    if (!reviewedSdk || !selectedSdk || selectedSdk.tested) return '';
    const editor = choice => choice.editorVersion || environment?.recipe?.editorVersion;
    const changes = [];
    if (reviewedSdk.version !== selectedSdk.version) changes.push(`Creator SDK ${reviewedSdk.version} to ${selectedSdk.version}`);
    if (editor(reviewedSdk) !== editor(selectedSdk)) changes.push(`Unity ${editor(reviewedSdk)} to ${editor(selectedSdk)}`);
    return changes.length ? `Changed since your last check: ${changes.join('; ')}. Review this before creating a project.` : '';
  }
  function controls() {
    $('home').disabled = page.busy();
    const partial = inspection?.partialRepair === true;
    const target = newEnvironment();
    const canBootstrap = ['windows', 'linux'].includes(target?.platform);
    $('create').disabled = Boolean(created) || !target || (!target.ready && !canBootstrap) || !selectedSdk;
    $('name').disabled = $('parent').disabled = $('browse').disabled = Boolean(created);
    $('open').hidden = $('another').hidden = !created;
    $('inspect').disabled = !$('existing-path').value.trim();
    $('repair').disabled = !inspection?.canRepair || !$('approval').checked;
    $('validate').disabled = partial || !inspection?.canValidate || !$('approval').checked;
    $('repair').hidden = !inspection?.canRepair;
    $('validate').hidden = partial || !inspection?.canValidate;
    $('approval').parentElement.hidden = !inspection?.canRepair && (partial || !inspection?.canValidate);
    const sdkAddition = partial && inspection?.canRepair && !inspection.sdkVersion
      ? inspection.proposedChanges?.find(change => text(change).startsWith('Add com.sidequest.creator-sdk ')) : null;
    $('approval-label').textContent = sdkAddition ? `Back up and apply all listed changes, including: ${sdkAddition}`
      : partial ? 'Back up and apply supported repairs' : 'Back up settings and allow Unity to import and validate this project.';
    $('repair').textContent = partial ? 'Back up and apply supported repairs' : 'Back up and apply repairs';
    $('review-hub').hidden = !inspection?.findings.some(finding => finding.status === 'blocked');
    $('open-existing').hidden = !inspectedProjectPath;
    $('import-guidance').hidden = !inspectedProjectPath;
    if (inspection) $('import-guidance').textContent = sdkAdvice(inspection, !latestPending && $('latest-error').hidden ? latestSdk : null);
    $('latest-refresh').disabled = latestPending;
    $('sdk-retry').disabled = (latestPending && !selectedSdk) || Boolean(created);
    $('sdk-tested').hidden = !sdkSelectionError || Boolean(created) || !stableSdkVersion(environment?.recipe?.creatorSdkVersion);
    $('sdk-tested').disabled = selectedSdk?.tested === true;
    $('sdk-tested').textContent = `Use tested SDK ${environment?.recipe?.creatorSdkVersion || ''}`;
    const sdkLabel = selectedSdk?.tested ? 'tested fallback, not latest'
      : latestSdk && latestSdk.version !== selectedSdk?.version ? `latest stable: ${latestSdk.version}` : 'latest stable';
    $('sdk-selection').textContent = latestPending && !selectedSdk && !created ? 'Checking latest stable Creator SDK... No SDK selected.'
      : selectedSdk ? `Selected: Creator SDK ${selectedSdk.version} (${sdkLabel}).`
      : 'No SDK selected.';
    const declaredUrp = selectedSdk?.declaredUrp;
    const urpVersion = target?.recipe?.urpVersion;
    const planNotes = created ? [] : [changeMessage, sdkChangeNotice(), selectedSdk?.warning].filter(Boolean);
    if (declaredUrp && urpVersion && declaredUrp !== urpVersion) {
      planNotes.push(`URP ${urpVersion} will be validated with this SDK; its metadata declares ${declaredUrp}. The project is not ready until Unity validation passes.`);
    }
    $('sdk-package-plan').hidden = planNotes.length === 0;
    $('sdk-package-plan').textContent = planNotes.join(' ');
    $('sdk-error').hidden = !sdkSelectionError || Boolean(created);
    $('sdk-error').textContent = sdkSelectionError ? `${sdkSelectionError} Retry the latest SDK lookup or explicitly choose the tested fallback.` : '';
    $('register').hidden = !created || Boolean(hub?.registered);
    $('restart').hidden = !hub?.registered || !hub?.refreshPending || !['windows', 'linux'].includes(environment?.platform);
  }
  async function refreshLatestSdk(chooseLatest = false) {
    if (disposed || operation === 'create' || (latestPending && !chooseLatest)) return;
    // Existing-project refreshes must not undo a refusal or an explicit tested choice.
    if (!created && (chooseLatest || !(selectedSdk && (selectedSdk.tested || sdkSelectionError)))) {
      if (selectedSdk && !selectedSdk.tested) reviewedSdk ||= selectedSdk;
      selectedSdk = null;
      clearSdkError();
    }
    // Retry and Create another can adopt an in-flight Existing lookup. Only an empty draft takes its result.
    if (latestPending) { controls(); return; }
    latestPending = true;
    $('latest-status').textContent = 'Checking latest Creator SDK requirements...';
    $('latest-error').hidden = true;
    controls();
    try {
      const value = await Promise.race([
        page.call('latest_sdk_requirements'),
        new Promise((_, reject) => { latestTimer = setTimeout(() => reject(new Error('Latest SDK lookup timed out.')), latestSdkTimeoutMs); }),
      ]);
      if (disposed) return;
      if (!stableSdkVersion(value?.version)
        || (value.unityVersion != null && (typeof value.unityVersion !== 'string' || !value.unityVersion.trim() || value.unityVersion.length > 100))
        || !value.dependencies || typeof value.dependencies !== 'object' || Array.isArray(value.dependencies)
        || Object.entries(value.dependencies).length > 128
        || toolPackages.some(([name]) => value.dependencies[name] !== undefined && !stableSdkVersion(value.dependencies[name]))
        || Object.entries(value.dependencies).some(([name, version]) => !name.trim() || name.length > 200 || typeof version !== 'string' || !version.trim() || version.length > 200)) {
        throw new Error('Latest SDK requirements were incomplete.');
      }
      latestSdk = value;
      if (!created && !selectedSdk) {
        const plan = creationPlan(value);
        if (plan.problem) sdkSelectionError = `Creator SDK ${value.version} cannot be used for a new project yet. ${plan.problem}`;
        else selectedSdk = plan.selection;
      }
      $('latest-status').textContent = `Latest Creator SDK: ${value.version}. ${value.unityVersion ? `Unity requirement: ${value.unityVersion}.` : 'No minimum Unity version declared.'}${finalUnityVersion(value.recommendedEditorVersion) ? ` New projects use Unity ${value.recommendedEditorVersion}.` : ''}`;
      $('latest-dependencies').textContent = toolPackages
        .filter(([name]) => value.dependencies[name]).map(([name, label]) => `${label}: ${value.dependencies[name]}`).join(' · ');
    } catch (error) {
      if (disposed) return;
      if (!created && !selectedSdk) sdkSelectionError = `Latest SDK unavailable. ${text(error)}`;
      $('latest-status').textContent = latestSdk ? `Last retrieved Creator SDK: ${latestSdk.version}. ${latestSdk.unityVersion ? `Unity requirement: ${latestSdk.unityVersion}.` : 'No minimum Unity version declared.'}` : 'Latest SDK requirements unavailable.';
      $('latest-error').textContent = `${text(error)} You can still inspect this project or open the SDK guide.`;
      $('latest-error').hidden = false;
    } finally {
      clearTimeout(latestTimer); latestPending = false;
      if (!disposed) { renderRequirements(); controls(); }
    }
  }
  function renderEnvironment(value) {
    if (!environmentComplete(value)) throw new Error('Requirements response is incomplete. Check again.');
    environment = value;
    if (!$('parent').value) $('parent').value = value.suggestedProjectParent || '';
    $('platform').textContent = text(value.platform);
    renderRequirements();
    controls();
  }
  // Progress reports the selected recipe. It must not redefine the tested fallback.
  function renderProgressEnvironment(value) {
    if (!environmentComplete(value)) throw new Error('Requirements response is incomplete. Check again.');
    if (!environment) { renderEnvironment(value); return; }
    if (selectedSdk?.environment) selectedSdk.environment = value;
    if (value.recipe.editorVersion === environment.recipe.editorVersion) environment = { ...value, recipe: environment.recipe };
    renderRequirements();
    controls();
  }
  function renderRequirements() {
    if (!environment) return;
    const existing = !root.querySelector('#feature-setup-existing').hidden;
    const target = newEnvironment();
    const value = existing ? environment : target;
    const recipe = target.recipe;
    $('recipe').textContent = `Unity and build tools: Unity ${recipe.editorVersion} · URP ${recipe.urpVersion} · Input ${recipe.inputSystemVersion}`;
    $('requirements-title').textContent = existing ? 'Existing-project requirements' : 'New-project requirements';
    const version = existing ? inspection?.editorVersion : value.recipe.editorVersion;
    const editor = version ? value.editors.find(item => item.version === version || (!existing && !item.version && item.exactRecipe)) : null;
    const rows = [
      ['Unity Hub or Unity CLI', value.hubInstalled ? `Hub ${value.hubVersion || 'detected'}` : value.unityCliInstalled ? 'CLI detected' : 'Missing', value.hubInstalled || value.unityCliInstalled],
      [version ? `Unity ${version}` : 'Project Unity version', editor ? 'Installed' : version ? 'Missing' : 'Inspect project first', Boolean(editor)],
    ];
    if (editor) rows.push(['Android Build Support', editor.androidPlayer ? 'Installed' : 'Missing', editor.androidPlayer],
      ['Android SDK, NDK and OpenJDK', editor.androidSdk && editor.androidNdk && editor.openJdk ? 'Installed' : 'Incomplete', editor.androidSdk && editor.androidNdk && editor.openJdk],
      ['Windows build support', editor.windowsStandalone ? 'Installed' : 'Missing', editor.windowsStandalone]);
    if (editor && !existing) rows.push(['Official 3D URP template', editor.urpTemplate ? 'Available' : 'Missing', editor.urpTemplate]);
    $('requirements').replaceChildren(...rows.map(([label, value, ready]) => {
      const row = node('div', null, 'feature-row'); row.append(node('span', label), node('span', value, ready ? 'feature-good' : 'feature-warn')); return row;
    }));
    lines($('blockers'), existing
      ? (!version ? ['Inspect the project to check its own Editor version.'] : !editor ? [`Install Unity ${version} in Unity Hub, then check requirements again. The project version will not be changed.`] : [])
      : [...(!editor ? ['Will install: Android tools, Windows support and the URP template.'] : []), ...value.blockers]);
  }
  function showHub(value) { hub = value; $('hub-result').textContent = value?.message || ''; controls(); }
  function showSkippedChecks(checks) {
    const skipped = Array.isArray(checks) ? checks : [];
    $('skipped').hidden = skipped.length === 0;
    $('skipped-checks').replaceChildren(...skipped.map(check => node('li', check)));
  }
  function clearInspection() { inspectionRevision++; inspection = null; inspectedProjectPath = null; $('approval').checked = false; $('inspection-summary').replaceChildren(); $('findings').replaceChildren(); $('changes').replaceChildren(); $('skipped').hidden = true; $('skipped-checks').replaceChildren(); $('existing-result').replaceChildren(); $('diagnostics').hidden = true; $('diagnostic-details').value = ''; $('copy-status').textContent = ''; renderRequirements(); controls(); }
  function startActivity(kind, label, detail) {
    operation = kind; stage = 0;
    $('stage').textContent = label; $('detail').textContent = detail;
    $('progress').removeAttribute('value'); $('transfer').textContent = '';
    $('activity').hidden = false;
  }
  function setMode(mode) {
    if (page.busy()) return;
    const enteringExisting = mode === 'existing' && root.querySelector('#feature-setup-existing').hidden;
    for (const name of ['new', 'existing']) {
      root.querySelector(`#feature-setup-${name}`).hidden = mode !== name;
      $(name + '-tab').setAttribute('aria-selected', String(mode === name));
    }
    renderRequirements();
    if (enteringExisting) void refreshLatestSdk();
  }
  page.on($('new-tab'), 'click', () => setMode('new'));
  page.on($('existing-tab'), 'click', () => setMode('existing'));
  for (const name of ['new', 'existing']) page.on($(name + '-tab'), 'keydown', event => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); const next = event.key === 'Home' ? 'new' : event.key === 'End' ? 'existing' : name === 'new' ? 'existing' : 'new';
      setMode(next); $(next + '-tab').focus();
    }
  });
  for (const [button, field] of [['browse', 'parent'], ['existing-browse', 'existing-path']]) page.on($(button), 'click', () => run(async () => {
    const folder = await page.call('pick_parent_folder');
    if (folder) { $(field).value = folder; if (field === 'existing-path') clearInspection(); }
  }, 'Choosing folder'));
  page.on($('refresh'), 'click', () => {
    if (page.busy()) return;
    if (!root.querySelector('#feature-setup-existing').hidden) void refreshLatestSdk();
    // This is an explicit retry of a default choice, but never of the chosen fallback.
    else if (!created) void refreshLatestSdk(!selectedSdk?.tested);
    return run(async () => { renderEnvironment(await page.call('probe_environment')); }, 'Checking requirements');
  });
  page.on($('latest-refresh'), 'click', () => { if (!page.busy()) void refreshLatestSdk(); });
  page.on($('sdk-retry'), 'click', () => { if (!page.busy() && !created) void refreshLatestSdk(true); });
  page.on($('sdk-tested'), 'click', () => {
    if (page.busy() || created || !sdkSelectionError || !stableSdkVersion(environment?.recipe?.creatorSdkVersion)) return;
    selectedSdk = { version: environment.recipe.creatorSdkVersion, tested: true };
    reviewedSdk = null;
    changeMessage = '';
    clearSdkError();
    renderRequirements();
    controls();
  });
  page.on($('sdk-guide'), 'click', () => run(() => page.call('open_official_url', { url: sdkGuideUrl }), 'Opening SDK guide'));
  page.on($('retry'), 'click', () => { if (!page.busy()) void api.retry('setup'); });
  page.on($('hub'), 'click', () => run(() => page.call('launch_hub'), 'Opening Unity Hub'));
  page.on($('review-hub'), 'click', () => run(() => page.call('launch_hub'), 'Opening Unity Hub'));
  page.on($('copy-diagnostics'), 'click', async () => {
    if (page.busy() || $('diagnostics').hidden) return;
    try {
      await navigator.clipboard.writeText($('diagnostic-details').value);
      $('copy-status').textContent = 'Recovery details copied. Share them with support; no project files were changed.';
    } catch {
      $('diagnostic-details').focus(); $('diagnostic-details').select();
      $('copy-status').textContent = 'Automatic copy was unavailable. The details are selected for copying.';
    }
  });
  for (const [name, url] of Object.entries(licenceUrls)) page.on($(`licence-${name}`), 'click', () => run(() => page.call('open_official_url', { url }), 'Opening licence terms'));
  page.on($('create'), 'click', async () => {
    let choiceChanged = false;
    await run(async () => {
    if (created || !environment || !$('name').value.trim() || !$('parent').value.trim()) throw new Error('Enter a project name and folder.');
    if (!selectedSdk) throw new Error('Wait for the latest SDK lookup, retry it, or explicitly choose the tested SDK before creating a project.');
    const choice = selectedSdk;
    startActivity('create', 'Creating project', 'Checking project path and Unity requirements.'); $('created').replaceChildren();
    sdkSelectionError = null;
    reviewedSdk = null;
    changeMessage = '';
    controls();
    let creationError;
    try {
      const sdkChoice = choice.tested ? { useTestedSdk: true }
        : { sdkVersion: choice.version, ...(choice.editorVersion ? { editorVersion: choice.editorVersion } : {}) };
      const value = await page.call('create_project', { request: { projectName: $('name').value, parentDirectory: $('parent').value, ...sdkChoice } });
      if (!choice.tested && value?.success === false && value.failureCode === 'sdkPrecreationRefused') {
        if (['sdkChanged', 'editorChanged'].includes(value.reason)) {
          // The backend already checked again. Drop the stale choice and show the new one for review.
          choiceChanged = true; reviewedSdk = choice; selectedSdk = null;
          changeMessage = 'The recommended SDK or Unity version changed before creation started. No project files were created. Check the updated selection, then choose Create again.';
          return;
        }
        sdkSelectionError = `SDK ${choice.version} was refused before project creation. ${value.message}`;
        sdkRefusalOnly = true;
        throw new Error(value.message);
      }
      lines($('created'), [value.message, value.projectPath, value.logPath ? `Log: ${value.logPath}` : null]);
      if (!value.success) throw new Error(value.message || 'Project validation failed. Review the local log before retrying.');
      created = value.projectPath; showHub(value.hub);
    } catch (error) { creationError = error; throw error; }
    finally {
      operation = null; $('activity').hidden = true;
      try { renderEnvironment(await page.call('probe_environment')); }
      catch (error) {
        sdkRefusalOnly = false;
        const issue = `Requirements could not be refreshed. Last checked requirements may be out of date. ${text(error)}`;
        throw new Error([creationError?.message || text(creationError), issue].filter(Boolean).join('\n'));
      }
    }
    }, 'Creating project');
    if (!choiceChanged || disposed) return;
    // A failed requirements probe is still a real error and keeps its own status.
    if ($('error').hidden) $('status').textContent = 'Review changes';
    await refreshLatestSdk(true);
  });
  page.on($('open'), 'click', () => { if (created) return run(() => page.call('open_project', { path: created }), 'Opening project'); });
  page.on($('another'), 'click', () => { if (page.busy()) return; created = null; hub = null; selectedSdk = null; reviewedSdk = null; changeMessage = ''; $('created').replaceChildren(); $('hub-result').textContent = ''; void refreshLatestSdk(true); $('name').focus(); });
  page.on($('register'), 'click', () => run(async () => showHub(await page.call('register_project', { path: created })), 'Adding to Unity Hub'));
  page.on($('restart'), 'click', () => run(async () => { if (await page.call('restart_hub')) showHub({ ...hub, refreshPending: false, message: 'Unity Hub restarted. Check its Projects list.' }); }, 'Restarting Unity Hub'));
  page.on($('existing-path'), 'input', clearInspection);
  page.on($('approval'), 'change', controls);
  function renderInspection(result, { afterOperation = false } = {}) {
    inspection = result; $('existing-path').value = result.projectPath;
    inspectedProjectPath = result.projectPath;
    const blockers = result.findings.filter(finding => finding.status === 'blocked').length;
    const unqualified = result.findings.some(finding => finding.qualificationRequired === true);
    const inspectionNote = afterOperation ? '' : ' No project files were changed.';
    $('inspection-summary').textContent = blockers
      ? `${blockers} ${blockers === 1 ? 'item needs' : 'items need'} review. See the items marked "Needs attention" below.${unqualified ? ' Hub will keep your newer versions.' : ''}${inspectionNote}`
      : result.partialRepair === true && !result.canRepair
        ? `Inspection complete. No automatic repairs available. Some checks will be skipped. Finish checking in Unity.${inspectionNote}`
      : result.partialRepair === true
        ? `Inspection complete. Hub can repair the items below without changing your newer versions. Some checks will be skipped.${inspectionNote}`
      : result.canRepair && !result.canValidate
        ? `Inspection complete. Review the repairs below. Hub can check the project again after repair.${inspectionNote}`
        : `Inspection complete.${inspectionNote}`;
    const labels = { pass: ['Ready', 'feature-good'], blocked: ['Needs attention', 'feature-warn'], repair: ['Repair available', 'feature-warn'], check: ['Check in Unity', 'feature-note'] };
    $('findings').replaceChildren(...result.findings.map(finding => {
      const [label, style] = finding.qualificationRequired === true ? ['Newer version kept', 'feature-note'] : Object.hasOwn(labels, finding.status) ? labels[finding.status] : ['Review', 'feature-note'];
      const block = node('div', null, 'feature-section'); block.append(node('strong', `${finding.title}: ${label}`, style), node('p', finding.detail)); return block;
    }));
    $('changes').replaceChildren(...result.proposedChanges.map(change => node('li', change)));
    showSkippedChecks(result.skippedChecks);
    const diagnostics = result.findings.filter(finding => Array.isArray(finding.diagnosticPaths) && finding.diagnosticPaths.length);
    if (diagnostics.length) {
      $('diagnostic-details').value = [`Project: ${result.projectPath}`, ...diagnostics.flatMap(finding => [finding.title, finding.detail, ...finding.diagnosticPaths])].join('\n');
      $('diagnostics').hidden = false;
    }
    renderRequirements();
  }
  page.on($('inspect'), 'click', () => run(async () => {
    clearInspection();
    const path = $('existing-path').value;
    const revision = inspectionRevision;
    const result = await page.call('inspect_project', { path });
    if (revision !== inspectionRevision || path !== $('existing-path').value) throw new Error('Project selection changed during inspection. Inspect the current folder again.');
    renderInspection(result);
  }, 'Inspecting project; no files changed'));
  async function existing(repair) {
    return run(async () => {
      if (!inspection || !$('approval').checked || (!repair && inspection.partialRepair) || !(repair ? inspection.canRepair : inspection.canValidate)) throw new Error('Inspect and approve the reviewed changes first.');
      const reviewed = inspection;
      const revision = inspectionRevision;
      let partial = reviewed.partialRepair === true;
      let succeeded = false;
      $('inspection-summary').textContent = 'Operation in progress. The findings below describe the pre-operation inspection.';
      startActivity('existing', reviewed.partialRepair ? 'Applying supported repairs' : repair ? 'Repairing project' : 'Validating project', 'Preparing the settings backup.');
      try {
        const result = await page.call('run_existing_project', { request: { projectPath: reviewed.projectPath, fingerprint: reviewed.fingerprint, repair, approved: true } });
        partial ||= result.partialRepair === true;
        if (partial) showSkippedChecks(result.skippedChecks ?? reviewed.skippedChecks);
        lines($('existing-result'), [partial && result.success ? 'Supported repairs applied. Full project validation was not run.' : result.message, result.backupPath ? `Backup: ${result.backupPath}` : null, result.reportPath ? `Report: ${result.reportPath}` : null]);
        if (!result.success) throw new Error(result.message || 'Validation needs attention. Review the report.');
        succeeded = true;
      } finally {
        inspection = null; $('approval').checked = false; operation = null; $('activity').hidden = true;
        $('inspection-summary').textContent = partial
          ? 'Inspect again after Unity finishes importing and compiling. The findings below describe the pre-operation inspection.'
          : 'Inspect again before another repair or validation. The findings below describe the pre-operation inspection.';
      }
      if (succeeded && !partial && revision === inspectionRevision && $('existing-path').value === reviewed.projectPath) {
        const completed = repair ? 'Repairs finished.' : 'Validation finished.';
        $('inspection-summary').textContent = `${completed} Checking the project again...`;
        $('findings').replaceChildren(); $('changes').replaceChildren();
        $('diagnostics').hidden = true; $('diagnostic-details').value = '';
        try {
          const refreshed = await page.call('inspect_project', { path: reviewed.projectPath });
          if (revision !== inspectionRevision || $('existing-path').value !== reviewed.projectPath) return;
          renderInspection(refreshed, { afterOperation: true });
          $('inspection-summary').textContent = `${completed} ${$('inspection-summary').textContent}`;
        } catch (reason) {
          if (revision !== inspectionRevision || $('existing-path').value !== reviewed.projectPath) return;
          $('inspection-summary').textContent = `${completed} The follow-up check did not finish. Choose Inspect project to try that check again. No further repair was started.`;
          throw reason;
        }
      }
    }, repair ? 'Backing up and repairing' : 'Backing up and validating');
  }
  page.on($('repair'), 'click', () => existing(true));
  page.on($('validate'), 'click', () => existing(false));
  page.on($('open-existing'), 'click', () => {
    if (page.busy() || !inspectedProjectPath) return;
    return run(() => page.call('open_project', { path: inspectedProjectPath }), 'Opening project');
  });
  const hide = page.hide.bind(page);
  const dispose = page.dispose.bind(page);
  const visibility = new MutationObserver(() => {
    // The shell marks the page initialized only after startup, terms and feature checks pass.
    if (refreshLatestOnShow && !root.hidden && page.initialized === true && !document.querySelector('#usage-terms-dialog')?.open) {
      refreshLatestOnShow = false;
      const existingVisible = !root.querySelector('#feature-setup-existing').hidden;
      // Returning never rechecks an explicitly chosen fallback or a finished project.
      if (!page.busy() && (existingVisible || (!created && !selectedSdk?.tested))) void refreshLatestSdk();
    }
  });
  visibility.observe(root, { attributes: true, attributeFilter: ['hidden'] });
  return Object.assign(page, {
    hide() { if (page.initialized === true) refreshLatestOnShow = true; hide(); },
    dispose() { const result = dispose(); if (result) { disposed = true; clearTimeout(latestTimer); visibility.disconnect(); } return result; },
    initialize: () => run(async () => { renderEnvironment(await page.call('probe_environment')); void refreshLatestSdk(); }, 'Checking requirements'),
    event(name, value) {
      if (!operation || !page.busy() || !value || typeof value !== 'object') return;
      if (operation === 'existing' && name !== 'existing-progress') return;
      if (operation === 'create' && !['setup-progress', 'requirements-progress'].includes(name)) return;
      if (name === 'setup-progress') {
        if (!Number.isInteger(value.step) || value.step < stage || value.step < 1 || value.step > 7) return;
        stage = value.step; $('stage').textContent = `Stage ${stage} of 7`;
        $('progress').value = (stage - 1) / 7 * 100;
        if (value.environment) renderProgressEnvironment(value.environment);
      } else {
        $('stage').textContent = text(value.stage || (operation === 'existing' ? 'Working in Unity' : 'Installing requirements'));
        if (typeof value.percent === 'number' && Number.isFinite(value.percent) && value.percent >= 0 && value.percent <= 100) $('progress').value = value.percent;
        else $('progress').removeAttribute('value');
      }
      $('detail').textContent = text(value.detail);
      const transfer = value.transfer;
      const bytes = value => Number.isSafeInteger(value) && value >= 0;
      $('transfer').textContent = transfer && bytes(transfer.downloadedBytes) ? `${transfer.downloadedBytes.toLocaleString()} B${bytes(transfer.totalBytes) ? ` / ${transfer.totalBytes.toLocaleString()} B` : ''}${Number.isFinite(transfer.bytesPerSecond) && transfer.bytesPerSecond >= 0 ? ` · ${Math.round(transfer.bytesPerSecond).toLocaleString()} B/s` : ''}` : '';
    },
    help: [
      ['Which tool is this?', 'Project Setup creates and validates Creator SDK projects. MCP connects your AI client to an existing Unity project.'],
      ['What gets installed?', 'Setup checks the pinned Unity Editor, Android tools, Windows build support and URP recipe. Review native installation and licence prompts. Unity sign-in is yours to complete.'],
      ['Repair an existing project', 'Close it in Unity if requested. Inspect first, review the changes, then explicitly approve a backed-up repair or validation. Keep independent project backups.'],
      ['Setup stopped', 'Read the visible error and local report/log. Earlier completed steps may remain. Inspect the project before retrying; no failed operation is retried automatically.'],
    ],
  });
}
