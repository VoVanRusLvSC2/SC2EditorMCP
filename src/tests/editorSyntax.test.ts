import test from "node:test";
import assert from "node:assert/strict";
import {editorSyntax} from "../modules/script/editorSyntax.js";
const wrap=(body:string)=>'<TriggerData>\n  <Element Type="CustomScript" Id="00000001">\n    <ScriptCode>'+body+'</ScriptCode>\n  </Element>\n</TriggerData>';
test("SC2 rejects inline and underindented XML even with a valid standalone file",()=>{
  for(const body of ["const int n = 1;","\nconst int n = 1;\n    "]) {
    const r=editorSyntax(new Map([["OK.galaxy","int n;"]]),wrap(body));
    assert.ok(r.diagnostics.some(x=>x.code==="SC2_BLOCK_INDENT"&&x.severity==="error"));
  }
});
test("Editor block readback preserves Unicode comments and XML entities",()=>{
  const r=editorSyntax(new Map(),wrap("\r\n        // Мир\r\n        bool f(){ return 1 &lt; 2; }\r\n    "));
  assert.equal(r.blocks,1); assert.deepEqual(r.diagnostics,[]);
});
test("Talv detects a damaged declaration with the pinned compiler",()=>{
  const r=editorSyntax(new Map(),wrap("\n        t int n = 1;\n    "));
  assert.notEqual(r.parser,"unavailable");
  assert.ok(r.diagnostics.some(x=>x.code==="TALV_SYNTAX"));
});
import {talvHighlight} from "../modules/script/editorSyntax.js";
test("Talv scopes page over a Russian comment and function without overlapping",()=>{
  const source="// Привет\nvoid UMS_OPEN() {}";
  const first=talvHighlight(source,0,2);
  assert.notEqual(first.engine,"unavailable");
  assert.match(first.tokens[0].scope,/comment/);
  const next=talvHighlight(source,first.nextOffset!,1);
  assert.match(next.tokens[0].scope,/function/);
  assert.equal(source.slice(next.tokens[0].start,next.tokens[0].end),"UMS_OPEN");
});
