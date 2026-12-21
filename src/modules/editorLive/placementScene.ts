// Assemble paged native scene rows using a single fingerprint. Reordering or changing scene
// rows invalidates the snapshot and its object keys.

import * as z from "zod/v4";

export const placementObjectSchema = z.object({
  row: z.number().int().nonnegative(),
  key: z.string().regex(/^\d+$/),
  type: z.string(),
  name: z.string(),
});
export const placementSceneSchema = z.object({
  layer: z.enum(["Doodads", "Units", "Points"]).default("Doodads"),
  count: z.number().int().min(0).max(8192),
  selectedKey: z.string(),
  sceneHash: z.string(),
  preview: z.string(),
  objects: z.array(placementObjectSchema).max(8192),
});
const pageSchema = placementSceneSchema.extend({
  offset: z.number().int().min(0).max(8192),
  objects: z.array(placementObjectSchema).max(128),
});

/** Reassemble a complete inventory only when every native page describes the same scene. */
export async function readPlacementScenePages(
  read: (offset: number, expected: string) => Promise<unknown>,
  previous?: z.infer<typeof placementSceneSchema>,
) {
  let offset = 0,
    initial: z.infer<typeof pageSchema> | undefined;
  const objects: z.infer<typeof placementObjectSchema>[] = [],
    keys = new Set<string>();
  for (;;) {
    const page = pageSchema.parse(await read(offset, initial?.sceneHash ?? ""));
    if (
      page.offset !== offset ||
      offset > page.count ||
      offset + page.objects.length > page.count ||
      (offset < page.count && !page.objects.length) ||
      (initial &&
        (page.sceneHash !== initial.sceneHash ||
          page.count !== initial.count ||
          page.layer !== initial.layer ||
          page.selectedKey !== initial.selectedKey ||
          page.preview !== initial.preview))
    )
      throw Error("LIVE_PLACEMENT_SCENE_PAGE_CHANGED");
    initial ??= page;
    for (const object of page.objects) {
      if (object.row !== objects.length || keys.has(object.key))
        throw Error("LIVE_PLACEMENT_SCENE_PAGE_INVALID");
      keys.add(object.key);
      objects.push(object);
    }
    // The native hash covers every row, including rows outside this page.
    // Reuse identities only inside the same guarded write. Unit coordinates
    // are not in the hash and always require independent property readback.
    if (
      offset === 0 &&
      previous &&
      page.sceneHash &&
      page.sceneHash === previous.sceneHash &&
      page.layer === previous.layer &&
      page.count === previous.count &&
      previous.objects.length === page.count &&
      page.objects.every((row, i) => {
        const old = previous.objects[i];
        return (
          old.row === row.row &&
          old.key === row.key &&
          old.name === row.name &&
          old.type === row.type
        );
      })
    )
      return placementSceneSchema.parse({ ...page, objects: previous.objects });
    offset = objects.length;
    if (offset === page.count) return placementSceneSchema.parse({ ...initial, objects });
  }
}
