import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { sha } from "./previewResources.js";

async function fileDigest(file: string) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error("INVALID_PREVIEW_ARTIFACT");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** Publish immutable bundles on one volume. Readers can keep using earlier versions. */
export async function publishPreview(
  root: string,
  identity: string,
  html: string,
  report: string,
  png: Buffer | undefined,
  verify: () => Promise<void>,
  resources: ReadonlyMap<string, string> = new Map(),
) {
  await fs.mkdir(root, { recursive: true });
  if ((await fs.lstat(root)).isSymbolicLink()) throw Error("INVALID_PREVIEW_DIRECTORY");
  const files: [string, string | Buffer][] = [
    ["preview.html", html],
    ["report.json", report],
  ];
  if (png) files.push(["preview.png", png]);
  const hashes = files.map(([, bytes]) => sha(bytes));
  const folder = path.join(root, sha(JSON.stringify([identity, hashes])));
  const staging = await fs.mkdtemp(path.join(root, ".building-"));
  try {
    if (resources.size) {
      const cache = path.join(root, "resources");
      await fs.mkdir(cache, { recursive: true });
      if ((await fs.lstat(cache)).isSymbolicLink()) throw Error("INVALID_PREVIEW_DIRECTORY");
      for (const [digest, body] of resources) {
        if (sha(body) !== digest) throw Error("INVALID_PREVIEW_RESOURCE");
        const name = digest + ".js";
        const file = path.join(cache, name);
        const existing = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return undefined;
        });
        if (!existing) {
          const temp = path.join(staging, name);
          await fs.writeFile(temp, body, { flag: "wx" });
          try {
            await fs.link(temp, file);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          }
          await fs.unlink(temp);
        }
        if ((await fileDigest(file)) !== digest) throw Error("PREVIEW_RESOURCE_CONFLICT: " + name);
      }
    }
    for (const [name, bytes] of files)
      await fs.writeFile(path.join(staging, name), bytes, { flag: "wx" });
    await verify();
    try {
      await fs.rename(staging, folder);
    } catch (error) {
      // A concurrent producer or a prior call may have published the same bundle.
      if (
        !["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].includes(
          (error as NodeJS.ErrnoException).code ?? "",
        )
      )
        throw error;
      const stat = await fs.lstat(folder).catch(() => undefined);
      if (!stat?.isDirectory() || stat.isSymbolicLink()) throw error;
      for (const [i, [name]] of files.entries()) {
        if ((await fileDigest(path.join(folder, name))) !== hashes[i])
          throw Error("PREVIEW_ARTIFACT_CONFLICT: " + name, { cause: error });
      }
      await verify();
    }
    return {
      htmlFile: path.join(folder, "preview.html"),
      reportFile: path.join(folder, "report.json"),
      pngFile: png ? path.join(folder, "preview.png") : undefined,
    };
  } finally {
    await fs.rm(staging, { recursive: true, force: true, maxRetries: 3 });
  }
}
