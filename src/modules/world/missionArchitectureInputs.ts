import { campaignCatalog } from "./campaignCatalog.js";
import { z } from "zod";

import { baseCliffPolicy } from "./baseCliffsInputs.js";
import { eastPerimeter } from "./eastPerimeterInputs.js";

const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const text = z.string().trim().min(1).max(300);

const point = z.object({ x: z.number().min(0).max(256), y: z.number().min(0).max(256) }).strict();
const area = point.extend({ radius: z.number().min(1).max(24) }).strict();
const role = z.enum(["main", "bypass", "return", "reward", "reinforcement", "service"]);
const movement = z.enum(["infantry", "vehicle", "column"]);
export const courtSchema = z.object({
  id: key,
  site: key,
  footprint: key,
  purpose: text,
  minimumClearArea: z.number().positive().optional(),
  workplaces:z.array(z.object({id:key,group:key,approach:key}).strict()).min(1).max(12).optional(),
  finishes: z.array(z.object({
    material: key, purpose: text, minimumShare: z.number().gt(0).max(1),
  }).strict()).max(8).optional(),
  approaches: z.array(z.object({
    id: key,
    purpose: text,
    points: z.array(point).min(2).max(12),
    width: z.number().min(1.5).max(10),
    profiles: z.array(movement).min(1).max(3),
  }).strict()).min(1).max(16),
  stations: z.array(z.object({
    id: key,
    purpose: text,
    area,
    owner: z.number().int().min(1).max(15),
    minimum: z.number().int().min(1).max(48),
    catalogIds: z.array(key).min(1).max(20),
  }).strict()).max(12).default([]),
}).strict();
export const plannedScene = z.object({
  id: z.string().regex(/^[A-Za-z0-9]{1,3}$/), phase: key, site: key,
  title: z.string().trim().min(1).max(64), at: point.optional(),
  role: z.enum(["start", "reward", "spawn", "attack", "nuke", "camera", "vision", "objective"]),
  condition: z.string().trim().min(1).max(260), effect: z.string().trim().min(1).max(260),
  presentation: z.enum(["once", "cinematic", "gameplay"]),
}).strict();
const baseScaleTarget = z.object({
  minimumArea: z.number().positive(),
  minimumWidth: z.number().positive(),
  minimumHeight: z.number().positive(),
  previousAssaultDistance: z.tuple([z.number().positive(), z.number().positive()]).optional(),
  garrison: z.object({
    center: point.optional(),
    owner: z.number().int().min(1).max(15),
    within6: z.number().int().min(0),
    within10: z.number().int().min(0),
    within20: z.number().int().min(0),
  }).strict().refine(g => g.within6 <= g.within10 && g.within10 <= g.within20),
}).strict().refine(t => !t.previousAssaultDistance ||
  t.previousAssaultDistance[0] <= t.previousAssaultDistance[1]);
export const missionArchitectureSchema = z.object({
  goal: text,
  referenceMode: campaignCatalog.optional(),
  placedMarkers: z.literal(true).optional(),
  exposureRepair:z.number().min(1).max(1.8).optional(),
  ambientRepair:z.number().min(1.05).max(1.35).optional(),
  phases: z.array(z.object({ id: key, goal: text, front: key,
    changes: z.array(text).max(8) }).strict()).min(1).max(12),
  sites: z.record(key, z.object({
    composition:z.object({rockFringe:z.object({rocks:z.number().int().positive(),plants:z.number().int().positive(),
        near:z.number().nonnegative(),median:z.number().nonnegative(),far:z.number().nonnegative()}).strict().optional(),surroundingsBasis:z.enum(["rockPass","grove","staffedCourt"]).optional(),fitRelief:z.literal(true).optional(),roadVerge:z.enum(["contact","trim"]).optional(),omitSpareLight:z.object({x:z.number().finite(),y:z.number().finite(),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict().optional(),landmarkFrame:z.literal("east28").optional(),interfaceFrame:z.literal("standard16x9").optional(),gameFrame:z.literal("east28").optional(),rampStudy:z.string().regex(/^[0-9a-f]{64}$/).optional(),frontage:z.literal(true).optional(),surroundings:z.enum(["woodland","buffer","service","settlement","pasture"]).optional(),surveyRevision:z.string().regex(/^[0-9a-f]{64}$/).optional(),role:z.string().max(32),source:text,revision:text,relationship:text,
      evidence:z.enum(["measured","author","unknown"]),family:text,requestedRatio:z.number().positive().optional(),
      observedRatio:z.number().positive().optional(),reason:text}).strict().optional(),
    title: text.optional(), purpose: text, action: text, actionArea: area.optional(), minimumClearCells: z.number().int().positive().optional(),
    view: z.object({ from: point, target: point, landmark: text, lighting: text }).strict().optional(),
    encounter: z.object({ entry: point, retreat: point, pressure: text }).strict().optional(),
    economy: z.object({ kind: z.enum(["mining", "salvage", "production"]), from: point, to: point }).strict().optional(),
    scene: z.object({ focus: text, support: z.array(text).max(8), contrast: text,
      actorCaps: z.record(key, z.number().int().min(0).max(100)).optional() }).strict().optional(),
  }).strict()),
  routes: z.array(z.object({ between: z.tuple([key, key]), role, reason: text,
    risk: z.number().int().min(0).max(3), reward: text.optional() }).strict()).max(96).default([]),
  forces: z.array(z.object({
    site: key,
    catalogId: key,
    owner: z.number().int().min(1).max(15),
    at: point,
  }).strict()).max(512).optional(),
  forceGroups: z.array(z.object({
    id: key,
    site: key,
    owner: z.number().int().min(0).max(15),
    position: area,
    space: key.optional(),
    station: key.optional(),
    buildingGap: z.number().min(0).max(4).optional(),
    resourceLine: z.literal(true).optional(),
    role: z.enum(["garrison", "checkpoint", "reserve", "economy"]),
    members: z.array(z.object({
      catalogId: key,
      count: z.number().int().min(1).max(24),
      radius: z.number().min(.35).max(4),
      stationary: z.boolean().default(false),
      plots: z.array(point).min(1).max(24).optional(),
      facingDegrees: z.number().min(0).lt(360).optional(),
    }).strict().refine(member => !member.plots || (member.stationary && member.plots.length === member.count),
      "Provide one plot per stationary member")).min(1).max(12),
  }).strict().refine(group => !group.resourceLine || (group.owner === 0 && group.role === "economy" &&
    group.members.some(member => /^(?:Rich)?MineralField/.test(member.catalogId)) &&
    group.members.every(member => member.stationary && !member.plots && /^(?:(?:Rich)?MineralField|.*Geyser)/.test(member.catalogId))),
  "Resource lines require unanchored neutral minerals and optional gas")).min(1).max(48).optional(),
  baseCliffs: baseCliffPolicy.optional(),
  eastPerimeter: eastPerimeter.optional(),
  localLights: z.array(z.object({
    actor: z.string().regex(/^LightOmni(?:Red|Blue|White|Green|Yellow|Purple|Cyan)(?:Large)?$/),
    at: point,
    heightAboveGround: z.number().min(0).max(8).default(0),
    purpose: text,
  }).strict()).min(1).max(40).optional(),
  playerColors: z.array(z.object({ player: z.number().int().min(1).max(15),
    color: z.number().int().min(1).max(15) }).strict()).min(1).max(15)
    .refine(rows => new Set(rows.map(row => row.player)).size === rows.length, "Duplicate player color").optional(),
  courts: z.array(courtSchema).min(1).max(16).optional(),
  scenes: z.array(plannedScene).min(1).max(15).optional(),
  actorJourney: z.object({ journey: key, title: z.string().trim().min(1).max(64),
    events: z.array(plannedScene.shape.id).min(2).max(12) }).strict().optional(),
  landforms: z.array(area.extend({ id: key, kind: z.enum(["water", "raised", "background"]), purpose: text }).strict()).max(48).default([]),
  detours: z.array(z.object({ id: key, purpose: text, from: point, to: point,
    shortcut: z.object({ min: point, max: point }).strict(),
    profiles: z.array(z.enum(["infantry", "vehicle", "column"])).min(1).max(3),
  }).strict()).max(12).default([]),
  journeys: z.array(z.object({ id: key, title: text,
    via: z.array(key).min(2).max(32), checkpoints: z.record(key, point).default({}),
    startRadius: z.number().min(.36).max(3).optional(),
    alternatives: z.array(z.object({ title: text, via: z.array(key).min(2).max(32) }).strict()).max(5).default([]),
    profiles: z.array(z.enum(["infantry", "vehicle", "column"])).min(1).max(3),
    profileRadii: z.object({
      infantry: z.number().min(.45).max(2.5).optional(),
      vehicle: z.number().min(.75).max(2.5).optional(),
      column: z.number().min(1.35).max(2.5).optional(),
    }).strict().optional(),
    routePolicy:z.enum(["primary","any","all"]).optional(),
    required: z.boolean().default(false),
    requiredProfiles: z.array(z.enum(["infantry", "vehicle", "column"])).max(3).default([]),
  }).strict()).max(12).default([]),
  firstLook: z.object({
    approach: z.array(key).min(1).max(3),
    advance: key,
    service: z.tuple([key, key]).optional(),
    sideRoutes: z.array(z.tuple([key, key])).max(3).optional(),
    serviceNote: z.string().trim().min(1).max(130).optional(),
    stops: z.array(z.object({
      site: key,
      footprint: key.optional(),
      scaleTarget: baseScaleTarget.optional(),
      kind: z.enum(["approach", "base", "assault", "exit", "bonus"]),
      title: z.string().trim().min(1).max(48),
    }).strict()).min(2).max(13),
  }).strict().optional(),
  variation: z.object({ fixed: z.array(text).min(1).max(12), variable: z.array(text).max(12) }).strict(),
}).strict();
