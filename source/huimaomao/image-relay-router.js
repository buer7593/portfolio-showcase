const LOGICAL_MODEL_ALIASES = new Map([
  ["nano-banana-pro", "nano_banana_pro"],
  ["nano-banana-pro-4k-vip", "nano_banana_pro"],
  ["nano-banana-2", "nano_banana_2"],
  ["nano-banana-2-4k-cl", "nano_banana_2"],
  ["gemini-nano-banana-2.1", "nano_banana_2"],
  ["gemini-nano-banana-2.1-ext", "nano_banana_2"],
  ["gpt-image-2", "gpt_image_2"],
  ["gpt-image-2-vip", "gpt_image_2"]
]);

export function logicalImageRelayModel(value) {
  return LOGICAL_MODEL_ALIASES.get(String(value || "").trim().toLowerCase()) || "";
}

function relayError(code, message, statusCode = 409) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function routeModelId(route) {
  return String(route?.modelId || route?.logicalModel || "").trim();
}

function routeProfileId(route) {
  return String(route?.profileId || route?.primaryProfileId || route?.currentProfileId || "").trim();
}

function appliedProfileRevision(profile) {
  return Number(profile?.activeRevision || profile?.appliedRevision || profile?.revision || 0);
}

function sanitizedFailureReason(error) {
  const code = String(error?.code || "IMAGE_RELAY_UPSTREAM_FAILED").replace(/[^A-Z0-9_]/gi, "").slice(0, 80);
  return code || "IMAGE_RELAY_UPSTREAM_FAILED";
}

export function createImageRelayRouter({ store, adapters = {}, logger = console } = {}) {
  if (!store) throw new TypeError("image relay store is required");

  async function resolveRoute(modelId) {
    const routes = await store.getRoutes();
    const route = routes.find((item) => routeModelId(item) === modelId);
    if (!route) throw relayError("IMAGE_RELAY_ROUTE_MISSING", `未配置 ${modelId} 的当前中转站`, 503);
    const profileId = routeProfileId(route);
    if (!profileId) throw relayError("IMAGE_RELAY_ROUTE_MISSING", `未配置 ${modelId} 的当前中转站`, 503);
    const profile = store.resolveProfileRevision
      ? await store.resolveProfileRevision(profileId)
      : await store.getProfile(profileId, { includeSecrets: true });
    if (!profile || profile.archivedAt || profile.enabled === false) {
      throw relayError("IMAGE_RELAY_PROFILE_NOT_READY", "当前中转站未启用或不存在", 503);
    }
    const revision = appliedProfileRevision(profile);
    if (!revision) throw relayError("IMAGE_RELAY_PROFILE_NOT_APPLIED", "当前中转站没有已应用修订", 503);
    const adapter = adapters[profile.protocolId];
    if (!adapter?.generate) throw relayError("IMAGE_RELAY_PROTOCOL_UNAVAILABLE", "当前中转站协议不可用", 503);
    return { route, profile, adapter, profileId, revision };
  }

  async function generate(payload, { actor = "system" } = {}) {
    const modelId = logicalImageRelayModel(payload?.model);
    if (!modelId) throw relayError("IMAGE_RELAY_MODEL_UNSUPPORTED", "当前模型不支持中转站路由", 400);
    const resolved = await resolveRoute(modelId);
    const providerModel = String(resolved.profile.modelMap?.[modelId] || "").trim();
    if (!providerModel) {
      throw relayError("IMAGE_RELAY_MODEL_MAPPING_MISSING", `当前中转站未配置 ${modelId} 的上游模型名`, 503);
    }
    try {
      const result = await resolved.adapter.generate({
        payload,
        profile: resolved.profile,
        logicalModel: modelId,
        providerModel
      });
      const taskId = String(result?.data?.id || result?.id || "").trim();
      if (taskId) {
        await store.bindTask(taskId, modelId, {
          profileId: resolved.profileId,
          profileRevision: resolved.revision,
          routeRevision: Number(resolved.route.revision || 0),
          actor
        });
      }
      return {
        ...result,
        relay: {
          profileId: resolved.profileId,
          profileRevision: resolved.revision,
          routeRevision: Number(resolved.route.revision || 0),
          logicalModel: modelId
        }
      };
    } catch (error) {
      logger?.warn?.(JSON.stringify({
        event: "image_relay_request_failed",
        logicalModel: modelId,
        profileId: resolved.profileId,
        reason: sanitizedFailureReason(error),
        automaticFallback: false
      }));
      throw error;
    }
  }

  async function result(taskId) {
    const binding = await store.getTaskBinding(taskId);
    if (!binding) throw relayError("IMAGE_RELAY_BINDING_MISSING", "未找到该任务的中转站绑定", 404);
    const profile = store.resolveProfileRevision
      ? await store.resolveProfileRevision(binding.profileId, Number(binding.profileRevision || 0))
      : await store.getProfile(binding.profileId, {
          includeSecrets: true,
          revision: Number(binding.profileRevision || 0)
        });
    if (!profile) throw relayError("IMAGE_RELAY_BOUND_PROFILE_MISSING", "任务绑定的中转站修订不存在", 503);
    const adapter = adapters[profile.protocolId];
    if (!adapter?.result) throw relayError("IMAGE_RELAY_RESULT_UNSUPPORTED", "该中转站不支持异步结果查询", 409);
    return adapter.result({ taskId, profile, binding, logicalModel: binding.modelId || binding.logicalModel });
  }

  return { generate, result, resolveRoute };
}
