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

export default async function* auditSkips(events) {
  const unexpected = [];
  let count = 0;
  for await (const { type, data } of events) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    count++;
    if (!data.skip && !data.todo) continue;
    const variable = optional.get(data.name);
    if (
      data.todo ||
      !variable ||
      process.env[variable] ||
      process.env.SC2_MCP_REQUIRE_ALL === "1"
    ) {
      unexpected.push(data.name);
    }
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
