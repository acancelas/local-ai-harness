# Local AI Harness

Developer preview 0.1.0 — by Alejandro Cancelas. A small, real local inference platform designed for demonstrations and learning. Not a signed installer, enterprise server or security certification.

The harness talks to Ollama only on 127.0.0.1:11434 and serves an authenticated session API on 127.0.0.1:4178. Private Chat is the first browser module. Private Meetings uses the same API for optional summaries. No model is downloaded by the harness. No cloud API keys, analytics, tool execution, automatic module installation or persistent chat history.

## Quick start (Windows / macOS / Linux)

Install [Node.js 22+](https://nodejs.org/) and [Ollama](https://ollama.com/download) using their official instructions. Review the [Qwen3 4B model](https://ollama.com/library/qwen3:4b), license and machine capacity. Use a smaller approved local tag if necessary. The model weights are about 2.5 GB for this tag; runtime memory is additional.

Clone into the same parent directory (run in Terminal or PowerShell):

```sh
git clone https://github.com/acancelas/local-ai-sdk.git
git clone https://github.com/acancelas/local-ai-harness.git
git clone https://github.com/acancelas/local-ai-module-chat.git
git clone https://github.com/acancelas/local-ai-module-meetings.git
cd local-ai-harness
```

With Ollama running, download once and inspect the local model list:

```sh
ollama pull qwen3:4b
ollama list
node --test
node server.mjs
```

Open **http://127.0.0.1:4178** (use the numeric address, not localhost). Select the installed model, submit a synthetic prompt and review the response. Stop with Ctrl+C. Restarting invalidates the ephemeral session token. If models are absent, check Ollama and its local tag; the harness never pulls a missing model.

Before disconnecting the network, check the installed model and disable cloud functionality in your Ollama configuration where supported; see [local FAQ](https://docs.ollama.com/faq) and [cloud FAQ](https://docs.ollama.com/cloud/faq). Ollama has cloud models; merely using its localhost API does not prove offline execution. Start with reviewed local weights, block outbound traffic for the runtime as appropriate, then perform a real offline demonstration with synthetic data. The harness explicitly rejects cloud-named tags and only uses locally installed allowlisted models; these are defense-in-depth, not a proof of air-gapping. Do not bind either service to a public or LAN interface.

Optional model allowlist (example, only after confirming local tags and available memory):

```sh
LOCAL_AI_MODELS=qwen3:4b,qwen3:1.7b node server.mjs
```

PowerShell:

```powershell
$env:LOCAL_AI_MODELS = "qwen3:4b,qwen3:1.7b"
node server.mjs
```

## API and modules

The SDK at the adjacent repository provides the client. The current session token is displayed in the harness terminal; only use it in a trusted local shell. See [SDK](https://github.com/acancelas/local-ai-sdk). Module manifests are displayed by `/api/status` (session token required); only known checked-out UI files are served. No arbitrary modules, URLs, remote code or model tools run through this preview.

```
GET /api/status
GET /api/models
POST /api/chat   {"model":"qwen3:4b","messages":[{"role":"user","content":"Hello"}]}
```

All API routes require header `X-Local-AI-Token`. Direct browser access via the local UI uses the ephemeral token embedded in the page. One request at a time; no automatic cloud fallback.

## Security / limitations

Loopback, origin/Host checks, no redirects, short-lived session token, bounded text and response, no prompt logging by this code. These do not protect against local malware, malicious local modules, Ollama itself, browser extensions, OS caches, swap or logs. Review the installed runtime and network controls. For confidential data, validate permissions, data lifecycle, model quality and actual network behavior first. No remote or multi-user deployment. No packaged installers yet. Nemotron and other providers are not supported or benchmarked by this version.

## Testing

`node --test` tests the local HTTP server using a mock runtime (not actual LLM performance). See [demo checklist](docs/demo.md). Run real hardware smoke tests before showing results externally.

Original source license: Apache-2.0 proposed; owner approval and LICENSE publication pending. Model and runtime terms are separate.
