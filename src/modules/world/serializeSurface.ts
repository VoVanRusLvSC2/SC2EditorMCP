import { writeTerrainShade } from "../terrain/surface/format/formats/vertex-color.js";
import { compileRailways } from "./railways.js";
import { valueNoise } from "../../core/geometry.js";
import { smoothstep } from "./plan.js";
import type { prepareSurface } from "./prepareSurface.js";
import type { shapeRelief } from "./shapeRelief.js";
import type { paintMaterials } from "./paintMaterials.js";
import type { finishDistricts } from "./finishDistricts.js";

export function serializeSurface({
  plan,
  files,
  state,
  freightSoil,
  width,
  height,
  urbanLots,
  textureBanks,
  portSurfaceWorks,
  valhallaFloorObjects,
  portUnits,
  defense,
  signalTerraces,
  ridges,
  regionalMassif,
  regionalRanges,
  regionalUplands,
  regionalOutcrops,
  valleyWall,
  redstoneTalus,
  redstoneWaysides,
  redstoneCliffFinish,
  regionalHills,
  objectivePad,
  escarpments,
  raisedTerraces,
  dryFloors,
  canyons,
  agriaForestCrests,
  ruralWoodland,
  roadsideYards,
  redstoneDrainage,
  redstoneCauseway,
  redstoneLavaArms,
  regionalBaseContours,
  jungleSites,
  jungleStonework,
  jungleWaterworks,
  jungleExpedition,
  lowlands,
  volcanicRims,
  spec,
  transitionTexels,
  regionalGround,
  volcanic,
  regionalGroundTexels,
  region,
}: ReturnType<typeof prepareSurface> &
  ReturnType<typeof shapeRelief> &
  ReturnType<typeof paintMaterials> &
  ReturnType<typeof finishDistricts>) {
  if (plan.railways) files.set("t3HardTile", compileRailways(state, plan.railways));
  if (freightSoil) {
    const shade = new Uint8Array((width + 1) * (height + 1));
    for (let y = 0; y <= height; y++)
      for (let x = 0; x <= width; x++) {
        const here = state.heights.z(x, y);
        const rim = Math.max(
          0,
          ...[
            [3, 0],
            [-3, 0],
            [0, 3],
            [0, -3],
          ].map(
            ([dx, dy]) =>
              state.heights.z(
                Math.max(0, Math.min(width, x + dx)),
                Math.max(0, Math.min(height, y + dy)),
              ) - here,
          ),
        );
        let ruin = 0;
        for (const lot of urbanLots) {
          const d = Math.hypot(x - lot.center.x, y - lot.center.y);
          if (d < 10) ruin = Math.max(ruin, smoothstep(1 - d / 10));
        }
        const grain = valueNoise(x / 13, y / 11, freightSoil.seed + 4);
        shade[y * (width + 1) + x] = Math.round(
          250 - 40 * smoothstep(0.35 + 0.75 * grain) - 93 * ruin - 72 * smoothstep(rim / 3),
        );
      }
    files.set("t3VertCol", Buffer.from(writeTerrainShade(width, height, shade)));
  }
  const used = new Set(
    textureBanks.flatMap(({ layers }) => layers.filter((l) => l.maskWeight > 0).map((l) => l.id)),
  );
  return {
    files,
    portSurfaceWorks,
    valhallaFloorObjects,
    portUnits,
    defense,
    signalTerraces,
    ridges,
    regionalMassif,
    regionalRanges,
    regionalUplands,
    regionalOutcrops,
    valleyWall,
    redstoneTalus,
    redstoneWaysides,
    redstoneCliffFinish,
    regionalHills: regionalHills?.features,
    reliefSelection: regionalHills?.selection,
    objectivePad: regionalHills ? objectivePad : undefined,
    naturalEscarpments: escarpments && {
      before: escarpments.before,
      after: escarpments.after,
      edits: escarpments.edits,
      summits: escarpments.summits.map(({ center, cells }) => ({ center, cells })),
    },
    hillTerraces: raisedTerraces.map(({ center, level, cap }) => ({
      center,
      level,
      upperTier: cap.length > 0,
    })),
    regionalDryFloors: dryFloors?.pockets ?? [],
    redstoneCanyons: canyons?.cuts ?? [],
    agriaForestCrests,
    ruralWoodland,
    roadsideYards,
    redstoneDrainage,
    redstoneCauseway,
    redstoneLavaArms,
    regionalBaseContours,
    jungleSites,
    jungleStonework,
    jungleWaterworks,
    jungleExpedition,
    volcanicLowlands: lowlands?.report,
    volcanicRims: volcanicRims?.edits.length
      ? {
          before: volcanicRims.before,
          after: volcanicRims.after,
          edits: volcanicRims.edits,
        }
      : undefined,
    paintedTextures: [...used].sort(),
    textureBanks,
    ...(spec.blendNaturalBoundaries ? { transitionTexels } : {}),
    ...(regionalGround && volcanic ? { redstoneGroundTexels: regionalGroundTexels } : {}),
    ...(regionalGround && region === "Agria" ? { agriaGroundTexels: regionalGroundTexels } : {}),
  };
}
