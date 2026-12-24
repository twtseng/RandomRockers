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
$solutions = @((Invoke-RestMethod "$base/solutions?`$select=solutionid,uniquename,ismanaged&`$filter=uniquename%20eq%20'$SolutionName'" -Headers $headers).value)
if ($solutions.Count -ne 1 -or $solutions[0].ismanaged) { throw 'Expected one unmanaged target solution.' }
$existing = @((Invoke-RestMethod "$base/EntityDefinitions?`$select=LogicalName&`$filter=LogicalName%20eq%20'rr_jamlink'" -Headers $headers).value)
if ($existing.Count) { throw 'Jam link table already exists; inspect any partial deployment before retrying.' }
foreach ($name in @('rr_Jam_JamLink','rr_jamlink_CreatedByContact','rr_jamlink_ModifiedByContact')) {
    if (@((Invoke-RestMethod "$base/RelationshipDefinitions?`$select=SchemaName&`$filter=SchemaName%20eq%20'$name'" -Headers $headers).value).Count) { throw "Relationship already exists: $name." }
}
Invoke-RestMethod "$base/EntityDefinitions(LogicalName='rr_jam')?`$select=LogicalName" -Headers $headers | Out-Null
if (!$Apply) { Write-Output 'Jam links schema preflight passed. No changes were made.'; return }
function Label($text) {
    @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ Label = $text; LanguageCode = 1033 }) }
}
function Send($uri, $body) {
    $h = $headers.Clone(); $h['MSCRM.SolutionUniqueName'] = $SolutionName
    $json = $body | ConvertTo-Json -Depth 40 -Compress
    Invoke-RestMethod -Method Post $uri -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) | Out-Null
}
Send "$base/EntityDefinitions" @{
    '@odata.type' = 'Microsoft.Dynamics.CRM.EntityMetadata'; SchemaName = 'rr_JamLink'; EntitySetName = 'rr_jamlinks'
    DisplayName = (Label 'Jam Link'); DisplayCollectionName = (Label 'Jam Links'); OwnershipType = 'UserOwned'
    HasNotes = $false; HasActivities = $false; IsAuditEnabled = @{ Value = $true }
    Attributes = @(
        @{ '@odata.type' = 'Microsoft.Dynamics.CRM.StringAttributeMetadata'; SchemaName = 'rr_Name'; AttributeType = 'String'
           DisplayName = (Label 'Text'); RequiredLevel = @{ Value = 'ApplicationRequired' }; IsPrimaryName = $true
           MaxLength = 200; FormatName = @{ Value = 'Text' }; IsAuditEnabled = @{ Value = $true } },
        @{ '@odata.type' = 'Microsoft.Dynamics.CRM.StringAttributeMetadata'; SchemaName = 'rr_Url'; AttributeType = 'String'
           DisplayName = (Label 'URL'); RequiredLevel = @{ Value = 'ApplicationRequired' }; MaxLength = 2048
           FormatName = @{ Value = 'Text' }; IsAuditEnabled = @{ Value = $true } },
        @{ '@odata.type' = 'Microsoft.Dynamics.CRM.DateTimeAttributeMetadata'; SchemaName = 'rr_ContactModifiedOn'
           DisplayName = (Label 'Contact modified on'); RequiredLevel = @{ Value = 'None' }; Format = 'DateAndTime'
           DateTimeBehavior = @{ Value = 'UserLocal' }; IsAuditEnabled = @{ Value = $true } }
    )
}
Send "$base/PublishXml" @{ ParameterXml = '<importexportxml><entities><entity>rr_jamlink</entity></entities></importexportxml>' }
Send "$base/RelationshipDefinitions" @{
    '@odata.type' = 'Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata'
    SchemaName = 'rr_Jam_JamLink'; ReferencedEntity = 'rr_jam'; ReferencingEntity = 'rr_jamlink'
    Lookup = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.LookupAttributeMetadata'; SchemaName = 'rr_JamId'
        DisplayName = (Label 'Jam'); RequiredLevel = @{ Value = 'ApplicationRequired' }; IsAuditEnabled = @{ Value = $true } }
}
foreach ($kind in @('Created','Modified')) {
    Send "$base/RelationshipDefinitions" @{
        '@odata.type' = 'Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata'
        SchemaName = "rr_jamlink_${kind}ByContact"; ReferencedEntity = 'contact'; ReferencingEntity = 'rr_jamlink'
        Lookup = @{ '@odata.type' = 'Microsoft.Dynamics.CRM.LookupAttributeMetadata'; SchemaName = "rr_${kind}ByContact"
            DisplayName = (Label "$kind by contact"); RequiredLevel = @{ Value = 'None' }; IsAuditEnabled = @{ Value = $true } }
    }
}
Send "$base/PublishXml" @{ ParameterXml = '<importexportxml><entities><entity>rr_jamlink</entity></entities></importexportxml>' }
foreach ($column in @('rr_jamid','rr_createdbycontact','rr_modifiedbycontact')) {
    $uri = "$base/EntityDefinitions(LogicalName='rr_jamlink')/Attributes(LogicalName='$column')"
    $attribute = $null
    for ($attempt = 0; $attempt -lt 6; $attempt++) {
        try { $attribute = Invoke-RestMethod $uri -Headers $headers; break }
        catch {
            if ($attempt -eq 5 -or !$_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 404) { throw }
            Start-Sleep -Seconds 2
        }
    }
    if (!$attribute.IsAuditEnabled.Value) {
        if (!$attribute.IsAuditEnabled.CanBeChanged) { throw "Cannot enable audit on $column." }
        $attribute.IsAuditEnabled.Value = $true
        $h = $headers.Clone(); $h['MSCRM.SolutionUniqueName'] = $SolutionName; $h['MSCRM.MergeLabels'] = 'true'
        Invoke-RestMethod -Method Put $uri -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes(($attribute | ConvertTo-Json -Depth 100 -Compress))) | Out-Null
    }
}
Send "$base/PublishXml" @{ ParameterXml = '<importexportxml><entities><entity>rr_jamlink</entity></entities></importexportxml>' }
$table = Invoke-RestMethod "$base/EntityDefinitions(LogicalName='rr_jamlink')?`$select=MetadataId,EntitySetName,IsAuditEnabled" -Headers $headers
if ($table.EntitySetName -ne 'rr_jamlinks' -or !$table.IsAuditEnabled.Value) { throw 'Jam link table verification failed.' }
foreach ($column in @('rr_name','rr_url','rr_jamid','rr_createdbycontact','rr_modifiedbycontact','rr_contactmodifiedon')) {
    $verified = $false
    for ($attempt = 0; $attempt -lt 6; $attempt++) {
        $attribute = Invoke-RestMethod "$base/EntityDefinitions(LogicalName='rr_jamlink')/Attributes(LogicalName='$column')?`$select=LogicalName,IsAuditEnabled" -Headers $headers
        if ($attribute.LogicalName -eq $column -and $attribute.IsAuditEnabled.Value) { $verified = $true; break }
        if ($attempt -lt 5) { Start-Sleep -Seconds 2 }
    }
    if (!$verified) { throw "Audit verification failed for $column." }
}
foreach ($pair in @(@('rr_Jam_JamLink','rr_JamId'),@('rr_jamlink_CreatedByContact','rr_CreatedByContact'),@('rr_jamlink_ModifiedByContact','rr_ModifiedByContact'))) {
    $relationship = Invoke-RestMethod "$base/RelationshipDefinitions(SchemaName='$($pair[0])')/Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata?`$select=ReferencingEntityNavigationPropertyName" -Headers $headers
    if ($relationship.ReferencingEntityNavigationPropertyName -cne $pair[1]) { throw 'Unexpected jam link navigation property.' }
}
$filter = [uri]::EscapeDataString("_solutionid_value eq $($solutions[0].solutionid) and componenttype eq 1 and objectid eq $($table.MetadataId)")
if (@((Invoke-RestMethod "$base/solutioncomponents?`$select=objectid&`$filter=$filter" -Headers $headers).value).Count -ne 1) { throw 'Jam link table is not in the target solution.' }
Write-Output 'Published and verified audited Jam Links schema. Configure global authenticated read-only table permission before deploying the read logic and portal.'
