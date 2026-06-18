/**
 * Logger — structured JSON logging to stderr.
 * Never writes to stdout (reserved for MCP stdio protocol).
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

interface LogEntry {
  ts:      string;
  level:   LogLevel;
  module:  string;
  msg:     string;
  data?:   unknown;
  error?:  string;
  stack?:  string;
}

const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 0, info: 1, warn: 2, error: 3,
};

const CURRENT_LEVEL: LogLevel =
  (process.env.LOG_LEVEL as LogLevel | undefined) ?? "info";

function shouldLog(level: LogLevel): boolean {
  return LOG_LEVEL_ORDER[level] >= LOG_LEVEL_ORDER[CURRENT_LEVEL];
}

function write(entry: LogEntry): void {
  if (!shouldLog(entry.level)) return;
  process.stderr.write(JSON.stringify(entry) + "\n");
}

export class Logger {
  constructor(private readonly module: string) {}

  debug(msg: string, data?: unknown): void {
    write({ ts: new Date().toISOString(), level: "debug", module: this.module, msg, data });
  }

  info(msg: string, data?: unknown): void {
    write({ ts: new Date().toISOString(), level: "info", module: this.module, msg, data });
  }

  warn(msg: string, data?: unknown): void {
    write({ ts: new Date().toISOString(), level: "warn", module: this.module, msg, data });
  }

  error(msg: string, err?: unknown, data?: unknown): void {
    const e = err instanceof Error ? err : undefined;
    write({
      ts:     new Date().toISOString(),
      level:  "error",
      module: this.module,
      msg,
      data,
      error:  e?.message ?? (err != null ? String(err) : undefined),
      stack:  e?.stack,
    });
  }

  child(subModule: string): Logger {
    return new Logger(`${this.module}:${subModule}`);
  }
}

export const rootLogger = new Logger("unified-mcp");
