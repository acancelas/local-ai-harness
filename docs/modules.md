# Module contract 0.2.0

A module is optional. Its root contains module.json. Example:

```json
{"id":"acancelas.example","name":"Example","publisher":"Alejandro Cancelas","version":"0.2.0","apiVersion":"0.2.0","capabilities":["chat"],"permissions":{"network":false,"nativeExecution":false},"kind":"browser","ui":{"entry":"public/index.html","files":["public/index.html","public/app.js"]}}
```

Entry HTML includes a meta element with name local-ai-token and content __SESSION_TOKEN__. Use relative assets, /api/infer on the same origin, and the token header. Do not interpret generated content as HTML. No inline scripts, no external assets, no arbitrary native execution by the core. All registered UI code shares the local origin and token; review every module before registration. CLI modules use their source checkout and SDK independently; external applications manage their own UI and data. A module manifest is not a sandbox.

The registry stores the manifest and UI file digests, not model or module code copies. Install is explicit local registration. Unregister leaves source data intact. A changed source manifest or asset is rejected until explicitly registered again. The owner of the source checkout must protect it from untrusted modification.

No public registry server is required. The personal website can link to reviewed releases and guides; the core has no automatic download or update behavior.

The core includes only a minimal launcher, no complete front. Register any reviewed browser module with `--home` or select it via `node cli.mjs module home --id ID`. Clear selection with `--clear`; removing the home module restores the launcher. Modules still run independently through their own URLs. The launcher never contains the session token; the approved module entry receives it after the existing access checks.
