// 并发共享 + 密钥下载 e2e（真实后端）：
// 变体文件制造 converting 窗口 → 3 并发 acquire(wait=true) 挂起
// → 转换完成统一唤醒，各领独立 pasKey（且后端只转换一次，日志佐证）
// → 按清单下载（downloader.mjs 真实链路）→ done ×3 → refCount 归零 → Final
import assert from 'node:assert'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { createDownloader } from './src/utils/downloader.mjs'

const BASE = 'http://127.0.0.1:3000'
const SQL = 'C:/Users/Administrator/Desktop/supermall.sql'
const CHUNK = 2 * 1024 * 1024

let TOKEN = ''
async function raw(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { ...(options.headers || {}), ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) }
  })
  const body = await res.json().catch(() => null)
  return { status: res.status, body }
}
async function api(path, options = {}) {
  const { status, body } = await raw(path, options)
  if (!body || body.code !== 200) throw new Error(`${path} -> ${status} ${JSON.stringify(body)}`)
  return body.data
}

// 0. 登录
{
  const { body } = await raw('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' })
  })
  TOKEN = body.data.accessToken
  assert.ok(TOKEN)
}

// 1. 变体文件：中间改一个字母（保持 JSON 合法），得到全新 md5 → 全新的转换窗口
const buf = Buffer.from(fs.readFileSync(SQL))
for (let i = Math.floor(buf.length / 2); i < buf.length; i++) {
  const c = buf[i]
  if (c >= 0x61 && c <= 0x7a) { buf[i] = c === 0x7a ? 0x61 : c + 1; break }
}
const md5 = crypto.createHash('md5').update(buf).digest('hex')
const total = Math.ceil(buf.length / CHUNK)
console.log(`变体文件 md5=${md5.slice(0, 12)}…（${total} 片）`)

// 2. init + 上传 + complete（触发转换）
await api('/api/task/init', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ fileSize: buf.length, chunkTotal: total, md5, fileName: 'variant.sql' })
})
for (let i = 0; i < total; i++) {
  const form = new FormData()
  form.append('iid', md5)
  form.append('index', String(i))
  form.append('total', String(total))
  form.append('chunk', new Blob([buf.subarray(i * CHUNK, Math.min((i + 1) * CHUNK, buf.length))]), `c${i}`)
  const res = await fetch(`${BASE}/api/chunk/upload`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: form
  })
  const body = await res.json()
  assert.strictEqual(body.code, 200, `分片 ${i} 上传失败`)
}
await api('/api/task/complete', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ iid: md5 })
})
console.log('✓ 变体上传完成，转换已触发')

// 3. 3 个并发用户同时 acquire(wait=true)：挂起等待，ready 后统一唤醒
const t0 = Date.now()
const users = ['user-A', 'user-B', 'user-C']
const results = await Promise.all(users.map(u =>
  raw('/api/convert/acquire', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ iid: md5, user: u, wait: true })
  })
))
const elapsed = Date.now() - t0
const keys = results.map(r => r.body && r.body.data && r.body.data.pasKey)
assert.ok(keys.every(Boolean), `3 个并发请求都应领到 pasKey：${JSON.stringify(results.map(r => r.body))}`)
assert.strictEqual(new Set(keys).size, 3, '每个用户领到独立 pasKey')
console.log(`✓ 3 并发 acquire 全部唤醒（${elapsed}ms），各领独立 pasKey`)

// 4. 引用计数应为 3
{
  const st = await api(`/api/task/status?iid=${md5}`)
  assert.strictEqual(st.refCount, 3, `refCount 应为 3，实际 ${st.refCount}`)
  console.log('✓ refCount = 3（三个下载会话共享同一份转换结果）')
}

// 5. 用户 A 走完整密钥下载链路（downloader.mjs 真实注入）
const dl = createDownloader({
  iid: md5,
  user: 'user-A',
  pickTables: ['category', 'subcategory'], // 限两张小表，e2e 求快
  acquire: async ({ iid, user, wait }) => {
    const { body } = await raw('/api/convert/acquire', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ iid, user, wait })
    })
    return body && body.data ? body.data : {}
  },
  downloadFile: async ({ iid, pasKey, file }) => {
    const res = await fetch(`${BASE}/api/chunk/download?iid=${iid}&pasKey=${encodeURIComponent(pasKey)}&file=${file}&access_token=${encodeURIComponent(TOKEN)}`)
    if (!res.ok) throw new Error(`下载 ${file} -> ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  },
  release: ({ iid, pasKey }) => api('/api/download/done', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ iid, pasKey })
  }),
  probe: async () => ({ rttUpMs: 5, rttDownMs: 5 }),
  sleep: ms => new Promise(r => setTimeout(r, ms))
})
// user-A 已在第 3 步领了 key（引用已占），这里 downloader 会再领一个（第 4 个引用）
const { tables } = await dl.run()
assert.ok(tables.category && tables.category.length === 1, 'category 下载成功')
assert.ok(tables.subcategory && tables.subcategory.length === 16, 'subcategory 下载成功（含修复后的完整 data）')
assert.ok(tables.subcategory[0].data && tables.subcategory[0].data.list, '记录内容完整')
console.log('✓ 密钥下载链路：acquire → 清单下载 → 合并 → done 释放')

// 6. 剩余 3 个引用逐个 done → 归零进 Final
for (const k of [...keys, /* downloader 已自行释放第 4 个 */].filter(Boolean)) {
  await api('/api/download/done', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ iid: md5, pasKey: k })
  })
}
{
  const st = await api(`/api/task/status?iid=${md5}`)
  assert.strictEqual(st.refCount, 0, `refCount 应归零，实际 ${st.refCount}`)
  assert.strictEqual(st.status, 'Final', `状态应为 Final，实际 ${st.status}`)
  console.log('✓ 引用归零 → Final（销毁队列入队）')
}

console.log('== 并发共享 + 密钥下载 e2e 通过 ==')
console.log('提示：后端日志中该 iid 的 converted 事件应只出现一次（见任务输出）')
