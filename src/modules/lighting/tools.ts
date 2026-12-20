import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { LightingWorkspace } from "./workspace.js";
import { terrainAreaSchema } from "../../core/landscapeSchemas.js";

type RGB = [number, number, number];
interface Palette {
  ambient: RGB;
  key: RGB;
  fill: RGB;
  rim: RGB;
  power: RGB;
  elevation: number;
  exposure: number;
  whitePoint: number;
}
const looks: Record<string, Palette> = {
  daylight: {
    ambient: [0.28, 0.3, 0.34],
    key: [1, 0.94, 0.81],
    fill: [0.56, 0.72, 1],
    rim: [1, 0.86, 0.66],
    power: [1.15, 0.42, 0.48],
    elevation: 48,
    exposure: 1,
    whitePoint: 3.2,
  },
  sunset: {
    ambient: [0.24, 0.22, 0.29],
    key: [1, 0.56, 0.27],
    fill: [0.42, 0.65, 1],
    rim: [1, 0.74, 0.36],
    power: [1.68, 0.56, 0.76],
    elevation: 23,
    exposure: 1.08,
    whitePoint: 3.4,
  },
  moonlight: {
    ambient: [0.13, 0.18, 0.27],
    key: [0.49, 0.72, 1],
    fill: [0.39, 0.53, 0.85],
    rim: [0.34, 0.86, 1],
    power: [0.87, 0.32, 0.6],
    elevation: 36,
    exposure: 1.03,
    whitePoint: 2.6,
  },
  overcast: {
    ambient: [0.32, 0.37, 0.42],
    key: [0.87, 0.93, 1],
    fill: [0.7, 0.83, 1],
    rim: [1, 0.88, 0.74],
    power: [0.73, 0.46, 0.32],
    elevation: 56,
    exposure: 0.96,
    whitePoint: 3,
  },
};
const id = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,126}$/);
export const designInput = z.strictObject({
  id,
  parent: id.default("DefaultLight"),
  look: z.enum(["daylight", "sunset", "moonlight", "overcast"]),
  azimuth: z.number().min(-360).max(360).default(135),
  elevation: z.number().min(5).max(85).optional(),
  exposure: z.number().min(0.25).max(3).optional(),
  fillScale: z.number().min(0.1).max(2).default(1),
  accents: z
    .array(
      z.strictObject({
        region: z.union([z.literal(1), z.literal(2), z.literal(3)]),
        area: terrainAreaSchema,
        tone: z.enum(["warm", "cool", "shadow"]),
        blend: z.number().min(0).max(512).default(2),
        strength: z.number().min(0).max(1).default(0.8),
      }),
    )
    .max(3)
    .default([]),
});

// Authors specify the direction TO the sun. LightData stores incoming rays.
function ray(azimuth: number, elevation: number): RGB {
  const a = (azimuth * Math.PI) / 180,
    e = (elevation * Math.PI) / 180;
  return [-Math.cos(a) * Math.cos(e), -Math.sin(a) * Math.cos(e), -Math.sin(e)];
}
const luma = ([r, g, b]: RGB) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function designLight(input: z.input<typeof designInput>) {
  const a = designInput.parse(input);
  if (a.parent.toLowerCase() === a.id.toLowerCase()) throw Error("LIGHTING_PARENT_CYCLE");
  if (new Set(a.accents.map((r) => r.region)).size !== a.accents.length)
    throw Error("LIGHTING_DUPLICATE_REGION");
  const p = looks[a.look],
    exposure = a.exposure ?? p.exposure;
  const directional = [
    {
      index: "Key" as const,
      color: p.key,
      intensity: p.power[0],
      direction: ray(a.azimuth, a.elevation ?? p.elevation),
    },
    {
      index: "Fill" as const,
      color: p.fill,
      intensity: p.power[1] * a.fillScale,
      direction: ray(a.azimuth + 115, 42),
    },
    {
      index: "Back" as const,
      color: p.rim,
      intensity: p.power[2],
      direction: ray(a.azimuth + 205, 22),
    },
  ];
  const regions = a.accents.map(({ region: index, tone }) => {
    const tint: RGB = tone === "warm" ? [1, 0.64, 0.34] : tone === "cool" ? [0.4, 0.78, 1] : p.fill;
    const gain = tone === "shadow" ? 0.55 : 1.22;
    return {
      index,
      useDefault: false,
      ambientColor: p.ambient.map((c, i) => gain * (c * 0.8 + tint[i] * 0.12)),
      directional: directional.map((l) => ({
        index: l.index,
        intensity: l.intensity * gain,
        color: l.color.map((c, i) => c * 0.62 + tint[i] * 0.38),
      })),
    };
  });
  const operations = [
    {
      op: "lighting.preset",
      id: a.id,
      parent: a.parent,
      ambientColor: p.ambient,
      exposure,
      whitePoint: p.whitePoint,
      directional,
      regions,
    },
    { op: "lighting.assign", id: a.id },
    ...a.accents.map(({ tone, ...paint }) => ({ op: "lighting.region_paint", ...paint })),
  ];
  const ground = directional.map((l) => -l.direction[2] * luma(l.color) * l.intensity);
  const lit = ground.reduce((sum, v) => sum + v, luma(p.ambient));
  const contrast = lit / (lit - ground[0]);
  const warnings: string[] = [];
  if (contrast < 1.2) warnings.push("WEAK_KEY_ON_HORIZONTAL_SURFACES");
  if (contrast > 4) warnings.push("DEEP_SHADOWS");
  if (lit * exposure > p.whitePoint) warnings.push("CHECK_HIGHLIGHTS");
  return {
    operations,
    diagnostics: { lit, shadow: lit - ground[0], contrast, warnings },
    policy:
      "Pass operations to terrain.plan. Matching local IDs and region slots are edited. Linear neutral ground estimate only, before tone mapping, inherited multipliers, cube and fog.",
  };
}
export function registerLightingTools(server: McpServer, lighting: LightingWorkspace) {
  server.registerTool(
    "lighting.design",
    {
      description:
        "Design a native map light and optional painted accents for terrain.plan. Sun azimuth in degrees from +X toward +Y. Use a fresh ID and unused region slots.",
      inputSchema: designInput,
      annotations: { readOnlyHint: true },
    },
    async (args) => ({
      content: [{ type: "text" as const, text: JSON.stringify(designLight(args)) }],
    }),
  );
  server.registerTool(
    "lighting.inspect",
    {
      description:
        "Resolve shared native SC2 global lighting from local CASC and project overlays: Key/Fill/Back, ambient cube, HDR controls, source hashes. Read-only; full engine parity is unvalidated.",
      inputSchema: z
        .object({
          preset: z.string().min(1).max(255).default("DefaultLight"),
          stateIndex: z.number().int().min(0).max(63).default(0),
          directory: z.string().default(""),
          packages: z.array(z.string()).max(8).optional(),
        })
        .strict(),
    },
    async (args) => ({
      content: [{ type: "text" as const, text: JSON.stringify(await lighting.inspect(args)) }],
    }),
  );
}
