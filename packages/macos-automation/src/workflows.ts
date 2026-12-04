import { AutomationError, ErrorCode } from "./errors.js";
import type { SafariController } from "./safari.js";
import { VoiceOverController, type ActionResult, type CaptureOptions } from "./voiceover.js";

export interface MoveToWebContentResult {
  found: boolean;
  steps: number;
  visited: string[];
  interact: ActionResult | null;
}

/**
 * Put the VoiceOver cursor inside Safari's web area.
 *
 * AppleScript has no "go to web content" command. This activates Safari, jumps
 * to the first item in the window, and steps right until VoiceOver's own
 * announcement names the web area ("… HTML content" / "web content"). Then it
 * interacts into it. If VoiceOver never announces the web area, the result is
 * `found: false`; we don't pretend we got there.
 *
 * Needs validation on each macOS/Safari version: the marker wording comes from
 * VoiceOver's English role descriptions.
 */
const IN_PREFIX = /^\s*in\b/i;

/** True when VoiceOver is focused ON the web area container (ready to interact into it), not already inside it. */
function isOnWebArea(announcement: string | null): boolean {
  return VoiceOverController.isWebArea(announcement) && !IN_PREFIX.test(announcement ?? "");
}

export async function moveToWebContent(
  vo: VoiceOverController,
  safari: SafariController,
  opts: CaptureOptions & { maxSteps?: number } = {},
): Promise<MoveToWebContentResult> {
  await safari.activate(opts.signal);
  const visited: string[] = [];

  const current = await vo.currentAnnouncement(opts.signal ? { signal: opts.signal } : {});
  if (isOnWebArea(current.text)) {
    return { found: true, steps: 0, visited: [current.text ?? ""], interact: await vo.interact(opts) };
  }

  // Unwind any active interaction (e.g. a prior scenario left the VO cursor
  // inside the web area or a nested dialog) so we either land back on the web
  // area container or reach the top level of Safari's window.
  const unwindOpts: CaptureOptions = { ...opts, settleTimeoutMs: Math.min(opts.settleTimeoutMs ?? 2_000, 800) };
  for (let depth = 0; depth < 6; depth++) {
    const out = await vo.stopInteracting(unwindOpts);
    if (out.announcement.text === null) {
      throw new AutomationError(ErrorCode.ANNOUNCEMENT_NOT_CAPTURED, "Could not read VoiceOver output while locating web content");
    }
    visited.push(out.announcement.text);
    if (isOnWebArea(out.announcement.text)) {
      return { found: true, steps: visited.length, visited, interact: await vo.interact(opts) };
    }
    if (!out.announcement.changed) break;
  }

  const first = await vo.moveTo("first item", opts);
  if (first.announcement.text === null) {
    throw new AutomationError(ErrorCode.ANNOUNCEMENT_NOT_CAPTURED, "Could not read VoiceOver output while locating web content");
  }
  visited.push(first.announcement.text);
  if (isOnWebArea(first.announcement.text)) {
    return { found: true, steps: visited.length, visited, interact: await vo.interact(opts) };
  }

  const max = Math.min(opts.maxSteps ?? 20, 60);
  for (let i = 0; i < max; i++) {
    const r = await vo.move("right", opts);
    if (r.announcement.text === null) {
      throw new AutomationError(ErrorCode.ANNOUNCEMENT_NOT_CAPTURED, "Could not read VoiceOver output while locating web content");
    }
    visited.push(r.announcement.text);
    if (isOnWebArea(r.announcement.text)) {
      return { found: true, steps: visited.length, visited, interact: await vo.interact(opts) };
    }
    if (!r.announcement.changed) break;
  }
  return { found: false, steps: visited.length, visited, interact: null };
}
