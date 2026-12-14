'use strict'

const crypto = require('crypto')
const config = require('../config')

// 权威 iid：对完整字节流做 MD5（内容寻址，与文件名无关）
function md5(buffer) {
  return crypto.createHash('md5').update(buffer).digest('hex')
}

// 增量 MD5：分片上传时逐片 update，避免一次性载入整文件
function createIncrementalMd5() {
  const h = crypto.createHash('md5')
  return {
    update(chunk) { h.update(chunk); return this },
    digest() { return h.digest('hex') }
  }
}

// 三块采样指纹：hash(size + head + mid + tail)，仅用于秒传预判，非权威
function sampleHash(buffer) {
  const size = buffer.length
  const w = config.sampleWindow
  const head = buffer.subarray(0, Math.min(w, size))
  const midStart = Math.max(0, Math.floor(size / 2) - Math.floor(w / 2))
  const mid = buffer.subarray(midStart, Math.min(size, midStart + w))
  const tail = buffer.subarray(Math.max(0, size - w))
  const h = crypto.createHash('md5')
  h.update(String(size) + ':')
  h.update(head)
  h.update(mid)
  h.update(tail)
  return h.digest('hex')
}

// 记录级稳定 iid：source_iid + 表名 + 行号
function recordId(sourceIid, table, rowIndex) {
  return crypto.createHash('md5')
    .update(`${sourceIid}:${table}:${rowIndex}`)
    .digest('hex')
    .slice(0, 16)
}

// pasKey：不可预测的下载凭证
function pasKey() {
  return crypto.randomBytes(24).toString('base64url')
}

// 分批做采样：上传阶段从首片/中间片/末片累积，避免读完整个文件
function createSampler(totalChunks) {
  const w = config.sampleWindow
  const picked = new Map()
  const midIndex = Math.floor(totalChunks / 2)
  return {
    feed(index, chunk) {
      if (index === 0 || index === midIndex || index === totalChunks - 1) {
        picked.set(index, Buffer.from(chunk.subarray(0, w)))
      }
    },
    digest(fileSize) {
      const h = crypto.createHash('md5')
      h.update(String(fileSize) + ':')
      const first = picked.get(0) || Buffer.alloc(0)
      const mid = picked.get(midIndex) || Buffer.alloc(0)
      const last = picked.get(totalChunks - 1) || Buffer.alloc(0)
      h.update(first); h.update(mid); h.update(last)
      return h.digest('hex')
    }
  }
}

module.exports = { md5, createIncrementalMd5, sampleHash, recordId, pasKey, createSampler }
