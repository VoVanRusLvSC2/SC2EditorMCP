import type {
  DoodadTint,
  PlacementLayout,
  PlacementBounds,
  Position3,
  Scale3,
  PlacementPlan,
} from "./types.js";
import type { BrowseWorkspace } from "../browse/workspace.js";
import type { BrowseEntry } from "../browse/types.js";

export interface PlanObjectArgs {
  outsidePlayableReason?: string;
  objectFile?: string;
  componentListFile?: string;
  query?: string;
  id?: string;
  key?: string;
  catalogType?: string;
  position: Position3;
  snapToTerrain?: boolean;
  terrainDirectory?: string;
  maxSlope?: number;
  rotation?: number;
  scale?: number | Scale3;
  owner?: number;
  variation?: number;
  tint?: DoodadTint;
  flags?: Record<string, string>;
  count?: number;
  layout?: PlacementLayout;
  bounds?: PlacementBounds;
}

export type BatchPlacementArgs = {
  outsidePlayableReason?: string;
  objectFile?: string;
  componentListFile?: string;
  objects: Array<
    Omit<PlanObjectArgs, "objectFile" | "componentListFile" | "count" | "layout"> & {
      kind: "Unit" | "Doodad";
    }
  >;
  bounds?: PlacementBounds;
};

export interface PlacementPlanningServices {
  browse: Pick<BrowseWorkspace, "search">;
  resolvePlaceable(
    kind: "Unit" | "Doodad",
    args: { query?: string; id?: string; key?: string; catalogType?: string },
  ): Promise<BrowseEntry>;
  remember(
    input: Omit<
      PlacementPlan,
      "id" | "requestHash" | "createdAt" | "applied" | "sourceSha256" | "diskSha256"
    > & { request: unknown },
  ): Promise<PlacementPlan>;
}
