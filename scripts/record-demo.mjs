import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const demoPagePath = path.join(root, 'docs/demo/demo-page.html');
const outputDir = path.join(root, 'docs/demo');
const FRAME_INTERVAL_MS = 100; // 10 fps

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function makeFrames() {
  const dir = mkdtempSync(path.join(tmpdir(), 'libernote-frames-'));
  let index = 0;
  return {
    dir,
    async shot(page) {
      index += 1;
      await page.screenshot({ path: path.join(dir, String(index).padStart(4, '0') + '.png') });
    },
  };
}

async function hold(page, frames, milliseconds) {
  const count = Math.round(milliseconds / FRAME_INTERVAL_MS);
  for (let i = 0; i < count; i += 1) {
    await frames.shot(page);
    await page.waitForTimeout(FRAME_INTERVAL_MS);
  }
}

function makeGif(framesDir, outputFile, width) {
  const filter = [
    `fps=10`,
    `scale=${width}:-1:flags=lanczos`,
    `split[s0][s1]`,
    `[s0]palettegen=stats_mode=diff[p]`,
    `[s1][p]paletteuse=dither=bayer:bayer_scale=5`,
  ].join(',');
  run('ffmpeg', [
    '-y',
    '-framerate', '10',
    '-i', path.join(framesDir, '%04d.png'),
    '-vf', filter,
    '-loop', '0',
    outputFile,
  ]);
}

async function startDemoServer() {
  const html = readFileSync(demoPagePath, 'utf8');
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server;
}

async function launchExtension() {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${path.join(root, 'build')}`,
      `--load-extension=${path.join(root, 'build')}`,
    ],
  });
  const serviceWorker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const extensionId = new URL(serviceWorker.url()).host;
  return { context, serviceWorker, extensionId };
}

async function clearStorage(serviceWorker) {
  await serviceWorker.evaluate(() => new Promise(resolve => chrome.storage.local.clear(resolve)));
}

async function recordDesktop({ context, serviceWorker, baseUrl, extensionId, frames }) {
  await clearStorage(serviceWorker);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  const interact = page.locator('#libernote-interact-layer');
  await page.goto(baseUrl);
  await interact.locator('.libernote-editor').waitFor({ state: 'visible' });
  await hold(page, frames, 1400);

  // 1. 长按 e 进入笔记模式，悬停选中元素卡片
  await page.keyboard.down('e');
  await page.waitForTimeout(420);
  await page.keyboard.up('e');
  await hold(page, frames, 700);

  const card = page.locator('[data-testid="demo-card-a"]');
  const cardBox = await card.boundingBox();
  await page.mouse.move(cardBox.x + 12, cardBox.y + 12, { steps: 4 });
  await hold(page, frames, 1500);

  // 2. 创建元素笔记并打开批注编辑器
  await interact.getByRole('button', { name: '创建笔记' }).click();
  await hold(page, frames, 900);
  await interact.getByRole('button', { name: '编辑笔记' }).click();
  await hold(page, frames, 500);

  const textEditor = interact.getByRole('textbox', { name: '笔记内容' });
  await textEditor.pressSequentially('本地优先，专注阅读', { delay: 150 });
  await textEditor.evaluate(editor => {
    const range = document.createRange();
    range.selectNodeContents(editor);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    editor.focus({ preventScroll: true });
  });
  await interact.getByRole('button', { name: '加粗' }).click();
  await hold(page, frames, 900);
  await textEditor.press('Control+Enter');
  await hold(page, frames, 1300);

  // 3. 划选一段文字，创建文本笔记
  const paragraph = page.locator('[data-testid="demo-paragraph"]');
  const paragraphBox = await paragraph.boundingBox();
  const startX = paragraphBox.x + 24;
  const endX = paragraphBox.x + paragraphBox.width - 30;
  const dragY = paragraphBox.y + paragraphBox.height * 0.42;
  await page.mouse.move(startX, dragY, { steps: 4 });
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) {
    await page.mouse.move(startX + ((endX - startX) * i) / 10, dragY, { steps: 2 });
    await frames.shot(page);
    await page.waitForTimeout(70);
  }
  await page.mouse.up();
  await hold(page, frames, 900);

  await interact.getByRole('button', { name: '创建笔记' }).click();
  await hold(page, frames, 800);
  await interact.getByRole('button', { name: '编辑笔记' }).click();
  const rangeEditor = interact.getByRole('textbox', { name: '笔记内容' });
  await rangeEditor.pressSequentially('这个观点值得再读一遍', { delay: 140 });
  await rangeEditor.press('Control+Enter');
  await hold(page, frames, 1300);

  // 4. 关闭笔记模式，悬停查看笔记预览，展示笔记位置轨道
  await page.keyboard.down('e');
  await page.waitForTimeout(140);
  await page.keyboard.up('e');
  await hold(page, frames, 700);

  await card.hover({ position: { x: 12, y: 12 } });
  await hold(page, frames, 1800);
  await page.mouse.move(40, 40, { steps: 3 });
  await hold(page, frames, 700);

  const railTrigger = interact.getByRole('button', { name: '展开笔记位置轨道' });
  await railTrigger.click();
  await hold(page, frames, 1400);
  await interact.getByRole('button', { name: '收起笔记位置轨道' }).click();
  await hold(page, frames, 600);

  // 5. 重载页面，展示笔记自动恢复
  await page.reload();
  await interact.locator('.libernote-editor').waitFor({ state: 'visible' });
  await hold(page, frames, 1800);
  await card.hover({ position: { x: 12, y: 12 } });
  await hold(page, frames, 1600);
  await page.mouse.move(40, 40, { steps: 3 });
  await hold(page, frames, 500);

  // 6. 打开笔记本页：列表、搜索与详情
  let notebook = null;
  try {
    const notebookPromise = context.waitForEvent('page', { timeout: 8000 });
    await interact.getByRole('button', { name: '打开笔记列表', exact: true }).click();
    notebook = await notebookPromise;
  } catch (error) {
    console.warn(`在页面内打开笔记本失败（${error.message}），改为直接打开扩展笔记本页。`);
    notebook = await context.newPage();
    await notebook.goto(`chrome-extension://${extensionId}/main.html`);
  }
  await notebook.waitForLoadState();
  await notebook.setViewportSize({ width: 1280, height: 800 });
  await notebook.locator('.note-row').first().waitFor({ state: 'visible' });
  await hold(notebook, frames, 1500);

  const search = notebook.getByRole('textbox', { name: '搜索全部笔记' });
  await search.fill('再读一遍');
  await hold(notebook, frames, 1400);
  await notebook.getByRole('button', { name: '清空搜索' }).click();
  await hold(notebook, frames, 700);
  await notebook.getByRole('button', { name: /再读一遍/ }).click();
  await hold(notebook, frames, 1600);

  await notebook.close();
  await page.close();
}

async function slowDrag(page, frames, from, to, steps = 10, waitMs = 40) {
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(
      Math.round(from.x + ((to.x - from.x) * i) / steps),
      Math.round(from.y + ((to.y - from.y) * i) / steps),
    );
    await frames.shot(page);
    await page.waitForTimeout(waitMs);
  }
}

async function recordDesktopSelection({ context, serviceWorker, baseUrl, frames }) {
  await clearStorage(serviceWorker);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  const interact = page.locator('#libernote-interact-layer');
  await page.goto(baseUrl);
  await interact.locator('.libernote-editor').waitFor({ state: 'visible' });
  await hold(page, frames, 1300);

  // 进入笔记模式
  await page.keyboard.down('e');
  await page.waitForTimeout(420);
  await page.keyboard.up('e');
  await hold(page, frames, 700);

  const cardA = page.locator('[data-testid="demo-card-a"]');
  const cardB = page.locator('[data-testid="demo-card-b"]');
  const paragraph = page.locator('[data-testid="demo-paragraph"]');
  const boxA = await cardA.boundingBox();
  const boxB = await cardB.boundingBox();
  const boxP = await paragraph.boundingBox();
  if (!boxA || !boxB || !boxP) {
    throw new Error('演示页元素不可见，无法录制选区流动场景');
  }

  // 1. 选中左侧卡片
  await page.mouse.move(boxA.x + 14, boxA.y + 14, { steps: 5 });
  await hold(page, frames, 1600);

  // 2. 从卡片 A 底部慢速拖出，液滴随指针分离后瞬移到卡片 B，预选框随之流过去
  const centerA = { x: boxA.x + boxA.width * 0.5, y: boxA.y + boxA.height * 0.5 };
  const detachA = { x: centerA.x, y: boxA.y + boxA.height + 34 };
  await slowDrag(page, frames, centerA, detachA, 10, 40);
  await page.mouse.move(boxB.x + boxB.width * 0.5, boxB.y + boxB.height * 0.5);
  await page.waitForTimeout(250);
  await hold(page, frames, 1500);

  // 3. 从卡片 B 底部拖出，再流向下方宽幅段落，选框随尺寸变化
  const centerB = { x: boxB.x + boxB.width * 0.5, y: boxB.y + boxB.height * 0.5 };
  const detachB = { x: centerB.x, y: boxB.y + boxB.height + 40 };
  await slowDrag(page, frames, centerB, detachB, 10, 40);
  await page.mouse.move(boxP.x + 80, boxP.y + boxP.height * 0.4);
  await page.waitForTimeout(250);
  await hold(page, frames, 1600);

  // 4. 从段落底部拖出，再流回左侧卡片
  const paragraphPoint = { x: boxP.x + 80, y: boxP.y + boxP.height * 0.4 };
  const detachP = { x: boxP.x + 80, y: boxP.y + boxP.height + 34 };
  await slowDrag(page, frames, paragraphPoint, detachP, 10, 40);
  // 用带步进的移动回到卡片 A，避免瞬移触发快速扫过而不再选中元素
  await page.mouse.move(boxA.x + 14, boxA.y + 14, { steps: 14 });
  await page.waitForTimeout(300);
  await hold(page, frames, 1400);

  // 退出笔记模式
  await page.keyboard.down('e');
  await page.waitForTimeout(140);
  await page.keyboard.up('e');
  await hold(page, frames, 600);
  await page.close();
}

async function recordMobile({ context, serviceWorker, baseUrl, frames }) {
  await clearStorage(serviceWorker);
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const interact = page.locator('#libernote-interact-layer');
  await page.goto(baseUrl);
  const palette = interact.locator('[data-testid="libernote-touch-palette"]');
  await palette.locator('.libernote-touch-color').first().waitFor({ state: 'visible' });
  await hold(page, frames, 1500);

  // 1. 拖动颜色到元素卡片上，创建触屏笔记
  const blue = palette.locator('[data-color="blue"]');
  const cardBox = await page.locator('[data-testid="demo-card-a"]').boundingBox();
  const targetPoint = { x: cardBox.x + 10, y: cardBox.y + 10 };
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
  await frames.shot(page);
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
  await frames.shot(page);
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
  await hold(page, frames, 1300);

  const mobileEditor = interact.getByRole('textbox', { name: '笔记内容' });
  await mobileEditor.pressSequentially('触屏随手记', { delay: 150 });
  await mobileEditor.press('Control+Enter');
  await hold(page, frames, 1300);

  // 2. 关闭预览，点击页面上的笔记图钉重新查看
  await interact.getByRole('button', { name: '关闭笔记预览' }).click();
  await hold(page, frames, 700);
  const notePin = interact.getByRole('button', { name: '查看笔记' });
  await notePin.click();
  await hold(page, frames, 1400);
  await interact.getByRole('button', { name: '关闭笔记预览' }).click();
  await hold(page, frames, 500);

  // 3. 展示触屏笔记位置轨道
  const railTrigger = palette.locator('.libernote-touch-rail-button');
  await railTrigger.click();
  await hold(page, frames, 1200);
  await railTrigger.click();
  await hold(page, frames, 600);

  // 4. 长按选文，创建文本笔记
  const paragraph = page.locator('[data-testid="demo-paragraph"]');
  await paragraph.evaluate(element => {
    const node = element.firstChild;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, Math.min(36, node.textContent.length));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await paragraph.dispatchEvent('mouseup');
  await hold(page, frames, 800);
  const textAction = interact.getByRole('button', { name: '创建笔记' });
  await textAction.evaluate(button => {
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
  await hold(page, frames, 1100);
  const rangeEditor = interact.getByRole('textbox', { name: '笔记内容' });
  await rangeEditor.pressSequentially('划线摘录', { delay: 150 });
  await rangeEditor.press('Control+Enter');
  await hold(page, frames, 1200);
  await interact.getByRole('button', { name: '关闭笔记预览' }).click();
  await hold(page, frames, 500);

  // 5. 重载页面，展示笔记恢复
  await page.reload();
  await palette.locator('.libernote-touch-color').first().waitFor({ state: 'visible' });
  await hold(page, frames, 2000);
  await notePin.first().click();
  await hold(page, frames, 1500);

  await page.close();
}

async function main() {
  mkdirSync(outputDir, { recursive: true });
  run('npm', ['run', 'build']);
  const server = await startDemoServer();
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  let context = null;
  const frameDirs = [];
  try {
    const launched = await launchExtension();
    context = launched.context;

    const only = process.env.RECORD_DEMO_ONLY;
    if (!only || only === 'selection') {
      const selectionFrames = makeFrames();
      frameDirs.push(selectionFrames.dir);
      await recordDesktopSelection({
        context,
        serviceWorker: launched.serviceWorker,
        baseUrl,
        frames: selectionFrames,
      });
      makeGif(selectionFrames.dir, path.join(outputDir, 'desktop-selection-demo.gif'), 960);
    }

    if (!only || only === 'desktop') {
      const desktopFrames = makeFrames();
      frameDirs.push(desktopFrames.dir);
      await recordDesktop({
        context,
        serviceWorker: launched.serviceWorker,
        baseUrl,
        extensionId: launched.extensionId,
        frames: desktopFrames,
      });
      makeGif(desktopFrames.dir, path.join(outputDir, 'desktop-demo.gif'), 960);
    }

    if (!only || only === 'mobile') {
      const mobileFrames = makeFrames();
      frameDirs.push(mobileFrames.dir);
      await recordMobile({
        context,
        serviceWorker: launched.serviceWorker,
        baseUrl,
        frames: mobileFrames,
      });
      makeGif(mobileFrames.dir, path.join(outputDir, 'mobile-demo.gif'), 390);
    }
  } finally {
    if (context) await context.close();
    await new Promise(resolve => server.close(resolve));
    for (const dir of frameDirs) rmSync(dir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
