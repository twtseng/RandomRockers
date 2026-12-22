using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.Remoting.Messaging;
using System.Runtime.Remoting.Proxies;
using System.Text;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;
using RandomRockersV2Plugin;

internal static class Program
{
    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }

    private static void Main()
    {
        CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
        const string credit = "Posted Date,Reference Number,Payee,Address,Amount\n01/02/2025,123456789012,Shop,Seattle,-12.34\n";
        const string checking = "Statement\nDate,Description,Amount,Running Bal.\n01/03/2025,\"Rent, January\",-500.00,1000.00\n";

        CheckImport(credit, "CREDIT|2025-01-02|SHOP SEATTLE|-12.34", 126240000, -12.34m);
        CheckImport(checking, "CHECKING|2025-01-03|RENT, JANUARY|-500.00", 126240001, -500m);

        var fixture = new Fixture(credit);
        fixture.Run(new Entity("rr_banktransactionfile", Guid.NewGuid()) { ["rr_attachment"] = Guid.NewGuid() });
        fixture.Run(new Entity("rr_v2banktransactionfile", Guid.NewGuid()));
        fixture.Run(new Entity("rr_v2banktransactionfile", Guid.NewGuid()) { ["rr_attachment"] = Guid.NewGuid() }, 2);
        Assert(fixture.Service.Requests == 0, "Original table, missing attachment, and nested executions must be ignored.");
        fixture.Service.FailUpsert = true;
        try
        {
            fixture.Run(new Entity("rr_v2banktransactionfile", Guid.NewGuid()) { ["rr_attachment"] = Guid.NewGuid() });
            throw new Exception("Import failures must not be silently ignored.");
        }
        catch (InvalidPluginExecutionException) { }
        Console.WriteLine("V2 plugin import and isolation tests passed.");
    }

    private static void CheckImport(string csv, string key, int source, decimal amount)
    {
        var fixture = new Fixture(csv);
        var target = new Entity("rr_v2banktransactionfile", Guid.NewGuid()) { ["rr_attachment"] = Guid.NewGuid() };
        fixture.Run(target);
        Assert((string)target["rr_text"] == csv, "File text was not set on the pre-operation target.");
        Assert(fixture.Service.DownloadEntity == "rr_v2banktransactionfile", "File downloaded from wrong table.");
        Assert(fixture.Service.Rows.Count == 1, "Expected one upsert.");
        var row = fixture.Service.Rows[0];
        Assert(row.LogicalName == "rr_v2banktransaction", "Transaction written to wrong table.");
        Assert((string)row.KeyAttributes["rr_keystring"] == key, "Unexpected alternate key.");
        Assert(row.GetAttributeValue<OptionSetValue>("rr_source").Value == source, "Unexpected source.");
        Assert(row.GetAttributeValue<Money>("rr_amount").Value == amount, "Unexpected amount.");
    }

    private sealed class Fixture : IServiceProvider, IOrganizationServiceFactory, ITracingService
    {
        private IPluginExecutionContext context;
        public readonly MemoryService Service;

        public Fixture(string csv) { Service = new MemoryService(csv); }
        public void Run(Entity target, int depth = 1)
        {
            context = (IPluginExecutionContext)new ContextProxy(new Dictionary<string, object> {
                ["UserId"] = Guid.NewGuid(), ["Depth"] = depth, ["MessageName"] = "Update",
                ["PrimaryEntityId"] = target.Id, ["Stage"] = 20,
                ["InputParameters"] = new ParameterCollection { ["Target"] = target }
            }).GetTransparentProxy();
            new ImportBankTransactionFile().Execute(this);
        }
        public object GetService(Type type) { return type == typeof(IPluginExecutionContext) ? (object)context : this; }
        public IOrganizationService CreateOrganizationService(Guid? userId) { return Service; }
        public void Trace(string format, params object[] args) { }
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
        private readonly byte[] data;
        public readonly List<Entity> Rows = new List<Entity>();
        public string DownloadEntity;
        public int Requests;
        public bool FailUpsert;
        public MemoryService(string csv) { data = Encoding.UTF8.GetBytes(csv); }
        public OrganizationResponse Execute(OrganizationRequest request)
        {
            Requests++;
            if (request is InitializeFileBlocksDownloadRequest init)
            {
                DownloadEntity = init.Target.LogicalName;
                var response = new InitializeFileBlocksDownloadResponse();
                response.Results["FileContinuationToken"] = "synthetic-token";
                response.Results["FileSizeInBytes"] = (long)data.Length;
                response.Results["IsChunkingSupported"] = false;
                return response;
            }
            if (request is DownloadBlockRequest)
            {
                var response = new DownloadBlockResponse();
                response.Results["Data"] = data;
                return response;
            }
            if (request is UpsertRequest upsert)
            {
                if (FailUpsert) throw new InvalidOperationException("Synthetic failure.");
                Rows.Add(upsert.Target);
                var response = new UpsertResponse();
                response.Results["RecordCreated"] = true;
                response.Results["Target"] = new EntityReference(upsert.Target.LogicalName, Guid.NewGuid());
                return response;
            }
            throw new NotSupportedException(request.RequestName);
        }
        public Guid Create(Entity entity) { throw new NotSupportedException(); }
        public Entity Retrieve(string entityName, Guid id, ColumnSet columns) { throw new NotSupportedException(); }
        public void Update(Entity entity) { throw new NotSupportedException(); }
        public void Delete(string entityName, Guid id) { throw new NotSupportedException(); }
        public EntityCollection RetrieveMultiple(QueryBase query) { throw new NotSupportedException(); }
        public void Associate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection entities) { throw new NotSupportedException(); }
        public void Disassociate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection entities) { throw new NotSupportedException(); }
    }
}
