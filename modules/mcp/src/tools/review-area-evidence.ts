import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";

const id = { type: "string", minLength: 1, maxLength: 96, pattern: "^[^\\s\\x00-\\x1f]+$" };
const ids = { type: "array", items: id, maxItems: 64 };
const count = { type: "integer", minimum: 0, maximum: 10000000 };
const flag = { type: "boolean" };
const identity = { areaId: id, revision: id, requestId: id };
const scope = { sdkVersion: id, platform: id };
const record = (properties: Record<string, object>, required: string[] = []) =>
  ({ type: "object" as const, additionalProperties: false, properties, ...(required.length ? { required } : {}) });

export const areaEvidenceTool = {
  name: "review_area_evidence",
  description: "Compare supplied area and spawn evidence offline. Use fresh request IDs per load and unique object IDs. Omit unknowns. No files, network, Unity actions or clearance to travel. See get_mcp_reference field-checks.",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: record({
    ...identity, ...scope, markerId: id, floorId: id, catalogIds: ids,
    isReload: { ...flag, description: "On reload include the previous removal observations." },
    sections: record({
      selected: ids, required: ids, supportOwner: id,
      supportCollider: { ...id, description: "Persistent spawn support, not the destination floor." },
      gapMeters: { type: "number", minimum: 0, maximum: 1000000 }, unresolvedGeometry: count,
    }, ["selected", "required", "supportOwner"]),
    bundle: record({
      ...scope, areaId: id, revision: id,
      verdict: { type: "string", enum: ["passed", "refused"] }, sceneCount: count, missingReferences: count,
      expectedPrefab: { type: "string", minLength: 1, maxLength: 256, pattern: "\\S" },
      resolvedPrefab: { type: "string", minLength: 1, maxLength: 256, pattern: "\\.prefab$" },
      prefabPaths: { type: "array", maxItems: 64, uniqueItems: true,
        items: { type: "string", minLength: 1, maxLength: 256, pattern: "\\.prefab$" } },
    }),
    observation: record({
      ...identity, ...scope, instanceId: id, mounted: flag, progress: { type: "number", minimum: 0, maximum: 1 },
      isLoaded: flag, failed: { ...flag, description: "Independent load outcome. Do not derive from isLoaded." },
      activeInstances: count, markerId: id, activeMarkers: count, markerInstanceId: id,
      hitFloorId: id, hitInstanceId: id, solid: flag, trigger: flag, poseMatches: flag, clearance: flag,
      grounded: { ...flag, description: "After entry only. Omit player evidence before entry." },
      playerFloorId: id, playerInstanceId: id,
    }, Object.keys(identity)),
    previous: record({
      requestId: id, instanceId: id, returnedToHost: flag, elementGone: flag, rootGone: flag,
      colliderGone: flag, bundleGone: flag, hostStable: flag, leftoverListeners: count,
    }, ["requestId", "instanceId"]),
  }, [...Object.keys(identity), "markerId", "floorId"]),
};

interface LoadId { areaId: string; revision: string; requestId: string }
interface Scope { sdkVersion?: string; platform?: string }
interface Evidence extends LoadId, Scope {
  markerId: string; floorId: string; catalogIds?: string[]; isReload?: boolean;
  sections?: { selected: string[]; required: string[]; supportOwner: string; supportCollider?: string;
    gapMeters?: number; unresolvedGeometry?: number };
  bundle?: Scope & { verdict?: "passed" | "refused"; sceneCount?: number; missingReferences?: number;
    areaId?: string; revision?: string; expectedPrefab?: string; resolvedPrefab?: string; prefabPaths?: string[] };
  observation?: LoadId & Scope & {
    instanceId?: string; mounted?: boolean; progress?: number; isLoaded?: boolean; failed?: boolean;
    activeInstances?: number; markerId?: string; activeMarkers?: number; hitFloorId?: string;
    solid?: boolean; trigger?: boolean; poseMatches?: boolean; clearance?: boolean;
    markerInstanceId?: string; hitInstanceId?: string; playerInstanceId?: string; grounded?: boolean; playerFloorId?: string;
  };
  previous?: { requestId: string; instanceId: string; returnedToHost?: boolean; elementGone?: boolean;
    rootGone?: boolean; colliderGone?: boolean; bundleGone?: boolean; hostStable?: boolean; leftoverListeners?: number };
}

const validate = new AjvJsonSchemaValidator().getValidator<Evidence>(areaEvidenceTool.inputSchema);
type Check = { status: "conflict" | "unknown" | "consistent"; reasons: string[]; missingEvidence: string[] };

// A missing observation is not the same as a failed one. Keep each stage independent.
function compare(actual: object | undefined, expected: Record<string, unknown>, reasons: string[] = [],
  required: string[] = []): Check {
  const missingEvidence = required.filter(field => !actual || !Object.hasOwn(actual, field));
  for (const [field, wanted] of Object.entries(expected)) {
    if (!actual || !Object.hasOwn(actual, field)) missingEvidence.push(field);
    else if (Reflect.get(actual, field) !== wanted) reasons.push(`Check ${field}: expected ${wanted}.`);
  }
  return { status: reasons.length ? "conflict" : missingEvidence.length ? "unknown" : "consistent", reasons, missingEvidence };
}

function combine(stages: Record<string, Check>): Check {
  const reasons = [], missingEvidence = [];
  for (const [name, stage] of Object.entries(stages)) {
    if (stage.status === "conflict") reasons.push(`Check ${name}.`);
    if (stage.status === "unknown") missingEvidence.push(name);
  }
  return { status: reasons.length ? "conflict" : missingEvidence.length ? "unknown" : "consistent", reasons, missingEvidence };
}

export function reviewAreaEvidence(args: Record<string, unknown>) {
  const checked = validate(args);
  if (!checked.valid) return { success: false, error: "Invalid area evidence. " + checked.errorMessage.slice(0, 256) };
  const { areaId, requestId, revision, markerId, floorId, catalogIds, isReload,
    sections, bundle, observation, previous } = checked.data;
  const platform = checked.data.platform ?? bundle?.platform ?? observation?.platform;
  const sdkVersion = checked.data.sdkVersion ?? bundle?.sdkVersion ?? observation?.sdkVersion;
  const missing = sections ? [...new Set([...sections.required, sections.supportOwner])]
    .filter(section => !sections.selected.includes(section)) : [];
  const issues: string[] = [];
  if (catalogIds && (!catalogIds.includes(areaId) || new Set(catalogIds).size !== catalogIds.length))
    issues.push("The catalogue must contain this area and have unique IDs.");
  if (sections && missing.includes(sections.supportOwner)) issues.push("The spawn support section is missing.");
  if (missing.length) issues.push("Include the missing sections before testing the route.");
  const selection = compare(sections, { unresolvedGeometry: 0 }, issues,
    ["selected", "required", "supportOwner", "supportCollider"]);
  const expectedScope = { ...(platform && { platform }), ...(sdkVersion && { sdkVersion }) };

  // Early checker refusals can report zero scenes without inspecting the contents.
  const refused = bundle?.verdict === "refused";
  const firstPrefab = refused ? undefined : bundle?.prefabPaths?.slice().sort()[0];
  const bundleIssues: string[] = [];
  if (refused) bundleIssues.push("Bundle refused. Do not infer the contents from early counts.");
  else if (bundle?.prefabPaths && !firstPrefab) bundleIssues.push("No prefab in this area kit.");
  else if (firstPrefab && bundle?.expectedPrefab && firstPrefab !== bundle.expectedPrefab)
    bundleIssues.push("The ordinal first prefab is not the requested one.");
  const multiple = !refused && (bundle?.prefabPaths?.length ?? 0) > 1;
  const kit = compare(bundle, { ...expectedScope, areaId, revision, verdict: "passed",
    sceneCount: 0, missingReferences: 0,
    ...((multiple || bundle?.resolvedPrefab) && firstPrefab && { resolvedPrefab: firstPrefab }) },
    bundleIssues, ["expectedPrefab", "prefabPaths"]);

  const landingIssues: string[] = [];
  if (observation?.progress != null && observation.progress < 1)
    landingIssues.push("Transfer is incomplete. Check the progress for this request.");
  if (previous?.requestId === requestId) landingIssues.push("Use a new request ID on every load.");
  if (previous && observation?.instanceId === previous.instanceId) landingIssues.push("Old instance still referenced.");
  const instance = observation?.instanceId;
  const landing = compare(observation, {
    ...expectedScope, areaId, requestId, revision, mounted: true, isLoaded: true, failed: false,
    ...(instance && { markerInstanceId: instance, hitInstanceId: instance }),
    activeInstances: 1, activeMarkers: 1, markerId, hitFloorId: floorId,
    solid: true, trigger: false, poseMatches: true, clearance: true,
  }, landingIssues, ["instanceId"]);
  const support = compare(observation, { grounded: true, playerFloorId: floorId,
    ...(instance && { playerInstanceId: instance }) });
  const visit = landing.status === "consistent" ? support : combine({ landing, support });
  const removal = compare(previous, { returnedToHost: true, hostStable: true, elementGone: true,
    rootGone: true, colliderGone: true, bundleGone: true, leftoverListeners: 0 });
  const reload = combine({ removal, landing });
  const checkReload = Boolean(previous || isReload);
  const context = compare({ ...expectedScope }, {}, [], ["platform", "sdkVersion"]);
  const overall = combine({ context, sections: selection, bundle: kit, landing, visit, ...(checkReload && { removal }) });
  return {
    success: true, areaId, revision, requestId, sdkVersion, platform, context, overall,
    scope: checkReload ? "reload" : "single-load",
    guidance: "Supplied evidence only. Consistent means these observations agree, not a verified route. Check the current floor, clearance and return in the target client.",
    sections: { ...selection, missing: missing.slice(0, 12), missingCount: missing.length,
      supportOwner: sections?.supportOwner, supportCollider: sections?.supportCollider,
      gapMeters: sections?.gapMeters, unresolvedGeometry: sections?.unresolvedGeometry },
    bundle: { ...kit, firstPrefab, notice: multiple
      ? "Multiple prefabs. Prefer one prefab; check the first path against the installed SDK." : undefined },
    landing: { ...landing, progress: observation?.progress, mounted: observation?.mounted, isLoaded: observation?.isLoaded,
      hitFloorId: observation?.hitFloorId, expectedFloorId: floorId },
    visit, removal, reload,
  };
}
