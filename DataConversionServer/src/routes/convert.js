'use strict'

const express = require('express')
const config = require('../config')
const response = require('../utils/response')
const logger = require('../utils/logger')

const router = express.Router()

// GET /api/task/status —— 轻量轮询（与订阅通知互补）
router.get('/task/status', (req, res) => {
  const task = req.app.locals.tasks.get(req.query.iid)
  if (!task) return response.gone(res, '任务不存在或已销毁')
  return response.ok(res, { ...task.snapshot(), progress: task.chunkTotal
    ? Math.round(task.chunkReceived / task.chunkTotal * 100) : 0 })
})

// POST /api/convert/acquire —— 转换入口；wait=true 时挂起订阅
router.post('/convert/acquire', async (req, res) => {
  try {
    const { iid, wait, user } = req.body
    const task = req.app.locals.tasks.get(iid)
    if (!task) return response.gone(res, '任务不存在或已销毁')

    const shouldWait = wait === true || wait === 'true' || wait === '1'
    const result = await req.app.locals.tasks.acquire(task, user, shouldWait)

    if (result.state === 'gone') return response.gone(res, '任务已销毁')
    if (result.state === 'failed') return response.fail(res, response.CODE.INTERNAL, result.error)
    if (result.state === 'ready') {
      return response.ok(res, { pasKey: result.pasKey, manifest: result.manifest })
    }
    // converting / Initial 且未挂起：返回 202 让前端重试
    return response.accepted(res, { status: result.state, phase: result.phase }, '转换中，请稍后重试')
  } catch (err) {
    logger.error(err)
    return response.fail(res, response.CODE.INTERNAL, err.message)
  }
})

// POST /api/convert/mongo —— MongoDB 解析链接口预留（决策 3：无样本，本期不实测）
router.post('/convert/mongo', (req, res) => {
  return res.status(501).json({
    code: 501,
    message: 'MongoDB 解析链本期为接口预留，请用 supermall.sql 走 MySQL 链完成演示',
    data: null
  })
})

// GET /api/convert/result —— 获取 manifest（分割信息+下载信息）
router.get('/convert/result', (req, res) => {
  const { iid, pasKey } = req.query
  const task = req.app.locals.tasks.get(iid)
  if (!task) return response.gone(res, '任务不存在或已销毁')
  if (!task.tokens.has(pasKey)) return response.conflict(res, 'pasKey 无效')
  if (!(task.status === 'Execute' && task.phase === 'ready')) {
    return response.accepted(res, { status: task.status, phase: task.phase })
  }
  return response.ok(res, task.manifest)
})

module.exports = router
