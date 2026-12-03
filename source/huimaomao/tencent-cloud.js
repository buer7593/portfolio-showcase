import crypto from "node:crypto";
import https from "node:https";

function createTencentCloudClient(env = process.env, options = {}) {
  const secretId = env.TENCENTCLOUD_SECRET_ID || env.COS_SECRET_ID || "";
  const secretKey = env.TENCENTCLOUD_SECRET_KEY || env.COS_SECRET_KEY || "";
  const defaultRegion = env.TENCENTCLOUD_REGION || env.COS_REGION || "ap-shanghai";
  const timeoutMs = Math.max(1000, Number(env.TENCENTCLOUD_TIMEOUT_MS || 10000));
  const transport = options.transport || requestHttpsJson;
  const now = options.now || (() => Math.floor(Date.now() / 1000));

  return {
    configured: Boolean(secretId && secretKey),
    defaultRegion,
    async request({ service, host, action, version, region = defaultRegion, payload = {} }) {
      if (!secretId || !secretKey) {
        throw cloudError("Tencent Cloud credentials are not configured", "MissingCredentials");
      }
      const timestamp = now();
      const body = JSON.stringify(payload || {});
      const headers = signedHeaders({
        secretId,
        secretKey,
        service,
        host,
        action,
        version,
        region,
        timestamp,
        body
      });
      return transport({ host, body, headers, timeoutMs });
    }
  };
}

function signedHeaders({ secretId, secretKey, service, host, action, version, region, timestamp, body }) {
  const algorithm = "TC3-HMAC-SHA256";
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const hashedRequestPayload = sha256(body);
  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${host}\n`;
  const signedHeadersValue = "content-type;host";
  const canonicalRequest = [
    "POST",
    "/",
    "",
    canonicalHeaders,
    signedHeadersValue,
    hashedRequestPayload
  ].join("\n");
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = [
    algorithm,
    String(timestamp),
    credentialScope,
    sha256(canonicalRequest)
  ].join("\n");
  const secretDate = hmac(`TC3${secretKey}`, date);
  const secretService = hmac(secretDate, service);
  const secretSigning = hmac(secretService, "tc3_request");
  const signature = hmac(secretSigning, stringToSign, "hex");
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Host": host,
    "X-TC-Action": action,
    "X-TC-Version": version,
    "X-TC-Timestamp": String(timestamp),
    ...(region ? { "X-TC-Region": region } : {}),
    "Authorization": `${algorithm} Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeadersValue}, Signature=${signature}`
  };
}

function requestHttpsJson({ host, body, headers, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      method: "POST",
      protocol: "https:",
      hostname: host,
      path: "/",
      timeout: timeoutMs,
      headers: {
        ...headers,
        "Content-Length": Buffer.byteLength(body)
      }
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          reject(cloudError(text || res.statusMessage || "Tencent Cloud API returned non-JSON response", "InvalidResponse", res.statusCode));
          return;
        }
        const responseError = json?.Response?.Error;
        if (responseError) {
          reject(cloudError(responseError.Message || responseError.Code, responseError.Code, res.statusCode, json));
          return;
        }
        if ((res.statusCode || 0) >= 400) {
          reject(cloudError(`Tencent Cloud API returned ${res.statusCode}`, "HttpError", res.statusCode, json));
          return;
        }
        resolve(json?.Response || json);
      });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(cloudError(`Tencent Cloud API timed out after ${timeoutMs}ms`, "Timeout")));
    req.write(body);
    req.end();
  });
}

function cloudError(message, code = "TencentCloudError", statusCode = 0, response = null) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.response = response;
  return error;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hmac(key, value, encoding) {
  return crypto.createHmac("sha256", key).update(value).digest(encoding);
}

export {
  createTencentCloudClient,
  signedHeaders
};
