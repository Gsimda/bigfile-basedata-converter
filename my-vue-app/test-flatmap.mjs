// flatmap 引擎单测（node 直跑，不依赖前端构建）
// 验证：拆复合结构 / 层级标注 / 唯一 iid / Map O(1) 命中 / 编辑四操作 / 物化回环
import assert from 'node:assert'
import fs from 'node:fs'
import { createFlatMap } from './src/utils/flatmap.mjs'

const RESULT = 'F:/项目/DataConversionServer/storage/result/3270cdc4dd1091689a8c2b187d34116f/category.json'
const rec = JSON.parse(fs.readFileSync(RESULT, 'utf8'))[0]

const fm = createFlatMap()

// 1. 扁平化 + 层级 + 唯一 iid
const root = fm.flatten(rec, { iid: rec.iid })
assert.ok(fm.size() > 20, `扁平化节点数应 >20，实际 ${fm.size()}`)
assert.strictEqual(root.iid, rec.iid, '根节点沿用记录 iid')
assert.strictEqual(root.depth, 0, '根层级 = 0')
const allNodes = [...fm.map.values()]
assert.strictEqual(new Set(allNodes.map(n => n.iid)).size, allNodes.length, '全部 iid 唯一')
const depths = new Set(allNodes.map(n => n.depth))
assert.ok(depths.size >= 4, `应至少有 4 层，实际 ${depths.size}`)
console.log(`✓ 扁平化 ${fm.size()} 节点，层级 ${[...depths].sort((a, b) => a - b).join('/')}`)

// 2. O(1) 命中（Map.get 直取，非遍历）
assert.strictEqual(fm.get(rec.iid), root, 'get 命中根节点')
const t0 = process.hrtime.bigint()
for (let i = 0; i < 100000; i++) fm.get(rec.iid)
const ms = Number(process.hrtime.bigint() - t0) / 1e6
assert.ok(ms < 100, `10 万次 get 应 <100ms，实际 ${ms.toFixed(1)}ms`)
console.log(`✓ get 按 iid O(1) 命中（10 万次 ${ms.toFixed(1)}ms）`)

// 3. 物化回环：flatten 后 materialize 与原对象全等
const round = fm.materialize(root.iid)
assert.deepStrictEqual(round, rec, '物化回环与原记录全等')
console.log('✓ 物化回环与原记录全等')

// 4. 编辑四操作（新视图编辑模式的底层）
const successNode = allNodes.find(n => n.key === 'success')
fm.setValue(successNode.iid, false)
assert.strictEqual(fm.materialize(root.iid).success, false, 'setValue 生效')

fm.renameKey(successNode.iid, 'ok')
assert.strictEqual(fm.materialize(root.iid).ok, false, 'renameKey 生效')
assert.strictEqual(fm.materialize(root.iid).success, undefined, '旧键已消失')

const added = fm.addChild(root.iid, '新增键', { a: 1 })
assert.strictEqual(fm.materialize(root.iid)['新增键'].a, 1, 'addChild 生效')

fm.remove(added.iid)
assert.strictEqual(fm.materialize(root.iid)['新增键'], undefined, 'remove 生效')
assert.strictEqual(fm.get(added.iid), undefined, '被删节点从 Map 移除')
console.log('✓ setValue / renameKey / addChild / remove 全部生效')

// 5. 深度遍历顺序：childIds 即深度优先展开顺序
const dataNode = allNodes.find(n => n.key === 'data')
const dfs = []
;(function walk(iid) {
  const n = fm.get(iid)
  dfs.push(n.key)
  for (const c of n.childIds) walk(c)
})(dataNode.iid)
assert.deepStrictEqual(dfs.slice(0, 3), ['data', 'category', 'context'], '深度遍历从根到叶')
console.log(`✓ 深度遍历顺序正确（${dfs.length} 节点）`)

console.log('== flatmap 单测全部通过 ==')
