param(
    [Parameter(Mandatory)] [string] $EnvironmentUrl,
    [Parameter(Mandatory)] [guid] $OrganizationId,
    [string] $BackupPath,
    [switch] $Apply
)

$ErrorActionPreference = 'Stop'
$origin = $EnvironmentUrl.TrimEnd('/')
$base = "$origin/api/data/v9.2"
$token = az account get-access-token --resource $origin --query accessToken -o tsv --only-show-errors
if ($LASTEXITCODE -ne 0 -or -not $token) { throw 'Dataverse authentication failed.' }
$headers = @{ Authorization = "Bearer $token"; Accept = 'application/json' }
if ((Invoke-RestMethod "$base/WhoAmI" -Headers $headers).OrganizationId -ne $OrganizationId.ToString()) { throw 'Unexpected Dataverse organization.' }
$table = Invoke-RestMethod "$base/EntityDefinitions(LogicalName='rr_jamsonglink')?`$select=EntitySetName" -Headers $headers
if ($table.EntitySetName -ne 'rr_jamsonglinks') { throw 'Unexpected song link entity set.' }
function Rows([string] $path) {
    $next = "$base/$path"
    $all = [System.Collections.Generic.List[object]]::new()
    while ($next) {
        if (-not $next.StartsWith("$base/", [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected continuation URL.' }
        $page = Invoke-RestMethod $next -Headers $headers
        foreach ($row in $page.value) { $all.Add($row) }
        $next = $page.'@odata.nextLink'
    }
    return $all.ToArray()
}
$songs = @(Rows 'rr_jamsongs?$select=rr_jamsongid,rr_link')
$links = @(Rows 'rr_jamsonglinks?$select=rr_jamsonglinkid,rr_name,rr_url,_rr_songid_value')
$pairs = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
$ids = @{}
foreach ($link in $links) {
    [void]$pairs.Add("$($link._rr_songid_value.ToLowerInvariant())|$($link.rr_url)")
    $ids[$link.rr_jamsonglinkid.ToLowerInvariant()] = $link
}
$migration = [System.Collections.Generic.List[object]]::new()
foreach ($song in $songs) {
    if (-not $song.rr_link) { continue }
    $uri = $null
    if (-not [Uri]::TryCreate($song.rr_link, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -notin @('http', 'https') -or $song.rr_link -match '\s') {
        throw 'A legacy song URL is not a valid HTTP or HTTPS URL; correct it before migration.'
    }
    $id = $song.rr_jamsongid.ToLowerInvariant()
    if ($pairs.Contains("$id|$($song.rr_link)")) { continue }
    if ($ids.ContainsKey($id)) { throw 'A migration link ID is already in use for a different link.' }
    $migration.Add(@{ songId = $id; url = $song.rr_link })
}
Write-Output "Legacy URLs to copy: $($migration.Count)"
if (-not $Apply) { Write-Output 'Dry run only; no records changed.'; return }
if (-not $BackupPath -or (Test-Path -LiteralPath $BackupPath)) { throw 'Provide a new, non-existing backup file path.' }
@{ organization = $OrganizationId.ToString(); songs = @($songs | Where-Object rr_link | Select-Object rr_jamsongid, rr_link) } |
    ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $BackupPath -Encoding utf8
foreach ($item in $migration) {
    $id = $item.songId
    $body = @{ rr_name = 'Video'; rr_url = $item.url; 'rr_SongId@odata.bind' = "/rr_jamsongs($id)" } | ConvertTo-Json -Compress
    $h = $headers.Clone(); $h['If-None-Match'] = '*'
    try {
        Invoke-RestMethod -Method Patch "$base/rr_jamsonglinks($id)" -Headers $h -ContentType 'application/json; charset=utf-8' `
            -Body ([Text.Encoding]::UTF8.GetBytes($body)) | Out-Null
    } catch {
        $existing = Invoke-RestMethod "$base/rr_jamsonglinks($id)?`$select=rr_name,rr_url,_rr_songid_value" -Headers $headers
        if ($existing.rr_name -cne 'Video' -or $existing.rr_url -cne $item.url -or $existing._rr_songid_value -ne $id) { throw }
    }
}
$actual = @(Rows 'rr_jamsonglinks?$select=rr_jamsonglinkid,rr_url,_rr_songid_value')
$verified = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
foreach ($item in $actual) { [void]$verified.Add("$($item._rr_songid_value.ToLowerInvariant())|$($item.rr_url)") }
foreach ($song in $songs | Where-Object rr_link) {
    if (-not $verified.Contains("$($song.rr_jamsongid.ToLowerInvariant())|$($song.rr_link)")) { throw 'A legacy URL was not copied.' }
}
Write-Output "Copied and verified $($migration.Count) legacy URLs. The original columns remain unchanged."
