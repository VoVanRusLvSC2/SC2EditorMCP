import assert from "node:assert/strict";
import test from "node:test";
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
