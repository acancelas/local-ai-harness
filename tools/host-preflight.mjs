import os from "node:os";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { realpath, stat, statfs, readFile, readdir, lstat } from "node:fs/promises";
import { isAbsolute, resolve, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { readState, fileHash } from "../lib/state.mjs";
import { assert, sha, id } from "../lib/contracts.mjs";
import { runtimeOrigin } from "../lib/runtime.mjs";
const exec = promisify(execFile);
const GiB = 1024 ** 3;
const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const run = async (command, args, options = {}) => {
  try {
    const { stdout } = await exec(command, args, { timeout: 5000, maxBuffer: 1024 * 1024, windowsHide: true, ...options });
    return { available: true, stdout };
  } catch { return { available: false, stdout: "" }; }
};
const probe = async (command, args) => (await run(command, args)).available;
const count = async (command, args) => {
  const x = await run(command, args);
  return x.available ? x.stdout.trim().split(/\r?\n/).filter(Boolean).length : null;
};
export async function diagnose() {
  const platform = os.platform();
  const windows = platform === "win32";
  const wsl = platform === "linux" && /microsoft|wsl/i.test(os.release());
  const state = await readState();
  const disk = await statfs(os.homedir()).catch(() => null);
  const gpu = windows
    ? await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name"])
    : await run("lspci", ["-nn"]);
  const npu = windows
    ? await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-PnpDevice -PresentOnly | Where-Object { $_.FriendlyName -match 'NPU|XDNA|IPU' } | Select-Object -ExpandProperty FriendlyName"])
    : { available: platform === "linux", stdout: (await readdir("/dev/accel").catch(() => [])).join("\n") };
  const dockerContext = await run("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]);
  const dockerEndpoint = process.env.DOCKER_HOST || (dockerContext.available ? dockerContext.stdout.trim() : "");
  const dockerLocal = /^(unix:\/\/|npipe:\/\/)/.test(dockerEndpoint);
  return {
    version: 1, platform, wsl, release: os.release(), arch: os.arch(), node: process.version,
    cpu: os.cpus()[0]?.model ?? null, logicalCpus: os.cpus().length,
    visibleMemoryBytes: os.totalmem(), freeMemoryBytes: os.freemem(), homeFilesystemFreeBytes: disk ? disk.bavail * disk.bsize : null,
    amdGraphicsReported: gpu.available ? /AMD|Radeon|ATI/i.test(gpu.stdout.split("\n").filter(x => windows || /VGA|Display|3D controller/i.test(x)).join("\n")) : null,
    npuDeviceReported: npu.available ? Boolean(npu.stdout.trim()) : null,
    tools: { docker: await probe("docker", ["--version"]), vulkan: await probe("vulkaninfo", ["--summary"]), rocm: await probe("rocminfo", []), wsl: windows ? await probe("wsl.exe", ["--status"]) : null },
    inventory: { dockerLocal, dockerRunning: dockerLocal ? await count("docker", ["ps", "-q"]) : null, dockerContainers: dockerLocal ? await count("docker", ["ps", "-aq"]) : null, dockerVolumes: dockerLocal ? await count("docker", ["volume", "ls", "-q"]) : null, runtimeMode: state.runtime.mode, registeredModels: state.models.length, registeredModules: state.modules.length, activeModel: state.activeModel, activeModelSha256: state.models.find(m => m.id === state.activeModel)?.sha256 ?? null },
    accelerationVerified: false, offlineVerified: false, recoveryVerified: false
  };
}
export function plan(report) {
  return {
    version: 1, mode: "dry-run", executionApproved: false, existingRuntime: report.inventory.runtimeMode,
    gates: ["Inventory all native and WSL services, GPU drivers, repositories and local changes", "Locate the existing model process and verified artifact; do not start a parallel server", "Create encrypted recoverable backups and restore a disposable fixture", "Approve a maintenance window and isolate synthetic benchmark workload", "Establish a Windows baseline before external Ubuntu boot", "Verify offline transport, workload isolation and service continuity", "Obtain separate approval for every runtime, agent, or OS change"],
    candidates: [
      { backend: "cpu", status: "candidate", runtime: "llama.cpp" },
      { backend: "vulkan", status: "unverified", runtime: "llama.cpp" },
      { backend: "rocm", status: "unverified", runtime: "llama.cpp" },
      { backend: "npu", status: "external-validation-required", runtime: "AMD Ryzen AI Software; model format may differ" }
    ],
    initialModel: "reuse the existing verified small GGUF", contextTokens: 4096,
    memoryConstrained: report.visibleMemoryBytes < 40 * GiB,
    action: "No changes made; no installation command is generated or executed."
  };
}
async function verifiedFile(path, digest) {
  sha(digest);
  assert(typeof path === "string" && isAbsolute(path), "ABSOLUTE_PATH_REQUIRED");
  const actual = await realpath(path);
  const info = await stat(actual);
  assert(info.isFile() && await fileHash(actual) === digest, "ARTIFACT_SHA_MISMATCH");
  return { path: actual, bytes: info.size };
}
export function benchmarkArgs(model, backend, layers) {
  assert(["cpu", "vulkan", "rocm"].includes(backend), "UNSUPPORTED_BENCHMARK_BACKEND");
  assert(Number.isInteger(layers) && (backend === "cpu" ? layers === 0 : layers >= 1 && layers <= 999), "INVALID_GPU_LAYERS");
  return ["-m", model, "-ngl", String(layers), "-p", "512", "-n", "128", "-r", "3", "-o", "json"];
}
export function benchmarkRows(raw, layers) {
  const rows = JSON.parse(raw);
  assert(Array.isArray(rows) && rows.length === 2, "INVALID_BENCHMARK_OUTPUT");
  const clean = rows.map(r => {
    assert(Number(r.n_gpu_layers) === layers && number(r.avg_ts) !== null && r.avg_ts > 0, "BENCHMARK_CONFIGURATION_MISMATCH");
    assert((Number(r.n_prompt) === 512 && Number(r.n_gen) === 0) || (Number(r.n_prompt) === 0 && Number(r.n_gen) === 128), "UNEXPECTED_BENCHMARK_CASE");
    return { promptTokens: Number(r.n_prompt), generationTokens: Number(r.n_gen), averageTokensPerSecond: r.avg_ts, stddevTokensPerSecond: number(r.stddev_ts), gpuLayersRequested: layers };
  });
  assert(clean.some(x => x.promptTokens === 512) && clean.some(x => x.generationTokens === 128), "MISSING_BENCHMARK_CASE");
  return clean;
}
export async function benchmark(v) {
  assert(v.approve === true && v.idle === true, "EXPLICIT_APPROVAL_AND_IDLE_WINDOW_REQUIRED");
  const model = await verifiedFile(v.model, v["model-sha"]);
  assert(model.path.toLowerCase().endsWith(".gguf"), "GGUF_REQUIRED");
  const executable = await verifiedFile(v.executable, v["executable-sha"]);
  assert(os.freemem() >= model.bytes + 4 * GiB, "INSUFFICIENT_FREE_MEMORY");
  const layers = Number(v.layers ?? (v.backend === "cpu" ? 0 : 999));
  const args = benchmarkArgs(model.path, v.backend, layers);
  // No shell, no model download, no server, no user prompts, no inherited API tokens.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|SystemRoot|WINDIR|TEMP|TMP|HOME|USERPROFILE|LD_LIBRARY_PATH|ROCM_PATH|HIP_PATH|VK_ICD_FILENAMES)$/i.test(k)));
  const start = performance.now();
  const output = await run(executable.path, args, { timeout: 600000, maxBuffer: 4 * 1024 * 1024, env });
  assert(output.available, "BENCHMARK_FAILED_OR_TIMED_OUT");
  return { version: 1, backendRequested: v.backend, backendVerified: false, modelSha256: v["model-sha"], executableSha256: v["executable-sha"], elapsedMs: Math.round(performance.now()-start), rows: benchmarkRows(output.stdout, layers), freeMemoryAfterBytes: os.freemem(), powerWatts: null, temperatureC: null, peakMemoryBytes: null };
}
export function agentConfig({ origin, model, context, output }) {
  const local = runtimeOrigin(origin, false);
  id(model);
  assert(Number.isInteger(context) && context >= 512 && context <= 32768 && Number.isInteger(output) && output >= 1 && output < context, "INVALID_AGENT_LIMITS");
  return {
    // Candidate only: validate against the installed OpenCode version and isolate outbound traffic.
    model: "local/coder",
    providers: { local: { name: "Local runtime", package: "@opencode/ai/providers/openai-compatible", settings: { baseURL: local.origin + "/v1", apiKey: "{env:LOCAL_API_KEY}" }, models: { coder: { modelID: model, capabilities: { tools: false, input: ["text"], output: ["text"] }, limit: { context, output } } } } }
  };
}
const codingCases = [
  { prompt: "What integer does JavaScript return for [1,2,3].map(x => x*2).reduce((a,b)=>a+b,0)? Reply only with the integer.", expected: "12" },
  { prompt: "In PHP, what is the name of the operator in $x ?? $default? Reply exactly: null coalescing, ternary, or spaceship.", expected: "null coalescing" },
  { prompt: "A SQL query uses WHERE status = 'active' AND deleted_at IS NULL. Should a row with active status and a non-null deleted_at be returned? Reply only yes or no.", expected: "no" }
];
function harnessRequest(url, options) {
  return new Promise((resolve,reject) => {
    const req = http.request(url,{method:options.method,headers:options.headers,agent:false,signal:options.signal},res=>{
      const chunks=[]; let size=0;
      res.on("data",chunk=>{ size+=chunk.length; if(size>2*1024*1024)res.destroy(new Error("HARNESS_RESPONSE_TOO_LARGE")); else chunks.push(chunk); });
      res.on("error",reject);
      res.on("end",()=>resolve({ok:res.statusCode===200,json:async()=>JSON.parse(Buffer.concat(chunks).toString("utf8"))}));
    });
    req.on("error",reject); req.end(options.body);
  });
}
export async function codingEvaluation(v, request = harnessRequest) {
  assert(v.approve === true, "EXPLICIT_APPROVAL_REQUIRED");
  const token = process.env.LOCAL_AI_TOKEN;
  assert(typeof token === "string" && /^[a-f0-9]{64}$/.test(token), "HARNESS_SESSION_TOKEN_REQUIRED");
  const model = id(v.model), digest = sha(v["model-sha"]);
  const rows = [];
  for (const [index, item] of codingCases.entries()) {
    const start = performance.now();
    const res = await request("http://127.0.0.1:4178/api/infer", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(240000),
      headers: {"Content-Type":"application/json","X-Local-AI-Token":token},
      body: JSON.stringify({ model, modelSha256:digest, messages:[{role:"user",content:item.prompt}], temperature:0, seed:42,maxTokens:64 })
    });
    assert(res.ok, "HARNESS_INFERENCE_FAILED");
    const result = await res.json();
    assert(result.model === model && result.modelSha256 === digest && typeof result.content === "string", "HARNESS_MODEL_MISMATCH");
    rows.push({case:index+1,passed:result.doneReason === "stop" && result.content.trim().toLowerCase() === item.expected,elapsedMs:Math.round(performance.now()-start),outputTokens:number(result.usage?.outputTokens),generationTokensPerSecond:number(result.timings?.generationTokensPerSecond)});
  }
  return {version:1,model,modelSha256:digest,rows,passed:rows.filter(r=>r.passed).length,total:rows.length,agentCapabilityVerified:false,offlineVerified:false};
}
export function normalizeNpuReport(report) {
  assert(report.version === 1 && report.backend === "npu" && report.runtime === "amd-ryzen-ai" && typeof report.runtimeVersion === "string" && /^\d+(\.\d+){1,3}$/.test(report.runtimeVersion), "INVALID_NPU_REPORT");
  const modelSha256 = sha(report.modelSha256), evidenceSha256 = sha(report.evidenceSha256);
  assert(number(report.promptTokensPerSecond) > 0 && number(report.generationTokensPerSecond) > 0 && Number.isInteger(report.contextTokens) && report.contextTokens >= 512 && report.contextTokens <= 131072, "INVALID_NPU_METRICS");
  return {version:1,backend:"npu",runtime:report.runtime,runtimeVersion:report.runtimeVersion,modelSha256,evidenceSha256,contextTokens:report.contextTokens,promptTokensPerSecond:report.promptTokensPerSecond,generationTokensPerSecond:report.generationTokensPerSecond,backendVerified:false,comparableToGguf:false};
}
export async function recoveryCheck(manifestPath) {
  const file = await realpath(manifestPath);
  const root = resolve(file, "..");
  const info = await stat(file);
  assert(info.isFile() && info.size <= 1024 * 1024, "INVALID_RECOVERY_MANIFEST");
  const manifest = JSON.parse(await readFile(file, "utf8"));
  const categories = ["harness-state", "service-config", "database", "repository-changes", "host-inventory"];
  assert(manifest.version === 1 && Array.isArray(manifest.artifacts) && manifest.artifacts.length <= 1000, "INVALID_RECOVERY_MANIFEST");
  const verified = new Set(), paths = new Set();
  for (const artifact of manifest.artifacts) {
    assert(categories.includes(artifact.category) && typeof artifact.path === "string" && !isAbsolute(artifact.path), "INVALID_RECOVERY_ARTIFACT");
    const candidate = resolve(root, artifact.path);
    const rel = relative(root, candidate);
    assert(rel && !rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel), "RECOVERY_PATH_ESCAPE");
    assert(!(await lstat(candidate)).isSymbolicLink() && await realpath(candidate) === candidate, "RECOVERY_SYMLINK");
    assert(!paths.has(candidate), "DUPLICATE_RECOVERY_ARTIFACT");
    paths.add(candidate);
    await verifiedFile(candidate, artifact.sha256);
    verified.add(artifact.category);
  }
  return { version: 1, integrityVerified: categories.every(c => verified.has(c)), missingCategories: categories.filter(c => !verified.has(c)), artifactsChecked: manifest.artifacts.length, restoreVerified: false, executionApproved: false };
}
async function main() {
  const [command = "plan", ...args] = process.argv.slice(2);
  const options = Object.fromEntries(["model","model-sha","executable","executable-sha","backend","layers","origin","context","output","manifest"].map(k => [k,{type:"string"}]));
  options.approve = {type:"boolean"}; options.idle = {type:"boolean"};
  const { values: v } = parseArgs({args,options,strict:true});
  let result;
  if (command === "diagnose") result = await diagnose();
  else if (command === "plan") result = plan(await diagnose());
  else if (command === "benchmark") result = await benchmark(v);
  else if (command === "agent-config") result = agentConfig({origin:v.origin,model:v.model,context:Number(v.context),output:Number(v.output)});
  else if (command === "coding-eval") result = await codingEvaluation(v);
  else if (command === "npu-report") {
    const file = await realpath(v.manifest);
    assert((await stat(file)).size <= 1024 * 1024, "INVALID_NPU_REPORT");
    result = normalizeNpuReport(JSON.parse(await readFile(file,"utf8")));
  }
  else if (command === "recovery-check") result = await recoveryCheck(v.manifest);
  else throw new Error("UNKNOWN_PREFLIGHT_COMMAND");
  console.log(JSON.stringify(result,null,2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(/^[A-Z_]+$/.test(error.message) ? error.message : "PREFLIGHT_FAILED"); process.exitCode = 1; });
}
