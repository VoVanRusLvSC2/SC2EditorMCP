# Cutscene MCP guide

## WebGL resource storage

By default, `cutscene.preview` and `cutscene.render` use `resourceMode: "shared"` when the preview reads installed CASC resources. MCP resolves the game files and prepares compressed browser data. The browser does not open the game archives. Identical models, audio and textures share files under `.sc2mcp-cutscene-preview/resources` across revisions in the same workspace. Local-only scenes retain their previous standalone default. An explicit `packages: []` still disables game package lookups where supported.

Open the returned `htmlFile` in place. Keep its sibling resource directory available. Use `resourceMode: "embedded"` when a single local HTML is needed. The report lists the mode, HTML size and referenced cache bytes. Those bytes describe the whole set used by this preview, including reused resources. Rebuild to restore a missing resource. If MCP reports `PREVIEW_RESOURCE_CONFLICT`, move the named damaged cache file out of the directory and rebuild. The local cache contains game-derived data and should stay out of distributed mods.

## Color and Director transitions

The default for standalone scenes is a native opening Fade In and closing Fade Out. See the [authoring skill](../.agents/skills/sc2-cutscene-authoring/SKILL.md). Add this pair once to a scene with one Director. Set `duration` to the scene length in milliseconds. An existing Fade layer, overlapping transitions or a conflicting End Scene marker stop the operation. Select a specific Director with `director` in a multi-Director file.

```json
[
  { "op": "director.fades", "duration": 34000, "fadeIn": 800, "fadeOut": 1100 },
  { "op": "actor.tint", "actor": "@ship", "keys": [
    { "time": 0, "color": "#ffffff" },
    { "time": 1400, "color": "#75dfff" },
    { "time": 2900, "color": [1, 1, 1] }
  ] }
]
```

For a constant tint use `color` instead of `keys`. Each channel is normalized to 0–1. Hex input maps each byte to its fraction of 255. SC2 stores a neutral white actor attribute as 1, but a neutral white tint PropertyCurve key as 255. The operation converts key values automatically. Raw curves can also exceed 255. Animated tints create three editable native property tracks. To change existing keys use their selectors. Duplicate tint tracks are refused. For a full-scene native halo test set `lockedToEnd` on `halo.add`. A black model tint and a scene-length controller occur together in the SC2 UI corpus. The visible outline remains unverified for custom ships on 98745.

## Required continuity pass

For an establishing shot, layer a distant panorama with a few three-dimensional landmarks. Use the camera motion to show parallax. Keep the bases of distant buildings grounded or concealed for the entire shot.

1. Join animations on every visible actor. A clip fading out to zero immediately followed by a clip fading in from zero can expose the bind pose. Keep a continuous base layer such as `Stand` under a higher-priority performance layer or use a timed overlap on compatible tracks. Check the effective weights, masks and motion at each join. Keep dialogue sounds and facial events on their original cues.
2. Scrub each clip start, end and loop one frame at a time in Director. Inspect body alignment, foot contact, facial motion and eye lines. Match motion across the edit. Ease camera acceleration at starts and stops. A cut between separate sets must never show the space between them.
3. Give every shot a lighting pass. Establish the environment and key direction, separate silhouettes from the background, and shape fill and local highlights for each angle. Smooth light changes, check faces and highlights around cuts, and confirm the intended preset and active light budget in the preview report.
4. Watch the complete sequence at normal speed with audio. Report any remaining approximation, including native layer blending or lighting that has only been checked in preview.

## Local model effects and light rigs

A scene lives in the document under `Base.SC2Data/Cutscenes`. Use a draft
and the returned source SHA-256 when applying edits. Times below are integer
milliseconds for the tested native format. Use `cutscene.compose` with these
operations in a workspace containing the registered models and the local
`Stand` sequence.

```json
{
  "file": "Base.SC2Data/Cutscenes/Relay.SC2Cutscene",
  "dryRun": true,
  "operations": [
    { "op": "actor.add", "as": "ship", "name": "Hull", "modelLink": "B07Kestrel",
      "localModel": { "clip": "Stand" }, "duration": 34000, "rotation": [0,0,-90] },
    { "op": "material.add", "as": "signal", "actor": "@ship", "mode": "Glaze",
      "name": "Signal", "model": "B07HullWave" },
    { "op": "material.animate", "track": "@signal", "anim": "Stand", "start": 11780, "duration": 720 },
    { "op": "lighting.rig", "name": "Transmission", "duration": 34000,
      "sources": [
        { "as": "key", "name": "Key", "spot": {
          "position": [-2,-2,2], "target": [0,0,0], "color": [0.19,0.66,1],
          "hotspot": 0.55, "falloff": 0.9, "range": 7, "intensity": 3.6,
          "specular": 0.65, "minimumLightLevel": 1 } },
        { "as": "fill", "name": "Fill", "point": {
          "position": [-1,0,1.2], "color": [0.1,0.6,1], "intensity": 0, "range": 5 } }
      ] },
    { "op": "light.pulse", "light": "@fill", "start": 11780, "rise": 260,
      "hold": 90, "fall": 370, "base": 0, "peak": 2.4 }
  ]
}
```

`actor.add.localModel` accepts a single explicit CModel/Model value in
`Base.SC2Data/GameData/ModelData.xml` with `modelLink`. It also accepts
a direct `modelPath` for file-based actors. Use one form per actor. Keep
one material on the donor and register both models in the local catalogs.
For the tested hull, these are the two catalog fragments.

```xml
<Catalog>
  <CModel id="B07Kestrel"><Model value="Assets\Beacon07\Runner.m3"/></CModel>
  <CModel id="B07HullWave"><Model value="Assets\Beacon07\PulseHull.m3"/></CModel>
</Catalog>
```

```xml
<Catalog>
  <CActorModel id="B07Kestrel"><Model value="B07Kestrel"/></CActorModel>
  <CActorModel id="B07HullWave"><Model value="B07HullWave"/></CActorModel>
</Catalog>
```

The Editor 98745 probe showed a Glaze wave on the linked hull at 1.362 s and
plain metal again at 2.113 s. Direct paths produced a WebGL wave only.
`material.update` accepts a track selector, name, model and mode.
`material.remove` removes the addressed track and its blocks. Replacement
with a registered donor displayed the wave in this probe, with the underlying
surface still visible. WebGL substitutes passes for Replacement. Confirm the
desired blend in Editor. CPU delivery and game rendering remain unverified.

An opaque Vault donor in the OpticsLab test replaced the hull and cabin at
1.798 s in Editor 98745. The original materials and engine glow returned by
3.102 s. After saving Afterglow, Editor omitted the explicit Glaze mode on
all six catalog tracks, retaining eight clips. For animated 1.3 catalog links
without an actor override, inspect reports the inferred mode under
`material.mode` and `material.source` as `editor-98745-default`. Raw XML and
`properties` retain the omission. Unknown values remain unresolved.

Use `light.add` and `light.update` for individual sources. Specify full cone
angles in radians and RGB components from 0 to 1. `light.aim` writes rotation.
A native save of the 98745 test spot retained minimumLightLevel=1 and discarded
the six injected Eye/Target attributes. The property panel displayed the
endpoint computed from position, rotation and range. The inspection returns
this base transform before constraints, parenting or animation. An omitted
quality preserves the previous preview policy. Explicit `lightQuality` uses
0–4 in preview and considers the low preset for levels 0 and 1. The native
graphics settings for each level need separate tests.

`light.attach` bakes world position curves from the actor and optional local
M3 bone. Supply the actor, light, offset, duration and, for a bone, modelPath
and bone name. Re-bake after changing the parent animation. WebGL supports
a shared depth array for up to eight active local shadow lights and opaque casters. Each active source uses six 512 × 512 layers with 3 × 3 filtering. Capture reports the first light in `shadowIndex`, every rendered light in `shadowIndices`, and the number beyond the depth budget in `omittedShadows`.
`halo.add`, `halo.target` and `halo.update` preview a timed rim. In a 98745
probe Editor warned about a missing CutsceneNodeHaloController file reference.
`rtt.retarget` updates an existing block with an unambiguous binding.

### Focus pulls and material checks

Use `camera.focus` in `cutscene.compose` or `cutscene.apply` on a target camera.
Measure distance along the camera's forward axis in scene units. Specify absolute
scene ticks in ascending order. For example, the following shot follows a
receiver before the light returns to the ship.

```json
{
  "op": "camera.focus",
  "camera": "@cam6",
  "strength": 0.72,
  "fstop": 2.1,
  "maxcoc": 5.8,
  "keys": [
    { "time": 21500, "distance": 6.27 },
    { "time": 23200, "distance": 6.52 },
    { "time": 23500, "distance": 6.55 },
    { "time": 24040, "distance": 4.14 },
    { "time": 24360, "distance": 3.4 },
    { "time": 26000, "distance": 3.31 }
  ]
}
```

The operation sets the lens fields including `doftype=2` and creates a single
`focalDepth` curve for multiple samples. One sample sets a constant plane.
It preserves the camera transform and rejects duplicate times, keys outside
camera blocks, clipped planes, existing lens tracks and animated clip limits.
Adjust an existing track with `curve.autokey`. The WebGL lens approximates
depth blur. Its radius and exposure still need comparison at the Editor's
graphics quality and output resolution.

Check `cutscene.materials.inspect` at each effect boundary. `blendModes`
reports local donor passes. A Replacement track with no opaque pass produces
`REPLACEMENT_NO_OPAQUE_PASS`. To test full substitution, use a single opaque
material with distinctive colors, then compare the frame before the block
with the first frame after its end. Inspect overlapping replacements on the
same actor with `REPLACEMENT_TRACK_CONFLICT`. These checks are advisory.

`halo.add` and `halo.update` accept `baseline` (three starting multipliers),
`strobeHalfHeight` and `strobeFalloff`. These map to the native fields used
in the Void campaign controller. The preview approximates the pulse shape.
All actors with the halo flag share the controller. Check `HALO_NO_TARGET`
if none responds and verify file-reference warnings in a separate test mod.
The OpticsLab Halo test in Editor 98745 reported
`Missing file reference: CutsceneNodeHaloController`. Only the WebGL preview
showed the contour in this configuration. The installed EditorFiles catalog
has no icon label for this controller. That missing label does not explain
whether a given model can render the contour.

Check the scene-wide `halo` summary in `cutscene.effects.inspect` at each
intended peak. All opted-in actors share the controller. Actor and controller
windows respect hidden or disabled parents. The summary precedes filters,
shot selection and linked times. Overlapping controllers raise
`HALO_CONTROLLER_OVERLAP` because preview order can mask a pulse. A target
outside its authored lifetime raises `HALO_TARGETS_OUTSIDE_WINDOW`.

### Sound duration in native documents

`sound.add` takes the length of the full recording from a local SoundData
entry when it resolves to a supported WAV or Ogg under Base.SC2Assets.
`duration` still controls the child clip. To author a 730 ms excerpt
starting 7 seconds into a verified 34 second recording, use

```json
{"op":"sound.add","name":"Excerpt","soundLink":"Score","offset":7000,"duration":730,"assetDuration":34000}
```

For external recordings supply `assetDuration` in milliseconds when known.
The `soundDurations` result distinguishes measured, explicitly supplied and
unresolved lengths. An unresolved link preserves the previous behavior.
Inspect the source if changing a link or variation. `sound.update` accepts
the measured length alone, or can resolve a new local recording when given
both `soundLink` and `variation`. A volume edit leaves timing intact.

In Editor 98745 a 34000 ms sound block without the source length became
68000 ms on save. With the full length set, the same test retained 34000 ms
after a separate object edit forced a scene rewrite. Check
`cutscene.effects.inspect` for `SOUND_ASSET_DURATION_UNSET_98745` or
`SOUND_BLOCK_DOUBLE_ASSET_98745`. These warnings never trim an existing
block. A longer region may be intentional for a looping sound.

### Verification and editing

* `cutscene.materials.inspect`, `cutscene.lighting.inspect` and
  `cutscene.effects.inspect` take file, time, offset, limit and optional
  quality. The materials report checks the local donor file and clip when
  available. Live export can include an inline `inspect` with domain
  `materials`, `lighting` or `effects` for one validated snapshot.
* `cutscene.compare_frames` reads PNG and JPEG from the workspace. Use
  `firstRegion` and `secondRegion` with integer `left`, `top`, `width` and
  `height` in the original image to exclude UI panels and timestamps.
  Sizes must match unless `downsample: true` is requested for two regions
  with the same aspect ratio. A pixel counts when any sRGB channel differs
  by more than `threshold`. Alpha is ignored. `channelDelta` is the mean
  signed RGB difference from the first view to the second. An optional
  `maxChangedFraction` in [0,1] stops a failed batch. Allow for compression
  noise in JPEG captures. Identical pixels alone cannot establish that the
  correct camera or rendering engine ran.
* `cutscene.coverage` with `detail: "features"` includes scoped
  `referenceEditor` findings on tested features. The per-document
  `editor` and `game` statuses remain independent of those observations.
* `cutscene.optimize` produces a dry-run plan for linear numeric keys. Review
  tolerance in native units and use a property allowlist for mixed tracks.
  To stage, supply the returned `expectedSourceSha256` and `dryRun: false`.
  Holds, extrema, shared event times and unsupported curves are protected.
* `curve.autokey` edits or inserts one numeric key. `timeline.split` carries
  the source offset into the right animation block. `timeline.splice` shifts
  selected simple blocks or keys, rejecting unsupported links and collisions.
  `timeline.place` moves an animation clip within its layer. Set a snap distance
  in ticks to align edges. Overlaps fail unless `mode: "overwrite"` is explicit.
  Overwrite may remove a fully covered simple clip. Use a dry run to inspect
  changes. Linked, blended and unrecognized collision targets are protected.
* `sound.update` edits a sound node. `speech.update` edits one conversation
  block including a sound link, facial group, animation and a paired conversation
  link and line. Explicit durations unlock locked-to-end speech. Linked timing
  and overlapping speech edits are rejected. `lookAt.update` and
  `attachment.update` retarget existing blocks. Attachment cycles are checked
  over intersecting windows. These operations preserve existing GUIDs.
* `cutscene.coverage` separates schema support, authoring, editing, CPU,
  WebGL, live integration and target runs. Run
  `node scripts/audit-cutscene-recovery.mjs <RecoveredCpp> <previous-tool-index.json> <report.json>` for a source
  comparison. A static inventory never certifies playback of a particular scene.

## Campaign dialogue

Use the `cutscene` or `all` profile. The workflow profile can find the commands
through `modkit.tools` and call them through `modkit.batch`. Use a project with
unpacked components. Existing drafts and the local installation supply the
assets. No media is distributed by these tools.

1. Search `dialogue.catalog` for characters and portrait models. Search
   `dialogue.lines` for existing lines. Pass `search`, `offset` and `limit` to
   page results. Both accept the following source options. The default package
   list is empty, which selects workspace content only.

```json
{
  "locale": "enUS",
  "packages": ["mods/core.sc2mod", "mods/liberty.sc2mod", "campaigns/liberty.sc2campaign"]
}
```

2. Use `dialogue.inspect` with the same options and an `entry` containing
   `conversation` and `line` IDs. Supply `portrait` as a Model catalog ID when
   the source character has no unambiguous portrait. A named `reaction` must
   exist in the model. The default selects a known idle or stand clip when
   available. An unresolved speaker, missing translation, looping sound,
   missing audio, empty model or absent reaction cannot silently pass.
3. Send the same source options and an ordered array of entries to
   `dialogue.plan` and `dialogue.validate`. For example, replace these
   illustrative references with IDs from the local index.

```json
{
  "locale": "ruRU",
  "gapMs": 350,
  "allowSilentFace": false,
  "lines": [
    {"conversation": "Departure", "line": "Check", "portrait": "PilotPortrait"},
    {"conversation": "Departure", "line": "Reply", "portrait": "EngineerPortrait"}
  ]
}
```

The planner accepts one or two speakers and up to twelve lines. It checks M3
bones, FXA graph support, the localized FXE or embedded clip, sampled facial
motion and audio timing. The duration tolerance is the larger of 500 ms and
15 percent. This is a screening heuristic. The control target is two speakers,
8–12 lines and 45–90 seconds with confirmed facial clips. A pass has no
implication for artistic quality. `allowSilentFace: true` explicitly accepts
an unconfirmed face with a warning. A catalog default can still drive playback.
Run the checks separately for enUS and ruRU. The chosen locale determines
the native shot times. Compare both sets of timings before sharing a scene.

4. Call `dialogue.compose` with the same request, `expectedRevision` from the
   plan and a new `file` such as `Base.SC2Data/Cutscenes/Departure.SC2Cutscene`.
   Inspect the dry run before setting `dryRun: false`. Composition creates a
   staged draft through the existing transaction. It refuses to overwrite a
   scene. Check `dialogue.preview` with that file, locale and packages.
   Review the target cameras, hard cuts, actor poses and audio in the preview.
   The renderer cannot certify Editor or game behavior.
5. Register the scene using `cutscene.register_document` as part of the map
   workflow. `dialogue.bind` accepts `file`, a unique script `identifier`, an
   existing GUI `triggerId`, and optional `skipTriggerId` and `finishTriggerId`.
   Use distinct, dedicated triggers. Inspect the dry run before staging.
   The operation writes visible Custom Script blocks through the GUI component
   transaction. Reusing an identifier can update its declaration. Start stops a
   previous instance, creates the scene and plays it. Skip and finish stop the
   stored instance. The caller must supply the actual events, control restoration
   and mission-transition logic. Saving the map is separate.

In an open map, `live.cutscene.preview` reads the original scene and timeline.
Use the scene name and timeline fingerprint from that read when editing nodes.
Preview and timeline controls are documented with their native readback and
Save boundaries. [Live Cutscenes](EDITOR_LIVE.md#preview-a-cutscene-in-the-open-document)

## Preview and frame capture

### Integrated graphics and CPU fallback

A discrete GPU is optional. The interactive player uses WebGL2 when the
browser can provide it. If context creation returns null, the player
automatically opens a Canvas 2D wireframe. Append `?cpu=1` to the local
preview URL to force this mode. Regenerate older previews to include it.

Use the CPU view to check framing, timing, poses and fades. It supports
camera selection, scrubbing and playback at 960×540. Dense meshes use a
subset of triangles. Materials, lights, sound and effects are omitted.
Keep the shared resource directory next to the generated preview folders.

The fallback applies to interactive playback. A WebGL2 capture through
`cutscene.render` still requires a WebGL2 context. The player cannot supply
a graphics device for the original Editor or StarCraft II.

### Capture a frame

`cutscene.preview` produces a local interactive WebGL2 player. `cutscene.render` builds the same player and returns a PNG frame plus renderer diagnostics through MCP:

```json
{"file":"MyScene.SC2Cutscene","time":3000,"width":1280,"height":720}
```

Time uses the scene's native ticks. Frame capture needs installed Microsoft Edge or Google Chrome and runs only when requested; registering the MCP tool does not launch a browser. It does not launch SC2 Editor. Rebuild the source and reconnect MCP after updating.

Renderer v61 includes original DDS 2D/cube mip transport, qualified native UV/detail-normal and reflection LOD handling, and scoped static sampler bias. The blue Director UI, aspect guides and authored-property inspector remain available. Native shadow passes and complete lighting/postprocessing/FX/terrain/audio parity are unfinished. Protocol/controller and offline shader tests do not establish real-browser capture or SC2 image parity: `engineValidated=false`, `allSupported=false`.

## Recommended Codex workflow

1. Call `cutscene.context` once with the intended categories and optional batched asset queries.
2. Call `cutscene.compose` once for a new scene, or `cutscene.apply` once for an edit.
3. Use `dryRun:false, stage:false` when immediate validated atomic save is desired. Otherwise review the returned validation/diff and call `cutscene.save` later.
4. Before archive export, stage document scenes under `Base.SC2Data/Cutscenes` and call `cutscene.register_document`. Standalone scene authoring does not automatically register the native document component.
5. Use `cutscene.runtime.validate` only with an actual Editor/SC2 adapter.

On an existing map, `cutscene.playback.inspect` checks the document scene's
registration and finds exact literal `CutsceneCreate` calls in the selected
Galaxy. It reports whether each call requests autoplay. Follow dynamic paths
and manual play handles separately, then check playback in the game.

`compose` and `apply` already validate and return semantic diff/status. Separate `validate` and `diff` calls are optional inspection tools, not mandatory steps.

| Tool | Purpose |
|---|---|
| `cutscene.context` | One compact scene/schema/assets/operation context for Codex |
| `cutscene.list_files` | List SC2Cutscene and StormCutscene resources |
| `cutscene.register_document` | Atomically register the native `cuts` component; preserve existing version metadata or require an exact Editor-produced template |
| `cutscene.create/open/inspect` | Create and read native documents/objects |
| `cutscene.compose` | One-call scene creation from confirmed native objects |
| `cutscene.apply` | Atomic batch editing; main modification API |
| `cutscene.validate/diff/save/export` | Review and commit safely |
| `cutscene.schema.inspect/coverage` | Provenance and coverage introspection |
| `cutscene.assets.search/inspect/status/refresh` | Catalog graph, extracted dependencies and custom asset files |
| `cutscene.animations.list` | Exact M3/M3A `SEQS` and `ATT_`, with honest partial fallback |
| `cutscene.runtime.validate` | External adapter only |
| `cutscene.runtime.generate_trigger` | Signature-gated Galaxy generation |

## Atomic apply

Document registration preserves all unrelated `ComponentList.SC2Components` bytes and appends only `DataComponent Type="cuts"` with logical root `Cutscenes/Index`. The logical root is not a fabricated XML file listing scenes: native saved documents carry `Base.SC2Data/Cutscenes/Index.version`. Its opaque bytes are preserved. When it is missing, supply `versionTemplate` pointing to an exact Editor-produced marker inside the workspace. No timestamps, counters or native version fields are invented. Archive export fails closed for unregistered native document scenes. Registration is offline only and does not prove that the Editor can open a scene or that it plays correctly.

```json
{"versionTemplate":".sc2mcp-cutscene-index.version-template","dryRun":false,"stage":false,"backup":true}
```

```json
{
  "file": "Cutscenes/Example.SC2Cutscene",
  "operations": [
    {
      "op": "object.add",
      "as": "marine",
      "object": {
        "nativeType": "CCutsceneNodeActor",
        "attrs": { "name": "Marine", "modelLink": "Marine" }
      }
    },
    {
      "op": "property.set",
      "object": "@marine",
      "path": "@shadowBox",
      "value": false
    }
  ],
  "dryRun": false,
  "stage": true,
  "validate": true
}
```

If operation 2 fails, operation 1 is neither staged nor written. The result includes aliases, validation and semantic diff.

Property paths end in an attribute: `@modelLink`, `SomeNativeChild/@value`, or a longer child chain. Unknown properties require `allowUnknown: true`; no unknown enum/property is replaced with a default.

An unrecognized native node is returned as `unknown-native-type` with complete attributes, exact raw XML, unknown child IDs and preservation metadata. It stays editable without joining a handwritten whitelist.

Creation/modification default to `dryRun=true` and `stage=true`. Existing files get `.sc2editormcp.bak`; final replacement uses a same-directory temporary file and atomic rename.

## Animation blocks, speed and weight

Animation editing is part of the same atomic `cutscene.apply`; it does not require a separate MCP tool call. `timeScale` and `weight` are independent native `CCutsceneElementAnim` attributes. Weight is not priority. The corpus contains real values such as `timeScale="0.500000"` and `weight="2.000000"`.

```json
{
  "file": "Cutscenes/AnimationLight.SC2Cutscene",
  "operations": [
    {
      "op": "animation.layer.add",
      "as": "baseAnim",
      "object": { "name": "Marine" },
      "name": "Animation Layer"
    },
    {
      "op": "animation.add",
      "as": "walk",
      "layer": "@baseAnim",
      "anim": "Walk",
      "duration": 4000,
      "originalDuration": 2000,
      "priority": 5,
      "looping": true,
      "timeScale": 0.5,
      "weight": 2,
      "blendTime": 250,
      "blendOutTime": 500
    }
  ],
  "dryRun": false,
  "stage": false,
  "validate": true
}
```

The generated element is native XML:

```xml
<CCutsceneElementAnim guid="..." duration="4000" originalDuration="2000"
    anim="Walk" priority="5" looping="1" blendTime="250" blendOutTime="500"
    timeScale="0.500000" weight="2.000000"/>
```

The complete observed animation-element schema is available through:

```json
{ "objectType": "CCutsceneElementAnim" }
```

Current fields include `start`, `duration`, `lockedToEnd`, `anim`, EXE-confirmed `animId`, `priority`, `originalDuration`, `looping`, `blendTime`, `blendOutTime`, `startOffset`, `timeScale`, `weight`, EXE-confirmed `rightAligned`, `playOnce`, `playForever`, `fullMatchLegacy`, `movespeed`, `originalMoveSpeed`, and native link fields. Extra fields are accepted only after they appear in the loaded schema.

## Native Cutscene lights

`CCutsceneNodeLight` is a scene light object. It is separate from `CCutsceneNodeActiveLight`, which selects either a scene light or a Lighting catalog preset in the Director.

```json
{
  "op": "light.add",
  "as": "keyLight",
  "name": "Key Light",
  "duration": 15000,
  "lockedToEnd": true,
  "properties": {
    "position": "0.000000,-4.000000,3.000000",
    "rotation": "45.000000,0.000000,0.000000",
    "type": 2,
    "colorR": 1,
    "colorG": 0.5,
    "colorB": 0.25,
    "colorMultiplier": 2,
    "attenuationStart": 4,
    "range": 8,
    "hotspot": 0.1,
    "falloff": 0.5,
    "shadowCasting": true,
    "specular": true
  }
}
```

All 27 light attributes observed in the current corpus are schema-driven: `ambientOcclusion`, `attenuationStart`, `colorR/G/B`, `colorMultiplier`, `enabled`, `falloff`, `filter`, `guid`, `hotspot`, `lightTransparent`, `locked`, `name`, `position`, `range`, `rotation`, `scale`, `shadowCasting`, `sortIndex`, `specular`, `specularColorR/G/B`, `specularColorMultiplier`, `type`, and `visible`.

Director lighting is also fully exposed for the observed schema. `CCutsceneNodeActiveLight` supports `enabled`, `filter`, `locked`, `minimumLightLevel`, `maximumLightLevel`, `name`, and `sortIndex`. Each `CCutsceneElementActiveLight` supports `start`, `lightGUID`, `lightID`, `lightIndex`, `blendTime`, `startLinkGuid`, and `startLinkAttachToPoint`. Use `light.activate` to add an event; use ordinary `property.set` for uncommon track metadata.

`light.add` also accepts `nativeType: "CCutsceneNodeEnvironmentLight"`. The supplied Editor exposes 65 fields covering time-of-day, HDR/tone mapping, colorization, terrain/creep, SSAO and key/fill/back lighting. They remain schema-driven inside the same operation:

```json
{
  "op": "light.add",
  "as": "kaldirLight",
  "nativeType": "CCutsceneNodeEnvironmentLight",
  "name": "Kaldir Night",
  "properties": {
    "timeOfDay": 20,
    "hdrExposure": 0.8,
    "colorizationSaturation": 0.7,
    "ssaoOcclusionRadius": 3.5,
    "keyDirectionX": 0.2,
    "keyDirectionY": -0.8,
    "keyDirectionZ": 0.5
  }
}
```

This representation passes L1–L4 locally. Because no EnvironmentLight instance exists in the current corpus and the Windows Editor was not executed here, it is explicitly not labelled L5 PASS.

Any observed light property can be animated with native property curves:

```json
{
  "op": "property.animate",
  "object": "@keyLight",
  "property": "colorMultiplier",
  "keyframes": [
    { "start": 0, "value": 0, "curveInType": 3, "curveOutType": 3 },
    { "start": 1000, "value": 2, "curveInType": 3, "curveOutType": 3 }
  ]
}
```

The operation writes `CCutsceneNodePropertyValue` and `CCutsceneElementPropertyCurve`. Native curve tokens and tangent values are preserved; the MCP does not replace unknown interpolation modes.

The Editor confirms tangent tokens `Custom`, `Fast`, `Flat`, `Linear`, `Slow`, `Smooth`, `Step`, and `Auto`. Their integer IDs are deliberately not guessed from string order; numeric `curveInType/curveOutType` remains the exact low-level representation until a descriptor or differential save proves the mapping.

## Standard and custom assets

The workspace and every extracted dependency directory from `SC2_ASSET_ROOTS` are indexed. Search covers every observed `C*` catalog class, Cutscene references, `.m3/.m3a`, textures, sounds, movies and path manifests. `cutscene.assets.inspect` follows Unit/Actor/Model-style reference chains; search/inspect results contain a `cutsceneUse` placement hint.

`actor.add` accepts a catalog Model ID or a custom model path and native transform values. Many `actor.add`, light and animation operations still fit in one atomic `cutscene.apply` call.

See [the Russian asset/location guide](CUTSCENE_ASSETS.md) for the token-efficient Zerus/Kaldir workflow and the exact meaning of complete versus partial animation results.

### Local M3 animation and picking

Use `actor.add.localModel` inside `cutscene.compose` or `cutscene.apply` to bind a local MD34 sequence. Put the model under `Base.SC2Assets/Assets/` and pass its engine path starting with `Assets/`. This opt-in path reads the binary workspace, including staged assets. It rejects missing files, unresolvable clip names, duplicates and empty time intervals before the scene is written. Each referenced model is read once per request. A successful response includes `localModels` with the selected sequence range.

```json
{
  "file": "Base.SC2Data/Cutscenes/Orbit.SC2Cutscene",
  "operations": [
    {
      "op": "actor.add",
      "as": "ship",
      "name": "Pilot",
      "modelPath": "Assets/Beacon07/Runner.m3",
      "position": [0, 0, 0],
      "duration": 34000,
      "localModel": { "role": "subject", "clip": "Stand", "playback": "once" }
    },
    {
      "op": "light.add",
      "as": "lamp",
      "name": "Drive",
      "duration": 34000,
      "point": {
        "position": [-1.25, 0.6, 0],
        "color": [0.09, 0.64, 1],
        "intensity": 1.8,
        "near": 0.15,
        "range": 1.8
      }
    },
    {
      "op": "property.animate",
      "object": "@lamp",
      "property": "colorMultiplier",
      "keyframes": [
        { "time": 0, "value": 1.8 },
        { "time": 1800, "value": 0.3 }
      ]
    }
  ],
  "dryRun": true
}
```

- `subject` enables hit testing. `background` and `effect` disable it and lock the node to keep scenery out of the way. Select a subject as the owner of all parts that should move together.
- `clip` must match a sequence name exactly. Use `clip: null` for static geometry. For separate M3A sources, catalog IDs or unrestricted legacy authoring, keep using the existing explicit layer and animation operations.
- `once` uses the shorter of the sequence and object durations. `loop` repeats at native speed. `stretch` sets playback speed to the sequence duration divided by the requested duration. Times are native ticks. An object without a duration uses the original clip length for its animation block. A moving property curve alone does not populate the Animation Layer.
- `light.add.point` emits a type 1 local source. Use normalized RGB, nonnegative intensity and optional specular strength, and 0 ≤ near < range in scene units. Animate the position and multiplier on the light itself. Use a lit hull material to receive light and a separate emissive texture for luminous details.
- Use `camera.create.start` together with `duration` for a bounded camera object. A Director shot still needs `shot.add` at its start time. The preview timeline intersects Director shots with camera visibility. Position keys use the common scene clock.
- For a backdrop sphere, check the distance from each camera to its center plus the radius against the far plane throughout every shot. Keep the camera inside the sphere. Scale camera coordinates, model offsets and local light ranges together. For articulated objects with nontrivial local axes, export the articulation on M3 bones and keep the actor transform for world placement.

For a direct M3 actor, the native editor adds 90° to Object Z facing, just as it does for a catalog model. A model built nose-forward along local +X therefore needs a facing of -90° to travel along world +X. Omit rotation for the native default or set `rotation` to `[0, 0, -90]`. An explicit zero Z points that nose toward +Y. Use the same convention for the scenery and effect anchors. Parent the roll to a bone when it must remain on a model-local axis. Local lights use world positions, so verify their distance to each emitter after turning the hull. The preview leaves direct models with `useSceneRotation` enabled on the previous path until that case is verified separately.

The clip preflight checks sequence metadata. Verify the actual geometry, textures, rig, lighting and camera cuts through `cutscene.preview` and on the target Editor build.

### WebGL display calibration

Use the optional `displayGain` multiplier (0.25–4, default 1) with postprocessing enabled for a specific preview or capture. The graded WebGL pass multiplies RGB after the color map and before clamping. Ungraded views, CPU images, the underlying light preset and native XML retain their authored values. Keep a separate set of reference images to evaluate any adjustment. Beacon 07 uses 0.89 for its WebGL viewer only, fitted on 16 reference frames and tested on 15 other frames in the same scene.

### Move actors in the WebGL preview

Pause playback and select a visible, unlocked actor in the inspector. Use **Move XYZ** (`Сдвиг XYZ`) and drag the X, Y or Z handle. Hold Shift to snap to 0.1 world units. The viewer projects world axes through the active camera. It hides axes parallel to the view and rejects constrained actors and conflicting or nonlinear channels. Moving an animated axis upserts a key at the nearest native tick. On a new track a single key affects the whole scene. Add a second key to interpolate.

**Export edits as JSON** (`Правки JSON`) exports the arguments for `cutscene.apply` with `dryRun: true` and the original source SHA-256. Review the diff before staging. **Reset** (`Сброс`) discards every movement in the preview. Reloading also discards these edits. This does not change the open Editor document.

### Capture a new camera from the viewport

Drag to orbit. Shift-drag or use the middle button to pan in the rolled view plane. Alt-drag rotates at a fixed eye position. Ctrl-drag changes roll. The wheel changes distance and Shift-wheel adjusts field of view. Press **D** to return to Director. **Export camera as JSON** (`Камера JSON`) exports the current eye, target, roll, FOV convention and clipping planes as a new static target camera from the current tick to the scene end. Review this independent `cutscene.apply` dry run before changing any Director cuts. Re-export other drafts after committing a change to the same source.

### Screen-space reflections

`cutscene.preview` and `cutscene.render` accept `reflectionStrength` from 0 to 1 with postprocessing. It defaults to zero. A nonzero value enables a WebGL2 material buffer for opaque standard M3 passes. It uses world-space normals, the specular texture and gloss response. Rays follow the active camera projection with bounded steps and depth refinement. Reflections fade near the viewport boundary and cannot resolve off-screen or hidden geometry. This optional simulation is separate from SC2 environment layers and is never written to native XML. At 1920 × 1080 it adds one 8,294,400-byte RGBA8 target.

### Camera focus and depth occlusion

The WebGL preview reads `falloffStartNear`, `falloffEndNear`, `falloffStart`, `falloffEnd`, and `doftype`. An explicit pair of distinct nonnegative distances gives a soft transition for that side. Without a pair the renderer uses `focalDepth` and `fstop` for lens blur. Setting `depthOfField` to 0 disables blur. `maxcoc` limits the preview radius to 24 pixels. The aperture samples foreground separately at depth discontinuities. The preset's `AOOcclusionRadius` controls view-space depth sampling with slope-aware occlusion. The precise SC2 mode mapping and pass order remain unverified. These effects affect the local preview only.

### Compare an Editor export with an earlier effects page

Keep the original scene until the verification succeeds. Read `cutscene.effects.inspect` on the original. Pass an earlier `items` array as `expected` to any of the three inspectors on a new file or to `live.cutscene.export` inside `inspect`. Each call accepts up to 250 expectations. The comparison covers the entire new XML snapshot, independent of the requested page. Repeat for remaining pages on the same saved copy and check the returned source hashes. A missing or ambiguous GUID, a different tag, a changed parent or a change to any supplied attribute returns `passed: false` with `retention.changes` and stops a normal batch. The operation never retries a write. Attribute comparison uses decoded text, so numeric formatting changes also require review. For a structural check omit `properties`. This check does not compare an arbitrary subtree or verify engine playback.

A scratch mod round-trip in Editor 98745 dropped an empty `CCutsceneNodeActorMsg` and its timed `CCutsceneElementActorMsg`. The validator warns with `ACTOR_MESSAGE_SAVE_RISK_98745`. MCP preserves opaque tracks on unrelated edits. Dispatch and the encoding of a valid payload remain unconfirmed.

### Read-only terrain context

Set `actor.add.blendToTerrain` between 0 and 1. Editor 98745 wrote `blendToTerrain="1.000000"` for Toggle Follow Terrain in a saved scratch scene. The native interpolation and World Editor appearance still need validation. Use the existing properties path for `followTerrainOffset` on a compatible actor. The player samples both existing blend and offset curves.

`cutscene.preview` and `cutscene.render` accept `terrain`. The default `auto` reads local `t3Terrain.xml` and `t3HeightMap` only for actors with a blend or track. Missing or invalid data produces a diagnostic and keeps authored heights. Use `off` to skip, `required` to fail on unavailable height data, or `surface` to require both components and show a neutral reference mesh with at most 257 × 257 vertices. The height grid can contain at most 1025² samples. Draft files take precedence. Both component hashes and staging states are rechecked before publishing a preview.

The CPU and WebGL preview sample bilinear heights in map coordinates after a path and before parent constraints. The target Z includes the follow offset and height offset. Out-of-map poses keep their Z and produce a frame diagnostic. The context mesh only exists in the player. This view does not import map textures, fog of war, cliffs, placement objects or modify terrain.

### WebGL emission and local shadow tests

The viewer runs a seeded emitter clock at 60 steps per animation second. World-space particles and ribbon points sample the actor and bone at emission time. Model-space effects use their live anchor once at draw time. Tail quads follow velocity. Ribbons use simulated opacity and per-end age. A clip change or rewind resets the simulation. Long seeks can be approximate. Limits include 240 simulation steps per seek, 2048 historical actor samples per frame, 32 simultaneous simulations, 4096 particles and 512 ribbon links. Inspect `liveParticles`, `liveRibbons`, `effectClamped` and `droppedEffects` on WebGL captures. The drop count covers skipped draws and simulated particle and ribbon losses during the update. Exact engine forces, projector behavior and CPU effects parity remain open.

Each tap of an Omni or Spot shadow reprojects the receiving triangle onto the selected shadow texel. The bounded slope correction reduces self-shadow striping on inclined surfaces.

### Director window

The preview opens in a blue desktop layout. At widths below 1180 CSS pixels the viewport uses the full width and the object and property panels open as overlays. At desktop widths they dock on the sides. Click a scene object or a timeline label to open its inspector. The Light menu selects a native scene light directly. Drag the divider over the tracks or focus it and use Up/Down. Double-click to restore automatic sizing. The View menu also resets the layout.

Press F for the large frame, T for the timeline, L for lights and D for Director. Escape closes menus and exits the large-frame mode. Fullscreen is available when supported by the browser. The canvas retains the requested aspect ratio and fitting a larger display does not alter the cameras or scene source.
