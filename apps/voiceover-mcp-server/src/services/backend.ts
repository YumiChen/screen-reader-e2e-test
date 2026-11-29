import {
  createMacAutomation,
  moveToWebContent,
  runPreflight,
  type AppleScriptRunner,
  type PreflightReport,
  type SafeExec,
  type SafariController,
  type VoiceOverController,
} from "@voiceover-testing/macos-automation";

/**
 * Everything the MCP tools need from the Mac. Production wires the real
 * osascript-backed controllers. Tests wire the same controllers to a scripted
 * AppleScript runner.
 */
export interface VoiceOverBackend {
  voiceOver: VoiceOverController;
  safari: SafariController;
  preflight(opts?: { probePermissions?: boolean }): Promise<PreflightReport>;
  moveToWebContent: (opts: Parameters<typeof moveToWebContent>[2]) => ReturnType<typeof moveToWebContent>;
}

export function backendFrom(parts: {
  voiceOver: VoiceOverController;
  safari: SafariController;
  exec: SafeExec;
  runner: AppleScriptRunner;
  fileExists?: (path: string) => Promise<boolean>;
}): VoiceOverBackend {
  return {
    voiceOver: parts.voiceOver,
    safari: parts.safari,
    preflight: (opts = {}) => runPreflight({ exec: parts.exec, runner: parts.runner, probePermissions: opts.probePermissions ?? true, probeTimeoutMs: 5_000, ...(parts.fileExists ? { fileExists: parts.fileExists } : {}) }),
    moveToWebContent: (opts) => moveToWebContent(parts.voiceOver, parts.safari, opts),
  };
}

export function createMacBackend(cfg: { commandTimeoutMs: number; startTimeoutMs: number; allowedHosts: string[] }): VoiceOverBackend {
  const m = createMacAutomation({ commandTimeoutMs: cfg.commandTimeoutMs, startTimeoutMs: cfg.startTimeoutMs, allowedHosts: cfg.allowedHosts });
  return backendFrom(m);
}
