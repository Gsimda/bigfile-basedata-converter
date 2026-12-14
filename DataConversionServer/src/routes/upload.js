'use strict'

const express = require('express')
const multer = require('multer')
const fs = require('fs')
const config = require('../config')
const storage = require('../services/storage')
const hasher = require('../services/hasher')
const { split } = require('../services/splitter')
const response = require('../utils/response')
const logger = require('../utils/logger')

const router = express.Router()
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.chunkSize * 2 } })

// POST /api/task/init —— 创建任务，秒传预判，返回已上传分片支持续传
router.post('/task/init', async (req, res) => {
  try {
    const { fileSize, chunkTotal, md5: clientMd5, sampleHash, fileName } = req.body
    if (!fileSize || !chunkTotal) return response.badRequest(res, '缺少 fileSize 或 chunkTotal')
    const size = Number(fileSize)
    const total = Number(chunkTotal)
    const providedMd5 = (clientMd5 && /^[a-f0-9]{32}$/i.test(clientMd5))
      ? clientMd5.toLowerCase() : ''

    // ① 秒传命中：只有全文件 MD5（权威 iid）命中已 ready 的任务才可复用。
    //    客户端 MD5 在 complete 时由后端重新计算复核，伪造会当场拒绝。
    if (providedMd5) {
      const hit = req.app.locals.tasks.get(providedMd5)
      if (hit && hit.status === 'Execute' && hit.phase === 'ready') {
        return response.ok(res, {
          iid: hit.iid, status: 'Execute', phase: 'ready', instant: true,
          manifest: hit.manifest
        })
      }
    }

    // ② 采样指纹只做预判：命中也绝不直接复用（三块采样无法保证唯一），
    //    必须继续上传，由后端合并后全文件 MD5 复核。
    let sampleHit = false
    if (sampleHash) {
      for (const t of req.app.locals.tasks.tasks.values()) {
        if (t.sampleHash === sampleHash && t.status === 'Execute' && t.phase === 'ready') {
          sampleHit = true
          break
        }
      }
    }

    // 临时 iid：未提供 MD5 时先给占位键，complete 复核后迁移到权威 MD5
    const iid = providedMd5 || hasher.md5(Buffer.from(`${fileName || ''}:${size}:${total}:${Date.now()}`))

    let task = req.app.locals.tasks.get(iid)
    if (!task) {
      task = req.app.locals.tasks.ensure(iid, {
        chunkTotal: total, fileSize: size, sampleHash,
        clientMd5: providedMd5, sampleHit
      })
      task.meta.fileName = fileName
    }
    const uploaded = await storage.listChunks(iid)
    return response.ok(res, {
      iid, status: task.status, phase: task.phase,
      chunkSize: config.chunkSize, uploadedChunks: uploaded,
      sampleHit
    })
  } catch (err) {
    logger.error(err)
    return response.fail(res, response.CODE.INTERNAL, err.message)
  }
})

// POST /api/chunk/upload —— 单片上传（multipart: iid, index, total, chunk）
router.post('/chunk/upload', upload.single('chunk'), async (req, res) => {
  try {
    const iid = req.body.iid
    const index = Number(req.body.index)
    const total = Number(req.body.total)
    if (!iid || !Number.isInteger(index) || !req.file) {
      return response.badRequest(res, '缺少 iid/index/chunk')
    }
    if (!/^[a-f0-9]{32}$/i.test(iid)) return response.badRequest(res, '非法 iid')

    const task = req.app.locals.tasks.get(iid)
    if (!task) return response.conflict(res, '任务不存在，请先 init')
    if (task.status !== 'Initial') return response.conflict(res, `状态冲突：${task.status}`)

    await storage.writeChunk(iid, index, req.file.buffer)
    task.chunkReceived = Math.max(task.chunkReceived, index + 1)
    if (total) task.chunkTotal = total
    task.touch()
    return response.ok(res, { received: index, status: task.status, chunkReceived: task.chunkReceived })
  } catch (err) {
    logger.error(err)
    return response.fail(res, response.CODE.INTERNAL, err.message)
  }
})

// POST /api/task/complete —— 停止上传，触发 MD5 复核与异步转换
router.post('/task/complete', async (req, res) => {
  try {
    let iid = req.body.iid
    const task = req.app.locals.tasks.get(iid)
    if (!task) return response.conflict(res, '任务不存在')
    if (task.status !== 'Initial') return response.conflict(res, `状态冲突：${task.status}`)

    // 拼接完整字节流并复核 MD5（决策 1：后端全文件 MD5 是权威）
    const assembled = await storage.assemble(iid, task.chunkTotal)
    const realMd5 = hasher.md5(assembled.buffer)
    if (task.meta.clientMd5 && realMd5 !== task.meta.clientMd5) {
      return response.badRequest(res, 'MD5 复核不一致')
    }
    task.md5 = realMd5

    // 若 init 时未提供 MD5（临时 iid），复核后迁移到权威 iid；
    // 若权威 iid 已有 ready 任务，则当前重复上传直接复用已有结果。
    if (iid !== realMd5) {
      const mgr = req.app.locals.tasks
      const existing = mgr.get(realMd5)
      if (existing && existing.status === 'Execute' && existing.phase === 'ready') {
        mgr.abort(task, '重复文件，复用已有结果')
        return response.ok(res, { iid: realMd5, status: 'Execute', phase: 'ready', instant: true })
      }
      await storage.migrateIid(iid, realMd5)
      mgr.tasks.delete(iid)
      task.iid = realMd5
      mgr.tasks.set(realMd5, task)
      iid = realMd5
    }

    // 启动异步转换（响应式任务管理器负责广播状态）
    req.app.locals.tasks.startConvert(task, async (t) => {
      const { manifest, files } = split(assembled.buffer.toString('utf8'), realMd5)
      for (const f of files) {
        await storage.writeResult(t.iid, f.name, f.content)
      }
      t.manifest = manifest
      logger.info({ iid: t.iid, tables: manifest.tables.length, event: 'converted' })
    })

    return response.ok(res, { iid, status: 'Execute', phase: 'converting' })
  } catch (err) {
    logger.error(err)
    return response.fail(res, response.CODE.INTERNAL, err.message)
  }
})

module.exports = router
