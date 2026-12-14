'use strict'

// 与开发文档 6.4 节一致的错误码
const CODE = {
  OK: 200,
  ACCEPTED: 202,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  CONFLICT: 409,
  GONE: 410,
  TOO_MANY: 429,
  INTERNAL: 500
}

const MSG = {
  200: 'ok',
  202: '已接收，处理中',
  400: '参数错误',
  401: '未登录或 token 无效',
  403: '无权限访问',
  409: '任务状态冲突，稍后重试',
  410: '资源已销毁',
  429: '重试次数超限',
  500: '服务端错误'
}

function send(res, httpStatus, code, data, extraMsg) {
  res.status(httpStatus).json({
    code,
    message: extraMsg || MSG[code] || '',
    data: data === undefined ? null : data
  })
}

const ok = (res, data) => send(res, 200, CODE.OK, data)
const unauthorized = (res, msg) => fail(res, CODE.UNAUTHORIZED, msg)
const forbidden = (res, msg) => fail(res, CODE.FORBIDDEN, msg)
const accepted = (res, data, msg) => send(res, 202, CODE.ACCEPTED, data, msg)
const fail = (res, code, msg, data) => send(res, code >= 400 && code < 600 ? code : 400, code, data, msg)
const badRequest = (res, msg) => fail(res, CODE.BAD_REQUEST, msg)
const conflict = (res, msg) => fail(res, CODE.CONFLICT, msg)
const gone = (res, msg) => fail(res, CODE.GONE, msg)

module.exports = { CODE, MSG, send, ok, accepted, fail, badRequest, unauthorized, forbidden, conflict, gone }
