# MindWord Desktop

MindWord 的独立私有电脑端项目。项目与公开版 MindWord 仓库完全分离，以本地优先、数据安全和 Windows 桌面体验为核心。

## 当前阶段

- React + TypeScript + Vite 前端骨架
- Tauri 2 Windows 桌面外壳
- 可操作的文档库、Markdown 编辑、预览和结构视图
- 原型阶段的本机自动保存与 Markdown 导出
- 产品、数据、迁移和发布边界设计文档

当前持久化实现仅用于界面原型验证。正式数据层将按照设计文档替换为 SQLite、文档文件和附件目录，不把浏览器本地存储作为桌面端最终方案。

## 本地运行

PowerShell 出现中文乱码时，先执行：

```powershell
chcp 65001
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
```

启动网页调试界面：

```powershell
npm install
npm run dev
```

启动 Windows 桌面窗口：

```powershell
npm run desktop:dev
```

执行基础检查：

```powershell
npm run lint
npm run build
cargo check --manifest-path .\src-tauri\Cargo.toml
```

## 目录

```text
src/
  components/     页面组件
  data/           可替换的数据访问层
  domain/         文档与工作区核心模型
  lib/            无界面依赖的通用工具
src-tauri/        Windows 桌面外壳
docs/             产品与架构设计文档
```

## 私有边界

1. 不包含当前公开版 MindWord 的 Git 历史。
2. 不直接整仓复制公开版源码，只按清单迁移确认拥有权利的核心逻辑。
3. 不提交 AI 密钥、云服务特权凭据、代码签名证书或真实用户数据。
4. 第三方组件进入项目前必须记录名称、版本、来源和许可证义务。

详细方案见 [MindWord 电脑端产品与架构设计](docs/MindWord电脑端产品与架构设计.md)。

