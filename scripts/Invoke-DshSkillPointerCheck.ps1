param(
    [string]$SkillFile,
    [string]$AdditionalRequired,
    [string]$ReportPath,
    [string]$ElectronPath,
    [string]$InstallDir
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ([string]::IsNullOrWhiteSpace($SkillFile)) {
    [Console]::Error.WriteLine('Usage: Invoke-DshSkillPointerCheck.ps1 -SkillFile <path> [-AdditionalRequired <entry>] [-ReportPath <json>] [-ElectronPath <exe>] [-InstallDir <app.asar/dsh>]')
    exit 2
}

$defaultExe = 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/DeepSeek Harness.exe'
$resolvedExe = if ($ElectronPath) { $ElectronPath }
    elseif (-not [string]::IsNullOrWhiteSpace($env:DSH_NODE_EXECUTABLE)) { $env:DSH_NODE_EXECUTABLE }
    elseif (-not [string]::IsNullOrWhiteSpace($env:DSH_DESKTOP_EXE)) { $env:DSH_DESKTOP_EXE }
    elseif (Test-Path -LiteralPath $defaultExe -PathType Leaf) { $defaultExe }
    else { '' }

$resolvedInstallDir = if ($InstallDir) { $InstallDir }
    elseif (-not [string]::IsNullOrWhiteSpace($env:DSH_INSTALL_DIR)) { $env:DSH_INSTALL_DIR }
    elseif ($resolvedExe) { Join-Path ([IO.Path]::GetDirectoryName($resolvedExe)) 'resources/app.asar/dsh' }
    else { '' }

if ([string]::IsNullOrWhiteSpace($resolvedExe) -or [string]::IsNullOrWhiteSpace($resolvedInstallDir)) {
    [Console]::Error.WriteLine('Run from the DSH Host shell or pass -ElectronPath and -InstallDir so the installation and Electron anchors are available.')
    exit 2
}

$checker = Join-Path $PSScriptRoot 'check-dsh-skill-pointers.cjs'
$start = [System.Diagnostics.ProcessStartInfo]::new($resolvedExe)
foreach ($argument in @($checker, '--skill', $SkillFile)) { $start.ArgumentList.Add($argument) }
if ($AdditionalRequired) { $start.ArgumentList.Add('--extra-required'); $start.ArgumentList.Add($AdditionalRequired) }
$start.Environment['ELECTRON_RUN_AS_NODE'] = '1'
$start.Environment['DSH_INSTALL_DIR'] = $resolvedInstallDir
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
$start.StandardOutputEncoding = [System.Text.Encoding]::UTF8
$start.StandardErrorEncoding = [System.Text.Encoding]::UTF8
$process = [System.Diagnostics.Process]::Start($start)
$stderrTask = $process.StandardError.ReadToEndAsync()
$stdoutTask = $process.StandardOutput.ReadToEndAsync()
if (-not $process.WaitForExit(30000)) { $process.Kill($true); throw 'The read-only Electron pointer check exceeded 30 seconds.' }
$stdoutText = $stdoutTask.Result
if ($stderrTask.Result) { [Console]::Error.Write($stderrTask.Result) }
if ($ReportPath) {
    $reportParent = [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($ReportPath))
    if (-not (Test-Path -LiteralPath $reportParent -PathType Container)) { throw 'Report parent must already exist.' }
    [IO.File]::WriteAllText($ReportPath, $stdoutText, [System.Text.UTF8Encoding]::new($false))
    $parsed = $stdoutText | ConvertFrom-Json
    [Console]::Out.WriteLine(([pscustomobject]@{ status = $parsed.status; exitCode = $process.ExitCode; summary = $parsed.summary; report = $ReportPath } | ConvertTo-Json -Depth 4 -Compress))
} else { [Console]::Out.Write($stdoutText) }
exit $process.ExitCode
