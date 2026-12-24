using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.Remoting.Messaging;
using System.Runtime.Remoting.Proxies;
using JamOrganizer.Plugins;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

internal sealed class ContextProxy : RealProxy
{
    private readonly Entity target;
    private readonly bool portal;
    private readonly Guid contact;

    internal ContextProxy(Entity target, bool portal, Guid contact) : base(typeof(IPluginExecutionContext2))
    {
        this.target = target;
        this.portal = portal;
        this.contact = contact;
    }

    public override IMessage Invoke(IMessage message)
    {
        var call = (IMethodCallMessage)message;
        object result;
        switch (call.MethodName)
        {
            case "get_PrimaryEntityName": result = "rr_jamcommand"; break;
            case "get_MessageName": result = "Create"; break;
            case "get_Stage": result = 20; break;
            case "get_IsPortalsClientCall": result = portal; break;
            case "get_PortalsContactId": result = contact; break;
            case "get_InputParameters": result = new ParameterCollection { ["Target"] = target }; break;
            default: throw new InvalidOperationException("Unexpected context call: " + call.MethodName);
        }
        return new ReturnMessage(result, null, 0, call.LogicalCallContext, call);
    }
}

internal sealed class Services : IServiceProvider, IOrganizationServiceFactory
{
    private readonly IPluginExecutionContext2 context;
    private readonly IOrganizationService service;
    internal Services(IPluginExecutionContext2 context, IOrganizationService service = null)
    {
        this.context = context;
        this.service = service;
    }
    public object GetService(Type type)
    {
        if (type == typeof(IPluginExecutionContext) || type == typeof(IPluginExecutionContext2)) return context;
        if (type == typeof(IOrganizationServiceFactory)) return this;
        return null;
    }
    public IOrganizationService CreateOrganizationService(Guid? userId) { return service; }
}

internal sealed class RoleService : IOrganizationService
{
    private readonly Guid role;
    private readonly Guid member;
    internal int RoleQueries;
    internal int JamsCreated;
    internal Guid CreatedJam;
    internal Entity CreatedParticipant;

    internal RoleService(Guid role, Guid member) { this.role = role; this.member = member; }
    public EntityCollection RetrieveMultiple(QueryBase queryBase)
    {
        var query = (QueryExpression)queryBase;
        if (query.EntityName != "powerpagecomponent_mspp_webrole_contact")
            throw new Exception("Unexpected query.");
        RoleQueries++;
        var conditions = query.Criteria.Conditions;
        var requestedRole = (Guid)conditions.Single(c => c.AttributeName == "powerpagecomponentid").Values[0];
        var requestedMember = (Guid)conditions.Single(c => c.AttributeName == "contactid").Values[0];
        var result = new EntityCollection();
        if (requestedRole == role && requestedMember == member) result.Entities.Add(new Entity(query.EntityName));
        return result;
    }
    public Guid Create(Entity entity)
    {
        if (entity.LogicalName == "rr_jam") { JamsCreated++; CreatedJam = Guid.NewGuid(); return CreatedJam; }
        if (entity.LogicalName == "rr_jamparticipant") { CreatedParticipant = entity; return Guid.NewGuid(); }
        throw new Exception("Unexpected creation.");
    }
    public Entity Retrieve(string entityName, Guid id, ColumnSet columnSet)
    {
        if (entityName != "contact") throw new Exception("Unexpected retrieval.");
        return new Entity("contact", id) { ["fullname"] = "Jam Creator" };
    }
    public void Update(Entity entity) { throw new NotImplementedException(); }
    public void Delete(string entityName, Guid id) { throw new NotImplementedException(); }
    public OrganizationResponse Execute(OrganizationRequest request) { throw new NotImplementedException(); }
    public void Associate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection relatedEntities) { throw new NotImplementedException(); }
    public void Disassociate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection relatedEntities) { throw new NotImplementedException(); }
}

internal sealed class SongService : IOrganizationService
{
    internal static readonly Guid TestParticipantRole = Guid.NewGuid();
    private readonly Guid adminRole;
    private readonly Guid admin;
    private readonly List<Entity> rows = new List<Entity>();
    private readonly HashSet<Guid> participantMembers = new HashSet<Guid>();
    internal bool AllowAllTestRole = true;
    internal QueryExpression LastContactQuery;

    internal SongService(Guid adminRole, Guid admin, Guid jam)
    {
        this.adminRole = adminRole;
        this.admin = admin;
        rows.Add(new Entity("rr_jam", jam) { ["rr_name"] = "Test jam" });
    }

    internal int Count(string table) { return rows.Count(row => row.LogicalName == table); }
    internal void Seed(Entity entity) { rows.Add(entity); }
    internal void GrantParticipant(Guid member) { participantMembers.Add(member); }
    public EntityCollection RetrieveMultiple(QueryBase queryBase)
    {
        var query = (QueryExpression)queryBase;
        var result = new EntityCollection();
        if (query.EntityName == "powerpagecomponent_mspp_webrole_contact")
        {
            var role = (Guid)query.Criteria.Conditions.Single(c => c.AttributeName == "powerpagecomponentid").Values[0];
            var member = (Guid)query.Criteria.Conditions.Single(c => c.AttributeName == "contactid").Values[0];
            if ((role == adminRole && member == admin) || (role == TestParticipantRole && (AllowAllTestRole || participantMembers.Contains(member))))
                result.Entities.Add(new Entity(query.EntityName));
            return result;
        }
        if (query.EntityName == "contact")
        {
            LastContactQuery = query;
            if (query.LinkEntities.Count != 1 || query.LinkEntities[0].LinkToEntityName != "powerpagecomponent_mspp_webrole_contact" ||
                query.LinkEntities[0].LinkFromAttributeName != "contactid" || query.LinkEntities[0].LinkToAttributeName != "contactid" ||
                !query.LinkEntities[0].LinkCriteria.Conditions.Any(c => c.AttributeName == "powerpagecomponentid" && Equals(c.Values[0], TestParticipantRole)) ||
                !query.Criteria.Conditions.Any(c => c.AttributeName == "statecode" && Equals(c.Values[0], 0)) ||
                !query.Criteria.Conditions.Any(c => c.AttributeName == "fullname" && c.Operator == ConditionOperator.NotNull))
                throw new Exception("Participant directory query did not restrict the role and active named contacts.");
            foreach (var row in rows.Where(row => row.LogicalName == "contact" && participantMembers.Contains(row.Id) &&
                row.GetAttributeValue<OptionSetValue>("statecode")?.Value == 0 && row.GetAttributeValue<string>("fullname") != null)
                .OrderBy(row => row.GetAttributeValue<string>("fullname")).Take(query.TopCount ?? int.MaxValue))
                result.Entities.Add(row);
            return result;
        }
        foreach (var row in rows.Where(row => row.LogicalName == query.EntityName))
        {
            if (query.Criteria.Conditions.All(condition => {
                if (!row.Contains(condition.AttributeName)) return false;
                var actual = row[condition.AttributeName];
                var reference = actual as EntityReference;
                return Equals(reference == null ? actual : (object)reference.Id, condition.Values[0]);
            })) result.Entities.Add(row);
        }
        return result;
    }
    public Guid Create(Entity entity)
    {
        entity.Id = Guid.NewGuid();
        rows.Add(entity);
        return entity.Id;
    }
    public Entity Retrieve(string entityName, Guid id, ColumnSet columnSet)
    {
        return rows.Single(row => row.LogicalName == entityName && row.Id == id);
    }
    public void Update(Entity entity)
    {
        var row = Retrieve(entity.LogicalName, entity.Id, null);
        foreach (var attribute in entity.Attributes) row[attribute.Key] = attribute.Value;
    }
    public void Delete(string entityName, Guid id) { rows.Remove(Retrieve(entityName, id, null)); }
    public OrganizationResponse Execute(OrganizationRequest request) { throw new NotImplementedException(); }
    public void Associate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection relatedEntities) { throw new NotImplementedException(); }
    public void Disassociate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection relatedEntities) { throw new NotImplementedException(); }
}

internal static class Program
{
    private static void Check(bool portal, Guid contact, EntityReference supplied, string expected, bool stamped)
    {
        var target = new Entity("rr_jamcommand") { ["rr_action"] = "not-a-command", ["rr_payload"] = "{}" };
        if (supplied != null) target["rr_contactid"] = supplied;
        var context = (IPluginExecutionContext2)new ContextProxy(target, portal, contact).GetTransparentProxy();
        var role = Guid.NewGuid();
        try { new JamCommands(role.ToString(), null).Execute(new Services(context, new RoleService(role, contact))); throw new Exception("Command unexpectedly succeeded."); }
        catch (InvalidPluginExecutionException e)
        {
            if (e.Message != expected) throw;
        }
        var actor = target.GetAttributeValue<EntityReference>("rr_contactid");
        if (stamped && (actor == null || actor.LogicalName != "contact" || actor.Id != contact))
            throw new Exception("The portal contact was not assigned correctly.");
        if (!stamped && supplied == null && actor != null)
            throw new Exception("An unauthenticated contact was assigned.");
    }

    private static void Main()
    {
        var user = Guid.NewGuid();
        Check(true, user, null, "Unknown jam action.", true);
        Check(true, Guid.Empty, null, "An authenticated portal session is required.", false);
        Check(false, user, null, "An authenticated portal session is required.", false);
        Check(true, user, new EntityReference("contact", Guid.NewGuid()), "The player is determined by the signed-in portal session.", false);
        Check(true, user, new EntityReference("contact", user), "Unknown jam action.", true);
        var role = Guid.NewGuid();
        CheckAdmin(role.ToString(), role, user, user, true, true);
        CheckAdmin(Guid.NewGuid().ToString(), role, user, user, false, true);
        CheckAdmin(role.ToString(), role, user, Guid.NewGuid(), false, true);
        CheckAdmin(null, role, user, user, false, false);
        CheckAdmin("invalid", role, user, user, false, false);
        CheckSuggestNewSong(role, user, true);
        CheckSuggestNewSong(role, user, false);
        CheckEditSong(role, user);
        CheckEditSongNotes(role, user);
        CheckSongLinks(role, user);
        CheckSongRoleRules(role, user);
        CheckDeleteSongRole(role, user);
        CheckEndSongAfterPartRemoval(role, user);
        CheckJamLinks(role, user);
        CheckWentAttendance(role, user);
        CheckDeleteSong(role, user);
        CheckDeleteJam(role, user);
        CheckNotesAndMessages(role, user);
        CheckPlayEditing(role, user);
        CheckPlayedRoleEditing(role, user);
        CheckAdminAttendance(role, user);
        CheckSongRemoval(role, user);
        CheckReorder(role, user);
        CheckJamManagement(role, user);
        CheckSongStartStop(role, user);
        CheckReplaySong(role, user);
        CheckContactAudit(role, user);
        CheckStartSongOrder(role, user);
        CheckOverlappingPlays(role, user);
        CheckParticipantDirectoryAndAccess(role, user);
        CheckSongPlayerManagement(role, user);
        Console.WriteLine("Portal identity, authorization, song, conversation, and play-edit checks passed.");
    }

    private static void CheckSongPlayerManagement(Guid adminRole, Guid admin)
    {
        var service = new SongService(adminRole, admin, Guid.NewGuid()) { AllowAllTestRole = false };
        var member = Guid.NewGuid(); var other = Guid.NewGuid(); var inactive = Guid.NewGuid(); var outsider = Guid.NewGuid();
        service.GrantParticipant(member); service.GrantParticipant(other); service.GrantParticipant(inactive);
        service.Seed(new Entity("contact", member) { ["fullname"] = "Member", ["statecode"] = new OptionSetValue(0) });
        service.Seed(new Entity("contact", other) { ["fullname"] = "Other", ["statecode"] = new OptionSetValue(0) });
        service.Seed(new Entity("contact", inactive) { ["fullname"] = "Inactive", ["statecode"] = new OptionSetValue(1) });
        service.Seed(new Entity("contact", outsider) { ["fullname"] = "Outsider", ["statecode"] = new OptionSetValue(0) });
        var song = new Entity("rr_jamsong", Guid.NewGuid()) { ["rr_name"] = "Song" };
        var part = new Entity("rr_jamsongrole", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id) };
        service.Seed(song); service.Seed(part);
        string Payload(Guid player, bool known) { return "{\"songRoleId\":\"" + part.Id + "\",\"contactId\":\"" + player + "\",\"known\":" + (known ? "true" : "false") + "}"; }
        RunCommand(service, adminRole, other, "searchSongPlayers", "{}", "Only a Random Rockers administrator can manage song players.");
        RunCommand(service, adminRole, admin, "searchSongPlayers", "{}", null);
        RunCommand(service, adminRole, other, "setPlayerKnowledge", Payload(member, true), "Only a Random Rockers administrator can manage song players.");
        RunCommand(service, adminRole, admin, "setPlayerKnowledge", Payload(inactive, true), "Only active Jam participants with a name can be added.");
        RunCommand(service, adminRole, admin, "setPlayerKnowledge", Payload(outsider, true), "Only active Jam participants with a name can be added.");
        RunCommand(service, adminRole, admin, "setPlayerKnowledge", Payload(member, true), null);
        RunCommand(service, adminRole, admin, "setPlayerKnowledge", Payload(member, true), null);
        if (service.Count("rr_jamknowledge") != 1) throw new Exception("Adding a player created duplicate knowledge.");
        RunCommand(service, adminRole, other, "setPlayerKnowledge", Payload(member, false), "Only a Random Rockers administrator can manage song players.");
        if (service.Count("rr_jamknowledge") != 1) throw new Exception("A non-admin removed another player's knowledge.");
        RunCommand(service, adminRole, admin, "setPlayerKnowledge", Payload(member, false), null);
        if (service.Count("rr_jamknowledge") != 0) throw new Exception("Player knowledge was not removed.");
        RunCommand(service, adminRole, other, "knowledge", Payload(member, true), null);
        RunCommand(service, adminRole, admin, "setPlayerKnowledge", Payload(member, false), null);
        if (service.Count("rr_jamknowledge") != 1) throw new Exception("Self-service knowledge accepted a different contact ID.");
        RunCommand(service, adminRole, admin, "setPlayerKnowledge", Payload(other, false), null);
        service.Seed(new Entity("rr_jamknowledge", Guid.NewGuid()) {
            ["rr_contactid"] = new EntityReference("contact", inactive), ["rr_songroleid"] = new EntityReference("rr_jamsongrole", part.Id)
        });
        RunCommand(service, adminRole, admin, "setPlayerKnowledge", Payload(inactive, false), null);
        if (service.Count("rr_jamknowledge") != 0) throw new Exception("Inactive player knowledge could not be removed.");
    }

    private static void CheckParticipantDirectoryAndAccess(Guid adminRole, Guid admin)
    {
        var jam = Guid.NewGuid();
        var service = new SongService(adminRole, admin, jam) { AllowAllTestRole = false };
        var member = Guid.NewGuid(); var inactive = Guid.NewGuid(); var outsider = Guid.NewGuid(); var viewer = Guid.NewGuid();
        service.GrantParticipant(member); service.GrantParticipant(inactive);
        service.Seed(new Entity("contact", member) { ["fullname"] = "Test Member", ["statecode"] = new OptionSetValue(0) });
        service.Seed(new Entity("contact", inactive) { ["fullname"] = "Inactive Member", ["statecode"] = new OptionSetValue(1) });
        service.Seed(new Entity("contact", outsider) { ["fullname"] = "Other Contact", ["statecode"] = new OptionSetValue(0) });
        var own = new Entity("rr_jamparticipant", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_contactid"] = new EntityReference("contact", admin),
            ["rr_isjamadmin"] = true, ["rr_participationstatus"] = "Going"
        };
        service.Seed(own);
        string Search(string term) { return "{\"jamId\":\"" + jam + "\",\"search\":\"" + term + "\"}"; }
        RunCommand(service, adminRole, viewer, "searchParticipants", Search(""), "Only Jam participants or Administrators can edit or search.");
        RunCommand(service, adminRole, viewer, "addSong", "{\"title\":\"Denied\"}", "Only Jam participants or Administrators can edit or search.");
        var target = new Entity("rr_jamcommand") { ["rr_action"] = "searchParticipants", ["rr_payload"] = Search("A%_") };
        var context = (IPluginExecutionContext2)new ContextProxy(target, true, member).GetTransparentProxy();
        new JamCommands(adminRole + ";" + SongService.TestParticipantRole, null).Execute(new Services(context, service));
        var serialized = target.GetAttributeValue<string>("rr_result");
        if (!serialized.Contains(member.ToString()) || serialized.Contains(inactive.ToString()) || serialized.Contains(outsider.ToString()))
            throw new Exception("Participant search exposed an inactive or non-role contact.");
        var like = service.LastContactQuery.Criteria.Conditions.Single(c => c.Operator == ConditionOperator.Like);
        if (!Equals(like.Values[0], "%A[%][_]%"))
            throw new Exception("Participant search did not escape wildcard characters.");
        string Add(Guid id) { return "{\"jamId\":\"" + jam + "\",\"contactIds\":[\"" + id + "\"]}"; }
        RunCommand(service, adminRole, admin, "addParticipants", Add(inactive), "Only active contacts with a name can be added.");
        RunCommand(service, adminRole, admin, "addParticipants", Add(outsider), "Only contacts in the Jam participants role can be added.");
        if (service.Count("rr_jamparticipant") != 1) throw new Exception("An invalid contact was added.");
        RunCommand(service, adminRole, admin, "addParticipants", Add(member), null);
        var added = service.RetrieveMultiple(new QueryExpression("rr_jamparticipant") { ColumnSet = new ColumnSet(true) }).Entities
            .Single(row => row.Id != own.Id);
        if (added.GetAttributeValue<string>("rr_participationstatus") != "Going") throw new Exception("New participant is not Going.");
        added["rr_participationstatus"] = "DroppedOut";
        RunCommand(service, adminRole, admin, "addParticipants", Add(member), "A selected person is already a participant. Refresh and try again.");
        var suggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam) };
        var volunteer = new Entity("rr_jamvolunteer", Guid.NewGuid()) { ["rr_contactid"] = new EntityReference("contact", member) };
        var slot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id),
            ["rr_selectedvolunteerid"] = new EntityReference("rr_jamvolunteer", volunteer.Id) };
        volunteer["rr_slotid"] = new EntityReference("rr_jamslot", slot.Id);
        service.Seed(suggestion); service.Seed(slot); service.Seed(volunteer);
        string Assign(string id) { return "{\"slotId\":\"" + slot.Id + "\",\"volunteerId\":\"" + id + "\"}"; }
        RunCommand(service, adminRole, member, "assign", Assign(volunteer.Id.ToString()), "Only a jam administrator may do that.");
        RunCommand(service, adminRole, admin, "assign", Assign(volunteer.Id.ToString()), "Only a player marked Going can be selected.");
        added["rr_participationstatus"] = "Going";
        RunCommand(service, adminRole, admin, "assign", Assign(volunteer.Id.ToString()), null);
        if (slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid")?.Id != volunteer.Id) throw new Exception("Volunteer was not selected.");
        var newSlot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id) };
        service.Seed(newSlot);
        string AssignParticipant(Guid player) { return "{\"slotId\":\"" + newSlot.Id + "\",\"contactId\":\"" + player + "\"}"; }
        string Attendance(Guid participant, string status) { return "{\"participantId\":\"" + participant + "\",\"status\":\"" + status + "\"}"; }
        RunCommand(service, adminRole, member, "assignParticipant", AssignParticipant(member), "Only a jam administrator may do that.");
        RunCommand(service, adminRole, admin, "assignParticipant", AssignParticipant(outsider), "Only a player marked Going can be selected.");
        RunCommand(service, adminRole, admin, "assignParticipant", AssignParticipant(member), null);
        var selected = newSlot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid");
        if (selected == null || service.Count("rr_jamvolunteer") != 2) throw new Exception("A participant was not added and selected.");
        RunCommand(service, adminRole, admin, "assignParticipant", AssignParticipant(member), null);
        if (service.Count("rr_jamvolunteer") != 2 || newSlot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid").Id != selected.Id)
            throw new Exception("Selecting an existing volunteer created a duplicate.");
        RunCommand(service, adminRole, member, "setParticipantStatus", Attendance(added.Id, "Tentative"), "Only a jam administrator may do that.");
        RunCommand(service, adminRole, admin, "setParticipantStatus", Attendance(own.Id, "Tentative"), "Jam administrators must be Going. Remove your administrator role before changing attendance.");
        RunCommand(service, adminRole, admin, "setParticipantStatus", Attendance(added.Id, "Tentative"), null);
        if (added.GetAttributeValue<string>("rr_participationstatus") != "Tentative" || service.Count("rr_jamvolunteer") != 2 ||
            slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid") != null || newSlot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid") != null)
            throw new Exception("Changing attendance did not clear selected roles while preserving sign-ups.");
        RunCommand(service, adminRole, admin, "assignParticipant", AssignParticipant(member), "Only a player marked Going can be selected.");
        RunCommand(service, adminRole, admin, "setParticipantStatus", Attendance(added.Id, "Going"), null);
        RunCommand(service, adminRole, admin, "assignParticipant", AssignParticipant(member), null);
        service.Seed(new Entity("rr_jamplayplayer", Guid.NewGuid()) { ["rr_contactid"] = new EntityReference("contact", member) });
        service.Seed(new Entity("rr_jammessage", Guid.NewGuid()) { ["rr_contactid"] = new EntityReference("contact", member) });
        var live = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam) }; service.Seed(live);
        live["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id);
        RunCommand(service, adminRole, admin, "assign", Assign(""), "Roles cannot change while this song is in progress.");
        RunCommand(service, adminRole, admin, "assignParticipant", AssignParticipant(member), "Roles cannot change while this song is in progress.");
        RunCommand(service, adminRole, admin, "setParticipantStatus", Attendance(added.Id, "DroppedOut"), "Participation status cannot change while a song is in progress.");
        string Remove(Guid id) { return "{\"participantId\":\"" + id + "\"}"; }
        RunCommand(service, adminRole, admin, "removeParticipant", Remove(added.Id), "Stop the current song before removing participants.");
        live["rr_endedat"] = DateTime.UtcNow;
        RunCommand(service, adminRole, admin, "removeParticipant", Remove(own.Id), "Assign another Going jam administrator before removing this participant.");
        RunCommand(service, adminRole, admin, "removeParticipant", Remove(added.Id), null);
        if (service.Count("rr_jamparticipant") != 1 || service.Count("rr_jamvolunteer") != 0 || slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid") != null ||
            newSlot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid") != null ||
            service.Count("rr_jamplayplayer") != 1 || service.Count("rr_jammessage") != 1)
            throw new Exception("Participant removal failed to clean up sign-ups or preserve history.");
    }

    private static void CheckAdmin(string configuration, Guid role, Guid member, Guid actor, bool allowed, bool queried)
    {
        var target = new Entity("rr_jamcommand") {
            ["rr_action"] = "createJam",
            ["rr_payload"] = "{\"name\":\"Test jam\",\"plannedStart\":\"2026-12-23T12:00:00Z\"}"
        };
        var context = (IPluginExecutionContext2)new ContextProxy(target, true, actor).GetTransparentProxy();
        var service = new RoleService(role, member);
        try
        {
            new JamCommands(configuration, null).Execute(new Services(context, service));
            if (!allowed) throw new Exception("An unauthorized administrator was accepted.");
        }
        catch (InvalidPluginExecutionException e)
        {
            if (allowed || e.Message != "Only Jam participants or Administrators can edit or search.") throw;
        }
        if ((service.JamsCreated == 1) != allowed || (service.RoleQueries > 0) != queried)
            throw new Exception("Administrator role configuration was not enforced.");
        if (allowed && (service.CreatedParticipant == null ||
            service.CreatedParticipant.GetAttributeValue<EntityReference>("rr_jamid").Id != service.CreatedJam ||
            service.CreatedParticipant.GetAttributeValue<EntityReference>("rr_contactid").Id != actor ||
            !service.CreatedParticipant.GetAttributeValue<bool>("rr_isjamadmin") ||
            service.CreatedParticipant.GetAttributeValue<string>("rr_participationstatus") != "Going" ||
            service.CreatedParticipant.GetAttributeValue<string>("rr_playername") != "Jam Creator"))
            throw new Exception("The jam creator was not added as a Going administrator.");
        if (!allowed && service.CreatedParticipant != null) throw new Exception("An unauthorized participant was created.");
    }

    private static void CheckSuggestNewSong(Guid role, Guid user, bool allowed)
    {
        var jam = Guid.NewGuid();
        var target = new Entity("rr_jamcommand") {
            ["rr_action"] = "suggestNewSong",
            ["rr_payload"] = "{\"jamId\":\"" + jam + "\",\"title\":\"Test song\",\"artist\":\"Test artist\",\"durationMinutes\":\"3\",\"roles\":\"Guitar,Vocal\"}"
        };
        var context = (IPluginExecutionContext2)new ContextProxy(target, true, user).GetTransparentProxy();
        var service = new SongService(role, user, jam);
        try
        {
            new JamCommands((allowed ? role : Guid.NewGuid()).ToString() + ";" + SongService.TestParticipantRole, null).Execute(new Services(context, service));
            if (!allowed) throw new Exception("An unauthorized suggestion was accepted.");
        }
        catch (InvalidPluginExecutionException e)
        {
            if (allowed || e.Message != "Set your participation status to Going or Tentative first.") throw;
        }
        if (service.Count("rr_jamsong") != (allowed ? 1 : 0) ||
            service.Count("rr_jamsuggestion") != (allowed ? 1 : 0) ||
            service.Count("rr_jamsongrole") != (allowed ? 2 : 0) ||
            service.Count("rr_jamslot") != (allowed ? 2 : 0))
            throw new Exception("Song suggestion did not enforce authorization or create the expected records.");
    }

    private static void CheckEditSong(Guid role, Guid user)
    {
        var service = new SongService(role, user, Guid.NewGuid());
        var song = new Entity("rr_jamsong") { ["rr_name"] = "Test song", ["rr_link"] = "https://old.example/video", ["rr_durmins"] = 3.5m };
        var songId = service.Create(song);
        RunEdit(service, role, user, songId,
            "\"link\":\"https://new.example/video\",\"durationMinutes\":\"4.25\",\"expectedLink\":\"https://old.example/video\",\"expectedDurationMinutes\":3.5", null);
        if (song.GetAttributeValue<string>("rr_link") != "https://new.example/video" || song.GetAttributeValue<decimal?>("rr_durmins") != 4.25m)
            throw new Exception("Song details were not saved.");

        RunEdit(service, role, user, songId,
            "\"link\":\"javascript:bad\",\"durationMinutes\":\"4\",\"expectedLink\":\"https://new.example/video\",\"expectedDurationMinutes\":4.25",
            "Enter a valid HTTP or HTTPS link.");
        RunEdit(service, role, user, songId,
            "\"link\":\"\",\"durationMinutes\":\"1441\",\"expectedLink\":\"https://new.example/video\",\"expectedDurationMinutes\":4.25",
            "Duration must be between 0 and 1440 minutes.");
        RunEdit(service, role, user, songId,
            "\"link\":\"\",\"durationMinutes\":\"\",\"expectedLink\":\"https://old.example/video\",\"expectedDurationMinutes\":3.5",
            "Song details changed. Refresh and try again.");
        RunEdit(service, role, user, songId, "\"link\":\"\",\"durationMinutes\":\"\"", "Song link and its previous value are required.");
        if (song.GetAttributeValue<string>("rr_link") != "https://new.example/video" || song.GetAttributeValue<decimal?>("rr_durmins") != 4.25m)
            throw new Exception("A rejected edit changed song details.");

        RunEdit(service, role, user, songId,
            "\"link\":\"\",\"durationMinutes\":\"\",\"expectedLink\":\"https://new.example/video\",\"expectedDurationMinutes\":4.25", null);
        if (song.GetAttributeValue<string>("rr_link") != null || song.GetAttributeValue<decimal?>("rr_durmins") != null)
            throw new Exception("Song details were not cleared.");
        song["rr_link"] = "https://legacy.example";
        RunEdit(service, role, user, songId, "\"durationMinutes\":\"2\",\"expectedDurationMinutes\":\"\"", null);
        if (song.GetAttributeValue<string>("rr_link") != "https://legacy.example" || song.GetAttributeValue<decimal?>("rr_durmins") != 2m)
            throw new Exception("Duration-only editing changed the legacy link.");
    }

    private static void CheckEditSongNotes(Guid role, Guid user)
    {
        var jam = Guid.NewGuid(); var service = new SongService(role, user, jam);
        var song = new Entity("rr_jamsong", Guid.NewGuid()) { ["rr_durmins"] = 3m };
        var suggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
            ["rr_songid"] = new EntityReference("rr_jamsong", song.Id), ["rr_notes"] = "Original" };
        var participant = new Entity("rr_jamparticipant", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
            ["rr_contactid"] = new EntityReference("contact", user), ["rr_participationstatus"] = "Going" };
        service.Seed(song); service.Seed(suggestion); service.Seed(participant);
        string Payload(Guid suggestionId, string expectedNote, string expectedDuration) =>
            "{\"songId\":\"" + song.Id + "\",\"durationMinutes\":\"5\",\"expectedDurationMinutes\":" + expectedDuration +
            ",\"jamId\":\"" + jam + "\",\"suggestionId\":\"" + suggestionId + "\",\"note\":\"Updated\",\"expectedNote\":\"" + expectedNote + "\"}";
        participant["rr_participationstatus"] = "Tentative";
        RunCommand(service, role, user, "editSong", Payload(suggestion.Id, "Original", "3"), "Only Going participants can edit notes.");
        participant["rr_participationstatus"] = "Going";
        RunCommand(service, role, user, "editSong", Payload(suggestion.Id, "Stale", "3"), "Notes changed. Close and reopen them before saving.");
        RunCommand(service, role, user, "editSong", Payload(suggestion.Id, "Original", "2"), "Song details changed. Refresh and try again.");
        var other = new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
            ["rr_songid"] = new EntityReference("rr_jamsong", Guid.NewGuid()), ["rr_notes"] = "Original" }; service.Seed(other);
        RunCommand(service, role, user, "editSong", Payload(other.Id, "Original", "3"), "The song is not in this jam.");
        if (song.GetAttributeValue<decimal>("rr_durmins") != 3m || suggestion.GetAttributeValue<string>("rr_notes") != "Original")
            throw new Exception("A rejected details edit changed notes or duration.");
        RunCommand(service, role, user, "editSong", Payload(suggestion.Id, "Original", "3"), null);
        if (song.GetAttributeValue<decimal>("rr_durmins") != 5m || suggestion.GetAttributeValue<string>("rr_notes") != "Updated")
            throw new Exception("Details and notes were not saved together.");
    }

    private static void CheckSongRoleRules(Guid role, Guid user)
    {
        var service = new SongService(role, user, Guid.NewGuid()) { AllowAllTestRole = false };
        var song = new Entity("rr_jamsong", Guid.NewGuid()) { ["rr_name"] = "Song" };
        service.Seed(song);
        foreach (var name in new[] { "Guitar", "Bass", "Keys" })
            service.Seed(new Entity("rr_jamsongrole", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id), ["rr_role"] = name });
        string Quote(string text) { return "\"" + text.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""; }
        string Payload(string rules, string expected) { return "{\"songId\":\"" + song.Id + "\",\"rules\":" + Quote(rules) + ",\"expectedRules\":" + Quote(expected) + "}"; }
        var valid = "[{\"a\":\"Guitar\",\"b\":\"Bass\",\"mode\":\"allow\"}]";
        RunCommand(service, role, Guid.NewGuid(), "setSongRoleRules", Payload(valid, ""), "Only Jam participants or Administrators can edit or search.");
        RunCommand(service, role, user, "setSongRoleRules", Payload("not json", ""), "Invalid role rules.");
        RunCommand(service, role, user, "setSongRoleRules", Payload("[{\"a\":\"Guitar\",\"b\":\"Drums\",\"mode\":\"allow\"}]", ""), "Invalid role rules.");
        RunCommand(service, role, user, "setSongRoleRules", Payload("[{\"a\":\"Guitar\",\"b\":\"Bass\",\"mode\":\"allow\"},{\"a\":\"bass\",\"b\":\"guitar\",\"mode\":\"deny\"}]", ""), "Duplicate role rules.");
        RunCommand(service, role, user, "setSongRoleRules", Payload(valid, ""), null);
        if (song.GetAttributeValue<string>("rr_rolerules") != valid) throw new Exception("Role rules were not saved.");
        RunCommand(service, role, user, "setSongRoleRules", Payload("[]", ""), "Role rules changed. Refresh and try again.");
        RunCommand(service, role, user, "setSongRoleRules", Payload("[]", valid), null);
        if (song.GetAttributeValue<string>("rr_rolerules") != "[]") throw new Exception("Role rules were not reset.");
    }

    private static void CheckDeleteSongRole(Guid role, Guid user)
    {
        var service = new SongService(role, user, Guid.NewGuid());
        var song = new Entity("rr_jamsong", Guid.NewGuid()) { ["rr_name"] = "Song" };
        var otherSong = new Entity("rr_jamsong", Guid.NewGuid()) { ["rr_name"] = "Other" };
        var part = new Entity("rr_jamsongrole", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id), ["rr_role"] = "Guitar" };
        var otherPart = new Entity("rr_jamsongrole", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id), ["rr_role"] = "Bass" };
        var knowledge = new Entity("rr_jamknowledge", Guid.NewGuid()) { ["rr_songroleid"] = new EntityReference("rr_jamsongrole", part.Id) };
        var otherKnowledge = new Entity("rr_jamknowledge", Guid.NewGuid()) { ["rr_songroleid"] = new EntityReference("rr_jamsongrole", otherPart.Id) };
        var slot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_role"] = "Guitar" };
        var volunteer = new Entity("rr_jamvolunteer", Guid.NewGuid()) { ["rr_slotid"] = new EntityReference("rr_jamslot", slot.Id) };
        var play = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_name"] = "Play" };
        foreach (var item in new[] { song, otherSong, part, otherPart, knowledge, otherKnowledge, slot, volunteer, play }) service.Seed(item);
        string Payload(Guid songId, string name) { return "{\"songId\":\"" + songId + "\",\"songRoleId\":\"" + part.Id + "\",\"expectedRole\":\"" + name + "\"}"; }
        var payload = Payload(song.Id, "Guitar");
        RunCommand(service, role, Guid.NewGuid(), "deleteSongRole", payload, "Only a Random Rockers administrator can remove song parts.");
        RunCommand(service, role, user, "deleteSongRole", Payload(otherSong.Id, "Guitar"), "The song part changed. Refresh and try again.");
        RunCommand(service, role, user, "deleteSongRole", Payload(song.Id, "Old"), "The song part changed. Refresh and try again.");
        song["rr_rolerules"] = "invalid";
        RunCommand(service, role, user, "deleteSongRole", payload, "Song part compatibility settings are invalid. Clear them before removing a part.");
        if (service.Count("rr_jamsongrole") != 2 || service.Count("rr_jamknowledge") != 2) throw new Exception("A rejected removal changed song data.");
        song["rr_rolerules"] = "[{\"a\":\"Guitar\",\"b\":\"Bass\",\"mode\":\"allow\"},{\"a\":\"Keys\",\"b\":\"Bass\",\"mode\":\"deny\"}]";
        RunCommand(service, role, user, "deleteSongRole", payload, null);
        if (service.Count("rr_jamsongrole") != 1 || service.Count("rr_jamknowledge") != 1 || service.Count("rr_jamslot") != 1 ||
            service.Count("rr_jamvolunteer") != 1 || service.Count("rr_jamplay") != 1 ||
            song.GetAttributeValue<string>("rr_rolerules") != "[{\"a\":\"Keys\",\"b\":\"Bass\",\"mode\":\"deny\"}]")
            throw new Exception("Part removal did not preserve unrelated records and existing jams.");
        var duplicate = new Entity("rr_jamsongrole", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id), ["rr_role"] = "BASS" };
        service.Seed(duplicate);
        var duplicatePayload = "{\"songId\":\"" + song.Id + "\",\"songRoleId\":\"" + duplicate.Id + "\",\"expectedRole\":\"BASS\"}";
        RunCommand(service, role, user, "deleteSongRole", duplicatePayload, null);
        if (song.GetAttributeValue<string>("rr_rolerules") != "[{\"a\":\"Keys\",\"b\":\"Bass\",\"mode\":\"deny\"}]")
            throw new Exception("Part removal discarded settings for an identically named remaining part.");
    }

    private static void CheckEndSongAfterPartRemoval(Guid role, Guid user)
    {
        var jam = Guid.NewGuid(); var service = new SongService(role, user, jam);
        var song = new Entity("rr_jamsong", Guid.NewGuid()) { ["rr_name"] = "Song" };
        var suggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_songid"] = new EntityReference("rr_jamsong", song.Id), ["rr_jamid"] = new EntityReference("rr_jam", jam)
        };
        var player = new Entity("contact", user) { ["fullname"] = "Player" };
        var knownRole = new Entity("rr_jamsongrole", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id), ["rr_role"] = "Bass" };
        var volunteer = new Entity("rr_jamvolunteer", Guid.NewGuid()) { ["rr_contactid"] = new EntityReference("contact", user) };
        var removedSlot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id),
            ["rr_role"] = "Guitar", ["rr_selectedvolunteerid"] = new EntityReference("rr_jamvolunteer", volunteer.Id) };
        var knownSlot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id),
            ["rr_role"] = "Bass", ["rr_selectedvolunteerid"] = new EntityReference("rr_jamvolunteer", volunteer.Id) };
        var play = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
            ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id), ["rr_startedat"] = DateTime.UtcNow.AddMinutes(-1) };
        foreach (var item in new[] { song, suggestion, player, knownRole, volunteer, removedSlot, knownSlot, play }) service.Seed(item);
        RunCommand(service, role, user, "endSong", "{\"playId\":\"" + play.Id + "\"}", null);
        if (service.Count("rr_jamsongrole") != 1 || service.Count("rr_jamknowledge") != 1 || !play.Contains("rr_endedat"))
            throw new Exception("Ending a play recreated a removed library part or failed to record remaining part knowledge.");
    }

    private static void CheckSongLinks(Guid role, Guid user)
    {
        var service = new SongService(role, user, Guid.NewGuid()) { AllowAllTestRole = false };
        var song = new Entity("rr_jamsong", Guid.NewGuid()) { ["rr_name"] = "Song" };
        service.Seed(song);
        string Add(string text, string url) { return "{\"songId\":\"" + song.Id + "\",\"text\":\"" + text + "\",\"url\":\"" + url + "\"}"; }
        RunCommand(service, role, Guid.NewGuid(), "addSongLink", Add("Video", "https://example.test/one"), "Only Jam participants or Administrators can edit or search.");
        RunCommand(service, role, user, "addSongLink", Add("Unsafe", "javascript:alert(1)"), "Enter a valid HTTP or HTTPS link.");
        RunCommand(service, role, user, "addSongLink", Add("Video", "https://example.test/one"), null);
        RunCommand(service, role, user, "addSongLink", Add("Chords", "https://example.test/two"), null);
        var links = service.RetrieveMultiple(new QueryExpression("rr_jamsonglink")).Entities;
        if (links.Count != 2) throw new Exception("Multiple song links were not created.");
        var link = links.Single(item => item.GetAttributeValue<string>("rr_name") == "Video");
        string Change(string expected) { return "{\"linkId\":\"" + link.Id + "\",\"text\":\"Words\",\"url\":\"https://example.test/new\",\"expectedText\":\"" + expected + "\",\"expectedUrl\":\"https://example.test/one\"}"; }
        RunCommand(service, role, user, "editSongLink", Change("Old"), "Link changed. Refresh and try again.");
        RunCommand(service, role, user, "editSongLink", Change("Video"), null);
        if (link.GetAttributeValue<string>("rr_name") != "Words") throw new Exception("Link edit failed.");
        string Remove(string name) { return "{\"linkId\":\"" + link.Id + "\",\"expectedText\":\"" + name + "\",\"expectedUrl\":\"https://example.test/new\"}"; }
        RunCommand(service, role, user, "deleteSongLink", Remove("Video"), "Link changed. Refresh and try again.");
        RunCommand(service, role, user, "deleteSongLink", Remove("Words"), null);
        if (service.Count("rr_jamsonglink") != 1) throw new Exception("Link removal affected other links.");
    }

    private static void CheckJamLinks(Guid role, Guid user)
    {
        var jamId = Guid.NewGuid(); var service = new SongService(role, Guid.NewGuid(), jamId);
        var jam = service.Retrieve("rr_jam", jamId, null); jam["rr_jamstatus"] = "Ended";
        service.Seed(new Entity("rr_jamparticipant", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jamId), ["rr_contactid"] = new EntityReference("contact", user),
            ["rr_isjamadmin"] = true, ["rr_participationstatus"] = "Went"
        });
        string Add(string url) { return "{\"jamId\":\"" + jamId + "\",\"text\":\"Video\",\"url\":\"" + url + "\"}"; }
        RunCommand(service, role, Guid.NewGuid(), "addJamLink", Add("https://example.test/video"), "Only a jam administrator may do that.");
        RunCommand(service, role, user, "addJamLink", Add("javascript:alert(1)"), "Enter a valid HTTP or HTTPS link.");
        RunCommand(service, role, user, "addJamLink", Add("https://example.test/video"), null);
        RunCommand(service, role, user, "addJamLink", Add("https://example.test/document"), null);
        var link = service.RetrieveMultiple(new QueryExpression("rr_jamlink")).Entities.First();
        if (link.GetAttributeValue<EntityReference>("rr_createdbycontact").Id != user ||
            link.GetAttributeValue<EntityReference>("rr_modifiedbycontact").Id != user)
            throw new Exception("Jam link provenance was not recorded.");
        string Change(Guid parent, string expected) { return "{\"jamId\":\"" + parent + "\",\"linkId\":\"" + link.Id +
            "\",\"expectedText\":\"" + expected + "\",\"expectedUrl\":\"https://example.test/video\",\"text\":\"Recording\",\"url\":\"https://example.test/new\"}"; }
        RunCommand(service, role, Guid.NewGuid(), "editJamLink", Change(jamId, "Video"), "Only a jam administrator may do that.");
        RunCommand(service, role, user, "editJamLink", Change(jamId, "Stale"), "Link changed. Refresh and try again.");
        var otherJam = new Entity("rr_jam", Guid.NewGuid()) { ["rr_name"] = "Other" }; service.Seed(otherJam);
        service.Seed(new Entity("rr_jamparticipant", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", otherJam.Id),
            ["rr_contactid"] = new EntityReference("contact", user), ["rr_isjamadmin"] = true });
        RunCommand(service, role, user, "editJamLink", Change(otherJam.Id, "Video"), "The link is not in this jam.");
        RunCommand(service, role, user, "editJamLink", Change(jamId, "Video"), null);
        if (link.GetAttributeValue<string>("rr_name") != "Recording") throw new Exception("Jam link was not edited.");
        RunCommand(service, role, user, "deleteJamLink", Change(jamId, "Video"), "Link changed. Refresh and try again.");
        var remove = "{\"jamId\":\"" + jamId + "\",\"linkId\":\"" + link.Id + "\",\"expectedText\":\"Recording\",\"expectedUrl\":\"https://example.test/new\"}";
        RunCommand(service, role, Guid.NewGuid(), "deleteJamLink", remove, "Only a jam administrator may do that.");
        RunCommand(service, role, user, "deleteJamLink", remove, null);
        if (service.Count("rr_jamlink") != 1) throw new Exception("Jam link removal affected other links.");
    }

    private static void CheckWentAttendance(Guid role, Guid user)
    {
        var jamId = Guid.NewGuid(); var service = new SongService(role, Guid.NewGuid(), jamId);
        var jam = service.Retrieve("rr_jam", jamId, null); jam["rr_startedat"] = DateTime.UtcNow.AddHours(-1);
        var members = new[] { "Going", "Tentative", "DroppedOut", null }.Select((status, index) => {
            var row = new Entity("rr_jamparticipant", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jamId),
                ["rr_contactid"] = new EntityReference("contact", index == 0 ? user : Guid.NewGuid()), ["rr_isjamadmin"] = index == 0 };
            if (status != null) row["rr_participationstatus"] = status;
            service.Seed(row); return row;
        }).ToArray();
        var other = new Entity("rr_jamparticipant", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", Guid.NewGuid()), ["rr_participationstatus"] = "Going" };
        service.Seed(other);
        var suggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jamId) }; service.Seed(suggestion);
        var volunteer = new Entity("rr_jamvolunteer", Guid.NewGuid()) { ["rr_contactid"] = new EntityReference("contact", user) }; service.Seed(volunteer);
        var slot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id),
            ["rr_selectedvolunteerid"] = new EntityReference("rr_jamvolunteer", volunteer.Id) }; service.Seed(slot);
        var payload = "{\"jamId\":\"" + jamId + "\"}";
        var statusPayload = "{\"jamId\":\"" + jamId + "\",\"status\":\"Went\"}";
        RunCommand(service, role, user, "setParticipationStatus", statusPayload, "Went is only available for ended jams.");
        RunCommand(service, role, user, "endJam", payload, null);
        if (members[0].GetAttributeValue<string>("rr_participationstatus") != "Went" || members[3].GetAttributeValue<string>("rr_participationstatus") != "Went" ||
            members[1].GetAttributeValue<string>("rr_participationstatus") != "Tentative" || members[2].GetAttributeValue<string>("rr_participationstatus") != "DroppedOut" ||
            other.GetAttributeValue<string>("rr_participationstatus") != "Going" || !members[0].GetAttributeValue<bool>("rr_isjamadmin") ||
            slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid").Id != volunteer.Id)
            throw new Exception("Ending the jam did not convert only Going attendance or preserve selections and administrators.");
        RunCommand(service, role, user, "endJam", payload, null);
        RunCommand(service, role, user, "setParticipationStatus", payload.TrimEnd('}') + ",\"status\":\"Going\"}", null);
        if (members[0].GetAttributeValue<string>("rr_participationstatus") != "Went") throw new Exception("Ended jam accepted Going instead of Went.");
        service.Seed(new Entity("contact", user) { ["fullname"] = "Admin" });
        RunCommand(service, role, user, "saveNote", payload.TrimEnd('}') + ",\"suggestionId\":\"" + suggestion.Id + "\",\"note\":\"Notes\",\"expectedNote\":\"\"}", null);
        RunCommand(service, role, user, "postMessage", payload.TrimEnd('}') + ",\"message\":\"Thanks\"}", null);
        var newcomer = Guid.NewGuid(); service.Seed(new Entity("contact", newcomer) { ["fullname"] = "Late attendance correction" });
        RunCommand(service, role, newcomer, "join", payload, null);
        var joined = service.RetrieveMultiple(new QueryExpression("rr_jamparticipant") {
            Criteria = new FilterExpression { Conditions = { new ConditionExpression("rr_contactid", ConditionOperator.Equal, newcomer) } }
        }).Entities.Single();
        if (joined.GetAttributeValue<string>("rr_participationstatus") != "Went") throw new Exception("Joining an ended jam did not record Went.");
    }

    private static void RunEdit(SongService service, Guid role, Guid user, Guid songId, string fields, string expectedError)
    {
        var target = new Entity("rr_jamcommand") {
            ["rr_action"] = "editSong",
            ["rr_payload"] = "{\"songId\":\"" + songId + "\"," + fields + "}"
        };
        var context = (IPluginExecutionContext2)new ContextProxy(target, true, user).GetTransparentProxy();
        try
        {
            new JamCommands(role.ToString() + ";" + SongService.TestParticipantRole, null).Execute(new Services(context, service));
            if (expectedError != null) throw new Exception("Invalid song edit unexpectedly succeeded.");
        }
        catch (InvalidPluginExecutionException e)
        {
            if (e.Message != expectedError) throw;
        }
    }

    private static void CheckNotesAndMessages(Guid role, Guid user)
    {
        var jam = Guid.NewGuid();
        var service = new SongService(role, user, jam);
        service.Seed(new Entity("contact", user) { ["fullname"] = "Test Player" });
        var participant = new Entity("rr_jamparticipant", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam),
            ["rr_contactid"] = new EntityReference("contact", user), ["rr_participationstatus"] = "Going"
        };
        service.Seed(participant);
        var song = new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_notes"] = "original"
        };
        service.Seed(song);
        var other = new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", Guid.NewGuid())
        };
        service.Seed(other);
        string Payload(Guid suggestion, string suffix) {
            return "{\"jamId\":\"" + jam + "\",\"suggestionId\":\"" + suggestion + "\"," + suffix + "}";
        }
        RunCommand(service, role, user, "saveNote", Payload(song.Id, "\"note\":\"new\",\"expectedNote\":\"original\""), null);
        if (song.GetAttributeValue<string>("rr_notes") != "new") throw new Exception("Note was not saved.");
        RunCommand(service, role, user, "saveNote", Payload(song.Id, "\"note\":\"bad\",\"expectedNote\":\"original\""),
            "Notes changed. Close and reopen them before saving.");
        RunCommand(service, role, user, "saveNote", Payload(other.Id, "\"note\":\"bad\",\"expectedNote\":\"\""),
            "The song is not in this jam.");
        participant["rr_participationstatus"] = "Tentative";
        RunCommand(service, role, user, "saveNote", Payload(song.Id, "\"note\":\"bad\",\"expectedNote\":\"new\""),
            "Only Going participants can edit notes.");
        RunCommand(service, role, user, "postMessage", Payload(song.Id, "\"message\":\"hello\""), null);
        RunCommand(service, role, user, "postMessage", Payload(other.Id, "\"message\":\"bad\""), "The song is not in this jam.");
        RunCommand(service, role, user, "postMessage", "{\"jamId\":\"" + jam + "\",\"message\":\"general\"}", null);
        RunCommand(service, role, user, "postMessage", "{\"jamId\":\"" + jam + "\",\"message\":\" \"}", "message is required.");
        participant["rr_participationstatus"] = "DroppedOut";
        RunCommand(service, role, user, "postMessage", Payload(song.Id, "\"message\":\"bad\""),
            "Only Going or Tentative participants can post messages.");
        if (service.Count("rr_jammessage") != 2 || song.GetAttributeValue<string>("rr_notes") != "new")
            throw new Exception("A rejected note or message changed data.");
    }

    private static void RunCommand(SongService service, Guid role, Guid user, string action, string payload, string expectedError)
    {
        var target = new Entity("rr_jamcommand") { ["rr_action"] = action, ["rr_payload"] = payload };
        var context = (IPluginExecutionContext2)new ContextProxy(target, true, user).GetTransparentProxy();
        try
        {
            new JamCommands(role.ToString() + ";" + SongService.TestParticipantRole, null).Execute(new Services(context, service));
            if (expectedError != null) throw new Exception("Invalid command unexpectedly succeeded.");
        }
        catch (InvalidPluginExecutionException e)
        {
            if (e.Message != expectedError) throw;
        }
    }

    private static void CheckPlayedRoleEditing(Guid role, Guid user)
    {
        var jam = Guid.NewGuid(); var second = Guid.NewGuid(); var third = Guid.NewGuid(); var outsider = Guid.NewGuid();
        var service = new SongService(role, user, jam);
        foreach (var id in new[] { user, second, third })
        {
            service.Seed(new Entity("contact", id) { ["fullname"] = "Player " + id });
            service.Seed(new Entity("rr_jamparticipant", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
                ["rr_contactid"] = new EntityReference("contact", id), ["rr_participationstatus"] = id == second ? "DroppedOut" : "Going",
                ["rr_isjamadmin"] = id == user });
        }
        var song = new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam) };
        var slot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = song.ToEntityReference() };
        var otherSlot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = song.ToEntityReference() };
        var firstVolunteer = new Entity("rr_jamvolunteer", Guid.NewGuid()) { ["rr_slotid"] = slot.ToEntityReference(), ["rr_contactid"] = new EntityReference("contact", user) };
        var otherVolunteer = new Entity("rr_jamvolunteer", Guid.NewGuid()) { ["rr_slotid"] = otherSlot.ToEntityReference(), ["rr_contactid"] = new EntityReference("contact", user) };
        slot["rr_selectedvolunteerid"] = firstVolunteer.ToEntityReference(); otherSlot["rr_selectedvolunteerid"] = otherVolunteer.ToEntityReference();
        var play = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
            ["rr_suggestionid"] = song.ToEntityReference(), ["rr_startedat"] = DateTime.UtcNow };
        foreach (var item in new[] { song, slot, otherSlot, firstVolunteer, otherVolunteer, play }) service.Seed(item);
        foreach (var id in new[] { user, third }) service.Seed(new Entity("rr_jamplayplayer", Guid.NewGuid()) {
            ["rr_playid"] = play.ToEntityReference(), ["rr_contactid"] = new EntityReference("contact", id) });
        string Payload(Guid slotId, Guid expected, Guid player, params Guid[] players) {
            return "{\"slotId\":\"" + slotId + "\",\"playId\":\"" + play.Id + "\",\"expectedVolunteerId\":\"" +
                (expected == Guid.Empty ? "" : expected.ToString()) + "\",\"contactId\":\"" + (player == Guid.Empty ? "" : player.ToString()) +
                "\",\"expectedPlayerIds\":[" + string.Join(",", players.Select(id => "\"" + id + "\"")) + "]}";
        }
        Guid[] Players() { return service.RetrieveMultiple(new QueryExpression("rr_jamplayplayer") {
            Criteria = new FilterExpression { Conditions = { new ConditionExpression("rr_playid", ConditionOperator.Equal, play.Id) } }
        }).Entities.Select(item => item.GetAttributeValue<EntityReference>("rr_contactid").Id).ToArray(); }
        RunCommand(service, role, second, "assignPlayedRole", Payload(slot.Id, firstVolunteer.Id, second, user, third), "Only a jam administrator may do that.");
        RunCommand(service, role, user, "assignPlayedRole", Payload(slot.Id, firstVolunteer.Id, outsider, user, third), "Select a participant in this jam.");
        RunCommand(service, role, user, "assignPlayedRole", Payload(slot.Id, Guid.NewGuid(), second, user, third), "The role changed. Refresh and try again.");
        RunCommand(service, role, user, "assignPlayedRole", Payload(slot.Id, firstVolunteer.Id, second, user), "Play statistics changed. Refresh and try again.");
        RunCommand(service, role, user, "assignPlayedRole", Payload(slot.Id, firstVolunteer.Id, second, user, third), null);
        if (!new HashSet<Guid>(Players()).SetEquals(new[] { user, second, third })) throw new Exception("A shared player or an unrelated recorded player was lost.");
        play["rr_endedat"] = DateTime.UtcNow;
        RunCommand(service, role, user, "assignPlayedRole", Payload(otherSlot.Id, otherVolunteer.Id, Guid.Empty, user, second, third), null);
        if (!new HashSet<Guid>(Players()).SetEquals(new[] { second, third }) || otherSlot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid") != null)
            throw new Exception("Clearing the last role did not update recorded players.");
        RunCommand(service, role, user, "assignPlayedRole", Payload(slot.Id, firstVolunteer.Id, user, second, third), "The role changed. Refresh and try again.");
    }

    private static void CheckPlayEditing(Guid role, Guid user)
    {
        var jam = Guid.NewGuid();
        var second = Guid.NewGuid();
        var outsider = Guid.NewGuid();
        var service = new SongService(role, user, jam);
        service.Seed(new Entity("contact", user) { ["fullname"] = "First player" });
        service.Seed(new Entity("contact", second) { ["fullname"] = "Second player" });
        service.Seed(new Entity("rr_jamparticipant", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_contactid"] = new EntityReference("contact", user),
            ["rr_participationstatus"] = "Going", ["rr_isjamadmin"] = true
        });
        service.Seed(new Entity("rr_jamparticipant", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_contactid"] = new EntityReference("contact", second),
            ["rr_participationstatus"] = "DroppedOut"
        });
        var start = new DateTime(2026, 12, 21, 12, 0, 0, DateTimeKind.Utc);
        var play = new Entity("rr_jamplay", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_startedat"] = start,
            ["rr_endedat"] = start.AddMinutes(5), ["rr_durationmins"] = 5m
        };
        service.Seed(play);
        service.Seed(new Entity("rr_jamplayplayer", Guid.NewGuid()) {
            ["rr_playid"] = new EntityReference("rr_jamplay", play.Id), ["rr_contactid"] = new EntityReference("contact", user)
        });
        string Payload(Guid newPlayer, string expectedStart = "2026-12-21T12:00:00.000Z") {
            return "{\"playId\":\"" + play.Id + "\",\"startedAt\":\"2026-12-21T12:10:00.000Z\"," +
                "\"expectedStartedAt\":\"" + expectedStart + "\",\"expectedEndedAt\":\"2026-12-21T12:05:00.000Z\"," +
                "\"durationMinutes\":\"3.5\",\"expectedDurationMinutes\":5,\"playerIds\":[\"" + newPlayer +
                "\"],\"expectedPlayerIds\":[\"" + user + "\"]}";
        }

        RunCommand(service, role, user, "editPlay", Payload(outsider), "Players must belong to this jam.");
        RunCommand(service, role, user, "editPlay", Payload(second, "2026-12-21T11:00:00.000Z"),
            "Play statistics changed. Refresh the page before saving.");
        RunCommand(service, Guid.NewGuid(), outsider, "editPlay", Payload(second), "Only a jam administrator may do that.");
        RunCommand(service, role, user, "editPlay", Payload(second), null);
        if (play.GetAttributeValue<DateTime>("rr_startedat") != start.AddMinutes(10) ||
            play.GetAttributeValue<DateTime>("rr_endedat") != start.AddMinutes(13.5) ||
            play.GetAttributeValue<decimal>("rr_durationmins") != 3.5m || service.Count("rr_jamplayplayer") != 1)
            throw new Exception("Play statistics were not saved or the end time was not recalculated.");
        var players = service.RetrieveMultiple(new QueryExpression("rr_jamplayplayer") {
            Criteria = new FilterExpression { Conditions = { new ConditionExpression("rr_playid", ConditionOperator.Equal, play.Id) } }
        });
        if (players.Entities.Single().GetAttributeValue<EntityReference>("rr_contactid").Id != second)
            throw new Exception("The corrected players were not saved.");
        RunCommand(service, role, user, "editPlay", Payload(second), "Play statistics changed. Refresh the page before saving.");
        RunCommand(service, role, user, "duration", "{\"playId\":\"" + play.Id + "\",\"durationMinutes\":\"7\"}", null);
        if (play.GetAttributeValue<DateTime>("rr_endedat") != start.AddMinutes(17))
            throw new Exception("Adjusting duration did not recalculate the end time.");
    }

    private static void CheckSongStartStop(Guid role, Guid user)
    {
        var jamId = Guid.NewGuid();
        var service = new SongService(role, user, jamId);
        var jam = service.Retrieve("rr_jam", jamId, null);
        jam["rr_startedat"] = DateTime.UtcNow.AddMinutes(-1);
        var suggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jamId), ["rr_songid"] = new EntityReference("rr_jamsong", Guid.NewGuid()),
            ["rr_name"] = "Test song"
        };
        service.Seed(new Entity("rr_jamsong", suggestion.GetAttributeValue<EntityReference>("rr_songid").Id) { ["rr_name"] = "Test song" });
        service.Seed(suggestion);
        var startPayload = "{\"suggestionId\":\"" + suggestion.Id + "\"}";
        var before = DateTime.UtcNow;
        RunCommand(service, role, user, "startSong", startPayload, null);
        var after = DateTime.UtcNow;
        var plays = service.RetrieveMultiple(new QueryExpression("rr_jamplay") {
            Criteria = new FilterExpression { Conditions = { new ConditionExpression("rr_jamid", ConditionOperator.Equal, jamId) } }
        });
        var play = plays.Entities.Single();
        var started = play.GetAttributeValue<DateTime>("rr_startedat");
        if (started < before || started > after) throw new Exception("Starting the song did not record the current time.");
        RunCommand(service, role, user, "startSong", startPayload, "End the current song first.");
        var otherSuggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jamId), ["rr_songid"] = new EntityReference("rr_jamsong", Guid.NewGuid()),
            ["rr_name"] = "Other song"
        };
        service.Seed(otherSuggestion);
        RunCommand(service, role, user, "startSong", "{\"suggestionId\":\"" + otherSuggestion.Id + "\"}", "End the current song first.");
        if (service.Count("rr_jamplay") != 1) throw new Exception("Starting a second song created another active play.");
        var endJam = "{\"jamId\":\"" + jamId + "\"}";
        RunCommand(service, Guid.NewGuid(), Guid.NewGuid(), "endJam", endJam, "Only a jam administrator may do that.");
        RunCommand(service, role, user, "endJam", endJam, "Stop the current song before ending the jam.");
        RunCommand(service, role, user, "endSong", "{\"playId\":\"" + play.Id + "\"}", null);
        if (play.GetAttributeValue<DateTime?>("rr_endedat") == null || play.GetAttributeValue<DateTime>("rr_startedat") != started)
            throw new Exception("Stopping the song did not preserve its start time.");
        RunCommand(service, role, user, "endJam", endJam, null);
        if (jam.GetAttributeValue<string>("rr_jamstatus") != "Ended" || service.Count("rr_jamplay") != 1)
            throw new Exception("Ending the jam did not preserve its plays.");
        RunCommand(service, role, user, "startSong", startPayload, "An ended jam cannot be started.");
        RunCommand(service, role, user, "startJam", endJam, "An ended jam cannot be started.");
    }

    private static void CheckContactAudit(Guid role, Guid user)
    {
        var jamId = Guid.NewGuid(); var service = new SongService(role, user, jamId);
        var jam = service.Retrieve("rr_jam", jamId, null);
        var target = new Entity("rr_jamcommand") { ["rr_action"] = "startJam", ["rr_payload"] = "{\"jamId\":\"" + jamId + "\"}",
            ["rr_createdbycontact"] = new EntityReference("contact", Guid.NewGuid()),
            ["rr_modifiedbycontact"] = new EntityReference("contact", Guid.NewGuid()) };
        var context = (IPluginExecutionContext2)new ContextProxy(target, true, user).GetTransparentProxy();
        new JamCommands(role.ToString() + ";" + SongService.TestParticipantRole, null).Execute(new Services(context, service));
        if (target.GetAttributeValue<EntityReference>("rr_createdbycontact").Id != user ||
            target.GetAttributeValue<EntityReference>("rr_modifiedbycontact").Id != user ||
            jam.GetAttributeValue<EntityReference>("rr_modifiedbycontact").Id != user ||
            jam.GetAttributeValue<DateTime?>("rr_contactmodifiedon") == null)
            throw new Exception("Contact audit fields were not stamped using the authenticated portal contact.");
        var timestamp = jam.GetAttributeValue<DateTime>("rr_contactmodifiedon");
        var unplayed = new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jamId) };
        service.Seed(unplayed);
        RunCommand(service, role, user, "cloneSong", "{\"suggestionId\":\"" + unplayed.Id + "\"}", "This song has not been played.");
        if (jam.GetAttributeValue<DateTime>("rr_contactmodifiedon") != timestamp)
            throw new Exception("A locking update changed the jam's contact audit timestamp.");
        service.Seed(new Entity("contact", user) { ["fullname"] = "Test user" });
        RunCommand(service, role, user, "createJam", "{\"name\":\"Created\",\"plannedStart\":\"2027-01-01T10:00:00Z\"}", null);
        var created = service.RetrieveMultiple(new QueryExpression("rr_jam") { Criteria = new FilterExpression {
            Conditions = { new ConditionExpression("rr_name", ConditionOperator.Equal, "Created") } } }).Entities.Single();
        var participant = service.RetrieveMultiple(new QueryExpression("rr_jamparticipant") { Criteria = new FilterExpression {
            Conditions = { new ConditionExpression("rr_jamid", ConditionOperator.Equal, created.Id) } } }).Entities.Single();
        foreach (var row in new[] { created, participant })
            if (row.GetAttributeValue<EntityReference>("rr_createdbycontact").Id != user ||
                row.GetAttributeValue<EntityReference>("rr_modifiedbycontact").Id != user ||
                row.GetAttributeValue<DateTime?>("rr_contactmodifiedon") == null)
                throw new Exception("A newly created app row did not record its portal contact.");
    }

    private static void CheckReplaySong(Guid role, Guid user)
    {
        var jamId = Guid.NewGuid(); var service = new SongService(role, user, jamId);
        var jam = service.Retrieve("rr_jam", jamId, null);
        jam["rr_startedat"] = DateTime.UtcNow.AddMinutes(-30);
        service.Seed(new Entity("contact", user) { ["fullname"] = "Player" });
        service.Seed(new Entity("rr_jamparticipant", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jamId), ["rr_contactid"] = new EntityReference("contact", user),
            ["rr_isjamadmin"] = true, ["rr_participationstatus"] = "Going"
        });
        var source = new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jamId),
            ["rr_songid"] = new EntityReference("rr_jamsong", Guid.NewGuid()), ["rr_playorder"] = 1,
            ["rr_name"] = "Song", ["rr_notes"] = "Keep notes" };
        service.Seed(source);
        service.Seed(new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jamId), ["rr_playorder"] = 5 });
        var slot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = source.ToEntityReference(), ["rr_name"] = "Vocal", ["rr_role"] = "Vocal" };
        var volunteer = new Entity("rr_jamvolunteer", Guid.NewGuid()) { ["rr_slotid"] = slot.ToEntityReference(),
            ["rr_contactid"] = new EntityReference("contact", user), ["rr_name"] = "Player", ["rr_playername"] = "Player" };
        slot["rr_selectedvolunteerid"] = volunteer.ToEntityReference(); service.Seed(slot); service.Seed(volunteer);
        var play = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jamId),
            ["rr_suggestionid"] = source.ToEntityReference(), ["rr_startedat"] = DateTime.UtcNow.AddMinutes(-10),
            ["rr_endedat"] = DateTime.UtcNow.AddMinutes(-5), ["rr_durationmins"] = 5m };
        service.Seed(play);
        service.Seed(new Entity("rr_jamplayplayer", Guid.NewGuid()) { ["rr_playid"] = play.ToEntityReference(), ["rr_contactid"] = new EntityReference("contact", user) });
        string Payload(Guid id) => "{\"suggestionId\":\"" + id + "\"}";
        string SlotPayload = "{\"slotId\":\"" + slot.Id + "\",\"contactId\":\"" + user + "\",\"role\":\"Bass\"}";
        RunCommand(service, role, Guid.NewGuid(), "cloneSong", Payload(source.Id), "Only a jam administrator may do that.");
        RunCommand(service, role, user, "startSong", Payload(source.Id), "Use Replay song before playing this song again.");
        foreach (var action in new[] { "volunteer", "withdraw", "assign", "assignParticipant", "deleteSlot" })
            RunCommand(service, role, user, action, SlotPayload, "Replay the song to change sign-ups or roles.");
        RunCommand(service, role, user, "addSlot", Payload(source.Id), "Replay the song to change sign-ups or roles.");
        slot["rr_selectedvolunteerid"] = new EntityReference("rr_jamvolunteer", Guid.NewGuid());
        RunCommand(service, role, user, "cloneSong", Payload(source.Id), "A selected volunteer is missing from this role.");
        if (service.Count("rr_jamsuggestion") != 2) throw new Exception("A rejected replay created a song.");
        slot["rr_selectedvolunteerid"] = volunteer.ToEntityReference();
        RunCommand(service, role, user, "cloneSong", Payload(source.Id), null);
        var songs = service.RetrieveMultiple(new QueryExpression("rr_jamsuggestion") { Criteria = new FilterExpression {
            Conditions = { new ConditionExpression("rr_jamid", ConditionOperator.Equal, jamId) } } }).Entities;
        var clone = songs.Single(item => item.GetAttributeValue<int>("rr_playorder") == 6);
        var copiedSlots = service.RetrieveMultiple(new QueryExpression("rr_jamslot") { Criteria = new FilterExpression {
            Conditions = { new ConditionExpression("rr_suggestionid", ConditionOperator.Equal, clone.Id) } } }).Entities;
        var copiedSlot = copiedSlots.Single();
        var copiedVolunteer = service.Retrieve("rr_jamvolunteer", copiedSlot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid").Id, null);
        if (clone.GetAttributeValue<EntityReference>("rr_songid").Id != source.GetAttributeValue<EntityReference>("rr_songid").Id ||
            clone.GetAttributeValue<string>("rr_notes") != "Keep notes" || copiedSlot.GetAttributeValue<string>("rr_role") != "Vocal" ||
            copiedVolunteer.GetAttributeValue<EntityReference>("rr_contactid").Id != user || service.Count("rr_jamplay") != 1 ||
            service.Count("rr_jamplayplayer") != 1 || play.GetAttributeValue<decimal>("rr_durationmins") != 5m)
            throw new Exception("Replay did not preserve settings and history.");
        RunCommand(service, role, user, "startSong", Payload(clone.Id), null);
        if (service.Count("rr_jamplay") != 2 || service.Count("rr_jamplayplayer") != 2)
            throw new Exception("The replay did not start with the selected player.");
    }

    private static void CheckStartSongOrder(Guid role, Guid user)
    {
        var jam = Guid.NewGuid(); var service = new SongService(role, user, jam);
        service.Retrieve("rr_jam", jam, null)["rr_startedat"] = DateTime.UtcNow.AddMinutes(-20);
        var songs = Enumerable.Range(1, 4).Select(i => new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_playorder"] = i, ["rr_name"] = "Song " + i }).ToArray();
        foreach (var song in songs) service.Seed(song);
        service.Seed(new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
            ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", songs[0].Id),
            ["rr_startedat"] = DateTime.UtcNow.AddMinutes(-5), ["rr_endedat"] = DateTime.UtcNow.AddMinutes(-1) });
        string Payload(Entity song) => "{\"suggestionId\":\"" + song.Id + "\"}";
        RunCommand(service, role, user, "startSong", Payload(songs[3]), null);
        if (songs[0].GetAttributeValue<int>("rr_playorder") != 1 || songs[3].GetAttributeValue<int>("rr_playorder") != 2 ||
            songs[1].GetAttributeValue<int>("rr_playorder") != 3 || songs[2].GetAttributeValue<int>("rr_playorder") != 4)
            throw new Exception("Starting a later song did not move it after played songs.");
        RunCommand(service, role, user, "startSong", Payload(songs[2]), "End the current song first.");
        if (songs[2].GetAttributeValue<int>("rr_playorder") != 4) throw new Exception("A rejected start changed the order.");
    }

    private static void CheckOverlappingPlays(Guid role, Guid user)
    {
        foreach (var mode in new[] { "overlap", "separate", "too-long" })
        {
            var jam = Guid.NewGuid(); var service = new SongService(role, user, jam);
            service.Retrieve("rr_jam", jam, null)["rr_startedat"] = DateTime.UtcNow.AddDays(-3);
            var suggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) {
                ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_name"] = "Song" };
            var start = DateTime.UtcNow.AddMinutes(mode == "too-long" ? -1500 : -5);
            var end = DateTime.UtcNow.AddMinutes(mode == "separate" ? -1 : 5);
            var previous = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
                ["rr_startedat"] = start, ["rr_endedat"] = end, ["rr_durationmins"] = 10m };
            var earlier = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
                ["rr_startedat"] = start.AddMinutes(-10), ["rr_endedat"] = end };
            var other = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", Guid.NewGuid()),
                ["rr_startedat"] = DateTime.UtcNow.AddMinutes(-1), ["rr_endedat"] = end };
            foreach (var item in new[] { suggestion, previous, earlier, other }) service.Seed(item);
            var payload = "{\"suggestionId\":\"" + suggestion.Id + "\"}";
            RunCommand(service, role, user, "startSong", payload, mode == "too-long" ?
                "Invalid previous song duration; ask an administrator to correct the timestamps." : null);
            if (mode == "overlap")
            {
                var active = service.RetrieveMultiple(new QueryExpression("rr_jamplay")).Entities.Single(p => p.GetAttributeValue<DateTime?>("rr_endedat") == null);
                if (previous.GetAttributeValue<DateTime>("rr_endedat") != active.GetAttributeValue<DateTime>("rr_startedat") ||
                    !previous.GetAttributeValue<bool>("rr_durationadjusted") || previous.GetAttributeValue<decimal>("rr_durationmins") >= 10m)
                    throw new Exception("The preceding overlap was not adjusted to the new start.");
                RunCommand(service, role, user, "startSong", payload, "End the current song first.");
            }
            else if (previous.GetAttributeValue<DateTime>("rr_endedat") != end || previous.GetAttributeValue<decimal>("rr_durationmins") != 10m)
                throw new Exception("A non-overlapping or invalid play was modified.");
            if (earlier.GetAttributeValue<DateTime>("rr_endedat") != end || other.GetAttributeValue<DateTime>("rr_endedat") != end)
                throw new Exception("An earlier play or another jam was modified.");
            if (service.Count("rr_jamplay") != (mode == "too-long" ? 3 : 4)) throw new Exception("Unexpected play creation.");
        }
    }

    private static void CheckDeleteJam(Guid role, Guid user)
    {
        var jam = Guid.NewGuid(); var otherJam = Guid.NewGuid(); var service = new SongService(role, user, jam);
        var song = new Entity("rr_jamsong", Guid.NewGuid());
        var suggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_songid"] = new EntityReference("rr_jamsong", song.Id) };
        var slot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id) };
        var volunteer = new Entity("rr_jamvolunteer", Guid.NewGuid()) { ["rr_slotid"] = new EntityReference("rr_jamslot", slot.Id) };
        slot["rr_selectedvolunteerid"] = new EntityReference("rr_jamvolunteer", volunteer.Id);
        var play = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam) };
        var roleRow = new Entity("rr_jamsongrole", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id) };
        foreach (var item in new[] {
            song, roleRow, suggestion, slot, volunteer, play,
            new Entity("rr_jamsonglink", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id) },
            new Entity("rr_jamknowledge", Guid.NewGuid()) { ["rr_songroleid"] = new EntityReference("rr_jamsongrole", roleRow.Id) },
            new Entity("rr_jamplayplayer", Guid.NewGuid()) { ["rr_playid"] = new EntityReference("rr_jamplay", play.Id) },
            new Entity("rr_jammessage", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam) },
            new Entity("rr_jammessage", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id) },
            new Entity("rr_jamparticipant", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam) },
            new Entity("rr_jam", otherJam),
            new Entity("rr_jammessage", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", otherJam) },
            new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", otherJam), ["rr_songid"] = new EntityReference("rr_jamsong", song.Id) }
        }) service.Seed(item);
        var payload = "{\"jamId\":\"" + jam + "\"}";
        RunCommand(service, role, Guid.NewGuid(), "deleteJam", payload, "Only a Random Rockers administrator can delete a jam.");
        RunCommand(service, role, user, "deleteJam", payload, "Stop the current song before deleting the jam.");
        if (service.Count("rr_jam") != 2 || service.Count("rr_jammessage") != 3) throw new Exception("A rejected jam deletion changed data.");
        play["rr_endedat"] = DateTime.UtcNow;
        RunCommand(service, role, user, "deleteJam", payload, null);
        foreach (var table in new[] { "rr_jamslot", "rr_jamvolunteer", "rr_jamplay", "rr_jamplayplayer", "rr_jamparticipant" })
            if (service.Count(table) != 0) throw new Exception("Jam deletion left " + table);
        foreach (var table in new[] { "rr_jam", "rr_jammessage", "rr_jamsuggestion", "rr_jamsong", "rr_jamsongrole", "rr_jamsonglink", "rr_jamknowledge" })
            if (service.Count(table) != 1) throw new Exception("Jam deletion affected unrelated data: " + table);
        if (slot.GetAttributeValue<EntityReference>("rr_selectedvolunteerid") != null) throw new Exception("Selected volunteer was not cleared.");
    }

    private static void CheckJamManagement(Guid role, Guid user)
    {
        var jamId = Guid.NewGuid();
        var service = new SongService(role, user, jamId);
        var jam = service.Retrieve("rr_jam", jamId, null);
        var initial = new DateTime(2026, 12, 24, 5, 25, 0, DateTimeKind.Utc);
        jam["rr_plannedstart"] = initial;
        jam["rr_description"] = "Old details";
        service.Seed(new Entity("rr_jamparticipant", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jamId), ["rr_contactid"] = new EntityReference("contact", user),
            ["rr_participationstatus"] = "Going", ["rr_isjamadmin"] = true
        });
        var edit = "{\"jamId\":\"" + jamId + "\",\"name\":\"Renamed jam\",\"expectedName\":\"Test jam\",\"plannedStart\":\"2027-01-01T04:30:00Z\"," +
            "\"description\":\"New details\",\"expectedPlannedStart\":\"2026-12-24T05:25:00Z\",\"expectedDescription\":\"Old details\"}";
        RunCommand(service, Guid.NewGuid(), Guid.NewGuid(), "editJamDetails", edit, "Only a jam administrator may do that.");
        RunCommand(service, role, user, "editJamDetails", edit.Replace("Test jam", "Stale name"), "Jam details changed. Refresh the page before saving.");
        RunCommand(service, role, user, "editJamDetails", edit.Replace("Renamed jam", "  "), "name is required.");
        RunCommand(service, role, user, "editJamDetails", edit.Replace("\"expectedName\":\"Test jam\",", ""), "expectedName is required.");
        RunCommand(service, Guid.NewGuid(), user, "editJamDetails", edit, null);
        if (jam.GetAttributeValue<DateTime>("rr_plannedstart") != new DateTime(2027, 1, 1, 4, 30, 0, DateTimeKind.Utc) ||
            jam.GetAttributeValue<string>("rr_description") != "New details" || jam.GetAttributeValue<string>("rr_name") != "Renamed jam")
            throw new Exception("Jam details were not saved.");
        RunCommand(service, role, user, "editJamDetails", edit, "Jam details changed. Refresh the page before saving.");
        var legacyEdit = "{\"jamId\":\"" + jamId + "\",\"plannedStart\":\"2027-01-01T04:30:00Z\"," +
            "\"description\":\"New details\",\"expectedPlannedStart\":\"2027-01-01T04:30:00Z\",\"expectedDescription\":\"New details\"}";
        RunCommand(service, role, user, "editJamDetails", legacyEdit, null);
        if (jam.GetAttributeValue<string>("rr_name") != "Renamed jam") throw new Exception("Legacy edits changed the jam name.");
        var cancel = "{\"jamId\":\"" + jamId + "\"}";
        RunCommand(service, Guid.NewGuid(), Guid.NewGuid(), "cancelJam", cancel, "Only a jam administrator may do that.");
        var live = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jamId) };
        service.Seed(live);
        RunCommand(service, role, user, "cancelJam", cancel, "End the current song before cancelling the jam.");
        live["rr_endedat"] = DateTime.UtcNow;
        RunCommand(service, Guid.NewGuid(), user, "cancelJam", cancel, null);
        if (jam.GetAttributeValue<string>("rr_jamstatus") != "Cancelled" || service.Count("rr_jamplay") != 1)
            throw new Exception("Jam cancellation did not preserve history.");
        RunCommand(service, role, user, "startJam", "{\"jamId\":\"" + jamId + "\"}", "A cancelled jam cannot be started.");
        var suggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jamId) };
        service.Seed(suggestion);
        RunCommand(service, role, user, "startSong", "{\"suggestionId\":\"" + suggestion.Id + "\"}",
            "A cancelled jam cannot be started.");
    }

    private static void CheckDeleteSong(Guid role, Guid user)
    {
        var jam = Guid.NewGuid(); var jamAdmin = Guid.NewGuid();
        var service = new SongService(role, user, jam);
        var song = new Entity("rr_jamsong", Guid.NewGuid()) { ["rr_name"] = "Delete me" };
        var otherSong = new Entity("rr_jamsong", Guid.NewGuid()) { ["rr_name"] = "Keep me" };
        var roleRow = new Entity("rr_jamsongrole", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id) };
        var suggestion = new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_songid"] = new EntityReference("rr_jamsong", song.Id), ["rr_jamid"] = new EntityReference("rr_jam", jam)
        };
        var slot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id) };
        var volunteer = new Entity("rr_jamvolunteer", Guid.NewGuid()) { ["rr_slotid"] = new EntityReference("rr_jamslot", slot.Id) };
        slot["rr_selectedvolunteerid"] = new EntityReference("rr_jamvolunteer", volunteer.Id);
        var play = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id) };
        foreach (var item in new[] {
            song, otherSong, roleRow, suggestion, slot, volunteer, play,
            new Entity("rr_jamsonglink", Guid.NewGuid()) { ["rr_songid"] = new EntityReference("rr_jamsong", song.Id) },
            new Entity("rr_jamknowledge", Guid.NewGuid()) { ["rr_songroleid"] = new EntityReference("rr_jamsongrole", roleRow.Id) },
            new Entity("rr_jamplayplayer", Guid.NewGuid()) { ["rr_playid"] = new EntityReference("rr_jamplay", play.Id) },
            new Entity("rr_jammessage", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", suggestion.Id) },
            new Entity("rr_jammessage", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam) },
            new Entity("rr_jamparticipant", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
                ["rr_contactid"] = new EntityReference("contact", jamAdmin), ["rr_isjamadmin"] = true }
        }) service.Seed(item);
        var payload = "{\"songId\":\"" + song.Id + "\"}";
        RunCommand(service, role, jamAdmin, "deleteSong", payload, "Only a Random Rockers administrator can delete a song.");
        RunCommand(service, role, user, "deleteSong", payload, "End the song in every jam before deleting it.");
        if (service.Count("rr_jamsong") != 2 || service.Count("rr_jamknowledge") != 1)
            throw new Exception("A rejected deletion changed song data.");
        play["rr_endedat"] = DateTime.UtcNow;
        RunCommand(service, role, user, "deleteSong", payload, null);
        foreach (var table in new[] { "rr_jamsonglink", "rr_jamsongrole", "rr_jamknowledge", "rr_jamsuggestion", "rr_jamslot", "rr_jamvolunteer", "rr_jamplay", "rr_jamplayplayer" })
            if (service.Count(table) != 0) throw new Exception("Associated records survived song deletion: " + table);
        if (service.Count("rr_jamsong") != 1 || service.Count("rr_jammessage") != 1 || service.Count("rr_jamparticipant") != 1)
            throw new Exception("Deleting a song affected unrelated records.");
    }

    private static void CheckReorder(Guid role, Guid siteAdmin)
    {
        var jam = Guid.NewGuid(); var admin = Guid.NewGuid(); var member = Guid.NewGuid();
        var service = new SongService(role, siteAdmin, jam);
        var participant = new Entity("rr_jamparticipant", Guid.NewGuid()) { ["rr_jamid"] = new EntityReference("rr_jam", jam),
            ["rr_contactid"] = new EntityReference("contact", admin), ["rr_isjamadmin"] = true, ["rr_participationstatus"] = "Going" };
        var songs = Enumerable.Range(1, 4).Select(i => new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_playorder"] = i, ["rr_isremoved"] = i == 4 }).ToArray();
        service.Seed(participant); foreach (var song in songs) service.Seed(song);
        string Payload(Entity source, Entity target, string position, params Entity[] expected) =>
            "{\"suggestionId\":\"" + source.Id + "\",\"targetSuggestionId\":\"" + target.Id + "\",\"position\":\"" + position +
            "\",\"expectedOrder\":[" + string.Join(",", expected.Select(x => "\"" + x.Id + "\"")) + "]}";
        var move = Payload(songs[0], songs[2], "after", songs[0], songs[1], songs[2]);
        RunCommand(service, role, siteAdmin, "reorder", move, "Only a jam administrator may reorder songs.");
        RunCommand(service, role, member, "reorder", move, "Only a jam administrator may reorder songs.");
        participant["rr_participationstatus"] = "Tentative";
        RunCommand(service, role, admin, "reorder", move, "Only a jam administrator may reorder songs.");
        participant["rr_participationstatus"] = "Going";
        RunCommand(service, role, admin, "reorder", Payload(songs[0], songs[2], "after", songs[1], songs[0], songs[2]), "Set list changed. Refresh and try again.");
        RunCommand(service, role, admin, "reorder", Payload(songs[0], songs[3], "after", songs[0], songs[1], songs[2]), "The song is not in this set list.");
        RunCommand(service, role, admin, "reorder", move, null);
        if (songs[1].GetAttributeValue<int>("rr_playorder") != 1 || songs[2].GetAttributeValue<int>("rr_playorder") != 2 ||
            songs[0].GetAttributeValue<int>("rr_playorder") != 3 || songs[3].GetAttributeValue<int>("rr_playorder") != 4)
            throw new Exception("Dragging a song did not preserve the intended set list order.");
        RunCommand(service, role, admin, "reorder", move, "Set list changed. Refresh and try again.");
        RunCommand(service, role, admin, "reorder", Payload(songs[0], songs[1], "before", songs[1], songs[2], songs[0]), null);
        if (songs[0].GetAttributeValue<int>("rr_playorder") != 1 || songs[1].GetAttributeValue<int>("rr_playorder") != 2)
            throw new Exception("Moving a song before another failed.");
        RunCommand(service, role, admin, "reorder", "{\"suggestionId\":\"" + songs[0].Id + "\",\"direction\":\"down\"}", null);
        if (songs[0].GetAttributeValue<int>("rr_playorder") != 2) throw new Exception("Existing arrow reordering failed.");
    }

    private static void CheckSongRemoval(Guid role, Guid user)
    {
        var jam = Guid.NewGuid();
        var service = new SongService(role, user, jam);
        var song = new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_playorder"] = 1, ["rr_notes"] = "Original notes"
        };
        var second = new Entity("rr_jamsuggestion", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_playorder"] = 2
        };
        service.Seed(song); service.Seed(second);
        var slot = new Entity("rr_jamslot", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", song.Id) };
        service.Seed(slot);
        service.Seed(new Entity("rr_jamvolunteer", Guid.NewGuid()) {
            ["rr_slotid"] = new EntityReference("rr_jamslot", slot.Id), ["rr_contactid"] = new EntityReference("contact", user)
        });
        var remove = "{\"suggestionId\":\"" + song.Id + "\",\"removed\":true,\"reason\":\"No quorum\"}";
        var restore = "{\"suggestionId\":\"" + song.Id + "\",\"removed\":false}";
        RunCommand(service, Guid.NewGuid(), Guid.NewGuid(), "setSongRemoved", remove, "Only a jam administrator may do that.");
        var live = new Entity("rr_jamplay", Guid.NewGuid()) { ["rr_suggestionid"] = new EntityReference("rr_jamsuggestion", song.Id) };
        service.Seed(live);
        RunCommand(service, role, user, "setSongRemoved", remove, "End the song before removing it.");
        live["rr_endedat"] = DateTime.UtcNow;
        RunCommand(service, role, user, "setSongRemoved", remove, null);
        if (!song.GetAttributeValue<bool>("rr_isremoved") || song.GetAttributeValue<string>("rr_removalreason") != "No quorum" ||
            song.GetAttributeValue<string>("rr_notes") != "Original notes") throw new Exception("Song or removal reason was not saved.");
        var slotPayload = "{\"slotId\":\"" + slot.Id + "\"}";
        RunCommand(service, role, user, "withdraw", slotPayload, "Restore the song before changing its sign-ups or roles.");
        RunCommand(service, role, user, "volunteer", slotPayload, "Restore the song before changing its sign-ups or roles.");
        RunCommand(service, role, user, "startSong", "{\"suggestionId\":\"" + song.Id + "\"}",
            "Restore the song before starting it.");
        RunCommand(service, role, user, "setSongRemoved", restore, null);
        if (song.GetAttributeValue<bool>("rr_isremoved") || song.GetAttributeValue<int>("rr_playorder") != 3 ||
            service.Count("rr_jamplay") != 1 || service.Count("rr_jamvolunteer") != 1 ||
            song.GetAttributeValue<string>("rr_notes") != "Original notes" || song.GetAttributeValue<string>("rr_removalreason") != null)
            throw new Exception("Song was not restored with its history.");
        RunCommand(service, role, user, "setSongRemoved", "{\"suggestionId\":\"" + song.Id + "\",\"removed\":true}", null);
        if (song.GetAttributeValue<string>("rr_removalreason") != "" || song.GetAttributeValue<string>("rr_notes") != "Original notes")
            throw new Exception("Optional removal reason changed the song notes.");
    }

    private static void CheckAdminAttendance(Guid role, Guid user)
    {
        var jam = Guid.NewGuid();
        var other = Guid.NewGuid();
        var service = new SongService(role, user, jam);
        var creator = new Entity("rr_jamparticipant", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_contactid"] = new EntityReference("contact", user),
            ["rr_participationstatus"] = "Going", ["rr_isjamadmin"] = true
        };
        var replacement = new Entity("rr_jamparticipant", Guid.NewGuid()) {
            ["rr_jamid"] = new EntityReference("rr_jam", jam), ["rr_contactid"] = new EntityReference("contact", other),
            ["rr_participationstatus"] = "Tentative", ["rr_isjamadmin"] = false
        };
        service.Seed(creator); service.Seed(replacement);
        var change = "{\"jamId\":\"" + jam + "\",\"status\":\"Tentative\"}";
        var remove = "{\"participantId\":\"" + creator.Id + "\",\"isAdmin\":false}";
        var promote = "{\"participantId\":\"" + replacement.Id + "\",\"isAdmin\":true}";
        RunCommand(service, role, user, "setParticipationStatus", change,
            "Jam administrators must be Going. Remove your administrator role before changing attendance.");
        RunCommand(service, role, user, "setJamAdmin", remove, "Assign another Going jam administrator before removing this role.");
        RunCommand(service, role, user, "setJamAdmin", promote, "Jam administrators must be Going.");
        replacement["rr_participationstatus"] = "Going";
        RunCommand(service, role, user, "setJamAdmin", promote, null);
        RunCommand(service, Guid.NewGuid(), other, "setJamAdmin", remove,
            "Only a Random Rockers administrator can assign jam administrators.");
        RunCommand(service, Guid.NewGuid(), user, "setJamAdmin", remove, null);
        RunCommand(service, Guid.NewGuid(), user, "setParticipationStatus", change, null);
        if (creator.GetAttributeValue<bool>("rr_isjamadmin") || creator.GetAttributeValue<string>("rr_participationstatus") != "Tentative" ||
            !replacement.GetAttributeValue<bool>("rr_isjamadmin") || replacement.GetAttributeValue<string>("rr_participationstatus") != "Going")
            throw new Exception("Administrator handoff or attendance update failed.");
    }
}
