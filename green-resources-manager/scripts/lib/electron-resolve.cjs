'use strict'
/**
 * Round 21A：Electron 可执行文件解析（读取 node_modules/electron/path.txt 并校验）。
 *
 * 关键修复：可靠去除 path.txt 中的 CR/LF（Windows 安装产物常带 \n 或 \r\n 尾部换行），
 * 并校验目标可执行文件真实存在；空内容 / 文件缺失 / 目标不存在时给出明确错误，
 * 而不是把带换行的路径直接交给 child_process。
 *
 * 不在源码中硬编码本机绝对路径；只读取本机安装产物的相对文件名（如 electron.exe）。
 */

const fs = require('fs')
const path = require('path')

/**
 * 读取并规范化 path.txt 内容。
 * @param {string} root 项目根目录
 * @returns {string} 去除所有 CR/LF 与首尾空白后的可执行文件名
 */
function readPathTxt(root) {
  const pathFile = path.join(root, 'node_modules', 'electron', 'path.txt')
  const raw = fs.readFileSync(pathFile, 'utf8')
  // 兼容 LF、CRLF、无尾部换行、空文件；只保留可执行文件名本身
  return raw.replace(/[\r\n]+/g, '').trim()
}

/**
 * 解析 Electron 可执行文件绝对路径。
 *
 * 优先级：
 *   1. options.override 或环境变量 GRM_ELECTRON_BIN —— 测试/诊断用覆盖。
 *      若指向 .js/.cjs，调用方需以 `node <path>` 方式执行。
 *   2. node_modules/electron/path.txt + dist/ —— 真实安装产物。
 *
 * @param {string} root 项目根目录
 * @param {{ override?: string }} [options]
 * @returns {{ source: 'override'|'path-txt', path: string, isNodeScript?: boolean }}
 * @throws {Error} 安装缺失 / 内容为空 / 目标不存在时抛出明确错误
 */
function resolveElectronExecutable(root, options = {}) {
  const override = options.override || process.env.GRM_ELECTRON_BIN
  if (override) {
    const abs = path.resolve(override)
    const isNodeScript = /\.(?:js|cjs|mjs)$/i.test(abs)
    return { source: 'override', path: abs, isNodeScript }
  }

  const pathFile = path.join(root, 'node_modules', 'electron', 'path.txt')
  if (!fs.existsSync(pathFile)) {
    throw new Error(
      `[electron-resolve] 找不到 ${pathFile}\n` +
      'Electron 未正确安装，请执行 `npm install` 后重试。'
    )
  }

  let name
  try {
    name = readPathTxt(root)
  } catch (err) {
    throw new Error(`[electron-resolve] 读取 ${pathFile} 失败: ${err.message}`)
  }
  if (!name) {
    throw new Error(
      '[electron-resolve] node_modules/electron/path.txt 内容为空，Electron 未正确安装。\n' +
      '请删除 node_modules/electron 后重新执行 `npm install`。'
    )
  }

  const exe = path.join(root, 'node_modules', 'electron', 'dist', name)
  if (!fs.existsSync(exe)) {
    throw new Error(
      `[electron-resolve] Electron 可执行文件不存在: ${exe}\n` +
      `path.txt 内容为 ${JSON.stringify(name)}，与实际安装产物不符。\n` +
      '请删除 node_modules/electron 后重新执行 `npm install`。'
    )
  }
  return { source: 'path-txt', path: exe }
}

module.exports = { readPathTxt, resolveElectronExecutable }
