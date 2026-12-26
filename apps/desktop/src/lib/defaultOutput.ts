// O ID "default" é um alias permanente no Chromium. O grupo ou o nome revelam
// quando o Windows redireciona esse alias para outro dispositivo.
export function describeOutput(devices: MediaDeviceInfo[]) {
  const outputs = devices.filter(d => d.kind === "audiooutput");
  const primary = outputs.find(d => d.deviceId === "default");
  const physical = outputs.filter(d => !["default", "communications"].includes(d.deviceId));
  const match = primary?.groupId && physical.find(d => d.groupId === primary.groupId);
  const label = (match && match.label) || primary?.label.replace(/^(default|padrão)\s*[-–:]\s*/i, "") || "";
  const fingerprint = primary && (primary.groupId || label)
    ? JSON.stringify([primary.groupId, label]) : "";
  return { label, fingerprint };
}

type OutputState = {
  label: string;
  phase: "idle" | "connecting" | "ready" | "reconnecting" | "unavailable";
};

interface Options {
  devices: MediaDevices;
  open: () => Promise<MediaStream>;
  createContext: () => AudioContext;
  pollMs?: number;
  settleMs?: number;
  retryMs?: number;
}

// Um único loopback para o medidor, a reunião e o Live. A faixa de destino
// permanece a mesma para o MediaRecorder e o AudioWorklet, mesmo se a origem acabar.
export function createDefaultOutput(options: Options) {
  const { devices } = options;
  let state: OutputState = { label: "", phase: "idle" };
  const listeners = new Set<() => void>();
  let fingerprint: string | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  let change: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let muted: ReturnType<typeof setTimeout> | undefined;
  let readId = 0;
  let generation = 0;
  let users = 0;
  let ctx: AudioContext | undefined;
  let destination: MediaStreamAudioDestinationNode | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let raw: MediaStream | undefined;
  let opening: Promise<void> | undefined;
  let reopenAfter = false;
  let failures = 0;

  function publish(patch: Partial<OutputState>) {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
  }

  async function refresh(notified = false) {
    const id = ++readId;
    try {
      const next = describeOutput(await devices.enumerateDevices());
      if (id !== readId) return;
      const changed = fingerprint !== undefined && next.fingerprint !== fingerprint;
      fingerprint = next.fingerprint;
      if (next.label !== state.label) publish({ label: next.label });
      // Sem permissão para ler os nomes, devicechange ainda pode indicar uma troca.
      if (changed || (notified && (!fingerprint || !raw))) reconnect();
    } catch {
      if (notified && id === readId) reconnect();
    }
  }

  function deviceChanged() {
    clearTimeout(change);
    change = setTimeout(() => void refresh(true), options.settleMs ?? 300);
  }

  function watch() {
    if (poll !== undefined) return;
    devices.addEventListener("devicechange", deviceChanged);
    void refresh();
    // Alguns drivers mudam apenas a rota padrão, sem anunciar um novo dispositivo.
    poll = setInterval(() => void refresh(), options.pollMs ?? 3000);
  }

  function unwatchIfIdle() {
    if (users || listeners.size) return;
    devices.removeEventListener("devicechange", deviceChanged);
    clearInterval(poll);
    clearTimeout(change);
    poll = undefined;
    fingerprint = undefined;
    readId++;
  }

  function stopTracks(stream?: MediaStream) {
    stream?.getTracks().forEach(track => track.stop());
  }

  function detach() {
    clearTimeout(muted);
    clearTimeout(retry);
    source?.disconnect();
    source = undefined;
    if (raw) {
      for (const track of raw.getTracks()) track.onended = track.onmute = track.onunmute = null;
      stopTracks(raw);
      raw = undefined;
    }
  }

  async function openStream() {
    try {
      return await options.open();
    } catch (error) {
      // O usuário pode iniciar a sessão enquanto o Windows ainda troca o driver.
      if (state.phase !== "connecting" || !(error instanceof Error) ||
          !["NotReadableError", "AbortError", "NotFoundError"].includes(error.name)) throw error;
      await new Promise(resolve => setTimeout(resolve, options.retryMs ?? 750));
      return options.open();
    }
  }

  async function connect(version: number) {
    // Libere a captura antiga primeiro para o Chromium não reutilizar o endpoint antigo.
    detach();
    const stream = await openStream();
    if (generation !== version || !ctx || !destination) {
      stopTracks(stream);
      return;
    }
    raw = stream;
    const audio = stream.getAudioTracks()[0];
    if (!audio || audio.readyState === "ended") throw new Error("Saída de áudio indisponível.");
    source = ctx.createMediaStreamSource(stream);
    source.connect(destination);
    for (const track of stream.getTracks()) track.onended = reconnect;
    audio.onmute = () => {
      clearTimeout(muted);
      muted = setTimeout(reconnect, 1500);
    };
    audio.onunmute = () => clearTimeout(muted);
    if (ctx.state === "suspended") await ctx.resume();
    if (generation !== version) return;
    failures = 0;
    publish({ phase: "ready" });
  }

  function begin() {
    const version = generation;
    const job = connect(version).catch(error => {
      if (version === generation) detach();
      throw error;
    }).finally(() => {
      if (version !== generation) return;
      opening = undefined;
      if (reopenAfter) {
        reopenAfter = false;
        reconnect();
      }
    });
    opening = job;
    return job;
  }

  function reconnect() {
    if (!users) return;
    if (opening) {
      reopenAfter = true;
      return;
    }
    const version = generation;
    publish({ phase: "reconnecting" });
    void begin().catch(error => {
      if (version !== generation || opening) return;
      failures++;
      publish({ phase: "unavailable" });
      if (error?.name !== "NotAllowedError") {
        retry = setTimeout(reconnect, options.retryMs ?? Math.min(1000 * 2 ** (failures - 1), 10000));
      }
    });
  }

  function release() {
    if (--users > 0) return;
    generation++;
    opening = undefined;
    reopenAfter = false;
    detach();
    stopTracks(destination?.stream);
    destination = undefined;
    void ctx?.close().catch(() => {});
    ctx = undefined;
    publish({ phase: "idle" });
    unwatchIfIdle();
  }

  async function acquire() {
    users++;
    try {
      if (!ctx) {
        watch();
        // Relógio de áudio independente do dispositivo de reprodução. Sem retorno nos fones.
        ctx = options.createContext();
        destination = ctx.createMediaStreamDestination();
        publish({ phase: "connecting" });
        await begin();
      } else if (opening) {
        await opening;
      } else if (!raw) {
        reconnect();
      }
      const audioStream = destination!.stream;
      let closed = false;
      return { audioStream, close() { if (!closed) { closed = true; release(); } } };
    } catch (error) {
      release();
      throw error;
    }
  }

  return {
    acquire, reconnect, refresh,
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      watch();
      return () => {
        listeners.delete(listener);
        unwatchIfIdle();
      };
    },
  };
}
