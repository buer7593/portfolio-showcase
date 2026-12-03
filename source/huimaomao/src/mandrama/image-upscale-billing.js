import {quoteFeatureMedia} from '../../main-site-feature-billing.js';
import {featureError, featureHash} from '../../main-site-feature-schema.js';
import {workflowHash} from './video-workflow.js';

const FEATURE_ID = 'project-image-upscale';
const OPERATION = 'image_upscale';
const CURRENCY = 'CNY';
const MAGNIFICATIONS = [2, 4];
const ID = /^[A-Za-z0-9._:-]{1,160}$/;
const SHA = /^[a-f0-9]{64}$/;
const EXECUTOR_ID = /^tencent-ci-project-upscale:[a-f0-9]{40}$/;
const isId = value => typeof value === 'string' && ID.test(value);
const isSha = value => typeof value === 'string' && SHA.test(value);
const micros = value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000_000;
const unavailable = () => featureError('PROJECT_UPSCALE_BILLING_UNAVAILABLE', '缺少当前腾讯云超分账户报价或项目累计预算的核对证据', 503);
const mismatch = () => featureError('PROJECT_UPSCALE_BILLING_MISMATCH', '项目、原图、执行器、报价或预算凭证已变化，请核对原估价和操作', 409);

function tencentCapability(binding) {
  if (binding?.operation !== OPERATION || typeof binding.executorId !== 'string' || !EXECUTOR_ID.test(binding.executorId)
    || !Number.isSafeInteger(binding.revision) || binding.revision < 1) return null;
  return {id: FEATURE_ID, providerId: 'tencent-ci', connectionId: binding.executorId,
    providerRevision: binding.revision, model: 'AISuperResolution', operation: OPERATION};
}

function accountPrice(config, capability, magnify, at) {
  if (!capability || !MAGNIFICATIONS.includes(magnify) || !Number.isFinite(at)) return null;
  const candidates = config.rates.filter(rate => rate?.providerId === capability.providerId
    && rate.connectionId === capability.connectionId && rate.providerRevision === capability.providerRevision
    && rate.model === capability.model && rate.operation === OPERATION
    && (!rate.capabilityId || rate.capabilityId === capability.id));
  const explicit = candidates.filter(rate => rate.when && Object.keys(rate.when).length === 1 && rate.when.magnify === magnify);
  if (explicit.length !== 1 || explicit[0].fixture === true || explicit[0].unit !== 'request' || explicit[0].currency !== CURRENCY
    || typeof explicit[0].sourceReference !== 'string' || !explicit[0].sourceReference.trim()) return null;
  try {
    const price = quoteFeatureMedia({capability, inputs: {magnify}, rates: candidates, now: at});
    return price.totalMicros > 0 ? price : null;
  } catch (error) {
    if (error.code !== 'FEATURE_PRICE_REQUIRED') throw error;
    return null;
  }
}

function projectBudget(config, owner, projectId) {
  const matches = config.budgets.filter(budget => budget?.owner === owner && budget.projectId === projectId && budget.currency === CURRENCY);
  if (matches.length !== 1) return null;
  const {limitMicros, openingExposureMicros, proofSha256, openingProofSha256, fixture} = matches[0];
  if (fixture === true || !micros(limitMicros) || !limitMicros || !micros(openingExposureMicros)
    || !isSha(proofSha256) || !isSha(openingProofSha256)) return null;
  return {owner, projectId, currency: CURRENCY, limitMicros, openingExposureMicros, proofSha256, openingProofSha256};
}

function workflowBudget(policy) {
  return {scope: `project-upscale-budget:${workflowHash(policy)}`, currency: CURRENCY, maximumMicros: policy.limitMicros};
}

function requestEvidence(projectId, {binding, source, target, magnify}) {
  if (!tencentCapability(binding) || !MAGNIFICATIONS.includes(magnify) || source?.projectId !== projectId
    || !isId(source.assetId) || !isId(source.assetVersionId) || !isSha(source.sha256)
    || !Number.isSafeInteger(source.width) || source.width < 1 || !Number.isSafeInteger(source.height) || source.height < 1
    || target?.width !== source.width * magnify || target?.height !== source.height * magnify
    || target.width > 8192 || target.height > 8192 || target.width * target.height > 16 * 1024 * 1024) return null;
  return {binding, source: {projectId, assetId: source.assetId, assetVersionId: source.assetVersionId, sha256: source.sha256,
    width: source.width, height: source.height}, target: {width: target.width, height: target.height}, magnify};
}

function workflowPrice(owner, evidence, price) {
  return {quoteId: `project-ci-upscale:${workflowHash({owner, ...evidence, rateSha256: price.rateSha256})}`,
    operation: OPERATION, bindingSha256: workflowHash(evidence.binding), sourceSha256: evidence.source.sha256,
    target: evidence.target, currency: CURRENCY, total: price.totalMicros / 1e6,
    sourceReference: price.sourceReference, verifiedAt: price.verifiedAt, expiresAt: price.expiresAt};
}

/** Connect the upscale workflow to the existing project budget and account rate evidence. */
export function createProjectImageUpscaleBilling({owner, projectId, budgetProjectId = projectId, readConfig, getLedger, now = Date.now} = {}) {
  if (typeof owner !== 'string' || !owner.trim() || !isId(projectId) || !isId(budgetProjectId)
    || typeof readConfig !== 'function' || typeof getLedger !== 'function') return null;

  function configuration() {
    let config;
    try {
      config = readConfig();
    } catch (error) {
      if (error.code !== 'FEATURE_BILLING_CONFIG') throw error;
      return null;
    }
    if (config?.fixture === true || !Array.isArray(config?.rates) || !Array.isArray(config?.budgets)) return null;
    return config;
  }

  function originalReceipt(run, inputs, value, requestId) {
    const amount = Math.round(value.quote.total * 1e6);
    if (run.actor !== value.actor || run.featureId !== FEATURE_ID || run.requestId !== requestId
      || run.projectOwner !== owner || run.projectId !== budgetProjectId || run.inputHash !== featureHash(inputs)
      || run.quote?.currency !== CURRENCY || run.quote.totalMicros !== amount || !isSha(run.budgetProofSha256)
      || run.settlementStatus === 'released' || !Number.isSafeInteger(run.cumulativeReservedMicros)
      || run.cumulativeReservedMicros < amount || run.cumulativeReservedMicros > value.budgetPolicy.maximumMicros) throw mismatch();
    return {accepted: true, operationId: value.operationId, estimateSha256: value.estimateSha256,
      scope: value.budgetPolicy.scope, currency: CURRENCY, cumulativeReservedMicros: run.cumulativeReservedMicros,
      reservationId: run.id, budgetProofSha256: run.budgetProofSha256};
  }

  return {
    get budgetPolicy() {
      const config = configuration();
      const policy = config && projectBudget(config, owner, budgetProjectId);
      return policy ? workflowBudget(policy) : null;
    },
    async supportedMagnifications({binding}) {
      const config = configuration();
      const capability = tencentCapability(binding);
      const policy = config && projectBudget(config, owner, budgetProjectId);
      if (!capability || !policy) return [];
      const at = now();
      const prices = MAGNIFICATIONS.map(magnify => [magnify, accountPrice(config, capability, magnify, at)]);
      if (!prices.some(([, quote]) => quote)) return [];
      const ledger = await getLedger();
      return prices.filter(([, quote]) => {
        if (!quote) return false;
        try {
          ledger.budget({projectOwner: owner, projectId: budgetProjectId, quote}, policy);
          return true;
        } catch (error) {
          if (['FEATURE_BUDGET_REQUIRED', 'FEATURE_BUDGET_BASELINE', 'FEATURE_BUDGET_EXCEEDED'].includes(error.code)) return false;
          throw error;
        }
      }).map(([magnify]) => magnify);
    },
    quoteFor(value) {
      if (value.owner !== owner) throw mismatch();
      const evidence = requestEvidence(projectId, value);
      const config = configuration();
      const policy = config && projectBudget(config, owner, budgetProjectId);
      if (!policy || !evidence) return null;
      if (value.budgetPolicy && workflowHash(value.budgetPolicy) !== workflowHash(workflowBudget(policy))) throw mismatch();
      const price = accountPrice(config, tencentCapability(evidence.binding), evidence.magnify, now());
      return price && price.totalMicros <= policy.limitMicros ? workflowPrice(owner, evidence, price) : null;
    },
    async reserveBudget(value) {
      const evidence = requestEvidence(projectId, value);
      if (value.owner !== owner || value.projectId !== projectId || typeof value.actor !== 'string' || !value.actor.trim()
        || value.actor.length > 80 || !isId(value.operationId) || value.operationId.length < 8 || !isSha(value.estimateSha256)
        || !evidence || value.quote?.currency !== CURRENCY || !value.budgetPolicy) throw mismatch();
      const requestId = `${FEATURE_ID}:${workflowHash({owner, projectId, actor: value.actor, operationId: value.operationId})}`;
      const inputs = {workflowProjectId: projectId, operationId: value.operationId, ...evidence,
        workflowEstimateSha256: value.estimateSha256, workflowQuoteSha256: workflowHash(value.quote),
        workflowBudgetSha256: workflowHash(value.budgetPolicy)};
      const ledger = await getLedger();
      const prior = () => ledger.prior(value.actor, FEATURE_ID, requestId);
      const old = prior();
      if (old) return originalReceipt(old, inputs, value, requestId);

      const capability = tencentCapability(evidence.binding);
      const config = configuration();
      const policy = config && projectBudget(config, owner, budgetProjectId);
      const quote = policy && accountPrice(config, capability, evidence.magnify, now());
      if (!quote) throw unavailable();
      if (workflowHash(value.quote) !== workflowHash(workflowPrice(owner, evidence, quote))
        || inputs.workflowBudgetSha256 !== workflowHash(workflowBudget(policy))) throw mismatch();

      const context = {actor: value.actor, featureId: FEATURE_ID, projectOwner: owner, projectId: budgetProjectId, capability, inputs, quote};
      const estimate = ledger.estimate(context);
      try {
        const {run} = ledger.reserve({actor: value.actor, featureId: FEATURE_ID, requestId, projectId: budgetProjectId,
          capabilityId: capability.id, estimateId: estimate.id, estimateSha256: estimate.sha256, inputs,
          maximumCostMicros: quote.totalMicros, currency: CURRENCY, feeConfirmed: true, policy});
        return originalReceipt(run, inputs, value, requestId);
      } catch (error) {
        if (error.code === 'FEATURE_IDEMPOTENCY') {
          const concurrent = prior();
          if (concurrent) return originalReceipt(concurrent, inputs, value, requestId);
        }
        throw error;
      }
    },
  };
}
