import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { gameBody } from "../../integrations/game/actionEvents.js";
import type { GameResult } from "../../integrations/game/transport.js";
import type { TestCheck } from "./schemas.js";
import { inspectVictoryFrames } from "./visualVictory.js";

type Request = { text: string; timeout: number; required: boolean };
type Frame = { file:string; sha256:string };
type Call = (method:string,args:Record<string,unknown>)=>Promise<GameResult>;
const normalize = (text:string)=>text.replace(/<[^>]*>/g,"").trim().replace(/[!.]+$/,"").trim().toLowerCase();
const signature = Buffer.from([137,80,78,71,13,10,26,10]);

export async function resultCapture(directory:string, name:"ResultBefore"|"ResultAfter", call:Call):Promise<Frame|undefined>{
  const result=await call("game.capture",{include_ui:true});
  const png=result.content.find(row=>row.type==="image");
  if(result.isError||gameBody(result).status!=="ok"||png?.type!=="image"||png.mimeType!=="image/png")return;
  const bytes=Buffer.from(png.data,"base64");
  if(bytes.length>6*1024*1024||!bytes.subarray(0,8).equals(signature))return;
  const file=path.join(directory,name+".png");
  await writeFile(file,bytes);
  return {file,sha256:createHash("sha256").update(bytes).digest("hex")};
}

export async function observeResultScreen(
  directory:string, request:Request, call:Call, checkCancel:()=>void, before?:Frame,
):Promise<TestCheck>{
  const id="game.result_screen",required=request.required,expected=normalize(request.text);
  const deadline=Date.now()+request.timeout*1000;
  let nativePath:string|undefined, nativeError:string|undefined;
  do {
    checkCancel();
    try {
      const response=await call("game.ui.inspect",{scope:"native",text:expected,visible_only:true,limit:32});
      const state=gameBody(response);
      if(!response.isError&&state.status==="ok"&&state.backend==="native"&&state.snapshotConsistent===true&&state.truncated===false&&Array.isArray(state.controls)){
        const controls=state.controls.filter((row:{visible?:boolean;path?:string;text?:string})=>
          row.visible===true&&typeof row.path==="string"&&/game.?over|victory|defeat|results?/i.test(row.path)&&
          typeof row.text==="string"&&normalize(row.text)===expected);
        if(controls.length===1){nativePath=controls[0].path;break;}
      }
    } catch (error) {
      nativeError=String(error).slice(0,512);
      break;
    }
    if(Date.now()<deadline)await delay(Math.min(500,deadline-Date.now()));
  } while(Date.now()<deadline);
  checkCancel();
  let after:Frame|undefined, captureError:string|undefined;
  try { after=await resultCapture(directory,"ResultAfter",call); }
  catch(error) { captureError=String(error).slice(0,512); }
  const evidence:Record<string,unknown>={expected:request.text,before,after,nativePath,nativeError,captureError};
  if(nativePath)return {id,required,status:"passed",evidence:{...evidence,method:"native UI"}};
  if(before&&after){
    try {
      const visual=await inspectVictoryFrames(directory,request.text,before,after);
      if(visual){
        const receipt=path.join(directory,"ResultScreenOCR.json");
        await writeFile(receipt,JSON.stringify(visual,null,2)+"\n");
        evidence.visualReceipt=receipt;
        if(visual.confirmed)return {id,required,status:"passed",evidence:{...evidence,method:visual.method}};
      }
    } catch (error) {
      evidence.visualError=String(error).slice(0,512);
    }
  }
  return {id,required,status:"inconclusive",reason:"Result title was not confirmed by native UI or the paired frames",evidence};
}
