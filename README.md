# MindWord Mindmap

View and edit a mind map inside your Markdown notes. Headings become mind map nodes, and any edit on the map is written straight back to the same `.md` file.

在笔记里直接看思维导图：按标题层级自动生成导图，在图上改字、增删、拖动节点，改动实时写回同一份 Markdown 笔记。

## Features / 功能

- 按 `#` ~ `######` 标题层级生成横向思维导图，正文段落显示为备注气泡，图片显示为缩略图
- 双击节点或按 `F2` 直接在节点内改名；按 `Tab` 新增子节点、按 `Enter` 新增同级节点，新增后立即输入
- 按 `Delete` / `Backspace` 删除选中节点及其子树；按住节点拖到另一个节点上即可移动位置并自动调整标题层级
- 工具栏一键收起到第 1~5 级或全部；每个节点也可单独展开 / 收起
- 缩放、平移、适应窗口；点击节点可联动定位并高亮左侧文档中的对应标题
- 纯本地读写，不联网、不上传笔记内容

## Installation / 安装

### From Obsidian Community Plugins / 从社区插件安装

In Obsidian: **Settings → Community plugins → Browse**, search for **MindWord Mindmap**, then install and enable it.

在 Obsidian「设置 → 第三方插件 → 浏览」中搜索 **MindWord Mindmap**，安装并启用。

### Manual installation / 手动安装

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/TimiKays/mindword-obsidian-plugin/releases).
2. Put them in `<your vault>/.obsidian/plugins/mindword-mindmap/`.
3. Reload Obsidian and enable **MindWord Mindmap** in Community plugins.

## Usage / 使用

Open any Markdown note, then click the **network** icon in the left ribbon, or run **MindWord: Open mind map view** from the command palette.

打开任意 Markdown 笔记后，点击左侧的思维导图图标，或在命令面板执行「MindWord: Open mind map view」。

| Action / 操作 | How / 方法 |
| --- | --- |
| 改名 | 双击节点 / `F2`，在节点内直接输入，`Enter` 保存、`Esc` 取消 |
| 新增子节点 | `Tab` 或工具栏「+ 子节点」 |
| 新增同级节点 | `Enter` 或工具栏「+ 同级」 |
| 删除节点 | `Delete` / `Backspace`，或右键菜单 |
| 移动节点 | 按住节点拖到目标节点的上半部（排在前）、下半部（排在后）或中间（成为子节点） |
| 收起 / 展开 | 工具栏 1~5 / 全部，或点节点右侧的 `−` / `+` |
| 缩放 / 平移 | 滚轮缩放，空白处拖拽平移，按住 `Alt` 拖节点也可平移 |

## License

MIT — see [LICENSE](./LICENSE).
