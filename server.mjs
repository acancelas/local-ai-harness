import http from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { API_VERSION, HARNESS_PORT, MAX_BODY, validateModel, validateMessages, validateManifest, requestLocal } from "../local-ai-sdk/index.mjs";

const DEFAULT_MODELS = ["qwen3:4b"];
const SESSION_HOST = "127.0.0.1";
const dirs = [
  ["chat","../local-ai-module-chat/"],
  ["meetings","../local-ai-module-meetings/"]
];
const chatRoot = new URL(dirs[0][1], import.meta.url);

export function createRuntime(models=DEFAULT_MODELS) {
  const allowed=new Set(models.map(validateModel));
  async function installed() {
    const data=await requestLocal(11434,"/api/tags",{timeout:10000});
    return (Array.isArray(data.models)?data.models:[]).filter(m=>allowed.has(m.name) && Number.isFinite(m.size) && m.size>0 && !m.remote_host && !m.remote_model).map(m=>({name:m.name,size:m.size,digest:m.digest||null}));
  }
  return {
    models:installed,
    async chat(model,messages) {
      validateModel(model); const clean=validateMessages(messages);
      if (!(await installed()).some(m=>m.name===model)) throw new Error("Model is not in the installed local allowlist.");
      const r=await requestLocal(11434,"/api/chat",{method:"POST",body:{model,messages:clean,stream:false,think:false,options:{num_ctx:4096,num_predict:768,temperature:0.2}}});
      if(typeof r.message?.content!=="string"||!r.message.content.trim())throw new Error("Empty model response.");
      return {model,content:r.message.content,usage:{promptTokens:r.prompt_eval_count??null,outputTokens:r.eval_count??null},durationMs:typeof r.total_duration==="number"?Math.round(r.total_duration/1e6):null,doneReason:r.done_reason??null};
    }
  };
}
async function moduleList() {
  const result=[];
  for(const [name,dir] of dirs) {
    try {const manifest=validateManifest(JSON.parse(await readFile(new URL(dir+"module.json",import.meta.url),"utf8")));result.push({id:manifest.id,name:manifest.name,version:manifest.version,capabilities:manifest.capabilities});}
    catch {result.push({id:name,status:"missing-or-incompatible"});}
  }
  return result;
}
async function readJson(req) {
  if(req.headers["content-type"]?.split(";")[0].trim()!=="application/json")throw new Error("Expected JSON.");
  const chunks=[];let size=0;
  if(Number(req.headers["content-length"]||0)>MAX_BODY)throw new Error("Request too large.");
  for await (const chunk of req) {size+=chunk.length;if(size>MAX_BODY)throw new Error("Request too large.");chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function sameToken(actual,expected) {
  return typeof actual==="string" && actual.length===expected.length && timingSafeEqual(Buffer.from(actual),Buffer.from(expected));
}
function headers(res) {
  res.setHeader("Cache-Control","no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Referrer-Policy","no-referrer");
  res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader("X-Frame-Options","DENY");
}
function send(res,status,value,type="application/json; charset=utf-8") {
  res.writeHead(status,{"Content-Type":type});
  res.end(type.startsWith("application/json")?JSON.stringify(value):value);
}
export function createHarness({runtime=createRuntime(),token=randomBytes(32).toString("hex"),port=HARNESS_PORT}={}) {
  if(!/^[a-f0-9]{64}$/.test(token))throw new Error("Invalid session token.");
  let busy=false;
  const server=http.createServer(async(req,res)=>{
    headers(res);
    const authority=SESSION_HOST+":"+(server.address()?.port||port);
    // Reject DNS rebinding and cross-origin browser requests. Not a multi-user boundary.
    if(req.headers.host!==authority || (req.headers.origin&&req.headers.origin!=="http://"+authority) || req.headers["sec-fetch-site"]==="cross-site")return send(res,403,{error:"Local origin required."});
    if(req.method==="GET"&&req.url==="/") {
      try {const html=(await readFile(new URL("public/index.html",chatRoot),"utf8")).replace("__SESSION_TOKEN__",token);return send(res,200,html,"text/html; charset=utf-8");}
      catch{return send(res,503,"Clone the adjacent local-ai-module-chat repository to enable the UI.","text/plain; charset=utf-8");}
    }
    const assets={"/chat.js":["public/chat.js","text/javascript; charset=utf-8"],"/chat.css":["public/chat.css","text/css; charset=utf-8"]};
    if(req.method==="GET"&&Object.hasOwn(assets,req.url)) {
      try{return send(res,200,await readFile(new URL(assets[req.url][0],chatRoot),"utf8"),assets[req.url][1]);}catch{return send(res,404,{error:"Asset missing."});}
    }
    if(!sameToken(req.headers["x-local-ai-token"],token))return send(res,401,{error:"Session token required."});
    if(req.method==="GET"&&req.url==="/api/status")return send(res,200,{apiVersion:API_VERSION,provider:"ollama-loopback",modules:await moduleList(),cloudFallback:false,offlineVerified:false});
    if(req.method==="GET"&&req.url==="/api/models"){
      try{return send(res,200,{models:await runtime.models()});}catch{return send(res,503,{error:"Ollama not reachable. Start the local runtime and check installed models."});}
    }
    if(req.method==="POST"&&req.url==="/api/chat"){
      if(busy)return send(res,409,{error:"Another inference is running."});
      let body;
      try{body=await readJson(req);validateModel(body.model);validateMessages(body.messages);}catch{return send(res,400,{error:"Invalid or oversized request."});}
      if(busy)return send(res,409,{error:"Another inference is running."});
      busy=true;
      try{return send(res,200,await runtime.chat(body.model,body.messages));}
      catch{return send(res,503,{error:"Local inference failed. Check the installed model, runtime and memory; no cloud fallback."});}
      finally{busy=false;}
    }
    return send(res,404,{error:"Not found."});
  });
  server.requestTimeout=200000;server.headersTimeout=10000;
  return {server,token};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const models=(process.env.LOCAL_AI_MODELS||DEFAULT_MODELS.join(",")).split(",").map(s=>s.trim()).filter(Boolean);
  const {server,token}=createHarness({runtime:createRuntime(models)});
  server.on("error",()=>{console.error("Cannot listen on 127.0.0.1:4178.");process.exitCode=1;});
  server.listen(HARNESS_PORT,SESSION_HOST,()=>{
    console.log("Local AI — http://127.0.0.1:"+HARNESS_PORT);
    console.log("Session token for trusted CLI modules only: "+token);
    console.log("Allowed model tags: "+models.join(", "));
    console.log("Use synthetic data until offline operation and host security are verified.");
  });
}
