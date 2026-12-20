import { createRequire } from "node:module";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { decodeXmlValue, scanXml } from "../../core/xmlScanner.js";
import type { Diagnostic } from "./document.js";

type Issue = Diagnostic & {file:string};
type Talv = { Parser: new () => {parseFile(file:string, source:string): {
  parseDiagnostics: {start:number; line:number; col:number; messageText:string}[]
}}};
// Only load a known parser from the host installation, never a project path.
function compilerDirectory() {
  try {
    const local=fileURLToPath(new URL("../../../node_modules/plaxtony/lib/src/compiler/",import.meta.url));
    createRequire(import.meta.url).resolve(join(local,"parser.js"));
    return local;
  } catch {
    // Older portable installs can still use the matching VS Code extension.
    return join(homedir(),".vscode","extensions","talv.sc2galaxy-1.10.5","node_modules","plaxtony","lib","src","compiler");
  }
}

function installedParser(): Talv | undefined {
  const file=join(compilerDirectory(),"parser.js");
  try { return createRequire(import.meta.url)(file) as Talv; }
  catch { return undefined; }
}

export function editorSyntax(sources: ReadonlyMap<string,string>, triggers:string) {
  const parser=installedParser();
  const diagnostics:Issue[]=[];
  let blocks=0;
  let parsed=0;
  function check(file:string,code:string,offset=0) {
    if (!parser) return;
    try {
      const result=new parser.Parser().parseFile(file,code);
      parsed++;
      for (const d of result.parseDiagnostics.slice(0,50)) {
        diagnostics.push({file,offset:offset+d.start,code:"TALV_SYNTAX",severity:d.messageText.startsWith("Local variables must be declared")?"warning":"error",
          message:"Talv "+(d.line+1)+":"+(d.col+1)+" "+d.messageText});
      }
    } catch {
      diagnostics.push({file,offset,code:"TALV_INCOMPLETE",severity:"warning",message:"Talv could not parse this source."});
    }
  }
  for(const [file,source] of sources) check(file,source);
  if (triggers) {
    const xml=scanXml(triggers);
    for(const d of xml.diagnostics) if(d.severity==="error")
      diagnostics.push({file:"Triggers",offset:d.offset,severity:"error",code:"TRIGGER_XML",message:d.message});
    for(const node of xml.nodes) {
      if ((node.tag!=="ScriptCode" && node.tag!=="Comment") || node.selfClosing) continue;
      const body=triggers.slice(node.startTagEnd,node.endTagStart);
      if(!body.trim()) continue;
      const lines=body.split(/\r?\n/);
      const closing=lines.at(-1)!;
      const indent=closing+"    ";
      const content=lines.slice(1,-1);
      const script=node.tag==="ScriptCode";
      if(lines.length<3 || lines[0].trim() || closing.trim() || content.some(s=>s.trim()&&!s.startsWith(indent))) {
        diagnostics.push({file:"Triggers",offset:node.start,code:"SC2_BLOCK_INDENT",severity:script?"error":"warning",
          message:node.tag+" must start on a new line. Indent each line four spaces beyond its closing tag or the Editor can strip text."});
        continue;
      }
      if (!script) continue;
      blocks++;
      // FunctionCall bodies may contain partial expressions. Only standalone
      // CustomScript definitions are complete Galaxy translation units.
      const parent=node.parentId===null?undefined:xml.nodes[node.parentId];
      if (parent?.attrs.Type==="CustomScript") {
        const code=content.map(v=>decodeXmlValue(v.slice(indent.length))).join("\n");
        check("Triggers#"+parent.attrs.Id,code,node.startTagEnd);
      }
    }
  }
  return {parser:parser?"Talv plaxtony 1.10.5":"unavailable",blocks,parsed,diagnostics};
}

type Scanner = {setText(text:string):void; scan():number; getTokenPos():number; getCurrentPos():number; getTokenText():string};
// Token offsets are UTF-16 code units, the same coordinate system as VS Code.
export function talvHighlight(source:string,offset:number,limit:number) {
  const tokens:{start:number;end:number;scope:string}[]=[];
  const base=compilerDirectory();
  const load=createRequire(import.meta.url);
  try {
    const scanner:Scanner=new (load(join(base,"scanner.js")).Scanner)();
    const kinds:Record<number,string>=load(join(base,"types.js")).SyntaxKind;
    scanner.setText(source);
    while(tokens.length<limit) {
      const kind=kinds[scanner.scan()];
      const start=scanner.getTokenPos(),end=scanner.getCurrentPos();
      if(kind==="EndOfFileToken" || end<=start) break;
      if(end<=offset) continue;
      const word=scanner.getTokenText();
      let scope="punctuation.galaxy";
      if(kind.includes("Comment")) scope="comment.line.double-slash.galaxy";
      else if(kind.includes("StringLiteral")) scope="string.quoted.double.galaxy";
      else if(kind==="NumericLiteral") scope="constant.numeric.galaxy";
      else if(/^(true|false|null)$/.test(word)) scope="constant.language.galaxy";
      else if(/^(if|else|for|while|return|break|continue|do)$/.test(word)) scope="keyword.control.galaxy";
      else if(kind.endsWith("Keyword")) scope="keyword.reserved.galaxy";
      else if(kind==="Identifier") scope=word.startsWith("c_")?"constant.other.variable.native.galaxy":
        /^\s*\(/.test(source.slice(end,end+64))?"entity.name.function.galaxy":"variable.other.galaxy";
      tokens.push({start,end,scope});
    }
    return {engine:"Talv plaxtony 1.10.5",tokens,nextOffset:tokens.length===limit?tokens.at(-1)?.end:null};
  } catch { return {engine:"unavailable",tokens:[],nextOffset:null}; }
}
