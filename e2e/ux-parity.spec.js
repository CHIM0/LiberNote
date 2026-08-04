const { createServer } = require('node:http');
const path = require('node:path');
const { chromium, expect, test } = require('@playwright/test');
const { PNG } = require('pngjs');

let server;
let context;
let baseUrl;
let extensionId;

function pixelDifferenceRatio(leftBuffer, rightBuffer) {
  const left = PNG.sync.read(leftBuffer);
  const right = PNG.sync.read(rightBuffer);
  let bestRatio = 1;
  for (let shiftX = -2; shiftX <= 2; shiftX++) {
    for (let shiftY = -2; shiftY <= 2; shiftY++) {
      const leftStartX = Math.max(0, shiftX);
      const rightStartX = Math.max(0, -shiftX);
      const leftStartY = Math.max(0, shiftY);
      const rightStartY = Math.max(0, -shiftY);
      const width = Math.min(left.width - leftStartX, right.width - rightStartX);
      const height = Math.min(left.height - leftStartY, right.height - rightStartY);
      let changedPixels = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const leftIndex = ((y + leftStartY) * left.width + x + leftStartX) * 4;
          const rightIndex = ((y + rightStartY) * right.width + x + rightStartX) * 4;
          const largestChannelDifference = Math.max(
            Math.abs(left.data[leftIndex] - right.data[rightIndex]),
            Math.abs(left.data[leftIndex + 1] - right.data[rightIndex + 1]),
            Math.abs(left.data[leftIndex + 2] - right.data[rightIndex + 2]),
            Math.abs(left.data[leftIndex + 3] - right.data[rightIndex + 3]),
          );
          if (largestChannelDifference > 8) changedPixels++;
        }
      }
      bestRatio = Math.min(bestRatio, changedPixels / (width * height));
    }
  }
  return {
    ratio: bestRatio,
    leftSize: {width: left.width, height: left.height},
    rightSize: {width: right.width, height: right.height},
  };
}

function presentation(element) {
  const properties = ['display', 'box-sizing', 'width', 'height', 'padding', 'border', 'background-color', 'color', 'font-family', 'font-size', 'font-weight', 'line-height'];
  return [element, ...element.querySelectorAll('*')].map(node => {
    const style = getComputedStyle(node);
    return {
      tagName: node.tagName,
      text: node.childElementCount === 0 ? node.textContent : null,
      style: Object.fromEntries(properties.map(property => [property, style.getPropertyValue(property)])),
    };
  });
}

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const requestUrl = new URL(request.url, 'http://fixture.local');
    const resizingFixture = requestUrl.pathname === '/resizing';
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html><head><style>@keyframes saved-pulse{from{opacity:.2;transform:translateX(0)}to{opacity:1;transform:translateX(24px)}}@keyframes saved-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}@keyframes saved-fade{from{opacity:.3}to{opacity:1}}.animated-dot{animation:saved-pulse 600ms linear infinite alternate}.nested-animated-icon{animation:saved-spin 900ms linear infinite}.hover-animation-card:hover .hover-animated-dot{animation:saved-pulse 600ms linear infinite alternate}.hover-transition-dot{transition:transform 200ms linear}.hover-animation-card:hover .hover-transition-dot{transform:translateX(24px)}.self-hover-child:hover{animation:saved-fade 600ms linear infinite alternate}</style></head><body><main><h1 id="title">LiberNote fixture</h1><p id="copy">Selectable text for a native long press.</p><button id="native-action" onclick="this.dataset.taps = String(Number(this.dataset.taps || 0) + 1)">Native action</button><div id="dynamic-mount"><section class="original-shell"><article data-testid="dynamic-card" style="box-sizing:border-box;width:360px;padding:18px;border:2px solid rgb(20,30,40);background:rgb(245,248,255);font-family:Arial,sans-serif"><h2 style="margin:0 0 8px">Dynamic lesson</h2><p style="margin:0">This element can disappear and return.</p></article></section></div><article data-testid="resizing-card" style="box-sizing:border-box;width:${resizingFixture ? 240 : 360}px;height:120px;padding:12px">Late layout card</article><article data-testid="interactive-card" style="box-sizing:border-box;width:360px;padding:18px"><details><summary>Show saved details</summary><p>Interactive snapshot content</p></details></article><article data-testid="animated-card" style="box-sizing:border-box;width:360px;height:100px;padding:18px"><div class="animated-dot" style="width:24px;height:24px;background:rgb(111,125,255);border-radius:50%"></div><section><span class="nested-animated-icon" style="display:block;width:18px;height:18px;background:rgb(255,120,80)"></span></section></article><article class="hover-animation-card" data-testid="hover-animation-card" style="box-sizing:border-box;width:360px;height:130px;padding:18px"><div class="hover-animated-dot" style="width:24px;height:24px;background:rgb(115,237,96);border-radius:50%"></div><div class="hover-transition-dot" style="width:24px;height:24px;background:rgb(245,245,87);border-radius:50%"></div><div class="self-hover-child" style="width:24px;height:24px;background:rgb(80,160,255);border-radius:50%"></div></article></main>${resizingFixture ? `<script>setTimeout(() => { document.querySelector('[data-testid="resizing-card"]').style.width = '360px'; }, 900);</script>` : ''}</body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture server failed');
  baseUrl = `http://127.0.0.1:${address.port}`;

  const extensionPath = path.resolve('build');
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  const serviceWorker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  extensionId = new URL(serviceWorker.url()).host;
});

test.afterAll(async () => {
  await context.close();
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

test('preserves the original two-layer element-selection UX', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);

  const paintLayer = page.locator('#libernote-paint-layer');
  const interactLayer = page.locator('#libernote-interact-layer');
  await expect(paintLayer).toBeAttached();
  await expect(interactLayer).toBeAttached();
  await expect(page.locator('libernote-ui')).toHaveCount(0);

  const toolbar = interactLayer.locator('.libernote-editor');
  await expect(toolbar).toBeAttached();
  await expect(toolbar.locator('.libernote-editor-bottom-middle > .libernote-button')).toHaveCount(2);

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('#title').hover();

  const selectionRect = paintLayer.locator('.selected-rect');
  await expect(selectionRect).toHaveAttribute('opacity', '1');
  await expect(selectionRect).toHaveClass(/slideIn/);
  await expect(interactLayer.locator('.libernote-editor-buttons')).toBeAttached();
});

test('restores valid notes and repairs a dangling page index', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.set({
    '127.0.0.1/': {notelist: ['deleted-note', 'valid-note']},
    'valid-note': {
      type: 'element',
      noteid: 'valid-note',
      style: 'blue',
      comment: '仍然有效的笔记',
      cssSelector: '#title',
      pathname: '/',
      hostname: '127.0.0.1',
    },
  }, resolve)));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.setViewportSize({width: 390, height: 844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
  await page.goto(baseUrl);

  const notePin = page.locator('#libernote-interact-layer').getByRole('button', {name: '查看笔记'});
  await expect(notePin).toBeVisible();
  await notePin.click();
  await expect(page.locator('#libernote-interact-layer').getByRole('dialog', {name: '笔记预览'})).toContainText('仍然有效的笔记');
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get('127.0.0.1/', resolve)));
    return items['127.0.0.1/']?.notelist;
  }).toEqual(['valid-note']);
  expect(pageErrors).toEqual([]);
});

test('creates and focuses a colored element note by dragging the touch palette', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.setViewportSize({width: 390, height: 844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
  await page.goto(baseUrl);

  const interactLayer = page.locator('#libernote-interact-layer');
  const palette = interactLayer.locator('[data-testid="libernote-touch-palette"]');
  await expect(palette).toBeVisible();
  await expect(palette.locator('.libernote-touch-color')).toHaveCount(4);
  await expect(interactLayer.locator('.libernote-editor')).toHaveCount(0);

  const blue = palette.locator('[data-color="blue"]');
  await expect(blue).toBeEnabled();
  const targetBox = await page.locator('[data-testid="dynamic-card"]').boundingBox();
  expect(targetBox).not.toBeNull();
  const targetPoint = {
    x: targetBox.x + 4,
    y: targetBox.y + 4,
  };

  await blue.evaluate(dot => {
    const rect = dot.getBoundingClientRect();
    dot.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerId: 17,
      pointerType: 'touch',
      isPrimary: true,
      buttons: 1,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }));
  });
  await page.evaluate(point => {
    window.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true,
      cancelable: true,
      pointerId: 17,
      pointerType: 'touch',
      isPrimary: true,
      buttons: 1,
      clientX: point.x,
      clientY: point.y,
    }));
  }, targetPoint);

  const selectionRect = page.locator('#libernote-paint-layer .selected-rect');
  await expect(selectionRect).toHaveAttribute('opacity', '1');
  await expect(selectionRect).toHaveClass(/slideIn/);
  await expect(interactLayer.locator('.libernote-touch-color-dragging')).toBeVisible();
  await expect(interactLayer.locator('.libernote-editor-buttons')).toHaveCount(0);

  await page.evaluate(point => {
    window.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true,
      cancelable: true,
      pointerId: 17,
      pointerType: 'touch',
      isPrimary: true,
      clientX: point.x,
      clientY: point.y,
    }));
  }, targetPoint);

  const mobileEditor = interactLayer.locator('.libernote-editor-buttons-touch');
  await expect(selectionRect).toHaveCount(0);
  await expect(mobileEditor).toBeVisible();
  await expect(mobileEditor.locator('.libernote-button')).toHaveCount(2);
  await expect(mobileEditor.locator('.libernote-color-button')).toHaveCount(4);
  const textEditor = mobileEditor.getByRole('textbox', {name: '笔记内容'});
  await expect(textEditor).toBeVisible();
  await expect(textEditor).toBeFocused();

  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).find(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'dynamic-card')?.style;
  }).toBe('blue');

  await textEditor.fill('触屏笔记');
  await textEditor.press('Enter');
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).find(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'dynamic-card')?.comment;
  }).toBe('触屏笔记');

  await expect(mobileEditor).toHaveCount(0);
  const notePin = interactLayer.getByRole('button', {name: '查看笔记'});
  await expect(notePin).toBeVisible();
  await expect(notePin).toHaveAttribute('aria-expanded', 'false');

  await notePin.click();
  const preview = interactLayer.getByRole('dialog', {name: '笔记预览'});
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('触屏笔记');
  await expect(interactLayer.getByRole('textbox', {name: '笔记内容'})).toHaveCount(0);
  if (process.env.LIBERNOTE_VISUAL_CAPTURE) {
    await page.locator('#copy').evaluate(element => {
      element.dataset.originalText = element.textContent;
      element.textContent = 'Selectable text';
    });
    await page.locator('#native-action').evaluate(element => { element.hidden = true; });
    await page.screenshot({path: process.env.LIBERNOTE_VISUAL_CAPTURE, animations: 'disabled'});
    await page.locator('#native-action').evaluate(element => { element.hidden = false; });
    await page.locator('#copy').evaluate(element => {
      element.textContent = element.dataset.originalText;
      delete element.dataset.originalText;
    });
  }

  await page.evaluate(() => history.replaceState({}, '', '/?view=restored#after-refresh'));
  await page.reload();
  await expect(palette.locator('.libernote-touch-color').first()).toBeEnabled();
  await expect(notePin).toBeVisible();
  await notePin.click();
  await expect(preview).toContainText('触屏笔记');
  const notebookEntry = interactLayer.getByRole('button', {name: '打开笔记列表'});
  await expect(notebookEntry).toBeVisible();
  const notebookPagePromise = context.waitForEvent('page');
  await notebookEntry.click();
  const notebookPage = await notebookPagePromise;
  await expect(notebookPage).toHaveURL(new RegExp(`chrome-extension://${extensionId}/main\\.html#/notes/127\\.0\\.0\\.1/-LN-$`));
  await notebookPage.close();

  await page.locator('#native-action').click();
  await expect(page.locator('#native-action')).toHaveAttribute('data-taps', '1');
  await expect(preview).toHaveCount(0);

  await notePin.click();
  await preview.getByRole('button', {name: '编辑'}).click();
  await expect(mobileEditor).toBeVisible();
  await expect(mobileEditor.getByRole('textbox', {name: '笔记内容'})).toBeFocused();
  await mobileEditor.locator('.libernote-color-button[aria-label="绿色"]').click();
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).find(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'dynamic-card')?.style;
  }).toBe('green');

  await mobileEditor.getByRole('button', {name: '删除笔记'}).click();
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).some(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'dynamic-card');
  }).toBe(false);
  expect(pageErrors).toEqual([]);
});

test('leaves ordinary touch interaction entirely to the page', async () => {
  const page = await context.newPage();
  await page.setViewportSize({width: 390, height: 844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
  await page.goto(baseUrl);
  await expect(page.locator('[data-testid="libernote-touch-palette"] .libernote-touch-color').first()).toBeEnabled();

  const buttonBox = await page.locator('#native-action').boundingBox();
  const touchPoint = {x: buttonBox.x + buttonBox.width / 2, y: buttonBox.y + buttonBox.height / 2};
  await devtools.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{...touchPoint, id: 1}],
  });
  await devtools.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});

  await expect(page.locator('#native-action')).toHaveAttribute('data-taps', '1');
  await page.locator('#title').dispatchEvent('mouseover', {clientX: 20, clientY: 20});
  await page.locator('#title').dispatchEvent('mousemove', {clientX: 20, clientY: 20});
  await expect(page.locator('#libernote-paint-layer .selected-rect')).toHaveCount(0);
  await expect(page.locator('#libernote-interact-layer .libernote-editor-buttons')).toHaveCount(0);
});

test('keeps native long-press text selection independent from element preselection', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.setViewportSize({width: 390, height: 844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
  await page.goto(baseUrl);
  await expect(page.locator('[data-testid="libernote-touch-palette"] .libernote-touch-color').first()).toBeEnabled();

  await page.locator('#copy').evaluate(element => {
    const range = document.createRange();
    range.setStart(element.firstChild, 0);
    range.setEnd(element.firstChild, 'Selectable text'.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await page.waitForTimeout(50);
  await page.locator('#copy').dispatchEvent('mouseup');

  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe('Selectable text');
  const textNoteAction = page.locator('#libernote-interact-layer').getByRole('button', {name: '创建笔记'});
  await expect(textNoteAction).toBeVisible();
  await expect(page.locator('#libernote-paint-layer .selected-rect')).toHaveCount(0);

  await page.evaluate(() => {
    window.getSelection().removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect(textNoteAction).toHaveCount(0);
  await expect(page.locator('#libernote-paint-layer .TextGroup rect')).toHaveCount(0);

  await page.locator('#copy').evaluate(element => {
    const range = document.createRange();
    range.setStart(element.firstChild, 0);
    range.setEnd(element.firstChild, 'Selectable text'.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect(textNoteAction).toBeVisible();
  await textNoteAction.evaluate(button => {
    button.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerId: 23,
      pointerType: 'touch',
      isPrimary: true,
    }));
    button.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true,
      cancelable: true,
      pointerId: 23,
      pointerType: 'touch',
      isPrimary: true,
    }));
  });

  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).some(value => value?.type === 'range' && value?.style === 'default');
  }).toBe(true);
  await expect(page.locator('#libernote-interact-layer .trigger-area')).toHaveCount(0);

  const rangeEditor = page.locator('#libernote-interact-layer .libernote-editor-buttons-touch');
  await rangeEditor.getByRole('button', {name: '编辑笔记'}).click();
  const rangeTextEditor = rangeEditor.getByRole('textbox', {name: '笔记内容'});
  await rangeTextEditor.fill('长按文本笔记');
  await rangeTextEditor.press('Enter');
  const rangePin = page.locator('#libernote-interact-layer').getByRole('button', {name: '查看笔记'});
  await expect(rangePin).toBeVisible();
  await rangePin.click();
  const rangePreview = page.locator('#libernote-interact-layer').getByRole('dialog', {name: '笔记预览'});
  await expect(rangePreview).toContainText('长按文本笔记');

  await page.reload();
  await expect(page.locator('[data-testid="libernote-touch-palette"] .libernote-touch-color').first()).toBeEnabled();
  await expect(rangePin).toBeVisible();
  await rangePin.click();
  await expect(rangePreview).toContainText('长按文本笔记');
});

test('restores a dynamic SPA element and uses DOM as the notebook primary representation', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');
  const originalElement = page.locator('[data-testid="dynamic-card"]');
  const originalElementPng = await originalElement.screenshot();
  const originalPresentation = await originalElement.evaluate(presentation);

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('[data-testid="dynamic-card"]').hover({position: {x: 4, y: 4}});
  const createButton = interactLayer.locator('.libernote-editor-buttons > .libernote-button');
  await expect(createButton).toHaveCount(1);
  await createButton.hover();
  await expect(createButton).toHaveClass(/libernote-button-normal-hover/);
  await createButton.click();
  await expect(interactLayer.locator('.libernote-color-selector')).toBeAttached();

  const serviceWorker = context.serviceWorkers()[0];
  let elementNote;
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    elementNote = Object.values(items).find(value => value?.type === 'element' && value.anchor);
    return Boolean(elementNote?.domSnapshot?.html);
  }).toBe(true);

  expect(elementNote.anchor.version).toBe(1);
  expect(elementNote.anchor.attributes['data-testid']).toBe('dynamic-card');
  expect(elementNote.domSnapshot.html).toContain('Dynamic lesson');
  expect(elementNote.domSnapshot.pseudoCss).not.toContain('data:image/svg+xml');
  await page.waitForTimeout(300);
  const settledItems = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
  const settledElementNote = settledItems[elementNote.noteid];
  expect(settledElementNote.pic).toBe('');

  await page.locator('[data-testid="dynamic-card"]').evaluate(element => element.remove());
  await page.waitForTimeout(150);
  await page.locator('#dynamic-mount').evaluate(mount => {
    mount.innerHTML = `<div class="replacement-layout"><aside>New sibling</aside><div><article class="replacement-card" data-testid="dynamic-card" style="box-sizing:border-box;width:360px;padding:18px;border:2px solid rgb(20,30,40);background:rgb(245,248,255);font-family:Arial,sans-serif"><h2 style="margin:0 0 8px">Dynamic lesson</h2><p style="margin:0">This element can disappear and return.</p></article></div></div>`;
  });

  await expect.poll(() => page.locator('[data-testid="dynamic-card"]').evaluate(element => {
    const content = getComputedStyle(element, '::after').content;
    return content !== 'none' && content.includes('111,125,255');
  })).toBe(true);

  const notebook = await context.newPage();
  await notebook.goto(`chrome-extension://${extensionId}/main.html`);
  const snapshotFrame = notebook.locator('.element-note-dom iframe');
  await expect(snapshotFrame).toBeAttached();
  await expect(snapshotFrame).toHaveAttribute('sandbox', 'allow-same-origin');
  await expect(notebook.locator('.element-note-pic[data-screenshot-fallback="true"]')).toHaveCount(0);
  const snapshotDocument = snapshotFrame.contentFrame();
  const restoredElement = snapshotDocument.locator('[data-testid="dynamic-card"]');
  await expect(restoredElement.locator('h2')).toHaveText('Dynamic lesson');
  const restoredPresentation = await restoredElement.evaluate(presentation);
  expect(restoredPresentation).toEqual(originalPresentation);
  const pixelComparison = pixelDifferenceRatio(await restoredElement.screenshot(), originalElementPng);
  expect(Math.abs(pixelComparison.leftSize.width - pixelComparison.rightSize.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(pixelComparison.leftSize.height - pixelComparison.rightSize.height)).toBeLessThanOrEqual(1);
  expect(pixelComparison.ratio).toBeLessThan(0.02);

  await serviceWorker.evaluate(async note => {
    const pageKey = note.hostname + note.pathname;
    const page = await new Promise(resolve => chrome.storage.local.get(pageKey, items => resolve(items[pageKey])));
    page.notelist.push('legacy-screenshot-note');
    await new Promise(resolve => chrome.storage.local.set({
      [pageKey]: page,
      'legacy-screenshot-note': {
        type: 'element',
        noteid: 'legacy-screenshot-note',
        hostname: note.hostname,
        pathname: note.pathname,
        style: 'default',
        comment: '',
        pic: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
      },
    }, resolve));
  }, elementNote);
  await notebook.reload();
  await expect(notebook.locator('.element-note-pic[data-screenshot-fallback="true"]')).toHaveCount(1);
});

test('keeps a restored element highlight aligned after late layout changes', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(`${baseUrl}/resizing`);
  const card = page.locator('[data-testid="resizing-card"]');
  await expect.poll(() => card.evaluate(element => element.getBoundingClientRect().width)).toBe(360);

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await card.hover({position: {x: 4, y: 4}});
  const createButton = page.locator('#libernote-interact-layer .libernote-editor-buttons > .libernote-button');
  await expect(createButton).toHaveCount(1);
  await createButton.hover();
  await expect(createButton).toHaveClass(/libernote-button-normal-hover/);
  await createButton.click();
  await expect(page.locator('#libernote-interact-layer .libernote-color-selector')).toBeAttached();

  let note;
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    note = Object.values(items).find(value => value?.type === 'element' && value.anchor?.attributes?.['data-testid'] === 'resizing-card');
    return Boolean(note?.cssSelector);
  }).toBe(true);

  await page.reload();
  await expect.poll(() => card.evaluate(element => element.getBoundingClientRect().width)).toBe(360);
  await expect.poll(() => page.evaluate(() => {
    const source = Array.from(document.head.querySelectorAll('style'))
      .find(style => style.textContent.includes('data:image/svg+xml;utf8'))?.textContent ?? '';
    return Number(source.match(/<svg[^>]*width='([^']+)'/)?.[1] ?? 0);
  })).toBe(360);
});

test('preserves native DOM interaction inside the notebook snapshot', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('[data-testid="interactive-card"]').hover({position: {x: 4, y: 4}});
  const createButton = page.locator('#libernote-interact-layer .libernote-editor-buttons > .libernote-button');
  await expect(createButton).toHaveCount(1);
  await createButton.hover();
  await expect(createButton).toHaveClass(/libernote-button-normal-hover/);
  await createButton.click();
  await expect(page.locator('#libernote-interact-layer .libernote-color-selector')).toBeAttached();

  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).some(value => value?.domSnapshot?.html?.includes('Show saved details'));
  }).toBe(true);

  const notebook = await context.newPage();
  await notebook.goto(`chrome-extension://${extensionId}/main.html`);
  const snapshotDocument = notebook.locator('.element-note-dom iframe').contentFrame();
  const details = snapshotDocument.locator('details');
  await expect(details).not.toHaveAttribute('open', '');
  await snapshotDocument.locator('summary').click({timeout: 2_000});
  await expect(details).toHaveAttribute('open', '');
});

test('creates a deferred screenshot only when DOM capture is unsupported', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.dataset.testid = 'fallback-canvas';
    canvas.width = 160;
    canvas.height = 80;
    const context = canvas.getContext('2d');
    context.fillStyle = 'rgb(111,125,255)';
    context.fillRect(0, 0, canvas.width, canvas.height);
    document.querySelector('main').prepend(canvas);
  });

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('[data-testid="fallback-canvas"]').hover({position: {x: 4, y: 4}});
  const createButton = page.locator('#libernote-interact-layer .libernote-editor-buttons > .libernote-button');
  await expect(createButton).toHaveCount(1);
  await createButton.hover();
  await createButton.click();
  await expect(page.locator('#libernote-interact-layer .libernote-color-selector')).toBeAttached();

  let fallbackNote;
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    fallbackNote = Object.values(items).find(value => value?.type === 'element' && value?.cssSelector?.includes('fallback-canvas'));
    return fallbackNote?.pic?.startsWith('data:image/png;base64,');
  }).toBe(true);
  expect(fallbackNote.domSnapshot).toBeNull();

  const notebook = await context.newPage();
  await notebook.goto(`chrome-extension://${extensionId}/main.html`);
  await expect(notebook.locator('.element-note-pic[data-screenshot-fallback="true"]')).toHaveCount(1);
  await expect(notebook.locator('.element-note-dom')).toHaveCount(0);
});

test('preserves a running CSS animation inside the notebook snapshot', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('[data-testid="animated-card"]').hover({position: {x: 4, y: 4}});
  const createButton = page.locator('#libernote-interact-layer .libernote-editor-buttons > .libernote-button');
  await expect(createButton).toHaveCount(1);
  await createButton.hover();
  await expect(createButton).toHaveClass(/libernote-button-normal-hover/);
  await createButton.click();

  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).some(value => value?.domSnapshot?.html?.includes('animated-dot'));
  }).toBe(true);

  const notebook = await context.newPage();
  await notebook.goto(`chrome-extension://${extensionId}/main.html`);
  const snapshotDocument = notebook.locator('.element-note-dom iframe').contentFrame();
  const animatedDot = snapshotDocument.locator('.animated-dot');
  const nestedAnimatedIcon = snapshotDocument.locator('.nested-animated-icon');
  await expect(animatedDot).toBeAttached();
  await expect(nestedAnimatedIcon).toBeAttached();
  await expect.poll(() => animatedDot.evaluate(element => element.getAnimations().length)).toBeGreaterThan(0);
  await expect.poll(() => nestedAnimatedIcon.evaluate(element => element.getAnimations().length)).toBeGreaterThan(0);
});

test('preserves parent-driven and self-hover child animations', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('[data-testid="hover-animation-card"]').hover({position: {x: 4, y: 4}});
  const createButton = page.locator('#libernote-interact-layer .libernote-editor-buttons > .libernote-button');
  await expect(createButton).toHaveCount(1);
  await createButton.hover();
  await expect(createButton).toHaveClass(/libernote-button-normal-hover/);
  await createButton.click();

  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).some(value => value?.domSnapshot?.html?.includes('hover-animated-dot'));
  }).toBe(true);

  const notebook = await context.newPage();
  await notebook.goto(`chrome-extension://${extensionId}/main.html`);
  const snapshotDocument = notebook.locator('.element-note-dom iframe').contentFrame();
  const savedCard = snapshotDocument.locator('[data-testid="hover-animation-card"]');
  const animatedDot = snapshotDocument.locator('.hover-animated-dot');
  const transitionDot = snapshotDocument.locator('.hover-transition-dot');
  const selfHoverChild = snapshotDocument.locator('.self-hover-child');
  await expect.poll(() => animatedDot.evaluate(element => element.getAnimations().length)).toBe(0);
  await expect.poll(() => selfHoverChild.evaluate(element => element.getAnimations().length)).toBe(0);
  await selfHoverChild.hover();
  await expect.poll(() => selfHoverChild.evaluate(element => element.getAnimations().length)).toBeGreaterThan(0);
  await savedCard.hover();
  await expect.poll(() => animatedDot.evaluate(element => element.getAnimations().length)).toBeGreaterThan(0);
  await expect.poll(() => transitionDot.evaluate(element => {
    const Matrix = element.ownerDocument.defaultView.DOMMatrixReadOnly;
    return new Matrix(getComputedStyle(element).transform).m41;
  })).toBeGreaterThan(20);
});
