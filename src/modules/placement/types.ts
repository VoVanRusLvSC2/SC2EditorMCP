import type { BrowseEvidence, BrowseSearchResult } from "../browse/types.js";

import type {
  Position3,
  PlacementMutation,
  PlacementValidationIssue,
} from "../../core/formats/placementTypes.js";
export type {
  Position3,
  Scale3,
  DoodadTint,
  TintAssignment,
  PlacementObject,
  PlacementMutation,
  PlacementValidationIssue,
} from "../../core/formats/placementTypes.js";
export interface PlacementBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  minZ?: number;
  maxZ?: number;
}
export type PlacementArea =
  | { type: "polygon"; points: Array<{ x: number; y: number }>; z: number }
  | { type: "circle"; center: Position3; radius: number }
  | {
      type: "rectangle";
      minX: number;
      minY: number;
      maxX: number;
      maxY: number;
      z: number;
    };
export type ExclusionZone =
  | { type: "circle"; center: { x: number; y: number }; radius: number }
  | {
      type: "rectangle";
      minX: number;
      minY: number;
      maxX: number;
      maxY: number;
    };

export interface LocationRoute {
  points: Array<{ x: number; y: number }>;
  width: number;
  texture?: string;
  flatten?: boolean;
  height?: number;
  edgeBlend?: number;
}

export interface PlacementValidationReport {
  valid: boolean;
  errors: number;
  warnings: number;
  issues: PlacementValidationIssue[];
  editorVisibility: {
    placedObjects: number;
    placedUnits: number | null;
    placedDoodads: number | null;
    unitPresence: "UNREADABLE_OBJECTS" | "NO_PLACED_UNITS" | "PLACED_UNITS_PRESENT";
    editorLayerState: "UNOBSERVABLE";
    nativeRendering: "NOT_VERIFIED";
    runtimeCreation: "NOT_INSPECTED";
    hint: string;
  };
  checks: {
    xml: "PASS" | "FAIL";
    duplicateIds: "PASS" | "FAIL";
    bounds: "PASS" | "FAIL" | "UNAVAILABLE";
    dependency: "PASS" | "FAIL" | "UNAVAILABLE";
    minimumDistance: "PASS" | "FAIL" | "UNAVAILABLE";
    pathing: "UNAVAILABLE";
    runtimeCollision: "UNAVAILABLE";
  };
}

export interface PlacementPlan {
  id: string;
  requestHash: string;
  createdAt: string;
  objectFile: string;
  componentListFile: string;
  sourceSha256: Record<string, string>;
  diskSha256: Record<string, string>;
  operations: PlacementMutation[];
  candidates: BrowseSearchResult[];
  seed?: number;
  minimumDistance?: number;
  bounds?: PlacementBounds;
  evidence: BrowseEvidence[];
  warnings: string[];
  applied: boolean;
  appliedAt?: string;
}

export type PlacementLayout =
  | { type: "single" }
  | { type: "line"; spacing: number; angle?: number }
  | { type: "grid"; columns: number; spacingX: number; spacingY: number }
  | { type: "circle"; radius: number; startAngle?: number }
  | {
      type: "scatter";
      area: PlacementArea;
      minimumDistance?: number;
      seed?: number;
      exclusionZones?: ExclusionZone[];
    };

export type LocationType =
  | "forest"
  | "desert"
  | "city"
  | "village"
  | "industrial"
  | "militaryBase"
  | "ruins"
  | "swamp"
  | "cave"
  | "alien"
  | "terran"
  | "protoss"
  | "zerg"
  | "mixedNature"
  | "custom";
