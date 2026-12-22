using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.Remoting.Messaging;
using System.Runtime.Remoting.Proxies;
using CharityConcert.Plugins;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

internal static class Program
{
    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }

    private static void Reject(Action action, string message)
    {
        try { action(); } catch (InvalidPluginExecutionException exception)
        {
            Assert(exception.Message.IndexOf(message, StringComparison.OrdinalIgnoreCase) >= 0, exception.Message);
            return;
        }
        throw new Exception("Expected rejection: " + message);
    }

    private static void Main()
    {
        var tests = new Dictionary<string, Action>
        {
            ["participants can propose unselected songs but cannot select or unselect songs through the API"] = () =>
            {
                var f = new Fixture();
                f.Run("cha_song", "Create", new Entity("cha_song") { ["cha_selected"] = false });
                Reject(() => f.Run("cha_song", "Create", new Entity("cha_song") {
                    ["cha_concertid"] = f.Concert.ToEntityReference(), ["cha_selected"] = true }), "organizer");
                foreach (var value in new[] { true, false })
                    Reject(() => f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) {
                        ["cha_selected"] = value }), "organizer");
            },
            ["organizers can select and unselect songs but cannot change selection for inactive songs or concerts"] = () =>
            {
                var f = new Fixture();
                f.MakeOrganizer();
                f.Run("cha_song", "Create", new Entity("cha_song") {
                    ["cha_concertid"] = f.Concert.ToEntityReference(), ["cha_selected"] = true });
                foreach (var value in new[] { true, false })
                    f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) { ["cha_selected"] = value });
                f.Concert["statecode"] = new OptionSetValue(1);
                Reject(() => f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) {
                    ["cha_selected"] = false }), "inactive");
                f.Concert["statecode"] = new OptionSetValue(0);
                f.Song["statecode"] = new OptionSetValue(1);
                Reject(() => f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) {
                    ["cha_selected"] = true }), "inactive");
            },
            ["selection validation rejects nonboolean values and supports selection with order in the same update"] = () =>
            {
                var f = new Fixture();
                f.MakeOrganizer();
                foreach (var value in new object[] { null, "true", 1 })
                    Reject(() => f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) {
                        ["cha_selected"] = value }), "true or false");
                f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) {
                    ["cha_selected"] = true, ["cha_playorder"] = 10 });
            },
            ["participants cannot set, change, or clear PlayOrder through the API"] = () =>
            {
                var f = new Fixture();
                Reject(() => f.Run("cha_song", "Create", new Entity("cha_song") {
                    ["cha_concertid"] = f.Concert.ToEntityReference(), ["cha_playorder"] = 1 }), "organizer");
                Reject(() => f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) {
                    ["cha_playorder"] = 2 }), "organizer");
                Reject(() => f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) {
                    ["cha_playorder"] = null }), "organizer");
            },
            ["organizers can assign and clear order but not on finalized concerts"] = () =>
            {
                var f = new Fixture();
                f.MakeOrganizer();
                f.Run("cha_song", "Create", new Entity("cha_song") {
                    ["cha_concertid"] = f.Concert.ToEntityReference(), ["cha_playorder"] = 10 });
                f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) { ["cha_playorder"] = 20 });
                f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) { ["cha_playorder"] = null });
                f.Concert["statecode"] = new OptionSetValue(1);
                Reject(() => f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) {
                    ["cha_playorder"] = 1 }), "inactive");
                Reject(() => f.Run("cha_song", "Create", new Entity("cha_song") {
                    ["cha_concertid"] = f.Concert.ToEntityReference(), ["cha_playorder"] = 1 }), "inactive");
            },
            ["order validation rejects zero, negatives, and fractional positions without affecting ordinary song edits"] = () =>
            {
                var f = new Fixture();
                f.Run("cha_song", "Create", new Entity("cha_song") { ["cha_title"] = "New song" });
                f.Run("cha_song", "Create", new Entity("cha_song") { ["cha_playorder"] = null });
                f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) { ["cha_durmins"] = 3.5m });
                f.MakeOrganizer();
                foreach (var value in new object[] { 0, -1, 1.5m })
                    Reject(() => f.Run("cha_song", "Update", new Entity("cha_song", f.Song.Id) {
                        ["cha_playorder"] = value }), "positive whole number");
            },
            ["new songs receive exactly five standard role slots"] = () =>
            {
                var f = new Fixture();
                f.Service.Rows.Remove(f.Role);
                f.Run("cha_song", "Create", f.Song, 40);
                var roles = f.Service.Rows.Where(row => row.LogicalName == "cha_songrole").ToArray();
                Assert(roles.Length == 5, "Expected five slots.");
                Assert(roles.Select(row => row.GetAttributeValue<OptionSetValue>("cha_roletype").Value)
                    .OrderBy(value => value).SequenceEqual(Enumerable.Range(710880000, 5)), "Incorrect role types.");
            },
            ["backfill is repeatable and preserves existing role assignments"] = () =>
            {
                fBackfill();
            },
            ["volunteering forces the signed-in user and locks the role before checking duplicates"] = () =>
            {
                var f = new Fixture();
                var target = f.Volunteer(f.OtherUser);
                f.Run("cha_rolevolunteer", "Create", target);
                Assert(target.GetAttributeValue<EntityReference>("ownerid").Id == f.User, "Owner was not enforced.");
                Assert(f.Service.Events.IndexOf("Update:cha_songrole") < f.Service.Events.IndexOf("Query:cha_rolevolunteer"), "No serialized duplicate check.");
            },
            ["a second registration for the same person and role is rejected"] = () =>
            {
                var f = new Fixture();
                f.Service.Rows.Add(f.Volunteer(f.User));
                Reject(() => f.Run("cha_rolevolunteer", "Create", f.Volunteer(f.User)), "already volunteered");
            },
            ["different people may volunteer for the same slot"] = () =>
            {
                var f = new Fixture();
                f.Service.Rows.Add(f.Volunteer(f.OtherUser));
                f.Run("cha_rolevolunteer", "Create", f.Volunteer(f.User));
            },
            ["selected roles reject new signups until the performer selection is cleared"] = () =>
            {
                var f = new Fixture();
                f.Service.Rows.Add(f.Volunteer(f.OtherUser));
                f.Role["cha_finalperformerid"] = new EntityReference("systemuser", f.OtherUser);
                Reject(() => f.Run("cha_rolevolunteer", "Create", f.Volunteer(f.User)), "already selected");
                Assert(f.Role.GetAttributeValue<EntityReference>("cha_finalperformerid").Id == f.OtherUser, "Selection changed after rejected signup.");
                f.Role["cha_finalperformerid"] = null;
                f.Run("cha_rolevolunteer", "Create", f.Volunteer(f.User));
            },
            ["withdrawing the selected volunteer clears the performer"] = () =>
            {
                var f = new Fixture();
                var volunteer = f.Volunteer(f.User);
                f.Service.Rows.Add(volunteer);
                f.Role["cha_finalperformerid"] = new EntityReference("systemuser", f.User);
                f.Run("cha_rolevolunteer", "Delete", volunteer.ToEntityReference());
                Assert(f.Role.GetAttributeValue<EntityReference>("cha_finalperformerid") == null, "Assignment was not cleared.");
                f.Service.Rows.Remove(volunteer);
                f.Run("cha_rolevolunteer", "Create", f.Volunteer(f.User));
            },
            ["withdrawing a different volunteer preserves the selected performer"] = () =>
            {
                var f = new Fixture();
                var volunteer = f.Volunteer(f.User);
                f.Service.Rows.Add(volunteer);
                f.Role["cha_finalperformerid"] = new EntityReference("systemuser", f.OtherUser);
                f.Run("cha_rolevolunteer", "Delete", volunteer.ToEntityReference());
                Assert(f.Role.GetAttributeValue<EntityReference>("cha_finalperformerid").Id == f.OtherUser, "Another assignment was cleared.");
            },
            ["only active registered volunteers can be selected"] = () =>
            {
                var f = new Fixture();
                var target = new Entity("cha_songrole", f.Role.Id) { ["cha_finalperformerid"] = new EntityReference("systemuser", f.User) };
                Reject(() => f.Run("cha_songrole", "Update", target), "registered volunteer");
                f.Service.Rows.Add(f.Volunteer(f.User));
                f.Run("cha_songrole", "Update", target);
                f.Service.Rows.Single(row => row.LogicalName == "systemuser" && row.Id == f.User)["isdisabled"] = true;
                Reject(() => f.Run("cha_songrole", "Update", target), "disabled");
            },
            ["finalized concerts block registration, withdrawal, and selection"] = () =>
            {
                var f = new Fixture();
                f.Concert["statecode"] = new OptionSetValue(1);
                var volunteer = f.Volunteer(f.User);
                f.Service.Rows.Add(volunteer);
                Reject(() => f.Run("cha_rolevolunteer", "Create", f.Volunteer(f.User)), "inactive");
                Reject(() => f.Run("cha_rolevolunteer", "Delete", volunteer.ToEntityReference()), "inactive");
                Reject(() => f.Run("cha_songrole", "Update", new Entity("cha_songrole", f.Role.Id) { ["cha_finalperformerid"] = null }), "inactive");
            },
            ["volunteer ownership and role cannot be changed through update"] = () =>
            {
                var f = new Fixture();
                Reject(() => f.Run("cha_rolevolunteer", "Update", f.Volunteer(f.User)), "withdraw and volunteer again");
            },
            ["roles cannot be moved to another song or created with an unregistered performer"] = () =>
            {
                var f = new Fixture();
                Reject(() => f.Run("cha_songrole", "Update", new Entity("cha_songrole", f.Role.Id) {
                    ["cha_songid"] = new EntityReference("cha_song", Guid.NewGuid()) }), "cannot be moved");
                Reject(() => f.Run("cha_songrole", "Update", new Entity("cha_songrole", f.Role.Id) {
                    ["cha_songid"] = null }), "cannot be moved");
                Reject(() => f.Run("cha_songrole", "Create", new Entity("cha_songrole") {
                    ["cha_songid"] = f.Song.ToEntityReference(), ["cha_finalperformerid"] = new EntityReference("systemuser", f.User) }), "registered volunteer");
            }
        };
        foreach (var test in tests)
        {
            test.Value();
            Console.WriteLine("PASS " + test.Key);
        }
        Console.WriteLine(tests.Count + " plugin tests passed.");
    }

    private static void fBackfill()
    {
        var f = new Fixture();
        f.Role["cha_finalperformerid"] = new EntityReference("systemuser", f.User);
        f.Run("cha_song", "Update", f.Song, 40);
        f.Run("cha_song", "Update", f.Song, 40);
        Assert(f.Service.Rows.Count(row => row.LogicalName == "cha_songrole") == 5, "Backfill duplicated slots.");
        Assert(f.Role.GetAttributeValue<EntityReference>("cha_finalperformerid").Id == f.User, "Existing assignment changed.");
    }

    private sealed class Fixture : IServiceProvider, IOrganizationServiceFactory
    {
        public readonly MemoryService Service = new MemoryService();
        public readonly Guid User = Guid.NewGuid();
        public readonly Guid OtherUser = Guid.NewGuid();
        public readonly Entity Concert = new Entity("cha_concert", Guid.NewGuid()) { ["statecode"] = new OptionSetValue(0) };
        public readonly Entity Song = new Entity("cha_song", Guid.NewGuid()) { ["statecode"] = new OptionSetValue(0) };
        public readonly Entity Role = new Entity("cha_songrole", Guid.NewGuid()) { ["cha_name"] = "ROLE-00001", ["statecode"] = new OptionSetValue(0), ["cha_roletype"] = new OptionSetValue(710880000) };
        private IPluginExecutionContext context;

        public Fixture()
        {
            Song["cha_concertid"] = Concert.ToEntityReference();
            Role["cha_songid"] = Song.ToEntityReference();
            Service.Rows.AddRange(new[] { Concert, Song, Role,
                new Entity("privilege", Guid.NewGuid()) { ["name"] = "prvWritecha_songrole" },
                new Entity("systemuser", User) { ["isdisabled"] = false },
                new Entity("systemuser", OtherUser) { ["isdisabled"] = false } });
        }

        public Entity Volunteer(Guid owner)
        {
            return new Entity("cha_rolevolunteer", Guid.NewGuid()) {
                ["cha_songroleid"] = Role.ToEntityReference(), ["ownerid"] = new EntityReference("systemuser", owner), ["statecode"] = new OptionSetValue(0) };
        }

        public void MakeOrganizer()
        {
            Service.Privileges = new[] { new RolePrivilege {
                PrivilegeId = Service.Rows.Single(row => row.LogicalName == "privilege").Id
            } };
        }

        public void Run(string entity, string message, object target, int stage = 20)
        {
            var id = target is Entity row ? row.Id : ((EntityReference)target).Id;
            context = (IPluginExecutionContext)new ContextProxy(new Dictionary<string, object> {
                ["PrimaryEntityName"] = entity, ["PrimaryEntityId"] = id, ["MessageName"] = message,
                ["Stage"] = stage, ["InitiatingUserId"] = User, ["InputParameters"] = new ParameterCollection { ["Target"] = target }
            }).GetTransparentProxy();
            new SongVolunteering().Execute(this);
        }

        public object GetService(Type type) { return type == typeof(IPluginExecutionContext) ? (object)context : this; }
        public IOrganizationService CreateOrganizationService(Guid? userId) { return Service; }
    }

    private sealed class ContextProxy : RealProxy
    {
        private readonly Dictionary<string, object> values;
        public ContextProxy(Dictionary<string, object> values) : base(typeof(IPluginExecutionContext)) { this.values = values; }
        public override IMessage Invoke(IMessage message)
        {
            var call = (IMethodCallMessage)message;
            return new ReturnMessage(values[call.MethodName.Substring(4)], null, 0, call.LogicalCallContext, call);
        }
    }

    private sealed class MemoryService : IOrganizationService
    {
        public readonly List<Entity> Rows = new List<Entity>();
        public readonly List<string> Events = new List<string>();
        public RolePrivilege[] Privileges = new RolePrivilege[0];
        public Entity Retrieve(string entityName, Guid id, ColumnSet columns)
        {
            return Rows.Single(row => row.LogicalName == entityName && row.Id == id);
        }
        public Guid Create(Entity entity)
        {
            entity.Id = Guid.NewGuid();
            if (!entity.Contains("statecode")) entity["statecode"] = new OptionSetValue(0);
            Rows.Add(entity);
            return entity.Id;
        }
        public void Update(Entity entity)
        {
            Events.Add("Update:" + entity.LogicalName);
            var row = Retrieve(entity.LogicalName, entity.Id, new ColumnSet(true));
            foreach (var pair in entity.Attributes) row[pair.Key] = pair.Value;
        }
        public EntityCollection RetrieveMultiple(QueryBase queryBase)
        {
            var query = (QueryExpression)queryBase;
            Events.Add("Query:" + query.EntityName);
            var rows = Rows.Where(row => row.LogicalName == query.EntityName && query.Criteria.Conditions.All(condition => {
                object actual;
                row.Attributes.TryGetValue(condition.AttributeName, out actual);
                if (actual is EntityReference reference) actual = reference.Id;
                if (actual is OptionSetValue option) actual = option.Value;
                return Equals(actual, condition.Values[0]);
            }));
            if (query.TopCount.HasValue) rows = rows.Take(query.TopCount.Value);
            return new EntityCollection(rows.ToList());
        }
        public void Delete(string entityName, Guid id) { throw new NotSupportedException(); }
        public OrganizationResponse Execute(OrganizationRequest request)
        {
            if (request is RetrieveUserPrivilegesRequest)
            {
                var response = new RetrieveUserPrivilegesResponse();
                response.Results["RolePrivileges"] = Privileges;
                return response;
            }
            throw new NotSupportedException();
        }
        public void Associate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection entities) { throw new NotSupportedException(); }
        public void Disassociate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection entities) { throw new NotSupportedException(); }
    }
}
