$ErrorActionPreference = 'Stop'
$checker = Join-Path $PSScriptRoot 'Check-CreatedProject.ps1'

function Test-VisualScriptingVersion($Selected, $Declared, [string]$Expected = 'Stopped before launch') {
    $temp = [IO.Path]::GetTempPath()
    $name = 'creator-validator-' + [guid]::NewGuid().ToString('N')
    $project = Join-Path $temp $name
    $status = Join-Path $project '.creator-project-setup'
    $validatorPath = Join-Path $project 'Assets\Editor\CreatorProjectSetupValidator.cs'
    $stub = Join-Path $project 'not-unity.invalid'

    # Inspect the actual generated file at the launch boundary. Never start a process.
    function Start-Process {
        $rendered = [IO.File]::ReadAllText($validatorPath)
        if ($rendered.Contains('@@') -or !$rendered.Contains('result.visualScriptingVersion == "' + $Selected + '"')) {
            throw 'Unexpected Visual Scripting substitution'
        }
        throw 'Stopped before launch'
    }

    New-Item -ItemType Directory -Path $project | Out-Null
    try {
        foreach ($dir in @('.creator-project-setup', 'Assets\Editor', 'Packages', 'ProjectSettings')) {
            New-Item -ItemType Directory -Path (Join-Path $project $dir) | Out-Null
        }
        New-Item -ItemType File -Path $stub | Out-Null
        @{
            projectPath = $project
            recipe = @{ editorVersion = '6000.3.21f1'; creatorSdkVersion = '4.0.45'; urpVersion = '17.3.0'; inputSystemVersion = '1.20.0' }
            sdkSelection = @{ visualScriptingVersion = $Selected }
        } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $status 'setup-receipt.json') -Encoding UTF8
        @{ dependencies = @{ 'com.unity.visualscripting' = $Declared } } | ConvertTo-Json |
            Set-Content -LiteralPath (Join-Path $project 'Packages\manifest.json') -Encoding UTF8

        $failure = $null
        try { & $checker -ProjectPath $project -UnityExe $stub }
        catch { $failure = $_.Exception.Message }
        if ($failure -cne $Expected) { throw "Expected '$Expected', got '$failure'." }
        if (Test-Path -LiteralPath $validatorPath) { throw 'Temporary validator was not removed.' }
        if ($Expected -ne 'Stopped before launch' -and (Get-ChildItem -LiteralPath $status -Directory)) {
            throw 'Invalid version reached the audit step.'
        }
        $inputs = ConvertTo-Json -InputObject @($Selected, $Declared) -Compress
        Write-Output "PASS: $inputs : $Expected"
    }
    finally {
        $resolved = (Resolve-Path -LiteralPath $project).Path
        if ($resolved -ne (Join-Path (Resolve-Path -LiteralPath $temp).Path $name)) { throw 'Unexpected fixture path.' }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

Test-VisualScriptingVersion '1.9.1' '1.9.1'
Test-VisualScriptingVersion '1.9.12' '1.9.12'
Test-VisualScriptingVersion '1.9.1' '1.9.12' 'Visual Scripting version does not match the project manifest.'
Test-VisualScriptingVersion '1.9.1' $null 'Visual Scripting version does not match the project manifest.'
foreach ($invalid in @($null, '1.09.1', '^1.9.1', '1.9.1-preview.1', "1.9.1`n", @('1.9.1'))) {
    Test-VisualScriptingVersion $invalid $invalid 'Invalid Visual Scripting version in setup receipt.'
}
