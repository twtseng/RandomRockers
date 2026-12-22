using System;
using System.Linq;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace CharityConcert.Plugins
{
    public sealed class SongVolunteering : IPlugin
    {
        public void Execute(IServiceProvider provider)
        {
            var context = (IPluginExecutionContext)provider.GetService(typeof(IPluginExecutionContext));
            var factory = (IOrganizationServiceFactory)provider.GetService(typeof(IOrganizationServiceFactory));
            var service = factory.CreateOrganizationService(null);
            var target = context.InputParameters.Contains("Target") ? context.InputParameters["Target"] as Entity : null;

            if (context.PrimaryEntityName == "cha_song" && context.Stage == 20 &&
                (context.MessageName == "Create" || context.MessageName == "Update"))
            {
                ValidateSongSelectionAndOrder(service, target, context.InitiatingUserId, context.MessageName == "Create");
            }
            else if (context.PrimaryEntityName == "cha_song" && context.Stage == 40)
            {
                EnsureRoles(service, context.PrimaryEntityId);
            }
            else if (context.PrimaryEntityName == "cha_rolevolunteer" && context.Stage == 20)
            {
                if (context.MessageName == "Create")
                    RegisterVolunteer(service, target, context.InitiatingUserId);
                else if (context.MessageName == "Delete")
                    Withdraw(service, context.PrimaryEntityId);
                else if (context.MessageName == "Update")
                    throw new InvalidPluginExecutionException("Withdraw and volunteer again instead of changing a volunteer's owner, role, or status.");
            }
            else if (context.PrimaryEntityName == "cha_songrole" && context.Stage == 20)
            {
                ValidatePerformer(service, target, context.MessageName == "Create");
            }
        }

        private static void ValidateSongSelectionAndOrder(IOrganizationService service, Entity target, Guid userId, bool creating)
        {
            if (target == null)
                return;
            var changesOrder = target.Contains("cha_playorder") && (!creating || target["cha_playorder"] != null);
            var changesSelection = target.Contains("cha_selected") &&
                (!creating || (target["cha_selected"] != null && !Equals(target["cha_selected"], false)));
            if (!changesOrder && !changesSelection)
                return;
            var query = new QueryExpression("privilege") { ColumnSet = new ColumnSet("privilegeid"), TopCount = 1 };
            query.Criteria.AddCondition("name", ConditionOperator.Equal, "prvWritecha_songrole");
            var privilege = service.RetrieveMultiple(query).Entities.SingleOrDefault();
            var privileges = (RetrieveUserPrivilegesResponse)service.Execute(new RetrieveUserPrivilegesRequest { UserId = userId });
            if (privilege == null || !privileges.RolePrivileges.Any(granted => granted.PrivilegeId == privilege.Id))
                throw new InvalidPluginExecutionException("Only a concert organizer can change song selection or PlayOrder.");
            var value = target.Contains("cha_playorder") ? target["cha_playorder"] : null;
            if (value != null && (!(value is int) || (int)value < 1))
                throw new InvalidPluginExecutionException("PlayOrder must be a positive whole number, or blank.");
            if (target.Contains("cha_selected") && !(target["cha_selected"] is bool))
                throw new InvalidPluginExecutionException("Selected must be true or false.");
            if (!creating)
            {
                RequireOpenSong(service, target.ToEntityReference());
                return;
            }
            var concert = target.GetAttributeValue<EntityReference>("cha_concertid");
            if (concert == null)
                throw new InvalidPluginExecutionException("The song must belong to a concert.");
            if (service.Retrieve("cha_concert", concert.Id, new ColumnSet("statecode"))
                .GetAttributeValue<OptionSetValue>("statecode")?.Value != 0)
                throw new InvalidPluginExecutionException("This concert is inactive. Reopen it before changing song selection or PlayOrder.");
        }

        private static Entity Role(IOrganizationService service, Guid id)
        {
            return service.Retrieve("cha_songrole", id,
                new ColumnSet("cha_name", "cha_songid", "cha_finalperformerid", "statecode"));
        }

        private static void RequireOpenSong(IOrganizationService service, EntityReference songReference)
        {
            if (songReference == null)
                throw new InvalidPluginExecutionException("A song is required.");
            var song = service.Retrieve("cha_song", songReference.Id, new ColumnSet("cha_concertid", "statecode"));
            var concertReference = song.GetAttributeValue<EntityReference>("cha_concertid");
            if (concertReference == null)
                throw new InvalidPluginExecutionException("The song must belong to a concert.");
            var concert = service.Retrieve("cha_concert", concertReference.Id, new ColumnSet("statecode"));
            if (song.GetAttributeValue<OptionSetValue>("statecode")?.Value != 0 ||
                concert.GetAttributeValue<OptionSetValue>("statecode")?.Value != 0)
                throw new InvalidPluginExecutionException("This song or concert is inactive. An organizer must reopen it before volunteering or selecting performers.");
        }

        private static void LockRole(IOrganizationService service, Entity role)
        {
            // Serialize registration, withdrawal, and selection on the same role within the transaction.
            service.Update(new Entity("cha_songrole", role.Id) { ["cha_name"] = role.GetAttributeValue<string>("cha_name") });
        }

        private static QueryExpression Volunteers(Guid roleId)
        {
            var query = new QueryExpression("cha_rolevolunteer") { ColumnSet = new ColumnSet("ownerid"), TopCount = 1 };
            query.Criteria.AddCondition("cha_songroleid", ConditionOperator.Equal, roleId);
            query.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            return query;
        }

        private static void RegisterVolunteer(IOrganizationService service, Entity target, Guid userId)
        {
            var reference = target.GetAttributeValue<EntityReference>("cha_songroleid");
            if (reference == null)
                throw new InvalidPluginExecutionException("Choose a song role before volunteering.");
            var role = Role(service, reference.Id);
            LockRole(service, role);
            role = Role(service, reference.Id);
            RequireOpenSong(service, role.GetAttributeValue<EntityReference>("cha_songid"));
            if (role.GetAttributeValue<OptionSetValue>("statecode")?.Value != 0)
                throw new InvalidPluginExecutionException("This role is inactive.");
            if (role.GetAttributeValue<EntityReference>("cha_finalperformerid") != null)
                throw new InvalidPluginExecutionException("A performer is already selected for this role. The selection must be cleared before anyone else can sign up.");
            var query = Volunteers(role.Id);
            query.Criteria.AddCondition("ownerid", ConditionOperator.Equal, userId);
            if (service.RetrieveMultiple(query).Entities.Count != 0)
                throw new InvalidPluginExecutionException("You have already volunteered for this role. Refresh the page.");
            target["ownerid"] = new EntityReference("systemuser", userId);
            target["statecode"] = new OptionSetValue(0);
        }

        private static void Withdraw(IOrganizationService service, Guid id)
        {
            var volunteer = service.Retrieve("cha_rolevolunteer", id, new ColumnSet("cha_songroleid", "ownerid"));
            var roleId = volunteer.GetAttributeValue<EntityReference>("cha_songroleid").Id;
            var role = Role(service, roleId);
            LockRole(service, role);
            role = Role(service, roleId);
            RequireOpenSong(service, role.GetAttributeValue<EntityReference>("cha_songid"));
            var owner = volunteer.GetAttributeValue<EntityReference>("ownerid");
            if (role.GetAttributeValue<EntityReference>("cha_finalperformerid")?.Id == owner.Id)
                service.Update(new Entity("cha_songrole", roleId) { ["cha_finalperformerid"] = null });
        }

        private static void ValidatePerformer(IOrganizationService service, Entity target, bool creating)
        {
            var role = creating ? target : Role(service, target.Id);
            if (!creating)
            {
                LockRole(service, role);
                role = Role(service, target.Id);
                var song = target.GetAttributeValue<EntityReference>("cha_songid");
                if (target.Contains("cha_songid") && (song == null || song.Id != role.GetAttributeValue<EntityReference>("cha_songid").Id))
                    throw new InvalidPluginExecutionException("A role cannot be moved to another song. Create a new role instead.");
            }
            RequireOpenSong(service, role.GetAttributeValue<EntityReference>("cha_songid"));
            var performer = target.GetAttributeValue<EntityReference>("cha_finalperformerid");
            if (performer == null) return;
            if (creating || performer.LogicalName != "systemuser")
                throw new InvalidPluginExecutionException("Choose a registered volunteer after creating the role.");
            if (role.GetAttributeValue<OptionSetValue>("statecode")?.Value != 0)
                throw new InvalidPluginExecutionException("This role is inactive.");
            var query = Volunteers(role.Id);
            query.Criteria.AddCondition("ownerid", ConditionOperator.Equal, performer.Id);
            if (service.RetrieveMultiple(query).Entities.Count == 0)
                throw new InvalidPluginExecutionException("The performer must be a registered volunteer for this role. Refresh the page.");
            var user = service.Retrieve("systemuser", performer.Id, new ColumnSet("isdisabled"));
            if (user.GetAttributeValue<bool>("isdisabled"))
                throw new InvalidPluginExecutionException("The selected volunteer's user account is disabled.");
        }

        private static void EnsureRoles(IOrganizationService service, Guid songId)
        {
            var query = new QueryExpression("cha_songrole") { ColumnSet = new ColumnSet("cha_roletype") };
            query.Criteria.AddCondition("cha_songid", ConditionOperator.Equal, songId);
            query.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            var existing = service.RetrieveMultiple(query).Entities
                .Select(role => role.GetAttributeValue<OptionSetValue>("cha_roletype")?.Value).ToArray();
            var missing = Enumerable.Range(710880000, 5).Where(value => !existing.Contains(value)).ToArray();
            if (missing.Length == 0) return;
            RequireOpenSong(service, new EntityReference("cha_song", songId));
            foreach (var value in missing)
                service.Create(new Entity("cha_songrole")
                {
                    ["cha_songid"] = new EntityReference("cha_song", songId),
                    ["cha_roletype"] = new OptionSetValue(value)
                });
        }
    }
}
