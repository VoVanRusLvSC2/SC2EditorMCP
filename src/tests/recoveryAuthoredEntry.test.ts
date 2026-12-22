import assert from "node:assert/strict";
import test from "node:test";
import { GalaxyDocument } from "../core/formats/galaxyDocument.js";
import {
  bindAuthoredEntry,
  projectAuthoredEntry,
} from "../modules/triggerRecovery/authoredEntry.js";

test("standalone initialization preserves declaration values, comments and executable body", () => {
  const source = "// InitMap\nint gv_proof=3; void InitMap () { gv_proof=7; }";
  const project = (text: string) => projectAuthoredEntry(new GalaxyDocument(text), text);
  assert.equal(project(source), source.replace("void InitMap", "void gf_StartupBody"));
  for (const prefix of [
    'include "Library"\n',
    "void InitLibs(){} ",
    "void gf_StartupBody(){} ",
    "void call(){InitMap();} ",
  ])
    assert.equal(project(prefix + source), undefined);
});

test("startup registration resolves one map action and avoids existing GUI identifiers", () => {
  const action =
    '<Element Type="FunctionDef" Id="A000000F"><Identifier>StartupBody</Identifier><FlagAction/></Element>';
  const xml =
    '<TriggerData><Root><Item Type="FunctionDef" Id="A000000F"/></Root>' +
    action +
    "</TriggerData>";
  const bound = bindAuthoredEntry(xml);
  assert.ok(bound.includes(action));
  assert.ok(bound.includes('<Item Type="CustomScript" Id="A0000010"/>'));
  assert.ok(bound.includes("<InitFunc>SC2MCPStart</InitFunc>"));
  assert.match(
    bound,
    /<ScriptCode>\n +void SC2MCPStart \(\) \{ gf_StartupBody\(\); \}\n +<\/ScriptCode>/,
  );
  for (const bad of [bound, xml.replace(action, action + action), xml.replace("<FlagAction/>", "")])
    assert.throws(() => bindAuthoredEntry(bad), /CALLBACK_UNRESOLVED/);
});
