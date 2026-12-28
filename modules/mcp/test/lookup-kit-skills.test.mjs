import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSourceModule } from './source-module-loader.mjs';

const { createCreatorDocsLookup, LIVE_DOCS_TTL_MS } = await loadSourceModule('../src/tools/lookup-creator-docs.ts');
const { REFERENCE_RESPONSE_MAX_BYTES } = await loadSourceModule('../src/tools/get-mcp-reference.ts');
const rev = 'a'.repeat(40);
const tags = 'https://api.github.com/repos/Guappa/AltspaceVR-Kit/tags?per_page=30';
const raw = 'https://raw.githubusercontent.com/Guappa/AltspaceVR-Kit/';
const path = 'skills/build-inventory-objects/SKILL.md';

function fixture() {
  const state = {
    requests: [], time: 10000000, revision: rev,
    index: `# Skills\n- [build-inventory-objects](${path}): Make an object.\n- [save](skills/save/SKILL.md): Save inventory progress.`,
    document: '---\nname: build-inventory-objects\nmetadata:\n  sdk-checked: "4.0.45"\n---\n# Inventory objects\n' + 'Long guide. '.repeat(400)
  };
  const lookup = createCreatorDocsLookup({ now: () => state.time, fetch: async (url, init) => {
    state.requests.push(url);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    if (state.offline) throw new Error('offline');
    if (url === tags) return Response.json(state.tags ?? [
      { name: 'v0.9.4', commit: { sha: 'b'.repeat(40) } },
      { name: 'v0.12.0-preview', commit: { sha: 'c'.repeat(40) } },
      { name: 'v0.10.1', commit: { sha: state.revision } },
    ]);
    if (url === raw + state.revision + '/llms.txt') return new Response(state.index);
    if (url === raw + state.revision + '/' + path) return new Response(state.document);
    if (url === raw + state.revision + '/skills/port-udon-behaviour/SKILL.md') return new Response('---\nname: port-udon-behaviour\n---\n# UdonSharp');
    if (url === raw + state.revision + '/skills/check-custom-avatars/SKILL.md') return new Response('---\nname: check-custom-avatars\n---\n# Avatar checks');
    if (url === raw + state.revision + '/skills/save/SKILL.md') return new Response('---\nname: save\n---\n# Save inventory progress');
    throw new Error('Unexpected request');
  } });
  return { state, lookup: args => lookup({ source: 'kit', ...args }) };
}

test('Kit searches its own stable tag index locally, not SDK aliases or every skill body', async () => {
  const { lookup, state } = fixture();
  assert.deepEqual(state.requests, []);
  const first = await lookup({ query: 'inventory objects privatephrase' });
  assert.equal(first.tag, 'v0.10.1');
  assert.equal(first.revision, rev);
  assert.equal(first.entries[0].sdkChecked, '4.0.45');
  assert.deepEqual(first.searchedPages, [path]);
  assert.deepEqual(state.requests, [tags, raw + rev + '/llms.txt', raw + rev + '/' + path]);
  assert.equal((await lookup({ query: 'unknowntopic' })).entries.length, 0);
  assert.equal(state.requests.length, 3);
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= REFERENCE_RESPONSE_MAX_BYTES);
  const entry = first.entries[0];
  const request = { path, startOffset: entry.nextOffset, contentHash: entry.contentHash, revision: rev };
  assert.ok(request.startOffset > 0);
  const second = await lookup(request);
  assert.equal(second.entries[0].cached, true);
  assert.equal(second.entries[0].startOffset, request.startOffset);
  assert.equal((await lookup({ ...request, contentHash: '0'.repeat(64) })).success, false);
  state.revision = 'd'.repeat(40);
  assert.match((await lookup({ ...request, refresh: true })).error, /revision changed/);
  assert.equal((await lookup({ path })).entries[0].cached, false);
});

test('only the formal Skills section contributes guides; prose and fenced examples are not instructions', async () => {
  const { lookup, state } = fixture();
  const example = '- [fake](skills/fake/SKILL.md): Inventory objects';
  state.index = [
    '# Kit', '## Start here', '1. Read [setup](skills/setup/SKILL.md) first.', example,
    '~~~md', '## Skills', example, '~~~', '## Skills', '### Getting started',
    state.index.slice(state.index.indexOf('\n')), '```', example, '```', '## Footer', example
  ].join('\n');
  const result = await lookup({ query: 'objects' });
  assert.equal(result.indexedPages, 2);
  assert.deepEqual(result.searchedPages, [path]);
  assert.deepEqual(state.requests, [tags, raw + rev + '/llms.txt', raw + rev + '/' + path]);
});

test('rejects ambiguous or malformed skill lists without disclosing their contents or fetching a guide', async () => {
  const item = `- [build-inventory-objects](${path}): Inventory`;
  for (const index of [
    '## Skills\n' + item + '\n## Skills\n' + item,
    '## Skills\n' + item + '\n- [bad](skills/PRIVATE_MARKER/../SKILL.md): Invalid',
    '## Skills\n' + item + '\n- [bad](https://example.invalid/SKILL.md): Example',
    '## Skills\n' + item + '\n~~~\n' + item,
    '## New section\n' + item, '## Skills\n## Elsewhere\n' + item
  ]) {
    const { state, lookup } = fixture();
    state.index = index;
    const result = await lookup({ query: 'inventory' });
    assert.equal(result.success, false);
    assert.equal(result.reason, 'index-format');
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_MARKER/);
    assert.equal(state.requests.length, 2);
  }
  const bare = fixture();
  bare.state.index = item;
  assert.equal((await bare.lookup({query: 'inventory'})).indexedPages, 1);
});

test('an incidental mention of avatars is not a custom avatar guide', async () => {
  const { state, lookup } = fixture();
  state.index = '## Skills\n- [save](skills/save/SKILL.md): Change the sky, but not player avatars.';
  const result = await lookup({ query: 'avatar' });
  assert.deepEqual(result.entries, []);
  assert.equal(result.suggestedLookup.source, 'sdk');
  assert.match(result.suggestedLookup.query, /avatar/i);
  assert.equal(state.requests.length, 2);
  state.revision = 'b'.repeat(40);
  state.index += '\n- [check-custom-avatars](skills/check-custom-avatars/SKILL.md): Check avatar setup.';
  assert.equal((await lookup({query:'avatar', refresh:true})).entries[0].title, 'check-custom-avatars');
  assert.equal((await lookup({query:'change the sky but not avatars'})).entries[0].title, 'save');
});

test('a specific Kit topic outranks an incidental mention of a common word', async () => {
  const { lookup, state } = fixture();
  state.index = [
    '## Skills',
    '- [configure-world-settings](skills/configure-world-settings/SKILL.md): Allow scripts to move players.',
    '- [port-udon-behaviour](skills/port-udon-behaviour/SKILL.md): Bring UdonSharp behaviour into a world.',
    '- [game](skills/game/SKILL.md): Create game scripts.',
  ].join('\n');
  const result = await lookup({ query: 'convert UdonSharp scripts' });
  assert.equal(result.entries[0].title, 'port-udon-behaviour');
  assert.deepEqual(state.requests.slice(2), [raw + rev + '/skills/port-udon-behaviour/SKILL.md']);
});

test('avatar setup guidance beats a generic service setup guide', async () => {
  const { lookup, state } = fixture();
  state.index = [
    '## Skills',
    '- [check-custom-avatars](skills/check-custom-avatars/SKILL.md): Check a custom avatar before upload.',
    '- [services](skills/services/SKILL.md): Follow the provider setup guide.',
    '- [save](skills/save/SKILL.md): Add custom buttons but avoid avatars.',
    '- [game](skills/game/SKILL.md): Build a table.',
  ].join('\n');
  const result = await lookup({ query: 'setup guide for my custom avatar' });
  assert.equal(result.entries?.[0]?.title, 'check-custom-avatars');
});

test('a listed but unreadable avatar guide is unavailable, not missing', async () => {
  const { lookup, state } = fixture();
  state.index = '## Skills\n- [other-avatars](skills/other-avatars/SKILL.md): Avatar setup.';
  const result = await lookup({ query: 'avatar' });
  assert.equal(result.mode, 'unavailable');
  assert.equal(result.reason, 'source-unavailable');
  assert.equal(result.suggestedLookup, undefined);
  assert.equal(state.requests.length, 3);
});

test('offline lookup returns the section that covers the reported problem', async () => {
  const lookup = createCreatorDocsLookup({ fetch: async () => { throw Error('private proxy'); } });
  for (const [query, expected] of [['avatar login tab missing', /sign in.*Avatars.*tab/i],
    ['OnClick BSPointerRange UI layer trigger collider', /BSPointerRange/]]) {
    const result = await lookup({ query });
    assert.equal(result.mode, 'offline-fallback');
    assert.equal(result.reason, 'source-unavailable');
    assert.match(result.fallback.entries[0].text, expected);
    assert.doesNotMatch(JSON.stringify(result), /private proxy/);
  }
});

test('SDK queries distinguish avatar setup from sign-in storage, and pointer reach from general physics', async () => {
  const lookup = createCreatorDocsLookup({ fetch: async url => {
    if (url.includes('/git/ref/')) return Response.json({ ref: 'refs/heads/feature/greenfield', object: { type: 'commit', sha: rev } });
    if (url.endsWith('_sidebar.md')) return new Response([
      '- [Custom Avatars](/building-in-unity/custom-avatars.md)', '- [Saving](/javascript-api/saving-data.md)',
      '- [Layers](/building-in-unity/layers.md)', '- [Physics](/settings/player-physics.md)', '- [UI](/components/ui-system.md)'
    ].join('\n'));
    return new Response('# Test\nDetails');
  }});
  for (const [query, expected] of [['avatar login tab missing', 'building-in-unity/custom-avatars.md'],
    ['OnClick BSPointerRange UI layer trigger collider', 'components/ui-system.md'],
    ['authentication token', 'javascript-api/saving-data.md']]) {
    assert.equal((await lookup({ query, limit: 1 })).entries[0].path, expected, query);
  }
});

test('Kit has no caller-controlled origins, arbitrary files, malformed guide or unindexed path fallback', async () => {
  const { lookup, state } = fixture();
  for (const args of [{ source: 'other', query: 'test' }, { path: 'skills/../SKILL.md' },
    { path: 'https://example.invalid' }, { path: 'scripts/install.mjs' }, { path, startOffset: 4 }]) {
    assert.equal((await lookup(args)).success, false);
  }
  assert.deepEqual(state.requests, []);
  assert.equal((await lookup({ path: 'skills/other/SKILL.md' })).success, false);
  assert.equal(state.requests.length, 2);
  state.document = '---\nname: unrelated\n---\n# Other';
  assert.equal((await lookup({ path })).success, false);
  for (const index of [state.index + '\n' + state.index, '- [other](skills/../../secret): test', '# Empty',
    state.index + '\n- [other](./skills/other/SKILL.md): Another skill']) {
    const invalid = fixture();
    invalid.state.index = index;
    assert.equal((await invalid.lookup({ query: 'other' })).success, false);
    assert.equal(invalid.state.requests.length, 2);
  }
  for (const sha of ['../main', rev.slice(1)]) {
    const invalid = fixture();
    invalid.state.tags = [{ name: 'v1.0.0', commit: { sha } }];
    assert.equal((await invalid.lookup({ path })).success, false);
    assert.deepEqual(invalid.state.requests, [tags]);
  }
});

test('offline Kit results are clearly stale, session-only and never mixed into SDK or pinned searches', async () => {
  const { lookup, state } = fixture();
  const first = await lookup({ path });
  state.offline = true;
  state.time += LIVE_DOCS_TTL_MS;
  const stale = await lookup({ path });
  assert.equal(stale.mode, 'session-cache');
  assert.match(stale.warning, /out of date/);
  assert.equal(stale.checkedAt, first.checkedAt);
  assert.equal(stale.entries[0].contentHash, first.entries[0].contentHash);
  assert.equal((await lookup({ path, revision: rev })).mode, 'unavailable');
  assert.equal((await lookup({ query: 'save inventory' })).entries[0].path, path);
  assert.equal((await lookup({ query: 'save' })).mode, 'unavailable');
  assert.equal((await lookup({ source: 'sdk', query: 'inventory' })).mode, 'offline-fallback');
  const fresh = fixture();
  fresh.state.offline = true;
  assert.equal((await fresh.lookup({ path })).mode, 'unavailable');
});

test('a failed refresh stays stale until a successful recheck, even inside the cache lifetime', async () => {
  const { lookup, state } = fixture();
  await lookup({ path });
  const originalIndex = state.index;
  state.revision = 'b'.repeat(40);
  state.index = 'Unexpected format';
  assert.equal((await lookup({ path, refresh: true })).mode, 'session-cache');
  assert.equal((await lookup({ path })).mode, 'session-cache');
  assert.equal((await lookup({ query: 'save' })).mode, 'unavailable');
  state.index = originalIndex;
  const current = await lookup({ query: 'inventory progress' });
  assert.equal(current.mode, 'live');
  assert.equal(current.revision, state.revision);
  assert.equal(current.entries[0].title, 'save');
});

test('neither lookup exposes malformed remote payloads or transport exception details', async () => {
  for (const source of ['sdk', 'kit']) {
    for (const fetch of [async () => new Response('PRIVATE_MARKER'), async () => { throw Error('PRIVATE_MARKER'); }]) {
      const result = await createCreatorDocsLookup({ fetch })({ source, query: 'inventory' });
      assert.equal(result.success, false);
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE_MARKER/);
    }
  }
});
