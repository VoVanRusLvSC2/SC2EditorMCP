export const publicModules = [
  "ui",
  "cutscene",
  "cutscene-preview",
  "text",
  "data",
  "browse",
  "placement",
  "ai",
  "terrain",
  "map",
  "script",
  "recovery",
  "casc",
  "settings",
  "document",
  "mission",
  "assets",
  "lighting",
  "editor",
  "game",
  "live",
  "editor-live",
] as const;
export type PublicModule = (typeof publicModules)[number];

const profiles: Record<string, PublicModule[]> = {
  live: ["ui", "live"],
  "editor-live": ["ui", "editor-live"],
  game: ["game"],
  editor: ["ui", "editor"],
  "cutscene-preview": ["ui", "cutscene", "cutscene-preview", "casc", "assets", "data", "lighting"],
  assets: ["ui", "casc", "assets"],
  minimal: [],
  "focused-data": ["data"],
  "focused-script": ["script"],
  "focused-authoring": ["data", "script"],
  all: [...publicModules],
  "map-builder": [...publicModules],
  workflow: [...publicModules],
  ui: ["ui", "text"],
  cutscene: ["ui", "cutscene", "browse", "data"],
  data: ["ui", "data", "browse"],
  document: ["ui", "document", "casc", "map", "terrain", "settings", "text", "data", "browse"],
  settings: ["ui", "settings", "map", "text"],
  landscape: ["ui", "terrain", "placement", "browse", "data", "map", "casc", "settings", "text"],
  casc: ["ui", "casc", "data", "browse"],
  terrain: ["ui", "terrain", "placement", "browse", "data", "map"],
  script: ["ui", "script", "recovery"],
  recovery: ["recovery"],
  authoring: ["ui", "cutscene", "text", "data", "browse", "placement", "terrain", "map", "script"],
};

export interface ModuleSelection {
  profile: string;
  modules: ReadonlySet<PublicModule>;
  unknown: string[];
  source: "default" | "SC2_MCP_PROFILE" | "SC2_MCP_MODULES";
}

export function resolveModuleSelection(env: NodeJS.ProcessEnv = process.env): ModuleSelection {
  const explicit = env.SC2_MCP_MODULES?.split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (explicit?.length) {
    const known = explicit.filter((entry): entry is PublicModule =>
      (publicModules as readonly string[]).includes(entry),
    );
    return {
      profile: "custom",
      modules: new Set<PublicModule>(["ui", ...known]),
      unknown: explicit.filter((entry) => !(publicModules as readonly string[]).includes(entry)),
      source: "SC2_MCP_MODULES",
    };
  }
  const requested = env.SC2_MCP_PROFILE?.trim().toLowerCase() || "all";
  const selected = profiles[requested] ?? profiles.all;
  return {
    profile: profiles[requested] ? requested : "all",
    modules: new Set(selected),
    unknown: profiles[requested] ? [] : [requested],
    source: env.SC2_MCP_PROFILE ? "SC2_MCP_PROFILE" : "default",
  };
}

export function moduleProfiles() {
  return Object.fromEntries(
    Object.entries(profiles).map(([name, modules]) => [name, [...modules]]),
  );
}
