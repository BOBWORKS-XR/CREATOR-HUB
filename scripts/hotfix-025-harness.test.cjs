'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const target=require('./windows-outgoing-019-target.cjs'),direct=require('./native-outgoing-direct-019.cjs'),driver=require('./windows-outgoing-019-driver.cjs');
test('exact immutable signed inputs and all three lanes are admitted',()=>{target.validateBinding();assert.deepEqual(Object.keys(target.CASES),['mcp-restore','setup-restore','setup-no-restore']);});
test('direct protocol accepts baseline and candidate but refuses wrong builds',()=>{for(const version of ['0.2.0','0.2.1'])direct.assertProtocol({version,protocol:1,integrated:true,services:{integrated:true,features:['setup','mcp']}},version);assert.throws(()=>direct.assertProtocol({version:'0.1.23'},'0.1.23'));});
test('automatic replacement checks new process and exact PE version',async()=>{const row={pid:20,image:'C:\\test\\creator-hub.exe',startTicks:'200',kernelIdentityVerified:true};let checked=false;await driver.observeAutomaticSuccessor({hub:row.image,previousPid:10,expectedSha256:'a',inventory:()=>[row],hashFile:()=> 'a',peVersion:n=>{assert.deepEqual(n,[0,2,1,0]);return[0,2,1,0];},onObserved:()=>{},verifyResources:()=>{checked=true;},wait:async fn=>fn()});assert.equal(checked,true);});
test('native host restriction rejects personal machines before operations',()=>{assert.throws(()=>target.assertHost({},'win32'));});
test('automatic successor may reuse the PID only with a verified later start',async()=>{
 const previous='639336373230936708',later='639336373230936709',hub='C:\\test\\creator-hub.exe';
 const observe=async(row,previousStartTicks)=>{
  let observed=null,checked=false;
  const refuse=()=>assert.fail('A refused successor must not be observed');
  const accepted=row.startTicks===later&&row.kernelIdentityVerified===true&&previousStartTicks===previous;
  await driver.observeAutomaticSuccessor({hub,previousPid:2000,previousStartTicks,expectedSha256:'a',inventory:()=>[row],
   hashFile:()=>'a',peVersion:expected=>expected,wait:async read=>read(),
   onObserved:accepted?record=>{observed=record;}:refuse,verifyResources:accepted?()=>{checked=true;}:refuse});
  return {observed,checked};
 };
 const row={pid:2000,parentPid:2976,image:hub,startTicks:later,kernelIdentityVerified:true};
 assert.deepEqual(await observe(row,previous),{observed:row,checked:true});
 const {startTicks,...missing}=row;
 for(const [name,candidate,ticks] of [
  ['same process',{...row,startTicks:previous},previous],
  ['earlier start',{...row,startTicks:'639336373230936707'},previous],
  ['missing start',missing,previous],
  ['numeric start',{...row,startTicks:Number(startTicks)},previous],
  ['padded start',{...row,startTicks:`0${startTicks}`},previous],
  ['unverified identity',{...row,kernelIdentityVerified:false},previous],
  ['truthy identity',{...row,kernelIdentityVerified:'true'},previous],
  ['missing previous start',row,undefined],
  ['numeric previous start',row,Number(previous)],
  ['padded previous start',row,`0${previous}`],
 ])await assert.rejects(observe(candidate,ticks),/Exactly one automatic replacement Root required/,name);
});
test('the lifecycle passes the recorded start of the old root to the successor check',()=>{
 const source=fs.readFileSync(path.join(__dirname,'windows-outgoing-019-driver.cjs'),'utf8');
 assert.match(source,/observeAutomaticSuccessor\(\{ hub, previousPid: child\.pid, previousStartTicks: report\.beforeRoot\.startTicks,/);
});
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
 const branch='refs/heads/lab/windows-0200-d7ac63b-capture-out';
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
 const p={pid:100,parentPid:80,startTicks:'639336373230936708',image:'fixture.exe'},r={beforeRoot:{...p,kernelIdentityVerified:true}};
 assert.throws(()=>check(res,r));
 res.connectTrace.push({target:{kind:'dns',host:'greenfield-registry.sdq.st',port:443},hostHeaderMatchesAuthority:true,clientPort:4001,proxyPort:4002,owner:{status:'observed',processes:[p]}});
 assert.equal(check(res,r).expectedSdkRegistryDenials,1);
 res.connectTrace[0].owner.processes[0].pid=101;
 assert.throws(()=>check(res,r));
});
const denialHosts={registry:'greenfield-registry.sdq.st',docs:'altvr.app'};
const denialReport=()=>Object.fromEntries(['beforeRoot','afterRoot','normalRestartRoot'].map((name,i)=>
 [name,{pid:100+i,parentPid:80,startTicks:String(639336373230936708n+BigInt(i)),image:`${name}.exe`,kernelIdentityVerified:true}]));
// requests: [root name, 'registry' or 'docs', number of requests]
function denialFixture(requests,report=denialReport()){
 const connectTrace=[];let port=4000;
 for(const [name,host,times] of requests)for(let i=0;i<times;i++){
  const {pid,parentPid,startTicks,image}=report[name];
  connectTrace.push({target:{kind:'dns',host:denialHosts[host],port:443},hostHeaderMatchesAuthority:true,clientPort:port++,proxyPort:3999,
   owner:{status:'observed',processes:[{pid,parentPid,startTicks,image}]}});
 }
 const common={headPresent:false,singleHost:true,duplicateHost:false,sensitiveHeadersPresent:false};
 const total=host=>connectTrace.filter(t=>t.target.host===denialHosts[host]).length;
 const connectDiagnostics=[
  {...common,authority:'[redacted]',hostHeaderMatchesAuthority:false,count:total('registry')},
  {...common,authority:'altvr.app:443',hostHeaderMatchesAuthority:true,count:total('docs')},
 ].filter(row=>row.count);
 const count=connectTrace.length;
 return {report,lifecycle:{rejectedRequestCount:count,rejectionSummary:count?[{kind:'connect-policy',code:null,count}]:[],connectDiagnostics,connectTrace}};
}
test('observed H2 docs and registry denials pass in both migration directions',()=>{
 const {verifyWithRoles,INCOMING,OUTGOING}=require('./sdk-registry-denial-023.cjs').testing;
 for(const [roles,requests,registry,docs] of [
  [INCOMING,[['beforeRoot','registry',2],['afterRoot','registry',4],['afterRoot','docs',4]],6,4],
  [OUTGOING,[['beforeRoot','registry',4],['beforeRoot','docs',4],['afterRoot','registry',2]],6,4],
  [OUTGOING,[['beforeRoot','docs',5],['beforeRoot','registry',5],['afterRoot','registry',2]],7,5],
  [INCOMING,[['beforeRoot','registry',2],['afterRoot','registry',2],['normalRestartRoot','registry',2]],6,0],
 ])for(const reverse of [false,true]){
  const {lifecycle,report}=denialFixture(requests);
  if(reverse){lifecycle.connectDiagnostics.reverse();lifecycle.connectTrace.reverse();}
  assert.deepEqual(verifyWithRoles(lifecycle,report,roles),{expectedSdkRegistryDenials:registry,expectedOfficialDocsDenials:docs,
   unexpectedDenials:0,sdkRegistryConnectionAdmitted:false,officialDocsConnectionAdmitted:false});
 }
 const empty=denialFixture([]);
 for(const roles of [INCOMING,OUTGOING])assert.doesNotThrow(()=>verifyWithRoles(empty.lifecycle,empty.report,roles));
});
test('docs requests from another version and requests above a root limit are rejected',()=>{
 const {verifyWithRoles,INCOMING,OUTGOING}=require('./sdk-registry-denial-023.cjs').testing;
 for(const [roles,requests,reason] of [
  [INCOMING,[['beforeRoot','registry',1],['beforeRoot','docs',1]],/beforeRoot exceeded its altvr\.app/],
  [OUTGOING,[['afterRoot','registry',1],['afterRoot','docs',1]],/afterRoot exceeded its altvr\.app/],
  [OUTGOING,[['normalRestartRoot','registry',1],['normalRestartRoot','docs',1]],/normalRestartRoot exceeded its altvr\.app/],
  [INCOMING,[['beforeRoot','registry',3]],/beforeRoot exceeded its greenfield/],
  [OUTGOING,[['afterRoot','registry',3]],/afterRoot exceeded its greenfield/],
  [INCOMING,[['afterRoot','registry',6]],/afterRoot exceeded its greenfield/],
  [INCOMING,[['afterRoot','registry',5],['afterRoot','docs',6]],/afterRoot exceeded its altvr\.app/],
  [INCOMING,[['afterRoot','registry',1],['afterRoot','docs',2]],/unpaired docs/],
 ]){
  const {lifecycle,report}=denialFixture(requests);
  assert.throws(()=>verifyWithRoles(lifecycle,report,roles),reason);
 }
});
test('altered denial evidence fails closed',()=>{
 const {verifyWithRoles,INCOMING}=require('./sdk-registry-denial-023.cjs').testing;
 const fixture=()=>denialFixture([['afterRoot','registry',1],['afterRoot','docs',1]]);
 const valid=fixture();assert.doesNotThrow(()=>verifyWithRoles(valid.lifecycle,valid.report,INCOMING));
 const docs=l=>l.connectDiagnostics.find(d=>d.authority==='altvr.app:443');
 for(const [name,change] of Object.entries({
  subdomain:l=>{l.connectTrace[1].target.host='www.altvr.app';},
  unityHost:l=>{l.connectTrace[1].target.host='services.api.unity.com';},
  plainHttpPort:l=>{l.connectTrace[1].target.port=80;},
  redactedTarget:l=>{l.connectTrace[1].target={kind:'redacted'};},
  hostHeader:l=>{l.connectTrace[1].hostHeaderMatchesAuthority=false;},
  unknownOwner:l=>{l.connectTrace[1].owner={status:'not-found',processes:[]};},
  childProcess:l=>{l.connectTrace[1].owner.processes[0].pid=999;},
  wrongImage:l=>{l.connectTrace[1].owner.processes[0].image='other.exe';},
  unverifiedRoot:(l,r)=>{r.afterRoot.kernelIdentityVerified=false;},
  duplicateIdentity:(l,r)=>{r.beforeRoot.pid=r.afterRoot.pid;r.beforeRoot.startTicks=r.afterRoot.startTicks;},
  missingTicks:l=>{delete l.connectTrace[1].owner.processes[0].startTicks;},
  missingTicksEverywhere:(l,r)=>{for(const t of l.connectTrace)delete t.owner.processes[0].startTicks;for(const root of Object.values(r))delete root.startTicks;},
  numericTicks:l=>{const p=l.connectTrace[1].owner.processes[0];p.startTicks=Number(p.startTicks);},
  incorrectTicks:l=>{const p=l.connectTrace[1].owner.processes[0];p.startTicks=String(BigInt(p.startTicks)+100n);},
  paddedTicks:(l,r)=>{const p=l.connectTrace[1].owner.processes[0];p.startTicks=`0${p.startTicks}`;r.afterRoot.startTicks=p.startTicks;},
  credentials:l=>{docs(l).sensitiveHeadersPresent=true;},
  diagnosticHost:l=>{docs(l).hostHeaderMatchesAuthority=false;},
  diagnosticCount:l=>{docs(l).count=2;},
  missingDiagnostic:l=>{l.connectDiagnostics.pop();},
  extraDiagnostic:l=>{l.connectDiagnostics.push({...docs(l),authority:'example.com:443'});},
  missingTrace:l=>{l.connectTrace.pop();},
  summaryCount:l=>{l.rejectionSummary[0].count=3;},
  rejectionOverflow:l=>{l.rejectionOverflow=1;},
  diagnosticOverflow:l=>{l.connectDiagnosticOverflow=1;},
  observerDiagnosticOverflow:l=>{l.connectDiagnosticsOverflow=1;},
  traceOverflow:l=>{l.connectTraceOverflow=1;},
 })){
  const {lifecycle,report}=fixture();change(lifecycle,report);
  assert.throws(()=>verifyWithRoles(lifecycle,report,INCOMING),undefined,name);
 }
});
test('denial direction is fixed in the harness and the trace holds every allowed request',()=>{
 const {verifySdkRegistryDenial,testing}=require('./sdk-registry-denial-023.cjs');
 const {INCOMING,OUTGOING,H2_ROOTS,maxDenials,verifyWithRoles}=testing;
 const other=H2_ROOTS===INCOMING?OUTGOING:INCOMING;
 const {lifecycle,report}=denialFixture([[other[0],'registry',1],[other[0],'docs',1]]);
 assert.doesNotThrow(()=>verifyWithRoles(lifecycle,report,other));
 assert.throws(()=>verifySdkRegistryDenial(lifecycle,report,other),/exceeded its altvr\.app/);
 assert.throws(()=>verifyWithRoles(lifecycle,report,['beforeRoot','afterRoot','normalRestartRoot']),/unknown harness direction/);
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'connect-trace-023.cjs'),'utf8');
 assert.equal(Number(/^const MAX = (\d+);$/m.exec(source)[1]),Math.max(maxDenials(INCOMING),maxDenials(OUTGOING)));
});
const harnessSource=name=>require('node:fs').readFileSync(require('node:path').join(__dirname,name),'utf8');
function assertOrder(source,parts){
 let at=-1;
 for(const part of parts){const next=source.indexOf(part,at+1);assert.ok(next>at,`missing or out of order: ${part}`);at=next;}
}
test('a reused PID is attributed by kernel start time and keeps each version limit',()=>{
 const {verifyWithRoles,INCOMING}=require('./sdk-registry-denial-023.cjs').testing;
 const image='C:\\fixture\\creator-hub.exe',shared={pid:2000,parentPid:2976,image,kernelIdentityVerified:true};
 const report=()=>({beforeRoot:{...shared,startTicks:'639336373230936708'},
  afterRoot:{...shared,pid:9336,startTicks:'639336373500000000'},
  normalRestartRoot:{...shared,startTicks:'639336373864337641'}});
 const valid=denialFixture([['beforeRoot','registry',2],['normalRestartRoot','registry',2],['normalRestartRoot','docs',2]],report());
 const result=verifyWithRoles(valid.lifecycle,valid.report,INCOMING);
 assert.equal(result.expectedSdkRegistryDenials,4);assert.equal(result.expectedOfficialDocsDenials,2);
 // The same PID does not let v0.1.28 borrow the H2 allowance.
 const wrong=denialFixture([['beforeRoot','registry',1],['beforeRoot','docs',1]],report());
 assert.throws(()=>verifyWithRoles(wrong.lifecycle,wrong.report,INCOMING),/beforeRoot exceeded its altvr\.app/);
});
test('the connection owner requires exact decimal start ticks',async()=>{
 const trace=require('./connect-trace-023.cjs');
 const ref=/^const BRANCH = '([^']+)';/m.exec(harnessSource('connect-trace-023.cjs'))[1];
 const env={GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'github-hosted',RUNNER_OS:'Windows',GITHUB_REPOSITORY:'BOBWORKS-XR/CREATOR-HUB',GITHUB_REF:ref,GITHUB_JOB:'acceptance'};
 const row={pid:2000,parentPid:2976,startTicks:'639336373230936708',image:'C:\\fixture\\creator-hub.exe'};
 const inspect=(rows,error=null)=>trace.owner(4001,4002,env,'win32',(exe,args,options,done)=>done(error,JSON.stringify(rows)));
 assert.deepEqual(await inspect([row]),{status:'observed',processes:[row]});
 const {startTicks,...missing}=row;
 assert.deepEqual(await inspect([missing]),{status:'invalid-result'});
 for(const bad of [Number(startTicks),null,'','0','-1',`0${startTicks}`,'6.39e17',`${startTicks}\n`,'1'.repeat(20)])
  assert.deepEqual(await inspect([{...row,startTicks:bad}]),{status:'invalid-result'},String(bad));
 assert.deepEqual(await inspect([row],Error('identity changed')),{status:'unavailable'});
});
test('owner and root capture use the same kernel clock and process identity rules',()=>{
 const ticks='$startTicks = $process.StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture)';
 const ownerSource=harnessSource('connect-owner-023.ps1');
 assert.ok(harnessSource('native-outgoing-process-019.ps1').includes(ticks));
 assertOrder(ownerSource,['GetProcessById','$process.SafeHandle',ticks,'CIM/kernel start identity differs.','MainModule.FileName',
  '$process.HasExited','-cne $startTicks','startTicks = $startTicks;','$process.Dispose()']);
 const receipt=harnessSource('windows-outgoing-019-input.cjs');
 assert.ok(!receipt.includes('new Set(roots.map(r=>r.pid))'));
 assertOrder(receipt,['${r.pid}:${r.startTicks}','BigInt(roots[0].startTicks)<BigInt(roots[1].startTicks)&&BigInt(roots[1].startTicks)<BigInt(roots[2].startTicks)']);
});
test('the lifecycle drains the final transport report before waiting and keeps every guard',()=>{
 const source=harnessSource('native-self-update-outgoing-019.ps1');
 const start=source.indexOf("Set-LabPhase 'cleanup-proxy'"),end=source.indexOf("Set-LabPhase 'cleanup-root'",start);
 assert.ok(start>=0&&end>start);const cleanup=source.slice(start,end);
 assertOrder(cleanup,['$proxy.StandardOutput.ReadLineAsync()','$proxy.StandardInput.Close()',
  "if (-not $proxy.WaitForExit(5000)) { throw 'Transport did not close in time.' }",
  "if ($proxy.ExitCode -ne 0) { throw 'Transport did not close cleanly.' }",
  'Complete-LabLine $finalLine 1000 | ConvertFrom-Json',"-cne 'lab-feed-stopped'",
  'catch { $cleanupVerified = $false;','Stop-LabProcess $proxyRecord']);
 assert.ok(!cleanup.includes('Read-LabLine'));
 assertOrder(source,['function Complete-LabLine','$Task.Wait($Milliseconds)','-not $line -or $line.Length -gt 32768','function Read-LabLine']);
});
