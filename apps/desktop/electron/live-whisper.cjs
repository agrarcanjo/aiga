function pcmToWavBase64(pcm) {
  const sampleRate = 16000;
  const dataSize = pcm.length;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  pcm.copy(buffer, 44);
  return buffer.toString("base64");
}

// 16 kHz, mono PCM16. Fecha o trecho após uma pausa ou 3 s de fala contínua.
function createLiveWhisper(manager, callbacks) {
  const bytesPerMs = 32;
  let frames = [];
  let size = 0;
  let silence = 0;
  let seq = 0;
  let active = false;
  let pending = 0;
  let lastJob = Promise.resolve();

  function flush() {
    if (!size) return lastJob;
    const id = seq++;
    const audio = Buffer.concat(frames, size);
    frames = [];
    size = 0;
    silence = 0;
    if (pending >= 3) {
      callbacks.onError(new Error("Whisper atrasado. Escolha um modelo menor. Trecho descartado."));
      callbacks.onFinal(String(id), "", id);
      return lastJob;
    }
    pending++;
    lastJob = manager.transcribeChunk({
      language: callbacks.language,
      chunkBase64: pcmToWavBase64(audio)
    }).then(({ text }) => {
      if (active) callbacks.onFinal(String(id), text, id);
    }).catch(error => {
      if (active) {
        callbacks.onError(error);
        callbacks.onFinal(String(id), "", id);
      }
    }).finally(() => { pending--; });
    return lastJob;
  }

  return {
    start() {
      active = true;
      callbacks.onStatus("live");
    },
    sendAudio(frame) {
      if (!active) return false;
      let energy = 0;
      for (let i = 0; i < frame.length; i += 2) {
        energy += frame.readInt16LE(i) ** 2;
      }
      const quiet = energy < frame.length / 2 * 150 ** 2;
      if (!size && quiet) return true;
      if (!size) callbacks.onSpeechStarted(String(seq), seq);
      frames.push(frame);
      size += frame.length;
      silence = quiet ? silence + frame.length : 0;
      if (size >= 3000 * bytesPerMs || silence >= 360 * bytesPerMs) flush();
      return true;
    },
    flush,
    stop() {
      active = false;
      frames = [];
    }
  };
}

module.exports = { createLiveWhisper, pcmToWavBase64 };
