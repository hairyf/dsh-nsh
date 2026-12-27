param(
    [Parameter(Mandatory)][ValidateSet('x64', 'arm64')][string]$Arch,
    [Parameter(Mandatory)][string]$Executable
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

# Resolve the host relative to PowerShell's current directory, not the process cwd.
$runner = Get-Item -LiteralPath $Executable
if ($runner.Extension -ne '.exe') { throw "Expected a Windows executable: $Executable" }
& "$PSScriptRoot\assert-pe.ps1" -Arch $Arch -Path $runner.FullName

# Use the MSVC toolchain's app-local redistributable for both GUI and TUI.
# No machine-wide runtime install or prerequisite download is needed.
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$runtime = & $vswhere -products '*' -find "VC\Redist\MSVC\14.*\$Arch\Microsoft.VC*.CRT\vcruntime140.dll" |
    Get-Item | Sort-Object { [version]$_.VersionInfo.FileVersion } -Descending | Select-Object -First 1
if (!$runtime) { throw "Missing app-local Visual C++ runtime for $Arch" }
$files = Get-ChildItem -LiteralPath $runtime.DirectoryName -Filter '*.dll' -File
foreach ($dll in $files) {
    & "$PSScriptRoot\assert-pe.ps1" -Arch $Arch -Path $dll.FullName
}
$files | Copy-Item -Destination $runner.DirectoryName
Get-ChildItem -LiteralPath $runner.DirectoryName -Filter '*.dll' -File | ForEach-Object {
    & "$PSScriptRoot\assert-pe.ps1" -Arch $Arch -Path $_.FullName
}
