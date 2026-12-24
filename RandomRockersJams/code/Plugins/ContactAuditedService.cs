using System;
using System.Collections.Generic;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace JamOrganizer.Plugins
{
    internal sealed class ContactAuditedService : IOrganizationService
    {
        private static readonly HashSet<string> Tables = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            "rr_jam", "rr_jamlink", "rr_jamparticipant", "rr_jamsong", "rr_jamsonglink", "rr_jamsongrole", "rr_jamknowledge",
            "rr_jamsuggestion", "rr_jammessage", "rr_jamslot", "rr_jamvolunteer", "rr_jamplay", "rr_jamplayplayer", "rr_jamcommand"
        };
        private readonly IOrganizationService inner;
        private readonly Guid contact;

        internal ContactAuditedService(IOrganizationService inner, Guid contact) { this.inner = inner; this.contact = contact; }
        internal static void Stamp(Entity entity, Guid contact, bool created)
        {
            if (!Tables.Contains(entity.LogicalName)) return;
            var actor = new EntityReference("contact", contact);
            if (created) entity["rr_createdbycontact"] = actor;
            entity["rr_modifiedbycontact"] = actor;
            entity["rr_contactmodifiedon"] = DateTime.UtcNow;
        }
        public Guid Create(Entity entity) { Stamp(entity, contact, true); return inner.Create(entity); }
        public void Update(Entity entity) { Stamp(entity, contact, false); inner.Update(entity); }
        public void Delete(string entityName, Guid id) { inner.Delete(entityName, id); }
        public Entity Retrieve(string entityName, Guid id, ColumnSet columnSet) { return inner.Retrieve(entityName, id, columnSet); }
        public EntityCollection RetrieveMultiple(QueryBase query) { return inner.RetrieveMultiple(query); }
        public OrganizationResponse Execute(OrganizationRequest request) { return inner.Execute(request); }
        public void Associate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection relatedEntities) { inner.Associate(entityName, id, relationship, relatedEntities); }
        public void Disassociate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection relatedEntities) { inner.Disassociate(entityName, id, relationship, relatedEntities); }
    }
}
