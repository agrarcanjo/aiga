// O Live usa a API real do llama.cpp, sem fallback para serviços externos.
function createLocalTranslator(manager) {
  const runtime = manager?.getStatus();
  if (!runtime?.binaryPath || !runtime.modelPath) {
    throw new Error("Instale o llama-server e um modelo GGUF para tradução local.");
  }
  let startup;
  return async function translate(prompt) {
    startup ??= manager.ensureStarted();
    const server = await startup;
    if (server.state !== "running") throw new Error(server.lastError || "llama-server indisponível.");
    const signal = AbortSignal.timeout(15000);
    // Durante o carregamento do modelo o llama-server retorna 503.
    for (;;) {
      const response = await fetch(`http://127.0.0.1:${server.port}/v1/chat/completions`, {
        method: "POST", redirect: "error", signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: prompt }], temperature: 0, stream: false
        })
      });
      if (response.status === 503) {
        await response.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, 200));
        continue;
      }
      if (!response.ok) throw new Error(`llama-server retornou HTTP ${response.status}.`);
      const result = await response.json();
      return result.choices?.[0]?.message?.content?.trim() || "";
    }
  };
}

module.exports = { createLocalTranslator };
