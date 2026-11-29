import { readFile } from "node:fs/promises";
import { AstBuilder, GherkinClassicTokenMatcher, Parser, compile } from "@cucumber/gherkin";
import { IdGenerator, type GherkinDocument } from "@cucumber/messages";

export interface ParsedStep {
  keyword: string;
  text: string;
}

export interface ParsedScenario {
  feature: string;
  name: string;
  uri: string;
  tags: string[];
  steps: ParsedStep[];
}

function keywordIndex(doc: GherkinDocument): Map<string, string> {
  const map = new Map<string, string>();
  const visitSteps = (steps: readonly { id: string; keyword: string }[]) => steps.forEach((s) => map.set(s.id, s.keyword.trim()));
  for (const child of doc.feature?.children ?? []) {
    if (child.background) visitSteps(child.background.steps);
    if (child.scenario) visitSteps(child.scenario.steps);
    if (child.rule) {
      for (const rc of child.rule.children) {
        if (rc.background) visitSteps(rc.background.steps);
        if (rc.scenario) visitSteps(rc.scenario.steps);
      }
    }
  }
  return map;
}

/** Parse a feature into executable scenarios (Background and Outline examples expanded). */
export function parseFeature(source: string, uri: string): ParsedScenario[] {
  const newId = IdGenerator.uuid();
  const parser = new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher());
  const doc = parser.parse(source);
  const pickles = compile(doc, uri, newId);
  const keywords = keywordIndex(doc);
  return pickles.map((p) => ({
    feature: doc.feature?.name ?? uri,
    name: p.name,
    uri,
    tags: p.tags.map((t) => t.name),
    steps: p.steps.map((s) => ({ keyword: keywords.get(s.astNodeIds[0] ?? "") ?? "*", text: s.text })),
  }));
}

export async function parseFeatureFile(path: string): Promise<ParsedScenario[]> {
  return parseFeature(await readFile(path, "utf8"), path);
}
