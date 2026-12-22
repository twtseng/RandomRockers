param([Parameter(Mandatory)][string]$Package)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}

$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Package).Path)
try {
    function Read-PackageXml([string]$Name) {
        $entry = $zip.GetEntry($Name)
        Assert-True ($null -ne $entry) "Missing package entry: $Name"
        $reader = [IO.StreamReader]::new($entry.Open())
        try { return [xml]$reader.ReadToEnd() } finally { $reader.Dispose() }
    }

    $solution = Read-PackageXml 'solution.xml'
    $custom = Read-PackageXml 'customizations.xml'
    Assert-True ($solution.ImportExportXml.SolutionManifest.UniqueName -eq 'CharityConcert') 'Incorrect solution name.'
    Assert-True ($solution.ImportExportXml.SolutionManifest.Managed -eq '0') 'Package must be unmanaged.'
    Assert-True ($solution.ImportExportXml.SolutionManifest.LocalizedNames.LocalizedName.description -eq 'Charity Concert') 'Incorrect solution display name.'

    $expected = @{
        cha_concert = @('cha_name', 'cha_date')
        cha_song = @('cha_title', 'cha_artist', 'cha_link', 'cha_durmins', 'cha_concertid', 'cha_selected', 'cha_playorder')
        cha_songrole = @('cha_name', 'cha_songid', 'cha_roletype', 'cha_finalperformerid')
        cha_rolevolunteer = @('cha_name', 'cha_songroleid')
        cha_donation = @('cha_name', 'cha_songid', 'cha_amount')
    }
    $entities = @($custom.ImportExportXml.Entities.Entity)
    Assert-True ($entities.Count -eq 5) 'The solution must contain exactly five tables.'
    $metadata = @{}
    foreach ($entity in $entities) {
        $table = $entity.EntityInfo.entity
        $name = $table.GetAttribute('Name')
        Assert-True ($expected.ContainsKey($name)) "Unexpected table: $name"
        $metadata[$name] = $table
        $columns = @($table.attributes.attribute | Where-Object { $_.IsCustomField -eq '1' } | ForEach-Object { $_.LogicalName })
        Assert-True (@(Compare-Object $expected[$name] $columns).Count -eq 0) "Unexpected business columns on $name."
        $primary = @($table.attributes.attribute | Where-Object { $_.DisplayMask -match 'PrimaryName' })
        Assert-True ($primary.Count -eq 1) "$name needs exactly one primary name."
        Assert-True ($table.OwnershipTypeMask -eq 'UserOwned') "$name must use Dataverse ownership."
        Assert-True (@($entity.FormXml.forms.systemform).Count -eq 1) "$name needs one main form."
        foreach ($type in @('0', '4', '64')) {
            $matching = @($entity.SavedQueries.savedqueries.savedquery | Where-Object { $_.querytype -eq $type })
            Assert-True ($matching.Count -ge 1) "$name is missing view type $type."
        }
    }

    $relationships = @($custom.ImportExportXml.EntityRelationships.EntityRelationship)
    Assert-True ($relationships.Count -eq 5) 'Expected five lookup relationships.'
    foreach ($relationship in $relationships) {
        $description = $relationship.SelectSingleNode('RelationshipDescription/Descriptions/Description[@languagecode="1033"]')
        Assert-True ($null -ne $description -and $description.HasAttribute('description')) "Relationship is missing its localized description: $($relationship.Name)"
        $relationshipRoles = @($relationship.SelectNodes('EntityRelationshipRoles/EntityRelationshipRole'))
        Assert-True ($relationshipRoles.Count -eq 2) "Relationship needs both entity roles: $($relationship.Name)"
        foreach ($roleType in @('0', '1')) {
            $role = @($relationshipRoles | Where-Object { $_.RelationshipRoleType -eq $roleType })
            Assert-True ($role.Count -eq 1) "Relationship needs exactly one entity role of type ${roleType}: $($relationship.Name)"
            Assert-True (-not [string]::IsNullOrWhiteSpace($role[0].NavigationPropertyName)) "Relationship role needs a navigation property: $($relationship.Name)"
        }
        $referencingRole = @($relationshipRoles | Where-Object { $_.RelationshipRoleType -eq '1' })[0]
        Assert-True ($referencingRole.NavPaneDisplayOption -eq 'UseCollectionName' -and
            $referencingRole.NavPaneArea -eq 'Details' -and
            $referencingRole.NavPaneOrder -eq '10000') "Relationship needs associated navigation metadata: $($relationship.Name)"
        $source = $relationship.ReferencingEntityName
        $attribute = $relationship.ReferencingAttributeName
        $lookup = @($metadata[$source].attributes.attribute | Where-Object { $_.LogicalName -eq $attribute -and $_.Type -eq 'lookup' })
        Assert-True ($lookup.Count -eq 1) "Relationship has no matching lookup: $source.$attribute"
        Assert-True ($relationship.ReferencedEntityName -eq 'SystemUser' -or $metadata.ContainsKey($relationship.ReferencedEntityName)) 'Unknown relationship target.'
        Assert-True ($relationship.CascadeDelete -eq 'Restrict') 'Dependent records must not cascade-delete.'
    }

    $roles = @($metadata.cha_songrole.attributes.attribute | Where-Object { $_.LogicalName -eq 'cha_roletype' })
    $labels = @($roles[0].optionset.options.option | ForEach-Object { $_.labels.label.description })
    Assert-True (@(Compare-Object @('Vocal', 'Guitar', 'Bass', 'Drums', 'Keys') $labels).Count -eq 0) 'Incorrect song-role choices.'
    $amount = @($metadata.cha_donation.attributes.attribute | Where-Object { $_.LogicalName -eq 'cha_amount' })[0]
    Assert-True ($amount.Type -eq 'money' -and [decimal]$amount.MinValue -eq 0.01) 'Donation must have a positive currency amount.'

    $app = $custom.ImportExportXml.AppModules.AppModule
    Assert-True ($app.UniqueName -eq 'cha_CharityConcert') 'App is missing.'
    Assert-True ($app.LocalizedNames.LocalizedName.description -eq 'Charity Concert') 'Incorrect app display name.'
    $appTables = @($app.AppModuleComponents.AppModuleComponent | Where-Object { $_.type -eq '1' } | ForEach-Object { $_.schemaName })
    Assert-True (@(Compare-Object @($expected.Keys) $appTables).Count -eq 0) 'App does not include all five tables.'
    $subareas = @($custom.ImportExportXml.AppModuleSiteMaps.AppModuleSiteMap.SiteMap.Area.Group.SubArea)
    $navigation = @($subareas | Where-Object { $_.HasAttribute('Entity') } | ForEach-Object { $_.Entity })
    Assert-True (@(Compare-Object @($expected.Keys) $navigation).Count -eq 0) 'Sitemap does not include all five tables.'
    foreach ($page in @('songvolunteering', 'songadministration')) {
        $subarea = @($subareas | Where-Object { $_.Id -eq $page })
        Assert-True ($subarea.Count -eq 1 -and $subarea[0].Url -eq ('$webresource:cha_' + $page + '.html')) "Missing song page navigation: $page"
        Assert-True ($subarea[0].Privilege.Entity -eq $(if ($page -eq 'songadministration') { 'cha_songrole' } else { 'cha_rolevolunteer' })) "Song page needs a table privilege gate: $page"
    }
    $settings = @($custom.ImportExportXml.environmentvariabledefinitions.environmentvariabledefinition)
    foreach ($schema in @('cha_CurrentConcert', 'cha_StartTime', 'cha_BandSwitchMins')) {
        Assert-True (@($settings | Where-Object { $_.schemaname -eq $schema }).Count -eq 1) "Missing or duplicate environment variable: $schema"
    }
    $startSetting = @($settings | Where-Object { $_.schemaname -eq 'cha_StartTime' })[0]
    $switchSetting = @($settings | Where-Object { $_.schemaname -eq 'cha_BandSwitchMins' })[0]
    Assert-True ($startSetting.type -eq '100000000') 'StartTime must store concert-local HH:mm text.'
    Assert-True ($switchSetting.type -eq '100000001' -and $switchSetting.defaultvalue -eq '0') 'BandSwitchMins must be numeric, defaulting to zero.'
    $setlistNavigation = @($subareas | Where-Object { $_.Id -eq 'setlist' })
    Assert-True ($setlistNavigation.Count -eq 1 -and $setlistNavigation[0].Url -eq '$webresource:cha_setlist.html' -and
        $setlistNavigation[0].Privilege.Entity -eq 'cha_song' -and $setlistNavigation[0].Privilege.Privilege -eq 'Read') 'Concert Set List navigation is missing.'

    $resources = @($custom.ImportExportXml.WebResources.WebResource)
    foreach ($resource in $resources) {
        Assert-True ($null -ne $zip.GetEntry($resource.FileName.TrimStart('/'))) "Missing web resource: $($resource.Name)"
        if ($resource.Name -like '*.css') {
            Assert-True ($resource.WebResourceType -eq '2') "Stylesheets must use CSS web resource type 2 so browsers can apply them: $($resource.Name)"
        }
    }
    foreach ($name in @('cha_songvolunteering.html', 'cha_songadministration.html', 'cha_songpages.js', 'cha_songpages.css', 'cha_setlist.html', 'cha_setlist.js')) {
        Assert-True (@($resources | Where-Object { $_.Name -eq $name }).Count -eq 1) "Missing song page resource: $name"
    }

    $securityRoles = @($custom.ImportExportXml.Roles.Role)
    foreach ($roleName in @('Charity Concert Participant', 'Charity Concert Organizer')) {
        Assert-True (@($securityRoles | Where-Object { $_.name -eq $roleName }).Count -eq 1) "Missing security role: $roleName"
    }
    $participant = @($securityRoles | Where-Object { $_.name -eq 'Charity Concert Participant' })[0]
    $organizer = @($securityRoles | Where-Object { $_.name -eq 'Charity Concert Organizer' })[0]
    $participantPrivileges = @($participant.RolePrivileges.RolePrivilege)
    Assert-True (@($participantPrivileges | Where-Object { $_.name -eq 'prvWritecha_songrole' }).Count -eq 0) 'Participants must not select final performers.'
    Assert-True (@($participantPrivileges | Where-Object { $_.name -match '^prv(Assign|Share)cha_(rolevolunteer|donation)$' }).Count -eq 0) 'Participants must not reassign volunteering or donation ownership.'
    Assert-True (@($participantPrivileges | Where-Object { $_.name -eq 'prvDeletecha_rolevolunteer' -and $_.level -eq 'Basic' }).Count -eq 1) 'Withdrawal must be restricted to owned registrations.'
    Assert-True (@($organizer.RolePrivileges.RolePrivilege | Where-Object { $_.name -eq 'prvWritecha_songrole' -and $_.level -eq 'Global' }).Count -eq 1) 'Organizers must be able to select performers for all songs.'
    foreach ($privilege in $participantPrivileges) {
        Assert-True (@($organizer.RolePrivileges.RolePrivilege | Where-Object { $_.name -eq $privilege.name -and $_.level -in @($privilege.level, 'Global') }).Count -eq 1) "Organizer is missing participant capability: $($privilege.name)"
    }

    $assemblies = @($custom.ImportExportXml.SolutionPluginAssemblies.PluginAssembly)
    Assert-True ($assemblies.Count -eq 1 -and $assemblies[0].IsolationMode -eq '2') 'Missing sandboxed volunteering plugin assembly.'
    Assert-True ($null -ne $zip.GetEntry($assemblies[0].FileName.TrimStart('/'))) 'Missing compiled plugin assembly.'
    $assemblyRoots = @($solution.ImportExportXml.SolutionManifest.RootComponents.RootComponent | Where-Object { $_.type -eq '91' })
    foreach ($assembly in $assemblies) {
        $matchingRoots = @($assemblyRoots | Where-Object {
            $_.GetAttribute('schemaName') -ceq $assembly.FullName -and
            $_.GetAttribute('id') -and [guid]$_.GetAttribute('id') -eq [guid]$assembly.PluginAssemblyId
        })
        Assert-True ($matchingRoots.Count -eq 1) "Plugin assembly must be declared as a root component by ID and full assembly name: $($assembly.FullName)"
    }
    $steps = @($custom.ImportExportXml.SdkMessageProcessingSteps.SdkMessageProcessingStep)
    $expectedSteps = @('cha_song:Create:40', 'cha_song:Update:40', 'cha_rolevolunteer:Create:20',
        'cha_rolevolunteer:Delete:20', 'cha_rolevolunteer:Update:20', 'cha_songrole:Create:20', 'cha_songrole:Update:20',
        'cha_song:Create:20', 'cha_song:Update:20')
    $actualSteps = @($steps | ForEach-Object { "$($_.PrimaryEntity):$($_.Name.Split(':')[1].Trim().Split(' ')[0]):$($_.Stage)" })
    Assert-True (@(Compare-Object $expectedSteps $actualSteps).Count -eq 0) 'Missing volunteering server-side registrations.'
    Assert-True (@($steps | Where-Object { $_.Mode -ne '0' -or $_.InvocationSource -ne '1' }).Count -eq 0) 'Volunteering must use synchronous pipeline steps.'
    $orderStep = @($steps | Where-Object { $_.PrimaryEntity -eq 'cha_song' -and $_.Stage -eq '20' -and $_.FilteringAttributes -eq 'cha_playorder,cha_selected' })
    Assert-True ($orderStep.Count -eq 1) 'PlayOrder and Selected need a synchronous server-side update guard.'
    Assert-True (@($zip.Entries | Where-Object { $_.FullName -like '*.data.xml' }).Count -eq 0) 'Unprocessed web-resource metadata leaked into package.'
    $song = @($entities | Where-Object { $_.EntityInfo.entity.GetAttribute('Name') -eq 'cha_song' })[0]
    $form = $song.FormXml.forms.systemform.form
    $link = $metadata.cha_song.SelectSingleNode("attributes/attribute[LogicalName='cha_link']")
    Assert-True ($link.Type -eq 'nvarchar' -and $link.Format -eq 'url' -and [int]$link.MaxLength -eq 2000) 'Song Link must be a URL field supporting video links.'
    $duration = $metadata.cha_song.SelectSingleNode("attributes/attribute[LogicalName='cha_durmins']")
    Assert-True ($duration.Type -eq 'decimal' -and [int]$duration.Precision -eq 2 -and [decimal]$duration.MinValue -eq 0) 'Song DurMins must support nonnegative fractional minutes.'
    $order = $metadata.cha_song.SelectSingleNode("attributes/attribute[LogicalName='cha_playorder']")
    Assert-True ($order.Type -eq 'int' -and [int]$order.MinValue -eq 1) 'PlayOrder must be a positive whole number.'
    $orderControl = $form.SelectSingleNode(".//control[@datafieldname='cha_playorder']")
    Assert-True ($null -ne $orderControl -and $orderControl.disabled -eq 'true') 'Song form order must be read only; organizers edit it on Song Administration or Concert Set List.'
    $selectedView = $song.SelectSingleNode("SavedQueries/savedqueries/savedquery[LocalizedNames/LocalizedName/@description='Selected Songs']")
    Assert-True ($selectedView.fetchxml.fetch.entity.order[0].attribute -eq 'cha_playorder') 'Selected Songs must sort by performance order.'
    foreach ($column in @('cha_link', 'cha_durmins')) {
        Assert-True ($null -ne $form.SelectSingleNode(".//control[@datafieldname='$column']")) "Song form is missing $column."
        foreach ($view in @($song.SavedQueries.savedqueries.savedquery | Where-Object { $_.querytype -eq '0' })) {
            Assert-True ($null -ne $view.SelectSingleNode("fetchxml/fetch/entity/attribute[@name='$column']") -and
                $null -ne $view.SelectSingleNode("layoutxml/grid/row/cell[@name='$column']")) "Song list view is missing $column."
        }
    }
    Assert-True ($form.events.event.Handlers.Handler.functionName -eq 'CharityConcert.songOnLoad') 'Current Concert form handler is missing.'
    $hidden = $form.SelectSingleNode(".//cell[control/@datafieldname='cha_concertid']")
    Assert-True ($hidden.GetAttribute('visible') -eq 'false') 'Concert must be hidden on the Song form.'
    Write-Host 'Package checks passed: tables, relationships, forms, views, song pages, set list, timing settings, security roles, and nine synchronous plugin steps.'
} finally {
    $zip.Dispose()
}
