param(
    [Parameter(Mandatory)] [string] $EnvironmentUrl,
    [Parameter(Mandatory)] [guid] $OrganizationId,
    [Parameter(Mandatory)] [string] $SolutionName
)

$ErrorActionPreference = 'Stop'
$origin = $EnvironmentUrl.TrimEnd('/')
$base = "$origin/api/data/v9.2"
$token = az account get-access-token --resource $origin --query accessToken -o tsv --only-show-errors
if ($LASTEXITCODE -ne 0 -or -not $token) { throw 'Dataverse authentication failed.' }
$headers = @{ Authorization = "Bearer $token"; Accept = 'application/json' }
if ((Invoke-RestMethod "$base/WhoAmI" -Headers $headers).OrganizationId -ne $OrganizationId.ToString()) { throw 'Unexpected Dataverse organization.' }
$filter = [uri]::EscapeDataString("uniquename eq '$SolutionName'")
$solutions = @((Invoke-RestMethod "$base/solutions?`$select=solutionid,uniquename,ismanaged&`$filter=$filter" -Headers $headers).value)
if ($solutions.Count -ne 1 -or $solutions[0].ismanaged) { throw 'Expected one unmanaged target solution.' }
$filter = [uri]::EscapeDataString("LogicalName eq 'rr_jamsonglink'")
if (@((Invoke-RestMethod "$base/EntityDefinitions?`$select=LogicalName&`$filter=$filter" -Headers $headers).value).Count) {
    throw 'Song link table already exists; inspect it before rerunning.'
}
$filter = [uri]::EscapeDataString("SchemaName eq 'rr_JamSong_JamSongLink'")
if (@((Invoke-RestMethod "$base/RelationshipDefinitions?`$select=SchemaName&`$filter=$filter" -Headers $headers).value).Count) {
    throw 'Song link relationship already exists; inspect it before rerunning.'
}
function Label([string] $text) {
    return @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ Label = $text; LanguageCode = 1033 }) }
}
function Send([string] $uri, $body) {
    $h = $headers.Clone(); $h['MSCRM.SolutionUniqueName'] = $SolutionName
    $json = $body | ConvertTo-Json -Depth 40 -Compress
    Invoke-RestMethod -Method Post $uri -Headers $h -ContentType 'application/json; charset=utf-8' `
        -Body ([Text.Encoding]::UTF8.GetBytes($json)) | Out-Null
}
Send "$base/EntityDefinitions" @{
    '@odata.type' = 'Microsoft.Dynamics.CRM.EntityMetadata'
    SchemaName = 'rr_JamSongLink'; EntitySetName = 'rr_jamsonglinks'
    DisplayName = (Label 'Jam Song Link'); DisplayCollectionName = (Label 'Jam Song Links')
    OwnershipType = 'UserOwned'; HasNotes = $false; HasActivities = $false
    Attributes = @(@{
        '@odata.type' = 'Microsoft.Dynamics.CRM.StringAttributeMetadata'; SchemaName = 'rr_Name'; AttributeType = 'String'
        DisplayName = (Label 'Text'); RequiredLevel = @{ Value = 'ApplicationRequired' }; IsPrimaryName = $true
        MaxLength = 200; FormatName = @{ Value = 'Text' }
    })
}
Send "$base/PublishXml" @{ ParameterXml = '<importexportxml><entities><entity>rr_jamsonglink</entity></entities></importexportxml>' }
Send "$base/EntityDefinitions(LogicalName='rr_jamsonglink')/Attributes" @{
    '@odata.type' = 'Microsoft.Dynamics.CRM.StringAttributeMetadata'; SchemaName = 'rr_Url'; AttributeType = 'String'
    DisplayName = (Label 'URL'); RequiredLevel = @{ Value = 'ApplicationRequired' }; MaxLength = 2048; FormatName = @{ Value = 'Text' }
}
Send "$base/RelationshipDefinitions" @{
    '@odata.type' = 'Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata'
    SchemaName = 'rr_JamSong_JamSongLink'; ReferencedEntity = 'rr_jamsong'; ReferencingEntity = 'rr_jamsonglink'
    Lookup = @{
        '@odata.type' = 'Microsoft.Dynamics.CRM.LookupAttributeMetadata'; SchemaName = 'rr_SongId'
        DisplayName = (Label 'Song'); RequiredLevel = @{ Value = 'ApplicationRequired' }
    }
}
Send "$base/PublishXml" @{ ParameterXml = '<importexportxml><entities><entity>rr_jamsonglink</entity></entities></importexportxml>' }
$table = Invoke-RestMethod "$base/EntityDefinitions(LogicalName='rr_jamsonglink')?`$select=MetadataId,LogicalName,EntitySetName" -Headers $headers
if ($table.EntitySetName -ne 'rr_jamsonglinks') { throw 'Unexpected song link entity set name.' }
$relationship = Invoke-RestMethod "$base/RelationshipDefinitions(SchemaName='rr_JamSong_JamSongLink')/Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata?`$select=ReferencingEntityNavigationPropertyName" -Headers $headers
if ($relationship.ReferencingEntityNavigationPropertyName -ne 'rr_SongId') { throw 'Unexpected song link navigation property; inspect the relationship before migration.' }
$filter = [uri]::EscapeDataString("_solutionid_value eq $($solutions[0].solutionid) and componenttype eq 1 and objectid eq $($table.MetadataId)")
if (@((Invoke-RestMethod "$base/solutioncomponents?`$select=objectid&`$filter=$filter" -Headers $headers).value).Count -ne 1) {
    throw 'Song link table is not in the expected solution.'
}
Write-Output 'Song link schema published. Configure authenticated read-only access before deploying the portal.'
