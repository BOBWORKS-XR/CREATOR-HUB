'use strict';
// Public-only input and receipt boundary. No private transport or updater substitution.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const resources = require('./public020-resources.cjs');
const binding = require('./fixtures/public020-builds.json');
const { inspectFeed } = require('./check-release-feed.cjs');
const semver = require('semver');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const KIND = 'public-028-to-0200';
const ASSET = 'Creator.Hub_0.2.0_x64-setup.exe';
const BASELINE_ASSET = 'Creator.Hub_0.1.28_x64-setup.exe';
const NAMES = [ASSET, 'creator-hub-windows-x86_64.json', 'creator-hub-windows-x86_64.json.minisig', 'latest.json'];
const FEED = 'https://api.github.com/repos/BOBWORKS-XR/CREATOR-HUB/releases?per_page=10';
const TAG = 'https://api.github.com/repos/BOBWORKS-XR/CREATOR-HUB/git/ref/tags/v0.2.0';
const BRANCH = 'accept/windows-public-028-0200';
const WORKFLOW = 'self-update-acceptance.yml';
const releaseBytes = fs.readFileSync(path.join(__dirname, 'fixtures/public020-release.json'));
const release = JSON.parse(releaseBytes);
const { stageReceiptSha256: STAGE_SHA256, tagCommit: TAG_COMMIT } = release;
const CASES = { 'mcp-restore': ['mcp', 'true'], 'setup-restore': ['setup', 'true'], 'setup-no-restore': ['setup', 'false'] };
const bindingSha256 = hash(releaseBytes);
const url = (version, name) => `https://github.com/BOBWORKS-XR/CREATOR-HUB/releases/download/v${version}/${name}`;
function validateBuilds(value = binding) {
  assert.equal(hash(JSON.stringify(value)), '0b3c332306a84b91dfcfb397a1d64eab350d45721dda6250c4957d2eb3f58bef',
    'Exact 0.1.28 and Candidate I build identities required');
  for (const item of [value.baseline, value.target]) {
    const { executable, version, files } = item.manifest.modules.mcp;
    assert.equal(item.generation, hash(JSON.stringify({executable, version,
      files: Object.fromEntries(Object.keys(files).sort().map(key => [key, files[key]]))})));
  }
}
function validateBinding(value = release) {
  validateBuilds();
  assert.equal(bindingSha256, '3bd6f138e86d5656819c2ca3b2fe614bd10f6d782760699f03c3c47debe5eaff',
    'Exact final public readback binding required');
  assert.deepEqual(value, JSON.parse(releaseBytes));
  assert.equal(value.releaseId, 501046733);
  assert.equal(value.tagCommit, '525bf11a925ebf7fa024bb758b1e078cf409b843');
  assert.equal(value.tag, 'v0.2.0');
  assert.equal(value.draft, false);
  assert.equal(value.prerelease, true);
  for (const key of ['stageReceiptSha256','readbackSha256','verificationReceiptSha256'])
    assert.match(value[key], /^[0-9a-f]{64}$/, key);
  assert.equal(new Set([value.stageReceiptSha256, value.readbackSha256, value.verificationReceiptSha256]).size, 3);
  assert.equal(value.verificationReceiptSha256, binding.target.verificationReceiptSha256);
  assert.deepEqual(value.latest, binding.target.latest);
  assert.deepEqual(Object.keys(value.assetIds).sort(), [...NAMES].sort());
  const ids = new Set([binding.baseline.assetId]);
  const { installer, descriptor, descriptorSignature } = binding.target;
  const assets = {};
  for (const [i, name] of NAMES.entries()) {
    const assetId = value.assetIds[name];
    assert.ok(Number.isSafeInteger(assetId) && assetId > 0 && !ids.has(assetId), 'Missing or duplicate public asset ID');
    ids.add(assetId);
    const {bytes, sha256} = [installer, descriptor, descriptorSignature, value.latest][i];
    assets[name] = {id: assetId, size: bytes, sha256};
  }
  return {...value, assets};
}
function assertHost(env, platform, job) {
  assert.equal(platform, 'win32'); validateBinding();
  assert.ok(['preflight', 'acceptance'].includes(job));
  for (const [key, expected] of Object.entries({ GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_OS: 'Windows', RUNNER_ARCH: 'X64', GITHUB_REPOSITORY: 'BOBWORKS-XR/CREATOR-HUB',
    GITHUB_REPOSITORY_ID: '1364807512', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_JOB: job,
    GITHUB_RUN_ATTEMPT: '1', GITHUB_REF: `refs/heads/${BRANCH}`,
    GITHUB_WORKFLOW_REF: `BOBWORKS-XR/CREATOR-HUB/.github/workflows/${WORKFLOW}@refs/heads/${BRANCH}` })) assert.equal(env[key], expected, key);
  assert.match(env.GITHUB_SHA || '', /^[a-f0-9]{40}$/); assert.equal(env.EXPECTED_HARNESS_COMMIT, env.GITHUB_SHA);
  assert.equal(env.EXPECTED_TAG_COMMIT, TAG_COMMIT, 'Exact tag gate commit required');
  assert.equal(env.CREATOR_PUBLIC_BINDING_SHA256, bindingSha256);
  assert.equal(env.GITHUB_WORKFLOW_SHA, env.GITHUB_SHA);
  if (job === 'acceptance') {
    assert.ok(Object.hasOwn(CASES, env.CREATOR_OUTGOING_CASE));
    assert.deepEqual([env.CREATOR_OUTGOING_LAST_TOOL, env.CREATOR_OUTGOING_RESTORE], CASES[env.CREATOR_OUTGOING_CASE]);
  }
  for (const [key, value] of Object.entries(env)) if (/^(?:webview2_additional_browser_arguments|node_path|https?_proxy|all_proxy|no_proxy|node_options|node_use_env_proxy|node_tls_reject_unauthorized|node_extra_ca_certs|ssl_cert_file|ssl_cert_dir|curl_ca_bundle|requests_ca_bundle|gh_token|github_token|creator_.*(?:lab|fixture|migrated|incoming|outgoing_config|outgoing_review).*)$/i.test(key)) {
    assert.ok(value === undefined || value === '', `Public transport refuses ${key}`);
  }
}
function assertAdmission() {
  assertHost(process.env, process.platform, 'acceptance');
}
function checkAsset(assets, name, pin, version) {
  const rows = assets.filter(a => a.name === name);
  assert.equal(rows.length, 1, name);
  const [a] = rows;
  assert.equal(a.id, pin.id); assert.equal(a.size, pin.size);
  assert.equal(a.digest, `sha256:${pin.sha256}`);
  assert.equal(a.state, 'uploaded');
  assert.equal(a.browser_download_url, url(version, name));
}
function checkRelease(bytes) {
  const p = validateBinding(), summary = inspectFeed(bytes, '0.2.0');
  assert.equal(summary.previousStable, '0.1.28');
  assert.ok(summary.headroom>=4096,'Public feed must retain publication headroom');
  const releases = JSON.parse(bytes), selected = releases.filter(r => r.tag_name === p.tag);
  const stable = releases.filter(r => !r.draft && !r.prerelease)
    .map(r => String(r.tag_name).replace(/^v/, '')).filter(v => semver.valid(v) && !semver.prerelease(v)).sort(semver.rcompare);
  assert.equal(stable[0], '0.1.28', 'Only the exact newest public stable is admitted');
  assert.ok(!releases.some(x=>!x.draft && /^v/.test(x.tag_name) && semver.valid(x.tag_name.slice(1)) && semver.gt(x.tag_name.slice(1),'0.2.0')));
  assert.equal(selected.length, 1);
  const [r] = selected;
  assert.equal(r.id, p.releaseId); assert.equal(r.draft, false); assert.equal(r.prerelease, true);
  assert.ok(Date.parse(r.published_at) > 0);
  assert.equal(r.target_commitish, binding.target.source.commit);
  assert.equal(r.assets.length, NAMES.length);
  for (const name of NAMES) checkAsset(r.assets, name, p.assets[name], '0.2.0');
  const old = releases.filter(r => r.tag_name === 'v0.1.28'); assert.equal(old.length, 1);
  assert.equal(old[0].id, binding.baseline.releaseId); assert.equal(old[0].draft, false); assert.equal(old[0].prerelease, false);
  assert.equal(old[0].target_commitish, binding.baseline.source.commit);
  checkAsset(old[0].assets, BASELINE_ASSET, {id:binding.baseline.assetId,
    size:binding.baseline.installer.bytes, sha256:binding.baseline.installer.sha256}, '0.1.28');
  return summary;
}
async function publicBytes(address, max) {
  assert.ok(address === FEED || address === TAG || address === url('0.1.28', BASELINE_ASSET) || NAMES.some(n => address === url('0.2.0', n)));
  const response = await fetch(address, { headers: { 'User-Agent': 'Creator-Hub-public-acceptance/0.2.0' },
    signal: AbortSignal.timeout(max > 1048576 ? 180000 : 30000) });
  assert.equal(response.status, 200, 'Anonymous production download failed');
  const final = new URL(response.url);
  assert.ok(final.protocol === 'https:' && (response.url === address ||
    (address.startsWith('https://github.com/') && final.origin === 'https://release-assets.githubusercontent.com')));
  const parts = []; let length = 0;
  for await (const part of response.body) { length += part.length; assert.ok(length <= max); parts.push(part); }
  assert.ok(length > 0); return Buffer.concat(parts);
}
const directory = () => path.resolve('artifacts/public020-input');
function configFor(dir = directory()) {
  validateBinding();
  return { schemaVersion: 1, kind: KIND, directory: dir, sourceCommit: binding.target.source.commit,
    baseline: { version: '0.1.28', installer: binding.baseline.installer.sha256, exe: binding.baseline.executable.sha256 },
    targetVersion: '0.2.0', pins: { descriptor: binding.target.descriptor.sha256, descriptorSignature: binding.target.descriptorSignature.sha256,
      installer: binding.target.installer.sha256, executable: binding.target.executable.sha256, manifest: release.latest.sha256 },
    runtime: { baselineDescriptor: binding.baseline.manifest.managedRouting.files['routing/runtime.json'], targetDescriptor: binding.target.manifest.managedRouting.files['routing/runtime.json'] } };
}
function assertBound(config) { assert.deepEqual(config, configFor()); }
function readConfig(file) {
  assert.equal(file, path.join(directory(), 'config.json'));
  const config = JSON.parse(resources.readBounded(file, 32768)); assertBound(config); return config;
}
function checkTag(bytes, expected = process.env.EXPECTED_TAG_COMMIT) {
  assert.equal(expected, TAG_COMMIT);
  const row=JSON.parse(bytes);
  assert.equal(row.ref,'refs/tags/v0.2.0');
  assert.equal(row.object?.type,'commit');
  assert.equal(row.object.sha,expected);
}
function proofFor(bytes, tag, env = process.env) {
  checkTag(tag, env.EXPECTED_TAG_COMMIT);
  return { schemaVersion: 1, kind: KIND, harnessSource: env.GITHUB_SHA, bindingSha256,
    source: binding.target.source, releaseId: validateBinding().releaseId, tagCommit: env.EXPECTED_TAG_COMMIT,
    stageReceiptSha256: STAGE_SHA256, readbackSha256: release.readbackSha256,
    verificationReceiptSha256: release.verificationReceiptSha256,
    publicFeedUrl: FEED, publicFeedSha256: hash(bytes), publicTagSha256: hash(tag), feed: checkRelease(bytes), baseline: configFor().baseline,
    pins: configFor().pins, authenticatedDownload: false, lab: false, fixture: false };
}
function checkLatest(bytes, pin = release.latest) {
  assert.equal(hash(bytes), pin.sha256);
  assert.equal(bytes.length, pin.bytes);
  const latest = JSON.parse(bytes);
  const signature = latest.platforms['windows-x86_64'].signature;
  assert.equal(hash(signature), 'a45e15d5373b0c498acd344e7c39176183ecf4ff1cb3add2d3c1bcad718a51be');
  assert.deepEqual(latest, {version:'0.2.0', notes:latest.notes,
    platforms:{'windows-x86_64':{signature,url:url('0.2.0',ASSET)}}});
  assert.ok(typeof latest.notes === 'string' && latest.notes.trim() && Buffer.byteLength(latest.notes) <= 8192);
  assert.doesNotMatch(latest.notes, /private|not published|not release-qualified|lab-windows/i);
}
function checkSidecars(dir) {
  checkLatest(resources.readBounded(path.join(dir, 'latest.json'), 32768));
}
async function prepare() {
  assertAdmission(); const dir = directory(); assert.equal(fs.existsSync(dir), false); fs.mkdirSync(dir, { recursive: true });
  const feed = await publicBytes(FEED, 256 * 1024); checkRelease(feed);
  const tag = await publicBytes(TAG, 32768); checkTag(tag);
  fs.writeFileSync(path.join(dir, 'public-feed.json'), feed, { flag: 'wx' });
  fs.writeFileSync(path.join(dir, 'public-tag.json'), tag, { flag: 'wx' });
  const pins = { ...validateBinding().assets, [BASELINE_ASSET]: { size: binding.baseline.installer.bytes, sha256: binding.baseline.installer.sha256 } };
  for (const [name, pin] of Object.entries(pins)) {
    const bytes = await publicBytes(url(name === BASELINE_ASSET ? '0.1.28' : '0.2.0', name), pin.size);
    assert.equal(bytes.length, pin.size); assert.equal(hash(bytes), pin.sha256);
    fs.writeFileSync(path.join(dir, name), bytes, { flag: 'wx' });
  }
  checkSidecars(dir);
  fs.writeFileSync(path.join(dir, 'public-input-binding.json'), JSON.stringify(proofFor(feed, tag), null, 2), { flag: 'wx' });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(configFor(), null, 2), { flag: 'wx' });
}
function loadContract(config) {
  assertAdmission(); assertBound(config); const dir = directory();
  const bytes = resources.readBounded(path.join(dir, 'public-feed.json'), 256 * 1024);
  const tag = resources.readBounded(path.join(dir, 'public-tag.json'), 32768);
  const proof = proofFor(bytes, tag), input = resources.readBounded(path.join(dir, 'public-input-binding.json'), 32768);
  assert.deepEqual(JSON.parse(input), proof);
  for (const [name, pin] of Object.entries(validateBinding().assets)) {
    const b = resources.readBounded(path.join(dir, name), pin.size); assert.equal(b.length, pin.size); assert.equal(hash(b), pin.sha256);
  }
  resources.readHash(path.join(dir, BASELINE_ASSET), binding.baseline.installer.sha256);
  checkSidecars(dir); return { ...proof, inputBindingSha256: hash(input) };
}
module.exports = { ...resources, hash, KIND, ASSET, BASELINE_ASSET, NAMES, CASES, FEED, BRANCH, WORKFLOW, url, binding, bindingSha256,
  STAGE_SHA256, TAG_COMMIT, release, validateBuilds, checkLatest, assertHost, validateBinding, assertAdmission, checkRelease, checkAsset, checkTag, publicBytes, directory, configFor, assertBound, readConfig, proofFor, loadContract, prepare };
if (require.main === module) {
  if (process.argv[2] === 'preflight') {
    assertHost(process.env, process.platform, 'preflight');
    console.log(JSON.stringify({ releaseId: release.releaseId, stageReceiptSha256: STAGE_SHA256, bindingSha256, publicDiscovery: false }));
  } else {
    assert.equal(process.argv[2], 'prepare');
    prepare().catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
