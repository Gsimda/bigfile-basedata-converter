<template>
  <div class="newview">
    <h2>视图管理</h2>

    <div class="layout">
      <!-- 左：视图列表（视图级选择，选的是表） -->
      <aside>
        <div class="ops">
          <button @click="onCreate">新建视图</button>
          <button @click="onDeleteViews" :disabled="!views.selectedViewIds.length">删除选中</button>
        </div>
        <div class="ops">
          <button @click="views.selectAllViews()">视图级全选</button>
          <button @click="views.invertViews()">视图级反选</button>
        </div>
        <ul class="vlist">
          <li v-for="v in views.views" :key="v.id" :class="{ active: v.id === views.currentId }">
            <input type="checkbox"
              :checked="views.selectedViewIds.includes(v.id)"
              @change="views.toggleView(v.id)" />
            <span class="vname" @click="views.currentId = v.id">{{ v.name }}</span>
            <span class="tag">{{ v.readonly ? '只读' : '可编辑' }}</span>
          </li>
        </ul>
        <p class="muted">已选 {{ views.selectedViewIds.length }} 个视图（旧视图只读不可删）</p>
      </aside>

      <!-- 右：当前视图内容（表级选择，选的是键值对） -->
      <main>
        <template v-if="!views.current">
          <p class="muted">暂无视图，点"新建视图"开始。</p>
        </template>

        <template v-else-if="views.current.readonly">
          <h3>{{ views.current.name }} <span class="tag">old · 只读</span></h3>
          <p class="muted">旧视图不可修改，可前往 <router-link to="/old">旧视图数据窗口</router-link> 查看，
            或在新视图中"从旧视图导入"复制一份可编辑副本。</p>
        </template>

        <template v-else>
          <h3>{{ views.current.name }} <span class="tag">new · 可编辑</span></h3>

          <div class="ops">
            <label><input type="checkbox" v-model="editMode" /> 编辑模式</label>
            <button @click="views.selectAllPairs(views.currentId)">表级全选</button>
            <button @click="views.invertPairs(views.currentId)">表级反选</button>
            <button @click="views.removeSelectedPairs(views.currentId)"
              :disabled="!(views.selectedPairIds[views.currentId] || []).length">删除选中键</button>
          </div>

          <div class="ops">
            <input v-model="newKey" placeholder="键名" style="width: 140px" />
            <input v-model="newValue" placeholder="值（JSON 或字符串）" style="width: 220px"
              @keyup.enter="onAddPair" />
            <button @click="onAddPair">添加键</button>
            <select v-model="importTable">
              <option value="">从旧视图导入…</option>
              <option v-for="t in data.tables" :key="t.table" :value="t.table">{{ t.table }}</option>
            </select>
            <button @click="onImport" :disabled="!importTable">导入</button>
          </div>

          <table class="pairs">
            <thead>
              <tr><th></th><th>键</th><th>值</th><th>类型</th><th>iid</th><th>层级</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="n in pairs" :key="n.iid">
                <td><input type="checkbox"
                  :checked="(views.selectedPairIds[views.currentId] || []).includes(n.iid)"
                  @change="views.togglePair(views.currentId, n.iid)" /></td>
                <td>
                  <input v-if="editMode" :value="n.key"
                    @change="e => flat.renameKey(n.iid, e.target.value)" />
                  <span v-else>{{ n.key }}</span>
                </td>
                <td>
                  <template v-if="n.kind === 'primitive'">
                    <input v-if="editMode" :value="n.value"
                      @change="e => flat.setValue(n.iid, parseValue(e.target.value))" />
                    <span v-else>{{ n.value }}</span>
                  </template>
                  <span v-else class="muted">{{ n.kind }}({{ n.childIds.length }})</span>
                </td>
                <td>{{ n.kind }}</td>
                <td class="iid">{{ n.iid.slice(0, 12) }}</td>
                <td>{{ n.depth }}</td>
                <td><button @click="flat.removeNode(n.iid)" :disabled="!editMode">删</button></td>
              </tr>
            </tbody>
          </table>
          <p class="muted">共 {{ pairs.length }} 个键值对；编辑按 iid 在 Map 中 O(1) 命中（当前 Map 共 {{ flat.nodeCount }} 节点）</p>
        </template>
      </main>
    </div>

    <p><router-link to="/">返回工作台</router-link></p>
  </div>
</template>

<script>
import { useViewsStore } from '../store/views'
import { useFlatStore } from '../store/flat'
import { useDataStore } from '../store/data'

const DEMO_IID = '3270cdc4dd1091689a8c2b187d34116f'

export default {
  name: 'NewView',
  data() {
    return {
      views: useViewsStore(),
      flat: useFlatStore(),
      data: useDataStore(),
      editMode: true,
      newKey: '',
      newValue: '',
      importTable: ''
    }
  },
  computed: {
    // 依赖 flat.version：任何编辑 bump 后自动重算
    pairs() {
      void this.flat.version
      return this.views.current ? this.views.pairsOf(this.views.current.id) : []
    }
  },
  async created() {
    // 有 manifest 则注册旧视图；没有则拉默认演示数据
    if (!this.data.manifest) {
      try { await this.data.loadManifest(DEMO_IID) } catch (e) { void e }
    }
    if (this.data.manifest) this.views.ensureOldViews(this.data.tables)
  },
  methods: {
    parseValue(raw) {
      try { return JSON.parse(raw) } catch (e) { return raw }
    },
    onCreate() {
      const name = window.prompt('新视图名称', `新视图 ${this.views.newViews.length + 1}`)
      if (name !== null) this.views.createView(name)
    },
    onDeleteViews() {
      let skipped = 0
      for (const id of [...this.views.selectedViewIds]) {
        if (!this.views.deleteView(id)) skipped++
      }
      if (skipped) window.alert(`${skipped} 个旧视图为只读，已跳过`)
    },
    onAddPair() {
      if (!this.newKey) return
      this.views.addPair(this.views.currentId, this.newKey, this.parseValue(this.newValue))
      this.newKey = ''
      this.newValue = ''
    },
    async onImport() {
      const records = await this.data.loadTable(this.importTable)
      const n = this.views.importFromOld(this.views.currentId, records)
      window.alert(`已导入 ${n} 条记录到「${this.views.current.name}」`)
      this.importTable = ''
    }
  }
}
</script>

<style scoped>
.newview { max-width: 1180px; margin: 24px auto; padding: 0 16px; }
.layout { display: flex; gap: 24px; align-items: flex-start; }
aside { width: 300px; flex: none; border: 1px solid #e1e4e8; padding: 12px; }
main { flex: 1; min-width: 0; }
.ops { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; flex-wrap: wrap; }
.vlist { list-style: none; padding: 0; margin: 8px 0; }
.vlist li { display: flex; gap: 6px; align-items: center; padding: 4px 2px; }
.vlist li.active { background: #eef4ff; }
.vname { cursor: pointer; flex: 1; }
.tag { font-size: 11px; color: #888; border: 1px solid #ddd; padding: 0 4px; }
.pairs { border-collapse: collapse; width: 100%; font-size: 13px; }
.pairs th, .pairs td { border: 1px solid #e1e4e8; padding: 4px 8px; }
.iid { font-family: Consolas, monospace; color: #888; }
.muted { color: #999; font-size: 12px; }
</style>
