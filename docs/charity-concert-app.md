# Charity App Design

A production app URL has not been verified for this project.

## Purpose

A Microsoft Power Apps model-driven app named **Charity Concert**, backed by Dataverse, for organizing a charity jam session or concert. Participants propose songs, volunteer for musical roles, and record self-reported donations supporting songs. Organizers use donation rankings and performer availability to choose and finalize the setlist.

## Agreed requirements

- Participants can propose songs for the concert.
- Each song has role slots such as Vocal, Guitar, Bass, Drums, and Keys.
- Multiple people can volunteer for each role slot.
- Organizers choose one final performer per role slot when finalizing the concert.
- Anyone using the app can create their own donation entries and associate them with a song, whether or not they propose songs, volunteer, or perform.
- Donation amounts are entered on trust, without confirmation, approval, or payment verification.
- Participants can edit, reassign, and delete their own donations.
- Song donation totals inform concert song selection.
- Concert fields are hidden from participant forms and automatically populated from the Current Concert setting.

## Scope and terminology

Donations are self-reported values, not verified payments or evidence that funds were collected. Label totals **Self-reported donations** throughout the app.

There is no payment processing, payment status, financial reconciliation, refund tracking, or payment-provider integration. Deleting a donation removes its value from current totals; it does not initiate a financial transaction.

Each donation supports one song. A participant can create multiple donations to support multiple songs. Splitting one donation across songs is outside the initial scope.

## Data model

Use five custom tables: Concert, Song, Song Role, Role Volunteer, and Donation. Tables below list only business fields. Dataverse supplies record IDs, ownership, Created By, Created On, and state/status fields; do not duplicate them.

Use the built-in Dataverse User table for participants, not a separate Person or Contact table. Use one app-wide currency and the standard Dataverse currency fields on Donation.

### Concert

| Field | Type | Behavior |
| --- | --- | --- |
| Name | Text | Required |
| Date | Date only | Scheduled performance date |

Only organizers manage concerts. Concert has just two business fields: Name and Date. Use its built-in Active/Inactive state, with an Inactive status reason of Finalized, to track finalization without adding a custom status column.

### Current Concert setting

Store the Current Concert record ID in a solution environment variable managed by organizers. No custom App Settings table or Is Current column is needed. Validate that the configured record exists whenever it is used.

### Setlist timing settings

| Environment variable | Type | Behavior |
| --- | --- | --- |
| StartTime (`cha_StartTime`) | Text | Concert-local, 24-hour `HH:mm`, e.g. `19:30`; configure for the current concert |
| BandSwitchMins (`cha_BandSwitchMins`) | Number | Nonnegative minutes between songs, up to two decimal places; defaults to `0` |

These settings are app-wide and apply to the live setlist for Current Concert. Update them when switching concerts. Times represent the concert's local clock, without conversion to each viewer's timezone.

### Song

| Field | Type | Behavior |
| --- | --- | --- |
| Title | Text | Required |
| Artist | Text | Artist or version being proposed |
| Link | URL | Optional hyperlink to a video of the song; up to 2,000 characters |
| DurMins | Decimal number | Optional duration in minutes, with two decimal places; nonnegative, e.g. 3.5 means 3 minutes 30 seconds |
| PlayOrder | Whole number | Positive performance-order value managed by organizer Up/Down controls; missing positions are initialized automatically, and existing gaps are allowed |
| Concert | Concert lookup | Required; hidden and server-populated |
| Selected | Yes/No | Organizer selects the song for the concert; defaults to No |

Created By identifies the proposer. Each Song is a proposal for a specific concert; repeating it at another concert creates a new record. The selected songs are the setlist, so no separate Setlist Entry table is needed. Link (`cha_link`) and DurMins (`cha_durmins`) appear on the Song form and in the All Songs, Selected Songs, and My Proposals views. PlayOrder (`cha_playorder`) is read-only on the Song form; organizers reorder songs with Up/Down buttons on Song Administration or Concert Set List, not numeric inputs. The native Selected Songs view also displays and sorts by PlayOrder. Omit approval stages, musical key, notes, and historical funding snapshots from the initial schema.

### Song Role

| Field | Type | Behavior |
| --- | --- | --- |
| Song | Song lookup | Required |
| Role Type | Choice | Vocal, Guitar, Bass, Drums, Keys |
| Final Performer | User lookup | Optional until finalization; chosen from the slot's volunteers |

Create multiple role slots when multiple performers are needed for the same instrument. Each slot accepts multiple volunteers but has at most one final performer. All slots on selected songs must be filled at finalization; no separate Required field is needed. Concert is inherited through Song.

### Role Volunteer

| Field | Type | Behavior |
| --- | --- | --- |
| Song Role | Song Role lookup | Required |

The built-in Owner identifies the volunteer and is always the signed-in user, never a team. Enforce uniqueness on Song Role and Owner server-side, including concurrent requests. A participant may volunteer for several roles or songs, but only once per slot. Created On provides the volunteering timestamp.

### Donation

| Field | Type | Behavior |
| --- | --- | --- |
| Song | Song lookup | Required; initially belongs to Current Concert |
| Amount | Currency | Required and greater than zero |

The built-in Owner identifies the donor and is always the signed-in user, never a team. Participants cannot change ownership. Created On provides the entry timestamp. Derive Concert through Song rather than storing a duplicate Concert lookup. On reassignment, compare the old and new songs' concerts and reject cross-concert moves.

Donation totals are calculated from current records. Do not add a totals table, payment fields, allocation history, or funding snapshots. Standard Dataverse auditing can be enabled without expanding the business schema.

### Relationships

- Concert has many Songs.
- Song has many Song Roles and Donations.
- Song Role has many Role Volunteers and one optional Final Performer (User).
- Each Role Volunteer and Donation is owned by one User.

## App navigation and forms

| Area | Pages and actions |
| --- | --- |
| Concert Overview | Current concert name and date, self-reported total, song leaderboard, and role readiness |
| Songs | Current concert songs; views for All Songs, Needs Volunteers, My Proposals, and Selected Songs |
| Song Details | Song information, self-reported donation total, role slots, volunteers, and final performers |
| My Volunteering | See concert order, estimated starts, durations, volunteers, and highlighted selected performers; manage own volunteering before finalization |
| My Donations | Create, edit, reassign, and delete own donations |
| Concert Set List | Live selected-song list in PlayOrder, with DurMins, calculated EstStartTime, and every role's selected performer; organizer Up/Down buttons swap neighbors |
| Song Administration | Organizer-only Selected checkboxes, Up/Down ordering buttons, and final-performer dropdowns for all active songs in Current Concert |
| Administration | Organizer-only concerts, environment settings, and role-slot setup |

Song forms include related role slots. Role forms show volunteer records and an organizer-only Final Performer field filtered to volunteers for that role. The same restriction must also be enforced server-side.

Hide Concert on Song forms and remove it from editable participant grids. Other records inherit their concert through relationships and have no Concert field to show. Set donation and volunteer ownership automatically. Never expose individual donor records through the shared leaderboard.

## Concert Set List and estimated timing

The **Concert Set List** page shows active, selected songs from Current Concert, sorted by PlayOrder ascending. It displays PlayOrder, Song, Artist, DurMins, **EstStartTime**, and Vocal, Guitar, Bass, Drums, and Keys columns showing selected performer names. Multiple slots for one instrument are listed separately. Unfilled slots display **Not selected**, and missing role slots display **Not set up**. Only organizers can change PlayOrder; participants can view the list. Finalized concerts are read-only for ordering.

EstStartTime is calculated on load and refresh, not stored as another Song column:

```text
First song EstStartTime = StartTime
Next song EstStartTime = previous EstStartTime + previous DurMins + BandSwitchMins
```

For StartTime `19:30` and BandSwitchMins `2`, a 3.5-minute first song starts at `19:30:00`; the next song starts at `19:35:30`. There is no switching delay before the first song. All songs use the same estimated switching interval, regardless of which performers change.

Organizers use **Up** or **Down** to swap a song with the visible entry immediately above or below it. The first entry's Up button and last entry's Down button are disabled. The buttons save both position changes in one Dataverse transaction and reload the page, immediately recalculating estimates. Valid existing order values, including gaps, are preserved by swapping only the two values. Failed swaps leave both songs unchanged.

When an organizer opens either page for an active concert, missing or duplicate positions are initialized in the current deterministic order: existing positive positions first, then title and record ID to break ties, with missing positions last. The affected list receives consecutive positions starting at 1, including a one-song list. Concert Set List initializes only its selected songs; Song Administration initializes all active current-concert songs. Participants and finalized concerts never initialize positions. Participant schedule views warn and suppress ambiguous estimates until an organizer initializes the order.

Song Administration displays all active songs in PlayOrder. While searching, Up/Down swaps the visible neighbors without moving hidden songs. Concert Set List swaps only selected songs; unselected proposals are untouched. Buttons and other edit controls are disabled during saves to prevent overlapping changes.

If a song lacks DurMins, its start can still be shown when preceding durations are known, but later starts show **Not available**. Missing/invalid timing settings similarly produce warnings instead of assuming midnight or zero switching time. Organizers can still assign order while settings are incomplete.

**Song Volunteering** uses the same timing settings and calculation. Selected songs appear first in concert order, with read-only **PlayOrder**, **EstStartTime**, and **DurMins** columns so participants can plan around scheduling constraints. Unselected proposals remain available afterward and display **Not in set list** instead of an estimated start; their durations and order values do not affect the schedule. Search filters the displayed songs only, never the full-setlist timing calculation. Refresh reloads the order, durations, timing settings, and volunteering. Timing warnings remain visible while searching and do not prevent volunteering for unassigned roles.

Fractional minutes are accumulated without rounding each interval; displayed clock times round to the nearest second. Midnight rollover is explicit, e.g. `00:05:00 (+1 day)`. Refresh rereads the environment variables and durations, so changing them does not require recalculating stored columns or republishing the app.

## Current Concert behavior

1. Organizers configure the Current Concert environment variable.
2. The server assigns that concert to new Songs; new Donations must reference a song from that concert and inherit their concert from it.
3. Participant song lists, song lookup choices, volunteering pages, and the leaderboard are scoped to that concert.
4. A new role volunteer must reference a role on a song in the current concert. Role concert context is derived from the parent song.
5. If Current Concert is missing or invalid, block creation and display an actionable configuration message.
6. Switching Current Concert affects new records and default page scope only. Existing records retain their original concert.
7. Editing or reassigning an existing donation permits only songs from its original song's concert, even after Current Concert changes. My Donations must retain access to a participant's older donations.

Apply defaults and relationship validation server-side to cover forms, imports, and API requests. Changing Current Concert must never bulk-update historical records. A Song's Concert is immutable after creation so related donations and volunteers cannot move between concerts indirectly. A finalized concert may remain Current Concert for donation entry; finalization does not block donations.

## Donation behavior and ranking

- Donation entry is available to every app user; no musician assignment, volunteer record, song proposal, or organizer role is required.
- Participants enter any positive amount in the app-wide currency. Saving the entry immediately counts it toward totals; no confirmation, organizer approval, proof of payment, or verification is required.
- Creating a donation increases its song's total and the concert total.
- Editing the amount adjusts both totals.
- Reassigning a donation moves its full amount to another eligible song in the same concert. The concert total does not change.
- Deleting a donation removes its amount from both totals without an additional confirmation step.
- Participants can modify or delete only their own donations. Hiding buttons is not sufficient access control.
- Any song in the relevant concert can receive donations, whether selected or not. No song approval is required.
- Rank songs by the sum of their current donation amounts, descending. Include role readiness alongside the total.
- Equal totals have equal funding priority. Use a stable secondary display order such as title; organizers resolve selection ties.
- Concert totals include donations to all its songs, including unselected songs. Label any filtered view clearly.

For example, moving a $50 donation from Song A to Song B subtracts $50 from A and adds $50 to B without changing the concert total.

Donation ownership permissions remain in effect after concert finalization: people can still edit, reassign, or delete their own donations. Finalization freezes song selections and performer decisions, not donation totals. The simple schema does not preserve historical rankings or funding snapshots.

## Volunteering and finalization

1. An organizer creates role slots for a proposed song.
2. Participants volunteer for available slots. Several participants may volunteer for the same slot.
3. Before finalization, participants can withdraw their own volunteering even if a performer has been selected. If the withdrawing participant is the selected performer, clear that selection in the same transaction. Filled slots reject new sign-ups in both the page and server-side validation; clearing the selection reopens sign-ups.
4. Organizers review funding and role readiness, then mark the chosen songs Selected.
5. Organizers choose one final performer per slot from that slot's volunteers. Other volunteers remain listed; they are not deleted.
6. Before finalization, validate that at least one song is selected and every role slot on a selected song has a valid final performer.
7. Finalization sets the Concert's built-in state/status to Inactive/Finalized and locks song additions, song selection, performance order, role-slot, volunteering, and performer changes for that concert. Donations remain editable.
8. An organizer must explicitly reopen the concert by returning it to Active before changing those decisions. Validate and authorize state transitions server-side, including direct API updates.

The highest-funded songs are not selected automatically. Organizers make the final decision using funding and performance feasibility. Selecting the same musician for multiple different roles is allowed; show assignments together to support organizer review.

## Security

| Role | Permissions |
| --- | --- |
| Participant | Read shared concert, song, role, and volunteer information; create proposals; create and manage own volunteer and donation records |
| Organizer | Participant capabilities plus manage concerts, proposals, roles, final performers, setlists, finalization, and Current Concert |
| Administrator | Configure the solution and security roles |

Use Dataverse security roles with user-level privileges on participant-owned donations and volunteer records. Do not grant participants organization-wide write/delete, Assign, or Share privileges on those tables. Use dedicated shared views or a minimal read-only projection for volunteer display if the required read access differs from write ownership.

Grant the baseline Participant role to every app user so everyone can create donations and associate them with songs. Donation access does not depend on musical participation or organizer approval; each user still controls only their own donation entries.

Expose song and concert aggregates without granting access to other donors' individual records. A shared aggregate must include all relevant donations, not just those the viewer can read. Return totals only through an authorized server-side aggregation surface; do not expose donor identities or donation rows.

Protect organizer-only fields and state transitions with server-side authorization. Display only the user information needed to identify volunteers and performers.

## Implementation approach

- Package Dataverse tables, relationships, forms, views, security roles, server-side logic, and the model-driven app in a Power Platform solution.
- Use synchronous plug-ins or custom APIs for Current Concert defaults, same-concert validation, volunteering uniqueness, ownership-sensitive operations, and finalization. Use built-in user identity and ownership rather than custom participant mappings.
- Use transactionally consistent operations for reassignment and finalization. Serialize finalization against volunteer withdrawal and role edits so a concert cannot finalize with an invalid performer assignment.
- Provide a leaderboard custom page or equivalent app component backed by authorized server-side aggregation. Refresh after donation operations and on demand; do not use delayed rollup columns as the authoritative immediate leaderboard.
- Default and enforce one app-wide currency using the standard Dataverse currency fields; no Concert currency field is needed.
- Restrict deletion of concerts, songs, and roles with dependent records to prevent accidental loss. Unselect songs rather than cascading deletion into donations or volunteers.
- Power Automate notifications for volunteering and final performer selection are optional, not part of correctness-critical processing.

The initial model-driven app assumes authenticated, licensed internal participants. Public or external participation would require a separately designed interface such as Power Pages and matching identity and authorization rules.

## Local solution package

The local solution source is in `CharityConcert\src`, with project file `CharityConcert\CharityConcert.cdsproj`. Build an unmanaged package using Power Platform CLI, Node.js, and the .NET SDK:

```powershell
.\CharityConcert\build.ps1
```

The output is `CharityConcert\bin\CharityConcert.zip`. The build compiles a signed .NET Framework 4.6.2 sandbox plugin, runs plugin and JavaScript tests, and validates the package contents without connecting to or changing a Dataverse environment. The first plugin build generates `CharityConcert\Plugins\CharityConcert.snk`; retain that signing key when rebuilding so the plugin assembly identity remains unchanged.

The package contains the Charity Concert model-driven app, five tables, the five business lookup relationships, main forms, standard and personal views, app navigation, an app icon, Current Concert/StartTime/BandSwitchMins environment variables, Song Volunteering/Song Administration/Concert Set List pages, Participant/Organizer security roles, and the song-management plugin. Role slots, volunteering entries, and donations have automatically generated primary-name references required by Dataverse; these are technical identifiers, not additional user-entered business fields.

The Song form hides Concert and defaults it from Current Concert. It prevents saving while that value is unavailable and preserves the concert on existing songs. After importing into a development environment, create a Concert and set the `cha_CurrentConcert` environment variable to its record ID. Set `cha_StartTime` to the local start time (e.g. `19:30`) and `cha_BandSwitchMins` to the estimated minutes between songs (e.g. `2.5`). Enter song durations on the Song form, then use **Song Administration** to select songs and arrange them with Up/Down. **Concert Set List** displays the resulting schedule and supports the same ordering buttons.

### Song pages and access

All three custom pages use Arial with compact tables: table text is 60% of the surrounding page font size, cells have reduced padding, and role slots, volunteer lists, and table controls use tighter spacing.

**Song Volunteering** lists active songs from Current Concert with Vocal, Guitar, Bass, Drums, and Keys checkboxes. Each slot shows all its volunteers on separate lines, with its selected performer highlighted and labeled **Selected**. Checking an unassigned slot registers the signed-in user; unchecking deletes only their registration. The checkbox reflects only the signed-in user's registration. When a performer is selected, new sign-ups are disabled, but existing volunteers can still uncheck to withdraw, including the selected performer. Withdrawing the selected performer clears the selection transactionally and reopens sign-ups; withdrawing another volunteer preserves the selection. Selecting or replacing a performer does not delete the other volunteers. Extra slots of the same role type have independent lists and checkboxes. Search filters by title or artist; changes save automatically and errors restore the persisted state.

**Song Administration**, under Administration, lists all active songs in Current Concert in PlayOrder with a **Selected** checkbox, a read-only position and **Up/Down** buttons, and a performer dropdown per slot. Changes save automatically; failures reload the persisted values. Unselecting a song removes it from Concert Set List without clearing its order, roles, or performer assignments, so organizers can reselect it later. Songs can be reordered before selection. Each performer dropdown contains only that slot's registered volunteers with enabled user accounts. Organizers may choose one or clear the selection. New songs automatically receive the five standard slots. For songs created before this version, use **Add missing standard roles**; this preserves existing slots and performer assignments. Inactive concerts are read-only on both pages, including song selection and order.

After importing, assign security roles in Power Platform admin center: **Manage > Environments > your environment > Settings > Users + permissions > Users > select user > Manage security roles**. Give participants **Charity Concert Participant** and organizers **Charity Concert Organizer**. Organizer includes Participant capabilities. Retain the platform **Basic User** role (or equivalent baseline model-driven app privileges). The custom roles also grant access to this app; refresh the app after role changes. Dataverse roles are cumulative: remove any other role granting Song Role write access if that user must not select performers.

The Participant role grants shared concert/song/role/volunteer reads, own song management, own volunteering creation/deletion, and own donation management. It does not grant Song Role create/write or donation/volunteer Assign/Share permissions. Organizer adds global concert/song/role administration and Current Concert configuration, but retains user-level donation access. Page navigation and the administration page check Song Role write privileges; Dataverse enforces write/delete access regardless of the page used.

The synchronous plugin enforces signed-in-user volunteer ownership, rejects duplicate active registrations and new sign-ups for selected roles using a transactional role-row lock, prevents changing a registration's owner/slot/status, validates performer eligibility, and clears selected performers on withdrawal. Registration, withdrawal, and selection are blocked if their song or concert is inactive. Default slots are created server-side with elevated privileges, so participants do not need Song Role create/write access. Re-saving a song title also backfills missing standard slots for the organizer action.

Two additional synchronous pre-operation steps protect Selected and PlayOrder on Song creation and update. They require the initiating user to have Song Role write privileges, matching the organizer capability used by Song Administration, and reject selection or order changes for inactive songs or concerts. Participants may still propose unselected songs without assigning an order. This protection applies to API updates as well as the page.

This is not yet the complete business-logic implementation. Server-side Current Concert assignment and scope validation, donation lookup filtering, donation amount/cross-concert validation, finalization completeness checks and serialized state transitions, the shared donation leaderboard, and custom donation delete commands remain unimplemented. The client-side Concert default does not enforce rules for API calls or imports. Default platform delete dialogs outside the new pages have not been customized. Implement the remaining rules before a production rollout.

Local packaging and component validation do not establish that the package imports successfully into a target environment. No environment import or runtime test has been performed.

## Acceptance criteria

1. Concert exposes only Name and Date as business fields. New Songs automatically receive Current Concert; donations and volunteering inherit it through their related song without an editable Concert field.
2. With no Current Concert configured, creation fails with a clear message and no partial record.
3. Switching Current Concert leaves existing records and their relationships unchanged.
4. Two participants can volunteer for the same role; one participant cannot volunteer twice for that slot.
5. An organizer can choose only an existing volunteer as the slot's final performer.
6. Song Volunteering lists every volunteer separately and highlights the selected performer. The checkbox reflects only the current user's registration. Selected roles block new sign-ups through the UI and API, but existing volunteers can withdraw before finalization. Withdrawing the selected performer clears the selection and reopens sign-ups without removing other volunteers; withdrawing a different volunteer preserves the selection.
7. Any app user, including someone with no proposals, volunteer records, or performer assignments, can create a positive donation associated with any song in the current concert that immediately counts toward totals without confirmation, approval, or payment evidence, edit it, move it to another song in the same concert, and delete it without an additional confirmation step.
8. Another participant cannot modify, delete, or read the individual donation through the UI or API.
9. Donation creation, amount changes, reassignment, and deletion are reflected in refreshed totals for all viewers, without exposing donor records.
10. Cross-concert assignments and nonpositive donation amounts are rejected server-side.
11. Finalization fails if no songs are selected or a selected song has an unfilled role slot.
12. Finalization locks volunteering and setlist decisions; explicit organizer reopening permits changes again.
13. Editing or deleting a donation after finalization updates live totals without changing the selected songs or final performers. No historical funding snapshot is stored.
14. Existing donations remain accessible to their owners after Current Concert changes, and reassignment remains within the donation's original concert.
15. Only organizers can change Selected or set/clear PlayOrder, including through direct API calls; inactive songs and concerts reject both changes.
16. Concert Set List shows only Current Concert's active selected songs, in organizer-defined order, with all role slots and their selected performers. Unfilled and missing slots are explicitly identified; multiple slots of one instrument remain separate.
17. The first song starts at StartTime; each subsequent start includes all preceding durations and switching intervals, including fractional minutes and midnight rollover.
18. Changing timing settings or DurMins is reflected on refresh without writing estimated start times to Song.
19. Organizer pages initialize missing/duplicate order values automatically for active concerts; participants never write positions. Missing durations, invalid timing settings, and order values not yet initialized produce warnings rather than fabricated estimates.
20. Up/Down swaps the song with its visible neighbor on either organizer page in a single transaction, preserving other songs, selection, and performer assignments. Boundary buttons are disabled; failed swaps do not partially change order.
