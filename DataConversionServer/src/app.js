'use strict'

// 项目运行配置：只负责装配 Express 应用（中间件 / 静态 / 鉴权 / 路由），
// 不监听端口、不注册进程信号。启动职责全部交给根目录 start.js。

const express = require('express')
const fs = require('fs')
const path = require('path')
const config = require('./config')
const logger = require('./utils/logger')
const storage = require('./services/storage')
const { TaskManager } = require('./services/taskManager')
const response = require('./utils/response')
const { createAuth } = require('./middleware/auth')
const { createCors } = require('./middleware/cors')

const authRoutes = require('./routes/auth')
const uploadRoutes = require('./routes/upload')
const convertRoutes = require('./routes/convert')
const downloadRoutes = require('./routes/download')

// 装配并返回一个 Express 应用，供启动入口接管监听
async function createApp() {
  await storage.ensureDirs()

  const app = express()
  const tasks = new TaskManager()
  app.locals.tasks = tasks

  // ===== 1. 跨域（独立中间件，配置来自 config） =====
  const corsMiddleware = createCors({
    origins: config.corsOrigins,
    credentials: config.corsCredentials
  })
  app.use(corsMiddleware)
  app.options('*', corsMiddleware.options)

  app.use(express.json({ limit: '2mb' }))
  app.use(express.urlencoded({ extended: true, limit: '2mb' }))

  // ===== 2. 静态服务器 =====
  if (fs.existsSync(config.staticDir)) {
    app.use(express.static(config.staticDir, { index: 'index.html' }))
    logger.info(`静态服务器已挂载 ${config.staticDir}`)
  } else {
    logger.warn(`静态目录不存在，跳过挂载：${config.staticDir}`)
  }

  // 决策 2（已确认，有意偏离审查报告 2.1）：转换结果第一版不放开资源鉴权，
  // 结果分片直接经静态服务器放行，供前端无 token 下载。
  // 本期刻意如此，后续版本再收紧；带 token 的 /api/chunk/download 仍保留。
  app.use('/results', express.static(config.storage.result, { index: false }))
  logger.info(`结果静态放行已挂载 /results -> ${config.storage.result}`)

  // ===== 3. 健康检查（公开） =====
  app.get('/health', (req, res) => {
    res.json({
      ok: true,
      service: 'bigfile-sql-converter',
      uptime: process.uptime(),
      tasks: tasks.tasks.size,
      chunkSize: config.chunkSize,
      shardBytes: config.shardBytes
    })
  })

  // ===== 4. 双 token 验证 =====
  // 白名单：登录、刷新、健康检查公开；其余 /api 接口（含 /auth/me）需校验
  const requireAuth = createAuth(['/auth/login', '/auth/refresh', '/health'])
  app.use('/api', requireAuth)          // 统一校验，白名单自动放行
  app.use('/api', authRoutes)           // 登录/刷新/me
  app.use('/api', uploadRoutes)
  app.use('/api', convertRoutes)
  app.use('/api', downloadRoutes)

  // ===== 5. SPA 回退 =====
  if (config.spaFallback && fs.existsSync(config.staticDir)) {
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/health') return next()
      res.sendFile(path.join(config.staticDir, 'index.html'))
    })
  }

  // ===== 6. 404 与统一错误处理 =====
  app.use((req, res) => response.fail(res, response.CODE.BAD_REQUEST, '接口不存在'))
  app.use((err, req, res, next) => {
    logger.error(err)
    if (res.headersSent) return next(err)
    return response.fail(res, response.CODE.INTERNAL, err.message)
  })

  return { app, tasks }
}

module.exports = { createApp }
