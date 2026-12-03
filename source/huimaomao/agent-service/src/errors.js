export class HttpError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function assertCondition(condition, statusCode, code, message) {
  if (!condition) throw new HttpError(statusCode, code, message);
}

export function actionableError({ whatHappened, legalValuesOrAccess, nextStep, retryable = false }) {
  return Object.freeze({
    whatHappened: String(whatHappened || "操作未完成"),
    legalValuesOrAccess: String(legalValuesOrAccess || "请核对输入和当前权限"),
    nextStep: String(nextStep || "修正后重新提交"),
    retryable: retryable === true,
  });
}

export function errorFingerprint({ toolName, conversationId, argumentsHash, code }) {
  return [toolName, conversationId, argumentsHash, code].map((value) => String(value || "")).join("\u001f");
}
