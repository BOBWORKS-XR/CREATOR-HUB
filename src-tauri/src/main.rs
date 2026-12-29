#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod builtin;
mod catalog;
mod community;
mod community_project;
mod convergence;
use convergence::stores::storage as settings_backup;
#[allow(dead_code)]
mod convergence_dependencies;
#[cfg(all(target_os = "linux", feature = "experimental-linux-migration"))]
mod convergence_linux;
#[allow(dead_code)]
#[path = "../../modules/mcp/launcher/src-tauri/src/migration_recovery.rs"]
mod convergence_recovery;
mod features;
#[cfg(all(
    target_os = "linux",
    any(
        feature = "experimental-flatpak-host",
        feature = "experimental-flatpak-ui"
    )
))]
#[allow(dead_code)]
mod flatpak_bootstrap;
#[cfg(any(all(target_os = "linux", feature = "experimental-flatpak-host"), test))]
#[allow(dead_code)]
mod flatpak_rpc;
#[cfg(all(target_os = "macos", test))]
#[allow(dead_code)]
#[path = "../../native/host_parent_macos.rs"]
mod host_parent_macos;
mod hosted;
mod hosted_operation;
mod hosted_restore;
#[cfg(any(unix, test))]
mod installation_identity;
mod installer_preflight;
mod launch;
#[cfg(any(windows, test))]
#[allow(dead_code)]
mod legacy_removal_windows;
#[cfg(windows)]
#[allow(dead_code)]
mod legacy_retirement_windows;
#[cfg(windows)]
#[allow(dead_code)]
mod legacy_shortcut_native_windows;
#[cfg(windows)]
#[allow(dead_code)]
mod legacy_shortcuts_windows;
#[cfg(all(target_os = "linux", feature = "experimental-linux-portable-host"))]
mod linux_portable_host;
#[cfg(all(target_os = "linux", feature = "experimental-linux-migration"))]
mod linux_retirement;
#[cfg(any(target_os = "linux", test))]
mod linux_update;
#[cfg(any(target_os = "macos", test))]
mod mac_update;
mod manager;
mod mcp_runtime;
#[cfg(all(target_os = "linux", feature = "integrated-features"))]
mod mcp_update_handoff;
mod native_support;
mod platform;
#[path = "../../native/plugins_retirement.rs"]
mod plugins_retirement;
#[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
mod portable_package;
#[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
mod portable_update;
mod preferences;
mod projects;
mod self_update;
mod update_target;
#[cfg(any(windows, test))]
mod windows_update_identity;
mod usage_terms;
use catalog::AppId;
use tauri::{Emitter, Manager as _};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

struct ShellKey(String);

#[tauri::command]
async fn community_projects(
    handle: tauri::AppHandle,
) -> Result<community_project::Targets, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = handle.state::<manager::Manager>().begin()?;
        let extra = projects::community_paths(&handle)?;
        community_project::projects_worker(handle, extra)
    })
    .await
    .map_err(|_| "Project discovery worker failed.")?
}
#[tauri::command]
async fn choose_community_project(
    handle: tauri::AppHandle,
) -> Result<Option<community_project::Target>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = handle.state::<manager::Manager>().begin()?;
        community_project::pick_worker(handle)
    })
    .await
    .map_err(|_| "Project selection worker failed.")?
}
#[tauri::command]
async fn install_community_menu(
    handle: tauri::AppHandle,
    project_id: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = handle.state::<manager::Manager>().begin()?;
        community_project::install_worker(handle, project_id)
    })
    .await
    .map_err(|_| "Unity menu worker failed.")?
}
#[tauri::command]
async fn queue_community_import(
    handle: tauri::AppHandle,
    id: String,
    project_id: String,
    operation_id: Option<String>,
) -> Result<community_project::Outcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = handle.state::<manager::Manager>().begin()?;
        community::queue_import_worker(handle, id, project_id, operation_id)
    })
    .await
    .map_err(|_| "Unity import queue worker failed.")?
}
#[tauri::command]
async fn community_import_status(
    handle: tauri::AppHandle,
    project_id: String,
    request_id: String,
) -> Result<community_project::Outcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        community_project::status_worker(handle, project_id, request_id)
    })
    .await
    .map_err(|_| "Unity receipt worker failed.")?
}

#[tauri::command]
async fn community_catalogue(
    handle: tauri::AppHandle,
    refresh: bool,
) -> Result<community::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || community::catalogue_worker(handle, refresh))
        .await
        .map_err(|_| "Community worker failed.")?
}
#[tauri::command]
async fn open_community_link(
    handle: tauri::AppHandle,
    id: String,
    kind: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || community::open_link_worker(handle, id, kind))
        .await
        .map_err(|_| "Community link worker failed.")?
}
#[tauri::command]
async fn download_community_package(
    handle: tauri::AppHandle,
    id: String,
    operation_id: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = handle.state::<manager::Manager>().begin()?;
        community::download_worker(handle, id, operation_id)
    })
    .await
    .map_err(|_| "Community download worker failed.")?
}

#[tauri::command]
fn community_transfer_status(
    handle: tauri::AppHandle,
) -> Result<Option<community::transfer::Progress>, String> {
    handle.state::<community::Community>().1.status()
}
#[tauri::command]
fn cancel_community_transfer(handle: tauri::AppHandle, operation_id: String) -> Result<(), String> {
    handle
        .state::<community::Community>()
        .1
        .cancel(&operation_id)
}

#[tauri::command]
async fn app_inventory(
    app: tauri::AppHandle,
    check: bool,
    preview: bool,
) -> Result<manager::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(snapshot) = builtin::inventory(&app)? {
            return Ok(snapshot);
        }
        app.state::<manager::Manager>().snapshot(check, preview)
    })
    .await
    .map_err(|_| "App discovery worker failed.")?
}

#[tauri::command]
async fn download_app(
    handle: tauri::AppHandle,
    app: AppId,
    version: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        handle
            .state::<manager::Manager>()
            .prepare(app, version, |p| {
                let _ = handle.emit("app-progress", p);
            })
    })
    .await
    .map_err(|_| "Download worker failed.")?
}

#[tauri::command]
async fn disconnect_mcp(handle: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        handle.state::<manager::Manager>().disconnect_mcp(|count| {
            handle.dialog().message(format!("Stop {count} private Creator Works MCP runtime(s) so MCP can be updated?\n\nFinish active AI work first. This ends MCP connections, including stuck ones. AI apps, Unity, unrelated Node processes, projects and settings are not closed or changed. Unity commands already submitted may still finish.\n\nPause or disable this MCP in your AI client if it reconnects automatically. Reconnect after updating."))
                .title("Disconnect MCP for update").kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom("Disconnect MCP".into(), "Cancel".into())).blocking_show()
        })
    }).await.map_err(|_| "MCP disconnect worker failed.")?
}

#[tauri::command]
async fn install_app(
    handle: tauri::AppHandle,
    app: AppId,
    version: String,
    reopen: bool,
    close_running: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let approved = handle.dialog().message(format!("Install or update {} {} from its verified official release?\n\nKeep the default installation folder. Your Unity projects and AI settings will not be changed by Hub. Older installers may show their normal installation window. No app, Unity Editor or MCP client will be force-closed.{}", app.name(), version, if close_running { "\n\nYou also allow a compatible idle app to close normally before updating." } else { "" }))
            .title("Install Creator app").kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancelCustom("Install".into(), "Cancel".into())).blocking_show();
        if !approved { return Ok("Installation cancelled. Nothing was installed.".into()); }
        handle.state::<manager::Manager>().install(app, version, reopen, close_running, |p| { let _ = handle.emit("app-progress", p); })
    }).await.map_err(|_| "Installation worker failed.")?
}

#[tauri::command]
fn cancel_download(handle: tauri::AppHandle) {
    handle.state::<manager::Manager>().cancel();
}

#[tauri::command]
async fn open_app(handle: tauri::AppHandle, app: AppId) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || handle.state::<manager::Manager>().open(app))
        .await
        .map_err(|_| "App launch worker failed.")?
}

#[tauri::command]
async fn use_existing_app(
    handle: tauri::AppHandle,
    app: AppId,
    path: Option<std::path::PathBuf>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(path) = path {
            handle
                .state::<manager::Manager>()
                .select_detected(app, path)?;
            return Ok(
                "Existing app selected and verified. Its settings and installation are unchanged."
                    .into(),
            );
        }
        #[allow(unused_mut)]
        let mut file_picker = handle.dialog().file();
        #[cfg(windows)]
        {
            file_picker = file_picker.add_filter("Creator app", &["exe"]);
        }
        let Some(path) = file_picker.blocking_pick_file() else {
            return Ok("No app selected.".into());
        };
        let path = path.into_path().map_err(|_| "Choose a local executable.")?;
        handle.state::<manager::Manager>().adopt(app, path)?;
        Ok("Existing app verified and added. No second copy was installed.".into())
    })
    .await
    .map_err(|_| "App selection worker failed.")?
}

fn resource_url(resource: &str) -> Option<&'static str> {
    match resource {
        "mcp-releases" => Some("https://github.com/BOBWORKS-XR/CREATOR-WORKS-UNITY-MCP/releases"),
        "setup-releases" => Some("https://github.com/BOBWORKS-XR/CREATOR-PROJECT-SETUP/releases"),
        "hub-releases" => Some("https://github.com/BOBWORKS-XR/CREATOR-HUB/releases/latest"),
        "mcp-source" => Some("https://github.com/BOBWORKS-XR/CREATOR-WORKS-UNITY-MCP"),
        "setup-source" => Some("https://github.com/BOBWORKS-XR/CREATOR-PROJECT-SETUP"),
        "hub-plan" => Some("https://github.com/BOBWORKS-XR/CREATOR-PROJECT-SETUP/blob/master/docs/CREATOR-HUB-PLAN.md"),
        "github" => Some("https://github.com/BOBWORKS-XR/CREATOR-HUB"),
        "sdk-source" => Some("https://greenfield-registry.sdq.st/-/web/detail/com.sidequest.creator-sdk"),
        "unity-cli-docs" => Some("https://docs.unity.com/en-us/unity-cli/unity-pipeline/unity-pipeline-package"),
        "defender-detections" => Some("https://learn.microsoft.com/en-us/defender-endpoint/defender-endpoint-false-positives-negatives"),
        "windows-security" => Some("https://support.microsoft.com/en-us/windows/security/threat-malware-protection/virus-and-threat-protection-in-the-windows-security-app"),
        _ => None,
    }
}

#[tauri::command]
fn open_resource(resource: String) -> Result<(), String> {
    let url = resource_url(&resource).ok_or("Unknown Creator resource.")?;
    #[cfg(target_os = "windows")]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut command = std::process::Command::new("rundll32.exe");
        command.args(["url.dll,FileProtocolHandler", url]);
        command.creation_flags(0x08000000);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg(url);
        command
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(url);
        command
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open the browser: {error}"))
}

fn shell_initialization(shell_key: &str, bootstrap: bool) -> String {
    let recovery = if !bootstrap
        && cfg!(all(
            target_os = "linux",
            feature = "experimental-linux-portable-update"
        )) {
        " Object.defineProperty(window, '__CREATOR_HUB_UPDATE_RECOVERY_PROTOCOL__', {value: 1});"
    } else {
        ""
    };
    let support = if bootstrap
        && cfg!(all(
            target_os = "linux",
            feature = "experimental-linux-portable-update"
        )) {
        " Object.defineProperty(window, '__CREATOR_HUB_NATIVE_SUPPORT_PROTOCOL__', {value: 1});"
    } else {
        ""
    };
    let local = if cfg!(feature = "linux-local-source") {
        " Object.defineProperty(window, '__CREATOR_HUB_LOCAL_SOURCE__', {value: true});"
    } else {
        ""
    };
    format!("if(window === window.top) {{ Object.defineProperty(window, '__CREATOR_SHELL_KEY__', {{value: '{}', configurable: true}}); Object.defineProperty(window, '__CREATOR_HUB_VERSION__', {{value: '{}'}}); Object.defineProperty(window, '__CREATOR_HUB_TERMS_PROTOCOL__', {{value: 1}}); Object.defineProperty(window, '__CREATOR_HUB_PREFERENCES_PROTOCOL__', {{value: 1}}); Object.defineProperty(window, '__CREATOR_HUB_CONVERGENCE_PROTOCOL__', {{value: {}}}); Object.defineProperty(window, '__CREATOR_HUB_FEATURE_PROTOCOL__', {{value: {}}});{}{}{local} }}", shell_key, env!("CARGO_PKG_VERSION"), u8::from(builtin::enabled()), u8::from(cfg!(feature = "integrated-features")), recovery, support)
}

#[cfg(target_os = "linux")]
fn configure_linux_webkit() {
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    // SteamOS ships a newer Wayland client library than the Ubuntu-built AppImage.
    // WebKitGTK's renderer can abort at EGL initialization when it loads the bundled
    // library against SteamOS Mesa. Keep an explicit user preload intact.
    let steamos = std::fs::read_to_string("/etc/os-release")
        .is_ok_and(|release| release.lines().any(|line| line == "ID=steamos"));
    let host_wayland = "/usr/lib/libwayland-client.so.0";
    if steamos
        && std::path::Path::new(host_wayland).is_file()
        && std::env::var_os("LD_PRELOAD").is_none()
    {
        std::env::set_var("LD_PRELOAD", host_wayland);
    }
}

fn main() {
    #[cfg(all(target_os = "linux", feature = "experimental-linux-portable-host"))]
    if let Err(message) = linux_portable_host::admit_startup() {
        eprintln!("{message}");
        std::process::exit(2);
    }
    #[cfg(target_os = "linux")]
    configure_linux_webkit();
    if let Some(wait) = installer_preflight::mode(std::env::args_os().skip(1)) {
        std::process::exit(installer_preflight::run(wait));
    }
    #[cfg(feature = "linux-local-source")]
    if tauri::utils::platform::bundle_type().is_some() || update_target::flatpak() {
        eprintln!("Local source builds cannot run as installed packages.");
        std::process::exit(2);
    }
    let arguments: Vec<_> = std::env::args_os().skip(1).take(4).collect();
    #[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
    let automatic_bootstrap = launch::automatic_native_support(
        (std::env::consts::OS, std::env::consts::ARCH),
        cfg!(feature = "experimental-linux-portable-update"),
        &arguments,
        tauri::utils::platform::bundle_type(),
        std::env::var_os(creator_hub_linux_portable_deployment::HOST_MARKER).is_some(),
        update_target::flatpak(),
        std::env::var_os("APPIMAGE").as_deref(),
    );
    #[cfg(not(all(target_os = "linux", feature = "experimental-linux-portable-update")))]
    let automatic_bootstrap = false;
    let bootstrap = launch::native_support_requested(arguments.clone()) || automatic_bootstrap;
    let initial_view = match launch::parse(arguments) {
        Ok(view) => view,
        Err(()) => std::process::exit(2),
    };
    let mut random = [0u8; 32];
    getrandom::fill(&mut random).expect("Cannot initialize Hub's private shell authority");
    let shell_key: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    let initialize = shell_initialization(&shell_key, bootstrap);
    let commands: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        usage_terms::usage_terms_status,
        usage_terms::accept_usage_terms,
        native_support::native_support_status,
        native_support::install_native_support,
        native_support::review_native_support_recovery,
        features::feature_status,
        features::feature_select,
        features::feature_call,
        preferences::hub_preferences_status,
        preferences::set_hub_preference,
        convergence::convergence_status,
        convergence::refresh_convergence,
        convergence::prepare_convergence,
        convergence::migrate_convergence_connections,
        convergence::retire_convergence_apps,
        convergence::move_to_hub,
        convergence::inspect_convergence_outcome,
        convergence::keep_current_convergence,
        plugins_retirement::open_plugins_website,
        open_resource,
        community_catalogue,
        community_projects,
        choose_community_project,
        install_community_menu,
        queue_community_import,
        community_import_status,
        open_community_link,
        download_community_package,
        community_transfer_status,
        cancel_community_transfer,
        app_inventory,
        download_app,
        install_app,
        disconnect_mcp,
        open_app,
        cancel_download,
        use_existing_app,
        self_update::hub_update_status,
        self_update::download_hub_update,
        self_update::install_hub_update,
        self_update::hub_update_recovery_status,
        self_update::review_retained_hub_update,
        hosted_restore::pending_hosted_restore,
        hosted_restore::restore_hosted_app,
        hosted_restore::complete_hosted_restore,
        projects::project_inventory,
        projects::prepare_project_registry,
        projects::add_project_folder,
        projects::remove_project_folder,
        projects::open_unity_project,
        launch::get_launch_request,
        hosted::start_hosted_app,
        hosted::hosted_app_call,
        hosted::stop_hosted_app,
        hosted::abort_hosted_app
    ];
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(move |app, arguments, _cwd| {
            if let Some(guidance) = native_support::forwarded_guidance(
                cfg!(all(target_os = "linux", feature = "experimental-linux-portable-update")),
                bootstrap,
                &arguments,
                std::env::current_exe().ok().as_deref(),
            ) {
                let _ = launch::focus(app);
                app.dialog().message(guidance).title("Creator Hub is already open")
                    .buttons(MessageDialogButtons::Ok).show(|_| {});
            }
            else if bootstrap || (cfg!(all(target_os = "linux", feature = "experimental-linux-portable-update")) && arguments.len() == 1) { let _ = launch::focus(app); }
            else { launch::activate(app, arguments); }
        }))
        .manage(launch::Launch::new(initial_view))
        .manage(native_support::NativeSupport::new(bootstrap))
        .manage(ShellKey(shell_key))
        .append_invoke_initialization_script(initialize)
        .manage(manager::Manager::default())
        .manage(convergence::Convergence::default())
        .manage(community::Community::default())
        .manage(community_project::ProjectImports::default())
        .manage(self_update::SelfUpdate::default())
        .manage(features::Features::default())
        .setup(move |app| {
            #[cfg(all(target_os = "linux", feature = "experimental-linux-portable-update"))]
            app.manage(portable_update::PortableUpdate::default());
            if !bootstrap {
                #[cfg(feature = "integrated-features")]
                creator_project_setup::service::initialize(app.handle())
                    .map_err(std::io::Error::other)?;
                #[cfg(all(target_os = "linux", feature = "experimental-flatpak-host", feature = "integrated-features"))]
                {
                    let handle = app.handle().clone();
                    match flatpak_bootstrap::serve(move || launch::focus(&handle)) {
                        Ok(service) => { app.manage(service); }
                        Err(error) => eprintln!("Flatpak activation unavailable: {error}"),
                    }
                }
                #[cfg(unix)]
                self_update::initialize(app.handle());
                #[cfg(all(windows, feature = "integrated-features"))]
                builtin::refresh_installed_shared_mcp(app.handle());
                #[cfg(not(unix))]
                let _ = app;
            }
            Ok(())
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(hosted::Hosting::default())
        .manage(hosted_restore::Restore::default())
        .manage(projects::Projects::default())
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !window.state::<manager::Manager>().allow_close() {
                    api.prevent_close();
                    if !features::review_close(window.app_handle()) {
                        let _ = window.emit("close-blocked", "A Hub operation is running. Wait for MCP or Project Setup to finish, or cancel the download before closing Hub.");
                    }
                }
            }
        })
        .invoke_handler(move |invoke| {
            let app = invoke.message.webview_ref().app_handle();
            let key = app.state::<ShellKey>();
            if invoke.message.headers().get("x-creator-shell-key").and_then(|value| value.to_str().ok()) != Some(key.0.as_str()) {
                invoke.resolver.reject("Hub commands are available only to its trusted shell.");
                return true;
            }
            if !native_support::command_allowed(bootstrap, invoke.message.command()) {
                invoke.resolver.reject("Only native support setup and cancellation are available in this window. Close it and open Hub normally for projects, MCP and updates.");
                return true;
            }
            if let Some(error) = plugins_retirement::command_error(invoke.message.command()) {
                invoke.resolver.reject(error);
                return true;
            }
            commands(invoke)
        })
        .build(tauri::generate_context!())
        .expect("Creator Hub could not start")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if !app.state::<manager::Manager>().allow_close() {
                    api.prevent_exit();
                    features::review_close(app);
                }
                else { app.state::<hosted::Hosting>().close_idle(); }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_version_comes_from_the_executable() {
        let script = shell_initialization("test-key", false);
        assert!(script.starts_with("if(window === window.top)"));
        assert!(script.contains(&format!(
            "'__CREATOR_HUB_VERSION__', {{value: '{}'}}",
            env!("CARGO_PKG_VERSION")
        )));
    }

    #[test]
    fn native_persistence_protocols_keep_top_window_shell_authority() {
        let script = shell_initialization("test-key", false);
        assert!(script.starts_with("if(window === window.top) {"));
        assert!(script.contains("'__CREATOR_SHELL_KEY__', {value: 'test-key', configurable: true}"));
        for property in [
            "__CREATOR_HUB_TERMS_PROTOCOL__",
            "__CREATOR_HUB_PREFERENCES_PROTOCOL__",
        ] {
            assert!(script.contains(&format!("'{property}', {{value: 1}}")));
        }
        assert!(script.ends_with(" }"));
    }

    #[test]
    fn local_source_is_opt_in_and_has_no_release_manifest() {
        let local = cfg!(feature = "linux-local-source");
        let supported = cfg!(all(
            target_os = "linux",
            target_arch = "x86_64",
            feature = "integrated-features"
        ));
        assert_eq!(
            shell_initialization("test-key", false).contains("__CREATOR_HUB_LOCAL_SOURCE__"),
            local
        );
        if local {
            assert!(supported);
            assert!(!builtin::enabled());
            assert!(builtin::reject_legacy_management().is_err());
        }
    }

    #[test]
    fn portable_recovery_capability_is_linux_experimental_only() {
        let script = shell_initialization("test-key", false);
        assert_eq!(
            script.contains("'__CREATOR_HUB_UPDATE_RECOVERY_PROTOCOL__', {value: 1}"),
            cfg!(all(
                target_os = "linux",
                feature = "experimental-linux-portable-update"
            ))
        );
    }

    #[test]
    fn native_support_capability_requires_bootstrap_and_disables_update_recovery() {
        assert!(!shell_initialization("test-key", false)
            .contains("__CREATOR_HUB_NATIVE_SUPPORT_PROTOCOL__"));
        let script = shell_initialization("test-key", true);
        assert_eq!(
            script.contains("'__CREATOR_HUB_NATIVE_SUPPORT_PROTOCOL__', {value: 1}"),
            cfg!(all(
                target_os = "linux",
                feature = "experimental-linux-portable-update"
            ))
        );
        assert!(!script.contains("__CREATOR_HUB_UPDATE_RECOVERY_PROTOCOL__"));
    }

    #[test]
    fn defender_help_resources_are_exact_official_urls() {
        for (id, url) in [
            ("defender-detections", "https://learn.microsoft.com/en-us/defender-endpoint/defender-endpoint-false-positives-negatives"),
            ("windows-security", "https://support.microsoft.com/en-us/windows/security/threat-malware-protection/virus-and-threat-protection-in-the-windows-security-app"),
        ] {
            assert_eq!(resource_url(id), Some(url));
            assert_eq!(resource_url(url), None);
            assert_eq!(resource_url(&format!("{id} --allow")), None);
            assert_eq!(resource_url(&id.to_uppercase()), None);
        }
    }

    #[test]
    fn only_named_public_resources_are_accepted() {
        assert_eq!(resource_url("hub-releases"), Some("https://github.com/BOBWORKS-XR/CREATOR-HUB/releases/latest"));
        for id in [
            "mcp-releases",
            "setup-releases",
            "hub-releases",
            "mcp-source",
            "setup-source",
            "hub-plan",
            "github",
            "sdk-source",
        ] {
            assert!(resource_url(id).unwrap().starts_with("https://"));
        }
        for input in [
            "",
            "install",
            "https://example.com",
            "file:///C:/tool.exe",
            "mcp-releases --install",
            "MCP-RELEASES",
        ] {
            assert!(resource_url(input).is_none());
        }
    }
}
