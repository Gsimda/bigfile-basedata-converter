'use strict'

const token = require('../utils/token')
const response = require('../utils/response')
const logger = require('../utils/logger')

// 从请求中提取 access token，兼容三种携带方式：
//   1) Authorization: Bearer <token>   （业务窗口标准方式）
//   2) X-Access-Token: <token>         （前端 fetch 自定义头）
//   3) ?access_token=<token>           （分片下载等无法自定义头的场景）
function extract(req) {
  const authHeader = req.headers.authorization || ''
  if (/^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim()
  }
  if (req.headers['x-access-token']) {
    return String(req.headers['x-access-token']).trim()
  }
  if (req.query && req.query.access_token) {
    return String(req.query.access_token).trim()
  }
  return null
}

// 白名单：支持精确路径与前缀（以 * 结尾）
function isWhitelisted(path, whitelist) {
  return (whitelist || []).some(rule => {
    if (rule.endsWith('*')) return path.startsWith(rule.slice(0, -1))
    return path === rule
  })
}

function createAuth(whitelist) {
  return function requireAuth(req, res, next) {
    const path = req.path || req.originalUrl.split('?')[0]

    // 白名单放行（健康检查、登录、静态资源等）
    if (isWhitelisted(path, whitelist)) return next()

    const raw = extract(req)
    if (!raw) {
      return response.unauthorized(res, '缺少 access token')
    }

    const result = token.verifyAccessToken(raw)
    if (!result.ok) {
      const msg = {
        TOKEN_EXPIRED: 'access token 已过期，请刷新',
        TOKEN_TYPE_MISMATCH: '不能使用认证 token 访问业务接口',
        TOKEN_INVALID: 'access token 无效'
      }[result.error] || 'token 校验失败'
      return response.unauthorized(res, msg)
    }

    // 校验通过，注入用户信息供下游路由使用
    req.user = result.payload
    next()
  }
}

// 可选校验：有 token 就解析，没有也放行（用于公开接口读取用户身份）
function optionalAuth(req, res, next) {
  const raw = extract(req)
  if (raw) {
    const result = token.verifyAccessToken(raw)
    if (result.ok) req.user = result.payload
    else logger.debug('optionalAuth 忽略无效 token:', result.error)
  }
  next()
}

module.exports = { createAuth, optionalAuth, extract }
