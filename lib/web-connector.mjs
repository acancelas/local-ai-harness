// Optional web connector. No remote access to the existing Harness API.
import { randomBytes, randomInt, createHash, timingSafeEqual } from "node:crypto";
const PREFIX="/api/web/v1", PAIR_TTL=300000, SESSION_TTL=1800000;
const HEX=/^[a-f0-9]{64}$/, ID=/^[a-f0-9]{32}$/, MODULE=/^module\.launch:([a-z0-9][a-z0-9._-]{0,100})$/;
const hash=x=>createHash("sha256").update(x).digest("hex");
const random=n=>randomBytes(n).toString("hex");
const equal=(a,b)=>HEX.test(a)&&HEX.test(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const exact=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const scopesOf=x=>Array.isArray(x)&&x.length>0&&x.length<=8&&x.every(s=>typeof s==="string"&&(s==="status"||s==="inference"||MODULE.test(s)))&&new Set(x).size===x.length?[...x]:null;
const routes=new Map([["/health","GET"],["/pair","POST"],["/pair/claim","POST"],["/capabilities","GET"],["/infer","POST"],["/module/launch","POST"],["/disconnect","POST"]]);
export function parseWebOrigins(value=""){
 const entries=String(value).split(",").map(x=>x.trim()).filter(Boolean);
 if(entries.length>16)throw Error("INVALID_WEB_ORIGINS");
 for(const entry of entries){
  let u;try{u=new URL(entry);}catch{throw Error("INVALID_WEB_ORIGINS");}
  if(u.protocol!=="https:"||u.origin!==entry||u.username||u.password||u.hostname.includes("*"))throw Error("INVALID_WEB_ORIGINS");
 }
 return [...new Set(entries)];
}
export function createWebConnector({origins=[],runtime,loadState,moduleAsset,now=Date.now}={}){
 const allowed=new Set(parseWebOrigins(origins.join(",")));
 const pairs=new Map(),sessions=new Map(),rates=new Map(),launches=new Map();
 let activeInference=false;
 const clean=()=>{
  const t=now();
  for(const [id,p] of pairs)if(p.expiresAt<=t)pairs.delete(id);
  for(const [id,s] of sessions)if(s.expiresAt<=t)sessions.delete(id);
  for(const [id,l] of launches)if(l.expiresAt<=t||!sessions.has(l.sessionId))launches.delete(id);
  for(const [o,r] of rates)if(r.until<=t)rates.delete(o);
 };
 const summary=p=>({id:p.id,origin:p.origin,code:p.code,scopes:[...p.scopes],status:p.status,expiresAt:p.expiresAt});
 const sessionSummary=s=>({id:s.id,origin:s.origin,scopes:[...s.scopes],expiresAt:s.expiresAt});
 function throttle(origin){
  const r=rates.get(origin)||{count:0,until:now()+60000};
  if(r.count>=6)return false;
  r.count++;rates.set(origin,r);return true;
 }
 function authorized(req){
  const raw=req.headers.authorization;
  if(typeof raw!=="string"||!raw.startsWith("Bearer ")||!HEX.test(raw.slice(7)))return null;
  const digest=hash(raw.slice(7));
  return [...sessions.values()].find(x=>x.origin===req.headers.origin&&equal(x.digest,digest));
 }
 async function registeredModule(scope){
  const id=MODULE.exec(scope)?.[1];if(!id)return null;
  const entry=(await loadState()).modules.find(x=>x.manifest.id===id&&x.manifest.ui);
  if(!entry)return null;
  try{await moduleAsset(entry,entry.manifest.ui.entry);}catch{return null;}
  return {id,entry:"/modules/"+id+"/"+entry.manifest.ui.entry,capabilities:[...entry.manifest.capabilities],version:entry.manifest.version};
 }
 function reply(res,code,payload,origin){
  res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Referrer-Policy","no-referrer");res.setHeader("Content-Security-Policy","default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Vary","Origin");if(origin)res.setHeader("Access-Control-Allow-Origin",origin);
  res.writeHead(code,{"Content-Type":"application/json; charset=utf-8"});res.end(code===204?undefined:JSON.stringify(payload));
 }
 const fail=(res,code,error,origin)=>reply(res,code,{error},origin);
 async function handle(req,res,{authority,path,body}){
  clean();
  const origin=req.headers.origin;
  if(req.headers.host!==authority||!allowed.has(origin))return fail(res,403,"WEB_ORIGIN_DENIED");
  const route=path.slice(PREFIX.length),method=routes.get(route);
  if(!method)return fail(res,404,"WEB_ROUTE_NOT_FOUND",origin);
  if(req.method==="OPTIONS"){
   const headers=String(req.headers["access-control-request-headers"]||"").toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);
   if(req.headers["access-control-request-method"]!==method||headers.some(x=>!["authorization","content-type"].includes(x)))return fail(res,403,"WEB_PREFLIGHT_DENIED",origin);
   res.setHeader("Access-Control-Allow-Methods",method);res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
   return reply(res,204,null,origin);
  }
  if(req.method!==method)return fail(res,405,"WEB_METHOD_DENIED",origin);
  try{
   if(route==="/health")return reply(res,200,{protocol:"local-ai-web-v1"},origin);
   if(route==="/pair"){
    if(!throttle(origin)||pairs.size>=24)return fail(res,429,"WEB_PAIR_LIMIT",origin);
    const input=await body(req),scopes=scopesOf(input?.scopes);
    if(!exact(input,["scopes"])||!scopes)return fail(res,400,"WEB_INVALID_SCOPES",origin);
    for(const scope of scopes)if(MODULE.test(scope)&&!await registeredModule(scope))return fail(res,409,"WEB_MODULE_UNAVAILABLE",origin);
    clean();if(pairs.size>=24)return fail(res,429,"WEB_PAIR_LIMIT",origin);
    const id=random(16),secret=random(32),code=String(randomInt(0,1000000)).padStart(6,"0");
    const p={id,origin,code,digest:hash(secret),scopes,status:"pending",expiresAt:now()+PAIR_TTL};
    pairs.set(id,p);return reply(res,201,{id,secret,code,expiresAt:p.expiresAt},origin);
   }
   if(route==="/pair/claim"){
    const input=await body(req);
    if(!exact(input,["id","secret"])||typeof input.id!=="string"||!ID.test(input.id)||typeof input.secret!=="string"||!HEX.test(input.secret))return fail(res,400,"WEB_INVALID_PAIR",origin);
    clean();const p=pairs.get(input.id);
    if(!p||p.origin!==origin||!equal(p.digest,hash(input.secret)))return fail(res,403,"WEB_PAIR_INVALID",origin);
    if(p.status==="pending")return reply(res,202,{status:"pending"},origin);
    if(p.status!=="approved"){pairs.delete(p.id);return fail(res,403,"WEB_PAIR_DENIED",origin);}
    if(sessions.size>=24)return fail(res,429,"WEB_SESSION_LIMIT",origin);
    pairs.delete(p.id);const token=random(32),s={id:random(16),digest:hash(token),origin,scopes:p.scopes,expiresAt:now()+SESSION_TTL,remaining:30};
    sessions.set(s.id,s);return reply(res,200,{status:"connected",token,expiresAt:s.expiresAt,scopes:s.scopes},origin);
   }
   const s=authorized(req);if(!s)return fail(res,401,"WEB_SESSION_REQUIRED",origin);
   if(route==="/disconnect"){
    if(!exact(await body(req),[]))return fail(res,400,"WEB_INVALID_REQUEST",origin);
    sessions.delete(s.id);clean();return reply(res,200,{revoked:true},origin);
   }
   if(route==="/capabilities"){
    const modules=[];
    for(const scope of s.scopes)if(MODULE.test(scope)){const m=await registeredModule(scope);if(m)modules.push(m);}
    const status=s.scopes.includes("status")?await runtime.status():null;
    clean();if(!sessions.has(s.id))return fail(res,401,"WEB_SESSION_REQUIRED",origin);
    return reply(res,200,{scopes:s.scopes,expiresAt:s.expiresAt,runtime:status?{available:status.available===true,modelId:status.modelId??null}:null,modules},origin);
   }
   if(route==="/module/launch"){
    const input=await body(req);
    if(!exact(input,["id"])||typeof input.id!=="string")return fail(res,400,"WEB_INVALID_REQUEST",origin);
    const scope="module.launch:"+input.id;if(!s.scopes.includes(scope))return fail(res,403,"WEB_SCOPE_DENIED",origin);
    const m=await registeredModule(scope);clean();if(!sessions.has(s.id))return fail(res,401,"WEB_SESSION_REQUIRED",origin);
    if(!m)return fail(res,409,"WEB_MODULE_UNAVAILABLE",origin);
    if(launches.size>=24)return fail(res,429,"WEB_LAUNCH_LIMIT",origin);
    const launch={id:random(16),sessionId:s.id,origin,moduleId:m.id,entry:m.entry,expiresAt:Math.min(now()+PAIR_TTL,s.expiresAt)};
    launches.set(launch.id,launch);
    return reply(res,200,{status:"awaiting_local_open",moduleId:m.id,localUrl:"http://"+authority+m.entry,capabilities:m.capabilities},origin);
   }
   if(route==="/infer"){
    if(!s.scopes.includes("inference"))return fail(res,403,"WEB_SCOPE_DENIED",origin);
    const input=await body(req);
    if(!exact(input,["prompt","maxTokens","temperature"])||typeof input.prompt!=="string"||!input.prompt.trim()||input.prompt.length>6000||
       !Number.isInteger(input.maxTokens)||input.maxTokens<1||input.maxTokens>512||!Number.isFinite(input.temperature)||input.temperature<0||input.temperature>1)return fail(res,400,"WEB_INVALID_INFERENCE",origin);
    clean();if(!sessions.has(s.id))return fail(res,401,"WEB_SESSION_REQUIRED",origin);
    if(activeInference||s.remaining<=0)return fail(res,429,"WEB_INFERENCE_LIMIT",origin);
    activeInference=true;s.remaining--;
    try{
     const status=await runtime.status();
     if(!status.available||!HEX.test(status.modelSha256||""))return fail(res,503,"WEB_RUNTIME_UNAVAILABLE",origin);
     clean();if(!sessions.has(s.id))return fail(res,401,"WEB_SESSION_REQUIRED",origin);
     const result=await runtime.infer({messages:[{role:"user",content:input.prompt}],modelSha256:status.modelSha256,maxTokens:input.maxTokens,temperature:input.temperature,seed:42});
     clean();if(!sessions.has(s.id))return fail(res,401,"WEB_SESSION_REQUIRED",origin);
     if(typeof result.content!=="string"||result.modelSha256!==status.modelSha256)return fail(res,503,"WEB_RUNTIME_INVALID",origin);
     return reply(res,200,{content:result.content,model:result.model,durationMs:result.durationMs,usage:result.usage,doneReason:result.doneReason},origin);
    }catch{return fail(res,503,"WEB_RUNTIME_UNAVAILABLE",origin);}
    finally{activeInference=false;}
   }
   return fail(res,404,"WEB_ROUTE_NOT_FOUND",origin);
  }catch{return fail(res,400,"WEB_OPERATION_FAILED",origin);}
 }
 async function admin(req,res,{path,body}){
  // Called exclusively after existing local Host, Origin and UI/session checks.
  clean();
  if(req.method==="GET"&&path==="/api/web-admin/status")return reply(res,200,{enabled:allowed.size>0,origins:[...allowed],pending:[...pairs.values()].map(summary),sessions:[...sessions.values()].map(sessionSummary),launches:[...launches.values()].map(({id,origin,moduleId,entry,expiresAt})=>({id,origin,moduleId,entry,expiresAt}))});
  if(req.method!=="POST")return fail(res,405,"WEB_METHOD_DENIED");
  try{
   const input=await body(req);clean();
   if(path==="/api/web-admin/decision"){
    if(!exact(input,["id","approve","scopes"])||typeof input.id!=="string"||!ID.test(input.id)||typeof input.approve!=="boolean")return fail(res,400,"WEB_INVALID_DECISION");
    const p=pairs.get(input.id);if(!p||p.status!=="pending")return fail(res,409,"WEB_PAIR_INVALID");
    if(input.approve){const scopes=scopesOf(input.scopes);if(!scopes||scopes.some(x=>!p.scopes.includes(x)))return fail(res,403,"WEB_SCOPE_DENIED");p.scopes=scopes;p.status="approved";}
    else p.status="denied";
    return reply(res,200,{status:p.status});
   }
   if(path==="/api/web-admin/revoke"){
    if(!exact(input,["id"])||typeof input.id!=="string"||!ID.test(input.id))return fail(res,400,"WEB_INVALID_REQUEST");
    const revoked=sessions.delete(input.id)||pairs.delete(input.id);clean();return reply(res,200,{revoked});
   }
   if(path==="/api/web-admin/dismiss-launch"){
    if(!exact(input,["id"])||typeof input.id!=="string"||!ID.test(input.id))return fail(res,400,"WEB_INVALID_REQUEST");
    return reply(res,200,{dismissed:launches.delete(input.id)});
   }
   return fail(res,404,"WEB_ROUTE_NOT_FOUND");
  }catch{return fail(res,400,"WEB_OPERATION_FAILED");}
 }
 return {handle,admin};
}
