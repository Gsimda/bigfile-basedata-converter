'use strict'

const fs = require('fs')
const jwt = require('jsonwebtoken')
const config = require('../config')

const auth = config.auth

// 校验密钥：external + RS256 用认证服务器公钥；其余用共享密钥
function verifyKey() {
  if (auth.algorithm.startsWith('RS') && auth.publicKey) {
    // 支持直接传 PEM 文本或传文件路径
    return auth.publicKey.includes('-----') ? auth.publicKey : fs.readFileSync(auth.publicKey, 'utf8')
  }
  return auth.secret
}

function signOptions(ttl) {
  const opt = { algorithm: auth.algorithm, expiresIn: ttl }
  if (auth.issuer) opt.issuer = auth.issuer
  if (auth.audience) opt.audience = auth.audience
  return opt
}

function verifyOptions() {
  const opt = { algorithms: [auth.algorithm] }
  if (auth.issuer) opt.issuer = auth.issuer
  if (auth.audience) opt.audience = auth.audience
  return opt
}

// 业务窗口 token：短效，访问业务接口时携带
function signAccessToken(payload) {
  if (auth.mode === 'external') {
    throw new Error('external 模式下业务 token 由认证服务器签发，本服务不签发')
  }
  return jwt.sign({ ...payload, typ: 'access' }, auth.secret, signOptions(auth.accessTtl))
}

// 认证服务器 token：长效，仅用于换发 access token
function signRefreshToken(payload) {
  if (auth.mode === 'external') {
    throw new Error('external 模式下 refresh token 由认证服务器签发')
  }
  return jwt.sign({ ...payload, typ: 'refresh' }, auth.secret, signOptions(auth.refreshTtl))
}

function verify(token, expectedTyp) {
  try {
    const decoded = jwt.verify(token, verifyKey(), verifyOptions())
    if (expectedTyp && decoded.typ !== expectedTyp) {
      return { ok: false, error: 'TOKEN_TYPE_MISMATCH' }
    }
    return { ok: true, payload: decoded }
  } catch (err) {
    const map = {
      TokenExpiredError: 'TOKEN_EXPIRED',
      JsonWebTokenError: 'TOKEN_INVALID',
      NotBeforeError: 'TOKEN_NOT_ACTIVE'
    }
    return { ok: false, error: map[err.name] || 'TOKEN_INVALID' }
  }
}

const verifyAccessToken = token => verify(token, 'access')
const verifyRefreshToken = token => verify(token, 'refresh')

module.exports = {
  mode: auth.mode,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken
}
