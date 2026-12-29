//! MCP operations shared by the standalone launcher and Creator Hub.

mod capability_profiles;
#[cfg(test)]
mod capability_profiles_tests;
mod claude_desktop;
mod client_config_status;
mod client_migration;
mod client_ownership;
mod client_recovery_ui;
mod community;
mod community_api;
mod community_project;
mod feedback;
#[cfg(any(windows, unix))]
mod gui_owner;
#[cfg(target_os = "macos")]
#[path = "../../../../../native/host_parent_macos.rs"]
mod host_parent_macos;
mod hosted;
mod hosted_commands;
mod hosted_journal;
mod hosted_lifecycle;
mod hosted_payload;
mod hub;
mod integration_context;
mod jsonc;
mod lifecycle;
#[cfg(all(feature = "linux-local-source", not(all(target_os = "linux", target_arch = "x86_64"))))]
compile_error!("Local MCP trust is only available for Linux x86_64 source builds.");
#[cfg(feature = "linux-local-source")]
pub mod local_source;
mod managed_client;
mod managed_settings_path;
mod connection_update;
#[path = "../../../../../native/plugins_retirement.rs"]
mod plugins_retirement;
pub mod service;
mod settings_backup;
mod settings_review_admission;
mod unity_cli;

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;
use tauri::path::BaseDirectory;
use tauri::Manager;

const LEGACY_SERVER_PATH: &str = "C:/tools/banter-mcp/dist/index.js";
const MCP_CLIENT_ID: &str = "creator-works";
const LEGACY_MCP_CLIENT_ID: &str = "banter";
const APP_CONFIG_DIR: &str = "creator-works-mcp";
const LEGACY_APP_CONFIG_DIR: &str = "banter-mcp";
const MCP_ROOT_ENV: &str = "CREATOR_WORKS_MCP_ROOT";
const LEGACY_MCP_ROOT_ENV: &str = "BANTWORKS_MCP_ROOT";
const TOOL_GROUPS_ENV: &str = "CREATOR_WORKS_TOOL_GROUPS";
const UNITY_BRIDGE_FILE_NAME: &str = "BanterMCPBridge.cs";
const UNITY_BRIDGE_LOGO_FILE_NAME: &str = "CreatorWorksMCPLogo.png";

/// A scene channel configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
struct ProjectChannel {
    id: String,
    name: String,
    unity_project_path: String,
    scene_path: Option<String>,
    enabled: bool,
    #[serde(flatten)]
    extra: serde_json::Map<String, serde_json::Value>,
}

/// Full launcher configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
struct LauncherConfig {
    channels: Vec<ProjectChannel>,
    active_channel_id: Option<String>,
    #[serde(default)]
    mcp_server_path: String,
    auto_start: bool,
    #[serde(default)]
    enable_custom_scripts: bool,
    #[serde(default = "default_allow_all_tests")]
    allow_all_tests: bool,
    #[serde(default = "default_tool_groups")]
    tool_groups: String,
    #[serde(default)]
    automatic_update_checks: bool,
    #[serde(flatten)]
    extra: serde_json::Map<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscoveredProject {
    name: String,
    path: String,
    unity_version: Option<String>,
    last_modified: Option<i64>,
    source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClientStatus {
    #[cfg(feature = "linux-local-source")]
    local_connection: &'static str,
    id: String,
    name: String,
    detected: bool,
    configured: bool,
    config_path: String,
    supported: bool,
    issue: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeStatus {
    ready: bool,
    bundled: bool,
    command: Option<String>,
    version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectSetupStatus {
    valid: bool,
    bridge_installed: bool,
    bridge_current: bool,
    state_status: String,
    claude_project_entry: &'static str,
    claude_project_route: &'static str,
    sdk_profile: SdkProfileStatus,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UnityExtensionStatus {
    installed: bool,
    current: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SdkPackageStatus {
    package_id: String,
    version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SdkProfileStatus {
    profile: String,
    label: String,
    creator_sdk: bool,
    legacy_banter: bool,
    packages: Vec<SdkPackageStatus>,
    error: Option<String>,
    recommended_tool_groups: Option<String>,
    creator_sdk_tested: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BridgeUpdateSummary {
    checked: usize,
    updated: usize,
    current: usize,
    failed: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OnboardingStatus {
    runtime: RuntimeStatus,
    clients: Vec<ClientStatus>,
    project: Option<ProjectSetupStatus>,
    unity_cli: unity_cli::Status,
    managed_routing: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SetupResult {
    channel: ProjectChannel,
    bridge_installed: bool,
    codex_configured: bool,
    claude_configured: bool,
    claude_desktop_configured: bool,
    antigravity_configured: bool,
    opencode_configured: bool,
    runtime_command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    product_settings_report: Option<hosted_commands::product_settings::Report>,
}

fn default_allow_all_tests() -> bool {
    true
}

fn default_tool_groups() -> String {
    "core".to_string()
}

fn normalize_tool_groups(value: &str) -> Result<String, String> {
    capability_profiles::normalize(value)
}

fn find_mcp_server_path(root: &Path) -> Option<PathBuf> {
    [
        root.join("creator-works-mcp.mjs"),
        root.join("release").join("creator-works-mcp.mjs"),
        root.join("banter-mcp.mjs"),
        root.join("release").join("banter-mcp.mjs"),
        root.join("dist").join("index.js"),
    ]
    .into_iter()
    .find(|candidate| candidate.is_file())
}

fn unity_bridge_path(root: &Path) -> PathBuf {
    root.join("unity-extension")
        .join("Editor")
        .join(UNITY_BRIDGE_FILE_NAME)
}

fn unity_bridge_logo_path(root: &Path) -> PathBuf {
    root.join("unity-extension")
        .join("Editor")
        .join(UNITY_BRIDGE_LOGO_FILE_NAME)
}

fn is_valid_mcp_root(root: &Path) -> bool {
    find_mcp_server_path(root).is_some()
        && unity_bridge_path(root).is_file()
        && unity_bridge_logo_path(root).is_file()
}

fn normalized_existing_path(path: PathBuf) -> PathBuf {
    let canonical = fs::canonicalize(&path).unwrap_or(path);
    let value = canonical.to_string_lossy();
    if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{}", rest));
    }
    if let Some(rest) = value.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    canonical
}

fn get_persistent_server_dir() -> Option<PathBuf> {
    dirs::data_local_dir()
        .or_else(dirs::data_dir)
        .map(|dir| dir.join(APP_CONFIG_DIR).join("server"))
}

fn is_ephemeral_path(path: &Path) -> bool {
    let path_str = path.to_string_lossy();
    path_str.contains("/tmp/.mount_")
        || path_str.contains("/.mount_")
        || path_str.starts_with("/tmp/")
        || path_str.starts_with("/var/tmp/")
}

fn sync_ephemeral_bundle(source_root: &Path) -> Option<PathBuf> {
    let dest_root = get_persistent_server_dir()?;
    let legacy = dirs::data_local_dir()
        .or_else(dirs::data_dir)
        .map(|base| base.join("bantworks-mcp").join("server"));
    sync_ephemeral_bundle_to(source_root, &dest_root, legacy.as_deref())
}

fn sync_ephemeral_bundle_to(
    source_root: &Path,
    dest_root: &Path,
    legacy: Option<&Path>,
) -> Option<PathBuf> {
    let _ = fs::create_dir_all(dest_root);
    let _ = fs::create_dir_all(dest_root.join("runtime"));
    let _ = fs::create_dir_all(dest_root.join("unity-extension").join("Editor"));

    let files_to_sync = [
        "creator-works-mcp.mjs",
        "banter-mcp.mjs",
        "LICENSE",
        "THIRD_PARTY_NOTICES.md",
        "runtime/VERSION",
        "runtime/LICENSE",
        "unity-extension/Editor/BanterMCPBridge.cs",
        "unity-extension/Editor/CreatorWorksMCPLogo.png",
    ];

    for relative_file in files_to_sync {
        let src = source_root.join(relative_file);
        let dst = dest_root.join(relative_file);
        if src.is_file() {
            let _ = fs::copy(&src, &dst);
        }
    }

    let creator_bundle = dest_root.join("creator-works-mcp.mjs");
    let banter_bundle = dest_root.join("banter-mcp.mjs");
    if creator_bundle.is_file() && !banter_bundle.is_file() {
        let _ = fs::copy(&creator_bundle, &banter_bundle);
    } else if banter_bundle.is_file() && !creator_bundle.is_file() {
        let _ = fs::copy(&banter_bundle, &creator_bundle);
    }

    let binary_name = if cfg!(windows) { "node.exe" } else { "node" };
    let src_node = source_root.join("runtime").join(binary_name);
    let dst_node = dest_root.join("runtime").join(binary_name);
    if src_node.is_file() {
        let should_copy = !files_match(&src_node, &dst_node);
        if should_copy {
            let _ = fs::copy(&src_node, &dst_node);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&dst_node, fs::Permissions::from_mode(0o755));
        }
    }

    // Also mirror to legacy bantworks-mcp/server so existing configurations
    // referencing the former directory remain functional.
    if let Some(legacy_dir) = legacy {
        if legacy_dir.is_dir() {
            let _ = fs::create_dir_all(legacy_dir.join("runtime"));
            let _ = fs::create_dir_all(legacy_dir.join("unity-extension").join("Editor"));
            for relative_file in files_to_sync {
                let src = dest_root.join(relative_file);
                let dst = legacy_dir.join(relative_file);
                if src.is_file() {
                    let _ = fs::copy(&src, &dst);
                }
            }
            let legacy_node = legacy_dir.join("runtime").join(binary_name);
            if dst_node.is_file() {
                let _ = fs::copy(&dst_node, &legacy_node);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&legacy_node, fs::Permissions::from_mode(0o755));
                }
            }
        }
    }

    if is_valid_mcp_root(dest_root) {
        Some(dest_root.to_owned())
    } else {
        None
    }
}

fn resolve_mcp_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(root) = app.try_state::<hosted_payload::Root>() {
        return Ok(root.0.clone());
    }
    if let Some((variable, configured_root)) = std::env::var_os(MCP_ROOT_ENV)
        .map(|value| (MCP_ROOT_ENV, value))
        .or_else(|| std::env::var_os(LEGACY_MCP_ROOT_ENV).map(|value| (LEGACY_MCP_ROOT_ENV, value)))
    {
        let root = PathBuf::from(configured_root);
        if !is_valid_mcp_root(&root) {
            return Err(format!(
                "{} does not contain the MCP server and Unity bridge: {}",
                variable,
                root.display()
            ));
        }
        return Ok(normalized_existing_path(root));
    }

    for server_name in ["creator-works-mcp.mjs", "banter-mcp.mjs"] {
        if let Ok(resource_server) = app
            .path()
            .resolve(format!("server/{}", server_name), BaseDirectory::Resource)
        {
            if let Some(root) = resource_server.parent() {
                if is_valid_mcp_root(root) {
                    if is_ephemeral_path(root) {
                        if let Some(persistent_root) = sync_ephemeral_bundle(root) {
                            return Ok(normalized_existing_path(persistent_root));
                        }
                    } else {
                        return Ok(normalized_existing_path(root.to_path_buf()));
                    }
                }
            }
        }
    }

    let source_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    if is_valid_mcp_root(&source_root) {
        return Ok(normalized_existing_path(source_root));
    }

    if let Ok(executable) = std::env::current_exe() {
        if let Some(executable_dir) = executable.parent() {
            for candidate in [executable_dir.join("server"), executable_dir.to_path_buf()] {
                if is_valid_mcp_root(&candidate) {
                    if is_ephemeral_path(&candidate) {
                        if let Some(persistent_root) = sync_ephemeral_bundle(&candidate) {
                            return Ok(normalized_existing_path(persistent_root));
                        }
                    } else {
                        return Ok(normalized_existing_path(candidate));
                    }
                }
            }
        }
    }

    if let Some(persistent_dir) = get_persistent_server_dir() {
        if is_valid_mcp_root(&persistent_dir) {
            return Ok(normalized_existing_path(persistent_dir));
        }
    }

    if let Some(base) = dirs::data_local_dir().or_else(dirs::data_dir) {
        for legacy_name in ["bantworks-mcp", "banter-mcp"] {
            let legacy_dir = base.join(legacy_name).join("server");
            if is_valid_mcp_root(&legacy_dir) {
                return Ok(normalized_existing_path(legacy_dir));
            }
        }
    }

    Err(format!(
        "Could not locate the bundled MCP server and Unity bridge. Reinstall Creator Works MCP or set {} to a valid distribution root.",
        MCP_ROOT_ENV
    ))
}

fn default_mcp_server_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    #[cfg(feature = "linux-local-source")]
    if let Some((_, server)) = local_source::target() {
        return Ok(server.into());
    }
    let root = resolve_mcp_root(app)?;
    find_mcp_server_path(&root).ok_or_else(|| {
        format!(
            "MCP server bundle was not found under resolved root: {}",
            root.display()
        )
    })
}

fn bundled_node_path(root: &Path) -> PathBuf {
    let binary_name = if cfg!(windows) { "node.exe" } else { "node" };
    root.join("runtime").join(binary_name)
}

fn find_command_on_path(command: &str) -> Option<PathBuf> {
    let path = env::var_os("PATH")?;
    let candidates = if cfg!(windows) {
        vec![
            format!("{}.exe", command),
            format!("{}.cmd", command),
            command.to_string(),
        ]
    } else {
        vec![command.to_string()]
    };

    env::split_paths(&path).find_map(|directory| {
        candidates
            .iter()
            .map(|candidate| directory.join(candidate))
            .find(|candidate| candidate.is_file())
    })
}

fn resolve_node_command(app: &tauri::AppHandle) -> Result<(PathBuf, bool), String> {
    let root = resolve_mcp_root(app)?;
    let bundled = [
        bundled_node_path(&root),
        root.join("release")
            .join("runtime")
            .join(if cfg!(windows) { "node.exe" } else { "node" }),
    ]
    .into_iter()
    .find(|candidate| candidate.is_file());
    if let Some(bundled) = bundled {
        return Ok((normalized_existing_path(bundled), true));
    }

    find_command_on_path("node")
        .map(|path| (normalized_existing_path(path), false))
        .ok_or_else(|| {
            "The bundled Node runtime is missing and Node.js was not found on PATH. Reinstall Creator Works MCP."
                .to_string()
        })
}

fn is_legacy_server_path(value: &str) -> bool {
    value
        .replace('\\', "/")
        .eq_ignore_ascii_case(LEGACY_SERVER_PATH)
}

fn is_legacy_server_bundle_path(value: &str) -> bool {
    let normalized = value.replace('\\', "/");
    Path::new(&normalized)
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| name.eq_ignore_ascii_case("banter-mcp.mjs"))
        .unwrap_or(false)
}

fn validate_mcp_server_path(value: &str) -> Result<PathBuf, String> {
    if value.trim().is_empty() {
        return Err("MCP server path is required".to_string());
    }

    let path = PathBuf::from(value);
    if !path.is_file() {
        return Err(format!(
            "MCP server file does not exist: {}",
            path.display()
        ));
    }

    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    if !matches!(
        extension.to_ascii_lowercase().as_str(),
        "js" | "mjs" | "cjs"
    ) {
        return Err("MCP server path must point to a .js, .mjs, or .cjs file".to_string());
    }

    Ok(normalized_existing_path(path))
}

fn config_path_for(directory_name: &str) -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(directory_name)
        .join("launcher-config.json")
}

/// Get the current config path, retaining read migration from the former product name.
fn get_config_path() -> PathBuf {
    let config_path = config_path_for(APP_CONFIG_DIR);

    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent).ok();
    }
    config_path
}

fn get_legacy_config_path() -> PathBuf {
    config_path_for(LEGACY_APP_CONFIG_DIR)
}

fn upgrade_loaded_config(
    config: &mut LauncherConfig,
    replacement_server_path: Option<&Path>,
) -> Result<bool, String> {
    let mut changed = false;

    if let Some(path) = replacement_server_path {
        let replacement = path.to_string_lossy().to_string();
        if config.mcp_server_path != replacement {
            config.mcp_server_path = replacement;
            changed = true;
        }
    }

    let normalized_tool_groups = normalize_tool_groups(&config.tool_groups)?;
    if config.tool_groups != normalized_tool_groups {
        config.tool_groups = normalized_tool_groups;
        changed = true;
    }

    Ok(changed)
}

// Keep the previous file until ReplaceFileW has published the replacement.
#[cfg(windows)]
fn publication_backup(destination: &Path) -> std::io::Result<PathBuf> {
    let parent = destination
        .parent()
        .ok_or_else(|| std::io::Error::other("Missing publication directory"))?;
    // Retained recovery files are never automatically removed on a later operation.
    let mut retained = 0;
    for entry in fs::read_dir(parent)? {
        if entry?
            .file_name()
            .to_string_lossy()
            .starts_with(".cw-publish-")
        {
            retained += 1;
            if retained >= 8 {
                return Err(std::io::Error::other("Previous file-publication recovery folders need inspection before another write. Existing files were preserved."));
            }
        }
    }
    Ok(tempfile::Builder::new()
        .prefix(".cw-publish-")
        .tempdir_in(parent)?
        .keep())
}

#[cfg(windows)]
fn finish_publication_backup(directory: &Path, committed: bool) -> std::io::Result<()> {
    if committed {
        fs::remove_file(directory.join("previous"))?;
    }
    // On failure, remove only an empty folder. A recovery file must survive.
    fs::remove_dir(directory)
}

/// Publish a complete temporary file without exposing truncated JSON or TOML.
fn publish_temporary_file(temporary_path: &Path, destination: &Path) -> std::io::Result<()> {
    if !destination.exists() {
        return fs::rename(temporary_path, destination);
    }

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;

        let backup_directory = publication_backup(destination)?;
        let backup = backup_directory.join("previous");
        let backup_wide: Vec<u16> = backup
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let destination_wide: Vec<u16> = destination
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let temporary_wide: Vec<u16> = temporary_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        // Both paths remain valid, null-terminated UTF-16 buffers for the duration of the call.
        let replaced = unsafe {
            ReplaceFileW(
                destination_wide.as_ptr(),
                temporary_wide.as_ptr(),
                backup_wide.as_ptr(),
                0,
                std::ptr::null(),
                std::ptr::null(),
            )
        };
        if replaced != 0 {
            if let Err(error) = finish_publication_backup(&backup_directory, true) {
                eprintln!(
                    "File saved; previous-file cleanup deferred at {} ({error}).",
                    backup_directory.display()
                );
            }
            return Ok(());
        }

        let replace_error = std::io::Error::last_os_error();
        if finish_publication_backup(&backup_directory, false).is_err() {
            return Err(std::io::Error::new(
                replace_error.kind(),
                format!(
                    "{replace_error}; recovery files preserved at {}. No write was retried.",
                    backup_directory.display()
                ),
            ));
        }
        Err(replace_error)
    }

    #[cfg(not(windows))]
    {
        fs::rename(temporary_path, destination)
    }
}

fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    use std::io::Write;
    let parent = path
        .parent()
        .ok_or_else(|| format!("Path has no parent directory: {}", path.display()))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create directory {}: {}", parent.display(), e))?;

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("Path has no file name: {}", path.display()))?;
    let temporary_path = parent.join(format!(".{}.{}.tmp", file_name, uuid::Uuid::new_v4()));

    if integration_context::protected_writers() {
        settings_backup::retain(path)?;
    }
    let staged = settings_backup::StagedFile::write(&temporary_path, |file| {
        file.write_all(content.as_bytes())?;
        file.sync_all()
    })
    .map_err(|e| {
        format!(
            "Failed to write temporary file {}: {}",
            temporary_path.display(),
            e
        )
    })?;

    staged
        .publish(|temporary| publish_temporary_file(temporary, path))
        .map_err(|error| format!("Failed to publish {}: {}", path.display(), error))
}

/// Load configuration from disk
#[tauri::command]
fn load_config(app: tauri::AppHandle) -> Result<LauncherConfig, String> {
    if integration_context::protected_writers() {
        let base = dirs::config_dir().ok_or("Cannot locate MCP configuration directory.")?;
        return load_builtin_config(
            &base.join(APP_CONFIG_DIR).join("launcher-config.json"),
            &base
                .join(LEGACY_APP_CONFIG_DIR)
                .join("launcher-config.json"),
            || default_mcp_server_path(&app),
        );
    }
    let config_path = get_config_path();
    let legacy_config_path = get_legacy_config_path();
    let source_path = if config_path.exists() {
        Some(config_path.clone())
    } else if legacy_config_path.exists() {
        Some(legacy_config_path)
    } else {
        None
    };

    if let Some(source_path) = source_path {
        let content = fs::read_to_string(&source_path)
            .map_err(|e| format!("Failed to read config: {}", e))?;
        let mut config: LauncherConfig =
            serde_json::from_str(&content).map_err(|e| format!("Failed to parse config: {}", e))?;
        let needs_server_migration = config.mcp_server_path.trim().is_empty()
            || is_legacy_server_path(&config.mcp_server_path)
            || is_legacy_server_bundle_path(&config.mcp_server_path)
            || !Path::new(&config.mcp_server_path).is_file()
            || is_ephemeral_path(Path::new(&config.mcp_server_path));
        let replacement_server_path = if needs_server_migration {
            Some(default_mcp_server_path(&app)?)
        } else {
            None
        };
        let config_changed =
            upgrade_loaded_config(&mut config, replacement_server_path.as_deref())?;
        if source_path != config_path || config_changed {
            let migrated = serde_json::to_string_pretty(&config)
                .map_err(|e| format!("Failed to migrate launcher config: {}", e))?;
            atomic_write(&config_path, &migrated)?;
        }
        Ok(config)
    } else {
        Ok(default_launcher_config(default_mcp_server_path(&app)?))
    }
}

fn default_launcher_config(server: PathBuf) -> LauncherConfig {
    LauncherConfig {
        channels: vec![],
        active_channel_id: None,
        mcp_server_path: server.to_string_lossy().into_owned(),
        auto_start: false,
        enable_custom_scripts: false,
        allow_all_tests: true,
        tool_groups: capability_profiles::NEW_SETUP_SELECTION.into(),
        automatic_update_checks: false,
        extra: Default::default(),
    }
}

fn load_builtin_config(
    current: &Path,
    legacy: &Path,
    default_server: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<LauncherConfig, String> {
    // Opening a built-in view is not approval to migrate or repair old settings.
    let (config, _) = hosted::config_snapshot(current, legacy)?;
    match config {
        Some(config) => Ok(config),
        None => Ok(default_launcher_config(default_server()?)),
    }
}

/// Save configuration to disk
#[tauri::command]
fn save_config(mut config: LauncherConfig) -> Result<(), String> {
    let config_path = get_config_path();
    config.mcp_server_path = validate_mcp_server_path(&config.mcp_server_path)?
        .to_string_lossy()
        .to_string();
    config.tool_groups = normalize_tool_groups(&config.tool_groups)?;
    let content = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Failed to serialize config: {}", e))?;

    atomic_write(&config_path, &content)?;
    managed_settings_path::refresh_existing(&config_path)
}

/// Add a new scene channel
#[tauri::command]
fn add_channel(name: String, scene_path: String) -> Result<ProjectChannel, String> {
    let scene_file = PathBuf::from(&scene_path);

    if !scene_file.exists() {
        return Err(format!("Scene file does not exist: {}", scene_path));
    }

    // Validate it's a .unity file
    if scene_file.extension().map(|e| e.to_str().unwrap_or("")) != Some("unity") {
        return Err("Not a valid Unity scene file (must be .unity)".to_string());
    }

    // Extract project path from scene path (go up to find Assets folder)
    let mut project_path: Option<PathBuf> = None;
    let mut current = scene_file.parent();

    while let Some(dir) = current {
        if dir.file_name().map(|n| n.to_str().unwrap_or("")) == Some("Assets") {
            project_path = dir.parent().map(|p| p.to_path_buf());
            break;
        }
        current = dir.parent();
    }

    let unity_project_path = project_path
        .ok_or("Could not find Unity project root (no Assets folder in path)")?
        .to_string_lossy()
        .to_string();

    let channel = ProjectChannel {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        unity_project_path,
        scene_path: Some(scene_path),
        enabled: true,
        extra: Default::default(),
    };

    Ok(channel)
}

fn is_valid_unity_project(path: &Path) -> bool {
    path.is_dir() && path.join("Assets").is_dir() && path.join("ProjectSettings").is_dir()
}

fn project_path_key(path: &Path) -> String {
    normalized_existing_path(path.to_path_buf())
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

fn channel_for_project(project_path: &Path) -> Result<ProjectChannel, String> {
    if !is_valid_unity_project(project_path) {
        return Err(format!(
            "Not a Unity project (Assets and ProjectSettings folders are required): {}",
            project_path.display()
        ));
    }

    let project_path = normalized_existing_path(project_path.to_path_buf());
    let name = project_path
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("Unity Project")
        .to_string();

    Ok(ProjectChannel {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        unity_project_path: project_path.to_string_lossy().to_string(),
        scene_path: None,
        enabled: true,
        extra: Default::default(),
    })
}

#[tauri::command]
fn add_project(project_path: String) -> Result<ProjectChannel, String> {
    channel_for_project(Path::new(&project_path))
}

fn projects_from_unity_hub(path: &Path) -> Vec<DiscoveredProject> {
    let Ok(content) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(root) = serde_json::from_str::<serde_json::Value>(&content) else {
        return Vec::new();
    };
    let Some(data) = root.get("data").and_then(serde_json::Value::as_object) else {
        return Vec::new();
    };

    data.values()
        .filter_map(|entry| {
            let project_path = entry.get("path")?.as_str()?;
            let project_path = PathBuf::from(project_path);
            if !is_valid_unity_project(&project_path) {
                return None;
            }

            let project_path = normalized_existing_path(project_path);
            let name = entry
                .get("title")
                .and_then(serde_json::Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .map(ToString::to_string)
                .or_else(|| {
                    project_path
                        .file_name()
                        .and_then(|value| value.to_str())
                        .map(ToString::to_string)
                })
                .unwrap_or_else(|| "Unity Project".to_string());

            Some(DiscoveredProject {
                name,
                path: project_path.to_string_lossy().to_string(),
                unity_version: entry
                    .get("version")
                    .and_then(serde_json::Value::as_str)
                    .map(ToString::to_string),
                last_modified: entry
                    .get("lastModified")
                    .and_then(serde_json::Value::as_i64),
                source: "Unity Hub".to_string(),
            })
        })
        .collect()
}

#[tauri::command]
fn discover_unity_projects(app: tauri::AppHandle) -> Result<Vec<DiscoveredProject>, String> {
    let config = load_config(app)?;
    let mut projects = Vec::new();
    let mut seen = HashSet::new();

    for channel in config.channels {
        let path = PathBuf::from(&channel.unity_project_path);
        if !is_valid_unity_project(&path) || !seen.insert(project_path_key(&path)) {
            continue;
        }
        projects.push(DiscoveredProject {
            name: channel.name,
            path: normalized_existing_path(path).to_string_lossy().to_string(),
            unity_version: None,
            last_modified: None,
            source: "Creator Works MCP".to_string(),
        });
    }

    if let Some(config_dir) = dirs::config_dir() {
        let hub_projects = config_dir.join("UnityHub").join("projects-v1.json");
        for project in projects_from_unity_hub(&hub_projects) {
            if seen.insert(project_path_key(Path::new(&project.path))) {
                projects.push(project);
            }
        }
    }

    projects.sort_by(|left, right| {
        right
            .last_modified
            .unwrap_or_default()
            .cmp(&left.last_modified.unwrap_or_default())
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(projects)
}

/// Validate a Unity scene file path
#[tauri::command]
fn validate_unity_scene(path: String) -> Result<bool, String> {
    let scene_path = PathBuf::from(&path);

    if !scene_path.exists() {
        return Ok(false);
    }

    // Check if it's a .unity file
    if scene_path.extension().map(|e| e.to_str().unwrap_or("")) != Some("unity") {
        return Ok(false);
    }

    // Check if it's inside an Assets folder (valid Unity project structure)
    let path_str = path.replace("\\", "/");
    Ok(path_str.contains("/Assets/"))
}

/// Get Claude Code config path
fn get_claude_config_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".claude.json")
}

/// Get Codex config path
fn get_codex_config_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".codex")
        .join("config.toml")
}

/// Get Antigravity MCP config path (`~/.gemini/config/mcp_config.json`)
/// Used by Antigravity IDE and Antigravity CLI; the global location lives
/// under `~/.gemini/config` regardless of the host OS.
fn get_antigravity_config_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".gemini")
        .join("config")
        .join("mcp_config.json")
}

/// Get OpenCode MCP config path (`~/.config/opencode/opencode.jsonc` on
/// Linux, `~/Library/Application Support/opencode/opencode.jsonc` on macOS,
/// `%APPDATA%\opencode\opencode.jsonc` on Windows — `dirs::config_dir()`
/// resolves those consistently).
fn get_opencode_config_path() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("opencode")
        .join("opencode.jsonc")
}

/// Read current Claude Code MCP configuration
#[tauri::command]
fn get_claude_mcp_config() -> Result<serde_json::Value, String> {
    let config_path = get_claude_config_path();

    if config_path.exists() {
        let content = fs::read_to_string(&config_path)
            .map_err(|e| format!("Failed to read Claude config: {}", e))?;
        serde_json::from_str(&content).map_err(|e| format!("Failed to parse Claude config: {}", e))
    } else {
        Ok(serde_json::json!({}))
    }
}

fn preserved_client_environment(
    config: &serde_json::Value,
    opencode: bool,
) -> Result<serde_json::Value, String> {
    let (servers, key) = if opencode { ("mcp", "environment") } else { ("mcpServers", "env") };
    let mut retained = serde_json::Map::new();
    for id in [LEGACY_MCP_CLIENT_ID, MCP_CLIENT_ID] {
        let Some(entry) = config[servers].get(id) else { continue };
        let entry = entry.as_object().ok_or("Managed MCP entry must be an object; nothing was changed.")?;
        let Some(env) = entry.get(key) else { continue };
        let env = env.as_object().ok_or("Managed MCP environment must be an object; nothing was changed.")?;
        for (name, value) in env {
            if !value.is_string() {
                return Err(format!("Managed MCP environment value {name} must be a string; nothing was changed."));
            }
            if matches!(name.as_str(), "UNITY_PROJECT_PATH" | "UNITY_SCENE_PATH" | TOOL_GROUPS_ENV | client_ownership::OWNER_KEY) {
                continue;
            }
            if retained.get(name).is_some_and(|previous| previous != value) {
                return Err(format!("Creator Works and Banter environment value {name} conflicts; review both entries before retrying."));
            }
            retained.insert(name.clone(), value.clone());
        }
    }
    // Keep the legacy fallback effective when normal setup adds a primary pin.
    if !retained.contains_key("CREATOR_WORKS_LAUNCHER_CONFIG") {
        if let Some(legacy) = retained.get("BANTWORKS_LAUNCHER_CONFIG").cloned() {
            retained.insert("CREATOR_WORKS_LAUNCHER_CONFIG".into(), legacy);
        }
    }
    Ok(serde_json::Value::Object(retained))
}

fn build_claude_mcp_config(
    mut config: serde_json::Value,
    channel: &ProjectChannel,
    node_command: &str,
    mcp_server_path: &str,
    tool_groups: &str,
) -> Result<serde_json::Value, String> {
    client_ownership::guard_json(
        &config,
        Some(&serde_json::json!({"command":node_command,"args":managed_client::arguments(mcp_server_path)})),
        false,
    )
    .map_err(|error| format!("Claude Code: {error}"))?;
    if !config.is_object() {
        return Err("Claude config root must be a JSON object".to_string());
    }
    if config.get("mcpServers").is_none() {
        config["mcpServers"] = serde_json::json!({});
    } else if !config["mcpServers"].is_object() {
        return Err("Claude config mcpServers must be a JSON object".to_string());
    }

    let mut env = preserved_client_environment(&config, false)
        .map_err(|error| format!("Claude Code: {error}"))?;
    if let Some(servers) = config["mcpServers"].as_object_mut() {
        servers.remove(MCP_CLIENT_ID);
        servers.remove(LEGACY_MCP_CLIENT_ID);
    }

    env["UNITY_PROJECT_PATH"] = channel.unity_project_path.clone().into();
    env[TOOL_GROUPS_ENV] = resolve_project_tool_groups(tool_groups, Path::new(&channel.unity_project_path))?.into();
    env[client_ownership::OWNER_KEY] = client_ownership::OWNER.into();
    if let Some(scene) = &channel.scene_path {
        env["UNITY_SCENE_PATH"] = serde_json::json!(scene);
    }

    config["mcpServers"][MCP_CLIENT_ID] = serde_json::json!({
        "command": node_command,
        "args": managed_client::arguments(mcp_server_path),
        "env": env
    });
    Ok(config)
}

#[path = "client_setup_write.rs"]
mod client_setup_write;

/// Update Claude Code MCP configuration for a channel
#[tauri::command]
fn update_claude_mcp_config(
    app: tauri::AppHandle,
    channel: ProjectChannel,
    mcp_server_path: String,
    tool_groups: String,
) -> Result<(), String> {
    if integration_context::protected_writers() {
        client_config_status::allow_claude_account_setup(Path::new(&channel.unity_project_path))?;
    }
    let config_path = get_claude_config_path();
    let mcp_server_path = validate_mcp_server_path(&mcp_server_path)?
        .to_string_lossy()
        .to_string();
    let tool_groups = normalize_tool_groups(&tool_groups)?;

    let before = client_setup_write::snapshot(&config_path)?;
    let config: serde_json::Value = if let Some(content) = before.as_deref() {
        serde_json::from_str(content).map_err(|e| {
            format!(
                "Failed to parse Claude config; refusing to overwrite it: {}",
                e
            )
        })?
    } else {
        serde_json::json!({})
    };

    let (node_command, mcp_server_path) = managed_client::target(&app, &mcp_server_path)?;
    let config = build_claude_mcp_config(
        config,
        &channel,
        &node_command,
        &mcp_server_path,
        &tool_groups,
    )?;

    let mut config = unity_cli::augment_json(config, &channel.unity_project_path, false)?;
    if mcp_server_path.is_empty() {
        managed_settings_path::pin_json(&mut config, false, &managed_settings_path::current_for_client(&get_config_path(), &get_legacy_config_path())?)?;
    }
    let content = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Failed to serialize Claude config: {}", e))?;

    if integration_context::protected_writers() {
        client_config_status::allow_claude_account_setup(Path::new(&channel.unity_project_path))?;
    }
    client_setup_write::commit(
        "Claude Code",
        &config_path,
        before.as_deref().map(str::as_bytes),
        &content,
    )
}

fn desktop_entry(
    app: &tauri::AppHandle,
    channel: &ProjectChannel,
    server: &str,
    groups: &str,
) -> Result<serde_json::Value, String> {
    let physical = validate_mcp_server_path(server)?
        .to_string_lossy()
        .into_owned();
    let (command, server) = managed_client::target(app, &physical)?;
    let mut entry = desktop_entry_for_target(channel, &command, &server, groups)?;
    if server.is_empty() {
        entry["env"]["CREATOR_WORKS_LAUNCHER_CONFIG"] = managed_settings_path::planned_path(&get_config_path())?
            .to_str().ok_or("MCP settings path is not UTF-8.")?.into();
    }
    Ok(entry)
}

fn desktop_entry_for_target(channel: &ProjectChannel, command: &str, server: &str, groups: &str) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "command": command,
        "args": managed_client::arguments(server),
        "env": {"UNITY_PROJECT_PATH": channel.unity_project_path,
            TOOL_GROUPS_ENV: resolve_project_tool_groups(groups, Path::new(&channel.unity_project_path))?, "CREATOR_WORKS_CONFIG_OWNER": "creator-hub-v1"}
    }))
}

fn merge_desktop_entry(
    config: serde_json::Value,
    mut entry: serde_json::Value,
) -> Result<serde_json::Value, String> {
    // Apply Desktop's ownership and duplicate-connection checks before merging.
    claude_desktop::merge(config.clone(), entry.clone())?;
    let retained = preserved_client_environment(&config, false)
        .map_err(|error| format!("Claude Desktop: {error}"))?;
    for (key, value) in retained.as_object().unwrap() {
        entry["env"][key] = value.clone();
    }
    claude_desktop::merge(config, entry)
}

#[tauri::command]
fn update_claude_desktop_mcp_config(
    app: tauri::AppHandle,
    channel: ProjectChannel,
    mcp_server_path: String,
    tool_groups: String,
) -> Result<(), String> {
    let path = claude_desktop::path()?;
    if !path.parent().is_some_and(Path::is_dir) {
        return Err("Install and open Claude Desktop once, then retry. Claude Code and the Claude website are different clients.".into());
    }
    claude_desktop::require_not_running(&path)?;
    let (before, config) = claude_desktop::read(&path)?;
    let config = merge_desktop_entry(
        config,
        desktop_entry(&app, &channel, &mcp_server_path, &tool_groups)?,
    )?;
    let config = unity_cli::augment_json(config, &channel.unity_project_path, false)?;
    if app.try_state::<managed_client::ManagedClient>().is_some() {
        managed_settings_path::current_for_client(&get_config_path(), &get_legacy_config_path())?;
    }
    claude_desktop::write(&path, before.as_deref(), &config)
}

#[tauri::command]
fn remove_claude_desktop_mcp_config() -> Result<(), String> {
    let path = claude_desktop::path()?;
    claude_desktop::require_not_running(&path)?;
    let (before, mut config) = claude_desktop::read(&path)?;
    if let Some(entry) = config["mcpServers"].get(MCP_CLIENT_ID) {
        if !claude_desktop::owned(entry) {
            return Err(
                "This Desktop entry was not created by guided setup. It was not removed.".into(),
            );
        }
        config["mcpServers"]
            .as_object_mut()
            .ok_or("Invalid Desktop MCP settings.")?
            .remove(MCP_CLIENT_ID);
        claude_desktop::write(&path, before.as_deref(), &config)?;
    }
    Ok(())
}

fn build_codex_mcp_config(
    existing: &str,
    channel: &ProjectChannel,
    node_command: &str,
    mcp_server_path: &str,
    tool_groups: &str,
) -> Result<String, String> {
    client_ownership::guard_toml(
        existing,
        Some((&node_command.replace('\\', "/"), mcp_server_path)),
    )
    .map_err(|error| format!("Codex: {error}"))?;
    let original = existing.parse::<toml_edit::Document>()
        .map_err(|_| "Failed to parse Codex config; refusing to overwrite it.")?;
    let mut retained = toml_edit::Table::new();
    for id in [LEGACY_MCP_CLIENT_ID, MCP_CLIENT_ID] {
        let Some(entry) = original.get("mcp_servers").and_then(|servers| servers.get(id)) else { continue };
        let Some(env) = entry.get("env") else { continue };
        let env = env.as_table_like().ok_or("Codex: Managed MCP environment must be a table; nothing was changed.")?;
        for (name, value) in env.iter() {
            let value_text = value.as_str().ok_or_else(|| format!("Codex: Managed MCP environment value {name} must be a string; nothing was changed."))?;
            if matches!(name, "UNITY_PROJECT_PATH" | "UNITY_SCENE_PATH" | TOOL_GROUPS_ENV | client_ownership::OWNER_KEY) {
                continue;
            }
            if retained.get(name).is_some_and(|previous| previous.as_str() != Some(value_text)) {
                return Err(format!("Codex: Creator Works and Banter environment value {name} conflicts; review both entries before retrying."));
            }
            retained.insert(name, value.clone());
        }
    }
    if !retained.contains_key("CREATOR_WORKS_LAUNCHER_CONFIG") {
        if let Some(legacy) = retained.get("BANTWORKS_LAUNCHER_CONFIG").cloned() {
            retained.insert("CREATOR_WORKS_LAUNCHER_CONFIG", legacy);
        }
    }
    let tool_groups = resolve_project_tool_groups(tool_groups, Path::new(&channel.unity_project_path))?;
    let existing = remove_client_mcp_tables(existing, MCP_CLIENT_ID)?;
    let existing = remove_client_mcp_tables(&existing, LEGACY_MCP_CLIENT_ID)?;
    let mut document = existing
        .parse::<toml_edit::Document>()
        .map_err(|_| "Failed to parse Codex config; refusing to overwrite it.")?;
    let mut content = String::new();

    content.push_str(&format!("\n[mcp_servers.{}]\n", MCP_CLIENT_ID));
    content.push_str(&format!(
        "command = \"{}\"\n",
        escape_toml_string(&node_command.replace("\\", "/"))
    ));
    if mcp_server_path.is_empty() {
        content.push_str("args = []\n");
    } else {
        content.push_str(&format!(
            "args = [\"{}\"]\n",
            escape_toml_string(mcp_server_path)
        ));
    }
    content.push_str("startup_timeout_sec = 20\n");
    content.push_str("tool_timeout_sec = 600\n");
    content.push_str(&format!("\n[mcp_servers.{}.env]\n", MCP_CLIENT_ID));
    content.push_str(&format!(
        "{} = \"{}\"\n",
        client_ownership::OWNER_KEY,
        client_ownership::OWNER
    ));
    content.push_str(&format!(
        "UNITY_PROJECT_PATH = \"{}\"\n",
        escape_toml_string(&channel.unity_project_path.replace("\\", "/"))
    ));
    content.push_str(&format!(
        "{} = \"{}\"\n",
        TOOL_GROUPS_ENV,
        escape_toml_string(&tool_groups)
    ));
    if let Some(scene) = &channel.scene_path {
        content.push_str(&format!(
            "UNITY_SCENE_PATH = \"{}\"\n",
            escape_toml_string(&scene.replace("\\", "/"))
        ));
    }
    // Insert the parsed entry, not duplicate headers beside quoted or dotted keys.
    let mut generated = content
        .parse::<toml_edit::Document>()
        .map_err(|_| "Failed to build valid Codex MCP settings.")?;
    let mut entry = generated["mcp_servers"]
        .as_table_mut()
        .and_then(|servers| servers.remove(MCP_CLIENT_ID))
        .ok_or("Failed to build the Codex MCP entry.")?;
    // Imported positions belong to the temporary document. Append both tables;
    // the serializer's stable ordering keeps the entry before its env table.
    let entry_table = entry
        .as_table_mut()
        .ok_or("Failed to build the Codex MCP entry.")?;
    entry_table.set_position(usize::MAX);
    entry_table["env"]
        .as_table_mut()
        .ok_or("Failed to build the Codex MCP environment.")?
        .set_position(usize::MAX);
    for (name, value) in retained.iter() {
        entry_table["env"].as_table_mut().unwrap().insert(name, value.clone());
    }
    document
        .entry("mcp_servers")
        .or_insert(toml_edit::table())
        .as_table_like_mut()
        .ok_or("Codex config mcp_servers must be a TOML table.")?
        .insert(MCP_CLIENT_ID, entry);
    let content = document.to_string();
    content
        .parse::<toml_edit::Document>()
        .map_err(|_| "Failed to build valid Codex config; existing settings were preserved.")?;
    Ok(content)
}

/// Remove Creator Works MCP and its former Banter entry from Claude config.
#[tauri::command]
fn remove_claude_mcp_config() -> Result<(), String> {
    let config_path = get_claude_config_path();
    remove_claude_mcp_config_at(&config_path, |path, before, after| {
        client_setup_write::commit("Claude Code", path, Some(before), after)
    })
}

fn remove_claude_mcp_config_at(
    config_path: &Path,
    publish: impl FnOnce(&Path, &[u8], &str) -> Result<(), String>,
) -> Result<(), String> {
    if !config_path.exists() {
        return Ok(());
    }

    let before = fs::read_to_string(config_path)
        .map_err(|e| format!("Failed to read Claude config: {}", e))?;

    let mut config: serde_json::Value = serde_json::from_str(&before)
        .map_err(|e| format!("Failed to parse Claude config: {}", e))?;

    if !client_ownership::guard_json(&config, None, false)? {
        return Ok(());
    }

    if let Some(servers) = config.get_mut("mcpServers") {
        if let Some(obj) = servers.as_object_mut() {
            obj.remove(MCP_CLIENT_ID);
            obj.remove(LEGACY_MCP_CLIENT_ID);
        }
    }

    let content = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Failed to serialize Claude config: {}", e))?;

    publish(config_path, before.as_bytes(), &content)
}

/// Update Codex MCP configuration for a channel
#[tauri::command]
fn update_codex_mcp_config(
    app: tauri::AppHandle,
    channel: ProjectChannel,
    mcp_server_path: String,
    tool_groups: String,
) -> Result<(), String> {
    let config_path = get_codex_config_path();
    let mcp_server_path = validate_mcp_server_path(&mcp_server_path)?
        .to_string_lossy()
        .to_string();

    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create Codex config directory: {}", e))?;
    }

    let before = client_setup_write::snapshot(&config_path)?;
    let existing = before.as_deref().unwrap_or("");

    let (node_command, mcp_server_path) = managed_client::target(&app, &mcp_server_path)?;
    let content = build_codex_mcp_config(
        existing,
        &channel,
        &node_command,
        &mcp_server_path,
        &tool_groups,
    )?;

    let mut content = unity_cli::augment_toml(content, &channel.unity_project_path)?;
    if mcp_server_path.is_empty() {
        content = managed_settings_path::pin_toml(content, &managed_settings_path::current_for_client(&get_config_path(), &get_legacy_config_path())?)?;
    }
    client_setup_write::commit(
        "Codex",
        &config_path,
        before.as_deref().map(str::as_bytes),
        &content,
    )
}

/// Remove Creator Works MCP and its former Banter entry from Codex config.
#[tauri::command]
fn remove_codex_mcp_config() -> Result<(), String> {
    let config_path = get_codex_config_path();
    remove_codex_mcp_config_at(&config_path, |path, before, after| {
        client_setup_write::commit("Codex", path, Some(before), after)
    })
}

fn remove_codex_mcp_config_at(
    config_path: &Path,
    publish: impl FnOnce(&Path, &[u8], &str) -> Result<(), String>,
) -> Result<(), String> {
    if !config_path.exists() {
        return Ok(());
    }

    let existing = fs::read_to_string(config_path)
        .map_err(|e| format!("Failed to read Codex config: {}", e))?;
    if !client_ownership::guard_toml(&existing, None)? {
        return Ok(());
    }
    let content = remove_client_mcp_tables(
        &remove_client_mcp_tables(&existing, MCP_CLIENT_ID)?,
        LEGACY_MCP_CLIENT_ID,
    )?;

    publish(config_path, existing.as_bytes(), &content)
}

/// Read the current Antigravity MCP configuration (returns an empty object if
/// the file is missing or unreadable, matching the Claude Code handler).
#[tauri::command]
fn get_antigravity_mcp_config() -> Result<serde_json::Value, String> {
    let config_path = get_antigravity_config_path();

    if !config_path.exists() {
        return Ok(serde_json::json!({}));
    }

    let content = fs::read_to_string(&config_path)
        .map_err(|e| format!("Failed to read Antigravity config: {}", e))?;
    if content.trim().is_empty() {
        return Ok(serde_json::json!({}));
    }
    serde_json::from_str(&content).map_err(|e| format!("Failed to parse Antigravity config: {}", e))
}

fn build_antigravity_mcp_config(
    mut config: serde_json::Value,
    channel: &ProjectChannel,
    node_command: &str,
    mcp_server_path: &str,
    tool_groups: &str,
) -> Result<serde_json::Value, String> {
    client_ownership::guard_json(
        &config,
        Some(&serde_json::json!({"command":node_command,"args":managed_client::arguments(mcp_server_path)})),
        false,
    )
    .map_err(|error| format!("Antigravity: {error}"))?;
    if !config.is_object() {
        return Err("Antigravity config root must be a JSON object".to_string());
    }
    if config.get("mcpServers").is_none() {
        config["mcpServers"] = serde_json::json!({});
    } else if !config["mcpServers"].is_object() {
        return Err("Antigravity config mcpServers must be a JSON object".to_string());
    }

    let mut env = preserved_client_environment(&config, false)
        .map_err(|error| format!("Antigravity: {error}"))?;
    env["UNITY_PROJECT_PATH"] = channel.unity_project_path.clone().into();
    env[TOOL_GROUPS_ENV] = resolve_project_tool_groups(tool_groups, Path::new(&channel.unity_project_path))?.into();
    env[client_ownership::OWNER_KEY] = client_ownership::OWNER.into();
    if let Some(scene) = &channel.scene_path {
        env["UNITY_SCENE_PATH"] = serde_json::json!(scene);
    }

    if let Some(servers) = config["mcpServers"].as_object_mut() {
        servers.remove(LEGACY_MCP_CLIENT_ID);
    }
    config["mcpServers"][MCP_CLIENT_ID] = serde_json::json!({
        "command": node_command,
        "args": managed_client::arguments(mcp_server_path),
        "env": env
    });
    Ok(config)
}

#[tauri::command]
fn update_antigravity_mcp_config(
    app: tauri::AppHandle,
    channel: ProjectChannel,
    mcp_server_path: String,
    tool_groups: String,
) -> Result<(), String> {
    let config_path = get_antigravity_config_path();
    let mcp_server_path = validate_mcp_server_path(&mcp_server_path)?
        .to_string_lossy()
        .to_string();
    let tool_groups = normalize_tool_groups(&tool_groups)?;

    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create Antigravity config directory: {}", e))?;
    }

    let before = client_setup_write::snapshot(&config_path)?;
    let config: serde_json::Value = if let Some(content) = before.as_deref() {
        if content.trim().is_empty() {
            serde_json::json!({})
        } else {
            serde_json::from_str(content).map_err(|e| {
                format!(
                    "Failed to parse Antigravity config; refusing to overwrite it: {}",
                    e
                )
            })?
        }
    } else {
        serde_json::json!({})
    };

    let (node_command, mcp_server_path) = managed_client::target(&app, &mcp_server_path)?;
    let config = build_antigravity_mcp_config(
        config,
        &channel,
        &node_command,
        &mcp_server_path,
        &tool_groups,
    )?;

    let mut config = unity_cli::augment_json(config, &channel.unity_project_path, false)?;
    if mcp_server_path.is_empty() {
        managed_settings_path::pin_json(&mut config, false, &managed_settings_path::current_for_client(&get_config_path(), &get_legacy_config_path())?)?;
    }
    let content = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Failed to serialize Antigravity config: {}", e))?;

    client_setup_write::commit(
        "Antigravity",
        &config_path,
        before.as_deref().map(str::as_bytes),
        &content,
    )
}

#[tauri::command]
fn remove_antigravity_mcp_config() -> Result<(), String> {
    let config_path = get_antigravity_config_path();
    remove_antigravity_mcp_config_at(&config_path, |path, before, after| {
        client_setup_write::commit("Antigravity", path, Some(before), after)
    })
}

fn remove_antigravity_mcp_config_at(
    config_path: &Path,
    publish: impl FnOnce(&Path, &[u8], &str) -> Result<(), String>,
) -> Result<(), String> {
    if !config_path.exists() {
        return Ok(());
    }

    let before = fs::read_to_string(config_path)
        .map_err(|e| format!("Failed to read Antigravity config: {}", e))?;
    if before.trim().is_empty() {
        return Ok(());
    }
    let mut config: serde_json::Value = serde_json::from_str(&before)
        .map_err(|e| format!("Failed to parse Antigravity config: {}", e))?;

    if !client_ownership::guard_json(&config, None, false)? {
        return Ok(());
    }

    if let Some(servers) = config.get_mut("mcpServers") {
        if let Some(obj) = servers.as_object_mut() {
            obj.remove(MCP_CLIENT_ID);
            obj.remove(LEGACY_MCP_CLIENT_ID);
        }
    }

    let content = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Failed to serialize Antigravity config: {}", e))?;

    publish(config_path, before.as_bytes(), &content)
}

/// Read the current OpenCode MCP configuration. OpenCode stores its config
/// as JSONC (JSON with comments) at `~/.config/opencode/opencode.jsonc`, so
/// we strip line comments before parsing.
#[tauri::command]
fn get_opencode_mcp_config() -> Result<serde_json::Value, String> {
    let config_path = get_opencode_config_path();
    if !config_path.exists() {
        return Ok(serde_json::json!({}));
    }
    let content = fs::read_to_string(&config_path)
        .map_err(|e| format!("Failed to read OpenCode config: {}", e))?;
    parse_opencode_config(&content)
}

fn parse_opencode_config(content: &str) -> Result<serde_json::Value, String> {
    jsonc::parse(content).map_err(|e| format!("Failed to parse OpenCode config: {}", e))
}
fn build_opencode_mcp_config(
    mut config: serde_json::Value,
    channel: &ProjectChannel,
    node_command: &str,
    mcp_server_path: &str,
    tool_groups: &str,
) -> Result<serde_json::Value, String> {
    client_ownership::guard_json(
        &config,
        Some(&serde_json::json!({"command":std::iter::once(node_command).chain(managed_client::arguments(mcp_server_path)).collect::<Vec<_>>()})),
        true,
    )
    .map_err(|error| format!("OpenCode: {error}"))?;
    if !config.is_object() {
        return Err("OpenCode config root must be a JSON object".to_string());
    }
    if config.get("mcp").is_none() {
        config["mcp"] = serde_json::json!({});
    } else if !config["mcp"].is_object() {
        return Err("OpenCode config 'mcp' must be a JSON object".to_string());
    }

    let mut environment = preserved_client_environment(&config, true)
        .map_err(|error| format!("OpenCode: {error}"))?;
    environment["UNITY_PROJECT_PATH"] = channel.unity_project_path.clone().into();
    environment[TOOL_GROUPS_ENV] = resolve_project_tool_groups(tool_groups, Path::new(&channel.unity_project_path))?.into();
    environment[client_ownership::OWNER_KEY] = client_ownership::OWNER.into();
    if let Some(scene) = &channel.scene_path {
        environment["UNITY_SCENE_PATH"] = serde_json::json!(scene);
    }

    if let Some(mcp) = config["mcp"].as_object_mut() {
        mcp.remove(LEGACY_MCP_CLIENT_ID);
    }
    config["mcp"][MCP_CLIENT_ID] = serde_json::json!({
        "type": "local",
        "command": std::iter::once(node_command).chain(managed_client::arguments(mcp_server_path)).collect::<Vec<_>>(),
        "enabled": true,
        "environment": environment,
    });
    Ok(config)
}

#[tauri::command]
fn update_opencode_mcp_config(
    app: tauri::AppHandle,
    channel: ProjectChannel,
    mcp_server_path: String,
    tool_groups: String,
) -> Result<(), String> {
    let config_path = get_opencode_config_path();
    let mcp_server_path = validate_mcp_server_path(&mcp_server_path)?
        .to_string_lossy()
        .to_string();
    let tool_groups = normalize_tool_groups(&tool_groups)?;

    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create OpenCode config directory: {}", e))?;
    }

    let before = client_setup_write::snapshot(&config_path)?;
    let content = before.as_deref().unwrap_or("{}");
    let existing = parse_opencode_config(content)?;

    let (node_command, mcp_server_path) = managed_client::target(&app, &mcp_server_path)?;
    let mut config = build_opencode_mcp_config(
        existing,
        &channel,
        &node_command,
        &mcp_server_path,
        &tool_groups,
    )?;
    if mcp_server_path.is_empty() {
        managed_settings_path::pin_json(&mut config, true, &managed_settings_path::current_for_client(&get_config_path(), &get_legacy_config_path())?)?;
    }
    let entry = config["mcp"][MCP_CLIENT_ID].clone();
    client_ownership::guard_json(&parse_opencode_config(content)?, Some(&entry), true)?;
    let content =
        jsonc::update_managed_entry(content, "mcp", MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID, &entry)
            .map_err(|e| format!("Failed to update OpenCode config: {}", e))?;
    let content = if unity_cli::mode()?.is_some() {
        let merged = unity_cli::augment_json(
            parse_opencode_config(&content)?,
            &channel.unity_project_path,
            true,
        )?;
        if let Some(entry) = merged["mcp"].get("creator-unity-cli") {
            jsonc::update_managed_entry(
                &content,
                "mcp",
                "creator-unity-cli",
                "creator-unity-cli",
                entry,
            )?
        } else {
            jsonc::remove_managed_entries(
                &content,
                "mcp",
                "creator-unity-cli",
                "creator-unity-cli",
            )?
        }
    } else {
        content
    };
    client_setup_write::commit(
        "OpenCode",
        &config_path,
        before.as_deref().map(str::as_bytes),
        &content,
    )
}

#[tauri::command]
fn remove_opencode_mcp_config() -> Result<(), String> {
    let config_path = get_opencode_config_path();
    remove_opencode_mcp_config_at(&config_path, |path, before, after| {
        client_setup_write::commit("OpenCode", path, Some(before), after)
    })
}

fn remove_opencode_mcp_config_at(
    config_path: &Path,
    publish: impl FnOnce(&Path, &[u8], &str) -> Result<(), String>,
) -> Result<(), String> {
    if !config_path.exists() {
        return Ok(());
    }
    let before = fs::read_to_string(config_path)
        .map_err(|e| format!("Failed to read OpenCode config: {}", e))?;
    if !client_ownership::guard_json(&parse_opencode_config(&before)?, None, true)? {
        return Ok(());
    }
    let content =
        jsonc::remove_managed_entries(&before, "mcp", MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID)
            .map_err(|e| format!("Failed to update OpenCode config: {}", e))?;
    publish(config_path, before.as_bytes(), &content)
}

fn remove_toml_table_block(content: &str, table_name: &str) -> Result<String, String> {
    let mut document = content
        .parse::<toml_edit::Document>()
        .map_err(|_| "Failed to parse Codex config; refusing to overwrite it.")?;
    let mut keys = table_name.split('.').peekable();
    let mut table: &mut dyn toml_edit::TableLike = document.as_table_mut();
    while let Some(key) = keys.next() {
        if keys.peek().is_none() {
            return if table.remove(key).is_some() {
                Ok(document.to_string())
            } else {
                Ok(content.to_owned())
            };
        }
        table = match table.get_mut(key) {
            Some(item) => item
                .as_table_like_mut()
                .ok_or("Codex config mcp_servers must be a TOML table.")?,
            None => return Ok(content.to_owned()),
        };
    }
    Ok(content.to_owned())
}

fn remove_client_mcp_tables(content: &str, client_id: &str) -> Result<String, String> {
    remove_toml_table_block(content, &format!("mcp_servers.{}", client_id))
}

fn escape_toml_string(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

/// Check if Unity extension is installed in a project
#[tauri::command]
fn check_unity_extension(unity_project_path: String) -> Result<bool, String> {
    let extension_path = unity_bridge_destination(Path::new(&unity_project_path));

    Ok(extension_path.exists())
}

fn unity_bridge_destination(project_path: &Path) -> PathBuf {
    project_path
        .join("Assets")
        .join("Editor")
        .join(UNITY_BRIDGE_FILE_NAME)
}

fn unity_bridge_logo_destination(project_path: &Path) -> PathBuf {
    project_path
        .join("Assets")
        .join("Editor")
        .join(UNITY_BRIDGE_LOGO_FILE_NAME)
}

fn files_match(source: &Path, destination: &Path) -> bool {
    fs::read(source)
        .and_then(|source_bytes| {
            fs::read(destination).map(|destination_bytes| source_bytes == destination_bytes)
        })
        .unwrap_or(false)
}

fn unity_extension_status(source: &Path, project_path: &Path) -> UnityExtensionStatus {
    let destination = unity_bridge_destination(project_path);
    let logo_source = source
        .parent()
        .map(|parent| parent.join(UNITY_BRIDGE_LOGO_FILE_NAME));
    let logo_destination = unity_bridge_logo_destination(project_path);
    let installed = destination.is_file();
    let current = installed
        && files_match(source, &destination)
        && logo_source
            .as_deref()
            .map(|logo| files_match(logo, &logo_destination))
            .unwrap_or(false);
    UnityExtensionStatus { installed, current }
}

fn bridge_payload(app: &tauri::AppHandle) -> Result<(Vec<u8>, Vec<u8>), String> {
    if let Some(root) = app.try_state::<hosted_payload::Root>() {
        return Ok((
            root.read_verified("unity-extension/Editor/BanterMCPBridge.cs")?,
            root.read_verified("unity-extension/Editor/CreatorWorksMCPLogo.png")?,
        ));
    }
    let root = resolve_mcp_root(app)?;
    Ok((
        fs::read(unity_bridge_path(&root)).map_err(|_| "Unity bridge source could not be read.")?,
        fs::read(unity_bridge_logo_path(&root))
            .map_err(|_| "Unity bridge logo could not be read.")?,
    ))
}

fn extension_status_bytes(bridge: &[u8], logo: &[u8], project: &Path) -> UnityExtensionStatus {
    let destination = unity_bridge_destination(project);
    let installed = destination.is_file();
    UnityExtensionStatus {
        installed,
        current: installed
            && fs::read(&destination).is_ok_and(|bytes| bytes == bridge)
            && fs::read(unity_bridge_logo_destination(project)).is_ok_and(|bytes| bytes == logo),
    }
}

#[tauri::command]
fn get_unity_extension_status(
    app: tauri::AppHandle,
    unity_project_path: String,
) -> Result<UnityExtensionStatus, String> {
    let (bridge, logo) = bridge_payload(&app)?;
    Ok(extension_status_bytes(
        &bridge,
        &logo,
        Path::new(&unity_project_path),
    ))
}

/// Install Unity extension to a project
#[tauri::command]
fn install_unity_extension(
    app: tauri::AppHandle,
    unity_project_path: String,
) -> Result<(), String> {
    let (bridge, logo) = bridge_payload(&app)?;

    let dest_dir = PathBuf::from(&unity_project_path)
        .join("Assets")
        .join("Editor");

    let dest = dest_dir.join(UNITY_BRIDGE_FILE_NAME);
    let logo_dest = dest_dir.join(UNITY_BRIDGE_LOGO_FILE_NAME);

    if !PathBuf::from(&unity_project_path).join("Assets").is_dir() {
        return Err(format!(
            "Not a Unity project (Assets folder not found): {}",
            unity_project_path
        ));
    }

    fs::create_dir_all(&dest_dir)
        .map_err(|e| format!("Failed to create Editor directory: {}", e))?;

    if dest.exists() {
        let backup_dir = PathBuf::from(&unity_project_path)
            .join(".bantworks-mcp")
            .join("backups");
        fs::create_dir_all(&backup_dir)
            .map_err(|e| format!("Failed to create bridge backup directory: {}", e))?;
        let backup = backup_dir.join(format!("BanterMCPBridge-{}.cs", uuid::Uuid::new_v4()));
        fs::copy(&dest, &backup)
            .map_err(|e| format!("Failed to back up existing Unity bridge: {}", e))?;
    }

    let temporary_dest = dest_dir.join(format!(".BanterMCPBridge-{}.tmp", uuid::Uuid::new_v4()));
    let temporary_logo_dest =
        dest_dir.join(format!(".CreatorWorksMCPLogo-{}.tmp", uuid::Uuid::new_v4()));
    fs::write(&temporary_dest, &bridge)
        .map_err(|e| format!("Failed to stage Unity bridge: {}", e))?;
    if let Err(error) = fs::write(&temporary_logo_dest, &logo) {
        let _ = fs::remove_file(&temporary_dest);
        return Err(format!("Failed to stage Unity bridge logo: {}", error));
    }
    publish_temporary_file(&temporary_logo_dest, &logo_dest).map_err(|e| {
        let _ = fs::remove_file(&temporary_dest);
        let _ = fs::remove_file(&temporary_logo_dest);
        format!("Failed to install Unity bridge logo: {}", e)
    })?;
    publish_temporary_file(&temporary_dest, &dest).map_err(|e| {
        let _ = fs::remove_file(&temporary_dest);
        format!("Failed to install Unity bridge: {}", e)
    })?;

    Ok(())
}

#[tauri::command]
fn update_configured_unity_extensions(
    app: tauri::AppHandle,
) -> Result<BridgeUpdateSummary, String> {
    let config = load_config(app.clone())?;
    let (bridge, logo) = bridge_payload(&app)?;
    let mut summary = BridgeUpdateSummary {
        checked: 0,
        updated: 0,
        current: 0,
        failed: Vec::new(),
    };
    let mut seen = HashSet::new();

    for channel in config.channels {
        let project_path = PathBuf::from(&channel.unity_project_path);
        if !is_valid_unity_project(&project_path) || !seen.insert(project_path_key(&project_path)) {
            continue;
        }

        summary.checked += 1;
        if extension_status_bytes(&bridge, &logo, &project_path).current {
            summary.current += 1;
            continue;
        }

        match install_unity_extension(app.clone(), channel.unity_project_path.clone()) {
            Ok(()) => summary.updated += 1,
            Err(error) => summary.failed.push(format!("{}: {}", channel.name, error)),
        }
    }

    Ok(summary)
}

/// Get the MCP root directory
#[tauri::command]
fn get_mcp_root(app: tauri::AppHandle) -> Result<String, String> {
    Ok(resolve_mcp_root(&app)?.to_string_lossy().to_string())
}

fn command_is_available(command: &str) -> bool {
    find_command_on_path(command).is_some()
}

#[cfg(test)]
fn codex_config_is_configured(content: &str) -> bool {
    client_config_status::toml_entries(content) == Ok(true)
}

fn client_statuses() -> Vec<ClientStatus> {
    use client_config_status::{from_file, json_entries, json_servers, toml_entries};
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let report = |id: &str,
                  name: &str,
                  detected,
                  path: PathBuf,
                  parse: fn(&str) -> Result<bool, ()>| {
        let checked = from_file(&path, parse);
        ClientStatus {
            #[cfg(feature = "linux-local-source")]
            local_connection: local_source::clients::status(id),
            id: id.into(), name: name.into(), detected, configured: checked == Ok(true),
            config_path: path.to_string_lossy().into_owned(), supported: true,
            issue: checked.err().map(|_| "Hub could not read this app's MCP settings. Check them in the app before making changes.".into()),
        }
    };
    vec![
        report(
            "codex",
            "Codex",
            home.join(".codex").is_dir() || command_is_available("codex"),
            get_codex_config_path(),
            toml_entries,
        ),
        report(
            "claude",
            "Claude Code",
            home.join(".claude").is_dir()
                || get_claude_config_path().is_file()
                || command_is_available("claude"),
            get_claude_config_path(),
            json_servers,
        ),
        desktop_status(),
        report(
            "antigravity",
            "Antigravity",
            home.join(".gemini").is_dir() || command_is_available("antigravity"),
            get_antigravity_config_path(),
            client_config_status::antigravity_servers,
        ),
        report(
            "opencode",
            "OpenCode",
            get_opencode_config_path().is_file() || command_is_available("opencode"),
            get_opencode_config_path(),
            |text| json_entries(&parse_opencode_config(text).map_err(|_| ())?, "mcp"),
        ),
    ]
}

fn desktop_status() -> ClientStatus {
    desktop_status_at(claude_desktop::path())
}

fn desktop_status_at(path: Result<PathBuf, String>) -> ClientStatus {
    let supported = path.is_ok();
    let detected = path
        .as_ref()
        .is_ok_and(|p| p.parent().is_some_and(Path::is_dir));
    let snapshot = path
        .as_ref()
        .map_err(Clone::clone)
        .and_then(|p| claude_desktop::read(p));
    let configured = snapshot
        .as_ref()
        .is_ok_and(|(_, config)| claude_desktop::owned(&config["mcpServers"][MCP_CLIENT_ID]));
    let issue = snapshot.err();
    ClientStatus {
        #[cfg(feature = "linux-local-source")]
        local_connection: path
            .as_ref()
            .ok()
            .map(|p| local_source::clients::status_at("Claude Desktop", p.clone(), client_migration::Format::Json))
            .unwrap_or("unknown"),
        id: "claudeDesktop".into(),
        name: "Claude Desktop".into(),
        detected,
        configured,
        supported,
        issue,
        config_path: path
            .ok()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
    }
}

fn sdk_version_from_json(
    manifest: &serde_json::Value,
    lock: &serde_json::Value,
    package_id: &str,
) -> Option<String> {
    lock.get("dependencies")
        .and_then(|dependencies| dependencies.get(package_id))
        .and_then(|entry| entry.get("version"))
        .and_then(|version| version.as_str())
        .or_else(|| {
            manifest
                .get("dependencies")
                .and_then(|dependencies| dependencies.get(package_id))
                .and_then(|version| version.as_str())
        })
        .map(str::to_string)
}

fn sdk_version_label(value: &str) -> String {
    let lower = value.to_ascii_lowercase();
    if lower.starts_with("http:")
        || lower.starts_with("https:")
        || lower.starts_with("git+")
        || value.contains(".git#")
    {
        return "Git".to_string();
    }
    if lower.starts_with("file:") {
        return "Local".to_string();
    }
    if value.len() > 32 {
        return "Custom".to_string();
    }
    value.to_string()
}

fn project_sdk_profile(project_path: &Path) -> SdkProfileStatus {
    const CREATOR_PACKAGE: &str = "com.sidequest.creator-sdk";
    const BANTER_PACKAGE: &str = "com.sidequest.banter";

    let unknown = |error: String| SdkProfileStatus {
        profile: "unknown".into(), label: "SDK unknown".into(),
        creator_sdk: false, legacy_banter: false, packages: Vec::new(),
        error: Some(error), recommended_tool_groups: None, creator_sdk_tested: None,
    };
    let metadata = |name: &str, required: bool| -> Result<serde_json::Value, String> {
        let path = project_path.join("Packages").join(name);
        let source = settings_backup::read_text(&path)
            .map_err(|_| format!("Could not read {name} safely. Check the project folder and try again."))?;
        match source {
            Some(source) => {
                // Unity package files are strict JSON; reject duplicate keys as well.
                serde_json::from_str::<serde_json::Value>(&source)
                    .map_err(|_| format!("Could not parse {name}. Check the project package metadata."))?;
                jsonc::parse_unambiguous(&source)
                    .map_err(|_| format!("Could not parse {name} unambiguously. Check the project package metadata."))
            }
            None if !required => Ok(serde_json::json!({})),
            None => Err(format!("{name} is missing. Check the selected Unity project.")),
        }
    };
    let manifest = match metadata("manifest.json", true) { Ok(v) => v, Err(e) => return unknown(e) };
    let lock = match metadata("packages-lock.json", false) { Ok(v) => v, Err(e) => return unknown(e) };
    for (document, name, locked) in [(&manifest, "manifest.json", false), (&lock, "packages-lock.json", true)] {
        if !document.is_object() || document.get("dependencies").is_some_and(|deps|
            !deps.is_object() || deps.as_object().is_some_and(|deps| deps.values().any(|value|
                if locked {
                    !value.is_object()
                        || value.get("version").is_some_and(|v| v.as_str().map_or(true, |v| v.trim().is_empty()))
                        || value.get("dependencies").is_some_and(|v| v.as_object().map_or(true, |deps|
                            deps.values().any(|v| v.as_str().map_or(true, |v| v.trim().is_empty()))))
                } else { value.as_str().map_or(true, |v| v.trim().is_empty()) }))) {
            return unknown(format!("Invalid dependencies in {name}. Check the project package metadata."));
        }
    }
    let direct_dependencies = manifest
        .get("dependencies")
        .and_then(|dependencies| dependencies.as_object());
    let locked_dependencies = lock
        .get("dependencies")
        .and_then(|dependencies| dependencies.as_object());
    for package in [CREATOR_PACKAGE, BANTER_PACKAGE] {
        if locked_dependencies.and_then(|deps| deps.get(package)).is_some_and(|entry|
            entry.get("version").and_then(|v| v.as_str()).map_or(true, |v| v.trim().is_empty())) {
            return unknown("Invalid SDK version in packages-lock.json. Let Unity resolve the packages, then check again.".into());
        }
    }
    // Only follow lock entries reachable from the current manifest. Removed SDKs
    // can linger in the lock until Unity resolves packages again.
    let mut reachable = std::collections::HashSet::new();
    let mut version_issue = None;
    let mut pending: Vec<(String, String)> = direct_dependencies.into_iter()
        .flat_map(|deps| deps.iter().map(|(id, version)|
            (id.clone(), version.as_str().unwrap_or_default().to_owned()))).collect();
    while let Some((package, requested)) = pending.pop() {
        let locked = locked_dependencies.and_then(|deps| deps.get(&package));
        if let (Ok(requested), Some(Ok(resolved))) = (
            semver::Version::parse(&requested),
            locked.and_then(|entry| entry.get("version")).and_then(|v| v.as_str()).map(semver::Version::parse),
        ) {
            // Unity may legitimately resolve a higher version shared by other
            // dependencies. A lower lock version cannot satisfy this request.
            if resolved < requested {
                version_issue = Some("Some installed package versions differ from their dependencies. Review this project in Setup / Repair before using Auto capabilities. Your project files and manual choices are unchanged.".to_string());
                continue;
            }
        }
        if !reachable.insert(package.clone()) { continue; }
        if let Some(deps) = locked
            .and_then(|entry| entry.get("dependencies")).and_then(|deps| deps.as_object()) {
            pending.extend(deps.iter().map(|(id, version)|
                (id.clone(), version.as_str().unwrap_or_default().to_owned())));
        }
    }
    // A package mismatch does not erase an SDK declared directly in the project.
    // Do not infer transitive SDKs through a mismatched parent, however.
    let has_package = |package_id: &str| reachable.contains(package_id)
        || direct_dependencies.is_some_and(|deps| deps.contains_key(package_id));

    let creator_sdk = has_package(CREATOR_PACKAGE);
    let legacy_banter = has_package(BANTER_PACKAGE);
    if !creator_sdk && !legacy_banter {
        if let Some(error) = version_issue { return unknown(error); }
    }
    let mut packages = Vec::new();
    if creator_sdk {
        packages.push(SdkPackageStatus {
            package_id: CREATOR_PACKAGE.to_string(),
            version: sdk_version_from_json(&manifest, &lock, CREATOR_PACKAGE),
        });
    }
    if legacy_banter {
        packages.push(SdkPackageStatus {
            package_id: BANTER_PACKAGE.to_string(),
            version: sdk_version_from_json(&manifest, &lock, BANTER_PACKAGE),
        });
    }

    let (profile, label) = match (creator_sdk, legacy_banter) {
        (true, true) => ("hybrid", "Hybrid Banter + Creator SDK".to_string()),
        (true, false) => {
            let version = packages
                .first()
                .and_then(|package| package.version.as_deref());
            (
                "creator",
                version.map_or_else(
                    || "Creator SDK".to_string(),
                    |value| format!("Creator SDK {}", sdk_version_label(value)),
                ),
            )
        }
        (false, true) => {
            let version = packages
                .first()
                .and_then(|package| package.version.as_deref());
            (
                "banter",
                version.map_or_else(
                    || "Banter SDK".to_string(),
                    |value| format!("Banter SDK {}", sdk_version_label(value)),
                ),
            )
        }
        (false, false) => ("none", "Unity only".to_string()),
    };

    // Exact releases with retained Hub/Unity qualification evidence, not a compatibility allowlist.
    let creator_sdk_tested = packages.iter().find(|p| p.package_id == CREATOR_PACKAGE)
        .map(|p| matches!(p.version.as_deref(), Some("4.0.14" | "4.0.22" | "4.0.25")));
    SdkProfileStatus {
        profile: profile.to_string(),
        label,
        creator_sdk,
        legacy_banter,
        packages,
        recommended_tool_groups: if version_issue.is_none() {
            capability_profiles::recommended(profile).map(str::to_owned)
        } else { None },
        error: version_issue,
        creator_sdk_tested,
    }
}

fn resolve_project_tool_groups(value: &str, project: &Path) -> Result<String, String> {
    let selection = normalize_tool_groups(value)?;
    if selection != "auto" { return Ok(selection); }
    if !is_valid_unity_project(project) {
        return Err("Auto capabilities need a valid Unity project. Check the project or choose a manual profile; client settings were not changed.".into());
    }
    let profile = project_sdk_profile(project);
    profile.recommended_tool_groups.ok_or_else(||
        "Auto capabilities could not verify this project's SDK. Check the connection again or choose a manual profile; client settings were not changed.".into())
}

#[tauri::command]
fn get_project_sdk_profile(unity_project_path: String) -> SdkProfileStatus {
    project_sdk_profile(Path::new(&unity_project_path))
}

fn editor_heartbeat_status(state_dir: &Path, now_ms: u64) -> &'static str {
    let timestamp = |name: &str, key: &str| -> Option<u64> {
        use std::io::Read;
        let path = state_dir.join(name);
        settings_backup::reject_links(&path).ok()?;
        let mut options = settings_backup::protected_options();
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE};
            // Unity atomically replaces heartbeat files while Hub is reading them.
            options.share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE);
        }
        let file = options.open(path).ok()?;
        if !file.metadata().ok()?.is_file() { return None; }
        let mut bytes = Vec::new();
        file.take(65_537).read_to_end(&mut bytes).ok()?;
        if bytes.len() > 65_536 { return None; }
        serde_json::from_slice::<serde_json::Value>(&bytes).ok()?.get(key)?.as_u64()
    };
    match timestamp("project-instance.json", "updatedAt").or_else(|| timestamp("editor-state.json", "timestamp")) {
        Some(0) | None => "missing",
        Some(ms) if now_ms.checked_sub(ms).is_some_and(|age| age <= 10_000) => "fresh",
        Some(_) => "stale",
    }
}

#[test]
fn project_heartbeat_uses_editor_timestamps_not_copied_files() {
    let dir = tempfile::tempdir().unwrap();
    let state = dir.path();
    let now = 50_000;
    fs::write(state.join("scene-hierarchy.json"), "{}").unwrap();
    assert_eq!(editor_heartbeat_status(state, now), "missing");
    fs::write(state.join("editor-state.json"), r#"{"timestamp":40000}"#).unwrap();
    assert_eq!(editor_heartbeat_status(state, now), "fresh");
    for value in [39_999, 50_001] {
        fs::write(state.join("project-instance.json"), format!("{{\"updatedAt\":{value}}}")).unwrap();
        assert_eq!(editor_heartbeat_status(state, now), "stale");
    }
    fs::write(state.join("project-instance.json"), r#"{"updatedAt":50000}"#).unwrap();
    assert_eq!(editor_heartbeat_status(state, now), "fresh");
}

fn project_setup_status(source_bridge: Option<&Path>, project_path: &Path) -> ProjectSetupStatus {
    let valid = is_valid_unity_project(project_path);
    let extension = source_bridge
        .map(|source| unity_extension_status(source, project_path))
        .unwrap_or(UnityExtensionStatus {
            installed: unity_bridge_destination(project_path).is_file(),
            current: false,
        });
    let state_dir = project_path.join(".bantworks-mcp").join("state");
    let now_ms = SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    let state_status = editor_heartbeat_status(&state_dir, now_ms);

    let (claude_project_entry, claude_project_route) = if valid {
        client_config_status::project_claude_setup(project_path)
    } else { ("unchecked", "unknown") };
    ProjectSetupStatus {
        valid,
        bridge_installed: extension.installed,
        bridge_current: extension.current,
        state_status: state_status.to_string(),
        claude_project_entry,
        claude_project_route,
        sdk_profile: project_sdk_profile(project_path),
    }
}

#[tauri::command]
fn get_onboarding_status(
    app: tauri::AppHandle,
    unity_project_path: Option<String>,
) -> OnboardingStatus {
    let hosted = app.try_state::<hosted_payload::Root>().is_some();
    let source_bridge = if hosted {
        None
    } else {
        resolve_mcp_root(&app)
            .ok()
            .map(|root| unity_bridge_path(&root))
    };
    let snapshots = if hosted {
        bridge_payload(&app).ok()
    } else {
        None
    };
    let runtime = match resolve_node_command(&app) {
        Ok((command, bundled)) => RuntimeStatus {
            ready: true,
            bundled,
            command: Some(command.to_string_lossy().to_string()),
            version: if bundled {
                "Node.js 24 LTS".to_string()
            } else {
                "System Node.js".to_string()
            },
        },
        Err(_) => RuntimeStatus {
            ready: false,
            bundled: false,
            command: None,
            version: "Unavailable".to_string(),
        },
    };

    OnboardingStatus {
        runtime,
        managed_routing: app.try_state::<managed_client::ManagedClient>().is_some(),
        clients: client_statuses(),
        unity_cli: unity_cli::status(unity_project_path.as_deref()),
        project: unity_project_path
            .filter(|path| !path.trim().is_empty())
            .map(|path| {
                let mut status = project_setup_status(source_bridge.as_deref(), Path::new(&path));
                if let Some((bridge, logo)) = &snapshots {
                    status.bridge_current =
                        extension_status_bytes(bridge, logo, Path::new(&path)).current;
                }
                status
            }),
    }
}

const DESKTOP_OPENED_DURING_SETUP: &str = "Claude Desktop was opened during setup. Its settings were not changed, but earlier steps were completed. Quit it fully, then run setup again.";

fn map_desktop_open_during_setup(error: String) -> String {
    if error == claude_desktop::RUNNING || error == claude_desktop::UNCERTAIN_RUNNING {
        DESKTOP_OPENED_DURING_SETUP.into()
    } else {
        error
    }
}

#[tauri::command]
// Keep the existing named frontend command arguments unchanged.
#[allow(clippy::too_many_arguments)]
fn one_click_setup(
    app: tauri::AppHandle,
    unity_project_path: String,
    configure_codex: bool,
    configure_claude: bool,
    configure_antigravity: bool,
    configure_opencode: bool,
    tool_groups: String,
    enable_custom_scripts: bool,
    configure_claude_desktop: Option<bool>,
    configure_unity_cli: Option<bool>,
    unity_cli_consent: Option<String>,
    reviewed_backups: Option<Vec<PathBuf>>,
) -> Result<SetupResult, String> {
    let candidate = channel_for_project(Path::new(&unity_project_path))?;
    let selection = normalize_tool_groups(&tool_groups)?;
    let tool_groups = resolve_project_tool_groups(&selection, Path::new(&candidate.unity_project_path))?;
    let physical_server = default_mcp_server_path(&app)?
        .to_string_lossy()
        .into_owned();
    let (runtime_command, mcp_server_path) = managed_client::target(&app, &physical_server)?;

    let configure_desktop = configure_claude_desktop.unwrap_or(false);
    if !(configure_codex
        || configure_claude
        || configure_antigravity
        || configure_opencode
        || configure_desktop)
    {
        return Err("Choose at least one AI client. Nothing was changed.".into());
    }
    let previous_cli = unity_cli::mode()?;
    unity_cli::require_consent(configure_unity_cli, unity_cli_consent.as_deref())?;
    let cli_mode = configure_unity_cli.or(previous_cli);
    let cli_entry = if configure_unity_cli == Some(true) {
        Some(unity_cli::entry(&candidate.unity_project_path)?)
    } else if cli_mode == Some(true) {
        unity_cli::optional_entry(&candidate.unity_project_path)
    } else {
        None
    };
    // Validate every selected client before saving settings or touching the project.
    if configure_codex {
        let path = get_codex_config_path();
        let existing = settings_backup::read_text(&path)?.unwrap_or_default();
        let built = build_codex_mcp_config(
            &existing,
            &candidate,
            &runtime_command,
            &mcp_server_path,
            &tool_groups,
        )?;
        if cli_mode.is_some() {
            unity_cli::merge_toml(&built, cli_entry.clone())?;
        }
    }
    if configure_claude {
        settings_backup::read_text(&get_claude_config_path())?;
        let built = build_claude_mcp_config(
            get_claude_mcp_config()?,
            &candidate,
            &runtime_command,
            &mcp_server_path,
            &tool_groups,
        )?;
        if cli_mode.is_some() {
            unity_cli::merge_json(built, cli_entry.clone(), false)?;
        }
    }
    if configure_antigravity {
        settings_backup::read_text(&get_antigravity_config_path())?;
        let built = build_antigravity_mcp_config(
            get_antigravity_mcp_config()?,
            &candidate,
            &runtime_command,
            &mcp_server_path,
            &tool_groups,
        )?;
        if cli_mode.is_some() {
            unity_cli::merge_json(built, cli_entry.clone(), false)?;
        }
    }
    if configure_desktop {
        let path = claude_desktop::path()?;
        if !path.parent().is_some_and(Path::is_dir) {
            return Err("Install and open Claude Desktop once, then check again.".into());
        }
        claude_desktop::require_not_running(&path)?;
        let (_, existing) = claude_desktop::read(&path)?;
        let built = merge_desktop_entry(
            existing,
            desktop_entry(&app, &candidate, &physical_server, &tool_groups)?,
        )?;
        if cli_mode.is_some() {
            unity_cli::merge_json(built, cli_entry.clone(), false)?;
        }
    }
    if configure_opencode {
        let existing = get_opencode_mcp_config()?;
        let built = build_opencode_mcp_config(
            existing,
            &candidate,
            &runtime_command,
            &mcp_server_path,
            &tool_groups,
        )?;
        if cli_mode.is_some() {
            unity_cli::merge_json(built, cli_entry, true)?;
        }
    }

    let (mut config, settings_operation) = hosted_commands::product_settings::load_operation(&app)?;
    let key = project_path_key(Path::new(&candidate.unity_project_path));
    let channel = if let Some(existing) = config
        .channels
        .iter_mut()
        .find(|channel| project_path_key(Path::new(&channel.unity_project_path)) == key)
    {
        existing.enabled = true;
        existing.clone()
    } else {
        config.channels.push(candidate.clone());
        candidate
    };

    config.active_channel_id = Some(channel.id.clone());
    config.mcp_server_path = physical_server.clone();
    config.auto_start = true;
    config.enable_custom_scripts = enable_custom_scripts;
    config.tool_groups = selection;
    if let Some(enabled) = configure_unity_cli {
        config
            .extra
            .insert("unity_cli_enabled".into(), serde_json::json!(enabled));
        if enabled {
            config.extra.insert(
                "unity_cli_consent_version".into(),
                serde_json::json!(unity_cli::CONSENT),
            );
        }
    }
    let allow_all_tests = config.allow_all_tests;
    let product_settings_report = hosted_commands::product_settings::save_operation(
        config,
        settings_operation,
        reviewed_backups.as_deref(),
    )?;

    install_unity_extension(app.clone(), channel.unity_project_path.clone())?;
    set_unity_custom_scripts(channel.unity_project_path.clone(), enable_custom_scripts)?;
    set_unity_allow_all_tests(channel.unity_project_path.clone(), allow_all_tests)?;

    if configure_codex {
        update_codex_mcp_config(
            app.clone(),
            channel.clone(),
            physical_server.clone(),
            tool_groups.clone(),
        )?;
    }
    if configure_claude {
        update_claude_mcp_config(
            app.clone(),
            channel.clone(),
            physical_server.clone(),
            tool_groups.clone(),
        )?;
    }
    if configure_antigravity {
        update_antigravity_mcp_config(
            app.clone(),
            channel.clone(),
            physical_server.clone(),
            tool_groups.clone(),
        )?;
    }
    if configure_desktop {
        update_claude_desktop_mcp_config(
            app.clone(),
            channel.clone(),
            physical_server.clone(),
            tool_groups.clone(),
        )
        .map_err(map_desktop_open_during_setup)?;
    }
    if configure_opencode {
        update_opencode_mcp_config(app, channel.clone(), physical_server, tool_groups)?;
    }

    Ok(SetupResult {
        channel,
        bridge_installed: true,
        codex_configured: configure_codex,
        claude_configured: configure_claude,
        claude_desktop_configured: configure_desktop,
        antigravity_configured: configure_antigravity,
        opencode_configured: configure_opencode,
        runtime_command,
        product_settings_report,
    })
}

#[tauri::command]
fn begin_ui_operation() -> Result<u32, &'static str> {
    lifecycle::LIFECYCLE.begin_workflow()
}

#[tauri::command]
fn review_existing_client_connection(
    app: tauri::AppHandle,
    client: String,
) -> Result<serde_json::Value, String> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    if !settings_review_admission::enabled() {
        return Err(
            "Reviewed connection migration requires an admitted writable built-in Hub build."
                .into(),
        );
    }
    let (name, path, format) = client_target(&client)?;
    if client == "claudeDesktop" {
        claude_desktop::require_not_running(&path)?;
    }
    let (node, bundled) = resolve_node_command(&app)?;
    if !bundled {
        return Err("A verified private runtime is required. No client was changed.".into());
    }
    let server = default_mcp_server_path(&app)?;
    let settings_review = if app.try_state::<managed_client::ManagedClient>().is_some() {
        Some(managed_settings_path::Review::prepare_current(&get_config_path(), &get_legacy_config_path())?)
    } else { None };
    let plan = if let Some(managed) = app.try_state::<managed_client::ManagedClient>() {
        client_migration::Plan::review_router_with_config(name, &path, format, &managed.0.command, &settings_review.as_ref().unwrap().path()?)
    } else {
        client_migration::Plan::review(name, &path, format, &node, &server)
    };
    let Some(plan) = plan.map_err(|error| format!("{name}: {error}"))? else {
        return Ok(serde_json::json!({"client":client,"status":"unchanged"}));
    };
    let target_description = if let Some(managed) = app.try_state::<managed_client::ManagedClient>()
    {
        format!(
            "Managed router: {}\nArguments: none. Signed activation selects the retained runtime.",
            managed.0.command.display()
        )
    } else {
        format!(
            "New Node: {}\nNew server: {}",
            node.display(),
            server.display()
        )
    };
    let approved = {
        let review = &plan;
        app.dialog().message(format!(
            "Move this existing {} connection to the running Hub's managed runtime?\n\nSettings: {}\nOld command: {}\nOld server: {}\n\n{}\n\nExisting project (kept): {}\n\nIts publisher is not verified by its name or ownership marker. Continue only if this is your Creator Works connection. An exact local backup is kept. Other servers, project selection and client options are preserved. No old app is uninstalled and no client or Unity process is stopped.",
            review.client, path.display(), review.old_node, review.old_server, target_description, review.project.as_deref().unwrap_or("Not specified")
        )).title("Review existing MCP connection").kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom("Move connection".into(), "Keep existing".into())).blocking_show()
    };
    if !approved {
        return Ok(serde_json::json!({"client":client,"status":"cancelled"}));
    }
    if client == "claudeDesktop" {
        claude_desktop::require_not_running(&path)?;
    }
    if let Some(review) = settings_review { review.publish()?; }
    let backup = plan.apply(|_| true).map_err(|error| format!("{name}: {error}"))?;
    Ok(match backup {
        Some(path) => serde_json::json!({"client":client,"status":"migrated","backupPath":path}),
        None => serde_json::json!({"client":client,"status":"cancelled"}),
    })
}

fn client_target(
    client: &str,
) -> Result<(&'static str, PathBuf, client_migration::Format), String> {
    use client_migration::Format;
    Ok(match client {
        "codex" => ("Codex", get_codex_config_path(), Format::Codex),
        "claude" => ("Claude Code", get_claude_config_path(), Format::Json),
        "claudeDesktop" => ("Claude Desktop", claude_desktop::path()?, Format::Json),
        "antigravity" => ("Antigravity", get_antigravity_config_path(), Format::Json),
        "opencode" => ("OpenCode", get_opencode_config_path(), Format::OpenCode),
        _ => return Err("Unknown client. Nothing was changed.".into()),
    })
}

#[tauri::command]
fn review_existing_client_connections(
    app: tauri::AppHandle,
    clients: Vec<String>,
) -> Result<serde_json::Value, String> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    if !settings_review_admission::enabled() {
        return Err("Managed batch migration is not available in this app.".into());
    }
    if clients.is_empty()
        || clients.len() > 5
        || clients
            .iter()
            .enumerate()
            .any(|(index, id)| clients[..index].contains(id))
    {
        return Err("Select distinct supported clients. No settings were changed.".into());
    }
    let managed = app
        .try_state::<managed_client::ManagedClient>()
        .ok_or("A verified managed router is required for batch migration.")?;
    let settings_review = managed_settings_path::Review::prepare_current(&get_config_path(), &get_legacy_config_path())?;
    let settings_path = settings_review.path()?;
    let mut plans = Vec::new();
    for client in &clients {
        let (name, path, format) = client_target(client)?;
        if client == "claudeDesktop" {
            claude_desktop::require_not_running(&path)?;
        }
        client_recovery_ui::require_no_pending_adjacent(&path)?;
        if let Some(plan) =
            client_migration::Plan::review_router_with_config(name, &path, format, &managed.0.command, &settings_path)?
        {
            plans.push(plan);
        }
    }
    if plans.is_empty() {
        return Ok(serde_json::json!({"status":"unchanged", "count":0}));
    }
    let approved = {
            let details = plans
                .iter()
                .map(|plan| {
                    format!(
                        "{}\nOld command: {}\nOld server: {}\nProject kept: {}",
                        plan.client,
                        plan.old_node,
                        plan.old_server,
                        plan.project.as_deref().unwrap_or("Not specified")
                    )
                })
                .collect::<Vec<_>>()
                .join("\n\n");
            app.dialog().message(format!("Move these existing connections to Creator Hub?\n\n{details}\n\nManaged router: {}\nArguments: none. Signed activation selects the retained runtime.\n\nNames and ownership markers are not publisher verification. Continue only for your Creator Works connections. Exact local before/after images and backups are retained. Client options, other servers and selected projects are preserved. Interrupted changes require recovery review; no blind rollback is attempted. No app is uninstalled or stopped.", managed.0.command.display()))
            .title("Review existing MCP connections").kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom("Move selected connections".into(), "Keep existing".into())).blocking_show()
    };
    if !approved {
        return Ok(serde_json::json!({"status":"cancelled", "count":0}));
    }
    if clients.iter().any(|client| client == "claudeDesktop") {
        claude_desktop::require_not_running(&claude_desktop::path()?)?;
    }
    settings_review.publish()?;
    let report = client_migration::Plan::apply_reviewed(&plans, &client_recovery_ui::prepare_central_root()?, |_| true)?;
    match report {
        None => Ok(serde_json::json!({"status":"cancelled", "count":0})),
        Some(report) if report.completed => Ok(serde_json::json!({"status":"migrated", "count":report.files.len(), "journal":report.journal})),
        Some(report) => Err(format!("Migration stopped for recovery review at {}. All retained files were kept; no automatic retry or restoration.", report.journal.display())),
    }
}

#[tauri::command]
fn finish_ui_operation(id: u32) -> Result<(), &'static str> {
    lifecycle::LIFECYCLE.finish_workflow(id)
}

fn apply_convergence_clients(
    app: &tauri::AppHandle,
    consent: &service::ConvergenceConsent,
) -> Result<serde_json::Value, String> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    if !settings_review_admission::enabled() || !integration_context::active() {
        return Err("Native convergence requires an admitted internal MCP service.".into());
    }
    consent.recheck_clients()?;
    let managed = app
        .try_state::<managed_client::ManagedClient>()
        .ok_or("The signed MCP router is unavailable.")?;
    let settings_review = managed_settings_path::Review::prepare_current(&get_config_path(), &get_legacy_config_path())?;
    let settings_path = settings_review.path()?;
    let mut plans = Vec::new();
    let mut unverified = Vec::new();
    for id in [
        "codex",
        "claude",
        "claudeDesktop",
        "antigravity",
        "opencode",
    ] {
        let (name, path, format) = client_target(id)?;
        client_recovery_ui::require_no_pending_adjacent(&path)?;
        if let Some(plan) =
            client_migration::Plan::review_router_with_config(name, &path, format, &managed.0.command, &settings_path)?
        {
            if id == "claudeDesktop" {
                claude_desktop::require_not_running(&path)?;
            }
            let verified_router = plan.old_server.is_empty()
                && creator_hub_mcp_router::Store::verify_retained_router_command(Path::new(&plan.old_node)).is_ok();
            if !verified_router && !hosted_commands::product_settings::verified_previous_connection(
                Path::new(&plan.old_node),
                Path::new(&plan.old_server),
            )? {
                unverified.push(format!(
                    "{}\nCommand: {}\nServer: {}\nProject kept: {}",
                    plan.client,
                    plan.old_node,
                    plan.old_server,
                    plan.project.as_deref().unwrap_or("Not specified")
                ));
            }
            plans.push(plan);
        }
    }
    if plans.is_empty() {
        return Ok(serde_json::json!({"status":"unchanged", "count":0}));
    }
    if !unverified.is_empty() && !app.dialog().message(format!(
        "These existing connections could not be publisher-verified:\n\n{}\n\nMove them to the verified Hub router at {}? Names and ownership markers are not proof. Continue only for your Creator Works connections. Exact backups, client options and other servers are kept. Cancel stops migration before changing any of these clients.",
        unverified.join("\n\n"), managed.0.command.display()
    )).title("Review unverified MCP connections").kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Move reviewed connections".into(), "Keep existing".into())).blocking_show()
    {
        return Err("Unverified connection review was cancelled. Client settings and old apps were kept.".into());
    }
    // The original snapshots include missing/no-op clients, not just changed entries.
    if plans.iter().any(|plan| plan.client == "Claude Desktop") {
        claude_desktop::require_not_running(&claude_desktop::path()?)?;
    }
    service::recheck_convergence_owner(app)?;
    consent.recheck_clients()?;
    apply_convergence_client_plans(&plans, &client_recovery_ui::prepare_central_root()?, || {
        consent.recheck_imported_settings()?;
        settings_review.publish()
    })
}

fn apply_convergence_client_plans(
    plans: &[client_migration::Plan],
    journal_root: &Path,
    recheck_settings: impl FnOnce() -> Result<(), String>,
) -> Result<serde_json::Value, String> {
    // This runs after any exception dialog and before preparation creates client
    // backups or write intents. It checks imported MCP settings, not client
    // before-images that our own transaction is about to change.
    recheck_settings()?;
    let report = client_migration::Plan::apply_reviewed(plans, journal_root, |_| true)?
        .ok_or("Native connection migration did not return an outcome.")?;
    if !report.completed {
        return Err(format!(
            "Client migration needs recovery review at {}. No automatic retry or restoration.",
            report.journal.display()
        ));
    }
    Ok(serde_json::json!({"status":"migrated", "count":report.files.len()}))
}

pub fn run() {
    if let Some(code) = hub::handle_entry(&env::args_os().skip(1).collect::<Vec<_>>()) {
        std::process::exit(code);
    }
    if hub::entry_mode(&env::args_os().skip(1).collect::<Vec<_>>()) == hub::EntryMode::PreviewHost {
        if let Err(error) = hosted::run() {
            eprintln!("Hosted MCP stopped: {error}");
            std::process::exit(1);
        }
        return;
    }

    if option_env!("CREATOR_HUB_INTERNAL_MODULE") == Some("1") {
        eprintln!("This is an internal Creator Hub module. Open MCP from Creator Hub.");
        std::process::exit(2);
    }

    // Reserve settings ownership before a writable UI can load/migrate config.
    // Metadata and the read-only hosted entry above do not create lock files.
    #[cfg(windows)]
    let _gui_owner = match gui_owner::GuiWriteOwner::current_user() {
        Ok(owner) => owner,
        Err(error) => {
            let code = if error == gui_owner::OwnershipError::Busy {
                10
            } else {
                11
            };
            gui_owner::show_blocked(error);
            std::process::exit(code);
        }
    };
    #[cfg(unix)]
    let gui_owner = gui_owner::GuiWriteOwner::current_user();

    // Linux-only: work around WebKitGTK failures on Wayland sessions and
    // certain GPU drivers where the DMA-BUF renderer can't allocate a
    // backing buffer for the WebView ("Failed to create GBM buffer of size
    // 900x700: Invalid argument"). Falling back to the CPU renderer keeps
    // the launcher functional on CachyOS / Arch and similar hosts without
    // hurting visual quality on systems where DMA-BUF works correctly.
    #[cfg(target_os = "linux")]
    {
        if env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
        // Honour an explicit GDK_BACKEND override (e.g. GDK_BACKEND=x11) but
        // do not force one — Wayland is the default on modern distros and
        // works on most systems once DMA-BUF is disabled.
    }

    tauri::Builder::default()
        .manage(community::Community::default())
        .manage(community_project::ProjectImports::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(move |app| {
            #[cfg(unix)]
            match gui_owner {
                Ok(owner) => {
                    if !app.manage(owner) {
                        return Err(std::io::Error::other(
                            "MCP settings ownership already exists.",
                        )
                        .into());
                    }
                }
                Err(error) => {
                    gui_owner::show_blocked(app.handle(), &error);
                    return Err(
                        std::io::Error::other(gui_owner::blocked_message(&error)).into()
                    );
                }
            }
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                lifecycle::LIFECYCLE.attach_window(window.hwnd()?.0 as usize);
            }
            #[cfg(not(windows))]
            let _ = app;
            Ok(())
        })
        .on_window_event(lifecycle::window_event)
        .invoke_handler(|invoke| {
            #[cfg(unix)]
            if !invoke
                .message
                .webview_ref()
                .try_state::<gui_owner::GuiWriteOwner>()
                .is_some_and(|owner| owner.ensure_current().is_ok())
            {
                invoke.resolver.reject("MCP settings ownership changed or is unavailable. Close this window before trying again. No new command was started.");
                return true;
            }
            let Ok(_command) = lifecycle::LIFECYCLE.command() else {
                invoke
                    .resolver
                    .reject("Launcher is closing or lifecycle state is unavailable");
                return true;
            };
            if let Some(error) = plugins_retirement::command_error(invoke.message.command()) {
                invoke.resolver.reject(error);
                return true;
            }
            // Synchronous handlers retain this dispatch guard. Community async
            // adapters retain their own guards inside each blocking worker.
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                plugins_retirement::open_plugins_website,
                community_api::community_catalogue,
                community_api::open_community_link,
                community_api::download_community_package,
                community_api::community_transfer_status,
                community_api::cancel_community_transfer,
                community_api::community_projects,
                community_api::choose_community_project,
                community_api::install_community_menu,
                community_api::queue_community_import,
                community_api::community_import_status,
                begin_ui_operation,
                finish_ui_operation,
                load_config,
                save_config,
                add_channel,
                add_project,
                validate_unity_scene,
                discover_unity_projects,
                get_claude_mcp_config,
                update_claude_mcp_config,
                update_claude_desktop_mcp_config,
                remove_claude_desktop_mcp_config,
                remove_claude_mcp_config,
                update_codex_mcp_config,
                remove_codex_mcp_config,
                get_antigravity_mcp_config,
                update_antigravity_mcp_config,
                remove_antigravity_mcp_config,
                get_opencode_mcp_config,
                update_opencode_mcp_config,
                remove_opencode_mcp_config,
                check_unity_extension,
                get_unity_extension_status,
                get_project_sdk_profile,
                install_unity_extension,
                update_configured_unity_extensions,
                get_mcp_root,
                set_unity_custom_scripts,
                set_unity_allow_all_tests,
                get_onboarding_status,
                get_project_feedback_settings,
                set_project_feedback_settings,
                one_click_setup,
                review_existing_client_connection,
                review_existing_client_connections,
                client_recovery_ui::pending_client_recovery,
                client_recovery_ui::recover_client_connection,
            ];
            handler(invoke)
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(lifecycle::run_event);
}

fn update_unity_launcher_settings<F>(unity_project_path: &str, update: F) -> Result<(), String>
where
    F: FnOnce(&mut serde_json::Value),
{
    update_unity_launcher_settings_using(unity_project_path, update, |path, before, after| {
        hosted_commands::product_settings::commit_document(
            "MCP project launcher settings",
            path,
            before,
            after,
        )
    })
}

fn update_unity_launcher_settings_using<F>(
    unity_project_path: &str,
    update: F,
    publish: impl FnOnce(&Path, Option<&[u8]>, &str) -> Result<(), String>,
) -> Result<(), String>
where
    F: FnOnce(&mut serde_json::Value),
{
    let state_dir = PathBuf::from(unity_project_path)
        .join(".bantworks-mcp")
        .join("state");

    fs::create_dir_all(&state_dir)
        .map_err(|e| format!("Failed to create MCP state directory: {}", e))?;

    let settings_path = state_dir.join("launcher-settings.json");
    let before = client_setup_write::snapshot(&settings_path)?;

    let mut settings: serde_json::Value = if let Some(content) = &before {
        serde_json::from_str(content)
            .map_err(|e| format!("Invalid launcher settings; preserving existing file: {}", e))?
    } else {
        serde_json::json!({})
    };

    if !settings.is_object() {
        return Err(
            "Launcher settings must be a JSON object; preserving existing file".to_string(),
        );
    }
    update(&mut settings);

    let content = serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("Failed to serialize settings: {}", e))?;

    publish(
        &settings_path,
        before.as_deref().map(str::as_bytes),
        &content,
    )?;

    Ok(())
}

/// Set the custom scripts preference in Unity project's MCP state
/// This writes to the project runtime state folder which the Unity extension reads
#[tauri::command]
fn set_unity_custom_scripts(unity_project_path: String, enabled: bool) -> Result<(), String> {
    update_unity_launcher_settings(&unity_project_path, |settings| {
        settings["enableCustomScripts"] = serde_json::json!(enabled);
    })
}

/// Set the allow all tests preference in Unity project's MCP state
/// This writes to the project runtime state folder which the Unity extension reads
#[tauri::command]
fn set_unity_allow_all_tests(unity_project_path: String, enabled: bool) -> Result<(), String> {
    update_unity_launcher_settings(&unity_project_path, |settings| {
        settings["allowAllTests"] = serde_json::json!(enabled);
    })
}

#[tauri::command]
fn get_project_feedback_settings(unity_project_path: String) -> Result<serde_json::Value, String> {
    feedback::read(&unity_project_path)
}

#[tauri::command]
fn set_project_feedback_settings(
    unity_project_path: String,
    enabled: bool,
    usage_check_ins: bool,
) -> Result<serde_json::Value, String> {
    feedback::write(&unity_project_path, enabled, usage_check_ins)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launcher_and_channel_settings_round_trip_unknown_fields() {
        let original = serde_json::json!({
            "channels": [{ "id": "one", "name": "Keep", "unity_project_path": "/fixture/project",
                "scene_path": null, "enabled": true, "futureChannelSetting": { "keep": [1, 2] } }],
            "active_channel_id": "one", "mcp_server_path": "/fixture/server.mjs", "auto_start": false,
            "futureLauncherSetting": { "keep": [true, "value"] }
        });
        let mut config: LauncherConfig = serde_json::from_value(original.clone()).unwrap();
        config.auto_start = true;
        config.channels[0].name = "Changed intentionally".into();
        let saved = serde_json::to_value(config).unwrap();
        assert_eq!(
            saved["futureLauncherSetting"],
            original["futureLauncherSetting"]
        );
        assert_eq!(
            saved["channels"][0]["futureChannelSetting"],
            original["channels"][0]["futureChannelSetting"]
        );
        assert_eq!(saved["auto_start"], true);
        assert_eq!(saved["channels"][0]["name"], "Changed intentionally");
    }

    #[test]
    fn builtin_config_reads_preserve_existing_and_legacy_files_without_migration() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("current/launcher-config.json");
        let legacy = root.path().join("legacy/launcher-config.json");
        let original = br#"{ "channels":[], "active_channel_id":null, "mcp_server_path":"C:/old/banter-mcp.mjs", "auto_start":false, "tool_groups":"full", "unknown":"retain" }"#;
        std::fs::create_dir(legacy.parent().unwrap()).unwrap();
        std::fs::write(&legacy, original).unwrap();
        let loaded = load_builtin_config(&current, &legacy, || {
            panic!("Saved configuration must not resolve a replacement runtime")
        })
        .unwrap();
        assert_eq!(loaded.mcp_server_path, "C:/old/banter-mcp.mjs");
        assert_eq!(std::fs::read(&legacy).unwrap(), original);
        assert!(!current.parent().unwrap().exists());
        std::fs::create_dir(current.parent().unwrap()).unwrap();
        std::fs::write(&current, original).unwrap();
        load_builtin_config(&current, &legacy, || panic!("No implicit migration")).unwrap();
        assert_eq!(std::fs::read(&current).unwrap(), original);
        assert_eq!(std::fs::read(&legacy).unwrap(), original);
    }

    #[test]
    fn builtin_config_defaults_and_invalid_settings_never_create_or_repair_files() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("current/launcher-config.json");
        let legacy = root.path().join("legacy/launcher-config.json");
        let config = load_builtin_config(&current, &legacy, || {
            Ok(PathBuf::from("/verified/server.mjs"))
        })
        .unwrap();
        assert_eq!(config.mcp_server_path, "/verified/server.mjs");
        assert!(!current.parent().unwrap().exists());
        assert!(!legacy.parent().unwrap().exists());
        assert!(
            load_builtin_config(&current, &legacy, || Err("No verified runtime".into())).is_err()
        );
        std::fs::create_dir(current.parent().unwrap()).unwrap();
        for bytes in [b"broken JSON".to_vec(), vec![b'x'; 256 * 1024 + 1]] {
            std::fs::write(&current, &bytes).unwrap();
            assert!(load_builtin_config(&current, &legacy, || panic!(
                "Invalid config cannot select a new runtime"
            ))
            .is_err());
            assert_eq!(std::fs::read(&current).unwrap(), bytes);
        }
    }

    fn temporary_root() -> PathBuf {
        std::env::temp_dir().join(format!(
            "creator-works-launcher-test-{}",
            uuid::Uuid::new_v4()
        ))
    }

    #[test]
    fn finds_release_bundle_and_bridge_without_a_machine_specific_root() {
        let root = temporary_root();
        let server = root.join("release").join("creator-works-mcp.mjs");
        let bridge = unity_bridge_path(&root);
        let logo = unity_bridge_logo_path(&root);
        fs::create_dir_all(server.parent().unwrap()).unwrap();
        fs::create_dir_all(bridge.parent().unwrap()).unwrap();
        fs::write(&server, "// fixture").unwrap();
        fs::write(&bridge, "// fixture").unwrap();
        fs::write(&logo, "logo fixture").unwrap();

        assert_eq!(find_mcp_server_path(&root), Some(server));
        assert!(is_valid_mcp_root(&root));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn recognizes_both_legacy_windows_path_forms() {
        assert!(is_legacy_server_path("C:/tools/banter-mcp/dist/index.js"));
        assert!(is_legacy_server_path(
            "c:\\tools\\banter-mcp\\dist\\index.js"
        ));
        assert!(!is_legacy_server_path("D:/custom/banter-mcp.mjs"));
        assert!(is_legacy_server_bundle_path(
            "D:/installed/server/banter-mcp.mjs"
        ));
        assert!(is_legacy_server_bundle_path(
            "D:\\installed\\server\\BANTER-MCP.MJS"
        ));
        assert!(!is_legacy_server_bundle_path(
            "D:/installed/server/creator-works-mcp.mjs"
        ));
    }

    #[test]
    fn persists_loaded_config_upgrades_for_existing_creator_works_configs() {
        let mut config = LauncherConfig {
            channels: vec![],
            active_channel_id: None,
            mcp_server_path: "D:/installed/server/banter-mcp.mjs".to_string(),
            auto_start: true,
            enable_custom_scripts: false,
            allow_all_tests: true,
            tool_groups: " ShaderGraph, Read, read ".to_string(),
            automatic_update_checks: false,
            extra: Default::default(),
        };
        let replacement = Path::new("D:/installed/server/creator-works-mcp.mjs");

        assert!(upgrade_loaded_config(&mut config, Some(replacement)).unwrap());
        assert_eq!(
            config.mcp_server_path,
            "D:/installed/server/creator-works-mcp.mjs"
        );
        assert_eq!(config.tool_groups, "read,shadergraph");
        assert!(!upgrade_loaded_config(&mut config, None).unwrap());
    }

    #[test]
    fn removes_windows_verbatim_prefixes_from_client_paths() {
        assert_eq!(
            normalized_existing_path(PathBuf::from(r"\\?\C:\BANTWORKS\node.exe")),
            PathBuf::from(r"C:\BANTWORKS\node.exe")
        );
        assert_eq!(
            normalized_existing_path(PathBuf::from(r"\\?\UNC\server\share\node.exe")),
            PathBuf::from(r"\\server\share\node.exe")
        );
    }

    #[test]
    fn removes_only_the_target_codex_tables() {
        let input = "model = \"gpt\"\n\n[mcp_servers.creator-works]\ncommand = \"node\"\n\n[mcp_servers.creator-works.env]\nUNITY_PROJECT_PATH = \"X\"\n\n[other]\nkeep = true\n";
        let result = remove_client_mcp_tables(input, MCP_CLIENT_ID).unwrap();

        assert!(result.contains("model = \"gpt\""));
        assert!(result.contains("[other]"));
        assert!(!result.contains("mcp_servers.creator-works"));
        assert!(!result.contains("UNITY_PROJECT_PATH"));
    }

    #[test]
    fn codex_removal_handles_quoted_commented_and_dotted_entries() {
        for input in [
            "[mcp_servers.creator-works] # current entry\ncommand = \"old-node\"\n",
            "[mcp_servers.\"creator-works\"]\ncommand = \"old-node\"\n",
            "[mcp_servers . 'creator-works'] # quoted entry\ncommand = \"old-node\"\n",
            "[mcp_servers]\ncreator-works.command = \"old-node\"\n",
            "mcp_servers.\"creator-works\".command = \"old-node\"\n",
            "mcp_servers = { creator-works = { command = \"old-node\" } }\n",
            "[mcp_servers]\ncreator-works = { command = \"old-node\" }\n",
            "[mcp_servers.\"creator-works\".env] # implicit server\nOLD = \"old-node\"\n",
        ] {
            input.parse::<toml_edit::Document>().unwrap();
            let result = remove_client_mcp_tables(input, MCP_CLIENT_ID).unwrap();
            let parsed = result.parse::<toml_edit::Document>().unwrap();
            assert!(
                !result.contains("old-node"),
                "Entry survived removal: {result}"
            );
            assert!(!codex_config_is_configured(&result));
            assert!(parsed
                .get("mcp_servers")
                .and_then(|servers| servers.get(MCP_CLIENT_ID))
                .is_none());
        }
    }

    fn codex_fixture_channel() -> ProjectChannel {
        ProjectChannel {
            id: "fixture".into(),
            name: "Fixture".into(),
            unity_project_path: "E:\\unity\\Fixture Project".into(),
            scene_path: Some("E:\\unity\\Fixture Project\\Assets\\Main.unity".into()),
            enabled: true,
            extra: Default::default(),
        }
    }

    #[test]
    fn normal_json_reconfiguration_preserves_explicit_config_and_manual_environment() {
        let mut channel = codex_fixture_channel();
        channel.scene_path = None;
        let root = tempfile::tempdir().unwrap();
        let default_pin = root.path().join("default.json");
        std::fs::write(&default_pin, "{}").unwrap();
        let router = if cfg!(windows) { "C:/verified/creator-hub-mcp-router.exe" } else { "/verified/creator-hub-mcp-router" };
        for (build, opencode) in [(build_claude_mcp_config as fn(_, _, _, _, _) -> _, false), (build_antigravity_mcp_config, false), (build_opencode_mcp_config, true)] {
            let (servers, env_key) = if opencode { ("mcp", "environment") } else { ("mcpServers", "env") };
            for id in [MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID] {
                for primary in [false, true] {
                    for (command, server) in [("node", "server.mjs"), (router, "")] {
                        let mut env = serde_json::json!({
                            client_ownership::OWNER_KEY: client_ownership::OWNER,
                            "BANTWORKS_LAUNCHER_CONFIG": "C:\\manual legacy\\config.json",
                            "CUSTOM": "exact \\\" value\nnext line",
                            "UNITY_PROJECT_PATH": "old project",
                            "UNITY_SCENE_PATH": "old scene",
                            TOOL_GROUPS_ENV: "all"
                        });
                        if primary { env["CREATOR_WORKS_LAUNCHER_CONFIG"] = "C:\\manual primary\\config.json".into(); }
                        let entry = if opencode {
                            serde_json::json!({"type":"local", "command":["old-node", "old-server"], env_key:env})
                        } else {
                            serde_json::json!({"command":"old-node", "args":["old-server"], env_key:env})
                        };
                        let original = serde_json::json!({"preferences":{"keep":true}, servers:{id:entry, "other":{"custom":[1,2]}}});
                        let mut updated = build(original.clone(), &channel, command, server, "read").unwrap();
                        managed_settings_path::pin_json(&mut updated, opencode, &default_pin).unwrap();
                        let actual = &updated[servers][MCP_CLIENT_ID][env_key];
                        assert_eq!(actual["CREATOR_WORKS_LAUNCHER_CONFIG"], env[if primary { "CREATOR_WORKS_LAUNCHER_CONFIG" } else { "BANTWORKS_LAUNCHER_CONFIG" }]);
                        assert_eq!(actual["BANTWORKS_LAUNCHER_CONFIG"], env["BANTWORKS_LAUNCHER_CONFIG"]);
                        assert_eq!(actual["CUSTOM"], env["CUSTOM"]);
                        assert_eq!(actual["UNITY_PROJECT_PATH"], channel.unity_project_path);
                        assert!(actual.get("UNITY_SCENE_PATH").is_none());
                        assert_eq!(actual[TOOL_GROUPS_ENV], "read");
                        assert_eq!(updated["preferences"], original["preferences"]);
                        assert_eq!(updated[servers]["other"], original[servers]["other"]);
                        assert!(updated[servers].get(LEGACY_MCP_CLIENT_ID).is_none());
                        assert_eq!(build(updated.clone(), &channel, command, server, "read").unwrap(), updated);
                    }
                }
            }
        }
    }

    #[test]
    fn normal_codex_reconfiguration_preserves_explicit_config_in_all_table_forms() {
        let mut channel = codex_fixture_channel();
        channel.scene_path = None;
        let root = tempfile::tempdir().unwrap();
        let default_pin = root.path().join("default.json");
        std::fs::write(&default_pin, "{}").unwrap();
        let router = if cfg!(windows) { "C:/verified/creator-hub-mcp-router.exe" } else { "/verified/creator-hub-mcp-router" };
        for id in [MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID] {
            for key in ["CREATOR_WORKS_LAUNCHER_CONFIG", "BANTWORKS_LAUNCHER_CONFIG"] {
                for (command, server) in [("node", "server.mjs"), (router, "")] {
                    let env = format!("{key}='C:\\explicit override\\config.json', CUSTOM='exact \\\" value', UNITY_SCENE_PATH='old scene', {}='{}'", client_ownership::OWNER_KEY, client_ownership::OWNER);
                    for entry in [
                        format!("[mcp_servers.'{id}']\ncommand='old-node'\nargs=['old-server']\n[mcp_servers.'{id}'.env]\n{}\n", env.replace(", ", "\n")),
                        format!("mcp_servers={{'{id}'={{command='old-node',args=['old-server'],env={{{env}}}}},other={{command='keep'}}}}\n"),
                        format!("mcp_servers.'{id}'.command='old-node'\nmcp_servers.'{id}'.args=['old-server']\nmcp_servers.'{id}'.env={{{env}}}\n"),
                    ] {
                        let other = if entry.starts_with("mcp_servers=") { "" } else { "\n[mcp_servers.other]\ncommand='keep'\n" };
                        let original = format!("# keep root comment\nmodel='keep'\n{entry}{other}");
                        let updated = build_codex_mcp_config(&original, &channel, command, server, "read").unwrap_or_else(|error| panic!("{error}\n{original}"));
                        let updated = managed_settings_path::pin_toml(updated, &default_pin).unwrap();
                        let parsed = updated.parse::<toml_edit::Document>().unwrap();
                        let actual = &parsed["mcp_servers"][MCP_CLIENT_ID]["env"];
                        assert_eq!(actual["CREATOR_WORKS_LAUNCHER_CONFIG"].as_str(), Some("C:\\explicit override\\config.json"));
                        assert_eq!(actual[key].as_str(), Some("C:\\explicit override\\config.json"));
                        assert_eq!(actual["CUSTOM"].as_str(), Some("exact \\\" value"));
                        assert!(actual.get("UNITY_SCENE_PATH").is_none());
                        assert_eq!(actual[TOOL_GROUPS_ENV].as_str(), Some("read"));
                        assert_eq!(parsed["model"].as_str(), Some("keep"));
                        assert_eq!(parsed["mcp_servers"]["other"]["command"].as_str(), Some("keep"));
                        assert!(updated.starts_with("# keep root comment\n"));
                        assert!(parsed["mcp_servers"].get(LEGACY_MCP_CLIENT_ID).is_none());
                        assert_eq!(build_codex_mcp_config(&updated, &channel, command, server, "read").unwrap(), updated);
                    }
                }
            }
        }
    }

    #[test]
    fn normal_desktop_merge_keeps_overrides_ahead_of_the_planned_pin() {
        let channel = codex_fixture_channel();
        for key in ["CREATOR_WORKS_LAUNCHER_CONFIG", "BANTWORKS_LAUNCHER_CONFIG"] {
            let original = serde_json::json!({"preferences":{"keep":true}, "mcpServers":{MCP_CLIENT_ID:{
                "command":"old-node", "args":["old-server"], "env":{
                    client_ownership::OWNER_KEY:client_ownership::OWNER, key:"C:\\explicit override\\config.json", "CUSTOM":"keep"
                }}, "other":{"custom":true}}});
            let mut entry = desktop_entry_for_target(&channel, "node", "server.mjs", "read").unwrap();
            entry["env"]["CREATOR_WORKS_LAUNCHER_CONFIG"] = "planned default".into();
            let updated = merge_desktop_entry(original.clone(), entry.clone()).unwrap();
            let actual = &updated["mcpServers"][MCP_CLIENT_ID]["env"];
            assert_eq!(actual["CREATOR_WORKS_LAUNCHER_CONFIG"], "C:\\explicit override\\config.json");
            assert_eq!(actual[key], original["mcpServers"][MCP_CLIENT_ID]["env"][key]);
            assert_eq!(actual["CUSTOM"], "keep");
            assert_eq!(actual[TOOL_GROUPS_ENV], "read");
            assert_eq!(updated["preferences"], original["preferences"]);
            assert_eq!(updated["mcpServers"]["other"], original["mcpServers"]["other"]);
            assert_eq!(merge_desktop_entry(updated.clone(), entry).unwrap(), updated);
        }
    }

    #[test]
    fn normal_json_reconfiguration_refuses_malformed_environments_and_values() {
        let channel = codex_fixture_channel();
        for bad in [serde_json::json!(null), serde_json::json!([]), serde_json::json!(false), serde_json::json!(17), serde_json::json!("not an object")] {
            for (build, opencode) in [(build_claude_mcp_config as fn(_, _, _, _, _) -> _, false), (build_antigravity_mcp_config, false), (build_opencode_mcp_config, true)] {
                let (servers, key) = if opencode { ("mcp", "environment") } else { ("mcpServers", "env") };
                for id in [MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID] {
                    for env in [bad.clone(), serde_json::json!({"CREATOR_WORKS_LAUNCHER_CONFIG":bad}), serde_json::json!({"BANTWORKS_LAUNCHER_CONFIG":bad}), serde_json::json!({"CUSTOM":bad})] {
                        let entry = if opencode { serde_json::json!({"command":["node","server.mjs"], key:env}) } else { serde_json::json!({"command":"node","args":["server.mjs"], key:env}) };
                        let original = serde_json::json!({servers:{id:entry}});
                        if env.is_object() && bad.is_string() { continue; }
                        assert!(build(original.clone(), &channel, "node", "server.mjs", "read").is_err(), "Unexpected accepted input: {original}");
                        if !opencode && id == MCP_CLIENT_ID {
                            assert!(merge_desktop_entry(original, desktop_entry_for_target(&channel, "node", "server.mjs", "read").unwrap()).is_err());
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn normal_codex_reconfiguration_refuses_malformed_environments_and_values() {
        let channel = codex_fixture_channel();
        for id in [MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID] {
            for bad in ["[]", "false", "17", "'not a table'"] {
                for env in [bad.to_owned(), format!("{{CREATOR_WORKS_LAUNCHER_CONFIG={bad}}}"), format!("{{BANTWORKS_LAUNCHER_CONFIG={bad}}}"), format!("{{CUSTOM={bad}}}")] {
                    if env.starts_with('{') && bad.starts_with('\'') { continue; }
                    let original = format!("[mcp_servers.'{id}']\ncommand='node'\nargs=['server.mjs']\nenv={env}\n");
                    assert!(build_codex_mcp_config(&original, &channel, "node", "server.mjs", "read").is_err());
                }
            }
        }
    }

    #[test]
    fn normal_reconfiguration_refuses_conflicting_manual_environment_values() {
        let channel = codex_fixture_channel();
        for (build, opencode) in [(build_claude_mcp_config as fn(_, _, _, _, _) -> _, false), (build_antigravity_mcp_config, false), (build_opencode_mcp_config, true)] {
            let (servers, key) = if opencode { ("mcp", "environment") } else { ("mcpServers", "env") };
            let mut config = serde_json::json!({servers:{}});
            for id in [MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID] {
                config[servers][id] = if opencode { serde_json::json!({"command":["node","server.mjs"], key:{"CUSTOM":id}}) } else { serde_json::json!({"command":"node","args":["server.mjs"], key:{"CUSTOM":id}}) };
            }
            assert!(build(config, &channel, "node", "server.mjs", "read").unwrap_err().contains("conflicts"));
        }
        let original = "[mcp_servers.creator-works]\ncommand='node'\nargs=['server.mjs']\nenv={CUSTOM='current'}\n[mcp_servers.banter]\ncommand='node'\nargs=['server.mjs']\nenv={CUSTOM='legacy'}\n";
        assert!(build_codex_mcp_config(original, &channel, "node", "server.mjs", "read").unwrap_err().contains("conflicts"));
    }

    #[test]
    fn client_updates_refuse_name_collisions_with_user_authored_servers() {
        let channel = codex_fixture_channel();
        for id in [MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID] {
            let custom = serde_json::json!({"mcpServers":{id:{"command":"my-custom-server", "args":["keep"]}}});
            assert!(build_claude_mcp_config(
                custom.clone(),
                &channel,
                "node",
                "server.mjs",
                "core"
            )
            .is_err());
            assert!(
                build_antigravity_mcp_config(custom, &channel, "node", "server.mjs", "core")
                    .is_err()
            );
            let custom = serde_json::json!({"mcp":{id:{"type":"local", "command":["my-custom-server","keep"]}}});
            assert!(
                build_opencode_mcp_config(custom, &channel, "node", "server.mjs", "core").is_err()
            );
            let custom =
                format!("[mcp_servers.'{id}']\ncommand='my-custom-server'\nargs=['keep']\n");
            assert!(
                build_codex_mcp_config(&custom, &channel, "node", "server.mjs", "core").is_err()
            );
        }
    }

    #[test]
    fn client_ownership_conflicts_name_the_client_and_leave_inputs_unchanged() {
        let channel = codex_fixture_channel();
        let original = serde_json::json!({"preferences":{"keep":true}, "mcpServers":{
            "creator-works":{"command":"old-node", "args":["old-server"]},
            "other":{"command":"keep"}
        }});
        for (client, error) in [
            (
                "Claude Code",
                build_claude_mcp_config(
                    original.clone(),
                    &channel,
                    "new-node",
                    "new-server",
                    "core",
                )
                .unwrap_err(),
            ),
            (
                "Antigravity",
                build_antigravity_mcp_config(
                    original.clone(),
                    &channel,
                    "new-node",
                    "new-server",
                    "core",
                )
                .unwrap_err(),
            ),
        ] {
            assert!(error.starts_with(&format!("{client}: ")));
            assert!(error.contains("unverified setup. It was kept"));
            assert_eq!(original["mcpServers"]["other"]["command"], "keep");
        }
        let original =
            "# keep\n[mcp_servers.creator-works]\ncommand='old-node'\nargs=['old-server']\n";
        let error = build_codex_mcp_config(original, &channel, "new-node", "new-server", "core")
            .unwrap_err();
        assert!(error.starts_with("Codex: "));
        let original =
            serde_json::json!({"mcp":{"creator-works":{"command":["old-node","old-server"]}}});
        let error = build_opencode_mcp_config(original, &channel, "new-node", "new-server", "core")
            .unwrap_err();
        assert!(error.starts_with("OpenCode: "));
    }

    #[test]
    fn client_builders_mark_owned_entries_and_preserve_unrelated_servers_on_update() {
        let channel = codex_fixture_channel();
        let original = serde_json::json!({"preferences":{"keep":true}, "mcpServers":{"other":{"command":"keep"}}});
        for build in [build_claude_mcp_config, build_antigravity_mcp_config] {
            let first = build(original.clone(), &channel, "node", "server.mjs", "core").unwrap();
            assert_eq!(client_ownership::guard_json(&first, None, false), Ok(true));
            let updated = build(first, &channel, "new-node", "new-server.mjs", "read").unwrap();
            assert_eq!(updated["preferences"], original["preferences"]);
            assert_eq!(
                updated["mcpServers"]["other"],
                original["mcpServers"]["other"]
            );
            assert_eq!(updated["mcpServers"][MCP_CLIENT_ID]["command"], "new-node");
            assert_eq!(
                client_ownership::guard_json(&updated, None, false),
                Ok(true)
            );
        }
        let original =
            serde_json::json!({"preferences":{"keep":true}, "mcp":{"other":{"command":["keep"]}}});
        let first =
            build_opencode_mcp_config(original.clone(), &channel, "node", "server.mjs", "core")
                .unwrap();
        assert_eq!(client_ownership::guard_json(&first, None, true), Ok(true));
        let updated =
            build_opencode_mcp_config(first, &channel, "new-node", "new-server.mjs", "read")
                .unwrap();
        assert_eq!(updated["preferences"], original["preferences"]);
        assert_eq!(updated["mcp"]["other"], original["mcp"]["other"]);
        assert_eq!(
            updated["mcp"][MCP_CLIENT_ID]["command"],
            serde_json::json!(["new-node", "new-server.mjs"])
        );
        assert_eq!(client_ownership::guard_json(&updated, None, true), Ok(true));
        let original = "# keep this comment\nmodel='keep'\n[mcp_servers.other]\ncommand='keep'\n";
        let first =
            build_codex_mcp_config(original, &channel, "node", "server.mjs", "core").unwrap();
        assert_eq!(client_ownership::guard_toml(&first, None), Ok(true));
        let updated =
            build_codex_mcp_config(&first, &channel, "new-node", "new-server.mjs", "read").unwrap();
        assert!(updated.starts_with("# keep this comment\nmodel='keep'\n"));
        let parsed = updated.parse::<toml_edit::Document>().unwrap();
        assert_eq!(
            parsed["mcp_servers"]["other"]["command"].as_str(),
            Some("keep")
        );
        assert_eq!(
            parsed["mcp_servers"][MCP_CLIENT_ID]["command"].as_str(),
            Some("new-node")
        );
        assert_eq!(client_ownership::guard_toml(&updated, None), Ok(true));
    }

    #[test]
    fn routed_client_builders_do_not_serialize_an_empty_server_argument() {
        let channel = codex_fixture_channel();
        let command = if cfg!(windows) {
            "C:/verified/creator-hub-mcp-router.exe"
        } else {
            "/verified/creator-hub-mcp-router"
        };
        let config =
            build_claude_mcp_config(serde_json::json!({}), &channel, command, "", "core").unwrap();
        assert_eq!(
            config["mcpServers"][MCP_CLIENT_ID]["args"],
            serde_json::json!([])
        );
        assert!(claude_desktop::owned(&config["mcpServers"][MCP_CLIENT_ID]));
        assert!(client_ownership::guard_json(&config, None, false).unwrap());
        let updated = build_claude_mcp_config(config, &channel, command, "", "read").unwrap();
        assert_eq!(
            updated["mcpServers"][MCP_CLIENT_ID]["args"],
            serde_json::json!([])
        );
        let config =
            build_codex_mcp_config("model='preserve'\n", &channel, command, "", "core").unwrap();
        assert!(client_ownership::guard_toml(&config, None).unwrap());
        let parsed = config.parse::<toml_edit::Document>().unwrap();
        assert!(parsed["mcp_servers"][MCP_CLIENT_ID]["args"]
            .as_array()
            .unwrap()
            .is_empty());
        let config =
            build_opencode_mcp_config(serde_json::json!({}), &channel, command, "", "core")
                .unwrap();
        assert_eq!(
            config["mcp"][MCP_CLIENT_ID]["command"],
            serde_json::json!([command])
        );
        assert!(client_ownership::guard_json(&config, None, true).unwrap());
    }

    #[test]
    fn codex_apply_replaces_parsed_entries_without_duplicate_tables() {
        let unrelated = "[other] # keep this header\nvalue  = 'unchanged' # keep this value\n";
        for entries in [
            "[mcp_servers.\"creator-works\"] # current\ncommand = 'old-node'\n[mcp_servers . 'banter'] # legacy\ncommand = 'old-node'\n",
            "[mcp_servers]\n\"creator-works\".command = 'old-node'\nbanter.command = 'old-node'\n",
            "mcp_servers.\"creator-works\".command = 'old-node'\nmcp_servers.banter.command = 'old-node'\n",
            "mcp_servers = { creator-works = { command = 'old-node' }, banter = { command = 'old-node' } }\n",
            "[mcp_servers]\ncreator-works = { command = 'old-node' }\nbanter = { command = 'old-node' }\n",
        ] {
            let input = format!("# keep this comment\nmodel  = 'keep-model' # keep spacing\n{entries}\n{unrelated}");
            let mut owned = input.parse::<toml_edit::Document>().unwrap();
            for id in [MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID] {
                let entry = owned["mcp_servers"].get_mut(id).unwrap().as_table_like_mut().unwrap();
                let mut args = toml_edit::Array::new();
                args.push("old-server");
                entry.insert("args", toml_edit::value(args));
                let mut env = toml_edit::InlineTable::new();
                env.insert(client_ownership::OWNER_KEY, client_ownership::OWNER.into());
                entry.insert("env", toml_edit::value(env));
            }
            let input = owned.to_string();
            let output = build_codex_mcp_config(
                &input,
                &codex_fixture_channel(),
                "C:\\Creator Works\\runtime\\node.exe",
                "C:\\Creator Works\\creator-works-mcp.mjs",
                "read,banter",
            )
            .unwrap();
            let parsed = output.parse::<toml_edit::Document>().unwrap();
            assert!(output.contains("# keep this comment\nmodel  = 'keep-model' # keep spacing\n"));
            assert!(output.contains(unrelated));
            assert!(!output.contains("old-node"));
            assert!(parsed["mcp_servers"].get(LEGACY_MCP_CLIENT_ID).is_none());
            let entry = &parsed["mcp_servers"][MCP_CLIENT_ID];
            assert_eq!(entry["command"].as_str(), Some("C:/Creator Works/runtime/node.exe"));
            assert_eq!(entry["args"][0].as_str(), Some("C:\\Creator Works\\creator-works-mcp.mjs"));
            assert_eq!(entry["startup_timeout_sec"].as_integer(), Some(20));
            assert_eq!(entry["tool_timeout_sec"].as_integer(), Some(600));
            assert_eq!(entry["env"]["UNITY_PROJECT_PATH"].as_str(), Some("E:/unity/Fixture Project"));
            assert_eq!(entry["env"]["UNITY_SCENE_PATH"].as_str(), Some("E:/unity/Fixture Project/Assets/Main.unity"));
            assert_eq!(entry["env"][TOOL_GROUPS_ENV].as_str(), Some("read,banter"));
            assert!(codex_config_is_configured(&output));
            let repeated = build_codex_mcp_config(
                &output,
                &codex_fixture_channel(),
                "C:\\Creator Works\\runtime\\node.exe",
                "C:\\Creator Works\\creator-works-mcp.mjs",
                "read,banter",
            )
            .unwrap();
            assert_eq!(repeated, output);
        }
    }

    #[test]
    fn codex_apply_preserves_existing_table_order_and_repeats_exactly() {
        let unchanged = "model  = 'keep-model' # keep spacing\n\n[mcp_servers.other] # keep sibling\ncommand  = 'keep-node' # keep spacing\n\n[mcp_servers] # keep explicit parent after its child\n\n[[other.items]] # keep array table\nvalue = 'first'\n\n[[other.items]] # keep second array table\nvalue = 'second'\n";
        let output = build_codex_mcp_config(
            unchanged,
            &codex_fixture_channel(),
            "node",
            "server.mjs",
            "read",
        )
        .unwrap();
        assert!(output.starts_with(unchanged));
        output.parse::<toml_edit::Document>().unwrap();
        let repeated = build_codex_mcp_config(
            &output,
            &codex_fixture_channel(),
            "node",
            "server.mjs",
            "read",
        )
        .unwrap();
        assert_eq!(repeated, output);
    }

    #[test]
    fn codex_removal_preserves_unrelated_tables_and_header_text_in_strings() {
        let prefix = "model  = 'keep-model' # keep spacing\nnote = '''\n[mcp_servers.creator-works]\nThis is not a table.\n'''\n\n";
        let unrelated = "[mcp_servers.other] # keep this server\ncommand  = 'keep-node' # keep spacing\nargs = [ 'keep arg', ]\n\n[other] # keep this table\nvalue  = 'keep-value'\n";
        let input = format!("{prefix}[mcp_servers.\"creator-works\"] # current\ncommand = 'old-node'\n[mcp_servers.\"creator-works\".env]\nOLD = 'old-node'\n[mcp_servers.'banter'.custom] # implicit legacy server\nOLD = 'old-node'\n\n{unrelated}");
        let output = remove_client_mcp_tables(
            &remove_client_mcp_tables(&input, MCP_CLIENT_ID).unwrap(),
            LEGACY_MCP_CLIENT_ID,
        )
        .unwrap();
        let parsed = output.parse::<toml_edit::Document>().unwrap();
        assert!(output.starts_with(prefix));
        assert!(output.contains(unrelated));
        assert!(!output.contains("old-node"));
        assert_eq!(
            parsed["mcp_servers"]["other"]["command"].as_str(),
            Some("keep-node")
        );
        assert!(!codex_config_is_configured(&output));
    }

    #[test]
    fn codex_removal_preserves_inline_siblings_and_absent_targets_exactly() {
        let input = "# keep\nmcp_servers = { other = { command = 'keep-node' }, creator-works = { command = 'old-node' } } # keep suffix\n";
        let output = remove_client_mcp_tables(input, MCP_CLIENT_ID).unwrap();
        let parsed = output.parse::<toml_edit::Document>().unwrap();
        assert!(output.contains("other = { command = 'keep-node' }"));
        assert!(output.contains("# keep suffix"));
        assert_eq!(
            parsed["mcp_servers"]["other"]["command"].as_str(),
            Some("keep-node")
        );
        assert!(!codex_config_is_configured(&output));
        for unchanged in [
            "",
            "# comments only, no final newline",
            "model  = 'keep' # comment\r\n[mcp_servers.other]\r\ncommand = 'node'\r\n",
            "mcp_servers = { other = { command = 'keep-node' } } # no final newline",
        ] {
            assert_eq!(
                remove_client_mcp_tables(unchanged, MCP_CLIENT_ID).unwrap(),
                unchanged
            );
            assert_eq!(
                remove_client_mcp_tables(unchanged, LEGACY_MCP_CLIENT_ID).unwrap(),
                unchanged
            );
        }
    }

    #[test]
    fn codex_configured_detects_parsed_tables_not_text_matches() {
        for id in [MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID] {
            for input in [
                format!("[mcp_servers.\"{id}\"] # comment\ncommand = 'node'\n"),
                format!("[mcp_servers . '{id}']\ncommand = 'node'\n"),
                format!("mcp_servers.\"{id}\".command = 'node'\n"),
                format!("[mcp_servers]\n{id} = {{ command = 'node' }}\n"),
                format!("mcp_servers = {{ '{id}' = {{ command = 'node' }} }}\n"),
            ] {
                assert!(
                    codex_config_is_configured(&input),
                    "Missed parsed entry: {input}"
                );
            }
        }
        for input in [
            "note = '''\n[mcp_servers.creator-works]\n'''\n",
            "note = \"\"\"\n[mcp_servers.banter]\n\"\"\"\n",
            "# [mcp_servers.creator-works]\n",
            "['mcp_servers.creator-works']\ncommand = 'node'\n",
            "[profiles.example.mcp_servers.creator-works]\ncommand = 'node'\n",
            "[mcp_servers.creator-works-other]\ncommand = 'node'\n",
            "[mcp_servers]\ncreator-works = 'not a table'\n",
            "[[mcp_servers.creator-works]]\ncommand = 'node'\n",
            "[mcp_servers.creator-works]\ncommand = 'node'\n[broken\n",
            "[mcp_servers.creator-works]\ncommand = 'node'\n[mcp_servers.'creator-works']\n",
        ] {
            assert!(
                !codex_config_is_configured(input),
                "False configured match: {input}"
            );
        }
    }

    #[test]
    fn codex_invalid_documents_and_non_table_roots_refuse_rewriting() {
        for input in [
            "[broken\n",
            "[mcp_servers.creator-works]\ncommand = 'node'\n[mcp_servers.'creator-works']\n",
            "mcp_servers = 'not a table'\n",
            "mcp_servers = []\n",
        ] {
            assert!(remove_client_mcp_tables(input, MCP_CLIENT_ID).is_err());
            assert!(remove_client_mcp_tables(input, LEGACY_MCP_CLIENT_ID).is_err());
            assert!(build_codex_mcp_config(
                input,
                &codex_fixture_channel(),
                "node",
                "server.mjs",
                "core"
            )
            .is_err());
            assert!(!codex_config_is_configured(input));
        }
    }

    #[test]
    fn atomic_write_replaces_an_existing_file() {
        let root = temporary_root();
        let path = root.join("config.json");
        fs::create_dir_all(&root).unwrap();
        fs::write(&path, "old").unwrap();

        atomic_write(&path, "new").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        let backups = root.join(".creator-hub-settings-backups");
        if option_env!("CREATOR_HUB_INTERNAL_MODULE") == Some("1") {
            use sha2::{Digest, Sha256};
            let backup = backups.join(format!("config.json.{:x}.bak", Sha256::digest(b"old")));
            assert_eq!(fs::read(backup).unwrap(), b"old");
            assert_eq!(fs::read_dir(backups).unwrap().count(), 1);
            assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
        } else {
            assert!(!backups.exists());
            assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(feature = "integrated-service")]
    #[test]
    fn explicit_service_scope_uses_existing_backup_and_review_protection() {
        use sha2::{Digest, Sha256};
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("config.json");
        fs::write(&path, b"exact previous bytes").unwrap();
        let previous_protection = client_setup_write::protected();
        {
            let _scope = integration_context::Scope::enter().unwrap();
            assert!(client_setup_write::protected());
            assert_eq!(
                settings_review_admission::enabled(),
                cfg!(any(windows, target_os = "linux"))
            );
            atomic_write(&path, "new").unwrap();
        }
        assert!(!integration_context::active());
        assert_eq!(client_setup_write::protected(), previous_protection);
        let backup = root
            .path()
            .join(".creator-hub-settings-backups")
            .join(format!(
                "config.json.{:x}.bak",
                Sha256::digest(b"exact previous bytes")
            ));
        assert_eq!(fs::read(backup).unwrap(), b"exact previous bytes");
        assert_eq!(fs::read(path).unwrap(), b"new");
    }

    #[cfg(windows)]
    #[test]
    fn publication_preserves_open_readers_and_cleans_its_backup() {
        use std::io::Read;
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_DELETE, FILE_SHARE_READ};
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("receipt.json");
        let temporary = root.path().join("new.json");
        fs::write(&target, "old complete receipt").unwrap();
        fs::write(&temporary, "new complete receipt").unwrap();
        let mut reader = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
            .open(&target)
            .unwrap();
        publish_temporary_file(&temporary, &target).unwrap();
        let mut previous = String::new();
        reader.read_to_string(&mut previous).unwrap();
        assert_eq!(previous, "old complete receipt");
        assert_eq!(fs::read_to_string(&target).unwrap(), "new complete receipt");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn publication_failure_preserves_original_and_does_not_retry() {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("receipt.json");
        let temporary = root.path().join("new.json");
        fs::write(&target, "old").unwrap();
        fs::write(&temporary, "new").unwrap();
        let blocker = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(&target)
            .unwrap();
        assert!(publish_temporary_file(&temporary, &target).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "old");
        assert_eq!(fs::read_to_string(&temporary).unwrap(), "new");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
        drop(blocker);
    }

    #[cfg(windows)]
    #[test]
    fn failed_publication_keeps_recovery_and_cleanup_failure_keeps_committed_data() {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("receipt.json");
        fs::write(&target, "committed").unwrap();
        let backup = publication_backup(&target).unwrap();
        fs::write(backup.join("previous"), "prior").unwrap();
        assert!(finish_publication_backup(&backup, false).is_err());
        assert_eq!(
            fs::read_to_string(backup.join("previous")).unwrap(),
            "prior"
        );
        let blocker = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(backup.join("previous"))
            .unwrap();
        assert!(finish_publication_backup(&backup, true).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "committed");
        drop(blocker);
        finish_publication_backup(&backup, true).unwrap();
        assert!(!backup.exists());
    }

    #[cfg(windows)]
    #[test]
    fn publication_recovery_limit_refuses_new_writes_without_deleting_evidence() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("receipt.json");
        let temporary = root.path().join("new.json");
        fs::write(&target, "old").unwrap();
        fs::write(&temporary, "new").unwrap();
        for _ in 0..8 {
            let backup = publication_backup(&target).unwrap();
            fs::write(backup.join("previous"), "recovery").unwrap();
        }
        assert!(publish_temporary_file(&temporary, &target).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "old");
        assert_eq!(fs::read_to_string(&temporary).unwrap(), "new");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 10);
    }

    #[test]
    fn tool_groups_are_normalized_and_fail_closed() {
        assert_eq!(normalize_tool_groups(""), Ok("core".to_string()));
        assert_eq!(normalize_tool_groups("core"), Ok("core".to_string()));
        assert_eq!(
            normalize_tool_groups("banter, read,banter"),
            Ok("read,banter".to_string())
        );
        assert_eq!(normalize_tool_groups("none"), Ok("none".to_string()));
        assert_eq!(
            normalize_tool_groups("shadergraph,read,author"),
            Ok("read,author,shadergraph".to_string())
        );
        assert!(normalize_tool_groups("all,read").is_err());
        assert!(normalize_tool_groups("admin").is_err());
        assert!(normalize_tool_groups(",,,").is_err());
    }

    #[test]
    fn client_configs_include_the_selected_tool_groups() {
        let channel = ProjectChannel {
            id: "channel".to_string(),
            name: "Project".to_string(),
            unity_project_path: "E:\\unity\\Project".to_string(),
            scene_path: Some("E:\\unity\\Project\\Assets\\Main.unity".to_string()),
            enabled: true,
            extra: Default::default(),
        };

        let claude = build_claude_mcp_config(
            serde_json::json!({
                "keep": true,
                "mcpServers": {
                    "other": {},
                    "banter": { "command": "old", "args":["old-server"], "env":{client_ownership::OWNER_KEY:client_ownership::OWNER} },
                    "creator-works": { "command": "stale", "args":["old-server"], "env":{client_ownership::OWNER_KEY:client_ownership::OWNER} }
                }
            }),
            &channel,
            "C:\\CreatorWorks\\runtime\\node.exe",
            "C:\\CreatorWorks\\creator-works-mcp.mjs",
            "banter,read",
        )
        .unwrap();
        assert_eq!(claude["keep"], true);
        assert!(claude["mcpServers"]["other"].is_object());
        assert!(claude["mcpServers"]["banter"].is_null());
        assert_eq!(
            claude["mcpServers"]["creator-works"]["env"]["CREATOR_WORKS_TOOL_GROUPS"],
            "read,banter"
        );

        let codex = build_codex_mcp_config(
            "model = \"gpt\"\n\n[mcp_servers.banter]\ncommand = \"old\"\nargs=[\"old-server\"]\n\n[mcp_servers.banter.env]\nOLD = \"true\"\nCREATOR_WORKS_CONFIG_OWNER=\"creator-hub-v1\"\n\n[other]\nkeep = true\n",
            &channel,
            "C:/CreatorWorks/runtime/node.exe",
            "C:/CreatorWorks/creator-works-mcp.mjs",
            "read,banter",
        )
        .unwrap();
        assert!(codex.contains("model = \"gpt\""));
        assert!(codex.contains("[other]"));
        assert!(codex.contains("[mcp_servers.creator-works]"));
        assert!(!codex.contains("[mcp_servers.banter]"));
        assert!(codex.contains("CREATOR_WORKS_TOOL_GROUPS = \"read,banter\""));
        assert!(codex.contains("UNITY_SCENE_PATH = \"E:/unity/Project/Assets/Main.unity\""));
        assert!(codex.contains("command = \"C:/CreatorWorks/runtime/node.exe\""));

        assert!(build_claude_mcp_config(
            serde_json::json!([]),
            &channel,
            "node",
            "server.mjs",
            "all"
        )
        .is_err());
    }

    #[test]
    fn project_folder_setup_does_not_require_a_scene_file() {
        let root = temporary_root().join("First Project");
        fs::create_dir_all(root.join("Assets")).unwrap();
        fs::create_dir_all(root.join("ProjectSettings")).unwrap();

        let channel = channel_for_project(&root).unwrap();
        assert_eq!(channel.name, "First Project");
        assert_eq!(channel.scene_path, None);
        assert!(channel.enabled);

        fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }

    #[test]
    fn extension_status_detects_stale_project_copies() {
        let root = temporary_root();
        let project = root.join("Project");
        let source = root.join("BanterMCPBridge.cs");
        let logo_source = root.join(UNITY_BRIDGE_LOGO_FILE_NAME);
        let destination = unity_bridge_destination(&project);
        let logo_destination = unity_bridge_logo_destination(&project);
        fs::create_dir_all(destination.parent().unwrap()).unwrap();
        fs::write(&source, "current bridge").unwrap();
        fs::write(&logo_source, "current logo").unwrap();
        fs::write(&destination, "old bridge").unwrap();

        let stale = unity_extension_status(&source, &project);
        assert!(stale.installed);
        assert!(!stale.current);

        fs::copy(&source, &destination).unwrap();
        fs::copy(&logo_source, &logo_destination).unwrap();
        let current = unity_extension_status(&source, &project);
        assert!(current.installed);
        assert!(current.current);

        fs::write(&logo_destination, "old logo").unwrap();
        let stale_logo = unity_extension_status(&source, &project);
        assert!(stale_logo.installed);
        assert!(!stale_logo.current);

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sdk_profile_distinguishes_banter_creator_hybrid_and_plain_unity() {
        let root = temporary_root();
        let project = root.join("Project");
        fs::create_dir_all(project.join("Assets")).unwrap();
        fs::create_dir_all(project.join("ProjectSettings")).unwrap();
        fs::create_dir_all(project.join("Packages")).unwrap();

        fs::write(
            project.join("Packages").join("manifest.json"),
            r#"{"dependencies":{"com.sidequest.banter":"3.1.2"}}"#,
        )
        .unwrap();
        let banter = project_sdk_profile(&project);
        assert_eq!(banter.profile, "banter");
        assert_eq!(banter.label, "Banter SDK 3.1.2");
        assert!(banter.legacy_banter);
        assert!(!banter.creator_sdk);

        fs::write(
            project.join("Packages").join("manifest.json"),
            r#"{"dependencies":{"com.sidequest.creator-sdk":"3.2.17"}}"#,
        )
        .unwrap();
        let creator = project_sdk_profile(&project);
        assert_eq!(creator.profile, "creator");
        assert_eq!(creator.label, "Creator SDK 3.2.17");
        assert!(creator.creator_sdk);
        assert!(!creator.legacy_banter);

        fs::write(
            project.join("Packages").join("manifest.json"),
            r#"{"dependencies":{"com.sidequest.creator-sdk":"4.0.0","com.sidequest.banter":"3.2.2"}}"#,
        )
        .unwrap();
        let hybrid = project_sdk_profile(&project);
        assert_eq!(hybrid.profile, "hybrid");
        assert_eq!(hybrid.packages.len(), 2);

        fs::write(
            project.join("Packages").join("manifest.json"),
            r#"{"dependencies":{"com.unity.visualscripting":"1.9.1"}}"#,
        )
        .unwrap();
        let plain = project_sdk_profile(&project);
        assert_eq!(plain.profile, "none");
        assert_eq!(plain.label, "Unity only");

        fs::write(
            project.join("Packages").join("manifest.json"),
            r#"{"dependencies":{"com.sidequest.creator-sdk":"https://github.com/SideQuestVR/BanterSDK.git#feature/greenfield"}}"#,
        )
        .unwrap();
        let git_creator = project_sdk_profile(&project);
        assert_eq!(git_creator.label, "Creator SDK Git");

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn malformed_manifest_reports_unknown_sdk_instead_of_guessing() {
        let root = temporary_root();
        let project = root.join("Project");
        fs::create_dir_all(project.join("Packages")).unwrap();
        fs::write(project.join("Packages").join("manifest.json"), "not-json").unwrap();

        let profile = project_sdk_profile(&project);
        assert_eq!(profile.profile, "unknown");
        assert!(profile.error.unwrap().contains("Could not parse"));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn unity_hub_discovery_filters_missing_projects() {
        let root = temporary_root();
        let valid = root.join("Valid");
        let missing = root.join("Missing");
        fs::create_dir_all(valid.join("Assets")).unwrap();
        fs::create_dir_all(valid.join("ProjectSettings")).unwrap();
        let hub_path = root.join("projects-v1.json");
        let fixture = serde_json::json!({
            "schema_version": "v1",
            "data": {
                valid.to_string_lossy().to_string(): {
                    "title": "Valid Project",
                    "path": valid,
                    "version": "6000.3.10f1",
                    "lastModified": 42
                },
                missing.to_string_lossy().to_string(): {
                    "title": "Missing Project",
                    "path": missing,
                    "version": "6000.3.10f1"
                }
            }
        });
        fs::write(&hub_path, serde_json::to_string(&fixture).unwrap()).unwrap();

        let projects = projects_from_unity_hub(&hub_path);
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].name, "Valid Project");
        assert_eq!(projects[0].unity_version.as_deref(), Some("6000.3.10f1"));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn antigravity_and_opencode_configs_include_tool_groups_and_paths() {
        let channel = ProjectChannel {
            id: "channel-1".to_string(),
            name: "Project".to_string(),
            unity_project_path: "/home/user/Unity/Project".to_string(),
            scene_path: Some("/home/user/Unity/Project/Assets/Main.unity".to_string()),
            enabled: true,
            extra: Default::default(),
        };

        let antigravity = build_antigravity_mcp_config(
            serde_json::json!({ "mcpServers": {} }),
            &channel,
            "/home/user/.local/share/bantworks-mcp/server/runtime/node",
            "/home/user/.local/share/bantworks-mcp/server/banter-mcp.mjs",
            "all",
        )
        .unwrap();

        assert_eq!(
            antigravity["mcpServers"][MCP_CLIENT_ID]["command"],
            "/home/user/.local/share/bantworks-mcp/server/runtime/node"
        );
        assert_eq!(
            antigravity["mcpServers"][MCP_CLIENT_ID]["args"][0],
            "/home/user/.local/share/bantworks-mcp/server/banter-mcp.mjs"
        );
        assert_eq!(
            antigravity["mcpServers"][MCP_CLIENT_ID]["env"]["UNITY_PROJECT_PATH"],
            "/home/user/Unity/Project"
        );
        assert_eq!(
            antigravity["mcpServers"][MCP_CLIENT_ID]["env"][TOOL_GROUPS_ENV],
            "all"
        );
        assert_eq!(
            antigravity["mcpServers"][MCP_CLIENT_ID]["env"]["UNITY_SCENE_PATH"],
            "/home/user/Unity/Project/Assets/Main.unity"
        );

        let opencode = build_opencode_mcp_config(
            serde_json::json!({ "mcp": {} }),
            &channel,
            "/home/user/.local/share/bantworks-mcp/server/runtime/node",
            "/home/user/.local/share/bantworks-mcp/server/banter-mcp.mjs",
            "read,banter",
        )
        .unwrap();

        assert_eq!(opencode["mcp"][MCP_CLIENT_ID]["type"], "local");
        assert_eq!(opencode["mcp"][MCP_CLIENT_ID]["enabled"], true);
        assert_eq!(
            opencode["mcp"][MCP_CLIENT_ID]["command"][0],
            "/home/user/.local/share/bantworks-mcp/server/runtime/node"
        );
        assert_eq!(
            opencode["mcp"][MCP_CLIENT_ID]["command"][1],
            "/home/user/.local/share/bantworks-mcp/server/banter-mcp.mjs"
        );
        assert_eq!(
            opencode["mcp"][MCP_CLIENT_ID]["environment"][TOOL_GROUPS_ENV],
            "read,banter"
        );
    }

    #[test]
    fn ephemeral_path_detection_identifies_appimage_mounts() {
        assert!(is_ephemeral_path(Path::new(
            "/tmp/.mount_BANTWOHGiine/usr/lib/BANTWORKS-MCP/server/banter-mcp.mjs"
        )));
        assert!(is_ephemeral_path(Path::new(
            "/tmp/.mount_abc123/server/runtime/node"
        )));
        assert!(is_ephemeral_path(Path::new(
            "/var/tmp/something/banter-mcp.mjs"
        )));
        assert!(!is_ephemeral_path(Path::new(
            "/home/user/.local/share/bantworks-mcp/server/banter-mcp.mjs"
        )));
        assert!(!is_ephemeral_path(Path::new(
            "/usr/lib/BANTWORKS-MCP/server/banter-mcp.mjs"
        )));
    }

    #[test]
    fn sync_ephemeral_bundle_extracts_all_required_mcp_artifacts() {
        let temp_dir =
            std::env::temp_dir().join(format!("test-ephemeral-{}", uuid::Uuid::new_v4()));
        let source_root = temp_dir.join("mount/server");
        fs::create_dir_all(source_root.join("runtime")).unwrap();
        fs::create_dir_all(source_root.join("unity-extension").join("Editor")).unwrap();

        fs::write(source_root.join("creator-works-mcp.mjs"), "// server").unwrap();
        fs::write(source_root.join("LICENSE"), "MIT").unwrap();
        fs::write(source_root.join("THIRD_PARTY_NOTICES.md"), "Notices").unwrap();
        fs::write(source_root.join("runtime").join("VERSION"), "v24.0.0").unwrap();
        fs::write(source_root.join("runtime").join("LICENSE"), "Node").unwrap();
        let binary_name = if cfg!(windows) { "node.exe" } else { "node" };
        fs::write(source_root.join("runtime").join(binary_name), "#!/bin/sh").unwrap();
        fs::write(
            source_root
                .join("unity-extension")
                .join("Editor")
                .join("BanterMCPBridge.cs"),
            "// bridge",
        )
        .unwrap();
        fs::write(
            source_root
                .join("unity-extension")
                .join("Editor")
                .join(UNITY_BRIDGE_LOGO_FILE_NAME),
            "PNG",
        )
        .unwrap();

        assert!(is_valid_mcp_root(&source_root));

        let persistent = temp_dir.join("persistent/server");
        let legacy = temp_dir.join("legacy/server");
        fs::create_dir_all(&legacy).unwrap();
        let synced = sync_ephemeral_bundle_to(&source_root, &persistent, Some(&legacy));
        assert!(synced.is_some(), "sync_ephemeral_bundle should succeed");
        let dest_root = synced.unwrap();
        assert!(is_valid_mcp_root(&dest_root));
        assert!(dest_root.join("creator-works-mcp.mjs").is_file());
        assert!(dest_root.join("banter-mcp.mjs").is_file());
        assert!(dest_root.join("runtime").join(binary_name).is_file());
        assert!(dest_root
            .join("unity-extension")
            .join("Editor")
            .join("BanterMCPBridge.cs")
            .is_file());
        assert!(dest_root
            .join("unity-extension")
            .join("Editor")
            .join(UNITY_BRIDGE_LOGO_FILE_NAME)
            .is_file());

        assert_eq!(dest_root, persistent);
        assert_eq!(
            fs::read(legacy.join("creator-works-mcp.mjs")).unwrap(),
            b"// server"
        );
        assert!(legacy.join("runtime").join(binary_name).is_file());

        fs::write(source_root.join("runtime").join(binary_name), "#!/bin/xx").unwrap();
        sync_ephemeral_bundle_to(&source_root, &persistent, Some(&legacy)).unwrap();
        assert_eq!(
            fs::read(persistent.join("runtime").join(binary_name)).unwrap(),
            b"#!/bin/xx"
        );
        assert_eq!(
            fs::read(legacy.join("runtime").join(binary_name)).unwrap(),
            b"#!/bin/xx"
        );

        let _ = fs::remove_dir_all(temp_dir);
    }

    #[test]
    fn launcher_settings_updates_preserve_fields_and_defaults() {
        let root = temporary_root();
        let project_path = root.to_string_lossy().to_string();

        // Deserializing older config without allow_all_tests defaults to true
        let legacy_json = r#"{
            "channels": [],
            "active_channel_id": null,
            "mcp_server_path": "",
            "auto_start": false,
            "enable_custom_scripts": true,
            "tool_groups": "all"
        }"#;
        let config: LauncherConfig = serde_json::from_str(legacy_json).unwrap();
        assert!(
            config.allow_all_tests,
            "allow_all_tests should default to true for backwards compatibility"
        );

        // Setting custom scripts writes launcher-settings.json
        set_unity_custom_scripts(project_path.clone(), true).unwrap();
        let settings_path = root
            .join(".bantworks-mcp")
            .join("state")
            .join("launcher-settings.json");
        let content = fs::read_to_string(&settings_path).unwrap();
        let val: serde_json::Value = serde_json::from_str(&content).unwrap();
        assert_eq!(val["enableCustomScripts"], true);

        // Setting allow_all_tests preserves enableCustomScripts
        set_unity_allow_all_tests(project_path.clone(), false).unwrap();
        let content = fs::read_to_string(&settings_path).unwrap();
        let val: serde_json::Value = serde_json::from_str(&content).unwrap();
        assert_eq!(val["enableCustomScripts"], true);
        assert_eq!(val["allowAllTests"], false);

        for invalid in ["{broken", "[]", "null"] {
            fs::write(&settings_path, invalid).unwrap();
            assert!(set_unity_allow_all_tests(project_path.clone(), true).is_err());
            assert_eq!(fs::read_to_string(&settings_path).unwrap(), invalid);
        }

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn desktop_status_reports_not_detected_without_folder_and_reads_while_running() {
        let dir = tempfile::tempdir().unwrap();
        let claude_dir = dir.path().join("Claude");
        let config_path = claude_dir.join("claude_desktop_config.json");

        // Without Claude folder: supported, not detected, not configured, no issue.
        let absent = desktop_status_at(Ok(config_path.clone()));
        assert!(absent.supported);
        assert!(!absent.detected);
        assert!(!absent.configured);
        assert!(absent.issue.is_none());
        #[cfg(feature = "linux-local-source")]
        assert_eq!(absent.local_connection, "new");

        // With Claude folder and owned config (even while SingletonLock indicates running):
        fs::create_dir_all(&claude_dir).unwrap();
        let owned = serde_json::json!({
            "preferences": {"keep": true},
            "mcpServers": {
                MCP_CLIENT_ID: {
                    "command": "/private/node",
                    "args": ["/private/creator-works-mcp.mjs"],
                    "env": {client_ownership::OWNER_KEY: client_ownership::OWNER}
                }
            }
        });
        fs::write(&config_path, owned.to_string()).unwrap();
        #[cfg(target_os = "linux")]
        {
            let mut buf = [0u8; 256];
            assert_eq!(
                unsafe { libc::gethostname(buf.as_mut_ptr() as *mut libc::c_char, buf.len()) },
                0
            );
            let end = buf.iter().position(|&b| b == 0).unwrap();
            let host = std::str::from_utf8(&buf[..end]).unwrap();
            std::os::unix::fs::symlink(
                format!("{host}-{}", std::process::id()),
                claude_dir.join("SingletonLock"),
            )
            .unwrap();
        }
        let present = desktop_status_at(Ok(config_path));
        assert!(present.supported);
        assert!(present.detected);
        assert!(present.configured);
        assert!(present.issue.is_none());
        #[cfg(feature = "linux-local-source")]
        assert_eq!(present.local_connection, "owned");
    }

    #[test]
    fn desktop_opened_during_setup_maps_only_running_lock_errors_after_writes() {
        for lock_error in [claude_desktop::RUNNING, claude_desktop::UNCERTAIN_RUNNING] {
            let mapped = map_desktop_open_during_setup(lock_error.into());
            assert_eq!(mapped, DESKTOP_OPENED_DURING_SETUP);
            assert!(!mapped.contains("Nothing was changed"));
        }
        assert_eq!(
            map_desktop_open_during_setup("Client settings contain invalid JSON.".into()),
            "Client settings contain invalid JSON."
        );
    }
}
