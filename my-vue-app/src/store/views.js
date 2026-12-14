import { defineStore } from 'pinia'
import { useFlatStore } from './flat'

// 视图管理（开发文档 5.3）：old = 只读（来自转换结果），new = 可多个、可编辑。
// 选择分两级（审查报告 2.5）：视图级选中的是"表"，表级选中的是"表内键值对"。
let viewSeq = 0

export const useViewsStore = defineStore('views', {
  state: () => ({
    views: [],            // { id, name, type: 'old'|'new', table, rootIid, readonly }
    currentId: null,
    selectedViewIds: [],  // 视图级选择（选表）
    selectedPairIds: {}   // 表级选择：viewId -> [节点 iid]
  }),
  getters: {
    current(state) {
      return state.views.find(v => v.id === state.currentId) || null
    },
    newViews(state) {
      return state.views.filter(v => v.type === 'new')
    }
  },
  actions: {
    // 把 manifest 的表注册为只读旧视图（幂等）
    ensureOldViews(tables) {
      for (const t of tables) {
        if (!this.views.some(v => v.type === 'old' && v.table === t.table)) {
          this.views.push({
            id: `old_${t.table}`,
            name: `旧视图 · ${t.table}`,
            type: 'old',
            table: t.table,
            rootIid: null,
            readonly: true
          })
        }
      }
    },
    createView(name) {
      const flat = useFlatStore()
      viewSeq += 1
      const root = flat.createContainer(name || `新视图 ${viewSeq}`)
      const view = {
        id: `new_${Date.now().toString(36)}_${viewSeq}`,
        name: name || `新视图 ${viewSeq}`,
        type: 'new',
        table: null,
        rootIid: root.iid,
        readonly: false
      }
      this.views.push(view)
      this.currentId = view.id
      return view
    },
    deleteView(id) {
      const view = this.views.find(v => v.id === id)
      if (!view) return false
      if (view.readonly) return false // 旧视图只读，不删
      if (view.rootIid) useFlatStore().removeNode(view.rootIid)
      this.views = this.views.filter(v => v.id !== id)
      this.selectedViewIds = this.selectedViewIds.filter(v => v !== id)
      delete this.selectedPairIds[id]
      if (this.currentId === id) this.currentId = this.views.length ? this.views[0].id : null
      return true
    },
    // 从旧视图导入记录到新视图（数据复制进扁平化 Map）
    importFromOld(viewId, records) {
      const view = this.views.find(v => v.id === viewId)
      if (!view || view.readonly) return 0
      const flat = useFlatStore()
      return flat.importRecords(view.rootIid, records).length
    },
    addPair(viewId, key, value) {
      const view = this.views.find(v => v.id === viewId)
      if (!view || view.readonly) return null
      return useFlatStore().addPair(view.rootIid, key, value)
    },
    pairsOf(viewId) {
      const view = this.views.find(v => v.id === viewId)
      if (!view || !view.rootIid) return []
      return useFlatStore().childrenOf(view.rootIid)
    },

    // ===== 视图级全选/反选（选中的是表） =====
    selectAllViews() {
      this.selectedViewIds = this.views.map(v => v.id)
    },
    invertViews() {
      const sel = new Set(this.selectedViewIds)
      this.selectedViewIds = this.views.filter(v => !sel.has(v.id)).map(v => v.id)
    },
    toggleView(id) {
      this.selectedViewIds = this.selectedViewIds.includes(id)
        ? this.selectedViewIds.filter(v => v !== id)
        : [...this.selectedViewIds, id]
    },

    // ===== 表级全选/反选（选中的是表内键值对） =====
    selectAllPairs(viewId) {
      this.selectedPairIds[viewId] = this.pairsOf(viewId).map(n => n.iid)
    },
    invertPairs(viewId) {
      const sel = new Set(this.selectedPairIds[viewId] || [])
      this.selectedPairIds[viewId] = this.pairsOf(viewId).filter(n => !sel.has(n.iid)).map(n => n.iid)
    },
    togglePair(viewId, iid) {
      const cur = this.selectedPairIds[viewId] || []
      this.selectedPairIds[viewId] = cur.includes(iid)
        ? cur.filter(x => x !== iid)
        : [...cur, iid]
    },
    removeSelectedPairs(viewId) {
      const flat = useFlatStore()
      const ids = this.selectedPairIds[viewId] || []
      for (const iid of ids) flat.removeNode(iid)
      this.selectedPairIds[viewId] = []
    }
  }
})
