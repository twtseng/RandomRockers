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
        private IOrganizationService lockingService;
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
            contact = portal.PortalsContactId;
            ContactAuditedService.Stamp(target, contact, true);
            lockingService = ((IOrganizationServiceFactory)provider.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(null);
            service = new ContactAuditedService(lockingService, contact);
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
                case "searchSongPlayers": result = SearchSongPlayers(); break;
                case "addParticipants": result = AddParticipants(); break;
                case "removeParticipant": result = RemoveParticipant(); break;
                case "addSong": result = AddSong(); break;
                case "editSong": result = EditSong(); break;
                case "deleteSong": result = DeleteSong(); break;
                case "addSongLink": result = AddSongLink(); break;
                case "editSongLink": result = EditSongLink(); break;
                case "deleteSongLink": result = DeleteSongLink(); break;
                case "addJamLink": result = AddJamLink(); break;
                case "editJamLink": result = EditJamLink(); break;
                case "deleteJamLink": result = DeleteJamLink(); break;
                case "addSongRole": result = AddSongRole(); break;
                case "deleteSongRole": result = DeleteSongRole(); break;
                case "setSongRoleRules": result = SetSongRoleRules(); break;
                case "suggest": result = Suggest(); break;
                case "suggestNewSong": result = SuggestNewSong(); break;
                case "knowledge": result = Knowledge(); break;
                case "setPlayerKnowledge": result = SetPlayerKnowledge(); break;
                case "volunteer": result = Volunteer(); break;
                case "withdraw": result = Withdraw(); break;
                case "assign": result = Assign(); break;
                case "assignParticipant": result = AssignParticipant(); break;
                case "assignPlayedRole": result = AssignPlayedRole(); break;
                case "addSlot": result = AddSlot(); break;
                case "deleteSlot": result = DeleteSlot(); break;
                case "setJamAdmin": result = SetJamAdmin(); break;
                case "createJam": result = CreateJam(); break;
                case "editJamDetails": result = EditJamDetails(); break;
                case "cancelJam": result = CancelJam(); break;
                case "deleteJam": result = DeleteJam(); break;
                case "reorder": result = Reorder(); break;
                case "setSongRemoved": result = SetSongRemoved(); break;
                case "cloneSong": result = CloneSong(); break;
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
            var song = Get("rr_jamsuggestion", suggestion, "rr_isremoved");
            if (song.GetAttributeValue<bool>("rr_isremoved"))
                throw new InvalidPluginExecutionException("Restore the song before changing its sign-ups or roles.");
            if (Find("rr_jamplay", new[] { "rr_endedat" }, "rr_suggestionid", suggestion)
                    .Any(play => play.GetAttributeValue<DateTime?>("rr_endedat") != null))
                throw new InvalidPluginExecutionException("Replay the song to change sign-ups or roles.");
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
        private bool IsConfirmedParticipant(Guid jam, Guid player)
        {
            var participants = Find("rr_jamparticipant", new[] { "rr_participationstatus" }, "rr_jamid", jam, "rr_contactid", player);
            if (participants.Count > 1) throw new InvalidPluginExecutionException("Duplicate jam participants require administrator attention.");
            return participants.Count == 1 && ConfirmedAttendance(participants[0], jam);
        }
        private bool ConfirmedAttendance(Entity participant, Guid jam)
        {
            var status = ParticipationStatus(participant);
            return status == "Going" || (status == "Went" && Get("rr_jam", jam, "rr_jamstatus").GetAttributeValue<string>("rr_jamstatus") == "Ended");
        }
        private string StatusForJam(Guid jam, string status)
        {
            ValidateParticipationStatus(status);
            var ended = Get("rr_jam", jam, "rr_jamstatus").GetAttributeValue<string>("rr_jamstatus") == "Ended";
            if (status == "Went" && !ended) throw new InvalidPluginExecutionException("Went is only available for ended jams.");
            return ended && status == "Going" ? "Went" : status;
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
            if (!(participant != null && participant.GetAttributeValue<bool>("rr_isjamadmin") && ConfirmedAttendance(participant, jam)) && !GlobalAdmin())
                throw new InvalidPluginExecutionException("Only a jam administrator may do that.");
        }
        private Entity LockJam(Guid id)
        {
            var jam = Get("rr_jam", id, "rr_name", "rr_startedat", "rr_plannedstart", "rr_jamstatus", "rr_description");
            lockingService.Update(new Entity("rr_jam", id) { ["rr_name"] = jam.GetAttributeValue<string>("rr_name") });
            return Get("rr_jam", id, "rr_name", "rr_startedat", "rr_plannedstart", "rr_jamstatus", "rr_description");
        }
        private Entity LockSong(Guid id)
        {
            var song = Get("rr_jamsong", id, "rr_name");
            lockingService.Update(new Entity("rr_jamsong", id) { ["rr_name"] = song.GetAttributeValue<string>("rr_name") });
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
            if (!IsConfirmedParticipant(jam, contact))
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
            if (participant == null || (!ConfirmedAttendance(participant, jam) && ParticipationStatus(participant) != "Tentative"))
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
            status = StatusForJam(jam, status);
            participant = Get("rr_jamparticipant", id, "rr_jamid", "rr_contactid", "rr_isjamadmin", "rr_participationstatus");
            if (Related(participant, "rr_jamid") != jam) throw new InvalidPluginExecutionException("Participant changed jams. Refresh and try again.");
            return UpdateParticipantStatus(participant, jam, Related(participant, "rr_contactid"), status);
        }
        private object SearchParticipants()
        {
            var jam = Id("jamId");
            if (!HasRole(participantRole, contact) && !GlobalAdmin())
                throw new InvalidPluginExecutionException("Only Jam participants or Administrators can search for participants.");
            Get("rr_jam", jam, "rr_name");
            return SearchParticipantDirectory();
        }
        private object SearchSongPlayers()
        {
            if (!GlobalAdmin()) throw new InvalidPluginExecutionException("Only a Random Rockers administrator can manage song players.");
            return SearchParticipantDirectory();
        }
        private object SearchParticipantDirectory()
        {
            if (participantRole == Guid.Empty || participantRole == adminRole)
                throw new InvalidPluginExecutionException("The Jam participants role is not configured.");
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
                    ["rr_contactid"] = Ref("contact", person.Id), ["rr_isjamadmin"] = false, ["rr_participationstatus"] = StatusForJam(jam, "Going")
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
                .Any(other => other.Id != id && other.GetAttributeValue<bool>("rr_isjamadmin") && ConfirmedAttendance(other, jam)))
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
            status = StatusForJam(jam, status);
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
            if (status != "Going" && status != "Went" && status != "Tentative" && status != "DroppedOut")
                throw new InvalidPluginExecutionException("Choose Going, Went, Tentative, or DroppedOut.");
        }
        private object UpdateParticipantStatus(Entity participant, Guid jam, Guid player, string status)
        {
            var confirmed = status == "Going" || status == "Went";
            if (!confirmed && participant.GetAttributeValue<bool>("rr_isjamadmin"))
                throw new InvalidPluginExecutionException("Jam administrators must be Going. Remove your administrator role before changing attendance.");
            if (!confirmed && Find("rr_jamplay", new[] { "rr_endedat" }, "rr_jamid", jam)
                .Any(x => x.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("Participation status cannot change while a song is in progress.");
            if (!confirmed && ParticipationStatus(participant) != status)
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
            if (link.Any(char.IsWhiteSpace) || !Uri.TryCreate(link, UriKind.Absolute, out url) ||
                (url.Scheme != "https" && url.Scheme != "http") || string.IsNullOrEmpty(url.Host))
                throw new InvalidPluginExecutionException("Enter a valid HTTP or HTTPS link.");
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
            var legacyLink = input.ContainsKey("link") || input.ContainsKey("expectedLink");
            if (legacyLink && (!input.ContainsKey("link") || !input.ContainsKey("expectedLink")))
                throw new InvalidPluginExecutionException("Song link and its previous value are required.");
            var link = legacyLink ? Text("link", 2048, false) ?? "" : null;
            var expectedLink = legacyLink ? Text("expectedLink", 2048, false) ?? "" : null;
            if (legacyLink && link.Length > 0) ValidateSongLink(link);
            var duration = OptionalDuration("durationMinutes");
            var expectedDuration = OptionalDuration("expectedDurationMinutes");
            var hasNotes = input.ContainsKey("note") || input.ContainsKey("expectedNote");
            Entity suggestion = null;
            string note = null;
            if (hasNotes)
            {
                if (!input.ContainsKey("note") || !input.ContainsKey("expectedNote"))
                    throw new InvalidPluginExecutionException("Song notes and their previous value are required.");
                var jamId = Id("jamId");
                var suggestionId = Id("suggestionId");
                note = RawText("note", 4000);
                var expectedNote = RawText("expectedNote", 4000);
                LockJam(jamId);
                if (!IsConfirmedParticipant(jamId, contact)) throw new InvalidPluginExecutionException("Only Going participants can edit notes.");
                suggestion = Get("rr_jamsuggestion", suggestionId, "rr_jamid", "rr_songid", "rr_notes");
                if (Related(suggestion, "rr_jamid") != jamId || Related(suggestion, "rr_songid") != songId)
                    throw new InvalidPluginExecutionException("The song is not in this jam.");
                if ((suggestion.GetAttributeValue<string>("rr_notes") ?? "") != expectedNote)
                    throw new InvalidPluginExecutionException("Notes changed. Close and reopen them before saving.");
            }
            LockSong(songId);
            var current = Get("rr_jamsong", songId, "rr_link", "rr_durmins");
            if ((legacyLink && !string.Equals(current.GetAttributeValue<string>("rr_link") ?? "", expectedLink, StringComparison.Ordinal)) ||
                current.GetAttributeValue<decimal?>("rr_durmins") != expectedDuration)
                throw new InvalidPluginExecutionException("Song details changed. Refresh and try again.");
            var update = new Entity("rr_jamsong", songId) { ["rr_durmins"] = duration.HasValue ? (object)duration.Value : null };
            if (legacyLink) update["rr_link"] = link.Length == 0 ? null : link;
            service.Update(update);
            if (suggestion != null) service.Update(new Entity("rr_jamsuggestion", suggestion.Id) { ["rr_notes"] = note });
            return new { updated = true };
        }
        private object AddSongLink()
        {
            var song = Id("songId");
            var name = Text("text", 200); var url = Text("url", 2048);
            ValidateSongLink(url);
            LockSong(song);
            var id = service.Create(new Entity("rr_jamsonglink") {
                ["rr_name"] = name, ["rr_url"] = url, ["rr_songid"] = Ref("rr_jamsong", song)
            });
            return new { id };
        }
        private Entity LockSongLink()
        {
            var id = Id("linkId");
            var link = Get("rr_jamsonglink", id, "rr_songid");
            LockSong(Related(link, "rr_songid"));
            link = Get("rr_jamsonglink", id, "rr_name", "rr_url", "rr_songid");
            if (!string.Equals(link.GetAttributeValue<string>("rr_name") ?? "", Text("expectedText", 200), StringComparison.Ordinal) ||
                !string.Equals(link.GetAttributeValue<string>("rr_url") ?? "", Text("expectedUrl", 2048), StringComparison.Ordinal))
                throw new InvalidPluginExecutionException("Link changed. Refresh and try again.");
            return link;
        }
        private object EditSongLink()
        {
            var name = Text("text", 200); var url = Text("url", 2048);
            ValidateSongLink(url);
            var link = LockSongLink();
            service.Update(new Entity("rr_jamsonglink", link.Id) { ["rr_name"] = name, ["rr_url"] = url });
            return new { updated = true };
        }
        private object DeleteSongLink()
        {
            var link = LockSongLink();
            service.Delete("rr_jamsonglink", link.Id);
            return new { deleted = true };
        }
        private object AddJamLink()
        {
            var jam = Id("jamId");
            LockJam(jam); RequireAdmin(jam);
            var name = Text("text", 200); var url = Text("url", 2048);
            ValidateSongLink(url);
            var id = service.Create(new Entity("rr_jamlink") {
                ["rr_name"] = name, ["rr_url"] = url, ["rr_jamid"] = Ref("rr_jam", jam)
            });
            return new { id };
        }
        private Entity LockJamLink()
        {
            var jam = Id("jamId"); var id = Id("linkId");
            LockJam(jam); RequireAdmin(jam);
            var link = Get("rr_jamlink", id, "rr_jamid", "rr_name", "rr_url");
            if (Related(link, "rr_jamid") != jam) throw new InvalidPluginExecutionException("The link is not in this jam.");
            if ((link.GetAttributeValue<string>("rr_name") ?? "") != Text("expectedText", 200) ||
                (link.GetAttributeValue<string>("rr_url") ?? "") != Text("expectedUrl", 2048))
                throw new InvalidPluginExecutionException("Link changed. Refresh and try again.");
            return link;
        }
        private object EditJamLink()
        {
            var link = LockJamLink();
            var name = Text("text", 200); var url = Text("url", 2048);
            ValidateSongLink(url);
            service.Update(new Entity("rr_jamlink", link.Id) { ["rr_name"] = name, ["rr_url"] = url });
            return new { updated = true };
        }
        private object DeleteJamLink()
        {
            var link = LockJamLink(); service.Delete("rr_jamlink", link.Id);
            return new { deleted = true };
        }
        private object DeleteSong()
        {
            if (!GlobalAdmin()) throw new InvalidPluginExecutionException("Only a Random Rockers administrator can delete a song.");
            var songId = Id("songId");
            Get("rr_jamsong", songId, "rr_name");
            var suggestions = Find("rr_jamsuggestion", new[] { "rr_jamid" }, "rr_songid", songId);
            var locked = new HashSet<Guid>();
            foreach (var jamId in suggestions.Select(s => Related(s, "rr_jamid")).Distinct().OrderBy(id => id))
            {
                LockJam(jamId);
                locked.Add(jamId);
            }
            LockSong(songId);
            suggestions = Find("rr_jamsuggestion", new[] { "rr_jamid" }, "rr_songid", songId);
            foreach (var jamId in suggestions.Select(s => Related(s, "rr_jamid")).Distinct().OrderBy(id => id))
                if (locked.Add(jamId)) LockJam(jamId);
            if (suggestions.Any(s => SongInProgress(s.Id)))
                throw new InvalidPluginExecutionException("End the song in every jam before deleting it.");
            foreach (var suggestion in suggestions)
            {
                foreach (var play in Find("rr_jamplay", new[] { "rr_name" }, "rr_suggestionid", suggestion.Id))
                {
                    foreach (var player in Find("rr_jamplayplayer", new[] { "rr_name" }, "rr_playid", play.Id))
                        service.Delete(player.LogicalName, player.Id);
                    service.Delete(play.LogicalName, play.Id);
                }
                foreach (var message in Find("rr_jammessage", new[] { "rr_name" }, "rr_suggestionid", suggestion.Id))
                    service.Delete(message.LogicalName, message.Id);
                foreach (var slot in Find("rr_jamslot", new[] { "rr_selectedvolunteerid" }, "rr_suggestionid", suggestion.Id))
                {
                    if (slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid") != null)
                        service.Update(new Entity("rr_jamslot", slot.Id) { ["rr_selectedvolunteerid"] = null });
                    foreach (var volunteer in Find("rr_jamvolunteer", new[] { "rr_name" }, "rr_slotid", slot.Id))
                        service.Delete(volunteer.LogicalName, volunteer.Id);
                    service.Delete(slot.LogicalName, slot.Id);
                }
                service.Delete(suggestion.LogicalName, suggestion.Id);
            }
            foreach (var role in Find("rr_jamsongrole", new[] { "rr_name" }, "rr_songid", songId))
            {
                foreach (var knowledge in Find("rr_jamknowledge", new[] { "rr_name" }, "rr_songroleid", role.Id))
                    service.Delete(knowledge.LogicalName, knowledge.Id);
                service.Delete(role.LogicalName, role.Id);
            }
            foreach (var link in Find("rr_jamsonglink", new[] { "rr_name" }, "rr_songid", songId))
                service.Delete(link.LogicalName, link.Id);
            service.Delete("rr_jamsong", songId);
            return new { deleted = true };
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
        private object DeleteSongRole()
        {
            if (!GlobalAdmin()) throw new InvalidPluginExecutionException("Only a Random Rockers administrator can remove song parts.");
            var song = Id("songId"); var roleId = Id("songRoleId");
            if (!input.ContainsKey("expectedRole")) throw new InvalidPluginExecutionException("The previous part name is required.");
            var expected = RawText("expectedRole", 100);
            LockSong(song);
            var record = Get("rr_jamsongrole", roleId, "rr_songid", "rr_role");
            var name = record.GetAttributeValue<string>("rr_role") ?? "";
            if (Related(record, "rr_songid") != song || name != expected)
                throw new InvalidPluginExecutionException("The song part changed. Refresh and try again.");
            var songRecord = Get("rr_jamsong", song, "rr_rolerules");
            var raw = songRecord.GetAttributeValue<string>("rr_rolerules") ?? "";
            var otherSameName = Find("rr_jamsongrole", new[] { "rr_role" }, "rr_songid", song)
                .Any(item => item.Id != roleId && string.Equals((item.GetAttributeValue<string>("rr_role") ?? "").Trim(), name.Trim(), StringComparison.OrdinalIgnoreCase));
            if (!otherSameName && !string.IsNullOrWhiteSpace(name) && raw.Length > 0)
            {
                object[] rules;
                try { rules = new JavaScriptSerializer().DeserializeObject(raw) as object[]; }
                catch { rules = null; }
                if (raw.Length > 10000 || rules == null || rules.Length > 100)
                    throw new InvalidPluginExecutionException("Song part compatibility settings are invalid. Clear them before removing a part.");
                var retained = new List<object>(); var pairs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var item in rules)
                {
                    var rule = item as Dictionary<string, object>;
                    if (rule == null || rule.Count != 3 || !rule.ContainsKey("a") || !rule.ContainsKey("b") || !rule.ContainsKey("mode") ||
                        !(rule["a"] is string) || !(rule["b"] is string) || !(rule["mode"] is string))
                        throw new InvalidPluginExecutionException("Song part compatibility settings are invalid. Clear them before removing a part.");
                    var a = ((string)rule["a"]).Trim(); var b = ((string)rule["b"]).Trim(); var mode = (string)rule["mode"];
                    var first = string.Compare(a, b, StringComparison.OrdinalIgnoreCase) < 0 ? a : b;
                    var second = first == a ? b : a;
                    if (a.Length == 0 || b.Length == 0 || a.Length > 100 || b.Length > 100 ||
                        string.Equals(a, b, StringComparison.OrdinalIgnoreCase) || (mode != "allow" && mode != "deny") ||
                        !pairs.Add(first.Length.ToString(CultureInfo.InvariantCulture) + ":" + first + second))
                        throw new InvalidPluginExecutionException("Song part compatibility settings are invalid. Clear them before removing a part.");
                    if (!string.Equals(a, name.Trim(), StringComparison.OrdinalIgnoreCase) && !string.Equals(b, name.Trim(), StringComparison.OrdinalIgnoreCase)) retained.Add(item);
                }
                if (retained.Count != rules.Length)
                    service.Update(new Entity("rr_jamsong", song) { ["rr_rolerules"] = new JavaScriptSerializer().Serialize(retained) });
            }
            foreach (var knowledge in Find("rr_jamknowledge", new[] { "rr_name" }, "rr_songroleid", roleId))
                service.Delete(knowledge.LogicalName, knowledge.Id);
            service.Delete("rr_jamsongrole", roleId);
            return new { deleted = true };
        }
        private object SetSongRoleRules()
        {
            var song = Id("songId");
            var value = RawText("rules", 10000); var expected = RawText("expectedRules", 10000);
            if (!input.ContainsKey("rules") || !input.ContainsKey("expectedRules"))
                throw new InvalidPluginExecutionException("Role rules and their previous value are required.");
            LockSong(song);
            var current = Get("rr_jamsong", song, "rr_rolerules");
            if ((current.GetAttributeValue<string>("rr_rolerules") ?? "") != expected)
                throw new InvalidPluginExecutionException("Role rules changed. Refresh and try again.");
            object[] rules;
            try { rules = new JavaScriptSerializer().DeserializeObject(value) as object[]; }
            catch { throw new InvalidPluginExecutionException("Invalid role rules."); }
            if (rules == null || rules.Length > 100) throw new InvalidPluginExecutionException("Invalid role rules.");
            var names = new HashSet<string>(Find("rr_jamsongrole", new[] { "rr_role" }, "rr_songid", song)
                .Select(role => (role.GetAttributeValue<string>("rr_role") ?? "").Trim()), StringComparer.OrdinalIgnoreCase);
            var pairs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var item in rules)
            {
                var rule = item as Dictionary<string, object>;
                if (rule == null || rule.Count != 3 || !rule.ContainsKey("a") || !rule.ContainsKey("b") || !rule.ContainsKey("mode") ||
                    !(rule["a"] is string) || !(rule["b"] is string) || !(rule["mode"] is string))
                    throw new InvalidPluginExecutionException("Invalid role rules.");
                var a = ((string)rule["a"]).Trim(); var b = ((string)rule["b"]).Trim(); var mode = (string)rule["mode"];
                if (a.Length == 0 || b.Length == 0 || a.Length > 100 || b.Length > 100 ||
                    !names.Contains(a) || !names.Contains(b) || string.Equals(a, b, StringComparison.OrdinalIgnoreCase) ||
                    (mode != "allow" && mode != "deny")) throw new InvalidPluginExecutionException("Invalid role rules.");
                var first = string.Compare(a, b, StringComparison.OrdinalIgnoreCase) < 0 ? a : b;
                var second = first == a ? b : a;
                var pair = first.Length.ToString(CultureInfo.InvariantCulture) + ":" + first + second;
                if (!pairs.Add(pair)) throw new InvalidPluginExecutionException("Duplicate role rules.");
            }
            service.Update(new Entity("rr_jamsong", song) { ["rr_rolerules"] = value });
            return new { updated = true };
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
            var roleRecord = Get("rr_jamsongrole", role, "rr_songid");
            LockSong(Related(roleRecord, "rr_songid"));
            Get("rr_jamsongrole", role, "rr_name");
            var known = input.ContainsKey("known") && Convert.ToBoolean(input["known"], CultureInfo.InvariantCulture);
            var records = Find("rr_jamknowledge", new[] { "rr_name" }, "rr_contactid", contact, "rr_songroleid", role);
            if (known && records.Count == 0)
                service.Create(new Entity("rr_jamknowledge") { ["rr_name"] = PlayerName(contact), ["rr_contactid"] = Ref("contact", contact), ["rr_songroleid"] = Ref("rr_jamsongrole", role) });
            if (!known) foreach (var record in records) service.Delete(record.LogicalName, record.Id);
            return new { known };
        }
        private object SetPlayerKnowledge()
        {
            if (!GlobalAdmin()) throw new InvalidPluginExecutionException("Only a Random Rockers administrator can manage song players.");
            var role = Id("songRoleId"); var player = Id("contactId");
            var roleRecord = Get("rr_jamsongrole", role, "rr_songid");
            LockSong(Related(roleRecord, "rr_songid"));
            Get("rr_jamsongrole", role, "rr_name");
            var known = input.ContainsKey("known") && Convert.ToBoolean(input["known"], CultureInfo.InvariantCulture);
            var records = Find("rr_jamknowledge", new[] { "rr_name" }, "rr_contactid", player, "rr_songroleid", role);
            if (known && records.Count == 0)
            {
                if (participantRole == Guid.Empty || participantRole == adminRole)
                    throw new InvalidPluginExecutionException("The Jam participants role is not configured.");
                var person = Get("contact", player, "fullname", "statecode");
                if (person.GetAttributeValue<OptionSetValue>("statecode")?.Value != 0 || string.IsNullOrWhiteSpace(person.GetAttributeValue<string>("fullname")) || !HasRole(participantRole, player))
                    throw new InvalidPluginExecutionException("Only active Jam participants with a name can be added.");
                service.Create(new Entity("rr_jamknowledge") { ["rr_name"] = person.GetAttributeValue<string>("fullname"), ["rr_contactid"] = Ref("contact", player), ["rr_songroleid"] = Ref("rr_jamsongrole", role) });
            }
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
                if (!IsConfirmedParticipant(jam, player))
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
            if (!IsConfirmedParticipant(jam, player)) throw new InvalidPluginExecutionException("Only a player marked Going can be selected.");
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
        private object AssignPlayedRole()
        {
            var slotId = Id("slotId"); var playId = Id("playId");
            var playerText = Text("contactId", 36, false);
            var expectedText = Text("expectedVolunteerId", 36, false);
            Guid playerId = Guid.Empty, expectedVolunteer = Guid.Empty;
            if (!string.IsNullOrEmpty(playerText) && (!Guid.TryParse(playerText, out playerId) || playerId == Guid.Empty))
                throw new InvalidPluginExecutionException("Invalid contactId.");
            if (!string.IsNullOrEmpty(expectedText) && (!Guid.TryParse(expectedText, out expectedVolunteer) || expectedVolunteer == Guid.Empty))
                throw new InvalidPluginExecutionException("Invalid expectedVolunteerId.");
            var expectedPlayers = PlayerIds("expectedPlayerIds");
            var jamId = JamForSlot(slotId); LockJam(jamId); RequireAdmin(jamId);
            var slot = Get("rr_jamslot", slotId, "rr_suggestionid", "rr_selectedvolunteerid");
            var suggestionId = Related(slot, "rr_suggestionid");
            var suggestion = Get("rr_jamsuggestion", suggestionId, "rr_isremoved");
            if (suggestion.GetAttributeValue<bool>("rr_isremoved")) throw new InvalidPluginExecutionException("Restore the song before changing its roles.");
            var plays = Find("rr_jamplay", new[] { "rr_startedat", "rr_endedat" }, "rr_suggestionid", suggestionId);
            var current = plays.Where(item => item.GetAttributeValue<DateTime?>("rr_endedat") == null)
                .OrderByDescending(item => item.GetAttributeValue<DateTime?>("rr_startedat")).ThenBy(item => item.Id).FirstOrDefault() ??
                plays.OrderByDescending(item => item.GetAttributeValue<DateTime?>("rr_startedat")).ThenBy(item => item.Id).FirstOrDefault();
            if (current == null || current.Id != playId) throw new InvalidPluginExecutionException("The song play changed. Refresh and try again.");
            var oldRef = slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
            if ((oldRef?.Id ?? Guid.Empty) != expectedVolunteer) throw new InvalidPluginExecutionException("The role changed. Refresh and try again.");
            var records = Find("rr_jamplayplayer", new[] { "rr_contactid" }, "rr_playid", playId);
            var recorded = new HashSet<Guid>();
            foreach (var record in records)
            {
                var reference = record.GetAttributeValue<EntityReference>("rr_contactid");
                if (reference == null || !recorded.Add(reference.Id)) throw new InvalidPluginExecutionException("The play has invalid player records; contact an administrator.");
            }
            if (!recorded.SetEquals(expectedPlayers)) throw new InvalidPluginExecutionException("Play statistics changed. Refresh and try again.");
            Guid oldPlayer = Guid.Empty;
            if (oldRef != null)
            {
                var old = Get("rr_jamvolunteer", oldRef.Id, "rr_contactid", "rr_slotid");
                if (Related(old, "rr_slotid") != slotId) throw new InvalidPluginExecutionException("The selected performer does not belong to this role.");
                oldPlayer = Related(old, "rr_contactid");
            }
            Entity chosen = null;
            if (playerId != Guid.Empty)
            {
                var participants = Find("rr_jamparticipant", new[] { "rr_contactid" }, "rr_jamid", jamId, "rr_contactid", playerId);
                if (participants.Count != 1) throw new InvalidPluginExecutionException("Select a participant in this jam.");
                var volunteers = Find("rr_jamvolunteer", new[] { "rr_contactid" }, "rr_slotid", slotId, "rr_contactid", playerId);
                if (volunteers.Count > 1) throw new InvalidPluginExecutionException("Duplicate role sign-ups require administrator attention.");
                chosen = volunteers.FirstOrDefault();
            }
            var oldStillSelected = false;
            if (oldPlayer != Guid.Empty && oldPlayer != playerId)
                foreach (var other in Find("rr_jamslot", new[] { "rr_selectedvolunteerid" }, "rr_suggestionid", suggestionId).Where(item => item.Id != slotId))
                {
                    var reference = other.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
                    if (reference != null && Related(Get("rr_jamvolunteer", reference.Id, "rr_contactid"), "rr_contactid") == oldPlayer) { oldStillSelected = true; break; }
                }
            if (playerId != Guid.Empty && chosen == null)
            {
                var name = PlayerName(playerId);
                var id = service.Create(new Entity("rr_jamvolunteer") {
                    ["rr_name"] = name, ["rr_playername"] = name, ["rr_contactid"] = Ref("contact", playerId), ["rr_slotid"] = Ref("rr_jamslot", slotId)
                });
                chosen = new Entity("rr_jamvolunteer", id);
            }
            service.Update(new Entity("rr_jamslot", slotId) { ["rr_selectedvolunteerid"] = chosen == null ? null : Ref("rr_jamvolunteer", chosen.Id) });
            if (oldPlayer != Guid.Empty && oldPlayer != playerId && !oldStillSelected)
                foreach (var record in records.Where(item => Related(item, "rr_contactid") == oldPlayer)) service.Delete("rr_jamplayplayer", record.Id);
            if (playerId != Guid.Empty && !recorded.Contains(playerId))
            {
                var name = PlayerName(playerId);
                service.Create(new Entity("rr_jamplayplayer") { ["rr_name"] = name, ["rr_playername"] = name,
                    ["rr_playid"] = Ref("rr_jamplay", playId), ["rr_contactid"] = Ref("contact", playerId) });
            }
            return new { assigned = chosen != null };
        }
        private object Reorder()
        {
            var suggestionId = Id("suggestionId");
            var suggestion = Get("rr_jamsuggestion", suggestionId, "rr_jamid");
            var jam = Related(suggestion, "rr_jamid");
            LockJam(jam);
            var admin = Participant(jam);
            if (admin == null || !admin.GetAttributeValue<bool>("rr_isjamadmin") || !ConfirmedAttendance(admin, jam))
                throw new InvalidPluginExecutionException("Only a jam administrator may reorder songs.");
            var songs = Find("rr_jamsuggestion", new[] { "rr_playorder", "rr_isremoved" }, "rr_jamid", jam)
                .Where(x => !x.GetAttributeValue<bool>("rr_isremoved"))
                .OrderBy(x => x.GetAttributeValue<int>("rr_playorder")).ThenBy(x => x.Id).ToList();
            var index = songs.FindIndex(x => x.Id == suggestionId);
            if (input.ContainsKey("targetSuggestionId"))
            {
                var targetId = Id("targetSuggestionId");
                var position = Text("position", 6);
                if (position != "before" && position != "after") throw new InvalidPluginExecutionException("Invalid position.");
                object raw;
                var expected = input.TryGetValue("expectedOrder", out raw) && !(raw is string) ? raw as IEnumerable : null;
                var ids = new List<Guid>();
                if (expected == null) throw new InvalidPluginExecutionException("Refresh the set list before reordering.");
                foreach (var value in expected)
                {
                    Guid id;
                    if (!(value is string) || !Guid.TryParse((string)value, out id) || id == Guid.Empty)
                        throw new InvalidPluginExecutionException("Refresh the set list before reordering.");
                    ids.Add(id);
                }
                if (!ids.SequenceEqual(songs.Select(x => x.Id))) throw new InvalidPluginExecutionException("Set list changed. Refresh and try again.");
                if (index < 0 || !songs.Any(x => x.Id == targetId)) throw new InvalidPluginExecutionException("The song is not in this set list.");
                if (suggestionId == targetId) return new { moved = false };
                var item = songs[index]; songs.RemoveAt(index);
                var targetIndex = songs.FindIndex(x => x.Id == targetId);
                songs.Insert(targetIndex + (position == "after" ? 1 : 0), item);
            }
            else
            {
                var direction = Text("direction", 4);
                if (direction != "up" && direction != "down") throw new InvalidPluginExecutionException("Invalid direction.");
                var other = index + (direction == "up" ? -1 : 1);
                if (index < 0 || other < 0 || other >= songs.Count) return new { moved = false };
                var item = songs[index]; songs[index] = songs[other]; songs[other] = item;
            }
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
            if (isAdmin && !ConfirmedAttendance(participant, jam))
                throw new InvalidPluginExecutionException("Jam administrators must be Going.");
            if (!isAdmin && participant.GetAttributeValue<bool>("rr_isjamadmin") &&
                !Find("rr_jamparticipant", new[] { "rr_isjamadmin", "rr_participationstatus" }, "rr_jamid", jam)
                    .Any(item => item.Id != participantId && item.GetAttributeValue<bool>("rr_isjamadmin") && ConfirmedAttendance(item, jam)))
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
            var rename = input.ContainsKey("name");
            var name = rename ? Text("name", 200) : null;
            if (rename && !input.ContainsKey("expectedName")) throw new InvalidPluginExecutionException("expectedName is required.");
            var planned = Timestamp("plannedStart");
            var expectedText = Text("expectedPlannedStart", 60, false);
            DateTime? expected = string.IsNullOrEmpty(expectedText) ? (DateTime?)null : Timestamp("expectedPlannedStart");
            var existing = jam.GetAttributeValue<DateTime?>("rr_plannedstart");
            if ((existing.HasValue ? Utc(existing.Value) : (DateTime?)null) != expected ||
                (jam.GetAttributeValue<string>("rr_description") ?? "") != RawText("expectedDescription", 4000) ||
                (rename && (jam.GetAttributeValue<string>("rr_name") ?? "") != RawText("expectedName", 200)))
                throw new InvalidPluginExecutionException("Jam details changed. Refresh the page before saving.");
            var update = new Entity("rr_jam", id) {
                ["rr_plannedstart"] = planned, ["rr_description"] = RawText("description", 4000)
            };
            if (rename) update["rr_name"] = name;
            service.Update(update);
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
        private object DeleteJam()
        {
            if (!GlobalAdmin()) throw new InvalidPluginExecutionException("Only a Random Rockers administrator can delete a jam.");
            var jamId = Id("jamId");
            LockJam(jamId);
            var plays = Find("rr_jamplay", new[] { "rr_endedat" }, "rr_jamid", jamId);
            if (plays.Any(play => play.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("Stop the current song before deleting the jam.");
            foreach (var message in Find("rr_jammessage", new[] { "rr_name" }, "rr_jamid", jamId))
                service.Delete(message.LogicalName, message.Id);
            foreach (var link in Find("rr_jamlink", new[] { "rr_name" }, "rr_jamid", jamId))
                service.Delete(link.LogicalName, link.Id);
            foreach (var play in plays)
            {
                foreach (var player in Find("rr_jamplayplayer", new[] { "rr_name" }, "rr_playid", play.Id))
                    service.Delete(player.LogicalName, player.Id);
                service.Delete(play.LogicalName, play.Id);
            }
            foreach (var suggestion in Find("rr_jamsuggestion", new[] { "rr_name" }, "rr_jamid", jamId))
            {
                foreach (var slot in Find("rr_jamslot", new[] { "rr_selectedvolunteerid" }, "rr_suggestionid", suggestion.Id))
                {
                    if (slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid") != null)
                        service.Update(new Entity("rr_jamslot", slot.Id) { ["rr_selectedvolunteerid"] = null });
                    foreach (var volunteer in Find("rr_jamvolunteer", new[] { "rr_name" }, "rr_slotid", slot.Id))
                        service.Delete(volunteer.LogicalName, volunteer.Id);
                    service.Delete(slot.LogicalName, slot.Id);
                }
                service.Delete(suggestion.LogicalName, suggestion.Id);
            }
            foreach (var participant in Find("rr_jamparticipant", new[] { "rr_name" }, "rr_jamid", jamId))
                service.Delete(participant.LogicalName, participant.Id);
            service.Delete("rr_jam", jamId);
            return new { deleted = true };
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
            if (status == "Ended") { MarkParticipantsWent(jamId); return new { ended = true }; }
            if (status == "Cancelled") throw new InvalidPluginExecutionException("A cancelled jam cannot be ended.");
            if (jam.GetAttributeValue<DateTime?>("rr_startedat") == null)
                throw new InvalidPluginExecutionException("Start the jam first.");
            if (Find("rr_jamplay", new[] { "rr_endedat" }, "rr_jamid", jamId)
                .Any(play => play.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("Stop the current song before ending the jam.");
            service.Update(new Entity("rr_jam", jamId) { ["rr_jamstatus"] = "Ended" });
            MarkParticipantsWent(jamId);
            return new { ended = true };
        }
        private void MarkParticipantsWent(Guid jam)
        {
            foreach (var participant in Find("rr_jamparticipant", new[] { "rr_participationstatus" }, "rr_jamid", jam)
                .Where(item => ParticipationStatus(item) == "Going"))
                service.Update(new Entity("rr_jamparticipant", participant.Id) { ["rr_participationstatus"] = "Went" });
        }
        private object CloneSong()
        {
            var suggestionId = Id("suggestionId");
            var suggestion = Get("rr_jamsuggestion", suggestionId, "rr_jamid");
            var jamId = Related(suggestion, "rr_jamid"); var jam = LockJam(jamId); RequireAdmin(jamId);
            if (jam.GetAttributeValue<DateTime?>("rr_startedat") == null ||
                new[] { "Cancelled", "Ended" }.Contains(jam.GetAttributeValue<string>("rr_jamstatus")))
                throw new InvalidPluginExecutionException("The jam must be running to clone a song.");
            suggestion = Get("rr_jamsuggestion", suggestionId, "rr_name", "rr_songid", "rr_notes", "rr_isremoved");
            if (suggestion.GetAttributeValue<bool>("rr_isremoved"))
                throw new InvalidPluginExecutionException("Restore the song before cloning it.");
            var plays = Find("rr_jamplay", new[] { "rr_endedat" }, "rr_suggestionid", suggestionId);
            if (plays.Any(play => play.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("Stop the song before cloning it.");
            if (!plays.Any()) throw new InvalidPluginExecutionException("This song has not been played.");
            var slots = Find("rr_jamslot", new[] { "rr_name", "rr_role", "rr_selectedvolunteerid" }, "rr_suggestionid", suggestionId);
            var volunteersBySlot = slots.ToDictionary(slot => slot.Id, slot =>
                Find("rr_jamvolunteer", new[] { "rr_name", "rr_playername", "rr_contactid" }, "rr_slotid", slot.Id));
            foreach (var slot in slots)
            {
                var selected = slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
                if (selected != null && !volunteersBySlot[slot.Id].Any(volunteer => volunteer.Id == selected.Id))
                    throw new InvalidPluginExecutionException("A selected volunteer is missing from this role.");
                foreach (var volunteer in volunteersBySlot[slot.Id]) Related(volunteer, "rr_contactid");
            }
            var songs = Find("rr_jamsuggestion", new[] { "rr_playorder" }, "rr_jamid", jamId);
            var cloneId = service.Create(new Entity("rr_jamsuggestion") {
                ["rr_name"] = suggestion.GetAttributeValue<string>("rr_name"), ["rr_jamid"] = Ref("rr_jam", jamId),
                ["rr_songid"] = Ref("rr_jamsong", Related(suggestion, "rr_songid")), ["rr_proposedbyid"] = Ref("contact", contact),
                ["rr_playorder"] = songs.Max(song => song.GetAttributeValue<int>("rr_playorder")) + 1,
                ["rr_notes"] = suggestion.GetAttributeValue<string>("rr_notes")
            });
            foreach (var slot in slots)
            {
                var cloneSlot = service.Create(new Entity("rr_jamslot") {
                    ["rr_name"] = slot.GetAttributeValue<string>("rr_name"), ["rr_role"] = slot.GetAttributeValue<string>("rr_role"),
                    ["rr_suggestionid"] = Ref("rr_jamsuggestion", cloneId)
                });
                var selected = slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
                Guid? cloneSelected = null;
                foreach (var volunteer in volunteersBySlot[slot.Id])
                {
                    var cloneVolunteer = service.Create(new Entity("rr_jamvolunteer") {
                        ["rr_name"] = volunteer.GetAttributeValue<string>("rr_name"), ["rr_playername"] = volunteer.GetAttributeValue<string>("rr_playername"),
                        ["rr_contactid"] = Ref("contact", Related(volunteer, "rr_contactid")), ["rr_slotid"] = Ref("rr_jamslot", cloneSlot)
                    });
                    if (selected != null && selected.Id == volunteer.Id) cloneSelected = cloneVolunteer;
                }
                if (selected != null && cloneSelected == null) throw new InvalidPluginExecutionException("A selected volunteer is missing from this role.");
                if (cloneSelected != null)
                    service.Update(new Entity("rr_jamslot", cloneSlot) { ["rr_selectedvolunteerid"] = Ref("rr_jamvolunteer", cloneSelected.Value) });
            }
            return new { id = cloneId };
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
            var plays = Find("rr_jamplay", new[] { "rr_startedat", "rr_endedat", "rr_suggestionid" }, "rr_jamid", jamId);
            if (plays.Any(x => x.GetAttributeValue<DateTime?>("rr_endedat") == null))
                throw new InvalidPluginExecutionException("End the current song first.");
            if (plays.Any(play => play.GetAttributeValue<EntityReference>("rr_suggestionid")?.Id == suggestionId))
                throw new InvalidPluginExecutionException("Use Replay song before playing this song again.");
            var now = DateTime.UtcNow;
            var players = new HashSet<Guid>();
            foreach (var slot in Find("rr_jamslot", new[] { "rr_selectedvolunteerid" }, "rr_suggestionid", suggestionId))
            {
                var selected = slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
                if (selected == null) continue;
                var volunteer = Get("rr_jamvolunteer", selected.Id, "rr_contactid");
                var player = Related(volunteer, "rr_contactid");
                if (!IsConfirmedParticipant(jamId, player))
                    throw new InvalidPluginExecutionException("Only players marked Going can perform a song.");
                players.Add(player);
            }
            var previous = plays.Where(item => item.GetAttributeValue<DateTime?>("rr_startedat") != null &&
                    Utc(item.GetAttributeValue<DateTime>("rr_startedat")) <= now)
                .OrderByDescending(item => Utc(item.GetAttributeValue<DateTime>("rr_startedat")))
                .ThenBy(item => item.Id).FirstOrDefault();
            if (previous != null && Utc(previous.GetAttributeValue<DateTime>("rr_endedat")) > now)
            {
                var minutes = Math.Round((decimal)(now - Utc(previous.GetAttributeValue<DateTime>("rr_startedat"))).TotalMinutes, 2, MidpointRounding.AwayFromZero);
                if (minutes > 1440) throw new InvalidPluginExecutionException("Invalid previous song duration; ask an administrator to correct the timestamps.");
                service.Update(new Entity("rr_jamplay", previous.Id) {
                    ["rr_endedat"] = now, ["rr_durationmins"] = minutes, ["rr_durationadjusted"] = true
                });
            }
            var songs = Find("rr_jamsuggestion", new[] { "rr_playorder", "rr_isremoved" }, "rr_jamid", jamId)
                .Where(item => !item.GetAttributeValue<bool>("rr_isremoved"))
                .OrderBy(item => item.GetAttributeValue<int>("rr_playorder")).ThenBy(item => item.Id).ToList();
            var played = new HashSet<Guid>(plays.Select(item => item.GetAttributeValue<EntityReference>("rr_suggestionid"))
                .Where(reference => reference != null).Select(reference => reference.Id));
            var firstUnplayed = songs.FindIndex(item => !played.Contains(item.Id));
            var songIndex = songs.FindIndex(item => item.Id == suggestionId);
            if (firstUnplayed >= 0 && songIndex > firstUnplayed)
            {
                var moved = songs[songIndex]; songs.RemoveAt(songIndex); songs.Insert(firstUnplayed, moved);
                for (var i = 0; i < songs.Count; i++)
                    service.Update(new Entity("rr_jamsuggestion", songs[i].Id) { ["rr_playorder"] = i + 1 });
            }
            var play = service.Create(new Entity("rr_jamplay") {
                ["rr_name"] = suggestion.GetAttributeValue<string>("rr_name"), ["rr_jamid"] = Ref("rr_jam", jamId),
                ["rr_suggestionid"] = Ref("rr_jamsuggestion", suggestionId), ["rr_startedat"] = now
            });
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
            LockSong(song);
            var songRoles = Find("rr_jamsongrole", new[] { "rr_name", "rr_role" }, "rr_songid", song);
            foreach (var slot in Find("rr_jamslot", new[] { "rr_role", "rr_selectedvolunteerid" }, "rr_suggestionid", Related(play, "rr_suggestionid")))
            {
                var volunteerRef = slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
                if (volunteerRef == null) continue;
                var volunteer = Get("rr_jamvolunteer", volunteerRef.Id, "rr_contactid");
                var player = Related(volunteer, "rr_contactid");
                var role = slot.GetAttributeValue<string>("rr_role");
                if (string.IsNullOrWhiteSpace(role)) continue;
                var matching = songRoles.Where(item => string.Equals(item.GetAttributeValue<string>("rr_role") ?? item.GetAttributeValue<string>("rr_name"), role, StringComparison.OrdinalIgnoreCase)).ToList();
                if (matching.Count > 1) throw new InvalidPluginExecutionException("Duplicate song roles require administrator attention.");
                if (matching.Count == 0) continue;
                var songRole = matching[0].Id;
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
