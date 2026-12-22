import { CREATOR_VS_NODES_SNAPSHOT } from './creator-vs-nodes-snapshot.js';

export const SIDEQUEST_NODE_RESPONSE_MAX_BYTES = 32 * 1024;

export const CREATOR_VS_NODE_GUIDANCE =
  'Creator SDK Unit classes from a pinned upstream source revision, not the selected installed package. ' +
  'Run get_banter_sdk_info and compare the actual package/source before authoring. Matching version numbers alone do not prove matching source. ' +
  'Ports are source-declared Definition calls, not a complete runtime inventory: inherited, conditional, helper-created and dynamic ports need Unity inspection. ' +
  'unresolvedPorts lists unparsed keys only. metadataCoverage counts node-wide gaps before inference. Inferred hints are not verified types or defaults. ' +
  'Unknown types, keys and defaults must not be guessed. Source existence does not establish hosted runtime allowance or authorize graph changes.';

export const CREATOR_VS_NODE_INDEX = {
  source: 'creator',
  repository: CREATOR_VS_NODES_SNAPSHOT.repository,
  branch: CREATOR_VS_NODES_SNAPSHOT.branch,
  revision: CREATOR_VS_NODES_SNAPSHOT.revision,
  packageVersion: CREATOR_VS_NODES_SNAPSHOT.packageVersion,
  sourceSetSha256: CREATOR_VS_NODES_SNAPSHOT.sourceSetSha256,
  nodeCount: CREATOR_VS_NODES_SNAPSHOT.nodes.length,
  excludedClassCount: CREATOR_VS_NODES_SNAPSHOT.excludedClasses.length,
  guidance: CREATOR_VS_NODE_GUIDANCE,
  license: CREATOR_VS_NODES_SNAPSHOT.license,
};

// SDK 4.0.45 Docs/visual-scripting/overview.md, "Nodes That Do Nothing".
// Keep these searchable so an existing graph can be diagnosed, not rewritten.
const INACTIVE_NODES = new Map([
  ['OnReceiveMenuBrowserMessage', 'The menu browser event never fires. Check the supported page messaging workflow.'],
  ['GetMenuBrowserUrl', 'The menu URL is always empty. Check the page you control instead.'],
  ['OnUIKeyboardEvent', 'The graph receives no key events. Handle input in the page.'],
  ['OnCameraSnap', 'The event never fires. Check the photo API and its player-click requirement.'],
  ['SelectFile', 'No file picker opens. Use a supported asset already in the project.'],
  ['OnSelectFile', 'The file selection event never fires. Use a supported asset already in the project.'],
  ['Base64ToCDN', 'Nothing is uploaded. Use an existing supported asset.'],
  ['OnBase64CDNLink', 'The upload event never fires. Use an existing supported asset.'],
  ['SetAvatar', 'The player ignores this request. Leave avatar selection to the player.'],
]);

export const CREATOR_VS_NODES = CREATOR_VS_NODES_SNAPSHOT.nodes.map(node => {
  const reason = INACTIVE_NODES.get(node.name);
  const limitation = reason && node.fullType === `BS.VisualScripting.${node.name}`
    ? `Creator SDK 4.0.45 documents this node as inactive in the app and Play Mode. ${reason} Verify other versions separately.`
    : undefined;
  return { ...node, limitation };
});

type CreatorNode = typeof CREATOR_VS_NODES[number];
type CreatorPort = CreatorNode['ports'][number];

function inferInlineInput(node: CreatorNode, port: CreatorPort) {
  if (port.valueType !== null || port.typeStatus !== 'not-resolved' || port.default?.status !== 'unresolved') return;
  const expression = port.default.expression;
  if (!expression || node.defaultAssignments.some(a => a.field === port.field)) return;
  if (node.ports.some(other => other !== port && other.kind === port.kind && other.key === port.key)) return;

  if (/^-?\d+(?:\.\d+)?[fF]$/.test(expression)) {
    const defaultValue = Number(expression.slice(0, -1));
    const rounded = Math.fround(defaultValue);
    if (!Number.isFinite(rounded) || (rounded === 0 && /[1-9]/.test(expression))) return;
    return { status: 'inferred', verified: false, basis: 'inline-float-literal', valueType: 'float', defaultValue };
  }
  // A dotted member alone does not establish an enum. Keep this symbol tied to its source.
  if (expression === 'XRNode.RightHand' && port.key === 'Hand' && node.fullType === 'BS.VisualScripting.SendHapticImpulse' &&
      node.source.sha256 === 'ab8eeae4a6ac525f43f0b09512f2068ad86b887c895e436e9ddcca49e2e75f1e') {
    return { status: 'inferred', verified: false, basis: 'inline-symbol', valueType: 'XRNode', defaultSymbol: expression };
  }
}

// Project hints only into lookup responses, never the source used to generate or validate graphs.
export function creatorNodeMetadata(node: CreatorNode) {
  const metadataCoverage = { unresolvedDeclarations: node.unresolvedPorts.length, unresolvedInputTypes: 0,
    unresolvedOutputTypes: 0, unresolvedInputDefaults: 0, inputsWithoutInlineDefault: 0 };
  const ports = node.ports.map(port => {
    if (port.kind === 'ValueOutput' && !port.valueType) metadataCoverage.unresolvedOutputTypes++;
    if (port.kind !== 'ValueInput') return port;
    if (!port.valueType) metadataCoverage.unresolvedInputTypes++;
    if (port.default?.status === 'unresolved') metadataCoverage.unresolvedInputDefaults++;
    if (port.default?.status === 'not-declared-inline') metadataCoverage.inputsWithoutInlineDefault++;
    const inference = inferInlineInput(node, port);
    return inference ? { ...port, inference } : port;
  });
  return { metadataCoverage, ports };
}

// Reviewed complete Definition bodies; a changed source hash falls back to warnings.
// This qualifies declared ports only, never installed/hosted runtime compatibility.
const COMPLETE_PORT_CONTRACTS: Record<string, string> = {
  'BS.VisualScripting.PersistFileSet': '976e128f6cf8ce65ae3df97c3c99289556de24e7e720153274e163367444249e',
  'BS.VisualScripting.PersistFileGet': '2f4e021dc2e17bcec28e5607e699e188e0f93521b18dc2ea15a694f157c545aa',
  'BS.VisualScripting.SetSpaceStateValue': '62c47cad61858f61c8257f42b9bffaf283190a9b2a3ed671d0d52fbf527bf6c2',
};

export function hasVerifiedCompletePortContract(node: { fullType: string; source: { sha256: string } }): boolean {
  return COMPLETE_PORT_CONTRACTS[node.fullType] === node.source.sha256;
}

export function inspectCreatorCatalogPort(args: Record<string, unknown>): Record<string, unknown> {
  const allowed = new Set(['source', 'revision', 'fullType', 'kind', 'key']);
  if (Object.keys(args).some(key => !allowed.has(key)) || args.source !== 'creator' ||
      typeof args.fullType !== 'string' || typeof args.key !== 'string' ||
      !['ValueInput', 'ValueOutput', 'ControlInput', 'ControlOutput'].includes(String(args.kind))) {
    return { success: false, error: 'Specify source=creator, fullType, exact port kind and key. Unknown sources/fields are refused.' };
  }
  if (args.revision !== undefined && args.revision !== CREATOR_VS_NODE_INDEX.revision) {
    return { success: false, error: 'Catalog revision mismatch. Inspect the current source before assuming a port exists.' };
  }
  const node = CREATOR_VS_NODES.find(node => node.fullType === args.fullType);
  if (!node) return { success: false, error: 'Type is not in the reviewed Creator Unit catalog. No port assumptions were made.' };
  const { ports, metadataCoverage } = creatorNodeMetadata(node);
  const matches = ports.filter(port => port.kind === args.kind && port.key === args.key);
  const context = { source: 'creator', revision: CREATOR_VS_NODE_INDEX.revision, packageVersion: CREATOR_VS_NODE_INDEX.packageVersion,
    fullType: node.fullType, unresolvedPorts: node.unresolvedPorts, metadataCoverage, runtimeVerified: false };
  const result = matches.length === 1
    ? { ...context, success: true, limitation: node.limitation, port: matches[0], evidence: node.source, guidance: CREATOR_VS_NODE_GUIDANCE }
    : { ...context, success: false, error: 'No unambiguous declared port match. It may be inherited, dynamic or absent; inspect the actual Unity graph.' };
  if (Buffer.byteLength(JSON.stringify(result)) > SIDEQUEST_NODE_RESPONSE_MAX_BYTES) {
    return { success: false, runtimeVerified: false, error: 'Port evidence exceeds the response budget; inspect its pinned source directly.' };
  }
  return result;
}
