import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { getBridgeStatus } from "../dist/tools/get-bridge-status.js";
import { MCP_VERSION } from "../dist/lib/version.js";
import { handleToolCall } from "../dist/tools/index.js";

function createConfig(projectPath) {
  const assetsPath = path.join(projectPath, "Assets");
  const mcpRoot = path.join(projectPath, ".bantworks-mcp");

  return {
    unityProjectPath: projectPath,
    assetsPath,
    mcpStatePath: path.join(mcpRoot, "state"),
    mcpCommandsPath: path.join(mcpRoot, "commands"),
    webRootPath: path.join(assetsPath, "WebRoot"),
    hasUnityExtension: true,
  };
}

test("get_bridge_status reports a ready bridge with fresh Unity state", async () => {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), "bantworks-mcp-test-"));
  const config = createConfig(projectPath);

  try {
    await mkdir(path.dirname(path.join(config.assetsPath, "Editor", "BanterMCPBridge.cs")), { recursive: true });
    await mkdir(config.mcpStatePath, { recursive: true });
    await mkdir(config.mcpCommandsPath, { recursive: true });
    await writeFile(path.join(config.assetsPath, "Editor", "BanterMCPBridge.cs"), "// test bridge");
    await writeFile(path.join(config.mcpStatePath, "scene-hierarchy.json"), "{}");
    await writeFile(path.join(config.mcpStatePath, "project-instance.json"), JSON.stringify({
      bridgeVersion: "2.2.0",
      protocolVersion: 1,
      minimumProtocolVersion: 1,
      capabilities: ["named_pipe_commands", "file_commands"],
      preferredTransport: "named_pipe",
      pipeName: "bantworks-unity-123-test",
      updatedAt: Date.now(),
    }));

    const result = getBridgeStatus(config);

    assert.equal(result.success, true);
    assert.equal(result.ready, true);
    assert.equal(result.bridge?.stateStatus, "fresh");
    assert.equal(result.bridge?.installed, true);
    assert.equal(result.bridge?.protocol.compatible, true);
    assert.equal(result.bridge?.protocol.bridgeRelease, "2.2.0");
    assert.equal(result.bridge?.transport.preferred, "named_pipe");
    assert.deepEqual(result.nextSteps, []);

    const response = await handleToolCall("get_bridge_status", {}, config);
    const publicResult = JSON.parse(response.content[0].text);
    assert.equal(publicResult.ready, true);
    assert.equal(publicResult.mcpServerVersion, MCP_VERSION);
    assert.notEqual(publicResult.mcpServerVersion, publicResult.bridge.protocol.bridgeRelease);
    assert.equal(publicResult.bridge.stateStatus, "fresh");
  } finally {
    await rm(projectPath, { recursive: true, force: true });
  }
});

test("get_bridge_status explains how to recover from an unconfigured project", () => {
  const result = getBridgeStatus({
    unityProjectPath: "",
    assetsPath: "Assets",
    mcpStatePath: ".bantworks-mcp/state",
    mcpCommandsPath: ".bantworks-mcp/commands",
    webRootPath: "Assets/WebRoot",
    hasUnityExtension: false,
  });

  assert.equal(result.success, false);
  assert.equal(result.mcpServerVersion, MCP_VERSION);
  assert.match(result.error, /UNITY_PROJECT_PATH/);
  assert.match(result.nextSteps?.[0] ?? "", /restart the MCP client/i);
});

test("a relative project cannot report a ready bridge", () => {
  const result = getBridgeStatus(createConfig("relative-project"));
  assert.equal(result.success, false);
  assert.match(result.error, /absolute/i);
});

test("inaccessible bridge paths return a structured non-ready status", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "creator-bridge-access-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = createConfig(root);
  for (const dir of [config.assetsPath, config.mcpStatePath, config.mcpCommandsPath]) await mkdir(dir, { recursive: true });
  let denied;
  for (const name of ["lstatSync", "statSync"]) {
    const original = fs[name];
    t.mock.method(fs, name, (file, ...args) => {
      if (file === denied) throw Object.assign(new Error("EACCES fixture"), { code: "EACCES" });
      return original(file, ...args);
    });
  }
  syncBuiltinESMExports();
  try {
    for (denied of [config.assetsPath, config.mcpCommandsPath, config.mcpStatePath, path.join(config.mcpStatePath, "editor-state.json")]) {
      const status = getBridgeStatus(config);
      assert.equal(status.success, false);
      assert.equal(status.ready, false);
      assert.match(status.error, /EACCES|access/i);
      assert.equal(status.mcpServerVersion, MCP_VERSION);
      assert.ok(status.nextSteps?.length);
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("copied snapshots cannot stand in for an Editor heartbeat or a file command channel", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "creator-heartbeat-"));
  const config = createConfig(root);
  try {
    await mkdir(path.join(config.assetsPath, "Editor"), { recursive: true });
    await writeFile(path.join(config.assetsPath, "Editor", "BanterMCPBridge.cs"), "// fixture");
    await mkdir(config.mcpStatePath, { recursive: true });
    await mkdir(config.mcpCommandsPath);
    const state = (name, data) => writeFile(path.join(config.mcpStatePath, name), JSON.stringify(data));
    await state("scene-hierarchy.json", {});
    assert.equal(getBridgeStatus(config).ready, false, "a newly copied inventory is not a heartbeat");
    for (const timestamp of [Date.now() - 60_000, Date.now() + 60_000]) {
      await state("project-instance.json", { updatedAt: timestamp });
      assert.equal(getBridgeStatus(config).ready, false, "a copied or future-dated heartbeat is not live");
    }
    await rm(path.join(config.mcpStatePath, "project-instance.json"));
    await state("editor-state.json", { timestamp: Date.now() });
    assert.equal(getBridgeStatus(config).ready, true, "legacy editor heartbeat and file commands still work");
    await rm(config.mcpCommandsPath, { recursive: true });
    const missing = getBridgeStatus(config);
    assert.equal(missing.ready, false);
    assert.match(missing.nextSteps.join(" "), /command/i);
    assert.equal(missing.mcpServerVersion, MCP_VERSION);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("get_bridge_status rejects an incompatible live bridge protocol", async () => {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), "bantworks-mcp-test-"));
  const config = createConfig(projectPath);

  try {
    await mkdir(path.join(config.assetsPath, "Editor"), { recursive: true });
    await mkdir(config.mcpStatePath, { recursive: true });
    await mkdir(config.mcpCommandsPath, { recursive: true });
    await writeFile(path.join(config.assetsPath, "Editor", "BanterMCPBridge.cs"), "// test bridge");
    for (const versions of [
      { protocolVersion: 99, minimumProtocolVersion: 99 },
      { protocolVersion: 99, minimumProtocolVersion: 1 },
      { protocolVersion: 1, minimumProtocolVersion: 99 },
      { minimumProtocolVersion: 99 },
    ]) {
      await writeFile(path.join(config.mcpStatePath, "project-instance.json"), JSON.stringify({
        bridgeVersion: "future", ...versions, capabilities: ["named_pipe_commands"],
        pipeName: "bantworks-unity-123-future", updatedAt: Date.now(),
      }));
      const result = getBridgeStatus(config);
      assert.equal(result.ready, false);
      assert.equal(result.bridge?.protocol.compatible, false);
      assert.match(result.nextSteps?.[0] ?? "", /update the Unity bridge/i);
    }
  } finally {
    await rm(projectPath, { recursive: true, force: true });
  }
});
