use crate::{
    catalog::{self, Release},
    manager::{self, Manager},
    platform,
    update_target::Target,
};
use base64::Engine;
use semver::Version;
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Mutex},
    time::Duration,
};
use tauri::{Emitter, Manager as _};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_updater::UpdaterExt;

const REPO: &str = "CREATOR-HUB";
const APP_ID: &str = "creator-hub";

#[derive(Default)]
pub struct SelfUpdate(
    Mutex<Option<Release>>,
    #[cfg(unix)] Mutex<Option<Result<crate::installation_identity::Identity, String>>>,
);

#[cfg(unix)]
pub fn initialize(handle: &tauri::AppHandle) {
    #[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
    {
        crate::portable_update::initialize(handle);
        if crate::portable_update::handles(handle) {
            return;
        }
    }
    let identity = raw_installed_location(handle).and_then(|target| {
        let exe = tauri::utils::platform::current_exe()
            .map_err(|_| "Cannot check the running Hub image.")?;
        crate::installation_identity::Identity::capture(&target, &exe)
    });
    if let Ok(mut state) = handle.state::<SelfUpdate>().1.lock() {
        *state = Some(identity);
    }
    #[cfg(all(target_os = "linux", feature = "integrated-features"))]
    {
        let pending = dirs::data_local_dir().map(|data| data.join("creator-hub-update-cache/deb/records/mcp-route-update.json"));
        if pending.is_some_and(|path| fs::symlink_metadata(path).is_ok()) {
            let operation = handle.state::<Manager>().begin();
            let handle = handle.clone();
            let _worker = tauri::async_runtime::spawn_blocking(move || {
                let result = crate::mcp_update_handoff::after_operation(operation, || resume_mcp_handoff(&handle), || {
                    let _ = handle.emit("mcp-route-update-complete", ());
                });
                if let Err(error) = result { eprintln!("{error}"); }
            });
        }
    }
}

#[cfg(all(target_os = "linux", feature = "integrated-features"))]
fn mcp_handoff_path() -> Result<PathBuf, String> {
    Ok(manager::linux_update_cache_path(manager::LinuxUpdateCache::DebRecords)?.join("mcp-route-update.json"))
}

#[cfg(all(target_os = "linux", feature = "integrated-features"))]
fn verify_mcp_update_release(bytes: &[u8], signature: &[u8]) -> Result<crate::mcp_update_handoff::VerifiedRelease, String> {
    let release = catalog::verify_signed_target(APP_ID, bytes, signature, true, Target::native()?)?;
    if release.package_type != "deb" || release.installer_protocol != 1 {
        return Err("Only the approved native DEB lifecycle may hand off MCP routing.".into());
    }
    Ok(crate::mcp_update_handoff::VerifiedRelease { version: release.version, executable_sha256: release.executable_sha256 })
}

#[cfg(all(target_os = "linux", feature = "integrated-features"))]
fn mcp_current(handle: &tauri::AppHandle) -> Result<crate::mcp_update_handoff::Current, String> {
    let installed = installed_location(handle)?;
    let executable_sha256 = manager::file_hash(&installed)?;
    installed_location(handle)?;
    Ok(crate::mcp_update_handoff::Current { version: env!("CARGO_PKG_VERSION").into(), executable_sha256, installed })
}

#[cfg(all(target_os = "linux", feature = "integrated-features"))]
fn mcp_route_root() -> Result<PathBuf, String> {
    Ok(dirs::data_local_dir().ok_or("MCP data directory unavailable.")?.join("creator-hub/mcp-route-v1")
        .join(format!("linux-{}", std::env::consts::ARCH)))
}

#[cfg(all(target_os = "linux", feature = "integrated-features"))]
fn prepare_mcp_handoff(handle: &tauri::AppHandle, release: &Release) -> Result<Option<crate::mcp_update_handoff::Prepared>, String> {
    if Target::native()?.package != "deb" || !crate::builtin::enabled() { return Ok(None); }
    let path = mcp_handoff_path()?;
    let directory = path.parent().ok_or("Update records unavailable.")?;
    let bytes = manager::bounded_read(&directory.join(format!("{}.json", release.version)), catalog::MAX_METADATA)?;
    let signature = manager::bounded_read(&directory.join(format!("{}.minisig", release.version)), 4096)?;
    if catalog::verify_signed_target(APP_ID, &bytes, &signature, true, Target::native()?)? != *release {
        return Err("The retained signed catalog differs from the exact approved update.".into());
    }
    let store = creator_hub_mcp_router::Store::installed()?;
    if store.snapshot()?.is_some() { store.router()?; }
    crate::mcp_update_handoff::Prepared::capture(&path, &store, &mcp_current(handle)?, (bytes, signature), verify_mcp_update_release)
        .map_err(|error| crate::mcp_update_handoff::review_message(&path, &error))
}

#[cfg(all(target_os = "linux", feature = "integrated-features"))]
fn resume_mcp_handoff(handle: &tauri::AppHandle) -> Result<(), String> {
    if Target::native()?.package != "deb" || !crate::builtin::enabled() { return Ok(()); }
    let candidate = dirs::data_local_dir().ok_or("Update data directory unavailable.")?
        .join("creator-hub-update-cache/deb/records/mcp-route-update.json");
    match fs::symlink_metadata(&candidate) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("Cannot inspect the retained MCP update handoff.".into()),
        Ok(_) => {}
    }
    let path = mcp_handoff_path()?;
    let result: Result<(), String> = (|| {
        let store = creator_hub_mcp_router::Store::installed()?;
        store.router()?;
        crate::mcp_update_handoff::resume(&path, &mcp_route_root()?, &store, &mcp_current(handle)?, verify_mcp_update_release,
            crate::builtin::update_route_identity, |expected| {
                let review = crate::builtin::prepare_update_route(handle, expected)?;
                Ok(|authority| {
                    installed_location(handle)?;
                    review.activate_update(authority).map(|_| ())
                })
            }).map(|_| ())
    })();
    result.map_err(|error| crate::mcp_update_handoff::review_message(&path, &error))
}

#[cfg(all(target_os = "linux", feature = "integrated-features"))]
fn mcp_route_update_status(handle: &tauri::AppHandle) -> Option<crate::mcp_update_handoff::Readback> {
    let readback: Result<Option<crate::mcp_update_handoff::Readback>, String> = (|| {
        if Target::native()?.package != "deb" || !crate::builtin::enabled() { return Ok(None); }
        let candidate = dirs::data_local_dir().ok_or("Update data directory unavailable.")?
            .join("creator-hub-update-cache/deb/records/mcp-route-update.json");
        let has_handoff = match fs::symlink_metadata(&candidate) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(_) => return Err("Cannot inspect the retained MCP outcome.".to_owned()),
            Ok(_) => true,
        };
        let store = creator_hub_mcp_router::Store::installed()?;
        if !has_handoff && store.snapshot()?.is_none() { return Ok(None); }
        store.router()?;
        let current = mcp_current(handle)?;
        let target = crate::builtin::inspect_update_route(handle)?;
        if has_handoff {
            Ok(Some(crate::mcp_update_handoff::readback(&mcp_handoff_path()?, &mcp_route_root()?,
                &store, &current, verify_mcp_update_release, &target)))
        } else {
            Ok(crate::mcp_update_handoff::legacy_readback(&store, &current, &target))
        }
    })();
    match readback { Ok(value) => value, Err(error) => Some(crate::mcp_update_handoff::Readback::unavailable(&error)) }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub(super) current_version: &'static str,
    pub(super) available_version: Option<String>,
    pub(super) downloaded: bool,
    pub(super) install_blocked: Option<String>,
    pub(super) warning: Option<String>,
    #[cfg(all(target_os = "linux", feature = "integrated-features"))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) mcp_route_update: Option<crate::mcp_update_handoff::Readback>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) preview_supported: Option<bool>,
}

#[derive(Clone, Serialize)]
pub(super) struct Progress {
    pub(super) message: String,
    pub(super) received: u64,
    pub(super) total: u64,
    pub(super) cancellable: bool,
}

fn current() -> Version {
    Version::parse(env!("CARGO_PKG_VERSION")).unwrap()
}

fn view_notice(views: &[crate::hosted_restore::View], restore_views: bool) -> String {
    if views.is_empty() {
        return String::new();
    }
    let reopening = if restore_views {
        "They will reopen after Hub restarts. The apps may ask for permission when reopening."
    } else {
        "Automatic reopening is turned off. You can open them again from Hub."
    };
    format!("\n\nHub will close these idle views: {}. Unsaved form entries will be discarded. {reopening} Standalone apps and MCP connections will stay open.", views.iter().map(|v| v.app.name()).collect::<Vec<_>>().join(", "))
}

fn cache_path(release: &Release) -> Result<PathBuf, String> {
    #[cfg(target_os = "linux")]
    let directory = manager::linux_update_cache_path(manager::LinuxUpdateCache::Deb)?;
    #[cfg(not(target_os = "linux"))]
    let directory = manager::child_dir("downloads")?;
    Ok(directory.join(format!(
        "hub-{}{}",
        release.sha256,
        Target::native()?.extension
    )))
}

fn cached(release: &Release) -> bool {
    cache_path(release).is_ok_and(|path| {
        fs::metadata(&path).is_ok_and(|m| m.len() == release.byte_length)
            && manager::file_hash(&path).is_ok_and(|h| h == release.sha256)
    })
}

fn validate(release: &Release, preview: bool) -> Result<(), String> {
    validate_for(release, preview, Target::native()?)
}

fn validate_for(release: &Release, preview: bool, target: Target) -> Result<(), String> {
    let version = release.validate_target(APP_ID, preview, target)?;
    if version <= current() {
        return Err("Hub is already using this version or a newer one.".into());
    }
    if release.required_hub_version().is_some() {
        return Err("This Hub update needs an intermediate Hub version first.".into());
    }
    if release.installer_protocol != 1 {
        return Err("This Hub update has not passed the safe restart checks yet.".into());
    }
    Ok(())
}

pub(crate) fn installed_location(_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    let path = raw_installed_location(_handle)?;
    #[cfg(unix)]
    {
        let state = _handle.state::<SelfUpdate>();
        let identity = state
            .1
            .lock()
            .map_err(|_| "The original Hub installation identity is unavailable.")?;
        match identity.as_ref().ok_or(
            "Hub startup identity is unavailable. Restart the installed app before updating.",
        )? {
            Ok(identity) => identity.verify(&path)?,
            Err(error) => return Err(error.clone()),
        }
    }
    Ok(path)
}

fn raw_installed_location(_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    Target::native()?;
    #[cfg(windows)]
    {
        let exe = std::env::current_exe().map_err(|_| "Cannot check this Hub copy.")?;
        let expected = dirs::data_local_dir()
            .ok_or("Local app data is unavailable.")?
            .join("Creator Hub")
            .join("creator-hub.exe");
        platform::reject_links(&exe)?;
        if !platform::same_path(&exe, &expected) {
            return Err(
            "This copy is outside Hub's expected installation folder. Close it and open the installed Hub from Start, or run the official Hub installer over your current installation before using in-app updates."
                .into(),
        );
        }
        #[cfg(windows)]
        {
            use winreg::{enums::HKEY_CURRENT_USER, RegKey};
            let key = RegKey::predef(HKEY_CURRENT_USER)
                .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Creator Hub")
                .map_err(|_| {
                    "Hub could not read Windows' installation record. Close Hub and reopen it from Start. If this continues, run the official Hub installer over your current installation to repair it; keep app data."
                })?;
            let location: String = key
                .get_value("InstallLocation")
                .map_err(|_| "Hub's installation folder could not be checked.")?;
            let version: String = key
                .get_value("DisplayVersion")
                .map_err(|_| "Hub's installed version could not be checked.")?;
            crate::windows_update_identity::verify_registration(
                &exe, &location, &version, env!("CARGO_PKG_VERSION"),
            )?;
        }
        platform::verify_nsis_update_target("Creator Hub", &exe)?;
        Ok(exe)
    }
    #[cfg(target_os = "macos")]
    {
        let exe =
            tauri::utils::platform::current_exe().map_err(|_| "Cannot check this Hub app.")?;
        platform::reject_links(&exe)?;
        crate::update_target::mac_application(
            &exe,
            &dirs::home_dir().ok_or("Cannot check Applications.")?,
        )?;
        Ok(exe)
    }
    #[cfg(target_os = "linux")]
    {
        let exe =
            tauri::utils::platform::current_exe().map_err(|_| "Cannot check this Hub package.")?;
        let target = Target::native()?;
        crate::linux_update::preflight(target.package)?;
        let location = if target.package == "appimage" {
            let env = _handle.env();
            let appdir = PathBuf::from(
                env.appdir
                    .as_ref()
                    .ok_or("Cannot identify the AppImage mount.")?,
            );
            let image = PathBuf::from(
                env.appimage
                    .as_ref()
                    .ok_or("Cannot identify the original AppImage file.")?,
            );
            crate::update_target::appimage_location(&exe, &appdir, &image)?
        } else {
            if exe != std::path::Path::new("/usr/bin/creator-hub") {
                return Err("Open the installed Hub package before updating.".into());
            }
            exe
        };
        platform::reject_links(&location)?;
        if !fs::metadata(&location).is_ok_and(|m| m.is_file()) {
            return Err("The installed Hub package is unavailable.".into());
        }
        let restart = tauri::process::current_binary(&_handle.env())
            .map_err(|_| "Cannot verify Hub's restart target.")?;
        platform::reject_links(&restart)?;
        crate::update_target::verify_restart_target(&location, &restart)?;
        Ok(location)
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    Err("This platform does not have an accepted Hub updater.".into())
}

fn selected(handle: &tauri::AppHandle, expected: &str) -> Result<Release, String> {
    let state = handle.state::<SelfUpdate>();
    let release = state
        .0
        .lock()
        .map_err(|_| "Hub update state is unavailable.")?
        .clone()
        .ok_or("Check for a Hub update first.")?;
    if release.version != expected {
        return Err("The Hub update changed. Check again before installing.".into());
    }
    validate(&release, true)?;
    Ok(release)
}

// Only the read-only request may run alongside integrated Windows workflows.
// If another operation or shutdown won the race, discard its result before
// the caller can touch the cache or change the selected release.
fn begin_check<T>(
    manager: &Manager,
    online: bool,
    discover: impl FnOnce() -> T,
) -> Result<(manager::Operation, Option<T>), String> {
    let remote = (cfg!(all(windows, feature = "integrated-features")) && online).then(discover);
    Ok((manager.begin()?, remote))
}

fn select_offer(releases: Vec<Release>, preview: bool, target: Target) -> Option<Release> {
    // These are already signature-checked, newer records. Prefer a usable Windows
    // step, but keep the newest blocker visible when no step is eligible.
    releases.into_iter().max_by_key(|r| {
        (
            target.platform == "windows" && validate_for(r, preview, target).is_ok(),
            Version::parse(&r.version).unwrap(),
        )
    })
}

fn checked_offer(
    releases: Vec<Release>,
    preview: bool,
    target: Target,
    discovery: Option<&Result<Option<catalog::SignedRelease>, String>>,
) -> Option<Release> {
    // On Windows a successful online check is authoritative, even if the
    // release was withdrawn or a newer signed record exists in the cache.
    if target.platform == "windows" {
        match discovery {
            Some(Ok(None)) => return None,
            Some(Ok(Some((confirmed, ..)))) => return releases.into_iter().find(|r| r == confirmed),
            _ => {}
        }
    }
    select_offer(releases, preview, target)
}

// Only called for a discovery already verified for this app, target and version.
// An interrupted write or a broken signature may be repaired, but never silently
// replace a different signed record, even from an unsupported release channel.
fn remember_discovery(path: &Path, bytes: &[u8], signature: &[u8]) -> Result<Option<String>, String> {
    let signature_path = path.with_extension("minisig");
    let exists = |p: &Path| p.try_exists().map_err(|_| "Cannot inspect Hub update record.");
    platform::reject_links(path)?;
    platform::reject_links(&signature_path)?;
    let old = exists(path)?.then(|| manager::bounded_read(path, catalog::MAX_METADATA)).transpose()?;
    if let Some(data) = &old {
        if exists(&signature_path)? {
            let sig = manager::bounded_read(&signature_path, 4096)?;
            if catalog::verify_descriptor_signature(data, &sig).is_ok() {
                return Ok((data != bytes).then(|| "Two signed update records disagree. This update is paused. Check again later.".into()));
            }
        }
    }
    catalog::verify_descriptor_signature(bytes, signature)?;
    manager::atomic_write(&signature_path, signature)?;
    if old.as_deref() != Some(bytes) {
        manager::atomic_write(path, bytes)?;
    }
    Ok(None)
}

fn newer_records(dir: &Path, baseline: &Version, preview: bool) -> Result<Vec<PathBuf>, String> {
    let mut records = Vec::new();
    for (index, entry) in fs::read_dir(dir)
        .map_err(|_| "Cannot inspect Hub update downloads.")?
        .enumerate()
    {
        if index >= 4096 {
            return Err("Too many files in the Hub update folder. Update checking was paused.".into());
        }
        let path = entry.map_err(|_| "Cannot inspect Hub update record.")?.path();
        let Some(version) = path.file_name().and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix(".json")).and_then(|v| Version::parse(v).ok())
        else { continue };
        if version <= *baseline || (!preview && !version.pre.is_empty()) {
            continue;
        }
        if records.len() >= 128 {
            return Err("Too many Hub update records. Update checking was paused.".into());
        }
        records.push(path);
    }
    Ok(records)
}

fn check(handle: &tauri::AppHandle, online: bool, preview: bool) -> Result<State, String> {
    #[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
    if crate::portable_update::handles(handle) {
        return crate::portable_update::check(handle, online);
    }
    let target = Target::native()?;
    let discover = || {
        catalog::client().and_then(|client| {
            catalog::discover_target(&client, REPO, APP_ID, preview, &current(), target)
        })
    };
    let (_operation, remote) = begin_check(&handle.state::<Manager>(), online, &discover)?;
    let discovery = online.then(|| remote.unwrap_or_else(discover));
    #[cfg(target_os = "linux")]
    let dir = manager::prepare_linux_update_cache(manager::LinuxUpdateCache::DebRecords)?;
    #[cfg(not(target_os = "linux"))]
    let dir = {
        let dir = manager::child_dir("hub-updates")?;
        let dir = if target.platform == "windows" {
            dir
        } else {
            dir.join(target.updater_key())
        };
        platform::reject_links(&dir)?;
        fs::create_dir_all(&dir).map_err(|_| "Cannot prepare Hub update records.")?;
        dir
    };
    let mut warning = None;
    if let Some(result) = &discovery {
        match result {
            Ok(Some((release, bytes, signature))) => {
                let path = dir.join(format!("{}.json", release.version));
                warning = remember_discovery(&path, bytes, signature)?;
            }
            Ok(None) => {}
            Err(error) => warning = Some(error.clone()),
        }
    }
    #[cfg(all(windows, feature = "integrated-features"))]
    if crate::builtin::shared_mcp_needs_review() {
        let notice = "Hub could not confirm the MCP connection update. Open Menu > MCP and check the connection. Your projects and AI settings were not changed.";
        warning = Some(match warning {
            Some(other) => format!("{other} {notice}"),
            None => notice.to_owned(),
        });
    }
    let mut releases = Vec::new();
    for path in newer_records(&dir, &current(), preview)? {
        if let (Ok(data), Ok(signature)) = (
            manager::bounded_read(&path, catalog::MAX_METADATA),
            manager::bounded_read(&path.with_extension("minisig"), 4096),
        ) {
            if let Ok(release) =
                catalog::verify_signed_target(APP_ID, &data, &signature, preview, target)
            {
                if path.file_stem().and_then(|s| s.to_str()) == Some(release.version.as_str()) {
                    releases.push(release);
                }
            }
        }
    }
    let release = checked_offer(releases, preview, target, discovery.as_ref());
    let state = State {
        current_version: env!("CARGO_PKG_VERSION"),
        available_version: release.as_ref().map(|r| r.version.clone()),
        downloaded: release.as_ref().is_some_and(cached),
        install_blocked: release.as_ref().and_then(|r| {
            validate(r, preview)
                .err()
                .or_else(|| installed_location(handle).err())
        }),
        warning,
        #[cfg(all(target_os = "linux", feature = "integrated-features"))]
        mcp_route_update: mcp_route_update_status(handle),
        preview_supported: None,
    };
    *handle
        .state::<SelfUpdate>()
        .0
        .lock()
        .map_err(|_| "Hub update state is unavailable.")? = release;
    Ok(state)
}

fn download(handle: &tauri::AppHandle, release: &Release) -> Result<PathBuf, String> {
    let path = cache_path(release)?;
    if cached(release) {
        return Ok(path);
    }
    #[cfg(target_os = "linux")]
    {
        let directory = manager::prepare_linux_update_cache(manager::LinuxUpdateCache::Deb)?;
        if path.parent() != Some(directory.as_path()) {
            return Err("Hub download cache location changed.".into());
        }
    }
    platform::reject_links(&path)?;
    if fs2::available_space(path.parent().unwrap()).map_err(|_| "Cannot check free disk space.")?
        < release.byte_length.saturating_mul(4) + 128 * 1024 * 1024
    {
        return Err("There is not enough space to download the Hub update.".into());
    }
    let partial = path.with_extension("part");
    platform::reject_links(&partial)?;
    let file = fs::File::create(&partial).map_err(|_| "Cannot save the Hub download.")?;
    let result = manager::download_stream_url(
        &catalog::release_url(REPO, &release.version, &release.asset_name),
        release,
        file,
        handle.state::<Manager>().cancellation(),
        |received| {
            let _ = handle.emit(
                "app-progress",
                Progress {
                    message: format!("Downloading Creator Hub {}", release.version),
                    received,
                    total: release.byte_length,
                    cancellable: true,
                },
            );
        },
    );
    if let Err(error) = result {
        let _ = fs::remove_file(&partial);
        return Err(error);
    }
    fs::rename(&partial, &path).map_err(|_| "Cannot finish the Hub download.")?;
    Ok(path)
}

#[tauri::command]
pub async fn hub_update_recovery_status(
    handle: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    #[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            serde_json::to_value(crate::portable_update::recovery_status(&handle)?)
                .map_err(|_| "Cannot read retained update state.".into())
        })
        .await
        .map_err(|_| "Retained update status worker stopped.")?
    }
    #[cfg(not(all(target_os = "linux", feature = "experimental-linux-portable-update")))]
    {
        let _ = handle;
        Err("Portable update recovery is not enabled in this build.".into())
    }
}

#[tauri::command]
pub async fn review_retained_hub_update(
    handle: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    #[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            serde_json::to_value(crate::portable_update::review_retained(&handle)?)
                .map_err(|_| "Cannot report retained update review.".into())
        })
        .await
        .map_err(|_| {
            "Retained update review worker stopped. Recheck its state before closing Hub."
        })?
    }
    #[cfg(not(all(target_os = "linux", feature = "experimental-linux-portable-update")))]
    {
        let _ = handle;
        Err("Portable update recovery is not enabled in this build.".into())
    }
}

#[tauri::command]
pub async fn hub_update_status(
    handle: tauri::AppHandle,
    online: bool,
    preview: bool,
) -> Result<State, String> {
    tauri::async_runtime::spawn_blocking(move || check(&handle, online, preview))
        .await
        .map_err(|_| "Hub update check failed.")?
}

#[tauri::command]
pub async fn download_hub_update(
    handle: tauri::AppHandle,
    version: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
        if crate::portable_update::handles(&handle) {
            return crate::portable_update::download(&handle, &version);
        }
        let _operation = handle.state::<Manager>().begin()?;
        let release = selected(&handle, &version)?;
        download(&handle, &release)?;
        Ok("Hub update downloaded. Click Update Hub when you are ready.".into())
    })
    .await
    .map_err(|_| "Hub download failed.")?
}

#[tauri::command]
pub async fn install_hub_update(
    handle: tauri::AppHandle,
    version: String,
    restore_views: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
        if crate::portable_update::handles(&handle) {
            return crate::portable_update::install(&handle, &version, restore_views);
        }
        let _operation = handle.state::<Manager>().begin()?;
        let release = selected(&handle, &version)?;
        let installed = installed_location(&handle)?;
        let mut views = handle.state::<crate::hosted::Hosting>().update_views()?;
        views.extend(crate::features::update_views(&handle)?);
        let view_notice = view_notice(&views, restore_views);
        let approved = handle.dialog().message(format!("Update Creator Hub to {}?\n\nHub will close and reopen. Your projects, apps and settings will stay in place.{}", release.version, view_notice))
            .title("Update Creator Hub").buttons(MessageDialogButtons::OkCancelCustom("Update Hub".into(), "Not now".into())).blocking_show();
        if !approved { return Ok("Hub update cancelled. Nothing was installed.".into()); }
        let installer = download(&handle, &release)?;
        if handle.state::<Manager>().cancellation().load(Ordering::SeqCst) { return Err("Hub update cancelled.".into()); }
        let bytes = manager::bounded_read(&installer, catalog::MAX_ARTIFACT)?;
        use sha2::{Digest, Sha256};
        if bytes.len() as u64 != release.byte_length || format!("{:x}", Sha256::digest(&bytes)) != release.sha256 {
            return Err("The Hub download changed. Download it again.".into());
        }
        // The version, installer URL and bytes are bound to our signed catalog.
        // Tauri owns package installation; Unix requires an explicit restart.
        let endpoint = catalog::release_url(REPO, &release.version, "latest.json");
        let updater = handle.updater_builder()
            // The default callback destroys the UI before ShellExecute succeeds.
            // Hosted sessions are drained below; let the plugin exit only after
            // a successful launch so a refused launch can still show an error.
            .on_before_exit(|| {})
            .endpoints(vec![endpoint.parse().map_err(|_| "Invalid Hub update endpoint.")?])
            .map_err(|_| "Cannot prepare the Hub update.")?
            .timeout(Duration::from_secs(30))
            .pubkey(base64::engine::general_purpose::STANDARD.encode(include_bytes!("catalog-key.pub")))
            .target(Target::native()?.updater_key())
            .executable_path(&installed);
        #[cfg(windows)]
        let updater = updater.installer_arg("/NS")
            .installer_arg(format!("/D={}", installed.parent().ok_or("Invalid Hub folder.")?.display()));
        let updater = updater.build().map_err(|_| "Cannot prepare the Hub installer.")?;
        let update = tauri::async_runtime::block_on(updater.check())
            .map_err(|_| "The Hub restart information could not be downloaded. Try again.")?
            .ok_or("Hub is already up to date.")?;
        if update.version != release.version || update.download_url.as_str() != catalog::release_url(REPO, &release.version, &release.asset_name) {
            return Err("The Hub restart information does not match the verified update.".into());
        }
        // install() accepts already-downloaded bytes; verify its detached signature
        // too, since the plugin only verifies that signature during download().
        let signature = base64::engine::general_purpose::STANDARD.decode(&update.signature)
            .map_err(|_| "Invalid Hub installer signature.")?;
        let signature = std::str::from_utf8(&signature).map_err(|_| "Invalid Hub installer signature.")?;
        let key = minisign_verify::PublicKey::decode(include_str!("catalog-key.pub")).map_err(|_| "Invalid Hub update key.")?;
        let signature = minisign_verify::Signature::decode(signature).map_err(|_| "Invalid Hub installer signature.")?;
        key.verify(&bytes, &signature, false).map_err(|_| "Hub installer signature verification failed.")?;
        let rechecked = installed_location(&handle)?;
        if rechecked != installed { return Err("The running Hub installation changed. Restart Hub before updating.".into()); }
        if handle.state::<Manager>().cancellation().load(Ordering::SeqCst) { return Err("Hub update cancelled.".into()); }
        #[cfg(all(target_os = "linux", feature = "integrated-features"))]
        let mcp_handoff = prepare_mcp_handoff(&handle, &release)
            .map_err(|error| crate::mcp_update_handoff::manual_install_message(&installer, &release.version, &error))?;
        if !views.is_empty() {
            if restore_views {
                handle.state::<crate::hosted_restore::Restore>().remember(views, &release.version)?;
            }
            let message = if restore_views { "Closing app views for the update. They will reopen when Hub restarts..." } else { "Closing app views for the update..." };
            let _ = handle.emit("app-progress", Progress { message: message.into(), received: 0, total: 0, cancellable: false });
            handle.state::<crate::hosted::Hosting>().suspend_for_update(Duration::from_secs(30), |sessions| {
                let _ = handle.emit("hosted-apps-suspended", sessions);
            })?;
        }
        let _ = handle.emit("app-progress", Progress { message: "Restarting Hub to install the update...".into(), received: 0, total: 0, cancellable: false });
        installed_location(&handle)?;
        #[cfg(target_os = "macos")]
        crate::mac_update::install(&bytes, &installed, &release.executable_sha256, || installed_location(&handle).map(|_| ()))?;
        #[cfg(target_os = "linux")]
        {
            let installed_outcome = crate::linux_update::install(&bytes, release.byte_length, &release.sha256, Target::native()?.package)?;
            #[cfg(all(target_os = "linux", feature = "integrated-features"))]
            {
                let completion = crate::mcp_update_handoff::complete_deb_install(&installed_outcome, || {
                    let restart = tauri::process::current_binary(&handle.env()).map_err(|_| "Cannot locate the replacement restart target.")?;
                    crate::mcp_update_handoff::VerifiedRestartImage::native_deb(&installed, &restart, &release.executable_sha256)
                }, || {
                    if let Some(handoff) = mcp_handoff {
                        handoff.publish(&installed_outcome, &creator_hub_mcp_router::Store::installed()?)?;
                        Ok(crate::mcp_update_handoff::Publication::Published)
                    } else {
                        Ok(crate::mcp_update_handoff::Publication::NotRequired)
                    }
                });
                completion.finish(&release.version, |notice| {
                    let _ = handle.emit("app-progress", Progress { message: notice.into(), received: 0, total: 0, cancellable: false });
                }, || handle.request_restart())
            }
            #[cfg(not(feature = "integrated-features"))]
            if installed_outcome == crate::linux_update::Outcome::Cancelled {
                return Ok("Hub update cancelled at system authorization. Nothing was installed. Your settings and retained MCP connections were kept; closed app views can be reopened from Hub.".into());
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        update.install(bytes).map_err(|_| "Hub could not complete its update. Retry from the installed app; your settings and runtime generations were retained.")?;
        #[cfg(all(unix, not(all(target_os = "linux", feature = "integrated-features"))))]
        handle.request_restart();
        #[cfg(not(all(target_os = "linux", feature = "integrated-features")))]
        Ok("Hub update started.".into())
    }).await.map_err(|_| "Hub update could not start.")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn historical_signature_pairs_do_not_exhaust_the_candidate_budget() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let baseline = Version::new(0, 2, 0);
        for i in 0..80 {
            for ext in ["json", "minisig"] {
                fs::write(dir.join(format!("0.1.{i}.{ext}")), b"old").unwrap();
            }
        }
        for name in ["hosted-restore.json", "0.2.0.json", "0.3.0-beta.1.json", "0.2.1.json"] {
            fs::write(dir.join(name), b"keep").unwrap();
        }
        assert_eq!(newer_records(dir, &baseline, false).unwrap(), [dir.join("0.2.1.json")]);
        assert_eq!(newer_records(dir, &baseline, true).unwrap().len(), 2);
        assert_eq!(fs::read_dir(dir).unwrap().count(), 164);
        for i in 2..=128 {
            fs::write(dir.join(format!("0.2.{i}.json")), b"pending").unwrap();
        }
        assert_eq!(newer_records(dir, &baseline, false).unwrap().len(), 128);
        assert!(newer_records(dir, &baseline, true).is_err());
    }

    #[test]
    fn cache_recovers_incomplete_records_without_replacing_different_signed_bytes() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("0.2.2.json");
        let sig_path = path.with_extension("minisig");
        let data = include_bytes!("../../tests/fixtures/setup-0.2.2/creator-hub-windows-x86_64.json");
        let sig = include_bytes!("../../tests/fixtures/setup-0.2.2/creator-hub-windows-x86_64.json.minisig");
        let other = include_bytes!("../../tests/fixtures/staged-setup/creator-hub-windows-x86_64.json");
        let other_sig = include_bytes!("../../tests/fixtures/staged-setup/creator-hub-windows-x86_64.json.minisig");
        fs::write(&path, data).unwrap();
        assert!(remember_discovery(&path, data, b"invalid").is_err());
        assert!(!sig_path.exists());
        assert_eq!(remember_discovery(&path, data, sig).unwrap(), None);
        assert_eq!(fs::read(&sig_path).unwrap(), sig);
        fs::write(&sig_path, b"damaged").unwrap();
        assert_eq!(remember_discovery(&path, data, sig).unwrap(), None);
        assert_eq!(fs::read(&sig_path).unwrap(), sig);
        fs::write(&path, b"incomplete").unwrap();
        assert_eq!(remember_discovery(&path, data, sig).unwrap(), None);
        assert_eq!(fs::read(&path).unwrap(), data);
        assert_eq!(remember_discovery(&path, data, sig).unwrap(), None);
        catalog::verify_descriptor_signature(other, other_sig).unwrap();
        assert!(remember_discovery(&path, other, other_sig).unwrap().unwrap().contains("paused"));
        assert_eq!(fs::read(&path).unwrap(), data);
        assert_eq!(fs::read(&sig_path).unwrap(), sig);
    }

    #[cfg(all(windows, feature = "integrated-features"))]
    #[test]
    fn late_online_discovery_cannot_take_over_a_workflow_or_shutdown() {
        let manager = Manager::default();
        let mut project = None;
        let check = begin_check(&manager, true, || {
            assert!(!manager.busy());
            project = Some(manager.fixture_operation(tempfile::tempfile().unwrap()));
            "new update"
        });
        assert_eq!(check.err().unwrap(), "Another Hub operation is already running.");
        assert!(manager.busy());
        assert!(!manager.allow_close());
        assert!(begin_check(&manager, false, || panic!("offline discovery")).is_err());
        drop(project);
        assert!(!manager.busy());
        let closing = begin_check(&manager, true, || {
            assert!(manager.allow_close());
            "new update"
        });
        assert!(closing.err().unwrap().contains("closing"));
    }

    #[test]
    fn cache_routing_is_linux_only_and_non_linux_paths_keep_the_legacy_layout() {
        let text = include_str!("self_update.rs").replace("\r\n", "\n");
        let source = text.split("\n#[cfg(test)]").next().unwrap();
        let download = source
            .split("fn cache_path(")
            .nth(1)
            .unwrap()
            .split("fn cached(")
            .next()
            .unwrap();
        assert!(download.contains("#[cfg(target_os = \"linux\")]\n    let directory = manager::linux_update_cache_path(manager::LinuxUpdateCache::Deb)?;"));
        assert!(download.contains("#[cfg(not(target_os = \"linux\"))]\n    let directory = manager::child_dir(\"downloads\")?;"));
        assert!(download.contains("\"hub-{}{}\""));
        let check = source.split("fn check(").nth(1).unwrap();
        assert!(check.contains("#[cfg(target_os = \"linux\")]\n    let dir = manager::prepare_linux_update_cache(manager::LinuxUpdateCache::DebRecords)?;"));
        let legacy = check
            .split("#[cfg(not(target_os = \"linux\"))]")
            .nth(1)
            .unwrap()
            .split("let mut warning")
            .next()
            .unwrap();
        assert!(legacy.contains("manager::child_dir(\"hub-updates\")?"));
        assert!(legacy.contains("if target.platform == \"windows\""));
        assert!(legacy.contains("dir.join(target.updater_key())"));
        assert!(!legacy.contains("linux_update_cache"));
    }

    #[test]
    fn stable_only_capability_is_explicit_without_changing_native_update_payloads() {
        let mut state = State {
            current_version: "0.1.16",
            available_version: None,
            downloaded: false,
            install_blocked: None,
            warning: None,
            #[cfg(all(target_os = "linux", feature = "integrated-features"))]
            mcp_route_update: None,
            preview_supported: None,
        };
        let original = serde_json::to_value(&state).unwrap();
        assert_eq!(original.as_object().unwrap().len(), 5);
        assert!(original.get("previewSupported").is_none());
        state.preview_supported = Some(false);
        let portable = serde_json::to_value(&state).unwrap();
        assert_eq!(portable["previewSupported"], false);
        assert_eq!(portable.as_object().unwrap().len(), 6);
        for (name, value) in original.as_object().unwrap() {
            assert_eq!(&portable[name], value);
        }
    }

    #[test]
    fn update_confirmation_respects_reopen_preference_and_names_each_view() {
        let views = catalog::AppId::ALL.map(|app| crate::hosted_restore::View {
            app,
            path: std::env::temp_dir().join(app.exe()),
            bundled: true,
            direct: false,
        });
        for restore in [false, true] {
            assert!(view_notice(&[], restore).is_empty());
            let notice = view_notice(&views, restore);
            for app in catalog::AppId::ALL {
                assert!(notice.contains(app.name()));
            }
            assert!(notice.contains("Unsaved form entries will be discarded"));
            assert!(notice.contains("Standalone apps and MCP connections will stay open"));
            if restore {
                assert!(notice.contains("They will reopen after Hub restarts"));
            } else {
                assert!(notice.contains("Automatic reopening is turned off"));
                assert!(!notice.contains("They will reopen"));
                assert!(!notice.contains("will close and reopen"));
            }
        }
    }

    #[test]
    fn packaged_updater_configuration_initializes_with_the_catalog_key() {
        let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        let value = context
            .config()
            .plugins
            .0
            .get("updater")
            .cloned()
            .unwrap_or_default();
        let config: tauri_plugin_updater::Config = serde_json::from_value(value).unwrap();
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(config.pubkey)
            .unwrap();
        let configured =
            minisign_verify::PublicKey::decode(std::str::from_utf8(&decoded).unwrap()).unwrap();
        let embedded = include_str!("catalog-key.pub");
        for text in [
            embedded.to_owned(),
            embedded.replace("\r\n", "\n").replace('\n', "\r\n"),
        ] {
            assert_eq!(
                configured,
                minisign_verify::PublicKey::decode(&text).unwrap()
            );
        }
        assert!(!config.dangerous_insecure_transport_protocol);
        assert!(!config.dangerous_accept_invalid_certs);
        assert!(!config.dangerous_accept_invalid_hostnames);
        assert!(config.endpoints.is_empty());
    }
    #[test]
    fn windows_prefers_the_newest_eligible_update_but_retains_a_blocker_if_none_qualify() {
        let target = Target::select("windows", "x86_64", None).unwrap();
        let offer = |version: &str| {
            let mut release = catalog::bootstrap(catalog::AppId::Setup);
            release.app_id = APP_ID.into();
            release.version = version.into();
            release.installer_protocol = 1;
            release
        };
        let earlier = offer("90.0.2");
        let eligible = offer("90.0.10");
        let mut just_eligible = eligible.clone();
        just_eligible.min_hub_version = current().to_string();
        assert!(validate_for(&just_eligible, false, target).is_ok());
        let mut intermediate = offer("90.1.0");
        intermediate.min_hub_version = eligible.version.clone();
        let mut unguarded = offer("91.0.0");
        unguarded.installer_protocol = 0;
        for r in [&earlier, &eligible, &intermediate, &unguarded] {
            r.validate_target(APP_ID, false, target).unwrap();
        }
        assert!(validate_for(&intermediate, false, target).is_err());
        assert!(validate_for(&unguarded, false, target).is_err());
        let mut offers = vec![
            unguarded.clone(),
            intermediate.clone(),
            eligible.clone(),
            earlier,
        ];
        for _ in 0..2 {
            assert_eq!(
                select_offer(offers.clone(), false, target),
                Some(eligible.clone())
            );
            offers.reverse();
        }
        assert_eq!(
            select_offer(vec![unguarded.clone(), intermediate], false, target),
            Some(unguarded)
        );
        assert_eq!(select_offer(Vec::new(), false, target), None);
    }

    #[test]
    fn a_successful_online_check_supersedes_stale_cache_even_for_manual_install() {
        let target = Target::select("windows", "x86_64", None).unwrap();
        let mut offer = catalog::bootstrap(catalog::AppId::Setup);
        offer.app_id = APP_ID.into();
        offer.version = "90.0.1".into();
        offer.installer_protocol = 1;
        let confirmed = Ok(Some((offer.clone(), vec![], vec![])));
        let offline = Err("offline".into());
        let check = |items, result| checked_offer(items, false, target, result);
        assert_eq!(check(vec![offer.clone()], Some(&Ok(None))), None);
        assert_eq!(check(vec![offer.clone()], None), Some(offer.clone()));
        assert_eq!(check(vec![offer.clone()], Some(&offline)), Some(offer.clone()));
        let mut different = offer.clone();
        different.sha256 = "a".repeat(64);
        assert_eq!(check(vec![different.clone()], Some(&confirmed)), None);
        different.version = "90.0.2".into();
        assert_eq!(check(vec![different.clone()], Some(&confirmed)), None);
        assert_eq!(check(vec![different, offer.clone()], Some(&confirmed)), Some(offer));
    }

    #[test]
    fn hub_updates_require_correct_identity_newer_version_and_guarded_installer() {
        let target = Target::select("windows", "x86_64", None).unwrap();
        let mut r = catalog::bootstrap(catalog::AppId::Setup);
        r.version = "9.0.0-alpha.1".into();
        r.installer_protocol = 1;
        assert!(validate_for(&r, true, target).is_err());
        r.app_id = APP_ID.into();
        assert!(validate_for(&r, true, target).is_ok());
        assert!(validate_for(&r, false, target).is_err());
        r.installer_protocol = 0;
        assert!(validate_for(&r, true, target)
            .unwrap_err()
            .contains("restart"));
        r.installer_protocol = 1;
        r.version = env!("CARGO_PKG_VERSION").into();
        assert!(validate_for(&r, true, target).is_err());
    }

    #[test]
    fn native_updates_reject_other_architectures_packages_and_unaccepted_installers() {
        use tauri::utils::config::BundleType;
        for target in [
            Target::select("macos", "aarch64", Some(BundleType::App)).unwrap(),
            Target::select("macos", "x86_64", Some(BundleType::App)).unwrap(),
            Target::select("linux", "x86_64", Some(BundleType::AppImage)).unwrap(),
            Target::select("linux", "x86_64", Some(BundleType::Deb)).unwrap(),
            Target::select("linux", "x86_64", Some(BundleType::Rpm)).unwrap(),
        ] {
            let mut release = catalog::bootstrap(catalog::AppId::Setup);
            release.app_id = APP_ID.into();
            release.version = "99.0.0".into();
            release.platform = target.platform.into();
            release.architecture = target.architecture.into();
            release.package_type = target.package.into();
            release.asset_name = format!("Creator-Hub-99.0.0{}", target.extension);
            assert!(validate_for(&release, false, target)
                .unwrap_err()
                .contains("restart"));
            release.installer_protocol = 1;
            assert!(validate_for(&release, false, target).is_ok());
            for field in ["platform", "architecture", "package", "extension"] {
                let mut wrong = release.clone();
                match field {
                    "platform" => wrong.platform = "wrong".into(),
                    "architecture" => wrong.architecture = "wrong".into(),
                    "package" => wrong.package_type = "wrong".into(),
                    _ => wrong.asset_name = "Creator-Hub.dmg".into(),
                }
                assert!(validate_for(&wrong, false, target).is_err());
            }
        }
    }
}
