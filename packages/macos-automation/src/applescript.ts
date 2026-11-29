import { AutomationError, ErrorCode, Remediation } from "./errors.js";
import type { SafeExec } from "./exec.js";

/**
 * AppleScript source that can only be built with the `applescript` tagged
 * template, so a caller can't hand raw text to osascript.
 */
export class AppleScriptSource {
  /** @internal use the `applescript` tag. */
  constructor(readonly text: string) {}
}

/** A value safely interpolated into AppleScript. */
export type ScriptValue =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "keyword"; readonly value: string }
  | AppleScriptSource;

const MAX_STRING_LENGTH = 4096;

/** Quote and escape a string literal for AppleScript. Rejects control characters. */
export function escapeAppleScriptString(value: string): string {
  if (value.length > MAX_STRING_LENGTH) {
    throw new AutomationError(ErrorCode.INVALID_INPUT, `String exceeds ${MAX_STRING_LENGTH} characters`);
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
    throw new AutomationError(ErrorCode.INVALID_INPUT, "String contains control characters");
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n")}"`;
}

export const str = (value: string): ScriptValue => ({ kind: "string", value });
export const num = (value: number): ScriptValue => {
  if (!Number.isFinite(value)) throw new AutomationError(ErrorCode.INVALID_INPUT, "Number must be finite");
  return { kind: "number", value };
};
/**
 * An unquoted AppleScript keyword (e.g. `right`, `first item`). Callers must
 * pick from a fixed allow-list; this also enforces the character set.
 */
export const keyword = <T extends string>(value: T, allowed: readonly T[]): ScriptValue => {
  if (!allowed.includes(value) || !/^[a-z][a-z ]{0,40}$/.test(value)) {
    throw new AutomationError(ErrorCode.INVALID_INPUT, `Keyword not allowed: ${value}`);
  }
  return { kind: "keyword", value };
};

export function applescript(strings: TemplateStringsArray, ...values: ScriptValue[]): AppleScriptSource {
  let out = strings[0] ?? "";
  values.forEach((v, i) => {
    if (v instanceof AppleScriptSource) out += v.text;
    else if (v.kind === "string") out += escapeAppleScriptString(v.value);
    else if (v.kind === "number") out += String(v.value);
    else out += v.value;
    out += strings[i + 1] ?? "";
  });
  return new AppleScriptSource(out);
}

export interface RunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Name of the app the script targets; used for nicer error messages. */
  target?: string;
}

export interface AppleScriptRunner {
  run(script: AppleScriptSource, options?: RunOptions): Promise<string>;
}

/** Parse "execution error: ... (-1743)" into an OSStatus number. */
export function parseOsStatus(stderr: string): number | undefined {
  const m = /\((-?\d+)\)\s*$/m.exec(stderr.trim());
  return m ? Number(m[1]) : undefined;
}

/** Map osascript failures onto structured error codes. */
export function classifyAppleScriptError(stderr: string, target?: string): AutomationError {
  const osStatus = parseOsStatus(stderr);
  const who = target ?? "the target application";
  const firstLine = stderr.trim().split("\n")[0]?.replace(/^.*execution error:\s*/, "") ?? "AppleScript failed";
  switch (osStatus) {
    case -1743:
      return new AutomationError(ErrorCode.AUTOMATION_PERMISSION_DENIED, `Not authorised to send Apple events to ${who}`, {
        osStatus,
        remediation: Remediation.automation,
        stderr,
      });
    case -1719:
    case -25211:
      return new AutomationError(ErrorCode.ACCESSIBILITY_PERMISSION_DENIED, "Assistive access (Accessibility) is not granted", {
        osStatus,
        remediation: Remediation.accessibility,
        stderr,
      });
    case -1712:
      return new AutomationError(ErrorCode.TIMEOUT, `AppleEvent to ${who} timed out`, { osStatus, stderr });
    case -600:
    case -609:
      return new AutomationError(ErrorCode.APP_NOT_RUNNING, `${who} is not running`, { osStatus, stderr });
    case -128:
      return new AutomationError(ErrorCode.CANCELLED, "User cancelled", { osStatus, stderr });
    default:
      break;
  }
  if (target === "VoiceOver" && (osStatus === -10000 || /AppleScript.*(disabled|not enabled)/i.test(stderr))) {
    // VoiceOver rejects Apple events with a generic handler failure when
    // "Allow VoiceOver to be controlled with AppleScript" is off.
    return new AutomationError(
      ErrorCode.VOICEOVER_APPLESCRIPT_DISABLED,
      "VoiceOver rejected the Apple event; AppleScript control is probably disabled",
      { osStatus, remediation: Remediation.voiceOverAppleScript, stderr },
    );
  }
  return new AutomationError(ErrorCode.APPLESCRIPT_ERROR, firstLine.slice(0, 300), { ...(osStatus !== undefined ? { osStatus } : {}), stderr });
}

/** Runs AppleScript through /usr/bin/osascript with the script on stdin. */
export class OsascriptRunner implements AppleScriptRunner {
  constructor(
    private readonly exec: SafeExec,
    private readonly defaultTimeoutMs = 15_000,
  ) {}

  async run(script: AppleScriptSource, options: RunOptions = {}): Promise<string> {
    if (!(script instanceof AppleScriptSource)) {
      throw new AutomationError(ErrorCode.INVALID_INPUT, "Script must be built with the applescript tag");
    }
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const aeSeconds = Math.max(1, Math.ceil(timeoutMs / 1000));
    const wrapped = `with timeout of ${aeSeconds} seconds\n${script.text}\nend timeout`;
    const result = await this.exec.run("osascript", [], {
      stdin: wrapped,
      // Grace period so osascript can report its own -1712 first.
      timeoutMs: aeSeconds * 1000 + 1000,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (result.exitCode !== 0) {
      throw classifyAppleScriptError(result.stderr, options.target);
    }
    return result.stdout.replace(/\n$/, "");
  }
}
