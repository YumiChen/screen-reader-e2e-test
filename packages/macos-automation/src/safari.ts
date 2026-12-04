import { applescript, str, type AppleScriptRunner, type AppleScriptSource } from "./applescript.js";
import { AutomationError, ErrorCode, Remediation } from "./errors.js";
import { Mutex, realClock, type Clock } from "./mutex.js";

export interface PageState {
  url: string;
  title: string;
}

export interface LoadResult extends PageState {
  waitedMs: number;
  /**
   * Safari exposes no ready state over AppleScript (without "Allow JavaScript
   * from Apple Events", which we deliberately don't need). We wait for URL and
   * title to stop changing, and report that this is how load was judged.
   */
  loadDetection: "url-and-title-stable" | "timeout";
}

export interface SafariControllerOptions {
  runner: AppleScriptRunner;
  clock?: Clock;
  commandTimeoutMs?: number;
  /** Optional allow-list of hostnames (exact or `*.suffix`). Empty = any host. */
  allowedHosts?: readonly string[];
}

const NOT_RUNNING = "__VO_SAFARI_NOT_RUNNING__";
const NO_WINDOW = "__VO_SAFARI_NO_WINDOW__";
const SEP = "\t"; // AppleScript `tab`; URLs never contain a raw tab
const MAX_URL_LENGTH = 2048;

export function validateUrl(raw: string, allowedHosts: readonly string[] = []): URL {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_URL_LENGTH) {
    throw new AutomationError(ErrorCode.INVALID_INPUT, "URL must be a non-empty string up to 2048 characters");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AutomationError(ErrorCode.INVALID_INPUT, "URL is not valid");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AutomationError(ErrorCode.INVALID_INPUT, "Only http and https URLs are allowed");
  }
  if (url.username || url.password) {
    throw new AutomationError(ErrorCode.INVALID_INPUT, "URLs with embedded credentials are not allowed");
  }
  if (allowedHosts.length > 0) {
    const host = url.hostname.toLowerCase();
    const ok = allowedHosts.some((pattern) => {
      const p = pattern.toLowerCase().trim();
      return p.startsWith("*.") ? host === p.slice(2) || host.endsWith(p.slice(1)) : host === p;
    });
    if (!ok) throw new AutomationError(ErrorCode.INVALID_INPUT, `Host ${host} is not in the allowed host list`);
  }
  return url;
}

export class SafariController {
  private readonly runner: AppleScriptRunner;
  private readonly clock: Clock;
  private readonly timeoutMs: number;
  private readonly allowedHosts: readonly string[];
  private readonly mutex = new Mutex();

  constructor(opts: SafariControllerOptions) {
    this.runner = opts.runner;
    this.clock = opts.clock ?? realClock;
    this.timeoutMs = opts.commandTimeoutMs ?? 15_000;
    this.allowedHosts = opts.allowedHosts ?? [];
  }

  /** `application "Safari" is running` never launches Safari. */
  async isRunning(signal?: AbortSignal): Promise<boolean> {
    const out = await this.run(applescript`return application "Safari" is running`, signal);
    return out.trim() === "true";
  }

  async openUrl(rawUrl: string, opts: { signal?: AbortSignal; loadTimeoutMs?: number } = {}): Promise<LoadResult> {
    const url = validateUrl(rawUrl, this.allowedHosts);
    return this.mutex.runExclusive(async () => {
      await this.run(
        applescript`tell application "Safari"
activate
if (count of documents) is 0 then make new document
if (URL of front document) is ${str(url.href)} then
set URL of current tab of front window to "about:blank"
delay 0.1
end if
set URL of front document to ${str(url.href)}
end tell`,
        opts.signal,
      );
      return this.waitForLoad(url.href, opts);
    });
  }

  /** Reloads by re-assigning the current URL (no JavaScript-from-Apple-Events needed). */
  async reload(opts: { signal?: AbortSignal; loadTimeoutMs?: number } = {}): Promise<LoadResult> {
    return this.mutex.runExclusive(async () => {
      const state = await this.readState(opts.signal);
      await this.run(applescript`tell application "Safari" to set URL of front document to ${str(state.url)}`, opts.signal);
      return this.waitForLoad(state.url, opts);
    });
  }

  async getState(signal?: AbortSignal): Promise<PageState> {
    return this.mutex.runExclusive(() => this.readState(signal));
  }

  async activate(signal?: AbortSignal): Promise<void> {
    await this.mutex.runExclusive(async () => {
      await this.readState(signal); // ensures running + window
      await this.run(applescript`tell application "Safari" to activate`, signal);
    });
  }

  async version(signal?: AbortSignal): Promise<string | null> {
    try {
      return (await this.run(applescript`return version of application "Safari"`, signal)).trim() || null;
    } catch {
      return null;
    }
  }

  private async readState(signal?: AbortSignal): Promise<PageState> {
    const out = await this.run(
      applescript`if application "Safari" is not running then return ${str(NOT_RUNNING)}
tell application "Safari"
if (count of documents) is 0 then return ${str(NO_WINDOW)}
set u to URL of front document
set t to name of front document
if u is missing value then set u to ""
if t is missing value then set t to ""
return u & (character id 9) & t
end tell`,
      signal,
    );
    if (out === NOT_RUNNING) {
      throw new AutomationError(ErrorCode.SAFARI_NOT_RUNNING, "Safari is not running", { remediation: Remediation.safariNotRunning });
    }
    if (out === NO_WINDOW) {
      throw new AutomationError(ErrorCode.NO_SAFARI_WINDOW, "Safari has no open window", { remediation: Remediation.safariNotRunning });
    }
    const idx = out.indexOf(SEP);
    return idx === -1 ? { url: out, title: "" } : { url: out.slice(0, idx), title: out.slice(idx + 1) };
  }

  private async waitForLoad(requested: string, opts: { signal?: AbortSignal; loadTimeoutMs?: number }): Promise<LoadResult> {
    const timeout = opts.loadTimeoutMs ?? 15_000;
    const stableMs = 750;
    const t0 = this.clock.now();
    let prev: PageState | null = null;
    let stableSince = t0;
    let navigated = false;
    const requestedOrigin = new URL(requested).origin;
    while (true) {
      const state = await this.readState(opts.signal);
      const now = this.clock.now();
      // Redirects are allowed; we just need to have left about:blank / the previous page.
      if (!navigated && state.url && !state.url.startsWith("about:")) {
        try {
          navigated = state.url === requested || new URL(state.url).origin === requestedOrigin || now - t0 > 2_000;
        } catch {
          navigated = now - t0 > 2_000;
        }
      }
      if (!prev || prev.url !== state.url || prev.title !== state.title) {
        prev = state;
        stableSince = now;
      }
      if (navigated && state.title !== "" && now - stableSince >= stableMs) {
        return { ...state, waitedMs: now - t0, loadDetection: "url-and-title-stable" };
      }
      if (now - t0 >= timeout) {
        return { ...state, waitedMs: now - t0, loadDetection: "timeout" };
      }
      await this.clock.sleep(150, opts.signal);
    }
  }

  private run(script: AppleScriptSource, signal?: AbortSignal): Promise<string> {
    return this.runner.run(script, { target: "Safari", timeoutMs: this.timeoutMs, ...(signal ? { signal } : {}) });
  }
}
