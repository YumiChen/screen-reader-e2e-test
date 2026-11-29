import type { ScenarioReport, StepReport, SuiteReport } from "./types.js";

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const STATUS_LABEL: Record<string, string> = {
  passed: "Passed",
  failed: "Failed",
  error: "Error",
  skipped: "Skipped",
  undefined: "Undefined step",
};

function badge(status: string): string {
  return `<span class="badge s-${esc(status)}">${esc(STATUS_LABEL[status] ?? status)}</span>`;
}

function stepRow(s: StepReport): string {
  const ann =
    s.announcement === undefined
      ? ""
      : s.announcement === null
        ? `<div class="ann missing">No announcement captured</div>`
        : `<div class="ann"><span class="lbl">VoiceOver said</span> <q>${esc(s.announcement)}</q>${s.announcementChanged === false ? ' <em class="muted">(unchanged)</em>' : ""}${s.method ? ` <span class="muted">via ${esc(s.method)}</span>` : ""}</div>`;
  const as = s.assertion
    ? `<div class="assert"><span class="lbl">Expected</span> ${esc(s.assertion.kind)} <q>${esc(s.assertion.expected)}</q> · <span class="lbl">Actual</span> ${s.assertion.actual === null ? "<em>not captured</em>" : `<q>${esc(s.assertion.actual)}</q>`}</div>`
    : "";
  const msg = s.message && s.status !== "passed" ? `<div class="msg">${esc(s.message)}</div>` : "";
  const lim = s.limitations?.length ? `<ul class="lim">${s.limitations.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "";
  return `<li class="step st-${esc(s.status)}"><div class="steph">${badge(s.status)} <strong>${esc(s.keyword)}</strong> ${esc(s.text)} <span class="muted">${s.durationMs} ms</span></div>${ann}${as}${msg}${lim}</li>`;
}

function scenarioBlock(sc: ScenarioReport, i: number): string {
  const open = sc.status === "failed" || sc.status === "error" ? " open" : "";
  return `<details class="scenario sc-${esc(sc.status)}"${open}>
<summary><h3 id="sc-${i}">${badge(sc.status)} ${esc(sc.name)}</h3><span class="muted">${esc(sc.feature)}${sc.mandatory ? "" : " · optional"}${sc.tags.length ? " · " + esc(sc.tags.join(" ")) : ""} · ${sc.durationMs} ms</span></summary>
${sc.error ? `<p class="msg" role="note">${esc(sc.error)}</p>` : ""}
<ol class="steps">${sc.steps.map(stepRow).join("\n")}</ol>
</details>`;
}

export function toHtml(r: SuiteReport): string {
  const env = r.environment as Record<string, unknown>;
  const envRows = [
    ["OS", `${env["os"] ?? "macOS"} ${env["osVersion"] ?? ""}`],
    ["Screen reader", `VoiceOver ${env["voiceOverVersion"] ?? ""}`],
    ["Browser", `Safari ${env["browserVersion"] ?? ""}`],
    ["Driver", `${env["driver"] ?? ""}${env["server"] ? ` (${env["server"]})` : ""}`],
    ["VoiceOver settings", env["voiceOverSettings"] ? JSON.stringify(env["voiceOverSettings"]) : "n/a"],
    ["Started", r.startedAt],
    ["Duration", `${r.durationMs} ms`],
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(r.testSuite)}: VoiceOver accessibility report</title>
<style>
:root{color-scheme:light dark;--fg:#1d1d1f;--bg:#fff;--mut:#6e6e73;--line:#d2d2d7;--pass:#1a7f37;--fail:#c4282f;--err:#9a6700;--skip:#6e6e73;--card:#f5f5f7}
@media (prefers-color-scheme:dark){:root{--fg:#f5f5f7;--bg:#1c1c1e;--mut:#a1a1a6;--line:#3a3a3c;--pass:#4ac26b;--fail:#ff6b6b;--err:#e3b341;--card:#2c2c2e}}
*{box-sizing:border-box}body{font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--fg);background:var(--bg);margin:0 auto;max-width:1100px;padding:24px}
h1{font-size:1.6rem;margin:0 0 4px}h2{font-size:1.15rem;margin:28px 0 8px}h3{display:inline;font-size:1rem;margin:0}
.muted{color:var(--mut);font-size:.88em}.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:.78rem;font-weight:600;border:1px solid currentColor}
.s-passed{color:var(--pass)}.s-failed{color:var(--fail)}.s-error,.s-undefined{color:var(--err)}.s-skipped{color:var(--skip)}
.summary{display:flex;gap:12px;flex-wrap:wrap;margin:12px 0}.tile{background:var(--card);border-radius:10px;padding:10px 16px;min-width:110px}.tile b{display:block;font-size:1.4rem}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{width:180px;color:var(--mut);font-weight:500}
.scenario{border:1px solid var(--line);border-radius:10px;margin:10px 0;padding:8px 14px}.scenario summary{cursor:pointer;display:flex;flex-direction:column;gap:2px}
.steps{list-style:none;padding:0;margin:8px 0}.step{border-top:1px solid var(--line);padding:8px 0}.ann,.assert{margin:4px 0 0 18px;font-family:ui-monospace,Menlo,monospace;font-size:.88em}
.ann.missing{color:var(--err)}.lbl{color:var(--mut);font-family:-apple-system,sans-serif}.msg{color:var(--fail);margin:4px 0 0 18px}.lim{margin:4px 0 0 18px;color:var(--mut);font-size:.85em}
.banner{padding:12px 16px;border-radius:10px;background:var(--card);border-left:4px solid var(--err)}
</style>
</head>
<body>
<header>
<h1>${esc(r.testSuite)}</h1>
<p>${badge(r.status)} <span class="muted">VoiceOver accessibility report · generated ${esc(r.finishedAt)}</span></p>
</header>
<main>
${r.error ? `<p class="banner" role="alert"><strong>Suite did not run:</strong> ${esc(r.error)}</p>` : ""}
<section aria-labelledby="sum"><h2 id="sum">Summary</h2>
<div class="summary">
<div class="tile"><b>${r.summary.total}</b>Scenarios</div>
<div class="tile s-passed"><b>${r.summary.passed}</b>Passed</div>
<div class="tile s-failed"><b>${r.summary.failed}</b>Failed</div>
<div class="tile s-error"><b>${r.summary.errors}</b>Errors</div>
<div class="tile s-skipped"><b>${r.summary.skipped}</b>Skipped</div>
</div></section>
<section aria-labelledby="env"><h2 id="env">Environment</h2>
<table>${envRows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table></section>
<section aria-labelledby="scs"><h2 id="scs">Scenarios</h2>
${r.scenarios.map(scenarioBlock).join("\n")}
</section>
<section aria-labelledby="notes"><h2 id="notes">How to read this report</h2><ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></section>
</main>
</body>
</html>
`;
}
