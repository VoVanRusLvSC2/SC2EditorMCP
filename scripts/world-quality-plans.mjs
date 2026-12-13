#!/usr/bin/env node
// Exercise the real concept and district planners before collecting any review frames.
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL, URL } from "node:url";
import process from "node:process";
import { campaignDesign } from "../dist/modules/world/campaignDesign.js";
import { campaignCandidates } from "../dist/modules/world/campaignSearch.js";
import {
  campaignIndex,
  selectSceneReference,
  studyRevision,
} from "../dist/modules/world/sceneEvidence.js";
import { resolveWorldSpec, planWorld } from "../dist/modules/world/plan.js";
import { conceptDecisions, zoneDecisions } from "../dist/modules/world/planningStages.js";
import { campaignProfile } from "../dist/modules/world/stageReferences.js";
import { schedule } from "./world-quality-score.mjs";

const palettes = {
  wol: { base: "Valhalla", forest: "BelShir", laboratory: "Castanar", city: "Tarsonis" },
  hots: { base: "KorhalPlatform", forest: "Zerus", laboratory: "DominionLab", city: "KorhalCity" },
  lotv: { base: "ProtossBase", forest: "Endion", laboratory: "Cybros", city: "AiurCity" },
  nova: {
    base: "BattleStation",
    forest: "JarbanMinor_Jungle",
    laboratory: "BlackopsLab_A",
    city: "PortCity",
  },
};
const checkpoints = [
  ["Departure", "Follow the service road towards the relay."],
  ["Approach", "Find the entrance by following the cable markers."],
  ["Transition", "Cross the gap between the two substations."],
  ["Reveal", "Locate the receiver beyond the bend."],
  ["Interaction", "Keep the relay active while the line reconnects."],
  ["Finale", "Bring the crew to the evacuation point."],
];
const routes = [
  [
    [20, 20],
    [57, 22],
    [94, 29],
    [96, 67],
    [60, 86],
    [23, 85],
  ],
  [
    [96, 20],
    [62, 29],
    [24, 22],
    [22, 62],
    [54, 84],
    [97, 86],
  ],
  [
    [20, 86],
    [22, 52],
    [44, 21],
    [84, 24],
    [98, 60],
    [76, 90],
  ],
];
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function designFor({ campaign, theme, seed, task }) {
  const catalog = campaign + "_main",
    tileSet = palettes[campaign][theme];
  const { rules } = await campaignIndex(catalog);
  const rule = selectSceneReference(rules, theme, tileSet);
  if (!rule) throw Error("WORLD_MISSING_REFERENCE " + catalog + "/" + tileSet + "/" + theme);
  const source = new URL(
    "../resources/authoring-catalog/campaigns/" + campaign + "/main/" + rule.id + ".json",
    import.meta.url,
  );
  const palette = JSON.parse(await readFile(source, "utf8"));
  // Campaign maps can import slots from another bank (e.g. KorhalPlatform3 in
  // DominionLab). The controls only use the selected terrain family's own slots.
  const family = (id) => id.replaceAll("_", "").toLowerCase();
  const nativeSlots = palette.texture_slots
    .map((t) => t.name)
    .filter((name) => name && family(name).startsWith(family(tileSet)));
  const slots = [...new Set(nativeSlots)].slice(0, 5);
  if (palette.tileset !== tileSet || slots.length < 4)
    throw Error("WORLD_MISSING_PALETTE " + rule.id);
  const [ground, road, trim, ...scatter] = slots;
  const focus = checkpoints.findIndex(([id]) => id.toLowerCase() === task);
  const positions = routes[seed - 49073];
  if (focus < 1 || !positions) throw Error("WORLD_UNKNOWN_CONTROL " + task + "/" + seed);
  const reference = { mission: rule.id, revision: studyRevision(rules, rule.id) };
  // Keep a consistent set of service props across campaigns to isolate changes in topography.
  const fixture = JSON.parse(
    await readFile(
      new URL("../examples/mission-sdk/glass-orchard.campaign.json", import.meta.url),
      "utf8",
    ),
  );
  const dressingFor = (id) => fixture.sites.find((s) => s.id === id).dressing;
  // Reserve two engineered yards, moving the second off a woodland finale.
  const service = focus === checkpoints.length - 1 ? 4 : 5;
  const sites = checkpoints.map(([id, purpose], i) => {
    // Use the mission's common depot, woodland and settlement dressing as controls.
    const natural = theme === "forest" ? i !== 0 && i !== service : i === (focus === 2 ? 3 : 2);
    const props = dressingFor(natural ? "OldGrove" : i === 0 ? "FieldDepot" : "Market");
    const dressing =
      tileSet === "DominionLab"
        ? {
            ...props,
            clusters: [
              ...props.clusters,
              ...[
                [-11, -9],
                [10, -9],
                [-10, 10],
                [10, 10],
              ].map((at) => ({
                at,
                radius: 9,
                actors: ["UmojanLabPowerConduit", "UmojanLabZergCrates", "UmojanLabFloodLights"],
              })),
            ],
          }
        : props;
    return {
      id,
      title: id,
      purpose,
      trace:
        i === focus
          ? "Leave an uninterrupted view from the incoming road."
          : "Keep the service corridor clear.",
      at: positions[i],
      biome: natural ? "natural" : "engineered",
      dressing,
      ...(theme !== "forest" && focus === i ? { yard: { width: 18, depth: 16, floor: trim } } : {}),
      groups: i
        ? []
        : [
            {
              id: "Crew",
              purpose: "Reconnect the grid.",
              owner: 1,
              role: "reserve",
              at: seed === 49075 ? [6, 1] : [1, 6],
              radius: 3,
              members: [{ catalogId: "SCV", count: 1, radius: 0.65 }],
            },
          ],
    };
  });
  const design = {
    version: 1,
    name: "Reserve line",
    goal: "Restore the signal and evacuate the maintenance crew.",
    decorBudget: { min: 38, max: 65 },
    size: [120, 112],
    start: sites[0].id,
    lead: "Crew",
    tileSet,
    material: { ground, road, trim, scatter, continuousGround: true },
    dependencies: {
      mode: "standard",
      expansion: { wol: "liberty", hots: "swarm" }[campaign] ?? "void",
      campaign: true,
    },
    terrain: [
      {
        id: "RelayRidge",
        zone: "Reveal",
        purpose: "Screen the far receiver until the turn.",
        points: [
          { x: 48, y: 44 },
          { x: 62, y: 42 },
          { x: 72, y: 50 },
          { x: 68, y: 62 },
          { x: 54, y: 64 },
          { x: 46, y: 54 },
        ],
        cliffLevel: 2,
        material: scatter[0],
      },
    ],
    sites,
    beats: sites.slice(1).map(({ id, purpose }, i) => ({
      id: "Reach" + id,
      title: id,
      site: id,
      task: id === "Interaction" ? { kind: "hold", seconds: 10 } : { kind: "reach" },
      why: purpose,
      outcome: i === 4 ? "The crew is safe." : sites[i + 2].purpose,
      width: i + 1 === focus ? 7 : 5,
    })),
    compositionSearch: {
      catalog,
      attempts: 3,
      sites: Object.fromEntries(
        sites.map(({ id, yard }, i) => [
          id,
          {
            role: theme,
            reference,
            vary: yard ? ["form", "proportions"] : i === focus ? ["approach"] : [],
          },
        ]),
      ),
    },
  };
  return { design, focus: sites[focus].id };
}

export async function planCase(sample) {
  const { design, focus } = await designFor(sample);
  const options = await campaignCandidates(campaignDesign.parse(design), sample.seed);
  const vetoes = [];
  for (const variant of options.variants.slice(0, 3)) {
    try {
      const spec = resolveWorldSpec(variant.spec);
      const layout = planWorld(spec);
      const concept = conceptDecisions({ spec, layout }),
        districts = zoneDecisions({ spec, layout });
      const profile = await campaignProfile(spec);
      if (!profile?.complete) throw Error("WORLD_INCOMPLETE_PROFILE " + focus);
      return { focus, design, concept, districts, profile, signature: hash(spec), vetoes };
    } catch (error) {
      if (!/^(WORLD_|CAMPAIGN_)/.test(error.message)) throw error;
      vetoes.push(error.message.slice(0, 240));
    }
  }
  throw Error(
    "WORLD_NO_CONTROL_LAYOUT " + JSON.stringify([vetoes, options.rejected]).slice(0, 360),
  );
}

export async function run(folder) {
  await mkdir(folder);
  const rows = [];
  for (const sample of schedule()) {
    try {
      const result = await planCase(sample);
      const file = sample.id + ".json";
      const input = sample.id + ".campaign.json";
      await writeFile(join(folder, input), JSON.stringify(result.design, null, 2));
      await writeFile(join(folder, file), JSON.stringify({ sample, ...result }, null, 2));
      rows.push({
        ...sample,
        file,
        input,
        signature: result.signature,
        source: result.profile.sites[0].source,
        focus: result.focus,
      });
    } catch (error) {
      rows.push({ ...sample, error: error.message.slice(0, 460) });
    }
  }
  const planned = rows.filter((r) => r.signature);
  const summary = {
    scope: "Offline concepts and districts only. No native build, gameplay or artistic review.",
    planned: planned.length,
    distinct: new Set(planned.map((r) => r.signature)).size,
    total: rows.length,
  };
  await writeFile(join(folder, "Report.json"), JSON.stringify({ ...summary, rows }, null, 2));
  process.stdout.write(JSON.stringify(summary) + "\n");
  if (summary.distinct !== summary.total) process.exitCode = 1;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error("Specify a new output directory");
  await run(resolve(process.argv[2]));
}
