using System;

namespace RandomRockersV2Plugin;

public class UnifiedTransaction
{
	public decimal Amount { get; set; }

	public DateTime Date { get; set; }

	public string Description { get; set; }

	public string Source { get; set; }

	public string KeyString { get; set; }

	public Guid Id { get; set; }
}
