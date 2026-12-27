param(
    [Parameter(Mandatory)][ValidateSet('x64', 'arm64')][string]$Arch,
    [Parameter(Mandatory)][string]$Path
)
$ErrorActionPreference = 'Stop'
$reader = [System.Reflection.PortableExecutable.PEReader]::new([IO.File]::OpenRead($Path))
try {
    $headers = $reader.PEHeaders
    $machine = @{x64 = 'Amd64'; arm64 = 'Arm64'}[$Arch]
    if ($headers.CoffHeader.Machine -ne $machine -or $headers.PEHeader.Magic -ne 'PE32Plus' -or
        $headers.IsDll -ne ($Path -like '*.dll')) {
        throw "Expected a $Arch PE image: $Path"
    }
} finally { $reader.Dispose() }
