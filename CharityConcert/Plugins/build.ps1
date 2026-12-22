$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$key = Join-Path $PSScriptRoot 'CharityConcert.snk'
if (-not (Test-Path -LiteralPath $key)) {
    $rsa = [Security.Cryptography.RSACryptoServiceProvider]::new(2048)
    try { [IO.File]::WriteAllBytes($key, $rsa.ExportCspBlob($true)) } finally { $rsa.Dispose() }
}
& dotnet build (Join-Path $PSScriptRoot 'CharityConcert.Plugins.csproj') --configuration Release --nologo
if ($LASTEXITCODE -ne 0) { throw 'Plugin build failed.' }

$source = Join-Path $PSScriptRoot 'bin\Release\net462\CharityConcert.Plugins.dll'
$assembly = [Reflection.AssemblyName]::GetAssemblyName($source)
$root = Join-Path $PSScriptRoot '..\src'
$folder = Join-Path $root 'PluginAssemblies\CharityConcert.Plugins-8b13ca70-48b9-4eba-9d4c-000000000070'
New-Item -ItemType Directory -Path $folder -Force | Out-Null
Copy-Item -LiteralPath $source -Destination (Join-Path $folder 'CharityConcert.Plugins.dll') -Force
$fullName = $assembly.FullName
$solutionPath = Join-Path $root 'Other\Solution.xml'
$solution = [xml](Get-Content -LiteralPath $solutionPath -Raw)
$assemblyRoot = $solution.SelectSingleNode("/ImportExportXml/SolutionManifest/RootComponents/RootComponent[@type='91' and @id='{8b13ca70-48b9-4eba-9d4c-000000000070}']")
if ($null -eq $assemblyRoot) { throw 'Plugin assembly root component is missing from Solution.xml.' }
if ($assemblyRoot.GetAttribute('schemaName') -cne $fullName) {
    $assemblyRoot.SetAttribute('schemaName', $fullName)
    $solution.Save($solutionPath)
}
$typeName = "CharityConcert.Plugins.SongVolunteering, $fullName"
$metadata = @"
<?xml version="1.0" encoding="utf-8"?>
<PluginAssembly FullName="$fullName" PluginAssemblyId="8b13ca70-48b9-4eba-9d4c-000000000070" CustomizationLevel="1">
  <IsolationMode>2</IsolationMode>
  <SourceType>0</SourceType>
  <IntroducedVersion>1.0.0.0</IntroducedVersion>
  <FileName>/PluginAssemblies/CharityConcert.Plugins-8b13ca70-48b9-4eba-9d4c-000000000070/CharityConcert.Plugins.dll</FileName>
  <PluginTypes>
    <PluginType AssemblyQualifiedName="$typeName" PluginTypeId="8b13ca70-48b9-4eba-9d4c-000000000071" Name="CharityConcert.Plugins.SongVolunteering">
      <FriendlyName>Charity Concert song volunteering</FriendlyName>
    </PluginType>
  </PluginTypes>
</PluginAssembly>
"@
[IO.File]::WriteAllText((Join-Path $folder 'CharityConcert.Plugins.dll.data.xml'), $metadata)

$steps = @(
    @{ Id = '72'; Entity = 'cha_song'; Message = 'Create'; Stage = 40; Filter = '' },
    @{ Id = '73'; Entity = 'cha_song'; Message = 'Update'; Stage = 40; Filter = 'cha_title' },
    @{ Id = '74'; Entity = 'cha_rolevolunteer'; Message = 'Create'; Stage = 20; Filter = '' },
    @{ Id = '75'; Entity = 'cha_rolevolunteer'; Message = 'Delete'; Stage = 20; Filter = '' },
    @{ Id = '76'; Entity = 'cha_rolevolunteer'; Message = 'Update'; Stage = 20; Filter = 'ownerid,cha_songroleid,statecode' },
    @{ Id = '77'; Entity = 'cha_songrole'; Message = 'Create'; Stage = 20; Filter = '' },
    @{ Id = '78'; Entity = 'cha_songrole'; Message = 'Update'; Stage = 20; Filter = 'cha_finalperformerid,cha_songid' },
    @{ Id = '95'; Entity = 'cha_song'; Message = 'Create'; Stage = 20; Filter = '' },
    @{ Id = '96'; Entity = 'cha_song'; Message = 'Update'; Stage = 20; Filter = 'cha_playorder,cha_selected' }
)
$messages = @{ Create = '9ebdbb1b-ea3e-db11-86a7-000a3a5473e8'; Update = '20bebb1b-ea3e-db11-86a7-000a3a5473e8'; Delete = 'a1bdbb1b-ea3e-db11-86a7-000a3a5473e8' }
$stepFolder = Join-Path $root 'SdkMessageProcessingSteps'
New-Item -ItemType Directory -Path $stepFolder -Force | Out-Null
foreach ($step in $steps) {
    $id = "8b13ca70-48b9-4eba-9d4c-0000000000$($step.Id)"
    $xml = @"
<?xml version="1.0" encoding="utf-8"?>
<SdkMessageProcessingStep Name="CharityConcert.Plugins.SongVolunteering: $($step.Message) of $($step.Entity)" SdkMessageProcessingStepId="{$id}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <SdkMessageId>$($messages[$step.Message])</SdkMessageId>
  <PluginTypeName>$typeName</PluginTypeName>
  <PrimaryEntity>$($step.Entity)</PrimaryEntity>
  <PluginTypeId>8b13ca70-48b9-4eba-9d4c-000000000071</PluginTypeId>
  <AsyncAutoDelete>0</AsyncAutoDelete>
  <FilteringAttributes>$($step.Filter)</FilteringAttributes>
  <InvocationSource>1</InvocationSource>
  <Mode>0</Mode>
  <Rank>1</Rank>
  <EventHandlerTypeCode>4602</EventHandlerTypeCode>
  <Stage>$($step.Stage)</Stage>
  <IsCustomizable>1</IsCustomizable>
  <IsHidden>0</IsHidden>
  <SupportedDeployment>0</SupportedDeployment>
  <IntroducedVersion>1.0.0.0</IntroducedVersion>
  <SdkMessageProcessingStepImages />
</SdkMessageProcessingStep>
"@
    [IO.File]::WriteAllText((Join-Path $stepFolder "{$id}.xml"), $xml)
}
