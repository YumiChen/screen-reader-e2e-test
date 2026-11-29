import { execFile } from "node:child_process";
import { AutomationError, ErrorCode } from "./errors.js";

/**
 * Allow-listed process execution.
 *
 * Only these absolute binaries can be spawned, never through a shell, and some
 * have argument validators (e.g. `defaults` is read-only). There is no
 * code path that accepts a caller-supplied executable.
 */
export const ALLOWED_BINARIES = {
  osascript: "/usr/bin/osascript",
  pgrep: "/usr/bin/pgrep",
  sw_vers: "/usr/bin/sw_vers",
  sysctl: "/usr/sbin/sysctl",
  defaults: "/usr/bin/defaults",
  uname: "/usr/bin/uname",
  xcodeSelect: "/usr/bin/xcode-select",
  launchctl: "/bin/launchctl",
  stat: "/usr/bin/stat",
  csrutil: "/usr/bin/csrutil",
  voiceOverStarter: "/System/Library/CoreServices/VoiceOver.app/Contents/MacOS/VoiceOverStarter",
} as const;

export type BinaryName = keyof typeof ALLOWED_BINARIES;

const ARG_VALIDATORS: Partial<Record<BinaryName, (args: readonly string[]) => boolean>> = {
  // Read-only access to preferences.
  defaults: (args) => args[0] === "read" && args.length <= 3,
  // Only process-name lookups.
  pgrep: (args) => args.length === 2 && args[0] === "-x" && /^[A-Za-z0-9 ._-]{1,64}$/.test(args[1] ?? ""),
  // Script is always passed on stdin; only language selection is allowed.
  osascript: (args) => args.length === 0 || (args.length === 2 && args[0] === "-l" && ["AppleScript", "JavaScript"].includes(args[1] ?? "")),
  launchctl: (args) => args.length === 1 && args[0] === "managername",
  csrutil: (args) => args.length === 1 && args[0] === "status",
  voiceOverStarter: (args) => args.length === 0,
  sysctl: (args) => args.length === 2 && args[0] === "-n" && /^[a-z0-9_.]+$/.test(args[1] ?? ""),
  xcodeSelect: (args) => args.length === 1 && args[0] === "-p",
  stat: (args) => args.length === 3 && args[0] === "-f" && args[1] === "%Su" && args[2] === "/dev/console",
  uname: (args) => args.length === 1 && /^-[msr]$/.test(args[0] ?? ""),
  sw_vers: (args) => args.length <= 1 && (args.length === 0 || /^-(productName|productVersion|buildVersion)$/.test(args[0] ?? "")),
};

export interface ExecOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  stdin?: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface SafeExec {
  run(binary: BinaryName, args?: readonly string[], options?: ExecOptions): Promise<ExecResult>;
}

/** Real implementation backed by child_process.execFile (shell: false). */
export class NodeSafeExec implements SafeExec {
  constructor(private readonly defaultTimeoutMs = 15_000) {}

  run(binary: BinaryName, args: readonly string[] = [], options: ExecOptions = {}): Promise<ExecResult> {
    const path = ALLOWED_BINARIES[binary];
    if (!path) {
      return Promise.reject(new AutomationError(ErrorCode.EXEC_NOT_ALLOWED, `Binary not allowed: ${String(binary)}`));
    }
    const validate = ARG_VALIDATORS[binary];
    if (validate && !validate(args)) {
      return Promise.reject(new AutomationError(ErrorCode.EXEC_NOT_ALLOWED, `Arguments not allowed for ${binary}`));
    }
    if (options.signal?.aborted) {
      return Promise.reject(new AutomationError(ErrorCode.CANCELLED, "Operation cancelled before start"));
    }
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;

    return new Promise<ExecResult>((resolve, reject) => {
      let settled = false;
      const child = execFile(
        path,
        [...args],
        { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, shell: false, encoding: "utf8", killSignal: "SIGKILL" },
        (error, stdout, stderr) => {
          if (settled) return;
          settled = true;
          options.signal?.removeEventListener("abort", onAbort);
          if (error) {
            const err = error as NodeJS.ErrnoException & { killed?: boolean; code?: string | number };
            if (err.killed) {
              reject(new AutomationError(ErrorCode.TIMEOUT, `${binary} exceeded ${timeoutMs} ms`, { stderr: String(stderr) }));
              return;
            }
            if (err.code === "ENOENT") {
              reject(new AutomationError(ErrorCode.EXEC_FAILED, `${binary} not found at ${path}`, {}, { cause: error }));
              return;
            }
            // Non-zero exit: hand back to caller for interpretation.
            resolve({ stdout: String(stdout), stderr: String(stderr), exitCode: typeof err.code === "number" ? err.code : 1 });
            return;
          }
          resolve({ stdout: String(stdout), stderr: String(stderr), exitCode: 0 });
        },
      );
      const onAbort = () => {
        if (settled) return;
        settled = true;
        child.kill("SIGKILL");
        reject(new AutomationError(ErrorCode.CANCELLED, `${binary} cancelled`));
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });
      if (options.stdin !== undefined) {
        child.stdin?.end(options.stdin);
      } else {
        child.stdin?.end();
      }
    });
  }
}
