const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

function loadScreenshotService(mocks = {}) {
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "electron") {
      return {
        app: { getPath: () => "C:/tmp/aiga-test" },
        desktopCapturer: {},
        screen: {},
        ...mocks
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve("./screenshot-service.cjs")];
    return require("./screenshot-service.cjs");
  } finally {
    Module._load = originalLoad;
  }
}

test("normalizeCropRegion limita a região aos limites da imagem", () => {
  const { normalizeCropRegion } = loadScreenshotService();
  assert.deepEqual(
    normalizeCropRegion({ x: 0.8, y: 0.9, width: 0.8, height: 0.5 }),
    { x: 0.8, y: 0.9, width: 0.2, height: 0.1 }
  );
});

test("cropThumbnail converte percentuais em pixels antes de codificar", () => {
  const { cropThumbnail } = loadScreenshotService();
  let received;
  const cropped = { id: "cropped" };
  const thumbnail = {
    getSize: () => ({ width: 1920, height: 1080 }),
    crop: (bounds) => {
      received = bounds;
      return cropped;
    }
  };

  assert.equal(
    cropThumbnail(thumbnail, { x: 0.1, y: 0.08, width: 0.8, height: 0.87 }),
    cropped
  );
  assert.deepEqual(received, { x: 192, y: 86, width: 1536, height: 940 });
});

function setupCapture(t, config = { mode: "primary" }) {
  const { EventEmitter } = require("node:events");
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "aiga-selection-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const displays = [1, 2].map(id => ({
    id, size: { width: 1000, height: 600 }, scaleFactor: id === 2 ? 1.5 : 1,
    bounds: { x: id === 2 ? -1000 : 0, y: 0, width: 1000, height: 600 }
  }));
  const ipcMain = new EventEmitter();
  const calls = { windows: [], restores: 0, crops: [], requests: [], updates: 0 };
  function image(width, height) {
    return {
      getSize: () => ({ width, height }), toDataURL: () => "data:image/png;base64,YQ==",
      toPNG: () => Buffer.from("png"),
      crop(rect) { calls.crops.push(rect); return image(rect.width, rect.height); }
    };
  }
  class Overlay extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new EventEmitter();
      this.webContents.send = (_, data) => { this.background = data; };
      calls.windows.push(this);
    }
    setAlwaysOnTop() {}
    show() {}
    focus() {}
    isDestroyed() { return !!this.closed; }
    close() { this.closed = true; this.emit("closed"); }
    async loadFile(_, { query }) { this.query = query; this.send("ready"); }
    send(action, region) {
      ipcMain.emit("region-selection:" + action, { sender: this.webContents }, { ...this.query, region });
    }
  }
  const { createScreenshotService } = loadScreenshotService({
    app: { getPath: () => dir }, ipcMain, BrowserWindow: Overlay,
    screen: { getAllDisplays: () => displays, getPrimaryDisplay: () => displays[0] },
    desktopCapturer: {
      async getSources(request) {
        calls.requests.push(request);
        return displays.map(d => ({
          display_id: String(d.id), thumbnail: image(d.size.width * d.scaleFactor, d.size.height * d.scaleFactor)
        }));
      }
    }
  });
  const service = createScreenshotService({
    logger: { info() {} },
    settingsStore: { getScreenCapture: () => config },
    stealthWindowService: {
      hideForExternalCapture: () => ({ hiddenForCapture: false }),
      restoreAfterExternalCapture: () => { calls.restores++; }
    },
    onQueueUpdated: () => { calls.updates++; }
  });
  return { service, calls, ipcMain, files: () => fs.readdirSync(dir) };
}

const nextTick = () => new Promise(resolve => setImmediate(resolve));

test("seletor de configuração edita no segundo monitor sem gravar ou enfileirar prints", async t => {
  const { service, calls, ipcMain, files } = setupCapture(t);
  const initial = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
  const pending = service.selectScreenRegion({ displayId: "2", initial });
  await nextTick();
  const overlay = calls.windows[0];
  assert.equal(overlay.options.x, -1000);
  assert.deepEqual(calls.requests[0].thumbnailSize, { width: 1500, height: 900 });
  assert.equal(overlay.background.save, true);
  assert.deepEqual(overlay.background.initial, initial);
  await assert.rejects(service.captureScreenshot(), /andamento/);
  ipcMain.emit("region-selection:cancel", { sender: {} }, overlay.query);
  assert.equal(overlay.isDestroyed(), false);
  const tiny = { x: 0.97, y: 0.98, width: 0.03, height: 0.02 };
  overlay.send("complete", tiny);
  assert.deepEqual(await pending, tiny);
  assert.deepEqual(files(), []);
  assert.deepEqual(service.getQueue(), []);
  assert.equal(calls.updates, 0);
  assert.equal(calls.restores, 1);
  assert.deepEqual(ipcMain.eventNames(), []);
});

test("cancelar ou fechar o seletor deixa a fila intacta e restaura a janela", async t => {
  const { service, calls } = setupCapture(t);
  const pending = service.selectScreenRegion({});
  await nextTick();
  calls.windows[0].send("cancel");
  assert.equal(await pending, null);
  const capture = service.captureScreenshot({ source: "region" });
  await nextTick();
  calls.windows[1].close();
  await assert.rejects(capture, { code: "REGION_SELECTION_CANCELLED" });
  assert.equal(calls.restores, 2);
  assert.equal(calls.updates, 0);
  assert.deepEqual(service.getQueue(), []);
});

test("captura avulsa preserva recorte pequeno no canto sem trocar a preferência salva", async t => {
  const { service, calls } = setupCapture(t, { mode: "specific_display", displayId: "2", cropEnabled: true,
    cropRegion: { x: 0, y: 0, width: 0.5, height: 0.5 } });
  const pending = service.captureScreenshot({ source: "region" });
  await nextTick();
  assert.equal(calls.windows[0].background.save, false);
  calls.windows[0].send("complete", { x: 0.97, y: 0.98, width: 0.03, height: 0.02 });
  const item = await pending;
  assert.equal(item.displayId, "2");
  assert.equal(item.imageWidth, 45);
  assert.equal(item.imageHeight, 18);
  const next = await service.captureScreenshot({ source: "full" });
  assert.equal(calls.windows.length, 1);
  assert.equal(next.imageWidth, 750);
  assert.equal(next.imageHeight, 450);
  assert.equal(calls.updates, 2);
});

test("todas as telas mantém uma imagem por monitor e a área proporcional", async t => {
  const { service } = setupCapture(t, { mode: "all_displays", cropEnabled: true,
    cropRegion: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } });
  const result = await service.captureScreenshot({ trigger: "shortcut" });
  assert.deepEqual(result.items.map(i => [i.displayId, i.imageWidth, i.imageHeight]),
    [["2", 750, 450], ["1", 500, 300]]);
});

test("monitor desconectado não captura outra tela", async t => {
  const { service, calls } = setupCapture(t, { mode: "area", displayId: "3" });
  await assert.rejects(service.captureScreenshot(), /desconectada/);
  assert.equal(calls.requests.length, 0);
});
