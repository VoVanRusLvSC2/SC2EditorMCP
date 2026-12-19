// The manual is the inventory. This table describes bounded implementations,
// not proof that the original renderer and game have executed a given scene.
const group = (ids: string) => new Set(ids.split(" "));
const typed = group(
  "workspace lifetime folders animation transform camera-pose director-cuts active-light bookmark curves local-light sound text conversation attachment look-at path active-shot filters fog materials split autokey nle timeline-edit",
);
const generic = group(
  "links guide-lock fade end camera-dof light-shadow rtt property-sheet locked-end appearance actor-system master-sound references",
);
const cpu = group(
  "transform lifetime animation m3a camera-pose director-cuts appearance fog attachment look-at text filters active-shot path curves links bone-blend",
);
const webgl = group(
  "free-camera previewer selection panes timeline-view camera-ui camera-dof aspect-guides active-light fade end bookmark local-light light-shadow sound text conversation rtt materials appearance actor-system guide-lock references",
);
const live = group(
  "workspace previewer timeline-view camera-ui animation local-light sound curve-editor transform guide-lock folders active-light text fog rtt property-sheet",
);
export function deliveryMatrix(features: readonly { id: string; status: string; proof: string }[]) {
  return features.map(({ id, status, proof }) => ({
    id,
    manualStatus: status,
    proof: proof || undefined,
    xml: "preserve",
    create: typed.has(id) ? "typed-subset" : generic.has(id) ? "schema-only" : "unverified",
    edit: typed.has(id) ? "bounded" : generic.has(id) ? "attributes" : "unverified",
    cpu: cpu.has(id) ? "partial" : "unverified",
    webgl: cpu.has(id) || webgl.has(id) ? "partial" : "unverified",
    editorLive: live.has(id) ? "bounded" : "unverified",
    editor: "not-run",
    game: "not-run",
  }));
}
