import { createDefaultOutput } from "./defaultOutput";

/**
 * Captura de áudio (microfone ou saída do sistema) no renderer.
 * FFmpeg NÃO tem input WASAPI no upstream — loopback real no Windows usa desktopCapturer.
 */

export interface DesktopLoopbackSource {
  id: string;
  name: string;
  displayId?: string;
}

export async function getDesktopLoopbackSource(): Promise<DesktopLoopbackSource> {
  const r = await window.desktopApi.getDesktopLoopbackSource();
  if (!r?.id) {
    throw new Error("Nenhuma tela disponível para captura de áudio do sistema.");
  }
  return r;
}

/**
 * Abre stream com áudio de loopback (o que toca nos alto-falantes).
 * Mantém o track de vídeo vivo (exigência do Chromium no Windows) sem usá-lo na UI.
 */
async function openSystemAudioStream(): Promise<MediaStream> {
  const { id: sourceId } = await getDesktopLoopbackSource();
  const constraints = {
    audio: {
      mandatory: {
        chromeMediaSource: "desktop",
      },
    },
    video: {
      mandatory: {
        chromeMediaSource: "desktop",
        chromeMediaSourceId: sourceId,
      },
    },
  };

  const stream = await navigator.mediaDevices.getUserMedia(
    constraints as unknown as MediaStreamConstraints
  );

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error(
      "Sem faixa de áudio do sistema. No Windows, permita áudio ao capturar a tela/desktop."
    );
  }

  return stream;
}

// O Chromium oferece sinkId none para grafos que só processam áudio.
export function processingContext() {
  return new AudioContext({ sinkId: { type: "none" }, latencyHint: "interactive" } as AudioContextOptions);
}

export const systemOutput = createDefaultOutput({
  devices: navigator.mediaDevices,
  open: openSystemAudioStream,
  createContext: processingContext,
});

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((t) => t.stop());
}

export function isLoopbackMode(mode: string | undefined): boolean {
  return mode !== "microphone";
}

/**
 * Abre a fonte configurada: microfone (getUserMedia) ou saída do sistema (desktopCapturer).
 * Cada consumidor libera sua captura por close(). O loopback é compartilhado.
 */
export async function openCaptureStream(mode: string, deviceId?: string): Promise<{
  audioStream: MediaStream;
  close: () => void;
}> {
  if (!isLoopbackMode(mode)) {
    // echoCancellation evita que o áudio da reunião volte pelo microfone e duplique a transcrição.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, deviceId: deviceId ? { exact: deviceId } : undefined },
    });
    return { audioStream: stream, close: () => stopMediaStream(stream) };
  }
  return systemOutput.acquire();
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export interface ChunkedCaptureController {
  /** Stream só de áudio, para o medidor de nível. */
  stream: MediaStream;
  mode: string;
  stop: () => void;
}

const PCM_TARGET_RATE = 24000;
const PCM_FRAME_MS = 40;

// Roda na thread de áudio: mixa para mono, reamostra (linear) para 16 ou 24 kHz e
// entrega frames Int16 de 40 ms ao main thread.
const PCM_WORKLET_SOURCE = `
class PcmFrameProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.targetRate = opts.targetRate || 24000;
    this.frameSamples = Math.round(this.targetRate * (opts.frameMs || 100) / 1000);
    this.ratio = sampleRate / this.targetRate;
    this.frame = new Int16Array(this.frameSamples);
    this.filled = 0;
    this.position = 0;
    this.last = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) {
      return true;
    }
    const channels = input.length;
    const length = input[0].length;
    const mono = new Float32Array(length);
    for (let c = 0; c < channels; c += 1) {
      const data = input[c];
      for (let i = 0; i < length; i += 1) {
        mono[i] += data[i] / channels;
      }
    }
    while (this.position < length) {
      const index = Math.floor(this.position);
      const frac = this.position - index;
      const a = index === 0 ? this.last : mono[index - 1];
      const b = mono[index];
      let sample = a + (b - a) * frac;
      if (sample > 1) sample = 1;
      else if (sample < -1) sample = -1;
      this.frame[this.filled] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      this.filled += 1;
      if (this.filled === this.frameSamples) {
        const out = this.frame;
        this.port.postMessage(out.buffer, [out.buffer]);
        this.frame = new Int16Array(this.frameSamples);
        this.filled = 0;
      }
      this.position += this.ratio;
    }
    this.position -= length;
    this.last = mono[length - 1];
    return true;
  }
}
registerProcessor("pcm-frame-processor", PcmFrameProcessor);
`;

/**
 * Captura contínua em PCM16 mono 16 ou 24 kHz, em frames de 40 ms, para STT em streaming.
 */
export async function startPcmStreamCapture(options: {
  mode: string;
  deviceId?: string;
  sampleRate?: 16000 | 24000;
  onFrame: (pcm: ArrayBuffer) => void;
}): Promise<ChunkedCaptureController> {
  const { close: release, audioStream } = await openCaptureStream(options.mode, options.deviceId);
  let ctx: AudioContext;
  try {
    ctx = processingContext();
  } catch (error) {
    release();
    throw error;
  }
  const workletUrl = URL.createObjectURL(
    new Blob([PCM_WORKLET_SOURCE], { type: "application/javascript" })
  );
  let node: AudioWorkletNode;
  let source: MediaStreamAudioSourceNode;
  let sink: GainNode;
  try {
    await ctx.audioWorklet.addModule(workletUrl);
    source = ctx.createMediaStreamSource(audioStream);
    node = new AudioWorkletNode(ctx, "pcm-frame-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCountMode: "explicit",
      channelCount: 2,
      processorOptions: { targetRate: options.sampleRate || PCM_TARGET_RATE, frameMs: PCM_FRAME_MS },
    });
    // Saída muda: o nó precisa estar ligado ao destino para ser processado.
    sink = ctx.createGain();
    sink.gain.value = 0;
    source.connect(node);
    node.connect(sink);
    sink.connect(ctx.destination);
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
  } catch (error) {
    URL.revokeObjectURL(workletUrl);
    void ctx.close().catch(() => undefined);
    release();
    throw error instanceof Error
      ? error
      : new Error("Falha ao iniciar a captura de áudio em streaming.");
  }
  URL.revokeObjectURL(workletUrl);

  let stopped = false;
  node.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
    if (!stopped) {
      options.onFrame(ev.data);
    }
  };

  return {
    stream: audioStream,
    mode: options.mode,
    stop: () => {
      if (stopped) {
        return;
      }
      stopped = true;
      node.port.onmessage = null;
      try {
        source.disconnect();
        node.disconnect();
        sink.disconnect();
      } catch {
        // ignore
      }
      void ctx.close().catch(() => undefined);
      release();
    },
  };
}

/**
 * Grava a fonte em blocos independentes (cada bloco é um webm completo, decodificável pelo STT).
 */
export async function startChunkedCapture(options: {
  mode: string;
  deviceId?: string;
  timesliceMs?: number;
  onChunk: (chunkBase64: string) => void | Promise<void>;
}): Promise<MeetingCaptureController> {
  const { close: release, audioStream } = await openCaptureStream(options.mode, options.deviceId);
  const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
    ? "audio/webm;codecs=opus"
    : "audio/webm";

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(audioStream, { mimeType: mime, audioBitsPerSecond: 16000 });
  } catch (error) {
    release();
    throw error;
  }

  let stopped = false;
  let discard = false;
  let pending = Promise.resolve();
  let outstandingStops = 0;
  let finish: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });

  recorder.ondataavailable = event => {
    if (!event.data.size || discard) return;
    const data = event.data.arrayBuffer();
    pending = pending.then(async () => {
      if (!discard) await options.onChunk(arrayBufferToBase64(await data));
    });
  };
  recorder.onstop = () => {
    outstandingStops = Math.max(0, outstandingStops - 1);
    if (stopped && !outstandingStops) finish();
  };
  try {
    recorder.start();
  } catch (error) {
    release();
    throw error;
  }
  const timer = setInterval(() => {
    if (!stopped && recorder.state === "recording") {
      outstandingStops++;
      recorder.stop();
      recorder.start();
    }
  }, options.timesliceMs ?? 6000);

  function close(cancel: boolean) {
    if (stopped) return;
    stopped = true;
    discard = cancel;
    clearInterval(timer);
    if (recorder.state !== "inactive") {
      outstandingStops++;
      recorder.stop();
    }
    if (!outstandingStops) finish();
    release();
  }
  return {
    stream: audioStream, mode: options.mode,
    stop: () => close(true),
    async finish() {
      close(false);
      await done;
      await pending;
    },
  };
}

export interface MeetingCaptureController extends ChunkedCaptureController {
  finish: () => Promise<void>;
}

export type CaptureSource = "microphone" | "system";

export interface DualCaptureController {
  finish: () => Promise<void>;
  micStream: MediaStream | null;
  systemStream: MediaStream | null;
  micError: string;
  systemError: string;
  stop: () => void;
}

/**
 * Captura microfone e saída do sistema em paralelo, marcando a origem de cada bloco
 * para distinguir quem falou (você x reunião).
 */
export async function startDualChunkedCapture(options: {
  deviceId?: string;
  timesliceMs?: number;
  onChunk: (chunkBase64: string, source: CaptureSource) => void | Promise<void>;
}): Promise<DualCaptureController> {
  const results = await Promise.allSettled([
    startChunkedCapture({
      mode: "microphone",
      deviceId: options.deviceId,
      timesliceMs: options.timesliceMs,
      onChunk: (chunk) => options.onChunk(chunk, "microphone"),
    }),
    startChunkedCapture({
      mode: "system_loopback",
      timesliceMs: options.timesliceMs,
      onChunk: (chunk) => options.onChunk(chunk, "system"),
    }),
  ]);

  const [mic, system] = results;
  const micController = mic.status === "fulfilled" ? mic.value : null;
  const systemController = system.status === "fulfilled" ? system.value : null;

  if (!micController && !systemController) {
    const reason = mic.status === "rejected" ? mic.reason : (system as PromiseRejectedResult).reason;
    throw reason instanceof Error ? reason : new Error("Falha ao abrir as fontes de áudio.");
  }

  return {
    async finish() { await Promise.all([micController?.finish(), systemController?.finish()]); },
    micStream: micController?.stream ?? null,
    systemStream: systemController?.stream ?? null,
    micError:
      mic.status === "rejected"
        ? mic.reason instanceof Error
          ? mic.reason.message
          : String(mic.reason)
        : "",
    systemError:
      system.status === "rejected"
        ? system.reason instanceof Error
          ? system.reason.message
          : String(system.reason)
        : "",
    stop: () => {
      micController?.stop();
      systemController?.stop();
    },
  };
}
