#!/usr/bin/env node
// Build release/voiceover-testing-skill-<version>.zip containing only skills/voiceover-testing/.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const skillMd = readFileSync(join(root, "skills/voiceover-testing/SKILL.md"), "utf8");
const fm = /^---\n([\s\S]*?)\n---/.exec(skillMd)?.[1] ?? "";
if (!/^name: voiceover-testing$/m.test(fm) || !/^description: .{20,}/m.test(fm)) throw new Error("SKILL.md frontmatter invalid");
const version = /version: "([^"]+)"/.exec(fm)?.[1] ?? "0.0.0";
const out = join(root, "release", `voiceover-testing-skill-${version}.zip`);
mkdirSync(dirname(out), { recursive: true });
rmSync(out, { force: true });
execFileSync("zip", ["-r", "-X", out, "voiceover-testing", "-x", "*.DS_Store"], { cwd: join(root, "skills"), stdio: "inherit" });
console.log(`Wrote ${out}`);
