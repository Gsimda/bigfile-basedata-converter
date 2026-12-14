import { defineStore } from 'pinia'
import { createFlatMap } from '../utils/flatmap.mjs'

// 扁平化数据 store：Map 本体放模块级（非响应式，避免大对象深度代理），
// 用 version 计数驱动视图刷新；所有编辑按 iid O(1) 命中。
const fm = createFlatMap()

export const useFlatStore = defineStore('flat', {
  state: () => ({
    version: 0 // 每次变更 +1，触发依赖它的 computed 重算
  }),
  getters: {
    nodeCount: () => fm.size()
  },
  actions: {
    bump() { this.version++ },
    get(iid) { return fm.get(iid) },
    childrenOf(iid) { return fm.childrenOf(iid) },
    materialize(iid) { return fm.materialize(iid) },
    createContainer(name) {
      const node = fm.flatten({}, { key: name })
      this.bump()
      return node
    },
    // 把一批记录扁平化挂到容器下；返回根节点 iid 列表
    importRecords(containerIid, records) {
      const rootIds = []
      records.forEach((rec, i) => {
        const child = fm.addChild(containerIid, rec.iid || `row_${i}`, rec)
        rootIds.push(child.iid)
      })
      this.bump()
      return rootIds
    },
    setValue(iid, value) { fm.setValue(iid, value); this.bump() },
    renameKey(iid, key) { fm.renameKey(iid, key); this.bump() },
    addPair(containerIid, key, value) {
      const node = fm.addChild(containerIid, key, value)
      this.bump()
      return node
    },
    removeNode(iid) { fm.remove(iid); this.bump() }
  }
})
