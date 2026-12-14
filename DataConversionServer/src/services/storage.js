'use strict'

const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const config = require('../config')

// 分片文件：storage/chunks/{iid}/{index}
function chunkDir(iid) {
  // iid 是 md5，安全；仍做一次白名单校验防止路径穿越
  if (!/^[a-f0-9]{32}$/i.test(iid)) throw new Error('非法 iid')
  return path.join(config.storage.chunks, iid)
}

function chunkPath(iid, index) {
  return path.join(chunkDir(iid), String(index))
}

async function ensureDirs() {
  await Promise.all([
    fsp.mkdir(config.storage.chunks, { recursive: true }),
    fsp.mkdir(config.storage.result, { recursive: true }),
    fsp.mkdir(config.storage.temp, { recursive: true })
  ])
}

// 随机写：按 index * chunkSize 定位写入，不缓存整文件
async function writeChunk(iid, index, buffer) {
  const dir = chunkDir(iid)
  await fsp.mkdir(dir, { recursive: true })
  await fsp.writeFile(chunkPath(iid, index), buffer)
  return { index, size: buffer.length }
}

async function readChunk(iid, index) {
  return fsp.readFile(chunkPath(iid, index))
}

async function hasChunk(iid, index) {
  try {
    await fsp.access(chunkPath(iid, index))
    return true
  } catch (_) {
    return false
  }
}

async function listChunks(iid) {
  try {
    const names = await fsp.readdir(chunkDir(iid))
    return names.map(Number).filter(n => Number.isInteger(n)).sort((a, b) => a - b)
  } catch (_) {
    return []
  }
}

// 按序拼接分片到单个文件；返回路径与完整字节（供 hash 与解析）
async function assemble(iid, total) {
  const out = path.join(config.storage.temp, `${iid}.sql`)
  const fh = await fsp.open(out, 'w')
  try {
    const buffers = []
    for (let i = 0; i < total; i++) {
      const buf = await fsp.readFile(chunkPath(iid, i))
      buffers.push(buf)
      await fh.write(buf)
    }
    return { path: out, buffer: Buffer.concat(buffers) }
  } finally {
    await fh.close()
  }
}

// 转换结果落盘：storage/result/{iid}/{file}
async function writeResult(iid, name, buffer) {
  const dir = path.join(config.storage.result, iid)
  await fsp.mkdir(dir, { recursive: true })
  const file = path.join(dir, path.basename(name))
  await fsp.writeFile(file, buffer)
  return file
}

async function readResult(iid, name) {
  if (path.basename(name) !== name) throw new Error('非法文件名')
  return fsp.readFile(path.join(config.storage.result, iid, name))
}

// 权威 iid 迁移：客户端上报的临时 iid 复核后与真实 MD5 不一致时，
// 把分片目录与临时文件整体改名，保证存储键始终等于全文件 MD5。
async function migrateIid(fromIid, toIid) {
  if (fromIid === toIid) return
  if (!/^[a-f0-9]{32}$/i.test(fromIid) || !/^[a-f0-9]{32}$/i.test(toIid)) {
    throw new Error('非法 iid，拒绝迁移')
  }
  const fromDir = chunkDir(fromIid)
  const toDir = chunkDir(toIid)
  try { await fsp.rename(fromDir, toDir) } catch (err) { if (err.code !== 'ENOENT') throw err }
  const fromTemp = path.join(config.storage.temp, `${fromIid}.sql`)
  const toTemp = path.join(config.storage.temp, `${toIid}.sql`)
  try { await fsp.rename(fromTemp, toTemp) } catch (err) { if (err.code !== 'ENOENT') throw err }
}

async function writeManifest(iid, manifest) {
  return writeResult(iid, 'manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'))
}

// 物理销毁：删除该 iid 的所有目录
async function destroy(iid) {
  const targets = [chunkDir(iid), path.join(config.storage.result, iid)]
  const temp = path.join(config.storage.temp, `${iid}.sql`)
  for (const t of targets) {
    await fsp.rm(t, { recursive: true, force: true })
  }
  await fsp.rm(temp, { force: true }).catch(() => {})
}

module.exports = {
  ensureDirs, writeChunk, readChunk, hasChunk, listChunks,
  assemble, writeResult, readResult, writeManifest, migrateIid, destroy
}
