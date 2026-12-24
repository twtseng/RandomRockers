param(
    [Parameter(Mandatory)] [string] $EnvironmentUrl,
    [Parameter(Mandatory)] [guid] $OrganizationId,
    [Parameter(Mandatory)] [string] $SolutionName,
    [switch] $Apply
)

$ErrorActionPreference = 'Stop'
$origin = $EnvironmentUrl.TrimEnd('/')
$base = "$origin/api/data/v9.2"
$token = az account get-access-token --resource $origin --query accessToken -o tsv --only-show-errors
if ($LASTEXITCODE -ne 0 -or !$token) { throw 'Dataverse authentication failed.' }
$headers = @{ Authorization = "Bearer $token"; Accept = 'application/json' }
if ((Invoke-RestMethod "$base/WhoAmI" -Headers $headers).OrganizationId -ne $OrganizationId.ToString()) { throw 'Unexpected Dataverse organization.' }
$filter = [uri]::EscapeDataString("uniquename eq '$SolutionName'")
$solutions = @((Invoke-RestMethod "$base/solutions?`$select=uniquename,ismanaged&`$filter=$filter" -Headers $headers).value)
if ($solutions.Count -ne 1 -or $solutions[0].ismanaged) { throw 'Expected one unmanaged target solution.' }
$tables = @('rr_jam','rr_jamparticipant','rr_jamsong','rr_jamsonglink','rr_jamsongrole','rr_jamknowledge','rr_jamsuggestion','rr_jammessage','rr_jamslot','rr_jamvolunteer','rr_jamplay','rr_jamplayplayer','rr_jamcommand')
foreach ($table in $tables) {
    $item = Invoke-RestMethod "$base/EntityDefinitions(LogicalName='$table')?`$select=LogicalName" -Headers $headers
    if ($item.LogicalName -ne $table) { throw "Missing table $table." }
    foreach ($column in @('rr_createdbycontact','rr_modifiedbycontact','rr_contactmodifiedon')) {
        $filter = [uri]::EscapeDataString("LogicalName eq '$column'")
        $existing = @((Invoke-RestMethod "$base/EntityDefinitions(LogicalName='$table')/Attributes?`$select=LogicalName&`$filter=$filter" -Headers $headers).value)
        if ($existing.Count) { throw "$table.$column already exists; inspect the schema before retrying." }
    }
}
if (!$Apply) { Write-Output 'Preflight passed. No changes were made.'; return }
function Label([string] $text) {
    return @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ Label = $text; LanguageCode = 1033 }) }
}
function Send([string] $uri, $body) {
    $h = $headers.Clone(); $h['MSCRM.SolutionUniqueName'] = $SolutionName
    $json = $body | ConvertTo-Json -Depth 40 -Compress
    Invoke-RestMethod -Method Post $uri -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) | Out-Null
}
foreach ($table in $tables) {
    foreach ($kind in @('Created','Modified')) {
        $schema = "rr_${kind}ByContact"
        Send "$base/RelationshipDefinitions" @{
            '@odata.type' = 'Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata'
            SchemaName = "${table}_${kind}ByContact"; ReferencedEntity = 'contact'; ReferencingEntity = $table
            Lookup = @{
                '@odata.type' = 'Microsoft.Dynamics.CRM.LookupAttributeMetadata'; SchemaName = $schema
                DisplayName = (Label "$kind by contact"); RequiredLevel = @{ Value = 'None' }
                IsAuditEnabled = @{ Value = $true }
            }
        }
    }
    Send "$base/EntityDefinitions(LogicalName='$table')/Attributes" @{
        '@odata.type' = 'Microsoft.Dynamics.CRM.DateTimeAttributeMetadata'; SchemaName = 'rr_ContactModifiedOn'
        DisplayName = (Label 'Contact modified on'); RequiredLevel = @{ Value = 'None' }
        Format = 'DateAndTime'; DateTimeBehavior = @{ Value = 'UserLocal' }; IsAuditEnabled = @{ Value = $true }
    }
    foreach ($column in @('rr_createdbycontact', 'rr_modifiedbycontact')) {
        $uri = "$base/EntityDefinitions(LogicalName='$table')/Attributes(LogicalName='$column')"
        $attribute = Invoke-RestMethod $uri -Headers $headers
        if (!$attribute.IsAuditEnabled.Value) {
            if (!$attribute.IsAuditEnabled.CanBeChanged) { throw "Auditing cannot be enabled on $table.$column." }
            $attribute.IsAuditEnabled.Value = $true
            $h = $headers.Clone(); $h['MSCRM.SolutionUniqueName'] = $SolutionName; $h['MSCRM.MergeLabels'] = 'true'
            $json = $attribute | ConvertTo-Json -Depth 100 -Compress
            Invoke-RestMethod -Method Put $uri -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) | Out-Null
        }
    }
    Write-Output "$table contact audit schema created."
}
$entities = ($tables | ForEach-Object { "<entity>$_</entity>" }) -join ''
Send "$base/PublishXml" @{ ParameterXml = "<importexportxml><entities>$entities</entities></importexportxml>" }
foreach ($table in $tables) {
    foreach ($column in @('rr_createdbycontact', 'rr_modifiedbycontact', 'rr_contactmodifiedon')) {
        $attribute = Invoke-RestMethod "$base/EntityDefinitions(LogicalName='$table')/Attributes(LogicalName='$column')?`$select=LogicalName,IsAuditEnabled" -Headers $headers
        if (!$attribute.IsAuditEnabled.Value) { throw "Auditing verification failed on $table.$column." }
    }
    foreach ($kind in @('Created','Modified')) {
        $relationship = Invoke-RestMethod "$base/RelationshipDefinitions(SchemaName='${table}_${kind}ByContact')/Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata?`$select=ReferencingEntityNavigationPropertyName" -Headers $headers
        if ($relationship.ReferencingEntityNavigationPropertyName -ne "rr_${kind}ByContact") { throw "Unexpected navigation property on $table; inspect before deploying the portal." }
    }
}
Write-Output 'Published contact audit schema. Re-export the solution and validate permissions before deploying the app.'
