const STORAGE_KEY = "product-photo-review-studio-v1";
const TOOL_LABELS = {
  pan: "Pan and move",
  rect: "Rectangle",
  freehand: "Freehand",
};

const COLORS = [
  { name: "Coral", value: "#d95d39" },
  { name: "Teal", value: "#0f766e" },
  { name: "Sunflower", value: "#ca8a04" },
  { name: "Crimson", value: "#b91c1c" },
  { name: "Indigo", value: "#4338ca" },
  { name: "Slate", value: "#334155" },
];

const state = {
  image: null,
  annotations: [],
  selectedId: null,
  tool: "pan",
  color: COLORS[0].value,
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  pointer: null,
  preview: null,
  history: [],
  historyIndex: -1,
  dragActive: false,
  sessionDirty: false,
  lastSavedAt: null,
  panOverride: false,
  previousTool: "pan",
};

const dom = {
  canvas: document.getElementById("annotation-canvas"),
  canvasHost: document.getElementById("dropzone"),
  emptyState: document.getElementById("empty-state"),
  imageInput: document.getElementById("image-input"),
  sessionInput: document.getElementById("session-input"),
  uploadTrigger: document.getElementById("upload-trigger"),
  emptyUpload: document.getElementById("empty-upload"),
  emptyDemo: document.getElementById("empty-demo"),
  demoButton: document.getElementById("load-demo"),
  restoreButton: document.getElementById("restore-session"),
  importSession: document.getElementById("import-session"),
  saveSession: document.getElementById("save-session"),
  exportImage: document.getElementById("export-image"),
  zoomIn: document.getElementById("zoom-in"),
  zoomOut: document.getElementById("zoom-out"),
  fitView: document.getElementById("fit-view"),
  undo: document.getElementById("undo"),
  redo: document.getElementById("redo"),
  deleteSelected: document.getElementById("delete-selected"),
  toolButtons: document.querySelectorAll("[data-tool]"),
  colorSwatches: document.getElementById("color-swatches"),
  zoomSlider: document.getElementById("zoom-slider"),
  layerList: document.getElementById("layer-list"),
  detailsPanel: document.getElementById("details-panel"),
  annotationLabel: document.getElementById("annotation-label"),
  annotationCount: document.getElementById("annotation-count"),
  layerSummary: document.getElementById("layer-summary"),
  selectedType: document.getElementById("selected-type"),
  selectedColor: document.getElementById("selected-color"),
  selectedGeometry: document.getElementById("selected-geometry"),
  imageMeta: document.getElementById("image-meta"),
  statusTool: document.getElementById("status-tool"),
  statusZoom: document.getElementById("status-zoom"),
  statusSelection: document.getElementById("status-selection"),
  statusSession: document.getElementById("status-session"),
  liveRegion: document.getElementById("live-region"),
};

const ctx = dom.canvas.getContext("2d");
const resizeObserver = new ResizeObserver(() => resizeCanvas());

function cloneAnnotations(value) {
  return JSON.parse(JSON.stringify(value));
}

function generateId() {
  return `ann-${Math.random().toString(36).slice(2, 10)}`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (!dx && !dy) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }

  const t = clamp(
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy),
    0,
    1
  );

  const nearestX = start.x + dx * t;
  const nearestY = start.y + dy * t;
  return Math.hypot(point.x - nearestX, point.y - nearestY);
}

function getFitScale() {
  if (!state.image) return 1;
  const padding = 48;
  const width = Math.max(dom.canvas.width - padding * 2, 80);
  const height = Math.max(dom.canvas.height - padding * 2, 80);
  return Math.min(width / state.image.width, height / state.image.height);
}

function getScale() {
  return getFitScale() * state.zoom;
}

function screenToImage(point, scaleOverride = getScale()) {
  return {
    x: (point.x - state.offsetX) / scaleOverride,
    y: (point.y - state.offsetY) / scaleOverride,
  };
}

function imageToScreen(point, scaleOverride = getScale()) {
  return {
    x: point.x * scaleOverride + state.offsetX,
    y: point.y * scaleOverride + state.offsetY,
  };
}

function fitImage() {
  if (!state.image) return;
  state.zoom = 1;
  const scale = getScale();
  state.offsetX = (dom.canvas.width - state.image.width * scale) / 2;
  state.offsetY = (dom.canvas.height - state.image.height * scale) / 2;
  dom.zoomSlider.value = String(state.zoom);
  render();
}

function resizeCanvas() {
  const rect = dom.canvasHost.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const previousWidth = dom.canvas.width;
  const previousHeight = dom.canvas.height;
  let centerImage = null;

  if (state.image && previousWidth && previousHeight) {
    centerImage = screenToImage({ x: previousWidth / 2, y: previousHeight / 2 });
  }

  dom.canvas.width = Math.max(1, Math.round(rect.width * dpr));
  dom.canvas.height = Math.max(1, Math.round(rect.height * dpr));
  dom.canvas.style.width = `${rect.width}px`;
  dom.canvas.style.height = `${rect.height}px`;
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  if (state.image) {
    if (centerImage) {
      const scale = getScale();
      state.offsetX = dom.canvas.width / 2 - centerImage.x * scale;
      state.offsetY = dom.canvas.height / 2 - centerImage.y * scale;
    } else {
      fitImage();
    }
  }

  render();
}

function announce(message) {
  dom.liveRegion.textContent = "";
  window.requestAnimationFrame(() => {
    dom.liveRegion.textContent = message;
  });
}

function formatPercent(value) {
  return `${Math.round(value * 100)}%`;
}

function setTool(tool, { preserveOverride = false } = {}) {
  state.tool = tool;
  if (!preserveOverride) {
    state.panOverride = false;
  }
  dom.toolButtons.forEach((button) => {
    const active = button.dataset.tool === tool;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  dom.statusTool.textContent = TOOL_LABELS[tool];
  render();
}

function serializeSession() {
  return {
    image: state.image
      ? {
          name: state.image.name,
          src: state.image.src,
          width: state.image.width,
          height: state.image.height,
        }
      : null,
    annotations: cloneAnnotations(state.annotations),
    selectedId: state.selectedId,
    color: state.color,
    zoom: state.zoom,
    offsetX: state.offsetX,
    offsetY: state.offsetY,
    lastSavedAt: new Date().toISOString(),
  };
}

function persistAutosave() {
  const payload = serializeSession();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  state.sessionDirty = true;
  updateStatus();
}

function createSnapshot() {
  return {
    annotations: cloneAnnotations(state.annotations),
    selectedId: state.selectedId,
  };
}

function resetHistory() {
  state.history = [createSnapshot()];
  state.historyIndex = 0;
  updateHistoryButtons();
}

function pushHistory() {
  const snapshot = createSnapshot();
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(snapshot);
  state.historyIndex = state.history.length - 1;
  updateHistoryButtons();
  persistAutosave();
}

function applySnapshot(snapshot) {
  state.annotations = cloneAnnotations(snapshot.annotations);
  state.selectedId = snapshot.selectedId;
  updateDetails();
  updateLayers();
  render();
}

function undo() {
  if (state.historyIndex <= 0) return;
  state.historyIndex -= 1;
  applySnapshot(state.history[state.historyIndex]);
  updateHistoryButtons();
  announce("Undid last annotation change");
}

function redo() {
  if (state.historyIndex >= state.history.length - 1) return;
  state.historyIndex += 1;
  applySnapshot(state.history[state.historyIndex]);
  updateHistoryButtons();
  announce("Redid annotation change");
}

function updateHistoryButtons() {
  dom.undo.disabled = state.historyIndex <= 0;
  dom.redo.disabled = state.historyIndex >= state.history.length - 1;
}

function updateStatus() {
  dom.statusZoom.textContent = formatPercent(state.zoom);
  dom.statusSelection.textContent = getSelectedAnnotation()?.label || "None";
  if (state.lastSavedAt) {
    dom.statusSession.textContent = `Saved ${new Date(state.lastSavedAt).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  } else {
    dom.statusSession.textContent = state.sessionDirty ? "Auto-saved locally" : "Unsaved";
  }
  dom.zoomSlider.value = String(state.zoom);
}

function updateLayers() {
  const count = state.annotations.length;
  dom.annotationCount.textContent = `${count} ${count === 1 ? "layer" : "layers"}`;
  dom.layerSummary.textContent = count ? `${count} total annotations` : "No annotations";
  dom.layerList.innerHTML = "";

  state.annotations
    .slice()
    .reverse()
    .forEach((annotation) => {
      const row = document.createElement("div");
      row.className = "layer-row";
      if (annotation.id === state.selectedId) {
        row.classList.add("is-selected");
      }

      const visibilityButton = document.createElement("button");
      visibilityButton.type = "button";
      visibilityButton.className = "layer-select";
      visibilityButton.setAttribute("aria-label", annotation.visible ? "Hide annotation" : "Show annotation");
      visibilityButton.innerHTML = `<i data-lucide="${annotation.visible ? "eye" : "eye-off"}"></i>`;
      visibilityButton.addEventListener("click", () => toggleVisibility(annotation.id));

      const main = document.createElement("button");
      main.type = "button";
      main.className = "layer-main";
      main.innerHTML = `
        <div class="layer-title">
          <span class="layer-swatch" style="background:${annotation.color}"></span>
          <span class="layer-name">${annotation.label}</span>
        </div>
        <div class="layer-meta">${annotation.type === "rect" ? describeRect(annotation) : `${annotation.points.length} points`}</div>
      `;
      main.addEventListener("click", () => {
        state.selectedId = annotation.id;
        updateDetails();
        updateLayers();
        render();
        announce(`Selected ${annotation.label}`);
      });

      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "layer-action";
      deleteButton.setAttribute("aria-label", "Delete annotation");
      deleteButton.innerHTML = `<i data-lucide="trash-2"></i>`;
      deleteButton.addEventListener("click", () => deleteAnnotation(annotation.id));

      row.appendChild(visibilityButton);
      row.appendChild(main);
      row.appendChild(deleteButton);
      dom.layerList.appendChild(row);
    });

  if (window.lucide) {
    window.lucide.createIcons();
  }

  updateStatus();
}

function updateDetails() {
  const annotation = getSelectedAnnotation();
  const hasSelection = Boolean(annotation);
  dom.detailsPanel.classList.toggle("hidden", !hasSelection);
  dom.deleteSelected.disabled = !hasSelection;

  if (!annotation) {
    dom.annotationLabel.value = "";
    dom.selectedType.textContent = "";
    dom.selectedColor.textContent = "";
    dom.selectedGeometry.textContent = "";
    updateStatus();
    return;
  }

  dom.annotationLabel.value = annotation.label;
  dom.selectedType.textContent = annotation.type === "rect" ? "Rectangle" : "Freehand";
  dom.selectedColor.textContent = annotation.color;
  dom.selectedGeometry.textContent =
    annotation.type === "rect" ? describeRect(annotation) : `${annotation.points.length} points`;
  updateStatus();
}

function getSelectedAnnotation() {
  return state.annotations.find((annotation) => annotation.id === state.selectedId) || null;
}

function getAnnotationBounds(annotation) {
  if (annotation.type === "rect") {
    const left = Math.min(annotation.x, annotation.x + annotation.width);
    const top = Math.min(annotation.y, annotation.y + annotation.height);
    return {
      x: left,
      y: top,
      width: Math.abs(annotation.width),
      height: Math.abs(annotation.height),
    };
  }

  const xs = annotation.points.map((point) => point.x);
  const ys = annotation.points.map((point) => point.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

function describeRect(annotation) {
  const bounds = getAnnotationBounds(annotation);
  return `${Math.round(bounds.width)} x ${Math.round(bounds.height)} px`;
}

function buildSwatches() {
  dom.colorSwatches.innerHTML = "";

  COLORS.forEach((swatch) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "swatch-button";
    button.style.background = swatch.value;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(state.color === swatch.value));
    button.setAttribute("aria-label", `${swatch.name} annotation color`);
    if (state.color === swatch.value) {
      button.classList.add("is-active");
    }
    button.addEventListener("click", () => {
      state.color = swatch.value;
      const selected = getSelectedAnnotation();
      if (selected) {
        selected.color = swatch.value;
        pushHistory();
      }
      buildSwatches();
      updateLayers();
      updateDetails();
      render();
    });
    dom.colorSwatches.appendChild(button);
  });
}

function loadImageObject(source, name = "Uploaded image") {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      resolve({
        element: image,
        src: source,
        name,
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
    };
    image.onerror = reject;
    image.src = source;
  });
}

async function setImage(source, name) {
  const image = await loadImageObject(source, name);
  state.image = image;
  state.annotations = [];
  state.selectedId = null;
  state.lastSavedAt = null;
  dom.imageMeta.textContent = `${image.name} • ${image.width} x ${image.height}`;
  dom.emptyState.classList.add("hidden");
  fitImage();
  resetHistory();
  persistAutosave();
  updateLayers();
  updateDetails();
  announce(`${name} loaded`);
}

async function handleImageFile(file) {
  if (!file) return;
  const source = await readFileAsDataUrl(file);
  await setImage(source, file.name);
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function addAnnotation(annotation) {
  state.annotations.push(annotation);
  state.selectedId = annotation.id;
  pushHistory();
  updateLayers();
  updateDetails();
  render();
  announce(`Added ${annotation.label}`);
}

function updateSelectedAnnotation(deltaX, deltaY) {
  const annotation = getSelectedAnnotation();
  if (!annotation) return;

  if (annotation.type === "rect") {
    annotation.x += deltaX;
    annotation.y += deltaY;
  } else {
    annotation.points = annotation.points.map((point) => ({
      x: point.x + deltaX,
      y: point.y + deltaY,
    }));
  }
}

function toggleVisibility(id) {
  const annotation = state.annotations.find((item) => item.id === id);
  if (!annotation) return;
  annotation.visible = !annotation.visible;
  pushHistory();
  updateLayers();
  updateDetails();
  render();
}

function deleteAnnotation(id) {
  const current = state.annotations.find((annotation) => annotation.id === id);
  if (!current) return;
  state.annotations = state.annotations.filter((annotation) => annotation.id !== id);
  if (state.selectedId === id) {
    state.selectedId = null;
  }
  pushHistory();
  updateLayers();
  updateDetails();
  render();
  announce(`Deleted ${current.label}`);
}

function deleteSelected() {
  if (!state.selectedId) return;
  deleteAnnotation(state.selectedId);
}

function hitTest(point) {
  const tolerance = 10 / getScale();
  for (let index = state.annotations.length - 1; index >= 0; index -= 1) {
    const annotation = state.annotations[index];
    if (!annotation.visible) continue;

    if (annotation.type === "rect") {
      const bounds = getAnnotationBounds(annotation);
      if (
        point.x >= bounds.x - tolerance &&
        point.x <= bounds.x + bounds.width + tolerance &&
        point.y >= bounds.y - tolerance &&
        point.y <= bounds.y + bounds.height + tolerance
      ) {
        return annotation;
      }
      continue;
    }

    for (let pointIndex = 1; pointIndex < annotation.points.length; pointIndex += 1) {
      if (
        distanceToSegment(point, annotation.points[pointIndex - 1], annotation.points[pointIndex]) <= tolerance
      ) {
        return annotation;
      }
    }
  }

  return null;
}

function normalizeRect(start, end) {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

function drawAnnotation(annotation, { selected = false, preview = false } = {}) {
  if (annotation.visible === false && !preview) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = annotation.color;
  ctx.fillStyle = `${annotation.color}26`;
  const lineWidth = selected ? 4 / getScale() : 3 / getScale();
  ctx.lineWidth = lineWidth;

  if (annotation.type === "rect") {
    const bounds = getAnnotationBounds(annotation);
    ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
    ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);

    if (selected) {
      ctx.strokeStyle = "#ffffff";
      ctx.setLineDash([8 / getScale(), 6 / getScale()]);
      ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
    }
  } else {
    if (annotation.points.length < 2) {
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(annotation.points[0].x, annotation.points[0].y);
    for (let index = 1; index < annotation.points.length; index += 1) {
      ctx.lineTo(annotation.points[index].x, annotation.points[index].y);
    }
    ctx.stroke();

    if (selected) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2 / getScale();
      ctx.setLineDash([7 / getScale(), 5 / getScale()]);
      ctx.stroke();
    }
  }

  if (preview) {
    ctx.globalAlpha = 0.7;
  }

  ctx.restore();
}

function drawBackgroundGrid() {
  const size = 28;
  for (let y = 0; y < dom.canvas.height; y += size) {
    for (let x = 0; x < dom.canvas.width; x += size) {
      const even = ((x / size) + (y / size)) % 2 === 0;
      ctx.fillStyle = even ? "rgba(255,255,255,0.15)" : "rgba(29,43,42,0.04)";
      ctx.fillRect(x, y, size, size);
    }
  }
}

function render() {
  ctx.clearRect(0, 0, dom.canvas.width, dom.canvas.height);
  drawBackgroundGrid();

  if (!state.image) {
    updateStatus();
    return;
  }

  ctx.save();
  ctx.setTransform(getScale(), 0, 0, getScale(), state.offsetX, state.offsetY);
  ctx.drawImage(state.image.element, 0, 0);

  state.annotations.forEach((annotation) =>
    drawAnnotation(annotation, { selected: annotation.id === state.selectedId })
  );

  if (state.preview) {
    drawAnnotation(state.preview, { preview: true, selected: true });
  }
  ctx.restore();
  updateStatus();
}

function getPointerPosition(event) {
  const rect = dom.canvas.getBoundingClientRect();
  const dpr = dom.canvas.width / rect.width;
  return {
    x: (event.clientX - rect.left) * dpr,
    y: (event.clientY - rect.top) * dpr,
  };
}

function onPointerDown(event) {
  if (!state.image) return;
  dom.canvas.focus();
  const screenPoint = getPointerPosition(event);
  const imagePoint = screenToImage(screenPoint);
  const activeTool = state.tool;

  if (activeTool === "rect") {
    state.preview = {
      id: "preview",
      type: "rect",
      color: state.color,
      visible: true,
      x: imagePoint.x,
      y: imagePoint.y,
      width: 0,
      height: 0,
      label: "Preview",
    };
    state.pointer = {
      mode: "draw-rect",
      startImage: imagePoint,
    };
    render();
    return;
  }

  if (activeTool === "freehand") {
    state.preview = {
      id: "preview",
      type: "freehand",
      color: state.color,
      visible: true,
      points: [imagePoint],
      label: "Preview",
    };
    state.pointer = {
      mode: "draw-freehand",
    };
    render();
    return;
  }

  const hit = hitTest(imagePoint);
  if (hit) {
    state.selectedId = hit.id;
    updateLayers();
    updateDetails();
    state.pointer = {
      mode: "move-annotation",
      startImage: imagePoint,
      original: cloneAnnotations([hit])[0],
      moved: false,
    };
    render();
    return;
  }

  state.selectedId = null;
  updateLayers();
  updateDetails();
  state.pointer = {
    mode: "pan-canvas",
    startScreen: screenPoint,
    startOffsetX: state.offsetX,
    startOffsetY: state.offsetY,
  };
}

function onPointerMove(event) {
  if (!state.pointer || !state.image) return;
  const screenPoint = getPointerPosition(event);
  const imagePoint = screenToImage(screenPoint);

  if (state.pointer.mode === "draw-rect") {
    const bounds = normalizeRect(state.pointer.startImage, imagePoint);
    state.preview = {
      ...state.preview,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    };
    render();
    return;
  }

  if (state.pointer.mode === "draw-freehand") {
    const points = state.preview.points;
    const last = points[points.length - 1];
    if (!last || Math.hypot(last.x - imagePoint.x, last.y - imagePoint.y) > 2 / getScale()) {
      points.push(imagePoint);
      render();
    }
    return;
  }

  if (state.pointer.mode === "move-annotation") {
    const annotation = getSelectedAnnotation();
    if (!annotation) return;
    const deltaX = imagePoint.x - state.pointer.startImage.x;
    const deltaY = imagePoint.y - state.pointer.startImage.y;
    state.pointer.moved = Math.abs(deltaX) > 0.5 || Math.abs(deltaY) > 0.5;

    if (annotation.type === "rect") {
      annotation.x = state.pointer.original.x + deltaX;
      annotation.y = state.pointer.original.y + deltaY;
    } else {
      annotation.points = state.pointer.original.points.map((point) => ({
        x: point.x + deltaX,
        y: point.y + deltaY,
      }));
    }
    updateDetails();
    render();
    return;
  }

  if (state.pointer.mode === "pan-canvas") {
    state.offsetX = state.pointer.startOffsetX + (screenPoint.x - state.pointer.startScreen.x);
    state.offsetY = state.pointer.startOffsetY + (screenPoint.y - state.pointer.startScreen.y);
    render();
  }
}

function onPointerUp() {
  if (!state.pointer) return;

  if (state.pointer.mode === "draw-rect" && state.preview) {
    if (state.preview.width > 4 && state.preview.height > 4) {
      addAnnotation({
        id: generateId(),
        type: "rect",
        color: state.color,
        visible: true,
        x: state.preview.x,
        y: state.preview.y,
        width: state.preview.width,
        height: state.preview.height,
        label: `Rectangle ${state.annotations.filter((item) => item.type === "rect").length + 1}`,
      });
    }
  }

  if (state.pointer.mode === "draw-freehand" && state.preview) {
    if (state.preview.points.length > 1) {
      addAnnotation({
        id: generateId(),
        type: "freehand",
        color: state.color,
        visible: true,
        points: cloneAnnotations(state.preview.points),
        label: `Freehand ${state.annotations.filter((item) => item.type === "freehand").length + 1}`,
      });
    }
  }

  if (state.pointer.mode === "move-annotation" && state.pointer.moved) {
    pushHistory();
    updateLayers();
    updateDetails();
    announce("Moved annotation");
  }

  state.pointer = null;
  state.preview = null;
  render();
}

function zoomAt(nextZoom, origin = { x: dom.canvas.width / 2, y: dom.canvas.height / 2 }) {
  if (!state.image) return;
  const clampedZoom = clamp(nextZoom, 0.25, 6);
  const previousScale = getScale();
  const focalImage = screenToImage(origin, previousScale);
  state.zoom = clampedZoom;
  const nextScale = getScale();
  state.offsetX = origin.x - focalImage.x * nextScale;
  state.offsetY = origin.y - focalImage.y * nextScale;
  render();
}

function onWheel(event) {
  if (!state.image) return;
  event.preventDefault();
  const point = getPointerPosition(event);
  const direction = event.deltaY > 0 ? -0.12 : 0.12;
  zoomAt(state.zoom + direction, point);
}

function exportAnnotatedImage() {
  if (!state.image) return;
  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = state.image.width;
  exportCanvas.height = state.image.height;
  const exportCtx = exportCanvas.getContext("2d");
  exportCtx.drawImage(state.image.element, 0, 0);
  exportCtx.setTransform(1, 0, 0, 1, 0, 0);

  state.annotations.forEach((annotation) => {
    exportCtx.save();
    exportCtx.lineCap = "round";
    exportCtx.lineJoin = "round";
    exportCtx.strokeStyle = annotation.color;
    exportCtx.fillStyle = `${annotation.color}26`;
    exportCtx.lineWidth = 4;
    if (annotation.visible === false) {
      exportCtx.restore();
      return;
    }
    if (annotation.type === "rect") {
      const bounds = getAnnotationBounds(annotation);
      exportCtx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
      exportCtx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
    } else {
      exportCtx.beginPath();
      exportCtx.moveTo(annotation.points[0].x, annotation.points[0].y);
      for (let index = 1; index < annotation.points.length; index += 1) {
        exportCtx.lineTo(annotation.points[index].x, annotation.points[index].y);
      }
      exportCtx.stroke();
    }
    exportCtx.restore();
  });

  exportCanvas.toBlob((blob) => {
    if (!blob) return;
    downloadBlob(blob, createDownloadName("annotated", "png"));
    announce("Exported annotated image");
  }, "image/png");
}

function createDownloadName(suffix, extension) {
  const base = state.image?.name?.replace(/\.[^.]+$/, "") || "review";
  return `${base}-${suffix}.${extension}`;
}

function saveSessionToFile() {
  if (!state.image) return;
  const payload = serializeSession();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  state.lastSavedAt = payload.lastSavedAt;
  state.sessionDirty = false;
  updateStatus();
  downloadBlob(blob, createDownloadName("session", "json"));
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  announce("Saved review session");
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

async function loadSessionObject(payload) {
  if (!payload?.image?.src) return;
  const image = await loadImageObject(payload.image.src, payload.image.name || "Saved image");
  state.image = image;
  state.annotations = cloneAnnotations(payload.annotations || []);
  state.selectedId = payload.selectedId || null;
  state.color = payload.color || COLORS[0].value;
  state.zoom = clamp(payload.zoom || 1, 0.25, 6);
  state.offsetX = payload.offsetX || 0;
  state.offsetY = payload.offsetY || 0;
  state.lastSavedAt = payload.lastSavedAt || null;
  dom.imageMeta.textContent = `${image.name} • ${image.width} x ${image.height}`;
  dom.emptyState.classList.add("hidden");
  buildSwatches();
  resetHistory();
  updateLayers();
  updateDetails();
  render();
  announce("Review session restored");
}

async function handleSessionFile(file) {
  if (!file) return;
  const text = await file.text();
  const payload = JSON.parse(text);
  await loadSessionObject(payload);
}

function createDemoPhoto() {
  const demoCanvas = document.createElement("canvas");
  demoCanvas.width = 1600;
  demoCanvas.height = 1200;
  const demoCtx = demoCanvas.getContext("2d");

  const background = demoCtx.createLinearGradient(0, 0, 0, demoCanvas.height);
  background.addColorStop(0, "#faf7f2");
  background.addColorStop(1, "#d8d0c3");
  demoCtx.fillStyle = background;
  demoCtx.fillRect(0, 0, demoCanvas.width, demoCanvas.height);

  demoCtx.fillStyle = "rgba(0, 0, 0, 0.08)";
  demoCtx.beginPath();
  demoCtx.ellipse(800, 930, 360, 75, 0, 0, Math.PI * 2);
  demoCtx.fill();

  demoCtx.fillStyle = "#f8efe6";
  demoCtx.fillRect(420, 250, 320, 520);

  const boxGradient = demoCtx.createLinearGradient(420, 250, 740, 770);
  boxGradient.addColorStop(0, "#f9c9b7");
  boxGradient.addColorStop(1, "#d96f4a");
  demoCtx.fillStyle = boxGradient;
  demoCtx.fillRect(470, 320, 220, 380);

  demoCtx.fillStyle = "#ffffff";
  demoCtx.font = "700 56px Segoe UI";
  demoCtx.fillText("SOLA", 510, 420);
  demoCtx.font = "500 28px Segoe UI";
  demoCtx.fillText("Hydrating Serum", 510, 470);

  const bottleGradient = demoCtx.createLinearGradient(780, 260, 1040, 770);
  bottleGradient.addColorStop(0, "#2f5f61");
  bottleGradient.addColorStop(1, "#16363b");
  demoCtx.fillStyle = bottleGradient;
  demoCtx.beginPath();
  demoCtx.roundRect(780, 300, 260, 500, 54);
  demoCtx.fill();

  demoCtx.fillStyle = "#10181a";
  demoCtx.fillRect(860, 220, 100, 120);

  demoCtx.fillStyle = "#f7efe4";
  demoCtx.beginPath();
  demoCtx.roundRect(836, 410, 148, 168, 18);
  demoCtx.fill();

  demoCtx.fillStyle = "#16363b";
  demoCtx.font = "700 48px Segoe UI";
  demoCtx.fillText("SOLA", 860, 492);
  demoCtx.font = "500 24px Segoe UI";
  demoCtx.fillText("Vitamin C", 872, 536);

  demoCtx.strokeStyle = "rgba(255,255,255,0.28)";
  demoCtx.lineWidth = 4;
  demoCtx.beginPath();
  demoCtx.moveTo(810, 350);
  demoCtx.lineTo(1000, 620);
  demoCtx.stroke();

  return demoCanvas.toDataURL("image/png");
}

function readStoredSession() {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (error) {
    window.localStorage.removeItem(STORAGE_KEY);
    return null;
  }
}

function maybeShowRestore() {
  dom.restoreButton.classList.toggle("hidden", !readStoredSession());
}

function isEditingElement(target) {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

function handleKeyboard(event) {
  if (isEditingElement(event.target)) return;

  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) {
      redo();
    } else {
      undo();
    }
    return;
  }

  if (modifier && event.key.toLowerCase() === "y") {
    event.preventDefault();
    redo();
    return;
  }

  if (event.key === " ") {
    if (!state.panOverride) {
      state.previousTool = state.tool;
      state.panOverride = true;
      setTool("pan", { preserveOverride: true });
    }
    event.preventDefault();
    return;
  }

  switch (event.key.toLowerCase()) {
    case "u":
      event.preventDefault();
      dom.imageInput.click();
      break;
    case "v":
      event.preventDefault();
      setTool("pan");
      break;
    case "r":
      event.preventDefault();
      setTool("rect");
      break;
    case "f":
      event.preventDefault();
      setTool("freehand");
      break;
    case "0":
      event.preventDefault();
      fitImage();
      break;
    case "=":
    case "+":
      event.preventDefault();
      zoomAt(state.zoom + 0.15);
      break;
    case "-":
    case "_":
      event.preventDefault();
      zoomAt(state.zoom - 0.15);
      break;
    case "escape":
      state.preview = null;
      state.pointer = null;
      state.selectedId = null;
      updateLayers();
      updateDetails();
      render();
      break;
    default:
      break;
  }

  if (event.key === "Delete" || event.key === "Backspace") {
    if (state.selectedId) {
      event.preventDefault();
      deleteSelected();
    }
    return;
  }

  if (state.selectedId && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
    event.preventDefault();
    const distance = event.shiftKey ? 10 : 1;
    if (event.key === "ArrowUp") updateSelectedAnnotation(0, -distance);
    if (event.key === "ArrowDown") updateSelectedAnnotation(0, distance);
    if (event.key === "ArrowLeft") updateSelectedAnnotation(-distance, 0);
    if (event.key === "ArrowRight") updateSelectedAnnotation(distance, 0);
    pushHistory();
    updateLayers();
    updateDetails();
    render();
  }
}

function handleKeyUp(event) {
  if (event.key === " " && state.panOverride) {
    state.panOverride = false;
    setTool(state.previousTool || "pan");
  }
}

function registerEvents() {
  dom.uploadTrigger.addEventListener("click", () => dom.imageInput.click());
  dom.emptyUpload.addEventListener("click", () => dom.imageInput.click());
  dom.imageInput.addEventListener("change", (event) => handleImageFile(event.target.files?.[0]));

  dom.demoButton.addEventListener("click", async () => setImage(createDemoPhoto(), "demo-product-photo.png"));
  dom.emptyDemo.addEventListener("click", async () => setImage(createDemoPhoto(), "demo-product-photo.png"));

  dom.restoreButton.addEventListener("click", async () => {
    const stored = readStoredSession();
    if (stored) {
      await loadSessionObject(stored);
    }
  });

  dom.importSession.addEventListener("click", () => dom.sessionInput.click());
  dom.sessionInput.addEventListener("change", (event) => handleSessionFile(event.target.files?.[0]));
  dom.saveSession.addEventListener("click", saveSessionToFile);
  dom.exportImage.addEventListener("click", exportAnnotatedImage);

  dom.zoomIn.addEventListener("click", () => zoomAt(state.zoom + 0.15));
  dom.zoomOut.addEventListener("click", () => zoomAt(state.zoom - 0.15));
  dom.fitView.addEventListener("click", fitImage);
  dom.zoomSlider.addEventListener("input", (event) => zoomAt(Number(event.target.value)));

  dom.undo.addEventListener("click", undo);
  dom.redo.addEventListener("click", redo);
  dom.deleteSelected.addEventListener("click", deleteSelected);

  dom.toolButtons.forEach((button) => {
    button.addEventListener("click", () => setTool(button.dataset.tool));
  });

  dom.annotationLabel.addEventListener("input", (event) => {
    const selected = getSelectedAnnotation();
    if (!selected) return;
    selected.label = event.target.value.trim() || `${selected.type === "rect" ? "Rectangle" : "Freehand"} note`;
    pushHistory();
    updateLayers();
    updateDetails();
    render();
  });

  dom.canvas.addEventListener("pointerdown", onPointerDown);
  dom.canvas.addEventListener("pointermove", onPointerMove);
  dom.canvas.addEventListener("pointerup", onPointerUp);
  dom.canvas.addEventListener("pointerleave", onPointerUp);
  dom.canvas.addEventListener("wheel", onWheel, { passive: false });

  ["dragenter", "dragover"].forEach((type) => {
    dom.canvasHost.addEventListener(type, (event) => {
      event.preventDefault();
      dom.canvasHost.classList.add("is-dragover");
    });
  });

  ["dragleave", "drop"].forEach((type) => {
    dom.canvasHost.addEventListener(type, (event) => {
      event.preventDefault();
      if (type === "drop") {
        const [file] = [...(event.dataTransfer?.files || [])];
        if (!file) return;
        if (file.type.startsWith("image/")) {
          handleImageFile(file);
        } else if (file.type === "application/json" || file.name.endsWith(".json")) {
          handleSessionFile(file);
        }
      }
      dom.canvasHost.classList.remove("is-dragover");
    });
  });

  document.addEventListener("keydown", handleKeyboard);
  document.addEventListener("keyup", handleKeyUp);
}

function initLucide() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function init() {
  initLucide();
  buildSwatches();
  registerEvents();
  resizeObserver.observe(dom.canvasHost);
  maybeShowRestore();
  dom.deleteSelected.disabled = true;
  updateHistoryButtons();
  updateStatus();
  render();
}

init();
