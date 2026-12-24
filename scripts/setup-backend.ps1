#Requires -Version 5.1
[CmdletBinding()]
param([switch]$WithML, [switch]$ReproduceModels, [switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$ml = Join-Path $root 'ml-service'
$python = Join-Path $ml '.venv\Scripts\python.exe'
if ($ReproduceModels -and $CheckOnly) { throw 'Choose either -CheckOnly or -ReproduceModels' }
if ($ReproduceModels) { $WithML = $true }

function Run-Checked($exe, [string[]]$arguments) {
    & $exe @arguments
    if ($LASTEXITCODE -ne 0) { throw "$exe failed (exit $LASTEXITCODE)" }
}

function Install-Models {
    $release = 'compatibility.json','compatibility.joblib','denial_risk.json','denial_risk.joblib'
    $found = @($release | Where-Object { Test-Path "artifacts\$_" })
    if ($found.Count -eq 4) { Write-Host 'Existing model files preserved; verify trusted pins before startup.'; return }
    if ($found.Count) { throw 'Partial release present. Restore the matching release before proceeding.' }
    # Keep generated data and machine-specific evaluation reports out of the source tree.
    $build = Join-Path $ml ".venv\build-$([guid]::NewGuid())"
    New-Item -ItemType Directory -Path $build | Out-Null
    foreach ($name in 'app','training') { Copy-Item $name $build -Recurse }
    Push-Location $build
    try {
        New-Item -ItemType Directory -Path data,artifacts,reports | Out-Null
        foreach ($module in 'training.generate','training.train','training.evaluate') {
            Run-Checked $python @('-E','-m',$module)
        }
        foreach ($file in $release) {
            [IO.File]::Copy("$build\artifacts\$file", "$ml\artifacts\$file", $false)
        }
        Write-Host "Review the training output and $build\reports before approving either pin."
    } finally { Pop-Location }
}

Push-Location $root
try {
    $node = [version](& node -p 'process.versions.node')
    $npm = [version](& npm.cmd --version)
    if ($node.Major -ne 24 -or $npm.Major -lt 11) { throw 'Use Node.js 24.x with npm 11 or newer.' }
    Write-Host "Node $node, npm $npm"
    if (!$CheckOnly) {
        foreach ($file in 'backend\.env','backend\.env.groq','ml-service\.env') {
            if (!(Test-Path $file)) { Copy-Item "$file.example" $file }
        }
        Run-Checked npm.cmd @('--prefix','backend','ci','--include=dev','--no-audit','--no-fund')
    }
    # Prisma validates syntax only. Never pass personal database URLs to these commands.
    $oldPool = $env:DATABASE_URL
    $oldDirect = $env:DIRECT_URL
    try {
        $env:DATABASE_URL = $env:DIRECT_URL = 'postgresql://localhost:5432/setup_only'
        Run-Checked node @('backend/node_modules/prisma/build/index.js','validate','--schema','backend/prisma/schema.prisma')
        if (!$CheckOnly) {
            Run-Checked node @('backend/node_modules/prisma/build/index.js','generate','--schema','backend/prisma/schema.prisma')
        }
    } finally {
        $env:DATABASE_URL = $oldPool
        $env:DIRECT_URL = $oldDirect
    }
    if ($WithML) {
        Push-Location $ml
        try {
            $versionCheck = 'import sys,platform;print(sys.version.split()[0]);sys.exit(0 if sys.version_info[:2]==(3,14) and platform.machine().lower() in (''amd64'',''x86_64'') and sys.maxsize>2**32 and sys.implementation.name==''cpython'' else 1)'
            if (!(Test-Path $python)) {
                if ($CheckOnly) { throw 'Missing ML virtual environment. Run setup with -WithML.' }
                Run-Checked py @('-3.14','-c',$versionCheck)
                Run-Checked py @('-3.14','-m','venv','.venv')
            }
            Run-Checked $python @('-I','-c',$versionCheck)
            if (!$CheckOnly) {
                Run-Checked $python @('-I','-m','pip','install','--only-binary=:all:','-r','requirements.txt')
            }
            Run-Checked $python @('-I','-m','pip','check')
            Run-Checked $python @('-I','-c','from importlib.metadata import version;from pathlib import Path;assert all(version(n)==v for n,v in (line.split(''=='') for line in Path(''requirements.txt'').read_text().splitlines() if ''=='' in line))')
            if ($ReproduceModels) { Install-Models }
        } finally { Pop-Location }
    }
    $checks = @('backend/scripts/start-dev.js','--check')
    if ($WithML) { $checks += '--ml' }
    & node @checks
    if ($LASTEXITCODE -eq 2 -and !$CheckOnly) {
        Write-Warning 'Dependencies installed. Configuration incomplete; see docs/frontend-team-setup.md.'
    } elseif ($LASTEXITCODE) { throw 'Readiness checks failed.' }
} finally { Pop-Location }
