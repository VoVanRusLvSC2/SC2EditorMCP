import { performance } from "node:perf_hooks";
import {
  inspectArchive,
  readArchiveGroup,
  type ArchiveManifest,
} from "../../archive/archiveAdapter.js";
import { dataDomainFromType } from "../../core/formats/catalogDomains.js";
import { liveCounters } from "../../core/livePerformance.js";
import { limit, parseDataCatalog, type Target } from "./dataContracts.js";
import { dataComponent, liveDataAnchorDomain, liveDataAnchorId } from "./dataGroupJournal.js";
import { currentArchive } from "./identity.js";

type Domain = Target["domain"];
type File = { name: string; size: number; domain: Domain };
type Anchor = { domain: Domain; object: string };
type Hint = { anchor?: Anchor; keys: Set<string> };
const domains = new Map(
  liveDataAnchorDomain.options.map((domain) => [dataComponent(domain).toLowerCase(), domain]),
);
const maxKeys = 8192;

function components(manifest: ArchiveManifest) {
  const files = new Map<Domain, File>();
  for (const entry of manifest.entries) {
    if (entry.internal || entry.locale !== 0 || entry.size > limit) continue;
    const domain = domains.get(entry.name.replaceAll("\\", "/").toLowerCase());
    if (domain) files.set(domain, { domain, name: entry.name, size: entry.size });
  }
  return [...files.values()];
}

// A catalog can contain records that belong to a different domain. Keep only
// the foreign identities and one selectable local anchor, never the XML itself.
function scan(source: string, domain: Domain, requested: string, budget: number) {
  const { parsed, root } = parseDataCatalog(source);
  const keys = new Set<string>();
  let found = false,
    anchor: Anchor | undefined,
    overflow = false;
  for (const id of root.childIds) {
    const node = parsed.nodes[id],
      object = node.attrs.id;
    if (!object || object.length > 127) continue;
    const owner = dataDomainFromType(node.tag);
    if (owner === domain) {
      if (!anchor && liveDataAnchorId.safeParse(object).success)
        anchor = { domain, object: Buffer.from(object).toString() };
      continue;
    }
    if (!owner) continue;
    const key = owner + ":" + object;
    if (key === requested) found = true;
    if (!overflow) {
      // Detach V8 substring storage from the original catalog buffer.
      keys.add(Buffer.from(key).toString());
      if (keys.size > budget) overflow = true;
    }
  }
  return { anchor, found, hint: overflow ? undefined : { anchor, keys } };
}

interface Revision {
  archive: string;
  sha256: string;
  files: File[];
  readMany: boolean;
  hints: Map<Domain, Hint>;
  remaining: number;
}

// The authoritative record always comes from a fresh native snapshot. A
// bounded index of one saved revision only guides the choice of XML view.
export class SavedCatalogOwners {
  private revision?: Revision;
  clear() {
    this.revision = undefined;
  }
  async find(target: Target, sha256: string, known?: ArchiveManifest): Promise<Target | undefined> {
    const metrics = liveCounters(),
      start = performance.now();
    try {
      let revision = this.revision;
      if (!revision || revision.archive !== target.archive || revision.sha256 !== sha256) {
        this.clear();
        const manifest =
          known ??
          (await inspectArchive(target.archive, { readCapabilities: true }).catch(() => undefined));
        if (!manifest) return;
        revision = {
          archive: target.archive,
          sha256,
          files: components(manifest),
          readMany: manifest.readMany === true,
          hints: new Map(),
          remaining: maxKeys,
        };
      }
      const key = target.domain + ":" + target.object;
      const pending: File[] = [],
        owners: Array<Anchor | undefined> = [];
      for (const entry of revision.files) {
        if (entry.domain === target.domain) continue;
        const hint = revision.hints.get(entry.domain);
        if (!hint) pending.push(entry);
        else if (hint.keys.has(key)) owners.push(hint.anchor);
      }
      if (!pending.length && this.revision === revision && metrics) metrics.ownerIndexHits++;
      const additions = new Map<Domain, Hint>();
      let budget = revision.remaining;
      for await (const { entry, bytes } of readArchiveGroup(target.archive, pending, revision)) {
        if (metrics) metrics.ownerFilesRead++;
        const result = scan(bytes.toString("utf8"), entry.domain, key, budget);
        if (result.found) owners.push(result.anchor);
        if (result.hint) {
          additions.set(entry.domain, result.hint);
          budget -= result.hint.keys.size;
        }
      }
      // Recheck the resolved path and hash even when all owners were cached.
      const current = await currentArchive(".", target.archive, "LIVE_DATA_LOCAL_ARCHIVE_REQUIRED");
      if (current.sha256 !== sha256) {
        this.clear();
        throw Error("LIVE_DATA_ARCHIVE_CHANGED");
      }
      for (const [domain, hint] of additions) revision.hints.set(domain, hint);
      revision.remaining = budget;
      this.revision = revision;
      const owner = owners.length === 1 ? owners[0] : undefined;
      return owner ? { ...target, ...owner } : undefined;
    } finally {
      if (metrics) metrics.ownerLookupMs += performance.now() - start;
    }
  }
}
