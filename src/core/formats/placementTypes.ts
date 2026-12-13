export interface Position3 {
  x: number;
  y: number;
  z: number;
}
export interface Scale3 {
  x: number;
  y: number;
  z: number;
}
export interface DoodadTint {
  rgb: [number, number, number] | null;
  hdrMultiplier: number;
}

export interface TintAssignment {
  objectId: number;
  tint: DoodadTint | null;
}

export interface PlacementObject {
  objectId?: number;
  kind: "Unit" | "Doodad";
  catalogId: string;
  sourceKey?: string;
  position: Position3;
  rotation?: number;
  scale?: Scale3;
  owner?: number;
  variation?: number;
  tint?: DoodadTint;
  flags?: Record<string, string>;
  customAttributes?: Record<string, string>;
}

export type PlacementMutation =
  | { op: "add"; object: PlacementObject }
  | { op: "move"; objectId: number; position: Position3 }
  | { op: "rotate"; objectId: number; rotation: number }
  | { op: "retypeUnit"; objectId: number; from: string; to: string; owner: number; sourceKey: string }
  | { op: "scale"; objectId: number; scale: Scale3 }
  | { op: "variation"; objectId: number; variation: number }
  | ({ op: "tint" } & TintAssignment)
  | { op: "setHeightAbsolute"; objectId: number; value: boolean }
  | { op: "remove"; objectId: number };

export interface PlacementValidationIssue {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  objectId?: number;
}
