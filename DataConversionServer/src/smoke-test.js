'use strict'

// 端到端冒烟测试：init -> 分片上传 -> complete -> acquire -> 下载 -> done
// 用真实 supermall.sql 的前若干字节模拟分片上传，验证主链路
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const BASE = 'http://127.0.0.1:3000'
const SQL = 'C:/Users/Administrator/Desktop/supermall.sql'
const CHUNK = 2 * 1024 * 1024

let TOKEN = null

async function json(url, options = {}) {
  if (TOKEN) {
    options.headers = Object.assign({}, options.headers, { Authorization: `Bearer ${TOKEN}` })
  }
  const res = await fetch(url, options)
  const text = await res.text()
  let body
  try { body = JSON.parse(text) } catch (_) { body = text }
  return { status: res.status, body }
}

async function main() {
  console.log('== 冒烟测试开始 ==')

  // 0. 登录拿 access token（self 模式演示账号）
  let r = await json(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' })
  })
  if (r.body.code !== 200 || !r.body.data || !r.body.data.accessToken) {
    throw new Error('登录失败: ' + JSON.stringify(r.body))
  }
  TOKEN = r.body.data.accessToken
  console.log('login: ok')

  // 读取源文件（完整 20MB，验证真实链路）
  const buf = fs.readFileSync(SQL)
  const md5 = crypto.createHash('md5').update(buf).digest('hex')
  const total = Math.ceil(buf.length / CHUNK)
  console.log(`文件 ${(buf.length / 1024 / 1024).toFixed(1)}MB, ${total} 片, md5=${md5}`)

  // 1. init
  r = await json(`${BASE}/api/task/init`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileSize: buf.length, chunkTotal: total, md5, fileName: 'supermall.sql' })
  })
  console.log('init:', r.status, JSON.stringify(r.body.data && {
    iid: r.body.data.iid, status: r.body.data.status, uploaded: r.body.data.uploadedChunks
  }))
  if (r.body.code !== 200) throw new Error('init 失败: ' + JSON.stringify(r.body))

  // 2. 逐片上传
  for (let i = 0; i < total; i++) {
    const part = buf.subarray(i * CHUNK, Math.min((i + 1) * CHUNK, buf.length))
    const form = new FormData()
    form.append('iid', md5)
    form.append('index', String(i))
    form.append('total', String(total))
    form.append('chunk', new Blob([part]), `chunk_${i}`)
    r = await json(`${BASE}/api/chunk/upload`, { method: 'POST', body: form })
    if (r.body.code !== 200) throw new Error(`上传第 ${i} 片失败: ` + JSON.stringify(r.body))
    process.stdout.write(`\r上传进度 ${i + 1}/${total}`)
  }
  console.log('')

  // 3. complete（触发转换）
  r = await json(`${BASE}/api/task/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ iid: md5 })
  })
  console.log('complete:', r.status, JSON.stringify(r.body.data))
  if (r.body.code !== 200) throw new Error('complete 失败')

  // 4. 轮询直到 ready（模拟响应式等待的客户端侧）
  let manifest = null
  for (let i = 0; i < 60; i++) {
    r = await json(`${BASE}/api/task/status?iid=${md5}`)
    if (r.body.data && r.body.data.ready) { manifest = r.body.data; break }
    await new Promise(res => setTimeout(res, 200))
  }
  console.log('status:', JSON.stringify(manifest))
  if (!manifest) throw new Error('转换未在超时内完成')

  // 5. acquire 领 pasKey
  r = await json(`${BASE}/api/convert/acquire`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ iid: md5, wait: false, user: 'smoke-tester' })
  })
  console.log('acquire:', r.status, JSON.stringify({ code: r.body.code, hasKey: !!(r.body.data && r.body.data.pasKey) }))
  if (r.body.code !== 200) throw new Error('acquire 失败')
  const pasKey = r.body.data.pasKey

  // 6. 取 manifest
  r = await json(`${BASE}/api/convert/result?iid=${md5}&pasKey=${encodeURIComponent(pasKey)}`)
  const m = r.body.data
  console.log('manifest 表数:', m.tables.length, '| 总记录:', m.tables.reduce((s, t) => s + t.records, 0))
  if (r.body.code !== 200) throw new Error('取 manifest 失败')

  // 7. 下载一个小分片验证内容
  const small = m.tables.find(t => t.files[0].file === 'category.json')
  const fname = small ? 'category.json' : m.tables[0].files[0].file
  const dl = await fetch(`${BASE}/api/chunk/download?iid=${md5}&pasKey=${encodeURIComponent(pasKey)}&file=${fname}&access_token=${encodeURIComponent(TOKEN)}`)
  const arr = await dl.json()
  console.log(`下载 ${fname}: HTTP ${dl.status}, ${Array.isArray(arr) ? arr.length : '非数组'} 条记录`)

  // 8. done 释放引用
  r = await json(`${BASE}/api/download/done`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ iid: md5, pasKey })
  })
  console.log('done:', r.status, JSON.stringify(r.body.data))

  console.log('== 冒烟测试通过 ==')
}

main().catch(err => {
  console.error('冒烟测试失败:', err.message)
  process.exit(1)
})
