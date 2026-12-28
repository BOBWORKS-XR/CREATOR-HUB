//! Resolve once before creation; an unavailable registry never silently selects an older SDK.
use crate::{
    editor_policy::{self, EditorPolicy},
    logic, sdk_requirements,
};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Selection {
    pub version: String,
    pub registry_scopes: Vec<String>,
    pub editor_version: String,
    pub editor_changeset: String,
    pub editor_source: &'static str,
    pub urp_version: String,
    pub input_system_version: String,
    pub visual_scripting_version: String,
    pub declared_urp_version: Option<String>,
    pub declared_input_version: String,
    pub compatibility_overrides: Vec<String>,
    pub source: &'static str,
}

fn stable(version: &str) -> Result<semver::Version, String> {
    let parsed = semver::Version::parse(version)
        .map_err(|_| "The SDK selection must be an exact stable version.")?;
    if version.len() > 128 || parsed.to_string() != version || !parsed.pre.is_empty() {
        return Err("The SDK selection must be an exact stable version.".into());
    }
    Ok(parsed)
}

pub(crate) fn registry_lookup(
    version: Option<&str>,
) -> Result<sdk_requirements::Requirements, String> {
    match version {
        Some(version) => sdk_requirements::exact(version),
        None => sdk_requirements::latest(),
    }
}

/// Official registry facts, including every scope confirmed by that registry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct VerifiedSdk {
    pub requirements: sdk_requirements::Requirements,
    pub registry_scopes: Vec<String>,
    /// Direct and nested non-Unity packages confirmed by the official registry.
    pub packages: std::collections::BTreeSet<String>,
    /// The Editor for a first install. None for lookups of an installed SDK.
    pub editor: Option<EditorPolicy>,
}

fn confirm_exact(
    newest: sdk_requirements::Requirements,
    exact: impl FnOnce(&str) -> Result<sdk_requirements::Requirements, String>,
) -> Result<sdk_requirements::Requirements, String> {
    stable(&newest.version)?;
    let metadata = exact(&newest.version)
        .map_err(|error| format!("The selected stable SDK could not be verified. {error}"))?;
    if metadata != newest {
        return Err("The registry's latest and exact SDK details disagree. Try again later.".into());
    }
    Ok(metadata)
}

/// None: strict latest, as used by Create. Some: that exact installed version. Uses the network.
pub(crate) fn verified_sdk(version: Option<&str>) -> Result<VerifiedSdk, String> {
    let requirements = match version {
        Some(version) => sdk_requirements::exact(version)?,
        None => confirm_exact(sdk_requirements::latest()?, sdk_requirements::exact)?,
    };
    let (registry_scopes, packages) = sdk_requirements::creation_packages(&requirements)?;
    let editor = match version {
        Some(_) => None,
        None => Some(editor_policy::resolve()?),
    };
    Ok(VerifiedSdk { requirements, registry_scopes, packages, editor })
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub(crate) enum CreationOutcome {
    Project(logic::CreationResult),
    SdkRefused {
        success: bool,
        #[serde(rename = "failureCode")]
        failure_code: &'static str,
        message: String,
        reason: &'static str,
        #[serde(rename = "currentSdkVersion", skip_serializing_if = "Option::is_none")]
        current_sdk_version: Option<String>,
        #[serde(rename = "currentEditorVersion", skip_serializing_if = "Option::is_none")]
        current_editor_version: Option<String>,
    },
}

#[derive(Debug)]
struct Refusal {
    reason: &'static str,
    message: String,
    sdk: Option<String>,
    editor: Option<String>,
}

impl From<String> for Refusal {
    fn from(message: String) -> Self {
        Self { reason: "unverified", message, sdk: None, editor: None }
    }
}

impl From<&str> for Refusal {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}

pub(crate) fn checked_create(
    request: logic::CreateRequest,
    lookup: impl Fn(Option<&str>) -> Result<sdk_requirements::Requirements, String>,
    create: impl FnOnce(logic::CreateRequest, Selection) -> Result<logic::CreationResult, String>,
) -> Result<CreationOutcome, String> {
    create_with(
        request,
        || lookup(None),
        |version| lookup(Some(version)),
        editor_policy::resolve,
        sdk_requirements::creation_scopes,
        create,
    )
}

fn create_with(
    request: logic::CreateRequest,
    latest: impl FnOnce() -> Result<sdk_requirements::Requirements, String>,
    exact: impl FnOnce(&str) -> Result<sdk_requirements::Requirements, String>,
    editor: impl FnOnce() -> Result<EditorPolicy, String>,
    scopes: impl FnOnce(&sdk_requirements::Requirements) -> Result<Vec<String>, String>,
    create: impl FnOnce(logic::CreateRequest, Selection) -> Result<logic::CreationResult, String>,
) -> Result<CreationOutcome, String> {
    logic::creation_target(&request)?;
    let sdk = match explicit_choice(&request)? {
        Some(tested) => tested,
        None => match verify_registry_selection(&request, latest, exact, editor, scopes) {
            Ok(selected) => selected,
            Err(refusal) => {
                return Ok(CreationOutcome::SdkRefused {
                    success: false,
                    failure_code: "sdkPrecreationRefused",
                    message: format!("{} No project files were created.", refusal.message),
                    reason: refusal.reason,
                    current_sdk_version: refusal.sdk,
                    current_editor_version: refusal.editor,
                });
            }
        },
    };
    // Bootstrap and project writes start in this callback. Its failures are never SDK refusals.
    create(request, sdk).map(CreationOutcome::Project)
}

fn explicit_choice(request: &logic::CreateRequest) -> Result<Option<Selection>, String> {
    if request.use_tested_sdk {
        if request.sdk_version.is_some() {
            return Err("Choose either the latest SDK or the tested fallback, not both.".into());
        }
        if request.editor_version.as_deref().is_some_and(|v| v != logic::EDITOR_VERSION) {
            return Err(format!("The tested fallback uses Unity {}. Review it again.", logic::EDITOR_VERSION));
        }
        return Ok(Some(Selection {
            version: logic::CREATOR_SDK_VERSION.into(),
            editor_version: logic::EDITOR_VERSION.into(),
            editor_changeset: logic::EDITOR_CHANGESET.into(),
            editor_source: "tested-fallback",
            urp_version: logic::URP_VERSION.into(),
            input_system_version: logic::INPUT_SYSTEM_VERSION.into(),
            registry_scopes: sdk_requirements::REGISTRY_SCOPES.iter().map(|s| s.to_string()).collect(),
            visual_scripting_version: "1.9.1".into(),
            declared_urp_version: Some(logic::SDK_DECLARED_URP_VERSION.into()),
            declared_input_version: "1.4.4".into(),
            compatibility_overrides: vec!["Tested fallback tool versions".into()],
            source: "explicit-tested-fallback",
        }));
    }
    let version = request.sdk_version.as_deref()
        .ok_or("Review the latest Creator SDK version or explicitly choose the tested fallback before creating a project.")?;
    stable(version)?;
    Ok(None)
}

fn verify_registry_selection(
    request: &logic::CreateRequest,
    latest: impl FnOnce() -> Result<sdk_requirements::Requirements, String>,
    exact: impl FnOnce(&str) -> Result<sdk_requirements::Requirements, String>,
    resolve_editor: impl FnOnce() -> Result<EditorPolicy, String>,
    scopes: impl FnOnce(&sdk_requirements::Requirements) -> Result<Vec<String>, String>,
) -> Result<Selection, Refusal> {
    let newest = latest()
        .map_err(|error| format!("The selected stable SDK could not be verified. {error}"))?;
    stable(&newest.version)?;
    if let Some(reviewed) = request.sdk_version.as_ref().filter(|v| **v != newest.version) {
        return Err(Refusal {
            reason: "sdkChanged",
            message: format!("The latest stable SDK is now {}, not the reviewed {reviewed}. Review the change first.", newest.version),
            sdk: Some(newest.version),
            editor: None,
        });
    }
    let metadata = confirm_exact(newest, exact)?;
    let editor = resolve_editor()?;
    // An unreviewed request may only use the Editor this Hub was tested with.
    let reviewed = request.editor_version.as_deref().unwrap_or(logic::EDITOR_VERSION);
    if reviewed != editor.version {
        return Err(Refusal {
            reason: "editorChanged",
            message: format!("New projects now use Unity {}, not the reviewed {reviewed}. Review the change first.", editor.version),
            sdk: None,
            editor: Some(editor.version),
        });
    }
    build_selection(metadata, editor, scopes).map_err(Refusal::from)
}

/// Create writes these modules at 1.0.0. Never override a different SDK requirement.
pub(crate) fn check_builtin_versions(sdk: &sdk_requirements::Requirements) -> Result<(), String> {
    for &name in logic::REQUIRED_BUILTIN_MODULES {
        if let Some(version) = sdk.dependencies.get(name).filter(|v| *v != "1.0.0") {
            return Err(format!("The SDK requires {name} {version}; Hub's setup uses 1.0.0."));
        }
    }
    Ok(())
}

/// The one place that turns SDK metadata and an Editor into planned tool versions.
fn build_selection(
    metadata: sdk_requirements::Requirements,
    editor: EditorPolicy,
    scopes: impl FnOnce(&sdk_requirements::Requirements) -> Result<Vec<String>, String>,
) -> Result<Selection, String> {
    check_builtin_versions(&metadata)?;
    if let Some(minimum) = &metadata.unity_version {
        let full = if minimum.split('.').count() == 2 {
            format!("{minimum}.0f0")
        } else {
            minimum.clone()
        };
        let required = crate::repair::unity_version(&full)
            .ok_or("The SDK's Unity requirement could not be verified.")?;
        let selected = crate::repair::unity_version(&editor.version)
            .ok_or("The creation Editor version could not be verified.")?;
        if selected < required {
            return Err(format!(
                "SDK {} requires Unity {minimum} or newer; this creation recipe uses Unity {}.",
                metadata.version, editor.version
            )
            .into());
        }
    }
    let vs = metadata.dependencies.get("com.unity.visualscripting")
        .ok_or("The SDK does not declare an exact Visual Scripting dependency.")?;
    stable(vs)?;
    let urp = metadata
        .dependencies
        .get("com.unity.render-pipelines.universal")
        .ok_or("The SDK does not declare an exact URP dependency.")?;
    let input = metadata.dependencies.get("com.unity.inputsystem").ok_or(
        "The SDK does not declare an exact Input System dependency.",
    )?;
    let (urp_version, input_system_version, mut compatibility_overrides) =
        select_tools(&editor.version, urp, input)?;
    compatibility_overrides.extend(editor.notice);
    let registry_scopes = scopes(&metadata)?;
    Ok(Selection {
        version: metadata.version.clone(),
        registry_scopes,
        editor_version: editor.version,
        editor_changeset: editor.changeset,
        editor_source: editor.source,
        urp_version,
        input_system_version,
        visual_scripting_version: vs.into(),
        declared_urp_version: Some(urp.clone()),
        declared_input_version: input.clone(),
        compatibility_overrides,
        source: "official-registry",
    })
}

#[cfg(test)]
fn resolve_with(
    request: &logic::CreateRequest,
    lookup: impl Fn(Option<&str>) -> Result<sdk_requirements::Requirements, String>,
) -> Result<Selection, String> {
    match explicit_choice(request)? {
        Some(tested) => Ok(tested),
        None => {
            let editor = EditorPolicy { notice: None, ..editor_policy::tested("") };
            verify_registry_selection(
                request,
                || lookup(None),
                |version| lookup(Some(version)),
                || Ok(editor),
                sdk_requirements::creation_scopes,
            )
            .map_err(|refusal| refusal.message)
        }
    }
}

#[cfg(test)]
pub(crate) fn resolve(request: &logic::CreateRequest) -> Result<Selection, String> {
    resolve_with(request, registry_lookup)
}

pub(crate) fn is_creation_urp_trial(editor: &str, declared: &str, selected: &str) -> bool {
    (editor, declared, selected) == ("6000.3.21f1", "17.4.0", "17.3.0")
}

/// Response for the version readout and the New Project recommendation.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LatestSdk {
    #[serde(flatten)]
    requirements: sdk_requirements::Requirements,
    recommended_editor_version: Option<String>,
    /// Its recipe holds the exact planned Editor, SDK, URP and Input versions.
    recommended_environment: Option<logic::EnvironmentReport>,
    recommendation_warning: Option<String>,
    creation_problem: Option<String>,
}

/// Advisory only. Create repeats every check and also verifies dependency scopes.
pub(crate) fn latest_preview() -> Result<LatestSdk, String> {
    let (requirements, editor) = std::thread::scope(|scope| {
        let editor = scope.spawn(editor_policy::resolve);
        let requirements = sdk_requirements::latest();
        let editor = editor
            .join()
            .unwrap_or_else(|_| Err("The Unity recommendation check could not finish.".into()));
        (requirements, editor)
    });
    Ok(preview_with(requirements?, editor, logic::probe_environment_for))
}

fn preview_with(
    requirements: sdk_requirements::Requirements,
    editor: Result<EditorPolicy, String>,
    probe: impl FnOnce(&logic::Recipe) -> logic::EnvironmentReport,
) -> LatestSdk {
    let known = editor.as_ref().ok();
    let recommended_editor_version = known.map(|editor| editor.version.clone());
    let recommendation_warning = known.and_then(|editor| editor.notice.clone());
    let planned = stable(&requirements.version)
        .and_then(|_| editor)
        .and_then(|editor| {
            build_selection(requirements.clone(), editor, |sdk| {
                if sdk.unresolved_dependencies.is_empty() {
                    Ok(Vec::new())
                } else {
                    Err(format!(
                        "The SDK uses dependency versions Hub cannot verify: {}.",
                        sdk.unresolved_dependencies.join(", ")
                    ))
                }
            })
        });
    let (recommended_environment, creation_problem) = match planned {
        Ok(selection) => (Some(probe(&selection.recipe())), None),
        Err(problem) => (None, Some(problem)),
    };
    LatestSdk {
        requirements,
        recommended_editor_version,
        recommended_environment,
        recommendation_warning,
        creation_problem,
    }
}

/// Raise a tool within its tested major when the SDK needs it; never lower one.
fn raise(declared: &str, tested: &str) -> Result<String, String> {
    let (required, known) = (stable(declared)?, stable(tested)?);
    let raised = required.major == known.major && required > known;
    Ok(if raised { declared } else { tested }.to_owned())
}

pub(crate) fn select_tools(
    editor: &str,
    urp: &str,
    input: &str,
) -> Result<(String, String, Vec<String>), String> {
    // URP is tied to the Editor's minor release, so the tested stream keeps its tested URP.
    let urp_version = if editor_policy::same_stream(editor, logic::EDITOR_VERSION) {
        logic::URP_VERSION.to_owned()
    } else {
        raise(urp, logic::URP_VERSION)?
    };
    let input_version = raise(input, logic::INPUT_SYSTEM_VERSION)?;
    let mut overrides = Vec::new();
    for (name, declared, selected) in [
        ("URP", urp, urp_version.as_str()),
        ("Input System", input, input_version.as_str()),
    ] {
        let required = stable(declared)?;
        let installed = stable(selected)?;
        // Trial this exact Editor/URP combination for new projects and first SDK additions.
        // Create must then pass validation in two Unity processes. Repair only writes metadata,
        // so it must disclose the unvalidated trial before approval. Neither one downgrades
        // an existing project or qualifies other SDKs.
        let is_urp_trial = name == "URP"
            && is_creation_urp_trial(editor, declared, selected);
        if (required.major != installed.major || required > installed) && !is_urp_trial {
            return Err(format!("The SDK requires {name} {declared}; this creation recipe uses {selected}."));
        }
        if declared != selected {
            overrides.push(format!(
                "{name}: SDK declares {declared}; creation validates {selected}"
            ));
        }
    }
    Ok((urp_version, input_version, overrides))
}

impl Selection {
    pub fn recipe(&self) -> logic::Recipe {
        let mut recipe = logic::recipe();
        recipe.editor_version = self.editor_version.clone();
        recipe.editor_changeset = self.editor_changeset.clone();
        recipe.urp_version = self.urp_version.clone();
        recipe.input_system_version = self.input_system_version.clone();
        recipe.creator_sdk_version = self.version.clone();
        if let Some(urp) = &self.declared_urp_version {
            recipe.sdk_declared_urp_version = urp.clone();
        }
        recipe
    }

    pub fn validation_script(&self) -> String {
        let script = include_str!("ProjectSetupValidator.cs")
            .replace("@@EDITOR_VERSION@@", &self.editor_version)
            .replace("@@CREATOR_SDK_VERSION@@", &self.version)
            .replace(
                "@@VISUAL_SCRIPTING_VERSION@@",
                &self.visual_scripting_version,
            )
            .replace("@@URP_VERSION@@", &self.urp_version)
            .replace("@@INPUT_SYSTEM_VERSION@@", &self.input_system_version);
        if stable(&self.version).is_ok_and(|version| version >= semver::Version::new(4, 0, 22)) {
            format!("#define CREATOR_SETUP_NEW_PROJECT\n#define CREATOR_SETUP_SDK4022_VS1912_CANDIDATE\n{script}")
        } else {
            script
        }
    }

    pub fn accepts(&self, value: &serde_json::Value) -> bool {
        value["success"] == true
            && value["creatorSdkVersion"] == self.version
            && value["visualScriptingVersion"] == self.visual_scripting_version
            && value["unityVersion"] == self.editor_version
            && value["urpVersion"] == self.urp_version
            && value["inputSystemVersion"] == self.input_system_version
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request() -> logic::CreateRequest {
        serde_json::from_value(json!({"projectName":"New", "parentDirectory":"unused"})).unwrap()
    }

    fn reviewed(version: &str) -> logic::CreateRequest {
        logic::CreateRequest { sdk_version: Some(version.into()), ..request() }
    }

    fn metadata(version: &str) -> sdk_requirements::Requirements {
        sdk_requirements::parse(&serde_json::to_vec(&json!({
            "name":"com.sidequest.creator-sdk", "version":version,
            "unity":"6000.3", "unityRelease":"21f1",
            "dependencies":{"com.unity.visualscripting":"1.9.1", "com.unity.render-pipelines.universal":"17.4.0", "com.unity.inputsystem":"1.4.4"}
        })).unwrap()).unwrap()
    }

    fn editor(version: &str) -> Result<EditorPolicy, String> {
        Ok(EditorPolicy { version: version.into(), ..editor_policy::tested("") })
    }

    #[test]
    #[ignore = "Read-only HTTPS checks against the official SDK, docs and Unity services"]
    fn live_reviewed_selection_has_matching_recipe_and_dependencies() {
        let parent = tempfile::tempdir().unwrap();
        let mut reviewed = request();
        reviewed.parent_directory = parent.path().display().to_string();
        let policy = editor_policy::resolve().unwrap();
        assert_eq!(policy.source, "official-docs");
        assert_eq!(policy.notice, None);
        reviewed.editor_version = Some(policy.version.clone());
        reviewed.sdk_version = Some(sdk_requirements::latest().unwrap().version);
        let result = checked_create(reviewed, registry_lookup, |r, selected| {
            let recipe = selected.recipe();
            assert_eq!(recipe.editor_version, policy.version);
            assert_eq!(recipe.editor_changeset, policy.changeset);
            assert_eq!(Some(recipe.creator_sdk_version), r.sdk_version);
            assert_eq!(recipe.urp_version, selected.urp_version);
            assert_eq!(recipe.input_system_version, selected.input_system_version);
            println!("SDK {} / Unity {} ({}) / URP {} / Input {} / {} scopes",
                selected.version, policy.version, policy.changeset, recipe.urp_version,
                recipe.input_system_version, selected.registry_scopes.len());
            Err("stop before bootstrap".into())
        });
        assert_eq!(result.unwrap_err(), "stop before bootstrap");
        assert_eq!(parent.path().read_dir().unwrap().count(), 0);
    }

    #[test]
    fn changes_after_review_refuse_before_writes() {
        let parent = tempfile::tempdir().unwrap();
        let mut reviewed = request();
        reviewed.parent_directory = parent.path().display().to_string();
        reviewed.sdk_version = Some("4.0.48".into());
        for (latest, unity, reason, field, current) in [
            ("5.0.0", "6000.3.21f1", "sdkChanged", "currentSdkVersion", "5.0.0"),
            ("4.0.48", "6000.3.22f1", "editorChanged", "currentEditorVersion", "6000.3.22f1"),
        ] {
            let outcome = create_with(reviewed.clone(), || Ok(metadata(latest)), |v| Ok(metadata(v)),
                || editor(unity), |_| panic!("refuse first"), |_, _| panic!("no writes")).unwrap();
            let wire = serde_json::to_value(outcome).unwrap();
            assert_eq!(wire["reason"], reason);
            assert_eq!(wire[field], current);
        }
    }

    #[test]
    fn missing_sdk_review_never_reaches_bootstrap() {
        let parent = tempfile::tempdir().unwrap();
        let mut unreviewed = request();
        unreviewed.parent_directory = parent.path().display().to_string();
        unreviewed.editor_version = Some(logic::EDITOR_VERSION.into());
        let result = create_with(
            unreviewed, || Ok(metadata("5.1.0")), |_| Ok(metadata("5.1.0")),
            || editor(logic::EDITOR_VERSION), |_| Ok(vec![]), |_, _| panic!("unreviewed SDK"),
        );
        assert!(result.unwrap_err().contains("Review"));
        assert_eq!(parent.path().read_dir().unwrap().count(), 0);
    }

    #[test]
    fn reviewed_future_editor_keeps_its_own_recipe_and_refuses_a_stale_fallback() {
        let parent = tempfile::tempdir().unwrap();
        let mut reviewed = request();
        reviewed.parent_directory = parent.path().display().to_string();
        reviewed.sdk_version = Some("5.1.0".into());
        reviewed.editor_version = Some("6000.4.3f1".into());
        let mut sdk = metadata("5.1.0");
        sdk.unity_version = Some("6000.4.3f1".into());
        sdk.dependencies.insert("com.unity.inputsystem".into(), "1.25.0".into());
        sdk.dependencies.insert("com.unity.visualscripting".into(), "1.10.0".into());
        let policy = EditorPolicy {
            version: "6000.4.3f1".into(),
            changeset: "abcdef012345".into(),
            source: "official-docs",
            notice: None,
        };
        let selected = verify_registry_selection(
            &reviewed, || Ok(sdk.clone()), |_| Ok(sdk.clone()), || Ok(policy), |_| Ok(vec![]),
        ).unwrap();
        let recipe = selected.recipe();
        assert_eq!(recipe.editor_version, "6000.4.3f1");
        assert_eq!(recipe.editor_changeset, "abcdef012345");
        assert_eq!(recipe.urp_version, "17.4.0");
        assert_eq!(recipe.input_system_version, "1.25.0");
        assert_eq!(selected.visual_scripting_version, "1.10.0");
        let result = create_with(
            reviewed, || Ok(sdk.clone()), |_| Ok(sdk.clone()),
            || Ok(editor_policy::tested("offline")), |_| panic!("no scope lookup"),
            |_, _| panic!("no bootstrap"),
        ).unwrap();
        assert_eq!(serde_json::to_value(result).unwrap()["reason"], "editorChanged");
        assert_eq!(parent.path().read_dir().unwrap().count(), 0);
    }

    #[test]
    fn future_builtin_requirement_cannot_be_replaced_by_the_template_pin() {
        let mut sdk = metadata("5.1.0");
        let module = "com.unity.modules.physics";
        sdk.dependencies.insert(module.into(), "2.0.0".into());
        let preview = preview_with(sdk.clone(), editor(logic::EDITOR_VERSION), |_| panic!("no probe"));
        assert!(preview.creation_problem.unwrap().contains(module));
        let error = build_selection(sdk, editor(logic::EDITOR_VERSION).unwrap(), |_| Ok(vec![]))
            .unwrap_err();
        assert!(error.contains(module) && error.contains("2.0.0"));
    }

    #[test]
    fn latest_preview_is_flat_and_shows_the_planned_recipe() {
        let preview = preview_with(metadata("4.0.48"), editor(logic::EDITOR_VERSION), logic::probe_environment_for);
        let wire = serde_json::to_value(preview).unwrap();
        assert_eq!(wire["version"], "4.0.48");
        assert_eq!(wire["dependencies"]["com.unity.render-pipelines.universal"], "17.4.0");
        assert_eq!(wire["recommendedEditorVersion"], logic::EDITOR_VERSION);
        assert_eq!(wire["recommendedEnvironment"]["recipe"]["creatorSdkVersion"], "4.0.48");
        assert_eq!(wire["recommendedEnvironment"]["recipe"]["urpVersion"], logic::URP_VERSION);
        assert!(wire["creationProblem"].is_null());
    }

    #[test]
    fn version_advice_survives_creation_problems() {
        let mut without_vs = metadata("5.0.0");
        without_vs.dependencies.remove("com.unity.visualscripting");
        for (sdk, unity, problem) in [
            (without_vs, editor(logic::EDITOR_VERSION), "Visual Scripting"),
            (metadata("5.0.0"), Err("conflicting docs".into()), "conflicting docs"),
        ] {
            let preview = preview_with(sdk, unity, |_| panic!("no probe without a plan"));
            let wire = serde_json::to_value(preview).unwrap();
            assert_eq!(wire["version"], "5.0.0");
            assert!(wire["creationProblem"].as_str().unwrap().contains(problem));
            assert!(wire["recommendedEnvironment"].is_null());
        }
    }

    #[test]
    fn tool_versions_only_rise_within_safe_bounds() {
        let tested = logic::EDITOR_VERSION;
        assert_eq!(select_tools(tested, "17.4.0", "1.4.4").unwrap().0, logic::URP_VERSION);
        assert!(select_tools(tested, "17.5.0", "1.4.4").is_err());
        assert!(select_tools(tested, "17.4.0", "2.0.0").is_err());
        // The trial exception stays exact until its real Unity gate passes.
        assert!(select_tools("6000.3.22f1", "17.4.0", "1.4.4").is_err());
        assert_eq!(select_tools("6000.4.1f1", "17.4.0", "1.4.4").unwrap().0, "17.4.0");
    }

    #[test]
    fn latest_is_resolved_once_and_pinned_in_recipe_and_validator() {
        let calls = std::cell::RefCell::new(Vec::new());
        let selected = resolve_with(&reviewed("4.0.25"), |version| {
            calls.borrow_mut().push(version.map(str::to_owned));
            Ok(metadata("4.0.25"))
        })
        .unwrap();
        assert_eq!(calls.into_inner(), [None, Some("4.0.25".into())]);
        assert_eq!(selected.recipe().creator_sdk_version, "4.0.25");
        assert!(selected
            .validation_script()
            .starts_with("#define CREATOR_SETUP_NEW_PROJECT\n"));
        assert!(selected.validation_script().contains("!= \"4.0.25\""));
        assert!(!selected.validation_script().contains("@@"));
    }

    #[test]
    fn registry_failure_never_silently_falls_back() {
        let error = resolve_with(&reviewed("4.0.25"), |_| Err("offline".into())).unwrap_err();
        assert!(error.contains("could not be verified. offline"));
    }

    #[test]
    fn only_metadata_refused_before_creation_carries_the_fallback_code() {
        let parent = tempfile::tempdir().unwrap();
        let mut request = request();
        request.parent_directory = parent.path().display().to_string();
        request.sdk_version = Some("5.0.0".into());
        let target = parent.path().join(&request.project_name);

        let mut incompatible = metadata("5.0.0");
        incompatible.dependencies.insert("com.unity.render-pipelines.universal".into(), "18.0.0".into());
        for (lookup, reason) in [
            (Ok(incompatible), "requires URP 18.0.0"),
            (Err("Incomplete exact-version metadata.".into()), "Incomplete exact-version metadata"),
        ] {
            let newest = lookup.clone();
            let outcome = create_with(request.clone(), || newest, |version| {
                assert_eq!(version, "5.0.0");
                lookup
            }, || editor(logic::EDITOR_VERSION), sdk_requirements::creation_scopes,
                |_, _| panic!("refusal must precede bootstrap and writes")).unwrap();
            let wire = serde_json::to_value(outcome).unwrap();
            assert_eq!(wire["success"], false);
            assert_eq!(wire["failureCode"], "sdkPrecreationRefused");
            let message = wire["message"].as_str().unwrap();
            assert!(message.contains(reason) && message.contains("No project files were created"));
            assert!(!target.exists());
        }

        let mut invalid = request.clone();
        invalid.use_tested_sdk = true;
        assert!(checked_create(invalid, |_| panic!("conflicting choice"),
            |_, _| panic!("invalid request")).unwrap_err().contains("not both"));

        let late_error = create_with(request.clone(), || Ok(metadata("5.0.0")), |_| Ok(metadata("5.0.0")),
            || editor(logic::EDITOR_VERSION), sdk_requirements::creation_scopes, |_, sdk| {
            assert_eq!(sdk.version, "5.0.0");
            std::fs::create_dir(&target).unwrap();
            Err("SDK verification failed during Unity validation.".into())
        }).unwrap_err();
        assert_eq!(late_error, "SDK verification failed during Unity validation.");
        assert!(checked_create(request, |_| panic!("target already exists"),
            |_, _| panic!("must not overwrite partial project")).unwrap_err().contains("already exists"));
    }

    #[test]
    fn fallback_requires_explicit_choice_and_does_not_contact_registry() {
        let mut request = request();
        request.use_tested_sdk = true;
        let selected =
            resolve_with(&request, |_| panic!("fallback must not contact registry")).unwrap();
        assert_eq!(selected.version, logic::CREATOR_SDK_VERSION);
        assert_eq!(selected.source, "explicit-tested-fallback");
        request.sdk_version = Some("4.0.25".into());
        assert!(resolve_with(&request, |_| panic!("conflicting choice")).is_err());
    }

    #[test]
    fn stale_review_does_not_verify_the_pin_as_latest() {
        let mut reviewed = request();
        reviewed.sdk_version = Some("4.0.49".into());
        let result = resolve_with(&reviewed, |version| Ok(metadata(version.unwrap_or("4.0.50"))));
        assert!(result.unwrap_err().contains("now 4.0.50, not the reviewed 4.0.49"));
    }

    #[test]
    fn exact_metadata_is_checked_independently_of_latest() {
        let result = resolve_with(&reviewed("4.0.49"), |version| {
            let mut response = metadata("4.0.49");
            if version == Some("4.0.49") {
                response.dependencies.remove("com.unity.inputsystem");
            }
            Ok(response)
        });
        assert!(result.unwrap_err().contains("latest and exact SDK details disagree"));
    }

    #[test]
    fn selected_version_is_reverified_and_mismatch_or_prerelease_is_refused() {
        let mut selected_request = request();
        selected_request.sdk_version = Some("4.0.25".into());
        assert!(resolve_with(&selected_request, |v| {
            assert_eq!(v, None, "a stale review must stop before exact lookup");
            Ok(metadata("4.0.26"))
        })
        .is_err());
        assert!(resolve_with(&reviewed("4.0.25"), |_| Ok(metadata("4.1.0-preview.1"))).is_err());
        for version in ["latest", "^4.0.25", "4.0.25/other", "4.0.25-preview.1"] {
            selected_request.sdk_version = Some(version.into());
            assert!(resolve_with(&selected_request, |_| panic!(
                "invalid selection contacted registry"
            ))
            .is_err());
        }
    }

    #[test]
    fn newer_sdk_is_not_rejected_by_a_static_sdk_allowlist() {
        assert_eq!(
            resolve_with(&reviewed("99.0.0"), |_| Ok(metadata("99.0.0")))
                .unwrap()
                .version,
            "99.0.0"
        );
        let mut latest = metadata("4.0.26");
        latest.unity_version = Some("6000.4.0f1".into());
        assert!(resolve_with(&reviewed(&latest.version), |_| Ok(latest.clone()))
            .unwrap_err()
            .contains("requires Unity"));
    }

    #[test]
    fn success_requires_the_selected_versions_not_just_a_success_flag() {
        let selected = resolve_with(&reviewed("4.0.25"), |_| Ok(metadata("4.0.25"))).unwrap();
        let mut result = json!({"success":true,"creatorSdkVersion":"4.0.25","visualScriptingVersion":"1.9.1",
            "unityVersion":logic::EDITOR_VERSION,"urpVersion":logic::URP_VERSION,"inputSystemVersion":logic::INPUT_SYSTEM_VERSION});
        assert!(selected.accepts(&result));
        for key in ["creatorSdkVersion", "visualScriptingVersion", "unityVersion", "urpVersion", "inputSystemVersion"] {
            let saved = result[key].clone();
            result[key] = json!("0.0.0");
            assert!(!selected.accepts(&result), "{key}");
            result[key] = saved;
        }
    }

    #[test]
    fn missing_or_non_exact_dependency_does_not_select_an_old_version() {
        for name in [
            "com.unity.visualscripting",
            "com.unity.render-pipelines.universal",
            "com.unity.inputsystem",
        ] {
            let mut latest = metadata("4.0.25");
            latest.dependencies.remove(name);
            assert!(resolve_with(&reviewed(&latest.version), |_| Ok(latest.clone())).is_err());
        }
        let ranged = sdk_requirements::parse(&serde_json::to_vec(&json!({
            "name":"com.sidequest.creator-sdk", "version":"4.0.25",
            "dependencies":{"com.unity.visualscripting":"^1.9.12",
                "com.unity.render-pipelines.universal":"17.4.0", "com.unity.inputsystem":"1.4.4"}
        })).unwrap()).unwrap();
        assert!(resolve_with(&reviewed(&ranged.version), |_| Ok(ranged.clone())).is_err());
    }

    #[test]
    fn newer_dependency_requirements_are_not_silently_downgraded() {
        assert_eq!(select_tools(logic::EDITOR_VERSION, "17.4.0", "1.21.0").unwrap().1, "1.21.0");
        for (urp, input) in [
            ("18.0.0", "1.4.4"),
            ("17.5.0", "1.4.4"),
            ("17.4.0", "2.0.0"),
        ] {
            assert!(select_tools(logic::EDITOR_VERSION, urp, input).is_err());
        }
    }

    #[test]
    fn fresh_material_upgrade_uses_real_urp_work_and_checks_errors_before_saving() {
        let selected = resolve_with(&reviewed("4.0.25"), |_| Ok(metadata("4.0.25"))).unwrap();
        let script = selected.validation_script().replace("\r\n", "\n");
        let upgrade = script.split("private static void UpgradeNewProjectMaterials()").nth(1).unwrap()
            .split("private static void RequireNewProjectMaterialsCurrent()").next().unwrap();
        assert!(upgrade.contains("upgrade.Invoke(null, null);\n            RequireNoCandidateErrors();\n            save.Invoke(null, null);\n            RequireNoCandidateErrors();"));
        assert!(!upgrade.contains("SetValue"));
        assert!(!script.contains("materialVersionForUpgrade ="));
        assert!(script.contains("First error: "));
    }
}
