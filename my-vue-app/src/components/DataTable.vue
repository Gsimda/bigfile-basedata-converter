<template>
  <div class="dtable">
    <div class="bar">
      <span>共 {{ records.length }} 条</span>
      <label>显示
        <select v-model.number="limit">
          <option :value="50">50</option>
          <option :value="200">200</option>
          <option :value="records.length">全部</option>
        </select>
        行
      </label>
    </div>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th class="idx">#</th>
            <th v-for="col in columns" :key="col">{{ col }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, ri) in shown" :key="row.iid || ri">
            <td class="idx">{{ ri }}</td>
            <td v-for="col in columns" :key="col">
              <template v-if="isComplex(row[col])">
                <object-tree :node-key="col" :value="row[col]" :depth="0" />
              </template>
              <template v-else>
                <span class="prim">{{ fmt(row[col]) }}</span>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="records.length === 0" class="empty">暂无数据</p>
    </div>
  </div>
</template>

<script>
import ObjectTree from './ObjectTree.vue'

// MySQL 表层视图：记录行 × 字段列；对象/数组值字段内嵌递归树（可折叠）
export default {
  name: 'DataTable',
  components: { ObjectTree },
  props: {
    records: { type: Array, default: () => [] }
  },
  data() {
    return { limit: 50 }
  },
  computed: {
    // 列 = 前 50 条记录的键并集（保持出现顺序）
    columns() {
      const cols = []
      const seen = new Set()
      for (const row of this.records.slice(0, 50)) {
        for (const k of Object.keys(row)) {
          if (!seen.has(k)) { seen.add(k); cols.push(k) }
        }
      }
      return cols
    },
    shown() {
      return this.records.slice(0, this.limit)
    }
  },
  methods: {
    isComplex(v) {
      return v !== null && typeof v === 'object'
    },
    fmt(v) {
      if (v === null || v === undefined) return 'null'
      if (typeof v === 'string') return v
      return String(v)
    }
  }
}
</script>

<style scoped>
.bar { display: flex; gap: 24px; align-items: center; margin-bottom: 8px; color: #555; }
.scroll { overflow: auto; max-height: 70vh; border: 1px solid #e1e4e8; }
table { border-collapse: collapse; width: 100%; font-size: 13px; }
th, td { border: 1px solid #e1e4e8; padding: 6px 10px; text-align: left; vertical-align: top; }
th { background: #f6f8fa; position: sticky; top: 0; }
.idx { color: #aaa; width: 40px; text-align: right; }
.prim { word-break: break-all; }
.empty { padding: 24px; text-align: center; color: #999; }
</style>
