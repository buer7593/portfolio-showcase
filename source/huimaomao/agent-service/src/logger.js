export function createLogger(output = process.stdout) {
  function write(level, event, fields = {}) {
    output.write(
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        level,
        event,
        conversationId: fields.conversationId ?? null,
        runId: fields.runId ?? null,
        stepId: fields.stepId ?? null,
        traceId: fields.traceId ?? null,
        ...fields,
      })}\n`,
    );
  }

  return Object.freeze({
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
  });
}
