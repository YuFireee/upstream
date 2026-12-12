# Porta 中文定制版（Windows + Tailscale 移动端）

> **上游声明与开源许可**：本项目基于开源项目 **[L1M80/porta](https://github.com/L1M80/porta)**（`v0.16.3`，MIT License）进行二次开发与定制修复。仓库完整保留上游提交历史与原作者贡献记录，并继续遵循 [MIT License](LICENSE)。

本仓库面向 **Windows 主机 + 安卓 / iOS 手机 + Tailscale 私有加密内网** 场景，重点解决原版 Porta 在 Windows + Antigravity 2.0 下的性能卡顿、图片渲染、长对话回退错位与移动端防误触问题，并提供开箱即用的 Tailscale HTTPS 零公网暴露部署脚本。

---

## 一、相对原版 Porta (`v0.16.3`) 的修复与改进

### 1. 数据安全与防误触修复（重要）
- **修复长对话「回退」错位 Bug**：原版在对话超过分页（50 步）时，`stepsToMessages` 直接将当前页相对下标作为 `stepIndex`，导致点击「回退到此消息」会把长对话回滚到开头并撤销硬盘未提交改动。现已在 [useStepsStream.ts](packages/web/src/hooks/useStepsStream.ts)、[stepsToMessages.ts](packages/web/src/transforms/stepsToMessages.ts)、[ChatPanel.tsx](packages/web/src/components/ChatPanel.tsx) 中统一使用绝对步数 `baseOffset + i`。
- **破坏性操作二次确认**：为聊天消息的「回退到此消息」与侧边栏的「删除对话」增加二次确认弹窗，避免手机触屏误触（[ChatPanel.tsx](packages/web/src/components/ChatPanel.tsx)、[Sidebar.tsx](packages/web/src/components/Sidebar.tsx)）。

### 2. Windows 性能与 Antigravity 2.0 兼容修复
- **消除 Windows 端 5~15 秒扫描卡顿**：原版每 10 秒过期后会反复拉起 `powershell.exe` 执行 `Get-CimInstance Win32_Process` 全系统扫描。现改为 Node 原生 `process.kill(pid, 0)` 存活检测（0.01 ms），命中本地 daemon 配置时直接跳过 PowerShell 扫描（[win32.ts](packages/proxy/src/platform/win32.ts)、[discovery.ts](packages/proxy/src/discovery.ts)）。
- **默认模型与模型选择器修复**：移除原版硬编码的过期占位默认模型，修复 Antigravity 2.0 模型列表展示与默认回退逻辑（[constants.ts](packages/web/src/constants.ts)、[ModelSelector.tsx](packages/web/src/components/ModelSelector.tsx)、[useChatActions.ts](packages/web/src/hooks/useChatActions.ts)）。
- **图片加载与高清预览修复**：
  - 兼容电脑端发出图片 `inlineData` 为空、仅携带本机 `uri` 的情况，通过代理正常加载并支持点击灯箱放大（[ChatPanel.tsx](packages/web/src/components/ChatPanel.tsx)）。
  - 支持将 Markdown 中不带 `file://` 前缀的 Windows 裸路径图片（`C:/...`、`C:\...`）自动重写为 `/api/files` 代理 URL（[markdown.ts](packages/web/src/utils/markdown.ts)）。
- **切后台残留运行态修复 & 通知增强**：
  - 修复手机切后台漏收 `IDLE` 信号、切回前台后底部残留 `...` 跳动的问题（[useStepsStream.ts](packages/web/src/hooks/useStepsStream.ts)）。
  - 完善浏览器/PWA 通知设置、权限引导与测试通知按钮（[browserNotifications.ts](packages/web/src/utils/browserNotifications.ts)、[useChatNotifications.ts](packages/web/src/hooks/useChatNotifications.ts)、[SettingsPanel.tsx](packages/web/src/components/SettingsPanel.tsx)）。
  - 新增**服务端息屏必达推送模块**（[notifier.ts](packages/proxy/src/notifier.ts)）：由电脑端 `@porta/proxy` 独立监测任务完成、出错与等待审批/提问事件，支持直连**钉钉 / 飞书 / 通用 Webhook**，手机息屏与智能手表均可实时震动提醒；支持 `PORTA_NOTIFY_ONLY_WHEN_MOBILE_ONLINE=1`（仅在手机连接 Tailscale 时推送，电脑前办公免打扰），且仅推标题与状态摘要、不外传代码和聊天正文。

### 3. 全界面中文汉化与移动端体验
- 完整汉化聊天界面、侧边栏、设置页、模型/工作区/应用选择器、命令与文件权限审批卡片、实时思考与计划面板及通知提示。
- 新建对话工作区选择器新增 **「无工作区」** 与 **「+ 新建 / 自定义工作区…」**（支持在手机上直接输入电脑路径并自动创建目录）。
- 支持**上传任意类型文件**（PDF、Word、Excel、代码、压缩包、音视频等，单文件最大 50 MB）：图片继续走原生多模态视觉预览，其他文件自动上传至当前工作区 `.porta-uploads/`（无工作区时保存至 `~/.gemini/antigravity/scratch/porta-uploads/`）并附带本机路径供 Antigravity 直接读取分析。
- 优化移动端窄屏排版与底部输入区布局（[foundation.css](packages/web/src/styles/foundation.css)、[responsive.css](packages/web/src/styles/responsive.css)）。

### 4. Tailscale HTTPS 零公网暴露启动器与进程联动
- 新增 [scripts/start-tailscale.mjs](scripts/start-tailscale.mjs)：
  - **严格仅监听回环**：强制 `PORTA_HOST=127.0.0.1`，不开放 `0.0.0.0` 或公网端口。
  - **动态白名单安全校验**：自动读取本机 Tailscale IPv4 与 MagicDNS 域名，动态限定 `PORTA_CORS_ORIGINS` 与 Vite `PORTA_ALLOWED_HOSTS`（防跨域与 DNS 重绑定）。
  - **防代理劫持**：启动时自动清除 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` 环境变量，避免本机回环流量被代理软件拦截。
  - **进程生命周期联动**：支持 `--watch-antigravity` 参数，当 `Antigravity.exe` 退出后自动关闭 Porta 服务。
- 新增 [scripts/start-tailscale-hidden.vbs](scripts/start-tailscale-hidden.vbs)：Windows 无黑框后台静默启动脚本，自动定位仓库根目录（无硬编码路径）。

---

## 二、手动部署指南（Windows + Tailscale）

### 前置条件
1. **Windows 10 / 11**，已安装并运行 **[Antigravity](https://antigravity.google/)**。
2. **[Node.js](https://nodejs.org/) ≥ 22** 与 **[pnpm](https://pnpm.io/) ≥ 10**。
3. **[Tailscale](https://tailscale.com/)**：电脑与手机登录同一账号，并在 [Tailscale DNS 控制台](https://login.tailscale.com/admin/dns) 开启 **MagicDNS** 与 **HTTPS Certificates**。

### 1. 克隆并构建
```powershell
git clone https://github.com/YuFireee/upstream.git porta
cd porta
pnpm install
pnpm --filter @porta/proxy build
pnpm --filter @porta/web build
```

### 2. 配置 Tailscale HTTPS 转发（一次性）
推荐将 `/api` 直接转发给后端 `:3170`（绕过前端转发层、响应更快），其余页面转发给前端 `:3070`：
```powershell
tailscale serve --bg --set-path=/api http://127.0.0.1:3170/api
tailscale serve --bg http://127.0.0.1:3070
```
运行 `tailscale serve status` 确认两条规则均指向 `127.0.0.1`。

### 3. 启动服务
- **命令行启动**（首次测试、查看启动地址）：
  ```powershell
  node scripts/start-tailscale.mjs
  ```
- **后台静默启动 + 随 Antigravity 自动退出**（推荐日常使用）：
  直接双击运行 [scripts/start-tailscale-hidden.vbs](scripts/start-tailscale-hidden.vbs)（也可加入你自己的 Antigravity 启动 `.bat` 脚本中一并拉起）。

### 4. 手机端安装为 PWA
1. 手机开启 Tailscale。
2. 浏览器（安卓推荐 Chrome / Edge，iOS 推荐 Safari）访问 `https://<你的MagicDNS域名>`。
3. 点击浏览器菜单 **「安装应用」/「添加到主屏幕」** 即可全屏使用。

> **可选功能（默认关闭、默认不部署）**：
> - **额外口令保护**：如需在 Tailscale 内网认证之上再加一层访问口令，可在 `.env` 中配置 `PORTA_REQUIRE_AUTH=1` 与 `PORTA_ACCESS_TOKEN=<随机强口令>`。
> - **息屏 / 手表推送通知**：默认不启用。如需在手机息屏或智能手表上接收任务完成/审批提醒，可在 `.env` 中按需配置 `PORTA_NOTIFY_WEBHOOK_URL`（支持钉钉/飞书/通用 Webhook）与 `PORTA_NOTIFY_ONLY_WHEN_MOBILE_ONLINE=1`（仅手机连上 Tailscale 时推送），重启后可用 `POST http://127.0.0.1:3170/api/notify/test` 测试。

---

## 三、让 AI Agent 一键自动部署（Prompt 模板）

在新电脑上，直接把以下提示词发给 **Antigravity / Claude Code / Codex** 等智能体即可全自动完成部署：

```text
请帮我在当前 Windows 电脑上部署这个 Porta 中文定制版（仓库：https://github.com/YuFireee/upstream.git），按以下步骤执行：

1. 检查环境：确认本机已安装 Node.js >= 22、pnpm >= 10、git 以及 Tailscale，并运行 `tailscale status` 确认已登录且存在 MagicDNS 域名。如缺少依赖或未开启 HTTPS 证书，请明确提醒我。
2. 克隆仓库到本地合适目录（例如 `D:\tools\porta`），执行：
   - `pnpm install`
   - `pnpm --filter @porta/proxy build`
   - `pnpm --filter @porta/web build`
3. 配置 Tailscale HTTPS 转发（直连后端 `/api` 以获得最佳延迟）：
   - `tailscale serve --bg --set-path=/api http://127.0.0.1:3170/api`
   - `tailscale serve --bg http://127.0.0.1:3070`
   并用 `tailscale serve status` 验证规则生效。
4. 启动测试：运行 `node scripts/start-tailscale.mjs` 做短时自检，确认 `logs/proxy.log` 和 `logs/web.log` 无报错，且本机 `http://127.0.0.1:3070` 与 `http://127.0.0.1:3170` 正常响应。
5. 完成后告诉我：
   - 手机端访问的 `https://<MagicDNS域名>` 地址；
   - 如何通过双击 `scripts\start-tailscale-hidden.vbs` 实现后台静默启动与 Antigravity 进程联动；
   - 以后修改前端代码后如何重新 `pnpm --filter @porta/web build` 生效；
   - **默认不要部署消息推送通知**，但在部署完成后请主动告知我并询问：是否需要启用可选的「息屏/手表 Webhook 推送（支持钉钉 / 飞书 + 仅手机连接 Tailscale 时提醒）」。
```

---

## 四、说明
- 仓库的 CI 自动化测试沿用了上游英文断言，因此中文界面会导致部分前端文案测试不匹配，不影响实际构建与运行。
- 日志文件位于仓库目录 `logs/proxy.log` 与 `logs/web.log`（已被 `.gitignore` 忽略，不会上传）。
