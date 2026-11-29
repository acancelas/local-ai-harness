# Demo checklist

1. Download approved runtime, model and repositories before the session.
2. Run `node --test` in the SDK and harness. Verify versions and record model digest using `ollama list` / local API.
3. Start Ollama and the harness. Open the numeric loopback URL. Use only synthetic text.
4. Ask: "Resume en tres puntos: el pedido ficticio de 12 cajas llega el martes. Se confirma el envío el lunes. Falta validar la dirección." Check all facts and no invented commitments.
5. Disable external connectivity **outside a live online event** or block egress of the inference runtime in a pre-tested setup. Send a new prompt. Do not claim offline operation without observing successful completion. In a webinar, disconnecting the whole computer also disconnects the session; use a separate offline device or prepared recording.
6. Note elapsed time, memory, model and quality. Stop the runtime and show that the harness fails rather than falling back to cloud. Restart and confirm.
7. Do not promise cost savings or zero data traces. Compare successful tasks, hardware, energy, maintenance, error correction and SaaS costs.
