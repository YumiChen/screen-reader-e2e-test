import type { SuiteReport } from "./types.js";
export const toJson = (r: SuiteReport): string => JSON.stringify(r, null, 2) + "\n";
