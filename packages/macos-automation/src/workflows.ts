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
export async function moveToWebContent(
  vo: VoiceOverController,
  safari: SafariController,
  opts: CaptureOptions & { maxSteps?: number } = {},
): Promise<MoveToWebContentResult> {
  await safari.activate(opts.signal);
  const visited: string[] = [];

  const current = await vo.currentAnnouncement(opts.signal ? { signal: opts.signal } : {});
  if (VoiceOverController.isWebArea(current.text)) {
    return { found: true, steps: 0, visited: [current.text ?? ""], interact: await vo.interact(opts) };
  }

  const first = await vo.moveTo("first item", opts);
  if (first.announcement.text === null) {
    throw new AutomationError(ErrorCode.ANNOUNCEMENT_NOT_CAPTURED, "Could not read VoiceOver output while locating web content");
  }
  visited.push(first.announcement.text);
  if (VoiceOverController.isWebArea(first.announcement.text)) {
    return { found: true, steps: 1, visited, interact: await vo.interact(opts) };
  }

  const max = Math.min(opts.maxSteps ?? 20, 60);
  for (let i = 0; i < max; i++) {
    const r = await vo.move("right", opts);
    if (r.announcement.text === null) {
      throw new AutomationError(ErrorCode.ANNOUNCEMENT_NOT_CAPTURED, "Could not read VoiceOver output while locating web content");
    }
    visited.push(r.announcement.text);
    if (VoiceOverController.isWebArea(r.announcement.text)) {
      return { found: true, steps: visited.length, visited, interact: await vo.interact(opts) };
    }
    if (!r.announcement.changed) break;
  }
  return { found: false, steps: visited.length, visited, interact: null };
}
