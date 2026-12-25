// Reproduz um arquivo PCM no ritmo de captura do Live, sem acesso à nuvem.
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { createWhisperCliManager } = require("../electron/whisper-cli-manager.cjs");
const { createLiveWhisper } = require("../electron/live-whisper.cjs");

async function run() {
  const [file, binary, model, language = "en"] = process.argv.slice(2);
  if (![file, binary, model].every(name => name && fs.existsSync(name))) {
    throw new Error("Uso: node scripts/benchmark-live.cjs fala.pcm whisper-cli ggml-base.bin en");
  }
  const pcm = fs.readFileSync(file);
  if (!pcm.length || pcm.length % 2) throw new Error("Use PCM16 mono 16 kHz little-endian.");
  const manager = createWhisperCliManager({ binaryPath: path.resolve(binary), modelPath: path.resolve(model) });
  const starts = new Map();
  const latencies = [];
  const inference = [];
  let failures = 0;
  const live = createLiveWhisper({
    async transcribeChunk(input) {
      const start = performance.now();
      const result = await manager.transcribeChunk(input);
      inference.push(performance.now() - start);
      return result;
    }
  }, {
    language,
    onStatus() {},
    onSpeechStarted(id) { starts.set(id, performance.now()); },
    onFinal(id, text) {
      if (text) latencies.push(performance.now() - starts.get(id));
    },
    onError(error) { failures++; console.error(error.message); }
  });
  live.start();
  const start = performance.now();
  for (let i = 0; i < pcm.length; i += 1280) {
    const frame = pcm.subarray(i, i + 1280);
    await sleep(Math.max(0, start + (i + frame.length) / 32 - performance.now()));
    live.sendAudio(frame);
  }
  await live.flush();
  live.stop();
  function distribution(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const percentile = p => Math.round(sorted[Math.ceil(sorted.length * p) - 1]);
    return sorted.length ? { p50: percentile(0.5), p95: percentile(0.95) } : null;
  }
  console.log(JSON.stringify({
    model: path.basename(model), language, audioMs: pcm.length / 32, segments: starts.size,
    captions: latencies.length, failures, speechToCaptionMs: distribution(latencies),
    queueAndInferenceMs: distribution(inference)
  }, null, 2));
  if (failures || !latencies.length) process.exitCode = 1;
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
