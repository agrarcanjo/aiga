// Energia média dos frames PCM16 mono. O mesmo limiar é usado para as duas taxas.
function isQuiet(frame) {
  let energy = 0;
  for (let i = 0; i + 1 < frame.length; i += 2) energy += frame.readInt16LE(i) ** 2;
  return energy < frame.length / 2 * 150 ** 2;
}

// Modelos contínuos enviam deltas enquanto o buffer ainda está aberto.
// O commit delimita as frases para tradução e análise, sem reenviar áudio.
function createManualTurns({ append, commit, now }) {
  const bytesPerMs = 48;
  const preRoll = [];
  const starts = [];
  let size = 0;
  let silence = 0;

  function finish() {
    if (!size) return;
    if (size < 120 * bytesPerMs) append(Buffer.alloc(120 * bytesPerMs - size));
    commit();
    size = silence = 0;
  }

  return {
    push(frame) {
      const quiet = isQuiet(frame);
      if (!size && quiet) {
        preRoll.push(frame);
        if (preRoll.length > 5) preRoll.shift();
        return;
      }
      if (!size) {
        starts.push(now());
        if (starts.length > 32) starts.shift();
        for (const previous of preRoll.splice(0)) {
          append(previous);
          size += previous.length;
        }
      }
      append(frame);
      size += frame.length;
      silence = quiet ? silence + frame.length : 0;
      if (silence >= 360 * bytesPerMs || size >= 6000 * bytesPerMs) finish();
    },
    awaitingFirstEvent: () => starts.length > 0,
    takeStart: () => starts.shift(),
    finish,
    reset() {
      size = silence = starts.length = preRoll.length = 0;
    }
  };
}

module.exports = { isQuiet, createManualTurns };
