# Host preparation and local coding evaluation

This is a portable, opt-in operator toolkit for Windows 11, WSL2 and native Ubuntu 24.04. It adds no dependency, service, provider, scheduler, network listener, installation or deployment. Run from a reviewed checkout with Node 22+. It does not replace the registry, runtime, SDK, private Lab or external agent orchestration.

## Stage 0: exact-source QA in a disposable checkout

Run `node --test` before using any command. The fixtures do not establish device acceleration, model quality, offline guarantees or Windows compatibility. Do not overwrite a working checkout or use force/reset. Keep all receipts, paths, inventories and credentials outside Git. Store the commit, OS build, driver and runtime versions in the private evidence record.

## Stage 1: non-mutating host preflight

```sh
node tools/host-preflight.mjs diagnose
node tools/host-preflight.mjs plan
```

Run separately in native Windows and the existing WSL distribution. On native Ubuntu repeat from the external system only after explicit boot authorization. OS-visible RAM/disk are not necessarily physical host totals. A GPU/NPU device or installed CLI is only a discovery signal. Docker counts are collected only for a local socket context; unavailable probes are null/false. Inspect actual service names, health, listeners, volumes, WSL distributions, repository status and Git worktrees privately; these commands deliberately do not export secrets, full service lists, paths, environment or logs. Do not start a stopped service merely to inventory it.

For a 32 GiB-class APU begin with the existing verified small GGUF and 4096 context. Reserve capacity for OS, Docker and applications; do not infer free RAM from nominal VRAM. Prefer one runtime. Existing authenticated loopback llama-server can be attached following the main README, without copying weights. Docker-private runtimes must stay private; do not expose ports or create a second runtime to bypass isolation.

## Stage 2: recovery gate (no automatic backup or restore)

Before changing anything, identify host and WSL service definitions, Docker volumes and databases, local uncommitted changes, model/binary manifests, registry, secrets and authentication recovery. Make application-consistent encrypted backups to a separate device under operator control. Use the existing service-specific export and recovery procedure, SQLite online backup or a verified consistent snapshot, never a blind copy of a live DB. Include WSL export only in a separately approved quiet window. Protect credentials separately; no raw tokens in receipts. Validate disk capacity and encryption recovery keys; do not change disks, partitions, bootloader, firmware, BitLocker, WSL, Docker, services or accounts in this phase.

A local manifest can verify the bytes of already-created export artifacts. Paths are relative to the manifest directory, must be distinct and may not escape that directory or resolve through symlinks. Example structure (replace every placeholder with independently recorded SHA-256):

```json
{"version":1,"artifacts":[
 {"category":"harness-state","path":"state-backup.enc","sha256":"<sha256>"},
 {"category":"service-config","path":"services.enc","sha256":"<sha256>"},
 {"category":"database","path":"databases.enc","sha256":"<sha256>"},
 {"category":"repository-changes","path":"worktrees.enc","sha256":"<sha256>"},
 {"category":"host-inventory","path":"inventory.enc","sha256":"<sha256>"}
]}
```

`node tools/host-preflight.mjs recovery-check --manifest /absolute/private/manifest.json`

Byte integrity is not authenticity or successful restoration. Restore into a disposable isolated directory/VM and verify schema, data counts, model digest, service configuration, user access and clean restart. Record the evidence and independently verify actual services after any approved rollback. Never restore over live data. Failure or missing evidence blocks runtime or OS changes. For external Ubuntu, first prove how to return to the original Windows boot and services without touching the internal disk. Confirm existing backup restore and service acceptance with the owner before changing boot state.

## Stage 3: approved CPU/GPU measurements

Only after a separate approval, idle maintenance window and recovery evidence, use a previously obtained, reviewed, independently hash-verified llama-bench build and existing GGUF. Use the identical GGUF, prompt (512 tokens), generation (128), repetitions (3), power profile and comparable context for each run. Run one benchmark at a time; stop if other workloads are affected. Ensure a safe thermal/power profile and enough free memory; the tool requires model bytes plus 4 GiB free, which is only a conservative minimum, not a RAM guarantee. Do not use a production runtime concurrently. Verify the selected binary, DLL/shared-library provenance and supported flags first; no automatic download, arbitrary extra CLI flags or package installation.

```sh
node tools/host-preflight.mjs benchmark --backend cpu --layers 0 --model /absolute/model.gguf --model-sha VERIFIED_HASH --executable /absolute/llama-bench --executable-sha VERIFIED_HASH --approve --idle
node tools/host-preflight.mjs benchmark --backend vulkan --layers 999 --model /absolute/model.gguf --model-sha VERIFIED_HASH --executable /absolute/llama-bench --executable-sha VERIFIED_HASH --approve --idle
node tools/host-preflight.mjs benchmark --backend rocm --layers 999 --model /absolute/model.gguf --model-sha VERIFIED_HASH --executable /absolute/llama-bench --executable-sha VERIFIED_HASH --approve --idle
```

On Windows use absolute Windows paths and the .exe; choose the appropriate already-validated backend build. No assumption that ROCm works in Windows or WSL. Validate AMD support matrix for the actual OS, kernel and APU before acquiring any software. Backend labels and GPU layer requests are not device attestation; independently inspect the pinned binary's diagnostics and observed GPU utilization/offload. A fallback to CPU is a failed GPU test. The output excludes device identifiers and raw stderr; capture diagnostic evidence privately via a separate approved vendor probe. Record peak total memory, thermal and power measurements independently; unavailable measurements stay null. Do not compare synthetic throughput to agent task throughput.

Reference: [llama-bench](https://github.com/ggml-org/llama.cpp/tree/master/tools/llama-bench), [AMD Ryzen AI Linux](https://ryzenai.docs.amd.com/en/latest/linux.html).

### NPU

No GGUF-to-NPU assumption or fake NPU benchmark. AMD's supported Ryzen AI LLM flow uses compatible preprocessed models and a distinct runtime; Ubuntu support and RAM requirements depend on the pinned version (AMD recommends 64 GB in the referenced Linux guide). The 32 GiB host is an experiment, not an accepted configuration. Follow the [vendor NPU procedure](https://ryzenai.docs.amd.com/en/latest/llm_linux.html) only after approval and compatibility review. Record actual NPU activity, runtime, artifact digest and repeatable measurements with the vendor's tooling. Import a private report:

```json
{"version":1,"backend":"npu","runtime":"amd-ryzen-ai","runtimeVersion":"1.9.0","modelSha256":"<sha256>","evidenceSha256":"<sha256>","contextTokens":4096,"promptTokensPerSecond":0,"generationTokensPerSecond":0}
```

`node tools/host-preflight.mjs npu-report --manifest /absolute/private/npu-report.json`

Replace zeros with actual positive measurements; the import validates format and does not attest hardware or verify the source evidence. Different model formats/tokenizers are not directly comparable. Preserve actual evidence independently. No NPU drivers or runtime installation is included.

## Stage 4: local coding

With an already running trusted native Harness and its session token in LOCAL_AI_TOKEN (set securely using the local shell, never in the command line, repository or shared terminal), run only after separate authorization:

```sh
node tools/host-preflight.mjs coding-eval --model REGISTERED_ID --model-sha VERIFIED_HASH --approve
```

Three fixed synthetic questions check basic correctness and latency through the existing authenticated API. No source code, actual repository or generated commands are executed. This is a smoke test, not a coding-agent quality benchmark. Follow with synthetic worktrees covering edits/tests, instruction adherence, tool calling, error handling, retries and protected paths, scoring against hidden tests. No autonomous commits or pushes.

An agent needing OpenAI-compatible streaming/tool calls cannot treat the Harness /api/infer API as an OpenAI server. Generate a candidate OpenCode provider fragment for an **already authorized authenticated loopback llama-server**:

```sh
node tools/host-preflight.mjs agent-config --origin http://127.0.0.1:8081 --model SERVED_MODEL_ID --context 4096 --output 512
```

JSON is printed only; apply manually to an isolated profile, check against the installed version's [provider configuration](https://opencode.ai/docs/models/), and provide LOCAL_API_KEY securely. Tools are declared unavailable by default; this configuration is a text-only candidate, not an agent sandbox. Direct runtime access bypasses Harness queue, model integrity and schema enforcement, so never reuse private Lab credentials or reach the internal Docker runtime. Use an approved standalone/attached runtime and verify the actual served model, bound socket, auth and exclusive access. Do not use an agent on sensitive repositories until outbound network denial (including telemetry, update/plugin discovery, fallbacks and DNS) is independently tested, with OS-level project isolation, no inherited cloud keys and least privilege. Codex/Claude clients need their actual pinned API protocol and tool-calling compatibility verified; no claim that chat-completions compatibility implies Responses or Messages API support. Do not modify the existing client/profile. An external orchestrator may consume the Harness native contract or SDK, but task authority, permissions, audit and execution remain outside the core.

## Stage 5: decision and acceptance

Compare Windows CPU/GPU first, then external Ubuntu after gated restore/boot plan. Record exact source SHA, executable and model digests, hardware identity privately, actual backend proof, three repeats, memory/thermal/power, synthetic quality, network-denial and service continuity. Approve only a measured, repeatable benefit with a working recovery path. Any missing measurement stays unknown. No automatic decision or migration. No deployment, no cloud fallback, no new inbound access, no CI jobs.
