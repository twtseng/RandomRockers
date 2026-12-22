# RandomRockersJams

Source for the Random Rockers jam-management app, its Dataverse solution, and the Jam Organizer Power Pages site.

## Contents

- `solution/` - unpacked unmanaged `RandomRockersJams` solution exported from production. It contains the app, Dataverse components, site configuration, and the deployed Jam plugin assembly snapshot.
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

The local changes require two distinct, site-specific Power Pages web roles: **Administrators** and **Jam participants**. Before deploying, create or verify the Jam participants role for the Jam site, assign it only to the intended contacts, and verify both role IDs and their site associations. Configure the Jam command plugin step's unsecure configuration as `administrator-role-guid;jam-participants-role-guid`, retaining the existing administrator GUID. Verify the portal role/contact intersect schema and role-filtered search in a non-production environment. Missing, invalid, swapped, or wrong-site IDs deny access or may grant unintended access. Recheck configuration if the site is recreated.

All signed-in users can read the app. Only contacts in Jam participants or Administrators can issue edit commands or search the participant directory; the search returns only active named contacts in Jam participants. Existing jam-admin and attendance restrictions still apply. A jam admin must also have one of those two web roles to edit. Admin removal deletes jam sign-ups, not play history or messages; self-dropout retains the participant record. Verify the relevant Dataverse relationship cascade behaviors before deployment. Review all Power Pages table permissions and Web API settings in the target environment: signed-in users need reads and the scoped command create/read permissions, but no direct writes to the app data tables that bypass the command plugin. Deploy the plugin, site page, role configuration and permissions together; test viewer, participant and administrator accounts before enabling access.

Jam participants and Administrators can edit a song's video link and duration from All songs or a jam. These are shared library details and affect every jam using the song. A conflicting edit must be refreshed before saving. Jam admins can change another participant's attendance and select any Going participant for a song role; selecting someone who has not volunteered adds their sign-up. The picker groups existing volunteers separately. Selections cannot change during that song's active play, and moving someone away from Going clears their selected roles without deleting sign-ups or history.

Jam-song notes and messages are stored in Dataverse. All signed-in site users can read them; Going participants with an editor web role can edit notes, and Going or Tentative participants with an editor web role can post messages. The command plugin enforces these rules and rejects conflicting note edits. The site's authenticated-user role needs a global, read-only table permission for `rr_jammessage`; do not grant direct portal writes.

Open pages check for updates every 30 seconds and when returning to a visible tab. Refresh pauses while a dialog, editable field, or save is active to avoid discarding work; failed refreshes are retried. The browser-local preview shares changes only between tabs in the same browser profile, not between devices or users.

The local changes require `rr_isremoved` (Yes/No, default No) and `rr_removalreason` (multiline text, maximum 4000 characters) on `rr_jamsuggestion`, and `rr_description` (multiline text, maximum 4000 characters) on `rr_jam`, included in the environment's solution and read configuration. Create and publish them before deploying the updated read logic, portal, and plugin together. Removed songs retain suggestions, volunteers, notes, messages, and play history and are restored at the end of the set list. Cancelling sets the jam status to `Cancelled` without deleting its records or notifying participants.

Ending a started jam sets its status to `Ended` and retains its play records. Stop any current song first; ended jams cannot be restarted.

The current `solution/` snapshot predates the configurable administrator-role fix and subsequent portal and plugin changes. Export and unpack the production solution again before packaging or importing it elsewhere. Solution exports contain metadata and plugin binaries, not Dataverse business records.
