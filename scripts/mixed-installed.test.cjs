'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const {decision,command,rules}=require('./mixed-dialog.cjs');
const {readFeedback,verifyFeedback}=require('./mixed-installed.cjs');
const driver=fs.readFileSync(require.resolve('./mixed-installed.cjs'),'utf8');
const exe='C:\\Lab\\Creator Hub\\creator-hub.exe';
function modal(kind) {
  const [title,cancel,confirm,text]=rules[kind];
  return {class:'#32770',title,handle:30,controls:[
    {processId:12,id:'ContentText',name:text.replaceAll('\n','\r\n')},
    {processId:12,id:'CommandButton_1000',name:confirm},
    {processId:12,id:'CommandButton_1001',name:cancel},
  ]};
}
// Load only the admission path with a synthetic Windows identity. No runner modules, profile
// inspection, process launches or native actions are needed to exercise the positive case.
function admission(account,workspace,scripts,target){
  const mod={};
  const deps={
    'node:fs':{},'node:path':require('node:path'),'node:child_process':{},
    'node:assert/strict':assert,'node:timers/promises':{},'./mixed-dialog.cjs':{},
    'node:os':{userInfo:()=>account},'./windows-outgoing-019-target.cjs':target,
  };
  const load=require('node:vm').compileFunction(driver,['module','require','process','__dirname']);
  load(mod,name=>{assert(Object.hasOwn(deps,name),'Unexpected dependency '+name);return deps[name]},
    {platform:'win32',cwd:()=>workspace},scripts);
  return mod.exports.admit;
}
test('Only the first hosted Windows manual job in the runner profile and checkout reaches the reviewed target guard',()=>{
  const workspace='D:\\a\\CREATOR-HUB\\CREATOR-HUB',scripts=workspace+'\\scripts';
  const account={username:'runneradmin',homedir:'C:\\Users\\runneradmin'};
  const env={GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'github-hosted',RUNNER_OS:'Windows',RUNNER_ARCH:'X64',
    GITHUB_JOB:'manual',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'123',GITHUB_SHA:'a'.repeat(40),
    EXPECTED_HARNESS_COMMIT:'a'.repeat(40),CREATOR_OUTGOING_REVIEW_SHA256:'b'.repeat(64),
    USERPROFILE:account.homedir,APPDATA:account.homedir+'\\AppData\\Roaming',LOCALAPPDATA:account.homedir+'\\AppData\\Local',
    RUNNER_TEMP:'D:\\a\\_temp',GITHUB_WORKSPACE:workspace};
  let calls=0;
  const target={assertHost(actual){calls++;assert.equal(actual,env)}};
  const admit=admission(account,workspace,scripts,target);
  for(const mode of ['fresh','upgrade'])assert.equal(admit(env,mode),target);
  assert.equal(calls,2);
  assert.throws(()=>admit({},'fresh'));
  assert.throws(()=>admit(env,'other'));
  for(const delta of [{GITHUB_ACTIONS:undefined},{GITHUB_JOB:'preflight'},{GITHUB_JOB:'acceptance'},
    {GITHUB_RUN_ATTEMPT:'2'},{RUNNER_ENVIRONMENT:'self-hosted'},{RUNNER_OS:'Linux'},{RUNNER_ARCH:'ARM64'},
    {GITHUB_RUN_ID:'0'},{GITHUB_SHA:'c'.repeat(40)},{CREATOR_OUTGOING_REVIEW_SHA256:undefined},
    {NODE_OPTIONS:'unexpected'},{GITHUB_TOKEN:'unexpected'},{GH_TOKEN:'unexpected'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},
    {USERPROFILE:'C:\\Users\\local'},{APPDATA:'C:\\Elsewhere'},{LOCALAPPDATA:'C:\\Elsewhere'},
    {GITHUB_WORKSPACE:'C:\\Elsewhere'},{RUNNER_TEMP:'C:\\temp'}])
    assert.throws(()=>admit({...env,...delta},'upgrade'));
  for(const [identity,cwd,dir] of [[{...account,username:'local'},workspace,scripts],
    [{...account,homedir:'C:\\Users\\local'},workspace,scripts],[account,'C:\\Lab',scripts],[account,workspace,'C:\\Lab\\scripts']])
    assert.throws(()=>admission(identity,cwd,dir,target)(env,'fresh'));
  assert.equal(calls,2);
  target.assertHost=()=>{throw Error('Wrong reviewed binding')};
  assert.throws(()=>admit(env,'upgrade'),/Wrong reviewed binding/);
});
for(const kind of ['keep','import']){
  test(kind+': exact prompt, CRLF content, button and ownership',()=>{
    for(const approve of [false,true]){
      const w=modal(kind);
      const expected=approve?1000:1001;
      const script=command([w],12,exe,kind,approve);
      assert(script.includes('$buttonId='+expected+';'));
      assert(script.includes('$expectedContent='));
      assert(script.includes('GetWindowThreadProcessId'));
      assert(script.includes('IsOffscreen'));
      assert.equal((script.match(/::PostMessage\(/g)||[]).length,1);
      assert.equal(decision([w],12,kind,approve).id,expected);
    }
  });
  test(kind+': no other title, unexpected counts, changed content, other owner or repeated decision',()=>{
    const w=modal(kind);
    for(const ws of [[],[w,w],[modal(kind==='keep'?'import':'keep')]])assert.throws(()=>command(ws,12,exe,kind,true));
    for(const change of [m=>m.title+='!',m=>m.handle=0,m=>m.controls[0].name+='!',m=>m.controls[0].processId=4,
      m=>m.controls[1].id='other',m=>m.controls[2].name='OK',m=>m.controls.push(m.controls[1])]){
      const m=modal(kind);change(m);assert.throws(()=>command([m],12,exe,kind,true));
    }
    assert.throws(()=>command([w],12,exe,kind,'true'));
    assert.throws(()=>command([w],12,exe,'move',true));
  });
}
test('The driver never invokes migration changes behind the UI',()=>{
  const text=driver;
  assert.match(text,/async function main\(mode\)\s*\{\s*const target=admit\(process\.env,mode\);/);
  assert.match(text,/report\.feedback\.push\(await readFeedback\(el\('dialog'\),report\.phase\)\);/);
  assert.match(text,/verifyFeedback\(report\.feedback\);\s*report\.phase='complete'/);
  assert.deepEqual(text.match(/\.invoke\([^)]+\)/g),[".invoke('convergence_status')"]);
  assert(!text.includes('force:')&&!text.includes('.kill('));
});

const message='Nothing changed. You can come back to this later.';
// UIA-style control names transcribed from the two installed D cancellation screenshots.
// The TaskDialog's decision and the installed page's response are distinct observations.
const red={
  keep:{status:'Checking again will not reset your settings or remove an app.',
    error:'Your current setup was not confirmed. Keep the saved files and recovery records. Check again, or choose Not now to return to Hub. No automatic retry was started.'},
  import:{status:'',error:'Import was not confirmed. Check again or choose Not now.'},
};
function controls({status=message,visible=!!status,error='',alert=!!error,role='status',live='polite'}={}){
  return [
    {id:'convergence-progress',name:status,visible,role,live},
    {id:'convergence-error',name:error,visible:alert,role:'alert'},
  ];
}
function mockDialog(items){
  const locator=matches=>({
    count:()=>matches.length,
    getAttribute:key=>key==='aria-live'?matches[0].live:matches[0][key],
    isVisible:()=>!!matches[0]?.visible,
    textContent:()=>matches[0].name,
    innerText:()=>matches.filter(c=>c.visible).map(c=>c.name).join('\n'),
    and:other=>locator(matches.filter(c=>other.matches.includes(c))),
    matches,
  });
  return {...locator(items),
    locator:selector=>locator(items.filter(c=>selector==='[role="alert"]:visible'?
      c.role==='alert'&&c.visible:selector==='#'+c.id)),
    getByRole:role=>locator(items.filter(c=>c.role===role&&c.visible&&!c.ariaHidden)),
  };
}
for(const kind of ['keep','import']){
  test(kind+': native cancel rejects the D red screenshot text, even alongside the correct status',async()=>{
    assert.equal(decision([modal(kind)],12,kind,false).id,1001);
    for(const state of [red[kind],{error:red[kind].error}]){
      await assert.rejects(readFeedback(mockDialog(controls(state)),kind+'-cancel'),/Unexpected installed feedback/);
    }
  });
  test(kind+': requires exact visible polite status, no alert and no red details',async()=>{
    const phase=kind+'-cancel';
    const hidden=controls();hidden[0].ariaHidden=true;
    for(const items of [
      controls({status:''}),controls({status:message+' Extra'}),controls({visible:false}),
      controls({role:'alert'}),controls({live:'off'}),controls({alert:true}),
      controls({alert:false,error:red[kind].error}),hidden,controls().slice(1),controls().slice(0,1),
      [...controls(),{visible:true,role:'alert',name:'Other alert'}],
      [...controls(),{visible:true,role:'note',name:red[kind].error}],
      [...controls(),{visible:true,role:'note',name:message}],
    ])await assert.rejects(readFeedback(mockDialog(items),phase),assert.AssertionError);
  });
  test(kind+': approval cannot leave the notice in progress or elsewhere in the dialog',async()=>{
    assert.equal(decision([modal(kind)],12,kind,true).id,1000);
    for(const items of [controls(),controls({status:'',error:red[kind].error}),
      [...controls({status:''}),{visible:true,role:'note',name:message}]]){
      await assert.rejects(readFeedback(mockDialog(items),kind+'-approve'),assert.AssertionError);
    }
  });
}
test('Both cancellations and following approvals must be evidenced once, in order',async()=>{
  const rows=[];
  for(const kind of ['keep','import']){
    rows.push(await readFeedback(mockDialog(controls()),kind+'-cancel'));
    // Settings import hides the progress node; hidden text is not a displayed notice.
    rows.push(await readFeedback(mockDialog(controls({status:kind==='import'?message:'',visible:false})),kind+'-approve'));
  }
  verifyFeedback(JSON.parse(JSON.stringify(rows)));
  for(const invalid of [undefined,[],rows.slice(1),rows.slice(0,3),[...rows,rows[0]],rows.toReversed(),
    [rows[0],rows[1],rows[0],rows[1]],rows.map(row=>({...row,alertVisible:true}))])
    assert.throws(()=>verifyFeedback(invalid),assert.AssertionError);
});
