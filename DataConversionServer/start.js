'use strict'

// 唯一启动入口：node start.js
// 职责：环境检查 -> 调用 src/app.js 装配应用 -> 监听端口 -> 优雅退出
// src/app.js 只负责项目运行配置，不参与启动。

const fs = require('fs')
const path = require('path')
const config = require('./src/config')
const logger = require('./src/utils/logger')

const ROOT = __dirname

function banner(text) {
  const line = '='.repeat(48)
  console.log(`\n${line}\n  ${text}\n${line}\n`)
}

function fail(msg) {
  console.error(`[启动失败] ${msg}`)
  process.exit(1)
}

async function main() {
  banner('BigFile SQL Converter - Server')

  // 1. Node 版本检查（package.json 要求 >= 18）
  const nodeMajor = parseInt(process.versions.node.split('.')[0], 10)
  if (nodeMajor < 18) {
    fail(`Node.js 版本过低，当前 ${process.versions.node}，需要 >= 18`)
  }
  console.log(`[环境] Node.js ${process.versions.node}`)

  // 2. 依赖检查
  if (!fs.existsSync(path.join(ROOT, 'node_modules'))) {
    fail('未找到 node_modules，请先运行 npm install')
  }
  console.log('[环境] 依赖已就绪')

  // 3. 装配应用（app.js 只做配置，不含监听逻辑）
  console.log('[启动] 正在装配应用...')
  const { createApp } = require('./src/app')
  const { app, tasks } = await createApp()

  // 4. 监听端口（启动职责只在这里）
  const server = app.listen(config.port, config.host, () => {
    logger.info(`服务已启动 http://${config.host}:${config.port}`)
    logger.info(`分片大小 ${config.chunkSize} 字节，转换分片目标 ${config.shardBytes} 字节`)
  })

  // 5. 优雅退出
  const shutdown = () => {
    logger.info('正在关闭服务...')
    server.close(() => {
      tasks.close()
      process.exit(0)
    })
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch(err => {
  console.error('[启动失败]', err)
  process.exit(1)
})
