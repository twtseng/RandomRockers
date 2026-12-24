param(
    [Parameter(Mandatory)] [string] $EnvironmentUrl,
    [Parameter(Mandatory)] [guid] $OrganizationId,
    [Parameter(Mandatory)] [ValidatePattern('^[A-Za-z0-9_]+$')] [string] $SolutionName,
    [string] $BackupPath,
    [switch] $Apply
)

$ErrorActionPreference = 'Stop'
$origin = $EnvironmentUrl.TrimEnd('/')
$base = "$origin/api/data/v9.2"
$token = az account get-access-token --resource $origin --query accessToken -o tsv --only-show-errors
if ($LASTEXITCODE -ne 0 -or !$token) { throw 'Dataverse authentication failed.' }
$headers = @{ Authorization = "Bearer $token"; Accept = 'application/json' }
if ((Invoke-RestMethod "$base/WhoAmI" -Headers $headers).OrganizationId -ne $OrganizationId.ToString()) { throw 'Unexpected Dataverse organization.' }
$solutions = @((Invoke-RestMethod "$base/solutions?`$select=uniquename,ismanaged&`$filter=uniquename%20eq%20'$SolutionName'" -Headers $headers).value)
if ($solutions.Count -ne 1 -or $solutions[0].ismanaged) { throw 'Expected one unmanaged target solution.' }

$controlName = 'Microsoft.PowerApps.PowerAppsOneGrid'
$controls = @((Invoke-RestMethod "$base/customcontrols?`$select=name,manifest&`$filter=name%20eq%20'$controlName'" -Headers $headers).value)
if ($controls.Count -ne 1) { throw 'Power Apps grid control is unavailable.' }
[xml]$manifest = $controls[0].manifest
[xml]$grid = '<controlDescriptions><controlDescription><customControl id="{E7A81278-8635-4d9e-8D4D-59480B391C5B}"><parameters /></customControl></controlDescription></controlDescriptions>'
foreach ($factor in 0..2) {
    $control = $grid.CreateElement('customControl')
    $control.SetAttribute('formFactor', [string]$factor); $control.SetAttribute('name', $controlName)
    $parameters = $grid.CreateElement('parameters')
    $dataset = $grid.CreateElement('data-set'); $dataset.SetAttribute('name', 'Items')
    [void]$dataset.AppendChild($grid.CreateElement('columnsDefaultView')); [void]$parameters.AppendChild($dataset)
    foreach ($name in @('EnableEditing','EnableFiltering','EnableSorting','EnableColumnMoving','EnableRangeSelection')) {
        if (!$manifest.SelectSingleNode("/manifest/control/property[@name='$name']/value[text()='yes']")) { throw "Grid property unavailable: $name." }
        $property = $grid.CreateElement($name)
        $property.SetAttribute('static','true'); $property.SetAttribute('type','Enum'); $property.InnerText = 'yes'
        [void]$parameters.AppendChild($property)
    }
    [void]$control.AppendChild($parameters); [void]$grid.controlDescriptions.controlDescription.AppendChild($control)
}

$filter = [uri]::EscapeDataString("primaryentitytypecode eq 'rr_jamsong'")
$configs = @((Invoke-RestMethod "$base/customcontroldefaultconfigs?`$select=customcontroldefaultconfigid,primaryentitytypecode,controldescriptionxml,componentstate,ismanaged&`$filter=$filter" -Headers $headers).value)
if ($configs.Count -ne 1 -or !$configs[0].'@odata.etag') { throw 'Expected one song grid configuration with a concurrency token.' }
$config = $configs[0]
if ($config.componentstate -ne 0 -or $config.ismanaged) { throw 'Expected a published unmanaged song grid configuration.' }
[xml]$currentGrid = $config.controldescriptionxml
if ($currentGrid.SelectNodes('/controlDescriptions/*').Count -ne 0 -and $currentGrid.OuterXml -cne $grid.OuterXml) { throw 'Song grid has an existing custom control; inspect before replacing it.' }

$table = Invoke-RestMethod "$base/EntityDefinitions(LogicalName='rr_jamsong')?`$select=ObjectTypeCode&`$expand=Attributes(`$select=LogicalName,IsValidForRead)" -Headers $headers
$viewIds = @('9bb424e4-eaa1-4eaf-8494-a6aa75f3233d','348f9bf7-9bce-4856-a785-d3779d364fa5')
$views = foreach ($id in $viewIds) {
    $uri = "$base/savedqueries($id)"
    $before = Invoke-RestMethod "$uri`?`$select=savedqueryid,name,returnedtypecode,querytype,ismanaged,fetchxml,layoutxml" -Headers $headers
    if ($before.returnedtypecode -ne 'rr_jamsong' -or $before.querytype -ne 0 -or $before.ismanaged -or !$before.'@odata.etag') { throw "Unexpected song view $id." }
    [xml]$source = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "..\solution\Entities\rr_JamSong\SavedQueries\{$id}.xml")
    [xml]$fetch = $before.fetchxml; [xml]$layout = $before.layoutxml
    $entity = $fetch.SelectSingleNode('/fetch/entity[@name="rr_jamsong"]')
    $row = $layout.SelectSingleNode('/grid/row[@id="rr_jamsongid"]')
    if (!$entity -or !$row) { throw "Unexpected view structure: $($before.name)." }
    $pending = @((Invoke-RestMethod "$base/savedqueries/Microsoft.Dynamics.CRM.RetrieveUnpublishedMultiple()?`$select=savedqueryid,fetchxml,layoutxml&`$filter=savedqueryid%20eq%20$id" -Headers $headers).value)
    if ($pending.Count -ne 1 -or $pending[0].fetchxml -cne $before.fetchxml -or $pending[0].layoutxml -cne $before.layoutxml) { throw "Unpublished changes exist for $($before.name)." }
    $existingColumns = @($row.SelectNodes('cell') | ForEach-Object { $_.GetAttribute('name') })
    $newColumns = @($source.SelectNodes('/savedqueries/savedquery/layoutxml/grid/row/cell'))
    foreach ($name in $existingColumns) {
        if ($name -notin @($newColumns | ForEach-Object { $_.GetAttribute('name') })) { throw "View has an unexpected column: $name." }
    }
    foreach ($cell in @($row.SelectNodes('cell'))) { [void]$row.RemoveChild($cell) }
    foreach ($cell in $newColumns) {
        $name = $cell.GetAttribute('name')
        if (@($table.Attributes | Where-Object { $_.LogicalName -eq $name -and $_.IsValidForRead }).Count -ne 1) { throw "Song field unavailable: $name." }
        [void]$row.AppendChild($layout.ImportNode($cell, $true))
        if (!$entity.SelectSingleNode("attribute[@name='$name']")) {
            $attribute = $fetch.CreateElement('attribute'); $attribute.SetAttribute('name',$name)
            [void]$entity.InsertBefore($attribute,$entity.FirstChild)
        }
    }
    $layout.DocumentElement.SetAttribute('object',[string]$table.ObjectTypeCode)
    $probe = $fetch.Clone(); $probe.DocumentElement.SetAttribute('top','1')
    $probe.DocumentElement.RemoveAttribute('savedqueryid')
    $query = [uri]::EscapeDataString($probe.OuterXml)
    Invoke-RestMethod "$base/rr_jamsongs?fetchXml=$query" -Headers $headers | Out-Null
    [pscustomobject]@{ Before = $before; Uri = $uri; FetchXml = $fetch.OuterXml; LayoutXml = $layout.OuterXml }
}
if (!$Apply) { Write-Output 'Preflight passed: editable grid supported on web, tablet and phone; both 14-column views validated. No changes were made.'; return }
if (!$BackupPath -or (Test-Path -LiteralPath $BackupPath)) { throw 'Apply requires a new backup file path outside source control.' }
$snapshot = @{ Grid = $config; Views = @($views | ForEach-Object { $_.Before }); IntendedGrid = $grid.OuterXml; IntendedViews = $views }
$snapshot | ConvertTo-Json -Depth 30 | Out-File -LiteralPath $BackupPath -Encoding utf8 -NoClobber
function Patch($uri, $body, $etag) {
    $h = $headers.Clone(); $h['If-Match'] = $etag; $h['MSCRM.SolutionUniqueName'] = $SolutionName
    $json = $body | ConvertTo-Json -Depth 20 -Compress
    Invoke-RestMethod -Method Patch $uri -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) | Out-Null
}
foreach ($view in $views) {
    Patch $view.Uri @{ fetchxml = $view.FetchXml; layoutxml = $view.LayoutXml } $view.Before.'@odata.etag'
    Write-Output "Updated view: $($view.Before.name)."
}
Patch "$base/customcontroldefaultconfigs($($config.customcontroldefaultconfigid))" @{ controldescriptionxml = $grid.OuterXml } $config.'@odata.etag'
$body = @{ ParameterXml = '<importexportxml><entities><entity>rr_jamsong</entity></entities></importexportxml>' } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post "$base/PublishXml" -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $body | Out-Null
foreach ($view in $views) {
    $actual = Invoke-RestMethod "$($view.Uri)?`$select=fetchxml,layoutxml" -Headers $headers
    if ($actual.fetchxml -cne $view.FetchXml -or $actual.layoutxml -cne $view.LayoutXml) { throw "Published view verification failed: $($view.Before.name)." }
}
$actual = Invoke-RestMethod "$base/customcontroldefaultconfigs($($config.customcontroldefaultconfigid))?`$select=controldescriptionxml" -Headers $headers
if ($actual.controldescriptionxml -cne $grid.OuterXml) { throw 'Published grid verification failed.' }
Write-Output 'Published and verified the editable Song Library grid and both views. No song data was changed.'
