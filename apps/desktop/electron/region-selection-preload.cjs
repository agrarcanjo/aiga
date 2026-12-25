const { ipcRenderer } = require("electron");

globalThis.addEventListener("DOMContentLoaded", () => {
  const requestId = new URLSearchParams(location.search).get("requestId");
  const byId = id => document.getElementById(id);
  const selection = byId("selection");
  const actions = byId("actions");
  const size = byId("size");
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
  let imageSize;
  let rect;
  let drag;

  for (const edge of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
    const handle = document.createElement("div");
    handle.className = "handle";
    handle.dataset.edge = edge;
    handle.style.cursor = edge + "-resize";
    handle.style.left = edge.includes("w") ? "0%" : edge.includes("e") ? "100%" : "50%";
    handle.style.top = edge.includes("n") ? "0%" : edge.includes("s") ? "100%" : "50%";
    selection.append(handle);
  }

  function place(element, x, y) {
    element.style.left = clamp(x, 4, innerWidth - element.offsetWidth - 4) + "px";
    element.style.top = clamp(y, 4, innerHeight - element.offsetHeight - 4) + "px";
  }

  function draw() {
    byId("shade").hidden = byId("hint").hidden = !!rect;
    selection.hidden = size.hidden = !rect;
    actions.hidden = !rect || !!drag;
    if (!rect) return;
    const { left, top, right, bottom } = rect;
    Object.assign(selection.style, {
      left: left + "px", top: top + "px", width: right - left + "px", height: bottom - top + "px"
    });
    const sx = imageSize.width / innerWidth;
    const sy = imageSize.height / innerHeight;
    size.textContent = (Math.round(right * sx) - Math.round(left * sx)) + " × " +
      (Math.round(bottom * sy) - Math.round(top * sy)) + " px";
    const above = top - size.offsetHeight - 10;
    const below = bottom + 10;
    const toolbarAbove = below + actions.offsetHeight > innerHeight - 4 && top > actions.offsetHeight + 14;
    const toolbarY = toolbarAbove ? top - actions.offsetHeight - 10 : below;
    place(actions, right - actions.offsetWidth, toolbarY);
    const labelY = toolbarAbove ? toolbarY - size.offsetHeight - 5 : above;
    place(size, left, labelY < 4 ? top + 9 : labelY);
  }

  function move(bounds, dx, dy) {
    const x = clamp(dx, -bounds.left, innerWidth - bounds.right);
    const y = clamp(dy, -bounds.top, innerHeight - bounds.bottom);
    return { left: bounds.left + x, right: bounds.right + x, top: bounds.top + y, bottom: bounds.bottom + y };
  }

  function update(event) {
    if (!drag) return;
    const { start, edge, bounds } = drag;
    const x = clamp(event.clientX, 0, innerWidth);
    const y = clamp(event.clientY, 0, innerHeight);
    if (edge === "move") {
      rect = move(bounds, x - start.x, y - start.y);
    } else if (edge) {
      rect = { ...bounds };
      if (edge.includes("w")) rect.left = Math.min(x, bounds.right - 4);
      if (edge.includes("e")) rect.right = Math.max(x, bounds.left + 4);
      if (edge.includes("n")) rect.top = Math.min(y, bounds.bottom - 4);
      if (edge.includes("s")) rect.bottom = Math.max(y, bounds.top + 4);
    } else {
      rect = { left: Math.min(start.x, x), right: Math.max(start.x, x),
        top: Math.min(start.y, y), bottom: Math.max(start.y, y) };
    }
    draw();
  }

  document.body.addEventListener("pointerdown", event => {
    if (!imageSize || event.button !== 0 || drag || actions.contains(event.target)) return;
    const edge = event.target.dataset.edge || (event.target === selection ? "move" : "");
    drag = { start: { x: event.clientX, y: event.clientY }, bounds: rect, edge };
    document.body.setPointerCapture(event.pointerId);
    update(event);
  });
  document.body.addEventListener("pointermove", update);
  document.body.addEventListener("pointerup", event => {
    if (!drag || event.button !== 0) return;
    update(event);
    if (rect.right - rect.left < 4 || rect.bottom - rect.top < 4) rect = drag.bounds;
    drag = null;
    draw();
  });
  document.body.addEventListener("pointercancel", () => {
    if (!drag) return;
    rect = drag.bounds;
    drag = null;
    draw();
  });

  function confirm() {
    if (!rect || drag) return;
    ipcRenderer.send("region-selection:complete", {
      requestId,
      region: {
        x: rect.left / innerWidth, y: rect.top / innerHeight,
        width: (rect.right - rect.left) / innerWidth,
        height: (rect.bottom - rect.top) / innerHeight
      }
    });
  }

  function cancel() {
    ipcRenderer.send("region-selection:cancel", { requestId });
  }

  byId("cancel").onclick = cancel;
  byId("confirm").onclick = confirm;
  byId("redo").onclick = () => { rect = null; draw(); };
  globalThis.addEventListener("keydown", event => {
    if (event.key === "Escape") return cancel();
    if (event.key === "Enter" && event.target.tagName !== "BUTTON") return confirm();
    if (!rect || drag || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    rect = move(rect, event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0,
      event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0);
    draw();
  });

  ipcRenderer.once("region-selection:background", (_event, { dataUrl, size, save, initial }) => {
    imageSize = size;
    byId("screen").src = dataUrl;
    byId("confirm").textContent = save ? "Salvar área" : "Capturar";
    if (initial) {
      rect = {
        left: initial.x * innerWidth, top: initial.y * innerHeight,
        right: Math.min(1, initial.x + initial.width) * innerWidth,
        bottom: Math.min(1, initial.y + initial.height) * innerHeight
      };
    }
    draw();
  });
  ipcRenderer.send("region-selection:ready", { requestId });
});
