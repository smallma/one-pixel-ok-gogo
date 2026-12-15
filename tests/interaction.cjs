// Run with Node.js and Playwright available (NODE_PATH may point to a shared install).
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const root = path.resolve(__dirname, '..');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'onepixel-test-'));
  const server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><title>Overlay test</title><style>body{margin:0;min-height:2400px;font:16px system-ui;background:linear-gradient(#fafafa,#ddd)}main{padding:30px}input{margin:10px}</style><main><h1>Overlay interaction test</h1><input id="page-input" value="page text"><div contenteditable="true" id="editor">Editable page text</div><div id="shadow-editor"></div></main><script>document.querySelector("#shadow-editor").attachShadow({mode:"open"}).innerHTML="<input value=shadow>"</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let context;
  let failures = 0;
  const check = async (name, run) => {
    try { await run(); console.log('PASS', name); }
    catch (error) { failures++; console.error('FAIL', name, error.message); }
  };
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium', headless: true, viewport: { width: 1100, height: 800 },
      args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(() => chrome.runtime.getManifest().name);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'warning' && /GET_TAB_ID|OnePixelOkGoGo/.test(message.text())) console.error(message.text());
    });
    const url = `http://127.0.0.1:${server.address().port}/`;
    await page.goto(url);
    await page.locator('#pp-overlay-container').waitFor({ state: 'attached' });
    // Installation also injects into open tabs; start the ordinary tests on a fresh document.
    await page.reload();
    await page.locator('#pp-overlay-container').waitFor({ state: 'attached' });
    const tabId = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url).id, url);
    const key = `pp_data_${tabId}`;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><rect width="240" height="180" fill="#ff2a76"/><text x="30" y="95" fill="white" font-size="24">Design mock</text></svg>';
    const layer = { id: 'test-layer', name: 'Design mock', imageData: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'), naturalWidth: 240, naturalHeight: 180, visible: true, locked: false, opacity: 0.6, offsetX: 100, offsetY: 100, scale: 1, fixedMigrated: true, docMigrated: true };
    const seed = async (extra = {}) => {
      await page.evaluate(() => { document.activeElement?.shadowRoot?.activeElement?.blur(); document.activeElement?.blur(); scrollTo(0, 0); });
      await page.waitForTimeout(220);
      await worker.evaluate(async ({ key, state }) => chrome.storage.local.set({ [key]: state }), {
        key, state: { layers: [{ ...layer }], selectedLayerIndex: 0, allVisible: true, guides: [], guidesVisible: true, guidesLocked: false, guideStyle: { width: 1, style: 'dashed', color: '#ff2a76' }, ...extra },
      });
      await page.waitForTimeout(100);
    };
    const stored = () => worker.evaluate(async key => (await chrome.storage.local.get(key))[key], key);
    const input = name => page.locator(`#pp-panel-container #input${name}`);
    const overlay = page.locator('#pp-overlay-container img');
    const togglePanel = () => worker.evaluate(tabId => chrome.tabs.sendMessage(tabId, { type: 'TOGGLE_PANEL' }), tabId);
    await seed();
    await togglePanel();
    await page.locator('#pp-panel-container').waitFor({ state: 'visible' });
    await page.waitForTimeout(350);

    await check('panel follows horizontal and vertical drag', async () => {
      const before = await page.locator('#pp-panel-container').boundingBox();
      await page.mouse.move(before.x + 140, before.y + 14);
      await page.mouse.down();
      await page.mouse.move(before.x + 70, before.y + 84, { steps: 5 });
      await page.mouse.up();
      const after = await page.locator('#pp-panel-container').boundingBox();
      assert.equal(Math.round(after.x - before.x), -70);
      assert.equal(Math.round(after.y - before.y), 70);
    });
    await check('layer coordinates update before pointer release', async () => {
      await seed();
      await page.mouse.move(160, 160);
      await page.mouse.down();
      await page.mouse.move(195, 183, { steps: 5 });
      try {
        await page.waitForTimeout(40);
        assert.equal(await input('X').inputValue(), '135');
        assert.equal(await input('Y').inputValue(), '123');
      } finally { await page.mouse.up(); }
    });
    await check('guide keeps grab offset and updates panel live', async () => {
      await seed({ guides: [{ id: 'horizontal', axis: 'h', pos: 400 }] });
      await page.locator('[data-tab="guides"]').click();
      await page.mouse.move(250, 404);
      await page.mouse.down();
      await page.mouse.move(250, 434, { steps: 5 });
      try {
        await page.waitForTimeout(40);
        assert.match(await page.locator('.pp-guide-pos').textContent(), /430px/);
        const top = await page.locator('.pp-guide-h').evaluate(el => parseFloat(el.style.top));
        assert.equal(top, 430);
      } finally { await page.mouse.up(); }
      await page.locator('[data-tab="layers"]').click();
    });
    await check('locked layer cannot be nudged', async () => {
      await seed({ layers: [{ ...layer, locked: true }] });
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(250);
      assert.equal((await stored()).layers[0].offsetX, 100);
    });
    await check('page inputs and editable content keep their arrow keys', async () => {
      for (const selector of ['#page-input', '#editor', '#shadow-editor input']) {
        await seed();
        await page.locator(selector).focus();
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(220);
        assert.equal((await stored()).layers[0].offsetX, 100, selector);
      }
    });
    await check('number edits retain the overlay DOM node', async () => {
      await seed();
      await overlay.evaluate(el => { window.testImage = el; });
      await input('X').fill('135');
      await page.waitForTimeout(250);
      assert.equal(await overlay.evaluate(el => el === window.testImage), true);
    });
    await check('blank and invalid fields preserve the last valid position and scale', async () => {
      await seed();
      await input('X').fill('');
      await input('Y').focus();
      assert.equal(await input('X').inputValue(), '100');
      await input('Scale').fill('0');
      await input('Y').focus();
      assert.equal(await input('Scale').inputValue(), '1');
      await input('X').fill('-45');
      await input('Scale').fill('0.125');
      await input('Y').focus();
      await page.waitForTimeout(250);
      assert.equal((await stored()).layers[0].offsetX, -45);
      assert.equal((await stored()).layers[0].scale, 0.125);
    });
    await check('slow saves are serialized and stale own echoes do not rewind edits', async () => {
      await seed();
      await worker.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => {
        const original = chrome.storage.local.set.bind(chrome.storage.local);
        globalThis.testRestoreStorage = () => { chrome.storage.local.set = original; };
        globalThis.testWrites = { active: 0, max: 0, count: 0 };
        chrome.storage.local.set = (data, callback) => {
          const snapshot = structuredClone(data);
          testWrites.active++;
          testWrites.count++;
          testWrites.max = Math.max(testWrites.max, testWrites.active);
          setTimeout(() => original(snapshot, () => setTimeout(() => {
            testWrites.active--;
            callback();
          }, 120)), 100);
        };
      } }), tabId);
      try {
        await input('X').fill('121');
        await page.waitForTimeout(120);
        await input('X').fill('242');
        await input('Y').fill('313');
        await page.waitForTimeout(110);
        assert.equal(await overlay.evaluate(el => parseFloat(el.style.left)), 242);
        assert.equal(await input('X').inputValue(), '242');
        await page.waitForTimeout(550);
        const state = await stored();
        assert.equal(state.layers[0].offsetX, 242);
        assert.equal(state.layers[0].offsetY, 313);
        const [result] = await worker.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => testWrites }), tabId);
        assert.equal(result.result.max, 1);
        assert.equal(result.result.count, 2);
        // Re-deliver an earlier snapshot with our writer ID after all writes finish.
        state.layers[0].offsetX = 121;
        await worker.evaluate(({ key, state }) => chrome.storage.local.set({ [key]: state }), { key, state });
        await page.waitForTimeout(60);
        assert.equal(await input('X').inputValue(), '242');
      } finally {
        await worker.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => testRestoreStorage() }), tabId);
      }
    });
    await check('right click does not drag; blur and pointer cancellation release drag', async () => {
      await seed();
      await page.mouse.move(160, 160);
      await page.mouse.down({ button: 'right' });
      await page.mouse.move(180, 180);
      await page.mouse.up({ button: 'right' });
      await page.keyboard.press('Escape');
      assert.equal(await input('X').inputValue(), '100');
      for (const interrupt of ['blur', 'pointercancel']) {
        await seed();
        await page.mouse.move(160, 160);
        await page.mouse.down();
        await page.mouse.move(185, 180, { steps: 3 });
        await page.waitForTimeout(40);
        if (interrupt === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        else await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })));
        await page.mouse.move(230, 230);
        await page.mouse.up();
        await page.waitForTimeout(180);
        assert.equal((await stored()).layers[0].offsetX, 125, interrupt);
        assert.equal(await overlay.evaluate(el => el.classList.contains('pp-dragging')), false);
      }
    });
    await check('failed saves are visible and retry preserves the current edits', async () => {
      await seed();
      await worker.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => {
        const original = chrome.storage.local.set.bind(chrome.storage.local);
        const descriptor = Object.getOwnPropertyDescriptor(chrome.runtime, 'lastError');
        globalThis.testRestoreStorage = () => { chrome.storage.local.set = original; };
        chrome.storage.local.set = (_data, callback) => {
          Object.defineProperty(chrome.runtime, 'lastError', { configurable: true, value: { message: 'Simulated save failure' } });
          callback();
          if (descriptor) Object.defineProperty(chrome.runtime, 'lastError', descriptor);
          else delete chrome.runtime.lastError;
        };
      } }), tabId);
      try {
        await input('X').fill('456');
        await page.locator('#saveStatus').waitFor({ state: 'visible' });
        assert.equal((await stored()).layers[0].offsetX, 100);
        assert.equal(await overlay.evaluate(el => parseFloat(el.style.left)), 456);
      } finally {
        await worker.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => testRestoreStorage() }), tabId);
      }
      await page.locator('#saveStatus').click();
      await page.locator('#saveStatus').waitFor({ state: 'hidden' });
      assert.equal((await stored()).layers[0].offsetX, 456);
    });
    await check('scroll during a drag uses document coordinates', async () => {
      await seed();
      await page.mouse.move(160, 160);
      await page.mouse.down();
      await page.evaluate(() => scrollTo(0, 200));
      await page.waitForTimeout(60);
      assert.equal(await input('Y').inputValue(), '300');
      await page.mouse.up();
      await page.waitForTimeout(120);
      assert.equal((await stored()).layers[0].offsetY, 300);
    });
    await check('opacity slider uses native arrow keys and keeps the image mounted', async () => {
      await seed();
      await overlay.evaluate(el => { window.testImage = el; });
      await page.locator('#opacitySlider').focus();
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(220);
      const state = await stored();
      assert.equal(state.layers[0].opacity, 0.61);
      assert.equal(state.layers[0].offsetX, 100);
      assert.equal(await overlay.evaluate(el => el === window.testImage), true);
    });
    await check('panel stays reachable after resize and repeated open/close', async () => {
      await seed();
      const before = await page.locator('#pp-panel-container').boundingBox();
      await togglePanel();
      await page.waitForTimeout(350);
      await togglePanel();
      await page.waitForTimeout(350);
      const after = await page.locator('#pp-panel-container').boundingBox();
      assert.equal(Math.round(after.x), Math.round(before.x));
      assert.equal(Math.round(after.y), Math.round(before.y));
      await page.setViewportSize({ width: 320, height: 480 });
      try {
        // Chromium dispatches resize on a later frame than setViewportSize resolves.
        await page.waitForFunction(() => {
          const rect = document.querySelector('#pp-panel-container').getBoundingClientRect();
          return rect.x >= 0 && rect.y >= 0 && rect.right <= innerWidth + 0.5 && rect.bottom <= innerHeight + 0.5;
        });
        const fieldsFit = await page.locator('.pp-position-inputs').evaluate(el => el.scrollWidth <= el.clientWidth);
        assert.equal(fieldsFit, true);
      } finally { await page.setViewportSize({ width: 1100, height: 800 }); }
      const header = await page.locator('#pp-panel-drag-header').boundingBox();
      await page.mouse.move(header.x + 140, header.y + 14);
      await page.mouse.down();
      await page.mouse.move(880, 50, { steps: 5 });
      await page.mouse.up();
    });
    await check('upload initializes once at the current scroll position', async () => {
      await seed({ layers: [], selectedLayerIndex: -1 });
      await page.evaluate(() => scrollTo(0, 500));
      await page.locator('#fileInput').setInputFiles({ name: 'test.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
      await overlay.waitFor({ state: 'visible' });
      await page.waitForTimeout(200);
      const state = await stored();
      assert.equal(state.layers.length, 1);
      assert.equal(state.layers[0].offsetX, 430);
      assert.equal(state.layers[0].offsetY, 500);
      await input('X').fill('321');
      await input('Y').focus();
      await page.waitForTimeout(200);
      assert.equal((await stored()).layers[0].offsetX, 321);
    });
    await check('deleting an earlier layer preserves selected identity', async () => {
      await seed({ layers: [{ ...layer, id: 'first' }, { ...layer, id: 'second' }, { ...layer, id: 'third' }], selectedLayerIndex: 1 });
      await page.locator('.pp-layer-item').first().hover();
      await page.locator('.pp-layer-delete-icon').first().click();
      await page.waitForTimeout(250);
      const state = await stored();
      assert.equal(state.layers[state.selectedLayerIndex].id, 'second');
    });
    await check('reinjection does not duplicate keyboard handlers or panels', async () => {
      await seed();
      await worker.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }), tabId);
      await page.waitForTimeout(100);
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(250);
      assert.equal(await page.locator('#pp-panel-container').count(), 1);
      assert.equal(await input('X').inputValue(), '101');
      await togglePanel();
      await page.waitForTimeout(350);
      assert.equal(await page.locator('#pp-panel-container').count(), 1);
      await togglePanel();
      await page.waitForTimeout(350);
    });
    await check('separate tabs retain independent state and reload preserves edits', async () => {
      await seed();
      await input('X').fill('212');
      await input('Y').fill('313');
      await input('X').focus();
      await page.waitForTimeout(220);
      const second = await context.newPage();
      await second.goto(url + '?second');
      await second.locator('#pp-overlay-container').waitFor({ state: 'attached' });
      await second.waitForTimeout(150);
      assert.equal(await second.locator('#pp-overlay-container img').count(), 0);
      await page.reload();
      await overlay.waitFor({ state: 'attached' });
      await togglePanel();
      await page.waitForTimeout(350);
      assert.equal(await input('X').inputValue(), '212');
      assert.equal(await input('Y').inputValue(), '313');
      await second.close();
    });
    await check('reload during an in-flight save keeps the newest edit', async () => {
      await seed();
      await worker.evaluate(tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => {
        const original = chrome.storage.local.set.bind(chrome.storage.local);
        chrome.storage.local.set = (data, callback) => original(data, () => setTimeout(callback, 1000));
      } }), tabId);
      await input('X').fill('111');
      await page.waitForTimeout(180);
      await input('X').fill('222');
      await page.reload();
      await overlay.waitFor({ state: 'attached' });
      await togglePanel();
      await page.waitForTimeout(350);
      assert.equal(await input('X').inputValue(), '222');
      assert.equal((await stored()).layers[0].offsetX, 222);
    });
    await check('no uncaught page errors', async () => assert.deepEqual(errors, []));
    if (process.env.SCREENSHOT_PATH) await page.screenshot({ path: process.env.SCREENSHOT_PATH });
  } finally {
    await context?.close();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(profile, { recursive: true, force: true });
  }
  if (failures) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
