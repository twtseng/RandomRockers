# RandomRockersJams

Source for the Random Rockers jam-management app, its Dataverse solution, and the Jam Organizer Power Pages site.

## Contents

- `solution/` - unpacked unmanaged `RandomRockersJams` solution exported from production on December 23, 2026. It contains the app, Dataverse components, and site configuration. Binary assets are excluded from Git; two song-view FetchXML attribute lists retain their equivalent local ordering.
- `code/Portal/` - portal page source and Node.js tests.
- `code/Plugins/` - .NET Framework 4.6.2 Dataverse plugin source.
- `code/PluginTests/` - standalone plugin test runner.

## Requirements

- Power Platform CLI (`pac`) for solution pack/import operations.
- Node.js for the portal tests.
- .NET SDK with .NET Framework 4.6.2 reference assemblies (restored through NuGet) for plugin builds/tests.
- The original Jam Organizer strong-name private key, kept outside this repository at `..\private-keys\JamOrganizer.snk` in this workspace. Do not generate a replacement key: the deployed plugin registration uses the public key associated with the existing key.

## Test

From this directory, run the portal tests:

```powershell
node --test .\code\Portal\*.test.js
```

For a local browser preview with fictional sample data, run:

```powershell
node .\code\Portal\preview-server.js
```

Open `http://127.0.0.1:4173/`. Refresh after changing the portal source. Sample changes are kept in the browser's local storage; use **Reset sample data** to restore them. The preview does not connect to Dataverse, and not every production action is simulated.

Run the plugin test program with the path to the existing private key:

```powershell
dotnet run --project .\code\PluginTests\PluginTests.csproj -c Release --property:StrongNameKeyPath="$(Resolve-Path ..\private-keys\JamOrganizer.snk)"
```

The test project is a console runner, not an `xUnit`/`NUnit` project. The explicit `StrongNameKeyPath` property is required for compilation and is passed to the referenced plugin project.

## Solution workflow

Use the unpacked solution as the source of truth for Dataverse customizations. After changing solution components, pack it as an **unmanaged** solution with `pac solution pack`, then validate the package in a development environment before importing elsewhere. Never commit environment credentials, access tokens, or the signing key.

The app requires two distinct, site-specific Power Pages web roles: **Administrators** and **Jam participants**. Before deploying, create or verify the Jam participants role for the Jam site, assign it only to the intended contacts, and verify both role IDs and their site associations. Configure the Jam command plugin step's unsecure configuration as `administrator-role-guid;jam-participants-role-guid` for the target site. The exported IDs are production-specific and must not be reused blindly in another environment. Verify the portal role/contact intersect schema and role-filtered search in a non-production environment. Missing, invalid, swapped, or wrong-site IDs deny access or may grant unintended access. Recheck configuration if the site is recreated.

All signed-in users can read the app. Only contacts in Jam participants or Administrators can issue edit commands or search the participant directory; the search returns only active named contacts in Jam participants. Existing jam-admin and attendance restrictions still apply. A jam admin must also have one of those two web roles to edit. Admin removal deletes jam sign-ups, not play history or messages; self-dropout retains the participant record. Verify the relevant Dataverse relationship cascade behaviors before deployment. Review all Power Pages table permissions and Web API settings in the target environment: signed-in users need reads and the scoped command create/read permissions, but no direct writes to the app data tables that bypass the command plugin. Deploy the plugin, site page, role configuration and permissions together; test viewer, participant and administrator accounts before enabling access.

Jam participants and Administrators can edit a song's duration and manage multiple named HTTP(S) links from All songs or a jam. These are shared library details and affect every jam using the song. A conflicting edit must be refreshed before saving. Jam admins can change another participant's attendance and select any Going participant for a song role; selecting someone who has not volunteered adds their sign-up. The picker groups existing volunteers separately. Selections cannot change during that song's active play, and moving someone away from Going clears their selected roles without deleting sign-ups or history.

In a jam's Add song dialog, **Songs attendees know** finds library songs using recorded part knowledge. Going participants (Went for ended jams) are selected by default; Tentative participants are optional. By default, results have a compatible suggested lineup covering every part. The **Part coverage** selector can instead include songs with more than half of their parts covered; exactly half does not qualify. These results rank by coverage, identify uncovered parts, and retain all compatibility rules. A separate disclosure lists selected attendees who know each part. Optionally require at least two knowledgeable attendees or filter by artist or band. When the bounded search cannot finish, the UI warns that some coverage could not be fully checked; a proven partial lineup can still appear with an **At least** count. Invalid song rules do not produce verified matches. Songs already in the jam, including removed songs, are excluded. Suggestions do not assign performers.

General compatibility rules treat bass (unless named as keyboard bass), guitar, banjo, mandolin, ukulele, violin, fiddle, cello and harp as stringed instruments: a player cannot cover two stringed parts at once. Drums conflict with another instrument, but instrumentalists may sing. Keys may be combined with bass or guitar; switching between instruments may be required. A player must still have recorded knowledge for each part. Unrecognized part names are treated as instruments for drum conflicts, but not automatically classified as stringed. In **Edit details → Part compatibility**, song editors can allow or warn about a specific pair, overriding the general rules across all jams for that song. Overrides do not change existing assignments. Performer selections warn about conflicts but allow an explicit override; warnings are client-side guidance, not server-enforced restrictions.

Site administrators can remove a library part from the song editor after confirmation. This permanently deletes recorded knowledge for that part and removes its compatibility overrides (unless another library part has the same name). Existing jam roles, sign-ups, and play history remain; future suggestions no longer include the removed part. Invalid saved compatibility settings must be cleared before removing a part.

For an environment missing the compatibility schema, run `code\provision-song-role-rules.ps1 -EnvironmentUrl <url> -OrganizationId <id> -SolutionName <name>` for read-only preflight, then add `-Apply` to publish the audited `rr_rolerules` column on `rr_jamsong`. The column stores validated song-specific overrides; no separate table or direct portal write permission is needed. Deploy the updated signed plugin and `jam-live-read` server logic before the three pages. New pages and server reads require the column. Verify signed-in rule editing, warnings, and recommendations; re-export and merge subsequent solution changes before packaging.

All songs can sort by column and optionally display the recorded names of people who know each part. Only the site Administrators web role can permanently delete a library song and its links, associated knowledge and jam records, including song-specific messages and play history; a song in progress cannot be deleted. Deploy the portal, updated `jam-live-read` server logic, and command plugin together. Confirm the configured administrator role, relationship behavior, and server-side authorization in a non-production environment first; direct table writes must remain unavailable to portal users.

### Model-driven Song Library grid

`code\configure-song-library-grid.ps1` configures the modern Power Apps grid with inline editing on web, tablet and phone. It expands the Active and Inactive Jam Song Library views to include Name, Artist, Duration (minutes), legacy Video Link, Owner, Status, Status Reason, website contact provenance and standard Dataverse creation/modification information. System-managed audit columns remain read-only; internal identifiers and platform bookkeeping fields are omitted. Links and song parts are related rows, not song-table columns. The Video Link column is legacy: editing it does not change the website's current multi-link records; manage those separately in the song-links table or website dialog.

Run the script with `-EnvironmentUrl`, `-OrganizationId` and `-SolutionName` for a read-only preflight. It validates the installed grid manifest, field availability, both FetchXML queries, unpublished view changes and existing grid settings. To publish, also supply `-Apply -BackupPath <new-private-file-outside-source-control>`; it backs up the views and grid configuration, uses concurrency checks, publishes only the song table and verifies the published configuration. It never changes song records. Re-export the solution after subsequent changes.

### Song links deployment

The song-link changes require a new `rr_jamsonglink` table in the unmanaged solution, with `rr_name` (text, 200), `rr_url` (text, 2048) and `rr_songid` (song lookup). The entity set must be `rr_jamsonglinks` and the lookup navigation property `rr_SongId`. `code\provision-song-links-schema.ps1` requires an Azure CLI identity with solution customization privileges. In production its initial publish failed after creating the table; publishing again and creating the remaining components completed the schema. It verifies the organization and solution but stops if the table or relationship already exists; inspect any partial creation before retrying. Export and unpack the updated solution after provisioning.

Give the site's authenticated-user role a global **read-only** Power Pages table permission for `rr_jamsonglink`, following the existing `rr_jammessage` permission pattern. Do not grant direct create, update, delete, append or append-to permissions. Test access as a signed-in viewer, participant and administrator; all writes must go through the command plugin. Provision and publish the table and permission before activating the updated plugin, server logic and page.

During a maintenance window, prevent song-link changes through the old and new interfaces until cutover is complete. Back up the environment, verify the Azure CLI account and target organization, then run `code\migrate-song-links.ps1` without `-Apply` to check the legacy `rr_link` values. It requires the new table and rejects invalid HTTP(S) URLs rather than silently dropping them. Resolve any invalid values, then run it with `-Apply -BackupPath <new-private-file>`; it backs up and copies each legacy URL as a link named `Video`, verifies the copies, and leaves `rr_link` unchanged. Keep the backup outside source control. Complete the plugin, read-logic and page deployment together and verify the migrated links, edits, permissions and deletion before reopening access. Old clients can still write `rr_link`, so refresh or retire them at cutover and do not rely on that column for subsequent changes.

`code\Portal\profile-roles.liquid` is inserted into the shared Header web template's profile dropdown. Deploy changes to this snippet to the Header separately from the jam pages. Its substitution block is intended to render the signed-in user's escaped role names per request with header output caching enabled; verify this with separate signed-in users after deployment.

Jam-song notes and messages are stored in Dataverse. All signed-in site users can read them; Going participants with an editor web role can edit notes, and Going or Tentative participants with an editor web role can post messages. The command plugin enforces these rules and rejects conflicting note edits. The site's authenticated-user role needs a global, read-only table permission for `rr_jammessage`; do not grant direct portal writes.

The jam detail page checks the selected jam's records every 5 seconds; the full dataset, including the song library, is reconciled every 30 seconds. The jam list and All songs pages use the 30-second full refresh. A newly suggested song missing from the local library triggers an immediate full read. A full refresh also runs when returning to a visible tab. Background refresh pauses while a dialog, editable field, or save is active to avoid discarding work. Chat separately checks the active jam every 10 seconds, including while composing, without replacing the input; failed refreshes are retried. The browser-local preview shares changes only between tabs in the same browser profile, not between devices or users.

Deploy the updated `jam-live-read` server logic before the page: scoped reads require it to confirm the requested jam in each response, and the page rejects an older server that does not confirm the scope. The server validates jam IDs and uses fixed filters, including relationship filters for slots, volunteers, and play players. Test the connector and table permissions with signed-in users before rollout; direct Dataverse query timings do not measure the Power Pages path.

The local changes require `rr_isremoved` (Yes/No, default No) and `rr_removalreason` (multiline text, maximum 4000 characters) on `rr_jamsuggestion`, and `rr_description` (multiline text, maximum 4000 characters) on `rr_jam`, included in the environment's solution and read configuration. Create and publish them before deploying the updated read logic, portal, and plugin together. Removed songs retain suggestions, volunteers, notes, messages, and play history and are restored at the end of the set list. Cancelling sets the jam status to `Cancelled` without deleting its records or notifying participants.

Ending a started jam sets its status to `Ended` and retains its play records. Stop any current song first; ended jams cannot be restarted.

Ending a jam through the website also saves `Went` for its `Going` participants (including legacy rows without a participation status). Tentative and DroppedOut participants are unchanged. The conversion retains administrator flags, selected players, sign-ups and recorded plays. Went participants retain the same completed-jam capabilities they had as Going, including administrator corrections, notes and chat. Went is only accepted for ended jams; older clients sending Going for an ended jam are normalized to Went. The Past Jams list includes a Went count, and completed-jam attendance controls offer Went instead of Going.

Run `code\migrate-completed-jam-attendance.ps1 -EnvironmentUrl <url> -OrganizationId <id>` to preview the existing completed-jam backfill. Add `-Apply -BackupPath <new-private-file-outside-source-control> -ExpectedCount <preview-count>` only after deploying the new plugin and portal together; the count guard stops if the selection has changed. It backs up the selected rows, verifies each jam is still Ended, uses participant concurrency tokens and verifies each update. It changes only participation status, not roles or history. This administrative migration leaves website contact provenance unchanged; standard Dataverse auditing records the migration actor. If interrupted or a concurrent edit is detected, inspect the backup and successfully changed rows before retrying.

### Jam descriptions and links

The jams list includes descriptions and named links. Each jam's detail page also displays its links. Jam administrators and site administrators can add, edit and remove HTTP(S) links using **Manage links**; ordinary participants and other signed-in users can view them. Edits and removals require the previous text and URL, so stale edits cannot silently replace another user's change. Link records track website contact provenance, and deleting a jam removes only that jam's links.

For an environment missing this schema, run `code\provision-jam-links-schema.ps1 -EnvironmentUrl <url> -OrganizationId <id> -SolutionName <name>` for a read-only preflight. Add `-Apply` to create the audited `rr_jamlink` table with name, URL, jam lookup, created/modified contact lookups and contact-modified timestamp. The script stops if schema already exists; inspect partial creation before retrying. Configure a global **read-only** Power Pages table permission for `rr_jamlink` associated with the site's authenticated-user role, following the existing song-link permission. Do not grant direct portal writes or enable a direct write API. Then deploy the signed plugin, `jam-live-read` server logic and the three portal pages together. The portal reads Jam Links during initialization, so schema and read permission must exist first. Test signed-in viewer, participant and jam-admin accounts, including an ended-jam administrator with Went status.

The December 23, 2026 `solution/` snapshot includes the current deployed pages, schema, role configuration and read permissions. It is a point-in-time export: refresh it after later production changes. The complete local `RandomRockersJams-20261223-unmanaged.zip` includes the plugin binary but is excluded from Git; restore the matching signed assembly and other required assets before packing a checkout. Solution exports do not include Dataverse business records such as songs, knowledge, jams, or the researched durations.

### Contact provenance

The local website changes require two optional contact lookups, `rr_createdbycontact` and `rr_modifiedbycontact`, and `rr_contactmodifiedon` on every jam-app table, including command and supporting tables. The plugin stamps them from the authenticated portal contact; the contact timestamp excludes internal locking updates, which still affect Dataverse's standard Modified On. Existing records are not backfilled and display Unknown for missing contacts or contact timestamps. Website audit notes use the viewer's local time. Direct Dataverse changes do not update these website-specific contact fields; use Dataverse auditing for those changes and deleted rows.

For an environment missing these fields, run `code\provision-contact-audit-schema.ps1` without `-Apply` against the intended environment and unmanaged solution. Review its output and test the schema creation in a separate environment first; it stops on existing fields, and a partial failure requires inspection before resuming. Provision and publish the schema before deploying the plugin and `jam-live-read` server logic together with the portal pages. Verify the created relationship navigation-property names, authenticated contact-name reads through the server logic, permissions, and audit display with two portal contacts. Re-export and merge subsequent metadata changes. Do not deploy the plugin or read logic before the fields exist: website commands or reads would fail.
