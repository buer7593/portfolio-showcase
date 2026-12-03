const REFERENCE_DEPENDENT_PROMPT_PATTERN = /参考|保持|不要改变|基于|这个角色|这张图|原图|姿势|全身|复刻|还原/;

export function nextReferencesForPayload(currentReferences = [], payload = {}) {
  const incoming = Array.isArray(payload.images) ? payload.images.filter(Boolean) : [];
  if (incoming.length) return [...incoming];
  return Array.isArray(currentReferences) ? [...currentReferences] : [];
}

export function referencePromptNeedsConfirmation({ prompt = "", references = [] } = {}) {
  if (Array.isArray(references) && references.length > 0) return false;
  return REFERENCE_DEPENDENT_PROMPT_PATTERN.test(String(prompt || ""));
}
