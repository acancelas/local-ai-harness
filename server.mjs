import http from "node:http";
import { randomBytes,timingSafeEqual } from "node:crypto";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";
import { totalmem,freemem,arch,platform,availableParallelism,cpus } from "node:os";
import { API_VERSION,PORT,MAX_BODY,assert,id,assetPath } from "./lib/contracts.mjs";
import { home,readState,configuration,moduleAsset,publicModules } from "./lib/state.mjs";
import { Runtime,readKey } from "./lib/runtime.mjs";
import { createWebConnector,parseWebOrigins } from "./lib/web-connector.mjs";

const MIME={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".webp":"image/webp"};
const PUBLIC_ERRORS=new Set(["INVALID_MESSAGES","INVALID_MESSAGE","INVALID_MESSAGE_LENGTH","INVALID_PARAMETERS","INVALID_ID","INVALID_SHA256","UNSUPPORTED_SCHEMA","INVALID_SCHEMA_PROPERTIES","INVALID_SCHEMA_REQUIRED","INVALID_SCHEMA_ITEMS","INVALID_SCHEMA_ADDITIONAL","INVALID_SCHEMA_BOUND","INVALID_SCHEMA_ENUM","INVALID_SCHEMA_CONST","INVALID_SCHEMA_PROPERTY","INVALID_SCHEMA_ANNOTATION","SCHEMA_TOO_LARGE","NO_ACTIVE_MODEL","MODEL_NOT_ACTIVE","MODEL_SHA_MISMATCH","RUNTIME_QUEUE_FULL","RUNTIME_UNAVAILABLE","RUNTIME_NOT_CONFIGURED_OR_STOPPED","RUNTIME_MODEL_MISMATCH","RUNTIME_TIMEOUT","RUNTIME_RESPONSE_INVALID","RUNTIME_RESPONSE_INCOMPLETE","RUNTIME_JSON_INVALID","RUNTIME_SCHEMA_VIOLATION","RUNTIME_RESPONSE_TOO_LARGE","MODULE_CHANGED_REAPPROVE","ASSET_NOT_DECLARED","INVALID_ASSET_PATH","INVALID_JSON","BODY_TOO_LARGE","INVALID_TOKENIZER_TEXT","TOKENIZER_UNAVAILABLE","TOKENIZER_RESPONSE_INVALID"]);
function errorCode(e){return PUBLIC_ERRORS.has(e?.message)?e.message:"LOCAL_OPERATION_FAILED";}
function safeEqual(a,b){return typeof a==="string"&&typeof b==="string"&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));}
function send(res,code,value,type="application/json; charset=utf-8"){
 res.writeHead(code,{"Content-Type":type,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; worker-src 'none'"});
 res.end(Buffer.isBuffer(value)?value:type.startsWith("application/json")?JSON.stringify(value):value);
}
async function body(req){
 assert(req.headers["content-type"]?.split(";")[0].trim()==="application/json","INVALID_JSON");
 assert(Number(req.headers["content-length"]||0)<=MAX_BODY,"BODY_TOO_LARGE");const chunks=[];let size=0;
 for await(const b of req){size+=b.length;assert(size<=MAX_BODY,"BODY_TOO_LARGE");chunks.push(b);}
 try{return JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw new Error("INVALID_JSON");}
}
function device(){return {platform:platform(),arch:arch(),memoryBytes:totalmem(),freeMemoryBytes:freemem(),logicalProcessors:availableParallelism(),cpuModel:cpus()[0]?.model??null,coreRssBytes:process.memoryUsage().rss};}
const escapeHtml=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function launcher(state,note=""){
 const rows=publicModules(state).filter(m=>m.ui).map(m=>{
  id(m.id);const path="/modules/"+m.id+"/"+assetPath(m.ui.entry);
  return '<li><a href="'+escapeHtml(path)+'">'+escapeHtml(m.name)+'</a></li>';
 }).join("");
 return '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Local AI API</title><body><main><h1>Local AI API</h1><p>El núcleo funciona sin frontal. Instala y selecciona un módulo visual con la CLI.</p>'+(note?'<p>'+escapeHtml(note)+'</p>':'')+(rows?'<h2>Módulos instalados</h2><ul>'+rows+'</ul>':'<p>No hay módulos visuales registrados.</p>')+'<p><code>node cli.mjs module home --id ID</code></p><p><code>node cli.mjs help</code></p></main></body></html>';
}
export function createHarness({runtime,loadState=()=>readState(),token=randomBytes(32).toString("hex"),serviceKey=null,uiKey=null,internal=false,port=PORT,webOrigins=[]}={}){
 assert(/^[a-f0-9]{64}$/.test(token),"INVALID_TOKEN");
 const connector=createWebConnector({origins:internal&&!uiKey?[]:webOrigins,runtime,loadState,moduleAsset});
 const server=http.createServer(async(req,res)=>{
  const actualPort=server.address()?.port||port,authority="127.0.0.1:"+actualPort;
  const host=req.headers.host,path=req.url?.split("?")[0];
  const service=internal&&host==="local-ai-harness:"+actualPort;
  if(service){
   if(req.headers.origin||req.headers["sec-fetch-site"]||!serviceKey||!safeEqual(req.headers.authorization,"Bearer "+serviceKey))return send(res,401,{error:"SERVICE_AUTH_REQUIRED"});
   try{
    if(req.method==="GET"&&path==="/api/service/status"){const s=await runtime.status();return send(res,s.available?200:503,{...s,error:s.available?null:"RUNTIME_UNAVAILABLE"});}
    if(req.method==="POST"&&path==="/api/service/infer")return send(res,200,await runtime.infer(await body(req)));
    return send(res,404,{error:"NOT_FOUND"});
   }catch(e){const code=errorCode(e);return send(res,code==="RUNTIME_QUEUE_FULL"?429:code.startsWith("INVALID")||code==="UNSUPPORTED_SCHEMA"?400:503,{error:code});}
  }
  if(path?.startsWith("/api/web/v1/"))return connector.handle(req,res,{authority,path,body});
  if(host!==authority||(req.headers.origin&&req.headers.origin!=="http://"+authority)||req.headers["sec-fetch-site"]==="cross-site")return send(res,403,{error:"LOCAL_ORIGIN_REQUIRED"});
  if(internal){
   // A Host header alone is not authentication inside a container network.
   // The optional browser interface uses a separate operator-held Basic key.
   if(!uiKey)return send(res,404,{error:"INTERNAL_UI_DISABLED"});
   const expected="Basic "+Buffer.from("local-ai:"+uiKey).toString("base64");
   if(!safeEqual(req.headers.authorization,expected)){
    res.setHeader("WWW-Authenticate",'Basic realm="Local AI", charset="UTF-8"');
    return send(res,401,{error:"LOCAL_UI_AUTH_REQUIRED"});
   }
  }
  try{
   if(req.method==="GET"&&path==="/"){
    const state=await loadState();
    const entry=state.modules.find(m=>m.manifest.id===state.homeModule&&m.manifest.ui);
    if(entry){
     try{
      const path="/modules/"+id(entry.manifest.id)+"/"+assetPath(entry.manifest.ui.entry);
      await moduleAsset(entry,entry.manifest.ui.entry);
      res.setHeader("Location",path);return send(res,303,"Opening registered module.","text/plain; charset=utf-8");
     }catch{return send(res,200,launcher(state,"El frontal seleccionado no está disponible. Revisa y registra sus archivos de nuevo."),"text/html; charset=utf-8");}
    }
    return send(res,200,launcher(state),"text/html; charset=utf-8");
   }
   if(req.method==="GET"&&path?.startsWith("/modules/")){
    const match=/^\/modules\/([a-z0-9][a-z0-9._-]{0,100})\/(.+)$/.exec(path);assert(match,"INVALID_ASSET_PATH");id(match[1]);const name=assetPath(match[2]);
    const entry=(await loadState()).modules.find(m=>m.manifest.id===match[1]);if(!entry)return send(res,404,{error:"MODULE_NOT_INSTALLED"});
    let b=await moduleAsset(entry,name);
    if(name.endsWith(".html"))b=b.toString("utf8").replaceAll("__SESSION_TOKEN__",token);
    return send(res,200,b,MIME[extname(name)]);
   }
   if(!safeEqual(req.headers["x-local-ai-token"],token))return send(res,401,{error:"SESSION_TOKEN_REQUIRED"});
   if(path?.startsWith("/api/web-admin/"))return connector.admin(req,res,{path,body});
   if(req.method==="GET"&&path==="/api/status"){
    const state=await loadState(),status=await runtime.status();return send(res,200,{apiVersion:API_VERSION,provider:"llama.cpp",modules:publicModules(state),homeModule:state.homeModule??null,...status,error:status.available?null:"RUNTIME_UNAVAILABLE",device:device(),cloudFallback:false});
   }
   if(req.method==="GET"&&path==="/api/explore/info"){
    const state=await loadState(),detail=await runtime.inspect();
    const configured=runtime.internal&&process.env.LOCAL_AI_ATTACH_ORIGIN?runtime.config:state;
    return send(res,200,{apiVersion:API_VERSION,detail,device:device(),configuredModel:configured.activeModel??null,
     registeredModels:(configured.models||[]).map(m=>({id:m.id,sha256:m.sha256,bytes:m.bytes??(m.id===detail.modelId?detail.modelBytes:null)})),
     modules:publicModules(state),homeModule:state.homeModule??null,mode:runtime.config.runtime.mode,offlineVerified:false});
   }
   if(req.method==="POST"&&path==="/api/tokenize")return send(res,200,await runtime.tokenize(await body(req)));
   if(req.method==="GET"&&path==="/api/models"){
    const status=await runtime.status();return send(res,200,{models:status.available?[{id:runtime.model.id,name:runtime.model.id,sha256:runtime.model.sha256}]:[]});
   }
   if(req.method==="POST"&&(path==="/api/infer"||path==="/api/chat"))return send(res,200,await runtime.infer(await body(req)));
   return send(res,404,{error:"NOT_FOUND"});
  }catch(e){const code=errorCode(e);return send(res,code==="RUNTIME_QUEUE_FULL"?429:code.startsWith("INVALID")||code==="UNSUPPORTED_SCHEMA"?400:code==="MODULE_CHANGED_REAPPROVE"?409:503,{error:code});}
 });
 server.requestTimeout=300000;server.headersTimeout=10000;
 return {server,token};
}
async function main(){
 const dir=home(),internal=process.env.LOCAL_AI_INTERNAL_NETWORK==="1",config=configuration(await readState(dir));
 const serviceKey=internal?await readKey(process.env.LOCAL_AI_SERVICE_KEY_FILE):null;
 if(internal)assert(/^[a-f0-9]{64}$/.test(serviceKey),"INVALID_SERVICE_KEY");
 const uiKey=internal&&process.env.LOCAL_AI_UI_KEY_FILE?await readKey(process.env.LOCAL_AI_UI_KEY_FILE):null;
 if(uiKey)assert(/^[a-f0-9]{64}$/.test(uiKey)&&uiKey!==serviceKey,"INVALID_UI_KEY");
 const runtime=new Runtime(config,{dir,internal});
 try{await runtime.start();}catch(e){runtime.failure=errorCode(e);console.error("Runtime not ready; API and registered modules remain available. Check configuration and verified files.");}
 const webOrigins=process.env.LOCAL_AI_WEB_CONNECTOR==="1"?parseWebOrigins(process.env.LOCAL_AI_WEB_ORIGINS):[];
 const {server,token}=createHarness({runtime,loadState:()=>readState(dir),internal,serviceKey,uiKey,webOrigins});
 const shutdown=async()=>{server.close();await runtime.stop();};
 process.once("SIGINT",()=>{void shutdown();});process.once("SIGTERM",()=>{void shutdown();});
 server.on("error",async()=>{console.error("Unable to start Local AI on port 4178.");await runtime.stop();process.exitCode=1;});
 server.listen(PORT,internal?"0.0.0.0":"127.0.0.1",()=>{
  console.log("Local AI API and module launcher: http://127.0.0.1:"+PORT);
  if(!internal)console.log("Session token for trusted local CLI clients: "+token);
  else console.log(uiKey?"Internal service and authenticated local UI configured.":"Internal service only; browser UI disabled.");
  console.log("No automatic downloads, external inference or cloud fallback. Validate offline execution.");
 });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)main().catch(e=>{console.error(errorCode(e));process.exitCode=1;});
