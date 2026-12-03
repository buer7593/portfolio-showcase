const RELEASE_CORRECTION_SUFFIX = "-log-correction";

function releaseCorrectionTargetKey(entry) {
  const releaseKey = String(entry?.releaseKey || "").trim();
  if (!releaseKey.endsWith(RELEASE_CORRECTION_SUFFIX)) return null;
  const targetKey = releaseKey.slice(0, -RELEASE_CORRECTION_SUFFIX.length);
  return targetKey || null;
}

function buildReleaseDisplayEntries(entries = []) {
  const normalizedEntries = Array.isArray(entries) ? entries.filter(Boolean) : [];
  const entriesByKey = new Map(
    normalizedEntries
      .map((entry) => [String(entry.releaseKey || "").trim(), entry])
      .filter(([releaseKey]) => releaseKey)
  );
  const correctionByTargetKey = new Map();

  for (const entry of normalizedEntries) {
    const targetKey = releaseCorrectionTargetKey(entry);
    if (targetKey && entriesByKey.has(targetKey) && !correctionByTargetKey.has(targetKey)) {
      correctionByTargetKey.set(targetKey, entry);
    }
  }

  return normalizedEntries.flatMap((entry) => {
    const releaseKey = String(entry.releaseKey || "").trim();
    const correctionTargetKey = releaseCorrectionTargetKey(entry);
    if (correctionTargetKey) {
      return [{
        entry,
        original: entriesByKey.get(correctionTargetKey) || null,
        corrected: entriesByKey.has(correctionTargetKey)
      }];
    }
    if (correctionByTargetKey.has(releaseKey)) return [];
    return [{ entry, original: null, corrected: false }];
  });
}

function buildUpdateLogDisplayEntries(entries = []) {
  const normalizedEntries = Array.isArray(entries) ? entries.filter(Boolean) : [];
  const productionEntries = normalizedEntries.filter((entry) => entry.kind === "production");
  const productionDisplay = new Map(
    buildReleaseDisplayEntries(productionEntries).map((item) => [
      updateLogIdentity(item.entry),
      item
    ])
  );

  return normalizedEntries.flatMap((entry) => {
    if (entry.kind !== "production") {
      return [{ entry, original: null, corrected: false }];
    }
    const displayed = productionDisplay.get(updateLogIdentity(entry));
    return displayed ? [displayed] : [];
  });
}

function updateLogIdentity(entry) {
  return `${entry?.kind || "production"}:${entry?.sourceId ?? entry?.id ?? ""}:${entry?.releaseKey || ""}`;
}

export {
  RELEASE_CORRECTION_SUFFIX,
  buildReleaseDisplayEntries,
  buildUpdateLogDisplayEntries,
  releaseCorrectionTargetKey
};
