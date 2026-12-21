// Drive the editor's component dialogs. Each transfer keeps the owned dialog and its observed
// state together so a timeout can be inspected without repeating the command.

import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import * as z from "zod/v4";
import type { EditorWindow } from "./desktop.js";
import type { MemoryDesktop } from "./memoryDesktop.js";
import {
  cameraAllKeys,
  cameraDialog,
  cameraOpticsKeys,
  cameraPoseKeys,
  CameraPosePatch,
  cameraScene,
  CircleGeometry,
  damageEffectAddDialog,
  DataAddMode,
  dialogSchema,
  DiamondGeometry,
  lightingInspection,
  lightingMultipliers,
  lightingReading,
  liveLightingPatch,
  liveLightingRgb,
  liveMapOptionPatch,
  livePlayerPatch,
  liveRectangleBounds,
  mapOptions,
  mapOptionsDialog,
  NewDamageEffect,
  NewTypedData,
  NewUnitData,
  playerChoiceFields,
  playerDialog,
  readCameraPose,
  readMapOptions,
  readNewUnit,
  readPlayers,
  readTypedData,
  readVariants,
  RegionCreateShape,
  RegionDialog,
  RegionSettingsMode,
  RegionShapePatch,
  response,
  typedDataAddDialog,
  unitAbilityIds,
  unitAddDialog,
  variantsDialog,
} from "./transferContracts.js";
import { transferDirectory } from "./transferDirectory.js";
import { findLiveCatalogEntry, readPreparedCatalogRow } from "./triggerCatalog.js";
import { libraryLimit, triggerLibrarySignature } from "./triggerLibrary.js";
export {
  ComponentTransferError,
  liveCameraPosePatch,
  liveCircleGeometry,
  liveCreateDamageEffect,
  liveCreateTypedData,
  liveCreateUnitData,
  liveDiamondGeometry,
  liveLightingPatch,
  liveLightingRgb,
  liveMapOptionPatch,
  livePlayerPatch,
  liveRectangleBounds,
  liveRegionCreateShape,
  liveRegionShapePatch,
} from "./transferContracts.js";

/** Original modal commands under a caller-held process lease. No map archive I/O. */
import type * as regionTransfer from "./regionTransfer.js";
import type * as settingsTransfer from "./settingsTransfer.js";
export class ComponentTransfer {
  private regionTransferContext(): regionTransfer.RegionTransferContext {
    return {
      command: this.command.bind(this),
      listRegions: this.listRegions.bind(this),
      pause: this.pause,
      regionCircle: this.regionCircle.bind(this),
      regionDiamond: this.regionDiamond.bind(this),
      regionList: this.regionList.bind(this),
      regionProperties: this.regionProperties.bind(this),
      regionRectangle: this.regionRectangle.bind(this),
      settingsDialog: this.settingsDialog.bind(this),
    };
  }
  private settingsTransferContext(): settingsTransfer.SettingsTransferContext {
    return {
      command: this.command.bind(this),
      desktop: this.desktop,
      location: this.location.bind(this),
      pause: this.pause,
    };
  }

  constructor(
    private readonly desktop: MemoryDesktop,
    private readonly pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {}
  private async command(
    w: EditorWindow,
    op: number,
    args: Parameters<MemoryDesktop["command"]>[2],
  ) {
    const value = response.parse(await this.desktop.command(w, op, args));
    if (value.status === "unknown" || value.error)
      throw Error(String(value.error ?? "LIVE_COMPONENT_NATIVE_UNKNOWN"));
    return value;
  }
  private async location(w: EditorWindow, id: string, suffix = ".SC2Lib") {
    const directory = await transferDirectory(this.desktop, w, "components");
    return path.join(directory, id + suffix);
  }
  async mapOptions(
    w: EditorWindow,
    guardArchive: () => Promise<void>,
    patch?: z.infer<typeof liveMapOptionPatch>,
  ) {
    return this.settingsDialog(
      w,
      "settings.options",
      !!patch,
      mapOptionsDialog,
      readMapOptions,
      guardArchive,
      (before) => {
        const after = { ...before, ...patch };
        const changes = mapOptions
          .map(([key]) => {
            if (before[key] === after[key]) return "-";
            const checked = key === "showErrorsOnline" ? !after[key] : after[key];
            return checked ? "1" : "0";
          })
          .join("");
        return { after, ...(/[01]/.test(changes) && { configuration: changes }) };
      },
    );
  }
  async addDataUnit(
    w: EditorWindow,
    archiveName: string,
    guardArchive: () => Promise<void>,
    unit: NewUnitData,
  ) {
    const { name, id, race } = unit;
    return this.addDataEntry(w, archiveName, guardArchive, "Unit", id, () =>
      this.settingsDialog(
        w,
        "data.unit_add",
        true,
        unitAddDialog,
        readNewUnit,
        guardArchive,
        () => ({ after: { name, id, race }, configuration: [name, id, race].join("|") }),
        id,
      ),
    );
  }
  async removeDataUnit(
    w: EditorWindow,
    archiveName: string,
    guardArchive: () => Promise<void>,
    id: string,
  ) {
    const request = { unit: id, value: "Unit" };
    await guardArchive();
    await this.command(w, 42, { unit: archiveName, value: "Unit", field: "local_catalog" });
    for (let selection = 0; selection < 2; ++selection) {
      await this.command(w, 1, request);
      let ready = false;
      for (let attempt = 0; attempt < 20; ++attempt) {
        if ((await this.command(w, 0, request)).unitReady === true) {
          ready = true;
          break;
        }
        await this.pause(120);
      }
      if (!ready) throw Error("LIVE_DATA_LOCAL_UNIT_REQUIRED");
      if ((await this.command(w, 2, request)).source !== archiveName)
        throw Error("LIVE_DATA_LOCAL_UNIT_REQUIRED");
      for (let attempt = 0; attempt < 20; ++attempt) {
        const view = await this.command(w, 40, { ...request, field: "status" });
        if (view.selected && view.mapLocal) {
          await guardArchive();
          const boundary = {
            id,
            dataWindowId: w.windowId,
            mapMutation: true,
            retryMutation: false,
          };
          try {
            const submitted = await this.command(w, 41, {
              ...request,
              field: "remove_unit",
              expected: archiveName,
            });
            if (submitted.unitRemovalSubmitted !== true && submitted.status !== "pending")
              throw Error("LIVE_DATA_UNIT_REMOVAL_UNCONFIRMED");
            const current = await findLiveCatalogEntry(
              this.desktop,
              w,
              { domain: "Unit", id },
              this.pause,
            );
            if (current?.source === archiveName) throw Error("LIVE_DATA_UNIT_REMOVAL_UNCONFIRMED");
            await guardArchive();
            return {
              status: "applied" as const,
              ...boundary,
              removedLocalEntry: true,
              ...(current && { retainedDependencySource: current.source }),
            };
          } catch (error) {
            return { status: "unknown" as const, ...boundary, error: String(error) };
          }
        }
        await this.pause(100);
      }
    }
    throw Error("LIVE_DATA_UNIT_SELECTION_UNCONFIRMED");
  }
  private unitAbilityEditor(
    w: EditorWindow,
    archiveName: string,
    guardArchive: () => Promise<void>,
    unit: string,
  ) {
    const field = { unit, field: "AbilArray", value: "Unit" };
    const readInline = async (
      token: string,
      change?: { ability: string; action: "attach" | "detach" },
    ) => {
      const prepared = await this.command(w, 1, field);
      if (prepared.refreshRequired !== false) await this.pause(650);
      let ready = false;
      for (let attempt = 0; attempt < 20; ++attempt) {
        if ((await this.command(w, 0, field)).unitReady === true) {
          ready = true;
          break;
        }
        await this.pause(150);
      }
      if (!ready) throw Error("LIVE_DATA_LOCAL_UNIT_REQUIRED");
      const selected = await this.command(w, 2, field);
      if (selected.source !== archiveName) throw Error("LIVE_DATA_LOCAL_UNIT_REQUIRED");
      if (selected.refreshRequired !== false) await this.pause(650);
      for (let attempt = 0; attempt < 20; ++attempt) {
        const status = await this.command(w, 0, field);
        if (status.fieldOwnerReady && status.fieldReady) {
          await guardArchive();
          const opened = await this.command(w, 3, {
            token,
            unit,
            field: field.field,
            ...(change && { value: change.ability, expected: change.action }),
          });
          if (opened.editOpened !== true && opened.status !== "pending")
            throw Error("LIVE_DATA_UNIT_ABILITY_INPUT_UNAVAILABLE");
          await this.pause(80);
          const read = await this.command(w, 4, { token });
          if (
            read.editor !== "inline" ||
            read.unit !== unit ||
            read.field !== field.field ||
            typeof read.value !== "string"
          )
            throw Error("LIVE_DATA_UNIT_ABILITY_INPUT_UNCONFIRMED");
          return {
            value: read.value,
            requestedValue: read.requestedValue,
            fingerprint: read.fingerprint,
          };
        }
        await this.pause(150);
      }
      throw Error("LIVE_DATA_UNIT_ABILITY_FIELD_NOT_READY");
    };
    const settle = async () => {
      const controls = z.array(z.object({ id: z.number(), type: z.string() }));
      for (let attempt = 0; attempt < 20; ++attempt) {
        try {
          const view = await this.command(w, 0, {});
          if (
            !controls
              .parse(view.controls)
              .some((control) => control.id === 65535 && control.type === "Edit")
          )
            return;
        } catch (error) {
          if (!String(error).includes("LIVE_MEMORY_EDIT_BUSY")) throw error;
        }
        await this.pause(100);
      }
      throw Error("LIVE_DATA_UNIT_ABILITY_INPUT_CLOSE_UNCONFIRMED");
    };
    const cancel = async (token: string) => {
      if ((await this.command(w, 6, { token })).cancelRequested !== true)
        throw Error("LIVE_DATA_UNIT_ABILITY_CANCEL_UNCONFIRMED");
      await settle();
    };
    const inspect = async () => {
      const token = randomUUID();
      let reading = true;
      try {
        const { value } = await readInline(token);
        reading = false;
        await cancel(token);
        await guardArchive();
        return unitAbilityIds(value);
      } catch (error) {
        if (reading) await cancel(token).catch(() => undefined);
        throw error;
      }
    };
    return { readInline, cancel, settle, inspect };
  }
  async inspectUnitAbilities(
    w: EditorWindow,
    archiveName: string,
    guardArchive: () => Promise<void>,
    unit: string,
  ) {
    return this.unitAbilityEditor(w, archiveName, guardArchive, unit).inspect();
  }
  async changeUnitAbility(
    w: EditorWindow,
    archiveName: string,
    guardArchive: () => Promise<void>,
    unit: string,
    ability: string,
    action: "attach" | "detach",
    expectedAbilities?: readonly string[],
  ) {
    await guardArchive();
    const reference =
      action === "attach" &&
      (await findLiveCatalogEntry(this.desktop, w, { domain: "Abil", id: ability }, this.pause));
    if (action === "attach" && !reference)
      throw Error("LIVE_DATA_UNIT_ABILITY_NOT_FOUND: " + ability);
    const { readInline, cancel, settle, inspect } = this.unitAbilityEditor(
      w,
      archiveName,
      guardArchive,
      unit,
    );
    const boundary = {
      unit,
      ability,
      action,
      ...(reference && { source: reference.source }),
      dataWindowId: w.windowId,
      retryMutation: false,
    };
    const token = randomUUID();
    let submitted = false;
    let cancelling = false;
    try {
      const {
        value: before,
        requestedValue,
        fingerprint,
      } = await readInline(token, { ability, action });
      if (
        typeof requestedValue !== "string" ||
        typeof fingerprint !== "string" ||
        !/^\d+$/.test(fingerprint)
      )
        throw Error("LIVE_DATA_UNIT_ABILITY_PLAN_UNCONFIRMED");
      const abilitiesBefore = unitAbilityIds(before);
      const expected = unitAbilityIds(requestedValue);
      // The inline editor must only add or remove the requested link, in native order.
      const retained = abilitiesBefore.filter(id => id !== ability);
      const intended = action === "detach"
        ? retained
        : abilitiesBefore.includes(ability) ? abilitiesBefore : [...abilitiesBefore, ability];
      if (
        (action === "detach" && retained.length + 1 < abilitiesBefore.length) ||
        expected.join("|") !== intended.join("|")
      )
        throw Error("LIVE_DATA_UNIT_ABILITY_PLAN_MISMATCH");
      if (expectedAbilities && abilitiesBefore.join("|") !== expectedAbilities.join("|"))
        throw Error("LIVE_DATA_UNIT_ABILITY_LIST_CHANGED");
      if (before === requestedValue) {
        cancelling = true;
        await cancel(token);
        return {
          status: "unchanged" as const,
          ...boundary,
          abilities: abilitiesBefore,
          mapMutation: false,
        };
      }
      await guardArchive();
      submitted = true;
      if ((await this.command(w, 5, { token, expected: fingerprint })).commitRequested !== true)
        throw Error("LIVE_DATA_UNIT_ABILITY_COMMIT_UNCONFIRMED");
      await settle();
      const abilities = await inspect();
      if (abilities.join("|") !== expected.join("|"))
        throw Error("LIVE_DATA_UNIT_ABILITY_READBACK_MISMATCH");
      return {
        status: "applied" as const,
        ...boundary,
        abilitiesBefore,
        abilities,
        mapMutation: true,
      };
    } catch (error) {
      if (submitted)
        return { status: "unknown" as const, ...boundary, mapMutation: true, error: String(error) };
      if (!cancelling) await cancel(token).catch(() => undefined);
      throw error;
    }
  }
  async addDamageEffect(
    w: EditorWindow,
    archiveName: string,
    guardArchive: () => Promise<void>,
    effect: NewDamageEffect,
  ) {
    const { name, id } = effect;
    return this.addDataEntry(w, archiveName, guardArchive, "Effect", id, () =>
      this.settingsDialog(
        w,
        "data.effect_add",
        true,
        damageEffectAddDialog,
        readTypedData,
        guardArchive,
        () => ({ after: { name, id, type: "CEffectDamage" }, configuration: [name, id].join("|") }),
        id,
      ),
    );
  }
  async addTypedData(
    w: EditorWindow,
    archiveName: string,
    guardArchive: () => Promise<void>,
    entry: NewTypedData,
  ) {
    const { name, id, type } = entry;
    const ability = type === "CAbilEffectTarget";
    return this.addDataEntry(w, archiveName, guardArchive, ability ? "Abil" : "Actor", id, () =>
      this.settingsDialog(
        w,
        ability ? "data.ability_add" : "data.actor_add",
        true,
        typedDataAddDialog,
        readTypedData,
        guardArchive,
        () => ({ after: { name, id, type }, configuration: [name, id].join("|") }),
        id,
      ),
    );
  }
  private async addDataEntry<R extends { status: string }>(
    w: EditorWindow,
    archiveName: string,
    guardArchive: () => Promise<void>,
    domain: "Unit" | "Effect" | "Abil" | "Actor",
    id: string,
    add: () => Promise<R>,
  ) {
    const lookup = { token: randomUUID(), unit: id, value: domain };
    const category = domain.toUpperCase();
    let restore = false;
    try {
      try {
        const prepared = await this.command(w, 91, lookup);
        restore = true;
        z.object({ prepared: z.literal(true) }).parse(prepared);
      } catch (error) {
        if (error instanceof Error && error.message === "LIVE_MEMORY_NATIVE_TIMEOUT")
          restore = true;
        throw error;
      }
      if (await readPreparedCatalogRow(this.desktop, w, { domain, id }, lookup.token, this.pause))
        throw Error(`LIVE_DATA_${category}_ID_ALREADY_EXISTS`);
      await guardArchive();
      const receipt = await add();
      if (receipt.status !== "applied") return receipt;
      for (let attempt = 0; attempt < 30; ++attempt) {
        try {
          const current = await this.command(w, 92, lookup);
          if (current.ready === true && current.domain === domain && current.id === id && current.source === archiveName)
            return { ...receipt, id, source: archiveName };
        } catch {
          break;
        }
        await this.pause(100);
      }
      return {
        status: "unknown" as const,
        id,
        mapMutation: true,
        retryMutation: false,
        error: `LIVE_DATA_${category}_ADD_LOCAL_READBACK_UNCONFIRMED`,
      };
    } finally {
      // The original Cancel is posted. Its Data frame may still be disabled
      // when the modal helper returns.
      for (let attempt = 0; restore && attempt < 30; ++attempt) {
        const current = await (
          this.desktop.window
            ? this.desktop.window(w.windowId)
            : this.desktop
                .windows()
                .then((windows) => windows.find((window) => window.windowId === w.windowId))
        ).catch(() => undefined);
        if (
          !current ||
          current.processId !== w.processId ||
          current.processStart !== w.processStart
        )
          break;
        if (current.enabled) {
          await this.command(w, 93, lookup).catch(() => undefined);
          break;
        }
        await this.pause(80);
      }
    }
  }
  async mapPlayer(
    w: EditorWindow,
    playerId: number,
    guardArchive: () => Promise<void>,
    patch?: z.infer<typeof livePlayerPatch>,
  ) {
    const receipt = await this.settingsDialog(
      w,
      "settings.player",
      !!patch,
      playerDialog,
      (state) => readPlayers(state, playerId),
      guardArchive,
      (before) => {
        const current = before.players[playerId];
        const values = playerChoiceFields.map(([key]) => {
          const label = patch?.[key];
          if (label === undefined || label === current[key]) return "";
          const choices = before.choices[key];
          if (!choices && key === "control") return label;
          if (choices?.filter((item) => item === label).length !== 1)
            throw Error(`LIVE_SETTINGS_PLAYER_CHOICE_UNAVAILABLE: ${key}`);
          return label;
        });
        const nameChanged = patch?.name !== undefined && patch.name !== current.name;
        if (!nameChanged && values.every((value) => !value)) return { after: before };
        const configuration = nameChanged
          ? [...values, patch.name].join("|")
          : values.slice(1).some(Boolean)
            ? values.join("|")
            : values[0];
        if (configuration.length >= 128) throw Error("LIVE_SETTINGS_PLAYER_PATCH_BOUND");
        const players = before.players.map((player) =>
          player.playerId === playerId ? { ...player, ...patch } : player,
        );
        return {
          after: { ...before, players },
          configuration,
          matches: (observed) => JSON.stringify(observed.players) === JSON.stringify(players),
        };
      },
      String(playerId),
    );
    return receipt.before && receipt.after
      ? {
          ...receipt,
          before: receipt.before.players[playerId],
          after: receipt.after.players[playerId],
          choices: receipt.after.choices,
        }
      : { status: receipt.status, error: receipt.error, retryMutation: receipt.retryMutation };
  }
  async mapVariants(w: EditorWindow, guardArchive: () => Promise<void>, addCustom = false) {
    return this.settingsDialog(
      w,
      "settings.variants",
      addCustom,
      variantsDialog,
      readVariants,
      guardArchive,
      (before) => {
        if (!addCustom) return { after: before };
        if (before.genre !== "Other" || before.usesDefaultVariants)
          throw Error("LIVE_SETTINGS_CUSTOM_VARIANT_PROFILE_UNSUPPORTED");
        if (
          before.variants.length === 1 &&
          before.variants[0] === "Other - Custom" &&
          before.mode === "Custom" &&
          before.maxTeamSize === 12
        )
          return { after: before };
        if (before.variants.length) throw Error("LIVE_SETTINGS_CUSTOM_VARIANT_REQUIRES_EMPTY_LIST");
        return {
          after: { ...before, variants: ["Other - Custom"], mode: "Custom", maxTeamSize: 12 },
          configuration: "add_custom",
        };
      },
    );
  }
  async regionRectangle(
    w: EditorWindow,
    name: string,
    guardArchive: () => Promise<void>,
    bounds?: z.infer<typeof liveRectangleBounds>,
  ) {
    return (await import("./regionTransfer.js")).regionRectangle(
      this.regionTransferContext(),
      w,
      name,
      guardArchive,
      bounds,
    );
  }
  async regionCircle(
    w: EditorWindow,
    name: string,
    guardArchive: () => Promise<void>,
    geometry?: CircleGeometry,
  ) {
    return (await import("./regionTransfer.js")).regionCircle(
      this.regionTransferContext(),
      w,
      name,
      guardArchive,
      geometry,
    );
  }
  async regionDiamond(
    w: EditorWindow,
    name: string,
    guardArchive: () => Promise<void>,
    geometry?: DiamondGeometry,
  ) {
    return (await import("./regionTransfer.js")).regionDiamond(
      this.regionTransferContext(),
      w,
      name,
      guardArchive,
      geometry,
    );
  }
  async listRegions(w: EditorWindow) {
    return (await import("./regionTransfer.js")).listRegions(this.regionTransferContext(), w);
  }
  private async regionList(w: EditorWindow) {
    return (await import("./regionTransfer.js")).executeRegionList(this.regionTransferContext(), w);
  }
  async createRegion(
    w: EditorWindow,
    guardArchive: () => Promise<void>,
    shape: RegionCreateShape,
    expectedFingerprint: string,
    refreshAfterAdd: () => Promise<EditorWindow>,
  ) {
    return (await import("./regionTransfer.js")).createRegion(
      this.regionTransferContext(),
      w,
      guardArchive,
      shape,
      expectedFingerprint,
      refreshAfterAdd,
    );
  }
  async regionShapes(
    w: EditorWindow,
    name: string,
    guardArchive: () => Promise<void>,
    patch?: RegionShapePatch,
  ) {
    return (await import("./regionTransfer.js")).regionShapes(this.regionTransferContext(), w, name, guardArchive, patch);
  }
  async renameRegion(
    w: EditorWindow,
    name: string,
    newName: string,
    expectedFingerprint: string,
    guardArchive: () => Promise<void>,
  ) {
    return (await import("./regionTransfer.js")).renameRegion(
      this.regionTransferContext(),
      w,
      name,
      newName,
      expectedFingerprint,
      guardArchive,
    );
  }
  private async regionProperties<T>(
    w: EditorWindow,
    name: string,
    guardArchive: () => Promise<void>,
    patch: boolean,
    snapshot: (state: RegionDialog) => T,
    plan: (before: T) => { after: T; configuration?: string; matches?: (observed: T) => boolean },
    mode: RegionSettingsMode = "settings.region",
    dialogValue?: string,
  ) {
    return (await import("./regionTransfer.js")).regionProperties(
      this.regionTransferContext(),
      w,
      name,
      guardArchive,
      patch,
      snapshot,
      plan,
      mode,
      dialogValue,
    );
  }
  async mapCameras(
    w: EditorWindow,
    guardArchive: () => Promise<void>,
    expectedFingerprint?: string,
  ) {
    z.object({ layer: z.literal("Cameras") }).parse(
      await this.command(w, 105, { unit: "Cameras" }),
    );
    const target = { field: "settings.camera", token: randomUUID() };
    const read = async () => {
      const { fingerprint, table } = cameraScene.parse(
        await this.command(w, 51, { ...target, expected: "list" }),
      );
      const names = table.rows.map(([name]) => name);
      return { names, selected: names[table.selected] ?? null, fingerprint };
    };
    const before = await read();
    if (!expectedFingerprint)
      return { status: "inspected" as const, ...before, mapMutation: false };
    if (expectedFingerprint !== before.fingerprint)
      throw Error("LIVE_CAMERA_CAPTURE_CONTEXT_CHANGED");
    if (before.names.length >= 128) throw Error("LIVE_CAMERA_LIST_BOUND");
    await guardArchive();
    try {
      z.object({ captureRequested: z.literal(true) }).parse(
        await this.command(w, 51, {
          ...target,
          expected: "capture",
          value: before.fingerprint,
        }),
      );
      for (let attempt = 0; attempt < 20; ++attempt) {
        const after = await read();
        const names = [...after.names];
        if (names.length === before.names.length + 1) {
          for (const previous of before.names) {
            const index = names.indexOf(previous);
            if (index < 0) throw Error("LIVE_CAMERA_CAPTURE_UNCONFIRMED");
            names.splice(index, 1);
          }
          if (names[0] !== after.selected || before.names.includes(names[0]))
            throw Error("LIVE_CAMERA_CAPTURE_UNCONFIRMED");
          return {
            status: "applied" as const,
            name: names[0],
            before,
            after,
            mapMutation: true,
            retryMutation: false,
          };
        }
        if (after.fingerprint !== before.fingerprint)
          throw Error("LIVE_CAMERA_CAPTURE_UNCONFIRMED");
        await this.pause(100);
      }
      throw Error("LIVE_CAMERA_CAPTURE_UNCONFIRMED");
    } catch (error) {
      return { status: "unknown" as const, before, retryMutation: false, error: String(error) };
    }
  }
  async mapCamera(
    w: EditorWindow,
    name: string,
    guardArchive: () => Promise<void>,
    patch?: CameraPosePatch,
    includeOptics = false,
  ) {
    z.object({ layer: z.literal("Cameras") }).parse(
      await this.command(w, 105, { unit: "Cameras" }),
    );
    const target = { field: "settings.camera", unit: name, token: randomUUID() };
    const keys =
      includeOptics || cameraOpticsKeys.some((key) => patch?.[key] !== undefined)
        ? cameraAllKeys
        : cameraPoseKeys;
    z.object({ selected: z.literal(true) }).parse(
      await this.command(w, 51, { ...target, expected: "select" }),
    );
    for (let attempt = 0; attempt < 12; ++attempt) {
      if ((await this.command(w, 51, { ...target, expected: "ready" })).ready === true) {
        return this.settingsDialog(
          w,
          "settings.camera",
          !!patch,
          cameraDialog,
          (state) => readCameraPose(state, keys),
          guardArchive,
          (before) => {
            const after = { ...before };
            let changed = false;
            for (const key of keys) {
              const value = patch?.[key];
              const tolerance =
                key === "pitch" || key === "yaw" || key === "fieldOfView" || key === "roll"
                  ? 0.02
                  : 0;
              if (value === undefined || Math.abs(value - before[key]) <= tolerance) continue;
              after[key] = value;
              changed = true;
            }
            if (
              (patch?.nearClip !== undefined || patch?.farClip !== undefined) &&
              after.nearClip >= after.farClip
            )
              throw Error("LIVE_CAMERA_CLIP_RANGE_INVALID");
            return changed
              ? { after, configuration: keys.map((key) => after[key]).join("|") }
              : { after };
          },
          name,
        );
      }
      await this.pause(80);
    }
    throw Error("LIVE_CAMERA_PROPERTIES_UNAVAILABLE");
  }
  async lightingAmbient(
    w: EditorWindow,
    preset: string,
    time: string,
    guardArchive: () => Promise<void>,
    patch?: z.infer<typeof liveLightingPatch>,
    savedRgb?: z.infer<typeof liveLightingRgb>,
    includeMultipliers = false,
  ) {
    let writeAttempted = false;
    try {
      const desired = patch?.rgb;
      const withMultipliers =
        includeMultipliers ||
        patch?.specularMultiplier !== undefined ||
        patch?.emissiveMultiplier !== undefined;
      let before: z.infer<typeof lightingInspection> | undefined;
      for (let attempt = 0; attempt < 30; ++attempt) {
        const reply = await this.command(w, 110, {
          field: withMultipliers ? "inspect_properties" : "inspect",
          unit: preset,
          value: time,
        });
        if (reply.status !== "loading") {
          before = lightingInspection.parse(reply);
          break;
        }
        await this.pause(125);
      }
      if (!before) throw Error("LIVE_LIGHTING_SELECTION_UNCONFIRMED");
      if (withMultipliers && !before.positions)
        throw Error("LIVE_LIGHTING_MULTIPLIERS_UNAVAILABLE");
      const current = before.positions;
      const positions =
        current &&
        ([
          patch?.specularMultiplier === undefined
            ? current[0]
            : Math.round(patch.specularMultiplier * 100),
          patch?.emissiveMultiplier === undefined
            ? current[1]
            : Math.round(patch.emissiveMultiplier * 100),
        ] as [number, number]);
      const unchangedPositions =
        !positions || (!!current && positions.every((value, i) => value === current[i]));
      const multipliers = current
        ? {
            beforeMultipliers: lightingMultipliers(current),
            afterMultipliers: lightingMultipliers(current),
          }
        : {};
      const savedMatches =
        savedRgb && before.rgb.every((channel, index) => Math.abs(channel - savedRgb[index]) <= 1);
      const sameColor =
        !desired ||
        (savedMatches
          ? savedRgb.every((channel, index) => channel === desired[index])
          : before.rgb.every((channel, index) => channel === desired[index]));
      const stored = savedMatches ? { savedRgb } : {};
      if (sameColor && unchangedPositions)
        return {
          status: patch ? ("unchanged" as const) : ("inspected" as const),
          preset,
          time,
          before: before.rgb,
          after: before.rgb,
          ...stored,
          ...multipliers,
          mapMutation: false,
          retryMutation: false,
        };
      await guardArchive();
      const color = sameColor ? before.rgb : desired!;
      writeAttempted = true;
      const applied = lightingReading
        .extend({ status: z.literal("applied") })
        .parse(
          await this.command(w, 110, {
            field: positions ? "set_properties" : "set",
            unit: preset,
            value: `${time}|${color.join(",")}${positions ? `|${positions.join(",")}` : ""}`,
            expected: before.fingerprint,
          }),
        );
      if (
        applied.rgb.some((channel, index) => channel !== color[index]) ||
        (positions && !positions.every((value, i) => value === applied.positions?.[i]))
      )
        throw Error("LIVE_LIGHTING_READBACK_UNCONFIRMED");
      return {
        status: "applied" as const,
        preset,
        time,
        before: before.rgb,
        after: applied.rgb,
        ...stored,
        ...multipliers,
        ...(applied.positions && { afterMultipliers: lightingMultipliers(applied.positions) }),
        mapMutation: true,
        retryMutation: false,
      };
    } catch (error) {
      return {
        status: writeAttempted ? ("unknown" as const) : ("stopped" as const),
        preset,
        time,
        retryMutation: false,
        error: String(error),
      };
    }
  }
  async lightingPresets(w: EditorWindow, offset: number) {
    const catalog = z.object({
      status: z.literal("inspected"),
      total: z.number().int().min(0).max(1024),
      nextOffset: z.number().int().positive().nullable(),
      presets: z
        .array(
          z.object({ id: z.string().min(1), label: z.string().min(1), times: z.array(z.string()) }),
        )
        .max(16),
    });
    try {
      for (let attempt = 0; attempt < 30; ++attempt) {
        const reply = await this.command(w, 110, { field: "catalog", value: String(offset) });
        if (reply.status !== "loading") {
          const page = catalog.parse(reply);
          const end = offset + page.presets.length;
          if (
            end > page.total ||
            (end < page.total && end === offset) ||
            page.nextOffset !== (end < page.total ? end : null)
          )
            throw Error("LIVE_LIGHTING_CATALOG_PAGE_INVALID");
          return { ...page, offset, mapMutation: false };
        }
        await this.pause(125);
      }
      throw Error("LIVE_LIGHTING_SELECTION_UNCONFIRMED");
    } catch (error) {
      return { status: "stopped" as const, mapMutation: false, error: String(error) };
    }
  }
  private async settingsDialog<T, S extends z.infer<typeof dialogSchema>>(
    w: EditorWindow,
    mode:
      | "settings.options"
      | "settings.player"
      | "settings.variants"
      | RegionSettingsMode
      | "settings.camera"
      | DataAddMode,
    patch: boolean,
    schema: z.ZodType<S>,
    snapshot: (state: S) => T,
    guardArchive: () => Promise<void>,
    plan: (before: T) => { after: T; configuration?: string; matches?: (observed: T) => boolean },
    unit?: string,
    value?: string,
  ) {
    return (await import("./settingsTransfer.js")).settingsDialog(
      this.settingsTransferContext(),
      w,
      mode,
      patch,
      schema,
      snapshot,
      guardArchive,
      plan,
      unit,
      value,
    );
  }
  /** Export/import one locale using the original two-stage component dialog.
   * Only a component file enters the original editor; the open map is untouched by I/O. */
  async locale(w: EditorWindow, locale: string, source?: string) {
    return (await import("./settingsTransfer.js")).locale(this.settingsTransferContext(), w, locale, source);
  }
  private async dialog(
    w: EditorWindow,
    mode: string,
    args: NonNullable<Parameters<MemoryDesktop["command"]>[2]>,
    submission: (state: z.infer<typeof dialogSchema>) => {
      op: number;
      args?: NonNullable<Parameters<MemoryDesktop["command"]>[2]>;
    },
    token: string = randomUUID(),
  ) {
    let current: z.infer<typeof dialogSchema> | undefined;
    const begin = await this.command(w, 51, {
      ...args,
      token,
      field: mode,
    });
    if (begin.status !== "pending") throw Error("LIVE_COMPONENT_DIALOG_UNCONFIRMED");
    try {
      for (let i = 0; i < 40; i++) {
        try {
          current = dialogSchema.parse(await this.command(w, 52, { token }));
          break;
        } catch (error) {
          if (!String(error).includes("DIALOG_NOT_READY")) throw error;
        }
        await this.pause(50);
      }
      if (!current || current.manualInput || current.fingerprint !== current.initial)
        throw Error("LIVE_COMPONENT_MANUAL_DIALOG_CHANGED");
      const next = submission(current),
        expected = current.fingerprint;
      current = undefined; // Unknown submission must not cancel or replay a mutation.
      const submitted = await this.command(w, next.op, { ...next.args, token, expected });
      if (submitted.submitted !== true) throw Error("LIVE_COMPONENT_SUBMISSION_UNCONFIRMED");
      let closed = false;
      for (let i = 0; i < 60; i++) {
        const fresh = (await this.desktop.windows()).find(
          (x) =>
            x.windowId === w.windowId &&
            x.processId === w.processId &&
            x.processStart === w.processStart,
        );
        if (fresh?.enabled) {
          closed = true;
          break;
        }
        await this.pause(100);
      }
      if (!closed) throw Error("LIVE_COMPONENT_NATIVE_COMPLETION_UNKNOWN");
      return submitted;
    } catch (error) {
      if (current && !current.manualInput && current.fingerprint === current.initial) {
        try {
          await this.command(w, 54, { token, expected: current.fingerprint });
        } catch {
          /* Preserve uncertain native ownership. */
        }
      }
      throw error;
    }
  }
  async layout(w: EditorWindow, name: string) {
    return this.nameLayout(w, name);
  }
  async renameLayout(
    w: EditorWindow,
    current: string,
    name: string,
    fingerprint: string,
    archiveLeaf: string,
  ) {
    return this.nameLayout(w, name, { current, fingerprint, archiveLeaf });
  }
  private async nameLayout(
    w: EditorWindow,
    name: string,
    rename?: {
      current: string;
      fingerprint: string;
      archiveLeaf: string;
    },
  ) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(name)) throw Error("LIVE_LAYOUT_NAME_INVALID");
    const args = rename
      ? { unit: rename.current, expected: rename.fingerprint, value: rename.archiveLeaf }
      : { unit: randomUUID() };
    return this.dialog(w, rename ? "layout.rename" : "layout.add", args, (state) => {
      const inputs = state.controls.filter((c) => c.id === 13 && c.type === "Edit");
      if (
        inputs.length !== 1 ||
        (rename && (state.title !== "Rename Layout File" || inputs[0].text !== rename.current)) ||
        state.controls.filter(
          (c) => c.id === 11 && c.type === "Button" && c.text.replaceAll("&", "") === "OK",
        ).length !== 1
      )
        throw Error("LIVE_LAYOUT_NAME_DIALOG_REQUIRED");
      return { op: 56, args: { value: name } };
    });
  }
  async library(w: EditorWindow, source?: string, historyToken?: string) {
    const id = randomUUID(),
      file = await this.location(w, id);
    if (source !== undefined) {
      triggerLibrarySignature(source);
      await fs.writeFile(file, source, { flag: "wx" });
    }
    const mode = source === undefined ? "library.export" : "library.import";
    await this.dialog(
      w,
      mode,
      {
        unit: id,
        ...(historyToken && { value: "history_replay" }),
        ...(source === undefined
          ? {}
          : { expected: createHash("sha256").update(source).digest("hex") }),
      },
      (state) => {
        const accept = state.controls.filter(
          (c) =>
            c.id === 1 &&
            c.type === "Button" &&
            ["Save", "Open"].includes(c.text.replaceAll("&", "")),
        );
        if (accept.length !== 1) throw Error("LIVE_COMPONENT_FILE_DIALOG_REQUIRED");
        return { op: 53 };
      },
      historyToken,
    );
    if (source !== undefined) return { submitted: true, file, retryMutation: false };
    const bytes = await this.readStableExport(file, /<\/TriggerData>\s*$/u);
    const text = bytes.toString("utf8");
    triggerLibrarySignature(text);
    return { submitted: true, file, source: text, retryMutation: false };
  }
  async cutscene(w: EditorWindow, scene: string, fingerprint: string) {
    const id = randomUUID();
    const directory = await this.location(w, id, "");
    const file = path.join(directory, scene + ".SC2Cutscene");
    await this.dialog(
      w,
      "cutscene.export",
      { unit: id, value: scene, expected: fingerprint },
      (state) => {
        const save = state.controls.filter(
          (control) =>
            control.id === 1 &&
            control.type === "Button" &&
            control.text.replaceAll("&", "") === "Save",
        );
        if (state.title !== "Save Scene As..." || save.length !== 1)
          throw Error("LIVE_CUTSCENE_EXPORT_DIALOG_REQUIRED");
        return { op: 53 };
      },
    );
    const actual = await fs.realpath(directory);
    if (
      path.resolve(actual).toLowerCase() !== path.resolve(directory).toLowerCase() ||
      (await fs.lstat(directory)).isSymbolicLink()
    )
      throw Error("LIVE_TRANSFER_DIRECTORY_INVALID");
    const bytes = await this.readStableExport(
      file,
      /(?:<\/CutsceneState>|<CutsceneState(?:\s[^<>]*)?\/>)\s*$/u,
    );
    return {
      source: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
      sceneSha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }

  private async readStableExport(file: string, complete: RegExp) {
    let previous: Buffer | undefined,
      stable = 0;
    for (let i = 0; i < 60; i++) {
      try {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > libraryLimit)
          throw Error("LIVE_COMPONENT_EXPORTED_FILE_INVALID");
        const bytes = await fs.readFile(file);
        stable = previous?.equals(bytes) ? stable + 1 : 0;
        previous = bytes;
        if (bytes.length > libraryLimit) throw Error("LIVE_COMPONENT_EXPORTED_FILE_INVALID");
        if (stable >= 2 && complete.test(bytes.toString("utf8"))) return bytes;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await this.pause(100);
    }
    throw Error("LIVE_COMPONENT_EXPORT_UNCONFIRMED");
  }
}
