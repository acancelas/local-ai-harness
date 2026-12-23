import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,writeFile,mkdir,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createHarness } from "./server.mjs";
import { inference,checkSchema,matches,manifest } from "./lib/contracts.mjs";
import { registerModule,moduleAsset,unregisterModule,registerModel,removeModel,selectHomeModule } from "./lib/state.mjs";
import { Runtime,runtimeOrigin,normalizeTokens,runtimeTimings } from "./lib/runtime.mjs";

test("core starts without runtime or modules; auth and Host guard",async()=>{
 const state={version:1,modules:[],models:[],activeModel:null,runtime:{mode:"disabled"}};
 const runtime=new Runtime(state), token="a".repeat(64);
 const {server}=createHarness({runtime,loadState:async()=>state,token,port:0});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port;
 try{
  const page=await fetch(url);assert.equal(page.status,200);const initial=await page.text();assert.match(initial,/El núcleo funciona sin frontal/);assert.doesNotMatch(initial,new RegExp(token));
  assert.equal((await fetch(url+"/api/status")).status,401);
  assert.equal((await fetch(url+"/api/status",{headers:{"X-Local-AI-Token":token,Origin:"https://example.invalid"}})).status,403);
  const status=await (await fetch(url+"/api/status",{headers:{"X-Local-AI-Token":token}})).json();
  assert.equal(status.available,false);assert.deepEqual(status.modules,[]);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
test("independent registration, integrity and removal",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"local-ai-module-"));
 try{
  const m={id:"test.example",name:"Example",publisher:"Example",version:"0.2.0",apiVersion:"0.2.0",capabilities:["chat"],permissions:{network:false},ui:{entry:"index.html",files:["index.html"]}};
  await writeFile(join(dir,"module.json"),JSON.stringify(m));await writeFile(join(dir,"index.html"),"<p>Example</p>");
  const state={modules:[]};await registerModule(state,dir);
  assert.equal((await moduleAsset(state.modules[0],"index.html")).toString(),"<p>Example</p>");
  await writeFile(join(dir,"index.html"),"changed");await assert.rejects(()=>moduleAsset(state.modules[0],"index.html"),/MODULE_CHANGED/);
  unregisterModule(state,"test.example");assert.equal(state.modules.length,0);
  assert.throws(()=>manifest({...m,permissions:{network:true}}));assert.throws(()=>manifest({...m,ui:{entry:"../index.html",files:["../index.html"]}}));
 }finally{await rm(dir,{recursive:true,force:true});}
});
test("model is registered in place and never deleted by unregister",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"local-ai-model-"));
 try{const file=join(dir,"demo.gguf"),data=Buffer.from("synthetic fixture, not a real model");await writeFile(file,data);const x={models:[],activeModel:null};
 await registerModel(x,{modelId:"demo",file,digest:createHash("sha256").update(data).digest("hex")});assert.equal(x.activeModel,"demo");removeModel(x,"demo");assert.equal(x.activeModel,null);await assert.rejects(()=>registerModel(x,{modelId:"demo",file,digest:"0".repeat(64)}),/MODEL_SHA_MISMATCH/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test("structured contract rejects unsupported schemas and validates outputs",()=>{
 const schema={type:"object",required:["answer"],additionalProperties:false,properties:{answer:{type:"string",minLength:1}}};
 checkSchema(schema);assert.equal(matches(schema,{answer:"yes"}),true);assert.equal(matches(schema,{answer:"",extra:1}),false);
 assert.throws(()=>checkSchema({type:"object",$ref:"https://example.invalid"}));
 assert.throws(()=>inference({messages:[{role:"tool",content:"x"}]}));
 assert.throws(()=>runtimeOrigin("https://example.invalid:443"));assert.throws(()=>runtimeOrigin("http://private-ai:8080"));assert.equal(runtimeOrigin("http://private-ai:8080",true).hostname,"private-ai");
 assert.equal(runtimeOrigin("http://host.docker.internal:8097",true).port,"8097");assert.throws(()=>runtimeOrigin("http://host.docker.internal:8097"));assert.throws(()=>runtimeOrigin("http://host.docker.internal.example:8097",true));
});
test("attached llama adapter shares a runtime; schema failure is closed",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"local-ai-runtime-"));
 try{const file=join(dir,"demo.gguf"),keyFile=join(dir,"key"),data=Buffer.from("fixture");await writeFile(file,data);await writeFile(keyFile,"a".repeat(64));const digest=createHash("sha256").update(data).digest("hex");
 const config={models:[{id:"demo",file,sha256:digest,servedId:"existing-demo"}],activeModel:"demo",runtime:{mode:"attached",origin:"http://127.0.0.1:8081",keyFile}};
 let bad=false;const request=async(origin,key,path,opts)=>{assert.equal(origin.hostname,"127.0.0.1");assert.equal(key,"a".repeat(64));if(path==="/v1/models")return {data:[{id:"existing-demo"}]};assert.equal(opts.body.model,"existing-demo");return {choices:[{finish_reason:"stop",message:{content:bad?'{"answer":5}':'{"answer":"ok"}'}}]};};
 const r=new Runtime(config,{dir,request});await r.start();const input={messages:[{role:"user",content:"synthetic"}],schema:{type:"object",required:["answer"],properties:{answer:{type:"string"}}}};
 assert.equal((await r.infer(input)).output.answer,"ok");bad=true;await assert.rejects(()=>r.infer(input),/RUNTIME_SCHEMA_VIOLATION/);assert.equal(r.pending,0);await r.stop();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("internal bridge requires separate service credentials and disables UI by default",async()=>{
 const token="a".repeat(64),serviceKey="b".repeat(64),runtime={status:async()=>({available:true,queueDepth:0}),infer:async()=>({content:"synthetic"})};
 const {server}=createHarness({runtime,loadState:async()=>({modules:[]}),token,serviceKey,internal:true,port:0});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const port=server.address().port,url="http://127.0.0.1:"+port;
 const call=async(path,headers)=>{const {request}=await import("node:http");return new Promise((resolve,reject)=>{const req=request(url+path,{headers},res=>{res.resume();res.on("end",()=>resolve(res.statusCode));});req.on("error",reject);req.end();});};
 try{
  assert.equal((await fetch(url)).status,404);
  assert.equal(await call("/api/service/status",{Host:"local-ai-harness:"+port,Authorization:"Bearer "+token}),401);
  assert.equal(await call("/api/service/status",{Host:"local-ai-harness:"+port,Authorization:"Bearer "+serviceKey}),200);
  assert.equal(await call("/api/service/status",{Host:"local-ai-harness:"+port,Authorization:"Bearer "+serviceKey,Origin:"http://example.invalid"}),401);
  assert.equal(await call("/",{Host:"local-ai-harness:"+port,Authorization:"Bearer "+serviceKey}),404);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test("optional internal dashboard does not leak session token without distinct UI key",async()=>{
 const token="a".repeat(64),serviceKey="b".repeat(64),uiKey="c".repeat(64);
 const runtime={status:async()=>({available:false,queueDepth:0})};
 const {server}=createHarness({runtime,loadState:async()=>({modules:[]}),token,serviceKey,uiKey,internal:true,port:0});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const url="http://127.0.0.1:"+server.address().port;
 try{
  const blocked=await fetch(url);assert.equal(blocked.status,401);assert.equal((await blocked.text()).includes(token),false);
  const authorization="Basic "+Buffer.from("local-ai:"+uiKey).toString("base64");
  const page=await fetch(url,{headers:{Authorization:authorization}});assert.equal(page.status,200);assert.doesNotMatch(await page.text(),new RegExp(token));
  const status=await fetch(url+"/api/status",{headers:{Authorization:authorization,"X-Local-AI-Token":token}});assert.equal(status.status,200);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test("optional home module redirects, unregister restores launcher, and no secret in launcher",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"local-ai-front-")),token="d".repeat(64),state={modules:[],models:[],runtime:{mode:"disabled"}};
 const runtime=new Runtime(state);
 const {server}=createHarness({runtime,loadState:async()=>state,token,port:0});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const url="http://127.0.0.1:"+server.address().port;
 try{
  const manifest={id:"test.explorer",name:"Example <script>",publisher:"Test",version:"0.2.1",apiVersion:"0.2.0",capabilities:["learning"],permissions:{network:false},ui:{entry:"index.html",files:["index.html"]}};
  await writeFile(join(dir,"module.json"),JSON.stringify(manifest));await writeFile(join(dir,"index.html"),"<meta name='local-ai-token' content='__SESSION_TOKEN__'>");
  await registerModule(state,dir);
  const launcher=await (await fetch(url)).text();assert.match(launcher,/Example &lt;script&gt;/);assert.doesNotMatch(launcher,new RegExp(token));
  selectHomeModule(state,manifest.id);const redirect=await fetch(url,{redirect:"manual"});assert.equal(redirect.status,303);assert.equal(redirect.headers.get("location"),"/modules/test.explorer/index.html");
  assert.match(await (await fetch(url)).text(),new RegExp(token));
  await writeFile(join(dir,"index.html"),"changed");assert.match(await (await fetch(url)).text(),/no está disponible/);
  unregisterModule(state,manifest.id);assert.equal(state.homeModule,null);assert.match(await (await fetch(url)).text(),/No hay módulos visuales/);
  assert.throws(()=>selectHomeModule(state,"missing"),/MODULE_UI_REQUIRED/);
 }finally{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});}
});
test("token pieces preserve actual ids and invalid UTF-8 bytes; missing metrics stay null",()=>{
 assert.deepEqual(normalizeTokens({tokens:[{id:12,piece:" hola"},{id:13,piece:[195] },14]}),{count:3,tokens:[{id:12,piece:" hola",bytes:null},{id:13,piece:null,bytes:[195]},{id:14,piece:null,bytes:null}]});
 assert.throws(()=>normalizeTokens({tokens:[{id:1,piece:[999]}]}),/TOKENIZER_RESPONSE_INVALID/);
 assert.deepEqual(runtimeTimings({}),{promptMs:null,generationMs:null,generationTokensPerSecond:null});
 assert.equal(runtimeTimings({timings:{predicted_per_second:12.5}}).generationTokensPerSecond,12.5);
});
test("tokenization uses same local runtime, queues and explicit raw-text settings",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"local-ai-tokenizer-"));
 try{
  const file=join(dir,"model.gguf"),keyFile=join(dir,"key"),data=Buffer.from("fixture");await writeFile(file,data);await writeFile(keyFile,"a".repeat(64));const digest=createHash("sha256").update(data).digest("hex");
  const config={models:[{id:"demo",file,sha256:digest,servedId:"demo"}],activeModel:"demo",runtime:{mode:"attached",origin:"http://127.0.0.1:8081",keyFile}};
  const request=async(origin,key,path,opts)=>{if(path==="/v1/models")return {data:[{id:"demo",meta:{n_params:42}}]};if(path==="/props")return {default_generation_settings:{n_ctx:4096}};assert.equal(path,"/tokenize");assert.deepEqual(opts.body,{content:" hola",add_special:false,parse_special:false,with_pieces:true});return {tokens:[{id:12,piece:" hola"}]};};
  const r=new Runtime(config,{dir,request});await r.start();
  const result=await r.tokenize({text:" hola"});assert.equal(result.count,1);assert.equal(result.modelSha256,digest);assert.equal(result.includesChatTemplate,false);assert.equal(r.pending,0);
  const info=await r.inspect();assert.equal(info.contextTokens,4096);assert.equal(info.contextSource,"runtime");assert.equal(info.parameters,42);
  await assert.rejects(()=>r.tokenize({text:""}),/INVALID_TOKENIZER_TEXT/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("schema subset accepts nullable types, unions, unique items and safe patterns",()=>{
 const nullable={type:["string","null"],enum:["a",null]};checkSchema(nullable);
 assert.equal(matches(nullable,null),true);assert.equal(matches(nullable,"a"),true);assert.equal(matches(nullable,"b"),false);
 const days={type:["integer","null"],minimum:1,maximum:14};checkSchema(days);
 assert.equal(matches(days,null),true);assert.equal(matches(days,15),false);assert.equal(matches(days,"1"),false);
 const enumWithoutNull={type:["string","null"],enum:["a"]};checkSchema(enumWithoutNull);assert.equal(matches(enumWithoutNull,null),false);
 const union={anyOf:[{type:"string",maxLength:2},{type:"null"}]};checkSchema(union);
 assert.equal(matches(union,null),true);assert.equal(matches(union,"ab"),true);assert.equal(matches(union,"abc"),false);
 const facts={type:"array",uniqueItems:true,items:{type:"string",pattern:"^fact_[0-9]+$"}};checkSchema(facts);
 assert.equal(matches(facts,["fact_1","fact_2"]),true);assert.equal(matches(facts,["fact_1","fact_1"]),false);assert.equal(matches(facts,["fact_x"]),false);
 const objects={type:"array",uniqueItems:true,items:{type:"object",properties:{a:{type:"integer"},b:{type:"integer"}}}};checkSchema(objects);
 assert.equal(matches(objects,[{a:1,b:2},{b:2,a:1}]),false);
 checkSchema({type:"string",pattern:"^\\d{4}-\\d{2}-\\d{2}$"});
 for(const pattern of ["^(a+)+$","^a|b$","a+","^a*a*$","^[a$","^(a)\\1$","^a{2,}b+$"])assert.throws(()=>checkSchema({type:"string",pattern}),/INVALID_SCHEMA_PATTERN/,pattern);
 for(const s of [{type:["string","integer"]},{type:["null","string"]},{type:[]},{anyOf:[]},{anyOf:[{type:"null"}],type:"string"},{anyOf:[{type:"string",format:"uri"}]},{}])assert.throws(()=>checkSchema(s),/UNSUPPORTED_SCHEMA/);
 assert.throws(()=>checkSchema({type:"integer",pattern:"^1$"}));assert.throws(()=>checkSchema({type:"string",uniqueItems:true}));
});
test("measure counts the same envelope as infer without generating, through the service route",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"local-ai-measure-"));
 try{
  const file=join(dir,"demo.gguf"),keyFile=join(dir,"key"),data=Buffer.from("fixture");await writeFile(file,data);await writeFile(keyFile,"a".repeat(64));
  const digest=createHash("sha256").update(data).digest("hex"),sent={};let broken=false;
  const request=async(_o,_k,path,opts)=>{
   if(path==="/v1/models")return {data:[{id:"existing-demo"}]};
   if(path==="/props")return broken?{}:{default_generation_settings:{n_ctx:4096}};
   sent[path]=opts.body;
   return path.endsWith("/input_tokens")?{input_tokens:24}:{choices:[{finish_reason:"stop",message:{content:'{"answer":"ok"}'}}]};
  };
  const runtime=new Runtime({models:[{id:"demo",file,sha256:digest,servedId:"existing-demo"}],activeModel:"demo",runtime:{mode:"attached",origin:"http://127.0.0.1:8081",keyFile}},{dir,request});
  await runtime.start();
  const input={modelSha256:digest,messages:[{role:"user",content:"synthetic"}],maxTokens:32,schema:{type:"object",required:["answer"],properties:{answer:{type:"string"}}}};
  assert.deepEqual(await runtime.measure(input),{model:"demo",modelSha256:digest,contextTokens:4096,inputTokens:24,maxOutputTokens:32,includesChatTemplate:true});
  assert.deepEqual(Object.keys(sent),["/v1/chat/completions/input_tokens"]);
  await runtime.infer(input);assert.deepEqual(sent["/v1/chat/completions"],sent["/v1/chat/completions/input_tokens"]);
  await assert.rejects(()=>runtime.measure({...input,modelSha256:"0".repeat(64)}),/MODEL_NOT_ACTIVE/);
  const serviceKey="b".repeat(64),{server}=createHarness({runtime,loadState:async()=>({modules:[]}),token:"c".repeat(64),serviceKey,internal:true,port:0});
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const port=server.address().port,{request:send}=await import("node:http");
  const post=key=>new Promise((resolve,reject)=>{const body=JSON.stringify(input);const req=send({host:"127.0.0.1",port,path:"/api/service/measure",method:"POST",headers:{Host:"local-ai-harness:"+port,Authorization:"Bearer "+key,"Content-Type":"application/json","Content-Length":Buffer.byteLength(body)}},res=>{let raw="";res.on("data",b=>raw+=b);res.on("end",()=>resolve([res.statusCode,JSON.parse(raw)]));});req.on("error",reject);req.end(body);});
  try{
   assert.equal((await post("d".repeat(64)))[0],401);
   const [status,result]=await post(serviceKey);assert.equal(status,200);assert.equal(result.inputTokens,24);
   broken=true;assert.deepEqual(await post(serviceKey),[503,{error:"RUNTIME_RESPONSE_INVALID"}]);
  }finally{await new Promise(resolve=>server.close(resolve));}
  assert.equal(runtime.pending,0);await runtime.stop();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("attached runtime recovers from a failed start, spaces retries and verifies once",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"local-ai-recover-"));
 try{
  const file=join(dir,"demo.gguf"),keyFile=join(dir,"key"),data=Buffer.from("fixture");await writeFile(keyFile,"a".repeat(64));
  const digest=createHash("sha256").update(data).digest("hex");
  const runtime=new Runtime({models:[{id:"demo",file,sha256:digest,servedId:"existing-demo"}],activeModel:"demo",runtime:{mode:"attached",origin:"http://127.0.0.1:8081",keyFile}},{dir,request:async()=>({data:[{id:"existing-demo"}]})});
  try{await runtime.start();assert.fail("must not start without its file");}catch{runtime.failure="LOCAL_OPERATION_FAILED";}
  assert.equal((await runtime.status()).available,false);
  await writeFile(file,data);
  assert.equal((await runtime.status()).available,false,"no retry before the pause ends");
  runtime.retryAt=0;let hashes=0;const verifyFile=runtime.verifyFile.bind(runtime);runtime.verifyFile=()=>{hashes++;return verifyFile();};
  assert.deepEqual((await Promise.all([runtime.verify(),runtime.verify()])).length,2);assert.equal(hashes,1);
  assert.equal((await runtime.status()).available,true);assert.equal(runtime.failure,null);
  await writeFile(file,"tampered");runtime.failure="LOCAL_OPERATION_FAILED";runtime.retryAt=0;
  assert.equal((await runtime.status()).available,false,"a changed file never recovers");
 }finally{await rm(dir,{recursive:true,force:true});}
});
