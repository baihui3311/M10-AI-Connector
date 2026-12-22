// dsh-ai-connector 薄入口（0.4.5）：先判定 node:sqlite 可用性再动态加载主体——
// 主体（server.main.mjs）含静态 import node:sqlite，旧 Node 会在 ESM 链接阶段抛裸
// ERR_UNKNOWN_BUILTIN_MODULE；此薄入口保证旧 Node 先得到可读中文提示并退出。
// 判定方式（R12-P0 修正）：**try-require 实测**——实验性内置模块（Node 22.x 的 node:sqlite）
// 不在 module.builtinModules 清单里，清单判定会把 22.19+ 全部误判缺失（0.4.4 缺陷）；
// 实际加载探测对所有 22.x/24+ 准确。失败即提示并 exit(1)，不进入主体。
// 测试钩子：DSH_FAKE_OLD_NODE=1 强制按旧 Node 处理（验证友好提示路径）。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// ESM 全局挂载 createRequire——主体 bundle（server.main.mjs）中被 esbuild 保留的裸 require() 调用落到这里
globalThis.require = require;
const __fakeOld = process.env.DSH_FAKE_OLD_NODE === '1';
let __hasSqlite = false;
if (!__fakeOld) {
  try { require('node:sqlite'); __hasSqlite = true; } catch (e) { __hasSqlite = false; }
}
if (!__hasSqlite) {
  console.error('[dsh-ai-connector] 本插件需要 Node ≥ 22.5（内置 node:sqlite 模块），当前 Node ' + process.versions.node + '。');
  console.error('[dsh-ai-connector] 请升级 Node（https://nodejs.org）或使用 DSH 宿主自带 runtime 后重启宿主。');
  process.exit(1);
}
import('./server.main.mjs').catch(function (e) {
  console.error('[dsh-ai-connector] 启动失败：' + ((e && e.message) || e));
  process.exit(1);
});
