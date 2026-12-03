import { Readable, Writable } from "node:stream";

const DEFAULT_CAPTURE_LIMIT_BYTES = 8 * 1024 * 1024;

async function invokeJsonHandler(handler, {
  method = "GET",
  pathname = "/",
  query = {},
  body,
  user,
  limitBytes = DEFAULT_CAPTURE_LIMIT_BYTES
} = {}) {
  if (typeof handler !== "function") throw new Error("Agent handler invocation requires a handler");
  const target = new URL(pathname, "http://127.0.0.1");
  for (const [name, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== "") target.searchParams.set(name, String(value));
  }
  const rawBody = body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body));
  const req = Readable.from(rawBody.length ? [rawBody] : []);
  req.method = String(method || "GET").toUpperCase();
  req.url = `${target.pathname}${target.search}`;
  req.headers = {
    host: "127.0.0.1",
    "content-type": "application/json; charset=utf-8",
    "content-length": String(rawBody.length)
  };
  req.socket = { remoteAddress: "127.0.0.1" };
  const res = new CaptureResponse({ limitBytes });
  await handler(req, res, target, user);
  if (!res.writableEnded) res.end();
  await finishedResponse(res);
  const text = Buffer.concat(res.chunks).toString("utf8");
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      const error = new Error("Agent tool received a non-JSON business response");
      error.statusCode = 502;
      throw error;
    }
  }
  if (res.statusCode < 200 || res.statusCode >= 300) {
    const error = new Error(String(data?.error || `Business handler returned HTTP ${res.statusCode}`));
    error.statusCode = res.statusCode;
    error.code = data?.code;
    throw error;
  }
  return data;
}

class CaptureResponse extends Writable {
  constructor({ limitBytes }) {
    super();
    this.statusCode = 200;
    this.headers = new Map();
    this.chunks = [];
    this.totalBytes = 0;
    this.limitBytes = limitBytes;
  }

  get headersSent() {
    return this.totalBytes > 0 || this.writableEnded;
  }

  setHeader(name, value) {
    this.headers.set(String(name).toLowerCase(), value);
    return this;
  }

  getHeader(name) {
    return this.headers.get(String(name).toLowerCase());
  }

  removeHeader(name) {
    this.headers.delete(String(name).toLowerCase());
  }

  writeHead(statusCode, headers = {}) {
    this.statusCode = Number(statusCode) || 200;
    for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
    return this;
  }

  _write(chunk, _encoding, callback) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.totalBytes += value.length;
    if (this.totalBytes > this.limitBytes) {
      const error = new Error("Agent tool business response exceeded the capture limit");
      error.statusCode = 502;
      callback(error);
      return;
    }
    this.chunks.push(value);
    callback();
  }
}

function finishedResponse(res) {
  if (res.writableFinished) return Promise.resolve();
  return new Promise((resolve, reject) => {
    res.once("finish", resolve);
    res.once("error", reject);
  });
}

export {
  CaptureResponse,
  invokeJsonHandler
};
