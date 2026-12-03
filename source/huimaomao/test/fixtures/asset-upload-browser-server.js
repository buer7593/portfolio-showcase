#!/usr/bin/env node
import http from "node:http";

const MAIN_PORT = 39811;
const COS_PORT = 39812;
const MAIN_ORIGIN = `http://127.0.0.1:${MAIN_PORT}`;
const COS_ORIGIN = `http://127.0.0.1:${COS_PORT}`;
const mode = readOption("--mode") || "good";

if (!["good", "bad-csp", "bad-cors"].includes(mode)) {
  throw new Error(`Unsupported mode: ${mode}`);
}

const mainServer = http.createServer((request, response) => {
  if (request.url !== "/") {
    response.writeHead(404).end();
    return;
  }
  const connectSource = mode === "bad-csp" ? "'self'" : `'self' ${COS_ORIGIN}`;
  response.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'self'; script-src 'unsafe-inline'; connect-src ${connectSource}`
  });
  response.end(renderPage());
});

const cosServer = http.createServer((request, response) => {
  const corsHeaders = mode === "bad-cors"
    ? {}
    : {
        "Access-Control-Allow-Origin": MAIN_ORIGIN,
        "Access-Control-Allow-Methods": "PUT",
        "Access-Control-Allow-Headers": "content-type",
        "Access-Control-Expose-Headers": "ETag",
        Vary: "Origin"
      };
  if (request.method === "OPTIONS") {
    response.writeHead(204, corsHeaders).end();
    return;
  }
  if (request.method !== "PUT" || !["/direct", "/multipart/1", "/multipart/2"].includes(request.url)) {
    response.writeHead(404, corsHeaders).end();
    return;
  }
  let bytes = 0;
  request.on("data", (chunk) => {
    bytes += chunk.length;
  });
  request.on("end", () => {
    response.writeHead(200, {
      ...corsHeaders,
      ETag: `"fixture-${request.url.slice(1).replaceAll("/", "-")}-${bytes}"`
    });
    response.end();
  });
});

await Promise.all([
  listen(mainServer, MAIN_PORT),
  listen(cosServer, COS_PORT)
]);

process.stdout.write(`${JSON.stringify({ ok: true, mode, mainOrigin: MAIN_ORIGIN, cosOrigin: COS_ORIGIN })}\n`);

function renderPage() {
  return `<!doctype html>
<html lang="zh-CN">
  <meta charset="utf-8">
  <title>Asset upload browser contract</title>
  <pre id="result">running</pre>
  <script>
    const result = document.querySelector("#result");
    const cosOrigin = ${JSON.stringify(COS_ORIGIN)};
    run().then(
      (value) => { result.textContent = JSON.stringify({ ok: true, ...value }); },
      (error) => { result.textContent = JSON.stringify({ ok: false, name: error.name, message: error.message }); }
    );
    async function run() {
      const direct = await upload("/direct", new Uint8Array([137, 80, 78, 71]), "image/png");
      const first = await upload("/multipart/1", new Uint8Array([1, 2, 3]), "video/mp4");
      const second = await upload("/multipart/2", new Uint8Array([4, 5, 6]), "video/mp4");
      return { direct, parts: [first, second] };
    }
    async function upload(path, body, contentType) {
      const response = await fetch(cosOrigin + path, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const etag = response.headers.get("etag");
      if (!etag) throw new Error("missing ETag");
      return etag;
    }
  </script>
</html>`;
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
}

function readOption(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : "";
}
