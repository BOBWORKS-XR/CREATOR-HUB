//! Linux source builds only: optional approval and retained-copy binding for a user-supplied Unity CLI.
use super::{
    approve_file, check_path, confirm_dialog, hash, owned_file, private, read_checked,
    retain_files, selection_at, store, Approval, CONNECTION, UNSAFE,
};
use crate::{client_migration::Format, jsonc, settings_backup as storage, unity_cli};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    ffi::OsStr,
    fs,
    io::Read,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

const RECORD: &str = "approved-unity-cli.json";
const MAX_CLI_BYTES: u64 = 128 * 1024 * 1024;
const VERSION_TIMEOUT: Duration = Duration::from_secs(2);
const CHANGED: &str = "Your approved Unity CLI is missing, unsafe or changed. Approve it again to review its SHA-256, or withdraw approval. Existing client entries keep their previous copy.";

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Source {
    Pinned {
        path: PathBuf,
        version: String,
        sha256: String,
    },
    Approved {
        approval: Approval,
        retained: PathBuf,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Target {
    source: Source,
    project: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Plan {
    Keep,
    Remove,
    Add(Target),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ClientEffect {
    Unchanged,
    Add,
    Update,
    Remove,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum PathScan {
    Safe(PathBuf),
    Unsafe(PathBuf),
    None,
}

pub(crate) fn action(command: &str) -> bool {
    matches!(
        command,
        "approve_path_unity_cli" | "choose_local_unity_cli" | "withdraw_unity_cli"
    )
}

fn pinned_version() -> String {
    unity_cli::pinned_version().unwrap_or_else(|| "1.0.0-beta.9".into())
}

fn pinned_source(path: PathBuf) -> Result<Source, String> {
    if !unity_cli::verified_pinned(&path) {
        return Err("Pinned Unity CLI changed during verification. No client was connected.".into());
    }
    let release: Value =
        serde_json::from_str(unity_cli::RELEASE).map_err(|_| "Missing pinned Unity CLI metadata.")?;
    let sha256 = release["binaries"][unity_cli::platform()]["sha256"]
        .as_str()
        .ok_or("Missing pinned Unity CLI hash.")?
        .to_owned();
    Ok(Source::Pinned {
        path,
        version: pinned_version(),
        sha256,
    })
}

fn read_cli(path: &Path) -> Result<Vec<u8>, String> {
    read_checked(path, MAX_CLI_BYTES, None, true)
}

fn inspect_cli_meta(path: &Path) -> Result<(), String> {
    check_path(path)?;
    let file = storage::protected_options()
        .open(path)
        .map_err(|_| UNSAFE)?;
    let meta = file.metadata().map_err(|_| UNSAFE)?;
    if !owned_file(&meta, unsafe { libc::geteuid() })
        || meta.mode() & 0o100 == 0
        || meta.len() == 0
        || meta.len() > MAX_CLI_BYTES
    {
        return Err(UNSAFE.into());
    }
    Ok(())
}

fn scan_path(path_env: Option<&OsStr>) -> PathScan {
    let Some(path_env) = path_env else {
        return PathScan::None;
    };
    let mut first_unsafe = None;
    for dir in std::env::split_paths(path_env)
        .filter(|p| p.is_absolute())
        .take(128)
    {
        let candidate = dir.join("unity");
        if fs::symlink_metadata(&candidate).is_err() {
            continue;
        }
        if inspect_cli_meta(&candidate).is_ok() {
            return PathScan::Safe(candidate);
        }
        if first_unsafe.is_none() {
            first_unsafe = Some(candidate);
        }
    }
    match first_unsafe {
        Some(path) => PathScan::Unsafe(path),
        None => PathScan::None,
    }
}

fn retained_dir(root: &Path, sha256: &str) -> PathBuf {
    root.join(format!("unity-cli-{sha256}"))
}

#[cfg(test)]
fn retained_binary(root: &Path, sha256: &str) -> PathBuf {
    retained_dir(root, sha256).join("unity")
}

fn verify_retained(root: &Path, sha256: &str) -> Result<PathBuf, String> {
    let dir = retained_dir(root, sha256);
    private(&dir)?;
    let binary = dir.join("unity");
    let bytes = read_checked(&binary, MAX_CLI_BYTES, Some(0o700), true)
        .map_err(|_| "Retained local Unity CLI bytes are unavailable or unsafe. No client was connected.")?;
    if hash(&bytes) != sha256 {
        return Err("Retained local Unity CLI bytes changed. No client was connected.".into());
    }
    Ok(binary)
}

fn retain_copy(root: &Path, sha256: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let dir = retained_dir(root, sha256);
    retain_files(root, &dir, &[("unity", bytes, 0o700)])?;
    verify_retained(root, sha256)
}

fn verify_approved(root: &Path, approval: &Approval) -> Result<PathBuf, String> {
    let bytes = read_cli(&approval.path).map_err(|_| CHANGED)?;
    if hash(&bytes) != approval.sha256 {
        return Err(CHANGED.into());
    }
    verify_retained(root, &approval.sha256)
}

fn approve(
    root: &Path,
    path: Option<PathBuf>,
    confirm: impl FnOnce(Option<&Approval>) -> bool,
) -> Result<bool, String> {
    approve_file(
        root,
        RECORD,
        CHANGED,
        path,
        read_cli,
        confirm,
        |candidate, bytes| {
            retain_copy(root, &candidate.sha256, bytes)?;
            Ok(())
        },
    )
}

fn approval_dialog_message(candidate: Option<&Approval>) -> String {
    match candidate {
        Some(candidate) => format!(
            "Approve this unverified Unity CLI?\n\n\
             Hub has not verified who made this file. It runs with your user account's permissions \
             and can control the Unity Editor and change projects. Unity CLI integration is \
             experimental in both Creator Hub and Unity.\n\n\
             {}\nSHA-256 {}\n\n\
             Hub keeps a private retained copy named by hash for approved AI connections. \
             Existing AI connections stay unchanged until you approve setup or Apply.",
            candidate.path.display(),
            candidate.sha256
        ),
        None => "Withdraw approval for your local Unity CLI?\n\n\
                 Future connections will not use this local Unity CLI unless you approve it again. \
                 Existing AI connections keep their previous copy until you update them with setup or Apply."
            .into(),
    }
}

pub(super) fn choose(app: &AppHandle, root: &Path, command: &str) -> Result<Value, String> {
    let path = match command {
        "approve_path_unity_cli" => match scan_path(std::env::var_os("PATH").as_deref()) {
            PathScan::Safe(candidate) => Some(candidate),
            PathScan::Unsafe(_) => {
                return Err(format!(
                    "The unity file on PATH cannot be approved. {UNSAFE}"
                ))
            }
            PathScan::None => {
                return Err(
                    "No unity executable was found on PATH. Choose a Unity CLI file instead."
                        .into(),
                )
            }
        },
        "choose_local_unity_cli" => {
            let Some(file) = app.dialog().file().blocking_pick_file() else {
                return Ok(local_status(root));
            };
            Some(file.into_path().map_err(|_| "Choose a local file.")?)
        }
        "withdraw_unity_cli" => None,
        _ => return Err("Unsupported local Unity CLI action.".into()),
    };
    let button = if path.is_some() {
        "Approve"
    } else {
        "Withdraw"
    };
    approve(root, path, |candidate| {
        confirm_dialog(
            app,
            "Local unverified Unity CLI",
            approval_dialog_message(candidate),
            button,
        ) && crate::service::recheck_local_owner(app).is_ok()
    })?;
    Ok(local_status(root))
}

fn sanitize_version(raw: &str) -> Option<String> {
    let line = raw
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())?;
    let clean: String = line
        .chars()
        .filter(|c| !c.is_control())
        .take(128)
        .collect();
    let trimmed = clean.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_owned())
    }
}

fn probe_version_with_timeout(retained_path: &Path, timeout: Duration) -> Option<String> {
    let mut child = Command::new(retained_path)
        .arg("--version")
        .env("UNITY_NO_UPDATE_CHECK", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.take(4096).read_to_end(&mut buf);
        let _ = tx.send(buf);
    });
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    if !status.is_some_and(|s| s.success()) {
        return None;
    }
    let remaining = deadline.saturating_duration_since(Instant::now());
    let output = rx.recv_timeout(remaining).ok()?;
    let text = String::from_utf8_lossy(&output);
    sanitize_version(&text)
}

fn cached_version(sha256: &str, retained_path: &Path) -> Option<String> {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(map) = cache.lock() {
        if let Some(version) = map.get(sha256) {
            return Some(version.clone());
        }
    }
    let version = probe_version_with_timeout(retained_path, VERSION_TIMEOUT)?;
    if let Ok(mut map) = cache.lock() {
        if map.len() < 32 {
            map.insert(sha256.to_owned(), version.clone());
        }
    }
    Some(version)
}

fn project_requirements(project: Option<&str>, cli_label: &str) -> (bool, String) {
    let Some(project) = project.map(str::trim).filter(|p| !p.is_empty()) else {
        return (
            false,
            format!(
                "{cli_label} ready. Select a Unity 6 project with com.unity.pipeline to enable it."
            ),
        );
    };
    let path = Path::new(project);
    let u6 = unity_cli::unity_six(path);
    let pipe = unity_cli::has_pipeline(path);
    match (u6, pipe) {
        (true, true) => (
            true,
            format!(
                "{cli_label} and com.unity.pipeline detected. Optional; experimental in both Creator Hub and Unity."
            ),
        ),
        (false, true) => (
            false,
            format!("{cli_label} ready. This project is missing Unity 6."),
        ),
        (true, false) => (
            false,
            format!("{cli_label} ready. This project is missing com.unity.pipeline."),
        ),
        (false, false) => (
            false,
            format!(
                "{cli_label} ready. This project is missing Unity 6 and com.unity.pipeline."
            ),
        ),
    }
}

fn missing_project_error(project: &str) -> String {
    let path = Path::new(project);
    let u6 = unity_cli::unity_six(path);
    let pipe = unity_cli::has_pipeline(path);
    match (u6, pipe) {
        (false, true) => "Optional Unity CLI needs Unity 6 in the selected project. Use the normal Creator Works connection instead.".into(),
        (true, false) => "Optional Unity CLI needs com.unity.pipeline in the selected project. Use the normal Creator Works connection instead.".into(),
        _ => "Optional Unity CLI needs Unity 6 and com.unity.pipeline in the selected project. Use the normal Creator Works connection instead.".into(),
    }
}

fn local_status(root: &Path) -> Value {
    status_at(
        Ok(root.to_path_buf()),
        unity_cli::detected(),
        std::env::var_os("PATH").as_deref(),
        None,
        unity_cli::saved_mode().ok().flatten(),
    )
    .local
}

pub(crate) fn status(project: Option<&str>) -> unity_cli::Status {
    status_at(
        store(),
        unity_cli::detected(),
        std::env::var_os("PATH").as_deref(),
        project,
        unity_cli::saved_mode().ok().flatten(),
    )
}

fn status_at(
    root: Result<PathBuf, String>,
    pinned: Option<PathBuf>,
    path_env: Option<&OsStr>,
    project: Option<&str>,
    saved_mode: Option<bool>,
) -> unity_cli::Status {
    let pinned_ver = pinned_version();
    let stored = root
        .as_ref()
        .map(|r| selection_at(r, RECORD, CHANGED))
        .map_err(Clone::clone);
    let has_withdraw_record = matches!(&stored, Ok(Ok(Some(_))));

    if let Some(pinned_path) = pinned {
        let (can_enable, message) =
            project_requirements(project, &format!("Pinned Unity CLI {pinned_ver}"));
        return unity_cli::Status {
            available: true,
            enabled: saved_mode == Some(true) && can_enable,
            can_enable,
            message,
            local: json!({
                "state": "pinned",
                "pinnedVersion": pinned_ver,
                "path": pinned_path,
                "sha256": Value::Null,
                "version": pinned_ver,
                "detectedPath": Value::Null,
                "canApprovePath": false,
                "canWithdraw": has_withdraw_record,
                "issue": Value::Null,
            }),
        };
    }

    let scan = scan_path(path_env);
    let safe_path = match &scan {
        PathScan::Safe(p) => Some(p.clone()),
        _ => None,
    };

    match (root, stored) {
        (Ok(root), Ok(Ok(Some(approval)))) => match verify_approved(&root, &approval) {
            Ok(retained_path) => {
                let version = cached_version(&approval.sha256, &retained_path);
                let label = match &version {
                    Some(ver) => format!("Approved local Unity CLI ({ver})"),
                    None => "Approved local Unity CLI".into(),
                };
                let (can_enable, message) = project_requirements(project, &label);
                let other_path = safe_path.filter(|p| *p != approval.path);
                unity_cli::Status {
                    available: true,
                    enabled: saved_mode == Some(true) && can_enable,
                    can_enable,
                    message,
                    local: json!({
                        "state": "approved",
                        "pinnedVersion": pinned_ver,
                        "path": approval.path,
                        "sha256": approval.sha256,
                        "version": version,
                        "detectedPath": other_path,
                        "canApprovePath": other_path.is_some(),
                        "canWithdraw": true,
                        "issue": Value::Null,
                    }),
                }
            }
            Err(_) => unity_cli::Status {
                available: false,
                enabled: false,
                can_enable: false,
                message: CHANGED.into(),
                local: json!({
                    "state": "changed",
                    "pinnedVersion": pinned_ver,
                    "path": approval.path,
                    "sha256": approval.sha256,
                    "version": Value::Null,
                    "detectedPath": safe_path,
                    "canApprovePath": safe_path.is_some(),
                    "canWithdraw": true,
                    "issue": CHANGED,
                }),
            },
        },
        (Err(_), _) | (_, Err(_)) | (_, Ok(Err(_))) => unity_cli::Status {
            available: false,
            enabled: false,
            can_enable: false,
            message: CHANGED.into(),
            local: json!({
                "state": "changed",
                "pinnedVersion": pinned_ver,
                "path": Value::Null,
                "sha256": Value::Null,
                "version": Value::Null,
                "detectedPath": Value::Null,
                "canApprovePath": false,
                "canWithdraw": false,
                "issue": CHANGED,
            }),
        },
        (Ok(_), Ok(Ok(None))) => match scan {
            PathScan::Safe(candidate) => unity_cli::Status {
                available: false,
                enabled: false,
                can_enable: false,
                message: format!(
                    "A different Unity CLI was found at {}. Hub supports pinned Unity CLI {pinned_ver}. You can approve yours or choose another file.",
                    candidate.display()
                ),
                local: json!({
                    "state": "path_found",
                    "pinnedVersion": pinned_ver,
                    "path": Value::Null,
                    "sha256": Value::Null,
                    "version": Value::Null,
                    "detectedPath": candidate,
                    "canApprovePath": true,
                    "canWithdraw": false,
                    "issue": Value::Null,
                }),
            },
            PathScan::Unsafe(candidate) => unity_cli::Status {
                available: false,
                enabled: false,
                can_enable: false,
                message: format!(
                    "A different Unity CLI was found at {}, but it is not an owned regular executable without links or group/other write access. Hub supports pinned Unity CLI {pinned_ver}. Choose a safe Unity CLI file to approve it.",
                    candidate.display()
                ),
                local: json!({
                    "state": "path_unsafe",
                    "pinnedVersion": pinned_ver,
                    "path": Value::Null,
                    "sha256": Value::Null,
                    "version": Value::Null,
                    "detectedPath": candidate,
                    "canApprovePath": false,
                    "canWithdraw": false,
                    "issue": UNSAFE,
                }),
            },
            PathScan::None => unity_cli::Status {
                available: false,
                enabled: false,
                can_enable: false,
                message: format!(
                    "No supported Unity CLI ({pinned_ver}) found. Creator Works does not need it. You can choose a local Unity CLI file to approve it."
                ),
                local: json!({
                    "state": "missing",
                    "pinnedVersion": pinned_ver,
                    "path": Value::Null,
                    "sha256": Value::Null,
                    "version": Value::Null,
                    "detectedPath": Value::Null,
                    "canApprovePath": false,
                    "canWithdraw": false,
                    "issue": Value::Null,
                }),
            },
        },
    }
}

fn current_source(root: &Path, pinned: Option<PathBuf>) -> Result<Source, String> {
    if let Some(path) = pinned {
        return pinned_source(path);
    }
    let Some(approval) = selection_at(root, RECORD, CHANGED)? else {
        return Err(
            "No pinned or approved Unity CLI found. Nothing was executed or installed.".into(),
        );
    };
    let retained = verify_approved(root, &approval)?;
    Ok(Source::Approved { approval, retained })
}

impl Target {
    fn command(&self) -> &Path {
        match &self.source {
            Source::Pinned { path, .. } => path,
            Source::Approved { retained, .. } => retained,
        }
    }

    fn verify(&self, root: &Path) -> Result<(), String> {
        match &self.source {
            Source::Pinned { path, .. } => {
                if !unity_cli::verified_pinned(path) {
                    return Err(
                        "Pinned Unity CLI changed during verification. No client was connected."
                            .into(),
                    );
                }
                Ok(())
            }
            Source::Approved { approval, retained } => {
                if selection_at(root, RECORD, CHANGED)?.as_ref() != Some(approval) {
                    return Err(CHANGED.into());
                }
                let verified_path = verify_approved(root, approval)?;
                if verified_path != *retained {
                    return Err(
                        "Retained local Unity CLI path changed. No client was connected.".into(),
                    );
                }
                Ok(())
            }
        }
    }
}

impl Plan {
    pub(super) fn verify(&self, root: &Path) -> Result<(), String> {
        match self {
            Plan::Keep | Plan::Remove => Ok(()),
            Plan::Add(target) => target.verify(root),
        }
    }

    pub(super) fn connect_notice(&self, removed_clients: &[&str]) -> Option<String> {
        match self {
            Plan::Keep => None,
            Plan::Remove => {
                if removed_clients.is_empty() {
                    None
                } else {
                    Some(format!(
                        "Optional Unity CLI: removing Hub's creator-unity-cli entry from {}.",
                        removed_clients.join(", ")
                    ))
                }
            }
            Plan::Add(target) => Some(match &target.source {
                Source::Pinned {
                    path,
                    version,
                    sha256,
                } => format!(
                    "Optional Unity CLI (experimental): adding creator-unity-cli\n\
                     Pinned official Unity CLI {version}\n\
                     {}\nSHA-256 {sha256}",
                    path.display()
                ),
                Source::Approved { approval, retained } => format!(
                    "Optional Unity CLI (experimental, unverified publisher): adding creator-unity-cli\n\
                     Approved file: {}\n\
                     Retained copy: {}\n\
                     SHA-256 {}",
                    approval.path.display(),
                    retained.display(),
                    approval.sha256
                ),
            }),
        }
    }
}

pub(crate) fn planned_mode() -> Option<Option<bool>> {
    CONNECTION.with_borrow(|value| {
        value.as_ref().map(|connection| match &connection.cli {
            Plan::Keep => None,
            Plan::Remove => Some(false),
            Plan::Add(_) => Some(true),
        })
    })
}

pub(crate) fn planned_entry(project: &str) -> Option<Result<Value, String>> {
    CONNECTION.with_borrow(|value| {
        let connection = value.as_ref()?;
        match &connection.cli {
            Plan::Add(target) => Some(
                target
                    .verify(&connection.root)
                    .map(|()| unity_cli::command_entry(target.command(), project)),
            ),
            Plan::Keep | Plan::Remove => None,
        }
    })
}

pub(super) fn plan(root: &Path, command: &str, args: &Value) -> Result<Plan, String> {
    plan_with(
        root,
        command,
        args,
        unity_cli::detected(),
        unity_cli::saved_mode()?,
    )
}

fn plan_with(
    root: &Path,
    command: &str,
    args: &Value,
    pinned: Option<PathBuf>,
    saved_mode: Option<bool>,
) -> Result<Plan, String> {
    let project = if command == "one_click_setup" {
        args["unityProjectPath"].as_str()
    } else {
        args["channel"]["unity_project_path"].as_str()
    }
    .ok_or("Missing project.")?;
    let project_norm = crate::normalized_existing_path(PathBuf::from(project))
        .to_string_lossy()
        .into_owned();

    if command == "one_click_setup" {
        let configure = args.get("configureUnityCli").and_then(Value::as_bool);
        let consent = args.get("unityCliConsent").and_then(Value::as_str);
        unity_cli::require_consent(configure, consent)?;
        return match configure {
            Some(true) => {
                if !unity_cli::unity_six(Path::new(&project_norm))
                    || !unity_cli::has_pipeline(Path::new(&project_norm))
                {
                    return Err(missing_project_error(&project_norm));
                }
                let source = current_source(root, pinned)?;
                Ok(Plan::Add(Target {
                    source,
                    project: project_norm,
                }))
            }
            Some(false) => Ok(Plan::Remove),
            None => plan_from_saved(root, &project_norm, pinned, saved_mode),
        };
    }

    plan_from_saved(root, &project_norm, pinned, saved_mode)
}

fn plan_from_saved(
    root: &Path,
    project: &str,
    pinned: Option<PathBuf>,
    saved_mode: Option<bool>,
) -> Result<Plan, String> {
    match saved_mode {
        None => Ok(Plan::Keep),
        Some(false) => Ok(Plan::Remove),
        Some(true) => {
            if !unity_cli::unity_six(Path::new(project))
                || !unity_cli::has_pipeline(Path::new(project))
            {
                return Ok(Plan::Remove);
            }
            if let Some(path) = pinned {
                return Ok(Plan::Add(Target {
                    source: pinned_source(path)?,
                    project: project.to_owned(),
                }));
            }
            match selection_at(root, RECORD, CHANGED)? {
                Some(approval) => {
                    let retained = verify_approved(root, &approval)?;
                    Ok(Plan::Add(Target {
                        source: Source::Approved { approval, retained },
                        project: project.to_owned(),
                    }))
                }
                None => Ok(Plan::Keep),
            }
        }
    }
}

fn toml_value_to_json(value: &toml_edit::Value) -> Result<Value, String> {
    match value {
        toml_edit::Value::String(s) => Ok(Value::String(s.value().clone())),
        toml_edit::Value::Integer(i) => Ok(json!(i.value())),
        toml_edit::Value::Float(f) => Ok(json!(f.value())),
        toml_edit::Value::Boolean(b) => Ok(Value::Bool(*b.value())),
        toml_edit::Value::Datetime(d) => Ok(Value::String(d.value().to_string())),
        toml_edit::Value::Array(arr) => {
            let mut items = Vec::with_capacity(arr.len());
            for item in arr.iter() {
                items.push(toml_value_to_json(item)?);
            }
            Ok(Value::Array(items))
        }
        toml_edit::Value::InlineTable(tbl) => {
            let mut map = serde_json::Map::new();
            for (k, v) in tbl.iter() {
                map.insert(k.to_owned(), toml_value_to_json(v)?);
            }
            Ok(Value::Object(map))
        }
    }
}

fn toml_item_to_json(item: &toml_edit::Item) -> Result<Value, String> {
    match item {
        toml_edit::Item::Value(v) => toml_value_to_json(v),
        toml_edit::Item::Table(tbl) => {
            let mut map = serde_json::Map::new();
            for (k, v) in tbl.iter() {
                map.insert(k.to_owned(), toml_item_to_json(v)?);
            }
            Ok(Value::Object(map))
        }
        toml_edit::Item::ArrayOfTables(arr) => {
            let mut items = Vec::with_capacity(arr.len());
            for tbl in arr.iter() {
                let mut map = serde_json::Map::new();
                for (k, v) in tbl.iter() {
                    map.insert(k.to_owned(), toml_item_to_json(v)?);
                }
                items.push(Value::Object(map));
            }
            Ok(Value::Array(items))
        }
        toml_edit::Item::None => Ok(Value::Null),
    }
}

fn extract_entry(format: Format, text: Option<&str>) -> Result<Option<Value>, String> {
    let Some(text) = text else {
        return Ok(None);
    };
    if text.trim().is_empty() {
        return Ok(None);
    }
    match format {
        Format::Codex => {
            let doc = text
                .parse::<toml_edit::Document>()
                .map_err(|_| "Invalid Codex settings.")?;
            let Some(servers) = doc.get("mcp_servers") else {
                return Ok(None);
            };
            let servers = servers
                .as_table_like()
                .ok_or("Codex mcp_servers must be a table.")?;
            match servers.get(unity_cli::ID) {
                Some(item) => Ok(Some(toml_item_to_json(item)?)),
                None => Ok(None),
            }
        }
        Format::Json | Format::OpenCode => {
            let open = matches!(format, Format::OpenCode);
            if !open {
                serde_json::from_str::<Value>(text).map_err(|_| "Invalid client JSON.")?;
            }
            let doc = jsonc::parse_unambiguous(text)?;
            let key = if open { "mcp" } else { "mcpServers" };
            let Some(servers) = doc.as_object().ok_or("Client settings must be an object.")?.get(key) else {
                return Ok(None);
            };
            let servers = servers
                .as_object()
                .ok_or("Client MCP settings must be an object.")?;
            Ok(servers.get(unity_cli::ID).cloned())
        }
    }
}

fn safe_cli_env(vars: &serde_json::Map<String, Value>) -> bool {
    if vars.values().any(|v| !v.is_string()) {
        return false;
    }
    if crate::client_migration::safe_environment(vars.keys().map(String::as_str)).is_err() {
        return false;
    }
    !vars.keys().any(|key| {
        let upper = key.to_ascii_uppercase();
        key.is_empty()
            || key.contains(['=', '\0'])
            || upper.starts_with("NODE_")
            || upper.starts_with("LD_")
            || upper == "DYLD_INSERT_LIBRARIES"
    })
}

fn is_valid_owned_entry(format: Format, entry: &Value) -> bool {
    let Some(obj) = entry.as_object() else {
        return false;
    };
    let open = matches!(format, Format::OpenCode);
    let allowed: &[&str] = if open {
        &["command", "type", "enabled", "environment"]
    } else {
        &["command", "args", "env"]
    };
    if obj.keys().any(|k| !allowed.contains(&k.as_str())) {
        return false;
    }
    if open
        && (entry["type"] != "local"
            || entry.get("enabled").is_some_and(|v| !v.is_boolean()))
    {
        return false;
    }
    let env_key = if open { "environment" } else { "env" };
    let Some(vars) = entry.get(env_key).and_then(Value::as_object) else {
        return false;
    };
    if !safe_cli_env(vars) {
        return false;
    }
    unity_cli::is_owned_json(entry, open)
}

pub(super) fn preflight_client(
    format: Format,
    before: Option<&str>,
    plan: &Plan,
) -> Result<ClientEffect, String> {
    if matches!(plan, Plan::Keep) {
        return Ok(ClientEffect::Unchanged);
    }
    let existing = extract_entry(format, before)?;
    let has_owned = match &existing {
        Some(entry) => {
            if !is_valid_owned_entry(format, entry) {
                return Err("Foreign creator-unity-cli entry.".into());
            }
            true
        }
        None => false,
    };
    if matches!(plan, Plan::Add(_)) {
        if let Some(text) = before.filter(|t| !t.trim().is_empty()) {
            let duplicate = match format {
                Format::Codex => {
                    let doc = text
                        .parse::<toml_edit::Document>()
                        .map_err(|_| "Invalid Codex settings.")?;
                    doc.get("mcp_servers")
                        .and_then(|s| s.as_table_like())
                        .is_some_and(unity_cli::has_duplicate_toml)
                }
                Format::Json | Format::OpenCode => {
                    let open = matches!(format, Format::OpenCode);
                    let doc = jsonc::parse_unambiguous(text)?;
                    let key = if open { "mcp" } else { "mcpServers" };
                    doc.get(key)
                        .and_then(Value::as_object)
                        .is_some_and(|servers| unity_cli::has_duplicate_json(servers, open))
                }
            };
            if duplicate {
                return Err("Client already has another Unity CLI MCP server.".into());
            }
        }
    }
    Ok(match plan {
        Plan::Keep => ClientEffect::Unchanged,
        Plan::Add(_) => {
            if has_owned {
                ClientEffect::Update
            } else {
                ClientEffect::Add
            }
        }
        Plan::Remove => {
            if has_owned {
                ClientEffect::Remove
            } else {
                ClientEffect::Unchanged
            }
        }
    })
}

fn matches_target(
    format: Format,
    entry: &Value,
    expected_command: &str,
    expected_project: Option<&str>,
) -> bool {
    let Some(obj) = entry.as_object() else {
        return false;
    };
    let expected_env = json!({
        "CREATOR_WORKS_CONFIG_OWNER": unity_cli::OWNER,
        "UNITY_NO_UPDATE_CHECK": "1",
    });
    let project_matches = |proj: &str| {
        if proj.is_empty() {
            return false;
        }
        match expected_project {
            Some(expected) => {
                crate::normalized_existing_path(PathBuf::from(proj))
                    == crate::normalized_existing_path(PathBuf::from(expected))
            }
            None => true,
        }
    };
    if matches!(format, Format::OpenCode) {
        if obj.len() != 4
            || entry["type"] != "local"
            || entry["enabled"] != true
            || entry["environment"] != expected_env
        {
            return false;
        }
        let Some(cmd) = entry["command"].as_array() else {
            return false;
        };
        cmd.len() == 4
            && cmd[0].as_str() == Some(expected_command)
            && cmd[1].as_str() == Some("mcp")
            && cmd[2].as_str() == Some("--project-path")
            && cmd[3].as_str().is_some_and(project_matches)
    } else {
        if obj.len() != 3 || entry["command"].as_str() != Some(expected_command) || entry["env"] != expected_env {
            return false;
        }
        let Some(args) = entry["args"].as_array() else {
            return false;
        };
        args.len() == 3
            && args[0].as_str() == Some("mcp")
            && args[1].as_str() == Some("--project-path")
            && args[2].as_str().is_some_and(project_matches)
    }
}

pub(super) fn check_unchanged(
    format: Format,
    before: Option<&str>,
    after: &str,
) -> Result<(), String> {
    if extract_entry(format, before)? != extract_entry(format, Some(after))? {
        return Err(
            "Unexpected creator-unity-cli change. Existing files were kept.".into(),
        );
    }
    Ok(())
}

pub(super) fn check_output(
    format: Format,
    before: Option<&str>,
    after: &str,
    plan: &Plan,
    root: &Path,
) -> Result<(), String> {
    let old = extract_entry(format, before)?;
    let new = extract_entry(format, Some(after))?;
    match plan {
        Plan::Keep => {
            if old != new {
                return Err(
                    "Unexpected creator-unity-cli change. Existing files were kept.".into(),
                );
            }
            Ok(())
        }
        Plan::Remove => {
            if old
                .as_ref()
                .is_some_and(|e| !is_valid_owned_entry(format, e))
            {
                return Err(
                    "Foreign creator-unity-cli entry cannot be removed. Existing files were kept."
                        .into(),
                );
            }
            if new.is_some() {
                return Err(
                    "The retained connection still contains creator-unity-cli. Existing files were kept."
                        .into(),
                );
            }
            Ok(())
        }
        Plan::Add(target) => {
            if old
                .as_ref()
                .is_some_and(|e| !is_valid_owned_entry(format, e))
            {
                return Err(
                    "Foreign creator-unity-cli entry cannot be overwritten. Existing files were kept."
                        .into(),
                );
            }
            let entry = new.as_ref().ok_or(
                "The retained connection is missing the approved creator-unity-cli entry. Existing files were kept.",
            )?;
            let cmd = target.command().display().to_string();
            let expected_project = if target.project.is_empty() {
                None
            } else {
                Some(target.project.as_str())
            };
            if !matches_target(format, entry, &cmd, expected_project) {
                return Err(
                    "The retained creator-unity-cli entry does not match the current Unity CLI approval. Existing files were kept."
                        .into(),
                );
            }
            target.verify(root)
        }
    }
}

pub(super) fn recovery_plan(
    root: &Path,
    format: Format,
    before: Option<&str>,
    after: &str,
) -> Result<Plan, String> {
    recovery_plan_with(root, format, before, after, unity_cli::detected())
}

fn recovery_plan_with(
    root: &Path,
    format: Format,
    before: Option<&str>,
    after: &str,
    pinned: Option<PathBuf>,
) -> Result<Plan, String> {
    let old = extract_entry(format, before)?;
    let new = extract_entry(format, Some(after))?;
    if old == new {
        return Ok(Plan::Keep);
    }
    if new.is_none() {
        return Ok(Plan::Remove);
    }
    let source = current_source(root, pinned)?;
    Ok(Plan::Add(Target {
        source,
        project: String::new(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_source::{with_connection, Connection};
    use std::fs::Permissions;
    use std::os::unix::fs::{symlink, PermissionsExt};

    fn fixture() -> tempfile::TempDir {
        tempfile::Builder::new()
            .permissions(Permissions::from_mode(0o700))
            .tempdir()
            .unwrap()
    }

    fn make_project(root: &Path, name: &str, unity6: bool, pipeline: bool) -> PathBuf {
        let project = root.join(name);
        fs::create_dir_all(project.join("Assets")).unwrap();
        fs::create_dir_all(project.join("Packages")).unwrap();
        fs::create_dir_all(project.join("ProjectSettings")).unwrap();
        let ver = if unity6 { "6000.0.1f1" } else { "2022.3.10f1" };
        fs::write(
            project.join("ProjectSettings/ProjectVersion.txt"),
            format!("m_EditorVersion: {ver}\n"),
        )
        .unwrap();
        let deps = if pipeline {
            json!({"dependencies": {"com.unity.pipeline": "1.0.0"}})
        } else {
            json!({"dependencies": {"com.unity.textmeshpro": "3.0.6"}})
        };
        fs::write(project.join("Packages/manifest.json"), deps.to_string()).unwrap();
        project
    }

    fn make_executable(path: &Path, bytes: &[u8]) {
        fs::write(path, bytes).unwrap();
        fs::set_permissions(path, Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn approval_cancel_toctou_change_missing_and_withdraw_preserve_retained_copy() {
        let dir = fixture();
        let root = dir.path();
        let cli = root.join("unity");
        let v1 = b"#!/bin/sh\necho 1.0.0-test.1\n";
        let v2 = b"#!/bin/sh\necho 1.0.0-test.2\n";
        make_executable(&cli, v1);

        // Cancel does not write approval or retain a copy.
        assert!(!approve(root, Some(cli.clone()), |candidate| {
            let msg = approval_dialog_message(candidate);
            assert!(msg.contains(&cli.display().to_string()));
            assert!(msg.contains(&hash(v1)));
            assert!(msg.contains("not verified who made"));
            assert!(msg.contains("control the Unity Editor"));
            assert!(msg.contains("experimental"));
            false
        })
        .unwrap());
        assert!(!root.join(RECORD).exists());
        assert!(!retained_binary(root, &hash(v1)).exists());

        // File changed during approval dialog fails and writes nothing.
        assert!(approve(root, Some(cli.clone()), |_| {
            make_executable(&cli, v2);
            true
        })
        .is_err());
        assert!(selection_at(root, RECORD, CHANGED).unwrap().is_none());

        // Approving retains a private 0700 copy named by hash and writes 0600 record.
        assert!(approve(root, Some(cli.clone()), |_| true).unwrap());
        let record = root.join(RECORD);
        assert_eq!(fs::metadata(&record).unwrap().mode() & 0o777, 0o600);
        let retained_v2 = retained_binary(root, &hash(v2));
        assert_eq!(fs::metadata(retained_dir(root, &hash(v2))).unwrap().mode() & 0o7777, 0o700);
        assert_eq!(fs::metadata(&retained_v2).unwrap().mode() & 0o777, 0o700);
        assert_eq!(fs::read(&retained_v2).unwrap(), v2);
        // MCP approved.json is completely untouched and compatible.
        assert!(!root.join("approved.json").exists());

        // Status runs --version on the retained copy and reports exact project requirements.
        let project = make_project(root, "proj-ok", true, true);
        let st = status_at(Ok(root.to_path_buf()), None, None, Some(project.to_str().unwrap()), None);
        assert!(st.available);
        assert!(st.can_enable);
        assert_eq!(st.local["state"], "approved");
        assert_eq!(st.local["version"], "1.0.0-test.2");
        assert!(st.message.contains("1.0.0-test.2"));

        // Modifying the original reports changed and never modifies the retained copy.
        make_executable(&cli, v1);
        let st_changed = status_at(Ok(root.to_path_buf()), None, None, Some(project.to_str().unwrap()), None);
        assert!(!st_changed.available);
        assert!(!st_changed.can_enable);
        assert_eq!(st_changed.local["state"], "changed");
        assert_eq!(fs::read(&retained_v2).unwrap(), v2);

        // Removing the original also reports changed, while retained copy stays intact.
        fs::remove_file(&cli).unwrap();
        let st_missing = status_at(Ok(root.to_path_buf()), None, None, Some(project.to_str().unwrap()), None);
        assert!(!st_missing.available);
        assert_eq!(st_missing.local["state"], "changed");
        assert_eq!(fs::read(&retained_v2).unwrap(), v2);

        // Withdraw cancel keeps record; withdraw confirm clears record and keeps retained copy.
        assert!(!approve(root, None, |_| false).unwrap());
        assert!(selection_at(root, RECORD, CHANGED).unwrap().is_some());
        assert!(approve(root, None, |_| true).unwrap());
        assert!(selection_at(root, RECORD, CHANGED).unwrap().is_none());
        assert_eq!(fs::read(&retained_v2).unwrap(), v2);
    }

    #[test]
    fn unsafe_files_never_reach_consent_and_unapproved_files_are_never_executed() {
        let dir = fixture();
        let root = dir.path();
        let marker = root.join("executed-marker");
        let bin_dir = root.join("bin");
        fs::create_dir(&bin_dir).unwrap();
        let cli = bin_dir.join("unity");
        let script = format!("#!/bin/sh\ntouch {}\necho 9.9.9\n", marker.display());
        make_executable(&cli, script.as_bytes());

        // Discovering on PATH must NEVER execute the unapproved file or claim a version.
        let project = make_project(root, "proj", true, true);
        let st = status_at(
            Ok(root.to_path_buf()),
            None,
            Some(bin_dir.as_os_str()),
            Some(project.to_str().unwrap()),
            None,
        );
        assert!(!st.available);
        assert!(!st.can_enable);
        assert_eq!(st.local["state"], "path_found");
        assert_eq!(st.local["canApprovePath"], true);
        assert!(st.local["version"].is_null());
        assert!(st.message.contains("different Unity CLI"));
        assert!(st.message.contains(&pinned_version()));
        assert!(!st.message.contains("9.9.9"));
        assert!(!marker.exists());

        // Unsafe files never reach the consent callback.
        let refused = |p| assert!(approve(root, Some(p), |_| panic!("unsafe cli")).is_err());
        let non_exec = root.join("non-exec");
        fs::write(&non_exec, b"echo hi").unwrap();
        fs::set_permissions(&non_exec, Permissions::from_mode(0o600)).unwrap();
        refused(non_exec);

        let link = root.join("link-unity");
        symlink(&cli, &link).unwrap();
        refused(link);

        let dir_cli = root.join("dir-unity");
        fs::create_dir(&dir_cli).unwrap();
        refused(dir_cli);

        for mode in [0o775, 0o757, 0o4755] {
            fs::set_permissions(&cli, Permissions::from_mode(mode)).unwrap();
            refused(cli.clone());
        }
        fs::set_permissions(&cli, Permissions::from_mode(0o755)).unwrap();
        fs::hard_link(&cli, root.join("hardlink-unity")).unwrap();
        refused(cli);
        assert!(!marker.exists());
    }

    #[test]
    fn pinned_cli_is_preferred_and_missing_project_requirements_are_reported_exactly() {
        let dir = fixture();
        let root = dir.path();
        let local_cli = root.join("unity");
        make_executable(&local_cli, b"#!/bin/sh\necho 1.0.0-beta.13\n");
        approve(root, Some(local_cli), |_| true).unwrap();

        let p_ok = make_project(root, "ok", true, true);
        let p_no_u6 = make_project(root, "no-u6", false, true);
        let p_no_pipe = make_project(root, "no-pipe", true, false);
        let p_neither = make_project(root, "neither", false, false);

        // Pinned CLI wins over local approval when present.
        let pinned_path = root.join("pinned-unity");
        let st_pinned = status_at(
            Ok(root.to_path_buf()),
            Some(pinned_path.clone()),
            None,
            Some(p_ok.to_str().unwrap()),
            None,
        );
        assert!(st_pinned.available);
        assert!(st_pinned.can_enable);
        assert_eq!(st_pinned.local["state"], "pinned");
        assert_eq!(st_pinned.local["canWithdraw"], true);
        assert!(st_pinned.message.contains(&pinned_version()));

        // Exact missing requirement messages for both pinned and approved CLI.
        for pinned in [Some(pinned_path), None] {
            let s1 = status_at(Ok(root.to_path_buf()), pinned.clone(), None, Some(p_no_u6.to_str().unwrap()), None);
            assert!(!s1.can_enable);
            assert!(s1.message.contains("missing Unity 6."));
            assert!(!s1.message.contains("com.unity.pipeline"));

            let s2 = status_at(Ok(root.to_path_buf()), pinned.clone(), None, Some(p_no_pipe.to_str().unwrap()), None);
            assert!(!s2.can_enable);
            assert!(s2.message.contains("missing com.unity.pipeline."));
            assert!(!s2.message.contains("Unity 6"));

            let s3 = status_at(Ok(root.to_path_buf()), pinned, None, Some(p_neither.to_str().unwrap()), None);
            assert!(!s3.can_enable);
            assert!(s3.message.contains("missing Unity 6 and com.unity.pipeline."));
        }
    }

    #[test]
    fn failing_or_slow_version_probe_never_breaks_status() {
        let dir = fixture();
        let root = dir.path();
        let failing = root.join("unity-fail");
        make_executable(&failing, b"#!/bin/sh\nexit 1\n");
        approve(root, Some(failing), |_| true).unwrap();
        let project = make_project(root, "proj", true, true);
        let st = status_at(Ok(root.to_path_buf()), None, None, Some(project.to_str().unwrap()), None);
        assert!(st.available);
        assert!(st.can_enable);
        assert_eq!(st.local["state"], "approved");
        assert!(st.local["version"].is_null());

        let slow = root.join("unity-slow");
        make_executable(&slow, b"#!/bin/sh\nsleep 2\necho 1.0.0-slow\n");
        let started = Instant::now();
        assert!(probe_version_with_timeout(&slow, Duration::from_millis(100)).is_none());
        assert!(started.elapsed() < Duration::from_secs(1));

        // Exiting immediately while a background child still holds stdout must still be bounded.
        let bg = root.join("unity-bg-stdout");
        make_executable(&bg, b"#!/bin/sh\nsleep 2 &\nexit 0\n");
        let started = Instant::now();
        assert!(probe_version_with_timeout(&bg, Duration::from_millis(200)).is_none());
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn all_four_clients_add_update_remove_keep_foreign_and_verify_recovery() {
        let _scope = crate::integration_context::Scope::enter().unwrap();
        let dir = fixture();
        let root = dir.path();
        let project = make_project(root, "proj", true, true);
        let project_str = project.display().to_string();

        let cli_v1 = root.join("unity-v1");
        let b1 = b"#!/bin/sh\necho 1.0.0-beta.13\n";
        make_executable(&cli_v1, b1);
        approve(root, Some(cli_v1.clone()), |_| true).unwrap();
        let retained_v1 = retained_binary(root, &hash(b1));

        let cli_v2 = root.join("unity-v2");
        let b2 = b"#!/bin/sh\necho 1.0.0-beta.14\n";
        make_executable(&cli_v2, b2);

        let target_v1 = Target {
            source: Source::Approved {
                approval: selection_at(root, RECORD, CHANGED).unwrap().unwrap(),
                retained: retained_v1.clone(),
            },
            project: project_str.clone(),
        };
        let plan_add_v1 = Plan::Add(target_v1.clone());
        let notice = plan_add_v1.connect_notice(&[]).unwrap();
        assert!(notice.contains("creator-unity-cli"));
        assert!(notice.contains(&cli_v1.display().to_string()));
        assert!(notice.contains(&retained_v1.display().to_string()));
        assert!(notice.contains(&hash(b1)));

        let channel = crate::ProjectChannel {
            id: "c1".into(),
            name: "proj".into(),
            unity_project_path: project_str.clone(),
            scene_path: None,
            enabled: true,
            extra: Default::default(),
        };

        let mut conn = Connection::new(root.to_path_buf(), None, b"node", b"built");
        conn.stage(b"node", b"built").unwrap();
        conn.cli = plan_add_v1.clone();
        let (node, server) = conn.command();

        let mut outputs: Vec<(Format, String)> = Vec::new();
        with_connection(conn, || {
            assert_eq!(unity_cli::mode().unwrap(), Some(true));
            let entry = unity_cli::entry(&project_str).unwrap();
            assert_eq!(entry["command"], retained_v1.display().to_string());

            // 1. Codex
            let codex_base = crate::build_codex_mcp_config("", &channel, &node, &server, "core").unwrap();
            let codex_added = unity_cli::augment_toml(codex_base, &project_str).unwrap();
            assert!(codex_added.contains(&retained_v1.display().to_string()));
            outputs.push((Format::Codex, codex_added));

            // 2. Claude Code
            let claude_base = crate::build_claude_mcp_config(json!({}), &channel, &node, &server, "core").unwrap();
            let claude_added = unity_cli::augment_json(claude_base, &project_str, false).unwrap().to_string();
            outputs.push((Format::Json, claude_added));

            // 3. Antigravity
            let ag_base = crate::build_antigravity_mcp_config(json!({}), &channel, &node, &server, "core").unwrap();
            let ag_added = unity_cli::augment_json(ag_base, &project_str, false).unwrap().to_string();
            outputs.push((Format::Json, ag_added));

            // 4. OpenCode (JSONC with comment)
            let oc_before = "// keep comment\n{}\n";
            let oc_base = crate::build_opencode_mcp_config(json!({}), &channel, &node, &server, "core").unwrap();
            let oc_with_mcp = jsonc::update_managed_entry(
                oc_before,
                "mcp",
                crate::MCP_CLIENT_ID,
                crate::LEGACY_MCP_CLIENT_ID,
                &oc_base["mcp"][crate::MCP_CLIENT_ID],
            )
            .unwrap();
            let oc_merged = unity_cli::augment_json(
                jsonc::parse_unambiguous(&oc_with_mcp).unwrap(),
                &project_str,
                true,
            )
            .unwrap();
            let oc_added = jsonc::update_managed_entry(
                &oc_with_mcp,
                "mcp",
                unity_cli::ID,
                unity_cli::ID,
                &oc_merged["mcp"][unity_cli::ID],
            )
            .unwrap();
            assert!(oc_added.contains("// keep comment"));
            outputs.push((Format::OpenCode, oc_added));
        });

        // Verify check_output and recovery for all 4 clients.
        for (format, text) in &outputs {
            assert_eq!(preflight_client(*format, None, &plan_add_v1).unwrap(), ClientEffect::Add);
            assert_eq!(preflight_client(*format, Some(text), &plan_add_v1).unwrap(), ClientEffect::Update);
            assert_eq!(preflight_client(*format, Some(text), &Plan::Remove).unwrap(), ClientEffect::Remove);
            check_output(*format, None, text, &plan_add_v1, root).unwrap();

            // Recovery accepts the current approved CLI generation...
            let rplan = recovery_plan_with(root, *format, None, text, None).unwrap();
            check_output(*format, None, text, &rplan, root).unwrap();

            // ...and rejects an unapproved CLI command even with the Hub owner marker.
            let tampered = text.replace(&retained_v1.display().to_string(), "/tmp/unapproved/unity");
            assert!(check_output(*format, None, &tampered, &plan_add_v1, root).is_err());
            assert!(check_output(*format, None, &tampered, &rplan, root).is_err());

            // Disconnect (Keep) must preserve creator-unity-cli unchanged.
            check_unchanged(*format, Some(text), text).unwrap();
        }

        // Owned creator-unity-cli can be updated to v2 or removed; old v1 proposal is rejected by recovery!
        approve(root, Some(cli_v2.clone()), |_| true).unwrap();
        let retained_v2 = retained_binary(root, &hash(b2));
        assert_ne!(retained_v1, retained_v2);
        let plan_add_v2 = Plan::Add(Target {
            source: Source::Approved {
                approval: selection_at(root, RECORD, CHANGED).unwrap().unwrap(),
                retained: retained_v2.clone(),
            },
            project: project_str.clone(),
        });
        for (format, v1_text) in &outputs {
            // Stale v1 proposal is rejected by recovery now that v2 is approved!
            let rplan = recovery_plan_with(root, *format, None, v1_text, None).unwrap();
            assert!(check_output(*format, None, v1_text, &rplan, root).is_err());

            // Owned v1 can be updated to v2.
            let v2_text = v1_text.replace(&retained_v1.display().to_string(), &retained_v2.display().to_string());
            check_output(*format, Some(v1_text), &v2_text, &plan_add_v2, root).unwrap();

            // Owned v1 can be removed.
            let removed = match format {
                Format::Codex => unity_cli::merge_toml(v1_text, None).unwrap(),
                Format::Json => unity_cli::merge_json(jsonc::parse_unambiguous(v1_text).unwrap(), None, false).unwrap().to_string(),
                Format::OpenCode => jsonc::remove_managed_entries(v1_text, "mcp", unity_cli::ID, unity_cli::ID).unwrap(),
            };
            check_output(*format, Some(v1_text), &removed, &Plan::Remove, root).unwrap();
        }

        // Foreign creator-unity-cli is rejected by preflight and check_output, and kept on Keep/Disconnect.
        let foreign_cases = [
            (Format::Codex, "[mcp_servers.creator-unity-cli]\ncommand = '/custom/unity'\nargs = ['mcp']\n".to_string()),
            (Format::Json, json!({"mcpServers":{"creator-unity-cli":{"command":"/custom/unity","args":["mcp"]}}}).to_string()),
            (Format::OpenCode, json!({"mcp":{"creator-unity-cli":{"type":"local","command":["/custom/unity","mcp"],"enabled":true}}}).to_string()),
        ];
        for (format, foreign) in &foreign_cases {
            assert!(preflight_client(*format, Some(foreign), &plan_add_v2).is_err());
            assert!(preflight_client(*format, Some(foreign), &Plan::Remove).is_err());
            assert_eq!(preflight_client(*format, Some(foreign), &Plan::Keep).unwrap(), ClientEffect::Unchanged);
            check_unchanged(*format, Some(foreign), foreign).unwrap();
        }

        // Tampering with retained v2 bytes refuses verification before any write.
        fs::write(&retained_v2, b"tampered").unwrap();
        assert!(plan_add_v2.verify(root).is_err());
    }

    #[test]
    fn plan_enforces_consent_project_requirements_pinned_preference_and_batch_preflight() {
        let _scope = crate::integration_context::Scope::enter().unwrap();
        let dir = fixture();
        let root = dir.path();
        let p_ok = make_project(root, "ok", true, true);
        let p_no_u6 = make_project(root, "no-u6", false, true);
        let p_no_pipe = make_project(root, "no-pipe", true, false);

        let cli = root.join("unity");
        make_executable(&cli, b"#!/bin/sh\necho 1.0.0-beta.13\n");
        approve(root, Some(cli.clone()), |_| true).unwrap();

        // Missing consent is refused before any client work.
        let no_consent = json!({
            "unityProjectPath": p_ok.display().to_string(),
            "configureUnityCli": true,
            "unityCliConsent": null,
        });
        assert!(plan_with(root, "one_click_setup", &no_consent, None, None).is_err());

        // Missing Unity 6 vs missing com.unity.pipeline say exactly which one is missing.
        let err_u6 = plan_with(
            root,
            "one_click_setup",
            &json!({
                "unityProjectPath": p_no_u6.display().to_string(),
                "configureUnityCli": true,
                "unityCliConsent": unity_cli::CONSENT,
            }),
            None,
            None,
        )
        .unwrap_err();
        assert!(err_u6.contains("Unity 6") && !err_u6.contains("com.unity.pipeline"));

        let err_pipe = plan_with(
            root,
            "one_click_setup",
            &json!({
                "unityProjectPath": p_no_pipe.display().to_string(),
                "configureUnityCli": true,
                "unityCliConsent": unity_cli::CONSENT,
            }),
            None,
            None,
        )
        .unwrap_err();
        assert!(err_pipe.contains("com.unity.pipeline") && !err_pipe.contains("Unity 6"));

        // Valid plan resolves to approved retained copy when no pinned CLI exists.
        let add_plan = plan_with(
            root,
            "one_click_setup",
            &json!({
                "unityProjectPath": p_ok.display().to_string(),
                "configureUnityCli": true,
                "unityCliConsent": unity_cli::CONSENT,
            }),
            None,
            None,
        )
        .unwrap();
        assert!(matches!(add_plan, Plan::Add(Target { source: Source::Approved { .. }, .. })));

        // Preflight batch lists Unity CLI in summary and notice, and foreign entry blocks all clients.
        let c1 = root.join("claude.json");
        let c2 = root.join("codex.toml");
        let c3 = root.join("opencode.jsonc");
        let c4 = root.join("antigravity.json");
        let foreign_claude = json!({"mcpServers":{"creator-unity-cli":{"command":"/custom/unity","args":["mcp"]}}}).to_string();
        fs::write(&c1, &foreign_claude).unwrap();
        let targets = vec![
            ("Claude Code", c1.clone(), Format::Json),
            ("Codex", c2.clone(), Format::Codex),
            ("OpenCode", c3.clone(), Format::OpenCode),
            ("Antigravity", c4.clone(), Format::Json),
        ];
        let err = crate::local_source::clients::preflight(targets.clone(), add_plan.clone())
            .err()
            .unwrap();
        assert!(err.contains("Claude Code"));
        assert!(err.contains("Nothing was changed"));
        assert_eq!(fs::read_to_string(&c1).unwrap(), foreign_claude);
        assert!(!c2.exists());

        // Duplicate unity mcp entry also blocks the batch before confirmation.
        let dup_claude = json!({"mcpServers":{"my-unity":{"command":"/usr/bin/unity","args":["mcp"]}}}).to_string();
        fs::write(&c1, &dup_claude).unwrap();
        assert!(crate::local_source::clients::preflight(targets.clone(), add_plan.clone()).is_err());

        // Clean targets pass preflight and list Unity CLI in summary and connect notice.
        fs::remove_file(&c1).unwrap();
        let batch = crate::local_source::clients::preflight(targets, add_plan.clone()).unwrap();
        let notice = batch.cli_notice().unwrap();
        assert!(notice.contains("creator-unity-cli"));
        assert!(notice.contains(&cli.display().to_string()));
        let mut saw_summary = String::new();
        batch
            .approve(|summary| {
                saw_summary = summary;
                true
            })
            .unwrap();
        for name in ["Claude Code", "Codex", "OpenCode", "Antigravity"] {
            assert!(saw_summary.contains(&format!("{name} — new connection + add Unity CLI")));
        }

        // Disconnect check keeps owned or foreign creator-unity-cli and rejects any CLI modification.
        let mcp_and_foreign_cli = json!({
            "mcpServers": {
                "creator-works": {"command": "/n", "args": ["/s"], "env": {"CREATOR_WORKS_CONFIG_OWNER": "creator-hub-v1"}},
                "creator-unity-cli": {"command": "/custom/unity", "args": ["mcp"]}
            }
        })
        .to_string();
        let disconnected_keeping_cli = json!({
            "mcpServers": {
                "creator-unity-cli": {"command": "/custom/unity", "args": ["mcp"]}
            }
        })
        .to_string();
        let disconnected_dropping_cli = json!({"mcpServers": {}}).to_string();
        super::super::check_disconnect_output(Format::Json, &mcp_and_foreign_cli, &disconnected_keeping_cli).unwrap();
        assert!(super::super::check_disconnect_output(Format::Json, &mcp_and_foreign_cli, &disconnected_dropping_cli).is_err());

        // Changing the original CLI refuses Apply when unity_cli_enabled is saved as true.
        make_executable(&cli, b"#!/bin/sh\necho changed\n");
        let apply_args = json!({"channel": {"unity_project_path": p_ok.display().to_string()}});
        assert!(plan_with(root, "update_codex_mcp_config", &apply_args, None, Some(true)).is_err());
    }
}
