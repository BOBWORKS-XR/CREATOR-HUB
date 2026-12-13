'use strict';
// A separate test-only job for the signed private target, on a fresh Windows worker.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {chromium}=require('@playwright/test');
const target=require('./windows-outgoing-019-target.cjs');
const {assertOwnedDebugging}=require('./windows-incoming-016.cjs');
const {command}=require('./mixed-dialog.cjs');
const fixture=require('./mixed.cjs');
const {binding}=target;
const report={schema:1,privateOnly:true,releaseReady:false,liveEditor:false,passed:false,events:[],sessions:[],checks:[]};
function admit(env,mode){
  target.assertHost(env);
  assert.equal(env.GITHUB_JOB,'manual');
  assert(!env.GH_TOKEN && !env.GITHUB_TOKEN && !env.NODE_OPTIONS && !env.NODE_TLS_REJECT_UNAUTHORIZED);
  assert(['fresh','upgrade'].includes(mode));
  assert.equal(binding.target.source.commit,'0dead4394808b897601dfafeaf4440e72ce42615');
  assert.equal(binding.target.installer.sha256,'262a1b8a5162c49d036fa147d96b59dd4ab92c32cc6f1f7ee7fc38bb1a36f57a');
  assert.equal(binding.target.executable.sha256,'d1bf48525d5dc3e08ee5a959f380b4cc33c0da2e3dac587eccf30032fa611e71');
}
function ps(file,args=[],timeout=25000) {
  return cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',path.resolve('scripts',file),...args],
    {encoding:'utf8',timeout,windowsHide:true,maxBuffer:2*1024*1024}).replace(/^\uFEFF/,'');
}
async function retry(fn,ms=30000) {
  const end=Date.now()+ms;
  for(;;)try{return await fn()}catch(err){if(Date.now()>=end)throw err;await delay(400)}
}
const phase=value=>{report.phase=value;};
const done=value=>{report.events.push(value);console.log('Mixed settings: '+value);};
const diagnostics=()=>JSON.parse(ps('native-startup-diagnostics.ps1'));
function clientSentinels(){
  const files=[
    ['.claude.json','{"mcpServers":{"other":{"command":"unrelated-fixture"}},"keep":true}\r\n'],
    ['.codex/config.toml','[mcp_servers.other]\ncommand = "unrelated-fixture"\n'],
  ].map(([file,text])=>[path.join(process.env.USERPROFILE,file),Buffer.from(text)]);
  for(const [p,b] of files){
    fs.mkdirSync(path.dirname(p),{recursive:true});
    fs.writeFileSync(p,b,{flag:'wx'});
  }
  return () => files.map(([p,b])=>{const x=fs.readFileSync(p);assert(x.equals(b),'Other client changed');return target.hash(x)});
}
async function main(mode) {
  admit(process.env,mode);
  const output=path.resolve('artifacts/outgoing-019');
  const input=JSON.parse(fs.readFileSync(path.join(output,'input-binding.json')));
  assert.equal(input.harnessSource,process.env.GITHUB_SHA);
  assert.deepEqual(input.successor,binding.target.privateRelease);
  assert.equal(input.reviewSha256,process.env.CREATOR_OUTGOING_REVIEW_SHA256);
  const suite=path.resolve('artifacts','native-suite-'+Date.now());
  fs.mkdirSync(suite);
  const policy=action=>ps('native-webview-policy.ps1',['-Action',action,'-StateFile',path.join(suite,'webview-policy.json')]);
  const hub=path.join(process.env.LOCALAPPDATA,'Creator Hub','creator-hub.exe');
  const installed=()=>target.assertInstalledResources(path.dirname(hub),'0.2.0');
  Object.assign(report,{mode,run:process.env.GITHUB_RUN_ID,harness:input.harnessSource,
    binding:input.reviewSha256,product:binding.target.source.commit,exe:binding.target.executable.sha256,installer:binding.target.installer.sha256});
  let child,browser,page,restore=false,originalError;
  // No update download is needed for this installer-only check. Request an offline startup.
  const offline = 'http://127.0.0.1:1';
  const native=action=>ps('native-window.ps1',['-TargetPid',String(child.pid),'-ExpectedExecutable',hub,'-Action',action]);
  const idle=()=>page.locator('#convergence-dialog[open][aria-busy="false"]').waitFor({state:'visible'});
  const el=id=>page.locator('#convergence-'+id);
  const screenshot=async name=>page.screenshot({path:path.join(output,'mixed-'+name+'.png'),timeout:6000});
  const noHub=()=>{
    const s=diagnostics();
    assert(!s.processes.some(x=>x.ExecutablePath?.toLowerCase()===hub.toLowerCase()),'Previous Hub still active');
    assert(!s.listeners.some(x=>x.OwningProcess>0),'Debugging port already active');
  };
  async function launch(step){
    phase('start-'+step);installed();await retry(noHub);
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/TOKEN|SECRET|PASSWORD|PRIVATE_KEY|SIGNING|CREDENTIAL|AUTHORIZATION|PROXY|^(?:NODE_|WEBVIEW2_|CREATOR_|TAURI_)/i.test(k)));
    child=cp.spawn(hub,[],{env:{...env,HTTP_PROXY:offline,HTTPS_PROXY:offline,NO_PROXY:'127.0.0.1,localhost,tauri.localhost',WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=9238 --remote-debugging-address=127.0.0.1',
      WEBVIEW2_USER_DATA_FOLDER:path.join(suite,'webview')},windowsHide:true,stdio:'ignore'});
    child.on('error',()=>{report.launchFailed=true});
    await retry(()=>{assert.equal(child.exitCode,null);assertOwnedDebugging(diagnostics(),child.pid,hub)},45000);
    browser=await retry(()=>chromium.connectOverCDP('http://127.0.0.1:9238',{timeout:5000}));
    page=await retry(()=>{
      const pages=browser.contexts().flatMap(c=>c.pages()).filter(p=>/^https?:\/\/tauri\.localhost(?:\/|$)/.test(p.url()));
      assert.equal(pages.length,1);return pages[0];
    });
    page.setDefaultTimeout(25000);
    await page.waitForFunction(()=>window.CreatorHubNative?.integratedFeatures===true);
    assert.equal(page.frames().length,1);assert.equal(page.context().pages().length,1);
    assert.equal((await page.locator('.footer-version').innerText()).trim(),'0.2.0');
    report.sessions.push({step,pid:child.pid});
    if(step==='keep'){
      phase('first-terms');
      await page.locator('#usage-terms-checkbox').check();
      await page.locator('#usage-terms-continue').click();
    }
    await page.waitForFunction(()=>!document.querySelector('#usage-terms-dialog')?.open &&
      (document.querySelector('#convergence-dialog')?.open || document.querySelector('#retry-startup')?.disabled===false &&
       document.querySelector('#check-updates')?.disabled===false),null,{timeout:75000});
  }
  async function home(){
    await page.waitForFunction(()=>!document.querySelector('#convergence-dialog')?.open &&
      document.querySelector('#retry-startup')?.disabled===false && document.querySelector('#retry-startup')?.hidden===true &&
      document.querySelector('#check-updates')?.disabled===false,null,{timeout:90000});
  }
  async function close(){
    await home();native('close');await retry(()=>assert.equal(child.exitCode,0),45000);
    await browser.close();browser=page=null;
    await retry(noHub);installed();done('closed-'+report.sessions.at(-1).step);
  }
  const status=()=>retry(()=>page.evaluate(()=>window.CreatorHubNative.invoke('convergence_status')),15000);
  async function checkOffer(){
    await idle();
    const state=await status();
    assert.equal(state.required,false);
    assert.equal(state.settingsImportAvailable,true);
    assert.equal(state.moveAvailable,false);
    assert.deepEqual(state.keptProjects,{newCount:1,reviewConnections:false});
    assert.equal((await el('title').innerText()).trim(),'Import new MCP projects');
    assert.match(await el('summary').innerText(),/only 1 new project\b.*Skipped folders stay skipped/);
    assert.equal((await el('prepare').innerText()).trim(),'Import new project');
    for(const id of ['move','keep-current','retire','connections'])assert.equal(await el(id).isVisible(),false);
  }
  async function settled(){
    await home();
    const state=await status();
    for(const key of ['required','settingsImportAvailable','keepCurrentAvailable','moveAvailable'])assert.equal(state[key],false,key);
    assert(!state.keptProjects && !state.recoveryHelp);
    assert.equal(await el('dialog').isVisible(),false);
    assert.equal(await el('reopen').isVisible(),false);
    assert.equal(await page.locator('#usage-terms-dialog').isVisible(),false);
    assert.equal(JSON.parse(native('snapshot')).filter(w=>w.class==='#32770').length,0);
  }
  try{
    phase('check-clean-runner');noHub();
    const clients=clientSentinels();
    const baselineClients=clients();
    phase('seed');
    const f=fixture.seed(process.env);
    const check=state=>{
      const proof=fixture.verify(f,state);
      const clientHashes=clients();assert.deepEqual(clientHashes,baselineClients);
      report.checks.push({phase:report.phase,state,clientHashes,proof});
    };
    check('before');done('synthetic-profile-created');
    phase('install');
    ps('Test-ManualInstaller.ps1',['-Case',mode],280000);
    installed();check('before');done('wizard-preserved-profile');
    phase('webview');restore=true;policy('Enable');
    async function decide(kind,approve) {
      phase(kind+(approve?'-approve':'-cancel'));
      const before=kind==='keep'?'before':'offered';
      const action=kind==='keep'?'keep-current':'prepare';
      assert(await el(action).isEnabled());
      await el(action).click();
      const windows=await retry(()=>{
        const all=JSON.parse(native('snapshot'));
        assert(all.some(w=>w.class==='#32770'));return all;
      },18000);
      const script=command(windows,child.pid,hub,kind,approve);
      installed();check(before);
      const result=cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
        {timeout:20000,windowsHide:true,encoding:'utf8'});
      assert.equal(result.trim(),'Posted one owned native migration decision');
      await idle();
      assert.equal(await el('error').isVisible(),!approve);
      if(!approve){
        const reason=await el('error').textContent();
        assert(reason.includes(kind==='keep'?'Nothing was changed. Your current setup was kept.':'Migration was cancelled. Existing apps and settings were kept.'),'Unexpected cancellation result');
        check(before);
        assert(await el(action).isEnabled());
        if(kind==='keep')assert.equal((await status()).keepCurrentAvailable,true);
        else await checkOffer()
      }else{
        assert.equal(await el(action).isVisible(),false);
        assert.equal((await el('title').innerText()).trim(),kind==='keep'?'Current setup kept':'New MCP projects imported');
        if(kind==='import')assert.match(await el('summary').innerText(),/imported 1 new project\b/);
        check(kind==='keep'?'kept':'imported');
      }
      await screenshot(report.phase);
      done(report.phase);
    }
    await launch('keep');phase('review-interrupted');await idle();
    const initial=await status();
    assert(initial.enabled && initial.streamlined && initial.required && initial.keepCurrentAvailable && initial.recoveryHelp);
    assert.equal(initial.stage,'review');assert.equal(initial.legacyApps.length,0);
    check('before');await screenshot('review');
    await el('refresh').click();await idle();
    assert.equal((await status()).keepCurrentAvailable,true);check('before');
    await decide('keep',false);await decide('keep',true);
    await el('later').click();await close();check('kept');
    await launch('kept');phase('no-replay');await settled();await close();check('kept');
    phase('offer');fixture.offer(f);check('offered');
    await launch('offer');phase('single-offer');await checkOffer();await screenshot('offer');check('offered');
    await el('later').click();await close();check('offered');
    await launch('resume');phase('reminder');await home();
    assert.equal(await el('dialog').isVisible(),false);
    assert.equal((await el('reopen').innerText()).trim(),'Review saved MCP settings');
    await el('reopen').click();await checkOffer();check('offered');
    await decide('import',false);await decide('import',true);
    await el('later').click();await close();check('imported');
    await launch('final');phase('no-repeat');await settled();check('imported');await screenshot('final');
    await close();check('imported');done('verified-after-restart');
    assert.equal(new Set(report.sessions.map(s=>s.pid)).size,5);
    report.phase='complete';
  }catch(err){
    originalError=err;
    report.failedAt=String(err.stack||'').split('\n').filter(l=>/^\s+at .*mixed[^ ]*\.cjs:\d+/.test(l)).map(l=>l.trim().split(/[\\/]/).at(-1)).slice(0,4);
    report.error=String(err.message).slice(0,250);
    if(page&&!page.isClosed()){
      try{
        report.last=await page.evaluate(()=>['title','error','summary','later'].map(id=>{
          const el=document.querySelector('#convergence-'+id);return el?.hidden ? '' : el?.innerText?.slice(0,450);
        }));
        await screenshot('failed');
      }catch{}
    }
  }finally{
    try{
      if(browser)await browser.close();
      if(child&&child.exitCode===null){
        child.unref();
        try{native('close')}catch{}
      }
      if(restore){policy('Restore');report.policyRestored=true}
    }finally{
      report.passed=!originalError && report.phase==='complete' && report.policyRestored===true;
      fs.writeFileSync(path.join(output,'mixed-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
    }
  }
  if(originalError)throw originalError;
  assert(report.passed);
}
if(require.main===module)main(process.argv[2]).catch(e=>{
  console.error('Mixed migration failed:',report.phase||'admission',String(e.message).slice(0,320),report.failedAt||[]);
  process.exitCode=1;
});
module.exports={admit};
