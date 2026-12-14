import type { Workspace } from "../../core/workspace.js";
import type { CascWorkspace } from "../casc/workspace.js";
import type { PreviewEngine, CutscenePreviewRequest } from "./previewEngine.js";
export type { CutscenePreviewRequest } from "./previewEngine.js";

// A project owns a single model and thumbnail cache, including on concurrent first use.
export class CutscenePreviewWorkspace {
  private engine?: PreviewEngine;
  constructor(
    readonly workspace: Workspace,
    readonly casc: CascWorkspace,
  ) {}

  private async load() {
    if (this.engine) return this.engine;
    const { PreviewEngine } = await import("./previewEngine.js");
    return (this.engine ??= new PreviewEngine(this.workspace, this.casc));
  }
  async preview(request: CutscenePreviewRequest) {
    return (await this.load()).preview(request);
  }
  async modelSection(...args: Parameters<PreviewEngine["modelSection"]>) {
    return (await this.load()).modelSection(...args);
  }
  async previewModel(file: string, sequence?: string) {
    return (await this.load()).previewModel(file, sequence);
  }
  async rigInfo(asset: string, packages?: string[]) {
    return (await this.load()).rigInfo(asset, packages);
  }
  async facialInfo(asset: string, offset?: number, limit?: number) {
    return (await this.load()).facialInfo(asset, offset, limit);
  }
}
