import test from "node:test";
import assert from "node:assert/strict";
import {
  createTriggerLibrary,
  triggerLibrarySignature,
} from "../modules/editorLive/triggerLibrary.js";

test("native libraries accept only the generated implicit argument of a typed custom event", () => {
  const xml = `<TriggerData><Root/>
    <Element Type="FunctionDef" Id="00000100"><FlagEvent/><FunctionCall Type="FunctionCall" Id="00000101"/></Element>
    <Element Type="FunctionCall" Id="00000101"><FunctionDef Type="FunctionDef" Id="00000102"/><Parameter Type="Param" Id="00000103"/></Element>
    <Element Type="FunctionDef" Id="00000102"><Identifier>TriggerAddEventTimePeriodic</Identifier>
      <FlagNative/><FlagAction/><FlagHidden/><FlagNoScriptPrefix/>
      <Parameter Type="ParamDef" Id="00000104"/><Section>SC2MCPEventRegistration</Section>
    </Element>
    <Element Type="Param" Id="00000103"><CustomType Type="trigger"/><ScriptCode>t</ScriptCode><ParameterDef Type="ParamDef" Id="00000104"/></Element>
    <Element Type="ParamDef" Id="00000104"><Identifier>mcpTrigger</Identifier><ParameterType><Type Value="trigger"/></ParameterType></Element>
    </TriggerData>`;
  const library = createTriggerLibrary(xml, "", "Typed Event");
  assert.match(library, /<ScriptCode>t<\/ScriptCode>/);
  assert.match(library, /<Root><Item Type="FunctionDef" Id="00000102"\/><\/Root>/);
  assert.doesNotMatch(library, /SC2MCPEventRegistration/);
  for (const altered of [xml.replace("<FlagEvent/>", "<FlagAction/>"),
    xml.replace(">t</ScriptCode>", ">t; x()</ScriptCode>"),
    xml.replace("TriggerAddEventTimePeriodic", "PlayerModifyPropertyInt"),
    xml.replace('Id="00000103"/></Element>', 'Id="00000103"/><Parameter Type="Param" Id="00000103"/></Element>')])
    assert.throws(() => createTriggerLibrary(altered, "", "Typed Event"), /SELF_CONTAINED_GUI_REQUIRED/);
});

test("native export may omit a redundant GameType only when its owner establishes the same domain", () => {
  const variable =
    '<Element Type="Variable" Id="00000001"><VariableType><Type Value="gamelink"/><GameType Value="Effect"/></VariableType><Value Type="Param" Id="00000002"/></Element>';
  const param =
    '<Element Type="Param" Id="00000002"><ValueType Type="gamelink" GameType="Effect"/><Value>MyEffect</Value></Element>';
  const wrap = (s: string) => "<TriggerData><Root/>" + s + "</TriggerData>";
  assert.equal(
    triggerLibrarySignature(wrap(variable + param)),
    triggerLibrarySignature(wrap(variable + param.replace(' GameType="Effect"', ""))),
  );
  assert.notEqual(
    triggerLibrarySignature(wrap(variable + param)),
    triggerLibrarySignature(
      wrap(variable + param.replace(' GameType="Effect"', ' GameType="Unit"')),
    ),
  );
  assert.notEqual(
    triggerLibrarySignature(wrap(param)),
    triggerLibrarySignature(wrap(param.replace(' GameType="Effect"', ""))),
  );
  const native =
    '<Element Type="Param" Id="00000003"><ParameterDef Type="ParamDef" Library="Ntve" Id="EF0CF6FF"/><ValueType Type="gamelink" GameType="Unit"/><Value>Marauder</Value></Element>';
  assert.equal(
    triggerLibrarySignature(wrap(native)),
    triggerLibrarySignature(wrap(native.replace(' GameType="Unit"', ""))),
  );
  assert.notEqual(
    triggerLibrarySignature(wrap(native)),
    triggerLibrarySignature(wrap(native.replace(' GameType="Unit"', ' GameType="Effect"'))),
  );
});

const source =
  '<TriggerData><Root><Item Type="Category" Id="00000001"/></Root><Element Type="Category" Id="00000001"><Identifier>MAIN</Identifier><Item Type="Trigger" Id="00000002"/></Element><Element Type="Trigger" Id="00000002"><Identifier>Start</Identifier><Event Type="FunctionCall" Id="00000003"/></Element><Element Type="FunctionCall" Id="00000003"><FunctionDef Type="FunctionDef" Library="Ntve" Id="00000120"/></Element></TriggerData>';
test("native library transfer embeds exact names and retains the GUI reference graph", () => {
  const library = createTriggerLibrary(
    source,
    "Category/Name/00000001=Main & setup\nTrigger/Name/00000002=Initialize\n",
    "Live <system>",
  );
  assert.match(library, /<Name>Live &lt;system&gt;<\/Name>/);
  assert.match(library, /<Name>Main &amp; setup<\/Name>/);
  assert.match(library, /<Name>Initialize<\/Name>/);
  assert.match(library, /Library="Ntve" Id="00000120"/);
  assert.equal(
    triggerLibrarySignature(library),
    triggerLibrarySignature(
      library.replaceAll("/><", "/>\r\n <").replaceAll("</Element><", "</Element>\r\n <"),
    ),
  );
  assert.notEqual(
    triggerLibrarySignature(library),
    triggerLibrarySignature(library.replace('Id="00000120"', 'Id="00000121"')),
  );
});
test("unsupported library scope, scripts and localization refuse rather than dropping content", () => {
  for (const graph of [
    source.replace('Library="Ntve"', 'Library="User"'),
    source.replace("<Root>", '<Library Id="Own"/><Root>'),
    source.replace("<Root>", "<ScriptCode>call();</ScriptCode><Root>"),
  ])
    assert.throws(() => createTriggerLibrary(graph, "", "System"), /SELF_CONTAINED_GUI_REQUIRED/);
  assert.throws(
    () => createTriggerLibrary(source, "Param/Value/00000001=Hello", "System"),
    /LOCALIZATION_UNSUPPORTED/,
  );
  assert.throws(
    () => createTriggerLibrary(source, "Trigger/Name/00000099=missing", "System"),
    /ORPHAN_LOCALIZATION/,
  );
});
test("native definition/metadata order is harmless while parameter order and literal whitespace stay significant", () => {
  const prefix = "<TriggerData><Name>System</Name><Root/>",
    suffix = "</TriggerData>";
  const action =
    '<Element Type="FunctionCall" Id="00000001"><Name></Name><Parameter Type="Param" Id="00000002"/><Parameter Type="Param" Id="00000003"/></Element>';
  const param =
    '<Element Type="Param" Id="00000002"><Name></Name><ValueType Type="string"/><Value> a </Value></Element>';
  const native = param.replace(
    '<ValueType Type="string"/><Value> a </Value>',
    '<Value> a </Value><ValueType Type="string"/>',
  );
  assert.equal(
    triggerLibrarySignature(prefix + action + param + suffix),
    triggerLibrarySignature(prefix + native + action + suffix),
  );
  assert.notEqual(
    triggerLibrarySignature(prefix + action + param + suffix),
    triggerLibrarySignature(prefix + action + param.replace("> a <", ">a<") + suffix),
  );
  assert.notEqual(
    triggerLibrarySignature(prefix + action + param + suffix),
    triggerLibrarySignature(
      prefix +
        action.replace(
          'Id="00000002"/><Parameter Type="Param" Id="00000003"',
          'Id="00000003"/><Parameter Type="Param" Id="00000002"',
        ) +
        param +
        suffix,
    ),
  );
});

test("native record member serialization retains the order of its base array indexes", () => {
  const first = '<Array Type="Param" Id="00000002"/>',
    second = '<Array Type="Param" Id="00000003"/>',
    member = '<StructMember Type="Param" Id="00000004"/>';
  const signature = (access: string) => triggerLibrarySignature(
    `<TriggerData><Root/><Element Type="Param" Id="00000001"><Variable Type="Variable" Id="00000005"/>${access}</Element></TriggerData>`,
  );
  assert.equal(signature(first + second + member), signature(member + first + second));
  assert.notEqual(signature(first + second + member), signature(member + second + first));
  assert.notEqual(signature(first + second + member), signature(member.replace("00000004", "00000006") + first + second));
});
