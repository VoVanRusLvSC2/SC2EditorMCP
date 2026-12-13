#!/usr/bin/env node
/** One workflow session, no alternate map writer. Pass --game only for authorized native tests. */
import console from "node:console";
import {
  visibleRepair,
  compareSiteEvidence,
  holdTrialPassed,
  repairParent,
  onlySurfaceTrial,
  previousRepairReviews,
  lightScopeMatches,
  tryRepair,
} from "./world-repair-visibility.mjs";
import { writeQuality } from "./world-quality.mjs";
import { repairFraming, framingInput } from "./world-framing.mjs";
import { inspectCourts } from "./world-court-checks.mjs";
import { buildConcept, inspectFrozenArchive } from "./world-concept-build.mjs";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath, URL } from "node:url";
import { promises as fs } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import process from "node:process";

const [rootArg, file, seedText, ...flags] = process.argv.slice(2);
const staged=flags.includes("--staged");
if(staged)flags.splice(flags.indexOf("--staged"),1);
const resumeFlag = flags.find((f) => /^--resume=[0-9a-f-]{36},[0-9a-f-]{36}$/.test(f));
if (resumeFlag) flags.splice(flags.indexOf(resumeFlag), 1);
const resume = resumeFlag?.slice(9).split(",");
const budgetFlag = flags.find((f) => /^--repairs=[012]$/.test(f));
if (budgetFlag) flags.splice(flags.indexOf(budgetFlag), 1);
const budget = budgetFlag ? Number(budgetFlag.at(-1)) : 2;
const prior = flags.find((f) => /^--prior=[0-9a-f-]{36}$/.test(f));
if (prior) flags.splice(flags.indexOf(prior), 1);
const savedFrames = flags.find((f) => /^--frames=[A-Za-z0-9_-]+$/.test(f));
if (savedFrames) flags.splice(flags.indexOf(savedFrames), 1);
const savedRun = flags.find((f) => /^--run=playthrough-[A-Za-z0-9_-]+$/.test(f));
if (savedRun) flags.splice(flags.indexOf(savedRun), 1);
const savedGame = flags.find((f) => /^--report=[0-9a-f-]{36}$/.test(f));
if (savedGame) flags.splice(flags.indexOf(savedGame), 1);
const buildFlag = flags.find(f => /^--game-build=[0-9]+(?:[.][0-9]+){3}$/.test(f));
if (buildFlag) flags.splice(flags.indexOf(buildFlag), 1);
const gameBuild = buildFlag?.slice("--game-build=".length);
const repeat = flags.includes("--repeat-game");
if (repeat) flags.splice(flags.indexOf("--repeat-game"), 1);
const play = flags.includes("--playthrough");
const reframe = flags.includes("--repair-framing");
if (reframe) flags.splice(flags.indexOf("--repair-framing"),1);
let framing;
const courtFlag = flags.find(f=>/^--courts=[A-Za-z][A-Za-z0-9_]*(,[A-Za-z][A-Za-z0-9_]*){0,7}$/.test(f));
if (courtFlag) flags.splice(flags.indexOf(courtFlag),1);
const requested=courtFlag?.slice(9).split(",");
let courtReview;
const cameraReview=flags.includes("--camera-review");
if(cameraReview) flags.splice(flags.indexOf("--camera-review"),1);
const overview = flags.find((f) => /^--overview=[A-Za-z0-9_-]+$/.test(f));
if (overview) flags.splice(flags.indexOf(overview), 1);
const fixGlare = flags.includes("--repair-glare");
if (fixGlare) flags.splice(flags.indexOf("--repair-glare"), 1);
const fixEdges = flags.includes("--repair-views");
if (fixEdges) flags.splice(flags.indexOf("--repair-views"), 1);
const editorViews = flags.includes("--editor-views") || !!savedFrames;
if (
  (requested && (!flags.includes("--game") || flags.includes("--layout") || new Set(requested).size!==requested.length)) ||
  (staged&&(resume||flags.includes("--existing"))) ||
  (reframe && (resume || flags.includes("--existing") || flags.includes("--layout"))) ||
  (cameraReview && (!repeat || flags.includes("--layout"))) ||
  (resume &&
    (!repeat ||
      savedFrames ||
      savedGame ||
      savedRun ||
      prior ||
      flags.includes("--layout") ||
      resume[0] === resume[1])) ||
  (gameBuild && (!flags.includes("--game") || (flags.includes("--existing") && !requested))) ||
  (budgetFlag && (!flags.includes("--game") || flags.includes("--existing"))) ||
  (repeat && (!flags.includes("--game") || flags.includes("--existing"))) ||
  ((overview || fixGlare) && !editorViews) ||
  (fixEdges && !savedFrames) ||
  !rootArg ||
  !file ||
  !(resume || flags.includes("--existing")
    ? [file, seedText].every((x) => /^[a-f0-9]{64}$/.test(x))
    : /^\d+$/.test(seedText ?? "")) ||
  (flags.includes("--views") && (!flags.includes("--game") || flags.includes("--layout"))) ||
  (flags.includes("--existing") &&
    !flags.includes("--views") &&
    !editorViews &&
    !play &&
    !savedRun && !requested) ||
  (play && (!flags.includes("--game") || savedRun)) ||
  ((savedRun || savedGame) && !flags.includes("--existing")) ||
  ((play || savedRun) && flags.includes("--layout")) ||
  (prior && !flags.includes("--views")) ||
  (editorViews && flags.includes("--layout")) ||
  flags.some(
    (f) =>
      !["--game", "--layout", "--views", "--existing", "--editor-views", "--playthrough"].includes(
        f,
      ),
  )
)
  throw Error(
    "Usage: node scripts/world-autobuild.mjs ROOT DESIGN.json SEED [--staged] [--layout | --repair-framing] [--game --courts=Site,Other] [--editor-views [--repair-glare] [--overview=REFERENCE_DIR]] [--game [--game-build=X.Y.Z.BUILD] [--repeat-game [--camera-review]] [--views]] or ROOT PLAN_ID REVISION --game --existing --views or ROOT PLAN_ID REVISION --game --repeat-game --resume=JOB1,JOB2 [--game-build=X.Y.Z.BUILD] [--repairs=0|1|2]",
  );
const root = path.resolve(rootArg);
const folder = await fs.mkdtemp(path.join(root, "world-review-"));
const client = spawn(
  process.execPath,
  [fileURLToPath(new URL("./mcp-session.mjs", import.meta.url)), "--root", root],
  { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] },
);
const lines = createInterface({ input: client.stdout, crlfDelay: Infinity })[
  Symbol.asyncIterator
]();
const history = [];
const buildAttempts = [];
const plannedSurveys = new Map();
let sequence = 0;
async function call(tool, args, select) {
  if(staged&&tool==="world.plan_campaign"){
    args={...args,planning:{scope:flags.includes("--layout")?"layout":"full"}};
    select=[...new Set([...(select??[]),"stage","planningHistory","timings","survey"])];
  }
  const id = ++sequence;
  client.stdin.write(JSON.stringify({ id, tool, args, select }) + "\n");
  const next = await lines.next();
  if (next.done) throw Error("MCP_SESSION_ENDED");
  const reply = JSON.parse(next.value);
  if (reply.id !== id) throw Error("MCP_REPLY_OUT_OF_ORDER");
  await fs.appendFile(
    path.join(folder, "session.jsonl"),
    JSON.stringify({ tool, args, reply }) + "\n",
  );
  if (!reply.ok) throw Error(reply.result?.error ?? JSON.stringify(reply));
  if (staged && tool === "world.plan_campaign" && reply.result.stage?.level === 3)
    plannedSurveys.set(reply.result.planId, reply.result.survey);
  return reply.result;
}
async function waitForJob(initial) {
  const jobId = initial.jobId;
  let state = initial.state;
  while (["queued", "running", "cancelling"].includes(state)) {
    await delay(4000);
    state = (await call("project.test.status", { jobId }, ["state", "phase"])).state;
  }
  const job = await call("project.test.report", { jobId, offset: 0, limit: 10 }, [
    "state",
    "report",
    "outcome",
  ]);

  return job;
}
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
let requestedEditor = false;
async function inspectDiagnostics(filename) {
  if (requestedEditor) {
    let job = await call("editor.diagnostics", {}, ["id", "jobId", "state", "result"]);
    const jobId = job.jobId ?? job.id;
    while (["queued", "running", "pending"].includes(job.state)) {
      await delay(2000);
      job = await call("editor.job", { jobId }, ["state", "result", "error"]);
    }
    await fs.writeFile(path.join(folder, filename), JSON.stringify(job, null, 2));
    if (job.state !== "completed" || !job.result?.diagnostics?.diagnostics?.newErrorsClear)
      throw Error("WORLD_EDITOR_DIAGNOSTICS_UNCONFIRMED");
  }
}
async function finishWorker(filename) {
  if (!requestedEditor) return;
  await inspectDiagnostics(filename);
  const stop = await call("editor.stop", {}, ["stopped"]);
  if (!stop.stopped) throw Error("WORLD_TRIAL_WORKER_BUSY");
  requestedEditor = false;
}
async function inspectEditor(verified, audit, review) {
  const frames = [];
  const relative = (file) => path.relative(root, file).replaceAll("\\", "/");
  const target = savedFrames ? path.join(root, savedFrames.slice(9)) : folder;
  async function take(
    id,
    camera,
    directory,
    stem,
    capture,
    archive = verified.archive,
    revision = review.revision,
  ) {
    if (id !== "Extent" && !/^View[1-9][0-9]*$/.test(id)) throw Error("WORLD_VIEW_ID");
    const photo = path.join(directory, stem + ".png"),
      receipt = path.join(directory, stem + "-receipt.json");
    if (capture) {
      requestedEditor = true;
      let job = await call("editor.capture", { archive, mode: "viewport", terrainCamera: camera }, [
        "id",
        "jobId",
        "state",
        "result",
      ]);
      const jobId = job.jobId ?? job.id;
      while (["queued", "running", "pending"].includes(job.state)) {
        await delay(2000);
        job = await call("editor.job", { jobId }, ["state", "result", "error"]);
      }
      if (
        job.state !== "completed" ||
        job.result.sourceSha256 !== revision ||
        !job.result.sourceUnchanged
      )
        throw Error("WORLD_EDITOR_VIEW_UNVERIFIED " + id);
      await fs.copyFile(job.result.capture.artifact.path, photo);
      await fs.copyFile(job.result.report, receipt);
    }
    return { id, photo: relative(photo), receipt: relative(receipt) };
  }
  if (overview) {
    // Capture both archived revisions anew, including when reusing local views.
    const archive = overview.slice("--overview=".length) + "/world.SC2Map";
    const revision = digest(await fs.readFile(path.join(root, archive)));
    if (revision === review.revision) throw Error("WORLD_CRITIC_REFERENCE_EQUALS_CANDIDATE");
    const { width, height } = audit.coverage;
    const camera = {
      x: width / 2,
      y: height / 2,
      z: 4,
      pitch: 89,
      yaw: 180,
      roll: 0,
      distance: Math.ceil(0.91 * Math.max(width, height)) + 8,
      fov: 60,
    };
    const shot = async (stem, file, hash) => {
      const { photo, receipt } = await take("Extent", camera, folder, stem, true, file, hash);
      return { photo, receipt };
    };
    const reference = await shot("ReferenceTerrain", archive, revision);
    await finishWorker("ReferenceDiagnostics.json");
    const candidate = await shot("CandidateTerrain", verified.archive, review.revision);
    review = {
      ...review,
      reference: { archive, revision },
      terrainOverviewId: "Extent",
      frames: [
        {
          id: "Extent",
          title: "Terrain overview",
          purpose: "Review the route and outer edges",
          reference,
          candidate,
        },
      ],
    };
  }
  for (const { id, camera, phase } of audit.requiredViews) {
    if (phase === "initial") frames.push(await take(id, camera, target, id, !savedFrames));
  }
  const critique = (reframed = []) =>
    call("world.critic", { ...review, views: frames, reframed }, [
      "report",
      "status",
      "viewReview",
      "spill",
      "playthrough",
      "technicalFailures",
      "pendingEvidence",
    ]);
  let result = await critique();
  if (!savedFrames || fixEdges) {
    const reframed = [];
    for (const border of result.viewReview?.borders ?? []) {
      if (border.status !== "review" || !border.camera) continue;
      reframed.push(await take(border.id, border.camera, folder, border.id + "-closer", true));
    }
    if (reframed.length) {
      await fs.writeFile(path.join(folder, "BeforeReframe.json"), JSON.stringify(result, null, 2));
      result = await critique(reframed);
    }
  }
  await fs.writeFile(path.join(folder, "EditorViews.json"), JSON.stringify(result, null, 2));
  if (!result.viewReview || result.viewReview.verified.length !== frames.length)
    throw Error("WORLD_EDITOR_CAMERA_MISMATCH");
  if (!fixGlare || !result.spill?.length || result.technicalFailures?.length) return;
  const { compareSpill } = await import("../dist/modules/world/sceneSpill.js");
  // A new revision needs its own evidence. Never carry the parent's playthrough forward.
  const draft = await call(
    "world.critic_refine",
    {
      review: { planId: review.planId, revision: review.revision, views: frames },
      autoLighting: true,
    },
    ["planId", "revision", "draftArchive", "changes", "impact"],
  );
  const selected = result.spill.filter(({ light }) =>
    draft.changes.some(
      (change) =>
        change.site === light.site && change.at?.x === light.x && change.at?.y === light.y,
    ),
  );
  const impact = draft.impact;
  if (
    !selected.length ||
    selected.length !== draft.changes.length ||
    impact.unrequested.length ||
    impact.surface.length ||
    impact.materials.texels ||
    impact.regions.length !== selected.length ||
    impact.regions.some((r) => !r.requested || r.added || r.removed !== 1)
  )
    throw Error("WORLD_SPILL_TRIAL_SCOPE");
  await finishWorker("BeforeTrialDiagnostics.json");
  const hits = selected.flatMap((s) => s.hits);
  const views = [];
  for (const id of new Set(hits.map((h) => h.view))) {
    const { camera } = audit.requiredViews.find((v) => v.id === id);
    views.push(
      await take(id, camera, folder, id + "-trial", true, draft.draftArchive, draft.revision),
    );
  }
  const check = await call(
    "world.critic",
    { planId: draft.planId, revision: draft.revision, views },
    ["viewReview", "spill", "technicalFailures", "report", "status", "pendingEvidence"],
  );
  const comparisons = [];
  const actual = async (ref) =>
    JSON.parse(await fs.readFile(path.join(root, ref.receipt), "utf8")).result.terrainCamera.actual;
  for (const hit of hits) {
    const ref = views.find((v) => v.id === hit.view);
    const before = frames.find((v) => v.id === hit.view);
    const bytes = await fs.readFile(path.join(root, ref.photo));
    const match = check.viewReview?.verified.find((v) => v.id === hit.view);
    if (
      !match ||
      digest(bytes) !== match.sha256 ||
      JSON.stringify(await actual(before)) !== JSON.stringify(await actual(ref))
    )
      throw Error("WORLD_SPILL_TRIAL_CAMERA " + hit.view);
    comparisons.push({ ...(await compareSpill(hit, bytes)), sha256: match.sha256 });
  }
  const improved =
    !check.technicalFailures.length &&
    !check.spill.length &&
    !check.viewReview.repairs.length &&
    comparisons.every((c) => c.improved);
  await fs.writeFile(
    path.join(folder, "GlareTrial.json"),
    JSON.stringify({ draft, check, comparisons, improved, release: false }, null, 2),
  );
}
async function runSquad(planId, revision) {
  const runner = spawn(
    process.execPath,
    [fileURLToPath(new URL("./world-playthrough.mjs", import.meta.url)), root, planId, revision],
    { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] },
  );
  let output = "";
  runner.stdout.setEncoding("utf8");
  runner.stdout.on("data", (chunk) => (output += chunk));
  await new Promise((resolve, reject) => {
    runner.on("error", reject);
    runner.on("close", (code) =>
      code === 0 ? resolve() : reject(Error("WORLD_PLAYTHROUGH_FAILED " + output.slice(0, 512))),
    );
  });
  const dir = path.relative(root, output.split(/\r?\n/)[0]);
  if (!/^playthrough-[A-Za-z0-9_-]+$/.test(dir)) throw Error("WORLD_PLAYTHROUGH_OUTPUT");
  return dir;
}
async function captureManifest({ planId, revision, review }) {
  const verified = await call("world.verify", { planId, revision }, [
    "verifiedArchiveHash",
    "archive",
    "architecture",
    "scope",
  ]);
  if (
    !verified.verifiedArchiveHash ||
    verified.scope === "layout" ||
    !verified.architecture?.auditSha256
  )
    throw Error("WORLD_FULL_AUDIT_REQUIRED");
  const bytes = await fs.readFile(path.resolve(root, verified.architecture.audit));
  if (digest(bytes) !== verified.architecture.auditSha256) throw Error("WORLD_AUDIT_CHANGED");
  const audit = JSON.parse(bytes);
  if (audit.archiveSha256 !== revision || !audit.requiredViews?.length)
    throw Error("WORLD_NO_REQUIRED_VIEWS");
  review = { planId, revision, ...review };
  if (savedGame)
    review.gameReport = ".sc2mcp-output/project-tests/" + savedGame.slice(9) + "/result.json";
  if (savedRun || play) {
    const dir = savedRun ? savedRun.slice(6) : await runSquad(planId, revision);
    review.playthrough = dir + "/Run.json";
    const result = await call("world.critic", review, [
      "playthrough",
      "pendingEvidence",
      "technicalFailures",
      "report",
      "status",
    ]);
    await fs.writeFile(path.join(folder, "Playthrough.json"), JSON.stringify({...result,evidence:review.playthrough}, null, 2));
    if (!result.playthrough || result.technicalFailures?.length)
      throw Error("WORLD_PLAYTHROUGH_NOT_VERIFIED");
  }
  if (editorViews) {
    try {
      await inspectEditor(verified, audit, review ?? { planId, revision });
      await inspectDiagnostics("EditorDiagnostics.json");
    } finally {
      if (requestedEditor) await call("editor.stop", {}, ["stopped"]);
    }
  }
  if (requested) {
    courtReview = await inspectCourts({
      root,folder,planId,revision,archive:verified.archive,gameBuild,audit,requested
    },call,waitForJob);
  }
  if (!flags.includes("--views")) return verified.archive;
  const results = [];
  const pending = audit.requiredViews.map((request) => ({
    request,
    camera: { x: request.camera.x, y: request.camera.y, pitch: 55, yaw: 0, distance: 28 },
  }));
  let previous = prior
    ? path.join(root, ".sc2mcp-output", "project-tests", prior.slice(8), "result.json")
    : null;
  while (pending.length) {
    const batch = pending.splice(0, 8);
    const views = batch.map(({ request, camera }) => ({ id: request.id, camera }));
    let report = previous;
    if (!report) {
      const manifest = { version: 1, map: verified.archive, game: { views } };
      const suite = await call("project.test.plan", { manifest }, [
        "planId",
        "sourceSha256",
        "ready",
        "issues",
      ]);
      if (!suite.ready || suite.sourceSha256 !== revision)
        throw Error("WORLD_VIEW_PLAN_NOT_READY " + JSON.stringify(suite));
      const initial = await call("project.test.run", { planId: suite.planId }, ["jobId", "state"]);
      const job = await waitForJob(initial);
      if (job.state !== "completed") throw Error("WORLD_VIEW_JOB_FAILED " + job.report);
      report = job.report;
    }
    previous = null;
    const data = JSON.parse(await fs.readFile(report, "utf8"));
    if (
      data.state !== "completed" ||
      data.sourceSha256 !== revision ||
      !["game.cleanup", "source.unchanged", "artifact.unchanged"].every((id) =>
        data.checks.some((c) => c.id === id && c.status === "passed"),
      ) ||
      data.checks.some((c) => c.status === "failed" && !c.id.startsWith("view:"))
    )
      throw Error("WORLD_VIEW_UNVERIFIED_JOB");
    for (const { request, camera, adjustment } of batch) {
      const check = data.checks.find((c) => c.id === "view:" + request.id);
      const frame = check?.evidence,
        observed = frame?.observed;
      const keys = ["pitch", "yaw", "distance"];
      if (
        !observed ||
        frame.includeUI !== false ||
        ![...keys, "x", "y"].every((k) => Math.abs(frame.requested[k] - camera[k]) <= 0.01) ||
        !keys.every((k) => Math.abs(observed[k] - camera[k]) <= 0.5)
      )
        throw Error("WORLD_CAMERA_MISMATCH " + request.id);
      const delta = Math.hypot(observed.target.x - camera.x, observed.target.y - camera.y);
      // A completed, clamped camera reports the actual reachable target. One adjusted request
      // is allowed. The original requirement stays unverified and is never substituted in Editor.
      if (
        check.status === "failed" &&
        !adjustment &&
        delta > 0.5 &&
        delta <= 6 &&
        check.reason?.includes("camera did not reach")
      ) {
        pending.push({
          request,
          camera: { ...camera, x: observed.target.x, y: observed.target.y },
          adjustment: { delta, report },
        });
        continue;
      }
      if (
        check.status !== "passed" ||
        !(delta <= 0.5) ||
        digest(await fs.readFile(frame.file)) !== frame.sha256
      )
        throw Error("WORLD_CAMERA_MISMATCH " + request.id);
      results.push({
        request,
        report,
        frame,
        adjustment,
        exactTarget: !adjustment,
        phaseConfirmed: request.phase === "initial" ? "initial snapshot" : "unknown",
      });
    }
    await fs.writeFile(
      path.join(folder, "GameplayViews.json"),
      JSON.stringify({ revision, expected: audit.requiredViews.length, results }, null, 2),
    );
  }
  return verified.archive;
}
async function inspect(current, reports) {
  const { planId, revision } = current;
  const run = flags.includes("--game");
  if (reports) {
    const files = reports.map((job) => ".sc2mcp-output/project-tests/" + job + "/result.json");
    if (gameBuild) {
      for (const name of files) {
        const saved = JSON.parse(await fs.readFile(path.join(root,name),"utf8"));
        const checks = saved.checks.filter(c => c.id === "game.build");
        if (checks.length !== 1 || checks[0].status !== "passed" ||
            checks[0].evidence?.observed !== gameBuild) throw Error("WORLD_RESUME_GAME_BUILD");
      }
    }
    return evaluate(
      { planId, revision, gameReport: files[0], repeatGameReport: files[1] },
      { reused: reports },
    );
  }
  const result = await call(
    "world.verify",
    { planId, revision, game: run, run, gameBuild, cameraReview },
    run ? ["job", "suite", "probe"] : ["verifiedArchiveHash"],
  );
  if (!run) {
    if (!result.verifiedArchiveHash) throw Error("WORLD_ARCHIVE_UNVERIFIED");
    return { technical: "static" };
  }
  if (!result.job?.jobId)
    throw Error("WORLD_TEST_NOT_READY: " + JSON.stringify(result.suite?.issues));
  const job = await waitForJob(result.job);
  const state = job.state;
  if (state !== "completed" || job.outcome !== "passed") return { technical: "failed", job };
  const gameReport = path.relative(root, job.report).replaceAll("\\", "/");
  const review = { planId, revision, gameReport };
  if (repeat) {
    const another = await call("world.verify", { planId, revision, game: true, run: true, gameBuild, cameraReview }, [
      "job",
    ]);
    if (!another.job?.jobId) throw Error("WORLD_REPEAT_NOT_READY");
    const again = await waitForJob(another.job);
    if (again.state !== "completed" || again.outcome !== "passed")
      return { technical: "failed", job, again };
    review.repeatGameReport = path.relative(root, again.report).replaceAll("\\", "/");
  }
  return evaluate(review, job);
}
async function evaluate(review, job) {
  const critique = await call("world.critic", review, [
    "technicalFailures",
    "gameplay",
    "status",
    "report",
    "viewReview",
  ]);
  if (
    critique.technicalFailures?.length ||
    !critique.gameplay?.views.length ||
    (repeat && !critique.gameplay.repeat)
  )
    return { technical: "failed", job, critique };
  const views = critique.gameplay.views;
  return {
    technical: cameraReview?"camera":"game",
    review,
    job,
    critique,
    minimum: critique.gameplay.repeat?.lower,
    deficit:
      critique.gameplay.repeat?.upper ??
      views.reduce(
        (sum, v) =>
          sum +
          Math.max(0, 32 - v.median) +
          (v.findings.includes("little_spatial_detail_variation") ? 1 : 0),
        0,
      ),
  };
}
let best,
  completed = false,
  stop = "budget";
try {
  if (!JSON.parse((await lines.next()).value).ready) throw Error("MCP_NOT_READY");
  if (flags.includes("--existing")) {
    const archive = await captureManifest({ planId: file, revision: seedText });
    stop = requested ? "courts_"+courtReview.player : "views_only";
    console.log(JSON.stringify({ folder, archive, revision: seedText, stop, art: "needs_review" }));
  } else {
    let current;
    if (resume) {
      const start = await call("world.verify", { planId: file, revision: seedText }, [
        "verifiedArchiveHash",
        "archive",
        "scope",
      ]);
      if (!start.verifiedArchiveHash || !start.archive || (start.scope ?? "full") !== "full")
        throw Error("WORLD_RESUME_FULL_BUILD_REQUIRED");
      current = { archive: start.archive, planId: file, revision: seedText };
    } else {
      const design = reframe ? await framingInput(root,file) : undefined;
      const plan = await call(
        "world.plan_campaign",
        { ...(reframe ? {design} : {file}), seed: Number(seedText), views: true },
        ["planId", "composition", "levels"],
      );
      current = await buildConcept(plan, flags.includes("--layout") ? "layout" : "full", call, buildAttempts);
      if (reframe) {
        framing = await repairFraming(root,design,Number(seedText),current,call,buildAttempts);
        if (framing.adopt) current=framing.built;
      }
    }
    let stale = 0;
    for (let iteration = 0; iteration <= budget; iteration++) {
      if (history.some((previous) => previous.planId === current.planId)) {
        stop = "repeated_plan";
        break;
      }
      const observed = await inspect(current, iteration === 0 ? resume : undefined);
      const item = { ...current, ...observed };
      history.push(item);
      await fs.writeFile(
        path.join(folder, "Iteration" + iteration + ".json"),
        JSON.stringify(item, null, 2),
      );
      if (observed.technical === "failed") {
        stop = "technical_failure";
        break;
      }
      if (
        best &&
        JSON.stringify(
          best.critique.gameplay.views.map((v) => [v.site, v.camera, v.width, v.height]),
        ) !==
          JSON.stringify(
            item.critique.gameplay.views.map((v) => [v.site, v.camera, v.width, v.height]),
          )
      ) {
        stop = "camera_changed";
        break;
      }
      let invisible = false;
      if (repeat && iteration) {
        item.visibility = await visibleRepair(root, repairParent(history, iteration), item);
        await fs.writeFile(
          path.join(folder, "Visibility" + iteration + ".json"),
          JSON.stringify(item.visibility, null, 2),
        );
        if (item.visibility.sites.some((v) => v.target && v.target.changed === 0)) {
          if (!onlySurfaceTrial(item)) {
            stop = "unconfirmed_target_sector";
            break;
          }
          invisible = true;
        }
      }
      // A local surface edit must not further darken a known dim approach,
      // even when bright areas elsewhere keep the camera median unchanged.
      let regression = !!item.visibility?.sites.some(v => v.darkenedGround);
      if (regression && !onlySurfaceTrial(item)) {
        stop = "darker_ground";
        break;
      }
      if (best && item.technical !== "static") {
        if(item.changes?.some(c=>/^Hold[0-9]+G[01]$/.test(c.id)) && !holdTrialPassed(repairParent(history,iteration),item)){
          if(!onlySurfaceTrial(item)){
            stop="unconfirmed_hold_boundary";
            break;
          }
          regression=true;
        }
        item.comparison = {
          baseline: best.revision,
          sites: compareSiteEvidence(best.critique.gameplay, item.critique.gameplay),
        };
        if (item.comparison.sites.some((v) => v.regressed)) {
          if (!onlySurfaceTrial(item)) {
            stop = "site_regression";
            break;
          }
          regression = true;
        }
      }
      if (!best || (!regression && !invisible && item.deficit < (best.minimum ?? best.deficit))) {
        best = item;
        stale = 0;
      } else stale++;
      const branch = onlySurfaceTrial(item) && best !== item;
      const parent = branch ? best : item;
      if (!parent.review || !parent.deficit) {
        stop = observed.review ? "no_targeted_deficits" : "static_only";
        break;
      }
      if (
        repeat &&
        !parent.critique.gameplay.repeat.stable.some(
          (v) => v.confirmedHold || v.repair || v.findings.includes("little_spatial_detail_variation"),
        )
      ) {
        stop = "inconsistent_findings";
        break;
      }
      // Initial views can be under fog. Only compare visible objective rings
      // in this mode. Never drive global exposure from unvisited ground.
      if(cameraReview && !parent.critique.gameplay.repeat.stable.some(v=>v.confirmedHold)){
        stop="camera_review_complete";
        break;
      }
      if (stale >= 2 || iteration === budget) {
        stop = stale >= 2 ? "no_improvement" : "budget";
        break;
      }
      let next, lightingOnly;
      try {
        const retryHold=branch&&item.changes.every(c=>/^Hold[0-9]+G0$/.test(c.id));
        next = await tryRepair(parent, branch&&!retryHold, async (args) => {
          if(retryHold)args.previousSurface=item.review;
          if (resume && iteration === 0 && args.autoComposition && !branch) {
            Object.assign(args, await previousRepairReviews(root,parent));
          }
          lightingOnly = !!args.autoLighting;
          return call("world.critic_refine", args, [
            "planId",
            "revision",
            "draftArchive",
            "changes",
            "impact",
            "reductions",
            "missionProof",
            "previousSurfaceDecision",
            "previousDressingDecisions",
          ]);
        });
      } catch (e) {
        if (!String(e).includes("WORLD_REPAIR_NO_NEW_CHANGE")) throw e;
        stop = "no_safe_change";
        break;
      }
      if (!next.impact || next.impact.unrequested.length) {
        item.rejectedRepair = next;
        stop = next.impact ? "out_of_scope_placements" : "repair_scope_unverified";
        break;
      }
      if(cameraReview && !next.changes?.every(c=>/^Hold[0-9]+G[01]$/.test(c.id))){
        item.rejectedRepair=next;
        stop="no_safe_hold_change";
        break;
      }
      if (lightingOnly && !lightScopeMatches(next)) {
        item.rejectedRepair = next;
        stop = "lighting_changed_scene";
        break;
      }
      current = {
        parentRevision: parent.revision,
        missionProof:next.missionProof,
        previousSurfaceDecision:next.previousSurfaceDecision,
        previousDressingDecisions:next.previousDressingDecisions,
        archive: next.draftArchive,
        planId: next.planId,
        revision: next.revision,
        changes: next.changes,
        reductions: next.reductions,
        impact: next.impact,
      };
    }
    if (!best) throw Error("WORLD_NO_ACCEPTABLE_BUILD");
    const final = await call("world.verify", { planId: best.planId, revision: best.revision }, [
      "verifiedArchiveHash",
      "archive",
      ...(staged ? ["stage"] : []),
    ]);
    if (!final.verifiedArchiveHash || final.archive !== best.archive)
      throw Error("WORLD_FINAL_ARCHIVE_MISMATCH");
    if (staged) {
      if (final.stage?.planId !== best.planId || !final.stage.buildable)
        throw Error("WORLD_INVALID_FROZEN_PLAN");
      const audit = await inspectFrozenArchive(best, call, plannedSurveys.get(best.planId));
      await fs.writeFile(path.join(folder, "ArchiveReview.json"), JSON.stringify(audit, null, 2));
    }
    if (flags.includes("--views") || editorViews || play || requested) await captureManifest(best);
    completed = true;
    console.log(
      JSON.stringify({
        folder,
        archive: best.archive,
        revision: best.revision,
        courts: courtReview?.player,
        stop,
        art: "needs_review",
      }),
    );
  }
} catch (error) {
  stop = String(error);
  throw error;
} finally {
  client.stdin.end();
  const review = { history, buildAttempts, framing, courtReview, best: best?.planId, stop, art: "needs_review" };
  await fs.writeFile(path.join(folder, "Review.json"), JSON.stringify(review, null, 2));
  if (completed) await writeQuality(root, folder, review);
}
