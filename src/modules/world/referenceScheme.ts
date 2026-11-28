import {createHash} from "node:crypto";
import {promises as fs} from "node:fs";
import path from "node:path";
import sharp from "sharp";
import * as z from "zod/v4";
import type {Workspace} from "../../core/workspace.js";

const label = z.string().trim().min(1).max(48);
const id = z.string().regex(/^[a-z0-9-]{1,32}$/);
const kinds = z.enum(["fort", "approach", "crossing", "ravine", "infestation", "yard"]);
const grid = z.number().int().min(1).max(5);
export const referenceSchemeInput = z.object({
  photo: z.string().min(1),
  receipt: z.string().min(1),
  title: label,
  zones: z.array(z.object({id, title: label, kind: kinds, column: grid, row: grid}).strict()).max(16).default([]),
  links: z.array(z.object({from: id, to: id}).strict()).max(30).default([]),
}).strict();

export type ReferenceSchemeInput = z.infer<typeof referenceSchemeInput>;
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export async function renderReferenceScheme(workspace: Workspace, input: ReferenceSchemeInput) {
  const unique = new Set(input.zones.map(zone => zone.id));
  const positions = new Set(input.zones.map(zone => zone.column + "/" + zone.row));
  if (unique.size !== input.zones.length || positions.size !== input.zones.length)
    throw new Error("WORLD_REFERENCE_DUPLICATE_ZONE");
  if (input.links.some(({from,to}) => from === to || !unique.has(from) || !unique.has(to)))
    throw new Error("WORLD_REFERENCE_UNKNOWN_LINK");

  const photoPath = workspace.resolveUserPath(input.photo);
  const receiptPath = workspace.resolveUserPath(input.receipt);
  const [photoStat, receiptStat] = await Promise.all([fs.stat(photoPath), fs.stat(receiptPath)]);
  if (photoStat.size > 32*1024*1024 || receiptStat.size > 256*1024)
    throw new Error("WORLD_REFERENCE_INPUT_TOO_LARGE");
  const [photo, rawReceipt] = await Promise.all([fs.readFile(photoPath), fs.readFile(receiptPath,"utf8")]);
  const receipt = JSON.parse(rawReceipt);
  const capture = receipt?.result?.capture;
  const photoSha256 = sha(photo);
  if (receipt?.state !== "completed" || capture?.wholeMapVerified !== true ||
      capture?.artifactOwnershipVerified !== true || capture?.artifact?.sha256 !== photoSha256)
    throw new Error("WORLD_REFERENCE_UNVERIFIED_PHOTO");
  const meta = await sharp(photo, {limitInputPixels: 32*1024*1024}).metadata();
  if (meta.format !== "png" || !meta.width || !meta.height)
    throw new Error("WORLD_REFERENCE_EXPECTED_PNG");

  const report = {
    version: 1,
    title: input.title,
    kind: "monochrome-reference-scheme",
    previewTransform: "Monochrome tonal conversion at the source resolution.",
    source: {photoSha256, archiveSha256: receipt.result.sourceSha256,
      width: meta.width, height: meta.height, projection: "native-top-down"},
    observationMethod: "Labels and relationships are supplied after reviewing the verified photo.",
    mapAuthoring: "Coarse visual reference; contains no terrain or placement commands.",
    zones: input.zones,
    links: input.links,
  };
  const png = await sharp(photo, {limitInputPixels: 32*1024*1024})
    .greyscale()
    .normalise({lower: 0.25, upper: 99.75})
    .toColourspace("b-w")
    .png()
    .toBuffer();
  const home = workspace.resolveUserPath(".sc2mcp-output/reference-schemes");
  await fs.mkdir(home,{recursive:true});
  const dir = await fs.mkdtemp(path.join(home,"scheme-"));
  await Promise.all([
    fs.writeFile(path.join(dir,"Scheme.json"), JSON.stringify(report,null,2)+"\n"),
    fs.writeFile(path.join(dir,"Scheme.png"),png),
  ]);
  const rel = (name: string) => path.relative(workspace.root,path.join(dir,name)).replaceAll("\\","/");
  return {scheme:rel("Scheme.json"),preview:rel("Scheme.png"),zoneCount: input.zones.length,
    connectionCount: input.links.length,photoSha256};
}
