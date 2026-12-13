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
