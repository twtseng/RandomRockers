# Random Rockers Jams

Random Rockers Jams helps people organize jam sessions, maintain a shared song library, volunteer for parts, and record performances. The Power Pages website is the participant-facing experience; a separate Jam Organizer model-driven app provides record-oriented management.

**Website:** [Random Rockers Jams](https://randomrockers.powerappsportals.com/)

## Access

Signed-in users can view the site. Authorized participants and administrators can make changes; some actions are limited to site administrators or to a jam's administrators. Available actions also depend on a person's attendance status and whether a jam or song is active.

The profile menu lists the signed-in user's site roles.

## Jams

- The Jams page groups running, upcoming, and past sessions. Each group can be shown or hidden and sorted by its columns, including date and attendance counts.
- A site administrator can create a jam with a name, planned start, and description. Jam administrators can edit details, cancel a jam, and start or end it. Cancellation retains the jam's songs, participants, and history; an ended jam cannot be restarted.
- Jam administrators and site administrators can manage named links on a jam; signed-in users can view its description and links.
- Site administrators can permanently delete a jam and its participants, set list, sign-ups, notes, messages, and play history. Shared library songs and player knowledge remain. Stop any active song before deleting the jam.
- Participants choose **Going**, **Tentative**, or **Dropped out**. Jam administrators can add eligible participants, change another person's attendance, and remove participants. Removing a participant removes their song sign-ups but retains play history and messages.
- Ending a jam changes Going attendance to **Went** and retains participants' history and completed-jam capabilities. Past jams show a Went count.
- Site administrators can assign or remove jam administrators. Jam administrators must be Going, and a jam must retain a Going administrator.

## Songs and parts

- **All songs** searches the shared library by title or artist and sorts by column header. Select **Show everyone who can play** to display the players who know each part. Authorized users can add songs, record the parts they know, and manage shared durations and any number of named links through **Edit details**. Links and song durations also appear in jam song tables. Song details are shared across jams.
- New songs start with editable Vocal, Rhythm Guitar, Lead Guitar, Bass, Keys, and Drums parts. Original durations belong to the shared library; actual play durations are recorded separately.
- Site administrators, but not jam administrators solely by virtue of that role, can permanently delete a library song. Deletion also removes its links, parts, player knowledge, jam assignments, sign-ups, song notes and messages, and play history. A song being played must be stopped before deletion.
- In a jam, use **Add song** to search the library by title and band, select a match, or add a new song when appropriate. Song tables show library duration as minutes and seconds; edit details with the pencil. Notes are abbreviated in the table and open in full when selected. Going participants can edit jam notes in the song details dialog.
- **Songs attendees know** suggests songs using selected attendees' recorded knowledge and compatible part combinations. By default all parts must be covered; **Part coverage** can include songs with more than half covered, ranked by coverage. Suggested lineups show uncovered parts and do not assign players. A separate disclosure shows who knows each part; a warning identifies searches that could not be fully checked.
- A player cannot cover multiple stringed parts or drums and another instrument at the same time, but may sing. Keys may be combined with bass or guitar by switching. Song editors can override compatibility for a pair of parts; performer selection warns about conflicts but permits an explicit override.
- Site administrators can remove a library part after confirmation. Its recorded knowledge is removed, as are compatibility overrides unless another library part has the same name; existing jam roles and play history remain.
- Songs have editable parts, including custom parts and repeated roles. Participants can volunteer or withdraw. Jam administrators can select a Going participant for each part; volunteers appear first, followed by other participants. Selecting a non-volunteer also records their sign-up.
- Going jam administrators can reorder songs by dragging the handle or using the arrows. Select **Show set list order** first if the table is sorted by another column. Jam administrators can also remove or restore songs. A removed song retains its volunteers, notes, messages, and play history. A song being played must be stopped before it is removed or its performers are changed.
- Song tables support per-column sorting, resizing, auto-fit, and wrapping; saved formatting is retained in browser storage. Dialogs can be dismissed with the upper-right close button without saving drafts.

## Playing and coordination

- Once a jam starts, a jam administrator can start and stop songs. The set list shows start times, elapsed or completed durations, and play counts. Only one song can be active at a time; stop it before ending the jam.
- Before a jam starts, estimated song start times follow the planned jam start and set-list order. During a jam, actual starts are shown for played songs and gray **(est)** times for upcoming songs, based on the current song or current time. Songs without a library duration use five minutes for estimates. Starting a later song moves it ahead of the remaining unplayed songs.
- Completed plays retain the players, start time, and duration. Jam administrators can correct those details; other signed-in users can view them. Editing a past play does not change current sign-ups or library knowledge.
- **Replay song** adds a new editable entry using the prior settings and selected players while preserving the completed history.
- Starting a song shortens the immediately preceding completed play if its recorded end overlaps the new start. A currently playing song must still be stopped first.
- The participant list shows each person's minutes played and most recent completed play in the current jam. Active plays are counted after they are stopped.
- Going participants with editing access can edit song notes. Going and Tentative participants with editing access can post general jam or song-specific chat messages. Signed-in viewers can read notes and messages.
- Chat follows new messages when you are near the bottom. If you scroll up, your position is preserved and a new-messages control returns you to the latest messages. Press Enter to send; Shift+Enter adds a new line.
- On a jam detail page, the active jam refreshes every 5 seconds and the full dataset, including the song library, every 30 seconds. The jam list and song library refresh every 30 seconds. Chat checks the active jam every 10 seconds, including while typing. Other background refreshes pause during editing or saving to avoid losing work; a full refresh runs when returning to the tab. Arrows between the jam panels hide or restore the right column, expand participants or chat vertically, or split their column evenly. On smaller screens, Songs, People, and Chat have separate tabs; expandable song cards provide mobile-friendly signup controls.

## Model-driven app and source

The [Jam Organizer model-driven app](https://randomrockers.crm.dynamics.com/main.aspx?appid=c2b74901-9e3e-46ae-aa39-1f09ec7465ea) provides record-oriented access to jams, participants, suggestions, slots, volunteers, plays, songs, song roles, and player knowledge. Its screens are separate from the website and should not be assumed to mirror every website workflow.

`RandomRockersJams/code/Portal` contains the website source, tests, and a local preview using sample data. `RandomRockersJams/code/Plugins` contains the command plugin. The unpacked solution reflects the December 23, 2026 production export, but its assembly and other binary assets are excluded from Git. Restore the matching assets and validate in a non-production environment before packaging or deployment. Solution exports do not contain business records such as songs or their durations.

The plugin's strong-name signing key is stored in Azure Key Vault. Keep signing keys out of source control.
