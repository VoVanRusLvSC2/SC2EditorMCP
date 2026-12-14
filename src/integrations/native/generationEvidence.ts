import path from "node:path";
import {promises as fs} from "node:fs";
import {createHash} from "node:crypto";

type Source = {absolute:string;sha256:string};
const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");

export async function generationEvidence(
  args:Record<string,unknown>, sources:Map<string,Source>, value:Record<string,unknown>,
  workerDirectory:()=>string, readWorkerArtifact:(file:string,limit:number)=>Promise<Buffer>
){
      if(value.nativeGenerationVerified===true&&value.nativeCompilePassed===true&&value.originalGenerator===true&&value.replacementEmitterUsed===false&&(args.scope===undefined||args.scope==='mapRoot')&&!sources.has('trigger_strings')&&!sources.has('game_strings')){
                const template=sources.get('template'),xmlSha256=typeof args.triggers_xml==='string'?hash(Buffer.from(args.triggers_xml)):sources.get('triggers_file')?.sha256;
        if(template&&xmlSha256&&typeof value.output==='string'){
          const real=await fs.realpath(value.output),root=await fs.realpath(workerDirectory()),relative=path.relative(root,real);
          if(path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep)||!/\.galaxy$/i.test(real))throw Error('NATIVE_GUI_OUTPUT_OUTSIDE_WORKER');
          const bytes=await readWorkerArtifact(real,16*1024*1024);if(hash(bytes)!==value.sourceSha256||bytes.length!==value.sourceBytes)throw Error('NATIVE_GUI_OUTPUT_IDENTITY');
          return {xmlSha256,template,output:{absolute:real,sha256:hash(bytes)}};
        }
      }
}
