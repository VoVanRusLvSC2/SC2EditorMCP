import process from "node:process";

// Only inputs that are private or not installed on the clean hosted runner.
// A configured dependency must never silently stop being exercised.
const optional = new Map([
  ["Data Helper exports mixed catalogs separately from saved sources", "SC2_DATA_HELPER_PROBE"],
  [
    "collection addition and selective removal use staged and saved Data Helper transactions",
    "SC2_DATA_HELPER_PROBE",
  ],
  [
    "configured Toolkit uses the MCP entry points, exact bindings and staged resources",
    "SC2_GALAXY_TOOLKIT_CONFIG",
  ],
  ["MCP restart acceptance on a private copy of Smash and Grab", "SC2_MISSION_ACCEPTANCE_SOURCE"],
]);

export function permittedSkip(data, env) {
  if (data.todo || env.SC2_MCP_REQUIRE_ALL === "1") return;
  const localTerrain =
    env.SC2_MCP_PUBLIC_OFFLINE === "1" &&
    data.skip === "requires local pinned ModKit terrain" &&
    /(?:^|[\\/])(?:modkitTerrain|terrainRampJoined)\.test\.js$/.test(data.file ?? "");
  const variable = localTerrain ? "SC2_MODKIT_HOME" : optional.get(data.name);
  if (variable && !env[variable]) return variable;
}

export default async function* auditSkips(events) {
  const unexpected = [];
  let count = 0;
  for await (const { type, data } of events) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    count++;
    if (!data.skip && !data.todo) continue;
    const variable = permittedSkip(data, process.env);
    if (!variable) unexpected.push(data.name);
    yield JSON.stringify({
      test: data.name,
      skip: data.skip,
      todo: data.todo,
      requires: variable,
    }) + "\n";
  }
  if (!count || unexpected.length) {
    yield "OFFLINE_COVERAGE_INCOMPLETE: " + JSON.stringify({ count, unexpected }) + "\n";
    process.exitCode = 1;
  }
}
