using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace RandomRockersV2Plugin;

public class TransactionParser
{
	public List<UnifiedTransaction> ParseBankFileContent(string bankFileContent)
	{
		if (string.IsNullOrWhiteSpace(bankFileContent))
		{
			throw new ArgumentException("Bank file content cannot be null or empty", "bankFileContent");
		}
		return DetectFileType(bankFileContent) switch
		{
			BankFileType.Credit => ParseCreditContent(bankFileContent),
			BankFileType.Checking => ParseCheckingContent(bankFileContent),
			_ => throw new NotSupportedException("Unable to determine file type from content"),
		};
	}

	private List<UnifiedTransaction> ParseCreditContent(string content)
	{
		List<UnifiedTransaction> list = new List<UnifiedTransaction>();
		string[] array = content.Split(new char[2] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
		for (int i = 1; i < array.Length; i++)
		{
			string text = array[i];
			if (!string.IsNullOrWhiteSpace(text))
			{
				string[] array2 = ParseCsvLine(text);
				if (array2.Length >= 5)
				{
					UnifiedTransaction unifiedTransaction = new UnifiedTransaction();
					unifiedTransaction.Date = DateTime.ParseExact(array2[0], "MM/dd/yyyy", CultureInfo.InvariantCulture).Date;
					unifiedTransaction.Description = (array2[2].Trim('"') + " " + array2[3].Trim('"')).Trim();
					unifiedTransaction.Amount = decimal.Parse(array2[4]);
					unifiedTransaction.Source = "Credit";
					UnifiedTransaction unifiedTransaction2 = unifiedTransaction;
					unifiedTransaction2.KeyString = GenerateKeyString(unifiedTransaction2);
					unifiedTransaction2.Id = GenerateGuid(unifiedTransaction2.KeyString);
					list.Add(unifiedTransaction2);
				}
			}
		}
		return list;
	}

	private List<UnifiedTransaction> ParseCheckingContent(string content)
	{
		List<UnifiedTransaction> list = new List<UnifiedTransaction>();
		string[] array = content.Split(new char[2] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
		int num = -1;
		for (int i = 0; i < array.Length; i++)
		{
			if (array[i].StartsWith("Date,Description,Amount,Running Bal."))
			{
				num = i + 1;
				break;
			}
		}
		if (num == -1)
		{
			return list;
		}
		for (int j = num; j < array.Length; j++)
		{
			string text = array[j];
			if (!string.IsNullOrWhiteSpace(text))
			{
				string[] array2 = ParseCsvLine(text);
				if (array2.Length >= 4 && !array2[1].Contains("Beginning balance") && !string.IsNullOrWhiteSpace(array2[2]) && !(array2[2] == "\"\""))
				{
					UnifiedTransaction unifiedTransaction = new UnifiedTransaction();
					unifiedTransaction.Date = DateTime.ParseExact(array2[0], "MM/dd/yyyy", CultureInfo.InvariantCulture).Date;
					unifiedTransaction.Description = array2[1].Trim('"');
					unifiedTransaction.Amount = ParseAmount(array2[2]);
					unifiedTransaction.Source = "Checking";
					UnifiedTransaction unifiedTransaction2 = unifiedTransaction;
					unifiedTransaction2.KeyString = GenerateKeyString(unifiedTransaction2);
					unifiedTransaction2.Id = GenerateGuid(unifiedTransaction2.KeyString);
					list.Add(unifiedTransaction2);
				}
			}
		}
		return list;
	}

	private string[] ParseCsvLine(string line)
	{
		List<string> list = new List<string>();
		StringBuilder stringBuilder = new StringBuilder();
		bool flag = false;
		foreach (char c in line)
		{
			switch (c)
			{
			case '"':
				flag = !flag;
				stringBuilder.Append(c);
				continue;
			case ',':
				if (!flag)
				{
					list.Add(stringBuilder.ToString());
					stringBuilder.Clear();
					continue;
				}
				break;
			}
			stringBuilder.Append(c);
		}
		list.Add(stringBuilder.ToString());
		return list.ToArray();
	}

	private decimal ParseAmount(string amountStr)
	{
		amountStr = amountStr.Trim('"').Replace(",", "");
		return decimal.Parse(amountStr, CultureInfo.InvariantCulture);
	}

	private string GenerateKeyString(UnifiedTransaction transaction)
	{
		string text = transaction.Source.ToUpperInvariant();
		string text2 = transaction.Date.ToString("yyyy-MM-dd");
		string text3 = transaction.Description.ToUpperInvariant().Trim();
		string text4 = transaction.Amount.ToString("F2", CultureInfo.InvariantCulture);
		return text + "|" + text2 + "|" + text3 + "|" + text4;
	}

	private Guid GenerateGuid(string keyString)
	{
		using MD5 mD = MD5.Create();
		return new Guid(mD.ComputeHash(Encoding.UTF8.GetBytes(keyString)));
	}

	private BankFileType DetectFileType(string content)
	{
		string[] array = content.Split(new char[2] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
		if (array.Length == 0)
		{
			return BankFileType.Unknown;
		}
		if (array[0].StartsWith("Posted Date,Reference Number,Payee,Address,Amount"))
		{
			return BankFileType.Credit;
		}
		string[] array2 = array;
		for (int i = 0; i < array2.Length; i++)
		{
			if (array2[i].StartsWith("Date,Description,Amount,Running Bal."))
			{
				return BankFileType.Checking;
			}
		}
		if (array.Length > 1)
		{
			string line = array[1];
			string[] array3 = ParseCsvLine(line);
			if (array3.Length >= 5 && DateTime.TryParseExact(array3[0], "MM/dd/yyyy", CultureInfo.InvariantCulture, DateTimeStyles.None, out var _) && array3[1].Length > 10 && array3[1].All((char c) => char.IsDigit(c)))
			{
				return BankFileType.Credit;
			}
		}
		return BankFileType.Unknown;
	}
}
