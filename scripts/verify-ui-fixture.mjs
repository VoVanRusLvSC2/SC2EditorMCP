import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const file = "Base.SC2Data/UI/Layout/Proof.SC2Layout",
  style = "Base.SC2Data/UI/FontStyles.SC2Style",
  template = "StandardTemplates/StandardButtonTemplate",
  framePath = "Launch";
async function image(path) {
  const bytes = await readFile(path);
  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.ok(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0);
}
export async function verifyInterface(root, session) {
  await session(root, async (call) => {
    const edit = async (name, args = {}) =>
      assert.equal(
        (await call("ui." + name, { file, dryRun: false, ...args })).changed,
        true,
        name,
      );
    for (const [target, kind] of [
      [file, "layout"],
      [style, "style"],
    ])
      assert.ok(
        (await call("ui.create_file", { file: target, kind, dryRun: false })).created.changed,
      );
    await edit("create_button", { name: framePath, text: "Launch", width: 160, height: 48 });
    await edit("create_frame", { name: "Other", type: "Button" });
    await edit("apply_template", { framePath: "Other", template });
    await edit("set_anchor", { framePath, anchor: { side: "Top", offset: 22 } });
    await edit("upsert_state_group", {
      framePath,
      stateGroup: { name: "Ready", states: [{ name: "Idle" }] },
    });
    await edit("upsert_animation", { framePath, animation: { name: "Glow", speed: 2 } });
    await edit("clone_frame", { sourcePath: framePath, name: "Copy" });
    await edit("delete_frame", { framePath: "Copy" });
    await edit("create_clipped_image", {
      name: "Icon",
      texture: "Assets\\Textures\\white.dds",
      viewportWidth: 32,
      viewportHeight: 32,
      imageWidth: 64,
      imageHeight: 64,
    });
    for (const op of ["add_include", "remove_include"])
      await edit(op, { includePath: "UI/Layout/External.SC2Layout" });
    await edit("upsert_style", { file: style, name: "ProofStyle", attrs: { height: 20 } });
    assert.ok((await call("ui.diff", { file })).changed);
    assert.ok((await call("ui.format", { files: [file, style], dryRun: false })).accepted);
    for (const target of [file, style])
      assert.ok((await call("ui.save", { file: target, dryRun: false })).changed);
    await edit("clone_frame", { sourcePath: framePath, name: "DiscardMe" });
    assert.ok((await call("ui.discard", { file })).discarded);
    assert.equal((await call("ui.diff", { file })).changed, false);
    const a = await call("ui.assets.register", {
      layoutFile: file,
      styleFile: style,
      dryRun: false,
      stage: true,
    });
    assert.ok(a.staged && a.transactionId);
    assert.ok(
      (await call("ui.assets.save", { transactionId: a.transactionId, dryRun: false })).saved,
    );
  });
  const xml = await readFile(join(root, file), "utf8");
  assert.doesNotMatch(xml, /DiscardMe|name="Copy"|External.SC2Layout/);
  assert.match(xml, /name="Other"[^>]+template="StandardTemplates\/StandardButtonTemplate"/);
  assert.match(xml, /name="Icon"/);
  await writeFile(
    join(root, "Demo.galaxy"),
    "int d; void Build(){d=DialogCreate(300,100,c_anchorTopLeft,0,0,false);DialogSetVisible(d,PlayerGroupAll(),true);}",
  );
  await session(root, async (call) => {
    const get = (name, params = {}) => call("ui.get_" + name, { file, framePath, ...params });
    assert.equal((await call("ui.list_styles", { file: style })).styles[0].name, "ProofStyle");
    assert.equal(
      (await call("ui.get_style", { file: style, name: "ProofStyle" })).style.name,
      "ProofStyle",
    );
    assert.equal((await get("frame")).frame.name, framePath);
    assert.equal((await get("anchor")).anchors[0].offset, 22);
    assert.equal((await get("property", { property: "Width" })).values[0].attrs.val, "160");
    assert.equal((await get("animation", { name: "Glow" })).animation.attrs.speed, "2");
    assert.equal((await get("state_group", { name: "Ready" })).stateGroup.attrs.name, "Ready");
    for (const op of ["read_layout", "query_frames"])
      assert.ok((await call("ui." + op, { file })).frames.length >= 3);
    assert.equal((await call("ui.describe_type", { type: "Button" })).classType, "CButton");
    assert.equal(
      (await call("ui.describe_property", { type: "Button", property: "Width" })).valueType,
      "Real32",
    );
    assert.equal(
      (await call("ui.describe_blizzard_template", { reference: template })).template.reference,
      template,
    );
    assert.ok(
      (
        await call("ui.hookup.validate", {
          layoutFile: file,
          styleFile: style,
          template: "Proof/Launch",
        })
      ).valid,
    );
    await image((await call("ui.preview", { file, framePath })).pngFile);
    const base = { file: "Demo.galaxy", entrypoints: ["Build"] };
    await image((await call("ui.preview_dialogs", base)).pngFile);
    const batch = await call("ui.preview_batch", {
      base,
      variants: [{ id: "One", variables: {} }],
    });
    assert.equal(batch.variantCount, 1);
    await image(batch.comparisonFile);
    const timer = await call("ui.recipe_timer", { dryRun: false, stage: true });
    assert.ok(timer.transaction.staged);
    assert.ok(
      (
        await call("ui.assets.save", {
          transactionId: timer.transaction.transactionId,
          dryRun: false,
        })
      ).saved,
    );
  });
}
