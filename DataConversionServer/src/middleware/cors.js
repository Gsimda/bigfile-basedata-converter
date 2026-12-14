'use strict'

// 独立 CORS 中间件：工厂函数模式
// 配置从外部传入（app.js 传 config），本文件不读 env —— 保证配置集中在 config.js

const cors = require('cors')

function createCors(opts) {
  const options = {
    origin(origin, cb) {
      const list = opts.origins || ['*']
      if (!origin || list.includes('*')) return cb(null, true)
      if (list.includes(origin)) return cb(null, true)
      return cb(new Error('CORS: 来源不在白名单'))
    },
    credentials: opts.credentials !== false,
    exposedHeaders: ['X-Access-Token', 'X-Refresh-Token'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Access-Token', 'X-Refresh-Token'],
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
  }

  // 返回一个中间件，同时挂上配置供 app.js 复用（预检请求要传同一个 options）
  const middleware = cors(options)
  middleware.options = cors(options)
  return middleware
}

module.exports = { createCors }
