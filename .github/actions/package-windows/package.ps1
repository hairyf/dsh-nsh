param(
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$Arch,
    [Parameter(Mandatory)][string]$Flavor
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

# MSI compares only these three fields, with 8, 8 and 16 bits respectively.
if ($Version -notmatch '\A(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,4})\z' -or
    [int]$Matches[1] -gt 255 -or [int]$Matches[2] -gt 255 -or [int]$Matches[3] -gt 65535) {
    throw 'Expected an MSI-compatible X.Y.Z version (maximum 255.255.65535).'
}
if (!$IsWindows -or $Arch -cnotin 'x64', 'arm64' -or
    [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne $Arch) {
    throw "Expected a native Windows $Arch runner."
}
if ($Flavor -cnotin 'standard', 'offline' -or ($Flavor -eq 'offline' -and $Arch -ne 'x64')) {
    throw 'Expected standard or offline (x64 only).'
}

function Get-WixPackage([string]$Id, [string]$Hash) {
    $url = "https://api.nuget.org/v3-flatcontainer/$Id/5.0.2/$Id.5.0.2.nupkg"
    $archive = "$temp\$Id.zip"
    Invoke-WebRequest $url -OutFile $archive -MaximumRetryCount 3
    if ((Get-FileHash -LiteralPath $archive).Hash -ne $Hash) { throw "Wrong SHA256 for $Id" }
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, "$temp\$Id")
}

function Invoke-Wix {
    dotnet --roll-forward Major "$temp\wix\tools\net6.0\any\wix.dll" @args
}

function Assert-Installers {
    & "$PSScriptRoot\assert-pe.ps1" -Arch $Arch -Path $exe
    # Verify that Burn really carries the MSI, without executing either installer.
    Invoke-Wix burn extract $exe -o "$temp\chain"
    $chain = @(Get-ChildItem "$temp\chain" -File -Recurse)
    if ($chain.Count -ne 1 -or (Get-FileHash $chain[0]).Hash -ne (Get-FileHash $msi).Hash) {
        throw 'Missing or incorrect embedded MSI.'
    }
    $installer = New-Object -ComObject WindowsInstaller.Installer
    $db = $installer.OpenDatabase($msi, 0)
    $summary = $db.SummaryInformation(0)
    try {
        if ($summary.Property(7).Split(';')[0] -ne $Arch) { throw "Wrong MSI platform for $Arch" }
    } finally {
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($summary)
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)
    }
    # Extract the embedded cabinets and check every installed path and byte.
    Invoke-Wix msi decompile $msi -x "$temp\unpacked" -o "$temp\contents.wxs"
    [xml]$contents = Get-Content -LiteralPath "$temp\contents.wxs" -Raw
    if ($contents.Wix.Package.Version -ne $Version) { throw 'Incorrect MSI version.' }
    $files = $contents.GetElementsByTagName('File')
    if ($files.Count -ne @(Get-ChildItem $app -Force -Recurse -File).Count) { throw 'Incorrect MSI file count.' }
    foreach ($file in $files) {
        $path = $file.Name
        $dir = $file.ParentNode.ParentNode
        while ($dir.Id -ne 'INSTALLFOLDER') {
            if ($dir.LocalName -ne 'Directory') { throw "Unexpected MSI destination for $path" }
            $path = Join-Path $dir.Name $path
            $dir = $dir.ParentNode
        }
        if ((Get-FileHash -LiteralPath "$app\$path").Hash -ne
            (Get-FileHash -LiteralPath "$temp\unpacked\File\$($file.Id)").Hash) {
            throw "Incorrect MSI payload: $path"
        }
    }
}

$temp = Join-Path $env:RUNNER_TEMP "dsh-$([guid]::NewGuid())"
$app = "$temp\out\dsh-nsh"
$msi = "$temp\DSH.NSH_$Version.$Arch.msi"
$suffix = if ($Flavor -eq 'offline') { 'Offline' } else { $Arch }
$exe = "$temp\DSH.NSH_$Version.$suffix.exe"
New-Item -Type Directory $temp | Out-Null
try {
    # NSH 0.11 builds the Rust runner for the native host. The upstream offline
    # action supplies resources through the environment, not a second file tree.
    nsh package . --target windows --app-version $Version --icon assets/icon.png --out "$temp\out"
    & "$PSScriptRoot\runtime.ps1" -Arch $Arch -Executable "$app\dsh-nsh.exe"
    $info = Get-Content -LiteralPath "$app\nsh\app.json" -Raw | ConvertFrom-Json
    if ($info.id -ne 'dev.dshnsh.app' -or $info.version -ne $Version -or
        !(Get-Item -LiteralPath "$app\nsh\bundle.nshc").Length) {
        throw 'Incomplete NSH application or incorrect identity/version.'
    }

    Get-WixPackage wix 'F30EF0C74E2A986126539C5780BE93AC24E8136EAF723B1937B26272703AE173'
    Get-WixPackage wixtoolset.bal.wixext '22422B50A925477E33C2B5F78D2965A9A09C6622D17BA5AA5365B20EC662B7C8'
    $bal = "$temp\wixtoolset.bal.wixext\wixext5\WixToolset.BootstrapperApplications.wixext.dll"
    $options = @('-arch', $Arch, '-d', "Version=$Version", '-d', "App=$app", '-pdbtype', 'none')
    Invoke-Wix build "$PSScriptRoot\app.wxs" @options -o $msi
    Invoke-Wix build "$PSScriptRoot\setup.wxs" @options -ext $bal -d "Msi=$msi" -o $exe
    Assert-Installers

    $release = New-Item -Type Directory -Force 'dist/release'
    if (Get-ChildItem $release -Force) { throw 'Expected an empty dist/release directory.' }
    Move-Item -LiteralPath $exe -Destination $release
    if ($Flavor -eq 'standard') { Move-Item -LiteralPath $msi -Destination $release }
} finally {
    Remove-Item -LiteralPath $temp -Recurse -Force
}
