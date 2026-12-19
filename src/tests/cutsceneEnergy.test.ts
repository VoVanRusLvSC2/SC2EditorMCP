import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import sharp from "sharp";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
import { createEnvironmentKernel } from "../modules/cutscenePreview/environment.js";
import { resolveGlobalLighting } from "../modules/lighting/catalog.js";
import { cutsceneCoverage } from "../modules/cutscenePreview/manualCoverage.js";
import { reduceCurve } from "../modules/cutscene/reduceCurve.js";
import type { CutsceneOperation } from "../modules/cutscene/types.js";

const file = "Base.SC2Data/Cutscenes/Luminous.SC2Cutscene";
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cutscene-energy-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return new CutsceneWorkspace(root, await CutsceneSchemaRegistry.load());
}
const effects: CutsceneOperation[] = [
  {
    op: "actor.add",
    name: "Ship",
    as: "ship",
    modelLink: "Runner",
    duration: 2000,
    position: [1, 2, 3],
    rotation: [0, 0, -90],
  },
  { op: "material.add", as: "wave", actor: "@ship", name: "Wave", mode: "Glaze", model: "Pulse" },
  { op: "material.animate", track: "@wave", start: 400, duration: 600, anim: "Stand" },
  { op: "material.update", track: "@wave", name: "Energy" },
  {
    op: "lighting.rig",
    as: "rig",
    name: "Orbital",
    duration: 2000,
    sources: [
      { as: "engine", name: "Drive", point: { position: [0, 0, 0], range: 4, color: [0, 0.5, 1] } },
      {
        as: "rim",
        name: "Rim",
        spot: {
          position: [0, 0, 0],
          range: 10,
          color: [1, 0.8, 0.5],
          target: [0, 0, -1],
          hotspot: 0.2,
          falloff: 0.75,
        },
      },
    ],
  },
  { op: "light.aim", light: "@rim", target: [1, 2, 3] },
  { op: "light.pulse", light: "@engine", start: 100, rise: 200, hold: 200, fall: 100, peak: 3 },
  { op: "light.attach", light: "@engine", actor: "@ship", offset: [-1, 0, 0], duration: 2000 },
  {
    op: "property.animate",
    object: "@ship",
    property: "positionY",
    keyframes: [0, 500, 1000, 1500, 2000].map((time) => ({ time, value: 2 + time / 500 })),
  },
];
test("quality variants, sorted time keys, inheritance and empty catalog records", () => {
  const xml =
    '<Catalog><CLight id="DefaultLight"><ToDInfoArray AmbientColor=".2,.3,.4"/></CLight><CLight id="Orb"><ToDInfoArray TimeOfDay="12"/><ToDInfoArray TimeOfDay="3"/></CLight><CLight id="Orb_Low" parent="Orb"/><CLight id="Empty"/></Catalog>';
  const r = resolveGlobalLighting([xml], "Orb", 0, 1);
  assert.equal(r.preset, "Orb_Low");
  assert.deepEqual(
    r.selection?.orderedKeys.map((k) => k.time),
    [3, 12],
  );
  assert.equal(resolveGlobalLighting([xml], "Orb", 0, 2).preset, "Orb");
  assert.equal(resolveGlobalLighting([xml], "Empty").selection?.empty, true);
  assert.equal(resolveGlobalLighting([xml], "Empty").preset, "Empty");
  assert.equal(resolveGlobalLighting([xml], "Absent", 9).selection?.variant, "default");
  assert.deepEqual(resolveGlobalLighting([xml], "Absent", 9).ambient, [0.2, 0.3, 0.4]);
  assert.equal(resolveGlobalLighting([], "Missing").selection?.variant, "synthetic");
});
test("Glaze and lighting survive native serialization, aiming and pulse windows", async (t) => {
  const w = await fixture(t);
  const result = await w.compose({ file, operations: effects });
  assert.ok(result.accepted, JSON.stringify(result.validation.diagnostics).slice(0, 600));
  const scene = parsePreviewScene(result.source, file);
  const track = scene.actors[0].materialTracks![0];
  assert.equal(track.mode, "Glaze");
  assert.equal(track.model, "Pulse");
  assert.deepEqual(
    track.clips.map((c) => [c.start, c.end]),
    [[400, 1000]],
  );
  const k = createPreviewKernel(),
    env = createEnvironmentKernel(k);
  const lamps = env.lights(scene, k.sample(scene, 350));
  const spot = lamps.find((l) => l.type === 2)!;
  assert.ok(
    spot.direction.every((v, i) => Math.abs(v - (i + 1) / Math.sqrt(14)) < 1e-5),
    String(spot.direction),
  );
  const point = lamps.find((l) => l.type === 1)!;
  assert.deepEqual(point.color, [0, 1.5, 3]);
  assert.equal(result.lightAttachment, "baked-world-curves");
  assert.ok(!result.source.includes("minimumLightLevel"));
});
test("material conflicts, wrong hosts and invalid spot shapes are atomic", async (t) => {
  const w = await fixture(t);
  const initial = await w.compose({ file, operations: effects }, { stage: false, dryRun: false });
  await assert.rejects(
    w.apply(file, [
      { op: "material.animate", track: "name:Energy", start: 999, duration: 4, anim: "Stand" },
    ]),
    /OVERLAP/,
  );
  await assert.rejects(w.apply(file, [{ op: "material.remove", track: "name:Ship" }]), /EXPECTED/);
  await assert.rejects(
    w.apply(file, [{ op: "light.aim", light: "name:Drive", target: [0, 0, 1] }]),
    /AIM_REQUIRES/,
  );
  await assert.rejects(
    w.apply(file, [
      {
        op: "light.update",
        light: "name:Rim",
        spot: {
          position: [0, 0, 1],
          color: [0, 1, 1],
          range: 2,
          hotspot: 1,
          falloff: 0.9,
          target: [0, 0, 0],
        },
      },
    ]),
    /CONE/,
  );
  assert.equal((await w.open(file)).source, initial.source);
  const replacement = await w.apply(
    file,
    [{ op: "material.update", track: "name:Energy", mode: "Replacement" }],
    { dryRun: false, stage: true },
  );
  assert.equal(replacement.accepted, true);
  assert.match((await w.open(file)).source, /modelMaterialType="Replacement"/);
  await w.apply(file, [{ op: "material.remove", track: "name:Energy" }], {
    dryRun: false,
    stage: true,
  });
  assert.doesNotMatch((await w.open(file)).source, /NodeModelMaterial/);
});
test("bounded reduction pins holds and extrema and rejects duplicate times", () => {
  assert.deepEqual(
    reduceCurve(
      [
        [0, 1],
        [1, 1],
        [2, 2],
        [3, 3],
        [4, 2],
        [5, 2],
      ],
      1,
    ),
    [0, 1, 3, 4, 5],
  );
  assert.throws(
    () =>
      reduceCurve(
        [
          [1, 0],
          [1, 1],
        ],
        0,
      ),
    /INVALID_CURVE/,
  );
  const report = cutsceneCoverage(undefined, undefined, "features");
  assert.equal(report.matrix?.length, 56);
  const lens = report.matrix?.find((item) => item.id === "camera-dof");
  assert.equal(lens?.create, "typed-subset");
  assert.equal(lens?.referenceEditor?.build, "5.0.17.98745");
  assert.equal(report.matrix?.find((item) => item.id === "terrain")?.referenceEditor, undefined);
  assert.match(
    report.matrix?.find((item) => item.id === "actor-system")?.referenceEditor?.limit ?? "",
    /unresolved/,
  );
  assert.ok(report.matrix?.every((item) => item.game === "not-run" && item.editor === "not-run"));
});
test("split preserves source time, numeric upsert avoids duplicates and splice refuses occupied edits", async (t) => {
  const w = await fixture(t);
  const result = await w.compose({
    file,
    operations: [
      effects[0],
      { op: "animation.layer.add", object: "@ship", as: "layer" },
      {
        op: "animation.add",
        layer: "@layer",
        anim: "Stand",
        as: "clip",
        start: 0,
        duration: 1800,
        startOffset: 25,
        timeScale: 1.5,
      },
      { op: "timeline.split", block: "@clip", time: 600, as: "right" },
      { op: "timeline.splice", elements: ["@right"], time: 600, delta: 100 },
      {
        op: "property.animate",
        object: "@ship",
        as: "x",
        property: "positionX",
        keyframes: [
          { time: 0, value: 1 },
          { time: 300, value: 3 },
        ],
      },
      { op: "curve.autokey", track: "@x", time: 150, value: 2 },
      { op: "curve.autokey", track: "@x", time: 150, value: 2.5 },
    ],
  });
  const actor = parsePreviewScene(result.source, file).actors[0];
  assert.deepEqual(
    actor.clips.map((c) => [c.start, c.end, c.offset]),
    [
      [0, 600, 25],
      [700, 1900, 925],
    ],
  );
  assert.deepEqual(
    actor.curves[0].keys.map((k) => k.value),
    [1, 2.5, 3],
  );
});
test(
  "new tools work through both public transports and enforce revision guards",
  { timeout: 120000 },
  async (t) => {
    const w = await fixture(t);
    const client = new Client({ name: "fx-tools", version: "1" });
    const image = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#04aabb" },
    })
      .png()
      .toBuffer();
    await fs.writeFile(path.join(w.root, "a.png"), image);
    await fs.writeFile(path.join(w.root, "b.png"), image);
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [path.resolve("dist/index.js")],
          stderr: "pipe",
          env: { SC2_UI_ROOT: w.root, SC2_MCP_PROFILE: "all", SC2_GAME_ALLOW_LAUNCH: "0" },
        }),
      );
      const call = async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args });
        const raw = (result.content as Array<{ text: string }>)[0].text;
        assert.ok(!result.isError, name + raw.slice(0, 360));
        return JSON.parse(raw);
      };
      const direct = await call("cutscene.compose", {
        file,
        operations: effects,
        dryRun: false,
        stage: true,
      });
      assert.equal(direct.accepted, true, JSON.stringify(direct).slice(0, 430));
      const steps = [
        { id: "m", tool: "cutscene.materials.inspect", args: { file }, select: ["total"] },
        { id: "l", tool: "cutscene.lighting.inspect", args: { file }, select: ["total"] },
        { id: "e", tool: "cutscene.effects.inspect", args: { file }, select: ["total"] },
        {
          id: "f",
          tool: "cutscene.compare_frames",
          args: { first: "a.png", second: "b.png" },
          select: ["changedPixels"],
        },
        { id: "o", tool: "cutscene.optimize", args: { file }, select: ["removed"] },
      ];
      const batch = await call("modkit.batch", { steps });
      assert.ok(batch.ok, JSON.stringify(batch).slice(0, 680));
      for (const [i, s] of steps.entries()) {
        const direct = await call(s.tool, s.args);
        assert.equal(direct[s.select[0]], batch.steps[i].result[s.select[0]]);
        if (i === 3) assert.equal(direct.changedPixels, 0);
        else assert.ok(direct[s.select[0]] > 0);
      }
      const region = { left: 4, top: 2, width: 8, height: 8 };
      const editorShot = await sharp({
        create: { width: 16, height: 12, channels: 3, background: "#ff0000" },
      })
        .composite([{ input: image, left: region.left, top: region.top }])
        .png()
        .toBuffer();
      await fs.writeFile(path.join(w.root, "editor.png"), editorShot);
      await fs.writeFile(
        path.join(w.root, "camera.jpg"),
        await sharp(image).resize(16, 16).jpeg().toBuffer(),
      );
      const compare = "cutscene.compare_frames";
      const framed = {
        first: "editor.png",
        firstRegion: region,
        second: "a.png",
        maxChangedFraction: 0,
      };
      const exact = await call(compare, framed);
      assert.equal(exact.passed, true);
      assert.equal(exact.changedPixels, 0);
      assert.deepEqual(exact.channelDelta, [0, 0, 0]);
      const jpeg = await call(compare, {
        ...framed,
        second: "camera.jpg",
        downsample: true,
        threshold: 8,
      });
      assert.equal(jpeg.passed, true);
      assert.equal(jpeg.resampled, true);
      assert.equal(jpeg.width, 8);
      assert.deepEqual(jpeg.formats, ["png", "jpeg"]);
      for (const [args, code] of [
        [{ ...framed, firstRegion: { ...region, left: 10 } }, "CUTSCENE_FRAME_REGION"],
        [{ ...framed, second: "camera.jpg" }, "CUTSCENE_FRAME_DIMENSIONS"],
        [
          { ...framed, firstRegion: { ...region, width: 7 }, downsample: true },
          "CUTSCENE_FRAME_ASPECT",
        ],
      ] as const) {
        const res = await client.callTool({ name: compare, arguments: args });
        assert.equal(res.isError, true);
        assert.match((res.content as Array<{ text: string }>)[0].text, new RegExp(code));
      }
      const gate = await client.callTool({
        name: "modkit.batch",
        arguments: {
          steps: [
            { id: "diff", tool: compare, args: { ...framed, firstRegion: { ...region, left: 0 } } },
            { id: "later", tool: "cutscene.effects.inspect", args: { file } },
          ],
        },
      });
      const rejected = JSON.parse((gate.content as Array<{ text: string }>)[0].text);
      assert.equal(rejected.ok, false);
      assert.equal(rejected.steps.length, 1);
      assert.equal(rejected.steps[0].result.changedFraction, 0.5);
      assert.equal(rejected.steps[0].result.passed, false);
      const tool = "cutscene.effects.inspect";
      const { items } = await call(tool, { file });
      const retained = await call(tool, { file, expected: items, offset: items.length });
      assert.equal(retained.passed, true);
      assert.equal(retained.retention.checked, items.length);
      const failure = await client.callTool({
        name: "modkit.batch",
        arguments: {
          steps: [
            {
              id: "verify",
              tool,
              args: { file, expected: [{ id: "gone", kind: "CCutsceneNodeActorMsg" }] },
            },
            { id: "later", tool, args: { file } },
          ],
        },
      });
      assert.ok(failure.isError);
      const lost = JSON.parse((failure.content as Array<{ text: string }>)[0].text);
      assert.equal(lost.ok, false);
      assert.equal(lost.steps.length, 1);
      assert.equal(lost.steps[0].result.retention.changes[0].reason, "missing");
      const plan = await call("cutscene.optimize", { file });
      const staged = await call("cutscene.optimize", {
        file,
        dryRun: false,
        expectedSourceSha256: plan.expectedSourceSha256,
      });
      assert.equal(staged.staged, true);
      const stale = await client.callTool({
        name: "cutscene.optimize",
        arguments: { file, dryRun: false, expectedSourceSha256: plan.expectedSourceSha256 },
      });
      assert.equal(stale.isError, true);
      const grouped = await call("modkit.batch", {
        steps: [
          {
            id: "create",
            tool: "cutscene.compose",
            args: { file: file.replace("Luminous", "Two"), operations: effects, dryRun: true },
            select: ["accepted"],
          },
        ],
      });
      assert.equal(grouped.ok, true, JSON.stringify(grouped).slice(0, 540));
    } finally {
      await client.close();
    }
  },
);

test("material inspection handles absent, corrupt and untrusted local asset references without resolving catalog links as files", async (t) => {
  const w = await fixture(t);
  const { inspectDonors } = await import("../modules/cutscene/donorInspection.js");
  const { inspectFx } = await import("../modules/cutscene/effectInspection.js");
  const dest = path.join(w.root, "Base.SC2Assets", "Assets");
  await fs.mkdir(dest, { recursive: true });
  await fs.writeFile(path.join(dest, "Bad.m3"), "broken");
  await w.compose(
    {
      file,
      operations: [
        effects[0],
        ...["Assets/Missing.m3", "Assets/Bad.m3", "Assets/../Bad.m3", "BeaconPulse"].map(
          (model, index) => ({
            op: "material.add" as const,
            actor: "@ship",
            name: "Track" + index,
            model,
            mode: "Glaze" as const,
          }),
        ),
      ],
    },
    { dryRun: false, stage: true },
  );
  const { document } = await w.open(file);
  const report = inspectFx(document, "materials", 0);
  const donors = await inspectDonors(w, document, report.items);
  assert.deepEqual(
    donors.map((x) => x.status),
    ["missing-local", "invalid-local", "invalid-path", "catalog"],
  );
  assert(report.items[0].issues.includes("MATERIAL_MISSING_LOCAL"));
});

test("Editor 98745 spot endpoints are derived and minimumLightLevel survives serialization", async (t) => {
  const w = await fixture(t);
  const { inspectFx } = await import("../modules/cutscene/effectInspection.js");
  const result = await w.compose(
    {
      file,
      operations: [
        {
          op: "light.add",
          name: "Key",
          duration: 4000,
          spot: {
            position: [-2, -2, 2],
            target: [0, 0, 0],
            hotspot: 0.55,
            falloff: 0.9,
            color: [0.19, 0.66, 1],
            intensity: 3.6,
            specular: 0.65,
            range: 7,
            minimumLightLevel: 1,
          },
        },
      ],
    },
    { stage: false, dryRun: false },
  );
  assert.ok(result.saved);
  assert.match(result.source, /minimumLightLevel="1"/);
  assert.doesNotMatch(result.source, /(eye|target)Position[XYZ]=/);
  const { document } = await w.open(file);
  const inspect = (q: number) => inspectFx(document, "lighting", 0, 0, 5, q).items[0];
  assert.equal(inspect(0).active, false);
  assert.equal(inspect(1).active, true);
  const spot = inspect(1).authoredSpot!;
  assert.deepEqual(spot.eye, [-2, -2, 2]);
  assert(spot.target.every((v, i) => Math.abs(v - [2.041451, 2.041451, -2.041452][i]) < 0.000002));
  assert.equal(parsePreviewScene(result.source, file).lights![0].minimumLightLevel, 1);
});

test("timeline.place snaps, guards conflicts and retains both source tails in overwrite mode", async (t) => {
  const w = await fixture(t);
  const ops: CutsceneOperation[] = [
    effects[0],
    { op: "animation.layer.add", object: "@ship", name: "Body", as: "layer" },
    {
      op: "animation.add",
      layer: "@layer",
      anim: "Stand",
      start: 0,
      duration: 1500,
      startOffset: 20,
      timeScale: 1.5,
    },
    { op: "animation.add", layer: "@layer", anim: "Walk", start: 1600, duration: 200, as: "move" },
  ];
  await assert.rejects(
    w.compose({ file, operations: [...ops, { op: "timeline.place", block: "@move", start: 500 }] }),
    /PLACE_OCCUPIED/,
  );
  const snapped = await w.compose(
    { file, operations: [...ops, { op: "timeline.place", block: "@move", start: 1490, snap: 10 }] },
    { dryRun: true },
  );
  assert.equal(
    parsePreviewScene(snapped.source, file).actors[0].clips.find((c) => c.name === "Walk")?.start,
    1500,
  );
  const moved = await w.compose(
    {
      file,
      operations: [...ops, { op: "timeline.place", block: "@move", start: 500, mode: "overwrite" }],
    },
    { dryRun: true },
  );
  assert(moved.accepted);
  const clips = parsePreviewScene(moved.source, file)
    .actors[0].clips.slice()
    .sort((a, b) => a.start - b.start);
  assert.deepEqual(
    clips.map((c) => [c.name, c.start, c.end, c.offset ?? 0]),
    [
      ["Stand", 0, 500, 20],
      ["Walk", 500, 700, 0],
      ["Stand", 700, 1500, 1070],
    ],
  );
});

test("update linked dialogue, positional sound and look target without recreating blocks", async (t) => {
  const w = await fixture(t);
  const setup: CutsceneOperation[] = [
    effects[0],
    { op: "actor.add", name: "B", modelLink: "Listener", as: "b", duration: 2000 },
    { op: "actor.add", name: "C", modelLink: "Observer", as: "c", duration: 2000 },
    { op: "speech.add", as: "line", object: "@ship", start: 0, duration: 450, soundLink: "Old" },
    { op: "speech.add", object: "@ship", start: 900, duration: 800, soundLink: "After" },
    { op: "sound.add", as: "amb", soundLink: "Space", name: "Space", duration: 2000 },
    { op: "lookAt.add", as: "look", object: "@ship", target: "@b", duration: 1000 },
    {
      op: "attachment.add",
      as: "bind",
      object: "@b",
      target: "@ship",
      point: "Center",
      duration: 1000,
    },
    { op: "attachment.add", as: "arm", object: "@c", target: "@b", point: "Head", duration: 1000 },
  ];
  const apply = (...changes: CutsceneOperation[]) =>
    w.compose({ file, operations: [...setup, ...changes] }, { dryRun: true });
  const ok = await apply(
    {
      op: "speech.update",
      block: "@line",
      soundLink: "Reply",
      conversation: { link: "Brief", line: "A" },
      facialAnim: "Smile",
      facialGroup: "Set",
      start: 180,
      duration: 700,
    },
    {
      op: "sound.update",
      sound: "@amb",
      volume: 0.45,
      position: [1, 2, 3],
      offset: 12,
      pitch: 0.94,
    },
    { op: "lookAt.update", block: "@look", target: "@c", point: "Eyes", ignoreEyes: false },
    { op: "attachment.update", block: "@arm", target: "@ship", point: "Left", offset: [1, 2, 3] },
  );
  assert(ok.accepted, JSON.stringify(ok.validation.diagnostics).slice(0, 480));
  assert.match(ok.source, /facialAnim="Smile"/);
  assert.match(ok.source, /conversationLine="A"/);
  assert.match(ok.source, /lookAtAttachId="Eyes"/);
  assert.match(ok.source, /attachName="Left"/);
  assert.match(ok.source, /startOffset="12"/);
  await assert.rejects(
    apply({ op: "speech.update", block: "@line", duration: 901 }),
    /SPEECH_OVERLAP/,
  );
  await assert.rejects(
    apply({ op: "lookAt.update", block: "@look", target: "@ship" }),
    /SELF_TARGET/,
  );
  await assert.rejects(
    apply({ op: "attachment.update", block: "@bind", target: "@c" }),
    /ATTACHMENT_CYCLE/,
  );
  await assert.rejects(apply({ op: "sound.update", sound: "@amb" }), /EMPTY_BINDING_UPDATE/);
});

test("an opaque ActorMsg track is reported without altering or blocking unrelated scene edits", async (t) => {
  const w = await fixture(t);
  const source =
    '<CutsceneState><CCutsceneNodeActor guid="101" modelLink="Test"><CCutsceneNodeActorMsg guid="102" custom="keep"><CCutsceneElementActorMsg start="1250" duration="250" guid="103"/></CCutsceneNodeActorMsg></CCutsceneNodeActor></CutsceneState>';
  await fs.mkdir(path.dirname(path.join(w.workspace.root, file)), { recursive: true });
  await fs.writeFile(path.join(w.workspace.root, file), source);
  const { document } = await w.open(file);
  const { validateCutscene } = await import("../modules/cutscene/validator.js");
  const validation = validateCutscene(document, w.schema);
  assert.ok(
    validation.diagnostics.some(
      (x) => x.code === "ACTOR_MESSAGE_SAVE_RISK_98745" && x.severity === "warning",
    ),
  );
  assert.equal(document.source, source);
  const applied = await w.apply(
    file,
    [{ op: "property.set", object: { guid: "101" }, path: "@name", value: "Driver" }],
    { dryRun: false },
  );
  assert.equal(applied.accepted, true);
  assert.ok(
    (await w.open(file)).document.source.includes(
      source.slice(
        source.indexOf("<CCutsceneNodeActorMsg"),
        source.indexOf("</CCutsceneNodeActor>"),
      ),
    ),
  );
});
