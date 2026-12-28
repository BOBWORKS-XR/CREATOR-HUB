'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const t = require('./public020-input.cjs');
const native = require('./public020-native.cjs');
const evidence = require('./public020-evidence.cjs');
const {baseline, target} = t.binding;
const clone = structuredClone;

test('exact product, stable and 15 resource inventories, not just version strings', () => {
  t.validateBinding();
  assert.equal(target.source.commit, 'a023075fb63903cdb9f5631716ed6eaae3636e71');
  assert.equal(baseline.releaseId,459784740);
  assert.notEqual(t.TAG_COMMIT,target.source.commit);
  assert.equal(target.manifest.modules.mcp.version,'2.7.12');
  for (const role of ['baseline','target']) {
    const {modules,managedRouting} = t.binding[role].manifest;
    assert.equal(Object.keys({...modules.setup.files,...modules.mcp.files,...managedRouting.files}).length,15);
    for (const key of ['source','version','executable','installer','manifest','generation','latest','descriptor','descriptorSignature']) {
      const bad = clone(t.binding);
      bad[role][key] = null;
      assert.throws(() => t.validateBuilds(bad));
    }
  }
});
test('all receipt digests are present, pinned separately, and mandatory', () => {
  const pins = {
    stageReceiptSha256:'f48019f2f7fce3877667ee132a0c367819a3511e5cd5c53f2d9f33c47e1df47d',
    readbackSha256:'198f43607748d5b47cd40e80feeccd2be8047ac63cc0445aace7d4f2a1028fe9',
    verificationReceiptSha256:'24f5041cad883b2cdc294418639dbacae2f0e03d5a43b59c6fa2fe0c97b5d9af'
  };
  for (const [key, sha] of Object.entries(pins)) {
    assert.equal(t.release[key],sha);
    const missing = clone(t.release); delete missing[key];
    assert.throws(() => t.validateBinding(missing));
    assert.throws(() => t.validateBinding({...missing,[key]:'0'.repeat(64)}));
  }
});
test('reject draft, stable, wrong release, changed tag, duplicate ID and repacked manifest', () => {
  const r = t.release;
  for (const delta of [{draft:true},{prerelease:false},{tag:'v0.1.28'},{releaseId:500637162},
    {tagCommit:target.source.commit},{assetIds:{...r.assetIds,'latest.json':r.assetIds[t.ASSET]}},
    {latest:baseline.latest}]) assert.throws(() => t.validateBinding({...r,...delta}));
});
test('only the exact lightweight association ref qualifies', () => {
  const ref = {ref:'refs/tags/v0.2.0',object:{type:'commit',sha:t.TAG_COMMIT}};
  const check = obj => t.checkTag(Buffer.from(JSON.stringify(obj)),t.TAG_COMMIT);
  check(ref);
  assert.throws(() => check({...ref,object:{type:'tag',sha:t.TAG_COMMIT}}));
  assert.throws(() => check({...ref,object:{type:'commit',sha:target.source.commit}}));
});
test('public assets require uploaded state, ID, digest, length and canonical URL', () => {
  const p = t.validateBinding();
  for (const [name,pin] of Object.entries(p.assets)) {
    const row = {name,id:pin.id,size:pin.size,digest:'sha256:'+pin.sha256,state:'uploaded',
      browser_download_url:t.url('0.2.0',name)};
    const check = rows => t.checkAsset(rows,name,pin,'0.2.0');
    check([row]);
    for (const key of Object.keys(row)) assert.throws(() => check([{...row,[key]:null}]));
    assert.throws(() => check([row,row]));
  }
});
test('no alternative URLs or unbounded release inputs', async () => {
  assert.equal(t.FEED,'https://api.github.com/repos/BOBWORKS-XR/CREATOR-HUB/releases?per_page=10');
  await assert.rejects(t.publicBytes(t.FEED+'&page=2',4));
  await assert.rejects(t.publicBytes(t.url('0.2.0',t.BASELINE_ASSET),4));
  assert.throws(() => t.checkRelease(Buffer.alloc(256*1024+1)),/limit/);
  assert.throws(() => t.checkLatest(Buffer.from('{}')));
});
function environment(lane) {
  const [tool,restore] = t.CASES[lane];
  const sha = 'a'.repeat(40);
  return {GITHUB_ACTIONS:'true', RUNNER_ENVIRONMENT:'github-hosted', RUNNER_OS:'Windows', RUNNER_ARCH:'X64',
    GITHUB_REPOSITORY:'BOBWORKS-XR/CREATOR-HUB', GITHUB_REPOSITORY_ID:'1364807512', GITHUB_EVENT_NAME:'workflow_dispatch',
    GITHUB_JOB:'acceptance', GITHUB_RUN_ATTEMPT:'1', GITHUB_REF:'refs/heads/'+t.BRANCH, GITHUB_SHA:sha,
    GITHUB_WORKFLOW_REF:'BOBWORKS-XR/CREATOR-HUB/.github/workflows/self-update-acceptance.yml@refs/heads/'+t.BRANCH,
    GITHUB_WORKFLOW_SHA:sha, EXPECTED_HARNESS_COMMIT:sha, EXPECTED_TAG_COMMIT:t.TAG_COMMIT,
    CREATOR_PUBLIC_BINDING_SHA256:t.bindingSha256, CREATOR_OUTGOING_CASE:lane,
    CREATOR_OUTGOING_LAST_TOOL:tool, CREATOR_OUTGOING_RESTORE:restore};
}
for (const lane of Object.keys(t.CASES)) test('host, pins and preview opt-in: '+lane, async () => {
  const env = environment(lane);
  const admit = e => t.assertHost(e,'win32','acceptance');
  admit(env);
  for (const key of [...Object.keys(env),'HTTPS_PROXY','GH_TOKEN','CREATOR_SELF_UPDATE_LAB_CONFIG','NODE_OPTIONS'])
    assert.throws(() => admit({...env,[key]:'invalid'}),key);
  const restore = env.CREATOR_OUTGOING_RESTORE === 'true';
  const prefs = {schemaVersion:1,preview:true,autoDownload:false,restoreHostedViews:restore};
  native.assertSavedPreferences(prefs,restore);
  for (const key of ['preview','autoDownload','restoreHostedViews'])
    assert.throws(() => native.assertSavedPreferences({...prefs,[key]:!prefs[key]},restore));
  const settings = require('./sdk-retention-023.cjs');
  const current = settings.settings(env.CREATOR_OUTGOING_LAST_TOOL,restore);
  assert.throws(() => settings.verify(env.CREATOR_OUTGOING_LAST_TOOL,restore,current,current));
});
test('public config is not interchangeable with another source or descriptor', () => {
  const c=t.configFor();
  t.assertBound(c);
  assert.throws(() => t.assertBound({...c,sourceCommit:t.TAG_COMMIT}));
  assert.throws(() => t.assertBound({...c,runtime:{...c.runtime,targetDescriptor:c.runtime.baselineDescriptor}}));
  assert.throws(() => t.assertHost({},'win32','acceptance'));
  assert.throws(() => evidence.checkReport({kind:'private'},'mcp-restore'));
});
test('automatic restart requires kernel identity, later start for a reused PID, exact PE and one resource probe', async () => {
  const hub='C:/Fixture/creator-hub.exe', row={pid:4,image:hub,startTicks:'101',kernelIdentityVerified:true};
  let probes = 0;
  const observe = overrides => native.observeAutomaticSuccessor({hub,previousPid:4,previousStartTicks:'100',
    expectedSha256:target.executable.sha256,hashFile:()=>target.executable.sha256,
    inventory:()=>[row],peVersion:v=>v,wait:f=>f(),onObserved:()=>{},verifyResources:()=>{probes++;},...overrides});
  await observe({});
  for (const change of [{previousStartTicks:'101'},{inventory:()=>[row,row]},{inventory:()=>[{...row,kernelIdentityVerified:false}]},
    {hashFile:()=>baseline.executable.sha256},{peVersion:()=>[0,1,28,0]}]) await assert.rejects(observe(change));
  assert.equal(probes,1);
});
test('restore only accepts the reviewed tool and direct target', () => {
  const hub='C:/Fixture/creator-hub.exe';
  const ticket={schemaVersion:1,fromVersion:'0.1.28',toVersion:'0.2.0',views:[{app:'setup',direct:true,bundled:true,path:hub}]};
  native.assertTicket(ticket,'setup',hub);
  assert.throws(()=>native.assertTicket(ticket,'mcp',hub));
  assert.throws(()=>native.assertTicket({...ticket,toVersion:'0.1.28'},'setup',hub));
});
test('same command, distinct generations; reject AppData fallback and unrelated child', () => {
  const profile={home:'C:/Runner',local:'C:/Runner/AppData/Local'};
  const rows=(v,pid)=> {
    const r=t.managedLocations(profile.local,v,profile.home);
    const kernel={startTicks:'8',kernelIdentityVerified:true};
    return [{...kernel,pid,image:r.command},{...kernel,pid:pid+1,parentPid:pid,image:path.join(r.payload,'mcp/server/runtime/node.exe')}];
  };
  const old=rows('0.1.28',1), fresh=rows('0.2.0',3);
  assert.equal(old[0].image,fresh[0].image);
  t.assertFreshConnection(old,fresh,profile);
  assert.throws(()=>t.assertFreshConnection(old,rows('0.1.28',3),profile));
  assert.throws(()=>t.assertFreshConnection(old,fresh,{local:profile.local}));
  fresh[1].parentPid=1;
  assert.throws(()=>t.assertFreshConnection(old,fresh,profile));
});
test('debug listener must be loopback and owned by this process tree', () => {
  const image='C:/Runner/creator-hub.exe';
  const check=owner=>native.assertOwnedDebugging({processes:[{ProcessId:1,ExecutablePath:image},{ProcessId:2,ParentProcessId:1}],
    listeners:[{OwningProcess:owner,LocalAddress:'127.0.0.1'}]},1,image);
  check(2);assert.throws(()=>check(3));
});
test('native order: admission, baseline only, opt-in, Cancel, approve, automatic then ordinary', () => {
  const s=fs.readFileSync(path.join(__dirname,'public020-native.cjs'),'utf8').split('async function main()')[1];
  let at=-1;
  for(const key of ['target.assertAdmission()', 'target.loadContract(config)', 'execFileSync(installer',
    'preview:false', "await connect('0.1.28')", 'report.cleanBeforeOptIn = true', 'await setUpdatePreferences(',
    "locator('#check-updates').click()", "button('Not now')", 'report.cancelWithoutDownload = true',
    "button('Update Hub')", 'await observeAutomaticSuccessor(', 'report.appDownloadSha256 = hashFile(download)',
    "await probe('automatic'", "native('close')", 'child = spawn(hub', "await probe('normal'"]) {
    at=s.indexOf(key,at+1); assert.ok(at>=0,key);
  }
  assert.equal(s.match(/execFileSync\(installer/g).length,1);
  assert.doesNotMatch(s,/CREATOR_SELF_UPDATE_LAB|setOffline\(|startLab|proxy-server|\.route\(/);
});
