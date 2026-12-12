import type { ResolvedArchitecture } from "./missionArchitecture.js";
import type { MissionArchitectureAudit } from "./missionArchitectureAudit.js";
import type { inspectNativeFrame } from "./nativeComparison.js";

type Point = { x: number; y: number };
type Camera = Point & {
  z: number;
  pitch: number;
  yaw: number;
  roll: number;
  distance: number;
  fov: number;
};
export type ViewRequest = {
  id: string;
  site: string;
  phase: string;
  purpose: string;
  camera: Camera;
};
export function requiredViews(
  plan: ResolvedArchitecture,
  audit: MissionArchitectureAudit,
  height: (p: Point) => number,
) {
  const requests: ViewRequest[] = [];
  function add(site: string, purpose: string, p: Point, phase = "initial") {
    const camera = {
      x: p.x,
      y: p.y,
      z: height(p) + 0.35,
      pitch: 56,
      yaw: 180,
      roll: 0,
      distance: 47,
      fov: 33,
    };
    const existing = requests.find(
      (r) =>
        r.site === site && r.phase === phase && Math.hypot(p.x - r.camera.x, p.y - r.camera.y) < 1,
    );
    if (existing) {
      existing.purpose += ", " + purpose;
      return;
    }
    requests.push({ id: "View" + (requests.length + 1), site, phase, purpose, camera });
  }
  for (const s of plan.sites) {
    if (!s.composition) continue;
    if (s.view) add(s.id, "arrival", s.view.from);
    add(s.id, "focal", s.view?.target ?? s.center);
    if (s.actionArea) add(s.id, "interaction", s.actionArea);
    for (const approach of audit.operationalCourts?.find((c) => c.site === s.id)?.approaches ?? [])
      add(s.id, "entrance " + approach.id, approach.points[0]);
    const links = plan.routes.filter((r) => r.from === s.id || r.to === s.id);
    if (links.length > 2) add(s.id, "junction", s.center);
    if (s.composition.role === "transition") {
      for (const link of links) {
        const points = link.from === s.id ? link.points : link.points.slice().reverse();
        const next = points[1];
        if (!next) continue;
        const f = Math.min(
          1,
          8 / Math.max(1, Math.hypot(next.x - s.center.x, next.y - s.center.y)),
        );
        add(s.id, "boundary " + link.id, {
          x: s.center.x + (next.x - s.center.x) * f,
          y: s.center.y + (next.y - s.center.y) * f,
        });
      }
    }
  }
  for (const terrace of audit.terraceAccess)
    for (const ramp of terrace.ramps) add(terrace.site, "ramp " + ramp.side, ramp.center);
  for (const scene of plan.scenes ?? []) add(scene.site, scene.title, scene.at, scene.phase);
  return requests;
}
type Evidence = Pick<
  Awaited<ReturnType<typeof inspectNativeFrame>>,
  "overview" | "camera" | "measurements" | "sha256"
>;
export function assessRequiredViews(
  required: ViewRequest[],
  frames: { id: string; frame: Evidence }[],
) {
  const missing: string[] = [],
    repairs: { id: string; site: string; reason: string; change: string }[] = [];
  const verified = required.flatMap((view) => {
    const candidate = frames.find((f) => f.id === view.id)?.frame;
    const c = candidate?.camera,
      t = c?.target;
    if (
      !candidate ||
      candidate.overview ||
      !c ||
      !t ||
      !(Math.hypot(t.x - view.camera.x, t.y - view.camera.y, t.z - view.camera.z) <= 0.5) ||
      (["pitch", "yaw", "roll", "distance", "fov"] as const).some(
        (k) => !(Math.abs(c[k] - view.camera[k]) <= 0.1),
      )
    ) {
      missing.push(view.id);
      return [];
    }
    const findings = candidate.measurements.findings;
    for (const reason of findings)
      if (reason === "predominantly_dark" || reason === "low_tonal_separation")
        repairs.push({
          id: view.id,
          site: view.site,
          reason,
          change:
            "Check the focal lighting and contrast against the intended background, then recapture this view.",
        });
    return [
      {
        id: view.id,
        site: view.site,
        phase: view.phase,
        sha256: candidate.sha256,
        findings,
        visibility: "unknown",
      },
    ];
  });
  return { missing, verified, repairs };
}
