import console from "node:console";
import process from "node:process";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const check = (condition, reason) => {
  if (!condition) throw Error("WORLD_VISIBLE_REPAIR_" + reason);
};

// The two samples of each version define a per-channel interval. Take
// the gap between intervals, not a difference of two arbitrary frames.
export function comparePixels([a, b, c, d], width, height, mask) {
  if (mask) check(mask.length === width * height, "MASK");
  const luma = [0, 0, 0, 0];
  const frames = [a, b, c, d];
  const focus = { pixels: 0, unstable: 0, changed: 0 };
  check(
    [width, height].every((x) => Number.isSafeInteger(x) && x > 0) &&
      [a, b, c, d].every((f) => f.length === 3 * width * height),
    "SIZE",
  );
  const sectors = Array.from({ length: 9 }, (_, i) => ({
    row: Math.floor(i / 3),
    column: i % 3,
    pixels: 0,
    changed: 0,
    unstable: 0,
  }));
  let changed = 0,
    unstable = 0;
  for (let y = 0, k = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const s =
        sectors[
          // Match the floor-divided boundaries of assessLandscapeComposition.
          Math.floor((3 * y + 2) / height) * 3 + Math.floor((3 * x + 2) / width)
        ];
      s.pixels++;
      const inside = mask?.[y * width + x];
      if (inside) {
        focus.pixels++;
        for (let i = 0; i < 4; i++) {
          const rgb = frames[i];
          luma[i] += 2126 * rgb[k] + 7152 * rgb[k + 1] + 722 * rgb[k + 2];
        }
      }
      let gap = 0,
        noise = 0;
      for (let channel = 0; channel < 3; channel++, k++) {
        const lo = Math.min(a[k], b[k]),
          hi = Math.max(a[k], b[k]);
        const nextLo = Math.min(c[k], d[k]),
          nextHi = Math.max(c[k], d[k]);
        gap += Math.max(0, lo - nextHi, nextLo - hi);
        noise += Math.max(hi - lo, nextHi - nextLo);
      }
      if (noise > 36) {
        if (inside) focus.unstable++;
        s.unstable++;
        unstable++;
      }
      if (gap > 36 && gap > noise) {
        if (inside) focus.changed++;
        s.changed++;
        changed++;
      }
    }
  if (focus.pixels) {
    const [a0, a1, b0, b1] = luma.map((total) => total / (focus.pixels * 10000));
    focus.meanLumaChange = [
      Math.min(b0, b1) - Math.max(a0, a1),
      Math.max(b0, b1) - Math.min(a0, a1),
    ].map((n) => Number(n.toFixed(3)));
  }
  return { changed, unstable, pixels: width * height, sectors, ...(mask && { target: focus }) };
}
async function evidence(root, item) {
  const game = item.critique.gameplay;
  const archive = path.resolve(root, item.archive);
  check(
    path.dirname(archive).startsWith(path.resolve(root) + path.sep) &&
      hash(await fs.readFile(archive)) === item.revision,
    "ARCHIVE",
  );
  return Promise.all(
    [game, game.repeat.run].map(async (run, i) => {
      const report = path.resolve(root, i ? item.review.repeatGameReport : item.review.gameReport);
      check(
        path.dirname(report) === path.resolve(root, ".sc2mcp-output/project-tests", run.jobId) &&
          path.basename(report) === "result.json",
        "LOCATION",
      );
      const bytes = await fs.readFile(report);
      check(hash(bytes) === run.reportSha256 && run.revision === item.revision, "REPORT");
      const record = JSON.parse(bytes);
      check(
        record.jobId === run.jobId &&
          record.sourceSha256 === run.testedRevision &&
          record.outcome === "passed" &&
          record.state === "completed",
        "RUN",
      );
      return { run, record, report };
    }),
  );
}
async function capture({ run, record, report }, site) {
  const views = run.views.filter((v) => v.site === site);
  check(views.length === 1, "MISSING_SITE");
  const v = views[0],
    checks = record.checks.filter((c) => c.id === v.id);
  check(checks.length === 1 && checks[0].status === "passed", "CHECK");
  const e = checks[0].evidence;
  check(
    e.includeUI === false &&
      path.dirname(path.resolve(e.file)) === path.dirname(report) &&
      isDeepStrictEqual(e.observed, v.camera),
    "FRAME",
  );
  const bytes = await fs.readFile(e.file);
  check(hash(bytes) === v.sha256 && e.sha256 === v.sha256, "DIGEST");
  const { data, info } = await sharp(bytes, { limitInputPixels: 32 * 1024 * 1024 })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  check(info.channels === 3 && info.width === v.width && info.height === v.height, "DIMENSIONS");
  return {
    data,
    sha256: v.sha256,
    projection: {
      camera: v.camera,
      width: v.width,
      height: v.height,
      backend: record.manifest.game.renderBackend,
      runtime: record.gameRuntime,
    },
  };
}
// Native yaw zero looks east. This flat local-ground estimate uses the
// gameplay probe's nominal 33 degree vertical field of view. Allow 1.5
// world units for decal extent and projection error. Never choose the
// window from changed pixels.
export function markingMask({ camera: c, width, height }, points, surface = false) {
  check(
    c.yaw === 0 &&
      Math.abs(c.pitch - 55) < 1 &&
      Math.abs(c.distance - 28) < 1 &&
      Math.abs(width / height - 16 / 9) < 0.04 &&
      Number.isSafeInteger(width) &&
      Number.isSafeInteger(height) &&
      width > 0 &&
      height > 0 &&
      width * height <= 32 * 1024 * 1024,
    "PROJECTION",
  );
  if (surface && !points?.length) return new Uint8Array(width * height);
  check(points?.length > 0 && points.length <= (surface ? 1024 : 14), "MARKINGS");
  const mask = new Uint8Array(width * height);
  const pitch = (c.pitch * Math.PI) / 180,
    focal = height / (2 * Math.tan((33 * Math.PI) / 360));
  for (const p of points) {
    const x = p.x - c.target.x,
      y = p.y - c.target.y,
      depth = c.distance + x * Math.cos(pitch);
    check(Number.isFinite(x) && Number.isFinite(y) && depth > 0, "PROJECTION");
    const scale = focal / depth,
      u = width / 2 - y * scale,
      v = height / 2 - x * scale * Math.sin(pitch),
      r = (surface ? 1 : 1.5) * scale;
    for (let j = Math.max(0, Math.floor(v - r)); j <= Math.min(height - 1, Math.ceil(v + r)); j++)
      for (let i = Math.max(0, Math.floor(u - r)); i <= Math.min(width - 1, Math.ceil(u + r)); i++)
        if ((i - u) ** 2 + (j - v) ** 2 <= r * r) mask[j * width + i] = 1;
  }
  return mask;
}
// Compare the ordered gameplay actions before comparing frames. A route may
// reveal terrain even when the final camera and game version are identical.
export function captureProtocol(record) {
  const versions = record.checks.filter((c) => c.id === "game.build");
  check(versions.length <= 1, "AMBIGUOUS_BUILD");
  const observed = versions[0]?.evidence?.observed;
  return {
    game: record.manifest.game,
    build: typeof observed === "string" ? observed.trim() || null : null,
  };
}
export async function visibleRepair(root, before, after) {
  const pairs = [...(await evidence(root, before)), ...(await evidence(root, after))];
  check(
    new Set(pairs.map((p) => p.run.jobId)).size === 4 && before.revision !== after.revision,
    "REPEATED_JOB",
  );
  const protocols = pairs.map(({ record }) => captureProtocol(record));
  check(
    protocols.every((p) => isDeepStrictEqual(p.game, protocols[0].game)),
    "PROTOCOL",
  );
  check(
    protocols.every((p) => p.build === protocols[0].build),
    "CLIENT_BUILD",
  );
  const sites = [];
  for (const site of new Set(
    after.changes.flatMap((c) =>
      c.site === "all" ? pairs[0].run.views.map((v) => v.site) : [c.site],
    ),
  )) {
    const views = await Promise.all(pairs.map((p) => capture(p, site)));
    const projection = views[0].projection;
    check(
      views.every((v) => isDeepStrictEqual(v.projection, projection)),
      "CAMERA",
    );
    const ground = after.changes.some(
      (c) => c.site === site && /^(?:Verge|Wear|Hold)[0-9]+G/.test(c.id),
    );
    const paint = after.changes.some((c) => c.site === site && c.id?.startsWith("CourtMarkings"));
    const delta = comparePixels(
      views.map((v) => v.data),
      projection.width,
      projection.height,
      ground
        ? markingMask(
            projection,
            after.impact?.materials?.changed?.filter((p) => p.site === site),
            true,
          )
        : paint
          ? markingMask(
              projection,
              after.impact?.decals?.filter((p) => p.site === site),
            )
          : undefined,
    );
    const target = after.changes.find((c) => c.site === site)?.sector;
    const sector =
      target && delta.sectors.find((s) => s.row === target.row && s.column === target.column);
    sites.push({
      site,
      projection,
      frames: views.map((v) => v.sha256),
      ...delta,
      ...(ground &&
        darkenedTarget(before.critique.gameplay, site, delta.target) && { darkenedGround: true }),
      ...(sector && { target: sector }),
    });
  }
  return {
    from: before.revision,
    to: after.revision,
    sites,
    scope:
      "Pixels where the sum of RGB interval gaps exceeds 36 and within-version channel variation. Changes can include moving subjects. Zero means no stable signal above threshold, not proof of occlusion.",
  };
}
if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const [root, folder] = process.argv.slice(2);
  const { history } = JSON.parse(await fs.readFile(path.join(folder, "Review.json"), "utf8"));
  for (let i = 1; i < history.length; i++)
    console.log(JSON.stringify(await visibleRepair(root, repairParent(history, i), history[i])));
}

// Never let an improvement elsewhere conceal a new stable lighting or detail defect.
// A straight edge is an inspection request, not by itself a defect.
export function compareSiteEvidence(before, after) {
  function summarize(game) {
    const runs = game.repeat ? [game.views, game.repeat.run.views] : [game.views];
    const sites = new Map();
    for (const run of runs) {
      check(
        run.length === runs[0].length && new Set(run.map((v) => v.site)).size === run.length,
        "SITES",
      );
      for (const v of run) {
        const errors = new Set(
          v.findings.filter((f) =>
            [
              "little_spatial_detail_variation",
              "indistinct_hold_boundary",
              "predominantly_dark",
              "low_tonal_separation",
              "inspect_near_white_highlights",
            ].includes(f),
          ),
        );
        if (v.repair) errors.add(v.repair);
        const camera = [v.width, v.height, v.camera];
        const a = sites.get(v.site) ?? {
          camera,
          all: new Set(),
          common: new Set(errors),
          dark: [],
        };
        check(isDeepStrictEqual(a.camera, camera), "CAMERA");
        for (const e of errors) a.all.add(e);
        for (const e of a.common) if (!errors.has(e)) a.common.delete(e);
        check(Number.isFinite(v.median), "LUMA");
        a.dark.push(Math.max(0, 32 - v.median));
        sites.set(v.site, a);
      }
    }
    check(sites.size === runs[0].length && sites.size > 0, "SITES");
    return sites;
  }
  check(!!before.repeat === !!after.repeat, "REPEAT");
  check(before.protocolSha256 === after.protocolSha256, "PROTOCOL");
  const a = summarize(before),
    b = summarize(after);
  check(a.size === b.size, "SITES");
  const results = [];
  for (const [site, old] of a) {
    const now = b.get(site);
    check(now, "SITES");
    check(isDeepStrictEqual(old.camera, now.camera), "CAMERA");
    const added = [...now.common].filter((f) => !old.all.has(f));
    const removed = [...old.common].filter((f) => !now.all.has(f));
    const low = Math.min(...now.dark) - Math.max(...old.dark);
    const high = Math.max(...now.dark) - Math.min(...old.dark);
    results.push({
      site,
      added,
      removed,
      darknessChange: [low, high],
      regressed: low > 0 || added.length > 0,
    });
  }
  return results;
}

// A sibling trial must be judged against the revision it actually modified.
export function repairParent(history, index) {
  const parent = history[index].parentRevision;
  if (!parent) return history[index - 1];
  const entry = history.slice(0, index).find((item) => item.revision === parent);
  check(entry, "MISSING_PARENT");
  return entry;
}

// Do not accept a missing measurement, a dimmer field or a changed
// denominator as evidence that a hold boundary became legible.
export function holdTrialPassed(parent,item){
  if(!item.impact?.materials?.texels || item.impact.unrequested.length ||
    item.impact.surface.length || item.impact.regions.length || !item.changes?.length)return false;
  const before=parent.critique.gameplay, after=item.critique.gameplay;
  if(!before.repeat||!after.repeat)return false;
  return item.changes.every(c=>{
    if(!/^Hold[0-9]+G[01]$/.test(c.id))return false;
    const [a,b,x,y]=[before,before.repeat.run,after,after.repeat.run].map(
      r=>r.views.find(v=>v.site===c.site)?.hold);
    return [a,b,x,y].every(h=>h && h.radius===c.radius) &&
      a.status==="weak"&&b.status==="weak"&&x.status==="distinct"&&y.status==="distinct"&&
      Math.min(x.sampled,y.sampled)>=Math.max(a.sampled,b.sampled)-1 &&
      Math.min(x.distinctArcs,y.distinctArcs)>Math.max(a.distinctArcs,b.distinctArcs);
  });
}

export function onlyWear(item) {
  return (
    !!item.changes?.length && item.changes.every((c) => /^Wear[0-9]+G[0-9]+L[0-9]+$/.test(c.id))
  );
}

// Only judge a decline when BOTH earlier runs called for more light.
// The upper interval endpoint compares the brightest trial with the
// darkest original. A full luminance level excludes rounding noise.
export function darkenedTarget(game, site, target) {
  return (
    !!game.repeat?.stable?.some((v) => v.site === site && v.repair === "review_focal_light") &&
    target?.meanLumaChange?.[1] <= -1
  );
}

// A measured shoulder trial is also reversible independently of the prop budget.
// Keep its fallback on the last accepted parent, including after a site regression.
export function onlySurfaceTrial(item) {
  return (
    onlyWear(item) ||
    (!!item.changes?.length && item.changes.every(c=>/^Hold[0-9]+G0$/.test(c.id) && c.actors?.length===0)) ||
    (!!item.changes?.length &&
      item.changes.every(
        (c) =>
          /^Verge[0-9]+G[0-9]+$/.test(c.id) &&
          c.from &&
          c.to &&
          c.from !== c.to &&
          c.actors?.length === 0,
      ))
  );
}

// A lighting-only trial must preserve the dressing even inside the target
// region. A new light type can otherwise consume a scenery diversity slot.
export function lightScopeMatches({ changes, impact }) {
  if (
    !changes?.length ||
    !impact ||
    impact.unrequested.length ||
    impact.materials.texels ||
    impact.surface.length
  )
    return false;
  const counts = new Map();
  for (const change of changes) {
    if (change.site === "all" && !change.at) continue;
    if (!change.at || !change.site) return false;
    counts.set(change.site, (counts.get(change.site) ?? 0) + 1);
  }
  for (const row of impact.regions) {
    if (!row.requested || row.removed !== 0 || counts.get(row.site) !== row.added) return false;
    counts.delete(row.site);
  }
  return !counts.size;
}

// A saved history is only an index. The MCP re-plans the surface, reads
// both jobs, checks scope and calculates the score without these summaries.
export async function previousSurfaceReview(root, parent) {
  return (await previousRepairReviews(root, parent)).previousSurface;
}

export async function previousRepairReviews(root, parent) {
  let previousSurface;
  const previousDressing = [];
  const review = parent.review;
  if (!review?.repeatGameReport) return {};
  const folders = (await fs.readdir(root, { withFileTypes: true })).filter(
    (x) => x.isDirectory() && /^world-review-[A-Za-z0-9_-]{6}$/.test(x.name),
  );
  const records = [];
  for (const entry of folders) {
    const file = path.join(root, entry.name, "Review.json");
    const stat = await fs.lstat(file).catch(() => null);
    if (stat?.isFile() && stat.size <= 4 * 1024 * 1024) records.push({ file, mtime: stat.mtimeMs });
  }
  const job = /^\.sc2mcp-output\/project-tests\/[a-f0-9-]{36}\/result\.json$/;
  const sha = /^[a-f0-9]{64}$/;
  for (const { file } of records
    .sort((a, b) => b.mtime - a.mtime || a.file.localeCompare(b.file))
    .slice(0, 32)) {
    const saved = await fs
      .readFile(file, "utf8")
      .then(JSON.parse)
      .catch(() => null);
    if (saved?.best !== parent.planId || !Array.isArray(saved.history) || saved.history.length > 3)
      continue;
    const source = saved.history.find(
      (x) => x?.revision === parent.revision && x.planId === parent.planId,
    );
    if (
      !source ||
      source.review?.gameReport !== review.gameReport ||
      source.review?.repeatGameReport !== review.repeatGameReport
    )
      continue;
    for (const result of saved.history) {
      if (
        result?.parentRevision !== parent.revision ||
        !["game","camera"].includes(result.technical) ||
        !Array.isArray(result.changes) ||
        !result.changes.every((c) => c && typeof c.id === "string") ||
        !result.changes.length
      )
        continue;
      const r = result.review;
      if (
        !r ||
        r.planId !== result.planId ||
        r.revision !== result.revision ||
        r.revision === parent.revision ||
        !sha.test(r.planId) ||
        !sha.test(r.revision) ||
        typeof r.gameReport !== "string" ||
        typeof r.repeatGameReport !== "string" ||
        !job.test(r.gameReport) ||
        !job.test(r.repeatGameReport) ||
        new Set([r.gameReport, r.repeatGameReport, review.gameReport, review.repeatGameReport])
          .size !== 4
      )
        continue;
      const files = await Promise.all(
        [r.gameReport, r.repeatGameReport].map((f) =>
          fs.lstat(path.join(root, f)).catch(() => null),
        ),
      );
      if (!files.every((s) => s?.isFile())) continue;
      const entry = {
        planId: r.planId,
        revision: r.revision,
        gameReport: r.gameReport,
        repeatGameReport: r.repeatGameReport,
      };
      if (onlySurfaceTrial(result)) previousSurface ??= entry;
      else if (
        previousDressing.length < 3 &&
        !previousDressing.some((x) => x.planId === entry.planId) &&
        result.changes.every((c) => /^Accent[0-9]+$/.test(c.id) && c.sector)
      )
        previousDressing.push(entry);
    }
  }
  return {
    ...(previousSurface && { previousSurface }),
    ...(previousDressing.length && { previousDressing }),
  };
}

export async function tryRepair(parent, preferDressing, submit) {
  const game = parent.critique.gameplay;
  const views = game.repeat?.stable ?? game.views;
  if(!preferDressing && game.repeat && views.some(v=>v.confirmedHold))
    return submit({review:parent.review,autoComposition:true});
  const lighting = views.some((v) => v.repair);
  const detail = views.some((v) => v.findings.includes("little_spatial_detail_variation"));
  // Only an explicit exhausted strategy may fall through. Never resubmit
  // a timed out, failed or technically unverified build.
  if (lighting && !preferDressing) {
    try {
      return await submit({ review: parent.review, autoLighting: true });
    } catch (e) {
      if (!detail || !String(e).includes("WORLD_REPAIR_NO_NEW_CHANGE")) throw e;
    }
  }
  if (!detail) throw Error("WORLD_REPAIR_NO_NEW_CHANGE");
  return submit({
    review: parent.review,
    autoComposition: true,
    ...(preferDressing && { preferDressing: true }),
  });
}
