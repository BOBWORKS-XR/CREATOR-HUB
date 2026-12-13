'use strict';
const assert = require('node:assert/strict');

const rules = {
  keep: ['Keep my current setup', 'Not now', 'Keep my current setup',
    'Keep the setup you have now?\n\n- Back up your current settings and the old setup record.\n- Keep your projects, preferences and AI connections unchanged.\n- Stop reminding you about this old attempt. Nothing is replayed or uninstalled.\n\nThis does not finish the old migration. You can set up MCP normally from the menu.'],
  import: ['Add new MCP projects', 'Keep existing', 'Back up and add',
    'Add 1 new project(s) to Hub?\n\nBoth lists are backed up. The older list stays unchanged. Skipped projects, current preferences and your selection stay as they are.\n\nNo apps will close. AI connections and Unity files stay unchanged.'],
};

function decision(windows, pid, kind, approve) {
  assert(Object.hasOwn(rules, kind));
  assert.equal(typeof approve, 'boolean');
  const [title, cancel, ok, text] = rules[kind];
  const dialogs = windows.filter(w => w.class === '#32770');
  assert.equal(dialogs.length, 1, 'Expected one native prompt');
  const [{title:found, controls, handle}] = dialogs;
  assert.equal(found, title, 'Unexpected native review');
  assert(Number.isSafeInteger(handle) && handle > 0);
  for (const [id,label] of [['CommandButton_1000',ok], ['CommandButton_1001',cancel], ['ContentText',text]]) {
    const matches = controls.filter(c => c.id === id);
    assert.equal(matches.length, 1, 'Expected one '+id);
    assert.equal(matches[0].processId, pid, 'Wrong owner');
    assert(matches[0].name.replaceAll('\r\n','\n') === label, 'Unexpected '+id+' text');
  }
  return {title, handle, name:approve ? ok : cancel, id:approve ? 1000 : 1001, text};
}
const DIALOG_ACTION = String.raw`
$ErrorActionPreference='Stop'
$p=Get-Process -Id $targetPid -ErrorAction Stop
if ([IO.Path]::GetFullPath($p.Path) -ine [IO.Path]::GetFullPath($expectedExecutable)) { throw 'Owned image changed' }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Migration020Dialog {
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll",SetLastError=true)] public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
}
'@
$h=[IntPtr]$dialogHandle; [uint32]$owner=0
[void][Migration020Dialog]::GetWindowThreadProcessId($h,[ref]$owner)
$name=[Text.StringBuilder]::new(256); [void][Migration020Dialog]::GetWindowText($h,$name,256)
$class=[Text.StringBuilder]::new(256); [void][Migration020Dialog]::GetClassName($h,$class,256)
if($owner -ne $targetPid -or $name.ToString() -cne $expectedTitle -or $class.ToString() -cne '#32770' -or -not [Migration020Dialog]::IsWindowVisible($h)) { throw 'Owned dialog changed' }
$w=[Windows.Automation.AutomationElement]::FromHandle($h)
if($expectedContent) {
 $texts=$w.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,'ContentText'))
 if($texts.Count -ne 1 -or $texts[0].Current.ProcessId -ne $targetPid -or $texts[0].Current.Name.Replace([string][char]13,'') -cne $expectedContent) { throw 'Reviewed connection details changed' }
}
$matches=$w.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,('CommandButton_'+$buttonId)))
if($matches.Count -ne 1) { throw 'Ambiguous native approval' }
$b=$matches[0]
if($b.Current.Name -cne $buttonName -or $b.Current.ProcessId -ne $targetPid -or $b.Current.AutomationId -cne ('CommandButton_'+$buttonId) -or -not $b.Current.IsEnabled -or $b.Current.IsOffscreen) { throw 'Native approval changed' }
if(-not [Migration020Dialog]::PostMessage($h,0x466,[IntPtr]$buttonId,[IntPtr]::Zero)) { throw 'Native action post failed' }
'Posted one owned native migration decision'
`;

function command(windows, pid, exe, kind, approve) {
  assert(Number.isSafeInteger(pid) && pid > 0);
  assert(require('node:path').win32.isAbsolute(exe) && !/[\0\r\n]/.test(exe));
  const {title,handle,name,id,text} = decision(windows,pid,kind,approve);
  const q = s => "'" + s.replaceAll("'","''") + "'";
  return '$targetPid='+pid+';$expectedExecutable='+q(exe)+';$dialogHandle='+handle+';$buttonId='+id+
    ';$buttonName='+q(name)+';$expectedTitle='+q(title)+';$expectedContent='+q(text)+';\n'+DIALOG_ACTION;
}
module.exports={command,decision,rules};
