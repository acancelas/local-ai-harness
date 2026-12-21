# Local AI Harness · minimal modular core

Developer preview, API 0.2.0 by Alejandro Cancelas. One local language runtime per installation, independent of optional modules. No proprietary lab or AuditorIA implementation, datasets or prompts are included. No Ollama dependency; llama.cpp is the initial provider. No npm dependencies; Node.js 22+ is required for this source preview.

## Start with nothing installed

```sh
git clone https://github.com/acancelas/local-ai-harness.git
cd local-ai-harness
node cli.mjs init
node --test
node server.mjs
```

Open http://127.0.0.1:4178. The minimal module launcher starts with no models and no modules. No full graphical frontend is included in the core. No SDK, Git checkout of another repo, Clerk login, runtime or network connection is required to start the API and launcher. Stop with Ctrl+C.

## Reuse a model instead of downloading it twice

Obtain or reuse a verified GGUF and compatible llama-server from [llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases). Review binary provenance, license and SHA-256. A recommended starting candidate is [Qwen3 4B GGUF](https://huggingface.co/Qwen/Qwen3-4B-GGUF). Compute the local model hash and compare to the publisher's independently trusted hash before registering. No model weights or binaries are bundled. Download models explicitly from their publishers before registering them; this preview intentionally has no automated downloader. Do not copy existing weights just to register them.

```sh
node cli.mjs model add --id qwen3-4b-q4 --file "/absolute/path/model.gguf" --sha256 "<verified-64-hex-digest>"
node cli.mjs runtime managed --executable "/absolute/path/llama-server" --port 8081
node server.mjs
```

Use actual paths (on Windows, the compatible .exe). Managed mode launches one local llama-server with the registered file and alias, a generated runtime key and offline/no-agent flags. The executable must support the flags used in lib/runtime.mjs; verify with its --help. Model switching: stop the harness, select another verified model with `node cli.mjs model use --id ID`, restart. Removing a registry entry does not delete the GGUF or any user data.

### Attach an existing llama.cpp instead

Do not start a second runtime. For an existing authenticated loopback llama-server, use the actual reported model ID (normally its file path unless configured with --alias):

```sh
node cli.mjs model add --id existing-model --file "/path/to/same.gguf" --sha256 "<verified-digest>" --served-id "<id returned by /v1/models>"
node cli.mjs model use --id existing-model
node cli.mjs runtime attached --origin http://127.0.0.1:8081 --key-file "/path/to/runtime-key"
node server.mjs
```

The attached mode checks the referenced local file hash and the runtime's served model ID. That is not cryptographic attestation of the external process. Keep the existing runtime locked to its verified model and network boundary. The private Docker lab has a separate, opt-in migration overlay in its own repository; the host cannot reach its internal llama.cpp port directly.

## Install only the modules you need

Each module is a trusted local checkout with a manifest. Clone a specific reviewed version separately, then register it:

```sh
node cli.mjs module install --path "../local-ai-module-chat" --trust
node cli.mjs module install --path "../local-ai-module-meetings" --trust
node cli.mjs module remove --id acancelas.private-chat
```

The minimal launcher reads installed manifests dynamically. No module is hardcoded. Install a browser module and optionally make it the home module. The full educational frontend is separate. Browser modules use local static assets pinned by SHA-256 at registration, and changed assets must be explicitly reapproved. CLI and external-app entries supply instructions; the core does not launch arbitrary native module code. Removal unregisters the module, not its checkout or documents. The SDK is for developers and optional CLI clients, not a dependency of the core. See [module contract](docs/modules.md).

## API and security

- Browser/local trusted CLI: GET /api/status, GET /api/models, POST /api/infer (or /api/chat), X-Local-AI-Token from the current terminal session. Token rotates at restart; don't share terminal or commit it.
- Request: messages with text roles; optional model, modelSha256, temperature, maxTokens, seed, schema. Output: content, model, modelSha256, usage, durationMs, doneReason; structured output additionally returns output.
- Structured responses support a documented restricted JSON Schema subset (objects, arrays, primitive types, enum, const, bounds, required and additionalProperties); unsupported constructs such as remote references fail closed. Schema validation is not factual or policy validation.
- Single inference at a time, bounded queue of 8. No tool execution, attachments, automatic cloud fallback or arbitrary remote provider.
- Native service binds to 127.0.0.1 only. Explicit Docker internal mode supports only fixed internal service names and a distinct service key. Its browser UI is disabled unless a separate operator-held Basic key is configured; the private deployment remains responsible for network isolation; see docs/integration.md.
- Static modules are trusted same-origin code, not sandboxed. The CSP blocks external connections and the API has no arbitrary filesystem or network operation. A manifest is not a permission enforcement boundary against a malicious locally executed CLI or browser module.
- No persistent prompt history in the core. Host, runtime, browser and modules have their own storage and logs. Verify outbound network controls and offline operation separately with synthetic data.
- Configuration lives in LOCAL_AI_HOME or ~/.local-ai. Model paths are referenced, not copied. Stop/restart on model/runtime change. Register only one reviewed source at a time. Never use real sensitive content until verified.

This is source-based installation, not a signed desktop installer, model download manager, package marketplace or shared enterprise server. Model and module releases, automatic updates, license approval and platform validation remain release gates. Original code license Apache-2.0 is proposed; no license is granted yet. Upstream models/runtime retain their own terms.

## QA

Run node --test on a real Node 22+ checkout. Mock tests do not establish model quality, offline guarantees or compatibility with a specific llama-server binary. Keep the existing lab intact until its migration smoke tests pass.


## Optional frontends and Explorer API

Install a trusted browser module with `--home` to open it at the root URL. An already registered module can be selected with `node cli.mjs module home --id ID`; use `--clear` to return to the minimal launcher. Removing the selected home module also restores the launcher. Native and container authentication rules remain unchanged. Core never needs any frontend or browser to execute inference.

- GET /api/explore/info: registered models (no paths or secret contents), active runtime information, reported context and metadata when available, OS-visible memory and processor information, modules. Missing fields are null. Container figures are not necessarily physical host figures. Core RSS is not llama.cpp memory.
- POST /api/tokenize: {"text":"example"}; raw-text token IDs and pieces from the loaded llama.cpp tokenizer. This excludes chat template and special tokens. Byte fragments are returned separately. An unsupported tokenizer fails explicitly, without simulated tokens.
- POST /api/infer: existing API unchanged; optional reported runtime timings are returned as nullable fields. Use completion usage and request duration to evaluate actual observations; no inference of hidden reasoning.
- Managed mode supports CLI --context (512–32768; default 4096) after hardware validation and a restart. Attached mode uses the external runtime's own context; no runtime reconfiguration from a browser.

These are additive API 0.2.0 capabilities. There is deliberately no browser API for arbitrary file access, starting executables, registry writes or installing modules. Trusted same-origin modules share local API access and are not a sandbox. See the upstream llama.cpp server API documentation for tokenizer and read-only props: https://github.com/ggml-org/llama.cpp/tree/master/tools/server.



## Optional host preparation and coding evaluation

Use the non-mutating `node tools/host-preflight.mjs plan` and `diagnose` for a new or existing Windows/WSL/Linux host. The optional operator CLI also verifies recovery-artifact integrity, runs explicitly approved llama-bench CPU/GPU tests, imports separately measured NPU results, evaluates synthetic coding questions through the native API and prints a candidate local agent provider configuration. None of these commands installs or deploys software. See [the staged preparation and recovery guide](docs/host-preflight.md). Hardware, offline operation and agent capabilities remain unverified until real host acceptance.
