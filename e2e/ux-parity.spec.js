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

async function seedNotebook(serviceWorker) {
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.set({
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
      favorite: false, style: 'blue', anchor: {text: 'Cache invalidation'},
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
      createdAt: '2026-08-03T09:00:00.000Z', updatedAt: '2026-08-04T11:20:00.000Z',
    },
    'note-api': {
      type: 'element', noteid: 'note-api', hostname: 'docs.example.com', pathname: '/api',
      url: 'https://docs.example.com/api', title: 'Storage API 约束',
      comment: '所有笔记元数据必须通过统一存储入口更新。', tags: ['架构'],
      favorite: false, style: 'green', anchor: {text: 'NotesStorage'},
      createdAt: '2026-08-02T08:00:00.000Z', updatedAt: '2026-08-04T10:10:00.000Z',
    },
    'note-launch': {
      type: 'range', noteid: 'note-launch', hostname: 'news.example.com', pathname: '/story',
      url: 'https://news.example.com/story', title: '产品发布摘要',
      comment: '整理发布说明中的关键变化和后续验证清单。', text: 'Launch notes', tags: ['阅读'],
      favorite: false, style: 'yellow',
      createdAt: '2026-08-01T07:00:00.000Z', updatedAt: '2026-08-04T09:00:00.000Z',
    },
  }, resolve)));
}

async function seedPositioningNotes(serviceWorker) {
  const hostname = '127.0.0.1';
  const pathname = '/';
  const pageKey = hostname + pathname;
  const notes = {
    'pos-card': {
      type: 'element', noteid: 'pos-card', hostname, pathname,
      cssSelector: '[data-testid="positioning-card"]', style: 'blue', comment: '',
      title: '', tags: [], favorite: false, url: `http://${hostname}/`,
      createdAt: '2026-08-07T00:00:00.000Z', updatedAt: '2026-08-07T00:00:00.000Z',
    },
    'pos-scaled': {
      type: 'element', noteid: 'pos-scaled', hostname, pathname,
      cssSelector: '[data-testid="scaled-card"]', style: 'green', comment: '',
      title: '', tags: [], favorite: false, url: `http://${hostname}/`,
      createdAt: '2026-08-07T00:00:00.000Z', updatedAt: '2026-08-07T00:00:00.000Z',
    },
    'pos-table': {
      type: 'element', noteid: 'pos-table', hostname, pathname,
      cssSelector: '[data-testid="table-cell"]', style: 'yellow', comment: '',
      title: '', tags: [], favorite: false, url: `http://${hostname}/`,
      createdAt: '2026-08-07T00:00:00.000Z', updatedAt: '2026-08-07T00:00:00.000Z',
    },
    'pos-contents': {
      type: 'element', noteid: 'pos-contents', hostname, pathname,
      cssSelector: '[data-testid="contents-target"]', style: 'default', comment: '',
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
  if (process.env.LIBERNOTE_CONTENT_DESKTOP_CAPTURE) {
    await page.screenshot({path: process.env.LIBERNOTE_CONTENT_DESKTOP_CAPTURE, animations: 'disabled'});
  }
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
  await expect(edgeGlow).toHaveClass(/slideDownToOut/);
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
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get('note-cache', resolve)));
    const note = items['note-cache'];
    return {title: note?.title, comment: note?.comment, tags: note?.tags, style: note?.style};
  }).toEqual({
    title: '缓存一致性排查',
    comment: '确认缓存键、失效事件与回源请求。',
    tags: ['调试', '前端', '性能'],
    style: 'green',
  });

  await notebook.getByRole('button', {name: '收藏', exact: true}).click();
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get('note-cache', resolve)));
    return items['note-cache']?.favorite;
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
  await expect.poll(() => page.locator('[data-testid="dynamic-card"]').evaluate(element => (
    getComputedStyle(element, '::after').content.includes('data-comment-accent')
  ))).toBe(false);

  await textEditor.fill('触屏笔记');
  await textEditor.press('Control+Enter');
  await expect.poll(async () => {
    const items = await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.get(null, resolve)));
    return Object.values(items).find(value => value?.type === 'element' && value?.anchor?.attributes?.['data-testid'] === 'dynamic-card')?.comment;
  }).toBe('触屏笔记');
  await expect.poll(() => page.locator('[data-testid="dynamic-card"]').evaluate(element => {
    const content = getComputedStyle(element, '::after').content;
    return content.includes('data-comment-accent') && content.includes("stroke-width='3'");
  })).toBe(true);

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
  await mobileEditor.getByRole('button', {name: '新绿'}).click();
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

test('does not restart other note animations when creating or recoloring a note', async () => {
  const serviceWorker = context.serviceWorkers()[0];
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.set({
    '127.0.0.1/': {notelist: ['existing-note']},
    'existing-note': {
      type: 'element',
      noteid: 'existing-note',
      style: 'blue',
      comment: '已有笔记',
      cssSelector: '#title',
      pathname: '/',
      hostname: '127.0.0.1',
    },
  }, resolve)));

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
  const editor = page.locator('#libernote-interact-layer .libernote-editor-buttons-touch');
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

  const rangeEditor = page.locator('#libernote-interact-layer .libernote-editor-buttons-touch');
  await rangeEditor.getByRole('button', {name: '编辑笔记'}).click();
  const rangeTextEditor = rangeEditor.getByRole('textbox', {name: '笔记内容'});
  await rangeTextEditor.fill('长按文本笔记');
  await rangeTextEditor.press('Control+Enter');
  await expect.poll(() => page.locator('#copy').evaluate(element => (
    getComputedStyle(element, '::after').content.includes('data-comment-accent')
  ))).toBe(true);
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
