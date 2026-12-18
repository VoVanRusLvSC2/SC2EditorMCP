# Changelog

## Unreleased

- Start the editor-live profile with its own SDK tool index and share the
  same document session when loading the full project on demand.
- Recheck paged trigger trees including selection changes, group terrain
  samples and localization reads, and reuse bounded Data catalog indexes.
- Add local dependency reporting through modkit.updates and refresh the
  ModKit-Blizzard pin. Keep Game Toolkit source and executable pins separate.
- Support verified portable builds with both current-document adapters.

- Inspect and organize mission startup with one Map Initialization dispatcher,
  ordered Run Trigger calls and visibility into conditional branches.
- Add the native worker gathering action by player and region. Repeatable setup
  verifies an existing order and keeps grouped Undo and Redo available.
- Read only the requested trigger pane and avoid redundant document-state
  reads. On the benchmark map, the median repeat worker-order check fell from
  4.72 seconds to 1.38 seconds.
- Restore the lint, formatting and architecture gates for GitHub Actions.

[Current-document workflow and benchmark](docs/EDITOR_LIVE.md)

## 2026-10-30 — Guarded authoring performance, alpha.21

- Coalesce compatible Text, Settings, Terrain and Placement commands alongside
  Data recipes. Report underlying call counts and preserve ordered transaction
  boundaries, schema defaults and rollback within each group.
- Add compact scalar unit/spell updates, bounded multi-model inspection and
  multi-time scene requests. Preserve omitted/manual fields and main Actor graphs.
- Reuse guarded dependency preparation, candidate Script documents, immutable
  GUI XML/graphs, GUI library contexts and exact-content Browse/UI/AI indexes.
- Batch native Data fields and string-table spans; bound Terrain brush regions
  and archive reads. Retain source hashes, stale guards and reopened verification.
- Share M3/texture/light preparation and verify preview artifacts before reuse.
  Keep cold/warm, local preparation, native compile and gameplay evidence distinct.
- Fix Settings lifecycle result references and add inherited command-card repair
  suggestions without overriding existing buttons or claiming native visibility.
- See [performance contracts](docs/PERFORMANCE.md) for measurement scope and limits.

## 2026-10-28 — Editor Toolkit 1.1 release candidate

- Pin the complete SHA-verified1.1.0-rc.1 package/native protocol16; preserve the
  existing31 public operation names and private runtime/source boundary.
- Expose explicit Terrain camera target/angles/distance/FOV through
  `editor.capture`, validate incompatible selectors, and retain original numeric
  readback. Two different native frames are reviewed on an unchanged lab map.
- Forward immutable effective-field query/comparison filters and retain exact
  value/coverage metadata, including false/null and bounded page continuations.
  Positive new field-enabled audit queries remain untested in this integration;
  mocked adapter checks and an actual unknown-report refusal are separate evidence.
- Add the independent installed1.1 schema fixture and targeted regression checks.
  Historical compilation, audit and gameplay records keep their original versions.

## 2026-10-26 — Minimap images and inherited UI batches

- Add guarded `map.minimap.rebuild` using the ModKit overview and a complete
  top-left-origin TGA 2.0 envelope. New terrain foundations share that encoder.
  The native lab minimap now displays terrain and unit markers after replacement.
- Exclude transaction temporary files and backups from ModKit input identities;
  preserve real source/dependency change detection during staged minimap saves.
- Apply the inherited Core child schema consistently in `ui.apply`, including
  batched creation and property edits. Invalid batches retain atomic rollback.
- Record actual SceneBrowser web rendering separately from movie playback:
  YouTube's embed page reports a configuration error, and its ordinary watch page
  rejects the old embedded browser. YouTube video playback remains unsupported
  by this tested runtime; no downloaded-video substitution is used.

## Generic Frame templates and economical GUI authoring — 2026-10-26

- Accept every known Core template on generic Frame while retaining specialized
  class checks. Validate exact inherited container children without granting
  specialized properties to a new base root. Preserve native playback uncertainty.
- Make `ui.create_restricted_frame` inherit a verified Core container and named
  child through Frame by default; retain the explicit legacy typed strategy.
  Document the in-game movie route and keep YouTube playback unconfirmed.
- Add immutable `script.plan_file`, explicit source-hash guarded file replacement,
  cached GUI graph metadata and compact runtime receipts that retain diagnostics.
- Admit only exact declarative Action-splice macros behind original-Editor
  import proof. A new deeply nested string-Generic-Event program and its editable
  GUI both produced 729/121/81 in real SC2; converter round-trip limits remain.

## Focused GUI import and UI lifecycle outcomes — 2026-10-26

- Finish the bounded four-area functional pass with explicit per-case evidence
  and limits; reuse the already observed complex native GUI import instead of
  replaying its successful controls. Keep the cross-scope generation finding.
- Record one new editable-GUI UI lifecycle fixture: page-dependent hero routing,
  destroy/rebuild, exactly-once callbacks and disabled/stale-control refusals.
- Document native assertion-path limits and inactive-locale removal during the
  original Editor save. Ordinary map sources remain unchanged; all-locale
  preservation and universal release readiness are not inferred.

## Source bounds preflight and compact job handles — 2026-10-26

- Reject out-of-bounds movement/placement points and unreadable source MapInfo
  during test planning, before any Editor job. Keep the independent exact
  native-saved artifact check and archive-digest cache semantics.
- Retain `ready`, `jobId`, state, phase and outcome in compact MCP responses so
  clients can inspect readiness and poll the owned job without full logs.
- Record the compound F1 ownership/manual-edit/native checks and retain their
  original failed expectations. Remove obsolete GUI save/reopen pending wording.

## Guarded authoring and scoped native acceptance — 2026-10-26

- Pin Editor Toolkit 1.0.0/protocol15 with verified release assets, bounded owned
  jobs, storage preflight and explicit native outcome handling.
- Add guarded landscape edits, material patches, decor variations and joined
  cardinal ramps while preserving manual content and stale-input protection.
- Validate authored mod exports and Data class changes; reject the specifically
  observed ordinary CWeapon load failure without inferring a general abstract ban.
- Preserve qualified GUI type metadata and expose native compatibility findings;
  retain explicit zero-bound helpers instead of silently changing array sizes.
- Add route, formation and placement observations with game-clock checks, plus
  digest-bound evidence inventory and current-release acceptance selection.
- Publish scoped native records and English operating guidance. Historical
  evidence, unfinished stress cases and human visual acceptance remain distinct;
  this update does not declare universal compatibility or complete readiness.

## Stable mounted dependency identity — 2026-10-23

- Persist CASC root registration order across first mount, remount and reconnect;
  migrate legacy cache metadata without changing DocumentInfo precedence or
  dependency/content guards. Installed MCP repeats keep the native map payload
  unchanged and avoid unnecessary owned-zone rebuilds.
- Record original-Editor save/reopen and saved-artifact execution for explicit
  runtime registration, alongside the retained native structure/zero-bound GUI
  compilation failure. Local emitter execution and native GUI validity stay
  separate acceptance scopes.

## Shared asset-index performance — 2026-10-23

- Accumulate ordered asset provenance once per reference, preserving existing
  identity, first-source metadata and response ordering. Retain dependency and
  stale-transaction guards. Exact real-MCP page/plan comparisons and focused
  regressions cover the change; measured cold-query improvements are scoped.

## Optional private game runtime integration

- Add a compact `game` MCP profile and five tools forwarding the external
  SC2GameToolkit's discovered runtime operations. Preserve native images and
  failed/unsupported/inconclusive verdicts.
- Require explicit local launch configuration, workspace-contained saved maps,
  owned-session operations and source digest checks. Block launch/stop bypasses
  inside recordings and scenarios; drain accepted requests before EOF shutdown.
- Keep the private upstream runtime external to source and portable distribution.
  Document source privacy limits and keep test instrumentation out of delivered maps.
- Add bridge/stdio regressions and an outer-MCP verifier with opt-in live mode.

## SC2EditorToolkit verified scope — 2026-10-21

- Publish a path-free native acceptance record, actual core regression status lines, a module readiness matrix and explicit unsupported/unverified scope. Keep private archives, generated user scripts, DLLs and screenshots local. The public product/MCP display title is SC2EditorToolkit; existing protocol IDs, tools, links and license attribution remain compatible.
- Add opt-in `native:verify` through real MCP, including PNG payload/hash checks, and `evidence:check` for the recorded source scope. Seven public editor tools and eight upstream operations were exercised; listing 18 upstream tools is not execution of all of them.
- The expanded core run found and fixed placement replay duplication. Cache the applied post-state so an unchanged repeated request stays idempotent, while rollback can be planned again. Final core run: 288 tests, 287 pass, zero failures, one Windows platform skip. The public record retains initial failures and resolution notes.

## Native connection fix — 2026-10-21

- Upgrade the complete Toolkit package to 0.9.2-rc.1 / native protocol 11. Share a single reviewed version/protocol/SHA-256 pin across setup, discovery and transport, reject mismatched runtime receipts, and retain the pin/installer in portable builds. Installation remains explicit; no automatic downloads during map authoring.
- Original load/Data, GUI generation/compilation, 60-component save/close/reopen comparison and whole-map PNG export passed on a private arena snapshot. The previous Win32 126 failure did not reproduce; the user archive was unchanged. This does not certify arbitrary maps or gameplay.
- Keep successful native phases in full local evidence rather than repeating them in compact MCP responses; retain failed/unknown phases. Builds, lint and 28 bridge/batch/transport regressions passed.

## Native Toolkit diagnostic integration — 2026-10-21

- Pin Toolkit 0.9.1-rc.1 / native protocol 10 with package checksum, executable hash and build-version checks. Preserve the previous runtime and required attribution.
- Add paginated `editor.cameras` and exact saved-camera selection in `editor.capture`, retaining original camera readback and its explicit limits. ModKit remains the fast map preview.
- Preserve native controller/phase failure evidence in compact jobs. Unknown log counts stay null; failed capture cannot return an old image, and failed checks cannot export previous Galaxy through the bridge.
- Local validation: 26 integration/transport/batch tests, builds, lint and English-prose checks passed. Real MCP enumerated two fixture cameras and rejected an unknown ID. Native loading, compilation, roundtrip and camera rendering are blocked by reproduced Win32 126 hook setup failure; this is not native stability acceptance.

## ModKit native terrain tools — 2026-10-19

- Connect original ModKit format owners for CellAttribute pathing paint/fill, raw pathing/creep channels, vertex-color stroke bytes, fluff records, guarded complete HRDT groups/duplicate-key repair and PATH hints. Preserve existing coherent terrain writers and expose existing seeded Placement decoration/snap through terrain aliases.
- Add native texture palette/block-set authoring, donor ramp transfer and qualified diagonal fitting/widening. Coordinate HMAP/SMAP/CLIF/LFCT, preserve unrelated native bytes and reject unsupported opaque layouts.
- Add static navigation PNG/route preview with bounded canonical Data/CASC footprint closure, explicit missing dependencies and catalog=false fast mode. Retain engineValidated=false; no live SC2 simulation claim.
- Keep plans staged and stale-checked; fix modkit.save to commit binary transaction groups as documented. Add native round-trip, footprint, diagonal transport and transaction tests plus actual stdio MCP import/paint/save/navigation/export acceptance. No Editor/game used.

## ModKit Data, CASC and map preview — 2026-10-19

- Add a pinned optional ModKit runtime and shared public Host/ModContext adapter. `data.modkit.query` returns selected effective fields, authoring rows or paged IDs with dependency/source provenance. Existing Data writers retain their transaction guards.
- `map.preview` uses the ModKit world renderer and its model/texture loaders, producing compressed self-contained WebGL HTML and optional CPU PNG/MCP images. Retain explicit partial coverage and GPU/CPU differences; no SC2 visual-parity claim.
- Route existing CASC tools through ModKit when installed, with local-only reads and a native CascLib fallback selectable at startup. Read real content/encoding keys from existing ModKit reader methods, completing missing declarations while preserving the original MD5/SHA integrity guards.
- Add snapshot/path/binary/provenance/schema tests and real stdio MCP acceptance on local Agria. No Editor/game or real browser/GPU launched. Runtime source pins, compatibility patch and setup instructions: docs/MODKIT_INTEGRATION.md.
- Fix large converted UVM codec selection: retain the synthetic .uvm extension so rigs, Stand animations and materials reach the original world renderer. Recheck the later Agria v8 with native cliffs/ramps; expose model facet/piece counts and fit the whole map. Preserve native CASC metadata mode and existing Data/Terrain writers; document the comparison and a future upstream patch.

## Cutscene renderer v61 static sampler bias — 2026-10-16

- Qualified ordinary DDS 2D and native cube bindings now apply the native constructor MipLODBias of -0.75 to implicit, explicit-LOD and gradient sampling. Authored sampling bias remains additive; the GPU program cache distinguishes native and legacy bindings.
- Preserve legacy PNG/video/RTT/effect sampling and the blue Director UI/property inspector. Full runtime graphics-quality selection and matched original GPU images remain unverified.
- Validation: normal/release builds and serializable factory parity; 172 focused tests, 454 offline ESSL compile/link pairs and 322 recorded scene moments across six local cutscenes. These are source/data/command checks, not driver, pixel or frame-rate validation. `engineValidated=false`, `allSupported=false`.

## Cutscene renderer v60 original 2D mip transport — 2026-10-16

- Carry original rectangular DDS BC1/BC2/BC3 and mask-decoded RGB32 mip chains from the asset producer into the shared WebGL2 loader. Select a bounded original mip instead of resampling or generating levels; retain the PNG fallback for other preview paths.
- Upload compatible S3TC blocks directly or decode the same source levels to RGBA, with explicit maximum mip level and wrap state. Validate partial chains, dimensions, truncation and malformed payloads before allocating GPU resources.
- Local input checks cover 941 texture/size cases and 7,969 source mip subresources. Game resources, embedded HTML players, screenshots and raw research are excluded from source publication.
- Shared shadow-camera geometry and its numeric tests are included as source preparation; it is not connected to active shadow rendering. Native shadows, complete lighting/postprocessing, FX/terrain/audio parity and original-frame comparison remain open.

## Cutscene renderer v54 native detail-normal UVs — 2026-10-16

- Qualified ordinary native materials now sample both detail normals with config1 coordinates and independent mask1/mask2 gradients. A missing mask2 uses the first native UV emitter; disabling its colour contribution retains its animated gradient coordinates.
- Retain raw LAYR flags and related-UV provenance on new imports. Existing local Davis materials receive metadata checked against the same SHA-matched M3; geometry, animation and source property values are preserved.
- Blue editor UI and authored-property inspector remain. Native image parity, full sampler/lighting/shadow rules and unsupported UV families remain unvalidated.

## Cutscene renderer v53 native normal-blend activation — 2026-10-16

- Read native MAT bits 0x4 and 0x08000000 for detail-normal blending and the second mask. Qualified two-detail materials now sum enabled masks, choose one detail normal by sign and blend with squared weight; a missing disabled second mask no longer replaces the result at full weight. Raw-disabled blending ignores retained detail layers.
- Reuse the existing signed CPU/GPU material implementation and per-property M3A sampling without mutating imported materials or animation IDs. Six General Davis hair materials in the city scene take this route. Detail UV/gradient ownership, disabled-layer defaults and matched native images remain open; this change does not establish full lighting parity.

## Cutscene renderer v52 native environment LOD — 2026-10-16

- Apply the native ordinary type4 UV matrix to explicit color, normal, gloss, emissive, mask and alpha layers: XYZ rotation about the native half-unit pivot, negative offsets and XY tiling. Existing per-property M3A samples supply the transforms. Upload the native two-row matrix as mat4x2. Height/parallax, flipbooks, detail-normal ownership, other UV emitters and special/PBR/FX paths keep prior handling.
- For qualified native cube Envio materials with raw MAT bit0x800, compute Windows SC2 explicit LOD from normal-map UV derivatives or the interpolated eye-to-vertex vector times0.25, plus floor(log2(source face size)) times one minus processed gloss alpha. Source size is independent of available mip count; EnvioMask keeps implicit LOD.
- Share one gloss sample with specular/local-light calculations. Preserve unclamped/unsquared gloss for the LOD bias; explicitly handle zero derivatives before GLSL log2. Native sampler state and matched original/GPU pixels remain unverified.

## Cutscene renderer v51 native cube mip transport — 2026-10-16

- Preserve DDS cube faces and original mip levels in compact BC1/BC2/BC3 or decoded RGBA payloads. Qualified ordinary environment materials use real samplerCube bindings; the original atlas remains available for other routes.
- Upload original compressed blocks when S3TC supports the dimensions; otherwise decode each native mip to RGBA. Set the actual maximum level, including intentionally preblurred single-level resources; never generate new cube mips from an atlas.
- Preserve native ambient cubes, ordinary 2D images, RTT and special-effect routes. Native gloss-based explicit LOD and multi-owner/alternate environment modes remain pending; this change does not establish original-frame fidelity.

## Cutscene renderer v50 DDS cube orientation — 2026-10-16

- Reverse rows within each DDS cubemap face when packing the preview horizontal cross. This compensates for the existing cubeUv shader V convention and restores the native Direct3D/OpenGL face orientation; ordinary 2D DDS images keep their original rows.
- Keep native DDS rows for real ambient samplerCube uploads. Gradient-face checks exercise both material-atlas and native ambient sampling at 96 off-axis directions.
- Version only the cube thumbnail cache so previously cached inverted faces are regenerated. Preserve source DDS resources, model/animation data and the existing material shader math. Native roughness LOD, mip retention and cube-edge filtering remain pending.

## Cutscene renderer v49 environment UV matrix — 2026-10-16

- Ordinary standard mesh materials with one enabled environment layer transform decoded world normals and interpolated incident vectors before reflection/projection, using the native offset/XYZ rotation/scale order. Both inputs use homogeneous w=1; transformed normals retain their native length.
- Consume the existing per-property M3A sampler and distinguish matrix routes in the GPU program cache. Remove the old post-projection UV/parallax adjustment for this route, including cube sampling.
- Materials with multiple environment owners or flipbooks keep the previous preview route. Special/FX and alternate runtime modes, roughness LOD and original GPU image parity remain open; this is not a claim of complete native rendering.

## Cutscene renderer v48 environment vectors — 2026-10-16

- Standard native M3 environment/enviMask projections use the decoded world normal and an interpolated world eye-to-vertex vector. Previously they used the geometric view-space normal, so normal-map detail did not steer these reflections.
- Include the native environment route in the GPU program key and prewarm it. Preserve specialized/PBR paths, ordinary UVs and existing animation sampling. Full native environment UV-matrix order and roughness/LOD remain pending.
- Validate generated ESSL with the official Khronos glslang compiler: 453 unique vertex/fragment pairs, including 176 environment variants, compile/link offline. This does not validate GPU pixels, native image parity or performance.

## Cutscene renderer v47 material flags and LotV textures — 2026-10-15

- Correct native MAT bit 0x800 polarity for specular energy in the importer, encoder flag helper and old embedded-model adapter. Preserve raw flags and specialized material families. Environment roughness blur is still pending.
- Decode RGB32 DDS cubemaps into the existing reflection atlas, retaining channel masks, face order, pitch and face-major mip offsets. Validate missing faces, mip bounds and truncation.
- Resolve ordinary media under the selected locale as well as base assets, keeping dependency precedence and explicit paths. This restores localized Raynor body and Hyperion screen textures used by LotV.
- Reserve up to 25 Mi pixels instead of 24 for texture previews, allowing recovered texture layers to fit without shrinking already embedded textures during a local update. GPU mip storage can increase by about 5.3 MiB at this limit; no FPS improvement is claimed.
- Real LotV resource decoding and offline scene/command checks cover these changes. Actual GPU pixels, performance and native visual parity remain unverified.

## Cutscene renderer v46 texture filtering — 2026-10-15

- Adapt ModKit's MIT static texture filtering with a maximum of 8x anisotropy, bounded by the device capability. Cache extension queries per context and retain trilinear mipmaps without the extension. RTT, video, palette, ambient cube and postprocess sampling keep their existing paths.
- Report the selected filtering factor in frame/MCP capture diagnostics. Keep upstream attribution and permission inside serialized players and in `vendor/modkit-scene`.
- Audit pinned ModKit and ModKit-Blizzard sources against the current renderer. Their preview light floor, four-light route, generic shadow filter and incomplete reflection projection are not adopted as SC2 equations. Native image parity and the Nova color discrepancy remain unverified.

## Cutscene renderer v45 MCP capture and light budget — 2026-10-15

- Add `cutscene.render`: capture a requested native tick from the existing WebGL2 player and return a PNG through MCP, with frame, renderer and light diagnostics. Use an isolated background browser profile, bounded CDP pipe calls and a unique output file. No SC2 Editor or software-rasterizer substitution.
- Preserve exact capture dimensions, wait for media readiness and warm the existing RTT targets. Capture protocol/controller and MCP output tests use fakes; actual browser capture and native-frame parity remain unverified.
- Use up to 128 local lights on devices with at least 1024 fragment uniform vectors; retain 32/8 tiers for smaller devices. Report omitted lights and skip zero-attenuation lighting work. Nova reference frames previously lost 21–28 active lights at the 32-light cap; hardware performance and visual improvement still need measurement.

## Cutscene renderer v44 playback and material lighting — 2026-10-15

- Fit the timeline and seek slider to the last enabled End Scene instead of extended camera/model lifetimes. Show the exact endpoint and elapsed/total time; keep authored data intact.
- Handle simultaneous bookmark commands and eligible jump targets, and reset the audio clock on jumps, loops and scrubbing. Start 2D voices at their authored gain before the first sample; preserve stereo and per-event SoundData levels.
- Accumulate local diffuse/specular lighting before material and reflection layers. Environment specular uses incident light independently of the material specular map; avoid repeated material texture samples inside the light loop.
- Add “Materials without LUT” for comparing color grading while retaining lighting and tone mapping. Full native lighting, shadows, audio mixing and frame parity remain unvalidated.

## Cutscene renderer v43 material preview — 2026-10-15

- Integrate the useful material ideas from the supplied render-preview archive into the current TypeScript source. Preserve v42 lighting, colorization, camera, UI, large-scene and depth fixes.
- Use a bounded alpha cutout for eligible hair masks; keep authored thresholds, alternate masks, ordinary transparency and actor fades. Software standard-material snapshots share the hair policy.
- Merge eligible opaque CMP_ reflection/height details with the textured base. Keep surface-specific caches, parallax height and native property ownership; restore separate passes for animated alpha and prepare both shader variants before playback.
- Share finite radial-light parameters and report equal/reversed-endpoint fallbacks. These preview policies are approximations, not native-engine validation. Background browser capture remains separate pending safe integration.

## Cutscene renderer v42 and shared lighting — 2026-10-15

- Add blue editor panels, the complete authored-property inspector, independent frame guides and output fitting, and selectable Director/timeline objects.
- Correct native Actor/Light rotation conventions, camera basis, ordinary material HDR factors, independent environment-cube intensity and spot-light cone math. Accept the valid large city crowd mesh within bounded memory limits.
- Replace approximate RGB grading with shared HSL/Colorize/Variations and a 16-cube LUT. Correct tone contrast and enable the normal HDR WhiteShift stage in WebGL and CPU terrain previews.
- Document implemented features, remaining limits and the lighting roadmap in `docs/RENDER_STATUS_V42.txt`. Keep game assets and raw research local; retain existing attribution and third-party terms.
- Validation: release build and exported-source typecheck pass; the v42 targeted graph passes 327 tests with no skips. Native shadow passes, complete postprocessing and matched engine/GPU pixels remain open; `engineValidated=false`, `allSupported=false`.

## Offline previews, shared lighting and source publication — 2026-10-14

- Add v30 cutscene editor panels, resource/object selection, live Property/Value rows, independent 16:9/16:10 frame guides and output fitting, RTT source view, render resolution and explicit repeat/End Scene stop controls. Correct transparent object sorting, guard depth clears against inherited state, and resolve authored EnvironmentLight cubes. Native portrait transforms and full lighting/shadow fidelity remain open.
- Add offline WebGL2 cutscene playback with typed M3/M3A property bindings, layered animation sampling, materials, embedded cameras/lights, RTT, localized audio/subtitles and a selectable timeline.
- Share catalog lighting, Key/Fill/Back, ambient environment and tone operators across previews; retain MCP authoring for map lighting, cutscene lights and fog.
- Add asset/UI/dialog previews, sequential MCP batches, readable UI XML writes and bounded Data reads.
- Keep UI child insertions inside the parent even when opening/closing tags share one line; focused Script transport checks enforce allowed namespaces as the UI tool surface grows.
- Prepare material shaders with playback defaults, reuse per-material samples across batches and preserve the composite depth contract. Full native rendering, shadows and portrait framing remain unvalidated: `engineValidated=false`, `allSupported=false`.
- Add the original-code attribution license and module credits; credit Surface Toolkit to vise as identified by the project owner, retaining third-party licenses/notices and unresolved compatibility/provenance notices.
- Keep game assets, private fixtures, reports, compiled helpers and generated players outside the current source tree in Git; retain source backends and required runtime registries. Previously committed history is not rewritten.

## Local empty Document module — 2026-10-11

- Add ten document.* tools for fresh dependent/extension mods and empty Arcade map foundations with optional initial flat terrain.
- Add native metadata/version and complete empty MapInfo factories, a bounded dependency/CTerrain resolver, guarded private materialization and exclusive packed output.
- Preserve existing module writers and focused profiles. Engine/native-default fidelity remains partial; no Editor was launched.


## Map Settings and portable MCP — 2026-10-11

- Separate `settings.*` module: lossless Attributes definitions/values/defaults, native variant clone and existing bindings, MapInfo v39 player parameters and thirteen known game-option bits.
- Full-map stale guards and shared multi-file stage/save; existing module implementations retained.
- Settings/landscape profiles, bundled stdio `SC2-MCP.cmd`, current Windows setup and capability report. Offline native fixtures and SDK checks only; Editor was not used.

## Unreleased — 2026-10-11

- Add a separate installed-game CASC module: local native MNDX/strict BLTE reads, bounded search/text/asset ranges, source build/CKey/SHA provenance, verified byte cache, explicit Data/Browse mounts and compressed Galaxy symbol summaries.
- Pin CascLib and include the native helper/license in Windows portable; imported ZIP metadata remains separately source-checked reference material.

- Add native LFCT v102 ground hide/show cell/area plans, visibility preview and placement exclusion, with a real p.SC2Map fixture and user-confirmed visual acceptance.
- Add direct terrain.paint/blend tools and correct the default blend strength to 0.5; real SDK tests exercise paint, blend, relief, hide, show and persisted save.

- Integrate the supplied Surface Toolkit into Terrain with ten scoped read-only `terrain.surface.*` tools, shared draft-aware snapshots, bounded byte previews and authored catalog/token inspection.
- Add codec/catalog regressions and real MCP SDK transport tests; include the XML parser in Windows portable builds.
- Replace stale README release banners with current module navigation and a complete Russian Terrain/repository guide.
- Remove obsolete standalone ALPHA summaries and one-off ALPHA reports; retain required registries, fixtures, format evidence and the renamed benchmark baseline.

## 1.1.0-alpha.20 — 2026-09-21

- Enrich pinned Galaxy native signatures with the official GUI action name, grammar, hint, FunctionDef identity and ParamDef identities from local `NativeLib.TriggerLib` and `TriggerStrings.txt` evidence.
- Correctly expose `Turn Ability Highlight On/Off` and `Turn Button Highlight On/Off` instead of presenting their internal Galaxy implementation identifiers as editor action names.
- Load and parse the 1.4 MB Galaxy native registry once per server process, build a fail-closed unique-name index and resolve context/validation calls by indexed lookup instead of repeatedly scanning all 2,200 functions.
- 277 regression tests executed: 276 PASS and one platform shell fixture skipped. Changed files pass ESLint; two unrelated pre-existing lint failures remain documented by the full lint run.

## 1.1.0-alpha.19 — 2026-09-21

- Add focused MCP module profiles through `SC2_MCP_PROFILE`/`SC2_MCP_MODULES`; retain `all` as the backward-compatible default and expose the active surface through `modkit.capabilities`.
- Defer large Data schema JSON parsing until the first Data query.
- Index `catalogsData.xsd` into a compact manifest and per-type shards; merge declared XSD evidence with observed Data schema descriptions and coverage.
- Make the checked-in Cutscene example deterministic and fix Windows-safe ESM fixture paths.
- 275 regression tests PASS, one platform shell fixture skipped; build and focused stdio transport tests PASS.

## 1.1.0-alpha.13 — 2026-09-14

- Add flat v110 water create/update/remove with observed 8-cell grid, overlap/UTF8/dependency checks.
- Add CWater material/state height, RGBA, UV, reflection/refraction, animation and lava fields with unknown XML preservation.
- Commit WaterData, GameData Includes, component manifest and water rectangles together; retain catalog read guards until save.
- Add terrain.water.inspect/plan and strict WaterMaterial/Water/UpdateWater/RemoveWater XML operations.
- 228 regression tests PASS, including real stdio water planning, mixed-file save and MPQ reopen verification. Complex body/wave sections and Editor/game acceptance remain unverified.

## 1.1.0-alpha.12 — 2026-09-13

- Add Map as the ninth module, with 11 tools for inspection, native archive import/export, cloning and bounded MapInfo metadata plans.
- Bundle pinned StormLib helpers; verify all 939 user entries across four supplied maps by extraction, packing and SHA-256 comparison.
- Add cross-process write locks and persistent prepared/committed recovery journals, including process-kill recovery tests.
- Block unverified water-body edits and retain opaque water data. Empty native water tables support confirmed dry-ground placement.
- 220 tests PASS. Clean-map creation, full Terrain, Galaxy script authoring and Editor/game acceptance remain unfinished. See CHANGELOG-alpha12.md.

## 1.1.0-alpha.11 — 2026-09-13

- Track preflight and validation text reads, exact external catalog snapshots and effective local drafts in per-request async contexts.
- Keep dependency read sets with staged text groups; verify before transformation, after validation and before rename.
- Wrap Data/AI preflight in the shared context; bypass AI/Browse caches during tracked editing and pin absence of root Triggers.
- Route Browse dependency XML/text/DocumentInfo through tracked reads without introducing writes to dependencies or Triggers.
- Add seven dependency tests: 205 total PASS. Directory enumeration, crash recovery and untracked binary/adapter reads remain explicit gaps.

## 1.1.0-alpha.10 — 2026-09-13

- Share project composition between MCP and GUI; load independent registries concurrently.
- Unify text, binary, Cutscene and font disk writes with one Workspace queue and UUID temporary files.
- Pin staged bytes/existence; reject external edits and mid-operation draft changes. Save/discard complete text groups, including joint layout/Include creation.
- Compensate handled multi-file failures without clearing drafts or intentionally overwriting newer external edits.
- Reject ordinary symlink destinations and invalid UTF8 text editing; report configured adapters separately from actual verification.
- Add ui.project_status, GUI Project coverage and reproducible all-module registration/coverage audit.
- Add twelve tests: 198 PASS; build/lint/portable MCP and HTTP smoke PASS. Full SC2 semantics and Editor/runtime/Windows execution are not claimed.

## 1.1.0-alpha.9 — 2026-09-13

- Batch consecutive placement additions into one XML append/reparse with sequential-compatible ID allocation and failure-safe run validation.
- Use exact-distance spatial buckets for seeded scatter and plan validation; preserve alpha.8 seeded output.
- Bound terrain brush and sync texture traversal; reuse protection checks and palette lookup maps. Add one-snapshot ground sampling for decoration filters.
- Add placement.scatterDoodads with weighted assets, seed, height/slope/texture filters, water/protected geometry exclusions and spacing from existing centers.
- Add placement.snapToTerrain for selected existing Unit/Doodad IDs, preserving XY/unknown XML and setting the observed Doodad HeightAbsolute=1 flag.
- Fix ground-plan cache hashes and reject standalone placements based on unsaved terrain drafts. Fix combined-location GUI API routing to Terrain preview/apply.
- Add terrain.recipe.plan, compact Doodad MCP responses and GUI controls for ground-aware decorations.
- Add eight regression tests and real stdio execution checks. 186 tests passed; local benchmark output hashes match alpha.8. Native Editor/runtime acceptance remains unverified.

## 1.1.0-alpha.8 — 2026-09-13

- Add Terrain as the eighth module to the existing MCP/GUI/Windows launcher. Support native component inspect/sample/analyze, palette and dependency-aware asset queries.
- Add bounded height/texture brushes, Gaussian and edge preserving smoothing, seeded style recipes, nine geometric feature commands, strict JSON schemas and TerrainRecipe XML DSL.
- Preserve opaque native bytes and XML spans; update supported sync records with explicit reference-based strategies. Block unsupported cliffs/ramps/pathing and arbitrary water levels.
- Add template-preserving rectangular water entry edits and compatible whole-map donor stamps with source/dependency guards.
- Add grouped binary staging, backup, checksum checks, compensating rollback and exact in-session undo, including new-file removal.
- Combine placement.createLocation terrain and object results in one transaction; support ground snapping for individual Unit/Doodad plans.
- Add compressed native fixtures from four maps, binary/GUI API/transport regression checks, reproducible schemas, XML example and diagnostic preview. SC2Editor open/save and runtime validation remain NOT_EXECUTED.

## 1.1.0-alpha.7 — 2026-09-13

- Restore the real previous alpha.5 A.I. Module into the existing seven-module server; keep all alpha.6 Browse/Placement and latest Data features.
- Add ai.context/query/describe_type/apply/validate, native CustomAI lossless editing, aliases and shared-core atomic aiai registration.
- Connect Unit availability to Browse declared dependency policy and cost/supply inheritance to Data; fingerprint reference cache invalidation.
- Add A.I. Module GUI metadata, batch editor, reviewed preview/diff, validation and backup apply; no standalone EXE.
- Exclude Trigger/Terrain editing. AI writes only CustomAI and sibling ComponentList; read-only aidef/aidefwave links block renames/deletes, including force/native/validation opt-outs.
- Harden recursive unconfirmed structure gates, component registrations, ambiguous selectors, integer validation and single-quote escaping.
- Preserve prior extracted CustomAI sample bytes, add migration regression/transport tests and current schemas/reports. Populated waves remain opt-in and L5/L6 not executed.

## 1.1.0-alpha.6 — 2026-09-13

- Add a Russian README covering all six modules, startup, examples, safety boundaries and actual validation status; include it in the portable package.

- Add `browse.*` over the existing Data MCP and string-table parser, with ranked/localized search, source layers, bounded graph navigation and generic unknown catalog objects.
- Resolve local `DocumentInfo` dependencies transitively against explicitly configured unpacked roots; distinguish installed, declared and missing mods.
- Add separate Unit/Doodad placement plans, mixed batches, deterministic layouts, minimal-span editing of `Objects`, validation, preview/apply/rollback.
- Add universal `placement.createLocation` presets, including settlement quadrants with reserved crossroads, instead of a forest-specific tool.
- Integrate both modules with the existing stdio server, launcher and GUI; keep dry-run enabled by default.
- Pin effective/disk hashes at plan creation, recheck dependency readiness, preserve unknown XML, and prevent repeated commits of the same request within one server session.
- Add reproducible schemas, evidence scan and fixture demonstration. This remains an alpha: native MPQ/CASC discovery, real-map placement demo, editor round-trip and runtime acceptance are not validated here.
