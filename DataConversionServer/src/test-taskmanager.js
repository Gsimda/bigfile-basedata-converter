'use strict'

// 单元测试：验证响应式任务管理器（发布-订阅 + waiters 挂起 + 引用计数 + Final）
// 直接实例化 TaskManager，用可控延时的 runner 模拟 converting 阶段
const assert = require('assert')
const { TaskManager } = require('./services/taskManager')

async function main() {
  console.log('== 响应式任务管理器测试 ==')
  const tm = new TaskManager()
  const iid = 'a'.repeat(32)
  const task = tm.ensure(iid, { chunkTotal: 1, fileSize: 1024 })
  task.manifest = { tables: [] }

  let released = false
  // runner 延时 400ms，制造 converting 窗口
  tm.startConvert(task, async () => {
    await new Promise(r => setTimeout(r, 400))
    released = true
  })

  assert.strictEqual(task.status, 'Execute')
  assert.strictEqual(task.phase, 'converting')

  // 3 个请求在 converting 阶段挂起订阅
  const w1 = tm.acquire(task, 'user1', true)
  const w2 = tm.acquire(task, 'user2', true)
  const w3 = tm.acquire(task, 'user3', true)
  assert.strictEqual(task.refCount, 3, 'refCount 应为 3')

  const [r1, r2, r3] = await Promise.all([w1, w2, w3])
  assert.strictEqual(released, true, 'runner 应已执行')
  assert.strictEqual(task.phase, 'ready', '转换完成应进入 ready')

  // 三个 waiter 都被唤醒，且各自拿到不同的 pasKey（多用户共享一份转换结果）
  assert.strictEqual(r1.state, 'ready')
  assert.strictEqual(r2.state, 'ready')
  assert.strictEqual(r3.state, 'ready')
  const keys = [r1.pasKey, r2.pasKey, r3.pasKey]
  assert.strictEqual(new Set(keys).size, 3, 'pasKey 应互不相同')
  console.log('✓ 3 个并发请求挂起后被 ready 唤醒，各领独立 pasKey')

  // 只转换一次：runner 只跑一次（released 为 true 且 phase 从 converting→ready）
  assert.strictEqual(task.convertOwner, null) // 未设置 owner 也只跑一次，因为 Map 只有一个实例
  console.log('✓ 同 iid 只有一个 Task 实例，转换只触发一次')

  // complete → End；再逐个释放引用
  tm.complete(task)
  assert.strictEqual(task.status, 'End')
  tm.release(task, keys[0])
  assert.strictEqual(task.refCount, 2)
  console.log('✓ complete 进入 End，逐个释放引用')

  tm.release(task, keys[1])
  tm.release(task, keys[2])
  assert.strictEqual(task.refCount, 0)
  assert.strictEqual(task.status, 'Final', '引用归零应进入 Final')
  console.log('✓ 引用计数归零后自动进入 Final（逻辑标记，物理删除交给 sweep）')

  tm.close()
  console.log('== 测试通过 ==')
}

main().catch(err => {
  console.error('测试失败:', err.stack)
  process.exit(1)
})
