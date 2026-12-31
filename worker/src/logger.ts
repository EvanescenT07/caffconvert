type LogLevel = "debug" | "info" | "warn" | "error";

const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function resolveConfiguredLevel(): LogLevel {
  const raw = process.env.LOG_LEVEL?.toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  return "info";
}

function serializeError(value: unknown): Record<string, unknown> {
  if (value instanceof Error) {
    const serialized: Record<string, unknown> = {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
    if ("code" in value && typeof value.code === "string") {
      serialized.code = value.code;
    }
    if ("statusCode" in value && typeof value.statusCode === "number") {
      serialized.statusCode = value.statusCode;
    }
    return serialized;
  }
  return { value: String(value) };
}

function normalizeFields(
  fields?: Record<string, unknown>,
): Record<string, unknown> {
  if (!fields) {
    return {};
  }
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value instanceof Error) {
      normalized[key] = serializeError(value);
    } else if (value !== undefined) {
      normalized[key] = value;
    }
  }
  return normalized;
}

function writeLog(
  level: LogLevel,
  event: string,
  fields?: Record<string, unknown>,
): void {
  const minLevel = resolveConfiguredLevel();
  if (LOG_LEVEL_ORDER[level] < LOG_LEVEL_ORDER[minLevel]) {
    return;
  }

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: "caffconvert-worker",
    event,
    ...normalizeFields(fields),
  };

  const line = `${JSON.stringify(entry)}\n`;
  if (level === "error") {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

export const logger = {
  debug(event: string, fields?: Record<string, unknown>): void {
    writeLog("debug", event, fields);
  },
  info(event: string, fields?: Record<string, unknown>): void {
    writeLog("info", event, fields);
  },
  warn(event: string, fields?: Record<string, unknown>): void {
    writeLog("warn", event, fields);
  },
  error(event: string, fields?: Record<string, unknown>): void {
    writeLog("error", event, fields);
  },
};
