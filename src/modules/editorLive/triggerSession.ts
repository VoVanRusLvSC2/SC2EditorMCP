import type { TriggerTreeItem } from "./triggerPaths.js";
import type * as z from "zod/v4";
import type { Workspace } from "../../core/workspace.js";
import type { ComponentTransfer } from "./componentTransfer.js";
import type { EditorWindow } from "./desktop.js";

import type { MemoryDesktop } from "./memoryDesktop.js";
import type { LiveRuntimeFactory } from "./runtime.js";

import type {
  FullTree,
  PreparedLibrary,
  Target,
  TriggerLibraryHistoryCapture,
  TriggerPickerKind,
  triggerBindSchema,
  triggerBindingOptionsSchema,
  triggerLocalizedTextSchema,
  triggerParametersSchema,
  triggerPrepareSchema,
  triggerUsageSchema,
} from "./triggerContracts.js";
import type { DeclarationContext } from "./triggerDeclaration.js";

import type { Graph } from "./triggerPatchGraph.js";
import type { RowFlagScope } from "./triggerPaths.js";
import type { StartupTriggerFlags } from "./triggerStartup.js";

export interface TriggerSession {
  readonly plans: Map<string, PreparedLibrary>;
  readonly dependencyTree: { current?: { window: EditorWindow; tree: FullTree } };
  readonly workspace: Workspace;
  readonly factory: () => LiveRuntimeFactory | undefined;
  readonly desktop: MemoryDesktop;
  readonly pause: (ms: number) => Promise<void>;
  readonly run: <T>(work: () => Promise<T>) => Promise<T>;
  readonly archive: (file: string) => Promise<{ archive: string; sha256: string }>;
  readonly window: (target: Target, previous?: EditorWindow) => Promise<EditorWindow>;
  readonly roots: (
    w: EditorWindow,
  ) => Promise<{
    id: number;
    count: number;
    fingerprint: string;
    truncated: boolean;
    items: { handle: string; text: string }[];
  }>;
  readonly moduleTree: (
    w: EditorWindow,
    id: number,
    additionalIds?: readonly number[],
  ) => Promise<{
    id: number;
    count: number;
    fingerprint: string;
    truncated: boolean;
    items: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    }[];
  }>;
  readonly fullTree: (
    w: EditorWindow,
  ) => Promise<{
    id: number;
    count: number;
    fingerprint: string;
    truncated: boolean;
    items: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    }[];
  }>;
  readonly dependencyDefinitions: (
    window: EditorWindow,
    expected?: string,
  ) => Promise<{
    id: number;
    count: number;
    fingerprint: string;
    truncated: boolean;
    items: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    }[];
  }>;
  readonly triggerRowsWithFlags: (
    window: EditorWindow,
    detail: FullTree,
    nested?: boolean,
    groupIndex?: number,
  ) => Promise<
    {
      parent: number;
      depth: number;
      text: string;
      stateImage: number;
      enabled?: boolean | undefined;
    }[]
  >;
  readonly nativeGraph: (
    window: EditorWindow,
    paths: readonly string[],
    startupStates?: StartupTriggerFlags[],
    rowStatePaths?: readonly RowFlagScope[],
    detailHashes?: Map<string, string>,
  ) => Promise<Graph>;
  readonly snapshot: (
    input: Target & { paths: string[] },
    readStartupStates?: boolean,
    rowStatePaths?: readonly RowFlagScope[],
  ) => Promise<{
    archive: string;
    sha256: string;
    window: EditorWindow;
    graph: Graph;
    startupStates: StartupTriggerFlags[];
    mapMutation: boolean;
  }>;
  readonly selectTrigger: (
    w: EditorWindow,
    path: string,
    groupName?: "Actions" | "Events" | "Conditions" | null,
    groupPath?: readonly number[],
    expectedDetailHash?: string,
  ) => Promise<{
    left: {
      id: number;
      count: number;
      fingerprint: string;
      truncated: boolean;
      items: {
        handle: string;
        parent: string;
        depth: number;
        text: string;
        stateImage?: number | undefined;
      }[];
    };
    trigger: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    detail: {
      id: number;
      count: number;
      fingerprint: string;
      truncated: boolean;
      items: {
        handle: string;
        parent: string;
        depth: number;
        text: string;
        stateImage?: number | undefined;
      }[];
    };
    group: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
  }>;
  readonly selectTriggerFromTree: (
    w: EditorWindow,
    left: FullTree,
    path: string,
    groupName: "Actions" | "Events" | "Conditions" | null,
    groupPath?: readonly number[],
    expectedDetailHash?: string,
  ) => Promise<Awaited<ReturnType<TriggerSession["selectTrigger"]>>>;
  readonly selectItemParameters: (
    w: EditorWindow,
    args: z.infer<typeof triggerParametersSchema>,
    selection?: Awaited<ReturnType<TriggerSession["selectTrigger"]>>,
  ) => Promise<{
    item: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    parameters: {
      id: number;
      count: number;
      fingerprint: string;
      truncated: boolean;
      items: {
        handle: string;
        parent: string;
        depth: number;
        text: string;
        stateImage?: number | undefined;
      }[];
    };
    root: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    parameterGroup: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    left: {
      id: number;
      count: number;
      fingerprint: string;
      truncated: boolean;
      items: {
        handle: string;
        parent: string;
        depth: number;
        text: string;
        stateImage?: number | undefined;
      }[];
    };
    trigger: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    detail: {
      id: number;
      count: number;
      fingerprint: string;
      truncated: boolean;
      items: {
        handle: string;
        parent: string;
        depth: number;
        text: string;
        stateImage?: number | undefined;
      }[];
    };
    group: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
  }>;
  readonly declarationOperation: <T>(
    input: Target,
    operation: (context: DeclarationContext) => Promise<T>,
  ) => Promise<T>;
  readonly nativeLocalizedTriggerText: (
    window: EditorWindow,
    args: z.infer<typeof triggerLocalizedTextSchema>,
    change?: { text: string; expectedLocalizedTextHash: string; token?: string },
  ) => Promise<{
    status: "read" | "submitted" | "unchanged";
    key: string;
    locale: string;
    text: string;
    previousText: string;
    textFingerprint: string;
    nativeHistoryUnchanged: true;
  }>;
  readonly selectedTriggerState: (
    window: EditorWindow,
    selection: Awaited<ReturnType<TriggerSession["selectTrigger"]>>,
  ) => Promise<{
    stateFingerprint: string;
    enabled: boolean;
    initiallyOn: boolean;
    enabledAvailable: boolean;
    initiallyOnAvailable: boolean;
  }>;
  readonly readTriggerState: (
    window: EditorWindow,
    path: string,
  ) => Promise<{
    selection: Awaited<ReturnType<TriggerSession["selectTrigger"]>>;
    state: {
      stateFingerprint: string;
      enabled: boolean;
      initiallyOn: boolean;
      enabledAvailable: boolean;
      initiallyOnAvailable: boolean;
    };
  }>;
  readonly nativeUsage: (
    context: DeclarationContext,
    args: z.output<typeof triggerUsageSchema> & { source?: "map" | "dependencies" },
    leafOnly?: boolean,
    historyToken?: string,
  ) => Promise<{
    receipt: {
      headers: string[];
      rows: string[][];
      total: number;
      offset: number;
      nextOffset: number | null;
      treeFingerprint: string;
      mapMutation: false;
      member?: string | undefined;
      view?: "local" | "parameter" | "preset_value" | "record_field" | undefined;
      detailFingerprint?: string | undefined;
      kind: string;
      path: string;
      source: "map" | "dependencies";
      element: { count: number; headers: string[]; rows: string[][] };
      state: string;
    };
    root: {
      id: number;
      count: number;
      fingerprint: string;
      truncated: boolean;
      items: {
        handle: string;
        parent: string;
        depth: number;
        text: string;
        stateImage?: number | undefined;
      }[];
    };
    owner: TriggerTreeItem;
    tree: {
      id: number;
      count: number;
      fingerprint: string;
      truncated: boolean;
      items: {
        handle: string;
        parent: string;
        depth: number;
        text: string;
        stateImage?: number | undefined;
      }[];
    };
    item: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
  }>;
  readonly definitionField: (
    window: EditorWindow,
    path: string,
    field: "Hint Text" | "Grammar Text" | "Options" | "Custom Script Code",
  ) => Promise<{
    selection: Awaited<ReturnType<TriggerSession["selectTrigger"]>>;
    row: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    identity: { unit: string; value: string };
    expected: string;
  }>;
  readonly nativeHint: (
    window: EditorWindow,
    path: string,
  ) => Promise<{
    hint: { text: string; nativeLabel: string; hintFingerprint: string };
    selection: Awaited<ReturnType<TriggerSession["selectTrigger"]>>;
    row: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    identity: { unit: string; value: string };
    expected: string;
  }>;
  readonly nativeGrammar: (
    window: EditorWindow,
    path: string,
  ) => Promise<{
    grammar: { text: string; nativeLabel: string; grammarFingerprint: string; useDefault: boolean };
    selection: Awaited<ReturnType<TriggerSession["selectTrigger"]>>;
    row: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    identity: { unit: string; value: string };
    expected: string;
  }>;
  readonly readScriptMode: (
    window: EditorWindow,
    path: string,
  ) => Promise<{
    mode: { enabled: boolean; fingerprint: string };
    selection: Awaited<ReturnType<TriggerSession["selectTrigger"]>>;
    row: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    identity: { unit: string; value: string };
    expected: string;
  }>;
  readonly readScriptCode: (
    window: EditorWindow,
    path: string,
  ) => Promise<{
    script: { code: string; fingerprint: string; modified: boolean };
    selection: Awaited<ReturnType<TriggerSession["selectTrigger"]>>;
    row: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    identity: { unit: string; value: string };
    expected: string;
  }>;
  readonly readScript: (
    window: EditorWindow,
    path: string,
  ) => Promise<{
    enabled: boolean;
    scriptFingerprint: string;
    script: { code: string; fingerprint: string; modified: boolean };
    selection: Awaited<ReturnType<TriggerSession["selectTrigger"]>>;
    row: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    identity: { unit: string; value: string };
    expected: string;
  }>;
  readonly bindingImpl: (
    args: z.infer<typeof triggerBindSchema> | z.infer<typeof triggerBindingOptionsSchema>,
    listOnly: boolean,
  ) => Promise<
    | {
        parameterPath?: number[] | undefined;
        groupPath?: number[] | undefined;
        status: "inspected_literal";
        literal: string;
        window?: undefined;
        nativeType?: undefined;
        selectedName?: undefined;
        selectedOrigin?: undefined;
        error?: undefined;
        retryMutation?: undefined;
        saved?: undefined;
        recovery?: undefined;
      }
    | {
        parameterPath?: number[] | undefined;
        groupPath?: number[] | undefined;
        offset: number;
        nextOffset: number | null;
        mapMutation: boolean;
        total: number;
        items: { name: string; category: string; origin: string }[];
        status: "inspected";
        nativeType: string | undefined;
        literal?: undefined;
        window?: undefined;
        selectedName?: undefined;
        selectedOrigin?: undefined;
        error?: undefined;
        retryMutation?: undefined;
        saved?: undefined;
        recovery?: undefined;
      }
    | {
        parameterPath?: number[] | undefined;
        groupPath?: number[] | undefined;
        retryMutation: boolean;
        nativeTimeout?:
          { nativeState: number; field?: string | undefined; operation: number } | undefined;
        status: "unknown" | "stopped";
        error: string;
        literal?: undefined;
        window?: undefined;
        nativeType?: undefined;
        selectedName?: undefined;
        selectedOrigin?: undefined;
        saved?: undefined;
        recovery?: undefined;
      }
    | {
        path: string;
        section: "actions" | "events" | "conditions";
        itemIndex: number;
        parameterIndex: number;
        source: "function" | "value" | "parameter" | "variable" | "preset";
        nativeType: string | undefined;
        selectedName: string | undefined;
        selectedOrigin: string | undefined;
        previousValue: string;
        nativeLabel: string | undefined;
        nativeBindingVerified: boolean;
        parameterGraphVerified: boolean;
        dependentParametersUnverified: boolean;
        parametersVerified: boolean;
        detailFingerprint: string;
        parameterFingerprint: string;
        copiesCreated: number;
        reopensMap: boolean;
        saved: boolean;
        retryMutation: boolean;
        parameterPath?: number[] | undefined;
        groupPath?: number[] | undefined;
        status: string;
        error?: undefined;
        recovery?: undefined;
      }
    | { status: string; error: string; retryMutation: boolean; saved: boolean; recovery: string }
  >;
  readonly prepareTriggerPicker: (
    w: EditorWindow,
    archive: { archive: string; sha256: string },
    args: {
      path: string;
      kind: TriggerPickerKind;
      section?: "actions" | "conditions";
      groupPath?: number[];
      expectedDetailHash?: string;
    },
  ) => Promise<{
    trigger: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    detail: {
      id: number;
      count: number;
      fingerprint: string;
      truncated: boolean;
      items: {
        handle: string;
        parent: string;
        depth: number;
        text: string;
        stateImage?: number | undefined;
      }[];
    };
    group: {
      handle: string;
      parent: string;
      depth: number;
      text: string;
      stateImage?: number | undefined;
    };
    token: `${string}-${string}-${string}-${string}-${string}`;
    open: () => Promise<{
      title: "Action" | "Event" | "Configure Condition";
      fingerprint: string;
      initial: string;
      manualInput: boolean;
    }>;
    read: () => Promise<{
      title: "Action" | "Event" | "Configure Condition";
      fingerprint: string;
      initial: string;
      manualInput: boolean;
    }>;
    wait: () => Promise<{
      title: "Action" | "Event" | "Configure Condition";
      fingerprint: string;
      initial: string;
      manualInput: boolean;
    }>;
    waitForClose: () => Promise<EditorWindow>;
    cancel: () => Promise<void>;
  }>;
  readonly prepareImpl: (
    input: z.input<typeof triggerPrepareSchema>,
    bound?: { archive: { archive: string; sha256: string }; window: EditorWindow },
  ) => Promise<{
    status: string;
    planId: `${string}-${string}-${string}-${string}-${string}`;
    name: string;
    file: string;
    bytes: number;
    sha256: string;
    nativeProfile: {
      status: string;
      compiler: string;
      issueCount: number;
      issues: {
        code: string;
        library: string;
        elementId?: string;
        offset: number;
        message: string;
      }[];
      truncated: boolean;
      loweredZeroBounds: {
        total: number;
        items: {
          library: string;
          variableId: string;
          dimension: string;
          constantId: string;
          constantName: string;
        }[];
        truncated: boolean;
      };
      scope: string;
    };
    catalogReferenceCount: number;
    catalogRevision: string | undefined;
    copiesCreated: number;
    mapMutation: boolean;
    saved: boolean;
  }>;
  readonly applyImpl: (
    planId: string,
    captureHistory?: (entry: TriggerLibraryHistoryCapture) => void,
  ) => Promise<
    | {
        nativeLibraryVerified: boolean;
        existingRootLabelsVerified: boolean;
        archiveUnchanged: boolean;
        nativeCompileVerified: boolean;
        visualVerified: boolean;
        name: string;
        root: string;
        copiesCreated: number;
        reopensMap: boolean;
        saved: boolean;
        retryMutation: boolean;
        nativeProfile: unknown;
        catalogReferenceCount: number;
        nativeCatalogVerified: boolean | undefined;
        groupedHistory?: { status: string; error: string } | undefined;
        status: string;
      }
    | {
        error: string;
        recovery: string;
        name: string;
        root: string;
        copiesCreated: number;
        reopensMap: boolean;
        saved: boolean;
        retryMutation: boolean;
        nativeProfile: unknown;
        catalogReferenceCount: number;
        nativeCatalogVerified: boolean | undefined;
        status: string;
      }
  >;
  readonly readImportedLibrary: (
    plan: PreparedLibrary,
    window: EditorWindow,
    transfer: ComponentTransfer,
    token?: string,
  ) => Promise<{ window: EditorWindow; source: string; verified: boolean }>;
  readonly restoreImportedLibrary: (plan: PreparedLibrary, token: string) => Promise<void>;
}
