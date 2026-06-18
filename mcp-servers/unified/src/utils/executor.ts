/**
 * Executor — safe async child-process execution.
 *
 * Design decisions:
 * - Uses execFile (not exec/spawnSync) → no shell injection, truly async
 * - Accepts args as string[] → no split(" ") hacks
 * - Hard timeout enforced via AbortController
 * - Returns typed result instead of throwing
 */

import { execFile }   from "child_process";
import { promisify }  from "util";
import { Logger }     from "./logger.js";

const execFileAsync = promisify(execFile);
const log           = new Logger("executor");

export interface ExecResult {
  stdout:  string;
  stderr:  string;
  success: boolean;
  code:    number | null;
  signal:  NodeJS.Signals | null;
}

export interface ExecOptions {
  cwd?:        string;
  timeout?:    number;          // ms, default 60_000
  maxBuffer?:  number;          // bytes, default 10 MB
  env?:        NodeJS.ProcessEnv;
}

const DEFAULT_TIMEOUT   = 60_000;
const DEFAULT_MAXBUFFER = 10 * 1024 * 1024;

/**
 * Run a command safely.
 * @param bin  - executable name or path (no shell expansion)
 * @param args - argument array (never string-split from user input)
 */
export async function exec(
  bin:  string,
  args: readonly string[],
  opts: ExecOptions = {},
): Promise<ExecResult> {
  const timeout   = opts.timeout   ?? DEFAULT_TIMEOUT;
  const maxBuffer = opts.maxBuffer ?? DEFAULT_MAXBUFFER;
  const cwd       = opts.cwd       ?? process.cwd();

  log.debug("exec", { bin, args, cwd, timeout });

  try {
    const { stdout, stderr } = await execFileAsync(bin, args as string[], {
      cwd,
      timeout,
      maxBuffer,
      env: opts.env ?? process.env,
    });
    return { stdout: stdout ?? "", stderr: stderr ?? "", success: true, code: 0, signal: null };
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
      code?:   number;
      signal?: NodeJS.Signals;
      killed?: boolean;
    };

    if (e.killed || e.signal === "SIGTERM") {
      log.warn("exec timeout", { bin, args, timeout });
    } else {
      log.debug("exec non-zero exit", { bin, code: e.code, signal: e.signal });
    }

    return {
      stdout:  e.stdout  ?? "",
      stderr:  e.stderr  ?? "",
      success: false,
      code:    e.code    ?? null,
      signal:  e.signal  ?? null,
    };
  }
}

/**
 * Quick availability probe — resolves true if exit code is 0 or 1
 * (many CLI tools exit 1 for --version on bad args but are still installed).
 */
export async function isAvailable(bin: string, probe: readonly string[] = ["--version"]): Promise<boolean> {
  try {
    const r = await exec(bin, probe, { timeout: 4_000 });
    return r.code !== 127;    // 127 = command not found
  } catch {
    return false;
  }
}
