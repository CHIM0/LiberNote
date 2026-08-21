# LiberNote

LiberNote 是一款本地优先的浏览器扩展，可作为 Chrome 扩展或 Safari Web Extension，让你直接在网页原文上做笔记：选中一段文字、框住一个元素，写下自己的想法，下次打开同一个页面时，笔记会回到原来的位置。

> 当前为功能验证版本：核心的网页批注、笔记恢复、笔记本管理与备份已经可用；云同步、更完善的重定位算法等仍在规划中。

## 功能与特色

- **元素笔记与文本笔记**：悬停选中页面上的卡片、图片、标题等元素，或划取一段文字，都可以直接做笔记；笔记以标记叠加在页面上，不修改网页本身。
- **丝滑的预选动画**：进入笔记模式后，预选框会像液体一样在不同元素之间自然流动、拖拽分离并融入下一个选框，选目标本身也是一种流畅的交互。
- **富文本批注**：批注支持加粗、斜体、下划线、删除线、行内代码、链接、标题与列表；`Enter` 换行，`Ctrl/⌘ + Enter` 完成编辑，失焦时自动保存。
- **桌面与触屏双端体验**：桌面端用鼠标划选、长按 `e` 或点击开关进入笔记模式；移动端用调色板把颜色拖到元素上，或长按选文，即可创建笔记。
- **笔记自动恢复**：笔记保存在本地，重访页面时自动回到原文位置；前端路由（`pushState`/`replaceState`/hash）变化与 DOM 变化后也会尝试重新定位，适合单页应用。
- **DOM 快照兜底**：元素笔记会保存经过净化的 DOM 快照，画布、视频、超大子树等无法可靠截图的场景也有可用的页面预览。
- **笔记本页**：按站点与路径整理笔记，支持全文搜索、按网站/类型/标签/颜色/收藏/挂载状态筛选，可编辑标题、标签、颜色，并可一键跳回原页面定位。
- **本地优先与隐私**：所有数据存储在当前浏览器本地（`chrome.storage.local`），支持 JSON 备份导出与导入；Chrome 构建申请 `storage`、`tabs`、`downloads`、`alarms`，Safari Web Extension 使用 `storage`、`tabs`、`alarms`、`unlimitedStorage`，不申请 `downloads`。Chrome、macOS Safari 与 iOS Safari 之间不会自动同步数据。

## 演示

### 桌面端/移动端 · 选区流动

![桌面端选区流动演示](docs/demo/desktop-selection-demo.gif)
![移动端选区流动演示](docs/demo/mobile-selection-demo.gif)

桌面端进入笔记模式后移动鼠标，预选框会在不同元素之间自然流动，并在拖出元素时分离出液滴、随指针融入下一个选框。

移动端则拖动图钉，以移动预选框。

### 桌面端 · 完整笔记流程

![桌面端演示](docs/demo/desktop-demo.gif)

桌面端流程：进入笔记模式 → 悬停选中元素创建笔记 → 写入富文本批注 → 划选文字创建文本笔记 → 查看笔记预览与位置轨道 → 重载页面后笔记自动恢复 → 在笔记本页中搜索与管理。

### 移动端

![移动端演示](docs/demo/mobile-demo.gif)

移动端流程：把调色板颜色拖到元素上创建笔记 → 在触屏预览中补充批注 → 长按选文创建文本笔记 → 重载页面后笔记恢复。

## 编译与安装

### 前置条件

- Node.js 22（`>= 20.19` 亦可，见 [.nvmrc](.nvmrc)）
- npm 10 或更高版本
- 基于 Chromium 的浏览器（Chrome；Edge 也能安装，可能有兼容问题）
- Safari Web Extension 的最低版本为 Safari 16.4；Apple 宿主 App 的部署目标为 macOS 12.0 与 iOS/iPadOS 16.4。

### 从源码构建

```bash
nvm use       # 可选，切换到项目指定的 Node 版本
npm ci
npm run build
```

`npm run build`（默认目标）与 `npm run build:chrome` 都生成 Chrome 构建，产物位于 `build` 目录。Safari Web Extension 的两个目标分别使用：

```bash
npm run build:safari:macos   # .output/safari/macos
npm run build:safari:ios     # .output/safari/ios
npm run build:safari         # 依次生成以上两个目录
```

需要一次生成当前账号能力范围内的可安装开发产物时，运行：

```bash
npm run build:installables
```

产物统一位于 `.output/installables/`：Chrome 可加载目录与 ZIP、macOS 未签名 Debug App 与 ZIP、iOS Simulator Debug App 与 ZIP，以及 Personal Team 开发签名的 iOS 真机 IPA。命令会根据主 App 与 Safari 扩展现有的 Provisioning Profiles 自动识别 Apple Development Team，无需传参；真机 IPA 需要设备开启开发者模式，Provisioning Profile 通常七天过期。

每次构建还会生成 `.output/installables/artifacts.json`，记录各产物用途和 SHA-256。macOS 未签名版本仍需在 Safari 中允许未签名扩展。

### 安装到浏览器

1. 打开 `chrome://extensions`（Edge 为 `edge://extensions`）；
2. 打开右上角的「开发者模式」；
3. 点击「加载已解压的扩展程序」；
4. 选择本仓库中的 `build` 目录，完成安装。

也可以把 `build` 目录压缩成 zip 分发：解压后按同样的方式加载即可。扩展目前尚未上架应用商店。

### Safari Web Extension

Safari 目标需要一个宿主 App。仓库已包含官方 packager 生成并定制的组合工程
[`apple/Generated/LiberNote/LiberNote.xcodeproj`](apple/Generated/LiberNote/LiberNote.xcodeproj)。其中两个扩展资源目录是构建生成物并被 Git 忽略；运行 `npm run build:apple` 会重新构建并同步它们。

```bash
npm run build:apple
npm run apple:preflight
npm run apple:customize
```

需要从官方 packager 重新生成工程时，运行 `npm run apple:bootstrap`；该命令会**删除并重建** `apple/Generated`，只应在明确需要重新生成时使用。`npm run apple:customize` 可在现有工程上重新应用确定性的项目与资源定制。`apple:preflight` 检查 Safari 资源和完整 Xcode 工具链。

需要安装并选中完整 Xcode。在 Xcode 中打开上述 `.xcodeproj`，再在 Safari 设置中启用扩展，并为要使用的站点授予网站访问权限：macOS Safari 在「Safari → 设置 → 扩展」中操作，iOS/iPadOS 在「设置 → Apps → Safari → 扩展」中操作。实体 iOS/iPadOS 设备运行需要 Apple Developer Program 与签名配置；模拟器运行需要已安装对应的 iOS runtime。

当前环境已通过 unsigned generic macOS 与 iOS `xcodebuild` 构建；但没有可用的代码签名身份或 iOS simulator runtime，因此未声称已完成签名设备/模拟器运行验证。`npm run test:apple` 仍只检查脚手架约束。Safari Web Extension 的批注、笔记本、页面定位、导入与导出面向 macOS 与 iOS 两个目标；macOS Safari 保留本地 Agent sidecar，iOS 会隐藏/禁用 Agent。

### 开发模式

```bash
npm run dev
```

开发产物位于 `dev` 目录，background 会在重新编译后自动重载；安装方式与上面相同，加载 `dev` 目录即可。更详细的开发说明见 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 使用教程

1. 打开任意网页，右下角会出现 LiberNote 悬浮栏：
   - 左侧按钮打开笔记本页；
   - 电源按钮开启/关闭笔记模式，也可以在桌面端长按 `e` 切换。
2. **桌面端做笔记**：开启模式后，移动鼠标悬停元素会出现动画选框，点击「创建笔记」即可标记；划选一段文字同样可以创建文本笔记。创建后可以点击「编辑笔记」写批注、切换颜色或删除。
3. **移动端做笔记**：点击调色板中的颜色，拖到目标元素上松手即可创建元素笔记；长按正文会触发原生文字选区，再点击「创建笔记」即可创建文本笔记。
4. **查看与管理**：点击页面上的笔记图钉或展开右侧位置轨道可以快速预览；重访页面时笔记会自动恢复。打开笔记本页可以搜索、筛选、编辑标题与标签、收藏笔记，或点击「定位到原页面」回到笔记所在位置。
5. **备份**：在笔记本页可以导出全部笔记为 JSON 文件，也可以导入之前导出的备份；导入前会进行数据校验。

## 开发与验证

```bash
npm test              # 单元测试
npm run build         # 生产构建
npm run test:e2e      # 端到端测试（会先构建）
npm run record:demo   # 重新录制桌面端/移动端演示 GIF（需要本机安装 ffmpeg）
```

## Agent 与 MCP

Chrome 与 macOS Safari 可以通过本地 MCP sidecar 连接 Codex 或其他支持 stdio MCP 的桌面 Agent。笔记仍只保存在 `chrome.storage.local`；sidecar 只在 `127.0.0.1` 上转发实时请求，iOS Safari 不提供 Agent。

```bash
LIBERNOTE_PAIRING_SECRET="替换为本机随机密钥" npm run agent:mcp
```

然后打开 LiberNote 笔记本页的“Agent 工作台”，填写相同的配对密钥和 sidecar 输出的端口（默认 `32145`），启用连接。若不提供 `LIBERNOTE_PAIRING_SECRET`，sidecar 会在标准错误输出中生成一枚临时密钥。

MCP 提供笔记检索、来源定位、直接新增笔记、带预览的既有笔记变更和任务级证据采集。读取与新增笔记不需要批准；开放式网页研究会把最终采用的文本或元素证据直接标注到当前浏览器页面，并为每条证据写入其如何影响结论的简短笔记。修改或移动既有笔记仍必须先在 Agent 工作台批准，MCP 不提供正式笔记删除；找不到唯一原文位置的采集会保留在待锚定收件箱。可安装插件包位于 `plugins/libernote-agent`，其中包含 `libernote-research` Skill 和本地 MCP 配置。

## 技术概览

- Manifest V3 扩展，内容脚本以独立的 SVG 绘制层与交互层叠加在页面上，不侵入原页面结构。
- 笔记使用版本化锚点（元素属性、文本、祖先与兄弟上下文、结构路径）定位，并在 SPA 路由变化和 DOM 变动时持续尝试重新挂载；元素笔记同时保存净化后的 DOM 快照作为预览兜底。
- 数据全部存放在 `chrome.storage.local`，备份为带校验的 JSON 文件。

## 规划与已知限制

- 部分复杂页面（动态渲染、结构频繁变化的网站）可能出现笔记无法挂载的情况，笔记本页会显示具体原因。
- 计划中的能力：更稳健的锚点与重定位算法、云同步、应用商店上架。

## License

GPL-2.0，见 [LICENSE](LICENSE)。
