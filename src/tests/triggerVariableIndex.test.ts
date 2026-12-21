import assert from "node:assert/strict";
import test from "node:test";
import { inspectGuiVariables } from "../modules/trigger/preparedXml.js";

test("variable lookups distinguish libraries and preserve reference order and first initializer", () => {
  const xml = `<TriggerData><Standard Id="A"/>
    <Element Type="Variable" Id="x"><Value Type="Param" Id="p" Library="B"/></Element>
    <Element Type="Param" Id="p"><Value>other</Value></Element>
    <Element Type="Trigger" Id="t"><Variable Type="Variable" Id="x"/></Element>
    <Library Id="B">
      <Element Type="Variable" Id="x"/>
      <Element Type="Param" Id="p"><Value>first</Value></Element>
      <Element Type="Param" Id="p"><Value>second</Value></Element>
      <Element Type="Structure" Id="s"><Variable Type="Variable" Id="x"/></Element>
      <Element Type="FunctionDef" Id="f"><Variable Type="Variable" Id="x" Library="A"/></Element>
    </Library></TriggerData>`;
  const [a] = inspectGuiVariables(xml, "A");
  const [b] = inspectGuiVariables(xml, "B");
  assert.deepEqual(a.ownerIds, ["t", "f"]);
  assert.equal(a.initialScalar, "first");
  assert.equal(a.scope, "local");
  assert.deepEqual(b.ownerIds, ["s"]);
  assert.equal(b.scope, "member");
  assert.deepEqual(inspectGuiVariables(xml), []);
});
