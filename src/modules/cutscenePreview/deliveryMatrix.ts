// The manual is the inventory. This table describes bounded implementations,
// not proof that the original renderer and game have executed a given scene.
const group = (ids: string) => new Set(ids.split(" "));
const typed = group(
  "fade appearance terrain workspace ghost lifetime folders animation transform camera-pose camera-dof director-cuts active-light bookmark curves local-light sound text conversation attachment look-at path active-shot filters fog materials split autokey nle timeline-edit light-shadow actor-system",
);
const generic = group(
  "links guide-lock end rtt property-sheet locked-end master-sound references",
);
const cpu = group(
  "fade terrain transform lifetime animation m3a camera-pose director-cuts appearance fog attachment look-at text filters active-shot path curves links bone-blend",
);
const webgl = group(
  "manipulators free-camera previewer selection panes timeline-view camera-ui camera-dof aspect-guides active-light fade end bookmark local-light light-shadow master-sound sound text conversation rtt materials appearance actor-system guide-lock references",
);
const live = group(
  "workspace previewer timeline-view camera-ui animation local-light sound curve-editor transform guide-lock folders active-light text fog rtt property-sheet",
);

// Reference cases are separate from validation of the requested file.
// No entry grants game coverage or general parity with the native renderer.
const referenceCases: Record<string, { observed: string; limit: string }> = {
  "camera-dof": {
    observed:
      "Afterglow retained eight focalDepth curves. Director showed the ring in focus at 22.372 s with a soft foreground.",
    limit: "Blur radius, shadow clipping and other lens modes are uncalibrated.",
  },
  "director-cuts": {
    observed: "Afterglow retained eight Director cut points on save.",
    limit: "Controlled scene only. Pixel alignment and blending are unverified.",
  },
  "active-light": {
    observed: "B07Dusk survived the native save as the active light ID.",
    limit: "The Editor status bar showed Default. Preset contribution was not isolated.",
  },
  "local-light": {
    observed: "The native save retained seven point lights and one spot in Afterglow.",
    limit: "Per-light intensity and shadow parity are unverified.",
  },
  materials: {
    observed:
      "OpticsLab showed the receiver Glaze and the opaque Vault Replacement, then restored the surfaces.",
    limit:
      "Direct M3 paths and transparent donor passes are not interchangeable with these catalog links.",
  },
  "actor-system": {
    observed:
      "The OpticsLab Halo control produced a missing CutsceneNodeHaloController reference warning with no visible contour at peak.",
    limit: "WebGL rim emission is an approximation. Native Halo remains unresolved.",
  },
  sound: {
    observed:
      "A 34000 ms source produced a 68000 ms block when assetDuration was missing. With the measured length a forced scene save retained 34000 ms.",
    limit: "Serialization only. The native mix and gameplay audio were not tested.",
  },
};
export function deliveryMatrix(features: readonly { id: string; status: string; proof: string }[]) {
  return features.map(({ id, status, proof }) => ({
    id,
    manualStatus: status,
    proof: proof || undefined,
    xml: "preserve",
    create: typed.has(id) ? "typed-subset" : generic.has(id) ? "schema-only" : "unverified",
    edit:
      id === "manipulators"
        ? "position-draft"
        : id === "rtt"
          ? "existing-block"
          : typed.has(id)
            ? "bounded"
            : generic.has(id)
              ? "attributes"
              : "unverified",
    cpu: cpu.has(id) ? "partial" : "unverified",
    webgl: cpu.has(id) || webgl.has(id) ? "partial" : "unverified",
    editorLive: id === "materials" ? "export-inspection" : live.has(id) ? "bounded" : "unverified",
    ...(Object.hasOwn(referenceCases, id)
      ? { referenceEditor: { build: "5.0.17.98745", ...referenceCases[id] } }
      : {}),
    editor: "not-run",
    game: "not-run",
  }));
}
