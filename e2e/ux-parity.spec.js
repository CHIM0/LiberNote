const { createServer } = require('node:http');
const path = require('node:path');
const { chromium, expect, test } = require('@playwright/test');
const { PNG } = require('pngjs');

let server;
let context;
let baseUrl;
let extensionId;

async function storedNotes(serviceWorker) {
  return serviceWorker.evaluate(async () => {
    const items = await new Promise(resolve => chrome.storage.local.get(null, resolve));
    const decodeAsset = async record => {
      if (!record) return {};
      if (record.encoding === 'json') return record.data ?? {};
      if (record.encoding !== 'gzip-base64') return record;
      const binary = atob(record.data);
      const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      return JSON.parse(await new Response(stream).text());
    };
    const notes = [];
    for (const [key, summary] of Object.entries(items)) {
      if (!key.startsWith('ln:note:')) continue;
      const asset = await decodeAsset(items[key.replace('ln:note:', 'ln:asset:')]);
      notes.push({...summary, ...asset});
    }
    return notes;
  });
}

async function storedNote(serviceWorker, noteId) {
  return (await storedNotes(serviceWorker)).find(note => note.noteid === noteId);
}

function boxOverlapArea(left, right) {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x));
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y));
  return width * height;
}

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

function storedElementAnchor({
  origin = new URL(baseUrl).origin,
  pathname = '/',
  tagName = 'article',
  id,
  testId,
  text,
  cssPath,
  context = {prefix: '', suffix: ''},
}) {
  return {
    version: 2,
    page: {origin, pathname, route: pathname},
    tagName,
    ...(id ? {id} : {}),
    attributes: testId ? {'data-testid': testId} : {},
    classes: [],
    ...(text ? {text} : {}),
    cssPath,
    context,
    ancestors: [],
    siblings: {previous: null, next: null},
  };
}

function storedRangeAnchor({origin, pathname, text, cssPath = 'body'}) {
  const containerAnchor = storedElementAnchor({
    origin,
    pathname,
    tagName: 'p',
    text,
    cssPath,
  });
  const endpoint = {
    containerAnchor,
    boundaryType: 'text',
    nodeIndex: 0,
    nodeText: text,
    offset: 0,
  };
  return {
    version: 2,
    page: containerAnchor.page,
    text,
    quote: {exact: text, prefix: '', suffix: ''},
    start: endpoint,
    end: {...endpoint, offset: text.length},
  };
}

async function seedNotebook(serviceWorker) {
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const data = {
    hostnamelist: ['docs.example.com', 'news.example.com'],
    'docs.example.com': {pathnamelist: ['/guide', '/api']},
    'news.example.com': {pathnamelist: ['/story']},
    'docs.example.com/guide': {notelist: ['note-cache', 'note-selection']},
    'docs.example.com/api': {notelist: ['note-api']},
    'news.example.com/story': {notelist: ['note-launch']},
    'note-cache': {
      type: 'element', noteid: 'note-cache', hostname: 'docs.example.com', pathname: '/guide',
      url: 'https://docs.example.com/guide', title: '缓存失效调试',
      comment: '记录 cache invalidation 的触发条件与复现步骤。', tags: ['调试', '前端'],
      favorite: false, style: 'blue', anchor: storedElementAnchor({
        origin: 'https://docs.example.com', pathname: '/guide', tagName: 'article',
        text: 'Cache invalidation', cssPath: '[data-note="cache"]',
      }),
      domSnapshot: {
        version: 1,
        baseUrl: 'https://docs.example.com/guide',
        width: 560,
        height: 170,
        html: '<article style="box-sizing:border-box;width:560px;height:170px;padding:22px;border:1px solid rgb(218,222,235);border-radius:14px;background:rgb(248,249,253);color:rgb(28,31,43);font-family:-apple-system,BlinkMacSystemFont,Arial,sans-serif"><small style="display:block;margin-bottom:18px;color:rgb(109,114,130);font-size:12px">docs.example.com / guide</small><h2 style="margin:0 0 10px;font-size:22px;line-height:1.2">Cache invalidation</h2><p style="margin:0;color:rgb(74,79,96);font-size:14px;line-height:1.5">Verify cache keys, invalidation events, and origin requests.</p></article>',
      },
      createdAt: '2026-08-04T10:00:00.000Z', updatedAt: '2026-08-04T12:30:00.000Z',
    },
    'note-selection': {
      type: 'range', noteid: 'note-selection', hostname: 'docs.example.com', pathname: '/guide',
      url: 'https://docs.example.com/guide', title: '移动端长按选文',
      comment: '保持原生选区，只有明确创建笔记后才进入笔记流程。', text: 'Native long press selection',
      tags: ['移动端', '交互'], favorite: true, style: 'default',
      rangeAnchor: storedRangeAnchor({
        origin: 'https://docs.example.com', pathname: '/guide', text: 'Native long press selection',
      }),
      createdAt: '2026-08-03T09:00:00.000Z', updatedAt: '2026-08-04T11:20:00.000Z',
    },
    'note-api': {
      type: 'element', noteid: 'note-api', hostname: 'docs.example.com', pathname: '/api',
      url: 'https://docs.example.com/api', title: 'Storage API 约束',
      comment: '所有笔记元数据必须通过统一存储入口更新。', tags: ['架构'],
      favorite: false, style: 'green', anchor: storedElementAnchor({
        origin: 'https://docs.example.com', pathname: '/api', tagName: 'code',
        text: 'NotesStorage', cssPath: '[data-note="storage"]',
      }),
      createdAt: '2026-08-02T08:00:00.000Z', updatedAt: '2026-08-04T10:10:00.000Z',
    },
    'note-launch': {
      type: 'range', noteid: 'note-launch', hostname: 'news.example.com', pathname: '/story',
      url: 'https://news.example.com/story', title: '产品发布摘要',
      comment: '整理发布说明中的关键变化和后续验证清单。', text: 'Launch notes', tags: ['阅读'],
      favorite: false, style: 'yellow',
      rangeAnchor: storedRangeAnchor({
        origin: 'https://news.example.com', pathname: '/story', text: 'Launch notes',
      }),
      createdAt: '2026-08-01T07:00:00.000Z', updatedAt: '2026-08-04T09:00:00.000Z',
    },
  };
  await serviceWorker.evaluate(dataToStore => new Promise(resolve => (
    chrome.storage.local.set(dataToStore, resolve)
  )), data);
}

async function seedPositioningNotes(serviceWorker) {
  const hostname = '127.0.0.1';
  const pathname = '/';
  const pageKey = hostname + pathname;
  const notes = {
    'pos-card': {
      type: 'element', noteid: 'pos-card', hostname, pathname,
      anchor: storedElementAnchor({testId: 'positioning-card', text: 'Positioned card', cssPath: '[data-testid="positioning-card"]'}),
      style: 'blue', comment: '',
      title: '', tags: [], favorite: false, url: `http://${hostname}/`,
      createdAt: '2026-08-07T00:00:00.000Z', updatedAt: '2026-08-07T00:00:00.000Z',
    },
    'pos-scaled': {
      type: 'element', noteid: 'pos-scaled', hostname, pathname,
      anchor: storedElementAnchor({testId: 'scaled-card', text: 'Scaled card', cssPath: '[data-testid="scaled-card"]'}),
      style: 'green', comment: '',
      title: '', tags: [], favorite: false, url: `http://${hostname}/`,
      createdAt: '2026-08-07T00:00:00.000Z', updatedAt: '2026-08-07T00:00:00.000Z',
    },
    'pos-table': {
      type: 'element', noteid: 'pos-table', hostname, pathname,
      anchor: storedElementAnchor({tagName: 'td', testId: 'table-cell', text: 'Table cell', cssPath: '[data-testid="table-cell"]'}),
      style: 'yellow', comment: '',
      title: '', tags: [], favorite: false, url: `http://${hostname}/`,
      createdAt: '2026-08-07T00:00:00.000Z', updatedAt: '2026-08-07T00:00:00.000Z',
    },
    'pos-contents': {
      type: 'element', noteid: 'pos-contents', hostname, pathname,
      anchor: storedElementAnchor({tagName: 'div', testId: 'contents-target', text: 'Contents AContents B', cssPath: '[data-testid="contents-target"]'}),
      style: 'default', comment: '',
      title: '', tags: [], favorite: false, url: `http://${hostname}/`,
      createdAt: '2026-08-07T00:00:00.000Z', updatedAt: '2026-08-07T00:00:00.000Z',
    },
  };
  await serviceWorker.evaluate(async ({hostname, pathname, pageKey, notes}) => {
    await new Promise(resolve => chrome.storage.local.clear(resolve));
    await new Promise(resolve => chrome.storage.local.set({
      hostnamelist: [hostname],
      [hostname]: {pathnamelist: [pathname]},
      [pageKey]: {notelist: Object.keys(notes)},
      ...notes,
    }, resolve));
  }, {hostname, pathname, pageKey, notes});
}

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const requestUrl = new URL(request.url, 'http://fixture.local');
    const resizingFixture = requestUrl.pathname === '/resizing';
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html><head><style>@keyframes saved-pulse{from{opacity:.2;transform:translateX(0)}to{opacity:1;transform:translateX(24px)}}@keyframes saved-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}@keyframes saved-fade{from{opacity:.3}to{opacity:1}}.animated-dot{animation:saved-pulse 600ms linear infinite alternate}.nested-animated-icon{animation:saved-spin 900ms linear infinite}.hover-animation-card:hover .hover-animated-dot{animation:saved-pulse 600ms linear infinite alternate}.hover-transition-dot{transition:transform 200ms linear}.hover-animation-card:hover .hover-transition-dot{transform:translateX(24px)}.self-hover-child:hover{animation:saved-fade 600ms linear infinite alternate}</style></head><body><main><h1 id="title">LiberNote fixture</h1><h2 id="wrapped-heading" style="position:absolute;left:420px;top:16px;width:260px;pointer-events:none;font:700 32px/1.05 Arial,sans-serif">A single heading element wrapping across several lines for selection</h2><p id="copy">Selectable text for a native long press.</p><button id="native-action" onclick="this.dataset.taps = String(Number(this.dataset.taps || 0) + 1)">Native action</button><div id="dynamic-mount"><section class="original-shell"><article data-testid="dynamic-card" style="box-sizing:border-box;width:360px;padding:18px;border:2px solid rgb(20,30,40);background:rgb(245,248,255);font-family:Arial,sans-serif"><h2 style="margin:0 0 8px">Dynamic lesson</h2><p style="margin:0">This element can disappear and return.</p></article></section></div><article data-testid="resizing-card" style="box-sizing:border-box;width:${resizingFixture ? 240 : 360}px;height:120px;padding:12px">Late layout card</article><article data-testid="interactive-card" style="box-sizing:border-box;width:360px;padding:18px"><details><summary>Show saved details</summary><p>Interactive snapshot content</p></details></article><article data-testid="animated-card" style="box-sizing:border-box;width:360px;height:100px;padding:18px"><div class="animated-dot" style="width:24px;height:24px;background:rgb(111,125,255);border-radius:50%"></div><section><span class="nested-animated-icon" style="display:block;width:18px;height:18px;background:rgb(255,120,80)"></span></section></article><article class="hover-animation-card" data-testid="hover-animation-card" style="box-sizing:border-box;width:360px;height:130px;padding:18px"><div class="hover-animated-dot" style="width:24px;height:24px;background:rgb(115,237,96);border-radius:50%"></div><div class="hover-transition-dot" style="width:24px;height:24px;background:rgb(245,245,87);border-radius:50%"></div><div class="self-hover-child" style="width:24px;height:24px;background:rgb(80,160,255);border-radius:50%"></div></article><div id="positioning-shell" style="position:relative;margin-left:90px;margin-top:80px;padding-left:40px;border:3px solid rgb(40,50,60);width:420px"><article data-testid="positioning-card" style="box-sizing:border-box;width:300px;height:80px;padding:10px;border:5px solid rgb(20,30,40);background:rgb(245,248,255)">Positioned card</article></div><div id="scaled-shell" style="transform:scale(1.5);transform-origin:0 0;width:380px;height:150px;margin-top:30px"><article data-testid="scaled-card" style="box-sizing:border-box;width:220px;height:70px;border:3px solid rgb(20,30,40);background:rgb(245,248,255)">Scaled card</article></div><p style="width:280px;line-height:28px;font-size:18px;margin-top:40px">Prefix <span data-testid="inline-target" style="border:1px solid rgb(20,30,40)">long inline text that wraps across multiple lines inside the paragraph</span> suffix</p><table style="border-collapse:collapse;margin-top:20px"><tr><td data-testid="table-cell" style="border:2px solid rgb(20,30,40);padding:6px;width:140px;height:40px">Table cell</td></tr></table><div style="position:relative;padding-left:30px;padding-top:40px;margin-top:20px"><div data-testid="contents-target" style="display:contents"><span>Contents A</span><span style="display:inline-block;width:80px;height:30px">Contents B</span></div></div></main>${resizingFixture ? `<script>setTimeout(() => { document.querySelector('[data-testid="resizing-card"]').style.width = '360px'; }, 900);</script>` : ''}</body></html>`);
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

async function closeTestPages() {
  if (!context) return;
  await Promise.all(context.pages().map(page => page.close().catch(() => {})));
}

test.beforeEach(closeTestPages);
test.afterEach(closeTestPages);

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
  await expect(toolbar.locator('.libernote-editor-bottom-middle > .libernote-button')).toHaveCount(3);

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('#title').hover();

  const selectionRect = paintLayer.locator('.selected-rect');
  await expect(selectionRect).toHaveAttribute('opacity', '1');
  await expect(selectionRect).toHaveClass(/slideIn/);
  await expect(interactLayer.locator('.libernote-editor-buttons')).toBeAttached();
  if (process.env.LIBERNOTE_CONTENT_DESKTOP_CAPTURE) {
    await page.screenshot({path: process.env.LIBERNOTE_CONTENT_DESKTOP_CAPTURE, animations: 'disabled'});
  }
});

test('keeps the desktop note editor inside the viewport near the bottom-right edge', async () => {
  const page = await context.newPage();
  await page.setViewportSize({width: 640, height: 420});
  await page.goto(baseUrl);
  await page.locator('main').evaluate(main => {
    main.insertAdjacentHTML('beforeend', `
      <article data-testid="edge-editor-target" style="position:fixed;right:4px;bottom:140px;width:120px;height:48px;padding:8px;background:#eef2ff;border:1px solid #9aa7df">
        Edge editor target
      </article>
    `);
  });
  await expect(page.locator('#libernote-interact-layer .libernote-editor')).toBeAttached();

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await expect(page.getByRole('button', {name: '切换元素选择'})).toHaveAttribute('aria-pressed', 'true');
  const target = page.locator('[data-testid="edge-editor-target"]');
  await target.hover({force: true});
  const editor = page.locator('#libernote-interact-layer .libernote-editor-buttons');
  await expect(editor).toHaveCount(1);
  await editor.getByRole('button', {name: '创建笔记'}).click();
  await editor.getByRole('button', {name: '编辑笔记'}).click();
  const textArea = editor.locator('.text-area-container');
  await expect(textArea).toBeAttached();
  await expect(textArea).toHaveCSS('position', 'absolute');

  const bounds = await page.evaluate(() => {
    const panelElement = document.querySelector('.libernote-editor-buttons');
    const editorElement = document.querySelector('.text-area-container');
    const panel = panelElement.getBoundingClientRect();
    const editor = editorElement.getBoundingClientRect();
    return {
      left: Math.min(panel.left, editor.left),
      top: Math.min(panel.top, editor.top),
      right: Math.max(panel.right, editor.right),
      bottom: Math.max(panel.bottom, editor.bottom),
      panelRect: {left: panel.left, right: panel.right, top: panel.top, bottom: panel.bottom, width: panel.width, height: panel.height},
      editorRect: {left: editor.left, right: editor.right, top: editor.top, bottom: editor.bottom, width: editor.width, height: editor.height},
      classes: panelElement.className,
      viewport: {width: innerWidth, height: innerHeight},
    };
  });
  expect(bounds.left).toBeGreaterThanOrEqual(8);
  expect(bounds.top).toBeGreaterThanOrEqual(8);
  expect(bounds.right).toBeLessThanOrEqual(bounds.viewport.width - 8);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.viewport.height - 8);
  if(process.env.LIBERNOTE_EDITOR_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_EDITOR_CAPTURE, animations:'disabled'});
  }
  await editor.getByRole('button', {name:'编辑笔记'}).click();
  await expect(textArea).toHaveAttribute('data-editor-phase', 'exiting');
  await expect(textArea).toHaveCSS('animation-name', 'libernote-text-editor-out');
  await expect(textArea).toHaveCount(0);
});

test('creates and switches site-scoped note sets from the page toolbar', async () => {
  const longNoteSetName = 'Agent · React.dev 首页 Review Notes';
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.addStyleTag({content:'button { font-size: 24px; }'});

  const interactLayer = page.locator('#libernote-interact-layer');
  const toolbar = interactLayer.locator('.libernote-editor');
  let noteSetTrigger = toolbar.getByRole('button', {name:'笔记集：默认'});
  await noteSetTrigger.click();
  let noteSetMenu = interactLayer.getByRole('menu', {name:'笔记集'});
  await expect(noteSetMenu).toBeVisible();
  const [menuBox, toolbarBox, titleBox, newButtonBox] = await Promise.all([
    noteSetMenu.boundingBox(),
    toolbar.boundingBox(),
    noteSetMenu.getByText('切换笔记集', {exact:true}).boundingBox(),
    noteSetMenu.getByRole('menuitem', {name:'新建笔记集'}).boundingBox(),
  ]);
  expect(menuBox.y).toBeLessThan(toolbarBox.y);
  expect(menuBox.y + menuBox.height).toBeGreaterThan(toolbarBox.y);
  expect(menuBox.y + menuBox.height).toBeLessThan(toolbarBox.y + toolbarBox.height);
  expect(newButtonBox.x).toBeGreaterThan(titleBox.x);
  expect(newButtonBox.width).toBeLessThan(40);
  page.once('dialog', dialog => dialog.accept(longNoteSetName));
  await noteSetMenu.getByRole('menuitem', {name:'新建笔记集'}).click();
  noteSetTrigger = toolbar.getByRole('button', {name:`笔记集：${longNoteSetName}`});
  await expect(noteSetTrigger).toBeVisible();
  await expect.poll(async () => serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get('ln:active-set:127.0.0.1', result => resolve(result['ln:active-set:127.0.0.1']))))).not.toBe('default');
  await expect(page.locator('#libernote-interact-layer .libernote-note-set-status')).toHaveCount(0);

  await noteSetTrigger.click();
  noteSetMenu = interactLayer.getByRole('menu', {name:'笔记集'});
  const activeSetRow = noteSetMenu.getByRole('menuitemradio', {name:longNoteSetName});
  const [activeNameBox, activeCheckBox, activeRowBox, activeRowFontSize] = await Promise.all([
    activeSetRow.locator('.libernote-note-set-name').boundingBox(),
    activeSetRow.locator('.libernote-note-set-check-shell').boundingBox(),
    activeSetRow.boundingBox(),
    activeSetRow.evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize)),
  ]);
  expect(activeNameBox.x + activeNameBox.width).toBeLessThanOrEqual(activeCheckBox.x);
  expect(activeCheckBox.x + activeCheckBox.width).toBeLessThanOrEqual(activeRowBox.x + activeRowBox.width);
  expect(activeRowFontSize).toBeLessThanOrEqual(12);
  await expect(activeSetRow.locator('.libernote-note-set-name')).toHaveCSS('text-overflow', 'ellipsis');
  expect(new Set((await noteSetMenu.evaluate(element => getComputedStyle(element).borderRadius)).split(/\s+/)).size).toBe(1);
  if(process.env.LIBERNOTE_DESKTOP_NOTESET_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_DESKTOP_NOTESET_CAPTURE, animations:'disabled'});
  }
  const defaultSet = noteSetMenu.getByRole('menuitemradio', {name:'默认'});
  await defaultSet.click();
  await expect(defaultSet).toHaveClass(/libernote-note-set-activating/);
  await expect(noteSetMenu).toBeVisible();
  const desktopListOverflow = await noteSetMenu.locator('.libernote-note-set-list').evaluate(element => ({
    horizontal: element.scrollWidth > element.clientWidth,
    vertical: element.scrollHeight > element.clientHeight,
  }));
  expect(desktopListOverflow).toEqual({horizontal:false, vertical:false});
  await expect.poll(async () => serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get('ln:active-set:127.0.0.1', result => resolve(result['ln:active-set:127.0.0.1']))))).toBe('default');
  await expect(noteSetMenu).toHaveCount(0);
  await expect(page.locator('#libernote-interact-layer .libernote-note-set-status')).toHaveCount(0);
  await page.close();
});

test('creates and switches site-scoped note sets from the iOS touch toolbar', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.setViewportSize({width:390, height:844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:5});
  await page.goto(baseUrl);

  const interactLayer = page.locator('#libernote-interact-layer');
  await interactLayer.evaluate(element => {
    element.setAttribute('data-libernote-platform', 'safari-ios');
  });
  let trigger = interactLayer.getByRole('button', {name:'笔记集：默认'});
  await expect(trigger).toBeVisible();
  await trigger.click();
  let menu = interactLayer.getByRole('menu', {name:'笔记集'});
  await expect(menu).toBeVisible();

  const nativeDialogs = [];
  page.on('dialog', dialog => {
    nativeDialogs.push(dialog.type());
    void dialog.dismiss();
  });
  await menu.getByRole('menuitem', {name:'新建笔记集'}).click();
  await expect(menu.getByRole('textbox', {name:'笔记集名称'})).toBeVisible();
  expect(nativeDialogs).toEqual([]);
  await menu.getByRole('textbox', {name:'笔记集名称'}).fill('iOS 新笔记集');
  await menu.getByRole('button', {name:'创建笔记集'}).click();
  trigger = interactLayer.getByRole('button', {name:'笔记集：iOS 新笔记集'});
  await expect(trigger).toBeVisible();
  await expect.poll(async () => serviceWorker.evaluate(() => new Promise(resolve => (
    chrome.storage.local.get('ln:active-set:127.0.0.1', result => (
      resolve(result['ln:active-set:127.0.0.1'])
    ))
  )))).not.toBe('default');

  await trigger.click();
  menu = interactLayer.getByRole('menu', {name:'笔记集'});
  await menu.getByRole('menuitemradio', {name:'默认'}).click();
  await expect.poll(async () => serviceWorker.evaluate(() => new Promise(resolve => (
    chrome.storage.local.get('ln:active-set:127.0.0.1', result => (
      resolve(result['ln:active-set:127.0.0.1'])
    ))
  )))).toBe('default');
  await expect(menu).toHaveCount(0);
});

test('reloads the rendered iOS page-note session when switching note sets', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  const siteKey = '127.0.0.1';
  const secondarySetId = 'ios-secondary';
  const defaultNote = {
    type:'element', noteid:'ios-default-note', noteId:'ios-default-note', hostname:siteKey,
    siteKey, setId:'default', pathname:'/', url:`${origin}/`,
    anchor:storedElementAnchor({origin, testId:'resizing-card', text:'Late layout card', cssPath:'[data-testid="resizing-card"]'}),
    style:'blue', comment:'<p>默认笔记集</p>', title:'', tags:[], favorite:false,
  };
  const secondaryNote = {
    type:'element', noteid:'ios-secondary-note', noteId:'ios-secondary-note', hostname:siteKey,
    siteKey, setId:secondarySetId, pathname:'/', url:`${origin}/`,
    anchor:storedElementAnchor({origin, testId:'interactive-card', text:'Show saved details', cssPath:'[data-testid="interactive-card"]'}),
    style:'green', comment:'<p>第二笔记集</p>', title:'', tags:[], favorite:false,
  };
  await serviceWorker.evaluate(async ({defaultNoteToStore, secondaryNoteToStore, secondaryId}) => {
    await new Promise(resolve => chrome.storage.local.clear(resolve));
    const timestamp = '2026-08-21T00:00:00.000Z';
    await new Promise(resolve => chrome.storage.local.set({
      'ln:schema-version':2,
      'ln:sites':['127.0.0.1'],
      'ln:set-index:127.0.0.1':['default', secondaryId],
      'ln:set:127.0.0.1:default':{
        setId:'default', siteKey:'127.0.0.1', name:'默认', isDefault:true,
        pathnames:['/'], createdAt:timestamp, updatedAt:timestamp,
      },
      [`ln:set:127.0.0.1:${secondaryId}`]:{
        setId:secondaryId, siteKey:'127.0.0.1', name:'iOS 第二集', isDefault:false,
        pathnames:['/'], createdAt:timestamp, updatedAt:timestamp,
      },
      'ln:active-set:127.0.0.1':'default',
      'ln:page-index:127.0.0.1:default:%2F':{noteIds:[defaultNoteToStore.noteid]},
      [`ln:page-index:127.0.0.1:${secondaryId}:%2F`]:{noteIds:[secondaryNoteToStore.noteid]},
      'ln:note:127.0.0.1:default:ios-default-note':defaultNoteToStore,
      [`ln:note:127.0.0.1:${secondaryId}:ios-secondary-note`]:secondaryNoteToStore,
    }, resolve));
  }, {defaultNoteToStore:defaultNote, secondaryNoteToStore:secondaryNote, secondaryId:secondarySetId});

  const page = await context.newPage();
  await page.setViewportSize({width:390, height:844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:5});
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');
  await interactLayer.evaluate(element => element.setAttribute('data-libernote-platform', 'safari-ios'));
  await expect(interactLayer.locator('[data-noteid="ios-default-note"]')).toBeVisible();

  await interactLayer.getByRole('button', {name:'笔记集：默认'}).click();
  await interactLayer.getByRole('menu', {name:'笔记集'})
    .getByRole('menuitemradio', {name:'iOS 第二集'}).click();
  await expect.poll(async () => serviceWorker.evaluate(() => new Promise(resolve => (
    chrome.storage.local.get('ln:active-set:127.0.0.1', result => (
      resolve(result['ln:active-set:127.0.0.1'])
    ))
  )))).toBe(secondarySetId);
  await expect(interactLayer.getByRole('button', {name:'笔记集：iOS 第二集'})).toBeVisible();
  await expect(interactLayer.locator('[data-noteid="ios-secondary-note"]')).toBeVisible();
  await expect(interactLayer.locator('[data-noteid="ios-default-note"]')).toHaveCount(0);

  await interactLayer.getByRole('button', {name:'笔记集：iOS 第二集'}).click();
  await interactLayer.getByRole('menu', {name:'笔记集'})
    .getByRole('menuitemradio', {name:'默认'}).click();
  await expect.poll(async () => serviceWorker.evaluate(() => new Promise(resolve => (
    chrome.storage.local.get('ln:active-set:127.0.0.1', result => (
      resolve(result['ln:active-set:127.0.0.1'])
    ))
  )))).toBe('default');
  await expect(interactLayer.getByRole('button', {name:'笔记集：默认'})).toBeVisible();
  await expect(interactLayer.locator('[data-noteid="ios-default-note"]')).toBeVisible();
  await expect(interactLayer.locator('[data-noteid="ios-secondary-note"]')).toHaveCount(0);
});

test('uses the mature SVG gooey metaball model for liquid preselection', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  const target = page.locator('#title');
  await target.evaluate(element => {
    element.style.width = '520px';
    element.style.margin = '80px';
    element.style.fontSize = '64px';
  });
  const targetBox = await target.boundingBox();
  await target.hover();
  const liquidSurface = page.locator('#libernote-paint-layer .selected-rect');
  await page.mouse.move(targetBox.x + 1, targetBox.y + 1);

  await expect(liquidSurface).toHaveAttribute('data-liquid-model', 'gooey-react-metaball');
  await expect(liquidSurface.locator('.selected-rect-goo-base')).toHaveCount(1);
  const droplet = liquidSurface.locator('.selected-rect-goo-droplet');
  await expect(droplet).toHaveCount(1);
  await expect.poll(async () => Number(await droplet.getAttribute('r'))).toBeGreaterThan(0);
  await expect(page.locator('#libernote-paint-layer path.selected-rect')).toHaveCount(0);
  await expect.poll(async () => {
    const d = await liquidSurface.locator('.selected-rect-goo-base').getAttribute('d');
    return (d.match(/L/g) ?? []).length + 1;
  }).toBe(176);

  // 退化尺寸（短边小于 2 倍圆角）也必须保持固定点数，否则 d 过渡会直接跳变
  await page.evaluate(() => {
    const thin = document.createElement('div');
    thin.id = 'thin-fixture';
    Object.assign(thin.style, {
      position: 'fixed', left: '30px', top: '30px', width: '120px', height: '17px', background: 'white',
    });
    document.body.append(thin);
  });
  const thinBox = await page.locator('#thin-fixture').boundingBox();
  await page.mouse.move(thinBox.x + thinBox.width / 2, thinBox.y + thinBox.height / 2);
  await expect.poll(async () => {
    const d = await page.locator('#libernote-paint-layer .selected-rect-goo-base').getAttribute('d');
    return (d.match(/L/g) ?? []).length + 1;
  }).toBe(176);

  const gooFilter = page.locator('#libernote-preselection-goo');
  await expect(gooFilter).toHaveAttribute('data-goo-calibration', 'gooey-react');
  const calibration = await gooFilter.evaluate(filter => {
    const blur = Number(filter.querySelector('feGaussianBlur').getAttribute('stdDeviation'));
    const values = filter.querySelector('feColorMatrix').getAttribute('values').trim().split(/\s+/).map(Number);
    return {blur, alpha: values[18], shift: values[19]};
  });
  expect(calibration.blur).toBeGreaterThan(2.5);
  expect(calibration.blur).toBeLessThan(8.6);
  expect(calibration.alpha).toBeCloseTo(calibration.blur * 6, 6);
  expect(calibration.shift).toBeCloseTo(calibration.alpha / -2, 6);
});

test('scales the metaball droplet continuously with the selected rectangle', async () => {
  const sizes = [
    {width: 80, height: 24},
    {width: 240, height: 80},
    {width: 600, height: 240},
  ];
  const radii = [];
  for (const size of sizes) {
    const page = await context.newPage();
    await page.goto(baseUrl);
    await page.keyboard.down('e');
    await page.waitForTimeout(400);
    await page.keyboard.up('e');
    await page.locator('body').evaluate((body, dimensions) => {
      const fixture = document.createElement('div');
      fixture.id = 'adaptive-droplet-fixture';
      Object.assign(fixture.style, {
        position: 'fixed',
        left: '200px',
        top: '120px',
        width: `${dimensions.width}px`,
        height: `${dimensions.height}px`,
        background: 'white',
      });
      body.append(fixture);
    }, size);
    const targetLocator = page.locator('#adaptive-droplet-fixture');
    const box = await targetLocator.boundingBox();
    await targetLocator.hover();
    await page.mouse.move(box.x + 1, box.y + 1);
    const droplet = page.locator('#libernote-paint-layer .selected-rect-goo-droplet');
    await expect.poll(async () => Number(await droplet.getAttribute('r'))).toBeGreaterThan(0);
    // 快速移动后速度抑制会短暂压低半径，等待其衰减恢复稳定再读数
    await page.waitForFunction(() => {
      const el = document.querySelector('#libernote-paint-layer .selected-rect-goo-droplet');
      return Number(el?.getAttribute('opacity') ?? 0) > 0.3;
    });
    await page.waitForTimeout(250);
    radii.push(Number(await droplet.getAttribute('r')));
    await page.close();
  }

  // 液滴尺寸随选框温和增长但有上下限：小框不太小、大框不过大
  expect(radii[0] / sizes[0].height).toBeLessThan(0.4);
  expect(radii[0]).toBeGreaterThan(8);
  expect(radii[1]).toBeGreaterThan(radii[0] * 1.2);
  expect(radii[2]).toBeGreaterThan(radii[1] * 1.2);
  expect(radii[2]).toBeLessThan(26);
  expect(radii[2] / sizes[2].height).toBeLessThan(0.25);
});

test('keeps every wrapped heading line as an irregular text preselection segment', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  const sourceRects = await page.locator('#wrapped-heading').evaluate(element => {
    const range = document.createRange();
    range.setStart(element.firstChild, 2);
    range.setEnd(element.firstChild, element.firstChild.length - 3);
    const rects = [...range.getClientRects()].map(({x, y, width, height}) => ({x, y, width, height}));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return rects;
  });
  expect(sourceRects.length).toBeGreaterThan(1);
  await page.locator('#wrapped-heading').dispatchEvent('mouseup');

  const renderedRects = await page.locator('#libernote-paint-layer .TextGroup rect').evaluateAll(rects => (
    rects.map(rect => ({
      x: Number(rect.getAttribute('x')),
      y: Number(rect.getAttribute('y')),
      width: Number(rect.getAttribute('width')),
      height: Number(rect.getAttribute('height')),
    }))
  ));
  expect(renderedRects).toEqual(sourceRects);
});

test('merges horizontally overlapping inline text fragments on the same visual line', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  const sourceRects = await page.locator('[data-testid="dynamic-card"] p').evaluate(element => {
    element.innerHTML = '<span style="font-size:36px;line-height:40px">Large text</span><span style="display:inline-block;margin-left:-28px;font-size:14px;line-height:16px">overlap</span>';
    const range = document.createRange();
    range.setStart(element.firstElementChild.firstChild, 0);
    range.setEnd(element.lastElementChild.firstChild, element.lastElementChild.firstChild.length);
    const rects = [...range.getClientRects()].map(({x, y, width, height}) => ({x, y, width, height}));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return rects;
  });
  expect(sourceRects.length).toBe(2);
  expect(sourceRects[0].x + sourceRects[0].width).toBeGreaterThan(sourceRects[1].x);
  await page.locator('[data-testid="dynamic-card"] p').dispatchEvent('mouseup');

  await expect(page.locator('#libernote-paint-layer .TextGroup rect')).toHaveCount(1);
});

test('keeps a completed text range selected while the pointer stays inside its dynamic box', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  const paragraph = page.locator('[data-testid="dynamic-card"] p');
  await paragraph.evaluate(element => {
    element.innerHTML = 'Prefix <span data-testid="range-child">inside child</span> suffix';
    const range = document.createRange();
    range.setStart(element.firstChild, 0);
    range.setEnd(element.lastChild, element.lastChild.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await paragraph.dispatchEvent('mouseup');

  const coarseBox = page.locator('#libernote-paint-layer .selected-rect');
  const textSegments = page.locator('#libernote-paint-layer .TextGroup rect');
  const initialBox = await coarseBox.evaluate(rect => ({
    x: Number(rect.getAttribute('x')),
    y: Number(rect.getAttribute('y')),
    width: Number(rect.getAttribute('width')),
    height: Number(rect.getAttribute('height')),
  }));
  const initialSegmentCount = await textSegments.count();
  expect(initialSegmentCount).toBeGreaterThan(0);

  await page.locator('[data-testid="range-child"]').hover();
  await page.waitForTimeout(80);
  await expect.poll(() => coarseBox.evaluate((rect, original) => {
    const current = {
      x: Number(rect.getAttribute('x')),
      y: Number(rect.getAttribute('y')),
      width: Number(rect.getAttribute('width')),
      height: Number(rect.getAttribute('height')),
    };
    return current.x <= original.x
      && current.y <= original.y
      && current.x + current.width >= original.x + original.width
      && current.y + current.height >= original.y + original.height;
  }, initialBox)).toBe(true);
  await expect(textSegments).toHaveCount(initialSegmentCount);

  await page.mouse.move(initialBox.x + initialBox.width + 50, initialBox.y + initialBox.height / 2);
  await expect(textSegments).toHaveCount(0);
});

test('carries the detached droplet through an element-switch morph and fuses with the target', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  // 慢速拖到分离点（A 右缘外约 detachAt），再瞬移到 B：
  // 分离瞬间速度低于携带上限，后续 morph 期间携带液滴保留在指针处
  await page.locator('body').evaluate(() => {
    for (const [id, left] of [['carry-a', 100], ['carry-b', 520]]) {
      const div = document.createElement('div');
      div.id = id;
      Object.assign(div.style, {
        position: 'fixed', left: `${left}px`, top: '180px', width: '260px', height: '140px', background: 'white',
      });
      document.body.append(div);
    }
  });
  const a = await page.locator('#carry-a').boundingBox();
  const b = await page.locator('#carry-b').boundingBox();
  const fromX = a.x + a.width / 2;
  const fromY = a.y + a.height / 2;
  const toX = b.x + b.width / 2;
  const toY = b.y + b.height / 2;

  await page.mouse.move(fromX, fromY);
  await page.waitForTimeout(350);
  // 慢速拖到 A 右缘外 30px（已超过 detachAt 分离点），约 10 步 / 380ms（0.42 px/ms）
  const separationX = a.x + a.width + 30;
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(Math.round(fromX + (separationX - fromX) * i / 10), Math.round(fromY));
    await page.waitForTimeout(38);
  }
  // 分离计时器触发前瞬移到 B，使切换目标为 B
  await page.mouse.move(toX, toY);
  await page.waitForFunction(({left}) => {
    const btn = document.querySelector('#libernote-interact-layer .libernote-editor-buttons');
    return btn && btn.getBoundingClientRect().x > left;
  }, {left: b.x}, {timeout: 5000});
  await page.waitForTimeout(100);

  const carried = await page.locator('#libernote-paint-layer .selected-rect-carried-droplet').evaluate(el => ({
    r: Number(el.getAttribute('r')),
    opacity: Number(el.getAttribute('opacity')),
    cx: Number(el.getAttribute('cx')),
    cy: Number(el.getAttribute('cy')),
  }));
  // morph 进行中：分离的液滴保留在指针处，保持分离时的大小
  expect(carried.r).toBeGreaterThan(8);
  expect(carried.opacity).toBe(1);
  expect(Math.abs(carried.cx - toX)).toBeLessThan(3);
  expect(Math.abs(carried.cy - toY)).toBeLessThan(3);

  await page.waitForTimeout(700);
  const settled = await page.locator('#libernote-paint-layer .selected-rect-goo-base').evaluate(p => {
    const r = p.getBBox();
    return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
  });
  expect(settled).toEqual([Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]);
  // 新选框到达后携带液滴已清除（被吸收）
  await expect(page.locator('#libernote-paint-layer .selected-rect-carried-droplet')).toHaveCount(0);
});

test('does not spawn a carried droplet on a fast element sweep', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  await page.locator('body').evaluate(() => {
    for (const [id, left] of [['fast-a', 100], ['fast-b', 420], ['fast-c', 740]]) {
      const div = document.createElement('div');
      div.id = id;
      Object.assign(div.style, {
        position: 'fixed', left: `${left}px`, top: '180px', width: '240px', height: '140px', background: 'white',
      });
      document.body.append(div);
    }
  });
  const a = await page.locator('#fast-a').boundingBox();
  const c = await page.locator('#fast-c').boundingBox();
  const fromX = a.x + a.width / 2;
  const fromY = a.y + a.height / 2;
  const toX = c.x + c.width / 2;
  const toY = c.y + a.height / 2;

  await page.mouse.move(fromX, fromY);
  await page.waitForTimeout(350);
  // 快速三步扫过 A→C（瞬移速度远超 0.9 px/ms）
  for (let i = 1; i <= 3; i++) {
    await page.mouse.move(Math.round(fromX + (toX - fromX) * i / 3), Math.round(toY));
    await page.waitForTimeout(8);
  }

  let carriedSeen = false;
  for (let i = 0; i < 20; i++) {
    const count = await page.locator('#libernote-paint-layer .selected-rect-carried-droplet').count();
    if (count > 0) carriedSeen = true;
    await page.waitForTimeout(20);
  }
  expect(carriedSeen).toBe(false);
});

test('does not render overly thin liquid necks during a fast edge exit', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  await page.locator('body').evaluate(() => {
    const div = document.createElement('div');
    div.id = 'neck-fast-box';
    Object.assign(div.style, {
      position: 'fixed', left: '200px', top: '120px', width: '360px', height: '140px', background: 'white',
    });
    document.body.append(div);
  });
  const box = await page.locator('#neck-fast-box').boundingBox();
  const cx = box.x + box.width / 2;
  const bottom = box.y + box.height;
  await page.mouse.move(cx, bottom - 40);
  await page.waitForTimeout(350);

  // 中等速度甩出底边（8 步，约 0.5 px/ms，低于速度抑制阈值），
  // 新颈宽曲线应保证任何可见帧的颈半径要么为 0、要么 ≥ 2.2px
  const thinSeen = [];
  const sampleNeck = async (label) => {
    const s = await page.evaluate(() => {
      const n = document.querySelector('#libernote-paint-layer .selected-rect-goo-neck');
      if (!n) return null;
      return {r: Number(n.getAttribute('r')), op: Number(n.getAttribute('opacity'))};
    });
    if (s && s.r > 0 && s.r < 2.2 && s.op > 0.2) thinSeen.push({label, ...s});
  };
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(Math.round(cx), Math.round(bottom + (i / 8) * 40));
    await sampleNeck(`step-${i}`);
  }
  for (let i = 0; i < 12; i++) {
    await sampleNeck(`tail-${i}`);
    await page.waitForTimeout(12);
  }
  expect(thinSeen).toEqual([]);
});

test('fades the edge bulge smoothly when morphing into an inner element', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  await page.locator('body').evaluate(() => {
    const large = document.createElement('div');
    large.id = 'bulge-large';
    Object.assign(large.style, {
      position: 'fixed', left: '60px', top: '60px', width: '820px', height: '520px', background: 'white', zIndex: '1',
    });
    const small = document.createElement('div');
    small.id = 'bulge-small';
    Object.assign(small.style, {
      position: 'fixed', left: '350px', top: '420px', width: '180px', height: '150px', background: '#eef2ff', zIndex: '2',
    });
    document.body.append(large, small);
  });
  const large = await page.locator('#bulge-large').boundingBox();
  const small = await page.locator('#bulge-small').boundingBox();

  const bulgeMetric = () => page.evaluate(() => {
    const p = document.querySelector('#libernote-paint-layer .selected-rect-goo-base');
    const g = document.querySelector('#libernote-paint-layer [data-liquid-surface="true"]');
    if (!p || !g) return null;
    const nums = (p.getAttribute('d').match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    const pts = [];
    for (let i = 0; i < nums.length; i += 2) pts.push({x: nums[i], y: nums[i + 1]});
    // 底边直线段为第 88~119 点，端点远离锚点保持原位
    const bottomBase = pts[88]?.y ?? 0;
    let bulge = 0;
    for (let i = 88; i <= 119 && i < pts.length; i++) {
      bulge = Math.max(bulge, pts[i].y - bottomBase);
    }
    return {
      morph: g.classList.contains('selected-rect-morphing'),
      bulge: Math.round(bulge * 100) / 100,
    };
  });

  // 在大框内远离小框处选中大框，再移到底边内侧产生隆起
  await page.mouse.move(150, 150);
  await page.waitForFunction(() => {
    const g = document.querySelector('#libernote-paint-layer [data-liquid-surface="true"]');
    return g && !g.classList.contains('selected-rect-morphing');
  }, null, {timeout: 5000});
  await page.mouse.move(large.x + large.width / 2, large.y + large.height - 8);
  await page.waitForTimeout(400);
  expect((await bulgeMetric()).bulge).toBeGreaterThan(5);

  // 慢慢移入小框触发大→小 morph；移动循环内就开始采样，覆盖 morph 全程
  const toX = small.x + small.width / 2;
  const toY = small.y + small.height / 2;
  const samples = [];
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(
      Math.round(large.x + large.width / 2 + (toX - (large.x + large.width / 2)) * i / 10),
      Math.round(large.y + large.height - 8 + (toY - (large.y + large.height - 8)) * i / 10),
    );
    await page.waitForTimeout(30);
    const s = await bulgeMetric();
    if (s) samples.push({t: i * 10, ...s});
  }
  // morph 结束后再补采几帧
  for (let i = 0; i < 20; i++) {
    const s = await bulgeMetric();
    if (s) samples.push({t: 100 + i * 10, ...s});
    if (s && !s.morph && samples.filter(x => x.morph).length > 0 && samples.filter(x => !x.morph).length >= 2) break;
    await page.waitForTimeout(10);
  }
  const morphSamples = samples.filter(s => s.morph);
  const idleSamples = samples.filter(s => !s.morph);
  expect(morphSamples.length).toBeGreaterThanOrEqual(2);
  // 隆起应在 morph 结束前衰减，而不是结束瞬间消失
  expect(morphSamples[morphSamples.length - 1].bulge).toBeLessThan(3);
  // 最后一帧 morph 与第一帧 idle 之间不能有跳变
  if (morphSamples.length > 0 && idleSamples.length > 0) {
    expect(Math.abs(morphSamples[morphSamples.length - 1].bulge - idleSamples[0].bulge)).toBeLessThanOrEqual(1.5);
  }
});

test('does not carry a droplet when drilling into a child', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  await page.locator('body').evaluate(() => {
    const parent = document.createElement('div');
    parent.id = 'carry-parent';
    Object.assign(parent.style, {
      position: 'fixed', left: '100px', top: '180px', width: '420px', height: '240px', background: 'white',
    });
    const child = document.createElement('div');
    child.id = 'carry-child';
    Object.assign(child.style, {
      position: 'fixed', left: '140px', top: '220px', width: '160px', height: '100px', background: '#eef2ff',
    });
    parent.append(child);
    document.body.append(parent);
  });
  const parent = await page.locator('#carry-parent').boundingBox();
  const child = await page.locator('#carry-child').boundingBox();
  await page.mouse.move(parent.x + parent.width / 2, parent.y + parent.height / 2);
  await page.waitForTimeout(350);
  await page.mouse.move(child.x + child.width / 2, child.y + child.height / 2);
  await page.waitForTimeout(100);
  const opacity = Number(await page.locator('#libernote-paint-layer .selected-rect-goo-droplet').getAttribute('opacity'));
  expect(opacity).toBe(0);
});

test('keeps only the clipped droplet glow and removes the rigid slanted ellipse glows', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  const target = page.locator('[data-testid="dynamic-card"]');
  await target.hover({position: {x: 36, y: 32}});
  const targetBox = await target.boundingBox();
  await expect(page.locator('#libernote-paint-layer [data-selection-cursor-glow="true"]')).toHaveCount(0);
  await expect(page.locator('#libernote-paint-layer [data-selection-specular-glow="true"]')).toHaveCount(0);
  await expect(page.locator('#libernote-preselection-cursor-glow')).toHaveCount(0);
  await expect(page.locator('#libernote-preselection-specular-glow')).toHaveCount(0);

  const dropletGlow = page.locator('#libernote-paint-layer [data-droplet-glow="true"]');
  await expect(dropletGlow).toBeVisible();
  await expect(dropletGlow).toHaveAttribute('clip-path', 'url(#libernote-preselection-liquid-clip)');
  const initialX = Number(await dropletGlow.getAttribute('cx'));
  await page.mouse.move(targetBox.x + 180, targetBox.y + 32);
  await expect.poll(async () => Number(await dropletGlow.getAttribute('cx'))).not.toEqual(initialX);
});

test('renders a diffused edge glow around the preselection box', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('[data-testid="dynamic-card"]').hover({position: {x: 36, y: 32}});

  const edgeGlow = page.locator('#libernote-paint-layer .selected-rect-glow');
  await expect(edgeGlow).toBeVisible();
  await expect(edgeGlow).toHaveAttribute('filter', 'url(#libernote-preselection-edge-glow)');
  const blur = page.locator('#libernote-preselection-edge-glow [data-edge-glow-blur="true"]');
  await expect(blur).toHaveAttribute('stdDeviation', /[3-9]/);
});

test('starts dismissing the edge glow and outer box together on scroll', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('[data-testid="dynamic-card"]').hover({position: {x: 36, y: 32}});

  const outerBox = page.locator('#libernote-paint-layer .selected-rect');
  const edgeGlow = page.locator('#libernote-paint-layer .selected-rect-glow');
  await page.mouse.wheel(0, 80);
  await expect(outerBox).toHaveClass(/slideDownToOut/);
  await expect.poll(async () => {
    if(await edgeGlow.count() === 0) return true;
    return (await edgeGlow.getAttribute('class'))?.includes('slideDownToOut') ?? false;
  }).toBe(true);
});

test('restores valid notes and repairs a dangling page index', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const anchor = storedElementAnchor({
    tagName: 'h1',
    id: 'title',
    text: 'LiberNote fixture',
    cssPath: '#title',
    context: {prefix: '', suffix: 'A single heading element wrapping across several lines for selection'},
  });
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  await serviceWorker.evaluate(({anchor}) => new Promise(resolve => chrome.storage.local.set({
    '127.0.0.1/': {notelist: ['deleted-note', 'valid-note']},
    'valid-note': {
      type: 'element',
      noteid: 'valid-note',
      style: 'blue',
      comment: '仍然有效的笔记',
      anchor,
      pathname: '/',
      hostname: '127.0.0.1',
    },
  }, resolve)), {anchor});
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
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.entries(items).find(([key]) => key.startsWith('ln:page-index:127.0.0.1:default:'))?.[1]?.noteIds;
  }).toEqual(['valid-note']);
  expect(pageErrors).toEqual([]);
});

test('supports notebook search, filters, editing, favorites, and mobile detail navigation', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await seedNotebook(serviceWorker);

  const notebook = await context.newPage();
  const pageErrors = [];
  notebook.on('pageerror', error => pageErrors.push(error.message));
  await notebook.setViewportSize({width: 1440, height: 1024});
  await notebook.goto(`chrome-extension://${extensionId}/main.html`);

  await expect(notebook.locator('.page-group')).toHaveCount(3);
  await expect(notebook.locator('.note-row')).toHaveCount(4);
  await expect(notebook.getByRole('heading', {name: '缓存失效调试'})).toBeVisible();
  const siteNav = notebook.locator('.library-sidebar .site-nav');
  await siteNav.locator('button').first().hover({position:{x:230, y:25}});
  const siteNavLayout = await siteNav.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const footerRect = element.parentElement.querySelector('.sidebar-footer').getBoundingClientRect();
    return {
      horizontalOverflow:element.scrollWidth > element.clientWidth,
      remainingGap:footerRect.top - rect.bottom,
      overflowX:getComputedStyle(element).overflowX,
    };
  });
  expect(siteNavLayout.horizontalOverflow).toBe(false);
  expect(siteNavLayout.remainingGap).toBeLessThanOrEqual(18);
  expect(siteNavLayout.overflowX).not.toBe('auto');
  if (process.env.LIBERNOTE_NOTEBOOK_DESKTOP_CAPTURE) {
    await notebook.screenshot({path: process.env.LIBERNOTE_NOTEBOOK_DESKTOP_CAPTURE, animations: 'disabled'});
  }

  const search = notebook.getByRole('textbox', {name: '搜索全部笔记'});
  await search.fill('cache invalidation');
  await expect(notebook.locator('.note-row')).toHaveCount(1);
  await expect(notebook.locator('.note-row')).toContainText('缓存失效调试');
  await notebook.getByRole('button', {name: '清空搜索'}).click();

  await notebook.getByRole('combobox', {name: '筛选网站'}).selectOption('docs.example.com');
  await expect(notebook.locator('.note-row')).toHaveCount(3);
  await notebook.getByRole('combobox', {name: '筛选类型'}).selectOption('range');
  await expect(notebook.locator('.note-row')).toHaveCount(1);
  await expect(notebook.locator('.note-row')).toContainText('移动端长按选文');
  await notebook.getByRole('button', {name: '清除筛选'}).click();

  await notebook.getByRole('button', {name: /缓存失效调试/}).click();
  await notebook.getByRole('button', {name: '编辑'}).click();
  await notebook.getByRole('textbox', {name: '笔记标题'}).fill('缓存一致性排查');
  await notebook.getByRole('textbox', {name: '笔记内容'}).fill('确认缓存键、失效事件与回源请求。');
  const tagInput = notebook.getByRole('textbox', {name: '添加标签'});
  await tagInput.fill('性能');
  await tagInput.press('Enter');
  await notebook.getByRole('button', {name: '新绿'}).click();
  await notebook.locator('.detail-actions').getByRole('button', {name: '完成'}).click();
  await expect.poll(async () => {
    const note = await storedNote(serviceWorker, 'note-cache');
    return {title: note?.title, comment: note?.comment, tags: note?.tags, style: note?.style};
  }).toEqual({
    title: '缓存一致性排查',
    comment: '确认缓存键、失效事件与回源请求。',
    tags: ['调试', '前端', '性能'],
    style: 'green',
  });

  await notebook.getByRole('button', {name: '收藏', exact: true}).click();
  await expect.poll(async () => {
    return (await storedNote(serviceWorker, 'note-cache'))?.favorite;
  }).toBe(true);
  await notebook.locator('.library-sidebar').getByRole('button', {name: /收藏/}).click();
  await expect(notebook.locator('.note-row')).toHaveCount(2);

  const mobileNotebook = await context.newPage();
  const mobileErrors = [];
  mobileNotebook.on('pageerror', error => mobileErrors.push(error.message));
  await mobileNotebook.setViewportSize({width: 390, height: 844});
  await mobileNotebook.goto(`chrome-extension://${extensionId}/main.html`);
  await expect(mobileNotebook.locator('.detail-pane')).toBeHidden();
  await mobileNotebook.getByRole('button', {name: /缓存一致性排查/}).click();
  await expect(mobileNotebook.getByRole('region', {name: '笔记详情'})).toBeVisible();
  if (process.env.LIBERNOTE_NOTEBOOK_MOBILE_CAPTURE) {
    await mobileNotebook.screenshot({path: process.env.LIBERNOTE_NOTEBOOK_MOBILE_CAPTURE, animations: 'disabled'});
  }
  await mobileNotebook.getByRole('button', {name: '返回笔记列表'}).click();
  await expect(mobileNotebook.locator('.detail-pane')).toBeHidden();
  await mobileNotebook.locator('.mobile-bottom-nav').getByRole('button', {name: '收藏'}).click();
  await expect(mobileNotebook.locator('.note-row')).toHaveCount(2);

  expect(pageErrors).toEqual([]);
  expect(mobileErrors).toEqual([]);
});

test('reviews Agent sessions and anchors an approved exact quotation', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.set({
    'ln:agent:capture-sessions': {
      'session-1': {
        sessionId: 'session-1', topic: 'Native selection research', allowedSources: ['127.0.0.1'],
        maxNotes: 2, status: 'pending', createdAt: '2026-08-11T00:00:00.000Z', updatedAt: '2026-08-11T00:00:00.000Z',
      },
    },
    'ln:agent:capture-drafts': {
      'draft-1': {
        draftId: 'draft-1', sessionId: 'session-1', url: 'http://127.0.0.1/',
        quote: 'Selectable text for a native long press.', contextBefore: '', contextAfter: '',
        comment: '<p>Agent evidence</p>', tags: ['agent'], status: 'draft',
        createdAt: '2026-08-11T00:01:00.000Z', updatedAt: '2026-08-11T00:01:00.000Z',
      },
    },
  }, resolve)));

  const notebook = await context.newPage();
  await notebook.goto(`chrome-extension://${extensionId}/main.html#/agent`);
  await expect(notebook.getByRole('dialog', {name: 'Agent 工作台'})).toBeVisible();
  await notebook.locator('.agent-card').getByRole('button', {name: '批准'}).click();
  await notebook.locator('.agent-draft').getByRole('button', {name: '批准'}).click();
  await expect.poll(() => serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get([
    'ln:agent:capture-sessions', 'ln:agent:capture-drafts',
  ], resolve)))).toMatchObject({
    'ln:agent:capture-sessions': {'session-1': {status: 'approved'}},
    'ln:agent:capture-drafts': {'draft-1': {status: 'approved'}},
  });

  const sourcePage = await context.newPage();
  await sourcePage.goto(baseUrl);
  const response = await serviceWorker.evaluate(async ({baseUrl}) => {
    const [tab] = await chrome.tabs.query({url: `${baseUrl}/*`});
    return chrome.tabs.sendMessage(tab.id, {
      msg: 'agent-capture',
      params: {
        url: baseUrl,
        quote: 'Selectable text for a native long press.',
        contextBefore: '',
        contextAfter: '',
        comment: '<p>Agent evidence</p>',
        tags: ['agent'],
      },
    });
  }, {baseUrl});
  expect(response.ok).toBe(true);
  await expect.poll(async () => {
    const notes = await storedNotes(serviceWorker);
    return notes.find(note => note.ref?.noteId === response.ref.noteId || note.noteid === response.ref.noteId);
  }).toMatchObject({
    type: 'range', text: 'Selectable text for a native long press.', comment: '<p>Agent evidence</p>',
    tags: ['agent'], mountState: 'mounted', rangeAnchor: {version: 2},
  });
  await notebook.close();
  await sourcePage.close();
});

test('automatically annotates final Agent citations with conclusion impact notes', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const notebook = await context.newPage();
  await notebook.goto(`chrome-extension://${extensionId}/main.html#/agent`);
  const agentAction = (method, params) => notebook.evaluate(({method, params}) => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({msg:'agent-action', params:{method, params}}, response => {
      if(chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else if(!response?.ok) reject(new Error(response?.error ?? 'Agent action failed'));
      else resolve(response.result);
    });
  }), {method, params});

  const session = await agentAction('start_capture_session', {
    topic:'Automatic citation evidence', allowedSources:[baseUrl], maxNotes:2,
    mode:'auto_citations', targetSetStrategy:'task', requestId:'e2e-auto-session',
  });
  await notebook.reload();
  const sessionCard = notebook.locator('.agent-card').filter({hasText:'Automatic citation evidence'});
  await expect(sessionCard).toContainText('新增笔记自动允许');

  const active = await agentAction('get_capture_session', {sessionId:session.sessionId});
  expect(active.session).toMatchObject({status:'active', authorization:'automatic'});
  const result = await agentAction('capture_citations', {
    sessionId:session.sessionId, requestId:'e2e-auto-capture', citations:[
      {
        citationKey:'final-source-1', url:baseUrl, claim:'Native selection remains available.',
        impactMarkdown:'This evidence supports the conclusion that LiberNote preserves the page’s native selection behavior.',
        target:{type:'auto', quote:'Selectable text for a native long press.'},
      },
      {
        citationKey:'final-source-2', url:baseUrl, claim:'Visual components can be preserved as evidence.',
        impactMarkdown:'This visual component broadens the conclusion beyond plain text evidence.',
        target:{
          type:'auto', quote:'A quotation that is not present on the page.',
          elementHint:{selector:'[data-testid="dynamic-card"]', tagName:'article', attributes:{'data-testid':'dynamic-card'}},
        },
      },
    ],
  });
  expect(result.results[0]).toMatchObject({status:'committed', targetType:'range', noteRef:{siteKey:'127.0.0.1'}});
  expect(result.results[1]).toMatchObject({status:'committed', targetType:'element', noteRef:{siteKey:'127.0.0.1'}});

  const sourcePage = context.pages().find(page => page.url() === baseUrl || page.url() === `${baseUrl}/`);
  expect(sourcePage).toBeTruthy();
  const interactLayer = sourcePage.locator('#libernote-interact-layer');
  await expect(interactLayer.locator('.libernote-mount-count')).toHaveText('2/2');
  await expect.poll(async () => {
    const note = (await storedNotes(serviceWorker)).find(item => item.noteid === result.results[0].noteRef.noteId);
    return note && {type:note.type, comment:note.comment, tags:note.tags, agentSource:note.agentSource};
  }).toMatchObject({
    type:'range', tags:['agent-citation'],
    comment:expect.stringContaining('preserves the page'),
    agentSource:{kind:'citation', citationKey:'final-source-1', claim:'Native selection remains available.'},
  });
  await expect.poll(async () => {
    const note = (await storedNotes(serviceWorker)).find(item => item.noteid === result.results[1].noteRef.noteId);
    return note && {type:note.type, tags:note.tags, anchor:note.anchor, agentSource:note.agentSource};
  }).toMatchObject({
    type:'element', tags:['agent-citation'], anchor:{attributes:{'data-testid':'dynamic-card'}},
    agentSource:{kind:'citation', citationKey:'final-source-2'},
  });
  await expect.poll(() => serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, values => {
    resolve(Object.values(values).find(value => value?.name?.startsWith('Agent · Automatic citation evidence'))?.name ?? null);
  })))).toContain('Agent · Automatic citation evidence');
});

test('expands the page rail and opens the unmounted notebook filter', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  await serviceWorker.evaluate(({origin}) => new Promise(resolve => chrome.storage.local.set({
    hostnamelist: ['127.0.0.1'],
    '127.0.0.1': {pathnamelist: ['/']},
    '127.0.0.1/': {notelist: ['mount-ok', 'mount-missing']},
    'mount-ok': {
      type: 'element',
      noteid: 'mount-ok',
      hostname: '127.0.0.1',
      pathname: '/',
      anchor: {
        version: 2,
        page: {origin, pathname: '/', route: '/'},
        tagName: 'h1',
        id: 'title',
        attributes: {},
        classes: [],
        text: 'LiberNote fixture',
        cssPath: '#title',
        context: {prefix: '', suffix: 'A single heading element wrapping across several lines for selection'},
        ancestors: [],
        siblings: {previous: null, next: null},
      },
      style: 'blue',
      comment: '',
      title: '正常笔记',
      mountState: 'mounted',
      createdAt: '2026-08-09T00:00:00.000Z',
      updatedAt: '2026-08-09T00:00:00.000Z',
    },
    'mount-missing': {
      type: 'element',
      noteid: 'mount-missing',
      hostname: '127.0.0.1',
      pathname: '/',
      anchor: {
        version: 2,
        page: {origin, pathname: '/', route: '/'},
        tagName: 'p',
        id: 'missing-target',
        attributes: {},
        classes: [],
        text: 'Missing target',
        cssPath: '#missing-target',
        context: {prefix: '', suffix: ''},
        ancestors: [],
        siblings: {previous: null, next: null},
      },
      style: 'default',
      comment: '',
      title: '失效笔记',
      mountState: 'missing',
      mountReason: 'no-confident-match',
      createdAt: '2026-08-09T00:00:00.000Z',
      updatedAt: '2026-08-09T00:00:00.000Z',
    },
  }, resolve)), {origin});

  const page = await context.newPage();
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');
  const indicator = interactLayer.locator('.libernote-mount-indicator');
  const indicatorButton = interactLayer.locator('.libernote-editor-bottom-middle > .libernote-button:has(.libernote-mount-summary)');
  const railTrigger = interactLayer.locator('.libernote-note-rail-trigger');

  await expect(indicator).toHaveClass(/libernote-mount-indicator-yellow/);
  await expect(indicatorButton.locator('.libernote-mount-count')).toBeVisible();
  await expect(indicatorButton.locator('.libernote-mount-count')).toHaveText('1/2');
  await expect(indicatorButton).toHaveAttribute('aria-label', /已挂载 1 条，共 2 条/);
  await expect(railTrigger).toHaveAttribute('aria-expanded', 'false');

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  await expect(indicator).toHaveClass(/libernote-mount-indicator-yellow/);

  await railTrigger.click();
  const noteRail = interactLayer.locator('.libernote-note-rail');
  await expect(railTrigger).toHaveAttribute('aria-expanded', 'true');
  await expect(noteRail).toHaveClass(/libernote-note-rail-expanded/);
  await expect(noteRail.locator('.libernote-note-rail-toggle')).toHaveCount(0);
  await expect(noteRail.getByText('笔记', {exact:true})).toHaveCount(0);
  await expect(noteRail.getByText('点击色点跳转', {exact:true})).toHaveCount(0);
  await expect(noteRail.getByRole('button', {name:'还原轨道比例尺'})).toBeVisible();
  await expect(noteRail.locator('.libernote-note-rail-marker')).toHaveCount(1);

  const [notebook] = await Promise.all([
    context.waitForEvent('page'),
    noteRail.getByRole('button', {name:'1 条未挂载'}).click(),
  ]);
  await notebook.waitForLoadState();

  await expect(notebook).toHaveURL(/mount=unmounted/);
  await expect(notebook.locator('.note-row')).toHaveCount(1);
  await expect(notebook.locator('.note-row')).toContainText('失效笔记');
  await expect(notebook.locator('.mount-warning')).toHaveCount(1);
  await expect(notebook.locator('.mount-warning-banner')).toBeVisible();
});

test('uses the page rail to jump and previews note text without selection mode', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  const notes = {
    'rail-top': {
      type:'element', noteid:'rail-top', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      anchor:storedElementAnchor({origin, tagName:'h1', id:'title', text:'LiberNote fixture', cssPath:'#title', context:{prefix:'', suffix:'A single heading element wrapping across several lines for selection'}}),
      style:'blue', comment:'<p>页面开头的说明笔记</p>', title:'', tags:[], favorite:false,
      createdAt:'2026-08-09T00:00:00.000Z', updatedAt:'2026-08-09T00:00:00.000Z',
    },
    'rail-dense-a': {
      type:'element', noteid:'rail-dense-a', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      anchor:storedElementAnchor({origin, testId:'resizing-card', text:'Late layout card', cssPath:'[data-testid="resizing-card"]'}),
      style:'yellow', comment:'<p>密集区域的第一条笔记</p>', title:'', tags:[], favorite:false,
      createdAt:'2026-08-09T00:00:00.500Z', updatedAt:'2026-08-09T00:00:00.500Z',
    },
    'rail-dense-b': {
      type:'element', noteid:'rail-dense-b', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      anchor:storedElementAnchor({origin, testId:'interactive-card', text:'Show saved details Interactive snapshot content', cssPath:'[data-testid="interactive-card"]'}),
      style:'red', comment:'<p>密集区域的第二条笔记</p>', title:'', tags:[], favorite:false,
      createdAt:'2026-08-09T00:00:00.750Z', updatedAt:'2026-08-09T00:00:00.750Z',
    },
    'rail-lower': {
      type:'element', noteid:'rail-lower', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      anchor:storedElementAnchor({origin, testId:'positioning-card', text:'Positioned card', cssPath:'[data-testid="positioning-card"]'}),
      style:'green', comment:'<p>检查复杂布局下的定位结果。</p>', title:'', tags:[], favorite:false,
      createdAt:'2026-08-09T00:00:01.000Z', updatedAt:'2026-08-09T00:00:01.000Z',
    },
    'rail-lower-two': {
      type:'element', noteid:'rail-lower-two', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      anchor:storedElementAnchor({origin, testId:'scaled-card', text:'Scaled card', cssPath:'[data-testid="scaled-card"]'}),
      style:'blue', comment:'<p>页面下方的第二条聚合笔记。</p>', title:'', tags:[], favorite:false,
      createdAt:'2026-08-09T00:00:01.200Z', updatedAt:'2026-08-09T00:00:01.200Z',
    },
  };
  await serviceWorker.evaluate(async notesToStore => {
    await new Promise(resolve => chrome.storage.local.clear(resolve));
    await new Promise(resolve => chrome.storage.local.set({
      hostnamelist:['127.0.0.1'],
      '127.0.0.1':{pathnamelist:['/']},
      '127.0.0.1/':{notelist:Object.keys(notesToStore)},
      ...notesToStore,
    }, resolve));
  }, notes);

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.setViewportSize({width:900, height:500});
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');
  const toolbar = interactLayer.locator('.libernote-editor-bottom-middle');
  const mountButton = toolbar.locator('.libernote-button:has(.libernote-mount-summary)');
  const railButton = interactLayer.locator('.libernote-note-rail-trigger');
  const liquidSurface = interactLayer.locator('.libernote-editor-liquid-surface');
  await expect(mountButton).toHaveCount(1);
  expect(await mountButton.evaluate(button => button === button.parentElement.lastElementChild)).toBe(true);
  await expect(mountButton.locator('.libernote-mount-count')).toHaveText('5/5');
  await expect(liquidSurface).toHaveAttribute('data-rail-trigger-model', 'toolbar-edge-liquid-tab');
  if(process.env.LIBERNOTE_RAIL_COLLAPSED_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_RAIL_COLLAPSED_CAPTURE, animations:'disabled'});
  }
  await railButton.click();

  const rail = interactLayer.locator('.libernote-note-rail-expanded');
  await expect(rail.locator('.libernote-note-rail-marker')).toHaveCount(5);
  await expect.poll(async () => {
    const [railBox, railButtonBox] = await Promise.all([rail.boundingBox(), railButton.boundingBox()]);
    return Math.abs((railBox.x + railBox.width / 2) - (railButtonBox.x + railButtonBox.width / 2));
  }).toBeLessThan(2);
  const track = rail.locator('.libernote-note-rail-track');
  const viewportWindow = rail.locator('.libernote-note-rail-viewport');
  const resetScaleButton = rail.getByRole('button', {name:'还原轨道比例尺'});
  const zoomInButton = rail.getByRole('button', {name:'放大轨道比例尺'});
  const hoverPreview = interactLayer.locator('.libernote-desktop-note-preview');
  const firstPreviewEntrySamples = page.evaluate(() => new Promise(resolve => {
    const samples = [];
    const deadline = performance.now() + 1200;
    let capturedFrames = 0;
    const sample = () => {
      const preview = document.querySelector('#libernote-interact-layer .libernote-desktop-note-preview');
      if(preview){
        const style = getComputedStyle(preview);
        const rect = preview.getBoundingClientRect();
        samples.push({
          top:Number.parseFloat(style.top),
          rectTop:rect.top,
          animationName:style.animationName,
        });
        capturedFrames += 1;
      }
      if((capturedFrames === 0 && performance.now() < deadline) || (capturedFrames > 0 && capturedFrames < 28)){
        requestAnimationFrame(sample);
      }else resolve(samples);
    };
    requestAnimationFrame(sample);
  }));
  await page.locator('[data-testid="resizing-card"]').hover();
  await expect(hoverPreview).toContainText('密集区域的第一条笔记');
  const previewEntrySamples = await firstPreviewEntrySamples;
  expect(previewEntrySamples.length).toBeGreaterThan(2);
  expect(new Set(previewEntrySamples.map(sample => sample.animationName))).toEqual(new Set(['libernote-preview-in']));
  expect(Math.max(...previewEntrySamples.map(sample => sample.top)) - Math.min(...previewEntrySamples.map(sample => sample.top))).toBeLessThanOrEqual(1);
  const firstTransientPreview = hoverPreview.filter({hasText:'密集区域的第一条笔记'});
  const switchTarget = page.locator('[data-testid="interactive-card"]');
  const firstAppearanceId = await firstTransientPreview.getAttribute('data-preview-appearance-id');
  await switchTarget.hover();
  await expect(firstTransientPreview).toHaveAttribute('data-preview-phase', 'exiting');
  const switchingPreview = hoverPreview.filter({hasText:'密集区域的第二条笔记'});
  expect(await switchingPreview.count()).toBe(1);
  await expect(switchingPreview).toHaveAttribute('data-preview-phase', 'visible');
  await expect(switchingPreview).toHaveCSS('animation-name', 'libernote-preview-in');
  const previewMotion = await switchingPreview.evaluate(element => {
    const animation = element.getAnimations().find(item => item.animationName === 'libernote-preview-in');
    const frames = animation.effect.getKeyframes().map(frame => {
      const matrix = new DOMMatrix(frame.transform === 'none' ? undefined : frame.transform);
      return {
        x:matrix.e,
        y:matrix.f,
        scaleX:matrix.a,
        scaleY:matrix.d,
        clipPath:frame.clipPath ?? 'none',
      };
    });
    return {duration:animation.effect.getTiming().duration, frames};
  });
  expect(previewMotion.duration).toBe(360);
  expect(previewMotion.frames).toHaveLength(5);
  expect(Math.max(...previewMotion.frames.map(frame => Math.abs(frame.x)))).toBeLessThanOrEqual(.1);
  expect(Math.max(...previewMotion.frames.map(frame => Math.abs(frame.y)))).toBeLessThanOrEqual(.4);
  expect(previewMotion.frames.every(frame => frame.clipPath === 'none')).toBe(true);
  expect(previewMotion.frames[0].scaleY).toBeLessThan(.93);
  expect(Math.max(...previewMotion.frames.map(frame => frame.scaleY))).toBeGreaterThan(1.015);
  expect(await switchingPreview.getAttribute('data-preview-appearance-id')).not.toBe(firstAppearanceId);
  const exitBoxBeforeScroll = await firstTransientPreview.boundingBox();
  await page.evaluate(() => window.scrollBy({top:40, behavior:'auto'}));
  await page.waitForTimeout(40);
  const exitBoxAfterScroll = await firstTransientPreview.boundingBox();
  expect(Math.abs(exitBoxAfterScroll.y - exitBoxBeforeScroll.y)).toBeLessThan(1);
  await page.evaluate(() => window.scrollTo({top:0, behavior:'auto'}));
  await page.waitForTimeout(220);
  const nextPreviewTarget = switchTarget;
  const nextPreviewTargetBox = await nextPreviewTarget.boundingBox();
  for(let step = 0; step < 30; step++){
    await page.mouse.move(
      nextPreviewTargetBox.x + 28 + (step % 5) * 12,
      nextPreviewTargetBox.y + 20 + (step % 3) * 8,
    );
    await page.waitForTimeout(20);
  }
  expect(await hoverPreview.getAttribute('data-preview-phase')).toBe('visible');
  expect(await hoverPreview.textContent()).toContain('密集区域的第二条笔记');
  await expect(hoverPreview).toHaveCSS('animation-name', 'libernote-preview-in');
  const [adaptiveDesktopPreviewBox, adaptiveDesktopTargetBox] = await Promise.all([
    hoverPreview.boundingBox(),
    page.locator('[data-testid="interactive-card"]').boundingBox(),
  ]);
  expect(boxOverlapArea(adaptiveDesktopPreviewBox, adaptiveDesktopTargetBox)).toBe(0);
  expect(adaptiveDesktopPreviewBox.x).toBeGreaterThanOrEqual(12);
  expect(adaptiveDesktopPreviewBox.y).toBeGreaterThanOrEqual(12);
  expect(adaptiveDesktopPreviewBox.x + adaptiveDesktopPreviewBox.width).toBeLessThanOrEqual(818);
  expect(adaptiveDesktopPreviewBox.y + adaptiveDesktopPreviewBox.height).toBeLessThanOrEqual(488);
  if(process.env.LIBERNOTE_ADAPTIVE_PREVIEW_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_ADAPTIVE_PREVIEW_CAPTURE, animations:'disabled'});
  }

  const earlyLowerMarker = rail.getByRole('button', {name:/检查复杂布局下的定位结果/});
  await earlyLowerMarker.click();
  const lowerPinnedPreview = hoverPreview.filter({hasText:'检查复杂布局下的定位结果。'});
  await expect(lowerPinnedPreview).toBeVisible();
  await expect.poll(async () => {
    const before = await page.evaluate(() => window.scrollY);
    await page.waitForTimeout(100);
    const after = await page.evaluate(() => window.scrollY);
    return Math.abs(after - before);
  }).toBeLessThan(.5);
  const pinButton = lowerPinnedPreview.getByRole('button', {name:'固定笔记预览'});
  await pinButton.click();
  await expect(lowerPinnedPreview).toHaveAttribute('data-preview-pinned', 'true');
  const pinnedTarget = page.locator('[data-testid="positioning-card"]');
  await page.evaluate(() => window.scrollBy({top:60, behavior:'auto'}));
  await expect.poll(async () => {
    const [previewBox, targetBox] = await Promise.all([lowerPinnedPreview.boundingBox(), pinnedTarget.boundingBox()]);
    return Math.max(
      boxOverlapArea(previewBox, targetBox),
      Math.max(0, 12 - previewBox.x),
      Math.max(0, 12 - previewBox.y),
      Math.max(0, previewBox.x + previewBox.width - 818),
      Math.max(0, previewBox.y + previewBox.height - 488),
    );
  }).toBe(0);
  await page.evaluate(() => window.scrollTo({top:document.documentElement.scrollHeight, behavior:'auto'}));
  await expect.poll(async () => Math.abs((await lowerPinnedPreview.boundingBox()).y - 12)).toBeLessThan(2);
  if(process.env.LIBERNOTE_PINNED_STACK_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_PINNED_STACK_CAPTURE, animations:'disabled'});
  }
  await page.evaluate(() => window.scrollTo({top:0, behavior:'auto'}));
  await expect.poll(async () => {
    const box = await lowerPinnedPreview.boundingBox();
    return Math.abs(box.y + box.height - (await page.evaluate(() => window.innerHeight)) + 12);
  }).toBeLessThan(2);
  await page.locator('[data-testid="resizing-card"]').hover();
  await page.waitForTimeout(500);
  await expect(hoverPreview).toHaveCount(2);
  const densePinnedPreview = hoverPreview.filter({hasText:'密集区域的第一条笔记'});
  await densePinnedPreview.getByRole('button', {name:'固定笔记预览'}).click();
  await expect(interactLayer.locator('.libernote-desktop-note-preview[data-preview-pinned="true"]')).toHaveCount(2);
  if(process.env.LIBERNOTE_MULTI_PINNED_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_MULTI_PINNED_CAPTURE, animations:'disabled'});
  }
  await rail.getByRole('button', {name:/页面开头的说明笔记/}).click();
  await expect(hoverPreview).toHaveCount(3);
  await expect(hoverPreview.filter({hasText:'页面开头的说明笔记'})).toBeVisible();
  const lowerPinnedBox = await lowerPinnedPreview.boundingBox();
  await lowerPinnedPreview.getByRole('button', {name:'取消固定笔记预览'}).click();
  await expect(lowerPinnedPreview).toHaveAttribute('data-preview-phase', 'exiting');
  const lowerPinnedExitBox = await lowerPinnedPreview.boundingBox();
  expect(lowerPinnedExitBox).not.toBeNull();
  expect(Math.abs(lowerPinnedExitBox.y - lowerPinnedBox.y)).toBeLessThan(1);
  await expect(lowerPinnedPreview).toHaveCount(0);
  await hoverPreview.filter({hasText:'页面开头的说明笔记'}).getByRole('button', {name:'关闭笔记预览'}).click();
  await expect(hoverPreview).toHaveCount(1);

  await page.evaluate(() => window.scrollTo({top:document.documentElement.scrollHeight, behavior:'auto'}));
  await densePinnedPreview.getByRole('button', {name:'定位到笔记元素'}).click();
  await expect.poll(async () => {
    const box = await page.locator('[data-testid="resizing-card"]').boundingBox();
    const viewportHeight = await page.evaluate(() => window.innerHeight);
    return box.y + box.height > 0 && box.y < viewportHeight;
  }).toBe(true);
  await expect(densePinnedPreview).toHaveAttribute('data-preview-pinned', 'true');
  await expect.poll(async () => {
    const before = await page.evaluate(() => window.scrollY);
    await page.waitForTimeout(100);
    const after = await page.evaluate(() => window.scrollY);
    return Math.abs(after - before);
  }).toBeLessThan(.5);

  await page.evaluate(() => window.scrollTo({top:0, behavior:'auto'}));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect.poll(async () => {
    const before = await densePinnedPreview.boundingBox();
    await page.waitForTimeout(100);
    const after = await densePinnedPreview.boundingBox();
    return Math.max(Math.abs(after.x - before.x), Math.abs(after.y - before.y));
  }).toBeLessThan(.5);
  await page.locator('[data-testid="resizing-card"]').hover();
  await expect(hoverPreview).toContainText('密集区域的第一条笔记');
  const previewHeader = hoverPreview.locator('header');
  const headerBox = await previewHeader.boundingBox();
  await page.mouse.move(headerBox.x + 120, headerBox.y + headerBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(40, 30, {steps:5});
  await expect(hoverPreview).toHaveAttribute('data-preview-detached', 'true');
  const dragFocusRing = interactLayer.locator('.libernote-note-focus-ring');
  await expect(dragFocusRing).not.toHaveCount(0);
  await expect.poll(async () => {
    const [ringBox, targetBox] = await Promise.all([
      dragFocusRing.first().boundingBox(),
      page.locator('[data-testid="resizing-card"]').boundingBox(),
    ]);
    return Math.max(
      Math.abs(ringBox.x - targetBox.x),
      Math.abs(ringBox.y - targetBox.y),
      Math.abs(ringBox.width - targetBox.width),
      Math.abs(ringBox.height - targetBox.height),
    );
  }).toBeLessThan(4);
  if(process.env.LIBERNOTE_DETACHED_PREVIEW_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_DETACHED_PREVIEW_CAPTURE, animations:'disabled'});
  }
  await page.mouse.up();
  await expect(hoverPreview).toHaveAttribute('data-preview-pinned', 'true');
  await expect(hoverPreview).toHaveAttribute('data-preview-detached', 'true');
  const detachedBox = await hoverPreview.boundingBox();
  await earlyLowerMarker.click();
  await expect.poll(async () => {
    const box = await densePinnedPreview.boundingBox();
    return Math.max(Math.abs(box.x - detachedBox.x), Math.abs(box.y - detachedBox.y));
  }).toBeLessThanOrEqual(1);
  await expect.poll(async () => {
    const before = await page.evaluate(() => window.scrollY);
    await page.waitForTimeout(100);
    const after = await page.evaluate(() => window.scrollY);
    return Math.abs(after - before);
  }).toBeLessThan(.5);
  await expect(densePinnedPreview).toContainText('密集区域的第一条笔记');
  await hoverPreview.filter({hasText:'检查复杂布局下的定位结果。'}).getByRole('button', {name:'关闭笔记预览'}).click();
  await expect(hoverPreview).toHaveCount(1);

  await page.evaluate(() => window.scrollTo({top:0, behavior:'auto'}));
  const [detachedPreviewBox, detachedHeaderBox, snapTargetBox] = await Promise.all([
    densePinnedPreview.boundingBox(),
    densePinnedPreview.locator('header').boundingBox(),
    page.locator('[data-testid="resizing-card"]').boundingBox(),
  ]);
  const pointerOffset = {
    x:120,
    y:detachedHeaderBox.height / 2,
  };
  const snapLeft = snapTargetBox.x + snapTargetBox.width - 40;
  const snapTop = snapTargetBox.y;
  await page.mouse.move(detachedHeaderBox.x + pointerOffset.x, detachedHeaderBox.y + pointerOffset.y);
  await page.mouse.down();
  await page.mouse.move(
    detachedHeaderBox.x + pointerOffset.x + snapLeft - detachedPreviewBox.x,
    detachedHeaderBox.y + pointerOffset.y + snapTop - detachedPreviewBox.y,
    {steps:8},
  );
  await expect(interactLayer.locator('.libernote-note-focus-ring')).not.toHaveCount(0);
  await page.mouse.up();
  await expect(densePinnedPreview).toHaveAttribute('data-preview-pinned', 'false');
  await expect(densePinnedPreview).toHaveAttribute('data-preview-detached', 'false');
  if(process.env.LIBERNOTE_SNAPPED_PREVIEW_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_SNAPPED_PREVIEW_CAPTURE, animations:'disabled'});
  }
  if(await densePinnedPreview.count()){
    await densePinnedPreview.getByRole('button', {name:'关闭笔记预览'}).evaluate(button => button.click()).catch(() => {});
  }
  await expect(hoverPreview).toHaveCount(0);
  await page.evaluate(() => window.scrollTo({top:0, behavior:'auto'}));
  await expect(zoomInButton).toBeVisible();
  await expect(rail.locator('header button')).toHaveCount(3);
  await expect(rail.locator('header button span')).toHaveCount(0);
  await expect.poll(async () => {
    const [triggerZIndex, railZIndex] = await Promise.all([
      railButton.evaluate(element => Number(getComputedStyle(element).zIndex)),
      rail.evaluate(element => Number(getComputedStyle(element).zIndex)),
    ]);
    return triggerZIndex > railZIndex;
  }).toBe(true);
  await expect(viewportWindow).toBeVisible();
  const viewportBoxAtFullScale = await viewportWindow.boundingBox();
  const topMarker = rail.getByRole('button', {name:/页面开头的说明笔记/});
  await expect.poll(async () => {
    const alignedElements = [rail, railButton, track, viewportWindow, resetScaleButton, topMarker];
    const boxes = await Promise.all(alignedElements.map(element => element.boundingBox()));
    const centers = boxes.map(box => box.x + box.width / 2);
    return Math.max(...centers) - Math.min(...centers);
  }).toBeLessThanOrEqual(1);
  await expect.poll(async () => {
    const [viewportBox, markerBox] = await Promise.all([viewportWindow.boundingBox(), topMarker.boundingBox()]);
    const markerCenter = {x:markerBox.x + markerBox.width / 2, y:markerBox.y + markerBox.height / 2};
    return markerCenter.x >= viewportBox.x
      && markerCenter.x <= viewportBox.x + viewportBox.width
      && markerCenter.y >= viewportBox.y
      && markerCenter.y <= viewportBox.y + viewportBox.height;
  }).toBe(true);
  await expect(track).toHaveAttribute('data-scale-magnification', '1.000');
  await expect(resetScaleButton).toBeDisabled();
  const zoomOutButton = rail.getByRole('button', {name:'缩小轨道比例尺'});
  const lowerMarker = rail.getByRole('button', {name:/检查复杂布局下的定位结果/});
  const denseMarkerA = rail.getByRole('button', {name:/密集区域的第一条笔记/});
  const denseMarkerB = rail.getByRole('button', {name:/密集区域的第二条笔记/});
  const markerGap = async () => {
    const [markerABox, markerBBox] = await Promise.all([denseMarkerA.boundingBox(), denseMarkerB.boundingBox()]);
    return Math.abs((markerBBox.y + markerBBox.height / 2) - (markerABox.y + markerABox.height / 2));
  };
  const representedRailNoteCount = () => rail.locator('[data-note-count]').evaluateAll(items => (
    items.reduce((sum, item) => sum + Number(item.dataset.noteCount || 0), 0)
  ));
  const markerGapAtFullScale = await markerGap();
  await zoomInButton.click();
  await expect(track).toHaveAttribute('data-scale-magnification', '1.414');
  await expect.poll(representedRailNoteCount).toBe(5);
  await expect(rail.locator('.libernote-note-rail-lens')).toHaveCount(0);
  await expect(resetScaleButton).toHaveText('');
  await expect.poll(markerGap).toBeGreaterThan(markerGapAtFullScale + 2);
  const markerGapAtFirstZoom = await markerGap();
  await zoomInButton.click();
  await expect(track).toHaveAttribute('data-scale-magnification', '2.000');
  await expect.poll(representedRailNoteCount).toBe(5);
  const bottomOverflowCluster = rail.locator('.libernote-note-rail-cluster[data-rail-visibility="after"]');
  await expect(bottomOverflowCluster).toHaveAttribute('data-note-count', '2');
  await expect(resetScaleButton).toHaveText('');
  await expect.poll(markerGap).toBeGreaterThan(markerGapAtFirstZoom + 2);
  await zoomOutButton.click();
  await expect(track).toHaveAttribute('data-scale-magnification', '1.414');
  await zoomOutButton.click();
  await expect(track).toHaveAttribute('data-scale-magnification', '1.000');
  await expect(resetScaleButton).toBeDisabled();
  const trackBox = await track.boundingBox();
  await page.mouse.move(trackBox.x + trackBox.width / 2, trackBox.y + trackBox.height / 2);
  await page.mouse.wheel(0, -100);
  await expect(track).toHaveAttribute('data-scale-magnification', '1.414');
  await expect.poll(representedRailNoteCount).toBe(5);
  await expect(resetScaleButton).toBeEnabled();
  await expect.poll(async () => Math.abs((await viewportWindow.boundingBox()).height - viewportBoxAtFullScale.height)).toBeGreaterThan(2);
  if(process.env.LIBERNOTE_RAIL_ZOOM_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_RAIL_ZOOM_CAPTURE, animations:'disabled'});
  }
  const pageScrollBeforeRailWheel = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 100);
  await expect(track).toHaveAttribute('data-scale-magnification', '1.000');
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageScrollBeforeRailWheel);
  await page.mouse.wheel(0, -100);
  await expect(track).toHaveAttribute('data-scale-magnification', '1.414');
  const windowStartBeforeEmptyClick = await track.getAttribute('data-document-start');
  await page.mouse.click(trackBox.x + trackBox.width / 2, trackBox.y + trackBox.height * .78);
  await expect(track).toHaveAttribute('data-document-start', windowStartBeforeEmptyClick);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageScrollBeforeRailWheel);
  if(process.env.LIBERNOTE_RAIL_FOCUS_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_RAIL_FOCUS_CAPTURE, animations:'disabled'});
  }
  await track.focus();
  await page.keyboard.press('+');
  await expect(track).toHaveAttribute('data-scale-magnification', '2.000');
  await page.evaluate(() => window.scrollTo({top:(document.documentElement.scrollHeight - window.innerHeight) * .45, behavior:'auto'}));
  await expect.poll(async () => Number(await track.getAttribute('data-document-start'))).toBeGreaterThan(.05);
  await page.waitForTimeout(300);
  const [middleViewportBox, middleWindowStart] = await Promise.all([
    viewportWindow.boundingBox(),
    track.getAttribute('data-document-start').then(Number),
  ]);
  const middleCapsuleCenter = middleViewportBox.y + middleViewportBox.height / 2;
  await page.evaluate(() => window.scrollBy({top:120, behavior:'auto'}));
  await expect.poll(async () => Number(await track.getAttribute('data-document-start'))).toBeGreaterThan(middleWindowStart);
  await expect.poll(async () => {
    const box = await viewportWindow.boundingBox();
    return Math.abs(box.y + box.height / 2 - middleCapsuleCenter);
  }).toBeLessThan(3);
  if(process.env.LIBERNOTE_RAIL_GLOBAL_FOLLOW_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_RAIL_GLOBAL_FOLLOW_CAPTURE, animations:'disabled'});
  }
  await page.evaluate(() => window.scrollTo({top:document.documentElement.scrollHeight, behavior:'auto'}));
  await expect.poll(() => track.getAttribute('data-document-end')).toBe('1.0000');
  await expect.poll(async () => {
    const box = await viewportWindow.boundingBox();
    return box.y + box.height / 2;
  }).toBeGreaterThan(middleCapsuleCenter + 8);
  await page.evaluate(() => window.scrollTo({top:0, behavior:'auto'}));
  await expect.poll(() => track.getAttribute('data-document-start')).toBe('0.0000');
  await page.keyboard.press('0');
  await expect(track).toHaveAttribute('data-scale-magnification', '1.000');
  await page.keyboard.press('+');
  await expect(track).toHaveAttribute('data-scale-magnification', '1.414');
  await railButton.click();
  await expect(railButton).toHaveAttribute('aria-expanded', 'false');
  await railButton.click();
  await expect(railButton).toHaveAttribute('aria-expanded', 'true');
  await expect(track).toHaveAttribute('data-scale-magnification', '1.414');
  await resetScaleButton.click();
  await expect(track).toHaveAttribute('data-scale-magnification', '1.000');
  if(process.env.LIBERNOTE_RAIL_REDUCED_MOTION_CAPTURE){
    await page.emulateMedia({reducedMotion:'reduce'});
    await zoomInButton.click();
    await expect(track).toHaveAttribute('data-scale-magnification', '1.414');
    await expect(interactLayer.locator('.libernote-note-rail-magnification')).toHaveText('1.4×');
    await page.screenshot({path:process.env.LIBERNOTE_RAIL_REDUCED_MOTION_CAPTURE, animations:'disabled'});
    await resetScaleButton.click();
    await page.emulateMedia({reducedMotion:'no-preference'});
  }
  if(process.env.LIBERNOTE_RAIL_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_RAIL_CAPTURE, animations:'disabled'});
  }
  const viewportStartBeforeJump = await viewportWindow.getAttribute('data-viewport-start');
  await lowerMarker.click();
  await expect(interactLayer.locator('.libernote-note-focus-ring')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await expect.poll(async () => {
    const before = await page.evaluate(() => window.scrollY);
    await page.waitForTimeout(100);
    const after = await page.evaluate(() => window.scrollY);
    return Math.abs(after - before);
  }).toBeLessThan(.5);
  await expect(page.locator('[data-testid="positioning-card"]')).toBeInViewport();
  await expect.poll(() => viewportWindow.getAttribute('data-viewport-start')).not.toBe(viewportStartBeforeJump);
  await expect.poll(async () => {
    const [viewportBox, markerBox] = await Promise.all([viewportWindow.boundingBox(), lowerMarker.boundingBox()]);
    const markerCenter = {x:markerBox.x + markerBox.width / 2, y:markerBox.y + markerBox.height / 2};
    return markerCenter.x >= viewportBox.x
      && markerCenter.x <= viewportBox.x + viewportBox.width
      && markerCenter.y >= viewportBox.y
      && markerCenter.y <= viewportBox.y + viewportBox.height;
  }).toBe(true);
  await expect.poll(async () => (await rail.boundingBox()).y).toBeLessThan(30);
  await expect.poll(async () => {
    const toolbarBox = await interactLayer.locator('.libernote-editor').boundingBox();
    return toolbarBox.y + toolbarBox.height;
  }).toBeLessThanOrEqual(500 - 17);
  const preview = interactLayer.locator('.libernote-desktop-note-preview');
  await expect(preview).toContainText('检查复杂布局下的定位结果。');
  await expect(preview).toHaveCSS('animation-name', 'libernote-preview-in');
  await expect(preview.getByRole('button', {name:'定位到笔记元素'})).toHaveCount(1);
  await expect(preview.getByRole('button', {name:'编辑'})).toHaveCount(0);
  if(process.env.LIBERNOTE_RAIL_SCROLLED_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_RAIL_SCROLLED_CAPTURE, animations:'disabled'});
  }
  await preview.getByRole('button', {name:'关闭笔记预览'}).click();
  await expect(preview).toHaveClass(/libernote-desktop-note-preview-closing/);
  await expect(preview).toHaveCSS('animation-name', 'libernote-preview-out');
  await expect(preview).toHaveCount(0);
  await page.locator('[data-testid="positioning-card"]').hover();
  await expect(preview).toContainText('检查复杂布局下的定位结果。');
  await expect(interactLayer.locator('.libernote-editor-buttons')).toHaveCount(0);

  await zoomInButton.click();
  await expect(track).toHaveAttribute('data-scale-magnification', '1.414');
  await page.evaluate(() => {
    history.pushState({}, '', '/rail-next');
    document.body.append(document.createElement('div'));
  });
  await expect(track).toHaveAttribute('data-scale-magnification', '1.000');
  await page.reload();
  await interactLayer.locator('.libernote-note-rail-trigger').click();
  await expect(rail.locator('.libernote-note-rail-track')).toHaveAttribute('data-scale-magnification', '1.000');
  expect(pageErrors).toEqual([]);
});

test('uses one dark liquid hover treatment across desktop toolbar controls', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.emulateMedia({colorScheme:'dark'});
  await page.goto(baseUrl);

  const interactLayer = page.locator('#libernote-interact-layer');
  const regularButton = interactLayer.getByRole('button', {name:'切换元素选择'});
  const noteSetButton = interactLayer.getByRole('button', {name:'笔记集：默认'});
  const restingPresentation = async button => button.evaluate(element => {
    const style = getComputedStyle(element);
    return {
      backgroundColor:style.backgroundColor,
      borderColor:style.borderColor,
      boxShadow:style.boxShadow,
      borderRadius:style.borderRadius,
    };
  });
  expect(await restingPresentation(noteSetButton)).toEqual(await restingPresentation(regularButton));
  const hoverPresentation = async button => {
    await button.hover();
    await page.waitForTimeout(260);
    return button.evaluate(element => {
      const style = getComputedStyle(element);
      return {
        backgroundColor:style.backgroundColor,
        borderRadius:style.borderRadius,
        boxShadow:style.boxShadow,
        transform:style.transform,
      };
    });
  };

  const regularHover = await hoverPresentation(regularButton);
  const noteSetHover = await hoverPresentation(noteSetButton);
  expect(noteSetHover).toEqual(regularHover);
  expect(noteSetHover.borderRadius).toBe('14px');
  expect(noteSetHover.backgroundColor).not.toBe('rgba(255, 255, 255, 0.82)');

  const noteSetBox = await noteSetButton.boundingBox();
  await page.mouse.move(noteSetBox.x + noteSetBox.width * .78, noteSetBox.y + noteSetBox.height * .24);
  await expect.poll(() => noteSetButton.getAttribute('data-ln-magnetic')).toBe('active');
  const magneticState = await noteSetButton.evaluate(element => {
    const number = name => Number.parseFloat(element.style.getPropertyValue(name));
    return {
      shellX:number('--ln-magnetic-x'),
      shellY:number('--ln-magnetic-y'),
      iconX:number('--ln-magnetic-icon-x'),
      lightX:number('--ln-magnetic-light-x'),
      lightY:number('--ln-magnetic-light-y'),
      lightOpacity:Number.parseFloat(getComputedStyle(element, '::after').opacity),
    };
  });
  expect(magneticState.shellX).toBeGreaterThan(.5);
  expect(magneticState.shellY).toBeLessThan(-.5);
  expect(magneticState.iconX).toBeGreaterThan(magneticState.shellX);
  expect(magneticState.lightX).toBeGreaterThan(70);
  expect(magneticState.lightY).toBeLessThan(35);
  expect(magneticState.lightOpacity).toBeGreaterThan(.5);
  await page.mouse.move(noteSetBox.x - 20, noteSetBox.y - 20);
  await expect.poll(() => noteSetButton.getAttribute('data-ln-magnetic')).toBe('idle');
  await expect.poll(() => noteSetButton.evaluate(element => element.style.getPropertyValue('--ln-magnetic-x'))).toBe('0px');

  const railButton = interactLayer.getByRole('button', {name:'展开笔记位置轨道'});
  await railButton.hover();
  await page.waitForTimeout(260);
  const railHover = await railButton.evaluate(element => {
    const buttonStyle = getComputedStyle(element);
    const handleStyle = getComputedStyle(element.querySelector('.libernote-note-rail-handle'));
    return {
      buttonBackground:buttonStyle.backgroundColor,
      buttonRadius:buttonStyle.borderRadius,
      buttonShadow:buttonStyle.boxShadow,
      handleBackground:handleStyle.backgroundImage,
      handleRadius:handleStyle.borderRadius,
      handleTransform:handleStyle.transform,
    };
  });
  expect(railHover.buttonBackground).toBe('rgba(0, 0, 0, 0)');
  expect(railHover.buttonRadius).toBe('14px');
  expect(railHover.buttonShadow).toBe('none');
  expect(railHover.handleBackground).toBe('none');
  expect(railHover.handleRadius).toBe('0px');
  expect(railHover.handleTransform).not.toBe('none');
});

test('keeps the static rail trigger fixed during pointer movement', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);

  const toolbar = page.locator('#libernote-interact-layer .libernote-editor');
  const liquidSurface = toolbar.locator('.libernote-editor-liquid-surface');
  const railButton = toolbar.locator('.libernote-note-rail-trigger');
  const toolbarBox = await toolbar.boundingBox();
  const [surfacePath, buttonBox] = await Promise.all([
    liquidSurface.locator('.libernote-toolbar-liquid-fill').getAttribute('d'),
    railButton.boundingBox(),
  ]);
  expect(surfacePath).toContain('H 116 C 123 24 127 20 133 17 C 137 14 140 13 144 13 C 148 13 151 14 156 17 C 161 20 165 24 172 24');
  await expect(liquidSurface).toHaveAttribute('data-rail-trigger-model', 'toolbar-edge-liquid-tab');
  await expect(railButton.locator('svg')).toHaveAttribute('width', '12');
  await page.mouse.move(toolbarBox.x + 118, toolbarBox.y + 2);
  await page.waitForTimeout(120);
  await expect(liquidSurface.locator('.libernote-toolbar-liquid-fill')).toHaveAttribute('d', surfacePath);
  expect(await railButton.boundingBox()).toEqual(buttonBox);
  await railButton.hover();
  await expect(railButton).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const [hoverButtonBox, hoverButtonStyle] = await Promise.all([
    railButton.boundingBox(),
    railButton.evaluate(element => {
      const style = getComputedStyle(element);
      const handle = getComputedStyle(element.querySelector('.libernote-note-rail-handle'));
      return {
        transform:style.transform,
        translate:style.translate,
        scale:style.scale,
        boxShadow:style.boxShadow,
        borderWidth:style.borderWidth,
        haloDisplay:getComputedStyle(element, '::after').display,
        magneticState:element.getAttribute('data-ln-magnetic'),
        handleWidth:handle.width,
        handleHeight:handle.height,
        handleRadius:handle.borderRadius,
        handleTransform:handle.transform,
        handleBackground:handle.backgroundImage,
      };
    }),
  ]);
  expect(Math.max(
    Math.abs(hoverButtonBox.x - buttonBox.x),
    Math.abs(hoverButtonBox.y - buttonBox.y),
    Math.abs(hoverButtonBox.width - buttonBox.width),
    Math.abs(hoverButtonBox.height - buttonBox.height),
  )).toBeLessThan(.5);
  expect(hoverButtonStyle.transform).toBe('none');
  expect(hoverButtonStyle.translate).toBe('none');
  expect(hoverButtonStyle.scale).toBe('none');
  expect(hoverButtonStyle.boxShadow).toBe('none');
  expect(hoverButtonStyle.borderWidth).toBe('0px');
  expect(hoverButtonStyle.haloDisplay).toBe('none');
  expect(hoverButtonStyle.magneticState).toBeNull();
  expect(hoverButtonStyle.handleWidth).toBe('32px');
  expect(hoverButtonStyle.handleHeight).toBe('16px');
  expect(hoverButtonStyle.handleRadius).toBe('0px');
  expect(hoverButtonStyle.handleTransform).not.toBe('none');
  expect(hoverButtonStyle.handleBackground).toBe('none');
  await expect(railButton.locator('svg')).toHaveCSS('animation-name', 'libernote-rail-icon-bounce-up');
  if(process.env.LIBERNOTE_RAIL_HOVER_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_RAIL_HOVER_CAPTURE});
  }
  await railButton.click();
  await page.mouse.move(toolbarBox.x - 20, toolbarBox.y - 20);
  await railButton.hover();
  await expect(railButton.locator('svg')).toHaveCSS('animation-name', 'libernote-rail-icon-bounce-down');
});

test('opens overlapping markers in a non-scrolling child rail and isolates element preselection', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  const styles = ['blue', 'yellow', 'red', 'green'];
  const notes = Object.fromEntries(styles.map((style, index) => {
    const noteid = `rail-overlap-${index + 1}`;
    return [noteid, {
      type:'range', noteid, hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      text:'Selectable text for a native long press.',
      rangeAnchor:storedRangeAnchor({origin, pathname:'/', text:'Selectable text for a native long press.'}),
      style, comment:`<p>重叠笔记 ${index + 1}</p>`, title:'', tags:[], favorite:false,
      createdAt:`2026-08-09T00:00:0${index}.000Z`, updatedAt:`2026-08-09T00:00:0${index}.000Z`,
    }];
  }));
  await serviceWorker.evaluate(async notesToStore => {
    await new Promise(resolve => chrome.storage.local.clear(resolve));
    await new Promise(resolve => chrome.storage.local.set({
      hostnamelist:['127.0.0.1'],
      '127.0.0.1':{pathnamelist:['/']},
      '127.0.0.1/':{notelist:Object.keys(notesToStore)},
      ...notesToStore,
    }, resolve));
  }, notes);

  const page = await context.newPage();
  await page.setViewportSize({width:900, height:500});
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');
  await interactLayer.locator('.libernote-note-rail-trigger').click();
  const rail = interactLayer.locator('.libernote-note-rail-expanded');
  const track = rail.locator('.libernote-note-rail-track');
  const cluster = rail.getByRole('button', {name:/4 条重叠笔记/});
  await expect(cluster).toBeVisible();
  await expect(cluster.locator('span')).toHaveCount(3);

  await cluster.click();
  await expect(track).toHaveAttribute('data-scale-magnification', '1.000');
  const subtrack = interactLayer.locator('.libernote-note-rail-subtrack');
  await expect(subtrack).toBeVisible();
  await expect(subtrack.getByRole('button')).toHaveCount(4);
  await expect(interactLayer.locator('.libernote-note-rail-cluster-list')).toHaveCount(0);
  await expect.poll(() => subtrack.evaluate(element => getComputedStyle(element).overflowY)).toBe('hidden');
  await expect.poll(async () => {
    const [railBox, subtrackBox] = await Promise.all([rail.boundingBox(), subtrack.boundingBox()]);
    return subtrackBox.x < railBox.x && subtrackBox.x + subtrackBox.width > railBox.x;
  }).toBe(true);
  if(process.env.LIBERNOTE_RAIL_CLUSTER_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_RAIL_CLUSTER_CAPTURE, animations:'disabled'});
  }

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  const selectionRect = page.locator('#libernote-paint-layer .selected-rect');
  await page.locator('#title').hover();
  await expect(selectionRect).toHaveAttribute('opacity', '1');
  await subtrack.hover();
  await expect(selectionRect).toHaveCount(0);
  const titleBox = await page.locator('#title').boundingBox();
  await page.mouse.move(titleBox.x + titleBox.width / 2, titleBox.y + titleBox.height / 2);
  await page.waitForTimeout(50);
  await page.mouse.move(titleBox.x + titleBox.width / 2 + 1, titleBox.y + titleBox.height / 2);
  await expect(selectionRect).toHaveAttribute('opacity', '1');
  await track.hover();
  await expect(selectionRect).toHaveCount(0);
  await page.mouse.move(titleBox.x + titleBox.width / 2, titleBox.y + titleBox.height / 2);
  await page.waitForTimeout(50);
  await page.mouse.move(titleBox.x + titleBox.width / 2 + 1, titleBox.y + titleBox.height / 2);
  await expect(selectionRect).toHaveAttribute('opacity', '1');
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  await page.keyboard.press('Escape');
  await expect(subtrack).toHaveCount(0);
  await expect(cluster).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(subtrack).toBeVisible();
  await expect(subtrack.getByRole('button').first()).toBeFocused();
  await subtrack.getByRole('button', {name:/重叠笔记 3/}).click();
  await expect(subtrack).toHaveCount(0);
  await expect(page.locator('#copy')).toBeInViewport();
  await expect(interactLayer.locator('.libernote-desktop-note-preview')).toContainText('重叠笔记 3');
});

test('follows the system dark color scheme across notebook, popup, and in-page controls', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await seedNotebook(serviceWorker);
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get('note-cache', items => {
    const note = items['note-cache'];
    note.domSnapshot = {
      version:1,
      baseUrl:'https://docs.example.com/guide',
      width:360,
      height:72,
      contextBackgroundColor:'rgb(18, 21, 29)',
      html:'<article style="box-sizing:border-box;width:360px;height:72px;padding:18px;background:transparent;color:rgb(248,249,252);font:600 16px/1.4 Arial,sans-serif">Transparent white text on its saved page surface</article>',
    };
    chrome.storage.local.set({'note-cache':note}, resolve);
  })));

  const page = await context.newPage();
  await page.emulateMedia({colorScheme:'dark'});
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');
  const toolbarSurface = interactLayer.locator('.libernote-editor-main');
  await expect.poll(() => toolbarSurface.evaluate(element => getComputedStyle(element).backgroundImage)).toContain('rgba(31, 35, 46');
  await expect.poll(() => interactLayer.locator('.libernote-mount-count').evaluate(element => getComputedStyle(element).color)).toBe('rgba(238, 240, 248, 0.82)');
  await interactLayer.locator('.libernote-note-rail-trigger').click();
  const darkRail = interactLayer.locator('.libernote-note-rail-expanded');
  await expect(darkRail).toBeVisible();
  await expect.poll(() => darkRail.evaluate(element => getComputedStyle(element).backgroundImage)).toContain('rgba(40, 47, 66');
  if(process.env.LIBERNOTE_DARK_CONTENT_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_DARK_CONTENT_CAPTURE, animations:'disabled'});
  }

  const notebook = await context.newPage();
  await notebook.emulateMedia({colorScheme:'dark'});
  await notebook.goto(`chrome-extension://${extensionId}/main.html`);
  await expect.poll(() => notebook.locator('html').evaluate(element => getComputedStyle(element).colorScheme)).toBe('dark');
  await expect.poll(() => notebook.locator('body').evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(16, 21, 34)');
  await expect.poll(() => notebook.locator('.detail-pane').evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgba(25, 31, 46, 0.6)');
  await expect.poll(() => notebook.locator('.library-shell').evaluate(element => getComputedStyle(element, '::before').backgroundImage)).not.toContain('rgba(255, 255, 255');
  const activeSidebarButton = notebook.locator('.library-sidebar nav button[aria-current="true"]').first();
  await expect.poll(() => activeSidebarButton.evaluate(element => Number.parseFloat(getComputedStyle(element, '::before').opacity))).toBeLessThanOrEqual(.18);
  const siteFaviconRadius = await notebook.locator('.library-sidebar .site-nav .favicon').first().evaluate(element => getComputedStyle(element).borderRadius);
  expect(new Set(siteFaviconRadius.split(/\s+/)).size).toBe(1);
  const notebookControl = notebook.locator('.detail-actions .glass-button').first();
  await notebookControl.hover();
  await expect.poll(() => notebookControl.getAttribute('data-ln-magnetic')).toBe('active');
  await expect.poll(() => notebookControl.evaluate(element => Number.parseFloat(getComputedStyle(element, '::after').opacity))).toBeGreaterThan(.5);
  const savedSnapshot = notebook.locator('.element-note-dom iframe').contentFrame();
  await expect.poll(() => savedSnapshot.locator('body').evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(18, 21, 29)');
  await expect(savedSnapshot.getByText('Transparent white text on its saved page surface')).toBeVisible();
  if(process.env.LIBERNOTE_DARK_NOTEBOOK_CAPTURE){
    await notebook.screenshot({path:process.env.LIBERNOTE_DARK_NOTEBOOK_CAPTURE, animations:'disabled'});
  }

  const popup = await context.newPage();
  await popup.emulateMedia({colorScheme:'dark'});
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect.poll(() => popup.locator('body').evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(20, 22, 30)');
  await expect.poll(() => popup.locator('.container').first().evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(31, 35, 46)');
  if(process.env.LIBERNOTE_DARK_POPUP_CAPTURE){
    await popup.screenshot({path:process.env.LIBERNOTE_DARK_POPUP_CAPTURE, animations:'disabled'});
  }

  const options = await context.newPage();
  await options.emulateMedia({colorScheme:'dark'});
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect.poll(() => options.locator('html').evaluate(element => getComputedStyle(element).colorScheme)).toBe('dark');
  await expect.poll(() => options.locator('body').evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(17, 19, 26)');
  await expect.poll(() => options.locator('.options-ambient-one').evaluate(element => getComputedStyle(element).backgroundImage)).not.toContain('rgba(255, 255, 255');
  const optionsControl = options.locator('.options-primary');
  await optionsControl.hover();
  await expect.poll(() => optionsControl.getAttribute('data-ln-magnetic')).toBe('active');
  await expect(optionsControl).toHaveAttribute('data-ln-magnetic-kind', 'text');
  await expect.poll(() => optionsControl.locator('svg').first().evaluate(element => getComputedStyle(element).translate)).not.toBe('none');
  await expect.poll(() => optionsControl.evaluate(element => Number.parseFloat(getComputedStyle(element, '::after').opacity))).toBeGreaterThan(.5);
  const optionsBrandRadius = await options.locator('.options-brand-mark').evaluate(element => getComputedStyle(element).borderRadius);
  expect(new Set(optionsBrandRadius.split(/\s+/)).size).toBe(1);
  if(process.env.LIBERNOTE_DARK_OPTIONS_CAPTURE){
    await options.screenshot({path:process.env.LIBERNOTE_DARK_OPTIONS_CAPTURE, animations:'disabled', fullPage:true});
  }
});

test('opens a notebook note at its relocated position on the original page', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  const note = {
    type:'element', noteid:'deep-link-note', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
    anchor:storedElementAnchor({origin, testId:'positioning-card', text:'Positioned card', cssPath:'[data-testid="positioning-card"]'}),
    style:'yellow', comment:'<p>从聚合页直接定位到这里。</p>', title:'聚合页定位', tags:[], favorite:false,
    createdAt:'2026-08-09T00:00:00.000Z', updatedAt:'2026-08-09T00:00:00.000Z',
  };
  await serviceWorker.evaluate(async noteToStore => {
    await new Promise(resolve => chrome.storage.local.clear(resolve));
    await new Promise(resolve => chrome.storage.local.set({
      hostnamelist:['127.0.0.1'],
      '127.0.0.1':{pathnamelist:['/']},
      '127.0.0.1/':{notelist:[noteToStore.noteid]},
      [noteToStore.noteid]:noteToStore,
    }, resolve));
  }, note);

  const notebook = await context.newPage();
  await notebook.goto(`chrome-extension://${extensionId}/main.html`);
  await notebook.getByRole('button', {name:/聚合页定位/}).click();
  const [originalPage] = await Promise.all([
    context.waitForEvent('page'),
    notebook.getByRole('button', {name:/定位到原页面/}).click(),
  ]);
  await originalPage.setViewportSize({width:900, height:500});
  await originalPage.waitForLoadState();
  const originalInteractLayer = originalPage.locator('#libernote-interact-layer');
  await expect(originalInteractLayer.locator('.libernote-mount-count')).toHaveText('1/1');
  await expect.poll(() => originalPage.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await expect(originalInteractLayer.locator('.libernote-desktop-note-preview')).toContainText('从聚合页直接定位到这里。');
  await expect(originalInteractLayer.locator('.libernote-note-focus-ring')).toBeVisible();
});

test('unmounts a reused element when its content drifts and remounts it when content returns', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  await serviceWorker.evaluate(({origin}) => new Promise(resolve => chrome.storage.local.set({
    hostnamelist: ['127.0.0.1'],
    '127.0.0.1': {pathnamelist: ['/']},
    '127.0.0.1/': {notelist: ['semantic-drift']},
    'semantic-drift': {
      type: 'element',
      noteid: 'semantic-drift',
      hostname: '127.0.0.1',
      pathname: '/',
      url: `${origin}/`,
      anchor: {
        version: 2,
        page: {origin, pathname: '/', route: '/'},
        tagName: 'h1',
        id: 'title',
        attributes: {},
        classes: [],
        text: 'LiberNote fixture',
        cssPath: '#title',
        context: {prefix: '', suffix: 'A single heading element wrapping across several lines for selection'},
        ancestors: [],
        siblings: {previous: null, next: null},
      },
      style: 'blue',
      comment: '',
      mountState: 'unknown',
      createdAt: '2026-08-09T00:00:00.000Z',
      updatedAt: '2026-08-09T00:00:00.000Z',
    },
  }, resolve)), {origin});

  const page = await context.newPage();
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');
  const indicator = interactLayer.locator('.libernote-mount-indicator');
  const count = interactLayer.locator('.libernote-mount-count');
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');

  await expect(indicator).toHaveClass(/libernote-mount-indicator-green/);
  await expect(count).toHaveText('1/1');

  await page.locator('#title').evaluate(element => {
    element.textContent = 'Celebrity prizes, sports rumors, and unrelated advertisements';
  });
  await expect(indicator).toHaveClass(/libernote-mount-indicator-yellow/);
  await expect(count).toHaveText('0/1');
  await expect.poll(async () => serviceWorker.evaluate(() => new Promise(resolve => {
    chrome.storage.local.get(null, result => {
      const note = Object.entries(result).find(([key, value]) => key.startsWith('ln:note:') && value?.noteid === 'semantic-drift')?.[1];
      resolve({state: note?.mountState, reason: note?.mountReason});
    });
  }))).toEqual({state: 'missing', reason: 'content-mismatch'});

  await page.locator('#title').evaluate(element => {
    element.textContent = 'LiberNote fixture';
  });
  await expect(indicator).toHaveClass(/libernote-mount-indicator-green/);
  await expect(count).toHaveText('1/1');
  await expect.poll(async () => serviceWorker.evaluate(() => new Promise(resolve => {
    chrome.storage.local.get(null, result => {
      const note = Object.entries(result).find(([key, value]) => key.startsWith('ln:note:') && value?.noteid === 'semantic-drift')?.[1];
      resolve({state: note?.mountState, reason: note?.mountReason ?? null});
    });
  }))).toEqual({state: 'mounted', reason: null});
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
  await interactLayer.evaluate(element => {
    element.setAttribute('data-libernote-platform', 'safari-ios');
  });
  const palette = interactLayer.locator('[data-testid="libernote-touch-palette"]');
  await expect(palette).toBeVisible();
  await expect(palette.locator('.libernote-touch-color')).toHaveCount(4);
  await expect(interactLayer.locator('.libernote-editor')).toHaveCount(0);
  const toolbarOrder = await palette.evaluate(element => Array.from(element.children).slice(0, 3).map(child => child.className));
  expect(toolbarOrder[0]).toContain('libernote-touch-rail-button');
  expect(toolbarOrder[1]).toContain('libernote-note-set-control-touch');
  const noteSetButton = palette.getByRole('button', {name:'笔记集：默认'});
  await noteSetButton.click();
  const noteSetMenu = interactLayer.getByRole('menu', {name:'笔记集'});
  await expect(noteSetMenu).toBeVisible();
  await expect(noteSetMenu.getByRole('menuitem', {name:'新建笔记集'})).toBeVisible();
  await noteSetMenu.evaluate(element => Promise.all(
    element.getAnimations().map(animation => animation.finished),
  ));
  const [mobileMenuBox, noteSetButtonBox, paletteBox] = await Promise.all([
    noteSetMenu.boundingBox(), noteSetButton.boundingBox(), palette.boundingBox(),
  ]);
  expect(mobileMenuBox.y).toBeLessThan(noteSetButtonBox.y + noteSetButtonBox.height);
  expect(mobileMenuBox.y + mobileMenuBox.height).toBeGreaterThan(noteSetButtonBox.y);
  expect(mobileMenuBox.x + mobileMenuBox.width).toBeGreaterThan(paletteBox.x);
  expect(mobileMenuBox.x + mobileMenuBox.width).toBeLessThan(paletteBox.x + 20);
  if(process.env.LIBERNOTE_TOUCH_NOTESET_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_TOUCH_NOTESET_CAPTURE, animations:'disabled'});
  }
  const mobileDefaultSet = noteSetMenu.getByRole('menuitemradio', {name:/默认/});
  await mobileDefaultSet.click();
  await expect(mobileDefaultSet).toHaveClass(/libernote-note-set-activating/);
  await expect(noteSetMenu).toBeVisible();
  const mobileListOverflow = await noteSetMenu.locator('.libernote-note-set-list').evaluate(element => ({
    horizontal: element.scrollWidth > element.clientWidth,
    vertical: element.scrollHeight > element.clientHeight,
  }));
  expect(mobileListOverflow).toEqual({horizontal:false, vertical:false});
  await expect(noteSetMenu).toHaveCount(0);
  const mobileRailTrigger = palette.locator('.libernote-touch-rail-button');
  await expect(mobileRailTrigger).toBeVisible();
  await expect(mobileRailTrigger).toHaveAccessibleName('展开笔记位置轨道');
  await mobileRailTrigger.click();
  const mobileRail = interactLayer.locator('.libernote-note-rail-expanded');
  await expect(mobileRail).toBeVisible();
  await expect(mobileRail).toHaveCSS('position', 'fixed');
  await mobileRail.evaluate(element => Promise.all(
    element.getAnimations({subtree:true}).map(animation => animation.finished),
  ));
  const railPaletteOffsetBefore = await Promise.all([
    mobileRail.boundingBox(),
    palette.boundingBox(),
  ]).then(([railBox, toolbarBox]) => toolbarBox.y - (railBox.y + railBox.height));
  await page.evaluate(() => scrollBy(0, 120));
  const railPaletteOffsetAfter = await Promise.all([
    mobileRail.boundingBox(),
    palette.boundingBox(),
  ]).then(([railBox, toolbarBox]) => toolbarBox.y - (railBox.y + railBox.height));
  expect(Math.abs(railPaletteOffsetAfter - railPaletteOffsetBefore)).toBeLessThan(1);
  await page.evaluate(() => scrollTo(0, 0));
  await expect(mobileRailTrigger).toHaveAccessibleName('收起笔记位置轨道');
  await mobileRailTrigger.click();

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

  // 离开所有可选元素后，液滴仍应跟随手指完成拉断，而不是冻结在旧目标上。
  const blankPoint = {x: 360, y: 420};
  await page.evaluate(point => {
    document.querySelector('main').style.pointerEvents = 'none';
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
  }, blankPoint);
  await expect.poll(async () => Number(await selectionRect.locator('.selected-rect-goo-droplet').getAttribute('cx')))
    .toBe(blankPoint.x);
  await expect(selectionRect).toHaveClass(/selected-rect-relaxing/);

  await page.evaluate(point => {
    document.querySelector('main').style.pointerEvents = '';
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
  await expect.poll(async () => Number(await selectionRect.locator('.selected-rect-goo-droplet').getAttribute('cx')))
    .toBe(targetPoint.x);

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
  const preview = interactLayer.getByRole('dialog', {name: '笔记预览'});
  await expect(selectionRect).toHaveCount(0);
  await expect(mobileEditor).toHaveCount(0);
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('data-preview-editing', 'true');
  await expect(preview.locator('.libernote-preview-inline-editor')).toBeVisible();
  await expect(preview.locator('.libernote-color-button')).toHaveCount(4);
  await expect(preview.getByRole('button', {name:'定位到笔记元素'})).toHaveCount(0);
  await expect(preview.getByRole('button', {name:/固定笔记预览|取消固定笔记预览/})).toHaveCount(0);
  const textEditor = preview.getByRole('textbox', {name: '笔记内容'});
  await expect(textEditor).toBeVisible();
  await expect(textEditor).toBeFocused();
  await preview.evaluate(async element => {
    await Promise.all(element.getAnimations({subtree:true}).map(animation => (
      animation.finished.catch(() => {})
    )));
  });
  const adaptiveMobilePreviewBox = await preview.boundingBox();
  expect(adaptiveMobilePreviewBox.x).toBeGreaterThanOrEqual(8);
  expect(adaptiveMobilePreviewBox.y).toBeGreaterThanOrEqual(8);
  expect(adaptiveMobilePreviewBox.width).toBeGreaterThanOrEqual(370);
  expect(adaptiveMobilePreviewBox.x + adaptiveMobilePreviewBox.width).toBeLessThanOrEqual(382);
  expect(adaptiveMobilePreviewBox.y + adaptiveMobilePreviewBox.height).toBeLessThanOrEqual(400);
  if(process.env.LIBERNOTE_MOBILE_INLINE_EDIT_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_MOBILE_INLINE_EDIT_CAPTURE, animations:'disabled'});
  }

  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).find(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'dynamic-card')?.style;
  }).toBe('blue');
  await expect.poll(() => page.locator('[data-testid="dynamic-card"]').evaluate(element => (
    getComputedStyle(element, '::after').content.includes('data-comment-accent')
  ))).toBe(false);

  await textEditor.fill('触屏笔记');
  const finishEditButton = preview.getByRole('button', {name:'完成编辑'});
  await expect(finishEditButton).toBeVisible();
  const finishEditBox = await finishEditButton.boundingBox();
  expect(finishEditBox.width).toBeGreaterThanOrEqual(44);
  expect(finishEditBox.height).toBeGreaterThanOrEqual(30);
  expect(finishEditBox.height).toBeLessThanOrEqual(36);
  await finishEditButton.click();
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).find(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'dynamic-card')?.comment;
  }).toBe('触屏笔记');
  await expect.poll(() => page.locator('[data-testid="dynamic-card"]').evaluate(element => {
    const content = getComputedStyle(element, '::after').content;
    return content.includes('data-comment-accent') && content.includes("stroke-width='3.5'");
  })).toBe(true);

  await expect(preview).toHaveAttribute('data-preview-editing', 'false');
  const locateButton = preview.getByRole('button', {name:'定位到笔记元素'});
  await expect(locateButton).toBeVisible();
  const previewPinButton = preview.getByRole('button', {name:'固定笔记预览'});
  await expect(previewPinButton).toBeVisible();
  const previewPinButtonBox = await previewPinButton.boundingBox();
  await devtools.send('Input.dispatchTouchEvent', {
    type:'touchStart',
    touchPoints:[{x:previewPinButtonBox.x + previewPinButtonBox.width / 2, y:previewPinButtonBox.y + previewPinButtonBox.height / 2, id:44}],
  });
  await devtools.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  await expect(previewPinButton).toHaveAttribute('aria-pressed', 'true');
  await devtools.send('Input.dispatchTouchEvent', {
    type:'touchStart',
    touchPoints:[{x:previewPinButtonBox.x + previewPinButtonBox.width / 2, y:previewPinButtonBox.y + previewPinButtonBox.height / 2, id:45}],
  });
  await devtools.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  await expect(previewPinButton).toHaveAttribute('aria-pressed', 'false');
  // iOS Safari can keep :hover matched after touchend; the released button
  // still needs to render its resting, transparent state.
  await previewPinButton.hover();
  await page.waitForTimeout(80);
  await expect.poll(() => previewPinButton.evaluate(element => getComputedStyle(element).backgroundColor))
    .toBe('rgba(0, 0, 0, 0)');
  const notePin = interactLayer.getByRole('button', {name: '查看笔记'});
  await expect(notePin).toBeVisible();
  await expect(notePin).toHaveAttribute('data-preview-trigger-icon', 'article');
  const notePinStyle = await notePin.locator('.libernote-touch-note-pin-visual').evaluate(element => {
    const style = getComputedStyle(element);
    return {
      radius:style.borderRadius,
      width:Number.parseFloat(style.width),
      height:Number.parseFloat(style.height),
    };
  });
  expect(notePinStyle.radius).toBe('50%');
  expect(notePinStyle.width).toBeGreaterThanOrEqual(32);
  expect(notePinStyle.height).toBeGreaterThanOrEqual(32);
  const [notePinBox, annotatedTargetBox] = await Promise.all([
    notePin.boundingBox(),
    page.locator('[data-testid="dynamic-card"]').boundingBox(),
  ]);
  expect(notePinBox.width).toBeGreaterThanOrEqual(44);
  expect(notePinBox.height).toBeGreaterThanOrEqual(44);
  expect(notePinBox.x).toBeLessThanOrEqual(annotatedTargetBox.x + 1);
  expect(notePinBox.x + notePinBox.width).toBeGreaterThan(annotatedTargetBox.x);
  expect(Math.abs(notePinBox.y + notePinBox.height / 2 - (annotatedTargetBox.y + annotatedTargetBox.height))).toBeLessThan(4);
  await preview.getByRole('button', {name: '关闭笔记预览'}).click();
  await expect(preview).toHaveCount(0);
  await expect(notePin).toHaveAttribute('aria-expanded', 'false');

  await notePin.click();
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
  await interactLayer.evaluate(element => {
    element.setAttribute('data-libernote-platform', 'safari-ios');
  });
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
  await expect(mobileEditor).toHaveCount(0);
  await expect(preview).toHaveAttribute('data-preview-editing', 'true');
  const reopenedTextEditor = preview.getByRole('textbox', {name: '笔记内容'});
  await expect(reopenedTextEditor).toBeFocused();
  await preview.getByRole('button', {name: '新绿'}).click();
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).find(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'dynamic-card')?.style;
  }).toBe('green');

  await preview.getByRole('button', {name: '删除笔记'}).click();
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).some(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'dynamic-card');
  }).toBe(false);
  expect(pageErrors).toEqual([]);
});

test('keeps an iOS touch preview fully visible and following its note while the target remains onscreen', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  const note = {
    type:'element', noteid:'mobile-scroll-preview', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
    anchor:storedElementAnchor({origin, testId:'resizing-card', text:'Late layout card', cssPath:'[data-testid="resizing-card"]'}),
    style:'blue', comment:'<p>滚动性能预览</p>', title:'', tags:[], favorite:false,
  };
  await serviceWorker.evaluate(async noteToStore => {
    await new Promise(resolve => chrome.storage.local.clear(resolve));
    await new Promise(resolve => chrome.storage.local.set({
      hostnamelist:['127.0.0.1'],
      '127.0.0.1':{pathnamelist:['/']},
      '127.0.0.1/':{notelist:[noteToStore.noteid]},
      [noteToStore.noteid]:noteToStore,
    }, resolve));
  }, note);

  const page = await context.newPage();
  await page.setViewportSize({width:390, height:844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:5});
  await page.goto(baseUrl);
  const target = page.locator('[data-testid="resizing-card"]');
  await target.evaluate(element => element.scrollIntoView({block:'center'}));

  const interactLayer = page.locator('#libernote-interact-layer');
  await interactLayer.evaluate(element => {
    element.setAttribute('data-libernote-platform', 'safari-ios');
  });
  await interactLayer.locator(
    '.libernote-touch-note-pin[data-noteid="mobile-scroll-preview"]',
  ).click();
  const preview = interactLayer.locator('.libernote-desktop-note-preview-touch');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('data-preview-pinned', 'false');
  await expect.poll(() => preview.evaluate(element => (
    getComputedStyle(element).backdropFilter
  ))).toBe('none');
  await preview.evaluate(element => Promise.all(
    element.getAnimations({subtree:true}).map(animation => animation.finished),
  ));

  const scrollResult = await preview.evaluate(async element => {
    const before = element.getBoundingClientRect();
    const target = document.querySelector('[data-testid="resizing-card"]');
    const pin = document.querySelector('.libernote-touch-note-pin[data-noteid="mobile-scroll-preview"]');
    const targetBefore = target.getBoundingClientRect();
    const nativeTargetRect = target.getBoundingClientRect.bind(target);
    let targetRectReads = 0;
    target.getBoundingClientRect = () => {
      targetRectReads += 1;
      return nativeTargetRect();
    };
    let previewPositionWrites = 0;
    let pinPositionWrites = 0;
    let hiddenFrames = 0;
    let minimumOpacity = 1;
    const observer = new MutationObserver(records => {
      previewPositionWrites += records.filter(record => record.attributeName === 'style').length;
    });
    observer.observe(element, {
      attributes:true,
      subtree:true,
      attributeFilter:['class', 'style', 'data-preview-phase'],
    });
    const pinObserver = new MutationObserver(records => {
      pinPositionWrites += records.filter(record => record.attributeName === 'style').length;
    });
    pinObserver.observe(pin, {attributes:true, attributeFilter:['style']});
    const startScroll = scrollY;
    const maxScroll = Math.min(
      document.documentElement.scrollHeight - innerHeight,
      startScroll + Math.max(0, targetBefore.bottom - 20),
    );
    for(let frame = 0; frame < 30; frame += 1){
      await new Promise(resolve => requestAnimationFrame(resolve));
      scrollTo(0, startScroll + (maxScroll - startScroll) * ((frame + 1) / 30));
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      minimumOpacity = Math.min(minimumOpacity, Number.parseFloat(style.opacity));
      if(rect.width <= 0
        || rect.height <= 0
        || style.display === 'none'
        || style.visibility === 'hidden'
        || Number.parseFloat(style.opacity) < .01){
        hiddenFrames += 1;
      }
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    observer.disconnect();
    pinObserver.disconnect();
    const after = element.getBoundingClientRect();
    const targetAfter = target.getBoundingClientRect();
    delete target.getBoundingClientRect;
    return {
      previewPositionWrites,
      pinPositionWrites,
      targetRectReads,
      hiddenFrames,
      minimumOpacity,
      previewDeltaY:after.top - before.top,
      targetDeltaY:targetAfter.top - targetBefore.top,
      targetAfter:{top:targetAfter.top, bottom:targetAfter.bottom},
    };
  });
  expect(scrollResult.hiddenFrames).toBe(0);
  expect(scrollResult.targetAfter.top).toBeLessThan(0);
  expect(scrollResult.targetAfter.bottom).toBeGreaterThan(0);
  expect(scrollResult.minimumOpacity).toBeGreaterThanOrEqual(.95);
  expect(Math.abs(scrollResult.previewDeltaY - scrollResult.targetDeltaY)).toBeLessThan(3);
  expect(scrollResult.targetRectReads).toBeLessThanOrEqual(12);
  expect(scrollResult.previewPositionWrites).toBeLessThanOrEqual(2);
  expect(scrollResult.pinPositionWrites).toBeLessThanOrEqual(2);
  await page.evaluate(() => scrollBy(0, 140));
  await expect(preview).toHaveCount(0);
});

test('keeps an iOS pinned preview compositor-fixed at the viewport edge after its target scrolls out', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  const note = {
    type:'element', noteid:'mobile-pinned-edge', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
    anchor:storedElementAnchor({origin, testId:'resizing-card', text:'Late layout card', cssPath:'[data-testid="resizing-card"]'}),
    style:'blue', comment:'<p>边缘固定预览</p>', title:'', tags:[], favorite:false,
  };
  await serviceWorker.evaluate(async noteToStore => {
    await new Promise(resolve => chrome.storage.local.clear(resolve));
    await new Promise(resolve => chrome.storage.local.set({
      hostnamelist:['127.0.0.1'],
      '127.0.0.1':{pathnamelist:['/']},
      '127.0.0.1/':{notelist:[noteToStore.noteid]},
      [noteToStore.noteid]:noteToStore,
    }, resolve));
  }, note);

  const page = await context.newPage();
  await page.setViewportSize({width:390, height:844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:5});
  await page.goto(baseUrl);
  await page.evaluate(() => {
    const spacer = document.createElement('div');
    spacer.dataset.testid = 'pinned-edge-scroll-space';
    spacer.style.height = '1800px';
    document.body.appendChild(spacer);
  });
  const target = page.locator('[data-testid="resizing-card"]');
  await target.evaluate(element => element.scrollIntoView({block:'center'}));
  const visibleScrollY = await page.evaluate(() => scrollY);

  const interactLayer = page.locator('#libernote-interact-layer');
  await interactLayer.evaluate(element => element.setAttribute('data-libernote-platform', 'safari-ios'));
  await interactLayer.locator('.libernote-touch-note-pin[data-noteid="mobile-pinned-edge"]').click();
  const preview = interactLayer.locator('.libernote-desktop-note-preview-touch');
  await preview.getByRole('button', {name:'固定笔记预览'}).click();
  await expect(preview).toHaveAttribute('data-preview-pinned', 'true');
  await preview.evaluate(element => Promise.all(
    element.getAnimations({subtree:true}).map(animation => animation.finished),
  ));

  const followingTrace = await preview.evaluate(async element => {
    const target = document.querySelector('[data-testid="resizing-card"]');
    const previewBefore = element.getBoundingClientRect();
    const targetBefore = target.getBoundingClientRect();
    scrollBy({top:80, behavior:'auto'});
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const previewAfter = element.getBoundingClientRect();
    const targetAfter = target.getBoundingClientRect();
    return {
      previewDelta:previewAfter.y - previewBefore.y,
      targetDelta:targetAfter.y - targetBefore.y,
      targetAfter:{top:targetAfter.top, bottom:targetAfter.bottom},
    };
  });
  expect(followingTrace.targetAfter.top).toBeGreaterThan(0);
  expect(followingTrace.targetAfter.bottom).toBeLessThan(844);
  expect(Math.abs(followingTrace.previewDelta - followingTrace.targetDelta)).toBeLessThan(2);

  await page.evaluate(() => scrollBy({top:520, behavior:'auto'}));
  await expect.poll(async () => {
    const box = await target.boundingBox();
    return box.y + box.height;
  }).toBeLessThanOrEqual(0);
  await expect.poll(() => preview.evaluate(element => getComputedStyle(element).position))
    .toBe('fixed');
  const edgeTrace = await preview.evaluate(async element => {
    const before = element.getBoundingClientRect();
    const samples = [];
    const scrollBefore = scrollY;
    scrollBy({top:160, behavior:'auto'});
    for(let index = 0; index < 7; index += 1){
      await new Promise(resolve => requestAnimationFrame(resolve));
      const rect = element.getBoundingClientRect();
      samples.push({x:rect.x, y:rect.y});
    }
    return {
      before:{x:before.x, y:before.y},
      samples,
      scrollDelta:scrollY - scrollBefore,
    };
  });
  expect(edgeTrace.scrollDelta).toBeGreaterThan(100);
  edgeTrace.samples.forEach(sample => {
    expect(Math.abs(sample.x - edgeTrace.before.x)).toBeLessThan(1);
    expect(Math.abs(sample.y - edgeTrace.before.y)).toBeLessThan(1);
  });

  await page.evaluate(top => scrollTo({top, behavior:'auto'}), visibleScrollY);
  await expect.poll(async () => {
    const box = await target.boundingBox();
    return box.y > 0 && box.y + box.height < 844;
  }).toBe(true);
  await expect.poll(() => preview.evaluate(element => getComputedStyle(element).position))
    .toBe('absolute');
});

test('keeps the iOS inline editor stable inside the keyboard viewport without focus zoom', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  const note = {
    type:'element', noteid:'mobile-zoom-editor', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
    anchor:storedElementAnchor({origin, testId:'resizing-card', text:'Late layout card', cssPath:'[data-testid="resizing-card"]'}),
    style:'blue', comment:'<p>缩放编辑测试</p>', title:'', tags:[], favorite:false,
  };
  await serviceWorker.evaluate(async noteToStore => {
    await new Promise(resolve => chrome.storage.local.clear(resolve));
    await new Promise(resolve => chrome.storage.local.set({
      hostnamelist:['127.0.0.1'],
      '127.0.0.1':{pathnamelist:['/']},
      '127.0.0.1/':{notelist:[noteToStore.noteid]},
      [noteToStore.noteid]:noteToStore,
    }, resolve));
  }, note);

  const page = await context.newPage();
  await page.setViewportSize({width:390, height:844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setDeviceMetricsOverride', {
    width:390,
    height:844,
    deviceScaleFactor:3,
    mobile:true,
  });
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:5});
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');
  await interactLayer.evaluate(element => element.setAttribute('data-libernote-platform', 'safari-ios'));
  await devtools.send('Emulation.setPageScaleFactor', {pageScaleFactor:1});
  await interactLayer.locator('.libernote-touch-note-pin[data-noteid="mobile-zoom-editor"]').click();
  const preview = interactLayer.getByRole('dialog', {name:/笔记预览/});
  await preview.getByRole('button', {name:'编辑'}).click();
  const textEditor = preview.getByRole('textbox', {name:'笔记内容'});
  await expect(textEditor).toBeFocused();
  expect(await textEditor.evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize)))
    .toBeGreaterThanOrEqual(16);
  await expect.poll(() => page.evaluate(() => visualViewport?.scale ?? 1)).toBe(1);

  // iOS can delay or omit the VisualViewport resize event while its keyboard
  // and form-navigation bar are already covering the lower half of the page.
  // The editor must therefore enter a conservative keyboard-safe region as
  // soon as editing starts, without waiting for that resize signal.
  await expect.poll(async () => preview.evaluate(element => (
    element.getBoundingClientRect().bottom <= 400
  ))).toBe(true);

  await devtools.send('Emulation.setDeviceMetricsOverride', {
    width:390,
    height:400,
    screenWidth:390,
    screenHeight:844,
    deviceScaleFactor:3,
    mobile:true,
  });
  // CDP changes the emulated visual viewport synchronously but does not always
  // emit the VisualViewport resize event that a real iOS keyboard produces.
  await page.evaluate(() => visualViewport?.dispatchEvent(new Event('resize')));
  await expect.poll(() => page.evaluate(() => visualViewport?.height ?? innerHeight)).toBeLessThan(450);
  await expect.poll(async () => preview.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const viewport = window.visualViewport;
    return rect.bottom <= viewport.offsetTop + viewport.height - 8;
  })).toBe(true);
  await preview.evaluate(async element => {
    await Promise.all(element.getAnimations({subtree:true}).map(animation => (
      animation.finished.catch(() => {})
    )));
  });
  const editingLayout = await preview.evaluate(element => {
    const previewRect = element.getBoundingClientRect();
    const editorRect = element.querySelector('.libernote-rich-text-content').getBoundingClientRect();
    const finishButton = element.querySelector('.libernote-preview-inline-confirm');
    const palette = document.querySelector('.libernote-touch-palette');
    const notePin = document.querySelector('.libernote-touch-note-pin[data-noteid="mobile-zoom-editor"]');
    return {
      preview:{left:previewRect.left, right:previewRect.right, width:previewRect.width},
      editorHeight:editorRect.height,
      finishWidth:finishButton.getBoundingClientRect().width,
      finishInHeader:finishButton.parentElement.tagName === 'HEADER',
      previewZ:Number.parseInt(getComputedStyle(element).zIndex, 10),
      paletteZ:Number.parseInt(getComputedStyle(palette).zIndex, 10),
      paletteLeft:palette.getBoundingClientRect().left,
      viewportRight:window.visualViewport.offsetLeft + window.visualViewport.width,
      pinZ:Number.parseInt(getComputedStyle(notePin).zIndex, 10),
    };
  });
  expect(editingLayout.preview.left).toBeGreaterThanOrEqual(8);
  expect(editingLayout.preview.right).toBeLessThanOrEqual(382);
  expect(editingLayout.preview.width).toBeGreaterThanOrEqual(370);
  expect(
    editingLayout.paletteLeft >= editingLayout.viewportRight
      || editingLayout.preview.right > editingLayout.paletteLeft,
  ).toBe(true);
  expect(editingLayout.editorHeight).toBeGreaterThanOrEqual(190);
  expect(editingLayout.finishInHeader).toBe(true);
  expect(editingLayout.finishWidth).toBeLessThanOrEqual(76);
  expect(editingLayout.previewZ).toBeGreaterThan(editingLayout.paletteZ);
  expect(editingLayout.pinZ).toBeLessThan(editingLayout.previewZ);
  const scrollLockTrace = await page.evaluate(async () => {
    const element = document.querySelector(
      '#libernote-interact-layer .libernote-desktop-note-preview-visual-viewport',
    );
    const start = element.getBoundingClientRect();
    const samples = [];
    scrollBy(0, 160);
    for(let index = 0; index < 7; index += 1){
      await new Promise(resolve => requestAnimationFrame(resolve));
      const rect = element.getBoundingClientRect();
      samples.push({x:rect.x, y:rect.y});
    }
    return {
      position:getComputedStyle(element).position,
      scrollY,
      start:{x:start.x, y:start.y},
      samples,
    };
  });
  expect(scrollLockTrace.scrollY).toBeGreaterThan(100);
  expect(scrollLockTrace.position).toBe('fixed');
  scrollLockTrace.samples.forEach(sample => {
    expect(Math.abs(sample.x - scrollLockTrace.start.x)).toBeLessThan(1);
    expect(Math.abs(sample.y - scrollLockTrace.start.y)).toBeLessThan(1);
  });
  const stablePreviewBox = await preview.boundingBox();
  const previewBoxes = [];
  for(const content of [
    '第一行',
    '第一行\n第二行换行后继续输入',
    Array.from({length:30}, (_, index) => `第 ${index + 1} 行：键盘上方持续可见的编辑内容。`).join('\n'),
  ]){
    await textEditor.fill(content);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    previewBoxes.push(await preview.boundingBox());
  }
  previewBoxes.forEach(box => {
    expect(Math.abs(box.x - stablePreviewBox.x)).toBeLessThan(.5);
    expect(Math.abs(box.y - stablePreviewBox.y)).toBeLessThan(.5);
    expect(Math.abs(box.width - stablePreviewBox.width)).toBeLessThan(.5);
    expect(Math.abs(box.height - stablePreviewBox.height)).toBeLessThan(.5);
  });
  expect(await textEditor.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  const visibleEditingBounds = await preview.evaluate(element => {
    const viewport = window.visualViewport;
    const previewRect = element.getBoundingClientRect();
    const editorRect = element.querySelector('.libernote-rich-text-content').getBoundingClientRect();
    const finishRect = element.querySelector('.libernote-preview-inline-confirm').getBoundingClientRect();
    return {
      viewport:{top:viewport.offsetTop, bottom:viewport.offsetTop + viewport.height},
      preview:{top:previewRect.top, bottom:previewRect.bottom},
      editor:{top:editorRect.top, bottom:editorRect.bottom},
      finish:{top:finishRect.top, bottom:finishRect.bottom},
    };
  });
  expect(visibleEditingBounds.preview.top).toBeGreaterThanOrEqual(visibleEditingBounds.viewport.top + 8);
  expect(visibleEditingBounds.preview.bottom).toBeLessThanOrEqual(visibleEditingBounds.viewport.bottom - 8);
  expect(visibleEditingBounds.editor.top).toBeGreaterThanOrEqual(visibleEditingBounds.viewport.top);
  expect(visibleEditingBounds.editor.bottom).toBeLessThanOrEqual(visibleEditingBounds.viewport.bottom);
  expect(visibleEditingBounds.finish.top).toBeGreaterThanOrEqual(visibleEditingBounds.viewport.top);
  expect(visibleEditingBounds.finish.bottom).toBeLessThanOrEqual(visibleEditingBounds.viewport.bottom);
  if(process.env.LIBERNOTE_IOS_ZOOM_EDITOR_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_IOS_ZOOM_EDITOR_CAPTURE, animations:'disabled'});
  }

  const finishButton = preview.getByRole('button', {name:'完成编辑'});
  await finishButton.click();
  await expect(preview).toHaveAttribute('data-preview-editing', 'false', {timeout:300});
  await expect(textEditor).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => visualViewport?.scale ?? 1)).toBe(1);
});

test('supports the note rail and multiple pinned previews with touch gestures', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const origin = new URL(baseUrl).origin;
  const notes = {
    'mobile-top': {
      type:'element', noteid:'mobile-top', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      anchor:storedElementAnchor({origin, tagName:'h1', id:'title', text:'LiberNote fixture', cssPath:'#title', context:{prefix:'', suffix:'A single heading element wrapping across several lines for selection'}}),
      style:'blue', comment:'<p>移动端页面开头笔记</p>', title:'', tags:[], favorite:false,
    },
    'mobile-dense-a': {
      type:'element', noteid:'mobile-dense-a', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      anchor:storedElementAnchor({origin, testId:'resizing-card', text:'Late layout card', cssPath:'[data-testid="resizing-card"]'}),
      style:'yellow', comment:'<p>移动端第一条固定笔记</p>', title:'', tags:[], favorite:false,
    },
    'mobile-dense-b': {
      type:'element', noteid:'mobile-dense-b', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      anchor:storedElementAnchor({origin, testId:'interactive-card', text:'Show saved details Interactive snapshot content', cssPath:'[data-testid="interactive-card"]'}),
      style:'red', comment:'<p>移动端第二条固定笔记</p>', title:'', tags:[], favorite:false,
    },
    'mobile-lower': {
      type:'element', noteid:'mobile-lower', hostname:'127.0.0.1', pathname:'/', url:`${origin}/`,
      anchor:storedElementAnchor({origin, testId:'positioning-card', text:'Positioned card', cssPath:'[data-testid="positioning-card"]'}),
      style:'green', comment:'<p>移动端页面下方笔记</p>', title:'', tags:[], favorite:false,
    },
  };
  await serviceWorker.evaluate(async notesToStore => {
    await new Promise(resolve => chrome.storage.local.clear(resolve));
    await new Promise(resolve => chrome.storage.local.set({
      hostnamelist:['127.0.0.1'],
      '127.0.0.1':{pathnamelist:['/']},
      '127.0.0.1/':{notelist:Object.keys(notesToStore)},
      ...notesToStore,
    }, resolve));
  }, notes);

  const page = await context.newPage();
  await page.setViewportSize({width:390, height:844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:5});
  await page.goto(baseUrl);

  const interactLayer = page.locator('#libernote-interact-layer');
  const palette = interactLayer.locator('[data-testid="libernote-touch-palette"]');
  const railTrigger = palette.locator('.libernote-touch-rail-button');
  await railTrigger.click();
  const rail = interactLayer.locator('.libernote-note-rail-touch.libernote-note-rail-expanded');
  await expect(rail).toBeVisible();
  await expect(rail.locator('.libernote-note-rail-marker')).toHaveCount(4);
  await rail.evaluate(element => Promise.all(
    element.getAnimations().map(animation => animation.finished),
  ));
  await expect.poll(async () => {
    const [railBox, paletteBox] = await Promise.all([rail.boundingBox(), palette.boundingBox()]);
    return Math.max(
      Math.abs(railBox.x - paletteBox.x),
      Math.abs(railBox.width - paletteBox.width),
      Math.max(0, railBox.y + railBox.height - (paletteBox.y - 6)),
    );
  }).toBeLessThan(1);
  const railControlBoxes = await rail.locator('header > button').evaluateAll(buttons => buttons.map(button => {
    const rect = button.getBoundingClientRect();
    return {x:rect.x, y:rect.y, width:rect.width, height:rect.height};
  }));
  expect(railControlBoxes).toHaveLength(3);
  expect(railControlBoxes.every(rect => rect.width >= 36 && rect.height >= 36)).toBe(true);
  expect(Math.max(...railControlBoxes.map(rect => rect.x)) - Math.min(...railControlBoxes.map(rect => rect.x))).toBeLessThan(1);
  const [plusBox, resetBox, minusBox] = await Promise.all([
    rail.getByRole('button', {name:'放大轨道比例尺'}).boundingBox(),
    rail.getByRole('button', {name:'还原轨道比例尺'}).boundingBox(),
    rail.getByRole('button', {name:'缩小轨道比例尺'}).boundingBox(),
  ]);
  expect(plusBox.y).toBeLessThan(resetBox.y);
  expect(resetBox.y).toBeLessThan(minusBox.y);
  const markerBoxes = await rail.locator('.libernote-note-rail-marker').evaluateAll(markers => markers.map(marker => {
    const rect = marker.getBoundingClientRect();
    return {width:rect.width, height:rect.height};
  }));
  expect(markerBoxes.every(rect => rect.width >= 32 && rect.height >= 32)).toBe(true);
  if(process.env.LIBERNOTE_MOBILE_RAIL_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_MOBILE_RAIL_CAPTURE, animations:'disabled'});
  }
  const track = rail.locator('.libernote-note-rail-track');
  await rail.getByRole('button', {name:'放大轨道比例尺'}).click();
  await expect(track).toHaveAttribute('data-scale-magnification', '1.414');
  await rail.getByRole('button', {name:'还原轨道比例尺'}).click();
  await expect(track).toHaveAttribute('data-scale-magnification', '1.000');
  await railTrigger.click();

  const previews = interactLayer.locator('.libernote-desktop-note-preview-touch');
  const firstPin = interactLayer.locator('.libernote-touch-note-pin[data-noteid="mobile-dense-a"]');
  const secondPin = interactLayer.locator('.libernote-touch-note-pin[data-noteid="mobile-dense-b"]');
  await firstPin.click();
  const firstPreview = previews.filter({hasText:'移动端第一条固定笔记'});
  await expect(firstPreview).toBeVisible();
  await expect(firstPreview).toHaveAttribute('role', 'dialog');
  await firstPreview.getByRole('button', {name:'固定笔记预览'}).click();
  await secondPin.click();
  const secondPreview = previews.filter({hasText:'移动端第二条固定笔记'});
  await expect(previews).toHaveCount(2);
  await secondPreview.getByRole('button', {name:'固定笔记预览'}).click();
  await expect(interactLayer.locator('.libernote-desktop-note-preview-touch[data-preview-pinned="true"]')).toHaveCount(2);
  if(process.env.LIBERNOTE_MOBILE_MULTI_PINNED_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_MOBILE_MULTI_PINNED_CAPTURE, animations:'disabled'});
  }

  await railTrigger.click();
  await rail.getByRole('button', {name:/移动端页面开头笔记/}).click();
  await expect(previews).toHaveCount(3);
  await expect(previews.filter({hasText:'移动端页面开头笔记'})).toBeVisible();
  await previews.filter({hasText:'移动端页面开头笔记'}).getByRole('button', {name:'关闭笔记预览'}).click();
  await expect(previews).toHaveCount(2);
  await railTrigger.click();

  await page.evaluate(() => window.scrollTo({top:document.documentElement.scrollHeight, behavior:'auto'}));
  await firstPreview.getByRole('button', {name:'定位到笔记元素'}).click();
  await expect.poll(async () => {
    const box = await page.locator('[data-testid="resizing-card"]').boundingBox();
    return box.y + box.height > 0 && box.y < 844;
  }).toBe(true);
  await expect(firstPreview).toHaveAttribute('data-preview-pinned', 'true');
  await expect.poll(async () => {
    const before = await page.evaluate(() => window.scrollY);
    await page.waitForTimeout(100);
    const after = await page.evaluate(() => window.scrollY);
    return Math.abs(after - before);
  }).toBeLessThan(.5);

  await page.evaluate(() => window.scrollTo({top:document.documentElement.scrollHeight, behavior:'auto'}));
  await expect.poll(async () => {
    const before = await firstPreview.boundingBox();
    await page.waitForTimeout(100);
    const after = await firstPreview.boundingBox();
    return Math.max(Math.abs(after.x - before.x), Math.abs(after.y - before.y));
  }).toBeLessThan(.5);
  const firstPreviewBox = await firstPreview.boundingBox();
  await firstPreview.getByRole('button', {name:'取消固定笔记预览'}).click();
  await expect(firstPreview).toHaveAttribute('data-preview-phase', 'exiting');
  const firstPreviewExitBox = await firstPreview.boundingBox();
  expect(firstPreviewExitBox).not.toBeNull();
  expect(Math.abs(firstPreviewExitBox.y - firstPreviewBox.y)).toBeLessThan(1);
  await expect(firstPreview).toHaveCount(0);

  await page.evaluate(() => window.scrollTo({top:0, behavior:'auto'}));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect.poll(async () => {
    const before = await secondPreview.boundingBox();
    await page.waitForTimeout(100);
    const after = await secondPreview.boundingBox();
    return Math.max(Math.abs(after.x - before.x), Math.abs(after.y - before.y));
  }).toBeLessThan(.5);
  const secondHeader = secondPreview.locator('header');
  const secondHeaderBox = await secondHeader.boundingBox();
  const dragStart = {x:secondHeaderBox.x + 86, y:secondHeaderBox.y + secondHeaderBox.height / 2};
  await devtools.send('Input.dispatchTouchEvent', {
    type:'touchStart',
    touchPoints:[{...dragStart, id:31}],
  });
  await page.waitForTimeout(50);
  await devtools.send('Input.dispatchTouchEvent', {
    type:'touchMove',
    touchPoints:[{x:dragStart.x - 15, y:dragStart.y + 40, id:31}],
  });
  await page.waitForTimeout(50);
  await devtools.send('Input.dispatchTouchEvent', {
    type:'touchMove',
    touchPoints:[{x:dragStart.x - 45, y:60, id:31}],
  });
  await expect(secondPreview).toHaveAttribute('data-preview-detached', 'true');
  const dragRing = interactLayer.locator('.libernote-note-focus-ring-dragging');
  await expect(dragRing).toBeVisible();
  await expect.poll(async () => {
    const [ringBox, targetBox] = await Promise.all([
      dragRing.boundingBox(),
      page.locator('[data-testid="interactive-card"]').boundingBox(),
    ]);
    return Math.max(
      Math.abs(ringBox.x - targetBox.x),
      Math.abs(ringBox.y - targetBox.y),
      Math.abs(ringBox.width - targetBox.width),
      Math.abs(ringBox.height - targetBox.height),
    );
  }).toBeLessThan(4);
  if(process.env.LIBERNOTE_MOBILE_DRAG_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_MOBILE_DRAG_CAPTURE, animations:'disabled'});
  }
  await devtools.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  await expect(secondPreview).toHaveAttribute('data-preview-pinned', 'true');
  await expect(secondPreview).toHaveAttribute('data-preview-detached', 'true');

  const [detachedBox, detachedHeaderBox, targetBox] = await Promise.all([
    secondPreview.boundingBox(),
    secondHeader.boundingBox(),
    page.locator('[data-testid="interactive-card"]').boundingBox(),
  ]);
  const snapStart = {x:detachedHeaderBox.x + 86, y:detachedHeaderBox.y + detachedHeaderBox.height / 2};
  const snapDestination = {
    x:snapStart.x + targetBox.x + targetBox.width - 36 - detachedBox.x,
    y:snapStart.y + targetBox.y - detachedBox.y,
  };
  await devtools.send('Input.dispatchTouchEvent', {
    type:'touchStart',
    touchPoints:[{...snapStart, id:32}],
  });
  await devtools.send('Input.dispatchTouchEvent', {
    type:'touchMove',
    touchPoints:[{...snapDestination, id:32}],
  });
  await devtools.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  await expect(secondPreview).toHaveAttribute('data-preview-pinned', 'false');
  await expect(secondPreview).toHaveAttribute('data-preview-detached', 'false');
  if(process.env.LIBERNOTE_MOBILE_SNAP_CAPTURE){
    await page.screenshot({path:process.env.LIBERNOTE_MOBILE_SNAP_CAPTURE, animations:'disabled'});
  }
});

test('does not restart other note animations when creating or recoloring a note', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  const anchor = storedElementAnchor({
    tagName: 'h1',
    id: 'title',
    text: 'LiberNote fixture',
    cssPath: '#title',
    context: {prefix: '', suffix: 'A single heading element wrapping across several lines for selection'},
  });
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  await serviceWorker.evaluate(({anchor}) => new Promise(resolve => chrome.storage.local.set({
    '127.0.0.1/': {notelist: ['existing-note']},
    'existing-note': {
      type: 'element',
      noteid: 'existing-note',
      style: 'blue',
      comment: '已有笔记',
      anchor,
      pathname: '/',
      hostname: '127.0.0.1',
    },
  }, resolve)), {anchor});

  const page = await context.newPage();
  await page.setViewportSize({width: 390, height: 844});
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
  await page.goto(baseUrl);
  await expect.poll(() => page.locator('#title').evaluate(element => (
    getComputedStyle(element, '::after').content !== 'none'
  ))).toBe(true);
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    window.__existingNoteAnimationStarts = [];
    document.querySelector('#title').addEventListener('animationstart', event => {
      window.__existingNoteAnimationStarts.push({
        animationName: event.animationName,
        pseudoElement: event.pseudoElement,
      });
    });
  });

  const palette = page.locator('#libernote-interact-layer [data-testid="libernote-touch-palette"]');
  const blue = palette.locator('[data-color="blue"]');
  const target = page.locator('[data-testid="dynamic-card"]');
  const targetBox = await target.boundingBox();
  const targetPoint = {x: targetBox.x + 4, y: targetBox.y + 4};
  await blue.evaluate(dot => {
    const rect = dot.getBoundingClientRect();
    dot.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerId: 31,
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
      pointerId: 31,
      pointerType: 'touch',
      isPrimary: true,
      buttons: 1,
      clientX: point.x,
      clientY: point.y,
    }));
  }, targetPoint);
  await page.evaluate(point => {
    window.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true,
      cancelable: true,
      pointerId: 31,
      pointerType: 'touch',
      isPrimary: true,
      clientX: point.x,
      clientY: point.y,
    }));
  }, targetPoint);
  const editor = page.locator('#libernote-interact-layer .libernote-preview-inline-editor');
  await expect(page.locator('#libernote-interact-layer .libernote-editor-buttons-touch')).toHaveCount(0);
  await expect(editor).toBeVisible();
  await page.waitForTimeout(200);
  const afterCreate = await page.evaluate(() => window.__existingNoteAnimationStarts);
  await page.evaluate(() => { window.__existingNoteAnimationStarts = []; });

  await editor.getByRole('button', {name: '新绿'}).click();
  await page.waitForTimeout(200);
  const afterRecolor = await page.evaluate(() => window.__existingNoteAnimationStarts);

  expect({afterCreate, afterRecolor}).toEqual({afterCreate: [], afterRecolor: []});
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
  const touchTextPreselection = page.locator('#libernote-paint-layer .selected-rect');
  await expect(touchTextPreselection).toHaveCount(1);
  await expect(touchTextPreselection).toHaveAttribute('opacity', '1');
  await expect(touchTextPreselection).not.toHaveClass(/selected-rect-relaxing/);
  await expect(touchTextPreselection.locator('.selected-rect-goo-droplet')).toHaveAttribute('r', '0');
  await expect(touchTextPreselection.locator('.selected-rect-goo-droplet')).toHaveAttribute('opacity', '0');
  const initialPreselectionWidth = Number(await touchTextPreselection.getAttribute('width'));

  await page.locator('#copy').evaluate(element => {
    const range = window.getSelection().getRangeAt(0);
    const finalOffset = element.firstChild.length;
    for(let offset = range.endOffset + 1; offset <= finalOffset; offset++){
      range.setEnd(element.firstChild, offset);
      document.dispatchEvent(new Event('selectionchange'));
    }
  });
  await expect.poll(async () => Number(await touchTextPreselection.getAttribute('width')))
    .toBeGreaterThan(initialPreselectionWidth);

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
  await expect.poll(() => page.locator('#copy').evaluate(element => (
    getComputedStyle(element, '::after').content.includes('data-comment-accent')
  ))).toBe(false);
  await expect(page.locator('#libernote-interact-layer .trigger-area')).toHaveCount(0);

  const rangePreview = page.locator('#libernote-interact-layer').getByRole('dialog', {name: '笔记预览'});
  await expect(page.locator('#libernote-interact-layer .libernote-editor-buttons-touch')).toHaveCount(0);
  await expect(rangePreview).toHaveAttribute('data-preview-editing', 'true');
  const rangeTextEditor = rangePreview.getByRole('textbox', {name: '笔记内容'});
  await rangeTextEditor.fill('长按文本笔记');
  await rangeTextEditor.press('Control+Enter');
  await expect.poll(() => page.locator('#copy').evaluate(element => (
    getComputedStyle(element, '::after').content.includes('data-comment-accent')
  ))).toBe(true);
  const rangePin = page.locator('#libernote-interact-layer').getByRole('button', {name: '查看笔记'});
  await expect(rangePin).toBeVisible();
  await rangePin.click();
  await expect(rangePreview).toContainText('长按文本笔记');

  await page.reload();
  await expect(page.locator('[data-testid="libernote-touch-palette"] .libernote-touch-color').first()).toBeEnabled();
  await expect(rangePin).toBeVisible();
  await rangePin.click();
  await expect(rangePreview).toContainText('长按文本笔记');
});

test('restores a dynamic SPA element and uses DOM as the notebook primary representation', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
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

  let elementNote;
  await expect.poll(async () => {
    elementNote = (await storedNotes(serviceWorker)).find(value => value?.type === 'element' && value.anchor);
    return Boolean(elementNote?.domSnapshot?.html);
  }).toBe(true);

  expect(elementNote.anchor.version).toBe(2);
  expect(elementNote.anchor.attributes['data-testid']).toBe('dynamic-card');
  expect(elementNote.domSnapshot.html).toContain('Dynamic lesson');
  expect(elementNote.domSnapshot.pseudoCss).not.toContain('data:image/svg+xml');
  await page.waitForTimeout(300);
  const settledElementNote = await storedNote(serviceWorker, elementNote.noteid);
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
    const siteKey = note.siteKey ?? note.hostname;
    const setId = note.setId ?? 'default';
    const pageKey = `ln:page-index:${encodeURIComponent(siteKey)}:${encodeURIComponent(setId)}:${encodeURIComponent(note.pathname)}`;
    const page = await new Promise(resolve => chrome.storage.local.get(pageKey, items => resolve(items[pageKey])));
    page.noteIds.push('fallback-screenshot-note');
    const noteKey = `ln:note:${encodeURIComponent(siteKey)}:${encodeURIComponent(setId)}:fallback-screenshot-note`;
    const assetKey = `ln:asset:${encodeURIComponent(siteKey)}:${encodeURIComponent(setId)}:fallback-screenshot-note`;
    await new Promise(resolve => chrome.storage.local.set({
      [pageKey]: page,
      [noteKey]: {
        type: 'element',
        noteid: 'fallback-screenshot-note',
        noteId: 'fallback-screenshot-note',
        siteKey,
        setId,
        hostname: note.hostname,
        pathname: note.pathname,
        anchor: note.anchor,
        style: 'default',
        comment: '',
      },
      [assetKey]: {version:1, encoding:'json', data:{pic:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', domSnapshot:null}},
    }, resolve));
  }, elementNote);
  await notebook.reload();
  await notebook.locator('.note-row').last().click();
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
    return Boolean(note?.anchor);
  }).toBe(true);

  await page.reload();
  await expect.poll(() => card.evaluate(element => element.getBoundingClientRect().width)).toBe(360);
  await expect.poll(() => page.evaluate(() => {
    const source = Array.from(document.head.querySelectorAll('style'))
      .find(style => style.textContent.includes('data:image/svg+xml;utf8'))?.textContent ?? '';
    return Number(source.match(/<svg[^>]*width='([^']+)'/)?.[1] ?? 0);
  })).toBe(360);
});

test('keeps ::after markers on local coordinates across complex layouts', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await seedPositioningNotes(serviceWorker);
  const page = await context.newPage();
  await page.goto(baseUrl);

  const card = page.locator('[data-testid="positioning-card"]');
  await expect.poll(() => card.evaluate(element => getComputedStyle(element, '::after').content !== 'none')).toBe(true);
  const cardMetrics = await card.evaluate(element => {
    const style = getComputedStyle(element, '::after');
    return {
      left: Number.parseFloat(style.left),
      width: Number.parseFloat(style.width),
      offsetWidth: element.offsetWidth,
      offsetLeft: element.offsetLeft,
    };
  });
  expect(Math.abs(cardMetrics.left - cardMetrics.offsetLeft)).toBeLessThanOrEqual(0.6);
  expect(Math.abs(cardMetrics.width - cardMetrics.offsetWidth)).toBeLessThanOrEqual(0.6);

  const scaled = page.locator('[data-testid="scaled-card"]');
  await expect.poll(() => scaled.evaluate(element => getComputedStyle(element, '::after').content !== 'none')).toBe(true);
  const scaledMetrics = await scaled.evaluate(element => {
    const style = getComputedStyle(element, '::after');
    return {
      left: Number.parseFloat(style.left),
      top: Number.parseFloat(style.top),
      width: Number.parseFloat(style.width),
      offsetWidth: element.offsetWidth,
      rectWidth: element.getBoundingClientRect().width,
    };
  });
  expect(Math.abs(scaledMetrics.left)).toBeLessThanOrEqual(0.6);
  expect(Math.abs(scaledMetrics.top)).toBeLessThanOrEqual(0.6);
  expect(Math.abs(scaledMetrics.width - scaledMetrics.offsetWidth)).toBeLessThanOrEqual(0.6);
  expect(Math.abs(scaledMetrics.width - scaledMetrics.rectWidth)).toBeGreaterThan(1);

  const tableCell = page.locator('[data-testid="table-cell"]');
  await expect.poll(() => tableCell.evaluate(element => getComputedStyle(element, '::after').content !== 'none')).toBe(true);
  const tableMetrics = await tableCell.evaluate(element => {
    const style = getComputedStyle(element, '::after');
    return {
      left: Number.parseFloat(style.left),
      top: Number.parseFloat(style.top),
      width: Number.parseFloat(style.width),
      height: Number.parseFloat(style.height),
      offsetWidth: element.offsetWidth,
      offsetHeight: element.offsetHeight,
    };
  });
  expect(Number.isFinite(tableMetrics.left)).toBe(true);
  expect(Number.isFinite(tableMetrics.top)).toBe(true);
  expect(Math.abs(tableMetrics.width - tableMetrics.offsetWidth)).toBeLessThanOrEqual(0.6);
  expect(Math.abs(tableMetrics.height - tableMetrics.offsetHeight)).toBeLessThanOrEqual(0.6);

  const contentsTarget = page.locator('[data-testid="contents-target"]');
  await expect.poll(() => contentsTarget.evaluate(element => {
    const style = getComputedStyle(element, '::after');
    return style.content !== 'none' ? Number.parseFloat(style.width) : 0;
  })).toBeGreaterThan(0);
});

test('refreshes ::after local position after layout changes', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await seedPositioningNotes(serviceWorker);
  const page = await context.newPage();
  await page.goto(baseUrl);
  const card = page.locator('[data-testid="positioning-card"]');
  await expect.poll(() => card.evaluate(element => getComputedStyle(element, '::after').content !== 'none')).toBe(true);
  const before = await card.evaluate(element => ({
    left: Number.parseFloat(getComputedStyle(element, '::after').left),
    offsetLeft: element.offsetLeft,
  }));
  expect(Math.abs(before.left - before.offsetLeft)).toBeLessThanOrEqual(0.6);

  await card.evaluate(element => {
    element.style.marginLeft = '80px';
  });
  await expect.poll(() => card.evaluate(element => Number.parseFloat(getComputedStyle(element, '::after').left)))
    .toBeGreaterThan(before.left + 50);
  const after = await card.evaluate(element => ({
    left: Number.parseFloat(getComputedStyle(element, '::after').left),
    offsetLeft: element.offsetLeft,
  }));
  expect(Math.abs(after.left - after.offsetLeft)).toBeLessThanOrEqual(0.6);
});

test('does not replay the element marker fade after a viewport resize repaint', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await seedPositioningNotes(serviceWorker);
  const page = await context.newPage();
  await page.setViewportSize({width:900, height:620});
  await page.goto(baseUrl);
  const card = page.locator('[data-testid="positioning-card"]');
  await expect.poll(() => card.evaluate(element => getComputedStyle(element, '::after').content !== 'none')).toBe(true);
  await card.evaluate(element => {
    element.style.width = 'calc(100vw - 300px)';
  });
  await expect.poll(() => card.evaluate(element => {
    const markerWidth = Number.parseFloat(getComputedStyle(element, '::after').width);
    return Math.abs(markerWidth - element.offsetWidth);
  })).toBeLessThanOrEqual(0.6);
  await page.waitForTimeout(250);

  const markerPaintReport = page.evaluate(() => new Promise(resolve => {
    const target = document.querySelector('[data-testid="positioning-card"]');
    const styleElement = Array.from(document.head.querySelectorAll('style')).find(style => {
      if(!style.textContent.includes('data:image/svg+xml;utf8')) return false;
      try{
        return Array.from(style.sheet?.cssRules ?? []).some(rule => {
          const selector = rule.selectorText?.replace(/::after\s*$/, '');
          return selector && target.matches(selector);
        });
      }catch(_error){
        return false;
      }
    });
    if(!styleElement) throw new Error('Positioning card marker style was not found');
    const writes = [];
    const observer = new MutationObserver(() => {
      const css = styleElement.textContent;
      writes.push({
        time:performance.now(),
        hasMarker:css.includes('data:image/svg+xml;utf8'),
        markerWidth:Number(css.match(/width:\s*([\d.]+)px/)?.[1] ?? 0),
      });
    });
    observer.observe(styleElement, {childList:true, subtree:true, characterData:true});
    setTimeout(() => {
      observer.disconnect();
      resolve({writes});
    }, 900);
  }));
  await page.setViewportSize({width:760, height:620});
  const report = await markerPaintReport;
  await expect.poll(() => card.evaluate(element => {
    const markerWidth = Number.parseFloat(getComputedStyle(element, '::after').width);
    return Math.abs(markerWidth - 460);
  })).toBeLessThanOrEqual(.6);
  expect(report.writes.filter(write => write.hasMarker)).toHaveLength(1);
});

test('renders SVG element markers inside the owning SVG without changing original graphics', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.locator('main').evaluate(main => {
    main.insertAdjacentHTML('beforeend', `
      <svg data-testid="svg-root-target" viewBox="0 0 240 100" width="240" height="100" style="display:block;margin-top:24px;overflow:visible">
        <rect data-testid="svg-rect-target" x="20" y="12" width="200" height="76" fill="rgb(238,242,255)"></rect>
        <path data-testid="svg-path-target" d="M225 12 H238 V88 H225 Z" fill="rgb(230,230,230)" stroke="rgb(50,60,80)" stroke-width="3"></path>
      </svg>
    `);
  });

  const toggleSelector = async () => {
    await page.keyboard.down('e');
    await page.waitForTimeout(400);
    await page.keyboard.up('e');
    await page.waitForTimeout(200);
  };
  await toggleSelector();
  await page.locator('[data-testid="svg-root-target"]').hover({position: {x: 5, y: 5}});
  await page.getByRole('button', {name: '创建笔记'}).click();
  await toggleSelector();
  await toggleSelector();
  await page.locator('[data-testid="svg-rect-target"]').hover({position: {x: 100, y: 40}});
  await page.getByRole('button', {name: '创建笔记'}).click();
  await page.getByRole('button', {name: '编辑笔记'}).click();
  const svgCommentEditor = page.getByRole('textbox', {name: '笔记内容'});
  await svgCommentEditor.fill('SVG comment accent');
  await svgCommentEditor.press('Control+Enter');
  await toggleSelector();
  await toggleSelector();
  await page.locator('[data-testid="svg-path-target"]').hover({position: {x: 5, y: 40}});
  await page.getByRole('button', {name: '创建笔记'}).click();

  const svg = page.locator('[data-testid="svg-root-target"]');
  await expect.poll(() => svg.locator('[data-libernote-marker="true"]').count()).toBe(3);

  const result = await page.evaluate(() => {
    const svg = document.querySelector('[data-testid="svg-root-target"]');
    const originalChildren = [...svg.children]
      .filter(element => element.getAttribute('data-libernote-marker') !== 'true')
      .map(element => element.outerHTML);
    const targets = ['svg-root-target', 'svg-rect-target', 'svg-path-target'].map(testId => {
      const box = document.querySelector(`[data-testid="${testId}"]`).getBoundingClientRect();
      return {x: box.x, y: box.y, width: box.width, height: box.height};
    });
    const markers = [...svg.querySelectorAll('[data-libernote-marker="true"]')].map(group => {
      const frame = group.querySelector('rect');
      const accent = group.querySelector('[data-comment-accent="true"]');
      const frameBox = frame.getBoundingClientRect();
      return {
        noteid: group.getAttribute('data-libernote-noteid'),
        fill: frame.getAttribute('fill'),
        stroke: frame.getAttribute('stroke'),
        strokeOpacity: frame.getAttribute('stroke-opacity'),
        strokeWidth: frame.getAttribute('stroke-width'),
        rx: frame.getAttribute('rx'),
        frameBox: {x: frameBox.x, y: frameBox.y, width: frameBox.width, height: frameBox.height},
        accent: accent ? {
          stroke: accent.getAttribute('stroke'),
          strokeWidth: accent.getAttribute('stroke-width'),
          strokeLinecap: accent.getAttribute('stroke-linecap'),
          box: (() => {
            const box = accent.getBoundingClientRect();
            return {x: box.x, y: box.y, width: box.width, height: box.height};
          })(),
        } : null,
        parent: group.parentElement === svg,
        pointerEvents: group.getAttribute('pointer-events'),
      };
    });
    return {
      originalChildren,
      currentChildren: [...svg.children]
        .filter(element => element.getAttribute('data-libernote-marker') !== 'true')
        .map(element => element.outerHTML),
      viewBox: svg.getAttribute('viewBox'),
      width: svg.getAttribute('width'),
      height: svg.getAttribute('height'),
      targets,
      markers,
    };
  });

  expect(result.currentChildren).toEqual(result.originalChildren);
  expect(result).toMatchObject({viewBox: '0 0 240 100', width: '240', height: '100'});
  const sortedTargets = [...result.targets].sort((left, right) => right.width - left.width);
  const sortedMarkers = [...result.markers].sort((left, right) => right.frameBox.width - left.frameBox.width);
  for (const [index, marker] of sortedMarkers.entries()) {
    const target = sortedTargets[index];
    expect(marker.parent).toBe(true);
    expect(marker.pointerEvents).toBe('none');
    expect(marker.fill).toMatch(/^url\(#libernote-marker-gradient-/);
    expect(marker.stroke).toMatch(/^rgb\(/);
    expect(marker.strokeOpacity).toBe('0.42');
    expect(marker.strokeWidth).toBe('1.25');
    expect(marker.rx).toBe('12');
    expect(Math.abs(marker.frameBox.x - target.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(marker.frameBox.y - target.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(marker.frameBox.width - target.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(marker.frameBox.height - target.height)).toBeLessThanOrEqual(2);
  }
  const accentedMarkers = sortedMarkers.filter(marker => marker.accent);
  expect(accentedMarkers).toHaveLength(1);
  const accentedMarker = accentedMarkers[0];
  expect(accentedMarker.accent).toMatchObject({
    stroke: accentedMarker.stroke,
    strokeWidth: '3.5',
    strokeLinecap: 'round',
  });
  expect(accentedMarker.accent.box.x).toBeGreaterThan(accentedMarker.frameBox.x + accentedMarker.frameBox.width / 2);
  expect(accentedMarker.accent.box.x + accentedMarker.accent.box.width).toBeLessThan(accentedMarker.frameBox.x + accentedMarker.frameBox.width);
  expect(Math.abs(accentedMarker.accent.box.y - (accentedMarker.frameBox.y + 2.25))).toBeLessThanOrEqual(1);

  await page.locator('[data-testid="svg-path-target"]').hover({position: {x: 5, y: 40}});
  await page.getByRole('button', {name: '删除笔记'}).click();
  await expect.poll(() => svg.locator('[data-libernote-marker="true"]').count()).toBe(2);
});

test('keeps SVG marker geometry at the same CSS-pixel scale as the ::after marker', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.locator('main').evaluate(main => {
    main.insertAdjacentHTML('beforeend', `
      <svg data-testid="scaled-svg-target" viewBox="0 0 120 120" width="240" height="240" style="display:block;margin-top:24px">
        <style>rect { rx: 50% !important; stroke-width: 8px !important; }</style>
        <path data-testid="scaled-svg-path" d="M20 20 H100 V100 H20 Z" fill="rgb(97,218,251)" />
      </svg>
    `);
  });

  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator('[data-testid="scaled-svg-path"]').hover({position: {x: 80, y: 80}});
  await page.getByRole('button', {name: '创建笔记'}).click();
  const scaledEditButton = page.getByRole('button', {name: '编辑笔记'});
  await expect(scaledEditButton).toBeVisible();
  await scaledEditButton.click({force:true});
  const scaledCommentEditor = page.getByRole('textbox', {name: '笔记内容'});
  await scaledCommentEditor.fill('Scaled SVG comment accent');
  await scaledCommentEditor.press('Control+Enter');

  const marker = page.locator('[data-testid="scaled-svg-target"] [data-libernote-marker="true"] rect');
  const accent = page.locator('[data-testid="scaled-svg-target"] [data-libernote-marker="true"] [data-comment-accent="true"]');
  await expect(marker).toHaveCount(1);
  await expect(accent).toHaveCount(1);
  const geometry = await marker.evaluate((frame, accentSelector) => {
    const svg = frame.ownerSVGElement;
    const accent = svg.querySelector(accentSelector);
    const matrix = svg.getScreenCTM();
    const scaleX = Math.hypot(matrix.a, matrix.b);
    const scaleY = Math.hypot(matrix.c, matrix.d);
    const computed = getComputedStyle(frame);
    return {
      x: frame.getAttribute('x'),
      y: frame.getAttribute('y'),
      width: frame.getAttribute('width'),
      height: frame.getAttribute('height'),
      rx: frame.getAttribute('rx'),
      ry: frame.getAttribute('ry'),
      strokeWidth: frame.getAttribute('stroke-width'),
      computedRx: computed.getPropertyValue('rx'),
      computedStrokeWidth: computed.getPropertyValue('stroke-width'),
      accentStrokeWidth: accent.getAttribute('stroke-width'),
      accentY: Number(accent.getAttribute('y1')),
      frameY: Number(frame.getAttribute('y')),
      scaleX,
      scaleY,
    };
  }, '[data-libernote-marker="true"] [data-comment-accent="true"]');

  expect(geometry.scaleX).toBeGreaterThan(1.9);
  expect(geometry.scaleY).toBeGreaterThan(1.9);
  expect(Number(geometry.rx) * geometry.scaleX).toBeCloseTo(12, 1);
  expect(Number(geometry.ry) * geometry.scaleY).toBeCloseTo(12, 1);
  expect(Number(geometry.strokeWidth) * Math.sqrt(geometry.scaleX * geometry.scaleY)).toBeCloseTo(1.25, 1);
  expect(Number(geometry.accentStrokeWidth) * Math.sqrt(geometry.scaleX * geometry.scaleY)).toBeCloseTo(3.5, 1);
  expect((geometry.accentY - geometry.frameY) * geometry.scaleY).toBeCloseTo(2.25, 1);
  expect(geometry.computedRx).not.toContain('%');
  expect(geometry.computedStrokeWidth).toBe(`${geometry.strokeWidth}px`);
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
    return (await storedNotes(serviceWorker)).some(value => value?.domSnapshot?.html?.includes('Show saved details'));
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
    fallbackNote = (await storedNotes(serviceWorker)).find(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'fallback-canvas');
    return fallbackNote?.pic?.startsWith('data:image/webp;base64,');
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
    return (await storedNotes(serviceWorker)).some(value => value?.domSnapshot?.html?.includes('animated-dot'));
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
    return (await storedNotes(serviceWorker)).some(value => value?.domSnapshot?.html?.includes('hover-animated-dot'));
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

async function openPageEditorForTitle(page, interactLayer, targetSelector = '#title') {
  await page.keyboard.down('e');
  await page.waitForTimeout(400);
  await page.keyboard.up('e');
  await page.locator(targetSelector).hover({position: {x: 4, y: 4}});
  await interactLayer.locator('.libernote-editor-buttons > .libernote-button').click();
  await interactLayer.getByRole('button', {name: '编辑笔记'}).click();
  const textEditor = interactLayer.getByRole('textbox', {name: '笔记内容'});
  await expect(textEditor).toBeVisible();
  return textEditor;
}

test('rich text comments round-trip between the page editor and notebook', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');

  const textEditor = await openPageEditorForTitle(page, interactLayer);
  await textEditor.fill('重点内容');
  await textEditor.evaluate(editor => {
    const range = document.createRange();
    range.selectNodeContents(editor);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    editor.focus();
  });
  await interactLayer.getByRole('button', {name: '加粗'}).click();
  await interactLayer.getByRole('button', {name: '插入链接'}).click();
  await interactLayer.getByRole('textbox', {name: '链接地址'}).fill('https://example.com/docs');
  await interactLayer.getByRole('button', {name: '添加链接'}).click();
  await textEditor.press('Enter');
  await textEditor.pressSequentially('要点一');
  await interactLayer.getByRole('button', {name: '无序列表'}).click();
  await textEditor.press('Control+Enter');

  let note;
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    note = Object.values(items).find(value => value?.type === 'element' && value?.comment);
    return Boolean(/<(b|strong)>/.test(note?.comment ?? '')
      && note?.comment?.includes('<a href="https://example.com/docs"')
      && note?.comment?.includes('<ul>'));
  }).toBe(true);
  expect(note.comment).toContain('要点一');
  expect(note.comment).not.toContain('<div');

  const notebook = await context.newPage();
  await notebook.goto(`chrome-extension://${extensionId}/main.html`);
  await notebook.getByRole('button', {name: /重点内容/}).click();
  const commentView = notebook.locator('.note-comment');
  await expect(commentView.locator('b, strong').first()).toHaveText('重点内容');
  await expect(commentView.locator('a')).toHaveAttribute('href', 'https://example.com/docs');
  await expect(commentView.locator('li')).toHaveText('要点一');

  await notebook.getByRole('button', {name: '编辑'}).click();
  const notebookEditor = notebook.getByRole('textbox', {name: '笔记内容'});
  await expect(notebookEditor).toBeVisible();
  await notebookEditor.press('Control+Enter');
  await expect(notebookEditor).toHaveCount(0);

  const saved = await serviceWorker.evaluate(async () => {
    const items = await new Promise(resolve => chrome.storage.local.get(null, resolve));
    return Object.values(items).find(value => value?.comment);
  });
  expect(saved.comment).toMatch(/<(b|strong)>/);
  expect(saved.comment).toContain('<a href="https://example.com/docs"');
  expect(saved.comment).toContain('<ul>');
});

test('does not save or duplicate text when Enter is pressed during IME composition', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');

  const textEditor = await openPageEditorForTitle(page, interactLayer);
  await page.keyboard.insertText('中文');
  await textEditor.evaluate(editor => {
    editor.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true}));
    editor.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 229,
      which: 229,
      isComposing: true,
      bubbles: true,
      cancelable: true,
    }));
  });

  const before = await serviceWorker.evaluate(() => new Promise(resolve => {
    chrome.storage.local.get(null, items => {
      resolve(Object.values(items).find(value => value?.type === 'element')?.comment ?? '');
    });
  }));
  expect(before).toBe('');
  await expect(textEditor).toBeVisible();

  await page.keyboard.insertText('测试');
  await textEditor.evaluate(editor => {
    editor.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true}));
  });
  await textEditor.press('Control+Enter');

  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).find(value => value?.type === 'element')?.comment;
  }).toBe('中文测试');
});

test('sanitizes rich pasted HTML before saving a comment', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  const page = await context.newPage();
  await page.goto(baseUrl);
  const interactLayer = page.locator('#libernote-interact-layer');

  const textEditor = await openPageEditorForTitle(page, interactLayer);
  await textEditor.evaluate(editor => {
    const transfer = new DataTransfer();
    transfer.setData('text/html', '<p onclick="steal()" style="color:red">safe <script>alert(1)</script>'
      + '<b>bold</b><a href="javascript:bad()">bad</a><a href="https://ok.example">ok</a></p>');
    editor.dispatchEvent(new ClipboardEvent('paste', {
      clipboardData: transfer,
      bubbles: true,
      cancelable: true,
    }));
  });
  await textEditor.press('Control+Enter');

  let note;
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    note = Object.values(items).find(value => value?.comment);
    return Boolean(note?.comment?.includes('<b>bold</b>') && note?.comment?.includes('https://ok.example'));
  }).toBe(true);
  expect(note.comment).not.toContain('script');
  expect(note.comment).not.toContain('onclick');
  expect(note.comment).not.toContain('style=');
  expect(note.comment).not.toContain('javascript:');
});
