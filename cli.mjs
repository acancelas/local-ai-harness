import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { realpath,stat } from "node:fs/promises";
import { home,readState,mutate,registerModel,selectModel,removeModel,registerModule,unregisterModule,selectHomeModule } from "./lib/state.mjs";
import { runtimeOrigin,readKey } from "./lib/runtime.mjs";
import { assert } from "./lib/contracts.mjs";

const help=()=>console.log([
 "Local AI — API 0.2.0 · commands (run from harness checkout)",
 "  node cli.mjs init",
 "  node cli.mjs status",
 "  node cli.mjs model add --id ID --file PATH --sha256 HASH [--served-id ID]",
 "  node cli.mjs model use --id ID",
 "  node cli.mjs model remove --id ID",
 "  node cli.mjs runtime managed --executable PATH [--port 8081] [--context 4096]",
 "  node cli.mjs runtime attached --origin http://127.0.0.1:8081 --key-file PATH",
 "  node cli.mjs runtime disabled",
 "  node cli.mjs module install --path PATH --trust [--home]",
 "  node cli.mjs module home --id ID",
 "  node cli.mjs module home --clear",
 "  node cli.mjs module remove --id ID",
 "  node server.mjs",
 "Models are referenced in place, never copied or automatically downloaded. Stop/restart the harness after changing model/runtime. Module changes are live. Only register reviewed modules."
].join("\n"));
async function main(){
 const [category,action,...args]=process.argv.slice(2);
 if(!category||category==="help"||category==="--help"){help();return;}
 if(category==="init"){await mutate(()=>{});console.log("Initialised "+home());return;}
 if(category==="status"){const x=await readState();console.log(JSON.stringify({activeModel:x.activeModel,models:x.models.map(m=>({id:m.id,bytes:m.bytes,sha256:m.sha256})),runtime:x.runtime.mode,homeModule:x.homeModule??null,modules:x.modules.map(e=>e.manifest)},null,2));return;}
 const {values:v}=parseArgs({args,options:{id:{type:"string"},file:{type:"string"},sha256:{type:"string"},"served-id":{type:"string"},executable:{type:"string"},port:{type:"string"},origin:{type:"string"},"key-file":{type:"string"},path:{type:"string"},trust:{type:"boolean"},home:{type:"boolean"},clear:{type:"boolean"},context:{type:"string"}},strict:true});
 await mutate(async x=>{
  if(category==="model"&&action==="add")await registerModel(x,{modelId:v.id,file:v.file,digest:v.sha256,servedId:v["served-id"]});
  else if(category==="model"&&action==="use")selectModel(x,v.id);
  else if(category==="model"&&action==="remove")removeModel(x,v.id);
  else if(category==="runtime"&&action==="disabled")x.runtime={mode:"disabled"};
  else if(category==="runtime"&&action==="managed"){
   assert(typeof v.executable==="string","EXECUTABLE_REQUIRED");const executable=await realpath(resolve(v.executable));assert((await stat(executable)).isFile(),"EXECUTABLE_REQUIRED");const port=Number(v.port||8081);assert(Number.isInteger(port)&&port>1024&&port<65536&&port!==4178,"INVALID_PORT");const contextTokens=Number(v.context||4096);assert(Number.isInteger(contextTokens)&&contextTokens>=512&&contextTokens<=32768,"INVALID_CONTEXT");x.runtime={mode:"managed",executable,port,contextTokens};
  }else if(category==="runtime"&&action==="attached"){
   const origin=runtimeOrigin(v.origin,false).origin,keyFile=await realpath(resolve(v["key-file"]));await readKey(keyFile);x.runtime={mode:"attached",origin,keyFile};
  }else if(category==="module"&&action==="install"){assert(v.trust===true&&typeof v.path==="string","EXPLICIT_TRUST_AND_PATH_REQUIRED");const installed=await registerModule(x,v.path);if(v.home)selectHomeModule(x,installed.id);}
  else if(category==="module"&&action==="home"){assert((v.clear===true)!==Boolean(v.id),"CHOOSE_HOME_ID_OR_CLEAR");selectHomeModule(x,v.clear?null:v.id);}
  else if(category==="module"&&action==="remove")unregisterModule(x,v.id);
  else throw new Error("UNKNOWN_COMMAND");
 });
 console.log("Configuration updated. For model/runtime changes, restart the harness. No model or module source files were deleted.");
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
