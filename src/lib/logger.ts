export type LogLevel = "debug" | "info" | "warn" | "error";

interface SerializedError {
  name: string;
  message: string;
  stack?: string;
  code?: string;
}

interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  context?: Record<string, unknown>;
  error?: SerializedError;
}

const LOG_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function getMinLevel(): LogLevel {
  const configured = process.env.LOG_LEVEL;
  if (configured === "debug" || configured === "info" || configured === "warn" || configured === "error") {
    return configured;
  }
  return process.env.NODE_ENV === "production" ? "info" : "debug";
}

function serializeError(value: unknown): SerializedError {
  if (value instanceof Error) {
    const code = "code" in value && typeof value.code === "string" ? value.code : undefined;
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
      ...(code ? { code } : {}),
    };
  }
  return {
    name: "UnknownError",
    message: typeof value === "string" ? value : "Non-error value thrown",
  };
}

function safeStringify(entry: LogEntry): string {
  try {
    return JSON.stringify(entry);
  } catch {
    return JSON.stringify({
      timestamp: entry.timestamp,
      level: entry.level,
      message: entry.message,
      context: { serializationError: "Failed to serialize log context" },
    });
  }
}

function emit(
  level: LogLevel,
  message: string,
  context?: Record<string, unknown>,
  error?: unknown
): void {
  if (LOG_PRIORITY[level] < LOG_PRIORITY[getMinLevel()]) {
    return;
  }

  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(context && Object.keys(context).length > 0 ? { context } : {}),
    ...(error !== undefined ? { error: serializeError(error) } : {}),
  };

  const line = `${safeStringify(entry)}\n`;
  if (level === "warn" || level === "error") {
    process.stderr.write(line);
    return;
  }
  process.stdout.write(line);
}

export const logger = {
  debug(message: string, context?: Record<string, unknown>): void {
    emit("debug", message, context);
  },
  info(message: string, context?: Record<string, unknown>): void {
    emit("info", message, context);
  },
  warn(message: string, context?: Record<string, unknown>, error?: unknown): void {
    emit("warn", message, context, error);
  },
  error(message: string, context?: Record<string, unknown>, error?: unknown): void {
    emit("error", message, context, error);
  },
};
