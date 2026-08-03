# LiberNote

LiberNote 是一个 local-first Chrome 扩展，用来在网页元素和文本范围上记录笔记。笔记保存在扩展本地存储中，再次访问页面时会恢复显示。

## 功能

- 为网页元素和选中的文字创建笔记
- 添加批注并使用四种颜色标记
- 在刷新和 SPA 路由切换后恢复笔记
- 按站点和路径浏览本地笔记本
- 从笔记本打开原页面
- 导入、导出版本化 JSON 备份

## 本地开发

要求 Node.js 22 和 npm 10 或更新版本。

```bash
nvm use
npm ci
npm run check
npm run dev
```

WXT 会启动专用 Chromium 开发实例并加载扩展。也可以打开 `chrome://extensions`，启用开发者模式，选择“加载已解压的扩展程序”，加载 `.output/chrome-mv3`。

生产构建：

```bash
npm run build
```

## 使用

网页右下角的左侧按钮打开本地笔记本，右侧按钮开启或关闭标注模式。也可以长按 `e` 约 500 毫秒切换标注模式。

开启后移动鼠标选择元素，或拖动选择文字；创建笔记后可以修改颜色、批注或删除。编辑批注时按 Enter 保存，Shift+Enter 换行。

## 数据说明

现代化版本使用全新的 v1 存储和备份格式，不读取 2026 重构前的 `hostnamelist` 数据或旧备份文件。所有数据仍只保存在 `chrome.storage.local`。

开发架构、测试命令和存储协议参见 [DEVELOPMENT.md](DEVELOPMENT.md)。
