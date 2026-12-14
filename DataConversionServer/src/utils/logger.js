'use strict'

// 轻量日志：pino 是可选依赖，未安装时退化为 console
let pino = null
try {
  pino = require('pino')
} catch (_) {
  // 可选依赖缺失，使用内置实现
}

const level = process.env.LOG_LEVEL || 'info'

const fallback = {
  info: (...a) => console.log('[info]', ...a),
  warn: (...a) => console.warn('[warn]', ...a),
  error: (...a) => console.error('[error]', ...a),
  debug: (...a) => {
    if (level === 'debug') console.log('[debug]', ...a)
  }
}

module.exports = pino ? pino({ level }) : fallback
