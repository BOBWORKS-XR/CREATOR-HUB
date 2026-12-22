import * as fs from "node:fs";
import * as path from "node:path";
import { assertOrdinaryPath, readBoundedBytes, readBoundedJson } from "../lib/bounded-json.js";
import type { UnityProjectRouter } from "../lib/project-router.js";
import { CREATOR_VS_NODE_INDEX } from "../resources/creator-vs-nodes.js";
import { discoverEmbeddedSDKs } from "./get-banter-sdk-info.js";
import { getBridgeStatus } from "./get-bridge-status.js";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid package metadata");
  return value as Record<string, unknown>;
}

function dependencies(root: string, file: "manifest.json" | "packages-lock.json") {
  const full = path.join(root, "Packages", file);
  try {
    assertOrdinaryPath(full, root);
  } catch (error) {
    if (file === "packages-lock.json" && (error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const doc = object(readBoundedJson(full, 1024 * 1024));
  return doc.dependencies === undefined ? {} : object(doc.dependencies);
}

// Never return manifest URLs, tokens or local file paths as package versions.
function version(value: unknown) {
  if (typeof value !== "string" || value.length > 100) return undefined;
  return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(value) ? value : undefined;
}

function packageEvidence(root: string) {
  const requested = dependencies(root, "manifest.json");
  const resolved = dependencies(root, "packages-lock.json");
  const embedded = discoverEmbeddedSDKs(root);
  return ["com.sidequest.creator-sdk", "com.sidequest.banter"].flatMap(packageId => {
    const pin = requested[packageId], entry = resolved[packageId], local = embedded.get(packageId);
    if (pin === undefined && entry === undefined && !local) return [];
    if (pin !== undefined && typeof pin !== "string") throw new Error("Invalid SDK entry");
    const lock = entry === undefined ? {} : object(entry);
    const lockSource = typeof lock.source === "string" && /^(registry|git|local|embedded|local-tarball)$/.test(lock.source)
      ? lock.source : undefined;
    const source = local ? "embedded" : typeof pin === "string" && pin.startsWith("file:") ? "local" : lockSource ?? "unresolved";
    return [{ packageId, requestedVersion: version(pin), requestedKind: typeof pin !== "string" ? "none"
      : version(pin) ? "version" : pin.startsWith("file:") ? "local" : "other",
      lockVersion: version(lock.version), lockSource, source, embeddedVersion: version(local?.packageVersion),
      revision: source === "git" && typeof lock.hash === "string" && /^[a-f0-9]{40}$/i.test(lock.hash) ? lock.hash : undefined }];
  });
}

export function inspectUnityProject(router: UnityProjectRouter | undefined, target: unknown): Record<string, unknown> {
  const failure = (error: string) => ({ success: false, error, settingsChanged: false, selectionChanged: false });
  if (!router) return failure("Project inspection requires the project router.");
  let config;
  try {
    config = router.inspectionConfig(target);
  } catch {
    return failure("Choose an enabled local Unity project folder, not a shortcut. Check the project and Hub settings are readable.");
  }
  const root = config.unityProjectPath;
  try {
    const versionFile = path.join(root, "ProjectSettings", "ProjectVersion.txt");
    assertOrdinaryPath(versionFile, root);
    const unityVersion = /^m_EditorVersion: ([0-9]+\.[0-9]+\.[0-9]+[abfp][0-9]+)\s*$/m.exec(readBoundedBytes(versionFile, 8192).toString("utf8"))?.[1];
    if (!unityVersion) return failure("Check this project's ProjectVersion.txt.");
    const packages = packageEvidence(root);
    const editor = path.join(root, "Assets", "Editor");
    if (fs.lstatSync(editor, { throwIfNoEntry: false })?.isSymbolicLink()) return failure("Check the linked Assets/Editor folder.");
    const status = getBridgeStatus(config);
    const bridge = status.bridge;
    if (bridge?.installed) {
      assertOrdinaryPath(bridge.path, root);
      if (!fs.lstatSync(bridge.path).isFile()) return failure("Check the bridge file inside Assets/Editor.");
    }
    const { packageVersion, revision } = CREATOR_VS_NODE_INDEX;
    return { success: true, projectPath: root, projectId: config.projectId, unityVersion, packages,
      catalogue: { source: "creator", packageVersion, revision },
      bridge: bridge ? {
        installed: bridge.installed, ready: Boolean(status.ready && bridge.heartbeatIdentifiesProject),
        state: bridge.stateStatus === "fresh" && !bridge.heartbeatIdentifiesProject ? "unverified" : bridge.stateStatus,
        protocol: bridge.protocol.bridgeVersion, compatible: bridge.protocol.bridgeVersion === undefined ? undefined : bridge.protocol.compatible,
      } : { ready: false, state: "unavailable" },
      settingsChanged: false, selectionChanged: false,
      guidance: "Local metadata only. A lock records the last resolution, not an installed-source check. Catalogue nodes are not proof of installed ports. No command was sent." };
  } catch {
    return failure("Could not verify local project files. Check the package manifest, lock and embedded SDK folders for unreadable or conflicting copies.");
  }
}
