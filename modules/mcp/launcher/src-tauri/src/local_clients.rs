//! Read-only selection review. Only a confirmed batch reaches the scoped client writers.
use crate::{
    client_migration::{legacy_shape, safe_environment, Format},
    client_ownership::{self, OWNER, OWNER_KEY},
    jsonc, settings_backup as storage, LEGACY_MCP_CLIENT_ID, MCP_CLIENT_ID,
};
use serde_json::Value;
use std::path::{Component, Path, PathBuf};

const IDS: [&str; 2] = [MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID];
const CUSTOM: &str = "Unrecognised client entry.";
const CHANGED: &str = "AI app settings changed during review. Check the selected apps again.";

#[derive(PartialEq)]
enum Kind {
    New,
    Owned,
    Legacy { id: &'static str, server: String },
}

fn classify(
    id: &'static str,
    command: Option<(&str, &str)>,
    owner: Option<&str>,
) -> Result<Kind, String> {
    let (node, server) = command.ok_or(CUSTOM)?;
    if let Some(marker) = owner {
        return if marker == OWNER
            && !node.is_empty()
            && (!server.is_empty() || client_ownership::router_command(node))
        {
            Ok(Kind::Owned)
        } else {
            Err(CUSTOM.into())
        };
    }
    // The old files need not exist. Inspect path components, never run the old command.
    legacy_shape(node, server)?;
    for value in [node, server] {
        let path = Path::new(value);
        if path.components().any(|c| c == Component::ParentDir)
            || value.ends_with('/')
            || value.contains('\\')
            || std::fs::symlink_metadata(path)
                .is_ok_and(|m| !m.is_file() || std::os::unix::fs::MetadataExt::nlink(&m) != 1)
        {
            return Err(CUSTOM.into());
        }
    }
    Ok(Kind::Legacy {
        id,
        server: server.into(),
    })
}

fn environment<'a>(keys: impl Iterator<Item = &'a str>) -> Result<(), String> {
    let keys = keys.collect::<Vec<_>>();
    safe_environment(keys.iter().copied())?;
    if keys.into_iter().any(|key| {
        let name = key.to_ascii_uppercase();
        key.is_empty()
            || key.contains(['=', '\0'])
            || name.starts_with("NODE_")
            || name.starts_with("LD_")
            || name == "DYLD_INSERT_LIBRARIES"
    }) {
        return Err(CUSTOM.into());
    }
    Ok(())
}

fn inspect_toml(text: &str) -> Result<Kind, String> {
    use toml_edit::Item;
    let doc = text.parse::<toml_edit::Document>().map_err(|_| CUSTOM)?;
    let Some(servers) = doc.get("mcp_servers") else {
        return Ok(Kind::New);
    };
    let servers = servers.as_table_like().ok_or(CUSTOM)?;
    let mut ids = IDS.into_iter().filter(|id| servers.contains_key(id));
    let Some(id) = ids.next() else {
        return Ok(Kind::New);
    };
    let entry = servers
        .get(id)
        .and_then(Item::as_table_like)
        .ok_or(CUSTOM)?;
    if ids.next().is_some()
        || entry.iter().any(|(key, v)| match key {
            "command" | "args" | "env" => false,
            "startup_timeout_sec" | "tool_timeout_sec" => !v.is_integer(),
            _ => true,
        })
    {
        return Err(CUSTOM.into());
    }
    let owner = if let Some(vars) = entry.get("env") {
        let vars = vars.as_table_like().ok_or(CUSTOM)?;
        if vars.iter().any(|(_, v)| !v.is_str()) {
            return Err(CUSTOM.into());
        }
        environment(vars.iter().map(|(key, _)| key))?;
        vars.get(OWNER_KEY).and_then(Item::as_str)
    } else {
        None
    };
    let node = entry.get("command").and_then(Item::as_str).ok_or(CUSTOM)?;
    let args = entry.get("args").and_then(Item::as_array).ok_or(CUSTOM)?;
    let server = match args.len() {
        0 if owner.is_some() => "",
        1 => args
            .get(0)
            .and_then(toml_edit::Value::as_str)
            .ok_or(CUSTOM)?,
        _ => return Err(CUSTOM.into()),
    };
    classify(id, Some((node, server)), owner)
}

fn inspect_json(text: &str, open: bool) -> Result<Kind, String> {
    if !open {
        serde_json::from_str::<Value>(text).map_err(|_| CUSTOM)?;
    }
    let doc = jsonc::parse_unambiguous(text)?;
    let (key, env) = if open {
        ("mcp", "environment")
    } else {
        ("mcpServers", "env")
    };
    let Some(servers) = doc.as_object().ok_or(CUSTOM)?.get(key) else {
        return Ok(Kind::New);
    };
    let servers = servers.as_object().ok_or(CUSTOM)?;
    let mut ids = IDS.into_iter().filter(|id| servers.contains_key(*id));
    let Some(id) = ids.next() else {
        return Ok(Kind::New);
    };
    let entry = &servers[id];
    let allowed = if open {
        if entry["type"] != "local" || entry.get("enabled").is_some_and(|v| !v.is_boolean()) {
            return Err(CUSTOM.into());
        }
        &["command", "type", "enabled", "environment"][..]
    } else {
        &["command", "args", "env"][..]
    };
    if ids.next().is_some()
        || entry
            .as_object()
            .ok_or(CUSTOM)?
            .keys()
            .any(|k| !allowed.contains(&k.as_str()))
    {
        return Err(CUSTOM.into());
    }
    let owner = if let Some(vars) = entry.get(env) {
        let vars = vars.as_object().ok_or(CUSTOM)?;
        if vars.values().any(|v| !v.is_string()) {
            return Err(CUSTOM.into());
        }
        environment(vars.keys().map(String::as_str))?;
        vars.get(OWNER_KEY).and_then(Value::as_str)
    } else {
        None
    };
    classify(id, client_ownership::json_command(entry, open), owner)
}

pub(super) struct Review {
    name: &'static str,
    path: PathBuf,
    format: Format,
    before: Option<String>,
    kind: Kind,
}

type Target = (&'static str, PathBuf, Format);

impl Review {
    fn inspect((name, path, format): Target) -> Result<Self, String> {
        super::check_client(&path)?;
        let before = storage::read_text(&path)?;
        let kind = match (format, before.as_deref()) {
            (_, None) => Kind::New,
            (Format::Codex, Some(text)) => inspect_toml(text)?,
            (Format::Json, Some(text)) if name == "Antigravity" && text.trim().is_empty() => {
                Kind::New
            }
            (_, Some(text)) => inspect_json(text, matches!(format, Format::OpenCode))?,
        };
        Ok(Self {
            name,
            path,
            format,
            before,
            kind,
        })
    }

    fn unchanged(&self) -> Result<(), String> {
        let now =
            Self::inspect((self.name, self.path.clone(), self.format)).map_err(|_| CHANGED)?;
        if self.before != now.before || self.kind != now.kind {
            return Err(CHANGED.into());
        }
        Ok(())
    }
}

pub(crate) fn status_at(name: &'static str, path: PathBuf, format: Format) -> &'static str {
    match Review::inspect((name, path, format)).map(|r| r.kind) {
        Ok(Kind::New) => "new",
        Ok(Kind::Owned) => "owned",
        Ok(Kind::Legacy { .. }) => "legacy",
        Err(_) => "unknown",
    }
}

pub(crate) fn status(id: &str) -> &'static str {
    match crate::client_target(id)
        .and_then(Review::inspect)
        .map(|r| r.kind)
    {
        Ok(Kind::New) => "new",
        Ok(Kind::Owned) => "owned",
        Ok(Kind::Legacy { .. }) => "legacy",
        Err(_) => "unknown",
    }
}

pub(crate) struct Batch {
    clients: Vec<Review>,
    cli: super::cli::Plan,
    summary: String,
    cli_notice: Option<String>,
}

pub(super) fn preflight(targets: Vec<Target>, cli: super::cli::Plan) -> Result<Batch, String> {
    let mut reviews = Vec::new();
    let mut blocked = Vec::new();
    let mut cli_blocked = Vec::new();
    let mut lines = Vec::new();
    let mut cli_removed = Vec::new();
    for target in &targets {
        if target.0 == "Claude Desktop" {
            if !target.1.parent().is_some_and(Path::is_dir) {
                return Err("Install and open Claude Desktop once, then check again.".into());
            }
            crate::claude_desktop::require_not_running(&target.1)?;
        }
    }
    for target in targets {
        let name = target.0;
        match Review::inspect(target) {
            Ok(r) => {
                match super::cli::preflight_client(r.format, r.before.as_deref(), &cli) {
                    Ok(cli_effect) => {
                        let base = match &r.kind {
                            Kind::New => format!("{name} — new connection"),
                            Kind::Owned => format!("{name} — replace Hub connection"),
                            Kind::Legacy { id, server } => {
                                format!("{name} — replace old {id} connection\n{server}")
                            }
                        };
                        let line = match cli_effect {
                            super::cli::ClientEffect::Unchanged => base,
                            super::cli::ClientEffect::Add => format!("{base} + add Unity CLI"),
                            super::cli::ClientEffect::Update => {
                                format!("{base} + update Hub Unity CLI")
                            }
                            super::cli::ClientEffect::Remove => {
                                cli_removed.push(name);
                                format!("{base} + remove Hub Unity CLI")
                            }
                        };
                        lines.push(line);
                        reviews.push(r);
                    }
                    Err(_) => cli_blocked.push(name),
                }
            }
            Err(_) => blocked.push(name),
        }
    }
    if !blocked.is_empty() {
        return Err(format!("Hub could not recognise the MCP settings for {}. Nothing was changed. Untick the affected app or edit its entry in the AI app, then try again.", blocked.join(", ")));
    }
    if !cli_blocked.is_empty() {
        return Err(format!("Hub kept an existing Unity CLI entry for {}. Nothing was changed. Review that entry in the AI app or turn off Unity CLI, then try again.", cli_blocked.join(", ")));
    }
    for review in &reviews {
        crate::client_recovery_ui::require_no_pending_adjacent(&review.path)?;
    }
    let cli_notice = cli.connect_notice(&cli_removed);
    Ok(Batch {
        clients: reviews,
        cli,
        summary: format!(
            "{}\n\nHub keeps a backup of each existing settings file.",
            lines.join("\n")
        ),
        cli_notice,
    })
}

impl Batch {
    pub(super) fn cli_plan(&self) -> &super::cli::Plan {
        &self.cli
    }

    pub(super) fn cli_notice(&self) -> Option<String> {
        self.cli_notice.clone()
    }

    pub(super) fn approve(
        self,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<(Vec<Review>, super::cli::Plan), String> {
        if self.clients.is_empty() || !confirm(self.summary) {
            return Err("Local MCP connection cancelled. No settings were changed.".into());
        }
        for review in &self.clients {
            if review.name == "Claude Desktop" {
                crate::claude_desktop::require_not_running(&review.path)?;
            }
            review.unchanged()?;
        }
        Ok((self.clients, self.cli))
    }
}

// Rendering requires an exact reviewed source. Publication additionally binds
// those bytes to the particular client path and the journal's before-image.
pub(crate) fn approved_json(config: &Value, open: bool) -> bool {
    super::CONNECTION.with_borrow(|c| {
        c.as_ref().is_some_and(|c| {
            c.clients.iter().any(|r| {
                matches!(r.kind, Kind::Legacy { .. })
                    && matches!(
                        (r.format, open),
                        (Format::Json, false) | (Format::OpenCode, true)
                    )
                    && r.before.as_deref().is_some_and(|text| {
                        jsonc::parse_unambiguous(text).is_ok_and(|doc| doc == *config)
                    })
            })
        })
    })
}

pub(crate) fn approved_toml(text: &str) -> bool {
    super::CONNECTION.with_borrow(|c| {
        c.as_ref().is_some_and(|c| {
            c.clients.iter().any(|r| {
                matches!(r.kind, Kind::Legacy { .. })
                    && matches!(r.format, Format::Codex)
                    && r.before.as_deref() == Some(text)
            })
        })
    })
}

pub(super) fn verify_before(
    reviews: &[Review],
    path: &Path,
    before: Option<&[u8]>,
) -> Result<Format, String> {
    let r = reviews.iter().find(|r| r.path == path).ok_or(CHANGED)?;
    if r.before.as_deref().map(str::as_bytes) != before {
        return Err(CHANGED.into());
    }
    r.unchanged()?;
    Ok(r.format)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client_migration::recovery::Transaction;
    use crate::local_source::{with_connection, Connection};
    use serde_json::json;
    use std::{
        fs,
        os::unix::fs::{symlink, PermissionsExt},
    };

    fn review(
        targets: Vec<Target>,
        confirm: impl FnOnce(String) -> bool,
    ) -> Result<Vec<Review>, String> {
        preflight(targets, super::super::cli::Plan::Keep)?
            .approve(confirm)
            .map(|(clients, _)| clients)
    }

    fn old(root: &Path, format: Format, id: &str) -> (String, String) {
        let base = root.join(".local/share/creator-works-mcp/server");
        let node = base.join("runtime/node").display().to_string();
        let server = base.join(format!("{id}-mcp.mjs")).display().to_string();
        let vars = json!({"UNITY_PROJECT_PATH":"/old", "CREATOR_WORKS_TOOL_GROUPS":"core", "EXTRA":"preserved"});
        let text = match format {
            Format::Codex => format!("# unrelated comment\n[mcp_servers.other]\ncommand='keep'\n[mcp_servers.{id}]\ncommand='{node}'\nargs=['{server}']\n[mcp_servers.{id}.env]\nUNITY_PROJECT_PATH='/old'\nCREATOR_WORKS_TOOL_GROUPS='core'\nEXTRA='preserved'\n"),
            Format::Json => json!({"mcpServers":{"other":{"command":"keep"},id:{"command":node,"args":[server],"env":vars}}}).to_string(),
            Format::OpenCode => format!("// unrelated comment\n{}",json!({"mcp":{"other":{"command":["keep"]},id:{"type":"local","enabled":true,"command":[node,server],"environment":vars}}})),
        };
        (text, server)
    }

    fn render(name: &str, before: &str, channel: &crate::ProjectChannel) -> Result<String, String> {
        let (node, server) = crate::local_source::target().unwrap();
        if name == "Codex" {
            return crate::build_codex_mcp_config(before, channel, &node, &server, "core");
        }
        let config = jsonc::parse_unambiguous(before)?;
        let build = match name {
            "Claude Code" => crate::build_claude_mcp_config,
            "Antigravity" => crate::build_antigravity_mcp_config,
            "OpenCode" => crate::build_opencode_mcp_config,
            _ => unreachable!(),
        };
        let after = build(config, channel, &node, &server, "core")?;
        if name == "OpenCode" {
            let entry = &after["mcp"][MCP_CLIENT_ID];
            client_ownership::guard_json(&jsonc::parse_unambiguous(before)?, Some(entry), true)?;
            jsonc::update_managed_entry(before, "mcp", MCP_CLIENT_ID, LEGACY_MCP_CLIENT_ID, entry)
        } else {
            Ok(after.to_string())
        }
    }

    #[test]
    fn reviewed_standalone_switch_retains_0644_before_images_and_unrelated_data() {
        let _scope = crate::integration_context::Scope::enter().unwrap();
        for id in IDS {
            let dir = super::super::tests::fixture();
            let root = dir.path();
            let channel = crate::ProjectChannel {
                id: "one".into(),
                name: "test".into(),
                unity_project_path: root.display().to_string(),
                scene_path: None,
                enabled: true,
                extra: Default::default(),
            };
            let targets = vec![
                ("Claude Code", root.join("claude.json"), Format::Json),
                ("Antigravity", root.join("antigravity.json"), Format::Json),
                ("OpenCode", root.join("opencode.jsonc"), Format::OpenCode),
                ("Codex", root.join("config.toml"), Format::Codex),
            ];
            for (_, path, format) in &targets {
                fs::write(path, old(root, *format, id).0).unwrap();
                fs::set_permissions(path, fs::Permissions::from_mode(0o644)).unwrap();
            }
            let server = old(root, Format::Json, id).1;
            assert!(!Path::new(&server).exists());
            let mut connection = Connection::new(root.into(), None, b"node", b"built");
            connection.clients = review(targets.clone(), |message| {
                for (name, _, _) in &targets {
                    assert!(message
                        .contains(&format!("{name} — replace old {id} connection\n{server}")));
                }
                assert!(message.contains("backup"));
                true
            })
            .unwrap();
            connection.stage(b"node", b"built").unwrap();
            with_connection(connection, || {
                for (name, path, format) in targets {
                    let original = fs::read_to_string(&path).unwrap();
                    let before = Some(original.as_bytes());
                    let after = render(name, &original, &channel).unwrap();
                    assert!(after.contains("preserved") && after.contains("keep"));
                    assert!(after.contains(OWNER) && !after.contains(&server));
                    if !matches!(format, Format::Json) {
                        assert!(after.contains("unrelated comment"));
                    }
                    if name == "Claude Code" {
                        assert!(crate::remove_claude_mcp_config_at(&path, |_, _, _| panic!(
                            "unowned disconnect"
                        ))
                        .is_err());
                        assert_eq!(fs::read(&path).unwrap(), original.as_bytes());
                    }
                    super::super::recheck(&path, before, &after).unwrap();
                    let journals = root.join(format!("journals-{name}"));
                    crate::client_setup_write::commit_fixture(
                        name, &path, before, &after, &journals,
                    )
                    .unwrap();
                    let journal = fs::read_dir(journals)
                        .unwrap()
                        .flatten()
                        .map(|e| e.path())
                        .find(|p| p.is_dir())
                        .unwrap();
                    let report = Transaction::open(&journal, std::slice::from_ref(&path))
                        .unwrap()
                        .inspect()
                        .unwrap();
                    assert!(report.completed);
                    assert_eq!(
                        fs::read(&report.files[0].before_backup).unwrap(),
                        original.as_bytes()
                    );
                    assert_eq!(fs::read_to_string(&path).unwrap(), after);
                    assert!(matches!(
                        Review::inspect((name, path, format)).unwrap().kind,
                        Kind::Owned
                    ));
                }
            });
        }
    }

    #[test]
    fn custom_clients_block_the_entire_selection_before_confirmation_and_cancel_keeps_every_byte() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let good = root.join("claude.json");
        let before = old(root, Format::Json, MCP_CLIENT_ID).0;
        fs::write(&good, &before).unwrap();
        let bad = root.join("antigravity.json");
        let custom = before.replace("runtime/node", "custom");
        fs::write(&bad, &custom).unwrap();
        let new = root.join("config.toml");
        let open = root.join("opencode.jsonc");
        let unknown = old(root, Format::OpenCode, LEGACY_MCP_CLIENT_ID)
            .0
            .replace("EXTRA", "NODE_OPTIONS");
        fs::write(&open, &unknown).unwrap();
        let targets = vec![
            ("Codex", new.clone(), Format::Codex),
            ("Claude Code", good.clone(), Format::Json),
            ("Antigravity", bad.clone(), Format::Json),
            ("OpenCode", open.clone(), Format::OpenCode),
        ];
        let error = review(targets.clone(), |_| panic!("custom batch must not prompt"))
            .err()
            .unwrap();
        for part in [
            "Antigravity",
            "OpenCode",
            "Nothing was changed",
            "Untick",
            "edit",
        ] {
            assert!(error.contains(part));
        }
        assert!(review(targets[..2].to_vec(), |_| false).is_err());
        assert_eq!(fs::read_to_string(&good).unwrap(), before);
        assert_eq!(fs::read_to_string(&bad).unwrap(), custom);
        assert_eq!(fs::read_to_string(&open).unwrap(), unknown);
        assert!(!new.exists());
        assert_eq!(fs::read_dir(root).unwrap().count(), 3);
    }

    #[test]
    fn review_does_not_transfer_to_a_new_path_or_changed_entry() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("claude.json");
        let text = old(dir.path(), Format::Json, MCP_CLIENT_ID).0;
        let changed = text.replace("preserved", "different");
        let targets = vec![("Claude Code", path.clone(), Format::Json)];
        fs::write(&path, &text).unwrap();
        assert!(review(targets.clone(), |_| {
            fs::write(&path, &changed).unwrap();
            true
        })
        .is_err());
        fs::write(&path, &text).unwrap();
        let approved = review(targets, |_| true).unwrap();
        assert!(verify_before(
            &approved,
            &dir.path().join("other.json"),
            Some(text.as_bytes())
        )
        .is_err());
        fs::write(&path, &changed).unwrap();
        for before in [&changed, &text] {
            assert!(verify_before(&approved, &path, Some(before.as_bytes())).is_err());
        }
        assert_eq!(fs::read_to_string(path).unwrap(), changed);
    }

    #[test]
    fn unrecognised_options_owners_overrides_links_or_multiple_entries_are_never_adopted() {
        let dir = tempfile::tempdir().unwrap();
        let text = old(dir.path(), Format::Json, MCP_CLIENT_ID).0;
        let mut config = jsonc::parse_unambiguous(&text).unwrap();
        let entry = config["mcpServers"][MCP_CLIENT_ID].clone();
        for field in ["NODE_OPTIONS", "node_path", "LD_PRELOAD", OWNER_KEY] {
            assert!(inspect_json(&text.replace("EXTRA", field), false).is_err());
        }
        for bad in [
            text.replace("\"env\":", "\"unexpected\":1,\"env\":"),
            text.replace("\"args\":[", "\"args\":[\"extra\","),
            text.replace("runtime/node", "runtime/other"),
        ] {
            assert!(inspect_json(&bad, false).is_err());
        }
        config["mcpServers"][LEGACY_MCP_CLIENT_ID] = entry;
        assert!(inspect_json(&config.to_string(), false).is_err());
        let link = dir.path().join(".local");
        symlink(dir.path(), link).unwrap();
        assert!(inspect_json(&text, false).is_err());
    }

    #[test]
    fn linux_claude_desktop_preflight_legacy_replacement_running_refusal_disconnect_and_recovery() {
        use std::os::unix::fs::symlink;
        let _scope = crate::integration_context::Scope::enter().unwrap();
        let dir = super::super::tests::fixture();
        let root = dir.path();
        let claude_dir = root.join("Claude");
        fs::create_dir_all(&claude_dir).unwrap();
        let desktop_path = claude_dir.join("claude_desktop_config.json");
        let codex_path = root.join("config.toml");
        let codex_before = "model = 'keep'\n";
        fs::write(&codex_path, codex_before).unwrap();

        let channel = crate::ProjectChannel {
            id: "d1".into(),
            name: "proj".into(),
            unity_project_path: root.display().to_string(),
            scene_path: None,
            enabled: true,
            extra: Default::default(),
        };

        // Legacy creator-works AND legacy banter entries replace cleanly with backup when approved,
        // preserving other servers, preferences, custom env vars, and Unity CLI entries.
        for id in IDS {
            let base = root.join(".local/share/creator-works-mcp/server");
            let node = base.join("runtime/node").display().to_string();
            let server = base.join(format!("{id}-mcp.mjs")).display().to_string();
            let before = json!({
                "preferences": {"theme": "dark", "keep": true},
                "mcpServers": {
                    "other": {"command": "keep", "args": ["--flag"]},
                    id: {
                        "command": node,
                        "args": [server],
                        "env": {"UNITY_PROJECT_PATH": "/old", "EXTRA": "preserved"}
                    }
                }
            })
            .to_string();
            fs::write(&desktop_path, &before).unwrap();

            // Without local approval, claude_desktop::merge still refuses unowned / banter entries.
            let unapproved_entry = json!({
                "command": "/n", "args": ["/s"],
                "env": {OWNER_KEY: OWNER}
            });
            assert!(crate::claude_desktop::merge(
                serde_json::from_str(&before).unwrap(),
                unapproved_entry.clone()
            )
            .is_err());

            // While Claude Desktop SingletonLock points to live pid, preflight blocks ALL apps!
            let lock = claude_dir.join("SingletonLock");
            let host = {
                let mut buf = [0u8; 256];
                assert_eq!(unsafe { libc::gethostname(buf.as_mut_ptr() as *mut libc::c_char, buf.len()) }, 0);
                let end = buf.iter().position(|&b| b == 0).unwrap();
                std::str::from_utf8(&buf[..end]).unwrap().to_owned()
            };
            symlink(format!("{host}-{}", std::process::id()), &lock).unwrap();
            let targets = vec![
                ("Codex", codex_path.clone(), Format::Codex),
                ("Claude Desktop", desktop_path.clone(), Format::Json),
            ];
            let err = preflight(targets.clone(), super::super::cli::Plan::Keep)
                .err()
                .unwrap();
            assert_eq!(err, crate::claude_desktop::RUNNING);
            assert_eq!(fs::read_to_string(&codex_path).unwrap(), codex_before);
            assert_eq!(fs::read_to_string(&desktop_path).unwrap(), before);
            // Read-only inspect still works while Desktop is running!
            assert!(matches!(
                Review::inspect(("Claude Desktop", desktop_path.clone(), Format::Json))
                    .unwrap()
                    .kind,
                Kind::Legacy { .. }
            ));

            // Remove running lock -> preflight succeeds and lists Claude Desktop legacy replacement.
            fs::remove_file(&lock).unwrap();
            let mut connection = Connection::new(root.into(), None, b"node", b"built");
            connection.stage(b"node", b"built").unwrap();
            connection.clients = review(targets, |summary| {
                assert!(summary.contains(&format!("Claude Desktop — replace old {id} connection")));
                true
            })
            .unwrap();
            with_connection(connection, || {
                let (cmd, srv) = crate::local_source::target().unwrap();
                let entry = crate::desktop_entry_for_target(&channel, &cmd, &srv, "core").unwrap();
                let merged = crate::merge_desktop_entry(
                    serde_json::from_str(&before).unwrap(),
                    entry,
                )
                .unwrap();
                assert_eq!(merged["preferences"], json!({"theme": "dark", "keep": true}));
                assert_eq!(merged["mcpServers"]["other"], json!({"command": "keep", "args": ["--flag"]}));
                assert_eq!(merged["mcpServers"][MCP_CLIENT_ID]["env"]["EXTRA"], "preserved");
                assert!(merged["mcpServers"].get(LEGACY_MCP_CLIENT_ID).is_none());
                let after = serde_json::to_string_pretty(&merged).unwrap();
                super::super::recheck(&desktop_path, Some(before.as_bytes()), &after).unwrap();
                let journals = root.join(format!("desktop-journals-{id}"));
                crate::client_setup_write::commit_fixture(
                    "Claude Desktop",
                    &desktop_path,
                    Some(before.as_bytes()),
                    &after,
                    &journals,
                )
                .unwrap();
                assert!(matches!(
                    Review::inspect(("Claude Desktop", desktop_path.clone(), Format::Json))
                        .unwrap()
                        .kind,
                    Kind::Owned
                ));
            });

            // Disconnect removes owned creator-works and preserves other servers & preferences.
            let current_text = fs::read_to_string(&desktop_path).unwrap();
            let mut current_doc: Value = serde_json::from_str(&current_text).unwrap();
            assert!(crate::claude_desktop::owned(&current_doc["mcpServers"][MCP_CLIENT_ID]));
            current_doc["mcpServers"].as_object_mut().unwrap().remove(MCP_CLIENT_ID);
            let disconnected = serde_json::to_string_pretty(&current_doc).unwrap();
            super::super::recheck(&desktop_path, Some(current_text.as_bytes()), &disconnected).unwrap();
            assert!(disconnected.contains("\"theme\": \"dark\""));
            assert!(disconnected.contains("\"other\""));
        }

        // Recovery check: interrupted Desktop transaction refuses while running, resumes when closed.
        let before = json!({"preferences":{"keep":true}}).to_string();
        let conn = Connection::new(root.into(), None, b"node", b"built");
        conn.stage(b"node", b"built").unwrap();
        let (cmd, srv) = conn.command();
        let after = json!({
            "preferences": {"keep": true},
            "mcpServers": {
                "creator-works": {"command": cmd, "args": [srv], "env": {OWNER_KEY: OWNER}}
            }
        })
        .to_string();
        fs::write(&desktop_path, &before).unwrap();
        let journals = root.join("desktop-recovery");
        let tx = Transaction::prepare(
            &journals,
            vec![crate::client_migration::recovery::ReviewedWrite::new(
                "Claude Desktop",
                &desktop_path,
                before.as_bytes(),
                after.as_bytes(),
            )],
        )
        .unwrap();
        let lock = claude_dir.join("SingletonLock");
        let host = {
            let mut buf = [0u8; 256];
            assert_eq!(unsafe { libc::gethostname(buf.as_mut_ptr() as *mut libc::c_char, buf.len()) }, 0);
            let end = buf.iter().position(|&b| b == 0).unwrap();
            std::str::from_utf8(&buf[..end]).unwrap().to_owned()
        };
        symlink(format!("{host}-{}", std::process::id()), &lock).unwrap();
        assert_eq!(
            crate::claude_desktop::require_not_running(&desktop_path),
            Err(crate::claude_desktop::RUNNING.into())
        );
        fs::remove_file(&lock).unwrap();
        crate::claude_desktop::require_not_running(&desktop_path).unwrap();
        assert!(tx.resume(|_| true).unwrap().completed);
        assert_eq!(fs::read_to_string(&desktop_path).unwrap(), after);
    }
}
