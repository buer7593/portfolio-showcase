import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const port = String(process.argv[2] || process.env.PORT || "4194");
const dataDir = process.env.DATA_DIR || path.join(os.tmpdir(), `hmm-floating-canvas-${process.pid}`);

const env = {
  ...process.env,
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: port,
  DATA_DIR: dataDir,
  SQLITE_DB_PATH: path.join(dataDir, "app.db"),
  SITE_USERNAME: "preview-admin",
  SITE_PASSWORD: "preview-only-password",
  MANDRAMA_VIDEO_PROVIDER: "mock",
  RATE_LIMIT_ENABLED: "0"
};

const child = spawn(process.execPath, ["server.js"], {
  cwd: path.resolve(import.meta.dirname, "../.."),
  env,
  stdio: "inherit",
  windowsHide: true
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

await new Promise((resolve, reject) => {
  child.once("error", reject);
  child.once("exit", (code, signal) => {
    process.exitCode = Number.isInteger(code) ? code : signal ? 1 : 0;
    resolve();
  });
});
