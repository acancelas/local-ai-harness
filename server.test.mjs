import test from "node:test";
import assert from "node:assert/strict";
import { createHarness } from "./server.mjs";
const token="a".repeat(64);
test("loopback API with mock runtime: auth, origin, validation and response",async()=>{
 const runtime={models:async()=>[{name:"qwen3:4b",size:1}],chat:async(model,messages)=>({model,content:"Synthetic response to: "+messages.at(-1).content})};
 const {server}=createHarness({runtime,token,port:0});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port;
 try {
  assert.equal((await fetch(url+"/api/models")).status,401);
  assert.equal((await fetch(url+"/api/models",{headers:{"X-Local-AI-Token":token,Origin:"https://example.com"}})).status,403);
  const headers={"X-Local-AI-Token":token,"Content-Type":"application/json"};
  const models=await (await fetch(url+"/api/models",{headers})).json();
  assert.equal(models.models[0].name,"qwen3:4b");
  const invalid=await fetch(url+"/api/chat",{method:"POST",headers,body:JSON.stringify({model:"model:cloud",messages:[{role:"user",content:"test"}]})});
  assert.equal(invalid.status,400);
  const ok=await fetch(url+"/api/chat",{method:"POST",headers,body:JSON.stringify({model:"qwen3:4b",messages:[{role:"user",content:"test"}]})});
  assert.equal(ok.status,200);assert.equal((await ok.json()).content,"Synthetic response to: test");
 } finally {await new Promise(resolve=>server.close(resolve));}
});
