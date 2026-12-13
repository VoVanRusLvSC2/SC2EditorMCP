import { weakHold } from "./holdBoundary.js";
import type { Level } from "./planningStages.js";

export function repairSteps(axis: string) {
  switch (axis) {
    case "mission-route":
    case "storytelling":
      return [1, 2, 3] as const;
    case "terrain":
    case "encounters":
      return [2, 3] as const;
    case "materials":
    case "functional-props":
    case "lighting":
    case "map-edge":
      return [3] as const;
    default:
      throw Error("WORLD_UNKNOWN_REVIEW_AXIS: " + axis);
  }
}

type View = { id: string; site: string };
type Review = {
  repairs: { axis: string; title: string; frames: string[] }[];
  zoneRepairs: { frame: string; change?: string }[];
  technicalFailures: string[];
  spill: { light: { site: string }; hits: { view: string }[] }[];
  viewReview: {
    repairs: (View & { reason: string })[];
    borders: (View & { status: string })[];
  };
  gameplay?: { views: (View & { repair: string | null; findings: string[] })[] };
};
type Repair = {
  axis: string;
  title: string;
  levels: readonly Level[];
  frames?: string[];
  site?: string;
  needsClassification?: true;
};

// A failed check is actionable even when the author supplied no written observations.
// Never infer a generation level by searching free text or runtime error messages.
export function planReviewRepairs(review: Review): Repair[] {
  const plan: Repair[] = review.repairs.map(({ axis, title, frames }) => ({
    axis,
    title,
    frames,
    levels: repairSteps(axis),
  }));
  function viewIssue(view: View, axis: string, title: string) {
    plan.push({ axis, title, frames: [view.id], site: view.site, levels: repairSteps(axis) });
  }
  for (const { frame, change } of review.zoneRepairs) {
    plan.push({
      axis: "key-zone",
      title: change ?? frame,
      frames: [frame],
      levels: [],
      needsClassification: true,
    });
  }
  for (const title of review.technicalFailures) {
    plan.push({ axis: "technical", title, levels: [], needsClassification: true });
  }
  for (const { light, hits } of review.spill) {
    plan.push({
      axis: "lighting",
      title: "light_spill",
      frames: hits.map((h) => h.view),
      site: light.site,
      levels: repairSteps("lighting"),
    });
  }
  for (const view of review.viewReview.repairs) viewIssue(view, "lighting", view.reason);
  for (const view of review.viewReview.borders) {
    if (view.status === "review") viewIssue(view, "map-edge", "review_camera_border");
  }
  for (const view of review.gameplay?.views ?? []) {
    if (view.repair) viewIssue(view, "lighting", view.repair);
    if (view.findings.includes(weakHold)) viewIssue(view, "materials", weakHold);
    if (view.findings.includes("little_spatial_detail_variation")) {
      viewIssue(view, "functional-props", "little_spatial_detail_variation");
    }
  }
  return plan;
}
