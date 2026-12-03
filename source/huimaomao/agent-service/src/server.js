import { loadConfig } from "./config.js";
import { createAgentService } from "./service.js";

const config = loadConfig();
const service = createAgentService({ config });

async function shutdown(signal) {
  process.stdout.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      event: "service.shutdown",
      signal,
    })}\n`,
  );
  await service.close();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await service.start();
} catch (error) {
  process.stderr.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      event: "service.start.failed",
      error: error.message,
    })}\n`,
  );
  await service.close().catch(() => {});
  process.exitCode = 1;
}
