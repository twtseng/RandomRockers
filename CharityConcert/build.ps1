param([string]$PacCommand = 'pac')

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

& (Join-Path $PSScriptRoot 'Plugins\build.ps1')
& dotnet build (Join-Path $PSScriptRoot 'tests\PluginTests\PluginTests.csproj') --configuration Release --nologo
if ($LASTEXITCODE -ne 0) { throw 'Plugin test build failed.' }
& (Join-Path $PSScriptRoot 'tests\PluginTests\bin\Release\net462\PluginTests.exe')
if ($LASTEXITCODE -ne 0) { throw 'Plugin tests failed.' }
& node --test (Join-Path $PSScriptRoot 'tests\forms.test.cjs') (Join-Path $PSScriptRoot 'tests\songpages.test.cjs') (Join-Path $PSScriptRoot 'tests\setlist.test.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Page and form tests failed.' }

$package = Join-Path $PSScriptRoot 'bin\CharityConcert.zip'
New-Item -ItemType Directory -Path (Split-Path $package) -Force | Out-Null
if (Test-Path -LiteralPath $package) { Remove-Item -LiteralPath $package }
$output = @(& $PacCommand solution pack --zipfile $package --folder (Join-Path $PSScriptRoot 'src') --packagetype Unmanaged 2>&1)
$exitCode = $LASTEXITCODE
$output | ForEach-Object { Write-Host $_ }
if ($exitCode -ne 0 -or ($output -join "`n") -notmatch 'Unmanaged Pack complete\.' -or
    ($output -join "`n") -match 'not defined in customizations|not present\.|Error:') {
    throw 'Solution packaging failed or reported missing components.'
}

& (Join-Path $PSScriptRoot 'tests\Test-Solution.ps1') -Package $package
Write-Host "Built and validated: $package"
