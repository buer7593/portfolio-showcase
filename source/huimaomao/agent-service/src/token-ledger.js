const UNKNOWN = null;

function integerOrNull(value) {
  if (value === null || value === undefined || value === "") return UNKNOWN;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : UNKNOWN;
}

function normalizeTokenUsage({ provider, model, usage = {}, settledCost = null, currency = "CNY", occurredAt = new Date().toISOString() }) {
  const promptTokens = integerOrNull(usage.prompt_tokens ?? usage.input_tokens);
  const completionTokens = integerOrNull(usage.completion_tokens ?? usage.output_tokens);
  const totalTokens = integerOrNull(usage.total_tokens)
    ?? (promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null);
  const cacheReadTokens = integerOrNull(usage.prompt_tokens_details?.cached_tokens ?? usage.cache_read_tokens);
  const cacheWriteTokens = integerOrNull(usage.cache_write_tokens);
  const numericCost = settledCost === null || settledCost === undefined ? null : Number(settledCost);
  return Object.freeze({
    provider: String(provider || "unknown"), model: String(model || "unknown"), occurredAt,
    processing: { promptTokens, completionTokens, totalTokens },
    cache: { readTokens: cacheReadTokens, writeTokens: cacheWriteTokens, known: cacheReadTokens !== null || cacheWriteTokens !== null },
    settlement: { amount: Number.isFinite(numericCost) && numericCost >= 0 ? numericCost : null, currency: String(currency || "CNY") },
  });
}

function businessDate(occurredAt, timeZone = "Asia/Shanghai") {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(occurredAt));
  const pick = (type) => parts.find((part) => part.type === type)?.value;
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

function aggregateTokenUsage(records, timeZone = "Asia/Shanghai") {
  const groups = new Map();
  for (const record of records) {
    const key = `${businessDate(record.occurredAt, timeZone)}\u0000${record.provider}\u0000${record.model}\u0000${record.settlement.currency}`;
    const group = groups.get(key) || { date: businessDate(record.occurredAt, timeZone), provider: record.provider, model: record.model,
      promptTokens: 0, completionTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      cacheKnownRecords: 0, records: 0, settledAmount: 0, settlementKnownRecords: 0, currency: record.settlement.currency };
    group.records += 1;
    for (const [field, value] of [["promptTokens", record.processing.promptTokens], ["completionTokens", record.processing.completionTokens], ["totalTokens", record.processing.totalTokens]]) {
      if (value !== null) group[field] += value;
    }
    if (record.cache.known) { group.cacheKnownRecords += 1; group.cacheReadTokens += record.cache.readTokens || 0; group.cacheWriteTokens += record.cache.writeTokens || 0; }
    if (record.settlement.amount !== null) { group.settlementKnownRecords += 1; group.settledAmount += record.settlement.amount; }
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => `${a.date}${a.provider}${a.model}`.localeCompare(`${b.date}${b.provider}${b.model}`));
}

export { aggregateTokenUsage, businessDate, normalizeTokenUsage };
