/**
 * Write Visual Scripting Graph to Unity Project
 *
 * Writes a validated VS graph as a .asset file that Unity can import.
 */

import * as fs from "fs";
import * as path from "path";
import { randomBytes } from "crypto";
import type { BanterMCPConfig } from "../lib/config.js";
import { atomicWriteFileSync, resolvePathWithin } from "../lib/files.js";
import { bridgeProtocolCompatible, dispatchUnityBridgeCommand, hasAbsoluteBridgePaths, inspectBridgeInstance } from "../lib/unity-bridge-transport.js";
import { detectSidequestSDKProfile } from "./get-banter-sdk-info.js";
import { validateVSGraph } from "./validate-vs-graph.js";

export interface WriteVSGraphResult {
  success: boolean;
  assetPath?: string;
  error?: string;
  message?: string;
  errors?: string[];
  warnings?: string[];
}

/**
 * Write a VS graph to the Unity project
 */
export async function writeVSGraph(
  graphJson: string,
  graphName: string,
  folder: string,
  config: BanterMCPConfig
): Promise<WriteVSGraphResult> {
  // Validate config
  if (!hasAbsoluteBridgePaths(config)) {
    return {
      success: false,
      error: "Select a Unity project before writing a graph.",
    };
  }

  if (!fs.existsSync(config.assetsPath)) {
    return {
      success: false,
      error: `Assets folder not found: ${config.assetsPath}`,
    };
  }

  try {
    if (config.hasUnityExtension) {
      const evidence = inspectBridgeInstance(config.mcpStatePath, config.unityProjectPath);
      if (evidence.error || !bridgeProtocolCompatible(evidence.descriptor)) {
        return { success: false, error: evidence.error || "Incompatible Unity bridge. No graph was written." };
      }
    }
    const validation = validateVSGraph(graphJson, {
      sdkProfile: detectSidequestSDKProfile(config),
      graphName,
    });
    if (!validation.valid) {
      return {
        success: false,
        error: "Visual Scripting graph validation failed",
        errors: validation.errors,
        warnings: validation.warnings,
      };
    }

    if (!isValidGraphName(graphName)) {
      return {
        success: false,
        error: "graphName must be 1-128 ASCII letters, numbers, spaces, dots, underscores, or hyphens; it cannot end with a space or dot",
      };
    }

    // Create the target directory, constrained to the Unity Assets folder.
    const targetDir = resolvePathWithin(config.assetsPath, folder, "folder");
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    // Generate the .asset file content
    const assetContent = generateAssetFile(graphName, graphJson);

    // Write the file
    const assetPath = resolvePathWithin(targetDir, `${graphName}.asset`, "graphName");
    atomicWriteFileSync(assetPath, assetContent);

    // Write a .meta file hint for Unity (helps with import)
    const metaPath = `${assetPath}.meta`;
    if (!fs.existsSync(metaPath)) {
      const metaContent = generateMetaFile(generateUnityGuid());
      atomicWriteFileSync(metaPath, metaContent);
    } else {
      const existingMeta = fs.readFileSync(metaPath, "utf-8");
      if (/^MonoImporter:\s*$/m.test(existingMeta)) {
        const existingGuid = existingMeta.match(/^guid:\s*([0-9a-f]{32})\s*$/im)?.[1]?.toLowerCase();
        atomicWriteFileSync(metaPath, generateMetaFile(existingGuid ?? generateUnityGuid()));
      }
    }

    // The asset is already saved. A refresh failure must not invite a second write.
    if (config.hasUnityExtension) {
      try {
        const refresh = await dispatchUnityBridgeCommand({ type: "refresh", path: assetPath }, config);
        if (!refresh.acknowledgement?.success) {
          validation.warnings.push(`Graph saved. Unity has not confirmed the refresh. Check command ${refresh.commandId} before retrying.`);
        }
      } catch {
        validation.warnings.push("Graph saved. Check the asset in Unity before requesting a refresh. Do not write it again.");
      }
    }

    const relativePath = path.relative(config.unityProjectPath, assetPath);

    return {
      success: true,
      assetPath: relativePath,
      message: `Graph written successfully to ${relativePath}`,
      warnings: validation.warnings,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error writing graph",
    };
  }
}

function generateAssetFile(graphName: string, graphJson: string): string {
  // Escape single quotes for YAML
  const escapedJson = graphJson.replace(/'/g, "''");

  return `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!114 &11400000
MonoBehaviour:
  m_ObjectHideFlags: 0
  m_CorrespondingSourceObject: {fileID: 0}
  m_PrefabInstance: {fileID: 0}
  m_PrefabAsset: {fileID: 0}
  m_GameObject: {fileID: 0}
  m_Enabled: 1
  m_EditorHideFlags: 0
  m_Script: {fileID: 11500000, guid: 95e66c6366d904e98bc83428217d4fd7, type: 3}
  m_Name: ${graphName}
  m_EditorClassIdentifier: Unity.VisualScripting.Flow::Unity.VisualScripting.ScriptGraphAsset
  _data:
    _json: '${escapedJson}'
    _objectReferences: []
`;
}

function generateMetaFile(guid: string): string {
  return `fileFormatVersion: 2
guid: ${guid}
NativeFormatImporter:
  externalObjects: {}
  mainObjectFileID: 11400000
  userData:
  assetBundleName:
  assetBundleVariant:
`;
}

function generateUnityGuid(): string {
  return randomBytes(16).toString("hex");
}

function isValidGraphName(graphName: string): boolean {
  if (path.basename(graphName) !== graphName || graphName.length > 128) {
    return false;
  }

  return /^[A-Za-z0-9](?:[A-Za-z0-9._ -]*[A-Za-z0-9_-])?$/.test(graphName) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(graphName);
}
