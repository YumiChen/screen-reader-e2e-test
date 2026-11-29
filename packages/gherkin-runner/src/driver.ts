/** What a step needs from VoiceOver, independent of local vs remote execution. */
export interface StepAnnouncement {
  /** Exact VoiceOver output. null = not captured (never a pass). */
  text: string | null;
  changed: boolean;
  action: string;
  method?: string;
  error?: { code: string; message: string };
  limitations?: string[];
}

export interface FindResult extends StepAnnouncement {
  found: boolean;
  steps: number;
  visited: string[];
}

export const FIND_TYPES = ["heading", "link", "formControl", "list", "table", "graphic", "button", "textField", "landmark"] as const;
export type FindType = (typeof FIND_TYPES)[number];

export interface DriverEnvironment {
  os: string;
  osVersion: string | null;
  screenReader: "VoiceOver";
  voiceOverVersion: string | null;
  browser: "Safari";
  browserVersion: string | null;
  voiceOverSettings: Record<string, unknown> | null;
  driver: "mcp" | "local";
  server?: string;
}

export interface HealthResult {
  ready: boolean;
  failures: string[];
}

export interface VoiceOverDriver {
  readonly kind: "mcp" | "local";
  healthCheck(): Promise<HealthResult>;
  openSession(name: string): Promise<void>;
  closeSession(): Promise<void>;
  startVoiceOver(): Promise<StepAnnouncement>;
  openUrl(url: string, opts: { moveToWebContent: boolean }): Promise<StepAnnouncement>;
  moveToWebContent(): Promise<StepAnnouncement>;
  move(kind: "next" | "previous" | "first" | "last"): Promise<StepAnnouncement>;
  activate(): Promise<StepAnnouncement>;
  interact(): Promise<StepAnnouncement>;
  stopInteracting(): Promise<StepAnnouncement>;
  find(type: FindType, direction: "next" | "previous"): Promise<FindResult>;
  findByText(text: string, opts: { maxSteps: number; type?: FindType; direction?: "next" | "previous" }): Promise<FindResult>;
  currentAnnouncement(): Promise<StepAnnouncement>;
  environment(): Promise<DriverEnvironment>;
}
