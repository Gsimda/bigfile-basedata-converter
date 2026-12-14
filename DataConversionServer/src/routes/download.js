'use strict'

const express = require('express')
const response = require('../utils/response')
const storage = require('../services/storage')
const logger = require('../utils/logger')

const router = express.Router()

// GET /api/chunk/download —— 按清单取回单个结果分片
router.get('/chunk/download', async (req, res) => {
  try {
    const { iid, pasKey, file } = req.query
    const task = req.app.locals.tasks.get(iid)
    if (!task) return response.gone(res, '任务不存在或已销毁')
    const token = task.tokens.get(pasKey)
    if (!token || token.status !== 'active') return response.conflict(res, 'pasKey 无效')
    if (!(task.status === 'Execute' && task.phase === 'ready')) {
      return response.accepted(res, { status: task.status, phase: task.phase })
    }
    if (!file || !/^[\w.\-]+\.json$/.test(file)) return response.badRequest(res, '非法文件名')

    const buf = await storage.readResult(iid, file)
    res.set('Content-Type', 'application/json; charset=utf-8')
    res.set('Content-Length', String(buf.length))
    return res.status(200).send(buf)
  } catch (err) {
    logger.error(err)
    return response.fail(res, response.CODE.INTERNAL, err.message)
  }
})

// POST /api/download/done —— 前端确认接收完毕：释放引用；全部归零则 End -> Final
router.post('/download/done', (req, res) => {
  const { iid, pasKey } = req.body
  const task = req.app.locals.tasks.get(iid)
  if (!task) return response.gone(res, '任务不存在或已销毁')
  const result = req.app.locals.tasks.release(task, pasKey)
  if (!result.ok) return response.conflict(res, 'pasKey 无效或已释放')

  // 状态语义（需求文档第五节）：End = 前端确认接收完毕；Final = 引用计数归零。
  // 多用户共享时每个 pasKey 独立释放，最后一个释放才触发 End -> Final。
  if (result.refCount === 0 && task.status === 'Execute' && task.phase === 'ready') {
    req.app.locals.tasks.complete(task)
  }
  return response.ok(res, { refCount: result.refCount, status: task.status })
})

// POST /api/task/abort —— 丢包超限或主动取消，置 Final
router.post('/task/abort', (req, res) => {
  const { iid, reason } = req.body
  const task = req.app.locals.tasks.get(iid)
  if (!task) return response.gone(res, '任务不存在或已销毁')
  req.app.locals.tasks.abort(task, reason)
  return response.ok(res, { iid, status: 'Final' })
})

module.exports = router
