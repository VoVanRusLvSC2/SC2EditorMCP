import * as z from "zod/v4";
import { terrainAreaSchema, terrainPointSchema } from "../../core/landscapeSchemas.js";
import type { TerrainWorkspace } from "../terrain/workspace.js";
import { checkGroupClearance, measuredFootprintsIntersect } from "../../core/groupClearance.js";
import { measuredObjects } from "./measuredGroups.js";
import { exclusion } from "./locationSchemas.js";
import type { DecorPalette } from "./decorPalette.js";
import type { PlacementWorkspace } from "./workspace.js";
import { aimedLightPoses } from "./aimDecorLight.js";

const candidateSchema = z
  .object({
    actor: z.string().min(1).max(500).describe("Exact Actor ID or exact Browse key."),
    variation: z.number().int().min(0).max(9999).default(0),
  })
  .strict();

export const decorFitSchema = z
  .object({
    area: terrainAreaSchema.describe("The surveyed worksite available for the group."),
    routes: z
      .array(
        z
          .object({
            points: z.array(terrainPointSchema).min(2).max(20),
            width: z.number().positive().describe("Full width of the strip to keep clear."),
          })
          .strict(),
      )
      .min(1)
      .max(8),
    exclusions: z.array(exclusion).max(32).default([]),
    maxSlope: z.number().nonnegative().default(1),
    slots: z
      .array(
        z
          .object({
            role: z.string().min(1).max(80),
            position: terrainPointSchema,
            rotation: z
              .number()
              .finite()
              .default(0)
              .describe("Native rotation in radians. Ignored when aiming a light."),
            aimLight: z
              .object({
                target: terrainPointSchema,
                maxShift: z.number().nonnegative().max(12).default(3),
              })
              .strict()
              .optional()
              .describe(
                "Aim an M3 spotlight onto the ground at the target. The lamp may move up to maxShift from the suggested position.",
              ),
            scale: z.number().positive().max(3).default(1),
            maxSpan: z
              .number()
              .positive()
              .optional()
              .describe("Maximum length or width in the model's axes at placement scale."),
            candidates: z.array(candidateSchema).min(1).max(8),
          })
          .strict(),
      )
      .min(1)
      .max(24),
  })
  .strict();

type FitRequest = z.output<typeof decorFitSchema>;
type ModelSource = Pick<DecorPalette, "resolve">;
type Surface = Awaited<ReturnType<TerrainWorkspace["surface"]>>;

export async function selectDecor(
  request: FitRequest,
  surface: Surface,
  resolve: ModelSource["resolve"],
) {
  const measurements = new Map<string, ReturnType<ModelSource["resolve"]>>();
  const objects: ReturnType<typeof measuredObjects> = [];
  const selected: Array<{
    role: string;
    actor: string;
    variation: number;
    asset: string;
    sha256: string;
    dimensions: { width: number; depth: number; height: number };
    corners: Array<{ x: number; y: number }>;
    position: { x: number; y: number; z: number };
    rotation: number;
    aimLight?: { target: { x: number; y: number }; evidence: string };
  }> = [];
  const rejected: Array<{
    role: string;
    actor: string;
    variation: number;
    reason: string;
    dimensions?: (typeof selected)[number]["dimensions"];
  }> = [];

  for (const slot of request.slots) {
    let placed = false;
    for (const candidate of slot.candidates) {
      let scaled: (typeof selected)[number]["dimensions"] | undefined;
      try {
        const id = JSON.stringify([candidate, !!slot.aimLight]);
        let promise = measurements.get(id);
        if (!promise) {
          promise = resolve(
            {
              key: candidate.actor.startsWith("Actor:") ? candidate.actor : undefined,
              id: candidate.actor.startsWith("Actor:") ? undefined : candidate.actor,
              variation: candidate.variation,
              preview: false,
            },
            !!slot.aimLight,
          );
          measurements.set(id, promise);
        }
        const model = await promise;
        const { bounds, dimensions } = model.measured.measurement;
        scaled = {
          width: dimensions.width * slot.scale,
          depth: dimensions.depth * slot.scale,
          height: dimensions.height * slot.scale,
        };
        const poses = slot.aimLight
          ? aimedLightPoses(
              slot.aimLight,
              slot.position,
              model.measured.spotBeams ?? [],
              model.scales.combined.map(
                (scale) => scale * slot.scale,
              ) as import("../assets/transform.js").Vec3,
              surface,
            )
          : [slot];
        let lastError: unknown;
        for (const pose of poses) {
          try {
            let corners: Array<{ x: number; y: number }> = [];
            const sample = measuredObjects(
              {
                anchor: pose.position,
                angle: 0,
                maxSlope: request.maxSlope,
                members: [
                  {
                    id: model.actor.id,
                    key: model.actor.key,
                    heightOffset: 0,
                    variation: candidate.variation,
                    rotation: pose.rotation,
                    scale: slot.scale,
                    boundsFrame: "member",
                    offset: { x: 0, y: 0 },
                    horizontalBounds: {
                      minX: bounds.min[0],
                      maxX: bounds.max[0],
                      minY: bounds.min[1],
                      maxY: bounds.max[1],
                    },
                  },
                ],
              },
              surface,
              (geometry) => {
                checkGroupClearance(geometry, request.area, request.routes, request.exclusions);
                if (Math.max(scaled!.width, scaled!.depth) > (slot.maxSpan ?? Infinity))
                  throw Error("DECOR_TOO_LARGE_FOR_ROLE");
                if (
                  selected.some(({ corners }) =>
                    measuredFootprintsIntersect(corners, geometry.corners),
                  )
                )
                  throw Error("DECOR_INTERSECTS_PLANNED_MEMBER");
                corners = geometry.corners;
              },
            );
            const [object] = sample;
            objects.push(object);
            selected.push({
              role: slot.role,
              actor: model.actor.id,
              variation: candidate.variation,
              asset: model.measured.file,
              sha256: model.measured.sha256,
              dimensions: scaled,
              position: object.position,
              rotation: pose.rotation,
              ...(slot.aimLight
                ? {
                    aimLight: {
                      target: slot.aimLight.target,
                      evidence: "M3 LITE opaque spot rays from inverse bind pose",
                    },
                  }
                : {}),
              corners,
            });
            placed = true;
            break;
          } catch (error) {
            lastError = error;
          }
        }
        if (!placed) throw lastError;
        break;
      } catch (error) {
        rejected.push({
          role: slot.role,
          actor: candidate.actor,
          variation: candidate.variation,
          reason: error instanceof Error ? error.message : String(error),
          ...(scaled ? { dimensions: scaled } : {}),
        });
      }
    }
    if (!placed) return { failedRole: slot.role, selected, rejected, objects: undefined };
  }
  return { selected, rejected, objects };
}

export async function planDecorGroup(
  input: z.input<typeof decorFitSchema>,
  terrain: TerrainWorkspace,
  palette: DecorPalette,
  placement: PlacementWorkspace,
) {
  const request = decorFitSchema.parse(input);
  return placement.workspace.withReadSet(() =>
    palette.browse.withSnapshot(async () => {
      const surface = await terrain.surface();
      const { minX, minY, maxX, maxY } = surface.bounds;
      if (
        request.routes.some(({ points }) =>
          points.some(({ x, y }) => x < minX || x > maxX || y < minY || y > maxY),
        )
      )
        throw Error("DECOR_ROUTE_OUTSIDE_TERRAIN");
      const { objects, ...fit } = await selectDecor(
        request,
        surface,
        palette.resolve.bind(palette),
      );
      if (!objects) return { planned: false, ...fit };
      const plan = await placement.addBatch({ objects, bounds: surface.bounds });
      Object.assign(plan.sourceSha256, surface.sourceSha256);
      Object.assign(plan.diskSha256, surface.diskSha256);
      return {
        planned: true,
        planId: plan.id,
        ...fit,
        clearance: "Measured rotated mesh bounds clear the specified route strips.",
        runtimePathing: "not_checked",
      };
    }),
  );
}
