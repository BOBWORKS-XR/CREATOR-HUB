import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { CREATOR_DOCS_SNAPSHOT } from "../dist/resources/creator-docs-snapshot.js";

const sourceBundle = path.resolve(process.env.MCP_BUNDLE_PATH || path.join("release", "creator-works-mcp.mjs"));
const packageVersion = JSON.parse(readFileSync("package.json", "utf8")).version;
assert.ok(statSync(sourceBundle).size > 100_000, "Release bundle is unexpectedly small");

const source = readFileSync(sourceBundle, "utf8");
assert.match(source, /Creator Works MCP running on stdio/);

const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), "creator-works-bundle-smoke-"));
const isolatedBundle = path.join(temporaryDirectory, "creator-works-mcp.mjs");
let serverProcess;

try {
  copyFileSync(sourceBundle, isolatedBundle);
  const result = spawnSync(process.execPath, [isolatedBundle, "--http"], {
    cwd: temporaryDirectory,
    encoding: "utf8",
    timeout: 30_000,
  });

  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /HTTP transport is not implemented/);

  const protocol = spawnSync(process.execPath, ['--test', 'test/stdio-connection.test.mjs', 'test/server-shutdown.test.mjs'], {
    encoding: 'utf8', windowsHide: true, timeout: 60_000,
    env: { ...process.env, MCP_PROTOCOL_ENTRY: isolatedBundle, MCP_PROTOCOL_NODE: process.execPath,
      MCP_SHUTDOWN_ENTRY: isolatedBundle, MCP_SHUTDOWN_NODE: process.execPath },
  });
  assert.equal(protocol.status, 0, protocol.error?.message || protocol.stderr || protocol.stdout);
  console.log(protocol.stdout.trim());

  const project = path.join(temporaryDirectory, "project");
  const state = path.join(project, ".bantworks-mcp", "state");
  mkdirSync(path.join(project, "Assets"), { recursive: true });
  mkdirSync(state, { recursive: true });
  writeFileSync(path.join(state, "console-log.json"), JSON.stringify({ logs: [{ level: "Error", message: "https://fixture.invalid/upload?sig=PRIVATE", stackTrace: "Authorization: Bearer PRIVATE", timestamp: Date.now() }] }));
  serverProcess = spawn(process.execPath, [isolatedBundle], {
    cwd: temporaryDirectory,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, HOME: temporaryDirectory, USERPROFILE: temporaryDirectory,
      APPDATA: temporaryDirectory, LOCALAPPDATA: temporaryDirectory,
      CREATOR_WORKS_LAUNCHER_CONFIG: path.join(temporaryDirectory, "missing-config.json"),
      UNITY_PROJECT_PATH: project, BANTER_PROJECT_PATH: "", CREATOR_WORKS_TOOL_GROUPS: "all" },
  });
  let stderr = "";
  let stdoutBuffer = "";
  const pending = new Map();

  serverProcess.stderr.setEncoding("utf8");
  serverProcess.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  serverProcess.stdout.setEncoding("utf8");
  serverProcess.stdout.on("data", (chunk) => {
    stdoutBuffer += chunk;
    let newline;
    while ((newline = stdoutBuffer.indexOf("\n")) >= 0) {
      const line = stdoutBuffer.slice(0, newline).trim();
      stdoutBuffer = stdoutBuffer.slice(newline + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      const request = pending.get(message.id);
      if (request) {
        clearTimeout(request.timeout);
        pending.delete(message.id);
        request.resolve(message);
      }
    }
  });
  serverProcess.on("exit", (code) => {
    for (const request of pending.values()) {
      clearTimeout(request.timeout);
      request.reject(new Error(`MCP bundle exited with code ${code}: ${stderr}`));
    }
    pending.clear();
  });

  const request = (message) => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(message.id);
      reject(new Error(`Timed out waiting for MCP response ${message.id}: ${stderr}`));
    }, 10_000);
    pending.set(message.id, { resolve, reject, timeout });
    serverProcess.stdin.write(`${JSON.stringify(message)}\n`);
  });

  const initialize = await request({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "creator-works-release-smoke", version: "1.0.0" },
    },
  });
  assert.equal(initialize.result?.serverInfo?.name, "creator-works-mcp");
  assert.equal(initialize.result?.serverInfo?.version, packageVersion);

  serverProcess.stdin.write(`${JSON.stringify({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  })}\n`);
  const tools = await request({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  assert.equal(tools.result?.tools?.length, 59);
  assert.equal(tools.result.tools.find(t => t.name === "inspect_unity_project")?.annotations?.readOnlyHint, true);
  const liveDocsTool = tools.result.tools.find((tool) => tool.name === "lookup_creator_docs");
  assert.ok(liveDocsTool);
  assert.equal(liveDocsTool.annotations?.readOnlyHint, true);
  assert.ok(tools.result.tools.some((tool) => tool.name === "validate_vs_graph_in_unity"));
  assert.ok(tools.result.tools.some((tool) => tool.name === "validate_banter_visual_scripting"));
  assert.ok(tools.result.tools.some((tool) => tool.name === "search_sidequest_vs_nodes"));
  assert.ok(tools.result.tools.some((tool) => tool.name === "get_unity_command_status"));
  assert.ok(tools.result.tools.some((tool) => tool.name === "wait_for_unity_compile"));
  assert.ok(tools.result.tools.some((tool) => tool.name === "execute_editor_menu_item"));
  const reference = await request({ jsonrpc: "2.0", id: 3, method: "tools/call", params: {
    name: "get_mcp_reference", arguments: { source: "manual", query: "SetMember", limit: 1 },
  } });
  const referenceText = reference.result?.content?.[0]?.text;
  assert.ok(referenceText, JSON.stringify(reference));
  const excerpt = JSON.parse(referenceText);
  assert.equal(excerpt.success, true);
  assert.equal(excerpt.returned, 1);
  assert.ok(excerpt.guidance.length > 0);
  assert.ok(Buffer.byteLength(referenceText) <= 16384);
  const creatorDocs = await request({ jsonrpc: "2.0", id: 5, method: "tools/call", params: {
    name: "get_mcp_reference", arguments: { source: "creator-docs", query: "PersistFileBridge", limit: 1 },
  } });
  const creatorText = creatorDocs.result?.content?.[0]?.text;
  assert.ok(creatorText, JSON.stringify(creatorDocs));
  const creatorExcerpt = JSON.parse(creatorText);
  assert.equal(creatorExcerpt.success, true);
  assert.equal(creatorExcerpt.returned, 1);
  assert.ok(creatorExcerpt.entries[0].sourceUrl.includes(`${CREATOR_DOCS_SNAPSHOT.revision}/Docs/`));
  assert.ok(Buffer.byteLength(creatorText) <= 16384);
  const rejectedLookup = await request({ jsonrpc: "2.0", id: 6, method: "tools/call", params: {
    name: "lookup_creator_docs", arguments: { path: "https://example.invalid/docs" },
  } });
  const rejectedText = rejectedLookup.result?.content?.[0]?.text;
  assert.ok(rejectedText, JSON.stringify(rejectedLookup));
  const rejected = JSON.parse(rejectedText);
  assert.equal(rejected.success, false);
  assert.match(rejected.error, /indexed relative \.md path/);
  assert.equal(rejected.networkRequests, undefined, "Invalid source refused before networking");
  const call = (id, name, args) => request({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  const field = await call(16, "get_mcp_reference", { source: "field-checks", query: "bs-snippet", limit: 1 });
  assert.match(JSON.parse(field.result.content[0].text).entries[0].text, /isLoaded/);
  const area = await call(17, "review_area_evidence", {
    areaId: "room", revision: "v1", requestId: "r1", markerId: "start", floorId: "floor",
    sections: { selected: ["main"], required: ["main"], supportOwner: "hall" },
  });
  const evidence = JSON.parse(area.result.content[0].text);
  assert.deepEqual(evidence.sections.missing, ["hall"]);
  assert.equal(evidence.landing.status, "unknown");
  const second = path.join(temporaryDirectory, "unregistered");
  for (const dir of ["Assets", "Packages", "ProjectSettings"]) mkdirSync(path.join(second, dir), { recursive: true });
  writeFileSync(path.join(second, "ProjectSettings", "ProjectVersion.txt"), "m_EditorVersion: 6000.3.21f1\n");
  writeFileSync(path.join(second, "Packages", "manifest.json"), JSON.stringify({dependencies:{"com.sidequest.creator-sdk":"4.0.48"}}));
  const preview = await call(14, "inspect_unity_project", { projectPath: second });
  const check = JSON.parse(preview.result.content[0].text);
  assert.equal(check.success, true);
  assert.equal(check.packages[0].requestedVersion, "4.0.48");
  assert.equal(check.bridge.ready, false);
  const haptics = await call(15, "search_sidequest_vs_nodes", { projectPath: second, query: "SendHapticImpulse", source: "creator" });
  const inspected = JSON.parse(haptics.result.content[0].text);
  assert.deepEqual(inspected.projectEvidence, check);
  assert.equal(inspected.nodes[0].metadataCoverage.unresolvedInputTypes, 3);
  assert.deepEqual(readdirSync(second).sort(), ["Assets", "Packages", "ProjectSettings"]);
  const status = await call(12, "get_bridge_status", {});
  const runtime = JSON.parse(status.result.content[0].text);
  assert.equal(runtime.project.path, project);
  assert.equal(runtime.mcpServerVersion, packageVersion);
  assert.equal(runtime.ready, false, "Reporting the responding version does not require or imply a live Editor");
  const porting = await call(13, "get_mcp_reference", { source: "udon-porting", query: "arity", limit: 1 });
  assert.match(JSON.parse(porting.result.content[0].text).entries[0].text, /caller/);
  const omitted = await call(7, "set_object_reference", { objectPath: "Owner", componentType: "FixedJoint", propertyName: "m_ConnectedBody" });
  assert.equal(omitted.result.isError, true);
  assert.equal(JSON.parse(omitted.result.content[0].text).success, false);
  const malformed = await call(8, "validate_vs_graph", { graphJson: '{"graph":{"$version":"A","elements":{}}}' });
  assert.equal(malformed.result.isError, true);
  assert.equal(JSON.parse(malformed.result.content[0].text).valid, false);
  const catalog = await call(9, "search_sidequest_vs_nodes", { query: "PersistFileSet", source: "creator", limit: 1 });
  assert.equal(JSON.parse(catalog.result.content[0].text).nodes[0].fullType, "BS.VisualScripting.PersistFileSet");
  assert.ok(Buffer.byteLength(catalog.result.content[0].text) <= 32768);
  const foreign = await call(10, "get_bridge_status", { projectId: "foreign" });
  assert.equal(foreign.result.isError, true);
  const logs = await call(11, "get_console_logs", {});
  assert.ok(!JSON.stringify(logs).includes("PRIVATE"));
  const commands = path.join(project, ".bantworks-mcp", "commands");
  assert.ok(!readdirSync(path.dirname(commands)).includes("commands") || readdirSync(commands).length === 0,
    "Rejected bundled requests must not dispatch a Unity command");
  const prompt = await request({ jsonrpc: "2.0", id: 4, method: "prompts/get", params: { name: "create_vs_graph", arguments: {} } });
  assert.match(JSON.stringify(prompt.result), /get_mcp_reference/);

  console.log(`Standalone MCP bundle smoke test passed (${statSync(sourceBundle).size} bytes)`);
} finally {
  if (serverProcess && serverProcess.exitCode === null) {
    const exited = new Promise((resolve) => serverProcess.once("exit", resolve));
    serverProcess.kill();
    await Promise.race([
      exited,
      new Promise((_, reject) => setTimeout(
        () => reject(new Error("Timed out stopping isolated MCP bundle")),
        5_000
      )),
    ]);
  }
  rmSync(temporaryDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
