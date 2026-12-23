param([ValidateRange(1,65535)][int]$ClientPort, [ValidateRange(1,65535)][int]$ProxyPort)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_REPOSITORY -cne 'BOBWORKS-XR/CREATOR-HUB' -or
    $env:GITHUB_REF -cne 'refs/heads/lab/windows-0200-d7ac63b-capture-out' -or
    $env:GITHUB_JOB -cne 'acceptance') { throw 'Disposable diagnostic job required.' }
$rows = @(Get-NetTCPConnection -State Established -LocalPort $ClientPort -RemotePort $ProxyPort -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.RemoteAddress -eq '127.0.0.1' } |
    Select-Object -First 2)
$result = @($rows | ForEach-Object {
    $item = Get-CimInstance Win32_Process -Filter ('ProcessId=' + [int]$_.OwningProcess)
    if ($item -and $item.ExecutablePath) {
        $process = [Diagnostics.Process]::GetProcessById([int]$item.ProcessId)
        try {
            # Hold the handle so the kernel identity cannot move to a reused PID during these checks.
            $null = $process.SafeHandle
            $startTicks = $process.StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture)
            if ($process.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmss.ffffff') -cne $item.CreationDate.ToUniversalTime().ToString('yyyyMMddHHmmss.ffffff')) { throw 'CIM/kernel start identity differs.' }
            $liveImage = [IO.Path]::GetFullPath($process.MainModule.FileName)
            if ($process.HasExited -or $process.StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture) -cne $startTicks -or
                [IO.Path]::GetFullPath($item.ExecutablePath) -ine $liveImage) { throw 'Process identity changed during capture.' }
            @{ pid = [int]$item.ProcessId; parentPid = [int]$item.ParentProcessId; startTicks = $startTicks; image = [string]$item.ExecutablePath }
        } finally { $process.Dispose() }
    }
})
ConvertTo-Json -InputObject $result -Depth 3 -Compress
