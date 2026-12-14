import { defineStore } from 'pinia'
import { apiPublicManifest, apiPublicFile } from '../api'

// 旧视图数据：manifest + 按表缓存的记录（第一版直接拉全量，模块 5 再做扁平化）
export const useDataStore = defineStore('data', {
  state: () => ({
    iid: '',
    manifest: null,
    tableData: {},      // tableName -> records[]
    currentTable: '',
    loading: false,
    error: ''
  }),
  getters: {
    tables(state) {
      return state.manifest ? state.manifest.tables : []
    },
    currentRecords(state) {
      return state.tableData[state.currentTable] || []
    }
  },
  actions: {
    async loadManifest(iid) {
      this.loading = true
      this.error = ''
      try {
        this.manifest = await apiPublicManifest(iid)
        this.iid = iid
        this.tableData = {}
        this.currentTable = this.manifest.tables[0] ? this.manifest.tables[0].table : ''
      } catch (e) {
        this.error = e.message || 'manifest 拉取失败'
        throw e
      } finally {
        this.loading = false
      }
    },
    // 按表拉取：大表有多分片时按序合并（字节封片不切断记录，直接数组拼接）
    async loadTable(name) {
      if (this.tableData[name]) return this.tableData[name]
      const meta = this.tables.find(t => t.table === name)
      if (!meta) throw new Error(`未知表：${name}`)
      this.loading = true
      this.error = ''
      try {
        const parts = await Promise.all(meta.files.map(f => apiPublicFile(this.iid, f.file)))
        const records = parts.flat()
        this.tableData[name] = records
        this.currentTable = name
        return records
      } catch (e) {
        this.error = e.message || `表 ${name} 拉取失败`
        throw e
      } finally {
        this.loading = false
      }
    }
  }
})
