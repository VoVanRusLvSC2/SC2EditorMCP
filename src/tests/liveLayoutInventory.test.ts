import { test } from "node:test";
import assert from "node:assert/strict";
import {
  layoutIncludes,
  compareInventory,
  checkLayoutSource,
} from "../modules/editorLive/savedInventory.js";
import { documentSaveSchema } from "../modules/editorLive/documentSchemas.js";
const key = (name: string) => "0:base.sc2data/ui/layout/" + name + ".sc2layout";
function rows(...layouts: string[]) {
  const m: NonNullable<Parameters<typeof compareInventory>[0]> = new Map();
  m.set(key("descindex"), { emptyIndex: false, layouts, digest: "index" });
  for (const name of layouts) m.set(key(name), { emptyIndex: false, digest: "xml" });
  m.set("0:ruru.sc2data/localizeddata/gamestrings.txt", { emptyIndex: false, digest: "locale" });
  return m;
}
const rename = { op: "rename", layout: "A", name: "B" } as const;
const remove = { op: "remove", layout: "A" } as const;
test("layout loss requires explicit intent and exact native index", () => {
  const before = rows("a", "c");
  assert.throws(() => compareInventory(before, rows("c")), /COMPONENTS_MISSING/);
  assert.equal(compareInventory(before, rows("b", "c"), rename).status, "present");
  assert.equal(compareInventory(before, rows("c"), remove).status, "present");
  assert.throws(() => compareInventory(before, before, remove), /RETAINED/);
  assert.throws(() => compareInventory(before, rows("b"), rename), /INDEX_MISMATCH/);
  assert.throws(() => checkLayoutSource(rows("a", "b"), rename), /UNCONFIRMED/);
  assert.throws(() => checkLayoutSource(undefined, remove), /UNCONFIRMED/);
  const after = rows("b", "c");
  after.get(key("b"))!.digest = "changed";
  assert.throws(() => compareInventory(before, after, rename), /CONTENT_MISMATCH/);
  after.get(key("b"))!.digest = "xml";
  after.delete("0:ruru.sc2data/localizeddata/gamestrings.txt");
  assert.throws(() => compareInventory(before, after, rename), /COMPONENTS_MISSING/);
});
test("unsupported layout indexes and unsafe names fail closed", () => {
  const include = '<Include path="UI/Layout/Signal.SC2Layout"/>';
  assert.deepEqual(layoutIncludes("<Desc>" + include + "</Desc>"), ["signal"]);
  for (const other of [include, "<Other/>", "<!-- unknown -->"])
    assert.equal(layoutIncludes("<Desc>" + include + other + "</Desc>"), undefined);
  for (const layout of ["DescIndex", "../X", ""])
    assert.equal(
      documentSaveSchema.shape.expectedLayoutChange.safeParse({ ...remove, layout }).success,
      false,
    );
});
