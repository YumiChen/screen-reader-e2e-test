/**
 * Structured error codes. Every failure that crosses a package boundary is an
 * AutomationError so callers (MCP tools, Gherkin runner) can report it honestly.
 */
export const ErrorCode = {
  NOT_MACOS: "NOT_MACOS",
  INVALID_INPUT: "INVALID_INPUT",
  EXEC_NOT_ALLOWED: "EXEC_NOT_ALLOWED",
  EXEC_FAILED: "EXEC_FAILED",
  TIMEOUT: "TIMEOUT",
  CANCELLED: "CANCELLED",
  APPLESCRIPT_ERROR: "APPLESCRIPT_ERROR",
  AUTOMATION_PERMISSION_DENIED: "AUTOMATION_PERMISSION_DENIED",
  ACCESSIBILITY_PERMISSION_DENIED: "ACCESSIBILITY_PERMISSION_DENIED",
  VOICEOVER_NOT_RUNNING: "VOICEOVER_NOT_RUNNING",
  VOICEOVER_APPLESCRIPT_DISABLED: "VOICEOVER_APPLESCRIPT_DISABLED",
  VOICEOVER_START_FAILED: "VOICEOVER_START_FAILED",
  SAFARI_NOT_RUNNING: "SAFARI_NOT_RUNNING",
  NO_SAFARI_WINDOW: "NO_SAFARI_WINDOW",
  APP_NOT_RUNNING: "APP_NOT_RUNNING",
  UNSUPPORTED: "UNSUPPORTED",
  ELEMENT_NOT_FOUND: "ELEMENT_NOT_FOUND",
  ANNOUNCEMENT_NOT_CAPTURED: "ANNOUNCEMENT_NOT_CAPTURED",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface AutomationErrorDetails {
  /** AppleScript / OSStatus error number when known (e.g. -1743). */
  osStatus?: number;
  /** Actionable next step for a human operator. */
  remediation?: string;
  /** Raw stderr (server-side logs only; never returned verbatim to remote clients). */
  stderr?: string;
  [key: string]: unknown;
}

export class AutomationError extends Error {
  override readonly name = "AutomationError";
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: AutomationErrorDetails = {},
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }

  /** Safe, client-facing representation (no stderr, no stack). */
  toJSON(): { code: ErrorCode; message: string; osStatus?: number; remediation?: string } {
    const out: { code: ErrorCode; message: string; osStatus?: number; remediation?: string } = {
      code: this.code,
      message: this.message,
    };
    if (this.details.osStatus !== undefined) out.osStatus = this.details.osStatus;
    if (this.details.remediation !== undefined) out.remediation = this.details.remediation;
    return out;
  }
}

export function isAutomationError(e: unknown): e is AutomationError {
  return e instanceof AutomationError;
}

export const Remediation = {
  voiceOverAppleScript:
    "Open VoiceOver Utility > General and enable 'Allow VoiceOver to be controlled with AppleScript' " +
    "(requires an administrator to authenticate). This cannot be enabled remotely without disabling SIP, which is not supported.",
  automation:
    "Grant Automation permission: System Settings > Privacy & Security > Automation > enable the target app " +
    "(VoiceOver / Safari / System Events) for the process running the server (e.g. Terminal or node). " +
    "This must be approved interactively in the logged-in session or pre-approved with an MDM PPPC profile.",
  accessibility:
    "Grant Accessibility permission: System Settings > Privacy & Security > Accessibility > add the process running the server. " +
    "Accessibility cannot be pre-approved by MDM for arbitrary apps on unsupervised Macs; approve it interactively.",
  voiceOverNotRunning: "Start VoiceOver first with voiceover_start.",
  safariNotRunning: "Open a page first with voiceover_open_url.",
} as const;
