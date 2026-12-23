# 排障：面板报「后端不可用 / 跨源请求被拒绝」（另一台电脑安装后）

适用现象：插件面板能加载（侧栏入口 / 顶栏 / 视图 tabs 都在），但数据接口报「后端不可用」「跨源请求被拒绝」，或控制台出现 `Uncaught TypeError`（如 reading 'api'）。多见于「另一台电脑从市场安装」的全新环境。

## 快速自检（按命中率排序）

1. **Node 版本 ≥ 22.19 或 ≥ 24**：两个插件的 stdio server 均顶层使用 Node 内置 `node:sqlite`——目标机 Node < 22.5 时模块不存在，server 进程启动即崩（面板表现为后端不可用）。自检：`node -v`；修复：升级 Node LTS（https://nodejs.org）。宿主 `apps/cli` 自带 runtime 时以宿主 runtime 为准。
2. **杀毒 / EDR 拦截子进程**：stdio server 由宿主 spawn `node dist/server.mjs`。杀毒软件隔离/拦截 node 子进程或脚本目录时同样表现为后端不可用。自检：任务管理器确认存在 `…\dsh-ai-connector\dist\server.mjs` 的 node 进程；修复：将 DSH 安装目录与 `%LOCALAPPDATA%\<插件数据目录>` 加入白名单。
3. **数据目录不可写**：插件写 `%LOCALAPPDATA%\dsh-ai-connector`（meta.db/data.db/exports）。目录只读或被重定向时初始化失败。自检：手动创建/写入该目录下临时文件；修复：以管理员运行一次或修正 ACL。
4. **包完整性**：市场/npm 安装包应含 12 个文件（`dist/server.mjs`、`dist/glue/*`、`client.js`、`CHANGELOG.md` 等）。缺失（如老版本残留覆盖）→ remove 后重新 add。
5. **桌面宿主 401/403（token 交付）**：桌面壳渲染器走自定义协议 `dsh-app://`，缓存页可能内嵌旧启动 token → 401（0.4.0 起面板收到 401 会**自动绕缓存重载一次**，无需手动强刷）；升级 ≥ 0.4.0 后 token 注入经 webServer 上下文订阅 + `{global:true}` 全局兜底，渲染每次携带当次启动最新 token。仍 403（无 token 跨源）属防线正常工作，按宿主 URL 重新进入面板即可。

## 一键诊断脚本

```powershell
node --version
node -e "try{require('node:sqlite');console.log('node:sqlite OK')}catch(e){console.log('node:sqlite MISSING — Node < 22.5，请升级')}"
dir "$env:LOCALAPPDATA\dsh-ai-connector" 2>nul && echo "数据目录可写（存在）" || mkdir "$env:LOCALAPPDATA\dsh-ai-connector" && echo "数据目录已创建"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'dsh-ai-connector|dsh-sqlite-backup' } | ForEach-Object { $_.ProcessId.ToString() + ' :: ' + $_.CommandLine.Substring(0,[Math]::Min(120,$_.CommandLine.Length)) }
Get-ChildItem "$env:USERPROFILE\.dsh\profiles" -Directory | ForEach-Object { $pj = Join-Path $_.FullName 'node_modules\dsh-ai-connector\package.json'; if (Test-Path $pj) { $p = Get-Content $pj | ConvertFrom-Json; Write-Output ($_.Name + ' -> dsh-ai-connector ' + $p.version) } }
```

输出判读：`node:sqlite MISSING` → 升级 Node；无 server.mjs 进程 → 杀毒拦截或 server 启动崩（手动 `node <profile>\node_modules\dsh-ai-connector\dist\server.mjs` 看 stderr 堆栈）；版本 ≠ 预期 → remove + 重新 add。

## 已知 stderr 噪音（不抑制）

- **ExperimentalWarning**：Node 22.x 正常启动时 `require("node:sqlite")`（薄入口实测探测）会在 stderr 输出 `ExperimentalWarning: SQLite is an experimental technique`——属 Node 对实验性模块的例行提示，不影响功能，**不做抑制**（升级到 Node 24+ 后消失）。另一台电脑若见此行属预期。

## 桌面态双凭证说明（0.3.7+）

glue 鉴权为二选一：**capability token**（每次宿主启动随机、经宿主 index 注入下发）或 **`dsh-auth-*` 宿主会话 cookie**（宿主 webServer 签发，HttpOnly + SameSite=Strict）。cookie 存在即证明请求来自经宿主鉴权流程加载的客户端——glue 不验签，信任级别等同 web 会话。安全边界：cookie 仅在同一宿主的已鉴权会话内有效，跨站请求因 SameSite=Strict 不携带，不引入新跨站风险。判定顺序：有效 token → 放行；无 token 但有 cookie → 放行；同源无两者 → 401；跨源无两者 → 403。
