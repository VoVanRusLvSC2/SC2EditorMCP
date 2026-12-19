import test from "node:test";
import assert from "node:assert/strict";
import { Script } from "node:vm";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { playerMarkup } from "../modules/cutscenePreview/playerMarkup.js";

test("the self-contained Director keeps one set of transport and dock controls in a dark blue workspace", () => {
  const scene = parsePreviewScene(
    '<CutsceneState><CCutsceneNodeActor guid="101"><CCutsceneElementObject duration="1000"/></CCutsceneNodeActor></CutsceneState>',
    "Base.SC2Data/Cutscenes/Bridge.SC2Cutscene",
  );
  const html = playerMarkup(scene, "", "void 0");
  assert.match(html, /color-scheme:dark/);
  assert.match(html, /Cutscenes · Bridge\.SC2Cutscene/);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  for (const id of [
    "camera",
    "play",
    "time",
    "mode",
    "actor",
    "scene",
    "timeline",
    "track-divider",
    "focus-view",
    "screen-view",
    "light-select",
    "view-camera",
    "render-scale",
    "output-aspect",
    "filters",
    "guides",
    "scene-loop",
    "guide-169",
    "guide-1610",
    "export-camera",
    "shot",
    "speed",
    "subtitles",
    "effects",
    "sound",
  ])
    assert.equal(ids.filter((other) => other === id).length, 1, id);
  const script = html.match(/<script>([\s\S]*)<\/script>/)![1];
  assert.doesNotThrow(() => new Script(script));
});

test("light menu preserves native GUIDs and escapes labels as text", () => {
  const scene = parsePreviewScene(
    '<CutsceneState><CCutsceneNodeLight guid="18446744073709551614" type="1" name="&quot;&gt;&lt;script&gt; &amp; rim"><CCutsceneElementObject duration="1000"/></CCutsceneNodeLight></CutsceneState>',
    "A.SC2Cutscene",
  );
  const html = playerMarkup(scene, "", "void 0");
  const select = html.match(/<select id="light-select"[^>]*>(.*?)<\/select>/s)![1];
  assert.ok(select.includes('value="18446744073709551614"'));
  assert.ok(select.includes("&quot;&gt;&lt;script&gt; &amp; rim"));
  assert.ok(!select.includes("<script>"));
});
