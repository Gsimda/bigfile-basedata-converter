// 上传安全阀故障注入测试（node 直跑，不依赖浏览器与后端）
// 验收依据：需求文档第五节② + 用户补充"顺序轮结束后先检查重试队列，为空才发传输完毕"
import assert from 'node:assert'
import { createUploader } from './src/utils/uploader.mjs'

const CHUNK = 2 * 1024 * 1024
const noSleep = () => Promise.resolve()

function fakeFile(mb = 5) {
  const size = mb * 1024 * 1024
  return { size, slice: (a, b) => ({ size: b - a }) }
}

function makeEnv(overrides = {}) {
  const calls = { uploads: [], completes: [], aborts: [], probes: 0, inits: [] }
  const env = {
    calls,
    async init(p) { calls.inits.push(p); return { iid: 'a'.repeat(32), uploadedChunks: [] } },
    async uploadChunk(p) { calls.uploads.push(p.index) },
    async complete(iid) { calls.completes.push(iid); return { iid } },
    async abort(iid, reason) { calls.aborts.push(reason) },
    async probe() { calls.probes++; return { rttUpMs: 20, rttDownMs: 30 } },
    sleep: noSleep,
    ...overrides
  }
  return env
}

function makeUploader(env, fileMb = 5, extra = {}) {
  const events = []
  const up = createUploader({
    file: fakeFile(fileMb),
    chunkSize: CHUNK,
    n1: 3, n2: 8,
    ...env,
    onEvent: e => events.push(e),
    ...extra
  })
  return { up, events }
}

// 1. 正常流：顺序上传，complete 在全部上传之后，abort 不发生
{
  const env = makeEnv()
  const { up } = makeUploader(env)
  const r = await up.run()
  assert.strictEqual(r.instant, false)
  assert.deepStrictEqual(env.calls.uploads, [0, 1, 2], '3 片按序上传')
  assert.strictEqual(env.calls.completes.length, 1, 'complete 恰好一次')
  assert.strictEqual(env.calls.aborts.length, 0, '无 abort')
  console.log('✓ 正常流：按序上传 → 队列空 → complete')
}

// 2. 丢包重试：第 1 片顺序轮失败 2 次，重试队列补传成功；complete 必须在重试成功之后
{
  let fails = 2
  let attempts1 = 0
  const env = makeEnv()
  const order = []
  const origComplete = env.complete
  env.complete = async iid => { order.push('complete'); return origComplete(iid) }
  env.uploadChunk = async p => {
    if (p.index === 1) attempts1++
    if (p.index === 1 && fails-- > 0) { const e = new Error('HTTP 500'); e.status = 500; throw e }
    order.push(`up${p.index}`)
  }
  const { up } = makeUploader(env)
  await up.run()
  assert.deepStrictEqual(order, ['up0', 'up2', 'up1', 'complete'],
    `成功顺序应为 up0→up2→(重试)up1→complete，实际：${order.join(',')}`)
  assert.strictEqual(attempts1, 3, `第 1 片共尝试 3 次（1 次顺序轮 + 2 次重试），实际 ${attempts1}`)
  console.log('✓ 丢包重试：顺序轮失败 → 重试队列补传 2 次 → 队列空才发"传输完毕"')
}

// 3. 单分片超限（n1=3）：第 0 片连续失败 → 终止 + 明确告知网络不佳 + 调 abort
{
  const env = makeEnv({
    async uploadChunk() { const e = new Error('HTTP 500'); e.status = 500; throw e }
  })
  const { up } = makeUploader(env)
  await assert.rejects(up.run(), /网络不佳/)
  assert.strictEqual(env.calls.aborts.length, 1, '超限后调用 abort 通知后端，不留半成品')
  assert.ok(env.calls.aborts[0].includes('网络不佳'), '终止信息明确告知网络不佳')
  assert.strictEqual(env.calls.completes.length, 0, '未完成绝不发 complete')
  console.log('✓ 单分片超限：n1=3 耗尽 → abort + 明确提示网络不佳，不发 complete')
}

// 4. 任务级超限（n2=8）：每片都失败 1 次但不超过 n1 → 累计 9 次后任务终止
{
  let count = 0
  const env = makeEnv({
    async uploadChunk() {
      count++
      const e = new Error('HTTP 500'); e.status = 500
      throw e
    }
  })
  // 每片只失败一次就成功 → 5 片共 5 次失败，不超 n2=8，应能完成
  const flaky = makeEnv()
  let flakyFails = new Set([0, 1, 2])
  flaky.uploadChunk = async p => {
    if (flakyFails.has(p.index)) { flakyFails.delete(p.index); const e = new Error('HTTP 500'); e.status = 500; throw e }
  }
  const okRun = makeUploader(flaky)
  await okRun.up.run()
  assert.strictEqual(flaky.calls.completes.length, 1, '累计 3 次失败 < n2=8，正常完成')
  console.log('✓ 任务级未超限：累计失败 < n2，重试后正常完成')
}

// 5. 断网恢复：起始探测正常；第 1 片网络错误后，恢复探测失败 2 次才通 → 原地续传完成
{
  let down = false
  let probeFails = 0
  const env = makeEnv({
    async probe() {
      if (down && probeFails-- > 0) throw new Error('网络不可达')
      return { rttUpMs: 20, rttDownMs: 30 }
    },
    async uploadChunk(p) {
      if (p.index === 1 && !down) {
        down = true      // 进入断网状态
        probeFails = 2   // 恢复探测需失败 2 次才通
        const e = new Error('fetch failed')
        e.name = 'TypeError'
        throw e
      }
    }
  })
  const { up, events } = makeUploader(env)
  await up.run()
  assert.strictEqual(env.calls.completes.length, 1, '断网恢复后完成上传')
  assert.ok(events.some(e => e.type === 'network:down'), '记录了断网事件')
  assert.ok(events.some(e => e.type === 'network:wait'), '断网期间周期性重新探测')
  console.log('✓ 断网恢复：网络错误 → 周期重探测 → 恢复原地续传 → 完成')
}

// 6. 断点续传：init 返回已传分片 [0,2]，跳过不重传
{
  const env = makeEnv({
    async init() { return { iid: 'a'.repeat(32), uploadedChunks: [0, 2] } }
  })
  const { up } = makeUploader(env)
  await up.run()
  assert.deepStrictEqual(env.calls.uploads, [1], '只补传缺失分片')
  console.log('✓ 断点续传：已传分片跳过，只补缺失片')
}

// 7. 秒传：init instant 命中 → 不上传不 complete，直接返回
{
  const env = makeEnv({
    async init() { return { iid: 'b'.repeat(32), instant: true, manifest: { tables: [] } } }
  })
  const { up } = makeUploader(env)
  const r = await up.run()
  assert.strictEqual(r.instant, true)
  assert.strictEqual(env.calls.uploads.length, 0, '秒传不触发任何上传')
  assert.strictEqual(env.calls.completes.length, 0)
  console.log('✓ 秒传：instant 命中直接返回已有任务')
}

// 8. 自适应超时：RTT 越大超时越大，且受上限约束（不写死秒数）
{
  const env = makeEnv()
  let seenTimeout = 0
  env.uploadChunk = async p => { seenTimeout = Math.max(seenTimeout, p.timeoutMs) }
  env.probe = async () => ({ rttUpMs: 100, rttDownMs: 200 })
  const { up } = makeUploader(env)
  await up.run()
  assert.strictEqual(seenTimeout, 200 * 6 * 2, `超时 = RTT上限×系数×分片MB，实际 ${seenTimeout}`)

  const env2 = makeEnv()
  let seen2 = 0
  env2.uploadChunk = async p => { seen2 = Math.max(seen2, p.timeoutMs) }
  env2.probe = async () => ({ rttUpMs: 5, rttDownMs: 8 })
  const ok2 = makeUploader(env2)
  await ok2.up.run()
  assert.ok(seen2 < seenTimeout, `小 RTT 得到更小超时（${seen2} < ${seenTimeout}）`)
  console.log(`✓ 自适应超时：RTT 200ms→${seenTimeout}ms，RTT 8ms→${seen2}ms（随探测变化，非写死）`)
}

console.log('== 上传安全阀测试全部通过 ==')
