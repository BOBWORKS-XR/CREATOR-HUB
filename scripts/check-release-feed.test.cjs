const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { LEGACY_LIMIT, PUBLICATION_HEADROOM, RELEASE_NOT_VISIBLE, inspectFeed, inspectDraft } = require('./check-release-feed.cjs');
const descriptor = 'creator-hub-windows-x86_64.json';
const release = () => ({ tag_name: 'v0.1.3', draft: false, assets: [{ name: descriptor }, { name: `${descriptor}.minisig` }] });
const bytes = items => Buffer.from(JSON.stringify(items));
test('legacy discovery gate uses original response bytes, including release body and asset metadata', () => {
  const item = release();
  assert.equal(inspectFeed(bytes([item]), '0.1.3').release, 'v0.1.3');
  item.body = 'x'.repeat(LEGACY_LIMIT);
  assert.throws(() => inspectFeed(bytes([item]), '0.1.3'), /installed Hub limit/);
  item.body = '\u00e9'.repeat(LEGACY_LIMIT / 2);
  assert.throws(() => inspectFeed(bytes([item]), '0.1.3'), /installed Hub limit/);
});
test('gate accepts exact byte limit and refuses one more byte', () => {
  const body = bytes([release()]);
  const exact = Buffer.concat([body, Buffer.alloc(LEGACY_LIMIT - body.length, 32)]);
  assert.equal(inspectFeed(exact, '0.1.3').headroom, 0);
  assert.throws(() => inspectFeed(Buffer.concat([exact, Buffer.from(' ')]), '0.1.3'), /installed Hub limit/);
});
test('draft, missing signature and unexpected version cannot satisfy publication discovery', () => {
  assert.throws(() => inspectFeed(bytes([{ ...release(), draft: true }]), '0.1.3'), /missing/);
  assert.throws(() => inspectFeed(bytes([{ ...release(), assets: [{ name: descriptor }] }]), '0.1.3'), /missing/);
  assert.throws(() => inspectFeed(bytes([release()]), '0.1.4'), /missing/);
  assert.throws(() => inspectFeed(bytes({}), '0.1.3'), /not an array/);
});

test('only an absent public target has the release-not-visible error code', () => {
  assert.equal(typeof RELEASE_NOT_VISIBLE, 'string');
  for (const items of [[], [{ ...release(), tag_name: 'v0.1.2' }], [{ ...release(), draft: true }]]) {
    assert.throws(() => inspectFeed(bytes(items), '0.1.3'), error => error.code === RELEASE_NOT_VISIBLE);
  }
});

test('missing catalog assets, malformed feeds and size failures are not visibility delays', () => {
  for (const body of [bytes([{ ...release(), assets: [{ name: descriptor }] }]),
    bytes([{ ...release(), assets: null }]), bytes({}), Buffer.from('{'), Buffer.alloc(LEGACY_LIMIT + 1)]) {
    assert.throws(() => inspectFeed(body, '0.1.3'), error => error.code !== RELEASE_NOT_VISIBLE);
  }
});
test('self-update installation harness refuses non-disposable machines before doing work', () => {
  const result = spawnSync(process.execPath, [require.resolve('./native-self-update-smoke.cjs')], { encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: 'false' } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /restricted to a disposable GitHub-hosted Windows runner/);
});

test('self-update acceptance accepts explicit target hashes and binds the target version to the public release', () => {
  const source = require('node:fs').readFileSync(require.resolve('./native-self-update-smoke.cjs'), 'utf8');
  assert.match(source, /CREATOR_SELF_UPDATE_TARGET_VERSION/);
  assert.match(source, /CREATOR_SELF_UPDATE_INSTALLER_SHA256/);
  assert.match(source, /CREATOR_SELF_UPDATE_EXECUTABLE_SHA256/);
  assert.match(source, /usage-terms-checkbox/);
  assert.doesNotMatch(source, /0\.1\.10-rc\.1|TO_BE_PINNED/);
  const workflow = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '.github', 'workflows', 'self-update-acceptance.yml'), 'utf8');
  const input = require('./public020-input.cjs');
  const config = input.configFor();
  const job = require('playwright-core/lib/utilsBundle').yaml.parse(workflow).jobs.acceptance;
  assert.equal(job.env.CREATOR_SELF_UPDATE_TARGET_VERSION, config.targetVersion);
  assert.equal(job.env.CREATOR_SELF_UPDATE_INSTALLER_SHA256, config.pins.installer);
  assert.equal(job.env.CREATOR_SELF_UPDATE_EXECUTABLE_SHA256, config.pins.executable);
  const prepare = input.prepare.toString();
  assert.match(prepare, /await publicBytes\(url\(name === BASELINE_ASSET \? '0\.1\.28' : '0\.2\.0', name\), pin\.size\);\s*assert\.equal\(bytes\.length, pin\.size\); assert\.equal\(hash\(bytes\), pin\.sha256\);\s*fs\.writeFileSync/);
});

test('self-update workflow downloads and admits the exact baseline required by its native harness', () => {
  const source = require('node:fs').readFileSync(require.resolve('./native-self-update-smoke.cjs'), 'utf8');
  assert.match(source, /require\('\.\/self-update-baselines\.cjs'\)/);
  assert.match(source, /const from = selectBaseline\(to\.version\)/);
  assert.match(source, /assertPreviousStable\(report\.feed\.previousStable, from\)/);
  const acceptance = source.slice(source.indexOf('\n(async () => {'));
  const feedGate = acceptance.indexOf('assertPreviousStable(report.feed.previousStable, from)');
  assert.ok(feedGate >= 0 && acceptance.indexOf('const setup = spawn(installer') > feedGate);
  const workflow = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '.github', 'workflows', 'self-update-acceptance.yml'), 'utf8');
  const input = require('./public020-input.cjs');
  const baseline = input.binding.baseline;
  assert.deepEqual(input.configFor().baseline, {
    version: '0.1.28', installer: baseline.installer.sha256, exe: baseline.executable.sha256,
  });
  assert.match(input.checkRelease.toString(), /assert\.equal\(summary\.previousStable, '0\.1\.28'\)/);
  assert.match(input.prepare.toString(), /checkRelease\(feed\)[\s\S]*?\[BASELINE_ASSET\]: \{ size: binding\.baseline\.installer\.bytes, sha256: binding\.baseline\.installer\.sha256 \}/);
  assert.match(workflow, /node scripts\/public020-input\.cjs prepare\s+if \(\$LASTEXITCODE -ne 0\) \{ throw 'Public input refused' \}[\s\S]*?CREATOR_PUBLIC_UPDATE_CONFIG=[^\n]*public020-input\/config\.json[\s\S]*?run: node scripts\/public020-native\.cjs/);
});
test('draft gate accounts for full asset metadata and release notes before publication', () => {
  const current = bytes([{ ...release(), tag_name: 'v0.1.2', body: 'x'.repeat(240000) }]);
  const draft = { ...release(), draft: true, body: 'x'.repeat(24000) };
  assert.throws(() => inspectDraft(current, draft, '0.1.3'), /installed Hub limit/);
  draft.body = 'Short release notes with links to full evidence.';
  assert.ok(inspectDraft(current, draft, '0.1.3').headroom >= PUBLICATION_HEADROOM);
});
test('draft gate rejects barely-fitting updates and does not rewrite public releases', () => {
  const current = bytes([{ ...release(), tag_name: 'v0.1.2', body: 'x'.repeat(LEGACY_LIMIT - 2000) }]);
  assert.throws(() => inspectDraft(current, { ...release(), draft: true }, '0.1.3'), /publication headroom/);
  assert.throws(() => inspectDraft(bytes([release()]), { ...release(), draft: true }, '0.1.3'), /already public/);
  assert.throws(() => inspectDraft(bytes([]), release(), '0.1.3'), /unpublished draft/);
});
test('draft projection uses the same latest-ten window as installed Hub', () => {
  const current = bytes(Array.from({ length: 10 }, (_, i) => ({ ...release(), tag_name: `v0.0.${10 - i}`, body: i === 9 ? 'x'.repeat(245000) : '' })));
  const projected = inspectDraft(current, { ...release(), draft: true }, '0.1.3');
  assert.ok(projected.bytes < 5000, 'The eleventh, now-oldest release drops from the request');
  assert.equal(projected.previousStable, '0.0.10');
});
