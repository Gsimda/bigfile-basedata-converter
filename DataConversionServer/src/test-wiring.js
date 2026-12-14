'use strict'

// 模块 2 接线核验：iid 权威 / 秒传去重 / 结果静态放行 / 四态状态机 / Mongo 预留
// 前置：node start.js 已启动（127.0.0.1:3000）
const fs = require('fs')
const crypto = require('crypto')
const assert = require('assert')
const { sampleHash } = require('./services/hasher')

const BASE = 'http://127.0.0.1:3000'
const SQL = 'C:/Users/Administrator/Desktop/supermall.sql'
const CHUNK = 2 * 1024 * 1024
let TOKEN = ''

async function json(url, options = {}) {
  if (TOKEN) options.headers = Object.assign({}, options.headers, { Authorization: `Bearer ${TOKEN}` })
  const res = await fetch(url, options)
  const text = await res.text()
  let body
  try { body = JSON.parse(text) } catch (_) { body = text }
  return { status: res.status, body }
}

function post(path, obj) {
  return json(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(obj)
  })
}

function ok(cond, msg) {
  assert.ok(cond, msg)
  console.log('✓ ' + msg)
}

async function uploadChunk(iid, index, total, part) {
  const form = new FormData()
  form.append('iid', iid)
  form.append('index', String(index))
  form.append('total', String(total))
  form.append('chunk', new Blob([part]), `chunk_${index}`)
  return json(`${BASE}/api/chunk/upload`, { method: 'POST', body: form })
}

async function main() {
  console.log('== 接线核验开始 ==')

  // 0. 登录
  let r = await post('/api/auth/login', { username: 'admin', password: 'admin123' })
  assert.ok(r.body.code === 200 && r.body.data.accessToken, '登录失败')
  TOKEN = r.body.data.accessToken

  const buf = fs.readFileSync(SQL)
  const md5 = crypto.createHash('md5').update(buf).digest('hex')
  const total = Math.ceil(buf.length / CHUNK)
  const sample = sampleHash(buf)

  // 1. iid 权威：init 上报全文件 MD5，返回同 iid；并携带 clientMd5 供 complete 复核
  r = await post('/api/task/init', {
    fileSize: buf.length, chunkTotal: total, md5, sampleHash: sample, fileName: 'supermall.sql'
  })
  ok(r.body.data.iid === md5, '① 权威 iid = 全文件 MD5')

  // 2. 真实分片上传（复用冒烟链路）
  for (let i = 0; i < total; i++) {
    const part = buf.subarray(i * CHUNK, Math.min((i + 1) * CHUNK, buf.length))
    const up = await uploadChunk(md5, i, total, part)
    assert.ok(up.body.code === 200, `上传第 ${i} 片失败`)
  }
  r = await post('/api/task/complete', { iid: md5 })
  ok(r.body.code === 200 && r.body.data.phase === 'converting', '② 合并并启动转换（Execute/converting）')

  let ready = false
  for (let i = 0; i < 80; i++) {
    r = await json(`${BASE}/api/task/status?iid=${md5}`)
    if (r.body.data && r.body.data.ready) { ready = true; break }
    await new Promise(res => setTimeout(res, 200))
  }
  ok(ready, '③ 转换完成进入 Execute/ready')

  // 3. 决策 2：结果经静态服务器放行（不带 token / pasKey 直接下载 manifest）
  const pub = await fetch(`${BASE}/results/${md5}/manifest.json`)
  const pubBody = await pub.json()
  ok(pub.status === 200 && pubBody.tables && pubBody.tables.length === 7,
    '④ 结果静态放行：/results/{iid}/manifest.json 无 token 200，7 表')

  // 4. 决策 1：秒传去重 —— 全文件 MD5 命中已 ready 任务，直接 instant
  r = await post('/api/task/init', { fileSize: buf.length, chunkTotal: total, md5 })
  ok(r.body.data.instant === true && r.body.data.iid === md5, '⑤ 秒传去重：全文件 MD5 命中直接返回已有结果')

  // 5. 决策 1：采样指纹仅预判 —— 不同 MD5 + 相同 sampleHash 不得直接复用
  const fakeSampleMd5 = 'b'.repeat(32)
  r = await post('/api/task/init', {
    fileSize: buf.length, chunkTotal: total, md5: fakeSampleMd5, sampleHash: sample
  })
  ok(!r.body.data.instant, '⑥ 采样 hash 命中不直接复用（必须全文件复核）')

  // 6. 决策 1：错误 MD5 在 complete 被拒绝（复核真实生效）
  const badMd5 = 'c'.repeat(32)
  r = await post('/api/task/init', { fileSize: CHUNK, chunkTotal: 1, md5: badMd5 })
  ok(r.body.data.iid === badMd5, '⑦ 错误 MD5 任务已创建（供复核测试）')
  await uploadChunk(badMd5, 0, 1, buf.subarray(0, CHUNK))
  r = await post('/api/task/complete', { iid: badMd5 })
  ok(r.body.code === 400, '⑧ complete 时全文件 MD5 复核不一致被拒绝')

  // 7. 决策 3：MongoDB 接口预留
  r = await post('/api/convert/mongo', {})
  ok(r.status === 501, '⑨ MongoDB 解析链接口预留（501）')

  // 8. 状态机：acquire 领 key → done 释放引用 → End → Final
  r = await post('/api/convert/acquire', { iid: md5, wait: false, user: 'wiring-tester' })
  ok(r.body.code === 200 && r.body.data.pasKey, '⑩ acquire 领到 pasKey')
  const pasKey = r.body.data.pasKey
  r = await post('/api/download/done', { iid: md5, pasKey })
  ok(r.body.data.status === 'Final', '⑪ 前端确认接收完毕 → 引用归零 → Final')
  r = await json(`${BASE}/api/task/status?iid=${md5}`)
  ok(r.body.data.status === 'Final', '⑫ 状态查询确认 Final')

  console.log('== 接线核验全部通过 ==')
}

main().catch(err => {
  console.error('接线核验失败:', err.message)
  process.exit(1)
})
