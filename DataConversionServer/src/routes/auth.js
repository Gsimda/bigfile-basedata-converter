'use strict'

const express = require('express')
const router = express.Router()
const config = require('../config')
const token = require('../utils/token')
const response = require('../utils/response')

const auth = config.auth

// POST /api/auth/login
// self 模式：校验演示账号后签发双 token
// external 模式：本服务不签发，返回提示走认证服务器
router.post('/auth/login', (req, res) => {
  if (auth.mode === 'external') {
    return response.fail(res, 403, 'external 模式请到认证服务器登录换取 token')
  }

  const { username, password } = req.body || {}
  if (username !== auth.demoUser || password !== auth.demoPass) {
    return response.unauthorized(res, '账号或密码错误')
  }

  const identity = { sub: username, role: 'admin' }
  const accessToken = token.signAccessToken(identity)
  const refreshToken = token.signRefreshToken(identity)

  return response.ok(res, {
    tokenType: 'Bearer',
    accessToken,
    refreshToken,
    expiresIn: auth.accessTtl
  })
})

// POST /api/auth/refresh
// 用认证服务器 token（refresh token）换发新的业务 token
router.post('/auth/refresh', (req, res) => {
  if (auth.mode === 'external') {
    return response.fail(res, 403, 'external 模式请到认证服务器刷新 token')
  }

  const raw = req.body && (req.body.refreshToken || req.body.refresh_token)
  if (!raw) return response.badRequest(res, '缺少 refresh token')

  const result = token.verifyRefreshToken(raw)
  if (!result.ok) {
    const msg = result.error === 'TOKEN_EXPIRED'
      ? 'refresh token 已过期，请重新登录'
      : result.error === 'TOKEN_TYPE_MISMATCH'
        ? '不能使用业务 token 刷新'
        : 'refresh token 无效'
    return response.unauthorized(res, msg)
  }

  const p = result.payload
  const accessToken = token.signAccessToken({ sub: p.sub, role: p.role })
  return response.ok(res, {
    tokenType: 'Bearer',
    accessToken,
    expiresIn: auth.accessTtl
  })
})

// GET /api/auth/me —— 需业务 token（由全局中间件校验后 req.user 已注入）
router.get('/auth/me', (req, res) => {
  if (!req.user) return response.unauthorized(res, '未登录')
  return response.ok(res, {
    user: req.user.sub,
    role: req.user.role,
    issuedAt: req.user.iat,
    expiresAt: req.user.exp
  })
})

module.exports = router
