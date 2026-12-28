import test from "node:test";
import assert from "node:assert/strict";
import { handleToolCall, registerTools, parseToolGroupSelection } from "../dist/tools/index.js";

const name = "review_area_evidence";
const plan = {
  areaId: "garden", revision: "v3", requestId: "a2", markerId: "entry", floorId: "deck",
  sections: { selected: ["host", "hall", "garden"], required: ["hall", "garden"], supportOwner: "hall",
    unresolvedGeometry: 0, supportCollider: "spawn-floor" },
};
const observation = {
  areaId: "garden", revision: "v3", requestId: "a2", instanceId: "new", mounted: true, isLoaded: true,
  activeInstances: 1, markerId: "entry", activeMarkers: 1, hitFloorId: "deck", solid: true,
  failed: false, hitInstanceId: "new", markerInstanceId: "new", playerInstanceId: "new",
  trigger: false, poseMatches: true, clearance: true, grounded: true, playerFloorId: "deck",
};
const previous = {
  requestId: "a1", instanceId: "old", returnedToHost: true, elementGone: true, rootGone: true,
  colliderGone: true, bundleGone: true, hostStable: true, leftoverListeners: 0,
};

async function review(args, invalid = false) {
  const result = await handleToolCall(name, args, {});
  assert.equal(Boolean(result.isError), invalid);
  assert.ok(Buffer.byteLength(result.content[0].text) < 16384);
  const report = JSON.parse(result.content[0].text);
  assert.equal(report.success, !invalid);
  assert.equal(report.ready, undefined);
  return report;
}

test("area review is an offline evidence check, not a Unity operation", async () => {
  for (const profile of ["read", "creator", "author"]) {
    const tool = registerTools(parseToolGroupSelection(profile)).find(t => t.name === name);
    assert.equal(tool?.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.openWorldHint, false);
  }
  await assert.rejects(handleToolCall(name, plan, {}, undefined, parseToolGroupSelection("none")), /disabled/);
  const report = await review(plan);
  assert.equal(report.sections.status, "consistent");
  assert.equal(report.landing.status, "unknown");
  assert.equal(report.visit.status, "unknown");
  const missing = await review({ ...plan, sections: { ...plan.sections, selected: ["host", "garden"] } });
  assert.equal(missing.sections.status, "conflict");
  assert.deepEqual(missing.sections.missing, ["hall"]);
  assert.match(missing.sections.reasons.join(" "), /support/i);
});

test("unsupported bundle layout does not establish a scene count; first-prefab order is ordinal", async () => {
  const bundle = { verdict: "refused", sceneCount: 0, prefabPaths: ["z.prefab", "B.prefab", "a.prefab"] };
  const failed = await review({ ...plan, bundle });
  assert.equal(failed.bundle.status, "conflict");
  assert.equal(failed.bundle.firstPrefab, undefined);
  const multiple = await review({ ...plan, bundle: { ...bundle, verdict: "passed", expectedPrefab: "z.prefab" } });
  assert.equal(multiple.bundle.firstPrefab, "B.prefab");
  assert.equal(multiple.bundle.status, "conflict");
  for (const partial of [{ sceneCount: 1 }, { prefabPaths: [] }, { missingReferences: 1 }]) {
    assert.equal((await review({ ...plan, bundle: partial })).bundle.status, "conflict");
  }
});

test("mount, transfer, a completion flag or static geometry alone never prove landing", async () => {
  const partial = { requestId: "a2", areaId: "garden", revision: "v3", mounted: true, progress: 1, isLoaded: true };
  const report = await review({ ...plan, observation: partial });
  assert.equal(report.landing.status, "unknown");
  assert.equal(report.visit.status, "unknown");
  const failed = await review({ ...plan, observation: { ...observation, failed: true } });
  assert.equal(failed.landing.status, "conflict");
  assert.notEqual(failed.visit.status, "consistent");
});

test("unknown results, partial progress and old instance hits cannot validate a fresh landing", async () => {
  for (const field of ["failed", "hitInstanceId", "markerInstanceId", "instanceId"]) {
    const data = { ...observation };
    delete data[field];
    const report = await review({ ...plan, observation: data });
    assert.equal(report.landing.status, "unknown", field);
    assert.ok(report.landing.missingEvidence.includes(field));
  }
  for (const change of [{hitInstanceId:"old"}, {markerInstanceId:"old"}, {progress:0.99}]) {
    const r = await review({ ...plan, previous, observation: { ...observation, ...change } });
    assert.equal(r.landing.status, "conflict");
    assert.equal(r.overall.status, "conflict");
  }
  const wrongPlayer = await review({ ...plan, observation: { ...observation, playerInstanceId: "old" } });
  assert.equal(wrongPlayer.landing.status, "consistent");
  assert.equal(wrongPlayer.visit.status, "conflict");
  const { grounded, playerFloorId, playerInstanceId, ...before } = observation;
  assert.equal((await review({ ...plan, observation: before })).visit.status, "unknown");
});

test("a good landing cannot hide a conflicting bundle, platform, catalogue or missing static evidence", async () => {
  const scope = { platform: "desktop", sdkVersion: "4.0.50" };
  const bundle = { ...scope, areaId: plan.areaId, revision: plan.revision, verdict: "passed",
    sceneCount: 0, missingReferences: 0, expectedPrefab: "a.prefab", resolvedPrefab:"a.prefab",
    prefabPaths: ["b.prefab", "a.prefab"] };
  const full = { ...plan, ...scope, previous, observation: { ...observation, ...scope }, bundle };
  const good = await review(full);
  assert.equal(good.overall.status, "consistent");
  assert.equal(good.scope, "reload");
  const { platform, sdkVersion, previous: removed, ...unscoped } = full;
  const { platform: buildPlatform, sdkVersion: buildSdk, ...noContext } = bundle;
  const incomplete = await review({ ...plan, bundle: noContext, observation });
  assert.equal(incomplete.overall.status, "unknown");
  assert.deepEqual(incomplete.context.missingEvidence, ["platform", "sdkVersion"]);
  const { resolvedPrefab, ...unresolved } = bundle;
  assert.equal((await review({ ...unscoped, bundle: unresolved })).bundle.status, "unknown");
  assert.equal((await review({ ...unscoped, isReload:true })).overall.status, "unknown");
  assert.equal((await review(unscoped)).scope, "single-load");
  for (const change of [{platform:"mobile"}, {sdkVersion:"4.0.49"}, {areaId:"other"},
    {revision:"previous"}, {resolvedPrefab:"b.prefab"}]) {
    const r = await review({ ...unscoped, bundle: { ...bundle, ...change } });
    assert.equal(r.overall.status, "conflict", JSON.stringify(change));
  }
  assert.match(good.bundle.notice, /one prefab/i);
  for (const change of [{bundle:{...bundle,platform:"mobile"}},{bundle:{...bundle,verdict:"refused"}},
    {observation:{...full.observation,sdkVersion:"4.0.47"}},{catalogIds:["garden","garden"]}]) {
    const result = await review({ ...full, ...change });
    assert.equal(result.overall.status, "conflict");
  }
  const { unresolvedGeometry, ...partial } = plan.sections;
  assert.equal((await review({ ...full, sections:partial })).overall.status, "unknown");
  const many = await review({ ...plan, sections: { ...plan.sections, required:
    Array.from({length:64},(_,i)=>String(i)+"\u6728".repeat(90)) } });
  assert.equal(many.sections.missingCount, 64);
  assert.ok(many.sections.missing.length < 64);
});

test("reject stale A-B-A callbacks, duplicate markers, wrong floors, triggers and failed clearance", async () => {
  for (const change of [{requestId:"a1"}, {areaId:"other"}, {revision:"v1"}, {activeInstances:2},
    {activeMarkers:2}, {markerId:"elsewhere"}, {hitFloorId:"terrain"}, {trigger:true}, {solid:false},
    {poseMatches:false}, {clearance:false}, {mounted:false}, {isLoaded:false}]) {
    const r = await review({ ...plan, observation: { ...observation, ...change } });
    assert.equal(r.landing.status, "conflict", JSON.stringify(change));
    assert.notEqual(r.visit.status, "consistent");
  }
});

test("a fresh visit, previous removal and separate bundle verdict are independent", async () => {
  const good = await review({ ...plan, previous, observation });
  for (const key of ["landing", "visit", "removal", "reload"]) assert.equal(good[key].status, "consistent");
  assert.equal(good.bundle.status, "unknown");
  for (const change of [{leftoverListeners:1}, {returnedToHost:false}, {rootGone:false}, {hostStable:false},
    {colliderGone:false}, {elementGone:false}, {bundleGone:false}]) {
    const r = await review({ ...plan, previous: { ...previous, ...change }, observation });
    assert.equal(r.removal.status, "conflict");
    assert.notEqual(r.reload.status, "consistent");
  }
  assert.equal((await review({ ...plan, previous, observation: { ...observation, instanceId:"old" } })).reload.status, "conflict");
  assert.equal((await review({ ...plan, previous, observation: { ...observation, playerFloorId:"terrain" } })).visit.status, "conflict");
});

test("bad or unbounded input cannot switch projects or initiate network access", async () => {
  for (const input of [{}, {...plan, projectPath: "elsewhere"}, {...plan, url:"https://invalid.invalid"},
    {...plan, observation:{...observation, clearance:1}}, {...plan, previous:{...previous, unknown:true}},
    {...plan, sections:{ ...plan.sections, selected:Array.from({length:65},(_,i)=>String(i)) }},
    {...plan, requestId:" "}, {...plan, areaId:"x".repeat(200)}]) await review(input, true);
});

test("offline field checks are searchable through MCP without a bridge", async () => {
  const source = "field-checks";
  const schema = registerTools().find(t => t.name === "get_mcp_reference").inputSchema;
  assert.ok(schema.properties.source.enum.includes(source));
  for (const [query, expected] of [["bs-snippet", /isLoaded/], ["spawn origin", /SetSpawnPoint/],
    ["late join", /replay/], ["save milestone", /reopen/i], ["vertex color", /0\.01/],
    ["media playback", /clock/], ["spectator", /deadline/], ["KitItem", /prefab/i]]) {
    const response = await handleToolCall("get_mcp_reference", { source, query, limit: 1 }, {});
    const result = JSON.parse(response.content[0].text);
    assert.match(result.entries?.[0]?.text ?? "", expected, query);
    assert.equal(result.entries[0].complete, true);
    assert.match(result.guidance, /not.*proof/i);
  }
});
