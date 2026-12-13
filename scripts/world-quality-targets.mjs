#!/usr/bin/env node
// Produce a reproducible scouting list without looking at the generated images.
// Position statistics describe the source files. They cannot establish event phase or visual quality.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { resolve, join } from "node:path";
import { pathToFileURL, URL } from "node:url";
import { Buffer } from "node:buffer";
import process from "node:process";
import { sceneGroups, campaignIndex, studyRevision } from "../dist/modules/world/sceneEvidence.js";
import { PlacementDocument } from "../dist/modules/placement/document.js";
import { checkSchedule } from "./world-quality-verify.mjs";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const radius = 10;
const round = (n) => Math.round(100 * n) / 100;

export function chooseTargets(groups, role, pinned, amount) {
  const pool = sceneGroups(groups, role).map(({ group, aspect }) => {
    const [x, y] = group.source_origin;
    assert.ok(
      Number.isFinite(x) && Number.isFinite(y) && group.member_count > 0,
      "WORLD_TARGET_COORDINATES",
    );
    return { x, y, id: group.id, aspect, count: group.member_count };
  });
  const origin = pool.find((g) => g.id === pinned);
  if (!origin) throw Error("WORLD_TARGET_PINNED_GROUP " + pinned);
  const sorted = pool.map((g) => g.count).sort((a, b) => a - b);
  const size = sorted[Math.floor(sorted.length / 2)];
  const rank = (g) =>
    Math.abs(Math.log(g.aspect / origin.aspect)) + Math.abs(Math.log(g.count / size));
  const shortlist = pool
    .filter((g) => g.id !== pinned && near(origin, g) >= radius * 2)
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
  // Backtrack instead of filling the last slot with a duplicate location.
  function fit(from, used, needed) {
    if (used.length === needed) return used;
    for (let i = from; i <= shortlist.length - (needed - used.length); i++) {
      const item = shortlist[i];
      if (used.some((g) => near(g, item) < radius * 2)) continue;
      const found = fit(i + 1, [...used, item], needed);
      if (found) return found;
    }
  }
  for (let n = amount; n > 0; n--) {
    const found = fit(0, [], n);
    if (found) return found;
  }
  return [];
}

export function spatialSummary(rows, center) {
  const props = rows.filter((p) => near(center, p) <= radius);
  const counts = new Map();
  let empty = 0;
  const neighbours = [];
  for (const a of props) {
    counts.set(a.actor, 1 + (counts.get(a.actor) ?? 0));
    if (props.length > 1)
      neighbours.push(Math.min(...props.filter((b) => a !== b).map((b) => near(a, b))));
  }
  // A visible floor can be intentional. This counts origins, never occupied area.
  for (let i = 0; i < 8; i++) {
    if (
      !props.some((p) => {
        const dx = p.x - center.x,
          dy = p.y - center.y;
        return (
          Math.hypot(dx, dy) > 0 &&
          Math.floor(((Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 4)) === i
        );
      })
    )
      empty++;
  }
  neighbours.sort((a, b) => a - b);
  const m = Math.floor(neighbours.length / 2);
  return {
    origins: props.length,
    types: counts.size,
    emptySectors: empty,
    medianNearest: neighbours.length
      ? round((neighbours[m] + neighbours[neighbours.length - 1 - m]) / 2)
      : null,
    largestShare: props.length ? round(Math.max(...counts.values()) / props.length) : null,
  };
}

function prop(actor, position) {
  const [x, y] = position.split(",").map(Number);
  assert.ok(actor && Number.isFinite(x) && Number.isFinite(y), "WORLD_TARGET_OBJECT");
  return { actor, x, y };
}

async function sourceFor(row) {
  const { campaign, source, theme } = row;
  const { rules } = await campaignIndex(campaign + "_main");
  const rule = rules.find((r) => r.id === source && r.role === theme && r.tileSet === row.tileSet);
  assert.ok(rule && /^[a-z0-9_]+$/i.test(source), "WORLD_TARGET_SOURCE");
  const load = async (type) =>
    JSON.parse(
      gunzipSync(
        await readFile(
          new URL(
            "../resources/authoring-catalog/locations/" +
              type +
              "/" +
              campaign +
              "/" +
              source +
              ".json.gz",
            import.meta.url,
          ),
        ),
      ),
    );
  const [sourceData, clusters] = await Promise.all([load("source_maps"), load("candidates")]);
  assert.equal(sourceData.map, clusters.map);
  return {
    rule,
    revision: studyRevision(rules, source),
    groups: clusters.groups,
    props: sourceData.objects
      .filter((p) => p.kind === "ObjectDoodad")
      .map((p) => prop(p.Type, p.Position)),
  };
}

export async function targets(folder) {
  const rows = JSON.parse(await readFile(join(folder, "Builds.json"), "utf8"));
  checkSchedule(rows);
  const result = [];
  const buckets = new Map();
  for (const r of rows) {
    const key = [r.campaign, r.source, r.theme, r.tileSet].join("/");
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(r);
  }
  for (const records of buckets.values()) {
    records.sort((a, b) => a.id.localeCompare(b.id));
    const { rule, revision, groups, props } = await sourceFor(records[0]);
    const selected = chooseTargets(groups, rule.role, rule.group, records.length);
    for (const [index, row] of records.entries()) {
      assert.match(row.planId, /^[a-f0-9]{64}$/);
      const dir = join(folder, ".sc2mcp-output", "world", row.planId);
      const bytes = await readFile(join(dir, "plan.json"));
      assert.equal(hash(bytes), row.planId, "WORLD_TARGET_PLAN");
      const { spec, stage } = JSON.parse(bytes.toString("utf8"));
      assert.equal(spec.architecture.referenceMode, row.campaign + "_main");
      const stageSpec = spec.stages.find((s) => s.zone.toLowerCase() === row.task);
      const site = spec.architecture.sites[stageSpec.zone];
      const { composition: c, actionArea: point } = site;
      assert.ok(
        c.source === row.source &&
          c.role === row.theme &&
          c.revision === revision &&
          spec.seed === row.seed,
        "WORLD_TARGET_REVISION",
      );
      const data = await readFile(join(dir, "atlas.gz"));
      assert.equal(hash(data), stage.frozen.sha256, "WORLD_TARGET_SNAPSHOT");
      const xml = Buffer.from(new Map(JSON.parse(gunzipSync(data)).files).get("Objects"), "base64");
      assert.equal(hash(xml), stage.frozen.components.Objects, "WORLD_TARGET_OBJECTS");
      const placed = new PlacementDocument(xml.toString("utf8"))
        .list()
        .filter((o) => o.kind === "ObjectDoodad")
        .map((o) => prop(o.catalogId, o.position));
      const ref = selected[index];
      result.push({
        id: row.id,
        planId: row.planId,
        revision: row.sha256,
        task: row.task,
        theme: row.theme,
        campaign: row.campaign,
        tileSet: row.tileSet,
        mission: row.source,
        study: revision,
        designGroup: rule.group,
        phase: stageSpec.id,
        moment: row.task === "finale" ? "final approach" : "occupation",
        camera: { distance: 28, pitch: 55, yaw: 0, includeUI: true },
        candidate: { x: point.x, y: point.y, statistics: spatialSummary(placed, point) },
        reference: ref
          ? { group: ref.id, x: ref.x, y: ref.y, statistics: spatialSummary(props, ref) }
          : null,
      });
    }
  }
  return {
    scope:
      "Scouting locations from measured role groups, separate from the pinned group. Locations still require visual and phase confirmation. Counts are doodad origins around an action or cluster centre, not camera visibility or ratings.",
    radius,
    assigned: result.filter((r) => r.reference).length,
    missing: result.filter((r) => !r.reference).map((r) => r.id),
    rows: result,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error("Specify a Controls directory");
  process.stdout.write(JSON.stringify(await targets(resolve(process.argv[2])), null, 2) + "\n");
}
