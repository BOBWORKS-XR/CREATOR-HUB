//! Linux source builds only. No signed store, activation receipt or global fallback.
use crate::{client_migration::Format, hosted_payload, settings_backup as storage};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    cell::RefCell,
    fs::{self, File, Permissions},
    io::{Read, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt},
    path::{Component, Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

#[path = "local_clients.rs"]
pub(crate) mod clients;
#[path = "local_unity_cli.rs"]
pub(crate) mod cli;

const SERVER: &str = "creator-works-mcp.mjs";
const NODE: &str = "runtime/node";
const CHANGED: &str = "Your MCP file is missing, unsafe or changed. Choose it again to review its SHA-256, or use the included server.";
pub(super) const UNSAFE: &str = "Choose an owned, regular file without links or group/other write access.";

// The page shows this text directly; keep its start in step with features/common.js.
const MISSING_SERVER: &str = "Hub's server folder is missing or incomplete. Keep the whole server folder from the build beside the Hub program, then reopen Hub. Your settings were not changed.";

pub(super) fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) fn check_path(path: &Path) -> Result<(), String> {
    if !path.is_absolute()
        || path.components().any(|c| c == Component::ParentDir)
        || path
            .to_str()
            .is_none_or(|s| s.contains('\\') || s.chars().any(char::is_control))
    {
        return Err(UNSAFE.into());
    }
    storage::reject_links(path)?;
    for parent in path.ancestors().skip(1) {
        let meta = fs::symlink_metadata(parent).map_err(|_| UNSAFE)?;
        // Allow a root-owned sticky ancestor such as /tmp, never the target itself.
        if !meta.is_dir()
            || (meta.uid() != unsafe { libc::geteuid() } && meta.uid() != 0)
            || (meta.mode() & 0o022 != 0 && !(meta.uid() == 0 && meta.mode() & 0o1000 != 0))
        {
            return Err(UNSAFE.into());
        }
    }
    Ok(())
}

pub(super) fn owned_file(meta: &fs::Metadata, uid: u32) -> bool {
    meta.is_file() && meta.nlink() == 1 && meta.uid() == uid && meta.mode() & 0o7022 == 0
}

pub(super) fn read(path: &Path, limit: u64, mode: Option<u32>) -> Result<Vec<u8>, String> {
    read_checked(path, limit, mode, false)
}

pub(super) fn read_checked(
    path: &Path,
    limit: u64,
    mode: Option<u32>,
    executable: bool,
) -> Result<Vec<u8>, String> {
    check_path(path)?;
    let file = storage::protected_options()
        .open(path)
        .map_err(|_| UNSAFE)?;
    let meta = file.metadata().map_err(|_| UNSAFE)?;
    if !owned_file(&meta, unsafe { libc::geteuid() })
        || (executable && meta.mode() & 0o100 == 0)
        || mode.is_some_and(|m| meta.mode() & 0o777 != m)
        || meta.len() > limit
    {
        return Err(UNSAFE.into());
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| UNSAFE)?;
    if bytes.is_empty() || bytes.len() as u64 > limit {
        return Err("Empty or oversized local MCP file.".into());
    }
    Ok(bytes)
}

/// Tauri stages these resources alongside the unbundled Cargo executable.
/// Root::verified also checks the compile-time digests and retains Unix snapshots.
pub fn resources() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|_| "Cannot locate Hub.")?;
    let root = exe.parent().ok_or("Missing Hub directory.")?.join("server");
    check_resources(&root)?;
    Ok(root)
}

fn check_resources(root: &Path) -> Result<(), String> {
    for (name, _) in hosted_payload::FILES {
        let path = root.join(name);
        // Moving only the executable is a missing folder, not an unsafe file.
        if fs::symlink_metadata(&path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
            return Err(MISSING_SERVER.into());
        }
        check_path(&path)?;
        let meta = fs::symlink_metadata(&path).map_err(|_| UNSAFE)?;
        if !owned_file(&meta, unsafe { libc::geteuid() })
            || (*name == NODE && meta.mode() & 0o100 == 0)
        {
            return Err(UNSAFE.into());
        }
    }
    Ok(())
}

pub(super) fn store() -> Result<PathBuf, String> {
    let data = dirs::data_local_dir().ok_or("No local data directory.")?;
    storage::reject_links(&data)?;
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&data)
        .map_err(|_| "Cannot create local data directory.")?;
    let root = data.join("creator-hub-local-mcp");
    check_path(&root)?;
    storage::private_directory(&root)?;
    private(&root)?;
    Ok(root)
}

pub(super) fn private(path: &Path) -> Result<(), String> {
    check_path(path)?;
    let m = fs::symlink_metadata(path).map_err(|_| "Cannot inspect local MCP directory.")?;
    if !m.is_dir() || m.uid() != unsafe { libc::geteuid() } || m.mode() & 0o7777 != 0o700 {
        return Err("Local MCP storage must be private (0700).".into());
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Approval {
    pub(super) path: PathBuf,
    pub(super) sha256: String,
}

fn server(path: &Path) -> Result<Vec<u8>, String> {
    if path.extension().and_then(|s| s.to_str()) != Some("mjs") {
        return Err("Choose a single bundled .mjs server.".into());
    }
    read(path, 32 * 1024 * 1024, None)
}

pub(super) fn selection_at(
    root: &Path,
    record_name: &str,
    changed: &str,
) -> Result<Option<Approval>, String> {
    private(root)?;
    let record = root.join(record_name);
    match fs::symlink_metadata(&record) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(changed.into()),
        Ok(_) => serde_json::from_slice(&read(&record, 32768, Some(0o600))?)
            .map_err(|_| changed.into()),
    }
}

fn selection(root: &Path) -> Result<Option<Approval>, String> {
    selection_at(root, "approved.json", CHANGED)
}

fn verified(approval: &Approval) -> Result<Vec<u8>, String> {
    let bytes = server(&approval.path).map_err(|_| CHANGED)?;
    if hash(&bytes) != approval.sha256 {
        return Err(CHANGED.into());
    }
    Ok(bytes)
}

fn approve(
    root: &Path,
    path: Option<PathBuf>,
    confirm: impl FnOnce(Option<&Approval>) -> bool,
) -> Result<bool, String> {
    approve_file(root, "approved.json", CHANGED, path, server, confirm, |_, _| Ok(()))
}

pub(super) fn approve_file(
    root: &Path,
    record_name: &str,
    changed: &str,
    path: Option<PathBuf>,
    load: impl Fn(&Path) -> Result<Vec<u8>, String>,
    confirm: impl FnOnce(Option<&Approval>) -> bool,
    retain: impl FnOnce(&Approval, &[u8]) -> Result<(), String>,
) -> Result<bool, String> {
    let before = selection_at(root, record_name, changed)?;
    let next = path
        .map(|path| -> Result<Approval, String> {
            Ok(Approval {
                sha256: hash(&load(&path)?),
                path,
            })
        })
        .transpose()?;
    if !confirm(next.as_ref()) {
        return Ok(false);
    }
    if let Some(candidate) = &next {
        let bytes = load(&candidate.path)?;
        if hash(&bytes) != candidate.sha256 {
            return Err("The selected file changed during approval. Review it again.".into());
        }
        retain(candidate, &bytes)?;
    }
    if before != selection_at(root, record_name, changed)? {
        return Err(changed.into());
    }
    let mut temp =
        tempfile::NamedTempFile::new_in(root).map_err(|_| "Cannot stage local approval.")?;
    serde_json::to_writer(&mut temp, &next).map_err(|_| "Cannot record local approval.")?;
    temp.as_file()
        .sync_all()
        .map_err(|_| "Cannot flush local approval.")?;
    temp.persist(root.join(record_name))
        .map_err(|_| "Cannot publish local approval.")?;
    File::open(root)
        .and_then(|dir| dir.sync_all())
        .map_err(|_| "Cannot confirm local approval.")?;
    Ok(true)
}

fn status(root: &Path) -> Value {
    match selection(root) {
        Ok(Some(choice)) if verified(&choice).is_ok() => {
            json!({"path": choice.path, "sha256": choice.sha256})
        }
        Ok(None) => json!({"included": true}),
        _ => json!({"issue": CHANGED}),
    }
}

pub(super) fn confirm_dialog(app: &AppHandle, title: &str, message: String, action: &str) -> bool {
    app.dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            action.into(),
            "Cancel".into(),
        ))
        .blocking_show()
}

fn confirm(app: &AppHandle, message: String, action: &str) -> bool {
    confirm_dialog(app, "Local unsigned MCP", message, action)
}

pub(crate) fn preference(command: &str) -> bool {
    cli::action(command) || matches!(
        command,
        "local_mcp_status" | "choose_local_mcp" | "use_included_mcp"
    )
}

pub fn handles(command: &str) -> bool {
    preference(command)
        || matches!(
            command,
            "one_click_setup"
                | "update_codex_mcp_config"
                | "update_claude_mcp_config"
                | "update_claude_desktop_mcp_config"
                | "update_antigravity_mcp_config"
                | "update_opencode_mcp_config"
        )
}

fn choose(app: &AppHandle, root: &Path, command: &str) -> Result<Value, String> {
    if cli::action(command) { return cli::choose(app, root, command); }
    if command == "local_mcp_status" {
        return Ok(status(root));
    }
    let path = if command == "choose_local_mcp" {
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("Bundled MCP server", &["mjs"])
            .blocking_pick_file()
        else {
            return Ok(status(root));
        };
        Some(file.into_path().map_err(|_| "Choose a local file.")?)
    } else {
        None
    };
    approve(root, path, |candidate| {
        let message = match candidate {
            Some(candidate) => format!("Trust this unsigned server? It can run arbitrary code as you, read your files and change projects. Only approve a self-contained build you trust. Hub supplies Node and the Unity bridge.\n\n{}\nSHA-256 {}", candidate.path.display(), candidate.sha256),
            None => "Use the unsigned server built with this Hub for future connections?".into(),
        };
        confirm(app, format!("{message}\n\nExisting AI connections stay unchanged until you approve setup or Apply."), "Approve") && crate::service::recheck_local_owner(app).is_ok()
    })?;
    Ok(status(root))
}

pub(super) fn retain_files(root: &Path, dir: &Path, files: &[(&str, &[u8], u32)]) -> Result<(), String> {
    private(root)?;
    storage::reject_links(dir)?;
        if !dir.try_exists().map_err(|_| UNSAFE)? {
            let stage = tempfile::Builder::new()
                .permissions(Permissions::from_mode(0o700))
                .tempdir_in(root)
                .map_err(|_| "Cannot stage private MCP files.")?;
            for &(name, bytes, mode) in files {
                let path = stage.path().join(name);
                fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .mode(mode)
                    .open(path)
                    .and_then(|mut file| {
                        file.write_all(bytes)?;
                        file.sync_all()
                    })
                    .map_err(|_| "Cannot stage local MCP files.")?;
            }
            File::open(stage.path())
                .and_then(|f| f.sync_all())
                .and_then(|_| fs::rename(stage.path(), &dir))
                .and_then(|_| File::open(root)?.sync_all())
                .map_err(|_| "Cannot publish private MCP files.")?;
        }
    private(dir)
}

// Paths include BOTH hashes. Rebuilding or selecting another server must never
// replace the command or the argument in an already connected client.
struct Connection {
    clients: Vec<clients::Review>,
    pub(super) cli: cli::Plan,
    pub(super) root: PathBuf,
    approval: Option<Approval>,
    node_hash: String,
    server_hash: String,
}

impl Connection {
    fn new(root: PathBuf, approval: Option<Approval>, node: &[u8], server: &[u8]) -> Self {
        Self {
            clients: Vec::new(),
            cli: cli::Plan::Keep,
            root,
            approval,
            node_hash: hash(node),
            server_hash: hash(server),
        }
    }

    fn directory(&self) -> PathBuf {
        self.root
            .join(format!("{}-{}", self.node_hash, self.server_hash))
    }

    fn verify(&self) -> Result<(), String> {
        if selection(&self.root)? != self.approval {
            return Err(CHANGED.into());
        }
        if let Some(choice) = &self.approval {
            verified(choice)?;
        }
        let dir = self.directory();
        private(&dir)?;
        for (name, mode, expected) in [
            ("node", 0o700, &self.node_hash),
            (SERVER, 0o600, &self.server_hash),
        ] {
            if hash(&read(&dir.join(name), 128 * 1024 * 1024, Some(mode))?) != *expected {
                return Err("Retained local MCP bytes changed. No client was connected.".into());
            }
        }
        self.cli.verify(&self.root)?;
        Ok(())
    }

    fn stage(&self, node: &[u8], source: &[u8]) -> Result<(), String> {
        let dir = self.directory();
        retain_files(&self.root, &dir, &[("node", node, 0o700), (SERVER, source, 0o600)])?;
        self.verify()
    }

    fn command(&self) -> (String, String) {
        let dir = self.directory();
        (
            dir.join("node").display().to_string(),
            dir.join(SERVER).display().to_string(),
        )
    }
}

thread_local! {
    static CONNECTION: RefCell<Option<Connection>> = const { RefCell::new(None) };
}

pub(crate) fn target() -> Option<(String, String)> {
    CONNECTION.with_borrow(|value| value.as_ref().map(Connection::command))
}

pub(crate) fn recheck(path: &Path, before: Option<&[u8]>, after: &str) -> Result<(), String> {
    check_client(path)?;
    if crate::claude_desktop::path().is_ok_and(|desktop| desktop == path) {
        crate::claude_desktop::require_not_running(path)?;
    }
    CONNECTION.with_borrow(|value| {
        if let Some(connection) = value {
            let format = clients::verify_before(&connection.clients, path, before)?;
            let before_text = before
                .map(std::str::from_utf8)
                .transpose()
                .map_err(|_| CHANGED)?;
            check_output(format, before_text, after, connection)?;
        } else {
            let format = path_format(path);
            let before_text = before
                .ok_or(CHANGED)
                .and_then(|bytes| std::str::from_utf8(bytes).map_err(|_| CHANGED))?;
            check_disconnect_output(format, before_text, after)?;
        }
        Ok(())
    })
}

fn path_format(path: &Path) -> Format {
    if path == crate::get_codex_config_path() {
        Format::Codex
    } else if path == crate::get_opencode_config_path() {
        Format::OpenCode
    } else {
        Format::Json
    }
}

fn check_disconnect_output(format: Format, before: &str, after: &str) -> Result<(), String> {
    let still_present = match format {
        Format::Codex => crate::client_ownership::guard_toml(after, None)?,
        Format::OpenCode => {
            crate::client_ownership::guard_json(&crate::jsonc::parse_unambiguous(after)?, None, true)?
        }
        Format::Json => {
            crate::client_ownership::guard_json(&crate::jsonc::parse_unambiguous(after)?, None, false)?
        }
    };
    if still_present {
        return Err("Disconnect cannot write a Creator Works MCP entry. Existing files were kept.".into());
    }
    cli::check_unchanged(format, Some(before), after)
}

fn check_client(path: &Path) -> Result<(), String> {
    storage::reject_links(path)?;
    match fs::symlink_metadata(path) {
        Ok(meta) if owned_file(&meta, unsafe { libc::geteuid() }) => {
            check_path(path)?;
            if path
                .extension()
                .is_some_and(|ext| ext == "json" || ext == "jsonc")
            {
                let text = storage::read_text(path)?.ok_or("Client settings disappeared.")?;
                crate::jsonc::parse_unambiguous(&text)?;
            }
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            // A first connection may still need to create the client directory.
            let first = path
                .ancestors()
                .take_while(|p| !p.exists())
                .last()
                .ok_or(UNSAFE)?;
            check_path(first)
        }
        _ => Err(UNSAFE.into()),
    }
}

// A retained transaction can predate a rebuild or a change of selection.
// Never let recovery republish another generation, even with an owner marker.
#[cfg(test)]
fn check_proposal(path: &Path, text: &str, connection: &Connection) -> Result<(), String> {
    check_output(path_format(path), None, text, connection)
}

fn check_output(
    format: Format,
    before: Option<&str>,
    text: &str,
    connection: &Connection,
) -> Result<(), String> {
    use crate::{client_ownership, LEGACY_MCP_CLIENT_ID, MCP_CLIENT_ID};
    let (node, server) = connection.command();
    let matches = if matches!(format, Format::Codex) {
        if !client_ownership::guard_toml(text, None)? {
            return cli::check_unchanged(format, before, text);
        }
        let doc = text.parse::<toml_edit::Document>().map_err(|_| CHANGED)?;
        let servers = &doc["mcp_servers"];
        servers.get(LEGACY_MCP_CLIENT_ID).is_none()
            && servers.get(MCP_CLIENT_ID).is_some_and(|entry| {
                entry["command"].as_str() == Some(&node)
                    && entry["args"].as_array().is_some_and(|args| {
                        args.len() == 1
                            && args.get(0).and_then(toml_edit::Value::as_str) == Some(&server)
                    })
            })
    } else {
        let open = matches!(format, Format::OpenCode);
        let doc = crate::jsonc::parse_unambiguous(text)?;
        if !client_ownership::guard_json(&doc, None, open)? {
            return cli::check_unchanged(format, before, text);
        }
        let servers = &doc[if open { "mcp" } else { "mcpServers" }];
        let entry = &servers[MCP_CLIENT_ID];
        servers.get(LEGACY_MCP_CLIENT_ID).is_none()
            && if open {
                entry["command"] == json!([node, server])
            } else {
                entry["command"] == node && entry["args"] == json!([server])
            }
    };
    if !matches {
        return Err("The retained connection does not match the current local MCP approval. Existing files were kept.".into());
    }
    cli::check_output(format, before, text, &connection.cli, &connection.root)?;
    connection.verify()
}

pub(crate) fn verify_recovery(
    report: &crate::client_migration::recovery::Report,
) -> Result<(), String> {
    use crate::client_migration::recovery::Status;
    for file in report
        .files
        .iter()
        .filter(|file| file.status == Status::Ready)
    {
        check_client(&file.path)?;
        let before = storage::read_text(&file.before_image)?;
        let text = storage::read_text(&file.after_image)?.ok_or(CHANGED)?;
        let root = store()?;
        let format = path_format(&file.path);
        let approval = selection(&root)?;
        let embedded = |name| {
            hosted_payload::FILES
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, digest)| digest.to_string())
                .ok_or(CHANGED)
        };
        let server_hash = match &approval {
            Some(choice) => hash(&verified(choice)?),
            None => embedded(SERVER)?,
        };
        let cli_plan = cli::recovery_plan(&root, format, before.as_deref(), &text)?;
        let connection = Connection {
            clients: Vec::new(),
            cli: cli_plan,
            root,
            approval,
            node_hash: embedded(NODE)?,
            server_hash,
        };
        check_output(format, before.as_deref(), &text, &connection)?;
    }
    Ok(())
}

pub(crate) fn preflight(command: &str, args: &Value) -> Result<Option<clients::Batch>, String> {
    if preference(command) {
        return Ok(None);
    }
    let root = store()?;
    let cli_plan = cli::plan(&root, command, args)?;
    let ids = match command {
        "one_click_setup" => [
            ("configureCodex", "codex"),
            ("configureClaude", "claude"),
            ("configureClaudeDesktop", "claudeDesktop"),
            ("configureAntigravity", "antigravity"),
            ("configureOpencode", "opencode"),
        ]
        .into_iter()
        .filter(|(key, _)| args[key] == true)
        .map(|(_, id)| id)
        .collect::<Vec<_>>(),
        "update_codex_mcp_config" => vec!["codex"],
        "update_claude_mcp_config" => vec!["claude"],
        "update_claude_desktop_mcp_config" => vec!["claudeDesktop"],
        "update_antigravity_mcp_config" => vec!["antigravity"],
        "update_opencode_mcp_config" => vec!["opencode"],
        _ => return Err("Unsupported local connection.".into()),
    };
    let targets = ids
        .into_iter()
        .map(crate::client_target)
        .collect::<Result<Vec<_>, _>>()?;
    let batch = clients::preflight(targets, cli_plan)?;
    Ok(Some(batch))
}

pub(crate) fn dispatch(
    app: &AppHandle,
    command: &str,
    mut args: Value,
    batch: Option<clients::Batch>,
) -> Result<Value, String> {
    let root = store()?;
    if preference(command) {
        if args != json!({}) {
            return Err("Local server selection takes no arguments.".into());
        }
        return choose(app, &root, command);
    }
    let payload = app.state::<hosted_payload::Root>();
    let approval = selection(&root)?;
    let source = match &approval {
        Some(choice) => verified(choice)?,
        None => payload.read_verified(SERVER)?,
    };
    let node = payload.read_verified(NODE)?;
    let batch = batch.ok_or("Missing client review.")?;
    batch.cli_plan().verify(&root)?;
    let cli_notice = batch.cli_notice();
    let mut connection = Connection::new(root.clone(), approval, &node, &source);
    let project = if command == "one_click_setup" {
        args["unityProjectPath"].as_str()
    } else {
        args["channel"]["unity_project_path"].as_str()
    }
    .ok_or("Missing project.")?;
    let origin = connection
        .approval
        .as_ref()
        .map(|a| a.path.display().to_string())
        .unwrap_or_else(|| "Included server".into());
    let (clients, cli_plan) = batch.approve(|summary| {
        let extra = cli_notice
            .as_deref()
            .map(|notice| format!("\n\n{notice}"))
            .unwrap_or_default();
        confirm(app, format!("Connect these apps to this unsigned MCP build?\n\n{summary}\n\nProject: {project:?}\n{origin}\nSHA-256 {}{extra}\n\nYour AI app will launch the retained copy directly, without further Hub checks.", connection.server_hash), "Connect")
    })?;
    connection.clients = clients;
    connection.cli = cli_plan;
    crate::service::recheck_local_owner(app)?;
    hosted_payload::lock(&resources()?)?;
    connection.stage(&node, &source)?;
    if command != "one_click_setup" {
        // No renderer-supplied command or server path reaches a client writer.
        args["mcpServerPath"] = connection.command().1.into();
    }
    with_connection(connection, || {
        crate::hosted_commands::dispatch(app, command, args)
    })
}

fn with_connection<T>(connection: Connection, run: impl FnOnce() -> T) -> T {
    struct Clear;
    impl Drop for Clear {
        fn drop(&mut self) {
            CONNECTION.set(None);
        }
    }
    CONNECTION.set(Some(connection));
    let _clear = Clear;
    run()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    pub(super) fn fixture() -> tempfile::TempDir {
        tempfile::Builder::new()
            .permissions(Permissions::from_mode(0o700))
            .tempdir()
            .unwrap()
    }

    #[test]
    fn approval_is_explicit_exact_and_rechecked_after_the_dialog() {
        let dir = fixture();
        let root = dir.path();
        let path = root.join("my server.mjs");
        fs::write(&path, b"one").unwrap();
        assert!(!approve(root, Some(path.clone()), |_| false).unwrap());
        assert!(!root.join("approved.json").exists());
        assert!(approve(root, Some(path.clone()), |candidate| {
            assert_eq!(candidate.unwrap().sha256, hash(b"one"));
            fs::write(&path, b"two").unwrap();
            true
        })
        .is_err());
        assert!(selection(root).unwrap().is_none());
        assert!(approve(root, Some(path.clone()), |_| true).unwrap());
        assert_eq!(status(root)["sha256"], hash(b"two"));
        let record = root.join("approved.json");
        assert_eq!(fs::metadata(&record).unwrap().mode() & 0o777, 0o600);
        fs::write(&path, b"new").unwrap();
        assert_eq!(status(root)["issue"], CHANGED);
        fs::remove_file(&path).unwrap();
        assert_eq!(status(root)["issue"], CHANGED);
        assert!(!approve(root, None, |_| false).unwrap());
        assert!(selection(root).unwrap().is_some());
        assert!(approve(root, None, |_| true).unwrap());
        assert_eq!(status(root)["included"], true);
        fs::set_permissions(&record, Permissions::from_mode(0o644)).unwrap();
        assert!(selection(root).is_err());
    }

    #[test]
    fn unsafe_files_and_ancestors_never_reach_consent() {
        let dir = fixture();
        let root = dir.path();
        let path = root.join("server.mjs");
        fs::write(&path, b"test").unwrap();
        let meta = fs::metadata(&path).unwrap();
        assert!(!owned_file(&meta, meta.uid() ^ 1));
        let refused = |p| assert!(approve(root, Some(p), |_| panic!("unsafe file")).is_err());
        symlink(&path, root.join("link.mjs")).unwrap();
        refused(root.join("link.mjs"));
        symlink(root, root.join("alias")).unwrap();
        refused(root.join("alias/server.mjs"));
        fs::create_dir(root.join("directory.mjs")).unwrap();
        refused(root.join("directory.mjs"));
        for mode in [0o664, 0o646, 0o4755] {
            fs::set_permissions(&path, Permissions::from_mode(mode)).unwrap();
            refused(path.clone());
        }
        fs::set_permissions(&path, Permissions::from_mode(0o600)).unwrap();
        fs::hard_link(&path, root.join("other.mjs")).unwrap();
        refused(path);
        symlink("/missing", root.join("approved.json")).unwrap();
        assert!(selection(root).is_err());
    }

    #[test]
    fn selection_never_repoints_a_previous_command_and_tampering_refuses_reuse() {
        let dir = fixture();
        let root = dir.path();
        let old = Connection::new(root.into(), None, b"node", b"built");
        old.stage(b"node", b"built").unwrap();
        let path = root.join("custom.mjs");
        fs::write(&path, b"custom").unwrap();
        approve(root, Some(path.clone()), |_| true).unwrap();
        let new = Connection::new(root.into(), selection(root).unwrap(), b"node", b"custom");
        new.stage(b"node", b"custom").unwrap();
        assert_ne!(old.command(), new.command());
        assert_eq!(fs::read(old.command().1).unwrap(), b"built");
        assert!(old.verify().is_err());
        let (node, source) = new.command();
        fs::write(&node, b"evil").unwrap();
        assert!(new.stage(b"node", b"custom").is_err());
        assert_eq!(fs::read(&node).unwrap(), b"evil");
        fs::write(&node, b"node").unwrap();
        fs::write(&source, b"changed").unwrap();
        assert!(new.verify().is_err());
        fs::write(&source, b"custom").unwrap();
        let config = root.join("client.json");
        let mut new = new;
        new.clients = clients::preflight(
            vec![("Claude Code", config.clone(), Format::Json)],
            cli::Plan::Keep,
        )
            .unwrap()
            .approve(|_| true)
            .unwrap()
            .0;
        with_connection(new, || {
            assert_eq!(target(), Some((node, source)));
            assert!(std::thread::spawn(target).join().unwrap().is_none());
            let entry = json!({"mcpServers":{"creator-works":{"command":target().unwrap().0,"args":[target().unwrap().1],"env":{"CREATOR_WORKS_CONFIG_OWNER":"creator-hub-v1"}}}}).to_string();
            recheck(&config, None, &entry).unwrap();
            fs::write(&path, b"changed").unwrap();
            assert!(recheck(&config, None, &entry).is_err());
        });
        assert!(target().is_none());
    }

    #[test]
    fn recovery_only_accepts_the_current_approved_generation() {
        let _scope = crate::integration_context::Scope::enter().unwrap();
        let dir = fixture();
        let connection = Connection::new(dir.path().into(), None, b"node", b"built");
        connection.stage(b"node", b"built").unwrap();
        let (node, server) = connection.command();
        let path = dir.path().join("settings.json");
        let proposal = json!({"mcpServers":{"creator-works":{"command":node,"args":[server],"env":{"CREATOR_WORKS_CONFIG_OWNER":"creator-hub-v1"}}}}).to_string();
        fs::write(&path, &proposal).unwrap();
        check_client(&path).unwrap();
        check_proposal(&path, &proposal, &connection).unwrap();
        assert!(check_proposal(
            &path,
            &proposal.replace(&server, "/old/server.mjs"),
            &connection
        )
        .is_err());
        fs::write(&server, b"changed").unwrap();
        assert!(check_proposal(&path, &proposal, &connection).is_err());
        fs::set_permissions(&path, Permissions::from_mode(0o666)).unwrap();
        assert!(check_client(&path).is_err());
    }

    #[test]
    fn even_matching_unowned_entries_and_node_overrides_are_kept() {
        let _scope = crate::integration_context::Scope::enter().unwrap();
        let entry = json!({"command":"node","args":["server"]});
        let mut config = json!({"mcpServers":{"creator-works":entry}});
        let guard = |v: &Value| crate::client_ownership::guard_json(v, Some(&entry), false);
        assert!(guard(&config).is_err());
        config["mcpServers"]["creator-works"]["env"] =
            json!({"CREATOR_WORKS_CONFIG_OWNER":"creator-hub-v1","NODE_OPTIONS":"--import=other"});
        assert!(guard(&config).is_err());
        let toml = "[mcp_servers.creator-works]\ncommand='node'\nargs=['server']\n";
        assert!(crate::client_ownership::guard_toml(toml, Some(("node", "server"))).is_err());
    }

    #[test]
    fn a_moved_program_reports_missing_server_files_but_still_refuses_unsafe_ones() {
        let dir = fixture();
        let root = dir.path().join("server");
        assert_eq!(check_resources(&root).unwrap_err(), MISSING_SERVER);
        for (name, _) in hosted_payload::FILES {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            for parent in path.ancestors().skip(1).take_while(|p| p.starts_with(&root)) {
                fs::set_permissions(parent, Permissions::from_mode(0o755)).unwrap();
            }
            assert_eq!(check_resources(&root).unwrap_err(), MISSING_SERVER);
            fs::write(&path, b"x").unwrap();
            fs::set_permissions(&path, Permissions::from_mode(0o755)).unwrap();
        }
        check_resources(&root).unwrap();
        let node = root.join(NODE);
        fs::set_permissions(&node, Permissions::from_mode(0o775)).unwrap();
        assert_eq!(check_resources(&root).unwrap_err(), UNSAFE);
        fs::remove_file(&node).unwrap();
        symlink("/missing", &node).unwrap();
        assert!(check_resources(&root).is_err_and(|e| e != MISSING_SERVER));
    }

    #[test]
    fn built_payload_answers_stdio_using_the_published_codex_command() {
        use std::io::{BufRead, BufReader};
        use std::process::{Command, Stdio};
        let dir = fixture();
        let root = dir.path();
        let payload = std::env::current_exe()
            .unwrap()
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("server");
        check_resources(&payload).unwrap();
        let payload = hosted_payload::Root::verified(payload).unwrap();
        let node = payload.read_verified(NODE).unwrap();
        let source = payload.read_verified(SERVER).unwrap();
        let connection = Connection::new(root.into(), None, &node, &source);
        connection.stage(&node, &source).unwrap();
        let channel = crate::ProjectChannel {
            id: "fixture".into(),
            name: "Temporary".into(),
            unity_project_path: root.display().to_string(),
            scene_path: None,
            enabled: true,
            extra: Default::default(),
        };
        let client = root.join("config.toml");
        let before = "other_setting = true\n[mcp_servers.user]\ncommand = 'keep'\n";
        fs::write(&client, before).unwrap();
        let _scope = crate::integration_context::Scope::enter().unwrap();
        with_connection(connection, || {
            let (command, server) = target().unwrap();
            let after =
                crate::build_codex_mcp_config(before, &channel, &command, &server, "core").unwrap();
            let claude =
                crate::build_claude_mcp_config(json!({}), &channel, &command, &server, "core")
                    .unwrap();
            assert_eq!(claude["mcpServers"]["creator-works"]["command"], command);
            assert_eq!(
                claude["mcpServers"]["creator-works"]["args"],
                json!([server])
            );
            let open =
                crate::build_opencode_mcp_config(json!({}), &channel, &command, &server, "core")
                    .unwrap();
            let antigravity =
                crate::build_antigravity_mcp_config(json!({}), &channel, &command, &server, "core")
                    .unwrap();
            CONNECTION.with_borrow(|value| {
                let connection = value.as_ref().unwrap();
                for (path, text) in [
                    (crate::get_codex_config_path(), after.clone()),
                    (crate::get_claude_config_path(), claude.to_string()),
                    (crate::get_opencode_config_path(), open.to_string()),
                    (
                        crate::get_antigravity_config_path(),
                        antigravity.to_string(),
                    ),
                ] {
                    check_proposal(&path, &text, connection).unwrap();
                    assert!(check_proposal(
                        &path,
                        &text.replace(&command, "/unapproved/node"),
                        connection
                    )
                    .is_err());
                }
            });
            crate::client_setup_write::commit_fixture(
                "Codex",
                &client,
                Some(before.as_bytes()),
                &after,
                &root.join("journals"),
            )
            .unwrap();
        });
        let config = fs::read_to_string(client)
            .unwrap()
            .parse::<toml_edit::Document>()
            .unwrap();
        assert_eq!(config["other_setting"].as_bool(), Some(true));
        assert_eq!(
            config["mcp_servers"]["user"]["command"].as_str(),
            Some("keep")
        );
        let entry = &config["mcp_servers"]["creator-works"];
        let command = entry["command"].as_str().unwrap();
        let args: Vec<_> = entry["args"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        assert_eq!(args.len(), 1);
        let mut child = Command::new(command)
            .args(&args)
            .current_dir(root)
            .env_clear()
            .env("HOME", root)
            .env("XDG_CONFIG_HOME", root.join("config"))
            .envs(
                entry["env"]
                    .as_table()
                    .unwrap()
                    .iter()
                    .map(|(k, v)| (k, v.as_str().unwrap())),
            )
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdout = child.stdout.take().unwrap();
        let (send, receive) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        let mut input = child.stdin.take().unwrap();
        let response = || -> Value {
            let line = receive
                .recv_timeout(std::time::Duration::from_secs(15))
                .unwrap();
            serde_json::from_str(&line).unwrap()
        };
        writeln!(input, "{}", json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"local-test","version":"1"}}})).unwrap();
        let init = response();
        assert_eq!(init["id"], 1);
        assert_eq!(init["result"]["serverInfo"]["name"], "creator-works-mcp");
        writeln!(
            input,
            "{}",
            json!({"jsonrpc":"2.0","method":"notifications/initialized"})
        )
        .unwrap();
        writeln!(
            input,
            "{}",
            json!({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}})
        )
        .unwrap();
        let result = response();
        assert_eq!(result["id"], 2);
        let tools = result["result"]["tools"].as_array().unwrap();
        assert!(tools.iter().any(|t| t["name"] == "get_bridge_status"));
        println!(
            "Command {command:?} {args:?}, initialize {}, tools/list {} tools",
            init["result"]["serverInfo"],
            tools.len()
        );
        drop(input);
        assert!(child.wait().unwrap().success());
    }
}
