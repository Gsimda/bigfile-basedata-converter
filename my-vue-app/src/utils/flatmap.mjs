// 扁平化引擎（纯 JS，无框架依赖，可直接 node 单测）
// 需求文档第二节：拆复合结构、每对象标层级、给唯一 iid、存 Map，编辑时 O(1) 命中。
//
// 节点结构：{ iid, parentIid, key, depth, kind, value, childIds }
//   kind: 'object' | 'array' | 'primitive'
//   value: 仅 primitive 节点持有原始值；复合节点的值由 childIds 物化

let seq = 0

export function genIid(prefix = 'n') {
  seq += 1
  return `${prefix}${Date.now().toString(36)}_${seq.toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export function createFlatMap() {
  const map = new Map()

  function isComplex(v) {
    return v !== null && typeof v === 'object'
  }

  // 递归拆复合结构：每个对象/数组/原始值都是一个节点，标层级 depth
  function flatten(value, { parentIid = null, key = '', depth = 0, iid } = {}) {
    const complex = isComplex(value)
    const node = {
      iid: iid || genIid(),
      parentIid,
      key,
      depth,
      kind: complex ? (Array.isArray(value) ? 'array' : 'object') : 'primitive',
      value: complex ? null : value,
      childIds: []
    }
    if (map.has(node.iid)) throw new Error(`iid 冲突：${node.iid}`)
    map.set(node.iid, node)
    if (complex) {
      const entries = Array.isArray(value)
        ? value.map((v, i) => [String(i), v])
        : Object.entries(value)
      for (const [k, v] of entries) {
        const child = flatten(v, { parentIid: node.iid, key: k, depth: depth + 1 })
        node.childIds.push(child.iid)
      }
    }
    return node
  }

  // O(1) 命中
  function get(iid) {
    return map.get(iid)
  }

  function setValue(iid, value) {
    const node = map.get(iid)
    if (!node) throw new Error(`节点不存在：${iid}`)
    if (node.kind !== 'primitive') throw new Error('只能直接改原始值节点；复合节点请用 addChild/remove')
    node.value = value
    return node
  }

  function renameKey(iid, newKey) {
    const node = map.get(iid)
    if (!node) throw new Error(`节点不存在：${iid}`)
    node.key = newKey
    return node
  }

  function addChild(parentIid, key, value) {
    const parent = map.get(parentIid)
    if (!parent) throw new Error(`父节点不存在：${parentIid}`)
    if (parent.kind === 'primitive') throw new Error('原始值节点不能有子节点')
    const child = flatten(value, { parentIid, key, depth: parent.depth + 1 })
    parent.childIds.push(child.iid)
    return child
  }

  // 递归删除整棵子树，并从父节点摘除
  function remove(iid) {
    const node = map.get(iid)
    if (!node) return false
    for (const cid of node.childIds) remove(cid)
    if (node.parentIid) {
      const parent = map.get(node.parentIid)
      if (parent) parent.childIds = parent.childIds.filter(id => id !== iid)
    }
    return map.delete(iid)
  }

  // 物化：从节点重建嵌套对象（供展示/导出）
  function materialize(iid) {
    const node = map.get(iid)
    if (!node) return undefined
    if (node.kind === 'primitive') return node.value
    if (node.kind === 'array') return node.childIds.map(cid => materialize(cid))
    const obj = {}
    for (const cid of node.childIds) {
      const child = map.get(cid)
      if (child) obj[child.key] = materialize(cid)
    }
    return obj
  }

  function childrenOf(iid) {
    const node = map.get(iid)
    if (!node) return []
    return node.childIds.map(id => map.get(id)).filter(Boolean)
  }

  return {
    map, flatten, get, setValue, renameKey, addChild, remove,
    materialize, childrenOf,
    size: () => map.size
  }
}
