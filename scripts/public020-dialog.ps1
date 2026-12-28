param(
    [Parameter(Mandatory=$true)][int]$TargetPid,
    [Parameter(Mandatory=$true)][string]$ExpectedExecutable,
    [ValidateSet('button','close')][string]$Action = 'button',
    [string]$Value
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_JOB -cne 'acceptance') {
    throw 'Only the disposable Windows acceptance job can operate dialogs.'
}
$process = Get-Process -Id $TargetPid -ErrorAction Stop
if ([IO.Path]::GetFullPath($process.Path) -ine [IO.Path]::GetFullPath($ExpectedExecutable)) { throw 'Process identity changed.' }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class NativeTestWindows {
    private delegate bool Visit(IntPtr h, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visit cb, IntPtr data);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr root, Visit cb, IntPtr data);
    [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr h, StringBuilder value, int size);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool SetWindowText(IntPtr h, string value);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr h, StringBuilder value, int size);
    public static string Text(IntPtr h) { var value=new StringBuilder(32768); GetWindowText(h,value,value.Capacity); return value.ToString(); }
    public static string Class(IntPtr h) { var value=new StringBuilder(256); GetClassName(h,value,value.Capacity); return value.ToString(); }
    public static uint ProcessId(IntPtr h) { uint pid; GetWindowThreadProcessId(h,out pid); return pid; }
    public static IntPtr FileEdit(IntPtr root) {
        IntPtr result=IntPtr.Zero;
        EnumChildWindows(root,(h,_)=> { var name=new StringBuilder(256); GetClassName(h,name,256); if(GetDlgCtrlID(h)==1148 && name.ToString()=="Edit") result=h; return true; },IntPtr.Zero);
        return result;
    }
    public static IntPtr[] ForProcess(uint pid) {
        var result = new List<IntPtr>();
        EnumWindows((h, _) => { uint owner; GetWindowThreadProcessId(h, out owner); if(owner == pid) result.Add(h); return true; }, IntPtr.Zero);
        return result.ToArray();
    }
}
'@
$handles = [NativeTestWindows]::ForProcess($TargetPid)
if ($Action -eq 'close') {
    $closeHandles = @($handles | Where-Object {
        [NativeTestWindows]::Class($_) -eq 'Tauri Window' -and
        [NativeTestWindows]::Text($_) -in @('Creator Hub - Development Preview', 'Creator Project Setup', 'Creator Works MCP',
            'Creator Hub 0.1.16 - Settings Upgrade Test 2026-10-27', 'Creator Hub 0.1.17 - Settings Upgrade Test 2026-10-27')
    })
    if ($closeHandles.Count -ne 1) { throw 'Expected exactly one owned Creator Suite app window to close.' }
    if (-not [NativeTestWindows]::PostMessage($closeHandles[0], 0x10, [IntPtr]::Zero, [IntPtr]::Zero)) { throw "Could not post the owned close request: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())." }
    'WM_CLOSE posted to the exact owned Hub window.'
    exit
}
$windows = @($handles | ForEach-Object { [Windows.Automation.AutomationElement]::FromHandle($_) })
$titles = @{ 'Not now' = 'Update Creator Hub'; 'Update Hub' = 'Update Creator Hub'; 'Enable managed routing' = 'Enable managed MCP routing' }
if (-not $titles.ContainsKey($Value)) { throw 'Unexpected action.' }
foreach ($window in $windows) {
    if ($window.Current.Name -ceq $titles[$Value]) {
        $buttonName = $Value
        $matchesByName = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $buttonName))
        if ($matchesByName.Count -gt 1) { throw 'Requested dialog control is ambiguous.' }
        $button = if ($matchesByName.Count -eq 1) { $matchesByName[0] } else { $null }
        if ($null -ne $button) {
            if ($button.Current.AutomationId -match '^CommandButton_(1000|1001)$') {
                $id = [int]$Matches[1]
                $dialog = [IntPtr]$window.Current.NativeWindowHandle
                if ([NativeTestWindows]::Class($dialog) -ne '#32770' -or [NativeTestWindows]::ProcessId($dialog) -ne $TargetPid -or $button.Current.ProcessId -ne $TargetPid) { throw 'Requested task dialog does not belong to the expected process.' }
                if (-not [NativeTestWindows]::IsWindowVisible($dialog) -or -not $button.Current.IsEnabled -or $button.Current.IsOffscreen) { throw 'Requested task dialog control is not ready.' }
                # RFD custom TaskDialog controls can share a proxy HWND. TDM_CLICK_BUTTON uses their observed UIA ID.
                if (-not [NativeTestWindows]::PostMessage($dialog, 0x466, [IntPtr]$id, [IntPtr]::Zero)) { throw "Could not invoke the owned task dialog button: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())." }
                exit
            }
            throw 'Expected an owned native task dialog command.'
        }
    }
}
throw "Requested test control was not found: $Action $Value"
