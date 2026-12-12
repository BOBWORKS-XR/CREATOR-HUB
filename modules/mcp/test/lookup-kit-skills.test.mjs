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
