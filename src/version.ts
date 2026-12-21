/* 运行时版本单一来源：读包内 package.json（P1 修复）。
   打包后 import.meta.url 在 dist/server.mjs（esbuild bundle）与 dist/tools.js（tsc 中间产物）两种入口下，
   ../package.json 均落在包根——已按 0.3.5 发布核验。 */
import { readFileSync } from 'node:fs';
export const VERSION = String(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
