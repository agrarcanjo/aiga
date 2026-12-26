import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createDefaultOutput, describeOutput } from "./defaultOutput.ts";

const device = (deviceId, groupId, label) => ({ kind: "audiooutput", deviceId, groupId, label });
function outputs(id) {
  return [
    device("default", id, "Padrão"),
    device("communications", "c", "Fone para chamadas"),
    device("a", "a", "Alto-falantes"),
    device("b", "b", "Fone USB"),
  ];
}

function stream(video = true) {
  const tracks = Array.from({ length: video ? 2 : 1 }, () => ({
    readyState: "live",
    stop() { this.readyState = "ended"; },
  }));
  return { getTracks: () => tracks, getAudioTracks: () => tracks.slice(0, 1) };
}

function setup(options = {}) {
  const devices = new EventTarget();
  devices.current = outputs("a");
  devices.enumerateDevices = async () => devices.current;
  const streams = [];
  const connections = new Set();
  const output = createDefaultOutput({
    devices,
    settleMs: 2,
    retryMs: 10,
    open: async () => {
      const input = stream();
      streams.push(input);
      return input;
    },
    createContext: () => ({
      createMediaStreamDestination: () => ({ stream: stream(false) }),
      createMediaStreamSource: input => ({
        connect() { connections.add(input); },
        disconnect() { connections.delete(input); },
      }),
      close: async () => {},
    }),
    ...options,
  });
  return { output, devices, streams, connections };
}

async function until(condition) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await sleep(5);
  }
  assert.fail("Tempo esgotado ao aguardar a saída");
}

test("a saída é a padrão, mesmo quando há um fone de comunicação e o ID é sempre default", () => {
  assert.equal(describeOutput(outputs("b")).label, "Fone USB");
  assert.equal(describeOutput([device("default", "", "Default - Speaker")]).label, "Speaker");
  assert.equal(describeOutput([device("communications", "c", "Headset")]).label, "");
});

test("troca em uso reabre uma vez, preserva o destino e só encerra após o último consumidor", async t => {
  const { output, devices, streams, connections } = setup();
  const [meeting, meter] = await Promise.all([output.acquire(), output.acquire()]);
  t.after(() => { meeting.close(); meter.close(); });
  assert.equal(streams.length, 1);
  assert.equal(meter.audioStream, meeting.audioStream);
  devices.current = outputs("b");
  for (let i = 0; i < 6; i++) devices.dispatchEvent(new Event("devicechange"));
  await until(() => streams.length === 2 && output.snapshot().phase === "ready");
  assert.equal(output.snapshot().label, "Fone USB");
  assert.ok(streams[0].getTracks().every(track => track.readyState === "ended"));
  assert.deepEqual([...connections], [streams[1]]);
  assert.equal(meeting.audioStream.getTracks()[0].readyState, "live");
  devices.current.push(device("other", "other", "HDMI"));
  devices.dispatchEvent(new Event("devicechange"));
  await sleep(15);
  assert.equal(streams.length, 2);
  meter.close();
  meter.close();
  assert.equal(connections.size, 1);
  meeting.close();
  assert.equal(connections.size, 0);
  assert.ok(streams[1].getTracks().every(track => track.readyState === "ended"));
  assert.equal(meeting.audioStream.getTracks()[0].readyState, "ended");
});

test("detecta mudança de rota mesmo sem evento do driver", async t => {
  const { output, devices, streams } = setup({ pollMs: 10 });
  const live = await output.acquire();
  t.after(live.close);
  devices.current = outputs("b");
  await until(() => output.snapshot().label === "Fone USB");
  assert.equal(streams.length, 2);
  assert.equal(output.snapshot().phase, "ready");
});

test("evento sem permissão para ler nomes reabre sem solicitar o microfone", async t => {
  const { output, devices, streams } = setup();
  devices.current = [];
  const live = await output.acquire();
  t.after(live.close);
  devices.dispatchEvent(new Event("devicechange"));
  await until(() => streams.length === 2);
  assert.equal(output.snapshot().label, "");
});

test("uma faixa encerrada aciona recuperação após falha transitória sem derrubar a sessão", async t => {
  const first = stream();
  let attempts = 0;
  const { output } = setup({ open: async () => {
    attempts++;
    if (attempts === 2) throw new Error("Áudio em transição");
    return attempts === 1 ? first : stream();
  } });
  const phases = [];
  const unsubscribe = output.subscribe(() => phases.push(output.snapshot().phase));
  t.after(unsubscribe);
  const live = await output.acquire();
  t.after(live.close);
  first.getAudioTracks()[0].onended();
  await until(() => attempts === 3);
  assert.ok(phases.includes("unavailable"));
  assert.equal(output.snapshot().phase, "ready");
  assert.equal(live.audioStream.getTracks()[0].readyState, "live");
});

test("encerrar durante a reconexão libera faixas tardias e não reabre em segundo plano", async () => {
  let complete;
  let attempts = 0;
  const { output, devices } = setup({ open: async () =>
    ++attempts === 1 ? stream() : new Promise(resolve => { complete = resolve; }) });
  const live = await output.acquire();
  output.reconnect();
  live.close();
  const late = stream();
  complete(late);
  devices.current = outputs("b");
  devices.dispatchEvent(new Event("devicechange"));
  await sleep(20);
  assert.ok(late.getTracks().every(track => track.readyState === "ended"));
  assert.equal(output.snapshot().phase, "idle");
  assert.equal(attempts, 2);
});

test("a consulta de nome nas configurações não inicia captura", async () => {
  const { output, devices, streams } = setup();
  const unsubscribe = output.subscribe(() => {});
  try {
    devices.current = outputs("b");
    await output.refresh();
    assert.equal(output.snapshot().label, "Fone USB");
    assert.equal(streams.length, 0);
  } finally { unsubscribe(); }
});

test("inicia durante uma troca de driver e tenta de novo apenas para falhas temporárias", async () => {
  let attempts = 0;
  const { output } = setup({ open: async () => {
    if (++attempts === 1) throw new DOMException("Em transição", "NotReadableError");
    return stream();
  } });
  const live = await output.acquire();
  try {
    assert.equal(output.snapshot().phase, "ready");
    assert.equal(attempts, 2);
  } finally { live.close(); }

  const denied = setup({ open: async () => {
    attempts++;
    throw new DOMException("Sem permissão", "NotAllowedError");
  } });
  await assert.rejects(denied.output.acquire(), { name: "NotAllowedError" });
  assert.equal(denied.output.snapshot().phase, "idle");
  assert.equal(attempts, 3);
});
