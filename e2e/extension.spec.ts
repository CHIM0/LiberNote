import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';

let server: Server;
let context: BrowserContext;
let baseUrl: string;

test.beforeAll(async () => {
  server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(
      `<!doctype html><html><body><main><h1 id="title">LiberNote fixture</h1><p id="copy">Selectable modern text</p></main></body></html>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Fixture server failed');
  baseUrl = `http://127.0.0.1:${address.port}`;

  const extensionPath = path.resolve('.output/chrome-mv3');
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
});

test.afterAll(async () => {
  await context.close();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error === undefined ? resolve() : reject(error))),
  );
});

test('covers element and text notes, route changes, notebook, and backup restore', async () => {
  const page = await context.newPage();
  await page.goto(baseUrl);
  const toolbar = page.locator('libernote-ui').getByRole('toolbar', { name: 'LiberNote' });
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole('button', { name: '开启笔记' }).click();
  await page.locator('#title').hover();
  await page.locator('libernote-ui').getByRole('button', { name: '创建笔记' }).click();
  await expect(
    page.locator('libernote-ui').getByRole('button', { name: '打开笔记', exact: true }),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.locator('libernote-ui').getByRole('button', { name: '打开笔记', exact: true }),
  ).toBeVisible();

  await page.locator('libernote-ui').getByRole('button', { name: '开启笔记' }).click();
  await page.locator('#copy').evaluate((element) => {
    const text = element.firstChild;
    if (text === null) throw new Error('Fixture text is missing');
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 10);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.locator('libernote-ui').getByRole('button', { name: '创建笔记' }).click();
  const editButton = page.locator('libernote-ui').getByRole('button', { name: '编辑批注' });
  await editButton.click();
  const comment = page.locator('libernote-ui').getByRole('textbox', { name: '笔记批注' });
  await comment.fill('文本批注');
  await comment.dispatchEvent('compositionstart');
  await comment.press('Enter');
  await expect(comment).toBeVisible();
  await comment.dispatchEvent('compositionend');
  await comment.press('Enter');
  await expect(comment).toHaveCount(0);
  await page.locator('libernote-ui').getByRole('button', { name: 'green' }).click();
  await expect(
    page.locator('libernote-ui').getByRole('button', { name: '打开笔记', exact: true }),
  ).toHaveCount(2);

  await page.evaluate(() => {
    window.history.pushState({}, '', '/next');
    document.body.append(document.createElement('hr'));
  });
  await expect(
    page.locator('libernote-ui').getByRole('button', { name: '打开笔记', exact: true }),
  ).toHaveCount(0);
  await page.goBack();
  await expect(
    page.locator('libernote-ui').getByRole('button', { name: '打开笔记', exact: true }),
  ).toHaveCount(2);

  const pageCount = context.pages().length;
  await page.locator('libernote-ui').getByRole('button', { name: '打开笔记本' }).click();
  await expect.poll(() => context.pages().length).toBe(pageCount + 1);
  const notebook = context.pages().at(-1)!;
  await expect(notebook.getByText('example.invalid')).toHaveCount(0);
  await expect(notebook.getByText('127.0.0.1')).toBeVisible();
  await expect(notebook.locator('.note-card')).toHaveCount(2);
  await expect(notebook.getByText('文本批注')).toBeVisible();

  const downloadPromise = notebook.waitForEvent('download');
  await notebook.getByRole('button', { name: '导出备份' }).click();
  const download = await downloadPromise;
  const backupPath = await download.path();
  if (backupPath === null) throw new Error('Backup download did not produce a file');
  await notebook.locator('input[type="file"]').setInputFiles(backupPath);
  await expect(notebook.getByRole('status')).toContainText('已导入 2 条笔记');
});
