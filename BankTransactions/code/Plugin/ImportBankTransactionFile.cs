using System;
using System.Collections.Generic;
using System.Text;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;


namespace RandomRockersV2Plugin;

public class ImportBankTransactionFile : IPlugin
{
	private const int MaxTextLength = 900000;

	private const string Table = "rr_v2banktransactionfile";

	private const string FileColumn = "rr_attachment";

	private const string TextColumn = "rr_text";

	public void Execute(IServiceProvider serviceProvider)
	{
		if (serviceProvider == null)
		{
			throw new ArgumentNullException("serviceProvider");
		}
		IPluginExecutionContext pluginExecutionContext = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
		IOrganizationService organizationService = ((IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(pluginExecutionContext.UserId);
		ITracingService tracingService = (ITracingService)serviceProvider.GetService(typeof(ITracingService));
		if (!pluginExecutionContext.InputParameters.Contains("Target") || !(pluginExecutionContext.InputParameters["Target"] is Entity entity) || !string.Equals(entity.LogicalName, "rr_v2banktransactionfile", StringComparison.OrdinalIgnoreCase))
		{
			return;
		}
		if (pluginExecutionContext.Depth > 1)
		{
			tracingService.Trace("Skipping execution because Depth > 1.");
			return;
		}
		bool flag = string.Equals(pluginExecutionContext.MessageName ?? string.Empty, "Update", StringComparison.OrdinalIgnoreCase);
		Guid guid = ((entity.Id != Guid.Empty) ? entity.Id : pluginExecutionContext.PrimaryEntityId);
		if (guid == Guid.Empty)
		{
			tracingService.Trace("Entity Id is empty; exiting.");
			return;
		}
		if (!entity.Contains("rr_attachment"))
		{
			tracingService.Trace("Update does not include rr_attachment; skipping file processing.");
			return;
		}
		byte[] array = null;
		try
		{
			array = FileColumnDownloader.Download(organizationService, "rr_v2banktransactionfile", guid, "rr_attachment");
		}
		catch (Exception ex)
		{
			tracingService.Trace("File download failed: " + ex.Message);
			throw new InvalidPluginExecutionException("Could not download the bank transaction file.", ex);
		}
		if (array == null || array.Length == 0)
		{
			tracingService.Trace("No file data returned; skipping.");
			return;
		}
		string text = Encoding.UTF8.GetString(array);
		if (text != null && text.Length > 900000)
		{
			text = text.Substring(0, 900000) + "… (truncated)";
		}
		if (flag && pluginExecutionContext.Stage == 20)
		{
			entity["rr_text"] = text;
			tracingService.Trace("Set rr_text on Target in Pre-Op Update (len=" + (text?.Length ?? 0) + ").");
		}
		try
		{
			if (!string.IsNullOrWhiteSpace(text))
			{
				tracingService.Trace("Starting bank transaction parsing...");
				List<UnifiedTransaction> list = new TransactionParser().ParseBankFileContent(text);
				tracingService.Trace($"Parsed {list.Count} transactions from bank file.");
				foreach (UnifiedTransaction item in list)
				{
					try
					{
						string text2 = item.Source?.Trim();
						int value;
						if (!(text2 == "Credit"))
						{
							if (!(text2 == "Checking"))
							{
								throw new InvalidOperationException("Unknown rr_source value: " + item.Source);
							}
							value = 126240001;
						}
						else
						{
							value = 126240000;
						}
						Entity entity2 = new Entity("rr_v2banktransaction");
						entity2.KeyAttributes["rr_keystring"] = item.KeyString;
						entity2["rr_amount"] = new Money(item.Amount);
						entity2["rr_date"] = item.Date;
						entity2["rr_description"] = item.Description;
						entity2["rr_source"] = new OptionSetValue(value);
						UpsertRequest request = new UpsertRequest
						{
							Target = entity2
						};
						UpsertResponse upsertResponse = (UpsertResponse)organizationService.Execute(request);
						string arg = (upsertResponse.RecordCreated ? "Created" : "Updated");
						tracingService.Trace($"{arg} transaction: {item.KeyString} -> {upsertResponse.Target.Id}");
					}
					catch (Exception ex2)
					{
						tracingService.Trace($"Error upserting transaction {item.Id}: {ex2.Message}");
						throw new InvalidPluginExecutionException("Could not import a bank transaction.", ex2);
					}
				}
				tracingService.Trace($"Completed processing {list.Count} bank transactions.");
			}
			else
			{
				tracingService.Trace("No text content to parse for bank transactions.");
			}
		}
		catch (Exception ex3)
		{
			tracingService.Trace("Error parsing bank transactions: " + ex3.Message);
			throw new InvalidPluginExecutionException("Could not process the bank transaction file.", ex3);
		}
	}
}
