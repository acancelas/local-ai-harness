import http from "node:http";
import { readFile,stat,realpath,writeFile,mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve,join,isAbsolute } from "node:path";
import { assert,id,sha,MAX_RESPONSE,inference,matches } from "./contracts.mjs";
import { fileHash } from "./state.mjs";

export function runtimeOrigin(raw,internal=false){
 const u=new URL(raw);
 assert(u.protocol==="http:"&&u.username===""&&u.password===""&&u.pathname==="/"&&!u.search&&!u.hash&&u.port&&Number(u.port)>0,"INVALID_RUNTIME_ORIGIN");
 assert(u.hostname==="127.0.0.1"||(internal&&["private-ai","llama-runtime"].includes(u.hostname)),"RUNTIME_NOT_LOCAL");
 return u;
}
export function localRequest(origin,key,path,{body,timeout=240000}={}){
 assert(["/health","/v1/models","/v1/chat/completions"].includes(path),"INVALID_RUNTIME_PATH");
 const payload=body===undefined?undefined:JSON.stringify(body);
 return new Promise((resolve,reject)=>{
  const req=http.request({hostname:origin.hostname,port:origin.port,path,method:payload?"POST":"GET",agent:false,headers:{Accept:"application/json",...(key?{Authorization:"Bearer "+key}:{}),...(payload?{"Content-Type":"application/json","Content-Length":Buffer.byteLength(payload)}:{})}},res=>{
   let size=0;const chunks=[];
   res.on("data",b=>{size+=b.length;if(size>MAX_RESPONSE)res.destroy(new Error("RUNTIME_RESPONSE_TOO_LARGE"));else chunks.push(b);});
   res.on("error",reject);
   res.on("end",()=>{if(res.statusCode<200||res.statusCode>=300)return reject(new Error("RUNTIME_UNAVAILABLE"));try{resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));}catch{reject(new Error("RUNTIME_RESPONSE_INVALID"));}});
  });
  const timer=setTimeout(()=>req.destroy(new Error("RUNTIME_TIMEOUT")),timeout);
  req.on("close",()=>clearTimeout(timer));req.on("error",reject);req.end(payload);
 });
}
export async function readKey(path){
 assert(typeof path==="string"&&isAbsolute(path),"KEY_FILE_REQUIRED");
 const value=(await readFile(path,"utf8")).trim();assert(/^[A-Za-z0-9._-]{24,256}$/.test(value),"INVALID_RUNTIME_KEY");return value;
}
export class Runtime {
 constructor(config,{internal=false,dir,request=localRequest}={}){
  this.config=config;this.internal=internal;this.dir=dir;this.request=request;this.pending=0;this.tail=Promise.resolve();this.child=null;this.key=null;this.verified=null;this.failure=null;
  this.model=config.models.find(m=>m.id===config.activeModel)||null;
 }
 async verify(){
  assert(this.model&&id(this.model.id)&&sha(this.model.sha256)&&typeof this.model.servedId==="string","NO_ACTIVE_MODEL");
  const p=await realpath(this.model.file),s=await stat(p);
  assert(s.isFile()&&p.toLowerCase().endsWith(".gguf"),"MODEL_FILE_REQUIRED");
  const marker=[p,s.size,s.mtimeMs,s.ctimeMs].join(":");
  if(this.verified!==marker){assert(await fileHash(p)===this.model.sha256,"MODEL_SHA_MISMATCH");this.verified=marker;}
 }
 async start(){
  const cfg=this.config.runtime;
  if(cfg.mode==="disabled")return;
  assert(["managed","attached"].includes(cfg.mode),"INVALID_RUNTIME_MODE");
  await this.verify();
  if(cfg.mode==="attached"){
   this.origin=runtimeOrigin(cfg.origin,this.internal);this.key=await readKey(cfg.keyFile);return;
  }
  assert(!this.internal,"MANAGED_CONTAINER_UNSUPPORTED");
  const executable=await realpath(resolve(cfg.executable));assert((await stat(executable)).isFile(),"RUNTIME_EXECUTABLE_REQUIRED");
  this.origin=runtimeOrigin("http://127.0.0.1:"+(cfg.port??8081));
  assert(Number(this.origin.port)!==4178,"RUNTIME_PORT_CONFLICT");
  await mkdir(this.dir,{recursive:true,mode:0o700});
  const keyFile=join(this.dir,"runtime-key-"+randomBytes(8).toString("hex"));
  this.key=randomBytes(32).toString("hex");
  await writeFile(keyFile,this.key+"\n",{mode:0o600,flag:"wx"});
  this.keyFile=keyFile;
  const args=["--model",await realpath(this.model.file),"--alias",this.model.servedId,"--host","127.0.0.1","--port",this.origin.port,"--ctx-size","4096","--parallel","1","--offline","--no-webui","--no-slots","--no-agent","--no-cache-prompt","--cache-ram","0","--reasoning","off","--reasoning-budget","0","--api-key-file",keyFile];
  this.child=spawn(executable,args,{shell:false,stdio:"ignore",windowsHide:true});
  this.child.once("error",()=>{this.failure="RUNTIME_START_FAILED";});
  this.child.once("exit",()=>{this.failure="RUNTIME_STOPPED";});
 }
 async ready(){
  assert(this.origin&&this.key&&!this.failure,"RUNTIME_NOT_CONFIGURED_OR_STOPPED");
  await this.verify();
  const response=await this.request(this.origin,this.key,"/v1/models",{timeout:10000});
  assert(Array.isArray(response.data)&&response.data.length===1&&response.data[0]?.id===this.model.servedId,"RUNTIME_MODEL_MISMATCH");
 }
 async status(){
  let available=false,error=this.failure;
  try{await this.ready();available=true;}catch(e){error=e.message;}
  return {available,mode:this.config.runtime.mode,modelId:this.model?.id??null,modelSha256:this.model?.sha256??null,queueDepth:this.pending,offlineVerified:false,error:available?null:(error||"RUNTIME_UNAVAILABLE")};
 }
 async infer(input){
  const x=inference(input);
  assert(this.model&&(!x.model||x.model===this.model.id)&&(!x.modelSha256||x.modelSha256===this.model.sha256),"MODEL_NOT_ACTIVE");
  assert(this.pending<8,"RUNTIME_QUEUE_FULL");this.pending++;
  const job=this.tail.catch(()=>{}).then(async()=>{
   await this.ready();
   const payload={model:this.model.servedId,messages:x.messages,temperature:x.temperature,seed:x.seed,max_tokens:x.maxTokens,stream:false};
   if(x.schema)payload.response_format={type:"json_schema",json_schema:{name:"local_result",strict:true,schema:x.schema}};
   const start=performance.now(),envelope=await this.request(this.origin,this.key,"/v1/chat/completions",{body:payload});
   const c=envelope.choices?.[0];assert(typeof c?.message?.content==="string"&&c.message.content.trim().length>0,"RUNTIME_RESPONSE_INVALID");
   assert(["stop","length"].includes(c.finish_reason),"RUNTIME_RESPONSE_INCOMPLETE");
   let output;
   if(x.schema){assert(c.finish_reason==="stop","RUNTIME_RESPONSE_INCOMPLETE");try{output=JSON.parse(c.message.content);}catch{throw new Error("RUNTIME_JSON_INVALID");}assert(matches(x.schema,output),"RUNTIME_SCHEMA_VIOLATION");}
   const durationMs=Math.round(performance.now()-start);
   return {model:this.model.id,modelSha256:this.model.sha256,content:c.message.content,...(x.schema?{output}:{}),durationMs,latencyMs:durationMs,doneReason:c.finish_reason,usage:{promptTokens:envelope.usage?.prompt_tokens??null,outputTokens:envelope.usage?.completion_tokens??null}};
  });
  this.tail=job;try{return await job;}finally{this.pending--;}
 }
 async stop(){
  if(this.child&&this.child.exitCode===null){const child=this.child;await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill("SIGKILL");resolve();},5000);child.once("exit",()=>{clearTimeout(timer);resolve();});child.once("error",()=>{clearTimeout(timer);resolve();});child.kill();});}
  if(this.keyFile){const {unlink}=await import("node:fs/promises");await unlink(this.keyFile).catch(()=>{});}
 }
}
