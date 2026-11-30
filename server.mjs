import http from "node:http";
import { randomBytes,timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";
import { totalmem,freemem,arch,platform,availableParallelism } from "node:os";
import { API_VERSION,PORT,MAX_BODY,assert,id,assetPath } from "./lib/contracts.mjs";
import { home,readState,configuration,moduleAsset,publicModules } from "./lib/state.mjs";
import { Runtime,readKey } from "./lib/runtime.mjs";

const MIME={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".webp":"image/webp"};
const PUBLIC_ERRORS=new Set(["INVALID_MESSAGES","INVALID_MESSAGE","INVALID_MESSAGE_LENGTH","INVALID_PARAMETERS","INVALID_ID","INVALID_SHA256","UNSUPPORTED_SCHEMA","INVALID_SCHEMA_PROPERTIES","INVALID_SCHEMA_REQUIRED","INVALID_SCHEMA_ITEMS","INVALID_SCHEMA_ADDITIONAL","INVALID_SCHEMA_BOUND","INVALID_SCHEMA_ENUM","INVALID_SCHEMA_CONST","INVALID_SCHEMA_PROPERTY","INVALID_SCHEMA_ANNOTATION","SCHEMA_TOO_LARGE","NO_ACTIVE_MODEL","MODEL_NOT_ACTIVE","MODEL_SHA_MISMATCH","RUNTIME_QUEUE_FULL","RUNTIME_UNAVAILABLE","RUNTIME_NOT_CONFIGURED_OR_STOPPED","RUNTIME_MODEL_MISMATCH","RUNTIME_TIMEOUT","RUNTIME_RESPONSE_INVALID","RUNTIME_RESPONSE_INCOMPLETE","RUNTIME_JSON_INVALID","RUNTIME_SCHEMA_VIOLATION","RUNTIME_RESPONSE_TOO_LARGE","MODULE_CHANGED_REAPPROVE","ASSET_NOT_DECLARED","INVALID_ASSET_PATH","INVALID_JSON","BODY_TOO_LARGE"]);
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
function device(){return {platform:platform(),arch:arch(),memoryBytes:totalmem(),freeMemoryBytes:freemem(),logicalProcessors:availableParallelism()};}
export function createHarness({runtime,loadState=()=>readState(),token=randomBytes(32).toString("hex"),serviceKey=null,uiKey=null,internal=false,port=PORT}={}){
 assert(/^[a-f0-9]{64}$/.test(token),"INVALID_TOKEN");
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
   if(req.method==="GET"&&["/","/app.js","/app.css"].includes(path)){
    const name=path==="/"?"index.html":path.slice(1);let b=await readFile(new URL("public/"+name,import.meta.url));
    if(name==="index.html")b=b.toString("utf8").replace("__SESSION_TOKEN__",token);
    return send(res,200,b,MIME[extname(name)]);
   }
   if(req.method==="GET"&&path?.startsWith("/modules/")){
    const match=/^\/modules\/([a-z0-9][a-z0-9._-]{0,100})\/(.+)$/.exec(path);assert(match,"INVALID_ASSET_PATH");id(match[1]);const name=assetPath(match[2]);
    const entry=(await loadState()).modules.find(m=>m.manifest.id===match[1]);if(!entry)return send(res,404,{error:"MODULE_NOT_INSTALLED"});
    let b=await moduleAsset(entry,name);
    if(name.endsWith(".html"))b=b.toString("utf8").replaceAll("__SESSION_TOKEN__",token);
    return send(res,200,b,MIME[extname(name)]);
   }
   if(!safeEqual(req.headers["x-local-ai-token"],token))return send(res,401,{error:"SESSION_TOKEN_REQUIRED"});
   if(req.method==="GET"&&path==="/api/status"){
    const state=await loadState(),status=await runtime.status();return send(res,200,{apiVersion:API_VERSION,provider:"llama.cpp",modules:publicModules(state),...status,error:status.available?null:"RUNTIME_UNAVAILABLE",device:device(),cloudFallback:false});
   }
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
 try{await runtime.start();}catch(e){runtime.failure=errorCode(e);console.error("Runtime not ready; dashboard remains available. Check configuration and verified files.");}
 const {server,token}=createHarness({runtime,loadState:()=>readState(dir),internal,serviceKey,uiKey});
 const shutdown=async()=>{server.close();await runtime.stop();};
 process.once("SIGINT",()=>{void shutdown();});process.once("SIGTERM",()=>{void shutdown();});
 server.on("error",async()=>{console.error("Unable to start Local AI on port 4178.");await runtime.stop();process.exitCode=1;});
 server.listen(PORT,internal?"0.0.0.0":"127.0.0.1",()=>{
  console.log("Local AI dashboard: http://127.0.0.1:"+PORT);
  if(!internal)console.log("Session token for trusted local CLI clients: "+token);
  else console.log(uiKey?"Internal service and authenticated local UI configured.":"Internal service only; browser UI disabled.");
  console.log("No automatic downloads, external inference or cloud fallback. Validate offline execution.");
 });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)main().catch(e=>{console.error(errorCode(e));process.exitCode=1;});
