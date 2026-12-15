/* ========================================
   onePixelOkGogo Overlay — Content Script
   Overlay rendering + Panel UI (Shadow DOM).
   Replaces the iframe-based panel so DevTools
   device-mode zoom doesn't misalign clicks.
   ======================================== */
(function () {
  'use strict';

  // Installation can race with Chrome's automatic content-script injection.
  if (globalThis.__onePixelLoaded) return;
  globalThis.__onePixelLoaded = true;

  let STORAGE_KEY;
  const WRITER_ID = crypto.randomUUID();
  let saveTimer;
  let savePending = false;
  let writeInFlight = false;
  let saveError = '';
  let stateLoaded = false;
  let revision = 0;
  let endDrag = null;
  let layerListSignature = '';
  let guideListSignature = '';
  const MAX_LAYERS = 50;

  let state = {
    layers: [],
    selectedLayerIndex: -1,
    allVisible: true,
    guides: [],
    guidesVisible: true,
    guidesLocked: false,
    guideStyle: { width: 1, style: 'dashed', color: '#ff2a76' },
  };

  // Overlay containers (light DOM on the page)
  let container = null;
  let guidesContainer = null;

  // Panel host + shadow root
  let panelContainer = null;
  let panelShadow = null;
  let panelInitPromise = null;
  let activeTab = 'layers';

  /* ---------- Init ---------- */
  async function init() {
    createContainer();
    createGuidesContainer();
    await loadState();
    setupKeyboard();
    setupMessageListener();
    setupStorageListener();
    setupPasteListener();
    window.addEventListener('resize', () => {
      endDrag?.();
      clampPanel();
      renderOverlays();
    });
    window.addEventListener('pagehide', () => { endDrag?.(); flushState(true); });
    window.addEventListener('pageshow', (event) => { if (event.persisted) loadState(); });
    window.addEventListener('blur', flushState);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        endDrag?.();
        flushState();
      }
    });
  }

  function createContainer() {
    const existing = document.getElementById('pp-overlay-container');
    if (existing) existing.remove();
    container = document.createElement('div');
    container.id = 'pp-overlay-container';
    document.documentElement.appendChild(container);
  }

  function createGuidesContainer() {
    const existing = document.getElementById('pp-guides-container');
    if (existing) existing.remove();
    guidesContainer = document.createElement('div');
    guidesContainer.id = 'pp-guides-container';
    document.documentElement.appendChild(guidesContainer);
  }

  /* ---------- State I/O ---------- */
  async function loadState() {
    const before = revision;
    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      if (before !== revision || savePending || writeInFlight || endDrag) return;
      if (data[STORAGE_KEY]) state = { ...state, ...data[STORAGE_KEY] };
      stateLoaded = true;
      const fixed = migrateLayersToFixed();
      const documentCoords = migrateLayersToDocumentCoords();
      if (fixed || documentCoords) persistState();
      renderOverlays();
      renderPanelUI();
    } catch (error) {
      reportSaveError('Could not load saved layers. Reload this page to retry.');
    }
  }

  function migrateLayersToFixed() {
    if (!state.layers || !state.layers.length) return;
    let changed = false;
    state.layers.forEach((layer) => {
      if (layer.fixedMigrated) return;
      const naturalW = layer.naturalWidth || 0;
      const scale = layer.scale || 1;
      const iw = naturalW * scale;
      const vw = window.innerWidth;
      layer.offsetX = Math.round((vw - iw) / 2);
      layer.offsetY = 0;
      layer.fixedMigrated = true;
      changed = true;
    });
    return changed;
  }

  function migrateLayersToDocumentCoords() {
    if (!state.layers || !state.layers.length) return;
    const sx = window.scrollX || 0;
    const sy = window.scrollY || 0;
    let changed = false;
    state.layers.forEach((layer) => {
      if (layer.docMigrated) return;
      layer.offsetX = (layer.offsetX || 0) + sx;
      layer.offsetY = (layer.offsetY || 0) + sy;
      layer.docMigrated = true;
      changed = true;
    });
    return changed;
  }

  // Batch rapid edits and serialize writes; storage is persistence, not the UI clock.
  function persistState() {
    revision++;
    savePending = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushState, 100);
  }

  function reportSaveError(message) {
    saveError = message;
    const status = $p('#saveStatus');
    if (status) {
      status.hidden = !message;
      status.textContent = message;
    }
  }

  function flushState(leaving = false) {
    clearTimeout(saveTimer);
    // On navigation, submit the latest snapshot after any already-issued write:
    // this document's callbacks may never run again to drain the queue.
    if (!savePending || (writeInFlight && leaving !== true) || !stateLoaded) return;
    savePending = false;
    writeInFlight = true;
    try {
      chrome.storage.local.set({ [STORAGE_KEY]: { ...state, _writer: WRITER_ID } }, () => {
        writeInFlight = false;
        if (chrome.runtime.lastError) {
          savePending = true;
          reportSaveError('Changes are not saved. Click here to retry.');
          return;
        }
        reportSaveError('');
        if (savePending) flushState();
      });
    } catch (error) {
      writeInFlight = false;
      savePending = true;
      reportSaveError('Extension connection lost. Reload this page before editing.');
    }
  }

  function saveState() {
    persistState();
    renderOverlays();
    renderPanelUI();
  }

  function setupStorageListener() {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const next = changes[STORAGE_KEY]?.newValue;
      // Ignore our own delayed echoes and protect uncommitted local edits.
      if (!next || next._writer === WRITER_ID || savePending || writeInFlight || endDrag) return;
      revision++;
      state = { ...state, ...next };
      renderOverlays();
      renderPanelUI();
    });
  }

  /* ---------- Message listener ---------- */
  function setupMessageListener() {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg.type === 'RENDER') {
        loadState();
        sendResponse({ ok: true });
      } else if (msg.type === 'TOGGLE_PANEL') {
        togglePanel();
        sendResponse({ ok: true });
      } else if (msg.type === 'CLOSE_PANEL') {
        closePanel();
        sendResponse({ ok: true });
      } else if (msg.type === 'ALIGN_ORIGIN') {
        alignLayer(msg.origin);
        sendResponse({ ok: true });
      }
      return false;
    });
  }

  function alignLayer(originStr, targetLayerIndex = state.selectedLayerIndex) {
    const layer = state.layers[targetLayerIndex];
    if (!layer || layer.locked || !container) return;

    const img = container.querySelector(`img[data-index="${targetLayerIndex}"]`);
    if (!img) return;

    const naturalW = img.naturalWidth || layer.naturalWidth || 0;
    const naturalH = img.naturalHeight || layer.naturalHeight || 0;
    if (!naturalW || !naturalH) {
      img.addEventListener('load', () => alignLayer(originStr, targetLayerIndex), { once: true });
      return;
    }
    layer.naturalWidth = naturalW;
    layer.naturalHeight = naturalH;
    const scale = layer.scale || 1;
    const iw = naturalW * scale;
    const ih = naturalH * scale;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const sx = window.scrollX || 0;
    const sy = window.scrollY || 0;

    let left = 0;
    let top = 0;
    const centerX = (vw - iw) / 2 + sx;
    const centerY = (vh - ih) / 2 + sy;
    const currentX = layer.offsetX !== undefined ? layer.offsetX : centerX;
    const currentY = layer.offsetY !== undefined ? layer.offsetY : sy;

    switch (originStr || 'top') {
      case 'top':    left = currentX;       top = sy;             break;
      case 'bottom': left = currentX;       top = sy + vh - ih;   break;
      case 'left':   left = sx;             top = currentY;       break;
      case 'right':  left = sx + vw - iw;   top = currentY;       break;
      case 'center':
      default:
        left = centerX;
        top = (ih <= vh) ? centerY : currentY;
        break;
    }

    layer.offsetX = Math.round(left);
    layer.offsetY = Math.round(top);
    layer.origin = originStr;
    saveState();
  }

  /* ---------- Panel (Shadow DOM) ---------- */
  async function ensurePanel() {
    if (!panelInitPromise) {
      panelInitPromise = createPanel().catch((error) => {
        panelContainer?.remove();
        panelContainer = null;
        panelShadow = null;
        panelInitPromise = null;
        throw error;
      });
    }
    await panelInitPromise;
  }

  async function createPanel() {
    panelContainer = document.createElement('div');
    panelContainer.id = 'pp-panel-container';
    panelContainer.classList.add('pp-hidden');

    panelShadow = panelContainer.attachShadow({ mode: 'open' });

    const [cssText, htmlText] = await Promise.all([
      fetch(chrome.runtime.getURL('popup.css')).then((r) => r.text()),
      fetch(chrome.runtime.getURL('popup.html')).then((r) => r.text()),
    ]);

    // Base styles for the shadow root: layout for host + drag header (which
    // previously lived in content.css and is now inside the shadow).
    const baseCSS = `
      :host {
        display: flex;
        flex-direction: column;
      }
      #pp-panel-drag-header {
        height: 28px;
        background: transparent;
        cursor: grab;
        display: flex;
        align-items: center;
        justify-content: center;
        border-bottom: 1px solid rgba(255, 255, 255, 0.05);
        user-select: none;
        touch-action: none;
        flex-shrink: 0;
      }
      #pp-panel-drag-header:active { cursor: grabbing; }
      #pp-panel-drag-header::before {
        content: "•••";
        color: rgba(255, 255, 255, 0.3);
        font-size: 16px;
        line-height: 1;
        letter-spacing: 4px;
      }
      .pp-popup-host {
        flex: 1;
        display: flex;
        flex-direction: column;
        min-height: 0;
        overflow-y: auto;
        overflow-x: hidden;
      }
    `;

    const styleEl = document.createElement('style');
    styleEl.textContent = baseCSS + '\n' + cssText;
    panelShadow.appendChild(styleEl);

    // Parse popup.html
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlText, 'text/html');

    // Clone font/preconnect link tags from <head> into shadow root (skip the
    // popup.css link — we already injected its contents inline).
    doc.head.querySelectorAll('link').forEach((link) => {
      const href = link.getAttribute('href') || '';
      if (href === 'popup.css') return;
      panelShadow.appendChild(link.cloneNode(true));
    });

    // Drag header
    const header = document.createElement('div');
    header.id = 'pp-panel-drag-header';
    panelShadow.appendChild(header);

    // Strip any scripts from parsed body, then move children into shadow root
    doc.body.querySelectorAll('script').forEach((s) => s.remove());

    const popupHost = document.createElement('div');
    popupHost.className = 'pp-popup-host';
    while (doc.body.firstChild) {
      popupHost.appendChild(doc.body.firstChild);
    }
    panelShadow.appendChild(popupHost);

    popupHost.querySelectorAll('img[src]').forEach((img) => {
      img.src = chrome.runtime.getURL(img.getAttribute('src'));
    });
    document.documentElement.appendChild(panelContainer);

    setupPanelDrag(header);
    setupPanelEvents();
    setupPanelDragDrop();
    reportSaveError(saveError);
    renderPanelUI();
  }

  async function togglePanel() {
    try {
      await ensurePanel();
      if (!panelContainer.classList.contains('pp-hidden')) closePanel();
      else {
        panelContainer.classList.remove('pp-hidden');
        clampPanel();
      }
    } catch (error) {
      console.warn('Could not open OnePixelOkGoGo:', error);
    }
  }

  function closePanel() {
    endDrag?.();
    panelShadow?.activeElement?.blur();
    panelContainer?.classList.add('pp-hidden');
    flushState();
  }

  function clampPanel(left, top) {
    if (!panelContainer?.isConnected) return;
    const x = Math.round(Math.max(0, Math.min(left ?? panelContainer.offsetLeft, window.innerWidth - panelContainer.offsetWidth)));
    const y = Math.round(Math.max(0, Math.min(top ?? panelContainer.offsetTop, window.innerHeight - panelContainer.offsetHeight)));
    panelContainer.style.setProperty('right', 'auto', 'important');
    panelContainer.style.setProperty('left', x + 'px', 'important');
    panelContainer.style.setProperty('top', y + 'px', 'important');
  }

  function setupPanelDrag(header) {
    header.addEventListener('pointerdown', (event) => {
      const rect = panelContainer.getBoundingClientRect();
      startPointerDrag(event, (point) => {
        clampPanel(rect.left + point.clientX - event.clientX, rect.top + point.clientY - event.clientY);
      });
    });
  }

  // One pointer lifecycle for the panel, image and guides, including window blur.
  function startPointerDrag(event, move, done = () => {}) {
    if (event.button !== 0 || event.isPrimary === false || endDrag) return;
    event.preventDefault();
    event.stopPropagation();
    panelShadow?.activeElement?.blur();
    const target = event.currentTarget;
    const pointerId = event.pointerId;
    let frame = 0;
    let latest = event;
    let moved = false;
    const paint = () => {
      frame = 0;
      if (moved) move(latest);
    };
    const onMove = (point) => {
      if (point.pointerId !== pointerId) return;
      if (point.pointerType === 'mouse' && point.buttons === 0) { finish(); return; }
      point.preventDefault();
      point.stopPropagation();
      latest = point;
      moved = true;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onScroll = () => {
      moved = true;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onEnd = (point) => {
      if (point.pointerId !== pointerId) return;
      if (point.type === 'pointerup' && (point.clientX !== latest.clientX || point.clientY !== latest.clientY)) {
        latest = point;
        moved = true;
      }
      finish();
    };
    const finish = () => {
      if (endDrag !== finish) return;
      cancelAnimationFrame(frame);
      paint();
      endDrag = null;
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onEnd, true);
      document.removeEventListener('pointercancel', onEnd, true);
      target.removeEventListener('lostpointercapture', onEnd);
      window.removeEventListener('blur', finish);
      window.removeEventListener('scroll', onScroll);
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      target.classList.remove('pp-dragging');
      done();
    };
    endDrag = finish;
    target.classList.add('pp-dragging');
    target.setPointerCapture(pointerId);
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onEnd, true);
    document.addEventListener('pointercancel', onEnd, true);
    target.addEventListener('lostpointercapture', onEnd);
    window.addEventListener('blur', finish);
    window.addEventListener('scroll', onScroll);
  }

  function $p(sel) { return panelShadow ? panelShadow.querySelector(sel) : null; }
  function $$p(sel) { return panelShadow ? panelShadow.querySelectorAll(sel) : []; }

  function setupPanelEvents() {
    const verEl = $p('#appVersion');
    if (verEl) verEl.textContent = 'v' + chrome.runtime.getManifest().version;

    $p('#saveStatus').addEventListener('click', flushState);
    const fileInput = $p('#fileInput');
    $p('#btnUpload').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      addImagesFromFiles(e.target.files);
      fileInput.value = '';
    });
    $p('#btnPaste').addEventListener('click', handlePasteButton);

    $p('#btnShow').addEventListener('click', toggleSelectedShow);
    $p('#btnLock').addEventListener('click', toggleSelectedLock);
    $p('#btnInvert').addEventListener('click', toggleSelectedInvert);
    $p('#btnReset').addEventListener('click', resetSelectedPosition);
    $p('#btnDelete').addEventListener('click', deleteSelected);

    const btnClose = $p('#btnClose');
    if (btnClose) {
      btnClose.addEventListener('click', () => {
        closePanel();
      });
    }

    const inputX = $p('#inputX');
    const inputY = $p('#inputY');
    const inputScale = $p('#inputScale');
    const opacitySlider = $p('#opacitySlider');

    [[inputX, 'offsetX'], [inputY, 'offsetY'], [inputScale, 'scale']].forEach(([input, key]) => {
      input.addEventListener('input', () => {
        const value = input.valueAsNumber;
        if (!Number.isFinite(value) || (key === 'scale' && value < 0.001)) return;
        updateSelectedField(key, key === 'scale' ? Math.round(value * 1000) / 1000 : value);
      });
      input.addEventListener('blur', () => {
        const layer = selectedLayer();
        if (layer) input.value = layer[key];
        flushState();
      });
    });

    opacitySlider.addEventListener('input', () => {
      const layer = selectedLayer();
      if (!layer) return;
      layer.opacity = opacitySlider.value / 100;
      const valEl = $p('#opacityValue');
      if (valEl) valEl.textContent = opacitySlider.value + '%';
      updateOpacitySliderTrack();
      saveState();
    });

    $$p('.pp-arrow-btn').forEach((btn) => {
      btn.addEventListener('click', () => alignLayer(btn.dataset.origin));
    });

    $$p('.pp-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    // Guides controls
    $p('#btnAddH').addEventListener('click', () => addGuide('h'));
    $p('#btnAddV').addEventListener('click', () => addGuide('v'));
    $p('#btnClearGuides').addEventListener('click', clearGuides);
    $p('#btnGuidesShow').addEventListener('click', toggleGuidesVisible);
    $p('#btnGuidesLock').addEventListener('click', toggleGuidesLocked);

    const guideWidthSel = $p('#guideWidth');
    const guideStyleSel = $p('#guideStyle');
    const guideColorCustom = $p('#guideColorCustom');
    guideWidthSel.addEventListener('change', () => {
      state.guideStyle = { ...state.guideStyle, width: Number(guideWidthSel.value) };
      saveState();
    });
    guideStyleSel.addEventListener('change', () => {
      state.guideStyle = { ...state.guideStyle, style: guideStyleSel.value };
      saveState();
    });
    $$p('.pp-color-swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        state.guideStyle = { ...state.guideStyle, color: sw.dataset.color };
        saveState();
      });
    });
    guideColorCustom.addEventListener('input', () => {
      state.guideStyle = { ...state.guideStyle, color: guideColorCustom.value };
      saveState();
    });
  }

  function setupPanelDragDrop() {
    const dropZone = $p('#dropZone');
    panelContainer.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (dropZone) dropZone.classList.add('active');
    });
    panelContainer.addEventListener('dragleave', (e) => {
      if (!panelContainer.contains(e.relatedTarget)) {
        if (dropZone) dropZone.classList.remove('active');
      }
    });
    panelContainer.addEventListener('drop', (e) => {
      e.preventDefault();
      if (dropZone) dropZone.classList.remove('active');
      if (e.dataTransfer.files.length) addImagesFromFiles(e.dataTransfer.files);
    });
  }

  // Listen for paste at document level — only intercept when the panel has focus.
  function setupPasteListener() {
    document.addEventListener('paste', (e) => {
      if (!panelContainer || panelContainer.classList.contains('pp-hidden')) return;
      // activeElement is the shadow host when focus is inside shadow root.
      if (document.activeElement !== panelContainer) return;
      const files = e.clipboardData?.files;
      if (!files || !files.length) return;
      const hasImage = Array.from(files).some((f) => f.type.startsWith('image/'));
      if (hasImage) {
        e.preventDefault();
        addImagesFromFiles(files);
      }
    });
  }

  /* ---------- File / clipboard handlers ---------- */
  function addImagesFromFiles(files) {
    Array.from(files).forEach((file) => {
      if (!file.type.startsWith('image/')) return;
      if (state.layers.length >= MAX_LAYERS) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          addLayer({
            name: file.name,
            imageData: ev.target.result,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
          });
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handlePasteButton() {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith('image/'));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        const reader = new FileReader();
        reader.onload = (ev) => {
          const img = new Image();
          img.onload = () => {
            addLayer({
              name: `pasted_${Date.now()}.png`,
              imageData: ev.target.result,
              naturalWidth: img.naturalWidth,
              naturalHeight: img.naturalHeight,
            });
          };
          img.src = ev.target.result;
        };
        reader.readAsDataURL(blob);
        break;
      }
    } catch (err) {
      console.warn('Paste failed:', err);
    }
  }

  /* ---------- Layer CRUD ---------- */
  function addLayer(opts) {
    if (state.layers.length >= MAX_LAYERS) return;
    state.layers.push({
      id: crypto.randomUUID(),
      name: opts.name || 'Untitled',
      imageData: opts.imageData,
      naturalWidth: opts.naturalWidth,
      naturalHeight: opts.naturalHeight,
      visible: true,
      locked: false,
      inverted: false,
      opacity: 1,
      origin: 'top',
      offsetX: Math.round((window.innerWidth - opts.naturalWidth) / 2 + window.scrollX),
      offsetY: Math.round(window.scrollY),
      scale: 1,
      fixedMigrated: true,
      docMigrated: true,
    });
    state.selectedLayerIndex = state.layers.length - 1;
    saveState();
  }

  function deleteSelected() {
    deleteLayerByIndex(state.selectedLayerIndex);
  }

  function deleteLayerByIndex(idx) {
    if (idx < 0 || idx >= state.layers.length) return;
    state.layers.splice(idx, 1);
    if (idx < state.selectedLayerIndex) state.selectedLayerIndex--;
    state.selectedLayerIndex = state.layers.length
      ? Math.min(state.selectedLayerIndex, state.layers.length - 1)
      : -1;
    saveState();
  }

  function selectLayer(idx) {
    state.selectedLayerIndex = idx;
    saveState();
  }

  function selectedLayer() {
    return state.layers[state.selectedLayerIndex] || null;
  }

  function toggleSelectedShow() {
    const layer = selectedLayer();
    if (!layer) return;
    layer.visible = !layer.visible;
    saveState();
  }

  function toggleSelectedLock() {
    const layer = selectedLayer();
    if (!layer) return;
    layer.locked = !layer.locked;
    saveState();
  }

  function toggleSelectedInvert() {
    const layer = selectedLayer();
    if (!layer) return;
    layer.inverted = !layer.inverted;
    saveState();
  }

  function resetSelectedPosition() {
    const layer = selectedLayer();
    if (!layer || layer.locked) return;
    layer.offsetX = 0;
    layer.offsetY = 0;
    layer.scale = 1;
    layer.origin = null;
    saveState();
  }

  function updateSelectedField(key, value) {
    const layer = selectedLayer();
    if (!layer || layer.locked || !Number.isFinite(value)) return;
    layer[key] = value;
    layer.origin = null;
    saveState();
  }

  function updateOpacitySliderTrack() {
    const slider = $p('#opacitySlider');
    if (slider) slider.style.setProperty('--slider-pct', slider.value + '%');
  }

  /* ---------- Tabs ---------- */
  function switchTab(name) {
    activeTab = name;
    $$p('.pp-tab').forEach((t) => {
      t.classList.toggle('pp-tab-active', t.dataset.tab === name);
    });
    $$p('.pp-tab-panel').forEach((p) => {
      p.classList.toggle(
        'pp-tab-panel-active',
        p.id === 'tab' + name.charAt(0).toUpperCase() + name.slice(1)
      );
    });
  }

  /* ---------- Guides (panel side) ---------- */
  function addGuide(axis) {
    if (!state.guides) state.guides = [];
    state.guides.push({ id: crypto.randomUUID(), axis, pos: Math.round((axis === 'h' ? window.innerHeight : window.innerWidth) / 2) });
    saveState();
  }

  function deleteGuideById(id) {
    state.guides = (state.guides || []).filter((g) => g.id !== id);
    saveState();
  }

  function clearGuides() {
    if (!state.guides || !state.guides.length) return;
    state.guides = [];
    saveState();
  }

  function toggleGuidesVisible() {
    state.guidesVisible = !state.guidesVisible;
    saveState();
  }

  function toggleGuidesLocked() {
    state.guidesLocked = !state.guidesLocked;
    saveState();
  }

  /* ---------- Render: overlay layers ---------- */
  function renderOverlays() {
    if (!container) createContainer();
    renderGuides();
    const layer = selectedLayer();
    if (!state.allVisible || !layer?.visible || !layer.imageData) {
      container.replaceChildren();
      return;
    }
    let img = container.firstElementChild;
    if (!img || img.dataset.layerId !== layer.id) {
      img = document.createElement('img');
      img.className = 'pp-layer-img pp-selected';
      img.dataset.layerId = layer.id;
      img.src = layer.imageData;
      img.draggable = false;
      img.alt = '';
      img.addEventListener('pointerdown', (event) => onLayerDragStart(event, Number(img.dataset.index)));
      container.replaceChildren(img);
    }
    img.dataset.index = state.selectedLayerIndex;
    img.classList.toggle('pp-draggable', !layer.locked);
    img.style.setProperty('opacity', layer.opacity, 'important');
    img.style.setProperty('filter', layer.inverted ? 'invert(100%)' : 'none', 'important');
    img.style.setProperty('width', layer.naturalWidth + 'px', 'important');
    img.style.setProperty('height', layer.naturalHeight + 'px', 'important');
    img.style.setProperty('transform', 'scale(' + layer.scale + ')', 'important');
    img.style.setProperty('left', layer.offsetX + 'px', 'important');
    img.style.setProperty('top', layer.offsetY + 'px', 'important');
  }

  /* ---------- Render: overlay guides ---------- */
  function renderGuides() {
    if (!guidesContainer) createGuidesContainer();
    if (state.guidesVisible === false) {
      guidesContainer.replaceChildren();
      return;
    }

    const guides = state.guides || [];
    const ids = new Set(guides.map(g => g.id));
    guidesContainer.querySelectorAll('[data-guide-id]').forEach(el => {
      if (!ids.has(el.dataset.guideId)) el.remove();
    });
    guidesContainer.querySelectorAll('.pp-guide-spacing').forEach(el => el.remove());
    if (!guides.length) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let needsSave = false;
    guides.forEach((g) => {
      if (g.pos == null) {
        g.pos = g.axis === 'h' ? Math.round(vh / 2) : Math.round(vw / 2);
        needsSave = true;
      }
    });
    if (needsSave) persistState();

    const gs = state.guideStyle || {};
    const lineWidth = Math.max(1, Number(gs.width) || 1);
    const lineStyle = gs.style || 'dashed';
    const lineColor = gs.color || '#ff2a76';
    const locked = !!state.guidesLocked;

    const hGuides = guides.filter((g) => g.axis === 'h').slice().sort((a, b) => a.pos - b.pos);
    const vGuides = guides.filter((g) => g.axis === 'v').slice().sort((a, b) => a.pos - b.pos);
    const lines = new Map(Array.from(guidesContainer.querySelectorAll('.pp-guide'), el => [el.dataset.guideId, el]));
    const labels = new Map(Array.from(guidesContainer.querySelectorAll('.pp-guide-label'), el => [el.dataset.guideId, el]));

    guides.forEach((g) => {
      let el = lines.get(g.id);
      if (!el) {
        el = document.createElement('div');
        el.dataset.guideId = g.id;
        el.addEventListener('pointerdown', (event) => onGuideDragStart(event, g.id));
        guidesContainer.appendChild(el);
      }
      el.classList.add('pp-guide', g.axis === 'h' ? 'pp-guide-h' : 'pp-guide-v');
      el.classList.toggle('pp-guide-locked', locked);

      if (g.axis === 'h') {
        el.style.setProperty('top', (g.pos - Math.floor(lineWidth / 2)) + 'px', 'important');
        el.style.setProperty('border-top', `${lineWidth}px ${lineStyle} ${lineColor}`, 'important');
      } else {
        el.style.setProperty('left', (g.pos - Math.floor(lineWidth / 2)) + 'px', 'important');
        el.style.setProperty('border-left', `${lineWidth}px ${lineStyle} ${lineColor}`, 'important');
      }

      let label = labels.get(g.id);
      if (!label) {
        label = document.createElement('div');
        label.className = 'pp-guide-label';
        label.dataset.guideId = g.id;
        guidesContainer.appendChild(label);
      }
      label.textContent = (g.axis === 'h' ? 'y: ' : 'x: ') + Math.round(g.pos) + 'px';
      label.style.setProperty('background', lineColor, 'important');
      if (g.axis === 'h') {
        label.style.setProperty('top', (g.pos + 4) + 'px', 'important');
        label.style.setProperty('left', '8px', 'important');
      } else {
        label.style.setProperty('left', (g.pos + 4) + 'px', 'important');
        label.style.setProperty('top', '8px', 'important');
      }
    });

    function addSpacingLabel(axis, list) {
      for (let i = 1; i < list.length; i++) {
        const prev = list[i - 1];
        const cur = list[i];
        const gap = Math.abs(cur.pos - prev.pos);
        const mid = (prev.pos + cur.pos) / 2;
        const lab = document.createElement('div');
        lab.className = 'pp-guide-spacing';
        lab.style.setProperty('color', lineColor, 'important');
        lab.style.setProperty('border', `1px solid ${lineColor}`, 'important');
        if (axis === 'h') {
          lab.textContent = '↕ ' + Math.round(gap) + 'px';
          lab.style.setProperty('top', (mid - 9) + 'px', 'important');
          lab.style.setProperty('left', '40px', 'important');
        } else {
          lab.textContent = '↔ ' + Math.round(gap) + 'px';
          lab.style.setProperty('left', (mid - 24) + 'px', 'important');
          lab.style.setProperty('top', '40px', 'important');
        }
        guidesContainer.appendChild(lab);
      }
    }
    addSpacingLabel('h', hGuides);
    addSpacingLabel('v', vGuides);
  }

  /* ---------- Render: panel UI ---------- */
  function renderPanelUI() {
    if (!panelShadow) return;

    const count = state.layers.length;
    const layerCount = $p('#layerCount');
    const emptyHint = $p('#emptyHint');
    const layerGrid = $p('#layerGrid');
    if (layerCount) layerCount.textContent = count;
    if (emptyHint) emptyHint.style.display = count ? 'none' : '';

    const signature = JSON.stringify([state.selectedLayerIndex, state.layers.map(layer => [layer.id, layer.name, layer.locked, layer.visible])]);
    if (layerGrid && signature !== layerListSignature) {
      layerListSignature = signature;
      layerGrid.querySelectorAll('.pp-layer-item').forEach((el) => el.remove());

      state.layers.forEach((layer, idx) => {
        const item = document.createElement('div');
        item.className = 'pp-layer-item' + (idx === state.selectedLayerIndex ? ' selected' : '');
        item.addEventListener('click', () => selectLayer(idx));

        const thumb = document.createElement('img');
        thumb.className = 'pp-layer-thumb';
        thumb.src = layer.imageData;
        thumb.alt = layer.name;

        const name = document.createElement('span');
        name.className = 'pp-layer-name';
        name.textContent = layer.name;

        item.appendChild(thumb);

        if (layer.locked) {
          const badge = document.createElement('span');
          badge.className = 'pp-layer-badge';
          badge.textContent = '🔒';
          item.appendChild(badge);
        }
        if (!layer.visible) {
          const badge = document.createElement('span');
          badge.className = 'pp-layer-badge';
          badge.style.top = layer.locked ? '20px' : '2px';
          badge.textContent = '👁';
          badge.style.textDecoration = 'line-through';
          item.appendChild(badge);
        }

        const deleteIcon = document.createElement('button');
        deleteIcon.className = 'pp-layer-delete-icon';
        deleteIcon.innerHTML =
          '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
        deleteIcon.title = 'Delete layer';
        deleteIcon.setAttribute('aria-label', 'Delete ' + layer.name);
        deleteIcon.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteLayerByIndex(idx);
        });
        item.appendChild(deleteIcon);

        item.appendChild(name);
        layerGrid.appendChild(item);
      });
    }

    const layerControls = $p('#layerControls');
    const layer = selectedLayer();
    if (layer) {
      if (layerControls) layerControls.classList.add('visible');

      const btnShow = $p('#btnShow');
      const btnLock = $p('#btnLock');
      const btnInvert = $p('#btnInvert');
      if (btnShow) btnShow.classList.toggle('pp-ctrl-active', layer.visible);
      if (btnLock) btnLock.classList.toggle('pp-ctrl-active', layer.locked);
      if (btnInvert) btnInvert.classList.toggle('pp-ctrl-active', !!layer.inverted);
      [[btnShow, layer.visible], [btnLock, layer.locked], [btnInvert, !!layer.inverted]].forEach(([button, pressed]) => {
        button?.setAttribute('aria-pressed', String(pressed));
      });
      $$p('#inputX, #inputY, #inputScale, .pp-arrow-btn, #btnReset').forEach(el => { el.disabled = !!layer.locked; });

      $$p('.pp-arrow-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.origin === layer.origin);
      });

      const inputX = $p('#inputX');
      const inputY = $p('#inputY');
      const inputScale = $p('#inputScale');
      const opacitySlider = $p('#opacitySlider');
      const opacityValue = $p('#opacityValue');

      // Don't clobber a value the user is actively editing.
      const focused = panelShadow.activeElement;
      if (inputX && focused !== inputX) inputX.value = layer.offsetX;
      if (inputY && focused !== inputY) inputY.value = layer.offsetY;
      if (inputScale && focused !== inputScale) inputScale.value = layer.scale;

      if (opacitySlider && focused !== opacitySlider) {
        opacitySlider.value = Math.round(layer.opacity * 100);
        updateOpacitySliderTrack();
      }
      if (opacityValue) opacityValue.textContent = Math.round(layer.opacity * 100) + '%';
    } else {
      if (layerControls) layerControls.classList.remove('visible');
    }

    renderPanelGuides();
  }

  function renderPanelGuides() {
    if (!panelShadow) return;

    const btnGuidesShow = $p('#btnGuidesShow');
    const btnGuidesLock = $p('#btnGuidesLock');
    if (btnGuidesShow) btnGuidesShow.classList.toggle('pp-ctrl-active', state.guidesVisible !== false);
    if (btnGuidesLock) btnGuidesLock.classList.toggle('pp-ctrl-active', !!state.guidesLocked);

    const gs = state.guideStyle || { width: 1, style: 'dashed', color: '#ff2a76' };
    const guideWidthSel = $p('#guideWidth');
    const guideStyleSel = $p('#guideStyle');
    const guideColorCustom = $p('#guideColorCustom');
    if (guideWidthSel) guideWidthSel.value = String(gs.width);
    if (guideStyleSel) guideStyleSel.value = gs.style;
    $$p('.pp-color-swatch').forEach((sw) => {
      sw.classList.toggle('active', (sw.dataset.color || '').toLowerCase() === (gs.color || '').toLowerCase());
    });
    if (guideColorCustom && gs.color) guideColorCustom.value = gs.color;

    const guides = state.guides || [];
    const guideCount = $p('#guideCount');
    const guidesEmptyHint = $p('#guidesEmptyHint');
    const guideList = $p('#guideList');
    if (guideCount) guideCount.textContent = guides.length;
    if (guidesEmptyHint) guidesEmptyHint.style.display = guides.length ? 'none' : '';
    if (!guideList) return;

    const signature = JSON.stringify(guides.map(g => [g.id, g.axis]));
    if (signature !== guideListSignature) {
      guideListSignature = signature;
      guideList.querySelectorAll('.pp-guide-item').forEach((el) => el.remove());
      guides.forEach((g) => {
        const row = document.createElement('div');
        row.className = 'pp-guide-item';
        const axis = document.createElement('span');
        axis.className = 'pp-guide-axis';
        axis.textContent = g.axis === 'h' ? 'H' : 'V';
        const pos = document.createElement('span');
        pos.className = 'pp-guide-pos';
        const del = document.createElement('button');
        del.className = 'pp-guide-delete';
        del.title = 'Delete guide';
        del.setAttribute('aria-label', 'Delete ' + (g.axis === 'h' ? 'horizontal' : 'vertical') + ' guide');
        del.textContent = '×';
        del.addEventListener('click', () => deleteGuideById(g.id));
        row.append(axis, pos, del);
        guideList.appendChild(row);
      });
    }
    guideList.querySelectorAll('.pp-guide-pos').forEach((el, index) => {
      const g = guides[index];
      el.textContent = `${g.axis === 'h' ? 'y' : 'x'} = ${Math.round(g.pos)}px`;
    });
  }

  /* ---------- Overlay dragging ---------- */
  function onGuideDragStart(event, guideId) {
    const guide = state.guides.find(g => g.id === guideId);
    if (!guide || state.guidesLocked) return;
    const start = guide.pos;
    const coordinate = guide.axis === 'h' ? 'clientY' : 'clientX';
    startPointerDrag(event, (point) => {
      const limit = guide.axis === 'h' ? window.innerHeight : window.innerWidth;
      guide.pos = Math.round(Math.max(0, Math.min(limit, start + point[coordinate] - event[coordinate])));
      renderGuides();
      renderPanelGuides();
    }, () => { saveState(); flushState(); });
  }

  function onLayerDragStart(event, index) {
    const layer = state.layers[index];
    if (!layer || layer.locked) return;
    const startX = event.clientX + window.scrollX;
    const startY = event.clientY + window.scrollY;
    const offsetX = layer.offsetX;
    const offsetY = layer.offsetY;
    startPointerDrag(event, (point) => {
      layer.offsetX = Math.round(offsetX + point.clientX + window.scrollX - startX);
      layer.offsetY = Math.round(offsetY + point.clientY + window.scrollY - startY);
      layer.origin = null;
      renderOverlays();
      renderPanelUI();
    }, () => { saveState(); flushState(); });
  }

  /* ---------- Keyboard ---------- */
  function setupKeyboard() {
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.isComposing || endDrag) return;
        const editing = e.composedPath().some(el => el instanceof Element &&
          (el.matches('input, textarea, select, [role="textbox"]') || el.isContentEditable));
        if (editing) return;
        const mod = e.metaKey || e.ctrlKey;

        // Cmd/Ctrl + Alt + S — guides tab toggles guides visibility, else layer.
        if (mod && e.altKey && !e.shiftKey && e.code === 'KeyS') {
          e.preventDefault();
          if (activeTab === 'guides') toggleGuidesVisible();
          else toggleSelectedShow();
          return;
        }
        if (mod && e.altKey && !e.shiftKey && e.code === 'KeyC') {
          e.preventDefault();
          if (activeTab === 'guides') toggleGuidesLocked();
          else toggleSelectedLock();
          return;
        }

        if (e.altKey && !mod && e.code === 'KeyS') {
          e.preventDefault();
          toggleSelectedShow();
          return;
        }
        if (e.altKey && !mod && e.code === 'KeyC') {
          e.preventDefault();
          toggleSelectedLock();
          return;
        }
        if (e.altKey && !mod && e.code === 'KeyI') {
          e.preventDefault();
          toggleSelectedInvert();
          return;
        }

        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
          if (mod || e.altKey || activeTab !== 'layers') return;

          const layer = selectedLayer();
          if (!layer || layer.locked) return;
          if (!state.allVisible || !layer.visible) return;

          e.preventDefault();
          layer.origin = null;
          const step = e.shiftKey ? 10 : 1;
          if (e.key === 'ArrowUp') layer.offsetY = (layer.offsetY || 0) - step;
          if (e.key === 'ArrowDown') layer.offsetY = (layer.offsetY || 0) + step;
          if (e.key === 'ArrowLeft') layer.offsetX = (layer.offsetX || 0) - step;
          if (e.key === 'ArrowRight') layer.offsetX = (layer.offsetX || 0) + step;
          saveState();
        }
      },
      true
    );
  }

  /* ---------- Bootstrap ---------- */
  function start() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }

  chrome.runtime.sendMessage({ type: 'GET_TAB_ID' }, (res) => {
    if (chrome.runtime.lastError) {
      console.warn('GET_TAB_ID failed:', chrome.runtime.lastError.message);
      globalThis.__onePixelLoaded = false;
      return;
    } else if (res && res.tabId) {
      STORAGE_KEY = 'pp_data_' + res.tabId;
    }
    if (!STORAGE_KEY) { globalThis.__onePixelLoaded = false; return; }
    start();
  });
})();
