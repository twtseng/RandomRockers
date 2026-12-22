# Random Rockers Jams

Random Rockers Jams helps people organize jam sessions, maintain a shared song library, volunteer for parts, and record performances. The Power Pages website is the participant-facing experience; a separate Jam Organizer model-driven app provides record-oriented management.

**Website:** [Random Rockers Jams](https://randomrockers.powerappsportals.com/)

## Access

Signed-in users can view the site. Authorized participants and administrators can make changes; some actions are limited to site administrators or to a jam's administrators. Available actions also depend on a person's attendance status and whether a jam or song is active.

## Jams

- The Jams page groups running, upcoming, and past sessions. Each group can be shown or hidden and sorted by its columns, including date and attendance counts.
- A site administrator can create a jam with a name, planned start, and description. Jam administrators can edit details, cancel a jam, and start or end it. Cancellation retains the jam's songs, participants, and history; an ended jam cannot be restarted.
- Participants choose **Going**, **Tentative**, or **Dropped out**. Jam administrators can add eligible participants, change another person's attendance, and remove participants. Removing a participant removes their song sign-ups but retains play history and messages.
- Site administrators can assign or remove jam administrators. Jam administrators must be Going, and a jam must retain a Going administrator.

## Songs and parts

- **All songs** searches the shared library by title or artist. Authorized users can add songs, record the parts they know, and edit shared video links and durations. Song details are shared across jams.
- In a jam, participants can suggest a new song or choose from All Songs using title and band filters. The new-song dialog suggests existing matches to help avoid duplicates.
- Songs have editable parts, including custom parts and repeated roles. Participants can volunteer or withdraw. Jam administrators can select a Going participant for each part; volunteers appear first, followed by other participants. Selecting a non-volunteer also records their sign-up.
- Jam administrators can reorder songs and remove or restore them. A removed song retains its volunteers, notes, messages, and play history. A song being played must be stopped before it is removed or its performers are changed.

## Playing and coordination

- Once a jam starts, a jam administrator can start and stop songs. The set list shows start times, elapsed or completed durations, and play counts. Only one song can be active at a time; stop it before ending the jam.
- Completed plays retain the players, start time, and duration. Jam administrators can correct those details; other signed-in users can view them. Editing a past play does not change current sign-ups or library knowledge.
- Suggested next songs use known parts and completed-play participation to help balance playing time. Suggestions do not replace volunteering or performer selection.
- Going participants with editing access can edit song notes. Going and Tentative participants with editing access can post general jam or song-specific chat messages. Signed-in viewers can read notes and messages.
- Open pages periodically refresh and also refresh when returning to the tab. Refresh pauses during editing or saving to avoid losing work. The layout adapts to smaller screens with separate songs and participants/chat tabs.

## Model-driven app and source

The [Jam Organizer model-driven app](https://randomrockers.crm.dynamics.com/main.aspx?appid=c2b74901-9e3e-46ae-aa39-1f09ec7465ea) provides record-oriented access to jams, participants, suggestions, slots, volunteers, plays, songs, song roles, and player knowledge. Its screens are separate from the website and should not be assumed to mirror every website workflow.

`RandomRockersJams/code/Portal` contains the website source, tests, and a local preview using sample data. `RandomRockersJams/code/Plugins` contains the command plugin. The solution export predates later changes and its assembly is excluded from Git; obtain a fresh export and validate it in a non-production environment before packaging or deployment. Solution exports do not contain the business records.

The plugin's strong-name signing key is stored in Azure Key Vault. Keep signing keys out of source control.
