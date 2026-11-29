export * from "./errors.js";
export * from "./exec.js";
export * from "./applescript.js";
export * from "./mutex.js";
export * from "./voiceover.js";
export * from "./safari.js";
export * from "./workflows.js";
export * from "./permissions.js";

import { OsascriptRunner } from "./applescript.js";
import { NodeSafeExec } from "./exec.js";
import { SafariController } from "./safari.js";
import { VoiceOverController } from "./voiceover.js";

export interface AutomationConfig {
  commandTimeoutMs?: number;
  startTimeoutMs?: number;
  allowedHosts?: readonly string[];
}

/** Build the real (osascript-backed) automation stack. */
export function createMacAutomation(config: AutomationConfig = {}) {
  const exec = new NodeSafeExec(config.commandTimeoutMs);
  const runner = new OsascriptRunner(exec, config.commandTimeoutMs);
  const voiceOver = new VoiceOverController({
    runner,
    exec,
    ...(config.commandTimeoutMs !== undefined ? { commandTimeoutMs: config.commandTimeoutMs } : {}),
    ...(config.startTimeoutMs !== undefined ? { startTimeoutMs: config.startTimeoutMs } : {}),
  });
  const safari = new SafariController({
    runner,
    ...(config.commandTimeoutMs !== undefined ? { commandTimeoutMs: config.commandTimeoutMs } : {}),
    ...(config.allowedHosts ? { allowedHosts: config.allowedHosts } : {}),
  });
  return { exec, runner, voiceOver, safari };
}

export type MacAutomation = ReturnType<typeof createMacAutomation>;
