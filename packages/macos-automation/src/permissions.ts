import { access, constants } from "node:fs/promises";
import { userInfo, platform } from "node:os";
import { applescript, type AppleScriptRunner } from "./applescript.js";
import { Remediation, isAutomationError } from "./errors.js";
import type { SafeExec } from "./exec.js";

export type CheckStatus = "pass" | "fail" | "warn" | "skip";

/**
 * How a requirement can be satisfied:
 * - automatic: the bootstrap script can do it.
 * - mdm: can be pre-approved with a device-management PPPC profile (user-approved MDM).
 * - interactive: a person must approve it in the logged-in GUI session.
 * - host: a machine/hosting decision (OS version, hardware, auto-login).
 */
export type Provisioning = "automatic" | "mdm" | "interactive" | "host" | "mdm-or-interactive";

export interface PreflightCheck {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
  required: boolean;
  provisioning: Provisioning;
  remediation?: string;
}

export interface PreflightReport {
  ok: boolean;
  generatedAt: string;
  environment: {
    platform: string;
    macosVersion: string | null;
    macosBuild: string | null;
    arch: string | null;
    virtualMachine: boolean | null;
    nodeVersion: string;
    user: string;
    consoleUser: string | null;
    sessionType: string | null;
    sipEnabled: boolean | null;
    voiceOverVersion: string | null;
    safariVersion: string | null;
  };
  checks: PreflightCheck[];
}

export interface PreflightOptions {
  exec: SafeExec;
  runner: AppleScriptRunner;
  /**
   * Send harmless Apple events to System Events (and to VoiceOver/Safari if
   * they're already running) to test TCC permissions. The first probe can show
   * a consent prompt on the Mac; that is macOS's supported approval path.
   */
  probePermissions?: boolean;
  probeTimeoutMs?: number;
  /** Injectable for tests; defaults to fs.access. */
  fileExists?: (path: string) => Promise<boolean>;
}

export const VOICEOVER_APP = "/System/Library/CoreServices/VoiceOver.app";
export const VOICEOVER_APPLESCRIPT_DB_FILE = "/private/var/db/Accessibility/.VoiceOverAppleScriptEnabled";
export const SAFARI_APP = "/Applications/Safari.app";
export const MIN_MACOS_MAJOR = 13;

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function runPreflight(opts: PreflightOptions): Promise<PreflightReport> {
  const { exec, runner } = opts;
  const probe = opts.probePermissions ?? true;
  const exists = opts.fileExists ?? fileExists;
  const probeTimeoutMs = opts.probeTimeoutMs ?? 8_000;
  const checks: PreflightCheck[] = [];
  const add = (c: PreflightCheck) => checks.push(c);
  const read = async (bin: Parameters<SafeExec["run"]>[0], args: string[]): Promise<string | null> => {
    try {
      const r = await exec.run(bin, args, { timeoutMs: 5_000 });
      return r.exitCode === 0 ? r.stdout.trim() : null;
    } catch {
      return null;
    }
  };

  const env: PreflightReport["environment"] = {
    platform: platform(),
    macosVersion: null,
    macosBuild: null,
    arch: null,
    virtualMachine: null,
    nodeVersion: process.versions.node,
    user: userInfo().username,
    consoleUser: null,
    sessionType: null,
    sipEnabled: null,
    voiceOverVersion: null,
    safariVersion: null,
  };

  if (env.platform !== "darwin") {
    add({
      id: "platform",
      title: "macOS host",
      status: "fail",
      required: true,
      provisioning: "host",
      detail: `Running on ${env.platform}. VoiceOver automation requires macOS; it cannot run in Linux containers.`,
      remediation: "Run the server on a Mac (physical or cloud Mac with a GUI session).",
    });
    return { ok: false, generatedAt: new Date().toISOString(), environment: env, checks };
  }

  // --- OS and hardware
  env.macosVersion = await read("sw_vers", ["-productVersion"]);
  env.macosBuild = await read("sw_vers", ["-buildVersion"]);
  env.arch = await read("uname", ["-m"]);
  const vmm = await read("sysctl", ["-n", "kern.hv_vmm_present"]);
  env.virtualMachine = vmm === null ? null : vmm === "1";
  const major = Number(env.macosVersion?.split(".")[0] ?? NaN);
  add({
    id: "macos-version",
    title: "macOS version",
    status: Number.isNaN(major) ? "warn" : major >= MIN_MACOS_MAJOR ? "pass" : "warn",
    required: false,
    provisioning: "host",
    detail: `macOS ${env.macosVersion ?? "unknown"} (${env.macosBuild ?? "?"})`,
    ...(major < MIN_MACOS_MAJOR ? { remediation: `Tested baseline is macOS ${MIN_MACOS_MAJOR}+. Older versions may differ in VoiceOver wording and scripting.` } : {}),
  });
  add({
    id: "hardware",
    title: "Hardware / virtualisation",
    status: env.virtualMachine ? "warn" : "pass",
    required: false,
    provisioning: "host",
    detail: `${env.arch ?? "unknown arch"}, ${env.virtualMachine === null ? "virtualisation unknown" : env.virtualMachine ? "virtual machine" : "bare metal"}`,
    ...(env.virtualMachine
      ? { remediation: "VoiceOver runs in macOS VMs, but TCC approval needs GUI access (VNC/Screen Sharing) and some hosts have no audio device. Validate on the actual image." }
      : {}),
  });

  // --- GUI session
  env.sessionType = await read("launchctl", ["managername"]);
  env.consoleUser = await read("stat", ["-f", "%Su", "/dev/console"]);
  const guiOk = env.sessionType === "Aqua" && env.consoleUser === env.user;
  add({
    id: "gui-session",
    title: "Logged-in graphical session",
    status: guiOk ? "pass" : "fail",
    required: true,
    provisioning: "host",
    detail: `session=${env.sessionType ?? "unknown"}, console user=${env.consoleUser ?? "unknown"}, process user=${env.user}`,
    ...(guiOk
      ? {}
      : {
          remediation:
            "VoiceOver needs the Aqua session of the console user. Run the server as a per-user LaunchAgent (not a LaunchDaemon, not over plain SSH) " +
            "for a user who is logged in at the console. On headless cloud Macs, configure automatic login and keep the session unlocked.",
        }),
  });

  // --- SIP (informational; must stay enabled)
  const sip = await read("csrutil", ["status"]);
  env.sipEnabled = sip === null ? null : /enabled/.test(sip);
  add({
    id: "sip",
    title: "System Integrity Protection",
    status: env.sipEnabled === false ? "warn" : "pass",
    required: false,
    provisioning: "host",
    detail: sip ?? "unknown",
    ...(env.sipEnabled === false ? { remediation: "This platform does not need SIP disabled. Re-enable it for a production worker." } : {}),
  });

  // --- VoiceOver
  const voPresent = await exists(VOICEOVER_APP);
  env.voiceOverVersion = await read("defaults", ["read", `${VOICEOVER_APP}/Contents/Info`, "CFBundleShortVersionString"]);
  add({
    id: "voiceover-installed",
    title: "VoiceOver available",
    status: voPresent ? "pass" : "fail",
    required: true,
    provisioning: "host",
    detail: voPresent ? `VoiceOver ${env.voiceOverVersion ?? ""} at ${VOICEOVER_APP}`.trim() : "VoiceOver.app not found",
  });

  const pref = await read("defaults", ["read", "com.apple.VoiceOver4/default", "SCREnableAppleScript"]);
  const dbFile = await exists(VOICEOVER_APPLESCRIPT_DB_FILE);
  // On macOS 15+ (Sequoia), VoiceOver Utility creates the SIP-protected dbFile
  // without writing SCREnableAppleScript to com.apple.VoiceOver4/default.
  const asEnabled = dbFile && pref !== "0";
  add({
    id: "voiceover-applescript",
    title: "VoiceOver AppleScript control",
    status: asEnabled ? "pass" : "fail",
    required: true,
    provisioning: "interactive",
    detail: `SCREnableAppleScript=${pref ?? "unset"}, ${VOICEOVER_APPLESCRIPT_DB_FILE} ${dbFile ? "present" : "missing"}`,
    ...(asEnabled ? {} : { remediation: Remediation.voiceOverAppleScript }),
  });

  // --- Safari
  const safariPresent = await exists(SAFARI_APP);
  env.safariVersion = await read("defaults", ["read", `${SAFARI_APP}/Contents/Info`, "CFBundleShortVersionString"]);
  add({
    id: "safari-installed",
    title: "Safari available",
    status: safariPresent ? "pass" : "fail",
    required: true,
    provisioning: "host",
    detail: safariPresent ? `Safari ${env.safariVersion ?? ""}`.trim() : "Safari.app not found",
  });

  // --- Developer tools
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  const xcode = await read("xcodeSelect", ["-p"]);
  add({
    id: "developer-tools",
    title: "Developer tools",
    status: nodeMajor >= 20 ? "pass" : "fail",
    required: true,
    provisioning: "automatic",
    detail: `node ${process.versions.node}; osascript ${(await exists("/usr/bin/osascript")) ? "present" : "missing"}; xcode-select ${xcode ?? "not configured (optional)"}`,
    ...(nodeMajor >= 20 ? {} : { remediation: "Install Node.js 20 LTS or newer (bootstrap.sh can do this)." }),
  });

  // --- TCC probes
  if (!probe) {
    for (const [id, title] of [
      ["accessibility", "Accessibility permission (System Events keystrokes)"],
      ["automation-voiceover", "Automation permission: VoiceOver"],
      ["automation-safari", "Automation permission: Safari"],
    ] as const) {
      add({ id, title, status: "skip", required: true, provisioning: "mdm-or-interactive", detail: "Not probed (probePermissions=false)" });
    }
  } else {
    // Reading window names of the frontmost process needs assistive access
    // and Automation for System Events.
    add(
      await probeCheck(
        runner,
        "accessibility",
        "Accessibility permission (System Events keystrokes)",
        applescript`tell application "System Events" to tell (first process whose frontmost is true) to get name of every window`,
        "System Events",
        probeTimeoutMs,
        "mdm-or-interactive",
      ),
    );

    const voRunning = (await exec.run("pgrep", ["-x", "VoiceOver"], { timeoutMs: 5_000 }).catch(() => null))?.exitCode === 0;
    if (voRunning) {
      add(
        await probeCheck(
          runner,
          "automation-voiceover",
          "Automation permission: VoiceOver",
          applescript`tell application "VoiceOver" to return content of last phrase`,
          "VoiceOver",
          probeTimeoutMs,
          "mdm-or-interactive",
        ),
      );
    } else {
      add({
        id: "automation-voiceover",
        title: "Automation permission: VoiceOver",
        status: "skip",
        required: true,
        provisioning: "mdm-or-interactive",
        detail: "VoiceOver is not running; probe skipped so preflight doesn't start it. Re-run with VoiceOver on, or call voiceover_start.",
      });
    }

    const safariRunning = await runner
      .run(applescript`return application "Safari" is running`, { timeoutMs: probeTimeoutMs })
      .then((o) => o.trim() === "true")
      .catch(() => false);
    if (safariRunning) {
      add(
        await probeCheck(
          runner,
          "automation-safari",
          "Automation permission: Safari",
          applescript`tell application "Safari" to return count of documents`,
          "Safari",
          probeTimeoutMs,
          "mdm-or-interactive",
        ),
      );
    } else {
      add({
        id: "automation-safari",
        title: "Automation permission: Safari",
        status: "skip",
        required: true,
        provisioning: "mdm-or-interactive",
        detail: "Safari is not running; probe skipped. It will be requested on first voiceover_open_url.",
      });
    }
  }

  return {
    ok: checks.every((c) => c.status !== "fail"),
    generatedAt: new Date().toISOString(),
    environment: env,
    checks,
  };
}

async function probeCheck(
  runner: AppleScriptRunner,
  id: string,
  title: string,
  script: ReturnType<typeof applescript>,
  target: string,
  timeoutMs: number,
  provisioning: Provisioning,
): Promise<PreflightCheck> {
  try {
    await runner.run(script, { target, timeoutMs });
    return { id, title, status: "pass", required: true, provisioning, detail: `Apple events to ${target} accepted` };
  } catch (e) {
    const code = isAutomationError(e) ? e.code : "UNKNOWN";
    const remediation = isAutomationError(e) && e.details.remediation ? e.details.remediation : undefined;
    const timedOut = code === "TIMEOUT";
    return {
      id,
      title,
      status: "fail",
      required: true,
      provisioning,
      detail: timedOut
        ? `No response from ${target} within ${timeoutMs} ms. A consent dialog may be waiting on the Mac's screen.`
        : `${code}: ${isAutomationError(e) ? e.message : String(e)}`,
      ...(remediation ? { remediation } : timedOut ? { remediation: "Approve the pending dialog in the GUI session, then re-run preflight." } : {}),
    };
  }
}

export function formatPreflight(report: PreflightReport): string {
  const icon: Record<CheckStatus, string> = { pass: "PASS", fail: "FAIL", warn: "WARN", skip: "SKIP" };
  const lines = [`VoiceOver worker preflight: ${report.ok ? "READY" : "NOT READY"}`, ""];
  for (const c of report.checks) {
    lines.push(`[${icon[c.status]}] ${c.title}: ${c.detail}`);
    if (c.remediation && c.status !== "pass") lines.push(`       -> ${c.remediation} (${c.provisioning})`);
  }
  return lines.join("\n");
}
