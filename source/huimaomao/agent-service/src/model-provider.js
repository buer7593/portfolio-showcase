import Ajv from "ajv";
import { createHash } from "node:crypto";
import { AgentCoreClient } from "./agent-core-client.js";
import { HttpError } from "./errors.js";
import { normalizeTokenUsage } from "./token-ledger.js";
import { DEFAULT_MODEL_LIMITS } from "./config.js";

const PLAN_SCHEMA = {
  type: "object",
  properties: {
    intent: { type: "string", enum: ["answer", "execute", "clarify"] },
    summary: { type: "string", minLength: 1, maxLength: 4_000 },
    steps: {
      type: "array",
      minItems: 1,
      maxItems: 20,
      items: {
        type: "object",
        properties: {
          title: { type: "string", minLength: 1, maxLength: 500 },
          toolName: { type: "string", minLength: 1, maxLength: 200 },
          toolVersion: { type: "string", minLength: 1, maxLength: 20 },
          arguments: { type: "object" },
          expectedState: { type: "object" },
        },
        required: ["title"],
        additionalProperties: false,
      },
    },
  },
  required: ["intent", "summary", "steps"],
  additionalProperties: false,
};

const TOOL_CALLING_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    intent: { type: "string", enum: ["answer", "execute", "clarify"] },
    summary: { type: "string", minLength: 1, maxLength: 4_000 },
    steps: {
      type: "array",
      minItems: 1,
      maxItems: 20,
      items: {
        type: "object",
        properties: {
          title: { type: "string", minLength: 1, maxLength: 500 },
        },
        required: ["title"],
        additionalProperties: false,
      },
    },
  },
  required: ["intent", "summary", "steps"],
  additionalProperties: false,
};

function parseScopedContext(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return { summary: String(value).slice(0, 20_000) };
  }
}

export class ModelProvider {
  constructor({
    config,
    toolRegistry,
    fetchImplementation = fetch,
    agentCoreClient = null,
    store = null,
  }) {
    this.config = config;
    this.toolRegistry = toolRegistry;
    this.fetch = fetchImplementation;
    this.store = store;
    this.agentCoreClient =
      agentCoreClient ||
      (config.agentCoreEnabled
        ? new AgentCoreClient({ config, fetchImplementation })
        : null);
    this.lastCoreMode = config.agentCoreEnabled ? "pending" : "disabled";
    this.validatePlan = new Ajv({ allErrors: true, strict: true }).compile(
      PLAN_SCHEMA,
    );
  }

  isConfigured() {
    return Boolean(this.config.modelApiKey);
  }

  catalog() {
    const records = [
      {
        id: "auto",
        label: "智能匹配",
        description: "根据任务复杂度自动选择绘猫猫模型",
        mode: "auto",
        available: this.isConfigured(),
      },
      {
        id: this.config.complexModel,
        label: "深度创作",
        description: "适合完整策划、多步骤执行与复杂创作",
        mode: "complex",
        reasoningEffort: this.config.complexReasoningEffort,
        available: this.isConfigured(),
      },
      {
        id: this.config.routineModel,
        label: "快速创作",
        description: "适合问答、整理与轻量创作任务",
        mode: "routine",
        reasoningEffort: this.config.routineReasoningEffort,
        available: this.isConfigured(),
      },
    ];
    return records.filter((record, index) => (
      records.findIndex((candidate) => candidate.id === record.id) === index
    ));
  }

  resolveModel(agentModelId, isComplex = true) {
    const requested = String(agentModelId || "auto").trim();
    if (!requested || requested === "auto") {
      return isComplex ? this.config.complexModel : this.config.routineModel;
    }
    if (![this.config.complexModel, this.config.routineModel].includes(requested)) {
      throw new HttpError(
        422,
        "agent_model_not_allowed",
        "Selected Agent model is not available",
      );
    }
    return requested;
  }

  async storeToolResult({ owner, role, runId, toolCallId, value }) {
    if (!this.config.agentCoreEnabled || !this.agentCoreClient) return null;
    return this.agentCoreClient.storeToolResult({
      owner,
      role,
      runId,
      toolCallId,
      value,
    });
  }

  async createPlan({
    owner = "agent-core",
    goal,
    role,
    isComplex = true,
    allowedTools = null,
    skillInstructions = "",
    memorySummary = "",
    runId = "",
    conversationId = "",
    projectId = "",
    projectVersion = "",
    agentModelId = "",
    signal,
  }) {
    if (!this.isConfigured()) {
      throw new HttpError(
        503,
        "model_not_configured",
        "Agent model is not configured",
      );
    }
    const model = this.resolveModel(agentModelId, isComplex);
    const reasoningEffort = model === this.config.complexModel
      ? this.config.complexReasoningEffort
      : this.config.routineReasoningEffort;
    const selectedTools = this.toolRegistry.selectForGoal(
      goal,
      role,
      15,
      allowedTools,
      projectId,
    );
    const confirmationTools = selectedTools
      .filter((tool) => tool.requiresConfirmation)
      .map((tool) => tool.name);
    if (confirmationTools.length) {
      skillInstructions =
        `Runtime approval protocol for ${confirmationTools.join(", ")}: ` +
        "calling one of these tools proposes its exact arguments and displays an approval card; " +
        "the runtime pauses before dispatch and executes only after the owner confirms. " +
        "When the user requests a change, call the appropriate tool to propose approval instead of ending with a prose request for confirmation. " +
        "A chat reply is not an approval. Never claim a proposal has executed before a verified tool result. " +
        "Ask for clarification when essential arguments are missing, and preserve all permission, budget and paid-tool restrictions.\n" +
        skillInstructions;
    }
    if(projectId)skillInstructions += ` Current projectId is ${JSON.stringify(projectId)}. Project image work must use mandrama.image.*; never image.generate or personal history. Read capabilities/status, create an authoritative estimate, then use its exact normalized request, revision, estimate SHA, amount and currency for approval. Never invent a price or estimate. Resume only the exact not_submitted attempt IDs after new approval; reconcile existing receipts without resubmitting. A persisted pending submission is not a generated image. unresolvedAttemptIds means the whole batch is incomplete.`;
    if(projectId&&selectedTools.some(t=>t.name==='mandrama.fusion.shot.compile_dry_run'))skillInstructions+=' Reuse the existing fusion planning/shot compilation tools when planning shot edits. They are read-only and do not save a storyboard or generate media. To apply an existing-shot compilation, propose mandrama.storyboard.update with patchMode=merge, the returned storyboardDraft and current project revision; preserve unrelated shots and existing asset IDs. Wait for the owner approval card. For existing video assets reuse mandrama.video.reference/select and mandrama.delivery.render/status; never generate replacement media unless explicitly requested and separately approved.';
    let body;
    let corePrepared = false;
    let scopedContext = memorySummary;
    if (this.config.agentCoreEnabled && this.agentCoreClient) {
      try {
        if (runId && conversationId) {
          await this.agentCoreClient.ensureConversation({
            owner,
            role,
            conversationId,
            projectId,
            projectVersion,
            signal,
          });
          await this.agentCoreClient.appendMessage({
            owner,
            role,
            conversationId,
            messageId: `run:${runId}:user`,
            messageRole: "user",
            content: goal,
            signal,
          });
          const built = await this.agentCoreClient.buildContext({
            owner,
            role,
            conversationId,
            projectId,
            projectVersion,
            recentLimit: 10,
            memoryLimit: 30,
            signal,
          });
          scopedContext = JSON.stringify({
            legacyProjectMemory: memorySummary || "",
            kernel: built.context || {},
          });
        }
        if (
          runId &&
          conversationId &&
          typeof this.agentCoreClient.startLoop === "function"
        ) {
          const started = await this.agentCoreClient.startLoop({
            owner,
            role,
            runId,
            conversationId,
            goal,
            model,
            reasoningEffort,
            tools: selectedTools,
            scopedContext: parseScopedContext(scopedContext),
            skillInstructions,
            signal,
          });
          const advanced = await this.advanceKernelLoop({
            owner,
            role,
            loop: started.loop,
            signal,
          });
          this.lastCoreMode = "active_loop";
          return {
            ...this.loopToPlan(advanced.loop),
            model,
            mode: `${this.config.modelMode}+python_loop`,
          };
        }
        const prepared = await this.agentCoreClient.preparePlan({
          owner,
          role,
          goal,
          model,
          reasoningEffort,
          modelMode: this.config.modelMode,
          tools: selectedTools,
          skillInstructions,
          memorySummary: scopedContext,
          signal,
        });
        body = prepared.request;
        corePrepared = true;
        this.lastCoreMode = "active";
      } catch (error) {
        this.lastCoreMode = "fallback";
        if (error.modelRequestAttempted) throw error;
        if (!this.config.agentCoreFallbackEnabled) throw error;
      }
    }
    body ||= this.buildRequest({
      goal,
      role,
      model,
      reasoningEffort,
      allowedTools,
      skillInstructions,
      memorySummary,
      selectedTools,
      projectId,
    });
    const result = await this.requestModel(body, signal, { owner, runId, phase: "plan" });
    let plan;
    if (corePrepared) {
      try {
        const finalized = await this.agentCoreClient.finalizePlan({
          owner,
          role,
          result,
          knownTools: selectedTools.map((tool) => tool.name),
          signal,
        });
        plan = finalized.plan;
        if (runId && conversationId) {
          await this.agentCoreClient.appendMessage({
            owner,
            role,
            conversationId,
            messageId: `run:${runId}:assistant:plan`,
            messageRole: "assistant",
            content: plan.summary,
            signal,
          });
        }
      } catch (error) {
        this.lastCoreMode = "fallback";
        if (!this.config.agentCoreFallbackEnabled) throw error;
      }
    }
    plan ||= this.normalizePlan(this.parsePlan(result));
    if (!this.validatePlan(plan)) {
      throw new HttpError(
        502,
        "invalid_model_plan",
        "Model returned an invalid plan",
        this.validatePlan.errors,
      );
    }
    return {
      plan,
      model,
      mode: corePrepared && this.lastCoreMode === "active"
        ? `${this.config.modelMode}+python_core`
        : this.config.modelMode,
    };
  }

  async continueLoop({ owner, role, runId, results, signal }) {
    if (!this.config.agentCoreEnabled || !this.agentCoreClient) return null;
    let current = await this.agentCoreClient.getLoop({
      owner,
      role,
      runId,
      signal,
    });
    let loop = current.loop;
    if (loop.status === "awaiting_tools") {
      const resultIds = new Set(results.map((item) => item.callId));
      const pendingIds = new Set(loop.pendingCalls.map((item) => item.id));
      const isCurrentBatch =
        resultIds.size === pendingIds.size &&
        [...resultIds].every((id) => pendingIds.has(id));
      if (isCurrentBatch) {
        current = await this.agentCoreClient.submitLoopToolResults({
          owner,
          role,
          runId,
          results,
          signal,
        });
        loop = current.loop;
      } else {
        return {
          ...this.loopToPlan(loop),
          model: loop.model || this.config.complexModel,
          mode: `${this.config.modelMode}+python_loop`,
        };
      }
    }
    if (loop.status === "awaiting_model") {
      current = await this.advanceKernelLoop({ owner, role, loop, signal });
      loop = current.loop;
    }
    return {
      ...this.loopToPlan(loop),
      model: loop.model || this.config.complexModel,
      mode: `${this.config.modelMode}+python_loop`,
    };
  }

  async cancelLoop({ owner, role, runId }) {
    if (!this.config.agentCoreEnabled || !this.agentCoreClient || !runId) return;
    try {
      await this.agentCoreClient.cancelLoop({ owner, role, runId });
    } catch {
      // The Node run state remains authoritative when the kernel is unavailable.
    }
  }

  async advanceKernelLoop({ owner, role, loop, signal }) {
    if (!loop?.modelRequest) {
      throw new HttpError(
        502,
        "invalid_loop_request",
        "Agent loop returned no model request",
      );
    }
    const result = await this.requestModel(loop.modelRequest, signal, { owner, runId: loop.id, phase: `loop-${loop.iteration}` });
    try {
      return await this.agentCoreClient.advanceLoop({ owner, role, runId: loop.id, result, signal });
    } catch (error) {
      error.modelRequestAttempted = true;
      throw error;
    }
  }

  loopToPlan(loop) {
    if (loop.status === "awaiting_tools") {
      return {
        plan: {
          intent: "execute",
          summary: `绘猫猫正在执行第 ${loop.iteration} 轮工具操作`,
          steps: loop.pendingCalls.map((call, index) => ({
            title: `执行 ${call.name}`,
            toolName: call.name,
            toolVersion: call.version,
            arguments: call.arguments,
            expectedState: {
              verifiedByToolResult: true,
              kernelCallId: call.id,
              kernelIteration: loop.iteration,
              ordinal: index + 1,
            },
          })),
        },
        loopStatus: loop.status,
        finalText: "",
      };
    }
    if (loop.status === "completed") {
      const finalText = String(loop.finalText || "").trim();
      if (!finalText) {
        throw new HttpError(
          502,
          "empty_loop_final",
          "Agent loop returned no final answer",
        );
      }
      return {
        plan: {
          intent: "answer",
          summary: finalText.slice(0, 4_000),
          steps: [
            {
              title: "整理并返回已验证结果",
              expectedState: { kernelLoopTerminal: true, finalText },
            },
          ],
        },
        loopStatus: loop.status,
        finalText,
      };
    }
    throw new HttpError(
      502,
      "invalid_loop_state",
      `Unsupported Agent loop state: ${loop.status}`,
    );
  }

  async requestModel(body, signal, context = {}) {
    signal?.throwIfAborted();
    const persisted = typeof this.store?.reserveModelCall === "function";
    if (persisted && (!context.owner || !context.runId)) throw new HttpError(400, "model_run_required", "模型请求必须绑定当前运行");
    const limits = persisted ? this.store.getModelLimits(context.owner, context.runId) : (this.config.modelLimits || DEFAULT_MODEL_LIMITS);
    for (const key of ["max_completion_tokens", "max_tokens"]) {
      if (body[key] != null && (!Number.isSafeInteger(body[key]) || body[key] < 1)) throw new HttpError(422, "model_output_limit_invalid", "模型输出上限必须为正整数");
    }
    const caps = [limits.maxOutputTokens, body.max_completion_tokens, body.max_tokens].filter(Number.isSafeInteger);
    const request = { ...body, max_completion_tokens: Math.min(...caps) };
    delete request.max_tokens;
    const encoded = JSON.stringify(request);
    if (Buffer.byteLength(encoded, "utf8") > limits.maxInputBytes) throw new HttpError(413, "model_input_limit_reached", "模型请求超出本次运行的输入上限；未发起请求");
    if (persisted) this.store.reserveModelCall(context.owner, context.runId);
    let response, result;
    try {
      response = await this.fetch(
        new URL("chat/completions", `${this.config.modelBaseUrl}/`),
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.config.modelApiKey}`,
            "content-type": "application/json",
          },
          body: encoded,
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(90_000)])
            : AbortSignal.timeout(90_000),
        },
      );
      result = await response.json();
    } catch {
      const error = new HttpError(502, "model_result_unknown", "模型请求已发出但结果未核对；不会自动重投，请保留原运行记录");
      error.modelRequestAttempted = true;
      error.retryable = false;
      throw error;
    }
    if (!response.ok) {
      const error = new HttpError(
        502,
        "model_request_failed",
        "Agent model request failed",
        { status: response.status },
      );
      error.modelRequestAttempted = true;
      error.retryable = false;
      throw error;
    }
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      const error = new HttpError(502, "invalid_model_response", "模型已响应但结果无效；不会自动重投");
      error.modelRequestAttempted = true;
      throw error;
    }
    try {
      this.persistUsage(result, request, context);
      const completionTokens = result.usage?.completion_tokens ?? result.usage?.output_tokens;
      if (Number.isFinite(completionTokens) && completionTokens > request.max_completion_tokens) {
        throw new HttpError(502, "model_output_limit_ignored", "模型返回的用量超过本次输出上限；已停止继续请求");
      }
    } catch (error) {
      error.modelRequestAttempted = true;
      throw error;
    }
    return result;
  }

  persistUsage(result, body, { owner = "", runId = "", phase = "model" } = {}) {
    if (!this.store || !owner || !result?.usage) return;
    const record = normalizeTokenUsage({
      provider: new URL(this.config.modelBaseUrl).hostname,
      model: result.model || body.model,
      usage: result.usage,
    });
    const responseKey = String(result.id || createHash("sha256").update(JSON.stringify(result.usage)).digest("hex"));
    this.store.recordTokenUsage({
      id: createHash("sha256").update(`${owner}\u0000${runId}\u0000${phase}\u0000${responseKey}`).digest("hex"),
      owner, runId, ...record,
    });
  }

  buildRequest({
    goal,
    role,
    model,
    reasoningEffort,
    allowedTools = null,
    skillInstructions = "",
    memorySummary = "",
    selectedTools = null,
    projectId = '',
  }) {
    const tools =
      selectedTools ||
      this.toolRegistry.selectForGoal(goal, role, 15, allowedTools, projectId);
    const toolCatalog = tools.map((tool) => tool.name).join(", ");
    const base = {
      model,
      reasoning_effort: reasoningEffort,
      messages: [
        {
          role: "system",
          content:
            "First classify the request as answer, execute, or clarify and return it as intent. " +
            `Create a safe execution plan using only these tools when needed: ${toolCatalog}. ` +
            "Never claim tool success before a verified tool result." +
            (skillInstructions
              ? ` Follow this versioned Skill method: ${skillInstructions}`
              : "") +
            (memorySummary
              ? ` Use only this owner- and project-scoped memory as context: ${memorySummary}`
              : ""),
        },
        { role: "user", content: goal },
      ],
      temperature: 0,
    };
    if (this.config.modelMode === "tool_calling") {
      return {
        ...base,
        tools: tools.map((tool) => ({
          type: "function",
          function: {
            name: this.toProviderToolName(tool.name),
            description: `${tool.name}: ${tool.riskLevel} tool, version ${tool.version}`,
            parameters: tool.inputSchema,
          },
        })),
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "agent_plan",
            strict: true,
            schema: TOOL_CALLING_RESPONSE_SCHEMA,
          },
        },
      };
    }
    return {
      ...base,
      response_format: {
        type: "json_schema",
        json_schema: { name: "agent_plan", strict: true, schema: PLAN_SCHEMA },
      },
    };
  }

  parsePlan(result) {
    const message = result?.choices?.[0]?.message;
    if (Array.isArray(message?.tool_calls) && message.tool_calls.length > 0) {
      return {
        intent: "execute",
        summary:
          typeof message.content === "string" && message.content
            ? message.content
            : "执行已选择的工具",
        steps: message.tool_calls.map((call, index) => ({
          title: `执行 ${this.fromProviderToolName(call.function?.name)}`,
          toolName: this.fromProviderToolName(call.function?.name),
          toolVersion: "1",
          arguments: this.parseToolArguments(call.function?.arguments),
          expectedState: { verifiedByToolResult: true, ordinal: index + 1 },
        })),
      };
    }
    if (message?.content && typeof message.content === "object") {
      return message.content;
    }
    if (typeof message?.content === "string") {
      try {
        return JSON.parse(message.content);
      } catch {
        throw new HttpError(502, "invalid_model_json", "Model returned invalid JSON");
      }
    }
    throw new HttpError(502, "empty_model_response", "Model returned no plan");
  }

  normalizePlan(plan) {
    if (!plan || typeof plan !== "object") return plan;
    const steps = Array.isArray(plan.steps) ? plan.steps : [];
    const hasTool = steps.some((step) => Boolean(step?.toolName));
    return {
      ...plan,
      intent:
        plan.intent ||
        (hasTool ? "execute" : steps.length > 0 ? "answer" : "clarify"),
    };
  }

  toProviderToolName(toolName) {
    return `grsai_${toolName.replaceAll("_", "_u_").replaceAll(".", "_d_")}`;
  }

  fromProviderToolName(providerName) {
    if (typeof providerName !== "string" || !providerName.startsWith("grsai_")) {
      throw new HttpError(502, "unknown_model_tool", "Model selected an unknown tool");
    }
    const toolName = providerName.slice(6).replaceAll("_d_", ".").replaceAll("_u_", "_");
    this.toolRegistry.get(toolName);
    return toolName;
  }

  parseToolArguments(argumentsValue) {
    if (typeof argumentsValue === "object" && argumentsValue) return argumentsValue;
    try {
      return JSON.parse(argumentsValue || "{}");
    } catch {
      throw new HttpError(
        502,
        "invalid_model_tool_arguments",
        "Model returned invalid tool arguments",
      );
    }
  }
}
