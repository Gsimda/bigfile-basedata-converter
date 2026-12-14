// 端到端：真实 uploader.mjs × 真实后端 × 真实 supermall.sql
// 验证：探测 → init → 10 片上传 → complete → 秒传命中（第二次）
import assert from 'node:assert'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { createUploader } from './src/utils/uploader.mjs'

const BASE = 'http://127.0.0.1:3000'
const SQL = 'C:/Users/Administrator/Desktop/supermall.sql'

let TOKEN = ''
async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { ...(options.headers || {}), ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) }
  })
  const body = await res.json().catch(() => null)
  if (!body || body.code !== 200) throw new Error(`${path} -> ${res.status} ${JSON.stringify(body)}`)
  return body.data
}

// 登录
{
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' })
  })
  const body = await res.json()
  TOKEN = body.data.accessToken
  assert.ok(TOKEN, '登录失败')
  console.log('✓ 登录')
}

const buf = fs.readFileSync(SQL)
const md5 = crypto.createHash('md5').update(buf).digest('hex')
const file = {
  size: buf.length,
  slice: (a, b) => new Blob([buf.subarray(a, b)])
}

function makeIo() {
  return {
    async probe() {
      const downs = []
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now()
        await fetch(`${BASE}/health?_=${i}`)
        downs.push(performance.now() - t0)
      }
      const ups = []
      for (let i = 0; i < 2; i++) {
        const t0 = performance.now()
        await fetch(`${BASE}/api/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        ups.push(performance.now() - t0)
      }
      const avg = a => a.reduce((s, x) => s + x, 0) / a.length
      return { rttUpMs: Math.round(avg(ups)), rttDownMs: Math.round(avg(downs)) }
    },
    init: p => api('/api/task/init', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...p, md5 })
    }),
    uploadChunk: async ({ iid, index, total, blob, timeoutMs }) => {
      const form = new FormData()
      form.append('iid', iid)
      form.append('index', String(index))
      form.append('total', String(total))
      form.append('chunk', blob, `chunk_${index}`)
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), timeoutMs)
      try {
        const res = await fetch(`${BASE}/api/chunk/upload`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${TOKEN}` },
          body: form,
          signal: ctrl.signal
        })
        const body = await res.json()
        if (body.code !== 200) throw new Error(`分片 ${index} -> ${JSON.stringify(body)}`)
      } finally {
        clearTimeout(timer)
      }
    },
    complete: iid => api('/api/task/complete', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ iid })
    }),
    abort: (iid, reason) => api('/api/task/abort', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ iid, reason })
    })
  }
}

// 第一次：完整上传
const events = []
const up1 = createUploader({ file, ...makeIo(), onEvent: e => events.push(e) })
const t0 = Date.now()
const r1 = await up1.run()
assert.strictEqual(r1.instant, false)
assert.strictEqual(r1.iid, md5, `权威 iid 应为全文件 MD5，实际 ${r1.iid}`)
const probeEv = events.find(e => e.type === 'probe:done')
console.log(`✓ 首次上传完成：${events.filter(e => e.type === 'chunk:ok').length} 片，` +
  `RTT 上行${probeEv.rtt.rttUpMs}ms/下行${probeEv.rtt.rttDownMs}ms → 超时${probeEv.timeoutMs}ms，` +
  `耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`)

// 第二次：同一文件，任务尚在转换中 → 按合同转入下载（busy），不得再发 complete
const up2 = createUploader({ file, ...makeIo(), onEvent: () => {} })
const r2 = await up2.run()
assert.strictEqual(r2.busy, true, '任务已存在且非 Initial，应返回 busy 转下载')
assert.strictEqual(r2.iid, md5)
console.log(`✓ 二次上传命中已有任务：status=${r2.status}/phase=${r2.phase}，转下载不重发 complete`)

// 第三次：等转换完成后 → 秒传 instant 命中（全文件 MD5 权威去重）
await new Promise(res => setTimeout(res, 4000))
const up3 = createUploader({ file, ...makeIo(), onEvent: () => {} })
const r3 = await up3.run()
assert.strictEqual(r3.instant, true, '转换完成后应秒传命中')
assert.strictEqual(r3.iid, md5)
console.log('✓ 三次上传秒传命中（0 片上传，直接返回已有结果）')

console.log('== 端到端上传验证通过 ==')
