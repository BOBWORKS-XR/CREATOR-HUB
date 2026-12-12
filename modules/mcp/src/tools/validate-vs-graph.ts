/**
 * Visual Scripting Graph Validator
 *
 * Validates VS graph JSON before writing to Unity.
 * Catches common mistakes that would cause import failures.
 */

import { BANTER_VS_NODES, VS_CRITICAL_NOTES } from "../resources/banter-vs-nodes.js";
import { BANTER_CUSTOM_VS_NODES } from "../resources/banter-custom-vs-nodes.js";
import { CREATOR_VS_NODES, CREATOR_VS_NODE_INDEX, hasVerifiedCompletePortContract } from "../resources/creator-vs-nodes.js";
import type { SidequestSDKProfile } from "./get-banter-sdk-info.js";
import { getVSPerformanceAdvice, type VSPerformanceAdvice } from "./vs-performance-advice.js";

export interface VSValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  nodeCount: number;
  connectionCount: number;
  validationScope?: string;
  runtimeVerified?: boolean;
  catalogRevision?: string;
  performanceWarnings?: VSPerformanceAdvice[];
}

export interface VSValidationOptions {
  sdkProfile?: SidequestSDKProfile;
  graphName?: string;
}

// Known SideQuest node types are stored in their captured legacy catalogue
// form and normalized during validation for Creator SDK graphs.
const BANTER_NODE_TYPES = new Set(
  [
    ...Object.values(BANTER_VS_NODES).map((node) => node.fullType),
    ...Object.values(BANTER_CUSTOM_VS_NODES).map((node) => node.fullType),
  ]
);

// Event nodes that serialize Unity Visual Scripting's coroutine flag.
const EVENT_NODES = new Set([
  "Banter.VisualScripting.OnGrab",
  "Banter.VisualScripting.OnRelease",
  "Banter.VisualScripting.OnClick",
  "Banter.VisualScripting.OnGunTrigger",
  "Banter.VisualScripting.OnControllerButtonPressed",
  "Banter.VisualScripting.OnControllerButtonReleased",
  "Banter.VisualScripting.OnControllerAxisUpdate",
  "Banter.VisualScripting.OnTriggerAxisUpdate",
  "Banter.VisualScripting.OnUserJoined",
  "Banter.VisualScripting.OnUserLeft",
  "Banter.VisualScripting.OnOneShot",
  "Banter.VisualScripting.OnSpaceStatePropsChanged",
  "Banter.VisualScripting.OnBanterTriggerEnter",
  "Banter.VisualScripting.OnSTT",
  "Banter.VisualScripting.OnAiImage",
  "Banter.VisualScripting.OnAiModel",
  "Unity.VisualScripting.CustomEvent",
  "Unity.VisualScripting.Start",
  "Unity.VisualScripting.Update",
  "Unity.VisualScripting.OnCollisionEnter",
  "Unity.VisualScripting.OnCollisionExit",
  "Unity.VisualScripting.OnTriggerEnter",
  "Unity.VisualScripting.OnTriggerExit",
  ...Object.values(BANTER_CUSTOM_VS_NODES)
    .filter((node) => node.isEvent)
    .map((node) => node.fullType),
]);

// Units whose control input can only run from a coroutine-enabled event path.
const COROUTINE_UNIT_TYPES = new Set([
  "Banter.VisualScripting.LoadAudioUrl",
  "Banter.VisualScripting.LoadTextUrl",
  "Banter.VisualScripting.LoadTextureUrl",
  "Unity.VisualScripting.WaitForEndOfFrameUnit",
  "Unity.VisualScripting.WaitForFlow",
  "Unity.VisualScripting.WaitForNextFrameUnit",
  "Unity.VisualScripting.WaitForSecondsUnit",
  "Unity.VisualScripting.WaitUntilUnit",
  "Unity.VisualScripting.WaitWhileUnit",
]);

// GUID validation regex
const GUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FAKE_GUID_PATTERNS = [
  /^(.)\1{7}-(.)\2{3}-(.)\3{3}-(.)\4{3}-(.)\5{11}$/i, // All same characters
  /^a1a1a1a1-/i, // Common fake pattern
  /^12345678-/i, // Sequential pattern
  /^00000000-/i, // All zeros
];

/**
 * Validate a Visual Scripting graph JSON
 */
export function validateVSGraph(graphJson: string, options: VSValidationOptions = {}): VSValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let nodeCount = 0;
  let connectionCount = 0;
  let performanceWarnings: VSPerformanceAdvice[] = [];

  try {
    const graph = JSON.parse(graphJson);

    // Check for graph structure
    if (!isRecord(graph) || !isRecord(graph.graph)) {
      errors.push("Missing 'graph' root object");
      return { valid: false, errors, warnings, nodeCount, connectionCount };
    }

    const graphData = graph.graph;
    if (graphData.$version !== "A") {
      errors.push(`Graph root missing required "$version": "A"`);
    }
    validateElementContainers(graphData, errors);
    if (errors.length) return { valid: false, errors, warnings, nodeCount, connectionCount };

    const connections = collectConnections(graphData);
    connectionCount = connections.length;
    const connectedInputs = new Set(
      connections.flatMap(({ conn }) => {
        const destinationRef = (conn.destinationUnit as Record<string, unknown> | undefined)?.$ref;
        const destinationKey = conn.destinationKey;
        return typeof destinationRef === "string" && typeof destinationKey === "string"
          ? [`${destinationRef}:${destinationKey}`]
          : [];
      })
    );

    // Validate nodes
    const nodes = collectNodes(graphData);
    nodeCount = nodes.length;
    const nodeIds = new Map<string, unknown>();
    const graphName = options.graphName || (typeof graphData.title === "string" ? graphData.title : "(unnamed graph)");

    if (nodes.length > 0) {
      for (const node of nodes) {
        validateNode(node, connectedInputs, errors, warnings, nodeIds, options.sdkProfile);
        const limitation = typeof node.$type === "string" && node.$type.startsWith("BS.VisualScripting.")
          ? CREATOR_VS_NODES.find(unit => unit.fullType === node.$type)?.limitation : undefined;
        if (limitation) {
          warnings.push(`Graph ${JSON.stringify(graphName)}, unit ${node.$id ?? node.guid} (${node.$type}): ${limitation}`);
        }
      }
    } else {
      warnings.push("No nodes found in graph (expected graph.elements or units.$content)");
    }

    // Validate connections
    for (const { conn, type } of connections) {
      validateConnection(conn, type, nodeIds, errors, warnings);
    }
    validateCoroutinePaths(nodes, connections, errors);
    performanceWarnings = getVSPerformanceAdvice(graphName, nodes, connections);
    warnings.push(...performanceWarnings.map(advice =>
      `[${advice.code}] Graph ${JSON.stringify(advice.graph)}, unit ${advice.unitId} (${advice.unitType}): ${advice.message} ${advice.suggestion}`));

    // Validate variables
    if (isRecord(graphData.variables) && graphData.variables.collection) {
      validateVariables(graphData.variables, errors, warnings, options.sdkProfile);
    }

    // Check graph definitions (should be empty for Script Graphs)
    if ([graphData.controlInputDefinitions, graphData.controlOutputDefinitions,
        graphData.valueInputDefinitions, graphData.valueOutputDefinitions]
        .some(value => Array.isArray(value) && value.length > 0)) {
      warnings.push("Graph has input/output definitions - is this a Subgraph? Script Graphs should have empty definition arrays.");
    }

  } catch (e) {
    errors.push(`Invalid JSON: ${e instanceof Error ? e.message : "Unknown error"}`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    nodeCount,
    connectionCount,
    validationScope: "static-structure-and-source-declarations",
    runtimeVerified: false,
    performanceWarnings,
    catalogRevision: options.sdkProfile === "creator" || options.sdkProfile === "hybrid" ? CREATOR_VS_NODE_INDEX.revision : undefined,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateElementContainers(graph: Record<string, unknown>, errors: string[]): void {
  const hasElements = Object.hasOwn(graph, "elements");
  const hasUnits = Object.hasOwn(graph, "units");
  if (!hasElements && !hasUnits) errors.push("Graph must contain an elements array or legacy units.$content array");
  if (hasElements && hasUnits) errors.push("Graph cannot mix elements and legacy units containers");
  if (hasElements && !Array.isArray(graph.elements)) errors.push("graph.elements must be an array, including for an empty graph");
  for (const key of ["units", "controlConnections", "valueConnections"]) {
    if (Object.hasOwn(graph, key) && (!isRecord(graph[key]) || !Array.isArray(graph[key].$content))) {
      errors.push(`graph.${key} must contain a $content array`);
    }
  }
  const containers = hasElements ? [graph.elements] :
    ["units", "controlConnections", "valueConnections"].map((key) => isRecord(graph[key]) ? graph[key].$content : undefined);
  for (const items of containers) {
    if (Array.isArray(items) && items.some((item) => !isRecord(item) || typeof item.$type !== "string" || !item.$type)) {
      errors.push("Every graph element must be an object with a nonempty $type");
    }
  }
}

function collectNodes(graphData: Record<string, unknown>): Array<Record<string, unknown>> {
  const nodes: Array<Record<string, unknown>> = [];

  if (Array.isArray(graphData.elements)) {
    nodes.push(
      ...(graphData.elements as Array<Record<string, unknown>>).filter((element) => {
        const type = element.$type as string | undefined;
        return Boolean(type) &&
          type !== "Unity.VisualScripting.GraphGroup" &&
          type !== "Unity.VisualScripting.ControlConnection" &&
          type !== "Unity.VisualScripting.ValueConnection";
      })
    );
    return nodes;
  }

  const units = graphData.units as Record<string, unknown> | undefined;
  if (Array.isArray(units?.$content)) {
    nodes.push(...(units.$content as Array<Record<string, unknown>>));
  }

  return nodes;
}

function collectConnections(
  graphData: Record<string, unknown>
): Array<{ conn: Record<string, unknown>; type: "control" | "value" }> {
  const connections: Array<{ conn: Record<string, unknown>; type: "control" | "value" }> = [];

  if (Array.isArray(graphData.elements)) {
    for (const element of graphData.elements as Array<Record<string, unknown>>) {
      if (element.$type === "Unity.VisualScripting.ControlConnection") {
        connections.push({ conn: element, type: "control" });
      } else if (element.$type === "Unity.VisualScripting.ValueConnection") {
        connections.push({ conn: element, type: "value" });
      }
    }
    return connections;
  }

  const controlConnections = graphData.controlConnections as Record<string, unknown> | undefined;
  if (Array.isArray(controlConnections?.$content)) {
    for (const conn of controlConnections.$content as Array<Record<string, unknown>>) {
      connections.push({ conn, type: "control" });
    }
  }

  const valueConnections = graphData.valueConnections as Record<string, unknown> | undefined;
  if (Array.isArray(valueConnections?.$content)) {
    for (const conn of valueConnections.$content as Array<Record<string, unknown>>) {
      connections.push({ conn, type: "value" });
    }
  }

  return connections;
}

function validateNode(
  node: Record<string, unknown>,
  connectedInputs: Set<string>,
  errors: string[],
  warnings: string[],
  nodeIds: Map<string, unknown>,
  sdkProfile?: SidequestSDKProfile
): void {
  const nodeType = node.$type as string;
  const nodeId = node.$id as string;
  const guid = node.guid as string;

  if (node.$version !== "A") {
    errors.push(`Node ${nodeId ?? "(missing id)"} (${nodeType ?? "missing type"}) missing required "$version": "A"`);
  }

  // Unity omits $id on elements that are not referenced by another element.
  if (node.$id !== undefined && typeof nodeId !== "string") {
    errors.push(`Node has invalid $id: ${JSON.stringify(nodeId)} (must be string)`);
  } else if (typeof nodeId === "string" && nodeIds.has(nodeId)) {
    errors.push(`Duplicate node $id: ${nodeId}`);
  } else if (typeof nodeId === "string") {
    nodeIds.set(nodeId, node);
  }

  // Validate GUID
  if (!guid) {
    errors.push(`Node ${nodeId} missing guid`);
  } else if (!GUID_REGEX.test(guid)) {
    errors.push(`Node ${nodeId} has invalid GUID format: ${guid}`);
  } else if (FAKE_GUID_PATTERNS.some((pattern) => pattern.test(guid))) {
    errors.push(`Node ${nodeId} has fake/pattern GUID: ${guid}. Generate real random GUIDs!`);
  }

  // Validate node type
  if (!nodeType) {
    errors.push(`Node ${nodeId} missing $type`);
  } else if (isSidequestNodeType(nodeType)) {
    const catalogType = toLegacyCatalogType(nodeType);
    validateSidequestNamespace(nodeId, nodeType, sdkProfile, errors, warnings);
    // Check for wrong namespace patterns
    if (nodeType.includes(".Events.") || nodeType.includes(".User.") || nodeType.includes(".Player.")) {
      errors.push(
        `Node ${nodeId} has wrong SideQuest SDK namespace: ${nodeType}. ` +
        `Use the selected SDK's flat namespace, such as 'BS.VisualScripting.OnGrab' or ` +
        `'Banter.VisualScripting.OnGrab', rather than a source-folder namespace.`
      );
    } else if (!BANTER_NODE_TYPES.has(catalogType) && !CREATOR_VS_NODES.some(node => node.fullType === nodeType)) {
      warnings.push(`Node ${nodeId} has unknown SideQuest SDK type: ${nodeType}`);
    }
  } else if (nodeType.startsWith("Unity.VisualScripting.")) {
    // Check for GetComponent node (doesn't exist!)
    if (nodeType === "Unity.VisualScripting.GetComponent") {
      errors.push(
        `Node ${nodeId} uses 'Unity.VisualScripting.GetComponent' which doesn't exist! ` +
        `Use 'Unity.VisualScripting.InvokeMember' calling the GetComponent method instead.`
      );
    }
  }

  // Event units must serialize the flag, but true is required for coroutine paths.
  if (isEventNodeType(nodeType)) {
    if (typeof node.coroutine !== "boolean") {
      errors.push(`Event node ${nodeId} (${nodeType}) missing boolean 'coroutine' flag`);
    }
  }

  // Check SetVariable for required structure
  if (nodeType === "Unity.VisualScripting.SetVariable") {
    const defaults = node.defaultValues as Record<string, unknown> | undefined;
    if (!defaults?.name) {
      errors.push(`SetVariable node ${nodeId} missing variable name in defaultValues.name`);
    }
    if (typeof nodeId !== "string" || !connectedInputs.has(`${nodeId}:input`)) {
      errors.push(`SetVariable node ${nodeId ?? "(missing id)"} has no value connection to its 'input' port`);
    }
  }

  // Check Literal nodes for value
  if (nodeType === "Unity.VisualScripting.Literal") {
    if (!node.type) {
      warnings.push(`Literal node ${nodeId} missing 'type' property`);
    }
    if (node.value === undefined) {
      warnings.push(`Literal node ${nodeId} missing 'value' property`);
    }
  }
}

function validateConnection(
  conn: Record<string, unknown>,
  type: "control" | "value",
  nodeIds: Map<string, unknown>,
  errors: string[],
  warnings: string[]
): void {
  const guid = conn.guid as string;
  const connType = conn.$type as string;

  // Visual Scripting 1.9.x omits $version on connection elements.
  if (conn.$version !== undefined && conn.$version !== "A") {
    errors.push(`Connection ${guid ?? "(missing guid)"} has unsupported "$version": ${JSON.stringify(conn.$version)}`);
  }

  // Validate GUID
  if (!guid) {
    errors.push(`Connection missing guid`);
  } else if (!GUID_REGEX.test(guid)) {
    errors.push(`Connection has invalid GUID format: ${guid}`);
  } else if (FAKE_GUID_PATTERNS.some((pattern) => pattern.test(guid))) {
    errors.push(`Connection has fake/pattern GUID: ${guid}`);
  }

  // Validate connection type
  const expectedType = type === "control"
    ? "Unity.VisualScripting.ControlConnection"
    : "Unity.VisualScripting.ValueConnection";

  if (connType !== expectedType) {
    warnings.push(`Connection has wrong $type: ${connType}, expected ${expectedType}`);
  }

  const sourceUnit = conn.sourceUnit as Record<string, unknown> | undefined;
  const destUnit = conn.destinationUnit as Record<string, unknown> | undefined;
  const sourceRef = sourceUnit?.$ref;
  const destinationRef = destUnit?.$ref;
  if (typeof sourceRef !== "string" || sourceRef.length === 0) {
    errors.push(`Connection missing sourceUnit.$ref`);
  } else if (!nodeIds.has(sourceRef)) {
    errors.push(`Connection references missing source node $id: ${sourceRef}`);
  }
  if (typeof destinationRef !== "string" || destinationRef.length === 0) {
    errors.push(`Connection missing destinationUnit.$ref`);
  } else if (!nodeIds.has(destinationRef)) {
    errors.push(`Connection references missing destination node $id: ${destinationRef}`);
  }
  // Banter deliberately uses an empty string for flow ports on many action units.
  if (typeof conn.sourceKey !== "string") {
    errors.push(`Connection missing sourceKey`);
  }
  if (typeof conn.destinationKey !== "string") {
    errors.push(`Connection missing destinationKey`);
  }

  // Check for common wrong port names
  const sourceKey = conn.sourceKey as string;
  const sourceNode = typeof sourceRef === "string"
    ? nodeIds.get(sourceRef) as Record<string, unknown> | undefined
    : undefined;
  const destinationNode = typeof destinationRef === "string"
    ? nodeIds.get(destinationRef) as Record<string, unknown> | undefined
    : undefined;
  const localUserStateType = "Banter.VisualScripting.GetLocalUserState";

  for (const [unit, key, direction] of [[sourceNode, conn.sourceKey, "Output"], [destinationNode, conn.destinationKey, "Input"]] as const) {
    const definition = CREATOR_VS_NODES.find(node => node.fullType === unit?.$type);
    if (!definition || typeof key !== "string") continue;
    const kind = `${type === "control" ? "Control" : "Value"}${direction}`;
    if (definition.ports.some(port => port.kind === kind && port.key === key)) continue;
    if (hasVerifiedCompletePortContract(definition)) {
      const keys = definition.ports.filter(port => port.kind === kind).map(port => JSON.stringify(port.key)).join(", ");
      errors.push(`${definition.fullType} has no ${kind} '${key}' in the hash-verified source. Known keys: ${keys || "none"}`);
    } else {
      warnings.push(`${definition.fullType} ${kind} '${key}' is not verified by the partial source catalogue; inspect the actual Unity ports before using this connection`);
    }
  }

  // Start inherits EventUnit.trigger; it has no input or value ports (VS 1.9).
  if (sourceNode?.$type === "Unity.VisualScripting.Start" && (type !== "control" || sourceKey !== "trigger")) {
    errors.push(`Start output '${sourceKey}' is invalid; use the control output 'trigger'`);
  }
  if (destinationNode?.$type === "Unity.VisualScripting.Start") {
    errors.push("Start has no input ports");
  }

  if (
    type === "control" &&
    (sourceNode?.$type === localUserStateType || destinationNode?.$type === localUserStateType)
  ) {
    errors.push(`GetLocalUserState has no control-flow ports; use only its 'Position' or 'Rotation' value outputs`);
  }
  if (type === "value" && sourceNode?.$type === localUserStateType && !["Position", "Rotation"].includes(sourceKey)) {
    errors.push(`GetLocalUserState output '${sourceKey}' is invalid; use capitalized 'Position' or 'Rotation'`);
  }
  if (type === "value" && destinationNode?.$type === localUserStateType) {
    errors.push(`GetLocalUserState has no value inputs; it only outputs 'Position' and 'Rotation'`);
  }

  if (sourceKey === "collision") {
    warnings.push(`Port name 'collision' is wrong - OnCollisionEnter outputs 'data', not 'collision'`);
  }
  if (sourceKey === "greater") {
    warnings.push(`Port name 'greater' is wrong - Greater node outputs 'comparison', not 'greater'`);
  }
}

function validateCoroutinePaths(
  nodes: Array<Record<string, unknown>>,
  connections: Array<{ conn: Record<string, unknown>; type: "control" | "value" }>,
  errors: string[]
): void {
  const nodesById = new Map<string, Record<string, unknown>>();
  const outgoing = new Map<string, string[]>();

  for (const node of nodes) {
    if (typeof node.$id === "string") {
      nodesById.set(node.$id, node);
    }
  }

  for (const { conn, type } of connections) {
    if (type !== "control") continue;
    const source = (conn.sourceUnit as Record<string, unknown> | undefined)?.$ref;
    const destination = (conn.destinationUnit as Record<string, unknown> | undefined)?.$ref;
    if (typeof source !== "string" || typeof destination !== "string") continue;
    const destinations = outgoing.get(source) || [];
    destinations.push(destination);
    outgoing.set(source, destinations);
  }

  for (const eventNode of nodes) {
    const eventId = eventNode.$id;
    const eventType = eventNode.$type;
    if (
      typeof eventId !== "string" ||
      typeof eventType !== "string" ||
      !isEventNodeType(eventType) ||
      eventNode.coroutine !== false
    ) {
      continue;
    }

    const visited = new Set<string>([eventId]);
    const pending = [...(outgoing.get(eventId) || [])];
    while (pending.length > 0) {
      const nodeId = pending.shift()!;
      if (visited.has(nodeId)) continue;
      visited.add(nodeId);

      const node = nodesById.get(nodeId);
      const nodeType = node?.$type;
      if (typeof nodeType === "string" && isCoroutineUnitType(nodeType)) {
        errors.push(
          `Event node ${eventId} (${eventType}) has 'coroutine: false' but reaches coroutine unit ` +
          `${nodeId} (${nodeType}); set 'coroutine: true'`
        );
        break;
      }

      pending.push(...(outgoing.get(nodeId) || []));
    }
  }
}

function validateSidequestNamespace(
  nodeId: string,
  nodeType: string,
  sdkProfile: SidequestSDKProfile | undefined,
  errors: string[],
  warnings: string[]
): void {
  if (!sdkProfile) return;

  const isCreatorNode = nodeType.startsWith("BS.VisualScripting.");
  const isLegacyNode = nodeType.startsWith("Banter.VisualScripting.");
  if (sdkProfile === "creator" && isLegacyNode) {
    errors.push(
      `Node ${nodeId} uses legacy type ${nodeType} in a Creator SDK project. ` +
      "Use the concrete BS.VisualScripting type for new content."
    );
  } else if (sdkProfile === "banter" && isCreatorNode) {
    errors.push(
      `Node ${nodeId} uses Creator SDK type ${nodeType} in a legacy Banter project.`
    );
  } else if (
    (sdkProfile === "none" || sdkProfile === "unknown") &&
    (isCreatorNode || isLegacyNode)
  ) {
    errors.push(
      `Node ${nodeId} uses SideQuest SDK type ${nodeType}, but no supported SDK profile was detected.`
    );
  } else if (sdkProfile === "hybrid" && isLegacyNode) {
    warnings.push(
      `Node ${nodeId} retains legacy type ${nodeType} in a hybrid project; ` +
      "preserve it unless an explicit migration is requested."
    );
  }
}

function isSidequestNodeType(type: string): boolean {
  return type.startsWith("Banter.VisualScripting.") || type.startsWith("BS.VisualScripting.");
}

function toLegacyCatalogType(type: string): string {
  return type.startsWith("BS.VisualScripting.")
    ? `Banter.VisualScripting.${type.slice("BS.VisualScripting.".length)}`
    : type;
}

function isEventNodeType(type: string): boolean {
  return EVENT_NODES.has(toLegacyCatalogType(type)) || CREATOR_VS_NODES.some(node => node.fullType === type && node.isEvent);
}

function isCoroutineUnitType(type: string): boolean {
  return COROUTINE_UNIT_TYPES.has(toLegacyCatalogType(type));
}

function validateVariables(
  variables: Record<string, unknown>,
  errors: string[],
  warnings: string[],
  sdkProfile?: SidequestSDKProfile
): void {
  const collection = variables.collection as Record<string, unknown> | undefined;
  if (collection?.$content && Array.isArray(collection.$content)) {
    for (const v of collection.$content) {
      const varData = v as Record<string, unknown>;
      if (!varData.name) {
        warnings.push("Variable missing name");
      }
      if (!varData.typeHandle) {
        warnings.push(`Variable '${varData.name}' missing typeHandle`);
        continue;
      }

      const typeHandle = varData.typeHandle as Record<string, unknown>;
      const identification = typeHandle.Identification;
      if (typeof identification !== "string" || !sdkProfile) continue;

      const isLegacyType = /(?:^|,\s*)Banter(?:\.|$)/.test(identification);
      const isCreatorType = /(?:^|,\s*)BS(?:\.|$)/.test(identification);
      if (sdkProfile === "creator" && isLegacyType) {
        errors.push(
          `Variable '${varData.name}' uses legacy type handle ${identification} in a Creator SDK project.`
        );
      } else if (sdkProfile === "banter" && isCreatorType) {
        errors.push(
          `Variable '${varData.name}' uses Creator type handle ${identification} in a legacy Banter project.`
        );
      } else if (
        (sdkProfile === "none" || sdkProfile === "unknown") &&
        (isLegacyType || isCreatorType)
      ) {
        errors.push(
          `Variable '${varData.name}' uses SideQuest SDK type handle ${identification}, ` +
          "but no supported SDK profile was detected."
        );
      } else if (sdkProfile === "hybrid" && isLegacyType) {
        warnings.push(
          `Variable '${varData.name}' retains legacy type handle ${identification} in a hybrid project.`
        );
      }
    }
  }
}
