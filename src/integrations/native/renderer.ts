import { resolveRenderer } from "../renderBackend.js";
import { nativeArgumentSchemas } from "./contracts.js";
import { NativeStdioClient, type NativeClient } from "./transport.js";

type Choice = "auto" | "legacy" | "vulkan";

export function editorRenderer(client: NativeClient | undefined, env: NodeJS.ProcessEnv) {
  const native = !client || client instanceof NativeStdioClient;
  const resolve = (requested: Choice = "auto") =>
    resolveRenderer(requested, env.SC2EDITOR_RENDER_BACKEND);
  return {
    async select<T extends { renderBackend?: Choice }>(args: T): Promise<T> {
      if (!native) return args;
      return { ...args, renderBackend: await resolve(args.renderBackend) };
    },
    async configure(method: string, input: Record<string, unknown>) {
      if (!native || !nativeArgumentSchemas[method]?.shape.render_backend) return;
      if ((input.render_backend ?? "auto") === "auto") input.render_backend = await resolve();
    },
  };
}
