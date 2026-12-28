//! Which Editor new projects use. Official docs name it; Unity's release API confirms it.
//! Page content only ever supplies a strictly parsed version, never a URL or changeset.
use crate::logic;
use serde::Serialize;
use std::collections::BTreeSet;
use std::io::Read;
use std::time::Duration;

const DOCS: &str = "https://altvr.app/docs/getting-started/installation";
const RELEASES: &str = "https://services.api.unity.com/unity/editor/release/v1/releases?version=";
const MAX_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EditorPolicy {
    pub version: String,
    pub changeset: String,
    /// "official-docs" or "tested-fallback".
    pub source: &'static str,
    pub notice: Option<String>,
}

pub(crate) fn tested(reason: &str) -> EditorPolicy {
    EditorPolicy {
        version: logic::EDITOR_VERSION.into(),
        changeset: logic::EDITOR_CHANGESET.into(),
        source: "tested-fallback",
        notice: Some(format!(
            "Using Hub's tested Unity {}, not a live documentation result. {reason}",
            logic::EDITOR_VERSION
        )),
    }
}

/// Final releases only: major.minor.patch f N, canonical digits.
fn parse_final(value: &str) -> Option<(u32, u32, u32, u32)> {
    let number = |part: &str| {
        let parsed: u32 = part.parse().ok()?;
        (parsed.to_string() == part).then_some(parsed)
    };
    let mut parts = value.split('.');
    let (major, minor, last) = (parts.next()?, parts.next()?, parts.next()?);
    let (patch, build) = last.split_once('f')?;
    let result = (number(major)?, number(minor)?, number(patch)?, number(build)?);
    (parts.next().is_none() && result.3 > 0).then_some(result)
}

pub(crate) fn same_stream(left: &str, right: &str) -> bool {
    match (parse_final(left), parse_final(right)) {
        (Some(a), Some(b)) => (a.0, a.1) == (b.0, b.1),
        _ => false,
    }
}

/// Attributes of one tag, in any order, and the text after it.
fn attributes(mut rest: &str) -> Option<(Vec<(String, &str)>, &str)> {
    let mut found = Vec::new();
    loop {
        rest = rest.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == '/');
        if let Some(after) = rest.strip_prefix('>') {
            return Some((found, after));
        }
        let end = rest.find(|c: char| c.is_ascii_whitespace() || "=>/".contains(c))?;
        let name = rest[..end].to_ascii_lowercase();
        rest = rest[end..].trim_start();
        let Some(value) = rest.strip_prefix('=') else {
            if end == 0 {
                return None;
            }
            continue;
        };
        let value = value.trim_start();
        let quote = value.chars().next()?;
        if quote == '"' || quote == '\'' {
            let (inside, after) = value[1..].split_once(quote)?;
            found.push((name, inside));
            rest = after;
        } else {
            let end = value.find(|c: char| c.is_ascii_whitespace() || c == '>')?;
            found.push((name, &value[..end]));
            rest = &value[end..];
        }
    }
}

/// None: no recognised statement. An explicit but unreadable requirement is not absence.
fn documented_version(page: &[u8]) -> Result<Option<String>, String> {
    let Ok(html) = std::str::from_utf8(page) else {
        return Ok(None);
    };
    let mut visible = String::new();
    let mut rest = html;
    while let Some((before, comment)) = rest.split_once("<!--") {
        visible.push_str(before);
        rest = comment.split_once("-->").map_or("", |(_, after)| after);
    }
    visible.push_str(rest);

    let mut versions = BTreeSet::new();
    let mut rest = visible.as_str();
    let unreadable = "The official installation page states a Unity requirement Hub cannot verify.";
    while let Some((_, element)) = rest.split_once('<') {
        rest = element;
        if !element.get(..4).is_some_and(|name| name.eq_ignore_ascii_case("meta")) {
            continue;
        }
        let tag = &element[4..];
        if !tag.starts_with(|c: char| c.is_ascii_whitespace()) {
            continue;
        }
        let Some((attrs, after)) = attributes(tag) else {
            if tag.split('<').next().is_some_and(|text| text.contains("Requires Unity")) {
                return Err(unreadable.into());
            }
            continue;
        };
        rest = after;
        let get = |key: &str| attrs.iter().find(|(name, _)| name == key).map(|(_, v)| *v);
        if get("property") != Some("og:description") && get("name") != Some("description") {
            continue;
        }
        let Some(requirement) = attrs.iter()
            .filter(|(name, _)| name == "content")
            .find_map(|(_, text)| text.trim_start().strip_prefix("Requires Unity")) else {
            continue;
        };
        if !requirement.starts_with(char::is_whitespace)
            || !requirement.contains("Use exactly this version")
            || attrs.iter().filter(|(name, _)| name == "content").count() != 1
        {
            return Err(unreadable.into());
        }
        // Never select a version from a note about an older or unsupported Editor.
        let candidate = requirement.split_ascii_whitespace().next().unwrap_or("").trim_end_matches([',', '.']);
        if parse_final(candidate).is_none() {
            return Err(unreadable.into());
        }
        versions.insert(candidate.to_owned());
    }
    if versions.len() > 1 {
        return Err("The official installation page names conflicting Unity versions.".into());
    }
    Ok(versions.pop_first())
}

/// Missing data is distinct from a contradictory or invalid revision.
fn release_changeset(bytes: &[u8], version: &str) -> Result<Option<String>, String> {
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Ok(None);
    }
    let body: serde_json::Value = serde_json::from_slice(bytes)
        .map_err(|_| "Unity's release information could not be read.")?;
    let revisions: BTreeSet<_> = body["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|release| release["version"] == version)
        .map(|release| match release.get("shortRevision") {
            None => Ok(None),
            Some(value) => value.as_str().map(Some).ok_or("Invalid Unity release revision."),
        })
        .collect::<Result<_, _>>()?;
    match revisions.first() {
        None | Some(None) if revisions.len() <= 1 => Ok(None),
        Some(Some(revision))
            if revisions.len() == 1
                && revision.len() == 12
                && revision.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) =>
        {
            Ok(Some(revision.to_string()))
        }
        _ => Err(format!("Unity did not confirm one release revision for {version}.")),
    }
}

fn resolve_with(
    docs: impl FnOnce() -> Result<Vec<u8>, String>,
    release: impl FnOnce(&str) -> Result<Vec<u8>, String>,
) -> Result<EditorPolicy, String> {
    let page = match docs() {
        Ok(page) => page,
        Err(reason) => return Ok(tested(&reason)),
    };
    let Some(version) = documented_version(&page)? else {
        return Ok(tested("The installation page no longer states a version Hub can read."));
    };
    let documented = parse_final(&version).ok_or("Invalid documented Unity version.")?;
    let known = parse_final(logic::EDITOR_VERSION).ok_or("Invalid tested Unity version.")?;
    if documented < known || documented.0 != known.0 {
        return Err(format!(
            "The official docs name Unity {version}, which this Hub (tested with {}) cannot set up safely.",
            logic::EDITOR_VERSION
        ));
    }
    let is_known = version == logic::EDITOR_VERSION;
    let revision = match release(&version) {
        Ok(bytes) => release_changeset(&bytes, &version)?
            .ok_or_else(|| "Unity returned no release revision.".to_string()),
        Err(reason) => Err(reason),
    };
    let (changeset, notice) = match revision {
        Ok(revision) => (revision, None),
        Err(reason) if is_known => (
            logic::EDITOR_CHANGESET.to_owned(),
            Some(format!("Using Hub's tested revision for Unity {version}. {reason}")),
        ),
        Err(reason) => {
            return Err(format!("The docs name Unity {version}, but it could not be confirmed. {reason}"));
        }
    };
    if is_known && changeset != logic::EDITOR_CHANGESET {
        return Err(format!("Unity's revision for {version} differs from Hub's tested revision."));
    }
    Ok(EditorPolicy { version, changeset, source: "official-docs", notice })
}

fn fetch(url: &str, label: &str) -> Result<Vec<u8>, String> {
    let unavailable = || format!("{label} is unavailable.");
    let response = reqwest::blocking::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .and_then(|client| client.get(url).send())
        .map_err(|_| unavailable())?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(unavailable());
    }
    let mut bytes = Vec::new();
    response.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(|_| unavailable())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(format!("{label} exceeds 2 MiB."));
    }
    Ok(bytes)
}

/// Blocking: call off the UI thread.
pub(crate) fn resolve() -> Result<EditorPolicy, String> {
    resolve_with(
        || fetch(DOCS, "The official installation page"),
        |version| fetch(&format!("{RELEASES}{version}"), "Unity's release service"),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(version: &str) -> String {
        format!("<meta content=\"Requires Unity {version}, the version the app itself is built with. Use exactly this version: worlds may not loa\" data-x property='og:description'/>")
    }
    fn release(version: &str, revision: &str) -> Vec<u8> {
        serde_json::to_vec(&serde_json::json!({"results":[
            {"version":"6000.3.99f1","shortRevision":"000000000000"},
            {"version":version,"shortRevision":revision}
        ]})).unwrap()
    }
    fn run(html: String, api: Result<Vec<u8>, String>) -> Result<EditorPolicy, String> {
        resolve_with(|| Ok(html.into_bytes()), |_| api)
    }

    #[test]
    fn documented_editor_is_confirmed_by_unity() {
        let current = run(page("6000.3.21f1"), Ok(release("6000.3.21f1", "c02631ffc030"))).unwrap();
        assert_eq!((current.source, current.notice), ("official-docs", None));
        let next = run(page("6000.3.22f1"), Ok(release("6000.3.22f1", "abcdef012345"))).unwrap();
        assert_eq!((next.version.as_str(), next.changeset.as_str()), ("6000.3.22f1", "abcdef012345"));
    }

    #[test]
    fn unavailable_or_unrecognised_docs_use_a_labelled_fallback() {
        let offline = resolve_with(|| Err("offline".into()), |_| panic!("no version")).unwrap();
        assert_eq!(offline.source, "tested-fallback");
        assert!(offline.notice.unwrap().contains("offline"));
        for html in [format!("<!-- {} -->", page("6000.3.22f1")), "<p>Unity 6000.3.22f1</p>".into()] {
            assert_eq!(run(html, Err("unused".into())).unwrap().source, "tested-fallback");
        }
    }

    #[test]
    fn explicit_but_unreadable_requirements_never_select_a_fallback_or_another_tag() {
        for invalid in [
            page("a supported Editor, not 6000.4.1f1"),
            page("6000.3.22b1"),
            page("6000.4.x"),
            "<meta name='description' content='Requires Unity 6000.4.3f1 or newer'>".into(),
            "<META name='description' content='Other' content='Requires Unity 6000.x'>".into(),
            "<meta property='og:description' content='Requires Unity 6000.x".into(),
        ] {
            for html in [invalid.clone(), page(logic::EDITOR_VERSION) + &invalid] {
                assert!(documented_version(html.as_bytes()).is_err(), "{html}");
            }
        }
    }

    #[test]
    fn missing_release_data_can_only_use_the_tested_revision_for_the_exact_editor() {
        for body in ["", "{}", r#"{"results":[]}"#, r#"{"results":[{"version":"6000.3.21f1"}]}"#] {
            let known = run(page(logic::EDITOR_VERSION), Ok(body.as_bytes().to_vec())).unwrap();
            assert_eq!(known.changeset, logic::EDITOR_CHANGESET);
            assert!(known.notice.unwrap().contains("tested revision"));
            assert!(run(page("6000.4.3f1"), Ok(body.as_bytes().to_vec())).is_err());
        }
        let conflict = br#"{"results":[
            {"version":"6000.3.21f1","shortRevision":"c02631ffc030"},
            {"version":"6000.3.21f1","shortRevision":"abcdef012345"}
        ]}"#;
        assert!(run(page(logic::EDITOR_VERSION), Ok(conflict.to_vec())).is_err());
        let invalid = br#"{"results":[{"version":"6000.3.21f1","shortRevision":12345}]}"#;
        assert!(run(page(logic::EDITOR_VERSION), Ok(invalid.to_vec())).is_err());
        let next = run(page("6000.4.3f1"), Ok(release("6000.4.3f1", "abcdef012345"))).unwrap();
        assert_eq!((next.version.as_str(), next.changeset.as_str()), ("6000.4.3f1", "abcdef012345"));
    }

    #[test]
    fn conflicts_downgrades_and_unconfirmed_versions_are_refused() {
        assert!(run(page("6000.3.21f1") + &page("6000.3.22f1"), Err("unused".into())).is_err());
        assert!(run(page("6000.3.20f1"), Err("unused".into())).is_err());
        assert!(run(page("6000.3.22f1"), Err("offline".into())).is_err());
        assert!(run(page("6000.3.22f1"), Ok(release("6000.3.22f1", "../evil"))).is_err());
        assert!(run(page("6000.3.21f1"), Ok(release("6000.3.21f1", "abcdef012345"))).is_err());
    }
}
