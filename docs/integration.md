# Local-only and Docker transition

Native mode listens on 127.0.0.1:4178 and authenticates local clients with a session token. Managed llama.cpp listens on 127.0.0.1:8081 by default. Attached mode accepts a numeric loopback URL and a key file, never starts a second model process.

For a trusted Docker Compose private network only, set LOCAL_AI_INTERNAL_NETWORK=1 and LOCAL_AI_ATTACH_ORIGIN to http://private-ai:8080 or http://llama-runtime:<port>. Also supply LOCAL_AI_ATTACH_MODEL_ID, LOCAL_AI_ATTACH_MODEL_FILE (absolute mounted path), LOCAL_AI_ATTACH_MODEL_SHA256, LOCAL_AI_ATTACH_SERVED_ID, LOCAL_AI_RUNTIME_KEY_FILE and LOCAL_AI_SERVICE_KEY_FILE. The latter is a separate 64-character lowercase hex secret file. The runtime key and GGUF are mounted read-only. By default the internal mode disables the UI and does not require any host port. To enable the optional local browser UI, configure a distinct 64-hex LOCAL_AI_UI_KEY_FILE and publish only 127.0.0.1:4178:4178 in a controlled overlay. Browser Basic authentication uses username local-ai and the separate UI key as password; the service key never grants browser access. Do not expose the port to the LAN or internet. Host-header checks alone are not authorization. Inside the network the authenticated server-only routes are GET /api/service/status and POST /api/service/infer via Host local-ai-harness:4178; no browser origin is accepted there. The service key is never embedded in HTML. The separate lab consumes these routes, with its own data and authorization boundaries. Use a protected internal network and no cloud fallback.

Internal mode uses the environment's active model without copying it. Restart after any change. An external runtime identity check is not process attestation. Test /v1/models exact ID against the actual pinned runtime and verify offline behavior. The Lab overlay is not a production deployment and must be applied explicitly after backup.

The optional local browser endpoint now provides a minimal launcher; register a trusted browser module and explicitly select it as home if a full interface is needed. Use the existing separate Basic UI key in internal mode. No new network exposure or deployment is required by this source change.

## Optional authorized web access

See [web-connector.md](web-connector.md). Disabled by default; enable only on a verified loopback installation.
