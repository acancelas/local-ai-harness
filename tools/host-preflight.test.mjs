import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { plan, benchmarkArgs, benchmarkRows, benchmark, recoveryCheck, agentConfig, codingEvaluation, normalizeNpuReport } from "./host-preflight.mjs";
const hash = createHash("sha256").update("fixture").digest("hex");
test("dry-run never grants execution", () => {
  const x = plan({inventory:{runtimeMode:"attached"},visibleMemoryBytes:32*1024**3});
  assert.equal(x.executionApproved,false);
  assert.equal(x.existingRuntime,"attached");
  assert.equal(x.memoryConstrained,true);
});
test("benchmark uses bounded arguments and rejects unsupported backends", async () => {
  assert.deepEqual(benchmarkArgs("test.gguf","cpu",0),["-m","test.gguf","-ngl","0","-p","512","-n","128","-r","3","-o","json"]);
  assert.throws(()=>benchmarkArgs("test.gguf","npu",1));
  assert.throws(()=>benchmarkArgs("test.gguf","cpu",1));
  await assert.rejects(benchmark({approve:true}),/APPROVAL/);
});
test("benchmark validates paired measurements and never infers device use", () => {
  const rows = [{n_gpu_layers:0,n_prompt:512,n_gen:0,avg_ts:100,stddev_ts:2},{n_gpu_layers:0,n_prompt:0,n_gen:128,avg_ts:20}];
  assert.equal(benchmarkRows(JSON.stringify(rows),0)[1].averageTokensPerSecond,20);
  assert.throws(()=>benchmarkRows(JSON.stringify(rows),999));
  assert.throws(()=>benchmarkRows(JSON.stringify([rows[0],rows[0]]),0));
});
test("agent candidate cannot use remote origin or plain credentials", () => {
  const cfg = agentConfig({origin:"http://127.0.0.1:8081",model:"coder",context:4096,output:512});
  assert.equal(cfg.providers.local.settings.apiKey,"{env:LOCAL_API_KEY}");
  assert.equal(cfg.providers.local.models.coder.capabilities.tools,false);
  assert.throws(()=>agentConfig({origin:"https://example.com:443",model:"coder",context:4096,output:512}));
});
test("recovery verifies artifact bytes but never claims restoration", async () => {
  const dir = await mkdtemp(join(tmpdir(),"local-ai-recovery-"));
  try {
    await writeFile(join(dir,"data"),"fixture");
    for (const category of ["harness-state","service-config","database","repository-changes","host-inventory"]) await writeFile(join(dir,category),"fixture");
    const file=join(dir,"manifest.json");
    await writeFile(file,JSON.stringify({version:1,artifacts:["harness-state","service-config","database","repository-changes","host-inventory"].map(category=>({category,path:category,sha256:hash}))}));
    const report=await recoveryCheck(file);
    assert.equal(report.integrityVerified,true);
    assert.equal(report.restoreVerified,false);
    await writeFile(file,JSON.stringify({version:1,artifacts:[{category:"database",path:"../data",sha256:hash}]}));
    await assert.rejects(recoveryCheck(file),/ESCAPE/);
    await writeFile(file,JSON.stringify({version:1,artifacts:[{category:"database",path:"data",sha256:"0".repeat(64)}]}));
    await assert.rejects(recoveryCheck(file),/MISMATCH/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
test("coding evaluation sends only synthetic prompts and validates active model identity", async () => {
  const old=process.env.LOCAL_AI_TOKEN;
  process.env.LOCAL_AI_TOKEN="a".repeat(64);
  try {
    let count=0;
    const mock=async (url, opts)=>{
      assert.equal(url,"http://127.0.0.1:4178/api/infer");
      assert.equal(opts.redirect,"error");
      assert.equal(JSON.parse(opts.body).modelSha256,hash);
      return {ok:true,json:async()=>({model:"coder",modelSha256:hash,content:["12","null coalescing","no"][count++],doneReason:"stop"})};
    };
    const result=await codingEvaluation({approve:true,model:"coder","model-sha":hash},mock);
    assert.equal(result.passed,3);
    assert.equal(result.agentCapabilityVerified,false);
    await assert.rejects(codingEvaluation({approve:true,model:"coder","model-sha":hash},async()=>({ok:true,json:async()=>({model:"wrong"})})),/MISMATCH/);
  } finally { if(old===undefined)delete process.env.LOCAL_AI_TOKEN;else process.env.LOCAL_AI_TOKEN=old; }
});
test("NPU results preserve provenance but are not comparable or attested", () => {
  const report={version:1,backend:"npu",runtime:"amd-ryzen-ai",runtimeVersion:"1.9.0",modelSha256:hash,evidenceSha256:hash,contextTokens:4096,promptTokensPerSecond:20,generationTokensPerSecond:10};
  assert.equal(normalizeNpuReport(report).backendVerified,false);
  assert.equal(normalizeNpuReport(report).comparableToGguf,false);
  assert.throws(()=>normalizeNpuReport({...report,generationTokensPerSecond:null}));
});
