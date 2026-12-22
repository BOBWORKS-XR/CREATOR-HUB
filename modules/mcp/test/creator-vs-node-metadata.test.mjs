import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSourceModule } from './source-module-loader.mjs';

const { CREATOR_VS_NODES, CREATOR_VS_NODE_INDEX, creatorNodeMetadata, inspectCreatorCatalogPort } =
  await loadSourceModule('../src/resources/creator-vs-nodes.ts');
const { searchSourceAwareSidequestVSNodes: search, SIDEQUEST_NODE_RESPONSE_MAX_BYTES } =
  await loadSourceModule('../src/tools/search-sidequest-vs-nodes.ts');
const creator = { source: 'creator', revision: CREATOR_VS_NODE_INDEX.revision };

function lookup(query) {
  const result = search({ source: 'creator', query, limit: 1 });
  assert.equal(result.nodes[0]?.name, query);
  return result.nodes[0];
}

test('declared port coverage separates missing types, unresolved defaults and absent inline defaults', () => {
  let affectedNodes = 0, affectedInputs = 0;
  for (const raw of CREATOR_VS_NODES) {
    const node = lookup(raw.name);
    const inputs = raw.ports.filter(p => p.kind === 'ValueInput');
    const gaps = inputs.filter(p => !p.valueType || p.default.status === 'unresolved');
    assert.deepEqual(node.unresolvedPorts, raw.unresolvedPorts);
    assert.deepEqual(node.metadataCoverage, {
      unresolvedDeclarations: raw.unresolvedPorts.length,
      unresolvedInputTypes: inputs.filter(p => !p.valueType).length,
      unresolvedOutputTypes: raw.ports.filter(p => p.kind === 'ValueOutput' && !p.valueType).length,
      unresolvedInputDefaults: inputs.filter(p => p.default.status === 'unresolved').length,
      inputsWithoutInlineDefault: inputs.filter(p => p.default.status === 'not-declared-inline').length,
    }, raw.name);
    if (!raw.unresolvedPorts.length && gaps.length) {
      affectedNodes++;
      affectedInputs += gaps.length;
    }
  }
  assert.deepEqual([affectedNodes, affectedInputs], [126, 306]);
});

test('SendHapticImpulse search and exact inspection retain source gaps alongside unverified hints', () => {
  const node = lookup('SendHapticImpulse');
  const raw = CREATOR_VS_NODES.find(n => n.fullType === node.fullType);
  assert.deepEqual(node.unresolvedPorts, []);
  assert.deepEqual(node.metadataCoverage, { unresolvedDeclarations: 0, unresolvedInputTypes: 3,
    unresolvedOutputTypes: 0, unresolvedInputDefaults: 3, inputsWithoutInlineDefault: 0 });
  for (const [key, line, expression, hint] of [
    ['Amplitude', 70, '0.5f', { basis: 'inline-float-literal', valueType: 'float', defaultValue: 0.5 }],
    ['Duration', 71, '0.1f', { basis: 'inline-float-literal', valueType: 'float', defaultValue: 0.1 }],
    ['Hand', 72, 'XRNode.RightHand', { basis: 'inline-symbol', valueType: 'XRNode', defaultSymbol: 'XRNode.RightHand' }],
  ]) {
    const port = node.ports.find(p => p.key === key);
    assert.equal(port.line, line);
    assert.equal(port.valueType, null);
    assert.equal(port.typeStatus, 'not-resolved');
    assert.deepEqual(port.default, { status: 'unresolved', expression });
    assert.deepEqual(port.inference, { status: 'inferred', verified: false, ...hint });
    assert.equal(raw.ports.find(p => p.key === key).inference, undefined);
    const args = { ...creator, fullType: node.fullType, kind: 'ValueInput', key };
    const inspected = inspectCreatorCatalogPort(args);
    assert.equal(inspected.success, true);
    assert.equal(inspected.runtimeVerified, false);
    assert.equal(inspected.revision, creator.revision);
    assert.deepEqual(inspected.evidence, raw.source);
    assert.deepEqual(inspected.port, port);
    assert.deepEqual(inspected.metadataCoverage, node.metadataCoverage);
    assert.deepEqual(inspected.unresolvedPorts, []);
    assert.equal(inspectCreatorCatalogPort({ ...args, revision: '0'.repeat(40) }).success, false);
  }
});

test('known empty or zero defaults are neither unresolved values nor absent keys', () => {
  const raw = CREATOR_VS_NODES.find(node => node.name === 'SendHapticImpulse');
  const amplitude = raw.ports.find(p => p.key === 'Amplitude');
  for (const value of [false, 0, '', null]) {
    const port = { ...amplitude, default: { status: 'literal', expression: JSON.stringify(value), value } };
    const metadata = creatorNodeMetadata({ ...raw, ports: [port] });
    assert.equal(metadata.metadataCoverage.unresolvedInputDefaults, 0);
    assert.equal(metadata.ports[0].default.value, value);
    assert.equal(metadata.ports[0].inference, undefined);
  }
  const args = { ...creator, fullType: raw.fullType, kind: 'ValueInput' };
  assert.equal(inspectCreatorCatalogPort({ ...args, key: 'Amplitude' }).port.default.status, 'unresolved');
  assert.equal(inspectCreatorCatalogPort({ ...args, key: 'Absent' }).success, false);
});

test('dynamic declarations and unknown expressions do not become resolved metadata', () => {
  const dynamic = lookup('OnGlobalEvent');
  const args = { ...creator, fullType: dynamic.fullType };
  for (const [kind, key, success] of [['ValueInput', 'name', true], ['ValueOutput', 'argument_0', false]]) {
    const result = inspectCreatorCatalogPort({ ...args, kind, key });
    assert.equal(result.success, success);
    assert.equal(result.runtimeVerified, false);
    assert.deepEqual(result.unresolvedPorts, dynamic.unresolvedPorts);
    assert.deepEqual(result.metadataCoverage, dynamic.metadataCoverage);
    assert.equal(result.metadataCoverage.unresolvedDeclarations, 1);
    assert.equal(result.metadataCoverage.unresolvedInputTypes, 1);
    assert.equal(result.metadataCoverage.unresolvedInputDefaults, 0);
  }
  const unknown = lookup('SelfCast').ports.find(p => p.default?.expression === 'ContentHolder.MaxCastDistance');
  assert.equal(unknown.inference, undefined);
  assert.equal(unknown.valueType, null);
  assert.equal(unknown.default.status, 'unresolved');
  assert.ok(lookup('TriggerUnityEventTyped').ports.every(p => !p.inference));
  assert.ok(search({ source: 'legacy', query: 'OnClick' }).nodes.every(n => !n.metadataCoverage));
});

test('hints fail closed on changed symbol evidence, competing defaults and ambiguous inputs', () => {
  const node = CREATOR_VS_NODES.find(n => n.name === 'SendHapticImpulse');
  const hand = node.ports.find(p => p.key === 'Hand');
  const amplitude = node.ports.find(p => p.key === 'Amplitude');
  const withExpression = expression => ({ ...amplitude, default: { status: 'unresolved', expression } });
  for (const fixture of [
    { ports: [hand], source: { ...node.source, sha256: '0'.repeat(64) } },
    { ports: [amplitude], defaultAssignments: [{ field: amplitude.field, value: { status: 'unresolved' } }] },
    { ports: [withExpression('Compute(0.5f)')] },
    { ports: [withExpression('0.5f + offset')] },
    { ports: [withExpression('9'.repeat(50) + 'f')] },
    { ports: [amplitude, withExpression('0.1f')] },
  ]) {
    assert.deepEqual(creatorNodeMetadata({ ...node, ...fixture }).ports, fixture.ports);
  }
});

test('wire budget includes metadata and inference, including oversized inspection evidence', () => {
  const result = search({ source: 'creator', query: 'BS', limit: 25 });
  assert.equal(result.truncated, true);
  assert.equal(result.count, result.nodes.length);
  assert.ok(result.nodes.length > 0 && result.nodes.every(n => n.metadataCoverage));
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= SIDEQUEST_NODE_RESPONSE_MAX_BYTES);

  // Only the in-memory resource module sees this synthetic oversized declaration.
  const node = CREATOR_VS_NODES.find(n => n.name === 'SendHapticImpulse');
  const fullType = 'BS.VisualScripting.OversizeFixture';
  const oversized = '\u20ac'.repeat(SIDEQUEST_NODE_RESPONSE_MAX_BYTES / 2);
  CREATOR_VS_NODES.push({ ...node, fullType, unresolvedPorts: [{ method: 'ValueInput', line: 1, keyExpression: oversized }] });
  try {
    for (const key of ['Amplitude', 'missing']) {
      const inspected = inspectCreatorCatalogPort({ ...creator, fullType, kind: 'ValueInput', key });
      assert.equal(inspected.success, false);
      assert.match(inspected.error, /budget/);
      assert.ok(Buffer.byteLength(JSON.stringify(inspected)) <= SIDEQUEST_NODE_RESPONSE_MAX_BYTES);
    }
  } finally {
    CREATOR_VS_NODES.pop();
  }
});
