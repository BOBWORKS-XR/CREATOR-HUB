(() => {
  let active;
  let resumeButton;
  const REMINDER = 'creator-hub.convergence-reminder-v1';
  const stages = new Set(['review', 'backed-up', 'connections-reviewed', 'complete']);

  function report(value) {
    const text = (item, limit = 4096) => typeof item === 'string' && item.length <= limit;
    const list = items => Array.isArray(items) && items.length <= 64 && items.every(item => text(item));
    const kept = value?.keptProjects;
    if (!value || typeof value.enabled !== 'boolean' || typeof value.required !== 'boolean'
      || !stages.has(value.stage) || !list(value.settings) || !list(value.backups)
      || !text(value.message, 8192) || !Array.isArray(value.legacyApps) || value.legacyApps.length > 8
      || !value.legacyApps.every(app => app && text(app.name, 512) && text(app.path))
      || (value.retirementAvailable !== undefined && typeof value.retirementAvailable !== 'boolean')
      || (value.streamlined !== undefined && typeof value.streamlined !== 'boolean')
      || (value.moveAvailable !== undefined && typeof value.moveAvailable !== 'boolean')
      || (value.settingsImportAvailable !== undefined && typeof value.settingsImportAvailable !== 'boolean')
      || (value.keepCurrentAvailable !== undefined && typeof value.keepCurrentAvailable !== 'boolean')
      || (kept != null && (!Number.isInteger(kept.newCount) || kept.newCount < 0 || kept.newCount > 256
        || typeof kept.reviewConnections !== 'boolean' || !['review', 'backed-up'].includes(value.stage)
        || value.required || value.moveAvailable !== false || value.recoveryHelp != null
        || value.retirementAvailable || value.keepCurrentAvailable
        || value.settingsImportAvailable !== (value.stage === 'review' && kept.newCount > 0)))
      || (value.recoveryHelp != null && !text(value.recoveryHelp, 16384))
      || (value.reviewKey != null && (typeof value.reviewKey !== 'string' || !/^[a-f0-9]{64}$/.test(value.reviewKey)))
      || (value.stage === 'complete' && (value.required || value.retirementAvailable === true || value.legacyApps.length))) {
      throw new Error('The native migration report could not be verified. Existing apps are kept.');
    }
    return { enabled: value.enabled, required: value.required, stage: value.stage,
      streamlined: value.streamlined === true,
      moveAvailable: value.moveAvailable !== false,
      settingsImportAvailable: value.settingsImportAvailable === true,
      keptProjects: kept == null ? null : { newCount: kept.newCount, reviewConnections: kept.reviewConnections },
      keepCurrentAvailable: value.keepCurrentAvailable === true,
      settings: [...value.settings], backups: [...value.backups], message: value.message,
      reviewKey: value.reviewKey || null,
      recoveryHelp: value.recoveryHelp || null,
      retirementAvailable: value.retirementAvailable === true,
      legacyApps: value.legacyApps.map(app => ({ name: app.name, path: app.path })) };
  }

  function hasReview(value) {
    return value.enabled && (value.required || value.settingsImportAvailable || value.keptProjects?.reviewConnections
      || value.recoveryHelp || value.keepCurrentAvailable);
  }

  function reviewLabel(value) {
    return value && !value.required && (value.settingsImportAvailable || value.keptProjects)
      ? 'Review saved MCP settings' : 'Review migration';
  }

  function hideReview(button) {
    if (!button) return;
    button.hidden = true;
    button.style?.setProperty('display', 'none');
  }

  function reminderMatches(key) {
    if (!key) return false;
    try {
      const raw = window.localStorage.getItem(REMINDER);
      if (!raw || raw.length > 256) return false;
      const saved = JSON.parse(raw);
      return saved?.schemaVersion === 1 && saved.reviewKey === key
        && Object.keys(saved).sort().join(',') === 'reviewKey,schemaVersion';
    } catch { return false; }
  }

  function run(manual = false) {
    if (active) return active;
    const native = window.CreatorHubNative;
    if (native?.convergencePersistence !== true || typeof native.invoke !== 'function') return Promise.resolve();
    let resolve, reject;
    const completion = new Promise((done, failed) => { resolve = done; reject = failed; });
    active = completion;

    async function begin() {
      let current, initialError;
      try { current = report(await native.invoke('convergence_status')); }
      catch (reason) { initialError = reason; }
      if (!initialError && !hasReview(current)) {
        const reopen = resumeButton || (current.streamlined && document.querySelector('#convergence-reopen'));
        hideReview(reopen);
        active = undefined; resolve(); return;
      }
      const reopen = document.querySelector('#convergence-reopen');
      if (reopen) {
        reopen.textContent = reviewLabel(current);
        reopen.hidden = false;
        reopen.style?.removeProperty('display');
        if (resumeButton !== reopen) {
          resumeButton = reopen;
          reopen.addEventListener('click', () => {
            void run(true).catch(() => { reopen.title = 'Migration review could not open. Restart Hub to try again.'; });
          });
        }
      }
      if (!manual && !initialError && reopen && reminderMatches(current.reviewKey)) {
        active = undefined; resolve(); return;
      }
      const ids = ['dialog', 'title', 'summary', 'details', 'error', 'prepare', 'connections', 'retire', 'refresh', 'later'];
      const elements = Object.fromEntries(ids.map(id => [id, document.querySelector(`#convergence-${id}`)]));
      if (Object.values(elements).some(node => !node)) throw new Error('The migration guide is unavailable. Existing apps are kept.');
      const { dialog, title, summary, details, error, prepare, connections, retire, refresh, later } = elements;
      const streamlined = current?.streamlined === true || (!current && native.integratedFeatures === true);
      const move = streamlined && document.querySelector('#convergence-move');
      const progress = streamlined && document.querySelector('#convergence-progress');
      const explanation = document.querySelector('#convergence-explanation');
      const importExplanation = document.querySelector('#convergence-import-explanation');
      const backupDetails = document.querySelector('#convergence-backups');
      const recovery = document.querySelector('#convergence-recovery');
      const recoveryText = document.querySelector('#convergence-recovery-text');
      const copyRecovery = document.querySelector('#convergence-copy-recovery');
      const copyStatus = document.querySelector('#convergence-copy-status');
      const keepCurrent = document.querySelector('#convergence-keep-current');
      const openMcp = document.querySelector('#convergence-open-mcp');
      if (streamlined && (!move || !progress || !explanation || !backupDetails)) throw new Error('The migration guide is unavailable. Existing apps are kept.');
      if (explanation) explanation.hidden = !streamlined;
      const locked = [...document.body.children].filter(node => node !== dialog && !node.inert);
      const previousFocus = document.activeElement;
      let busy = false, ended = false, reminderSaveFailed = false, stopped = false, phase = '', result = '', unlisten;
      let currentKept = false, imported = false, inspectionFailed = false;
      prepare.textContent = 'Back up and continue';
      connections.textContent = 'Move existing connections';
      later.textContent = 'Keep existing apps for now';
      error.hidden = true; error.textContent = '';

      function showError(reason, explanation = current?.keepCurrentAvailable
        ? 'Setup did not finish. Choose Keep my current setup to back up your settings and use Hub without repeating this move. Or check setup again.'
        : 'Setup did not finish. Check setup again to review the saved progress, or choose Not now to return to Hub. No changes will be repeated automatically.') {
        const message = document.createElement('p');
        message.textContent = explanation;
        const diagnostic = document.createElement('details');
        const heading = document.createElement('summary'); heading.textContent = 'Technical details';
        const detail = document.createElement('p'); detail.textContent = `Migration could not continue: ${String(reason).slice(0, 2000)}`;
        diagnostic.append(heading, detail); error.replaceChildren(message, diagnostic);
        error.hidden = false;
      }
      function render(declined = false) {
        const stage = current?.stage || 'review';
        const kept = current?.keptProjects;
        const settingsOnly = current?.required === false && (current.settingsImportAvailable || imported || kept);
        const noReview = current && stage === 'review' && !hasReview(current);
        if (reopen) {
          reopen.textContent = reviewLabel(current);
          if (noReview || (currentKept && !kept)) hideReview(reopen);
        }
        title.textContent = stage === 'review' ? 'Move to unified Creator Hub'
          : stage === 'backed-up' ? 'Review existing connections'
          : stage === 'complete' ? 'Migration complete' : 'Connections reviewed';
        summary.textContent = stage === 'complete' ? current.message : stage === 'connections-reviewed'
          ? current.retirementAvailable ? 'Backups and connections are reviewed. Finish migration to retire the verified standalone app entries.'
            : current.legacyApps.length ? 'Standalone apps remain installed. Cleanup verification is still pending.'
            : 'Connection review is recorded. Cleanup verification is still pending.'
          : current?.message || 'Existing apps and settings are kept until native review succeeds.';
        const rows = [];
        if (stage === 'connections-reviewed' && current?.message) rows.push(`Cleanup check: ${current.message}`);
        for (const item of current?.settings || []) rows.push(`Settings: ${item}`);
        for (const app of current?.legacyApps || []) rows.push(`Standalone app: ${app.name} - ${app.path}`);
        for (const item of current?.backups || []) rows.push(`Backup: ${item}`);
        details.replaceChildren(...rows.map(value => {
          const item = document.createElement('li'); item.textContent = value; return item;
        }));
        const writable = !inspectionFailed && current?.enabled === true && (current.required || current.settingsImportAvailable);
        prepare.hidden = stage !== 'review';
        connections.hidden = stage !== 'backed-up';
        retire.hidden = stage !== 'connections-reviewed' || !current?.retirementAvailable;
        refresh.hidden = stage === 'complete' || (!current && error.hidden);
        prepare.disabled = busy || !writable || stage !== 'review';
        connections.disabled = busy || !writable || stage !== 'backed-up';
        retire.disabled = busy || !writable || stage !== 'connections-reviewed' || !current?.retirementAvailable;
        refresh.disabled = busy;
        later.textContent = stage === 'complete' ? 'Continue in Hub'
          : reminderSaveFailed ? 'Continue without saving reminder' : 'Continue for now';
        later.disabled = busy;
        dialog.setAttribute('aria-busy', String(busy));
        if (recovery && recoveryText && copyRecovery && copyStatus) {
          recovery.hidden = !current?.recoveryHelp || stage === 'complete';
          recoveryText.value = current?.recoveryHelp || '';
          copyRecovery.disabled = busy || recovery.hidden;
          copyStatus.textContent = '';
        }
        if (importExplanation) importExplanation.hidden = !settingsOnly || Boolean(kept) || stage !== 'review';
        if (openMcp) {
          openMcp.hidden = !kept?.reviewConnections || noReview;
          openMcp.disabled = busy || inspectionFailed || openMcp.hidden;
        }
        if (streamlined && !settingsOnly) {
          title.textContent = stage === 'complete' ? 'Move complete' : current?.recoveryHelp ? 'Finish setting up Hub' : 'Move to Hub';
          summary.textContent = stage === 'complete' ? 'Your existing setup is now managed in Creator Hub.'
            : current?.recoveryHelp ? 'Your settings are safe. A previous setup did not finish. Check it again, or use Hub and return to this later.'
            : 'MCP and Project Setup are now part of Hub. Bring over your old settings without moving your Unity projects, or choose Not now to leave this for later.';
          explanation.hidden = Boolean(current?.recoveryHelp);
          if (backupDetails) backupDetails.hidden = !details.childElementCount;
          prepare.hidden = connections.hidden = retire.hidden = true;
          move.hidden = stopped || stage !== 'review' || !current?.required || !current.moveAvailable;
          move.disabled = busy || !writable || stopped || !current?.moveAvailable;
          later.textContent = stage === 'complete' ? 'Continue in Hub' : 'Not now';
          refresh.hidden = busy || stage === 'complete' || (!stopped && stage === 'review' && current?.moveAvailable);
          refresh.textContent = 'Check setup again';
          const phases = { review: 'Waiting for native review...', backup: 'Backing up settings and adding missing projects...',
            connections: 'Moving existing connections...', cleanup: 'Checking standalone app cleanup...' };
          progress.textContent = busy ? phases[phase] || phases.review : stopped ? '' : result || (stage !== 'review' || !current?.moveAvailable ? current?.message || '' : '');
          if (!busy && current?.recoveryHelp) progress.textContent = 'Checking again will not reset your settings or remove an app.';
          progress.hidden = !progress.textContent;
        }
        if (settingsOnly) {
          title.textContent = imported ? 'Saved MCP projects imported' : 'Import saved MCP projects';
          summary.textContent = imported
            ? 'Current preferences and project selection were kept. Original settings are backed up.'
            : 'Combine your saved MCP project lists while keeping your current preferences.';
          if (explanation) explanation.hidden = true;
          if (backupDetails) backupDetails.hidden = !details.childElementCount;
          if (move) move.hidden = true;
          if (progress) progress.hidden = true;
          connections.hidden = retire.hidden = true;
          prepare.hidden = imported || !current.settingsImportAvailable;
          prepare.textContent = 'Back up and import projects';
          refresh.hidden = imported || (error.hidden && current.settingsImportAvailable);
          refresh.textContent = 'Check again';
          later.textContent = imported ? 'Continue in Hub' : reminderSaveFailed ? 'Continue without saving reminder' : 'Not now';
          if (kept) {
            const projects = kept.newCount === 1 ? 'project' : 'projects';
            const count = `${kept.newCount} new ${projects}`;
            title.textContent = imported ? 'New MCP projects imported' : currentKept ? 'Current setup kept'
              : current.settingsImportAvailable ? 'Import new MCP projects' : 'Review MCP connections';
            summary.textContent = imported
              ? `Hub imported ${count}. Your older list, apps and connections are unchanged.`
              : current.settingsImportAvailable
                ? `Add only ${count} to Hub. Skipped folders stay skipped. Your older list, apps and connections stay unchanged.`
                : currentKept ? 'Your settings were backed up.' : 'Your current setup is unchanged.';
            if (kept.reviewConnections) summary.textContent += ' To check connections separately, open MCP and choose Review selected connections.';
            prepare.textContent = `Import new ${projects}`;
            refresh.hidden = imported;
          }
        }
        if (keepCurrent) {
          keepCurrent.hidden = currentKept || current?.keepCurrentAvailable !== true;
          keepCurrent.disabled = busy || current?.enabled !== true || keepCurrent.hidden;
        }
        if ((currentKept && !kept) || noReview) {
          title.textContent = 'Current setup kept';
          summary.textContent = currentKept ? current.message : 'There is nothing to review right now.';
          prepare.hidden = connections.hidden = retire.hidden = refresh.hidden = true;
          if (move) move.hidden = true;
          if (progress) progress.hidden = true;
          if (explanation) explanation.hidden = true;
          if (importExplanation) importExplanation.hidden = true;
          if (recovery) recovery.hidden = true;
          later.textContent = 'Continue in Hub';
        }
        if (declined) {
          const notice = progress || summary;
          notice.textContent = 'Nothing changed. You can come back to this later.';
          notice.hidden = false;
        }
      }
      function release() {
        dialog.removeEventListener('cancel', cancel);
        prepare.removeEventListener('click', prepareClick);
        connections.removeEventListener('click', connectionsClick);
        retire.removeEventListener('click', retireClick);
        refresh.removeEventListener('click', refreshClick);
        later.removeEventListener('click', laterClick);
        if (move) move.removeEventListener('click', moveClick);
        keepCurrent?.removeEventListener('click', keepCurrentClick);
        openMcp?.removeEventListener('click', openMcpClick);
        copyRecovery?.removeEventListener('click', copyRecoveryClick);
        if (typeof unlisten === 'function') unlisten();
        locked.forEach(node => { node.inert = false; });
        active = undefined;
      }
      function cancel(event) {
        event.preventDefault();
        if (streamlined && !busy) laterClick(event);
      }
      function finish() {
        ended = true; dialog.close(); release();
        if (previousFocus?.isConnected && !previousFocus.inert) previousFocus.focus({ preventScroll: true });
        resolve();
      }
      function openMcpClick(event) {
        event.preventDefault();
        if (ended || busy || !dialog.open || openMcp.hidden || openMcp.disabled || !current?.keptProjects?.reviewConnections) return;
        const menu = document.querySelector('#suite-menu [data-view="mcp"]');
        if (!menu || native.integratedFeatures !== true || window.CreatorHubNative !== native) {
          showError('The MCP page is unavailable.'); return;
        }
        finish();
        // Startup resumes after the dialog closes and restores its own page first.
        // Use the ordinary menu selection only once the shell releases its startup lock.
        const startup = document.querySelector('#retry-startup');
        if (!startup?.disabled) { menu.click(); return; }
        const ready = new MutationObserver(() => {
          if (startup.disabled) return;
          ready.disconnect();
          if (startup.hidden && !active) menu.click();
        });
        ready.observe(startup, { attributes: true, attributeFilter: ['disabled'] });
      }
      function laterClick(event) {
        event.preventDefault();
        if (ended || busy || later.disabled || !dialog.open) return;
        const finished = current && (!hasReview(current) || (currentKept && !current.keptProjects));
        if (!finished && !imported && current?.reviewKey && reopen && !reminderSaveFailed) {
          try {
            window.localStorage.setItem(REMINDER, JSON.stringify({ schemaVersion: 1, reviewKey: current.reviewKey }));
            if (!reminderMatches(current.reviewKey)) throw new Error('Reminder readback failed');
          } catch {
            reminderSaveFailed = true;
            showError('Your reminder choice could not be saved. Migration is still pending; the guide may appear again next time. Your settings were not changed.');
            render(); return;
          }
        }
        if (finished) hideReview(reopen);
        finish();
      }
      async function change(command, from, to) {
        if (ended || busy || inspectionFailed || !dialog.open || current?.stage !== from
          || current.enabled !== true || (!current.required && !current.settingsImportAvailable)) return;
        const settingsOnly = !current.required;
        const kept = current.keptProjects;
        if (window.CreatorHubNative !== native || native.convergencePersistence !== true) {
          showError('Native migration support changed. Existing apps are kept.'); return;
        }
        let declined = false;
        busy = true; error.hidden = true; error.textContent = ''; render();
        try {
          const next = report(await native.invoke(command));
          if (![from, to].includes(next.stage)) throw new Error('The native migration phase changed unexpectedly. Review again before continuing.');
          if ((kept || next.keptProjects) && (!kept || next.stage !== 'backed-up' || !next.enabled
            || next.keptProjects?.newCount !== kept.newCount || next.keptProjects.reviewConnections !== kept.reviewConnections)) {
            throw new Error('The imported projects did not match the review. Check again before continuing.');
          }
          if (settingsOnly && (next.required || (next.stage === 'backed-up' && next.settingsImportAvailable))) throw new Error('Settings import could not be verified. Check retained settings before continuing.');
          imported = settingsOnly && next.stage === 'backed-up';
          current = next;
        } catch (reason) {
          // Only the native pre-write decline is a choice, not a failed or uncertain import.
          declined = command === 'prepare_convergence'
            && (reason instanceof Error ? reason.message : reason) === 'Migration was cancelled. Existing apps and settings were kept.';
          if (!declined) showError(reason, kept ? 'Import was not confirmed. Check again or choose Not now.' : undefined);
        }
        finally { busy = false; render(declined); }
      }
      function prepareClick(event) {
        event.preventDefault();
        if (prepare.hidden || prepare.disabled) return;
        void change('prepare_convergence', 'review', 'backed-up');
      }
      function connectionsClick(event) {
        event.preventDefault();
        if (connections.hidden || connections.disabled) return;
        void change('migrate_convergence_connections', 'backed-up', 'connections-reviewed');
      }
      function retireClick(event) {
        event.preventDefault();
        if (!current?.retirementAvailable || retire.hidden || retire.disabled) return;
        void change('retire_convergence_apps', 'connections-reviewed', 'complete');
      }
      async function moveClick(event) {
        event.preventDefault();
        if (ended || busy || stopped || move.hidden || move.disabled || !dialog.open || current?.stage !== 'review'
          || current.enabled !== true || current.required !== true) return;
        if (window.CreatorHubNative !== native || native.convergencePersistence !== true) {
          showError('Native migration support changed. Existing data are kept.'); return;
        }
        let declined = false;
        busy = true; phase = 'review'; result = ''; error.hidden = true; render();
        try {
          const outcome = await native.invoke('move_to_hub');
          if (!outcome || !['complete', 'cancelled', 'stopped'].includes(outcome.outcome)
            || !['review', 'backup', 'connections', 'cleanup'].includes(outcome.phase)
            || typeof outcome.message !== 'string' || outcome.message.length > 8192) {
            throw new Error('The native migration outcome is unknown. Keep retained files; do not repeat the move.');
          }
          const next = report(outcome.report);
          if (!next.streamlined || (outcome.outcome === 'complete') !== (next.stage === 'complete')) {
            throw new Error('Native completion could not be verified. Keep retained files and review the outcome.');
          }
          if (outcome.outcome === 'cancelled') {
            // Only the native review's Not now precedes all migration writes.
            if (outcome.phase !== 'review' || phase !== 'review' || next.stage !== 'review'
              || !next.reviewKey || next.reviewKey !== current.reviewKey || !next.enabled || !next.required
              || !next.moveAvailable || next.backups.length || next.recoveryHelp || next.keepCurrentAvailable
              || next.retirementAvailable || window.CreatorHubNative !== native || native.convergencePersistence !== true) {
              throw new Error('Native cancellation could not be verified. Check the retained outcome.');
            }
            declined = true;
          }
          current = next; result = outcome.message;
          stopped = outcome.outcome === 'stopped';
          if (stopped) {
            let diagnostic = outcome.message;
            // Refresh recovery choices after the backend records the stopped phase.
            // This command only inspects; it cannot repeat the move or cleanup.
            try {
              if (window.CreatorHubNative !== native || native.convergencePersistence !== true) {
                throw new Error('Native migration support changed.');
              }
              const inspected = report(await native.invoke('inspect_convergence_outcome'));
              if (!inspected.streamlined || inspected.stage === 'complete') {
                throw new Error('Recovery inspection returned an unexpected state.');
              }
              current = inspected;
            } catch (reason) {
              diagnostic += ` Recovery options could not be refreshed: ${String(reason).slice(0, 1000)}`;
            }
            showError(diagnostic);
          }
        } catch (reason) {
          stopped = true;
          showError(`Outcome needs review; no automatic retry was started. ${String(reason).slice(0, 2000)}`);
        } finally { busy = false; render(); }
        if (declined) laterClick(event);
      }
      async function refreshClick(event) {
        event.preventDefault();
        if (ended || busy || refresh.hidden || refresh.disabled || !dialog.open) return;
        if (window.CreatorHubNative !== native || native.convergencePersistence !== true) {
          showError('Native migration support changed. Existing data are kept.'); return;
        }
        busy = true; error.hidden = true; error.textContent = ''; render();
        try {
          const next = report(await native.invoke(streamlined ? 'inspect_convergence_outcome' : 'refresh_convergence'));
          if (streamlined && !next.streamlined) throw new Error('Native migration support changed. Keep retained files.');
          current = next; currentKept = false; imported = false; inspectionFailed = false;
          stopped = false; result = streamlined ? current.message : ''; phase = '';
        }
        catch (reason) { inspectionFailed = true; showError(reason); }
        finally { busy = false; render(); }
      }
      async function keepCurrentClick(event) {
        event.preventDefault();
        if (ended || busy || currentKept || !dialog.open || keepCurrent?.disabled
          || current?.enabled !== true || current.keepCurrentAvailable !== true) return;
        if (window.CreatorHubNative !== native || native.convergencePersistence !== true) {
          showError('Native migration support changed. Existing data are kept.'); return;
        }
        let declined = false;
        busy = true; phase = 'review'; error.hidden = true; error.textContent = ''; render();
        try {
          const value = await native.invoke('keep_current_convergence');
          const next = report(value);
          if (value.recoveryHelp !== null || value.keepCurrentAvailable !== false
            || next.stage !== 'review' || next.streamlined !== streamlined) {
            throw new Error('The native keep-current outcome could not be verified. Check the retained state before continuing.');
          }
          current = next; currentKept = true;
        } catch (reason) {
          declined = (reason instanceof Error ? reason.message : reason) === 'Nothing was changed. Your current setup was kept.';
          if (!declined) showError(reason, 'Your current setup was not confirmed. Keep the saved files and recovery records. Check again, or choose Not now to return to Hub. No automatic retry was started.');
        } finally { busy = false; render(declined); }
      }
      async function copyRecoveryClick(event) {
        event.preventDefault();
        if (ended || busy || !dialog.open || copyRecovery.disabled || !current?.recoveryHelp) return;
        try {
          await navigator.clipboard.writeText(current.recoveryHelp);
          if (!ended && dialog.open) copyStatus.textContent = 'Copied. Review local paths before sharing.';
        } catch {
          if (!ended && dialog.open) {
            recoveryText.focus(); recoveryText.select();
            copyStatus.textContent = 'Clipboard unavailable. Recovery details are selected for copying.';
          }
        }
      }
      dialog.addEventListener('cancel', cancel);
      prepare.addEventListener('click', prepareClick);
      connections.addEventListener('click', connectionsClick);
      retire.addEventListener('click', retireClick);
      refresh.addEventListener('click', refreshClick);
      later.addEventListener('click', laterClick);
      if (move) move.addEventListener('click', moveClick);
      keepCurrent?.addEventListener('click', keepCurrentClick);
      openMcp?.addEventListener('click', openMcpClick);
      copyRecovery?.addEventListener('click', copyRecoveryClick);
      if (streamlined && typeof window.__TAURI__?.event?.listen === 'function') {
        try {
          unlisten = await window.__TAURI__.event.listen('convergence-progress', event => {
            if (!ended && busy && ['review', 'backup', 'connections', 'cleanup'].includes(event.payload)) {
              phase = event.payload; render();
            }
          });
        } catch { /* The awaited native result remains authoritative without progress events. */ }
      }
      locked.forEach(node => { node.inert = true; });
      render();
      if (initialError) showError(initialError);
      try { dialog.showModal(); if (streamlined) later.focus({ preventScroll: true }); }
      catch (reason) { release(); throw reason; }
    }
    void begin().catch(reason => { active = undefined; reject(reason); });
    return completion;
  }

  window.CreatorConvergence = Object.freeze({ run });
})();
