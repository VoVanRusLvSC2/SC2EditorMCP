// Wire Live providers to a shared availability check. The active patch or placement
// job can use its own providers through its async context while competing calls stop.

import { EditSeries } from "./sequence.js";
import { WindowsMemoryDesktop } from "./memoryDesktop.js";
import type { Workspace } from "../../core/workspace.js";
import { LiveMemory } from "./memory.js";
import { LiveDocument } from "./document.js";
import { LivePlacement } from "./placement.js";
import { LiveDataXml } from "./dataXml.js";
import { LiveDataShortcuts } from "./dataShortcuts.js";
import { LiveTriggers } from "./triggers.js";
import { LiveUi } from "./ui.js";
import { LiveText } from "./text.js";
import { LiveCutscenes } from "./cutscenes.js";
import { LiveImports } from "./imports.js";
import { LiveRefresh } from "./refresh.js";
import { beginRefresh, refreshBeginSchema } from "./refreshBegin.js";
import type * as z from "zod/v4";
import { WindowsLiveDesktop, type LiveDesktop } from "./desktop.js";
import type { LiveRuntimeFactory } from "./runtime.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { LivePlacementJobs } from "./placementJobs.js";
import { LiveTerrain } from "./terrain.js";
import { LiveTriggerPatches } from "./triggerPatch.js";

// Child providers borrow the session transport. Only the workspace can shut it down.
class SessionDesktop extends WindowsMemoryDesktop {
  override async close() {}
  shutdown() { return super.close(); }
}

/** Current document providers plus explicitly selected same-file refresh; no new working map. */
export class EditorLiveWorkspace {
  private readonly transport = new SessionDesktop();
  readonly sequences: EditSeries;
  readonly memory: LiveMemory;
  readonly document: LiveDocument;
  readonly placement: LivePlacement;
  readonly placementJobs: LivePlacementJobs;
  readonly terrain: LiveTerrain;
  readonly data: LiveDataXml;
  readonly dataShortcuts: LiveDataShortcuts;
  readonly triggers: LiveTriggers;
  readonly triggerPatches: LiveTriggerPatches;
  readonly ui: LiveUi;
  readonly text: LiveText;
  readonly cutscenes: LiveCutscenes;
  readonly imports: LiveImports;
  readonly refresh: LiveRefresh;
  private readonly providers: Array<{ busy: boolean; close(): Promise<void> }> = [];
  private closing = false;
  private closeTask?: Promise<void>;

  constructor(
    workspace: Workspace,
    factory: () => LiveRuntimeFactory | undefined,
    blocked: () => boolean = () => false,
    readonly desktop: LiveDesktop = new WindowsLiveDesktop(),
  ) {
    // Let an active job call its providers without opening access to unrelated MCP requests.
    const seriesContext = new AsyncLocalStorage<boolean>();
    const seriesBusy = () => this.sequences?.busy && !seriesContext.getStore();
    const jobContext = new AsyncLocalStorage<boolean>();
    const patchContext = new AsyncLocalStorage<boolean>();
    const providersBusy = () =>
      this.providers.some(
        (provider) =>
          provider.busy && !(provider === this.triggerPatches && patchContext.getStore()),
      );
    const unavailable = () =>
      this.closing ||
      blocked() || seriesBusy() ||
      providersBusy() ||
      (this.placementJobs?.busy && !jobContext.getStore());
    this.memory = new LiveMemory(workspace.root, this.transport, unavailable);
    this.document = new LiveDocument(workspace.root, this.transport, unavailable);
    this.placement = new LivePlacement(workspace.root, this.transport, unavailable);
    this.placementJobs = new LivePlacementJobs(
      this.placement,
      this.document,
      (fn) => jobContext.run(true, fn),
      () => this.closing || blocked() || seriesBusy() || providersBusy(),
    );
    this.terrain = new LiveTerrain(workspace.root, this.transport, unavailable);
    this.data = new LiveDataXml(workspace, factory, this.transport, unavailable);
    this.dataShortcuts = new LiveDataShortcuts(workspace.root, this.data, this.transport);
    this.triggers = new LiveTriggers(workspace, factory, this.transport, unavailable);
    this.triggerPatches = new LiveTriggerPatches(
      workspace.root,
      this.triggers,
      this.document,
      (fn) => patchContext.run(true, fn),
      unavailable,
    );
    this.ui = new LiveUi(workspace, factory, this.transport, unavailable);
    this.text = new LiveText(workspace, factory, this.transport, unavailable);
    this.cutscenes = new LiveCutscenes(workspace.root, this.transport, unavailable);
    this.imports = new LiveImports(workspace, this.transport, unavailable);
    this.refresh = new LiveRefresh(workspace, factory, this.transport, unavailable);
    this.sequences = new EditSeries(this, unavailable, (fn) => seriesContext.run(true, fn));
    this.providers.push(
      this.memory,
      this.document,
      this.placement,
      this.terrain,
      this.data,
      this.triggers,
      this.triggerPatches,
      this.ui,
      this.text,
      this.cutscenes,
      this.imports,
      this.refresh,
    );
  }

  get busy() {
    return this.sequences.busy || this.placementJobs.busy || this.providers.some((provider) => provider.busy);
  }

  windows() {
    return this.desktop.constructor === WindowsLiveDesktop ? this.transport.windows() : this.desktop.windows();
  }

  beginRefresh(input: z.infer<typeof refreshBeginSchema>) {
    return beginRefresh(this.document, this.refresh, input);
  }

  capabilities() {
    return {
      module: "editor-live",
      apiVersion: "editor-live-2026-11-14-patches",
      backend: "current_document",
      copiesCreated: 0,
      reopensMap: false,
      reopensMapScope:
        "Direct mode; the explicitly selected same_file_refresh mode reloads the same path",
      startsEditor: false,
      directInMemoryMutation: true,
      sourceOverwrite: false,
      sourceOverwriteScope:
        "Native Save in direct mode; explicit refresh publishes only after original document release",
      dllInjection: true,
      dllScope: "Separate opt-in visible adapter, never the hidden test Toolkit",
      capabilityScope:
        "Direct current-document providers and native Save; explicit same_file_refresh reuses all existing component generators and reloads the same file",
      defaultWorkflow: { mode: "current_document", copies: false, save: "live.document.save" },
      document: {
        status: "live.document.status",
        save: "live.document.save",
        history: {
          inspect: "live.history", undo: "live.undo", redo: "live.redo", nativeEditorBuild: "5.0.17.98745",
          savedRevision: {
            inspect: "live.refresh.history", pending: "live.document.history_pending",
            recover: "live.document.history_recover", mode: "same_file_refresh",
          },
        },
        nativeSave: true,
        dirtiness: "Related native module captions and writable XML buffers, not only Terrain",
        pendingInlineInput: "Preserved; commit the existing native input before saving",
      },
      componentTransfer: {
        tempRoot:
          "Process-reported per-user physical staging store outside MSIX AppData redirection",
        legacyDialogPaths: "Bounded short paths shared by the packaged client and original Editor",
        longFilePaths: true,
        persistedUiBuffer:
          "Native savepoint only after exact stable-archive byte equality; mismatched pending source is preserved",
        persistedDataBuffer:
          "A committed local Unit XML buffer is acknowledged only after complete catalog comparison against the stable saved archive",
      },
      documentIdentity: {
        shortMapCaptions:
          "Read-only original Window menu plus exact map archive ownership by the same process/start identity",
        basenameOnly: false,
        dialogInput: false,
        limitations:
          "Short Mod captions, duplicate document names or missing archive ownership refuse; authoritative native document/revision IDs remain separate work",
      },
      memory: this.memory.capabilities(),
      placement: this.placement.capabilities(),
      terrain: {
        tools: [
          "live.terrain.inspect", "live.terrain.select_layer", "live.terrain.point", "live.terrain.world_point", "live.terrain.raise_at",
          "live.terrain.seed_plan", "live.terrain.seed_generate", "live.terrain.raise_batch", "live.terrain.lower", "live.terrain.paint_at", "live.terrain.paint_batch",
          "live.terrain.cliff_at", "live.terrain.vision_at", "live.terrain.vision_batch", "live.terrain.water_at", "live.terrain.water_batch", "live.terrain.pathing_at",
          "live.terrain.pathing_batch",
          "live.terrain.visibility_at", "live.terrain.visibility_batch", "live.terrain.flatten_all",
        ],
        scope:
          "Original Terrain panel, pinned Editor 98745 viewport-to-ground projection, and a full height-field dialog in the current document",
        regionalBrush: {
          operations: ["Height Raise", "Add Texture", "Cliff", "Vision", "Water", "Painted Pathing", "Terrain Cells"],
          editorBuild: "5.0.17.98745", undo: "native Edit history",
        },
      },
      data: { ...this.data.capabilities(), shortcuts: "live.data.shortcuts", nativeUnit: {
        create: "live.data.create_unit", remove: "live.data.remove_unit",
        attachFirstAbility: "live.data.attach_unit_ability", attachAbility: "live.data.attach_unit_ability",
        detachAbility: "live.data.detach_unit_ability", historyMode: "native",
      } },
      triggers: this.triggers.capabilities(),
      triggerPatches: {
        tools: ["live.trigger.patch", "live.trigger.patch_history", "live.trigger.patch_recover"],
        scope:
          "Journalled compact native command sequences with one process lease; same-file Save only without pending validation",
        atomicUndo: false,
        groupedShortcuts: "Opt-in, unsaved condition insertions, function creation, function and parameter renames, and preset, numeric or Boolean bindings in the active MCP session",
        inflightReplay: false,
      },
      ui: this.ui.capabilities(),
      text: this.text.capabilities(),
      cutscenes: {
        preview: "live.cutscene.preview", create: "live.cutscene.create", nodeAdd: "live.cutscene.node_add", modelAdd: "live.cutscene.model_add", soundAdd: "live.cutscene.sound_add", removeNode: "live.cutscene.node_remove", rotateNode: "live.cutscene.node_rotate", heightOffset: "live.cutscene.node_height_offset", moveNode: "live.cutscene.node_move", rename: "live.cutscene.rename", editorBuild: "5.0.17.98745",
        animationLayerAdd: "live.cutscene.animation_layer_add",
        exportScene: "live.cutscene.export",
        propertyLayerAdd: "live.cutscene.property_layer_add",
        curveOpen: "live.cutscene.curve_open",
        actorFlag: "live.cutscene.actor_flag",
        scope: "Open the native module, create or activate a document scene, control the preview, add stock nodes, models, sounds or animation layers, and edit supported timeline nodes.",
      },
      imports: this.imports.capabilities(),
      settings: { options: "live.settings.options", player: "live.settings.player", variants: "live.settings.variants",
        editorBuild: "5.0.17.98745",
        scope: "Original Game Options booleans, User/Computer control of regular player slots, and the first stock Other - Custom variant" },
      lighting: { presets: "live.lighting.presets", ambient: "live.lighting.ambient", editorBuild: "5.0.17.98745",
        scope: "Map-local preset discovery and ambient RGB, specular and emissive controls" },
      refresh: this.refresh.capabilities(),
      unsupportedScope:
        "Direct in-memory mode only; explicit same_file_refresh can prepare these components with existing generators. Native model/rendering acceptance remains per component.",
      unsupported: [
        "General terrain component replacement and unqualified brush families",
        "Atomic whole GUI graph replacement, comprehensive signature/reference migration and general localized trigger content",
        "Atomic UI/Data batches with linked localized Text, style and import components",
        "Direct player fields beyond control, general lobby variant editing, and lighting edits beyond existing-preset ambient color",
        "Placement of types absent from the current filtered palette",
        "Deletion beyond 32 active-layer objects; additional marker types, region shapes, cameras and property editing; whole-document object serialization preservation",
        "First records in additional Data catalogs and atomic commits across native XML dataspaces",
        "Authoritative native document/revision identity beyond guarded windows and component snapshots",
      ],
      fallback:
        "Use supported direct providers or explicitly accepted same_file_refresh; no checkpoint substitution or replacement of a locked open archive",
      evidence:
        "Native acknowledgement, readback, persistence, rendered appearance and gameplay remain separate",
    };
  }

  close() {
    this.closing = true;
    return (this.closeTask ??= (async () => {
      await this.sequences.close();
      await this.placementJobs.close();
      const results = await Promise.allSettled([this.dataShortcuts.close(), ...this.providers.map((provider) => provider.close())]);
      await this.transport.shutdown();
      if (results.some((r) => r.status === "rejected")) throw Error("EDITOR_LIVE_CLOSE_FAILED");
    })());
  }
}
