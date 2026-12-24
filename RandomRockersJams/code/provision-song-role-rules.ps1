param(
    [Parameter(Mandatory)] [string] $EnvironmentUrl,
    [Parameter(Mandatory)] [guid] $OrganizationId,
    [Parameter(Mandatory)] [ValidatePattern('^[A-Za-z0-9_]+$')] [string] $SolutionName,
    [switch] $Apply
)
$ErrorActionPreference = 'Stop'
$origin = $EnvironmentUrl.TrimEnd('/')
$base = "$origin/api/data/v9.2"
$token = az account get-access-token --resource $origin --query accessToken -o tsv --only-show-errors
if ($LASTEXITCODE -ne 0 -or !$token) { throw 'Dataverse authentication failed.' }
$headers = @{ Authorization = "Bearer $token"; Accept = 'application/json' }
if ((Invoke-RestMethod "$base/WhoAmI" -Headers $headers).OrganizationId -ne $OrganizationId.ToString()) { throw 'Unexpected Dataverse organization.' }
$solutions = @((Invoke-RestMethod "$base/solutions?`$select=solutionid,ismanaged&`$filter=uniquename%20eq%20'$SolutionName'" -Headers $headers).value)
if ($solutions.Count -ne 1 -or $solutions[0].ismanaged) { throw 'Expected one unmanaged target solution.' }
$table = Invoke-RestMethod "$base/EntityDefinitions(LogicalName='rr_jamsong')?`$select=LogicalName&`$expand=Attributes(`$select=LogicalName)" -Headers $headers
if (@($table.Attributes | Where-Object LogicalName -eq 'rr_rolerules').Count) { throw 'Role rules column already exists; inspect before proceeding.' }
if (!$Apply) { Write-Output 'Song role rules schema preflight passed. No changes were made.'; return }
$label = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ Label = 'Role compatibility rules'; LanguageCode = 1033 }) }
$body = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.MemoAttributeMetadata'; SchemaName = 'rr_RoleRules'; AttributeType = 'Memo';
    DisplayName = $label; RequiredLevel = @{ Value = 'None' }; MaxLength = 10000; Format = 'TextArea'; IsAuditEnabled = @{ Value = $true } }
$h = $headers.Clone(); $h['MSCRM.SolutionUniqueName'] = $SolutionName
Invoke-RestMethod -Method Post "$base/EntityDefinitions(LogicalName='rr_jamsong')/Attributes" -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 20 -Compress))) | Out-Null
$publish = @{ ParameterXml = '<importexportxml><entities><entity>rr_jamsong</entity></entities></importexportxml>' } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post "$base/PublishXml" -Headers $h -ContentType 'application/json' -Body $publish | Out-Null
$attribute = Invoke-RestMethod "$base/EntityDefinitions(LogicalName='rr_jamsong')/Attributes(LogicalName='rr_rolerules')/Microsoft.Dynamics.CRM.MemoAttributeMetadata?`$select=LogicalName,MaxLength,IsAuditEnabled" -Headers $headers
if ($attribute.LogicalName -ne 'rr_rolerules' -or $attribute.MaxLength -ne 10000 -or !$attribute.IsAuditEnabled.Value) { throw 'Role rules column verification failed; inspect partial deployment.' }
Write-Output 'Published and verified audited song role rules column. Deploy plugin, read logic, and pages together.'
