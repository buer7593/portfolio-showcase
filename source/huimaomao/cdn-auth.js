import { createHash } from "node:crypto";

const DEFAULT_TTL_SECONDS = 60 * 60;
const DEFAULT_SIGN_PARAM = "sign";

function createCdnUrlSigner(env = process.env, options = {}) {
  const enabled = options.enabled ?? env.CDN_AUTH_ENABLED === "1";
  const secret = String(options.secret ?? env.CDN_AUTH_SECRET ?? "").trim();
  const signParam = String(options.signParam ?? env.CDN_AUTH_SIGN_PARAM ?? DEFAULT_SIGN_PARAM).trim();
  const ttlSeconds = positiveInteger(options.ttlSeconds ?? env.CDN_AUTH_TTL_SECONDS, DEFAULT_TTL_SECONDS, 1);
  const now = options.now || (() => Date.now());
  const rand = String(options.rand ?? "0");
  const uid = "0";

  if (enabled && !/^[A-Za-z0-9]{6,32}$/.test(secret)) {
    throw new Error("CDN_AUTH_SECRET must contain 6-32 letters or digits when CDN authentication is enabled");
  }
  if (enabled && !/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(signParam)) {
    throw new Error("CDN_AUTH_SIGN_PARAM is invalid");
  }

  return Object.freeze({
    enabled,
    signParam,
    ttlSeconds,
    signUrl(value) {
      const source = String(value || "");
      if (!enabled || !source) return source;
      const url = new URL(source);
      if (url.search) throw new Error("Tencent CDN Type A signing does not support existing query parameters");
      const timestamp = Math.floor(Math.floor(Number(now()) / 1000) / 60) * 60;
      const digest = createHash("md5")
        .update(`${url.pathname}-${timestamp}-${rand}-${uid}-${secret}`)
        .digest("hex");
      url.searchParams.set(signParam, `${timestamp}-${rand}-${uid}-${digest}`);
      return url.toString();
    }
  });
}

function positiveInteger(value, fallback, minimum = 1) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number >= minimum ? number : fallback;
}

export { createCdnUrlSigner };
