'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const target=require('./windows-outgoing-019-target.cjs'),direct=require('./native-outgoing-direct-019.cjs'),driver=require('./windows-outgoing-019-driver.cjs');
test('exact immutable signed inputs and all three lanes are admitted',()=>{target.validateBinding();assert.deepEqual(Object.keys(target.CASES),['mcp-restore','setup-restore','setup-no-restore']);});
test('direct protocol accepts baseline and candidate but refuses wrong builds',()=>{for(const version of ['0.2.0','0.2.1'])direct.assertProtocol({version,protocol:1,integrated:true,services:{integrated:true,features:['setup','mcp']}},version);assert.throws(()=>direct.assertProtocol({version:'0.1.23'},'0.1.23'));});
test('automatic replacement checks new process and exact PE version',async()=>{const row={pid:20,image:'C:\\test\\creator-hub.exe',startTicks:'200',kernelIdentityVerified:true};let checked=false;await driver.observeAutomaticSuccessor({hub:row.image,previousPid:10,expectedSha256:'a',inventory:()=>[row],hashFile:()=> 'a',peVersion:n=>{assert.deepEqual(n,[0,2,1,0]);return[0,2,1,0];},onObserved:()=>{},verifyResources:()=>{checked=true;},wait:async fn=>fn()});assert.equal(checked,true);});
test('native host restriction rejects personal machines before operations',()=>{assert.throws(()=>target.assertHost({},'win32'));});
test('0.2.1 cannot be represented as 0.1.0 or the former target', async () => {
  const d = require('./windows-outgoing-019-driver.cjs');
  for (const wrong of [[0, 1, 0, 0], [0, 2, 0, 0]]) {
    await assert.rejects(d.observeAutomaticSuccessor({
      hub: 'fixture.exe', previousPid: 1, expectedSha256: 'fixture',
      inventory: () => [{image: 'fixture.exe', pid: 2, kernelIdentityVerified: true}],
      hashFile: () => 'fixture', peVersion: () => wrong, wait: async read => read(),
      onObserved: () => assert.fail('Unexpected successor'),
      verifyResources: () => assert.fail('Unexpected resources')
    }), /Replacement Root PE version differs/);
  }
});
test('shared command stays put; fresh sessions use the new payload',()=>{const old=target.managedLocations('C:/Local','0.2.0','C:/Home'),fresh=target.managedLocations('C:/Local','0.2.1','C:/Home');assert.equal(old.command,fresh.command);assert.equal(old.active,fresh.active);assert.notEqual(old.payload,fresh.payload);});
test('native output and restart ordering meet retained helper contracts',()=>{const runner=fs.readFileSync(path.join(__dirname,'native-missing-runner.cjs'),'utf8');assert.ok(runner.includes("'native-suite-'+Date.now()"));assert.ok(!runner.includes("'native-suite-'+caseName"));const d=fs.readFileSync(path.join(__dirname,'windows-outgoing-019-driver.cjs'),'utf8');
 const start=d.indexOf('await show(lastTool);');
 const cancel=d.indexOf("await prompt('Not now');");
 const approve=d.indexOf("await prompt('Update Hub');");
 assert(start>=0&&cancel>start&&approve>cancel);
 const selected=d.slice(start,approve);
 assert(!selected.includes('showHome('));
 assert(selected.includes('ui.clickInstall(monitor, lastTool,'));
 assert(selected.includes('proof.draft.after, proof.draft.before'));
});

test('Windows Editor lookup compares physical path spelling without equating different roots',()=>{
  assert.ok(driver.sameWindowsEditorPath('D:/Unity Editors/6000.3.21f1/Editor/Unity.exe', path.win32.join('d:/', 'Unity Editors', '6000.3.21f1', 'Editor', 'Unity.exe')));
  assert.equal(driver.sameWindowsEditorPath('D:/Unity/6000.3.21f1/Editor/Unity.exe','D:/Other/6000.3.21f1/Editor/Unity.exe'),false);
});

test('relabeling the old generation or server cannot qualify',()=>{for(const key of ['generation','manifest']) {const b=structuredClone(target.binding);b.target[key]=b.baseline[key];assert.throws(()=>target.validateBindingShape(b));}});

test('old first client cannot be rescued by a later manual connection',()=>{
  const r={phase:'automatic',view:'home',configUnchanged:true,version:'invalid',generation:target.binding.target.generation,roundTrip:true,assisted:target.binding.target.manifest.modules.mcp.version};
  assert.throws(()=>require('./unassisted.cjs').check(r,target.binding,'automatic','home',()=>{}),/wrong runtime/);
});
test('same MCP version and a valid response cannot excuse a stale runtime after either restart',()=>{
  const {baseline, target:next}=target.binding;
  assert.equal(baseline.manifest.modules.mcp.version,next.manifest.modules.mcp.version);
  assert.notEqual(baseline.generation,next.generation);
  for(const phase of ['automatic','normal']){
    const r={phase,view:'home',configUnchanged:true,version:next.manifest.modules.mcp.version,generation:baseline.generation,roundTrip:true};
    const check=()=>require('./unassisted.cjs').check(r,target.binding,phase,'home',()=>{});
    assert.throws(check,/Wrong generation/);
    r.generation=next.generation;
    check();
  }
});
test('both restarts probe before manual review; baseline consent remains',()=>{
  const d=fs.readFileSync(path.join(__dirname,'windows-outgoing-019-driver.cjs'),'utf8');
  assert.equal(d.split('await direct.prepareManagedRoute(page,').length,2);
  assert.ok(d.includes('prepareManagedRoute(page, { clientConfig, active: oldRoute.active'));
  assert.ok(d.indexOf("await probe('automatic'")>d.indexOf('await observeAutomaticSuccessor({ hub,'));
  assert.ok(d.indexOf("await probe('automatic'")<d.indexOf("if (restore && lastTool === 'mcp') await continueMcpGuide(page)"));
  assert.ok(d.indexOf("await probe('normal'")>d.indexOf('report.normalRestartRoot = rootRecord'));
});

test('SDK request evidence is collected only for this exact private workflow branch',()=>{
 const trace=require('./connect-trace-023.cjs');
 const branch='refs/heads/codex/windows-0200-44a44c5-forward-g1';
 const owner=fs.readFileSync(path.join(__dirname,'connect-owner-023.ps1'),'utf8');
 const workflow=fs.readFileSync(path.resolve(__dirname,'../.github/workflows/windows-outgoing-019.yml'),'utf8');
 const source=fs.readFileSync(path.join(__dirname,'windows-outgoing-019-target.cjs'),'utf8');
 assert(owner.includes("$env:GITHUB_REF -cne '"+branch+"'"),'PowerShell collector must reference the exact branch');
 assert(workflow.includes("github.ref == '"+branch+"'"));
 assert(source.includes("GITHUB_REF: '"+branch+"'"));
 const env={GITHUB_ACTIONS:'true', RUNNER_ENVIRONMENT:'github-hosted',RUNNER_OS:'Windows',GITHUB_REPOSITORY:'BOBWORKS-XR/CREATOR-HUB',GITHUB_REF:branch,GITHUB_JOB:'acceptance'};
 assert.equal(trace.enabled(env,'win32'),true);
 for(const wrong of [{GITHUB_REF:branch+'x'},{GITHUB_REF:'refs/heads/main'},{GITHUB_JOB:'manual'},{RUNNER_ENVIRONMENT:'self-hosted'},{GITHUB_REPOSITORY:'other/other'}])assert.equal(trace.enabled({...env,...wrong},'win32'),false);
 assert.equal(trace.enabled({},'win32'),false);
 assert.equal(trace.enabled(env,'linux'),false);
});
test('a missing or mismatched SDK trace fails the receipt even for a successful restart',()=>{
 const check=require('./sdk-registry-denial-023.cjs').verifySdkRegistryDenial;
 const res={rejectedRequestCount:1,rejectionSummary:[{kind:'connect-policy',code:null,count:1}],connectDiagnostics:[{authority:'[redacted]',headPresent:false,singleHost:true,duplicateHost:false,hostHeaderMatchesAuthority:false,sensitiveHeadersPresent:false,count:1}],connectTrace:[]};
 const p={pid:100,parentPid:80,image:'fixture.exe'},r={beforeRoot:{...p,kernelIdentityVerified:true}};
 assert.throws(()=>check(res,r));
 res.connectTrace.push({target:{kind:'dns',host:'greenfield-registry.sdq.st',port:443},hostHeaderMatchesAuthority:true,clientPort:4001,proxyPort:4002,owner:{status:'observed',processes:[p]}});
 assert.equal(check(res,r).expectedSdkRegistryDenials,1);
 res.connectTrace[0].owner.processes[0].pid=101;
 assert.throws(()=>check(res,r));
});
