using System;
using System.IO;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;

internal static class FileColumnDownloader
{
	public static byte[] Download(IOrganizationService service, string entityLogicalName, Guid entityId, string fileAttributeLogicalName)
	{
		if (service == null)
		{
			throw new ArgumentNullException("service");
		}
		if (entityId == Guid.Empty)
		{
			throw new ArgumentException("entityId is empty.");
		}
		InitializeFileBlocksDownloadResponse initializeFileBlocksDownloadResponse = (InitializeFileBlocksDownloadResponse)service.Execute(new InitializeFileBlocksDownloadRequest
		{
			Target = new EntityReference(entityLogicalName, entityId),
			FileAttributeName = fileAttributeLogicalName
		});
		if (initializeFileBlocksDownloadResponse == null || string.IsNullOrEmpty(initializeFileBlocksDownloadResponse.FileContinuationToken))
		{
			throw new InvalidPluginExecutionException("InitializeFileBlocksDownload returned an empty token.");
		}
		string fileContinuationToken = initializeFileBlocksDownloadResponse.FileContinuationToken;
		long fileSizeInBytes = initializeFileBlocksDownloadResponse.FileSizeInBytes;
		bool isChunkingSupported = initializeFileBlocksDownloadResponse.IsChunkingSupported;
		if (fileSizeInBytes <= 0)
		{
			return new byte[0];
		}
		if (!isChunkingSupported)
		{
			DownloadBlockResponse downloadBlockResponse = (DownloadBlockResponse)service.Execute(new DownloadBlockRequest
			{
				FileContinuationToken = fileContinuationToken,
				Offset = 0L,
				BlockLength = fileSizeInBytes
			});
			if (downloadBlockResponse == null || downloadBlockResponse.Data == null)
			{
				return new byte[0];
			}
			return downloadBlockResponse.Data;
		}
		long num = 0L;
		using MemoryStream memoryStream = new MemoryStream((int)Math.Min(fileSizeInBytes, 2147483647L));
		long num2;
		for (; num < fileSizeInBytes; num += num2)
		{
			long val = fileSizeInBytes - num;
			num2 = Math.Min(4194304L, val);
			DownloadBlockResponse downloadBlockResponse2 = (DownloadBlockResponse)service.Execute(new DownloadBlockRequest
			{
				FileContinuationToken = fileContinuationToken,
				Offset = num,
				BlockLength = num2
			});
			if (downloadBlockResponse2 == null || downloadBlockResponse2.Data == null || downloadBlockResponse2.Data.Length == 0)
			{
				break;
			}
			memoryStream.Write(downloadBlockResponse2.Data, 0, downloadBlockResponse2.Data.Length);
		}
		return memoryStream.ToArray();
	}
}
