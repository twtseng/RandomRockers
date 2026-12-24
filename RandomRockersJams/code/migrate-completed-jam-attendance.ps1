param(
    [Parameter(Mandatory)] [string] $EnvironmentUrl,
    [Parameter(Mandatory)] [guid] $OrganizationId,
    [string] $BackupPath,
    [Nullable[int]] $ExpectedCount,
    [switch] $Apply
)

$ErrorActionPreference = 'Stop'
$origin = $EnvironmentUrl.TrimEnd('/')
$base = "$origin/api/data/v9.2"
$token = az account get-access-token --resource $origin --query accessToken -o tsv --only-show-errors
if ($LASTEXITCODE -ne 0 -or !$token) { throw 'Dataverse authentication failed.' }
$headers = @{ Authorization = "Bearer $token"; Accept = 'application/json' }
if ((Invoke-RestMethod "$base/WhoAmI" -Headers $headers).OrganizationId -ne $OrganizationId.ToString()) { throw 'Unexpected Dataverse organization.' }
$fetch = '<fetch><entity name="rr_jamparticipant"><attribute name="rr_jamparticipantid"/><attribute name="rr_participationstatus"/><attribute name="rr_jamid"/><filter type="or"><condition attribute="rr_participationstatus" operator="eq" value="Going"/><condition attribute="rr_participationstatus" operator="null"/></filter><link-entity name="rr_jam" from="rr_jamid" to="rr_jamid" alias="jam"><filter><condition attribute="rr_jamstatus" operator="eq" value="Ended"/></filter></link-entity></entity></fetch>'
$next = "$base/rr_jamparticipants?fetchXml=$([uri]::EscapeDataString($fetch))"
$rows = [Collections.Generic.List[object]]::new()
$visited = [Collections.Generic.HashSet[string]]::new()
while ($next) {
    if (!$next.StartsWith("$base/", [StringComparison]::OrdinalIgnoreCase) -or !$visited.Add($next)) { throw 'Unexpected continuation URL.' }
    $page = Invoke-RestMethod $next -Headers $headers
    foreach ($row in $page.value) {
        if (!$row.'@odata.etag' -or !$row._rr_jamid_value -or $row.rr_participationstatus -notin @($null, 'Going')) { throw 'Unexpected participant selected for migration.' }
        $rows.Add($row)
    }
    $next = $page.'@odata.nextLink'
}
Write-Output "Completed-jam participants to change from Going to Went: $($rows.Count)."
if (!$Apply) { Write-Output 'Dry run only; no records changed.'; return }
if ($null -ne $ExpectedCount -and $rows.Count -ne $ExpectedCount) { throw 'Migration count changed since preflight; inspect before proceeding.' }
if (!$BackupPath -or (Test-Path -LiteralPath $BackupPath)) { throw 'Provide a new backup file path outside source control.' }
@{ organization = $OrganizationId.ToString(); participants = @($rows.ToArray()) } | ConvertTo-Json -Depth 15 |
    Out-File -LiteralPath $BackupPath -Encoding utf8 -NoClobber
foreach ($group in ($rows | Group-Object _rr_jamid_value)) {
    $jam = Invoke-RestMethod "$base/rr_jams($($group.Name))?`$select=rr_jamstatus" -Headers $headers
    if ($jam.rr_jamstatus -cne 'Ended') { throw 'A selected jam is no longer completed; stopped without changing its participants.' }
    foreach ($row in $group.Group) {
        $uri = "$base/rr_jamparticipants($($row.rr_jamparticipantid))"
        $h = $headers.Clone(); $h['If-Match'] = $row.'@odata.etag'
        Invoke-RestMethod -Method Patch $uri -Headers $h -ContentType 'application/json; charset=utf-8' -Body '{"rr_participationstatus":"Went"}' | Out-Null
        $actual = Invoke-RestMethod "$uri`?`$select=rr_participationstatus,_rr_jamid_value" -Headers $headers
        if ($actual.rr_participationstatus -cne 'Went' -or $actual._rr_jamid_value -ne $row._rr_jamid_value) { throw 'Participant migration verification failed.' }
    }
}
Write-Output "Updated and verified $($rows.Count) participants. Roles, sign-ups, play history and website contact provenance were not changed."
