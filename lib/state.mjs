import { mkdir,readFile,writeFile,rename,unlink,open,realpath,stat,lstat } from "node:fs/promises";
import { createHash,randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { homedir } from "node:os";
import { resolve,join,relative,isAbsolute,sep } from "node:path";
import { assert,record,id,sha,manifest,assetPath } from "./contracts.mjs";

export const home = () => resolve(process.env.LOCAL_AI_HOME || join(homedir(),".local-ai"));
const blank = () => ({version:1,models:[],activeModel:null,runtime:{mode:"disabled"},modules:[],homeModule:null});
export async function readState(dir=home()) {
 try{const x=JSON.parse(await readFile(join(dir,"state.json"),"utf8"));assert(record(x)&&x.version===1&&Array.isArray(x.models)&&Array.isArray(x.modules)&&record(x.runtime),"INVALID_STATE");return x;}
 catch(e){if(e.code==="ENOENT")return blank();throw e;}
}
export async function mutate(fn,dir=home()){
 await mkdir(dir,{recursive:true,mode:0o700});
 const lock=join(dir,"state.lock"), temp=join(dir,"state-"+randomBytes(8).toString("hex")+".tmp");
 let handle;
 try{handle=await open(lock,"wx",0o600);}catch(e){if(e.code==="EEXIST")throw new Error("STATE_LOCKED");throw e;}
 try{
  const x=await readState(dir);const result=await fn(x);
  await writeFile(temp,JSON.stringify(x,null,2)+"\n",{flag:"wx",mode:0o600});await rename(temp,join(dir,"state.json"));return result;
 }finally{await unlink(temp).catch(()=>{});await handle.close();await unlink(lock);}
}
export async function fileHash(file){
 const h=createHash("sha256");for await(const chunk of createReadStream(file,{highWaterMark:64*1024}))h.update(chunk);return h.digest("hex");
}
export async function registerModel(x,{modelId,file,digest,servedId}){
 id(modelId);sha(digest);
 const path=await realpath(resolve(file)),info=await stat(path);
 assert(info.isFile()&&path.toLowerCase().endsWith(".gguf"),"MODEL_FILE_REQUIRED");
 assert(await fileHash(path)===digest,"MODEL_SHA_MISMATCH");
 assert(!x.models.some(m=>m.id===modelId),"MODEL_ID_EXISTS");
 assert(typeof (servedId??modelId)==="string"&&(servedId??modelId).length<=1024,"INVALID_SERVED_ID");
 x.models.push({id:modelId,file:path,sha256:digest,servedId:servedId??modelId,bytes:info.size});
 if(!x.activeModel)x.activeModel=modelId;
}
export function selectModel(x,modelId){id(modelId);assert(x.models.some(m=>m.id===modelId),"MODEL_NOT_FOUND");x.activeModel=modelId;}
export function removeModel(x,modelId){id(modelId);assert(x.models.some(m=>m.id===modelId),"MODEL_NOT_FOUND");x.models=x.models.filter(m=>m.id!==modelId);if(x.activeModel===modelId)x.activeModel=null;}
export async function checkedAsset(root,name){
 assetPath(name);const candidate=resolve(root,name), real=await realpath(candidate),rel=relative(root,real);
 assert(!rel.startsWith(".."+sep)&&rel!==".."&&!isAbsolute(rel)&&real===candidate,"ASSET_OUTSIDE_ROOT_OR_SYMLINK");
 const info=await lstat(real);assert(info.isFile()&&info.size<=4*1024*1024,"INVALID_ASSET");return readFile(real);
}
const hashBytes=b=>createHash("sha256").update(b).digest("hex");
export async function registerModule(x,folder){
 const root=await realpath(resolve(folder));assert((await stat(root)).isDirectory(),"MODULE_DIR_REQUIRED");
 const raw=await checkedAsset(root,"module.json");const m=manifest(JSON.parse(raw.toString("utf8")));
 const assets={};let bytes=0;
 for(const f of m.ui?.files||[]){const b=await checkedAsset(root,f);bytes+=b.length;assert(bytes<=16*1024*1024,"MODULE_TOO_LARGE");assets[f]=hashBytes(b);}
 const entry={manifest:m,root,manifestSha256:hashBytes(raw),assets};
 x.modules=x.modules.filter(e=>e.manifest.id!==m.id);x.modules.push(entry);if(x.homeModule===m.id&&!m.ui)x.homeModule=null;return m;
}
export function selectHomeModule(x,moduleId=null){
 if(moduleId===null){x.homeModule=null;return;}
 id(moduleId);const entry=x.modules.find(e=>e.manifest.id===moduleId);
 assert(entry?.manifest.ui,"MODULE_UI_REQUIRED");x.homeModule=moduleId;
}
export function unregisterModule(x,moduleId){id(moduleId);assert(x.modules.some(m=>m.manifest.id===moduleId),"MODULE_NOT_FOUND");x.modules=x.modules.filter(m=>m.manifest.id!==moduleId);if(x.homeModule===moduleId)x.homeModule=null;}
export async function moduleAsset(entry,name){
 const raw=await checkedAsset(entry.root,"module.json");
 assert(hashBytes(raw)===entry.manifestSha256,"MODULE_CHANGED_REAPPROVE");
 assert(Object.prototype.hasOwnProperty.call(entry.assets,name),"ASSET_NOT_DECLARED");
 const bytes=await checkedAsset(entry.root,name);assert(hashBytes(bytes)===entry.assets[name],"MODULE_CHANGED_REAPPROVE");return bytes;
}
export function publicModules(x){return x.modules.map(e=>({ ...e.manifest, ...(e.manifest.ui?{url:"/modules/"+e.manifest.id+"/"+e.manifest.ui.entry}:{}) }));}
export function configuration(x,env=process.env){
 if(env.LOCAL_AI_ATTACH_ORIGIN){
  assert(x.runtime.mode==="disabled"||x.runtime.mode==="attached","ATTACH_CONFLICT");
  const m={id:id(env.LOCAL_AI_ATTACH_MODEL_ID),file:env.LOCAL_AI_ATTACH_MODEL_FILE,sha256:sha(env.LOCAL_AI_ATTACH_MODEL_SHA256),servedId:env.LOCAL_AI_ATTACH_SERVED_ID};
  assert(typeof m.file==="string"&&isAbsolute(m.file)&&typeof m.servedId==="string"&&m.servedId.length>0,"INVALID_ATTACH_MODEL");
  return {...x,activeModel:m.id,models:[m],runtime:{mode:"attached",origin:env.LOCAL_AI_ATTACH_ORIGIN,keyFile:env.LOCAL_AI_RUNTIME_KEY_FILE}};
 }
 return x;
}
