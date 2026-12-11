# Porta 中文增强版（Windows + Tailscale 移动端）

基于 [L1M80/porta](https://github.com/L1M80/porta)（`v0.16.3`）深度定制的 [Antigravity](https://antigravity.google/) 远程移动端 Web / PWA 控制界面，专为 **Windows 电脑 + 安卓 / iOS 手机 + Tailscale 加密内网** 日常使用场景打造。

> 原版英文说明请参见 [README.md](README.md)。

---

## 一、相对原版 Porta (`v0.16.3`) 的完整改进

| 类别 | 改进项 | 原版问题 / 现状 | 本版改进 | 涉及文件 |
| --- | --- | --- | --- | --- |
| **本地化与体验** | 全界面中文汉化 | 全英文界面 | 完整汉化聊天面板、侧边栏、设置页、模型/工作区/应用选择器、审批卡片、思考与计划面板、通知文案 | `packages/web/src/components/*`, `App.tsx`, `index.html` |
| **本地化与体验** | 移动端适配优化 | 窄屏排版与底部输入区在手机端不够紧凑 | 优化移动端响应式布局与触屏交互 | `packages/web/src/styles/foundation.css`, `responsive.css` |
| **远程与部署** | Tailscale HTTPS 一键启动 | 需手动配置环境变量与反代，且易被本机代理干扰 | 新增 `start-tailscale.mjs`：自动清除代理环境变量、自动获取 Tailscale IPv4 与 MagicDNS、动态注入 CORS/`allowedHosts`、仅监听 `127.0.0.1` 配合 Tailscale Serve 零公网暴露 | `scripts/start-tailscale.mjs`, `scripts/start-prod.mjs`, `packages/web/vite.config.ts` |
| **远程与部署** | 静默后台启动与进程联动 | 命令行窗口常驻桌面，关闭 Antigravity 后需手动停服 | 支持 `--watch-antigravity` 自动监控 `Antigravity.exe`，退出后自动回收服务；新增无黑框 VBS 启动脚本（自动解析仓库路径，无硬编码） | `scripts/start-tailscale.mjs`, `scripts/start-tailscale-hidden.vbs` |
| **AG 2.0 兼容** | Windows 进程与端口发现增强 | 部分 Windows 环境下 Antigravity Language Server / Hub 发现不稳定 | 增强 Windows 进程与监听端口发现逻辑 | `packages/proxy/src/platform/win32.ts`, `discovery.ts`, `routes/conversations.ts` |
| **AG 2.0 兼容** | 模型选择器与默认模型修复 | Antigravity 2.0 模型列表展示与默认回退存在兼容问题 | 修复模型列表解析、默认模型配置与切换逻辑 | `packages/web/src/components/ModelSelector.tsx`, `constants.ts`, `useChatActions.ts` |
| **媒体与状态** | 电脑端图片 & AI 生图显示修复 | ① 电脑发出图片 `inlineData` 为空、仅含本机 `uri` 时手机端不显示；② AI 回复中裸路径（`C:/...` / `C:\...`）退化为纯文字 | 兼容本机 `uri` 代理读取与高清灯箱预览；自动将 Markdown 中 `file://` 与 Windows 裸路径图片重写为 `/api/files` 代理 URL | `packages/web/src/components/ChatPanel.tsx`, `packages/web/src/utils/markdown.ts` |
| **媒体与状态** | 切后台残留运行态修复 & 通知增强 | 手机切后台漏收 `IDLE` 信号后，切回时底部残留 `...` 跳动；通知调试不便 | 切回前台重连前先重置旧运行态，以服务端真实状态为准；完善通知权限引导与测试通知按钮 | `packages/web/src/hooks/useStepsStream.ts`, `useChatNotifications.ts`, `browserNotifications.ts`, `SettingsPanel.tsx` |
| **数据安全（重要）** | 修复长对话「回退」错位 Bug | 对话超过分页（50 步）后，`stepsToMessages` 使用当前页相对下标作为 `stepIndex`，点击「回退到此消息」会将长对话直接回滚到开头并撤销硬盘未提交改动 | `useStepsStream` 暴露实时 `baseOffset`，`stepsToMessages` 与 `ChatPanel` 统一使用绝对索引 `baseOffset + i` | `packages/web/src/hooks/useStepsStream.ts`, `transforms/stepsToMessages.ts`, `ChatPanel.tsx` |
| **数据安全（重要）** | 破坏性操作二次确认 | 移动端点击「回退到此消息」或「删除对话」无任何确认，极易误触 | 为「回退」与「删除」均增加明确的二次确认弹窗 | `packages/web/src/components/ChatPanel.tsx`, `Sidebar.tsx` |

---

## 二、手动部署指南（Windows + Tailscale）

### 前置环境
1. **Windows 10 / 11**，已安装并运行 **[Antigravity](https://antigravity.google/)**。
2. **[Node.js](https://nodejs.org/) ≥ 22** 与 **[pnpm](https://pnpm.io/) ≥ 10**。
3. **[Tailscale](https://tailscale.com/)**：在电脑与手机上均安装并登录**同一个 Tailscale 账号**，且在 Tailscale 控制台开启 **MagicDNS** 与 **HTTPS Certificates**。

### 第 1 步：克隆仓库并安装依赖
```powershell
git clone https://github.com/YuFireee/upstream.git porta
cd porta
pnpm install
```

### 第 2 步：编译后端代理与前端 PWA
```powershell
pnpm --filter @porta/proxy build
pnpm --filter @porta/web build
```

### 第 3 步：配置 Tailscale HTTPS 转发（一次性）
将本机 `3070` 端口通过 Tailscale Serve 映射为内网专属 HTTPS（仅登录你账号的设备可访问，零公网暴露）：
```powershell
tailscale serve --bg 3070
```
执行后可用 `tailscale serve status` 确认已出现 `https://<你的主机名>.ts.net -> http://127.0.0.1:3070`。

### 第 4 步：启动服务
- **方式 A：命令行启动（适合首次测试与查看日志）**
  ```powershell
  node scripts/start-tailscale.mjs
  ```
  终端会打印你的专属访问地址：`https://<你的MagicDNS域名>`。
- **方式 B：无黑框后台静默启动 + 随 Antigravity 自动退出（推荐日常使用）**
  直接双击运行：
  ```text
  scripts\start-tailscale-hidden.vbs
  ```
  你也可以把该 `.vbs` 的快捷方式放到桌面，或写进自己的 Antigravity 启动脚本里，实现「打开 Antigravity 自动拉起 Porta，关闭 Antigravity 自动退出」。

### 第 5 步：手机端安装为 PWA 应用
1. 确保手机已打开 Tailscale 并连接成功。
2. 用手机浏览器（安卓推荐 Chrome / Edge，iOS 推荐 Safari）打开 `https://<你的MagicDNS域名>`。
3. 点击浏览器菜单中的 **「添加到主屏幕」/「安装应用」**，即可像原生 App 一样全屏使用。
4. 如需开启网页通知，在右上角设置中开启通知并授予浏览器通知权限。

### 常见排查
- **提示无法获取 Tailscale IPv4**：确认 Tailscale 客户端已登录，且 `tailscale.exe` 已在系统 `PATH` 或默认安装路径 `C:\Program Files\Tailscale\tailscale.exe`。
- **手机端页面还是旧版本**：PWA 会缓存静态资源，更新代码并重新 `pnpm --filter @porta/web build` 后，在手机端下拉刷新或清除站点缓存即可。
- **后台日志文件位置**：服务日志输出在仓库目录 `logs/proxy.log` 与 `logs/web.log`。

---

## 三、让 AI Agent 一键自动部署（推荐）

如果你想在另一台 Windows 电脑上直接让 **Antigravity / Claude Code / Codex** 等 AI 编程智能体帮你全自动部署，直接把下面这段提示词发给 Agent 即可：

```text
请帮我在当前 Windows 电脑上自动部署 Porta 中文增强版（仓库地址：https://github.com/YuFireee/upstream.git），步骤如下：

1. 检查环境：确认本机已安装 Node.js >= 22、pnpm >= 10、git 以及 Tailscale（运行 `tailscale status` 确认已登录并拿到 MagicDNS 域名）。如有缺失请明确告知我。
2. 克隆仓库到本地合适目录（例如 `D:\tools\porta` 或当前工作区子目录），执行：
   - `pnpm install`
   - `pnpm --filter @porta/proxy build`
   - `pnpm --filter @porta/web build`
3. 配置 Tailscale HTTPS 转发：运行 `tailscale serve --bg 3070`，并用 `tailscale serve status` 验证 HTTPS 映射已生效。
4. 启动服务测试：运行 `node scripts/start-tailscale.mjs`（后台或短时验证），检查 `logs/proxy.log` 和 `logs/web.log` 无报错，且本机 `http://127.0.0.1:3070` 与 `http://127.0.0.1:3170/api/health`（或代理端口）正常响应。
5. 为我说明：
   - 手机端应该访问的 `https://<MagicDNS域名>` 地址；
   - 如何双击 `scripts\start-tailscale-hidden.vbs` 实现后台静默启动与 Antigravity 进程联动；
   - 如我后续修改了前端代码，如何重新执行 `pnpm --filter @porta/web build` 生效。
```

---

## 四、许可协议

遵循上游项目 [MIT License](LICENSE)。
