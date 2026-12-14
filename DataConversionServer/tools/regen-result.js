'use strict'

// 直接从 supermall.sql 重新生成转换结果到 storage/result/<md5>/，
// 不经过任务生命周期（不被 sweep 清理），供前端视图演示数据使用。
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { split } = require('../src/services/splitter')
const storage = require('../src/services/storage')

const SQL = process.argv[2] || 'C:/Users/Administrator/Desktop/supermall.sql'

async function main() {
  const buf = fs.readFileSync(SQL)
  const md5 = crypto.createHash('md5').update(buf).digest('hex')
  await storage.ensureDirs()
  const { manifest, files } = split(buf.toString('utf8'), md5)
  // 清掉该 iid 旧结果再写，避免新旧文件名混杂
  await fs.promises.rm(path.join(__dirname, '..', 'storage', 'result', md5), { recursive: true, force: true })
  for (const f of files) {
    await storage.writeResult(md5, f.name, f.content)
  }
  const total = manifest.tables.reduce((s, t) => s + t.records, 0)
  console.log(`结果已生成: storage/result/${md5}/`)
  console.log(`${manifest.tables.length} 表 / ${total} 条 / ${files.length} 文件`)
  for (const t of manifest.tables) console.log(`  ${t.table}: ${t.records} 条, ${t.shard_count} 片`)
}

main().catch(err => { console.error('生成失败:', err.message); process.exit(1) })
