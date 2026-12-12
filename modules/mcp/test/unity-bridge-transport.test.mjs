import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  BRIDGE_PROTOCOL_VERSION,
  dispatchUnityBridgeCommand,
} from "../dist/lib/unity-bridge-transport.js";
import { getUnityCommandStatus } from "../dist/tools/get-unity-command-status.js";
import { getBridgeStatus } from "../dist/tools/get-bridge-status.js";
import { fixture } from "./helpers/async-command-source.cjs";

function createConfig(projectPath) {
  const root = path.join(projectPath, ".bantworks-mcp");
  return {
    projectId: "unity-fixture",
    unityProjectPath: projectPath,
    assetsPath: path.join(projectPath, "Assets"),
    mcpStatePath: path.join(root, "state"),
    mcpCommandsPath: path.join(root, "commands"),
    webRootPath: path.join(projectPath, "Assets", "WebRoot"),
    hasUnityExtension: true,
  };
}

async function createFixture() {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), "bantworks-transport-"));
  const config = createConfig(projectPath);
  await mkdir(config.assetsPath);
  await mkdir(config.mcpStatePath, { recursive: true });
  await mkdir(config.mcpCommandsPath, { recursive: true });
  return { projectPath, config };
}

async function writePipeDescriptor(config, pipeName) {
  await writeFile(path.join(config.mcpStatePath, "project-instance.json"), JSON.stringify({
    bridgeVersion: "2.2.0",
    protocolVersion: BRIDGE_PROTOCOL_VERSION,
    minimumProtocolVersion: BRIDGE_PROTOCOL_VERSION,
    capabilities: ["named_pipe_commands", "file_commands"],
    preferredTransport: "named_pipe",
    pipeName,
    editorInstanceId: "editor-fixture",
    projectPath: config.unityProjectPath,
    projectName: path.basename(config.unityProjectPath),
    updatedAt: Date.now(),
  }));
}

function pipePath(pipeName) {
  return `\\\\.\\pipe\\${pipeName}`;
}

function listen(server, endpoint) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(endpoint, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

async function assertNotSent(dispatch, reason) {
  await assert.rejects(dispatch, error => {
    assert.match(error.message, reason);
    assert.equal(error.deliveryPhase, "not_sent");
    assert.equal(error.completion, "not_started");
    assert.equal(error.transport, undefined);
    return true;
  });
}

test("unselected, relative and misdirected routes cannot open a pipe or publish a command", async () => {
  const f = fixture({ platform: "win32" });
  f.descriptor();
  for (const config of [
    { ...createConfig(""), projectId: "" },
    createConfig("relative-project"),
    { ...f.config, mcpCommandsPath: "commands" },
    { ...f.config, mcpStatePath: path.join(f.config.unityProjectPath, "other") },
  ]) {
    await assertNotSent(f.dispatchUnityBridgeCommand({ type: "create_gameobject" }, config), /absolute Unity project/i);
  }
  assert.deepEqual(f.writes, []);
  assert.equal(f.sockets.length, 0);
});

test("dispatch cannot create a missing project or use a non-directory Assets path", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "creator-invalid-target-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = createConfig(path.join(root, "Gone"));
  const attempt = () => assertNotSent(dispatchUnityBridgeCommand({ type: "refresh" }, config, 0), /Assets/);
  await attempt();
  assert.deepEqual(await readdir(root), []);
  await mkdir(config.unityProjectPath);
  await attempt();
  await writeFile(config.assetsPath, "not a directory");
  await attempt();
  assert.deepEqual(await readdir(config.unityProjectPath), ["Assets"]);
});

test("legacy file commands reject a junction or non-directory queue and keep a missing queue usable", async t => {
  const { projectPath, config } = await createFixture();
  t.after(() => rm(projectPath, { recursive: true, force: true }));
  const other = path.join(projectPath, "other-queue");
  await mkdir(other);
  await mkdir(path.join(config.assetsPath, "Editor"));
  await writeFile(path.join(config.assetsPath, "Editor", "BanterMCPBridge.cs"), "// fixture");
  await writeFile(path.join(config.mcpStatePath, "editor-state.json"), JSON.stringify({ timestamp: Date.now() }));
  await rm(config.mcpCommandsPath, { recursive: true });
  await symlink(other, config.mcpCommandsPath, "junction");
  const attempt = () => assertNotSent(dispatchUnityBridgeCommand({ type: "refresh" }, config, 0), /commands|linked/i);
  assert.equal(getBridgeStatus(config).ready, false);
  await attempt();
  assert.deepEqual(await readdir(other), []);
  await rm(config.mcpCommandsPath);
  await writeFile(config.mcpCommandsPath, "not a directory");
  await attempt();
  await rm(config.mcpCommandsPath);
  assert.equal((await dispatchUnityBridgeCommand({ type: "refresh" }, config, 0)).queued, true);
  assert.equal((await readdir(config.mcpCommandsPath)).length, 1);
});

test("rejected descriptors cannot authorize a different Editor's receipt", async t => {
  const { projectPath, config } = await createFixture();
  t.after(() => rm(projectPath, { recursive: true, force: true }));
  const id = crypto.randomUUID();
  const file = path.join(config.mcpStatePath, "command-results", id + ".json");
  const bytes = JSON.stringify({ commandId: id, success: true, editorInstanceId: "other-editor" });
  await mkdir(path.dirname(file));
  await writeFile(file, bytes);
  const descriptor = path.join(config.mcpStatePath, "project-instance.json");
  const unknown = async () => {
    const result = getUnityCommandStatus(id, config.projectId, config);
    assert.equal(result.status, "unknown");
    assert.equal(result.success, false);
    assert.equal(await readFile(file, "utf8"), bytes);
  };
  for (const data of ["{", "null", "[]", JSON.stringify({ editorInstanceId: "original", pad: "x".repeat(65536) }),
    JSON.stringify({ editorInstanceId: "other-editor", projectPath: path.join(projectPath, "elsewhere") })]) {
    await writeFile(descriptor, data);
    await unknown();
  }
  await rm(descriptor);
  const linked = path.join(projectPath, "linked-descriptor");
  await mkdir(linked);
  await symlink(linked, descriptor, "junction");
  await unknown();
  await rm(descriptor);
  assert.equal(getUnityCommandStatus(id, config.projectId, config).status, "completed");
});

test("linked command receipts and correlated results stay unconsumed", async t => {
  const { projectPath, config } = await createFixture();
  t.after(() => rm(projectPath, { recursive: true, force: true }));
  const id = crypto.randomUUID();
  const other = path.join(projectPath, "other-results");
  await mkdir(other);
  const file = path.join(other, id + ".json");
  const receipt = JSON.stringify({ commandId: id, success: true });
  const commands = path.join(config.mcpStatePath, "command-results");
  const completion = path.join(commands, id + ".json");
  await writeFile(file, receipt);
  await symlink(other, commands, "junction");
  const poll = () => getUnityCommandStatus(id, config.projectId, config);
  assert.equal(poll().status, "unknown");
  assert.equal(await readFile(file, "utf8"), receipt);
  await rm(commands);
  await mkdir(commands);
  await writeFile(completion, receipt);
  for (const [folder, data] of [
    ["scene-results", { openScenes: [], buildScenes: [] }],
    ["editor-menu-results", { menuPath: "Synthetic/Run", executionSucceeded: true, executionReturnedTrue: true }],
  ]) {
    const link = path.join(config.mcpStatePath, folder);
    await symlink(other, link, "junction");
    await writeFile(file, JSON.stringify({ commandId: id, success: true, ...data }));
    assert.equal(poll().status, "unknown");
    assert.equal(await readFile(completion, "utf8"), receipt);
    await rm(link);
  }
});

test("known protocol incompatibility stops both transports, even without a current version or fresh heartbeat", async () => {
  for (const fields of [
    { protocolVersion: 2 },
    { protocolVersion: 2, minimumProtocolVersion: 1 },
    { protocolVersion: 1, minimumProtocolVersion: 2 },
    { protocolVersion: undefined, minimumProtocolVersion: 2 },
    { protocolVersion: 2, updatedAt: 1 },
  ]) {
    const f = fixture({ platform: "win32" });
    f.descriptor(fields);
    await assertNotSent(f.dispatchUnityBridgeCommand({ type: "create_gameobject" }, f.config), /protocol.*compatible/i);
    assert.deepEqual(f.writes, []);
    assert.equal(f.sockets.length, 0);
  }
});

test("a compatible minimum alone permits file commands but cannot negotiate a pipe", async () => {
  const f = fixture({ platform: "win32" });
  f.descriptor({ protocolVersion: undefined, minimumProtocolVersion: 1 });
  const result = await f.dispatchUnityBridgeCommand({ type: "refresh" }, f.config, 100);
  assert.equal(result.transport, "file");
  assert.equal(result.queued, true);
  assert.equal(f.sockets.length, 0);
  assert.equal(f.writes.length, 1);
});

test("command transport falls back to an atomic file for a legacy bridge", async () => {
  const { projectPath, config } = await createFixture();
  try {
    const result = await dispatchUnityBridgeCommand({ type: "refresh" }, config, 100);

    assert.equal(result.transport, "file");
    assert.equal(result.queued, true);
    const commandPath = path.join(config.mcpCommandsPath, `${result.commandId}.json`);
    const command = JSON.parse(await readFile(commandPath, "utf-8"));
    assert.equal(command.id, result.commandId);
    assert.equal(command.protocolVersion, BRIDGE_PROTOCOL_VERSION);
    assert.equal(command.type, "refresh");
    assert.equal(command.expectedProjectId, config.projectId);
    assert.equal(command.expectedProjectPath, config.unityProjectPath);
  } finally {
    await rm(projectPath, { recursive: true, force: true });
  }
});

test("command transport uses the advertised named pipe", {
  skip: process.platform !== "win32",
}, async () => {
  const { projectPath, config } = await createFixture();
  const pipeName = `bantworks-unity-test-${process.pid}-${crypto.randomUUID()}`;
  const received = [];
  const server = net.createServer((socket) => {
    let request = "";
    socket.on("data", (chunk) => {
      request += chunk.toString("utf-8");
      const newline = request.indexOf("\n");
      if (newline < 0) return;
      const command = JSON.parse(request.slice(0, newline));
      received.push(command);
      socket.end(`${JSON.stringify({
        commandId: command.id,
        success: true,
        message: "processed",
        timestamp: Date.now(),
        projectPath: config.unityProjectPath,
        editorInstanceId: "editor-fixture",
      })}\n`);
    });
  });

  try {
    await writePipeDescriptor(config, pipeName);
    await listen(server, pipePath(pipeName));
    const result = await dispatchUnityBridgeCommand(
      { type: "create_gameobject", name: "PipeObject" },
      config,
      1000
    );

    assert.equal(result.transport, "named_pipe");
    assert.equal(result.queued, false);
    assert.equal(result.acknowledgement?.success, true);
    assert.equal(received.length, 1);
    assert.equal(received[0].protocolVersion, BRIDGE_PROTOCOL_VERSION);
    assert.equal(received[0].expectedProjectId, config.projectId);
    assert.equal(received[0].expectedProjectPath, config.unityProjectPath);
    assert.equal(received[0].expectedEditorInstanceId, "editor-fixture");
    assert.equal(fs.existsSync(path.join(config.mcpCommandsPath, `${result.commandId}.json`)), false);
  } finally {
    await close(server);
    await rm(projectPath, { recursive: true, force: true });
  }
});

test("an unavailable pipe falls back before sending the command", {
  skip: process.platform !== "win32",
}, async () => {
  const { projectPath, config } = await createFixture();
  const pipeName = `bantworks-unity-test-${process.pid}-${crypto.randomUUID()}`;

  try {
    await writePipeDescriptor(config, pipeName);
    const result = await dispatchUnityBridgeCommand({ type: "refresh" }, config, 100);

    assert.equal(result.transport, "file");
    assert.equal(result.queued, true);
    assert.match(result.fallbackReason ?? "", /unavailable/i);
    assert.equal(fs.existsSync(path.join(config.mcpCommandsPath, `${result.commandId}.json`)), true);
  } finally {
    await rm(projectPath, { recursive: true, force: true });
  }
});

test("a sent pipe command is not duplicated through the file fallback", {
  skip: process.platform !== "win32",
}, async () => {
  const { projectPath, config } = await createFixture();
  const pipeName = `bantworks-unity-test-${process.pid}-${crypto.randomUUID()}`;
  const server = net.createServer((socket) => {
    socket.once("data", () => socket.end());
  });

  try {
    await writePipeDescriptor(config, pipeName);
    await listen(server, pipePath(pipeName));
    const result = await dispatchUnityBridgeCommand(
      { type: "delete_gameobject", objectPath: "Example" },
      config,
      500
    );

    assert.equal(result.transport, "named_pipe");
    assert.equal(result.queued, true);
    assert.equal(fs.existsSync(path.join(config.mcpCommandsPath, `${result.commandId}.json`)), false);
  } finally {
    await close(server);
    await rm(projectPath, { recursive: true, force: true });
  }
});

test("rejected instance evidence stops dispatch before either transport", async () => {
  const { projectPath, config } = await createFixture();
  try {
    await writePipeDescriptor(config, "bantworks-unity-wrong-project");
    const descriptorPath = path.join(config.mcpStatePath, "project-instance.json");
    const descriptor = JSON.parse(await readFile(descriptorPath, "utf8"));
    descriptor.projectPath = path.join(projectPath, "OtherProject");
    for (const [text, reason] of [
      [JSON.stringify(descriptor), /bridge project mismatch/i],
      [JSON.stringify({ ...descriptor, projectPath: null }), /invalid/i],
      [JSON.stringify({ ...descriptor, projectPath: "x".repeat(4097) }), /invalid/i],
      [JSON.stringify({ ...descriptor, projectPath, updatedAt: "now" }), /invalid/i],
      ["{", /invalid/i],
    ]) {
      await writeFile(descriptorPath, text);
      await assert.rejects(dispatchUnityBridgeCommand({ type: "refresh" }, config, 100), error => {
        assert.match(error.message, reason);
        assert.equal(error.deliveryPhase, "not_sent");
        assert.equal(error.transport, undefined);
        assert.equal(error.editorInstanceId, undefined);
        return true;
      });
      assert.deepEqual(await readdir(config.mcpCommandsPath), []);
    }
  } finally {
    await rm(projectPath, { recursive: true, force: true });
  }
});

test("file transport rejects an acknowledgement from another project", async () => {
  const { projectPath, config } = await createFixture();
  const commandResultsPath = path.join(config.mcpStatePath, "command-results");
  await mkdir(commandResultsPath, { recursive: true });

  const bridge = (async () => {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const commands = (await readdir(config.mcpCommandsPath)).filter((name) => name.endsWith(".json"));
      if (commands.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        continue;
      }
      const command = JSON.parse(await readFile(path.join(config.mcpCommandsPath, commands[0]), "utf8"));
      await writeFile(path.join(commandResultsPath, `${command.id}.json`), JSON.stringify({
        commandId: command.id,
        success: true,
        projectPath: path.join(projectPath, "OtherProject"),
      }));
      return;
    }
    throw new Error("Timed out waiting for file command");
  })();

  try {
    await assert.rejects(
      dispatchUnityBridgeCommand({ type: "refresh" }, config, 1000),
      /acknowledgement project mismatch/i
    );
    await bridge;
  } finally {
    await rm(projectPath, { recursive: true, force: true });
  }
});

test("command status stays scoped to its project and active Editor instance", async () => {
  const { projectPath, config } = await createFixture();
  const commandId = crypto.randomUUID();
  const resultFolder = path.join(config.mcpStatePath, "command-results");
  await mkdir(resultFolder, { recursive: true });

  try {
    await writePipeDescriptor(config, "bantworks-unity-status-test");
    await writeFile(path.join(config.mcpCommandsPath, `${commandId}.json`), "{}");
    const pending = getUnityCommandStatus(commandId, config.projectId, config);
    assert.equal(pending.status, "pending");
    assert.equal(pending.accepted, true);

    const wrongProject = getUnityCommandStatus(commandId, "unity-other", config);
    assert.equal(wrongProject.status, "unknown");
    assert.match(wrongProject.error ?? "", /Project mismatch/);

    await writeFile(path.join(resultFolder, `${commandId}.json`), JSON.stringify({
      commandId,
      success: true,
      projectPath: config.unityProjectPath,
      editorInstanceId: "different-editor",
    }));
    const wrongEditor = getUnityCommandStatus(commandId, config.projectId, config);
    assert.equal(wrongEditor.status, "unknown");
    assert.match(wrongEditor.error ?? "", /different-editor/);

    await writeFile(path.join(config.mcpStatePath, "project-instance.json"), JSON.stringify({
      projectPath, editorInstanceId: "editor-fixture", updatedAt: "malformed",
    }));
    assert.match(getUnityCommandStatus(commandId, config.projectId, config).error ?? "", /Editor mismatch/);
  } finally {
    await rm(projectPath, { recursive: true, force: true });
  }
});
