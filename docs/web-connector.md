# Browser connector v1 (opt-in)

The connector is disabled by default. It is an isolated route family on the existing listener, not a second model or service. Existing local and internal service routes retain their security checks. Set locally, not in Git:

    LOCAL_AI_WEB_CONNECTOR=1
    LOCAL_AI_WEB_ORIGINS=https://lab.auditoria.info

Origins are exact HTTPS scheme/host/port, not URLs with paths. Confirm the real Lab origin. In Docker, the local UI key must be configured and the host mapping must be loopback-only (127.0.0.1:4178). Never expose the port to LAN or Internet. Enable only after local security review and tests.

- Explicit browser gesture: GET /api/web/v1/health. Chrome/Edge may request loopback network permission. No background probing.
- POST /pair requests status, inference and/or module.launch:<registered ID>. The browser holds a random claim secret in RAM; the operator checks the six-digit code and origin in Explorer and approves a subset or denies.
- POST /pair/claim {id,secret}: 202 until approved; single-use token, 30 min, bound to exact origin, revocable and lost on restart. Only hashes retained. No website/backend gets the internal Harness token.
- GET /capabilities returns only authorized status and registered requested modules. POST /infer {prompt,maxTokens,temperature}: 6000 chars, 512 output tokens, one concurrent web request, 30 attempts per session; pinned model SHA. Revocation suppresses in-flight results, not necessarily running computation.
- POST /module/launch {id}: creates local opening request. Open through Explorer or paste the returned local URL in the address bar; no arbitrary process launch or file transfer.
- POST /disconnect {} revokes token. Local-only /api/web-admin/status, /decision, /revoke, /dismiss-launch require existing local UI/session authentication. No CORS on management routes.

No prompts or document content stored by the gateway. All local browser modules are trusted same-origin code, not sandboxed. The web origin and its scripts can see the prompts and responses they handle; use synthetic data in Lab. Registry and origin grants are not tenant authorization. Separate customer installations and credentials are required.

SafeDocs owns extraction, protection and export policy. No document upload, read, jobs or protected result route is exposed. Converted-only Markdown is not a protected result. Approved result transfer remains manual after a qualified SafeDocs release.

Acceptance: node --test; browser LNA, CORS, CSP, exact origins, hostile Host, missing token, expiry, replay, revocation, missing module, runtime loss, traffic and no cloud fallback. No production activation or client data before acceptance. Chrome reference: https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access
