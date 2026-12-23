export const API_VERSION = "0.2.0";
export const PORT = 4178;
export const MAX_BODY = 256 * 1024;
export const MAX_RESPONSE = 2 * 1024 * 1024;
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
export function record(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }
export function assert(condition, code) { if (!condition) throw new Error(code); }
export function id(x) { assert(typeof x==="string" && /^[a-z0-9][a-z0-9._-]{0,100}$/.test(x) && !["__proto__","constructor","prototype"].includes(x),"INVALID_ID"); return x; }
export function sha(x) { assert(typeof x==="string" && /^[a-f0-9]{64}$/.test(x),"INVALID_SHA256"); return x; }
export function assetPath(x) {
 assert(typeof x==="string" && x.length<=200 && /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:html|css|js|mjs|json|svg|png|jpg|webp)$/.test(x),"INVALID_ASSET_PATH");
 return x;
}
export function manifest(x) {
 assert(record(x) && id(x.id) && typeof x.name==="string" && x.name.trim().length>0 && x.name.length<=100,"INVALID_MANIFEST");
 assert(typeof x.version==="string" && /^\d+\.\d+\.\d+$/.test(x.version) && x.apiVersion===API_VERSION,"INCOMPATIBLE_MODULE");
 assert(typeof x.publisher==="string" && x.publisher.length>0 && x.publisher.length<=100,"INVALID_PUBLISHER");
 assert(Array.isArray(x.capabilities) && x.capabilities.length<=20 && x.capabilities.every(c=>typeof c==="string"&&/^[a-z][a-z0-9-]{0,49}$/.test(c)),"INVALID_CAPABILITIES");
 assert(x.permissions?.network===false && x.permissions?.nativeExecution!==true,"UNSUPPORTED_PERMISSIONS");
 const result={id:x.id,name:x.name,publisher:x.publisher,version:x.version,apiVersion:API_VERSION,capabilities:[...new Set(x.capabilities)],permissions:{network:false,nativeExecution:false}};
 if(x.ui!==undefined){
  assert(record(x.ui) && Array.isArray(x.ui.files) && x.ui.files.length>0 && x.ui.files.length<=50,"INVALID_UI");
  const entry=assetPath(x.ui.entry), files=x.ui.files.map(assetPath);
  assert(entry.endsWith(".html")&&files.includes(entry)&&new Set(files).size===files.length,"INVALID_UI_ENTRY");
  result.ui={entry,files};
 }
 if(x.kind!==undefined){assert(["browser","cli","external-app"].includes(x.kind),"INVALID_MODULE_KIND");result.kind=x.kind;}
 if(x.instructions!==undefined){assert(typeof x.instructions==="string"&&x.instructions.length<=800,"INVALID_INSTRUCTIONS");result.instructions=x.instructions;}
 return result;
}
const scalar=x=>x===null||typeof x==="string"||typeof x==="boolean"||typeof x==="number"&&Number.isFinite(x);
const types=["object","array","string","number","integer","boolean","null"];
const allowed=new Set(["type","properties","required","additionalProperties","items","enum","const","minimum","maximum","minLength","maxLength","minItems","maxItems","uniqueItems","pattern","anyOf","description","title"]);
const typesOf=s=>Array.isArray(s.type)?s.type:[s.type];
// Patterns run here on model output. No groups or alternation and at most one unbounded
// quantifier, so a pattern can never backtrack exponentially.
function checkPattern(p){
 assert(typeof p==="string"&&p.length<=200&&p.startsWith("^")&&p.endsWith("$"),"INVALID_SCHEMA_PATTERN");
 const outside=p.replace(/\\./g,"_").replace(/\[(?:[^\]])*\]/g,"_");
 assert(!/[()|\[\]]/.test(outside)&&!/\\[1-9k]/.test(p)&&(outside.match(/[*+]|\{\d+,\}/g)||[]).length<=1,"INVALID_SCHEMA_PATTERN");
 try{new RegExp(p,"u");}catch{throw new Error("INVALID_SCHEMA_PATTERN");}
}
const bound=(s,k,integer=false)=>{if(own(s,k))assert(typeof s[k]==="number"&&Number.isFinite(s[k])&&(!integer||Number.isInteger(s[k])&&s[k]>=0),"INVALID_SCHEMA_BOUND");};
const checkAnnotations=s=>{for(const k of ["description","title"])if(own(s,k))assert(typeof s[k]==="string"&&s[k].length<=2000,"INVALID_SCHEMA_ANNOTATION");};
export function checkSchema(s, depth=0) {
 assert(record(s)&&depth<=10&&Object.keys(s).every(k=>allowed.has(k)),"UNSUPPORTED_SCHEMA");
 if(own(s,"anyOf")){
  // A union carries no sibling constraints, so nothing can be silently ignored.
  assert(Object.keys(s).every(k=>["anyOf","description","title"].includes(k))&&Array.isArray(s.anyOf)&&s.anyOf.length>=1&&s.anyOf.length<=8,"UNSUPPORTED_SCHEMA");
  for(const option of s.anyOf)checkSchema(option,depth+1);
  checkAnnotations(s);return s;
 }
 const kinds=typesOf(s);
 // The only type list accepted is one type or null.
 assert(kinds.every(t=>types.includes(t))&&(!Array.isArray(s.type)||kinds.length===2&&kinds[1]==="null"&&kinds[0]!=="null"),"UNSUPPORTED_SCHEMA");
 const kind=kinds[0];
 if(own(s,"properties")){
  assert(kind==="object"&&record(s.properties)&&Object.keys(s.properties).length<=100,"INVALID_SCHEMA_PROPERTIES");
  for(const [k,v] of Object.entries(s.properties)){assert(k.length<=150&&!["__proto__","constructor","prototype"].includes(k),"INVALID_SCHEMA_PROPERTY");checkSchema(v,depth+1);}
 }
 if(own(s,"required"))assert(kind==="object"&&Array.isArray(s.required)&&new Set(s.required).size===s.required.length&&s.required.every(k=>typeof k==="string"&&own(s.properties||{},k)),"INVALID_SCHEMA_REQUIRED");
 if(own(s,"additionalProperties"))assert(kind==="object"&&typeof s.additionalProperties==="boolean","INVALID_SCHEMA_ADDITIONAL");
 if(kind==="array"){assert(record(s.items),"INVALID_SCHEMA_ITEMS");checkSchema(s.items,depth+1);}else assert(!own(s,"items"),"INVALID_SCHEMA_ITEMS");
 if(own(s,"enum"))assert(Array.isArray(s.enum)&&s.enum.length>0&&s.enum.length<=200&&s.enum.every(scalar),"INVALID_SCHEMA_ENUM");
 if(own(s,"const"))assert(scalar(s.const),"INVALID_SCHEMA_CONST");
 for(const [lo,hi,type] of [["minimum","maximum","number"],["minLength","maxLength","string"],["minItems","maxItems","array"]]){
  if(own(s,lo)||own(s,hi)){assert(kind===type||(type==="number"&&kind==="integer"),"INVALID_SCHEMA_BOUND");bound(s,lo,type!=="number");bound(s,hi,type!=="number");if(own(s,lo)&&own(s,hi))assert(s[lo]<=s[hi],"INVALID_SCHEMA_BOUND");}
 }
 if(own(s,"pattern")){assert(kind==="string","INVALID_SCHEMA_PATTERN");checkPattern(s.pattern);}
 if(own(s,"uniqueItems"))assert(kind==="array"&&typeof s.uniqueItems==="boolean","INVALID_SCHEMA_ITEMS");
 checkAnnotations(s);
 return s;
}
const canonical=v=>Array.isArray(v)?"["+v.map(canonical).join(",")+"]":record(v)?"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}":JSON.stringify(v);
export function matches(s,v) {
 if(own(s,"anyOf"))return s.anyOf.some(option=>matches(option,v));
 if(own(s,"enum")&&!s.enum.includes(v)||own(s,"const")&&s.const!==v)return false;
 const kinds=typesOf(s);
 if(v===null&&kinds.includes("null"))return true;
 switch(kinds[0]){
  case "object": return record(v)&&(s.required||[]).every(k=>own(v,k))&&Object.entries(v).every(([k,x])=>own(s.properties||{},k)?matches(s.properties[k],x):s.additionalProperties!==false);
  case "array": return Array.isArray(v)&&v.length>=(s.minItems??0)&&v.length<=(s.maxItems??Infinity)&&v.every(x=>matches(s.items,x))&&(!s.uniqueItems||new Set(v.map(canonical)).size===v.length);
  case "string": return typeof v==="string"&&[...v].length>=(s.minLength??0)&&[...v].length<=(s.maxLength??Infinity)&&(!own(s,"pattern")||new RegExp(s.pattern,"u").test(v));
  case "number": case "integer": return typeof v==="number"&&Number.isFinite(v)&&(s.type!=="integer"||Number.isInteger(v))&&v>=(s.minimum??-Infinity)&&v<=(s.maximum??Infinity);
  case "boolean":return typeof v==="boolean";
  case "null":return v===null;
  default:return false;
 }
}
export function inference(x) {
 assert(record(x)&&Array.isArray(x.messages)&&x.messages.length>=1&&x.messages.length<=40,"INVALID_MESSAGES");
 let length=0;
 const messages=x.messages.map(m=>{assert(record(m)&&["system","user","assistant"].includes(m.role)&&typeof m.content==="string"&&m.content.trim().length>0,"INVALID_MESSAGE");length+=m.content.length;return {role:m.role,content:m.content};});
 assert(length<=50000&&messages.at(-1).role==="user","INVALID_MESSAGE_LENGTH");
 const temperature=x.temperature??0.2,maxTokens=x.maxTokens??768,seed=x.seed??42;
 assert(typeof temperature==="number"&&temperature>=0&&temperature<=1&&Number.isFinite(temperature)&&Number.isInteger(maxTokens)&&maxTokens>=1&&maxTokens<=4096&&Number.isInteger(seed)&&seed>=0&&seed<=2147483647,"INVALID_PARAMETERS");
 const model=x.model===undefined?undefined:id(x.model);
 const modelSha256=x.modelSha256===undefined?undefined:sha(x.modelSha256);
 if(x.schema!==undefined){assert(JSON.stringify(x.schema).length<=20000,"SCHEMA_TOO_LARGE");checkSchema(x.schema);}
 return {messages,model,modelSha256,temperature,maxTokens,seed,schema:x.schema};
}
