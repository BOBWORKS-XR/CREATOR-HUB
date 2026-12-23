'use strict';
const assert=require('node:assert/strict');
const ROOTS=Object.freeze(['beforeRoot','afterRoot','normalRestartRoot']);
// Incoming: v0.1.28 to H2. Outgoing: H2 to the G-derived v0.2.1.
const INCOMING=Object.freeze(['afterRoot','normalRestartRoot']);
const OUTGOING=Object.freeze(['beforeRoot']);
// Set by hand in each immutable harness. Never read this from arguments, environment or the receipt.
const H2_ROOTS=INCOMING;
const REGISTRY='greenfield-registry.sdq.st',DOCS='altvr.app';
const TICKS=/^[1-9][0-9]{0,18}$/;
const LIMITS=Object.freeze({
  h2:Object.freeze({[REGISTRY]:5,[DOCS]:5}),
  other:Object.freeze({[REGISTRY]:2,[DOCS]:0}),
});
const limitsFor=(name,h2Roots)=>h2Roots.includes(name)?LIMITS.h2:LIMITS.other;
const maxDenials=h2Roots=>ROOTS.reduce((sum,name)=>{const limit=limitsFor(name,h2Roots);return sum+limit[REGISTRY]+limit[DOCS];},0);
function verifyWithRoles(lifecycle,report,h2Roots) {
  assert.ok(h2Roots===INCOMING||h2Roots===OUTGOING,'unknown harness direction');
  // The observer counts connectDiagnosticsOverflow; accept neither spelling above zero.
  for(const k of ['rejectionOverflow','connectDiagnosticOverflow','connectDiagnosticsOverflow','connectTraceOverflow'])assert.equal(lifecycle[k]??0,0,k);
  const count=lifecycle.rejectedRequestCount;assert.ok(Number.isInteger(count)&&count>=0&&count<=maxDenials(h2Roots));
  const rows=v=>Array.isArray(v)?v:v==null?[]:[v];
  if(!count){for(const k of ['rejectionSummary','connectDiagnostics','connectTrace'])assert.deepEqual(rows(lifecycle[k]),[]);return;}
  assert.deepEqual(rows(lifecycle.rejectionSummary),[{kind:'connect-policy',code:null,count}]);
  const traces=rows(lifecycle.connectTrace);assert.equal(traces.length,count);
  const seen=new Map(ROOTS.map(name=>[name,{[REGISTRY]:0,[DOCS]:0}]));
  for(const t of traces){
    const host=t.target?.host;assert.ok(host===REGISTRY||host===DOCS,'unexpected destination');
    assert.deepEqual(t.target,{kind:'dns',host,port:443});assert.equal(t.hostHeaderMatchesAuthority,true);
    for(const p of [t.clientPort,t.proxyPort])assert.ok(Number.isInteger(p)&&p>=1&&p<=65535);assert.notEqual(t.clientPort,t.proxyPort);
    assert.equal(t.owner.status,'observed');assert.equal(t.owner.processes.length,1);const p=t.owner.processes[0];
    // Windows reuses PIDs, so only the PID and kernel start time together identify a root.
    assert.equal(typeof p.startTicks,'string','owner start time is missing');assert.match(p.startTicks,TICKS);
    const names=ROOTS.filter(name=>report[name]?.pid===p.pid&&report[name]?.startTicks===p.startTicks);assert.equal(names.length,1,'owner must be exactly one root');
    const name=names[0],r=report[name];assert.equal(r.kernelIdentityVerified,true);
    assert.deepEqual(p,{pid:r.pid,parentPid:r.parentPid,startTicks:r.startTicks,image:r.image});
    seen.get(name)[host]++;
    assert.ok(seen.get(name)[host]<=limitsFor(name,h2Roots)[host],`${name} exceeded its ${host} limit`);
  }
  // H2 starts a registry lookup with every docs lookup, so docs alone are unexplained.
  for(const [name,hosts] of seen)assert.ok(hosts[DOCS]<=hosts[REGISTRY],`${name} has unpaired docs requests`);
  const total=host=>[...seen.values()].reduce((sum,hosts)=>sum+hosts[host],0);
  const registry=total(REGISTRY),docs=total(DOCS);assert.equal(registry+docs,count);
  // The diagnostic allowlist redacts .st, so the registry row cannot confirm its Host header; its trace does.
  const common={headPresent:false,singleHost:true,duplicateHost:false,sensitiveHeadersPresent:false};
  const expected=[
    {...common,authority:'[redacted]',hostHeaderMatchesAuthority:false,count:registry},
    {...common,authority:`${DOCS}:443`,hostHeaderMatchesAuthority:true,count:docs},
  ].filter(row=>row.count>0);
  const diagnostics=rows(lifecycle.connectDiagnostics);assert.equal(diagnostics.length,expected.length);
  for(const row of expected)assert.deepEqual(diagnostics.find(d=>d?.authority===row.authority),row);
  return {expectedSdkRegistryDenials:registry,expectedOfficialDocsDenials:docs,unexpectedDenials:0,sdkRegistryConnectionAdmitted:false,officialDocsConnectionAdmitted:false};
}
// Exactly two inputs: a caller cannot choose the direction.
function verifySdkRegistryDenial(lifecycle,report){return verifyWithRoles(lifecycle,report,H2_ROOTS);}
module.exports={verifySdkRegistryDenial,testing:Object.freeze({verifyWithRoles,maxDenials,INCOMING,OUTGOING,H2_ROOTS})};
