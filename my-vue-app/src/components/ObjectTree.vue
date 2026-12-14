<template>
  <div class="otree" :style="{ paddingLeft: depth > 0 ? '16px' : '0' }">
    <div class="node" @click="toggle">
      <span v-if="isComplex" class="toggle">{{ collapsed ? '▸' : '▾' }}</span>
      <span v-else class="toggle leaf">·</span>
      <span class="key">{{ nodeKey }}</span>
      <template v-if="isComplex">
        <span class="badge">{{ summary }}</span>
      </template>
      <template v-else>
        <span class="sep">:</span>
        <span class="val" :class="valType">{{ display }}</span>
      </template>
    </div>
    <template v-if="isComplex && !collapsed">
      <object-tree
        v-for="child in children"
        :key="child.k"
        :node-key="child.k"
        :value="child.v"
        :depth="depth + 1"
      />
    </template>
  </div>
</template>

<script>
// 递归对象树：从根对象起（无唯一根时以键为根），兄弟同层，深度遍历到叶。
// 节点可像思维导图一样收缩展开。MySQL 对象列与 MongoDB 直出都用本组件。
export default {
  name: 'ObjectTree',
  props: {
    nodeKey: { type: [String, Number], required: true },
    value: { type: null, default: null },
    depth: { type: Number, default: 0 }
  },
  data() {
    return {
      // 默认展开根与前两层，更深层折叠，避免大对象一次性铺开
      collapsed: this.depth >= 2
    }
  },
  computed: {
    isComplex() {
      return this.value !== null && typeof this.value === 'object'
    },
    isArray() {
      return Array.isArray(this.value)
    },
    children() {
      if (!this.isComplex) return []
      if (this.isArray) return this.value.map((v, i) => ({ k: `[${i}]`, v }))
      return Object.keys(this.value).map(k => ({ k, v: this.value[k] }))
    },
    summary() {
      return this.isArray ? `Array(${this.value.length})` : `Object(${this.children.length})`
    },
    valType() {
      return typeof this.value
    },
    display() {
      if (this.value === null) return 'null'
      if (typeof this.value === 'string') return `"${this.value}"`
      return String(this.value)
    }
  },
  methods: {
    toggle() {
      if (this.isComplex) this.collapsed = !this.collapsed
    }
  }
}
</script>

<style scoped>
.otree { font-family: Consolas, monospace; font-size: 13px; line-height: 1.7; }
.node { cursor: default; white-space: nowrap; }
.toggle { display: inline-block; width: 16px; color: #888; cursor: pointer; user-select: none; }
.toggle.leaf { color: #ccc; cursor: default; }
.key { color: #795da3; }
.badge { color: #999; margin-left: 8px; font-size: 12px; }
.sep { color: #999; margin: 0 4px; }
.val.string { color: #183691; }
.val.number { color: #0086b3; }
.val.boolean { color: #a71d5d; }
</style>
