using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Web.Script.Serialization;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace JamOrganizer.Plugins
{
    public sealed class JamCommands : IPlugin
    {
        private readonly Guid adminRole;
        private readonly Guid participantRole;

        public JamCommands(string unsecureConfiguration, string secureConfiguration)
        {
            var roles = (unsecureConfiguration ?? "").Split(';');
            Guid.TryParse(roles[0].Trim(), out adminRole);
            if (roles.Length == 2) Guid.TryParse(roles[1].Trim(), out participantRole);
        }

        public void Execute(IServiceProvider provider) { new JamCommandRunner(adminRole, participantRole).Execute(provider); }
    }

    internal sealed class JamCommandRunner
    {
        private readonly Guid adminRole;
        private readonly Guid participantRole;
        private IOrganizationService service;
        private Guid contact;
        private Dictionary<string, object> input;

        internal JamCommandRunner(Guid adminRole, Guid participantRole) { this.adminRole = adminRole; this.participantRole = participantRole; }

        public void Execute(IServiceProvider provider)
        {
            var context = (IPluginExecutionContext)provider.GetService(typeof(IPluginExecutionContext));
            if (context.PrimaryEntityName != "rr_jamcommand" || context.MessageName != "Create" || context.Stage != 20)
                return;
            var target = context.InputParameters["Target"] as Entity;
            if (target == null) throw new InvalidPluginExecutionException("A command is required.");
            var portal = provider.GetService(typeof(IPluginExecutionContext2)) as IPluginExecutionContext2;
            if (portal == null || !portal.IsPortalsClientCall || portal.PortalsContactId == Guid.Empty)
                throw new InvalidPluginExecutionException("An authenticated portal session is required.");
            var supplied = target.GetAttributeValue<EntityReference>("rr_contactid");
            if (target.Contains("rr_contactid") && (supplied == null || supplied.LogicalName != "contact" || supplied.Id != portal.PortalsContactId))
                throw new InvalidPluginExecutionException("The player is determined by the signed-in portal session.");
            target["rr_contactid"] = new EntityReference("contact", portal.PortalsContactId);
            service = ((IOrganizationServiceFactory)provider.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(null);
            contact = portal.PortalsContactId;
            var serializer = new JavaScriptSerializer { MaxJsonLength = 100000 };
            try { input = serializer.Deserialize<Dictionary<string, object>>(target.GetAttributeValue<string>("rr_payload") ?? "{}"); }
            catch { throw new InvalidPluginExecutionException("Invalid command data."); }
            if (input == null) throw new InvalidPluginExecutionException("Invalid command data.");
            var action = target.GetAttributeValue<string>("rr_action");
            if (!GlobalAdmin() && (participantRole == Guid.Empty || participantRole == adminRole || !HasRole(participantRole, contact)))
                throw new InvalidPluginExecutionException("Only Jam participants or Administrators can edit or search.");
            object result;
            switch (action)
            {
                case "join": result = Join(); break;
                case "leave": result = Leave(); break;
                case "setParticipationStatus": result = SetParticipationStatus(); break;
                case "setParticipantStatus": result = SetParticipantStatus(); break;
                case "searchParticipants": result = SearchParticipants(); break;
                case "addParticipants": result = AddParticipants(); break;
                case "removeParticipant": result = RemoveParticipant(); break;
                case "addSong": result = AddSong(); break;
                case "editSong": result = EditSong(); break;
                case "addSongRole": result = AddSongRole(); break;
                case "suggest": result = Suggest(); break;
                case "suggestNewSong": result = SuggestNewSong(); break;
                case "knowledge": result = Knowledge(); break;
                case "volunteer": result = Volunteer(); break;
                case "withdraw": result = Withdraw(); break;
                case "assign": result = Assign(); break;
                case "assignParticipant": result = AssignParticipant(); break;
                case "addSlot": result = AddSlot(); break;
                case "deleteSlot": result = DeleteSlot(); break;
                case "setJamAdmin": result = SetJamAdmin(); break;
                case "createJam": result = CreateJam(); break;
                case "editJamDetails": result = EditJamDetails(); break;
                case "cancelJam": result = CancelJam(); break;
                case "reorder": result = Reorder(); break;
                case "setSongRemoved": result = SetSongRemoved(); break;
                case "startJam": result = StartJam(); break;
                case "endJam": result = EndJam(); break;
                case "startSong": result = StartSong(); break;
                case "endSong": result = EndSong(); break;
                case "duration": result = Duration(); break;
                case "editPlay": result = EditPlay(); break;
                case "saveNote": result = SaveNote(); break;
                case "postMessage": result = PostMessage(); break;
                default: throw new InvalidPluginExecutionException("Unknown jam action.");
            }
            target["rr_result"] = serializer.Serialize(result);
        }

        private string Text(string key, int max, bool required = true)
        {
            object value;
            var text = input.TryGetValue(key, out value) ? Convert.ToString(value, CultureInfo.InvariantCulture)?.Trim() : null;
            if (required && string.IsNullOrEmpty(text)) throw new InvalidPluginExecutionException(key + " is required.");
            if (text != null && text.Length > max) throw new InvalidPluginExecutionException(key + " is too long.");
            return text;
        }
        private Guid Id(string key)
        {
            Guid value;
            if (!Guid.TryParse(Text(key, 36), out value) || value == Guid.Empty) throw new InvalidPluginExecutionException("Invalid " + key + ".");
            return value;
        }
        private string RawText(string key, int max)
        {
            object value;
            var text = input.TryGetValue(key, out value) ? Convert.ToString(value, CultureInfo.InvariantCulture) ?? "" : "";
            if (text.Length > max) throw new InvalidPluginExecutionException(key + " is too long.");
            return text;
        }
        private Entity Get(string table, Guid id, params string[] columns)
        {
            return service.Retrieve(table, id, new ColumnSet(columns));
        }
        private List<Entity> Find(string table, string[] columns, params object[] filters)
        {
            var query = new QueryExpression(table) { ColumnSet = new ColumnSet(columns), PageInfo = new PagingInfo { Count = 5000, PageNumber = 1 } };
            for (int i = 0; i < filters.Length; i += 2)
                query.Criteria.AddCondition((string)filters[i], ConditionOperator.Equal, filters[i + 1]);
            var records = new List<Entity>();
            EntityCollection page;
            do
            {
                page = service.RetrieveMultiple(query);
                records.AddRange(page.Entities);
                query.PageInfo.PageNumber++;
                query.PageInfo.PagingCookie = page.PagingCookie;
            } while (page.MoreRecords);
            return records;
        }
        private static EntityReference Ref(string logical, Guid id) { return new EntityReference(logical, id); }
        private static Guid Related(Entity entity, string field)
        {
            var r = entity.GetAttributeValue<EntityReference>(field);
            if (r == null) throw new InvalidPluginExecutionException("A required related record is missing.");
            return r.Id;
        }
        private Guid JamForSlot(Guid slot)
        {
            var role = Get("rr_jamslot", slot, "rr_suggestionid");
            var song = Get("rr_jamsuggestion", Related(role, "rr_suggestionid"), "rr_jamid");
            return Related(song, "rr_jamid");
        }
        private bool SongInProgress(Guid suggestion)
        {
            return Find("rr_jamplay", new[] { "rr_endedat" }, "rr_suggestionid", suggestion)
                .Any(x => x.GetAttributeValue<DateTime?>("rr_endedat") == null);
        }
        private void RequireActiveSong(Guid suggestion)
        {
            if (Get("rr_jamsuggestion", suggestion, "rr_isremoved").GetAttributeValue<bool>("rr_isremoved"))
                throw new InvalidPluginExecutionException("Restore the song before changing its sign-ups or roles.");
        }
        private bool GlobalAdmin()
        {
            return HasRole(adminRole, contact);
        }
        private bool HasRole(Guid role, Guid person)
        {
            if (role == Guid.Empty) return false;
            var query = new QueryExpression("powerpagecomponent_mspp_webrole_contact") { ColumnSet = new ColumnSet(false), TopCount = 1 };
            query.Criteria.AddCondition("powerpagecomponentid", ConditionOperator.Equal, role);
            query.Criteria.AddCondition("contactid", ConditionOperator.Equal, person);
            return service.RetrieveMultiple(query).Entities.Count != 0;
        }
        private Entity Participant(Guid jam)
        {
            var result = Find("rr_jamparticipant", new[] { "rr_isjamadmin", "rr_participationstatus" }, "rr_jamid", jam, "rr_contactid", contact);
            if (result.Count > 1) throw new InvalidPluginExecutionException("Duplicate jam participants require administrator attention.");
            return result.SingleOrDefault();
        }
        private static string ParticipationStatus(Entity participant)
        {
            return participant.GetAttributeValue<string>("rr_participationstatus") ?? "Going";
        }
        private bool IsGoing(Guid jam, Guid player)
        {
            var participants = Find("rr_jamparticipant", new[] { "rr_participationstatus" }, "rr_jamid", jam, "rr_contactid", player);
            if (participants.Count > 1) throw new InvalidPluginExecutionException("Duplicate jam participants require administrator attention.");
            return participants.Count == 1 && string.Equals(ParticipationStatus(participants[0]), "Going", StringComparison.Ordinal);
        }
        private void RequireParticipant(Guid jam)
        {
            var participant = Participant(jam);
            if ((participant == null || ParticipationStatus(participant) == "DroppedOut") && !GlobalAdmin())
                throw new InvalidPluginExecutionException("Set your participation status to Going or Tentative first.");
        }
        private void RequireAdmin(Guid jam)
        {
            var participant = Participant(jam);
            if (!(participant != null && participant.GetAttributeValue<bool>("rr_isjamadmin") && ParticipationStatus(participant) == "Going") && !GlobalAdmin())
                throw new InvalidPluginExecutionException("Only a jam administrator may do that.");
        }
        private Entity LockJam(Guid id)
        {
            var jam = Get("rr_jam", id, "rr_name", "rr_startedat", "rr_plannedstart", "rr_jamstatus", "rr_description");
            service.Update(new Entity("rr_jam", id) { ["rr_name"] = jam.GetAttributeValue<string>("rr_name") });
            return Get("rr_jam", id, "rr_name", "rr_startedat", "rr_plannedstart", "rr_jamstatus", "rr_description");
        }
        private Entity LockSong(Guid id)
        {
            var song = Get("rr_jamsong", id, "rr_name");
            service.Update(new Entity("rr_jamsong", id) { ["rr_name"] = song.GetAttributeValue<string>("rr_name") });
            return Get("rr_jamsong", id, "rr_name");
        }
        private string PlayerName(Guid id)
        {
            return Get("contact", id, "fullname").GetAttributeValue<string>("fullname") ?? "Player";
        }
        private object SaveNote()
        {
            var jam = Id("jamId");
            var suggestionId = Id("suggestionId");
            var note = RawText("note", 4000);
            var expected = RawText("expectedNote", 4000);
            LockJam(jam);
            if (!IsGoing(jam, contact))
                throw new InvalidPluginExecutionException("Only Going participants can edit notes.");
            var suggestion = Get("rr_jamsuggestion", suggestionId, "rr_jamid", "rr_notes");
            if (Related(suggestion, "rr_jamid") != jam)
                throw new InvalidPluginExecutionException("The song is not in this jam.");
            if ((suggestion.GetAttributeValue<string>("rr_notes") ?? "") != expected)
                throw new InvalidPluginExecutionException("Notes changed. Close and reopen them before saving.");
            service.Update(new Entity("rr_jamsuggestion", suggestionId) { ["rr_notes"] = note });
            return new { saved = true };
        }
        private object PostMessage()
        {
            var jam = Id("jamId");
            var message = Text("message", 2000);
            var suggestionText = Text("suggestionId", 36, false);
            LockJam(jam);
            var participant = Participant(jam);
            if (participant == null || (ParticipationStatus(participant) != "Going" && ParticipationStatus(participant) != "Tentative"))
                throw new InvalidPluginExecutionException("Only Going or Tentative participants can post messages.");
            var row = new Entity("rr_jammessage") {
                ["rr_name"] = "Jam message", ["rr_message"] = message,
                ["rr_playername"] = PlayerName(contact), ["rr_jamid"] = Ref("rr_jam", jam),
                ["rr_contactid"] = Ref("contact", contact)
            };
            if (!string.IsNullOrEmpty(suggestionText))
            {
                var suggestionId = Id("suggestionId");
                var suggestion = Get("rr_jamsuggestion", suggestionId, "rr_jamid");
                if (Related(suggestion, "rr_jamid") != jam)
                    throw new InvalidPluginExecutionException("The song is not in this jam.");
                row["rr_suggestionid"] = Ref("rr_jamsuggestion", suggestionId);
            }
            return new { id = service.Create(row) };
        }
        private object Join()
        {
            var jam = Id("jamId");
            return ChangeParticipationStatus(jam, "Going");
        }
        private object Leave()
        {
            var jam = Id("jamId");
            return ChangeParticipationStatus(jam, "DroppedOut");
        }
        private object SetParticipationStatus()
        {
            return ChangeParticipationStatus(Id("jamId"), Text("status", 20));
        }
        private object SetParticipantStatus()
        {
            var id = Id("participantId"); var status = Text("status", 20);
            ValidateParticipationStatus(status);
            var participant = Get("rr_jamparticipant", id, "rr_jamid");
            var jam = Related(participant, "rr_jamid");
            LockJam(jam); RequireAdmin(jam);
            participant = Get("rr_jamparticipant", id, "rr_jamid", "rr_contactid", "rr_isjamadmin", "rr_participationstatus");
            if (Related(participant, "rr_jamid") != jam) throw new InvalidPluginExecutionException("Participant changed jams. Refresh and try again.");
            return UpdateParticipantStatus(participant, jam, Related(participant, "rr_contactid"), status);
        }
        private object SearchParticipants()
        {
            var jam = Id("jamId");
            if (!HasRole(participantRole, contact) && !GlobalAdmin())
                throw new InvalidPluginExecutionException("Only Jam participants or Administrators can search for participants.");
            if (participantRole == Guid.Empty || participantRole == adminRole)
                throw new InvalidPluginExecutionException("The Jam participants role is not configured.");
            Get("rr_jam", jam, "rr_name");
            var search = Text("search", 100, false) ?? "";
            var query = new QueryExpression("contact") { ColumnSet = new ColumnSet("fullname"), TopCount = 21 };
            query.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            query.Criteria.AddCondition("fullname", ConditionOperator.NotNull);
            var membership = query.AddLink("powerpagecomponent_mspp_webrole_contact", "contactid", "contactid");
            membership.LinkCriteria.AddCondition("powerpagecomponentid", ConditionOperator.Equal, participantRole);
            if (search.Length > 0)
            {
                var escaped = search.Replace("[", "[[]").Replace("%", "[%]").Replace("_", "[_]");
                query.Criteria.AddCondition("fullname", ConditionOperator.Like, "%" + escaped + "%");
            }
            query.AddOrder("fullname", OrderType.Ascending);
            query.AddOrder("contactid", OrderType.Ascending);
            var contacts = service.RetrieveMultiple(query).Entities;
            return new { people = contacts.Where(item => !string.IsNullOrWhiteSpace(item.GetAttributeValue<string>("fullname"))).Take(20)
                .Select(item => new { id = item.Id, name = item.GetAttributeValue<string>("fullname") }).ToArray(), more = contacts.Count > 20 };
        }
        private object AddParticipants()
        {
            var jam = Id("jamId");
            LockJam(jam); RequireAdmin(jam);
            if (participantRole == Guid.Empty || participantRole == adminRole)
                throw new InvalidPluginExecutionException("The Jam participants role is not configured.");
            object raw;
            var values = input.TryGetValue("contactIds", out raw) && !(raw is string) ? raw as IEnumerable : null;
            if (values == null) throw new InvalidPluginExecutionException("Select participants to add.");
            var ids = new List<Guid>();
            foreach (var value in values)
            {
                Guid id;
                if (!Guid.TryParse(Convert.ToString(value, CultureInfo.InvariantCulture), out id) || id == Guid.Empty || ids.Contains(id))
                    throw new InvalidPluginExecutionException("Invalid or duplicate participant.");
                ids.Add(id);
                if (ids.Count > 100) throw new InvalidPluginExecutionException("Select no more than 100 participants.");
            }
            if (ids.Count == 0) throw new InvalidPluginExecutionException("Select participants to add.");
            var people = new List<Entity>();
            foreach (var id in ids)
            {
                var person = Get("contact", id, "fullname", "statecode");
                if (person.GetAttributeValue<OptionSetValue>("statecode")?.Value != 0 || string.IsNullOrWhiteSpace(person.GetAttributeValue<string>("fullname")))
                    throw new InvalidPluginExecutionException("Only active contacts with a name can be added.");
                if (!HasRole(participantRole, id))
                    throw new InvalidPluginExecutionException("Only contacts in the Jam participants role can be added.");
                if (Find("rr_jamparticipant", new[] { "rr_participationstatus" }, "rr_jamid", jam, "rr_contactid", id).Count != 0)
                    throw new InvalidPluginExecutionException("A selected person is already a participant. Refresh and try again.");
                people.Add(person);
            }
            foreach (var person in people)
            {
                var name = person.GetAttributeValue<string>("fullname");
                service.Create(new Entity("rr_jamparticipant") {
                    ["rr_name"] = name, ["rr_playername"] = name, ["rr_jamid"] = Ref("rr_jam", jam),
                    ["rr_contactid"] = Ref("contact", person.Id), ["rr_isjamadmin"] = false, ["rr_participationstatus"] = "Going"
                });
            }
            return new { added = people.Count };
        }
        private object RemoveParticipant()
        {
            var id = Id("participantId");
            var person = Get("rr_jamparticipant", id, "rr_jamid");
            var jam = Related(person, "rr_jamid");
            LockJam(jam); RequireAdmin(jam);
            person = Get("rr_jamparticipant", id, "rr_jamid", "rr_contactid", "rr_isjamadmin");
            if (Find("rr_jamplay", new[] { "rr_endedat" }, "rr_jamid", jam).Any(play => play.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("Stop the current song before removing participants.");
            if (person.GetAttributeValue<bool>("rr_isjamadmin") && !Find("rr_jamparticipant", new[] { "rr_isjamadmin", "rr_participationstatus" }, "rr_jamid", jam)
                .Any(other => other.Id != id && other.GetAttributeValue<bool>("rr_isjamadmin") && ParticipationStatus(other) == "Going"))
                throw new InvalidPluginExecutionException("Assign another Going jam administrator before removing this participant.");
            var player = Related(person, "rr_contactid");
            foreach (var suggestion in Find("rr_jamsuggestion", new[] { "rr_name" }, "rr_jamid", jam))
            foreach (var slot in Find("rr_jamslot", new[] { "rr_selectedvolunteerid" }, "rr_suggestionid", suggestion.Id))
            {
                var volunteers = Find("rr_jamvolunteer", new[] { "rr_name" }, "rr_slotid", slot.Id, "rr_contactid", player);
                var selected = slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
                if (selected != null && volunteers.Any(volunteer => volunteer.Id == selected.Id))
                    service.Update(new Entity("rr_jamslot", slot.Id) { ["rr_selectedvolunteerid"] = null });
                foreach (var volunteer in volunteers) service.Delete("rr_jamvolunteer", volunteer.Id);
            }
            service.Delete("rr_jamparticipant", id);
            return new { removed = true };
        }
        private object ChangeParticipationStatus(Guid jam, string status)
        {
            ValidateParticipationStatus(status);
            LockJam(jam);
            var participant = Participant(jam);
            if (participant == null)
            {
                if (status == "DroppedOut") return new { status };
                var id = service.Create(new Entity("rr_jamparticipant") {
                    ["rr_name"] = PlayerName(contact), ["rr_playername"] = PlayerName(contact),
                    ["rr_jamid"] = Ref("rr_jam", jam), ["rr_contactid"] = Ref("contact", contact),
                    ["rr_isjamadmin"] = false, ["rr_participationstatus"] = status
                });
                return new { id, status };
            }
            return UpdateParticipantStatus(participant, jam, contact, status);
        }
        private static void ValidateParticipationStatus(string status)
        {
            if (status != "Going" && status != "Tentative" && status != "DroppedOut")
                throw new InvalidPluginExecutionException("Choose Going, Tentative, or DroppedOut.");
        }
        private object UpdateParticipantStatus(Entity participant, Guid jam, Guid player, string status)
        {
            if (status != "Going" && participant.GetAttributeValue<bool>("rr_isjamadmin"))
                throw new InvalidPluginExecutionException("Jam administrators must be Going. Remove your administrator role before changing attendance.");
            if (status != "Going" && Find("rr_jamplay", new[] { "rr_endedat" }, "rr_jamid", jam)
                .Any(x => x.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("Participation status cannot change while a song is in progress.");
            if (status != "Going" && ParticipationStatus(participant) != status)
                ClearSelectedRoles(jam, player);
            service.Update(new Entity("rr_jamparticipant", participant.Id) { ["rr_participationstatus"] = status });
            return new { id = participant.Id, status };
        }
        private void ClearSelectedRoles(Guid jam, Guid player)
        {
            foreach (var suggestion in Find("rr_jamsuggestion", new[] { "rr_name" }, "rr_jamid", jam))
            {
                foreach (var slot in Find("rr_jamslot", new[] { "rr_selectedvolunteerid" }, "rr_suggestionid", suggestion.Id))
                {
                    var selected = slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
                    if (selected == null) continue;
                    var volunteer = Get("rr_jamvolunteer", selected.Id, "rr_contactid");
                    if (Related(volunteer, "rr_contactid") == player)
                        service.Update(new Entity("rr_jamslot", slot.Id) { ["rr_selectedvolunteerid"] = null });
                }
            }
        }
        private object AddSong()
        {
            object rawJam;
            if (input.TryGetValue("jamId", out rawJam) && rawJam != null && Convert.ToString(rawJam).Length > 0)
            {
                var jam = Id("jamId");
                LockJam(jam);
                RequireParticipant(jam);
            }
            var title = Text("title", 200);
            var artist = Text("artist", 200, false);
            var matches = Find("rr_jamsong", new[] { "rr_name", "rr_artist" }, "rr_name", title)
                .Where(s => string.Equals(s.GetAttributeValue<string>("rr_artist") ?? "", artist ?? "", StringComparison.OrdinalIgnoreCase)).ToList();
            if (matches.Count > 1) throw new InvalidPluginExecutionException("Multiple matching songs exist; select one from the library.");
            if (matches.Count == 1) return new { id = matches[0].Id, existing = true };
            return new { id = CreateSong(title, artist), existing = false };
        }
        private Guid CreateSong(string title, string artist)
        {
            var song = new Entity("rr_jamsong") { ["rr_name"] = title };
            if (!string.IsNullOrEmpty(artist)) song["rr_artist"] = artist;
            var link = Text("link", 2048, false);
            if (!string.IsNullOrEmpty(link))
            {
                ValidateSongLink(link);
                song["rr_link"] = link;
            }
            object raw;
            if (input.TryGetValue("durationMinutes", out raw) && raw != null && Convert.ToString(raw).Length > 0)
                song["rr_durmins"] = ParseDuration(raw);
            var id = service.Create(song);
            var roles = Text("roles", 500, false);
            foreach (var role in RoleNames(roles)) EnsureSongRole(id, role);
            return id;
        }
        private static void ValidateSongLink(string link)
        {
            Uri url;
            if (!Uri.TryCreate(link, UriKind.Absolute, out url) || (url.Scheme != "https" && url.Scheme != "http"))
                throw new InvalidPluginExecutionException("Enter a valid HTTP or HTTPS video link.");
        }
        private decimal? OptionalDuration(string key)
        {
            object raw;
            if (!input.TryGetValue(key, out raw)) throw new InvalidPluginExecutionException(key + " is required.");
            return raw == null || string.IsNullOrWhiteSpace(Convert.ToString(raw, CultureInfo.InvariantCulture))
                ? (decimal?)null : ParseDuration(raw);
        }
        private object EditSong()
        {
            var songId = Id("songId");
            if (!input.ContainsKey("link") || !input.ContainsKey("expectedLink"))
                throw new InvalidPluginExecutionException("Song link and its previous value are required.");
            var link = Text("link", 2048, false) ?? "";
            var expectedLink = Text("expectedLink", 2048, false) ?? "";
            if (link.Length > 0) ValidateSongLink(link);
            var duration = OptionalDuration("durationMinutes");
            var expectedDuration = OptionalDuration("expectedDurationMinutes");
            LockSong(songId);
            var current = Get("rr_jamsong", songId, "rr_link", "rr_durmins");
            if (!string.Equals(current.GetAttributeValue<string>("rr_link") ?? "", expectedLink, StringComparison.Ordinal) ||
                current.GetAttributeValue<decimal?>("rr_durmins") != expectedDuration)
                throw new InvalidPluginExecutionException("Song details changed. Refresh and try again.");
            service.Update(new Entity("rr_jamsong", songId) {
                ["rr_link"] = link.Length == 0 ? null : link,
                ["rr_durmins"] = duration.HasValue ? (object)duration.Value : null
            });
            return new { updated = true };
        }
        private static IEnumerable<string> RoleNames(string roles)
        {
            var values = (roles ?? "").Split(',').Select(r => r.Trim()).Where(r => r.Length > 0)
                .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (values.Any(r => r.Length > 100)) throw new InvalidPluginExecutionException("Role name is too long.");
            return values;
        }
        private Guid EnsureSongRole(Guid song, string role)
        {
            LockSong(song);
            var matches = Find("rr_jamsongrole", new[] { "rr_name", "rr_role" }, "rr_songid", song)
                .Where(x => string.Equals(x.GetAttributeValue<string>("rr_role") ?? x.GetAttributeValue<string>("rr_name"), role, StringComparison.OrdinalIgnoreCase))
                .ToList();
            if (matches.Count > 1) throw new InvalidPluginExecutionException("Duplicate song roles require administrator attention.");
            if (matches.Count == 1) return matches[0].Id;
            return service.Create(new Entity("rr_jamsongrole") {
                ["rr_name"] = role, ["rr_role"] = role, ["rr_songid"] = Ref("rr_jamsong", song)
            });
        }
        private object AddSongRole()
        {
            var song = Id("songId");
            Get("rr_jamsong", song, "rr_name");
            var role = Text("role", 100);
            var id = EnsureSongRole(song, role);
            return new { id };
        }
        private object Suggest()
        {
            var jam = Id("jamId"); var song = Id("songId");
            LockJam(jam); RequireParticipant(jam);
            return SuggestForJam(jam, song);
        }
        private object SuggestNewSong()
        {
            var jam = Id("jamId");
            LockJam(jam); RequireParticipant(jam);
            var title = Text("title", 200);
            var artist = Text("artist", 200, false);
            var matches = Find("rr_jamsong", new[] { "rr_name", "rr_artist" }, "rr_name", title)
                .Where(s => string.Equals(s.GetAttributeValue<string>("rr_artist") ?? "", artist ?? "", StringComparison.OrdinalIgnoreCase)).ToList();
            if (matches.Count > 1) throw new InvalidPluginExecutionException("Multiple matching songs exist; select one from All songs.");
            if (matches.Count == 1) throw new InvalidPluginExecutionException("This song is already in All songs. Select the existing song instead.");
            var song = CreateSong(title, artist);
            return SuggestForJam(jam, song);
        }
        private object SuggestForJam(Guid jam, Guid song)
        {
            LockSong(song);
            var songRecord = Get("rr_jamsong", song, "rr_name");
            var existing = Find("rr_jamsuggestion", new[] { "rr_name", "rr_playorder", "rr_songid" }, "rr_jamid", jam);
            if (existing.Any(x => x.GetAttributeValue<EntityReference>("rr_songid")?.Id == song))
                throw new InvalidPluginExecutionException("This song is already suggested for the jam.");
            var order = existing.Count == 0 ? 1 : existing.Max(x => x.GetAttributeValue<int>("rr_playorder")) + 1;
            var id = service.Create(new Entity("rr_jamsuggestion") {
                ["rr_name"] = songRecord.GetAttributeValue<string>("rr_name"), ["rr_jamid"] = Ref("rr_jam", jam),
                ["rr_songid"] = Ref("rr_jamsong", song), ["rr_proposedbyid"] = Ref("contact", contact), ["rr_playorder"] = order
            });
            foreach (var role in Find("rr_jamsongrole", new[] { "rr_role" }, "rr_songid", song))
            {
                var name = role.GetAttributeValue<string>("rr_role");
                service.Create(new Entity("rr_jamslot") { ["rr_name"] = name, ["rr_role"] = name, ["rr_suggestionid"] = Ref("rr_jamsuggestion", id) });
            }
            return new { id };
        }
        private object Knowledge()
        {
            var role = Id("songRoleId");
            Get("rr_jamsongrole", role, "rr_name");
            var known = input.ContainsKey("known") && Convert.ToBoolean(input["known"], CultureInfo.InvariantCulture);
            var records = Find("rr_jamknowledge", new[] { "rr_name" }, "rr_contactid", contact, "rr_songroleid", role);
            if (known && records.Count == 0)
                service.Create(new Entity("rr_jamknowledge") { ["rr_name"] = PlayerName(contact), ["rr_contactid"] = Ref("contact", contact), ["rr_songroleid"] = Ref("rr_jamsongrole", role) });
            if (!known) foreach (var record in records) service.Delete(record.LogicalName, record.Id);
            return new { known };
        }
        private object Volunteer()
        {
            var slot = Id("slotId"); var jam = JamForSlot(slot);
            LockJam(jam); RequireParticipant(jam);
            var suggestion = Related(Get("rr_jamslot", slot, "rr_suggestionid"), "rr_suggestionid");
            RequireActiveSong(suggestion);
            if (SongInProgress(suggestion)) throw new InvalidPluginExecutionException("Roles cannot change while this song is in progress.");
            var existing = Find("rr_jamvolunteer", new[] { "rr_name" }, "rr_slotid", slot, "rr_contactid", contact);
            if (existing.Count > 0) return new { id = existing[0].Id };
            var name = PlayerName(contact);
            var id = service.Create(new Entity("rr_jamvolunteer") {
                ["rr_name"] = name, ["rr_playername"] = name, ["rr_contactid"] = Ref("contact", contact), ["rr_slotid"] = Ref("rr_jamslot", slot)
            });
            return new { id };
        }
        private object Withdraw()
        {
            var slot = Id("slotId"); var jam = JamForSlot(slot);
            LockJam(jam); RequireParticipant(jam);
            var suggestion = Related(Get("rr_jamslot", slot, "rr_suggestionid"), "rr_suggestionid");
            RequireActiveSong(suggestion);
            if (SongInProgress(suggestion)) throw new InvalidPluginExecutionException("Roles cannot change while this song is in progress.");
            var role = Get("rr_jamslot", slot, "rr_selectedvolunteerid");
            var records = Find("rr_jamvolunteer", new[] { "rr_name" }, "rr_slotid", slot, "rr_contactid", contact);
            foreach (var record in records)
            {
                if (role.GetAttributeValue<EntityReference>("rr_selectedvolunteerid")?.Id == record.Id)
                    service.Update(new Entity("rr_jamslot", slot) { ["rr_selectedvolunteerid"] = null });
                service.Delete("rr_jamvolunteer", record.Id);
            }
            return new { withdrawn = true };
        }
        private object Assign()
        {
            var slot = Id("slotId"); var jam = JamForSlot(slot);
            LockJam(jam); RequireAdmin(jam);
            var suggestionId = Related(Get("rr_jamslot", slot, "rr_suggestionid"), "rr_suggestionid");
            RequireActiveSong(suggestionId);
            if (SongInProgress(suggestionId)) throw new InvalidPluginExecutionException("Roles cannot change while this song is in progress.");
            var value = Text("volunteerId", 36, false);
            EntityReference selected = null;
            if (!string.IsNullOrEmpty(value))
            {
                var id = Id("volunteerId");
                var volunteer = Get("rr_jamvolunteer", id, "rr_slotid", "rr_contactid");
                if (Related(volunteer, "rr_slotid") != slot) throw new InvalidPluginExecutionException("Select a volunteer for this role.");
                var player = Related(volunteer, "rr_contactid");
                if (!IsGoing(jam, player))
                    throw new InvalidPluginExecutionException("Only a player marked Going can be selected.");
                selected = Ref("rr_jamvolunteer", id);
            }
            service.Update(new Entity("rr_jamslot", slot) { ["rr_selectedvolunteerid"] = selected });
            return new { assigned = selected != null };
        }
        private object AssignParticipant()
        {
            var slot = Id("slotId"); var player = Id("contactId"); var jam = JamForSlot(slot);
            LockJam(jam); RequireAdmin(jam);
            var suggestion = Related(Get("rr_jamslot", slot, "rr_suggestionid"), "rr_suggestionid");
            RequireActiveSong(suggestion);
            if (SongInProgress(suggestion)) throw new InvalidPluginExecutionException("Roles cannot change while this song is in progress.");
            if (!IsGoing(jam, player)) throw new InvalidPluginExecutionException("Only a player marked Going can be selected.");
            var volunteers = Find("rr_jamvolunteer", new[] { "rr_name" }, "rr_slotid", slot, "rr_contactid", player);
            if (volunteers.Count > 1) throw new InvalidPluginExecutionException("Duplicate role sign-ups require administrator attention.");
            Guid volunteer;
            if (volunteers.Count == 1) volunteer = volunteers[0].Id;
            else
            {
                var name = PlayerName(player);
                volunteer = service.Create(new Entity("rr_jamvolunteer") {
                    ["rr_name"] = name, ["rr_playername"] = name, ["rr_contactid"] = Ref("contact", player), ["rr_slotid"] = Ref("rr_jamslot", slot)
                });
            }
            service.Update(new Entity("rr_jamslot", slot) { ["rr_selectedvolunteerid"] = Ref("rr_jamvolunteer", volunteer) });
            return new { assigned = true };
        }
        private object Reorder()
        {
            var suggestionId = Id("suggestionId");
            var suggestion = Get("rr_jamsuggestion", suggestionId, "rr_jamid");
            var jam = Related(suggestion, "rr_jamid");
            LockJam(jam); RequireAdmin(jam);
            var direction = Text("direction", 4);
            if (direction != "up" && direction != "down") throw new InvalidPluginExecutionException("Invalid direction.");
            var songs = Find("rr_jamsuggestion", new[] { "rr_playorder", "rr_isremoved" }, "rr_jamid", jam)
                .Where(x => !x.GetAttributeValue<bool>("rr_isremoved"))
                .OrderBy(x => x.GetAttributeValue<int>("rr_playorder")).ThenBy(x => x.Id).ToList();
            var index = songs.FindIndex(x => x.Id == suggestionId);
            var other = index + (direction == "up" ? -1 : 1);
            if (index < 0 || other < 0 || other >= songs.Count) return new { moved = false };
            var item = songs[index]; songs[index] = songs[other]; songs[other] = item;
            for (var i = 0; i < songs.Count; i++)
                service.Update(new Entity("rr_jamsuggestion", songs[i].Id) { ["rr_playorder"] = i + 1 });
            return new { moved = true };
        }
        private object SetSongRemoved()
        {
            var id = Id("suggestionId");
            var suggestion = Get("rr_jamsuggestion", id, "rr_jamid");
            var jam = Related(suggestion, "rr_jamid");
            LockJam(jam); RequireAdmin(jam);
            object value;
            if (!input.TryGetValue("removed", out value) || !(value is bool))
                throw new InvalidPluginExecutionException("Choose whether the song is removed.");
            var removed = (bool)value;
            if (removed && SongInProgress(id))
                throw new InvalidPluginExecutionException("End the song before removing it.");
            suggestion = Get("rr_jamsuggestion", id, "rr_isremoved");
            var update = new Entity("rr_jamsuggestion", id) { ["rr_isremoved"] = removed };
            if (removed) update["rr_removalreason"] = RawText("reason", 4000);
            else update["rr_removalreason"] = null;
            if (!removed && suggestion.GetAttributeValue<bool>("rr_isremoved"))
            {
                var existing = Find("rr_jamsuggestion", new[] { "rr_playorder" }, "rr_jamid", jam);
                update["rr_playorder"] = existing.Max(item => item.GetAttributeValue<int>("rr_playorder")) + 1;
            }
            service.Update(update);
            return new { removed };
        }
        private object AddSlot()
        {
            var suggestionId = Id("suggestionId");
            var suggestion = Get("rr_jamsuggestion", suggestionId, "rr_jamid", "rr_songid");
            var jam = Related(suggestion, "rr_jamid"); LockJam(jam); RequireParticipant(jam);
            RequireActiveSong(suggestionId);
            if (SongInProgress(suggestionId)) throw new InvalidPluginExecutionException("Roles cannot change while this song is in progress.");
            var role = Text("role", 100);
            var id = service.Create(new Entity("rr_jamslot") {
                ["rr_name"] = role, ["rr_role"] = role, ["rr_suggestionid"] = Ref("rr_jamsuggestion", suggestionId)
            });
            var song = Related(suggestion, "rr_songid");
            EnsureSongRole(song, role);
            return new { id };
        }
        private object DeleteSlot()
        {
            var slot = Id("slotId"); var jam = JamForSlot(slot);
            LockJam(jam); RequireAdmin(jam);
            var suggestionId = Related(Get("rr_jamslot", slot, "rr_suggestionid"), "rr_suggestionid");
            RequireActiveSong(suggestionId);
            if (SongInProgress(suggestionId)) throw new InvalidPluginExecutionException("Roles cannot change while this song is in progress.");
            if (Find("rr_jamvolunteer", new[] { "rr_name" }, "rr_slotid", slot).Count != 0)
                throw new InvalidPluginExecutionException("Remove the volunteers before deleting this role.");
            service.Delete("rr_jamslot", slot);
            return new { deleted = true };
        }
        private object SetJamAdmin()
        {
            var participantId = Id("participantId");
            var participant = Get("rr_jamparticipant", participantId, "rr_jamid");
            var jam = Related(participant, "rr_jamid"); LockJam(jam);
            object value;
            if (!input.TryGetValue("isAdmin", out value) || !(value is bool)) throw new InvalidPluginExecutionException("A true or false administrator value is required.");
            var isAdmin = (bool)value;
            participant = Get("rr_jamparticipant", participantId, "rr_jamid", "rr_contactid", "rr_isjamadmin", "rr_participationstatus");
            var selfRemoval = !isAdmin && participant.GetAttributeValue<bool>("rr_isjamadmin") &&
                participant.GetAttributeValue<EntityReference>("rr_contactid")?.Id == contact;
            if (!GlobalAdmin() && !selfRemoval)
                throw new InvalidPluginExecutionException("Only a Random Rockers administrator can assign jam administrators.");
            if (isAdmin && ParticipationStatus(participant) != "Going")
                throw new InvalidPluginExecutionException("Jam administrators must be Going.");
            if (!isAdmin && participant.GetAttributeValue<bool>("rr_isjamadmin") &&
                !Find("rr_jamparticipant", new[] { "rr_isjamadmin", "rr_participationstatus" }, "rr_jamid", jam)
                    .Any(item => item.Id != participantId && item.GetAttributeValue<bool>("rr_isjamadmin") && ParticipationStatus(item) == "Going"))
                throw new InvalidPluginExecutionException("Assign another Going jam administrator before removing this role.");
            service.Update(new Entity("rr_jamparticipant", participantId) { ["rr_isjamadmin"] = isAdmin });
            return new { updated = true };
        }
        private object CreateJam()
        {
            if (!GlobalAdmin()) throw new InvalidPluginExecutionException("Only a Random Rockers administrator can create a jam.");
            var name = Text("name", 200);
            DateTimeOffset planned;
            if (!DateTimeOffset.TryParse(Text("plannedStart", 60), CultureInfo.InvariantCulture, DateTimeStyles.None, out planned))
                throw new InvalidPluginExecutionException("Enter a valid start date and time.");
            var description = RawText("description", 4000);
            var id = service.Create(new Entity("rr_jam") { ["rr_name"] = name, ["rr_plannedstart"] = planned.UtcDateTime,
                ["rr_jamstatus"] = "Planned", ["rr_description"] = description });
            var playerName = PlayerName(contact);
            service.Create(new Entity("rr_jamparticipant") {
                ["rr_name"] = playerName, ["rr_playername"] = playerName, ["rr_jamid"] = Ref("rr_jam", id),
                ["rr_contactid"] = Ref("contact", contact), ["rr_isjamadmin"] = true, ["rr_participationstatus"] = "Going"
            });
            return new { id };
        }
        private object EditJamDetails()
        {
            var id = Id("jamId");
            var jam = LockJam(id); RequireAdmin(id);
            var planned = Timestamp("plannedStart");
            var expectedText = Text("expectedPlannedStart", 60, false);
            DateTime? expected = string.IsNullOrEmpty(expectedText) ? (DateTime?)null : Timestamp("expectedPlannedStart");
            var existing = jam.GetAttributeValue<DateTime?>("rr_plannedstart");
            if ((existing.HasValue ? Utc(existing.Value) : (DateTime?)null) != expected ||
                (jam.GetAttributeValue<string>("rr_description") ?? "") != RawText("expectedDescription", 4000))
                throw new InvalidPluginExecutionException("Jam details changed. Refresh the page before saving.");
            service.Update(new Entity("rr_jam", id) {
                ["rr_plannedstart"] = planned, ["rr_description"] = RawText("description", 4000)
            });
            return new { updated = true };
        }
        private object CancelJam()
        {
            var id = Id("jamId");
            var jam = LockJam(id); RequireAdmin(id);
            if (jam.GetAttributeValue<string>("rr_jamstatus") == "Cancelled") return new { cancelled = true };
            if (jam.GetAttributeValue<string>("rr_jamstatus") == "Ended")
                throw new InvalidPluginExecutionException("An ended jam cannot be cancelled.");
            if (Find("rr_jamplay", new[] { "rr_endedat" }, "rr_jamid", id).Any(play => play.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("End the current song before cancelling the jam.");
            service.Update(new Entity("rr_jam", id) { ["rr_jamstatus"] = "Cancelled" });
            return new { cancelled = true };
        }
        private object StartJam()
        {
            var jamId = Id("jamId"); var jam = LockJam(jamId); RequireAdmin(jamId);
            if (jam.GetAttributeValue<string>("rr_jamstatus") == "Cancelled")
                throw new InvalidPluginExecutionException("A cancelled jam cannot be started.");
            if (jam.GetAttributeValue<string>("rr_jamstatus") == "Ended")
                throw new InvalidPluginExecutionException("An ended jam cannot be started.");
            if (jam.GetAttributeValue<DateTime?>("rr_startedat") != null) throw new InvalidPluginExecutionException("This jam has already started.");
            var now = DateTime.UtcNow;
            service.Update(new Entity("rr_jam", jamId) { ["rr_startedat"] = now, ["rr_jamstatus"] = "Started" });
            return new { startedAt = now };
        }
        private object EndJam()
        {
            var jamId = Id("jamId"); var jam = LockJam(jamId); RequireAdmin(jamId);
            var status = jam.GetAttributeValue<string>("rr_jamstatus");
            if (status == "Ended") return new { ended = true };
            if (status == "Cancelled") throw new InvalidPluginExecutionException("A cancelled jam cannot be ended.");
            if (jam.GetAttributeValue<DateTime?>("rr_startedat") == null)
                throw new InvalidPluginExecutionException("Start the jam first.");
            if (Find("rr_jamplay", new[] { "rr_endedat" }, "rr_jamid", jamId)
                .Any(play => play.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("Stop the current song before ending the jam.");
            service.Update(new Entity("rr_jam", jamId) { ["rr_jamstatus"] = "Ended" });
            return new { ended = true };
        }
        private object StartSong()
        {
            var suggestionId = Id("suggestionId");
            var suggestion = Get("rr_jamsuggestion", suggestionId, "rr_jamid", "rr_name", "rr_isremoved");
            var jamId = Related(suggestion, "rr_jamid"); var jam = LockJam(jamId); RequireAdmin(jamId);
            if (jam.GetAttributeValue<string>("rr_jamstatus") == "Cancelled")
                throw new InvalidPluginExecutionException("A cancelled jam cannot be started.");
            if (jam.GetAttributeValue<string>("rr_jamstatus") == "Ended")
                throw new InvalidPluginExecutionException("An ended jam cannot be started.");
            suggestion = Get("rr_jamsuggestion", suggestionId, "rr_jamid", "rr_name", "rr_isremoved");
            if (suggestion.GetAttributeValue<bool>("rr_isremoved"))
                throw new InvalidPluginExecutionException("Restore the song before starting it.");
            if (jam.GetAttributeValue<DateTime?>("rr_startedat") == null) throw new InvalidPluginExecutionException("Start the jam first.");
            if (Find("rr_jamplay", new[] { "rr_endedat" }, "rr_jamid", jamId).Any(x => x.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("End the current song first.");
            var now = DateTime.UtcNow;
            var play = service.Create(new Entity("rr_jamplay") {
                ["rr_name"] = suggestion.GetAttributeValue<string>("rr_name"), ["rr_jamid"] = Ref("rr_jam", jamId),
                ["rr_suggestionid"] = Ref("rr_jamsuggestion", suggestionId), ["rr_startedat"] = now
            });
            var players = new HashSet<Guid>();
            foreach (var slot in Find("rr_jamslot", new[] { "rr_selectedvolunteerid" }, "rr_suggestionid", suggestionId))
            {
                var selected = slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
                if (selected == null) continue;
                var volunteer = Get("rr_jamvolunteer", selected.Id, "rr_contactid");
                var player = Related(volunteer, "rr_contactid");
                if (!IsGoing(jamId, player))
                    throw new InvalidPluginExecutionException("Only players marked Going can perform a song.");
                players.Add(player);
            }
            foreach (var player in players)
            {
                var name = PlayerName(player);
                service.Create(new Entity("rr_jamplayplayer") {
                    ["rr_name"] = name, ["rr_playername"] = name, ["rr_playid"] = Ref("rr_jamplay", play),
                    ["rr_contactid"] = Ref("contact", player)
                });
            }
            return new { id = play, startedAt = now };
        }
        private object EndSong()
        {
            var playId = Id("playId");
            var play = Get("rr_jamplay", playId, "rr_jamid", "rr_suggestionid", "rr_startedat", "rr_endedat");
            var jamId = Related(play, "rr_jamid"); LockJam(jamId); RequireAdmin(jamId);
            play = Get("rr_jamplay", playId, "rr_suggestionid", "rr_startedat", "rr_endedat");
            var start = play.GetAttributeValue<DateTime?>("rr_startedat");
            if (start == null || play.GetAttributeValue<DateTime?>("rr_endedat") != null) throw new InvalidPluginExecutionException("This song is not in progress.");
            var now = DateTime.UtcNow;
            var minutes = Math.Round((decimal)(now - start.Value.ToUniversalTime()).TotalMinutes, 2, MidpointRounding.AwayFromZero);
            if (minutes < 0 || minutes > 1440) throw new InvalidPluginExecutionException("Invalid song duration; ask an administrator to correct the timestamps.");
            var suggestion = Get("rr_jamsuggestion", Related(play, "rr_suggestionid"), "rr_songid");
            var song = Related(suggestion, "rr_songid");
            foreach (var slot in Find("rr_jamslot", new[] { "rr_role", "rr_selectedvolunteerid" }, "rr_suggestionid", Related(play, "rr_suggestionid")))
            {
                var volunteerRef = slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
                if (volunteerRef == null) continue;
                var volunteer = Get("rr_jamvolunteer", volunteerRef.Id, "rr_contactid");
                var player = Related(volunteer, "rr_contactid");
                var role = slot.GetAttributeValue<string>("rr_role");
                if (string.IsNullOrWhiteSpace(role)) continue;
                var songRole = EnsureSongRole(song, role);
                if (Find("rr_jamknowledge", new[] { "rr_name" }, "rr_contactid", player, "rr_songroleid", songRole).Count == 0)
                    service.Create(new Entity("rr_jamknowledge") {
                        ["rr_name"] = PlayerName(player), ["rr_contactid"] = Ref("contact", player),
                        ["rr_songroleid"] = Ref("rr_jamsongrole", songRole)
                    });
            }
            service.Update(new Entity("rr_jamplay", playId) { ["rr_endedat"] = now, ["rr_durationmins"] = minutes, ["rr_durationadjusted"] = false });
            return new { endedAt = now, durationMinutes = minutes };
        }
        private static decimal ParseDuration(object raw)
        {
            decimal value;
            if (!decimal.TryParse(Convert.ToString(raw, CultureInfo.InvariantCulture), NumberStyles.Number, CultureInfo.InvariantCulture, out value) || value < 0 || value > 1440)
                throw new InvalidPluginExecutionException("Duration must be between 0 and 1440 minutes.");
            return Math.Round(value, 2, MidpointRounding.AwayFromZero);
        }
        private object Duration()
        {
            var playId = Id("playId"); var play = Get("rr_jamplay", playId, "rr_jamid", "rr_endedat");
            var jamId = Related(play, "rr_jamid"); LockJam(jamId); RequireAdmin(jamId);
            play = Get("rr_jamplay", playId, "rr_startedat", "rr_endedat");
            if (play.GetAttributeValue<DateTime?>("rr_endedat") == null) throw new InvalidPluginExecutionException("End the song before changing its duration.");
            var start = play.GetAttributeValue<DateTime?>("rr_startedat");
            if (start == null) throw new InvalidPluginExecutionException("The play has no start time.");
            object raw;
            if (!input.TryGetValue("durationMinutes", out raw)) throw new InvalidPluginExecutionException("Duration is required.");
            var duration = ParseDuration(raw);
            service.Update(new Entity("rr_jamplay", playId) {
                ["rr_durationmins"] = duration, ["rr_durationadjusted"] = true, ["rr_endedat"] = EndTime(start.Value, duration)
            });
            return new { durationMinutes = duration };
        }
        private static DateTime Utc(DateTime value)
        {
            return value.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(value, DateTimeKind.Utc) : value.ToUniversalTime();
        }
        private static DateTime EndTime(DateTime start, decimal duration)
        {
            try { return Utc(start).AddTicks(decimal.ToInt64(duration * TimeSpan.TicksPerMinute)); }
            catch (ArgumentOutOfRangeException) { throw new InvalidPluginExecutionException("The resulting end time is invalid."); }
        }
        private DateTime Timestamp(string field)
        {
            var text = Text(field, 60);
            DateTimeOffset value;
            if (!(text.EndsWith("Z", StringComparison.OrdinalIgnoreCase) ||
                System.Text.RegularExpressions.Regex.IsMatch(text, @"[+-]\d{2}:\d{2}$")) ||
                !DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.None, out value))
                throw new InvalidPluginExecutionException("Enter a valid start and end time.");
            return value.UtcDateTime;
        }
        private HashSet<Guid> PlayerIds(string field)
        {
            object raw;
            if (!input.TryGetValue(field, out raw) || !(raw is IEnumerable) || raw is string)
                throw new InvalidPluginExecutionException("A player list is required.");
            var result = new HashSet<Guid>();
            foreach (var item in (IEnumerable)raw)
            {
                Guid id;
                if (!(item is string) || !Guid.TryParse((string)item, out id) || id == Guid.Empty || !result.Add(id) || result.Count > 500)
                    throw new InvalidPluginExecutionException("Invalid player list.");
            }
            return result;
        }
        private object EditPlay()
        {
            var playId = Id("playId");
            var start = Timestamp("startedAt");
            var expectedStart = Timestamp("expectedStartedAt");
            var expectedEnd = Timestamp("expectedEndedAt");
            var duration = OptionalDuration("durationMinutes");
            if (duration == null) throw new InvalidPluginExecutionException("Duration is required.");
            var expectedDuration = OptionalDuration("expectedDurationMinutes");
            var players = PlayerIds("playerIds");
            var expectedPlayers = PlayerIds("expectedPlayerIds");
            var play = Get("rr_jamplay", playId, "rr_jamid");
            var jamId = Related(play, "rr_jamid");
            LockJam(jamId); RequireAdmin(jamId);
            play = Get("rr_jamplay", playId, "rr_startedat", "rr_endedat", "rr_durationmins");
            var currentStart = play.GetAttributeValue<DateTime?>("rr_startedat");
            var currentEnd = play.GetAttributeValue<DateTime?>("rr_endedat");
            if (currentEnd == null) throw new InvalidPluginExecutionException("End the song before editing its play statistics.");
            var records = Find("rr_jamplayplayer", new[] { "rr_contactid" }, "rr_playid", playId);
            var currentPlayers = new HashSet<Guid>();
            foreach (var record in records)
            {
                var player = record.GetAttributeValue<EntityReference>("rr_contactid");
                if (player == null || !currentPlayers.Add(player.Id))
                    throw new InvalidPluginExecutionException("The play has invalid player records; contact an administrator.");
            }
            if (currentStart == null || Utc(currentStart.Value) != expectedStart || Utc(currentEnd.Value) != expectedEnd ||
                play.GetAttributeValue<decimal?>("rr_durationmins") != expectedDuration || !currentPlayers.SetEquals(expectedPlayers))
                throw new InvalidPluginExecutionException("Play statistics changed. Refresh the page before saving.");
            var allowed = new HashSet<Guid>(currentPlayers);
            foreach (var participant in Find("rr_jamparticipant", new[] { "rr_contactid" }, "rr_jamid", jamId))
            {
                var player = participant.GetAttributeValue<EntityReference>("rr_contactid");
                if (player != null) allowed.Add(player.Id);
            }
            if (!players.IsSubsetOf(allowed))
                throw new InvalidPluginExecutionException("Players must belong to this jam.");
            var end = EndTime(start, duration.Value);
            service.Update(new Entity("rr_jamplay", playId) {
                ["rr_startedat"] = start, ["rr_endedat"] = end, ["rr_durationmins"] = duration.Value, ["rr_durationadjusted"] = true
            });
            foreach (var record in records.Where(item => !players.Contains(Related(item, "rr_contactid"))))
                service.Delete("rr_jamplayplayer", record.Id);
            foreach (var player in players.Except(currentPlayers))
            {
                var name = PlayerName(player);
                service.Create(new Entity("rr_jamplayplayer") {
                    ["rr_name"] = name, ["rr_playername"] = name, ["rr_playid"] = Ref("rr_jamplay", playId),
                    ["rr_contactid"] = Ref("contact", player)
                });
            }
            return new { updated = true };
        }
    }
}
