<template>
  <div class="oldview">
    <h2>旧视图 · 数据窗口</h2>

    <div class="loadbar">
      <label>iid：
        <input v-model="iidInput" style="width: 320px" placeholder="全文件 MD5" />
      </label>
      <button @click="load" :disabled="store.loading">{{ store.loading ? '加载中…' : '加载' }}</button>
      <span v-if="store.error" class="err">{{ store.error }}</span>
    </div>

    <template v-if="store.manifest">
      <div class="tabs">
        <button
          v-for="t in store.tables"
          :key="t.table"
          :class="{ active: t.table === store.currentTable }"
          @click="pick(t.table)"
        >
          {{ t.table }}（{{ t.records }}）
        </button>
      </div>

      <div class="modebar">
        <label>展示模式：
          <label><input type="radio" value="table" v-model="mode" /> 表格 + 对象树</label>
          <label><input type="radio" value="tree" v-model="mode" /> 纯树（MongoDB 直出模式）</label>
        </label>
        <span class="meta" v-if="currentMeta">
          {{ currentMeta.files.length }} 个文件 / {{ currentMeta.bytes }} 字节
        </span>
      </div>

      <data-table v-if="mode === 'table'" :records="store.currentRecords" />
      <div v-else class="treelist">
        <div v-for="(rec, i) in store.currentRecords" :key="rec.iid || i" class="treeitem">
          <object-tree :node-key="`记录 ${i}`" :value="rec" :depth="0" />
        </div>
      </div>
    </template>

    <p class="back"><router-link to="/">返回工作台</router-link></p>
  </div>
</template>

<script>
import DataTable from '../components/DataTable.vue'
import ObjectTree from '../components/ObjectTree.vue'
import { useDataStore } from '../store/data'

export default {
  name: 'OldView',
  components: { DataTable, ObjectTree },
  data() {
    return {
      iidInput: '3270cdc4dd1091689a8c2b187d34116f',
      mode: 'table',
      store: useDataStore()
    }
  },
  computed: {
    currentMeta() {
      return this.store.tables.find(t => t.table === this.store.currentTable) || null
    }
  },
  methods: {
    async load() {
      await this.store.loadManifest(this.iidInput.trim())
      if (this.store.currentTable) await this.store.loadTable(this.store.currentTable)
    },
    async pick(name) {
      await this.store.loadTable(name)
    }
  }
}
</script>

<style scoped>
.oldview { max-width: 1080px; margin: 24px auto; padding: 0 16px; }
.loadbar { display: flex; gap: 12px; align-items: center; margin-bottom: 16px; }
.tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.tabs button { padding: 4px 12px; border: 1px solid #d0d7de; background: #fff; cursor: pointer; }
.tabs button.active { background: #0969da; color: #fff; border-color: #0969da; }
.modebar { display: flex; gap: 24px; align-items: center; margin-bottom: 12px; color: #555; }
.modebar label { margin-right: 12px; }
.meta { color: #999; font-size: 12px; }
.treelist .treeitem { border: 1px solid #e1e4e8; padding: 8px 12px; margin-bottom: 8px; }
.err { color: #c0392b; }
.back { margin-top: 16px; }
</style>
