'use strict'

// 配置层自行加载 .env，保证任何入口先 require 本模块都能读到环境变量
require('dotenv').config()

const path = require('path')
const os = require('os')

const ROOT = path.resolve(__dirname, '..')

// 从环境变量读取，提供合理默认值；生产部署用 .env 覆盖
const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  host: process.env.HOST || '0.0.0.0',

  root: ROOT,
  storage: {
    chunks: path.join(ROOT, 'storage', 'chunks'),
    result: path.join(ROOT, 'storage', 'result'),
    temp: path.join(ROOT, 'storage', 'temp')
  },

  // 上传分片大小（字节）。与此前文档一致，前端必须用同一个值
  chunkSize: parseInt(process.env.CHUNK_SIZE || String(2 * 1024 * 1024), 10),

  // 转换后单表分片目标大小（字节）
  shardBytes: parseInt(process.env.SHARD_BYTES || String(2 * 1024 * 1024), 10),

  // SQL 三块采样（秒传预判）每块长度
  sampleWindow: parseInt(process.env.SAMPLE_WINDOW || String(64 * 1024), 10),

  // 任务在 Execute(ready) 后无人下载的存活时间（毫秒），过期进 Final
  taskTtl: parseInt(process.env.TASK_TTL || String(30 * 60 * 1000), 10),

  // 转换超时：超过则通知全部 waiter 失败
  convertTimeout: parseInt(process.env.CONVERT_TIMEOUT || String(2 * 60 * 1000), 10),

  // 订阅挂起超时（毫秒），超时返回 202 让前端重试
  waitTimeout: parseInt(process.env.WAIT_TIMEOUT || String(25 * 1000), 10),

  // 重试阈值
  maxFail: parseInt(process.env.MAX_FAIL || '5', 10),

  // 销毁队列扫描间隔
  cleanupInterval: parseInt(process.env.CLEANUP_INTERVAL || String(60 * 1000), 10),

  // 是否使用 Redis 做跨进程通知（单机开发默认关闭）
  redisUrl: process.env.REDIS_URL || '',

  // ===== 跨域 =====
  // 允许的来源，逗号分隔。带凭证时不能是 '*'，会按请求 Origin 精确匹配
  corsOrigins: (process.env.CORS_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean),
  corsCredentials: (process.env.CORS_CREDENTIALS || 'true') === 'true',

  // ===== 静态服务器 =====
  staticDir: path.join(ROOT, process.env.STATIC_DIR || 'public'),
  // 单页应用：非接口、非静态文件的 GET 回退到 index.html
  spaFallback: (process.env.SPA_FALLBACK || 'true') === 'true',

  // ===== 双 token 认证 =====
  auth: {
    // self = 本服务签发并校验；external = 由认证服务器签发，本服务只校验业务 token
    mode: process.env.AUTH_MODE || 'self',
    // 对称密钥（self 模式 HS256，或 external 模式与认证服务器共享密钥）
    secret: process.env.AUTH_SECRET || 'dev-only-change-me-in-production',
    // 非对称公钥（external 模式 RS256， PEM 文本或文件路径）
    publicKey: process.env.AUTH_PUBLIC_KEY || '',
    algorithm: process.env.AUTH_ALGORITHM || 'HS256',
    issuer: process.env.AUTH_ISSUER || 'bigfile-sql-converter',
    audience: process.env.AUTH_AUDIENCE || 'bigfile-web',
    // 业务窗口 token（access token）有效期
    accessTtl: process.env.ACCESS_TTL || '2h',
    // 认证服务器 token（refresh token）有效期
    refreshTtl: process.env.REFRESH_TTL || '7d',
    // 演示账号（self 模式）；生产改为对接真实认证源
    demoUser: process.env.AUTH_DEMO_USER || 'admin',
    demoPass: process.env.AUTH_DEMO_PASS || 'admin123'
  },

  logLevel: process.env.LOG_LEVEL || 'info',
  tmpDir: os.tmpdir()
}

module.exports = config
