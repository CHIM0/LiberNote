# LiberNote Preview Readme

> 2026 restart status: the project now has a reproducible Node 22 toolchain, automated baseline tests, a reduced Manifest V3 permission set, and working JSON backup restore. See [DEVELOPMENT.md](DEVELOPMENT.md) for setup and verification.

## 开发启动

```bash
nvm use
npm ci
npm test
npm run dev
```

打开 `chrome://extensions`，开启开发者模式并加载仓库中的 `dev` 目录。生产构建使用 `npm run build`，产物位于 `build`。

![icon-512](IMG/icon-512.png)

## 说明

目前为用户功能验证的预览版本，仍有非常多不完善的地方，仅做尝鲜用，推荐在以下网站体验插件：

- reactjs.org
- vuejs.org
- ...



## 安装步骤

- 下载LiberNote\_Preview.zip文件并解压
- 打开chrome浏览器(基于chromium的Edge浏览器也能安装，可能会有bug)
- 浏览器顶栏开启插件列表，点击管理扩展程序，打开管理扩展程序页

![](IMG/61c240ff-4e9a-4594-929d-f6a7bc6060c8.jpg)

- 打开开发者模式

![](IMG/9b97d54c-44e5-4cb0-a6ab-000b81c84317.jpg)

- 选择加载已解压的扩展程序，在弹出窗口中选择解压后的Libernote\_Preview文件夹

![](IMG/0fb02dff-d97e-469d-94a1-c98537c48de0.jpg)

- 完成插件安装，可以开启推荐网站进行插件功能的尝试

![](IMG/09b60bfd-d189-4740-b273-4c269cb9b871.jpg)



## 基础功能说明

某网站中若开启了LiberNote插件，右下角会出现悬浮窗口，

- 左按钮跳转笔记本页，可以根据目录查看笔记列表。

![](IMG/0b87499c-ddf4-48a6-97c7-be4d16982f52.jpg)

- 右侧按钮为笔记功能的开关，可以通过长按'e'键或鼠标点击的方式开启笔记功能，关闭同理但无需长按。

![](IMG/e50c1a59-9248-4dda-b54a-7d025f57c658.jpg)



开启笔记功能后，可以进行页面内容的选择

- 移动鼠标选择元素

![](IMG/27a69c3c-2c94-4cb0-98db-f03619c9fafd.jpg)

- 划取文字选择文本内容

![](IMG/8762e860-12cf-4a34-9727-31a1b20148e8.jpg)



选中内容后就可以做笔记，按下“标签”按钮可以为选中的内容做下笔记，并可以修改笔记颜色，删除笔记，以及写下批注。

![](IMG/56ccc2ad-db49-4082-8353-afe15f3a7dfe.jpg)



点击“铅笔”按钮开始写批注，批注支持加粗、斜体、下划线、删除线、行内代码、链接、标题与列表；按 `Enter` 换行，按 `Ctrl/⌘ + Enter` 完成编辑，失焦时自动保存。附有批注的笔记左上角会有黑边圆点提示。

![](IMG/e44341dc-72e4-4844-99da-5c63077e48e9.jpg)



## 功能特性

- 元素内容与文本内容都可以做笔记
- 为内容添加笔记无需修改选中的内容本身
- 支持基于前端路由的网页文档
- 直观方便的内容选择方式
- 笔记内容会在下次网页打开后重新显示在网页中，不只是单纯的剪藏。



## 下一阶段工作

- BUG修复
- 完善笔记本页面功能
    - 笔记跳转
    - 标签分类
    - 笔记搜索
- 完善网页做笔记功能
    - 批注内容支持插入其他笔记内容的跳转
    - 适配其他Display类型的元素，目前仅完成了对block元素，inline元素的支持
    - 完善元素的重定位算法，目前仅简单利用网页层级结构及元素的id与class名称进行定位。
    - 丰富样式及自定义选项
    - 自适应UI显示，防止UI遮挡
- 接入云存储
- ...



## 目前已知BUG

- 剪藏笔记时渲染的图片偶尔存在错位
- 一些渲染错误😭
