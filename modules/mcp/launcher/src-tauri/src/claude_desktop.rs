//! Claude Desktop is a separate client from Claude Code. Never touch its account data.
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

pub(crate) const RUNNING: &str =
    "Claude Desktop is open. Quit it fully, then try again. Nothing was changed.";
pub(crate) const UNCERTAIN_RUNNING: &str =
    "Claude Desktop may be open (its lock file could not be confirmed). Quit it fully, then try again. Nothing was changed.";

pub(crate) fn path() -> Result<PathBuf, String> {
    if !cfg!(any(windows, target_os = "macos", target_os = "linux")) {
        return Err(
            "Claude Desktop local setup is available on Windows, macOS and Linux.".into(),
        );
    }
    dirs::config_dir()
        .map(|root| root.join("Claude/claude_desktop_config.json"))
        .ok_or("Claude Desktop settings folder is unavailable.".into())
}

#[cfg(target_os = "linux")]
fn current_hostname() -> Option<String> {
    let mut buf = [0u8; 256];
    if unsafe { libc::gethostname(buf.as_mut_ptr() as *mut libc::c_char, buf.len()) } != 0 {
        return None;
    }
    let end = buf.iter().position(|&b| b == 0)?;
    std::str::from_utf8(&buf[..end])
        .ok()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

#[cfg(target_os = "linux")]
fn linux_pid_alive(pid: i32) -> Result<bool, ()> {
    if pid <= 0 {
        return Err(());
    }
    let rc = unsafe { libc::kill(pid, 0) };
    if rc == 0 {
        return Ok(true);
    }
    match std::io::Error::last_os_error().raw_os_error() {
        Some(libc::EPERM) => Ok(true),
        Some(libc::ESRCH) => Ok(false),
        _ => Err(()),
    }
}

#[cfg(any(target_os = "linux", test))]
fn check_singleton_lock(
    lock_path: &Path,
    local_host: Option<&str>,
    pid_alive: impl Fn(i32) -> Result<bool, ()>,
) -> Result<(), String> {
    let meta = match fs::symlink_metadata(lock_path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(UNCERTAIN_RUNNING.into()),
    };
    if !meta.file_type().is_symlink() {
        return Err(UNCERTAIN_RUNNING.into());
    }
    let target = fs::read_link(lock_path).map_err(|_| UNCERTAIN_RUNNING)?;
    let Some(text) = target.to_str() else {
        return Err(UNCERTAIN_RUNNING.into());
    };
    let Some((host, pid_str)) = text.rsplit_once('-') else {
        return Err(UNCERTAIN_RUNNING.into());
    };
    if host.is_empty()
        || pid_str.is_empty()
        || !pid_str.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err(UNCERTAIN_RUNNING.into());
    }
    let Ok(pid) = pid_str.parse::<i32>() else {
        return Err(UNCERTAIN_RUNNING.into());
    };
    if pid <= 0 {
        return Err(UNCERTAIN_RUNNING.into());
    }
    let Some(local_host) = local_host.filter(|h| !h.is_empty()) else {
        return Err(UNCERTAIN_RUNNING.into());
    };
    if host != local_host {
        return Err(UNCERTAIN_RUNNING.into());
    }
    match pid_alive(pid) {
        Ok(true) => Err(RUNNING.into()),
        Ok(false) => Ok(()),
        Err(()) => Err(UNCERTAIN_RUNNING.into()),
    }
}

pub(crate) fn require_not_running(config_path: &Path) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let Some(parent) = config_path.parent() else {
            return Err(UNCERTAIN_RUNNING.into());
        };
        let lock_path = parent.join("SingletonLock");
        let host = current_hostname();
        check_singleton_lock(&lock_path, host.as_deref(), linux_pid_alive)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = config_path;
        Ok(())
    }
}

pub(crate) fn read(path: &Path) -> Result<(Option<Vec<u8>>, Value), String> {
    crate::settings_backup::reject_links(path)?;
    let mut file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok((None, json!({}))),
        Err(_) => return Err("Cannot read client settings. Nothing was changed.".into()),
    };
    let mut bytes = Vec::new();
    file.by_ref()
        .take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read client settings.")?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err("Client settings exceed 2 MiB. Nothing was changed.".into());
    }
    let config: Value = serde_json::from_slice(&bytes)
        .map_err(|_| "Client settings contain invalid JSON. Fix the file before retrying; it was not overwritten.")?;
    if !config.is_object()
        || config
            .get("mcpServers")
            .is_some_and(|servers| !servers.is_object())
    {
        return Err(
            "Client settings and mcpServers must be JSON objects. Nothing was changed.".into(),
        );
    }
    Ok((Some(bytes), config))
}

pub(crate) fn merge(mut config: Value, entry: Value) -> Result<Value, String> {
    if !config.is_object()
        || config
            .get("mcpServers")
            .is_some_and(|servers| !servers.is_object())
    {
        return Err("Claude Desktop settings and mcpServers must be JSON objects.".into());
    }
    #[cfg(feature = "linux-local-source")]
    let approved_local = crate::integration_context::active()
        && crate::local_source::clients::approved_json(&config, false);
    #[cfg(not(feature = "linux-local-source"))]
    let approved_local = false;
    if config.get("mcpServers").is_none() {
        config["mcpServers"] = json!({});
    }
    if !approved_local {
        if let Some(existing) = config["mcpServers"].get(crate::MCP_CLIENT_ID) {
            let allow_same = !(cfg!(feature = "linux-local-source")
                && crate::integration_context::active());
            if !(owned(existing)
                || (allow_same
                    && existing["command"] == entry["command"]
                    && existing["args"] == entry["args"]))
            {
                return Err("Claude Desktop already has a different creator-works entry. It was kept; review it in Desktop Settings > Developer > Edit Config.".into());
            }
        }
        // A former entry may still be in use; do not silently add a second server.
        if config["mcpServers"]
            .get(crate::LEGACY_MCP_CLIENT_ID)
            .is_some()
        {
            return Err("Claude Desktop has a legacy banter entry. Review it before adding Creator Works to avoid duplicate connections.".into());
        }
    } else if let Some(servers) = config["mcpServers"].as_object_mut() {
        servers.remove(crate::LEGACY_MCP_CLIENT_ID);
    }
    config["mcpServers"][crate::MCP_CLIENT_ID] = entry;
    Ok(config)
}

pub(crate) fn owned(entry: &Value) -> bool {
    crate::client_ownership::guard_json(
        &json!({"mcpServers":{crate::MCP_CLIENT_ID:entry}}),
        None,
        false,
    ) == Ok(true)
}

pub(crate) fn write(path: &Path, before: Option<&[u8]>, config: &Value) -> Result<(), String> {
    require_not_running(path)?;
    let protected = crate::client_setup_write::protected();
    write_using(path, before, config, protected, |text| {
        if protected {
            crate::client_setup_write::commit("Claude Desktop", path, before, text)
        } else {
            crate::atomic_write(path, text)
        }
    })
}

fn write_using(
    path: &Path,
    before: Option<&[u8]>,
    config: &Value,
    protected: bool,
    publish: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(), String> {
    crate::settings_backup::reject_links(path)?;
    if !protected {
        crate::settings_backup::retain(path)?;
        let now = read(path)?.0;
        if now.as_deref() != before {
            return Err(
                "Client settings changed during setup. Check again before retrying.".into(),
            );
        }
    }
    let text =
        serde_json::to_string_pretty(config).map_err(|_| "Cannot encode client settings.")?;
    publish(&text)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn entry() -> Value {
        json!({"command":"/private/node", "args":["/private/server.mjs"],"env":{"CREATOR_WORKS_CONFIG_OWNER":"creator-hub-v1"}})
    }
    #[cfg(windows)]
    #[test]
    fn refuses_concurrent_edit_after_desktop_parse() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().canonicalize().unwrap().join("desktop.json");
        fs::write(&path, b"{\"preferences\":{\"keep\":true}}\n").unwrap();
        let (before, config) = read(&path).unwrap();
        let merged = merge(config, entry()).unwrap();
        let external = b"{\"preferences\":{\"concurrent\":true}}\r\n";
        let journal_root = path.parent().unwrap().join("journals");
        let result = write_using(&path, before.as_deref(), &merged, true, |text| {
            let edited = path.clone();
            std::thread::spawn(move || fs::write(edited, external).unwrap())
                .join()
                .unwrap();
            crate::client_setup_write::commit_fixture(
                "Claude Desktop",
                &path,
                before.as_deref(),
                text,
                &journal_root,
            )
        });
        assert!(result.is_err());
        assert_eq!(fs::read(&path).unwrap(), external);
    }
    #[test]
    fn preserves_other_servers_preferences_and_requires_ownership() {
        let original =
            json!({"preferences":{"keep":true},"mcpServers":{"other":{"command":"other"}}});
        let merged = merge(original.clone(), entry()).unwrap();
        assert_eq!(merged["preferences"], original["preferences"]);
        assert_eq!(
            merged["mcpServers"]["other"],
            original["mcpServers"]["other"]
        );
        assert_eq!(merge(merged.clone(), entry()).unwrap(), merged);
        assert!(merge(
            json!({"mcpServers":{"creator-works":{"command":"custom"}}}),
            entry()
        )
        .is_err());
        assert!(merge(json!({"mcpServers":{"banter":{}}}), entry()).is_err());
        for invalid in [json!(null), json!([]), json!({"mcpServers":[]})] {
            assert!(merge(invalid, entry()).is_err());
        }
    }
    #[test]
    fn backs_up_exact_bytes_and_refuses_stale_or_malformed_writes() {
        let root = std::env::temp_dir().join(format!("desktop-settings-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let path = root.join("claude_desktop_config.json");
        fs::write(&path, b"{\"preferences\":{\"keep\":true}}\n").unwrap();
        let (before, config) = read(&path).unwrap();
        let merged = merge(config, entry()).unwrap();
        let publish = |expected: Option<&[u8]>| {
            write_using(
                &path,
                expected,
                &merged,
                crate::client_setup_write::protected(),
                |text| {
                    if crate::client_setup_write::protected() {
                        crate::client_setup_write::commit_fixture(
                            "Claude Desktop",
                            &path,
                            expected,
                            text,
                            &root.join("journal"),
                        )
                    } else {
                        crate::atomic_write(&path, text)
                    }
                },
            )
        };
        publish(before.as_deref()).unwrap();
        let backup = fs::read_dir(root.join(".creator-hub-settings-backups"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert_eq!(fs::read(backup).unwrap(), before.unwrap());
        assert!(publish(Some(b"stale")).is_err());
        fs::write(&path, b"broken JSON").unwrap();
        assert!(read(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"broken JSON");
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_path_and_singleton_lock_states_never_delete_lock_or_write_while_running() {
        use std::os::unix::fs::symlink;
        let p = path().unwrap();
        assert!(p.ends_with("Claude/claude_desktop_config.json"));

        let dir = tempfile::tempdir().unwrap();
        let claude_dir = dir.path().join("Claude");
        fs::create_dir_all(&claude_dir).unwrap();
        let config_path = claude_dir.join("claude_desktop_config.json");
        let lock_path = claude_dir.join("SingletonLock");
        let original = b"{\"preferences\":{\"keep\":true}}\n";
        fs::write(&config_path, original).unwrap();

        // Missing lock is not running.
        check_singleton_lock(&lock_path, Some("my-host"), |_| panic!("no lock")).unwrap();
        require_not_running(&config_path).unwrap();

        // Running pid on this host (with hyphenated hostname) refuses with RUNNING.
        symlink("my-dev-host-4242", &lock_path).unwrap();
        assert_eq!(
            check_singleton_lock(&lock_path, Some("my-dev-host"), |pid| {
                assert_eq!(pid, 4242);
                Ok(true)
            }),
            Err(RUNNING.into())
        );
        // Dead pid on this host is not running and leaves lock untouched.
        check_singleton_lock(&lock_path, Some("my-dev-host"), |_| Ok(false)).unwrap();
        assert!(fs::symlink_metadata(&lock_path).is_ok());

        // Foreign hostname counts as running (could not be confirmed).
        let foreign = check_singleton_lock(&lock_path, Some("other-host"), |_| Ok(false)).unwrap_err();
        assert_eq!(foreign, UNCERTAIN_RUNNING);
        assert!(foreign.contains("could not be confirmed"));

        // Malformed symlink targets count as running (could not be confirmed).
        for bad in ["nohyphen", "host-abc", "host-0", "host--5", "-123", "host-+10"] {
            fs::remove_file(&lock_path).unwrap();
            symlink(bad, &lock_path).unwrap();
            assert_eq!(
                check_singleton_lock(&lock_path, Some("host"), |_| Ok(false)),
                Err(UNCERTAIN_RUNNING.into()),
                "bad lock target: {bad}"
            );
            assert!(fs::symlink_metadata(&lock_path).is_ok());
        }

        // Regular file instead of symlink counts as running (could not be confirmed).
        fs::remove_file(&lock_path).unwrap();
        fs::write(&lock_path, b"not-a-symlink").unwrap();
        assert_eq!(
            check_singleton_lock(&lock_path, Some("host"), |_| Ok(false)),
            Err(UNCERTAIN_RUNNING.into())
        );

        // Live OS pid on current host refuses require_not_running AND write(), leaving file untouched.
        fs::remove_file(&lock_path).unwrap();
        let host = current_hostname().unwrap();
        let live_pid = std::process::id();
        symlink(format!("{host}-{live_pid}"), &lock_path).unwrap();
        assert_eq!(require_not_running(&config_path), Err(RUNNING.into()));
        // Read-only status/read still works while running!
        let (_, parsed) = read(&config_path).unwrap();
        assert_eq!(parsed["preferences"]["keep"], true);
        // Write refuses while running and leaves config and lock intact.
        assert_eq!(
            write(&config_path, Some(original), &json!({"preferences":{"keep":false}})),
            Err(RUNNING.into())
        );
        assert_eq!(fs::read(&config_path).unwrap(), original);
        assert!(fs::symlink_metadata(&lock_path).is_ok());

        // Real reaped child pid is treated as dead (not running).
        let mut child = std::process::Command::new("/bin/true").spawn().unwrap();
        let dead_pid = child.id();
        assert!(child.wait().unwrap().success());
        fs::remove_file(&lock_path).unwrap();
        symlink(format!("{host}-{dead_pid}"), &lock_path).unwrap();
        require_not_running(&config_path).unwrap();
        assert!(fs::symlink_metadata(&lock_path).is_ok());
    }
}
