/**
 * Validator — lightweight runtime input validation for MCP tool arguments.
 * Throws McpValidationError on failure; caught by the central handler.
 */

export class McpValidationError extends Error {
  constructor(
    public readonly tool:  string,
    public readonly field: string,
    message: string,
  ) {
    super(`[${tool}] ${field}: ${message}`);
    this.name = "McpValidationError";
  }
}

export class Validator {
  constructor(
    private readonly tool: string,
    private readonly args: Record<string, unknown>,
  ) {}

  requireString(field: string): string {
    const v = this.args[field];
    if (typeof v !== "string" || v.trim() === "") {
      throw new McpValidationError(this.tool, field, "required non-empty string");
    }
    return v;
  }

  optionalString(field: string, fallback: string): string {
    const v = this.args[field];
    return typeof v === "string" ? v : fallback;
  }

  requireStringArray(field: string): string[] {
    const v = this.args[field];
    if (!Array.isArray(v) || v.length === 0 || !v.every(x => typeof x === "string")) {
      throw new McpValidationError(this.tool, field, "required non-empty string array");
    }
    return v as string[];
  }

  optionalStringArray(field: string): string[] {
    const v = this.args[field];
    return Array.isArray(v) ? (v as string[]) : [];
  }

  requireObject<T = Record<string, unknown>>(field: string): T {
    const v = this.args[field];
    if (v == null || typeof v !== "object" || Array.isArray(v)) {
      throw new McpValidationError(this.tool, field, "required object");
    }
    return v as T;
  }

  optionalBoolean(field: string, fallback: boolean): boolean {
    const v = this.args[field];
    return typeof v === "boolean" ? v : fallback;
  }

  optionalNumber(field: string, fallback: number): number {
    const v = this.args[field];
    return typeof v === "number" ? v : fallback;
  }

  requireEnum<T extends string>(field: string, values: readonly T[]): T {
    const v = this.requireString(field);
    if (!values.includes(v as T)) {
      throw new McpValidationError(this.tool, field, `must be one of: ${values.join(", ")}`);
    }
    return v as T;
  }
}
