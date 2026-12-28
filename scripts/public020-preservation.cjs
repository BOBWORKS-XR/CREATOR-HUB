'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const target=require('./public020-input.cjs'),direct=require('./public020-pages.cjs');
const hash=target.hash;
function checkPreservation(report) {
  const {profile,clients}=report;
  assert.deepEqual(Object.keys(profile).sort(),['home','local','roaming']);
  for(const folder of Object.values(profile))assert.ok(path.win32.isAbsolute(folder)&&!folder.split(/[\\/]/).includes('..'));
  const captures=path.dirname(clients.selectedBefore.capture);
  assert.equal(path.dirname(captures),path.resolve(__dirname,'../artifacts'));
  const capture=(row,file,name)=>{assert.equal(row.file,file);assert.equal(row.capture,path.join(captures,name));const bytes=direct.readEvidence(row.capture);assert.equal(bytes.length,row.bytes);assert.equal(hash(bytes),row.sha256);return bytes;};
  const pairs=[['selected',path.join(profile.home,'.claude.json'),'claude'],['old',path.join(profile.home,'.gemini/config/mcp_config.json'),'old-client'],['currentSettings',path.join(profile.roaming,'creator-works-mcp/launcher-config.json'),'settings'],['oldSettings',path.join(profile.roaming,'banter-mcp/launcher-config.json'),'old-settings']];
  for(const [key,file,name] of pairs) {
    const before=capture(clients[key+'Before'],file,name+'-before.json'),after=capture(clients[key+'After'],file,name+'-after.json');
    assert.ok(before.equals(after));assert.ok(direct.readEvidence(file).equals(before));
    if(key==='selected'||key==='old')assert.ok(capture(clients.afterUpdateCancel[key],file,name+'-update-cancel.json').equals(before));
  }
  assert.equal(report.clientReview,undefined);assert.equal(report.clientConnectionsUnchanged,true);
  const old=target.managedLocations(profile.local,'0.1.28',profile.home),next=target.managedLocations(profile.local,'0.2.0',profile.home);
  assert.equal(old.command,next.command);assert.equal(old.active,next.active);assert.notEqual(old.payload,next.payload);
  target.assertActiveResources(profile.local,'0.1.28',report.beforeRoute,false,profile.home);
  target.assertActiveResources(profile.local,'0.2.0',report.afterRoute,true,profile.home);
  target.assertInstalledResources(path.join(profile.local,'Creator Hub'),'0.2.0');
  target.assertFreshConnection(report.heldProcessesBefore,report.reconnectedProcesses,profile);
  target.assertFreshConnection(report.freshOldProcesses,report.reconnectedProcesses,profile,'0.2.0');
  assert.equal(new Set([...report.heldProcessesBefore,...report.freshOldProcesses,...report.reconnectedProcesses].map(p=>p.pid)).size,6);
  assert.equal(report.freshOldServerVersion.version,'2.7.12');

}

module.exports={checkPreservation};
