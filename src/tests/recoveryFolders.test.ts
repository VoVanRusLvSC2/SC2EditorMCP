import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { nativeLabels } from "../modules/trigger/defaultLabels.js";
import { organizeTriggerXml, ensureTriggerFolder } from "../modules/trigger/organization.js";
import { declareFunctions } from "../modules/trigger/functions.js";
import { readTriggerXml } from "../modules/trigger/preparedXml.js";
import { resolveFolderAssignments, assignmentSchema } from "../modules/triggerRecovery/folders.js";
import { StringTableDocument } from "../modules/text/stringTable.js";

const xml = `<TriggerData>
  <Element Type="Trigger" Id="A"><Identifier>Opening</Identifier></Element>
  <Element Type="FunctionDef" Id="B"><Identifier>Opening</Identifier></Element>
  <Library Id="Z"><Element Type="Trigger" Id="A"><Identifier>Opening</Identifier></Element></Library>
</TriggerData>`;
const labels = new StringTableDocument(
  "Trigger/Name/A=Opening\nTrigger/Name/lib_Z_A=Library title\n",
);
const row = (name: string, library = "", type = "Trigger") =>
  assignmentSchema.parse({ name, library, type, folder: "MAIN/BRIEFING" });

test("recovery resolves ID, identifier and localized aliases in scope and preserves request order", () => {
  const groups = resolveFolderAssignments(xml, readTriggerXml(xml), labels, [
    row("Library title", "Z"),
    row("Opening", "", "FunctionDef"),
    row("Opening"),
  ]);
  assert.deepEqual([...groups.keys()], ["Z", ""]);
  assert.deepEqual(
    groups.get("")?.map((r) => [r.type, r.id]),
    [
      ["FunctionDef", "B"],
      ["Trigger", "A"],
    ],
  );
  assert.equal(groups.get("Z")?.[0].id, "A");
});

test("ambiguous elements, missing labels and two aliases for one owner are rejected", () => {
  const parse = (source: string, names: string[]) =>
    resolveFolderAssignments(
      source,
      readTriggerXml(source),
      labels,
      names.map((name) => row(name)),
    );
  assert.throws(() => parse(xml, ["A", "Opening"]), /OWNER_DUPLICATE/);
  assert.throws(() => parse(xml, ["Missing"]), /OWNER_UNRESOLVED/);
  const duplicate = xml.replace(
    "</TriggerData>",
    '<Element Type="Trigger" Id="Opening"/></TriggerData>',
  );
  assert.throws(() => parse(duplicate, ["Opening"]), /OWNER_UNRESOLVED/);
});

test("default labels match the bundled native registry", async () => {
  const file = new URL("../../generated/trigger-authoring-registry.json", import.meta.url);
  const registry = JSON.parse(await readFile(file, "utf8"));
  for (const [name, id] of Object.entries(nativeLabels)) {
    const label = registry.labels.find((row: { id: string }) => row.id === id);
    assert.equal(label.library, "Ntve");
    assert.equal(label.names.enUS, name);
  }
});

test("recovery labels folders and custom definitions once and preserves explicit labels", () => {
  const original = '<Label Type="Label" Library="Ntve" Id="00000025"/>';
  const call = '<Element Type="FunctionCall" Id="A"><FunctionDef Type="FunctionDef" Id="B"/></Element>';
  const source = `<TriggerData><Root><Item Type="FunctionDef" Id="B"/><Item Type="FunctionDef" Id="C"/></Root>
    <Element Type="FunctionDef" Id="B"><Identifier>Signal</Identifier><FlagAction/></Element>
    <Element Type="FunctionDef" Id="C">${original}<FlagAction/></Element>${call}</TriggerData>`;
  const args = {
    folders: ["OBJECTIVE/EAST FACTORY"],
    assignments: ["B", "C"].map(id => ({ type: "FunctionDef" as const, id, folder: "FUNCTIONS/RADIO" })),
  };
  const result = organizeTriggerXml(source, args);
  assert.equal(result.xml.split('Library="Ntve" Id="00000026"').length - 1, 2);
  assert.equal(result.xml.split('Library="Ntve" Id="00000035"').length - 1, 2);
  assert.ok(result.xml.includes(original));
  assert.ok(result.xml.includes(call));
  assert.equal(organizeTriggerXml(result.xml, args).xml, result.xml);
});

test("typed folder and function creation use native roles without a recovery pass", () => {
  let index = 0;
  const allocate = () => String(++index).padStart(8, "0");
  const folder = ensureTriggerFolder("<TriggerData><Root/></TriggerData>", "", "MAIN/MISSION STATE", allocate);
  assert.match(folder.xml, /<Identifier>MISSION STATE<\/Identifier><Label Type="Label" Library="Ntve" Id="CE915C5A"\/>/);
  const declared = declareFunctions(folder.xml, [{ name: "Send", kind: "Action", calls: [] }], "", allocate);
  assert.match(declared.xml, /<Identifier>Send<\/Identifier><Label Type="Label" Library="Ntve" Id="00000018"\/>/);
});
