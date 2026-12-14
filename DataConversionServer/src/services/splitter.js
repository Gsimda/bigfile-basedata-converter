'use strict'

const config = require('../config')
const { recordId } = require('./hasher')
const { parseSqlDump } = require('./sqlParser')

// 两级拆分：
//  第一级：按表归类，每表一个 JSON 数组
//  第二级：表转换后 > threshold 时，按字节累积分片（目标 shardBytes），单条记录不切断
// 每条记录补稳定 iid：md5(sourceIid:table:rowIndex).slice(0,16)

function byteLen(obj) {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8')
}

function shardByBytes(rows, target) {
  const shards = []
  let cur = []
  let bytes = 0
  for (const row of rows) {
    const size = byteLen(row)
    if (cur.length && bytes + size > target) {
      shards.push(cur)
      cur = []
      bytes = 0
    }
    cur.push(row)
    bytes += size
  }
  if (cur.length) shards.push(cur)
  return shards
}

// sqlText: 完整 SQL 字符串；sourceIid: 权威文件 hash
// 返回 { manifest, files: [{ name, content }] }
function split(sqlText, sourceIid, options = {}) {
  const target = options.shardBytes || config.shardBytes
  const threshold = options.threshold || config.shardBytes
  const { tables } = parseSqlDump(sqlText)

  const manifest = {
    source_iid: sourceIid,
    target_shard_bytes: target,
    generated_at: new Date().toISOString(),
    tables: []
  }
  const files = []

  for (const [table, rawRows] of Object.entries(tables)) {
    const rows = rawRows.map((r, i) => {
      if (!r.iid) r.iid = recordId(sourceIid, table, i)
      return r
    })
    const totalBytes = rows.reduce((s, r) => s + byteLen(r), 0)
    const shards = shardByBytes(rows, target)
    const shouldSplit = totalBytes > threshold && shards.length > 1

    const tableInfo = {
      table,
      records: rows.length,
      bytes: totalBytes,
      sharded: shouldSplit,
      shard_count: shouldSplit ? shards.length : 1,
      files: []
    }

    if (shouldSplit) {
      shards.forEach((part, si) => {
        const name = `${table}_${si}.json`
        files.push({ name, content: Buffer.from(JSON.stringify(part), 'utf8') })
        tableInfo.files.push({
          file: name,
          records: part.length,
          bytes: part.reduce((s, r) => s + byteLen(r), 0)
        })
      })
    } else {
      const name = `${table}.json`
      files.push({ name, content: Buffer.from(JSON.stringify(rows), 'utf8') })
      tableInfo.files.push({ file: name, records: rows.length, bytes: totalBytes })
    }
    manifest.tables.push(tableInfo)
  }

  files.push({ name: 'manifest.json', content: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') })
  return { manifest, files }
}

module.exports = { split, shardByBytes }
