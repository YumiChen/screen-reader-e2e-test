import { readFile } from "node:fs/promises";
import { z } from "zod";

export const RunnerConfigSchema = z
  .object({
    /** Base URL for relative paths and page aliases. */
    baseUrl: z.string().url().optional(),
    /** Page aliases used by "Given I am on the <alias> page". */
    pages: z.record(z.string(), z.string()).default({}),
    /** Max VoiceOver moves when searching by text. */
    maxSteps: z.number().int().min(1).max(500).default(60),
    caseSensitive: z.boolean().default(false),
    /** After opening a page, move the VO cursor into the web area. */
    moveToWebContent: z.boolean().default(true),
    /** Stop VoiceOver at the end of the run if the runner started it. */
    suiteName: z.string().optional(),
  })
  .strict();

export type RunnerConfig = z.infer<typeof RunnerConfigSchema>;

export async function loadRunnerConfig(path?: string): Promise<RunnerConfig> {
  if (!path) return RunnerConfigSchema.parse({});
  const raw = JSON.parse(await readFile(path, "utf8")) as unknown;
  return RunnerConfigSchema.parse(raw);
}

export function resolvePage(nameOrUrl: string, cfg: RunnerConfig): string {
  const alias = cfg.pages[nameOrUrl] ?? cfg.pages[nameOrUrl.toLowerCase()] ?? cfg.pages[nameOrUrl.toLowerCase().replace(/\s+/g, "-")];
  const target = alias ?? nameOrUrl;
  if (/^https?:\/\//i.test(target)) return target;
  if (!cfg.baseUrl) throw new Error(`Cannot resolve "${nameOrUrl}": not a page alias or absolute URL, and no baseUrl configured`);
  if (!alias && !target.startsWith("/")) throw new Error(`Unknown page "${nameOrUrl}". Add it to "pages" in the runner config.`);
  return new URL(target, cfg.baseUrl).href;
}
