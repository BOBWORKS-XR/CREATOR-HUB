'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const {decision,command,rules}=require('./mixed-dialog.cjs');
const {admit}=require('./mixed-installed.cjs');
const exe='C:\\Lab\\Creator Hub\\creator-hub.exe';
function modal(kind) {
  const [title,cancel,confirm,text]=rules[kind];
  return {class:'#32770',title,handle:30,controls:[
    {processId:12,id:'ContentText',name:text.replaceAll('\n','\r\n')},
    {processId:12,id:'CommandButton_1000',name:confirm},
    {processId:12,id:'CommandButton_1001',name:cancel},
  ]};
}
test('No installation from local, unbound, retry, wrong runner or wrong job contexts',()=>{
  assert.throws(()=>admit({},'fresh'));
  for(const delta of [{GITHUB_JOB:'preflight'},{GITHUB_JOB:'acceptance'},{GITHUB_RUN_ATTEMPT:'2'},{RUNNER_ENVIRONMENT:'self-hosted'},{GITHUB_SHA:'other'}])
    assert.throws(()=>admit({...process.env,...delta},'upgrade'));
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
  const text=fs.readFileSync(require.resolve('./mixed-installed.cjs'),'utf8');
  assert.deepEqual(text.match(/\.invoke\([^)]+\)/g),[".invoke('convergence_status')"]);
  assert(!text.includes('force:')&&!text.includes('.kill('));
});
