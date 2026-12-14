'use strict'

const { EventEmitter } = require('events')
const config = require('../config')
const logger = require('../utils/logger')
const { pasKey } = require('./hasher')
const storage = require('./storage')

// 响应式任务管理器：Map<iid, Task> + waiters
// 等价 Vue 依赖收集 + 派发更新：读状态时收集订阅者，状态变更时 notify 唤醒
// 单机用进程内 EventEmitter；多实例可挂 Redis Pub/Sub（此处留接口）

class Task extends EventEmitter {
  constructor(iid, meta) {
    super()
    this.setMaxListeners(0)
    this.iid = iid
    this.meta = meta || {}
    this.status = 'Initial'          // Initial / Execute / End / Final
    this.phase = null                // converting / ready（Execute 内部）
    this.chunkTotal = this.meta.chunkTotal || 0
    this.chunkReceived = 0
    this.fileSize = this.meta.fileSize || 0
    this.sampleHash = this.meta.sampleHash || ''
    this.md5 = ''
    this.error = null
    this.refCount = 0
    this.tokens = new Map()          // pasKey -> { user, status, expiresAt }
    this.manifest = null
    this.convertOwner = null
    this.convertDeadline = 0
    this.createdAt = Date.now()
    this.updatedAt = Date.now()
    this.readyAt = 0
    this.failCount = 0
    this.lostCount = 0
  }

  touch() {
    this.updatedAt = Date.now()
    return this
  }

  // 状态变更后统一广播，唤醒全部 waiter
  emitState() {
    this.emit('state', this.snapshot())
    // 就绪时额外发 ready，供 acquire 挂起请求 resolve
    if (this.status === 'Execute' && this.phase === 'ready') {
      this.emit('ready', this.snapshot())
    }
    if (this.status === 'Final') this.emit('final', this.snapshot())
  }

  snapshot() {
    return {
      iid: this.iid,
      status: this.status,
      phase: this.phase,
      chunkTotal: this.chunkTotal,
      chunkReceived: this.chunkReceived,
      refCount: this.refCount,
      error: this.error,
      ready: this.status === 'Execute' && this.phase === 'ready'
    }
  }
}

class TaskManager {
  constructor() {
    this.tasks = new Map()
    this.timer = setInterval(() => this.sweep(), config.cleanupInterval)
    this.timer.unref && this.timer.unref()
  }

  get(iid) {
    return this.tasks.get(iid) || null
  }

  // 创建或获取任务：同 iid 只有一个 Task 实例
  ensure(iid, meta) {
    let task = this.tasks.get(iid)
    if (!task) {
      task = new Task(iid, meta)
      this.tasks.set(iid, task)
      logger.info({ iid, event: 'task_created' })
    } else {
      task.touch()
    }
    return task
  }

  // 上传完成：进入 Execute(converting)，启动转换超时看门狗
  startConvert(task, runner) {
    if (task.status !== 'Initial') {
      throw new Error(`状态冲突：当前 ${task.status}`)
    }
    task.status = 'Execute'
    task.phase = 'converting'
    task.convertDeadline = Date.now() + config.convertTimeout
    task.touch()
    task.emitState()

    const watchdog = setTimeout(() => {
      if (task.phase === 'converting') {
        this.fail(task, '转换超时：未能在规定时间完成')
      }
    }, config.convertTimeout)
    watchdog.unref && watchdog.unref()

    Promise.resolve()
      .then(() => runner(task))
      .then(() => {
        clearTimeout(watchdog)
        this.ready(task)
      })
      .catch(err => {
        clearTimeout(watchdog)
        this.fail(task, err && err.message ? err.message : String(err))
      })
  }

  // 转换完成：phase -> ready，广播唤醒所有 waiter
  ready(task) {
    if (task.status !== 'Execute' || task.phase !== 'converting') return
    task.phase = 'ready'
    task.readyAt = Date.now()
    task.touch()
    logger.info({ iid: task.iid, event: 'task_ready' })
    task.emitState()
  }

  fail(task, reason) {
    task.error = reason
    logger.error({ iid: task.iid, reason, event: 'task_failed' })
    task.emitState()
    this.finalize(task)
  }

  // 订阅：converting 时挂起等待 ready；ready 时立即返回
  acquire(task, userId, wait) {
    // 每个订阅者领取自己的 pasKey，便于单独释放引用
    const key = pasKey()
    task.tokens.set(key, {
      user: userId || 'anonymous',
      status: 'active',
      expiresAt: Date.now() + config.taskTtl
    })
    task.refCount += 1
    task.touch()

    if (task.status === 'Final') {
      task.tokens.delete(key)
      task.refCount = Math.max(0, task.refCount - 1)
      return Promise.resolve({ state: 'gone' })
    }
    if (task.status === 'Execute' && task.phase === 'ready') {
      task.emitState()
      return Promise.resolve({ state: 'ready', pasKey: key, manifest: task.manifest })
    }
    if (task.error) {
      return Promise.resolve({ state: 'failed', error: task.error })
    }
    if (!wait) {
      return Promise.resolve({ state: task.status, phase: task.phase })
    }

    // 挂起：监听 ready / final / state，任一触发即 resolve
    return new Promise(resolve => {
      let done = false
      const timer = setTimeout(() => {
        if (done) return
        done = true
        cleanup()
        resolve({ state: task.status, phase: task.phase, timeout: true })
      }, config.waitTimeout)
      timer.unref && timer.unref()

      const onReady = () => {
        if (done) return
        done = true
        cleanup()
        resolve({ state: 'ready', pasKey: key, manifest: task.manifest })
      }
      const onFinal = () => {
        if (done) return
        done = true
        cleanup()
        resolve({ state: 'failed', error: task.error || '任务已终止' })
      }
      const cleanup = () => {
        clearTimeout(timer)
        task.off('ready', onReady)
        task.off('final', onFinal)
      }
      task.once('ready', onReady)
      task.once('final', onFinal)
    })
  }

  // 释放一次引用；归零则进入 Final
  release(task, key) {
    const token = task.tokens.get(key)
    if (!token || token.status !== 'active') return { ok: false, refCount: task.refCount }
    token.status = 'released'
    token.releasedAt = Date.now()
    task.tokens.delete(key)
    task.refCount = Math.max(0, task.refCount - 1)
    task.touch()
    logger.info({ iid: task.iid, key: key.slice(0, 6), refCount: task.refCount, event: 'token_released' })
    if (task.refCount === 0 && task.status === 'End') {
      this.finalize(task)
    }
    return { ok: true, refCount: task.refCount }
  }

  // 前端告知接收完毕：End；若引用已归零直接 Final
  complete(task) {
    if (task.status !== 'Execute' || task.phase !== 'ready') {
      throw new Error(`状态冲突：当前 ${task.status}/${task.phase}`)
    }
    task.status = 'End'
    task.touch()
    task.emitState()
    if (task.refCount === 0) this.finalize(task)
  }

  abort(task, reason) {
    task.error = reason || '主动终止'
    task.touch()
    this.finalize(task)
  }

  // Final 是逻辑标记；物理删除由 sweep 定时任务执行
  finalize(task) {
    task.status = 'Final'
    task.touch()
    logger.info({ iid: task.iid, event: 'task_final' })
    task.emitState()
    task.emit('final', task.snapshot())
  }

  // 定时扫描：Final 任务物理销毁；ready 超时无人下载也进 Final
  async sweep() {
    const now = Date.now()
    for (const task of this.tasks.values()) {
      if (task.status === 'Final') {
        try {
          await storage.destroy(task.iid)
          this.tasks.delete(task.iid)
          logger.info({ iid: task.iid, event: 'task_destroyed' })
        } catch (err) {
          logger.error({ iid: task.iid, err: err.message, event: 'destroy_failed' })
        }
        continue
      }
      if (task.status === 'Execute' && task.phase === 'ready' && task.readyAt &&
          now - task.readyAt > config.taskTtl) {
        this.finalize(task)
        continue
      }
      // 过期 token 释放
      for (const [key, token] of task.tokens) {
        if (token.status === 'active' && now > token.expiresAt) {
          this.release(task, key)
        }
      }
    }
  }

  close() {
    clearInterval(this.timer)
    this.tasks.clear()
  }
}

module.exports = { Task, TaskManager }
